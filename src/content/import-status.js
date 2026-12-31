/* What an import from a guide page is doing, shown on the build bar's load
   button: it turns while builds come in, a press shows how far it has got, and
   the end is shown until it is acknowledged, so it can't be missed. With no
   build bar to carry it, the same box sits under the tabs. */

window.PH = window.PH || {};

PH.importStatus = (() => {
  const KEY = "solvedImportProgress";
  const QUEUED = "solvedImportQueued"; // one waiting for Solved Exile to be free
  let latest = null;
  let held = null;
  const STALE_MS = 300000;
  const DONE_MS = 5000; // how long a successful result stays up
  let state = null;
  let panel = null;
  let box = null; // the progress or result, wherever it is
    let open = false; // asked for, or opened by the end of the run
  let cancelling = false; // Cancel pressed, the run not yet over
  let pressing = false;
  let dragging = false; // a drag cancels the pointer, so it is told apart
  let ticking = 0;
  let bareAt = 0; // when the load button was last found missing

  const gone = (s) => !s || (!s.done && Date.now() - s.updatedAt > STALE_MS);
  const wrong = () => Boolean(state?.error || state?.earlier?.some((run) => run.error));
  const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const title = () => (state.done ? "Show how the import ended" : "Show import progress");
  const mood = () => (!state.done ? "ph-load-working" : wrong() ? "ph-load-failed" : "ph-load-done");
  const button = () => [...(panel?.querySelectorAll(".ph-load-tool") ?? [])].find((b) => b.getClientRects().length);

  function tool() {
    return PH.ui.iconButton(PH.ui.icon("refresh"), {
      title: title(),
      class: `ph-bar-tool ph-load-tool ${mood()}`,
      onClick: () => {
        open = !open;
        paint();
      },
    });
  }

  /* A result that has been read, or needs no reading. */
  const stopImport = () => {
    cancelling = true;
    PH.browserAPI.runtime.sendMessage({ type: "PH_CANCEL_IMPORT" });
    paint();
  };

  /* What could disturb the load takes no press or key until it ends. */
  const HELD = [".ph-plate-top > :not(.ph-load-cover)", ".ph-build-tools > :not(.ph-load-tool)", ".ph-others", ".ph-check-btn"].join();
  const hold = (on) => panel?.querySelectorAll(HELD).forEach((node) => { node.inert = on; });

  const clearCovers = () => {
    panel?.querySelectorAll(".ph-load-cover").forEach((c) => c.remove());
    hold(false);
  };

  /* The estimate from the pace so far, once there is enough to go by. */
  function timing({ startedAt, fraction = 0 }) {
    const spent = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
    const left = fraction > 0.2 && fraction < 1 ? Math.round((spent * (1 - fraction)) / fraction) : null;
    return left === null ? `${clock(spent)} so far` : `About ${clock(left)} left`;
  }

  /* The character bar carries the whole load: the step, how far it has got,
     how long is left and the way out. A redraw brings a new bar, so it is put
     back as needed. */
  function cover() {
    const { el } = PH.ui;
    for (const bar of panel.querySelectorAll(".ph-plate-top")) {
      let own = bar.querySelector(":scope > .ph-load-cover");
      if (!own) {
        own = el("div", { class: "ph-load-cover", role: "status" },
          el("div", { class: "ph-load-title", text: "Loading New Build" }),
          el("div", { class: "ph-load-step" }, el("span", { class: "ph-load-stage" }), el("span", { class: "ph-load-time" })),
          el("button", { type: "button", class: "ph-btn ph-load-cancel", onclick: stopImport }));
        bar.append(own);
      }
      const { stage } = state;
      own.querySelector(".ph-load-stage").textContent = stage ?? "";
      own.querySelector(".ph-load-time").textContent = timing(state);
      const cancel = own.querySelector(".ph-load-cancel");
      cancel.disabled = cancelling;
      cancel.textContent = cancelling ? "Cancelling…" : "Cancel";
    }
    hold(true);
  }

  const forget = () => {
    show(null);
    latest = null;
    PH.browserAPI.storage.local.remove(KEY);
  };

  const drop = () => {
    box?.remove();
    box = null;
  };

  function place() {
    const at = button();
    bareAt = at ? 0 : bareAt || Date.now();
    /* A redraw can leave the panel without the button for a moment. */
    const bare = !at && Date.now() - bareAt > 900;
    /* The cover already says it all where there is no button to hang a box on. */
    if (bare && !state.done && panel.querySelector(".ph-load-cover")) return drop();
    /* Good news has nothing to answer: it is put away by itself. */
    if (state.done && !wrong()) {
      if (Date.now() - state.updatedAt > DONE_MS && !pressing && !dragging) return forget();
      if (!at) return drop();
    }
    if (!at && !bare) return undefined;
    if (at && !open) return drop();
    if (box && box.classList.contains("ph-import-bare") !== bare) drop();
    if (!box) {
      box = PH.ui.el("div", { class: `ph-import-box${bare ? " ph-import-bare" : ""}`, role: "status" });
      panel.append(box);
    }
    fill();
    const within = panel.getBoundingClientRect();
    if (bare) {
      const tabs = panel.querySelector(".ph-tabs")?.getBoundingClientRect();
      box.style.top = `${Math.round((tabs?.bottom ?? within.top + 80) - within.top + 8)}px`;
      return undefined;
    }
    /* Under the button, its tail pointing up at it. */
    const to = at.getBoundingClientRect();
    const right = Math.max(6, Math.min(within.right - to.right - 20, within.width - box.offsetWidth - 6));
    box.style.top = `${Math.round(to.bottom - within.top + 9)}px`;
    box.style.right = `${Math.round(right)}px`;
    box.style.setProperty("--tail-right",
      `${Math.round(Math.max(6, within.right - right - to.right + to.width / 2 - 7))}px`);
    return undefined;
  }

  function fill() {
    const { el } = PH.ui;
    const line = (text, extra = "") => el("div", { class: `ph-import-step${extra}`, text });
    if (state.done) {
      /* Built once, so a press isn't lost to a redraw. */
      if (box.dataset.shows === String(state.updatedAt)) return;
      box.dataset.shows = String(state.updatedAt);
      const { made = [], error, earlier = [] } = state;
      const added = (one) => line(`${one.updated ? "Updated" : "Added"} “${one.name}”${one.gear ? "" : " (no gear in it)"}`);
      const failed = (text) => (text ? line(text, " ph-import-error") : "");
      box.replaceChildren(
        el("div", { class: "ph-import-title", text: PH.importStatus.heading(state) }),
        /* An import before this one, not yet acknowledged, is listed above it. */
        ...earlier.flatMap((run) => [...run.made.map(added), failed(run.error)]),
        ...made.map(added),
        failed(error),
        el("div", { class: "ph-import-actions" }, ...actions()));
      return;
    }
    if (!box.querySelector(".ph-progress-bar")) {
      delete box.dataset.shows;
      box.replaceChildren(
        el("div", { class: "ph-import-title" }),
        el("div", { class: "ph-import-step" }),
        el("div", { class: "ph-progress-bar" }),
        el("div", { class: "ph-import-time" }),
        el("div", { class: "ph-import-actions" },
          el("button", { type: "button", class: "ph-btn ph-import-ok ph-import-cancel", text: "Cancel", onclick: stopImport })));
    }
    const cancel = box.querySelector(".ph-import-cancel");
    cancel.disabled = cancelling;
    cancel.textContent = cancelling ? "Cancelling…" : "Cancel";
    const { stage } = state;
    box.querySelector(".ph-import-title").textContent = "Loading New Build";
    box.querySelector(".ph-import-step").textContent = stage ?? "";
    box.querySelector(".ph-import-time").textContent = timing(state);
  }

  /* A stopped import can be run again or dismissed from here. */
  function actions() {
    const act = (text, onclick) => PH.ui.el("button", { type: "button", class: "ph-btn ph-import-ok", text, onclick });
    return [
      wrong() && state.retry?.length ? act("Try again", () => {
        open = false;
        drop();
        PH.browserAPI.runtime.sendMessage({ type: "PH_RETRY_IMPORT" });
      }) : null,
      act(wrong() ? "Dismiss" : "OK", forget),
    ].filter(Boolean);
  }

  /* What a finished load is called. What arrived before a stop counts, so a
     later failure doesn't read as nothing having come in. */
  function heading({ made = [], error, cancelled, earlier = [] }) {
    const some = made.length || earlier.some((run) => run.made?.length);
    if (cancelled && !error) return some ? "Partly loaded, then cancelled" : "Load cancelled";
    if (!error) return "Build loaded";
    return some ? "Build partly loaded" : "Build not loaded";
  }

  function paint() {
    if (!panel) return;
    /* Imports are PoE 2's, so a PoE 1 page is left alone. */
    const elsewhere = PH.location.current().version !== "2";
    if (gone(state) || elsewhere) {
      if (state && gone(state)) return show(null);
      clearInterval(ticking);
      ticking = 0;
      drop();
      clearCovers();
      return;
    }
    if (state.done) clearCovers();
    else cover();
    place();
  }

  function outside(e) {
    if (!box || box.classList.contains("ph-import-bare")) return;
    if (box.contains(e.target) || e.target.closest?.(".ph-load-tool")) return;
    open = false;
    drop();
  }

  function show(next = latest) {
    latest = next;
    const before = state;
    const running = Boolean(next) && !next.done && !gone(next);
    state = held && !running
      ? { done: false, stage: "Waiting for Solved Exile", startedAt: held.startedAt, updatedAt: Date.now() }
      : gone(next) ? null : next;
    
    const began = Boolean(state) && (!before || (before.done && !state.done));
    const ended = Boolean(state?.done) && Boolean(before) && !before.done;
    /* The old build goes from view until the whole load is in. */
    const awaited = (s) => Boolean(s) && !s.done;
    const loading = awaited(state) && PH.location.current().version === "2";
    if (loading) panel?.classList.add("ph-importing");
    if (loading && began) PH.ui.dismiss();
    if (began && loading) PH.find.reset();
    if (!state || state.done || began) cancelling = false;
    if (!state || began) {
      open = false;
      drop();
    }
    /* It opens itself as the import ends; a failure also opens on a page that
       arrives after it. */
    if (ended || (state?.done && !before && wrong())) {
      open = true;
    }
    if (state && !ticking) ticking = setInterval(paint, 500);
    /* The build bar is redrawn, so its button changes over. */
    const redrawn = began || ended || (before && !state) ? Promise.resolve(PH.panel.refresh()).then(paint) : Promise.resolve();
    /* Shown again only once what has arrived is drawn. */
    if (!loading) redrawn.then(() => { if (!awaited(state)) panel?.classList.remove("ph-importing"); });
    paint();
  }

  /* The panel is what the button, box and cover sit in. */
  function mount(root) {
    panel = root;
    /* A redraw in mid-load brings a new bar, which is covered before it is seen. */
    new MutationObserver(() => {
      if (state && !state.done && root.querySelector(".ph-plate-top:not(:has(> .ph-load-cover))")) cover();
    }).observe(root, { childList: true, subtree: true });
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("pointerdown", () => { pressing = true; }, true);
    for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, () => { pressing = false; }, true);
    document.addEventListener("dragstart", () => { dragging = true; }, true);
    for (const type of ["dragend", "drop"]) document.addEventListener(type, () => { dragging = false; }, true);
    PH.browserAPI.storage.local.get([KEY, QUEUED]).then((stored) => {
      held = stored[QUEUED] ?? null;
      show(stored[KEY] ?? null);
    });
    PH.browserAPI.storage.onChanged?.addListener((changes) => {
      if (!changes[KEY] && !changes[QUEUED]) return;
      if (changes[QUEUED]) held = changes[QUEUED].newValue ?? null;
      show(changes[KEY] ? changes[KEY].newValue ?? null : latest);
    });
  }

  return {
    mount, tool, heading,
    active: () => !gone(state),
    running: () => !gone(state) && !state.done,
  };
})();
