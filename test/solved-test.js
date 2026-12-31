/* Runs the functions that drive Solved Exile against stand-ins for its
   windows. node test/solved-test.js */
const fs = require("fs");
const path = require("path");
const source = fs.readFileSync(path.join(__dirname, "../src/background/service-worker.js"), "utf8").replace(/\r\n/g, "\n");
const take = (name) => {
  const at = source.indexOf(`async function ${name}(`);
  return source.slice(at, source.indexOf("\n}\n", at) + 2);
};

/* An element that answers only the selectors it is given. */
const node = (text, parts = {}, extra = {}) => ({
  textContent: text,
  querySelector: (selector) => selector.split(", ").map((s) => parts[s]).find(Boolean) ?? null,
  querySelectorAll: (selector) => [].concat(parts[selector] ?? []),
  closest: () => null,
  getAttribute: () => null,
  click() {},
  ...extra,
});

/* The builds window on its Import tab. It names the open build's unsaved
   changes itself, as the site does. */
function site({ asks, observers, noChoices = 0 }) {
  let pastes = 0; // codes put in the field
  let submitted = false;
  let closed = false; // the import tab, a moment after Import is pressed
  let saved = true;
  const field = Object.assign(Object.create({ set value(v) { pastes += 1; }, get value() { return ""; } }), { dispatchEvent() {} });
  const newBtn = node("New build");
  const submit = node("Import as new build", {}, { disabled: false, click() {
    submitted = true;
    saved = Boolean(asks);
    if (!asks) setTimeout(() => { closed = true; observers.forEach((tell) => tell()); }, 20);
  } });
  const importTab = node("Import");
  const codeTab = node("Code or link");
  const builds = node("Currently open Unsaved changes Import", {
    '[class*="_newBtn"]': newBtn,
    '[data-testid^="build-import"]': field,
    'button, [role="tab"]': [importTab, codeTab],
  });
  const question = node("Unsaved changes: loading will discard them");
  const save = node("Save", {}, { click() { saved = true; } });
  const answers = {
    ".desk-tb-door": () => node("Builds"),
    '[data-testid="build-import-textarea"]': () => (closed ? null : field),
    '[data-testid="build-import-analyze"]': () => submit,
    '[data-testid="import-dest-new"]': () => (pastes > noChoices ? node("New build") : null),
    '[data-testid="import-recognition"]': () => node("PoB build code"),
    '.desk-tb-save:not([aria-disabled="true"])': () => (saved ? null : save),
    ".desk-tb-name": () => node("Imported build"),
    ".desk-char": () => node("Lv 90"),
  };
  return {
    body: {},
    querySelector: (selector) => answers[selector]?.() ?? null,
    querySelectorAll: (selector) => (selector === ".se-modal-panel" ? [builds, ...(submitted && asks ? [question] : [])] : []),
  };
}

async function run(options) {
  const observers = new Set();
  const document = site({ ...options, observers });
  /* The waits' own time limits, shortened. */
  const quick = (fn, ms) => setTimeout(fn, Math.min(ms, 200));
  class Observer {
    constructor(tell) { this.tell = tell; }
    observe() { observers.add(this.tell); }
    disconnect() { observers.delete(this.tell); }
  }
  const importBuildCode = new Function("document", "MutationObserver", "setTimeout", "Event",
    `${take("importBuildCode")}; return importBuildCode;`)(document, Observer, quick, class {});
  return importBuildCode("code", false, "Label");
}

(async () => {
  let failed = 0;
  let passed = 0;
  const check = (name, ok, got) => {
    if (ok) passed += 1;
    else failed += 1;
    console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(got)}`}`);
  };
  const clean = await run({ asks: false });
  check("an import goes through while the builds window mentions unsaved changes", clean.name === "Imported build", clean);
  const asked = await run({ asks: true });
  check("a real question after Import is handed to the user", /Answer the question/.test(asked.error ?? ""), asked);
  const reopened = await run({ asks: false, noChoices: 1 });
  check("an import screen without its choices is opened afresh", reopened.name === "Imported build", reopened);
  const never = await run({ asks: false, noChoices: 9 });
  check("choices that never come leave Solved Exile showing", never.show === true && /left open there.*try again/.test(never.error ?? ""), never);
  /* A save that doesn't take stops the import before anything is lost. */
  const stuck = {
    body: {},
    querySelector: (selector) => ({
      '.desk-tb-save:not([aria-disabled="true"])': node("Save"),
      ".desk-tb-name": node("Test build"),
    })[selector] ?? null,
    querySelectorAll: () => [],
  };
  const saveOpenBuild = new Function("document", "MutationObserver", "setTimeout",
    `${take("saveOpenBuild")}; return saveOpenBuild;`)(stuck,
    class { observe() {} disconnect() {} }, (fn) => setTimeout(fn, 1));
  const kept = await saveOpenBuild();
  check("a save that fails names the build and imports nothing", /“Test build”, so nothing was imported/.test(kept.error ?? ""), kept);
  /* A build read from its own code, with nothing from Solved Exile. */
  const between = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
  const reader = between("const unescapeXml", "/* The pictures the code");
  const read = new Function(`${reader}; return buildFromXml;`)()(
    '<PathOfBuilding2><Build className="Witch" ascendClassName="Infernalist" level="90"/>'
    + '<Items activeItemSet="1">'
    + '<Item id="1">\nRarity: RARE\nDoom Bite\nChiming Staff\nImplicits: 1\n{rune}Adds fire\n+3 to Level of all Spell Skills\n</Item>'
    + '<Item id="2">\nRarity: UNIQUE\nHeart&apos;s Well\nDiamond\nImplicits: 0\nSome modifier\n</Item>'
    + '<ItemSet id="1"><Slot name="Weapon 1 Swap" itemId="1"/></ItemSet></Items>'
    + '<Tree activeSpec="1"><Spec nodes="1"><Sockets><Socket nodeId="7" itemId="2"/></Sockets></Spec></Tree></PathOfBuilding2>', "Endgame");
  check("a build code gives the character", read.name === "Infernalist · Endgame" && read.level === 90 && read.cls === "Infernalist", read);
  const [staff, jewel] = read.items;
  check("a swapped weapon lands in the second set, with its class",
    staff.slot === "Weapon 1" && staff.set === 2 && staff.cls === "staff" && staff.base === "Chiming Staff", staff);
  check("a tree jewel is carried", jewel.slot === "Jewel 1" && jewel.name === "Heart's Well" && jewel.cls === "jewel", jewel);
  const names = new Function(`${between("function artNames", "/* The first of the names with")}; return artNames;`)();
  const magic = (n) => names(n, n, "Magic");
  check("a magic item is looked up by its base", magic("Floral Thawing Charm of the Continuous").includes("Thawing Charm")
    && magic("Ultimate Life Flask of the Sipper").includes("Ultimate Life Flask") && !magic("Floral Thawing Charm").includes("Charm"),
  magic("Floral Thawing Charm of the Continuous"));
  check("a magic jewel reaches its one-word base", magic("Chilling Sapphire of the Fox").includes("Sapphire"), magic("Chilling Sapphire of the Fox"));
  check("a rare item's made-up name is never looked up",
    String(names("Woe Crown", "Runeforged Gladiatorial Helm", "Rare")) === "Runeforged Gladiatorial Helm,Gladiatorial Helm",
    names("Woe Crown", "Runeforged Gladiatorial Helm", "Rare"));
  /* The backfill over gear holding an empty socket and a rare read from Solved Exile. */
  const store = { solvedGear: { "code:1": [
    { name: "Woe Crown", text: "Item Class: Helmets\nRarity: Rare\nWoe Crown", sockets: [{ name: null }] },
    { name: "Golden Charm of the Ample", base: "Golden Charm of the Ample", text: "Rarity: Magic\nGolden Charm of the Ample", sockets: [{ name: "Iron Rune", art: null }, { name: "Quipolatls Soul Core Of Flow", art: null }] },
  ] } };
  const lookedUp = [];
  const fill = new Function("browserAPI", "LOG", "isLocal", "getAugments", "getItemArt",
    `${between("function artNames", "browserAPI.runtime.onMessage")}
    ${between("const unescapeXml", "const WEAPON_CLASSES")}
    ${between("const rarityOf", "/* After the rest of this file")}
    const CODES_KEY = "codes", REMOTE_KEY = "remote";
    return fillPictures;`)(
    { storage: { local: { get: async () => JSON.parse(JSON.stringify(store)), set: async (o) => Object.assign(store, o) } } },
    () => {}, () => true, async () => [{ name: "Iron Rune", icon: "rune.webp", text: "[[Weapon|Martial Weapon]]: Adds damage" }, { name: "Quipolatl's Soul Core of Flow", icon: "core.webp", text: "x" }],
    async (name) => (lookedUp.push(name), name === "Golden Charm" ? "charm.webp" : null));
  await fill();
  const filled = store.solvedGear["code:1"][1];
  check("an empty socket doesn't stop the pictures being filled", filled.art === "charm.webp" && filled.sockets[0].art === "rune.webp", filled);
  check("a socketable spelled without its apostrophe gets its real name and picture",
    filled.sockets[1].name === "Quipolatl's Soul Core of Flow" && filled.sockets[1].art === "core.webp", filled.sockets[1]);
  check("a magic item's base is taken out of its name", filled.base === "Golden Charm", filled.base);
  check("a socketable from a build code gets a card with its effects",
    filled.sockets[0].card?.title[0] === "Iron Rune" && filled.sockets[0].card.lines[1][0][0] === "Martial Weapon: Adds damage", filled.sockets[0].card);
  check("a rare read from Solved Exile isn't looked up by name", !lookedUp.includes("Woe Crown"), lookedUp);
  const pageArt = new Function(`${between("function pageArt", "async function getItemArt")}; return pageArt;`)();
  const art = "https://cdn.poe2db.tw/image/Art/2DItems/Charms/Basetypes/ThawingCharm.webp";
  check("an item page's own picture is found",
    pageArt(`<img src="https://cdn.poe2db.tw/image/Art/2DItems/Other.webp"><div class="itemboximage"> <img loading="lazy" class="" src="${art}">`) === art, art);
  const variants = between("function chosenVariants", "/* One item of a build code");
  const chosenVariants = new Function(`${variants}; return chosenVariants;`)();
  const replaced = new Function(`${variants}${between("const itemSignature", "/* Both sides are read from codes")}; return replacedItems;`)();
  const ringOf = (text) => ({ name: "Ring", text });
  const gone = replaced([ringOf("Rarity: Rare\nRing\n+1"), ringOf("Rarity: Rare\nRing\n+1"), ringOf("Rarity: Rare\nRing\n+2")],
    [ringOf("Rarity: Rare\nUnique ID: 9\nRing\n+2"), ringOf("Rarity: Rare\nRing\n+1")]);
  check("only items with no identical one left count as replaced", gone.length === 1 && gone[0].text.endsWith("+1"), gone);
  const both = ["Rarity: Unique", "Ring", "Variant: Old", "Variant: New", "Selected Variant: 2", "Implicits: 2",
    "{variant:1}+1 old implicit", "{variant:2}+2 new implicit", "{variant:1}+3 old", "{variant:1,2}+4 kept"];
  const chosenOnly = chosenVariants(both);
  check("only the chosen variant's lines are the item's, and the implicits are recounted",
    chosenOnly.includes("Implicits: 1") && !chosenOnly.some((l) => l.endsWith("old implicit") || l.endsWith("+3 old")) && chosenOnly.at(-1).endsWith("+4 kept"), chosenOnly);
  check("gear kept with every variant listed is no change from the chosen ones",
    replaced([ringOf(both.join("\n"))], [ringOf(chosenOnly.join("\n"))]).length === 0, chosenOnly);
  console.log(`${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
})();
