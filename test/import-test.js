/* Runs the page importer against stand-ins for its pages and for the panel's
   side of it. node test/import-test.js */
const fs = require("fs"), path = require("path"), vm = require("vm");
const read = (name) => fs.readFileSync(path.join(__dirname, "../src/background", name), "utf8");
let pass = 0, fail = 0;
const check = (name, ok, extra = "") => {
  if (ok) pass++;
  else fail++;
  console.log(`  ${ok ? "ok  " : "FAIL"} ${name}${ok || !extra ? "" : `  -> ${extra}`}`);
};

const NAMES = { result: [{ entries: [
  { type: "Riveted Mitts" },
  { name: "Treefingers", type: "Riveted Mitts" }, { name: "Treefingers", type: "Runemastered Riveted Mitts" },
  { type: "Living Bomb" }] }] };
const CODE = "a".repeat(200);

/* `pages` answers the functions run in a page, by the function's name. */
function setUp({ url, title = "", pages = {}, have = [], answer = { name: "Mine", count: 1 }, listed = NAMES, importPages }) {
  const said = [], sent = [], opened = [], closed = [];
  const sandbox = {
    console, URL, Symbol, setTimeout, LOG: () => {},
    browserAPI: {
      scripting: { executeScript: async ({ func, args }) => {
        if (func.name === "card") return said.push(args[0]), [{ result: true }];
        const known = pages[func.name];
        return [{ result: await (typeof known === "function" ? known(...args) : known) }];
      } },
      tabs: {
        get: async (id) => ({ id, url, title, status: "complete" }),
        create: async (tab) => (opened.push(tab.url), { id: 9 }),
        remove: async (id) => { closed.push(id); },
      },
    },
    fetchJson: async () => { if (!listed) throw new Error("offline"); return listed; },
    encodeBuildCode: async (xml) => `code:${xml}`,
    importedPages: async () => have,
    busyWithSolved: () => false,
    importPages: importPages ?? (async (builds) => (sent.push(...builds), answer)),
    bringOpenBuild: async () => answer,
  };
  vm.createContext(sandbox);
  for (const name of ["mobalytics.js", "pobb.js", "page-import.js"]) vm.runInContext(read(name), sandbox, { filename: name });
  return { ...vm.runInContext("({ PHPageImport, PHMobalytics })", sandbox), said, sent, opened, closed, tab: { id: 1, url, title }, move: (to) => { url = to; } };
}

(async () => {
  const character = "https://poe.ninja/poe2/builds/league/character/Account-1/Someone";
  let t = setUp({ url: `${character}?i=1`, pages: { takeCode: CODE } });
  let found = await t.PHPageImport.prepareImport(t.tab);
  check("a poe.ninja character is asked about by name", found.question === "Import Someone?", found.question);
  await t.PHPageImport.startImport(1, { ...found.plan, url: t.tab.url }, null);
  check("its code goes over with its address, without what follows", t.sent[0]?.code === CODE && t.sent[0].page === character);
  check("the end is told, and nothing is left running", /Imported and opened "Mine"/.test(t.said.at(-1)) && !t.PHPageImport.importing(), t.said.at(-1));

  t = setUp({ url: character, have: [character] });
  found = await t.PHPageImport.prepareImport(t.tab);
  check("one already imported is offered as an update", found.go === "Update" && /already/.test(found.question));

  t = setUp({ url: "https://poe.ninja/poe2/economy", pages: {} });
  check("a page without a build says which have one", /poe\.ninja.*Mobalytics.*pobb\.in.*Solved Exile/.test((await t.PHPageImport.prepareImport(t.tab)).say));

  t = setUp({ url: character, pages: { takeCode: null } });
  await t.PHPageImport.startImport(1, { kind: "character", name: "Someone", base: character, url: character }, null);
  check("a page that gives no code sends nothing and says so", !t.sent.length && /Couldn't get the build/.test(t.said.at(-1)));

  t = setUp({ url: "https://poe.ninja/elsewhere", pages: { takeCode: CODE } });
  await t.PHPageImport.startImport(1, { kind: "character", name: "Someone", base: character, url: character }, null);
  check("a tab that moved on is not read", !t.sent.length && /moved to another page/.test(t.said.at(-1)));

  const paste = "https://pobb.in/abc";
  t = setUp({ url: paste, pages: { readPaste: (wanted) => (wanted == null
    ? { code: CODE, name: "Titan", names: ["Early", "Late"], current: "Late" } : { xml: `<${wanted}>`, notes: [] }) } });
  found = await t.PHPageImport.prepareImport(t.tab);
  check("a paste's loadouts are listed, the one in use ticked", found.choices.map((c) => c.on).join() === "false,true");
  await t.PHPageImport.startImport(1, { ...found.plan, url: paste }, ["Early", "Late"]);
  check("each ticked loadout is a build of its own", t.sent.length === 2 && t.sent[0].page === `${paste}?variant=Early` && t.sent[0].label === "Early · Titan" && t.sent[0].code === "code:<Early>");

  const guide = "https://mobalytics.gg/poe-2/builds/some-guide";
  const listed = { variants: [{ id: "v1", title: "Main" }], current: "v1", own: false };
  const build = { equipment: { gloves: { commonItem: { name: "Treefingers", slug: "treefingers", isUnique: true,
    explicitDescriptions: [{ description: "+(40-60) to maximum Life" }] } } }, passiveTree: {},
    skillGems: { gems: [{ activeSkill: { gemSlug: "living-bomb", level: 5 } }] } };
  t = setUp({ url: guide, title: "Some Guide - Mobalytics", pages: { listVariants: listed, showVariant: undefined,
    readGuide: { title: "Some Guide", className: "witch", ascendancy: "lich", build, tooltips: [], unread: 0 } } });
  found = await t.PHPageImport.prepareImport(t.tab);
  await t.PHPageImport.startImport(1, { ...found.plan, url: guide }, null);
  check("a rebuilt guide takes a unique's ordinary base from the trade site's list", /Treefingers\nRiveted Mitts\n/.test(t.sent[0]?.code), t.sent[0]?.code?.slice(0, 200));
  check("and names its gems", /nameSpec="Living Bomb" level="5"/.test(t.sent[0]?.code));

  const { xml } = t.PHMobalytics.toXml({ className: "witch", ascendancy: "lich", build: {
    equipment: { belt: { commonItem: { name: "Some Belt", slug: "some-belt", isUnique: true,
      explicitDescriptions: [{ description: "+(40-60) to maximum Life" }] } } },
    passiveTree: { jewels: [{ jewelSlug: "some-jewel", nodeSlug: "node-7", isUnique: true }] } },
    tooltips: [["Some Belt", "Heavy Belt", "Requires Level 10", "(20-30)% increased Stun Threshold", "+(40-60) to maximum Life",
      "(1.5-2) Life Regeneration per second"], ["Some Jewel", "Diamond", "(5-10)% increased Rarity of Items found"]] });
  check("a rebuilt guide's modifiers keep their ranges", ["(20-30)% increased Stun Threshold", "(1.5-2) Life Regeneration per second",
    "(5-10)% increased Rarity of Items found", "+(40-60) to maximum Life"].every((line) => xml.includes(`\n${line}\n`)));

  const solved = "https://app.solvedexile.com/poe2";
  t = setUp({ url: solved, title: "Old — Solved Exile", pages: { "": "Newer" } });
  found = await t.PHPageImport.prepareImport(t.tab);
  check("Solved Exile's build is named by its title bar", found.question === "Import Newer?", found.question);
  await t.PHPageImport.startImport(1, { ...found.plan, url: solved }, null);
  check("and brought in without reading a code", !t.sent.length && /“Mine” is on Trade Helper's Builds tab/.test(t.said.at(-1)));

  let release;
  t = setUp({ url: character, pages: { takeCode: () => new Promise((resolve) => { release = () => resolve(CODE); }) } });
  const running = t.PHPageImport.startImport(1, { kind: "character", name: "Someone", base: character, url: character }, null);
  while (!release) await new Promise((r) => setTimeout(r, 1));
  await t.PHPageImport.cancelImport();
  release();
  await running;
  check("cancelled while reading, nothing is imported", !t.sent.length && t.said.at(-1) === "Import cancelled.");

  let stopped = 0, handed;
  t = setUp({ url: character, pages: { takeCode: CODE },
    importPages: (builds, owner) => new Promise((resolve) => { handed = true; owner.stop = () => { stopped++; resolve({ cancelled: true }); }; }) });
  const sending = t.PHPageImport.startImport(1, { kind: "character", name: "Someone", base: character, url: character }, null);
  while (!handed) await new Promise((r) => setTimeout(r, 1));
  await t.PHPageImport.cancelImport();
  await sending;
  check("cancelled while sending, its own import is called off", stopped === 1 && t.said.at(-1) === "Import cancelled.", t.said.join(" | "));

  const three = { variants: [{ id: "v1", title: "Early" }, { id: "v2", title: "Middle" }, { id: "v3", title: "Late" }], current: "v1", own: false };
  const readable = { title: "Some Guide", className: "witch", ascendancy: "lich", build, tooltips: [], unread: 0 };
  const plan = { kind: "guide", name: "Some Guide", base: guide, listed: three, several: true, url: guide };
  t = setUp({ url: guide, pages: { readGuide: (id) => { if (id === "v2") throw new Error("no"); return readable; } } });
  await t.PHPageImport.startImport(1, plan, ["v1", "v2", "v3"]);
  check("a version that fails is named and the others go over", t.sent.map((b) => b.label).join() === "Early · Some Guide,Late · Some Guide"
    && /“Middle” couldn't be read, so it was left out/.test(t.said.at(-1)), t.said.at(-1));

  t = setUp({ url: guide, pages: { readGuide: (id) => { if (id === "v2") t.move("https://mobalytics.gg/poe-2/builds/another"); return readable; } } });
  await t.PHPageImport.startImport(1, plan, ["v1", "v2", "v3"]);
  check("a guide left while it is read brings in nothing", !t.sent.length && /moved to another page, so nothing/.test(t.said.at(-1)) && !t.PHPageImport.importing(), t.said.at(-1));

  t = setUp({ url: guide, pages: { readGuide: { ...readable, unread: 7 } } });
  await t.PHPageImport.startImport(1, plan, ["v1"]);
  check("items that didn't load are told", /details didn't load/.test(t.said.at(-1)), t.said.at(-1));

  t = setUp({ url: guide, listed: null, pages: { readGuide: readable } });
  await t.PHPageImport.startImport(1, plan, ["v1"]);
  check("names that couldn't be downloaded are told", t.sent.length === 1 && /item names couldn't be downloaded/.test(t.said.at(-1)), t.said.at(-1));

  check("a guide with no gear and an empty skill group is still built", /<PathOfBuilding2>/.test(t.PHMobalytics.toXml({ ...readable,
    build: { equipment: null, passiveTree: null, skillGems: { gems: [{ activeSkill: null }] } } }).xml));

  t = setUp({ url: guide, pages: { listVariants: three, readGuide: readable } });
  check("the author's code, once gone, isn't replaced by another version", /no longer on the source page/.test((await t.PHPageImport.currentCode(guide)).error));
  t = setUp({ url: guide, pages: { listVariants: listed, readGuide: readable } });
  check("a guide with one version is still read again by its bare address", /Treefingers/.test((await t.PHPageImport.currentCode(guide)).code));

  t = setUp({ url: character, pages: { takeCode: CODE } });
  const again = await t.PHPageImport.currentCode(character);
  check("a page read again is opened behind and closed", again.code === CODE && t.opened[0] === character && t.closed.join() === "9");
  check("a page of no known kind isn't opened", Boolean((await t.PHPageImport.currentCode("https://example.com/x")).error) && t.opened.length === 1);

  console.log(`${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
