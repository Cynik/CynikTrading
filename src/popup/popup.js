/* The popup's settings. It is destroyed on a click elsewhere, so it reads them
   fresh every time. On a page that holds a build, import.js takes it over. */

/* Firefox's `browser.*` returns promises where its `chrome.*` doesn't. */
const browserAPI = typeof browser !== "undefined" ? browser : chrome;

const rateEl = document.getElementById("rate");
const tildeBox = document.getElementById("tilde");
const pricesBox = document.getElementById("prices");
const sortBox = document.getElementById("sort");

const DEFAULTS = { tildePrefix: true, showPriceConversion: true, sortByTruePrice: true };

async function getSettings() {
  const { settings = {} } = await browserAPI.storage.local.get("settings");
  return { ...DEFAULTS, ...settings };
}

/* Both checkboxes' change handlers read-then-write the same `settings`
   object — toggling one right after the other (fast keyboard tabbing, or
   just two quick clicks) can otherwise interleave: the second handler's
   read lands before the first handler's write, so its write clobbers the
   first toggle instead of building on it. Chaining every write through
   this one promise serializes them. */
let writeChain = Promise.resolve();
function serialize(fn) {
  const result = writeChain.then(fn, fn);
  writeChain = result.then(() => {}, () => {});
  return result;
}

async function bindToggle(box, key) {
  const settings = await getSettings();
  box.checked = settings[key] !== false;

  box.addEventListener("change", () => serialize(async () => {
    const current = await getSettings();
    current[key] = box.checked;
    await browserAPI.storage.local.set({ settings: current });
  }));
}

/* Which game the active tab is on ("/trade2/..." is PoE 2, everything else
   is PoE 1 — same rule as PH.location.parseVersion in the content script,
   duplicated here since the popup is a separate context with no access to
   that module). Falls back to poe1 if the active tab isn't a trade page. */
async function activeGame() {
  try {
    const [tab] = await browserAPI.tabs.query({ active: true, currentWindow: true });
    const url = tab?.url ? new URL(tab.url) : null;
    const path = url?.pathname ?? "";
    const poe2 = path.startsWith("/trade2") || /^\/trade\/\w+\/poe2\//.test(path)
      || /(^|\.)pathofexile2\.com$/.test(url?.hostname ?? "");
    return poe2 ? "poe2" : "poe1";
  } catch {
    return "poe1";
  }
}

/* Reloads the extension so updated files take effect, then (via the
   service worker, since this popup dies with the reload) refreshes any open
   trade tabs — their old content scripts are orphaned by the reload. */
let warned = false;
document.getElementById("reload").addEventListener("click", async (event) => {
  /* An update stops whatever is running, so that takes a second press. */
  const button = event.currentTarget;
  const reply = warned ? null : await browserAPI.runtime.sendMessage({ type: "PH_BUSY" }).catch(() => null);
  if (reply?.busy) {
    warned = true;
    button.textContent = "Still working. Update anyway?";
    return;
  }
  await browserAPI.storage.local.set({ refreshTradeTabsAfterReload: true });
  browserAPI.runtime.reload();
});

/* Shows the "Update available" strip only when the files on disk differ from
   what this extension loaded with — only ever true for an unpacked copy
   being edited. The service worker owns the comparison. */
async function checkForUpdate() {
  try {
    const res = await browserAPI.runtime.sendMessage({ type: "CHECK_FOR_UPDATE" });
    if (res?.updateAvailable) document.getElementById("update").hidden = false;
  } catch {
    /* no worker answer — just leave the strip hidden */
  }
}
checkForUpdate();

/* Chaos Orb is the divine<->"small unit" pairing for both games. */
async function showRate() {
  try {
    const game = await activeGame();
    const res = await browserAPI.runtime.sendMessage({ type: "GET_CURRENCY_RATE", game });
    if (!res?.ok) {
      rateEl.textContent = "Exchange rate unavailable";
      return;
    }
    const { divineInChaos, league } = res.data;
    rateEl.textContent = `1 divine ≈ ${divineInChaos.toFixed(1)} chaos · ${league}`;
  } catch {
    rateEl.textContent = "Exchange rate unavailable";
  }
}

bindToggle(tildeBox, "tildePrefix");
bindToggle(pricesBox, "showPriceConversion");
bindToggle(sortBox, "sortByTruePrice");
showRate();



