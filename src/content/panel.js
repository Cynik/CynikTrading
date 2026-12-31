/* =========================================================================
   panel.js — the slide-out panel itself: shell, tabs, collapse.
   =========================================================================
   We don't touch the trade site's own layout beyond one thing: adding a class
   to <body> that narrows GGG's #trade (the real results/filters container —
   not #app, which is an empty leftover Vue mount point) so our fixed-position
   panel isn't sitting on top of the results. Collapsing slides the panel off
   the right edge and gives the width back.
   ========================================================================= */

window.PH = window.PH || {};

PH.panel = (() => {
  const COLLAPSE_KEY = "ph-panel-collapsed";
  const MOD_DETAILS_KEY = "ph-show-mod-details";

  const TABS = [
    { id: "bookmarks", label: "Bookmarks", glyph: "🗀" },
    { id: "saved", label: "Saved", glyph: "💾" },
    { id: "builds", label: "Builds", glyph: "⚒" },
  ];

  let root = null;
  let bodyEl = null;
  let limitBtn = null;
  let limitPill = null; // "Rate limit", over the title while near the limit
  let limitBox = null;
  let limitLevel = "";
  let limitFade = null; // a warning on its way out
  let limitLeave = null; // starts that fade ahead of the warning's end
  /* A page left open across an update or reload of the extension can reach
     nothing: a press on the panel or its buttons says so, and offers the way. */
  document.addEventListener("click", (event) => {
    if (PH.browserAPI.runtime?.id || event.target.closest(".ph-note")) return;
    /* Named closely, as the page's own body and rows carry ph- classes too. */
    if (!event.target.closest('#ph-panel, button[class*="ph-"], .ph-flyout, .ph-menu, .ph-ask')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    PH.ui.toast("The extension was updated. Refresh this page to carry on.",
      { error: true, action: ["Refresh page", () => window.location.reload()] });
  }, true);
  let limitDrain = null; // the band emptying as the time runs out
  let drainingTo = 0;
  let limitClock = null; // the seconds left, after "Rate limit"
  const FADE_MS = 1200; // the band out, then the title back
  const NO_RATE_DATA = ["No trade searches seen yet.", "Run a search to see your rate-limit budget."];
  let rateLines = NO_RATE_DATA;
  let currentTab = "bookmarks";
  const renderers = {}; // tab id -> function(container)

  /* Tab renderers are async (they read from browser storage). A single store
     write can trigger refresh() twice in quick succession — once directly,
     once more from the storage.onChanged listener reacting to that same
     write — so two renders can be in flight at once. If both appended
     straight into the live body, the second render's clear-and-append would
     race the first one's still-pending appends and everything would show up
     twice. Instead each render builds into an off-screen scratch element,
     and only the most recently *requested* render is allowed to swap its
     finished result into the visible body — a stale one is just discarded. */
  let renderToken = 0;

  /* localStorage is the right home for this: it's per-browser UI state, not
     data worth syncing or backing up, and reading it is synchronous so the
     panel opens in the correct state with no flicker. */
  const isCollapsed = () => localStorage.getItem(COLLAPSE_KEY) === "true";

  function setCollapsed(collapsed) {
    const scrollY = window.scrollY;

    localStorage.setItem(COLLAPSE_KEY, String(collapsed));
    document.body.classList.toggle("ph-collapsed", collapsed);
    const chevron = root.querySelector(".ph-collapse");
    if (chevron) {
      chevron.textContent = collapsed ? "‹" : "›";
      chevron.setAttribute("aria-label", collapsed ? "Show panel" : "Hide panel");
      chevron.setAttribute("aria-expanded", String(!collapsed));
    }

    /* #trade's width transition (panel.css) can momentarily shrink its
       height mid-reflow while it animates, and the browser clamps scroll
       position to fit whatever height briefly results — a clamp that
       sticks even once the layout settles back to its real (taller)
       height. Restoring the pre-toggle scroll position, both right away and
       again once the 0.2s transition has finished, undoes that clamp
       whichever moment it happened at. */
    window.scrollTo(0, scrollY);
    setTimeout(() => window.scrollTo(0, scrollY), 250);
  }

  /* The site shows a mod's roll range and affix name only while that mod is
     hovered. One body class reveals them on every result, including rows that
     load later (panel.css). */
  const showsModDetails = () => localStorage.getItem(MOD_DETAILS_KEY) === "true";

  function setModDetails(shown) {
    localStorage.setItem(MOD_DETAILS_KEY, String(shown));
    document.body.classList.toggle("ph-mod-details", shown);
  }

  function registerTab(id, renderer) {
    renderers[id] = renderer;
  }

  /* Where you were, kept for this browser tab so that opening a bookmarked
     search comes back to it. A newly opened tab starts on Bookmarks. */
  const TAB_KEY = "ph.tab";
  const scrollKey = (id) => `ph.scroll.${id}`;
  let restoreTo = null; // a scroll position waiting for its list to be drawn

  /* How far down the list is, not counting the build's tray: it is folded when
     the list is next come back to. */
  const trayHeight = () => bodyEl.querySelector(":scope > .ph-hung:not([data-closing])")?.offsetHeight ?? 0;
  const placeOf = () => Math.max(0, bodyEl.scrollTop - trayHeight());

  /* Rows can arrive a moment after the list itself, so keep trying briefly,
     and give up as soon as the user scrolls. */
  function restoreScroll(top) {
    const until = Date.now() + 2000;
    let gone = false;
    const stop = () => { gone = true; };
    for (const type of ["wheel", "pointerdown", "keydown"]) {
      bodyEl.addEventListener(type, stop, { once: true, passive: true });
    }
    const attempt = () => {
      if (gone) { restoreTo = null; return; }
      const to = top && top + trayHeight();
      bodyEl.scrollTop = to;
      if (Math.abs(bodyEl.scrollTop - to) > 1 && Date.now() < until) return setTimeout(attempt, 50);
      restoreTo = null;
    };
    attempt();
  }

  let arriving = false; // the next draw is of a newly chosen tab

  /* `tray` arrives with the build's tray pulled out. */
  function selectTab(id, { tray = false } = {}) {
    if (!renderers[id]) return;
    if (id !== currentTab) {
      /* The tray folds as the tab is left, so the place is kept without it. */
      if (bodyEl?.childElementCount && restoreTo == null && !PH.staging.current()) sessionStorage.setItem(scrollKey(currentTab), String(placeOf()));
      PH.builds.foldStrip();
    }
    if (tray) PH.builds.setTray(true);
    currentTab = id;
    arriving = true;
    sessionStorage.setItem(TAB_KEY, id);
    /* The tray was asked for, and it is at the top. */
    restoreTo = tray ? 0 : Number(sessionStorage.getItem(scrollKey(id))) || 0;

    for (const btn of root.querySelectorAll(".ph-tab[data-tab]")) {
      btn.classList.toggle("ph-tab-active", btn.dataset.tab === id);
      btn.setAttribute("aria-selected", String(btn.dataset.tab === id));
    }
    if (barStrip) PH.builds.renderBar(barStrip);
    renderBody();
    PH.saved.syncSaveButtons();
  }

  async function renderBody() {
    if (!bodyEl) return;
    /* A pasted item takes the list's place until it is closed. */
    const staged = PH.staging.current();
    const renderer = staged ? PH.staging.render : renderers[currentTab];
    if (!renderer) { bodyEl.textContent = ""; return; }
    if (staged) restoreTo = null;
    root.classList.toggle("ph-pasted", Boolean(staged));

    const token = ++renderToken;
    /* Before the rows are drawn, as they take the colors followed. */
    if (Object.values(PH.icons.follows()).some(Boolean)) PH.icons.follow(await PH.builds.leadLook().catch(() => null));
    if (token !== renderToken) return;
    const scratch = document.createElement("div");
    await renderer(scratch);
    if (token !== renderToken) return; // a newer render started; drop this one
    /* Whatever a hover popup was anchored to is about to be replaced. */
    PH.ui.closeHoverPopup();
    /* A tab's main toolbar stays put above the scrolling list. */
    toolbarSlot.replaceChildren(...scratch.querySelectorAll(":scope > .ph-main-toolbar"));
    bodyEl.classList.toggle("ph-arriving", arriving);
    const shown = (list) => list.querySelector(".ph-build-sections")?.dataset.build;
    const at = !arriving && !staged && restoreTo == null && currentTab === "builds" && shown(scratch) === shown(bodyEl)
      ? bodyEl.scrollTop : 0;
    arriving = false;
    const hold = at ? holdPlace(scratch, at) : null;
    /* The other builds' drawer scrolls on its own and keeps its place too. */
    const drawn = bodyEl.querySelector(".ph-backup-menu")?.scrollTop ?? 0;
    bodyEl.replaceChildren(...scratch.childNodes);
    hold?.();
    const drawer = drawn ? bodyEl.querySelector(".ph-backup-menu") : null;
    if (drawer) drawer.scrollTop = drawn;
    PH.builds.placeTray(bodyEl);
    if (restoreTo != null) restoreScroll(restoreTo);
  }

  /* The open item's card is put back a moment after a redraw, and a list that
     is short for that moment loses its place. Room is held open until what was
     there has arrived. */
  let unhold = null;
  function holdPlace(list, top) {
    unhold?.();
    const room = document.createElement("div");
    room.className = "ph-hold-room";
    room.style.cssText = `flex: 0 0 auto; height: ${top + bodyEl.clientHeight}px`;
    list.insertBefore(room, list.querySelector(":scope > .ph-backup"));
    return () => {
      const until = Date.now() + 400;
      let frame = 0;
      const done = () => {
        cancelAnimationFrame(frame);
        bodyEl.removeEventListener("wheel", done);
        room.remove();
        unhold = null;
      };
      const size = () => {
        const short = top + bodyEl.clientHeight - (bodyEl.scrollHeight - room.offsetHeight);
        if (short <= 0 || Date.now() > until) return done();
        room.style.height = `${short}px`;
        frame = requestAnimationFrame(size);
      };
      unhold = done;
      bodyEl.addEventListener("wheel", done, { once: true, passive: true });
      bodyEl.scrollTop = top;
      frame = requestAnimationFrame(size);
    };
  }

  /* Draws the list again where it was last scrolled to. */
  function restorePlace() {
    restoreTo = Number(sessionStorage.getItem(scrollKey(currentTab))) || 0;
    refresh();
  }

  /* Called by the tabs whenever they change something, and by main.js when
     storage changes underneath us. */
  function refresh() {
    if (barStrip) PH.builds.renderBar(barStrip);
    return root ? renderBody() : Promise.resolve();
  }

  /* A waiting update in an unpacked copy being edited: asks the service
     worker (which also sets the toolbar badge) whether the files on disk
     differ from what's loaded, and if so turns the title bar's update button
     gold with an "Update Ready" bubble under it. Checked on mount and then
     once a minute; always false for store installs. */
  let showUpdate = null; // (available, markers) => void, once the header is built
  let barStrip = null;
  let toolbarSlot = null;
  async function checkForUpdate() {
    if (!showUpdate) return;
    try {
      /* Set on every check, so a profile without the page flag drops out. */
      await PH.browserAPI.storage.local.set({ testChannel: Boolean(localStorage.getItem("ph.testChannel")) });
      const res = await PH.browserAPI.runtime.sendMessage({ type: "CHECK_FOR_UPDATE" });
      showUpdate(Boolean(res?.updateAvailable), res);
      return res?.updateAvailable;
    } catch {
      /* extension was reloaded or worker unreachable — leave as is */
    }
  }

  /* Divine, chaos and exalted against each other, in a floating box. */
  const UPDATED_KEY = "ph.updateSeen";
  const RATES_KEY = "ph.ratesHidden";
  const showsRates = () => localStorage.getItem(RATES_KEY) !== "true";

  const LIMITS_KEY = "ph.limitsShown";

  /* The same nodes can't be in the tooltip and the box at once. */
  const readings = () => rateLines.map((line) => (line instanceof Node ? line.cloneNode(true) : line));

  /* The box keeps to searching. Fetch, which pages of results use, is listed
     only in the clock's hover popup. */
  function paintLimits(box = limitBox) {
    const { el } = PH.ui;
    const columns = [[]];
    for (const line of rateLines) {
      /* The rule between two policies is what starts the next column. */
      if (line instanceof Node) columns.push([]);
      else columns.at(-1).push(el("div", { class: line.class ?? "", text: line.text ?? line }));
    }
    box?.querySelector(".ph-limits-body").replaceChildren(
      ...columns.filter((lines) => !/fetch/i.test(lines[0]?.textContent ?? ""))
        .map((lines) => el("div", { class: "ph-limits-col" }, lines)));
  }

  function limitsBox() {
    const { el } = PH.ui;
    const box = el("div", { class: "ph-rates ph-limits", hidden: localStorage.getItem(LIMITS_KEY) === "false" },
      el("div", { class: "ph-rates-title", text: "Rate limit" }),
      el("div", { class: "ph-limits-body" }));
    paintLimits(box);
    /* Its own button puts it away, so that the choice is remembered. */
    /* It starts beside the exchange rates, and takes their place while they
       are hidden. */
    PH.float.movable(box, "ph.limitsPlace", undefined, () => limitBtn.click(),
      { dock: { to: "ph.ratesPlace", side: "right" } }, () => limitBtn);
    return box;
  }

  /* Right-click on a box's button moves it, as right-clicking the box does. */
  function movesBox(button, box) {
    button.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (box.hidden) button.click();
      box.dispatchEvent(new MouseEvent("contextmenu",
        { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY }));
    });
  }

  function shake(node) {
    node.classList.add("ph-shake");
    node.addEventListener("animationend", () => node.classList.remove("ph-shake"), { once: true });
  }

  function ratesBox() {
    const { el, facts, timeAgo } = PH.ui;
    const body = el("div", {});
    const box = el("div", { class: "ph-rates", hidden: !showsRates() },
      el("div", { class: "ph-rates-title", text: "Exchange rates" }), body);
    const round = (n) => (n >= 100 ? Math.round(n).toLocaleString() : n >= 1 ? n.toFixed(1) : n.toFixed(2));
    const paint = () => {
      const rate = PH.prices.currentRate();
      if (!rate) return body.replaceChildren(el("div", { class: "ph-facts-note", text: "Waiting for poe.ninja…" }));
      const exalt = rate.chaosValueByName?.["Exalted Orb"];
      body.replaceChildren(
        facts([
          ["1 Divine", `${round(rate.divineInChaos)} Chaos`],
          ...(exalt ? [
            ["1 Divine", `${round(rate.divineInChaos / exalt)} Exalted`],
            ["1 Chaos", `${round(1 / exalt)} Exalted`],
          ] : []),
        ]),
        el("div", { class: "ph-facts-note", text: `poe.ninja, ${timeAgo(new Date(rate.fetchedAt).toISOString())}` }));
    };
    paint();
    setInterval(() => {
      PH.prices.refreshRateIfStale();
      paint();
    }, 5000);
    const button = () => root.querySelector('[aria-label="Show exchange rates"]');
    PH.float.movable(box, "ph.ratesPlace", undefined, () => button().click(), null, button);
    return box;
  }

  function build() {
    const { el } = PH.ui;

    /* --- header: collapse chevron + title ------------------------------- */
    const collapse = el("button", {
      class: "ph-collapse",
      type: "button",
      onclick: () => setCollapsed(!isCollapsed()),
    });
    /* Wired once here, not via a `title` set on el() above — this button's
       own label flips ("Show panel"/"Hide panel") every toggle, and
       hoverPopup only re-reads a `lines` function fresh on each hover, not
       on every DOM mutation, so setCollapsed below just updates textContent/
       aria-expanded and leaves this alone rather than re-wiring a fresh
       hoverPopup (and a fresh, stacked set of listeners) on every click. */
    PH.ui.hoverPopup(collapse, () => [isCollapsed() ? "Show panel" : "Hide panel"]);
    const title = el("div", { class: "ph-title", text: "Trade Helper" });

    /* Always visible, like Awakened PoE Trade's own rate-limit indicator —
       but honest about not having real numbers yet rather than fabricating
       a "0/0" reading before the extension has actually made a trade-API
       call (see rateLines' initial value below and ratelimit-overlay.js,
       which is what replaces it with real data). The lines shown on hover
       are read lazily via the `rateLines` closure, since this pill is built
       once here and never recreated, but its content keeps changing for as
       long as the panel stays open. */
    /* A clock that shows the readings on hover and keeps them up on a click.
       Near the limit it widens to say so. */
    limitBox = limitsBox();
    document.body.append(limitBox);
    limitBtn = el("button", {
      class: "ph-mods-btn ph-limit-btn",
      type: "button",
      "aria-label": "Rate limit",
      "aria-pressed": String(!limitBox.hidden),
      onclick: () => {
        PH.ui.closeHoverPopup();
        if (PH.float.wake("ph.limitsPlace")) return;
        limitBox.hidden = !limitBox.hidden;
        localStorage.setItem(LIMITS_KEY, String(!limitBox.hidden));
        limitBtn.setAttribute("aria-pressed", String(!limitBox.hidden));
      },
    }, PH.ui.icon("clock"));
    PH.ui.hoverPopup(limitBtn, () => readings(), { title: "Trade-API rate limit", when: () => limitBox.hidden });
    movesBox(limitBtn, limitBox);
    /* Over the title rather than in the row, which has no room to widen. */
    limitPill = el("button", { class: "ph-mods-btn ph-limit-btn ph-limit-pill", type: "button", tabindex: "-1",
      onclick: () => limitBtn.click() }, el("span", { class: "ph-limit-name", text: "Rate warning" }),
      el("span", { class: "ph-limit-secs" }));
    PH.ui.hoverPopup(limitPill, () => readings(), { title: "Trade-API rate limit", when: () => limitBox.hidden });
    movesBox(limitPill, limitBox);
    const titleSlot = el("div", { class: "ph-title-slot" }, title, limitPill);

    /* Said on the first page to show the new release, however it came in. */
    const announce = (at) => {
      if (!at) return;
      const seen = localStorage.getItem(UPDATED_KEY);
      /* A site never visited before doesn't announce an old release. */
      if ((seen === String(at) && Date.now() - at > 30000) || (seen === null && Date.now() - at > 600000)) return;
      localStorage.setItem(UPDATED_KEY, String(at));
      const note = PH.ui.bubble("Updated ✓", `updated|${at}`);
      if (note) header.append(note);
    };
    PH.browserAPI.storage.local.get("updateAppliedAt").then(({ updateAppliedAt }) => announce(updateAppliedAt));
    /* The page can be up before the new release has noted itself. */
    PH.browserAPI.storage.onChanged.addListener((changes) => announce(changes.updateAppliedAt?.newValue));
    /* "M" in the title bar: all mod details, lit while on. */
    const detailsBtn = el("button", {
      class: "ph-mods-btn",
      type: "button",
      text: "M",
      "aria-label": "Show all mod details",
      "aria-pressed": String(showsModDetails()),
      onclick: () => {
        setModDetails(!showsModDetails());
        detailsBtn.setAttribute("aria-pressed", String(showsModDetails()));
      },
    });
    PH.ui.hoverPopup(detailsBtn, ["Show all mod details"], { delay: 500 });
    setModDetails(showsModDetails());
    const rates = ratesBox();
    document.body.append(rates);
    const ratesBtn = el("button", {
      class: "ph-mods-btn ph-rates-btn",
      type: "button",
      "aria-label": "Show exchange rates",
      "aria-pressed": String(showsRates()),
      onclick: () => {
        if (PH.float.wake("ph.ratesPlace")) return;
        localStorage.setItem(RATES_KEY, String(showsRates()));
        rates.hidden = !showsRates();
        ratesBtn.setAttribute("aria-pressed", String(showsRates()));
      },
    }, PH.ui.icon("coins"));
    PH.ui.hoverPopup(ratesBtn, ["Show exchange rates"], { delay: 500 });
    movesBox(ratesBtn, rates);
    const themeBtn = el("button", {
      class: "ph-mods-btn ph-rates-btn",
      type: "button",
      "aria-label": "Colors",
      onclick: () => PH.bookmarks.themeBox(),
    }, PH.ui.icon("palette"));
    PH.ui.hoverPopup(themeBtn, ["Colors"], { delay: 500 });
    /* The update button looks now rather than at the next minute's check, and
       applies what it finds. */
    let ready = false;
    const updateBtn = el("button", {
      class: "ph-mods-btn ph-rates-btn ph-check-btn",
      type: "button",
      "aria-label": "Update now",
      onclick: async () => {
        /* An update now would cut the import off. */
        if (PH.importStatus.running()) return PH.ui.toast("An import is running. Update once it has finished.");
        if (ready) return applyWhenFree();
        updateBtn.disabled = true;
        const [available] = await Promise.all([checkForUpdate(), new Promise((done) => setTimeout(done, 500))]);
        updateBtn.disabled = false;
        /* One may have started while that was being asked. */
        if (PH.importStatus.running()) return PH.ui.toast("An import is running. Update once it has finished.");
        if (available === undefined) PH.ui.toast("Couldn't check. Refresh the page.", { error: true });
        else if (available) await applyWhenFree();
        else PH.ui.toast("No update available.");
      },
    }, PH.ui.icon("refresh"));
    PH.ui.hoverPopup(updateBtn, () => [ready ? "Update now; the page stays as it is" : "Check for updates"], { delay: 500 });

    showUpdate = (available, markers) => {
      ready = available;
      updateBtn.classList.toggle("ph-check-ready", available);
      const shown = header.querySelector('[data-about="update"]');
      if (!available) return shown?.remove();
      /* It covers the title bar for a moment, then fades back to it. */
      const banner = !shown && PH.ui.flash("Update Ready", "update");
      if (banner) header.append(banner);
    };

    async function applyWhenFree() {
      const reply = await PH.browserAPI.runtime.sendMessage({ type: "PH_BUSY" }).catch(() => null);
      if (reply?.busy
        && !await PH.ui.confirmNearby("Solved Exile is still working. Updating now stops it.", "Update", "Cancel")) return;
      apply();
    }

    /* The page refreshes shortly after; say so in the meantime. */
    function apply() {
      updateBtn.disabled = true;
      header.querySelector('[data-about="update"]')?.remove();
      const label = el("span", { text: "Updating…" });
      header.append(el("div", { class: "ph-updating", role: "progressbar", "aria-label": "Updating" }, label));
      /* A page left from before the extension last reloaded can't reach it. */
      try {
        if (!PH.browserAPI.runtime?.id) throw new Error("orphaned");
        PH.browserAPI.runtime.sendMessage({ type: "RELOAD_EXTENSION" });
      } catch {
        label.textContent = "Refresh the page to update";
        return;
      }
      setTimeout(() => { label.textContent = "Still here? Refresh the page"; }, 15000);
    }

    const header = el("div", { class: "ph-header" },
      collapse, titleSlot, limitBtn, ratesBtn, detailsBtn,
      /* What the page shows, then the extension itself. */
      el("span", { class: "ph-header-sep", "aria-hidden": "true" }), themeBtn, updateBtn, PH.trash.toggle());
    checkForUpdate();
    setInterval(checkForUpdate, 60000);

    /* --- tab strip ------------------------------------------------------ */
    const tabButtons = TABS.map((tab) =>
      el("button", {
        class: "ph-tab",
        type: "button",
        dataset: { tab: tab.id },
        role: "tab",
        onclick: () => selectTab(tab.id),
      },
        el("span", { class: "ph-tab-glyph", text: tab.glyph }),
        el("span", { text: tab.label })
      )
    );
    /* Stands in for all three while a pasted item is up. */
    const pastedTab = el("div", { class: "ph-tab ph-tab-active ph-pasted-tab" },
      el("span", { text: "Copied Item Pasted" }),
      PH.ui.iconButton("✕", { title: "Close", class: "ph-flyout-close ph-staged-close", onClick: () => PH.staging.close() }));
    const tabs = el("div", { class: "ph-tabs", role: "tablist" }, ...tabButtons, pastedTab);
    barStrip = el("div", { class: "ph-bar-strip", hidden: true });
    PH.builds.renderBar(barStrip);

    /* --- body ----------------------------------------------------------- */
    bodyEl = el("div", { class: "ph-body" });
    toolbarSlot = el("div", { class: "ph-toolbar-slot" });
    bodyEl.addEventListener("scroll", () => {
      if (restoreTo == null && !PH.staging.current()) sessionStorage.setItem(scrollKey(currentTab), String(placeOf()));
    }, { passive: true });

    root = el("div", { id: "ph-panel", role: "complementary", "aria-label": "PoE Trade Helper" },
      header, tabs, barStrip, toolbarSlot, bodyEl);
    document.body.appendChild(root);
    PH.importStatus.mount(root);
    PH.scrollDock.attach(root, bodyEl);

    document.body.classList.add("ph-active");
    setCollapsed(isCollapsed());

  }

  /* Called by ratelimit-overlay.js on every render pass (both right after a
     real trade-API response and on its own once-a-second decay tick — see
     that file). `status` is null (nothing recorded yet this session, or
     everything's decayed back to untouched) or { hot, lines } — `hot` true
     once any endpoint is within the warning margin or already in cooldown,
     turning the pill from its normal gold to red; `lines` is what the hover
     popup shows, GGG's own policy name plus one line per rate-limit window.
     The pill itself never hides — falls back to the same "no data yet"
     lines it starts with instead of going blank. */
  function setRateLimit(status) {
    if (!limitBtn) return;
    rateLines = status?.lines?.length ? status.lines : NO_RATE_DATA;
    paintLimits();
    const level = status?.hot ? "hot" : status?.warn ? "warn" : "";
    const slot = limitPill.parentElement;
    clearTimeout(limitLeave);
    /* The band starts to go early enough to be gone as the time runs out. */
    const lead = level && status.until ? status.until - FADE_MS - Date.now() : null;
    const leaving = lead !== null && lead <= 0;
    if (lead > 0) limitLeave = setTimeout(() => slot?.classList.remove("ph-limited"), lead);
    clearInterval(limitClock);
    /* Set only while there is a level, so a band on its way out keeps its words. */
    if (level) limitPill.querySelector(".ph-limit-name").textContent = status.penalty ? "Rate limit" : "Rate warning";
    if (level && status.until) {
      const secs = limitPill.querySelector(".ph-limit-secs");
      const count = () => {
        const left = Math.ceil((status.until - Date.now()) / 1000);
        if (left > 0) secs.textContent = `(${left}s)`;
        else clearInterval(limitClock);
      };
      count();
      limitClock = setInterval(count, 250);
    }
    /* The band empties leftward, and is empty as it finishes leaving. */
    if (level && status.until && status.until !== drainingTo) {
      drainingTo = status.until;
      limitDrain?.cancel();
      const left = status.until - 400 - Date.now();
      const share = Math.min(1, (status.until - Date.now()) / (status.span || left));
      limitDrain = left > 0 ? limitPill.animate?.(
        [{ backgroundSize: `${share * 100}% 100%` }, { backgroundSize: "0% 100%" }],
        { duration: left, easing: "linear", fill: "forwards" }) : null;
    }
    if (level === limitLevel) {
      /* A newer reading may have moved the end further off, or nearer. */
      if (level) slot?.classList.toggle("ph-limited", !leaving);
      return;
    }
    limitLevel = level;
    clearTimeout(limitFade);
    const dress = (nodes) => {
      for (const node of nodes) {
        node?.classList.toggle("ph-ratelimit-hot", level === "hot");
        node?.classList.toggle("ph-ratelimit-warn", level === "warn");
      }
    };
    if (!level) {
      limitBox.classList.remove("ph-ratelimit-hot", "ph-ratelimit-warn");
      /* Already faded out, it ends here. Cleared early, the pill gives the
         title back slowly, keeping its color as it goes. */
      const gone = !slot?.classList.contains("ph-limited");
      slot?.classList.remove("ph-limited");
      limitFade = setTimeout(() => dress([limitBtn, limitPill]), gone ? 0 : FADE_MS);
      return;
    }
    dress([limitBtn, limitBox, limitPill]);
    slot?.classList.toggle("ph-limited", !leaving);
    /* The gold warning comes with ordinary use, so only red shakes. */
    if (level === "hot") [limitPill, limitBox].forEach(shake);
  }
  function mount() {
    /* If the trade app isn't on the page, the site is in maintenance or we're
       on some other /trade sub-page. Don't inject anything. */
    if (!document.querySelector("#trade, main.trade__main")) {
      console.log("[PoE Helper] no #trade element — not mounting the panel");
      return false;
    }
    if (document.getElementById("ph-panel")) return true;
    build();
    PH.browserAPI.storage.local.get("phTheme").then(({ phTheme }) => {
      if (!phTheme) return;
      PH.icons.setTheme(phTheme);
      refresh();
    });
    /* Chosen in another tab, it applies here too. */
    PH.browserAPI.storage.onChanged?.addListener((changes) => {
      if (!changes.phTheme) return;
      PH.icons.setTheme(changes.phTheme.newValue);
      refresh();
    });
    const last = sessionStorage.getItem(TAB_KEY);
    selectTab(renderers[last] ? last : currentTab);
    PH.browserAPI.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (msg?.type !== "PH_IMPORT_STATUS" || PH.location.current().version !== "2") return;
      PH.builds.arrive(msg);
      sendResponse(true);
    });
    return true;
  }

  return { mount, expand: () => { if (isCollapsed()) setCollapsed(false); }, refresh, restorePlace, registerTab, selectTab, setRateLimit, tab: () => currentTab };
})();
