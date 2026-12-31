/* =========================================================================
   location.js — reading the trade URL, and building links back to it.
   =========================================================================
   A PoE trade URL looks like one of these:

     /trade/search/Allflame/aBc123          PoE 1, PC
     /trade2/search/poe2/Standard/aBc123    PoE 2 (extra realm segment)
     /trade/exchange/Allflame/aBc123        bulk currency exchange
     /trade/search/xbox/Legion/aBc123       console realms, same shape as PoE 2

   So the league is either one segment ("Allflame") or two joined by a slash
   ("xbox/Legion"). Everything downstream treats it as one opaque string.
   ========================================================================= */

window.PH = window.PH || {};

PH.location = (() => {
  const BASE = /^https:\/\/(www\.)?pathofexile2?\.com$/.test(window.location?.origin || "")
    ? window.location.origin
    : "https://www.pathofexile.com";
  const REALMS = ["xbox", "sony", "poe2"];

  /* pathofexile2.com serves PoE 2 under plain "/trade/search/poe2/..." (and
     "/api/trade/"), while pathofexile.com uses "/trade2/...". A "poe2" realm
     segment or the pathofexile2.com host therefore also means PoE 2. */
  const ON_POE2_HOST = /(^|\.)pathofexile2\.com$/.test(window.location?.hostname || "");

  function parseVersion(firstSegment, realm) {
    return firstSegment === "trade2" || realm === "poe2" ? "2" : "1";
  }

  /* The path/API segment for a game: "trade2" on pathofexile.com, but plain
     "trade" on pathofexile2.com, which is PoE 2 only. */
  function tradeBase(version) {
    return version === "2" && !ON_POE2_HOST ? "trade2" : "trade";
  }

  /* A malformed percent-encoding in the URL would otherwise throw straight
     out of parsePath — falling back to the raw text keeps this a league
     name that just looks odd instead of an uncaught rejection that skips
     the rest of checkLocation's navigation handling in main.js. */
  function decodeSegment(segment) {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  }

  /* Pull a location out of any pathname. Returns nulls for the parts that
     aren't there, so callers can check what they got. */
  function parsePath(pathname) {
    const parts = pathname.split("/").slice(1);
    let versionPart, type, league, slug, live;

    if (REALMS.includes(parts[2])) {
      const [v, t, realm, leagueInRealm, s, l] = parts;
      versionPart = v; type = t; slug = s; live = l;
      league = leagueInRealm ? `${realm}/${leagueInRealm}` : null;
    } else {
      [versionPart, type, league, slug, live] = parts;
    }

    return {
      version: parseVersion(versionPart, REALMS.includes(parts[2]) ? parts[2] : null),
      type: type || null,
      league: league ? decodeSegment(league) : null,
      slug: slug || null,
      isLive: live === "live",
    };
  }

  const current = () => {
    const loc = parsePath(window.location.pathname);
    if (ON_POE2_HOST) loc.version = "2";
    return loc;
  };

  /* The search the results on the page came from, in the form of current(),
     with `run` naming the one time it was run. The address can say something
     else: it follows the filters as they are edited, and can be left behind by
     a search. The page's app is asked, and where it has no answer the address
     stands. */
  function shown() {
    const at = current();
    if (at.version !== "2" || at.type !== "search" || !window.document?.dispatchEvent) return at;
    let told = null;
    const hear = ({ detail }) => { try { told = JSON.parse(detail); } catch { /* no answer */ } };
    document.addEventListener("ph-search", hear);
    document.dispatchEvent(new CustomEvent("ph-ask-search"));
    document.removeEventListener("ph-search", hear);
    if (!told) return at;
    const league = told.league && (REALMS.includes(told.realm) ? `${told.realm}/${told.league}` : told.league);
    return { ...at, slug: told.slug, league: league ?? at.league, run: told.run };
  }

  function parseUrl(url) {
    try {
      return parsePath(new URL(url).pathname);
    } catch {
      return null;
    }
  }

  /* League names contain spaces and parentheses ("Curse of the Allflame",
     "Hardcore (Ruthless)"). encodeURIComponent escapes the parentheses too,
     which GGG's own links don't, so we put those back. */
  function encodeSegment(segment) {
    return segment
      .split("/")
      .map((part) =>
        encodeURIComponent(part).replace(/%28/g, "(").replace(/%29/g, ")")
      )
      .join("/");
  }

  function buildUrl(location, league, { live = false } = {}) {
    if (!league || !location?.type || !location?.slug) return null;
    const base = tradeBase(location.version);
    const url = [BASE, base, location.type, encodeSegment(league), location.slug].join("/");
    return live ? `${url}/live` : url;
  }

  /* ----------------------------------------------------------------------
     Which league should a bookmark open in?

     This is the feature that makes bookmarks survive a league reset. A saved
     search stores no league, so we pick one, in this order:

       1. a league pinned onto the bookmark itself (you asked for Standard)
       2. the league of the page you're looking at right now
       3. the last league we saw you browsing for that game

     Either of the last two gives way to a league still running once it has
     ended, as the site refuses every search in one.

     Anything left over means we genuinely don't know — the link renders
     disabled rather than sending you somewhere broken.
     ---------------------------------------------------------------------- */
  function resolveLeague(location, context) {
    if (location.league) return location.league;
    const { pageLocation, lastSeenLeagues } = context;
    const league = pageLocation?.league && pageLocation.version === location.version
      ? pageLocation.league : lastSeenLeagues?.[location.version];
    return league ? stillRunning(location.version, league, context) : null;
  }

  /* The leagues the trade site is running, by game, so a search saved in one
     that has ended opens where there is still something to find. Read from the
     page's own list, and kept for a day for the pages of the other game.
     Unread, the saved league stands. */
  const LEAGUES_KEY = "ph.leaguesRunning";
  const DAY = 24 * 60 * 60 * 1000;
  let onPage = null;
  let askAgain = 0; // when the page may be asked next, its list arriving late
  let asked = 0;
  function leaguesOf(version) {
    if (!window.document) return null;
    if (current().version === version) return onPage ?? askPage(version);
    try {
      const kept = JSON.parse(localStorage.getItem(LEAGUES_KEY))?.[version];
      return kept && Date.now() - kept.at < DAY ? kept.ids : null;
    } catch {
      return null;
    }
  }
  function askPage(version) {
    if (Date.now() < askAgain || asked >= 10) return null;
    asked += 1;
    const hear = ({ detail }) => {
      const ids = JSON.parse(detail).filter((l) => l.realm === (version === "2" ? "poe2" : "pc")).map((l) => l.id);
      if (ids.length) onPage = ids;
    };
    document.addEventListener("ph-leagues", hear);
    document.dispatchEvent(new CustomEvent("ph-ask-leagues"));
    document.removeEventListener("ph-leagues", hear);
    if (!onPage) {
      askAgain = Date.now() + 3000;
      setTimeout(() => { if (!onPage && askPage(version)) PH.panel.refresh(); }, 3100);
      return null;
    }
    let kept = {};
    try { kept = JSON.parse(localStorage.getItem(LEAGUES_KEY)) ?? {}; } catch { /* started over */ }
    localStorage.setItem(LEAGUES_KEY, JSON.stringify({ ...kept, [version]: { at: Date.now(), ids: onPage } }));
    return onPage;
  }

  /* The league a saved search opens in: its own while that runs, else the
     page's, the last one seen or the site's first, hardcore staying hardcore. */
  function openLeague(location, saved, context) {
    return saved ? stillRunning(location?.version, saved, context) : resolveLeague(location ?? {}, context);
  }

  function stillRunning(version, saved, context) {
    /* A console realm has leagues of its own, which the list says nothing about. */
    const ids = version && !/^(xbox|sony)\//.test(saved) ? leaguesOf(version) : null;
    const bare = (league) => displayLeague(league);
    if (!ids || ids.includes(bare(saved))) return saved;
    const hard = (league) => /^(HC |Hardcore)/.test(bare(league));
    const fits = (league) => league && ids.includes(bare(league)) && hard(league) === hard(saved);
    const page = context?.pageLocation?.version === version ? context.pageLocation.league : null;
    const next = [page, context?.lastSeenLeagues?.[version]].find(fits)
      ?? ids.find((id) => hard(id) === hard(saved)) ?? ids[0];
    const realm = saved.slice(0, saved.length - bare(saved).length);
    return next.startsWith(realm) ? next : realm + next;
  }

  /* league's own "poe2/Standard"/"xbox/Legion" shape (see parsePath above)
     is what buildUrl/the trade-search API both need — the realm segment is
     load-bearing there, not decoration. Showing that same string to a
     person reads as a stray "poe2/" prefix on the league name, though, so this strips it back off for anywhere the league is
     just being displayed, never for a value headed into a URL or API
     call. */
  function displayLeague(league) {
    if (!league) return league;
    const slash = league.indexOf("/");
    if (slash === -1) return league;
    return REALMS.includes(league.slice(0, slash)) ? league.slice(slash + 1) : league;
  }

  /* ----------------------------------------------------------------------
     Search-query decoding.

     PoE1's slug (and PoE2's own "exchange" type) is a short, server-issued
     opaque token — there's a search stored on GGG's servers somewhere, and
     the slug is just its lookup key, with no content a client can read.
     But a plain PoE2 "search" slug is not that: it's the filter query
     itself, gzip-compressed and base64url-encoded directly into the URL —
     verified 2026-09 against a real captured slug, which inflates straight
     to `{"status":{...},"stats":[...]}`, the same shape as GGG's own
     trade-search POST body.

     That matters because the trade site mints a brand-new slug every time
     a search is (re-)submitted — clicking "Search" or "Activate Live
     Search" again, even with every filter unchanged, swaps the URL to a
     different slug. A bookmark keyed on the old slug string then silently
     stops matching that page at all, and its price
     history stops advancing. Comparing the *decoded* content instead of the raw string
     tells the two apart correctly: still the same query vs. actually a
     different one, rather than guessing from navigation timing.
     ---------------------------------------------------------------------- */
  const decodeCache = new Map(); // slug -> parsed query object, or null if undecodable

  function base64UrlToBytes(slug) {
    const b64 = slug.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  /* The parsed query object for a PoE2 search slug, or null — for a PoE1/
     exchange slug (not gzip at all) this just fails to decode and returns
     null rather than throwing; callers treat null as "can't tell," never as
     "different." Memoized: the same slug is decoded at most once, since a
     poll tick can end up asking about the same handful of slugs repeatedly. */
  async function decodeSearchQuery(slug) {
    if (!slug) return null;
    if (decodeCache.has(slug)) return decodeCache.get(slug);

    let result = null;
    try {
      const bytes = base64UrlToBytes(slug);
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      result = JSON.parse(await new Response(stream).text());
    } catch {
      result = null;
    }

    decodeCache.set(slug, result);
    return result;
  }

  /* Deep equality that ignores object-key order (two encodings of the same
     query can rebuild that object in a different key order without the
     query itself differing) but keeps array order significant — the stats
     list is an ordered set of filter groups, not an unordered bag. */
  function deepEqual(a, b) {
    if (a === b) return true;
    if (typeof a !== "object" || typeof b !== "object" || a == null || b == null) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (Array.isArray(a)) {
      return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
    }
    const aKeys = Object.keys(a).sort();
    const bKeys = Object.keys(b).sort();
    return aKeys.length === bKeys.length &&
      aKeys.every((k, i) => k === bKeys[i]) &&
      aKeys.every((k) => deepEqual(a[k], b[k]));
  }

  /* The trade site rewrites a search's address as it loads it, dropping
     settings that change nothing: "disabled": false and an empty "value".
     Both forms are the same search, so strip those before comparing. */
  function normalizeQuery(node) {
    if (Array.isArray(node)) return node.map(normalizeQuery);
    if (typeof node !== "object" || node == null) return node;
    const out = {};
    for (const [key, raw] of Object.entries(node)) {
      const value = normalizeQuery(raw);
      if (key === "disabled" && value === false) continue;
      /* A typed name is searched without its "~" (see page-search.js). */
      if (key === "term" && typeof value === "string") { out.term = value.replace(/^~\s*/, ""); continue; }
      if (key === "value" && value && typeof value === "object" && !Object.keys(value).length) continue;
      out[key] = value;
    }
    return out;
  }

  /* A search asking for any kind of a modifier, as a group of its plain filter
     and those for its fractured, desecrated and crafted versions, is the search
     by the plain one alone, which counts them all. Filters in a group have no
     order that matters. */
  function plainQuery(query) {
    if (!Array.isArray(query?.stats)) return query;
    const statOf = (id) => id.slice(id.indexOf(".") + 1);
    const only = (filters) => filters.filter((f) => !/^(fractured|desecrated|crafted)\./.test(f.id)
      || !filters.some((other) => other.id === `explicit.${statOf(f.id)}` && deepEqual({ ...other, id: "" }, { ...f, id: "" })));
    const every = [];
    const groups = [];
    for (const group of query.stats) {
      const filters = group.filters ?? [];
      const either = group.type === "count" && group.value?.min === 1 && group.value.max == null;
      const kept = either || group.type === "not" || group.type === "weight" ? only(filters) : filters;
      if (group.type === "and" && !group.disabled) every.push(...kept);
      else if (either && !group.disabled && kept.length === 1 && filters.length > 1) every.push(...kept);
      else groups.push({ ...group, filters: kept });
    }
    const sorted = (filters) => [...filters].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
    return { ...query, stats: [{ type: "and", filters: sorted(every) }, ...groups.map((g) => ({ ...g, filters: sorted(g.filters) }))] };
  }

  /* Whether two search slugs are the same underlying query even though the
     raw ID strings differ. Exact string equality is checked first (the
     common case, and the only thing that works for an opaque PoE1/exchange
     slug); decoding is only attempted once that's already failed. Returns
     false — never a guess — when either side won't decode. */
  async function searchQueriesMatch(slugA, slugB) {
    if (!slugA || !slugB) return false;
    if (slugA === slugB) return true;
    const [a, b] = await Promise.all([decodeSearchQuery(slugA), decodeSearchQuery(slugB)]);
    return a != null && b != null && deepEqual(plainQuery(normalizeQuery(a)), plainQuery(normalizeQuery(b)));
  }

  return {
    current, shown, parsePath, parseUrl, buildUrl, resolveLeague, openLeague, displayLeague,
    searchQueriesMatch, readQuery: decodeSearchQuery,
  };
})();
