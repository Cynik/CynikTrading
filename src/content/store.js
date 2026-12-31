/* =========================================================================
   store.js — everything that gets saved, and the only file that touches
   browser storage. Loaded first, so every other file can use PH.store.
   =========================================================================
   Data model (all under PH.browserAPI.storage.local):

     folders      [ { id, title, icon, version, archivedAt, totalCostHistory? } ]
                    totalCostHistory is [ { amount, currency: "chaos",
                    parts, capturedAt } ], oldest first and capped like a
                    trade's priceHistory. parts is what the total was made of,
                    { "<tradeId>": [ amount, currency, slot? ] }, so that it
                    moves only when a price does; of those with one slot only
                    the cheapest counts — see nextTotals below. It's the
                    sum of every trade's own latest price, refreshed only
                    when the folder is opened (PH.bookmarks.renderTrades)
                    and read as-is everywhere else, including collapsed, so
                    showing it (its latest entry, a trend arrow, and a hover
                    popup of past totals) doesn't need a trades fetch per
                    folder. Absent (undefined) until a folder's been opened
                    at least once since this existed, and never gains an
                    entry for an open that found nothing priced.
     trades       { "<folderId>": [ { id, title, completedAt, location,
                                       priceHistory?, piece?, repointedAt? } ] }
                    piece is the worn item the search is for, { key, slot, set,
                    name, art }, key being its build's; null once unlinked by
                    hand — see PH.find.wornFor and bookmarkedFor.
                    priceHistory is [ { amount, currency, capturedAt, deal? } ],
                    oldest first, capped at 5 — the cheapest listing on the
                    page each time this trade's search was observed: at
                    save, at repoint (which resets the history — the old
                    entries belonged to whatever search this used to point
                    at), and automatically whenever you visit the bookmarked
                    search on the trade site (see PH.bookmarks.notePriceIfMatch
                    and the poll loop in main.js). A snapshot, not a live
                    price; see PH.prices.cheapestOnPage. A repeat visit within
                    3 hours that finds the same price refreshes the latest
                    entry's timestamp rather than taking a slot — see
                    PH.store.pushTradePrice (and pushFolderTotalCost, which
                    shares the same capped/deduped-history logic). Trades
                    saved before this existed may still carry the old
                    singular `priceAtSave` field — readers fall back to
                    treating it as a 1-entry history.
     savedListings [ { id, savedAt, listedAt, league, location, sourceId,
                       title, name, type, icon, rarity, unidentified,
                       corrupted, price, priceIcon, seller, mods, properties,
                       additionalStats, priceHistory?, groupId? } ]
                    properties is [ { id, text, value } ] — every base
                    property line on the item (quality, item level, the
                    Requires line, ...) via .item-property — see
                    itemProperties in saved.js. id is the property's own
                    data-field attribute (e.g. "ev" for Evasion Rating,
                    verified 2026-08 against a real property's outerHTML),
                    the same convention a mod's own id uses; value is the
                    same best-effort first-number read modRollValue
                    already does for mods. Both exist so the compare modal
                    can offer the same click-a-stat-to-sort-every-column
                    behavior GGG's own trade site offers for its property
                    columns, not just for mods — see comparePropertyCell/
                    propValueFor in saved.js. text is the full "Label:
                    value" display string, not split into individual
                    fields — the actual property set varies too much by
                    item type/base to catalog beyond that. additionalStats
                    is the same { id, text, value } shape, but from the
                    separate .itemPopupAdditional block instead (DPS/
                    Physical DPS/Elemental DPS for a weapon, Base
                    Percentile/Armour/Evasion/Energy Shield for armour —
                    see itemAdditionalStats in saved.js), kept apart from
                    properties rather than merged into one flat list
                    because GGG's own item popup visually separates them
                    into their own groups (Item Level/Requires Level
                    together, Intangibility and similar one-off quirks
                    together, the base .item-property readings together,
                    and this .itemPopupAdditional block together, in that
                    order) — see itemPropertyBlocks in saved.js, which is
                    what actually reconstructs that grouping for display;
                    this schema just keeps the two sources apart so it
                    can. Listings saved before either existed just have
                    none; listings saved before id/value existed on these
                    have plain strings instead, same fallback mods already
                    has for the same reason. groupId,
                    when set, references a savedGroups entry (below) — set
                    by dragging one
                    listing onto another,
                    cleared (deleted along with an empty group) by
                    ungrouping. Absent for a listing that's never been
                    manually grouped.
                    rarity is GGG's own item-popup--<rarity> class, read
                    generically (see itemRarity in saved.js) — "unique",
                    "currency", and "magic" confirmed against real rows;
                    "rare"/"normal" inferred from that same pattern, not
                    independently seen. Drives the Saved tab's auto-grouping
                    groups magic/rare listings by type alone rather than
                    by full title. Listings saved before this existed are
                    just never grouped/searched with rarity in mind.
                    unidentified is true if GGG showed a plain
                    "Unidentified" line on the item at save time (see
                    isUnidentified in saved.js) — its explicit/rolled
                    affixes are hidden while unidentified, but any
                    implicit(s) still show and still end up in mods same as
                    any other listing. Shown as its own badge on the
                    listing alongside the mods list (not instead of it —
                    mods may be empty, one implicit, or several). Listings
                    saved without it are never treated as unidentified.
                    corrupted is true if GGG showed a plain "Corrupted" line
                    on the item at save time (see isCorrupted in saved.js) —
                    a critical identifier, since a corrupted item never
                    rerolls and rules out most crafting, so it's shown as
                    its own centered line (not folded into the unidentified
                    badge's styling) matching where GGG's own popup shows
                    it. Listings saved without it are never flagged as
                    corrupted.
                    icon is the item's own artwork <img src> (web.poecdn.com),
                    priceIcon the currency image's own <img src> from GGG's
                    CDN — both captured at save time since a saved listing
                    has no live row left to re-read them from later;
                    listings saved before icon existed just have no item
                    image. listedAt is when GGG says the listing itself was
                    posted (parsed from the row's own "listed X ago" text —
                    see parseListedAgo in saved.js — so it's only as precise
                    as that text's unit), separate from savedAt (when you
                    clicked Save Listing). Set at save time. Listings saved
                    without listedAt fall back to showing savedAt instead.
                    sourceId is the result row's own data-id, GGG's id for
                    that specific listing — lets PH.saved.syncSaveButtons
                    recognize "already saved" if the same search turns up
                    the same listing again; listings saved before this
                    existed just never match. name/type are the item's
                    flavour name and base type kept apart
                    (not joined like the display title). mods is
                    [ { id, text, value, kind?, range?, affix? } ] — id is
                    the stat's own internal id from its data-field
                    attribute;
                    listings saved before that existed just have plain
                    strings instead. kind ("implicit"/"explicit"/"pseudo",
                    the last being GGG's own computed "total" summary
                    lines like "+142 total maximum Life"), range
                    ({min, max}, the roll's own possible bounds), and
                    affix ({type: "prefix"/"suffix", code}) are all read
                    straight off GGG's own display (see modLines/
                    parseModRoll/parseModAffix in saved.js) and drive the
                    compare modal's per-mod code label/roll-quality bar;
                    all absent on listings saved before they existed.
                    range is null for a mod GGG shows as a dual [a—b to
                    c—d] range (a two-part "Adds X to Y Damage" style
                    mod), which isn't parsed. affix.code is GGG's own raw
                    tier code text verbatim — usually "P1"/"S4", but
                    sometimes a compound like "P2 + P1" for a mod that's
                    the sum of two affix rolls (verified live) — kept
                    whole rather than reduced to a single tier number so
                    a compound roll doesn't silently lose half of itself;
                    affix itself is null for an implicit (not a tiered
                    prefix/suffix affix at all) or if GGG's code text
                    doesn't match the expected shape. priceHistory is
                    [ { amount, currency, capturedAt } ], oldest first,
                    capped at 5, same capped/deduped-history shape and
                    mechanics as a bookmark trade's own priceHistory (see
                    PH.store.pushTradePrice) — seeded with the price
                    captured at save time, and appended to whenever
                    the listing shows up again at
                    another price; a same-price recheck refreshes the latest
                    entry's timestamp rather than taking a slot, so it
                    genuinely only grows on an actual price change.
                    Listings saved before this existed just have no history
                    — the plain `price` string is still shown as a fallback.
     savedGroups  [ { id, title } ]  manual groups in the Saved tab —
                    created by dragging one listing onto another (see
                    PH.saved's drag handlers), a listing's own groupId
                    references one of these. Deliberately separate from
                    automatic grouping (by icon for a unique, by category for
                    magic, rare and normal, otherwise by title — see
                    autoGroupKey in saved.js,
                    which needs no persisted state since it's recomputed
                    every render): a manual group is a real, named,
                    user-made thing, so it gets real identity here the
                    same way a Bookmarks folder does, while an automatic
                    group is just a rendering convenience with nothing to
                    remember. Renaming what started as an automatic group
                    promotes it into one of these (see PH.saved's rename
                    handler) rather than being a no-op, since there'd
                    otherwise be nothing to attach the new name to.
     tradeSearchCooldown  number | null   epoch ms until which searches should
                    wait, written by the service worker from
                    every trade search response it observes.
     tradeFetchCooldown  number | null   same shape as tradeSearchCooldown,
                    for /api/trade/fetch — a separate, tighter budget that a
                    results page spends loading its listings. Written by the
                    service worker from observed /fetch responses; shown as
                    a countdown in the rate limit box.
     tradeRateState  { search, fetch }  each null or { policy, entries,
                    recordedAt } — the latest x-rate-limit-* reading for
                    that endpoint, parsed by the service worker from the
                    response headers of trade requests the user's own
                    browsing made (policy is GGG's own label, e.g.
                    "trade-search-request-limit"; entries is one
                    { maxCount, period, currentCount } per rate-limit
                    window). Persisted so the rate-limit pill shows real
                    numbers in every tab and right after a page load.
     settings     { tildePrefix, showPriceConversion, sortByTruePrice }
     leagues      { "1": "Allflame", "2": "Runes of Aldur" }   last seen per game

   A saved search's `location` is { version, type, slug } and deliberately
   has NO league. That is the whole trick: the slug is league-independent on
   GGG's side, so a bookmark saved last league opens in the current one. See
   location.js for how the league gets filled in at click time.
   ========================================================================= */

window.PH = window.PH || {};

/* Firefox exposes a promise-based `browser.*` namespace; Chrome only has
   `chrome.*`, whose MV3 storage/runtime methods also resolve without a
   callback. Firefox does provide a `chrome.*` alias too, but it's
   callback-only there, so an `await chrome.storage.local.get(...)` call
   (the shape used throughout this file) would silently get back
   `undefined` instead of the real result.

   Read as the bare `browser`/`chrome` identifier, NOT `window.browser`/
   `window.chrome` — confirmed live (real console error: "PH.browserAPI is
   undefined") that in a Firefox CONTENT SCRIPT specifically, `window` is
   the actual page's window object, which never has `browser` attached to
   it; Firefox injects `browser` into the content script's own scope as a
   bare global instead, reachable directly but not through `window`. Chrome
   attaches `chrome` onto the content script's `window` too, so `window.
   chrome` would have kept working there, but relying on `window.` at all
   was the bug on Firefox. `typeof browser` (rather than a bare reference)
   avoids a ReferenceError on Chrome, where no global named `browser`
   exists at all. */
PH.browserAPI = typeof browser !== "undefined" ? browser : chrome;

PH.store = (() => {
  const LOG = (...a) => console.log("[PoE Helper store]", ...a);

  /* IDs only need to be unique on this machine, so this is plenty. */
  const newId = () =>
    Math.random().toString(36).slice(2) + Date.now().toString(36);

  const DEFAULTS = {
    folders: [],
    trades: {},
    savedListings: [],
    savedGroups: [],
    savedFolderOrder: [],
    tradeSearchCooldown: null,
    tradeFetchCooldown: null,
    tradeRateState: { search: null, fetch: null },
    settings: { tildePrefix: true, showPriceConversion: true, sortByTruePrice: true },
    leagues: {},
  };

  async function readAll() {
    const raw = await PH.browserAPI.storage.local.get(Object.keys(DEFAULTS));
    const data = {};
    for (const key of Object.keys(DEFAULTS)) {
      data[key] = raw[key] ?? structuredClone(DEFAULTS[key]);
    }
    return data;
  }

  /* Every mutator below reads some slice of storage, changes it in memory,
     then writes it back — and PH.browserAPI.storage.local has no compare-and-swap,
     so that read-then-write is NOT atomic. Two of these firing close
     together (a fast double-click before a button disables itself, or the
     same action taken in two trade-site tabs open at once) can interleave:
     the second one reads before the first one writes, and its write then
     silently clobbers the first change instead of building on it.

     withLock() serializes them. Where the Web Locks API is available, the
     lock is requested on navigator.locks, which MDN documents as scoped to
     the page's origin — so this also covers multiple pathofexile.com tabs,
     not just this one. Where it isn't (the Node test harness has no
     `navigator`), this falls back to an in-module promise chain, which
     still serializes everything within a single tab/content-script
     instance. Every exported function that does its own read-modify-write
     runs its whole body inside this — including migrateLegacyBookmarks,
     where serializing is what stops two tabs racing to import the same
     legacy `bookmarks` array twice: whichever runs second sees the first
     one's PH.browserAPI.storage.local.remove("bookmarks") already happened.

     navigator.locks is deliberately skipped on Firefox specifically —
     confirmed live (a real "Permission denied to access property 'then'"
     thrown from inside migrateLegacyBookmarks, the very first withLock
     call boot() makes) that Firefox's Xray wrappers can't safely let
     navigator.locks (a page-realm API; content scripts share the page's
     own `navigator`, not an extension-private one) chain onto a promise
     that resolves via the privileged browser.storage API — a known class
     of Firefox content-script bug, not specific to this one call. Chrome's
     extension model doesn't wall content scripts off from page objects
     the same way, so it keeps the real cross-tab lock; Firefox falls back
     to the same in-module chain the test harness already uses, which
     still serializes everything within one tab — losing only the
     cross-tab race protection for the rare case of two Firefox tabs on
     the trade site racing the exact same write. typeof browser !==
     "undefined" is the same Firefox-detection already used for
     PH.browserAPI above — a content script is the only context this
     runs in, so there's no background/popup case to also worry about
     here. */
  let writeChain = Promise.resolve();
  function withLock(fn) {
    const isFirefox = typeof browser !== "undefined";
    if (!isFirefox && typeof navigator !== "undefined" && navigator.locks?.request) {
      return navigator.locks.request("ph-store-mutate", fn);
    }
    const result = writeChain.then(fn, fn);
    writeChain = result.then(() => {}, () => {});
    return result;
  }

  /* ----------------------------------------------------------------------
     One-time migration from v0.1, which kept a flat `bookmarks` array with
     full URLs. We fold those into a folder rather than dropping them.
     ---------------------------------------------------------------------- */
  async function migrateLegacyBookmarks() {
    return withLock(async () => {
      const { bookmarks } = await PH.browserAPI.storage.local.get("bookmarks");
      if (!Array.isArray(bookmarks) || bookmarks.length === 0) return;

      const folders = (await PH.browserAPI.storage.local.get("folders")).folders ?? [];
      const trades = (await PH.browserAPI.storage.local.get("trades")).trades ?? {};

      const folderId = newId();
      folders.push({
        id: folderId,
        title: "Imported",
        icon: "map",
        version: "1",
        archivedAt: null,
      });

      trades[folderId] = bookmarks
        .map((b) => {
          const loc = PH.location.parseUrl(b.url);
          if (!loc) return null;
          return {
            id: newId(),
            title: b.name || "Untitled",
            completedAt: null,
            location: { version: loc.version, type: loc.type, slug: loc.slug },
          };
        })
        .filter(Boolean);

      await PH.browserAPI.storage.local.set({ folders, trades });
      await PH.browserAPI.storage.local.remove("bookmarks");
      LOG(`migrated ${trades[folderId].length} old bookmarks into a folder`);
    });
  }

  /* ---------------------------------------------------------------- folders */

  /* Gives many folders their colors or fonts in one write: `looks` is by
     folder id. Returns what they had, in the same shape. */
  async function setFolderLooks(looks) {
    return withLock(async () => {
      const { folders } = await readAll();
      const before = {};
      for (const folder of folders) {
        const look = looks[folder.id];
        if (!look) continue;
        before[folder.id] = Object.fromEntries(Object.keys(look).map((key) => [key, folder[key]]));
        Object.assign(folder, look);
      }
      await PH.browserAPI.storage.local.set({ folders });
      return before;
    });
  }

  /* The same for Saved folders. */
  async function setGroupLooks(looks) {
    return withLock(async () => {
      const { savedGroups } = await readAll();
      const before = {};
      for (const group of savedGroups ?? []) {
        const look = looks[group.id];
        if (!look) continue;
        before[group.id] = Object.fromEntries(Object.keys(look).map((key) => [key, group[key]]));
        Object.assign(group, look);
      }
      await PH.browserAPI.storage.local.set({ savedGroups: savedGroups ?? [] });
      return before;
    });
  }

  async function getFolders() {
    return (await readAll()).folders;
  }

  /* Returns the saved folder, or null if `folder.id` was given but no
     longer matches anything (it was deleted, in this tab or another, in
     the time between the editor opening and this submit) — callers must
     check for null rather than assume an id-carrying save always lands,
     since silently no-op'ing here while the caller still reports success
     would hide a real failure from the user. */
  async function saveFolder(folder) {
    return withLock(async () => {
      const { folders } = await readAll();
      if (folder.id) {
        const i = folders.findIndex((f) => f.id === folder.id);
        if (i === -1) return null;
        folders[i] = { ...folders[i], ...folder };
      } else {
        folder.id = newId();
        folder.archivedAt = folder.archivedAt ?? null;
        folders.push(folder);
      }
      await PH.browserAPI.storage.local.set({ folders });
      return folder;
    });
  }

  /* Several at once are one deletion, and one undo. */
  async function deleteFolder(...ids) {
    return withLock(async () => {
      const { folders, trades } = await readAll();
      const entries = folders.map((folder, index) => ({ kind: "folder", title: folder.title, folder, index, items: trades[folder.id] ?? [],
        /* Its sub-folders go, and come back, with it. */
        subs: folders.filter((f) => f.parentId === folder.id).map((f) => ({ folder: f, items: trades[f.id] ?? [] })) }))
        .filter(({ folder }) => ids.includes(folder.id));
      if (!entries.length) return;
      await toTrash(entries);
      const gone = new Set(entries.flatMap(({ folder, subs }) => [folder.id, ...subs.map((sub) => sub.folder.id)]));
      for (const id of gone) delete trades[id];
      await PH.browserAPI.storage.local.set({
        folders: folders.filter((f) => !gone.has(f.id)),
        trades,
      });
    });
  }

  /* Archiving moves the folder to the end of the list, the way Better
     Trading does it, so active folders stay together at the top. */
  async function toggleFolderArchive(folderId) {
    return withLock(async () => {
      const { folders } = await readAll();
      const i = folders.findIndex((f) => f.id === folderId);
      if (i === -1) return;
      const folder = folders[i];
      folder.archivedAt = folder.archivedAt ? null : new Date().toUTCString();
      folders.splice(i, 1);
      folders.push(folder);
      await PH.browserAPI.storage.local.set({ folders });
    });
  }

  /* Reordering only ever hands us the folders currently VISIBLE (one game
     version, archived or not). Splicing that subset straight into storage
     would scramble the hidden ones, so we write the reordered items back
     into the slots they already occupied. */
  async function reorderFolders(visibleIdsInNewOrder) {
    return withLock(async () => {
      const { folders } = await readAll();
      const slots = [];
      folders.forEach((f, i) => {
        if (visibleIdsInNewOrder.includes(f.id)) slots.push(i);
      });
      if (slots.length !== visibleIdsInNewOrder.length) return;
      const byId = new Map(folders.map((f) => [f.id, f]));
      slots.forEach((slot, n) => {
        folders[slot] = byId.get(visibleIdsInNewOrder[n]);
      });
      await PH.browserAPI.storage.local.set({ folders });
    });
  }

  /* ----------------------------------------------------------------- trades */

  async function getTrades(folderId) {
    return (await readAll()).trades[folderId] ?? [];
  }

  /* Returns the saved trade, or null on failure — either the parent folder
     no longer exists (guards against resurrecting an orphaned trades[]
     entry under a deleted folder id when registering a brand new trade),
     or `trade.id` was given but no longer matches anything in that folder.
     Callers must check for null; see saveFolder's own note for why a
     silent no-op here can't be allowed to look like success upstream. */
  async function saveTrade(folderId, trade) {
    return withLock(async () => {
      const { folders, trades } = await readAll();
      if (!folders.some((f) => f.id === folderId)) return null;

      const list = trades[folderId] ?? [];
      if (trade.id) {
        const i = list.findIndex((t) => t.id === trade.id);
        if (i === -1) return null;
        list[i] = { ...list[i], ...trade };
      } else {
        trade.id = newId();
        trade.completedAt = trade.completedAt ?? null;
        list.push(trade);
      }
      trades[folderId] = list;
      await PH.browserAPI.storage.local.set({ trades });
      return trade;
    });
  }

  async function replaceTrades(folderId, list) {
    return withLock(async () => {
      const { trades } = await readAll();
      trades[folderId] = list;
      await PH.browserAPI.storage.local.set({ trades });
    });
  }

  async function deleteTrade(folderId, tradeId) {
    return withLock(async () => {
      const { folders, trades } = await readAll();
      const list = trades[folderId] ?? [];
      const index = list.findIndex((t) => t.id === tradeId);
      if (index === -1) return;
      const folder = folders.find((f) => f.id === folderId);
      await toTrash([{ kind: "trade", title: list[index].title, folder, index, item: list[index] }]);
      trades[folderId] = list.filter((t) => t.id !== tradeId);
      await PH.browserAPI.storage.local.set({ trades });
    });
  }

  const PRICE_HISTORY_MAX = 5;
  /* Used by pushTradePrice and saved listings: appends entry onto a rolling
     history, capped at PRICE_HISTORY_MAX. Only a change of price earns
     a slot; the same price found again moves the latest entry's time on, and
     takes the place of any repeats before it. */
  function nextPriceHistory(history, entry) {
    const same = (e) => e.amount === entry.amount && e.currency === entry.currency;
    return [...history.slice(0, history.findLastIndex((e) => !same(e)) + 1), entry].slice(-PRICE_HISTORY_MAX);
  }

  /* `alike` is the slot a search is for: of those for one slot, only the
     cheapest will be bought. */
  const partOf = ([amount, currency], alike) => (alike ? [amount, currency, alike] : [amount, currency]);
  const partsFrom = (items) => Object.fromEntries(items.map(({ id, price, alike }) => [id, partOf([price.amount, price.currency], alike)]));

  /* The prices that count into a total, by search or, for a slot, by the slot.
     One that can't be converted stands by itself. */
  function countedParts(parts) {
    const counted = new Map();
    const worth = ([amount, currency]) => PH.prices?.toChaosEquivalent?.({ amount, currency }) ?? null;
    for (const [id, part] of Object.entries(parts)) {
      const [amount, currency, alike] = part;
      const value = alike ? worth(part) : null;
      const key = value == null ? id : `slot ${alike}`;
      const had = counted.get(key);
      if (!had || value < worth(had)) counted.set(key, [amount, currency]);
    }
    return counted;
  }

  /* A total's history once it is made of `items`, [ { id, price, first, since, alike } ].
     Only a price that moved earns a slot. What was added or taken out since is
     put in or taken out of the earlier totals too, at the first price known for
     it, so each says what the same things cost then. `first` marks a price
     with none before it, and `since` is when a search was pointed elsewhere: an
     earlier price under that id was for something else. Entries from before
     parts were kept can't say why they differ, so they go. */
  function nextTotals(history, items, entry) {
    const parts = partsFrom(items);
    const comparable = (old, { id, first, since }) => !first && !(since && old.capturedAt < since) && old.parts[id];
    const totals = [{ ...entry, parts }];
    for (const old of history.filter((e) => e.parts).reverse()) {
      const later = totals[0].parts;
      const then = Object.fromEntries(items.map((item) => [item.id, partOf(comparable(old, item) || later[item.id], item.alike)]));
      const [was, now] = [countedParts(then), countedParts(later)];
      const moved = [...now].some(([key, [amount, currency]]) => was.get(key)?.[0] !== amount || was.get(key)?.[1] !== currency);
      if (moved) totals.unshift({ ...old, parts: then });
    }
    return totals.slice(-PRICE_HISTORY_MAX);
  }

  /* Whether two histories are of the same prices, whenever they were read. The
     order of the parts says nothing: storage hands keys back in its own. */
  const sameTotals = (a, b) => {
    const prices = (history) => JSON.stringify(history.map((e) => e.parts && Object.entries(e.parts).sort(([x], [y]) => (x < y ? -1 : 1))));
    return prices(a) === prices(b);
  };

  /* Appends one price observation onto a trade's rolling history — used when
     auto-detecting a visit to a bookmarked search (main.js's poll loop calls
     into PH.bookmarks, which calls this). Register/repoint don't use this:
     they each start a *fresh* history via a plain saveTrade, since a
     repointed trade's old prices belonged to a different search entirely. */
  async function pushTradePrice(folderId, tradeId, entry) {
    return withLock(async () => {
      const { trades } = await readAll();
      const list = trades[folderId] ?? [];
      const i = list.findIndex((t) => t.id === tradeId);
      if (i === -1) return;

      const trade = list[i];
      const history = trade.priceHistory ?? (trade.priceAtSave ? [trade.priceAtSave] : []);
      list[i] = { ...trade, priceHistory: nextPriceHistory(history, entry) };
      trades[folderId] = list;
      await PH.browserAPI.storage.local.set({ trades });
    });
  }

  /* Brings a folder's Total Cost history up to what it is made of now — called
     only when the folder is opened and its total recomputed
     (PH.bookmarks.renderTrades), not on a timer. */
  async function pushFolderTotalCost(folderId, items, entry) {
    return withLock(async () => {
      const { folders } = await readAll();
      const i = folders.findIndex((f) => f.id === folderId);
      if (i === -1) return;

      const history = folders[i].totalCostHistory ?? [];
      folders[i] = { ...folders[i], totalCostHistory: nextTotals(history, items, entry) };
      await PH.browserAPI.storage.local.set({ folders });
    });
  }

  /* Resets the folder's own Total Cost trend history back to a fresh
     baseline: currentTotal (the caller's own live recomputation, from that
     folder's actual current trades — see totalCostFor/tradesByFolder in
     bookmarks.js) becomes the single entry kept, so there's nothing left to
     compare against — no trend arrow, no multi-point popup — until a
     genuinely new total differs from it on a later render. null (nothing
     priced right now) clears the history to empty instead, rather than
     keeping a number with nothing behind it.

     Deliberately NOT the previously-stored "latest" entry (an earlier
     version just kept whatever was already there) — that value can already
     be stale relative to the live trades: renderTrades' own debounced
     Total Cost push (TOTAL_COST_PUSH_DEBOUNCE_MS, up to 4s out) can still
     be in flight when this runs, and if it landed after a reset that kept
     the old stale entry, it would append a second, *different* entry right
     back, and the trend just cleared would reappear moments later.
     The entry kept here has the parts it is made of, `items`, so a push of the
     same prices takes its place and a later price change is measured from it.

     The trades underneath, and their own price histories, are untouched. */
  async function clearFolderTotalCost(folderId, currentTotal, items) {
    return withLock(async () => {
      const { folders } = await readAll();
      const i = folders.findIndex((f) => f.id === folderId);
      if (i === -1) return;

      const kept = currentTotal != null
        ? [{ amount: currentTotal, currency: "chaos", parts: partsFrom(items), capturedAt: new Date().toISOString() }]
        : [];
      folders[i] = { ...folders[i], totalCostHistory: kept };
      await PH.browserAPI.storage.local.set({ folders });
    });
  }

  /* Wipes every trade's price history in the folder (and the legacy
     singular priceAtSave some older trades still carry), plus the folder's
     own Total Cost history — a full wipe here, not clearFolderTotalCost's
     keep-the-latest-entry behavior, since once every trade's price is gone
     there's no real data left to justify showing ANY total, current or
     otherwise. The trades themselves, and everything else about them, are
     untouched. */
  async function clearFolderPriceHistory(folderId) {
    return withLock(async () => {
      const { trades, folders } = await readAll();
      /* The sub-folders' searches count into the total, so go with it. */
      for (const id of [folderId, ...folders.filter((f) => f.parentId === folderId).map((f) => f.id)]) {
        if (!trades[id]) continue;
        trades[id] = trades[id].map((t) => {
          const next = { ...t, priceHistory: [] };
          delete next.priceAtSave;
          return next;
        });
      }

      const i = folders.findIndex((f) => f.id === folderId);
      if (i !== -1) folders[i] = { ...folders[i], totalCostHistory: [] };

      await PH.browserAPI.storage.local.set({ trades, folders });
    });
  }

  async function reorderTrades(folderId, idsInNewOrder) {
    return withLock(async () => {
      const { trades } = await readAll();
      const list = trades[folderId] ?? [];
      const byId = new Map(list.map((t) => [t.id, t]));
      const reordered = idsInNewOrder.map((id) => byId.get(id)).filter(Boolean);
      if (reordered.length !== list.length) return;
      trades[folderId] = reordered;
      await PH.browserAPI.storage.local.set({ trades });
    });
  }

  /* Puts a folder's own searches for one slot into its sub-folder for that slot,
     made once there are two of them. With `only`, a sub-folder already there
     takes that search alone: the others were left outside it by hand. Returns
     the sub-folder, or null if nothing moved. */
  async function gatherSlot(folderId, { same, title, only = null }) {
    return withLock(async () => {
      const { folders, trades } = await readAll();
      const direct = trades[folderId] ?? [];
      const alike = direct.filter((t) => t.piece && same(t.piece, t));
      let into = folders.find((f) => f.parentId === folderId && f.piece && same(f.piece));
      const moving = into && only ? alike.filter((t) => t.id === only) : alike;
      if (!moving.length || (!into && moving.length < 2)) return null;
      if (!into) {
        const { slot, set, name, art } = moving[0].piece;
        into = { id: newId(), title: title(moving, folders.filter((f) => f.parentId === folderId)), version: "2", parentId: folderId,
          piece: { slot, set: set ?? null, name, art: art ?? null }, archivedAt: null };
        folders.push(into);
      }
      trades[folderId] = direct.filter((t) => !moving.includes(t));
      trades[into.id] = [...(trades[into.id] ?? []), ...moving];
      await PH.browserAPI.storage.local.set({ folders, trades });
      return into;
    });
  }

  /* Moves one trade, whole (price history included), from one folder to
     another. `idsInTargetOrder` is the target folder's full order with the
     moved trade in place; when it's missing or doesn't match what's stored,
     the trade goes on the end instead. Returns true if anything was saved. */
  async function moveTrade(fromFolderId, toFolderId, tradeId, idsInTargetOrder) {
    if (fromFolderId === toFolderId) return false;
    return withLock(async () => {
      const { folders, trades } = await readAll();
      if (!folders.some((f) => f.id === toFolderId)) return false;
      const source = trades[fromFolderId] ?? [];
      const trade = source.find((t) => t.id === tradeId);
      if (!trade) return false;

      const target = [...(trades[toFolderId] ?? []), trade];
      const byId = new Map(target.map((t) => [t.id, t]));
      const ordered = (idsInTargetOrder ?? []).map((id) => byId.get(id)).filter(Boolean);

      trades[fromFolderId] = source.filter((t) => t.id !== tradeId);
      trades[toFolderId] = ordered.length === target.length && new Set(ordered).size === target.length
        ? ordered
        : target;
      await PH.browserAPI.storage.local.set({ trades });
      return true;
    });
  }

  /* ---------------------------------------------------------------- leagues */

  /* Called whenever the URL changes, purely to remember "the last league you
     were browsing, per game" — the fallback resolveLeague() in location.js
     uses when a bookmark/live search has no page to inherit a league from. */
  async function noteLeague(loc) {
    if (!loc?.version || !loc?.league) return;
    return withLock(async () => {
      const { leagues } = await readAll();
      if (leagues[loc.version] === loc.league) return;
      leagues[loc.version] = loc.league;
      await PH.browserAPI.storage.local.set({ leagues });
    });
  }

  /* ---------------------------------------------------------- saved listings

     A manually-saved snapshot of one specific trade offer — what it was, what
     it cost, who was selling it, when. This is deliberately NOT live data: the
     listing may already be sold by the time you look at it again. It keeps
     its league for the same reason a history entry used to — it's a record of
     a specific past moment, not a reusable search like a bookmark. */

  async function getSavedListings() {
    return (await readAll()).savedListings;
  }

  /* The "is this already saved?" check and the write happen under the same
     lock — so two saves fired close together (two tabs on the same search,
     or a click landing twice before the button disables) can't both pass
     the check against the same stale read and both write a duplicate.
     `isDuplicate` is the caller's own matching logic (PH.saved.matchingListing
     scoped to one candidate); it runs against a fresh read taken right
     before the write, not whatever the caller read earlier. Returns the
     saved listing, or null if a duplicate was found and nothing was
     written. */
  async function saveSavedListingUnlessDuplicate(listing, isDuplicate) {
    return withLock(async () => {
      const { savedListings } = await readAll();
      if (savedListings.some(isDuplicate)) return null;

      listing.id = newId();
      listing.savedAt = listing.savedAt ?? new Date().toISOString();
      savedListings.unshift(listing);
      await PH.browserAPI.storage.local.set({ savedListings });
      return listing;
    });
  }

  async function deleteSavedListing(id) {
    await deleteSavedListings([id]);
  }

  /* Puts the listings in `ids` in that order, in the places they already take
     among all the saved ones. */
  async function orderSavedListings(ids) {
    return withLock(async () => {
      const { savedListings } = await readAll();
      const byId = new Map(savedListings.map((l) => [l.id, l]));
      const moving = ids.map((id) => byId.get(id)).filter(Boolean);
      const taken = new Set(moving);
      let next = 0;
      await PH.browserAPI.storage.local.set({
        savedListings: savedListings.map((l) => (taken.has(l) ? moving[next++] : l)),
      });
    });
  }

  /* Used by "Delete all" and "Delete selected" — one storage write for
     however many listings, rather than one per listing. Also dismantles
     any manual group left with fewer than 2 members once these are gone
     — a group of exactly one is never really a group (buildGroups in
     saved.js already refuses to render one as one), so a delete that
     drops one to 1 clears that survivor's own groupId too, not just a
     group left at 0. */
  async function deleteSavedListings(ids, { folder = null } = {}) {
    return withLock(async () => {
      const idSet = new Set(ids);
      const { savedListings, savedGroups } = await readAll();
      const remaining = savedListings.filter((l) => !idSet.has(l.id));
      await toTrash(trashEntries(savedListings, savedGroups ?? [], idSet, folder));

      const countByGroup = new Map();
      for (const l of remaining) {
        if (l.groupId) countByGroup.set(l.groupId, (countByGroup.get(l.groupId) ?? 0) + 1);
      }
      const kept = new Set((savedGroups ?? []).filter((g) => g.kept).map((g) => g.id));
      for (const l of remaining) {
        if (l.groupId && !kept.has(l.groupId) && countByGroup.get(l.groupId) < 2) l.groupId = null;
      }

      const stillUsed = new Set(remaining.map((l) => l.groupId).filter(Boolean));
      await PH.browserAPI.storage.local.set({
        savedListings: remaining,
        /* A folder made by hand goes only when it is the one deleted. */
        savedGroups: (savedGroups ?? []).filter((g) => (g.kept && g.id !== folder) || stillUsed.has(g.id)),
      });
    });
  }

  /* ------------------------------------------------------------------ trash */

  /* The bin holds the last ten, and anything newer than this besides, so a
     large clear-out can all still be put back. */
  const TRASH_MAX = 10;
  const TRASH_RECENT_MS = 30 * 60 * 1000;

  async function getTrash() {
    return (await PH.browserAPI.storage.local.get("trash")).trash ?? [];
  }

  /* Newest first; call inside a lock. */
  async function toTrash(entries) {
    if (!entries.length) return;
    const deletedAt = new Date().toISOString();
    const added = entries.map((entry) => ({ id: newId(), deletedAt, ...entry }));
    const kept = [...added, ...(await getTrash())]
      .filter((entry, i) => i < TRASH_MAX || Date.now() - Date.parse(entry.deletedAt) < TRASH_RECENT_MS);
    /* While what is going is still on screen, so it can be seen to go. */
    PH.trash?.swallow?.(added);
    await PH.browserAPI.storage.local.set({ trash: kept });
  }

  /* A new folder given up before it was named: nothing to keep in the bin. */
  async function discardEmptyGroup(id) {
    return withLock(async () => {
      const { savedListings, savedGroups } = await readAll();
      if (savedListings.some((l) => l.groupId === id)) return;
      await PH.browserAPI.storage.local.set({ savedGroups: (savedGroups ?? []).filter((g) => g.id !== id) });
    });
  }

  /* An empty folder of Saved goes to the bin like any other. */
  async function deleteEmptyGroup(id) {
    return withLock(async () => {
      const { savedListings, savedGroups } = await readAll();
      const group = (savedGroups ?? []).find((g) => g.id === id);
      if (!group || savedListings.some((l) => l.groupId === id)) return;
      await toTrash([{ kind: "group", title: group.title, group, items: [] }]);
      await PH.browserAPI.storage.local.set({ savedGroups: savedGroups.filter((g) => g.id !== id) });
    });
  }

  /* A group deleted whole is one entry holding its items. */
  function trashEntries(listings, groups, ids, folder = null) {
    const entries = [];
    const grouped = new Set();
    for (const group of groups) {
      const members = listings.map((item, index) => ({ item, index })).filter((m) => m.item.groupId === group.id);
      /* A folder made by hand stays when only its items go. */
      if (group.kept && group.id !== folder) continue;
      if (members.length < (group.kept ? 1 : 2) || !members.every((m) => ids.has(m.item.id))) continue;
      entries.push({ kind: "group", title: group.title, group, items: members });
      for (const m of members) grouped.add(m.item.id);
    }
    listings.forEach((item, index) => {
      if (!ids.has(item.id) || grouped.has(item.id)) return;
      /* A group of two ends when one goes, so what it was is kept to remake it. */
      const group = groups.find((g) => g.id === item.groupId && !g.kept);
      const others = group ? listings.filter((l) => l.groupId === group.id && !ids.has(l.id)).map((l) => l.id) : [];
      entries.push({ kind: "saved", title: item.title, item, index, ...(others.length === 1 ? { group, others } : {}) });
    });
    return entries;
  }

  /* Clears links held by what is out of sight: the bin and archived folders. */
  /* With the build's `id`, a bookmark kept for one of its worn items goes on
     naming the item but marks it only once it is linked to the build again. */
  async function unlinkHeld(matches, id) {
    return withLock(async () => {
      let changed = false;
      const release = (value) => {
        if (!id || value?.piece?.key !== id) return;
        value.piece = { ...value.piece, key: `removed:${id}` };
        changed = true;
      };
      const clear = (value) => {
        if (!value || typeof value !== "object") return;
        release(value);
        if (value.solvedBuild && matches(value.solvedBuild)) {
          value.solvedBuild = null;
          changed = true;
        }
        Object.values(value).forEach(clear);
      };
      const trash = await getTrash();
      clear(trash);
      const { folders, trades } = await readAll();
      Object.values(trades).flat().forEach(release);
      for (const folder of folders.filter((f) => f.archivedAt)) {
        clear(folder);
        clear(trades[folder.id] ?? []);
      }
      if (changed) await PH.browserAPI.storage.local.set({ trash, folders, trades });
    });
  }

  /* Puts an entry back where it was. Returns its title, or null if it is gone. */
  async function restoreTrash(entryId) {
    return withLock(async () => {
      const trash = await getTrash();
      const entry = trash.find((e) => e.id === entryId);
      if (!entry) return null;
      const { folders, trades, savedListings, savedGroups } = await readAll();
      const groups = [...(savedGroups ?? [])];
      const addFolder = () => {
        if (!folders.some((f) => f.id === entry.folder.id)) folders.splice(entry.index, 0, entry.folder);
      };
      const addListing = (item, index) => {
        if (savedListings.some((l) => l.id === item.id)) return;
        if (item.groupId && !groups.some((g) => g.id === item.groupId)) item.groupId = null;
        savedListings.splice(index, 0, item);
      };

      /* What was put back into a folder on its own stays when the folder follows. */
      const rejoin = (id, items) => {
        const theirs = new Set(items.map((t) => t.id));
        trades[id] = [...items, ...(trades[id] ?? []).filter((t) => !theirs.has(t.id))];
      };

      if (entry.kind === "folder") {
        addFolder();
        rejoin(entry.folder.id, entry.items);
        for (const sub of entry.subs ?? []) {
          if (!folders.some((f) => f.id === sub.folder.id)) folders.push(sub.folder);
          rejoin(sub.folder.id, sub.items);
        }
      } else if (entry.kind === "trade") {
        if (!folders.some((f) => f.id === entry.folder.id)) folders.push(entry.folder);
        const list = trades[entry.folder.id] ?? [];
        if (!list.some((t) => t.id === entry.item.id)) list.splice(entry.index, 0, entry.item);
        trades[entry.folder.id] = list;
      } else if (entry.kind === "group") {
        if (!groups.some((g) => g.id === entry.group.id)) groups.push(entry.group);
        for (const { item, index } of entry.items) addListing(item, index);
      } else {
        /* 8: the pair it belonged to, if the other is still on its own. */
        const other = entry.group && savedListings.find((l) => l.id === entry.others[0] && !l.groupId);
        if (other && !groups.some((g) => g.id === entry.group.id)) {
          groups.push(entry.group);
          other.groupId = entry.group.id;
        }
        addListing(entry.item, entry.index);
      }

      await PH.browserAPI.storage.local.set({
        folders, trades, savedListings, savedGroups: groups,
        trash: trash.filter((e) => e.id !== entryId),
      });
      return entry.title;
    });
  }

  /* ---------------------------------------------------------- saved groups */

  async function getSavedGroups() {
    return (await readAll()).savedGroups ?? [];
  }

  /* The order Saved folders were dragged into, as their ids. Those on screen
     lead; the other game's keep theirs behind them. */
  async function getSavedOrder() {
    return (await readAll()).savedFolderOrder ?? [];
  }
  async function orderSavedFolders(ids) {
    return withLock(async () => {
      const { savedFolderOrder = [] } = await readAll();
      await PH.browserAPI.storage.local.set({
        savedFolderOrder: [...ids, ...savedFolderOrder.filter((id) => !ids.includes(id))] });
    });
  }
  /* A folder that formed by itself keeps its place when it becomes a real one. */
  async function renameInSavedOrder(from, to) {
    return withLock(async () => {
      const { savedFolderOrder = [] } = await readAll();
      await PH.browserAPI.storage.local.set({
        savedFolderOrder: savedFolderOrder.map((id) => (id === from ? to : id)) });
    });
  }

  /* Creates a new manual group and returns it — used both when dragging
     one listing onto another (a fresh group) and when renaming what was
     an automatic group (promoting it into a real, named one). */
  /* A `kept` group is a folder made by hand: it stays with one item or none. */
  async function createSavedGroup(title, kept = false) {
    return withLock(async () => {
      const { savedGroups } = await readAll();
      const group = { id: newId(), title, ...(kept && { kept }) };
      const list = [...(savedGroups ?? []), group];
      await PH.browserAPI.storage.local.set({ savedGroups: list });
      return group;
    });
  }

  /* A Saved folder's name, color, icon, fill or font. */
  async function styleSavedGroup({ id, ...changes }) {
    return withLock(async () => {
      const { savedGroups } = await readAll();
      const group = (savedGroups ?? []).find((g) => g.id === id);
      if (!group) return null;
      Object.assign(group, changes);
      await PH.browserAPI.storage.local.set({ savedGroups });
      return group;
    });
  }

  async function renameSavedGroup(id, title) {
    return withLock(async () => {
      const { savedGroups } = await readAll();
      const group = (savedGroups ?? []).find((g) => g.id === id);
      if (!group) return;

      group.title = title;
      await PH.browserAPI.storage.local.set({ savedGroups });
    });
  }

  /* Sets or clears (groupId: null) which manual group a listing belongs
     to — moving one listing between groups, not the whole-group dissolve
     ungroupListings below does. If the listing was already in a
     different group, and leaving it drops that old group to fewer than 2
     members, the old group dismantles too (its survivor's own groupId
     cleared, the now-unused savedGroups entry removed) — a group of one
     is never really a group. */
  async function setListingGroup(id, groupId) {
    return withLock(async () => {
      const { savedListings, savedGroups } = await readAll();
      const listing = savedListings.find((l) => l.id === id);
      if (!listing) return;

      const previousGroupId = listing.groupId ?? null;
      listing.groupId = groupId ?? null;

      let groups = savedGroups ?? [];
      if (previousGroupId && previousGroupId !== listing.groupId) {
        const remainingInOld = savedListings.filter((l) => l.groupId === previousGroupId).length;
        if (remainingInOld < 2 && !groups.find((g) => g.id === previousGroupId)?.kept) {
          for (const l of savedListings) if (l.groupId === previousGroupId) l.groupId = null;
          groups = groups.filter((g) => g.id !== previousGroupId);
        }
      }

      await PH.browserAPI.storage.local.set({ savedListings, savedGroups: groups });
    });
  }

  /* Ungroups every listing currently in `groupId` (back to no group). A
     folder made by hand stays, empty; any other goes with its last item. */
  async function ungroupListings(groupId) {
    return withLock(async () => {
      const { savedListings, savedGroups } = await readAll();
      for (const l of savedListings) {
        if (l.groupId === groupId) l.groupId = null;
      }
      await PH.browserAPI.storage.local.set({
        savedListings,
        savedGroups: (savedGroups ?? []).filter((g) => g.kept || g.id !== groupId),
      });
    });
  }

  /* Appends one price observation onto a saved listing's rolling history —
     used when a saved listing shows up again at another price. Shares
     nextPriceHistory's cap/dedup with bookmark trades and folder totals, so
     a same-price recheck just refreshes the latest entry's timestamp
     rather than taking a slot. */
  async function pushSavedListingPrice(id, entry) {
    return withLock(async () => {
      const { savedListings } = await readAll();
      const listing = savedListings.find((l) => l.id === id);
      if (!listing) return;

      listing.priceHistory = nextPriceHistory(listing.priceHistory ?? [], entry);
      await PH.browserAPI.storage.local.set({ savedListings });
    });
  }

  /* Merges `fields` onto a saved listing in place. PH.saved uses it to add
     item text a save lacks and to trim a price history. New prices go through
     pushSavedListingPrice, which applies the history's cap and dedup. */
  async function updateSavedListingSnapshot(id, fields) {
    return withLock(async () => {
      const { savedListings } = await readAll();
      const listing = savedListings.find((l) => l.id === id);
      if (!listing) return;

      Object.assign(listing, fields);
      await PH.browserAPI.storage.local.set({ savedListings });
    });
  }

  /* ------------------------------------------------------------ rate limits */

  async function getTradeSearchCooldown() {
    return (await readAll()).tradeSearchCooldown;
  }

  async function getTradeFetchCooldown() {
    return (await readAll()).tradeFetchCooldown;
  }

  async function getTradeRateState() {
    return (await readAll()).tradeRateState;
  }

  /* --------------------------------------------------------------- settings */

  async function getSettings() {
    return (await readAll()).settings;
  }

  async function getLastSeenLeagues() {
    return (await readAll()).leagues;
  }

  /* Let any part of the UI react to a change made somewhere else — the
     popup toggling a setting, or a second trade tab adding a bookmark. */
  function onChange(callback) {
    PH.browserAPI.storage.onChanged.addListener((changes, area) => {
      if (area === "local") callback(changes);
    });
  }

  return {
    newId, readAll, migrateLegacyBookmarks,
    getFolders, saveFolder, setFolderLooks, setGroupLooks, deleteFolder, toggleFolderArchive, reorderFolders, pushFolderTotalCost, nextTotals, sameTotals, countedParts, gatherSlot,
    clearFolderTotalCost, clearFolderPriceHistory,
    getTrades, saveTrade, replaceTrades, deleteTrade, reorderTrades, moveTrade, pushTradePrice,
    getSavedListings, saveSavedListingUnlessDuplicate, deleteSavedListing, deleteSavedListings, deleteEmptyGroup, discardEmptyGroup, styleSavedGroup, orderSavedListings, pushSavedListingPrice,
    updateSavedListingSnapshot,
    getTrash, restoreTrash, unlinkHeld,
    getSavedGroups, getSavedOrder, orderSavedFolders, renameInSavedOrder, createSavedGroup, renameSavedGroup, setListingGroup, ungroupListings,
    getTradeSearchCooldown, getTradeFetchCooldown,
    getTradeRateState,
    noteLeague, getSettings, getLastSeenLeagues, onChange,
  };
})();
