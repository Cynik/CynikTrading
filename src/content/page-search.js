/* =========================================================================
   page-search.js — runs a saved search on the trade page already open.
   =========================================================================
   Loading a search's address costs two requests against the site's search
   limit: the page, then the search it runs. An address holds the search
   itself (gzipped JSON), so it can be read here and given to the open page,
   which then sends only the search. It also reads the leagues on offer from
   the page's own list, as the site refuses to be asked for them.

   This file runs in the page's own world, to reach the page's app. The rest
   of the extension talks to it with two cancelable events, each carrying an
   address: "ph-can-search" asks whether it can be run here, and
   "ph-run-search" runs it. Cancelling the event answers yes. Anything this
   can't run is left to be loaded as a page. "ph-ask-leagues" is answered by
   "ph-leagues", which carries them as JSON, once the page has its list, and
   "ph-ask-search" by "ph-search", which says what search the results on the
   page came from. "ph-take-typed" says that an item's name is being typed.

   The site renews its sign-in before it changes the address, and where that
   hangs the results change under the old address. So the address is looked at
   after each search, and brought up to date if the site hasn't done it.
   ========================================================================= */

(() => {
  /* This file stays in the page when the extension updates, so a newer copy
     puts an end to the one before it. */
  window.phPageSearch?.abort();
  const life = window.phPageSearch = new AbortController();

  /* The component that owns searching. It is looked for again if the page has
     replaced it. */
  let held = null;
  let lookAt = 0; // when a page without one is looked through again
  function searcher() {
    if (held && !held.isUnmounted) return held.proxy;
    if (Date.now() < lookAt) return null;
    for (const component of components()) {
      const own = component.proxy;
      if (["load", "doSearch", "updateUrl"].every((name) => typeof own?.[name] === "function")) {
        held = component;
        takeAsTyped(own.$store);
        return own;
      }
    }
    lookAt = Date.now() + 2000;
    return null;
  }

  /* The "~" put before an item's name makes the list match loosely. A name
     searched as typed, not picked from that list, is taken letter for letter
     by the site and would find nothing with it, so there it is left off. */
  const asTyped = (term) => term?.replace(/^~\s*/, "") || null;
  let unwatch = null;
  function takeAsTyped(store) {
    unwatch?.();
    unwatch = store?.watch?.((state) => state.persistent?.term, (term) => {
      if (!term?.startsWith("~")) return;
      const { name, type, disc } = store.state.persistent;
      store.commit("setItem", { name, type, disc, term: asTyped(term) });
    }, { immediate: true });
  }
  life.signal.addEventListener("abort", () => unwatch?.());

  /* Every component on the page. It holds more than one app, and the trade one
     is not the first. */
  function* components() {
    const nodes = [document.getElementById("trade"), ...document.querySelectorAll("body, body *")];
    for (const app of new Set(nodes.map((node) => node?.__vue_app__).filter(Boolean))) {
      const stack = [app._instance?.subTree ?? app._container?._vnode];
      while (stack.length) {
        const node = stack.pop();
        if (!node || typeof node !== "object") continue;
        if (Array.isArray(node)) { stack.push(...node); continue; }
        if (node.component) {
          yield node.component;
          stack.push(node.component.subTree);
        }
        if (Array.isArray(node.children)) stack.push(...node.children);
        if (node.suspense) stack.push(node.suspense.activeBranch);
      }
    }
  }

  const REALMS = ["xbox", "sony", "poe2"];

  /* /trade[2]/search/[realm/]league/search */
  function parts(url) {
    const at = new URL(url, location.href);
    const [base, type, ...rest] = at.pathname.split("/").slice(1);
    const realm = REALMS.includes(rest[0]) ? rest.shift() : null;
    const [league, slug, more] = rest;
    return { origin: at.origin, base, type, realm, league, slug, more };
  }

  /* The page to run this on, when the address is a search this page could
     have made itself and its app is where it is expected. */
  function target(url) {
    try {
      const to = parts(url);
      const here = parts(location.href);
      const same = to.origin === location.origin && to.base === here.base && to.type === "search"
        && here.type === "search" && to.realm === here.realm && !to.more && to.slug?.startsWith("H4sI");
      const own = same ? searcher() : null;
      return own?.$store?.state?.persistent ? { own, to } : null;
    } catch {
      return null;
    }
  }

  async function read(slug) {
    const bytes = Uint8Array.from(atob(slug.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return JSON.parse(await new Response(stream).text());
  }

  /* The page's form, filled as the search says. */
  function formFor(query, league, before) {
    /* A named or typed item may carry the variant it means. */
    const plain = (value) => (value && typeof value === "object" ? value.option : value) ?? null;
    return {
      id: null,
      tab: "search",
      name: plain(query.name),
      type: plain(query.type),
      disc: query.name?.discriminator ?? query.type?.discriminator ?? null,
      term: asTyped(query.term),
      realm: before.realm,
      league,
      status: query.status?.option ?? null,
      filters: query.filters ?? {},
      stats: query.stats?.length ? query.stats : [{ type: "and", filters: [] }],
      exchange: JSON.parse(JSON.stringify(before.exchange)),
    };
  }

  /* The site's own change of address takes well under a tenth of this. */
  const SETTLE_MS = 1000;
  async function settle() {
    try {
      const own = life.signal.aborted ? null : searcher();
      if (!own) return;
      const slug = await own.stateUrl();
      const form = own.$store.state.persistent;
      const here = parts(location.href);
      if (form.tab !== "search" || here.type !== "search" || !slug || !form.league) return;
      const realm = REALMS.includes(form.realm) ? form.realm : null;
      if (here.slug === slug && here.realm === realm && decodeURIComponent(here.league) === form.league) return;
      const name = encodeURIComponent(form.league).replace(/%28/g, "(").replace(/%29/g, ")");
      const path = ["", here.base, "search", realm, name, slug, own.searchLive ? "live" : null]
        .filter((part) => part !== null).join("/");
      /* The site keeps the form in the entry too, and fills it from there on Back. */
      history.replaceState({ ...history.state, ...JSON.parse(JSON.stringify(form)), current: path }, "", path);
    } catch { /* the address stays as the site left it */ }
  }

  async function run({ own, to }, url) {
    try {
      const query = await read(to.slug);
      own.load(formFor(query, decodeURIComponent(to.league), own.$store.state.persistent));
      /* A history entry of its own, so Back returns to the search before. */
      history.pushState(history.state, "", location.href);
      own.doSearch(true, false);
      await own.updateUrl();
      setTimeout(settle, SETTLE_MS);
    } catch {
      location.assign(url);
    }
  }

  /* The item box is in use, on either game. */
  document.addEventListener("ph-take-typed", () => { searcher(); }, { signal: life.signal });

  document.addEventListener("ph-can-search", (event) => {
    if (target(event.detail)) event.preventDefault();
  }, { signal: life.signal });

  document.addEventListener("ph-run-search", (event) => {
    const found = target(event.detail);
    if (!found) return;
    event.preventDefault();
    run(found, event.detail);
  }, { signal: life.signal });

  let settled = null; // the last search whose address was looked at
  document.addEventListener("ph-ask-search", () => {
    const active = searcher()?.$store?.state?.transient?.search?.active;
    if (!active?.localId || active.type !== "search") return;
    if (active.localId !== settled) {
      settled = active.localId;
      setTimeout(settle, SETTLE_MS);
    }
    /* Only an ID that holds the search itself can stand in for the address. */
    if (active.id && !active.id.startsWith("H4sI")) return;
    const detail = JSON.stringify({
      run: active.localId, slug: active.id ?? null, realm: active.realm ?? null, league: active.league ?? null,
    });
    document.dispatchEvent(new CustomEvent("ph-search", { detail }));
  }, { signal: life.signal });

  document.addEventListener("ph-ask-leagues", () => {
    for (const { props } of components()) {
      const list = props?.options;
      if (!Array.isArray(list) || !list.length || !list.every((one) => one?.id && one.realm)) continue;
      const detail = JSON.stringify(list.map(({ id, realm }) => ({ id, realm })));
      document.dispatchEvent(new CustomEvent("ph-leagues", { detail }));
      return;
    }
  }, { signal: life.signal });
})();
