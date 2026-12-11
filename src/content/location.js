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
  const BASE = "https://www.pathofexile.com";
  const REALMS = ["xbox", "sony", "poe2"];

  function parseVersion(firstSegment) {
    return firstSegment === "trade2" ? "2" : "1";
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
      version: parseVersion(versionPart),
      type: type || null,
      league: league ? decodeSegment(league) : null,
      slug: slug || null,
      isLive: live === "live",
    };
  }

  const current = () => parsePath(window.location.pathname);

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
    const base = location.version === "2" ? "trade2" : "trade";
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

     Anything left over means we genuinely don't know — the link renders
     disabled rather than sending you somewhere broken.
     ---------------------------------------------------------------------- */
  function resolveLeague(location, { pageLocation, lastSeenLeagues }) {
    if (location.league) return location.league;
    if (pageLocation?.league && pageLocation.version === location.version) {
      return pageLocation.league;
    }
    return lastSeenLeagues?.[location.version] ?? null;
  }

  /* league's own "poe2/Standard"/"xbox/Legion" shape (see parsePath above)
     is what buildUrl/the trade-search API both need — the realm segment is
     load-bearing there, not decoration. Showing that same string to a
     person reads as a stray "poe2/" prefix on the league name, though (a
     real report), so this strips it back off for anywhere the league is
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
     stops matching that page at all (a real report: a trade's price
     history just stopped advancing after the user re-ran the search it was
     tracking). Comparing the *decoded* content instead of the raw string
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

  /* Whether two search slugs are the same underlying query even though the
     raw ID strings differ. Exact string equality is checked first (the
     common case, and the only thing that works for an opaque PoE1/exchange
     slug); decoding is only attempted once that's already failed. Returns
     false — never a guess — when either side won't decode. */
  async function searchQueriesMatch(slugA, slugB) {
    if (!slugA || !slugB) return false;
    if (slugA === slugB) return true;
    const [a, b] = await Promise.all([decodeSearchQuery(slugA), decodeSearchQuery(slugB)]);
    return a != null && b != null && deepEqual(a, b);
  }

  return {
    current, parsePath, parseUrl, buildUrl, resolveLeague, displayLeague,
    decodeSearchQuery, searchQueriesMatch,
  };
})();
