/* =========================================================================
   ratelimit-overlay.js — feeds the panel header's "Rate Limit Info" pill
   with GGG's own trade-API rate-limit budget.
   =========================================================================
   Shows every window's real numbers ("1 / 5 over 12s") for both budgets the
   trade site charges: /search (running a search) and /fetch (a results page
   loading its listings).

   The numbers come from GGG's own x-rate-limit-* response headers. The
   service worker reads them, read-only, from trade requests the user's own
   browsing already made (the site's Search button, results loading, opening
   a saved search) and stores the latest reading per endpoint in
   PH.store's tradeRateState. This file never makes a request; it only
   displays what's stored, and re-renders whenever that storage changes,
   so every open trade tab stays in step.

   Between requests the server reports nothing, so one approximation
   remains: once a window's full period has passed since its last reading,
   every request counted in it must have aged out, so it's shown as 0.

   Opening a saved search makes the site send two search requests. A panel
   link clicked while there isn't room for both, or after the site has
   refused a request, counts down over the link and then opens.

   The pill itself lives in panel.js (PH.panel.setRateLimit) since it's part
   of the panel's own header, not a floating element of its own.
   ========================================================================= */

window.PH = window.PH || {};

PH.rateLimitOverlay = (() => {
  const state = {}; // { search: { policy, entries, blockedUntil, recordedAt }, fetch: { ... } }
  let tickTimer = null;

  /* One line per window GGG reports, in "current / max over Ns" form —
     every window, including ones sitting at 0. A short window with no room for
     another two requests (what one search or page load makes) sets `warn`: a
     few seconds' care. `hot` is for a penalty the site reports, or a longer
     window within 2 requests of its max. */
  const SHORT_SECONDS = 5;
  const nearlyFull = (maxCount, count) => count > 2 && maxCount - count <= 2;
  /* Whether opening a search now would press on a window longer than the
     short ones, whose penalty is worth asking about. */
  function risky() {
    const now = Date.now();
    return Object.values(state).some(({ entries, recordedAt }) => entries.some(({ maxCount, period, currentCount }) =>
      maxCount > 0 && period > SHORT_SECONDS && (now - recordedAt) / 1000 < period && nearlyFull(maxCount, currentCount)));
  }
  function linesFor({ policy, entries, blockedUntil, recordedAt }) {
    const now = Date.now();
    const lines = [`Policy: ${policy || "unknown"}`];
    let hot = false;
    let warn = false;
    let until = 0; // when the last of what is marked will have passed
    let span = 0; // and how long that one runs in all
    const last = (end, length) => { if (end > until) { until = end; span = length; } };

    const penalty = Boolean(blockedUntil && blockedUntil > now);
    if (penalty) {
      last(blockedUntil, blockedUntil - (recordedAt || now));
      lines.push({ text: `blocked ${Math.ceil((blockedUntil - now) / 1000)}s`, class: "ph-rate-hot" });
      hot = true;
    }

    for (const { maxCount, period, currentCount } of entries) {
      if (maxCount <= 0) continue;
      const count = (now - recordedAt) / 1000 >= period ? 0 : currentCount;
      /* The windows that are close are marked, to show which one it is. */
      const short = period <= SHORT_SECONDS;
      const near = short ? maxCount - count < 2 : nearlyFull(maxCount, count);
      const text = `${count} / ${maxCount} over ${period}s`;
      lines.push(near ? { text, class: short ? "ph-rate-warn" : "ph-rate-hot" } : text);
      if (near) last(recordedAt + period * 1000, period * 1000);
      if (near && short) warn = true;
      else if (near) hot = true;
    }

    return { lines, hot, warn, penalty, until, span };
  }

  /* Fixed order so the popup always shows search above fetch. */
  function render() {
    const lines = [];
    let hot = false;
    let warn = false;
    let until = 0;
    let span = 0;
    let penalty = false;

    for (const endpoint of ["search", "fetch"]) {
      const data = state[endpoint];
      if (!data) continue;
      if (lines.length) lines.push(PH.ui.el("hr", { class: "ph-hover-popup-divider" }));
      /* A refused request is a penalty even if its headers named none. */
      const result = linesFor(endpoint === "search"
        ? { ...data, blockedUntil: Math.max(data.blockedUntil || 0, blockedUntil) } : data);
      lines.push(...result.lines);
      hot = hot || result.hot;
      warn = warn || result.warn;
      penalty = penalty || result.penalty;
      if (result.until > until) ({ until, span } = result);
    }

    PH.panel?.setRateLimit(lines.length ? { hot, warn, penalty, until, span, lines } : null);
  }

  /* Ticks once a second only while something can still change on its own —
     a cooldown counting down or a window that hasn't fully decayed — so the
     numbers stay current between requests. Stops once nothing is pending. */
  function rescheduleTick() {
    clearInterval(tickTimer);
    const now = Date.now();
    const anyPending = Object.entries(state).some(([endpoint, { blockedUntil, recordedAt, entries }]) =>
      blockedUntil > now || (endpoint === "search" && refusedUntil() > now) || entries.some(({ period }) => (now - recordedAt) / 1000 < period)
    );
    tickTimer = anyPending ? setInterval(() => { render(); rescheduleTick(); }, 1000) : null;
  }

  async function load() {
    const [rateState, searchCooldown, fetchCooldown] = await Promise.all([
      PH.store.getTradeRateState(),
      PH.store.getTradeSearchCooldown(),
      PH.store.getTradeFetchCooldown(),
    ]);

    for (const [endpoint, cooldown] of [["search", searchCooldown], ["fetch", fetchCooldown]]) {
      if (rateState?.[endpoint]) state[endpoint] = { ...rateState[endpoint], blockedUntil: cooldown };
      else delete state[endpoint];
    }

    render();
    rescheduleTick();
  }

  const WATCHED_KEYS = ["tradeRateState", "tradeSearchCooldown", "tradeFetchCooldown"];

  /* Set by the service worker when the trade site refuses a request. */
  let blockedUntil = 0;
  const refusedUntil = () => blockedUntil;

  /* The shortest search window has room for one saved search at a time. The
     time of the last open is stored, so a newly loaded page or another tab
     holds back too, before any reading from it has arrived. */
  const OPEN_SPACING_MS = 5000;
  let openedAt = 0;

  /* A search run on the open page is one request, so three fit the window. */
  const RUN_SPACING_MS = 2000;
  let openedCost = 2;

  /* A search the open page can run itself costs one request; loading its page
     costs two. See page-search.js, which answers by cancelling the event. */
  const askPage = (name, url) => !document.dispatchEvent(new CustomEvent(name, { detail: url, cancelable: true }));
  const costOf = (url) => (askPage("ph-can-search", url) ? 1 : 2);

  /* When every window in the last reading has room for this many requests. */
  function roomAt(reading, cost) {
    const full = (reading?.entries ?? []).filter((e) => e.maxCount > 0 && e.maxCount - e.currentCount < cost);
    return Math.max(0, ...full.map((e) => reading.recordedAt + e.period * 1000));
  }

  function secondsToWait(cost) {
    const spacing = cost === 1 && openedCost === 1 ? RUN_SPACING_MS : OPEN_SPACING_MS;
    const until = Math.max(blockedUntil, openedAt + spacing, roomAt(state.search, cost));
    return Math.max(0, Math.ceil((until - Date.now()) / 1000));
  }

  function noteOpened(cost) {
    openedAt = Date.now();
    openedCost = cost;
    PH.browserAPI.storage.local.set({ tradeLinkOpenedAt: openedAt, tradeLinkOpenedCost: cost });
  }

  const LINKS = "a.ph-trade-link[href], a.ph-rerun-link";

  /* The one link waiting: { url, newTab, selector, from, nth, cover, timer }. */
  let queued = null;

  function cancelQueued() {
    if (!queued) return;
    clearInterval(queued.timer);
    queued.cover.remove();
    queued = null;
  }

  /* A new tab is opened by the service worker: after a wait, the page's own
     window.open would be stopped as a popup. */
  /* Lets the panel react once a link is really on its way, not while it waits. */
  const announce = (url) => document.dispatchEvent(new CustomEvent("ph-link-opened", { detail: url }));

  function go(url, newTab) {
    noteOpened(newTab ? 2 : costOf(url));
    announce(url);
    if (newTab) PH.browserAPI.runtime.sendMessage({ type: "OPEN_TAB", url });
    else if (!askPage("ph-run-search", url)) window.location.assign(url);
  }

  /* How long the countdown may have nowhere to show before it is called off. */
  const LOST_MS = 1500;

  /* The panel redraws itself and shut items keep hidden copies of a link, so
     the cover goes where it can be seen: what was pressed, else the same link
     again, else the item's bar. */
  function placeCover() {
    /* A collapsed panel is only slid off the screen, so its parts keep a width. */
    const seen = () => {
      const box = queued.cover.getBoundingClientRect();
      return box.width > 0 && box.left < document.documentElement.clientWidth;
    };
    if (seen()) return true;
    const links = sameLinks(queued);
    const shown = (node) => node?.offsetWidth > 0;
    const host = [queued.from, links[queued.nth], ...links, ...links.map((a) => a.closest(".ph-saved-row"))].find(shown);
    host?.append(queued.cover);
    return seen();
  }

  /* Points at the rate limit's clock, the reason for the wait; with the panel
     collapsed, at the button that brings it back. */
  function sayCanceled() {
    const at = document.querySelector(document.body.classList.contains("ph-collapsed")
      ? "#ph-panel .ph-collapse" : "#ph-panel .ph-limit-btn:not(.ph-limit-pill)");
    const note = PH.ui.toast("Waiting search canceled.", { at, sticky: true });
    setTimeout(() => note.remove(), 5000);
  }

  /* A search runs only while its countdown can be seen and cancelled. */
  function tick() {
    /* Editing the filters changes the link that was pressed. */
    if (queued.from?.isConnected && queued.from.href) queued.url = queued.from.href;
    const wait = secondsToWait(queued.newTab ? 2 : costOf(queued.url));
    queued.cover.textContent = `${Math.max(wait, 1)}s ✕`;
    if (!placeCover()) {
      queued.lost ??= Date.now();
      if (Date.now() - queued.lost >= LOST_MS) {
        cancelQueued();
        sayCanceled();
      }
      return;
    }
    queued.lost = null;
    if (wait > 0) return;
    const { url, newTab } = queued;
    cancelQueued();
    go(url, newTab);
  }

  function sameLinks({ url, selector }) {
    const target = url.replace(/\/live$/, "");
    return [...document.querySelectorAll(selector)].filter((a) => a.href === target);
  }

  /* Opens the link now, or after the countdown if there isn't room for it. A later click replaces the link that is waiting. */
  async function openLink(url, newTab, selector = "a.ph-trade-link", from = null) {
    cancelQueued();
    if (risky() && !await PH.ui.confirmNearby("Rate limit risk. Would you like to proceed?", "Proceed", "Cancel")) return;
    /* A second press while the first was being asked about replaces it. */
    cancelQueued();
    if (secondsToWait(newTab ? 2 : costOf(url)) <= 0) return go(url, newTab);
    const cover = PH.ui.el("span", { class: "ph-link-wait", title: "Click to cancel" });
    queued = { url: new URL(url).href, newTab, selector, from, cover, timer: setInterval(tick, 250) };
    queued.nth = sameLinks(queued).indexOf(from);
    tick();
  }

  function guardClick(event) {
    /* auxclick also fires for the right button, which opens nothing. */
    if (event.type === "auxclick" && event.button !== 1) return;
    /* A pill inside a saved search shows its own details; the search isn't
       being opened. */
    if (event.type === "click" && event.target.closest?.(".ph-clickable-pill")) return;
    const onCover = event.target.closest?.(".ph-link-wait");
    const link = event.target.closest?.(LINKS);
    if (!onCover && !link) return;
    const newTab = !onCover
      && (event.button === 1 || event.ctrlKey || event.metaKey || event.shiftKey || link.target === "_blank");
    const cost = onCover || newTab ? 2 : costOf(link.href);
    /* With no wait and nothing at risk the link is followed at once: on the
       open page if it can be, else by the browser itself. */
    if (!onCover && secondsToWait(cost) <= 0 && !risky()) {
      cancelQueued();
      noteOpened(cost);
      announce(link.href);
      if (cost === 1 && askPage("ph-run-search", link.href)) event.preventDefault();
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (onCover) return cancelQueued();
    openLink(link.href, newTab, link.matches(".ph-rerun-link") ? "a.ph-rerun-link" : "a.ph-trade-link", link);
  }

  /* The site's own Search button presses on the same windows as a panel link,
     so it is asked about too. A yes presses it again. */
  const SITE_SEARCH = ".controls-center .search-btn";
  let allowed = null;
  async function guardSearch(event) {
    const button = event.target.closest?.(SITE_SEARCH);
    if (!button || button === allowed || !risky()) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!await PH.ui.confirmNearby("Rate limit risk. Would you like to proceed?", "Proceed", "Cancel")) return;
    allowed = button;
    button.click();
    allowed = null;
  }

  async function loadHolds() {
    const stored = await PH.browserAPI.storage.local.get(["tradeBlockedUntil", "tradeLinkOpenedAt", "tradeLinkOpenedCost"]);
    blockedUntil = stored.tradeBlockedUntil ?? 0;
    openedAt = stored.tradeLinkOpenedAt ?? 0;
    openedCost = stored.tradeLinkOpenedCost ?? 2;
    render();
    rescheduleTick();
  }

  /* Called once at boot (main.js, right after PH.panel.mount()). */
  async function init() {
    PH.store.onChange((changes) => {
      if (WATCHED_KEYS.some((key) => key in changes)) load();
    });
    document.addEventListener("click", guardSearch, true);
    document.addEventListener("click", guardClick, true);
    document.addEventListener("auxclick", guardClick, true);
    PH.store.onChange((changes) => {
      if ("tradeBlockedUntil" in changes || "tradeLinkOpenedAt" in changes) loadHolds();
    });
    await loadHolds();
    await load();
  }

  return { init, openLink };
})();
