/* The last things deleted, restorable from a box beside the panel. */
(function () {
  const PH = (globalThis.PH ??= {});

  let box = null;
  let button = null;
  let badge = null;
  let ticking = null;
  let flying = 0; // items on their way into the bin
  const RECENT_MS = 5 * 60 * 1000;

  const plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;

  function describe(entry) {
    if (entry.kind === "folder") return `Folder · ${entry.items.length} ${entry.items.length === 1 ? "search" : "searches"}`;
    if (entry.kind === "group") return `Saved folder · ${plural(entry.items.length, "item")}`;
    if (entry.kind === "trade") return `Search in ${entry.folder.title}`;
    return "Saved item";
  }

  async function fill() {
    const { el, button: action, empty, timeAgo, toast } = PH.ui;
    const entries = await PH.store.getTrash();
    if (!box) return;
    const rows = entries.map((entry) => el("div", { class: "ph-trash-row" },
      el("div", { class: "ph-trash-what" },
        el("div", { class: "ph-trash-title", text: entry.title }),
        el("div", { class: "ph-trash-note", text: `${describe(entry)} · ${timeAgo(entry.deletedAt)}` })),
      action("Restore", {
        onClick: async () => {
          const title = await PH.store.restoreTrash(entry.id);
          if (title !== null) toast(`Restored “${title}”.`);
          PH.panel.refresh();
          fill();
        },
      })));
    box.querySelector(".ph-trash-list").replaceChildren(...(rows.length ? rows : [empty("Nothing deleted yet.")]));
  }

  const onKey = (e) => { if (e.key === "Escape") close(); };

  /* A press anywhere else puts the box away; its own button toggles it. */
  const onOutside = (e) => { if (!box.contains(e.target) && !button.contains(e.target)) close(); };

  function close() {
    box?.remove();
    box = null;
    button?.setAttribute("aria-pressed", "false");
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("pointerdown", onOutside, true);
  }

  function open() {
    const { el, iconButton } = PH.ui;
    box = el("div", { class: "ph-flyout ph-trash", role: "dialog", "aria-label": "Recycle bin" },
      el("div", { class: "ph-flyout-head" },
        el("span", { class: "ph-slot-title", text: "Recycle bin" }),
        iconButton("✕", { title: "Close", class: "ph-flyout-close", onClick: close })),
      el("div", { class: "ph-trash-list" }));
    document.body.append(box);
    button.setAttribute("aria-pressed", "true");
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onOutside, true);
    fill();
  }

  function flash() {
    if (!button) return;
    button.classList.remove("ph-trash-flash");
    void button.offsetWidth; // so a second deletion starts it over
    button.classList.add("ph-trash-flash");
  }

  /* The count was read off and put away up to this moment. */
  const SEEN_KEY = "trashSeen";

  /* How many went in during the last five minutes, since the count was cleared. */
  async function tally() {
    /* A page left from before the extension reloaded can't reach storage. */
    if (!PH.browserAPI.runtime?.id) return clearInterval(ticking);
    const entries = await PH.store.getTrash();
    const seen = (await PH.browserAPI.storage.local.get(SEEN_KEY))[SEEN_KEY] ?? 0;
    if (!badge) return;
    const count = entries.filter((e) => Date.now() - Date.parse(e.deletedAt) < RECENT_MS
      && Date.parse(e.deletedAt) > seen).length;
    badge.textContent = count > 99 ? "99+" : String(count);
    badge.hidden = !count;
    button.setAttribute("aria-label", count ? `Recycle bin, ${count} recently deleted` : "Recycle bin");
  }

  const idOf = (entry) => (entry.kind === "folder" ? entry.folder : entry.kind === "group" ? entry.group : entry.item).id;
  const INHERITED = ["--folder", "--folder-ink", "--row-a", "--row-b", "--dir"];

  /* A copy of what was deleted is tossed into the bin: up first, then over
     and in, shrinking and fading as it goes. */
  function toss(panel, node, delay) {
    const from = node.getBoundingClientRect();
    const look = getComputedStyle(node);
    const height = Math.min(from.height, 220);
    const ghost = node.cloneNode(true);
    /* The copy must not be taken for the thing itself. */
    for (const part of [ghost, ...ghost.querySelectorAll("*")]) {
      for (const { name } of [...part.attributes]) if (name === "id" || name.startsWith("data-")) part.removeAttribute(name);
    }
    for (const name of INHERITED) {
      const value = look.getPropertyValue(name);
      if (value) ghost.style.setProperty(name, value);
    }
    ghost.classList.add("ph-tossed");
    Object.assign(ghost.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${height}px` });
    panel.append(ghost);
    /* The panel may be what "fixed" is measured from. */
    const at = ghost.getBoundingClientRect();
    ghost.style.left = `${from.left * 2 - at.left}px`;
    ghost.style.top = `${from.top * 2 - at.top}px`;
    node.style.visibility = "hidden";

    const bin = button.getBoundingClientRect();
    const x = bin.left + bin.width / 2 - (from.left + from.width / 2);
    const y = bin.top + bin.height / 2 - (from.top + height / 2);
    const small = Math.min(1, 14 / Math.max(from.width, height, 1));
    flying += 1;
    ghost.animate([
      { transform: "translate(0, 0) scale(1) rotate(0deg)", opacity: 1 },
      { transform: `translate(${x * 0.3}px, ${y * 0.8 - 24}px) scale(0.4) rotate(-10deg)`, opacity: 0.9, offset: 0.55 },
      { transform: `translate(${x}px, ${y}px) scale(${small}) rotate(25deg)`, opacity: 0.2 },
    ], { duration: 600, delay, easing: "cubic-bezier(0.4, 0, 0.7, 1)", fill: "both" }).finished.finally(() => {
      ghost.remove();
      flying -= 1;
      if (!flying) { flash(); tally(); }
    });
  }

  /* Called as entries go in, while their rows are still up. */
  function swallow(entries) {
    const panel = document.getElementById("ph-panel");
    if (!panel || !button?.isConnected || !panel.animate) return;
    const view = panel.getBoundingClientRect();
    const found = entries.map((entry) => {
      const id = CSS.escape(idOf(entry));
      return [...panel.querySelectorAll(`[data-id="${id}"], [data-sub="${id}"], [data-listing-id="${id}"]`)]
        .find((node) => {
          const rect = node.getBoundingClientRect();
          return rect.height && rect.bottom > view.top && rect.top < view.bottom && !node.closest("[data-closing]");
        });
    }).filter(Boolean);
    /* A few are enough to say where a large clear-out went. */
    found.slice(0, 8).forEach((node, i) => toss(panel, node, i * 60));
    for (const node of found.slice(8)) node.style.visibility = "hidden";
  }

  /* The title bar's button; the box follows what is deleted while it is up. */
  function toggle() {
    const { el, icon, hoverPopup } = PH.ui;
    button = el("button", {
      class: "ph-mods-btn ph-rates-btn ph-trash-btn",
      type: "button",
      "aria-label": "Recycle bin",
      "aria-pressed": "false",
      onclick: () => (box ? close() : open()),
      /* A right press clears the count; what is in the bin stays. */
      oncontextmenu: async (e) => {
        e.preventDefault();
        e.stopPropagation();
        await PH.browserAPI.storage.local.set({ [SEEN_KEY]: Date.now() });
        tally();
      },
    }, icon("recycle"), badge = el("span", { class: "ph-trash-badge", hidden: true }));
    clearInterval(ticking);
    ticking = setInterval(tally, 15 * 1000); // so the count lets old ones go
    tally();
    hoverPopup(button, ["Recycle bin"], { delay: 500 });
    PH.store.onChange((changes) => {
      if (!changes.trash) return;
      if (box) fill();
      if (!flying) tally();
      /* Flash when something arrives, not when something is restored. One seen
         flying in flashes as it lands instead. */
      const newest = changes.trash.newValue?.[0]?.id;
      if (newest && !changes.trash.oldValue?.some((entry) => entry.id === newest) && !flying) flash();
    });
    button.addEventListener("animationend", (e) => { if (e.target === button) button.classList.remove("ph-trash-flash"); });
    return button;
  }

  /* Ctrl+Z (Cmd+Z) puts back the last thing deleted in the past five minutes, all
     of it where several went at once; again goes further back. */
  let undoing = false;
  async function undo() {
    if (undoing) return;
    undoing = true;
    try {
      const entries = await PH.store.getTrash();
      const last = entries[0]?.deletedAt;
      if (!last || Date.now() - Date.parse(last) >= RECENT_MS) return;
      const batch = entries.filter((entry) => entry.deletedAt === last);
      let title = null;
      for (const entry of batch) title = (await PH.store.restoreTrash(entry.id)) ?? title;
      if (title === null) return;
      PH.ui.toast(batch.length > 1 ? `Restored ${batch.length} items.` : `Restored “${title}”.`);
      PH.panel.refresh();
      if (box) fill();
      tally();
    } finally {
      undoing = false;
    }
  }

  /* The keys are the panel's only while it was the last thing worked in; on
     the page they stay the page's. */
  const OURS = "#ph-panel, .ph-flyout, .ph-ask, [class*='ph-menu'], [class*='ph-compare']";
  let focused = false;
  globalThis.document?.addEventListener("pointerdown", (e) => { focused = Boolean(e.target.closest?.(OURS)); }, true);

  globalThis.document?.addEventListener("keydown", (e) => {
    if (!focused || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.repeat || e.key.toLowerCase() !== "z") return;
    /* In a field, it undoes the typing. */
    if (e.target.closest?.("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return;
    if (button?.isConnected) undo();
  });

  PH.trash = { toggle, swallow };
})();
