/* =========================================================================
   icons.js — folder icons.
   =========================================================================
   Better Trading ships 64 PNGs (MIT licensed — see README), one per slug, and
   we bundle those same files under src/assets/icons/bookmark-folder/. Since
   we keep the SAME slugs Better Trading uses ("ascendant", "poe2-titan",
   "divine"), its export codes import cleanly and a slug always resolves to a
   real icon.

   Where there is no icon, nothing is drawn: there is no stand-in picture. A
   bundled file that fails to load is taken out.
   ========================================================================= */

window.PH = window.PH || {};

PH.icons = (() => {
  /* Grouped the way the picker displays them: one row per base class.

     "raider" is deliberately NOT listed here even though raider.png still
     ships (see the bottom of this file) — GGG removed the Raider
     ascendancy and replaced it with Warden in patch 3.25, so a folder set
     to "raider" before that still needs to render (existing saved data),
     but nobody picking an icon today should be offered a retired
     ascendancy. Scion gained two more ascendancies since this project's
     icon set was first built (Reliquarian in 3.28, Luminary in 3.29) —
     added here now that real art for both exists. */
  const POE1_CLASSES = [
    ["Duelist",  "#b8482f", ["slayer", "gladiator", "champion"]],
    ["Shadow",   "#2f7f6a", ["assassin", "saboteur", "trickster"]],
    ["Marauder", "#a5462b", ["juggernaut", "berserker", "chieftain"]],
    ["Witch",    "#5a4b9c", ["necromancer", "elementalist", "occultist"]],
    ["Ranger",   "#3f8a3f", ["deadeye", "warden", "pathfinder"]],
    ["Templar",  "#9c8033", ["guardian", "hierophant", "inquisitor"]],
    ["Scion",    "#8a5f9c", ["ascendant", "reliquarian", "luminary"]],
  ];

  /* Sorceress/Huntress/Monk were each shipped with only two of their three
     ascendancies at first (the third hadn't been released, or had no art
     bundled yet) — Disciple of Varashta, Spirit Walker, and Martial Artist
     fill those in now that real art exists for each. */
  const POE2_CLASSES = [
    ["Warrior",   "#a5462b", ["poe2-titan", "poe2-warbringer", "poe2-smith-of-kitava"]],
    ["Sorceress", "#3f6ea8", ["poe2-chronomancer", "poe2-stormweaver", "poe2-disciple-of-varashta"]],
    ["Ranger",    "#3f8a3f", ["poe2-deadeye", "poe2-pathfinder"]],
    ["Huntress",  "#4f8a6a", ["poe2-ritualist", "poe2-amazon", "poe2-spirit-walker"]],
    ["Monk",      "#2f7f8a", ["poe2-invoker", "poe2-acolyte-of-chayula", "poe2-martial-artist"]],
    ["Mercenary", "#8a6a33", ["poe2-witch-hunter", "poe2-gemling-legionnaire", "poe2-tactician"]],
    ["Witch",     "#5a4b9c", ["poe2-infernalist", "poe2-blood-mage", "poe2-lich", "poe2-abyssal-lich"]],
    ["Duelist",   "#b8482f", ["poe2-master-at-arms", "poe2-knight"]],
    ["Shadow",    "#2f7f6a", ["poe2-assassin", "poe2-infiltrator"]],
    ["Druid",     "#6b7f3a", ["poe2-oracle", "poe2-shaman"]],
  ];

  const POE1_ITEMS = ["alchemy", "chaos", "exalt", "divine", "mirror", "card", "essence", "fossil", "map", "scarab"];

  const POE2_ITEMS = ["poe2-alchemy", "poe2-annul", "poe2-artificer", "poe2-augment", "poe2-chance",
    "poe2-chaos", "poe2-divine", "poe2-essence", "poe2-exalt", "poe2-gemcutter", "poe2-glassblower",
    "poe2-mirror", "poe2-regal", "poe2-rune", "poe2-transmute", "poe2-vaal", "poe2-waystone", "poe2-wisdom"];

  const ITEM_COLOR = "#7d6a3a";

  /* Portraits bundled as WebP; every other icon is a PNG. */
  const WEBP = new Set(["poe2-master-at-arms", "poe2-knight", "poe2-assassin",
    "poe2-infiltrator", "poe2-oracle", "poe2-shaman"]);

  /* slug -> colour, built once from the tables above. */
  const COLORS = {};
  for (const [, color, slugs] of [...POE1_CLASSES, ...POE2_CLASSES]) {
    for (const slug of slugs) COLORS[slug] = color;
  }
  for (const slug of [...POE1_ITEMS, ...POE2_ITEMS]) COLORS[slug] = ITEM_COLOR;

  function prettyName(slug) {
    return slug
      .replace(/^poe2-/, "")
      .split("-")
      .map((w) => w[0].toUpperCase() + w.slice(1))
      .join(" ");
  }

  /* The <img> for a slug's bundled icon, or nothing where there is no slug. */
  function render(slug, { quiet = false } = {}) {
    if (!slug) return null;

    const img = document.createElement("img");
    img.className = COLORS[slug] && COLORS[slug] !== ITEM_COLOR ? "ph-icon ph-icon-portrait" : "ph-icon";
    img.src = PH.browserAPI.runtime.getURL(`src/assets/icons/bookmark-folder/${slug}.${WEBP.has(slug) ? "webp" : "png"}`);
    img.alt = "";
    img.setAttribute("aria-label", prettyName(slug));
    if (!quiet) PH.ui.hoverPopup(img, [prettyName(slug)]);
    img.onerror = () => img.remove();
    return img;
  }

  function optionsFor(version) {
    return {
      classes: version === "2" ? POE2_CLASSES : POE1_CLASSES,
      items: version === "2" ? POE2_ITEMS : POE1_ITEMS,
    };
  }

  /* Folder colors, muted to sit beside the bronze of the portrait. */
  const FOLDER_COLORS = [
    ["Bronze", "#8a7747"], ["Dark gold", "#4a3c24"], ["Rust", "#7c4436"], ["Crimson", "#8b0f1e"], ["Moss", "#4d6140"], ["Teal", "#33605d"],
    ["Steel", "#3d5375"], ["Plum", "#59406a"], ["Stone", "#6e6b63"], ["Charcoal", "#35373d"],
    ["Parchment", "#b9ac89"],
  ];

  /* Three more for each class, offered under its heading. */
  const CLASS_COLORS = {
    Warrior: [["Forge red", "#7a3b2a"], ["Molten bronze", "#8a5a2b"], ["Iron", "#55585e"]],
    Marauder: [["Forge red", "#7a3b2a"], ["Molten bronze", "#8a5a2b"], ["Iron", "#55585e"]],
    Sorceress: [["Frost", "#3d6a7a"], ["Ember", "#8a4a2e"], ["Storm", "#4a4f8a"]],
    Ranger: [["Forest", "#3f5e36"], ["Hide", "#7a5c3a"], ["Nettle", "#5f6b2a"]],
    Huntress: [["Jade", "#2f6b57"], ["Savanna", "#8a7032"], ["Hunt red", "#6e2f33"]],
    Monk: [["Saffron", "#9a6a24"], ["Temple teal", "#2c6468"], ["Chayula", "#5a3566"]],
    Mercenary: [["Gunmetal", "#4a5560"], ["Brass", "#7d6535"], ["Oxblood", "#5c2e2a"]],
    Witch: [["Grave violet", "#4b3a66"], ["Blood", "#6b2230"], ["Bone", "#a59c86"]],
    Duelist: [["Garnet", "#7c2f2f"], ["Royal blue", "#2f4a78"], ["Silver", "#7a7f88"]],
    Shadow: [["Midnight", "#26324a"], ["Venom", "#35594a"], ["Ash", "#4a4650"]],
    Druid: [["Lichen", "#4f6130"], ["Bark", "#5e4630"], ["Moonlight", "#5b6b84"]],
    Templar: [["Ivory", "#b0a47e"], ["Reliquary", "#7a5f28"], ["Vestment", "#6a2a2a"]],
    Scion: [["Amethyst", "#5d4a7a"], ["Rose", "#7a4458"], ["Pewter", "#7c8088"]],
  };
  /* Everything pickable: bronze first, then by hue, greys last. */
  const PALETTE = (() => {
    const shade = ([, hex]) => {
      const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
      const top = Math.max(r, g, b), spread = top - Math.min(r, g, b);
      const hue = !spread ? 0 : top === r ? ((g - b) / spread + 6) % 6 : top === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
      return spread < 0.12 ? 10 + top : hue + top / 10;
    };
    const all = [...FOLDER_COLORS, ...Object.values(CLASS_COLORS).flat()];
    const unique = all.filter((c, i) => all.findIndex(([, hex]) => hex === c[1]) === i);
    return [unique[0], ...unique.slice(1).sort((a, b) => shade(a) - shade(b))];
  })();
  const classNameFor = (slug) => [...POE1_CLASSES, ...POE2_CLASSES].find(([, , slugs]) => slugs.includes(slug))?.[0] ?? null;
  const classColorsFor = (slug) => CLASS_COLORS[classNameFor(slug)] ?? [];
  /* What kind of socketable a name is, as sockets are colored by it. */
  const socketFamily = (name) => (/soul core|\bthesis\b/i.test(name) ? "soulcore"
    : /\bidol\b/i.test(name) ? "idol" : /['’]?s gaze\b/i.test(name) ? "abyss" : "rune");

  /* A pale pick is deepened where it fills something, so the light lettering
     on it reads without an outline. The swatches keep the pick itself. */
  function deep(color) {
    if (!/^#[0-9a-f]{6}$/i.test(color ?? "")) return color;
    const parts = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
    const light = 0.299 * parts[0] + 0.587 * parts[1] + 0.114 * parts[2];
    if (light <= 140) return color;
    return `#${parts.map((part) => Math.round(part * 108 / light).toString(16).padStart(2, "0")).join("")}`;
  }

  /* A folder's color as the class and style its box wears. */
  function tint(color) {
    /* The bronze pick is the patterned bronze itself, not a flat color. */
    if (!/^#[0-9a-f]{6}$/i.test(color ?? "") || color === FOLDER_COLORS[0][1]) return { cls: "", style: null };
    /* Dark gold is lettered like the New folder button. */
    const ink = color === "#4a3c24" ? "var(--ph-gold)" : "#f3eee0";
    return { cls: " ph-colored", style: `--folder: ${deep(color)}; --folder-ink: ${ink}` };
  }

  /* A build's folders, and those inside them, wear the base gold until a color
     is chosen for them. */
  /* "default" is stored, so that it can be chosen over a build folder's own. */
  /* A gradient runs from the folder's color, on the right, into a second one;
     flipped, the folder's color is on the left. */
  const ROW_STYLES = [["Default", "default"], ["Gradient", "gradient"], ["Gradient, flipped", "flip"], ["Solid", "solid"]];
  /* The second color when none is chosen: a row's own slate. */
  const SLATE = "#313949";
  /* What an unpicked color becomes. Slate is only for an extension with no
     colors at all; otherwise another of its own colors, or black. */
  function fill(color, choices) {
    const set = choices.filter((c) => /^#[0-9a-f]{6}$/i.test(c ?? ""));
    return set.find((c) => c !== color) ?? (set.length ? "#000000" : SLATE);
  }
  const fadeDefault = (color, of = picked) => fill(color, [of.folder?.second, of.accentSecond, of.accent, of.folder?.color]);
  const titleFade = (color, of = picked) => fill(color, [of.folder?.color, of.folder?.second, of.accent]);
  /* The color of anything on the folder side that has none picked. */
  const shade = () => picked.folder?.color ?? picked.accent ?? SLATE;
  const isGradient = (rows) => rows === "gradient" || rows === "flip";
  const FONTS = [["Modern", "system"], ["Exile", "fontin"], ["Regal", "caps"]];
  /* A folder with no style chosen is plain, a build's too, as the reset leaves it. */
  const rowStyle = (rows) => rows ?? "default";
  const BUILT_ROWS = FOLDER_COLORS[0][1];
  /* `rows` is how the folder's color reaches the rows inside it. */
  /* The colors picked for the extension: `accent` for its title, tabs and
     highlights, `folder` for folders that don't say otherwise, a build's
     included. */
  let picked = {};
  /* What a build with no look of its own wears: the folders' pick, or with none
     the title's. Only what was chosen here counts, as the look of a build being
     followed is that build's alone. */
  let usual = {};
  const usualLook = () => usual;
  /* What was chosen, apart from what is worn: following a build lays its
     folder's look over the choice. */
  let stored = {};
  let led = null;
  const theme = () => stored;
  /* Which of the two colored sections follow the build; one stored as a single
     switch counts for both. */
  const follows = () => ({ title: Boolean(stored.followTitle ?? stored.follow), folders: Boolean(stored.followFolders ?? stored.follow) });
  /* How much of the site's art shows through the panel, in percent. One stored
     as the old solid ground is none. */
  const clearness = () => (Number.isFinite(stored.clear) ? stored.clear : stored.solid ? 0 : 65);
  const follow = (look) => {
    if (JSON.stringify(look ?? null) === JSON.stringify(led)) return;
    led = look ?? null;
    wear();
  };
  const CRIMSON = "#8b0f1e";
  /* Red by hue, and strong enough to read as red. */
  const isRed = (value) => {
    if (!value) return false;
    const [r, g, b] = [1, 3, 5].map((at) => parseInt(value.slice(at, at + 2), 16));
    const top = Math.max(r, g, b), span = top - Math.min(r, g, b);
    if (top !== r || span < top * 0.3) return false;
    const hue = (((g - b) / span) * 60 + 360) % 360;
    return hue < 20 || hue > 335;
  };
  /* One section of the palette may be linked to the other: `link` names the one
     that follows, and its colors are worked out from the leader's alone. */
  const folderFromTitle = ({ accent = null, accentRows, accentSecond = null }) => {
    const rows = accentRows ?? "solid";
    if (!accent && !isGradient(rows)) return {};
    const color = accent ?? "#d4af5a";
    return { color, rows, second: isGradient(rows) ? accentSecond ?? fill(color, [accent]) : null };
  };
  const titleFromFolder = ({ color = null, rows = null, second = null } = {}) => {
    const gradient = isGradient(rows);
    return { accent: color ?? (gradient ? "#000000" : null), accentRows: gradient ? rows : "solid",
      accentSecond: gradient ? second ?? fill(color ?? "#000000", [color]) : null };
  };
  const linked = (theme) => {
    if (theme.link === "folders") return { ...theme, folder: folderFromTitle(theme) };
    if (theme.link === "title") return { ...theme, ...titleFromFolder(theme.folder) };
    return theme;
  };
  const setTheme = (next) => {
    stored = linked(next ?? {});
    wear();
  };
  const wear = () => {
    /* The extension's font, for everything that has no font of its own. */
    for (const [, value] of FONTS) document.documentElement.classList.toggle(`ph-ui-${value}`, stored.font === value);
    /* The title side and the folder side each come wholly from the choices made
       here or wholly from the build (its nameplate for the title, its folders for
       the folders), so matching one never changes the other. */
    const on = follows();
    let titleSide = on.title && led?.plate
      ? { ...stored, accent: led.plate.color, accentRows: led.plate.rows, accentSecond: led.plate.second } : stored;
    picked = on.folders && led?.folders ? { ...stored, folder: led.folders } : stored;
    /* A linked section follows what the other wears, a build's look included. */
    if (stored.link === "folders") {
      picked = { ...picked, folder: folderFromTitle(titleSide) };
      titleSide = { ...titleSide, folder: picked.folder };
    }
    if (stored.link === "title") titleSide = { ...titleSide, ...titleFromFolder(picked.folder) };
    const chosen = stored.folder;
    const title = folderFromTitle(stored);
    usual = chosen?.color || rowStyle(chosen?.rows) !== "default" ? chosen
      : isGradient(title.rows) || !title.color ? title : { ...title, rows: null };
    /* On the page's root, so the popouts outside the panel follow too. The
       gold shades are lightened to read on black. */
    const root = document.documentElement;
    const hex = (value) => (/^#[0-9a-f]{6}$/i.test(value ?? "") ? value : null);
    /* A gradient runs between the accent (the gold, if none is picked) and a
       second color, the accent on the right unless flipped. */
    const titleLook = (of) => {
      const rows = isGradient(of.accentRows) ? of.accentRows : null;
      const accent = hex(of.accent) ?? (rows ? "#d4af5a" : null);
      const other = rows ? hex(of.accentSecond) ?? titleFade(accent, of) : accent;
      const [from, to] = rows === "gradient" ? [other, accent] : [accent, other];
      return { accent, from, to };
    };
    const { accent, from, to } = titleLook(titleSide);
    root.classList.toggle("ph-accented", Boolean(accent));
    for (const [name, value] of [["--ph-accent", accent], ["--ph-accent-from", accent && deep(from)], ["--ph-accent-to", accent && deep(to)], ["--ph-gold", accent && `color-mix(in srgb, ${accent} 60%, #fff)`],
      ["--ph-gold-dim", accent && `color-mix(in srgb, ${accent} 85%, #fff)`]]) {
      if (value) root.style.setProperty(name, value);
      else root.style.removeProperty(name);
    }
    /* Lightening turns a deep red pink, so crimson keeps its own bright shades. */
    const red = (value) => (value === CRIMSON ? "#d7142f" : null);
    for (const [name, value] of [["--ph-vivid", red(accent)], ["--ph-vivid-from", red(from)], ["--ph-vivid-to", red(to)]]) {
      if (value) root.style.setProperty(name, value);
      else root.style.removeProperty(name);
    }
    if (accent === CRIMSON) {
      root.style.setProperty("--ph-gold", "#f0364c");
      root.style.setProperty("--ph-gold-dim", "#c3112a");
    }
    root.classList.toggle("ph-crimson", accent === CRIMSON);
    root.classList.toggle("ph-solid", clearness() === 0);
    root.style.setProperty("--ph-clear-tint", `rgba(8, 8, 10, ${(100 - clearness()) / 100})`);
    /* The folder color also dresses the bars, weapon sets and gear slots;
       with a gradient style the bars run to its second color. */
    /* A fade with no first color starts from black, as the folders draw it. */
    const first = hex(picked.folder?.color);
    const gradient = isGradient(picked.folder?.rows);
    const own = first ?? (gradient ? hex(picked.folder.second) : null);
    /* With the folders unpicked, the title's color dresses them too. */
    const kin = titleLook(picked);
    const folder = own ?? kin.accent;
    const start = first ?? "#000000";
    const end = gradient ? hex(picked.folder.second) ?? fadeDefault(start) : start;
    const [left, right] = !own ? [kin.from, kin.to] : picked.folder?.rows === "flip" ? [start, end] : [end, start];
    root.classList.toggle("ph-foldered", Boolean(folder));
    root.classList.toggle("ph-patterned", folder === BUILT_ROWS);
    /* A red palette would dress a near-limit warning as a violation. */
    root.classList.toggle("ph-red-tone", isRed(folder ?? accent));
    /* The same for a bubble, whose border takes the title color first. */
    root.classList.toggle("ph-red-edge", isRed(accent ?? folder));
    for (const [name, value] of [["--ph-theme", folder && deep(folder)], ["--ph-theme-from", folder && deep(left)], ["--ph-theme-to", folder && deep(right)]]) {
      if (value) root.style.setProperty(name, value);
      else root.style.removeProperty(name);
    }
    /* The rate limit band fades from the palette's own color; a gradient's
       second color plays no part in it. */
    root.style.setProperty("--ph-band-from", deep(accent ?? folder ?? SLATE));
  };

  function folderTint(color, built, rows = null, font = null, second = null) {
    /* A build's folder with a color of its own keeps to it, without the
       extension's fill. */
    const from = (built ? usual : picked.folder) ?? {};
    if (!built || !color) rows ??= from.rows ?? null;
    color ??= from.color ?? null;
    /* With nothing to wear, it is slate rather than the color of the build the
       palette is following, which the panel around it has. */
    if (built && built !== "plate" && !color && !isGradient(rows) && led?.folders?.color && follows().folders) color = SLATE;
    second ??= from.second ?? null;
    const worn = tint(color);
    const chosen = rowStyle(rows, built);
    const styled = chosen !== "default" && ROW_STYLES.some(([, value]) => value === chosen);
    const faced = FONTS.some(([, value]) => value && value === font) ? ` ph-faced ph-font-${font}` : "";
    /* Brown is worn when picked. A build's nameplate (`built` is "plate") also
       takes it for a fill with no color; an uncolored folder, a build's
       included, is slate and styles with black. */
    const bare = color === BUILT_ROWS || (built === "plate" && !worn.cls);
    /* Gradients need no first color: it is black then. */
    const look = !styled ? "" : isGradient(chosen) || worn.cls || bare ? ` ph-rows-${chosen}` : ` ph-black-${chosen}`;
    const plain = bare ? " ph-plain-built" : "";
    const to = isGradient(chosen) && /^#[0-9a-f]{6}$/i.test(second ?? "") ? second : null;
    /* Both ends are written on every gradient folder, so none is inherited from
       a folder around it. */
    const ends = isGradient(chosen) ? `; --row-a: ${deep(color ?? (bare ? BUILT_ROWS : "#000000"))}; --row-b: ${deep(to ?? fadeDefault(color, built ? stored : picked))}` : "";
    const base = bare ? `--folder: ${BUILT_ROWS}` : worn.style;
    /* A chosen style is the folder's as much as its rows'. */
    const all = styled;
    const flat = all && !ends ? `; --row-a: ${deep(color ?? (bare ? BUILT_ROWS : "#000000"))}` : "";
    const style = ends || flat ? `${base ?? ""}${ends}${flat}`.replace(/^; /, "") : base;
    return { style, cls: `${worn.cls}${plain}${look}${to ? " ph-two-tone" : ""}${all ? " ph-styled-folder" : ""}${faced}` };
  }

  /* A sub-folder with no color of its own wears its folder's look, a fill or
     fade included where the folder has no color picked either. */
  function subTint(sub, parent) {
    const from = sub.color || !parent ? sub : parent;
    return folderTint(from.color, parent?.solvedBuild, sub.rows ?? from.rows, sub.font,
      sub.second ?? from.second);
  }

  return { subTint, usualLook, PALETTE, FONTS, ROW_STYLES, CLASS_COLORS, classColorsFor, socketFamily, deep, theme, setTheme, follow, follows, clearness, classNameFor, rowStyle, isGradient, SLATE, fadeDefault, titleFade, shade, folderTint, render, optionsFor, prettyName, FOLDER_COLORS, tint };
})();
