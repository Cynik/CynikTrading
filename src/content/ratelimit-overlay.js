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

   The pill itself lives in panel.js (PH.panel.setRateLimit) since it's part
   of the panel's own header, not a floating element of its own.
   ========================================================================= */

window.PH = window.PH || {};

PH.rateLimitOverlay = (() => {
  const state = {}; // { search: { policy, entries, blockedUntil, recordedAt }, fetch: { ... } }
  let tickTimer = null;

  /* One line per window GGG reports, in "current / max over Ns" form —
     every window, including ones sitting at 0. `hot` is true for a window
     within 2 requests of its max, or one already in cooldown. */
  function linesFor({ policy, entries, blockedUntil, recordedAt }) {
    const now = Date.now();
    const lines = [`Policy: ${policy || "unknown"}`];
    let hot = false;

    if (blockedUntil && blockedUntil > now) {
      lines.push(`blocked ${Math.ceil((blockedUntil - now) / 1000)}s`);
      hot = true;
    }

    for (const { maxCount, period, currentCount } of entries) {
      if (maxCount <= 0) continue;
      const count = (now - recordedAt) / 1000 >= period ? 0 : currentCount;
      lines.push(`${count} / ${maxCount} over ${period}s`);
      if (maxCount - count <= 2) hot = true;
    }

    return { lines, hot };
  }

  /* Fixed order so the popup always shows search above fetch. */
  function render() {
    const lines = [];
    let hot = false;

    for (const endpoint of ["search", "fetch"]) {
      const data = state[endpoint];
      if (!data) continue;
      if (lines.length) lines.push(PH.ui.el("hr", { class: "ph-hover-popup-divider" }));
      const result = linesFor(data);
      lines.push(...result.lines);
      hot = hot || result.hot;
    }

    PH.panel?.setRateLimit(lines.length ? { hot, lines } : null);
  }

  /* Ticks once a second only while something can still change on its own —
     a cooldown counting down or a window that hasn't fully decayed — so the
     numbers stay current between requests. Stops once nothing is pending. */
  function rescheduleTick() {
    clearInterval(tickTimer);
    const now = Date.now();
    const anyPending = Object.values(state).some(({ blockedUntil, recordedAt, entries }) =>
      blockedUntil > now || entries.some(({ period }) => (now - recordedAt) / 1000 < period)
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

  /* Called once at boot (main.js, right after PH.panel.mount()). */
  async function init() {
    PH.store.onChange((changes) => {
      if (WATCHED_KEYS.some((key) => key in changes)) load();
    });
    await load();
  }

  return { init };
})();
