/* =========================================================================
   item-buttons.js — wiki button on result rows, "Copy Item" on PoE2 ones.
   =========================================================================
   The PoE2 trade site ships a Copy Item button on every row but keeps it
   hidden, because its item data carries no copy text. (PoE1's own button
   works, and is left alone.) Un-hiding it lets the site's own styles place it
   next to "Filter by Item Stats", and the text is built here from what the
   row already shows, in the layout of the game's detailed item copy. No
   requests are made. The row has no modifier tags, so the headers go without.
   ========================================================================= */

window.PH = window.PH || {};

PH.itemButtons = (() => {
  const { el, toast, tradeRoot } = PH.ui;

  const ROW = ".resultset > div.row[data-id]";
  const COPY = "button.copy.ph-copy";
  const WIKI_URL = {
    1: "https://www.poewiki.net/index.php?search=",
    2: "https://www.poe2wiki.net/index.php?search=",
  };
  const WIKI_SIZE = 30;
  const WIKI_GAP = 8;

  /* Mods the game's text labels after the line, having no header of their own. */
  const LINE_LABELS = ["rune"];
  /* Affix origins the game names in a modifier's header. */
  const ORIGINS = ["fractured", "desecrated", "crafted"];
  /* The site colours a boosted value instead of labelling it. */
  const AUGMENTED = "rgb(136, 136, 255)";

  /* The row names a single item's class; the game's "Item Class" is plural. */
  const ITEM_CLASSES = {
    "Body Armour": "Body Armours", Gloves: "Gloves", Boots: "Boots", Helmet: "Helmets",
    Shield: "Shields", Buckler: "Bucklers", Focus: "Foci", Quiver: "Quivers",
    Amulet: "Amulets", Ring: "Rings", Belt: "Belts", Jewel: "Jewels", Charm: "Charms",
    Wand: "Wands", Sceptre: "Sceptres", Quarterstaff: "Quarterstaves", Staff: "Staves",
    Bow: "Bows", Crossbow: "Crossbows", Spear: "Spears", Flail: "Flails",
    "One Hand Mace": "One Hand Maces", "Two Hand Mace": "Two Hand Maces", Talisman: "Talismans",
  };

  /* The game closes these items with fixed help text the row doesn't show. */
  const WHILE_IN_BELT = "Can only hold charges while in belt. Refill at Wells or by killing monsters.";
  const HELP_TEXT = {
    "Life Flasks": `Right click to drink. ${WHILE_IN_BELT}`,
    "Mana Flasks": `Right click to drink. ${WHILE_IN_BELT}`,
    Charms: `Used automatically when condition is met. ${WHILE_IN_BELT}`,
    Jewels: "Place into an allocated Jewel Socket on the Passive Skill Tree. Right click to remove from the Socket.",
  };

  const clean = (text) => (text ?? "").replace(/\s+/g, " ").trim();

  const headerLines = (row) =>
    [...row.querySelectorAll(".item-popup__header-line")].map((n) => clean(n.textContent)).filter(Boolean);

  function rarity(row) {
    const found = [...(row.querySelector(".item-popup")?.classList ?? [])]
      .find((c) => /^item-popup--(?!poe)/.test(c));
    /* Runeforged items are "runic-rare" and the like. */
    const name = found?.split("-").pop() ?? "normal";
    return name[0].toUpperCase() + name.slice(1);
  }

  /* An unlabelled line is either a bare name (the item's class) or a sentence
     with its numbers set inside it. */
  const lineBody = (node) => node.firstElementChild?.firstElementChild;
  const isClassLine = (node) =>
    !node.querySelector("[data-field]") && !lineBody(node)?.firstElementChild;

  function itemClass(row) {
    const first = row.querySelector(".item-popup__content > .item-popup__property");
    if (!first || !isClassLine(first)) return "";
    const text = clean(first.textContent);
    if (text === "Flask") return /(Life|Mana) Flask/.exec(headerLines(row).join(" "))?.[0].concat("s") ?? "";
    /* The line can carry more than the class ("Ezomyte Crossbow"). */
    const name = Object.keys(ITEM_CLASSES).find((key) => text === key || text.endsWith(` ${key}`));
    return name ? ITEM_CLASSES[name] : "";
  }

  const valueText = (node) =>
    clean(node.textContent) + (getComputedStyle(node).color === AUGMENTED ? " (augmented)" : "");

  /* "Recovers 64 (augmented) Mana every 2 Seconds" */
  const sentence = (node) =>
    clean([...(lineBody(node)?.childNodes ?? [])]
      .map((c) => (c.nodeType === 1 ? valueText(c) : c.textContent))
      .join(""));

  /* "Label: value" for a property or granted skill; "" for the item class
     line, which is written separately. */
  function labelled(node) {
    const field = node.matches("[data-field]") ? node : node.querySelector("[data-field]");
    if (!field) return isClassLine(node) ? "" : sentence(node);
    /* A granted skill leads with its icon, and its colour is not a boost. */
    if (field.matches(".item-popup__property--skill")) {
      return [...field.children].filter((c) => c.tagName !== "IMG").map((c) => clean(c.textContent)).join(": ");
    }
    const [label, ...values] = [...field.children];
    return [clean(label?.textContent), values.map(valueText).join(" ")].filter(Boolean).join(": ");
  }

  function requirements(node) {
    const parts = [...node.querySelectorAll("[data-field]")].map((field) =>
      /* "Level 70" leads with its label; "84 Str" with its value. */
      [...field.children]
        .map((c) => (/\d/.test(c.textContent) ? valueText(c) : clean(c.textContent)))
        .join(" "));
    return `Requires: ${parts.join(", ")}`;
  }

  /* "+158 to maximum Life" + "[140—159]" -> "+158(140-159) to maximum Life".
     A two-number mod has its ranges joined by "to"; a fixed number has none.
     The site states a range in "increased" terms, so a "reduced" line flips
     its signs, and a range that crosses zero marks the high end with "+". */
  function withRanges(text, rangeText) {
    const numbers = /-?\d+(?:\.\d+)?/g;
    let out = "";
    let done = 0;
    for (const part of rangeText.trim().replace(/^\[|\]$/g, "").split(" to ")) {
      const ends = part.match(/^(-?[\d.]+)(?:\s*[—–]\s*(-?[\d.]+))?$/);
      if (!ends) break;
      let low = Number(ends[1]);
      let high = Number(ends[2] ?? ends[1]);
      const flipped = /\b(reduced|less)\b/.test(text) && Math.min(low, high) < 0;
      if (flipped) [low, high] = [-low, -high];
      const outside = (n) => n < Math.min(low, high) || n > Math.max(low, high);
      let found;
      while ((found = numbers.exec(text)) && outside(Number(found[0])));
      if (!found) break;
      if (ends[2] === undefined) continue;
      const plus = !flipped && low < 0 && high > 0 ? "+" : "";
      out += `${text.slice(done, numbers.lastIndex)}(${low}-${plus}${high})`;
      done = numbers.lastIndex;
    }
    return out + text.slice(done);
  }

  /* A mod as { header, line }. */
  function mod(node, unique) {
    const is = (kind) => node.classList.contains(`item-mod--${kind}`);
    /* A charm's "Grants Immunity to …" line has no stat of its own. */
    if (is("utility")) return { header: "", line: clean(node.textContent) };
    /* Totals the site adds up for a search are not on the item. */
    if (is("pseudo") || node.querySelector('[data-field^="stat.pseudo"]')) return null;
    const text = node.querySelector('[data-field^="stat."]')?.textContent.trim();
    if (!text) return null;
    /* Anointments and other enchants. */
    if (is("enchant")) return { header: "{ Enhancement }", line: text };
    const label = LINE_LABELS.find(is);
    if (label) return { header: "", line: `${text} (${label})` };

    const affix = node.querySelector(".lc.l");
    const range = affix?.querySelector(".d")?.textContent ?? "";
    const line = withRanges(text, range);
    if (is("implicit")) return { header: "{ Implicit Modifier }", line };

    const origin = ORIGINS.find(is);
    const code = affix?.textContent.replace(/\[.*\]/, "").trim().match(/^([PS])(\d+)$/);
    if (code) {
      const name = clean(node.querySelector(".lc.r .d")?.textContent).replace(/\s*\([^()]*\)$/, "");
      const prefix = origin ? `${origin[0].toUpperCase()}${origin.slice(1)} ` : "";
      const side = code[1] === "P" ? "Prefix" : "Suffix";
      return { header: `{ ${prefix}${side} Modifier "${name}" (Tier: ${code[2]}) }`, line };
    }
    /* A unique's line with no number can't scale; a Mage's Legacy also marks
       the effect it names. */
    if (unique && !/\d/.test(text)) {
      const effect = /^Legacy of /.test(text) ? "(...)" : "";
      return { header: "{ Unique Modifier }", line: `${text}${effect} — Unscalable Value` };
    }
    if (unique) return { header: "{ Unique Modifier }", line };
    /* Two affixes adding up to one line still say which side they are on. */
    const sides = new Set(affix?.textContent.replace(/\[.*\]/, "").match(/\b[PS](?=\d)/g));
    if (sides.size === 1) {
      const prefix = origin ? `${origin[0].toUpperCase()}${origin.slice(1)} ` : "";
      return { header: `{ ${prefix}${sides.has("P") ? "Prefix" : "Suffix"} Modifier }`, line };
    }
    /* Unrecognised affixes: the plain line. */
    return { header: "", line: origin ? `${text} (${origin})` : text };
  }

  /* The row's item in the game's clipboard layout: blocks separated by
     dashes, with requirements, sockets and item level ahead of the mods. */
  function itemText(row) {
    const blocks = [[]];
    const unique = rarity(row) === "Unique";
    let requires = "";
    let level = "";
    let lastHeader = "";

    for (const node of row.querySelector(".item-popup__content")?.children ?? []) {
      const block = blocks[blocks.length - 1];
      if (node.tagName === "HR") blocks.push([]);
      else if (node.classList.contains("item-popup__property--requirements")) requires = requirements(node);
      else if (node.querySelector('[data-field="ilvl"]')) level = labelled(node);
      else if (node.classList.contains("item-mod")) {
        const found = mod(node, unique);
        if (!found) continue;
        /* One affix can grant two lines, which share its header. */
        const allowance = / Modifiers? allowed$/;
        const repeated =
          found.header === lastHeader &&
          (found.header.includes("(Tier:") ||
            (allowance.test(found.line) && allowance.test(block[block.length - 1])));
        if (found.header && !repeated) block.push(found.header);
        /* A line with no heading of its own must not sit under a marked one. */
        else if (!found.header && block.length && /^\{ (Fractured|Desecrated|Crafted) /.test(lastHeader)) block.push("{ Modifiers }");
        block.push(found.line);
        lastHeader = found.header;
      } else if (node.classList.contains("item-popup__property")) block.push(labelled(node));
      else if (node.classList.contains("item-popup__skill-list")) {
        block.push(...[...node.querySelectorAll("[data-field]")].map(labelled));
      } else {
        const text = node.textContent.trim();
        block.push(text.startsWith("~") ? `Note: ${text}` : text);
      }
    }

    const className = itemClass(row);
    const sockets = row.querySelectorAll(".left .socket").length;
    const filled = blocks.map((b) => b.filter(Boolean)).filter((b) => b.length);

    if (row.querySelector(".item-mod--fractured") && !filled.flat().includes("Fractured Item")) {
      const note = filled.findIndex((b) => b[0].startsWith("Note:"));
      filled.splice(note < 0 ? filled.length : note, 0, ["Fractured Item"]);
    }

    if (HELP_TEXT[className]) {
      const after = filled.findIndex((b) => /^((Twice )?Corrupted|Fractured Item|Note:)/.test(b[0]));
      filled.splice(after < 0 ? filled.length : after, 0, [HELP_TEXT[className]]);
    }

    /* The level block goes after the leading property block, if there is one. */
    const hasProperties = blocks[0].some(Boolean);
    const head = [requires, sockets ? `Sockets: ${"S ".repeat(sockets)}` : "", level]
      .filter(Boolean)
      .map((line) => [line]);
    filled.splice(hasProperties ? 1 : 0, 0, ...head);

    return [[className && `Item Class: ${className}`, `Rarity: ${rarity(row)}`, ...headerLines(row)].filter(Boolean), ...filled]
      .map((b) => b.join("\n"))
      .join("\n--------\n");
  }

  /* Uniques are looked up by name, everything else by base type. A magic
     item's single line mixes affixes into the base, so its suffix is cut and
     the wiki's search handles the rest. */
  function wikiTerm(row) {
    const lines = headerLines(row);
    if (!lines.length) return null;
    const kind = rarity(row);
    if (kind === "Unique") return lines[0];
    const base = lines[lines.length - 1];
    return kind === "Magic" ? base.replace(/ of .*$/, "") : base;
  }

  /* The wiki button sits level with Reload, against the item details. The
     buttons are positioned against the row, so the offset follows the width
     of the row's left column. */
  const columns = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const link = target.querySelector(":scope > .ph-wiki-btn");
      if (link) link.style.left = `${target.offsetLeft + target.offsetWidth - WIKI_SIZE - WIKI_GAP}px`;
    }
  });

  function addWikiButton(row, left, version) {
    const term = wikiTerm(row);
    if (!term) return;
    left.append(el("a", {
      class: "ph-wiki-btn",
      href: WIKI_URL[version] + encodeURIComponent(term),
      target: "_blank",
      rel: "noopener noreferrer",
      title: "Wiki",
    }, "W"));
    columns.observe(left);
  }

  function enhanceRows() {
    const version = PH.location.current().version === "2" ? "2" : "1";

    for (const row of tradeRoot().querySelectorAll(ROW)) {
      if (row.classList.contains("exchange")) continue;
      const left = row.querySelector(":scope > .left");
      if (!left || !row.querySelector(".item-popup__header-line")) continue;

      /* Re-applied on every pass: the site restores "hidden" if it re-renders. */
      const copy = version === "2" && left.querySelector("button.copy.hidden");
      if (copy) {
        copy.classList.remove("hidden");
        copy.classList.add("ph-copy");
      }

      if (!left.querySelector(".ph-wiki-btn")) addWikiButton(row, left, version);
    }
  }

  /* The button turns green and a toast confirms the copy. Another click while
     it is still green restarts the timer. */
  const COPIED_MS = 1500;
  const copiedTimers = new WeakMap();

  function showCopied(button) {
    clearTimeout(copiedTimers.get(button));
    button.classList.add("ph-copied");
    copiedTimers.set(button, setTimeout(() => button.classList.remove("ph-copied"), COPIED_MS));
    toast("Item copied.");
  }

  /* Capture on the document so the site's own handler, which has no text to
     copy, never runs. */
  document.addEventListener(
    "click",
    async (event) => {
      const button = event.target.closest?.(COPY);
      if (!button) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      try {
        await navigator.clipboard.writeText(itemText(button.closest(ROW)));
        showCopied(button);
      } catch {
        toast("Couldn't copy the item.", { error: true });
      }
    },
    true
  );

  return { enhanceRows, itemText };
})();



