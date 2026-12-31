/* =========================================================================
   ui.js — small helpers the tabs all use.
   =========================================================================
   Nothing clever here. It exists so bookmarks.js and saved.js don't each
   grow their own copy of "make a button" and "ask a question".
   ========================================================================= */

window.PH = window.PH || {};

PH.ui = (() => {
  /* el("div", {class: "x", onclick: fn}, "text", childEl) */
  /* `title` is deliberately never set as the native HTML attribute — the
     browser's own tooltip takes a noticeably long delay to appear and can
     render underneath this project's own hover popups (slow to
     show, and out of place next to everything else here being styled). Every `title` passed through el() instead wires the same
     hoverPopup() the rest of the UI already uses for richer hovers (the
     rate-limit pill, a mod's roll-quality bar, ...) — one mechanism for
     every hover, so nothing ever competes with a native tooltip for the
     same trigger. aria-label is still set from `title` (unless a call site
     already gave its own, more specific one) so screen readers keep the
     same information a native title attribute would have carried — as one
     space-joined sentence there, even though the popup itself renders it
     as separate centered lines (see below). A `title` with an embedded
     "\n" becomes one popup line per segment instead of a single run-on
     line — a secondary note (e.g. a rate-limit warning) reads as its own
     statement underneath the main description, not one line stitched
     together with an em dash. Each segment carries the ph-tooltip-line
     class specifically so panel.css can space consecutive segments apart
     (a real ask — cramped otherwise) without also widening the gap between
     hoverPopup's other, deliberately tight-packed multi-line callers (the
     rate-limit pill's own rows, a price-history popup's own lines). */
  /* A node's tooltip: this popup, never the `title` attribute, whose browser box
     would be drawn over it. Calling it again changes what the popup says. */
  function tip(node, text) {
    const popped = "tip" in node.dataset;
    node.dataset.tip = text;
    if (popped) return;
    hoverPopup(node, () => node.dataset.tip.split("\n").map((line) => ({ text: line, class: "ph-tooltip-line" })),
      { when: () => node.dataset.quiet === undefined && Boolean(node.dataset.tip) });
  }

  function el(tag, attrs = {}, ...children) {
    const node = document.createElement(tag);
    let tooltip;
    let fullName;
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else if (key === "title") tooltip = value;
      else if (key === "overflowTitle") fullName = value;
      else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
      else if (key === "dataset") Object.assign(node.dataset, value);
      else node.setAttribute(key, value === true ? "" : value);
    }
    for (const child of children.flat()) {
      if (child == null || child === false) continue;
      node.append(typeof child === "string" ? document.createTextNode(child) : child);
    }
    if (tooltip) {
      if (!node.hasAttribute("aria-label")) node.setAttribute("aria-label", tooltip.replace(/\n/g, " "));
      tip(node, tooltip);
    }
    /* The whole of a name that is cut off with "…", after a short rest on it.
       A name shown in full gets no popup. */
    if (fullName) {
      hoverPopup(node, [fullName], { delay: 500, when: () => node.scrollWidth > node.clientWidth });
    }
    return node;
  }

  const button = (label, opts = {}) =>
    el("button", { type: "button", class: opts.class ?? "ph-btn", title: opts.title, onclick: opts.onClick }, label);

  const iconButton = (glyph, opts = {}) =>
    el("button", {
      type: "button",
      class: `ph-icon-btn ${opts.class ?? ""}`.trim(),
      title: opts.title,
      "aria-label": opts.title ?? glyph,
      onclick: opts.onClick,
    }, glyph);

  /* A dropdown menu hung off a "…" button by default. One open at a time.
     `trigger`, if given, replaces that default "···" icon button — e.g.
     a labeled "🔖 Bookmark" button — while everything else (open/close,
     outside-click, item rendering) stays identical either way. Every
     existing call site omits it and keeps the original "···" trigger. */
  /* Scrolls the panel just far enough that what was asked for can be seen:
     all of it, clear of the titles docked over the list, or from its top where
     the list is too short for it. */
  function reveal(node, { form = false, again = true } = {}) {
    const body = node.closest(".ph-body");
    if (!body || !node.isConnected) return;
    /* A form inside a folder that scrolls is brought up there first. */
    const inside = form && node.closest(".ph-capped");
    if (inside) {
      const [own, frame] = [node.getBoundingClientRect(), inside.getBoundingClientRect()];
      const [low, high] = [own.bottom + 4 - frame.bottom, own.top - 4 - frame.top];
      inside.scrollTop += Math.min(Math.max(0, low), high);
    }
    const box = node.getBoundingClientRect();
    const view = body.getBoundingClientRect();
    const height = (one) => one?.offsetHeight ?? 0;
    const outside = (which) => body.parentElement?.querySelector(`:scope > .ph-dock-${which}`);
    /* The bar at the foot, a drawer's lip and the docked titles cover what is behind them. */
    const piled = node.closest(".ph-build-active")
      ? Math.min(5, body.querySelectorAll(":is(.ph-build-marks, .ph-other-marks) > .ph-folder, .ph-build-section.ph-folder").length) * 7 + 6 : 0;
    const under = height(body.querySelector(".ph-backup:not(.ph-others-up)"))
      + height(body.querySelector(":scope > .ph-tray-handle")) + Math.max(height(outside("bottom")), piled);
    const hidden = box.bottom + 4 - (view.bottom - under);
    const above = box.top - view.top - 4 - height(outside("top"));
    const by = hidden > 0 ? Math.min(hidden, above) : Math.min(0, above);
    if (by) body.scrollBy({ top: by, behavior: "smooth" });
    /* Once more when the scroll and any pictures have settled. */
    if (!again) return;
    let moved = false;
    body.addEventListener("wheel", () => { moved = true; }, { once: true, passive: true });
    setTimeout(() => { if (!moved) reveal(node, { form, again: false }); }, 450);
  }

  /* Right-click on anything that carries a "…" menu opens it at the mouse.
     Shift keeps the browser's own menu. */
  const MENU_HOSTS = ".ph-trade, .ph-saved-row, .ph-saved-group-head, .ph-folder-head, .ph-folder, .ph-hung, .ph-build-top, .ph-build-active, .ph-build-section";
  function menuUnder(target) {
    const hostOf = (node) => node.parentElement?.closest(MENU_HOSTS);
    for (let node = target; node && node.id !== "ph-panel"; node = node.parentElement) {
      if (!node.matches(MENU_HOSTS)) continue;
      let found;
      /* A folder's menu sits in its title; the folder hung under the build
         bar has its menu on the bar. */
      if (node.matches(".ph-folder")) found = node.querySelector(":scope > .ph-folder-head .ph-menu-wrap");
      else if (node.matches(".ph-hung")) found = document.querySelector("#ph-panel .ph-build-top .ph-menu-wrap");
      else found = [...node.querySelectorAll(".ph-menu-wrap")].find((wrap) => hostOf(wrap) === node);
      if (found?.phOpenAt) return found.closest("[inert]") ? null : found;
    }
    return null;
  }
  globalThis.document?.addEventListener("contextmenu", (e) => {
    if (e.defaultPrevented || e.shiftKey || !e.target.closest?.("#ph-panel") || e.target.closest("input, textarea, .ph-menu")) return;
    const wrap = menuUnder(e.target);
    if (!wrap) return;
    e.preventDefault();
    closeHoverPopup();
    wrap.phOpenAt(e.clientX, e.clientY);
  });

  function menu(items, { trigger: customTrigger } = {}) {
    const wrap = el("div", { class: "ph-menu-wrap" });
    const trigger = customTrigger ?? iconButton(icon("more"), { title: "More", class: "ph-menu-trigger" });
    const list = el("div", { class: "ph-menu", popover: "manual" });

    for (const item of items) {
      if (!item) continue;
      if (item === "-") { list.append(el("div", { class: "ph-menu-sep" })); continue; }
      if (item.mark) wrap.dataset.mark = item.mark;
      list.append(el("button", {
        type: "button",
        class: `ph-menu-item ${item.danger ? "ph-danger" : ""}`.trim(),
        disabled: Boolean(item.disabled),
        onclick: (e) => { e.stopPropagation(); close(); item.onClick(e); },
      }, item.label));
    }

    function close() {
      wrap.classList.remove("ph-menu-open");
      try { list.hidePopover?.(); } catch { /* not showing */ }
      document.removeEventListener("keydown", onKey, true);
      dodge(null);
      document.removeEventListener("click", onOutside, true);
      document.removeEventListener("wheel", close, true);
    }
    function onOutside(e) {
      if (!wrap.contains(e.target)) close();
    }

    /* Escape shuts this menu only; what it was opened in stays. A menu shut
       by a redraw or by another one opening lets the key through. */
    function onKey(e) {
      if (e.key !== "Escape") return;
      const showing = wrap.isConnected && wrap.classList.contains("ph-menu-open");
      close();
      if (showing) { e.preventDefault(); e.stopPropagation(); }
    }

    wrap.phClose = close;

    function open() {
      for (const other of document.querySelectorAll(".ph-menu-open")) {
        other.classList.remove("ph-menu-open");
      }
      list.removeAttribute("style");
      wrap.classList.add("ph-menu-open");
      /* In the top layer, so nothing else has to change layer under it. */
      try { list.showPopover?.(); } catch { /* already showing */ }
      dodge(list);
      document.addEventListener("click", onOutside, true);
      document.addEventListener("keydown", onKey, true);
    }

    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      if (wrap.classList.contains("ph-menu-open")) return close();
      /* Under its button, or over it where there is no room below. */
      const at = trigger.getBoundingClientRect();
      wrap.phOpenAt(at.right - 190, at.bottom + 3);
      const box = list.getBoundingClientRect?.();
      if (box && box.top < at.bottom && at.top - box.height - 3 >= 4) wrap.phOpenAt(at.right - box.width, at.top - box.height - 3);
      else if (box) wrap.phOpenAt(at.right - box.width, at.bottom + 3);
    });

    wrap.phOpenAt = (x, y) => {
      open();
      Object.assign(list.style, { position: "fixed", left: `${x}px`, top: `${y}px`, right: "auto", bottom: "auto", margin: "0" });
      const box = list.getBoundingClientRect();
      const page = document.documentElement;
      const left = Math.max(4, Math.min(x, page.clientWidth - box.width - 4));
      const top = Math.max(4, Math.min(y, page.clientHeight - box.height - 4));
      /* An ancestor that is moved takes fixed boxes with it; allow for that. */
      list.style.left = `${left - (box.left - x)}px`;
      /* Again, now that the menu is where it will stay. */
      setTimeout(() => dodge(wrap.classList.contains("ph-menu-open") ? list : null));
      list.style.top = `${top - (box.top - y)}px`;
      document.addEventListener("wheel", close, true);
    };

    wrap.append(trigger, list);
    return wrap;
  }

  /* An inline form instead of window.prompt(), so it looks like it belongs
     to the page and can be cancelled with Escape. */
  /* Points a new folder's name field out. */
  function askName(field, key = `folder-name-${Date.now()}`) {
    /* One key to a folder, so a redraw carries the bubble on, or leaves it gone. */
    const said = bubble("Enter a Folder Name", key, "ph-name-ask");
    if (said) field.append(said);
  }

  function inlineForm({ value = "", placeholder = "", submitLabel = "Save", onSubmit, onCancel, extra }) {
    const input = el("input", { class: "ph-input", type: "text", value, placeholder });

    const form = el("form", {
      class: "ph-form",
      onsubmit: (e) => { e.preventDefault(); const v = input.value.trim(); if (v) onSubmit(v); },
      onkeydown: (e) => { if (e.key === "Escape") { e.preventDefault(); onCancel?.(); } },
    });

    form.append(input);
    if (extra) form.append(extra);
    form.append(el("div", { class: "ph-form-actions" },
      /* Must be type="submit", not the shared button() helper (which is
         always type="button") — otherwise clicking it does nothing and only
         pressing Enter in the field would submit the form. */
      el("button", { type: "submit", class: "ph-btn ph-btn-primary" }, submitLabel),
      button("Cancel", { onClick: () => onCancel?.() })
    ));

    /* Focus after the browser has painted, or the caret lands nowhere. */
    requestAnimationFrame(() => {
      input.focus({ preventScroll: true });
      input.select();
      reveal(form);
    });
    return form;
  }

  /* A small question beside a point on screen. Clicking elsewhere or Escape
     answers it with no. */
  let closeAsk = null;
  let pointer = { x: 0, y: 0 };
  for (const type of ["pointerdown", "drop"]) {
    globalThis.document?.addEventListener?.(type, (e) => { pointer = { x: e.clientX, y: e.clientY }; }, true);
  }

  /* A keyboard or scripted press has no position: it is the control's. */
  globalThis.document?.addEventListener?.("click", (e) => {
    if (e.clientX || e.clientY) return;
    const rect = e.target.getBoundingClientRect?.();
    if (rect?.width) pointer = { x: rect.left + rect.width / 2, y: rect.bottom };
  }, true);

  function prompt({ x, y }, message, confirmLabel, { onConfirm, onClose, danger = false, hint, cancelLabel = "Cancel", other }) {
    closeAsk?.();
    let answered = false;
    const box = el("div", { class: "ph-ask", role: "dialog", "aria-label": message },
      el("div", { class: "ph-ask-message", text: message }),
      el("div", { class: `ph-ask-actions${other ? " ph-ask-stacked" : ""}` },
        button(confirmLabel, {
          class: `ph-btn ${danger ? "ph-btn-danger" : "ph-btn-primary"}`,
          onClick: () => { answered = true; closeAsk(); onConfirm(); },
        }),
        other ? button(other.label, {
          class: `ph-btn ${other.danger ? "ph-btn-danger" : "ph-btn-primary"}`,
          onClick: () => { answered = true; closeAsk(); other.run(); },
        }) : null,
        button(cancelLabel, { onClick: () => closeAsk() })),
      hint ? el("div", { class: "ph-ask-hint", text: hint }) : null);
    const outside = (e) => { if (!box.contains(e.target)) closeAsk(); };
    const escape = (e) => { if (e.key === "Escape") closeAsk(); };
    closeAsk = () => {
      box.remove();
      document.removeEventListener("click", outside, true);
      document.removeEventListener("keydown", escape, true);
      closeAsk = null;
      if (!answered) onClose?.();
    };

    document.body.append(box);
    const { offsetWidth: width, offsetHeight: height } = box;
    box.style.left = `${Math.max(8, Math.min(x - width / 2, document.documentElement.clientWidth - width - 8))}px`;
    const above = y + height + 16 > window.innerHeight;
    box.style.top = `${Math.max(8, Math.min(above ? y - height - 10 : y + 10, window.innerHeight - height - 8))}px`;
    /* The bubble's tail points back at what was pressed. */
    box.classList.toggle("ph-ask-above", above);
    box.style.setProperty("--tail", `${Math.max(12, Math.min(x - parseFloat(box.style.left), width - 12))}px`);
    /* Listened for after this click has finished, or it would close at once. */
    setTimeout(() => {
      if (!box.isConnected) return;
      document.addEventListener("click", outside, true);
      document.addEventListener("keydown", escape, true);
    });
    box.querySelector("button").focus();
  }

  /* Asked beside whatever was last pressed; resolves to yes or no. */
  const confirmNearby = (message, confirmLabel, cancelLabel) => new Promise((resolve) => {
    prompt(pointer, message, confirmLabel, { cancelLabel, onConfirm: () => resolve(true), onClose: () => resolve(false) });
  });

  /* One of two ways to go on: resolves to 0 or 1, or to null when the question
     is called off. */
  const chooseNearby = (message, first, second) => new Promise((resolve) => {
    prompt(pointer, message, first, { onConfirm: () => resolve(0), onClose: () => resolve(null),
      other: { label: second, run: () => resolve(1) } });
  });

  /* Asks before something is removed. Ctrl (or Cmd) held on the click skips
     the question. */
  function askRemove(event, message, run, confirmLabel = "Remove", { other, hint = "Ctrl+click skips this." } = {}) {
    closeAsk?.();
    if (event.ctrlKey || event.metaKey) return run();

    /* A keyboard press has no pointer position, so use the control's. */
    const rect = event.target.getBoundingClientRect?.();
    prompt({ x: event.clientX || rect?.left || 0, y: event.clientY || rect?.bottom || 0 }, message, confirmLabel,
      { onConfirm: run, danger: true, hint, other });
  }

  /* Where the user last pressed or let go, which is what a notice speaks from. */
  let pressed = null;
  function notePress(event) {
    if (event.target.closest?.(".ph-note")) return;
    const control = event.target.closest?.("button, a, [role=button]");
    /* In the recycle bin it speaks from the box, so as not to cover the next
       entry to restore. */
    /* A menu closes as it is chosen from, so the notice speaks from its button. */
    const opener = control?.matches(".ph-menu-item")
      ? control.closest(".ph-menu-wrap")?.firstElementChild : null;
    const rect = (event.target.closest?.(".ph-trash")
      ?? (opener?.getBoundingClientRect().width ? opener : control))?.getBoundingClientRect();
    pressed = rect?.width ? rect : new DOMRect(event.clientX, event.clientY, 0, 0);
  }
  for (const type of ["pointerup", "dragend", "click"]) document.addEventListener(type, notePress, true);

  /* A chat bubble's place by `at`: under it, or over it where there is no room,
     kept in the window with its tail still pointing. */
  function pointAt(node, at, over = false) {
    const view = document.documentElement;
    const centre = at.left + at.width / 2;
    const left = Math.max(6, Math.min(centre - node.offsetWidth / 2, view.clientWidth - node.offsetWidth - 6));
    const above = over || at.bottom + 8 + node.offsetHeight > view.clientHeight;
    node.classList.toggle("ph-note-above", above);
    node.style.left = `${left}px`;
    node.style.top = `${Math.max(6, above ? at.top - node.offsetHeight - 8 : at.bottom + 8)}px`;
    node.style.setProperty("--tail", `${Math.max(12, Math.min(centre - left, node.offsetWidth - 12))}px`);
  }

  /* Every notice the extension gives is one of these: a chat bubble by what
     was pressed, or by the update button if nothing was. A click dismisses it.
     `action` is a [label, run] pair shown as a button beside the message. A
     sticky one stays until its caller removes it. */
  function toast(message, options = {}) {
    /* Raised while the page is out of sight, it waits to be seen. */
    if (!options.sticky && document.hidden) return void waitTurn(message, options);
    if (options.sticky || !(telling || answers)) return say(message, options);
    /* An answer to a press shows at once and those waiting go on after it. An
       error it takes the place of is told again. */
    if (telling?.options.error && !telling.options.action && telling.message !== message) waiting.unshift(telling);
    answers += 1;
    return say(message, options, () => { answers -= 1; tellNext(); });
  }
  const waiting = []; // notices not yet seen: { message, options }
  let telling = null; // the one of them being shown
  let answers = 0; // notices shown meanwhile, which the next one waits for
  function waitTurn(message, options) {
    /* The same words twice are one notice, unless each has a way on of its own. */
    const same = waiting.find((one) => one.message === message && Boolean(one.options.error) === Boolean(options.error)
      && !(one.options.action && options.action));
    if (same) same.options = { ...same.options, ...options, action: same.options.action ?? options.action };
    else waiting.push({ message, options });
  }
  function tellNext() {
    if (telling || answers || document.hidden || !waiting.length) return;
    telling = waiting.shift();
    say(telling.message, telling.options, () => { telling = null; tellNext(); });
  }
  globalThis.document?.addEventListener("visibilitychange", tellNext);

  function say(message, { error = false, action, sticky = false, over = false, at } = {}, then = null) {
    const node = el("div", { class: `ph-bubble ph-note${error ? " ph-note-error" : ""}`, role: "status" },
      el("span", { text: message }));
    /* However it goes, the next one waiting follows, once. */
    node.phGo = () => {
      node.remove();
      const follow = then;
      then = null;
      follow?.();
    };
    const leave = () => {
      node.classList.add("ph-bubble-out");
      setTimeout(node.phGo, 300);
    };
    node.addEventListener("click", (e) => { e.stopPropagation(); leave(); });
    if (action) {
      const [label, run] = action;
      node.append(el("button", { type: "button", class: "ph-note-action",
        onclick: (e) => { e.stopPropagation(); node.phGo(); run(); } }, label));
    }
    /* The same notice again replaces itself rather than piling up. */
    for (const old of document.querySelectorAll(".ph-note")) if (old.firstChild?.textContent === message) (old.phGo ?? (() => old.remove()))();
    /* A newer notice takes the place of one that would have gone by itself. */
    for (const old of document.querySelectorAll(".ph-note-passing")) (old.phGo ?? (() => old.remove()))();
    if (!sticky && !action) node.classList.add("ph-note-passing");
    document.body.append(node);
    const button = document.querySelector(".ph-check-btn")?.getBoundingClientRect();
    /* A button redrawn since is no place to point at. */
    pointAt(node, (at?.isConnected ? at.getBoundingClientRect() : null) ?? pressed ?? (button?.width ? button
      : new DOMRect(document.documentElement.clientWidth - 40, 8, 24, 24)), over);
    if (sticky) return node;
    /* An error usually says what to do next, so it stays longer. */
    setTimeout(leave, action ? 12000 : error ? 7000 : 1500);
    return node;
  }

  /* A status bubble off a button. It only catches the eye: it fades after a few
     seconds, or as soon as anything in the panel is pressed or scrolled, and the
     button's color carries the status from then on. */
  const said = new Map(); // what a bubble is about -> when it first showed; 0 once over
  const SAY_MS = 2500;
  function hush(about) {
    said.set(about, 0);
    for (const node of document.querySelectorAll(".ph-bubble[data-about]")) {
      if (node.dataset.about !== about) continue;
      node.classList.add("ph-bubble-out");
      setTimeout(() => node.remove(), 300);
    }
  }
  for (const type of ["pointerdown", "wheel"]) {
    globalThis.document?.addEventListener(type, (e) => {
      if (!e.target.closest?.("#ph-panel, .ph-flyout")) return;
      for (const [about, since] of said) if (since) hush(about);
    }, { capture: true, passive: true });
  }
  /* Null once it has had its say. A redraw carries it on with the time left. */
  function bubble(text, about, className = "") {
    if (!said.has(about)) said.set(about, Date.now());
    const left = said.get(about) + SAY_MS - Date.now();
    if (left <= 0) return null;
    const node = el("button", { type: "button", class: `ph-bubble ${className}`.trim(), role: "status", text,
      onclick: (e) => {
        e.stopPropagation();
        hush(about);
      } });
    node.dataset.about = about;
    setTimeout(() => hush(about), left);
    return node;
  }
  /* A word that fades in over a bar and out again, once for each thing it is
     about. A redraw carries it on from where it was. */
  const FLASH_MS = 2600;
  const flashed = new Map();
  function flash(text, about) {
    if (!flashed.has(about)) flashed.set(about, Date.now());
    const spent = Date.now() - flashed.get(about);
    if (spent >= FLASH_MS) return null;
    const node = el("div", { class: "ph-flash", role: "status", dataset: { about }, style: `animation-delay:-${spent}ms` },
      el("span", { text }));
    node.addEventListener("animationend", () => node.remove());
    return node;
  }

  /* For a status that has ended, so that its next time is announced. */
  const unsaid = (about) => said.delete(about);

  /* A bubble that an open menu would cover moves to the other side of its
     button, and comes back when the menu goes. */
  function dodge(cover) {
    for (const node of document.querySelectorAll(".ph-bubble-up")) node.classList.remove("ph-bubble-up");
    if (!cover) return;
    const over = cover.getBoundingClientRect();
    for (const node of document.querySelectorAll("#ph-panel .ph-stale > .ph-bubble")) {
      const at = node.getBoundingClientRect();
      if (at.left < over.right && at.right > over.left && at.top < over.bottom && at.bottom > over.top) {
        node.classList.add("ph-bubble-up");
      }
    }
  }

  function empty(message) {
    return el("div", { class: "ph-empty", text: message });
  }

  /* Community-shorthand abbreviations for currencies players commonly
     trade in but that readCurrency (prices.js) can only ever give us as
     poe.ninja/GGG's own full display name — the ones players and the trade
     site's own price notes use, not guessed, since there's no reliable rule to derive "ex"/"alch"/
     "gcp" from a display name in general (e.g. "Orb of Alchemy" -> "alch"
     isn't a prefix or acronym of the full name). Anything not listed here
     falls back to its real display name in formatPrice below rather than
     an invented abbreviation. */
  const CURRENCY_ABBREVIATIONS = {
    "Exalted Orb": "ex",
    "Orb of Alchemy": "alch",
    "Gemcutter's Prism": "gcp",
    "Orb of Annulment": "Annul",
    "Orb of Augmentation": "aug",
    "Orb of Transmutation": "transmute",
    "Regal Orb": "regal",
    "Vaal Orb": "vaal",
  };
  const abbreviateCurrency = (name) => CURRENCY_ABBREVIATIONS[name] ?? name;

  /* Shared by anything displaying a { amount, currency } price from
     PH.prices — the trade-price badge in Bookmarks, and the saved-listing
     capture button. currency is only ever exactly "chaos" or "divine" for
     those two (see readCurrency in prices.js) — anything else is that
     currency's own real display name (e.g. "Orb of Fusing"), abbreviated
     per CURRENCY_ABBREVIATIONS above when we have one, shown as-is
     otherwise rather than mislabelled as chaos, which is what this used to
     do for every non-divine currency before readCurrency could tell them
     apart. */
  function formatPrice({ amount, currency }) {
    if (currency === "divine") return `${amount} Div`;
    if (currency === "chaos") return `${amount}c`;
    return `${amount} ${abbreviateCurrency(currency)}`;
  }

  /* ----------------------------------------------------------------------
     A custom hover popup — not the native `title` attribute tooltip (slow
     to appear, unstyled, one line only). Shows a small panel of `lines`
     (an array of strings, one per row) positioned under `trigger` while
     it's hovered or focused. Only one is ever open at a time.
     ---------------------------------------------------------------------- */
  let openHoverPopup = null;
  let clickedOpen = null; // { trigger, listeners } for a popup opened by a click

  function addPin(popup, label) {
    popup.dataset.subject = label;
    const pin = el("button", { type: "button", class: "ph-popup-pin", "aria-label": "Pin this popup" }, icon("pin"));
    /* The name shows only once pinned: until then the popup sits by its item. */
    popup.prepend(pin, el("div", { class: "ph-popup-subject", text: label }));
    pin.addEventListener("click", (e) => {
      e.stopPropagation();
      if (popup.classList.contains("ph-hover-popup-pinned")) return popup.remove();
      popup.classList.add("ph-hover-popup-pinned");
      pin.setAttribute("aria-label", "Unpin and close");
      /* Let go of it, so nothing that closes popups reaches it. */
      openHoverPopup = null;
      clickedOpen?.listeners.abort();
      clickedOpen = null;
    });
    popup.addEventListener("pointerdown", (e) => {
      if (!popup.classList.contains("ph-hover-popup-pinned") || e.button !== 0) return;
      if (e.target.closest("button, a")) return;
      e.preventDefault();
      const box = popup.getBoundingClientRect();
      const grab = { x: e.clientX - box.left, y: e.clientY - box.top };
      const view = document.documentElement;
      const move = (event) => {
        const x = Math.min(event.clientX - grab.x, view.clientWidth - box.width - 4);
        const y = Math.min(event.clientY - grab.y, view.clientHeight - box.height - 4);
        popup.style.left = `${Math.max(4, x)}px`;
        popup.style.top = `${Math.max(4, y)}px`;
      };
      popup.setPointerCapture(e.pointerId);
      popup.addEventListener("pointermove", move);
      popup.addEventListener("lostpointercapture",
        () => popup.removeEventListener("pointermove", move), { once: true });
    });
  }

  let pressedAt = null;
  const hushed = (e) => pressedAt && Math.hypot(e.clientX - pressedAt.x, e.clientY - pressedAt.y) < 6;
  globalThis.document?.addEventListener("mousemove", (e) => {
    if (pressedAt && !hushed(e)) pressedAt = null;
  }, true);
  globalThis.document?.addEventListener("pointerdown", (e) => {
    pressedAt = { x: e.clientX, y: e.clientY };
    if (!clickedOpen && !openHoverPopup?.contains(e.target)) closeHoverPopup();
  }, true);

  function closeHoverPopup() {
    openHoverPopup?.remove();
    openHoverPopup = null;
    clickedOpen?.listeners.abort();
    clickedOpen = null;
  }

  /* Each entry in `lines` is a plain string, {text, class} to add an extra
     class (e.g. a price-change highlight) to just that line, or a DOM node
     (e.g. a sparkline, or a whole .ph-hover-grid of rows) to insert as-is
     instead of wrapping it as a line. `lines` may also be a function
     returning that array, evaluated fresh on every hover instead of once at
     call time — needed by a trigger built once up front (e.g. the panel
     header's rate-limit pill, built in panel.js's build() and never rebuilt)
     whose content still changes over the panel's lifetime; every other
     caller just passes a plain array computed at render time, which still
     works unchanged since a plain array isn't a function. `title`, if
     given, renders as a small uppercase label above everything else,
     separated by a hairline. */
  /* With `click`, the popup is opened and closed by clicking the trigger
     instead, and stays until then or until a click elsewhere or Escape.
     `pinnable` adds a pin to such a popup, which keeps it open, and movable,
     until unpinned or the page reloads. */
  /* Details as titles and values in two columns, for a popup. */
  const facts = (rows) => el("div", { class: "ph-facts" }, rows.map(([title, value]) => [
    el("span", { class: "ph-fact-title", text: title }),
    el("span", { class: "ph-fact-value", text: value }),
  ]).flat());

  /* Flames as wide as what they stand on, and a single one for a tag. */
  function drawn(cls, viewBox, paths) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    for (const [name, value] of Object.entries({ class: cls, viewBox, preserveAspectRatio: "none", "aria-hidden": "true" })) svg.setAttribute(name, value);
    for (const [fill, d] of paths) {
      const path = document.createElementNS(NS, "path");
      path.setAttribute("fill", fill);
      path.setAttribute("d", d);
      svg.append(path);
    }
    return svg;
  }
  const tongue = (fill) => ([x, w, h, lean]) => [fill, `M${x - w} 30C${x - w * 1.1} ${30 - h * 0.45} ${x - w * 0.1 + lean} ${30 - h * 0.5} ${x + lean} ${30 - h}C${x + w * 0.35 + lean} ${30 - h * 0.6} ${x + w * 1.2} ${30 - h * 0.4} ${x + w} 30Z`];
  const flames = () => drawn("ph-flames", "0 -3 60 18", [
    ...[[6, 7, 19, -2], [17, 8, 27, 2], [29, 8, 22, -2], [41, 8, 30, 2], [53, 7, 20, 2]].map(tongue("#b8330c")),
    ...[[9, 5, 15, 1], [19, 6, 20, 2], [31, 6, 17, -1], [42, 6, 23, 1], [52, 5, 15, 1]].map(tongue("#f47a1c")),
    ...[[18, 3.5, 14, 1], [31, 3, 11, 0], [42, 3.5, 16, 1]].map(tongue("#ffd069"))]);
  const flame = () => drawn("ph-flame", "0 0 22 26", [
    ["#e8601a", "M11 0c1 6 9 8 9 16a9 9 0 0 1-18 1c0-5 3-6 4-10 2 1 3 3 3 5 2-3 3-7 2-12z"],
    ["#ffd069", "M11 13c1 3 4 4 4 7a4 4 0 0 1-8 0c0-3 3-4 4-7z"]]);

  function hoverPopup(trigger, lines, { title, delay = 0, when, click = false, pinnable = false } = {}) {
    let timer;
    const show = () => {
      if (!trigger.isConnected || (when && !when())) return;
      closeHoverPopup();
      const resolvedLines = typeof lines === "function" ? lines() : lines;
      /* Nothing to say is no popup, not an empty box. */
      if (!title && !resolvedLines.length) return;
      const popup = el("div", { class: "ph-hover-popup" },
        title ? el("div", { class: "ph-hover-popup-title", text: title }) : null,
        resolvedLines.map((line) => {
          if (line instanceof Node) return line;
          const isPlain = typeof line === "string";
          return el("div", {
            class: `ph-hover-popup-line ${isPlain ? "" : line.class ?? ""}`.trim(),
            text: isPlain ? line : line.text,
          });
        })
      );
      document.body.append(popup);
      openHoverPopup = popup;
      /* Added before measuring, so it is placed at its full size. */
      if (click && pinnable) addPin(popup, subject());

      const rect = trigger.getBoundingClientRect();
      /* A button's tooltip sits centred on it. Measured from the left edge,
         so nearness to the right one can't squeeze it. */
      const centred = !click && trigger.matches("button");
      popup.classList.toggle("ph-hover-popup-centred", centred);
      popup.style.left = "4px";
      /* Below the trigger, or above it when only that side has the room. On a
         screen too short for either, it takes the roomier side and is cut
         to it. */
      const height = popup.offsetHeight;
      const below = document.documentElement.clientHeight - rect.bottom - 9;
      const above = rect.top - 9;
      const under = height <= below || below >= above;
      const room = under ? below : above;
      if (height > room) popup.style.maxHeight = `${room}px`;
      popup.style.top = `${under ? rect.bottom + 5 : rect.top - 5 - Math.min(height, room)}px`;
      /* Keep it on screen, clear of the page's scrollbar, which covers
         anything drawn under it. */
      const width = popup.offsetWidth;
      const wanted = centred ? rect.left + (rect.width - width) / 2 : rect.left;
      popup.style.left = `${Math.max(4, Math.min(wanted, document.documentElement.clientWidth - width - 4))}px`;
    };

    /* What the trigger belongs to, to label a popup that may be moved away. */
    const subject = () => trigger.closest(".ph-trade, .ph-folder-head, .ph-saved-row")
      ?.querySelector(".ph-trade-title, .ph-folder-title, .ph-saved-title")?.textContent ?? "";

    if (click) {
      const toggle = (e) => {
        /* The trigger may sit inside a link, which mustn't follow. */
        e.preventDefault();
        e.stopPropagation();
        if (clickedOpen?.trigger === trigger) return closeHoverPopup();
        /* A pinned popup for this is already up: don't open a second. */
        const label = subject();
        if (pinnable && [...document.querySelectorAll(".ph-hover-popup-pinned")]
          .some((popup) => popup.dataset.subject === label)) return;
        show();
        /* It stays open, so it takes the pointer: nothing underneath lights up
           or gets clicked through it, and its own buttons work. */
        openHoverPopup?.classList.add("ph-hover-popup-solid");
        const listeners = new AbortController();
        const { signal } = listeners;
        clickedOpen = { trigger, listeners };
        document.addEventListener("click", (event) => {
          const path = event.composedPath();
          if (!path.includes(trigger) && !path.includes(openHoverPopup)) closeHoverPopup();
        }, { capture: true, signal });
        document.addEventListener("keydown", (event) => {
          if (event.key === "Escape") closeHoverPopup();
        }, { signal });
      };
      trigger.classList.add("ph-clickable-pill");
      trigger.setAttribute("role", "button");
      trigger.setAttribute("tabindex", "0");
      trigger.addEventListener("click", toggle);
      trigger.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") toggle(e);
      });
      return;
    }

    const enter = (e) => {
      clearTimeout(timer);
      /* A press gives focus too; only the keyboard's is a wish to read. */
      if (e.type === "focus" && !trigger.matches(":focus-visible")) return;
      /* A redraw under a still pointer is not the pointer arriving. */
      if (e.type === "mouseenter" && hushed(e)) return;
      if (delay) timer = setTimeout(show, delay);
      else show();
    };
    const leave = () => {
      clearTimeout(timer);
      closeHoverPopup();
    };
    trigger.addEventListener("mouseenter", enter);
    trigger.addEventListener("focus", enter);
    trigger.addEventListener("mouseleave", leave);
    trigger.addEventListener("blur", leave);
    trigger.addEventListener("click", leave);
    /* A click or drag on the name means it isn't being read. */
    if (delay) trigger.addEventListener("mousedown", leave);
  }

  /* "3 minutes ago" without pulling in a date library. */
  function timeAgo(iso) {
    const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    const steps = [
      [60, "s"], [3600, "m"], [86400, "h"], [604800, "d"], [2629800, "w"],
    ];
    if (seconds < 60) return `${Math.floor(seconds)}s ago`;
    for (let i = 1; i < steps.length; i++) {
      if (seconds < steps[i][0]) {
        return `${Math.floor(seconds / steps[i - 1][0])}${steps[i][1]} ago`;
      }
    }
    return `${Math.floor(seconds / 2629800)}mo ago`;
  }

  /* A row is picked up from anywhere on it, or on its title where `held` says
     so, but not by a control, so pressing one never starts a drag. */
  const CONTROLS = "input, select, textarea, button:not(.ph-folder-toggle, .ph-saved-group-toggle), .ph-menu";

  function armDrag(row, target, held = true) {
    row.draggable = held && !target.closest(CONTROLS);
    /* A picture or link inside would otherwise be what gets picked up. */
    for (const node of row.querySelectorAll("img, a")) node.draggable = false;
  }

  let endDragOut = null;

  /* Call from dragstart. `onOut` runs when the row is let go outside the panel,
     or on its toolbar, where the recycle bin is; Escape, or letting go outside the window, leaves it alone. */
  function dragOut(row, onOut) {
    endDragOut?.();
    const panel = document.getElementById("ph-panel");
    let out = false;
    let veil = null;
    /* While letting go would delete, the panel says so. */
    const show = (on) => {
      out = on;
      if (!on) {
        veil?.remove();
        veil = null;
      } else if (!veil) {
        const box = panel.getBoundingClientRect();
        veil = el("div", {
          class: "ph-delete-veil",
          style: `left: ${box.left}px; top: ${box.top}px; width: ${box.width}px; height: ${box.height}px`,
        }, el("div", { class: "ph-delete-label" }, icon("trash"), el("span", { text: "Release to delete" })));
        document.body.append(veil);
      }
    };
    const over = (e) => {
      const box = panel.getBoundingClientRect();
      const bar = panel.querySelector(".ph-header")?.getBoundingClientRect();
      const within = (r) => Boolean(r) && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      show(!within(box) || within(bar));
      if (!out) return;
      /* Nothing else, the page included, gets to take it. */
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
    };
    const drop = (e) => {
      if (!out) return;
      e.preventDefault();
      e.stopPropagation();
    };
    /* Letting go outside the browser window does nothing. */
    const left = (e) => { if (!e.relatedTarget) show(false); };
    const end = (e) => {
      const deleting = out;
      endDragOut();
      if (deleting && e.dataTransfer.dropEffect !== "none") onOut();
    };
    endDragOut = () => {
      document.removeEventListener("dragover", over, true);
      document.removeEventListener("drop", drop, true);
      document.removeEventListener("dragleave", left, true);
      row.removeEventListener("dragend", end);
      show(false);
      endDragOut = null;
    };
    document.addEventListener("dragover", over, true);
    document.addEventListener("drop", drop, true);
    document.addEventListener("dragleave", left, true);
    row.addEventListener("dragend", end);
  }

  /* ----------------------------------------------------------------------
     Drag to reorder, using the browser's own drag events.

     `container` holds the rows as its direct children; each needs data-id
     set. Only those direct children are handled, so a sortable list nested
     inside a row of another one (trades inside a folder) never has its rows
     picked up by the outer list. A drop hands back the ids in their new
     order for the caller to persist; a cancelled drag puts the row back
     where it started and saves nothing.
     ---------------------------------------------------------------------- */
  /* A row matching `fixed` stays where it is. */
  function makeSortable(container, { handleSelector, onReorder, onOut, fixed = null }) {
    let dragged = null;
    let origin = null; // { next } — the sibling the row sat before at dragstart
    let dropped = false;

    /* The direct child of `container` that holds `node`, or null. */
    const rowOf = (node) => {
      while (node && node.parentElement !== container) node = node.parentElement;
      return node?.dataset?.id && !(fixed && node.matches(fixed)) ? node : null;
    };

    container.addEventListener("dragstart", (e) => {
      const row = rowOf(e.target);
      /* Something dragged from inside a row is not the row. */
      if (!row || row !== e.target) return;
      if (onOut) dragOut(row, () => onOut(row.dataset.id));
      dragged = row;
      origin = { next: row.nextSibling };
      dropped = false;
      row.classList.add("ph-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", row.dataset.id);

      /* Listened for on the row itself: dragend fires on the dragged
         element, wherever it ended up. */
      row.addEventListener("dragend", () => {
        row.classList.remove("ph-dragging");
        if (dropped) {
          onReorder([...container.querySelectorAll(":scope > [data-id]")].map((n) => n.dataset.id));
        } else if (origin) {
          container.insertBefore(row, origin.next?.parentElement === container ? origin.next : null);
        }
        dragged = null;
        origin = null;
      }, { once: true });
    });

    container.addEventListener("dragover", (e) => {
      if (!dragged) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const over = rowOf(e.target);
      if (!over || over === dragged) return;

      /* Insert before or after depending on which half we're hovering. */
      const box = over.getBoundingClientRect();
      const after = e.clientY > box.top + box.height / 2;
      container.insertBefore(dragged, after ? over.nextSibling : over);
    });

    container.addEventListener("drop", (e) => {
      if (!dragged) return;
      e.preventDefault();
      dropped = true;
    });

    /* A row is dragged by its own title, not by anything listed under it. */
    container.addEventListener("pointerdown", (e) => {
      const row = rowOf(e.target);
      if (!row) return;
      const handle = e.target.closest(handleSelector);
      armDrag(row, e.target, handle?.closest("[data-id]") === row);
    });
  }

  /* A minimal single-color line — no axes, labels, or gridlines by design.
     `values` must already be in one comparable unit (the caller converts
     currencies first); this doesn't know or care what they represent. */
  function sparklineSvg(values, color) {
    const W = 100, H = 26, PAD = 2;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1; // all-equal values still render, just as a flat line
    const step = values.length > 1 ? (W - PAD * 2) / (values.length - 1) : 0;

    const points = values
      .map((v, i) => {
        const x = PAD + i * step;
        const y = H - PAD - ((v - min) / span) * (H - PAD * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("class", "ph-sparkline");

    const polyline = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    polyline.setAttribute("points", points);
    polyline.setAttribute("fill", "none");
    polyline.setAttribute("stroke", color);
    polyline.setAttribute("stroke-width", "2");
    polyline.setAttribute("stroke-linecap", "round");
    polyline.setAttribute("stroke-linejoin", "round");
    polyline.setAttribute("vector-effect", "non-scaling-stroke");
    svg.append(polyline);

    return svg;
  }

  /* ----------------------------------------------------------------------
     A handful of small line icons for icon-only buttons (see iconButton
     above) — plain geometric shapes (a circle+handle for search, curved
     arrows for refresh, a can with a lid for trash, a notched rectangle
     for a bookmark ribbon), not traced from any specific icon font or
     library, so there's nothing to license here beyond drawing the
     obvious shape for each concept. stroke="currentColor" so every icon
     inherits whatever color its own button already has (its own state —
     hover, danger, ...) rather than carrying a fixed color of its own the
     way an emoji glyph does, whose colors can't be controlled and which
     render blurry at this size.
     icon() always returns a brand new <svg> node, never a shared one,
     since the same icon is often needed in several rows/buttons at once
     and one DOM node can only live in one place.
     ---------------------------------------------------------------------- */
  const SVG_NS = "http://www.w3.org/2000/svg";
  function svgNode(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    return node;
  }
  const ICON_SHAPES = {
    cog: () => [
      svgNode("path", { d: "M10.3 2h3.4l.5 2.7 1.6.7 2.3-1.6 2.4 2.4-1.6 2.3.7 1.6 2.7.5v3.4l-2.7.5-.7 1.6 1.6 2.3-2.4 2.4-2.3-1.6-1.6.7-.5 2.7h-3.4l-.5-2.7-1.6-.7-2.3 1.6-2.4-2.4 1.6-2.3-.7-1.6-2.7-.5v-3.4l2.7-.5.7-1.6-1.6-2.3 2.4-2.4 2.3 1.6 1.6-.7z" }),
      svgNode("circle", { cx: "12", cy: "12", r: "3.2" }),
    ],
    more: () => ["5", "12", "19"].map((cx) => svgNode("circle", { cx, cy: "12", r: "1.6", fill: "currentColor", stroke: "none" })),
    disk: () => [
      svgNode("path", { d: "M5 3h11l4 4v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" }),
      svgNode("path", { d: "M8 3v5h7V3" }),
      svgNode("path", { d: "M8 21v-7h8v7" }),
    ],
    /* A head and shoulders: the character a build belongs to. */
    bust: () => [
      svgNode("circle", { cx: "12", cy: "8", r: "4.5", fill: "currentColor" }),
      svgNode("path", { d: "M3.5 21c0-4.700 3.800-7.500 8.500-7.500s8.500 2.800 8.500 7.500z", fill: "currentColor" }),
    ],
    check: () => [svgNode("path", { d: "M4 12.5l5 5L20 6.500" })],
    /* Two opposing arcs, each with its own small corner arrowhead — the
       classic two-arrow "sync" icon. */
    reset: () => [
      svgNode("path", { d: "M5.5 9a7.5 7.5 0 1 1-.9 5" }),
      svgNode("path", { d: "M4 4v6h6" }),
    ],
    plus: () => [svgNode("path", { d: "M12 5v14M5 12h14" })],
    refresh: () => [
      svgNode("path", { d: "M4 10a8 8 0 0 1 14.5-4.5" }),
      svgNode("path", { d: "M20 4v6h-6" }),
      svgNode("path", { d: "M20 14a8 8 0 0 1-14.5 4.5" }),
      svgNode("path", { d: "M4 20v-6h6" }),
    ],
    clock: () => [
      svgNode("circle", { cx: "12", cy: "12", r: "9" }),
      svgNode("path", { d: "M12 7v5l3 2" }),
    ],
    search: () => [
      svgNode("circle", { cx: "10", cy: "10", r: "7" }),
      svgNode("line", { x1: "21", y1: "21", x2: "15.5", y2: "15.5" }),
    ],
    bookmark: () => [
      svgNode("path", { d: "M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z" }),
    ],
      anvil: () => [svgNode("path", { d: "M3 7h11v3c0 3-2 4-4 4v3h4v3H5v-3h3v-3c-3 0-5-2-5-4zM14 7h7c-1 3-3 4-7 4" })],
  /* A pair of scales: this item weighed against the equipped one. */
    impact: () => [
      svgNode("path", { d: "M12 4v16M7 20h10M4 7h16M5 7l-3 7h6zM19 7l-3 7h6z" }),
    ],
    /* A claw hammer, head up and leaning: solid, so it reads at button size. */
    build: () => [
      svgNode("path", { d: "M5 4h9c3 0 5.5 2 6 5-1.5-1.2-3-1.4-4.5-1v2H5z", fill: "currentColor", "stroke-width": "1", transform: "rotate(45 12 12)" }),
      svgNode("path", { d: "M10 10h3v11h-3z", fill: "currentColor", "stroke-width": "1", transform: "rotate(45 12 12)" }),
    ],
    open: () => [
      svgNode("path", { d: "M14 4h6v6" }),
      svgNode("path", { d: "M20 4l-9 9" }),
      svgNode("path", { d: "M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" }),
    ],
    swap: () => [
      svgNode("path", { d: "M4 8h15" }),
      svgNode("path", { d: "M15 4l4 4-4 4" }),
      svgNode("path", { d: "M20 16H5" }),
      svgNode("path", { d: "M9 12l-4 4 4 4" }),
    ],
    swap: () => [
      svgNode("path", { d: "M4 8h15" }),
      svgNode("path", { d: "M15 4l4 4-4 4" }),
      svgNode("path", { d: "M20 16H5" }),
      svgNode("path", { d: "M9 12l-4 4 4 4" }),
    ],
    /* Two links hooked through each other, leaning a little from upright so
       that it fills a tall cell and still reads as a chain. Each link curls in
       to end inside the other. */
    chain: () => {
      const links = svgNode("g", { transform: "rotate(25 12 12)", "stroke-width": "2.400" });
      for (const d of [
        "M16 10.500V5a4 4 0 0 0-8 0v6a4 4 0 0 0 4 4",
        "M8 13.500V19a4 4 0 0 0 8 0v-6a4 4 0 0 0-4-4",
      ]) links.append(svgNode("path", { d }));
      return [links];
    },
    link: () => [
      svgNode("path", { d: "M10 14a4 4 0 0 0 6 .5l3-3a4 4 0 0 0-5.700-5.700l-1.5 1.500" }),
      svgNode("path", { d: "M14 10a4 4 0 0 0-6-.5l-3 3a4 4 0 0 0 5.700 5.700l1.500-1.500" }),
    ],
    back: () => [
      svgNode("path", { d: "M9 7l-5 5 5 5" }),
      svgNode("path", { d: "M4 12h10a6 6 0 0 1 6 6" }),
    ],
    unpin: () => [
      svgNode("path", { d: "M9 4h6l-1 6 3 3v2H7v-2l3-3z" }),
      svgNode("path", { d: "M12 15v6" }),
      svgNode("path", { d: "M4 4l16 16" }),
    ],
    eye: () => [
      svgNode("path", { d: "M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z" }),
      svgNode("circle", { cx: "12", cy: "12", r: "2.5" }),
    ],
    widen: () => [
      svgNode("path", { d: "M20 12H5" }),
      svgNode("path", { d: "M11 6l-6 6 6 6" }),
    ],
    narrow: () => [
      svgNode("path", { d: "M4 5v14" }),
      svgNode("path", { d: "M20 5v14" }),
      svgNode("path", { d: "M9 12h6" }),
    ],
    pin: () => [
      svgNode("path", { d: "M9 4h6l-1 6 3 3v2H7v-2l3-3z" }),
      svgNode("path", { d: "M12 15v6" }),
    ],
    folder: () => [
      svgNode("path", { d: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" }),
    ],
    newfolder: () => [
      svgNode("path", { d: "M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" }),
      svgNode("path", { d: "M12 10v6M9 13h6" }),
    ],
    unlink: () => [
      svgNode("path", { d: "M10 14a4 4 0 0 1 0-6l3-3a4 4 0 0 1 6 6l-1 1" }),
      svgNode("path", { d: "M14 10a4 4 0 0 1 0 6l-3 3a4 4 0 0 1-6-6l1-1" }),
      svgNode("path", { d: "M4 4l16 16" }),
    ],
    page: () => [
      svgNode("path", { d: "M6 3h8l4 4v14H6z" }),
      svgNode("path", { d: "M14 3v4h4" }),
      svgNode("path", { d: "M9 12h6" }),
      svgNode("path", { d: "M9 16h6" }),
    ],
    coins: () => [
      svgNode("path", { d: "M9 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12z" }),
      svgNode("path", { d: "M15 9.2a6 6 0 1 1-5.8 5.8" }),
    ],
    palette: () => [
      svgNode("path", { d: "M12 3a9 9 0 1 0 0 18c1.4 0 2-.9 2-1.8 0-1.3-1.2-1.6-1.2-2.8 0-1 .8-1.7 1.9-1.7H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z" }),
      svgNode("circle", { cx: "7.5", cy: "11", r: "1" }),
      svgNode("circle", { cx: "10.5", cy: "7.5", r: "1" }),
      svgNode("circle", { cx: "15", cy: "7.5", r: "1" }),
    ],
    recycle: () => [
      svgNode("path", { d: "M7 19H4.8a1.8 1.8 0 0 1-1.6-2.7L7.2 9.5" }),
      svgNode("path", { d: "M11 19h8.2a1.8 1.8 0 0 0 1.6-2.7l-1.3-2.1" }),
      svgNode("path", { d: "M14 16l-3 3 3 3" }),
      svgNode("path", { d: "M8.3 13.6 7.2 9.5 3.1 10.6" }),
      svgNode("path", { d: "M9.3 5.8l1.1-1.9a1.8 1.8 0 0 1 3.1 0l4 6.8" }),
      svgNode("path", { d: "M13.4 9.6l4.1 1.1 1.1-4.1" }),
    ],
    trash: () => [
      svgNode("path", { d: "M4 7h16" }),
      svgNode("path", { d: "M6 7v13a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7" }),
      svgNode("path", { d: "M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3" }),
      svgNode("line", { x1: "10", y1: "11", x2: "10", y2: "17" }),
      svgNode("line", { x1: "14", y1: "11", x2: "14", y2: "17" }),
    ],
  };
  function icon(name) {
    const svg = svgNode("svg", {
      viewBox: "0 0 24 24", width: "14", height: "14",
      fill: "none", stroke: "currentColor", "stroke-width": "2",
      "stroke-linecap": "round", "stroke-linejoin": "round",
      class: "ph-icon-svg",
    });
    (ICON_SHAPES[name]?.() ?? []).forEach((child) => svg.append(child));
    return svg;
  }

  /* The real results/filters container GGG's own page renders into — see
     panel.js's own mount() check, which is where this convention comes
     from. Scoping a query to this instead of the whole document skips
     walking our own injected panel's DOM (which can be large: every
     bookmarked folder and saved listing lives there) for selectors that
     could never match inside it anyway — main.js's scan() and everything
     it calls (tilde-wiring, price annotation, save-row enhancement) all
     run on every DOM mutation, so that's a real, repeated cost. Falls
     back to document itself if #trade isn't there yet, so a caller run
     before mount() still gets its normal (slower but correct) whole-page
     behavior rather than silently finding nothing. */
  function tradeRoot() {
    return document.getElementById("trade") ?? document;
  }

  /* The wheel over anything of the extension's scrolls that or nothing, never
     the trade results behind it. Its own pieces are the body's children with a
     "ph-" name; what it adds inside the site's rows scrolls with the page. */
  function keepWheel(e) {
    if (e.ctrlKey || !e.deltaY) return; // zooming, or sideways
    let top = e.target;
    while (top?.parentElement && top.parentElement !== document.body) top = top.parentElement;
    if (top?.parentElement !== document.body || !/(^| )ph-/.test(`${top.id} ${top.className}`)) return;
    for (let node = e.target; node && node !== document.body; node = node.parentElement) {
      const room = e.deltaY < 0 ? node.scrollTop : node.scrollHeight - node.clientHeight - node.scrollTop;
      if (room > 1 && /auto|scroll/.test(getComputedStyle(node).overflowY)) return;
    }
    e.preventDefault();
  }
  globalThis.document?.addEventListener?.("wheel", keepWheel, { passive: false, capture: true });

  /* A picture that opens its options says so under the pointer: a cog flag
     slides out to the left of the title bar it sits in, no taller than it. It
     hangs outside the panel, so it is drawn on the page. */
  const OPENS_OPTIONS = ".ph-folder-icon, button.ph-portrait-btn, button.ph-folder-piece";
  let cogFlag = null;
  let cogLeaving = 0;
  function dropCog() {
    clearTimeout(cogLeaving);
    cogFlag?.node.remove();
    cogFlag = null;
  }
  function showCog(trigger) {
    clearTimeout(cogLeaving);
    /* With a box open beside the panel, the flag would lie over what it edits. */
    if (document.querySelector(".ph-builds-pop")) return dropCog();
    if (cogFlag?.trigger === trigger) return;
    dropCog();
    const bar = trigger.closest(".ph-folder-head, .ph-saved-group-head, .ph-plate, .ph-build-row") ?? trigger;
    const box = bar.getBoundingClientRect();
    const height = Math.min(24, box.height);
    const own = trigger.getBoundingClientRect();
    const top = Math.min(Math.max(own.top + (own.height - height) / 2, box.top), box.bottom - height);
    const node = el("div", { class: "ph-cog-flag", "aria-hidden": "true",
      onclick: (event) => { event.stopPropagation(); dropCog(); trigger.click(); },
      onmouseenter: () => clearTimeout(cogLeaving),
      onmouseleave: leaveCog }, icon("cog"));
    node.style.cssText = `top:${top}px;height:${height}px;right:${document.documentElement.clientWidth - box.left}px`;
    document.body.append(node);
    cogFlag = { trigger, node };
  }
  function leaveCog() {
    clearTimeout(cogLeaving);
    cogLeaving = setTimeout(dropCog, 180);
  }
  globalThis.document?.addEventListener?.("mouseover", (event) => {
    /* A redraw takes the picture away without the pointer ever leaving it. */
    if (cogFlag && !cogFlag.trigger.isConnected) dropCog();
    const trigger = event.target.closest?.(OPENS_OPTIONS);
    if (trigger) showCog(trigger);
  });
  globalThis.document?.addEventListener?.("mouseout", (event) => {
    if (cogFlag && event.target.closest?.(OPENS_OPTIONS) === cogFlag.trigger && !cogFlag.trigger.contains(event.relatedTarget)) leaveCog();
  });
  /* A press or a scroll moves or replaces what it points at. */
  globalThis.document?.addEventListener?.("click", (event) => { if (!cogFlag?.node.contains(event.target)) dropCog(); }, true);
  globalThis.document?.addEventListener?.("scroll", dropCog, true);

  /* Shuts whatever hovers over the panel: a menu, a question or a tooltip. */
  function dismiss() {
    closeAsk?.();
    closeHoverPopup();
    for (const wrap of document.querySelectorAll(".ph-menu-open")) wrap.phClose?.();
  }

  return { flames, flame, dismiss, askName, el, tip, button, iconButton, menu, inlineForm, askRemove, confirmNearby, chooseNearby, toast, bubble, unsaid, flash, empty, timeAgo, makeSortable, armDrag, dragOut, formatPrice,
    facts, hoverPopup, closeHoverPopup, hushed, sparklineSvg, icon, tradeRoot, reveal,
  };
})();
