/* =========================================================================
   bookmarks.js — the Bookmarks tab: folders, saved searches, backup tools.
   ========================================================================= */

window.PH = window.PH || {};

PH.bookmarks = (() => {
  const { el, button, menu, inlineForm, toast, empty, makeSortable, formatPrice } = PH.ui;

  const SHUT_KEY = "ph-shut-folders";
  const BUILD_SHUT_KEY = "ph-shut-build-folders";
  const OTHERS_OPEN_KEY = "ph-open-other-folders";
  const SHOW_ARCHIVE_KEY = "ph-show-archive";

  /* Which folders are shut is UI state, so it lives in localStorage. A folder
     is open until it is shut. A sub-folder's copy on Saved is "saved:<id>".
     The build's folders on the Builds tab open and shut apart from these. */
  function openState(key) {
    const shut = () => new Set((localStorage.getItem(key) || "").split(",").filter(Boolean));
    const keep = (ids) => localStorage.setItem(key, [...ids].join(","));
    return {
      keep,
      isOpen: (id) => !shut().has(id),
      setExpanded(id, open) {
        const set = shut();
        open ? set.delete(id) : set.add(id);
        keep(set);
      },
    };
  }
  const listState = openState(SHUT_KEY);
  const buildState = openState(BUILD_SHUT_KEY);
  const { isOpen, setExpanded, keep: keepShut } = listState;
  /* Other builds' folders on the Builds tab are shut until opened there; what
     is inside one opens and shuts as in the open build's. */
  function othersState(folders) {
    const ids = folders.map((f) => f.id);
    const opened = () => (localStorage.getItem(OTHERS_OPEN_KEY) || "").split(",").filter(Boolean);
    return {
      isOpen: (id) => (ids.includes(id) ? opened().includes(id) : buildState.isOpen(id)),
      setExpanded(id, open) {
        if (!ids.includes(id)) return buildState.setExpanded(id, open);
        localStorage.setItem(OTHERS_OPEN_KEY, [...opened().filter((one) => one !== id), ...(open ? [id] : [])].join(","));
      },
    };
  }
  /* The one picked from a stack on the Builds tab opens and the rest of its
     list shut. */
  function showOnlyBuilt(id, ids, others) {
    if (others) {
      const kept = (localStorage.getItem(OTHERS_OPEN_KEY) || "").split(",").filter((one) => one && !ids.includes(one));
      return localStorage.setItem(OTHERS_OPEN_KEY, [...kept, id].join(","));
    }
    for (const one of ids) buildState.setExpanded(one, one === id);
  }

  /* Opens one folder and closes every other. */
  async function showOnly(id) {
    const folders = await PH.store.getFolders();
    keepShut(folders.flatMap((f) => [f.id, `saved:${f.id}`]).filter((one) => one !== id));
    for (const f of folders) PH.scrollDock.mine(f.id, f.id === id);
    /* The build's own folder is in the tray, which opens or shuts with it. */
    PH.builds.setTray((await PH.builds.hung()).ids.includes(id));
  }

  /* Kept for this browser tab, as the panel's tab is. */
  const showArchive = () => sessionStorage.getItem(SHOW_ARCHIVE_KEY) === "true";
  const flipArchive = () => {
    sessionStorage.setItem(SHOW_ARCHIVE_KEY, String(!showArchive()));
    PH.panel.refresh();
  };

  /* Debounces Total Cost history pushes — see the note above renderTrades'
     own push. One timer per folder (a Map, not a single variable) since
     more than one folder can be open and settling at once. */
  const totalCostPushTimers = new Map(); // folderId -> setTimeout id
  const TOTAL_COST_PUSH_DEBOUNCE_MS = 4000;

  /* An inline editor open somewhere in the tree — we keep one at a time so
     the panel never fills up with half-finished forms. */
  let editing = null; // { kind, folderId?, tradeId? }

  function setEditing(next) {
    editing = next;
    PH.panel.refresh();
  }

  /* ---------------------------------------------------------------- render */

  async function render(container) {
    const pageLocation = PH.location.current();
    const version = pageLocation.version;
    const [folders, lastSeenLeagues] = await Promise.all([
      PH.store.getFolders(),
      PH.store.getLastSeenLeagues(),
    ]);

    const context = { pageLocation, lastSeenLeagues };

    /* Folders are scoped to the game you're browsing — PoE 2 folders don't
       clutter the panel while you're on the PoE 1 site. */
    const forThisGame = folders.filter((f) => (f.version ?? "1") === version);
    /* A sub-folder is drawn inside its parent. */
    context.folders = folders;
    context.filling = []; // open folders still loading their rows
    const visible = forThisGame.filter((f) => !PH.subfolders.isNested(folders, f)
      && (showArchive() ? f.archivedAt : !f.archivedAt));
    const linked = showArchive() ? { ids: [] } : await PH.builds.hung();
    const above = visible.filter((f) => linked.ids.includes(f.id));
    const listed = visible.filter((f) => !linked.ids.includes(f.id));
    const unfolded = above.length > 0 && PH.builds.trayOpen();

    /* One shared fetch, up front, for every currently-open folder's trades
       — readAll() already reads every folder's trades in a single call, so
       each open folder independently re-fetching that same data (what
       renderTrades used to do on its own) was pure repeated work once more
       than one folder is open at a time. Only paid when something's
       actually open, so a fully collapsed panel still costs nothing extra. */
    const tradesByFolder = listed.some((f) => isOpen(f.id)) || unfolded
      ? (await PH.store.readAll()).trades
      : null;

    /* The open build's folder hangs from its bar while the bar is unfolded. */
    if (unfolded) {
      const drop = el("div", { class: `ph-hung${above.length > 1 ? " ph-hung-many" : ""}` });
      for (const folder of above) drop.append(folderRow(folder, { ...context, alone: above.length === 1 }, tradesByFolder, true));
      wireTradeDrag(drop);
      container.append(drop);
    }

    if (showArchive()) {
      container.append(el("div", { class: "ph-toolbar ph-main-toolbar ph-archive-head" },
        el("div", { class: "ph-toolbar-row" },
          el("span", { class: "ph-slot-title", text: "Archive" }),
          button("Back to active", { onClick: flipArchive }))));
    }

    if (visible.length === 0) {
      container.append(empty(
        showArchive()
          ? "No archived folders."
          : "No folders yet. Create one, then use “Register Search” to save the search you're looking at."
      ));
    } else {
      const list = el("div", { class: "ph-folders" });
      for (const folder of listed) list.append(folderRow(folder, context, tradesByFolder));
      makeSortable(list, {
        handleSelector: ".ph-folder-head",
        onReorder: async (ids) => {
          await PH.store.reorderFolders(ids);
        },
        onOut: (id) => trashed(PH.store.deleteFolder(id)),
      });
      wireTradeDrag(list);
      container.append(list);
    }

    /* A new folder is made where it will land, after the last one. It would
       land in the active list, so the archive offers none. */
    if (!showArchive()) {
      container.append(button("＋ New folder", {
        class: "ph-btn ph-btn-primary ph-register ph-new-folder",
        onClick: () => editFolder({ version }),
      }));
    }

    /* The importer opens beside its button, at the bottom. */
    if (editing?.kind === "import-folder") {
      container.append(folderImporter(() => setEditing(null)));
    }

    container.append(backupTools(forThisGame));

    /* The list is shown with its rows in it, so an opening folder grows to its
       full height. A slow first price load is not waited out. */
    await Promise.race([Promise.allSettled(context.filling), new Promise((done) => setTimeout(done, 600))]);
  }

  /* The open build's folders as the Builds tab draws them: the folders of the
     Bookmarks tab, searches, sub-folders and adding row included. */
  async function buildFolders(linked, { pageLocation, lastSeenLeagues, folders, away, others = false }) {
    /* Folded to make way for the other builds, a press only takes the view back. */
    const state = away ? { isOpen: () => false, setExpanded: away } : others ? othersState(linked) : buildState;
    const context = { pageLocation, lastSeenLeagues, folders, filling: [], state,
      named: linked.length > 1, others };
    const tradesByFolder = linked.some((f) => state.isOpen(f.id)) ? (await PH.store.readAll()).trades : null;
    const list = el("div", { class: `ph-folders ${others ? "ph-other-marks" : "ph-build-marks"}` });
    for (const folder of linked) list.append(folderRow(folder, context, tradesByFolder));
    if (away) {
      for (const row of list.children) {
        row.dataset.away = "";
        /* Scrolling past never takes the view back; a press does. */
        row.phSetOpen = (open, passing) => {
          if (!open || passing) return undefined;
          away();
          return PH.panel.refresh();
        };
      }
    }
    if (others) {
      list.addEventListener("click", (e) => {
        const link = e.target.closest("a.ph-trade-link");
        if (link) PH.builds.stayAt(PH.location.parseUrl(link.href)?.slug);
      }, true);
    }
    wireTradeDrag(list);
    await Promise.race([Promise.allSettled(context.filling), new Promise((done) => setTimeout(done, 600))]);
    return list;
  }

  /* --------------------------------------------------- Solved Exile builds */

  /* To Build on a search bookmarked in a linked folder go to that
     folder's build. Solved Exile is PoE 2 here, so PoE 1 folders get none. */
  /* The link in a folder's title, lit while the folder has a build. */
  function folderLink(folder) {
    const build = folder.solvedBuild;
    return PH.ui.iconButton(PH.ui.icon("link"), {
      title: build ? `Build: ${build.name}\nClick to change or unlink` : "Link a build to this folder",
      class: build ? "ph-folder-link ph-folder-linked" : "ph-folder-link",
      onClick: () => PH.builds.pick("folder", folder.id),
    });
  }

  function buildMenuItems(folder) {
    return [
      "-",
      { label: "New Solved Exile build", disabled: folder.version !== "2", onClick: async () => {
        const result = await PH.solved.builds("new");
        if (!report(result)) toast("Name and save the build, then link it with the folder's link icon.");
      } },
    ];
  }

  function report(result) {
    if (result.error) PH.solved.fail(result.error);
    return Boolean(result.error);
  }

  /* ----------------------------------------------------------- folder row */

  /* A total of nothing is no total; one under a chaos is still one. */
  const totalText = (amount, version) => (!amount ? "N/A" : amount < 1 ? "< 1c" : formatChaosOrDivine(amount, version));

  /* Totals at one exchange rate, today's, so that a moving rate is not taken for
     a moving price. Without a rate, or in a history from before totals kept what
     they were made of, the amounts can't be compared: the last one is all there
     is to show. */
  function valued(history) {
    const worths = history.map((entry) => [...PH.store.countedParts(entry.parts ?? {}).values()].map(([amount, currency]) => PH.prices.toChaosEquivalent({ amount, currency })));
    if (!history.at(-1)?.parts || worths.flat().includes(null)) return history.slice(-1);
    return history.map((entry, i) => ({ ...entry, amount: worths[i].reduce((sum, w) => sum + w, 0) }));
  }

  /* The folder's Total Cost pill, or null before it has one. `prefix` is left
     off where the pill is captioned instead. */
  function totalBadge(folder, prefix = "Total Cost: ") {
    return priceTrendUI(valued(folder.totalCostHistory ?? []), {
      badgeClass: "ph-folder-total",
      formatLatest: (entry) => `${prefix}${totalText(entry.amount, folder.version)}`,
      formatAmount: (entry) => totalText(entry.amount, folder.version),
      historyTitle: "Total cost history",
      version: folder.version,
    }).badge;
  }

  function folderMenu(folder, { first, source, ...options } = {}) {
    return menu([
      first,
      { label: first ? "Edit folder" : "Edit name, color and icon", onClick: () => editFolder(folder) },
      { label: "Open build on Solved Exile", disabled: !(folder.version === "2" && folder.solvedBuild),
        onClick: () => PH.builds.open(folder.solvedBuild) },
      source,
      { label: "Copy share code", onClick: () => copyFolderCode(folder) },
      ...buildMenuItems(folder),
      { label: folder.archivedAt ? "Restore from archive" : "Archive", onClick: async () => {
        await PH.store.toggleFolderArchive(folder.id);
        PH.panel.refresh();
      } },
      "-",
      { label: "Reset Total Cost trend", disabled: !folder.totalCostHistory?.length, onClick: (e) => PH.ui.askRemove(e,
        `Reset the trend for “${folder.title}”’s Total Cost? The current total stays; its trend arrow and past totals go.`,
        /* The total as it stands now, so a push still waiting can't add a second point. */
        async () => {
          const counted = await countedTrades(folder);
          await PH.store.clearFolderTotalCost(folder.id, totalCostFor(counted), partsOf(counted));
          PH.panel.refresh();
        }, "Reset") },
      { label: "Clear price history for this folder", onClick: (e) => PH.ui.askRemove(e,
        `Clear the price history for every search in “${folder.title}”, and its Total Cost history? The searches stay.`,
        async () => { await PH.store.clearFolderPriceHistory(folder.id); PH.panel.refresh(); }, "Clear") },
      "-",
      { label: "Delete folder", danger: true, onClick: async () => { await PH.store.deleteFolder(folder.id); PH.panel.refresh(); } },
    ], options);
  }

  function folderRow(folder, context, tradesByFolder, hanging = false) {
    const state = context.state ?? listState;
    const shown = hanging || state.isOpen(folder.id);

    const tint = PH.icons.folderTint(folder.color, folder.solvedBuild, folder.rows, folder.font, folder.second);
    const row = el("div", { class: (folder.solvedBuild ? "ph-folder ph-folder-built" : "ph-folder") + tint.cls,
      style: tint.style, dataset: { id: folder.id } });

    const toggle = el("button", {
      type: "button",
      class: "ph-folder-toggle",
      "aria-expanded": String(shown),
      onclick: () => {
        /* By what is on screen: scrolling shuts a folder without changing what
           was chosen, and a press on it must still open it. */
        const open = toggle.getAttribute("aria-expanded") !== "true";
        state.setExpanded(folder.id, open);
        if (state === listState) PH.scrollDock.mine(folder.id, open);
        PH.panel.refresh();
        if (open) PH.scrollDock.reveal(folder.id);
      },
    });
    toggle.append(
      /* overflowTitle — same reasoning as .ph-trade-title above:
         .ph-folder-title's own CSS ellipsis-truncates a long one, so this
         is the only way to read the rest without renaming it. */
      el("span", { class: "ph-folder-title", text: folder.title, overflowTitle: folder.title })
    );

    /* folder.totalCostHistory is a cached, capped history (same shape and
       PH.store.pushFolderTotalCost mechanics as a trade's priceHistory),
       refreshed only when the folder is opened (see renderTrades) — reading
       it here means a collapsed folder shows its last-known total, trend
       arrow, and hover popup with no trades fetch at all, keeping the "one
       storage read instead of twenty" property intact even with Total Cost
       visible everywhere. It can go stale between opens (a price change
       elsewhere doesn't retroactively update a folder you haven't opened
       since) — a deliberate trade-off in favor of that read-count property,
       over always reading every folder's trades up front. */
    const total = totalBadge(folder);

    /* Built as one el() call with the children passed directly: el() skips
       null entries (totalBadge is null while there's no history to show),
       where a native .append() would write them out as the text "null". */
    /* A folder's icon opens its editor; without one there is only the "…" menu. */
    const badge = folder.icon ? el("button", { type: "button", class: "ph-folder-icon", "aria-label": "Edit folder",
      onclick: () => editFolder(folder) }, PH.icons.render(folder.icon, { quiet: true })) : null;

    const head = el("div", { class: `ph-folder-head ${shown ? "ph-open" : ""}`.trim(),
      /* The whole title bar folds the folder, not only its name. */
      onclick: hanging ? null : (e) => {
        if (!e.target.closest("button, .ph-menu-wrap, .ph-menu, .ph-folder-total")) toggle.click();
      } },
      badge,
      toggle,
      folder.version === "2" ? folderLink(folder) : null,
      total,
      /* Hanging alone, its menu is among the bar's buttons. */
      hanging && context.alone ? null : folderMenu(folder)
    );

    row.append(head);


    if (shown) {
      const body = el("div", { class: "ph-folder-body" });
      row.append(body);
      /* A collapsed folder never reaches here at all, so a panel with
         twenty collapsed folders still costs nothing; render() already
         fetched every open folder's trades in one shared call above. */
      context.filling?.push(renderTrades(body, folder, context, tradesByFolder));
    }

    /* Opens or closes this folder in place, without redrawing the list. */
    row.phSetOpen = async (open, passing = false) => {
      if (!passing) state.setExpanded(folder.id, open);
      head.classList.toggle("ph-open", open);
      toggle.setAttribute("aria-expanded", String(open));
      row.querySelector(":scope > .ph-folder-body")?.remove();
      if (!open) return;
      const body = el("div", { class: "ph-folder-body" });
      row.append(body);
      await renderTrades(body, folder, context, null);
    };

    return row;
  }

  /* Sum of each trade's most recently captured price, converted to a
     chaos-equivalent so mixed chaos/divine trades add up sensibly — same
     conversion priceTrend and the sparkline use. Trades with no captured
     price yet (never saved with a price) just don't contribute, rather
     than treating "unknown" as 0. Returns null if nothing in the folder
     has a price to count at all — distinct from 0, which means "priced
     trades that happen to sum to zero," not "nothing priced."

     Also returns null — the whole total, not just that one trade — if a
     divine-priced trade exists but can't be converted right now (the
     exchange rate hasn't loaded yet). An earlier version silently dropped
     just that trade from the sum, which produced a technically-valid-
     looking but wrong (too low) total; since renderTrades pushes any total
     that differs from what's already stored, that wrong number would get
     recorded as a real history entry — visible as the price oscillating
     between the real total and a smaller one on every re-render, since
     each one looked like a genuine change from the last. Bailing out
     entirely here means renderTrades' own null check skips the push that
     render instead, leaving the last real total alone until a render with
     the rate actually loaded corrects it. */
  /* A folder's total covers its own searches and those in its sub-folders. Those
     for one slot, by their own link or their sub-folder's, are marked alike. */
  async function countedTrades(folder, tradesByFolder) {
    const { folders, trades } = tradesByFolder ? { folders: await PH.store.getFolders(), trades: tradesByFolder }
      : await PH.store.readAll();
    return [folder, ...(folder.parentId ? [] : PH.subfolders.childrenOf(folders, folder.id))]
      .flatMap((f) => (trades[f.id] ?? []).map((trade) => {
        const alike = PH.subfolders.slotIn(folder, trade, f);
        return alike ? { ...trade, alike } : trade;
      }));
  }

  const pricesOf = (trade) => trade.priceHistory ?? (trade.priceAtSave ? [trade.priceAtSave] : []);
  /* What a total is made of, for PH.store.nextTotals. */
  const partsOf = (trades) => trades.filter((trade) => pricesOf(trade).length)
    .map((trade) => ({ id: trade.id, price: pricesOf(trade).at(-1), first: pricesOf(trade).length < 2, since: trade.repointedAt, alike: trade.alike }));

  function totalCostFor(trades) {
    const prices = trades.map((trade) => pricesOf(trade).at(-1)).filter(Boolean);
    if (!prices.length || prices.some((price) => PH.prices.toChaosEquivalent(price) == null)) return null;
    const parts = Object.fromEntries(partsOf(trades).map(({ id, price, alike }) => [id, [price.amount, price.currency, alike]]));
    return [...PH.store.countedParts(parts).values()]
      .reduce((sum, [amount, currency]) => sum + PH.prices.toChaosEquivalent({ amount, currency }), 0);
  }

  async function renderTrades(body, folder, context, tradesByFolder) {
    /* tradesByFolder is folderRow's shared, already-fetched map — the
       fallback fetch below only matters if this is ever called without it. */
    const trades = tradesByFolder ? (tradesByFolder[folder.id] ?? []) : await PH.store.getTrades(folder.id);

    /* Total Cost recomputes on every render of an open folder, same as the
       trade rows below it draw from this same `trades` — so what's shown
       never visibly disagrees with what's actually shown per-trade. The
       actual history push is debounced, not immediate, though: each trade
       updates its own price independently (visiting one bookmarked search
       at a time), so
       checking several items in a row would otherwise recompute and push a
       new total after *each* one — one history slot per trade checked,
       not one entry for the settled result once you're done. Scheduling
       the push a few seconds out and re-scheduling (not stacking) on every
       subsequent render means only the *last* total in a burst actually
       gets recorded — see totalCostPushTimers above. The redraw after the
       push finds the same prices already stored and schedules no new
       timer, so this settles after one extra cycle rather than looping. */
    /* With nothing priced left, a total already shown drops to zero rather
       than standing for searches that are gone. */
    const counted = await countedTrades(folder, tradesByFolder);
    const unpriced = !counted.some((t) => t.priceHistory?.length || t.priceAtSave);
    const freshTotal = unpriced ? (folder.totalCostHistory?.length ? 0 : null) : totalCostFor(counted);
    const items = partsOf(counted);
    const recorded = folder.totalCostHistory ?? [];
    /* A queued total is dropped first: the render may now match what's stored. */
    clearTimeout(totalCostPushTimers.get(folder.id));
    if (freshTotal != null && !PH.store.sameTotals(recorded, PH.store.nextTotals(recorded, items, {}))) {
      totalCostPushTimers.set(folder.id, setTimeout(() => {
        totalCostPushTimers.delete(folder.id);
        PH.store.pushFolderTotalCost(folder.id, items, {
          amount: freshTotal,
          currency: "chaos",
          capturedAt: new Date().toISOString(),
        });
      }, TOTAL_COST_PUSH_DEBOUNCE_MS));
    }

    const subs = folder.parentId ? [] : PH.subfolders.childrenOf(context.folders, folder.id);
    if (trades.length === 0 && !subs.length && editing?.kind !== "new-trade") {
      body.append(el("div", { class: "ph-folder-empty", text: "Nothing saved here yet." }));
    }

    /* poe.ninja has item prices for both games now, each with its own fixed
       catalog — see PRICE_CATEGORIES in service-worker.js. Loaded once per
       folder, not once per row; PH.prices caches it client-side too, so
       this is cheap after the first real fetch. */
    if (!unpriced) {
      await PH.prices.loadPriceIndex();
    }
    const nested = [];
    for (const sub of subs) nested.push(await subRow(sub, folder, context, tradesByFolder));

    /* Dragging trades (within this folder or into another) is handled once
       for the whole folder list — see wireTradeDrag. */
    const list = el("div", { class: "ph-trades" });
    for (const trade of trades) list.append(tradeRow(folder, trade, context));
    body.append(list, ...nested);

    if (editing?.kind === "edit-trade" && editing.folderId === folder.id) {
      const trade = trades.find((t) => t.id === editing.tradeId);
      /* An editor stands where the adding row would lie over its buttons, so
         the row waits; a search deleted while being edited leaves it. */
      if (trade) return body.append(shown(tradeEditor(folder, trade, () => setEditing(null))));
    }

    if (editing?.kind === "new-trade" && editing.folderId === folder.id) {
      const form = shown(newTradeForm(folder, context));
      form.classList.toggle("ph-form-top", Boolean(editing.top));
      body.append(form);
    } else if (!folder.parentId && folder.solvedBuild) {
      body.append(el("div", { class: "ph-sub-actions ph-folder-add" },
        registerButton(folder, context), PH.subfolders.addButton(folder)));
    } else {
      body.append(el("div", { class: "ph-folder-add" }, registerButton(folder, context)));
    }
  }

  /* The one price a slot's sub-folder adds to the build's cost, or null. */
  function cheapestBadge(trades, version, into = "the build's cost") {
    const priced = trades.filter((trade) => pricesOf(trade).length)
      .map((trade) => ({ trade, worth: PH.prices.toChaosEquivalent(pricesOf(trade).at(-1)) }));
    if (!priced.length || priced.some(({ worth }) => worth == null)) return null;
    const { trade } = priced.reduce((best, one) => (one.worth < best.worth ? one : best));
    return priceTrendUI(pricesOf(trade).map(({ deal, ...entry }) => entry), {
      badgeClass: "ph-folder-total",
      formatLatest: formatPrice,
      formatAmount: formatPrice,
      historyTitle: "Price history",
      version,
      footer: priced.length > 1 ? [el("hr", { class: "ph-hover-popup-divider ph-section-break" }),
        `Cheapest of ${priced.length}: ${trade.title || "Untitled item"}`, `Only this one counts into ${into}.`] : [],
    }).badge;
  }

  /* A folder inside a build's folder. Its class is a folder's, so searches can
     be dragged in and out of it. */
  async function subRow(sub, parent, context, tradesByFolder) {
    const folder = { ...sub, solvedBuild: parent.solvedBuild };
    const state = context.state ?? listState;
    const open = state.isOpen(sub.id);
    const tint = PH.icons.subTint(sub, parent);
    const row = el("div", { class: "ph-folder ph-sub" + tint.cls, style: tint.style, dataset: { id: sub.id } });
    const flip = () => {
      state.setExpanded(sub.id, !open);
      PH.panel.refresh();
    };
    /* The piece's picture leads, as a folder's icon does. */
    const [linker, more, badge] = PH.subfolders.controls(sub, parent);
    /* A slot is settled by any one of its searches, as its item is. */
    if (sub.piece && (tradesByFolder[sub.id] ?? []).some((trade) => trade.completedAt)) {
      linker.classList.add("ph-is-done");
      if (sub.piece.art) linker.append(PH.ui.icon("check"));
      else linker.replaceChildren(PH.ui.icon("check"));
    }
    /* Of all the build's folder holds for the slot, as one may lie outside. */
    const price = sub.piece ? cheapestBadge((await countedTrades(parent, tradesByFolder))
      .filter((trade) => trade.alike === PH.subfolders.slotKey(sub.piece)), folder.version) : null;
    row.append(el("div", { class: `ph-folder-head ${open ? "ph-open" : ""}`.trim(),
      onclick: (e) => { if (!e.target.closest("button, .ph-menu-wrap, .ph-menu, .ph-folder-total")) flip(); } },
      badge,
      linker,
      el("button", { type: "button", class: "ph-folder-toggle", "aria-expanded": String(open), onclick: flip },
        el("span", { class: "ph-folder-title", text: sub.title, overflowTitle: sub.title })),
      price,
      more));
    if (open) {
      const body = el("div", { class: "ph-folder-body" });
      row.append(body);
      await renderTrades(body, folder, context, tradesByFolder);
    }
    return row;
  }

  /* ------------------------------------------------------- trade dragging */

  /* The trade being dragged, shared so it can cross between the folders under
     the build's bar and those in the list. */
  let drag = null; // { row, fromFolderId, originParent, originNext, dropped }
  let highlighted = null;

  /* Drag a trade to reorder it within its folder or move it into
     another one. Wired once on the whole .ph-folders list rather than per
     .ph-trades list, because a trade can leave its own list and because the
     drop target is the whole folder, not just its rows: a collapsed folder
     (no body at all) or an empty one (a 0px-tall list behind the "Nothing
     saved here yet" line) still accepts a drop anywhere on it.

     While hovering an open folder the row is shown where it would land; on
     a collapsed one the row stays in its original place, the folder is
     outlined, and the drop adds the trade to the end. Hovering anything
     that isn't a folder (the gaps between them) is not a drop target, and
     the row is never placed there. A drag that ends without a drop puts the
     row back exactly where it started; only a drop is saved. */
  function wireTradeDrag(foldersList) {
    /* The innermost one, which may be a sub-folder. */
    const folderOf = (node) => {
      const folder = node?.closest?.(".ph-folder");
      return folder && foldersList.contains(folder) ? folder : null;
    };
    const tradesListOf = (folder) => folder.querySelector(":scope > .ph-folder-body > .ph-trades");
    const highlight = (folder) => {
      if (highlighted === folder) return;
      highlighted?.classList.remove("ph-drop-target");
      highlighted = folder;
      folder?.classList.add("ph-drop-target");
    };
    const restore = () => {
      const { row, originParent, originNext } = drag;
      originParent.insertBefore(row, originNext?.parentElement === originParent ? originNext : null);
    };

    /* A trade row is picked up from anywhere on it. */
    foldersList.addEventListener("pointerdown", (e) => {
      const row = e.target.closest(".ph-trade[data-id]");
      if (row && foldersList.contains(row)) PH.ui.armDrag(row, e.target);
    });

    foldersList.addEventListener("dragstart", (e) => {
      const row = e.target.closest?.(".ph-trade[data-id]");
      const folder = row && folderOf(row);
      if (!folder) return;
      const fromFolderId = folder.dataset.id;
      PH.ui.dragOut(row, () => trashed(PH.store.deleteTrade(fromFolderId, row.dataset.id)));
      drag = {
        row,
        fromFolderId,
        originParent: row.parentElement,
        originNext: row.nextSibling,
        dropped: false,
      };
      row.classList.add("ph-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", row.dataset.id);

      /* On the row itself: dragend fires on the dragged element, which may
         by now sit in a different folder's list. */
      row.addEventListener("dragend", () => {
        row.classList.remove("ph-dragging");
        highlight(null);
        if (drag && !drag.dropped) restore();
        drag = null;
      }, { once: true });
    });

    foldersList.addEventListener("dragover", (e) => {
      if (!drag) return;
      const folder = folderOf(e.target);
      if (!folder) {
        highlight(null);
        return;
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      highlight(folder);

      const list = tradesListOf(folder);
      if (!list) {
        if (drag.row.parentElement !== drag.originParent) restore();
        return;
      }

      const over = e.target.closest(".ph-trade[data-id]");
      if (over && over.parentElement === list) {
        if (over === drag.row) return;
        const box = over.getBoundingClientRect();
        const after = e.clientY > box.top + box.height / 2;
        list.insertBefore(drag.row, after ? over.nextSibling : over);
      } else if (drag.row.parentElement !== list) {
        /* Over the folder's header: top of the list. Anywhere else in the
           folder (empty-folder line, register button): the end. */
        const onHead = Boolean(e.target.closest(".ph-folder-head"));
        list.insertBefore(drag.row, onHead ? list.firstChild : null);
      }
    });

    foldersList.addEventListener("drop", (e) => {
      if (!drag) return;
      const folder = folderOf(e.target);
      if (!folder) return;
      e.preventDefault();
      drag.dropped = true;
      highlight(null);

      const { row, fromFolderId } = drag;
      const list = tradesListOf(folder);
      const ids = list?.contains(row)
        ? [...list.querySelectorAll(":scope > .ph-trade[data-id]")].map((n) => n.dataset.id)
        : null;
      persistTradeDrop(fromFolderId, folder.dataset.id, row.dataset.id, ids);
    });
  }

  /* After something is dragged out of the panel. */
  async function trashed(deleting) {
    await deleting;
    PH.panel.refresh();
  }

  /* Saves a dropped trade: a reorder within its own folder, or a move (the
     whole trade, price history included) into another one. `ids` is the
     target folder's order as shown, or null when it was dropped on a
     collapsed folder (the trade then goes on the end). Always re-renders
     afterwards so the panel matches what was actually saved. */
  async function persistTradeDrop(fromFolderId, toFolderId, tradeId, ids) {
    try {
      if (fromFolderId === toFolderId) {
        if (ids) await PH.store.reorderTrades(fromFolderId, ids);
        return;
      }
      if (editing?.tradeId === tradeId) editing = null;
      const moved = await PH.store.moveTrade(fromFolderId, toFolderId, tradeId, ids);
      if (!moved) toast("Couldn't move that bookmark.", { error: true });
    } finally {
      PH.panel.refresh();
    }
  }

  /* ------------------------------------------------------------ trade row */

  /* The build a bookmark belongs to: its own, or its folder's. */
  const buildOf = (folder, trade, { folders }) => trade.solvedBuild ?? folder.solvedBuild
    ?? folders?.find((f) => f.id === folder.parentId)?.solvedBuild ?? null;

  function tradeRow(folder, trade, context) {
    const league = PH.location.resolveLeague(trade.location, context);
    const url = PH.location.buildUrl(trade.location, league);
    const done = Boolean(trade.completedAt);

    const row = el("div", {
      class: `ph-trade ${done ? "ph-done" : ""}`.trim(),
      dataset: { id: trade.id },
    });

    /* Oldest first, capped at 5 by PH.store.pushTradePrice. Trades saved
       before history existed still carry the old singular `priceAtSave`. */
    const history = trade.priceHistory ?? (trade.priceAtSave ? [trade.priceAtSave] : []);
    const latest = history.at(-1) ?? null;

    const { badge: priceBadge } = priceTrendUI(history, {
      badgeClass: "ph-trade-price",
      formatLatest: formatPrice,
      formatAmount: formatPrice,
      historyTitle: "Price history",
      version: folder.version,
      footer: latest ? ninjaLines(trade.title, folder.version) : [],
    });

    const priceGroup = el("span", { class: "ph-trade-price-group" }, priceBadge);
    /* .ph-trade-title truncates a long title with an ellipsis; overflowTitle
       shows the rest through PH.ui.hoverPopup, as every other tooltip is. */
    const { piece } = trade;
    const inner = [
      piece?.key || done ? el("span", { class: `ph-trade-piece${done ? " ph-is-done" : ""}`,
        title: [piece?.key ? `For ${PH.subfolders.slotName(piece)}: ${piece.name}` : null, done ? "Done" : null].filter(Boolean).join(". ") },
        piece?.key && piece.art ? el("img", { src: piece.art, alt: "", onerror: (e) => e.target.remove() }) : null,
        done ? PH.ui.icon("check") : null) : null,
      el("span", { class: "ph-trade-title", text: trade.title, overflowTitle: trade.title }), priceGroup];
    const link = url
      ? el("a", { class: "ph-trade-link", href: url },
          ...inner,
          trade.location.league ? el("span", { class: "ph-pin-badge", text: PH.location.displayLeague(trade.location.league), title: "Pinned to this league" }) : null
        )
      /* No league known yet — usually because you opened /trade with no
         league in the URL. Say so rather than rendering a dead link. */
      : el("span", { class: "ph-trade-link ph-trade-dead", title: "Open any league's trade page and this will light up" },
          ...inner,
          el("span", { class: "ph-pin-badge", text: "no league" })
        );

    row.append(
      link,
      menu([
        { label: "Rename", onClick: () => setEditing({ kind: "edit-trade", folderId: folder.id, tradeId: trade.id }) },
        "-",
        { label: "Copy URL", disabled: !url, onClick: () => copyText(url, "URL copied.") },
        { label: "Open live search", disabled: !(trade.location.type === "search" && url), onClick: () => {
          PH.rateLimitOverlay.openLink(PH.location.buildUrl(trade.location, league, { live: true }), true);
        } },
        "-",
        { label: "Link to a build", disabled: folder.version !== "2",
          onClick: () => PH.builds.pick("trade", `${folder.id}/${trade.id}`) },
        { label: trade.solvedBuild ? `Remove from ${trade.solvedBuild.name}` : "Remove from build",
          disabled: !(folder.version === "2" && trade.solvedBuild),
          onClick: (e) => PH.builds.remove(e, { kind: "trade", id: `${folder.id}/${trade.id}` },
            trade.solvedBuild, trade.title) },
        { label: "Link to a worn item", disabled: !(folder.version === "2" && (trade.piece || buildOf(folder, trade, context))),
          onClick: () => PH.subfolders.linkSearch(folder, trade, buildOf(folder, trade, context)) },
        { label: "Point at the search I'm on now", onClick: () => repointTrade(folder, trade, buildOf(folder, trade, context)) },
        { label: done ? "Mark as not done" : "Mark as done", onClick: async () => {
          const saved = await PH.store.saveTrade(folder.id, { id: trade.id, completedAt: done ? null : new Date().toUTCString() });
          if (!saved) toast("That search no longer exists.", { error: true });
          PH.panel.refresh();
        } },
        "-",
        { label: "Delete", danger: true, onClick: async () => {
          await PH.store.deleteTrade(folder.id, trade.id);
          PH.panel.refresh();
        } },
      ])
    );


    return row;
  }

  /* --------------------------------------------------------------- editors */

  const GROUP_KEY = "ph.iconGroup"; // the icon group that is open

  /* The icons under collapsible headings: currency and the like, then a
     heading for each class. */
  function iconGroups(version, chosen, onPick, color, onColor) {
    const { classes, items } = PH.icons.optionsFor(version);
    const groups = [["Items", items], ...classes.map(([name, , slugs]) => [name, slugs])];
    /* One at a time, so the box never needs to scroll. */
    const opened = localStorage.getItem(GROUP_KEY) ?? groups.find(([, slugs]) => slugs.includes(chosen))?.[0];
    const show = (grid, head, open) => {
      grid.hidden = !open;
      head.setAttribute("aria-expanded", String(open));
    };
    const all = [];
    return el("div", { class: "ph-icon-groups" }, groups.map(([name, slugs]) => {
      const open = opened === name;
      const grid = el("div", { class: "ph-icon-picker", hidden: !open }, slugs.map((slug) => el("button", {
        type: "button",
        class: `ph-icon-choice ${chosen === slug ? "ph-chosen" : ""}`.trim(),
        title: PH.icons.prettyName(slug),
        onclick: () => onPick(chosen === slug ? null : slug),
      }, PH.icons.render(slug, { quiet: true }))));
      const own = PH.icons.CLASS_COLORS[name];
      if (own) grid.prepend(el("div", { class: "ph-swatches ph-class-swatches" }, chips(own, color, onColor)));
      const head = el("button", { type: "button", class: "ph-icon-group", "aria-expanded": String(open),
        onclick: () => {
          const next = grid.hidden;
          for (const [g, h] of all) show(g, h, false);
          show(grid, head, next);
          if (next) PH.unfold.grow(grid);
          localStorage.setItem(GROUP_KEY, next ? name : "");
        } },
        el("span", { text: name }), el("span", { class: "ph-icon-group-arrow", text: "▸" }));
      all.push([grid, head]);
      return el("div", {}, head, grid);
    }));
  }

  /* Colors as squares to choose from. */
  const chips = (list, chosen, onPick) => list.map(([name, value]) => el("button", {
    type: "button",
    class: `ph-swatch${value === chosen ? " ph-chosen" : ""}${value ? "" : " ph-swatch-none"}${value === PH.icons.FOLDER_COLORS[0][1] ? " ph-swatch-pattern" : ""}`,
    style: value ? `background: ${value}` : null,
    "aria-label": name,
    title: name,
    onclick: () => onPick(value),
  }));

  /* What a color is called, for saying what the clear square gives. */
  function colorName(hex, otherwise) {
    if (!hex) return otherwise;
    if (hex === PH.icons.SLATE) return "Slate";
    if (hex === "#000000") return "Black";
    const all = [...PH.icons.FOLDER_COLORS, ...PH.icons.PALETTE, ...Object.values(PH.icons.CLASS_COLORS).flat()];
    return all.find(([, value]) => value === hex)?.[0] ?? "Extension color";
  }

  /* Every class's colors, less the one already given a row of its own. */
  const classGroups = (own = "") => PH.icons.optionsFor(PH.location.current().version).classes
    .filter(([name]) => name !== own)
    .map(([name]) => [name, PH.icons.CLASS_COLORS[name] ?? []]).filter(([, colors]) => colors.length);

  /* The folder colors, and a class's own beneath them where given. */
  /* `others` are further groups, [heading, colors], shown when asked for. */
  let showOthers = false;
  function swatches(chosen, onPick, extra = [], heading = "", lead = [], others = [], fallback = colorName(PH.icons.shade(), "Slate")) {
    const box = el("div");
    const base = [...lead, ...PH.icons.FOLDER_COLORS];
    /* A color in use that is offered nowhere still gets its square, so one is
       always lit. */
    /* A color in use that is offered nowhere still gets its square, so one is
       always lit. */
    const offered = [...base, ...extra, ...others.flatMap(([, colors]) => colors)];
    if (chosen && !offered.some(([, hex]) => hex === chosen)) base.push(["Current", chosen]);
    /* One "…" opens every class's colors; it starts open when one of them is
       the color in use. */
    const has = (list) => list.some(([, hex]) => hex === chosen);
    let open = !has(base) && !has(extra) && others.some(([, colors]) => has(colors));
    if (open) showOthers = true;
    /* Each picker keeps its own; the shared one is how the next is drawn. */
    open = showOthers;
    const pick = (value) => { chosen = value; paint(); onPick(value); };
    const paint = () => box.replaceChildren(
      el("div", { class: "ph-swatches" }, chips([[`${fallback} (default)`, null], ...base], chosen, pick),
        others.length ? el("button", { type: "button", class: "ph-swatch ph-swatch-more",
          "aria-label": open ? "Hide class colors" : "Class colors", title: open ? "Hide class colors" : "Class colors",
          "aria-expanded": String(open), onclick: toggle }, PH.ui.icon("more")) : null),
      /* The build's own class shows under its name without being asked for. */
      extra.length ? el("div", { class: "ph-swatch-group" },
        el("div", { class: "ph-swatch-head", text: heading }),
        el("div", { class: "ph-swatches" }, chips(extra, chosen, pick))) : "",
      open && others.length ? classGrid() : "");
    const classGrid = () => el("div", { class: "ph-swatch-classes" }, others.map(([name, colors]) =>
      el("div", { class: "ph-swatch-class" }, el("span", { text: name }),
        el("div", { class: "ph-swatches" }, chips(colors, chosen, pick)))));
    const toggle = () => {
      open = showOthers = !open;
      paint();
      if (open) PH.unfold.grow(box.querySelector(".ph-swatch-classes"));
    };
    paint();
    return box;
  }

  /* A folder's name, color, row style and icon, in a box beside the panel. A
     sub-folder has no icon. Each pick is saved as it is made; a typed name is
     taken by the check or Enter, and the box stays open. A new folder is made
     with its name, wearing whatever was picked before it. */
  /* How a folder's color reaches its rows, shown as a picture of each. */
  let opening = false; // the second color row is about to appear
  /* `kin` is the class icon whose colors are offered as second colors too. */
  function stylePicker(rows, color, onPick, built = false, second = null, onSecond = () => {}, kin = null) {
    /* `kin` is an ascendancy's icon, or a class itself where there is none. */
    const family = PH.icons.classNameFor(kin) ?? (PH.icons.CLASS_COLORS[kin] ? kin : null);
    const shown = PH.icons.rowStyle(rows, built);
    const worn = color ?? (built === "plate" ? PH.icons.FOLDER_COLORS[0][1] : null);
    /* A build fades by the palette's own colors, whichever build that follows. */
    const fade = PH.icons.fadeDefault(worn, built ? PH.icons.theme() : undefined);
    const two = PH.icons.isGradient(shown)
      ? el("div", { class: "ph-second" }, el("div", { class: "ph-swatch-head", text: "Fade to" }),
        swatches(second, onSecond, PH.icons.CLASS_COLORS[family] ?? [], family ? `${family} colors` : "", [["Black", "#000000"]],
          classGroups(family), colorName(fade, "Slate")))
      : null;
    if (two && opening) requestAnimationFrame(() => PH.unfold.grow(two));
    opening = false;
    const row = el("div", { class: `ph-row-styles ph-button-styles${worn ? "" : " ph-styles-black"}`, role: "group", "aria-label": "Button style",
      style: `--row-a: ${worn ?? "#000000"}; --row-b: ${second ?? fade}${worn ? `; --folder: ${worn}` : ""}` },
      el("span", { text: "Fill:" }),
      ...PH.icons.ROW_STYLES.map(([label, value]) => el("button", {
        type: "button",
        class: `ph-row-style${value === shown ? " ph-chosen" : ""}`,
        "aria-label": label,
        "aria-pressed": String(value === shown),
        onclick: () => {
          opening = !two && PH.icons.isGradient(value);
          onPick(value);
        },
      }, el("span", { class: `ph-style-picture ph-style-${value}` }))));
    return el("div", { class: "ph-style-block" }, row, two);
  }

  /* `write` saves a change, for a folder kept somewhere other than bookmarks. */
  function editFolder(folder, parent, write = PH.store.saveFolder) {
    const version = folder.version ?? "1";
    const body = PH.subfolders.popout(folder.id ? "Edit folder" : "New folder");
    if (folder.id) PH.subfolders.outline(body, PH.subfolders.headOf(folder.id));
    let id = folder.id;
    let title = folder.title ?? "";
    let icon = folder.icon ?? null;
    let color = folder.color ?? null;
    let rows = folder.rows ?? null;
    let font = folder.font ?? null;
    let parentFont = null; // worn by a sub-folder that has none of its own
    let second = folder.second ?? null;
    /* A sub-folder is its parent's build's too. */
    let built = Boolean(folder.solvedBuild);
    /* The build's class, or for a folder without one, its icon's. */
    const classSlug = (of) => (of?.cls ? `poe2-${of.cls.toLowerCase().replace(/[^a-z]+/g, "-")}` : null);
    let own = classSlug(folder.solvedBuild);

    const wear = (look) => {
      ({ color, rows, second } = look);
      paintPalette();
      paintStyles();
      paintIcons();
      /* A reset, or its undo, leaves the nameplate its own color. */
      return keep({ color, rows, second }, false);
    };
    PH.subfolders.resetButton(body, async () => {
      const before = { color, rows, second };
      await wear({ color: null, rows: null, second: null });
      return () => wear(before);
    });

    /* What a folder not made yet will look like. */
    let sample = id ? null : el("div", { class: "ph-folder" }, el("div", { class: "ph-folder-head" },
      el("span", { class: "ph-folder-title", text: "New folder" })));
    const paintSample = () => {
      if (!sample) return;
      const { cls, style } = PH.icons.folderTint(color, built, rows, font, second);
      sample.className = "ph-folder" + cls;
      sample.style.cssText = style ?? "";
      sample.firstChild.firstChild.textContent = input.value.trim() || "New folder";
    };
    const keep = async (changes, picked = true) => {
      if (!id) return paintSample();
      if (!await write({ id, ...changes })) toast("That folder no longer exists.", { error: true });
      const build = folder.solvedBuild ?? parent?.solvedBuild;
      if (build && ["color", "rows", "second"].some((part) => part in changes)) {
        const released = await PH.builds.releaseFolders(build);
        if (!released && picked && "color" in changes && folder.solvedBuild && !folder.parentId) await PH.builds.followFolder(build);
      }
      PH.panel.refresh();
    };

    const { row, input, typed } = PH.subfolders.nameRow(body, {
      value: title,
      placeholder: "Folder name",
      onInput: paintSample,
      onName: async (next) => {
        title = next;
        if (id) return keep({ title: next });
        const made = { ...folder, title: next, color, rows, font, second, version };
        if (!folder.parentId) made.icon = icon;
        id = (await PH.store.saveFolder(made)).id;
        sample.remove();
        sample = null;
        /* A new folder is done once named: it is left open on its own. The
           box goes after the field has taken the name, or it would hold on. */
        await showOnly(id);
        await PH.panel.refresh();
        PH.scrollDock.show(id);
        /* Last, so the field has taken the name by the time the box goes. */
        setTimeout(() => PH.subfolders.close());
      },
    });

    /* Picked in either place, both show it. */
    const palette = el("div");
    /* What a folder that says nothing wears: for a sub-folder with no color of
       its own, its folder's look. */
    let above = null;
    const usual = () => {
      const { color: shade, second: fade, rows: fill } = (built ? PH.icons.usualLook() : PH.icons.theme().folder) ?? {};
      /* A build's folder with a color doesn't take the extension's fill. */
      const base = { color: shade, second: fade, rows: built && (color || above?.color) ? null : fill };
      return !above || color ? base
        : { color: above.color ?? base.color, second: above.second ?? base.second, rows: above.rows ?? base.rows };
    };
    const paintPalette = () => {
      palette.replaceChildren(swatches(color, (value) => pickColor(value), [], "", [], classGroups(),
        colorName(usual().color, built ? "Slate" : colorName(PH.icons.shade(), "Slate"))));
    };
    const pickColor = (value) => {
      color = value;
      paintPalette();
      paintStyles();
      paintIcons();
      keep({ color });
    };
    const styles = el("div");
    const paintStyles = () => { styles.replaceChildren(stylePicker(rows ?? usual().rows ?? null, color ?? usual().color ?? null,
      (value) => { rows = value; paintStyles(); keep({ rows }); }, built,
      second ?? usual().second ?? null, (value) => { second = value; paintStyles(); keep({ second }); }, PH.icons.classNameFor(icon) ? icon : own)); };
    if (folder.parentId) PH.store.getFolders().then((all) => {
      const parent = all.find((f) => f.id === folder.parentId)?.solvedBuild;
      built = Boolean(parent);
      own = classSlug(parent);
      parentFont = all.find((f) => f.id === folder.parentId)?.font ?? null;
      above = all.find((f) => f.id === folder.parentId) ?? null;
      paintFonts();
      paintPalette();
      paintStyles();
    });
    const fonts = el("div");
    const paintFonts = () => {
      fonts.replaceChildren(el("div", { class: "ph-row-styles", role: "group", "aria-label": "Font" },

      ...PH.icons.FONTS.map(([label, value]) => el("button", {
        type: "button",
        class: `ph-row-style ph-faced ph-font-${value}${value === (font ?? parentFont ?? PH.icons.theme().font ?? "system") ? " ph-chosen" : ""}`,
        "aria-pressed": String(value === (font ?? parentFont ?? PH.icons.theme().font ?? "system")),
        text: label,
        onclick: () => { font = value; paintFonts(); keep({ font }); },
      }))));
    };
    const icons = el("div");
    const paintIcons = () => {
      icons.replaceChildren(iconGroups(version, icon,
        (next) => { icon = next; paintIcons(); paintStyles(); keep({ icon }); }, color, (value) => pickColor(value)));
    };

    paintPalette();
    paintStyles();
    paintFonts();
    paintIcons();
    const linking = parent ? PH.ui.button(folder.piece ? `Worn piece: ${folder.piece.name}` : "Link a worn piece",
      { onClick: () => PH.subfolders.link(folder, parent) }) : "";
    const { card } = PH.subfolders;
    body.append(row, linking ? card("Worn piece", linking) : "",
      card("Colors & buttons", palette, styles),
      card("Font", fonts), sample ?? "",
      card("Icon", icons));
    typed();
    input.focus();
    if (!folder.id) PH.ui.askName(row);
  }

  function tradeEditor(folder, trade, done) {
    let pinLeague = trade.location.league ?? "";

    const pinRow = el("label", { class: "ph-checkbox" },
      el("input", {
        type: "checkbox",
        checked: Boolean(trade.location.league),
        onchange: (e) => {
          pinLeague = e.target.checked ? (PH.location.current().league ?? "") : "";
        },
      }),
      el("span", { text: `Always open in ${PH.location.displayLeague(PH.location.current().league) ?? "this league"}` })
    );

    const form = inlineForm({
      value: trade.title,
      placeholder: "Search name",
      onSubmit: async (title) => {
        const location = { ...trade.location };
        if (pinLeague) location.league = pinLeague;
        else delete location.league;
        const saved = await PH.store.saveTrade(folder.id, { id: trade.id, title, location });
        if (!saved) toast("That search no longer exists.", { error: true });
        done();
      },
      onCancel: done,
      extra: pinRow,
    });

    return el("div", { class: "ph-editor" }, form);
  }

  /* --------------------------------------------------- register current trade */

  function registerButton(folder, context) {
    const page = context.pageLocation;
    const canSave = Boolean(page.type && page.slug && page.league);
    const wrongGame = page.version !== (folder.version ?? "1");

    if (wrongGame) {
      return el("div", { class: "ph-folder-note", text: "This folder belongs to the other game version." });
    }

    /* The button says where the search will land. A build goes by level and
       ascendancy (its class, before ascending), which stays short. */
    const build = folder.solvedBuild;
    const about = build && [build.level ? `Lv ${build.level}` : "", build.cls].filter(Boolean).join(" ");
    const into = folder.parentId ? folder.title
      : build && !context.named ? `${about || build.name} build` : /\bfolder$/i.test(folder.title) ? folder.title : `${folder.title} folder`;
    return button(canSave ? `＋ Register Search to ${into}` : `Run a search to register it to ${into}`, {
      class: `ph-btn ph-register ${canSave ? "" : "ph-btn-disabled"}`.trim(),
      title: canSave ? `Register Search to ${into}` : "Open a trade search first",
      onClick: (e) => {
        if (!canSave) {
          toast("Run a search first — there's no search URL to save yet.", { error: true });
          return;
        }
        /* The form opens where the button was pressed. */
        setEditing({ kind: "new-trade", folderId: folder.id, top: Boolean(e.currentTarget.closest(".ph-folder-body")?.classList.contains("ph-add-top")) });
      },
    });
  }

  /* A form opens at the foot of its folder, which may be under the foot of the
     view: it is brought up once, after the folder has grown to hold it. */
  let brought = null;
  function shown(form) {
    const asked = editing;
    /* The list is drawn off the page first, so a form that isn't on it yet is
       left for the next look. */
    const bring = (tries) => {
      if (brought === asked) return;
      if (form.isConnected) {
        brought = asked;
        PH.ui.reveal(form, { form: true });
      } else if (tries) setTimeout(() => bring(tries - 1), 250);
    };
    setTimeout(() => bring(4), 250);
    return form;
  }

  function newTradeForm(folder, context) {
    const page = context.pageLocation;
    const worn = page.version === "2"
      ? PH.find.wornFor(page.slug, { build: buildOf(folder, {}, context) }).catch(() => null) : Promise.resolve(null);

    const suggested = PH.searchPanel.recommendTitle();
    const form = inlineForm({
      value: suggested,
      placeholder: "Name this search",
      submitLabel: "Save search",
      onSubmit: async (title) => {
        const cheapest = await cheapestFor(page.slug);
        const piece = await worn;
        if (context.others) PH.builds.stayAt(page.slug);
        const saved = await PH.store.saveTrade(folder.id, {
          title,
          completedAt: null,
          ...(piece ? { piece } : {}),
          location: { version: page.version, type: page.type, slug: page.slug },
          priceHistory: cheapest ? [cheapest] : [],
        });
        const atTop = editing?.top;
        const slot = saved && await PH.subfolders.gather(folder, saved);
        if (slot) (context.state ?? listState).setExpanded(slot.id, true);
        setEditing(null);
        /* The new row says it was saved, unless the folder's foot, where it
           lands, is out of view. */
        if (!saved) toast("That folder no longer exists.", { error: true });
        else if (slot) toast(`Saved to ${slot.title}, with the other searches for that slot.`);
        else if (atTop) toast(`Saved to ${folder.title}.`);
      },
      onCancel: () => setEditing(null),
    });
    /* A worn item's search is named after that item, not the first one found. */
    worn.then((piece) => {
      const input = form.querySelector("input");
      if (!piece?.name || input.value !== suggested) return;
      input.value = piece.name;
      if (document.activeElement === input) input.select();
    });

    return el("div", { class: "ph-editor" },
      el("div", { class: "ph-editor-note", text: `${page.type} · ${PH.location.displayLeague(page.league)}` }),
      form
    );
  }

  async function repointTrade(folder, trade, build) {
    const page = PH.location.current();
    if (!page.type || !page.slug) {
      toast("Open a search first, then try again.", { error: true });
      return;
    }
    const cheapest = await cheapestFor(page.slug);
    /* Its item goes with it, unless the search now asks for something else. */
    const piece = page.version !== "2" || trade.piece === null ? trade.piece
      : await PH.find.wornFor(page.slug, { build, piece: trade.piece }).catch(() => trade.piece);
    /* Repointing is almost always "the trade site gave this search a new ID
       after a re-search," not "this is now tracking a different item" — the
       old history is still the same conceptual thing, so it's carried
       forward (via pushTradePrice's own dedup/cap) rather than discarded:
       pointing a drifted search at its new address is no reason to lose it. */
    /* A total can't compare prices of two different searches, though. */
    const same = await PH.location.searchQueriesMatch(trade.location.slug, page.slug);
    const saved = await PH.store.saveTrade(folder.id, {
      id: trade.id,
      piece: piece ?? (trade.piece === null ? null : undefined),
      ...(same ? {} : { repointedAt: new Date().toISOString() }),
      location: { ...trade.location, version: page.version, type: page.type, slug: page.slug },
    });
    if (saved && cheapest) await PH.store.pushTradePrice(folder.id, trade.id, cheapest);
    toast(saved ? `“${trade.title}” now points at this search.` : "That search no longer exists.", { error: !saved });
    PH.panel.refresh();
  }

  /* Called from main.js's poll loop once real results are visible — if the
     search they came from happens to match a saved trade (same location, any
     folder, this game only), records a price observation into that trade's
     rolling history. Silent no-op otherwise;
     this fires on every navigation, most of which aren't a bookmarked
     search. */
  async function notePriceIfMatch() {
    const page = PH.location.shown();
    if (!page.type || !page.slug) return;
    const address = PH.location.current().slug;

    const cheapest = snapshotCheapest();
    if (!cheapest) return;

    /* The same search could be saved into more than one folder — update
       every match, not just the first, so none of them silently fall
       behind. */
    let matched = false;
    const folders = await PH.store.getFolders();
    for (const folder of folders) {
      if ((folder.version ?? "1") !== page.version) continue;
      const trades = await PH.store.getTrades(folder.id);
      for (const trade of trades) {
        if (trade.location.type !== page.type) continue;
        /* A trade pinned to one league (trade.location.league set) must stay
           there — the decoded query below has no league in it at all (two
           identical searches in different leagues decode identically), so
           without this an unrelated league's price could get merged into a
           pinned trade's history. An unpinned trade has no such guard by
           design (see resolveLeague above: it's meant to follow you across
           leagues), and exact-slug matches never needed this — a real
           opaque/GGG-issued slug is already league-specific by construction. */
        if (trade.location.league && trade.location.league !== page.league) continue;

        if (trade.location.slug === page.slug) {
          await PH.store.pushTradePrice(folder.id, trade.id, cheapest);
          matched = true;
          continue;
        }

        /* No exact match — the trade site mints a fresh slug on every
           re-search, so a stale string doesn't mean a different search.
           PH.location.searchQueriesMatch decodes both (PoE2 "search" slugs
           only; anything else just fails to decode and this stays false)
           and compares the actual filters. A real match here also brings the
           stored slug up to the page's address, where that is the same search. */
        if (await PH.location.searchQueriesMatch(trade.location.slug, page.slug)) {
          if (trade.location.slug !== address && await PH.location.searchQueriesMatch(page.slug, address)) {
            await PH.store.saveTrade(folder.id, { id: trade.id, location: { ...trade.location, slug: address } });
          }
          await PH.store.pushTradePrice(folder.id, trade.id, cheapest);
          matched = true;
        }
      }
    }
    if (matched) PH.panel.refresh();
  }

  /* { amount, currency } for the cheapest listing currently on the page, or
     null if there's nothing to compare (no results yet, an exchange search,
     or a divine price with no exchange rate loaded to convert it). Never a
     guess — see PH.prices.cheapestOnPage. */
  /* The same, when what is on the page came from this search. */
  async function cheapestFor(slug) {
    const cheapest = snapshotCheapest();
    return cheapest && await PH.location.searchQueriesMatch(PH.location.shown().slug, slug) ? cheapest : null;
  }

  function snapshotCheapest() {
    const cheapest = PH.prices.cheapestOnPage();
    return cheapest ? { ...cheapest, capturedAt: new Date().toISOString() } : null;
  }

  /* poe.ninja gives chaosValue/divineValue directly (no rate math needed).
     Picked by the item's OWN value, the same divine-once-it's-worth-1+
     threshold formatChaosOrDivine uses — not by matching priceBadge's own
     currency, which an earlier version did for at-a-glance comparability.
     That fell apart for anything priced well outside its usual range (an
     overpriced/joke listing, or a cheap listing of an otherwise-pricey
     item): take a ~22-chaos item listed at 22
     divine, where the avg badge would convert poe.ninja's real 22.0
     chaos value into "0.1 Div" to match — technically consistent math,
     but a number poe.ninja itself never shows for that item, since it
     always presents this one in chaos. Matching poe.ninja's own natural
     unit instead means this can never show a value that doesn't match
     what clicking through to poe.ninja itself would show.

     PoE2 briefly showed Exalted Orb below the divine threshold instead of
     chaos, on the premise that Exalted was PoE2's actual common bulk
     currency — reverted since it read as far less intuitive in practice
     than just matching PoE1's chaos pairing (e.g. a 274-divine price
     converting to "≈ 67671 ex"). */
  function formatNinjaValue({ chaosValue, divineValue }, _version) {
    if (divineValue >= 1) return PH.prices.formatDivine(divineValue);
    return `${Math.round(chaosValue)}c`;
  }

  /* "8/26 4:26pm" — hand-rolled instead of toLocaleString() so the format is
     exact and consistent regardless of the browser's locale settings. */
  function formatHistoryTimestamp(iso) {
    const d = new Date(iso);
    const hour12 = d.getHours() % 12 || 12;
    const minutes = String(d.getMinutes()).padStart(2, "0");
    const ampm = d.getHours() >= 12 ? "pm" : "am";
    return `${d.getMonth() + 1}/${d.getDate()} ${hour12}:${minutes}${ampm}`;
  }

  /* {direction: "down"/"up", percent}, or null (no signal — equal, or not
     comparable). Just the raw numbers — the trend arrow turns `percent`
     into its own tier boundaries (see arrowTier below). The two entries
     can be in different currencies (the cheapest listing
     isn't always the same currency twice), so this converts both to a
     chaos-equivalent using the same exchange rate prices.js already keeps
     loaded — never guessed, and if the rate isn't loaded and the currencies
     differ, we just don't show a trend rather than compare apples to
     oranges. */
  function priceTrend(latest, previous) {
    const before = PH.prices.toChaosEquivalent(previous);
    const after = PH.prices.toChaosEquivalent(latest);
    /* A rise from nothing has no percentage to show. */
    if (before == null || after == null || (before === 0 && after !== 0)) return null;
    if (before === after) return { direction: "same", percent: 0 };

    const direction = after < before ? "down" : "up";
    const percent = Math.round(Math.abs((after - before) / before) * 100);
    return { direction, percent };
  }

  /* How big a price move is: 30% and up is a big one. */
  const arrowTier = (percent) => (percent >= 30 ? "neon" : percent >= 10 ? "light" : "dull");

  /* Used for Total Cost, which is always tracked in chaos-equivalent (see
     totalCostFor) but reads better in divine once it's worth 1+ — same
     "don't guess" rule as everywhere else: no rate loaded means it just
     stays in the small-unit (chaos) fallback rather than showing a stale
     or fabricated conversion, via PH.prices.smallUnitAmount. */
  function formatChaosOrDivine(amount, version) {
    const rate = PH.prices.currentRate();
    return rate && amount >= rate.divineInChaos
      ? PH.prices.formatDivine(amount / rate.divineInChaos)
      : PH.prices.smallUnitAmount(amount, version);
  }

  /* Same chaos/divine threshold as formatChaosOrDivine, but signed — used
     for the +/- delta shown next to each price-history line. */
  function formatChaosDelta(diff, version) {
    const abs = Math.abs(diff);
    const sign = diff > 0 ? "+" : "-";
    const rate = PH.prices.currentRate();
    return rate && abs >= rate.divineInChaos
      ? `${sign}${PH.prices.formatDivine(abs / rate.divineInChaos)}`
      : `${sign}${PH.prices.smallUnitAmount(abs, version)}`;
  }

  /* Shared by tradeRow (trade.priceHistory) and folderRow
     (folder.totalCostHistory) — the "current value" badge, its trend arrow,
     and the hover popup (a small time/price/diff table, plus a sparkline),
     built from any {amount, currency, capturedAt} history array, oldest
     first. formatLatest/formatAmount control how an entry's amount is
     displayed, since trades show their own native currency and Total Cost
     converts to divine past a threshold — formatLatest is just the badge
     (Total Cost's gets a "Total Cost: " prefix the popup rows don't need),
     formatAmount is the bare price used in each popup row. version is only
     used for the diff column's own formatChaosDelta call (Total Cost's
     diff is always a chaos-equivalent number, formatted via
     smallUnitAmount regardless of which caller this is); tradeRow's own
     formatAmount/formatLatest already close over whatever they need
     independently, so this doesn't affect those. */
  /* The change since the price was last read. */
  const changeText = (trend) => (trend.direction === "same"
    ? "No change"
    : `${trend.direction === "down" ? "Down" : "Up"} ${trend.percent || "<1"}%`);

  /* poe.ninja's average for an item of this name, with its 7-day trend and a
     way to its page. Nothing when it has no match. */
  function ninjaLines(title, version) {
    const ninja = PH.prices.matchItem(title);
    if (!ninja) return [];
    const lines = [
      el("hr", { class: "ph-hover-popup-divider ph-section-break" }),
      sectionTitle("poe.ninja"),
      `Average: ${formatNinjaValue(ninja, version)}`,
    ];
    if ((ninja.sparkline?.length ?? 0) >= 2) {
      const change = ninja.sparklineChange ?? ninja.sparkline.at(-1);
      const color = change > 0 ? "var(--ph-danger)" : change < 0 ? "#6fae5c" : "var(--ph-muted)";
      lines.push(PH.ui.sparklineSvg(ninja.sparkline, color));
      lines.push(`7-day trend: ${change > 0 ? "+" : ""}${change.toFixed(1)}%`);
    }
    if (ninja.ninjaUrl) {
      lines.push(button("View on PoE Ninja", {
        class: "ph-btn ph-ninja-link",
        onClick: () => {
          PH.ui.closeHoverPopup();
          window.open(ninja.ninjaUrl, "_blank", "noopener,noreferrer");
        },
      }));
    }
    return lines;
  }

  /* A heading within a price popup. */
  const sectionTitle = (text) => el("div", { class: "ph-hover-popup-title", text });

  /* A price that was a deal when it was found burns on its pill: flickering at
     first, then still, then out, as the listing will have sold. Its popup says
     why. Returns the popup's lines. */
  const burning = new Set(); // each repaints a pill, and returns false once it is out
  let tending = null;
  function tend() {
    /* Those not on the page too: one may be about to be put there, or have left
       its popup pinned. */
    for (const paint of burning) if (!paint()) burning.delete(paint);
    if (burning.size) return;
    clearInterval(tending);
    tending = null;
  }
  function burn(badge, { amount, currency, capturedAt, deal }) {
    const head = el("div", { class: "ph-deal-head" });
    const note = el("div", { class: "ph-deal-note" });
    const flames = PH.ui.flames();
    badge.style.setProperty("--heat", deal.heat);
    const paint = () => {
      const age = Date.now() - (deal.at ?? Date.parse(capturedAt));
      const lit = age < PH.prices.DEAL_LASTS_MS;
      badge.classList.toggle("ph-hot", lit);
      badge.classList.toggle("ph-hot-fresh", age < PH.prices.DEAL_LASTS_MS / 2);
      if (!lit) flames.remove();
      else if (!flames.parentNode) badge.append(flames);
      head.textContent = PH.prices.dealText(deal, lit);
      note.textContent = lit ? "Check the rolls and the seller before buying." : "Run the search again to see if it is still there.";
      return lit;
    };
    if (paint()) {
      burning.add(paint);
      tending ??= setInterval(tend, 10 * 1000);
    }
    const next = deal.next.map(([n, unit]) => formatPrice({ amount: n, currency: unit })).join(", ");
    return [head, el("div", { class: "ph-deal-note", text: `${formatPrice({ amount, currency })}, then ${next}` }), note];
  }

  function priceTrendUI(history, { badgeClass, formatLatest, formatAmount, historyTitle, version, footer = [] }) {
    const latest = history.at(-1) ?? null;
    const previous = history.length >= 2 ? history.at(-2) : null;
    /* A total that ran out of prices reads N/A, and has not moved. */
    const trend = latest?.amount && previous ? priceTrend(latest, previous) : null;

    const badge = latest
      /* title:"" keeps this from ever inheriting a native tooltip from an
         ancestor — nothing sets one today, but this stops one from
         silently colliding with the custom hover popup below if an
         ancestor ever gains one later. */
      ? el("span", { class: badgeClass, title: "", text: formatLatest(latest) })
      : null;

    if (badge) {
      /* One flat grid (see .ph-hover-grid in panel.css) instead of one
         wrapper div per row, so every row's time/price/diff columns line
         up like a small table rather than each row sizing its own columns
         independently — each entry contributes exactly 3 children (a
         placeholder <span> for "no diff to show" so the column count per
         row never drifts). Newest first — the most recent observation is
         what you care about first. */
      const cells = history.map((entry, i) => {
        const prev = i > 0 ? history[i - 1] : null;
        const before = prev ? PH.prices.toChaosEquivalent(prev) : null;
        const after = prev ? PH.prices.toChaosEquivalent(entry) : null;
        const diff = before != null && after != null ? after - before : null;

        return [
          el("span", { class: "ph-hover-time", text: formatHistoryTimestamp(entry.capturedAt) }),
          el("span", { class: "ph-hover-price", text: formatAmount(entry) }),
          diff && Math.round(Math.abs(diff))
            ? el("span", { class: `ph-hover-diff ph-hover-diff-${diff > 0 ? "up" : "down"}`, text: formatChaosDelta(diff, version) })
            : el("span"),
        ];
      }).reverse().flat();

      const lines = [el("div", { class: "ph-hover-grid" }, cells)];

      /* A plain, single-color trend line above the table — oldest to newest
         left-to-right (chart convention), colored by the same up/down
         `trend` used for the arrow next to the badge. Skipped entirely
         rather than guessed at when there's nothing to compare (one entry)
         or the currencies aren't comparable yet (rate not loaded) — same
         "don't show it rather than show it wrong" rule as priceTrend
         itself. */
      const sparkValues = history.map(PH.prices.toChaosEquivalent);
      if (history.length >= 2 && sparkValues.every((v) => v != null)) {
        const color =
          trend?.direction === "down" ? "#6fae5c" :
          trend?.direction === "up" ? "var(--ph-danger)" :
          "var(--ph-muted)";
        lines.unshift(PH.ui.sparklineSvg(sparkValues, color));
      }

      /* The pill's shape and edge show which way the price moved; the popup
         says by how much. */
      /* The latest change heads the popup, then each section has its title. */
      lines.unshift(sectionTitle(historyTitle));
      if (trend) lines.unshift(el("div", { class: "ph-history-change", text: changeText(trend) }));
      if (latest.deal) lines.unshift(...burn(badge, latest));
      lines.push(...footer);
      PH.ui.hoverPopup(badge, lines, { click: true, pinnable: true });
    }

    /* An arrow on top of the pill means the price went up, one underneath
       that it went down; an unchanged price keeps the plain pill. */
    if (badge && trend && trend.direction !== "same") {
      badge.classList.add("ph-shift", `ph-shift-${trend.direction}`);
      const tier = arrowTier(trend.percent);
      if (tier) badge.classList.add(`ph-shift-${tier}`);
      badge.setAttribute("aria-label", `${badge.textContent}, went ${trend.direction}`);
    }
    return { badge, trend };
  }

  /* ---------------------------------------------------------- import/export */

  function folderImporter(done) {
    const preview = el("div", { class: "ph-editor-note", text: "Paste a share code." });
    let parsed = null;

    const input = el("textarea", {
      class: "ph-textarea",
      rows: "3",
      placeholder: "3:eyJpY24i…",
      oninput: (e) => {
        parsed = PH.exchange.deserializeFolder(e.target.value);
        if (!e.target.value.trim()) {
          preview.textContent = "Paste a share code.";
          preview.classList.remove("ph-error");
        } else if (parsed) {
          preview.textContent = `${parsed.folder.title} — ${parsed.trades.length} search${parsed.trades.length === 1 ? "" : "es"}`;
          preview.classList.remove("ph-error");
        } else {
          preview.textContent = "That code doesn't look valid.";
          preview.classList.add("ph-error");
        }
      },
    });

    const wrap = el("div", { class: "ph-editor" },
      input,
      preview,
      el("div", { class: "ph-form-actions" },
        button("Import", {
          class: "ph-btn ph-btn-primary",
          onClick: async () => {
            if (!parsed) { toast("Nothing valid to import.", { error: true }); return; }
            await PH.exchange.importFolder(parsed);
            toast(`Imported “${parsed.folder.title}”.`);
            done();
          },
        }),
        button("Cancel", { onClick: done })
      )
    );

    requestAnimationFrame(() => input.focus());
    return wrap;
  }

  async function copyFolderCode(folder) {
    const { folders, trades } = await PH.store.readAll();
    const subs = PH.subfolders.childrenOf(folders, folder.id)
      .map((sub) => ({ folder: sub, trades: trades[sub.id] ?? [] }));
    copyText(PH.exchange.serializeFolder(folder, trades[folder.id] ?? [], subs), "Share code copied.");
  }

  async function copyText(text, successMessage) {
    if (!text) { toast("Nothing to copy.", { error: true }); return; }
    try {
      await navigator.clipboard.writeText(text);
      toast(successMessage);
    } catch {
      /* Clipboard access can be refused; fall back to the old trick. */
      const scratch = el("textarea", { class: "ph-offscreen" });
      scratch.value = text;
      document.body.append(scratch);
      scratch.select();
      document.execCommand("copy");
      scratch.remove();
      toast(successMessage);
    }
  }

  /* ---------------------------------------------------------- backup tools */

  let toolsOpen = false;
  let closeTools = null; // the previous render's outside-click listeners

  function backupTools(foldersForThisGame) {
    const archived = foldersForThisGame.filter((f) => f.archivedAt).length;
    const filePicker = el("input", {
      type: "file",
      accept: "text/plain,.txt",
      class: "ph-offscreen",
      onchange: async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const text = await PH.exchange.readFile(file);
          const { restored, skipped } = await PH.exchange.restoreFromText(text);
          if (restored === 0) {
            toast("No folders found in that file.", { error: true });
          } else {
            toast(`Restored ${restored} folder${restored === 1 ? "" : "s"}${skipped ? `, skipped ${skipped}` : ""}.`);
          }
        } catch {
          toast("Couldn't read that file.", { error: true });
        }
        e.target.value = "";
        PH.panel.refresh();
      },
    });

    /* A bar kept at the foot of the panel; its menu slides up over the list.
       The open state is changed in place, so the slide isn't lost to a
       re-render. */
    const root = el("div", { class: toolsOpen ? "ph-backup ph-backup-open" : "ph-backup" });
    const setOpen = (open) => {
      toolsOpen = open;
      root.classList.toggle("ph-backup-open", open);
      toggle.setAttribute("aria-expanded", String(open));
    };
    const item = (label, onClick) => button(label, { onClick: () => { setOpen(false); onClick(); } });
    const toggle = el("button", {
      type: "button",
      class: "ph-backup-toggle",
      "aria-expanded": String(toolsOpen),
      onclick: () => setOpen(!toolsOpen),
    }, el("span", { text: "Folders and backups" }), el("span", { class: "ph-backup-chevron", text: "▴" }));

    root.append(
      el("div", { class: "ph-backup-menu" },
        el("div", { class: "ph-toolbar-row" },
          item("Import folder", () => setEditing(editing?.kind === "import-folder" ? null : { kind: "import-folder" })),
          item(showArchive() ? "Back to active" : `Archive${archived ? ` (${archived})` : ""}`, flipArchive)
        ),
        el("div", { class: "ph-toolbar-row" },
          item("Save file", async () => {
            PH.exchange.downloadBackup(await PH.exchange.generateBackupText());
            toast("Backup downloaded.");
          }),
          item("Restore from file", () => filePicker.click())
        ),
        el("div", { class: "ph-backup-note", text: "Reads Better Trading backups too. Restoring adds folders, it never deletes." })
      ),
      toggle,
      filePicker
    );

    /* A click anywhere else, or Escape, puts the menu away. */
    closeTools?.abort();
    closeTools = new AbortController();
    const { signal } = closeTools;
    document.addEventListener("click", (e) => {
      if (toolsOpen && !e.composedPath().includes(root)) setOpen(false);
    }, { capture: true, signal });
    document.addEventListener("keydown", (e) => {
      if (toolsOpen && e.key === "Escape") setOpen(false);
    }, { signal });

    return root;
  }

  /* The extension's own colors: its accent, and the look of folders
     that haven't been given one. */
  function accentStyle(accent, rows, second, save, toFolders) {
    const two = rows === "solid" ? null
      : el("div", { class: "ph-second" }, el("div", { class: "ph-swatch-head", text: "Fade to" }),
        swatches(second, (value) => save({ accentSecond: value }), [], "", [["Black", "#000000"]],
          classGroups(), colorName(PH.icons.titleFade(accent), "Slate")));
    const row = el("div", { class: "ph-row-styles ph-button-styles", role: "group", "aria-label": "Accent style",
      style: `--row-a: ${accent}; --row-b: ${second ?? PH.icons.titleFade(accent)}; --folder: ${accent}` },
      el("span", { text: "Fill:" }),
      ...[["Solid", "solid"], ["Gradient", "gradient"], ["Gradient, flipped", "flip"]].map(([label, value]) => el("button", {
        type: "button",
        class: `ph-row-style${value === rows ? " ph-chosen" : ""}`,
        "aria-label": label,
        "aria-pressed": String(value === rows),
        onclick: () => save({ accentRows: value }),
      }, el("span", { class: `ph-style-picture ph-style-${value}` }))),
      toFolders);
    return el("div", { class: "ph-style-block" }, row, two);
  }
  /* A button that copies one section's look onto another at a press; once
     used it is a circle arrow that takes it back. */
  function applyButton(label, undo, apply, disabled = false) {
    return el("button", { type: "button", class: `ph-style-whole${undo ? " ph-apply-undo" : ""}`,
      disabled: disabled && !undo, "aria-label": undo ? "Undo apply" : label, title: undo ? "Undo apply" : "",
      onclick: () => (undo ?? apply)() }, undo ? PH.ui.icon("reset") : label);
  }
  function themeBox() {
    const body = PH.subfolders.popout("Colors");
    const content = el("div", { class: "ph-theme" });
    let restore = null; // set by a reset, for as long as this box is open
    let restorePalette = null; // set by a palette reset, likewise
    /* Takes the given choices off every folder, Saved ones too, and gives back
       what puts them on again. */
    const clearLooks = async (plain) => {
      const all = (list) => Object.fromEntries(list.map((one) => [one.id, plain]));
      const folders = await PH.store.setFolderLooks(all(await PH.store.getFolders()));
      const groups = await PH.store.setGroupLooks(all(await PH.store.getSavedGroups()));
      return async () => {
        await PH.store.setFolderLooks(folders);
        await PH.store.setGroupLooks(groups);
      };
    };
    /* The extension's own colors only: folders and characters keep theirs. */
    const resetPalette = async (event) => {
      if (!(event?.ctrlKey || event?.metaKey) && !await PH.ui.confirmNearby("Reset the palette? Folders and characters keep their own colors.", "Reset", "Cancel")) return;
      const before = PH.icons.theme();
      restorePalette = async () => {
        restorePalette = null;
        await save(before, true);
      };
      const { title, folders } = PH.icons.follows();
      unpaint = unfont = null;
      await save({ followTitle: title, followFolders: folders, font: before.font ?? null, clear: PH.icons.clearness() }, true);
    };
    const resetAll = async (event) => {
      if (!(event?.ctrlKey || event?.metaKey) && !await PH.ui.confirmNearby("Reset every color? All custom folder colors will be reset, with the palette and nameplates.", "Reset", "Cancel")) return;
      const before = PH.icons.theme();
      const plain = { color: null, rows: null, second: null };
      const folders = await clearLooks(plain);
      const characters = await PH.builds.clearCharacters("colors");
      /* This one's undo covers the palette, so an earlier palette undo,
         taken after it, can't put the older state back over it. */
      restorePalette = null;
      unpaint = unfont = null;
      restore = async () => {
        await folders();
        await characters();
        restore = null;
        await save(before, true);
      };
      await save({ font: before.font ?? null, clear: PH.icons.clearness() }, true);
    };
    let unpaint = null; // set by the colors' "Apply to all", likewise
    const paintAll = async (title) => {
      const before = PH.icons.theme();
      const plain = { color: null, rows: null, second: null };
      const folders = await clearLooks(plain);
      const characters = await PH.builds.clearCharacters("colors");
      unpaint = async () => {
        await folders();
        await characters();
        unpaint = null;
        await save({ folder: before.folder ?? {} });
      };
      await save({ folder: title });
    };
    /* A card's "Copy from" links its section to the other, lit while it is.
       Pressed again it lets go, and the section has back what it had. */
    const link = (side) => {
      const now = PH.icons.theme();
      unpaint = null;
      if (now.link === side) {
        const { link: _side, unlinked, ...rest } = now;
        return save({ ...rest, ...unlinked }, true);
      }
      const { accent = null, accentRows = "solid", accentSecond = null, folder = {} } = now;
      const follows = PH.icons.follows();
      const toFolders = side === "folders";
      /* The leader's fade is written as drawn, so linking changes nothing on it. */
      const drawn = toFolders
        ? PH.icons.isGradient(accentRows) && !accentSecond
          ? { accentSecond: PH.icons.titleFade(accent ?? "#d4af5a") } : {}
        : PH.icons.isGradient(folder.rows) && !folder.second
          ? { folder: { ...folder, second: PH.icons.fadeDefault(folder.color ?? "#000000") } } : {};
      return save({ ...drawn, link: side,
        unlinked: toFolders ? { folder, followFolders: follows.folders }
          : { accent, accentRows, accentSecond, followTitle: follows.title },
        follow: false, followTitle: follows.title && toFolders, followFolders: follows.folders && !toFolders });
    };
    let unfont = null; // set by the font's "Apply to all", likewise
    const fontAll = async () => {
      const folders = await clearLooks({ font: null });
      const characters = await PH.builds.clearCharacters("fonts");
      unfont = async () => {
        await folders();
        await characters();
        unfont = null;
        await save({});
      };
      await save({});
    };
    const save = async (changes, whole = false, redraw = true) => {
      const next = whole ? changes : { ...PH.icons.theme(), ...changes };
      PH.icons.setTheme(next);
      await PH.browserAPI.storage.local.set({ phTheme: PH.icons.theme() });
      PH.panel.refresh();
      if (redraw) paint();
    };
    /* Shown on the panel as it is dragged; saved when let go, without
       drawing this box again. */
    const clearSlider = () => {
      const amount = el("span", { class: "ph-clear-amount", text: `${PH.icons.clearness()}%` });
      const input = el("input", { type: "range", min: "0", max: "100", step: "5", "aria-label": "Background transparency",
        oninput: () => {
          PH.icons.setTheme({ ...PH.icons.theme(), clear: Number(input.value) });
          amount.textContent = `${input.value}%`;
        },
        onchange: () => save({ clear: Number(input.value) }, false, false) }); // drawing again would drop the keys' focus
      input.value = String(PH.icons.clearness());
      return el("label", { class: "ph-clear-row" }, el("span", { text: "Transparency:" }), input, amount);
    };
    /* A new pick by hand puts the apply buttons back, ready for it, and one in
       the section that follows ends the link, which keeps what it shows. */
    const choose = (changes) => {
      if ("font" in changes) unfont = null;
      else unpaint = null;
      const { link: side } = PH.icons.theme();
      const loose = side === "folders" ? "folder" in changes
        : side === "title" && Object.keys(changes).some((key) => key.startsWith("accent"));
      return save(loose ? { ...changes, link: null, unlinked: null } : changes);
    };
    const paint = () => {
      const { accent = null, accentRows = "solid", accentSecond = null, folder = {} } = PH.icons.theme();
      const put = (changes) => choose({ folder: { ...folder, ...changes } });
      /* The title's look, as a folder would wear it: headers take a gradient too. */
      const gradient = PH.icons.isGradient(accentRows);
      const title = accent || gradient
        /* An unpicked second color is written as drawn, so a copy matches. */
        ? { color: accent ?? "#d4af5a", rows: accentRows, second: gradient ? accentSecond ?? PH.icons.titleFade(accent ?? "#d4af5a") : null }
        : null;
      const toFolders = applyButton("Apply to all", unpaint, () => paintAll(title), !title);
      /* One card for each thing colored. */
      const worn = stylePicker(folder.rows ?? null, folder.color ?? null, (rows) => put({ rows }), false,
        folder.second ?? null, (second) => put({ second }));
      const { card } = PH.subfolders;
      const { font = null } = PH.icons.theme();
      /* Each colored section follows the build on its own; the pill on top
         switches both. */
      const follows = PH.icons.follows();
      const matchPill = (text, on, changes) => el("button", { type: "button", class: `ph-style-whole ph-follow${on ? " ph-chosen" : ""}`,
        "aria-pressed": String(on), text,
        onclick: () => {
          unpaint = unfont = null;
          const next = { follow: false, followTitle: follows.title, followFolders: follows.folders, ...changes };
          /* A section that follows the build no longer follows the other one. */
          const { link: side } = PH.icons.theme();
          if ((side === "folders" && next.followFolders) || (side === "title" && next.followTitle)) {
            Object.assign(next, { link: null, unlinked: null });
          }
          return save(next);
        } });
      const linkButton = (text, side) => {
        const on = PH.icons.theme().link === side;
        return el("button", { type: "button", class: `ph-style-whole${on ? " ph-chosen" : ""}`,
          "aria-pressed": String(on), text, onclick: () => link(side) });
      };
      const both = follows.title && follows.folders;
      /* The copy button and the match pill share the card's title line. */
      const colorCard = (title, on, key, copy, ...children) => {
        const node = card(title, ...children);
        node.firstChild.append(copy, matchPill("Match build", on, { [key]: !on }));
        return node;
      };
      content.replaceChildren(
        matchPill("Match all to build", both, { followTitle: !both, followFolders: !both }),
        colorCard("Title & tabs", follows.title, "followTitle",
          linkButton("Copy from folders", "title"),
          swatches(accent, (value) => choose({ accent: value }), [], "", [], classGroups(), "Gold"),
          accentStyle(accent ?? "#d4af5a", accentRows, accentSecond, choose, toFolders)),
        colorCard("Folders & buttons", follows.folders, "followFolders",
          linkButton("Copy from title & tabs", "folders"),
          swatches(folder.color ?? null, (color) => put({ color }), [], "", [], classGroups(),
            colorName(PH.icons.theme().accent ?? PH.icons.SLATE, "Slate")),
          worn),
        card("Font", el("div", { class: "ph-row-styles", role: "group", "aria-label": "Extension font" },
          ...PH.icons.FONTS.map(([label, value]) => el("button", {
            type: "button",
            /* With none picked, the one in use is Modern. */
            class: `ph-row-style ph-faced ph-font-${value}${value === (font ?? "system") ? " ph-chosen" : ""}`,
            "aria-pressed": String(value === (font ?? "system")),
            text: label,
            /* Modern is the extension's own fonts, so it unsets. */
            onclick: () => choose({ font: value === "system" ? null : value }),
          }))),
          /* Without it, those with a font of their own keep it. */
          applyButton("Apply to all", unfont, fontAll)),
        card("Background", clearSlider()),
        el("div", { class: "ph-reset-row" },
          PH.ui.button(restorePalette ? "Undo palette reset" : "Reset palette", { class: "ph-btn ph-reset-all", onClick: restorePalette ?? resetPalette }),
          PH.ui.button(restore ? "Undo full reset" : "Reset all colors", { class: `ph-btn ph-reset-all${restore ? "" : " ph-btn-danger"}`, onClick: restore ?? resetAll })));
    };
    paint();
    body.append(content);
  }

  return { themeBox, editFolder, applyButton, stylePicker, swatches, classGroups, colorName, showOnly, showOnlyBuilt, isOpen, setExpanded, setBuildExpanded: buildState.setExpanded, buildFolders, render, notePriceIfMatch, priceTrendUI, totalBadge, cheapestBadge, folderMenu };
})();
