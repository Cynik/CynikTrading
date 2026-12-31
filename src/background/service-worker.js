/* =========================================================================
   PoE Trade Helper — background service worker
   =========================================================================
   This file has no DOM: no document, no window, no page to touch. What it CAN
   do is fetch other websites, which the content script cannot.

   It is also short-lived. Chrome shuts it down after ~30 seconds of doing
   nothing and starts it again on the next message. Two consequences:
     - every addListener() call must be at the top level of this file
     - never keep anything important in a plain variable; it will vanish
   ========================================================================= */

/* See the matching note in store.js — Firefox's `browser.*` is promise-
   based, its `chrome.*` compat alias isn't, so every `await` below needs
   whichever global is actually the real one for this browser. The
   background script is its own execution context, so it gets its own
   copy of this rather than sharing store.js's (a content script). Read as
   the bare `browser`/`chrome` identifier, not `globalThis.browser`/
   `globalThis.chrome` — store.js's own note has the real Firefox bug this
   avoided there; not confirmed to bite a background script too, but
   there's no reason to keep the same risky pattern here once it's known
   to be wrong. */
const browserAPI = typeof browser !== "undefined" ? browser : chrome;

/* The build importer. Firefox loads these from the manifest's list instead. */
if (typeof importScripts === "function") importScripts("mobalytics.js", "pobb.js", "page-import.js");

const LOG = (...args) => console.log("[PoE Helper SW]", ...args);

/* How long we reuse a cached rate before asking poe.ninja again.
   poe.ninja's own docs say the underlying data only refreshes every ~15 min
   for PoE 1 and roughly hourly for PoE 2, so polling faster is pure waste. */
const CACHE_MINUTES = 15;

/* Which league to price against, per game. "" means "ask poe.ninja for the
   current league list and use the first one" — that's the temp league. */
const LEAGUE_OVERRIDE = { poe1: "", poe2: "" };

async function fetchJson(url) {
  // The service worker is killed if a fetch takes longer than 30 seconds,
  // so we give up at 10 and return a clean error instead.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 10_000);
  try {
    const res = await fetch(url, { signal: abort.signal });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function resolveLeague(game) {
  if (LEAGUE_OVERRIDE[game]) return LEAGUE_OVERRIDE[game];
  const leagues = await fetchJson(`https://poe.ninja/${game}/api/economy/leagues`);
  // The list is ordered with the current temp league first.
  return leagues[0].id;
}

/* Returns the full currency-rate picture for a game: how many chaos one
   divine is worth (needed for the chaos<->divine badge and for converting
   PoE2's item-price index — see the note above PRICE_CATEGORIES), plus a
   name -> chaos-equivalent-value table for every OTHER tradeable currency
   poe.ninja tracks (Orb of Alchemy, Gemcutter's Prism, ...).

   That table matters because PoE2 listings commonly get priced in
   currencies other than chaos/divine — Alchemy Orbs and Gemcutter's Prisms
   specifically — so treating every
   other currency as "no rate, don't guess" meant a real, common slice of
   PoE2 listings could never be picked as the page's cheapest for Bookmarks/
   Saved price tracking (PH.prices.cheapestOnPage in prices.js), and a
   search where every visible listing happened to use one of those
   currencies captured nothing at all.

   One HTTP request already returns everything needed — poe.ninja's own
   `?type=Currency` overview carries `core` (the primary/secondary summary
   this always read), `lines` (every currency's own value as `primaryValue`,
   expressed in `core.primary`'s units), and `items` (id -> the currency's
   real display name, the same name readCurrency() in prices.js reads off a
   trade-site row). primaryValue's "expressed in the primary currency's
   units" convention was cross-checked live 2026-09 by triangulating it
   against each line's own maxVolumeRate/maxVolumeCurrency pair for known
   currencies (chaos, divine, Gemcutter's Prism) until the two independently
   agreed, rather than assumed from the field name alone — the item-price
   endpoint uses a same-named field with the same convention (see
   normalizeItem below), but that's a structurally different endpoint and
   wasn't assumed to share semantics without checking.

   poe.ninja gives a "primary" currency and rates expressed relative to it,
   and the primary is DIFFERENT between the two games:
     PoE 1: primary = chaos, rates.divine ≈ 0.0047  -> divine = 1 / 0.0047
     PoE 2: primary = divine, rates.chaos  ≈ 11.15  -> divine = 11.15
   So we handle both rather than hardcoding one. */
async function fetchCurrencyRates(game) {
  const league = await resolveLeague(game);
  const url =
    `https://poe.ninja/${game}/api/economy/exchange/current/overview` +
    `?league=${encodeURIComponent(league)}&type=Currency`;

  const data = await fetchJson(url);
  const { primary, rates } = data.core;

  let divineInChaos;
  if (primary === "chaos") {
    divineInChaos = 1 / rates.divine;
  } else if (primary === "divine") {
    divineInChaos = rates.chaos;
  } else {
    // Neither is the base — convert through the primary.
    divineInChaos = rates.chaos / rates.divine;
  }

  if (!Number.isFinite(divineInChaos) || divineInChaos <= 0) {
    throw new Error(`nonsense rate from poe.ninja: ${divineInChaos}`);
  }

  // primaryValue is already in chaos when chaos is the primary (PoE1);
  // otherwise (PoE2, primary=divine) it needs converting through divineInChaos.
  const primaryToChaos = primary === "chaos" ? 1 : divineInChaos;
  const nameById = Object.fromEntries((data.items ?? []).map((it) => [it.id, it.name]));
  const chaosValueByName = {};
  for (const line of data.lines ?? []) {
    const name = nameById[line.id];
    if (name && Number.isFinite(line.primaryValue)) {
      chaosValueByName[name] = line.primaryValue * primaryToChaos;
    }
  }

  return { divineInChaos, chaosValueByName, league, fetchedAt: Date.now() };
}

async function getCurrencyRate(game) {
  const cacheKey = `rate_${game}`;
  const stored = await browserAPI.storage.local.get(cacheKey);
  const cached = stored[cacheKey];

  /* Also requires chaosValueByName to be present, not just a fresh
     fetchedAt — a rate cached by an older version of this file (before
     chaosValueByName existed) would otherwise be served as-is for up to
     CACHE_MINUTES, silently reintroducing "no rate for this currency" for
     everything but chaos/divine until it happened to expire on its own.
     Self-heals immediately instead of needing the cache manually cleared
     or waiting out the window. */
  const ageOk =
    cached && cached.chaosValueByName && Date.now() - cached.fetchedAt < CACHE_MINUTES * 60 * 1000;
  if (ageOk) {
    LOG("using cached rate for", game);
    return cached;
  }

  const fresh = await fetchCurrencyRates(game);
  await browserAPI.storage.local.set({ [cacheKey]: fresh });
  LOG("fetched fresh rate for", game, fresh);
  return fresh;
}

/* -------------------------------------------------------------------------
   Named-item prices (for the "poe.ninja average" next to a bookmark's
   cheapest-when-saved badge) — anything with a fixed catalog name poe.ninja
   tracks. Rares aren't included: there's no such thing as "the average Rare
   Amulet," they're not a fixed catalog.

   Verified 2026-08 by loading poe.ninja's own site and watching its network
   requests — the endpoint isn't the same "exchange" one currency uses, and
   isn't documented anywhere obvious:

     https://poe.ninja/poe1/api/economy/stash/current/item/overview
       ?league=<league>&type=UniqueWeapon        (singular "Weapon")

   The two games' responses use different shapes for the price itself: PoE1
   gives explicit `chaosValue`/`divineValue` fields; PoE2 gives a single
   `primaryValue` instead. Confirmed live (2026-09, loaded poe.ninja in a
   real browser with the PoE2 tab selected) that `primaryValue` is
   denominated in divine, matching that response's own `core.primary` field
   — e.g. "The Ordained" showed as "4.0" next to the divine-orb icon for a
   raw `primaryValue: 4`, and "Quill Rain" showed "3.0" divine for
   `primaryValue: 3`. This mattered to check for real rather than assume:
   PoE2's divine-to-chaos ratio is only ~11:1 (vs PoE1's ~200:1), so a
   wrong-unit guess wouldn't have been an obviously-broken number, just a
   quietly wrong one. normalizeItem() below converts both shapes into the
   same {chaosValue, divineValue} pair so nothing downstream of this file
   needs to know which game an entry came from.

   Currency and Fragments are NOT in either list on purpose: poe.ninja prices
   those through a structurally different endpoint (id + primaryValue
   relative to a "primary" currency, no display name in the line itself —
   see fetchCurrencyRates above), not this name/chaosValue shape. Bolting
   them on would need a separate id-to-name lookup we haven't verified, so
   they stay unsupported rather than shipping a guess. PoE2 also has no
   Corpse-equivalent category (Corpses are a PoE1 Necropolis-league
   mechanic) and no gem-price entry at all — confirmed live that PoE2's
   "Uncut Gems"/"Lineage Gems" pages have no "Trade" link on any row (see
   the Trade-button rule below), unlike PoE1's SkillGem/ImbuedGem.

   Each `type=` value here was verified for real (curl'd against poe.ninja's
   live API, checked for actual `name`/price data) before being added —
   never add one on a guess; a wrong type string 404s. fetchPriceCategory
   below tolerates that (Promise.allSettled, one bad category just logs and
   drops out) so a typo can't take down every other category's prices, but
   the goal is still zero 404s in normal operation.

   Not every category poe.ninja prices is worth adding here, even once the
   type= string is known: if poe.ninja's own page for that category shows no
   "Trade" button (compare its Corpses page, which links every row straight
   to a trade search, against its Tattoos page, which has no Trade column at
   all), there's no official trade-site search for that item type, so no
   bookmark could ever be titled with that name — the price entries would
   just be dead weight in storage and never match anything. Corpses (PoE1)
   and every Unique* category below (PoE2, each checked live 2026-09) cleared
   that bar; before adding another category, check for the Trade button.

   One item name can have several price entries: different link counts, mod
   "variants" (poe.ninja calls a mutated/"Foulborn" Headhunter a separate
   line from the normal one), or — for gems — every level/quality/corrupted
   combination priced as its own line (a level 1 Greater Spell Echo Support
   and a level 78/23%-quality corrupted one are ~4x apart in price). There's
   no way to know which exact variant a saved trade's title refers to, so we
   pick whichever entry has the most listings as the representative price —
   the most commonly-traded version is the reasonable default, not a
   guarantee it matches your specific item.
   ------------------------------------------------------------------------- */

const PRICE_CATEGORIES = {
  poe1: [
    "UniqueWeapon", "UniqueArmour", "UniqueAccessory", "UniqueFlask", "UniqueJewel",
    "ForbiddenJewel", "ShrineBelt", "UniqueTincture", "UniqueRelic",
    "SkillGem", "ImbuedGem", "Corpse",
  ],
  /* Each verified live 2026-09 against poe.ninja's PoE2 economy tab: real
     data at this type= string, a "Trade" link on every row (see the rule
     above), and prices shown in divine (see normalizeItem's own note). */
  poe2: [
    "UniqueWeapons", "UniqueArmours", "UniqueAccessories", "UniqueFlasks",
    "UniqueCharms", "UniqueJewels", "UniqueSanctumRelics", "UniqueTablets",
  ],
};

/* The category-slug half of an item's own poe.ninja page URL — each one
   verified by checking a real detailsId from that category resolves at
   https://poe.ninja/<game>/economy/<league-slug>/<category-slug>/<detailsId>.
   Not derivable from PRICE_CATEGORIES by a simple rule (plurals aren't
   consistent — "Armour" -> "armours" but "SkillGem" -> "skill-gems", not
   "skillgems"; PoE2's "UniqueSanctumRelics" type= maps to the plain
   "unique-relics" slug, not "unique-sanctum-relics" — found by inspecting
   the site's own network request for its Unique Relics tab, since the
   plural-of-type-name guess 404s), so this is spelled out by hand rather
   than guessed. */
const PRICE_CATEGORY_SLUGS = {
  poe1: {
    UniqueWeapon: "unique-weapons",
    UniqueArmour: "unique-armours",
    UniqueAccessory: "unique-accessories",
    UniqueFlask: "unique-flasks",
    UniqueJewel: "unique-jewels",
    ForbiddenJewel: "forbidden-jewels",
    ShrineBelt: "shrine-belts",
    UniqueTincture: "unique-tinctures",
    UniqueRelic: "unique-relics",
    SkillGem: "skill-gems",
    ImbuedGem: "imbued-gems",
    Corpse: "corpses",
  },
  poe2: {
    UniqueWeapons: "unique-weapons",
    UniqueArmours: "unique-armours",
    UniqueAccessories: "unique-accessories",
    UniqueFlasks: "unique-flasks",
    UniqueCharms: "unique-charms",
    UniqueJewels: "unique-jewels",
    UniqueSanctumRelics: "unique-relics",
    UniqueTablets: "unique-tablets",
  },
};

/* poe.ninja's item-detail pages want a lowercased league slug, but the two
   games join multi-word league names differently — verified live 2026-09:
   PoE1 hyphenates ("Allflame" -> "allflame", a single word so unconfirmed
   for a real multi-word PoE1 league); PoE2 just strips spaces entirely
   ("Runes of Aldur" -> "runesofaldur", "Standard" -> "standard", "Hardcore"
   -> "hardcore"). Both games' LEAGUE_OVERRIDE default (the current temp
   league, always first in /leagues) resolves to a name this rule handles
   correctly. Hardcore leagues are a known exception on PoE2 (its own nav
   shows "HC Runes of Aldur" -> "runesofaldurhc" — the HC marker moves to
   the end rather than staying a prefix) and previous-league short names are
   another ("Fate of the Vaal" -> just "vaal") — neither is reachable
   through LEAGUE_OVERRIDE's default, so a wrong guess there only 404s the
   outbound poe.ninja link, same bounded blast radius the PoE1-only version
   of this comment already accepted for Hardcore. */
function leagueSlugFor(game, league) {
  return game === "poe2"
    ? league.toLowerCase().replace(/\s+/g, "")
    : league.toLowerCase().replace(/\s+/g, "-");
}

async function fetchPriceCategory(game, league, category) {
  const url =
    `https://poe.ninja/${game}/api/economy/stash/current/item/overview` +
    `?league=${encodeURIComponent(league)}&type=${category}`;
  const data = await fetchJson(url);
  return data.lines ?? [];
}

/* Normalizes one poe.ninja line item, from either game's shape, into the
   one shape everything downstream of this file (prices.js, bookmarks.js)
   reads — so callers never need to branch on which game an entry came
   from. `divineInChaos` is only used for PoE2's primaryValue-in-divine
   conversion (see the note above PRICE_CATEGORIES); PoE1 lines already
   carry both chaosValue and divineValue directly and ignore it. */
function normalizeItem(game, it, category, leagueSlug, divineInChaos) {
  const chaosValue = game === "poe2" ? it.primaryValue * divineInChaos : it.chaosValue;
  const divineValue = game === "poe2" ? it.primaryValue : it.divineValue;

  return {
    name: it.name,
    baseType: it.baseType,
    chaosValue,
    divineValue,
    listingCount: it.listingCount ?? it.count ?? 0,
    /* Gems only (PoE1) — absent entirely on non-gem items, and absent
       (rather than 0/false) on a gem itself when quality is 0 or it isn't
       corrupted. PoE2 has no gem category here (see the note above
       PRICE_CATEGORIES), so these are always absent for a PoE2 entry. */
    gemLevel: it.gemLevel,
    gemQuality: it.gemQuality,
    corrupted: it.corrupted,
    ninjaUrl: it.detailsId
      ? `https://poe.ninja/${game}/economy/${leagueSlug}/${PRICE_CATEGORY_SLUGS[game][category]}/${it.detailsId}`
      : null,
    /* poe.ninja's own 7-day trend line — a series of % change values
       relative to the oldest point (always 0), not absolute chaos prices.
       Verified 2026-08 against the live endpoint (a real Headhunter entry
       came back `{ totalChange: 9.09, data: [0, 3.31, -9.20, -8.01, -3.68,
       8.90, 9.09] }`). totalChange is poe.ninja's own summary number for
       the same series (not always exactly the last data point), kept
       alongside it rather than re-derived. Can be a short or empty array
       for a thinly-traded item — callers check length before drawing
       anything with it. */
    sparkline: it.sparkLine?.data ?? [],
    sparklineChange: it.sparkLine?.totalChange ?? null,
  };
}

async function getItemPriceIndex(game) {
  const cacheKey = `itemPrices_${game}`;
  const stored = await browserAPI.storage.local.get(cacheKey);
  const cached = stored[cacheKey];

  const ageOk = cached && Date.now() - cached.fetchedAt < CACHE_MINUTES * 60 * 1000;
  if (ageOk) return cached;

  const league = await resolveLeague(game);
  const leagueSlug = leagueSlugFor(game, league);
  /* Only PoE2 needs this — its lines carry a single primaryValue in divine,
     not PoE1's already-split chaosValue/divineValue — but it's cheap either
     way since getCurrencyRate has its own 15-minute cache shared with the
     chaos<->divine badge feature, so this rarely triggers a real fetch. */
  const { divineInChaos } = game === "poe2" ? await getCurrencyRate(game) : {};

  const categories = PRICE_CATEGORIES[game];
  const results = await Promise.allSettled(
    categories.map((c) => fetchPriceCategory(game, league, c))
  );
  const lists = results.map((r, i) => {
    if (r.status === "rejected") {
      LOG(`price category "${categories[i]}" failed, skipping:`, r.reason);
      return [];
    }
    return r.value.map((it) => normalizeItem(game, it, categories[i], leagueSlug, divineInChaos));
  });

  const items = lists.flat();

  const fresh = { items, league, fetchedAt: Date.now() };
  await browserAPI.storage.local.set({ [cacheKey]: fresh });
  LOG(`fetched ${items.length} item prices (${game}, ${league})`);
  return fresh;
}

/* What can go in a socket is traded on the currency exchange, so it is priced
   by poe.ninja's exchange overview rather than its item listings. PoE 2. */
const SOCKETABLES = {
  Runes: "runes", SoulCores: "soul-cores", Idols: "idols", LineageSupportGems: "lineage-support-gems",
  Delirium: "liquid-emotions",
};

/* What each socketable grants, from PoEDB's one page listing them all, so new
   and changed ones are picked up. It is read once and kept, and read again only
   for an effect the kept list doesn't have, at most once a day. Nothing runs on
   a timer. */
function parseAugments(html) {
  const plain = (text) => text.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, "")
    .replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").trim();
  const items = new Map();
  const parts = html.split(/<a class="whiteitem[^"]*"[^>]*>/);
  for (const [at, part] of parts.entries()) {
    if (!at) continue;
    /* Its picture comes just before its name. */
    const icon = [...parts[at - 1].matchAll(/<img[^>]*\ssrc="(https:\/\/cdn\.poe2db\.tw\/[^"]+)"/g)].at(-1)?.[1] ?? null;
    const name = plain(part.slice(0, part.indexOf("</a>")));
    const effects = [...part.matchAll(/<div class="implicitMod">([\s\S]*?)<\/div>/g)].map((found) => plain(found[1]));
    if (name && effects.length && !items.has(name)) {
      items.set(name, { name, icon, text: effects.join("<br>").replace(/\n/g, "<br>") });
    }
  }
  return [...items.values()];
}

let augmentsRequest = null;
function getAugments(unmatched = false) {
  augmentsRequest ??= readAugments(unmatched).finally(() => { augmentsRequest = null; });
  return augmentsRequest;
}

async function readAugments(unmatched) {
  const { augments: cached } = await browserAPI.storage.local.get("augments");
  /* A list kept without pictures is read once more. */
  if (cached?.items.some((item) => item.icon) && !(unmatched && Date.now() - cached.fetchedAt > 24 * 3600 * 1000)) return cached.items;
  try {
    const res = await fetch("https://poe2db.tw/us/Augment", { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`${res.status} from PoEDB`);
    const items = parseAugments(await res.text());
    if (!items.length) throw new Error("no socketables listed");
    await browserAPI.storage.local.set({ augments: { items, fetchedAt: Date.now() } });
    return items;
  } catch (err) {
    if (cached) return cached.items;
    throw err;
  }
}

browserAPI.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "GET_AUGMENTS") return;
  getAugments(Boolean(msg.unmatched))
    .then((items) => sendResponse({ ok: true, items }))
    .catch((err) => sendResponse({ ok: false, error: String(err) }));
  return true;
});

/* The picture for an item copied in the game, from PoEDB's page for its base
   or unique name. Each is looked up once and kept. */
/* The item's own picture on its PoEDB page. */
function pageArt(html) {
  const art = "(https://cdn\\.poe2db\\.tw/image/Art/2DItems/[^\"]+)";
  return html.match(new RegExp(`<div class="itemboximage">\\s*<img\\b[^>]*?\\ssrc="${art}"`))?.[1]
    ?? html.match(new RegExp(`<meta property="og:image" content="${art}"`))?.[1] ?? null;
}

async function getItemArt(name) {
  if (!/^\p{L}[\p{L}' ,-]{2,60}$/u.test(name)) return null;
  const { itemPictures = {} } = await browserAPI.storage.local.get("itemPictures");
  if (name in itemPictures) return itemPictures[name];
  const res = await fetch(`https://poe2db.tw/us/${encodeURIComponent(name.replace(/ /g, "_"))}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok && res.status !== 404) throw new Error(`${res.status} from PoEDB`);
  const html = res.ok ? await res.text() : "";
  const art = pageArt(html);
  /* An item's page with no picture found on it may mean the page has changed,
     so that answer is not kept. */
  if (!art && html.includes('class="itemboximage"')) return null;
  const kept = (await browserAPI.storage.local.get("itemPictures")).itemPictures ?? {};
  await browserAPI.storage.local.set({ itemPictures: { ...kept, [name]: art } });
  return art;
}

/* The names to look a picture up by, likeliest first. A magic item's name
   wraps its base in a prefix and an "of" suffix; a rare item's own name is
   made up, so only its base is tried. */
function artNames(name, base, rarity) {
  const plain = (n) => n.replace(/^Rune(forged|mastered) /, "");
  if (rarity === "Unique") return [...new Set([name, base, plain(base)])];
  if (rarity === "Rare") return [...new Set([base, plain(base)])];
  const words = (name.match(/^(.*) of /)?.[1] ?? name).split(" ");
  const inner = words.map((_, i) => words.slice(i).join(" "))
    .filter((n) => n.includes(" ") || /^(Ruby|Emerald|Sapphire|Diamond)$/.test(n));
  return [...new Set([name, plain(name), ...inner])];
}

/* The first of the names with a picture, and that picture. */
async function firstNamed(names) {
  for (const name of names) {
    const art = await getItemArt(name);
    if (art) return { name, art };
  }
  return null;
}
const firstArt = async (names) => (await firstNamed(names))?.art ?? null;

browserAPI.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "GET_ITEM_ART") return;
  firstArt(artNames(String(msg.name), String(msg.name), "Magic"))
    .then((art) => sendResponse({ art }))
    .catch(() => sendResponse({ art: null }));
  return true;
});

/* A line of a PoEDB page as text. */
const pageText = (markup) => String(markup).replace(/<[^>]*>/g, "")
  .replace(/&[mn]dash;|[\u2012-\u2015\u2212]/g, "-").replace(/&#0?39;|&apos;/g, "'").replace(/&amp;/g, "&").trim();

/* The modifiers an item class can roll, from PoEDB's page for it: each one's
   lines with their ranges, prefix or suffix, family and level. */
function parseModPool(html) {
  const marker = html.indexOf("new ModsView(");
  const from = marker < 0 ? -1 : html.indexOf("{", marker);
  if (from < 0) return [];
  let depth = 0, quoted = false, at = from;
  for (; at < html.length; at++) {
    const c = html[at];
    if (quoted) {
      if (c === "\\") at++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && !--depth) break;
  }
  return Object.entries(JSON.parse(html.slice(from, at + 1)))
    .filter(([section, list]) => Array.isArray(list) && !/^(Rune|SoulCore|UniqueRune|Idol|AbyssalEye|CongealedMist|bonded)$/.test(section))
    .flatMap(([section, list]) => list.filter((mod) => mod.str && /^[12]$/.test(mod.ModGenerationTypeID)).map((mod) => ({
      section, affix: String(mod.ModGenerationTypeID) === "1" ? "Prefix" : "Suffix",
      family: mod.ModFamilyList?.[0] ?? "", level: Number(mod.Level),
      lines: String(mod.str).split(/<br\s*\/?>/i).map(pageText),
    })));
}

/* A unique's PoEDB page: each item or version it covers, with its base, its
   implicit and explicit modifiers, and whether it only drops corrupted. A <br>
   inside a line only wraps it. */
function parseUniqueMods(html) {
  return html.split("newItemPopup UniquePopup").slice(1).map((popup) => {
    const body = popup.split("itemboximage")[0];
    const listed = (kind) => [...body.matchAll(new RegExp(`<div class="${kind}">([\\s\\S]*?)</div>`, "g"))]
      .map(([, mod]) => pageText(mod.replace(/<br\s*\/?>/gi, " "))).filter(Boolean);
    return {
      base: pageText(body.match(/typeLine">\s*<span class="lc">([^<]*)</)?.[1] ?? ""),
      lines: listed("explicitMod"),
      implicits: listed("implicitMod"),
      corrupted: /<div class="corrupted">/.test(body),
    };
  }).filter((version) => version.lines.length);
}

/* What a base defends with, from PoEDB's page for it. */
function parseBaseDefences(html) {
  const popup = html.split("newItemPopup")[1]?.split("itemboximage")[0] ?? "";
  return [...popup.matchAll(/<div class="property">([\s\S]*?)<\/div>/g)]
    .map(([, property]) => pageText(property).split(":")[0].trim())
    .filter((name) => /^(Armour|Evasion Rating|Energy Shield)$/.test(name));
}

/* What a weapon base deals, how fast and how often it crits, from PoEDB's page
   for it. */
function parseBaseWeapon(html) {
  const popup = html.split("newItemPopup")[1]?.split("itemboximage")[0] ?? "";
  return [...popup.matchAll(/<div class="property">([\s\S]*?)<\/div>/g)]
    .map(([, property]) => pageText(property).split(":").map((part) => part.trim()))
    .filter(([name, value]) => value
      && /^((Physical|Fire|Cold|Lightning|Chaos) Damage|Critical Hit Chance|Attacks per Second)$/.test(name));
}

/* The modifiers every copy of a base has, a rolled one with its range. */
function parseBaseImplicits(html) {
  const popup = html.split("newItemPopup")[1]?.split("itemboximage")[0] ?? "";
  return [...popup.matchAll(/<div class="implicitMod">([\s\S]*?)<\/div>/g)]
    .map(([, mod]) => pageText(mod.replace(/<br\s*\/?>/gi, " "))).filter(Boolean);
}

/* A list read from a PoEDB page, read once a week and kept. Pages being
   fetched are shared, so hovers that come together ask once. */
const PAGE_DAYS = 7;
const pageFlights = new Map();
function pageList(kind, page, parse) {
  const key = `${kind}:${page}`;
  if (!pageFlights.has(key)) pageFlights.set(key, readPageList(kind, page, parse).finally(() => pageFlights.delete(key)));
  return pageFlights.get(key);
}

async function readPageList(kind, page, parse) {
  const key = `${kind}:${page}`;
  const missed = `${kind}Miss:${page}`;
  const held = await browserAPI.storage.local.get([key, missed]);
  const cached = held[key];
  if (cached && Date.now() - cached.fetchedAt < PAGE_DAYS * 24 * 60 * 60 * 1000) return cached.mods;
  try {
    /* A failed read is left a while before PoEDB is asked again. */
    if (Date.now() - (held[missed] ?? 0) < 10 * 60 * 1000) throw new Error("PoEDB didn't answer a moment ago");
    const res = await fetch(`https://poe2db.tw/us/${page}`, { signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`${res.status} from PoEDB`);
    const mods = parse(await res.text());
    if (!mods.length) throw new Error("no modifiers listed");
    await browserAPI.storage.local.set({ [key]: { mods, fetchedAt: Date.now() } });
    return mods;
  } catch (err) {
    if (Date.now() - (held[missed] ?? 0) >= 10 * 60 * 1000) await browserAPI.storage.local.set({ [missed]: Date.now() });
    if (cached) return cached.mods;
    throw err;
  }
}

/* A class's modifier page, a unique's own, or what a base defends or deals. */
function modsAsked(msg) {
  const page = String(msg.page);
  if (msg.type === "GET_MOD_POOL") {
    return /^[A-Za-z][A-Za-z_-]{1,40}$/.test(page) ? pageList("modPool", page, parseModPool) : Promise.resolve([]);
  }
  if (!/^\p{L}[\p{L}' ,-]{2,60}$/u.test(page)) return Promise.resolve([]);
  const named = encodeURIComponent(page.replace(/ /g, "_"));
  if (msg.type === "GET_BASE_DEFENCES") return pageList("baseDefences", named, parseBaseDefences);
  if (msg.type === "GET_BASE_IMPLICITS") return pageList("baseImplicits", named, parseBaseImplicits);
  if (msg.type === "GET_BASE_WEAPON") return pageList("baseWeapon", named, parseBaseWeapon);
  return pageList("uniqueList", named, parseUniqueMods);
}

browserAPI.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!["GET_MOD_POOL", "GET_UNIQUE_MODS", "GET_BASE_DEFENCES", "GET_BASE_WEAPON", "GET_BASE_IMPLICITS"].includes(msg?.type)) return;
  modsAsked(msg)
    .then((mods) => sendResponse({ ok: true, mods }))
    .catch((err) => sendResponse({ ok: false, error: String(err) }));
  return true;
});

async function getSocketablePrices() {
  const { exchangePrices: cached } = await browserAPI.storage.local.get("exchangePrices");
  if (cached && Date.now() - cached.fetchedAt < CACHE_MINUTES * 60 * 1000
    && !cached.items.some((item) => item.icon?.includes("assets.poe.ninja"))) return cached;
  const league = await resolveLeague("poe2");
  const results = await Promise.allSettled(Object.keys(SOCKETABLES).map((type) => fetchJson(
    `https://poe.ninja/poe2/api/economy/exchange/current/overview?league=${encodeURIComponent(league)}&type=${type}`)));
  const items = [];
  results.forEach((result, i) => {
    if (result.status === "rejected") return LOG("socketable prices failed:", result.reason);
    const { core, lines = [], items: named = [] } = result.value;
    const page = `https://poe.ninja/poe2/economy/${leagueSlugFor("poe2", league)}/${Object.values(SOCKETABLES)[i]}`;
    const byId = new Map(named.map((item) => [item.id, item]));
    for (const line of lines) {
      const item = byId.get(line.id);
      /* Values arrive in the overview's primary currency, the divine. */
      if (!item || core.primary !== "divine" || !Number.isFinite(line.primaryValue)) continue;
      items.push({
        name: item.name,
        kind: Object.keys(SOCKETABLES)[i],
        icon: null,
        divine: line.primaryValue,
        exalted: line.primaryValue * core.rates.exalted,
        chaos: line.primaryValue * core.rates.chaos,
        sparkline: (line.sparkline?.data ?? []).filter(Number.isFinite),
        change: line.sparkline?.totalChange ?? null,
        url: item.detailsId ? `${page}/${item.detailsId}` : page,
      });
    }
  });
  if (!items.length) throw new Error("no socketable prices");
  /* The pictures are PoEDB's: the trade page won't load poe.ninja's. */
  const pictures = new Map((await getAugments().catch(() => [])).map((a) => [a.name.toLowerCase(), a.icon]));
  for (const item of items) item.icon = pictures.get(item.name.toLowerCase()) ?? null;
  const fresh = { items, league, fetchedAt: Date.now() };
  await browserAPI.storage.local.set({ exchangePrices: fresh });
  return fresh;
}

browserAPI.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "GET_SOCKETABLE_PRICES") return;
  getSocketablePrices()
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: String(err) }));
  return true;
});

/* -------------------------------------------------------------------------
   Message handling.

   Security note worth internalising: the content script sends us a game name
   ("poe1"/"poe2"), never a URL. If it could hand us any URL to fetch, a
   malicious page could use this extension as a proxy with our permissions.
   Build the URL here, from values we control.
   ------------------------------------------------------------------------- */
browserAPI.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "GET_CURRENCY_RATE") return; // not ours, ignore

  const game = msg.game === "poe2" ? "poe2" : "poe1";

  getCurrencyRate(game)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: String(err) }));

  // Returning true keeps the message channel open so the async sendResponse
  // above actually lands. Forget this line and the reply silently disappears.
  return true;
});

browserAPI.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "GET_ITEM_PRICE_INDEX") return; // not ours, ignore

  const game = msg.game === "poe2" ? "poe2" : "poe1";

  getItemPriceIndex(game)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: String(err) }));

  return true;
});

/* -------------------------------------------------------------------------
   Trade-API rate-limit readings, for the panel's "Rate Limit Info" pill.

   Read-only: this only looks at the response headers of trade searches and
   listing fetches the user's own browsing already made (the trade site's
   own Search button, results loading, opening a saved search). It never
   sends, blocks, delays or alters a request, and does nothing between them.
   The host permissions in the manifest limit it to the trade API paths.

   GGG reports each budget on every response:
     x-rate-limit-policy: trade-search-request-limit
     x-rate-limit-rules: Account,Ip
     x-rate-limit-ip: 8:10:60,15:60:120          "max:period(s):timeout(s)"
     x-rate-limit-ip-state: 3:10:0,4:60:0        "count:period(s):timeout-if-blocked(s)"

   The parsed reading goes to storage (tradeRateState), which the pill
   listens to, and a "blocked until" time goes to the matching cooldown
   key, which the panel counts down.
   ------------------------------------------------------------------------- */

const TRADE_API_PATH = /^\/api\/trade2?\/(search|fetch)\//;

function parseRateLimitHeaders(responseHeaders) {
  const headers = new Map(responseHeaders.map(({ name, value }) => [name.toLowerCase(), value ?? ""]));
  const rules = headers.get("x-rate-limit-rules");
  if (!rules) return null;

  const entries = [];
  for (const rule of rules.split(",").map((r) => r.trim().toLowerCase())) {
    const limits = headers.get(`x-rate-limit-${rule}`)?.split(",") ?? [];
    const states = headers.get(`x-rate-limit-${rule}-state`)?.split(",") ?? [];
    for (let i = 0; i < limits.length && i < states.length; i++) {
      const [maxCount, period, timeout] = limits[i].split(":").map(Number);
      const [currentCount, , currentTimeout] = states[i].split(":").map(Number);
      entries.push({ rule, maxCount, period, timeout, currentCount, currentTimeout });
    }
  }
  return { policy: headers.get("x-rate-limit-policy") ?? "", entries };
}

/* Blocked only when the site says so: a window near its cap is a warning for
   the panel to give, not a cooldown. */
function blockedUntilFor({ entries }, now) {
  const seconds = Math.max(0, ...entries.map((e) => e.currentTimeout || 0));
  return seconds ? now + seconds * 1000 : null;
}

/* How long a refused request has to wait: what the response asks for, else
   the longest penalty among the windows, else a minute. */
function refusalSeconds(responseHeaders, reading) {
  const retryAfter = Number(responseHeaders.find((h) => h.name.toLowerCase() === "retry-after")?.value);
  if (retryAfter > 0) return retryAfter;
  return Math.max(0, ...(reading?.entries.map((e) => e.currentTimeout) ?? [])) || 60;
}

/* Writes are chained so a search and its results' fetch landing together
   can't overwrite each other's half of tradeRateState. */
let rateWrites = Promise.resolve();
function recordRateLimit(endpoint, reading) {
  rateWrites = rateWrites.then(() => writeRateLimit(endpoint, reading), () => writeRateLimit(endpoint, reading));
  return rateWrites;
}

async function writeRateLimit(endpoint, reading) {
  const now = Date.now();
  const { tradeRateState } = await browserAPI.storage.local.get("tradeRateState");
  const update = {
    tradeRateState: { ...tradeRateState, [endpoint]: { ...reading, recordedAt: now } },
  };
  const blockedUntil = blockedUntilFor(reading, now);
  if (blockedUntil) update[endpoint === "search" ? "tradeSearchCooldown" : "tradeFetchCooldown"] = blockedUntil;
  await browserAPI.storage.local.set(update);
}

browserAPI.webRequest.onHeadersReceived.addListener(
  (details) => {
    const match = TRADE_API_PATH.exec(new URL(details.url).pathname);
    if (!match) return;
    const reading = parseRateLimitHeaders(details.responseHeaders ?? []);
    if (details.statusCode === 429) {
      const seconds = refusalSeconds(details.responseHeaders ?? [], reading);
      browserAPI.storage.local.set({ tradeBlockedUntil: Date.now() + seconds * 1000 });
    }
    if (reading) recordRateLimit(match[1], reading).catch((err) => LOG("rate-limit record failed:", err));
  },
  {
    urls: [
      "https://www.pathofexile.com/api/trade/*",
      "https://www.pathofexile.com/api/trade2/*",
      "https://pathofexile.com/api/trade/*",
      "https://pathofexile.com/api/trade2/*",
      "https://www.pathofexile2.com/api/trade/*",
      "https://www.pathofexile2.com/api/trade2/*",
      "https://pathofexile2.com/api/trade/*",
      "https://pathofexile2.com/api/trade2/*",
    ],
  },
  ["responseHeaders"]
);

/* -------------------------------------------------------------------------
   "Update available" detection for an unpacked copy. An update is announced
   by a new manifest version, or by new text in build-stamp.txt (an optional
   local file), not by each file that changes, so half-finished edits are
   never offered. Store-installed copies never change on disk, so this never
   reports anything there.
   ------------------------------------------------------------------------- */
async function releaseMarker() {
  const read = async (path) => (await fetch(browserAPI.runtime.getURL(path), { cache: "no-store" })).text();
  const { version } = JSON.parse(await read("manifest.json"));
  const stamp = await read("build-stamp.txt").catch(() => "");
  /* A browser profile set aside for testing also follows test-stamp.txt, so
     work in progress can be loaded there without being offered elsewhere. */
  const { testChannel } = await browserAPI.storage.local.get("testChannel");
  const test = testChannel ? await read("test-stamp.txt").catch(() => "") : "";
  return `${version} ${stamp.trim()} ${test.trim()}`.trim();
}

/* The toolbar icon carries a small "!" badge while an update is waiting. */
function setUpdateBadge(on) {
  try {
    browserAPI.action.setBadgeText({ text: on ? "!" : "" });
    if (on) browserAPI.action.setBadgeBackgroundColor({ color: "#c9a44c" });
  } catch {
    /* badge API unavailable — the in-page and popup strips still work */
  }
}

/* Store-installed Chrome copies carry an update_url and can't change on
   disk, so there's nothing to compare (and no reason to read every file). */
async function isUpdateAvailable() {
  if (browserAPI.runtime.getManifest().update_url) return false;
  const [now, { loadedRelease }] = await Promise.all([
    releaseMarker(),
    browserAPI.storage.local.get("loadedRelease"),
  ]);
  const available = !!loadedRelease && loadedRelease !== now;
  setUpdateBadge(available);
  return available;
}

async function recordLoadedFingerprint() {
  try {
    setUpdateBadge(false);
    const now = await releaseMarker();
    const { loadedRelease, updateAppliedAt = 0 } = await browserAPI.storage.local.get(["loadedRelease", "updateAppliedAt"]);
    /* A release can come in without the panel's button: a restart, a reload
       once the last trade tab closed, or the browser's own update. */
    const unannounced = loadedRelease && loadedRelease !== now && Date.now() - updateAppliedAt > 30000;
    await browserAPI.storage.local.set({ loadedRelease: now, ...(unannounced ? { updateAppliedAt: Date.now() } : {}) });
  } catch (err) {
    LOG("release marker failed:", err);
  }
}
browserAPI.runtime.onInstalled.addListener(recordLoadedFingerprint);
browserAPI.runtime.onStartup.addListener(recordLoadedFingerprint);

/* Repairs builds stored with Solved Exile's "Currently open" run into the class,
   and the folder icons named from it. */
async function repairStoredClasses() {
  const changed = {};
  for (const [key, value] of Object.entries(await browserAPI.storage.local.get(null))) {
    const was = JSON.stringify(value);
    const now = was?.replace(/("cls":"[^"]*?)\s*Currently open"/gi, '$1"')
      .replace(/(poe2-[a-z-]+?)-currently-open(?=")/g, "$1");
    if (now !== was) changed[key] = JSON.parse(now);
  }
  if (Object.keys(changed).length) await browserAPI.storage.local.set(changed);
}
browserAPI.runtime.onInstalled.addListener(repairStoredClasses);

/* Some build codes end an allocation with "()". Gear and saved items kept with
   it have it taken off. What a source page held is left as it is, since it is
   compared with. */
/* Items stored before these were read right: an allocation ending "()", and a
   wrapped modifier kept as two. */
function mendItem(item) {
  if (!item || typeof item !== "object") return;
  if (typeof item.itemText === "string") item.itemText = item.itemText.replace(WRAPPED, " ");
  if (typeof item.text === "string" && /^Rarity:/.test(item.text) && item.card?.lines) {
    item.text = item.text.replace(WRAPPED, " ");
    item.card.lines = item.card.lines.reduce((lines, line) => {
      const last = lines.at(-1);
      if (last?.length === 1 && line?.length === 1 && /^[a-z]/.test(line[0][0])) {
        lines[lines.length - 1] = [[`${last[0][0]} ${line[0][0]}`, ...last[0].slice(1)]];
      } else lines.push(line);
      return lines;
    }, []);
  }
  Object.values(item).forEach(mendItem);
}
async function repairStoredItems() {
  const stored = await browserAPI.storage.local.get(["solvedGear", "savedListings", "trash"]);
  const changed = {};
  for (const [key, value] of Object.entries(stored)) {
    const was = JSON.stringify(value);
    const now = JSON.parse(was.replace(/(Allocates [^"\\()]*?)\s*\(\)/g, "$1"));
    mendItem(now);
    if (JSON.stringify(now) !== was) changed[key] = now;
  }
  if (Object.keys(changed).length) await browserAPI.storage.local.set(changed);
}
browserAPI.runtime.onInstalled.addListener(repairStoredItems);

browserAPI.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "CHECK_FOR_UPDATE") return;
  isUpdateAvailable()
    /* Both markers go along, so the panel can say what set it off. */
    .then(async (updateAvailable) => sendResponse({
      updateAvailable,
      loaded: (await browserAPI.storage.local.get("loadedRelease")).loadedRelease,
      disk: updateAvailable ? await releaseMarker() : null,
    }))
    .catch(() => sendResponse({ updateAvailable: false }));
  return true;
});

/* A panel link that had to wait for the rate limit, opening in a new tab. */
browserAPI.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== "OPEN_TAB" || !/^https:\/\/(www\.)?pathofexile2?\.com\/trade/.test(msg.url)) return;
  browserAPI.tabs.create({ url: msg.url, openerTabId: sender.tab?.id });
});

/* The in-page panel's RELOAD button — content scripts can't call
   runtime.reload() themselves. */
browserAPI.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== "RELOAD_EXTENSION") return;
  /* `updateAppliedAt` lets the refreshed page say that the update is in. */
  browserAPI.storage.local.set({ refreshTradeTabsAfterReload: true, updateAppliedAt: Date.now() })
    .then(() => browserAPI.runtime.reload());
});

const TRADE_TABS = ["https://*.pathofexile.com/trade*", "https://pathofexile.com/trade*",
  "https://*.pathofexile2.com/trade*", "https://pathofexile2.com/trade*"];

/* A waiting update is applied without asking once the last trade tab has
   closed, since there is nothing left for the reload to interrupt. */
browserAPI.tabs.onRemoved.addListener(async () => {
  if (!(await isUpdateAvailable())) return;
  if ((await browserAPI.tabs.query({ url: TRADE_TABS })).length) return;
  /* Nor while a job is running; the next tab to close asks again. Checked last,
     so none can start in between. */
  if (!queued && !reading && !PHPageImport.importing()) browserAPI.runtime.reload();
});

/* After an update, the new copy takes over the open trade tabs where they are,
   so no page loads and no search is run again. A tab that can't be taken over
   is reloaded. Each reload runs that tab's search, which counts against the
   trade site's rate limit, so they go one at a time, the tabs in view first.
   Runs on every worker start but only acts on the flag. */
const TAB_RELOAD_SPACING_MS = 6000;

/* Firefox puts the manifest's scripts into open tabs itself and removes the
   old ones, so there is nothing to ask and nothing to add: its tabs reload. */
const CAN_TAKE_OVER = !globalThis.browser?.runtime?.getBrowserInfo;
const LOAD_WAIT_MS = 30000;

/* A page still arriving may already hold the old copy, which runs before the
   load ends. */
async function arrived(tabId) {
  for (let waited = 0; waited < LOAD_WAIT_MS; waited += 500) {
    if ((await browserAPI.tabs.get(tabId)).status !== "loading") return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/* Asks the copy on the page to leave, then puts this one there. A page that
   already has this one, or none, is left alone: the manifest sees to it.
   False when the page holds a copy that can't leave by itself. */
async function takeOver(tabId) {
  const target = { tabId };
  const [{ result: found }] = await browserAPI.scripting.executeScript({
    target,
    func: () => {
      const answered = (name) => !document.dispatchEvent(new CustomEvent(name, { cancelable: true }));
      if (answered("ph-alive")) return "current";
      if (answered("ph-retire")) return "retired";
      return document.querySelector("#ph-panel, #ph-styles") ? "old" : "none";
    },
  });
  if (found !== "retired") return found !== "old";
  for (const entry of browserAPI.runtime.getManifest().content_scripts) {
    await browserAPI.scripting.executeScript({ target, files: entry.js, ...(entry.world ? { world: entry.world } : {}) });
  }
  return true;
}

(async () => {
  const { refreshTradeTabsAfterReload } = await browserAPI.storage.local.get("refreshTradeTabsAfterReload");
  if (!refreshTradeTabsAfterReload) return;
  await browserAPI.storage.local.remove("refreshTradeTabsAfterReload");
  /* Noted before any panel asks, or it would find the release just loaded waiting. */
  await recordLoadedFingerprint();
  const tabs = await browserAPI.tabs.query({
    url: TRADE_TABS,
  });
  tabs.sort((a, b) => Number(b.active) - Number(a.active));
  /* A sleeping tab gets the new copy as it wakes. */
  const stuck = (await Promise.all(tabs.filter((tab) => !tab.discarded).map(async (tab) => {
    if (!CAN_TAKE_OVER) return tab;
    try {
      await arrived(tab.id);
      return (await takeOver(tab.id)) ? null : tab;
    } catch (err) {
      LOG("takeover failed:", err);
      return tab;
    }
  }))).filter(Boolean);
  for (const [i, tab] of stuck.entries()) {
    if (i) await new Promise((resolve) => setTimeout(resolve, TAB_RELOAD_SPACING_MS));
    /* A tab closed while waiting is skipped. */
    await browserAPI.tabs.reload(tab.id)?.catch(() => {});
  }
})().catch((err) => LOG("tab refresh after reload failed:", err));

/* -------------------------------------------------------------------------
   Solved Exile

   A trade row's item is pasted into the open build, the same as pressing
   Ctrl+V there, and the app's "Pasted item" dialog is confirmed.
   ------------------------------------------------------------------------- */

/* Runs inside the Solved Exile page, so it must not use anything outside its
   own body. Waits are driven by DOM changes because timers are slowed down in
   a background tab. */
async function pasteIntoBuild(text) {
  const dialog = () => [...document.querySelectorAll(".se-modal-panel")]
    .find((d) => d.querySelector(".se-modal-head")?.textContent.includes("Pasted item"));
  const button = (label) => [...(dialog()?.querySelectorAll("button") ?? [])]
    .find((b) => b.textContent.trim() === label);
  const waitFor = (ready, ms) => new Promise((resolve) => {
    if (ready()) return resolve(true);
    const done = (result) => {
      observer.disconnect();
      clearTimeout(timer);
      resolve(result);
    };
    const observer = new MutationObserver(() => ready() && done(true));
    const timer = setTimeout(() => done(Boolean(ready())), ms);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  const build = document.querySelector(".desk-tb-name")?.textContent.trim()
    || document.title.replace(/ — Solved Exile$/, "");

  if (dialog()) return { error: "Close the Pasted item dialog in Solved Exile first." };
  /* The game marks a socketed or desecrated line with a word after it, and
     Solved Exile skips such a line. It reads the mark as a tag before it. A
     mark that only a heading carries is lost too, so its lines are tagged. */
  let mark = "";
  const read = text.replace(/^(.*\S) \((rune|desecrated)\)(\r?)$/gm,
    (all, line, kind, end) => (kind === "rune" ? "{enchant}{rune}" : "{desecrated}") + line + end)
    .split(/\r?\n/).map((line) => {
      if (line.startsWith("{ ")) mark = line.match(/\b(Fractured|Desecrated|Crafted)\b.*\bModifier\b/)?.[1].toLowerCase() ?? "";
      else if (!line.trim() || /^-{8}/.test(line)) mark = "";
      else if (mark && !/^[{(]/.test(line) && !/ \((fractured|crafted)\)$/.test(line)) return `{${mark}}${line}`;
      return line;
    }).join("\n");
  const data = new DataTransfer();
  data.setData("text/plain", read);
  document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  if (!(await waitFor(dialog, 10000))) return { error: "Solved Exile didn't accept the item. Is a build open?" };

  /* The dialog appears before its buttons do, and ignores a press made too
     soon, so press again until it closes. */
  const pressToClose = async (find) => {
    for (let attempt = 0; attempt < 8 && dialog(); attempt++) {
      if (await waitFor(find, 1000)) find().click();
      await waitFor(() => !dialog(), 500);
    }
    return !dialog();
  };
  const close = () => pressToClose(() => button("Dismiss") ?? dialog()?.querySelector(".se-modal-close"));

  if (await pressToClose(() => button("Add to pool"))) {
    const unsaved = await waitFor(() => document.querySelector('.desk-tb-save:not([aria-disabled="true"])'), 2000);
    return { build, unsaved };
  }
  await close();
  return { error: "Solved Exile didn't add the item." };
}

/* Runs inside the Solved Exile page, so it is self-contained too. Lists the
   account's builds, switches to one by name, saves the open one, or starts a
   new one. `save` lets a switch save unsaved changes first, or
   drop them when it is "discard". Builds are
   matched by the list's own id for them, else by name (and level when several
   share it), so none has to be made public to get a link. When that still
   leaves more than one, they are handed back for the user to choose from. */
async function useBuild(action, want, save) {
  const waitFor = (ready, ms) => new Promise((resolve) => {
    if (ready()) return resolve(true);
    const done = (result) => {
      observer.disconnect();
      clearTimeout(timer);
      resolve(result);
    };
    const observer = new MutationObserver(() => ready() && done(true));
    const timer = setTimeout(() => done(Boolean(ready())), ms);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  const door = () => document.querySelector(".desk-tb-door");
  const openName = () => document.querySelector(".desk-tb-name")?.textContent.trim();
  const openLevel = () => Number((document.querySelector(".desk-char") ?? door()?.closest('[class*="identity"]'))?.textContent.match(/Lv\s*(\d+)/)?.[1]) || null;
  const panel = () => [...document.querySelectorAll(".se-modal-panel")]
    .find((p) => p.querySelector('[class*="_newBtn"]'));
  /* The app ignores a press made just as something appears, so press until
     it has had its effect. */
  const pressUntil = async (find, done) => {
    for (let attempt = 0; attempt < 8 && !done(); attempt++) {
      find()?.click();
      await waitFor(done, 700);
    }
    return Boolean(done());
  };
  const closePanel = () => pressUntil(
    () => panel()?.querySelector('[aria-label="Close builds"]'), () => !panel());
  const rows = () => [...(panel()?.querySelectorAll('section:not([class*="_current"]) button[class*="_name"]') ?? [])];
  const total = () => Number(panel()?.textContent.match(/All builds\s*(\d+)/)?.[1]) || 0;
  /* The open build is listed apart, under "Currently open". It is added when
     "All builds" counts more than are listed, so one deleted while open, which
     stays on screen as a draft, is left out. */
  const names = () => {
    const listed = rows();
    const open = panel()?.querySelector('section[class*="_current"] button[class*="_name"]');
    const repeated = listed.some((button) => button.closest('[aria-current="true"]'));
    return open && !repeated && listed.length < total() ? [open, ...listed] : listed;
  };
  /* That row carries no key, which the app notes as its active build: in this
     tab's own record, or else the one all its tabs share. */
  const activeKey = (name) => {
    for (const [store, shared] of [[sessionStorage, false], [localStorage, true]]) {
      try {
        const active = JSON.parse(store.getItem("solved_exile_poe2_active_build"));
        if (active?.id && active.scope && (active.name === name || (!shared && !active.name))) return `${active.scope}:${active.id}`;
      } catch { /* none */ }
    }
    return null;
  };
  const describe = (button) => {
    const name = button.textContent.trim();
    const row = button.closest("[data-build-key]") ?? button.closest('[data-testid="builds-row"]')
      ?? button.closest('[class*="_row"]');
    /* The open build's line runs its state on after the class. */
    const who = (row?.querySelector('[data-testid="builds-row-facts"] > [class*="truncate"]')
      ?? row?.querySelector('[class*="_who"]'))?.textContent ?? "";
    const [, level, cls = ""] = who.replace(/Currently open|Unsaved changes/gi, "").match(/Level (\d+)\s*(.*)$/) ?? [];
    const stats = [...(row?.querySelectorAll('[data-testid="builds-row-stat"]') ?? [])]
      .map((cell) => cell.textContent.trim().replace(/(DPS|EHP)$/, " $1"));
    const edited = row?.querySelector('[data-testid="builds-row-when"]')?.textContent.trim() ?? "";
    const isOpen = row?.getAttribute("aria-current") === "true";
    return { button, isOpen, id: row?.dataset.buildKey ?? (isOpen ? activeKey(name) : null), name, level: Number(level) || null, cls: cls.trim(), stats, edited };
  };

  /* The Builds button shows before the build has loaded; the name doesn't. */
  if (!(await waitFor(openName, 30000))) return { error: "Solved Exile didn't finish loading." };
  /* The builds window itself says "Unsaved changes" under the open build, so
     a question is only ever a window other than that one. */
  const dialogWith = (title) => [...document.querySelectorAll(".se-modal-panel")]
    .find((p) => !p.querySelector('[class*="_newBtn"], [data-testid^="build-import"]') && p.textContent.includes(title));
  const dialogButton = (title, label) => () => [...(dialogWith(title)?.querySelectorAll("button") ?? [])]
    .find((b) => b.textContent.trim() === label);
  /* Saving sometimes asks for a name and a place, and confirming that can
     make a second copy of the build, so the choice is left to the user. */
  const asksHow = () => waitFor(() => dialogWith("Save build"), 3000);
  const finishThere = { error: "Finish saving in Solved Exile, then try again.", show: true };
  /* The button stays when there's nothing to save, only disabled. */
  const unsaved = () => document.querySelector('.desk-tb-save:not([aria-disabled="true"])');

  if (action === "save") {
    if (openName() !== want.name) {
      return { error: `“${want.name}” is no longer the open build in Solved Exile.` };
    }
    if (!unsaved()) return {};
    unsaved().click();
    if (await asksHow()) return finishThere;
    return await waitFor(() => !unsaved(), 8000) ? {} : { error: "Solved Exile didn't save the build." };
  }
  /* Builds that share a name and level look the same once open, so one of
     those only counts as open if it was the last one loaded here. A build
     deleted while open stays on screen as an unsaved draft, so the title bar is
     only believed for one with nothing unsaved and no id to look up. */
  if (action === "open" && !want.id && !want.twin && !unsaved()
    && openName() === want.name && openLevel() === want.level) {
    return { id: want.id, name: want.name, level: want.level };
  }

  if (!(await pressUntil(door, panel))) return { error: "Couldn't open the builds list in Solved Exile." };
  if (action === "new") {
    const started = await pressUntil(() => panel()?.querySelector('[class*="_newBtn"]'), () => !panel());
    return started ? {} : { error: "Solved Exile didn't start a new build." };
  }

  /* Builds kept on this device are listed at once and cloud ones arrive
     later, so wait for the number the list says it holds, then for it to stop
     changing. Driven by DOM changes, as a background tab delays timers. */
  /* A search left in the list would hide builds from it. */
  const search = panel().querySelector('input[placeholder*="Search" i], input[type="search"]');
  if (search?.value) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(search, "");
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await waitFor(() => Number(panel().textContent.match(/All builds\s*(\d+)/)?.[1]) > 1, 3000);
  }
  const expected = Number(panel().textContent.match(/All builds\s*(\d+)/)?.[1]) || 1;
  const listed = () => action === "open" && Boolean(want.id)
    && rows().some((n) => n.closest("[data-build-key]")?.dataset.buildKey === want.id);
  await waitFor(() => listed() || names().length >= expected, 10000);
  if (!listed()) await new Promise((resolve) => {
    let quiet;
    const done = () => {
      observer.disconnect();
      clearTimeout(quiet);
      clearTimeout(cap);
      resolve();
    };
    const restart = () => {
      clearTimeout(quiet);
      quiet = setTimeout(done, 1500);
    };
    const observer = new MutationObserver(restart);
    const cap = setTimeout(done, 6000);
    observer.observe(panel(), { childList: true, subtree: true });
    restart();
  });
  const builds = names().map(describe);
  for (const build of builds) {
    build.twin = builds.filter((b) => b.name === build.name && b.level === build.level).length > 1;
  }
  const plain = ({ button, isOpen, ...build }) => build;
  if (action === "list") {
    /* A list short of the count is not acted on as if something were missing. */
    const complete = (total() ? builds.length >= total() : !builds.length) && builds.every((b) => b.id);
    /* The row standing for the build on show; one never saved has none. */
    const open = builds.find((b) => b.isOpen || b.button.closest('section[class*="_current"]'));
    await closePanel();
    return { builds: builds.map(plain), complete, open: open ? plain(open) : null };
  }

  const named = builds.filter((b) => b.name === want.name);
  const exact = named.filter((b) => b.level === want.level);
  /* One known by its id is never swapped for another of the same name unasked. */
  const match = builds.find((b) => want.id && b.id === want.id)
    ?? (want.id ? null : exact.length === 1 ? exact[0] : named.length === 1 ? named[0] : null);
  if (!match && !builds.length) {
    await closePanel();
    return { error: "Solved Exile lists no builds. Check that you're signed in there, then try again." };
  }
  if (!match && named.some((b) => b.isOpen && !b.id)) {
    await closePanel();
    return { error: `Couldn't tell whether “${want.name}” is the build open in Solved Exile. Load another build there, then try again.` };
  }
  if (!match) {
    await closePanel();
    return named.length
      ? { error: `Several builds are called “${want.name}”.`, choose: (exact.length ? exact : named).map(plain) }
      : { error: `“${want.name}” isn't in Solved Exile any more. Restore it from Trash there (kept for a day), or remove it from Trade Helper.` };
  }
  const found = { id: match.id, name: match.name, level: match.level, cls: match.cls };
  if (match.isOpen || (!match.twin && openName() === found.name && openLevel() === found.level)) {
    await closePanel();
    return found;
  }

  const prompt = () => dialogWith("Unsaved changes");
  const current = openName();
  const loaded = () => !panel() && openName() === found.name && (openLevel() ?? found.level) === found.level;
  await pressUntil(() => names().map(describe)
    .find((b) => b.id === found.id && b.name === found.name)?.button,
  () => loaded() || prompt() || !panel());
  await waitFor(() => loaded() || prompt(), 10000);
  if (prompt() && save === "discard") {
    await pressUntil(dialogButton("Unsaved changes", "Discard"), () => !prompt());
    await waitFor(loaded, 20000);
  } else if (prompt() && save) {
    await pressUntil(dialogButton("Unsaved changes", "Save, then load"), () => !prompt());
    if (await asksHow()) return finishThere;
    await waitFor(loaded, 20000);
  } else if (prompt()) {
    await pressUntil(dialogButton("Unsaved changes", "Cancel"), () => !prompt());
    await closePanel();
    return { error: `“${current}” has unsaved changes.`, unsaved: current };
  }
  /* The title bar can lag or differ from the list, so the list's own marker
     has the last word. */
  if (!loaded()) {
    const blocking = [...document.querySelectorAll(".se-modal-panel")]
      .find((p) => !p.querySelector('[class*="_newBtn"], [data-testid^="build-import"]'));
    const title = blocking?.querySelector(".se-modal-head")?.textContent.trim();
    if (title) return { error: `Solved Exile is showing “${title}”. Answer it there, then try again.` };
    await pressUntil(door, panel);
    await waitFor(() => names().length, 5000);
    const open = names().map(describe).some((b) => b.id === found.id && b.isOpen);
    await closePanel();
    if (!open) return { error: `Solved Exile couldn't open “${found.name}”. Open it there, then reload.` };
  }
  /* The new build is still being calculated when its name appears. */
  await new Promise((resolve) => setTimeout(resolve, 1500));
  return found;
}

/* Runs inside the Solved Exile page, so it is self-contained. Reads the
   equipped items one call at a time, so progress can be reported between
   them: "start" shows the Items view as a list and lists the slots, "item" copies one
   with the app's own "Copy item" button, keeping the text here instead of on
   the clipboard, and "end" puts the view and layout back as they were.
   Nothing in the build changes. */
async function readEquipped(step, arg) {
  const waitFor = (ready, ms) => new Promise((resolve) => {
    if (ready()) return resolve(true);
    const done = (result) => {
      observer.disconnect();
      clearTimeout(timer);
      resolve(result);
    };
    const observer = new MutationObserver(() => ready() && done(true));
    const timer = setTimeout(() => done(Boolean(ready())), ms);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  const tab = (view) => document.querySelector(`[role="tab"][data-desk-view="${view}"]`);
  /* Both the Classic look's Items view and the Workstation look's Gear panel
     list equipped items in these rows, alongside flasks, charms and jewels. */
  /* A row's slot is named in its test id. */
  const slotOf = (row) => row.dataset.testid.slice("items-text-row-".length);
  const rows = () => [...document.querySelectorAll('[data-testid^="items-text-row-"][data-item-id]')]
    .filter((r) => /^(Weapon|Helmet|Body|Gloves|Boots|Amulet|Ring|Belt)/.test(slotOf(r)));
  const nameIn = (slot) => document.querySelector(`[data-testid="items-text-name-${slot}"]`)?.textContent.trim();

  const byId = (id) => document.querySelector(`[data-testid="${id}"]`);
  const fold = () => [...document.querySelectorAll('[aria-expanded="false"]')]
    .find((e) => e.textContent.trim().startsWith("Equipped"));
  const gearTab = () => document.querySelector('[data-testid^="ws-tab-"][data-testid*="gear"]');

  /* Flasks, charms, jewels and the Squire's gear are only on the paper dolls,
     where a filled slot holds a summary of its item. */
  const summary = (slotId) => document.querySelector(`[data-testid="${slotId}"] [data-testid^="summary-item-"]`);
  const dolled = () => [...document.querySelectorAll('[data-testid^="gear-slot-"], [data-testid^="guardian-slot-"]')]
    .map((node) => {
      const [, kind, slot] = node.dataset.testid.match(/^(gear|guardian)-slot-(.+)$/) ?? [];
      /* An empty slot can have a summary too, but no rarity. */
      const item = summary(node.dataset.testid);
      const name = item?.dataset.rarity ? item.getAttribute("aria-label") : null;
      if (!name || (kind === "gear" && !/^(Flask|Charm|Jewel|Coin)/.test(slot))) return null;
      return { slot: kind === "guardian" ? `Squire ${slot}` : slot, name, doll: node.dataset.testid, art: art(node.dataset.testid) };
    })
    .filter(Boolean);
  /* The item's picture; runes socketed in it come after. */
  const art = (slotId) => summary(slotId)?.querySelector("img")?.src ?? null;
  /* Each weapon set has its own button, and its weapons are only in the page
     while that set is the one shown. */
  const setButtons = () => [...document.querySelectorAll('[data-testid^="weapon-set-"]')]
    .filter((n) => /^weapon-set-i+$/.test(n.dataset.testid));
  const isOn = (node) => ["aria-pressed", "aria-checked", "aria-selected"].some((a) => node.getAttribute(a) === "true");
  const shownSet = () => setButtons().find(isOn)?.dataset.testid;
  const showSet = async (id) => {
    if (!id || shownSet() === id) return;
    byId(id)?.click();
    await waitFor(() => shownSet() === id, 2000);
  };
  const unsaved = () => Boolean(document.querySelector('.desk-tb-save:not([aria-disabled="true"])'));
  const weapons = (set) => [...document.querySelectorAll('[data-testid^="gear-slot-Weapon"]')]
    .map((node) => {
      const item = summary(node.dataset.testid);
      if (!item?.dataset.rarity) return null;
      return {
        slot: node.dataset.testid.slice("gear-slot-".length), name: item.getAttribute("aria-label"),
        doll: node.dataset.testid, art: art(node.dataset.testid), set: set.number, show: set.id,
      };
    })
    .filter(Boolean);
  const alliesTab = () => document.querySelector('[data-testid^="ws-tab-"][data-testid*="allies"]') ?? tab("allies");

  if (step === "end") {
    /* Looking at another weapon set counts as an edit; undoing it leaves a
       saved build saved. */
    if (arg?.setFrom) {
      if (arg.clean) {
        for (let turn = 0; turn < 8 && unsaved(); turn++) {
          document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", ctrlKey: true, bubbles: true, cancelable: true }));
          await waitFor(() => !unsaved(), 1000);
        }
      } else await showSet(arg.setFrom);
    }
    for (const id of arg?.unfolded ?? []) byId(id)?.click();
    if (arg?.alliesFrom) byId(arg.alliesFrom)?.click();
    if (arg?.folded) {
      [...document.querySelectorAll('[aria-expanded="true"]')]
        .find((e) => e.textContent.trim().startsWith("Equipped"))?.click();
    }
    if (arg?.doll) byId("items-view-doll")?.click();
    if (arg?.panelTab) byId(arg.panelTab)?.click();
    if (arg?.view && arg.view !== "items") tab(arg.view)?.click();
    return {};
  }
  if (step === "start") {
    const view = document.querySelector('[role="tab"][data-desk-view][aria-selected="true"]')?.dataset.deskView;
    const before = { view, doll: false, folded: false, panelTab: null, unfolded: [], alliesFrom: null, setFrom: null, clean: false };
    if (view && view !== "items") tab("items")?.click();
    await waitFor(() => rows().length || byId("items-view-list") || gearTab(), 8000);
    /* The paper doll has no list to copy from. */
    if (byId("items-view-doll")?.getAttribute("aria-pressed") === "true") {
      before.doll = true;
      byId("items-view-list")?.click();
    }
    /* The Gear panel may be behind another tab. */
    if (!(await waitFor(() => rows().length, 1500)) && gearTab()?.getAttribute("aria-selected") === "false") {
      before.panelTab = gearTab().parentElement?.closest('[role="tablist"]')
        ?.querySelector('[data-testid^="ws-tab-"][aria-selected="true"]')?.dataset.testid ?? null;
      gearTab().click();
    }
    if (!(await waitFor(() => rows().length, 1500)) && fold()) {
      before.folded = true;
      fold().click();
    }
    if (!(await waitFor(() => rows().length, 5000))) {
      return { before, error: "Couldn't find equipped items. Open the Items tab or Gear panel in Solved Exile." };
    }
    for (const id of ["gear-fold-flasks", "gear-fold-charms", "gear-fold-jewels"]) {
      if (byId(id)?.getAttribute("aria-expanded") === "false") {
        before.unfolded.push(id);
        byId(id).click();
      }
    }
    /* The Squire's gear isn't there until its tab has been shown. */
    if (!document.querySelector('[data-testid^="guardian-slot-"]') && alliesTab()) {
      before.alliesFrom = alliesTab().closest('[role="tablist"]')
        ?.querySelector('[data-testid^="ws-tab-"][aria-selected="true"]')?.dataset.testid ?? null;
      alliesTab().click();
      /* The panel can load on first showing, and its items after its slots. */
      await waitFor(() => document.querySelector('[data-testid^="guardian-slot-"] [data-testid^="summary-item-"][data-rarity]'), 6000);
    }
    const held = [];
    if (setButtons().length) {
      before.setFrom = shownSet() ?? null;
      before.clean = !unsaved();
      /* The shown set first, so it is only left once. */
      const sets = setButtons().map((b, at) => ({ id: b.dataset.testid, number: at + 1 }))
        .sort((a, b) => (b.id === before.setFrom) - (a.id === before.setFrom));
      for (const set of sets) {
        await showSet(set.id);
        await waitFor(() => weapons(set).length, 800);
        held.push(...weapons(set));
      }
      held.sort((a, b) => a.set - b.set);
    }
    const listed = rows().map(slotOf).map((slot) => ({
      slot, name: nameIn(slot), art: art(`gear-slot-${slot}`),
    })).filter((s) => !held.length || !s.slot.startsWith("Weapon"));
    const slots = held.concat(listed, dolled());
    /* A slot can be listed more than once; one of each is enough. */
    return { before, slots: slots.filter((s, at) => s.name && slots.findIndex((o) => o.slot === s.slot) === at) };
  }

  /* The pictures' host only serves this app, so small copies are kept. */
  const thumbnail = async (source, size) => {
    try {
      const blob = await (await fetch(source, { cache: "force-cache" })).blob();
      const full = await createImageBitmap(blob);
      const scale = Math.min(1, size / Math.max(full.width, full.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(full.width * scale);
      canvas.height = Math.round(full.height * scale);
      const context = canvas.getContext("2d");
      context.imageSmoothingQuality = "high";
      context.drawImage(full, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/webp", 0.92);
    } catch {
      return null; // the sheet shows the name instead
    }
  };

  /* A tooltip as it reads: its title, then lines of [text, colour] runs with
     null for each divider. A modifier's roll range is a run marked true. What
     the detailed view adds to a line is read with it, as the item level is;
     the blocks it adds (sockets, and the modifiers, which are read by group)
     are not. */
  const readCard = (frame) => {
    const head = frame?.querySelector(".tt-frame-head");
    const body = frame?.querySelector(".tt-body, .tt-gem-body");
    if (!body) return null;
    const titles = [...(head?.querySelectorAll(".tt-title, .tt-subtitle") ?? [])];
    const skip = '[data-testid="tt-mod-caption"], [data-testid="tt-mod-badge"], .sr-only';
    /* The detailed view (Alt) adds spans to shown lines, a modifier's range and
       the item level, and whole blocks, which are read apart from the lines. */
    const inline = "span.tt-alt-only";
    /* Kept in the page but not shown, as a rune bond the character lacks is.
       Its plain view of a line, hidden beside the detailed one, is read. */
    const unseen = (node) => {
      for (let at = node; at && at !== body; at = at.parentElement) {
        if (!at.matches(inline) && getComputedStyle(at).display === "none") return !at.closest(".tt-normal-only");
      }
      return false;
    };
    const lines = [];
    let block = null;
    let line = null;
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.nodeType === 1) {
        if (node.matches(".relative") && !node.textContent.trim()) {
          lines.push(null);
          block = null;
        }
        continue;
      }
      const parent = node.parentElement;
      const words = node.textContent.replace(/\s+/g, " ");
      if (parent.closest(skip) || parent.closest("div.tt-alt-only") || (!words.trim() && !line) || unseen(parent)) continue;
      let own = parent;
      while (own !== body && (own.matches(inline) || getComputedStyle(own).display.startsWith("inline"))) own = own.parentElement;
      if (own !== block) {
        block = own;
        line = [];
        lines.push(line);
      }
      const run = [words, getComputedStyle(parent).color];
      if (parent.closest(".tt-mod-range")) run.push(true);
      line.push(run);
    }
    const said = (l) => (l ? l.map((run) => run[0]).join("") : "");
    const kept = lines.filter((l) => !l || (said(l).trim() && !/right-click to change|press space to pin|hold alt|^\s*\(not calculated\)\s*$/i.test(said(l))));
    const tidy = kept.filter((l, at) => l || (at > 0 && at < kept.length - 1 && kept[at - 1]));
    /* Each modifier with the group the card puts it in and its badge. */
    const mods = [...body.querySelectorAll(".tt-modrow")].flatMap((row) => {
      const group = row.closest('[data-testid$="-group"]')?.dataset.testid?.match(/^tt-([a-z]+)-group/)?.[1] ?? "other";
      const mark = row.querySelector('[data-testid="tt-mod-badge"]')?.textContent.trim() ?? "";
      /* One line for each thing a hybrid gives, the later ones marked. */
      return [...row.querySelectorAll("p")].map((said, n) => {
        const text = said.cloneNode(true);
        for (const extra of text.querySelectorAll(".sr-only")) extra.remove();
        return {
          group, mark,
          /* A fractured modifier is told only by the color of its words. */
          origin: ["desecrated", "fractured"].find((kind) => row.hasAttribute(`data-${kind}`))
            ?? (getComputedStyle(said).color === "rgb(162, 145, 96)" ? "fractured" : ""),
          ...(n ? { more: true } : {}),
          text: text.textContent.replace(/\s+/g, " ").trim(),
        };
      });
    });
    return {
      mods,
      title: titles.map((t) => t.textContent.trim()),
      color: titles.length ? getComputedStyle(titles[0]).color : null,
      lines: tidy,
    };
  };

  /* Hovering brings up a tooltip. */
  const fire = (node, types) => {
    const box = node.getBoundingClientRect();
    for (const type of types) {
      const Kind = type.startsWith("pointer") ? PointerEvent : MouseEvent;
      node.dispatchEvent(new Kind(type, { bubbles: true, composed: true, pointerType: "mouse", clientX: box.x + 5, clientY: box.y + 5 }));
    }
  };
  /* The Lineage supports among the build's gems; `arg` lists their names. */
  if (step === "gems") {
    const wanted = new Set(arg);
    const any = () => document.querySelector("[data-gem-line]");
    const skills = () => document.querySelector('[data-testid="ws-tab-skills"]') ?? tab("skills");
    let back = null;
    if (!any() && skills()) {
      back = skills().closest('[role="tablist"]')?.querySelector('[role="tab"][aria-selected="true"]') ?? null;
      skills().click();
      await waitFor(any, 4000);
    }
    const gems = new Map();
    for (const line of document.querySelectorAll('[data-gem-line][data-support="true"]')) {
      const name = line.querySelector("[data-gem-name]")?.textContent.trim();
      if (!name || !wanted.has(name.toLowerCase()) || gems.has(name)) continue;
      const trigger = line.querySelector("[data-tooltip-trigger]") ?? line;
      /* Gem tooltips share one frame, so it is known by the gem it names. */
      const shown = () => [...document.querySelectorAll(".tt-gem-tooltip")]
        .find((f) => f.querySelector(".tt-title")?.textContent.trim() === name);
      /* One that comes up without its text is asked for again. */
      let card = null;
      for (let attempt = 0; attempt < 2 && !card?.lines.length; attempt++) {
        fire(trigger, ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"]);
        trigger.focus?.();
        /* A gem's tooltip arrives first and fills in after. */
        await waitFor(() => shown() && !/Loading gem details/i.test(shown().textContent), 6000);
        card = readCard(shown());
        fire(trigger, ["pointerout", "pointerleave", "mouseout", "mouseleave"]);
        trigger.blur?.();
        await waitFor(() => !shown(), 800);
      }
      const image = line.querySelector("img")?.src;
      gems.set(name, { name, card, art: image ? (await thumbnail(image, 64)) ?? image : null });
    }
    back?.click();
    return { gems: [...gems.values()] };
  }

  const { slot, name, doll, art: picture, set, show } = arg;
  if (show) await showSet(show);
  const row = () => (doll ? summary(doll) : rows().find((r) => slotOf(r) === slot));
  const button = () => document.querySelector('[data-testid="inspector-item-copy"]');
  const clipboard = navigator.clipboard;
  const write = clipboard.writeText;
  let copied = null;
  clipboard.writeText = async (text) => { copied = text; document.body.toggleAttribute("data-ph-copied"); };
  try {
    for (let attempt = 0; attempt < 5 && row() && !copied?.includes(name); attempt++) {
      row().click();
      await waitFor(button, 1000);
      /* Two weapons can share a name, so let the panel catch up. */
      await new Promise((resolve) => setTimeout(resolve, 150));
      button()?.click();
      await waitFor(() => copied?.includes(name), 600);
    }
  } finally {
    clipboard.writeText = write;
    document.body.removeAttribute("data-ph-copied");
  }
  if (!copied?.includes(name)) return { item: null };
  /* The item's class is shown on its card but isn't in the copied text. */
  let card = button();
  while (card && !/: Item Level/i.test(card.textContent)) card = card.parentElement;
  const cls = [...(card?.querySelectorAll("div, span, p") ?? [])]
    .map((n) => n.textContent.trim().match(/^([A-Za-z ]+): Item Level/i)?.[1])
    .filter(Boolean).sort((a, b) => a.length - b.length)[0] ?? null;
  let holder = button();
  while (holder && !holder.querySelector(".tt-frame")) holder = holder.parentElement;
  const info = readCard(holder?.querySelector(".tt-frame"));

  /* Each socket's rune or core, with the tooltip hovering it brings up. */
  const sockets = [];
  const place = doll ? document.querySelector(`[data-testid="${doll}"]`) : document.querySelector(`[data-testid="gear-slot-${slot}"]`);
  const own = slot.replace(/^Squire /, "");
  for (const socket of place?.parentElement?.querySelectorAll(`[data-testid^="gear-poe2-socket-${own}-"]`) ?? []) {
    /* Solved Exile marks a filled socket. One it holds no data on is named but
       has no picture. */
    if (!socket.hasAttribute("data-filled")) {
      sockets.push({ name: null });
      continue;
    }
    const image = socket.querySelector("img");
    const before = new Set(document.querySelectorAll(".tt-frame"));
    const shown = () => [...document.querySelectorAll(".tt-frame")].find((f) => !before.has(f));
    fire(socket, ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"]);
    socket.focus?.();
    await waitFor(shown, 1000);
    sockets.push({
      name: socket.getAttribute("aria-label")?.split(". Click")[0] || "Socketable",
      family: socket.dataset.family?.toLowerCase(),
      art: image ? await thumbnail(image.src, 64) : null,
      card: readCard(shown()),
    });
    fire(socket, ["pointerout", "pointerleave", "mouseout", "mouseleave"]);
    socket.blur?.();
    await waitFor(() => !shown(), 800);
  }
  const large = picture ? await thumbnail(picture, 220) : null;
  return { item: { slot, name, cls, text: copied, art: large, set, card: info, sockets } };
}

/* Runs inside the Solved Exile page: the page is dimmed and the progress set in
   the middle of it, and the person's clicks, keys and scrolling are held off so
   the read isn't disturbed. The reader's own events are scripted, so they pass.
   A popup of the site's own, other than the ones the reader answers, is the
   person's to deal with: it is left clear inside a red border with a bubble
   pointing at it, it alone takes input, and this returns true until it has gone.
   The eye at the top right minimizes the cover and lets the page be used.
   It all goes when the read ends, or by itself if nothing is heard for a while. */
function paintPull(stage, done, total, accent, back, words) {
  const HELD = ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "auxclick",
    "contextmenu", "keydown", "keyup", "keypress", "wheel", "touchstart", "touchmove",
    "beforeinput", "paste", "dragenter", "dragover", "drop"];
  const DIM = "rgba(0,0,0,0.65)";
  const RED = "#e5484d";
  const clear = () => {
    clearTimeout(window.phPullTimer);
    for (const type of HELD) if (window.phPullHold) window.removeEventListener(type, window.phPullHold, true);
    window.phPullWatch?.disconnect();
    window.phPullHold = window.phPullWatch = window.phPullStand = window.phPullPopup = null;
    window.phPullSmall = window.phPullCancel = false;
    document.getElementById("ph-pull")?.remove();
  };
  if (!stage) {
    const cancelled = window.phPullCancel;
    clear();
    return cancelled ? "cancel" : undefined;
  }
  const make = (tag, css, parent) => {
    const node = document.createElement(tag);
    node.style.cssText = css;
    parent.append(node);
    return node;
  };
  let veil = document.getElementById("ph-pull");
  if (!veil) {
    clear();
    veil = make("div", "position:fixed;inset:0;z-index:2147483647;display:flex;justify-content:center;", document.body);
    veil.id = "ph-pull";
    const box = make("div", "position:relative;z-index:1;height:max-content;width:420px;max-width:90vw;box-sizing:border-box;" +
      "padding:22px 26px;border-radius:10px;background:rgba(12,12,14,0.96);color:#f3eee0;" +
      "font:15px/1.5 system-ui,sans-serif;text-align:center;box-shadow:0 8px 40px rgba(0,0,0,0.7);", veil);
    box.setAttribute("role", "status");
    make("div", "font-weight:600;font-size:18px;", box).textContent = "Pulling items for Trade Helper";
    make("div", "margin:6px 0 14px;", box);
    make("div", "height:100%;width:0;transition:width 0.25s;", make("div", "height:10px;border-radius:5px;overflow:hidden;background:rgba(255,255,255,0.14);", box));
    make("div", "margin-top:12px;font-size:12px;opacity:0.7;", box);

    const controls = make("div", "position:fixed;top:12px;right:12px;z-index:2;display:flex;gap:8px;", veil);
    const look = "display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:8px;" +
      "border:1px solid rgba(255,255,255,0.3);background:rgba(12,12,14,0.96);" +
      "color:#f3eee0;font:13px/1 system-ui,sans-serif;cursor:pointer;pointer-events:auto;";
    const eye = make("button", look, controls);
    eye.type = "button";
    eye.dataset.phEye = "";
    const draw = (tag, attributes, parent) => {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
      parent.append(node);
      return node;
    };
    const icon = draw("svg", { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": 2 }, eye);
    draw("path", { d: "M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" }, icon);
    draw("circle", { cx: 12, cy: 12, r: 3 }, icon);
    make("span", "", eye);
    eye.addEventListener("click", () => {
      window.phPullSmall = !window.phPullSmall;
      window.phPullStand?.();
    });

    /* The read stops at the step it is on, and the build's view is put back. */
    const cancel = make("button", look, controls);
    cancel.type = "button";
    cancel.dataset.phCancel = "";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      window.phPullCancel = true;
      cancel.disabled = true;
      cancel.textContent = "Cancelling…";
    });

    window.phPullHold = (event) => {
      if (!event.isTrusted || window.phPullSmall) return;
      const at = event.target instanceof Element ? event.target : null;
      if (at?.closest("[data-ph-eye], [data-ph-cancel]")) return;
      /* The popup, and any list it drops outside itself, takes input. */
      const popup = window.phPullPopup;
      if (popup && at && (popup.contains(at) || at.closest('[role="listbox"], [role="menu"]'))) return;
      /* Reloading and leaving the tab stay with the person. */
      if (event.key && (/^F\d+$/.test(event.key) || ((event.ctrlKey || event.metaKey) && /^(r|w|t|l|tab)$/i.test(event.key)))) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    for (const type of HELD) window.addEventListener(type, window.phPullHold, { capture: true, passive: false });
    document.activeElement?.blur?.();

    const shown = (node) => node.getClientRects().length && getComputedStyle(node).visibility !== "hidden";
    /* A red border round the popup, dark everywhere else unless minimized. */
    const point = (popup, dim) => {
      const mark = (css) => {
        const node = make("div", "position:fixed;box-sizing:border-box;pointer-events:none;" + css, veil);
        node.dataset.phPoint = "";
        return node;
      };
      const frame = popup.getBoundingClientRect();
      mark(`left:${frame.left - 3}px;top:${frame.top - 3}px;width:${frame.width + 6}px;height:${frame.height + 6}px;` +
        `border:3px solid ${RED};border-radius:8px;box-shadow:${dim ? `0 0 0 200vmax ${DIM}` : `0 0 14px ${RED}`};`);
      const field = [...popup.querySelectorAll('input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea, select')].find(shown);
      const aim = (field ?? popup).getBoundingClientRect();
      /* The bubble sits beside the popup, hiding none of it, or above it when
         neither side has the room. */
      const side = frame.left > 330 ? "left" : window.innerWidth - frame.right > 330 ? "right" : "above";
      const level = aim.top + aim.height / 2;
      const place = side === "left" ? `right:${window.innerWidth - frame.left + 18}px;top:${level}px;transform:translateY(-50%);`
        : side === "right" ? `left:${frame.right + 18}px;top:${level}px;transform:translateY(-50%);`
        : `left:${window.innerWidth / 2}px;bottom:${Math.min(window.innerHeight - frame.top + 18, window.innerHeight - 44)}px;transform:translateX(-50%);`;
      const reading = veil.dataset.phNote ? "" : " reading";
      const bubble = mark(`${place}white-space:nowrap;padding:8px 14px;border-radius:8px;background:${RED};` +
        "color:#fff;font:600 14px/1.3 system-ui,sans-serif;");
      bubble.textContent = (field ? "Fill this in to carry on" : "Address this popup to carry on") + reading;
      const tip = side === "left" ? "left:100%;top:50%;transform:translateY(-50%);border-left"
        : side === "right" ? "right:100%;top:50%;transform:translateY(-50%);border-right"
        : "top:100%;left:50%;transform:translateX(-50%);border-top";
      const edges = side === "above" ? ["left", "right"] : ["top", "bottom"];
      make("div", `position:absolute;${tip}:12px solid ${RED};` +
        edges.map((edge) => `border-${edge}:9px solid transparent;`).join(""), bubble);
    };
    window.phPullStand = () => {
      /* The builds list and the unsaved-changes question are the reader's own.
         The last of the rest in the page is the one on top. A job's cover
         waits on nobody: the dialogs up then are the ones it is filling. */
      const popup = veil.dataset.phNote ? null : [...document.querySelectorAll('.se-modal-panel, [role="dialog"], [role="alertdialog"], dialog[open]')]
        .filter((d) => shown(d) && !d.querySelector('[class*="_newBtn"]') && !d.textContent.includes("Unsaved changes"))
        .pop() ?? null;
      const small = Boolean(window.phPullSmall);
      const covering = !popup && !small;
      window.phPullPopup = popup;
      veil.querySelectorAll("[data-ph-point]").forEach((node) => node.remove());
      /* The progress goes to whichever end of the page the popup leaves clear,
         and out of sight if neither is. */
      box.style.display = small ? "none" : "";
      const frame = popup?.getBoundingClientRect();
      const room = box.offsetHeight + 24;
      const end = !frame || frame.top >= room ? "flex-start"
        : window.innerHeight - frame.bottom >= room ? "flex-end" : null;
      Object.assign(veil.style, {
        alignItems: popup ? end ?? "flex-start" : "center",
        background: covering ? DIM : "transparent",
        pointerEvents: covering ? "" : "none",
        cursor: covering ? "progress" : ""
      });
      Object.assign(box.style, { display: small || (popup && !end) ? "none" : "", margin: popup ? "12px 0" : "" });
      box.lastChild.textContent = (popup ? `Answer the popup to carry on${veil.dataset.phNote ? "" : " reading"}.`
        : veil.dataset.phNote || "This page is paused until the items are read.") +
        (veil.dataset.phBack ? " When it's done, this goes back to the trade window." : "");
      eye.lastChild.textContent = small ? box.children[1].textContent : "";
      eye.title = small ? "Show the progress" : "Hide the cover and use the page";
      eye.setAttribute("aria-label", eye.title);
      if (popup) point(popup, !small);
    };
    window.phPullWatch = new MutationObserver((changes) => {
      if (changes.some((change) => !veil.contains(change.target))) window.phPullStand?.();
    });
    window.phPullWatch.observe(document.body, { childList: true, subtree: true, attributes: true });
  }
  clearTimeout(window.phPullTimer);
  window.phPullTimer = setTimeout(clear, 90000);
  if (window.phPullCancel) return "cancel";
  document.getElementById("ph-end")?.remove();
  const box = veil.firstChild;
  box.style.border = `1px solid ${accent}`;
  box.children[0].textContent = words?.title ?? "Pulling items for Trade Helper";
  box.children[1].textContent = stage;
  const fill = box.children[2].firstChild;
  fill.style.background = accent;
  if (!words) fill.style.width = `${total ? Math.round((done / total) * 100) : 0}%`;
  else if (!fill.dataset.sweeping) {
    /* There are no steps to count, so the bar sweeps to show it is still going. */
    fill.dataset.sweeping = "yes";
    fill.style.width = "40%";
    fill.animate?.([{ transform: "translateX(-100%)" }, { transform: "translateX(250%)" }], { duration: 1200, iterations: Infinity });
  }
  veil.dataset.phNote = words?.note ?? "";
  /* Its steps can't be stopped part way, so it offers no Cancel. */
  if (words) veil.querySelector("[data-ph-cancel]")?.remove();
  veil.dataset.phBack = back ? "yes" : "";
  window.phPullStand?.();
  return Boolean(window.phPullPopup);
}

/* Runs inside Solved Exile, in the extension's own world so its buttons can
   answer: how a job there ended, said on the page where it ran. It holds
   nothing and covers nothing, and a success takes itself away. */
function paintEnd(title, message, accent, actions) {
  document.getElementById("ph-end")?.remove();
  const make = (tag, css, parent) => {
    const node = document.createElement(tag);
    node.style.cssText = css;
    parent.append(node);
    return node;
  };
  const wrap = make("div", "position:fixed;left:50%;top:18%;transform:translateX(-50%);z-index:2147483647;", document.body);
  wrap.id = "ph-end";
  const box = make("div", "width:420px;max-width:90vw;box-sizing:border-box;padding:20px 26px;border-radius:10px;" +
    `background:rgba(12,12,14,0.97);color:#f3eee0;border:1px solid ${accent};` +
    "font:15px/1.5 system-ui,sans-serif;text-align:center;box-shadow:0 8px 40px rgba(0,0,0,0.7);", wrap);
  box.setAttribute("role", "status");
  make("div", "font-weight:600;font-size:18px;", box).textContent = title;
  if (message) make("div", "margin-top:6px;", box).textContent = message;
  if (!actions) {
    setTimeout(() => wrap.remove(), 3500);
    return;
  }
  const row = make("div", "display:flex;gap:10px;justify-content:center;margin-top:14px;", box);
  for (const { label, retry } of [...actions, { label: "Close" }]) {
    const button = make("button", "padding:8px 14px;border-radius:8px;cursor:pointer;color:#f3eee0;" +
      `background:rgba(12,12,14,0.96);font:13px/1 system-ui,sans-serif;border:1px solid ${retry ? accent : "rgba(255,255,255,0.3)"};`, row);
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", (event) => {
      if (!event.isTrusted) return;
      wrap.remove();
      if (retry) (globalThis.browser ?? globalThis.chrome).runtime.sendMessage({ type: "SOLVED_RETRY", retry });
    });
  }
}

const accentOf = async () => {
  const { phTheme } = await browserAPI.storage.local.get("phTheme");
  return /^#[0-9a-f]{6}$/i.test(phTheme?.accent ?? "") ? phTheme.accent : "#d4af5a";
};

/* A job that drives Solved Exile: the page there is covered with the step it is
   on until it ends, for whoever is watching or comes to look. */
async function covered(tab, title, stage, run, tell = () => {}) {
  const accent = await accentOf();
  const words = { title, note: "This page is paused until it's done." };
  let current = stage;
  let over = false;
  const paint = () => over || runInTab(tab, paintPull, [current, 0, 0, accent, false, words]).catch(() => {});
  await paint();
  /* A long step is repainted too, or the cover would take itself away. */
  const beat = setInterval(paint, 15000);
  try {
    return await run((next) => { current = next; tell(next); paint(); });
  } finally {
    over = true;
    clearInterval(beat);
    await runInTab(tab, paintPull, [null]).catch(() => {});
  }
}

/* How such a job ended, where it ran, with the way on if it failed. */
async function sayEnd(tab, action, build, result, sender) {
  if (result.cancelled) return;
  /* A choice between builds of one name is made on the trade page, which asks
     when it is the one waiting. A retry from here has nobody waiting there. */
  if (result.choose && sender?.tab?.url) {
    await browserAPI.tabs.update(sender.tab.id, { active: true }).catch(() => {});
    return;
  }
  const name = result.name ?? build?.name;
  const again = (save) => ({ action, build: build ?? null, save, page: sender?.tab?.id });
  const [title, message, actions] = result.choose
    ? ["Which build?", "More than one has this name. Press it again on the trade page to choose.", []]
    : result.unsaved
    ? [`“${result.unsaved}” has unsaved changes`, "Save them to carry on.", [{ label: "Save and open", retry: again(true) }]]
    : result.error
      ? [{ open: "Couldn't open the build", add: "Couldn't add the build", new: "Couldn't start a build" }[action],
        result.error, [{ label: "Try again", retry: again(false) }]]
      : [action === "new" ? "New build ready" : `${action === "add" ? "Added" : "Opened"} ${name ? `“${name}”` : "the build"} ✓`,
        result.again ? "It was gone from Solved Exile, so it was added again." : "", null];
  const accent = await accentOf();
  await browserAPI.scripting.executeScript({ target: { tabId: tab.id }, func: paintEnd, args: [title, message, accent, actions] })
    .catch((err) => LOG("end of job not shown:", err));
}

/* `tell` reports each step to whoever asked, and the cover on Solved Exile
   shows the same to whoever is looking there. */
async function readGear(tab, build, save, tell, stopped = () => false) {
  const accent = await accentOf();
  let done = 0;
  let total = 0;
  let quit = false; // Cancel was pressed on the cover
  const paint = async (stage) => {
    const shown = await runInTab(tab, paintPull, [stage, done, total, accent, away?.solved === tab.id]).catch(() => false);
    if (shown === "cancel") quit = true;
    return shown;
  };
  let current = "";
  let stuck = false;
  let held = 0; // seconds spent waiting on popups, over the whole read
  /* Reports the step, then holds the read while the site waits on an answer,
     bringing its tab forward. Says whether it had to. */
  const say = async (stage) => {
    current = stage;
    tell(stage, done, total);
    let waited = 0;
    while (!stuck && !stopped() && (await paint(stage)) === true && !quit) {
      if (!waited++) {
        tell("Answer the popup in Solved Exile to carry on", done, total);
        /* Brought forward from another tab, which is gone back to afterwards. */
        const [front] = await browserAPI.tabs.query({ active: true, lastFocusedWindow: true });
        if (!away && front && front.id !== tab.id) away = { page: front, solved: tab.id };
        await browserAPI.tabs.update(tab.id, { active: true }).catch(() => {});
        await browserAPI.windows.update(tab.windowId, { focused: true }).catch(() => {});
      }
      /* Given up short of the browser's five-minute limit on one job. */
      if (++held > 240) stuck = true;
      else await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    if (waited) tell(stage, done, total);
    return waited > 0;
  };
  /* Why the read should go no further, if it shouldn't. */
  const halted = () => (quit || stopped() ? { cancelled: true }
    : stuck ? { error: "Answer the popup in Solved Exile, then try again.", show: true } : null);
  /* A long step is repainted too, or the cover would take itself away. */
  const beat = setInterval(() => current && paint(current), 15000);
  let result;
  try {
    result = await pullGear(tab, build, save, say, (at, of) => { done = at; total = of; }, halted);
  } finally {
    clearInterval(beat);
    await paint(null);
  }
  return quit ? { cancelled: true } : result;
}

/* Solved Exile can keep a pasted build code's own header lines among an item's
   modifiers, counting one of them as an implicit. They are dropped from what is
   read, and from that count. */
const CODE_LINE = /^(Base Type Id|Armour|Evasion|Energy Shield|Runic Ward|Spirit|Item Level|Quality|LevelReq|Implicits):/;
function withoutCodeLines(item) {
  const lines = String(item.text).split("\n");
  const first = lines.findIndex((line) => /^Implicits: \d+/.test(line));
  if (first < 0) return item;
  let count = Number(lines[first].match(/\d+/)[0]);
  let counted = count;
  const header = lines.slice(0, first);
  const moved = [];
  const kept = lines.slice(first + 1).filter((line) => {
    if (/^-{4,}/.test(line)) return true;
    const stray = CODE_LINE.test(line);
    if (counted-- > 0 && stray) count -= 1;
    /* A figure the header lacks moves up to it. */
    const name = stray && line.match(/^(Item Level|Quality|LevelReq):/)?.[1];
    if (name && !header.some((l) => new RegExp("^" + name + "\\b").test(l))) moved.push(line.replace(/\s*\(not calculated\)/i, ""));
    return !stray;
  });
  if (kept.length === lines.length - first - 1) return item;
  const text = [...header, ...moved, lines[first].replace(/\d+/, count), ...kept].join("\n");
  /* A figure in the header reads the same; only the stray copy is marked as
     not calculated. */
  const stray = (line) => {
    const said = line ? line.map((run) => run[0]).join("").trim() : "";
    return CODE_LINE.test(said) && /not calculated/i.test(said);
  };
  const card = item.card && { ...item.card,
    lines: item.card.lines.filter((line) => !stray(line)),
    ...(item.card.mods ? { mods: item.card.mods.filter((mod) => !CODE_LINE.test(mod.text)) } : {}) };
  return { ...item, text, card };
}

async function pullGear(tab, build, save, say, count, halted) {
  let why;
  /* A step a popup spoiled is run again once the popup has been answered. */
  const step = async (stage, run, failed) => {
    await say(stage);
    if ((why = halted())) return null;
    let result = await run();
    if (failed(result)) {
      await say(stage);
      if (!(why = halted())) result = await run();
    }
    return result;
  };
  const opened = await step("Opening the build in Solved Exile",
    () => switchBuild(tab, "open", build, save), (r) => r.error);
  if (why) return why;
  if (opened.error) return opened;
  await say("Finding equipped items");
  if ((why = halted())) return why;
  let start = await runInTab(tab, readEquipped, ["start", null]);
  const items = [];
  try {
    if (start.error && await say("Finding equipped items") && !(why = halted())) {
      /* The view to go back to is the one from before the first try. */
      const { before } = start;
      start = await runInTab(tab, readEquipped, ["start", null]);
      if (before) {
        start.before = { ...start.before, view: before.view, doll: before.doll || start.before?.doll,
          folded: before.folded || start.before?.folded, panelTab: before.panelTab ?? start.before?.panelTab };
      }
    }
    if (why) return why;
    if (start.error) return { error: start.error };
    for (const [at, slot] of start.slots.entries()) {
      count(at, start.slots.length);
      const read = await step(`Reading ${slot.name} (${at + 1} of ${start.slots.length})`,
        () => runInTab(tab, readEquipped, ["item", slot]), (r) => r.error || !r.item);
      if (why) return why;
      if (read.error) return { error: read.error };
      if (read.item) {
        await describeSockets(read.item.sockets);
        items.push(withoutCodeLines(read.item));
      }
    }
  } finally {
    await runInTab(tab, readEquipped, ["end", start.before ?? null]).catch(() => {});
  }
  /* poe.ninja's list is what tells a Lineage support from any other. */
  count(1, 1);
  await say("Looking for Lineage supports");
  if ((why = halted())) return why;
  const exchange = await getSocketablePrices().catch(() => null);
  const lineage = (exchange?.items ?? []).filter((i) => i.kind === "LineageSupportGems").map((i) => i.name.toLowerCase());
  if (lineage.length) {
    const look = () => runInTab(tab, readEquipped, ["gems", lineage]);
    let { gems = [] } = await look();
    if (await say("Looking for Lineage supports")) ({ gems = [] } = await look());
    if ((why = halted())) return why;
    items.push(...gems.map((gem, at) => ({
      slot: `Lineage ${at + 1}`, cls: "Support Gem", text: gem.name, sockets: [], gem: true, ...gem,
    })));
  }
  const { character } = await runInTab(tab, readOpenBuild, []);
  if (character) {
    const { characterSynced = {} } = await browserAPI.storage.local.get("characterSynced");
    const key = build.id ?? `${build.name}|${build.level ?? ""}`;
    await browserAPI.storage.local.set({ characterSynced: { ...characterSynced, [key]: character } });
  }
  return { items };
}

const SOLVED_URL = "https://app.solvedexile.com/poe2";

const runInTab = async (tab, func, args) => {
  const [{ result }] = await browserAPI.scripting.executeScript({
    target: { tabId: tab.id }, world: "MAIN", func, args,
  });
  /* Something in the page needs the user, so bring it to the front. */
  if (result?.show) await browserAPI.tabs.update(tab.id, { active: true });
  return result ?? { error: "Couldn't read Solved Exile." };
};

function loaded(tabId) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      browserAPI.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };
    const onUpdated = (id, change) => id === tabId && change.status === "complete" && done();
    const timer = setTimeout(done, 30000);
    browserAPI.tabs.onUpdated.addListener(onUpdated);
    browserAPI.tabs.get(tabId).then((tab) => tab.status === "complete" && done());
  });
}

/* The most recently used Solved Exile tab, opening one if there is none.
   `show` brings it to the front. */
async function solvedTab(show) {
  const tabs = await browserAPI.tabs.query({ url: `${SOLVED_URL}*` });
  let tab = tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
  const opened = !tab;
  if (opened) tab = await browserAPI.tabs.create({ url: SOLVED_URL, active: show });
  else if (tab.discarded) await browserAPI.tabs.reload(tab.id);
  if (!opened && show) {
    await browserAPI.tabs.update(tab.id, { active: true });
    await browserAPI.windows.update(tab.windowId, { focused: true });
  }
  if (opened || tab.discarded) await loaded(tab.id);
  return { tab, opened };
}

const switchBuild = (tab, action, build, save) =>
  runInTab(tab, useBuild, [action, build ?? null, save ?? false]);

/* Reports each step of a job to the page that asked for it. */
const teller = (sender, job) => (stage) => {
  if (sender?.tab && job) browserAPI.tabs.sendMessage(sender.tab.id, { type: "SOLVED_PROGRESS", job, stage }).catch(() => {});
};

/* Runs inside the Solved Exile page. Which build the tab has open, read
   without opening or changing anything. */
function readOpenBuild() {
  /* With no build loaded the title bar holds only the "Builds" button. */
  const name = document.querySelector(".desk-tb-name")?.textContent.trim().replace(/^Builds$/, "") || null;
  /* The app's own note of its active build can still be of the one before,
     so it counts only for the build whose name is on show. */
  let id = null;
  try {
    const active = JSON.parse(sessionStorage.getItem("solved_exile_poe2_active_build"));
    if (active?.id && (!active.name || !name || active.name === name)) id = active.id;
  } catch { /* none */ }
  const door = document.querySelector(".desk-tb-door");
  return {
    id,
    name,
    level: Number((document.querySelector(".desk-char") ?? door?.closest('[class*="identity"]'))?.textContent.match(/Lv\s*(\d+)/)?.[1]) || null,
    unsaved: Boolean(document.querySelector('.desk-tb-save:not([aria-disabled="true"])')),
    /* A build taken from the game account names its character on the button
       that syncs it. */
    character: document.querySelector(".desk-char-sync")?.getAttribute("aria-label")?.match(/^Sync (\S+)$/)?.[1] ?? null,
  };
}

/* Never opens or wakes a tab: the answer is only about what is there. */
async function solvedStatus() {
  const tabs = await browserAPI.tabs.query({ url: `${SOLVED_URL}*` });
  const tab = tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))[0];
  if (!tab) return { closed: true };
  if (tab.discarded) return { asleep: true };
  let timer;
  const result = await Promise.race([
    runInTab(tab, readOpenBuild, []),
    new Promise((resolve) => { timer = setTimeout(() => resolve({ asleep: true }), 5000); }),
  ]);
  clearTimeout(timer);
  return result;
}

/* `build` is the one linked to the search's folder, if any. Without one the
   item goes to whichever build is open. */
async function sendToSolvedExile({ text, build, save, job }, sender) {
  const tell = teller(sender, job);
  tell("Opening the build in Solved Exile");
  const { tab, opened } = await solvedTab(false);
  if (!build && opened) {
    await browserAPI.tabs.update(tab.id, { active: true });
    return { error: "Open your build in Solved Exile, then click again.", show: true };
  }
  const result = await covered(tab, "Adding an item from Trade Helper", "Working…", async (say) => {
    let again = false;
    if (build) {
      const there = await inSolved(tab, build, say);
      if (there.error) return there;
      const used = await switchBuild(tab, "open", there.build, save);
      if (used.error) return used;
      again = Boolean(there.again);
    }
    say("Adding the item to the build");
    const added = await runInTab(tab, pasteIntoBuild, [text]);
    return again ? { ...added, again } : added;
  }, tell).catch(() => ({ error: "Couldn't reach the Solved Exile tab." }));
  const ended = result.error ? ["Couldn't add the item", result.error]
    : ["Item added ✓", result.unsaved ? "Save the build in Solved Exile to keep it." : ""];
  await browserAPI.scripting.executeScript({ target: { tabId: tab.id }, func: paintEnd,
    args: [...ended, await accentOf(), result.error ? [] : null] })
    .catch((err) => LOG("end of job not shown:", err));
  return result;
}

async function solvedBuilds({ action, build, save, job }, sender, stopped) {
  const { tab } = await solvedTab(["add", "open", "new", "show"].includes(action));
  if (action === "show") return {};
  if (action === "list") {
    /* The copy made for a build held here is that build, not another one. */
    const remote = await remoteCopies();
    /* A build since removed from the panel is offered again. */
    const { solvedHiddenBuilds: hidden = [] } = await browserAPI.storage.local.get("solvedHiddenBuilds");
    const copies = Object.entries(remote).filter(([local]) => !hidden.some((h) => h.id === local))
      .map(([, r]) => r.build.id).filter(Boolean);
    const result = await switchBuild(tab, action);
    return result.builds ? { ...result, builds: result.builds.filter((b) => !copies.includes(b.id)) } : result;
  }
  const tell = teller(sender, job);
  const run = (say) => buildJob(tab, action, build, save, say, stopped);
  const heading = { open: "Opening in Solved Exile", add: "Adding to Solved Exile", new: "Starting a build in Solved Exile" }[action];
  if (!heading) return run(tell);
  const result = await covered(tab, heading, build?.name ? `“${build.name}”` : "Working…", run, tell)
    .catch(() => ({ error: "Couldn't reach the Solved Exile tab." }));
  /* Canceled once the build was already being opened: nothing is said of it, and
     the page that asked looks at what is open now. */
  if (stopped?.()) return { cancelled: true };
  await sayEnd(tab, action, build, result, sender);
  return result;
}

async function buildJob(tab, action, build, save, tell, stopped) {
  if (!build) return switchBuild(tab, action, build, save);
  /* Reading gear never puts a build into Solved Exile. */
  if (action === "gear" && isLocal(build)) {
    const remote = await remoteCopies();
    const have = remote[build.id];
    if (!have || have.stale) return { error: "This build isn't in Solved Exile yet. “Add to Solved Exile” puts it there." };
    const { builds, complete } = await switchBuild(tab, "list");
    if (complete && builds.length && !builds.some((b) => b.id === have.build.id)) {
      const { [build.id]: _gone, ...rest } = remote;
      const { savedListings = [] } = await browserAPI.storage.local.get("savedListings");
      for (const l of savedListings) if (l.stashedIn) l.stashedIn = l.stashedIn.filter((k) => k !== build.id);
      await browserAPI.storage.local.set({ [REMOTE_KEY]: rest, savedListings });
      return { error: `“${build.name}” was deleted in Solved Exile. “Add to Solved Exile” puts it back.` };
    }
  }
  const there = await inSolved(tab, build, tell);
  if (there.error) return there;
  if (action === "add") return there.again ? { again: true } : {};
  if (action === "gear") return readGear(tab, there.build, save, tell, stopped);
  /* The last point at which nothing in Solved Exile has been changed. */
  if (stopped?.()) return { cancelled: true };
  const result = await switchBuild(tab, action, there.build, save);
  /* The panel goes on knowing the build by its own name. */
  return isLocal(build) && result.id !== undefined
    ? { ...result, id: build.id, name: build.name, level: build.level, again: there.again } : result;
}

/* Jobs run with Solved Exile in the background. Chrome slows a tab nobody is
   looking at, so the page that asked can choose to watch it, and is returned
   to afterwards. */
let away = null; // { page: tab to go back to, solved: Solved Exile's tab id }
let waiting = 0; // jobs queued or running

async function goTo(sender) {
  const { tab } = await solvedTab(true);
  away = { page: sender.tab, solved: tab.id };
}

/* Once everything queued is done, unless the user has since moved on or there
   is something in Solved Exile for them to do. */
async function comeBack(result) {
  if (!away || (waiting && !result?.show)) return;
  const { page, solved } = away;
  away = null;
  if (result?.show || !(await browserAPI.tabs.get(solved)).active) return;
  await browserAPI.tabs.update(page.id, { active: true });
  await browserAPI.windows.update(page.windowId, { focused: true });
}

/* -------------------------------------------------------------------------
   Craft of Exile
   ------------------------------------------------------------------------- */

const CRAFT_URL = "https://beta.craftofexile.com/";

/* Runs inside the Craft of Exile page, so it is self-contained. Opens the
   item in the emulator, on the crafting page, with the site's own importer. */
async function importIntoEmulator(text) {
  const shown = (selector, label) => [...document.querySelectorAll(selector)]
    .find((n) => n.getClientRects().length && (!label || n.textContent.trim() === label));
  const waitFor = async (find, ms = 10000) => {
    for (const end = Date.now() + ms; Date.now() < end;) {
      const found = find();
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return null;
  };
  const failed = { error: "Couldn't import into Craft of Exile. The item is on your clipboard: paste it into Import an item." };

  const importButton = () => shown('button[onclick="Calculator.import()"]');
  const leaveSimulator = () => shown('button[onclick="Simulator.hide()"]');
  await waitFor(() => importButton() || leaveSimulator(), 20000);
  if (!importButton()) leaveSimulator()?.click();
  (await waitFor(importButton))?.click();
  const input = await waitFor(() => shown("#importerInput"));
  if (!input) return failed;
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  (await waitFor(() => shown("#importerZone .importCommitButton")))?.click();
  if (await waitFor(() => !shown("#importerInput"), 5000)) return {};
  const errors = shown("#importerZone .errors .list")?.textContent.replace(/\s+/g, " ").trim();
  return errors ? { error: `Craft of Exile: ${errors}` } : failed;
}

async function craftItem({ text }) {
  const [open] = await browserAPI.tabs.query({ url: `${CRAFT_URL}*` });
  const tab = open ?? await browserAPI.tabs.create({ url: `${CRAFT_URL}?game=poe2` });
  if (open) {
    await browserAPI.tabs.update(open.id, { active: true });
    await browserAPI.windows.update(open.windowId, { focused: true });
  } else await loaded(tab.id);
  return runInTab(tab, importIntoEmulator, [text]);
}

browserAPI.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "CRAFT_ITEM") return;
  craftItem(msg)
    .catch((err) => (LOG("craft of exile failed:", err), { error: "Couldn't reach Craft of Exile." }))
    .then(sendResponse);
  return true;
});

/* One item at a time: the page shows a single dialog. */
let solvedQueue = Promise.resolve();
let queued = 0; // every job in it, imports included
let reading = 0; // source pages being read, ahead of any job

/* Adds a job to the one queue Solved Exile and imports share. */
function enqueue(chain) {
  queued += 1;
  solvedQueue = chain(solvedQueue)
    .catch((err) => LOG("job failed:", err))
    .then(() => { queued -= 1; });
}

/* An import that has to wait its turn is kept here until it starts, so the trade
   page can say it is waiting and a restart doesn't lose it. */
const QUEUED_KEY = "solvedImportQueued";
function holdImport(wanted = []) {
  if (!queued) return;
  browserAPI.storage.local.set({ [QUEUED_KEY]: { wanted, startedAt: Date.now() } })
    .catch((err) => LOG("waiting import not stored:", err));
}

/* Jobs the page that asked for them can still call off, by tab and job. */
const pendingJobs = new Set();
const cancelledJobs = new Set();
const jobKey = (sender, job) => (job && sender?.tab ? `${sender.tab.id}:${job}` : null);
browserAPI.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type !== "SOLVED_CANCEL") return;
  const key = jobKey(sender, msg.job);
  if (pendingJobs.has(key)) cancelledJobs.add(key);
  sendResponse({});
});

browserAPI.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = { SOLVED_EXILE: sendToSolvedExile, SOLVED_BUILDS: solvedBuilds }[msg?.type];
  if (!handler) return;
  if (msg.action === "status") {
    solvedStatus().catch(() => ({ asleep: true })).then(sendResponse);
    return true;
  }
  if (msg.action === "show" && msg.waitingFor && sender?.tab) {
    goTo(sender)
      .then(() => ({}))
      .catch(() => ({ error: "Couldn't open Solved Exile." }))
      .then(sendResponse);
    return true;
  }
  if (msg.action === "show") {
    handler(msg).catch(() => ({ error: "Couldn't open Solved Exile." })).then(sendResponse);
    return true;
  }
  waiting += 1;
  const key = jobKey(sender, msg.job);
  if (key) pendingJobs.add(key);
  enqueue((queue) => queue
    .then(async () => {
      if (cancelledJobs.has(key)) return { cancelled: true };
      /* A tab is only opened once the user has agreed to it. */
      const running = (await browserAPI.tabs.query({ url: `${SOLVED_URL}*` })).length > 0;
      if (!running && !msg.open && !["new", "show"].includes(msg.action)) return { closed: true };
      return handler(msg, sender, () => cancelledJobs.has(key));
    })
    .catch((err) => (LOG("solved exile failed:", err), { error: "Couldn't reach the Solved Exile tab." }))
    .then((result) => {
      waiting -= 1;
      pendingJobs.delete(key);
      cancelledJobs.delete(key);
      sendResponse(result);
      comeBack(result).catch((err) => LOG("return to page failed:", err));
    }));
  return true;
});

/* "Try again" and "Save and open", pressed on the Solved Exile page itself. The
   trade page that asked is told when it has gone through. */
browserAPI.runtime.onMessage.addListener((msg, sender) => {
  if (msg?.type !== "SOLVED_RETRY" || !sender?.tab?.url?.startsWith(SOLVED_URL)) return;
  const { action, build, save, page } = msg.retry ?? {};
  if (!["open", "add", "new"].includes(action)) return;
  enqueue((queue) => queue.then(async () => {
    const result = await solvedBuilds({ action, build, save }, page ? { tab: { id: page } } : {}, () => false);
    if (page && !result.error && !result.choose && !result.cancelled) await browserAPI.tabs.sendMessage(page, { type: "SOLVED_SETTLED" }).catch(() => {});
  }));
});

/* -------------------------------------------------------------------------
   Build codes

   A build code taken from a source page is imported into Solved
   Exile as a saved build, which then becomes the open one.
   ------------------------------------------------------------------------- */

/* Runs inside the Solved Exile page, so it is self-contained. `update` imports
   over the open build instead of making a new one. */
async function importBuildCode(code, update, label) {
  const waitFor = (ready, ms) => new Promise((resolve) => {
    if (ready()) return resolve(true);
    const done = (result) => {
      observer.disconnect();
      clearTimeout(timer);
      resolve(result);
    };
    const observer = new MutationObserver(() => ready() && done(true));
    const timer = setTimeout(() => done(Boolean(ready())), ms);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  /* The app ignores a press made just as something appears. */
  const pressUntil = async (find, done) => {
    for (let attempt = 0; attempt < 8 && !done(); attempt++) {
      find()?.click();
      await waitFor(done, 700);
    }
    return Boolean(done());
  };
  const type = (field, value) => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const modal = (test) => [...document.querySelectorAll(".se-modal-panel")].find(test);
  const panel = () => modal((m) => m.querySelector('[class*="_newBtn"]') || m.querySelector('[data-testid^="build-import"]'));
  const named = (root, label) => [...(root?.querySelectorAll('button, [role="tab"]') ?? [])]
    .find((b) => b.textContent.trim() === label);
  const field = () => document.querySelector('[data-testid="build-import-textarea"]');
  const submit = () => document.querySelector('[data-testid="build-import-analyze"]');
  const dest = () => document.querySelector(`[data-testid="import-dest-${update ? "current" : "new"}"]`);
  const unsaved = () => document.querySelector('.desk-tb-save:not([aria-disabled="true"])');
  const openName = () => document.querySelector(".desk-tb-name")?.textContent.trim();
  const stop = async (error) => {
    modal((m) => m.querySelector('[class*="_newBtn"]') || m.querySelector('[data-testid^="build-import"]'))
      ?.querySelector('[aria-label="Close builds"]')?.click();
    /* Every stop comes before anything is made. */
    return { error, untouched: true };
  };

  if (!(await waitFor(() => document.querySelector(".desk-tb-door"), 30000))) {
    return { error: "Solved Exile didn't finish loading.", untouched: true };
  }
  if (unsaved()) {
    return { error: `“${openName()}” has unsaved changes in Solved Exile. Save or discard them, then try again.`, show: true, untouched: true };
  }
  const recognized = () => document.querySelector('[data-testid="import-recognition"]')?.innerText ?? "";
  const refused = () => /unrecognized|doesn.t decode/i.test(recognized());
  /* Opens the import and pastes the code; says what stopped it, if anything did. */
  const paste = async () => {
    if (!(await pressUntil(() => document.querySelector(".desk-tb-door"), panel))) {
      return "Couldn't open the builds list in Solved Exile.";
    }
    if (!(await pressUntil(() => named(panel(), "Import"), () => named(panel(), "Code or link") || field()))
      || !(await pressUntil(() => named(panel(), "Code or link"), field))) return "Couldn't open Solved Exile's import.";
    type(field(), code);
    /* A large code takes a while to be read, and the choices can be away until then. */
    await waitFor(() => dest() || refused(), 25000);
    return null;
  };
  let trouble = await paste();
  /* An import screen left in an odd state is closed and opened afresh, once. */
  if (!trouble && !dest() && !refused()) {
    await stop();
    await waitFor(() => !panel(), 3000);
    trouble = await paste();
  }
  if (trouble) return stop(trouble);
  if (refused()) return stop("Solved Exile couldn't read that build code.");
  if (!dest()) {
    /* Left open, so what is wrong can be seen there. */
    const said = recognized().replace(/\s+/g, " ").trim();
    return { show: true, untouched: true, error: `Solved Exile's import screen didn't offer to ${update ? "update the build" : "make a new build"}`
      + `${said ? ` (it read the code as “${said}”)` : " and said nothing about the code"}. `
      + "It is left open there: close it, then try again." };
  }
  dest().click();
  /* A code the app turns down is said there in a notice that soon goes, so
     it is listened for from before the press. */
  const said = () => [...document.querySelectorAll(".se-toast-msg, .import-error")];
  const ready = () => submit() && !submit().disabled && submit().getAttribute("aria-disabled") !== "true";
  if (!(await waitFor(ready, 30000))) return stop("Solved Exile couldn't read that build code.");
  const before = new Set(said());
  let turned = false;
  const listener = new MutationObserver(() => {
    turned ||= said().some((node) => !before.has(node)
      && /could not be imported|import didn.t work/i.test(node.textContent));
    if (turned) listener.disconnect();
  });
  listener.observe(document.body, { childList: true, subtree: true, characterData: true });
  const turnedDown = async () => {
    listener.disconnect();
    return stop("Solved Exile couldn't import this build. It still works here.");
  };
  submit().click();
  /* The builds window says "Unsaved changes" about the open build, so a
     question is only ever another window. */
  const question = (title) => modal((m) => !m.querySelector('[class*="_newBtn"], [data-testid^="build-import"]')
    && m.textContent.includes(title));
  const answered = await waitFor(() => turned || !field() || question("Unsaved changes"), 90000);
  if (turned) return turnedDown();
  if (!answered || field() || question("Unsaved changes")) {
    listener.disconnect();
    return { show: true, error: answered ? "Answer the question in Solved Exile, then try again."
      : "Solved Exile didn't finish importing." };
  }
  /* The build is still being calculated when its name appears. */
  await new Promise((resolve) => setTimeout(resolve, 2000));

  const asking = () => question("Save build");
  await waitFor(() => turned || unsaved(), update ? 3000 : 15000);
  if (turned) return turnedDown();
  listener.disconnect();
  if (!unsaved()) {
    if (!update) return { error: "The import didn't appear in Solved Exile.", show: true };
  } else {
    unsaved().click();
    if (await waitFor(asking, 4000)) {
      const input = asking().querySelector('input[type="text"], input:not([type])');
      /* The suggested name may be only the field's placeholder. */
      const suggested = input ? input.value || input.placeholder : "";
      if (input && label && !suggested.includes(label)) type(input, [suggested, label].filter(Boolean).join(" · "));
      await new Promise((resolve) => setTimeout(resolve, 500));
      named(asking(), "Save")?.click();
    }
    if (!(await waitFor(() => !asking() && !unsaved(), 20000))) {
      return { error: "Imported, but Solved Exile didn't save it. Save it there.", show: true };
    }
  }
  const door = document.querySelector(".desk-tb-door");
  return {
    name: openName(),
    level: Number((document.querySelector(".desk-char") ?? door?.closest('[class*="identity"]'))?.textContent.match(/Lv\s*(\d+)/)?.[1]) || null,
  };
}

const IMPORTS_KEY = "solvedImports"; // source page address -> the build it became


/* Runs inside the Solved Exile page, so it is self-contained. Saves the open
   build, accepting the offered name for one never saved. */
async function saveOpenBuild() {
  const waitFor = (ready, ms) => new Promise((resolve) => {
    if (ready()) return resolve(true);
    const done = (result) => {
      observer.disconnect();
      clearTimeout(timer);
      resolve(result);
    };
    const observer = new MutationObserver(() => ready() && done(true));
    const timer = setTimeout(() => done(Boolean(ready())), ms);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
  });
  const unsaved = () => document.querySelector('.desk-tb-save:not([aria-disabled="true"])');
  const asking = () => [...document.querySelectorAll(".se-modal-panel")]
    .find((m) => !m.querySelector('[class*="_newBtn"], [data-testid^="build-import"]') && m.textContent.includes("Save build"));
  if (!unsaved()) return {};
  unsaved().click();
  if (await waitFor(asking, 4000)) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    [...asking().querySelectorAll("button")].find((b) => b.textContent.trim() === "Save")?.click();
  }
  if (!(await waitFor(() => !asking() && !unsaved(), 20000))) {
    const name = document.querySelector(".desk-tb-name")?.textContent.trim() || "the open build";
    return { error: `Solved Exile didn't save “${name}”, so nothing was imported. Save it there, then try again.` };
  }
  return {};
}

/* -------------------------------------------------------------------------
   A build held here

   An imported build is read from its own code, so importing needs nothing from
   Solved Exile. It is loaded there only when something asks for what Solved
   Exile does: its figures, its stash, or the build opened in it.
   ------------------------------------------------------------------------- */

const CODES_KEY = "solvedCodes"; // local build id -> { code, label, page }
const REMOTE_KEY = "solvedRemote"; // local build id -> { build, stale } in Solved Exile

/* The copies made in Solved Exile. A record without `v` was made while the
   open build went unlisted, and may name one of the person's own builds. It
   stays only if it carries the import's name, as nothing else may be written
   over. */
async function remoteCopies() {
  const stored = await browserAPI.storage.local.get([REMOTE_KEY, CODES_KEY, IMPORTS_KEY]);
  const remote = stored[REMOTE_KEY] ?? {};
  if (Object.values(remote).every((r) => r.v >= 2)) return remote;
  const locals = Object.values(stored[IMPORTS_KEY] ?? {});
  const kept = Object.fromEntries(Object.entries(remote).flatMap(([local, r]) => {
    const label = stored[CODES_KEY]?.[local]?.label;
    const ours = r.v >= 2 || (label ? r.build.name?.includes(label)
      : locals.some((b) => b.id === local && b.name === r.build.name));
    if (!ours) return [];
    if (r.v >= 2) return [[local, r]];
    /* A list taken then lacks the build that was open, so isn't compared with. */
    const { before, ...record } = r;
    return [[local, { ...record, v: 2 }]];
  }));
  await browserAPI.storage.local.set({ [REMOTE_KEY]: kept });
  return kept;
}
remoteCopies().catch((err) => LOG("copies not read:", err));
const isLocal = (build) => Boolean(build?.id?.startsWith("code:"));

/* The same page keeps the same id, so what was linked to it stays linked. */
function localId(page) {
  let hash = 0;
  for (const ch of String(page)) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) | 0;
  return `code:${(hash >>> 0).toString(36)}`;
}

const unescapeXml = (text) => text.replace(/&(lt|gt|quot|apos|amp);/g,
  (all, name) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[name]);

/* Whole words, since a magic item's base is its full affixed name, and the
   bases PoEDB lists under a class without naming it. */
const WEAPON_CLASSES = [
  [/crossbow\b|trarthan cannon|conscripted instrument/i, "crossbow"], [/(?<!rain)bow\b/i, "bow"],
  [/quarterstaff\b/i, "quarterstaff"], [/\bstaff\b|rotwood oar/i, "staff"], [/\bwand\b|runic fork/i, "wand"],
  [/\bsceptre\b/i, "sceptre"], [/spear\b/i, "spear"], [/flail\b/i, "flail"], [/talisman\b/i, "talisman"],
  [/\bquiver\b/i, "quiver"], [/\bfocus\b/i, "focus"], [/\bbuckler\b/i, "buckler"],
  [/\b(shield|targe)\b|golden flame|glacial fortress|venerable defender/i, "shield"],
  [/\bmaul\b|great(hammer|club|mace)\b|aberrant sledge/i, "two hand mace"],
  [/(mace|hammer|club)\b|warpick|battle pick|strife pick|morning star/i, "one hand mace"],
];
/* The item's class, which its text in a build code leaves out. */
function classOf(slot, base) {
  if (/^Weapon/.test(slot)) return WEAPON_CLASSES.find(([test]) => test.test(base))?.[1] ?? null;
  return slot.replace(/\s*\d+$/, "").toLowerCase();
}

const INK = { Unique: "#af6025", Rare: "#ffff77", Magic: "#8888ff" };

/* A build code lists every variant of a unique's modifiers: an item's lines
   with only the chosen ones, its count of implicits to match. */
function chosenVariants(lines) {
  const picked = new Set(lines.map((l) => l.match(/^Selected (?:Alt )?Variant(?: \w+)?: (\d+)$/)?.[1]).filter(Boolean));
  const grouped = new Map(lines.map((l) => l.match(/^Selected Variant Group: (\d+)=(\d+)$/)?.slice(1)).filter(Boolean));
  if (!picked.size && !grouped.size) return lines;
  const chosen = (line) => {
    const variants = line.match(/^(?:\{[^{}]*\})*?\{variant:([\d,]+)\}/)?.[1].split(",");
    if (!variants) return true;
    const group = line.match(/\{group:(\d+)\}/)?.[1];
    return grouped.has(group) ? variants.includes(grouped.get(group)) : variants.some((v) => picked.has(v));
  };
  const at = lines.findIndex((l) => /^Implicits:/i.test(l));
  const count = at < 0 ? 0 : Number(lines[at].match(/\d+/)?.[0] ?? 0);
  const implicits = lines.slice(at + 1, at + 1 + count).filter(chosen).length;
  return lines.map((l, n) => (n === at ? `Implicits: ${implicits}` : l)).filter((l, n) => n <= at || chosen(l));
}

/* One item of a build code, in the shape a gear read gives. */
/* A socket for each the item has, the empty ones without a name. */
function codeSockets(lines) {
  const runes = lines.filter((l) => /^Rune:/i.test(l)).map((l) => l.slice(5).trim());
  const stated = lines.find((l) => /^Sockets:/i.test(l))?.slice(8).trim().split(/\s+/).filter(Boolean).length ?? 0;
  return Array.from({ length: Math.max(stated, runes.length) }, (_, at) => ({
    name: runes[at] && runes[at] !== "None" ? runes[at] : null, art: null,
  }));
}

/* A code can wrap one modifier onto a second line, which starts in lower case. */
const WRAPPED = /\r?\n(?=[a-z])/g;

function gearItem(slot, raw, set) {
  /* Some codes end an allocation with "()". */
  const lines = chosenVariants(raw.replace(WRAPPED, " ").split("\n").map((l) => l.trim().replace(/\s*\(\)$/, ""))
    .filter((l) => l && !/^(<ModRange|Unique ID:)/.test(l)));
  const rarity = (lines[0]?.match(/^Rarity:\s*(\w+)/i)?.[1] ?? "Normal").toLowerCase().replace(/^./, (c) => c.toUpperCase());
  lines[0] = `Rarity: ${rarity}`;
  /* A magic or normal item has one line for its name and base. */
  const name = lines[1] ?? "";
  const base = /^(Rare|Unique)$/.test(rarity) ? lines[2] ?? name : name;
  const at = lines.findIndex((l) => /^Implicits:/i.test(l));
  const mods = at < 0 ? [] : lines.slice(at + 1)
    .map((l) => ({ tags: l.match(/^(\{(?:[^{}]|\{[^{}]*\})*\})*/)[0], text: l.replace(/^(\{(?:[^{}]|\{[^{}]*\})*\})*/, "").trim() }))
    .filter((m) => m.text && !/^Bonded:/i.test(m.text));
  const ink = (m) => (/\{(?:rune|enchant)\}/.test(m.tags) ? "#b8daf1" : /fractured/.test(m.tags) ? "#a29160"
    : /desecrated/.test(m.tags) ? "#a7d856" : /crafted/.test(m.tags) ? "#b8daf1"
    : /^((Twice )?Corrupted|Mirrored|Sanctified|Unidentified)$/.test(m.text) ? "#d20000" : "#8888ff");
  const cls = classOf(slot, base);
  return {
    slot, name, base, cls, text: lines.join("\n"), art: null, ...(set ? { set } : {}),
    sockets: codeSockets(lines),
    card: { color: INK[rarity] ?? "#c8c8c8", title: [...new Set([name, base])],
      lines: [...(cls ? [[[cls.replace(/\b\w/g, (c) => c.toUpperCase()), "#7f7f7f"]]] : []), null,
        ...mods.map((m) => [[m.text, ink(m)]])] },
  };
}

const IN_GEAR = "Jewel in "; // the slot of a jewel socketed in gear, before the piece's name

/* The character and its gear, from a build code's XML. */
function buildFromXml(xml, label) {
  const attr = (tag, name) => unescapeXml(tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1] ?? "");
  const head = xml.match(/<Build\b[^>]*>/)?.[0];
  if (!head) return null;
  const plain = (name) => (/^(|None)$/.test(name) ? "" : name);
  const cls = plain(attr(head, "ascendClassName")) || plain(attr(head, "className"));
  const texts = {};
  for (const [, id, body] of xml.matchAll(/<Item\b[^>]*?\bid="(\d+)"[^>]*>([\s\S]*?)<\/Item>/g)) texts[id] = unescapeXml(body);
  const active = xml.match(/<Items\b[^>]*\bactiveItemSet="(\d+)"/)?.[1];
  const sets = [...xml.matchAll(/<ItemSet\b([^>]*)>([\s\S]*?)<\/ItemSet>/g)];
  const worn = (sets.find((s) => attr(s[1], "id") === active) ?? sets[0])?.[2] ?? xml;
  const items = [];
  for (const [tag] of worn.matchAll(/<Slot\b[^>]*>/g)) {
    const text = texts[attr(tag, "itemId")];
    const named = attr(tag, "name");
    const slot = named.replace(/ Swap$/, "");
    if (!text || !/^(Weapon [12]|Helmet|Body Armour|Gloves|Boots|Amulet|Ring [12]|Belt|Flask \d|Charm \d)$/.test(slot)) continue;
    items.push(gearItem(slot, text, slot.startsWith("Weapon") ? (named.endsWith(" Swap") ? 2 : 1) : null));
  }
  const spec = [...xml.matchAll(/<Spec\b[^>]*?(?:\/>|>[\s\S]*?<\/Spec>)/g)]
    .map((m) => m[0])[Number(xml.match(/<Tree\b[^>]*\bactiveSpec="(\d+)"/)?.[1] ?? 1) - 1] ?? "";
  let jewels = 0;
  for (const [tag] of spec.matchAll(/<Socket\b[^>]*>/g)) {
    const text = texts[attr(tag, "itemId")];
    if (text) items.push(gearItem(`Jewel ${jewels += 1}`, text, null));
  }
  /* A jewel can also sit in a piece of gear that has a socket for one. It goes
     by that piece, so the tree's jewels coming and going leave it be. */
  for (const [tag] of worn.matchAll(/<Slot\b[^>]*>/g)) {
    const [, piece, at] = attr(tag, "name").match(/^(.+) Jewel Socket (\d+)$/) ?? [];
    const text = piece && texts[attr(tag, "itemId")];
    if (text) items.push({ ...gearItem("Jewel", text, null), slot: `${IN_GEAR}${piece}${at === "1" ? "" : ` ${at}`}` });
  }
  return {
    name: [cls, label].filter(Boolean).join(" · ") || "Imported build",
    cls, level: Number(attr(head, "level")) || null, items,
  };
}

/* The pictures the code doesn't carry. A missing one leaves the item's name. */
/* Gear read from Solved Exile has its rarity below the class, and no base: a
   rare item there is left alone. */
const rarityOf = (item) => item.text?.match(/^Rarity: (\w+)/m)?.[1] ?? "Unique";
/* A magic item's base is inside its name until its picture is found by it. */
const unbased = (item) => rarityOf(item) === "Magic" && item.base === item.name;
async function itemLook(item) {
  const rarity = rarityOf(item);
  if (!item.name || (rarity === "Rare" && !item.base)) return null;
  const found = await firstNamed(artNames(item.name, item.base ?? item.name, rarity));
  return found && { art: found.art, ...(unbased(item) ? { base: found.name } : {}) };
}
/* Some build codes spell a socketable without its apostrophes or hyphens. */
const loose = (name) => unescapeXml(name).toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
async function augmentNamed(name) {
  return (await getAugments()).find((a) => loose(a.name) === loose(name)) ?? null;
}
/* A socketable's effect is PoEDB's. What Solved Exile's tooltip says of it
   stays only for one PoEDB doesn't list, or when its list can't be read. */
async function describeSockets(sockets) {
  for (const socket of sockets) {
    if (!socket.name) continue;
    const augment = await augmentNamed(socket.name).catch(() => null);
    if (augment) Object.assign(socket, { name: augment.name, card: augmentCard(augment), art: socket.art ?? augment.icon ?? null });
  }
}
/* A socketable's card, as gear read from Solved Exile has one. */
function augmentCard({ name, text }) {
  const effects = unescapeXml(String(text).replace(/&#0?39;/g, "'")).split(/<br\s*\/?>/i)
    .map((line) => line.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1").replace(/<[^>]+>/g, "").trim())
    .filter(Boolean);
  return { color: "#c8c8c8", title: [name], lines: [null, ...effects.map((line) => [[line, "#b8daf1"]])] };
}
async function socketArtFor(name) {
  return (await augmentNamed(name))?.icon ?? getItemArt(name);
}

/* The code with each socketable under its real name, so it is pictured, priced
   and understood by Solved Exile. */
async function namedCode(code) {
  const xml = await decodeBuildCode(code);
  const names = new Map();
  for (const [, name] of xml.matchAll(/^[ \t]*Rune:[ \t]*(.*\S)/gm)) {
    const augment = name !== "None" && await augmentNamed(name);
    if (augment && augment.name !== unescapeXml(name)) names.set(name, augment.name);
  }
  if (!names.size) return code;
  return encodeBuildCode(xml.replace(/^([ \t]*Rune:[ \t]*)(.*\S)/gm, (all, label, name) => label + (names.get(name) ?? name)));
}

async function addPictures(items, stopped = () => false, shared = () => {}) {
  for (const [at, item] of items.entries()) {
    if (stopped()) return;
    shared(at / items.length);
    for (const socket of item.sockets) {
      if (!socket.name) continue;
      const augment = await augmentNamed(socket.name).catch(() => null);
      if (augment) Object.assign(socket, { name: augment.name, card: augmentCard(augment) });
      socket.art = await socketArtFor(socket.name).catch(() => null);
    }
    const look = await itemLook(item).catch(() => null);
    item.art = look?.art ?? null;
    if (look?.base) item.base = look.base;
  }
}

/* Imported gear that was kept without a picture, or with one the trade page
   won't load, is looked up again. A failed request ends the run, and the rest
   waits for the next start. */
const noPicture = (art) => !art || art.includes("assets.poe.ninja");

async function fillPictures() {
  const codeGear = (gear) => Object.entries(gear ?? {}).filter(([id]) => isLocal({ id })).flatMap(([, items]) => items);
  const before = codeGear((await browserAPI.storage.local.get("solvedGear")).solvedGear);
  const itemKey = (item) => JSON.stringify([rarityOf(item), item.name, item.base]);
  const items = new Map(), sockets = new Map();
  try {
    for (const item of before) {
      if ((noPicture(item.art) || unbased(item)) && !items.has(itemKey(item))) items.set(itemKey(item), await itemLook(item));
      for (const socket of item.sockets ?? []) {
        if (!socket.name || sockets.has(socket.name)) continue;
        const augment = await augmentNamed(socket.name);
        const name = augment?.name ?? socket.name;
        const card = augment && !socket.card ? augmentCard(augment) : null;
        if (name === socket.name && !card && !noPicture(socket.art)) continue;
        sockets.set(socket.name, { name, card, art: noPicture(socket.art) ? await socketArtFor(name) : socket.art });
      }
    }
  } catch (err) {
    LOG("picture lookup stopped:", err);
  }
  /* Read again just before writing, as an import writes the same entry. */
  const { solvedGear, folders } = await browserAPI.storage.local.get(["solvedGear", "folders"]);
  let filled = 0;
  const fill = (held, art) => {
    if (!noPicture(held.art) || !art) return;
    held.art = art;
    filled += 1;
  };
  const gear = codeGear(solvedGear);
  for (const item of gear) {
    const look = items.get(itemKey(item));
    fill(item, look?.art);
    if (look?.base && look.base !== item.base) {
      item.base = look.base;
      filled += 1;
    }
    for (const socket of item.sockets ?? []) {
      const found = sockets.get(socket.name);
      if (!found) continue;
      fill(socket, found.art);
      if (found.card && !socket.card) {
        socket.card = found.card;
        filled += 1;
      }
      if (found.name === socket.name) continue;
      item.text = item.text?.replace(`Rune: ${socket.name}`, () => `Rune: ${found.name}`);
      socket.name = found.name;
      filled += 1;
    }
  }
  /* A sub-folder keeps its own copy of its worn piece's picture. */
  let linked = 0;
  for (const { piece } of folders ?? []) {
    const art = piece && noPicture(piece.art) && gear.find((g) => g.name === piece.name && !noPicture(g.art))?.art;
    if (!art) continue;
    piece.art = art;
    linked += 1;
  }
  if (filled) await browserAPI.storage.local.set({ solvedGear });
  if (linked) await browserAPI.storage.local.set({ folders });
  await nameStoredCodes();
}

/* A copy already in Solved Exile is left as it is: replacing it would lose
   whatever was changed there. */
async function nameStoredCodes() {
  const before = (await browserAPI.storage.local.get(CODES_KEY))[CODES_KEY] ?? {};
  for (const [id, entry] of Object.entries(before)) {
    const code = await namedCode(entry.code).catch(() => entry.code);
    if (code === entry.code) continue;
    const codes = (await browserAPI.storage.local.get(CODES_KEY))[CODES_KEY] ?? {};
    if (codes[id]?.code !== entry.code) continue;
    await browserAPI.storage.local.set({ [CODES_KEY]: { ...codes, [id]: { ...entry, code } } });
  }
}
/* After the rest of this file has been read, as it names what is kept there. */
setTimeout(() => fillPictures().catch((err) => LOG("picture repair failed:", err)));

/* Gear an update took out of a build, waiting to be kept as saved items. */
const REPLACED_KEY = "solvedReplaced";

/* Whether a line is a prefix or a suffix is not a change to the item: one
   reading of a page may say so where an earlier one didn't. */
/* Gear kept from before may still list every variant, which is no change. */
const itemSignature = (item) => JSON.stringify([item.name, chosenVariants(item.text.replace(/\{(prefix|suffix)\}|[ \t]*\(\)$/gm, "").split("\n"))
  .filter((line) => line && !/^(Rarity:|Unique ID:|Rune:|<ModRange)/.test(line)).sort()]);

/* The old items with no identical one in the new gear, wherever it is worn. */
function replacedItems(before, after) {
  const left = new Map();
  for (const item of after) left.set(itemSignature(item), (left.get(itemSignature(item)) ?? 0) + 1);
  return before.filter((item) => {
    const found = left.get(itemSignature(item)) ?? 0;
    if (found) left.set(itemSignature(item), found - 1);
    return !found;
  });
}

/* Both sides are read from codes by the same parser, so a gear read from Solved
   Exile since doesn't count every item as changed. */
async function replacedGear(oldCode, items, shown) {
  const read = (await codeItems(oldCode)) ?? [];
  /* Gear read from Solved Exile since is worded differently, so it is told
     apart from the new gear by name and base alone. */
  const named = (item) => ({ ...item, text: "" });
  const worn = wornOnly(shown);
  /* Gear kept from before a jewel in a piece of gear was read has none. */
  const inGear = (item) => item.slot?.startsWith(IN_GEAR);
  const old = worn && !worn.some(inGear) ? read.filter((item) => !inGear(item)) : read;
  const gone = worn && !sameGear(worn, old)
    ? worn.filter((item) => replacedItems([named(item)], items.map(named)).length)
    : replacedItems(old, items);
  await addPictures(gone);
  return gone;
}

const codeItems = async (code) => buildFromXml(await decodeBuildCode(await namedCode(code)), "")?.items;
const sameGear = (a, b) => a.length === b.length && !replacedItems(a, b).length;
/* A read from Solved Exile also lists gems and the Squire's gear, which no
   code holds. */
const wornOnly = (gear) => gear?.filter((item) => !item.gem && !item.slot?.startsWith("Squire "));

let claimQueue = Promise.resolve();
const claimed = new Map(); // entry key -> when a tab took it

/* One tab at a time turns what was replaced into saved items. */
browserAPI.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "PH_CLAIM_REPLACED" && msg?.type !== "PH_REPLACED_SAVED") return;
  claimQueue = claimQueue.then(async () => {
    const { [REPLACED_KEY]: waiting = [] } = await browserAPI.storage.local.get(REPLACED_KEY);
    if (msg.type === "PH_REPLACED_SAVED") {
      await browserAPI.storage.local.set({ [REPLACED_KEY]: waiting.filter((e) => !msg.keys.includes(e.key)) });
      return sendResponse({});
    }
    const free = waiting.filter((e) => !(Date.now() - (claimed.get(e.key) ?? 0) < 60_000));
    for (const entry of free) claimed.set(entry.key, Date.now());
    sendResponse({ entries: free });
  }).catch((err) => (LOG("replaced gear:", err), sendResponse({ entries: [] })));
  return true;
});

/* A build's code from its source page, read again in a tab of its own. */
async function pageCode(page) {
  reading += 1;
  return PHPageImport.currentCode(page.split("#")[0])
    .catch((err) => (LOG("source page not read:", err), { error: "Couldn't read the source page." }))
    .finally(() => { reading -= 1; });
}

/* The open build's source page read again, and the build brought up to date
   from it. */
async function refreshSource(id) {
  const stored = await browserAPI.storage.local.get([IMPORTS_KEY, CODES_KEY, SOURCES_KEY, "solvedGear"]);
  const page = Object.keys(stored[IMPORTS_KEY] ?? {}).find((url) => stored[IMPORTS_KEY][url].id === id);
  if (!isLocal({ id }) || !page?.startsWith("https://")) return { error: "This build has no source page to read." };
  const reply = await pageCode(page);
  if (!reply.code) return { error: reply.error || "The source page couldn't be read." };
  const held = stored[SOURCES_KEY]?.[page];
  /* Unchanged at the source is only "the same" if the gear shown is still its own. */
  const shown = wornOnly(stored.solvedGear?.[id]);
  if (held && !buildChanges(held, await fingerprintOf(reply.code)).length
    && (!shown || sameGear(shown, (await codeItems(reply.code)) ?? []))) return { same: true };
  const one = { code: reply.code, page, label: stored[CODES_KEY]?.[id]?.label ?? "" };
  const job = newImport();
  holdImport([one]);
  return new Promise((resolve) => {
    enqueue((queue) => queue
      .then(() => importBuilds([one], () => {}, job))
      .catch((err) => (LOG("refresh failed:", err), { error: "The build couldn't be updated." }))
      .then(({ error, cancelled }) => resolve({ error, cancelled })));
  });
}

browserAPI.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type !== "PH_REFRESH_SOURCE") return;
  refreshSource(String(msg.id))
    .then(sendResponse)
    .catch((err) => (LOG("refresh failed:", err), sendResponse({ error: "The source page couldn't be read." })));
  return true;
});

async function importBuild({ code: sent, page, label }, job, step = () => {}) {
  const code = await namedCode(sent).catch(() => sent);
  const xml = await decodeBuildCode(code).catch(() => null);
  const read = xml && buildFromXml(xml, label);
  if (!read) return { error: "That build code couldn't be read." };
  const id = localId(page);
  const build = { id, name: read.name, level: read.level, cls: read.cls };
  await addPictures(read.items, () => job?.cancelled, (share) => step("Finding pictures", 0.1 + 0.8 * share));
  /* The last point at which nothing has been stored. */
  if (job?.cancelled) return { cancelled: true };
  step("Saving", 0.95);
  const keys = [IMPORTS_KEY, CODES_KEY, REMOTE_KEY, SOURCES_KEY, "solvedGear", "solvedGearAt", "solvedHiddenBuilds"];
  const stored = await browserAPI.storage.local.get(keys);
  const imports = stored[IMPORTS_KEY] ?? {};
  const remote = stored[REMOTE_KEY] ?? {};
  /* As the page sent it, which is what it is compared with later. */
  const held = await fingerprintOf(sent).catch(() => null);
  const updated = isLocal(imports[page]);
  const before = updated && !(stored.solvedHiddenBuilds ?? []).some((h) => h.id === id) && stored[CODES_KEY]?.[id]?.code;
  const gone = before ? await replacedGear(before, read.items, stored.solvedGear?.[id]).catch((err) => (LOG("replaced gear not worked out:", err), [])) : [];
  const waitingGear = gone.length ? (await browserAPI.storage.local.get(REPLACED_KEY))[REPLACED_KEY] ?? [] : [];
  /* A copy in Solved Exile is only out of date if the page's build changed. */
  const kept = stored[SOURCES_KEY]?.[page];
  const changed = !kept || !held || buildChanges(kept, await fingerprintOf(sent)).length > 0;
  await browserAPI.storage.local.set({
    ...(gone.length ? { [REPLACED_KEY]: [...waitingGear,
      ...gone.map((gear, i) => ({ key: `${id}:${Date.now()}:${i}`, build, gear }))].slice(-60) } : {}),
    [IMPORTS_KEY]: { ...imports, [page]: build },
    [CODES_KEY]: { ...stored[CODES_KEY], [id]: { code, label, page } },
    /* A copy already in Solved Exile is brought up to date when next asked for. */
    ...(remote[id] && changed ? { [REMOTE_KEY]: { ...remote, [id]: { ...remote[id], stale: true } } } : {}),
    ...(held ? { [SOURCES_KEY]: { ...stored[SOURCES_KEY], [page]: held } } : {}),
    solvedGear: { ...stored.solvedGear, [id]: read.items },
    solvedGearAt: { ...stored.solvedGearAt, [id]: Date.now() },
    solvedHiddenBuilds: (stored.solvedHiddenBuilds ?? []).filter((h) => h.id !== id),
  });
  return { build, updated, gear: read.items.length > 0 };
}

/* The build as Solved Exile has it, loading it there first if it isn't yet or
   has changed since. What is open there is saved before it is left. */
async function inSolved(tab, build, tell = () => {}) {
  if (!isLocal(build)) return { build };
  const stored = await browserAPI.storage.local.get(CODES_KEY);
  const source = stored[CODES_KEY]?.[build.id];
  const have = (await remoteCopies())[build.id];
  const listed = async () => {
    const read = await switchBuild(tab, "list");
    return read.complete ? read.builds : null;
  };
  /* The copy made before is used while Solved Exile still holds it. */
  if (have && !have.stale) {
    const all = await listed();
    if (all && !all.length) return { error: "Solved Exile lists no builds. Check that you're signed in there, then try again." };
    const there = all ? all.find((b) => b.id === have.build.id) : have.build;
    if (there) return { build: there };
  }
  if (!source) return { error: "This build's code is gone. Import it again from its page." };
  tell("Loading the build into Solved Exile");
  /* Saving a draft of a build deleted there would bring it back, and leaving it
     unsaved would lose its changes, so that one is left to the user. */
  const open = await runInTab(tab, readOpenBuild, []);
  if (open.unsaved) {
    const held = await listed();
    if (!held) return { error: "Couldn't read the builds in Solved Exile. Try again." };
    const { solvedPinnedBuild: current, solvedKeptBuilds: kept = [] } =
      await browserAPI.storage.local.get(["solvedPinnedBuild", "solvedKeptBuilds"]);
    const gone = !held.some((b) => b.name === open.name)
      && [have?.build, current, ...kept].some((b) => b && !isLocal(b) && b.name === open.name);
    if (gone || (open.id && !held.some((b) => b.id?.endsWith(open.id)))) {
      return { show: true, error: `“${open.name}” has unsaved changes and isn't in Solved Exile's list of builds. `
        + "Save it there to keep it, or discard it, then try again." };
    }
  }
  const saved = await runInTab(tab, saveOpenBuild, []);
  if (saved.error) return saved;
  const before = await listed();
  if (!before) return { error: "Couldn't read the builds in Solved Exile. Try again." };
  /* Looked for again, as that save can bring back a copy deleted while open. */
  let there = have && before.find((b) => b.id === have.build.id);
  /* An earlier run that stopped unsure left the list from before it: a single
     build added since is the copy it made. */
  if (!there && have?.before && have.v === 3) {
    const since = before.filter((b) => !have.before.includes(b.id));
    if (since.length === 1) there = since[0];
  }
  const keep = async (found, stale, earlier) => {
    const kept = (await browserAPI.storage.local.get(REMOTE_KEY))[REMOTE_KEY] ?? {};
    await browserAPI.storage.local.set({ [REMOTE_KEY]: { ...kept,
      [build.id]: { build: found, v: 3, ...(stale ? { stale } : {}), ...(earlier ? { before: earlier } : {}) } } });
  };
  const unsure = (name, level) => keep({ id: null, name, level }, true, before.map((b) => b.id));
  if (there && (!have.stale || have.before)) {
    await keep(there);
    return { build: there };
  }
  if (there) {
    const opened = await switchBuild(tab, "open", there, true);
    /* A second copy is never made because the first wouldn't open. */
    if (opened.show || opened.unsaved) return { show: true, error: opened.error ?? `“${opened.unsaved}” has unsaved changes in Solved Exile.` };
    if (opened.error) return opened;
  }
  const made = await runInTab(tab, importBuildCode, [source.code, Boolean(there), source.label]);
  /* Nothing was made, so there is no copy to look for. */
  if (made.untouched) return made;
  const after = made.error && (made.show || there) ? null : await listed();
  const fresh = after?.find((b) => !before.some((old) => old.id === b.id));
  if (made.error) {
    /* One that was created before the run stopped is brought up to date next time. */
    if (fresh) await keep(fresh, true);
    else if (!there) await unsure(build.name, build.level);
    return made;
  }
  const found = there ?? fresh ?? after?.find((b) => b.name === made.name && (!made.level || b.level === made.level))
    ?? { id: null, name: made.name, level: made.level };
  if (found.id) await keep(found);
  else await unsure(found.name, found.level);
  /* A new copy has an empty stash, so nothing counts as added to it yet. */
  if (!there) {
    const { savedListings = [] } = await browserAPI.storage.local.get("savedListings");
    if (savedListings.some((l) => l.stashedIn?.includes(build.id))) {
      for (const l of savedListings) if (l.stashedIn) l.stashedIn = l.stashedIn.filter((k) => k !== build.id);
      await browserAPI.storage.local.set({ savedListings });
    }
  }
  return { build: found, again: Boolean(have?.build.id && !there) };
}

/* How far an import has got, and then how it ended, for the panel on any trade
   page to show. The panel removes it once the end has been read. */
const PROGRESS_KEY = "solvedImportProgress";
let progressNow = null;
function progress(patch) {
  progressNow = patch && { ...progressNow, ...patch, updatedAt: Date.now() };
  return (progressNow
    ? browserAPI.storage.local.set({ [PROGRESS_KEY]: progressNow })
    : browserAPI.storage.local.remove(PROGRESS_KEY)).catch((err) => LOG("progress not stored:", err));
}
/* One still under way or waiting when the worker starts was cut off with the
   last one. */
browserAPI.storage.local.get([PROGRESS_KEY, QUEUED_KEY]).then(async ({ [PROGRESS_KEY]: left, [QUEUED_KEY]: held }) => {
  if (progressNow) return undefined;
  if (held) await browserAPI.storage.local.remove(QUEUED_KEY);
  const running = left && !left.done;
  const waited = held?.wanted ?? [];
  if (!running && !waited.length) return undefined;
  const kept = running ? left : { made: [], count: 0,
    earlier: left ? [...(left.earlier ?? []), { made: left.made ?? [], error: left.error ?? null, count: left.count }] : [] };
  return browserAPI.storage.local.set({ [PROGRESS_KEY]: { ...kept, done: true, made: kept.made ?? [],
    retry: [...(left?.retry ?? []), ...waited],
    error: "The import was cut off before it finished.", updatedAt: Date.now() } });
}).catch((err) => LOG("progress not read:", err));

/* What to store for `build` to be the one open: the one it takes over from
   stays listed, ahead of those kept before it, as when one is opened by hand. */
async function openedInstead(build) {
  const { solvedPinnedBuild: open, solvedPreviousPin: before, solvedKeptBuilds: kept = [] } =
    await browserAPI.storage.local.get(["solvedPinnedBuild", "solvedPreviousPin", "solvedKeptBuilds"]);
  const same = (a, b) => (a.id && b.id ? a.id === b.id : a.name === b.name && (a.level ?? null) === (b.level ?? null));
  const list = [open, before, ...kept].filter(Boolean);
  return { solvedPinnedBuild: build, solvedPreviousPin: null, solvedKeptBuilds: list.filter((one, at) => !same(one, build)
    && list.findIndex((other) => same(other, one)) === at).slice(0, 12) };
}

/* The imports asked for and not yet over. Cancel marks them all, or `only` the
   one named: each stops before it stores another build, and keeps those
   already in. */
const liveImports = new Set();
function newImport() {
  const job = { cancelled: false, started: false, drop: null };
  liveImports.add(job);
  return job;
}
function cancelImports(only) {
  /* What is held is the import waiting its turn, not one already running. */
  if (!only?.started) browserAPI.storage.local.remove(QUEUED_KEY).catch((err) => LOG("waiting import not cleared:", err));
  for (const job of only ? [only] : liveImports) {
    job.cancelled = true;
    /* One still waiting its turn is answered now rather than when it comes. */
    if (!job.started) job.drop?.();
  }
}

/* Each build in turn. The first that arrives is opened and handed to
   `ready`; what was open in Solved Exile beforehand is opened again at the end.
   A build that fails ends the run, and those before it are kept. */
async function importBuilds(wanted, ready, job = newImport()) {
  if (job.cancelled) {
    liveImports.delete(job);
    return { count: 0, cancelled: true };
  }
  job.started = true;
  let count = 0;
  let earlier = [];
  let error;
  const made = []; // what arrived, for the panel to list
  let waitingRetry = [];
  try {
    /* A result nobody has read yet is carried along, to be listed with this one. */
    const { [PROGRESS_KEY]: left } = await browserAPI.storage.local.get(PROGRESS_KEY);
    earlier = left?.done
      ? [...(left.earlier ?? []), { made: left.made ?? [], error: left.error ?? null, count: left.count }] : [];
    /* Builds a stopped run still owes stay on offer. */
    waitingRetry = (left?.retry ?? []).filter((r) => !wanted.some((w) => w.code === r.code));
    progressNow = null;
    await progress({ count: wanted.length, at: 1, label: wanted[0].label, fraction: 0, startedAt: Date.now(),
      stage: "Reading the build", earlier, retry: [...waitingRetry, ...wanted] });
    /* Only now, so the cover never drops between waiting and running. */
    await browserAPI.storage.local.remove(QUEUED_KEY);
    for (const [index, one] of wanted.entries()) {
      if (job.cancelled) break;
      progress({ at: index + 1, label: one.label, stage: "Reading the build", fraction: index / wanted.length });
      const result = await importBuild(one, job,
        (stage, part) => progress({ stage, fraction: (index + part) / wanted.length }));
      if (result.cancelled) break;
      if (result.error) {
        error = wanted.length < 2 ? result.error
          : `${count ? "The rest of the build didn't load" : "Nothing was imported"}. ${result.error}`;
        break;
      }
      made.push({ name: result.build.name, updated: result.updated, gear: result.gear });
      if (!count++) {
        await browserAPI.storage.local.set(await openedInstead(result.build));
        ready({ name: result.build.name, updated: result.updated, count: wanted.length });
      }
      /* Told once the build is in place. The rest is what Try again would run,
         should a later one stop. */
      progress({ made, retry: [...waitingRetry, ...wanted.slice(index + 1)] });
    }
  } catch (err) {
    LOG("build import failed:", err);
    error = "The import stopped on an error.";
  } finally {
    liveImports.delete(job);
    /* Called off with nothing in and nothing older to read, there is no result
       to show. */
    if (job.cancelled && !made.length && !earlier.length && !waitingRetry.length) await progress(null);
    else {
      await progress({ done: true, made, error: error ?? null, fraction: 1,
        ...(job.cancelled ? { cancelled: true, retry: waitingRetry } : {}) });
    }
  }
  return { count, error, cancelled: job.cancelled };
}

/* A league as the trade site's address has it. It is kept with its realm; one
   without is the PC's. */
const leaguePath = (league) => (/^(poe2|xbox|sony)\//.test(league) ? league : `poe2/${league}`)
  .split("/").map(encodeURIComponent).join("/");

/* A trade page with no search run, in the league last traded in. It opens as
   the import starts and is told how it went, so its panel can turn to the
   build. The page may still be loading, so each word is repeated until heard. */
async function openTradeForBuild(label) {
  const { leagues } = await browserAPI.storage.local.get("leagues");
  const tab = await browserAPI.tabs.create({
    url: leagues?.["2"]
      ? `https://pathofexile2.com/trade/search/${leaguePath(leagues["2"])}`
      : "https://pathofexile2.com/trade",
  });
  return tellTrade(tab.id, label);
}

/* What tells the panel of a trade page how the import it is there for goes. */
function tellTrade(tabId, label) {
  let latest = null;
  const tell = async (message) => {
    latest = message;
    for (let tries = 0; tries < 60 && latest === message; tries++) {
      try {
        if (await browserAPI.tabs.sendMessage(tabId, message)) return;
      } catch (err) {
        /* Not listening yet, or the tab was closed. */
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  };
  if (label) tell({ type: "PH_IMPORT_STATUS", state: "importing", label });
  return (state, more) => tell({ type: "PH_IMPORT_STATUS", state, ...more });
}

/* On to the trade page with a build brought in from Solved Exile: the PoE 2 one
   last looked at, its search left alone, or a new one where none is open. Someone
   who has left Solved Exile meanwhile stays where they are. */
async function goToTrade(from, name) {
  if (!(await browserAPI.tabs.get(from)).active) return;
  const [open] = (await browserAPI.tabs.query({ url: TRADE_TABS }))
    .filter((tab) => /^https:\/\/([^/]+\.)?(pathofexile2\.com\/trade|pathofexile\.com\/trade2)(\/|$)/.test(tab.url))
    .sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  if (!open) return void (await openTradeForBuild(name))("ready");
  await browserAPI.tabs.update(open.id, { active: true });
  await browserAPI.windows.update(open.windowId, { focused: true });
  tellTrade(open.id)("brought");
}

/* -------------------------------------------------------------------------
   Has an imported build's page moved on?

   An import keeps the gear, gems and passives it arrived with. On request the
   page is read again, and the two are compared.
   Character stats are not looked at, as they move on their own.
   ------------------------------------------------------------------------- */

const SOURCES_KEY = "solvedSources"; // source page address -> what it held

/* A Path of Building code is zlib data in URL-safe base64. */
function decodeBuildCode(code) {
  const bytes = Uint8Array.from(atob(code.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"))).text();
}

async function encodeBuildCode(xml) {
  const stream = new Blob([xml]).stream().pipeThrough(new CompressionStream("deflate"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let text = "";
  for (let at = 0; at < bytes.length; at += 8192) text += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_");
}

function buildFingerprint(xml) {
  const attr = (tag, name) => tag.match(new RegExp(`\\b${name}="([^"]*)"`))?.[1];
  const texts = {};
  for (const [, id, body] of xml.matchAll(/<Item id="(\d+)"[^>]*>([\s\S]*?)<\/Item>/g)) {
    texts[id] = body.replace(/\{(prefix|suffix)\}/g, "").split("\n").map((line) => line.trim())
      .filter((line) => line && !/^(Unique ID:|<ModRange)/.test(line)).join("\n");
  }
  const active = xml.match(/<Items\b[^>]*\bactiveItemSet="(\d+)"/)?.[1];
  const sets = [...xml.matchAll(/<ItemSet\b([^>]*)>([\s\S]*?)<\/ItemSet>/g)];
  const worn = (sets.find((s) => attr(s[1], "id") === active) ?? sets[0])?.[2] ?? xml;
  const spec = [...xml.matchAll(/<Spec\b[^>]*?(?:\/>|>[\s\S]*?<\/Spec>)/g)]
    .map((m) => m[0])[Number(xml.match(/<Tree\b[^>]*\bactiveSpec="(\d+)"/)?.[1] ?? 1) - 1] ?? "";
  const items = {};
  for (const [tag] of worn.matchAll(/<Slot\b[^>]*>/g)) {
    const text = texts[attr(tag, "itemId")];
    if (text) items[attr(tag, "name")] = text;
  }
  for (const [tag] of spec.matchAll(/<Socket\b[^>]*>/g)) {
    const text = texts[attr(tag, "itemId")];
    if (text) items[`Jewel ${attr(tag, "nodeId")}`] = text;
  }
  return {
    items,
    /* A gem is known by its id where its name is left out. */
    gems: [...xml.matchAll(/<Gem\b[^>]*>/g)].map(([tag]) => attr(tag, "gemId") || attr(tag, "nameSpec")).filter(Boolean).sort(),
    nodes: (attr(spec.match(/<Spec\b[^>]*>/)?.[0] ?? "", "nodes") ?? "").split(",").filter(Boolean).sort(),
  };
}

/* What differs, in a few words each; nothing when the two hold the same. */
function buildChanges(before, after) {
  const changes = [];
  const slots = [...new Set([...Object.keys(before.items), ...Object.keys(after.items)])]
    .filter((slot) => before.items[slot] !== after.items[slot])
    .map((slot) => slot.replace(/^Jewel (\d+|in .+)$/, "Jewels"));
  if (slots.length) changes.push(`gear (${[...new Set(slots)].join(", ")})`);
  if (before.gems.join() !== after.gems.join()) changes.push("skill gems");
  const passives = before.nodes.filter((n) => !after.nodes.includes(n)).length
    + after.nodes.filter((n) => !before.nodes.includes(n)).length;
  if (passives) changes.push(`${passives} passive${passives === 1 ? "" : "s"}`);
  return changes;
}

const fingerprintOf = async (code) => buildFingerprint(await decodeBuildCode(code));

async function checkSource(page) {
  const stored = await browserAPI.storage.local.get(SOURCES_KEY);
  const reply = await pageCode(page);
  if (!reply.code) return { error: reply.error || "The source page couldn't be read." };
  const latest = await fingerprintOf(reply.code);
  const kept = stored[SOURCES_KEY]?.[page];
  if (!kept) return { unknown: true, code: reply.code };
  const changes = buildChanges(kept, latest);
  return changes.length ? { changes, code: reply.code } : { same: true };
}

/* The way out of a stopped import, from its result box, and whether anything is
   still in hand, which an update would cut off. */
browserAPI.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "PH_BUSY") {
    sendResponse({ busy: queued + reading > 0 || PHPageImport.importing() });
    return;
  }
  if (msg?.type === "PH_CANCEL_IMPORT") {
    cancelImports();
    sendResponse({});
    return;
  }
  if (msg?.type !== "PH_RETRY_IMPORT") return;
  const job = newImport();
  holdImport();
  enqueue((queue) => queue
    .then(async () => {
      if (job.cancelled) return liveImports.delete(job);
      const { [PROGRESS_KEY]: left } = await browserAPI.storage.local.get(PROGRESS_KEY);
      if (!left?.retry?.length) return liveImports.delete(job);
      /* Its own error is what is being retried; what arrived stays listed. */
      await browserAPI.storage.local.set({ [PROGRESS_KEY]: { ...left, done: true, error: null, retry: [],
        earlier: (left.earlier ?? []).map((run) => ({ ...run, error: null })) } });
      await importBuilds(left.retry, () => {}, job);
    })
    .catch((err) => LOG("import retry failed:", err)));
  sendResponse({});
});

browserAPI.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "PH_CHECK_SOURCE") {
    checkSource(String(msg.page))
      .catch((err) => (LOG("source check failed:", err), { error: "Couldn't read the build from its page." }))
      .then(sendResponse);
    return true;
  }
  if (msg?.type !== "PH_BRING_SOURCE") return;
  /* The newer version is its own build, so the one kept stays as it was. */
  const base = String(msg.page).split("#")[0];
  const now = new Date();
  const two = (n) => String(n).padStart(2, "0");
  const day = `${two(now.getMonth() + 1)}/${two(now.getDate())}`;
  const one = {
    code: String(msg.code),
    page: `${base}#${now.getTime()}`,
    label: `${decodeURIComponent(base.split("/").pop()).slice(0, 30)} ${day}`,
  };
  let answered = false;
  const answer = (reply) => {
    if (!answered) sendResponse(reply);
    answered = true;
  };
  const job = newImport();
  holdImport([one]);
  enqueue((queue) => queue
    .then(() => importBuilds([one], answer, job))
    .catch((err) => (LOG("build import failed:", err), { error: "Couldn't reach the Solved Exile tab." }))
    .then(({ error }) => answer({ error })));
  return true;
});

/* The build open in a Solved Exile tab, brought into the panel as the open one
   with its gear. A copy of a build held here counts as that build. */
async function bringOpen(tabId) {
  const tab = await browserAPI.tabs.get(tabId).catch(() => null);
  if (!tab?.url?.startsWith(SOLVED_URL)) return { error: "Open the build in Solved Exile, then press Alt+E there." };
  /* The list waits for the build on show to have loaded, and says which row is its. */
  const listed = await switchBuild(tab, "list");
  if (!listed.builds) return { error: listed.error ?? "Couldn't read the builds in Solved Exile. Press Alt+E to try again." };
  const { name } = await runInTab(tab, readOpenBuild, []);
  if (!name) return { error: "Open a build in Solved Exile first, then press Alt+E again." };
  const found = listed.open?.name === name ? listed.open : null;
  if (!found) return { error: `“${name}” isn't saved in Solved Exile yet. Save it there, then press Alt+E again.` };
  /* The note of its id can be another's of the same name, which then has a row too. */
  if (found.id ? listed.builds.filter((b) => b.id === found.id).length > 1 : found.twin) {
    return { error: `Several builds in Solved Exile are called “${name}”. Open the one you want from its Builds list, then press Alt+E again.` };
  }
  const read = await readGear(tab, found, false, () => {});
  if (read.cancelled) return read;
  if (!read.items) return { error: read.error ?? "The gear wasn't read. Press Alt+E to try again." };
  const stored = await browserAPI.storage.local.get([IMPORTS_KEY,
    "solvedGear", "solvedGearAt", "solvedHiddenBuilds"]);
  const [own, copy] = (found.id && Object.entries(await remoteCopies()).find(([, r]) => r.build.id === found.id)) || [];
  /* An older copy would put old gear over a newer import. */
  if (copy?.stale && stored[IMPORTS_KEY] && Object.values(stored[IMPORTS_KEY]).some((b) => b.id === own)) {
    return { error: `This is an older copy of “${found.name}”, which is already in Trade Helper. Press “Open build on Solved Exile” there to bring it up to date.` };
  }
  const build = Object.values(stored[IMPORTS_KEY] ?? {}).find((b) => b.id === own)
    ?? { id: found.id, name: found.name, level: found.level, cls: found.cls };
  const key = build.id ?? `${build.name}|${build.level ?? ""}`; // as the panel looks it up
  await browserAPI.storage.local.set({
    solvedGear: { ...stored.solvedGear, [key]: read.items },
    solvedGearAt: { ...stored.solvedGearAt, [key]: Date.now() },
    solvedHiddenBuilds: (stored.solvedHiddenBuilds ?? []).filter((h) => (h.id && build.id ? h.id !== build.id : h.name !== build.name)),
    ...await openedInstead(build),
  });
  await goToTrade(tabId, build.name).catch((err) => LOG("trade page not shown:", err));
  return { name: build.name };
}

/* What the page importer (page-import.js) needs of the panel's side. */
const busyWithSolved = () => queued > 0;

/* The pages already imported, for asking before one is imported again. */
async function importedPages() {
  const stored = await browserAPI.storage.local.get([IMPORTS_KEY, "solvedHiddenBuilds"]);
  return Object.keys(stored[IMPORTS_KEY] ?? {}).filter((url) =>
    !(stored.solvedHiddenBuilds ?? []).some((h) => h.id === stored[IMPORTS_KEY][url].id));
}

/* The build open in a Solved Exile tab, once whatever is under way there is over. */
function bringOpenBuild(tabId) {
  return new Promise((resolve) => {
    enqueue((queue) => queue
      .then(() => bringOpen(tabId))
      .catch((err) => (LOG("build not brought in:", err), { error: "Couldn't read the build. Press Alt+E to try again." }))
      .then(resolve));
  });
}

/* Builds read from a page, as { code, page, label } each. Answers once the
   first is in; the rest arrive after it. `owner` is given a `stop` that calls
   off this import and no other. */
function importPages(builds, owner = {}) {
  const wanted = builds.map((b) => ({ code: b.code, page: String(b.page ?? ""), label: String(b.label ?? "").slice(0, 40) }));
  if (!wanted.length) return Promise.resolve({ error: "That build code couldn't be read." });
  const trade = openTradeForBuild(wanted.length > 1 ? "the new build" : wanted[0].label)
    .catch((err) => (LOG("trade tab failed:", err), () => {}));
  const report = (state, more) => trade.then((tell) => tell(state, more));
  return new Promise((answer) => {
    const job = newImport();
    owner.stop = () => cancelImports(job);
    job.drop = () => { answer({ cancelled: true }); report("cancelled"); };
    holdImport(wanted);
    enqueue((queue) => queue
      .then(() => importBuilds(wanted, (first) => { answer(first); report("ready"); }, job))
      .catch((err) => (LOG("build import failed:", err), { count: 0, error: "The import stopped on an error." }))
      .then(({ count, error, cancelled }) => {
        liveImports.delete(job);
        if (cancelled) {
          answer({ cancelled: true });
          /* With a build in, the panel already has it. */
          if (!count) report("cancelled");
          return;
        }
        answer({ error });
        if (error) report("failed", { error });
        else if (count > 1) report("finished", { count });
      }));
  });
}

/* From the popup's import question, and the Cancel on the cover over a page. */
browserAPI.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "PH_PAGE_IMPORT_STATE") {
    sendResponse({ busy: PHPageImport.importing() });
    return;
  }
  if (msg?.type === "PH_PAGE_IMPORT_CANCEL") {
    sendResponse({ running: PHPageImport.importing() });
    PHPageImport.cancelImport();
    return;
  }
  /* The rest is asked by the popup, which is in no tab. */
  if (sender.tab) return;
  if (msg?.type === "PH_PAGE_IMPORT_START") {
    PHPageImport.startImport(msg.tabId, msg.plan, msg.answer);
    sendResponse({});
    return;
  }
  if (msg?.type !== "PH_PAGE_IMPORT_ASK") return;
  (PHPageImport.importing()
    ? Promise.resolve({ say: "A build is already being imported." })
    : browserAPI.tabs.get(msg.tabId).then(PHPageImport.prepareImport))
    .catch((err) => (LOG("page not read:", err), { say: "Couldn't read this page. Reload it and press Alt+E again." }))
    .then(sendResponse);
  return true;
});

LOG("service worker started");
