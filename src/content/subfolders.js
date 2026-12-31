/* =========================================================================
   subfolders.js — folders inside a build's folder, each optionally tied to a
   worn piece. Searches are kept in them on Bookmarks and saved items on Saved.
   ========================================================================= */

window.PH = window.PH || {};

PH.subfolders = (() => {
  const { el, button, iconButton, icon, menu, toast } = PH.ui;

  const childrenOf = (folders, id) => folders.filter((f) => f.parentId === id);

  /* A sub-folder whose parent is gone stands on its own. */
  const isNested = (folders, folder) => Boolean(folder.parentId) && folders.some((f) => f.id === folder.parentId);

  /* The set is named after the slot, so the slot's own "Swap" is left off. */
  const slotName = (piece) => (piece.set ? `${piece.slot.replace(/ Swap$/, "")} (set ${"I".repeat(piece.set)})` : piece.slot);
  const slotKey = (piece) => `${piece.slot} ${piece.set ?? ""}`.trim();
  /* What makes a folder's searches choices for one slot, or null. In a build's
     folder that is the slot; a search put on another build is for that one. A
     folder without a build may hold several builds' searches. */
  function slotIn(folder, trade, within = null) {
    const piece = trade.piece ?? within?.piece;
    if (!piece?.slot) return null;
    if (!folder.solvedBuild) return trade.piece?.key ? `${trade.piece.key} ${slotKey(piece)}` : null;
    return trade.solvedBuild && !PH.builds.isSame(trade.solvedBuild, folder.solvedBuild) ? null : slotKey(piece);
  }
  const pieceRef = (gear) => ({ slot: gear.slot, set: gear.set ?? null, name: gear.name, art: gear.art ?? null });

  /* What is in that slot now, or failing that the item first linked. */
  const worn = (gear, piece) => gear?.find((g) => g.slot === piece.slot && (g.set ?? null) === (piece.set ?? null))
    ?? gear?.find((g) => g.name === piece.name) ?? null;

  const artOf = (piece) => (piece.art
    ? el("img", { class: "ph-sub-art", src: piece.art, alt: "" })
    : el("span", { class: "ph-sub-art" }));

  /* ------------------------------------------------- the box beside the panel */

  let shown = null; // { box, stop }

  /* What keeps the open box from closing just now: a function that says so,
     and shows why. */
  function hold(body, keeps) {
    if (shown?.box.contains(body)) shown.hold = keeps;
  }

  /* False when the box held on. */
  function close() {
    if (shown?.hold?.()) return false;
    const was = shown;
    shown = null;
    was?.stop.abort();
    was?.box.remove();
    was?.onClose?.();
    return true;
  }

  /* The list gives a little the way it was pushed, and springs back. */
  function stuck(list, down) {
    if (!list?.animate || list.getAnimations().length) return;
    const give = down ? -12 : 12;
    list.animate([{ transform: "none" }, { transform: `translateY(${give}px)` },
      { transform: `translateY(${-give / 4}px)` }, { transform: "none" }], { duration: 320, easing: "ease-out" });
  }

  /* Where the press that asks for a box came from: its folder or nameplate,
     noted before anything redraws. */
  let from = 8;
  /* Which button was pressed, known again after a redraw, so that pressing it
     a second time closes what it opened. */
  let pressed = null;
  const keyOf = (node) => {
    const own = node.closest?.("button");
    if (!own) return null;
    const at = own.closest("[data-id], [data-sub], [data-folders]")?.dataset;
    return `${own.getAttribute("aria-label") ?? own.textContent}|${at?.id ?? (at?.sub && `sub-${at.sub}`) ?? at?.folders ?? ""}`;
  };
  globalThis.document?.addEventListener("click", (e) => {
    if (!e.target.closest?.(".ph-flyout")) pressed = keyOf(e.target);
    const target = e.target.closest?.(".ph-folder, .ph-build-top, .ph-plate, button");
    if (target && !target.closest(".ph-flyout")) from = target.getBoundingClientRect().top;
  }, true);

  /* Level with that, like the trade search. Too long to fit below, it moves its
     top upwards, over whatever is there: it is only open for a moment. */
  const EDGE = 8;
  /* The box runs from no higher than the panel's collapse arrow to the foot of
     the window, or to a box docked there; only past that does it scroll. */
  function place(box, level) {
    const body = box.lastElementChild;
    const scrolled = body.scrollTop;
    box.style.maxHeight = "none";
    const arrow = document.querySelector("#ph-panel .ph-collapse")?.getBoundingClientRect();
    const top = arrow?.height ? Math.max(0, arrow.top) : EDGE;
    const span = box.getBoundingClientRect();
    let foot = window.innerHeight - EDGE;
    for (const docked of document.querySelectorAll(".ph-rates:not([hidden])")) {
      const at = docked.getBoundingClientRect();
      if (at.height && at.left < span.right && at.right > span.left && at.top > window.innerHeight / 2) foot = Math.min(foot, at.top - EDGE);
    }
    box.style.maxHeight = `${foot - top}px`;
    box.style.top = `${Math.max(top, Math.min(level, foot - box.offsetHeight))}px`;
    body.scrollTop = scrolled;
  }

  /* One group of choices in a popout: its name and the choices. */
  const card = (title, ...children) => el("section", { class: "ph-color-card" },
    el("div", { class: "ph-color-card-head" }, el("span", { text: title })), ...children);

  function popout(heading, onClose) {
    /* Asked for again by the same button: it closes, and what is built for it
       goes nowhere. */
    const again = pressed !== null && shown?.key === pressed;
    if (!close() || again) return el("div", { class: "ph-sub-pop-body" });
    const body = el("div", { class: "ph-sub-pop-body" });
    const box = el("div", { class: "ph-flyout ph-builds-pop", role: "dialog", "aria-label": heading },
      el("div", { class: "ph-flyout-head" },
        el("span", { class: "ph-slot-title", text: heading }),
        iconButton("✕", { title: "Close", class: "ph-flyout-close", onClick: close })),
      body);
    const stop = new AbortController();
    const key = pressed;
    shown = { box, stop, onClose, key };
    const { signal } = stop;
    document.addEventListener("pointerdown", (e) => {
      if (!e.composedPath().includes(box) && !e.target.closest?.(".ph-ask") && (key === null || keyOf(e.target) !== key)) close();
    }, { capture: true, signal });
    /* Scrolling the panel's list moves what the box belongs to. */
    document.addEventListener("wheel", (e) => {
      const panel = e.target.closest?.("#ph-panel");
      if (!panel || close()) return;
      e.preventDefault();
      e.stopPropagation();
      stuck(panel.querySelector(".ph-body"), e.deltaY > 0);
    }, { capture: true, passive: false, signal });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); }, { signal });
    document.body.append(box);
    const level = from;
    const sizes = new ResizeObserver(() => place(box, level));
    sizes.observe(box);
    sizes.observe(body);
    signal.addEventListener("abort", () => sizes.disconnect());
    return body;
  }

  /* Outlines in the panel what an edit box is about. The rule is part of the box,
     so it outlasts a redraw of the panel and goes when the box does. */
  function outline(body, selector) {
    body.append(el("style", { text: `#ph-panel ${selector} { outline: 2px solid #ffe9a8 !important; outline-offset: -2px; }` }));
  }
  const headOf = (id) => `[data-id="${CSS.escape(id)}"] > :is(.ph-folder-head, .ph-saved-group-head)`;

  /* The name at the head of an edit box. A check and a cross appear while what
     is typed differs; until one of them is pressed the box stays open.
     `onName` saves it and may give back the name to show instead. */
  function nameRow(body, { value, placeholder, onName, onInput, emptied = false }) {
    let saved = value;
    const input = el("input", { type: "text", class: "ph-input", placeholder, "aria-label": placeholder, value });
    const accept = iconButton(PH.ui.icon("check"), { title: "Save name", class: "ph-name-accept", onClick: () => name() });
    const cancel = iconButton("✕", { title: "Undo", class: "ph-name-cancel", onClick: () => {
      input.value = saved;
      typed();
      input.blur();
    } });
    const typed = () => {
      accept.hidden = cancel.hidden = input.value.trim() === saved;
      onInput?.();
    };
    const name = async () => {
      const next = input.value.trim();
      if (!next && !emptied) return input.focus();
      const shownAs = next === saved ? next : await onName(next);
      saved = input.value = shownAs ?? next;
      typed();
      input.blur();
    };
    accept.hidden = cancel.hidden = true;
    const line = el("div", { class: "ph-name-row" }, input, accept, cancel);
    hold(body, () => {
      if (input.value.trim() === saved) return false;
      if (line.animate && !line.getAnimations().length) {
        line.animate([0, -8, 7, -5, 3, 0].map((x) => ({ transform: `translateX(${x}px)` })), { duration: 360 });
      }
      input.focus();
      return true;
    });
    input.addEventListener("input", typed);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") name();
      /* Escape undoes the typing first, and only then closes the box. */
      if (e.key === "Escape" && !cancel.hidden) {
        e.stopPropagation();
        cancel.click();
      }
    });
    return { row: line, input, typed };
  }

  const row = (lead, name, note, onclick, chosen = false) =>
    el("button", { type: "button", class: `ph-other-open ph-pick-folder${chosen ? " ph-sub-chosen" : ""}`, onclick },
      lead,
      el("span", { class: "ph-other-name", text: name }),
      note ? el("span", { class: "ph-other-level", text: note }) : null);

  /* The build's worn pieces, listed into `list` once they have been read. */
  async function pieces(list, build, chosen, onPick) {
    const gear = (await PH.find.gear(build))?.filter((g) => !g.gem);
    if (!gear?.length) {
      list.replaceChildren(
        el("div", { class: "ph-build-hint", text: "Your gear hasn't been read yet." }),
        button("Read my gear", { onClick: async (e) => {
          e.target.disabled = true;
          e.target.textContent = "Reading…";
          const read = await PH.find.read(build);
          if (read.error) PH.solved.fail(read.error);
          pieces(list, build, chosen, onPick);
        } }));
      return;
    }
    list.replaceChildren(el("div", { class: "ph-others-list" }, ...gear.map((g) => {
      const piece = pieceRef(g);
      const is = chosen && chosen.slot === piece.slot && chosen.set === piece.set;
      return row(artOf(piece), g.name, slotName(piece), () => onPick(piece), is);
    })));
  }

  /* A new sub-folder of `parent`; `then` is given it once it is saved. */
  function create(parent, then) {
    const body = popout("New sub-folder");
    let piece = null;
    const input = el("input", { type: "text", class: "ph-input", placeholder: "Sub-folder name" });
    const list = el("div");
    const pick = (next) => {
      piece = piece?.slot === next.slot && piece?.set === next.set ? null : next;
      pieces(list, parent.solvedBuild, piece, pick);
    };
    const save = async () => {
      const title = input.value.trim() || (piece ? piece.slot : "");
      if (!title) return input.focus();
      close();
      const folder = await PH.store.saveFolder({ title, version: "2", parentId: parent.id, piece });
      await PH.bookmarks.showOnly(parent.id);
      PH.bookmarks.setExpanded(folder.id, true);
      PH.bookmarks.setExpanded(`saved:${folder.id}`, true);
      await then?.(folder);
      await PH.panel.refresh();
      PH.scrollDock.show(folder.id);
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
    body.append(card("Name", input, button("Create", { class: "ph-btn ph-btn-primary", onClick: save })),
      card("Worn piece (optional)", list));
    pieces(list, parent.solvedBuild, piece, pick);
    input.focus();
    const field = el("div", { class: "ph-name-field" });
    input.replaceWith(field);
    field.append(input);
    PH.ui.askName(field);
    input.focus();
  }

  function link(folder, parent) {
    const body = popout("Link a worn piece");
    const save = async (piece) => {
      close();
      await PH.store.saveFolder({ id: folder.id, piece });
      PH.panel.refresh();
    };
    const list = el("div");
    body.append(card("Worn piece", folder.piece ? artOf(folder.piece) : "",
      el("div", { class: "ph-build-hint", text: folder.title }),
      folder.piece ? button(`Unlink from ${folder.piece.name}`, { onClick: () => save(null) }) : "",
      list));
    pieces(list, parent.solvedBuild, folder.piece, save);
  }

  /* Several searches for one slot of a build are choices for it, and share a
     sub-folder. It is named after their item, or the slot where they differ or
     the name is taken, as by a second jewel of that name. */
  const gatherFor = (parent, piece, only = null) => PH.store.gatherSlot(parent.id, {
    only,
    same: (other, trade) => slotKey(other) === slotKey(piece) && (!trade || slotIn(parent, trade) === slotKey(piece)),
    title: (trades, siblings) => {
      const names = new Set(trades.map((trade) => trade.piece.name));
      const [name] = names;
      return names.size === 1 && !siblings.some((f) => f.title === name) ? name : slotName(piece);
    },
  });
  /* The sub-folder a search just put in `folder` belongs in, once moved there. */
  const gather = async (folder, trade) => (trade.piece?.slot && folder.solvedBuild && !folder.parentId && folder.version === "2"
    ? gatherFor(folder, trade.piece, trade.id) : null);
  /* All of a build's folder's, as when it is first linked. True if any moved. */
  async function gatherAll(folder) {
    const own = await PH.store.getTrades(folder.id);
    const slots = new Map(own.filter((t) => t.piece?.slot).map((t) => [slotKey(t.piece), t.piece]));
    let moved = false;
    for (const piece of slots.values()) moved = Boolean(await gatherFor(folder, piece)) || moved;
    return moved;
  }

  /* Searches registered before they were kept together, once. */
  setTimeout(async () => {
    const DONE = "slotsGathered";
    if ((await PH.browserAPI.storage.local.get(DONE))[DONE]) return;
    await PH.browserAPI.storage.local.set({ [DONE]: true });
    let moved = false;
    for (const folder of await PH.store.getFolders()) {
      if (folder.solvedBuild && !folder.parentId && folder.version === "2") moved = await gatherAll(folder) || moved;
    }
    if (moved) PH.panel.refresh();
  }, 3000);

  /* The worn item a bookmarked search is for. */
  function linkSearch(folder, trade, build) {
    const body = popout("Link to a worn item");
    const save = async (piece) => {
      close();
      const saved = await PH.store.saveTrade(folder.id, { id: trade.id, piece: piece && { key: PH.builds.key(build), ...piece } });
      if (!saved) toast("That search no longer exists.", { error: true });
      else if (piece) {
        const slot = await gather(folder, { id: trade.id, piece });
        if (slot) toast(`Moved to ${slot.title}, with the other searches for that slot.`);
      }
      PH.panel.refresh();
    };
    const list = el("div");
    body.append(card("Worn item", trade.piece ? artOf(trade.piece) : "",
      el("div", { class: "ph-build-hint", text: trade.title }),
      trade.piece ? button(`Unlink from ${trade.piece.name}`, { onClick: () => save(null) }) : "",
      list));
    if (build) pieces(list, build, trade.piece, save);
    else list.append(el("div", { class: "ph-build-hint", text: "Link the folder to a build to pick another item." }));
  }

  /* Files a saved item in a sub-folder, putting it on that build if it isn't. */
  async function file(listingId, folder, parent) {
    const listing = (await PH.store.getSavedListings()).find((l) => l.id === listingId);
    if (!listing) return;
    const build = parent.solvedBuild;
    if (listing.groupId) await PH.store.setListingGroup(listingId, null);
    if (!PH.builds.isSame(listing.solvedBuild, build)) {
      await PH.builds.assign({ kind: "listing", id: listingId }, build);
    }
    await PH.store.updateSavedListingSnapshot(listingId, { folderId: folder.id });
    PH.panel.refresh();
  }

  async function unfile(listingId) {
    await PH.store.updateSavedListingSnapshot(listingId, { folderId: null });
    PH.panel.refresh();
  }

  /* The Bookmarks folders a saved item's search can be filed in. */
  async function bookmark(listing) {
    const body = popout("Add to bookmarks");
    const version = listing.location.version ?? "1";
    const all = (await PH.store.getFolders()).filter((f) => (f.version ?? "1") === version);
    /* Each folder, then its sub-folders under it. An archived one takes its own with it. */
    const listed = all.filter((f) => !isNested(all, f) && !f.archivedAt)
      .flatMap((f) => [f, ...childrenOf(all, f.id).filter((sub) => !sub.archivedAt)]);
    const rows = listed.map((folder) => {
      const line = row(/* A sub-folder is marked by its worn piece, as it is elsewhere. */
        folder.piece ? artOf(folder.piece) : el("span", { class: "ph-sub-art" }, folder.icon ? PH.icons.render(folder.icon, { quiet: true }) : ""), folder.title,
        all.find((f) => f.id === folder.parentId)?.title ?? "",
        async () => {
          close();
          const saved = await PH.store.saveTrade(folder.id, { title: listing.title || "Untitled item", location: listing.location });
          toast(saved ? `Bookmarked to ${folder.title}.` : "That folder no longer exists.", { error: !saved });
          PH.panel.refresh();
        });
      if (folder.parentId) line.classList.add("ph-pick-nested");
      return line;
    });
    body.append(card("Folders", el("div", { class: "ph-build-hint", text: listing.title || "Untitled item" }),
      rows.length
        ? el("div", { class: "ph-others-list" }, ...rows)
        : el("div", { class: "ph-build-hint", text: "No folders yet. Create one on the Bookmarks tab." })));
  }

  /* The piece and the menu shown in a sub-folder's title, on either tab. */
  function controls(folder, parent) {
    const piece = folder.piece;
    /* A piece's picture is the folder's icon, and opens what any folder's icon
       does; the chain, shown with no piece, links one. */
    const editor = () => PH.bookmarks.editFolder(folder, parent);
    const linker = iconButton(piece?.art ? artOf(piece) : icon("link"), {
      title: piece ? `${slotName(piece)}: ${piece.name}` : "Link a worn piece",
      class: `ph-folder-link${piece ? " ph-folder-linked ph-folder-piece" : ""}`,
      onClick: () => (piece ? editor() : link(folder, parent)),
    });
    /* A picture of its own, once chosen, leads as a folder's does. */
    const badge = folder.icon ? el("button", { type: "button", class: "ph-folder-icon", "aria-label": "Edit folder",
      onclick: editor }, PH.icons.render(folder.icon, { quiet: true })) : null;
    return [linker, menu([
      { label: "Edit folder", onClick: editor },
      { label: piece ? "Change or unlink piece" : "Link a worn piece", onClick: () => link(folder, parent) },
      "-",
      { label: "Delete sub-folder", danger: true, onClick: async () => {
        await PH.store.deleteFolder(folder.id);
        PH.panel.refresh();
      } },
    ]), badge];
  }

  const addButton = (parent, label = "") => iconButton(icon("newfolder"), {
    title: "New sub-folder",
    class: label ? "ph-sub-add ph-sub-add-wide" : "ph-sub-add",
    onClick: () => create(parent),
  });

  /* A control in the open box's title bar, before its close button. */
  const headButton = (body, button) => body.previousElementSibling?.lastElementChild?.before(button);

  /* The colors' reset arrow. `reset` gives back what undoes it, and the arrow,
     turned round, runs that. */
  function resetButton(body, reset) {
    let undo = null;
    const node = iconButton(PH.ui.icon("reset"), { title: "Reset colors", class: "ph-flyout-reset", onClick: async () => {
      if (undo) {
        const back = undo;
        undo = null;
        paint();
        return back();
      }
      undo = await reset();
      paint();
    } });
    const paint = () => {
      const hint = undo ? "Undo reset" : "Reset colors";
      PH.ui.tip(node, hint);
      node.setAttribute("aria-label", hint);
      node.classList.toggle("ph-reset-used", Boolean(undo));
    };
    headButton(body, node);
  }

  return { card, headButton, resetButton, nameRow, link, linkSearch, slotName, slotKey, slotIn, gather, gatherAll, popout, outline, headOf, close, childrenOf, isNested, worn, controls, addButton, file, unfile, bookmark };
})();
