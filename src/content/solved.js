/* =========================================================================
   solved.js — "To Build" on PoE2 result rows.
   =========================================================================
   Sends the row's item to the build open in Solved Exile, adding it to the
   build's stash. The service worker does the work in the Solved Exile tab, and
   nothing is sent until a button is clicked.
   ========================================================================= */

window.PH = window.PH || {};

PH.solved = (() => {
  const { el, toast, tradeRoot } = PH.ui;

  const SAVE = ".details .ph-save-btn";

  const confirmOpen = () => PH.ui.confirmNearby("Solved Exile isn't open. Open it in a new tab?", "Open");

  /* `quiet` work, which nobody clicked for, never asks and never opens, and
     nor does the status check, which only reports what it finds. */
  async function reach(message, quiet) {
    const result = await post(message);
    if (!result.closed || message.action === "status") return result;
    if (quiet || !(await confirmOpen())) return { error: "Solved Exile isn't open." };
    return post({ ...message, open: true });
  }

  /* Several builds answer to one name: ask which, remember it by its id, and
     carry on with that one. */
  async function ask(message, quiet) {
    const result = await reach(message, quiet);
    if (!result.choose) return result;
    const picked = await whichOne(message.build, result.choose);
    if (!picked) return { error: "No build chosen." };
    const build = { id: picked.id, name: picked.name, level: picked.level, cls: picked.cls, twin: true };
    /* A build held here keeps its own links; only this job uses the choice. */
    if (!message.build.id?.startsWith("code:")) await PH.builds.identify(message.build, build);
    /* Handed back so a follow-up, such as a save, goes to the same one. */
    return { ...await reach({ ...message, build }, quiet), picked: build };
  }

  function whichOne(want, candidates) {
    return new Promise((resolve) => {
      const done = (value) => { backdrop.remove(); resolve(value); };
      const choice = (build) => el("button", { type: "button", class: "ph-twin-option", onclick: () => done(build) },
        el("span", { text: `Edited ${build.edited}` }),
        el("span", { class: "ph-build-hint", text: [build.level ? `Level ${build.level}` : null, ...build.stats].filter(Boolean).join(" · ") }));
      const backdrop = el("div", { class: "ph-twin-backdrop", onclick: (e) => { if (e.target === backdrop) done(null); } },
        el("div", { class: "ph-twin", role: "dialog", "aria-label": "Which build?" },
          el("div", { class: "ph-twin-title", text: `Which “${want.name}”?` }),
          el("div", { class: "ph-build-hint", text: "Your choice is remembered." }),
          ...candidates.map(choice),
          el("div", { class: "ph-toolbar-row" },
            PH.ui.button("Open Solved Exile", { onClick: () => { done(null); show(); } }),
            PH.ui.button("Cancel", { onClick: () => done(null) }))));
      document.body.append(backdrop);
    });
  }

  /* A page left open across an extension update can no longer talk to it. */
  const connected = () => Boolean(PH.browserAPI.runtime?.id);
  const unreachable = () => ({ error: connected()
    ? "Couldn't reach Solved Exile."
    : "The extension was updated. Refresh this page to reconnect." });

  async function post(message) {
    try {
      return await PH.browserAPI.runtime.sendMessage(message) ?? unreachable();
    } catch {
      return unreachable();
    }
  }

  /* Brings the Solved Exile tab forward, or opens one. */
  async function show() {
    try {
      const result = await PH.browserAPI.runtime.sendMessage({ type: "SOLVED_BUILDS", action: "show" });
      if (result && !result.error) return;
    } catch { /* opened directly below */ }
    window.open("https://app.solvedexile.com/poe2", "solvedexile");
  }

  /* A look at the app while `job` runs, returning here when it finishes. */
  async function visit(job) {
    try {
      await PH.browserAPI.runtime.sendMessage({ type: "SOLVED_BUILDS", action: "show", waitingFor: job });
    } catch { show(); }
  }

  /* The way out offered with any Solved Exile error. */
  const recovery = () => (connected()
    ? ["Open Solved Exile", show]
    : ["Refresh page", () => window.location.reload()]);

  const fail = (message, action) => toast(message, { error: true, action: action ?? recovery() });
  /* What is said of a build Solved Exile no longer holds. */
  const gone = (message) => /isn't in Solved Exile any more/.test(message ?? "");

  /* What Solved Exile has been asked to do and hasn't finished. It does one
     job at a time, so a later one says what it is waiting for. */
  const jobs = new Map(); // job id -> { label, stage, since }
  let jobCount = 0;
  let timer = null;

  function stageOf(job) {
    const ahead = [...jobs.values()][0];
    return ahead && ahead !== job ? `Waiting for ${ahead.label}` : job.stage;
  }

  /* Written into the boxes already on screen, so nothing else is redrawn. */
  function paintProgress() {
    for (const box of document.querySelectorAll("[data-ph-job]")) {
      const job = jobs.get(box.dataset.phJob);
      if (!job) continue;
      const seconds = Math.round((Date.now() - job.since) / 1000);
      box.querySelector(".ph-progress-stage").textContent = `${stageOf(job)}… ${seconds}s`;
    }
  }

  /* `label` completes "Waiting for …". A load that can be called off gives
     `onCancel`. */
  function startJob(label, onCancel) {
    const id = String(++jobCount);
    jobs.set(id, { label, onCancel, stage: "Waiting for Solved Exile", since: Date.now() });
    timer ??= setInterval(paintProgress, 1000);
    return id;
  }

  function endJob(id) {
    jobs.delete(id);
    if (!jobs.size) {
      clearInterval(timer);
      timer = null;
      /* Whatever just ran may have changed what is open. */
      PH.builds.checkSolved();
    }
    paintProgress();
  }

  /* The box goes at once; the job stops at its next step. */
  function cancel(id) {
    const job = jobs.get(id);
    if (!job) return;
    PH.browserAPI.runtime.sendMessage({ type: "SOLVED_CANCEL", job: id }).catch(() => {});
    endJob(id);
    job.onCancel();
  }

  function progressBox(id) {
    const job = jobs.get(id);
    const box = el("div", { class: "ph-progress" },
      el("div", { class: "ph-progress-stage", text: job ? `${stageOf(job)}…` : "Working…" }),
      el("div", { class: "ph-progress-bar" }),
      el("div", { class: "ph-progress-watch" },
        el("span", { text: "Running in the background. Keep this page open." }),
        el("div", { class: "ph-progress-actions" },
          PH.ui.button("View Solved Exile", { onClick: (e) => { e.stopPropagation(); visit(id); } }),
          job?.onCancel ? PH.ui.button("Cancel", { onClick: (e) => { e.stopPropagation(); cancel(id); } }) : null)));
    box.dataset.phJob = id;
    return box;
  }

  PH.browserAPI?.runtime?.onMessage?.addListener((message) => {
    if (message?.type !== "SOLVED_PROGRESS") return;
    const job = jobs.get(message.job);
    if (job) job.stage = message.stage;
    paintProgress();
  });

  /* What went wrong, with the ways out: retry and close in the corner, and
     underneath, saving or discarding unsaved changes and opening the app.
     `save` and `discard` are only given when changes are in the way. */
  function problem({ message, load, save, discard, retry, close, remove, add }) {
    /* Some of these sit inside a result row, which has clicks of its own. */
    const press = (run) => (e) => { e.preventDefault(); e.stopPropagation(); run(); };
    const control = (label, onclick, className = "ph-btn", title) =>
      el("button", { type: "button", class: className, title, onclick }, label);
    const corner = (icon, title, run) =>
      PH.ui.iconButton(icon, { title, class: "ph-problem-icon", onClick: press(run) });

    /* Discarding can't be undone, so it takes a second click. */
    let armed = false;
    const drop = discard && control("Discard Planner", press(() => {
      if (armed) return discard();
      armed = true;
      drop.textContent = "Confirm discard";
      drop.classList.add("ph-discard-armed");
    }), "ph-btn", "Lose the open build's unsaved changes and carry on");

    const [label, run] = recovery();
    return el("div", { class: "ph-problem" },
      el("div", { class: "ph-problem-head" },
        el("span", { class: "ph-problem-message", text: message }),
        retry ? corner(PH.ui.icon("refresh"), "Try again", retry) : null),
      el("div", { class: "ph-problem-actions" },
        load ? control("Load Planner", press(load), "ph-btn ph-btn-primary", "Open this build there") : null,
        save ? control("Save Planner", press(save), "ph-btn ph-btn-primary", "Save its changes and carry on") : null,
        drop || null,
        add ? control("Add to Solved Exile", press(add)) : null,
        remove ? control("Remove from Trade Helper", (e) => { e.preventDefault(); e.stopPropagation(); remove(e); }) : null,
        control(label, press(run)),
        close ? control("Dismiss", close) : null));
  }

  /* "list", "open", "save", "new", "show" or "gear". */
  const builds = (action, build, save, job, { quiet } = {}) => ask({ type: "SOLVED_BUILDS", action, build, save, job }, quiet);

  /* A message under a row with the next steps as buttons. It replaces any
     earlier one on that row. */
  function notice(row, message, actions) {
    const details = row.querySelector(".details");
    details.querySelector(".ph-notice")?.remove();
    const box = el("div", { class: "ph-impact ph-notice" },
      el("div", { class: "ph-impact-head" },
        el("span", { text: message }),
        el("button", { type: "button", class: "ph-impact-close", title: "Close", onclick: () => box.remove() }, "✕")),
      actions.length ? el("div", { class: "ph-row-actions" }, ...actions.map(([label, title, run]) =>
        el("button", {
          type: "button",
          class: "ph-build-btn",
          title,
          onclick: (e) => { e.preventDefault(); e.stopPropagation(); run(box); },
        }, label))) : null);
    details.append(box);
    return box;
  }

  async function saveBuild(row, name) {
    notice(row, "Saving…", []);
    const result = await builds("save", { name });
    notice(row, result.error ?? `Saved ${name} ✓`, result.error ? [
      ["Retry", "Try saving again", () => saveBuild(row, name)],
      ["Open Solved Exile", "Save it there", () => builds("show")],
    ] : []);
  }

  /* Opens the build just used, or closes it if it is the open one. */
  async function buildAction(build) {
    /* A folder's own build already takes its searches. */
    if ((await PH.builds.target()).from === "folder") return null;
    return PH.builds.isSame(build, await PH.builds.currentBuild())
      ? ["Stop using", "Ask which build next time", (box) => { box.remove(); PH.builds.setCurrentBuild(null); }]
      : ["Use this build", "Send items to this build from now on", (box) => {
        box.remove();
        PH.builds.setCurrentBuild(build);
        toast(`Opened ${build.name}.`);
      }];
  }

  function chooseBuild(button, row) {
    const box = notice(row, "Which build?", []);
    box.append(PH.builds.chooser(
      (build) => { box.remove(); send(button, row, { build }); },
      () => box.remove()));
  }

  /* This page's build (see PH.builds.target), else ask. */
  async function send(button, row, { save = false, build } = {}) {
    const target = build ?? (await PH.builds.target()).build;
    if (!target) return chooseBuild(button, row);

    button.disabled = true;
    face(button, "bust", jobs.size ? "Queued…" : "Sending…", "ph-busy");
    const job = startJob("an item to be sent");
    const result = await ask({
      type: "SOLVED_EXILE",
      text: PH.itemButtons.itemText(row),
      save,
      build: target,
    });
    endJob(job);
    button.disabled = false;
    face(button, "bust", ADD_TITLE);

    row.querySelector(".ph-notice")?.remove();
    if (result.error === "No build chosen.") {
      toast(result.error, { error: true });
    } else if (result.error) {
      const again = (how) => {
        row.querySelector(".ph-notice")?.remove();
        send(button, row, { save: how, build: result.picked ?? target });
      };
      const box = problem({
        message: result.error,
        save: result.unsaved ? () => again(true) : null,
        discard: result.unsaved ? () => again("discard") : null,
        retry: gone(result.error) ? null : () => again(false),
        remove: gone(result.error) ? () => { box.remove(); PH.builds.letGo(result.picked ?? target); } : null,
        close: () => box.remove(),
      });
      box.classList.add("ph-notice");
      row.querySelector(".details").append(box);
    } else {
      face(button, "check", "Added to the build", "ph-done");
      const toggle = await buildAction(target);
      const actions = toggle ? [toggle] : [];
      if (result.unsaved) {
        actions.unshift(["Save build", "Save all of the build's changes", () => saveBuild(row, result.build)]);
      }
      notice(row, `Added to ${result.build}.${result.unsaved ? " Not saved yet." : ""}`, actions);
    }
  }

  /* Puts a stored item in a build's stash and saves the build, saying how it
     goes. True once the item is there. */
  async function stash(text, build, save = false) {
    const waiting = toast(`Adding to ${build.name}'s stash…`, { sticky: true });
    const job = startJob("an item to be sent");
    const result = await ask({ type: "SOLVED_EXILE", text, save, build, job });
    const target = result.picked ?? build;
    const saved = result.error || !result.unsaved ? {} : await builds("save", { name: result.build });
    endJob(job);
    waiting.remove();
    if (result.error) {
      /* Another build with unsaved changes is in the way. */
      toast(result.error, { error: true, action: result.unsaved
        ? ["Save it and add", () => stash(text, target, true)]
        : gone(result.error)
          ? ["Remove from Trade Helper", () => PH.builds.letGo(target)]
          : ["Retry", () => stash(text, target, save)] });
      return false;
    }
    if (saved.error) toast(`Added to ${result.build}, not saved. ${saved.error}`, { error: true, action: recovery() });
    else if (result.again) toast(`It was gone from Solved Exile, so ${result.build} was added again, with this item.`);
    else toast(`Added to ${result.build}'s stash.`);
    return true;
  }

  const ADD_TITLE = "Add this to your Solved Exile build's stash";

  /* The add button's picture and tooltip, which follow its progress. */
  function face(button, name, title, state = "") {
    button.replaceChildren(PH.ui.icon(name));
    PH.ui.tip(button, title);
    button.setAttribute("aria-label", title);
    button.classList.toggle("ph-busy", state === "ph-busy");
    button.classList.toggle("ph-done", state === "ph-done");
  }

  const toBuild = (row) => {
    const button = el("button", {
      type: "button",
      class: "ph-build-btn",
      onclick: (e) => {
        e.preventDefault();
        e.stopPropagation();
        send(e.currentTarget, row);
      },
    });
    face(button, "bust", ADD_TITLE);
    return button;
  };

  /* The site's two buttons differ in width, so the middle of the gap between
     them, not of the column, is where the icons look centred. */
  const centring = new ResizeObserver((entries) => {
    for (const site of new Set(entries.map((e) => e.target.closest(".btns")))) {
      const bar = site?.parentElement.querySelector(":scope > .ph-row-icons");
      const [first, last] = [site?.querySelector(".btn-group"), site?.lastElementChild];
      if (!bar || !first || !last || first === last) continue;
      const box = site.getBoundingClientRect();
      if (!box.width) continue;
      const off = (first.getBoundingClientRect().right + last.getBoundingClientRect().left) / 2 - (box.left + box.right) / 2;
      bar.style.transform = `translateX(${Math.round(off)}px)`;
    }
  });

  /* Puts Craft, where the item can take it, and To Build beside each row's
     save button. */
  function enhanceRows() {
    if (PH.location.current().version !== "2") return;

    for (const save of tradeRoot().querySelectorAll(SAVE)) {
      if (save.parentElement.classList.contains("ph-row-icons")) continue;
      const row = save.closest("div.row[data-id]");
      if (!row?.querySelector(".item-popup__header-line")) continue;

      const actions = el("div", { class: "ph-row-icons" });
      save.before(actions);
      actions.append(save, PH.craft.rowButton(row) ?? "", toBuild(row));
      const site = row.querySelector(".details .btns");
      for (const group of [site?.querySelector(".btn-group"), site?.lastElementChild]) {
        if (group) centring.observe(group);
      }
    }
  }

  return { enhanceRows, builds, problem, fail, gone, startJob, endJob, progressBox, stash };
})();
