/* What a press in the panel opens grows out from under its title, and what it
   closes rolls back up into it. Only the parts that came or went with the
   press move, so redraws, tab changes and scrolling stay still. */

window.PH = window.PH || {};

PH.unfold = (() => {
  const BODIES = ".ph-folder-body, .ph-build-section-body, .ph-hung, .ph-build-flat";
  const PARTS = `${BODIES}, .ph-saved-row`;
  const DURATION = 200;
  const ownerOf = (node) => {
    const owner = node.closest("[data-id], [data-sub]")?.dataset;
    return owner?.id ?? (owner?.sub ? `sub-${owner.sub}` : "");
  };
  /* A part's name outlasts a redraw: its kind and whose it is. */
  const nameOf = (node) => `${node.classList[0]}:${ownerOf(node)}`;
  const parts = (panel, selector) => [...panel.querySelectorAll(selector)].filter((node) => !node.closest("[data-closing]"));

  /* Takes a part, already on the page, from one height to another. */
  function slide(node, from, to) {
    /* Its padding opens and shuts along with it. */
    const { paddingTop, paddingBottom } = getComputedStyle(node);
    /* Shut, it also gives up the list's gap, so nothing jumps as it goes. */
    const { marginTop, marginBottom } = getComputedStyle(node);
    const gap = parseFloat(getComputedStyle(node.parentElement).rowGap) || 0;
    const frame = (height) => ({ height: `${height}px`, paddingTop: height ? paddingTop : "0px",
      marginBottom: height ? marginBottom : `${-gap - parseFloat(marginTop)}px`,
      paddingBottom: height ? paddingBottom : "0px", boxSizing: "border-box", minHeight: 0, overflow: "hidden",
      /* The list is a flex column, which would squash it to the room left. */
      flexShrink: 0 });
    return node.animate([frame(from), frame(to)], { duration: DURATION, easing: "ease-out", fill: to ? "none" : "forwards" });
  }

  /* What hangs under the nameplate can run far past the foot of the list. Only
     what shows is moved, so a long one travels no faster than a short one. */
  const shown = (node, height) => {
    const list = node.closest(".ph-body");
    return list && node.matches(".ph-hung, .ph-slides") ? Math.min(height, list.clientHeight) : height;
  };

  /* Told once a part has finished moving: an animation ends with no event, and
     what is placed by the list's layout has to look again. */
  const settled = (node, animation) => animation.finished?.then(() => node.dispatchEvent(new CustomEvent("ph-settled", { bubbles: true })), () => {});

  let scrolled = null; // how far down the list was at the latest press
  /* From `from` to the height it has now. False while there is nothing to do yet. */
  function grow(node, from = 0) {
    if (!node?.animate) return false;
    const list = node.closest(".ph-body");
    const inside = node.closest(".ph-capped");
    const held = inside?.style.maxHeight;
    list?.phFit?.();
    const to = node.getBoundingClientRect().height;
    if (Math.abs(to - from) < 4) return false;
    /* Shutting, a folder that scrolls inside keeps its height until the slide
       is over, or it would show all it holds meanwhile. */
    if (to < from && held) {
      inside.classList.add("ph-capped");
      inside.style.maxHeight = held;
    }
    if (to < from && scrolled !== null) list?.phGlide?.(scrolled, DURATION);
    settled(node, slide(node, from, shown(node, to)));
    return true;
  }

  /* A redraw has already dropped the part, so it goes back where it was just
     long enough to roll up. */
  function roll(panel, { node, height, kind, owner }) {
    const list = panel.querySelector(".ph-body");
    const home = owner
      ? [...panel.querySelectorAll("[data-id], [data-sub]")].find((n) => ownerOf(n) === owner && n.classList.contains(kind))
      : list;
    if (!home || !node.animate) return;
    node.dataset.closing = "true";
    node.style.pointerEvents = "none";
    if (home === list) home.prepend(node);
    else home.append(node);
    /* A redrawn folder that scrolls inside gets its height back first. */
    list?.phFit?.();
    slide(node, shown(node, height), 0).finished.finally(() => node.remove());
  }

  let watcher = null;
  let timer = null;
  const stop = () => {
    watcher?.disconnect();
    watcher = null;
    clearTimeout(timer);
  };

  globalThis.document?.addEventListener("click", (e) => {
    const panel = e.target.closest?.("#ph-panel");
    /* A tab change shows a different list, which is not an opening. */
    if (!panel || e.target.closest("[data-tab]")) return;
    stop();
    scrolled = panel.querySelector(".ph-body")?.scrollTop ?? null;
    for (const node of panel.querySelectorAll("[data-closing]")) node.remove();
    const seen = new Set(parts(panel, PARTS).map(nameOf));
    const open = new Map(parts(panel, BODIES).map((node) => [nameOf(node), {
      node, height: node.getBoundingClientRect().height, owner: ownerOf(node),
      kind: node.parentElement.classList[0],
    }]));
    watcher = new MutationObserver(() => {
      const now = parts(panel, PARTS);
      const names = new Set(now.map(nameOf));
      const gone = [...open].filter(([name, was]) => !was.node.isConnected && !names.has(name));
      for (const [name, was] of gone) {
        open.delete(name);
        /* A part inside another that went rolls up with it, not again after. */
        if (gone.some(([, other]) => other !== was && other.node.contains(was.node))) continue;
        roll(panel, was);
      }
      const fresh = now.filter((node) => !seen.has(nameOf(node)));
      for (const node of fresh) {
        /* A part inside another new one moves with it. One still being filled
           is tried again when its contents arrive. */
        const carried = fresh.some((other) => other !== node && other.contains(node));
        if (carried || grow(node)) seen.add(nameOf(node));
      }
    });
    watcher.observe(panel, { childList: true, subtree: true });
    /* A slide later than this isn't the press's doing. */
    timer = setTimeout(() => { stop(); scrolled = null; }, 800);
  }, true);

  /* Rolls a part up where it stands, for the caller to take away after. */
  const shut = (node) => (node?.animate ? slide(node, node.getBoundingClientRect().height, 0).finished : Promise.resolve());

  /* A shut part is held at no height until this, for one that stays on the page. */
  const release = (node) => node?.getAnimations?.().forEach((animation) => animation.cancel());

  return { grow, shut, release };
})();
