/* =========================================================================
   prices.js — chaos ↔ divine conversion on result rows.
   =========================================================================
   The one feature that needs the network. The content script can't fetch
   poe.ninja (it inherits pathofexile.com's same-origin rules), so it asks the
   background service worker, which can.

   Verified against the live site (2026-08), from a real row's outerHTML:

     <span data-field="price" class="...">
       <span class="price-label buyout-price">Asking Price:</span>&nbsp;<br>
       <span>7</span><span>×</span>
       <span class="currency-text currency-image">
         <img src=".../CurrencyRerollRare.png" alt="chaos" title="chaos">
         <span>Chaos Orb</span>
       </span>
     </span>

   The amount ("7") is a bare, classless <span> — there's no selector for it
   specifically, so it's read as the first digit run in the whole price
   element's text (the label text never contains digits). `.currency-text`
   is NOT the amount; it wraps the icon *and the currency's own name*
   ("Chaos Orb") — an earlier version of this file assumed it held the
   amount, which silently broke both this feature and the price-snapshot
   used by Bookmarks. The currency itself comes from the icon's filename.
   ========================================================================= */

window.PH = window.PH || {};

PH.prices = (() => {
  const LOG = (...a) => console.log("[PoE Helper]", ...a);

  const ROW = ".resultset > div.row[data-id]";
  const MARK = "ph-priced";

  let rate = null;         // { divineInChaos, chaosValueByName, league, fetchedAt }
  let priceIndex = null;  // { items: [{name, baseType, chaosValue, divineValue, listingCount, gemLevel?, gemQuality?, corrupted?}], league, game }
  let enabled = true;
  let sortEnabled = true;

  async function init() {
    const settings = await PH.store.getSettings();
    enabled = settings.showPriceConversion !== false;
    sortEnabled = settings.sortByTruePrice !== false;
    /* Loaded unconditionally, not just when enabled/sortEnabled — cheapestOnPage/
       cheapestRowOnPage (bookmarks/saved-listing price-history capture) need
       `rate` for chaosEquivalentOf regardless of whether the cosmetic "≈ Div"
       badges or true-price sorting are turned on. Gating this on those two
       display toggles meant turning both off silently stopped every bookmarked
       search's price history from ever advancing again, with nothing telling
       the user why. */
    await loadRate();
  }

  let askedAt = 0;
  async function loadRate() {
    askedAt = Date.now();
    const game = PH.location.current().version === "2" ? "poe2" : "poe1";
    try {
      const response = await PH.browserAPI.runtime.sendMessage({ type: "GET_CURRENCY_RATE", game });
      if (!response?.ok) {
        LOG("no exchange rate:", response?.error);
        return;
      }
      rate = response.data;
      askAgain();
      LOG(`1 divine = ${rate.divineInChaos.toFixed(1)} chaos (${rate.league}, poe.ninja)`);
    } catch (err) {
      LOG("rate request failed:", err);
    }
  }

  function setEnabled(next) {
    enabled = next;
    if (enabled && !rate) loadRate();
    if (!enabled) {
      for (const note of document.querySelectorAll(".ph-converted")) note.remove();
      askAgain();
    }
  }

  /* Rows showing no conversion are looked at again: one had no rate, or its
     badge was taken off. */
  function askAgain() {
    for (const row of document.querySelectorAll(`[${MARK}]`)) {
      if (!row.querySelector(".ph-converted")) row.removeAttribute(MARK);
    }
  }

  /* Toggling this off only stops *future* re-sorts — rows already moved by
     an earlier sortResultsByPrice() call stay where they were put (same as
     setEnabled leaves already-computed history alone); reloading the page
     is what gets GGG's own order back, same as it would for any other
     setting here. */
  function setSortEnabled(next) {
    sortEnabled = next;
    if (sortEnabled && !rate) loadRate();
  }

  /* The trade site is a pushState SPA — a tab can sit on the same page for
     hours without this content script ever reloading, so the rate fetched
     once at init() would otherwise just go stale forever. Called from
     main.js's existing poll loop (cheap: just a timestamp check unless
     actually due), on the same cadence the background service worker
     itself uses to decide whether its own cached rate needs refetching. */
  const RATE_REFRESH_MS = 15 * 60 * 1000;
  /* The least time between two requests, answered or not. */
  const RATE_RETRY_MS = 60 * 1000;
  function refreshRateIfStale() {
    /* No enabled/sortEnabled gate here, same reasoning as init() above —
       price-history capture depends on `rate` staying fresh even with both
       display toggles off. */
    if (rate && Date.now() - rate.fetchedAt < RATE_REFRESH_MS) return;
    if (Date.now() - askedAt < RATE_RETRY_MS) return;
    loadRate();
  }

  /* Work out which currency a price is in. The visible text is just a number,
     so the currency comes from the icon's filename. Falls back to reading any
     text label, for layouts where the icon is missing.

     Only ever returns the two exact strings "chaos"/"divine" for those two
     — every other currency (Orb of Fusing, Exalted Orb, ...) comes back as
     its own real display name instead of being forced into one of those
     two or dropped. poe.ninja now feeds this extension a rate for every
     currency it tracks (see chaosValueByName, built in service-worker.js's
     fetchCurrencyRates), keyed by that same real display name, so
     chaosEquivalentOf below resolves almost any currency's real value —
     toChaosEquivalent below floors to a flat ~1c only a currency name that
     isn't in that table at all (poe.ninja doesn't track it). */
  function readCurrency(priceEl) {
    const img = priceEl.querySelector('.currency-image img, img');
    const src = img?.getAttribute("src") ?? "";

    /* GGG's own asset names. CurrencyRerollRare is the chaos orb;
       CurrencyModValues is the divine orb. */
    if (/CurrencyRerollRare/i.test(src)) return "chaos";
    if (/CurrencyModValues/i.test(src)) return "divine";

    const alt = (img?.getAttribute("alt") ?? "").toLowerCase();
    if (alt.includes("chaos")) return "chaos";
    if (alt.includes("divine")) return "divine";

    /* Excludes our own injected .ph-converted badge before reading any
       more text — annotate() appends it INSIDE this same priceEl, and on
       any re-read after that (every later cheapestOnPage/cheapestRowOnPage
       call, not just annotate()'s own one-time pass over a row) its own
       "≈ ... Div"/"≈ < 0.1 Div"/"≈ ...c" text would otherwise get picked
       up by the checks below as if it were the row's real currency
       indicator. Caught live: once annotate() had run, every row on the
       page — regardless of what it was actually priced in — read back as
       "divine", because the broad text scan two lines down matched our
       own badge's "div" rather than anything GGG rendered. */
    const withoutOwnBadge = priceEl.cloneNode(true);
    withoutOwnBadge.querySelector(".ph-converted")?.remove();

    const text = withoutOwnBadge.textContent.toLowerCase();
    if (/\bdiv(ine)?\b/.test(text)) return "divine";
    if (/\bchaos\b/.test(text)) return "chaos";

    /* Any other currency — its display name sits in its own <span> right
       after the icon, inside .currency-text (verified 2026-08 against a
       real chaos-priced row's outerHTML: <span class="currency-text
       currency-image"><img ...><span>Chaos Orb</span></span> — the same
       wrapper this reuses for e.g. "Orb of Fusing", not independently
       outerHTML-verified for a non-chaos/divine currency specifically,
       since the structure is identical either way). */
    const name = withoutOwnBadge.querySelector(".currency-text span:last-child")?.textContent.trim();
    return name || null;
  }

  /* The icon's own <img src>, straight from GGG's CDN — reused as-is rather
     than us bundling copies, so Saved listings (which have no live row to
     re-read later) can still show the right currency icon. */
  function readCurrencyIcon(priceEl) {
    const img = priceEl.querySelector('.currency-image img, img');
    return img?.getAttribute("src") ?? null;
  }

  function readAmount(priceEl) {
    /* No selector for the amount specifically — it's a bare <span> with no
       class. The label text ("Asking Price:") never contains digits, so the
       first digit run in the whole element's text is reliably the amount. */
    const raw = priceEl.textContent.replace(/,/g, "");
    const match = raw.match(/[\d.]+/);
    if (!match) return null;
    const value = parseFloat(match[0]);
    return Number.isFinite(value) ? value : null;
  }

  /* { amount, currency, icon } for one row, or null — the one place that
     knows where a row's price element lives, so annotate/cheapestOnPage/the
     saved-listing capture button all read it the same way. `icon` is best-
     effort (the currency image's own src) and can be null even when amount
     and currency aren't. */
  function readRowPrice(row) {
    const priceEl = row.querySelector('[data-field="price"]') ?? row.querySelector(".details .price");
    if (!priceEl) return null;
    const amount = readAmount(priceEl);
    const currency = readCurrency(priceEl);
    const icon = readCurrencyIcon(priceEl);
    return amount != null && currency ? { amount, currency, icon } : null;
  }

  /* Chaos Orb is the divine<->"small unit" display pairing for both games —
     `version` is kept as a parameter (the page/folder's own "1"/"2") since
     every call site already threads it through, but it's currently unused
     here; PoE2 briefly showed Exalted Orb in this role instead, on the
     premise that Exalted was PoE2's actual common bulk currency, but that
     read as far less intuitive in practice (e.g. "≈ 67671 ex" for a
     274-divine price) than just matching PoE1's chaos pairing. */
  function smallUnitAmount(chaosEquivalent, _version) {
    return chaosEquivalent < 1 ? "< 1c" : `${Math.round(chaosEquivalent)}c`;
  }

  /* A divine amount, shown at whatever precision it actually needs — 1
     decimal by default, 2 only when the value genuinely has one (never 0,
     never a bare integer with no decimal at all, so this still lines up
     with the existing "16.0 Div" look everywhere it doesn't need the extra
     digit). With one decimal, Total Cost history
     rows would show the same "16.0 Div" for two entries that differ
     by ~12 chaos (well under a tenth of a divine at typical
     exchange rates), hiding a price change from a table
     whose whole purpose is showing exactly that. */
  function formatDivine(divineValue) {
    const oneDecimal = Math.round(divineValue * 10) / 10;
    const twoDecimal = Math.round(divineValue * 100) / 100;
    const text = Math.abs(twoDecimal - oneDecimal) < 0.005 ? oneDecimal.toFixed(1) : twoDecimal.toFixed(2);
    return `${text} Div`;
  }

  const EXALT = "Exalted Orb";

  function annotate() {
    if (!enabled || !rate) return;
    const version = PH.location.current().version;
    /* Chaos Orb is the "small unit" role for both games — a row already
       priced in it converts up to divine (or gets skipped as too small to
       bother); a row priced in anything else goes through the generic
       branch below and gets whichever of divine/small-unit its own value
       calls for. */
    const smallCurrency = "chaos";

    for (const row of PH.ui.tradeRoot().querySelectorAll(`${ROW}:not([${MARK}])`)) {
      row.setAttribute(MARK, "");

      /* Exchange rows price currency-to-currency, not item-to-currency, and
         don't use this same price markup — see cheapestOnPage's own
         :not(.exchange) exclusion for the same reason. */
      if (row.classList.contains("exchange")) continue;

      const priced = readRowPrice(row);
      if (!priced) continue;
      const { amount, currency } = priced;

      const priceEl =
        row.querySelector('[data-field="price"]') ?? row.querySelector(".details .price");

      /* chaos/divine convert directly; anything else (readCurrency can
         return any currency's own name) goes through chaosValueByName —
         still skipped, not guessed, for the rare currency poe.ninja
         doesn't track at all. This badge is a direct "here's the value"
         claim shown right on the trade site next to the real price, so a
         currency with no real rate stays skipped here same as before. */
      let text;
      if (currency === "divine" || currency === smallCurrency || currency === EXALT) {
        /* Chaos, divine and exalted each show the other two. The exalted
           figure is dropped (not guessed) if poe.ninja has no rate for it. */
        const chaosEq = chaosEquivalentOf(amount, currency);
        const exPer = rate.chaosValueByName?.[EXALT];
        const parts = [];
        if (currency !== smallCurrency) parts.push(smallUnitAmount(chaosEq, version));
        if (currency !== "divine") {
          const inDivine = chaosEq / rate.divineInChaos;
          /* Below a tenth of a divine, a precise number (e.g. "0.00 Div")
             reads as more precision than it has — show the floor instead. */
          parts.push(inDivine < 0.1 ? "< 0.1 Div" : `${inDivine.toFixed(2)} Div`);
        }
        if (currency !== EXALT && exPer > 0) parts.push(`${Math.round(chaosEq / exPer)} Ex`);
        text = `≈ ${parts.join(" / ")}`;
      } else {
        const chaosEquivalent = chaosEquivalentOf(amount, currency);
        if (chaosEquivalent == null) continue;
        const inDivine = chaosEquivalent / rate.divineInChaos;
        /* Same divine-once-it's-worth-1+ threshold formatNinjaValue in
           bookmarks.js uses, so this badge shows the same unit poe.ninja
           itself would for a value of this size. */
        text = inDivine >= 1 ? `≈ ${inDivine.toFixed(2)} Div` : `≈ ${smallUnitAmount(chaosEquivalent, version)}`;
      }

      priceEl.append(
        PH.ui.el("span", { class: "ph-converted", text })
      );
    }
  }

  const currentRate = () => rate;

  /* chaos itself, divine converted via rate, or — for any other currency
     (readCurrency can return any currency's own display name, not just
     those two) — its own real value from rate.chaosValueByName, built in
     service-worker.js's fetchCurrencyRates from poe.ninja's full currency
     catalog (Orb of Alchemy, Gemcutter's Prism, ...), not just chaos/divine.
     PoE2 listings are commonly priced in those other currencies.
     Returns null (never guesses) for a currency name that isn't in
     poe.ninja's catalog, or when no rate has loaded yet. Unlike the math on
     saved listings and bookmarks (which floors an unresolvable currency to a
     flat ~1c for sorting and totals on a user's own curated data), this drives
     *automatic* "what's the cheapest thing on this page" picking, where a
     guessed floor could make a cheap-looking listing wrongly win over a
     genuinely cheaper, resolvable one. */
  function chaosEquivalentOf(amount, currency) {
    if (currency === "chaos") return amount;
    if (currency === "divine") return rate ? amount * rate.divineInChaos : null;
    const perUnit = rate?.chaosValueByName?.[currency];
    return perUnit != null ? amount * perUnit : null;
  }

  /* The chaos-equivalent of a stored { amount, currency }, for sorting, totals
     and trends on the user's own saved listings and bookmarks.

     A null from chaosEquivalentOf has two meanings: no rate has loaded yet
     (temporary, so null is passed on and a total stays unknown rather than
     dipping), or the currency isn't in poe.ninja's catalog (permanent, so it
     counts as a flat ~1 chaos and stays comparable). */
  function toChaosEquivalent(entry) {
    const real = chaosEquivalentOf(entry.amount, entry.currency);
    if (real != null) return real;
    return rate ? 1 : null;
  }

  /* True for a listing that can't actually be bought: the site tags it
     "Item is in demand", or marks it as no longer available. Such a row
     still shows a price, often the lowest on the page, so it must not seed a
     bookmark's price or, through it, a folder's Total Cost. Checked by class
     name and by the notice text, so either form of the marker is caught. */
  const UNBUYABLE_SELECTOR = ".gone, .unavailable, .sold, .in-demand";
  const UNBUYABLE_TEXT = /item is in demand|no longer available/i;
  function isUnbuyable(row) {
    if (row.matches(UNBUYABLE_SELECTOR) || row.querySelector(UNBUYABLE_SELECTOR)) return true;
    return UNBUYABLE_TEXT.test(row.textContent ?? "");
  }

  /* A listing whose price stands for nothing: it can't be bought, or it meets
     the search's minimums only through runes its buyer would replace. */
  const isPassedOver = (row) => PH.runeless.isShort(row) || isUnbuyable(row);

  /* The row of the cheapest listing on the page, or null if there's nothing
     comparable, or not yet. Skips those passed over (see isPassedOver), and
     bulk-exchange rows — those price currency-to-currency, not
     item-to-currency, and don't use this same price markup. */
  function cheapestRowOnPage() {
    if (PH.runeless.pending()) return null;
    let bestRow = null;
    let bestChaos = Infinity;

    for (const row of PH.ui.tradeRoot().querySelectorAll(`${ROW}:not(.exchange)`)) {
      if (isPassedOver(row)) continue;
      const priced = readRowPrice(row);
      if (!priced) continue;
      const chaosEquivalent = chaosEquivalentOf(priced.amount, priced.currency);
      if (chaosEquivalent == null) continue;

      if (chaosEquivalent < bestChaos) {
        bestChaos = chaosEquivalent;
        bestRow = row;
      }
    }

    return bestRow;
  }

  /* That row's price as { amount, currency }, with its `deal` if it is one, or
     null. A plain object, as it goes straight into browser storage. */
  function cheapestOnPage() {
    const row = cheapestRowOnPage();
    if (!row) return null;
    const { amount, currency } = readRowPrice(row);
    const deal = dealsOnPage().get(row.dataset.id);
    return { amount, currency, ...(deal && isFresh(row) ? { deal: { ...deal, at: seen.get(row).at } } : {}) };
  }

  /* ------------------------------------------------------------ hot deals --
     A listing well under the next cheapest one in the same results: what is
     saved by buying it now. Those are live and match the same filters, which an
     average from elsewhere is not and does not. */
  /* Ten divine off always counts, and on what costs less, a share of the next
     price, though never under a divine. */
  const DEAL_SAVES = 10; // divine
  const DEAL_SHARE = 0.15;
  const DEAL_LEAST = 1; // divine
  const DEAL_FEW = 3; // at one price: more of them are the going price
  const DEAL_PEERS = 5; // of the dearer ones are kept to show
  const DEAL_LASTS_MS = 10 * 60 * 1000; // a real one is soon sold

  /* The deals among `lots`, [ { id, amount, currency, chaos } ], as a Map of id
     to { saves (in divine), under (percent), heat (0 to 1), next }. Only the
     cheapest can be one, with any others at its very price: they would save the
     same, and are passed over in looking for the next. */
  function dealsAmong(lots, divineInChaos) {
    const sorted = [...lots].sort((a, b) => a.chaos - b.chaos);
    /* Converted prices that are equal can differ in their last digits. */
    const atLeast = (a, b) => a >= b * (1 - 1e-9);
    const at = sorted.findIndex((lot) => !atLeast(sorted[0].chaos, lot.chaos));
    if (at < 0 || at > DEAL_FEW) return new Map();
    const next = sorted[at].chaos;
    const saves = next - sorted[0].chaos;
    const needed = Math.max(DEAL_LEAST * divineInChaos, Math.min(next * DEAL_SHARE, DEAL_SAVES * divineInChaos));
    if (!atLeast(saves, needed)) return new Map();
    return new Map(sorted.slice(0, at).map(({ id }) => [id, {
      saves: Math.round((saves / divineInChaos) * 100) / 100,
      under: Math.round((saves / next) * 100),
      heat: Math.round(Math.max(0, Math.min(1, (saves / needed - 1) / 4)) * 100) / 100,
      next: sorted.slice(at, at + DEAL_PEERS).map(({ amount, currency }) => [amount, currency]),
    }]));
  }

  /* Only of results the site has sorted by price, cheapest first: in any other
     order the ones on the page are not the next cheapest. */
  function dealsOnPage() {
    if (!rate) return new Map();
    const lots = [];
    for (const row of PH.ui.tradeRoot().querySelectorAll(`${ROW}:not(.exchange)`)) {
      if (!row.querySelector('[data-field="price"].sorted-asc') || isPassedOver(row)) continue;
      const priced = readRowPrice(row);
      const chaos = priced && chaosEquivalentOf(priced.amount, priced.currency);
      if (chaos == null) continue;
      lots.push({ id: row.dataset.id, amount: priced.amount, currency: priced.currency, chaos });
    }
    return dealsAmong(lots, rate.divineInChaos);
  }

  /* Sets a glow and a tag on each deal, and takes them off again once it is
     old. Rows are drawn anew by each search, so a row's age is its search's.
     Returns the deals. */
  const seen = new WeakMap(); // row -> { id, at }
  /* Whether a deal's row was first seen lately enough to still say so. */
  function isFresh(row) {
    if (seen.get(row)?.id !== row.dataset.id) seen.set(row, { id: row.dataset.id, at: Date.now() });
    return Date.now() - seen.get(row).at < DEAL_LASTS_MS;
  }
  function markDeals() {
    if (PH.runeless.pending()) return new Map(); // what is lit stays so until then
    const deals = dealsOnPage();
    for (const row of PH.ui.tradeRoot().querySelectorAll(ROW)) {
      const deal = deals.get(row.dataset.id);
      const fresh = isFresh(row); // of every row, as one may turn out a deal later
      if (deal) deal.at = seen.get(row).at;
      const lit = Boolean(deal) && fresh;
      const tag = row.querySelector(".ph-deal-tag");
      if (row.classList.contains("ph-deal") !== lit) row.classList.toggle("ph-deal", lit);
      if (!lit) { tag?.remove(); continue; }
      const text = dealText(deal);
      if (tag?.textContent === text) continue;
      tag?.remove();
      row.style.setProperty("--heat", deal.heat);
      row.querySelector('[data-field="price"]').after(PH.ui.el("span", { class: "ph-deal-tag" }, PH.ui.flame(), text));
    }
    return deals;
  }
  const dealText = ({ saves, under }, lit = true) => {
    const text = `${Number(saves.toFixed(saves >= 10 ? 0 : 1))} Div (${under}%)`;
    return lit ? `Save ${text}` : `Was ${text} under the next`;
  };

  /* Reorders the currently visible results so the true cheapest listing (by
     the same chaos-equivalent math cheapestOnPage uses) ends up on top.
     GGG's own "sort by price" uses GGG's own internal chaos<->divine rate,
     which can disagree with poe.ninja's — a page the site itself considers
     price-sorted can still show a divine-priced listing above a
     chaos-priced one that's genuinely cheaper by poe.ninja's numbers (the
     same numbers this extension's own "≈" badge shows right on that row).
     This makes the visible order agree with that badge instead of just
     noting the disagreement.

     Only rows the site renders as a plain result (div.row[data-id], not
     .exchange — those price currency-to-currency, nothing to compare) are
     eligible to move; everything else under .resultset (exchange rows,
     any other injected element) stays in its exact original slot — this
     permutes values only among the slots eligible rows already occupied,
     never touches slots holding something else. A row with no computable
     chaos-equivalent (an exotic currency, or divine with no rate loaded)
     sorts after every row that has one, same null-sorts-last rule used
     for price sorting everywhere else in this codebase (see
     priceComparator in saved.js). No-ops (skips the DOM writes entirely)
     when the eligible rows are already in the right order, so a page
     that's already correctly sorted — or a repeat call from the next
     mutation *this* reorder itself triggers — doesn't keep rewriting the
     DOM every scan. */
  function sortResultsByPrice() {
    if (!sortEnabled || !rate) return;

    const container = PH.ui.tradeRoot().querySelector(".resultset");
    if (!container) return;

    const children = [...container.children];
    const slots = [];
    const sortable = [];
    children.forEach((child, i) => {
      if (child.matches("div.row[data-id]") && !child.classList.contains("exchange")) {
        slots.push(i);
        sortable.push(child);
      }
    });
    if (sortable.length < 2) return;

    const keyed = sortable.map((row, i) => {
      const priced = readRowPrice(row);
      const key = priced ? chaosEquivalentOf(priced.amount, priced.currency) : null;
      return { row, key, i };
    });

    keyed.sort((a, b) => {
      if (a.key == null && b.key == null) return a.i - b.i;
      if (a.key == null) return 1;
      if (b.key == null) return -1;
      return a.key - b.key || a.i - b.i;
    });

    if (keyed.every((k, idx) => k.row === sortable[idx])) return;

    slots.forEach((slot, idx) => { children[slot] = keyed[idx].row; });
    for (const child of children) container.appendChild(child);
  }

  /* --------------------------------------------------- poe.ninja averages --
     Both games, but only for categories with a fixed catalog name poe.ninja
     tracks (uniques, and PoE1 also gems/corpses) — see PRICE_CATEGORIES in
     service-worker.js for the full list per game and why each one's there.
     Rares aren't included on either game: there's no fixed catalog to look
     up an "average" for. */

  async function loadPriceIndex() {
    const game = PH.location.current().version === "2" ? "poe2" : "poe1";
    /* Cached per game, not just once — a tab can sit on the same trade SPA
       across a version change (folders are rendered per-page-version, so
       whichever folder is currently open always matches `game` here, but
       this still refetches rather than serving the other game's index if
       that ever changes). */
    if (priceIndex && priceIndex.game === game) return priceIndex;
    try {
      const response = await PH.browserAPI.runtime.sendMessage({ type: "GET_ITEM_PRICE_INDEX", game });
      if (!response?.ok) {
        LOG("no item price index:", response?.error);
        return null;
      }
      priceIndex = { ...response.data, game };
      return priceIndex;
    } catch (err) {
      LOG("item price index request failed:", err);
      return null;
    }
  }

  /* Best-effort match: a saved title is usually "<Item Name> <Base Type>"
     (whatever the trade site's item-name search box showed), so we match by
     prefix rather than exact equality, preferring the longest/most specific
     name that matches (so a short name can't false-match a longer one).
     Multiple entries can share a name — see isBetterVariant for how we pick
     one when that happens. */
  function matchItem(title) {
    if (!priceIndex || !title) return null;
    const needle = title.trim().toLowerCase();

    let best = null;
    for (const item of priceIndex.items) {
      const name = item.name.toLowerCase();
      if (!needle.startsWith(name)) continue;
      if (!best || name.length > best.name.length ||
          (name.length === best.name.length && isBetterVariant(item, best))) {
        best = item;
      }
    }
    return best;
  }

  /* Deciding between same-name entries. For gems: level 1 / 0% quality /
     uncorrupted — the state most gems are actually traded in, and our
     default assumption since we don't (yet) capture which level/quality a
     saved search's own filters specified. Ties within that fall back to
     whichever's most commonly listed. Non-gem items (uniques etc.) have no
     level/quality concept — those go straight to most-commonly-listed,
     the closest thing to "the standard version" without knowing which link
     count or mod variant a saved item actually was. */
  function isBetterVariant(candidate, current) {
    if (candidate.gemLevel != null || current.gemLevel != null) {
      const level = (v) => v.gemLevel ?? Infinity;
      if (level(candidate) !== level(current)) return level(candidate) < level(current);

      const quality = (v) => v.gemQuality ?? 0;
      if (quality(candidate) !== quality(current)) return quality(candidate) < quality(current);

      const corrupted = (v) => v.corrupted ?? false;
      if (corrupted(candidate) !== corrupted(current)) return !corrupted(candidate);
    }
    return candidate.listingCount > current.listingCount;
  }

  return {
    init, annotate, markDeals, dealsAmong, dealText, DEAL_LASTS_MS, setEnabled, setSortEnabled, currentRate, cheapestOnPage, cheapestRowOnPage,
    readRowPrice, sortResultsByPrice, loadPriceIndex, matchItem, refreshRateIfStale,
    /* Shared by bookmarks.js and saved.js. */
    toChaosEquivalent,
    chaosEquivalentOf,
    /* Exported so bookmarks.js's formatChaosOrDivine/formatChaosDelta (Total
       Cost and price-history diffs) and saved.js's own diff formatter share
       the same chaos-as-small-unit formatting this file's own annotate()
       uses, rather than three drifting copies of it. */
    smallUnitAmount,
    /* Same sharing reasoning as smallUnitAmount above, for the divine side
       of those same three call sites (plus formatNinjaValue). */
    formatDivine,
  };
})();
