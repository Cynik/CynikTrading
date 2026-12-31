/* Loads every content script in manifest order against a stand-in browser,
   then checks that each PH.<module>.<member> they refer to exists. Catches a
   renamed or removed function that one file still calls.

   Run with: node test/wiring-test.js */
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const scripts = manifest.content_scripts.flatMap((entry) => entry.js ?? []);

/* Accepts any property read or call, so module bodies can run without a page. */
function anything() {
  const seen = new Map();
  const target = function () {};
  return new Proxy(target, {
    get(_, key) {
      if (key === Symbol.toPrimitive) return () => "";
      if (key === Symbol.iterator) return function* () {};
      if (key === "then") return undefined;
      if (!seen.has(key)) seen.set(key, anything());
      return seen.get(key);
    },
    set(_, key, value) { seen.set(key, value); return true; },
    apply: () => anything(),
    construct: () => anything(),
  });
}

/* Storage answers with a promise, as the real one does. */
const stored = { get: async () => ({}), set: async () => {}, remove: async () => {} };
const extension = anything();
extension.storage = { local: stored, session: stored, onChanged: { addListener() {} } };

const sandbox = vm.createContext({
  console: { log() {}, warn() {}, error() {}, debug() {} },
  setTimeout: () => 0, setInterval: () => 0, clearTimeout() {}, clearInterval() {},
  URL, URLSearchParams, TextEncoder, TextDecoder, atob, btoa, AbortController,
  chrome: extension, document: anything(), location: anything(), navigator: anything(),
  localStorage: anything(), sessionStorage: anything(), history: anything(),
  MutationObserver: anything(), ResizeObserver: anything(), IntersectionObserver: anything(),
  addEventListener() {}, removeEventListener() {}, matchMedia: anything(),
});
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

let failures = 0;
for (const file of scripts) {
  try {
    vm.runInContext(fs.readFileSync(path.join(root, file), "utf8"), sandbox, { filename: file });
  } catch (err) {
    failures++;
    console.log(`FAIL ${file} did not load: ${err.message}`);
  }
}

const PH = vm.runInContext("typeof PH === 'undefined' ? null : PH", sandbox);
if (!PH) {
  console.log("FAIL no PH namespace");
  process.exit(1);
}

/* Members a module adds to itself after loading. */
const assignedLater = new Set(scripts.flatMap((file) =>
  [...fs.readFileSync(path.join(root, file), "utf8").matchAll(/\bPH\.(\w+\.\w+)\s*=(?!=)/g)].map((m) => m[1])));

let checked = 0;
for (const file of scripts) {
  const source = fs.readFileSync(path.join(root, file), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  /* The browser draws its own box for `title`, over the extension's: a tooltip
     is changed with PH.ui.tip. */
  if (/setAttribute\("title"|\b(?:btn|button|node|row|track|m|link|chip|tile)\.title\s*=(?!=)/.test(source)) {
    failures++;
    console.log(`FAIL ${file}: sets the browser's title; use PH.ui.tip`);
  }
  for (const [, mod, member] of source.matchAll(/\bPH\.([A-Za-z]\w*)\??\.([A-Za-z]\w*)/g)) {
    if (mod === "browserAPI") continue;
    checked++;
    if (assignedLater.has(`${mod}.${member}`)) continue;
    if (!(mod in PH) || PH[mod] == null || !(member in Object(PH[mod]))) {
      failures++;
      console.log(`FAIL ${file}: PH.${mod}.${member} does not exist`);
    }
  }
}

/* A function declared twice at a file's top level (or a module's) is replaced
   by the later one without a word, so one caller gets the other's behavior. */
const sources = [...new Set([...scripts, ...fs.readdirSync(path.join(root, "src", "background")).map((name) => `src/background/${name}`)])];
for (const file of sources.filter((name) => name.endsWith(".js"))) {
  const text = fs.readFileSync(path.join(root, file), "utf8");
  const indent = /^PH\.\w+ = \(\(\) => \{/m.test(text) ? "  " : "";
  const names = [...text.matchAll(new RegExp(`^${indent}(?:async )?function (\\w+)`, "gm"))].map((found) => found[1]);
  for (const name of new Set(names.filter((n, at) => names.indexOf(n) !== at))) {
    failures++;
    console.log(`FAIL ${file}: function ${name} is declared twice`);
  }
}

/* Chrome's background loads by importScripts what Firefox's lists in the manifest. */
{
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
  const worker = fs.readFileSync(path.join(root, manifest.background.service_worker), "utf8");
  const loaded = [...(worker.match(/importScripts\(([^)]*)\);/)?.[1] ?? "").matchAll(/"([^"]+)"/g)].map((m) => `src/background/${m[1]}`);
  checked++;
  if ([...loaded, manifest.background.service_worker].join() !== manifest.background.scripts.join()) {
    failures++;
    console.log("FAIL manifest.json: background scripts differ from what the service worker loads");
  }
}

console.log(`${checked} references checked, ${failures} failed`);
process.exit(failures ? 1 : 0);
