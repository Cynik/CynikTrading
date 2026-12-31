/* Scrolling behaviour of the panel's list: a folder, saved item or saved group
   whose title leaves the view keeps it docked at that edge, one that leaves
   entirely also folds up, and the list comes to rest with an item lined up
   under the titles. Each of them sets row.phSetOpen(open, quiet). */
(function () {
  const PH = (globalThis.PH ??= {});

  const MAX = 3; // titles shown at the top, the nearest ones; the foot has a stack
  /* Folders opened by hand, which scrolling never shuts. Kept for this browser
     tab, as opening a saved search loads the page again. */
  const MINE_KEY = "ph.openedByHand";
  const mine = () => new Set((sessionStorage.getItem(MINE_KEY) || "").split(",").filter(Boolean));
  function setMine(id, open) {
    const ids = mine();
    if (open === ids.has(id)) return;
    open ? ids.add(id) : ids.delete(id);
    sessionStorage.setItem(MINE_KEY, [...ids].join(","));
  }
  const FRAME = 9; // a folder's border and the padding inside it
  const BUSY = ".ph-menu-open, .ph-form, .ph-build-picker";

  function attach(root, body) {
    const { el } = PH.ui;
    const top = el("div", { class: "ph-dock ph-dock-top" });
    const bottom = el("div", { class: "ph-dock ph-dock-bottom" });
    /* With no scrollbar, a shadow at an edge says there is more past it. */
    const above_ = el("div", { class: "ph-shade ph-shade-top" });
    const below_ = el("div", { class: "ph-shade ph-shade-bottom" });
    /* Rows pass behind the drawer's handle, not out at its sides. */
    const foot = el("div", { class: "ph-foot" });
    root.append(above_, below_, foot, top, bottom);

    const seen = new Set(); // folders that have been in view
    const folded = new Map(); // folders scrolling closed, to open again on the way back; true for one left behind above the view
    const held = new Set(); // opened by hand, and not to be shut before they have been in view
    let reopenedAt = 0;
    let heading = 1; // 1 while going down the list, -1 while going up
    let reopening = false;
    let byUser = false;
    let settled = false;
    let idle;
    let frame;
    let shown = "";
    let ROW = 52; // what one docked title takes, gap included
    const EDGE = 7; // what shows of every card under another, in any pile
    const PILE = 5; // cards shown of a stack; the rest are counted or follow below
    /* What waits at the foot is a stack of cards: the next title in front, whole,
       and an edge of each one after it. On Builds, where the room is an item's,
       only edges show: the build's folders, its saved items and other builds'. */
    const piles = (row) => PH.panel.tab() === "builds"
      && (row.matches(".ph-build-section") || Boolean(row.parentElement?.matches(".ph-build-marks, .ph-other-marks")));
    const atFoot = (count) => (count < 1 ? 0
      : PH.panel.tab() === "builds" ? Math.min(count, PILE) * EDGE : ROW + (Math.min(count, PILE) - 1) * EDGE);
    const SNAP = 40; // this close either way, it is simply lined up
    const REACH = 0.65; // how far down the view the next one is still snapped to

    const folders = () => [...body.querySelectorAll(
      ".ph-folders > .ph-folder, .ph-saved-list > .ph-saved-row, .ph-saved-list > .ph-saved-group, .ph-sub, .ph-build-section.ph-folder")]
      /* Nothing inside a folder on its way shut gets a title, nor anything not
         drawn, such as the open build while the other builds are up. */
      /* A sub-folder inside a folder's own scroll has no title to dock. */
      .filter((row) => !row.closest("[data-closing]") && row.getClientRects().length
        && !row.parentElement.closest(".ph-capped"));
    const HEAD = ".ph-folder-head, .ph-saved-fold, .ph-saved-group-head";
    /* A saved card's title bar is inside its card; the others are direct. */
    const headOf = (row) => row.querySelector(
      `:scope > .ph-folder-head, :scope > .ph-saved-group-head, :scope > .ph-saved-body > .ph-saved-fold,
       :scope > .ph-saved-body > .ph-card > .ph-saved-fold`) ?? row.firstElementChild;
    const idOf = (row) => row.dataset.id ?? row.dataset.listingId ?? (row.dataset.sub && `sub-${row.dataset.sub}`);
    const named = (row, id) => idOf(row) === id || idOf(row) === `sub-${id}`;
    /* A title with none of what it holds in view is as good as shut, so what
       must be in view is its first item's title; a shut one, or a single
       item, only needs its own. */
    const MEMBERS = ":scope > .ph-folder-body > *, :scope > .ph-saved-group-members > *, :scope > .ph-build-section-body > *";
    const anchorOf = (row) => {
      /* The build's saved items wait under its folder, where their title is
         enough; their cards are reached by scrolling. */
      if (row.matches(".ph-build-section")) return headOf(row);
      let first = row.matches(".ph-folder, .ph-saved-group") && !isShut(row) && row.querySelector(MEMBERS);
      /* The adding row, or its form, comes first while it stands at the top. */
      const lead = first && row.querySelector(":scope > .ph-add-top > .ph-folder-add, :scope > .ph-folder-body > .ph-form-top");
      if (lead) return lead;
      /* A folder's searches come in one list: its first search is what counts. */
      if (first && first.matches(".ph-trades")) first = first.firstElementChild ?? first.nextElementSibling;
      if (!first || !first.offsetHeight) return headOf(row);
      return first.matches(".ph-saved-row, .ph-folder, .ph-saved-group") ? headOf(first) : first;
    };
    const isShut = (row) => (row.matches(".ph-folder") ? !row.querySelector(":scope > .ph-folder-body, :scope > .ph-build-section-body")
      : row.matches(".ph-saved-shut, .ph-saved-group-shut") || (row.matches(".ph-saved-group") && !row.querySelector(":scope > .ph-saved-group-members")));

    function measure() {
      const rows = folders();
      const whole = body.getBoundingClientRect();
      const bar = body.querySelector(".ph-backup:not(.ph-others-up)")?.getBoundingClientRect();
      let floor = bar ? Math.min(whole.bottom, bar.top) : whole.bottom;
      /* The tray's handle, held at an edge, takes that much of the view. */
      const lip = body.querySelector(":scope > .ph-tray-handle");
      const handle = lip?.getBoundingClientRect();
      const atTop = handle && handle.top <= whole.top + 2;
      const view = atTop ? { top: whole.top + handle.height, bottom: whole.bottom, height: whole.height - handle.height } : whole;
      /* Folders past the drawer dock under its lip, which is lifted over them,
         as the drawer's edge closes what is in it; with none, the titles that
         dock stand above the lip. */
      const past = lip && rows.some((row) => !lip.contains(row) && lip.compareDocumentPosition(row) & 4);
      if (handle && !atTop && !past && handle.bottom >= floor - 2) floor = handle.top;
      const boxes = rows.map((row) => row.getBoundingClientRect());
      const heads = rows.map((row) => headOf(row).getBoundingClientRect());
      const anchors = rows.map((row) => anchorOf(row).getBoundingClientRect());
      if (heads[0]?.height) ROW = Math.round(heads[0].height) + 8;
      /* A title docks once it starts to slide out of the place it would take;
         past a full dock, once the last docked title would cover its name.
         At the foot it also docks once the titles already there would cover it,
         all of them, or the next shut folder would rest hidden under them. */
      let above = 0;
      while (above < rows.length && heads[above].top < view.top + Math.min(above, MAX - 0.4) * ROW - 1) above++;
      let below = 0;
      let taken = 0; // the height of the titles docked at the foot so far
      let whole_ = false; // whether one of them stands in front
      while (below < rows.length - above && anchors[rows.length - 1 - below].bottom > floor - taken + 8) {
        const edge = whole_ || piles(rows[rows.length - 1 - below]);
        if (below < PILE) taken += edge ? EDGE : ROW;
        whole_ ||= !edge;
        below++;
      }
      /* Nothing docks over an open card: it shows in full, and the titles after
         it stay in their places. */
      if (below) {
        const first = rows.length - below;
        const edge = floor - taken;
        const covered = [...body.querySelectorAll(".ph-saved-carded:not(.ph-saved-shut)")].some((card) => {
          /* One of a docking title's own doesn't count: its title isn't in view. */
          if (rows.slice(first).some((row) => row.contains(card))) return false;
          const box = card.getBoundingClientRect();
          return box.top < floor && box.bottom > edge;
        });
        if (covered) below = 0;
      }
      return { rows, boxes, heads, view, floor, above, below, lip, past };
    }

    /* A copy of the folder's own title bar, so it looks as though it never
       left. Any press scrolls to the folder and opens it; a press on the pin or
       "…" then passes on to the real one. */
    function item(row, rows, { place = "", more = 0 } = {}) {
      const piled = Boolean(place);
      const head = headOf(row).cloneNode(true);
      head.querySelector(".ph-menu")?.remove();
      if (more) {
        const title = head.querySelector(".ph-folder-link") ?? head.querySelector(".ph-folder-toggle, .ph-saved-group-toggle") ?? head.lastElementChild;
        title?.after(el("span", { class: "ph-dock-more", text: `+${more} more` }));
      }
      head.querySelector(".ph-menu-open")?.classList.remove("ph-menu-open");
      const id = idOf(row);
      const card = head.matches(".ph-card-head") ? row.querySelector(".ph-card") : null;
      const kind = row.matches(".ph-folder") ? (row.matches(".ph-folder-built") ? "ph-folder ph-folder-built" : "ph-folder") : card ? "ph-saved-carded ph-dock-saved" : "ph-dock-saved";
      /* A title inside a padded row keeps that inset when docked. */
      let inset = null;
      if (!row.matches(".ph-folder")) {
        const outer = row.getBoundingClientRect();
        const inner = (card ?? headOf(row)).getBoundingClientRect();
        inset = `padding: 0 ${outer.right - inner.right}px 0 ${inner.left - outer.left}px`;
      }
      /* The copy wears the row's color, fill and font. */
      const worn = [...row.classList].filter((c) =>
        /^ph-(colored|styled-folder|two-tone|plain-built|faced|rows-|black-|font-)/.test(c)).join(" ");
      const group = row.matches(".ph-saved-group");
      /* Not where the row stands in a stack of its own. */
      const plain = el("div", { style: row.getAttribute("style") });
      for (const name of ["position", "top", "bottom", "margin-top", "z-index"]) plain.style.removeProperty(name);
      const dress = plain.getAttribute("style");
      const inner = group
        ? el("div", { class: `ph-saved-group ${worn}`, style: dress }, head)
        : card ? el("div", { class: "ph-card", style: card.getAttribute("style") }, head) : head;
      return el("div", {
        class: `${kind} ${group ? "" : worn} ph-dock-item${place && ` ${place}`}`,
        style: row.matches(".ph-folder") ? dress : inset,
        onclick: async (e) => {
          /* A press on the stack first spreads it, so there is something to pick. */
          if (piled && !bottom.classList.contains("ph-spread")) {
            bottom.classList.add("ph-spread");
            return schedule();
          }
          const part = [".ph-folder-icon", ".ph-menu-trigger", ".ph-find-open", ".ph-find-craft"].find((s) => e.target.closest(s));
          if (isShut(row) && row.matches(".ph-folder, .ph-saved-group")) setMine(id, true);
          await PH.scrollDock.show(id);
          if (!part) return;
          setTimeout(() => folders().find((f) => idOf(f) === id)?.querySelector(part)?.click(), 500);
        },
      }, inner);
    }

    /* What scrolling may shut: nothing on the Builds tab, whose sections are
       scrolled between freely, and nothing opened by hand. */
    const stays = (row) => PH.panel.tab() === "builds" || mine().has(idOf(row));

    /* A title showing with none of what it holds shuts, until scrolled to. */
    function shutEmpty() {
      if (Date.now() - reopenedAt < 700) return;
      const { rows, view, floor } = measure();
      if (!view.height) return;
      for (const row of rows) {
        if (!row.matches(".ph-folder, .ph-saved-group") || !row.phSetOpen || isShut(row) || stays(row)) continue;
        const anchor = anchorOf(row);
        if (anchor === headOf(row)) continue;
        const id = idOf(row);
        if (isOut(id)) continue;
        /* Mid-slide, what it holds is not yet where it will be. */
        if (row.getAnimations?.({ subtree: true }).some((a) => a.effect.getComputedTiming().endTime < 1000)) continue;
        if (anchor.getBoundingClientRect().bottom <= floor + 8) { held.delete(id); continue; }
        if (held.has(id) || headOf(row).getBoundingClientRect().top >= floor) continue;
        if (row.matches(BUSY) || row.querySelector(BUSY)) continue;
        row.phSetOpen(false, true);
        folded.set(id, false);
      }
    }

    /* Room past the end, so the last open item can come to the top as the
       others do. It is kept on the list itself, which outlasts a redraw, and
       left alone while anything is folding so the height doesn't bounce. */
    let later = 0;
    const tail = () => parseFloat(body.style.getPropertyValue("--ph-tail")) || 0;
    const openCards = () => [...body.querySelectorAll(".ph-saved-row:not(.ph-saved-shut) .ph-card")].filter((card) => card.offsetHeight);
    function roomFor(natural) {
      const last = openCards().pop();
      if (!last || natural <= body.clientHeight + SNAP) return 0;
      const want = last.getBoundingClientRect().top - top.getBoundingClientRect().bottom + body.scrollTop - restGap();
      return Math.max(0, Math.round(want + body.clientHeight - natural));
    }

    /* For a part about to slide shut, with the list laid out as it will end up:
       where the list will no longer reach as far down as it was scrolled, it
       travels back over the same time, so nothing snaps when the room past the
       end is taken in. */
    body.phGlide = (from, duration) => {
      const natural = body.scrollHeight - tail();
      const room = roomFor(natural);
      const to = Math.max(0, natural + room - body.clientHeight);
      if (from - to <= 1) return;
      /* The room it ends with is there from the start, or the shrinking list
         would pull the scroll short of where it is going and back again. */
      if (room > tail()) {
        body.classList.add("ph-tailed");
        body.style.setProperty("--ph-tail", `${room}px`);
      }
      let start;
      const step = (now) => {
        start ??= now;
        const done = Math.min(1, (now - start) / duration);
        body.scrollTop = from - (from - to) * (1 - (1 - done) ** 1.7);
        if (done < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };

    function makeRoom() {
      clearTimeout(later);
      if (body.querySelector("[data-closing]")
        || body.getAnimations?.({ subtree: true }).some((a) => a.playState === "running")) {
        later = setTimeout(makeRoom, 120);
        return;
      }
      const had = tail();
      const room = roomFor(body.scrollHeight - had);
      if (Math.abs(room - had) <= 1) return;
      body.classList.toggle("ph-tailed", room > 0);
      body.style.setProperty("--ph-tail", `${room}px`);
    }

    /* A folder with more in it than the view holds scrolls its own inside, so
       its title stays put, its adding row is pinned at the bottom of that
       scroll, and the shut folders under it stay in view, stacked as cards: the
       next in front, each later one tucked behind it. */
    const GAP = 15; // between folders, as the stylesheet has it
    const stacked = (count, height) => height + (Math.min(count, PILE) - 1) * EDGE;
    const LEAST = 220; // the inside never gets shorter than this
    const places = new Map(); // folder id -> where its inside was read to
    const known = new Map(); // folder id -> { count, last } as last drawn
    const fitted = new WeakSet();
    const CARDS = ".ph-folders > .ph-folder, .ph-saved-list > .ph-saved-group";
    const INSIDES = ".ph-folder:not(.ph-sub) > .ph-folder-body, .ph-saved-group > .ph-saved-group-members";
    const folderId = (inside) => inside.closest(".ph-folder, .ph-saved-group")?.dataset.id;
    /* A press on a stack first lets all its cards out; this is the folder they
       are out from under, until one is picked or they are put back. */
    let released = null; // { id, tab }
    /* A list with no folder of its own, as Ungrouped, has no id to be let out by. */
    const isOut = (id) => released !== null && released.id === id;
    const OTHERS = "others"; // the id of a stack under no folder
    let looseAt = -1e9; // the last wheel over let-out cards, which steps no folder
    const gapOf = (row) => parseFloat(getComputedStyle(row.parentElement).rowGap) || GAP;
    const ROOMLESS = 110; // less than this and the open folder is just its title
    body.addEventListener("scroll", (e) => {
      const inside = e.target;
      if (inside.classList?.contains("ph-capped")) places.set(folderId(inside), inside.scrollTop);
    }, { capture: true, passive: true });

    /* The stacked cards spread back out as scrolling opens room under them, the
       one nearest the front first, and close up again on the way back. */
    let cards = []; // the stack as last fitted, front first; the one let out, if any
    let aside = []; // on Builds, a second one: each list of folders has its own

    /* Let out, the cards sit at their usual gaps. Where there are more than fit,
       the ones scrolled past gather at the top and those to come at the foot. */
    function loose() {
      if (!cards.length) return;
      const tray = body.querySelector(".ph-backup:not(.ph-others-up)")?.offsetHeight ?? 0;
      const count = cards.length;
      const edge = (at) => Math.min(at, PILE - 1) * EDGE;
      cards.forEach((row, at) => {
        const above_ = top.offsetHeight + edge(at);
        const below_ = tray + 4 + edge(count - 1 - at);
        Object.assign(row.style, { marginTop: "0px", position: "sticky", top: `${above_}px`, bottom: `${below_}px` });
      });
      /* Where each would sit unstuck says which pile it is in: in the one passed
         the later card is in front, in the one to come the next is. */
      const gap = gapOf(cards[0]);
      const before = cards[0].previousElementSibling;
      let natural = before ? before.getBoundingClientRect().bottom + gap
        : cards[0].parentElement.getBoundingClientRect().top;
      cards.forEach((row, at) => {
        const box = row.getBoundingClientRect();
        const z = String(box.top > natural + 1 ? at + 1 : box.top < natural - 1 ? count - at : count + 1);
        if (row.style.zIndex !== z) row.style.zIndex = z;
        natural += box.height + gap;
      });
    }

    function spread() {
      if (released) loose();
      else tighten(cards);
      tighten(aside);
    }
    function tighten(cards) {
      if (cards.length < 2) return;
      const tray = body.querySelector(".ph-backup:not(.ph-others-up)")?.offsetHeight ?? 0;
      const front = cards[0].getBoundingClientRect();
      const height = cards[0].offsetHeight;
      const closed = front.top + stacked(cards.length, height);
      /* Only what scrolling has opened: at rest the stack stays closed. */
      let spare = Math.max(0, Math.min(body.scrollTop,
        Math.round(body.getBoundingClientRect().bottom - tray - 12 - closed)));
      const gap = gapOf(cards[0]);
      cards.forEach((row, at) => {
        if (!at) return;
        const cover = height + gap - EDGE;
        const share = Math.min(cover, spare);
        spare -= share;
        const margin = `${share - cover}px`;
        if (row.style.marginTop !== margin) row.style.marginTop = margin;
      });
    }
    body.addEventListener("scroll", spread, { passive: true });

    /* A spread pile closes again on moving on. */
    const closePile = () => {
      if (!bottom.classList.contains("ph-spread")) return;
      bottom.classList.remove("ph-spread");
      schedule();
    };
    body.addEventListener("scroll", closePile, { passive: true });
    globalThis.document?.addEventListener("click", (e) => { if (!bottom.contains(e.target)) closePile(); }, true);

    function restack() {
      if (!released) return;
      released = null;
      fit();
    }
    /* What on a card's title does its own work rather than opening it. */
    const OWN = "button:not(.ph-folder-toggle, .ph-saved-group-toggle), .ph-menu-wrap, .ph-menu";
    body.addEventListener("click", async (e) => {
      const row = e.target.closest?.(CARDS);
      /* The total is one of them only once the cards are out. */
      const mine = [cards, aside].find((set) => set.includes(row));
      const out = Boolean(released) && mine === cards;
      /* Folded for the other builds, one press takes the view back. */
      if (!row || !mine || mine.length < 2 || "away" in row.dataset || e.target.closest(OWN)
        || (out && e.target.closest(".ph-folder-total"))) return;
      e.preventDefault();
      e.stopPropagation();
      if (!out) {
        const inside = [...body.querySelectorAll(INSIDES)].filter((one) => one.classList.contains("ph-capped")
          && one.parentElement.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
        const apart = row.parentElement.matches(".ph-other-marks")
          && [...row.parentElement.children].every(isShut);
        if (!inside && !apart) return;
        released = { id: apart ? OTHERS : folderId(inside), tab: PH.panel.tab() };
        fit();
        return;
      }
      /* The one picked opens alone, and the rest stack again around it. */
      const id = row.dataset.id;
      released = null;
      if (PH.panel.tab() === "builds") {
        PH.bookmarks.showOnlyBuilt(id, [...row.parentElement.children].map((one) => one.dataset.id).filter(Boolean),
          row.parentElement.matches(".ph-other-marks"));
      } else if (row.matches(".ph-folder")) await PH.bookmarks.showOnly(id);
      else PH.saved.openOnly(id);
      held.add(id);
      folded.delete(id);
      PH.panel.refresh().then(() => PH.scrollDock.show(id));
    }, { capture: true });
    /* A press anywhere else puts them back; so does scrolling into the folder. */
    globalThis.document?.addEventListener("click", (e) => {
      /* A history pop-up opened from a card is that card's. */
      if (!released || e.target === body || e.target.closest?.(".ph-hover-popup")) return;
      const card = e.target.closest?.(CARDS);
      if (!card || !cards.includes(card)) restack();
    }, { capture: true });
    body.addEventListener("wheel", (e) => {
      if (!released) return;
      looseAt = e.timeStamp;
      if (e.target.closest?.(".ph-capped") || (e.deltaY < 0 && body.scrollTop <= 0)) restack();
    }, { passive: true });

    /* The pinned adding row covers what scrolls under it, painted as its part of
       the folder behind it so no band shows. */
    function matchGround(inside, folder, long) {
      const add = inside.querySelector(":scope > .ph-folder-add");
      if (!add) return;
      if (!long) {
        add.style.background = "";
        return;
      }
      const behind = getComputedStyle(folder);
      const left = Math.round(add.getBoundingClientRect().left - folder.getBoundingClientRect().left);
      add.style.background = behind.backgroundImage === "none" ? behind.backgroundColor
        : `${behind.backgroundImage} ${-left}px 0 / ${folder.offsetWidth}px 100%`;
    }

    function fit() {
      const tray = body.querySelector(".ph-backup:not(.ph-others-up)")?.offsetHeight ?? 0;
      const lip = body.querySelector(":scope > .ph-tray-handle");
      const shut = [...body.querySelectorAll(CARDS)];
      let stack = [];
      if (released && released.tab !== PH.panel.tab()) released = null;
      body.classList.toggle("ph-released", Boolean(released));
      for (const inside of body.querySelectorAll(INSIDES)) {
        const folder = inside.parentElement;
        const box = folder.closest(".ph-hung") ?? folder;
        const after = box === folder ? shut.slice(shut.indexOf(folder) + 1) : shut;
        /* A stack is of one list: other builds' folders are not under the open build's. */
        const end = after.findIndex((row) => !isShut(row) || row.parentElement !== after[0].parentElement
          || (box === folder && row.parentElement !== folder.parentElement));
        const under = end < 0 ? after : after.slice(0, end);
        const card = under[0]?.offsetHeight ?? 0;
        const pile = under.length ? gapOf(under[0]) + stacked(under.length, card) : 0;

        /* A search added at the end, as Register Search adds one, is shown. */
        const id = folderId(inside);
        const own = inside.querySelector(":scope > .ph-trades") ?? inside;
        const had = known.get(id);
        const now = { count: own.childElementCount, last: own.lastElementChild?.dataset.id };
        const added = Boolean(had) && now.count > had.count && now.last !== had.last;

        /* Mid-slide, its own or of a part inside it, the box isn't its own
           height, so it is left as it was. Animations without an end aren't
           slides. */
        const sliding = inside.getAnimations({ subtree: true })
          .some((a) => a.effect.getComputedTiming().endTime < 1000);
        if (box.getAnimations().length || sliding) {
          if (isOut(id) || (inside.classList.contains("ph-capped") && under.length > stack.length)) stack = under;
          continue;
        }
        known.set(id, now);
        /* The tray's bar is over the build's folder, and over the first of the list. */
        const above = box === folder ? Math.min(shut.indexOf(folder), MAX) : 0;
        const foot = tray + (lip && !above ? lip.offsetHeight : 0) + 12;
        /* Let out, the folder gives the cards what they need, down to its title. */
        if (isOut(id) && under.length) {
          stack = under;
          /* With the New folder button under them. */
          const add = body.querySelector(".ph-new-folder")?.offsetHeight ?? 0;
          const all = under.length * (card + gapOf(under[0])) + (add ? add + gapOf(under[0]) : 0);
          /* From where the folder stood when they were let out: what is above it
             in the view keeps its room. */
          released.top ??= Math.max(0, box.getBoundingClientRect().top - body.getBoundingClientRect().top);
          const left = Math.round(body.clientHeight - released.top - foot - all - (box.offsetHeight - inside.offsetHeight));
          const away = left < ROOMLESS;
          inside.classList.toggle("ph-folded-away", away);
          inside.classList.toggle("ph-capped", !away);
          inside.style.maxHeight = away ? "" : `${left}px`;
          matchGround(inside, folder, !away);
          if (!away && !fitted.has(inside)) {
            fitted.add(inside);
            inside.scrollTop = places.get(id) ?? 0;
          }
          continue;
        }
        /* Removing a class that isn't there still counts as a change to the
           watcher that calls this, which would then never stop. */
        if (inside.classList.contains("ph-folded-away")) inside.classList.remove("ph-folded-away");
        /* Titles docked over it take room too: those of the folders above, and
           those of any past the stack. */
        const beyond = after.length - under.length;
        const hung = folder.parentElement.matches(".ph-build-marks");
        const under_ = hung && body.querySelector(".ph-build-section > .ph-folder-head") ? ROW : 0;
        /* A build's folder sits under its equipment, so what is above it takes
           the room, not docked titles. */
        const over = hung ? folder.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop
          : above * ROW + atFoot(beyond);
        const room = body.clientHeight - foot - pile - over - under_ - (box.offsetHeight - inside.offsetHeight);
        const height = Math.max(LEAST, Math.round(room));
        /* Capping drops some padding, so a capped one needs more to spare
           before it is let go, or it would flip on every frame. */
        const slack = inside.classList.contains("ph-capped") ? 10 : 0;
        const long = inside.offsetHeight > 0 && inside.scrollHeight + slack > height + 1;
        const cap = long ? `${height}px` : "";
        if (inside.style.maxHeight !== cap) inside.style.maxHeight = cap;
        inside.classList.toggle("ph-capped", long);
        matchGround(inside, folder, long);
        if (!long) continue;
        if (under.length > stack.length) stack = under;
        /* A redrawn folder goes back where it was read to. */
        if (!added && fitted.has(inside)) continue;
        fitted.add(inside);
        const row = added ? own.lastElementChild : null;
        if (row) {
          const pinned = inside.querySelector(":scope > .ph-folder-add")?.offsetHeight ?? 0;
          inside.scrollTop += row.getBoundingClientRect().bottom - (inside.getBoundingClientRect().bottom - pinned - 4);
        } else inside.scrollTop = places.get(id) ?? 0;
        places.set(id, inside.scrollTop);
      }
      /* Other builds' folders on Builds stand as a stack of their own while shut. */
      const apart = shut.filter((row) => row.parentElement.matches(".ph-other-marks"));
      let second = [];
      if (apart.length > 1 && apart.every(isShut)) {
        if (stack.length && released?.id !== OTHERS) second = apart;
        else [stack, second] = [apart, stack];
      }
      if (released && !stack.length) {
        released = null;
        body.classList.remove("ph-released");
      }
      shut.forEach((row) => {
        const set = second.includes(row) ? second : stack;
        const at = set.indexOf(row);
        const out = released && set === stack && at >= 0;
        if (row.style.position && !out) {
          Object.assign(row.style, { position: "", top: "", bottom: "", marginTop: "" });
        }
        row.classList.toggle("ph-stacked", at > 0 && !out);
        const z = at < 0 ? "" : out ? row.style.zIndex : String(set.length - at);
        if (row.style.zIndex !== z) row.style.zIndex = z;
        row.classList.toggle("ph-in-stack", at >= 0);
        if (at < 1 && !out && row.style.marginTop) row.style.marginTop = "";
      });
      cards = stack;
      aside = second;
      spread();
    }

    /* For a part about to slide open, so it is measured at the height it keeps. */
    body.phFit = fit;

    /* A build's folder on Builds can run on under the foot: its adding row
       stands at its top while its own place is out of view. The folder is as
       tall either way, so moving the row doesn't move this line. */
    function raiseAdds(edge) {
      for (const add of body.querySelectorAll(".ph-build-marks > .ph-folder > .ph-folder-body > .ph-folder-add")) {
        const within = add.parentElement;
        const raised = within.classList.contains("ph-add-top");
        const hidden = within.getBoundingClientRect().bottom > edge + (raised ? -4 : 4);
        if (raised !== hidden) within.classList.toggle("ph-add-top", hidden);
      }
    }

    function update() {
      shutEmpty();
      fit();
      const { rows, boxes, heads, view, floor, above, below, lip, past } = measure();
      rows.forEach((row, i) => {
        if (boxes[i].bottom > view.top && boxes[i].top < floor) seen.add(idOf(row));
      });

      const upper = rows.slice(Math.max(0, above - MAX), above);
      /* What is inside a docked folder goes with it. */
      /* Stacked cards are on view as they are, with no docked copy over them. */
      const under = rows.slice(rows.length - below)
        .filter((row) => !(row.classList.contains("ph-in-stack") && heads[rows.indexOf(row)].bottom <= floor));
      const waiting = under.filter((row) => !under.some((other) => other !== row && other.contains(row)));
      const lower = waiting.slice(0, PILE);
      /* The title in front says how many are behind it; spread out, the last one
         says how many follow it. */
      const placed = lower.map((row, i) => {
        const last = i === lower.length - 1;
        if (piles(row)) return { place: "ph-piled", more: last ? waiting.length - lower.length : 0 };
        if (lower.length === 1) return {};
        return i ? { place: "ph-behind", more: last ? waiting.length - lower.length : 0 }
          : { place: "ph-front", more: waiting.length - 1 };
      });
      /* One whose title still shows above its docked copy gives way to it. */
      rows.forEach((row, i) => row.classList.toggle("ph-tucked", (lower.includes(row) && heads[i].top < floor)
        || (upper.includes(row) && isShut(row) && heads[i].bottom > view.top)));
      /* The colors count too: a new one changes neither class nor title. */
      const worn = (row) => ["--folder", "--folder-ink", "--row-a", "--row-b"]
        .map((name) => row.style.getPropertyValue(name)).join();
      const key = [upper, lower]
        .map((list) => list.map((row) => row.className + worn(row) + headOf(row).innerHTML).join("|"))
        .join("#") + waiting.length;
      if (key !== shown) {
        shown = key;
        top.replaceChildren(...upper.map((row) => item(row, rows)));
        bottom.replaceChildren(...lower.map((row, i) => item(row, rows, placed[i])));
      }

      const frameBox = root.getBoundingClientRect();
      const card = rows[0]?.getBoundingClientRect();
      for (const dock of [top, bottom]) {
        if (!card) break;
        dock.style.left = `${card.left - frameBox.left}px`;
        dock.style.width = `${card.width}px`;
      }
      /* As tall as the closed handle, which the drawer's root keeps. */
      foot.style.height = `${body.querySelector(".ph-backup:not(.ph-others-up)") ? frameBox.bottom - floor : 0}px`;
      /* 24px is the foot the lip is held over in the style sheet. */
      if (lip) lip.style.bottom = past && lower.length ? `${24 + bottom.offsetHeight}px` : "";
      top.style.top = `${view.top - frameBox.top}px`;
      bottom.style.top = `${floor - frameBox.top - bottom.offsetHeight}px`;

      /* Never over a title that is resting at the top, a folder's or an item's. */
      const line = view.top + top.offsetHeight;
      const items = [...body.querySelectorAll(".ph-saved-group-members > .ph-saved-row, .ph-folder-body > .ph-saved-row, .ph-trade")];
      const titled = [...rows, ...items].some((row) => {
        const box = headOf(row).getBoundingClientRect();
        return box.top >= line - 2 && box.top < line + 28;
      });
      above_.classList.toggle("ph-shade-on", body.scrollTop > 4 && !titled);
      for (const shade of [above_, below_]) {
        shade.style.left = `${body.offsetLeft}px`;
        shade.style.width = `${body.clientWidth}px`;
      }
      above_.style.top = `${view.top - frameBox.top + top.offsetHeight}px`;
      /* At both edges it stays inside the frame of the box it lies over, so the
         sides run on unbroken: the pinned title's, or else the box crossing
         that edge. */
      const inside = (shade, pinned, at) => {
        const box = pinned?.getBoundingClientRect() ?? boxes.find((one) => one.top < at && one.bottom > at);
        if (!box?.width) return;
        shade.style.left = `${box.left - frameBox.left + FRAME}px`;
        shade.style.width = `${box.width - 2 * FRAME}px`;
      };
      inside(above_, top.lastElementChild, view.top + top.offsetHeight + 1);
      /* The foot's shadow lies over whatever peeks out there, but never over an
         open card, which is read to its end. */
      const edge = floor - bottom.offsetHeight;
      below_.style.top = `${edge - frameBox.top - below_.offsetHeight}px`;
      raiseAdds(edge);
      inside(below_, bottom.firstElementChild, edge - 1);
      const reading = [...body.querySelectorAll(".ph-saved-carded:not(.ph-saved-shut)")].some((open) => {
        const box = open.getBoundingClientRect();
        return box.top < edge && box.bottom > edge - below_.offsetHeight;
      });
      /* Nor over bare ground: titles waiting at the foot can leave a gap above
         them, wider than the one between two boxes. */
      const under_ = [...rows.filter((row) => !row.classList.contains("ph-tucked")),
        ...body.querySelectorAll(".ph-item-box, .ph-find, .ph-hung, .ph-new-folder")].some((node) => {
        const box = node.getBoundingClientRect();
        return box.height > 0 && box.top < edge - 2 && box.bottom > edge - 14;
      });
      below_.classList.toggle("ph-shade-on", under_ && !reading && body.scrollHeight - body.clientHeight - body.scrollTop > 4);
      /* After the titles are placed, which the resting line hangs from. */
      makeRoom();
    }

    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };

    /* Whether the list would still reach down to where it is with `row` shut.
       If not, shutting it would throw the list back up. */
    function reaches(row) {
      const natural = body.scrollHeight - tail();
      if (body.scrollTop + body.clientHeight <= natural + 2) return true;
      if (natural - (row.offsetHeight - headOf(row).offsetHeight) <= body.clientHeight + SNAP) return false;
      const last = openCards().filter((card) => !row.contains(card)).pop();
      return Boolean(last && row.compareDocumentPosition(last) & 4
        && last.getBoundingClientRect().top >= top.getBoundingClientRect().bottom + restGap() - 1);
    }

    /* Collapses open folders that have scrolled out of view. Those above take
       height away from over the view, so the scroll position moves with it. */
    function fold() {
      const { rows, view, floor, above, below } = measure();
      const covered = (count) => Math.min(count, MAX) * ROW + 2; // at the top
      rows.forEach((row, i) => {
        /* Only once nothing of it shows: a docked title alone isn't enough. */
        const box = row.getBoundingClientRect();
        const over = i < above && box.bottom <= view.top + covered(above);
        const under = i >= rows.length - below && box.top >= floor - atFoot(below) - 2;
        /* Only what has been left behind folds. */
        if (!(over && heading > 0) && !(under && heading < 0)) return;
        const id = idOf(row);
        if (isOut(id) || !row.phSetOpen || !seen.has(id) || isShut(row) || stays(row)) return;
        if (row.matches(BUSY) || row.querySelector(BUSY)) return;
        if (over && !reaches(row)) return;
        const height = row.offsetHeight;
        const at = body.scrollTop;
        row.phSetOpen?.(false, true);
        folded.set(id, over);
        if (over) body.scrollTop = at - (height - row.offsetHeight);
        seen.delete(id);
        const all = root.querySelector(".ph-expand-all");
        if (all) all.textContent = "Expand all";
      });
    }

    /* Opens the nearest folder scrolling closed, in the direction of travel.
       One above the view opens without moving what is on screen. */
    async function reopen() {
      if (reopening || !folded.size || PH.panel.tab() === "builds") return;
      const view = body.getBoundingClientRect();
      const closed = folders().filter((row) => folded.has(idOf(row)));
      const near = heading < 0
        ? closed.filter((row) => row.getBoundingClientRect().top < view.bottom - ROW * 2).pop()
        /* Going down, only one ahead, in the lower half: one just left behind
           at the top would open again and push the list back. */
        : closed.find((row) => row.getBoundingClientRect().top > view.top + view.height / 2);
      if (!near) return;
      const box = near.getBoundingClientRect();
      /* Not until it is about to come back into sight. A fast scroll can also
         carry it well inside the view, so anywhere in there counts. */
      if (heading < 0 && box.bottom < view.top - ROW) return;
      if (heading > 0 && box.top > view.bottom + ROW) return;
      /* Nor one that would still have nothing to show where it is. */
      const drawer = body.querySelector(".ph-backup:not(.ph-others-up)")?.getBoundingClientRect();
      const floor = drawer ? Math.min(view.bottom, drawer.top) : view.bottom;
      if (near.matches(".ph-folder, .ph-saved-group") && headOf(near).getBoundingClientRect().bottom + ROW * 2 > floor) return;
      reopening = true;
      reopenedAt = Date.now();
      const over = box.top < view.top - 4;
      const height = near.offsetHeight;
      const at = body.scrollTop;
      folded.delete(idOf(near));
      seen.delete(idOf(near));
      await near.phSetOpen?.(true, true);
      if (over) body.scrollTop = at + (near.offsetHeight - height);
      /* There may be more than one to open after a long jump. */
      setTimeout(() => { reopening = false; reopen(); }, 200);
    }

    /* How far under its folder's title the first thing in it sits. Everything
       comes to rest that far under the titles pinned at the top. */
    function restGap() {
      for (const list of body.querySelectorAll(".ph-saved-group-members, .ph-folder-body")) {
        const head = list.previousElementSibling;
        const first = list.firstElementChild;
        if (!head || !first?.offsetHeight) continue;
        const gap = (first.querySelector(".ph-card") ?? first).getBoundingClientRect().top - head.getBoundingClientRect().bottom;
        return Math.min(Math.max(gap, 4), 24);
      }
      return 8;
    }

    /* Where the scroll stops, the next item or title comes to the top, always
       onward in the direction of travel so a scroll is never undone. One that
       is still low in the view waits: what is above it is being read. */
    function settle() {
      if (body.scrollTop < 8 || body.scrollTop + body.clientHeight > body.scrollHeight - 2) return;
      /* The pinned titles sit below the tray's bar, so measure from their foot. */
      const under = top.getBoundingClientRect().bottom;
      const room = body.clientHeight - (under - body.getBoundingClientRect().top);
      const gap = restGap();
      const offs = [];
      for (const node of body.querySelectorAll(".ph-folder-head, .ph-trade, .ph-saved-group-head, .ph-saved-row, .ph-build-item")) {
        /* What scrolls inside a folder's own list doesn't line the panel up. */
        if (node.closest(".ph-capped")) continue;
        const title = node.matches(".ph-folder-head, .ph-saved-group-head");
        const box = (node.querySelector(":scope .ph-card") ?? node).getBoundingClientRect();
        if (box.height) offs.push(box.top - under - (title ? 4 : gap));
      }
      offs.sort((a, b) => a - b);
      /* All but there already. */
      let by = offs.find((off) => Math.abs(off) <= SNAP && (off * heading >= 0 || Math.abs(off) <= 4));
      if (by === undefined) {
        const next = offs.find((off) => off > 0);
        if (next === undefined || next > room * REACH) return;
        /* Going up, the way on is back to the top of the one coming into view. */
        by = heading < 0 ? offs.filter((off) => off < 0).pop() : next;
        if (by === undefined || -by > room) return;
      }
      if (Math.abs(by) < 1) return;
      settled = true;
      body.scrollBy({ top: by, behavior: "smooth" });
    }

    /* For going to a folder from elsewhere in the panel. Rows above can still
       be arriving, so it lines up again once they have. */
    /* Opened by a step, so not shut again before it has been in view. */
    PH.scrollDock.keep = (id) => {
      held.add(id);
      folded.delete(id);
    };

    PH.scrollDock.show = async (id) => {
      if (await showInside(id)) return;
      const go = () => jump(id, folders().findIndex((row) => named(row, id)));
      await go();
      setTimeout(go, 500);
    };

    /* Brings the whole of a folder just opened into view, clear of the titles
       docked above and below it, as far as its own title allows. */
    let revealing = [];
    PH.scrollDock.reveal = (id) => {
      revealing.forEach(clearTimeout);
      const go = () => {
        const rows = folders();
        const index = rows.findIndex((row) => named(row, id));
        if (index < 0) return;
        const view = body.getBoundingClientRect();
        const bar = body.querySelector(".ph-backup:not(.ph-others-up)")?.getBoundingClientRect();
        const floor = (bar ? Math.min(view.bottom, bar.top) : view.bottom) - atFoot(rows.length - 1 - index);
        const box = rows[index].getBoundingClientRect();
        const hidden = box.bottom + 4 - floor;
        const room = box.top - view.top - Math.min(index, MAX) * ROW - 4;
        if (hidden <= 0 || room <= 0) return;
        byUser = false;
        heading = 1;
        body.scrollBy({ top: Math.min(hidden, room), behavior: "smooth" });
      };
      /* Again once rows above that folded on the way have settled, and once
         more for a folder slow to be drawn, unless the list was scrolled since. */
      let scrolled = false;
      body.addEventListener("wheel", () => { scrolled = true; }, { once: true, passive: true });
      revealing = [220, 600, 1200].map((wait) => setTimeout(() => { if (!scrolled) go(); }, wait));
    };

    async function showInside(id) {
      const find = () => [...body.querySelectorAll(".ph-sub")].find((row) => named(row, id));
      let row = find();
      if (!row) return false;
      if (isShut(row)) await row.phSetOpen?.(true);
      /* Capped and back at its old place first, so neither undoes this. */
      fit();
      row = find();
      const inside = row?.closest(".ph-capped");
      if (!inside) return false;
      const edge = measure().floor - bottom.offsetHeight;
      raiseAdds(edge);
      const view = inside.getBoundingClientRect();
      const pinned = inside.querySelector(":scope > .ph-folder-add")?.offsetHeight ?? 0;
      /* The adding row covers the foot, or the top while it stands there. */
      const raised = inside.classList.contains("ph-add-top");
      const from = view.top + (raised ? pinned : 0);
      const to = raised ? Math.min(view.bottom, edge) : view.bottom - pinned;
      const box = row.getBoundingClientRect();
      const by = box.top < from ? box.top - from
        : Math.max(0, Math.min(box.bottom - (to - 4), box.top - from));
      if (by) inside.scrollBy({ top: by, behavior: "smooth" });
      places.set(folderId(inside), inside.scrollTop + by);
      return true;
    }

    async function jump(id, index) {
      const find = () => folders().find((row) => named(row, id));
      let row = find();
      if (!row) return;
      if (isShut(row)) await (row.phSetOpen ?? row.phOpen)?.(true);
      row = find();
      if (!row) return;
      folded.delete(id);
      byUser = false;
      const offset = row.getBoundingClientRect().top - body.getBoundingClientRect().top;
      heading = Math.sign(offset) || heading;
      /* Below the tray's bar too, which stays at the top. */
      const bar = body.querySelector(":scope > .ph-tray-handle")?.offsetHeight ?? 0;
      body.scrollBy({ top: offset - bar - Math.min(index, MAX) * ROW - 4, behavior: "smooth" });
    }

    const touched = () => { byUser = true; settled = false; };
    /* For a scroll another part of the panel makes to a place of its own. */
    PH.scrollDock.own = () => { byUser = false; };
    for (const type of ["wheel", "pointerdown", "keydown", "touchstart"]) {
      body.addEventListener(type, touched, { passive: true });
    }
    /* The wheel still scrolls the list while over a docked title. */
    for (const dock of [top, bottom]) {
      dock.addEventListener("wheel", (e) => { touched(); body.scrollBy({ top: e.deltaY }); }, { passive: true });
    }

    /* The wheel says which way even when there is nothing left to scroll. */
    /* A wheel that a folder's own list can still take is the list's. */
    const inList = (e) => {
      const list = e.target.closest?.(".ph-capped");
      if (!list) return false;
      return e.deltaY > 0 ? list.scrollTop + list.clientHeight < list.scrollHeight - 1 : list.scrollTop > 0;
    };
    const wheeled = (e) => {
      if (!e.deltaY || inList(e)) return;
      heading = Math.sign(e.deltaY);
      reopen();
    };
    for (const node of [body, top, bottom]) node.addEventListener("wheel", wheeled, { passive: true });

    /* What a hard scroll steps through, top to bottom: the build's folder
       under the nameplate, then each folder or group of the list. */
    function sections() {
      const handle = () => body.querySelector(":scope > .ph-tray-handle:not(.ph-tray-bare)");
      const isHung = () => Boolean(body.querySelector(":scope > .ph-hung:not([data-closing])"));
      const hung = (isHung() || handle()) && {
        open: isHung(),
        part: () => body.querySelector(":scope > .ph-hung:not([data-closing])"),
        /* Slid shut it is still on the page, and still set open. */
        set: async (open) => {
          const there = body.querySelector(":scope > .ph-hung");
          if (open ? !isHung() : there) await PH.builds.flipTray(open);
        },
        show: () => body.scrollTo({ top: 0, behavior: "smooth" }),
      };
      const rows = folders().filter((row) => row.matches(".ph-folders > .ph-folder, .ph-saved-list > .ph-saved-group"));
      return [hung, ...rows.map((row) => {
        const id = idOf(row);
        const find = () => folders().find((one) => idOf(one) === id);
        return {
          open: !isShut(row),
          part: () => find()?.querySelector(":scope > .ph-folder-body, :scope > .ph-saved-group-members"),
          set: async (open) => {
            folded.delete(id);
            if (open) held.add(id);
            const now = find();
            if (!now || isShut(now) !== open) return;
            /* A step's doing, so scrolling may shut it again. */
            setMine(id, false);
            await now.phSetOpen?.(open);
          },
          show: () => PH.scrollDock.show(id),
        };
      })].filter(Boolean);
    }

    /* One step shuts the topmost open one and opens or shows its neighbor, the
       two sliding together. */
    /* A step opens all there is to see, sub-folders too. */
    async function openSubs(part) {
      const shut = [...(part?.querySelectorAll(".ph-sub > .ph-folder-head:not(.ph-open)") ?? [])];
      if (!shut.length) return false;
      for (const { dataset: { id, sub } } of shut.map((head) => head.parentElement)) {
        PH.bookmarks.setExpanded(sub ? `saved:${sub}` : id, true);
      }
      await PH.panel.refresh();
      return true;
    }
    async function step(way) {
      const list = sections();
      /* The topmost open one still in view: one opened by hand can be open far
         above it. With none in view, the nearest above. */
      const line = body.getBoundingClientRect().top + 1;
      const seenAt = list.findIndex((section) => section.open && (section.part()?.getBoundingClientRect().bottom ?? 0) > line);
      const at = seenAt >= 0 ? seenAt : list.findLastIndex((section) => section.open);
      const next = at < 0 ? (way > 0 ? list[0] : null) : list[at + way];
      /* With the last one open the end is already in view; stepping from an
         open one far above would throw the list back up. */
      if (!next || (way > 0 && list[list.length - 1].open)) return;
      reopenedAt = Date.now();
      /* Longer than any step takes; cut to the delay once it is over. */
      hold(2000);
      /* The opening one is drawn first; both then move in the same frame. */
      await next.set(true);
      let fresh = sections()[list.indexOf(next)];
      if (fresh && await openSubs(fresh.part())) fresh = sections()[list.indexOf(next)];
      if (!fresh) return hold(STEP_REST);
      const closing = at < 0 ? null : sections()[at];
      PH.unfold.grow(fresh.part());
      if (closing) {
        const part = closing.part();
        await PH.unfold.shut(part);
        await closing.set(false);
        /* A Saved folder's items stay on the page, so they are let go of, or
           they would open again at no height. */
        PH.unfold.release(part);
      }
      reopenedAt = Date.now();
      sections()[list.indexOf(next)]?.show();
      hold(STEP_REST);
    }

    /* Scrolling on past either end, by about two notches of a wheel, takes
       that step. The Builds tab has steps of its own. */
    let past = 0;
    let last = 0;
    const overscroll = (e) => {
      const down = e.deltaY > 0;
      const atEnd = down
        ? body.scrollTop + body.clientHeight >= body.scrollHeight - 2
        : body.scrollTop <= 1;
      if (PH.panel.tab() === "builds" || released || e.timeStamp - looseAt < 500 || !e.deltaY || !atEnd || !freshPush()) { past = 0; return; }
      /* A pause or a change of direction starts the count again. */
      if (e.timeStamp - last > 600 || (past > 0) !== down) past = 0;
      last = e.timeStamp;
      past += e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      if (Math.abs(past) < 200) return;
      past = 0;
      step(down ? 1 : -1);
    };
    for (const node of [body, top, bottom]) node.addEventListener("wheel", overscroll, { passive: true });
    /* A tray with nothing in it, showing, goes up on the way down the list. */
    body.addEventListener("wheel", (e) => {
      if (e.deltaY > 0 && freshPush()) PH.builds.tuckTray?.(true);
    }, { passive: true });
    /* One the user opens or shuts is theirs from then on. */
    body.addEventListener("click", (e) => {
      /* A title's own buttons and menu move nothing. */
      const sub = e.target.closest(HEAD) && !e.target.closest("button:not(.ph-folder-toggle), .ph-menu-wrap, .ph-menu")
        && e.target.closest(".ph-sub");
      /* The list is redrawn and slides open first, so it is tried again. */
      if (sub) for (const wait of [300, 650, 1100]) setTimeout(() => showInside(idOf(sub)), wait);
      const row = e.target.closest(HEAD) && folders().find((one) => one.contains(e.target));
      if (!row) return;
      folded.delete(idOf(row));
      held.add(idOf(row));
      PH.scrollDock.reveal(idOf(row));
    });

    body.addEventListener("scroll", () => {
      /* The direction comes from the wheel alone: folding and reopening move
         the position too, and would read as a change of course. */
      reopen();
      schedule();
      clearTimeout(idle);
      idle = setTimeout(() => {
        fold();
        update();
        if (byUser && !settled && !body.querySelector(BUSY)) settle();
      }, 160);
    }, { passive: true });
    new ResizeObserver(schedule).observe(body);
    /* Measured while a tab slides in, the places are off until it lands. */
    body.addEventListener("animationend", schedule);
    body.addEventListener("ph-settled", schedule);
    new MutationObserver(schedule).observe(body, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["class"],
    });
  }

  /* The wheel does nothing while a hard scroll's step plays, and briefly
     after, so the rest of a flick can't run past what has just opened. */
  const STEP_REST = 500;
  let heldUntil = 0;
  /* A flick is one run of the wheel one way, ended by a pause. The wheel
     scrolls whatever under the pointer can still move; only a fresh flick that
     finds nothing to scroll may take a step, so reaching an end stops there and
     a further push steps. A flick that has stepped is spent too. */
  const FLICK_GAP = 400;
  let flick = { at: -1e9, way: 0, spent: false };
  const hold = (ms) => { heldUntil = performance.now() + ms; flick.spent = true; };
  const canScroll = (from, way) => {
    for (let node = from; node && node !== document.body; node = node.parentElement) {
      const room = way < 0 ? node.scrollTop : node.scrollHeight - node.clientHeight - node.scrollTop;
      if (room > 1 && /auto|scroll/.test(getComputedStyle(node).overflowY)) return true;
    }
    return false;
  };
  globalThis.document?.addEventListener("wheel", (e) => {
    if (!e.deltaY || !e.target.closest?.("#ph-panel, .ph-dock")) return;
    const way = Math.sign(e.deltaY);
    if (e.timeStamp - flick.at > FLICK_GAP || flick.way !== way) flick = { at: e.timeStamp, way, spent: false };
    flick.at = e.timeStamp;
    /* What is docked over the list scrolls the list. */
    const from = e.target.closest(".ph-dock") ? document.querySelector("#ph-panel .ph-body") : e.target;
    if (canScroll(from, way)) flick.spent = true;
  }, { capture: true, passive: true });
  const freshPush = () => !flick.spent;
  globalThis.document?.addEventListener("wheel", (e) => {
    if (performance.now() >= heldUntil || !e.target.closest?.("#ph-panel .ph-body, .ph-dock")) return;
    e.preventDefault();
    e.stopPropagation();
  }, { capture: true, passive: false });

  PH.scrollDock = { attach, hold, fresh: freshPush, mine: setMine };
})();
