/* =========================================================================
   lifecycle.js — lets an update replace the extension on an open page.
   =========================================================================
   Loaded first. After the extension reloads, the new copy's scripts are put
   into the open trade page, and the old copy has to leave: it stops its
   listeners, timers and watchers, and takes away what it added to the page.
   The page itself, and what it has searched for, stays as it is.

   What the old copy attached is known because everything the later scripts
   attach passes through here.
   ========================================================================= */

(() => {
  if (!globalThis.document?.dispatchEvent || !globalThis.EventTarget) return;
  const RETIRE = "ph-retire";
  const SCROLL_KEY = "ph.retiredScroll";

  const extension = (globalThis.browser ?? globalThis.chrome)?.runtime;

  /* A copy still on the page is told to go before this one takes its place.
     One that can't answer, its scripts already gone as Firefox does on a
     reload, has what it left on the page taken away here. */
  const unanswered = document.dispatchEvent(new CustomEvent(RETIRE, { cancelable: true }));
  if (unanswered && document.querySelector("#ph-panel, #ph-styles")) clear();
  window.PH = {};

  /* The styles are an element of this copy's own, so they leave with it. A
     stylesheet named in the manifest would stay on the page after an update.
     First in the head, so the site's rules still win a tie. */
  if (extension?.getURL) {
    const sheet = document.createElement("link");
    sheet.id = "ph-styles";
    sheet.rel = "stylesheet";
    sheet.href = extension.getURL("src/content/panel.css");
    window.PH.styled = new Promise((done) => { sheet.onload = sheet.onerror = done; });
    (document.head ?? document.documentElement).prepend(sheet);
  }

  /* The object bare names like setTimeout resolve on: the window in Chrome,
     the script's own sandbox in Firefox. */
  const scope = globalThis;
  const life = new AbortController();
  const proto = EventTarget.prototype;
  const native = {
    add: proto.addEventListener,
    setTimeout: scope.setTimeout,
    setInterval: scope.setInterval,
    requestAnimationFrame: scope.requestAnimationFrame,
    MutationObserver: scope.MutationObserver,
    ResizeObserver: scope.ResizeObserver,
    IntersectionObserver: scope.IntersectionObserver,
  };
  const timeouts = new Set();
  const intervals = new Set();
  const frames = new Set();
  const watchers = new Set();

  proto.addEventListener = function (type, listener, options) {
    const target = this ?? scope;
    /* A signal's own listeners are how the others are taken off. */
    if (target instanceof AbortSignal) return native.add.call(target, type, listener, options);
    const given = typeof options === "boolean" ? { capture: options } : { ...options };
    given.signal = given.signal ? AbortSignal.any([given.signal, life.signal]) : life.signal;
    return native.add.call(target, type, listener, given);
  };
  scope.setTimeout = (run, ms, ...args) => {
    const id = native.setTimeout.call(scope, (...got) => { timeouts.delete(id); run(...got); }, ms, ...args);
    timeouts.add(id);
    return id;
  };
  scope.setInterval = (run, ms, ...args) => {
    const id = native.setInterval.call(scope, run, ms, ...args);
    intervals.add(id);
    return id;
  };
  /* A redraw already queued would otherwise rebuild what was just taken away. */
  if (native.requestAnimationFrame) {
    scope.requestAnimationFrame = (run) => {
      const id = native.requestAnimationFrame.call(scope, (at) => { frames.delete(id); run(at); });
      frames.add(id);
      return id;
    };
  }
  for (const name of ["MutationObserver", "ResizeObserver", "IntersectionObserver"]) {
    const Native = native[name];
    if (!Native) continue;
    scope[name] = function (...args) {
      const watcher = new Native(...args);
      watchers.add(new WeakRef(watcher));
      return watcher;
    };
  }

  /* What was added to the page, and the marks left on the site's own parts. */
  function clear() {
    for (const copy of document.querySelectorAll("button.ph-copy")) copy.classList.add("hidden");
    const top = [document.documentElement, document.body];
    for (const node of document.querySelectorAll('[id^="ph-"], [class^="ph-"]')) {
      if (!top.includes(node)) node.remove();
    }
    for (const node of [...top, ...document.querySelectorAll("*")]) {
      for (const name of [...node.classList]) if (name.startsWith("ph-")) node.classList.remove(name);
      for (const { name } of [...node.attributes]) {
        if (name.startsWith("ph-") || name.startsWith("data-ph")) node.removeAttribute(name);
      }
    }
    for (const node of top) {
      for (const name of [...node.style]) if (name.startsWith("--ph")) node.style.removeProperty(name);
    }
  }

  /* Answers the update while the extension this copy belongs to is still the
     running one, so it is left where it is. */
  native.add.call(document, "ph-alive", (event) => {
    if (extension?.id) event.preventDefault();
  }, { signal: life.signal });

  native.add.call(document, RETIRE, (event) => {
    /* Saying so tells the update this page can be taken over without a load. */
    event.preventDefault();
    sessionStorage.setItem(SCROLL_KEY, String(window.scrollY));
    life.abort();
    for (const id of timeouts) clearTimeout(id);
    for (const id of intervals) clearInterval(id);
    for (const id of frames) cancelAnimationFrame(id);
    for (const ref of watchers) ref.deref()?.disconnect();
    proto.addEventListener = native.add;
    for (const name of Object.keys(native)) if (name !== "add") scope[name] = native[name];
    clear();
  }, { once: true });

  /* Taking the panel away and back can move the page, so it is put back. */
  const scrolled = sessionStorage.getItem(SCROLL_KEY);
  if (scrolled !== null) {
    sessionStorage.removeItem(SCROLL_KEY);
    for (const wait of [300, 900]) native.setTimeout.call(scope, () => window.scrollTo(0, Number(scrolled)), wait);
  }
})();
