/* =========================================================================
   find.js — a trade search built from an item equipped in a build.
   =========================================================================
   The equipped items are read from Solved Exile when asked for. Picking one
   lists its modifiers as filters, resistances, life and attributes combined
   into totals. The search is encoded straight into a trade link, so nothing
   is requested from the trade site until the link is opened.
   ========================================================================= */

window.PH = window.PH || {};

PH.find = (() => {
  const OPEN_KEY = "ph.find";
  const GEAR_KEY = "solvedGear";
  const TICKED_KEY = "ph.accounted"; // item boxes checked off by an earlier version, which count as done
  const DONE_KEY = "ph.done"; // item boxes marked as done with no saved search
  const ticked = (list = TICKED_KEY) => {
    try { return new Set(JSON.parse(localStorage.getItem(list)) ?? []); } catch { return new Set(); }
  };
  const READ_AT_KEY = "solvedGearAt"; // when each build's gear was read
  const STALE_MS = 2 * 60 * 60 * 1000;
  const LOCAL = /\s*\(local\)/i;
  /* Where one modifier can come from. The site's explicit filter counts them
     all, and those of the other three find only their own kind. */
  const SOURCES = ["explicit", "fractured", "desecrated", "crafted"];
  const statOf = (id) => id.slice(id.indexOf(".") + 1);
  const plainest = (found) => found.filter((m) => m.group === "explicit" || !SOURCES.includes(m.group)
    || !found.some((other) => other.group === "explicit" && statOf(other.id) === statOf(m.id)));

  const CLASSES = {
    "helmet": "armour.helmet", "body armour": "armour.chest", "gloves": "armour.gloves",
    "boots": "armour.boots", "shield": "armour.shield", "buckler": "armour.buckler",
    "focus": "armour.focus", "quiver": "armour.quiver", "amulet": "accessory.amulet",
    "ring": "accessory.ring", "belt": "accessory.belt", "bow": "weapon.bow",
    "crossbow": "weapon.crossbow", "wand": "weapon.wand", "sceptre": "weapon.sceptre",
    "staff": "weapon.staff", "quarterstaff": "weapon.warstaff", "spear": "weapon.spear",
    "flail": "weapon.flail", "talisman": "weapon.talisman", "one hand mace": "weapon.onemace",
    "two hand mace": "weapon.twomace", "one hand sword": "weapon.onesword",
    "two hand sword": "weapon.twosword", "one hand axe": "weapon.oneaxe",
    "two hand axe": "weapon.twoaxe", "claw": "weapon.claw", "dagger": "weapon.dagger",
    "jewel": "jewel",
  };
  const category = ({ cls, slot }) => CLASSES[(cls ?? "").toLowerCase()]
    ?? CLASSES[(slot ?? "").toLowerCase().replace(/\s*\d+$/, "")] ?? null;

  /* ------------------------------------------------------------ item text */

  /* A build code writes a flask's or charm's own properties after its
     modifiers: from how long it lasts to what its base grants. */
  function ownLines(text) {
    const lines = String(text).split(/\r?\n/).map((l) => l.trim());
    const from = lines.findIndex((l) => /^Implicits:/i.test(l));
    const charges = lines.findIndex((l, at) => at > from && /^Currently has \d+ Charges?$/.test(l));
    if (from < 0 || charges < 0) return [];
    const start = lines.findIndex((l, at) => at > from && /^(Lasts [\d.]+ Seconds?|Recovers .+ over [\d.]+ Seconds?|Consumes \d+ of \d+ Charges on use)$/.test(l));
    return lines.slice(start < 0 ? charges : Math.min(start, charges))
      .filter((l) => l && !/^\{|^-{4,}$|^Bonded:|^((Twice )?Corrupted|Mirrored|Sanctified|Unidentified)$/.test(l));
  }

  function parseItem(text) {
    const own = ownLines(text);
    const lines = String(text).split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !own.includes(l));
    const rarity = lines[0]?.replace(/^Rarity:\s*/i, "") ?? "";
    /* A build code's text has no dividers: a name, then a rare or unique's base. */
    const cut = lines.indexOf("--------");
    const head = lines.slice(1, cut < 0 ? (/^(rare|unique)$/i.test(rarity) ? 3 : 2) : cut);
    const item = { rarity, name: head[0] ?? "", base: head.at(-1) ?? "", mods: [] };

    const start = lines.findIndex((l) => /^Implicits:\s*\d+/i.test(l));
    if (start < 0) return item;
    let implicits = Number(lines[start].match(/\d+/)[0]);
    for (const raw of lines.slice(start + 1)) {
      if (raw === "--------") continue;
      const tags = raw.match(/^(\{(?:[^{}]|\{[^{}]*\})*\})*/)[0];
      /* Some codes end an allocation with "()". */
      const line = raw.slice(tags.length).trim().replace(/\s*\(\)$/, "");
      const implicit = implicits > 0;
      if (implicit) implicits -= 1;
      /* A rune's bonded effect has no bearing on a replacement. */
      if (!line || /^Bonded:/i.test(line) || /^((Twice )?Corrupted|Mirrored|Sanctified|Unidentified)$/i.test(line)) continue;
      /* A skill a modifier grants is that modifier; one the item itself grants is
         in its implicits, or states its level. */
      const granted = /^Grants Skill:/i.test(line) && !/\{(fractured|desecrated|crafted|prefix|suffix)\}/.test(tags)
        && (implicit || /Level \(?\d/i.test(line));
      const type = /\{rune\}/.test(tags) ? "augment"
        : granted ? "skill"
        : /\{enchant\}/.test(tags) ? "enchant" : implicit ? "implicit" : "explicit";
      const origin = tags.match(/\{(fractured|desecrated|crafted)\}/)?.[1];
      const mod = origin ? { text: line, type, origin } : { text: line, type };
      const roll = tags.match(/\{range:([\d.]+)\}/)?.[1];
      if (roll) mod.roll = Number(roll);
      item.mods.push(mod);
    }
    return item;
  }

  const RANGE = /\((-?\d+(?:\.\d+)?)-\+?(-?\d+(?:\.\d+)?)\)/g;
  /* "+-20", left where a signed range is replaced by a value under nothing. */
  const SIGNED = /\+-(?=\d)/g;
  /* Solved Exile's remark on a modifier it does not work out, no part of the item. */
  const NOTE = /\s*\(not calculated\)/gi;
  const RARITY_COLOURS = { Unique: "#af6025", Rare: "#ffff77", Magic: "#8888ff" };
  /* Item text is colored by what it is, as Solved Exile's tooltip colors it. */
  const INK = { label: "#7f7f7f", value: "#ffffff", mod: "#8888ff", crafted: "#b8daf1",
    fractured: "#a29160", desecrated: "#a7d856", corrupted: "#d20000" };

  /* A property line's figures stand out from its words: blue where the item's
     own modifiers raised them, which its text marks "(augmented)", white otherwise. */
  const FIGURE = /[+-]?\d+(?:\.\d+)?%?(?:-\d+(?:\.\d+)?%?)?(?: \(augmented\))?/g;
  function figured(line) {
    const plain = (text) => text.replace(/ \(augmented\)/g, "");
    if (!/^[^:]+: |^(Requires|Lasts|Recovers|Consumes|Currently has) |\(augmented\)/.test(line)) return [[line, INK.label]];
    const runs = [];
    let done = 0;
    for (const found of line.matchAll(FIGURE)) {
      runs.push([plain(line.slice(done, found.index)), INK.label],
        [plain(found[0]), found[0].endsWith("(augmented)") ? INK.mod : INK.value]);
      done = found.index + found[0].length;
    }
    runs.push([plain(line.slice(done)), INK.label]);
    return runs.filter((run) => run[0]);
  }

  /* The game's closing words on how to use an item, no part of what it does. */
  const USAGE = /^(Right click to (drink|remove|add|use)\b|Used automatically when condition is met|Place into an? (allocated |empty )?[\w ]*Socket\b|Can only hold charges while in belt|Refill at Wells\b)/;

  /* A saved item's text is in the game's clipboard layout. Besides the item,
     this gives what a gear card would: roll ranges and properties. */
  function parseClipboard(text) {
    /* The site leaves its own markup in some of the lines it shows. A rune is
       only marked that way there. */
    const clean = String(text)
      /* A build code writes a roll as its range alone, with how far into it. */
      .replace(/^((?:\{(?:[^{}]|\{[^{}]*\})*\})+)(.*)$/gm, (all, tags, line) =>
        tags + atRoll(line, Number(tags.match(/\{range:([\d.]+)\}/)?.[1] ?? 0.5), true))
      .replace(/^(.*)\{rune\}(.*)$/gm, "$1$2 (rune)")
      .replace(/\{[a-z_]+(?::(?:\{[^{}]*\}|[^{}])*)?\}/gi, "")
      .replace(/^(Rune ID|Rune|LevelReq|Implicits):.*(\r?\n|$)/gm, "");
    const blocks = clean.split(/\r?\n-{4,}\r?\n/)
      .map((b) => b.split(/\r?\n/).map((l) => l.trim()).filter(Boolean));
    const head = blocks.shift() ?? [];
    const after = (label) => head.find((l) => l.startsWith(label))?.slice(label.length).trim() ?? "";
    const named = head.filter((l) => !/^(Item Class|Rarity):/.test(l));
    const item = { rarity: after("Rarity:"), name: named[0] ?? "", base: named.at(-1) ?? "", mods: [] };
    /* The game names classes in the plural. */
    const plural = after("Item Class:").toLowerCase();
    const cls = { foci: "focus", staves: "staff", quarterstaves: "quarterstaff" }[plural]
      ?? (CLASSES[plural] ? plural : plural.replace(/s$/, ""));

    const card = { color: RARITY_COLOURS[item.rarity] ?? "#c8c8c8", title: [...new Set([item.name, item.base])], lines: [] };
    const rows = []; // the modifiers as they are laid out, without what runes give
    const state = [];
    const modLines = new Set(); // the card's lines that are modifiers, runes' too
    /* A plain copy has no headings over its modifiers: they are what follows
       the item level. A unique's flavour text, which has no figures, isn't. */
    const headed = blocks.some((block) => block.some((l) => /^\{.*\}$/.test(l)));
    const level = blocks.findIndex((block) => block.some((l) => l.startsWith("Item Level:")));
    const STATE = /^(Note:|(Twice )?Corrupted$|Mirrored$|Unidentified$|Fractured Item$|Sanctified$)/;
    for (const [index, block] of blocks.entries()) {
      if (block.every((l) => USAGE.test(l))) continue;
      const modifiers = block.some((l) => /^\{.*\}$|\((rune|implicit|enchant)\)$|^Grants Skill:/i.test(l))
        || (!headed && level >= 0 && index > level && !block.some((l) => STATE.test(l))
          && (item.rarity !== "Unique" || block.some((l) => /\d/.test(l))));
      let header = "";
      let fresh = false; // no line has followed the heading yet
      card.lines.push(null);
      for (const raw of block) {
        if (/^\{.*\}$/.test(raw)) { header = raw; fresh = true; continue; }
        if (/^Note:/.test(raw)) continue; // the seller's price note
        const written = raw.replace(/ \(augmented\)/g, "").replace(/ — Unscalable Value$/, "");
        if (!modifiers) {
          if (/^((Twice )?Corrupted|Mirrored|Sanctified|Unidentified)$/.test(written)) state.push(written);
          card.lines.push(STATE.test(written)
            ? [[written, /Corrupted$|^Mirrored$|^Sanctified$|^Unidentified$/.test(written) ? INK.corrupted : "#c8c8c8"]] : figured(raw));
          continue;
        }
        const rune = / \(rune\)$/.test(written);
        const marked = written.replace(/ \((rune|implicit|enchant|fractured|desecrated|crafted)\)$/, "");
        const origins = `${header} ${written}`;
        const ink = rune || /\(enchant\)|Enhancement/.test(origins) || /^Bonded:/.test(written) ? INK.crafted : /fractured/i.test(origins) ? INK.fractured
          : /desecrated/i.test(origins) ? INK.desecrated : /crafted/i.test(origins) ? INK.crafted : INK.mod;
        const runs = [];
        let done = 0;
        for (const found of marked.matchAll(RANGE)) {
          runs.push([marked.slice(done, found.index), ink], [found[0], "#7a7a8c", true]);
          done = found.index + found[0].length;
        }
        runs.push([marked.slice(done), ink]);
        card.lines.push(runs);
        modLines.add(runs);
        const line = marked.replace(RANGE, "");
        const tier = header.match(/\(Tier: (\d+)\)/)?.[1];
        if (/^Bonded:/i.test(line)) continue;
        const origin = (header.match(/\b(Fractured|Desecrated|Crafted)\b/)?.[1]
          ?? written.match(/\((fractured|desecrated|crafted)\)$/)?.[1])?.toLowerCase();
        const slot = header.match(/\b(Prefix|Suffix) Modifier\b/)?.[1];
        const type = rune ? "augment" : /^Grants Skill:/i.test(line) && !origin && !slot ? "skill"
          : /Enhancement/.test(header) || / \(enchant\)$/.test(written) ? "enchant"
          : /Implicit/.test(header) || / \(implicit\)$/.test(written) ? "implicit" : "explicit";
        const mod = origin ? { text: line, type, origin } : { text: line, type };
        const ranges = [...marked.matchAll(RANGE)];
        if (slot && tier && type === "explicit") mod.affix = { type: slot.toLowerCase(), code: `${slot[0]}${tier}` };
        if (ranges.length === 1) mod.range = { min: Number(ranges[0][1]), max: Number(ranges[0][2]) };
        item.mods.push(mod);
        /* What a rune gives belongs to its socket, not to the item's modifiers. */
        if (!rune) {
          rows.push({ group: type === "enchant" ? "enchant" : type === "implicit" || type === "skill" ? "implicit" : slot ?? "other",
            origin: origin ?? "", tier, first: !header || header === "{ Modifiers }" || fresh, text: marked });
        }
        fresh = false;
      }
    }
    card.lines.shift();
    return { item, cls, card, rows, state, modLines };
  }

  /* -------------------------------------------------------- trade filters */

  /* What a modifier and its filter have in common. The trade site words one
     filter for every number, so "Has # Charm Slot" also means "2 Charm Slots":
     plurals and "an additional" are evened out on both sides. */
  const wording = (text) => text.replace(LOCAL, "").toLowerCase()
    .replace(/[+-]?\d+(\.\d+)?/g, "#").replace(/\+#/g, "#")
    .replace(/\ban? additional\b/g, "# additional")
    .replace(/\bare\b/g, "is") // "the next 3 Spells … are" is listed as "the next # Spell … is"
    .replace(/([a-z]{2}[a-rt-z])s\b/g, "$1")
    .replace(/\s+/g, " ").trim();

  function statIndex(groups) {
    const index = new Map();
    const pseudo = [];
    for (const group of groups) {
      for (const entry of group.entries) {
        if (group.id === "pseudo") pseudo.push(entry);
        const key = wording(entry.text);
        if (!index.has(key)) index.set(key, []);
        index.get(key).push({ id: entry.id, group: group.id, text: entry.text, local: LOCAL.test(entry.text) });
      }
    }
    return { index, pseudo };
  }

  /* The site lists some modifiers apart for the kind of item they are on, named
     at the end: "#% increased Duration (Charm)". Others found on many kinds end
     in "(Global)". */
  const KINDS = [["Jewel", /^jewel/], ["Charm", /charm/], ["Flask", /flask/], ["Weapons", /^weapon/], ["Armour", /^armour/], ["Jewellery", /^accessory/]];
  const kindOf = (item) => {
    const of = category(item) ?? `${item.cls ?? ""} ${item.slot ?? ""}`.trim().toLowerCase();
    return KINDS.find(([, test]) => test.test(of))?.[0] ?? null;
  };

  /* The number a filter compares: an "Adds # to #" modifier by its average. */
  function value(line, statText) {
    const places = statText.replace(LOCAL, "").match(/#|\d+(\.\d+)?/g) ?? [];
    const numbers = line.match(/-?\d+(\.\d+)?/g) ?? [];
    const taken = numbers.filter((_, i) => places[i] === "#").map(Number);
    return taken.length ? taken.reduce((a, b) => a + b, 0) / taken.length : null;
  }

  /* The game leaves out a figure that is always 100%: "X also grants Y" is
     listed as "#% of X also grants Y". */
  const wholly = (text) => (/\d/.test(text) ? null : `100% of ${text}`);

  /* A long modifier arrives as two or three lines; those that only match a
     filter together are put back into one. */
  function unwrap(mods, index) {
    const joined = [];
    for (let at = 0; at < mods.length; at++) {
      let mod = mods[at];
      /* As written first, alone and joined, then with the figure left out. */
      for (const said of [(text) => text, wholly]) {
        const known = (text) => Boolean(said(text)) && index.has(wording(said(text)));
        if (known(mods[at].text)) break;
        const count = [3, 2].find((n) => {
          const part = mods.slice(at, at + n);
          return part.length === n && part.every((m) => m.type === mod.type) && known(part.map((m) => m.text).join(" "));
        });
        if (!count) continue;
        mod = { ...mod, text: mods.slice(at, at + count).map((m) => m.text).join(" ") };
        at += count - 1;
        break;
      }
      joined.push(mod);
    }
    return joined;
  }

  /* Modifiers that add up across an item, as [pseudo filter wording, pattern,
     what one match adds]. */
  const TOTALS = [
    [/total elemental resistance/i, /^\+?(-?\d+)% to (?:Fire|Cold|Lightning) Resistance$/i, 1],
    [/total elemental resistance/i, /^\+?(-?\d+)% to (?:Fire|Cold|Lightning) and (?:Fire|Cold|Lightning) Resistances$/i, 2],
    [/total elemental resistance/i, /^\+?(-?\d+)% to all Elemental Resistances$/i, 3],
    [/total elemental resistance/i, /^\+?(-?\d+)% to (?:Fire|Cold|Lightning) and Chaos Resistances$/i, 1],
    [/total to chaos resistance/i, /^\+?(-?\d+)% to (?:(?:Fire|Cold|Lightning) and )?Chaos Resistances?$/i, 1],
    [/total maximum life/i, /^\+?(-?\d+) to maximum Life$/i, 1],
    ...["Strength", "Dexterity", "Intelligence"].map((name) =>
      [new RegExp(`total to ${name}`, "i"), new RegExp(`^\\+?(-?\\d+) to (?:(?:all Attributes)|(?:\\w+ and )?${name}(?: and \\w+)?)$`, "i"), 1]),
  ];

  /* "+#% total to Chaos Resistance" reads as "Total to Chaos Resistance". */
  const titled = (text) => text.replace(/^\+?#%?\s*/, "").replace(/^./, (c) => c.toUpperCase());

  /* Ticked from the start: what usually decides whether an item can replace
     another. */
  const KEY_MODS = /movement speed|to level of all|to spirit/i;

  /* Which kind of damage a modifier raises: "caster", "attack" or "minion",
     "any" where it serves both spells and attacks, and "" where it raises
     none of the wearer's or their minions' damage. */
  function damageKind(text) {
    const line = text.trim();
    if (!/^(\+?\d|Adds |Gain \d|Minions |Damage Penetrates |Attacks )/i.test(line)) return "";
    if (/\breduced\b|\bless\b|\btaken\b|\bRecoup|\bLeech|\bThorns\b|\bAllies\b|\bCompanions?\b|\bTotems?\b|\bto you\b|\bon you\b|\bBlock/i.test(line)) return "";
    const raises = /\bto Level of all\b.*\bSkills?\b|\b(?:increased|more)\b.*\bDamage\b(?! (?:Bonus )?against you)|\b(?:Attack|Cast|Skill) Speed\b|^\+?\d[\d.]*% (?:increased |more |to )(?:\w+ ){0,3}Critical (?:Hit Chance|Spell Damage|Damage)\b|\bincreased Critical (?:Hit Chance|Damage)\b|^Adds \d.*\bDamage\b|\bas Extra\b.*\bDamage\b|\bPenetrates?\b/i;
    if (!raises.test(line)) return "";
    if (/\bMinions?\b/i.test(line)) return "minion";
    const spells = /\bSpells?\b|\bCast Speed\b/i.test(line);
    const attacks = /\bAttacks?\b|\b(?:Melee|Projectile|Bows?|Crossbows?|Maces?|Spears?|Quarterstaves|Quarterstaff|Swords?|Axes?|Daggers?|Claws?|Flails?|Unarmed)\b/i.test(line);
    return spells === attacks ? "any" : spells ? "caster" : "attack";
  }

  /* A rare worn for its damage is priced by it: with two or more modifiers of
     one kind, those start ticked with its life, and its resistances and
     attributes do not. What serves both kinds goes with the kind the item has
     more of its own of. A weapon's attacks are priced by its figures, and a
     jewel starts with nothing ticked. */
  function favorDamage(item, filters) {
    if (!/^rare$/i.test(item.rarity) || !/^(accessory|armour|weapon)/.test(category(item) ?? "")) return;
    const mods = filters.filter((f) => !f.equip && !f.total && !f.alongside && !f.part && !f.hidden && f.explicit);
    const figures = filters.some((f) => /^[pe]?dps$/.test(f.equip ?? ""));
    const of = (kind) => mods.filter((f) => damageKind(f.label) === kind);
    const shared = of("any");
    const [most, next] = ["caster", "attack", "minion"].filter((kind) => kind !== "attack" || !figures)
      .map((kind) => ({ own: of(kind), all: kind === "minion" ? of(kind) : [...of(kind), ...shared] }))
      .sort((a, b) => b.own.length - a.own.length);
    if (!most.own.length || most.all.length < 2 || most.own.length === next?.own.length) return;
    for (const filter of most.all) filter.on = true;
    for (const filter of filters) {
      if (filter.alongside || (filter.total && !/maximum life/i.test(filter.label))) filter.on = false;
    }
  }
  /* A magic flask or charm is worth its one or two modifiers: its base alone
     finds thousands of the cheapest. */
  function favorSmall(item, filters) {
    if (!/^magic$/i.test(item.rarity) || !(/^(Flask|Charm)$/.test(kindOf(item)) || /\b(Flask|Charm)\b/.test(item.base ?? ""))) return;
    for (const filter of filters) if (filter.explicit && !filter.part) filter.on = true;
  }
  /* `under` is how far below the item's own roll the minimum starts, in
     percent, or above it when negative. Rounded away from the roll. Small
     numbers, such as skill levels, are kept whole. */
  const suggested = (number, under = 10) => (number === null ? null
    : Math.abs(number) <= 5 ? number : Math[under < 0 ? "ceil" : "floor"]((number * 100 - Math.abs(number) * under) / 100));
  const above = (number, under) => (Math.abs(number) <= 5 ? number
    : Math[under < 0 ? "floor" : "ceil"]((number * 100 + Math.abs(number) * under) / 100));

  /* Lines about something you want less of: what is done to you, spent,
     required or reserved, penalties, and what an enemy keeps. */
  const UNWANTED = new RegExp([
    "(?<!per )\\b(?:Ailments?|Debuffs?|Curses?|Bleeding|Poison|Ignite|Chill|Freeze|Shock|Stun|Slowing|Electrocut\\w*)\\b.*\\bon you\\b(?! expire)",
    "\\bagainst you\\b", "^You take\\b", "\\bDamage taken\\b(?! (?:as|Recouped))",
    "\\bCharges (?:used|per use)\\b", "\\bRequirements?\\b", "\\bCosts?\\b(?! Efficiency)",
    "\\bPenalty\\b", "\\bReservation\\b(?! Efficiency)", "\\bchance to be inflicted\\b",
    "\\bEnemy Stun Threshold\\b", "^Enemies\\b(?!.*\\btake\\b)",
  ].join("|"), "i");
  /* Whether to ask for this much or less of what the line states. */
  const cappedFor = (text) => /\b(?:reduced|less)\b/i.test(text) !== UNWANTED.test(text);

  /* What a filter's boxes start as. A value that can't be scaled fills both,
     and one that is better lower is otherwise capped rather than floored. */
  function bounds({ value: rolled, exact, capped, tag, open }, under = 10) {
    if (rolled === null || open) return { min: null, max: null };
    if (exact) return { min: rolled, max: rolled };
    if (capped) return { min: null, max: above(rolled, under) };
    return { min: tag === "skill" ? rolled : suggested(rolled, under), max: null };
  }

  /* Which of an armor piece's own modifiers are already inside each figure. The
     trade site marks a local kind of the first three; for Runic Ward and Spirit
     the wording has to say the figure itself is raised. */
  const INSIDE = {
    ar: /armour/i, ev: /evasion/i, es: /energy shield/i,
    ward: /^(\+\d+ to (maximum )?|\d+% increased )Runic Ward$/i,
    spirit: /^(\+\d+ to (maximum )?|\d+% increased )Spirit$/i,
  };

  /* A weapon is searched by what it deals a second: the total, physical and
     elemental. As Awakened does, physical starts ticked at two thirds of the
     total or more, elemental from 15%. A unique's start unticked, its own
     modifiers being ticked. Physical damage is stated at 20% quality while it
     can still be raised there, and all of it without runes. */
  const ELEMENTS = ["fire", "cold", "lightning"];
  const ELEMENT = /\b(?:Fire|Cold|Lightning)\b/g;
  /* What an item's lines raise its damage by: percent, attack speed, and the
     middle of what they add of each kind. */
  function raisedDamage(lines) {
    const sum = { percent: 0, faster: 0, physical: 0, elemental: 0, chaos: 0, fire: 0, cold: 0, lightning: 0 };
    for (const text of lines) {
      const line = text.trim();
      const [, by, way, what] = line.match(/^(\d+)% (increased|reduced) (Physical Damage|Attack Speed)$/i) ?? [];
      if (by) sum[/speed/i.test(what) ? "faster" : "percent"] += /reduced/i.test(way) ? -Number(by) : Number(by);
      const added = line.match(/^Adds (\d+) to (\d+) (Physical|Fire|Cold|Lightning|Chaos) Damage$/i);
      if (added) {
        const kind = added[3].toLowerCase();
        const middle = (Number(added[1]) + Number(added[2])) / 2;
        sum[kind] += middle;
        if (ELEMENTS.includes(kind)) sum.elemental += middle;
      }
    }
    return sum;
  }

  function damageOf(item, card) {
    if (!/^weapon/.test(category(item) ?? "")) return [];
    const text = cardLines(card).map((l) => l.plain);
    const stated = (name) => text.map((l) => l.match(new RegExp(`^${name}: *([^\n]+)$`, "i"))).find(Boolean)?.[1] ?? "";
    /* The middle of every "low-high" on a line, added up. */
    const hit = (name) => [...stated(name).replace(/\(.*?\)/g, "").matchAll(/(\d+)-(\d+)/g)]
      .reduce((sum, [, low, high]) => sum + (Number(low) + Number(high)) / 2, 0);
    const speed = parseFloat(stated("Attacks per Second"));
    const critical = parseFloat(stated("Critical Hit Chance"));
    /* Elements share one line on some cards and have one each on others. */
    const elements = ["Elemental", "Fire", "Cold", "Lightning"].reduce((sum, kind) => sum + hit(`${kind} Damage`), 0);
    const read = { physical: hit("Physical Damage"), elemental: elements, chaos: hit("Chaos Damage") };
    if (!speed || !(read.physical || read.elemental || read.chaos)) return [];
    const quality = parseFloat(stated("Quality").replace("+", "")) || 0;
    const unique = /unique/i.test(item.rarity);
    const raising = (runes) => raisedDamage(rolled(item.mods ?? [], card)
      .filter((mod) => (mod.type === "augment") === runes).map((mod) => mod.text));
    const own = raising(false);
    const rune = raising(true);
    const runed = {
      dps: Object.values(rune).some(Boolean), pdps: Boolean(rune.percent || rune.physical || rune.faster),
      edps: Boolean(rune.elemental || rune.faster), aps: Boolean(rune.faster),
    };
    const raised = quality < 20 && !item.corrupted;
    let physical = read.physical;
    if (rune.percent || rune.physical) {
      const flat = rune.physical * (1 + quality / 100);
      physical = (physical / (1 + (own.percent + rune.percent) / 100) - flat) * (1 + own.percent / 100);
    }
    if (raised) physical = (physical * 120) / (100 + quality);
    const elemental = Math.max(0, read.elemental - rune.elemental);
    const chaos = Math.max(0, read.chaos - rune.chaos);
    const aps = Math.round((speed / (1 + (own.faster + rune.faster) / 100)) * (1 + own.faster / 100) * 100) / 100;
    const total = Math.floor((physical + elemental + chaos) * aps);
    const row = (equip, name, value, on) => ({ label: `${name}: ${value}`, equip, ids: [], value,
      on: on && !unique, low: null, high: null,
      tag: [/^p?dps$/.test(equip) && raised && physical ? "at 20% quality" : "", runed[equip] ? "without runes" : ""].filter(Boolean).join(", ") });
    const mixed = [physical, elemental, chaos].filter((part) => part > 0).length > 1;
    const out = [];
    if (mixed) out.push(row("dps", "Damage per Second", total, true));
    if (physical) {
      const value = Math.floor(physical * aps);
      out.push(row("pdps", "Physical DPS", value, value >= (total * 2) / 3));
    }
    if (elemental) {
      const value = Math.floor(elemental * aps);
      /* Each element by itself: from its own line, or from the modifiers adding
         it where the card gives the elements one line. */
      const each = ELEMENTS.flatMap((element) => {
        const line = hit(`${element} Damage`);
        const own_ = line ? Math.max(0, line - rune[element]) : own[element];
        return own_ ? [{ element, value: Math.floor(own_ * aps) }] : [];
      });
      out.push({ ...row("edps", "Elemental DPS", value, value >= total * 0.15),
        ...(each.length ? { damageKind: "any", damageKinds: [{ element: "any", value }, ...each] } : {}) });
    }
    out.push(row("aps", "Attacks per Second", aps, false));
    if (critical) out.push(row("crit", "Critical Hit Chance", critical, false));
    return out;
  }

  /* Each line of the item's card with up to two that follow it, as one
     modifier can be wrapped over several. */
  function cardLines(card) {
    const lines = card?.lines ?? [];
    const out = [];
    for (let at = 0; at < lines.length; at++) {
      let runs = [];
      const read = [];
      for (let next = at; next < at + 3 && lines[next]; next++) {
        runs = [...runs, ...lines[next]];
        read.push(lines[next].filter((run) => !run[2]).map((run) => run[0]).join("").trim());
        const plain = read.join(" ");
        out.push({ key: wording(plain), plain, runs });
      }
    }
    return out;
  }

  /* The roll range a line's runs show, or null. */
  function spanOf(runs) {
    const spans = runs.filter((run) => run[2] === true)
      .map((run) => run[0].match(/(-?\d+(?:\.\d+)?)\s*[-–—]\s*(-?\d+(?:\.\d+)?)/))
      .filter(Boolean);
    if (!spans.length) return null;
    const mean = (at) => spans.reduce((sum, span) => sum + Number(span[at]), 0) / spans.length;
    return [mean(1), mean(2)];
  }

  /* A line as said, without its ranges and remarks, for telling two lines apart. */
  const said = (text) => unranged(String(text).replace(NOTE, "")).replace(SIGNED, "-").replace(/\s+/g, " ").trim().toLowerCase();

  /* Each modifier's roll range. Two lines can read alike, so a modifier takes
     the range of the line with its own figures, or else the one every line of
     its wording agrees on. Null is a number that does not roll; false is one
     whose lines disagree, so its range is not known. */
  function rangesOf(card) {
    const lines = cardLines(card).map((line) => ({ key: line.key, plain: said(line.plain), span: spanOf(line.runs) }));
    return (text) => {
      const own = lines.filter((line) => line.plain === said(text));
      const alike = own.length ? own : lines.filter((line) => line.key === wording(text));
      return new Set(alike.map((line) => String(line.span))).size > 1 ? false : alike[0]?.span ?? null;
    };
  }

  /* Armour, evasion, energy shield and spirit are searched as totals.
     Quality raises the first three, so they are compared at 20%. */
  /* A build code's item text has no dividers; Solved Exile's copy does. */
  const fromCode = (gear) => !/^--------\r?$/m.test(gear.text);

  /* What an item's lines raise one of its defenses by. */
  function raisedDefence(lines, word) {
    let percent = 0;
    let flat = 0;
    for (const text of lines) {
      const more = text.trim().match(/^(\d+)% (increased|reduced) (.+)$/);
      if (more && new RegExp(`^(?:${RAISABLE}(?:, | and )?)+$`).test(more[3]) && more[3].includes(word)) {
        percent += more[2] === "reduced" ? -Number(more[1]) : Number(more[1]);
      }
      const added = text.trim().match(/^\+(\d+) to (?:maximum )?(.+)$/);
      if (added && new RegExp(`^${word}(?: Rating)?$`).test(added[2])) flat += Number(added[1]);
    }
    return { percent, flat };
  }

  const DEFENCES = [["ar", "Armour"], ["ev", "Evasion Rating"], ["es", "Energy Shield"], ["ward", "Runic Ward"], ["spirit", "Spirit"]];
  function defencesOf(item, card) {
    const kind = category(item) ?? "";
    if (!/^armour|sceptre/.test(kind)) return [];
    const text = cardLines(card).map((l) => l.plain);
    const number = (name) => {
      const found = text.map((l) => l.match(new RegExp(`^${name}:\\s*\\+?(\\d+)%?$`, "i"))).find(Boolean);
      return found ? Number(found[1]) : null;
    };
    const quality = number("Quality") ?? 0;
    const unique = /unique/i.test(item.rarity);
    const mods = rolled(item.mods ?? [], card);
    /* What raises one figure: the runes', or the item's own. */
    const raising = (runes, word) => raisedDefence(mods.filter((mod) => (mod.type === "augment") === runes).map((mod) => mod.text), word);
    return DEFENCES.flatMap(([equip, name]) => {
      const read = number(name);
      if (read === null) return [];
      const word = name.replace(" Rating", "");
      const rune = raising(true, word);
      const runed = Boolean(rune.percent || rune.flat);
      const raised = !/^(spirit|ward)$/.test(equip) && quality < 20 && !item.corrupted;
      /* Runes are not asked for: a copy may hold others, or none. */
      let total = read;
      if (runed) {
        const own = raising(false, word);
        const flat = rune.flat * (/^(spirit|ward)$/.test(equip) ? 1 : (100 + quality) / 100);
        total = (read / (1 + (own.percent + rune.percent) / 100) - flat) * (1 + own.percent / 100);
      }
      if (raised) total = (total * 120) / (100 + quality);
      total = Math.floor(total + 1e-9);
      return [{ label: `${name}: ${total}`, equip, ids: [], value: total, on: !unique,
        tag: [raised ? "at 20% quality" : "", runed ? "without runes" : ""].filter(Boolean).join(", "),
        hidden: unique, low: null, high: null }];
    });
  }

  /* Catalyst quality raises the modifiers of one kind, told by their wording. */
  const AFFECTS = {
    life: /\bLife\b/, mana: /\bMana\b/, defence: /Armour|Evasion|Energy Shield|Deflection/i,
    physical: /Physical/, fire: /Fire|all Elemental/, cold: /Cold|all Elemental/,
    lightning: /Lightning|all Elemental/, chaos: /Chaos/, attack: /Attack|Accuracy|Melee/,
    caster: /Spell|Cast/, speed: /Speed/, attribute: /Strength|Dexterity|Intelligence|Attributes/,
    minion: /Minion/,
  };

  function catalyst(written) {
    const found = String(written).match(/^\s*Quality \((.+?) Modifiers?\):?\s*\+(\d+)%/im);
    return found ? { type: found[1], quality: Number(found[2]) } : null;
  }

  /* A figure as it was before `quality` raised it. */
  const unraised = (number, quality) => (Number.isInteger(number)
    ? Math.sign(number) * Math.ceil((Math.abs(number) * 100) / (100 + quality) - 1e-9)
    : Math.round((number * 1000) / (100 + quality)) / 10);

  /* Restates the filters as they would read at another quality. */
  function requalify(filters, { type, quality }, to) {
    const kind = Object.keys(AFFECTS).find((key) => type.toLowerCase().includes(key));
    if (!kind) return;
    const scale = (number) => {
      if (to === quality) return number;
      if (!Number.isInteger(number)) return Math.round((number * (100 + to) * 10) / (100 + quality)) / 10;
      const rolled = Math.abs(unraised(number, quality));
      return Math.sign(number) * Math.floor((rolled * (100 + to)) / 100 + 1e-9);
    };
    const fixed = ["enchant", "skill"];
    for (const filter of filters) filter.read ??= { value: filter.value, label: filter.label };
    for (const filter of filters.filter((f) => !f.total && !f.equip && !f.counted)) {
      /* A 100% the line leaves out was never raised. */
      const raised = filter.read.value !== null && !filter.whole && !fixed.includes(filter.tag)
        && AFFECTS[kind].test(filter.read.label) && !/Maximum Quality/i.test(filter.read.label);
      filter.value = raised ? scale(filter.read.value) : filter.read.value;
      filter.gain = raised ? (100 + to) / 100 : 1; // its range is stated before quality
      filter.label = raised
        ? filter.read.label.replace(/\d+(?:\.\d+)?/g, (n) => String(scale(Number(n))))
        : filter.read.label;
    }
    for (const total of filters.filter((f) => f.total)) {
      const gained = filters.filter((f) => f.part && f.into.includes(total.ids[0]))
        .reduce((sum, part) => sum + (part.value - part.read.value) * (part.weights?.[total.ids[0]] ?? 1), 0);
      total.value = total.read.value + gained;
    }
  }

  /* The quality already in the filters' numbers. An item's copied text can give
     its rolls before quality while its card shows them after, which leaves no
     raised line of the text on the card. */
  function countedQuality(filters, { type, quality }, card) {
    const lines = cardLines(card).map((l) => l.plain);
    if (!lines.length) return quality;
    const tried = filters.map((f) => ({ ...f }));
    requalify(tried, { type, quality }, 0);
    const raised = filters.filter((f, at) => !f.total && tried[at].label !== f.label);
    const shown = raised.some((f) => lines.some((line) => line.includes(f.label)));
    return !raised.length || shown ? quality : 0;
  }

  /* An imported item's text can give a roll as its range, "(1-2)%". The card
     shows what was rolled; without it, the roll's place in the range does. */
  function rolled(mods, card) {
    /* Two modifiers can read alike, so each takes a line of its own: the one
       showing its range, or else the next of that wording. */
    const shown = cardLines(card).filter((line) => spanOf(line.runs));
    const taken = new Set();
    return mods.map((mod) => {
      const written = mod.text.match(RANGE);
      if (!written) return mod;
      const keyed = (other) => wording(other.text.replace(RANGE, "#"));
      const lines = shown.filter((line) => line.key === keyed(mod));
      const alike = lines.filter((line) => !taken.has(line));
      const own = String(spanOf(written.map((range) => [range, "", true])));
      /* A line showing another range is taken only when every modifier of the
         wording has a line. */
      const wanting = mods.filter((other) => other.text.match(RANGE) && keyed(other) === keyed(mod)).length;
      const actual = alike.find((line) => String(spanOf(line.runs)) === own) ?? (lines.length >= wanting ? alike[0] : undefined);
      if (actual) {
        taken.add(actual);
        return { ...mod, text: actual.plain, span: spanOf(actual.runs) };
      }
      return { ...mod, text: atRoll(mod.text, mod.roll), span: spanOf(written.map((range) => [range, "", true])) };
    });
  }

  /* `versions` is what PoEDB lists for a unique: for each item or version of
     that name, its base and the lines every copy has. */
  /* One name can cover several items, and several versions of one: those on
     this base, or all of them when there is only one base. */
  function versionsOn(versions, base) {
    const plain = (name) => String(name).replace(/^Rune(forged|mastered) /, "");
    const onBase = versions.filter((v) => plain(v.base) === plain(base));
    return onBase.length ? onBase : new Set(versions.map((v) => v.base)).size === 1 ? versions : [];
  }

  /* Whether a unique's line has a number no copy can roll: corruption can take one
     to between 0.78 and 1.22 of what it was. Further off, or within the range the
     item itself states (`own`), the listed range is of another time than the item. */
  function pushedPast(text, line, own) {
    const spans = [...line.matchAll(/\((-?\d+(?:\.\d+)?)-\+?(-?\d+(?:\.\d+)?)\)|-?\d+(?:\.\d+)?/g)]
      .map(([one, low, high]) => (low === undefined ? [Number(one), Number(one)] : [Number(low), Number(high)].sort((a, b) => a - b)));
    const numbers = (text.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (spans.length !== numbers.length) return false;
    const off = numbers.map((n, i) => {
      const [low, high] = spans[i];
      const slack = Number.isInteger(low) && Number.isInteger(high) ? 0 : 0.05; // the page and the item round apart
      if (n >= low - slack && n <= high + slack) return 0;
      /* A set number after the first, as in "for 4 seconds", is no part of the roll. */
      if ((i && low === high) || !n || (low >= 0 && n < 0) || (high <= 0 && n > 0)) return NaN;
      const [least, most] = low < 0 && high > 0 ? [0, Math.max(-low, high)] : [Math.abs(low), Math.abs(high)].sort((a, b) => a - b);
      const cut = slack ? (to) => to : Math.floor;
      return Math.abs(n) >= cut(least * 0.78) - slack && Math.abs(n) <= cut(most * 1.22) + slack ? 1 : NaN;
    });
    if (off.some(Number.isNaN)) return false;
    /* With two numbers off, `own` can't be told to be the range of either. */
    const past = numbers.filter((_, i) => off[i] === 1);
    return past.length > 1 || (past.length === 1 && !(own && past[0] >= Math.min(...own) && past[0] <= Math.max(...own)));
  }

  function filtersFor(item, { index, pseudo }, card = null, tierOf = () => undefined, versions = []) {
    const filters = [];
    const corruption = []; // what only corrupting can have given it: { text, scaled }
    const unmatched = [];
    const totals = new Map();
    /* "Local" is a modifier on the item's own numbers: a weapon's speed and
       accuracy, a shield's block, an armor piece's defences. */
    /* An item copied without its class is armor if it lists a defense. */
    const kind = category(item)
      ?? (cardLines(card).some((line) => /^(Armour|Evasion|Energy Shield|Runic Ward): \d/.test(line.plain)) ? "armour" : "");
    const localTo = (text) => (/Attack Speed|Accuracy/i.test(text) ? /^weapon/
      : /Block chance/i.test(text) ? /^armour\.(shield|buckler)/
      : /^armour(?!\.quiver)/).test(kind);
    const unique = /unique/i.test(item.rarity);
    const ranges = rangesOf(card);
    const ranged = cardLines(card).some((line) => spanOf(line.runs));

    const kindName = kindOf(item);
    /* The trade filters a modifier's words match; `negated` where "reduced" had
       to be read as "increased", which the site lists as its negative. */
    const matched = (text, type) => {
      const wanted = type === "explicit" ? SOURCES : [type];
      const listed = (words) => plainest((index.get(wording(words)) ?? []).filter((m) => wanted.includes(m.group)));
      /* The one listed for this kind of item is the one its copies carry. */
      const find = (words) => [kindName && `${words} (${kindName})`, words, `${words} (Global)`]
        .reduce((found, asked) => (found.length || !asked ? found : listed(asked)), []);
      const matches = find(text);
      const full = matches.length || !wholly(text) ? [] : find(wholly(text));
      if (full.length) return { negated: false, matches: full, whole: true };
      const negated = !matches.length && /\breduced\b/i.test(text);
      return { negated, matches: negated ? find(text.replace(/\breduced\b/i, "increased")) : matches };
    };
    const covering = versionsOn(versions, item.base);
    /* A unique's own allocations are listed as enchantments, like an anointment. */
    const allocates = covering.some((v) => v.lines.some((line) => /^Allocates /.test(line)));
    /* A build code can carry a unique's flavor text among its modifiers: words
       with no figures that no version lists. */
    const flavor = (text) => unique && covering.length > 0 && !/\d/.test(text)
      && !covering.some((v) => v.lines.some((line) => wording(line) === wording(text)));

    const defences = [...defencesOf(item, card), ...damageOf(item, card)];
    /* Asking for one element rules out the weapons that add another. */
    for (const figure of defences.filter((d) => d.damageKinds)) {
      figure.damageExcluded = Object.fromEntries(ELEMENTS.map((element) => [element, ELEMENTS.filter((other) => other !== element)
        .flatMap((other) => plainest(index.get(wording(`Adds 1 to 2 ${other} Damage`)) ?? []).filter((m) => m.group !== "pseudo").map((m) => m.id))]));
    }
    /* What is socketed is priced by itself, and is no part of the item's search. */
    const carried = item.mods.filter((mod) => mod.type !== "augment");
    for (const mod of unwrap(rolled(carried, card), index)) {
      if (item.corrupted) {
        const lines = !unique || mod.type !== "explicit" ? [] : covering.flatMap((v) => v.lines
          .filter((line) => wording(line.replace(RANGE, "#")) === wording(mod.text)));
        /* What is instilled is an enchantment too. */
        const added = mod.type === "enchant" && !/^Allocates /.test(mod.text);
        const scaled = !item.sanctified && lines.length > 0 && lines.every((line) => pushedPast(mod.text, line, mod.range ? [mod.range.min, mod.range.max] : mod.span || ranges(mod.text) || null));
        if (added || scaled) corruption.push({ text: mod.text, scaled });
      }
      const tier = mod.type === "explicit" ? tierOf(said(mod.text), mod) : undefined;
      const into = []; // the totals this modifier adds to
      const weights = {};
      for (const [name, pattern, times] of unique ? [] : TOTALS) {
        const found = mod.text.match(pattern);
        const entry = found && pseudo.find((e) => name.test(e.text));
        if (!entry) continue;
        const total = totals.get(entry.id)
          ?? { label: titled(entry.text), ids: [entry.id], value: 0, on: true, tag: "pseudo", total: true,
            unit: entry.text.includes("#%") ? "%" : "", tiers: [], parts: 0, low: 0, high: 0 };
        total.value += Number(found[1]) * times;
        total.parts += 1;
        /* Which elements it covers: the site can ask for that number too. */
        if (/total elemental resistance/i.test(entry.text)) {
          const all = /all Elemental/i.test(mod.text);
          total.elements ??= new Set();
          for (const element of ["Fire", "Cold", "Lightning"]) {
            if (all || mod.text.includes(element)) total.elements.add(element);
          }
        }
        if (tier) total.tiers.push(tier);
        /* A total can reach the sum of its parts' ranges. */
        const [low, high] = mod.span || ranges(mod.text) || [Number(found[1]), Number(found[1])];
        total.low += low * times;
        total.high += high * times;
        totals.set(entry.id, total);
        into.push(entry.id);
        weights[entry.id] = times;
      }
      /* A modifier counted in a total is also kept by itself, for searching by
         the item's own modifiers instead. */
      const part = into.length > 0;

      let { matches, negated, whole } = matched(mod.text, mod.type);
      const preferred = matches.filter((m) => m.local === localTo(m.text));
      if (preferred.length) matches = preferred;
      if (!matches.length) {
        const plainLine = mod.type === "explicit" && !mod.origin; // where flavor text lands
        if (!part && !(plainLine && flavor(mod.text))) unmatched.push(mod.text);
        continue;
      }
      /* A modifier on the item's own defenses is already in their total. */
      const local = matches.some((m) => m.local);
      const defence = !part && !unique
        && defences.find((d) => (local || d.equip === "ward" || d.equip === "spirit") && INSIDE[d.equip]?.test(mod.text.trim()));
      if (defence) {
        if (tier) (defence.tiers ??= []).push(tier);
        continue;
      }
      /* A modifier of one element, which the site lists for the others too, can be
         asked for in any of them. Every copy of a unique has the same one. */
      const element = !unique && new Set(mod.text.match(ELEMENT)).size === 1 ? mod.text.match(ELEMENT)[0] : null;
      const kin = !element ? [] : ELEMENTS.map((one) => one.replace(/^./, (c) => c.toUpperCase())).filter((one) => one !== element)
        .map((one) => matched(mod.text.replace(ELEMENT, one), mod.type)).filter((other) => other.negated === negated)
        .map((other) => other.matches.filter((m) => m.local === matches[0].local).map((m) => m.id)).filter((ids) => ids.length);
      const rolled = whole ? 100 : value(mod.text, negated ? matches[0].text.replace(/\bincreased\b/i, "reduced") : matches[0].text);
      const known = mod.span || ranges(mod.text);
      const [low, high] = known || [null, null];
      /* A number with only one possible roll fills both boxes. */
      const fixed = unique && ranged && known !== false && mod.type !== "skill" && rolled !== null && low === high;
      /* A unique's own modifiers: the ones it can be searched by with no other copy's in mind. */
      const own = unique && (SOURCES.includes(mod.type) || mod.type === "implicit"
        || (allocates && mod.type === "enchant" && /^Allocates /.test(mod.text)));
      const choice = matches.some((m) => m.id.includes("|"));
      /* What PoEDB's versions of a unique write for this modifier. */
      const keys = [mod.text, ...(negated ? [mod.text.replace(/\breduced\b/i, "increased")] : [])].map(wording);
      const listed = covering.map((v) => (mod.type === "implicit" ? v.implicits ?? [] : v.lines)
        .find((line) => keys.includes(wording(line.replace(RANGE, "#")))));
      const ranging = listed.some((line) => line?.match(RANGE));
      const constant = !ranging && listed.length > 0 && listed.every((line) => line && line === listed[0]);
      /* Of those, only what rolls starts ticked: a number every copy shares
         narrows nothing. Where PoEDB and the item can't tell, it is ticked. */
      const rolls = () => {
        if (known === false) return true;
        if (known) return known[0] !== known[1];
        if (ranging) return true;
        if (constant || whole) return false;
        /* The item shows ranges and none for this number: an implicit, or any
           line with nothing from PoEDB to go by, does not roll. */
        return !(fixed && !mod.origin && (!covering.length || mod.type === "implicit"));
      };
      /* A requirement, a cost or damage taken can be better lower, so no number is
         asked for; recouped damage and damage taken as another kind are benefits. */
      const either = !/Recouped|Damage taken as|\bless\b.*\bDamage taken\b/i.test(mod.text)
        && /\bRequirements?\b|\bCosts?\b(?! Efficiency)|\bDamage taken\b|\bless\b(?!.*penalty)/i.test(mod.text);
      filters.push({
        label: mod.type === "skill" ? mod.text.replace(/^Grants Skill:\s*/i, "") : mod.text,
        ids: matches.map((m) => m.id),
        ...(kin.length && rolled !== null ? { damageKind: element.toLowerCase(), anyElement: [
          { element: "any", ids: [...new Set([...matches.map((m) => m.id), ...kin.flat()])] },
          { element: element.toLowerCase(), ids: matches.map((m) => m.id) }] } : {}),
        value: rolled,
        tag: mod.origin ?? mod.type,
        tiers: tier ? [tier] : [],
        low, high, negated, fixed, whole: Boolean(whole), capped: cappedFor(mod.text),
        /* A unique's own allocations are rolled with it, not instilled. */
        native: unique && allocates && mod.type === "enchant" && /^Allocates /.test(mod.text),
        /* A modifier with only one possible roll. Corruption can move its
           number, and it is still that modifier. */
        exact: !ranging && (constant || fixed || Boolean(whole) || (low !== null && low === high)),
        hidden: mod.type === "skill", explicit: mod.type === "explicit",
        on: unique ? own && rolls() : !part && mod.type === "explicit" && KEY_MODS.test(mod.text),
        /* A choice's number names which one it is, such as a jewel's seed: no
           minimum or maximum follows from it. "+# to Level of all …" is a roll. */
        open: own && (either || (choice && !matches.some((m) => /^\+#/.test(m.text)))),
        ...(part ? { part: true, into, weights } : {}),
      });
    }

    /* A modifier without a number can be on an item more than once, and the
       number of copies can matter: they make one filter asking for that many. */
    const single = [];
    const copies = new Map();
    for (const filter of filters) {
      const same = filter.value === null ? copies.get(`${filter.tag} ${filter.label}`) : null;
      if (same) { same.copies += 1; continue; }
      if (filter.value === null) copies.set(`${filter.tag} ${filter.label}`, Object.assign(filter, { copies: 1 }));
      single.push(filter);
    }
    /* How many to ask for is a choice, for a Mage's Legacy and anything repeated. */
    for (const filter of copies.values()) {
      if (filter.copies === 1 && !/^Legacy of /.test(filter.label)) continue;
      Object.assign(filter, { counted: true, min: filter.copies, max: filter.copies });
    }

    /* The modifiers behind a total sit with it, so swapping one for the other
       changes nothing else on screen. */
    const counter = pseudo.find((e) => /^# total Elemental Resistances$/i.test(e.text));
    const summed = [...totals.values()].flatMap((total) => [
      total,
      /* How many resistances make up the total goes with it. */
      ...(total.elements && counter
        ? [{ label: "total Elemental Resistances", ids: [counter.id], value: total.elements.size,
          on: true, tag: "pseudo", alongside: total.ids[0] }]
        : []),
      ...single.filter((f) => f.part && f.into[0] === total.ids[0]),
    ]);
    const all = [...defences, ...summed, ...single.filter((f) => !f.part)];
    favorDamage(item, all);
    favorSmall(item, all);
    for (const filter of all) if (!filter.counted) Object.assign(filter, bounds(filter));
    return { filters: all, unmatched, corruption };
  }

  function buildQuery({ filters, category: option, name, type, sockets = null, corrupted = null, itemLevel = null, level = null, quality = null, ward = null }) {
    const chosen = filters.filter((f) => f.on);
    const bound = (number) => number != null && !Number.isNaN(number);
    const range = (min, max) => ({ ...(bound(min) ? { min } : {}), ...(bound(max) ? { max } : {}) });
    const flip = (number) => (bound(number) ? -number : null);
    const stat = (id, { min, max, negated }) => {
      if (!bound(min) && !bound(max)) return { id };
      return { id, value: negated ? range(flip(max), flip(min)) : range(min, max) };
    };
    const counted = (f) => f.counted && (bound(f.min) || bound(f.max));
    const free = (f) => Boolean(f.anyElement) && f.damageKind === "any";
    const stats = chosen.filter((f) => !f.equip && !counted(f) && !free(f));
    /* In any element, two modifiers of one kind ask for two such, and one kept to
       its own element is one of them. The loosest of their numbers stands for all. */
    const kinds = new Map();
    for (const f of chosen.filter(free)) kinds.set([...f.ids].sort().join(), f.ids);
    const loosest = (numbers, pick) => (numbers.every(bound) ? pick(...numbers) : null);
    const anyOf = [...kinds].map(([key, ids]) => {
      const alike = chosen.filter((f) => f.anyElement && [...f.anyElement[0].ids].sort().join() === key);
      const asked = { negated: alike[0].negated, min: loosest(alike.map((f) => f.min), Math.min), max: loosest(alike.map((f) => f.max), Math.max) };
      return { type: "count", value: { min: new Set(alike.map((f) => f.anyElement[1].element)).size }, filters: ids.map((id) => stat(id, asked)) };
    });
    const query = {
      status: { option: "securable" },
      stats: [
        { type: "and", filters: stats.filter((f) => f.ids.length === 1).map((f) => stat(f.ids[0], f)) },
        /* The few modifiers the site lists twice under the same words. */
        ...stats.filter((f) => f.ids.length > 1).map((f) =>
          ({ type: "count", value: { min: 1 }, filters: f.ids.map((id) => stat(id, f)) })),
        ...anyOf,
        /* A weighted sum is what counts each copy. */
        ...chosen.filter(counted).map((f) =>
          ({ type: "weight", value: range(f.min ?? 1, f.max), filters: f.ids.map((id) => ({ id, value: { weight: 1 } })) })),
      ],
    };
    for (const { damageKind, damageExcluded } of chosen.filter((x) => x.damageExcluded && x.damageKind !== "any")) {
      query.stats.push({ type: "not", filters: damageExcluded[damageKind].map((id) => ({ id })) });
    }
    if (name) query.name = name;
    if (type) query.type = type;
    const sections = {};
    const put = (section, key, what) => { ((sections[section] ??= { filters: {} }).filters)[key] = what; };
    if (option) put("type_filters", "category", { option });
    if (itemLevel !== null) put("type_filters", "ilvl", { min: itemLevel });
    if (quality !== null) put("type_filters", "quality", { min: quality });
    for (const f of chosen.filter((x) => x.equip)) put("equipment_filters", f.equip, range(f.min, f.max));
    if (ward === false) put("equipment_filters", "ward", { max: 0 });
    else if (ward && !sections.equipment_filters?.filters.ward) put("equipment_filters", "ward", { min: 1 });
    if (sockets !== null) put("equipment_filters", "rune_sockets", { min: sockets });
    if (level !== null) put("req_filters", "lvl", { max: level });
    if (corrupted !== null) put("misc_filters", "corrupted", { option: String(corrupted) });
    if (Object.keys(sections).length) query.filters = sections;
    return query;
  }

  /* The kinds PoEDB's bases give up to two sockets; the rest have one. */
  const TWO_SOCKETS = /^(armour\.chest|weapon\.(two\w+|bow|crossbow|staff|warstaff|talisman))$/;
  function socketsOf(gear, item) {
    const kind = category(item) ?? "";
    if (!/^(armour|weapon)/.test(kind) || kind === "armour.quiver") return null;
    const written = String(gear.text).match(/^\s*Sockets:\s*(.+)$/im)?.[1].trim().split(/\s+/).length;
    const count = gear.sockets?.length ?? written ?? 0;
    /* More than its kind can have by itself, which a buyer pays for. */
    const usual = TWO_SOCKETS.test(kind) ? 2 : 1;
    return { count, usual, extra: count > usual };
  }
  /* Whether corruption gave it one of them. An exceptional copy has one more than
     its kind too, so only a second one says so. A unique can have its own number,
     which its page lists among its modifiers. */
  function socketCorrupted(sockets, item, versioned) {
    if (!sockets || !item.corrupted) return false;
    if (!/unique/i.test(item.rarity)) return sockets.count > sockets.usual + 1;
    const own = (v) => Number(v.lines.join("\n").match(/Has (\d+) Augment Sockets?/i)?.[1]) || sockets.usual;
    return versioned.length > 0 && versioned.every((v) => sockets.count > own(v) + 1);
  }
  /* What on a corrupted item can only have come from that, in words. */
  function fromCorruption(item, corruption, sockets, versioned, written) {
    if (!item.corrupted) return [];
    const kind = category(item) ?? "";
    /* Quality on jewellery and jewels moves their modifiers' numbers too. */
    const polished = /^\s*(Quality \([^)]+\):?\s*\+|CatalystQuality:\s*[1-9])/im.test(written);
    /* A waystone's enchantments are instilled. */
    const worn = /^(accessory|armour|weapon|jewel)/.test(kind);
    /* Nothing else takes a flask or charm past 20%. */
    const quality = /\b(flask|charm)s?\b/i.test(`${item.cls ?? ""} ${item.slot ?? ""}`) ? Number(written.match(/^\s*Quality:\s*\+?(\d+)/im)?.[1]) || 0 : 0;
    return [...corruption.filter((one) => (one.scaled ? !polished : worn)).map((one) => one.text),
      ...(socketCorrupted(sockets, item, versioned) ? [`${sockets.count} sockets`] : []),
      ...(quality > 20 ? [`${quality}% quality`] : [])];
  }

  async function slugFor(query) {
    const stream = new Blob([JSON.stringify(query)]).stream().pipeThrough(new CompressionStream("gzip"));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  /* ------------------------------------------------------------------ UI */

  let stats = null; // the trade site's own filter list, fetched once per page
  const loadStats = () => (stats ??= (async () => {
    const api = /(^|\.)pathofexile2\.com$/.test(window.location.hostname) ? "trade" : "trade2";
    const response = await fetch(`/api/${api}/data/stats`, { credentials: "include" });
    if (!response.ok) throw new Error(`stats ${response.status}`);
    return statIndex((await response.json()).result);
  })().catch((err) => { stats = null; throw err; }));

  /* The trade site's base types that can be worn or socketed into a map. A
     failed read gives none and is tried again next time. */
  const WORN_GROUPS = /^(accessory|armour|flask|jewel|weapon|sanctum|map)$/;
  let bases = null;
  const loadListed = () => (bases ??= (async () => {
    const api = /(^|\.)pathofexile2\.com$/.test(window.location.hostname) ? "trade" : "trade2";
    const response = await fetch(`/api/${api}/data/items`, { credentials: "include" });
    if (!response.ok) throw new Error(`items ${response.status}`);
    return (await response.json()).result.filter((group) => WORN_GROUPS.test(group.id))
      .flatMap((group) => group.entries.map(({ name = null, type }) => ({ name, type })));
  })().catch(() => { bases = null; return []; }));
  const loadBases = async () => (await loadListed()).map((entry) => entry.type);

  /* The runic version of a base, which the site lists as a base of its own and
     has no filter for: this item's own, or the one listed for it. */
  const RUNED = /^Rune(mastered|forged) /;
  const unruned = (base) => String(base ?? "").replace(RUNED, "");
  const runedBase = (item, listed) => (RUNED.test(item.base) ? item.base
    : listed.find((entry) => RUNED.test(entry.type) && unruned(entry.type) === item.base
      && (!/unique/i.test(item.rarity) || entry.name === item.name))?.type ?? null);

  /* What to ask for so that only runic copies are found (`runed` true), only
     others (false) or both (null). By category it goes by Runic Ward, which
     every runic piece of armor has and no other does. */
  function runedQuery(runed, { item, byType, option, version }) {
    const unique = /unique/i.test(item.rarity);
    if (byType && !version) return { type: item.base, ward: null };
    if (byType) return { type: runed === null ? (unique ? null : item.base) : runed ? version : unruned(item.base), ward: null };
    return { type: null, ward: /^armour/.test(option) ? runed : null };
  }

  /* The base type inside a magic item's name: the longest listed one it holds,
     looked for before its "of" ending first. */
  function magicBase(name, types) {
    const within = (text) => types.reduce((best, type) => (type.length > best.length && ` ${text} `.includes(` ${type} `) ? type : best), "");
    return within(String(name).replace(/ of .*$/, "")) || within(String(name)) || null;
  }

  const opened = () => {
    try { return JSON.parse(sessionStorage.getItem(OPEN_KEY)) ?? {}; } catch { return {}; }
  };
  const setOpened = (next) => {
    const was = opened();
    /* A sheathed search stays so only while its item is the open one. */
    if (next.slot !== was.slot || next.listing !== was.listing) delete next.sheathed;
    sessionStorage.setItem(OPEN_KEY, JSON.stringify(next));
  };
  /* One sheet is open at a time. `byDefault` marks the one that is open until
     another is chosen or it is closed. */
  const isOpen = (key, byDefault = false) => {
    const now = opened();
    return now.key === key || (byDefault && !now.key && !now.closed);
  };
  const toggle = (key, byDefault) => {
    setOpened(isOpen(key, byDefault) ? { closed: true } : { key });
    PH.panel.refresh();
  };

  const status = new Map(); // build key -> { busy } or a failed read

  async function read(build, key, save = false) {
    let stopped = false;
    const job = PH.solved.startJob("equipped items to be read", () => {
      stopped = true;
      status.delete(key);
      PH.panel.refresh();
    });
    status.set(key, { busy: true, job });
    PH.panel.refresh();
    const result = await PH.solved.builds("gear", build, save, job);
    if (stopped) return { cancelled: true };
    PH.solved.endJob(job);
    /* Cancelled on Solved Exile's own cover, which leaves nothing to report. */
    if (result.cancelled) status.delete(key);
    else if (result.items) {
      status.delete(key);
      const all = (await PH.browserAPI.storage.local.get(GEAR_KEY))[GEAR_KEY] ?? {};
      const times = (await PH.browserAPI.storage.local.get(READ_AT_KEY))[READ_AT_KEY] ?? {};
      await PH.browserAPI.storage.local.set({
        [GEAR_KEY]: { ...all, [key]: result.items },
        [READ_AT_KEY]: { ...times, [key]: Date.now() },
      });
    } else status.set(key, result);
    PH.panel.refresh();
    /* Reading changes which build Solved Exile has open. */
    PH.builds.checkSolved();
    return result;
  }

  /* How a read is going, or how it failed, for the build's title bar. */
  function notice(build, key, remove, add) {
    const state = status.get(key);
    if (!state) return null;
    if (state.busy) return PH.solved.progressBox(state.job);
    return PH.solved.problem({
      message: state.error,
      save: state.unsaved ? () => read(build, key, true) : null,
      discard: state.unsaved ? () => read(build, key, "discard") : null,
      retry: () => read(build, key),
      /* A build Solved Exile no longer holds can be let go from here. */
      remove: /isn't in Solved Exile any more/.test(state.error) ? remove : null,
      add: /“Add to Solved Exile”/.test(state.error) && add ? () => { status.delete(key); add(); } : null,
      close: () => clear(key),
    });
  }
  const failed = (key) => Boolean(status.get(key)?.error);
  function clear(key) {
    status.delete(key);
    PH.panel.refresh();
  }

  const UNDER_KEY = "ph.find.under";
  const underBy = () => Number(localStorage.getItem(UNDER_KEY) ?? 10);

  /* A modifier's wording with its numbers picked out. A total's wording
     carries no number of its own, so its sum leads. */
  function worded({ label, value: rolled, unit = "", tag }) {
    const { el } = PH.ui;
    const parts = label.split(/([+-]?\d+(?:\.\d+)?%?)/)
      .map((part, at) => (at % 2 ? el("b", { text: part }) : part));
    if (tag === "pseudo" && rolled !== null) {
      return el("span", { class: "ph-find-text" }, el("b", { text: `${rolled}${unit}` }), ` ${label.replace(/^./, (c) => c.toLowerCase())}`);
    }
    return el("span", { class: "ph-find-text" }, ...parts);
  }

  /* The emotions that instil an allocated passive, and what they cost. */
  function recipeOf(label) {
    const found = String(label).match(/^Allocates (.+)$/i);
    const list = found && window.PH.anoints?.recipes[found[1].trim().toLowerCase()];
    return list ? list.map((three) => three.map((at) => PH.anoints.emotions[at])) : null;
  }

  function recipeView(recipes) {
    const { el } = PH.ui;
    const box = el("div", { class: "ph-find-recipe" }, el("span", { class: "ph-build-hint", text: "Reading poe.ninja…" }));
    PH.browserAPI.runtime.sendMessage({ type: "GET_SOCKETABLE_PRICES" }).then((response) => {
      const priced = new Map((response?.ok ? response.data.items : []).map((i) => [i.name.toLowerCase(), i]));
      box.replaceChildren(...recipes.flatMap((three) => {
        const items = three.map((name) => priced.get(name.toLowerCase()));
        const lines = three.map((name, at) => el("div", { class: "ph-find-emotion" },
          el("span", { text: name }), el("span", { text: items[at] ? amounts(items[at]).main : "no price" })));
        if (items.every(Boolean)) {
          const sum = (key) => items.reduce((total, item) => total + item[key], 0);
          lines.push(el("div", { class: "ph-find-emotion ph-find-emotion-total" }, el("span", { text: "Cost to instil" }),
            el("span", { text: amounts({ divine: sum("divine"), exalted: sum("exalted"), chaos: sum("chaos") }).main })));
        }
        return lines;
      }));
    });
    return box;
  }

  function badges(filter) {
    const { el } = PH.ui;
    const list = [];
    if (filter.tag) {
      const text = filter.tag === "pseudo" && filter.parts > 1 && !filter.elements ? `pseudo × ${filter.parts}` : filter.tag;
      list.push(el("span", { class: `ph-find-tag ph-find-tag-${filter.tag.split(" ")[0]}`, text }));
    }
    for (const tier of [...(filter.tiers ?? [])].sort()) {
      list.push(el("span", { class: `ph-find-tier ph-find-tier-${tier.slice(1)}`, text: `Tier ${tier.slice(1)}` }));
    }
    return list.length ? el("span", { class: "ph-find-tags" }, ...list) : null;
  }

  /* Each item's search as last changed, kept with its price: searching with
     the same filters again is what carries a price history on. */
  const PICKS_KEY = "ph.find.picks";
  const allPicks = () => {
    try { return JSON.parse(localStorage.getItem(PICKS_KEY)) ?? {}; } catch { return {}; }
  };
  /* Rows kept from when a filter named every kind of a modifier, or when a
     jewel's went by the filter meant for other items. */
  const nowKeyed = (key) => String(key).replace("explicit.stat_1604736568", "explicit.stat_1030153674").replace(/\|(?:fractured|desecrated|crafted)\.(stat_\d+(?:\|\d+)?)(?=\||$)/g,
    (tagged, stat) => (`${key}|`.includes(`|explicit.${stat}|`) ? "" : tagged));
  const picksFor = (id) => ({
    read: () => allPicks()[priceKey(id)] ?? null,
    write: (value) => {
      const key = priceKey(id);
      const { [key]: old, ...rest } = allPicks();
      if (!value && !old) return;
      if (value) rest[key] = value;
      localStorage.setItem(PICKS_KEY, JSON.stringify(Object.fromEntries(Object.entries(rest).slice(-40))));
    },
  });
  /* Saving a pasted item keeps its search as it was set. */
  const keepPicks = (text, value) => value && picksFor(`saved|${text}`).write(value);
  /* What a row is known by, whichever others are listed with it. */
  /* The filters of the item's own modifier, whatever element it is asked for in. */
  const ownIds = (f) => f.anyElement?.[1].ids ?? f.ids;
  const rowKey = (f) => [f.equip ?? "", f.total ? "total" : f.part ? "part" : "", ...ownIds(f)].join("|");
  /* Whether a row's modifier is among those an element's damage leaves out. */
  const clashes = (f, out) => ownIds(f).some((id) => out.includes(id));

  /* The filters on offer: totals, or the modifiers that add up to them. With
     modifiers on, a total can be taken back by itself (`whole`, by its id). */
  const offered = (filters, split, whole = new Set()) => filters.filter((f) => {
    if (f.total) return !split || whole.has(f.ids[0]);
    if (f.alongside) return !split || whole.has(f.alongside);
    return !f.part || (split && f.into.some((id) => !whole.has(id)));
  });

  /* Turning to modifiers ticks those behind a ticked total. */
  function followTotals(filters, ids = null) {
    const on = new Set(filters.filter((f) => f.total && f.on).map((f) => f.ids[0]));
    for (const filter of filters.filter((f) => f.part && (!ids || f.into.some((id) => ids.includes(id))))) {
      filter.on = filter.into.some((id) => on.has(id));
    }
  }

  function filterForm(gear, context) {
    const { el } = PH.ui;
    /* A build code's item carries its base, a magic one's taken out of its name. */
    const item = { ...(gear.item ?? parseItem(gear.text)), ...(gear.base && !gear.item ? { base: gear.base } : {}), cls: gear.cls, slot: gear.slot,
      corrupted: /^\s*(Twice )?Corrupted\s*$/im.test(gear.text),
      sanctified: /^\s*Sanctified\s*$/im.test(gear.text) };
    const unique = /unique/i.test(item.rarity);
    /* Only an amulet is instilled: on a jewel the emotions add a modifier of
       their own, and a Megalomaniac's allocations are rolled when identified. */
    const instilled = (filter) => (!filter.native && /amulet/i.test(`${item.cls ?? ""} ${item.slot ?? ""} ${item.base}`)
      ? recipeOf(filter.label) : null);
    const form = el("div", { class: "ph-find-form" }, el("div", { class: "ph-build-hint", text: "Reading the trade site's filters…" }));

    /* A saved item's text lacks what raised its figures, so PoEDB is not asked. */
    const worn = unique || gear.saved ? [] : pieceRows(gear).rows;
    const page = worn.length ? pageSoon(gear) : null;
    /* A magic or normal item is named around its base, which is what the site searches by. */
    const plain = /^(magic|normal)$/i.test(item.rarity);
    const versions = unique ? poolSoon(item.name, 3000, "GET_UNIQUE_MODS") : [];
    const weapon = armed(gear) ? baseDamage(gear, 3000) : [];
    /* Whether an implicit rolls is its base's to say, where the card doesn't. */
    const shown = rangesOf(gear.card);
    const unsure = !unique && (item.mods ?? []).some((mod) => mod.type === "implicit" && /\d/.test(mod.text)
      && !mod.text.match(RANGE) && !shown(mod.text));
    const implicits = !unsure ? [] : Promise.resolve(plain ? loadBases() : null)
      .then((types) => poolSoon((types && magicBase(item.name, types)) || item.base, 3000, "GET_BASE_IMPLICITS"));
    Promise.all([loadStats(), page ? page.then((name) => (name ? poolSoon(name) : [])) : [], plain ? loadBases() : [], versions, weapon, implicits, loadListed()])
      .then(([index, pool, types, copies, base, built, everything]) => {
      if (plain) item.base = magicBase(item.name, types) ?? item.base;
      const listed = built.length ? [{ base: item.base, lines: [], implicits: built }] : copies;
      const laid = pool.length && /^Rarity:\s*(rare|magic)/im.test(gear.text) ? joinHybrids(worn, pool, mostOf(gear), rolledText(gear)) : worn;
      const rolls = pieceRolls(gear, pool.length ? laid : [], pool);
      const tiers = new Map(laid.filter((row) => rolls.get(row)?.tier).map((row) => [said(row.text), `T${rolls.get(row).tier}`]));
      /* A pasted or trade-saved item states each affix's tier itself. */
      const tierOf = gear.stated ? (line, mod) => mod.affix?.code && `T${mod.affix.code.slice(1)}` : (line) => (gear.filed ?? tiers).get(line);
      /* A build code's card states no figures; its text does, but for damage. */
      const card = fromCode(gear) ? { ...gear.card, lines: [...(gear.card?.lines ?? []), null,
        ...codeFigures(gear.text, damageFigures(gear, base))] } : gear.card;
      const { filters, unmatched, corruption } = filtersFor(item, index, card, tierOf, listed);
      const option = category(item);
      const sockets = socketsOf(gear, item);
      const written = [gear.text, ...cardLines(card).map((l) => l.plain)].join("\n");
      const itemLevel = Number(written.match(/^Item Level:?\s*(\d+)/im)?.[1]) || null;
      const level = Number(written.match(/^Requires:?\s*Level:?\s*(\d+)/im)?.[1]) || null;
      /* A unique that only drops corrupted has no other copies to find. */
      const versioned = versionsOn(listed, item.base);
      const corrupt = item.corrupted || (unique && versioned.length > 0 && versioned.every((v) => v.corrupted));
      const version = runedBase(item, everything);
      /* On jewellery, quality is rarely the usual, and moves its modifiers. */
      const polish = String(option).startsWith("accessory") ? catalyst(written) : null;
      const given = fromCorruption(item, corruption, sockets, versioned, written);
      const choice = {
        name: unique, type: unique || !option, category: !unique && Boolean(option),
        sockets: sockets?.extra ? sockets.count : null,
        /* As the item is, but that an ordinary rare is searched for among both. */
        runed: RUNED.test(item.base) ? true : version && (unique || !option) ? false : null,
        corrupted: given.length ? true : corrupt ? null : false,
        itemLevel: null, level: null, quality: null,
      };
      /* The filters read without quality until it is asked for. */
      const counted = polish && { type: polish.type, quality: countedQuality(filters, polish, gear.card) };
      /* An item's search opens as it was left. */
      const picks = gear.picks?.read();
      Object.assign(choice, picks?.choice);
      if (counted) requalify(filters, counted, choice.quality ?? 0);
      const link = el("a", { class: "ph-trade-link ph-find-go" }, "Search trade");
      let split = picks?.split ?? false; // by the item's own modifiers
      const whole = new Set(picks?.whole); // totals taken back
      if (split) followTotals(filters);

      let latest = 0;
      let first = null; // the search as it opened
      let changed = Boolean(picks);
      const update = async () => {
        const turn = ++latest;
        /* Kept only once something in it is changed, so that one left alone
           still follows what is learned about the item later. */
        const now = { choice, split, whole: [...whole], filters: filters.map((f) => {
          /* Numbers nobody set go on following the margin, which every search shares. */
          const { min, max, offered } = f.hand;
          return [f.on, min ? f.min : null, max ? f.max : null, f.damageKind, rowKey(f), !(min || max || offered), [min, max, offered]];
        }) };
        first ??= JSON.stringify(now);
        changed ||= JSON.stringify(now) !== first;
        if (changed) gear.picks?.write(now);
        const { type, ward } = runedQuery(choice.runed, { item, byType: choice.type, option, version });
        const query = buildQuery({
          filters: offered(filters, split, whole),
          category: choice.category ? option : null,
          name: choice.name ? item.name : null,
          type, ward,
          sockets: choice.sockets,
          corrupted: choice.corrupted,
          itemLevel: choice.itemLevel,
          level: choice.level,
          quality: choice.quality,
        });
        const figures = Object.keys(query.filters?.equipment_filters?.filters ?? {})
          .filter((key) => key !== "rune_sockets" && (key !== "ward" || filters.some((f) => f.on && f.equip === "ward")));
        const bare = !query.name && !query.type && !figures.length && !query.stats.some((group) => group.filters.length);
        const slug = await slugFor(query);
        const location = { version: "2", type: "search", slug };
        const url = PH.location.buildUrl(location, PH.location.resolveLeague({ version: "2" }, context));
        if (turn !== latest) return;
        if (url) link.href = url;
        else link.textContent = "Open a search first to set the league";
        link.dataset.bare = bare ? "1" : "";
        unpriced.hidden = !(bare && flyout && (flyout.equipped || flyout.price));
      };
      const unpriced = el("div", { class: "ph-build-hint", text: "Nothing about this item is ticked, so no price is recorded for it." });
      unpriced.hidden = true;

      /* The wheel over a value moves it: up raises it, down lowers it. */
      const onWheel = (node, move) => node.addEventListener("wheel", (e) => {
        if (!e.deltaY) return;
        e.preventDefault();
        move(e.deltaY < 0 ? 1 : -1);
      }, { passive: false });

      /* A number box whose content is selected on entry, ready to be typed over. */
      const box = (label, value, changed, onEmpty) => {
        const input = el("input", { type: "number", class: "ph-find-min", "aria-label": label });
        input.value = value ?? "";
        input.addEventListener("focus", () => {
          if (input.value === "" && onEmpty) { input.value = onEmpty() ?? ""; changed(input.value === "" ? null : Number(input.value), true); }
          setTimeout(() => input.select());
        });
        input.addEventListener("input", () => changed(input.value === "" ? null : Number(input.value)));
        onWheel(input, (by) => {
          const from = input.value === "" ? Number(onEmpty?.() ?? 0) : Number(input.value);
          /* A value that starts at or above nothing stops there. */
          const to = Math.round((from + by) * 100) / 100;
          input.value = from >= 0 ? Math.max(0, to) : to;
          changed(Number(input.value));
        });
        return input;
      };

      /* A chip that steps through its states on each press. */
      const cycle = (label, step, lit) => {
        const node = el("button", { type: "button", class: "ph-find-chip" });
        const paint = () => {
          node.textContent = label();
          node.setAttribute("aria-pressed", String(lit()));
        };
        node.addEventListener("click", () => { step(); paint(); update(); });
        node.phPaint = paint;
        paint();
        return node;
      };

      /* The exact base, or anything in its class. A unique is found by name. */
      const kindChip = () => {
        if (unique) return null;
        const kind = gear.cls ?? gear.slot.replace(/\s*\d+$/, "");
        return cycle(
          () => (choice.category ? `Category: ${kind.replace(/^./, (c) => c.toUpperCase())}` : item.base),
          () => {
            if (!option) return;
            choice.category = !choice.category;
            choice.type = !choice.category;
            /* One base is asked for at a time. */
            if (choice.type) choice.runed ??= RUNED.test(item.base);
            runed?.phShow();
          },
          () => true);
      };

      /* Runic copies only, none, or either, where the site can tell them apart. */
      const runedChip = () => {
        const word = RUNED.exec(version ?? "")?.[0].trim() ?? "Runeforged";
        const words = { false: `Not ${word.toLowerCase()}`, true: word, null: `${word} or not` };
        const node = cycle(
          () => words[choice.runed],
          () => {
            const states = choice.type && !unique ? [false, true] : [false, true, null];
            choice.runed = states[(states.indexOf(choice.runed) + 1) % states.length];
            /* Only a runic one has any. */
            if (choice.runed === false) rows.find((r) => r.filter.equip === "ward")?.setOn(false);
          },
          () => choice.runed !== null);
        node.phShow = () => {
          node.hidden = choice.type ? !version : !/^armour/.test(option);
          node.phPaint();
        };
        node.phShow();
        return node;
      };

      const corruptChip = () => {
        const states = [false, true, null];
        const words = { false: "Not corrupted", true: "Corrupted", null: "Corrupted or not" };
        /* Red only while it asks for corrupted items. */
        const tint = () => node.classList.toggle("ph-chip-corrupted", choice.corrupted === true);
        const node = cycle(
          () => words[choice.corrupted],
          () => { choice.corrupted = states[(states.indexOf(choice.corrupted) + 1) % states.length]; },
          () => choice.corrupted !== null);
        node.addEventListener("click", tint);
        tint();
        if (given.length) PH.ui.tip(node, `From corruption: ${given.join(", ")}`);
        return node;
      };

      /* A chip with a number, in the search while lit. */
      const chip = (label, key, own) => {
        const name = el("button", { type: "button" }, label);
        const number = box(label, choice[key] ?? own, (v) => { choice[key] = v; light(); update(); });
        const node = el("span", { class: "ph-find-chip" }, name, number);
        const light = () => node.setAttribute("aria-pressed", String(choice[key] !== null));
        name.addEventListener("click", () => {
          choice[key] = choice[key] === null ? Number(number.value) || own : null;
          light();
          update();
        });
        light();
        return node;
      };

      /* The maximum offered when its box is entered: as far above the roll as
         the minimum is below, or 10% past a minimum at or above the roll. */
      const ceiling = ({ value, high, gain = 1 }, min) => {
        if (value === null) return null;
        const under = underBy();
        const top = above(value, under > 0 ? under : 10 - under);
        const most = high === null ? top : Math.max(Math.ceil(value), Math.min(top, Math.ceil(high * gain)));
        if (min == null || min < most) return most;
        /* A minimum past what this tier rolls is met by a better one. */
        return unique ? Math.max(most, min) : top > min ? top : above(min, under > 0 ? under : 10);
      };

      const qualityChip = () => {
        if (!polish) return null;
        const name = el("button", { type: "button" }, "Quality");
        /* Restates every row for the quality being asked for, or for none. */
        const restate = () => {
          requalify(filters, counted, choice.quality ?? 0);
          for (const { row, fill, filter } of rows) {
            row.querySelector(".ph-find-text")?.replaceWith(worded(filter));
            fill?.();
          }
          light();
          update();
        };
        const number = box(`${polish.type} quality`, choice.quality ?? polish.quality, (v) => {
          choice.quality = v;
          restate();
        });
        const node = el("span", { class: "ph-find-chip", title: `${polish.type} modifiers follow this number` }, name, number);
        const light = () => node.setAttribute("aria-pressed", String(choice.quality !== null));
        name.addEventListener("click", () => {
          choice.quality = choice.quality === null ? Number(number.value) || polish.quality : null;
          restate();
        });
        light();
        return node;
      };

      /* Which of a row's numbers were set by hand, and whether its maximum is
         the one offered on entering the box. */
      const handed = (filter, min = false, max = false, offered = false) => { filter.hand = { min, max, offered }; };
      for (const filter of filters) handed(filter);
      /* Puts back the numbers set by hand last time; the rest are worked out. */
      const restore = (filter, was) => {
        if (was[5]) return;
        handed(filter, ...(was[6] ?? [true, true]));
        if (filter.hand.min) filter.min = was[1];
        if (filter.hand.max) filter.max = was[2];
      };

      /* What was set for a row last time, over what it starts with. */
      const before = [...(picks?.filters ?? [])];
      const left = filters.map((filter) => {
        const found = before.findIndex((one) => nowKeyed(one[4]) === nowKeyed(rowKey(filter)));
        return found < 0 ? null : before.splice(found, 1)[0];
      });

      /* One element can't be asked for along with a modifier adding another, so
         the last press wins: it unticks those rows, or returns to any element. */
      const settle = (pressed) => {
        const picked = rows.find((r) => r.filter.damageKinds);
        if (!picked?.filter.on) return;
        const out = picked.filter.damageExcluded[picked.filter.damageKind] ?? [];
        const against = rows.filter((r) => r !== picked && r.filter.on && clashes(r.filter, out));
        if (!against.length) return;
        if (pressed === picked.filter) {
          for (const r of against) r.setOn(false);
        } else {
          picked.choose("any");
          picked.fill();
        }
      };

      const rows = filters.map((filter, at) => {
        const toggle = el("button", { type: "button", class: "ph-find-mod", "aria-pressed": String(filter.on) },
          el("span", { class: "ph-find-check" }),
          worded(filter));
        const row = el("div", { class: `ph-find-row ${filter.on ? "ph-find-on" : ""}`.trim() }, toggle);
        const setOn = (on) => {
          filter.on = on;
          toggle.setAttribute("aria-pressed", String(on));
          row.classList.toggle("ph-find-on", on);
          if (on) settle(filter);
        };
        /* The whole card toggles it, apart from its boxes and slider. */
        row.addEventListener("click", (e) => {
          if (e.target.closest(".ph-find-bounds, .ph-find-track, .ph-find-m, .ph-find-elements")) return;
          setOn(!filter.on);
          update();
        });
        const tags = badges(filter);
        if (filter.value === null) {
          let fill;
          if (filter.counted) {
            /* One bound typed past the other takes it along. */
            const set = (side, other, past) => (v) => {
              filter[side] = v;
              if (v !== null && filter[other] != null && past(v, filter[other])) {
                filter[other] = v;
                (other === "min" ? min : max).value = v;
              }
              handed(filter, true, true);
              setOn(true);
              update();
            };
            const min = box(`Minimum copies of ${filter.label}`, filter.min, set("min", "max", (v, top) => v > top));
            const max = box(`Maximum copies of ${filter.label}`, filter.max, set("max", "min", (v, low) => v < low));
            min.placeholder = "min";
            max.placeholder = "max";
            row.append(el("div", { class: "ph-find-bounds" }, min, max));
            fill = (keep) => {
              if (keep) return;
              filter.min = filter.max = filter.copies;
              min.value = max.value = filter.copies;
              handed(filter);
            };
          }
          if (tags) row.append(el("div", { class: "ph-find-under-row" }, tags));
          const recipes = instilled(filter);
          if (recipes) row.append(recipeView(recipes));
          if (left[at]) {
            filter.on = left[at][0];
            restore(filter, left[at]);
            row.querySelectorAll(".ph-find-bounds input").forEach((input, n) => { input.value = (n ? filter.max : filter.min) ?? ""; });
          }
          return { row, fill, filter };
        }

        /* A bar only on uniques, where one modifier's range is the whole story. */
        const scales = unique && filter.low !== null && filter.high !== null && filter.low !== filter.high;
        /* The bar drags the bound the modifier is searched by: a maximum where
           lower is better. */
        const bound = filter.capped ? "max" : "min";
        const low = scales ? Math.floor(Math.min(filter.low, filter.high, filter.value)) : 0;
        const high = scales ? Math.ceil(Math.max(filter.low, filter.high, filter.value)) : 0;
        const share = (at) => Math.max(0, Math.min(100, ((at - low) / (high - low)) * 100));
        let track = null;
        let slider = null;
        const paint = () => {
          if (!slider) return;
          slider.value = filter[bound] ?? (filter.capped ? high : low);
          track.style.setProperty("--fill", `${share(Number(slider.value))}%`);
        };
        const min = box(`Minimum ${filter.label}`, null, (v) => {
          filter.min = v;
          filter.hand.min = true;
          fill(true);
          setOn(true);
          update();
        });
        const max = box(`Maximum ${filter.label}`, null, (v, offered) => {
          filter.max = v;
          /* Where the maximum is the row's own number, entering an emptied box brings it back. */
          Object.assign(filter.hand, { max: !offered, offered: Boolean(offered) && !filter.capped });
          fill(true);
          if (!offered) setOn(true);
          update();
        }, () => (filter.capped ? bounds(filter, underBy()).max : ceiling(filter, filter.min)));
        min.placeholder = "min";
        max.placeholder = "max";
        row.append(el("div", { class: "ph-find-bounds" }, min, max));

        /* Elemental damage a second, of any element or one; or a modifier of one
           element, kept to it or asked for in any. */
        const kinds = filter.damageKinds ?? filter.anyElement;
        const choose = (element) => {
          const found = kinds.find((e) => e.element === element) ?? kinds[filter.anyElement ? 1 : 0];
          filter.damageKind = found.element;
          if (filter.anyElement) filter.ids = found.ids;
          else {
            filter.value = found.value;
            filter.label = `Elemental DPS: ${found.value}`;
            toggle.querySelector(".ph-find-text").replaceWith(worded(filter));
          }
          for (const node of picker.children) node.setAttribute("aria-pressed", String(node.dataset.element === filter.damageKind));
        };
        const picker = kinds ? el("div", { class: "ph-find-elements" }, ...kinds.map(({ element }) => {
          const node = el("button", { type: "button", class: `ph-find-element ph-find-element-${element}`,
            "aria-pressed": String(element === filter.damageKind),
            title: element !== "any" ? "Only this element. Right-click: at any amount"
              : filter.anyElement ? "This modifier in any element. Right-click: at any amount" : "Elemental damage of any kind" },
            element.replace(/^./, (c) => c.toUpperCase()));
          node.dataset.element = element;
          /* A modifier's numbers are the same in any element, so typed ones stay. */
          const take = () => {
            choose(element);
            setOn(true);
            if (filter.damageKinds || (filter.min == null && filter.max == null)) fill();
          };
          node.addEventListener("click", () => { take(); update(); });
          node.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            take();
            filter.min = filter.max = null;
            handed(filter, true, true);
            min.value = max.value = "";
            update();
          });
          return node;
        })) : null;

        if (scales) {
          slider = el("input", { type: "range", class: "ph-find-slider", min: low, max: high, step: 1,
            "aria-label": `${filter.capped ? "Maximum" : "Minimum"} ${filter.label}` });
          slider.addEventListener("input", () => {
            filter[bound] = Number(slider.value);
            (filter.capped ? max : min).value = filter[bound];
            filter.hand[bound] = true;
            if (filter.capped) filter.hand.offered = false;
            /* One bound dragged past the other takes it away. */
            if (filter.min != null && filter.max != null && filter.min > filter.max) {
              filter[filter.capped ? "min" : "max"] = null;
              if (filter.capped) filter.hand.min = true;
              else Object.assign(filter.hand, { max: true, offered: false });
              (filter.capped ? min : max).value = "";
            }
            paint();
            setOn(true);
            update();
          });
          track = el("div", { class: filter.capped ? "ph-find-track ph-find-track-capped" : "ph-find-track" },
            el("span", { class: "ph-find-mine", style: `left:${share(filter.value)}%` }),
            slider);
          PH.ui.tip(track, `Rolls ${low} to ${high}, yours ${filter.value}`);
          onWheel(track, (by) => {
            const now = Number(filter[bound] ?? slider.value);
            /* A number typed past the bar's end isn't pulled back the other way. */
            if (by > 0 ? now >= high : now <= low) return;
            slider.value = now + by;
            slider.dispatchEvent(new Event("input"));
          });
        }
        if (picker || tags || track) row.append(el("div", { class: "ph-find-under-row" }, picker, tags, track));
        const recipes = instilled(filter);
        if (recipes) row.append(recipeView(recipes));
        /* Works the numbers out afresh; `keep` leaves those set by hand. */
        const fill = (keep) => {
          if (!keep) handed(filter);
          const { hand } = filter;
          const next = bounds(filter, underBy());
          /* No copy of a unique rolls better than its range, or than this one.
             A small number stays as it rolled. */
          if (scales && Math.abs(filter.value) > 5) {
            const ends = [filter.low * (filter.gain ?? 1), filter.high * (filter.gain ?? 1), filter.value];
            if (next.min !== null) next.min = Math.min(next.min, Math.floor(Math.max(...ends) + 1e-9));
            if (next.max !== null) next.max = Math.max(next.max, Math.ceil(Math.min(...ends) - 1e-9));
          }
          /* A number following along stops at the one set by hand, and is left
             out where that one rules out the item's own roll. */
          if (hand.max && filter.max != null && next.min !== null) {
            next.min = filter.max < filter.value ? null : Math.min(next.min, filter.max);
          }
          if (!hand.min) filter.min = next.min;
          if (hand.offered) next.max = ceiling(filter, filter.min);
          else if (hand.min && filter.min != null && next.max !== null) {
            next.max = filter.min > filter.value ? null : Math.max(next.max, filter.min);
          }
          if (!hand.max) filter.max = next.max;
          /* A box being typed in is left as it reads. */
          for (const [input, now] of [[min, filter.min ?? null], [max, filter.max ?? null]]) {
            if ((input.value === "" ? null : Number(input.value)) !== now) input.value = now ?? "";
          }
          paint();
        };
        if (left[at] && picker) choose(left[at][3]);
        if (left[at]) {
          filter.on = left[at][0];
          restore(filter, left[at]);
        }
        fill(true);
        return { row, fill, filter, setOn, choose };
      });

      /* How far from the item's rolls the bounds sit, for every search: below
         them with a minus, above them with a plus. */
      const percent = el("span", { class: "ph-find-percent" });
      const state = () => {
        const by = -underBy();
        percent.textContent = `${by > 0 ? "+" : by < 0 ? "−" : ""}${Math.abs(by)}%`;
      };
      const step = (by) => {
        localStorage.setItem(UNDER_KEY, String(Math.max(-50, Math.min(50, underBy() - by))));
        state();
        for (const { fill } of rows) fill?.(true);
        update();
      };
      state();
      PH.ui.tip(percent, "Numbers compared with this item's own");
      const stepper = (text, by, label) => el("button", { type: "button", class: "ph-find-step", "aria-label": label, onclick: () => step(by) }, text);

      const tucked = rows.filter((r) => r.filter.hidden);
      const drawer = el("div", { class: "ph-find-drawer" }, ...tucked.map((r) => r.row));
      drawer.hidden = true;
      const reveal = el("button", { type: "button", class: "ph-find-reveal", role: "switch", "aria-checked": "false" },
        el("span", { class: "ph-find-switch" }), `Hidden (${tucked.length})`);
      reveal.addEventListener("click", () => {
        drawer.hidden = !drawer.hidden;
        reveal.setAttribute("aria-checked", String(!drawer.hidden));
      });

      /* Shows one set of rows and ticks each as its filter stands. */
      const show = () => {
        const shown = new Set(offered(filters, split, whole));
        for (const { row, filter } of rows) {
          row.hidden = !shown.has(filter);
          row.classList.toggle("ph-find-on", filter.on);
          row.querySelector(".ph-find-mod")?.setAttribute("aria-pressed", String(filter.on));
          const m = row.querySelector(".ph-find-m");
          if (!m) continue;
          m.hidden = !split;
          m.setAttribute("aria-pressed", String(Boolean(filter.part)));
          PH.ui.tip(m, filter.part ? "Back to the total" : "Split into the item's modifiers");
        }
      };
      const mods = filters.some((f) => f.total) && el("button", {
        type: "button", class: "ph-find-reveal ph-find-mods", role: "switch", "aria-checked": String(split),
        title: "Search by the item's own modifiers instead of totals",
        onclick: () => {
          split = !split;
          whole.clear();
          if (split) followTotals(filters);
          mods.setAttribute("aria-checked", String(split));
          show();
          update();
        },
      }, el("span", { class: "ph-find-switch" }), "Mods");

      /* Each total, and each modifier behind one, can be switched by itself. */
      for (const { row, filter } of rows) {
        if (!filter.total && !filter.part) continue;
        row.append(el("button", {
          type: "button", class: "ph-find-m", "aria-label": `Modifiers for ${filter.label}`,
          onclick: () => {
            const ids = filter.part ? filter.into : [filter.ids[0]];
            if (filter.part) {
              /* The total is ticked if anything behind it was. */
              for (const total of filters.filter((f) => f.total && ids.includes(f.ids[0]))) {
                total.on = filters.some((f) => f.part && f.on && f.into.includes(total.ids[0]));
                whole.add(total.ids[0]);
              }
            } else {
              whole.delete(filter.ids[0]);
              followTotals(filters, ids);
            }
            show();
            update();
          },
        }, "M"));
      }
      show();

      const runed = runedChip();
      form.replaceChildren(
        el("div", { class: "ph-find-chips" },
          kindChip(),
          corruptChip(),
          runed,
          qualityChip(),
          sockets ? chip("Sockets", "sockets", sockets.count) : null,
          itemLevel ? chip("Item level", "itemLevel", itemLevel) : null,
          level ? chip("Req. level", "level", level) : null),
        el("div", { class: "ph-find-under" },
          el("button", { type: "button", class: "ph-find-reset", onclick: () => { gear.picks?.write(null); form.replaceWith(filterForm(gear, context)); } }, "Reset"),
          stepper("−", -5, "Lower the numbers by 5%"), percent, stepper("+", 5, "Raise the numbers by 5%")),
        el("div", { class: "ph-find-list" },
          ...rows.filter((r) => !r.filter.hidden).map((r) => r.row),
          tucked.length || mods ? el("div", { class: "ph-find-switches" }, tucked.length ? reveal : null, mods || null) : null,
          drawer,
          unmatched.length ? el("div", { class: "ph-build-hint", text: `No filter for: ${unmatched.join("; ")}` }) : null,
          unpriced),
        link);
      update();
    }).catch((err) => {
      console.warn("[PoE Trade Helper] search filters:", err);
      form.replaceChildren(el("div", { class: "ph-build-hint", text: "Couldn't read the trade site's filters." }),
        PH.ui.button("Try again", { onClick: () => form.replaceWith(filterForm(gear, context)) }));
    });
    return form;
  }

  /* Where each slot sits on the character sheet. */
  const AREAS = {
    "Weapon 1": "w1", "Weapon 2": "w2", "Helmet": "helm", "Body Armour": "body", "Amulet": "amulet",
    "Ring 1": "ring1", "Ring 2": "ring2", "Belt": "belt", "Gloves": "gloves", "Boots": "boots",
  };
  const GROUPS = ["Flask", "Charm", "Coin", "Jewel", "Lineage"];

  /* A read names set II's slots apart ("Weapon 1 Swap"); a build code names
     both sets alike and says which set each is in. */
  const setOf = (gear) => (/ Swap$/.test(gear.slot) ? 2 : gear.set ?? 1);
  /* Tells a worn piece from the one in the same place in the other set. */
  const pieceId = (gear) => (setOf(gear) === 2 && !/ Swap$/.test(gear.slot) ? `${gear.slot} Swap` : gear.slot);

  const FAMILIES = ["rune", "idol", "soulcore", "abyss"];
  const familyOf = (socket) => (FAMILIES.includes(socket.family) ? socket.family : PH.icons.socketFamily(socket.name));

  /* A tooltip read from Solved Exile, drawn again. */
  function cardView(card, { ranges = false } = {}) {
    const { el } = PH.ui;
    const shown = (line) => line.filter((run) => ranges || !run[2]);
    /* A read's red marks what Solved Exile can't calculate, and nothing is
       calculated here. The modifiers are drawn from their rows, so such a line on
       a card is a rune's or an enchantment's. */
    const uncounted = (line) => /\(not calculated\)/i.test(line.map((run) => run[0]).join(""));
    const inked = (line, color) => (color === "rgb(240, 110, 114)" && uncounted(line) ? INK.crafted : color);
    return el("div", { class: "ph-card", style: `border-color:${card.color}` },
      card.title.length ? el("div", { class: "ph-card-head", style: `color:${card.color}` },
        ...card.title.map((text) => el("div", { text }))) : null,
      ...card.lines.map((line) => (line
        ? el("div", { class: "ph-card-line" }, ...shown(line).map(([text, color, range]) =>
          el("span", { text: text.replace(NOTE, ""), class: range && "ph-card-range", style: `color:${inked(line, color)}` })))
        : el("div", { class: "ph-card-rule" }))));
  }

  /* A modifier with its figures and ranges set aside, to match one to another. */
  const wordsOf = (line) => line.replace(RANGE, "").replace(/\d+(\.\d+)?/g, "#").replace(/\s+/g, " ").trim().toLowerCase();

  /* Solved Exile's copied text does not say which modifiers are prefixes and
     suffixes; its card does, so its lines are tagged from that as a build
     code's are. A modifier over two lines is made one. */
  function affixed(gear, lines, from) {
    /* A read lists a hybrid's parts apart; here they are one modifier again. */
    const left = [];
    for (const mod of gear.card?.mods ?? []) {
      if (mod.more && left.length) left.at(-1).text += `\n${mod.text}`;
      else left.push({ ...mod });
    }
    if (!left.length) return lines;
    const shape = (text) => wordsOf(text.replace(/^(\{(?:[^{}]|\{[^{}]*\})*\})*/, "")
      .replace(/ \((implicit|enchant|fractured|desecrated|crafted|augmented)\)/g, "")).replace(/\s+/g, "");
    /* A line may still carry its roll's range, which the card's words don't. */
    const rolled = (line) => {
      const tags = line.match(/^(\{(?:[^{}]|\{[^{}]*\})*\})*/)[0];
      return shape(atRoll(line.slice(tags.length), Number(tags.match(/\{range:([\d.]+)\}/)?.[1] ?? 0.5)));
    };
    const out = lines.slice(0, from);
    for (let at = from; at < lines.length; at++) {
      let said = rolled(lines[at]);
      const found = said ? left.findIndex((mod) => shape(mod.text).startsWith(said)) : -1;
      if (found < 0 || /\{rune\}/.test(lines[at])) { out.push(lines[at]); continue; }
      const [mod] = left.splice(found, 1);
      let text = lines[at];
      while (said !== shape(mod.text) && at + 1 < lines.length && shape(mod.text).startsWith(said + rolled(lines[at + 1]))) {
        said += rolled(lines[++at]);
        text += `\n${lines[at].replace(/^(\{(?:[^{}]|\{[^{}]*\})*\})*/, "")}`;
      }
      const origin = mod.mark === "C" ? "crafted" : mod.origin;
      const tags = [/^(prefix|suffix)$/.test(mod.group) ? mod.group : null, origin || null]
        .filter((tag) => tag && !text.includes(`{${tag}}`)).map((tag) => `{${tag}}`).join("");
      out.push(tags + text);
    }
    return out;
  }

  /* A build item's modifiers, each with where it sits: from its card where
     Solved Exile drew one, else from the headings of its text. */
  function cardRows(gear) {
    const group = { implicit: "implicit", prefix: "Prefix", suffix: "Suffix" };
    return {
      rows: gear.card.mods.map((mod) => ({ group: group[mod.group] ?? "other",
        origin: mod.mark === "C" ? "crafted" : mod.origin, mark: mod.mark, first: !mod.more, text: mod.text.replace(NOTE, "") })),
      state: String(gear.text).split("\n").filter((line) => /^((Twice )?Corrupted|Mirrored|Sanctified|Unidentified)$/.test(line)),
    };
  }

  function detailRows(text) {
    const rows = [];
    const state = [];
    let head = "";
    for (const raw of String(text).split(/\r?\n/)) {
      if (/^-{4,}$/.test(raw)) { head = ""; continue; }
      if (/^\{.*\}$/.test(raw)) { head = raw; rows.push(null); continue; }
      if (/^((Twice )?Corrupted|Mirrored|Sanctified|Unidentified)$/.test(raw)) { state.push(raw); continue; }
      const marks = raw.match(/ \((rune|implicit|enchant|fractured|desecrated|crafted)\)/g)?.join(" ") ?? "";
      if ((!head && !marks) || /^Bonded:/.test(raw) || marks.includes("(rune)")) continue;
      const about = `${head} ${marks}`;
      const group = /\(enchant\)|Enhancement/.test(about) ? "enchant" : /implicit/i.test(about) ? "implicit"
        : about.match(/\b(Prefix|Suffix) Modifier\b/)?.[1] ?? "other";
      const origin = about.match(/fractured|desecrated|crafted/i)?.[0].toLowerCase() ?? "";
      /* The second line of a hybrid carries no mark of its own. Lines under a
         bare "{ Modifiers }" heading are not said to be one affix. */
      const first = head === "{ Modifiers }" || rows.length === 0 || rows.at(-1) === null;
      if (rows.at(-1) === null) rows.pop();
      rows.push({ group, origin, first,
        text: raw.replace(/ \((rune|implicit|enchant|fractured|desecrated|crafted|augmented)\)/g, "")
          .replace(/ — Unscalable Value$/, "") });
    }
    return { rows: rows.filter(Boolean), state };
  }

  /* A build code gives an item's figures as lines of its text. */
  const FIGURES = [["Quality", "Quality", (v) => `+${v}%`], ["Armour", "Armour"], ["Evasion", "Evasion Rating"],
    ["Energy Shield", "Energy Shield"], ["Runic Ward", "Runic Ward"], ["Spirit", "Spirit"],
    ["LevelReq", "Requires", (v) => `Level ${v}`], ["Item Level", "Item Level"]];
  /* A modifier raises a figure when the figure itself is what it increases or
     adds to, not when it only names it ("Energy Shield Recharge Rate"). */
  const RAISABLE = "(?:Armour|Evasion(?: Rating)?|Energy Shield|Spirit|Runic Ward)";
  const RAISES = new RegExp(`% increased (?:${RAISABLE}(?:, | and )?)+$|\\bto (?:maximum )?${RAISABLE}\\b`);
  const figureLines = (text) => {
    /* A code gives no "(augmented)" marks. Quality raises the three defences,
       and so does a modifier on the item that names one. */
    const quality = /^Quality: [1-9]/m.test(text);
    const raising = text.split("\n").filter((line) => /^(?:\{[^}]*\})*\+?[\d(]/.test(line)
      && RAISES.test(line.trim()) && !/ (?:per|while|when|for) /i.test(line));
    const figures = FIGURES.flatMap(([key, label, as = (v) => v]) => {
      const value = Number(text.match(new RegExp(`^${key}: (\\d+)`, "m"))?.[1]);
      if (!value) return [];
      const named = /Armour|Evasion|Energy Shield|Runic Ward|Spirit/.test(key);
      const raised = key === "Quality" || (quality && /Armour|Evasion|Energy Shield/.test(key))
        || (named && raising.some((line) => line.includes(key.replace(" Rating", ""))));
      return [`${label}: ${as(value)}${raised ? " (augmented)" : ""}`];
    });
    figures.splice(figures[0]?.startsWith("Quality:") ? 1 : 0, 0, ...ownLines(text));
    return figures;
  };
  /* `damage` is a weapon's, which follows its quality. */
  const codeLines = (text, damage = []) => {
    const lines = figureLines(text);
    lines.splice(lines[0]?.startsWith("Quality:") ? 1 : 0, 0, ...damage);
    return lines;
  };
  const codeFigures = (text, damage) => codeLines(text, damage).map((line) => figured(line));

  /* A build code states no damage either, so a weapon's is worked out from its
     base's figures and its own modifiers. Quality raises physical damage. */
  function damageFigures(gear, base) {
    const stated = Object.fromEntries(base ?? []);
    const speed = parseFloat(stated["Attacks per Second"]);
    if (!speed) return [];
    const quality = Number(gear.text.match(/^Quality: (\d+)/m)?.[1] ?? 0);
    const mods = rolled(parseItem(gear.text).mods, gear.card).map((mod) => mod.text.trim());
    const percent = (name) => mods.reduce((sum, line) => {
      const found = line.match(new RegExp(`^(\\d+)% (increased|reduced) ${name}$`, "i"));
      return sum + (found ? Number(found[1]) * (found[2].toLowerCase() === "reduced" ? -1 : 1) : 0);
    }, 0);
    const marked = (value, raised) => `${value}${raised ? " (augmented)" : ""}`;
    const damage = ["Physical", "Fire", "Cold", "Lightning", "Chaos"].flatMap((kind) => {
      const physical = kind === "Physical";
      if (physical && mods.some((line) => /^No Physical Damage$/i.test(line))) return [];
      const [, low = 0, high = 0] = stated[`${kind} Damage`]?.match(/(\d+)\D+(\d+)/) ?? [];
      const ends = [Number(low), Number(high)];
      let raised = false;
      for (const line of mods) {
        const added = line.match(new RegExp(`^Adds (\\d+) to (\\d+) ${kind} Damage$`, "i"));
        if (added) { ends[0] += Number(added[1]); ends[1] += Number(added[2]); raised = true; }
      }
      const times = physical ? (1 + percent("Physical Damage") / 100) * (1 + quality / 100) : 1;
      if (!ends[1] || times <= 0) return [];
      return [`${kind} Damage: ${marked(ends.map((end) => Math.round(end * times + 1e-9)).join("-"), raised || times !== 1)}`];
    });
    const flat = mods.reduce((sum, line) => sum + Number(line.match(/^\+(\d+(?:\.\d+)?)% to Critical Hit Chance$/i)?.[1] ?? 0), 0);
    const faster = percent("Attack Speed");
    const critical = (parseFloat(stated["Critical Hit Chance"]) || 0) + flat;
    return [...damage,
      ...(critical ? [`Critical Hit Chance: ${marked(`${critical.toFixed(2)}%`, flat)}`] : []),
      `Attacks per Second: ${marked((speed * (1 + faster / 100) + 1e-9).toFixed(2), faster)}`];
  }
  const armed = (gear) => fromCode(gear) && /^weapon\.(?!wand|sceptre|staff)/.test(category(gear) ?? "");
  /* A base's figures, kept once read for what can't wait on them. */
  const weaponBases = new Map();
  async function baseDamage(gear, wait) {
    const types = /^Rarity:\s*magic/im.test(gear.text) ? await loadBases() : null;
    const base = await poolSoon((types && magicBase(baseOf(gear), types)) || baseOf(gear), wait, "GET_BASE_WEAPON");
    if (base.length) weaponBases.set(baseOf(gear), base);
    return base;
  }
  /* A code weapon's damage lines as far as they are known. */
  const knownDamage = (gear) => (armed(gear) ? damageFigures(gear, weaponBases.get(baseOf(gear))) : []);
  /* The same, for a view that is drawn again once the base has been read. */
  function damageSoFar(gear, again) {
    if (armed(gear) && !weaponBases.has(baseOf(gear))) {
      baseDamage(gear, Infinity).then((base) => { if (base.length) again(); });
    }
    return knownDamage(gear);
  }

  /* ---- roll ranges and tiers, from PoEDB's modifier pages ---------------- */

  const MOD_PAGES = {
    "armour.helmet": "Helmets", "armour.chest": "Body_Armours", "armour.gloves": "Gloves", "armour.boots": "Boots",
    "armour.shield": "Shields", "armour.buckler": "Bucklers", "armour.focus": "Foci", "armour.quiver": "Quivers",
    "accessory.amulet": "Amulets", "accessory.ring": "Rings", "accessory.belt": "Belts", "weapon.bow": "Bows",
    "weapon.crossbow": "Crossbows", "weapon.wand": "Wands", "weapon.sceptre": "Sceptres", "weapon.staff": "Staves",
    "weapon.warstaff": "Quarterstaves", "weapon.spear": "Spears", "weapon.flail": "Flails",
    "weapon.talisman": "Talismans", "weapon.onemace": "One_Hand_Maces", "weapon.twomace": "Two_Hand_Maces",
  };
  const SHIELD_PAGES = { str: "Tower_Shields", str_dex: "Targes", str_int: "Crest_Shields" };
  const baseOf = (gear) => String(gear.base ?? parseItem(gear.text).base);
  /* A piece's page goes by its class, and for armour by the defences its base
     has: those its text states, or `defences`. */
  function modPage(gear, defences = []) {
    const base = baseOf(gear);
    const kind = category(gear);
    /* Flasks and charms have no class of their own here. A magic item's base
       sits inside its affixed name. */
    const small = kind ? null : base.match(/\b(Life Flask|Mana Flask|Charm)\b/)?.[1];
    if (small) return `${small.replace(/ /g, "_")}s`;
    const jewel = base.match(kind === "jewel" ? /\b(Time-Lost )?(Ruby|Emerald|Sapphire)\b/ : /^(Time-Lost )?(Ruby|Emerald|Sapphire)$/)?.[0];
    if (jewel) return jewel.replace(/ /g, "_");
    const page = MOD_PAGES[kind];
    if (!page) return null;
    if (!/^armour\.(helmet|chest|gloves|boots|shield)$/.test(kind)) return page;
    const figures = [...(gear.card ? cardLines(gear.card).map((line) => line.plain) : []), ...String(gear.text).split("\n")];
    const has = (name) => defences.includes(name) || figures.some((line) => line.startsWith(`${name}:`));
    const attributes = [has("Armour") && "str", (has("Evasion") || has("Evasion Rating")) && "dex", has("Energy Shield") && "int"].filter(Boolean);
    if (!attributes.length) return null;
    return kind === "armour.shield" ? SHIELD_PAGES[attributes.join("_")] ?? null : `${page}_${attributes.join("_")}`;
  }

  /* A guide's armour states no defences, so PoEDB's page for its base is asked
     which it has. */
  const armoured = (gear) => /^armour\.(helmet|chest|gloves|boots|shield)$/.test(category(gear));
  async function pageSoon(gear, wait) {
    const stated = modPage(gear);
    if (stated || !armoured(gear)) return stated;
    const types = /^Rarity:\s*magic/im.test(gear.text) ? await loadBases() : null;
    const base = (types && magicBase(baseOf(gear), types)) || baseOf(gear);
    return modPage(gear, await poolSoon(base, wait, "GET_BASE_DEFENCES"));
  }
  /* The same, for a view that is drawn again once it is known. */
  const basePages = new Map();
  function pageSoFar(gear, again) {
    const stated = modPage(gear);
    if (stated || !armoured(gear)) return stated;
    const key = `${category(gear)}|${baseOf(gear)}`;
    if (!basePages.has(key)) {
      pageSoon(gear, Infinity).then((page) => { if (page) { basePages.set(key, page); again(); } });
    }
    return basePages.get(key) ?? null;
  }

  /* A modifier's wording without its figures, and the figures: a range or a
     fixed number each. A minus stays, so a penalty is not read as a bonus. */
  const outline = (text) => text.replace(/\(-(\d+(?:\.\d+)?)--(\d+(?:\.\d+)?)\)/g, "-($1-$2)")
    .replace(RANGE, "#").replace(/\d+(\.\d+)?/g, "#").replace(/\+(?=#)/g, "")
    .replace(/\s+/g, " ").trim().toLowerCase();
  /* "+-10" and "-10% reduced" say the sign twice. */
  const tidy = (text) => text.replace(SIGNED, "-").replace(/-(?=\d+(\.\d+)?(\([^)]*\))?% reduced)/g, "");
  /* The line without the ranges written after its figures, which go to `kept`.
     A range with no figure before it is all there is to show, and stays. */
  const unranged = (text, kept = []) => text.replace(RANGE, (found, low, high, at, whole) => {
    if (!/[\d%]/.test(whole[at - 1] ?? "")) return found;
    kept.push(found);
    return "";
  });
  const AFFIX = /^(Prefix|Suffix|other)$/;
  const slotsOf = (text) => [...text.matchAll(/\((-?\d+(?:\.\d+)?)-\+?(-?\d+(?:\.\d+)?)\)|-?\d+(?:\.\d+)?/g)]
    .map(([all, a, b]) => ({ range: a === undefined ? null : all, ends: (a === undefined ? [all] : [a, b]).map((n) => Math.abs(Number(n))) }));
  const bare = (line) => line.replace(RANGE, "");
  function rollFits(line, template) {
    if (outline(bare(line)) !== outline(template)) return false;
    const figures = (bare(line).match(/\d+(\.\d+)?/g) ?? []).map(Number);
    const slots = slotsOf(template);
    /* A range the item's own text gives has to be this one's. */
    const theirs = slots.flatMap((slot) => slot.range ?? []);
    if ((line.match(RANGE) ?? []).some((range) => !theirs.includes(range))) return false;
    return figures.length === slots.length
      && figures.every((n, i) => n >= Math.min(...slots[i].ends) && n <= Math.max(...slots[i].ends));
  }

  /* The ranges and tier of one affix, when everything it could be agrees. */
  function rollOf(lines, affix, origin, pool) {
    let found = pool.flatMap((mod) => {
      if ((affix && mod.affix !== affix) || mod.lines.length !== lines.length) return [];
      const left = [...mod.lines];
      const own = [];
      for (const line of lines) {
        const at = left.findIndex((template) => rollFits(line, template));
        if (at < 0) return [];
        own.push(...left.splice(at, 1));
      }
      return [{ mod, own }];
    });
    const wanted = origin === "desecrated" ? /^desecrated/ : origin === "crafted" ? /essence/ : /^normal$/;
    const preferred = found.filter((f) => wanted.test(f.mod.section));
    if (preferred.length) found = preferred;
    const ranges = found.map((f) => f.own.map((line) => slotsOf(line).flatMap((slot) => slot.range ?? [])));
    if (!found.length || new Set(ranges.map((r) => JSON.stringify(r))).size > 1) return null;
    /* Tier 1 is the highest level of a modifier's family on this kind of item. */
    const shape = (mod) => mod.lines.map(outline).sort().join("|");
    /* The site numbers a desecrated, essence or crafted modifier on the ordinary
       ladder of its kind too, and one with no ordinary ladder on its own. */
    const tiers = new Set(found.map(({ mod }) => {
      const same = (m) => m.affix === mod.affix && m.family === mod.family && shape(m) === shape(mod);
      const normal = pool.filter((m) => m.section === "normal" && same(m));
      const ladder = normal.length ? normal : pool.filter((m) => m.section === mod.section && same(m));
      return 1 + new Set(ladder.filter((m) => m.level > mod.level).map((m) => m.level)).size;
    }));
    const sides = new Set(found.map(({ mod }) => mod.affix));
    return { ranges: ranges[0], tier: tiers.size === 1 ? [...tiers][0] : null, families: found.map(({ mod }) => mod.family),
      affix: sides.size === 1 ? [...sides][0] : null };
  }

  /* The side each row is on, "Prefix", "Suffix" or its own group: what the item
     says, else PoEDB's match, else its wording, where every modifier worded so
     is on one side. The later lines of a hybrid go with its first. */
  function sidesOf(rows, rolls, pool) {
    const sides = new Map();
    const worded = (row) => outline(tidy(unranged(row.text)));
    const present = new Set(rows.map(worded));
    rows.forEach((row, n) => {
      if (row.group !== "other") return sides.set(row, row.group);
      if (row.filed) return sides.set(row, row.filed.startsWith("P") ? "Prefix" : "Suffix");
      if (!row.first && rows[n - 1]?.group === "other") return sides.set(row, sides.get(rows[n - 1]));
      const own = [row];
      for (let i = n + 1; rows[i] && !rows[i].first && rows[i].group === "other"; i++) own.push(rows[i]);
      const lines = own.map(worded);
      /* A hybrid whose other line the item lacks can't be what gave this one. */
      const could = pool.filter((mod) => lines.every((line) => mod.lines.some((l) => outline(l) === line)));
      const whole = could.filter((mod) => mod.lines.every((l) => present.has(outline(l))));
      const plain = whole.filter((mod) => mod.section === "normal");
      const on = new Set((plain.length ? plain : whole.length ? whole : could).map((mod) => mod.affix));
      return sides.set(row, rolls.get(row)?.affix ?? (on.size === 1 ? [...on][0] : "other"));
    });
    return sides;
  }

  /* How many prefixes and suffixes an item can have, with what its own lines
     add or take. */
  function mostOf(gear) {
    const each = /^Rarity:\s*magic/im.test(gear.text) ? 1
      : /^(Time-Lost )?(Ruby|Emerald|Sapphire)$/.test(baseOf(gear)) ? 2 : 3;
    const most = { Prefix: each, Suffix: each };
    const written = [gear.text, ...cardLines(gear.card).map((line) => line.plain)].join("\n");
    for (const allowed of new Set(written.match(/[+-]\d+ (Prefix|Suffix) Modifiers? allowed/g))) {
      most[allowed.match(/Prefix|Suffix/)[0]] += parseInt(allowed, 10);
    }
    return most;
  }

  /* A source that names no prefix or suffix lists a hybrid's lines apart. Where
     they can't each be a modifier of their own within the item's caps, the
     joins that every such reading shares are made. */
  function joinHybrids(rows, pool, most, figures) {
    const fits = (row, template) => rollFits(tidy(unranged(figures(row) ?? row.text)), template);
    const worded = (row) => outline(tidy(unranged(row.text)));
    const known = new Set(pool.flatMap((mod) => mod.lines.map(outline)));
    const loose = rows.filter((row, n) => row.group === "other" && row.first && (rows[n + 1]?.first ?? true)
      && known.has(worded(row)));
    if (loose.length < 2) return rows;
    const singly = new Map(loose.map((row) => [row, new Set(pool.filter((mod) => mod.lines.length === 1
      && outline(mod.lines[0]) === worded(row)).map((mod) => mod.affix))]));
    /* Every set of loose lines that one modifier of several lines could give. */
    const sets = new Map();
    for (const mod of pool.filter((m) => m.lines.length > 1)) {
      const place = (own) => {
        if (own.length < mod.lines.length) {
          for (const row of loose) {
            if (!own.includes(row) && fits(row, mod.lines[own.length])) place([...own, row]);
          }
          return;
        }
        if (new Set(own.map((row) => row.origin)).size > 1) return;
        const inOrder = loose.filter((row) => own.includes(row));
        const key = inOrder.map((row) => rows.indexOf(row)).join();
        if (!sets.has(key)) sets.set(key, { rows: inOrder, sides: new Set() });
        sets.get(key).sides.add(mod.affix);
      };
      place([]);
    }
    const hybrids = [...sets.values()];
    if (!hybrids.length) return rows;
    /* A line only ever worded as part of a hybrid has to be in one. */
    const must = loose.filter((row) => !singly.get(row).size && hybrids.some((h) => h.rows.includes(row)));
    const headed = rows.filter((row) => (row.group === "Prefix" || row.group === "Suffix") && row.first)
      .map((row) => new Set([row.group]));
    const fit = (joined) => {
      const taken = new Set(joined.flatMap((h) => h.rows));
      if (must.some((row) => !taken.has(row))) return false;
      const all = [...headed, ...joined.map((h) => h.sides), ...loose.filter((row) => !taken.has(row)).map((row) => singly.get(row))];
      const only = (side) => all.filter((sides) => sides.size === 1 && sides.has(side)).length;
      return only("Prefix") <= most.Prefix && only("Suffix") <= most.Suffix && all.length <= most.Prefix + most.Suffix;
    };
    const choose = (count, from = 0, taken = new Set()) => (count === 0 ? [[]] : hybrids.slice(from).flatMap((h, i) =>
      (h.rows.some((row) => taken.has(row)) ? []
        : choose(count - 1, from + i + 1, new Set([...taken, ...h.rows])).map((rest) => [h, ...rest]))));
    for (let count = 0; count <= loose.length / 2; count++) {
      const ways = choose(count).filter(fit);
      if (!ways.length) continue;
      const sure = ways[0].filter((h) => ways.every((way) => way.includes(h)));
      const later = new Set(sure.flatMap((h) => h.rows.slice(1)));
      return rows.filter((row) => !later.has(row)).flatMap((row) => {
        const h = sure.find((s) => s.rows[0] === row);
        if (!h) return [row];
        const group = h.sides.size === 1 ? [...h.sides][0] : "other";
        return h.rows.map((own, i) => ({ ...own, group, first: i === 0 }));
      });
    }
    return rows;
  }

  /* A build's item text can give two modifiers that say the same thing as one
     line, so a line a second modifier could have had a hand in is left without.
     `used` are the families already accounted for by lines of their own. */
  function shared(row, rows, pool, used) {
    const said = (other) => outline(tidy(unranged(other.text)));
    const wording = said(row);
    const present = new Set(rows.filter((other) => AFFIX.test(other.group)).map(said));
    const open = pool.filter((mod) => !used.has(mod.family) && mod.lines.some((l) => outline(l) === wording));
    if (open.some((mod) => mod.lines.length > 1 && mod.lines.every((l) => present.has(outline(l))))) return true;
    const figures = (tidy(unranged(row.text)).match(/\d+(\.\d+)?/g) ?? []).map(Number);
    const singles = open.filter((mod) => mod.lines.length === 1).map((mod) => ({ family: mod.family, slots: slotsOf(mod.lines[0]) }));
    const end = (slot, pick) => pick(...slot.ends);
    return singles.some((a) => singles.some((b) => a.family !== b.family && a.slots.length === figures.length && b.slots.length === figures.length
      && figures.every((n, i) => n >= end(a.slots[i], Math.min) + end(b.slots[i], Math.min) && n <= end(a.slots[i], Math.max) + end(b.slots[i], Math.max))));
  }

  /* Each row's ranges and tier. Lines a source lists as one modifier are looked
     up together; any other is taken alone, and left without when a hybrid or a
     sum could have given it. `raised` says a row's figure is past its roll. */
  function rollsOf(rows, pool, { raised = () => false } = {}) {
    const units = [];
    for (const row of rows) {
      if (!AFFIX.test(row.group)) continue;
      if (!row.first && units.at(-1)?.[0].group === row.group) units.at(-1).push(row);
      else units.push([row]);
    }
    const found = units.map((own) => rollOf(own.map((row) => tidy(unranged(row.text))),
      own[0].group === "other" ? null : own[0].group, own[0].origin, pool));
    const used = new Set(units.flatMap((own, i) => (own.length > 1 ? found[i]?.families ?? [] : [])));
    const out = new Map();
    units.forEach((own, i) => {
      if (!found[i] || (own.length === 1 && shared(own[0], rows, pool, used))) return;
      own.forEach((row, n) => {
        if (!raised(row)) out.set(row, { ranges: found[i].ranges[n], tier: found[i].tier, affix: found[i].affix });
      });
    });
    return out;
  }

  /* A piece's modifier lines, from its drawn card or its build code, and what
     is said of its state. A read that has neither gives none. */
  function pieceRows(gear) {
    if (!gear.card || gear.gem) return { rows: [], state: [] };
    if (gear.card.mods?.length) return cardRows(gear);
    /* A build code's card has its one rule where the modifiers start. */
    return gear.card.lines.filter((line) => !line).length === 1
      ? detailRows(clipboardText(gear, { ranges: true })) : { rows: [], state: [] };
  }

  /* Each row's figure as it was rolled, or null where catalyst quality or
     sanctifying leaves that unknown. A drawn card and a copy from the game show
     figures after quality; a build code's ranged figure is from before it. */
  function rolledText(gear) {
    const written = [gear.text, ...cardLines(gear.card).map((line) => line.plain)].join("\n");
    const boost = catalyst(written);
    const kind = boost && Object.keys(AFFECTS).find((key) => boost.type.toLowerCase().includes(key));
    const unknown = /^Sanctified$/m.test(written) || (!kind && (Boolean(boost) || /^CatalystQuality: [1-9]/m.test(written)));
    /* A filed build item is laid out as a copy but keeps its source's figures. */
    const shown = Boolean(gear.card?.mods?.length) || (!gear.built && /^Item Class:/.test(gear.text));
    return (row) => {
      if (!shown && row.text.match(RANGE)) return row.text;
      if (unknown) return null;
      if (!kind || !AFFECTS[kind].test(row.text)) return row.text;
      return shown ? unranged(row.text).replace(/\d+(\.\d+)?/g, (n) => String(unraised(Number(n), boost.quality))) : null;
    };
  }

  /* What PoEDB says of a piece's rows. */
  function pieceRolls(gear, rows, pool) {
    const rolled = rolledText(gear);
    const unknown = new Set();
    const asRolled = rows.map((row) => {
      const text = rolled(row);
      if (text === null) unknown.add(row);
      return text === null || text === row.text ? row : { ...row, text };
    });
    const rolls = rollsOf(asRolled, pool, { raised: (row) => unknown.has(row) });
    /* No range fits a figure that quality has raised. */
    return new Map(rows.flatMap((row, n) => {
      const found = rolls.get(asRolled[n]);
      return found ? [[row, asRolled[n] === row ? found : { ...found, ranges: [] }]] : [];
    }));
  }

  /* What PoEDB lists for a unique's modifier, to stand at its left edge: the
     ranges, or each fixed number, so that one corruption has scaled can be told
     from one it hasn't. A number counted "per" or "every" so many is not one the
     modifier rolls. Nothing where the versions on the base differ. */
  function listedFigures(versions, base, text, implicit = false) {
    /* A granted skill's level goes by the item's level, not by a roll. */
    if (/^Grants Skill/i.test(text)) return [];
    const key = (line) => wording(unranged(line).replace(RANGE, "#"));
    const wanted = [key(text), ...(/\breduced\b/i.test(text) ? [key(text.replace(/\breduced\b/i, "increased"))] : [])];
    const found = versionsOn(versions, base).map((v) => (implicit ? v.implicits ?? [] : v.lines)
      .find((line) => wanted.includes(key(line))));
    if (!found[0] || found.some((line) => line !== found[0])) return [];
    return found[0].match(RANGE)
      ?? [...found[0].matchAll(/(?<!\b(?:per|every) )-?\d+(?:\.\d+)?/g)].map(([number]) => `(${number})`);
  }

  /* The same for one line of an item, once PoEDB's page for it is in. */
  const uniqueFigures = (name, base, text, implicit, again) =>
    listedFigures(poolFor(name, again, "GET_UNIQUE_MODS"), base, text, implicit);

  /* A list from a PoEDB page, asked for once; `again` runs when it arrives. */
  const pools = new Map();
  function poolFor(page, again, type = "GET_MOD_POOL") {
    const key = `${type}:${page}`;
    const held = pools.get(key);
    if (Array.isArray(held)) return held;
    const asked = held ?? PH.browserAPI.runtime.sendMessage({ type, page }).then((reply) => {
      if (reply?.ok) pools.set(key, reply.mods);
      else pools.delete(key);
      return Boolean(reply?.ok);
    }).catch(() => { pools.delete(key); return false; });
    if (!held) pools.set(key, asked);
    asked.then((ok) => ok && again());
    return [];
  }

  /* The same, waited for a moment: none if PoEDB is slow or does not answer. */
  const poolSoon = (page, wait = 3000, type = "GET_MOD_POOL") => new Promise((resolve) => {
    const key = `${type}:${page}`;
    const done = () => {
      const got = pools.get(key);
      resolve(Array.isArray(got) ? got : []);
    };
    poolFor(page, () => {}, type);
    const held = pools.get(key);
    if (Array.isArray(held)) return done();
    if (Number.isFinite(wait)) setTimeout(done, wait);
    held?.then(done);
  });

  /* What a saved item records of its rows: the prefix or suffix code and the
     roll range. A line whose tier is not known keeps its side, so it still
     lists with its own kind. */
  async function rowAffixes(gear, listed, wait) {
    const page = listed.length ? await pageSoon(gear, wait) : null;
    const pool = page ? await poolSoon(page, wait) : [];
    if (!pool.length) return [];
    const rows = joinHybrids(listed, pool, mostOf(gear), rolledText(gear));
    const rolls = pieceRolls(gear, rows, pool);
    const sides = sidesOf(rows, rolls, pool);
    return rows.filter((row) => AFFIX.test(row.group)).map((row) => {
      const found = rolls.get(row);
      const side = sides.get(row);
      const span = found?.ranges.length === 1 && (unranged(row.text).match(/\d+(?:\.\d+)?/g) ?? []).length === 1
        ? spanOf([[found.ranges[0], "", true]]) : null;
      return {
        line: said(row.text),
        affix: side === "other" ? null : { type: side.toLowerCase(), code: found?.tier ? `${side[0]}${found.tier}` : "" },
        range: span && { min: span[0], max: span[1] },
      };
    });
  }

  /* PoEDB's account of a rare or magic piece's affixes. */
  async function affixesOf(gear, { wait } = {}) {
    try {
      /* wornListing, which follows, records a code weapon's damage. */
      if (armed(gear)) await baseDamage(gear, wait ?? 3000);
      if (gear.gem || !/^(rare|magic)$/i.test(parseItem(gear.text).rarity)) return [];
      return await rowAffixes(gear, pieceRows(gear).rows, wait);
    } catch {
      return [];
    }
  }

  /* A saved rare or magic item with the side, tier and range PoEDB can give the
     modifiers its own text didn't say them for. Nothing is stored. */
  async function withAffixes(listing) {
    const unsaid = (mod) => typeof mod === "object" && !mod.affix && /^(explicit|crafted|fractured|desecrated)$/.test(mod.kind);
    if (!/^(rare|magic)$/.test(listing.rarity) || !listing.itemText || !listing.mods?.some(unsaid)) return listing;
    try {
      const text = cardText(listing);
      const { item, cls, card, rows } = parseClipboard(text);
      const built = Boolean(listing.sourceId?.startsWith("build:"));
      const left = await rowAffixes({ text, card, base: item.base, cls, built }, rows);
      return { ...listing, mods: listing.mods.map((mod) => {
        if (!unsaid(mod)) return mod;
        const at = left.findIndex((entry) => entry.line === said(mod.text));
        const [entry] = at < 0 ? [] : left.splice(at, 1);
        return entry?.affix ? { ...mod, affix: entry.affix, range: mod.range ?? entry.range ?? undefined } : mod;
      }) };
    } catch {
      return listing;
    }
  }

  /* A picked item's card, laid out as Solved Exile's: what it is, then rune effects, implicits, prefixes and suffixes, each marked apart. */
  /* A modifier's words, without figures' ranges, to match a card's line to it. */
  const exact = (text) => text.replace(RANGE, "").replace(NOTE, "").replace(/\s+/g, " ").trim().toLowerCase();
  const lineSaid = (line) => exact(line.map((run) => run[0]).join(""));

  /* A card's lines without what its runes give, which belongs to the socket. */
  function unsocketed(gear) {
    const read = gear.item ?? (/^Item Class:/.test(gear.text) ? parseClipboard(gear.text).item : parseItem(gear.text));
    const runes = read.mods.filter((mod) => mod.type === "augment").map((mod) => exact(mod.text));
    return gear.card.lines
      .filter((line) => !line || !(runes.includes(lineSaid(line)) || /^bonded:/.test(lineSaid(line))))
      /* A block that was all runes leaves no second rule behind. */
      .filter((line, n, all) => line || n === 0 || all[n - 1]);
  }

  /* One item's modifiers, grouped and banded, the same wherever a single item is
     shown. An item that states its own tiers and ranges keeps them; PoEDB gives
     the rest, and the side of any modifier the item doesn't say it for. `again`
     draws them once its page arrives. */
  function rowGroups(gear, listed, again) {
    const { el } = PH.ui;
    const unique = /^Rarity:\s*unique/im.test(gear.text);
    const affixed = /^Rarity:\s*(rare|magic)/im.test(gear.text);
    const stated = (row) => gear.stated && Boolean(row.tier || row.text.match(RANGE));
    const wanted = !unique && listed.some((row) => AFFIX.test(row.group) && (row.group === "other" || !stated(row)));
    const page = wanted ? pageSoFar(gear, again) : null;
    const pool = page ? poolFor(page, again) : [];
    const rows = affixed ? joinHybrids(listed, pool, mostOf(gear), rolledText(gear)) : listed;
    const rolls = page ? pieceRolls(gear, rows, pool) : new Map();
    const read = unique ? gear.item ?? (/^Item Class:/.test(gear.text) ? parseClipboard(gear.text).item : parseItem(gear.text)) : null;
    const sides = affixed ? sidesOf(rows, rolls, pool) : new Map(rows.map((row) => [row, row.group]));
    const MARKS = { implicit: "I", crafted: "C", fractured: "F" };
    const groups = ["enchant", "implicit", "Prefix", "Suffix", "other"].flatMap((group) => {
      const own = rows.filter((row) => sides.get(row) === group);
      if (!own.length) return [];
      return [el("div", { class: "ph-card-rule" }),
        el("div", { class: `ph-detail-group ph-detail-${group.toLowerCase()}` }, ...own.map((row) => {
          const found = rolls.get(row);
          /* A rolled value's range leaves the line for the row's left edge. */
          const ranges = [];
          const said = tidy(unranged(row.text, ranges));
          /* Otherwise a rare or magic affix's range and tier are PoEDB's to give:
             the ones in a build's item text are that site's own reckoning. */
          const theirs = !unique && AFFIX.test(row.group) && !stated(row);
          const number = stated(row) ? row.tier ?? found?.tier : found?.tier;
          /* P1 or S3, as the trade site writes it; the side alone without a tier. */
          const side = affixed ? { Prefix: "P", Suffix: "S" }[group] : undefined;
          const mark = row.filed || (number ? `${side ?? "T"}${number}` : "") || MARKS[row.origin] || side
            || (theirs ? "" : row.mark || MARKS[group] || "");
          /* A unique's line with no range of its own shows PoEDB's figures. */
          const shown = theirs ? found?.ranges ?? [] : ranges.length || !unique || group === "enchant" ? ranges
            : uniqueFigures(read.name, read.base, row.text, group === "implicit", again);
          return el("div", { class: `ph-detail-row${row.origin ? ` ph-detail-${row.origin}` : ""}${row.first ? "" : " ph-detail-more"}` },
            el("span", { class: "ph-detail-side" }, ...shown.map((text) => el("span", { class: "ph-detail-range", text }))),
            el("span", { class: "ph-detail-text", text: said }),
            el("span", { class: "ph-detail-tier", text: row.first ? mark : "" }));
        }))];
    });
    /* One box around them, which takes no room, so they can be drawn again together. */
    return el("div", { class: "ph-detail-mods" }, ...groups);
  }

  /* What is said of an item's state, under its modifiers. */
  const stateLines = (state) => (state.length
    ? [PH.ui.el("div", { class: "ph-card-rule" }), ...state.map((text) => PH.ui.el("div", { class: "ph-card-line ph-detail-state", text }))]
    : []);

  /* PoEDB's page came after the card: its modifiers are drawn again, and what
     has been added to the card since stays. A card can wait on one page and
     then another, so every redraw is aimed at the card on screen. */
  function redraw(view, drawn) {
    for (const part of [":scope > .ph-detail-figures", ":scope > .ph-detail-mods"]) {
      const next = drawn.querySelector(part);
      if (next) view.querySelector(part)?.replaceWith(next);
    }
    placeHover();
  }

  function detailView(gear, onScreen) {
    const lines = unsocketed(gear);
    const drawn = Boolean(gear.card.mods?.length);
    const rules = lines.flatMap((line, n) => (line ? [] : [n]));
    const { rows, state } = pieceRows(gear);
    const code = !drawn && fromCode(gear);
    /* A build code's item still has its figures to show without modifiers. */
    if (!rows.length && !code) return cardView({ ...gear.card, lines }, { ranges: true });
    /* A unique's own modifiers are marked, as a drawn card marks them. */
    if (code && /^Rarity:\s*unique/im.test(gear.text)) {
      for (const row of rows) if (row.group === "other") Object.assign(row, { mark: "U", first: true });
    }
    /* Matched with its figures, so another line is not taken for the modifier
       that says the same with another value. A modifier can wrap, hence parts. */
    const mods = rows.map((row) => exact(row.text));
    const at = !drawn ? rules[0] : lines.findIndex((line) => line && lineSaid(line) && mods.some((mod) => mod.startsWith(lineSaid(line))));
    const top = lines.slice(0, at < 0 ? lines.length : at);
    while (top.length && !top.at(-1)) top.pop();
    /* What follows the modifiers on a drawn card and is none of them. */
    const rest = !drawn || at < 0 ? [] : lines.slice(at).filter((line) => line && lineSaid(line)
      && !/^(base type id|armour|evasion|energy shield|runic ward|spirit|item level|quality|levelreq|implicits):/.test(lineSaid(line))
      && !mods.some((mod) => mod.includes(lineSaid(line))) && !state.some((word) => exact(word) === lineSaid(line)));
    const view = cardView({ ...gear.card, lines: top }, { ranges: true });
    view.classList.add("ph-detail");
    const again = () => redraw(onScreen ?? view, detailView(gear, onScreen ?? view));
    if (code) {
      view.append(PH.ui.el("div", { class: "ph-detail-figures" }, ...cardView({ color: gear.card.color, title: [],
        lines: codeFigures(gear.text, damageSoFar(gear, again)) }).childNodes));
    }
    view.append(rowGroups(gear, rows, again), ...stateLines(state));
    if (rest.length) view.append(...cardView({ color: gear.card.color, title: [], lines: [null, ...rest] }).childNodes);
    return view;
  }

  /* The card for a saved or pasted item: its class and properties, then its
     modifiers as Item Details lays them out. Sockets, and what is in them, are
     drawn under the card instead. `stated` says the text's tiers and ranges are
     the game's, which those of an item filed from a build aren't. */
  function itemCard(text, { stated = true, mods = [] } = {}, onScreen) {
    const { item, cls, card, rows, state, modLines } = parseClipboard(text);
    const head = [];
    const rest = [];
    let into = head;
    let ruled = false;
    const itemClass = itemClassName(text);
    if (itemClass) head.push([[itemClass, INK.label]]);
    for (const line of card.lines) {
      if (!line) { ruled = true; continue; }
      if (modLines.has(line)) { into = rest; ruled = true; continue; }
      const words = line.map((run) => run[0]).join("");
      if (/^(Sockets|Item Level|Catalyst|CatalystQuality):/.test(words) || state.includes(words)) continue;
      /* The class sits with the properties, without a rule between. */
      if (ruled && into.length && !(into === head && head.length === 1 && itemClass && /^[^:]+: /.test(words) && !/^Requires/.test(words))) into.push(null);
      ruled = false;
      into.push(line);
    }
    if (/unique/i.test(item.rarity)) {
      for (const row of rows) if (row.group === "other") Object.assign(row, { mark: "U" });
    }
    /* A filed item keeps the codes read from its build's own card. */
    const filed = stated ? [] : mods.filter((mod) => mod.affix?.code);
    for (const row of rows) {
      const at = filed.findIndex((mod) => said(mod.text) === said(row.text));
      if (at >= 0) row.filed = filed.splice(at, 1)[0].affix.code;
    }
    const gear = { text, card: { ...card, lines: head }, base: item.base, cls, stated, built: !stated };
    const view = cardView(gear.card);
    view.classList.add("ph-detail");
    const again = () => redraw(onScreen ?? view, itemCard(text, { stated, mods }, onScreen ?? view));
    view.append(rowGroups(gear, rows, again), ...stateLines(state));
    if (rest.length) view.append(...cardView({ color: card.color, title: [], lines: [null, ...rest] }).childNodes);
    return view;
  }

  /* ---- floating beside the panel ---------------------------------------- */

  let hover = null;
  let hoverWatch = null;
  let unwait = null; // drops a card still waiting for the pointer to move
  const unhover = () => { unwait?.(); unwait = null; hover?.remove(); hover = null; hoverWatch?.disconnect(); hoverWatch = null; };
  /* By the pointer, and moving with it: on the side of it that has the room. */
  let pointer = { x: 0, y: 0 };
  function placeHover() {
    if (!hover) return;
    const view = document.documentElement;
    const beside = pointer.x + 16 + hover.offsetWidth <= view.clientWidth - 8
      ? pointer.x + 16 : pointer.x - 16 - hover.offsetWidth;
    hover.style.left = `${Math.max(8, beside)}px`;
    hover.style.top = `${Math.max(8, Math.min(pointer.y + 12, view.clientHeight - hover.offsetHeight - 8))}px`;
  }
  globalThis.document?.addEventListener("mousemove", (e) => {
    pointer = { x: e.clientX, y: e.clientY };
    placeHover();
  }, true);
  /* `owner` is what is pointed at. A redraw can take it away, and a removed
     element never says the pointer has left, so the card goes with it. A name
     alone takes the panel's ordinary tooltip, not a card. */
  function showHover(content, owner, event) {
    /* A card can open before any movement has been seen, as after a reload. */
    if (event) pointer = { x: event.clientX, y: event.clientY };
    unhover();
    if (!owner.isConnected) return;
    /* What a press brings under a still pointer is not being pointed at, until
       the pointer moves. */
    if (event && PH.ui.hushed(event)) {
      const moved = (e) => { if (!PH.ui.hushed(e)) showHover(content, owner, e); };
      owner.addEventListener("mousemove", moved);
      unwait = () => owner.removeEventListener("mousemove", moved);
      return;
    }
    hover = typeof content === "string"
      ? PH.ui.el("div", { class: "ph-hover-popup" }, PH.ui.el("div", { class: "ph-hover-popup-line", text: content }))
      : PH.ui.el("div", { class: "ph-hovercard" }, content);
    document.body.append(hover);
    placeHover();
    hoverWatch = new MutationObserver(() => { if (!owner.isConnected) unhover(); });
    hoverWatch.observe(document.body, { childList: true, subtree: true });
  }

  let flyout = null; // { node, tab, id, sheet, shown }
  function closeFlyout() {
    flyout?.node.remove();
    flyout?.tab.remove();
    flyout?.box?.remove();
    flyout?.watcher.disconnect();
    flyout?.unfollow();
    flyout = null;
  }
  /* Forgets the item picked and closes its search and cards. */
  function reset() {
    setOpened({ ...opened(), slot: null, listing: null, searched: null });
    socketOpen = null;
    closeFlyout();
  }
  /* A card sits under its build's equipment, or under the folded equipment's
     strip, ahead of the saved items. */
  function seat(sheet, card) {
    const gear = sheet.closest(".ph-build-sections")?.querySelector(':scope > [data-id="gear"]');
    (gear ?? sheet).after(card);
  }

  /* The open item's frame wears what the build's folders wear. */
  function dressBox(box, dress) {
    if (!box) return;
    box.className = `ph-item-box${(dress?.cls ?? "").replace(/ ph-(faced|font-[\w-]+)/g, "")}`;
    box.style.cssText = dress?.style ?? "";
    wearBuild(box, dress);
  }

  /* What opens from a build's items wears the build's colors in place of the
     extension's: the variables the palette is drawn with, set on the box. */
  const PALETTE_VARS = ["--ph-theme", "--ph-theme-from", "--ph-theme-to", "--ph-vivid", "--ph-vivid-from",
    "--ph-vivid-to", "--ph-gold", "--ph-gold-dim"];
  function wearBuild(node, dress) {
    if (!node) return;
    const shade = dress?.shade;
    node.classList.toggle("ph-dressed", Boolean(shade));
    if (!shade) return PALETTE_VARS.forEach((name) => node.style.removeProperty(name));
    const worn = (name) => dress.style?.match(new RegExp(`${name}: *([^;]+)`))?.[1];
    const first = PH.icons.deep(worn("--row-a") ?? shade);
    const last = PH.icons.deep(worn("--row-b") ?? first);
    const [from, to] = (dress.cls ?? "").includes("ph-rows-flip") ? [first, last] : [last, first];
    const mix = (amount) => `color-mix(in srgb, ${shade} ${amount}%, #fff)`;
    [PH.icons.deep(shade), from, to, shade, from, to, mix(60), mix(85)]
      .forEach((value, at) => node.style.setProperty(PALETTE_VARS[at], value));
  }

  /* A press brings its card into view, its foot at the foot of the list if it
     doesn't all fit. Redraws leave the list where it is. */
  let bringUp = false;
  function reveal(node) {
    requestAnimationFrame(() => {
      if (!node?.isConnected) return;
      /* Not the user's scroll, so nothing lines the list up again after it. */
      PH.scrollDock.own?.();
      setTimeout(() => PH.scrollDock.own?.(), 440);
      PH.ui.reveal(node);
    });
  }
  /* The gear was folded or unfolded, so what is on show moves with it. */
  function reseat() {
    if (!flyout?.box?.isConnected || !flyout.sheet?.isConnected) return;
    for (const card of [flyout.box, document.querySelector(".ph-gear-socket")]) {
      if (card) seat(flyout.sheet, card);
    }
    placeFlyout();
  }
  /* The item being searched sits in the panel with its build. The panel
     redraws and attaches the build card after this is asked for. */
  function placeItem(sheet) {
    queueMicrotask(() => {
      const build = flyout?.sheet === sheet && flyout.box && sheet.closest(".ph-folder");
      if (!build) return;
      seat(sheet, flyout.box);
      if (bringUp) reveal(flyout.box);
      bringUp = false;
      placeFlyout();
    });
  }

  /* The search starts level with the top of the item's card and is as long as
     its filters need, clear of the exchange rates. Too long to fit below, it
     moves its top upwards, and scrolls once it has the whole height. */
  const EDGE = 8;
  function placeFlyout() {
    const { node, box } = flyout ?? {};
    if (!node || node.hidden) return;
    const list = node.querySelector(".ph-find-list");
    const scrolled = list?.scrollTop ?? 0;
    Object.assign(node.style, { top: `${EDGE}px`, height: "auto", maxHeight: "none" });
    const measure = (roomy) => {
      node.classList.toggle("ph-roomy", roomy);
      return Math.ceil(node.getBoundingClientRect().height) + 1; // no rounding overflow
    };
    const compact = measure(false);
    const roomy = measure(true);
    const right = node.getBoundingClientRect().right;
    let limit = window.innerHeight - EDGE;
    /* Floating boxes low in the window that share the search's column. */
    for (const float of document.querySelectorAll(".ph-rates:not([hidden])")) {
      const box = float.getBoundingClientRect();
      if (box.height && box.top > window.innerHeight / 2 && box.left < right && box.right > right - node.offsetWidth) {
        limit = Math.min(limit, box.top - EDGE);
      }
    }
    /* A saved item has no card above it, so its search lines up with its row. */
    const anchor = document.querySelector(".ph-gear-socket") ?? (box?.isConnected ? box
      : (!flyout.equipped && document.querySelector(".ph-socket-card")) || flyout.sheet);
    const item = anchor?.isConnected ? anchor.getBoundingClientRect().top : EDGE;
    /* Spaced out while that still fits below the item. Once it has to move up
       anyway, the whole height is there to be spaced into. */
    const below = limit - item;
    const spaced = roomy <= below || (compact > below && roomy <= limit - EDGE);
    const height = Math.min(measure(spaced), limit - EDGE);
    const top = Math.max(EDGE, Math.min(item, limit - height));
    Object.assign(node.style, { top: `${top}px`, height: `${height}px`, maxHeight: `${height}px` });
    if (list) list.scrollTop = scrolled;
  }

  /* ------------------------------------------------------------ sockets */

  /* The wiki writes links as [[page|shown]] and puts one effect per line. */
  function augmentLines(text) {
    return String(text)
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#0?39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&")
      .split(/<br\s*\/?>/i)
      .map((line) => line.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/<[^>]+>/g, "").trim())
      .filter(Boolean)
      .map((line) => {
        const [, slot, effect] = line.match(/^([^:]{1,40}): (.+)$/) ?? [null, "", line];
        return { slot, effect };
      });
  }

  /* Whether a socketable's stated slot takes an item of this class. */
  function fits(slot, cls) {
    if (!slot || /all equipment/i.test(slot)) return true;
    const item = cls.toLowerCase().replace(/s$/, "");
    const wanted = slot.toLowerCase();
    if (item && wanted.includes(item.replace("focus", "foc"))) return true;
    const armour = /^(helmet|body armour|glove|boot|shield|focus|buckler)$/.test(item);
    if (/armour/.test(wanted) && !/body/.test(wanted)) return armour;
    if (/caster|wand|staff/.test(wanted)) return /^(wand|staff|sceptre)$/.test(item);
    if (/weapon/.test(wanted)) return !armour && !/^(wand|staff|sceptre|ring|amulet|belt)$/.test(item);
    return false;
  }

  /* Which socketable fills each socket, told from the effects an item lists.
     Copies of one socketable add their numbers together, so a line may be
     several times what one grants. Unknown sockets are left null. */
  function socketed(lines, count, cls, augments) {
    const shape = (text) => text.toLowerCase().replace(/\d+(\.\d+)?/g, "#").replace(/\s+/g, " ").trim();
    const figures = (text) => (text.match(/\d+(\.\d+)?/g) ?? []).map(Number);
    const found = [];
    for (const line of lines) {
      const wanted = figures(line);
      let best = null;
      for (const augment of augments) {
        for (const { slot, effect } of augmentLines(augment.text)) {
          if (shape(effect) !== shape(line)) continue;
          const one = figures(effect);
          const times = one.length && one[0] ? Math.round(wanted[0] / one[0]) : 1;
          if (times < 1 || times > count - found.length || !one.every((n, i) => Math.abs(n * times - wanted[i]) < 0.01)) continue;
          const score = (fits(slot, cls) ? 100 : 0) - times;
          if (!best || score > best.score) best = { score, times, name: augment.name, icon: augment.icon ?? null, lines: augment.text };
        }
      }
      if (!best || found.some((socket) => socket.name === best.name)) continue;
      for (let i = 0; i < best.times; i++) found.push({ name: best.name, icon: best.icon, effects: augmentLines(best.lines) });
    }
    return Array.from({ length: count }, (_, i) => found[i] ?? null);
  }

  /* The sockets of an item whose text names what is in them. */
  function namedSockets(names, count, augments) {
    const found = names.map((name) => {
      if (name === "None") return null;
      const augment = augments.find((a) => a.name === name);
      return { name, icon: augment?.icon ?? null, ...(augment ? { effects: augmentLines(augment.text) } : {}) };
    });
    return Array.from({ length: count }, (_, i) => found[i] ?? null);
  }

  let socketOpen = null; // { key, slot, at }: the socketable whose card is up

  /* The entry for a socketable, by its own name or its tooltip's title. */
  function pricedAs(socket, items) {
    const said = [socket.name, ...(socket.card?.title ?? [])].filter(Boolean).map((text) => text.toLowerCase());
    /* "Lesser Charging Rune" is another item than "Charging Rune". */
    const tier = (name) => name.toLowerCase().match(/\b(lesser|greater|perfect)\b/)?.[1] ?? "";
    return items.find((item) => said.includes(item.name.toLowerCase()))
      ?? items.filter((item) => said.some((text) => text.includes(item.name.toLowerCase()) && tier(text) === tier(item.name)))
        .sort((a, b) => b.name.length - a.name.length)[0];
  }

  /* One figure in whichever currency reads as a sensible number, and the rest. */
  function amounts({ divine, exalted, chaos }) {
    const whole = (n) => (n >= 10 ? Math.round(n) : Math.round(n * 100) / 100);
    const all = [`${whole(divine)} Div`, `${whole(chaos)} Chaos`, `${whole(exalted)} Ex`];
    const main = divine >= 1 ? 0 : chaos >= 1 ? 1 : 2;
    return { main: all[main], others: all.filter((_, i) => i !== main && (i > 0 || divine >= 0.01)) };
  }

  function closeSocket() {
    socketOpen = null;
    for (const node of document.querySelectorAll(".ph-gem-chosen")) node.classList.remove("ph-gem-chosen");
    document.querySelector(".ph-gear-socket")?.remove();
    flyout?.shown?.classList.remove("ph-find-covered");
    placeFlyout();
  }

  /* A socketable's effects are rune lines. Stored cards built from a code carry them in blue. */
  const socketView = (card) => cardView({ ...card, lines: card.lines.map((line) => line
    && line.map(([text, color, range]) => [text, color === INK.mod ? INK.crafted : color, range])) });

  /* A socketable's effect and price. */
  function socketCard(socket, context, close) {
    const { el, button, iconButton } = PH.ui;
    const price = el("div", { class: "ph-socket-price" }, el("div", { class: "ph-build-hint", text: "Reading poe.ninja…" }));
    const effect = socket.card ? socketView(socket.card)
      : socket.effects ? el("div", { class: "ph-socket-effects" }, socket.effects.map(({ slot, effect: text }) =>
          el("div", {}, slot ? el("strong", { text: `${slot}: ` }) : null, el("span", { text }))))
      : null;
    effect?.querySelector(".ph-card-head")?.remove();
    const card = el("div", { class: "ph-socket-card" },
      el("div", { class: "ph-socket-head" },
        socket.art ? el("img", { src: socket.art, alt: "" }) : null,
        el("span", { class: "ph-socket-name", text: socket.card?.title?.[0] ?? socket.name ?? "Socketable" }),
        iconButton("✕", { title: "Close", class: "ph-flyout-close", onClick: close })),
      effect, price);
    /* A gem is bought whole, so its card can go straight to the search. */
    if (socket.gem) {
      const link = el("a", { class: "ph-btn ph-ninja-link ph-trade-link" }, "Search trade");
      card.append(link);
      slugFor({ status: { option: "securable" }, type: socket.name, stats: [{ type: "and", filters: [] }] }).then((slug) => {
        const url = PH.location.buildUrl({ version: "2", type: "search", slug }, PH.location.resolveLeague({ version: "2" }, context));
        if (url) link.href = url;
        else link.remove();
      });
    }
    PH.browserAPI.runtime.sendMessage({ type: "GET_SOCKETABLE_PRICES" }).then((response) => {
      if (!response?.ok) return price.replaceChildren(el("div", { class: "ph-build-hint", text: "Couldn't reach poe.ninja. Try again shortly." }));
      const item = pricedAs(socket, response.data.items);
      if (!item) return price.replaceChildren(el("div", { class: "ph-build-hint", text: "poe.ninja has no price for this." }));
      const { main, others } = amounts(item);
      const change = item.change ?? 0;
      price.replaceChildren(...[
        el("div", { class: "ph-socket-main", text: main }),
        el("div", { class: "ph-socket-others", text: others.join("  ·  ") }),
        item.sparkline.length >= 2
          ? PH.ui.sparklineSvg(item.sparkline, change > 0 ? "var(--ph-danger)" : change < 0 ? "#6fae5c" : "var(--ph-muted)")
          : null,
        item.change !== null ? el("div", { class: "ph-build-hint", text: `7-day trend: ${change > 0 ? "+" : ""}${change.toFixed(1)}%` }) : null,
        button("View on PoE Ninja", {
          class: "ph-btn ph-ninja-link",
          onClick: () => window.open(item.url, "_blank", "noopener,noreferrer"),
        }),
      ].filter(Boolean));
      if (card.dataset.bring) reveal(card.closest(".ph-gear-socket") ?? card);
      placeFlyout();
    });
    return card;
  }

  /* On a build, the card takes the place the item's details go. */
  function showSocket(sheet, socket, context) {
    document.querySelector(".ph-gear-socket")?.remove();
    const build = sheet.closest(".ph-folder");
    if (!build) return;
    const { el, iconButton } = PH.ui;
    const card = socketCard(socket, context, closeSocket);
    /* The same frame as a piece of gear, which carries the close button. */
    card.querySelector(".ph-flyout-close")?.remove();
    const frame = el("div", {},
      el("div", { class: "ph-item-head" },
        el("span", { text: "Item Details" }),
        iconButton("✕", { title: "Close", class: "ph-item-close", onClick: closeSocket })),
      card);
    dressBox(frame, context.dress);
    frame.classList.add("ph-gear-socket");
    flyout?.shown?.classList.add("ph-find-covered");
    seat(sheet, frame);
    /* Its price arrives later and makes it taller, so it is brought up again. */
    if (bringUp) { card.dataset.bring = "1"; reveal(frame); }
    bringUp = false;
    placeFlyout();
  }

  /* Places the search again whenever what it is measured against may move. */
  function followLayout(node) {
    let queued = false;
    const later = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; placeFlyout(); });
    };
    const changes = new MutationObserver(later);
    /* Its own style is what gets written, so style changes aren't watched. */
    changes.observe(node, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
    const events = [[window, "resize"], [document, "scroll"], [document, "click"], [document, "pointerup"]];
    for (const [target, type] of events) target.addEventListener(type, later, true);
    later();
    return () => {
      changes.disconnect();
      for (const [target, type] of events) target.removeEventListener(type, later, true);
    };
  }

  /* The arrow at the search's top widens it until each modifier takes one
     line, and the mark it turns into brings the normal width back. Kept like
     the pin. */
  const WIDE_KEY = "ph.findWide";
  const wide = () => localStorage.getItem(WIDE_KEY) === "1";
  function widthButton() {
    const button = PH.ui.iconButton("", {
      title: "Fit each modifier on one line\nPress again for the normal width",
      class: "ph-flyout-close ph-flyout-width",
      onClick: () => {
        localStorage.setItem(WIDE_KEY, wide() ? "" : "1");
        button.closest(".ph-flyout").classList.toggle("ph-wide", wide());
        show();
      },
    });
    const show = () => {
      button.replaceChildren(PH.ui.icon(wide() ? "narrow" : "widen"));
      button.setAttribute("aria-pressed", String(wide()));
    };
    show();
    return button;
  }

  /* Pinned, the search opens in full rather than folded away. */
  const PIN_KEY = "ph.findPinned";
  const pinned = () => localStorage.getItem(PIN_KEY) === "1";
  function pinButton() {
    const button = PH.ui.iconButton(PH.ui.icon("pin"), {
      title: "Always open the trade search",
      class: "ph-flyout-close ph-flyout-pin",
      onClick: () => {
        localStorage.setItem(PIN_KEY, pinned() ? "" : "1");
        button.setAttribute("aria-pressed", String(pinned()));
      },
    });
    button.setAttribute("aria-pressed", String(pinned()));
    return button;
  }

  /* What an equipped item's search has cost, read off its results page. Kept in
     localStorage so it's written before the page leaves for the search. */
  const PRICES_KEY = "ph.gearPrices";
  const priceRecords = () => {
    try { return JSON.parse(localStorage.getItem(PRICES_KEY)) ?? {}; } catch { return {}; }
  };
  const savePrices = (records) =>
    localStorage.setItem(PRICES_KEY, JSON.stringify(Object.fromEntries(Object.entries(records).slice(-40))));
  const priceKey = (id) => {
    let hash = 5381;
    for (const c of id) hash = (hash * 33 + c.charCodeAt(0)) >>> 0;
    return hash.toString(36);
  };
  /* A repeat of the last price only moves its time on. */
  const nextHistory = (history, entry) => {
    const last = history.at(-1);
    const same = last && last.amount === entry.amount && last.currency === entry.currency;
    return [...(same ? history.slice(0, -1) : history), entry].slice(-20);
  };

  /* A pasted item, or one filed from a build, has no listing to price it: its
     search does, as a worn item's does. One not yet saved is known by its text. */
  const listingPrice = (listing) => {
    if (!/^(paste|build):/.test(listing.sourceId ?? "")) return null;
    /* A staged item already saved prices its saved copy. */
    const id = listing.priceId ?? listing.id;
    return { key: `saved:${id === "staged" ? listing.itemText : id}`, listing: id };
  };

  /* Saving a staged item takes the price its search found along. */
  async function keepPrice(text, listing) {
    const records = priceRecords();
    const record = records[priceKey(`saved:${text}`)];
    if (!record) return;
    delete records[priceKey(`saved:${text}`)];
    records[priceKey(`saved:${listing}`)] = { ...record, listing };
    savePrices(records);
    if (record.history.length) await PH.store.updateSavedListingSnapshot(listing, { priceHistory: record.history.slice(-5) });
  }

  /* A history belongs to one set of filters: searching with others starts over. */
  async function trackSearch(id, url, listing) {
    const slug = PH.location.parseUrl(url)?.slug;
    if (!slug) return;
    const records = priceRecords();
    const key = priceKey(id);
    const old = records[key];
    delete records[key];
    const kept = old?.slug === slug;
    const restart = Boolean(kept ? old.restart : old);
    records[key] = { slug, history: kept ? old.history : [], ...(listing ? { listing } : {}), ...(restart ? { restart } : {}) };
    savePrices(records);
    if (!old || old.slug === slug || !(await PH.location.searchQueriesMatch(old.slug, slug))) return;
    const later = priceRecords();
    if (later[key]?.slug !== slug || later[key].history.length) return;
    later[key].history = old.history;
    if (!old.restart) delete later[key].restart;
    savePrices(later);
  }

  async function notePrice() {
    const page = PH.location.shown();
    const cheapest = page.slug && PH.prices.cheapestOnPage();
    if (!cheapest) return;
    let noted = false;
    for (const [key, record] of Object.entries(priceRecords())) {
      if (record.slug !== page.slug && !(await PH.location.searchQueriesMatch(record.slug, page.slug))) continue;
      const records = priceRecords();
      /* Searched again meanwhile, it is waiting for another search's results. */
      if (records[key]?.slug !== record.slug) continue;
      const entry = { ...cheapest, capturedAt: new Date().toISOString() };
      const { slug, history: before, listing, restart } = records[key];
      records[key] = { slug, history: nextHistory(before, entry), ...(listing ? { listing } : {}) };
      savePrices(records);
      noted = true;
      if (!listing || listing === "staged") continue;
      /* The first price of a new set of filters replaces what the old one found. */
      if (restart && !before.length) await PH.store.updateSavedListingSnapshot(listing, { priceHistory: [entry] });
      else await PH.store.pushSavedListingPrice(listing, entry);
      PH.panel.refresh();
    }
    if (noted) paintPrice();
  }

  /* The pill on the item's card. */
  function paintPrice() {
    const card = flyout?.equipped && flyout.shown;
    if (!card) return;
    card.querySelector(".ph-find-price")?.remove();
    const history = priceRecords()[priceKey(flyout.id)]?.history;
    if (!history?.length) return;
    const { badge } = PH.bookmarks.priceTrendUI(history, {
      badgeClass: "ph-trade-price",
      formatLatest: PH.ui.formatPrice,
      formatAmount: PH.ui.formatPrice,
      historyTitle: "Price history",
      version: "2",
    });
    /* In the card's top corner, with room kept beside the name. */
    card.classList.add("ph-priced");
    (card.querySelector(".ph-card-head") ?? card).append(PH.ui.el("div", { class: "ph-find-price" }, badge));
  }

  globalThis.document?.addEventListener?.("ph-link-opened", ({ detail }) => {
    const go = flyout?.node.querySelector(".ph-find-go");
    if (!go || detail !== go.href) return;
    /* A search that asks nothing about the item does not price it. */
    if (!go.dataset.bare) {
      if (flyout.equipped) trackSearch(flyout.id, detail);
      else if (flyout.price) trackSearch(flyout.price.key, detail, flyout.price.listing);
    }
    /* The search may be the one on screen, whose cheapest row won't change. */
    PH.location.searchQueriesMatch(PH.location.parseUrl(detail)?.slug, PH.location.shown().slug).then((same) => same && notePrice());
    setOpened({ ...opened(), searched: flyout.id });
    flyout.fold(true);
  });

  /* The lines of a card's first block are the item's own numbers. */
  function cardProperties(card) {
    const lines = card?.lines ?? [];
    const found = lines.filter(Boolean)
      .map((line) => line.filter((run) => !run[2]).map((run) => run[0]).join("").trim())
      .filter((text) => /^[^:]+: /.test(text) && !/^(Sockets|Note|Grants Skill):/.test(text));
    /* Item level above the requirements, as a trade result shows them. */
    const rank = (text) => (text.startsWith("Item Level:") ? 0 : text.startsWith("Requires") ? 1 : 2);
    return found.sort((a, b) => rank(a) - rank(b)).map((text) => ({ id: null, text, value: null }));
  }

  /* The class as an item names it; the clipboard gives the plural. */
  function itemClassName(text) {
    const plural = text.match(/^Item Class: (.+)$/m)?.[1].trim() ?? "";
    const odd = { Foci: "Focus", Staves: "Staff", Quarterstaves: "Quarterstaff" };
    return odd[plural] ?? (/^(Gloves|Boots|Focus)$/.test(plural) ? plural : plural.replace(/s$/, ""));
  }

  /* A saved listing for an item copied in the game, or null when the text
     isn't a piece of gear. */
  function pastedListing(copied) {
    const text = String(copied ?? "").replace(/\r\n?/g, "\n").trim();
    if (!/^(Item Class: .*\n)?Rarity: (Normal|Magic|Rare|Unique)\n/.test(text)) return null;
    const { item, card } = parseClipboard(text);
    if (!item.name || !text.includes("\n--------\n")) return null;
    const cls = itemClassName(text);
    return {
      location: { version: "2" },
      sourceId: `paste:${item.name}:${text.length}`,
      title: [...new Set([item.name, item.base])].join(" "),
      name: item.name,
      type: item.base,
      icon: null,
      rarity: item.rarity.toLowerCase(),
      corrupted: /^(Twice )?Corrupted$/m.test(text),
      unidentified: /^Unidentified$/m.test(text),
      price: null,
      priceHistory: [],
      mods: item.mods.map((mod) => ({
        id: null,
        text: mod.text,
        kind: mod.origin === "crafted" ? "crafted" : mod.type,
        ...(mod.origin ? { origin: mod.origin } : {}),
        value: figureOf(mod),
        ...(mod.affix ? { affix: mod.affix } : {}),
        ...(mod.range ? { range: mod.range } : {}),
      })),
      properties: [...(cls ? [{ id: null, text: cls, value: null }] : []), ...cardProperties(card)],
      additionalStats: [],
      itemText: text,
    };
  }

  /* Shows a saved item's search the next time its row is drawn. */
  function openSaved(id) {
    setOpened({ ...opened(), slot: null, listing: id, searched: null });
  }

  /* A modifier's figure, the middle of it for a range of damage. */
  function figureOf(mod) {
    const pair = mod.text.match(/(-?\d+(?:\.\d+)?) to (-?\d+(?:\.\d+)?)/);
    if (pair) return (Number(pair[1]) + Number(pair[2])) / 2;
    const found = mod.text.match(/-?\d+(?:\.\d+)?/);
    return found ? Number(found[0]) : null;
  }

  /* The one range a line states, when it belongs to the line's first figure:
     "14(10-15)% for 4 seconds", not "every 10 seconds gain (5-10)%". */
  function loneSpan(marked) {
    const found = [...String(marked).matchAll(RANGE)];
    if (found.length !== 1) return null;
    const before = marked.slice(0, found[0].index);
    const figures = before.match(/\d+(?:\.\d+)?/g) ?? [];
    if (figures.length > 1 || (figures.length === 1 && !/\d$/.test(before))) return null;
    return [Number(found[0][1]), Number(found[0][2])];
  }

  /* A build code can give a figure as its range and the roll's place in it. */
  function atRoll(text, roll = 0.5, keep = false) {
    return String(text).replace(RANGE, (all, a, b, offset, whole) => {
      /* A range written after its own value only says what it could have been. */
      if (/\d/.test(whole[offset - 1] ?? "")) return keep ? all : "";
      const places = Math.max(...[a, b].map((n) => n.split(".")[1]?.length ?? 0));
      const value = (Number(a) + (Number(b) - Number(a)) * roll).toFixed(places);
      return keep ? `${value}${all}` : value;
    }).replace(SIGNED, "-");
  }

  /* A build code's item laid out as the game copies one, which is what a saved
     item's text is read as. */
  /* `ranges` keeps each roll's range after its figure and the item's figures,
     for reading on screen. `affixes` lays out Solved Exile's copy too, which names no prefix or suffix. */
  function clipboardText(gear, { ranges = false, affixes = false } = {}) {
    const divided = /^--------\r?$/m.test(gear.text);
    if (/^Item Class:/.test(gear.text) || (divided && !(affixes && /^Implicits:/m.test(gear.text)))) return gear.text;
    const own = ownLines(gear.text);
    let lines = gear.text.split("\n").filter((l) => !/^--------\r?$/.test(l) && !own.includes(l.trim()));
    lines[0] = lines[0].replace(/^(Rarity:\s*)(\w)(\w*)/i, (all, label, first, rest) => label + first.toUpperCase() + rest.toLowerCase());
    const rare = /Rare|Unique/.test(lines[0]);
    const at = lines.findIndex((l) => /^Implicits:/i.test(l));
    if (at >= 0) lines = affixed(gear, lines, at + 1);
    let implicits = at < 0 ? 0 : Number(lines[at].match(/\d+/)?.[0] ?? 0);
    const state = [];
    const runes = [];
    const mods = [];
    for (const raw of at < 0 ? [] : lines.slice(at + 1)) {
      const tags = raw.match(/^(\{(?:[^{}]|\{[^{}]*\})*\})*/)[0];
      const text = atRoll(raw.slice(tags.length).trim(), Number(tags.match(/\{range:([\d.]+)\}/)?.[1] ?? 0.5), ranges);
      const implicit = implicits-- > 0;
      if (!text) continue;
      if (/^((Twice )?Corrupted|Mirrored|Sanctified|Unidentified)$/.test(text)) { state.push(text); continue; }
      /* A rune's line is marked as an enchant too. */
      if (/\{rune\}/.test(tags)) { runes.push(`${text} (rune)`); continue; }
      const origin = tags.match(/\{(fractured|desecrated|crafted)\}/)?.[1];
      const affix = tags.match(/\{(prefix|suffix)\}/)?.[1];
      const title = (word) => word[0].toUpperCase() + word.slice(1);
      if (/\{enchant\}/.test(tags)) mods.push({ head: "{ Enhancement }", text });
      else if (affix) {
        mods.push({ affix, key: tags.replace(/\{range:[^}]*\}/g, ""), text: origin ? `${text} (${origin})` : text,
          head: `{ ${origin ? `${title(origin)} ` : ""}${title(affix)} Modifier }` });
      } else {
        const mark = origin ?? (implicit ? "implicit" : "");
        mods.push({ head: implicit ? "{ Implicit Modifier }" : "", text: mark ? `${text} (${mark})` : text });
      }
    }
    /* A hybrid modifier is two lines of one affix, which the importer takes
       only under one heading. The affixes listed at the top say how many
       there are; lines with the most tags in common are joined first. */
    for (const affix of ["prefix", "suffix"]) {
      const label = new RegExp(`^${affix}: (?!None)`, "i");
      let extra = mods.filter((m) => m.affix === affix).length - lines.filter((l) => label.test(l)).length;
      if (!lines.some((l) => label.test(l))) continue;
      const alike = mods.filter((m) => m.affix === affix)
        .sort((a, b) => b.key.split(",").length - a.key.split(",").length);
      for (const first of alike) {
        if (extra <= 0) break;
        if (!mods.includes(first)) continue;
        const second = mods.find((m) => m !== first && m.affix === affix && m.key === first.key);
        if (!second) continue;
        first.text += `\n${second.text}`;
        mods.splice(mods.indexOf(second), 1);
        extra -= 1;
      }
    }
    /* Untyped modifiers stay under one heading. */
    const typed = mods.some((m) => m.head);
    const found = (label) => lines.find((l) => l.startsWith(label));
    const kind = (gear.cls ?? "").replace(/\b\w/g, (c) => c.toUpperCase());
    /* A charm's untyped line is its base's own effect, which Craft of Exile's
       importer takes for a modifier and rejects. */
    const written = (affixes && !ranges && /charm/i.test(kind) ? mods.filter((m) => m.head) : mods)
      .map((m) => (m.head ? `${m.head}\n${m.text}` : typed ? `{ Modifiers }\n${m.text}` : m.text));
    const quality = Number(found("Quality:")?.match(/\d+/)?.[0]);
    /* What catalyst quality raises has no PoEDB range or tier, so a reading copy says it has it. */
    const polished = ranges ? [...new Set([cardLines(gear.card).find((l) => /^Quality \(/.test(l.plain))?.plain,
      ...lines.filter((l) => POLISH.test(l))].filter(Boolean))] : [];
    return [
      [kind ? `Item Class: ${kind}` : null, lines[0], lines[1], rare ? lines[2] : null],
      ranges ? [...codeLines(gear.text, gear.damage).filter((l) => !l.startsWith("Item Level:")), ...polished] : [quality ? `Quality: +${quality}%` : null, ...own],
      [found("Sockets:"), ...lines.filter((l) => /^Rune:/.test(l))],
      [found("Item Level:")],
      runes,
      [typed ? null : "{ Modifiers }", ...written],
      state,
    ].map((block) => block.filter(Boolean)).filter((block) => block.length)
      .map((block) => block.join("\n")).join("\n--------\n");
  }

  /* A piece's modifiers as a saved item lists them. A rare or magic affix takes
     its code and range from `known`, a unique's and an implicit's line the range
     its own text gives. */
  function listedMods(gear, parsed, unique, known) {
    const left = [...known];
    const ranges = rangesOf(gear.card);
    return parsed.mods.map((mod) => {
      const text = atRoll(mod.text, mod.roll);
      const listed = { id: null, text, kind: mod.type, ...(mod.origin ? { origin: mod.origin } : {}), value: figureOf({ text }) };
      if (listed.value === null) return listed;
      if (!unique && mod.type === "explicit") {
        /* Catalyst quality shows on a card and not in the copy, so the one line
           of the same wording stands for it. */
        let at = left.findIndex((entry) => entry.line === said(text));
        if (at < 0) {
          const word = (line) => line.replace(/\d+(\.\d+)?/g, "#");
          const alike = left.flatMap((entry, n) => (word(entry.line) === word(said(text)) ? [n] : []));
          if (alike.length === 1) [at] = alike;
        }
        const [entry] = at < 0 ? [] : left.splice(at, 1);
        if (entry?.affix) listed.affix = entry.affix;
        if (entry?.range) listed.range = entry.range;
      } else if (unique || mod.type === "implicit") {
        /* A build code's card has no ranges of its own: its line states it. */
        const single = (said(text).match(/\d+(?:\.\d+)?/g) ?? []).length === 1;
        const span = single ? ranges(text) || (fromCode(gear) ? spanOf([[mod.text, "", true]]) : null)
          : fromCode(gear) ? loneSpan(mod.text) : null;
        if (span && span[0] !== span[1]) listed.range = { min: Math.min(...span), max: Math.max(...span) };
      }
      return listed;
    });
  }

  /* A worn piece as a saved item would record it. */
  function wornListing(gear, key, known = []) {
    /* Gear read from Solved Exile is already laid out as the game copies it. */
    const copied = /^Item Class:/.test(gear.text);
    const parsed = copied ? parseClipboard(gear.text).item : parseItem(gear.text);
    const item = gear.item ?? { ...parsed, base: (copied ? null : gear.base) ?? parsed.base };
    const properties = cardProperties(gear.card);
    const rarity = parsed.rarity.toLowerCase();
    const itemText = clipboardText(gear);
    /* Craft of Exile needs prefixes and suffixes named; Solved Exile reads its own copy best. */
    const craftText = clipboardText(gear, { affixes: true });
    const damage = knownDamage(gear);
    const listing = {
      location: { version: "2" },
      sourceId: `build:${key}:${pieceId(gear)}:${parsed.name}`,
      title: gear.name,
      name: item.name,
      type: item.base,
      icon: gear.art ?? null,
      rarity,
      corrupted: /^(Twice )?Corrupted$/m.test(gear.text),
      price: null,
      priceHistory: [],
      mods: listedMods(gear, parsed, rarity === "unique", known),
      properties,
      additionalStats: [],
      itemText,
      ...(craftText === itemText ? {} : { craftText }),
      /* Solved Exile's copy has no headings, so what a card reads is kept too. */
      ...(!fromCode(gear) && !/^Item Class:/.test(itemText) ? { cardText: clipboardText(gear, { ranges: true, affixes: true }) } : {}),
      /* A build code's own text says everything Solved Exile reads. */
      ...(fromCode(gear) ? { stashText: gear.text, ...(damage.length ? { damage } : {}) } : {}),
    };
    return listing;
  }

  const POLISH = /^(Catalyst(Quality)?:|Quality \()/;

  /* The text a saved item's card and search read: laid out as the game copies
     one, with each roll's range and the item's figures. */
  function cardText(listing) {
    if (listing.cardText) return listing.cardText;
    const { itemText = "", craftText, stashText } = listing;
    if (stashText) return clipboardText({ text: stashText, cls: itemClassName(itemText).toLowerCase(), damage: listing.damage }, { ranges: true });
    if (!craftText || /^Item Class:/.test(itemText)) return itemText;
    /* Filed without it: Solved Exile's copy states the figures, the one laid
       out for Craft of Exile the headings. */
    const figures = [...figureLines(itemText).filter((l) => !/^(Quality|Item Level):/.test(l)),
      ...itemText.split(/\r?\n/).filter((l) => POLISH.test(l))];
    return figures.length ? craftText.replace("\n--------\n", () => `\n--------\n${figures.join("\n")}\n--------\n`) : craftText;
  }

  /* The search for one item, open for as long as its sheet is on screen. */
  function showFlyout(gear, key, context, sheet, { folded = true } = {}) {
    const { el, iconButton } = PH.ui;
    const id = `${key}|${pieceId(gear)}|${gear.text}`;
    if (flyout?.id === id) {
      flyout.sheet = sheet;
      dressBox(flyout.box, context.dress);
      wearBuild(flyout.node, context.dress);
      wearBuild(flyout.tab, context.dress);
      return placeItem(sheet);
    }
    closeFlyout();
    const dismiss = () => {
      setOpened({ ...opened(), slot: null, listing: null, searched: null });
      closeFlyout();
      PH.panel.refresh();
    };
    /* A saved item is its own card already, so only a build's gets one. */
    const shown = folded && gear.card ? detailView(gear) : null;
    shown?.classList.add("ph-find-shown");
    /* An item from the build's sheet has its card in the panel, and the card
       carries the search's button. Otherwise a folded search is a small tab on
       the panel's edge. */
    const carried = folded && Boolean(shown);
    const box = shown ? el("div", {},
      el("div", { class: "ph-item-head" },
        el("span", { text: "Item Details" }),
        iconButton("✕", { title: "Close", class: "ph-item-close", onClick: dismiss })),
      shown) : null;
    dressBox(box, context.dress);
    const fold = (away) => {
      node.hidden = away;
      tab.hidden = !carried && !away;
      tab.setAttribute("aria-expanded", String(!away));
      /* A saved item's button on its card lights with it. */
      if (!folded) (flyout?.sheet ?? sheet).querySelector(".ph-find-second")?.setAttribute("aria-expanded", String(!away));
    };
    /* Opens the search, or folds it away with what was picked in it. */
    const toggle = () => {
      const away = !node.hidden;
      if (!away) setOpened({ ...opened(), searched: null, sheathed: null });
      fold(away);
    };
    const tab = iconButton(PH.ui.icon("impact"), {
      title: `Trade search for ${gear.name}`,
      class: carried ? "ph-find-open" : "ph-find-tab",
      onClick: toggle,
    });
    const node = el("div", { class: "ph-flyout", role: "dialog", "aria-label": `Trade search for ${gear.name}` },
      el("div", { class: "ph-flyout-head" },
        el("span", { class: `ph-slot-title ph-rarity-${(gear.item ?? parseItem(gear.text)).rarity.toLowerCase()}`, text: gear.name }),
        widthButton(),
        pinButton(),
        iconButton("›", { title: "Collapse", class: "ph-flyout-close ph-flyout-fold", onClick: () => fold(true) }),
        iconButton("✕", { title: "Close", class: "ph-flyout-close", onClick: dismiss })),
      filterForm({ ...gear, picks: gear.picks ?? picksFor(gear.saved ? `saved|${gear.text}` : id) }, context));
    node.classList.toggle("ph-wide", wide());
    if (carried) {
      shown.classList.add("ph-keepable");
      (shown.querySelector(".ph-card-head") ?? shown).append(tab);
    }
    const anvil = shown && PH.craft.button(wornListing(gear, key), "ph-find-craft");
    if (anvil) {
      shown.classList.add("ph-keepable");
      (shown.querySelector(".ph-card-head") ?? shown).append(anvil);
    }
    const watcher = new MutationObserver(() => {
      /* The panel redraws by replacing the sheet; give the new one a turn. */
      setTimeout(() => flyout && !flyout.sheet.isConnected && closeFlyout(), 300);
    });
    watcher.observe(document.getElementById("ph-panel"), { childList: true, subtree: true });
    /* Once its trade page has been opened, a search stays out of the way. */
    const searched = opened().searched === id;
    const away = searched || opened().sheathed === id || (folded && !pinned());
    fold(away);
    if (searched || (away && opened().sheathed !== id)) {
      /* Shows where the search went. Dropped afterwards, so that collapsing
         again doesn't replay it. */
      tab.classList.add("ph-find-flash");
      tab.addEventListener("animationend", () => tab.classList.remove("ph-find-flash"), { once: true });
    }
    wearBuild(node, context.dress);
    wearBuild(tab, context.dress);
    document.body.append(node);
    if (!carried) document.body.append(tab);
    flyout = { node, tab, fold, toggle, equipped: folded, id, sheet, watcher, shown, box, slot: gear.slot, unfollow: followLayout(node) };
    paintPrice();
    placeItem(sheet);
  }

  /* A press on the trade site, scrolling it or typing into it sheathes the
     search into its button, pinned or not: the pin has it open with an item,
     not stay over the site. One counting down to run is left, as folding it
     would cancel that. */
  const ours = (node) => {
    for (; node && node !== document.body && node !== document.documentElement; node = node.parentElement) {
      if (node.id?.startsWith("ph-") || [...(node.classList ?? [])].some((c) => c.startsWith("ph-"))) return true;
    }
    return false;
  };
  const SCROLL_KEYS = /^(Page(Up|Down)|Arrow(Up|Down)|Home|End| )$/;
  const held = (e) => e.ctrlKey || e.metaKey || e.altKey;
  let within = false; // the last press was on something of ours, which keys then scroll
  function sheathe(e) {
    if (e.type === "pointerdown") within = ours(e.target);
    if (!e.isTrusted || !flyout || flyout.node.hidden) return;
    if (e.type === "keydown" && !e.target.matches?.("input, textarea, [contenteditable]")
      && (held(e) || within || !SCROLL_KEYS.test(e.key))) return;
    if (e.type === "wheel" && (held(e) || !e.deltaY)) return; // zooming, or sideways
    if (ours(e.target) || flyout.node.querySelector(".ph-link-wait")) return;
    setOpened({ ...opened(), sheathed: flyout.id });
    flyout.fold(true);
  }
  globalThis.document?.addEventListener("pointerdown", sheathe, true);
  globalThis.document?.addEventListener("keydown", sheathe, true);
  globalThis.document?.addEventListener("wheel", sheathe, { capture: true, passive: true });

  /* A saved item's search opens from its row, and closes on a second press. One
     folded away after searching is brought back instead. */
  const savedOpen = (listing) => opened().listing === listing.id;
  function toggleSaved(listing) {
    const up = savedOpen(listing) && flyout && !flyout.equipped;
    if (up && flyout.node.hidden) return flyout.toggle();
    setOpened({ ...opened(), slot: null, listing: up ? null : listing.id, searched: null });
    PH.panel.refresh();
  }
  function showSaved(listing, key, context, row) {
    if (!savedOpen(listing)) return;
    const { item, cls, card } = parseClipboard(cardText(listing));
    /* An item filed from a build states no tiers of the game's. */
    const stated = !listing.sourceId?.startsWith("build:");
    /* What it has instead are the codes it was filed with. */
    const filed = new Map((listing.mods ?? []).filter((mod) => mod.affix?.code).map((mod) => [said(mod.text), `T${mod.affix.code.slice(1)}`]));
    showFlyout({ item, cls, card, saved: true, stated, filed, picks: listing.picks, slot: cls, name: item.name, text: listing.itemText },
      key, context, row, { folded: false });
    /* Set on each showing: two items with the same text share the search box. */
    if (flyout) flyout.price = listingPrice(listing);
  }

  /* Gear is kept until it is read again. Once it is old, or was read before
     reads kept each modifier's group, the button that reads it turns gold with
     a bubble, in the manner of a waiting update. */
  function freshness(button, key) {
    const { el } = PH.ui;
    const wrap = el("span", { class: "ph-stale" }, button);
    PH.browserAPI.storage.local.get([GEAR_KEY, READ_AT_KEY, "solvedImports"]).then((stored) => {
      /* Nothing to flag without gear, or while it is being read. An imported
         build is a snapshot, so its gear never grows old. */
      if (!stored[GEAR_KEY]?.[key] || status.get(key)?.busy) return;
      /* A build code's gear is not read, so it cannot be short of a read. */
      const short = stored[GEAR_KEY][key].some((g) => g.card && !g.card.mods && !g.gem && !fromCode(g));
      if (!short && Object.values(stored.solvedImports ?? {}).some((b) => PH.builds.key(b) === key)) return;
      /* Gear stored with no read time is aged from when it is first seen. */
      let at = stored[READ_AT_KEY]?.[key];
      if (at === undefined) {
        at = Date.now();
        PH.browserAPI.storage.local.set({ [READ_AT_KEY]: { ...stored[READ_AT_KEY], [key]: at } });
      }
      const flag = () => {
        if (!wrap.isConnected) return;
        button.classList.add("ph-stale-on");
        /* Over the nameplate's portrait and name. */
        const plate = wrap.closest(".ph-plate")?.querySelector(".ph-plate-top");
        const note = plate && !plate.querySelector(".ph-flash") && PH.ui.flash("Gear Stale", `stale|${key}|${at}`);
        if (note) plate.append(note);
      };
      /* The caller attaches the button after this returns. */
      setTimeout(flag, short ? 0 : Math.max(0, at + STALE_MS - Date.now()));
    });
    return wrap;
  }

  /* The equipped items of one build, under its card. */
  /* Each build's equipment as last read, so a redraw shows it at once rather
     than leaving a gap until storage answers. */
  const lastWorn = new Map();

  function section(build, key, context) {
    const { el, button } = PH.ui;
    const box = el("div", { class: "ph-find" });
    const state = status.get(key);

    const draw = (items) => {
      /* Reading takes over the screen for a while, so it waits to be asked. */
      if (!items) {
        /* While a read is under way, or has failed, the title bar says so. */
        if (state) return box.remove();
        return box.replaceChildren(
          el("div", { class: "ph-build-hint", text: "Gear hasn't been read yet." }),
          el("div", { class: "ph-toolbar-row" }, button("Read from Solved Exile", { onClick: () => read(build, key) })));
      }

      const chosen = opened().slot;
      const own = items.filter((g) => !g.slot.startsWith("Squire "));
      const squire = items.filter((g) => g.slot.startsWith("Squire "))
        .map((g) => ({ ...g, place: g.slot.slice("Squire ".length) }));

      /* A slot on the sheet: its picture, or the slot's name when empty. */
      const cell = (gear, place, area) => {
        if (!gear) return el("div", { class: "ph-slot ph-slot-empty", style: area && `grid-area:${area}`, title: place });
        const rarity = parseItem(gear.text).rarity.toLowerCase();
        const picture = gear.art ? el("img", { src: gear.art, alt: "" }) : null;
        const summary = () => (!gear.card ? `${place}: ${gear.name}` : gear.gem ? cardView(gear.card) : detailView(gear));
        let node = null;
        const id = pieceId(gear);
        const gemUp = () => socketOpen?.key === key && socketOpen.slot === id;
        /* Done is the reader's own mark: bought, had already, or not wanted. It
           goes with the item, so a different one in the slot starts unmarked. */
        const mark = `${key}|${id}|${gear.name}`;
        /* The item's saved searches, which its corner opens until it is done. */
        const saved = (context.bookmarked?.get(id) ?? []).filter((one) => one.name === gear.name);
        /* With saved searches it is one and the same as those being done. */
        const finished = () => (saved.length ? saved.some((one) => one.done) : ticked(DONE_KEY).has(mark) || ticked().has(mark));
        const stateOf = () => (finished() ? "done" : saved.length ? "saved" : "none");
        const [only] = saved;
        const link = saved.length === 1
          ? PH.location.buildUrl(only.location, PH.location.resolveLeague(only.location, context)) : null;
        const tick = el("span", { class: "ph-slot-tick", tabindex: "0" });
        const paint = () => {
          const state = stateOf();
          tick.dataset.state = state;
          const does = state === "done" ? "Done. Press to undo"
            : state === "none" ? "Mark as done"
            : saved.length > 1 ? `Show its ${saved.length} saved searches` : `Run its saved search: ${only.title}`;
          tick.title = state === "saved" ? `${does}. Right-click the item when it is done` : does;
          tick.setAttribute("role", state === "saved" ? "button" : "checkbox");
          tick.setAttribute("aria-label", `${gear.name}: ${does}`);
          if (state === "saved") tick.removeAttribute("aria-checked");
          else tick.setAttribute("aria-checked", String(state === "done"));
        };
        paint();
        const flip = async (e) => {
          e.preventDefault();
          e.stopPropagation();
          const on = !finished();
          for (const list of [TICKED_KEY, DONE_KEY]) {
            const marks = ticked(list);
            if (on && !saved.length && list === DONE_KEY) marks.add(mark);
            else marks.delete(mark);
            localStorage.setItem(list, JSON.stringify([...marks]));
          }
          const changed = saved.filter((one) => one.done !== on);
          changed.forEach((one) => { one.done = on; });
          paint();
          for (const one of changed) await PH.store.saveTrade(one.folderId, { id: one.id, completedAt: on ? new Date().toUTCString() : null });
          if (changed.length) PH.panel.refresh();
        };
        /* The corner runs the one saved search, or shows several in their folder. */
        const press = (e) => {
          if (stateOf() !== "saved") return flip(e);
          e.preventDefault();
          e.stopPropagation();
          unhover();
          if (!link) return PH.builds.showSearches(saved);
          /* It is this build's item, so this build stays the open one. */
          PH.builds.stayAt(PH.location.parseUrl(link)?.slug);
          PH.rateLimitOverlay.openLink(link, e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey, ".ph-slot-linked", node);
        };
        tick.addEventListener("click", press);
        tick.addEventListener("auxclick", (e) => { if (e.button === 1 && stateOf() === "saved") press(e); });
        tick.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") press(e); });
        tick.addEventListener("mouseenter", unhover);
        tick.addEventListener("mouseleave", (e) => showHover(summary(), node, e));
        const sockets = (gear.sockets ?? []).map((socket, at) => {
          const dot = el("span", { class: `ph-socket ${socket.name ? "" : "ph-socket-empty"}`.trim() },
            socket.art ? el("img", { src: socket.art, alt: "" }) : null);
          dot.querySelector("img")?.addEventListener("error", (e) => e.target.remove());
          if (socket.name) dot.dataset.family = familyOf(socket);
          dot.addEventListener("mouseenter", (e) => showHover(
            socket.card ? socketView(socket.card) : socket.name ?? "Empty socket", node, e));
          dot.addEventListener("mouseleave", (e) => showHover(summary(), node, e));
          /* A press on a filled socket is about the socketable, not the slot. */
          if (socket.name) {
            dot.addEventListener("click", (e) => {
              e.stopPropagation();
              unhover();
              const mine = { key, slot: id, at };
              const again = socketOpen?.key === key && socketOpen.slot === id && socketOpen.at === at;
              if (again) return closeSocket();
              socketOpen = mine;
              bringUp = true;
              showSocket(box, socket, context);
            });
          }
          return dot;
        });
        node = el("button", {
          type: "button",
          class: `ph-slot ph-slot-${rarity} ${id === chosen ? "ph-find-chosen" : ""} ${gear.gem && gemUp() ? "ph-gem-chosen" : ""}`.trim(),
          style: area && `grid-area:${area}`,
          "aria-label": `${place}: ${gear.name}`,
          onclick: () => {
            unhover();
            /* A gem has a card of its own rather than a search by modifiers. */
            if (gear.gem) {
              if (gemUp()) return reveal(document.querySelector(".ph-gear-socket"));
              closeSocket();
              bringUp = true;
              socketOpen = { key, slot: id, at: null };
              node.classList.add("ph-gem-chosen");
              return showSocket(box, gear, context);
            }
            /* From a socketable's card, the open item's slot leads back to the item. */
            const back = Boolean(socketOpen) && id === chosen;
            closeSocket();
            if (back) return reveal(flyout?.box);
            /* Pressing the open item again keeps it, opens or closes its search,
               and brings it back into view. */
            if (id === chosen && flyout?.equipped) {
              flyout.toggle();
              return flyout.box && reveal(flyout.box);
            }
            bringUp = true;
            setOpened({ ...opened(), key, set, slot: id, listing: null, searched: null });
            PH.panel.refresh();
          },
        }, picture ?? el("span", { text: gear.name }), sockets.length ? el("span", { class: "ph-sockets" }, ...sockets) : null, tick);
        picture?.addEventListener("error", () => picture.replaceWith(el("span", { text: gear.name })));
        /* A search waiting for the rate limit counts down over the box, and finds
           it again after a redraw by its address, as it does a link. */
        if (link) {
          node.classList.add("ph-slot-linked");
          node.href = new URL(link, window.location.href).href;
        }
        /* The whole box is the easier target; Shift keeps the browser's menu. */
        node.addEventListener("contextmenu", (e) => { if (!e.shiftKey) flip(e); });
        node.addEventListener("mouseenter", (e) => showHover(summary(), node, e));
        node.addEventListener("mouseleave", unhover);
        return node;
      };
      /* `set` picks which weapon set fills the two hands. */
      const doll = (worn, set, places) => el("div", { class: "ph-doll" }, ...places.map((place) => {
        const hand = place.startsWith("Weapon");
        const gear = worn.find((g) => (hand
          ? setOf(g) === set && (g.place ?? g.slot).startsWith(place)
          : (g.place ?? g.slot) === place));
        return cell(gear, place, AREAS[place]);
      }));

      /* Every character has two weapon sets, filled or not. The one picked
         on another build does not carry over. */
      const sets = [...new Set([1, 2, ...own.map(setOf)])].sort();
      const set = opened().key === key && sets.includes(opened().set) ? opened().set : 1;
      const groups = GROUPS.map((kind) => [kind, own.filter((g) => g.slot.startsWith(kind))]).filter(([, worn]) => worn.length);

      box.replaceChildren(...[
        el("div", { class: "ph-sets" }, el("span", { class: "ph-build-hint", text: "Weapon set" }),
          ...sets.map((n) => button("I".repeat(n), {
            class: `ph-btn ph-set ${n === set ? "ph-btn-primary" : ""}`.trim(),
            onClick: () => { setOpened(opened().key === key ? { ...opened(), set: n } : { key, set: n }); PH.panel.refresh(); },
          }))),
        doll(own, set, Object.keys(AREAS)),
        ...groups.map(([kind, worn]) => el("div", { class: "ph-slot-group" },
          el("span", { class: "ph-build-hint", text: kind === "Lineage" ? kind : `${kind}s` }),
          el("div", { class: "ph-slot-row" }, ...worn.map((g) => cell(g, kind))))),
        squire.length ? el("div", { class: "ph-squire" }, el("span", { class: "ph-build-hint", text: "Squire" }),
          doll(squire, 1, ["Weapon 1", "Weapon 2", "Helmet", "Body Armour", "Gloves", "Boots"])) : null,
      ].filter(Boolean));
    };
    /* What opens over or beside the equipment waits until it is on the page. */
    const open = (items) => {
      const picked = items.find((g) => pieceId(g) === opened().slot);
      unhover();
      if (picked) showFlyout(picked, key, context, box);
      else if (!opened().listing) closeFlyout();
      /* A redraw keeps the socketable's card up. */
      const holder = socketOpen?.key === key && items.find((g) => pieceId(g) === socketOpen.slot);
      const socket = holder && (socketOpen.at === null ? holder : holder.sockets?.[socketOpen.at]);
      if (socket) queueMicrotask(() => showSocket(box, socket, context));
    };
    const known = lastWorn.get(key);
    if (known) draw(known);
    PH.browserAPI.storage.local.get(GEAR_KEY).then((stored) => {
      const items = stored[GEAR_KEY]?.[key];
      if (items) lastWorn.set(key, items);
      else lastWorn.delete(key);
      if (!items || JSON.stringify(items) !== JSON.stringify(known)) draw(items);
      if (items) open(items);
    });
    return box;
  }

  /* ---- the worn item a bookmarked search is for ----
     Kept on the bookmark as `piece`: { key, slot, set, name, art }, the key being
     its build's. Null is one unlinked by hand, which is left alone. */
  const searchId = (key, item) => `${key}|${pieceId(item)}|${item.text}`;
  const pieceOf = (key, item) => ({ key, slot: item.slot, set: item.set ?? null, name: item.name, art: item.art ?? null });

  /* Whether a search still asks for this item's kind: the unique by name, or
     its base or category. */
  function asksFor(query, item) {
    const said = (value) => (typeof value === "string" ? value : value?.option) ?? null;
    if (!query) return false;
    if (said(query.name)) return said(query.name) === item.name;
    const parsed = parseItem(item.text);
    if (/unique/i.test(parsed.rarity)) return false;
    if (said(query.type)) return said(query.type) === (item.base ?? parsed.base) || item.name.includes(said(query.type));
    const kind = said(query.filters?.type_filters?.filters?.category);
    return Boolean(kind) && kind === category(item);
  }

  /* Whether a search is that item's own with its numbers changed, or a few of
     its filters, rather than another of the same kind. */
  const statsOf = (query) => [...new Set((query?.stats ?? []).flatMap((group) => (group.filters ?? []).map((f) => f.id)))];
  async function grownFrom(record, query, item) {
    if (!asksFor(query, item)) return false;
    if (query.name) return true;
    const own = statsOf(record && await PH.location.readQuery(record.slug));
    const now = statsOf(query);
    /* Searched by its base alone, or with filters put on or taken off since. */
    if (!own.length || !now.length) return true;
    const shared = own.filter((id) => now.includes(id)).length;
    return shared > 0 && shared * 2 >= Math.min(own.length, now.length);
  }

  /* The worn item the search at `slug` came from: one whose own search it is, or
     the one last searched from in this tab, as it may have been changed on the
     site since. A bookmark on a `build` is for an item of that build only; one
     that has its `piece` keeps it while the search still asks for it. */
  async function wornFor(slug, { build = null, piece = null } = {}) {
    if (!slug) return null;
    const stored = (await PH.browserAPI.storage.local.get(GEAR_KEY))[GEAR_KEY] ?? {};
    const records = priceRecords();
    const only = build ? PH.builds.key(build) : null;
    const all = Object.entries(stored).filter(([key]) => !only || key === only)
      .flatMap(([key, items]) => (items ?? []).filter((item) => !item.gem && item.text)
        .map((item) => ({ key, item, id: searchId(key, item) })));
    const last = all.find((one) => one.id === opened().searched);
    const had = piece && all.find((one) => one.key === piece.key && isPiece(one.item, piece));
    const first = [had, last].filter(Boolean);
    for (const one of [...first, ...all]) {
      const record = records[priceKey(one.id)];
      if (record && await PH.location.searchQueriesMatch(record.slug, slug)) return pieceOf(one.key, one.item);
    }
    const query = first.length ? await PH.location.readQuery(slug) : null;
    if (had && asksFor(query, had.item)) return piece;
    if (last && await grownFrom(records[priceKey(last.id)], query, last.item)) return pieceOf(last.key, last.item);
    return null;
  }
  const isPiece = (item, piece) => pieceId(item) === pieceId(piece) && item.name === piece.name;

  /* The bookmarks for each worn item of a build, by the item's slot. Those in
     its folders from before bookmarks were linked are looked at once: the search
     is an item's own, or names a unique worn in one place. */
  const looked = new Map(); // bookmark id -> the search and gear it was last looked at with
  async function bookmarkedFor(build, { folders, trades }) {
    const key = PH.builds.key(build);
    const worn = ((await gear(build)) ?? []).filter((item) => !item.gem && item.text);
    const found = new Map();
    if (!worn.length) return found;
    const has = worn.map((item) => `${pieceId(item)}|${item.name}`).join();
    const records = priceRecords();
    for (const folder of folders) {
      const parent = folder.parentId ? folders.find((f) => f.id === folder.parentId) : null;
      if ((parent ?? folder).archivedAt) continue;
      for (const trade of trades[folder.id] ?? []) {
        const ours = PH.builds.isSame(trade.solvedBuild ?? (parent ?? folder).solvedBuild, build);
        const { piece } = trade;
        if (piece === null || (piece && piece.key !== key && !ours)) continue;
        let item = null;
        if (piece) {
          /* Worn in another slot now, or by the build its folder has been linked
             to since, it is still that item. */
          item = worn.find((one) => isPiece(one, piece)) ?? worn.find((one) => one.name === piece.name);
        } else {
          const now = `${trade.location?.slug}|${has}`;
          if (!ours || looked.get(trade.id) === now) continue;
          looked.set(trade.id, now);
          for (const one of worn) {
            const record = records[priceKey(searchId(key, one))];
            if (record && await PH.location.searchQueriesMatch(record.slug, trade.location.slug)) { item = one; break; }
          }
          if (!item) {
            const name = (await PH.location.readQuery(trade.location.slug))?.name;
            const named = worn.filter((one) => one.name === (name?.option ?? name));
            if (named.length === 1) [item] = named;
          }
        }
        if (!item) continue;
        if (piece?.key !== key || pieceId(piece) !== pieceId(item)) {
          const now = pieceOf(key, item);
          await PH.store.saveTrade(folder.id, { id: trade.id, piece: now });
          trade.piece = now;
          /* Its slot's sub-folder moves along with it, and one just matched to
             its item joins the others for the slot. */
          const { key: own, ...place } = now;
          if (piece && parent && folder.piece && PH.subfolders.slotKey(folder.piece) === PH.subfolders.slotKey(piece)) {
            folder.piece = place;
            await PH.store.saveFolder({ id: folder.id, piece: place });
          } else if (!piece) await PH.subfolders.gather(folder, trade);
        }
        const slot = pieceId(item);
        found.set(slot, [...(found.get(slot) ?? []), { id: trade.id, folderId: folder.id, title: trade.title, name: item.name, location: trade.location, done: Boolean(trade.completedAt) }]);
      }
    }
    return found;
  }

  /* A build taken out of the panel leaves nothing here to meet it if it is
     imported again: its items' marks, and their searches as set and priced. */
  async function forgetBuild(build) {
    const key = PH.builds.key(build);
    for (const list of [TICKED_KEY, DONE_KEY]) {
      localStorage.setItem(list, JSON.stringify([...ticked(list)].filter((mark) => !mark.startsWith(`${key}|`))));
    }
    const own = new Set(((await gear(build)) ?? []).map((item) => priceKey(searchId(key, item))));
    const rest = (all) => Object.fromEntries(Object.entries(all).filter(([id]) => !own.has(id)));
    localStorage.setItem(PICKS_KEY, JSON.stringify(rest(allPicks())));
    savePrices(rest(priceRecords()));
  }

  const gear = async (build) =>
    (await PH.browserAPI.storage.local.get(GEAR_KEY))[GEAR_KEY]?.[PH.builds.key(build)] ?? null;
  const reading = (build) => Boolean(status.get(PH.builds.key(build))?.busy);
  /* Whether the search beside the panel is on screen, and whether one has been
     run from the item with this text. */
  const showing = () => Boolean(flyout && !flyout.node.hidden);
  const searchedFor = (text) => Boolean(opened().searched?.endsWith(`|${text}`));

  return { raisedDamage, raisedDefence, rowKey, clashes, forgetBuild, wornFor, bookmarkedFor, pieceOf, keepPrice, keepPicks, showing, searchedFor, notePrice, reset, reseat, reading, gear, notice, failed, clear, freshness, read: (build) => read(build, PH.builds.key(build)), section, parseItem, parseClipboard, versionsOn, runedBase, runedQuery, socketsOf, socketCorrupted, fromCorruption, toggleSaved, savedOpen, showSaved, openSaved, pastedListing, itemCard, cardText, socketed, namedSockets, socketCard, codeFigures, damageFigures, wornListing, magicBase, affixesOf, withAffixes, uniqueFigures, rollsOf, statIndex, filtersFor, bounds, buildQuery, nowKeyed, catalyst, requalify, countedQuality, recipeOf };
})();
