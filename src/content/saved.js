/* =========================================================================
   saved.js — the Saved tab, and the capture button on result rows.
   =========================================================================
   Replaced History in v0.3. A saved listing is a manually-captured snapshot
   of one specific trade offer — item, price, seller, the mods that were
   rolled on it — not live data. The listing may already be sold by the time
   you look at it again, so it keeps the league it was found in, the same way
   a history entry used to: it's a record of a past moment, not a reusable
   search like a bookmark.

   Capture selectors, verified 2026-08 against a real result row's outerHTML
   (a unique item; a rare/magic/normal row may not match every part of this,
   which is why every read below tolerates coming back empty):

     .item-popup__header-line              one <div> per line of the item's
                                            name (unique flavour name + base
                                            type are two separate lines;
                                            joined with a space)
     .item-mod [data-field^="stat."]       one element per rolled mod (both
                                            .item-mod--implicit and
                                            .item-mod--explicit), its
                                            .textContent is the mod's own
                                            rendered text with the rolled
                                            value already substituted in
     [data-field="indexed"] .profile-link a   the seller's account name
     [data-field="indexed"] small          "listed 5 minutes ago" — relative
                                            text only, verified 2026-08; GGG
                                            never puts a real timestamp
                                            anywhere on the row, so
                                            parseListedAgo below can only be
                                            as precise as this text's own
                                            unit (to the minute/hour/day,
                                            never the second)
     .details .btns                        the button cluster we add our
                                            save button to (same spot the
                                            old pinned.js used for 📌)
     .icon img                             the item's own artwork — verified
                                            2026-08 against a real row's
                                            outerHTML (a Starforge, shown
                                            with its shaper-item background
                                            frame). Just the plain art via
                                            .src; the frame/glow background
                                            some rows also carry (shaper,
                                            elder, synthesised, ...) is a
                                            separate inline style on the same
                                            <img> that isn't captured — a
                                            nice-to-have, not what was asked
                                            for.
     div.row[data-id]                      the row's own data-id is GGG's
                                            own id for this specific listing
                                            (a long stable hash, not a
                                            client-side index — verified
                                            2026-08 against a real search's
                                            outerHTML, several rows in the
                                            same result set each with their
                                            own distinct value). Captured as
                                            sourceId so a re-run of the same
                                            search can tell "already saved"
                                            apart from "not yet" — see
                                            syncSaveButtons.
     .item-popup__content span             an unidentified item hides its
                                            explicit/rolled affixes (its
                                            implicit(s), if any, still show)
                                            — one of these spans' trimmed
                                            .textContent is exactly
                                            "Unidentified" where the hidden
                                            affixes would otherwise be
                                            (verified 2026-08 against a real
                                            unidentified unique's outerHTML).
                                            Matched by exact text, not the
                                            ".lc" class or inline color it
                                            happens to carry here, since
                                            .lc is used all over this popup
                                            for unrelated text — see
                                            isUnidentified below.
     .item-popup (class list)              item-popup--<rarity> — "unique"
                                            and "currency" verified 2026-08
                                            against real rows, "magic" the
                                            same way against a real magic
                                            item; "rare"/"normal" inferred
                                            from that pattern, not
                                            independently seen — see
                                            itemRarity below.
     .item-popup__content *                unmatched by any of the above —
                                            a corrupted item shows a plain
                                            "Corrupted" line where the
                                            "Unidentified" line would
                                            otherwise be, but which tag
                                            carries it hasn't been confirmed
                                            against a real corrupted row yet
                                            (only seen drawn on the trade
                                            site itself). isCorrupted below matches
                                            by exact trimmed text over every
                                            descendant rather than guessing
                                            a tag, so it still works whatever
                                            the real element turns out to
                                            be — though that element is not
                                            confirmed.

   Price reuses PH.prices.readRowPrice — see the note at the top of
   prices.js for that selector.

   Each modifier keeps the trade site's own stat id as well as its text:

     .item-mod [data-field^="stat."]  (attribute, not just its text this
                                       time) — e.g. "stat.explicit.stat_
                                       1509134228"; GGG's search API wants
                                       that same string minus the leading
                                       "stat." (verified 2026-08 against
                                       PoE-Overlay-Community-Fork's own
                                       doc/poe/api_trade_search_request.json
                                       fixture, which pairs an identical-
                                       shaped id with a real search request)
   PoE1 only for now — PoE2's trade API isn't verified to have the same
   request shape, so it's gated off rather than guessed at.
   ========================================================================= */

window.PH = window.PH || {};

PH.saved = (() => {
  const { el, button, empty, timeAgo, toast, formatPrice, menu, inlineForm, makeSortable } = PH.ui;

  const ROW = ".resultset > div.row[data-id]";
  const MARK = "ph-savable";

  /* Which groups are collapsed — UI state, so it lives in localStorage,
     same pattern (and same "store the exception, default the rest open"
     shape) as Bookmarks' own folder-expanded set. Keyed by entry.id,
     which works for both a real manual group's id and an automatic
     group's deterministic `auto:<key>` id (see buildGroups) — an
     automatic group can lose and re-gain its 2nd member across renders
     as you filter/search, so remembering it by that same stable key
     means a collapse choice survives that instead of forgetting itself
     the moment the group's own identity ever changes. */
  const GROUP_COLLAPSE_KEY = "ph-collapsed-saved-groups";
  const collapsedGroups = () => new Set((localStorage.getItem(GROUP_COLLAPSE_KEY) || "").split(",").filter(Boolean));
  function setGroupCollapsed(id, collapsed) {
    const set = collapsedGroups();
    collapsed ? set.add(id) : set.delete(id);
    localStorage.setItem(GROUP_COLLAPSE_KEY, [...set].join(","));
  }

  /* Opens one group and shuts the others, and the build's folder with them. */
  function openOnly(id) {
    for (const other of document.querySelectorAll("#ph-panel .ph-saved-list > .ph-saved-group")) {
      setGroupCollapsed(other.dataset.id, other.dataset.id !== id);
      PH.scrollDock.mine(other.dataset.id, false);
    }
    setGroupCollapsed(id, false);
    PH.scrollDock.mine(id, true);
    PH.builds.setTray(false);
  }

  /* Items folded down to their title bar, open unless listed here. */
  const SHUT_KEY = "ph-shut-saved-items";
  const shutItems = () => new Set((localStorage.getItem(SHUT_KEY) || "").split(",").filter(Boolean));
  function setShut(ids, shut) {
    const set = shutItems();
    for (const id of ids) shut ? set.add(id) : set.delete(id);
    localStorage.setItem(SHUT_KEY, [...set].join(","));
  }

  /* A group's button opens all its items, or folds them once all are open. */
  function labelFold(button, ids) {
    const shut = shutItems();
    const open = ids.every((id) => !shut.has(id));
    button.textContent = open ? "−" : "+";
    const hint = open ? "Collapse all items" : "Expand all items";
    PH.ui.tip(button, hint);
    button.setAttribute("aria-label", hint);
  }

  /* The button on a folder of saved items, wherever it is drawn. */
  function foldButton(ids, opening) {
    const node = PH.ui.iconButton("", {
      onClick: () => {
        const shut = shutItems();
        const open = ids.every((id) => !shut.has(id));
        setShut(ids, open);
        if (!open) opening?.();
        PH.panel.refresh();
      },
    });
    node.classList.add("ph-saved-group-fold");
    labelFold(node, ids);
    node.ids = ids;
    return node;
  }

  /* The chaos-equivalent of a listing's own latest price, for sorting —
     null for a listing with no priceHistory (pre-history listings that
     only ever got a plain price string) or a divine price with no rate
     loaded yet; priceComparator puts those last
     regardless of direction, never guessing where they'd land. */
  function listingChaosPrice(listing) {
    const latest = (listing.priceHistory ?? []).at(-1);
    return latest ? PH.prices.toChaosEquivalent(latest) : null;
  }

  /* ------------------------------------------------------------- grouping ---- */
  /*
     Listings that are "the same kind of thing" collapse into one group in
     the list — automatically for a shared title (currency, gems, corpses,
     ... anything with a real, stable, non-randomized name), by icon for
     uniques (see autoGroupKey — a unique's own artwork is fixed regardless
     of which specific roll or identified state it's in, the closest thing
     to "the API exposing which unique this is" actually available), and by
     rarity + item category (e.g. "Rare Boots", "Magic Amulet") for
     magic/rare/normal gear — any two rares of the same slot are considered
     comparable, not just two rolls of the exact same base. Matching
     magic/rare listings by exact base type (by icon URL or text) is both
     unreliable and too narrow: the group is "all Rare Boots together", not
     "only boots that share one exact base." Manual
     grouping (dragging one listing onto another — see
     wireGroupDrag/groupListings) always takes priority over whatever an
     item would've auto-grouped into. A group of one item never renders as
     a group — see buildGroups — so auto-grouping is invisible until a
     second matching item shows up, and dragging two items together is
     what makes a manual group exist at all.

     A group's own label is always a pure function of whichever key put
     its members together — "Rare Boots" for the rarity+category key, an
     identified member's own title for a unique's icon key, the shared
     title for a title key — never recomputed from *which* members happen
     to be in the group beyond that. This is deliberate, per an explicit
     ask: a group's name is only ever decided once, when it's created (see
     autoGroupLabel/nameForNewGroup), and never re-managed after that even
     if a later member doesn't itself match the label — true by
     construction for auto-groups (every member already shares the exact
     key that produced the label), and for a manual group because nothing
     here ever touches its title after creation except an explicit
     "Rename folder". */

  /* The item's own defining category word — "Boots", "Amulet", "Sword",
     ... — taken as the last word of type (or title, for a listing saved
     before type existed separately). PoE's own item-naming convention
     appends every affix word *before* the base type's own name, never
     inside or after it, so this stays reliable even for a magic/rare
     item's single header line mixing rolled affix words in ahead of the
     real base ("Weaponmaster's Infernal Sword" ends in "Sword" same as a
     plain "Infernal Sword" would) — three differently-named rare boots, for example
     ("Cataclysm Road Wyvernscale Boots", "Glyph Span Dragonscale Boots",
     "Havoc March Murder Boots"), all reduce to "Boots".
     Most equipment slots follow this pattern (Boots/Gloves/Helmet/Amulet/
     Ring/Belt/Quiver/Shield/Sword/Axe/Bow/...); body armour bases are a
     known exception (e.g. "Vaal Regalia" doesn't end in a category word
     at all) — those just group by whatever their own last word actually
     is, which still reliably reunites multiple listings of that *exact*
     base with each other, just under a more specific-looking label than
     "Body Armour" would be, rather than failing to group at all. null if
     there's no type/title text to work with. */
  function itemCategory(listing) {
    const text = listing.type || listing.title || "";
    /* A magic item's name can end in its suffix, after the base. */
    const words = (listing.rarity === "magic" ? text.replace(/ of .*$/, "") : text).trim().split(/\s+/).filter(Boolean);
    return words.length ? words[words.length - 1] : null;
  }

  const rarityLabel = (rarity) => (rarity ? rarity[0].toUpperCase() + rarity.slice(1) : "");

  /* The grouping key for automatic (non-dragged) grouping — see the
     section note above for the reasoning behind each branch. null (never
     auto-grouped) if the listing has nothing usable to key by, realistic
     for a listing saved before rarity/type/title existed. */
  function autoGroupKey(listing) {
    if (listing.rarity === "unique") {
      /* A unique's artwork is its own, so it keys copies not yet identified;
         one listed without artwork goes by its name. */
      if (listing.icon) return `icon:${listing.icon}`;
      return listing.title ? `title:${listing.title}` : null;
    }
    if (listing.rarity === "magic" || listing.rarity === "rare" || listing.rarity === "normal") {
      const category = itemCategory(listing);
      return category ? `cat:${listing.rarity}:${category.toLowerCase()}` : null;
    }
    return listing.title ? `title:${listing.title}` : null;
  }

  /* The header text for a group of listings — see the section note above
     for why this never looks past members[0] (every member already
     shares whatever key grouped them together, so there's nothing more
     specific to learn from the rest). A unique group prefers an
     identified member's real title over its own base-type-only one, if
     any member happens to be identified — "Starforge Infernal Sword" is
     the one, fixed, correct name every member (identified or not)
     actually is; falls back to whatever title is there (possibly just
     the unidentified base type) if none are. */
  function autoGroupLabel(members) {
    const first = members[0];
    if (!first) return "Group";

    if (first.rarity === "unique") {
      const identified = members.find((m) => !m.unidentified && m.title);
      return identified?.title ?? first.title ?? "Group";
    }
    if (first.rarity === "magic" || first.rarity === "rare" || first.rarity === "normal") {
      const category = itemCategory(first);
      return category ? `${rarityLabel(first.rarity)} ${category}` : (first.title ?? "Group");
    }
    return first.title ?? "Group";
  }

  /* Rarity rank for coloring a group's own header bar — see groupRow. Not
     a value/quality judgment about the items themselves, just the fixed
     order the game's own UI conventions already use (normal < magic <
     rare < unique); currency/gem sit outside that equipment hierarchy
     entirely, so they're ranked here only relative to each other, below
     magic. Unranked/unknown rarities (undefined, or a listing saved
     before rarity was captured) count as lower than everything. */
  const RARITY_RANK = { normal: 0, currency: 0, gem: 0, magic: 1, rare: 2, unique: 3 };
  function highestRarity(members) {
    let best = null;
    let bestRank = -1;
    for (const m of members) {
      const rank = RARITY_RANK[m.rarity] ?? -1;
      if (rank > bestRank) { bestRank = rank; best = m.rarity; }
    }
    return best;
  }

  /* Partitions a list of listings into render-ready entries — either
     { kind: "single", listing } or { kind: "group", manual, id, title,
     members }. Manual groups (a real savedGroups entry) always win over
     automatic ones; whatever's left ungrouped after that gets automatic
     grouping by autoGroupKey. A group with only one member — manual
     groups can end up here transiently between a member being removed
     and the empty-group cleanup, automatic ones just never reach 2 —
     still renders as a plain single, not a group of one. sortIndex is
     each entry's position in `listings` (via its first member), which is
     the order entries are drawn in. */
  function buildGroups(listings, groups) {
    const manualById = new Map();
    const ungrouped = [];

    for (const l of listings) {
      if (l.groupId) {
        if (!manualById.has(l.groupId)) manualById.set(l.groupId, []);
        manualById.get(l.groupId).push(l);
      } else {
        ungrouped.push(l);
      }
    }

    const autoByKey = new Map();
    for (const l of ungrouped) {
      const key = autoGroupKey(l);
      if (!key) continue;
      if (!autoByKey.has(key)) autoByKey.set(key, []);
      autoByKey.get(key).push(l);
    }

    const entries = [];
    const grouped = new Set();
    for (const g of groups) if (g.kept && !manualById.has(g.id)) manualById.set(g.id, []);

    for (const [groupId, members] of manualById) {
      const meta = groups.find((g) => g.id === groupId);
      if (members.length < 2 && !meta?.kept) continue;
      entries.push({
        kind: "group", manual: true, id: groupId, kept: Boolean(meta?.kept), look: meta,
        title: meta?.title ?? autoGroupLabel(members),
        /* A folder still empty goes after everything, where it was made. */
        members, sortIndex: members.length ? listings.indexOf(members[0]) : Number.MAX_SAFE_INTEGER,
      });
      members.forEach((m) => grouped.add(m.id));
    }

    for (const [key, members] of autoByKey) {
      if (members.length < 2) continue;
      entries.push({
        kind: "group", manual: false, id: `auto:${key}`,
        title: autoGroupLabel(members),
        members, sortIndex: listings.indexOf(members[0]),
      });
      members.forEach((m) => grouped.add(m.id));
    }

    for (const l of listings) {
      if (!grouped.has(l.id)) entries.push({ kind: "single", listing: l, sortIndex: listings.indexOf(l) });
    }

    return entries;
  }

  /* Listings without a comparable price go last, either direction. */
  function priceComparator(dir, priceOf) {
    return (a, b) => {
      const pa = priceOf(a);
      const pb = priceOf(b);
      if (pa == null && pb == null) return 0;
      if (pa == null) return 1;
      if (pb == null) return -1;
      return dir === "asc" ? pa - pb : pb - pa;
    };
  }

  /* Whether a set of listings look like "the same item" by autoGroupKey —
     used only to decide how to *name* a freshly dragged-together group
     (see nameForNewGroup), not whether dragging is allowed at all (you
     can drag any two listings together regardless). */
  function looksAlike(members) {
    if (members.length < 2) return true;
    const keys = members.map(autoGroupKey);
    return keys.every((k) => k != null && k === keys[0]);
  }

  /* The name a brand new manual group starts with. Members that actually
     look like the same item (autoGroupKey agrees across all of them) get
     the same logical name auto-grouping itself would've used. Anything
     else — genuinely different items dragged together on purpose — gets
     "Mixed Folder N", the lowest N not already used by another mixed
     group, so re-using a number some other mixed group still has doesn't
     make two groups look like the same one. */
  async function nameForNewGroup(members) {
    if (looksAlike(members)) return autoGroupLabel(members);

    const existing = await PH.store.getSavedGroups();
    const used = new Set(
      existing.map((g) => Number(/^Mixed (?:Group|Folder) (\d+)$/.exec(g.title)?.[1])).filter((n) => Number.isFinite(n))
    );
    let n = 1;
    while (used.has(n)) n++;
    return `Mixed Folder ${n}`;
  }

  /* Drags one listing onto another to group them — the only way a manual
     group gets created or grown. Dropping onto a listing that's already
     in a manual group just adds the dragged listing to it. Dropping onto
     a listing that's currently only *automatically* grouped (or not
     grouped at all) creates a brand new manual group — and, if the
     target had company via auto-grouping, pulls every one of those
     members in too, rather than leaving the target's old automatic
     group looking broken by losing just the one item that got dragged
     away from it.

     Dropping onto a groupmate you're already manually grouped with is
     treated as an ungroup, not a no-op: a group card fills most of the
     list's height, so dragging a member "out into open space" routinely
     lands back on one of its own siblings rather than genuine empty
     space. Silently doing nothing there made the whole ungroup gesture
     feel broken — the drop-target highlight still lights up (it's just
     another row), but nothing happens on release. Landing back on a
     sibling is never a useful way to ask "add me to a group I'm already
     in", so reinterpreting it as "take me out" is a strict improvement,
     not a semantics conflict. */
  async function groupListings(draggedId, targetId) {
    if (draggedId === targetId) return;

    const [listings, groups] = await Promise.all([PH.store.getSavedListings(), PH.store.getSavedGroups()]);
    const dragged = listings.find((l) => l.id === draggedId);
    const target = listings.find((l) => l.id === targetId);
    if (!dragged || !target) return;
    if (dragged.groupId && dragged.groupId === target.groupId) return removeFromGroup(draggedId);

    if (target.groupId) {
      await PH.store.setListingGroup(dragged.id, target.groupId);
    } else {
      const targetKey = autoGroupKey(target);
      const targetVersion = target.location?.version ?? "1";
      /* What hangs from the open build is drawn apart, so it is no company. */
      const autoCompany = targetKey && !hangs(target, dragBuild)
        ? listings.filter((l) => !l.groupId && !hangs(l, dragBuild) && l.id !== dragged.id && l.id !== target.id
            && autoGroupKey(l) === targetKey && (l.location?.version ?? "1") === targetVersion)
        : [];
      const members = [target, ...autoCompany, dragged];
      const group = await PH.store.createSavedGroup(await nameForNewGroup(members));
      for (const member of members) await PH.store.setListingGroup(member.id, group.id);
      /* A folder that had formed by itself keeps its place. */
      if (targetKey) await PH.store.renameInSavedOrder(`auto:${targetKey}`, group.id);
    }

    PH.panel.refresh();
  }

  /* Drag-to-group, wired once on the whole list (event delegation via
     [data-listing-id], not per-row listeners) so it keeps working across
     re-renders that swap the list's own children — see renderList.
     A row is picked up from anywhere on it, and dragging one out of the panel
     deletes it. Handles BOTH dropping onto
     another row (grouping) and dropping anywhere else within the list at
     all — the gap between two group cards, say — as ungrouping, resolved
     directly here rather than leaning on wireDocumentUngroupDrop below
     for that: a real test showed a drop landing back inside the list's
     own bounds (just not on a row) didn't reliably reach a document-level
     listener the way dragover events do — bubbling isn't guaranteed to
     behave identically for every drag event type in every engine, so
     resolving it at the closest scope that's actually guaranteed to see
     it is the more robust fix. wireDocumentUngroupDrop is left in place
     purely for a drop that lands genuinely outside the list altogether
     (over the compare modal, say) — see the note there. stopPropagation
     on drop keeps the two from double-handling the same event when a
     drop does land inside the list. */
  function wireListingDrag(list) {
    list.addEventListener("pointerdown", (e) => {
      const row = e.target.closest("[data-listing-id]:not(.ph-saved-group-head)");
      if (row) PH.ui.armDrag(row, e.target);
    });

    list.addEventListener("dragstart", (e) => {
      const row = e.target.closest("[data-listing-id]:not(.ph-saved-group-head)");
      if (!row) return;
      const id = row.dataset.listingId;
      PH.ui.dragOut(row, async () => {
        /* Dealt with here, so dragend doesn't also ungroup it. */
        dragOutcomeHandled = true;
        await PH.store.deleteSavedListing(id);
        PH.panel.refresh();
      });
      draggedListingId = id;
      draggedHung = Boolean(row.closest(".ph-hung-saved"));
      dragOutcomeHandled = false;
      row.classList.add("ph-dragging");
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", draggedListingId);

      /* Only reveal the standing ungroup target for a listing that's
         actually in a group — dropping an already-standalone listing onto
         it would just be a no-op (see removeFromGroup's own guard), so
         showing it then would be a target that does nothing. */
      if (row.closest(".ph-saved-group:not(.ph-saved-ungrouped)")) ungroupZoneEl?.classList.add("ph-ungroup-zone-active");
    });

    list.addEventListener("dragend", (e) => {
      e.target.closest("[data-listing-id]")?.classList.remove("ph-dragging");
      if (!dragOutcomeHandled && draggedListingId && e.dataTransfer.dropEffect !== "none") {
        removeFromGroup(draggedListingId);
      }
      draggedListingId = null;
      for (const lit of document.querySelectorAll("#ph-panel .ph-drop-target")) lit.classList.remove("ph-drop-target");
      ungroupZoneEl?.classList.remove("ph-ungroup-zone-active", "ph-drop-target");
    });
  }

  function wireGroupDrag(list) {
    wireDocumentUngroupDrop();
    wireListingDrag(list);

    /* The same gold outline a valid group target already gets doubles as
       the ungroup feedback too, applied to the
       whole list itself (the "ungrouped container" the listing is
       conceptually moving into) whenever the pointer isn't over some
       other row, rather than the dragged listing's own group card: what
       is highlighted is where it's landing — the list as a whole —
       not where it's leaving. Recomputed from scratch every dragover
       (toggle, not add/remove split across dragover/dragleave) so the
       list's own highlight and a target row's own highlight can never
       both end up lit, or get stuck lit, from a missed edge case between
       the two events. */
    list.addEventListener("dragover", (e) => {
      if (!draggedListingId) return;
      e.preventDefault();

      const row = e.target.closest("[data-listing-id]");
      const isOtherRow = Boolean(row) && row.dataset.listingId !== draggedListingId;

      list.classList.toggle("ph-drop-target", !isOtherRow);
      row?.classList.toggle("ph-drop-target", isOtherRow);
    });

    list.addEventListener("dragleave", (e) => {
      e.target.closest("[data-listing-id]")?.classList.remove("ph-drop-target");
      if (!list.contains(e.relatedTarget)) list.classList.remove("ph-drop-target");
    });

    list.addEventListener("drop", (e) => {
      const row = e.target.closest("[data-listing-id]");
      row?.classList.remove("ph-drop-target");
      list.classList.remove("ph-drop-target");
      if (!draggedListingId) return;
      e.preventDefault();
      e.stopPropagation();
      dragOutcomeHandled = true;

      /* Onto a folder's empty space: into that folder. */
      const folder = !row && e.target.closest(".ph-saved-group-kept");
      /* One of the build's items dropped down here leaves the build. */
      if (draggedHung) {
        PH.builds.remove(e, { kind: "listing", id: draggedListingId }, dragBuild, "this item");
      }
      else if (folder) PH.store.setListingGroup(draggedListingId, folder.dataset.id).then(() => PH.panel.refresh());
      else if (!row) removeFromGroup(draggedListingId);
      else if (row.dataset.listingId !== draggedListingId) groupListings(draggedListingId, row.dataset.listingId);
    });
  }

  /* A standing, always-reachable ungroup target — fixed to the panel's own
     viewport position rather than living inside the scrolling `.ph-saved-
     list`, unlike the "drop anywhere that isn't a row" fallback above and
     the first version of this feature (a plain row appended to the bottom
     of the list, removed for "not working reliably"; see the git history
     on this file). A card-filled, possibly long-scrolling list gives that
     approach two ways to fail that neither is really a bug in: the fallback's
     only feedback is the entire list's own gold outline, which barely
     shows once cards fill most of the visible area — nearly every point
     you release over resolves to *some* row instead of the list's own
     background — and the original dedicated zone, appended after every
     group, scrolled along with everything else, so reaching it while
     mid-drag from *further up* than the scroll position meant scrolling
     the container by hand at the same time as controlling the drag
     itself. Anchoring this one with position: fixed sidesteps both: it
     always sits at the same spot on screen no matter how long the list is
     or how far it's scrolled, and it's a big, clearly-labeled target
     rather than a hard-to-notice outline. Kept alongside, not instead of,
     the existing fallback — dropping into genuine open space still works
     the same way it always did; this is just a second, more reliable way
     to ask for the same thing. */
  function ungroupedDropZone() {
    const zone = el("div", { class: "ph-saved-ungroup-zone" },
      el("div", { class: "ph-saved-ungroup-zone-title", text: "Ungrouped" }),
      el("div", { class: "ph-saved-ungroup-zone-sub", text: "Drop here to remove from folder" })
    );

    zone.addEventListener("dragover", (e) => {
      if (!draggedListingId) return;
      e.preventDefault();
      zone.classList.add("ph-drop-target");
    });

    zone.addEventListener("dragleave", () => zone.classList.remove("ph-drop-target"));

    zone.addEventListener("drop", (e) => {
      zone.classList.remove("ph-drop-target");
      if (!draggedListingId) return;
      e.preventDefault();
      e.stopPropagation();
      dragOutcomeHandled = true;
      removeFromGroup(draggedListingId);
    });

    return zone;
  }

  /* The "drag out into open space to ungroup" half of the mechanism,
     wired on `document` exactly once (guarded by ungroupDropWired) rather
     than inside wireGroupDrag itself, which runs fresh on every render —
     a document-level listener has no owning element to be garbage
     collected with, so registering it per-render would leak a new one on
     every single Saved-tab refresh. Exists purely for a drop that lands
     completely outside the list's own bounds (over the compare modal,
     another panel tab's own controls, anything), which would
     otherwise show a "no-drop" cursor and do nothing:
     the browser rejects a drop whose dragover default was never
     prevented, and a list-scoped listener never sees a dragover that
     never entered its own subtree. wireGroupDrag's own drop listener
     calls stopPropagation whenever it handles a drop, so this never
     double-fires for a drop that lands *inside* the list (that case is
     resolved there directly — see the note on wireGroupDrag for why).
     Guarded by `draggedListingId` throughout, so this never does
     anything outside an actual listing drag started in wireGroupDrag's
     own dragstart. */
  let ungroupDropWired = false;
  function wireDocumentUngroupDrop() {
    if (ungroupDropWired) return;
    ungroupDropWired = true;

    const buildBar = (e) => (dragBuild ? e.target.closest?.(".ph-bar-strip > .ph-build-top") : null);
    document.addEventListener("dragover", (e) => {
      if (!draggedListingId) return;
      e.preventDefault();
      const bar = draggedHung ? null : buildBar(e);
      document.querySelector(".ph-bar-strip > .ph-build-top")?.classList.toggle("ph-drop-target", Boolean(bar));
    });

    document.addEventListener("drop", (e) => {
      if (!draggedListingId) return;
      e.preventDefault();
      dragOutcomeHandled = true;
      if (!buildBar(e)) removeFromGroup(draggedListingId);
      else if (!draggedHung) addToBuild(draggedListingId);
    });
  }

  /* The build's items: dropping one on another puts it there, and anything
     else dropped on them joins the build. */
  function wireHungDrag(hung, context) {
    wireListingDrag(hung);
    const light = (sub) => {
      for (const box of hung.querySelectorAll(".ph-sub")) box.classList.toggle("ph-drop-target", box === sub);
    };
    hung.addEventListener("dragover", (e) => {
      if (!draggedListingId) return;
      e.preventDefault();
      const sub = e.target.closest(".ph-sub");
      light(sub);
      if (sub) return hung.classList.remove("ph-drop-target");
      if (!draggedHung) return hung.classList.add("ph-drop-target");
      const list = hung.querySelector(".ph-hung-list");
      const row = [...list.children].find((n) => n.dataset.listingId === draggedListingId);
      const over = e.target.closest("[data-listing-id]");
      if (!row || !over || over === row) return;
      const box = over.getBoundingClientRect();
      const before = e.clientY < box.top + box.height / 2 ? over : over.nextSibling;
      if (before !== row && before !== row.nextSibling) list.insertBefore(row, before);
    });
    hung.addEventListener("dragleave", (e) => {
      if (hung.contains(e.relatedTarget)) return;
      hung.classList.remove("ph-drop-target");
      light(null);
    });
    hung.addEventListener("drop", async (e) => {
      if (!draggedListingId) return;
      e.preventDefault();
      e.stopPropagation();
      dragOutcomeHandled = true;
      const id = draggedListingId;
      const sub = context.subs.find((s) => s.id === e.target.closest(".ph-sub")?.dataset.sub);
      light(null);
      if (sub) return PH.subfolders.file(id, sub, context.parents.find((f) => f.id === sub.parentId));
      if (!draggedHung) return addToBuild(id);
      if (hung.querySelector(`.ph-sub [data-listing-id="${CSS.escape(id)}"]`)) return PH.subfolders.unfile(id);
      await PH.store.orderSavedListings([...hung.querySelectorAll(".ph-hung-list > [data-listing-id]")].map((n) => n.dataset.listingId));
      PH.panel.refresh();
    });
  }

  async function addToBuild(id) {
    if (!dragBuild) return;
    PH.builds.setTray(true);
    await PH.store.setListingGroup(id, null);
    await PH.builds.assign({ kind: "listing", id }, dragBuild);
  }

  /* The Saved tab's UI state, kept in memory like Bookmarks' own `editing`
     and not persisted across a reload. `selected` can hold ids from the other
     game, which is harmless: "Delete all" and "Delete selected" both act only
     on the game on screen. What they delete goes to the recycle bin. */
  let editing = null; // { kind: "rename-group", entryId } | null
  const selected = new Set();

  /* The listing id currently mid-drag (see wireGroupDrag) — a plain
     module variable rather than dataTransfer's own payload, since reading
     dataTransfer.getData during dragover is unreliable across browsers
     (some only expose it on drop); a real listing id has to be there
     anyway before setData is worth calling. null outside of an active
     drag. */
  let draggedListingId = null;
  let draggedHung = false; // whether it was picked up from the build's items
  let dragBuild = null;    // the build whose bar takes a dropped listing

  /* Set by whichever drop handler actually processes a given drag — the
     list's own (onto a row, or onto open space), the standing ungroup
     zone's, or the document-level fallback — so dragend below can tell
     "some drop fired and made a decision" apart from "nothing ever did".
     Reset to false at the start of every dragstart. Exists because a real
     report showed a case where a drop's own dragover reliably highlighted
     its target (proving preventDefault ran) but the matching drop event
     itself apparently never reached that target's listener — a genuine
     drag-and-drop inconsistency, not something worth chasing further to
     explain, when dragend (which fires unconditionally at the end of
     every drag, spec-guaranteed, regardless of whether a drop happened
     anywhere) can just catch it directly instead. */
  let dragOutcomeHandled = false;

  /* The current render's standing ungroup target (see ungroupedDropZone) —
     reassigned each render() since the element itself is torn down and
     rebuilt along with everything else in `container`. Kept outside
     render() so wireGroupDrag's dragstart/dragend handlers (attached once
     per render to a *different* element, `list`) can reveal and hide it
     without either function needing to thread a reference through the
     other. null before the first render. */
  let ungroupZoneEl = null;


  /* A new folder left unnamed, by Cancel or by moving on, is discarded. */
  async function setEditing(next) {
    const left = editing?.fresh && editing.entryId !== next?.entryId ? editing.entryId : null;
    editing = next;
    if (left) await PH.store.discardEmptyGroup(left);
    PH.panel.refresh();
  }

  const searchable = (listing) => Boolean(listing.itemText) && listing.location?.version === "2";

  /* Marked in place, so that selecting doesn't redraw the list. */
  let repaintPicked = () => {};
  function pick(id, row) {
    if (PH.panel.tab() !== "saved") return; // selection is Saved's alone
    selected.has(id) ? selected.delete(id) : selected.add(id);
    row.classList.toggle("ph-saved-picked", selected.has(id));
    repaintPicked();
  }

  /* ---------------------------------------------------- the save button ---- */

  async function enhanceRows() {
    const rows = PH.ui.tradeRoot().querySelectorAll(`${ROW}:not([${MARK}])`);
    if (!rows.length) return;

    for (const row of rows) {
      row.setAttribute(MARK, "");

      /* Bulk-exchange rows price currency-to-currency and don't have an
         item, seller, or mods in this shape — nothing sensible to save. */
      if (row.classList.contains("exchange")) continue;

      const buttons = row.querySelector(".details .btns");
      if (!buttons) continue;

      /* A sibling after .btns, not a child of it — .btns is a tight flex
         row of the trade site's own buttons with no room to spare, which is
         why a 4th button squeezed in there rendered nearly invisible. Its
         own line below reads much better. Starts as "Save" for
         every row regardless of whether it's already saved — syncSaveButtons
         right below corrects that in one pass rather than duplicating the
         "is this already saved" check here too. */
      buttons.after(el("button", {
        type: "button",
        class: "ph-save-btn",
        title: "Save this item",
        "aria-label": "Save this item",
        onclick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          captureListing(row);
        },
      }, PH.ui.icon("disk")));
    }

    await syncSaveButtons();
  }

  /* A saved listing "matches" a live row two ways: sourceId — the exact
     same listing instance (see the schema note at the top of the file) —
     or, failing that, the same item title + seller account, which catches
     re-saving what's effectively the same offer even when GGG's own row
     id has changed (a relist, or just not stable across a fresh search —
     never verified either way, so this is the belt-and-suspenders check,
     not the primary one). Title+seller with no price/mods compared is
     deliberately loose — enough to stop an accidental duplicate save of
     the obviously-same listing, not a guarantee of "the exact same" the
     way sourceId is. Returns the matching listing, or null. */
  function matchingListing(saved, row) {
    const sourceId = row.dataset.id;
    const bySourceId = saved.find((l) => l.sourceId && l.sourceId === sourceId);
    if (bySourceId) return bySourceId;

    const title = itemTitle(row);
    const seller = sellerName(row);
    if (!title || !seller) return null;
    return saved.find((l) => l.title === title && l.seller === seller) ?? null;
  }

  /* Keeps every .ph-save-btn on the page in sync with what's actually in
     storage (see matchingListing above for how a row is matched to a
     saved listing). Called from three places: enhanceRows above (so a row
     for something you saved on an earlier visit shows "Saved"/"Already
     saved" immediately, not just after you try to re-save it), right
     after captureListing/a removal in this tab, and from main.js's
     PH.store.onChange (so removing the listing from the Saved tab — in
     this tab or a different one — flips the button back live). Buttons
     are never created or removed here, only their label/disabled state —
     enhanceRows owns adding them once per row. */
  async function syncSaveButtons() {
    const buttons = PH.ui.tradeRoot().querySelectorAll(".ph-save-btn");
    if (!buttons.length) return;

    const saved = await PH.store.getSavedListings();
    const build = await savingTo();

    for (const btn of buttons) {
      const row = btn.closest("div.row[data-id]");
      const match = row ? matchingListing(saved, row) : null;
      /* For a build, one already saved can still be added to it. */
      const already = !match ? null : build ? (PH.builds.isSame(match.solvedBuild, build) ? `On ${build.name}` : null)
        : match.sourceId === row.dataset.id ? "Saved" : "Already saved";

      const hint = already ?? (!build ? "Save this item" : match ? `Add to ${build.name}` : `Save to build: ${build.name}`);
      PH.ui.tip(btn, hint);
      btn.setAttribute("aria-label", hint);
      btn.disabled = Boolean(already);
      btn.classList.toggle("ph-save-btn-saved", Boolean(already));
      if (match) await refreshListing(match, row);
    }
  }

  /* The build a result is saved to: the one on screen, while the Builds tab is. */
  async function savingTo() {
    if (PH.panel.tab?.() !== "builds" || PH.location.current().version !== "2") return null;
    return (await PH.builds.target()).build;
  }

  /* Brings a saved listing up to date from its row, when the row is in view:
     a changed price, and item text the save lacks. A rare's name is its own,
     so name and seller identify it for the text; the price belongs to the
     very listing that was saved. */
  async function refreshListing(saved, row) {
    const same = saved.sourceId === row.dataset.id;
    let changed = false;

    const priced = same ? PH.prices.readRowPrice(row) : null;
    const last = saved.priceHistory?.[saved.priceHistory.length - 1];
    if (priced && (priced.amount !== last?.amount || priced.currency !== last?.currency)) {
      const entry = { ...priced, capturedAt: new Date().toISOString() };
      (saved.priceHistory ??= []).push(entry);
      await PH.store.pushSavedListingPrice(saved.id, entry);
      changed = true;
    }

    if (PH.craft.needsReload(saved) && (same || saved.rarity === "rare") && row.querySelector(".item-popup__content")) {
      const itemText = PH.itemButtons.itemText(row);
      if (itemText && itemText !== saved.itemText && !PH.craft.needsReload({ ...saved, itemText })) {
        saved.itemText = itemText;
        await PH.store.updateSavedListingSnapshot(saved.id, { itemText });
        changed = true;
      }
    }

    if (changed) PH.panel.refresh();
  }

  /* Every field captureListing needs off a live result row. `priced` is
     returned beside the fields rather than in them: it seeds priceHistory's
     first entry and is not stored as a field of its own. */
  function snapshotFromRow(row) {
    const priced = PH.prices.readRowPrice(row);
    const { name, type } = itemNameType(row);
    const listedText = row.querySelector('[data-field="indexed"] small')?.textContent.trim();

    return {
      priced,
      fields: {
        sourceId: row.dataset.id ?? null,
        title: itemTitle(row),
        name,
        type,
        icon: row.querySelector(".icon img")?.src ?? null,
        listedAt: parseListedAgo(listedText),
        rarity: itemRarity(row),
        unidentified: isUnidentified(row),
        corrupted: isCorrupted(row),
        price: priced ? formatPrice(priced) : null,
        priceIcon: priced?.icon ?? null,
        seller: sellerName(row),
        mods: modLines(row),
        properties: itemProperties(row),
        additionalStats: itemAdditionalStats(row),
        /* What Solved Exile reads, for comparing from the Builds tab. */
        itemText: PH.location.current().version === "2" && row.querySelector(".item-popup__content")
          ? PH.itemButtons.itemText(row)
          : null,
      },
    };
  }

  async function captureListing(row) {
    const page = PH.location.shown();
    const { priced, fields } = snapshotFromRow(row);

    const listing = {
      location: { version: page.version, type: page.type, slug: page.slug },
      league: page.league,
      ...fields,
      priceHistory: priced ? [{ amount: priced.amount, currency: priced.currency, capturedAt: new Date().toISOString() }] : [],
    };

    /* The "already saved?" check and the write happen atomically inside
       saveSavedListingUnlessDuplicate — guards against a duplicate save
       even if the button was somehow still clickable despite
       syncSaveButtons (e.g. storage changed in another tab, or this
       click landed twice, in the instant between render and click). */
    const build = await savingTo();
    const saved = await PH.store.saveSavedListingUnlessDuplicate(
      listing,
      (l) => matchingListing([l], row) != null
    );
    if (!saved) {
      const match = build && matchingListing(await PH.store.getSavedListings(), row);
      if (match && !PH.builds.isSame(match.solvedBuild, build)) await joinBuild(match, build);
      else toast("Already saved.");
      syncSaveButtons();
      return;
    }

    if (build) await PH.builds.assign({ kind: "listing", id: saved.id }, build);
    else toast(`Saved “${saved.title ?? "item"}”.`);
    PH.panel.refresh();
    syncSaveButtons();
  }

  /* An item is on one build, so moving it off another is asked first. */
  async function joinBuild(listing, build) {
    if (listing.solvedBuild && !await PH.ui.confirmNearby(
      `Move this item from ${listing.solvedBuild.name} to ${build.name}?`, "Move", "Keep")) return;
    await PH.builds.assign({ kind: "listing", id: listing.id }, build);
  }

  /* "listed 5 minutes ago" -> an approximate ISO timestamp, computed once
     at save time since a saved listing has no live row left to re-read
     this from later (same reasoning as icon/priceIcon above). GGG's
     markup only ever gives relative text, never a real timestamp, so this
     is only as precise as that text's own unit — to the minute, hour, or
     day, never the second.

     Not every count uses the "N units ago" form: at exactly one day old
     GGG says "yesterday" instead of "1 day ago" (confirmed live), which
     the numeric pattern below doesn't match — so that's handled as its
     own case rather than folded into the regex. The regex itself also
     accepts "a"/"an" in place of a leading digit ("an hour ago", "a
     minute ago"), the same singular wording convention "yesterday" is
     part of, on the theory GGG likely uses it for other units too — not
     yet confirmed for anything but "yesterday" and 5+ digit counts, so
     if some other phrasing (e.g. "today", "just now") turns up looking
     wrong on a saved listing, that's this function silently returning
     null and falling back to the plain savedAt time in listingRow — worth
     reporting so a case for it can be added here precisely rather than
     guessed at. */
  function parseListedAgo(text) {
    if (!text) return null;
    if (/\byesterday\b/i.test(text)) {
      return new Date(Date.now() - 86_400_000).toISOString();
    }

    const match = text.match(/(a|an|\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/i);
    if (!match) return null;

    const amount = /^\d+$/.test(match[1]) ? Number(match[1]) : 1;
    const unitMs = {
      second: 1000, minute: 60_000, hour: 3_600_000, day: 86_400_000,
      week: 604_800_000, month: 2_629_800_000, year: 31_557_600_000,
    }[match[2].toLowerCase()];
    return new Date(Date.now() - amount * unitMs).toISOString();
  }

  /* An unidentified item hides its explicit/rolled affixes (implicits
     still show) behind a plain "Unidentified" line where they'd otherwise
     be. Matched by exact trimmed text rather than the .lc class or inline
     color that line happens to carry, since .lc is used throughout this
     popup for unrelated properties too. */
  function isUnidentified(row) {
    return [...row.querySelectorAll(".item-popup__content span")]
      .some((span) => span.textContent.trim() === "Unidentified");
  }

  /* A corrupted item is a critical identifier (unlike most rolled affixes,
     it never rerolls and rules out most crafting) — GGG renders it as its
     own centered line, set apart by rules above/below, same section of the
     popup "Unidentified" occupies for an unidentified item. Matched the
     same way as isUnidentified above (exact trimmed text over every
     descendant, not scoped to `span`, since the corrupted line hasn't been
     confirmed to use the same tag) rather than a class/color guess. */
  function isCorrupted(row) {
    return [...row.querySelectorAll(".item-popup__content *")]
      .some((node) => node.children.length === 0 && /^(Twice )?Corrupted$/.test(node.textContent.trim()));
  }

  /* GGG's own rarity class on the item popup itself — "unique" and
     "currency" confirmed 2026-08 against real rows (item-popup--unique,
     item-popup--currency), "magic" confirmed the same way against a real
     magic Infernal Sword's outerHTML. "rare"/"normal" follow the exact
     same item-popup--<rarity> pattern as those three but haven't been
     independently seen — inferred, not guessed blind, and read generically
     here (whatever suffix actually follows item-popup--) rather than
     hardcoded to only the confirmed values, so an unconfirmed one still
     comes through correctly instead of silently reading as null.
     Automatic grouping depends on it. */
  function itemRarity(row) {
    const popup = row.querySelector(".item-popup");
    const rarityClass = [...(popup?.classList ?? [])].find((c) => c.startsWith("item-popup--"));
    return rarityClass?.replace("item-popup--", "") ?? null;
  }

  /* The unique flavour name and base type render as separate lines; for a
     rare/magic/normal item there may be just one, or none at all if the
     header markup differs — either way we join whatever's there. */
  function itemTitle(row) {
    const lines = [...row.querySelectorAll(".item-popup__header-line")]
      .map((line) => line.textContent.trim())
      .filter(Boolean);
    return lines.join(" ") || null;
  }

  /* Same header lines as itemTitle, kept apart: a unique's name and its base
     type. A magic or rare item's single line lands in `type`. */
  function itemNameType(row) {
    const lines = [...row.querySelectorAll(".item-popup__header-line")]
      .map((line) => line.textContent.trim())
      .filter(Boolean);
    if (lines.length >= 2) return { name: lines[0], type: lines[1] };
    if (lines.length === 1) return { name: null, type: lines[0] };
    return { name: null, type: null };
  }

  function sellerName(row) {
    const link = row.querySelector('[data-field="indexed"] .profile-link a');
    return link?.textContent.trim() || null;
  }

  /* Implicit and explicit mods both use this shape; the rolled value is
     already substituted into the rendered text (e.g. "+89 to all
     Attributes"). Each mod's { id, text, value, kind, range, affix }: id
     is the stat's own internal id, from its data-field attribute. value
     is a best-effort read of the
     rendered text's own number(s): dualRangeAverage handles a two-number
     mod like "Adds 45 to 75 Physical Damage" (the average of both, 60,
     not either endpoint — confirmed wrong before against a real working
     search capture), modRollValue the plain first-number case otherwise;
     for mods with no roll at all (flags like "Your Physical Damage can
     Shock") there's nothing to search a value for, so that comes back
     null. kind ("implicit" | "explicit" | "pseudo" | null) is read
     straight off the row's own .item-mod--implicit/.item-mod--explicit/
     .item-mod--pseudo class — a pseudo mod is a summary line like "+142
     total maximum Life" GGG computes from the item's other mods, with
     its own stat.pseudo id prefix (verified 2026-08 against real
     outerHTML) rather than stat.implicit or stat.explicit, and no affix
     code of its own; anything not matching one of those three classes
     (crafted, enchant, fractured, ... — not yet individually verified by
     their own CSS class) comes back null here, which is why the pseudo
     detection used elsewhere (isPseudoMod) treats null-kind-with-no-
     affix as pseudo-like for display purposes even though it may
     genuinely be one of these other, still-unclassified categories.
     range (see parseModRoll) is the roll's own possible [min, max]
     bounds, and affix (see parseModAffix) is its prefix/suffix + tier,
     both straight from GGG's display — used for the compare modal's
     tag/roll-quality bar, not this feature's own search filters. */
  function modLines(row) {
    return [...row.querySelectorAll(".item-mod")]
      .map((mod) => {
        const statEl = mod.querySelector('[data-field^="stat."]');
        const text = statEl?.textContent.trim();
        if (!text) return null;
        const id = statEl.getAttribute("data-field")?.replace(/^stat\./, "") || null;
        /* enchant/crafted/fractured aren't detected by their own CSS
           class (unverified — this project doesn't guess a selector it
           hasn't seen) but *are* reliably identifiable from id's own
           leading category, confirmed real via a captured
           /api/trade/search request showing exactly these three
           prefixes ("enchant.stat_...", "crafted.stat_...",
           "fractured.stat_...") on a real item. Checked after the three
           CSS-class kinds, not instead of them, so an implicit/explicit/
           pseudo mod is never reclassified by this fallback. */
        const kind = mod.classList.contains("item-mod--implicit") ? "implicit"
          : mod.classList.contains("item-mod--explicit") ? "explicit"
          : mod.classList.contains("item-mod--pseudo") ? "pseudo"
          : id?.startsWith("enchant.") ? "enchant"
          : id?.startsWith("crafted.") ? "crafted"
          : id?.startsWith("fractured.") ? "fractured"
          : null;
        return {
          id, text, kind,
          value: dualRangeAverage(text) ?? modRollValue(text),
          range: parseModRoll(mod),
          affix: parseModAffix(mod),
        };
      })
      .filter(Boolean);
  }

  /* An explicit mod's own prefix/suffix + tier code, straight from GGG's
     own compact display — the same sibling span parseModRoll reads the
     roll range from (<span class="lc l pr">P1<span class="d">…</span>
     </span> for a tier-1 prefix, "lc l su" + "S4" for a tier-4 suffix —
     verified 2026-08 against several real magic items' outerHTML), just
     read differently: the "pr"/"su" class says which one it is, and the
     leading text (everything in that span *outside* the nested .d range
     span) is GGG's own code — usually just "P1"/"S4", but a mod can also
     be the sum of two affix rolls, shown as GGG's own "P2 + P1" (verified
     live against a real Life mod on a real item) — kept as that whole
     raw string rather than only capturing the first tier number, so nothing
     about a compound roll gets silently dropped. Implicits carry no
     "pr"/"su" class at all — they aren't tiered affixes — so this is null
     for those, same as it is for anything the class/text pattern doesn't
     match rather than a guessed-at code.

     affixEl.textContent, not affixEl.firstChild.textContent — GGG's own
     Vue rendering scatters empty <!----> comment placeholders through
     this markup (seen throughout every mod's own outerHTML), and
     firstChild can land on one of those instead of the actual code's own
     text node, whose own .textContent is "" — silently breaking this
     every time. Node.textContent on the *element* correctly skips comment
     nodes and concatenates only real text in DOM order, so reading that
     instead (then stripping the trailing [range] the nested .d span
     contributes) gets the code reliably regardless of which child node it
     actually ends up as. */
  function parseModAffix(mod) {
    const affixEl = mod.querySelector(".lc.l");
    if (!affixEl) return null;

    const type = affixEl.classList.contains("pr") ? "prefix" : affixEl.classList.contains("su") ? "suffix" : null;
    if (!type) return null;

    const code = affixEl.textContent.replace(/\[.*\]\s*$/, "").trim();
    return code ? { type, code } : null;
  }

  /* Every base property line on the item — quality, defenses (Armour/
     Evasion/Energy Shield), weapon stats (Physical Damage/Crit Chance/
     Attacks per Second/Weapon Range), item level, and the Requires line
     — all read the same way via .item-property, the same selector
     verified repeatedly across different item types (weapons showed
     Physical Damage/Crit/APS/Range, corpses
     showed Corpse Level/Monster Category, every item type showed Item
     Level and Requires). Each property's own field id is read the same
     way a mod's is (data-field, e.g. "ev" for Evasion Rating — verified
     2026-08 against a real property's outerHTML:
     <span data-field="ev" ... type="17"><span>Evasion Rating</span>: ...),
     and value is the same best-effort first-number read modRollValue
     already does for mods — this is what lets the compare modal offer
     the same click-a-stat-to-sort-every-column-by-it behavior GGG's own
     trade site offers for its own property columns, not just for mods.
     Not every property carries a clean single value worth sorting by
     ("Two Handed Axe" has none, "Requires Level 66, 140 Str, 86 Dex" only
     picks up the first number) — those just come back with value: null
     and aren't clickable, same as a flag mod with nothing to roll. Read
     generically as each property's own rendered text otherwise, rather
     than trying to parse out individual fields into their own listing
     properties beyond id/value, since the actual set of properties
     varies enormously by item type/base and only the *container*
     selector has been verified, not a field-by-field catalog of every
     possible property GGG might show. */
  function itemProperties(row) {
    return [...row.querySelectorAll(".item-property")]
      .map((prop) => {
        const text = prop.textContent.replace(/\s+/g, " ").trim();
        if (!text) return null;
        const id = prop.querySelector("[data-field]")?.getAttribute("data-field") || null;
        return { id, text, value: modRollValue(text) };
      })
      .filter(Boolean);
  }

  /* The "additional" stat line under a weapon (DPS/Physical DPS/Elemental
     DPS) or an armour's own defenses (Base Percentile/Armour/Evasion/
     Energy Shield/Ward) — a second block, separate from .item-property,
     verified against two different real items: a weapon's
     .itemPopupAdditional (no modifier class) and an armour's
     .itemPopupAdditional.q (a "q" class that appears to just be Vue's own
     scoped-style hash, not semantically different) share the identical
     [data-field] + .colourDefault/.colourAugmented value + "invisible"-
     when-inapplicable shape (an armour with no Energy Shield/Ward carries
     both fields with an empty value and the invisible class, same as a
     non-elemental weapon's Elemental DPS shows 0 and invisible). Skips
     invisible fields entirely rather than showing an empty or zero line
     that isn't actually meaningful for this specific item.

     The label text is read from a *clone* of each field with its value
     span removed, not the live element's own leading text node — the
     same Vue-comment-placeholder pitfall parseModAffix already ran into:
     reading a specific child node directly can land on one of GGG's own
     empty <!----> placeholders instead of the real text, while reading
     .textContent (which skips comments) after removing the value node is
     reliable regardless of which child the label's text node actually is.

     Sorted so base_defence_percentile always ends up last regardless of
     where it sits in the DOM — GGG's own markup lists it *first* among
     these fields (confirmed against a real armour's outerHTML), but
     comparing that rendering against GGG's actual displayed order showed
     the opposite: percentile renders visually last there. Rather than
     guess at whatever CSS ordering produces that, this just hard-codes
     the one boundary there's real evidence for. */
  function itemAdditionalStats(row) {
    const fields = [...row.querySelectorAll(".itemPopupAdditional [data-field]")]
      .filter((el) => !el.classList.contains("invisible"));

    fields.sort((a, b) => {
      const aLast = a.getAttribute("data-field") === "base_defence_percentile" ? 1 : 0;
      const bLast = b.getAttribute("data-field") === "base_defence_percentile" ? 1 : 0;
      return aLast - bLast;
    });

    return fields
      .map((el) => {
        const valueEl = el.querySelector(".colourDefault, .colourAugmented");
        const rawValue = valueEl?.textContent.trim();
        if (!rawValue) return null;

        const clone = el.cloneNode(true);
        clone.querySelector(".colourDefault, .colourAugmented")?.remove();
        const label = clone.textContent.trim();

        /* Same id/value shape itemProperties uses, for the same reason —
           sortable in the compare modal, not just displayed text. */
        return {
          id: el.getAttribute("data-field") || null,
          text: label ? `${label}: ${rawValue}` : rawValue,
          value: modRollValue(rawValue),
        };
      })
      .filter(Boolean);
  }

  /* .item-property entries split into "Item Level/Requires Level",
     "Intangibility" (and anything else in that same one-off-quirk
     category — see the note on SPECIAL_PROPERTIES below), and everything
     else (Quality, plus Armour/Evasion Rating/Energy Shield when there's
     no itemPopupAdditional value to prefer instead — see below) — GGG's
     own popup visually groups these as separate blocks
     (Intangibility in a group of its own rather than with
     Quality/defenses), even though
     itemProperties captures them as one flat, undistinguished, DOM-order
     list. Matched by each entry's own leading label text rather than a
     DOM selector, since itemProperties has already flattened everything
     into plain { id, text, value } entries by the time this runs.

     Armour/Evasion Rating/Energy Shield/Ward are dropped from the
     "everything else" group specifically when additionalStats has
     something to say about them — not a duplicate to declutter, but two
     genuinely different numbers: .item-property's own Armour/Evasion/
     etc. reads the item's *actual* current roll (whatever quality it
     happens to have), while the itemPopupAdditional block's same-named
     fields are GGG's own percentile-comparison numbers, normalized to
     20% quality regardless of the item's real quality — confirmed
     directly: on an item that already happens to sit at +20% quality the
     two sets of numbers are identical and easy to mistake for a plain
     duplicate, but they're not the same number for an item at any other
     quality. For comparing across listings, the quality-normalized
     figure is the one that's actually apples-to-apples (a lower-quality
     item's raw Evasion isn't directly comparable to a higher-quality
     one's), so that's the one kept — see itemPropertyBlocks, which
     prefers additionalStats' own copy over this one. */
  /* properties/additionalStats were plain strings for part of this same
     session before gaining id/value (see the schema note in store.js) —
     normalized to the current { id, text, value } shape at every read
     site rather than migrated in storage, the same tolerate-old-shape
     approach mods/affix/kind already use for listings saved even earlier
     than that. */
  function asPropertyEntry(p) {
    return typeof p === "string" ? { id: null, text: p, value: null } : p;
  }

  /* A weapon's own handedness+type line ("Two Handed Axe", "Claw", "Bow",
     ...) — GGG shows this directly under the item's own name, not mixed
     into the property block below it. Detected generically as the *first*
     captured property having no ":" and no parsed value, rather than a
     hardcoded list of weapon classes to maintain — every other
     .item-property line is a real "Label: value" pair; this is the one
     kind that isn't. Returns null (nothing to pull out) for anything else,
     including a listing saved before properties existed at all. */
  function itemClassText(listing) {
    const first = (listing.properties ?? [])[0];
    if (!first) return null;
    const prop = asPropertyEntry(first);
    return !prop.text.includes(":") && prop.value == null ? prop.text : null;
  }

  const SPECIAL_PROPERTIES = /^(Intangibility)\b/i;
  /* Item Level and the Requires line — shared with propEntries below,
     which excludes these from the compare modal's star/sort mechanism
     entirely (see the note there for why), so both stay in sync off one
     pattern rather than two copies that could drift apart. */
  const LEVEL_INFO_PROPERTIES = /^(Item Level|Requires)\b/i;
  function splitBaseProperties(properties, hasAdditionalDefenses) {
    const levelInfo = [];
    const special = [];
    const stats = [];
    const supersededByAdditional = /^(Armour|Evasion(?: Rating)?|Energy Shield|Ward)\b/i;
    for (const prop of properties) {
      if (LEVEL_INFO_PROPERTIES.test(prop.text)) { levelInfo.push(prop); continue; }
      if (SPECIAL_PROPERTIES.test(prop.text)) { special.push(prop); continue; }
      if (hasAdditionalDefenses && supersededByAdditional.test(prop.text)) continue;
      stats.push(prop);
    }
    return { levelInfo, special, stats };
  }

  /* One property's own line, plain (no click-to-sort) — the version a
     lone listing's own card uses, since there's no other listing to sort
     against; see comparePropertyCell in openCompareModal for the
     interactive version the compare modal renders instead. */
  function propertyLineNode(prop) {
    return el("div", { class: "ph-item-property-line", text: prop.text });
  }

  /* The full property display for one listing — up to four visually
     separated groups, joined by a *small* divider rather than the more
     prominent one between implicit/explicit mods (ph-item-divider-small
     vs ph-item-divider), matching GGG's own lighter touch here: Item Level/Requires Level, then
     Intangibility (see SPECIAL_PROPERTIES), then Quality (plus Armour/
     Evasion Rating/Energy Shield when there's nothing more specific to
     show instead — see splitBaseProperties), then the itemPopupAdditional
     block (the quality-normalized Armour/Evasion/Energy Shield values
     plus Base Percentile, always last within its own group — see
     itemAdditionalStats). Any group that's empty for this particular
     listing (e.g. a jewel has no defenses at all) is skipped entirely
     rather than leaving a stray divider with nothing on one side of it.
     `renderProp` builds one property's own line — propertyLineNode's
     plain version for a lone listing, or the compare modal's own
     clickable/sortable version — mirroring how groupedModNodes takes a
     renderMod callback for the same reason. */
  /* Enchant mods ("8% increased Explicit Physical Modifier magnitudes",
     weapon/helm enchantments, ...) belong in the header block as their
     own divided group, not mixed into the regular mods list below, the
     same treatment Intangibility gets.
     Detected via mod.kind === "enchant" (see modLines — an id-prefix
     signal confirmed real via a captured network request, not a guessed
     CSS class). Property-shaped (value: null — an enchant isn't meant to
     be sortable here the way a real property stat is) so it can reuse
     whatever renderProp callback itemPropertyBlocks was already given
     for everything else, rather than needing its own render path.
     excludeEnchantMods below is the other half of this — what keeps
     these out of the regular mods list once they're pulled out here. */
  function enchantEntries(listing) {
    return (listing.mods ?? [])
      .filter((m) => typeof m === "object" && m.kind === "enchant")
      .map((m) => ({ id: null, text: m.text, value: null }));
  }

  /* The mods list minus whatever enchantEntries above already pulled
     into the header block — everything else (implicit/explicit/pseudo/
     crafted/fractured/unclassified) stays in the regular mods
     rendering. */
  function excludeEnchantMods(mods) {
    return (mods ?? []).filter((m) => !(typeof m === "object" && m.kind === "enchant"));
  }

  function itemPropertyBlocks(listing, renderProp = propertyLineNode) {
    const additionalStats = (listing.additionalStats ?? []).map(asPropertyEntry);
    let properties = (listing.properties ?? []).map(asPropertyEntry);
    /* The class line (see itemClassText) renders separately, directly
       under the item's title — drop it here so it doesn't also show up
       a second time as an ordinary property line. */
    if (itemClassText(listing) != null) properties = properties.slice(1);
    const { levelInfo, special, stats } = splitBaseProperties(properties, additionalStats.length > 0);
    const enchants = enchantEntries(listing);
    /* Each group's own color, matching GGG's own item popup — special is Intangibility-only today
       (see SPECIAL_PROPERTIES), so its own green applies to that; enchant
       gets the same blue family GGG uses for it. Neither is pixel-sampled
       from a real screenshot the way the mod-text colors below started
       from, so treat these as a close approximation, adjustable once
       actually seen live. levelInfo/stats/additionalStats stay
       uncolored (the default ink/muted tone already in place). */
    const groups = [
      { entries: levelInfo, variant: null },
      { entries: special, variant: "special" },
      { entries: enchants, variant: "enchant" },
      { entries: stats, variant: null },
      { entries: additionalStats, variant: null },
    ].filter((g) => g.entries.length);

    const nodes = [];
    groups.forEach((group, i) => {
      if (i > 0) nodes.push(el("hr", { class: "ph-item-divider-small" }));
      const variantClass = group.variant ? ` ph-item-properties-${group.variant}` : "";
      nodes.push(el("div", { class: `ph-item-properties${variantClass}` }, group.entries.map(renderProp)));
    });
    return nodes;
  }

  function modRollValue(text) {
    const match = text.match(/-?\d[\d,]*\.?\d*/);
    if (!match) return null;
    const value = parseFloat(match[0].replace(/,/g, ""));
    return Number.isFinite(value) ? value : null;
  }

  /* A dual-range mod's own rendered text — "Adds 45 to 75 Physical
     Damage" — has two numbers, not one, and modRollValue above only ever
     captures the first (45). Confirmed wrong via a real side-by-side
     comparison against GGG's own working search: the correct search
     value for this exact mod is 60, the average of both numbers, not
     either endpoint alone. Matches the first "<number> to <number>"
     substring specifically (requiring a real number, not just any word,
     on both sides of "to") so this doesn't misfire on a mod whose text
     merely contains the word "to" without flanking numbers — "+34 to
     Intelligence" (no second number after "to"), "10% chance to Poison
     on Hit" (no number immediately before "to") — both correctly fail to
     match and fall through to modRollValue's own single-number read
     instead. A mod with two "to"s in its own text ("Adds 2 to 3 Fire
     Damage to Spells and Attacks") still matches the *first* one
     correctly, since regex scanning is left to right. null (not this
     kind of mod at all) falls through to modRollValue the same way a
     mod with no roll at all already does. */
  function dualRangeAverage(text) {
    const match = text.match(/(-?[\d.]+)\s+to\s+(-?[\d.]+)/i);
    if (!match) return null;
    const a = parseFloat(match[1]);
    const b = parseFloat(match[2]);
    return Number.isFinite(a) && Number.isFinite(b) ? (a + b) / 2 : null;
  }

  /* A mod's possible roll range, straight from GGG's own display — a
     sibling <span class="lc l ..."><span class="d">[low—high]</span></span>
     right after the mod's main stat span, present on implicit and
     explicit mods alike (verified 2026-08 against several real magic
     items' outerHTML — e.g. "+35 to Strength" carrying "[33—37]" right
     beside it). Only handles a single [low—high] (or a fixed [n], which
     becomes {min: n, max: n}) — a two-part mod like "Adds X to Y Damage"
     shows a dual range ("[110—150 to 223—260]", one range per number in
     the mod's own text), which modRollValue above doesn't capture two
     values for either, so there's nothing to pair a second range with —
     skipped (null) rather than guessed at, same as modRollValue already
     does for a mod with no roll at all. */
  function parseModRoll(mod) {
    const rangeText = mod.querySelector(".lc.l .d")?.textContent ?? "";
    if (!rangeText || rangeText.includes(" to ")) return null;

    const dual = rangeText.match(/(-?[\d.]+)\s*[—-]\s*(-?[\d.]+)/);
    if (dual) {
      const min = parseFloat(dual[1]);
      const max = parseFloat(dual[2]);
      return Number.isFinite(min) && Number.isFinite(max) ? { min, max } : null;
    }

    const single = rangeText.match(/-?[\d.]+/);
    if (!single) return null;
    const n = parseFloat(single[0]);
    return Number.isFinite(n) ? { min: n, max: n } : null;
  }

  /* ------------------------------------------------------- signed rolls ---- */

  /* A "N% reduced X" modifier's text carries no sign, while its range is
     signed. A value that only fits the range once negated is flipped. */
  function signedModValue(mod) {
    const { value, range } = mod;
    if (value == null || !range) return value;
    if (value >= range.min && value <= range.max) return value;
    if (-value >= range.min && -value <= range.max) return -value;
    return value;
  }

  /* -------------------------------------------------------------- render ---- */

  /* The open build's folders, and the sub-folders its items are filed in. */
  function buildContext(folders, pageLocation, lastSeenLeagues, openBuild) {
    const parents = openBuild ? folders.filter((f) => f.version === "2" && !f.archivedAt
      && !f.parentId && PH.builds.isSame(f.solvedBuild, openBuild)) : [];
    const subs = parents.flatMap((f) => PH.subfolders.childrenOf(folders, f.id));
    const filed = (l) => subs.some((s) => s.id === l.folderId) && PH.builds.isSame(l.solvedBuild, openBuild);
    return { pageLocation, lastSeenLeagues, folders, openBuild, parents, subs, filed };
  }

  /* The same folder the build has on Bookmarks, holding its saved items. */
  function hungFolder(context, forThisGame, hung, look, pinned = false) {
    const { parents, subs, filed } = context;
    const main = parents.find((f) => f.color) ?? parents[0]; // as the nameplate chooses
    const worn = look.find((f) => f.color) ?? look[0]; // the build's own, with no folder linked
    const { cls, style } = PH.icons.folderTint(worn?.color, true, worn?.rows, worn?.font, worn?.second);
    /* What opens from these items wears the build's colors. */
    context = { ...context, dress: { cls, style, shade: worn?.color ?? PH.icons.usualLook().color ?? null } };
    const own = el("div", { class: "ph-folder-body ph-hung-list" }, ...hung.map((l) => listingRow(l, context)));
    const folder = el("div", { class: `ph-folder ph-folder-built${cls}`, style }, own);
    const drop = el("div", { class: "ph-hung ph-hung-saved" }, folder);
    const slotOf = (sub) => (sub?.piece?.slot ? PH.subfolders.slotKey(sub.piece) : null);
    for (const sub of subs) {
      const members = forThisGame.filter((l) => l.folderId === sub.id && filed(l));
      /* What the slot's price is the cheapest of: those in another sub-folder for
         it too, and only what the total can count. */
      const choices = slotOf(sub) && forThisGame.filter((l) => filed(l) && worth(l) > 0
        && slotOf(subs.find((s) => s.id === l.folderId)) === slotOf(sub));
      own.append(subBox(sub, parents.find((f) => f.id === sub.parentId), members, context, choices));
    }
    /* On Saved it is pinned to the foot of a long list, as Bookmarks' Register
       row is. */
    if (main) own.append(el("div", { class: `ph-sub-actions${pinned ? " ph-folder-add" : ""}` }, PH.subfolders.addButton(main, "wide")));
    wireHungDrag(drop, context);
    return drop;
  }

  /* A build's items and sub-folders, for the Builds tab's folder of them. */
  async function buildItems(build) {
    const { savedListings: listings, leagues, folders } = await PH.store.readAll();
    const pageLocation = PH.location.current();
    /* Items shown as being on the build: looked at, searched and crafted here,
       and managed elsewhere. */
    const context = { ...buildContext(folders, pageLocation, leagues, build), onBuild: true };
    const forThisGame = listings.filter((l) => (l.location?.version ?? "1") === pageLocation.version);
    const hung = forThisGame.filter((l) => PH.builds.isSame(l.solvedBuild, build) && !context.filed(l));
    dragBuild = build;
    return hungFolder(context, forThisGame, hung, await PH.builds.lookOf(build, folders));
  }

  /* One gradient across a row of small buttons: each is told which slice of
     it to show. */
  function sweep(tools) {
    const icons = [...tools.querySelectorAll(".ph-icon-btn:not(.ph-rerun-link)")];
    icons.forEach((b, i) => {
      b.style.setProperty("--i", i);
      b.style.setProperty("--n", icons.length);
    });
  }

  async function render(container) {
    /* One readAll() instead of four separate getters — each of those
       internally re-reads all of storage on its own, so firing them
       concurrently still meant four redundant full round-trips instead of
       one on every Saved-tab render. */
    const { savedListings: listings, leagues: lastSeenLeagues, savedGroups: groups, folders } =
      await PH.store.readAll();
    const pageLocation = PH.location.current();
    /* The build the bar shows, for adding a listing to it in one click. */
    const openBuild = pageLocation.version === "2" ? (await PH.builds.target()).build : null;
    const context = buildContext(folders, pageLocation, lastSeenLeagues, openBuild);
    const { subs, filed } = context;
    dragBuild = openBuild;

    const forThisGame = listings.filter((l) => (l.location?.version ?? "1") === pageLocation.version);

    /* A folder is named as soon as it is made. */
    const newFolder = () => button("＋ New folder", {
      class: "ph-btn ph-btn-primary ph-register ph-new-folder",
      onClick: async () => {
        const group = await PH.store.createSavedGroup("New folder", true);
        setEditing({ kind: "rename-group", entryId: group.id, fresh: true });
      },
    });

    if (forThisGame.length === 0 && !subs.length && !groups.some((g) => g.kept)) {
      container.append(empty("No saved items yet. Use the save button on a trade result to snapshot it here."));
      container.append(newFolder());
      return;
    }

    const tray = PH.builds.trayOpen();
    const hung = tray
      ? forThisGame.filter((l) => hangs(l, openBuild) && !filed(l)) : [];
    if (tray && (hung.length || subs.length)) container.append(hungFolder({ ...context, onBuild: true }, forThisGame, hung,
      await PH.builds.lookOf(openBuild, folders), true));
    const list = el("div", { class: "ph-saved-list" });
    wireGroupDrag(list);
    renderList(list, forThisGame, groups, context, await PH.store.getSavedOrder());
    container.append(list);
    container.append(newFolder());

    ungroupZoneEl = ungroupedDropZone();
    container.append(ungroupZoneEl);
    container.append(listTools(forThisGame));
  }

  /* A bar at the foot of the panel; its menu slides up over the list and holds
     the ways to delete several items at once. */
  let toolsOpen = false;
  let closeTools = null;
  function listTools(forThisGame) {
    const root = el("div", { class: toolsOpen ? "ph-backup ph-backup-open" : "ph-backup" });
    const title = el("span", { text: "Bulk Delete" });
    const toggle = el("button", {
      type: "button",
      class: "ph-backup-toggle",
      "aria-expanded": String(toolsOpen),
      onclick: () => setOpen(!toolsOpen),
    }, title, el("span", { class: "ph-backup-chevron", text: "▴" }));
    function setOpen(open) {
      toolsOpen = open;
      root.classList.toggle("ph-backup-open", open);
      toggle.setAttribute("aria-expanded", String(open));
    }

    let clearing = clearToolbar(forThisGame);
    const menu = el("div", { class: "ph-backup-menu" }, clearing);

    const tally = el("span");
    const pill = el("div", { class: "ph-picked-pill" }, tally,
      PH.ui.iconButton("✕", {
        title: "Clear selection",
        class: "ph-picked-clear",
        onClick: () => {
          selected.clear();
          for (const row of document.querySelectorAll("#ph-panel .ph-saved-picked")) row.classList.remove("ph-saved-picked");
          repaintPicked();
        },
      }));
    const count = () => forThisGame.filter((l) => selected.has(l.id)).length;
    const paintPill = () => {
      pill.hidden = !count();
      tally.textContent = `${count()} Item${count() === 1 ? "" : "s"} Selected`;
    };
    paintPill();
    repaintPicked = () => {
      paintPill();
      const next = clearToolbar(forThisGame);
      clearing.replaceWith(next);
      clearing = next;
    };
    root.append(pill, menu, toggle);

    /* A click anywhere else, or Escape, puts the menu away. */
    closeTools?.abort();
    closeTools = new AbortController();
    const { signal } = closeTools;
    document.addEventListener("click", (e) => {
      if (toolsOpen && !e.composedPath().includes(root) && !e.target.closest?.(".ph-ask")) setOpen(false);
    }, { capture: true, signal });
    document.addEventListener("keydown", (e) => {
      if (toolsOpen && e.key === "Escape") setOpen(false);
    }, { signal });
    return root;
  }

  /* The open build's own items hang from its bar. Ones grouped by hand stay
     with their group. */
  const hangs = (listing, build) => !listing.groupId && PH.builds.isSame(listing.solvedBuild, build);
  /* `grouped` takes those kept in a Saved folder too, for the Builds tab, where
     there is nowhere else to show them. */
  async function hungItems(build, { grouped = false } = {}) {
    const version = PH.location.current().version;
    const { savedListings, folders } = await PH.store.readAll();
    /* Those in one slot's sub-folder are choices for it. */
    const { subs, filed } = buildContext(folders, null, null, build);
    const slots = new Map(subs.filter((f) => f.piece?.slot).map((f) => [f.id, PH.subfolders.slotKey(f.piece)]));
    return savedListings.filter((l) => (l.location?.version ?? "1") === version
      && (grouped ? PH.builds.isSame(l.solvedBuild, build) : hangs(l, build)))
      .map((l) => (slots.has(l.folderId) && filed(l) ? { ...l, alike: slots.get(l.folderId) } : l));
  }

  const latestOf = (l) => l.priceHistory?.at(-1) ?? l.priceAtSave ?? null;
  const worth = (l) => {
    const price = latestOf(l);
    return price ? PH.prices.chaosEquivalentOf(price.amount, price.currency) : null;
  };

  /* The last few totals of each build's saved items, for the same trend a
     folder's Total Cost shows. */
  const TOTALS_KEY = "ph.savedTotals";
  const totals = () => {
    try { return JSON.parse(localStorage.getItem(TOTALS_KEY)) ?? {}; } catch { return {}; }
  };
  const keepTotals = (all) => localStorage.setItem(TOTALS_KEY, JSON.stringify(all));
  function totalHistory(build, items) {
    const all = totals();
    const history = all[PH.builds.key(build)] ?? [];
    if (!PH.prices.currentRate()) return history;
    const priced = items.filter((l) => worth(l) > 0);
    /* Nothing priced is no total; one under a chaos is still one. */
    if (!priced.length) return [];
    const parts = Object.fromEntries(priced.map((l) => [l.id, [latestOf(l).amount, latestOf(l).currency, l.alike]]));
    const amount = [...PH.store.countedParts(parts).values()]
      .reduce((sum, [n, currency]) => sum + PH.prices.chaosEquivalentOf(n, currency), 0);
    const next = PH.store.nextTotals(history,
      priced.map((l) => ({ id: l.id, price: latestOf(l), first: (l.priceHistory?.length ?? 0) < 2, alike: l.alike })),
      { amount, currency: "chaos", capturedAt: Date.now() });
    if (PH.store.sameTotals(history, next)) return history;
    keepTotals({ ...all, [PH.builds.key(build)]: next });
    return next;
  }
  function resetTotal(build) {
    const all = totals();
    const history = all[PH.builds.key(build)];
    if (history) keepTotals({ ...all, [PH.builds.key(build)]: history.slice(-1) });
    PH.panel.refresh();
  }

  function forgetTotal(build) {
    const { [PH.builds.key(build)]: gone, ...rest } = totals();
    if (gone) keepTotals(rest);
  }

  async function clearPrices(build, items) {
    for (const l of items) {
      if (l.priceHistory?.length > 1) {
        await PH.store.updateSavedListingSnapshot(l.id, { priceHistory: l.priceHistory.slice(-1) });
      }
    }
    resetTotal(build); // the total's history goes too, and the panel is redrawn
  }

  /* A build's sub-folder, holding the saved items filed in it. */
  function subBox(sub, parent, members, context, choices) {
    const name = `saved:${sub.id}`;
    const open = PH.bookmarks.isOpen(name);
    const flip = () => {
      PH.bookmarks.setExpanded(name, !open);
      PH.panel.refresh();
    };
    /* Something to weigh them against: a worn piece, or each other. */
    const weighable = sub.piece ? members.length > 0 : members.length > 1;
    const tint = PH.icons.subTint(sub, parent);
    const [linker, more, badge] = PH.subfolders.controls(sub, parent);
    const box = el("div", { class: "ph-folder ph-sub" + tint.cls, style: tint.style, dataset: { sub: sub.id } },
      el("div", { class: `ph-folder-head ${open ? "ph-open" : ""}`.trim(),
        onclick: (e) => { if (!e.target.closest("button, .ph-menu-wrap, .ph-menu, .ph-folder-total")) flip(); } },
        badge,
        linker,
        el("button", { type: "button", class: "ph-folder-toggle", "aria-expanded": String(open), onclick: flip },
          el("span", { class: "ph-folder-title", text: sub.title, overflowTitle: sub.title })),
        choices ? PH.bookmarks.cheapestBadge(choices, "2", "the saved items' total") : null,
        members.length ? foldButton(members.map((m) => m.id), () => PH.bookmarks.setExpanded(name, true)) : null,
        weighable ? button(`Compare (${members.length + (sub.piece ? 1 : 0)})`, {
          class: "ph-saved-group-compare",
          title: sub.piece ? `Compare with ${sub.piece.name}` : "Compare these items side by side",
          onClick: async (event) => {
            const pressed = event.currentTarget, label = pressed.textContent;
            pressed.disabled = true;
            pressed.textContent = "Opening…";
            try { await compareSub(sub, parent, members, context); } finally {
              pressed.disabled = false;
              pressed.textContent = label;
            }
          },
        }) : null,
        more));
    if (open) {
      box.append(el("div", { class: "ph-folder-body" }, members.length
        ? members.map((l) => listingRow(l, context))
        : el("div", { class: "ph-folder-empty", text: "Drag a saved item here." })));
    }
    return box;
  }

  /* The worn piece, if one is linked, goes first. */
  async function compareSub(sub, parent, members, context) {
    const gear = sub.piece
      ? PH.subfolders.worn(await PH.find.gear(parent.solvedBuild), sub.piece) : null;
    if (sub.piece && !gear?.text) toast("Read your gear on the Builds tab to include the worn piece.", { error: true });
    const equipped = gear?.text
      ? [{ ...PH.find.wornListing(gear, PH.builds.key(parent.solvedBuild), await PH.find.affixesOf(gear)), id: "equipped", equipped: true }] : [];
    if (equipped.length + members.length < 2) return;
    openCompareModal({ title: sub.title }, [...equipped, ...members], context.folders);
  }

  function renderList(list, forThisGame, groups, context, order) {
    const loose = forThisGame.filter((l) => !hangs(l, context.openBuild) && !context.filed(l));
    const allEntries = buildGroups(loose, groups);
    /* Folders dragged into an order keep it; the rest follow as they were saved. */
    const rank = (entry) => (order.includes(entry.id) ? order.indexOf(entry.id) : order.length);
    const entries = allEntries.sort((a, b) => rank(a) - rank(b) || a.sortIndex - b.sortIndex);

    list.replaceChildren();
    if (entries.length === 0) {
      list.append(empty(loose.length < forThisGame.length ? "Nothing else saved." : "No saved items yet."));
      return;
    }

    for (const entry of entries) if (entry.kind === "group") list.append(groupRow(entry, context));
    /* Folders are reordered by their titles, and dragged out to delete. */
    makeSortable(list, {
      handleSelector: ".ph-saved-group-head",
      fixed: ".ph-saved-ungrouped",
      onReorder: async (ids) => {
        await PH.store.orderSavedFolders(ids.filter((id) => id !== "ungrouped"));
        PH.panel.refresh();
      },
      onOut: (id) => deleteFolder(entries.find((entry) => entry.id === id)),
    });
    /* Items in no group have one of their own, after the rest. */
    const singles = entries.filter((entry) => entry.kind !== "group").map((entry) => entry.listing);
    if (singles.length) {
      list.append(groupRow({ kind: "group", manual: false, loose: true, id: "ungrouped",
        title: `Ungrouped (${singles.length})`, members: singles }, context));
    }
  }

  /* Pulls one listing back out of whatever group it's in — dropping it
     anywhere in the list that isn't another row (see wireGroupDrag's own
     drop handler) triggers this, rather than a dedicated "drag here"
     drop zone a first version had. That zone didn't work reliably in
     practice; the simpler rule instead: drag a grouped listing out into
     open space to ungroup it, the same way dragging it onto another
     listing groups it. The only
     other way to ungroup one is the group's own "Ungroup" menu action,
     which dissolves the *whole* group; this is the one-listing-at-a-time
     equivalent. If that was the second-to-last member of its old group,
     setListingGroup itself dismantles that group (see the store.js
     comment there), same as it already does when moving a listing into
     a *different* group. */
  async function removeFromGroup(id) {
    const listings = await PH.store.getSavedListings();
    const listing = listings.find((l) => l.id === id);
    if (!listing?.groupId) return;

    await PH.store.setListingGroup(id, null);
    PH.panel.refresh();
  }

  /* A group's own card: a header (collapse toggle + title + member count,
     plus a rename/ungroup menu) over its members, each rendered exactly
     like a standalone listingRow. The header itself is also a valid drop
     target — targeting the group's first member is enough, since
     groupListings just looks up whatever group *that* listing is already
     in — and stays one whether the group is open or collapsed, so you
     can drag another listing onto a collapsed group without opening it
     first. */
  function editGroup(entry) {
    /* An automatic group becomes a folder at its first change, not on opening. */
    let made = null;
    const make = () => (made ??= (async () => {
      const group = await PH.store.createSavedGroup(entry.title);
      for (const member of entry.members) await PH.store.setListingGroup(member.id, group.id);
      await PH.store.renameInSavedOrder(entry.id, group.id);
      return group.id;
    })());
    const write = entry.manual ? PH.store.styleSavedGroup
      : async (changes) => PH.store.styleSavedGroup({ ...changes, id: await make() });
    PH.bookmarks.editFolder({ ...entry.look, id: entry.id, title: entry.look?.title ?? entry.title,
      version: PH.location.current().version }, undefined, write);
  }

  /* The folder and what is in it, into the recycle bin. */
  async function deleteFolder(entry) {
    const ids = new Set(entry.members.map((m) => m.id));
    const elsewhere = (await PH.store.getSavedListings()).some((l) => l.groupId === entry.id && !ids.has(l.id));
    if (ids.size) await PH.store.deleteSavedListings([...ids], { folder: elsewhere ? null : entry.id });
    else if (!elsewhere) await PH.store.deleteEmptyGroup(entry.id);
    if (elsewhere) toast("The folder stays: it still holds items from the other game.");
    PH.panel.refresh();
  }

  function groupRow(entry, context) {
    const isOpen = !collapsedGroups().has(entry.id);
    const kind = entry.loose ? " ph-saved-ungrouped" : entry.kept ? " ph-saved-group-kept" : "";
    /* A Saved folder wears its own look, or the palette's as a bookmark folder
       with none does. */
    const look = entry.look ?? {};
    const dress = PH.icons.folderTint(look.color, false, look.rows, look.font, look.second);
    const wrap = el("div", { class: `ph-saved-group${kind}${dress.cls}`, style: dress.style, dataset: { id: entry.id } });
    wrap.phSetOpen = (open, quiet) => {
      if (open && !isOpen) { setGroupCollapsed(entry.id, false); return PH.panel.refresh(); }
      wrap.classList.toggle("ph-saved-group-shut", !open);
      const chevron = wrap.querySelector(":scope > .ph-saved-group-head .ph-saved-group-chevron");
      if (chevron) chevron.textContent = open ? "▾" : "▸";
      wrap.querySelector(":scope > .ph-saved-group-head .ph-saved-group-toggle")?.setAttribute("aria-expanded", String(open));
      if (!quiet) setGroupCollapsed(entry.id, !open);
    };
    const rarity = !entry.loose && highestRarity(entry.members);
    if (rarity) wrap.classList.add(`ph-rarity-${rarity}`);

    if (editing?.kind === "rename-group" && editing.entryId === entry.id) {
      const { fresh } = editing;
      const form = inlineForm({
        value: fresh ? "" : entry.title,
        placeholder: fresh ? "Folder name" : "Folder name",
        submitLabel: "Save",
        onSubmit: async (title) => {
          if (entry.manual) {
            await PH.store.renameSavedGroup(entry.id, title);
          } else {
            const group = await PH.store.createSavedGroup(title);
            for (const member of entry.members) await PH.store.setListingGroup(member.id, group.id);
            await PH.store.renameInSavedOrder(entry.id, group.id);
          }
          if (!fresh) return setEditing(null);
          /* A new folder is left open on its own. */
          openOnly(entry.id);
          editing = null;
          await PH.panel.refresh();
          PH.scrollDock.show(entry.id);
        },
        onCancel: () => setEditing(null),
      });
      wrap.append(form);
      if (fresh) PH.ui.askName(form, `folder-name-${entry.id}`);
    } else {
      /* Just the chevron + title now — the count used to live in here too,
         but it's now the Compare button below, and buttons can't nest
         inside another button (invalid HTML, unreliable clicks), so it
         has to be a sibling instead. */
      const toggle = el("button", {
        type: "button",
        class: "ph-saved-group-toggle",
        "aria-expanded": String(isOpen),
        /* By what is on screen, as scrolling may have shut it. */
        onclick: () => {
          const open = !isOpen || wrap.classList.contains("ph-saved-group-shut");
          setGroupCollapsed(entry.id, !open);
          PH.scrollDock.mine(entry.id, open);
          PH.panel.refresh();
        },
      },
        el("span", { class: "ph-saved-group-chevron", text: isOpen ? "▾" : "▸" }),
        /* overflowTitle — .ph-saved-group-title's own CSS
           ellipsis-truncates a long one, so this is the only way to read
           the rest without renaming the group. */
        el("span", { class: "ph-saved-group-title", text: entry.title, overflowTitle: entry.title })
      );

      const compareBtn = button(
        `Compare (${entry.members.length})`,
        {
          class: "ph-saved-group-compare",
          title: "Compare every item in this folder side by side",
          onClick: () => openCompareModal(entry, entry.members, context.folders),
        }
      );

      const ids = entry.members.map((m) => m.id);
      const foldBtn = foldButton(ids, () => {
        setGroupCollapsed(entry.id, false);
        PH.scrollDock.mine(entry.id, true);
      });

      /* Its picture, once it has one, opens the editor, as a bookmark folder's does. */
      const badge = look.icon ? el("button", { type: "button", class: "ph-folder-icon", "aria-label": "Edit folder",
        onclick: () => editGroup(entry) }, PH.icons.render(look.icon, { quiet: true })) : null;

      const head = el("div", {
        class: "ph-saved-group-head",
        /* Dropped on a group's title, an item joins it; the loose ones have none to join. */
        dataset: entry.members.length && !entry.loose ? { listingId: entry.members[0].id } : {},
      },
        badge,
        toggle,
        el("div", { class: "ph-saved-group-actions" },
          entry.members.length > 1 && !entry.loose ? compareBtn : null,
          entry.members.length ? foldBtn : null,
          entry.loose ? null : menu([
            { label: "Rename folder", onClick: () => setEditing({ kind: "rename-group", entryId: entry.id }) },
            { label: "Edit folder", onClick: () => editGroup(entry) },
            { label: "Ungroup", disabled: !(entry.manual && entry.members.length),
              onClick: async () => { await PH.store.ungroupListings(entry.id); PH.panel.refresh(); } },
            { label: "Delete folder", danger: true, onClick: () => deleteFolder(entry) },
          ])
        )
      );
      wrap.append(head);
    }

    if (isOpen) {
      const members = el("div", { class: "ph-saved-group-members" });
      for (const listing of entry.members) members.append(listingRow(listing, context));
      if (!entry.members.length) members.append(el("div", { class: "ph-folder-empty", text: "Drag a saved item here." }));
      wrap.append(members);
    }

    return wrap;
  }

  /* ---------------------------------------------------------- compare modal ---- */
  /*
     A one-off overlay just for this feature, not a shared PH.ui
     primitive — Compare is the only thing in the panel that needs a real
     popup-over-everything overlay right now. Only one open at a time,
     same "close whatever's already open" rule PH.ui.hoverPopup already
     uses for its own singleton popup.
  */

  let openCompareBackdrop = null;

  function closeCompareModal() {
    openCompareBackdrop?.remove();
    openCompareBackdrop = null;
    document.removeEventListener("keydown", onCompareModalKeydown);
  }

  function onCompareModalKeydown(e) {
    if (e.key === "Escape") closeCompareModal();
  }

  /* A clicked mod's rolled value for one listing, matched by the stat's
     own internal id (not its rendered text, which differs per listing
     since the rolled value is baked into it) — null if this listing
     doesn't carry that stat at all, or carries it as a plain pre-mod-id
     string (see the schema note on savedListings.mods in store.js). */
  /* A modifier's line is matched by kind and wording, as the stars match it, so
     pasted and worn items, which carry no stat ids, sort with the rest. */
  const modSortKey = (mod) => `${mod.kind ?? ""}|${modKey(mod)}`;

  function modValueFor(listing, sortKey) {
    const mod = (listing.mods ?? []).find((m) => typeof m === "object" && modSortKey(m) === sortKey);
    return mod?.value ?? null;
  }

  /* Same idea as modValueFor, but for a property/additionalStats entry
     (see itemProperties/itemAdditionalStats) — checked across both
     arrays since either could hold the clicked id and a listing has no
     reason to know which one a given field id came from. */
  function propValueFor(listing, id) {
    const all = [...(listing.properties ?? []), ...(listing.additionalStats ?? [])].map(asPropertyEntry);
    return all.find((p) => p.id === id)?.value ?? null;
  }

  /* Where a mod's own rolled value sits within its possible range, 0–100
     (100 = the best possible roll) — the compare modal's own take on the
     value+MAX bar Awakened PoE Trade shows. null when there's nothing
     meaningful to show: no range captured (see parseModRoll — a legacy
     listing, a flag mod with nothing to roll, or a dual-range mod that
     isn't parsed), or a fixed range with no spread to speak of (min ===
     max, e.g. "+2 to Level of Socketed Gems" always rolling exactly 2). */
  function modQuality(mod) {
    if (!mod.range || mod.value == null) return null;
    const { min, max } = mod.range;
    if (max === min) return null;
    /* signedModValue (see above) flips a "N% reduced X"
       mod's parsed-positive value negative when that's the only way it
       lands inside its own range — the same correction this bar needs so
       a reduced-stat mod doesn't clamp to a flat 100% every time. */
    const value = signedModValue(mod);
    const pct = ((value - min) / (max - min)) * 100;
    return Math.max(0, Math.min(100, Math.round(pct)));
  }

  /* Hovering a mod's own (min-max) range shows the two-tone quality bar
     (see modQuality) plus a plain "N% of range"
     line, via PH.ui.hoverPopup: the inline
     display is just the compact "(min-max)" text already appended
     to the mod's own line, with the bar and percentage on hovering
     it instead of competing for space in every row all the time. Two
     separate lines in the popup (the bar, then the percentage text), not
     one line combining both. No-op if there's
     nothing meaningful to show (no range, or min === max — see
     modQuality). */
  function wireModRangeHover(node, mod) {
    const quality = modQuality(mod);
    if (quality == null) return;
    /* Reuses the same red/green (ph-compare-mod-range-min/-max) already
       used for the inline (min-max) range text elsewhere in this file,
       so a worst/best roll reads the same color — bar fill and label
       alike — whether it's the compact inline text or this popup. */
    const labelClass = quality === 0 ? "ph-compare-mod-range-min" : quality === 100 ? "ph-compare-mod-range-max" : "";
    /* A 0% fill is 0 width — invisible, so a Min Roll would show as a
       blank bar instead of a red one. Fill it fully red instead so the
       worst-possible roll still reads as a clearly "full" (bad) bar,
       matching the Max Roll's already-full green bar at the other end. */
    const barWidth = quality === 0 ? 100 : quality;
    const bar = el("span", { class: "ph-compare-mod-bar" },
      el("span", { class: `ph-compare-mod-bar-fill ${labelClass}`.trim(), style: `width:${barWidth}%` })
    );
    const label = el("span", {
      class: labelClass,
      text: quality === 0 ? "Min Roll" : quality === 100 ? "Max Roll" : `${quality}% of range`,
    });
    PH.ui.hoverPopup(node, [el("div", { class: "ph-compare-mod-quality" }, bar, label)]);
  }

  /* Where a modifier came from: what was recorded as its source, else its kind. */
  const sourceOf = (mod) => (typeof mod === "object" ? mod.origin ?? mod.kind : "");

  /* A modifier's row, as Item Details draws one: fractured, desecrated and
     crafted ones have their own colors. */
  function modRowClass(mod) {
    const source = sourceOf(mod);
    return `ph-detail-row${/^(fractured|desecrated|crafted)$/.test(source) ? ` ph-detail-${source}` : ""}`;
  }

  /* What the tier column says of a modifier without a tier of its own. */
  const MARKS = { implicit: "I", skill: "I", crafted: "C", fractured: "F" };

  /* A "total" summary line is said more quietly than a modifier. */
  const pseudoInk = (mod) => (typeof mod === "object" && mod.kind !== "implicit" && isPseudoMod(mod) ? "ph-compare-mod-text-pseudo" : "");

  /* A mod's identity for the compare modal's shared/best-value highlight
     (modShareCounts/modBestValues/compareModCell) — the mod's own
     rendered text with every number stripped out to a single "#"
     placeholder, so "+97 to maximum Life" and "+92 to maximum Life" (or
     "Adds 45 to 75 Physical Damage" vs "Adds 62 to 129 Physical Damage")
     key identically regardless of what actually rolled.

     Deliberately NOT keyed by mod.id: two listings with what is visibly
     the exact same mod (same wording, same roll range) can carry
     different ids for it, and there's no way in this environment to inspect GGG's
     own id assignment closely enough to say why one mod's id lined up
     and another's didn't. Matching on the displayed text instead
     sidesteps whatever that inconsistency was rather than chasing it
     blind, and has a second real benefit: it naturally unifies a legacy
     plain-string mod (saved before ids/values existed) with a modern
     object-shaped one sharing the same template — an id-based key never
     could, since a legacy mod has no id to compare at all. Every listing
     being compared here is a different roll of the same base item, so
     two mods landing on the same stripped template are, in practice,
     always the same underlying stat. */
  function modKey(mod) {
    const text = (typeof mod === "object" ? mod.text : mod) ?? "";
    return text.replace(/-?\d[\d,]*\.?\d*/g, "#").trim();
  }

  /* The shared engine behind all eight modXxx/propXxx counting functions
     below (modShareCounts/modBestValues/modUniformValues/modStarCounts and
     their prop* counterparts) — mods and properties get IDENTICAL
     treatment (how many listings carry each distinct one, the highest
     value seen for it, whether every carrier agrees on that value, and
     how many of a listing's own entries earn compareModCell/
     comparePropertyCell's star), just over different entry lists, key
     functions, and eligibility rules, so the counting logic itself lives
     here once rather than twice. Each modXxx/propXxx function below is a
     thin wrapper supplying its own `entriesFn` (which array a listing's
     entries come from — `mods`, or propEntries' combined properties+
     additionalStats), `keyFn` (modKey vs propKey), and `filterFn` (which
     entries are even eligible — mods restrict share/uniform/star
     differently by kind, see each wrapper's own note; properties have no
     such distinction and mostly pass everything through). Every filterFn
     below is a literal translation of that function's original standalone
     condition, not a simplified rewrite, so behavior is unchanged. */
  function entryShareCounts(members, entriesFn, keyFn, filterFn) {
    const counts = new Map();
    for (const listing of members) {
      const seen = new Set();
      for (const entry of entriesFn(listing)) {
        if (!filterFn(entry)) continue;
        const key = keyFn(entry);
        if (seen.has(key)) continue;
        seen.add(key);
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    return counts;
  }

  function entryBestValues(members, entriesFn, keyFn, filterFn) {
    const best = new Map();
    for (const listing of members) {
      for (const entry of entriesFn(listing)) {
        if (!filterFn(entry)) continue;
        const key = keyFn(entry);
        if (!best.has(key) || entry.value > best.get(key)) best.set(key, entry.value);
      }
    }
    return best;
  }

  function entryUniformValues(members, entriesFn, keyFn, filterFn) {
    const DIFFERS = Symbol("differs");
    const seen = new Map();
    for (const listing of members) {
      const countedKeys = new Set();
      for (const entry of entriesFn(listing)) {
        if (!filterFn(entry)) continue;
        const key = keyFn(entry);
        if (countedKeys.has(key)) continue;
        countedKeys.add(key);
        const rep = entry.value ?? null;
        if (!seen.has(key)) seen.set(key, rep);
        else if (seen.get(key) !== DIFFERS && seen.get(key) !== rep) seen.set(key, DIFFERS);
      }
    }
    const uniform = new Map();
    for (const [key, rep] of seen) uniform.set(key, rep !== DIFFERS);
    return uniform;
  }

  function entryStarCounts(members, shareCounts, bestValues, uniformValues, entriesFn, keyFn, filterFn) {
    const counts = new Map();
    for (const listing of members) {
      let count = 0;
      const countedKeys = new Set();
      for (const entry of entriesFn(listing)) {
        if (!filterFn(entry)) continue;
        const key = keyFn(entry);
        if (countedKeys.has(key)) continue;
        countedKeys.add(key);
        const shareCount = shareCounts.get(key) ?? 0;
        const isUniform = shareCount === members.length && uniformValues.get(key) === true;
        if (!isUniform && shareCount >= 2 && entry.value === bestValues.get(key)) count++;
      }
      counts.set(listing.id, count);
    }
    return counts;
  }

  /* How many of `members` carry each distinct mod — used to highlight a
     mod line wherever it recurs across the compared items, rather than
     forcing every column into a shared row grid (see openCompareModal):
     an early version gave every listing a cell in every distinct mod's
     row, so a listing missing that mod showed a "—" placeholder just to
     keep the grid's rows aligned — with items that share only a few mods,
     that's mostly empty placeholder cells creating visual gaps rather
     than useful alignment. Each listing now lists only its own mods, and
     this highlights the ones worth noticing instead. Counts each distinct
     mod once per listing even if it somehow appears twice on the same
     one. No kind filter — every mod (implicit, crafted, explicit, ...)
     counts toward this, even though only explicit mods ever actually get
     starred/bordered off it (see compareModCell's own isExplicit gate). */
  function modShareCounts(members) {
    return entryShareCounts(members, ownMods, modKey, () => true);
  }

  /* The highest rolled `value` seen for each distinct shared mod, across
     `members` — feeds compareModCell's star icon (rule B, see the note
     there): among items that share a mod at genuinely differing values,
     the one(s) at the max get marked. A mod with no numeric value at all
     (a flag/boolean affix like "Your Elemental Damage can Shock", parsed
     to value: null by modLines — nothing in its own text to extract a
     magnitude from) has no real "highest" to single out, so it's left
     out of this map entirely. */
  function modBestValues(members) {
    return entryBestValues(members, ownMods, modKey,
      (mod) => typeof mod === "object" && mod.kind === "explicit" && mod.value != null);
  }

  /* How many of a listing's own explicit mods would earn compareModCell's
     star (rule B there) — i.e. the same isExplicit/!isUniform/count>=2/
     mod.value===bestValues.get(key) test compareModCell applies per mod,
     just tallied per listing instead of rendered per cell. Feeds the
     whole-column border below; kept in lockstep with compareModCell's own
     logic deliberately (both read the same shareCounts/bestValues/
     uniformValues) so the column border and the individual mod stars can
     never disagree about which mods actually won. */
  function modStarCounts(members, shareCounts, bestValues, uniformValues) {
    return entryStarCounts(
      members, shareCounts, bestValues, uniformValues,
      ownMods, modKey,
      (mod) => typeof mod === "object" && mod.kind === "explicit" && mod.value != null
    );
  }

  /* A listing's own properties AND additionalStats as one combined list
     (see itemProperties/itemAdditionalStats) — the property-side
     counterpart to a listing's `mods` array, for the four functions
     below that mirror modShareCounts/modBestValues/modUniformValues/
     modStarCounts but for stat lines instead of mods. Combined into one
     list rather than kept apart the way itemPropertyBlocks displays them
     (in separate groups) since nothing here cares which of the two
     sources a stat came from, only whether it recurs across listings.

     Item Level and the Requires line are excluded outright, never starred
     or sortable. They
     aren't a rolled stat worth "comparing" the way Physical Damage or
     Critical Strike Chance are: a higher Item Level doesn't make an item
     better (it only raises what *could* have rolled on it, already
     expressed by the actual mods listed below), and Requires is a
     prerequisite, not a stat to optimize for. Uses LEVEL_INFO_PROPERTIES,
     the same pattern splitBaseProperties uses to route these into their
     own levelInfo group, so the two can't drift out of sync. */
  /* A property's figure. A worn or pasted item records none, and reads it from
     the line, so that the same line weighs the same on every item. */
  const propFigure = (prop) => prop.value ?? modRollValue(prop.text);

  function propEntries(listing) {
    const all = [...(listing.properties ?? []), ...(listing.additionalStats ?? [])].map(asPropertyEntry)
      .map((prop) => ({ ...prop, value: propFigure(prop) }));
    return all.filter((prop) => !LEVEL_INFO_PROPERTIES.test(prop.text));
  }

  /* A property's own identity for share/best/uniform matching — its
     data-field id when captured (the stable, already-trusted key
     propValueFor/applySort use for click-to-sort), falling back to its
     exact text for a listing saved before id existed on these. Unlike
     modKey, this doesn't need to strip numbers from the text — mods
     moved to that scheme after a real id inconsistency bug (see
     modKey's own note), and no equivalent has been seen for properties,
     so there's no reason to give up id's own stability pre-emptively. */
  function propKey(prop) {
    return prop.id ? `id:${prop.id}` : `text:${prop.text}`;
  }

  /* Same idea as modShareCounts — how many of `members` carry each
     distinct property/additionalStat, deduped per listing. */
  function propShareCounts(members) {
    return entryShareCounts(members, propEntries, propKey, () => true);
  }

  /* Same idea as modBestValues — the highest value seen for each
     distinct shared property, across `members`. */
  function propBestValues(members) {
    return entryBestValues(members, propEntries, propKey, (prop) => prop.value != null);
  }

  /* Same idea as modUniformValues — whether every listing carrying a
     given property agrees on the exact same value. A property has no
     roll-range concept the way a mod does (see the new "no variability"
     gate on compareModCell's own `clickable`, added first for mods), so
     this cross-listing agreement is the *only* signal available for
     "nothing to compare here" on a property — reused for both
     comparePropertyCell's click-to-sort gate and its own star. */
  function propUniformValues(members) {
    return entryUniformValues(members, propEntries, propKey, () => true);
  }

  /* Same idea as modStarCounts — how many of a listing's own properties
     would earn comparePropertyCell's star, tallied per listing so it can
     feed the same whole-column border mod stars do (see
     compareColumnBorder) rather than being its own, separate signal.
     Excludes SPECIAL_PROPERTIES (Intangibility) outright — per an explicit
     ask, since a higher Intangibility roll is worse, not better, "highest
     value wins a star" is backwards for it, and there's no inverted-star
     concept to award instead; it just never earns one, though it stays
     sortable (see comparePropertyCell's own isSpecial gate on
     clickable/dir, not on this). */
  function propStarCounts(members, shareCounts, bestValues, uniformValues) {
    return entryStarCounts(
      members, shareCounts, bestValues, uniformValues,
      propEntries, propKey,
      (prop) => prop.value != null && !SPECIAL_PROPERTIES.test(prop.text)
    );
  }

  /* The id(s) tied for the lowest chaos-equivalent price among `members`
     — feeds both the currency-pill star (renderTable) and the whole-
     column border below, where it counts as one more star toward a
     listing's total (see the note above compareColumnBorder) rather than
     being a separate, independently-triggered signal — per an explicit
     ask, "cheapest" is just another star in the same tally, not a
     special case bolted onto it. A listing with no comparable chaos
     price (see listingChaosPrice — no priceHistory yet, or a divine
     price with no exchange rate loaded) can never win this, the same
     "don't guess a price comparison" rule Bookmarks' own Total Cost
     already follows. */
  function cheapestListingIds(members) {
    let min = null;
    for (const listing of members) {
      const price = listingChaosPrice(listing);
      if (price != null && (min == null || price < min)) min = price;
    }
    const ids = new Set();
    if (min == null) return ids;
    for (const listing of members) {
      if (listingChaosPrice(listing) === min) ids.add(listing.id);
    }
    return ids;
  }

  /* The whole-column border for the compare modal's header/mods/footer
     cells — "cheapest" folded into the same star tally a listing's mods
     earn (see modStarCounts/cheapestListingIds above) rather than a
     separate rule: a listing's total is its own mod-star count plus one
     more if it's also the cheapest. Whichever listing has the single
     highest total gets a border — gold if that total includes the price
     star (it's the cheapest one), green if it doesn't (it won purely on
     mods). A tie for the highest total gets no border for anyone, same
     as a tie on mod-stars alone always has — folding price into the same
     count this way is also what makes an existing mod-star tie resolve
     on its own once one of the tied listings is also the cheapest (its
     total ends up one higher than the others'), with no separate
     tie-break rule needed for that case specifically. */
  /* An unidentified listing is never eligible to WIN this border — it has nothing real to compare (no explicit mods at
     all, see identifiedMembers in openCompareModal), so even a "win" that
     only came from its price star (it happens to be cheapest, with every
     real mod-comparing listing sitting at zero) would be rewarding an
     empty comparison rather than an actual best item. Excluded from the
     candidate pool entirely instead of just never accumulating mod
     stars — otherwise, being the sole cheapest listing among several
     identified ones with no mod stars of their own would still let it win
     on the strength of the price star alone. cheapestIds itself is
     untouched (an unidentified listing can still be flagged cheapest for
     its own price-pill star — just never for this). */
  function compareColumnBorder(members, starCounts, cheapestIds) {
    const totals = new Map();
    for (const listing of members) {
      totals.set(listing.id, (starCounts.get(listing.id) ?? 0) + (cheapestIds.has(listing.id) ? 1 : 0));
    }
    const candidates = members.filter((l) => !l.unidentified);
    const maxTotal = Math.max(0, ...candidates.map((l) => totals.get(l.id) ?? 0));
    const winners = maxTotal > 0 ? candidates.filter((l) => totals.get(l.id) === maxTotal) : [];
    const winnerId = winners.length === 1 ? winners[0].id : null;

    return (listing) => {
      if (listing.id !== winnerId) return null;
      return cheapestIds.has(listing.id) ? "gold" : "green";
    };
  }

  /* Whether every listing carrying a given EXPLICIT mod (see the kind
     filter below — implicits/enchants/crafted never take part in either
     of compareModCell's two comparison treatments)
     has it at the exact same value, including "no value at all" (a flag/
     boolean affix) counting as a match only when every carrier likewise
     has none — feeds rule A there: a mod present with an identical value
     on literally every compared item gets a green border, as opposed to
     rule B's star for a mod that's shared but genuinely varies. Counts
     each distinct mod once per listing (same dedup as modShareCounts)
     so a listing that somehow carries the same mod twice can't register
     a false "differs" against itself. */
  function modUniformValues(members) {
    return entryUniformValues(members, ownMods, modKey, (mod) => typeof mod === "object" && mod.kind === "explicit");
  }

  /* mod.kind === "pseudo" is the real signal (see modLines) — the
     affix==null fallback stays alongside it only for listings saved
     before that class was captured, whose pseudo mods have no kind at
     all. Shared by orderModsForDisplay (which group a mod sorts into),
     groupedModNodes (which group it renders into, and where the divider
     between groups goes), and modLineNode/compareModCell (how it's
     colored) — pulled into one place rather than three copies of the
     same fallback condition drifting apart from each other. */
  function isPseudoMod(mod) {
    return typeof mod === "object" && (mod.kind === "pseudo" || (mod.kind == null && mod.affix == null));
  }

  /* A listing's own mods, reordered for display — real implicits first,
     then every prefix, then every suffix, confirmed live as the order
     GGG's own item popup itself displays them in, with prefixes and
     suffixes further split into two clearly separate halves (prefix
     block, then suffix block) rather than left interleaved in roll
     order — and the "total"/pseudo summary lines GGG shows dimmed at the
     very bottom (no tier code of their own — see parseModAffix) trail
     last here too, rather than competing for attention with the real
     tiered affixes above them, in their own group with their own divider
     (see groupedModNodes) rather than lumped in with prefix/suffix — pseudo reads as
     clearly its own thing, not just "whatever's left after prefix/
     suffix." Stable within each group (ties keep their original order)
     since there's nothing more meaningful to break a tie by once every
     mod gets its own line instead of sharing a row. */
  function orderModsForDisplay(mods) {
    function rank(mod) {
      if (typeof mod !== "object") return 3;
      if (/^(implicit|skill)$/.test(mod.kind)) return 0;
      if (isPseudoMod(mod)) return 3;
      if (mod.affix?.type === "prefix") return 1;
      if (mod.affix?.type === "suffix") return 2;
      return 3;
    }
    return mods.map((mod, i) => ({ mod, i })).sort((a, b) => rank(a.mod) - rank(b.mod) || a.i - b.i).map((x) => x.mod);
  }

  /* A modifier's roll range, compact: "(55-64)", or one number where the two
     agree. A line with no figure has nothing to roll, though the trade site
     still gives a flag a range, so it shows none. */
  function modRangeText(mod) {
    const isObj = typeof mod === "object";
    const range = isObj && mod.value != null ? mod.range : null;
    return range ? (range.min === range.max ? `(${range.min})` : `(${range.min}-${range.max})`) : "";
  }

  /* `listing` and `again` let a unique's fixed numbers be filled in from PoEDB,
     for a line the listing gave no range. */
  function modRangeNode(mod, listing, again) {
    const isObj = typeof mod === "object";
    const range = isObj && mod.value != null ? mod.range : null;
    const quality = modQuality(mod);
    const qualityClass = quality === 0 ? " ph-compare-mod-range-min" : quality === 100 ? " ph-compare-mod-range-max" : "";
    const listed = !range && isObj && mod.kind !== "enchant" && listing?.rarity === "unique"
      ? PH.find.uniqueFigures(listing.name, listing.type, mod.text, mod.kind === "implicit", again).join(" ") : "";
    /* title: "" overrides the enclosing compareModCell's own "Click to
       sort..." native tooltip (browsers otherwise walk up to the nearest
       ancestor with a title attribute) — without it, hovering this badge
       to see wireModRangeHover's own popup showed GGG's native tooltip
       stacked on top of it, over the bar and label. */
    const span = el("span", { class: `ph-compare-mod-range${qualityClass}`, text: modRangeText(mod) || listed, title: "" });
    if (range) wireModRangeHover(span, mod);
    return span;
  }

  /* The trade site's code for a modifier's affix; where its tier isn't known,
     its mark, else its side alone. */
  const codeOf = (mod) => mod.affix.code || MARKS[sourceOf(mod)] || (mod.affix.type === "prefix" ? "P" : "S");

  /* One modifier of a saved item that has no card: its range, its words and its
     tier, laid out as Item Details lays a row. */
  function modLineNode(mod) {
    const isObj = typeof mod === "object";
    const tier = isObj && mod.affix ? codeOf(mod) : isObj ? MARKS[sourceOf(mod)] : "";
    return el("div", { class: modRowClass(mod) },
      el("span", { class: "ph-detail-side" }, modRangeNode(mod)),
      el("span", { class: `ph-detail-text ${pseudoInk(mod)}`.trim(), text: isObj ? mod.text : mod }),
      el("span", { class: "ph-detail-tier", text: tier ?? "" }));
  }

  /* The modifiers by where they sit, set apart as Item Details sets them:
     implicits, prefixes, suffixes, the rest, then totals. */
  function groupedModNodes(mods, renderMod) {
    const sideOf = (mod) => {
      if (typeof mod !== "object") return "other";
      if (/^(implicit|skill)$/.test(mod.kind)) return "implicit";
      if (isPseudoMod(mod)) return "pseudo";
      return mod.affix?.type ?? "other";
    };
    const ordered = orderModsForDisplay(mods);
    const nodes = [];
    for (const side of ["implicit", "prefix", "suffix", "other", "pseudo"]) {
      const group = ordered.filter((mod) => sideOf(mod) === side);
      if (!group.length) continue;
      if (nodes.length) nodes.push(el("div", { class: "ph-card-rule" }));
      nodes.push(el("div", { class: "ph-detail-group" }, group.map(renderMod)));
    }
    return nodes;
  }

  function itemModsBlock(mods) {
    return el("div", { class: "ph-item-mods" }, groupedModNodes(mods, modLineNode));
  }

  /* Columns are the listings in `members` (whichever set the Compare
     button's own count reflects: respects an active filter and the
     group's own sort, not always the group's full membership); each
     column lists only that listing's own mods (see orderModsForDisplay),
     not a shared row grid every column gets a cell in whether or not it
     has that mod — an earlier version did that spreadsheet-style, and
     with items that only share a handful of mods it was mostly "—"
     placeholder cells just to keep unrelated rows aligned across columns,
     more visual noise than the alignment was worth. A mod that recurs
     across 2+ of the compared listings gets highlighted instead (see
     modShareCounts) — the "this is worth comparing" signal moved from
     row position to a highlight, which still works with every column
     having a different number of mods.

     Clicking a mod with a real rolled value AND an actual spread to it
     (see compareModCell's own `hasRange` — a fixed, never-varying value
     like "Gain 700% of Weapon Physical Damage..." has a value but
     nothing meaningful to sort by) sorts the *columns* by that same
     stat, descending (highest roll first) on the first click; click it
     again for ascending, or a different mod to switch to that stat —
     same toggle shape as every other price sort in this file, just keyed
     by stat id instead of price, and it still highlights that stat
     wherever it appears since the match is by id, not by row. Re-renders
     the whole table in place (renderTable), not a full modal rebuild, so
     it doesn't flash or lose scroll position.

     A listing's own properties/additionalStats (Item Level, Physical
     Damage, DPS, ...) get the exact same rule-B star/glow and click-to-
     sort restriction as mods (see comparePropertyCell, propShareCounts/
     propBestValues/propUniformValues/propStarCounts) — a property has no
     roll-range concept of its own the way a mod does, so "nothing to
     compare" here means carried by fewer than 2 of the compared listings,
     or identical on every one that has it, rather than a fixed range.
     Properties never get rule A's own dimmed treatment (not asked for),
     just the restriction and the star. A property's own star counts
     toward the same whole-column border total a mod's star does (see
     compareColumnBorder) — the border doesn't care which of the two
     kinds actually earned a listing its win. */
  function openCompareModal(entry, members, folders) {
    closeCompareModal();
    const context = buildContext(folders, PH.location.current(), {}, null);

    const backdrop = el("div", { class: "ph-compare-backdrop" });
    backdrop.addEventListener("click", (e) => { if (e.target === backdrop) closeCompareModal(); });

    /* All of this is recomputed by recomputeDerived (defined below) every
       time `members` itself changes — removing a listing from the
       compare (see removeFromCompare) can change who's cheapest, what
       counts as "shared", and who has the most stars, so these can't
       stay frozen at whatever they were when the modal first opened. */
    let shareCounts, bestValues, uniformValues, modStars;
    let propShares, propBests, propUniforms, propStars;
    let starCounts, cheapestIds, columnBorderFor;
    /* An unidentified listing has no explicit mods to compare at all
       (only whatever implicit(s) are genuinely visible unidentified), so
       counting it toward "how many items share this mod/property" or
       "is this identical across every compared item" would make an
       otherwise-universal match look partial just because one column
       structurally can't carry it (a mod every IDENTIFIED listing shares
       losing its dim/star treatment solely because one column is
       unidentified). Excluded
       from every share/best/uniform/star computation; still rendered as
       its own column via the full `members` list elsewhere, and still
       eligible for the cheapest-price star (cheapestIds,
       compareColumnBorder) — the one thing an
       unidentified listing can still earn. Hoisted alongside the other
       derived state (not local to recomputeDerived) since compareModCell/
       comparePropertyCell also need its own length — a mod/property
       shared by every IDENTIFIED listing must compare its share count
       against identifiedMembers.length, not members.length, or an
       unidentified column in the compare would make a real 100% match
       among the rest look partial. */
    let identifiedMembers;

    function recomputeDerived() {
      identifiedMembers = members.filter((l) => !l.unidentified);

      shareCounts = modShareCounts(identifiedMembers);
      bestValues = modBestValues(identifiedMembers);
      uniformValues = modUniformValues(identifiedMembers);
      modStars = modStarCounts(identifiedMembers, shareCounts, bestValues, uniformValues);

      propShares = propShareCounts(identifiedMembers);
      propBests = propBestValues(identifiedMembers);
      propUniforms = propUniformValues(identifiedMembers);
      propStars = propStarCounts(identifiedMembers, propShares, propBests, propUniforms);

      /* A listing's total star count for the whole-column border feeds
         off both mods and properties — a property that's the highest of
         several differing ones (see comparePropertyCell) counts toward
         the same tally a mod's own star does, rather than being tracked as some separate, parallel signal.
         Built from the full `members` list (not identifiedMembers) so an
         unidentified listing still gets a real (zero) entry rather than
         an undefined one — it just can never have earned any stars to
         begin with, having been excluded above. */
      starCounts = new Map(members.map((l) => [l.id, (modStars.get(l.id) ?? 0) + (propStars.get(l.id) ?? 0)]));
      cheapestIds = cheapestListingIds(members);
      columnBorderFor = compareColumnBorder(members, starCounts, cheapestIds);
    }
    recomputeDerived();

    /* One shared sort state for both mods and properties — GGG's own
       trade site lets you sort by any of an item's stat columns, not
       just its mods, so the compare modal's click-to-sort now covers
       .item-property/.itemPopupAdditional entries too (see
       comparePropertyCell), not only mods (compareModCell). kind keeps
       the two id spaces apart (a property's short "ev"/"ar"-style
       data-field could otherwise collide with a mod's own stat id, even
       though none has been seen to in practice). */
    let sort = null; // { kind: "mod" | "prop", id, dir: "asc" | "desc" } | null
    let order = members;

    function sortValueFor(listing) {
      if (!sort) return null;
      return sort.kind === "mod" ? modValueFor(listing, sort.id) : propValueFor(listing, sort.id);
    }

    function applySort(kind, id, { defaultDir = "desc" } = {}) {
      /* First click on a new column sorts descending — highest roll
         first — and a click toggles from there. defaultDir lets a caller
         invert that for a property where lower is actually better (see
         comparePropertyCell's own isSpecial gate) rather than hardcoding
         "highest first" as universally correct. */
      sort = sort?.kind === kind && sort.id === id
        ? { kind, id, dir: sort.dir === "asc" ? "desc" : "asc" }
        : { kind, id, dir: defaultDir };
      /* The worn piece stays first, whatever the sort. */
      order = [...members.filter((m) => m.equipped),
        ...members.filter((m) => !m.equipped).sort(priceComparator(sort.dir, sortValueFor))];
      renderTable();
    }

    /* Removes a listing from Saved entirely, not just from this comparison; the
       item can be restored from the recycle bin. This popup sits outside the panel, so its
       table is redrawn here, and it closes once fewer than two items are left. */
    async function removeFromCompare(listing) {
      await PH.store.deleteSavedListing(listing.id);
      PH.panel.refresh();

      members = members.filter((m) => m.id !== listing.id);
      if (members.length < 2) { closeCompareModal(); return; }

      order = order.filter((m) => m.id !== listing.id);
      recomputeDerived();
      renderTable();
    }

    const table = el("div", { class: "ph-compare-table" });

    /* A 3-row CSS grid (grid-auto-flow: column — see panel.css), not the
       flex row of self-contained columns this used to be: each listing
       contributes a header cell (row 1), a mods cell (row 2), and a
       footer cell (row 3, just the Find Item button) as flat siblings,
       not a wrapper div around all three. Grid sizes each *row* to its
       tallest cell regardless of the others' content, which is what
       keeps the columns aligned: property blocks ending at different
       heights would start the mods below them at visibly different
       depths, a problem apart from the "—" placeholder rows this
       per-column layout avoids (see the note above .ph-compare-table). Grid solves both at once: row 1
       (headers) stretches every column's header to the same height, so
       the boundary into row 2 lines up; row 2 (mods) is sized to
       whichever column has the most mods, but a shorter column just gets
       blank space at the bottom of its own cell — never a placeholder
       row inserted *between* real mod lines, which is what actually made
       the earlier grid read as full of gaps; row 3 then lands at a
       consistent height below that for every column regardless. */
    function renderTable() {
      table.replaceChildren();

      for (const listing of order) {
        const history = listing.priceHistory ?? [];
        const latest = history.at(-1);
        const priceText = latest ? formatPrice(latest) : listing.price;

        /* "gold" | "green" | null — see compareColumnBorder. Applied to
           all three of this column's own cells (not just the header) so
           it reads as one bordered card despite the three being flat
           grid siblings, not a wrapper div (see the note above this
           function for why there's no wrapper to just put a border on
           directly). */
        const borderTier = columnBorderFor(listing);
        const borderClass = borderTier ? `ph-compare-col-${borderTier}` : "";

        /* The item, as its card is drawn on the Builds tab: name in its
           rarity's color, picture, class and properties. The mods stay in
           their own row, so they line up across columns. */
        const names = [...new Set([listing.name, listing.type].filter(Boolean))];
        const card = el("div", { class: "ph-card ph-compare-card",
          style: `--ink: var(--ph-rarity-${listing.rarity || "normal"})` },
          el("div", { class: "ph-card-head" },
            ...(names.length ? names : [listing.title || "Untitled item"]).map((text) => el("div", { text }))),
          itemClassText(listing) ? el("div", { class: "ph-card-line ph-item-class-line", text: itemClassText(listing) }) : null,
          ...itemPropertyBlocks(listing, (prop) => comparePropertyCell(prop, listing)));
        const sockets = socketRow(listing, context);

        const header = el("div", { class: `ph-compare-col-header ${borderClass}`.trim() },
          listing.equipped ? el("div", { class: "ph-compare-equipped", text: "Equipped" }) : null,
          /* Removes this listing from Saved entirely, not just from this
             compare view — see removeFromCompare above. Positioned over
             the header's own top-right corner rather than taking a row
             of its own, the same way the modal's own close button sits
             in its header. */
          listing.equipped ? null : PH.ui.iconButton("✕", {
            class: "ph-compare-remove-btn",
            title: "Delete this item from Saved",
            onClick: () => removeFromCompare(listing),
          }),
          card,
          sockets ?? "",
          priceText
            ? el("div", { class: "ph-compare-price" },
                /* The picture is of the currency it was saved at. */
                listing.priceIcon && (!latest || !listing.priceAtSave || latest.currency === listing.priceAtSave.currency) ? el("img", { class: "ph-saved-price-icon", src: listing.priceIcon, alt: "" }) : null,
                el("span", { text: priceText }),
                /* The cheapest of the compared listings — see
                   cheapestListingIds. Ties (an exact same chaos-
                   equivalent price) all get it, same as a tied mod
                   value all getting compareModCell's own star — UNLESS
                   the tie spans every listing being compared: a star every single column earns is no
                   longer a "cheapest" signal, just noise (the same
                   reasoning Rule A already applies to a mod shared,
                   identical, by everyone — see isUniformMatch). Still
                   counted toward columnBorderFor/starCounts either way
                   (that reads cheapestIds directly, not this gate) — the
                   price star's absence here is purely visual; an
                   all-tied price still keeps its column eligible for the
                   gold/green border off whatever real mod stars it has. */
                cheapestIds.has(listing.id) && cheapestIds.size < members.length
                  ? el("span", { class: "ph-compare-price-star", title: "Cheapest of the compared items", text: "★" })
                  : null
              )
            : null,
          listing.unidentified ? el("span", { class: "ph-saved-unidentified", text: "Unidentified" }) : null
        );
        /* Art and sockets sit on the card as they do everywhere else. */
        addArt(card, listing);
        seatSockets(card, sockets);

        /* Same implicit/divider/rest grouping a lone listing's own card
           gets (see groupedModNodes/itemModsBlock) — an earlier version of
           this rendered its mod list as one flat, undivided run, which is
           what left a column reading as an undifferentiated block of text
           with nothing marking where implicit ends and explicit begins. */
        const modsBlock = el("div", { class: `ph-item-mods ph-compare-mods-cell ${borderClass}`.trim() },
          groupedModNodes(excludeEnchantMods(ownMods(listing)), (mod) => compareModCell(mod, listing)),
          listing.corrupted ? el("div", { class: "ph-card-line ph-detail-state", text: "Corrupted" }) : null);

        /* The listing's own Bookmark and Craft actions, so neither needs the
           modal closed. */
        const footer = el("div", { class: `ph-compare-col-footer ${borderClass}`.trim() },
          listing.equipped ? "" : bookmarkButton(listing) ?? "",
          PH.craft.button(listing, "ph-icon-btn") ?? ""
        );

        table.append(header, modsBlock, footer);
      }
    }

    /* One mod's own cell within the compare modal specifically — code +
       text + roll-quality bar like modLineNode's plain version, plus the
       click-to-sort behavior and two, mutually exclusive comparison
       treatments a lone listing's own card has no other listing to need
       those for. Both are EXPLICIT-mod-only —
       implicits, enchants, and crafted mods never take part in either,
       regardless of whether they match or vary:

         Rule A — a mod present, at the exact same value, on literally
         every one of the compared columns gets a plain green
         (#7fd88f) border around the whole cell: "identical everywhere,
         nothing to compare." See modUniformValues.

         Rule B — a mod shared by 2+ columns whose values genuinely
         differ gets a small green star on whichever column(s) tie for
         the highest value: "this one rolled best." See modBestValues.
         Never fires alongside rule A (isUniformMatch already covers the
         "all tied" case with a border instead).

       Reads sort/order from openCompareModal's own enclosing scope, same
       as renderTable itself does. */
    function compareModCell(mod, listing) {
      const isObj = typeof mod === "object";
      const id = isObj ? modSortKey(mod) : null;
      /* Not sortable when there's nothing to actually sort by — a mod
         whose rolled range is fixed (min === max, e.g. "Gain 700% of
         Weapon Physical Damage..." always rolling exactly 700) has a
         `value` but no real spread, so clicking it
         would just reorder columns by a number that's identical on every
         copy of that mod anyway. Requires `mod.range` to exist at all
         too — a dual-range mod ("Adds 45 to 75 Physical Damage") has a
         genuinely rolled value but no captured range (see parseModRoll,
         which explicitly skips " to " text), so it already shows no
         range badge either (modRangeNode) — staying non-clickable here
         is the same "don't guess" limitation extended consistently,
         not a new one. */
      const hasRange = isObj && mod.range != null && mod.range.min !== mod.range.max;
      const clickable = isObj && mod.value != null && hasRange;
      const isActive = id && sort?.kind === "mod" && sort.id === id;
      const arrow = isActive ? (sort.dir === "asc" ? " ▲" : " ▼") : "";
      const modText = `${isObj ? mod.text : mod}${arrow}`;
      const key = modKey(mod);
      const count = shareCounts.get(key) ?? 0;
      const isExplicit = isObj && mod.kind === "explicit";
      const hasValue = isObj && mod.value != null;

      /* identifiedMembers.length, not members.length — shareCounts/
         uniformValues were computed over identified listings only (see
         recomputeDerived), so "shared by everyone" has to mean everyone
         who could actually carry the mod, not literally every column
         including an unidentified one that structurally can't. */
      const isUniformMatch = isExplicit && count === identifiedMembers.length && uniformValues.get(key) === true;
      const isTopValue = isExplicit && !isUniformMatch && count >= 2 && hasValue && mod.value === bestValues.get(key);

      return el("div", {
        class: [
          "ph-compare-cell",
          modRowClass(mod),
          clickable ? "ph-compare-mod-clickable" : "",
          isActive ? "ph-compare-mod-active" : "",
          /* Rule B (highest of several differing values) gets both a
             star AND a bright glow — the more noteworthy of the two
             rules, so it earns the stronger treatment. Rule A (identical
             everywhere) gets a plain dulled text color instead — no
             glow, no star — since a shared, unremarkable mod is the
             common case in a real compare, and giving it any of the
             brighter signals competed with rule B's own for attention
             when the two aren't equally noteworthy. */
          isTopValue ? "ph-compare-mod-glow" : "",
          isUniformMatch ? "ph-compare-mod-dim" : "",
        ].filter(Boolean).join(" "),
        title: clickable
          ? "Click to sort every column by this modifier"
          : isUniformMatch ? "Identical across every compared item"
          : isTopValue ? "Highest roll among compared items"
          : null,
        onclick: clickable ? () => applySort("mod", id) : null,
      },
        el("span", { class: "ph-detail-side" }, modRangeNode(mod, listing, renderTable)),
        el("span", { class: `ph-detail-text ph-compare-mod-text ${pseudoInk(mod)}`.trim(), text: modText }),
        /* The trade site's own code ("P1", "S4", or a pair — see
           parseModAffix), colored by which side it is, after the star of the
           highest roll; gold where that roll is also the most it can be. */
        el("span", { class: "ph-detail-tier" },
          isTopValue ? el("span", { class: `ph-compare-mod-star${modQuality(mod) === 100 ? " ph-compare-mod-star-max" : ""}`, title: "Highest roll among compared items", text: "★" }) : null,
          isObj && mod.affix ? el("span", { class: `ph-compare-mod-code ph-compare-mod-code-${mod.affix.type}`, text: codeOf(mod) })
            : isObj ? MARKS[sourceOf(mod)] ?? null : null)
      );
    }

    /* A property/additionalStats entry's own cell — plain text, click-to-
       sort when it carries a real value (see propValueFor), the same
       behavior GGG's own trade site offers for its stat columns and
       compareModCell already gives mods. No code badge or quality bar —
       those are mod-specific (affix tier, roll range) and don't apply to
       a property at all. */
    function comparePropertyCell(prop, listing) {
      const key = propKey(prop);
      const shareCount = propShares.get(key) ?? 0;
      /* identifiedMembers.length — see the same note on compareModCell's
         own isUniformMatch. A property is visible on every listing
         regardless of identification status (unlike explicit mods), so
         this mostly matters for consistency with the mod-side check
         rather than fixing a live bug on the property side specifically. */
      const isUniform = shareCount === identifiedMembers.length && propUniforms.get(key) === true;
      /* Same "nothing to compare" gate compareModCell's own `hasRange`
         enforces for mods, adapted for a property's own lack of any
         roll-range concept — real, cross-listing agreement/disagreement
         is the only signal available here, so a property carried by
         fewer than 2 listings, or identical on every listing that has
         it, isn't sortable or starrable either. */
      const hasVariability = shareCount >= 2 && !isUniform;
      /* Intangibility is a negative stat — a *higher* roll is worse, not
         better — so "highest value gets a star" (isTopValue below) would
         be actively wrong for it. Left clickable and
         sortable like any other property (there's real value in sorting
         by it), just never starred/glowed and never counted toward the
         column border total (see propStarCounts), and defaulting to an
         ascending first click — lowest (best) first — rather than the
         descending-first every other property/mod uses. */
      const isSpecial = SPECIAL_PROPERTIES.test(prop.text);
      const clickable = prop.value != null && prop.id != null && hasVariability;
      /* !listing.unidentified — propBests/propUniforms only ever reflect
         identified listings (see identifiedMembers), but an unidentified
         listing's OWN property line still renders through this same
         function and could coincidentally match that best value on its
         own merits (e.g. its Physical Damage happening to equal the
         identified listings' best) — this stops it from earning a star
         it was never a real candidate for: an unidentified listing can only
         ever earn the cheapest-price star. */
      const isTopValue = !isSpecial && !listing.unidentified && hasVariability && propFigure(prop) === propBests.get(key);
      const isActive = sort?.kind === "prop" && sort.id === prop.id;
      const arrow = isActive ? (sort.dir === "asc" ? " ▲" : " ▼") : "";

      return el("div", {
        class: [
          "ph-item-property-line",
          "ph-compare-property-cell",
          clickable ? "ph-compare-mod-clickable" : "",
          isActive ? "ph-compare-mod-active" : "",
          /* Same rule-B treatment mods get — see the note above
             compareModCell's own class list. */
          isTopValue ? "ph-compare-mod-glow" : "",
        ].filter(Boolean).join(" "),
        title: clickable
          ? "Click to sort every column by this property"
          : isTopValue ? "Highest value among compared items"
          : null,
        text: `${prop.text}${arrow}`,
        onclick: clickable ? () => applySort("prop", prop.id, { defaultDir: isSpecial ? "asc" : "desc" }) : null,
      },
        isTopValue ? el("span", { class: "ph-compare-mod-star", title: "Highest value among compared items", text: "★" }) : null
      );
    }

    renderTable();

    const modal = el("div", { class: "ph-compare-modal" },
      el("div", { class: "ph-compare-head" },
        el("span", { class: "ph-compare-heading", text: `Compare — ${entry.title}` }),
        PH.ui.iconButton("✕", { title: "Close", onClick: () => closeCompareModal() })
      ),
      table
    );

    backdrop.append(modal);
    document.body.append(backdrop);
    openCompareBackdrop = backdrop;
    document.addEventListener("keydown", onCompareModalKeydown);

    /* PoEDB's side, tier and range for items whose text doesn't say them arrive
       after the table. Matched by id, so a column removed meanwhile stays gone. */
    Promise.all(members.map((m) => PH.find.withAffixes(m))).then((filled) => {
      if (openCompareBackdrop !== backdrop || filled.every((m) => members.includes(m))) return;
      const byId = new Map(filled.map((m) => [m.id, m]));
      members = members.map((m) => byId.get(m.id) ?? m);
      order = order.map((m) => byId.get(m.id) ?? m);
      recomputeDerived();
      renderTable();
    });
  }

  function clearToolbar(forThisGame) {
    const selectedCount = forThisGame.filter((l) => selected.has(l.id)).length;

    return el("div", { class: "ph-toolbar-row" },
      button("Delete all", {
        class: "ph-btn ph-btn-danger",
        onClick: async () => {
          const ids = forThisGame.map((l) => l.id);
          await PH.store.deleteSavedListings(ids);
          ids.forEach((id) => selected.delete(id));
          PH.panel.refresh();
        },
      }),
      button(selectedCount ? `Delete selected (${selectedCount})` : "Delete selected", {
        class: `ph-btn ph-btn-danger ${selectedCount ? "" : "ph-btn-disabled"}`.trim(),
        onClick: (e) => {
          if (!selectedCount) { toast("Select a few items first.", { error: true, over: true }); return; }
          const ids = forThisGame.filter((l) => selected.has(l.id)).map((l) => l.id);
          PH.store.deleteSavedListings(ids).then(() => {
            ids.forEach((id) => selected.delete(id));
            PH.panel.refresh();
          });
        },
      })
    );
  }

  /* "Bookmark" — takes a listing's own search (see listing.location, the
     search that found it, captured the same way at save time as Bookmarks'
     own {version, type, slug} reference) and files it into a Bookmarks
     folder you pick from a menu, so revisiting that same search later
     (any listing it turns up, not just this one) is one click away from
     the Bookmarks tab too. Deliberately files the *search*, never this
     listing's own price/mods/seller — a bookmark stores no listing data
     by design (see location.js: a bookmark keeps no league, only
     {version, type, slug}, so it survives a league reset; a saved
     listing keeps a league because it's a record of a specific past
     moment, not a reusable search), so this is genuinely creating a
     Bookmarks trade, not a second copy of the saved listing. The button
     is grayed for a listing with nothing to file
     — saved before location existed, or from a game version whose
     folders aren't offered here since none would match anyway.
 */
  function bookmarkButton(listing, { iconOnly = false, label = "Bookmark" } = {}) {
    /* With no saved search there is nothing to file, so it is grayed. */
    const none = !listing.location?.type || !listing.location?.slug;
    const title = none ? "No saved search to bookmark" : "File this item's search into a Bookmarks folder";
    const open = () => PH.subfolders.bookmark(listing);
    const made = iconOnly
      ? PH.ui.iconButton(PH.ui.icon("bookmark"), { title, onClick: open })
      : button(label, { title, onClick: open });
    made.disabled = none;
    return made;
  }

  /* The one way a saved item reaches Solved Exile. */
  function solvedButton(listing) {
    const build = listing.solvedBuild;
    const there = Boolean(build) && (listing.stashedIn ?? []).includes(PH.builds.key(build));
    const mark = el("img", { class: "ph-site-icon", alt: "",
      src: PH.browserAPI.runtime.getURL("src/assets/icons/sites/solved-exile.png") });
    const made = PH.ui.iconButton(mark, {
      title: !listing.itemText ? "Save this item again from its search to send it to Solved Exile"
        : there ? `Already in ${build.name}'s Solved Exile stash`
          : build ? `Save to ${build.name}'s stash in Solved Exile` : "Save to Solved Exile",
      onClick: () => PH.builds.sendToSolved(listing.id),
    });
    made.disabled = !listing.itemText || there;
    return made;
  }

  /* Lit while the listing is on the open build; a second click takes it off. */
  function openBuildButton(listing, build) {
    const on = PH.builds.isSame(listing.solvedBuild, build);
    return PH.ui.iconButton(PH.ui.icon("bust"), {
      class: on ? "ph-on-open" : "",
      title: !build ? "Add to the open build (none open yet)"
        : on ? `On ${build.name}. Click to remove.` : `Add to ${build.name}`,
      onClick: (e) => {
        if (!build) return PH.ui.toast("Open a build on the Builds tab first.", { error: true });
        if (on) return PH.builds.remove(e, { kind: "listing", id: listing.id }, build, listing.title || "Untitled item");
        return PH.builds.assign({ kind: "listing", id: listing.id }, build);
      },
    });
  }

  /* Rune effects, which sit with the sockets rather than among the rolls. */
  const isRune = (mod) => typeof mod === "object" && (mod.kind === "augment" || Boolean(mod.id?.startsWith("rune.")));
  const ownMods = (listing) => (listing.mods ?? []).filter((mod) => !isRune(mod));

  /* What the socketed runes and cores grant, listed with the item. */
  function runeLines(listing) {
    const runes = (listing.mods ?? []).filter(isRune);
    return runes.length
      ? el("div", { class: "ph-saved-runes" }, runes.map((mod) => el("div", { class: "ph-saved-rune", text: mod.text })))
      : null;
  }

  /* An icon for each socket the item's text reports, under the item. A filled
     one opens its socketable's effect and price. With a `label` they are a
     section of their own, laid out as a row of the gear sheet. */
  function socketRow(listing, context, label) {
    const written = listing.itemText?.match(/^Sockets:[ \t]*(.+?)[ \t]*$/m)?.[1];
    /* A build code's item names what is in each socket. */
    const runes = [...(listing.itemText?.matchAll(/^Rune:[ \t]*(.*\S)/gm) ?? [])].map((found) => found[1]);
    const count = written ? written.split(/\s+/).length : runes.length;
    if (!count) return null;
    const cls = listing.itemText.match(/^Item Class: (.+)$/m)?.[1].trim() ?? "";
    const lines = (listing.mods ?? []).filter(isRune).map((mod) => mod.text);
    const icons = el("div", { class: "ph-saved-socket-icons" });
    const box = label
      ? el("div", { class: "ph-saved-socketed ph-staged-sockets" },
        el("div", { class: "ph-slot-group" }, el("span", { class: "ph-build-hint", text: label }), icons))
      : el("div", { class: "ph-saved-socketed" }, icons);
    let open = null;

    const close = () => {
      box.querySelector(".ph-socket-card")?.remove();
      for (const icon of icons.children) {
        icon.setAttribute("aria-pressed", "false");
        delete icon.dataset.quiet;
      }
      open = null;
    };
    /* The item shuts its card along with itself. */
    box.phClose = close;
    const draw = (sockets, priced) => icons.replaceChildren(...sockets.map((socket, at) => {
      if (!socket) {
        return el("span", { class: `ph-saved-socket${lines.length ? "" : " ph-socket-empty"}`, title: lines.length ? "Socketable not recognised" : "Empty socket" });
      }
      const art = socket.icon ?? priced.get(socket.name.toLowerCase());
      const icon = el("button", {
        type: "button", class: "ph-saved-socket", title: socket.name, "aria-label": socket.name, "aria-pressed": "false",
        onclick: (e) => {
          e.preventDefault();
          e.stopPropagation();
          const again = open === at;
          close();
          if (again) return;
          open = at;
          icon.setAttribute("aria-pressed", "true");
          /* The card names itself; a tooltip over it would hide that. */
          for (const other of icons.children) other.dataset.quiet = "";
          PH.ui.closeHoverPopup();
          box.append(PH.find.socketCard({ ...socket, art }, context, close));
          box.lastChild.scrollIntoView({ block: "nearest" });
        },
      }, art ? el("img", { src: art, alt: "", onerror: (e) => e.target.remove() }) : null);
      icon.dataset.family = PH.icons.socketFamily(socket.name);
      return icon;
    }));
    draw(Array(count).fill(null), new Map());

    if (lines.length || runes.length) {
      const ask = (message) => PH.browserAPI.runtime.sendMessage(message).catch(() => null);
      (async () => {
        let list = await ask({ type: "GET_AUGMENTS" });
        const read = () => (runes.length ? PH.find.namedSockets(runes, count, list?.items ?? [])
          : PH.find.socketed(lines, count, cls, list?.items ?? []));
        let sockets = read();
        if (!sockets.some(Boolean)) {
          list = await ask({ type: "GET_AUGMENTS", unmatched: true });
          sockets = read();
        }
        /* Icons come from whatever prices are already kept, however old. Prices
           are only fetched for a card that is opened, or once for an icon never
           seen. */
        const art = (data) => new Map((data?.items ?? [])
          .map((item) => [item.name.toLowerCase(), item.icon?.includes("assets.poe.ninja") ? null : item.icon]));
        let icons = art((await PH.browserAPI.storage.local.get("exchangePrices")).exchangePrices);
        if (sockets.some((socket) => socket && !socket.icon && !icons.get(socket.name.toLowerCase()))) {
          icons = art((await ask({ type: "GET_SOCKETABLE_PRICES" }))?.data);
        }
        draw(sockets, icons);
      })();
    }
    return box;
  }

  /* A pasted item is read again from its text, so it shows everything a
     current paste would. */
  function asShown(listing) {
    if (!listing.sourceId?.startsWith("paste:") || !listing.itemText) return listing;
    const read = PH.find.pastedListing(listing.itemText);
    return read ? { ...listing, title: read.title, properties: read.properties, mods: read.mods } : listing;
  }

  /* The item's picture at the top of its card: the trade listing's own, or for
     a pasted item one found by its unique name or base. */
  /* Socketables sit on the item's picture, where its sockets are; without a
     picture they stay in their own row. The picture may arrive later. */
  function seatSockets(card, box) {
    if (!card || !box) return;
    card.phBox = box;
    card.phSockets = box.querySelector(".ph-saved-socket-icons");
    card.querySelector(".ph-saved-figure")?.append(card.phSockets);
  }

  /* Pictures already found, so a redrawn card is its full height at once. */
  const foundArt = new Map();
  function addArt(card, listing) {
    const head = card.querySelector(".ph-card-head");
    if (!head) return;
    const name = listing.rarity === "unique" ? listing.name : listing.type;
    const known = listing.icon ?? foundArt.get(name);
    if (known === null) return;
    /* The room is held while a picture is looked up, so nothing moves when it
       lands. */
    const image = el("img", { class: "ph-saved-art", alt: "" });
    const figure = el("div", { class: "ph-saved-figure" }, image);
    head.after(figure);
    const show = (src) => {
      if (src) { image.src = src; return; }
      const sockets = figure.querySelector(".ph-saved-socket-icons");
      if (sockets) card.phBox?.prepend(sockets);
      figure.remove();
    };
    if (known) return show(known);
    PH.browserAPI.runtime.sendMessage({ type: "GET_ITEM_ART", name })
      .then((reply) => { foundArt.set(name, reply?.art ?? null); show(reply?.art); })
      .catch(() => show(null));
  }

  /* The row's "…", also opened by a right-click anywhere on the item. A shut
     item shows it; an open one has its buttons below. */
  function itemMenu(listing, url, openBuild) {
    const two = listing.location?.version === "2";
    const on = two && PH.builds.isSame(listing.solvedBuild, openBuild);
    let wrap;
    /* A confirmation opens beside the "…", the chosen entry being gone, or
       beside the item where an open one has no "…" on show. */
    const at = () => {
      const dots = wrap.firstElementChild;
      /* The item's title, not the whole card, which can run past the window. */
      const by = dots.getClientRects().length ? dots : wrap.closest(".ph-saved-row")?.querySelector(".ph-card-head") ?? dots;
      return { currentTarget: by, target: by, stopPropagation() {}, preventDefault() {} };
    };
    /* What can't be done with this item is grayed, so the menu keeps its shape. */
    const bookmarkable = Boolean(listing.location?.type && listing.location?.slug);
    /* A reload needs the search the item came from. */
    const craftable = two && (PH.craft.eligible(listing) || (PH.craft.needsReload(listing)
      && Boolean(PH.location.buildUrl(listing.location, listing.league))));
    wrap = PH.ui.menu([
      { label: "Search item", disabled: !searchable(listing), onClick: () => PH.find.toggleSaved(listing) },
      { label: "Copy item", disabled: !listing.itemText, onClick: async () => {
        try { await navigator.clipboard.writeText(listing.itemText); PH.ui.toast("Item copied."); }
        catch { PH.ui.toast("Couldn't copy the item.", { error: true }); }
      } },
      { label: "Rerun search", disabled: !url,
        onClick: () => PH.rateLimitOverlay.openLink(url, false, "a.ph-rerun-link", wrap.closest(".ph-saved-row")) },
      { label: "Add to bookmarks", disabled: !bookmarkable, onClick: () => PH.subfolders.bookmark(listing) },
      { label: on ? `Remove from ${openBuild.name}` : openBuild ? `Add to ${openBuild.name}` : "Add to the open build",
        disabled: !(two && openBuild),
        onClick: (e) => (on
          ? PH.builds.remove({ ...at(), ctrlKey: e?.ctrlKey, metaKey: e?.metaKey },
            { kind: "listing", id: listing.id }, openBuild, listing.title || "Untitled item")
          : PH.builds.assign({ kind: "listing", id: listing.id }, openBuild)) },
      { label: "Link to a build", disabled: !two, onClick: () => PH.builds.pick("listing", listing.id) },
      { label: "Save to Solved Exile", disabled: !(two && listing.itemText), onClick: () => PH.builds.sendToSolved(listing.id) },
      { label: "Open in Craft of Exile", disabled: !craftable, onClick: () => PH.craft.open(at(), listing) },
      "-",
      { label: "Delete", danger: true, onClick: async () => { await PH.store.deleteSavedListing(listing.id); PH.panel.refresh(); } },
    ]);
    wrap.classList.add("ph-item-menu");
    return wrap;
  }

  function listingRow(stored, context) {
    const listing = asShown(stored);
    const league = PH.location.openLeague(listing.location ?? {}, listing.league, context);
    const url = listing.location ? PH.location.buildUrl(listing.location, league) : null;

    /* dataset.listingId is what wireGroupDrag's event delegation matches. */
    const row = el("div", { class: "ph-saved-row", dataset: { listingId: listing.id } });
    const body = el("div", { class: "ph-saved-body" });
    /* The item's picture, with where the listing came from a hover below it. */
    const side = el("div", { class: "ph-saved-side" });
    if (listing.icon) side.append(el("img", { class: "ph-saved-icon", src: listing.icon, alt: "" }));
    row.append(side);

    /* A listing with no priceHistory has only the plain price string from
       when it was saved, with nothing to compare it against. */
    const history = listing.priceHistory ?? [];
    const latest = history.at(-1);
    const priceText = latest ? formatPrice(latest) : listing.price;

    const priceBadge = latest
      ? PH.bookmarks.priceTrendUI(history, {
          badgeClass: "ph-trade-price",
          formatLatest: formatPrice,
          formatAmount: formatPrice,
          historyTitle: "Price history",
          version: listing.location?.version,
        }).badge
      : priceText ? el("span", { class: "ph-trade-price", text: priceText }) : null;

    const card = listing.itemText && listing.location?.version === "2"
      ? PH.find.itemCard(PH.find.cardText(listing), { stated: !listing.sourceId?.startsWith("build:"), mods: listing.mods }) : null;
    const head = el("div", { class: "ph-saved-head" },
      /* title falls back the same way text does — .ph-saved-title's own CSS
         ellipsis-truncates a long one, so this is the only way to read the
         rest without opening the compare view. */
      el("span", {
        class: `ph-saved-title ${listing.rarity ? `ph-rarity-${listing.rarity}` : ""}`.trim(),
        text: listing.title || "Untitled item",
        overflowTitle: listing.title || "Untitled item",
      }),
      priceBadge
    );
    if (card) {
      /* The card names the item, so the line above holds only what's about the save. */
      row.classList.add("ph-saved-carded");
      head.querySelector(".ph-saved-title").remove();
    }
    body.append(head);

    /* The weapon class line ("Two Handed Axe", ...) — see itemClassText —
       right under the name, the same position GGG's own popup shows it
       in, not mixed into the property block below (which itemPropertyBlocks
       already excludes it from). null (nothing rendered) for anything
       that isn't a weapon, or a listing saved before properties existed. */
    const classText = card ? null : itemClassText(listing);
    if (classText) body.append(el("div", { class: "ph-item-class-line", text: classText }));

    /* listedAt (when the trade site says the item was listed) rather than
       savedAt (when you clicked Save Listing) — listings saved before
       listedAt existed fall back to savedAt, the only time they have. */
    const fetched = history.at(-1)?.capturedAt ?? listing.savedAt;
    const about = [
      listing.seller ? ["Seller", listing.seller] : null,
      PH.location.displayLeague(league) ? ["League", PH.location.displayLeague(league)] : null,
      listing.listedAt ? ["Listed", timeAgo(listing.listedAt)] : null,
      fetched ? ["Fetched", timeAgo(fetched)] : null,
    ].filter(Boolean);
    /* Looks like the buttons, but only shows its details on hover. */
    const info = el("span", { class: "ph-saved-info", tabindex: "0",
      "aria-label": about.map((row) => row.join(" ")).join(", ") }, PH.ui.icon("page"));
    PH.ui.hoverPopup(info, () => [PH.ui.facts(about)]);
    const facts = about;
    (card ? head : side).append(info);

    if (!card && listing.unidentified) {
      body.append(el("span", { class: "ph-saved-unidentified", text: "Unidentified" }));
    }

    /* Same spot the compare modal's own header puts it — right after
       price/Unidentified, before the property blocks — so the card and
       the compare modal read consistently. */

    /* Item Level/Requires Level, Quality/defenses, and Base Percentile
       (see itemPropertyBlocks) — each its own small-divided group, then
       the mods themselves behind the more prominent divider GGG's own
       item popup uses between its implicit and explicit sections
       (verified 2026-08 against a real popup's outerHTML), rather than
       everything just run together in one plain list the way this used
       to render. */
    const propertyBlocks = card ? [] : itemPropertyBlocks(listing);
    body.append(...propertyBlocks);
    const runes = card ? null : runeLines(listing);
    if (runes) body.append(runes);
    /* Enchant mods already rendered as their own group inside
       itemPropertyBlocks above (see enchantEntries) — excluded here so
       they don't also show up a second time in the regular mods list. */
    const displayMods = excludeEnchantMods(listing.mods).filter((mod) => !isRune(mod));
    if (card) {
      body.append(card);
      addArt(card, listing);
    }
    else if (displayMods.length) {
      /* Shown for an unidentified listing too — its mods are just
         whatever implicit(s) it has, which are genuinely visible on the
         real item even unidentified (only explicit/rolled affixes are
         hidden). Older listings have a plain string per mod, not
         { id, text, value }. */
      if (propertyBlocks.length || runes) body.append(el("hr", { class: "ph-item-divider" }));
      body.append(itemModsBlock(displayMods));
    }
    if (!card && listing.corrupted) body.append(el("div", { class: "ph-card-line ph-detail-state", text: "Corrupted" }));

    const sockets = socketRow(listing, context);
    if (sockets) body.append(sockets);
    seatSockets(body.querySelector(".ph-card"), sockets);

    /* Icons only, in one row across the card; each says what it does on hover.
       An item on the build has none: its search and crafting sit in its title,
       and it can't be taken off the build from its card. */
    if (!(context.onBuild && card)) row.append(el("div", { class: "ph-toolbar ph-toolbar-icons ph-saved-tools" },
      url
        ? el("a", {
            class: "ph-icon-btn ph-rerun-link", href: url,
            title: "Open the search this was saved from", "aria-label": "Open the search this was saved from",
          }, PH.ui.icon("refresh"))
        /* Greyed rather than gone, so the row is the same on every item. */
        : el("button", { type: "button", class: "ph-icon-btn ph-rerun-link", disabled: true,
            title: "No saved search for this item", "aria-label": "No saved search for this item" },
          PH.ui.icon("refresh")),
      searchable(listing)
        ? button("Search item", { class: "ph-btn ph-search-trade", onClick: () => PH.find.toggleSaved(listing) })
        : null,
      bookmarkButton(listing, { iconOnly: true }),
      listing.location?.version === "2" ? openBuildButton(listing, context.openBuild) : null,
      listing.location?.version === "2" ? solvedButton(listing) : null,
      listing.location?.version === "2"
        ? PH.ui.iconButton(PH.ui.icon("link"), {
            title: listing.solvedBuild ? `Linked to ${listing.solvedBuild.name}. Click to change.` : "Link to a build",
            onClick: () => PH.builds.pick("listing", listing.id),
          })
        : null,
      PH.craft.button(listing, "ph-icon-btn"),
      PH.ui.iconButton(PH.ui.icon("trash"), {
        class: "ph-icon-btn-danger",
        title: "Delete",
        onClick: async () => { await PH.store.deleteSavedListing(listing.id); PH.panel.refresh(); },
      })
    ));
    const tools = row.querySelector(":scope > .ph-saved-tools");
    if (tools) sweep(tools);

    if (listing.solvedBuild) {
      body.append(el("div", { class: "ph-saved-meta", text: `Build: ${listing.solvedBuild.name}` }));
    }

    /* A click on the item selects it, and another lets it go. */
    row.classList.toggle("ph-saved-picked", selected.has(listing.id));
    const onItem = (e) => !e.target.closest(
      "button, input, a, .ph-saved-fold, .ph-saved-socketed, .ph-find-keep, .ph-find-price, .ph-trade-price, .ph-menu");
    row.addEventListener("click", (e) => { if (onItem(e)) pick(listing.id, row); });

    const bar = card ? card.querySelector(".ph-card-head") : head;
    /* Scrolling folds and reopens without changing what was chosen. */
    row.phSetOpen = (open, quiet) => {
      row.classList.toggle("ph-saved-shut", !open);
      if (!open) row.querySelector(".ph-saved-socketed")?.phClose?.();
      if (!quiet) setShut([listing.id], !open);
    };
    row.classList.toggle("ph-saved-shut", shutItems().has(listing.id));
    bar?.classList.add("ph-saved-fold");
    bar?.append(itemMenu(listing, url, context.openBuild));
    bar?.addEventListener("click", (e) => {
      if (e.target.closest("button, input, a, .ph-find-keep, .ph-find-price, .ph-trade-price")) return;
      const from = row.getBoundingClientRect().height;
      const shutNow = row.classList.toggle("ph-saved-shut");
      PH.unfold.grow(row, from);
      if (shutNow) row.querySelector(".ph-saved-socketed")?.phClose?.();
      setShut([listing.id], shutNow);
      /* Every folder the item is in says what its button would now do. */
      for (let box = row.parentElement; box; box = box.parentElement) {
        const fold = box.querySelector(":scope > :is(.ph-folder-head, .ph-saved-group-head) .ph-saved-group-fold");
        if (fold) labelFold(fold, fold.ids);
      }
    });

    if (listing.itemText && listing.location?.version === "2") PH.find.showSaved(listing, "", context, row);

    /* Before the button row, which takes a line of its own. */
    side.after(body);
    if (card) {
      side.remove();
      const about = head.querySelector(".ph-saved-info");
      about.className = "ph-find-keep";
      const top = card.querySelector(".ph-card-head");
      if (top) {
        /* The name in one piece, so a shut card can run it on a single line;
           hovering it then says what the page icon did. */
        const name = el("div", { class: "ph-card-name" }, ...top.querySelectorAll(":scope > div:not([class])"));
        top.prepend(name);
        /* A shut item shows its art. The place is held where there is none, so
           the names stay in line. */
        const slot = el("span", { class: "ph-row-art" });
        name.before(slot);
        /* The picture the open item shows, which may still be being looked up. */
        const art = card.querySelector(".ph-saved-art");
        const copy = () => slot.replaceChildren(el("img", { src: art.getAttribute("src"), alt: "" }));
        if (art?.getAttribute("src")) copy();
        else art?.addEventListener("load", copy, { once: true });
        PH.ui.hoverPopup(name, () => (row.classList.contains("ph-saved-shut") && !document.querySelector("#ph-panel .ph-menu-open")
          ? [PH.ui.facts(facts)] : []));
      }
      top?.append(about);
      if (context.onBuild && top) {
        const trade = PH.ui.iconButton(PH.ui.icon("impact"), {
          title: `Trade search for ${listing.name || listing.title || "this item"}`,
          class: "ph-find-open ph-find-second",
          onClick: () => PH.find.toggleSaved(listing),
        });
        trade.disabled = !searchable(listing);
        /* Lit while its search is showing, as a slot's is. */
        trade.setAttribute("aria-expanded", String(PH.find.savedOpen(listing) && PH.find.showing()));
        top.classList.add("ph-card-tooled");
        top.append(...[trade, PH.craft.button(listing, "ph-find-craft ph-find-third")].filter(Boolean));
      }
      if (priceBadge) {
        card.querySelector(".ph-card-head")?.append(el("div", { class: "ph-find-price" }, priceBadge));
      }
      head.remove();
    }
    return row;
  }

  return { isCorrupted, openOnly, render, foldButton, labelFold, addArt, socketRow, seatSockets, bookmarkButton, sweep, enhanceRows, syncSaveButtons, savingTo, joinBuild, hungItems, totalHistory, buildItems, resetTotal, forgetTotal, clearPrices };
})();
