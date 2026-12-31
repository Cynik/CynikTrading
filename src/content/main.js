/* =========================================================================
   main.js — boots everything. Loaded last, so every PH.* module exists.
   =========================================================================
   Reading order for this project: store.js (what's saved) → location.js (how
   trade URLs work) → panel.js (the shell) → bookmarks/saved (the tabs) →
   this file (wiring).
   ========================================================================= */

var LOG = (...args) => console.log("[PoE Helper]", ...args);

/* -------------------------------------------------------------------------
   FEATURE — Type "~" for me automatically in stat filter and item boxes
   -------------------------------------------------------------------------
   A leading "~" makes the trade site's text search fuzzy: the words match
   anywhere, in any order. So "~life regen" finds "Regenerate # Life per
   second", and "~fury greaves" finds "Birth of Fury Stone Greaves", where
   the plain text finds nothing.

   Fuzzy is what you want almost every time, so we type it for you, and keep
   it there: a stat box always starts with "~" (a re-opened stat keeps its
   text behind it), and clearing or editing the text puts it straight back.
   The item-name box gets it in front of any text it holds, but an empty
   one is left empty. Never doubled up ("~~life"). Any text after the "~" is
   highlighted on focus so it can be typed over. The popup toggle is the
   only way to turn this off. */

var STAT_FILTER_INPUT = 'input.multiselect__input, .filter-select input[type="text"]';
var TILDE = "~";

var tildeEnabled = true;

/* The "~" goes on the stat-filter boxes and the item-name box. The other
   multiselects (category, rarity, …) are left alone: a "~" there would wipe
   the selection. */
function boxKind(input) {
  if (!input.matches(STAT_FILTER_INPUT)) return null;
  if (input.closest(".search-left")) return "item";
  const groupText = input.closest(".filter-group")?.textContent.trim() ?? "";
  if (/^(Type|Equipment|Requirements|Endgame|Miscellaneous|Trade) Filters/.test(groupText)) return null;
  return "stat";
}

/* Clicking an already-picked stat swaps its label for a brand-new, empty
   search box. Remember the label so the box can be seeded with it. */
var pickedStat = null;
document.addEventListener(
  "mousedown",
  (event) => {
    const title = event.target.closest?.(".filter-title-clickable");
    const label = title?.querySelector("span:not(.sep)")?.textContent.trim();
    pickedStat = label ? { label, at: Date.now() } : null;
  },
  true
);

function writeValue(input, value) {
  input.value = value;
  /* Setting .value doesn't tell the trade site's own code anything changed,
     so the dropdown won't re-filter unless we fire the event it listens for. */
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.setSelectionRange(input.value.length, input.value.length);
}

function fillTilde(input, kind) {
  if (!tildeEnabled || input.value.startsWith(TILDE)) return;

  if (kind === "item") {
    /* Only ever prefix text that's already there — seeding an empty item box
       would make it look like the picked item was deleted. */
    if (input.value) writeValue(input, TILDE + input.value);
    return;
  }

  const seed = input.value === "" && pickedStat && Date.now() - pickedStat.at < 1500 ? pickedStat.label : "";
  writeValue(input, TILDE + (input.value || seed));
}

/* Listening on the document (not on each input) matters: re-opening a picked
   stat creates a new input and focuses it immediately, before any scan could
   have attached a listener to it. The site also resets the box's text as it
   opens, which can land after the focus, so re-check briefly while the box is
   still the active element. */
/* When the box already holds text past the "~", that text is highlighted on
   focus, so typing replaces it while the "~" stays put. The highlight is
   re-applied on each re-check until the user starts typing, because the
   site's own resets and the click's mouseup would otherwise drop it. */
var autoSelectInput = null;

function selectAfterTilde(input) {
  if (autoSelectInput !== input || !input.value.startsWith(TILDE) || input.value.length <= TILDE.length) return;
  input.setSelectionRange(TILDE.length, input.value.length);
}

document.addEventListener("focusin", (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement)) return;
  const kind = boxKind(input);
  if (!kind) return;
  if (kind === "item") document.dispatchEvent(new CustomEvent("ph-take-typed"));
  autoSelectInput = tildeEnabled ? input : null;
  fillTilde(input, kind);
  selectAfterTilde(input);
  for (const delay of [0, 60, 200]) {
    setTimeout(() => {
      if (document.activeElement !== input) return;
      fillTilde(input, kind);
      selectAfterTilde(input);
    }, delay);
  }
  setTimeout(() => {
    if (autoSelectInput === input) autoSelectInput = null;
  }, 250);
});

/* The mouseup that ends the focusing click would collapse the highlight into
   a caret; swallow it while the highlight is still pending. */
document.addEventListener(
  "mouseup",
  (event) => {
    if (event.target === autoSelectInput && autoSelectInput.selectionStart !== autoSelectInput.selectionEnd) {
      event.preventDefault();
    }
  },
  true
);

/* Once the user types, stop re-highlighting so their keystrokes aren't
   selected out from under them. */
document.addEventListener(
  "keydown",
  (event) => {
    if (event.target === autoSelectInput) autoSelectInput = null;
  },
  true
);

/* Keep the "~" in place while typing: clearing a stat box or editing its text
   puts it straight back in front of whatever is there. */
document.addEventListener("input", (event) => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !tildeEnabled) return;
  const kind = boxKind(input);
  if (!kind || input.value.startsWith(TILDE)) return;
  if (kind === "item" && !input.value) return;

  const caret = input.selectionStart ?? input.value.length;
  input.value = TILDE + input.value;
  input.setSelectionRange(caret + 1, caret + 1);
  input.dispatchEvent(new Event("input", { bubbles: true }));
});

/* -------------------------------------------------------------------------
   Watching the page
   ------------------------------------------------------------------------- */

/* The trade site rewrites its own HTML constantly and changes the URL without
   a page load, so nothing can be done once at startup. */
function scan() {
  /* Cheap to call every time (mount() itself no-ops instantly once the
     panel already exists) — this is what lets the panel still appear if
     #trade's real content renders in slightly after document_idle fired,
     since boot() otherwise only ever tries mounting once. */
  PH.panel.mount();
  PH.prices.annotate();
  PH.prices.sortResultsByPrice();
  PH.runeless.mark(); // ahead of the deals, which pass over what it marks
  PH.prices.markDeals();
  PH.saved.enhanceRows();
  PH.itemButtons.enhanceRows();
  PH.solved.enhanceRows();
}

var scanQueued = false;
function queueScan() {
  if (scanQueued) return;
  scanQueued = true;
  requestAnimationFrame(() => { scanQueued = false; scan(); });
}

/* Our own DOM edits re-trigger the observer. What stops that becoming a loop
   is that every enhancer marks what it has already touched and selects with
   :not([mark]) — so a second pass over the same rows does nothing. */
function watchDom() {
  const observer = new MutationObserver(queueScan);
  observer.observe(document.body, { childList: true, subtree: true });
}

/* -------------------------------------------------------------------------
   Watching the URL

   The trade site navigates with pushState, which fires no event. Polling is
   the honest answer, and it's what Better Trading does. We only poll while
   the window has focus, so a background tab costs nothing.
   ------------------------------------------------------------------------- */

var POLL_MS = 500;
var lastPath = null;
var pollTimer = null;
/* What was last priced; see checkResultsForPricing below. */
var lastPricedRowId = null;

async function checkLocation() {
  const path = window.location.pathname;
  if (path === lastPath) return;
  lastPath = path;
  lastPricedRowId = null;

  await PH.store.noteLeague(PH.location.current());
  PH.panel.refresh();
}

/* Once real results are showing for whatever search we're now on, ask
   Bookmarks to record a price observation if this happens to be a search
   we've saved. This is the same DOM the page
   already loaded on its own; nothing is fetched or clicked to make this
   happen.

   Keyed off the current cheapest row's own data-id, not a one-shot "already
   priced this visit" flag — the trade site's own Live Search updates
   results in place with no navigation at all, so a flag reset only on URL
   change meant a cheaper listing that appeared after the first capture
   would not be recorded until the next full navigation. Re-checking whenever the
   cheapest row's identity changes catches that; PH.store's own price
   history already collapses a same-price recheck into a timestamp refresh
   rather than a new slot, so calling this more often than "once per visit"
   doesn't flood history even when the cheapest row keeps being the same
   one across repeated poll ticks. */
function checkResultsForPricing() {
  /* Asked before looking for a row, as asking is also what sets right an address
     the site left behind, results or none. */
  const page = PH.location.shown();
  const { run = "" } = page;
  PH.runeless.mark(page);
  const deals = PH.prices.markDeals();
  const row = PH.prices.cheapestRowOnPage();
  if (!row) return;
  /* The same listing can come first in two searches, each with its own price to
     note. Whether it is a deal may only be known once more rows or the rate are in. */
  const seen = `${run} ${row.dataset.id} ${deals.get(row.dataset.id)?.at ?? ""}`;
  if (seen === lastPricedRowId) return;
  lastPricedRowId = seen;
  PH.bookmarks.notePriceIfMatch();
  PH.find.notePrice();
}

function startPolling() {
  if (pollTimer) return;
  pollTimer = setInterval(() => {
    checkLocation();
    checkResultsForPricing();
    PH.prices.refreshRateIfStale();
  }, POLL_MS);
}

function stopPolling() {
  clearInterval(pollTimer);
  pollTimer = null;
}

/* -------------------------------------------------------------------------
   Boot
   ------------------------------------------------------------------------- */

async function boot() {
  LOG("starting on", window.location.href);

  /* Nothing is drawn or measured before the styles are in. */
  await PH.styled;

  await PH.store.migrateLegacyBookmarks();

  const settings = await PH.store.getSettings();
  tildeEnabled = settings.tildePrefix !== false;

  PH.panel.registerTab("bookmarks", (container) => PH.bookmarks.render(container));
  PH.panel.registerTab("saved", (container) => PH.saved.render(container));
  PH.panel.registerTab("builds", (container) => PH.builds.render(container));

    /* Ahead of the site's own fields: item text is no use in any of them. */
  document.addEventListener("paste", (event) => {
    if (!document.getElementById("ph-panel") || PH.location.current().version !== "2") return;
    const listing = PH.find.pastedListing(event.clipboardData?.getData("text/plain"));
    if (!listing) return;
    event.preventDefault();
    event.stopPropagation();
    PH.staging.open(listing);
  }, true);

  const mounted = PH.panel.mount();
  if (!mounted) LOG("panel not mounted — the trade app isn't on this page");
  await PH.rateLimitOverlay.init();

  await PH.prices.init();

  scan();
  watchDom();

  /* Only start the interval if the tab already has focus — if it doesn't,
     "focus" will fire startPolling() the normal way when it eventually
     does. Starting unconditionally here would leak a permanent interval
     for a tab opened in the background: blur can only stop what focus
     already started, and a tab that's never been focused never fires
     blur either. */
  if (document.hasFocus()) startPolling();
  checkLocation();
  window.addEventListener("focus", startPolling);
  window.addEventListener("blur", stopPolling);

  /* React to changes made in the popup or another tab. */
  PH.store.onChange((changes) => {
    if (changes.settings) {
      const next = changes.settings.newValue ?? {};
      tildeEnabled = next.tildePrefix !== false;
      PH.prices.setEnabled(next.showPriceConversion !== false);
      PH.prices.setSortEnabled(next.sortByTruePrice !== false);
    }
    /* savedGroups on its own (not paired with a savedListings write) only
       happens for a pure group rename — every other group action
       (creating one, ungrouping, a listing being deleted out from under
       one) also touches savedListings in the same flow, which already
       covers it. */
    if (changes.folders || changes.trades || changes.savedListings || changes.savedGroups) PH.panel.refresh();
    /* Keeps a result row's own "Save Listing"/"Saved" button in sync with
       storage — covers removing a listing from the Saved tab (in this tab
       or a different one) reverting the button on the search results tab
       it came from, if that tab still has the row on screen. */
    /* A folder linked or unlinked can change which build the page's results save to. */
    if (changes.savedListings || changes.solvedPinnedBuild || changes.folders || changes.trades) PH.saved.syncSaveButtons();
  });

  LOG("ready");
}

boot();

