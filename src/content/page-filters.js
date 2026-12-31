/* =========================================================================
   page-filters.js — drags stat filters between the trade site's groups.
   =========================================================================
   A stat filter is dragged by its name to another place in its group, into
   another group, or onto "Add Stat Group" for a group of its own. Ctrl leaves
   the original where it is. Only the page's form changes: nothing is searched
   until Search is pressed.

   This file runs in the page's own world, to reach the form the page's app
   keeps. Where the page isn't laid out as expected nothing can be dragged,
   and the page works as it does by itself.
   ========================================================================= */

(() => {
  /* This file stays in the page when the extension updates, so a newer copy
     puts an end to the one before it. */
  window.phPageFilters?.abort();
  const life = window.phPageFilters = new AbortController();

  const plain = (value) => JSON.parse(JSON.stringify(value));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  /* A filter as a group of that kind holds it: weighted ones give each a
     weight beside its numbers. */
  function fitted(filter, type) {
    const { weight, ...value } = filter.value ?? {};
    if (/^weight/.test(type)) value.weight = weight ?? 1;
    const { value: old, ...rest } = filter;
    return old || Object.keys(value).length ? { ...rest, value } : rest;
  }

  /* What to tell the page's form, step by step. The filter is put in its new
     place before it leaves the old one. */
  function plan(stats, from, to, copy) {
    const source = stats[from.group];
    const filter = plain(source.filters[from.index]);
    const steps = [];
    /* Rewrites a group's filters from the first that differs. */
    const rewrite = (group, next) => {
      const now = plain(stats[group].filters);
      next.forEach((value, index) => {
        if (!same(value, now[index])) steps.push(["setStatFilter", { group, index, value }]);
      });
      for (let index = now.length - 1; index >= next.length; index--) steps.push(["removeStatFilter", { group, index }]);
    };
    const without = plain(source.filters).filter((_, index) => index !== from.index);
    if (to.fresh) {
      /* A second group asking for everything would add nothing to the first. */
      const type = source.type === "and" ? "count" : source.type;
      steps.push(["pushStatGroup", { type, filters: [fitted(filter, type)] }]);
      if (type === "count") steps.push(["setStatGroupValue", { group: stats.length, value: { min: 1 } }]);
      if (!copy) rewrite(from.group, without);
    } else if (to.group === from.group) {
      without.splice(to.index - (to.index > from.index ? 1 : 0), 0, filter);
      rewrite(from.group, without);
    } else {
      const next = plain(stats[to.group].filters);
      next.splice(to.index, 0, fitted(filter, stats[to.group].type));
      rewrite(to.group, next);
      if (!copy) rewrite(from.group, without);
    }
    return steps;
  }
  life.plan = plan; // for the tests

  /* The page holds more than one app; the trade one has the form. Looked for
     at each drag, as the page may have replaced it. */
  let store = null;
  function form() {
    const nodes = [document.getElementById("trade"), ...document.querySelectorAll("body, body *")];
    store = nodes.map((node) => node?.__vue_app__?.config.globalProperties.$store)
      .find((one) => one?.state?.persistent?.stats) ?? null;
    return store;
  }

  /* The groups on show, matched to the form's by their order. */
  const PANE = ".search-advanced-pane.brown";
  function layout() {
    const pane = document.querySelector(PANE);
    const stats = pane && form()?.state.persistent.stats;
    const nodes = pane ? [...pane.querySelectorAll(":scope > .filter-group")] : [];
    if (!stats || nodes.length !== stats.length) return null;
    const groups = nodes.map((node, at) => {
      const rows = [...node.querySelectorAll(":scope > .filter-group-body > .filter")]
        .filter((row) => row.querySelector(":scope > .input-group-btn .remove-btn"));
      return { node, rows, size: stats[at].filters.length, open: rows.length === stats[at].filters.length && node.classList.contains("expanded") };
    });
    const add = pane.querySelector(":scope > .filter .filter-group-select")?.closest(".filter");
    return { pane, stats, groups, add };
  }

  /* Where a filter let go here would land. */
  function placeAt(x, y, { pane, groups, add }) {
    const across = pane.getBoundingClientRect();
    if (x < across.left - 20 || x > across.right + 20) return null;
    const within = (box, room) => y >= box.top - room && y <= box.bottom + room;
    if (add && within(add.getBoundingClientRect(), 4)) return { fresh: true, box: add.getBoundingClientRect() };
    const group = groups.findIndex(({ node }) => within(node.getBoundingClientRect(), 8));
    if (group < 0) return null;
    const { node, rows, size, open } = groups[group];
    if (!open) return { group, index: size, box: node.getBoundingClientRect(), whole: true };
    const boxes = rows.map((row) => row.getBoundingClientRect());
    const index = boxes.filter((box) => y > box.top + box.height / 2).length;
    const next = boxes[index] ?? node.querySelector(":scope > .filter-group-body > .filter:last-child")?.getBoundingClientRect();
    const line = index && index === boxes.length ? boxes[index - 1].bottom : next?.top;
    return { group, index, box: next ?? node.getBoundingClientRect(), line };
  }

  let drag = null;
  const START = 6; // how far a press moves before it is a drag

  function mark() {
    const { ghost, spot, x, y, copy, label, from } = drag;
    const to = drag.to = placeAt(x, y, drag.view);
    /* Within its own group it only moves. */
    ghost.textContent = copy && to?.group !== from.group ? `Copy: ${label}` : label;
    ghost.style.left = `${x + 14}px`;
    ghost.style.top = `${y + 10}px`;
    ghost.classList.toggle("ph-filter-nowhere", !to);
    spot.hidden = !to;
    if (!to) return;
    const whole = to.fresh || to.whole;
    spot.classList.toggle("ph-filter-around", Boolean(whole));
    spot.style.left = `${to.box.left}px`;
    spot.style.width = `${to.box.width}px`;
    spot.style.top = `${whole ? to.box.top : to.line - 1}px`;
    spot.style.height = whole ? `${to.box.height}px` : "2px";
  }

  /* Held near the window's top or bottom, the page scrolls under it. The line
     keeps to its place however the page is scrolled. */
  function creep() {
    if (!drag?.ghost) return;
    const by = drag.y < 40 ? -10 : drag.y > window.innerHeight - 40 ? 10 : 0;
    if (by) window.scrollBy({ top: by, behavior: "instant" });
    mark();
    drag.frame = requestAnimationFrame(creep);
  }

  function begin() {
    const view = layout();
    const group = view?.groups.findIndex(({ rows }) => rows.includes(drag.row)) ?? -1;
    if (group < 0 || !view.groups[group].open) return stop();
    drag.view = view;
    drag.was = plain(view.stats);
    drag.from = { group, index: view.groups[group].rows.indexOf(drag.row) };
    drag.label = drag.row.querySelector(".filter-title")?.innerText.replace(/\s+/g, " ").trim() ?? "";
    drag.ghost = document.createElement("div");
    drag.ghost.className = "ph-filter-ghost";
    drag.spot = document.createElement("div");
    drag.spot.className = "ph-filter-spot";
    document.body.append(drag.spot, drag.ghost);
    drag.row.classList.add("ph-filter-held");
    document.documentElement.classList.add("ph-filter-dragging");
    getSelection()?.removeAllRanges();
    creep();
  }

  function stop() {
    if (!drag) return;
    cancelAnimationFrame(drag.frame);
    drag.ghost?.remove();
    drag.spot?.remove();
    drag.row.classList.remove("ph-filter-held");
    document.documentElement.classList.remove("ph-filter-dragging");
    drag = null;
  }

  function drop() {
    const { from, to, copy, was } = drag;
    /* The form may have been changed meanwhile, by a search or another tab. */
    const now = layout();
    const still = now && same(plain(now.stats), was) && now.groups[from.group].rows[from.index] === drag.row;
    stop();
    if (!to || !still) return;
    const steps = plan(now.stats, from, to, copy);
    /* All of it or none, or the filter could leave one group and reach no other. */
    if (!steps.every(([name]) => store._mutations?.[name])) return;
    for (const [name, payload] of steps) store.commit(name, payload);
  }

  /* Called off with the button still down, whose release is no press either. */
  let calledOff = false;
  function cancel() {
    calledOff ||= Boolean(drag?.ghost);
    stop();
  }

  /* The press ends in a click, which on a name opens its list. */
  function hush() {
    const quiet = (click) => { click.preventDefault(); click.stopImmediatePropagation(); };
    document.addEventListener("click", quiet, { capture: true, once: true });
    setTimeout(() => document.removeEventListener("click", quiet, true));
  }

  const on = (type, run, options) => document.addEventListener(type, run, { capture: true, signal: life.signal, ...options });

  on("pointerdown", (e) => {
    stop();
    calledOff = false;
    if (e.button || e.pointerType === "touch" || !document.getElementById("ph-styles")) return;
    const row = e.target.closest?.(".filter-title")?.closest(`${PANE} .filter-group-body > .filter`);
    if (row && !e.target.closest("input, button, .multiselect")) drag = { row, x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY };
  });
  on("pointermove", (e) => {
    if (!drag) return;
    /* Let go outside the window. */
    if (!(e.buttons & 1)) return stop();
    Object.assign(drag, { x: e.clientX, y: e.clientY, copy: e.ctrlKey || e.metaKey });
    if (!drag.ghost && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) < START) return;
    if (!drag.ghost) begin();
    if (drag) mark();
  });
  on("pointerup", (e) => {
    if (drag?.ghost || calledOff) hush();
    calledOff = false;
    if (!drag?.ghost) return stop();
    Object.assign(drag, { x: e.clientX, y: e.clientY, copy: e.ctrlKey || e.metaKey });
    mark();
    drop();
  });
  on("pointercancel", stop);
  on("selectstart", (e) => { if (drag) e.preventDefault(); });
  on("dragstart", (e) => { if (drag) e.preventDefault(); });
  for (const type of ["keydown", "keyup"]) {
    on(type, (e) => {
      if (!drag?.ghost) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        return cancel();
      }
      drag.copy = e.ctrlKey || e.metaKey;
      mark();
    });
  }
  window.addEventListener("blur", cancel, { signal: life.signal });
  life.signal.addEventListener("abort", stop);
})();
