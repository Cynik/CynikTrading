/* =========================================================================
   staging.js — a pasted item, held in the list's place until it is closed.
   =========================================================================
   Nothing is stored until an action asks for it. The item is kept in this
   browser tab's session, so it is still there after its search reloads the
   page, and closing it brings back the list as it was.
   ========================================================================= */

window.PH = window.PH || {};

PH.staging = (() => {
  const KEY = "ph.staged";
  const ID = "staged"; // what the trade search beside the panel knows it by
  const PICKS = "ph.staged.picks"; // its search, as last set
  const picks = {
    read: () => { try { return JSON.parse(sessionStorage.getItem(PICKS)); } catch { return null; } },
    write: (value) => (value ? sessionStorage.setItem(PICKS, JSON.stringify(value)) : sessionStorage.removeItem(PICKS)),
  };

  const current = () => {
    try { return JSON.parse(sessionStorage.getItem(KEY)); } catch { return null; }
  };

  const normal = (text) => text?.replace(/\r\n?/g, "\n").trim();
  const sameAs = (item) => (l) => normal(l.itemText) === item.itemText;

  /* Shows the item's search again, or puts it away. */
  function search() {
    if (PH.find.savedOpen({ id: ID }) && PH.find.showing()) return PH.find.reset();
    PH.find.toggleSaved({ id: ID });
  }

  /* A new paste takes the place of the last. */
  function open(listing) {
    PH.find.reset();
    picks.write(null);
    sessionStorage.setItem(KEY, JSON.stringify({ ...listing, id: ID }));
    PH.find.openSaved(ID); // its trade search opens with it
    PH.panel.expand();
    PH.panel.refresh();
  }

  function close() {
    sessionStorage.removeItem(KEY);
    picks.write(null);
    PH.find.reset();
    PH.panel.restorePlace();
  }

  /* The saved copy, making it first if need be. */
  async function keep(item) {
    const { id, ...listing } = item;
    const saved = await PH.store.saveSavedListingUnlessDuplicate(listing, sameAs(item))
      ?? (await PH.store.getSavedListings()).find(sameAs(item));
    /* One saved from a trade row has its own price. */
    if (/^(paste|build):/.test(saved?.sourceId ?? "")) await PH.find.keepPrice(item.itemText, saved.id);
    PH.find.keepPicks(item.itemText, picks.read());
    return saved;
  }

  /* Saving is acting on a pasted item: its view closes, and a bubble on the
     Saved tab says where it went. */
  function done() {
    close();
    PH.ui.toast("Item saved.", { at: document.querySelector('#ph-panel [data-tab="saved"]') });
  }

  /* The actions sit under the item as icons, as they do under a saved one. */
  function saveButton(item, stored, groups, build) {
    const { iconButton, icon, menu } = PH.ui;
    /* On the Builds tab it saves to the build on screen, as a trade row does. */
    if (build) {
      if (stored && PH.builds.isSame(stored.solvedBuild, build)) {
        const held = iconButton(icon("disk"), { title: `On ${build.name}` });
        held.disabled = true;
        return held;
      }
      return iconButton(icon("disk"), {
        title: stored ? `Add to ${build.name}` : `Save to build: ${build.name}`,
        onClick: async () => {
          if (stored) {
            await PH.saved.joinBuild(stored, build);
            return PH.panel.refresh();
          }
          const saved = await keep(item);
          await PH.builds.assign({ kind: "listing", id: saved.id }, build);
          close();
        },
      });
    }
    if (stored) {
      const kept = iconButton(icon("disk"), { title: "Already on the Saved tab" });
      kept.disabled = true;
      return kept;
    }
    const save = async (groupId) => {
      const saved = await keep(item);
      if (groupId) await PH.store.setListingGroup(saved.id, groupId);
      done();
    };
    if (!groups.length) return iconButton(icon("disk"), { title: "Save to the Saved tab", onClick: () => save() });
    return menu([
      { label: "No folder", onClick: () => save() },
      ...groups.map((group) => ({ label: group.title, onClick: () => save(group.id) })),
    ], { trigger: iconButton(icon("disk"), { title: "Save to the Saved tab" }) });
  }

  async function render(container) {
    const item = current();
    const { el, button, iconButton, icon } = PH.ui;
    /* A search run from this item stays run, however its popup is used after. */
    if (!item.ran && PH.find.searchedFor(item.itemText)) {
      item.ran = true;
      sessionStorage.setItem(KEY, JSON.stringify(item));
    }
    const { savedListings, leagues: lastSeenLeagues, savedGroups = [], folders } = await PH.store.readAll();
    const pageLocation = PH.location.current();
    const context = { pageLocation, lastSeenLeagues, folders };
    const stored = savedListings.find(sameAs(item));
    const build = await PH.saved.savingTo();
    const searched = item.ran && pageLocation.type && pageLocation.slug;

    const card = PH.find.itemCard(item.itemText, { stated: !item.sourceId?.startsWith("build:"), mods: item.mods });
    PH.saved.addArt(card, item);
    const sockets = PH.saved.socketRow(item, context, "Sockets");

    let bookmark;
    if (searched) {
      bookmark = PH.saved.bookmarkButton({ title: item.title, location: {
        version: pageLocation.version, type: pageLocation.type, slug: pageLocation.slug } }, { iconOnly: true });
    } else {
      bookmark = iconButton(icon("bookmark"), { title: "Search for this item first, then bookmark the search" });
      bookmark.disabled = true;
    }

    const view = el("div", { class: "ph-staged" },
      el("div", { class: "ph-saved-row ph-saved-carded" },
        el("div", { class: "ph-saved-body" }, card,
          stored?.solvedBuild ? el("div", { class: "ph-saved-meta", text: `Build: ${stored.solvedBuild.name}` }) : null),
        el("div", { class: "ph-toolbar ph-toolbar-icons ph-saved-tools" },
          button("Search item", { class: "ph-btn ph-search-trade", onClick: search }),
          saveButton(item, stored, savedGroups, build),
          iconButton(icon("link"), {
            title: stored?.solvedBuild ? `Linked to ${stored.solvedBuild.name}. Click to change.`
              : "Link to a build: saves it too",
            onClick: async () => {
              const saved = await keep(item);
              done();
              await PH.panel.refresh();
              PH.builds.pick("listing", saved.id);
            },
          }),
          bookmark,
          /* Craft of Exile's emulator here is the sequel's. */
          pageLocation.version === "2" && PH.craft.button({ sourceId: "paste:", location: { version: "2" }, itemText: item.itemText }))));
    PH.saved.sweep(view.querySelector(".ph-saved-tools"));
    /* The picture is left clean: the sockets have their own section under the item. */
    if (sockets) view.append(sockets);
    container.append(view);
    const priceId = /^(paste|build):/.test(stored?.sourceId ?? "") ? stored.id : undefined;
    PH.find.showSaved({ ...item, priceId, picks }, "", context, view);
  }

  return { open, close, current, render };
})();
