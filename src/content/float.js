/* =========================================================================
   float.js — a floating box that can be dragged, locked and put in a corner.
   =========================================================================
   The stylesheet gives the box its default place, and docks the other boxes
   beside the main one until they are moved. Anything else is kept in
   localStorage under the caller's key, as either { corner } or
   { h, v, dx, dy, locked }: the two window edges the box was dropped nearest
   and its distance from them, so it stays by those edges when the window
   changes size.

   A box dropped beside the main one, or the main one dropped beside it, also
   keeps { dock: { to, side } } and sits against the main box for as long as
   that is shown. Docked boxes drag, lock, align and reset as one; Undock in
   the right-click menu parts them. Pointing at a box shows its eye, which puts
   it, and what is docked with it, out of sight for a few seconds, to reach
   whatever is underneath. The eye is a button in the corner, or once the box
   is locked a cover over the whole of it.
   ========================================================================= */

window.PH = window.PH || {};

PH.float = (() => {
  const CORNERS = { tl: "Top left", tr: "Top right", bl: "Bottom left", br: "Bottom right" };
  const GAP = 4; // kept clear of the window edges
  const SLACK = 4; // movement that turns a click into a drag
  const SNAP = 28; // how near a neighbour's side a drop docks to it
  const BESIDE = 6; // left between docked boxes
  const MAIN = "ph.ratesPlace"; // the exchange rates, which others dock to
  const PEEK_SECS = 5; // how long the eye puts a box out of sight
  const boxes = new Map(); // key -> { box, place, state, save, dockedTo, eye, cover, face, wake }

  /* The box another is docked against, itself if it stands alone. */
  function anchorOf(key) {
    const to = boxes.get(key)?.dockedTo();
    return to && boxes.get(to)?.box.offsetWidth ? to : key;
  }

  /* A box and everything docked with it, the anchor first. */
  function group(key) {
    const anchor = anchorOf(key);
    return [anchor, ...[...boxes.keys()].filter((other) => other !== anchor && anchorOf(other) === anchor)]
      .map((member) => boxes.get(member));
  }

  /* A pair changes what each of its boxes shows, so both are placed again. */
  const placeAll = () => { for (const entry of boxes.values()) entry.place(); };

  /* Parts a box from the rest, each staying where it is. */
  function undockAll(key) {
    const view = document.documentElement;
    for (const member of group(key).slice(1)) {
      const rect = member.box.getBoundingClientRect();
      const h = rect.left + rect.width / 2 < view.clientWidth / 2 ? "left" : "right";
      const v = rect.top + rect.height / 2 < view.clientHeight / 2 ? "top" : "bottom";
      member.save({
        h, v,
        dx: h === "left" ? rect.left : view.clientWidth - rect.right,
        dy: v === "top" ? rect.top : view.clientHeight - rect.bottom,
        locked: member.state()?.locked,
      });
    }
  }

  /* A docked pair trades places, keeping the ground the two cover. */
  function swap(key) {
    const [anchor, mate] = group(key);
    const near = anchor.box.getBoundingClientRect();
    const other = mate.box.getBoundingClientRect();
    const wasLeft = other.left < near.left;
    mate.save({ ...mate.state(), dock: { ...mate.state().dock, side: wasLeft ? "right" : "left" } });
    /* One in a corner stays there, and makes room by itself. */
    const state = anchor.state();
    if (!state?.h) return;
    const left = wasLeft ? other.left : near.left + other.width + BESIDE;
    const view = document.documentElement;
    anchor.save({ ...state, dx: state.h === "left" ? left : view.clientWidth - left - near.width });
  }

  /* A box is drawn into its button on the way out, and fades back in place. */
  function suck(box, button, out) {
    if (!box.animate) return;
    if (!out) {
      box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, easing: "ease-in" });
      return;
    }
    if (!button?.isConnected) return;
    const from = box.getBoundingClientRect();
    const to = button.getBoundingClientRect();
    if (!from.width || !to.width) return;
    const x = to.left + to.width / 2 - (from.left + from.width / 2);
    const y = to.top + to.height / 2 - (from.top + from.height / 2);
    const small = Math.min(to.width / from.width, to.height / from.height);
    /* Seen all the way, though the box counts as gone from the start. */
    box.animate([
      { transform: "translate(0, 0) scale(1)", opacity: 1, visibility: "visible" },
      { transform: `translate(${x}px, ${y}px) scale(${small})`, opacity: 0.15, visibility: "visible" },
    ], { duration: 340, easing: "cubic-bezier(0.55, 0, 0.85, 0.4)" });
  }

  /* Out of sight but still in place, counting down on each one's button. */
  function peek(key) {
    const members = group(key).filter((member) => member.box.offsetWidth);
    hover(key, false);
    let left = PEEK_SECS;
    const show = () => {
      for (const member of members) {
        const button = member.face();
        const was = member.box.classList.contains("ph-peeking");
        member.box.classList.toggle("ph-peeking", left > 0);
        if (was !== left > 0) suck(member.box, button, left > 0);
        if (!button) continue;
        if (left > 0) button.dataset.peek = String(left);
        else delete button.dataset.peek;
      }
    };
    const wake = () => {
      clearInterval(timer);
      left = 0;
      show();
      for (const member of members) member.wake = null;
    };
    const timer = setInterval(() => {
      left -= 1;
      if (left > 0) show();
      else wake();
    }, 1000);
    for (const member of members) {
      member.wake?.();
      member.wake = wake;
    }
    show();
  }

  /* Brings a box back early; false if it wasn't out of sight. */
  function wake(key) {
    const entry = boxes.get(key);
    if (!entry?.wake) return false;
    entry.wake();
    return true;
  }

  /* Pointing at one of a docked pair counts for both. */
  function hover(key, on) {
    for (const member of group(key)) member.box.classList.toggle("ph-pointed", on);
  }

  /* A docked pair shares one corner eye, on the one furthest right. Locked,
     each box takes a cover instead. */
  function eyes() {
    for (const [key, entry] of boxes) {
      const members = group(key).filter((member) => member.box.offsetWidth);
      const owner = members.find((member) => member.state()?.dock?.side === "right") ?? members[0];
      const locked = group(key).some((member) => member.state()?.locked);
      entry.eye.hidden = locked || (members.length > 1 && entry !== owner);
      entry.cover.hidden = !locked;
    }
  }

  const lockAll = (key, locked) => {
    for (const member of group(key)) member.save({ ...member.state(), locked });
  };

  /* `onPlace(atCorner)` runs whenever the box moves or changes size;
     `atCorner` is true while it sits in the bottom right corner. `onHide`
     puts the box away, from its menu, `home` is its state until moved, and
     `face` gives the button that stands for the box. */
  function movable(box, key, onPlace = () => {}, onHide = () => { box.hidden = true; }, home = null, face = () => null) {
    const { el, icon } = PH.ui;
    const read = () => {
      try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
    };
    let state = read() ?? home;

    const pin = el("button", { type: "button", class: "ph-float-pin", "aria-label": "Lock here",
      onclick: () => lockAll(key, true) }, icon("pin"));
    PH.ui.hoverPopup(pin, ["Lock here"], { delay: 500 });
    box.append(pin);

    const label = `Hide for ${PEEK_SECS} seconds`;
    const hide = (e) => { e.currentTarget.blur(); PH.ui.closeHoverPopup(); peek(key); };
    const eye = el("button", { type: "button", class: "ph-float-eye", "aria-label": label, onclick: hide }, icon("eye"));
    PH.ui.hoverPopup(eye, [label], { delay: 500 });
    /* The box's own menu still opens over it, so it can be unlocked. */
    const cover = el("button", { type: "button", class: "ph-float-cover", "aria-label": label, onclick: hide }, icon("eye"));
    box.append(eye, cover);
    box.addEventListener("pointerenter", () => hover(key, true));
    box.addEventListener("pointerleave", () => hover(key, false));

    function save(next) {
      state = next ?? home;
      if (next) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      PH.ui.closeHoverPopup();
      place();
      placeAll();
    }

    const clamp = (value, max) => Math.max(GAP, Math.min(value, max - GAP));

    /* How far right a box may reach: the window's edge, or the panel's. */
    const reach = () => {
      const panel = document.body.classList.contains("ph-collapsed") ? null : document.getElementById("ph-panel");
      return Math.min(document.documentElement.clientWidth, panel?.getBoundingClientRect().left ?? Infinity);
    };

    /* This box moves over as far as what is docked to it needs, so that each
       keeps its side when one of them grows. Where it was put is not forgotten. */
    function makeRoom() {
      const mates = [...boxes].filter(([other, entry]) => other !== key && entry.dockedTo() === key && entry.box.offsetWidth);
      if (!mates.length || !box.offsetWidth) return;
      const rect = box.getBoundingClientRect();
      let left = rect.left;
      for (const [, mate] of mates) {
        const room = mate.box.offsetWidth + BESIDE;
        left = mate.state().dock.side === "left" ? Math.max(left, GAP + room) : Math.min(left, reach() - rect.width - room);
      }
      /* With no room for both, the other one swaps sides instead. */
      if (Math.abs(left - rect.left) < 0.5 || left < GAP || left + rect.width > reach()) return;
      Object.assign(box.style, { left: `${left}px`, right: "auto" });
    }

    /* Where a docked box goes, or null while its neighbour isn't on screen. */
    function docked() {
      const other = state?.dock && boxes.get(state.dock.to)?.box;
      if (!other?.offsetWidth || !box.offsetWidth) return null;
      const view = document.documentElement;
      const near = other.getBoundingClientRect();
      /* It swaps sides rather than leave the window or cover the panel. */
      const edge = reach();
      const onLeft = near.left - box.offsetWidth - BESIDE;
      const onRight = near.right + BESIDE;
      const wantsLeft = state.dock.side === "left";
      const fits = wantsLeft ? onLeft >= GAP : onRight + box.offsetWidth <= edge;
      const left = wantsLeft === fits ? onLeft : onRight;
      /* Level along whichever edge is nearer the window's. */
      const top = near.top + near.height / 2 > view.clientHeight / 2 ? near.bottom - box.offsetHeight : near.top;
      return { left: clamp(left, view.clientWidth - box.offsetWidth), top: clamp(top, view.clientHeight - box.offsetHeight) };
    }

    /* The neighbour a box dropped here would dock to. */
    function neighbour(at, width, height) {
      for (const [to, { box: other }] of boxes) {
        if (to === key || !other.offsetWidth) continue;
        const near = other.getBoundingClientRect();
        if (at.y > near.bottom || at.y + height < near.top) continue;
        if (at.x > near.right + SNAP || at.x + width < near.left - SNAP) continue;
        return { to, side: at.x + width / 2 < near.left + near.width / 2 ? "left" : "right" };
      }
      return null;
    }

    function place() {
      /* Said before measuring: a box may lay itself out differently when docked. */
      box.classList.toggle("ph-docked", Boolean(state?.dock && boxes.get(state.dock.to)?.box.offsetWidth));
      const beside = docked();
      /* With the box it docks to put away, this one takes over its spot by the
         window's edge rather than going back to where it once stood alone. */
      const gone = !beside && state?.dock ? boxes.get(state.dock.to) : null;
      const heir = gone && !gone.box.offsetWidth ? gone.state() ?? {} : null;
      const spot = heir ?? state;
      for (const id of Object.keys(CORNERS)) box.classList.toggle(`ph-float-${id}`, spot?.corner === id);
      Object.assign(box.style, { left: "", right: "", top: "", bottom: "" });
      /* A hidden box has no size to keep on screen; it is placed again when shown. */
      if (beside) {
        Object.assign(box.style, { left: `${beside.left}px`, top: `${beside.top}px`, right: "auto", bottom: "auto" });
      } else if (spot?.h && box.offsetWidth) {
        const view = document.documentElement;
        /* One that stood between the other and the edge is nearer still. */
        const outer = heir && state.dock.side === spot.h ? spot.dx - box.offsetWidth - BESIDE : 0;
        Object.assign(box.style, { left: "auto", right: "auto", top: "auto", bottom: "auto" });
        box.style[spot.h] = `${clamp(outer >= GAP ? outer : spot.dx, view.clientWidth - box.offsetWidth)}px`;
        box.style[spot.v] = `${clamp(spot.dy, view.clientHeight - box.offsetHeight)}px`;
      }
      if (!beside) makeRoom();
      box.classList.toggle("ph-float-locked", Boolean(state?.locked));
      pin.hidden = group(key).some((member) => member.state()?.locked);
      /* The pin floats above the box, or below it when there is no room. */
      pin.classList.toggle("ph-float-pin-below", box.getBoundingClientRect().top < 30);
      onPlace(spot?.corner === "br");
      /* Boxes docked here follow. */
      for (const [other, entry] of boxes) if (other !== key && entry.dockedTo() === key) entry.place();
      eyes();
    }

    boxes.set(key, { box, place, save, eye, cover, face, wake: null, hide: onHide, state: () => state, dockedTo: () => state?.dock?.to });

    box.addEventListener("pointerdown", (e) => {
      /* Docked boxes move as one, whichever is taken hold of: the one the
         others dock against is moved and they follow. */
      const members = group(key);
      const lead = members[0];
      const leadKey = anchorOf(key);
      if (e.button !== 0 || e.target.closest("button") || members.some((m) => m.state()?.locked)) return;
      e.preventDefault();
      const rect = lead.box.getBoundingClientRect();
      const view = document.documentElement;
      let at = null;
      const move = (event) => {
        if (!at && Math.hypot(event.clientX - e.clientX, event.clientY - e.clientY) < SLACK) return;
        at = {
          x: clamp(rect.left + event.clientX - e.clientX, view.clientWidth - rect.width),
          y: clamp(rect.top + event.clientY - e.clientY, view.clientHeight - rect.height),
        };
        Object.assign(lead.box.style, { left: `${at.x}px`, top: `${at.y}px`, right: "auto", bottom: "auto" });
        for (const entry of boxes.values()) if (entry.dockedTo() === leadKey) entry.place();
      };
      box.setPointerCapture(e.pointerId);
      box.addEventListener("pointermove", move);
      box.addEventListener("lostpointercapture", () => {
        box.removeEventListener("pointermove", move);
        if (!at) return;
        /* Only a box on its own looks for one to dock to. */
        let dock = members.length === 1 ? neighbour(at, rect.width, rect.height) : null;
        /* The main box stays put and the other one docks to it. */
        const joining = dock && key === MAIN ? { entry: boxes.get(dock.to), side: dock.side === "left" ? "right" : "left" } : null;
        if (joining) dock = null;
        const h = at.x + rect.width / 2 < view.clientWidth / 2 ? "left" : "right";
        const v = at.y + rect.height / 2 < view.clientHeight / 2 ? "top" : "bottom";
        lead.save({
          h, v,
          dx: h === "left" ? at.x : view.clientWidth - at.x - rect.width,
          dy: v === "top" ? at.y : view.clientHeight - at.y - rect.height,
          ...(dock ? { dock } : {}),
        });
        joining?.entry.save({ ...joining.entry.state(), dock: { to: MAIN, side: joining.side } });
      }, { once: true });
    });

    /* --- right-click menu ------------------------------------------------ */
    let closeMenu = () => {};
    box.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      closeMenu();
      PH.ui.closeHoverPopup();
      const listeners = new AbortController();
      const item = (label, run) => el("button", { type: "button", class: "ph-menu-item", text: label,
        onclick: () => { closeMenu(); run(); } });
      const members = group(key);
      const anchor = members[0];
      const locked = members.some((member) => member.state()?.locked);
      /* The anchor moves and what is docked to it stays docked, unlocked. */
      const align = (corner) => {
        anchor.save({ corner });
        for (const member of members.slice(1)) member.save({ ...member.state(), locked: false });
      };
      const menu = el("div", { class: "ph-menu ph-float-menu" },
        locked ? item("Unpin", () => lockAll(key, false)) : null,
        locked ? null : item("Lock here", () => lockAll(key, true)),
        members.length > 1 ? item("Swap positions", () => swap(key)) : null,
        members.length > 1 ? item("Undock", () => undockAll(key)) : null,
        el("div", { class: "ph-menu-sep" }),
        Object.entries(CORNERS).map(([corner, label]) => item(`Align ${label.toLowerCase()}`, () => align(corner))),
        el("div", { class: "ph-menu-sep" }),
        item("Reset to default", () => members.forEach((member) => member.save(null))),
        el("div", { class: "ph-menu-sep" }),
        item("Hide", () => members.forEach((member) => member.hide())));
      closeMenu = () => { menu.remove(); listeners.abort(); };

      document.body.append(menu);
      const view = document.documentElement;
      menu.style.left = `${clamp(e.clientX, view.clientWidth - menu.offsetWidth)}px`;
      menu.style.top = `${clamp(e.clientY, view.clientHeight - menu.offsetHeight)}px`;
      const { signal } = listeners;
      document.addEventListener("pointerdown", (event) => {
        if (!menu.contains(event.target)) closeMenu();
      }, { capture: true, signal });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeMenu();
      }, { signal });
    });

    window.addEventListener("resize", place);
    /* A box growing can move its neighbour, so all are placed again. */
    new ResizeObserver(placeAll).observe(box);
    /* Placed the moment it is shown, before anything measures against it where
       the stylesheet would put it. */
    new MutationObserver(placeAll).observe(box, { attributeFilter: ["hidden"] });
  }

  return { movable, wake };
})();
