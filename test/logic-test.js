/* =========================================================================
   logic-test.js — run with:   node test/logic-test.js
   =========================================================================
   There's no test framework here on purpose. This file loads the real content
   script files into a fake browser (a stub `chrome.storage`, a stub `window`)
   and checks the logic that would be miserable to verify by clicking around:
   URL parsing, league resolution, the filtered-folder reorder, storage CRUD
   for every tab, Better Trading import/export compatibility, and the
   background service worker's own chaos<->divine rate arithmetic (loaded
   into the same sandbox, with a stubbed `fetch`, since it's pure once the
   network call is faked out and it's the highest-risk math in the codebase
   — every on-page price conversion and every "poe.ninja average" badge
   ultimately traces back to it).

   It cannot test anything that needs a real page — the panel rendering, the
   selectors, drag and drop. Those still need you and DevTools.

   Run it after any change to store.js, location.js, exchange.js, or
   service-worker.js's rate/league logic.
   ========================================================================= */

/* Load the real content-script files in a fake browser and exercise the
   logic: storage round-trips, league resolution, reorder, import/export. */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

let store = {};
/* The browser's storage hands an object's keys back sorted. */
const stored = (value) => JSON.parse(JSON.stringify(value), (key, v) => (v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));
const chrome = {
  storage: {
    local: {
      get: async (keys) => {
        const k = typeof keys === "string" ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
        const out = {};
        for (const key of k) if (key in store) out[key] = stored(store[key]);
        return out;
      },
      set: async (obj) => { Object.assign(store, JSON.parse(JSON.stringify(obj))); },
      remove: async (key) => { delete store[key]; },
    },
    onChanged: { addListener: () => {} },
  },
  runtime: {
    onMessage: { addListener: () => {} }, // service-worker.js registers two of these at load time
    onInstalled: { addListener: () => {} },
    onStartup: { addListener: () => {} },
  },
  tabs: { onRemoved: { addListener: () => {} } },
  /* service-worker.js registers its rate-limit header listener at load time;
     captured here so the test can feed it fake responses. */
  webRequest: {
    onHeadersReceived: { addListener: (fn) => { headersListener = fn; } },
  },
};
let headersListener = null;

/* Keyed by a substring of the requested URL -> the JSON body to hand back
   (or a function(url) returning it, for a scenario that needs to branch on
   the league in the URL). Set per test case below; service-worker.js's own
   fetchJson() is what actually calls this. */
let mockFetchResponses = {};
async function mockFetch(url) {
  for (const [match, respond] of Object.entries(mockFetchResponses)) {
    if (url.includes(match)) {
      const data = typeof respond === "function" ? respond(url) : respond;
      return { ok: true, status: 200, statusText: "OK", json: async () => data };
    }
  }
  throw new Error("logic-test.js: no mockFetchResponses entry matches " + url);
}

const sandbox = {
  chrome, console,
  structuredClone: (o) => JSON.parse(JSON.stringify(o)),
  TextEncoder, TextDecoder, Buffer,
  btoa: (s) => Buffer.from(s, "latin1").toString("base64"),
  atob: (s) => Buffer.from(s, "base64").toString("latin1"),
  Math, Date, JSON, Map, Set, Promise, Array, Object, String, Number, URL, Error,
  setTimeout, clearTimeout, AbortController, fetch: mockFetch,
};
sandbox.globalThis = sandbox;
sandbox.window = sandbox;   // in a real content script window IS the global
vm.createContext(sandbox);

for (const f of ["store.js", "location.js", "exchange.js"]) {
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "content", f), "utf8"), sandbox, { filename: f });
}
/* Not an IIFE like the content scripts above — its top-level functions
   (fetchCurrencyRates, resolveLeague, ...) land directly on the sandbox
   global, the same way `window.PH` does for the others. */
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "background", "service-worker.js"), "utf8"), sandbox, { filename: "service-worker.js" });
const PH = sandbox.PH;

let pass = 0, fail = 0;
const check = (name, cond, extra="") => {
  if (cond) { pass++; console.log("  ok   " + name); }
  else { fail++; console.log("  FAIL " + name + (extra ? "  -> " + extra : "")); }
};

(async () => {
console.log("\n== location parsing ==");
const p1 = PH.location.parsePath("/trade/search/Allflame/aBc123");
check("PoE1 pc", p1.version==="1" && p1.type==="search" && p1.league==="Allflame" && p1.slug==="aBc123", JSON.stringify(p1));

const p2 = PH.location.parsePath("/trade2/search/poe2/Runes%20of%20Aldur/xY9");
check("PoE2 realm segment", p2.version==="2" && p2.league==="poe2/Runes of Aldur" && p2.slug==="xY9", JSON.stringify(p2));

const p3 = PH.location.parsePath("/trade/search/xbox/Legion/qq1");
check("console realm", p3.league==="xbox/Legion" && p3.version==="1", JSON.stringify(p3));

const p4 = PH.location.parsePath("/trade");
check("bare /trade is incomplete", p4.type===null && p4.league===null, JSON.stringify(p4));

const p5 = PH.location.parsePath("/trade/search/Allflame/aBc123/live");
check("live flag", p5.isLive===true);

console.log("\n== search matching ==");
const slugOf = (q) => require("zlib").gzipSync(JSON.stringify(q)).toString("base64url");
const query = (filter) => ({ status: { option: "securable" }, stats: [{ type: "and", filters: [filter] }] });
Object.assign(sandbox, { atob, Blob, Response, DecompressionStream });
check("empty value and disabled:false don't make a different search",
  await PH.location.searchQueriesMatch(slugOf(query({ id: "a", value: {}, disabled: false })), slugOf(query({ id: "a" }))));
check("a disabled filter is a different search",
  !(await PH.location.searchQueriesMatch(slugOf(query({ id: "a", disabled: true })), slugOf(query({ id: "a" })))));
check("a filter's minimum is a different search",
  !(await PH.location.searchQueriesMatch(slugOf(query({ id: "a", value: { min: 2 } })), slugOf(query({ id: "a" })))));

console.log("\n== url building ==");
const u = PH.location.buildUrl({version:"1",type:"search",slug:"aBc"}, "Curse of the Allflame");
check("parens/space encoding", u==="https://www.pathofexile.com/trade/search/Curse%20of%20the%20Allflame/aBc", u);
const u2 = PH.location.buildUrl({version:"2",type:"search",slug:"z9"}, "poe2/Standard");
check("realm slash preserved", u2==="https://www.pathofexile.com/trade2/search/poe2/Standard/z9", u2);
const u3 = PH.location.buildUrl({version:"1",type:"search",slug:"a"}, null);
check("no league -> null", u3===null);
const u4 = PH.location.buildUrl({version:"1",type:"search",slug:"a"}, "X", {live:true});
check("live suffix", u4.endsWith("/live"));

console.log("\n== league resolution (the survives-a-league-reset feature) ==");
const loc = {version:"1", type:"search", slug:"abc"};
check("uses current page league", PH.location.resolveLeague(loc, {pageLocation:{version:"1",league:"Allflame"}, lastSeenLeagues:{}})==="Allflame");
check("pinned league wins", PH.location.resolveLeague({...loc, league:"Standard"}, {pageLocation:{version:"1",league:"Allflame"}, lastSeenLeagues:{}})==="Standard");
check("falls back to last seen", PH.location.resolveLeague(loc, {pageLocation:{version:"1",league:null}, lastSeenLeagues:{"1":"Settlers"}})==="Settlers");
check("ignores other game's page league", PH.location.resolveLeague(loc, {pageLocation:{version:"2",league:"Runes"}, lastSeenLeagues:{"1":"Allflame"}})==="Allflame");
check("null when nothing known", PH.location.resolveLeague(loc, {pageLocation:{}, lastSeenLeagues:{}})===null);
{
  /* A page that has its league list, on the PoE 2 site. */
  const kept = {};
  const page = { console, URL, JSON, Date, setTimeout, CustomEvent, document: new EventTarget(),
    location: { origin: "https://pathofexile2.com", hostname: "pathofexile2.com", pathname: "/trade/search/poe2/Old%20League/x" },
    localStorage: { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } } };
  page.window = page.globalThis = page;
  vm.createContext(page);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "content", "location.js"), "utf8"), page);
  page.document.addEventListener("ph-ask-leagues", () => page.document.dispatchEvent(new CustomEvent("ph-leagues", {
    detail: JSON.stringify(["New League", "HC New League", "Standard"].map((id) => ({ id, realm: "poe2" }))) })));
  const { resolveLeague, openLeague, current } = page.PH.location;
  const context = { pageLocation: current(), lastSeenLeagues: { 2: "poe2/Old League" } };
  check("on a page whose league has ended, a search opens in the running one",
    resolveLeague({ version: "2" }, context) === "poe2/New League", resolveLeague({ version: "2" }, context));
  check("so does a saved item's search, hardcore staying hardcore",
    openLeague({ version: "2" }, "poe2/HC Old League", context) === "poe2/HC New League");
  check("a console league is left alone", openLeague({ version: "2" }, "xbox/Old League", context) === "xbox/Old League");
  check("a league still running stands", openLeague({ version: "2" }, "poe2/Standard", context) === "poe2/Standard");
}

console.log("\n== what the results on the page came from ==");
{
  /* A trade page whose app has moved on to another search under the old address. */
  const slug = (n) => `H4sIsearch${n}`;
  const base = "/trade/search/poe2/New%20League%20(HC)";
  const active = { localId: "search_2", type: "search", id: slug(2), realm: "poe2", league: "New League (HC)" };
  const proxy = { load() {}, doSearch() {}, updateUrl() {}, stateUrl: async () => slug(2), searchLive: false,
    $store: { state: { persistent: { tab: "search", realm: "poe2", league: "New League (HC)" }, transient: { search: { active } } } } };
  const app = { __vue_app__: { _instance: { subTree: { component: { proxy, isUnmounted: false } } } } };
  const document = Object.assign(new EventTarget(), { getElementById: () => app, querySelectorAll: () => [] });
  const form = proxy.$store.state.persistent;
  const location = { origin: "https://pathofexile2.com", hostname: "pathofexile2.com", pathname: `${base}/${slug(1)}`,
    get href() { return this.origin + this.pathname; } };
  const moves = [];
  const history = { state: { position: 4 }, replaceState: (state, _, to) => { moves.push(state); location.pathname = to; } };
  const page = { console, URL, JSON, Date, CustomEvent, AbortController, document, location, history, setTimeout: (run) => setTimeout(run, 0) };
  page.window = page.globalThis = page;
  vm.createContext(page);
  for (const file of ["location.js", "page-search.js"]) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "content", file), "utf8"), page);
  }
  const { shown, current } = page.PH.location;
  const settled = () => new Promise((done) => setTimeout(done, 20));
  check("they go by the page's app, whatever the address says",
    current().slug === slug(1) && shown().slug === slug(2) && shown().league === "poe2/New League (HC)" && shown().run === "search_2", JSON.stringify(shown()));
  await settled();
  check("an address left behind is brought up to the search", location.pathname === `${base}/${slug(2)}`, location.pathname);
  check("without losing the place in the browser's history", moves.length === 1 && moves[0].position === 4 && moves[0].current === location.pathname);
  shown();
  await settled();
  check("and only the once", moves.length === 1);
  check("the entry holds the search's own form, which Back fills in", moves[0].league === form.league && moves[0].tab === "search" && moves[0] !== form);
  Object.assign(active, { localId: "search_3", league: "Standard" });
  form.league = "Standard";
  shown();
  await settled();
  check("the same search in another league has its league put right", current().league === "poe2/Standard" && current().slug === slug(2), location.pathname);
  active.id = null;
  check("a search still waiting for its results is none yet", shown().slug === null);
  active.id = "opaque";
  check("one the app can't name leaves it to the address", shown().slug === current().slug);
}

console.log("\n== folders & trades ==");
const fA = await PH.store.saveFolder({title:"A", icon:"chaos", version:"1"});
const fB = await PH.store.saveFolder({title:"B", icon:"divine", version:"1"});
const fC = await PH.store.saveFolder({title:"C-poe2", icon:"poe2-divine", version:"2"});
check("three folders saved", (await PH.store.getFolders()).length===3);
check("ids assigned", Boolean(fA.id && fB.id && fC.id));

await PH.store.saveTrade(fA.id, {title:"t1", location:{version:"1",type:"search",slug:"s1"}});
await PH.store.saveTrade(fA.id, {title:"t2", location:{version:"1",type:"search",slug:"s2"}});
let trades = await PH.store.getTrades(fA.id);
check("two trades in A", trades.length===2);
check("completedAt defaulted", trades[0].completedAt===null);

await PH.store.reorderTrades(fA.id, [trades[1].id, trades[0].id]);
trades = await PH.store.getTrades(fA.id);
check("trade reorder persisted", trades[0].title==="t2" && trades[1].title==="t1");

console.log("\n== rolling price history ==");
const target = trades[0];
await PH.store.pushTradePrice(fA.id, target.id, {amount:10, currency:"chaos", capturedAt:"2026-01-01"});
await PH.store.pushTradePrice(fA.id, target.id, {amount:9, currency:"chaos", capturedAt:"2026-01-02"});
let priced = (await PH.store.getTrades(fA.id)).find(t=>t.id===target.id);
check("history accumulates", priced.priceHistory.length===2);
check("oldest first", priced.priceHistory[0].amount===10 && priced.priceHistory[1].amount===9);

await PH.store.pushTradePrice(fA.id, target.id, {amount:8, currency:"chaos", capturedAt:"2026-01-03"});
await PH.store.pushTradePrice(fA.id, target.id, {amount:7, currency:"chaos", capturedAt:"2026-01-04"});
await PH.store.pushTradePrice(fA.id, target.id, {amount:6, currency:"chaos", capturedAt:"2026-01-05"});
priced = (await PH.store.getTrades(fA.id)).find(t=>t.id===target.id);
check("history accumulates to 5", priced.priceHistory.length===5 && priced.priceHistory.map(p=>p.amount).join(",")==="10,9,8,7,6");

await PH.store.pushTradePrice(fA.id, target.id, {amount:5, currency:"chaos", capturedAt:"2026-01-06"});
priced = (await PH.store.getTrades(fA.id)).find(t=>t.id===target.id);
check("capped at 5, oldest dropped", priced.priceHistory.length===5 && priced.priceHistory.map(p=>p.amount).join(",")==="9,8,7,6,5");

await PH.store.pushTradePrice(fA.id, "not-a-real-id", {amount:1, currency:"chaos", capturedAt:"2026-01-07"});
check("unknown trade id is a no-op", (await PH.store.getTrades(fA.id)).length===2);

console.log("\n== a total moves only when a price does ==");
{
  const at = (day) => ({ amount: 0, currency: "chaos", capturedAt: day });
  const item = (id, amount, first = false) => ({ id, price: { amount, currency: "chaos" }, first });
  const run = (...steps) => steps.reduce((history, items, day) => PH.store.nextTotals(history, items, at(day)), []);
  const sums = (history) => history.map((e) => Object.values(e.parts).reduce((sum, [n]) => sum + n, 0)).join();
  const is = (name, got, want) => check(name, got === want, got);
  is("adding searches moves nothing", sums(run([item("a", 5, true)], [item("a", 5, true), item("b", 100, true)])), "105");
  is("nor does taking one out", sums(run([item("a", 5), item("b", 100)], [item("a", 5)])), "5");
  is("a price that moves does", sums(run([item("a", 5), item("b", 100)], [item("a", 7), item("b", 100)])), "105,107");
  is("one added after a move is in the earlier total too", sums(run([item("a", 5)], [item("a", 7)], [item("a", 7), item("b", 100, true)])), "105,107");
  is("one added along with a move shows only the move", sums(run([item("a", 5)], [item("a", 7), item("b", 100, true)])), "105,107");
  is("taking out the one that moved leaves no move", sums(run([item("a", 5), item("b", 1)], [item("a", 7), item("b", 1)], [item("b", 1)])), "1");
  is("a price with none before it starts afresh", sums(run([item("a", 5)], [item("a", 90, true)])), "90");
  is("a search pointed elsewhere is no move", sums(run([item("a", 5)], [{ ...item("a", 90), since: 1 }])), "90");
  is("nor is it when read later, but a price moving after it is", sums(run([item("a", 5)], [{ ...item("a", 90), since: 1 }], [{ ...item("a", 95), since: 1 }])), "90,95");
  is("the last five are kept", sums(run(...[1, 2, 3, 4, 5, 6, 7].map((n) => [item("a", n)]))), "3,4,5,6,7");
  is("with nothing priced left the total is nothing", sums(run([item("a", 5)], [])), "0");
  is("totals from before they kept their parts go", sums(PH.store.nextTotals([at(1), at(2)], [item("a", 5)], at(3))), "5");
  check("the same prices again are the same history", PH.store.sameTotals(run([item("a", 5)]), run([item("a", 5)], [item("a", 5)])));
  await PH.store.pushFolderTotalCost(fA.id, [item("a", 5)], at(1));
  await PH.store.pushFolderTotalCost(fA.id, [item("a", 6), item("b", 9, true)], at(2));
  is("a folder keeps them", sums((await PH.store.getFolders()).find((f) => f.id === fA.id).totalCostHistory), "14,15");
  const kept = async () => (await PH.store.getFolders()).find((f) => f.id === fA.id).totalCostHistory;
  const mixed = [item("z", 5), item("a", 6), item("m", 7)];
  await PH.store.pushFolderTotalCost(fA.id, mixed, at(3));
  const recorded = await kept();
  check("prices read back from storage need no new push", PH.store.sameTotals(recorded, PH.store.nextTotals(recorded, mixed, at(4))));
  await PH.store.clearFolderTotalCost(fA.id, 18, mixed);
  is("a reset leaves the total as it stands", sums(await kept()), "18");
  is("and the next price change is measured from it", sums(PH.store.nextTotals(await kept(), [item("z", 9), item("a", 6), item("m", 7)], at(5))), "18,22");
  await PH.store.clearFolderTotalCost(fA.id, null, []);

  /* Several searches for one slot. */
  const before = PH.prices;
  PH.prices = { ...before, toChaosEquivalent: ({ amount, currency }) => (currency === "divine" ? amount * 16 : currency === "chaos" ? amount : null) };
  const counts = (history) => history.map((e) => [...PH.store.countedParts(e.parts).values()].reduce((sum, [n]) => sum + n, 0)).join();
  const chest = (id, amount, first = false) => ({ ...item(id, amount, first), alike: "Body" });
  is("of the searches for a slot only the cheapest counts", counts(run([item("a", 5), chest("b", 135), chest("c", 132)])), "137");
  is("a dearer one's price moving moves nothing", counts(run([chest("b", 135), chest("c", 132)], [chest("b", 150), chest("c", 132)])), "132");
  is("one undercutting the rest does", counts(run([chest("b", 135), chest("c", 132)], [chest("b", 120), chest("c", 132)])), "132,120");
  is("adding a cheaper search is no price change", counts(run([chest("b", 135)], [chest("b", 135), chest("c", 100, true)])), "100");
  is("nor is taking the cheapest out", counts(run([chest("b", 135), chest("c", 132)], [chest("b", 135)])), "135");
  is("nor is putting them together in one slot", counts(run([item("b", 135), item("c", 132)], [chest("b", 135), chest("c", 132)])), "132");
  is("they are compared across currencies", JSON.stringify([...PH.store.countedParts({ a: [2, "divine", "Body"], b: [30, "chaos", "Body"] }).values()]), '[[30,"chaos"]]');
  PH.prices = before;

  const build = await PH.store.saveFolder({ title: "A build", version: "2" });
  const add = (title, slot, name = "Demand") => PH.store.saveTrade(build.id, { title, location: { type: "search", slug: title }, piece: slot && { key: "k", slot, set: null, name } });
  const gather = (slot, only) => PH.store.gatherSlot(build.id, { only, same: (piece) => piece.slot === slot, title: (moving) => moving[0].piece.name });
  const titles = async (id) => (await PH.store.getTrades(id)).map((t) => t.title).join();
  const one = await add("one", "Body");
  await add("ring", "Ring");
  await add("loose", null);
  check("one search for a slot stays where it is", (await gather("Body", one.id)) === null && await titles(build.id) === "one,ring,loose");
  const two = await add("two", "Body");
  const into = await gather("Body", two.id);
  is("a second makes a sub-folder for the slot", [into.title, into.parentId === build.id, into.piece.slot, await titles(into.id), await titles(build.id)].join("|"), "Demand|true|Body|one,two|ring,loose");
  await PH.store.moveTrade(into.id, build.id, one.id);
  const three = await add("three", "Body");
  is("a later one joins it, leaving out what was taken out by hand", [(await gather("Body", three.id)).id === into.id, await titles(into.id), await titles(build.id)].join("|"), "true|two,three|ring,loose,one");
  await PH.store.deleteFolder(build.id);
}

console.log("\n== price history keeps changes only ==");
// history is currently [9,8,7,6,5] as of 2026-01-06. A same-price recheck an hour later
// should refresh the timestamp in place, not consume a slot.
await PH.store.pushTradePrice(fA.id, target.id, {amount:5, currency:"chaos", capturedAt:"2026-01-06T01:00:00Z"});
priced = (await PH.store.getTrades(fA.id)).find(t=>t.id===target.id);
check("the same price again takes no slot of its own", priced.priceHistory.length===5 && priced.priceHistory.map(p=>p.amount).join(",")==="9,8,7,6,5");
check("timestamp refreshed on the collapsed entry", priced.priceHistory.at(-1).capturedAt==="2026-01-06T01:00:00Z");

// However much later it is.
await PH.store.pushTradePrice(fA.id, target.id, {amount:5, currency:"chaos", capturedAt:"2026-01-07T05:00:00Z"});
priced = (await PH.store.getTrades(fA.id)).find(t=>t.id===target.id);
check("nor does it a day later", priced.priceHistory.length===5 && priced.priceHistory.map(p=>p.amount).join(",")==="9,8,7,6,5");
check("its time moves on", priced.priceHistory.at(-1).capturedAt==="2026-01-07T05:00:00Z");

// Repeats already stored are dropped once the price is seen again.
await PH.store.saveTrade(fA.id, {id:target.id, priceHistory:[9,8,5,5,5].map((amount,i)=>({amount, currency:"chaos", capturedAt:`2026-01-0${i+1}T00:00:00Z`}))});
await PH.store.pushTradePrice(fA.id, target.id, {amount:5, currency:"chaos", capturedAt:"2026-01-07T05:00:01Z"});
priced = (await PH.store.getTrades(fA.id)).find(t=>t.id===target.id);
check("stored repeats fold into one", priced.priceHistory.map(p=>p.amount).join(",")==="9,8,5");

// A genuine price change, even seconds later, always earns its own slot.
await PH.store.pushTradePrice(fA.id, target.id, {amount:4, currency:"chaos", capturedAt:"2026-01-07T05:00:05Z"});
priced = (await PH.store.getTrades(fA.id)).find(t=>t.id===target.id);
check("an actual price change is never collapsed", priced.priceHistory.map(p=>p.amount).join(",")==="9,8,5,4");

console.log("\n== the tricky one: reordering a filtered folder list ==");
// Only PoE1 folders are visible. Swapping them must not move the PoE2 folder.
await PH.store.reorderFolders([fB.id, fA.id]);
let folders = await PH.store.getFolders();
check("visible pair swapped", folders[0].id===fB.id && folders[1].id===fA.id, folders.map(f=>f.title).join(","));
check("hidden PoE2 folder stayed in slot 2", folders[2].id===fC.id, folders.map(f=>f.title).join(","));

await PH.store.reorderFolders([fA.id]);  // wrong length -> must be a no-op
folders = await PH.store.getFolders();
check("mismatched reorder is a no-op", folders[0].id===fB.id && folders.length===3);

console.log("\n== archive moves to end ==");
await PH.store.toggleFolderArchive(fB.id);
folders = await PH.store.getFolders();
check("archived folder now last", folders[folders.length-1].id===fB.id);
check("archivedAt is a timestamp", typeof folders[folders.length-1].archivedAt==="string");
await PH.store.toggleFolderArchive(fB.id);
check("restore clears archivedAt", (await PH.store.getFolders()).find(f=>f.id===fB.id).archivedAt===null);

console.log("\n== deleting a folder takes its trades ==");
await PH.store.deleteFolder(fA.id);
check("folder gone", !(await PH.store.getFolders()).some(f=>f.id===fA.id));
check("orphan trades cleaned up", (await PH.store.getTrades(fA.id)).length===0);

console.log("\n== last-seen leagues ==");
const mk = (slug, league="Allflame") => ({version:"1",type:"search",league,slug});
await PH.store.noteLeague(PH.location.parsePath("/trade")); // incomplete -> no-op, must not throw
check("lastSeenLeagues untouched by incomplete location", Object.keys(await PH.store.getLastSeenLeagues()).length===0);
await PH.store.noteLeague(mk("h1"));
check("lastSeenLeagues recorded", (await PH.store.getLastSeenLeagues())["1"]==="Allflame");
await PH.store.noteLeague(mk("h2", "Settlers"));
check("lastSeenLeagues updated on a new league", (await PH.store.getLastSeenLeagues())["1"]==="Settlers");

console.log("\n== saved listings ==");
check("starts empty", (await PH.store.getSavedListings()).length===0);
const s1 = await PH.store.saveSavedListingUnlessDuplicate({
  title:"Windripper", price:"40 divine", seller:"someSeller", league:"Settlers",
  mods:["+47 to maximum Life", "23% increased Cast Speed"],
  location:{version:"1",type:"search",slug:"sl1"},
}, () => false);
check("id and savedAt assigned", Boolean(s1.id) && typeof s1.savedAt==="string");
await PH.store.saveSavedListingUnlessDuplicate({title:"Second one", location:{version:"1",type:"search",slug:"sl2"}}, () => false);
let saved = await PH.store.getSavedListings();
check("two saved listings", saved.length===2);
check("newest first", saved[0].title==="Second one");

await PH.store.deleteSavedListing(s1.id);
saved = await PH.store.getSavedListings();
check("delete removes just that one", saved.length===1 && saved[0].title==="Second one");

console.log("\n== trash ==");
let trash = await PH.store.getTrash();
check("a deleted saved item is kept", trash[0].kind==="saved" && trash[0].title==="Windripper");
await PH.store.restoreTrash(trash[0].id);
saved = await PH.store.getSavedListings();
check("restore puts it back where it was", saved[1]?.id===s1.id && (await PH.store.getTrash()).every(e=>e.id!==trash[0].id));

const bin = await PH.store.saveFolder({ title:"Bin", version:"2" });
const t1 = await PH.store.saveTrade(bin.id, { title:"one" });
await PH.store.saveTrade(bin.id, { title:"two" });
await PH.store.deleteFolder(bin.id);
trash = await PH.store.getTrash();
check("a folder is one entry with its searches", trash[0].kind==="folder" && trash[0].items.length===2);
await PH.store.restoreTrash(trash[0].id);
check("the folder comes back with them", (await PH.store.getTrades(bin.id)).map(t=>t.title).join()==="one,two");
await PH.store.deleteTrade(bin.id, t1.id);
await PH.store.restoreTrash((await PH.store.getTrash())[0].id);
check("a search comes back in place", (await PH.store.getTrades(bin.id))[0].id===t1.id);
await PH.store.deleteTrade(bin.id, t1.id);
await PH.store.deleteFolder(bin.id);
trash = await PH.store.getTrash();
await PH.store.restoreTrash(trash[1].id);
check("a search whose folder has gone brings the folder back", (await PH.store.getTrades(bin.id))[0]?.id===t1.id);
await PH.store.deleteFolder(bin.id);

const g = await PH.store.createSavedGroup("Pair");
for (const item of saved) await PH.store.setListingGroup(item.id, g.id);
await PH.store.deleteSavedListings(saved.map(l=>l.id));
trash = await PH.store.getTrash();
check("a group deleted whole is one entry", trash[0].kind==="group" && trash[0].items.length===2);
await PH.store.restoreTrash(trash[0].id);
{
  const before = await PH.store.getSavedListings();
  const [a, b] = before.filter((l) => l.groupId);
  await PH.store.deleteSavedListing(a.id);
  await PH.store.restoreTrash((await PH.store.getTrash())[0].id);
  const now = await PH.store.getSavedListings();
  check("restoring one of a pair remakes the pair", now.find((l) => l.id === a.id)?.groupId === now.find((l) => l.id === b.id)?.groupId && !!now.find((l) => l.id === b.id)?.groupId);
}
check("the group comes back", (await PH.store.getSavedListings()).filter(l=>l.groupId===g.id).length===2);
await PH.store.ungroupListings(g.id);
check("ungrouping ends a folder that formed from a drag", (await PH.store.getSavedGroups()).every(x=>x.id!==g.id));
{
  const made = await PH.store.createSavedGroup("By hand", true);
  await PH.store.setListingGroup(s1.id, made.id);
  await PH.store.ungroupListings(made.id);
  const free = (await PH.store.getSavedListings()).find(l=>l.id===s1.id);
  check("ungrouping frees the items and keeps a folder made by hand", !free.groupId && (await PH.store.getSavedGroups()).some(x=>x.id===made.id));
  await PH.store.setListingGroup(s1.id, made.id);
  await PH.store.deleteSavedListings([s1.id], { folder: made.id });
  check("deleting a folder made by hand takes it and its items", (await PH.store.getSavedGroups()).every(x=>x.id!==made.id) && (await PH.store.getSavedListings()).every(l=>l.id!==s1.id));
  await PH.store.restoreTrash((await PH.store.getTrash())[0].id);
  check("and the bin brings both back", (await PH.store.getSavedGroups()).some(x=>x.id===made.id) && (await PH.store.getSavedListings()).some(l=>l.id===s1.id));
  await PH.store.ungroupListings(made.id);
  await PH.store.deleteEmptyGroup(made.id);
}
await PH.store.deleteSavedListing(s1.id);
for (let i = 0; i < 12; i++) {
  const made = await PH.store.saveSavedListingUnlessDuplicate({ title:"n"+i }, () => false);
  await PH.store.deleteSavedListing(made.id);
}
trash = await PH.store.getTrash();
check("all deleted in the last half hour are kept", trash.length>10 && trash[0].title==="n11");
/* Age them, then one more deletion trims back to ten. */
await PH.browserAPI.storage.local.set({ trash: trash.map((e) => ({ ...e, deletedAt: new Date(Date.now() - 31 * 60 * 1000).toISOString() })) });
const late = await PH.store.saveSavedListingUnlessDuplicate({ title:"late" }, () => false);
await PH.store.deleteSavedListing(late.id);
trash = await PH.store.getTrash();
check("older ones are trimmed to the last ten", trash.length===10 && trash[0].title==="late");

console.log("\n== import / export ==");
const fixture="3:eyJpY24iOiJhc2NlbmRhbnQiLCJ0aXQiOiJ0ZXN0IFBvRSAyIGZvbGRlciDwn5eBIiwidmVyIjoiMiIsInRycyI6W3sidGl0IjoidGVzdCBQb0UgMiB0cmFkZSDwn5qaIiwibG9jIjoiMjpzZWFyY2g6Zm9vYmFyIn1dfQ==";
const parsed = PH.exchange.deserializeFolder(fixture);
check("BT v3 fixture parses", parsed && parsed.folder.icon==="ascendant" && parsed.folder.version==="2");
check("emoji title survives", parsed.folder.title.includes("🗁"), parsed && parsed.folder.title);
check("trade location unpacked", parsed.trades[0].location.slug==="foobar" && parsed.trades[0].location.version==="2");
check("re-export is byte-identical", PH.exchange.serializeFolder({...parsed.folder, id:"x"}, parsed.trades)===fixture);

const v1code = Buffer.from(JSON.stringify({icn:"chaos",tit:"legacy",trs:[{tit:"old",loc:"search:zz1"}]})).toString("base64");
const v1 = PH.exchange.deserializeFolder(v1code);
check("BT v1 (no prefix) parses", v1 && v1.folder.title==="legacy" && v1.trades[0].location.version==="1");
{
  const plain = PH.exchange.deserializeFolder("3:" + Buffer.from(JSON.stringify({ tit: "x", trs: [], col: "red;background:url(//a)", rws: "flip", fnt: "a b" })).toString("base64"));
  check("a shared look that isn't a plain color or word is dropped", plain.folder.color===undefined && plain.folder.font===undefined && plain.folder.rows==="flip");
}
check("garbage returns null", PH.exchange.deserializeFolder("not a code")===null);
check("empty returns null", PH.exchange.deserializeFolder("   ")===null);

console.log("\n== backup round-trip ==");
store = {};  // fresh
const g1 = await PH.store.saveFolder({title:"Keep", icon:"exalt", version:"1"});
await PH.store.saveTrade(g1.id, {title:"kept search", location:{version:"1",type:"search",slug:"kk1"}});
const g2 = await PH.store.saveFolder({title:"Old", icon:"map", version:"1", archivedAt:new Date().toUTCString()});
const backup = await PH.exchange.generateBackupText();
check("backup has the hyphen fence", backup.includes("\n--------------------\n"));
check("two sections", backup.split("\n--------------------\n").length===2);

store = {};  // wipe and restore
const result = await PH.exchange.restoreFromText(backup);
check("restored both folders", result.restored===2, JSON.stringify(result));
const restored = await PH.store.getFolders();
check("active folder restored active", restored.find(f=>f.title==="Keep").archivedAt===null);
check("archived folder restored archived", typeof restored.find(f=>f.title==="Old").archivedAt==="string");
const rt = await PH.store.getTrades(restored.find(f=>f.title==="Keep").id);
check("trade came back", rt.length===1 && rt[0].location.slug==="kk1");
check("a backup saved with Windows line ends restores the same", (await PH.exchange.restoreFromText(backup.replace(/\n/g, "\r\n"))).restored===2);
await Promise.all((await PH.store.getFolders()).slice(-2).map((f) => PH.store.deleteFolder(f.id)));
check("restore is additive, not destructive", (await PH.exchange.restoreFromText(backup)).restored===2 && (await PH.store.getFolders()).length===4);

console.log("\n== v0.1 migration ==");
store = { bookmarks: [
  {name:"old one", url:"https://www.pathofexile.com/trade/search/Allflame/oldslug"},
  {name:"bad", url:"not-a-url"},
]};
await PH.store.migrateLegacyBookmarks();
const migrated = await PH.store.getFolders();
check("created an Imported folder", migrated.length===1 && migrated[0].title==="Imported");
const mt = await PH.store.getTrades(migrated[0].id);
check("valid bookmark migrated", mt.length===1 && mt[0].location.slug==="oldslug", JSON.stringify(mt));
check("legacy key removed", !("bookmarks" in store));

console.log("\n== service worker: chaos<->divine rate arithmetic ==");
// poe.ninja's "primary" currency differs by game (see the comment above
// fetchCurrencyRates in service-worker.js) — these three cases are the
// three branches that comment describes, exercised against the real
// function rather than a re-implementation of its math.

mockFetchResponses = {
  "poe1/api/economy/leagues": [{ id: "Allflame" }],
  "poe1/api/economy/exchange/current/overview": (url) => {
    check("request URL carries the resolved league", url.includes("league=Allflame"), url);
    return { core: { primary: "chaos", rates: { divine: 0.0047 } } };
  },
};
const poe1Rate = await sandbox.fetchCurrencyRates("poe1");
check("chaos-primary (PoE1): divine = 1 / rates.divine", Math.abs(poe1Rate.divineInChaos - 1 / 0.0047) < 0.001, poe1Rate.divineInChaos);
check("league carried through from resolveLeague", poe1Rate.league === "Allflame");
check("fetchedAt is a real timestamp", typeof poe1Rate.fetchedAt === "number" && poe1Rate.fetchedAt > 0);

mockFetchResponses = {
  "poe2/api/economy/leagues": [{ id: "Standard" }],
  "poe2/api/economy/exchange/current/overview": { core: { primary: "divine", rates: { chaos: 11.15 } } },
};
const poe2Rate = await sandbox.fetchCurrencyRates("poe2");
check("divine-primary (PoE2): divine = rates.chaos directly", poe2Rate.divineInChaos === 11.15);

mockFetchResponses = {
  "poe1/api/economy/leagues": [{ id: "Allflame" }],
  "poe1/api/economy/exchange/current/overview": { core: { primary: "exalted", rates: { chaos: 20, divine: 0.1 } } },
};
const neitherRate = await sandbox.fetchCurrencyRates("poe1");
check("neither primary: divine = rates.chaos / rates.divine", neitherRate.divineInChaos === 200, neitherRate.divineInChaos);

mockFetchResponses = {
  "poe1/api/economy/leagues": [{ id: "Settlers" }, { id: "Standard" }],
  "poe1/api/economy/exchange/current/overview": { core: { primary: "chaos", rates: { divine: 0.005 } } },
};
const multiLeague = await sandbox.fetchCurrencyRates("poe1");
check("resolveLeague picks the first (current temp) league in the list", multiLeague.league === "Settlers", multiLeague.league);

mockFetchResponses = {
  "poe1/api/economy/leagues": [{ id: "Allflame" }],
  "poe1/api/economy/exchange/current/overview": { core: { primary: "chaos", rates: { divine: 0 } } },
};
let nonsenseRateThrew = false;
try { await sandbox.fetchCurrencyRates("poe1"); } catch { nonsenseRateThrew = true; }
check("a divide-by-zero rate throws instead of returning Infinity", nonsenseRateThrew);

// chaosValueByName: PoE2 listings are commonly priced in currencies other
// than chaos/divine (Orb of Alchemy, Gemcutter's Prism), and a search where
// every listing uses one of those still needs a price. Mock data shaped like
// the real response (verified live 2026-09): `items` maps id -> display
// name, `lines` gives each id's own primaryValue in the primary currency's
// units.
mockFetchResponses = {
  "poe1/api/economy/leagues": [{ id: "Allflame" }],
  "poe1/api/economy/exchange/current/overview": {
    core: { primary: "chaos", rates: { divine: 0.005 } },
    items: [{ id: "chaos", name: "Chaos Orb" }, { id: "gcp", name: "Gemcutter's Prism" }],
    lines: [{ id: "chaos", primaryValue: 1 }, { id: "gcp", primaryValue: 1.75 }],
  },
};
const poe1Rates = await sandbox.fetchCurrencyRates("poe1");
check("poe1 chaosValueByName: primaryValue is already in chaos (primary=chaos)", poe1Rates.chaosValueByName["Gemcutter's Prism"] === 1.75);

mockFetchResponses = {
  "poe2/api/economy/leagues": [{ id: "Runes of Aldur" }],
  "poe2/api/economy/exchange/current/overview": {
    core: { primary: "divine", rates: { chaos: 11.3 } },
    items: [{ id: "divine", name: "Divine Orb" }, { id: "alch", name: "Orb of Alchemy" }],
    lines: [{ id: "divine", primaryValue: 1 }, { id: "alch", primaryValue: 0.001438 }],
  },
};
const poe2Rates = await sandbox.fetchCurrencyRates("poe2");
check(
  "poe2 chaosValueByName: primaryValue is in divine, converted via divineInChaos (primary=divine)",
  Math.abs(poe2Rates.chaosValueByName["Orb of Alchemy"] - 0.001438 * 11.3) < 1e-9,
  poe2Rates.chaosValueByName["Orb of Alchemy"],
);
check("a currency with no items entry is silently skipped, not crashed on", !("gcp" in poe2Rates.chaosValueByName));

// getCurrencyRate's cache must self-heal from an old-shape entry — caught
// live: a rate cached by a pre-chaosValueByName version of this file,
// still within its 15-minute freshness window, was being served as-is,
// silently reintroducing "no rate for this currency" for everything but
// chaos/divine until the cache happened to expire on its own.
store["rate_poe2"] = { divineInChaos: 9.81, league: "Runes of Aldur", fetchedAt: Date.now() }; // old shape, no chaosValueByName, fresh timestamp
mockFetchResponses = {
  "poe2/api/economy/leagues": [{ id: "Runes of Aldur" }],
  "poe2/api/economy/exchange/current/overview": {
    core: { primary: "divine", rates: { chaos: 9.81 } },
    items: [{ id: "divine", name: "Divine Orb" }, { id: "exalted", name: "Exalted Orb" }],
    lines: [{ id: "divine", primaryValue: 1 }, { id: "exalted", primaryValue: 0.002439 }],
  },
};
const healedRate = await sandbox.getCurrencyRate("poe2");
check("a fresh-but-old-shape cached rate is refetched, not served as-is", "chaosValueByName" in healedRate && healedRate.chaosValueByName["Exalted Orb"] != null);
delete store["rate_poe2"]; // don't leak this cache entry into later tests

console.log("\n== service worker: item price index (poe.ninja averages) ==");
// normalizeItem is what converts each game's own poe.ninja shape into the
// one shape prices.js/bookmarks.js read — PoE1's line already carries
// chaosValue/divineValue directly; PoE2's carries a single primaryValue
// (confirmed live 2026-09 to be denominated in divine, see the comment
// above PRICE_CATEGORIES) that has to be converted using the exchange rate.
const poe1Line = sandbox.normalizeItem(
  "poe1",
  { name: "Headhunter", baseType: "Leather Belt", chaosValue: 4500, divineValue: 21.2, listingCount: 12, detailsId: "headhunter" },
  "UniqueAccessory", "allflame", undefined,
);
check("poe1 entry keeps its own chaosValue/divineValue untouched", poe1Line.chaosValue === 4500 && poe1Line.divineValue === 21.2);
check("poe1 ninjaUrl uses the hand-mapped slug for its category", poe1Line.ninjaUrl === "https://poe.ninja/poe1/economy/allflame/unique-accessories/headhunter", poe1Line.ninjaUrl);

const poe2Line = sandbox.normalizeItem(
  "poe2",
  { name: "Redbeak", baseType: "Shortsword", primaryValue: 6741, listingCount: 9, detailsId: "redbeak-shortsword" },
  "UniqueWeapons", "runesofaldur", 11.3,
);
check("poe2 divineValue is primaryValue as-is", poe2Line.divineValue === 6741);
check("poe2 chaosValue is primaryValue converted via divineInChaos", poe2Line.chaosValue === 6741 * 11.3, poe2Line.chaosValue);
check("poe2 ninjaUrl carries the poe2 game segment and its own slug", poe2Line.ninjaUrl === "https://poe.ninja/poe2/economy/runesofaldur/unique-weapons/redbeak-shortsword", poe2Line.ninjaUrl);

// UniqueSanctumRelics -> "unique-relics" is the one PRICE_CATEGORY_SLUGS
// irregularity that isn't derivable from the type string at all (found by
// inspecting poe.ninja's own network request, since the plural-of-type-name
// guess "unique-sanctum-relics" 404s) — worth its own check since a typo
// here would silently 404 every Sanctum Relic's outbound link.
const poe2RelicLine = sandbox.normalizeItem(
  "poe2", { name: "The Last Flame", primaryValue: 3568, detailsId: "the-last-flame" }, "UniqueSanctumRelics", "standard", 11.3,
);
check("UniqueSanctumRelics maps to the irregular unique-relics slug", poe2RelicLine.ninjaUrl.includes("/unique-relics/"), poe2RelicLine.ninjaUrl);

// leagueSlugFor: the two games join a multi-word league name differently
// (verified live 2026-09 against poe.ninja's own nav links) — PoE1
// hyphenates, PoE2 strips spaces entirely.
check("leagueSlugFor hyphenates for poe1", sandbox.leagueSlugFor("poe1", "Settlers of Kalguur") === "settlers-of-kalguur");
check("leagueSlugFor strips spaces for poe2", sandbox.leagueSlugFor("poe2", "Runes of Aldur") === "runesofaldur");

// getItemPriceIndex("poe2") end to end: resolves its own league, fetches its
// own currency rate to convert primaryValue, fetches each category (missing
// mocks for the other 7 just reject and get skipped — same
// Promise.allSettled tolerance real 404s get), and caches under its own key
// so it never collides with the poe1 index.
mockFetchResponses = {
  "poe2/api/economy/leagues": [{ id: "Runes of Aldur" }],
  "poe2/api/economy/exchange/current/overview": { core: { primary: "divine", rates: { chaos: 11.3 } } },
  // Every PoE2 category gets a response (even if empty) so this exercises a
  // clean full fetch, not the one-category-404-tolerated path — that
  // tolerance is real (Promise.allSettled) but isn't what this test is for.
  "type=UniqueWeapons": { lines: [{ name: "Quill Rain", baseType: "Runeforged Shortbow", primaryValue: 3, listingCount: 52, detailsId: "quill-rain-runeforged-shortbow" }] },
  "type=UniqueArmours": { lines: [] },
  "type=UniqueAccessories": { lines: [] },
  "type=UniqueFlasks": { lines: [] },
  "type=UniqueCharms": { lines: [] },
  "type=UniqueJewels": { lines: [] },
  "type=UniqueSanctumRelics": { lines: [] },
  "type=UniqueTablets": { lines: [] },
};
const poe2Index = await sandbox.getItemPriceIndex("poe2");
check("poe2 index resolves its own current league", poe2Index.league === "Runes of Aldur");
check("poe2 index converts the one mocked category's primaryValue to chaos", poe2Index.items.find((i) => i.name === "Quill Rain")?.chaosValue === 3 * 11.3);
check("poe2 index cached under its own key, separate from poe1's", "itemPrices_poe2" in store && !("itemPrices_poe1" in store));

console.log("\n== rate-limit headers (service worker) ==");
const searchHeaders = [
  { name: "X-Rate-Limit-Policy", value: "trade-search-request-limit" },
  { name: "X-Rate-Limit-Rules", value: "Ip,Account" },
  { name: "X-Rate-Limit-Ip", value: "3:5:60,8:10:120" },
  { name: "X-Rate-Limit-Ip-State", value: "1:5:0,7:10:0" },
  { name: "X-Rate-Limit-Account", value: "15:60:300" },
  { name: "X-Rate-Limit-Account-State", value: "2:60:0" },
];
const rateReading = sandbox.parseRateLimitHeaders(searchHeaders);
check("parses policy and every rule's windows, case-insensitively",
  rateReading.policy === "trade-search-request-limit" && rateReading.entries.length === 3, JSON.stringify(rateReading));
check("pairs each window's max with its current count",
  rateReading.entries[1].maxCount === 8 && rateReading.entries[1].currentCount === 7 && rateReading.entries[1].period === 10);
check("no rate-limit headers -> null", sandbox.parseRateLimitHeaders([{ name: "content-type", value: "json" }]) === null);
check("being near a cap is not blocked", sandbox.blockedUntilFor(rateReading, 1000) === null);
const penalised = searchHeaders.map((h) =>
  h.name === "X-Rate-Limit-Ip-State" ? { ...h, value: "9:10:45,9:60:0" } : h);
check("a penalty the site reports counts as blocked",
  sandbox.blockedUntilFor(sandbox.parseRateLimitHeaders(penalised), 1000) === 1000 + 45 * 1000);

store = {};
headersListener({ url: "https://www.pathofexile.com/api/trade2/search/poe2/Standard", responseHeaders: searchHeaders });
headersListener({
  url: "https://www.pathofexile.com/api/trade2/fetch/abc,def?query=xyz",
  responseHeaders: [
    { name: "x-rate-limit-policy", value: "trade-fetch-request-limit" },
    { name: "x-rate-limit-rules", value: "Ip" },
    { name: "x-rate-limit-ip", value: "12:4:10" },
    { name: "x-rate-limit-ip-state", value: "1:4:0" },
  ],
});
headersListener({ url: "https://www.pathofexile.com/api/trade2/data/stats", responseHeaders: searchHeaders });
await new Promise((r) => setTimeout(r, 20));
check("search and fetch readings both land, neither overwrites the other",
  store.tradeRateState?.search?.policy === "trade-search-request-limit" &&
  store.tradeRateState?.fetch?.policy === "trade-fetch-request-limit", JSON.stringify(store.tradeRateState));
check("a near-cap search reading sets no cooldown", !("tradeSearchCooldown" in store));
check("a fetch reading under its cap leaves the fetch cooldown alone", !("tradeFetchCooldown" in store));

const refused = (responseHeaders) => headersListener({
  url: "https://pathofexile2.com/api/trade/search/poe2/Standard/abc", statusCode: 429, responseHeaders,
});
const blockedFor = () => Math.round((store.tradeBlockedUntil - Date.now()) / 1000);
store = {};
headersListener({ url: "https://www.pathofexile.com/api/trade2/search/poe2/Standard", statusCode: 200, responseHeaders: searchHeaders });
await new Promise((r) => setTimeout(r, 20));
check("an accepted request blocks no links", !("tradeBlockedUntil" in store));
refused([{ name: "Retry-After", value: "30" }]);
await new Promise((r) => setTimeout(r, 20));
check("a refused request blocks links for as long as it asks", blockedFor() === 30, String(blockedFor()));
refused([]);
await new Promise((r) => setTimeout(r, 20));
check("a refusal that names no wait blocks links for a minute", blockedFor() === 60, String(blockedFor()));

/* ---- search from an equipped item (find.js) ---- */
const weaponBase = [["Physical Damage", "90-168"], ["Critical Hit Chance", "5%"], ["Attacks per Second", "1.05"]];
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "content", "anoint-data.js"), "utf8"), sandbox, { filename: "anoint-data.js" });
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "content", "find.js"), "utf8"), sandbox, { filename: "find.js" });
const find = sandbox.window.PH.find;
vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "content", "runeless.js"), "utf8"), sandbox, { filename: "runeless.js" });

/* ---- a listing's figures without its runes (runeless.js) ---- */
{
  const { without, verdict, asksOf } = sandbox.window.PH.runeless;
  const is = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
  const mace = { figures: { dps: 682.96, pdps: 682.96 }, aps: 0.79, quality: 20, corrupted: true,
    own: ["723% increased Physical Damage", "35% reduced Attack Speed"], runes: ["40% increased Physical Damage", "Bonded: 40% increased effect of Fully Broken Armour"] };
  is("runes' physical damage comes out of the same sum as the item's own", without(mace), { pdps: 651, dps: 651 });
  is("only the figure a search has a minimum for is stated, and marked where it falls short",
    verdict(without(mace), { pdps: 682 }), [{ key: "pdps", value: 651, min: 682 }]);
  is("one that still meets the minimum is not marked", verdict(without(mace), { pdps: 651 }), [{ key: "pdps", value: 651, min: null }]);
  is("with no minimum one figure sums the item up", verdict(without(mace), {}), [{ key: "pdps", value: 651, min: null }]);
  const bow = { figures: { dps: 453.32, pdps: 110.68, edps: 342.63 }, aps: 1.41, quality: 6, own: [], runes: ["Adds 2 to 60 Lightning Damage"] };
  is("damage runes add comes off its own kind and the total", without(bow), { edps: 299, dps: 410 });
  is("a mixed weapon is summed up by its total", verdict(without(bow), {}), [{ key: "dps", value: 410, min: null }]);
  is("runes' attack speed counts beside a slower item's", without({ figures: { dps: 600, pdps: 600 }, aps: 0.75,
    own: ["35% reduced Attack Speed"], runes: ["10% increased Attack Speed"] }), { pdps: 520, dps: 520 });
  is("the speed left without runes is the two decimals the site states", [[660.4, 1.27, 10], [647.28, 1.24, 8]].map(([dps, aps, by]) =>
    without({ figures: { dps, pdps: dps }, aps, own: [], runes: [`${by}% increased Attack Speed`] }).pdps), [598, 600]);
  is("chaos damage from runes comes off the total alone", without({ figures: { dps: 460.92, pdps: 141.45, edps: 222.87 }, aps: 1.38, quality: 20,
    own: [], runes: ["Adds 19 to 29 Chaos damage"] }), { dps: 428 });
  const robe = { figures: { ar: 0, es: 655 }, quality: 20, corrupted: true, own: ["84% increased Energy Shield", "+77 to maximum Energy Shield"],
    runes: ["36% increased Armour, Evasion and Energy Shield"] };
  is("defenses are worked out the same way, and only those the item has", without(robe), { es: 548 });
  is("runes that raise no figure say nothing", without({ ...mace, runes: ["18% increased Mana Regeneration Rate"] }), {});
  is("a search's minimums are read, but not of a group switched off", [
    asksOf({ filters: { equipment_filters: { filters: { pdps: { min: 600 }, crit: { min: 5 }, es: { max: 9 } } } } }),
    asksOf({ filters: { equipment_filters: { disabled: true, filters: { pdps: { min: 600 } } } } }), asksOf(null)], [{ pdps: 600 }, {}, {}]);
}

/* ---- roll ranges and tiers against PoEDB's modifiers ---- */
const mod = (family, level, ...lines) => ({ section: "normal", affix: family === "Fire" ? "Suffix" : "Prefix", family, level, lines });
const mods = [mod("Life", 65, "+(160-179) to maximum Life"), mod("Life", 33, "+(60-79) to maximum Life"),
  mod("Defence", 60, "(27-42)% increased Armour and Evasion"),
  mod("DefenceLife", 78, "(39-42)% increased Armour and Evasion", "+(42-49) to maximum Life"),
  mod("Fire", 1, "+(6-10)% to Fire Resistance")];
const affix = (text, group = "Prefix", first = true) => ({ group, text, origin: "", first });
const rolledTo = (rows, options) => {
  const got = find.rollsOf(rows, mods, options);
  return rows.map((row) => (got.get(row) ? `${got.get(row).ranges.join(" ")} T${got.get(row).tier}` : "-")).join(" | ");
};
check("a lone roll takes its range and tier", rolledTo([affix("+170 to maximum Life")]) === "(160-179) T1", rolledTo([affix("+170 to maximum Life")]));
check("another site's range does not pick the tier", rolledTo([affix("+70(160-179) to maximum Life")]) === "(60-79) T2", rolledTo([affix("+70(160-179) to maximum Life")]));
const summed = [affix("39% increased Armour and Evasion"), affix("+220 to maximum Life")];
check("lines a hybrid could have shared are left without", rolledTo(summed) === "- | -", rolledTo(summed));
const grouped = [affix("39% increased Armour and Evasion"), affix("+48 to maximum Life", "Prefix", false), affix("+170 to maximum Life")];
check("a hybrid listed as one leaves the other line its own", rolledTo(grouped) === "(39-42) T1 | (42-49) T1 | (160-179) T1", rolledTo(grouped));
const apart = [affix("39% increased Armour and Evasion"), affix("+48 to maximum Life")];
check("two loose lines are not guessed to be one hybrid", rolledTo(apart) === "- | -", rolledTo(apart));
const penalty = [affix("-10% to Fire Resistance", "Suffix")];
check("a penalty is not read as a bonus", rolledTo(penalty) === "-", rolledTo(penalty));
check("a figure raised past its roll is left without", rolledTo([affix("+170 to maximum Life")], { raised: () => true }) === "-");
/* A plain copy names no prefix or suffix: PoEDB gives the side, from the
   wording alone where the figure is past every tier. */
PH.browserAPI.runtime.sendMessage = async () => ({ ok: true, mods });
const plain = { rarity: "rare", itemText: ["Item Class: Rings", "Rarity: Rare", "Doom Loop", "Ruby Ring", "--------",
  "Item Level: 80", "--------", "+500 to maximum Life", "+8% to Fire Resistance"].join("\n"),
  mods: [{ text: "+500 to maximum Life", kind: "explicit", value: 500 }, { text: "+8% to Fire Resistance", kind: "explicit", value: 8 }] };
const sided = await find.withAffixes(plain);
const codes = sided.mods.map((m) => `${m.affix?.type} ${m.affix?.code}`).join(", ");
check("a plain copy's modifiers take their side and tier from PoEDB", codes === "prefix , suffix S1", codes);
check("the stored item is left as it was", !plain.mods[0].affix && !plain.mods[1].affix);
/* A source that names no prefix or suffix lists a hybrid's lines apart. */
const affixMod = (affix, family, level, ...lines) => ({ section: "normal", affix, family, level, lines });
const joinPool = [affixMod("Prefix", "Move", 82, "(30-35)% increased Movement Speed"),
  affixMod("Prefix", "Slow", 70, "(30-32)% increased Movement Speed", "(21-25)% reduced Slowing Potency of Debuffs on You"),
  affixMod("Prefix", "Shield", 60, "(30-40)% increased Energy Shield"),
  affixMod("Prefix", "ShieldStun", 60, "(33-38)% increased Energy Shield", "+(64-94) to Stun Threshold"),
  affixMod("Suffix", "Stun", 70, "+(50-100) to Stun Threshold"),
  affixMod("Prefix", "Life", 60, "+(400-600) to maximum Life"), affixMod("Prefix", "Mana", 60, "+(90-120) to maximum Mana"),
  affixMod("Suffix", "Cold", 60, "+(6-10)% to Cold Resistance"), affixMod("Suffix", "Fire", 60, "+(6-10)% to Fire Resistance"),
  affixMod("Suffix", "Light", 60, "+(6-10)% to Lightning Resistance"),
  affixMod("Prefix", "Phys", 60, "(40-60)% increased Physical Damage"),
  affixMod("Suffix", "Odd", 10, "(40-60)% increased Physical Damage", "+(1-5) to Strength"),
  { ...affixMod("Suffix", "Rarity", 65, "(10-20)% increased Rarity of Items found"), section: "desecrated" }];
PH.browserAPI.runtime.sendMessage = async () => ({ ok: true, mods: joinPool });
const amuletCopy = (lines, above = []) => ({ rarity: "rare", itemText: ["Item Class: Amulets", "Rarity: Rare", "Doom Loop", "Gold Amulet",
  "--------", ...above.flatMap((line) => [line, "--------"]), "Item Level: 80", "--------", ...lines].join("\n"),
  mods: lines.filter((line) => !/allowed$/.test(line)).map((text) => ({ text, kind: "explicit", value: 1 })) });
const sidesTold = async (lines, above) => (await find.withAffixes(amuletCopy(lines, above))).mods
  .map((m) => m.affix?.code || m.affix?.type || "-").join(" ");
const shielded = ["36% increased Energy Shield", "+94 to Stun Threshold", "+500 to maximum Life", "+100 to maximum Mana",
  "+8% to Cold Resistance", "+8% to Fire Resistance"];
for (const [name, lines, expected, above] of [
  ["a line only a hybrid gives is joined to its other", ["32% increased Movement Speed", "22% reduced Slowing Potency of Debuffs on You"], "P1 P1"],
  ["lines past the item's cap are joined as the hybrid", [...shielded, "+8% to Lightning Resistance"], "P1 P1 P1 P1 S1 S1 S1"],
  ["a reading that fits either way is not guessed", shielded, "prefix - P1 P1 S1 S1"],
  ["a line that adds a suffix raises the cap", [...shielded, "+8% to Lightning Resistance", "+1 Suffix Modifier allowed"], "prefix - P1 P1 S1 S1 S1"],
  ["a hybrid whose other line is absent gives no side", ["90% increased Physical Damage"], "prefix"],
  ["a figure catalyst quality raised takes its rolled tier", ["+700 to maximum Life"], "P1", ["Quality (Life Modifiers): +20%"]],
  ["a modifier with no ordinary tiers counts its own", ["15% increased Rarity of Items found"], "S1"],
]) {
  const got = await sidesTold(lines, above);
  check(name, got === expected, got);
}
const built = { ...amuletCopy(["+700 to maximum Life"], ["Quality (Life Modifiers): +20%"]), sourceId: "build:k:Amulet:x" };
const unread = (await find.withAffixes(built)).mods[0].affix;
check("a filed build item's figure is not divided again", unread?.code !== "P1", unread?.code);
delete PH.browserAPI.runtime.sendMessage;
const skills = find.parseItem("Rarity: Rare\nDoom Shell\nVile Robe\nImplicits: 1\nGrants Skill: Raise Shield\n{fractured}Grants Skill: Heart of Ice\nGrants Skill: Level (1-20) Rend").mods;
check("a skill a modifier grants is that modifier, not the item's granted skill",
  skills.map((m) => m.type).join(" ") === "skill explicit skill", skills);
const coded = find.parseItem("Rarity: Rare\nDoom Bite\nChiming Staff\nImplicits: 1\n{rune}Adds fire\n+3 to Level of all Spell Skills");
check("a build code's item has its base without dividers", coded.base === "Chiming Staff" && coded.name === "Doom Bite", coded);
const replacedPiece = find.wornListing({ slot: "Helmet", cls: "helmet", base: "Vile Cap", name: "Doom Bite", art: null,
  card: { lines: [] }, text: "Rarity: Rare\nDoom Bite\nVile Cap\nItem Level: 80\nSockets: S\nRune: Iron Rune\nImplicits: 1\n{enchant}{rune}10% increased Armour\n{range:0.5}+(30-50) to maximum Life" }, "b");
const reread = find.parseClipboard(replacedPiece.itemText);
const solvedPiece = find.wornListing({ slot: "Helmet", cls: "helmet", name: "Doom Bite", card: { lines: [] },
  text: "Item Class: Helmets\nRarity: Rare\nDoom Bite\nVile Cap\n--------\nItem Level: 80\n--------\n{ Modifiers }\n+40 to maximum Life" }, "b");
const polished = find.wornListing({ slot: "Amulet", cls: "amulet", name: "Doom Loop", card: { lines: [] },
  text: "Item Class: Amulets\nRarity: Rare\nDoom Loop\nGold Amulet\n--------\nItem Level: 80\n--------\n{ Modifiers }\n+85 to maximum Life" }, "b",
[{ line: "+102 to maximum life", affix: { type: "prefix", code: "P4" }, range: null }]);
check("a line quality raised on the card still files its code", polished.mods[0].affix?.code === "P4", polished.mods[0]);
check("a replaced piece read from Solved Exile keeps its name, base and modifiers",
  solvedPiece.rarity === "rare" && solvedPiece.name === "Doom Bite" && solvedPiece.type === "Vile Cap" && solvedPiece.mods.length === 1, solvedPiece);
check("a build code's rune is kept as a rune, and its range as the figure rolled",
  /10% increased Armour \(rune\)/.test(replacedPiece.itemText) && replacedPiece.mods.at(-1).text === "+40 to maximum Life", replacedPiece);
check("a replaced piece from a build code reads back as a saved item",
  reread.item.base === "Vile Cap" && reread.item.mods.map((m) => m.text).join("|") === "10% increased Armour|+40 to maximum Life"
    && /^Rune: Iron Rune$/m.test(replacedPiece.itemText), { text: replacedPiece.itemText, mods: reread.item.mods });
{
  /* Solved Exile's copy of an item: dividers, a count of implicits, no headings. */
  const copy = ["Rarity: Rare", "Grim Shell", "Vile Robe", "--------", "Energy Shield: 210", "LevelReq: 65", "Item Level: 80", "Implicits: 1", "--------",
    "{range:0.5}+(10-20) to Spirit", "--------", "{range:0.5}+(30-50) to maximum Life", "{range:1}+(20-30)% to Fire Resistance"].join("\n");
  const mods = [{ group: "implicit", text: "+15 to Spirit" }, { group: "prefix", text: "+40 to maximum Life" }, { group: "suffix", text: "+30% to Fire Resistance" }];
  const filed = find.wornListing({ slot: "Body Armour", name: "Grim Shell", cls: "body armour", card: { lines: [], mods }, text: copy }, "b");
  const groups = (listing) => find.parseClipboard(find.cardText(listing)).rows.map((row) => row.group).join();
  check("a piece filed from Solved Exile keeps its copy and reads with headings, ranges and figures",
    filed.itemText === copy && groups(filed) === "implicit,Prefix,Suffix" && /\(10-20\)/.test(find.cardText(filed))
      && /^Item Class: Body Armour$/m.test(find.cardText(filed)) && /^Energy Shield: 210/m.test(find.cardText(filed)), find.cardText(filed));
  const { cardText: kept, ...older } = filed;
  check("one filed before that text was kept still reads with headings and figures",
    Boolean(kept) && groups(older) === "implicit,Prefix,Suffix" && /^Energy Shield: 210$/m.test(find.cardText(older)), find.cardText(older));
  const unique = find.wornListing({ slot: "Body Armour", name: "Coat", cls: "body armour", card: { lines: [] },
    text: "Rarity: Unique\nCoat\nVile Robe\nEvasion: 300\nImplicits: 0\n{range:1}(90-125)% increased Armour" }, "b");
  check("a unique filed from a build code reads with its ranges and figures",
    /125\(90-125\)% increased Armour/.test(find.cardText(unique)) && /^Evasion Rating: 300/m.test(find.cardText(unique)), find.cardText(unique));
  const focus = find.wornListing({ slot: "Off Hand", name: "Doom Core", cls: "focus", card: { lines: [] },
    text: "Rarity: Rare\nDoom Core\nTwig Focus\nImplicits: 0\n+40 to maximum Life" }, "b");
  check("a focus is still called a focus", /^Item Class: Focus$/m.test(find.cardText(focus)), find.cardText(focus));
}
const ring = find.parseItem([
  "Rarity: Rare", "Plague Loop", "Pearl Ring", "--------", "Item Level: 80", "Implicits: 1", "--------",
  "7% increased Cast Speed", "--------",
  "{tags:chaos}{fractured}+12% to Chaos Resistance",
  "{tags:cold}Adds 10 to 17 Cold damage to Attacks",
  "{tags:fire}+20% to Fire Resistance",
  "+10% to all Elemental Resistances",
  '{enchant}{rune}{stats:{"a":1}}5% to Fire Resistance',
].join("\n"));
check("an item's name and base are read", ring.name === "Plague Loop" && ring.base === "Pearl Ring");
check("runes, sources and implicits are marked", ring.mods.length === 6 && ring.mods[0].type === "implicit"
  && ring.mods[1].origin === "fractured" && ring.mods[5].type === "augment", JSON.stringify(ring.mods));
const index = find.statIndex([
  { id: "pseudo", entries: [{ id: "pseudo.ele", text: "+#% total Elemental Resistance" }, { id: "pseudo.chaos", text: "+#% total to Chaos Resistance" }] },
  { id: "explicit", entries: [{ id: "explicit.cold", text: "Adds # to # Cold damage to Attacks" }] },
  { id: "fractured", entries: [{ id: "fractured.cold", text: "Adds # to # Cold damage to Attacks" }] },
]);
{
  const jewels = find.statIndex([{ id: "explicit", entries: [{ id: "explicit.move", text: "#% increased Movement Speed" }] }]);
  const gem = { rarity: "Unique", name: "Heart of the Well", base: "Diamond", mods: [{ text: "(1-2)% increased Movement Speed", type: "explicit", roll: 1 }] };
  const bare = find.filtersFor(gem, jewels);
  const dex = find.statIndex([{ id: "implicit", entries: [{ id: "implicit.dex", text: "# to Dexterity" }] },
    { id: "explicit", entries: [{ id: "explicit.dex", text: "# to Dexterity" }] }]);
  const line = (value, range) => [["+" + value, "#88f"], [range, "#777", true], [" to Dexterity", "#88f"]];
  const alike = find.filtersFor({ rarity: "Unique", name: "Sigil", base: "Jade Amulet", mods: [
    { text: "+(10-15) to Dexterity", type: "implicit", roll: 0 }, { text: "+(5-15) to Dexterity", type: "explicit", roll: 1 }] },
  dex, { lines: [line(10, "(10-15)"), line(18, "(5-15)")] }).filters;
  check("two modifiers that read alike keep their own rolls and ranges",
    alike.map((f) => `${f.label} ${f.low}-${f.high}`).join(" | ") === "+10 to Dexterity 10-15 | +18 to Dexterity 5-15", JSON.stringify(alike));
  const bareLine = [["+9 to Dexterity", "#88f"]];
  const lone = find.filtersFor({ rarity: "Unique", name: "Sigil", base: "Jade Amulet", mods: [
    { text: "+(10-15) to Dexterity", type: "implicit", roll: 0 }, { text: "+(5-15) to Dexterity", type: "explicit", roll: 1 }] },
  dex, { lines: [bareLine, line(18, "(5-15)")] }).filters;
  check("a line without a range does not borrow the other modifier's",
    lone.map((f) => f.label).join(" | ") === "+10 to Dexterity | +18 to Dexterity", JSON.stringify(lone));
  check("a roll written as its range still finds its filter", bare.unmatched.length === 0 && bare.filters.length === 1, JSON.stringify(bare));
  const card = { lines: [[["2", "#88f"], ["(1-2)", "#777", true], ["% increased Movement Speed", "#88f"]]] };
  check("the card's roll is the one searched", find.filtersFor(gem, jewels, card).filters[0].value === 2);
}
{
  const none = find.statIndex([{ id: "explicit", entries: [{ id: "explicit.ward", text: "# to maximum Runic Ward" },
    { id: "explicit.rate", text: "#% increased Runic Ward Regeneration Rate" }, { id: "explicit.spirit", text: "# to Spirit" }] }]);
  const lines = (...text) => ({ lines: text.map((line) => [[line, "#88f"]]) });
  const figures = (got) => got.filters.filter((f) => f.equip).map((f) =>
    `${f.equip} ${f.value}${f.on ? " on" : ""}${f.hidden ? " hidden" : ""}${f.tag ? ` [${f.tag}]` : ""}`).join(" | ");
  const mace = (rarity, ...more) => [{ rarity, name: "Doom Crusher", base: "Massive Greathammer", cls: "Two Hand Mace", slot: "Weapon 1", mods: [] },
    lines("Quality: +0%", "Physical Damage: 400-600", ...more, "Critical Hit Chance: 5.00%", "Attacks per Second: 1.10")];
  const read = (rarity, ...more) => { const [item, card] = mace(rarity, ...more); return figures(find.filtersFor(item, none, card)); };
  const mixed = read("Rare", "Fire Damage: 100-200", "Cold Damage: 10-20");
  const kinds = ["Heavy Crude Bow of Skill", "Warpick", "Greatmace", "Runic Fork", "Rotwood Oar", "Studded Crude Club of Shielding", "Gemini Shortbow", "Heavy Crossbow", "Sturdy Tower Shield of the Rainbow"]
    .map((base) => sandbox.classOf("Weapon 1", base)).join();
  check("a magic or plainly named weapon still has its class",
    kinds === "bow,one hand mace,two hand mace,wand,staff,one hand mace,bow,crossbow,shield", kinds);
  check("damage a second counts each element's own line", mixed.startsWith("dps 841 on [at 20% quality] | pdps 660 on"), mixed);
  check("only damage says it was counted at 20% quality", /aps 1\.1 \| crit 5$/.test(mixed), mixed);
  const single = read("Rare");
  check("a weapon of one damage asks for that kind alone", single.startsWith("pdps 660 on") && !/(^| )dps /.test(single), single);
  const unique = read("Unique", "Lightning Damage: 1-99");
  check("a unique's damage figures are shown, unticked", /^dps .*pdps .*edps /.test(unique) && !/ on|hidden/.test(unique), unique);
  check("elemental damage starts ticked from 15% of the total", / edps 181 on/.test(mixed), mixed);
  const little = read("Rare", "Fire Damage: 1-99");
  check("less elemental damage than that is shown, unticked", /edps 55( \||$)/.test(little) && !/hidden/.test(little), little);
  const adds = find.statIndex([{ id: "explicit", entries: [{ id: "explicit.fire", text: "Adds # to # Fire damage" },
    { id: "explicit.cold", text: "Adds # to # Cold damage" }, { id: "explicit.bolt", text: "Adds # to # Lightning damage" }] }]);
  const [both, joined] = mace("Rare", "Elemental Damage: 100-200, 10-20");
  both.mods = [{ text: "Adds 100 to 200 Fire Damage", type: "explicit" }, { text: "Adds 10 to 20 Cold Damage", type: "explicit" }];
  const elemental = find.filtersFor(both, adds, joined).filters.find((f) => f.equip === "edps");
  check("each element on a shared line is counted from its modifiers",
    elemental.damageKinds.map((e) => `${e.element} ${e.value}`).join() === "any 181,fire 165,cold 16", JSON.stringify(elemental.damageKinds));
  const groups = (element) => find.buildQuery({ filters: [{ ...elemental, damageKind: element, min: 100 }] }).stats.filter((g) => g.type === "not")
    .flatMap((g) => g.filters.map((f) => f.id)).join();
  check("asking for one element rules out the others", groups("fire") === "explicit.cold,explicit.bolt" && groups("any") === "", groups("fire"));
  {
    const words = ["Adds # to # % damage to Attacks", "#% increased % Damage", "Gain # % Things"];
    const index = find.statIndex([{ id: "explicit", entries: words.flatMap((word, n) => ["Fire", "Cold", "Lightning"].slice(0, n === 2 ? 1 : 3)
      .map((one) => ({ id: `explicit.${n}${one}`, text: word.replace(/%(?= )(?! increased)/, one) }))) }]);
    const worn = (rarity, ...texts) => find.filtersFor({ rarity, name: "Band", base: "Ring", cls: "Rings", slot: "Ring 1",
      mods: texts.map((text) => ({ text, type: "explicit" })) }, index, lines()).filters;
    const [cold, fire, percent, alone] = worn("Rare", "Adds 9 to 17 Cold damage to Attacks", "Adds 20 to 30 Fire damage to Attacks", "30% increased Cold Damage", "Gain 5 Fire Things");
    check("a modifier of one element can be asked for in any, and starts as its own",
      [cold, fire, percent].every((f) => f.anyElement?.length === 2 && f.ids.length === 1) && cold.damageKind === "cold" && cold.anyElement[0].ids.length === 3);
    check("but not one the site has for no other element, or a unique's",
      !alone.anyElement && !worn("Unique", "Adds 9 to 17 Cold damage to Attacks")[0].anyElement);
    const summed = find.filtersFor({ rarity: "Rare", name: "Band", base: "Ring", cls: "Rings", slot: "Ring 1", mods: [{ text: "+30% to Cold Resistance", type: "explicit" }] },
      find.statIndex([{ id: "explicit", entries: ["Fire", "Cold", "Lightning"].map((one) => ({ id: `explicit.${one}`, text: `+#% to ${one} Resistance` })) },
        { id: "pseudo", entries: [{ id: "pseudo.ele", text: "+#% total Elemental Resistance" }] }]), lines()).filters;
    check("a resistance's own row has the choice, its total doesn't, and each is remembered by its own filter",
      summed.map((f) => `${find.rowKey({ ...f, ids: f.anyElement?.[0].ids ?? f.ids })} ${f.anyElement?.length ?? 0}`).join() === "|total|pseudo.ele 0,|part|explicit.Cold 2",
      summed.map((f) => `${find.rowKey(f)} ${f.anyElement?.length ?? 0}`).join());
    const any = (f) => ({ ...f, damageKind: "any", ids: f.anyElement[0].ids, on: true });
    const asked = (...filters) => JSON.stringify(find.buildQuery({ filters }).stats.map((g) =>
      [g.type, g.value?.min ?? 0, g.filters.length, g.filters[0]?.value?.min ?? 0]));
    check("in any element it asks for one of the three", asked({ ...any(cold), min: 13 }) === '[["and",0,0,0],["count",1,3,13]]', asked({ ...any(cold), min: 13 }));
    check("two of the same element ask for one, as the item has no other",
      asked({ ...any(cold), min: 13 }, { ...any(cold), min: 20 }) === '[["and",0,0,0],["count",1,3,13]]');
    check("an element's damage rules out a modifier of another, in any element too, but no figure of the weapon's",
      [any(cold), cold, any(fire), { equip: "dps", ids: [] }].map((f) => find.clashes(f, cold.ids)).join() === "true,true,false,false");
    check("two of a kind ask for two such, at the looser number, one kept to its element included",
      asked({ ...any(cold), min: 13 }, { ...any(fire), min: 25 }) === '[["and",0,0,0],["count",2,3,13]]'
        && asked({ ...any(cold), min: 13 }, { ...fire, on: true, min: 25 }) === '[["and",0,1,25],["count",2,3,13]]');
  }
  const chest = { rarity: "Rare", name: "Doom Shell", base: "Full Plate", cls: "Body Armour", slot: "Body Armour", mods: [
    { text: "+120 to maximum Runic Ward", type: "explicit" }, { text: "25% increased Runic Ward Regeneration Rate", type: "explicit" },
    { text: "+45 to Spirit", type: "explicit" }] };
  const listed = (card) => find.filtersFor(chest, none, card).filters.filter((f) => !f.equip).map((f) => f.label).join(" | ");
  check("Runic Ward and Spirit modifiers are inside their totals",
    listed(lines("Runic Ward: 381", "Spirit: 45")) === "25% increased Runic Ward Regeneration Rate", listed(lines("Runic Ward: 381", "Spirit: 45")));
  check("with no total they stay by themselves", listed(lines()).split(" | ").length === 3, listed(lines()));
  const code = ["Rarity: Rare", "Torment Blunt", "Ironwood Greathammer", "Quality: 29", "Implicits: 2",
    "{enchant}{rune}36% increased Physical Damage", "{range:0.5}Causes (30-50)% increased Stun Buildup",
    "128% increased Physical Damage", "Adds 115 to 177 Fire Damage", "25% increased Attack Speed"].join("\n");
  const worked = find.damageFigures({ text: code, card: { lines: [] } }, weaponBase).join(" | ");
  check("a code weapon's damage is worked out from its base and modifiers",
    worked === "Physical Damage: 307-572 (augmented) | Fire Damage: 115-177 (augmented) | Critical Hit Chance: 5.00% | Attacks per Second: 1.31 (augmented)", worked);
  check("with no base figures there is no damage to state", find.damageFigures({ text: code, card: { lines: [] } }, []).length === 0);
  const page = '<div class="newItemPopup"><div class="property">Two Hand Maces</div><div class="property">Physical Damage: <span>90-168</span></div>'
    + '<div class="property">Critical Hit Chance: 5%</div><div class="property">Attacks per Second: 1.05</div><div class="property">Weapon Range: 1.5</div></div><div class="itemboximage"></div>';
  const parsed = JSON.stringify(sandbox.parseBaseWeapon(page));
  check("a weapon base's figures are read from its page", parsed === JSON.stringify(weaponBase), parsed);
  const filed = find.cardText({ itemText: "Item Class: Two Hand Maces\nRarity: Rare", stashText: code,
    damage: ["Physical Damage: 307-572 (augmented)", "Attacks per Second: 1.31 (augmented)"] });
  check("a filed code weapon's card states its damage", /Quality: \+29%[^]*Physical Damage: 307-572[^]*Attacks per Second: 1\.31/.test(filed), filed);
}
{
  const counted = find.statIndex([{ id: "pseudo", entries: [
    { id: "pseudo.ele", text: "+#% total Elemental Resistance" }, { id: "pseudo.count", text: "# total Elemental Resistances" }] }]);
  const two = find.filtersFor({ rarity: "Rare", cls: "Ring", slot: "Ring 1",
    mods: ["+20% to Fire Resistance", "+18% to Fire and Cold Resistances"].map((text) => ({ text, type: "explicit" })) }, counted, { lines: [] });
  const count = two.filters.find((f) => f.ids[0] === "pseudo.count");
  check("the total comes with how many resistances make it up",
    count && count.min === 2 && count.max === null && count.on, JSON.stringify(two.filters));
}
{
  /* A charm from a build code, its properties after its modifiers. */
  const charm = ["Rarity: MAGIC", "Floral Ruby Charm of the Continuous", "Item Level: 38", "LevelReq: 12", "Implicits: 1",
    "Used when you take Fire damage from a Hit", "{prefix}Recover 41 Life when Used", "{suffix}34% increased Charges gained",
    "Lasts 3 Seconds", "Consumes 40 of 40 Charges on use", "Currently has 40 Charges", "+25% to Fire Resistance", "Corrupted"].join("\n");
  const read = find.parseItem(charm).mods.map((m) => m.text);
  check("a charm's own properties are not its modifiers", read.length === 3 && read[2] === "34% increased Charges gained", read.join("; "));
  const laid = find.cardText({ itemText: "Item Class: Charms\nRarity: Magic", stashText: charm });
  const blocks = laid.split("\n--------\n");
  check("its card and copy have them among its properties", /^Lasts 3 Seconds\nConsumes 40 of 40[^]*\+25% to Fire Resistance/.test(blocks[1])
    && laid.split("+25% to Fire Resistance").length === 2 && /Corrupted$/.test(laid), laid);
}
{
  /* A rare with two or more damage modifiers of one kind starts with those and its life. */
  const words = ["#% increased Spell Damage", "#% increased Fire Damage", "#% increased Cast Speed", "#% increased Attack Speed", "Adds # to # Fire damage to Attacks",
    "Minions deal #% increased Damage", "#% increased Rarity of Items found", "+# to maximum Life", "+#% to Fire Resistance"];
  const listed = find.statIndex([
    { id: "pseudo", entries: [["life", "+# total maximum Life"], ["ele", "+#% total Elemental Resistance"], ["count", "# total Elemental Resistances"]]
      .map(([id, text]) => ({ id: `pseudo.${id}`, text })) },
    { id: "explicit", entries: words.map((text, at) => ({ id: `explicit.${at}`, text })) }]);
  const starts = (cls, rarity, ...mods) => find.filtersFor({ rarity, cls, slot: cls, mods: mods.map((text) => ({ text, type: "explicit" })) }, listed, { lines: [] })
    .filters.filter((f) => f.on).map((f) => f.ids[0]).join(" ");
  const bulk = ["+100 to maximum Life", "+30% to Fire Resistance"];
  const usual = "pseudo.life pseudo.ele pseudo.count";
  const is = (name, got, want) => check(name, got === want, got);
  is("a caster ring starts with its damage and life, not its resistances",
    starts("Ring", "Rare", ...bulk, "30% increased Spell Damage", "38% increased Fire Damage", "17% increased Cast Speed", "10% increased Rarity of Items found"),
    "pseudo.life explicit.0 explicit.1 explicit.2");
  is("element damage goes with attacks on an attack ring", starts("Ring", "Rare", ...bulk, "38% increased Fire Damage", "9% increased Attack Speed"), "pseudo.life explicit.1 explicit.3");
  is("one damage modifier changes nothing", starts("Ring", "Rare", ...bulk, "17% increased Cast Speed"), usual);
  is("one for spells and one for attacks change nothing", starts("Ring", "Rare", ...bulk, "17% increased Cast Speed", "9% increased Attack Speed"), usual);
  is("a minion modifier does not count towards spells", starts("Ring", "Rare", ...bulk, "17% increased Cast Speed", "Minions deal 20% increased Damage"), usual);
  is("a unique keeps its own rule", starts("Ring", "Unique", "30% increased Spell Damage", "17% increased Cast Speed"), "explicit.0 explicit.2");
  is("a magic charm starts with its modifiers", starts("Charm", "Magic", "10% increased Rarity of Items found"), "explicit.6");
  is("and so does a magic flask, by its slot", find.filtersFor({ rarity: "MAGIC", slot: "Flask 1", mods: [{ text: "10% increased Rarity of Items found", type: "explicit" }] }, listed, { lines: [] })
    .filters.filter((f) => f.on).map((f) => f.ids[0]).join(" "), "explicit.6");
  is("a magic ring does not", starts("Ring", "Magic", "10% increased Rarity of Items found"), "");
  is("a jewel still starts with nothing ticked", starts("Jewel", "Rare", "30% increased Spell Damage", "17% increased Cast Speed"), "");
}
const made = find.filtersFor({ ...ring, cls: "Ring", slot: "Ring 1" }, index);
const ele = made.filters.find((f) => f.ids[0] === "pseudo.ele");
check("resistances add up into one total", ele && ele.value === 50 && ele.min === 45 && ele.on, JSON.stringify(made.filters));
const cold = made.filters.find((f) => f.ids[0] === "explicit.cold");
check("a damage range filters on its average, by the one filter for every source",
  cold && cold.value === 13.5 && cold.ids.join() === "explicit.cold", JSON.stringify(cold));
{
  /* The explicit filter counts the other kinds; only a modifier listed twice needs either of two. */
  const read = (entries, ...mods) => find.filtersFor({ rarity: "Rare", cls: "Ring", slot: "Ring 1", mods }, find.statIndex(entries), { lines: [] }).filters;
  const group = (id, ...stats) => ({ id, entries: stats.map(([stat, text]) => ({ id: `${id}.${stat}`, text })) });
  const cast = ["stat_1", "#% increased Cast Speed"];
  const kinds = ["explicit", "fractured", "desecrated", "crafted"].map((id) => group(id, cast));
  const one = read(kinds, { text: "9% increased Cast Speed", type: "explicit", origin: "fractured" });
  one[0].on = true;
  const query = find.buildQuery({ filters: one });
  check("a modifier of any kind is one line in one list", query.stats.length === 1 && query.stats[0].type === "and"
    && query.stats[0].filters[0].id === "explicit.stat_1", JSON.stringify(query.stats));
  const on = (cls, text, ...stats) => find.filtersFor({ rarity: "Magic", cls, slot: cls, mods: [{ text, type: "explicit" }] },
    find.statIndex([group("explicit", ...stats)]), { lines: [] }).filters.map((f) => f.ids.join()).join();
  const mana = [["stat_1", "Recover #% of maximum Mana on Kill"], ["stat_2", "Recover #% of maximum Mana on Kill (Jewel)"]];
  check("a jewel asks for the filter listed for jewels, other items for the plain one",
    on("jewel", "Recover 2% of maximum Mana on Kill", ...mana) === "explicit.stat_2"
    && on("ring", "Recover 2% of maximum Mana on Kill", ...mana) === "explicit.stat_1");
  const lasting = [["stat_1", "#% increased Duration (Charm)"], ["stat_2", "#% increased Duration (Flask)"]];
  check("a charm's and a flask's duration each have a filter",
    on("charm", "39% increased Duration", ...lasting) === "explicit.stat_1" && on("flask", "39% increased Duration", ...lasting) === "explicit.stat_2");
  check("a filter written for one finds the modifier written for several",
    on("wand", "The next 3 Fire Spells you cast are Boosted", ["stat_1", "The next # Fire Spell you cast is Boosted"]) === "explicit.stat_1");
  check("one with no explicit filter keeps its own", read([group("desecrated", cast)],
    { text: "9% increased Cast Speed", type: "explicit" })[0].ids.join() === "desecrated.stat_1");
  const twice = read([group("explicit", cast, ["stat_2", cast[1]]), group("fractured", cast, ["stat_2", cast[1]])],
    { text: "9% increased Cast Speed", type: "explicit" });
  twice[0].on = true;
  const either = find.buildQuery({ filters: twice }).stats;
  check("one the site lists twice asks for either", either.length === 2 && either[1].type === "count"
    && either[1].filters.map((f) => f.id).join() === "explicit.stat_1,explicit.stat_2", JSON.stringify(either));
}
{
  const listed = find.statIndex([
    { id: "pseudo", entries: [{ id: "pseudo.life", text: "+# total maximum Life" }, { id: "pseudo.str", text: "+# total to Strength" }] },
    { id: "explicit", entries: [{ id: "explicit.life", text: "# to maximum Life" }, { id: "explicit.str", text: "# to Strength" }] },
  ]);
  const both = find.filtersFor({
    rarity: "Rare", cls: "Ring", slot: "Ring 1",
    mods: ["+50 to maximum Life", "+20 to Strength"].map((text) => ({ text, type: "explicit" })),
  }, listed, { lines: [] });
  check("the modifiers behind a total are listed where it is",
    both.filters.map((f) => f.ids[0]).join() === "pseudo.life,explicit.life,pseudo.str,explicit.str", JSON.stringify(both));
  check("a total keeps the modifiers behind it for searching one by one",
    both.filters.filter((f) => f.part).map((f) => f.ids[0]).join() === "explicit.life,explicit.str"
    && both.filters.filter((f) => f.part).every((f) => !f.on && f.into.length === 1)
    && both.filters.filter((f) => f.total).length === 2, JSON.stringify(both));
}
check("a modifier with no filter is reported", made.unmatched.join() === "7% increased Cast Speed");
{
  /* What is socketed is priced by itself: it is neither searched nor counted. */
  const armour = find.statIndex([
    { id: "explicit", entries: [{ id: "explicit.armour", text: "#% increased Armour (Local)" }] },
    { id: "rune", entries: [{ id: "rune.armour", text: "#% increased Armour, Evasion and Energy Shield" }] },
  ]);
  const runed = find.filtersFor({ rarity: "Rare", cls: "Body Armour", slot: "Body Armour", mods: [
    { text: "20% increased Armour, Evasion and Energy Shield", type: "augment" },
    { text: "100% increased Armour", type: "explicit" }] }, armour, { lines: [[["Armour: 220", "#fff"]]] });
  const figure = runed.filters.find((x) => x.equip === "ar");
  check("a rune is not searched", runed.filters.length === 1 && !runed.unmatched.length, JSON.stringify(runed));
  check("a runed item's defences are asked without the runes", figure?.value === 240 && figure.tag === "at 20% quality, without runes",
    JSON.stringify(figure));
  const laid = find.parseClipboard(["Item Class: Body Armours", "Rarity: Rare", "Doom Shell", "Vile Coat", "--------",
    "Armour: 220", "--------", "Item Level: 80", "--------", "20% increased Armour, Evasion and Energy Shield (rune)", "--------",
    '{ Prefix Modifier "Stout" (Tier: 2) }', "100(90-110)% increased Armour", "--------", "Corrupted"].join("\n"));
  check("an item's rows leave out its runes and keep tiers and state",
    laid.rows.map((r) => `${r.group} ${r.tier ?? "-"} ${r.text}`).join("|") === "Prefix 2 100(90-110)% increased Armour"
      && laid.state.join() === "Corrupted", JSON.stringify([laid.rows, laid.state]));
}
cold.on = true;
const gearQuery = find.buildQuery({ filters: made.filters, category: "accessory.ring" });
check("only ticked filters are searched, in one list",
  gearQuery.stats.length === 1 && gearQuery.stats[0].filters.map((f) => f.id).join() === "pseudo.chaos,pseudo.ele,explicit.cold"
  && gearQuery.filters.type_filters.filters.category.option === "accessory.ring", JSON.stringify(gearQuery));

const wrapped = find.filtersFor({
  rarity: "Unique", cls: "Body Armour", slot: "Body Armour",
  mods: [
    { text: "Allies in your Presence gain added Attack Damage equal", type: "explicit" },
    { text: "to 12% of your main hand Weapon's damage", type: "explicit" },
    { text: "15% of Damage taken Recouped as Life", type: "enchant" },
  ],
}, find.statIndex([
  { id: "explicit", entries: [{ id: "explicit.allies", text: "Allies in your Presence gain added Attack Damage equal\nto #% of your main hand Weapon's damage" }] },
  { id: "enchant", entries: [{ id: "enchant.recoup", text: "#% of Damage taken Recouped as Life" }] },
]));
check("a modifier wrapped over two lines is one filter, and enchantments are offered",
  wrapped.filters.map((f) => f.ids[0]).join() === "explicit.allies,enchant.recoup"
  && wrapped.filters[1].tag === "enchant" && !wrapped.unmatched.length, JSON.stringify(wrapped));

{
  const is = (name, got, want) => check(name, got === want, got);
  const listed = [{ name: null, type: "Riveted Mitts" }, { name: null, type: "Runeforged Riveted Mitts" },
    { name: "Treefingers", type: "Riveted Mitts" }, { name: "Treefingers", type: "Runemastered Riveted Mitts" }, { name: "Other", type: "Riveted Mitts" }];
  const unique = (base, name = "Treefingers") => ({ rarity: "Unique", name, base });
  const rare = (base) => ({ rarity: "Rare", name: "Golem Fist", base });
  is("a unique's runic version is found by its name", find.runedBase(unique("Riveted Mitts"), listed), "Runemastered Riveted Mitts");
  is("one with none has none", find.runedBase(unique("Riveted Mitts", "Other"), listed), null);
  is("a runic item is its own", find.runedBase(unique("Runemastered Riveted Mitts"), []), "Runemastered Riveted Mitts");
  is("a rare's is its base's", find.runedBase(rare("Riveted Mitts"), listed), "Runeforged Riveted Mitts");
  const ask = (runed, item, by) => JSON.stringify(Object.values(find.runedQuery(runed, { item, option: "armour.gloves", version: find.runedBase(item, listed), ...by })));
  const mitts = unique("Runemastered Riveted Mitts");
  is("runic copies of a unique go by that base", ask(true, mitts, { byType: true }), '["Runemastered Riveted Mitts",null]');
  is("others by the ordinary one", ask(false, mitts, { byType: true }), '["Riveted Mitts",null]');
  is("and either by its name alone", ask(null, mitts, { byType: true }), "[null,null]");
  is("a unique with no runic version keeps its base", ask(null, unique("Riveted Mitts", "Other"), { byType: true }), '["Riveted Mitts",null]');
  is("rares by category go by Runic Ward", ask(true, rare("Riveted Mitts"), { byType: false }), "[null,true]");
  is("a weapon has none to go by", ask(true, rare("Runeforged Shortbow"), { byType: false, option: "weapon.bow" }), "[null,null]");
  const ward = (ward, on) => JSON.stringify(find.buildQuery({ ward, filters: on ? [{ equip: "ward", ids: [], on: true, min: 26 }] : [] }).filters?.equipment_filters?.filters.ward ?? null);
  is("runic asks for some ward", ward(true), '{"min":1}');
  is("a ward already asked for stands", ward(true, true), '{"min":26}');
  is("not runic asks for none", ward(false), '{"max":0}');
  is("either asks nothing", ward(null), "null");
  const extraOn = (cls, count) => find.socketsOf({ text: "", sockets: Array(count).fill({}) }, { cls })?.extra;
  is("two sockets are extra on a one-handed weapon, not on a two-handed one or body armour",
    [["One Hand Mace", 2], ["One Hand Mace", 1], ["Two Hand Mace", 2], ["Two Hand Mace", 3], ["Body Armour", 2], ["Body Armour", 3], ["Bow", 2], ["Talisman", 2], ["Gloves", 2], ["Ring", 1]]
      .map(([cls, n]) => extraOn(cls, n)).join(), "true,false,false,true,false,true,false,false,true,");
}

{
  const is = (label, got, want) => check(label, got === want, `${got} instead of ${want}`);
  const at = (value, under, capped = false) => { const b = find.bounds({ value, capped }, under); return capped ? b.max : b.min; };
  is("a minus lowers the minimum, a plus raises it and nothing leaves the roll itself",
    [10, 5, 0, -5, -10].map((under) => at(118, under)).join(), "106,112,118,124,130");
  is("each step moves a small roll the same way", [5, 0, -5].map((under) => at(7, under)).join(), "6,7,8");
  is("a number better lower loosens with a minus and tightens with a plus", [10, 0, -10].map((under) => at(40, under, true)).join(), "44,40,36");
  is("a negative number follows the same way", [10, -10].map((under) => at(-20, under)).join(), "-22,-18");
  is("skill levels and other small numbers stay whole", [10, -10].map((under) => at(4, under)).join(), "4,4");
}

const extra = find.buildQuery({ filters: [{ ids: ["a"], on: true, min: 9, max: 11 }], sockets: 2, corrupted: false });
check("bounds, rune sockets and corruption go into the search",
  extra.stats[0].filters[0].value.max === 11
  && extra.filters.equipment_filters.filters.rune_sockets.min === 2
  && extra.filters.misc_filters.filters.corrupted.option === "false", JSON.stringify(extra));

const card = { lines: [
  [["Armour: 110"]], [["Quality: +10%"]], null,
  [["40"], ["(30-50)", "", true], ["% reduced Presence Area of Effect"]],
  [["+60 to Spirit"]],
  [["Grants Skill: Level 16 Malice"]],
] };
const worn = find.filtersFor({
  rarity: "Unique", cls: "Body Armour", slot: "Body Armour",
  mods: [
    { text: "40% reduced Presence Area of Effect", type: "explicit" },
    { text: "+60 to Spirit", type: "explicit" },
    { text: "Grants Skill: Level 16 Malice", type: "skill" },
  ],
}, find.statIndex([
  { id: "explicit", entries: [{ id: "explicit.presence", text: "#% increased Presence Area of Effect" }, { id: "explicit.spirit", text: "# to Spirit" }] },
  { id: "skill", entries: [{ id: "skill.malice", text: "Grants Skill: Level # Malice" }] },
]), card, (line) => (line === "40% reduced presence area of effect" ? "T2" : undefined));
const by = (id) => worn.filters.find((f) => f.ids[0] === id);
{
  const stats = [["implicit.charm", "Has # Charm Slot"], ["implicit.arrow", "Bow Attacks fire # additional Arrows"]];
  const plural = find.filtersFor({
    rarity: "Unique", cls: "Belt", slot: "Belt",
    mods: ["Has 2 Charm Slots", "Bow Attacks fire an additional Arrow"].map((text) => ({ text, type: "implicit" })),
  }, find.statIndex([{ id: "implicit", entries: stats.map(([id, text]) => ({ id, text })) }]), { lines: [] });
  check("singular and plural wordings share a filter",
    plural.filters.map((f) => f.ids[0]).join() === "implicit.charm,implicit.arrow"
    && plural.filters[0].value === 2 && !plural.unmatched.length, JSON.stringify(plural));
}
{
  /* A figure that is always 100% is left out of the item's words. */
  const stats = find.statIndex([{ id: "explicit", entries: [
    { id: "explicit.es", text: "#% of Current Energy Shield also grants Elemental Damage reduction" },
    { id: "explicit.part", text: "#% of Damage taken Recouped as Life" }, { id: "explicit.exact", text: "Damage taken Recouped as Life" },
    { id: "explicit.first", text: "#% of Maximum Life" }, { id: "explicit.long", text: "Maximum Life also counts as Mana" }] }]);
  const text = "Current Energy Shield also grants Elemental Damage reduction";
  const read = (lines, versions, rarity = "Unique") => find.filtersFor({ rarity, cls: "Body Armour", slot: "Body Armour", base: "Arcane Raiment",
    mods: lines.map((line) => ({ text: line, type: "explicit" })) }, stats, { lines: [] }, undefined, versions);
  const silks = read([text], [{ base: "Arcane Raiment", lines: [text], implicits: [] }]);
  check("a line without its 100% finds its filter, both boxes at 100 and unticked on a unique",
    silks.unmatched.length === 0 && silks.filters[0].ids[0] === "explicit.es" && silks.filters[0].min === 100
    && silks.filters[0].max === 100 && !silks.filters[0].on, JSON.stringify(silks));
  check("a line listed as it is written keeps that filter",
    read(["Damage taken Recouped as Life"]).filters[0].ids[0] === "explicit.exact");
  const joined = read(["Maximum Life", "also counts as Mana"]);
  check("a wrapped line is joined before a figure is supposed",
    joined.filters.length === 1 && joined.filters[0].ids[0] === "explicit.long", JSON.stringify(joined));
  const halves = read(["Current Energy Shield also grants", "Elemental Damage reduction"]);
  check("a wrapped line without its 100% is joined too",
    halves.filters.length === 1 && halves.filters[0].min === 100, JSON.stringify(halves));
}
{
  /* What a base always has is no roll, on any rarity. */
  const stats = find.statIndex([{ id: "implicit", entries: [{ id: "implicit.charm", text: "Has # Charm Slot" },
    { id: "implicit.flask", text: "#% of Flask Recovery applied Instantly" }] }]);
  const built = sandbox.parseBaseImplicits('x newItemPopup NormalPopup <div class="implicitMod">Has <span class="mod-value">(1<span class="ndash">—</span>2)</span> Charm Slots</div>'
    + '<div class="implicitMod"><span class="mod-value">20</span>% of Flask Recovery applied Instantly</div> itemboximage');
  const belt = (versions) => find.filtersFor({ rarity: "Rare", cls: "Belt", slot: "Belt", base: "Utility Belt",
    mods: ["Has 1 Charm Slot", "20% of Flask Recovery applied Instantly"].map((text) => ({ text, type: "implicit" })) },
  stats, { lines: [] }, undefined, versions).filters.map((f) => [f.min, f.max].join("-")).join();
  const got = belt([{ base: "Utility Belt", lines: [], implicits: built }]);
  check("a base's fixed implicit fills both boxes and a rolled one its minimum", /^\d-,20-20$/.test(got), got);
  check("with nothing from PoEDB an implicit fills its minimum", belt([]).endsWith(",18-"), belt([]));
}
{
  const league = (name) => vm.runInContext(`leaguePath(${JSON.stringify(name)})`, sandbox);
  check("an import opens the trade page in the league kept",
    league("poe2/Runes of Aldur") === "poe2/Runes%20of%20Aldur" && league("Standard") === "poe2/Standard" && league("xbox/Standard") === "xbox/Standard");
  const were = store;
  const list = async (build, stored) => {
    store = stored;
    const got = await sandbox.openedInstead(build);
    return got.solvedKeptBuilds.map((b) => b.name).join();
  };
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `k${i}`, name: `k${i}` }));
  check("a build an import takes over from stays listed, with the one before it",
    await list({ id: "c", name: "C" }, { solvedPinnedBuild: { id: "b", name: "B" }, solvedPreviousPin: { id: "a", name: "A" } }) === "B,A");
  check("a full list drops its oldest, not the one just left",
    (await list({ id: "c", name: "C" }, { solvedPinnedBuild: { id: "b", name: "B" }, solvedKeptBuilds: many })).startsWith("B,k0,"));
  check("the build being opened is not listed as left, with or without ids",
    await list({ id: "b", name: "B" }, { solvedPinnedBuild: { id: "b", name: "B" }, solvedKeptBuilds: [{ name: "B" }, { name: "D", level: 3 }] }) === "D");
  store = were;
}
{
  /* The build on show in Solved Exile, whose own notes can lag behind it. */
  const bar = (name, active) => {
    sandbox.document = { querySelector: (at) => (at === ".desk-tb-name" && name ? { textContent: name } : null) };
    sandbox.sessionStorage = { getItem: () => (active ? JSON.stringify(active) : null) };
    return sandbox.readOpenBuild();
  };
  const [doc, session] = [sandbox.document, sandbox.sessionStorage];
  check("the note of the open build counts while it names the one on show",
    bar("Titan", { id: "t1", name: "Titan" }).id === "t1" && bar("Titan", { id: "t1" }).id === "t1");
  check("one still naming the build before it doesn't", bar("Titan", { id: "c1", name: "Chrono" }).id === null && bar("Titan", { id: "c1", name: "Chrono" }).name === "Titan");
  sandbox.document = doc;
  sandbox.sessionStorage = session;
  const were = { store, tabs: chrome.tabs.get };
  const own = Object.fromEntries(["readGear", "remoteCopies"].map((name) => [name, sandbox[name]]));
  chrome.tabs.get = async () => ({ id: 1, url: "https://app.solvedexile.com/poe2" });
  const brought = async (shown, open, builds) => {
    store = {};
    let read = null;
    chrome.scripting = { executeScript: async ({ func }) => [{ result: func.name === "readOpenBuild" ? { name: shown } : { builds, open } }] };
    Object.assign(sandbox, { remoteCopies: async () => ({ "code:x": { build: { id: null, name: "Monk" }, stale: true } }),
      readGear: async (_, found) => { read = found.id; return { items: [] }; } });
    const { name, error } = await sandbox.bringOpen(1);
    return error ?? `${name} ${read} ${Object.keys(store.solvedGear)}`;
  };
  const [chrono, titan] = [{ id: "cloud:c1", name: "Chrono", level: 96 }, { id: "cloud:t1", name: "Titan", level: 63 }];
  check("the build brought in is the one Solved Exile lists as open",
    await brought("Titan", titan, [titan, chrono]) === "Titan cloud:t1 cloud:t1");
  const unsaved = [await brought("Titan", null, [chrono]), await brought("Titan", null, [titan, chrono]), await brought("Titan", chrono, [chrono])];
  check("one that isn't saved is named, and none is brought in its place, not even its namesake",
    unsaved.every((said) => /^“Titan” isn't saved/.test(said)), unsaved.join());
  check("one whose id can't be told is kept where the panel looks for it",
    await brought("Titan", { ...titan, id: null }, [{ ...titan, id: null }, chrono]) === "Titan null Titan|63");
  check("an id that another build of the name has too is not believed",
    /^Several builds/.test(await brought("Titan", { ...titan, level: 90 }, [{ ...titan, level: 90 }, titan])));
  check("nor is either guessed at where neither has one",
    /^Several builds/.test(await brought("Titan", { ...titan, id: null, twin: true }, [{ ...titan, id: null, twin: true }, titan])));
  check("with no build on show there is none to bring", /^Open a build/.test(await brought(null, chrono, [chrono])));
  /* Where it leaves the person. */
  const went = async (tabs, active = true) => {
    const seen = [];
    chrome.tabs.get = async () => ({ id: 1, url: "https://app.solvedexile.com/poe2", active });
    chrome.tabs.query = async () => tabs;
    chrome.tabs.update = async (id) => { seen.push(`to ${id}`); };
    chrome.tabs.create = async ({ url }) => { seen.push(`new ${new URL(url).pathname}`); return { id: 9 }; };
    chrome.tabs.sendMessage = async (id, { state }) => { seen.push(`${state} ${id}`); return true; };
    chrome.windows = { update: async () => {} };
    await brought("Titan", titan, [titan]);
    await new Promise((done) => setTimeout(done, 5));
    return seen.join(", ");
  };
  const at = (id, url, lastAccessed) => ({ id, url, lastAccessed, windowId: 1 });
  check("then the PoE 2 trade page last looked at comes forward",
    await went([at(2, "https://pathofexile2.com/trade/search/poe2/A", 5), at(3, "https://www.pathofexile.com/trade/search/B", 9), at(4, "https://pathofexile2.com/trade/search/poe2/C", 7)])
      === "to 4, brought 4");
  const opened = await went([at(3, "https://www.pathofexile.com/trade/search/B", 9)]);
  check("or a new one opens where none is", /^new \/trade.*ready 9$/.test(opened), opened);
  check("and nobody who has left Solved Exile is pulled away", await went([at(2, "https://pathofexile2.com/trade", 5)], false) === "");
  for (const name of ["query", "update", "create", "sendMessage"]) delete chrome.tabs[name];
  delete chrome.windows;
  Object.assign(sandbox, own);
  chrome.tabs.get = were.tabs;
  delete chrome.scripting;
  store = were.store;
}
{
  const legacy = find.filtersFor({
    rarity: "Unique", cls: "Belt", slot: "Belt",
    mods: [1, 2].map(() => ({ text: "Legacy of Basalt", type: "explicit" })),
  }, find.statIndex([{ id: "explicit", entries: [{ id: "explicit.basalt", text: "Legacy of Basalt" }] }]), { lines: [] });
  legacy.filters.forEach((f) => { f.on = true; });
  const asked = find.buildQuery({ filters: legacy.filters });
  check("copies of a modifier make one filter asking for that many",
    legacy.filters.length === 1 && legacy.filters[0].copies === 2
    && asked.stats[1]?.type === "weight" && asked.stats[1].value.min === 2 && asked.stats[1].value.max === 2
    && asked.stats[0].filters.length === 0, JSON.stringify(asked));
  legacy.filters[0].min = legacy.filters[0].max = 1;
  const one = find.buildQuery({ filters: legacy.filters }).stats[1];
  check("the number of copies asked for can be changed",
    one.value.min === 1 && one.value.max === 1, JSON.stringify(one));
}
{
  const index = find.statIndex([{ id: "enchant", entries: [{ id: "enchant.stat_1|5", text: "Allocates Sharpened Storm" }] },
    { id: "explicit", entries: [{ id: "explicit.stat_2", text: "# to Level of all Cold Skills" },
      { id: "explicit.stat_3", text: "# to Level of all Skills" }, { id: "explicit.stat_4", text: "Cannot be Shocked" },
      { id: "explicit.stat_5|1", text: "Remembrancing # deeds by the line of Vorana" }] }]);
  const copy = (base, versions, ...mods) => find.filtersFor({ rarity: "Unique", cls: "Jewel", slot: "Jewel", base,
    mods: mods.map(([text, type = "explicit"]) => ({ text, type })) }, index, null, undefined, versions).filters;
  const ticked = (filters) => filters.map((f) => f.on && !f.hidden).join();
  const page = [{ base: "Diamond", lines: ["Allocates Passive Skill", "+(1-3) to Level of all Skills", "Cannot be Shocked"] }];
  const own = copy("Diamond", page, ["Allocates Sharpened Storm", "enchant"], ["+3 to Level of all Cold Skills"], ["Cannot be Shocked"]);
  check("a unique's own modifiers start ticked only where copies differ",
    ticked(own) === "true,true,false", JSON.stringify(own));
  const rolled = [{ base: "Diamond", lines: ["+(1-3) to Level of all Skills", "Cannot be Shocked"], implicits: ["(15-20)% increased Cooldown Recovery Rate"] },
    { base: "Diamond", lines: ["+(1-3) to Level of all Skills", "Cannot be Shocked"], implicits: ["(15-20)% increased Cooldown Recovery Rate"] }];
  check("a number PoEDB gives a range starts ticked",
    ticked(copy("Diamond", rolled, ["+2 to Level of all Skills"])) === "true");
  check("a unique with nothing from PoEDB or the item to go by starts with its own ticked",
    ticked(copy("Diamond", [], ["Cannot be Shocked"])) === "true");
  check("a modifier that not every version has starts ticked",
    ticked(copy("Diamond", [rolled[0], { base: "Diamond", lines: ["+(1-3) to Level of all Skills"], implicits: [] }], ["Cannot be Shocked"])) === "true");
  check("an anointment is not the unique's own",
    ticked(copy("Diamond", [{ base: "Diamond", lines: ["Cannot be Shocked"] }], ["Allocates Sharpened Storm", "enchant"])) === "false");
  const two = [{ base: "Ruby", lines: ["Cannot be Shocked"] }, { base: "Emerald", lines: ["+(1-3) to Level of all Skills"] }];
  check("a page covering several items is read by base", find.versionsOn(two, "Emerald").length === 1
    && find.versionsOn(two, "Sapphire").length === 0 && find.versionsOn(two, "Ruby")[0].lines[0] === "Cannot be Shocked");
  const seeded = copy("Diamond", [], ["Remembrancing 1234 deeds by the line of Vorana"]);
  check("a choice is ticked without the page, and its number sets no minimum",
    seeded[0].on && seeded[0].min === null && seeded[0].max === null, JSON.stringify(seeded));
  const versions = [{ base: "Diamond", lines: ["Cannot be Shocked", "+(1-3) to Level of all Skills"] },
    { base: "Diamond", lines: ["+(1-3) to Level of all Skills"] }];
  const flavored = find.filtersFor({ rarity: "Unique", cls: "Jewel", slot: "Jewel", base: "Diamond",
    mods: [{ text: "Make sure you are better.", type: "explicit" }] }, index, null, undefined, versions);
  check("a unique's flavor text is not reported as a modifier without a filter",
    flavored.unmatched.length === 0, JSON.stringify(flavored.unmatched));
  check("an allocation written with empty brackets is read without them",
    find.parseItem("Rarity: UNIQUE\nMegalomaniac\nDiamond\nImplicits: 1\n{enchant}Allocates Sharpened Storm()")
      .mods[0].text === "Allocates Sharpened Storm");
  const levels = find.statIndex([{ id: "explicit", entries: [{ id: "explicit.stat_6|1", text: "+# to Level of all Cold Skills" }] }]);
  const prism = find.filtersFor({ rarity: "Unique", cls: "Jewel", slot: "Jewel", base: "Sapphire",
    mods: [{ text: "+3 to Level of all Cold Skills", type: "explicit" }] }, levels).filters[0];
  check("a skill level picked from a list still asks for at least that level",
    prism.on && !prism.open && prism.min === 3, JSON.stringify(prism));
  const popup = (base, extra) => `<div class="newItemPopup UniquePopup"><div class="itemName typeLine"> <span class="lc">${base}</span></div>`
    + `<div class="explicitMod">Cannot be Shocked</div>${extra}</div><div class="itemboximage"></div>`;
  const read = sandbox.parseUniqueMods(popup("Diamond", '<div class="corrupted">Corrupted</div>') + popup("Ruby", ""));
  check("a unique's page says which of its items only drop corrupted",
    read.map((v) => `${v.base}:${v.corrupted}`).join() === "Diamond:true,Ruby:false"
    && find.versionsOn(read, "Diamond").every((v) => v.corrupted), JSON.stringify(read));
}
{
  const pair = (...mods) => find.filtersFor({ rarity: "Unique", cls: "Ring", slot: "Ring", mods: mods.map((text) => ({ text, type: "explicit" })) },
    find.statIndex([{ id: "explicit", entries: [{ id: "explicit.res", text: "#% to all Elemental Resistances" }] }]),
    { lines: [[9, "(7-10)"], [21, "(15-25)"]].map(([value, range]) => [[`+${value}`, "#fff"], [range, "#777", true], ["% to all Elemental Resistances", "#fff"]]) });
  const unknown = pair("+8% to all Elemental Resistances", "+18% to all Elemental Resistances").filters;
  check("a unique's modifier with an unknown range is not put away as fixed",
    unknown.length > 0 && unknown.every((f) => !f.hidden && !f.exact), JSON.stringify(unknown));
}
{
  const index = find.statIndex([{ id: "explicit", entries: [{ id: "explicit.acc", text: "# to Accuracy Rating" },
    { id: "explicit.req", text: "# Strength Requirement" }, { id: "explicit.recoup", text: "#% of Damage taken Recouped as Life" }, { id: "explicit.phys", text: "#% increased Physical Damage" }, { id: "explicit.spirit", text: "# to Spirit" }] }]);
  const mace = (extra, ...mods) => find.filtersFor({ rarity: "Unique", cls: "Two Hand Mace", slot: "Weapon 1", ...extra,
    mods: mods.map(([text, type = "explicit"]) => ({ text, type })) }, index,
    { lines: [[["(600-700)", "", true], ["% increased Physical Damage"]]] }).filters;
  const [accuracy, needs] = mace({}, ["-224 to Accuracy Rating"], ["+168 Strength Requirement"]);
  check("a penalty's minimum is never stricter than the item, and a requirement asks for no number",
    !accuracy.on && accuracy.min <= -224 && !needs.on && needs.min === null && needs.max === null,
    JSON.stringify([accuracy, needs]));
  const recoup = mace({}, ["15% of Damage taken Recouped as Life"])[0];
  check("a benefit that names damage taken still asks for its number", recoup.min !== null, JSON.stringify(recoup));
  const single = mace({}, ["35% increased Physical Damage"])[0];
  const corrupt = mace({ corrupted: true }, ["35% increased Physical Damage"])[0];
  check("a single possible roll fills both boxes, corrupted or not",
    single.min === 35 && single.max === 35 && corrupt.min === 35 && corrupt.max === 35, JSON.stringify([single, corrupt]));
  const versions = [{ base: "", implicits: [], lines: ["+60 to Spirit", "(600-700)% increased Physical Damage"] }];
  const listed = find.filtersFor({ rarity: "Unique", cls: "Two Hand Mace", slot: "Weapon 1", corrupted: true,
    mods: ["+72 to Spirit", "820% increased Physical Damage"].map((text) => ({ text, type: "explicit" })) },
    index, { lines: [] }, undefined, versions).filters;
  const [slowed, damage] = ["to Spirit", "increased Physical"].map((words) => listed.find((f) => f.label.includes(words)));
  const given = (lines, more = {}, by = versions) => find.filtersFor({ rarity: "Unique", cls: "Two Hand Mace", slot: "Weapon 1", corrupted: true,
    mods: lines.map((line) => (Array.isArray(line) ? { text: line[0], type: line[1] } : { text: line, type: "explicit" })), ...more },
    index, { lines: [] }, undefined, by).corruption.map((one) => one.text).join("|");
  const gives = (name, got, want) => check(name, got === want, got);
  gives("a number past its range, or off its only one, came from corruption", given(["+72 to Spirit", "820% increased Physical Damage"]), "+72 to Spirit|820% increased Physical Damage");
  gives("one within it can't be told", given(["+60 to Spirit", "640% increased Physical Damage"]), "");
  gives("one further off than corruption goes is from another time", given(["+90 to Spirit", "300% increased Physical Damage"]), "");
  gives("nor does it count uncorrupted, or sanctified", given(["+72 to Spirit"], { corrupted: false }) + given(["+72 to Spirit"], { sanctified: true }), "");
  gives("nor by a version that can roll it", given(["820% increased Physical Damage"], {}, [...versions, { base: "", implicits: [], lines: ["(700-900)% increased Physical Damage"] }]), "");
  gives("an enchantment did, an instilled passive or a rune's line did not",
    given([["+13 to Intelligence", "enchant"], ["Allocates Catapult", "enchant"], ["+9 to Intelligence", "augment"]]), "+13 to Intelligence");
  gives("on a rare too", given([["+25 to Spirit", "enchant"], "+72 to Spirit"], { rarity: "Rare" }), "+25 to Spirit");
  gives("a range below nothing is read as one", given(["-150 to Accuracy Rating"], {}, [{ base: "", lines: ["+(-300-\u002d200) to Accuracy Rating"] }]) + given(["-240 to Accuracy Rating"], {}, [{ base: "", lines: ["+(-300-\u002d200) to Accuracy Rating"] }]), "");
  const seated = (rarity, cls, count, own, corrupted = true) => find.socketCorrupted(find.socketsOf({ text: "", sockets: Array(count).fill({}) }, { cls }),
    { rarity, cls, corrupted }, own === undefined ? [] : own.map((n) => ({ lines: n ? ["+1 to Spirit", `Has ${n} Augment Sockets (Hidden)`] : ["+1 to Spirit"] })));
  gives("a socket came from it when an exceptional copy can't have as many",
    [seated("Rare", "Gloves", 2), seated("Rare", "Gloves", 3), seated("Rare", "Body Armour", 3), seated("Rare", "Body Armour", 4), seated("Rare", "Gloves", 3, undefined, false)].join(), "false,true,false,true,false");
  gives("and for a unique, when its own page gives it fewer",
    [seated("Unique", "Gloves", 3, [0]), seated("Unique", "Helmet", 4, [4]), seated("Unique", "Helmet", 6, [4]), seated("Unique", "Gloves", 4, [0, 4]), seated("Unique", "Gloves", 3)].join(), "true,false,true,false,false");
  const by = (text, line) => given([text], {}, [{ base: "", lines: [line].flat() }]);
  gives("small numbers aren't given room of their own", by("+2 to Spirit", "+1 to Spirit") + by("+4 to Spirit", "+(1-3) to Spirit"), "");
  gives("nor one the item says it can roll", by("+90(80-100) to Spirit", "+(100-150) to Spirit"), "");
  gives("nor one its card alone says it can roll",
    find.filtersFor({ rarity: "Unique", cls: "Two Hand Mace", slot: "Weapon 1", corrupted: true, mods: [{ text: "+90 to Spirit", type: "explicit" }] },
      index, { lines: [null, [["+90 to Spirit", "#88f"], [" (80-100)", "#888", true]]] }, undefined, [{ base: "", lines: ["+(100-150) to Spirit"] }])
      .corruption.length, 0);
  const pasted = (text, line, range) => given([], { mods: [{ text, type: "explicit", range }] }, [{ base: "", lines: [line] }]);
  gives("nor one a pasted item says it can roll", pasted("+90 to Spirit", "+(100-150) to Spirit", { min: 80, max: 100 }), "");
  gives("though a range it is past says nothing for it", pasted("+90 to Spirit", "+(100-150) to Spirit", { min: 100, max: 150 }), "+90 to Spirit");
  gives("nor one that another line of its wording can", by("+24 to Spirit", ["+(10-20) to Spirit", "+(20-30) to Spirit"]), "");
  gives("nor one of the other sign", by("-15 to Spirit", "+(16-30) to Spirit"), "");
  gives("a range either side of nothing is read both ways", by("+34 to Spirit", "(-30-30) to Spirit") + by("+12 to Spirit", "(-30-30) to Spirit"), "+34 to Spirit");
  const from = (cls, corruption, written, corrupted = true) => find.fromCorruption({ cls, rarity: "Unique", corrupted }, corruption, null, [], written).join();
  const [moved, added] = [{ text: "moved", scaled: true }, { text: "added", scaled: false }];
  gives("quality can have moved a number on jewelry and jewels, however it is written",
    [from("Ring", [moved, added], "Quality (Life Modifiers): +20%"), from("Ring", [moved], "Catalyst: Tul's\nCatalystQuality: 20"),
      from("Jewel", [moved], "Quality (Life Modifiers): +20%"), from("Ring", [moved], "CatalystQuality: 0"), from("Two Hand Mace", [moved], "Quality: +20%")].join("|"), "added|||moved|moved");
  gives("a waystone's enchantment is instilled", from("Waystone", [added], "") + from("Waystones", [added], ""), "");
  gives("quality past 20% is proof on a flask or charm alone",
    [from("Flask", [], "Quality: +23%"), from("Charm", [], "Quality: 21"), from("Flask", [], "Quality: +20%"), from("Wand", [], "Quality: +28%"), from("Flask", [], "Quality: +23%", false)].join("|"), "23% quality|21% quality|||");
  check("PoEDB tells a fixed modifier corruption has moved from a ranged one it has pushed past its range",
    slowed?.min === 72 && slowed.max === 72 && !(damage?.min === 820 && damage.max === 820), JSON.stringify([slowed, damage]));
}
{
  const types = ["Charm", "Thawing Charm", "Ruby", "Ruby Ring", "Gold Ring"];
  const found = ["Floral Thawing Charm of the Continuous", "Sanguine Ruby Ring of the Lynx", "Gold Ring of the Ruby", "Nothing of the Sort"]
    .map((name) => find.magicBase(name, types));
  check("a magic item's base type is taken out of its name",
    found.join("|") === "Thawing Charm|Ruby Ring|Gold Ring|", JSON.stringify(found));
}
{
  const coded = find.wornListing({ slot: "Body Armour", name: "Coat", art: null, sockets: [],
    text: "Rarity: Unique\nCoat\nVile Robe\nImplicits: 1\n{range:0.5}(15-20)% increased Cooldown Recovery Rate\n{range:1}(90-125)% increased Armour",
    card: { lines: [null, [["(15-20)% increased Cooldown Recovery Rate", "#888"]], [["(90-125)% increased Armour", "#888"]]] } }, "code:1");
  check("a build code's unique keeps the ranges its lines state",
    coded.mods.map((m) => `${m.value}:${m.range?.min}-${m.range?.max}`).join() === "18:15-20,125:90-125", JSON.stringify(coded.mods));
}
{
  const lines = ["{range:1}(10-15)% increased Skill Speed for 4 seconds", "Every 10 seconds gain (5-10)% increased Attack Speed"];
  const coded = find.wornListing({ slot: "Ring", name: "Band", art: null, sockets: [],
    text: `Rarity: Unique\nBand\nGold Ring\nImplicits: 0\n${lines.join("\n")}`,
    card: { lines: [null, ...lines.map((line) => [[line.replace("{range:1}", ""), "#888"]])] } }, "code:2");
  check("a range is given to a line's first figure only",
    coded.mods.map((m) => `${m.value}:${m.range?.min ?? "-"}`).join() === "15:10,10:-", JSON.stringify(coded.mods));
}
const armour = worn.filters.find((f) => f.equip === "ar");
check("defences are totalled at 20% quality", armour?.value === 120 && armour.min === 108, JSON.stringify(worn.filters));
check("a reduced modifier is capped, and keeps its tier",
  by("explicit.presence")?.max === 44 && by("explicit.presence").min === null && by("explicit.presence").tiers[0] === "T2");
check("a unique's fixed modifier starts unticked with both bounds, and a granted skill starts out of the way",
  by("explicit.spirit") && !by("explicit.spirit").on && !by("explicit.spirit").hidden && by("explicit.spirit").min === 60 && by("explicit.spirit").max === 60 && by("skill.malice")?.hidden && by("skill.malice").min === 16);
by("explicit.presence").on = true;
armour.on = true;
const worded = find.buildQuery({ filters: worn.filters, itemLevel: 80, level: 54 });
check("reduced bounds are negated and totals go to equipment filters",
  worded.stats[0].filters.find((f) => f.id === "explicit.presence").value.min === -44
  && worded.filters.equipment_filters.filters.ar.min === 108
  && worded.filters.type_filters.filters.ilvl.min === 80
  && worded.filters.req_filters.filters.lvl.max === 54, JSON.stringify(worded));

const clip = find.parseClipboard([
  "Item Class: Rings", "Rarity: Rare", "Apocalypse Turn", "Emerald Ring", "--------", "Requires: Level 60", "--------",
  "Item Level: 80", "--------", "{ Implicit Modifier }", "+16(12-16)% to Lightning Resistance", "--------",
  '{ Fractured Prefix Modifier "Virile" (Tier: 2) }', "+140(125-149) to maximum Life",
  "{ Desecrated Suffix Modifier }", "+12% to Chaos Resistance", "--------", "Fractured Item",
].join("\n"));
check("a saved item's text gives its modifiers, ranges and affix codes",
  clip.cls === "ring" && clip.item.base === "Emerald Ring" && clip.item.mods.length === 3
  && clip.item.mods[0].type === "implicit" && clip.item.mods[1].text === "+140 to maximum Life"
  && clip.item.mods[1].origin === "fractured" && clip.item.mods[2].origin === "desecrated"
  && clip.item.mods[1].affix?.code === "P2", JSON.stringify(clip));

const copied = [
  "Item Class: Rings", "Rarity: Rare", "Apocalypse Turn", "Emerald Ring", "--------",
  "Item Level: 80", "--------", "+140 to maximum Life", "--------", "Corrupted",
].join("\r\n");
const pasted = find.pastedListing(copied);
check("an item copied in the game becomes a saved listing",
  pasted?.title === "Apocalypse Turn Emerald Ring" && pasted.type === "Emerald Ring" && pasted.rarity === "rare" && pasted.corrupted
  && pasted.properties[0]?.text === "Ring" && pasted.properties[1]?.text === "Item Level: 80" && pasted.mods[0]?.text === "+140 to maximum Life",
  JSON.stringify(pasted));
const unique = find.pastedListing([
  "Item Class: Belts", "Rarity: Unique", "Headhunter", "Heavy Belt", "--------", "Item Level: 81", "--------",
  "+25% increased Stun Threshold (implicit)", "--------", "+50 to maximum Life", "--------", "\"A man's soul rules.\"",
  "--------", "Corrupted",
].join("\n"));
check("a plain copy keeps implicits and modifiers, not flavour text or states",
  unique?.mods.map((mod) => mod.kind).join() === "implicit,explicit" && unique.mods[1].text === "+50 to maximum Life",
  JSON.stringify(unique?.mods));
const gloves = find.pastedListing([
  "Item Class: Gloves", "Rarity: Rare", "Rune Touch", "Ornate Mitts", "--------", "Quality: +20% (augmented)",
  "--------", "Requires: Level 70, 84 (augmented) Str", "--------", "Sockets: S ", "--------", "Item Level: 73", "--------",
  "Banners also grant 2% of Life Regenerated per second to affected targets (rune)", "--------",
  "{ Fractured Prefix Modifier \"Freezing\" (Tier: 5) — Damage }", "Adds 9(9-10) to 17(15-17) Cold damage to Attacks",
  "{ Crafted Suffix Modifier \"of the Maelstrom\" (Tier: 3) — Lightning }", "+35(31-35)% to Lightning Resistance",
].join("\n"));
check("a pasted item records where a modifier came from beside its kind",
  gloves?.mods.map((mod) => mod.origin ?? "-").join() === "-,fractured,crafted", JSON.stringify(gloves?.mods));
check("a pasted item keeps every section, its base type, tiers and ranges",
  gloves?.title === "Rune Touch Ornate Mitts"
  && gloves.properties.map((p) => p.text).join("|") === "Gloves|Item Level: 73|Requires: Level 70, 84 Str|Quality: +20%"
  && gloves.mods.map((mod) => `${mod.kind} ${mod.affix?.code ?? "-"} ${mod.range?.min ?? "-"}`).join() === "augment - -,explicit P5 -,crafted S3 31",
  JSON.stringify(gloves));
const augments = [
  { name: "Iron Rune", text: "Martial Weapon: 20% increased [[Physical]] Damage&lt;br&gt;Armour: 20% increased [[Armour]], [[Evasion]] and [[Energy Shield]]" },
  { name: "Emergent Protection", text: "Helmets: Gain 1 [[Endurance Charge]]&lt;br&gt;Gloves: [[Banner]]s also grant 2% of Life Regenerated per second to affected targets" },
];
const named = (lines, count, cls) => find.socketed(lines, count, cls, augments).map((s) => s?.name ?? "-").join();
check("socketables are told from their effects",
  named(["Banners also grant 2% of Life Regenerated per second to affected targets"], 1, "Gloves") === "Emergent Protection"
  && named(["40% increased Armour, Evasion and Energy Shield"], 3, "Body Armours") === "Iron Rune,Iron Rune,-"
  && named(["13% increased Cast Speed"], 1, "Gloves") === "-",
  named(["40% increased Armour, Evasion and Energy Shield"], 3, "Body Armours"));
{
  const page = '<a class="item_link" href="x"><img></a><a class="whiteitem SoulCore" href="Emergent_Protection">Emergent Protection</a>'
    + '<div><div class="property">Limited to: 1</div><div class="implicitMod"><a class="ItemClasses " href="Gloves">Gloves</a>: '
    + '<span class="KeywordPopups" >Banners</span> also grant <span class="mod-value">2</span>% of Life Regenerated per second</div></div>';
  const read = sandbox.parseAugments(page);
  check("the socketable list is read from its page",
    read.length === 1 && read[0].name === "Emergent Protection"
    && find.socketed(["Banners also grant 2% of Life Regenerated per second"], 1, "Gloves", read)[0]?.name === "Emergent Protection",
    JSON.stringify(read));
}
check("other pasted text is left alone",
  [null, "", "Emerald Ring", "Item Class: Stackable Currency\nRarity: Currency\nExalted Orb\n--------\nx",
    "https://pathofexile2.com/trade"].every((text) => find.pastedListing(text) === null));

{
  const craftBox = {};
  craftBox.window = craftBox;
  vm.createContext(craftBox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, "../src/content/craft.js"), "utf8"), craftBox);
  const { craftable, importText, needsReload } = craftBox.PH.craft;
  const kept = { location: { version: "2" }, rarity: "rare" };
  check("craft: a save without item text needs reloading", needsReload(kept));
  check("craft: unique saves don't, corrupted ones do",
    !needsReload({ ...kept, rarity: "unique" }) && needsReload({ ...kept, corrupted: true }));
  check("craft: runes, their bonded effects and sockets are left out",
    importText("Rarity: Normal\n--------\nSockets: S S\nRune: Iron Rune\n--------\n+18% to Lightning Resistance (rune)\nBonded: +20 to maximum Life (rune)").text
      === "Rarity: Normal");
  check("craft: corruption and enchantments are left out",
    importText(['Rarity: Rare', '--------', '{ Enhancement }', '+7% to Chaos Resistance', '--------', 'Allocates Blazing Critical (enchant)',
      '--------', '{ Prefix Modifier "Hale" }', '+25 to maximum Life', '--------', 'Twice Corrupted'].join("\n")).text
      === 'Rarity: Rare\n--------\n{ Prefix Modifier "Hale" }\n+25 to maximum Life');
  const item = (rarity, last = "Item Level: 80") => `Item Class: Rings\nRarity: ${rarity}\n--------\n${last}`;
  check("craft: rare, magic and normal items", ["Rare", "Magic", "Normal"].every((r) => craftable(item(r))));
  check("craft: corrupted items too", [item("Rare", "Corrupted"), item("Rare", "Twice Corrupted")].every(craftable));
  check("craft: not uniques or locked items",
    ![item("Unique"), item("Unique", "Corrupted"), item("Rare", "Mirrored"),
      item("Rare", "Sanctified"), item("Rare", "Unidentified"), ""].some(craftable));
}

{
  const polish = find.catalyst("Rarity: Rare\nQuality (Minion Modifiers): +40% (augmented)");
  check("catalyst quality is read", JSON.stringify(polish) === JSON.stringify({ type: "Minion", quality: 40 }));
  const filters = [
    { label: "Minions have 49% increased Critical Damage Bonus", value: 49, tag: "explicit" },
    { label: "7% increased Cast Speed", value: 7, tag: "implicit" },
  ];
  find.requalify(filters, polish, 20);
  check("an affected modifier follows the quality", filters[0].value + " " + filters[0].label === "42 Minions have 42% increased Critical Damage Bonus");
  check("others stay", filters[1].value === 7);
  find.requalify(filters, polish, 40);
  check("and it returns", filters[0].value === 49);
  check("quality can be asked for", find.buildQuery({ filters: [], quality: 30 }).filters.type_filters.filters.quality.min === 30);
}

{
  /* A code item's figures are blue only where a modifier raises the figure. */
  const blue = (...lines) => find.codeFigures(["Armour: 200", "Energy Shield: 100", "Spirit: 60", ...lines].join("\n"))
    .flat().filter((run) => run[1] === "#8888ff").map((run) => run[0]).join(" ");
  const named = blue("35% increased Energy Shield Recharge Rate",
    "+23% of Armour also applies to Elemental Damage", "10% increased Spirit Reservation Efficiency of Skills");
  check("naming a figure does not raise it", named === "", named);
  const raised = blue("40% increased Armour and Energy Shield", "+30 to Spirit");
  check("a raised figure is blue", raised === "200 100 60", raised);
  const flat = blue("+60 to maximum Energy Shield");
  check("a flat addition raises its figure", flat === "100", flat);
}

{
  /* Local stats only where the item has the number, and the box by which way is better. */
  const index = find.statIndex([{ id: "explicit", entries: [
    { id: "speed.local", text: "#% increased Attack Speed (Local)" }, { id: "speed", text: "#% increased Attack Speed" },
    { id: "ignite", text: "#% increased Ignite Duration on you" }] }]);
  const read = (cls, ...mods) => find.filtersFor({ rarity: "Rare", cls, slot: cls,
    mods: mods.map((text) => ({ text, type: "explicit" })) }, index, null, undefined, []).filters;
  const slow = "5% reduced Attack Speed";
  const on = ["Gloves", "Quiver", "One Hand Mace"].map((cls) => read(cls, slow)[0]?.ids[0]).join();
  check("attack speed is local only on a weapon", on === "speed,speed,speed.local", on);
  const asked = (text) => {
    const filters = read("Gloves", text);
    filters.forEach((f) => { f.on = true; });
    return JSON.stringify(find.buildQuery({ filters }).stats[0].filters[0].value);
  };
  check("a reduced penalty asks for no more of it", asked(slow) === '{"min":-5}', asked(slow));
  const good = asked("20% reduced Ignite Duration on you");
  check("a reduction that helps asks for at least as much", good === '{"max":-18}', good);
  const bad = asked("20% increased Ignite Duration on you");
  check("an increase that hurts is capped", bad === '{"max":22}', bad);
}
{
  /* [line, whether the box that fills is the maximum of the written figure] */
  const rule = [["25% reduced Attribute Requirements", false], ["10% increased Attribute Requirements", true],
    ["10% reduced Mana Cost of Skills", false], ["10% increased Mana Cost Efficiency", false],
    ["15% less Damage taken if you have not been Hit Recently", false], ["-7 Physical Damage taken from Hits", true],
    ["15% of Damage taken Recouped as Life", false], ["Debuffs on you expire 12% faster", false],
    ["15% increased Damage per Curse on you", false], ["20% reduced Ignite Duration on Enemies", true],
    ["Enemies in your Presence have 10% reduced Accuracy", false], ["Enemies Frozen by you take 20% increased Damage", false],
    ["20% reduced Flask Charges used", false], ["5% reduced Attack Speed", true], ["40% increased Armour", false]];
  const index = find.statIndex([{ id: "explicit", entries: rule.map(([text], n) => ({ id: `r${n}`,
    text: text.replace(/-?\d+/, "#").replace(/\breduced\b/, "increased") })) }]);
  const wrong = rule.filter(([text, capped]) => {
    const [filter] = find.filtersFor({ rarity: "Rare", cls: "Ring", slot: "Ring", mods: [{ text, type: "explicit" }] },
      index, null, undefined, []).filters;
    return !filter || (filter.max !== null) !== capped || (filter.min !== null) === capped;
  }).map(([text]) => text);
  check("each wording fills the box that keeps better items in", !wrong.length, wrong.join(" | "));
}

{
  /* An item copied from a build code keeps its figures. */
  const copied = find.parseClipboard(["Rarity: UNIQUE", "Treefingers", "Riveted Mitts", "--------", "Armour: 139",
    "--------", "Item Level: 80", "--------", "{tags:armour}{range:0.5}(30-60)% increased Armour",
    "{tags:attribute}{range:0.4}+(15-20) to Strength"].join("\n"));
  const said = copied.item.mods.map((mod) => mod.text).join(" | ");
  check("a build code's copied item keeps its rolls", said === "45% increased Armour | +17 to Strength", said);
}

check("an allocated passive names its three emotions",
  JSON.stringify(sandbox.window.PH.find.recipeOf("Allocates Gigantic Following")) ===
  JSON.stringify([["Liquid Envy", "Diluted Liquid Guilt", "Concentrated Liquid Isolation"]]));

{
  const polish = { type: "Minion", quality: 40 };
  const rolls = () => [{ label: "Minions deal 17% increased Damage", value: 17, tag: "explicit" }];
  const card = { lines: [[["Minions deal 23% increased Damage", "#fff"]]] };
  const from = find.countedQuality(rolls(), polish, card);
  check("rolls copied before quality are recognised", from === 0, String(from));
  const filters = rolls();
  find.requalify(filters, { type: "Minion", quality: from }, 40);
  check("lighting quality raises them", filters[0].value === 23);
  find.requalify(filters, { type: "Minion", quality: from }, 0);
  check("and clearing it restores them", filters[0].value === 17);
  check("rolls that already show on the card include it",
    find.countedQuality([{ label: "Minions deal 23% increased Damage", value: 23, tag: "explicit" }], polish, card) === 40);
}

{
  const item = (id, name) => `<Item id="${id}">Rarity: RARE\n${name}\nSapphire\nImplicits: 0\n12% increased Spell Damage</Item>`;
  const read = vm.runInContext("buildFromXml", sandbox)(`<Build level="96" className="Sorceress"/><Items activeItemSet="1">${item(1, "Tree One")}${item(2, "In Gloves")}
    <ItemSet id="1"><Slot name="Gloves Jewel Socket 1" itemId="2"/></ItemSet></Items>
    <Tree activeSpec="1"><Spec><Sockets><Socket nodeId="5" itemId="1"/></Sockets></Spec></Tree>`, "x");
  check("a jewel socketed in gear is read after the tree's", read.items.map((i) => `${i.slot} ${i.name}`).join() === "Jewel 1 Tree One,Jewel in Gloves In Gloves",
    JSON.stringify(read.items.map((i) => i.slot + i.name)));
  /* Gear kept from before such a jewel was read is still compared by its own lines. */
  Object.assign(sandbox, { Response, Blob, DecompressionStream, Uint8Array });
  const worn = (life) => `<Build level="96" className="Sorceress"/><Items activeItemSet="1">${item(1, "In Gloves")}<Item id="2">Rarity: RARE\nDoom Coil\nRuby Ring\nImplicits: 0\n+${life} to maximum Life</Item>
    <ItemSet id="1"><Slot name="Ring 1" itemId="2"/><Slot name="Gloves Jewel Socket 1" itemId="1"/></ItemSet></Items>`;
  sandbox.__sent = [require("zlib").deflateSync(Buffer.from(worn(90))).toString("base64url"), worn(110), worn(90)];
  const gone = await vm.runInContext(`(async () => {
    const kept = [addPictures, namedCode];
    addPictures = async () => {}; namedCode = async (code) => code;
    const items = (xml) => buildFromXml(xml, "x").items;
    try { return await replacedGear(__sent[0], items(__sent[1]), items(__sent[2]).filter((i) => i.slot === "Ring 1")); }
    finally { [addPictures, namedCode] = kept; }
  })()`, sandbox);
  check("an item changed under its own name is still kept when a jewel in gear is new to the build",
    gone.length === 1 && gone[0].text.includes("+90 to maximum Life"), JSON.stringify(gone));
}
{
  const xml = (ring, gem, nodes) => `<Items activeItemSet="1"><Item id="1">
    Rarity: RARE
    Doom Loop
    Unique ID: abc
    ${ring}
  </Item><ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet></Items>
  <Skills><Skill><Gem nameSpec="${gem}" level="20"/></Skill></Skills>
  <Tree activeSpec="1"><Spec nodes="${nodes}"></Spec></Tree>`;
  const read = (...a) => sandbox.buildFingerprint(xml(...a));
  const kept = read("+10 to maximum Life", "Spark", "1,2,3");
  check("an unchanged page shows no differences", sandbox.buildChanges(kept, read("+10 to maximum Life", "Spark", "3,2,1")).length === 0);
  check("changed gear, gems and passives are each named",
    sandbox.buildChanges(kept, read("+20 to maximum Life", "Arc", "1,2,4")).join("; ") === "gear (Ring 1); skill gems; 2 passives");
}

/* Folders inside a build's folder. */
{
  const top = await PH.store.saveFolder({ title: "Build", version: "2" });
  const sub = await PH.store.saveFolder({ title: "Gloves", version: "2", parentId: top.id, piece: { slot: "Gloves" } });
  await PH.store.saveTrade(sub.id, { title: "Mitts", location: { version: "2", type: "search", slug: "abc" } });
  const code = PH.exchange.serializeFolder(top, [], [{ folder: sub, trades: await PH.store.getTrades(sub.id) }]);
  const read = PH.exchange.deserializeFolder(code);
  check("a share code carries sub-folders", read.subs?.[0].title === "Gloves" && read.subs[0].piece.slot === "Gloves"
    && read.subs[0].trades[0].location.slug === "abc");
  await PH.store.deleteFolder(top.id);
  check("deleting a folder takes its sub-folders", !(await PH.store.getFolders()).some((f) => f.id === sub.id));
  await PH.store.restoreTrash((await PH.store.getTrash())[0].id);
  check("restoring brings them back with their searches",
    (await PH.store.getFolders()).some((f) => f.id === sub.id) && (await PH.store.getTrades(sub.id)).length === 1);
  const one = await PH.store.saveFolder({ title: "Painted", version: "2", color: "#8b0f1e", font: "caps" });
  const had = await PH.store.setFolderLooks({ [one.id]: { color: null, font: null } });
  const now = async () => (await PH.store.getFolders()).find((f) => f.id === one.id);
  check("many folders lose their color and font at once", !(await now()).color && !(await now()).font);
  await PH.store.setFolderLooks(had);
  check("and get them back", (await now()).color === "#8b0f1e" && (await now()).font === "caps");
}

/* ---- what a socketable does: PoEDB's list first ---- */
{
  const solved = () => ({ title: ["Iron Rune"], lines: [null, [["From Solved Exile", "#ffffff"]]] });
  store.augments = { items: [{ name: "Iron Rune", icon: "rune.webp", text: "Martial Weapon: From PoEDB" }], fetchedAt: Date.now() };
  const sockets = [{ name: "Iron Rune", card: solved() }, { name: "Unlisted Rune", card: solved() }, { name: null }];
  await sandbox.describeSockets(sockets);
  const said = (socket) => socket.card.lines[1][0][0];
  check("a socketable's effect is PoEDB's over Solved Exile's", said(sockets[0]) === "Martial Weapon: From PoEDB", said(sockets[0]));
  check("one PoEDB doesn't list keeps what Solved Exile says", said(sockets[1]) === "From Solved Exile", said(sockets[1]));
}

/* ---- allocations kept with "()" ---- */
{
  store.solvedGear = { "code:1": [{ text: "Implicits: 0\nAllocates Sharpened Storm()\n+5 to Strength",
    card: { lines: [[["Allocates Sharpened Storm ()", "#b8daf1"]]] } }] };
  store.savedListings = [{ itemText: "{ Enhancement }\nAllocates Sharpened Storm() (enchant)" }];
  store.solvedSources = { page: { items: { Amulet: "Allocates Sharpened Storm()" } } };
  await sandbox.repairStoredItems();
  const [kept] = store.solvedGear["code:1"];
  check("kept gear loses the brackets after an allocation",
    kept.text === "Implicits: 0\nAllocates Sharpened Storm\n+5 to Strength" && kept.card.lines[0][0][0] === "Allocates Sharpened Storm",
    JSON.stringify(kept));
  check("a saved item loses them too", store.savedListings[0].itemText === "{ Enhancement }\nAllocates Sharpened Storm (enchant)");
  check("what a source page held is left as it was", store.solvedSources.page.items.Amulet === "Allocates Sharpened Storm()");
  store.solvedGear = { "code:2": { items: [{ text: "Rarity: Unique\nMail\nImplicits: 0\nDamage equal\nto 14(10-15)% of it",
    card: { lines: [null, [["Damage equal", "#8888ff"]], [["to 14(10-15)% of it", "#8888ff"]]] } }] } };
  await sandbox.repairStoredItems();
  const [wrapped] = store.solvedGear["code:2"].items;
  check("a modifier kept as two lines is made one",
    wrapped.text.endsWith("Damage equal to 14(10-15)% of it") && wrapped.card.lines.length === 2
    && wrapped.card.lines[1][0][0] === "Damage equal to 14(10-15)% of it", JSON.stringify(wrapped));
}

/* ---- the recycle bin's timer on a page left from before a reload ---- */
{
  let tick = null, reads = 0;
  const cleared = [];
  const runtime = { id: "running" };
  const node = () => ({ addEventListener() {}, setAttribute() {} });
  const page = vm.createContext({
    setInterval: (run) => { tick = run; return 1; },
    clearInterval: (id) => { cleared.push(id); },
    PH: {
      browserAPI: { runtime, storage: { local: { get: async () => ({}) } } },
      store: { getTrash: async () => { reads += 1; return []; }, onChange: () => {} },
      ui: { el: node, icon: () => null, hoverPopup: () => {} },
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "content", "trash.js"), "utf8"), page, { filename: "trash.js" });
  page.PH.trash.toggle();
  await tick();
  const before = reads;
  delete runtime.id;
  await tick();
  check("the bin's count stops once the extension behind the page is gone", reads === before && cleared.includes(1));
}

vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "content", "import-status.js"), "utf8"), sandbox, { filename: "import-status.js" });
  const { heading } = sandbox.window.PH.importStatus;
  check("a finished import says so", heading({ made: [{}] }) === "Build loaded");
  check("a part load says so", heading({ count: 2, made: [{}], error: "x" }) === "Build partly loaded");
  check("builds listed from before count when a later run stops",
    heading({ made: [], error: "x", earlier: [{ made: [{}, {}] }] }) === "Build partly loaded");
  check("nothing in at all is a failed import", heading({ made: [], error: "x" }) === "Build not loaded");
{
  /* What an address made before and after the plain filters asks for is one search. */
  const S = (kind, n = 1) => `${kind}.stat_${n}`;
  const four = (n, value) => ({ type: "count", value: { min: 1 }, filters: ["explicit", "fractured", "desecrated", "crafted"].map((k) => ({ id: S(k, n), value })) });
  const ask = (...stats) => slugOf({ status: { option: "securable" }, stats });
  const and = (...filters) => ({ type: "and", filters });
  const life = { id: "pseudo.life", value: { min: 50 } };
  const same = (a, b) => PH.location.searchQueriesMatch(a, b);
  const old = ask(and(life), four(1, { min: 5 }), four(2, { min: 9 }));
  check("an address from before the plain filters is the same search", await same(old,
    ask(and({ id: S("explicit"), value: { min: 5 } }, life, { id: S("explicit", 2), value: { min: 9 } }))));
  check("one with another number is not", !(await same(old,
    ask(and({ id: S("explicit"), value: { min: 6 } }, life, { id: S("explicit", 2), value: { min: 9 } })))));
  check("a fractured modifier asked for by itself is its own search",
    !(await same(ask(and({ id: S("fractured") })), ask(and({ id: S("explicit") })))));
  check("and so is one asked for beside the plain filter",
    !(await same(ask(and({ id: S("explicit") }, { id: S("fractured") })), ask(and({ id: S("explicit") })))));
  check("a kept row from before is known by its plain filter",
    find.nowKeyed(`||${S("explicit")}|${S("fractured")}|${S("crafted")}`) === `||${S("explicit")}`
    && find.nowKeyed(`||${S("explicit")}|5|${S("fractured")}|5`) === `||${S("explicit")}|5`);
  check("a kind with no plain filter of its own stays in the row",
    find.nowKeyed(`||${S("explicit", 12)}|${S("desecrated")}`) === `||${S("explicit", 12)}|${S("desecrated")}`);
}

console.log("\n== a folder moved to another build ==");
{
  /* The linking itself, on the real storage. */
  const text = fs.readFileSync(path.join(__dirname, "..", "src", "content", "builds.js"), "utf8").replace(/\r\n/g, "\n");
  const part = (name) => { const at = text.indexOf(`  async function ${name}(`); return text.slice(at, text.indexOf("\n  }\n", at) + 4); };
  const linkFolder = vm.runInContext(`(() => {
    const isSame = (a, b) => Boolean(a && b) && a.name === b.name;
    const adoptColors = async () => ({ mine: {}, theirs: [] });
    const picture = () => null, aliases = async () => {}, colorLinks = {}, key = (b) => b.name;
    ${part("filedIn")}\n${part("linkFolder")}\nreturn linkFolder; })()`, sandbox);
  /* And the gathering of its searches. */
  const slots = fs.readFileSync(path.join(__dirname, "..", "src", "content", "subfolders.js"), "utf8").replace(/\r\n/g, "\n");
  const cut = (from, to) => slots.slice(slots.indexOf(from), slots.indexOf(to));
  const had = { subfolders: PH.subfolders, builds: PH.builds };
  PH.builds = { ...PH.builds, isSame: (a, b) => Boolean(a && b) && a.name === b.name };
  PH.subfolders = vm.runInContext(`(() => { ${cut("  const slotName =", "  const pieceRef =")}
    ${cut("  const gatherFor =", "  /* Searches registered before they were kept together")}
    return { slotIn, gather, gatherAll }; })()`, sandbox);
  const [one, two, other] = ["One", "Two", "Other"].map((name) => ({ name }));
  const folder = await PH.store.saveFolder({ title: "Moving", version: "2", solvedBuild: one });
  for (const [title, slot, more] of [["a", "Body"], ["b", "Body"], ["c", "Body", { solvedBuild: other }], ["d", "Ring 1"], ["e", "Ring 2"]]) {
    await PH.store.saveTrade(folder.id, { title, location: { type: "search", slug: title }, piece: { key: "One", slot, set: null, name: "It" }, ...more });
  }
  const sub = await PH.store.saveFolder({ title: "Inside", version: "2", parentId: folder.id });
  const add = async (title, fields) => {
    await PH.store.saveSavedListingUnlessDuplicate({ title, location: { version: "2" }, ...fields }, () => false);
    return (await PH.store.getSavedListings()).find((l) => l.title === title).id;
  };
  const filed = await add("filed", { solvedBuild: one, folderId: sub.id });
  const loose = await add("loose", { solvedBuild: one, folderId: null });
  const foreign = await add("foreign", { solvedBuild: other, folderId: sub.id });
  const on = async (id) => (await PH.store.getSavedListings()).find((l) => l.id === id).solvedBuild?.name;
  await linkFolder(folder.id, two);
  const inside = (await PH.store.getFolders()).find((f) => f.parentId === folder.id && f.piece);
  const held = async (id) => (await PH.store.getTrades(id)).map((t) => t.title).join();
  check("linking gathers its searches for one slot, but not another build's, nor two rings' together",
    inside?.title === "It" && await held(inside.id) === "a,b" && await held(folder.id) === "c,d,e", await held(folder.id));
  const slotIn = (at, trade, within) => PH.subfolders.slotIn(at, trade, within);
  const body = { slot: "Body", set: null, name: "It", key: "One" };
  check("a search counts for its own slot, or its sub-folder's",
    slotIn(folder, { piece: body }) === "Body" && slotIn(folder, {}, { piece: body }) === "Body" && slotIn(folder, {}) === null);
  check("one put on another build counts by itself", slotIn({ solvedBuild: two }, { piece: body, solvedBuild: other }) === null);
  check("without a build, each build's slots are apart",
    slotIn({}, { piece: body }) !== slotIn({}, { piece: { ...body, key: "Two" } }) && slotIn({}, { piece: { ...body, key: undefined } }) === null);
  check("what is filed in its sub-folders goes with it", await on(filed) === "Two", await on(filed));
  check("the build's other items, and other builds' items, stay", await on(loose) === "One" && await on(foreign) === "Other");
  await linkFolder(folder.id, null);
  check("unlinking it leaves its items on their build", await on(filed) === "Two");
  Object.assign(PH, had);
}

console.log("\n== a removed build leaves nothing of its own ==");
{
  const [one, two] = [await PH.store.saveFolder({ title: "First", version: "2" }), await PH.store.saveFolder({ title: "Second", version: "2" })];
  const search = { title: "Loop", location: { version: "2", type: "search", slug: "x" } };
  await PH.store.saveTrade(one.id, { ...search, piece: { key: "code:a", slot: "Ring", name: "Loop" } });
  await PH.store.saveTrade(two.id, { ...search, piece: { key: "code:ab", slot: "Ring", name: "Loop" } });
  await PH.store.unlinkHeld(() => false, "code:a");
  const keyIn = async (folder) => (await PH.store.readAll()).trades[folder.id][0].piece;
  check("a bookmark that stays no longer marks its item", (await keyIn(one)).key === "removed:code:a" && (await keyIn(one)).name === "Loop"
    && (await keyIn(two)).key === "code:ab", JSON.stringify(await keyIn(one)));
  await PH.store.deleteFolder(one.id, two.id);
  const bin = (await PH.store.getTrash()).slice(0, 2);
  check("folders deleted together are one deletion", bin.length === 2 && bin[0].deletedAt === bin[1].deletedAt
    && !(await PH.store.getFolders()).some((f) => [one.id, two.id].includes(f.id)));
  for (const entry of bin) await PH.store.restoreTrash(entry.id);
  check("and each comes back with its searches", (await keyIn(one)).slot === "Ring" && (await keyIn(two)).slot === "Ring");
  await PH.store.deleteFolder(one.id, two.id);
}
{
  const text = fs.readFileSync(path.join(__dirname, "..", "src", "content", "builds.js"), "utf8").replace(/\r\n/g, "\n");
  const from = text.indexOf("  async function forgetMarks(");
  const local = sandbox.localStorage, was = PH.builds;
  const kept = {};
  sandbox.localStorage = { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = String(v); }, removeItem: (k) => { delete kept[k]; } };
  PH.builds = { key: (b) => b.id };
  const hash = (id) => { let n = 5381; for (const c of id) n = (n * 33 + c.charCodeAt(0)) >>> 0; return n.toString(36); };
  const mine = hash("code:a|Ring|Rarity: RARE"), other = hash("code:ab|Ring|Rarity: RARE");
  const gear = [{ slot: "Ring", name: "Loop", text: "Rarity: RARE" }];
  await PH.browserAPI.storage.local.set({ solvedGear: { "code:a": gear, "code:ab": gear },
    characterNames: { "code:a": "Mine", "code:ab": "Other" }, characterColors: { "code:a": "plum" } });
  kept["ph.accounted"] = JSON.stringify(["code:a|Ring|Loop", "code:ab|Ring|Loop"]);
  kept["ph.find.picks"] = JSON.stringify({ [mine]: { x: 1 }, [other]: { x: 2 } });
  kept["ph.gearPrices"] = JSON.stringify({ [mine]: { slug: "a", history: [] }, [other]: { slug: "b", history: [] } });
  const folded = [], totals = [], saved = PH.saved;
  PH.saved = { forgetTotal: (build) => totals.push(build.id) };
  sandbox.phFold = (id, fold) => folded.push([id, fold]);
  const forgetMarks = vm.runInContext(`(() => { const key = (b) => b.id, keepFolded = phFold;
    const [ALIAS_KEY, SYNCED_KEY, FONT_KEY, FILL_KEY, LOOK_KEY, LINK_KEY, COLOR_KEY] = ["characterNames", "characterSynced",
      "characterFonts", "characterFills", "characterFolderLooks", "characterLinks", "characterColors"];
    ${text.slice(from, text.indexOf("\n  }\n", from) + 4)}\nreturn forgetMarks; })()`, sandbox);
  await forgetMarks({ id: "code:a" });
  const names = await PH.browserAPI.storage.local.get(["characterNames", "characterColors"]);
  check("its items' marks go, another build's stay", kept["ph.accounted"] === JSON.stringify(["code:ab|Ring|Loop"]), kept["ph.accounted"]);
  check("so do its searches as set, and their prices", Object.keys(JSON.parse(kept["ph.find.picks"])).join() === other
    && Object.keys(JSON.parse(kept["ph.gearPrices"])).join() === other, kept["ph.find.picks"]);
  check("its saved items' total and fold go", totals.join() === "code:a" && folded.join() === "code:a,false");
  check("and its name and color", !names.characterNames["code:a"] && names.characterNames["code:ab"] === "Other" && !names.characterColors["code:a"]);
  sandbox.localStorage = local;
  PH.builds = was;
  PH.saved = saved;
}

console.log("\n== saved items of one slot ==");
{
  const kept = { prices: PH.prices, builds: PH.builds, subfolders: PH.subfolders, location: PH.location, store, local: sandbox.localStorage };
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "content", "saved.js"), "utf8").replace(/\r\n/g, "\n");
  const cut = (from, to) => source.slice(source.indexOf(from), source.indexOf(to, source.indexOf(from)));
  const data = {};
  sandbox.localStorage = { getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = String(v); } };
  const inChaos = (n, currency) => n * (currency === "divine" ? 16 : 1);
  PH.prices = { currentRate: () => ({}), chaosEquivalentOf: inChaos, toChaosEquivalent: ({ amount, currency }) => inChaos(amount, currency) };
  PH.builds = { key: (b) => b.id, isSame: (a, b) => Boolean(a && b) && a.id === b.id };
  PH.location = { current: () => ({ version: "2" }) };
  PH.subfolders = { childrenOf: (all, id) => all.filter((f) => f.parentId === id), slotKey: (piece) => piece.slot };
  const saved = vm.runInContext(`(() => { ${cut("  const hangs =", "  function resetTotal(")}
    ${cut("  function buildContext(", "  /* The same folder the build has")}
    return { hungItems, totalHistory }; })()`, sandbox);
  const build = { id: "b1" };
  const item = (id, amount, folderId, more) => ({ id, solvedBuild: build, folderId, location: { version: "2" }, priceHistory: [{ amount, currency: "divine" }], ...more });
  store = { trades: {}, folders: [{ id: "f", version: "2", solvedBuild: build }, { id: "belt", parentId: "f", version: "2", piece: { slot: "Belt" } }, { id: "plain", parentId: "f", version: "2" }],
    savedListings: [item("a", 300, "belt"), item("b", 290, "belt"), item("c", 5, "plain"), item("d", 7, "plain"), item("e", 1)] };
  const total = async () => saved.totalHistory(build, await saved.hungItems(build)).at(-1).amount / 16;
  check("only the cheapest in a slot's sub-folder counts", await total() === 303, await total());
  store.savedListings[0].folderId = null;
  check("one taken out of it counts again", await total() === 603, await total());
  check("and that is no change of price", saved.totalHistory(build, await saved.hungItems(build)).length === 1);
  store.savedListings[0].folderId = "belt";
  store.folders[0].solvedBuild = { id: "b2" };
  check("nor do another build's sub-folders group them", await total() === 603, await total());
  Object.assign(PH, { prices: kept.prices, builds: kept.builds, subfolders: kept.subfolders, location: kept.location });
  sandbox.localStorage = kept.local;
  store = kept.store;
}

console.log("\n== hot deals ==");
{
  const before = PH.prices;
  vm.runInContext(fs.readFileSync(path.join(__dirname, "..", "src", "content", "prices.js"), "utf8"), sandbox);
  const lots = (...prices) => prices.map((p, i) => ({ id: `l${i}`, amount: p, currency: "divine", chaos: p * 16 }));
  const found = (...prices) => [...PH.prices.dealsAmong(lots(...prices), 16)].map(([id, d]) => `${id}:${d.under}`).join();
  const is = (name, got, want) => check(name, got === want, got);
  is("a price in line with the next is none", found(298, 300, 300, 305), "");
  is("ten divine under the next is one, whatever its share", found(290, 300, 300), "l0:3");
  is("in any order they come", found(300, 305, 240, 300), "l2:20");
  is("two at one price both are", found(290, 290, 300), "l0:3,l1:3");
  is("four at a price are the price", found(290, 290, 290, 290, 300, 300), "");
  is("a few listings are enough", found(40, 60, 90), "l0:33");
  is("even two", found(40, 60), "l0:33");
  is("one alone says nothing", found(40), "");
  is("nor do none", found(), "");
  is("nor any number at one price", found(40, 40), "");
  is("the first step of a climb is one", found(100, 130, 170), "l0:23");
  is("five off is not, however far the ones after", found(290, 295, 300, 300, 340), "");
  is("a cheaper item needs a share off", found(9, 10, 10), "");
  is("and burns with it", found(8, 10, 10), "l0:20");
  is("less than a divine saved is none", found(2, 2.5, 2.5), "");
  is("a divine saved is", found(1, 2, 2), "l0:50");
  const missed = [];
  for (let r = 500; r < 40000; r += 7) {
    const at = (p, i) => ({ id: `l${i}`, amount: p, currency: "divine", chaos: p * (r / 100) });
    for (const [low, usual] of [[290, 300], [190, 200], [90, 100], [8.5, 10], [2, 3]]) {
      if (PH.prices.dealsAmong([low, low, usual].map(at), r / 100).size !== 2) missed.push(`${low} at ${r / 100}`);
    }
  }
  is("exactly enough is enough at any exchange rate", missed.slice(0, 3).join(), "");
  const [deal] = PH.prices.dealsAmong(lots(240, 300, 300, 305, 305, 308, 310), 16).values();
  check("it keeps the next few prices", JSON.stringify(deal.next.map(([n]) => n)) === "[300,300,305,305,308]");
  is("the tag says what is saved", PH.prices.dealText(deal), "Save 60 Div (20%)");
  is("in whole divines without a decimal", PH.prices.dealText({ saves: 6, under: 50 }), "Save 6 Div (50%)");
  is("once it is out, it says what it was", PH.prices.dealText(deal, false), "Was 60 Div (20%) under the next");
  is("and in part ones with it", PH.prices.dealText({ saves: 1.5, under: 30 }), "Save 1.5 Div (30%)");
  PH.prices = before;
}

console.log("\n== dragging stat filters ==");
{
  const page = { abort: null, document: { addEventListener() {} }, addEventListener() {}, AbortController, JSON, setTimeout };
  page.window = page;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "src", "content", "page-filters.js"), "utf8"), page);
  const { plan } = page.phPageFilters;
  /* The page's own handling of each step. */
  const apply = (stats, steps) => {
    const now = JSON.parse(JSON.stringify(stats));
    const run = {
      setStatFilter: ({ group, index, value }) => { now[group].filters[index] = value; },
      removeStatFilter: ({ group, index }) => { now[group].filters.splice(index, 1); },
      pushStatGroup: ({ type, filters }) => { now.push({ type, filters }); },
      setStatGroupValue: ({ group, value }) => { now[group].value = value; },
    };
    for (const [name, payload] of steps) run[name](payload);
    return now;
  };
  const f = (id, value) => ({ id, disabled: false, ...(value ? { value } : {}) });
  const stats = [{ type: "and", filters: [f("a", { min: 1 })] },
    { type: "count", value: { min: 1 }, filters: [f("b", { min: 34 }), f("c"), f("d")] },
    { type: "weight2", filters: [f("e", { weight: 3, min: 2 })] }];
  const move = (from, to, copy) => apply(stats, plan(stats, { group: from[0], index: from[1] },
    Array.isArray(to) ? { group: to[0], index: to[1] } : { fresh: true }, copy));
  const ids = (now) => now.map((g) => g.filters.map((x) => x.id).join("")).join(" ");

  check("a filter moves into another group where it is let go", ids(move([1, 0], [0, 0])) === "ba cd e");
  check("and keeps its numbers and tick", JSON.stringify(move([1, 0], [0, 1])[0].filters[1]) === JSON.stringify(stats[1].filters[0]));
  check("Ctrl leaves the original", ids(move([1, 1], [0, 1], true)) === "ac bcd e");
  check("it moves down within its group", ids(move([1, 0], [1, 3])) === "a cdb e");
  check("and up", ids(move([1, 2], [1, 0])) === "a dbc e");
  check("let go beside itself, nothing changes",
    [1, 2].every((index) => plan(stats, { group: 1, index: 1 }, { group: 1, index }, false).length === 0));
  check("a weighted group gives it a weight of 1", JSON.stringify(move([1, 0], [2, 1])[2].filters[1].value) === '{"min":34,"weight":1}');
  check("leaving one drops the weight and keeps the rest", JSON.stringify(move([2, 0], [1, 0])[1].filters[0].value) === '{"min":2}');
  const fresh = move([0, 0], "new");
  check("a new group from the first one counts to 1", ids(fresh) === " bcd e a" && fresh[3].type === "count" && fresh[3].value.min === 1);
  check("a new group is otherwise of the same kind", move([2, 0], "new")[3].type === "weight2" && move([2, 0], "new")[3].filters[0].value.weight === 3);
  let whole = true;
  for (let a = 0; a < 3; a++) for (let i = 0; i < stats[a].filters.length; i++) for (let b = 0; b < 3; b++) for (let j = 0; j <= stats[b].filters.length; j++) {
    whole &&= [...ids(move([a, i], [b, j])).replace(/ /g, "")].sort().join("") === "abcde";
  }
  check("no move loses or doubles a filter", whole);
}

{
  /* A bookmarked search and the worn item it is for. */
  const PH = sandbox.window.PH;
  const kept = { subfolders: PH.subfolders, builds: PH.builds, store, local: sandbox.localStorage, session: sandbox.sessionStorage };
  const memory = (data = {}) => ({ getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = String(v); }, removeItem: (k) => { delete data[k]; } });
  const local = {}, session = {};
  sandbox.localStorage = memory(local);
  sandbox.sessionStorage = memory(session);
  PH.builds = { key: (b) => b.id, isSame: (a, b) => Boolean(a && b) && a.id === b.id };
  const gathered = [];
  PH.subfolders = { slotKey: (piece) => piece.slot, gather: async (folder, trade) => { gathered.push(trade.title); return null; } };
  const build = { id: "b1", name: "Test build" };
  const unique = { slot: "Body Armour", name: "Silks of Veneration", art: "a.png", text: "Rarity: Unique\nSilks of Veneration\nArcane Raiment" };
  const rare = { slot: "Helmet", name: "Wrath Ward", art: "h.png", text: "Rarity: Rare\nWrath Ward\nHewn Mask" };
  const ask = (query) => slugOf({ stats: [{ type: "and", filters: [] }], ...query });
  const at = (slug) => ({ version: "2", type: "search", slug });
  store = {
    solvedGear: { b1: [unique, rare] },
    folders: [{ id: "f", title: "Test", version: "2", solvedBuild: build }, { id: "g", title: "Loose", version: "2" }],
    trades: {
      f: [{ id: "t1", title: "Silks", location: at(ask({ name: "Silks of Veneration", type: "Arcane Raiment" })) },
        { id: "t2", title: "Other", location: at(ask({ name: "Headhunter" })) },
        { id: "t3", title: "Unlinked", piece: null, location: at(ask({ name: "Silks of Veneration" })) },
        { id: "t4", title: "From a backup", piece: { slot: "Helmet", set: null, name: "Wrath Ward" }, location: at(ask({ type: "Hewn Mask" })) }],
      g: [{ id: "t5", title: "Not the build's", location: at(ask({ name: "Silks of Veneration" })) }],
    },
  };
  const found = await find.bookmarkedFor(build, await PH.store.readAll());
  const titles = (slot) => (found.get([...found.keys()].find((k) => k.includes(slot))) ?? []).map((one) => one.title).join();
  check("a unique's bookmark in the build's folder is linked to it by name", titles("Body Armour") === "Silks");
  check("one from a backup is linked by its slot and name", titles("Helmet") === "From a backup");
  check("one just matched to its item joins the others for the slot, one that was linked already does not", gathered.join() === "Silks", gathered.join());
  check("the link is kept on the bookmark", store.trades.f[0].piece?.key === "b1" && store.trades.f[3].piece?.art === "h.png");
  check("one unlinked by hand, or in no folder of the build, is left alone", store.trades.f[2].piece === null && !store.trades.g[0].piece);
  check("a search for something else stays unlinked", store.trades.f[1].piece === undefined);
  check("a search that nothing worn was searched with belongs to no item", await find.wornFor(ask({ name: "Silks of Veneration" })) === null);
  /* The items as they stand later: the armour in another build, a jewel moved up. */
  const other = { id: "b2", name: "Second build" };
  const jewel = (slot) => ({ slot, name: "Two", art: "j.png", text: "Rarity: Rare\nTwo\nRuby" });
  store.solvedGear = { b1: [unique, rare, jewel("Jewel 1")], b2: [unique] };
  store.trades.f.push({ id: "t6", title: "Moved", piece: { key: "b1", slot: "Jewel 2", set: null, name: "Two" }, location: at(ask({})) });
  const again = await find.bookmarkedFor(build, await PH.store.readAll());
  check("an item in another slot keeps its bookmark", again.get("Jewel 1")?.[0].title === "Moved" && store.trades.f[4].piece.slot === "Jewel 1");
  store.folders.push({ id: "s", title: "Two", version: "2", parentId: "f", piece: { slot: "Jewel 2", set: null, name: "Two" } });
  store.trades.s = [{ id: "t7", title: "In its own", piece: { key: "b1", slot: "Jewel 2", set: null, name: "Two" }, location: at(ask({})) }];
  await find.bookmarkedFor(build, await PH.store.readAll());
  check("and its sub-folder goes to that slot with it", store.folders[2].piece.slot === "Jewel 1" && store.trades.s[0].piece.slot === "Jewel 1", JSON.stringify(store.folders[2]));
  store.folders.pop();
  delete store.trades.s;
  store.folders[0].solvedBuild = other;
  const moved = await find.bookmarkedFor(other, await PH.store.readAll());
  check("a folder linked to another build brings its links along", moved.get("Body Armour")?.length === 1 && store.trades.f[0].piece.key === "b2");
  const gone = store.trades.f[0].piece;
  check("a repointed search keeps its item while it asks for it",
    (await find.wornFor(ask({ name: "Silks of Veneration", type: "Arcane Raiment", more: 1 }), { build: other, piece: gone }))?.name === "Silks of Veneration");
  check("and loses it once it asks for something else", await find.wornFor(ask({ name: "Headhunter" }), { build: other, piece: gone }) === null);
  const code = PH.exchange.serializeFolder({ title: "x", version: "2" }, store.trades.f);
  const back = PH.exchange.deserializeFolder(code).trades;
  check("a backup keeps the item but not the build", back[0].piece.name === "Silks of Veneration" && !("key" in back[0].piece) && back[1].piece === undefined);
  check("nor is one unlinked by hand linked again by it", back[2].piece === null);
  /* The jewel searched from last in this tab, with nothing ticked. */
  store.solvedGear = { b1: [unique, rare, jewel("Jewel 1")] };
  session["ph.find"] = JSON.stringify({ searched: `b1|${find.pieceOf("b1", jewel("Jewel 1")).slot}|${jewel("Jewel 1").text}` });
  const mod = [{ type: "and", filters: [{ id: "explicit.stat_1" }] }];
  check("a search by base alone belongs to the item it was run from",
    (await find.wornFor(ask({ type: "Ruby" }), { build }))?.name === "Two");
  check("and still does with a filter put on since", (await find.wornFor(ask({ type: "Ruby", stats: mod }), { build }))?.name === "Two");
  check("but not one for another base", await find.wornFor(ask({ type: "Emerald" }), { build }) === null);
  PH.builds = kept.builds;
  PH.subfolders = kept.subfolders;
  store = kept.store;
  sandbox.localStorage = kept.local;
  sandbox.sessionStorage = kept.session;
}

console.log("\n=== calling off imports ===");
{
  const [running, waiting] = [sandbox.newImport(), sandbox.newImport()];
  running.started = true;
  sandbox.cancelImports(waiting);
  check("cancelling one import leaves another running", waiting.cancelled && !running.cancelled);
  sandbox.cancelImports();
  check("cancelling from the panel stops them all", running.cancelled);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
})();
