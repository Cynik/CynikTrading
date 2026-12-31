/* =========================================================================
   builds.js — the Builds tab, and linking things to a Solved Exile build.
   =========================================================================
   A folder or a saved listing can be linked to a build, stored on it as
   `solvedBuild: { name, level, cls }`, with the build's `id` once known. A bookmark is a search rather than one
   item, so it is listed under a build only when added by hand. PoE 2 only.
   ========================================================================= */

window.PH = window.PH || {};

PH.builds = (() => {
  const { el, button, empty, toast, formatPrice } = PH.ui;

  const LIST_KEY = "solvedBuildList";
  const BUILD_KEY = "solvedPinnedBuild";

  const nameKey = (build) => `${build.name}|${build.level ?? ""}`;
  const key = (build) => build.id ?? nameKey(build);
  /* What is stored for a chosen build; a list entry carries passing details too. */
  const stored = ({ id, name, level, cls, twin }) => ({ id, name, level, cls, twin });
  const label = (build) => (build.level ? `${build.name} (level ${build.level})` : build.name);

  let saveFirst = null; // { key, message } — a switch waiting on unsaved changes
  let listRead = false; // whether classes were already looked up on this page

  const portrait = (cls) => (cls ? `poe2-${cls.toLowerCase().replace(/[^a-z]+/g, "-")}` : null);
  /* Only an ascendancy has a picture, and only a class has colors: a character
     yet to ascend has the one without the other. */
  const picture = (cls) => (PH.icons.classNameFor(portrait(cls)) ? portrait(cls) : null);
  const classOf = (cls) => PH.icons.classNameFor(portrait(cls)) ?? (PH.icons.CLASS_COLORS[cls] ? cls : null);
  const classColors = (cls) => PH.icons.CLASS_COLORS[classOf(cls)] ?? [];

  /* A list kept from before may carry the open build's mark in its class. */
  const storedList = async () => ((await PH.browserAPI.storage.local.get(LIST_KEY))[LIST_KEY] ?? [])
    .map((b) => ({ ...b, cls: b.cls?.replace(/\s*Currently open/i, "") }));

  /* The open build takes everything sent from trade, whatever Solved Exile
     itself has open. */
  const currentBuild = async () => (await PH.browserAPI.storage.local.get(BUILD_KEY))[BUILD_KEY] ?? null;
  const isSame = (a, b) => Boolean(a && b) && (a.id && b.id ? a.id === b.id : nameKey(a) === nameKey(b));

  /* Gives everything pointing at `old` the exact build now chosen for it. */
  async function identify(old, build) {
    const stale = (item) => item?.solvedBuild && isSame(item.solvedBuild, old);
    const { folders, trades, savedListings } = await PH.store.readAll();
    for (const [folderId, list] of Object.entries(trades)) {
      for (const trade of list.filter(stale)) {
        await PH.store.saveTrade(folderId, { id: trade.id, solvedBuild: build });
      }
    }
    for (const folder of folders.filter(stale)) await PH.store.saveFolder({ id: folder.id, solvedBuild: build });
    for (const listing of savedListings.filter(stale)) {
      await PH.store.updateSavedListingSnapshot(listing.id, { solvedBuild: build });
    }
    if (isSame(await currentBuild(), old)) await setCurrentBuild(build);
    else PH.panel.refresh();
  }

  /* Builds stay listed once another is opened, as do imported ones, until
     taken off the list by hand. */
  const KEPT_KEY = "solvedKeptBuilds";
  const HIDDEN_KEY = "solvedHiddenBuilds";
  const savedList = async (name) => (await PH.browserAPI.storage.local.get(name))[name] ?? [];
  async function listed() {
    const all = [...await savedList(KEPT_KEY), await previousBuild(), ...Object.values(await imported())];
    const hidden = await savedList(HIDDEN_KEY);
    return all.filter((build, at) => build && !hidden.some((h) => isSame(h, build))
      && all.findIndex((other) => isSame(other, build)) === at);
  }
  /* Takes a build out of the panel: closed, its links cleared and off the
     list. The folders and saved items stay, and so does the build in Solved
     Exile. */
  /* Said only of a build Solved Exile holds. */
  const removing = (build) => `Remove “${build.name}” from Trade Helper?`
    + (String(build.id).startsWith("code:") && !copies[build.id] ? "" : " It stays in Solved Exile.");
  async function forget({ build, folders, trades, listings }, withFolders = false) {
    if (isSame(await currentBuild(), build)) await setCurrentBuild(null);
    for (const folder of folders) {
      await PH.store.saveFolder({ id: folder.id, solvedBuild: null,
        ...(folder.iconBeforeBuild === undefined ? {} : { icon: folder.iconBeforeBuild, iconBeforeBuild: undefined }) });
    }
    for (const { trade, folderId } of trades) await PH.store.saveTrade(folderId, { id: trade.id, solvedBuild: null });
    for (const listing of listings) await PH.store.updateSavedListingSnapshot(listing.id, { solvedBuild: null, folderId: null });
    /* The bin and the archive would otherwise bring it back with them. */
    await PH.store.unlinkHeld((linked) => isSame(linked, build), key(build));
    if (isSame(await previousBuild(), build)) await PH.browserAPI.storage.local.remove("solvedPreviousPin");
    await forgetMarks(build);
    await PH.browserAPI.storage.local.set({
      [KEPT_KEY]: (await savedList(KEPT_KEY)).filter((b) => !isSame(b, build)),
      [HIDDEN_KEY]: [...await savedList(HIDDEN_KEY), build],
    });
    if (withFolders) await PH.store.deleteFolder(...folders.map((folder) => folder.id));
    PH.panel.refresh();
  }

  /* The folders linked to a build are asked about along with it: kept, they
     stay on Bookmarks with no build; deleted, they are in the recycle bin. */
  async function folderChoice(folders) {
    const { folders: all, trades } = await PH.store.readAll();
    const searches = all.filter((f) => folders.some((one) => one.id === f.id || one.id === f.parentId))
      .reduce((sum, f) => sum + (trades[f.id]?.length ?? 0), 0);
    const one = folders.length === 1;
    return {
      says: ` Its folder${one ? ` “${folders[0].title}”` : "s"} ${one ? "holds" : "hold"} ${searches || "no"} ${searches === 1 ? "search" : "searches"}.`,
      keep: `Remove build, keep folder${one ? "" : "s"}`,
      drop: `Remove build and folder${one ? "" : "s"}`,
    };
  }
  async function askForget(event, found, message = removing(found.build)) {
    if (!found.folders.length || event.ctrlKey || event.metaKey) return PH.ui.askRemove(event, message, () => forget(found));
    const { says, keep, drop } = await folderChoice(found.folders);
    return PH.ui.askRemove(event, message + says, () => forget(found), keep, {
      other: { label: drop, danger: true, run: () => forget(found, true) },
      hint: `A deleted folder goes to the recycle bin; saved items stay in Saved. Ctrl+click skips this and keeps the folder${found.folders.length === 1 ? "" : "s"}.`,
    });
  }

  /* What was set by hand on the build itself goes with it, so one imported
     again starts afresh: its items' marks and searches, its saved items' total
     and fold, and its nameplate's name and look. */
  async function forgetMarks(build) {
    const id = key(build);
    await PH.find.forgetBuild(build);
    PH.saved.forgetTotal(build);
    keepFolded(id, false);
    const kinds = [ALIAS_KEY, SYNCED_KEY, FONT_KEY, FILL_KEY, LOOK_KEY, LINK_KEY, COLOR_KEY];
    const held = await PH.browserAPI.storage.local.get(kinds);
    const changed = kinds.filter((kind) => held[kind] && id in held[kind]);
    for (const kind of changed) delete held[kind][id];
    if (changed.length) await PH.browserAPI.storage.local.set(Object.fromEntries(changed.map((kind) => [kind, held[kind]])));
  }

  /* Takes out a build by itself, with whatever points at it. */
  async function letGo(build) {
    const found = (await tracked(await PH.store.readAll())).find((g) => isSame(g.build, build))
      ?? { build, folders: [], trades: [], listings: [] };
    let withFolders = false;
    if (found.folders.length) {
      const { says, keep, drop } = await folderChoice(found.folders);
      const chosen = await PH.ui.chooseNearby(`Remove “${build.name}” from Trade Helper?${says}`, keep, drop);
      if (chosen === null) return;
      withFolders = chosen === 1;
    }
    await forget(found, withFolders);
    toast(`Removed ${build.name} from Trade Helper.`);
  }
  const failed = (message, build) => PH.solved.fail(message,
    PH.solved.gone(message) ? ["Remove from Trade Helper", () => letGo(build)] : undefined);
  /* A new name or level there is taken up here. A build read from its code
     keeps the name it came with. */
  async function renamed(old, found) {
    if (!old.id || String(old.id).startsWith("code:") || found.id !== old.id || !found.name) return;
    if (found.name === old.name && (!found.level || found.level === old.level)) return;
    const next = { ...old, name: found.name, level: found.level ?? old.level };
    await PH.browserAPI.storage.local.set({
      [KEPT_KEY]: (await savedList(KEPT_KEY)).map((b) => (isSame(b, old) ? next : b)),
      ...(isSame(await previousBuild(), old) ? { solvedPreviousPin: next } : {}),
    });
    await identify(old, next);
  }

  /* Keeps a list just read from Solved Exile, and takes up the new names of
     builds renamed there. */
  async function keepList(builds) {
    await PH.browserAPI.storage.local.set({ [LIST_KEY]: builds });
    const known = [...linkedBuilds(await PH.store.readAll()), ...await listed(), await currentBuild()];
    for (const found of builds) {
      const old = known.find((b) => b?.id === found.id
        && (b.name !== found.name || (found.level && b.level !== found.level)));
      if (old) await renamed(old, found);
    }
  }

  async function setCurrentBuild(build) {
    const old = await currentBuild();
    if (build) {
      await PH.browserAPI.storage.local.set({
        [HIDDEN_KEY]: (await savedList(HIDDEN_KEY)).filter((b) => !isSame(b, build)),
      });
    }
    if (old && !isSame(old, build)) {
      await PH.browserAPI.storage.local.set({
        [KEPT_KEY]: [old, ...(await savedList(KEPT_KEY)).filter((b) => !isSame(b, old))].slice(0, 12),
        [HIDDEN_KEY]: (await savedList(HIDDEN_KEY)).filter((b) => !isSame(b, old)),
      });
    }
    await PH.browserAPI.storage.local.set({ [BUILD_KEY]: build });
    PH.panel.refresh();
  }

  /* Another build being opened, from here, another tab or an import, drops
     what belonged to the old one: its item, its search and its standing in
     Solved Exile. Gear read by another tab shows as soon as it lands. */
  let snapshots = [];
  let links = {};
  const noteSnapshots = (imports) => {
    links = imports ?? {};
    snapshots = Object.values(links);
  };
  PH.browserAPI.storage.local.get("solvedImports").then((s) => noteSnapshots(s.solvedImports));
  /* Builds read from their code that Solved Exile now holds a copy of. */
  let copies = {};
  PH.browserAPI.storage.local.get("solvedRemote").then((s) => {
    copies = s.solvedRemote ?? {};
    PH.panel.refresh();
  });
  /* Gear an import or refresh replaced is kept as saved items of its build. */
  async function keepReplaced() {
    const reply = await PH.browserAPI.runtime.sendMessage({ type: "PH_CLAIM_REPLACED" }).catch(() => null);
    const done = [];
    const entries = reply?.entries ?? [];
    /* Nobody waits on this, so PoEDB is given as long as it takes; all at once. */
    const known = await Promise.all(entries.map(({ gear }) => PH.find.affixesOf(gear, { wait: Infinity })));
    for (const [at, { key: entry, build, gear }] of entries.entries()) {
      const listing = PH.find.wornListing(gear, key(build), known[at]);
      let hash = 0;
      for (const ch of gear.text) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) | 0;
      listing.sourceId += `:${(hash >>> 0).toString(36)}`;
      listing.solvedBuild = build;
      await PH.store.saveSavedListingUnlessDuplicate(listing, (saved) => saved.sourceId === listing.sourceId);
      done.push(entry);
    }
    if (!done.length) return;
    await PH.browserAPI.runtime.sendMessage({ type: "PH_REPLACED_SAVED", keys: done }).catch(() => {});
    PH.ui.toast(`${done.length} replaced item${done.length > 1 ? "s are" : " is"} in Saved, under the build.`);
    PH.panel.refresh();
  }
  /* Left over from while no trade tab was open. */
  setTimeout(() => keepReplaced().catch(() => {}), 3000);
  /* Builds removed before their marks went with them, looked through once. One
     in use again keeps what it has. */
  setTimeout(async () => {
    const SWEPT = "removedBuildsSwept";
    if ((await PH.browserAPI.storage.local.get(SWEPT))[SWEPT]) return;
    await PH.browserAPI.storage.local.set({ [SWEPT]: true });
    const used = [await currentBuild(), ...linkedBuilds(await PH.store.readAll())];
    for (const build of await savedList(HIDDEN_KEY)) if (!used.some((one) => isSame(one, build))) await forgetMarks(build);
  }, 3000);

  /* The page a build read from its code came from. */
  const pageOf = (build) => String(build.id).startsWith("code:")
    && Object.keys(links).find((url) => url.startsWith("https://") && isSame(links[url], build));
  /* The same build's menu can be drawn in more than one place, so a refresh
     remembers which one it was chosen from. */
  const refreshItem = (build) => ({
    label: "Refresh from source",
    mark: `refresh-${build.id}`,
    disabled: !pageOf(build),
    onClick: (e) => {
      const mark = `[data-mark="refresh-${build.id}"]`;
      const index = [...document.querySelectorAll(mark)].indexOf(e.currentTarget.closest(".ph-menu-wrap"));
      refreshSource(build, { mark, index: Math.max(0, index) });
    },
  });
  /* The "…" button a refresh was chosen under, as it is drawn now, or else the
     Builds tab's: the answer is slow, and the panel may have changed. */
  function refreshAnchor({ mark, index }) {
    const drawn = (node) => (node?.getBoundingClientRect().width ? node : null);
    return drawn(document.querySelectorAll(mark)[index]?.firstElementChild)
      ?? drawn(document.querySelector('#ph-panel [data-tab="builds"]')) ?? undefined;
  }

  async function refreshSource(build, from) {
    if (checks.get(key(build))?.busy) return;
    checks.set(key(build), { busy: "Reading the source page…" });
    PH.panel.refresh();
    let unreachable = false;
    const result = await PH.browserAPI.runtime.sendMessage({ type: "PH_REFRESH_SOURCE", id: build.id })
      .catch(() => {
        unreachable = true;
        return { error: "Couldn't reach Trade Helper. Refresh the page and try again." };
      });
    checks.delete(key(build));
    await PH.panel.refresh();
    const at = refreshAnchor(from);
    if (result?.error) {
      PH.ui.toast(result.error, { error: true, at,
        action: unreachable ? ["Refresh page", () => location.reload()]
          : ["Try again", () => refreshSource(build, from)] });
    }
    /* An update is reported by the import's own result box. */
    else if (result?.same) PH.ui.toast("No change on the source page.", { at });
  }

  /* Only a build Solved Exile holds can have its gear read from there. */
  const readable = (build) => !String(build.id).startsWith("code:")
    || Boolean(copies[build.id] && !copies[build.id].stale);
  PH.browserAPI.storage.onChanged?.addListener((changes) => {
    if (changes.solvedImports) noteSnapshots(changes.solvedImports.newValue);
    if (changes.solvedReplaced?.newValue?.length) keepReplaced().catch(() => {});
    if (changes.solvedRemote) {
      copies = changes.solvedRemote.newValue ?? {};
      for (const [id, found] of checks) if (found.add && copies[id] && !copies[id].stale) checks.delete(id);
      PH.panel.refresh();
    }
    const change = changes[BUILD_KEY];
    const who = (build) => (build ? key(build) : "");
    if (change && who(change.oldValue) !== who(change.newValue)) {
      PH.find.reset();
      solvedNow = null;
      checkSolved();
    }
    if (change || changes.solvedGear || changes[KEPT_KEY] || changes[HIDDEN_KEY]) PH.panel.refresh();
  });

  /* A folder's build takes over from the open one on that folder's searches. */
  /* The folder with a build that bookmarks the search on this page. */
  async function searchFolder() {
    const page = PH.location.current();
    if (!page.slug) return null;
    const { folders, trades } = await PH.store.readAll();
    for (const folder of folders) {
      /* A sub-folder's searches belong to its parent's build. */
      const owner = folder.parentId ? folders.find((f) => f.id === folder.parentId) : folder;
      if (!owner?.solvedBuild || owner.archivedAt || owner.version !== page.version) continue;
      for (const trade of trades[folder.id] ?? []) {
        if (trade.location.type !== page.type) continue;
        if (await PH.location.searchQueriesMatch(trade.location.slug, page.slug)) return owner;
      }
    }
    return null;
  }

  /* What gets sent from this page: the folder's build ("folder"), or else the
     open one ("open"). One picked by hand beats the folder until the search
     changes. */
  let chosenAt = null;
  /* A search opened from another build's folder on the Builds tab, or saved to
     one there, leaves the open build open. Kept for the browser tab, as opening
     a search can load the page again. */
  const STAY_KEY = "ph.stayAt";
  const stayAt = (slug) => sessionStorage.setItem(STAY_KEY, slug ?? "");
  async function target() {
    const folder = await searchFolder();
    const { slug } = PH.location.current();
    if (folder && chosenAt !== slug && !(await PH.location.searchQueriesMatch(sessionStorage.getItem(STAY_KEY), slug))) return { build: folder.solvedBuild, folder, from: "folder" };
    return { build: await currentBuild(), folder: null, from: "open" };
  }

  /* The builds tab's menu lists builds in place; anything else being linked to
     one is chosen for in a box beside the panel. */
  async function pick(kind, id) {
    const { folders, trades, savedListings } = await PH.store.readAll();
    const item = kind === "folder" ? folders.find((f) => f.id === id)
      : kind === "trade" ? trades[id.split("/")[0]]?.find((t) => t.id === id.split("/")[1])
        : savedListings.find((l) => l.id === id);
    if (!item) return;
    const target = { kind, id };
    PH.subfolders.popout("Link to a build").append(
      PH.subfolders.card("Builds", el("div", { class: "ph-build-hint", text: item.title || "Untitled item" }),
        chooser((build) => assign(target, build), null, item.solvedBuild),
        item.solvedBuild
          ? button(`${kind === "folder" ? "Unlink" : "Remove"} from ${item.solvedBuild.name}`,
            { onClick: (e) => remove(e, target, item.solvedBuild, item.title || "Untitled item") })
          : ""));
  }

  /* A folder and its build show one set of colors. Where each has its own and
     they differ, which to keep is asked: the folder's repaint any other folder
     linked to the build, the build's repaint the folder. Resolves to what each
     folder is to change, or null when the question is called off. */
  async function adoptColors(folder, build) {
    await aliases();
    const PARTS = ["color", "rows", "second"];
    /* A "default" fill is no fill of its own. */
    const value = (f, part) => (part === "rows" && f?.[part] === "default" ? null : f?.[part] ?? null);
    const colored = (f) => PARTS.some((part) => value(f, part));
    const palette = (f) => Object.fromEntries(PARTS.map((part) => [part, f?.[part]]));
    const others = (await PH.store.getFolders()).filter((f) => f.id !== folder.id);
    const linked = linkedTo(build, others);
    const worn = dressed(build, others);
    const kept = worn.find((f) => f.color) ?? worn.find(colored);
    if (!colored(folder)) {
      /* The color picked for the nameplate stands in where nothing else does. */
      const own = (await colors())[key(build)];
      if (colored(kept)) return { mine: palette(kept), theirs: [] };
      return { mine: own && own !== "default" ? { color: own } : {}, theirs: [] };
    }
    const repaint = () => linked.map((f) => ({ id: f.id, ...palette(folder) }));
    if (!colored(kept)) return { mine: {}, theirs: repaint(), folderWins: true };
    if (PARTS.every((part) => value(folder, part) === value(kept, part))) return { mine: {}, theirs: [] };
    const choice = await PH.ui.chooseNearby(`The folder “${folder.title}” and the build have different colors.`,
      "Use folder colors", "Use build colors");
    if (choice === null) return null;
    return choice === 0
      ? { mine: {}, theirs: repaint(), folderWins: true }
      : { mine: palette(kept), theirs: [] };
  }

  /* The saved items in a folder's sub-folders, which go with it when it is
     linked to another build. */
  async function filedIn(folder, next) {
    if (!folder.solvedBuild || isSame(folder.solvedBuild, next)) return [];
    const subs = (await PH.store.getFolders()).filter((f) => f.parentId === folder.id).map((f) => f.id);
    return (await PH.store.getSavedListings()).filter((l) => subs.includes(l.folderId) && isSame(l.solvedBuild, folder.solvedBuild));
  }

  /* A folder leaves another build only when that is confirmed. */
  async function mayMove(folder, build) {
    if (!folder?.solvedBuild || isSame(folder.solvedBuild, build)) return true;
    const { length } = await filedIn(folder, build);
    const along = length ? ` The ${length === 1 ? "saved item" : `${length} saved items`} in its sub-folders will move with it.` : "";
    return PH.ui.confirmNearby(`Move “${folder.title}” from ${folder.solvedBuild.name} to ${build.name}?${along}`, "Move", "Cancel");
  }

  /* A folder wears its build's class portrait, and gets its own icon back when
     the build is unlinked. Resolves to false when the link is called off. */
  async function linkFolder(id, solvedBuild) {
    const folder = (await PH.store.getFolders()).find((f) => f.id === id);
    if (!folder) return null;
    const changes = { id, solvedBuild };
    let folderWins = false;
    if (solvedBuild) {
      /* Choosing the folder's own build again changes no colors. */
      const adopted = isSame(folder.solvedBuild, solvedBuild)
        ? { mine: {}, theirs: [] } : await adoptColors(folder, solvedBuild);
      if (!adopted) return false;
      Object.assign(changes, adopted.mine);
      folderWins = adopted.folderWins;
      for (const other of adopted.theirs) await PH.store.saveFolder(other);
      changes.iconBeforeBuild = folder.solvedBuild ? folder.iconBeforeBuild : folder.icon ?? null;
      if (picture(solvedBuild.cls)) changes.icon = picture(solvedBuild.cls);
      /* Without a portrait of its own to wear, it takes off the last build's. */
      else if (folder.solvedBuild && folder.iconBeforeBuild !== undefined) changes.icon = folder.iconBeforeBuild;
    } else if (folder.iconBeforeBuild !== undefined) {
      changes.icon = folder.iconBeforeBuild;
      changes.iconBeforeBuild = undefined;
    }
    const saved = await PH.store.saveFolder(changes);
    if (solvedBuild) await PH.subfolders.gatherAll({ ...folder, ...changes });
    if (solvedBuild) for (const item of await filedIn(folder, solvedBuild)) await PH.store.updateSavedListingSnapshot(item.id, { solvedBuild });
    await aliases();
    if (folderWins && colorLinks[key(solvedBuild)]?.side === "folders") await keepLink(solvedBuild);
    /* The look a build keeps for itself, for when no folder is left, is brought up to its link. */
    const gone = !isSame(folder.solvedBuild, solvedBuild) && folder.solvedBuild;
    if (gone && colorLinks[key(gone)]?.side === "folders") await copyDown(gone);
    return saved;
  }

  /* A link taken away can't be restored, so every way of taking one asks. */
  const remove = (event, target, build, title) => PH.ui.askRemove(event,
    target.kind === "folder" ? `Unlink “${title}” from ${build.name}?` : `Remove “${title}” from ${build.name}?`,
    () => assign(target, null), target.kind === "folder" ? "Unlink" : "Remove");

  async function assign({ kind, id }, solvedBuild) {
    let found = true;
    if (kind === "folder") {
      if (solvedBuild && !(await mayMove((await PH.store.getFolders()).find((f) => f.id === id), solvedBuild))) return;
      found = await linkFolder(id, solvedBuild);
      if (found === false) return PH.subfolders.close();
    } else if (kind === "trade") {
      const [folderId, tradeId] = id.split("/");
      found = await PH.store.saveTrade(folderId, { id: tradeId, solvedBuild });
    } else {
      await PH.store.updateSavedListingSnapshot(id, { solvedBuild, ...(solvedBuild ? {} : { folderId: null }) });
    }
    if (!found) toast("That no longer exists.", { error: true });
    else toast(solvedBuild ? `${kind === "folder" ? "Linked to" : "Added to"} ${solvedBuild.name}.` : "Unlinked from the build.");
    PH.subfolders.close();
    PH.panel.refresh();
  }

  /* A saved item goes to Solved Exile only when asked: to its build's stash, or
     to that of one picked for the purpose. */
  async function sendToSolved(id) {
    const listing = (await PH.store.getSavedListings()).find((l) => l.id === id);
    if (!listing) return;
    if (listing.solvedBuild) return stashListing(id, listing.solvedBuild);
    PH.subfolders.popout("Save to Solved Exile").append(
      PH.subfolders.card("Builds", el("div", { class: "ph-build-hint", text: listing.title || "Untitled item" }),
        chooser((build) => {
          PH.subfolders.close();
          stashListing(id, build);
        })));
  }

  /* Once per build. Taking the item off the build leaves the stash alone. */
  const stashing = new Set();
  async function stashListing(id, build) {
    const find = async () => (await PH.store.getSavedListings()).find((l) => l.id === id);
    const listing = await find();
    const mark = `${id}|${key(build)}`;
    if (!listing || stashing.has(mark)) return;
    if (listing.stashedIn?.includes(key(build))) {
      return toast(`Already sent to ${build.name}'s stash.`, { action: ["Send again", async () => {
        const marks = (await find())?.stashedIn ?? [];
        await PH.store.updateSavedListingSnapshot(id, { stashedIn: marks.filter((k) => k !== key(build)) });
        stashListing(id, build);
      }] });
    }
    if (!listing.itemText) {
      return toast("Save this item again from its search to add it to the stash.", { error: true });
    }
    stashing.add(mark);
    try {
      if (await PH.solved.stash(listing.stashText ?? listing.itemText, build)) {
        const stashedIn = [...((await find())?.stashedIn ?? []), key(build)];
        await PH.store.updateSavedListingSnapshot(id, { stashedIn });
      }
    } finally {
      stashing.delete(mark);
    }
  }

  /* Every build something is already linked to. */
  function linkedBuilds({ folders, trades, savedListings }) {
    const all = [...folders, ...Object.values(trades).flat(), ...savedListings]
      .map((item) => item.solvedBuild)
      .filter(Boolean);
    return [...new Map(all.map((build) => [key(build), build])).values()];
  }

  /* A listed build wears the color picked for it, filled as its folder is.
     One with none keeps the extension's. */
  function dress(row, build) {
    Promise.all([colors(), PH.store.getFolders(), aliases()]).then(([own, all]) => {
      const font = plateFonts[key(build)] ?? linkedTo(build, all).find((f) => f.font)?.font;
      if (font) row.classList.add("ph-faced", `ph-font-${font}`);
      const hex = (value) => (/^#[0-9a-f]{6}$/i.test(value ?? "") ? value : null);
      const color = hex(ownColor(build, own, all));
      if (!color) return;
      const folder = plateFill(build, all);
      const gradient = folder?.rows === "gradient" || folder?.rows === "flip";
      const end = gradient ? hex(folder.second) ?? "#313949" : color;
      const [from, to] = folder?.rows === "flip" ? [color, end] : [end, color];
      row.classList.add("ph-own");
      row.style.cssText = `--own: ${color}; --own-from: ${from}; --own-to: ${to}`;
    });
    return row;
  }

  /* A build as its title bar shows it: portrait, name, then level and class. */
  function buildRow(build, on, onChoose) {
    const about = [build.level ? `Level ${build.level}` : "", build.cls,
      build.twin && build.edited ? `edited ${build.edited}` : "", on ? "linked" : ""].filter(Boolean).join(" · ");
    return dress(el("button", { type: "button", class: `ph-build-row${on ? " ph-on" : ""}`, onclick: () => onChoose(stored(build)) },
      picture(build.cls) ? el("span", { class: "ph-build-portrait" },
        PH.icons.render(picture(build.cls), { quiet: true })) : null,
      el("span", { class: "ph-build-row-text" },
        el("span", { class: "ph-build-row-name", text: build.name }),
        el("span", { class: "ph-build-row-about", text: about }))), build);
  }

  /* The list of builds, for whatever needs one chosen. Those known here show
     at once, then the list is read from Solved Exile again, so that builds
     deleted or renamed there are not left on show. */
  function chooser(onChoose, onCancel, current = null, hide = []) {
    const list = el("div", { class: "ph-build-picker-list" });
    const more = button("Refresh list", { onClick: () => load() });

    /* Linked builds, ones imported from a code (Solved Exile lists none of
       those), and the last list read from it, which comes last, being the more
       complete. After a fresh read, a linked one missing from it is gone. */
    const everything = async (read) => {
      const linked = linkedBuilds(await PH.store.readAll()).filter((b) => !read?.length || !b.id
        || String(b.id).startsWith("code:") || read.some((r) => r.id === b.id));
      const imports = (await listed()).filter((b) => String(b.id).startsWith("code:"));
      return [...linked, ...imports, ...(read ?? await storedList())];
    };

    const show = (known) => {
      let builds = [...new Map(known.map((b) => [key(b), b])).values()];
      /* An older link without an id is the same build as the listed one. */
      builds = builds.filter((b) => b.id || !builds.some((other) => other.id && nameKey(other) === nameKey(b)));
      builds = builds.filter((b) => !hide.some((h) => isSame(h, b)));
      list.replaceChildren(...builds.map((build) => buildRow(build, isSame(build, current), onChoose)));
      requestAnimationFrame(() => { if (list.isConnected && !list.closest(".ph-flyout")) PH.ui.reveal(list.parentElement ?? list); });
      return builds.length;
    };

    /* A `quiet` read follows a list already on show: it never asks or opens
       Solved Exile, and a failure leaves that list as it is. */
    async function load(quiet = false) {
      more.disabled = true;
      more.textContent = "Reading your builds…";
      let timer;
      const result = await Promise.race([
        PH.solved.builds("list", undefined, undefined, undefined, { quiet }),
        new Promise((resolve) => { timer = setTimeout(() => resolve({
          error: "Solved Exile didn't answer. Switch to its tab once, then try again.",
        }), 45000); }),
      ]);
      clearTimeout(timer);
      more.disabled = false;
      more.textContent = "Refresh list";
      if (result.error) return quiet ? undefined : PH.solved.fail(result.error);
      /* Nothing at all is more likely signed out than everything deleted. */
      if (quiet && !result.builds.length) return undefined;
      await keepList(result.builds);
      if (!show(await everything(result.builds))) list.append(empty(hide.length ? "No other builds in Solved Exile." : "No saved builds in Solved Exile."));
    }

    everything().then((known) => load(show(known) > 0));

    return el("div", { class: "ph-build-picker" },
      list,
      el("div", { class: "ph-toolbar-row" }, more, onCancel ? button("Cancel", { onClick: onCancel }) : null));
  }

  /* What Solved Exile has open, checked on load, on coming back to this page
     and after each job, so a mismatch shows before anything is clicked. */
  let solvedNow = null;
  let barStrip = null;
  let checked = 0;
  let loadingJob = null;

  async function checkSolved() {
    if (!barStrip) return;
    const turn = ++checked;
    const result = await PH.solved.builds("status");
    if (turn !== checked) return;
    const before = JSON.stringify(solvedNow);
    solvedNow = result.error ? null : result;
    if (JSON.stringify(solvedNow) !== before) redraw();
  }

  /* The open build shows on the bar above the list, or on the Builds tab's card. */
  const redraw = () => (PH.panel.tab() === "builds" ? PH.panel.refresh() : renderBar(barStrip));

  function watch() {
    window.addEventListener("focus", checkSolved);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) checkSolved(); });
  }

  /* An id settles it; without one, a name and level do, unless shared. */
  function isLoaded(build, open) {
    if (build.id && open.id) return build.id.endsWith(open.id);
    return !build.twin && open.name === build.name && (!build.level || !open.level || open.level === build.level);
  }

  async function loadCurrent(build, save = false) {
    let stopped = false;
    const job = PH.solved.startJob("the build to load", () => {
      stopped = true;
      loadingJob = null;
      redraw();
    });
    loadingJob = job;
    redraw();
    const result = await PH.solved.builds("open", build, save, job);
    /* It may have been past stopping, so what is open is looked at again. */
    if (stopped) return checkSolved();
    loadingJob = null;
    PH.solved.endJob(job);
    redraw();
    if (result.error && !result.unsaved) failed(result.error, build);
    else if (!result.error) await renamed(build, result);
  }

  /* A build whose gear has been read can be worked with as it stands, so a
     mismatch only turns its load build button red, with a passing note; the box
     with the ways out opens from there. A build never read shows the box until
     it is dismissed. Each is for one build and one state of Solved Exile. */
  const dismissed = new Set();
  const asked = new Set();
  let readKey = null; // the open build, once its gear has been read
  const boxed = (build) => !dismissed.has(warningKey(build))
    && (readKey !== key(build) || asked.has(warningKey(build)));
  const warningKey = (build) => `${key(build)}|${solvedNow?.closed ? "closed" : solvedNow?.name}`;
  /* What Solved Exile has that doesn't match the open build, if anything. */
  function mismatch(build) {
    const open = solvedNow;
    /* While its gear is being read the build is on its way to being open. */
    /* A build held here needs nothing open in Solved Exile. */
    if (!build || build.id?.startsWith("code:") || !open || open.asleep || PH.find.reading(build)) return null;
    if (snapshots.some((s) => isSame(s, build))) return null;
    if (open.closed) return { message: "Solved Exile isn't open." };
    if (!open.name || isLoaded(build, open)) return null;
    const other = open.name === build.name ? `Another “${open.name}”` : `“${open.name}”`;
    return { open, message: `${other} is open in Solved Exile${open.unsaved ? ", with unsaved changes" : ""}.` };
  }

  function solvedWarning(build) {
    if (loadingJob) return PH.solved.progressBox(loadingJob);
    const found = mismatch(build);
    if (!found || !boxed(build)) return null;
    const { open, message } = found;
    const close = () => { asked.delete(warningKey(build)); dismissed.add(warningKey(build)); PH.panel.refresh(); };
    return PH.solved.problem({
      message,
      load: open && !open.unsaved ? () => loadCurrent(build) : null,
      save: open?.unsaved ? () => loadCurrent(build, true) : null,
      discard: open?.unsaved ? () => loadCurrent(build, "discard") : null,
      retry: checkSolved,
      close,
    });
  }

  /* The bar over the other tabs shows who is open. Unfolding it is not kept:
     it folds again on a change of tab or page. */
  /* A tray with nothing in it stays up in the nameplate. */
  let trayTucked = true;
  let trayTimer = 0;
  /* Whether the build's tray is pulled out, over Bookmarks or Saved. It starts
     folded and its state is not kept past a change of tab. */
  let pulled = false;
  const trayOpen = () => pulled;
  const setTray = (open) => { pulled = open; };
  const foldStrip = () => { clearTimeout(trayTimer); trayTucked = true; pulled = false; };
  const barClass = (open) => `ph-folder-head ph-build-head${open ? "" : " ph-bar-folded"}`;
  /* A press on the bar itself, not on one of its buttons. */
  const onBar = (run) => (event) => {
    if (!event.target.closest("button, .ph-menu, .ph-folder-total")) run();
  };
  /* A nameplate answers on its portrait and name only, so a press that misses
     one of its buttons does nothing. */
  const onPlate = (run) => (event) => {
    /* Nothing to fold while a new build is loading over the name. */
    if (event.target.closest(".ph-importing")) return;
    if (event.target.closest(".ph-plate-top")) onBar(run)(event);
  };
  /* The character can be named by hand, for each build. */
  const ALIAS_KEY = "characterNames";
  /* Character names as Solved Exile has them, by build. */
  const SYNCED_KEY = "characterSynced";
  let synced = {};
  /* Fonts picked for nameplates, read along with the names they are drawn with. */
  const FONT_KEY = "characterFonts";
  let plateFonts = {};
  /* A nameplate's own fill: { rows, second } for each character given one. */
  const FILL_KEY = "characterFills";
  let plateFills = {};
  /* The folders' look of a build with no folder linked, kept under its name. */
  const LOOK_KEY = "characterFolderLooks";
  let folderLooks = {};
  const keepLook = async (build, look) => {
    folderLooks = { ...folderLooks };
    if (look) folderLooks[key(build)] = look;
    else delete folderLooks[key(build)];
    await PH.browserAPI.storage.local.set({ [LOOK_KEY]: folderLooks });
  };
  /* A build whose nameplate or folders are linked to the other: `side` names the
     one that follows, `was` what it had before. */
  const LINK_KEY = "characterLinks";
  let colorLinks = {};
  const keepLink = async (build, link) => {
    colorLinks = { ...colorLinks };
    if (link) colorLinks[key(build)] = link;
    else delete colorLinks[key(build)];
    await PH.browserAPI.storage.local.set({ [LINK_KEY]: colorLinks });
  };
  const aliases = async () => {
    const got = await PH.browserAPI.storage.local.get([ALIAS_KEY, SYNCED_KEY, FONT_KEY, FILL_KEY, LOOK_KEY, LINK_KEY]);
    colorLinks = got[LINK_KEY] ?? {};
    folderLooks = got[LOOK_KEY] ?? {};
    synced = got[SYNCED_KEY] ?? {};
    plateFonts = got[FONT_KEY] ?? {};
    plateFills = got[FILL_KEY] ?? {};
    return got[ALIAS_KEY] ?? {};
  };
  /* A nameplate keeps the color picked for it; until then it follows its
     linked folder's. "default" is a pick of no color. */
  const COLOR_KEY = "characterColors";
  const colors = async () => (await PH.browserAPI.storage.local.get(COLOR_KEY))[COLOR_KEY] ?? {};
  const linkedTo = (build, folders) => (folders ?? [])
    .filter((f) => f.version === "2" && !f.archivedAt && !f.parentId && isSame(f.solvedBuild, build));
  /* Folders of builds other than the open one, in the order Bookmarks has them. */
  const linkedElsewhere = (build, folders) => (folders ?? [])
    .filter((f) => f.version === "2" && !f.archivedAt && !f.parentId && f.solvedBuild && !isSame(f.solvedBuild, build));
  function colorOf(build, own, folders) {
    if (!build) return null;
    return ownColor(build, own, folders) ?? PH.icons.usualLook().color ?? null;
  }
  /* What says how a build's folders look: the folders linked to it, or with
     none, what was picked for the build itself. */
  const dressed = (build, folders) => {
    const linked = linkedTo(build, folders);
    return linked.length ? linked : [{ ...folderLooks[key(build)], font: plateFonts[key(build)] }];
  };
  const lookOf = async (build, folders) => { await aliases(); return dressed(build, folders); };
  const folderColor = (build, folders) => dressed(build, folders).find((f) => f.color)?.color ?? null;
  /* A color chosen on the build's folder shows on its nameplate again. */
  async function followFolder(build) {
    const own = await colors();
    if (own[key(build)] === undefined) return;
    delete own[key(build)];
    await PH.browserAPI.storage.local.set({ [COLOR_KEY]: own });
  }
  /* The color picked for this character, apart from the extension's. */
  function ownColor(build, own, folders) {
    if (colorLinks[key(build)]?.side === "plate") return folderColor(build, folders);
    const picked = own[key(build)];
    if (picked === "default") return null;
    return picked ?? folderColor(build, folders);
  }
  /* The nameplate's fill: its own, or its folders' while it follows them. */
  function plateFill(build, folders) {
    if (colorLinks[key(build)]?.side !== "plate") return plateFills[key(build)];
    const [main] = dressed(build, folders);
    return { rows: main.rows ?? null, second: main.second ?? PH.icons.theme().folder?.second ?? null };
  }
  async function putPlate(build, own, chosen) {
    const all = await colors();
    if (own === undefined) delete all[key(build)];
    else all[key(build)] = own;
    if (chosen === undefined) delete plateFills[key(build)];
    else plateFills[key(build)] = chosen;
    await PH.browserAPI.storage.local.set({ [COLOR_KEY]: all, [FILL_KEY]: plateFills });
  }
  /* Writes the nameplate's color and fill to the build's folders, their
     sub-folders going back to following them. Returns what was there. */
  async function copyDown(build) {
    const all = await PH.store.getFolders();
    const linked = linkedTo(build, all);
    const chosen = plateFills[key(build)];
    const look = { color: ownColor(build, await colors(), all), rows: chosen?.rows ?? null, second: chosen?.second ?? null };
    const plain = { color: null, rows: null, second: null };
    const mine = folderLooks[key(build)];
    const before = await PH.store.setFolderLooks(Object.fromEntries([
      ...linked.map((f) => [f.id, look]),
      ...all.filter((f) => linked.some((one) => one.id === f.parentId)).map((f) => [f.id, plain]),
    ]));
    if (!linked.length) await keepLook(build, look);
    /* A part a folder never had is kept as null, which storage doesn't drop. */
    const nulled = (parts) => Object.fromEntries(Object.entries(parts).map(([part, value]) => [part, value ?? null]));
    return { folders: Object.fromEntries(Object.entries(before).map(([id, parts]) => [id, nulled(parts)])), look: mine };
  }
  /* Ends a build's link, both looks left as they are shown. */
  async function endLink(build) {
    const side = colorLinks[key(build)]?.side;
    if (!side) return;
    if (side === "plate") {
      const all = await PH.store.getFolders();
      await putPlate(build, folderColor(build, all) ?? "default", plateFill(build, all));
    }
    await keepLink(build);
  }
  /* A change made on a build's folders ends their link to its nameplate, which
     stays as it is. Resolves to true when one ended. */
  async function releaseFolders(build) {
    await aliases();
    if (colorLinks[key(build)]?.side !== "folders") return false;
    await keepLink(build);
    return true;
  }
  /* The open build's looks, for the extension to follow: the nameplate's, which
     the title and tabs take, and its folders', which the folders take. Each is
     null while it has no color of its own. */
  async function leadLook() {
    if (PH.location.current().version !== "2") return null;
    const { build } = await target();
    if (!build) return null;
    const all = await PH.store.getFolders();
    const own = await colors();
    await aliases(); // reads the fills and looks; this can run before anything else has
    const color = ownColor(build, own, all);
    const chosen = plateFill(build, all);
    const fading = PH.icons.isGradient(chosen?.rows);
    /* A fade takes what it has no color of its own for as the nameplate does:
       from the extension's own color, or else the bronze. */
    const first = color ?? PH.icons.usualLook().color ?? PH.icons.FOLDER_COLORS[0][1];
    const plate = !color && !fading ? null : { color: first, rows: fading ? chosen.rows : "solid",
      second: fading ? chosen.second ?? PH.icons.theme().folder?.second ?? PH.icons.fadeDefault(first, PH.icons.theme()) : null };
    const linked = dressed(build, all);
    const f = linked.find((one) => one.color) ?? linked[0];
    const folders = !f?.color && !PH.icons.isGradient(f?.rows) ? null
      : { color: f.color ?? null, rows: f.rows ?? null, second: f.second ?? null };
    return plate || folders ? { plate, folders } : null;
  }
  /* Every nameplate's "colors" or "fonts", taken off; what it returns puts
     them back. */
  async function clearCharacters(what) {
    const keys = what === "fonts" ? [FONT_KEY] : [COLOR_KEY, FILL_KEY, LOOK_KEY, LINK_KEY];
    const got = await PH.browserAPI.storage.local.get(keys);
    const before = Object.fromEntries(keys.map((at) => [at, got[at] ?? {}]));
    await PH.browserAPI.storage.local.set(Object.fromEntries(keys.map((at) => [at, {}])));
    return () => PH.browserAPI.storage.local.set(before);
  }
  /* The character's name and colors, from the portrait or the nameplate's menu. */
  async function editCharacter(build) {
    await aliases(); // the colors below read the build's looks
    let color, filled;
    const read = async () => {
      const all = await PH.store.getFolders();
      color = ownColor(build, await colors(), all);
      filled = plateFill(build, all);
    };
    await read();
    const usual = PH.icons.usualLook();
    /* A fill with no color picked is drawn in black. */
    const usualColor = usual.color ?? (usual.rows ? "#000000" : null);
    const own = characterName(build, await imported()) ?? "Imported Build";
    const given = (await aliases())[key(build)];
    const body = PH.subfolders.popout("Edit character");
    PH.subfolders.outline(body, ".ph-plate");
    const { row } = PH.subfolders.nameRow(body, {
      value: given ?? own,
      placeholder: "Character name",
      emptied: true,
      onName: async (typed) => {
        const all = await aliases();
        /* Emptied, or typed back as it was, the name it had returns. */
        if (!typed || typed === own) delete all[key(build)];
        else all[key(build)] = typed;
        await PH.browserAPI.storage.local.set({ [ALIAS_KEY]: all });
        PH.panel.refresh();
        return all[key(build)] ?? own;
      },
    });
    /* Each card colors what it is named for: the nameplate here, the build's
       folders and their buttons below. */
    /* A card's "Copy from" links it to the other, lit while it is. Pressed again
       it lets go, and the card has back what it had. */
    const side = () => colorLinks[key(build)]?.side ?? null;
    const linkButton = (to) => el("button", { type: "button",
      class: `ph-style-whole ph-copy-link${side() === to ? " ph-chosen" : ""}`, "aria-pressed": String(side() === to),
      text: to === "plate" ? "Copy from folders" : "Copy from nameplate", onclick: () => press(to) });
    /* Only the buttons are swapped: painting a card again would shut what is
       open on it. */
    const relight = () => {
      plateCard.firstChild.querySelector(".ph-copy-link")?.replaceWith(linkButton("plate"));
      folders.querySelector(".ph-copy-link")?.replaceWith(linkButton("folders"));
    };
    const showPlate = async () => {
      await read();
      paintPlate();
    };
    const press = async (to) => {
      const now = colorLinks[key(build)];
      if (now?.side === to) {
        const was = now.was ?? {};
        await keepLink(build);
        if (to === "plate") await putPlate(build, was.own, was.fill);
        else {
          await PH.store.setFolderLooks(was.folders ?? {});
          await keepLook(build, was.look);
          await putPlate(build, was.own, plateFills[key(build)]);
        }
      } else {
        await endLink(build); // turned the other way, both stay as they are
        const own = (await colors())[key(build)];
        if (to === "plate") await keepLink(build, { side: to, was: { own, fill: plateFills[key(build)] } });
        else {
          /* Pinned, so that nothing done to the folders moves the nameplate. */
          await read();
          await putPlate(build, color ?? "default", plateFills[key(build)]);
          await keepLink(build, { side: to, was: { own, ...await copyDown(build) } });
        }
      }
      PH.panel.refresh();
      await showPlate();
      await paintFolders();
    };
    /* A hand change on the card that follows ends the link, which keeps what it
       shows. */
    const picking = async (card) => {
      if (side() !== card) return;
      await endLink(build);
      relight();
    };
    /* What the nameplate leads is written again as it changes. */
    const lead = async () => {
      if (side() !== "folders") return;
      await copyDown(build);
      await paintFolders();
    };
    const fill = async (changes) => {
      await picking("plate");
      plateFills = { ...plateFills, [key(build)]: { ...plateFills[key(build)], ...changes } };
      await PH.browserAPI.storage.local.set({ [FILL_KEY]: plateFills });
      await lead();
      PH.panel.refresh();
      await showPlate();
    };
    const plate = el("div");
    const plateCard = PH.subfolders.card("Nameplate", plate);
    const pickPlate = async (value) => {
      await picking("plate");
      const own = await colors();
      own[key(build)] = value ?? "default";
      await PH.browserAPI.storage.local.set({ [COLOR_KEY]: own });
      await lead();
      PH.panel.refresh();
      await showPlate();
    };
    const paintPlate = () => {
      const picker = PH.bookmarks.stylePicker(filled?.rows ?? (color ? null : usual.rows) ?? "default", color ?? usualColor, (rows) => fill({ rows }),
        "plate", filled?.second ?? (color ? null : usual.second) ?? null, (second) => fill({ second }), classOf(build.cls));
      plate.replaceChildren(PH.bookmarks.swatches(color, pickPlate,
        classColors(build.cls), `${classOf(build.cls)} colors`,
        [], PH.bookmarks.classGroups(classOf(build.cls)), PH.bookmarks.colorName(usualColor, "Bronze")), picker);
      /* In the card's title line; the one from the last painting goes. */
      plateCard.firstChild.querySelector(".ph-copy-link")?.remove();
      plateCard.firstChild.append(linkButton("plate"));
    };
    const folders = el("div");
    const paintFolders = async () => {
      const all = await PH.store.getFolders();
      const linked = linkedTo(build, all);
      const [first] = dressed(build, all);
      const worn = folderColor(build, all);
      const put = async (changes) => {
        await picking("folders");
        /* The nameplate keeps what it shows, unless it follows these. */
        const own = await colors();
        if (side() !== "plate" && changes.color !== undefined && own[key(build)] === undefined) {
          own[key(build)] = color ?? "default";
          await PH.browserAPI.storage.local.set({ [COLOR_KEY]: own });
        }
        for (const f of linked) await PH.store.saveFolder({ id: f.id, ...changes });
        if (!linked.length) await keepLook(build, { ...folderLooks[key(build)], ...changes });
        PH.panel.refresh();
        await paintFolders();
        if (side() === "plate") await showPlate();
      };
      const picker = PH.bookmarks.stylePicker(first.rows ?? (worn ? null : usual.rows) ?? null, worn ?? usualColor, (rows) => put({ rows }),
        true, first.second ?? usual.second ?? null, (second) => put({ second }), classOf(build.cls));
      const node = PH.subfolders.card("Folders & buttons",
        PH.bookmarks.swatches(worn, (value) => put({ color: value }),
          classColors(build.cls), `${classOf(build.cls)} colors`,
          [], PH.bookmarks.classGroups(classOf(build.cls)), PH.bookmarks.colorName(usualColor, "Slate")),
        picker);
      node.firstChild.append(linkButton("folders"));
      folders.replaceChildren(node);
    };
    paintPlate();
    paintFolders();
    PH.subfolders.resetButton(body, async () => {
      const own = await colors();
      const tie = colorLinks[key(build)];
      const was = { own: own[key(build)], fill: plateFills[key(build)], color, look: folderLooks[key(build)] };
      await keepLink(build);
      const linked = linkedTo(build, await PH.store.getFolders());
      const looks = await PH.store.setFolderLooks(Object.fromEntries(
        linked.map((f) => [f.id, { color: null, rows: null, second: null }])));
      const put = async (mine, chosen, shownAs) => {
        const all = await colors();
        if (mine === undefined) delete all[key(build)];
        else all[key(build)] = mine;
        if (chosen === undefined) delete plateFills[key(build)];
        else plateFills[key(build)] = chosen;
        await PH.browserAPI.storage.local.set({ [COLOR_KEY]: all, [FILL_KEY]: plateFills });
        await read();
        color = shownAs ?? color;
        PH.panel.refresh();
        paintPlate();
        await paintFolders();
      };
      await keepLook(build);
      await put(undefined, undefined);
      return async () => {
        await keepLook(build, was.look);
        await keepLink(build, tie);
        await PH.store.setFolderLooks(looks);
        await put(was.own, was.fill, was.color);
      };
    });
    const faces = el("div");
    let face = plateFonts[key(build)] ?? linkedTo(build, await PH.store.getFolders()).find((f) => f.font)?.font ?? null;
    const paintFaces = () => faces.replaceChildren(el("div", { class: "ph-row-styles", role: "group", "aria-label": "Font" },
      ...PH.icons.FONTS.map(([label, value]) => {
        const on = value === (face ?? PH.icons.theme().font ?? "system");
        return el("button", {
          type: "button",
          class: `ph-row-style ph-faced ph-font-${value}${on ? " ph-chosen" : ""}`,
          "aria-pressed": String(on),
          text: label,
          onclick: async () => {
            face = value;
            plateFonts = { ...plateFonts, [key(build)]: value };
            await PH.browserAPI.storage.local.set({ [FONT_KEY]: plateFonts });
            for (const f of linkedTo(build, await PH.store.getFolders())) await PH.store.saveFolder({ id: f.id, font: value });
            PH.panel.refresh();
            paintFaces();
          },
        });
      })));
    paintFaces();
    body.append(row, plateCard, folders, PH.subfolders.card("Font", faces));
  }
  function portraitCell(build) {
    const busy = build && PH.find.reading(build) ? " ph-portrait-loading" : "";
    if (!picture(build?.cls)) return null;
    return el("button", { type: "button", class: `ph-build-portrait ph-portrait-btn${busy}`, "aria-label": "Edit character",
      onclick: (event) => { event.stopPropagation(); editCharacter(build); } },
      PH.icons.render(picture(build.cls), { quiet: true }));
  }

  /* The nameplate, in one frame: the portrait, who the character is over the
     build's name, the way back to an imported build's page, and the buttons. */
  /* The fill chosen for a nameplate, which its count bar wears with it. One with
     no look of its own takes the extension's fill along with its color; the
     default fill, once picked, is a look of its own. */
  function fillOf(build, own, folders) {
    if (!build) return null;
    const picked = plateFill(build, folders);
    const usual = PH.icons.usualLook();
    const itsOwn = Boolean(picked?.rows || ownColor(build, own, folders));
    const chosen = itsOwn ? picked : { ...usual, second: picked?.second ?? usual.second };
    if (!chosen?.rows || chosen.rows === "default") return null;
    const color = colorOf(build, own, folders) ?? (itsOwn ? null : "#000000");
    const full = PH.icons.folderTint(color, "plate", chosen.rows, null, chosen.second);
    return { cls: full.cls.replace(/ ph-(colored|plain-built)/g, ""), style: full.style };
  }

  function plate(build, imports, names, tools, name = build?.name, total = null, own = {}, folders = []) {
    const character = characterName(build, imports) ?? "Imported Build";
    const tint = PH.icons.tint(colorOf(build, own, folders));
    const font = (build && plateFonts[key(build)]) ?? linkedTo(build, folders).find((f) => f.font)?.font;
    const face = font ? ` ph-faced ph-font-${font}` : "";
    const wearing = build ? linkedTo(build, folders).map((f) => f.id).join(" ") : "";
    const fill = fillOf(build, own, folders);
    return el("span", { class: `ph-plate${tint.cls}${fill?.cls ?? ""}${face}`, style: fill?.style ?? tint.style, dataset: { folders: wearing } }, el("span", { class: `ph-plate-top${!picture(build?.cls) && build && PH.find.reading(build) ? " ph-portrait-loading" : ""}` },
      portraitCell(build),
      el("span", { class: "ph-plate-text" },
        el("span", { class: "ph-plate-line" },
          el("span", { class: "ph-plate-name", text: (build && names[key(build)]) ?? character }),
          el("span", { class: "ph-plate-class",
            text: [build?.level ? `Level ${build.level}` : "", build?.cls].filter(Boolean).join(", ") })),
        el("span", { class: "ph-plate-line ph-plate-build" },
          el("span", { class: "ph-folder-title", text: name, overflowTitle: build ? label(build) : name }),
          /* The total sits under the level. */
          total ?? "")),
      sourceTool(build, imports)), tools);
  }

  /* The panel's reminder of which build is open. */
  /* The folder of this search, else whichever folders are linked to the build. */
  const linkedFolders = async (build, folder) => (folder ? [folder] : (await PH.store.getFolders())
    .filter((f) => f.version === "2" && !f.archivedAt && isSame(f.solvedBuild, build)));
  /* Those folders belong to the bar, so the list below leaves them out. */
  async function hung() {
    const { build, folder } = PH.location.current().version === "2" ? await target() : {};
    const folders = build ? await linkedFolders(build, folder) : [];
    return { ids: folders.map((f) => f.id) };
  }

  /* What a folded strip reads: what a press opens, and how much is under it. */
  /* What it opens on the left, how many in the middle, sub-folders on the right. */
  const countLine = (action, amount, subs = 0) => el("span", { class: "ph-bar-count" },
    action ? el("span", { class: "ph-bar-action", text: action }) : null,
    el("span", { class: "ph-bar-amount", text: amount }),
    subs ? el("span", { class: "ph-bar-total ph-bar-subs", text: counted(subs, "sub-folder") }) : null);
  const counted = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;

  /* The strip stands in for the folder, so it wears its color. */
  /* A tray handle wears the folder color picked for the build, else the
     extension's folder color, else it looks as any folder title does. */
  function wearStrip(under, tint) {
    under.className += ` ${tint.shade ? "ph-strip-colored" : "ph-strip-plain"}${tint.cls}`;
    if (tint.style) under.style.cssText = tint.style;
    return under;
  }

  /* The count line is the handle of a tray that slides out from the nameplate.
     It lives in the list, after what has slid out, and stays in view there. */
  let tray = null; // { node, tab }
  /* The handle's height as it was pressed: the new one grows or shrinks from it,
     in step with what slides, rather than snapping. */
  let lipFrom = null;
  function easeLip(node) {
    const bar = node.firstElementChild;
    const to = bar?.offsetHeight;
    /* The old handle may be put back first; wait for the one that differs. */
    if (!lipFrom || !to || to === lipFrom) return;
    if (bar.animate) {
      bar.animate([{ height: `${lipFrom}px`, overflow: "hidden" }, { height: `${to}px`, overflow: "hidden" }],
        { duration: 200, easing: "ease-out" });
    }
    lipFrom = null;
  }

  function placeTray(body = document.querySelector("#ph-panel .ph-body")) {
    if (!body) return;
    const node = tray && tray.tab === PH.panel.tab() && !PH.staging.current() ? tray.node : null;
    for (const old of body.querySelectorAll(":scope > .ph-tray-handle")) if (old !== node) old.remove();
    if (!node) return;
    /* One on its way shut still has the tray under it, so the two ride up together. */
    const hung = body.querySelector(":scope > .ph-hung:not([data-closing])")
      ?? body.querySelector(":scope > .ph-hung[data-closing]");
    if (hung) { if (hung.nextElementSibling !== node) hung.after(node); }
    else if (body.firstElementChild !== node) body.prepend(node);
    easeLip(node);
  }
  /* Slides a tray with nothing in it up into the nameplate, or back out. */
  function tuckTray(tucked) {
    trayTucked = tucked;
    tray?.node.classList.toggle("ph-tray-tucked", tucked && tray.node.classList.contains("ph-tray-bare"));
  }

  /* Shows the empty tray for a moment, or puts it away if it is showing. */
  function flashTray() {
    const show = trayTucked;
    clearTimeout(trayTimer);
    tuckTray(!show);
    if (show) trayTimer = setTimeout(() => tuckTray(true), 1600);
  }

  /* Opens or shuts what the tray holds, as its handle does, for a caller that
     moves it itself. */
  let toggleTray = null;
  const flipTray = (open) => (pulled === open ? PH.panel.refresh() : toggleTray?.());

  async function renderBar(strip) {
    if (!barStrip) {
      barStrip = strip;
      watch();
      checkSolved();
    }
    barStrip = strip;
    const { build, folder, from } = PH.location.current().version === "2" ? await target() : {};
    /* The Builds tab carries all of this on the build's own card. Asked
       after the wait above, as the tab may have changed during it. */
    const onBuilds = () => PH.panel.tab() === "builds";
    strip.hidden = onBuilds() || (!build && !folder);
    if (strip.hidden) {
      tray = null;
      placeTray();
      return strip.replaceChildren();
    }

    const linked = await linkedFolders(build, folder);
    const name = build ? label(build) : "No build open";
    const imports = await imported();
    const names = await aliases();
    const all = await PH.store.getFolders();
    /* On Bookmarks the bar is its folder's title, open or shut as the folder was left. */
    const bookmarks = PH.panel.tab() === "bookmarks";
    const holds = bookmarks && linked.length > 0;
    /* On Saved it is the title of the build's own items. */
    const saved = PH.panel.tab() === "saved";
    const own = saved && build ? await PH.saved.hungItems(build) : [];
    /* The total and the menu take those filed in folders too, as on the Builds tab. */
    const every = saved && build ? await PH.saved.hungItems(build, { grouped: true }) : [];
    const items = own.length;
    /* Sub-folders hang from the bar on Saved too, with or without items. */
    const kids = linked.flatMap((f) => PH.subfolders.childrenOf(all, f.id));
    const keeps = items > 0 || (saved && Boolean(build) && kids.length > 0);
    const open_ = holds || keeps ? pulled : !trayTucked;

    /* The handle says what it opens or shuts and how much that is. */
    const action = (what) => `${open_ ? "Close" : "Open"} ${what}`;
    let under = null;
    if (holds) {
      const { trades } = await PH.store.readAll();
      const count = [...linked, ...kids].reduce((sum, f) => sum + (trades[f.id]?.length ?? 0), 0);
      if (count || kids.length) {
        under = countLine(action("Bookmarks"), `${count} ${count === 1 ? "search" : "searches"}`, kids.length);
      }
    }
    if (keeps) {
      under = countLine(action("Saved Items"), counted(items, "item"), kids.length);
    }
    /* With nothing to hold, the handle only says so, and briefly. */
    const bare = !under;
    if (bare) under = countLine(null, "No Items");

    /* The folder's own title is not shown under the bar, so its total is on
       the nameplate. */
    const pill = every.length
      ? PH.bookmarks.totalBadge({ totalCostHistory: PH.saved.totalHistory(build, every), version: "2" }, "")
      : holds && linked.length === 1 ? PH.bookmarks.totalBadge(linked[0], "") : null;
    const priced = every.length || (holds && linked.length === 1);
    const total = priced && el("span", { class: "ph-bar-total" },
      pill ?? el("span", { class: "ph-folder-total", text: "N/A" }));

    const worn = await colors();
    if (under) wearStrip(under, folderDress(build, all));
    const toggle = () => {
      if (!holds && !keeps) return flashTray();
      pulled = !pulled;
      const list = strip.parentElement?.querySelector(".ph-body");
      lipFrom = list?.querySelector(":scope > .ph-tray-handle > .ph-bar-count")?.offsetHeight ?? null;
      const drawn = PH.panel.refresh();
      Promise.resolve(drawn).then(() => setTimeout(() => { lipFrom = null; }, 400));
      if (pulled && list) setTimeout(() => { list.scrollTop = 0; }, 150);
      return drawn;
    };
    toggleTray = toggle;

    /* The same title bar the Builds tab gives the build. */
    const bar = el("div", { class: `${barClass(open_ && !bare)} ph-build-top`, "aria-expanded": String(open_),
      onclick: onPlate(toggle) },
      plate(build, imports, names, el("span", { class: "ph-build-tools" },
        /* The same row on both tabs: the folder's link, the other tab, the
           Builds tab, and the menu for what hangs below. */
        build ? linkTool(build, linked, all) : "",
        !build ? "" : saved
          ? tool("folder", "Show bookmarks", () => PH.panel.selectTab("bookmarks", { tray: true }))
          : tool("disk", "Show saved items", () => PH.panel.selectTab("saved", { tray: true })),
        build ? tool("build", "Open on the Builds tab", () => show()) : "",
        build ? rereadTool(build) : "",
        switchTool(build),
        bookmarks && linked.length === 1
          ? PH.bookmarks.folderMenu(linked[0], { trigger: more(), first: build && editItem(build), source: build && refreshItem(build) })
          : saved && build ? itemsMenu(build, every)
          : build ? PH.ui.menu([editItem(build), { label: "Open build on Solved Exile", onClick: () => open(build) },
            refreshItem(build), { label: "Open on the Builds tab", onClick: () => show() }], { trigger: more() }) : "",
        ""), build?.name ?? name, total, worn, all));

    if (onBuilds()) return;
    tray = under ? { tab: PH.panel.tab(), node: el("div", {
      class: `ph-tray-handle ph-bar-folded${bare ? " ph-tray-bare" : ""}${bare && trayTucked ? " ph-tray-tucked" : ""}${open_ ? " ph-tray-open" : ""}`,
      role: "button", tabindex: "0", "aria-expanded": String(open_),
      /* Open, it shows no words, so it is named for readers. */
      ...(open_ && !bare ? { "aria-label": "Close the build's tray" } : {}),
      onclick: onBar(toggle),
      onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); toggle(); } },
    }, under) } : null;
    placeTray();
    strip.replaceChildren(bar,
      (checks.get(key(build ?? {}))?.error ? null : sourceNotice(build)) ?? "");
  }

  const previousBuild = async () => (await PH.browserAPI.storage.local.get("solvedPreviousPin")).solvedPreviousPin ?? null;

  /* A build taken from poe.ninja is checked against its page when asked; any
     other has its gear read again. */
  const sourceOf = (build) => Object.keys(links)
    .find((url) => url.startsWith("https://poe.ninja/") && isSame(links[url], build));
  const checks = new Map(); // build key -> a check running, or what it found
  /* "Sync Errors" under the button, to draw the eye to it. */
  function noteOn(button, id) {
    const note = PH.ui.bubble("Sync Errors", `sync|${id}`, "ph-bubble-error");
    return note ? el("span", { class: "ph-stale" }, button, note) : button;
  }

  const rereadTool = (build) => {
    /* While an import runs, or its result is unread, the button stands for it. */
    if (PH.importStatus.active()) return PH.importStatus.tool();
    const away = PH.panel.tab() !== "builds";
    /* A failed read is put away the same way. */
    if (PH.find.failed(key(build))) {
      const node = tool("refresh", "Sync Errors", () => PH.find.clear(key(build)));
      node.classList.add("ph-tool-warn");
      return node;
    }
    const hidden = (away && checks.get(key(build))?.error) || mismatch(build)?.message;
    if (hidden) {
      /* While something is wrong the button opens and shuts the warning. */
      const id = warningKey(build);
      const up = !away && boxed(build);
      const node = tool("refresh", "Sync Errors", () => {
        if (up) {
          asked.delete(id);
          dismissed.add(id);
        } else {
          dismissed.delete(id);
          asked.add(id);
        }
        if (away) show(); else PH.panel.refresh();
      });
      node.classList.add("ph-tool-warn");
      node.setAttribute("aria-expanded", String(up));
      return away || up || dismissed.has(id) ? node : noteOn(node, id);
    }
    /* Until Solved Exile holds the build there is nothing to read back. */
    if (!readable(build)) {
      const node = tool("plus", "Add to Solved Exile", () => addToSolved(build));
      if (checks.get(key(build))?.add) node.classList.add("ph-tool-warn");
      return node;
    }
    if (sourceOf(build)) return tool("refresh", "Check poe.ninja for changes", () => checkSource(build));
    return PH.find.freshness(
        tool("refresh", "Read my gear again", () => reread(build)), key(build), () => reread(build));
  };

  async function ask(build, busy, message) {
    checks.set(key(build), { busy });
    PH.panel.refresh();
    return PH.browserAPI.runtime.sendMessage(message)
      .catch(() => ({ error: "Couldn't reach Trade Helper. Reload the page and try again." }));
  }
  async function addToSolved(build) {
    if (checks.get(key(build))?.busy) return;
    checks.set(key(build), { busy: "Adding to Solved Exile…" });
    PH.panel.refresh();
    const result = await PH.solved.builds("add", build);
    /* A failure stays under the nameplate, as a failed gear read does. */
    if (result.error) {
      checks.set(key(build), { error: result.error, add: true });
      /* The reason is on the build's own card, as for a failed open. */
      if (PH.panel.tab() !== "builds") {
        await setCurrentBuild(build);
        show();
      }
    } else {
      checks.delete(key(build));
      PH.ui.toast(result.again ? `It was gone from Solved Exile, so “${build.name}” was added again.` : `Added “${build.name}” to Solved Exile.`);
    }
    PH.panel.refresh();
  }
  async function checkSource(build) {
    if (checks.get(key(build))?.busy) return;
    const page = sourceOf(build);
    const found = await ask(build, "Checking poe.ninja…", { type: "PH_CHECK_SOURCE", page });
    if (found.same) {
      checks.delete(key(build));
      PH.ui.toast("No change on poe.ninja since you imported it.");
    } else checks.set(key(build), { ...found, page });
    PH.panel.refresh();
  }
  async function bring(build, { page, code }) {
    const result = await ask(build, "Bringing in the new version…", { type: "PH_BRING_SOURCE", page, code });
    checks.delete(key(build));
    /* A failed import says so in the import's box, with what to do. */
    PH.panel.refresh();
  }
  function sourceNotice(build) {
    const found = build && checks.get(key(build));
    if (!found) return null;
    if (found.busy) {
      return el("div", { class: "ph-progress" },
        el("div", { class: "ph-progress-stage", text: found.busy }),
        el("div", { class: "ph-progress-bar" }));
    }
    const close = () => { checks.delete(key(build)); PH.panel.refresh(); };
    if (found.add) return PH.solved.problem({ message: found.error, retry: () => addToSolved(build), close });
    const text = found.error
      ?? (found.unknown
        ? "This build was imported before changes were tracked, so there's nothing to compare. Bring in the page's version?"
        : `poe.ninja has a newer version: ${found.changes.join("; ")}.`);
    return el("div", { class: "ph-source-notice" },
      el("div", { text }),
      el("div", { class: "ph-toolbar-row" },
        found.error ? null : PH.ui.button("Bring in new version", { onClick: () => bring(build, found) }),
        found.error ? PH.ui.button("Try again", { onClick: () => { checks.delete(key(build)); checkSource(build); } }) : null,
        found.error ? PH.ui.button("Open page", { onClick: () => window.open(sourceOf(build), "_blank", "noopener") }) : null,
        PH.ui.button(found.error ? "Close" : "Keep mine", { onClick: close })));
  }

  /* Shows the build's sheet, where the read reports its progress. */
  function show() {
    PH.panel.selectTab("builds");
  }
  function reread(build) {
    show();
    PH.find.read(build);
  }

  /* An imported build remembers the page it came from. */
  const imported = async () => (await PH.browserAPI.storage.local.get("solvedImports")).solvedImports ?? {};
  const sourcePage = (build, imports) => build && Object.keys(imports).find((url) => isSame(imports[url], build));
  /* A character page's address ends in the account and then the character. */
  /* The open build's character, remembered for when another is open. */
  function syncedName(build) {
    if (!build) return null;
    const open = solvedNow?.character && isLoaded(build, solvedNow) ? solvedNow.character : null;
    if (open && synced[key(build)] !== open) {
      synced = { ...synced, [key(build)]: open };
      PH.browserAPI.storage.local.set({ [SYNCED_KEY]: synced });
    }
    return synced[key(build)] ?? null;
  }

  function characterName(build, imports) {
    const found = sourcePage(build, imports)?.match(/\/character\/(?:[^/?#]+\/)?([^/?#]+)/)?.[1];
    if (!found) return syncedName(build);
    try { return decodeURIComponent(found); } catch { return found; }
  }
  const hasSource = (build, imports) => Boolean(sourcePage(build, imports)?.startsWith("https://"));
  /* The cell beside the text: an imported build's page, else the build in
     Solved Exile. */
  /* A source site's own icon, for those the extension carries. */
  const SITE_ICONS = { "poe.ninja": "poe-ninja.png", "mobalytics.gg": "mobalytics.ico", "pobb.in": "pobb.svg" };
  /* Solved Exile's own icon takes the arrow's place where the extension has
     been given one. */
  const solvedTool = (build) => {
    const button = tool("open", "Open in Solved Exile", () => open(build));
    const icon = el("img", { class: "ph-site-icon", alt: "" });
    icon.onload = () => button.querySelector("svg")?.replaceWith(icon);
    icon.src = PH.browserAPI.runtime.getURL("src/assets/icons/sites/solved-exile.png");
    return button;
  };
  const sourceTool = (build, imports) => {
    if (!build) return null;
    const page = sourcePage(build, imports);
    if (!hasSource(build, imports)) {
      const go = solvedTool(build);
      go.classList.add("ph-source-link");
      return go;
    }
    const host = new URL(page).hostname.replace(/^www\./, "");
    const link = tool("chain", `Open its source on ${host}`, () => window.open(page, "_blank", "noopener"));
    link.classList.add("ph-source-link");
    if (SITE_ICONS[host]) {
      link.querySelector("svg").replaceWith(el("img", { class: "ph-site-icon", alt: "",
        src: PH.browserAPI.runtime.getURL(`src/assets/icons/sites/${SITE_ICONS[host]}`) }));
    } else {
      /* A tall chain, cut to its own width, for the slim cell it stands in. */
      link.querySelector("svg").setAttribute("viewBox", "3 -1 18 26");
    }
    return link;
  };


  /* The trade page opened by an import. It says the build is on its way, then
     shows the filters with the panel on the new build and its gear being read. */
  /* The build bar's load button, which an import's progress shows on. On a page
     just opened it takes a moment to appear; without a bar there is none. */
  async function loadButton() {
    for (let tries = 0; tries < 20; tries++) {
      const found = [...document.querySelectorAll("#ph-panel .ph-load-tool")].find((b) => b.getClientRects().length);
      if (found) return found;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    return null;
  }
  async function arrive({ state, label, error }) {
    PH.panel.expand();
    /* The portrait and the load button show it, so nothing more is said. */
    if (state === "importing") return undefined;
    /* The import's own box says what failed and what to do. */
    if (state === "failed" || state === "cancelled") return undefined;
    if (state === "finished") {
      const at = await loadButton();
      return document.querySelector("#ph-panel .ph-import-box") ? undefined
        : PH.ui.toast("The other variants are on the Builds tab.", { at });
    }
    PH.panel.refresh();
    const build = await currentBuild();
    if (build) {
      /* Its gear came with the import; it is read here only if that failed. */
      if (await PH.find.gear(build)) show();
      else reread(build);
    }
    /* A page that was already open keeps its search. */
    if (state === "brought") return undefined;
    /* The site brings back the last search, so it is cleared before the filters
       are opened. */
    const control = (label) => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === label);
    const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    for (let tries = 0; tries < 20 && !control("Clear"); tries++) await pause(500);
    await pause(1500);
    control("Clear")?.click();
    await pause(500);
    control("Show Filters")?.click();
  }

  /* Shown where a build was opened from, while unsaved changes hold it up. */
  const saveFirstPrompt = (build) => PH.solved.problem({
    message: saveFirst.message,
    save: () => open(build, true),
    discard: () => open(build, "discard"),
    retry: () => open(build),
    close: () => { saveFirst = null; PH.panel.refresh(); },
  });

  /* -------------------------------------------------------------- the tab */

  /* A retry made on Solved Exile's own page went through. */
  PH.browserAPI?.runtime?.onMessage?.addListener((message) => {
    if (message?.type !== "SOLVED_SETTLED") return;
    saveFirst = null;
    for (const [id, found] of checks) if (found.add) checks.delete(id);
    PH.panel.refresh();
  });

  async function open(build, save = false) {
    saveFirst = null;
    const result = await PH.solved.builds("open", build, save);
    /* What went wrong is shown on the build's own card. */
    if (result.error && PH.panel.tab() !== "builds") {
      const target = result.picked ?? build;
      await setCurrentBuild(target);
      show(target);
    }
    if (result.unsaved) saveFirst = { key: key(result.picked ?? build), message: result.error };
    else if (result.error) failed(result.error, result.picked ?? build);
    else if (result.again) PH.ui.toast("It was gone from Solved Exile, so it was added again.");
    else await renamed(result.picked ?? build, result);
    PH.panel.refresh();
  }

  function group(data) {
    const groups = new Map();
    const of = (build) => {
      if (!groups.has(key(build))) {
        groups.set(key(build), { build, folders: [], trades: [], listings: [] });
      }
      return groups.get(key(build));
    };
    for (const folder of data.folders) {
      if (folder.version !== "2" || folder.archivedAt) continue;
      if (folder.solvedBuild) of(folder.solvedBuild).folders.push(folder);
      for (const trade of data.trades[folder.id] ?? []) {
        if (trade.solvedBuild) of(trade.solvedBuild).trades.push({ trade, folderId: folder.id });
      }
    }
    for (const listing of data.savedListings) {
      if (listing.location?.version === "2" && listing.solvedBuild) of(listing.solvedBuild).listings.push(listing);
    }
    return { groups: [...groups.values()] };
  }

  /* Every build the extension keeps: those with something linked to them, and
     those opened before. */
  async function tracked(data) {
    const { groups } = group(data);
    for (const build of await listed()) {
      if (!groups.some((g) => isSame(g.build, build))) groups.push({ build, folders: [], trades: [], listings: [] });
    }
    return groups;
  }

  const latestPrice = (item) => (item.priceHistory ?? (item.priceAtSave ? [item.priceAtSave] : [])).at(-1);

  function itemRow({ title, url, price, done, unlink }) {
    const label = el("span", { class: "ph-trade-title", text: title, overflowTitle: title });
    return el("div", { class: `ph-build-item${done ? " ph-done" : ""}` },
      done ? el("span", { class: "ph-trade-piece ph-is-done" }, PH.ui.icon("check")) : null,
      url
        ? el("a", { class: "ph-trade-link", href: url }, label)
        : el("span", { class: "ph-trade-link ph-trade-dead" }, label),
      price ? el("span", { class: "ph-trade-price", text: price }) : null,
      unlink ? el("button", {
        type: "button", class: "ph-impact-close", title: "Remove from this build",
        onclick: (e) => PH.ui.askRemove(e, `Remove “${title}” from this build?`, unlink),
      }, "✕") : null);
  }

  const unlinkFolder = (folder, e) => PH.ui.askRemove(e, `Unlink “${folder.title}” from this build?`,
    () => assign({ kind: "folder", id: folder.id }, null), "Unlink");

  const tool = (icon, title, onClick) =>
    PH.ui.iconButton(PH.ui.icon(icon), { title, class: "ph-bar-tool", onClick });

  /* Heads every menu on a nameplate, as a folder's menu is headed. */
  const editItem = (build) => ({ label: "Edit name and color", onClick: () => editCharacter(build) });

  /* Changing the open build. On the Builds tab the other builds rise from the
     foot, as scrolling on brings them; elsewhere they are chosen beside the
     panel. */
  const switchTool = (current) => tool("swap", "Switch build", async () => {
    if (PH.panel.tab() === "builds") {
      menuOpen = false;
      raised = raised ? null : key(current);
      rising = Boolean(raised);
      const list = document.querySelector("#ph-panel .ph-body");
      if (list) list.scrollTop = 0;
      return PH.panel.refresh();
    }
    const body = PH.subfolders.popout("Switch build");
    const take = (next) => {
      PH.subfolders.close();
      openBuild(next);
    };
    const groups = (await tracked(await PH.store.readAll())).filter((g) => !current || !isSame(g.build, current));
    await addClasses(groups);
    const holder = el("div");
    holder.append(el("div", { class: "ph-others-list" }, ...groups.map(({ build }) => otherRow(build, () => take(build)))),
      button("Open another from Solved Exile", { onClick: () => { PH.subfolders.close(); pickFromSolved(); } }));
    body.append(PH.subfolders.card("Builds", holder));
  });

  /* One build in a list of the others: the same row as wherever a build is
     chosen. */
  function otherRow(build, onOpen) {
    const row = buildRow(build, false, () => onOpen());
    PH.ui.tip(row, `Open ${label(build)}`);
    return row;
  }

  const more = () => PH.ui.iconButton(PH.ui.icon("more"), { title: "More", class: "ph-bar-tool" });

  /* The menu for the build's saved items, in the order a folder's has. */
  function itemsMenu(build, items) {
    const disabled = !items.length;
    return PH.ui.menu([
      editItem(build),
      { label: "Open build on Solved Exile", onClick: () => open(build) },
      refreshItem(build),
      "-",
      { label: "Reset Total Cost trend", disabled, onClick: (e) => PH.ui.askRemove(e,
        `Reset the trend for “${build.name}”’s Total Cost? The current total stays; its trend arrow and past totals go.`,
        () => PH.saved.resetTotal(build), "Reset") },
      { label: "Clear price history for these items", disabled, onClick: (e) => PH.ui.askRemove(e,
        "Clear the price history for these items, and the build's Total Cost history? The items stay.",
        () => PH.saved.clearPrices(build, items), "Clear") },
      "-",
      { label: "Remove all from this build", disabled, danger: true, onClick: (e) => PH.ui.askRemove(e,
        `Take ${items.length} saved ${items.length === 1 ? "item" : "items"} off “${build.name}”? They stay in Saved.`,
        async () => {
          for (const item of items) await PH.store.updateSavedListingSnapshot(item.id, { solvedBuild: null, folderId: null });
          PH.panel.refresh();
        }, "Remove") },
    ], { trigger: more() });
  }

  /* Lit while the build has a folder, which pressing it unlinks. */
  function linkTool(build, linked, all) {
    const node = tool("link", "Link a folder to this build", () => pickFolder(build, linked, all));
    if (linked.length) node.classList.add("ph-tool-linked");
    return node;
  }

  /* The folders to choose from, in a box beside the panel: those already
     linked to this build, those free to be, then those of other builds, which
     are asked about before they move. */
  function pickFolder(build, linked, all) {
    const mine = linked.map((f) => f.id);
    const free = all.filter((f) => f.version === "2" && !f.archivedAt && !f.solvedBuild && !f.parentId && !mine.includes(f.id));
    const others = all.filter((f) => f.version === "2" && !f.archivedAt && f.solvedBuild && !f.parentId && !mine.includes(f.id));
    const done = () => { PH.subfolders.close(); redraw(); };
    const take = async (folder) => { await linkFolder(folder.id, build); done(); };
    const row = (folder, note, run) => el("button", { type: "button", class: "ph-other-open ph-pick-folder",
      onclick: run },
      el("span", { class: "ph-pick-icon" }, folder.icon ? PH.icons.render(folder.icon, { quiet: true }) : null),
      el("span", { class: "ph-other-name", text: folder.title }),
      note ? el("span", { class: "ph-other-level", text: note }) : null);
    PH.subfolders.popout("Link a folder").append(
      PH.subfolders.card("Folders", el("div", { class: "ph-others-list" },
        ...linked.map((folder) => row(folder, "Unlink", (e) => unlinkFolder(folder, e))),
        ...free.map((folder) => row(folder, "", () => take(folder)))),
      button("Create a folder for this build", { onClick: async () => {
        await createFolder(build);
        done();
      } })),
      others.length ? PH.subfolders.card("Linked to other builds", el("div", { class: "ph-others-list" },
        ...others.map((folder) => {
          const node = row(folder, folder.solvedBuild.name, async () => {
            if (await mayMove(folder, build)) take(folder);
          });
          PH.ui.tip(node, `${folder.title}, linked to ${folder.solvedBuild.name}`);
          return node;
        }))) : "");
  }

  /* Linked once made, so it takes the character's color and portrait as a
     folder linked later does. */
  async function createFolder(build) {
    const folder = await PH.store.saveFolder({ title: build.name, version: "2" });
    await linkFolder(folder.id, build);
  }

  const ORDER_KEY = "ph.buildSections"; // which section comes first
  const FOLDED_KEY = "ph.savedFolded"; // builds whose saved items are folded
  const kept = (name) => {
    try { return JSON.parse(localStorage.getItem(name)) ?? []; } catch { return []; }
  };

  let tucked = null; // build whose gear is tucked away above its saved items
  let justOpened = null; // build whose saved items were just unfolded
  let raised = null; // build whose list of other builds has been scrolled up
  let rising = false; // that list was just raised, so it is shown rising

  /* Scrolling on past the end of the list, by about two notches of a wheel,
     goes a step further: first the gear tucks into a bar so the saved items
     have the view, then both fold and the other builds rise under them.
     Scrolling back past the top undoes a step at a time. */
  const OVERSCROLL = 200;
  let watched = null;
  function watchOverscroll() {
    const body = document.querySelector("#ph-panel .ph-body");
    if (!body || body === watched) return;
    watched = body;
    let past = 0;
    let last = 0;
    const overscroll = (e) => {
      const down = e.deltaY > 0;
      const atEnd = down
        ? body.scrollTop + body.clientHeight >= body.scrollHeight - 2
        : body.scrollTop <= 1;
      /* A list that scrolls itself takes the wheel until it reaches its end. */
      const list = e.target.closest?.(".ph-capped");
      const taken = Boolean(list)
        && (down ? list.scrollTop + list.clientHeight < list.scrollHeight - 1 : list.scrollTop > 0);
      /* Nothing moves behind the list of other builds while it is up. */
      if (menuOpen || PH.panel.tab() !== "builds" || !e.deltaY || taken || !atEnd || !PH.scrollDock.fresh()) { past = 0; return; }
      /* A pause or a change of direction starts the count again. */
      if (e.timeStamp - last > 600 || (past > 0) !== down) past = 0;
      last = e.timeStamp;
      past += e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
      if (Math.abs(past) < OVERSCROLL) return;
      past = 0;
      const open = body.querySelector(":scope > .ph-build-active");
      const saved = open?.querySelector('.ph-build-section[data-id="saved"]');
      const marks = open?.querySelector(".ph-build-sections > .ph-build-marks");
      const gear = open?.querySelector('.ph-build-sections > [data-id="gear"]');
      const build = open?.querySelector(".ph-build-sections")?.dataset.build;
      if (!build) return;
      /* The same pause as after a step on the other tabs. */
      const rest = () => PH.scrollDock.hold(500);
      /* The build's folders and saved items take their steps only when below
         the gear. */
      /* An open item's card can stand between the two. */
      let above = (marks ?? saved)?.previousElementSibling;
      while (above && !above.dataset.id) above = above.previousElementSibling;
      const below = Boolean(gear) && above === gear;
      const unfolded = saved?.querySelector(":scope > .ph-folder-head.ph-open");
      if (!down) {
        rest();
        if (raised) {
          raised = null;
          PH.panel.refresh();
          return;
        }
        /* The equipment comes back, and what the steps down opened shuts with
           it, in one motion. */
        tucked = null;
        const back = tuckGear(gear, false);
        undoSteps(build, saved, back);
        return;
      }
      if (raised) return;
      /* Down: the equipment tucks, then whatever is still shut under it opens,
         then the other builds rise. */
      const shut = unfolded ? shutIn(saved) : null;
      const shutMarks = [...(marks?.querySelectorAll(":scope > .ph-folder") ?? [])]
        .filter((folder) => !folder.querySelector(":scope > .ph-folder-body"))
        .map((folder) => folder.dataset.id);
      if (below && tucked !== build) {
        rest();
        body.scrollTop = 0;
        if (unfolded || !saved) {
          tucked = build;
          unfoldedByStep = null;
          tuckGear(gear, true);
        } else openSaved(body, build);
      } else if ((saved && !unfolded) || shutMarks.length) {
        rest();
        unfoldSaved(build, shutMarks, Boolean(saved && !unfolded));
      } else if (shut && (shut.subs.length || shut.items.length)) {
        rest();
        expandSaved(build, shut);
      } else if (body.querySelector(":scope > .ph-others")) {
        rest();
        raised = build;
        rising = true;
        body.scrollTop = 0;
        PH.panel.refresh();
      }
    };
    for (const node of [body, ...document.querySelectorAll("#ph-panel .ph-dock")]) {
      node.addEventListener("wheel", overscroll, { passive: true });
    }
    /* What the user opens or shuts afterwards is theirs from then on. */
    body.addEventListener("click", (e) => {
      if (!stepped) return;
      const fold = e.target.closest(".ph-saved-group-fold");
      if (fold) {
        stepped.items = stepped.items.filter((id) => !fold.ids.includes(id));
        return;
      }
      if (e.target.closest("button:not(.ph-folder-toggle), .ph-menu, .ph-find-keep, .ph-find-price, .ph-folder-total")) return;
      const sub = e.target.closest(".ph-sub > .ph-folder-head")?.parentElement.dataset.sub;
      const item = e.target.closest(".ph-saved-fold")?.closest(".ph-saved-row").dataset.listingId;
      const mark = e.target.closest(".ph-build-marks > .ph-folder:not([data-away]) > .ph-folder-head")?.parentElement.dataset.id;
      if (mark) stepped.marks = stepped.marks.filter((id) => id !== mark);
      if (sub) stepped.subs = stepped.subs.filter((id) => id !== sub);
      if (item) stepped.items = stepped.items.filter((id) => id !== item);
    }, true);
  }

  /* The steps under the equipment: what they opened, to be shut again on the
     way back. */
  let stepped = null; // { build, unfolded, marks, subs, items }
  let unfoldedByStep = null; // the build whose saved items the tuck unfolded
  const sectionsOf = (build) => `#ph-panel .ph-build-sections[data-build="${CSS.escape(build)}"]`;
  const savedPart = (build) => document.querySelector(`${sectionsOf(build)} > [data-id="saved"]`);
  const marksOf = (build, ids) => [...document.querySelectorAll(`${sectionsOf(build)} > .ph-build-marks > .ph-folder`)]
    .filter((folder) => ids.includes(folder.dataset.id));
  const shutIn = (saved) => ({
    subs: [...saved.querySelectorAll(".ph-sub > .ph-folder-head:not(.ph-open)")].map((head) => head.parentElement.dataset.sub),
    items: [...saved.querySelectorAll(".ph-saved-row.ph-saved-shut")].map((row) => row.dataset.listingId),
  });
  const relabel = (saved) => {
    for (const button of saved.querySelectorAll(".ph-saved-group-fold")) PH.saved.labelFold(button, button.ids);
  };
  function setRow(row, open) {
    const from = row.getBoundingClientRect().height;
    row.phSetOpen(open);
    PH.unfold.grow(row, from);
  }
  async function unfoldSaved(build, marks, saving) {
    if (saving) keepFolded(build, false);
    for (const id of marks) {
      PH.bookmarks.setBuildExpanded(id, true);
      PH.scrollDock.keep(id);
    }
    const before = stepped?.build === build ? stepped : null;
    stepped = { build, unfolded: saving || Boolean(before?.unfolded), marks: [...new Set([...(before?.marks ?? []), ...marks])],
      subs: before?.subs ?? [], items: before?.items ?? [] };
    await PH.panel.refresh();
    if (saving) PH.unfold.grow(savedPart(build)?.querySelector(":scope > .ph-build-section-body"));
    for (const folder of marksOf(build, marks)) PH.unfold.grow(folder.querySelector(":scope > .ph-folder-body"));
  }
  async function expandSaved(build, shut) {
    const before = stepped?.build === build ? stepped : null;
    stepped = { build, unfolded: Boolean(before?.unfolded), marks: before?.marks ?? [],
      subs: [...new Set([...(before?.subs ?? []), ...shut.subs])], items: before?.items ?? [] };
    for (const id of shut.subs) PH.bookmarks.setExpanded(`saved:${id}`, true);
    if (shut.subs.length) await PH.panel.refresh();
    const saved = savedPart(build);
    if (!saved) return;
    /* The items inside a folder just opened are counted with the rest. */
    const rows = [...saved.querySelectorAll(".ph-saved-row.ph-saved-shut")];
    stepped.items = [...new Set([...stepped.items, ...rows.map((row) => row.dataset.listingId)])];
    for (const row of rows) setRow(row, true);
    for (const id of shut.subs) {
      PH.unfold.grow(saved.querySelector(`.ph-sub[data-sub="${CSS.escape(id)}"] > .ph-folder-body`));
    }
    relabel(saved);
  }
  /* Shuts all that the steps opened and is still open, along with `back`, the
     equipment on its way in. */
  function undoSteps(build, saved, back) {
    const opened = stepped?.build === build ? stepped : { marks: [], subs: [], items: [] };
    const whole = Boolean(saved?.querySelector(":scope > .ph-folder-head.ph-open"))
      && (unfoldedByStep === build || Boolean(opened.unfolded));
    stepped = null;
    unfoldedByStep = null;
    const marks = marksOf(build, opened.marks).filter((folder) => folder.querySelector(":scope > .ph-folder-body"));
    const rows = [...(saved?.querySelectorAll(".ph-saved-row:not(.ph-saved-shut)") ?? [])]
      .filter((row) => opened.items.includes(row.dataset.listingId));
    const subs = [...(saved?.querySelectorAll(".ph-sub") ?? [])]
      .filter((sub) => opened.subs.includes(sub.dataset.sub) && sub.querySelector(":scope > .ph-folder-head.ph-open"));
    if (!whole && !marks.length && !rows.length && !subs.length) return;
    /* Inside a section folding whole, the parts only need shutting for later. */
    if (!whole) for (const row of rows) setRow(row, false);
    Promise.all([
      back,
      whole ? PH.unfold.shut(saved.querySelector(":scope > .ph-build-section-body")) : null,
      ...(whole ? [] : subs).map((sub) => PH.unfold.shut(sub.querySelector(":scope > .ph-folder-body"))),
      ...marks.map((folder) => PH.unfold.shut(folder.querySelector(":scope > .ph-folder-body"))),
    ]).then(() => {
      if (whole) {
        for (const row of rows) row.phSetOpen(false);
        keepFolded(build, true);
      }
      for (const sub of subs) PH.bookmarks.setExpanded(`saved:${sub.dataset.sub}`, false);
      for (const folder of marks) PH.bookmarks.setBuildExpanded(folder.dataset.id, false);
      if (whole || subs.length || marks.length) PH.panel.refresh();
      else relabel(saved);
    });
  }
  /* The equipment brought back by hand: what is open under it stays, and is
     the user's. */
  const keepSteps = () => { stepped = null; unfoldedByStep = null; };

  /* A build's gear, and its saved items under a folder title that folds them
     and is dragged by that title to go above or below the gear. */
  /* The look of a build's folder, which its equipment and saved items wear
     whatever color the nameplate is. */
  function folderDress(build, all) {
    const linked = dressed(build, all);
    const main = linked.find((f) => f.color) ?? linked[0];
    return { ...PH.icons.folderTint(main?.color, true, main?.rows, main?.font, main?.second),
      shade: main?.color ?? PH.icons.usualLook().color ?? null };
  }

  function sections(build, gear, marks, { items, own }, all) {
    const tint = folderDress(build, all);
    const fold = (action, amount, onclick) => {
      const strip = wearStrip(countLine(action, amount), tint);
      strip.classList.add("ph-fold-strip");
      strip.setAttribute("role", "button");
      strip.setAttribute("tabindex", "0");
      strip.addEventListener("click", onclick);
      strip.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); strip.click(); } });
      return strip;
    };
    const folded = kept(FOLDED_KEY);
    const up = raised === key(build);
    const savedShown = !up && !folded.includes(key(build));
    const toggleSavedRows = () => {
      /* Folded to make way for the other builds, it only takes the view back. */
      if (up) {
        raised = null;
        return PH.panel.refresh();
      }
      /* Folded or unfolded by hand, no step folds it later. */
      if (stepped) stepped.unfolded = false;
      unfoldedByStep = null;
      if (!savedShown) justOpened = key(build);
      localStorage.setItem(FOLDED_KEY, JSON.stringify(savedShown
        ? [...folded, key(build)]
        : folded.filter((k) => k !== key(build))));
      return PH.panel.refresh();
    };
    /* A folder like any other: its title stays, shut or open. */
    const total = own.length
      ? PH.bookmarks.totalBadge({ totalCostHistory: PH.saved.totalHistory(build, own), version: "2" })
        ?? el("span", { class: "ph-folder-total", text: "Total Cost: N/A" })
      : null;
    const saved = items ? el("div", { class: `ph-build-section ph-folder ph-folder-built${tint.cls}`, style: tint.style,
        dataset: { id: "saved", build: key(build) } },
      el("div", {
        class: `ph-folder-head ${savedShown ? "ph-open" : ""}`.trim(),
        onclick: (e) => { if (!e.target.closest("button:not(.ph-folder-toggle), .ph-menu-wrap, .ph-menu, .ph-folder-total")) toggleSavedRows(); },
      },
        el("button", { type: "button", class: "ph-folder-toggle", "aria-expanded": String(savedShown) },
          el("span", { class: "ph-section-arrow", text: savedShown ? "▾" : "▸" }),
          el("span", { class: "ph-folder-title", text: `Saved items (${own.length})` })),
        total,
        own.length ? PH.saved.foldButton(own.map((l) => l.id), () => { if (!savedShown) toggleSavedRows(); }) : null,
        itemsMenu(build, own)),
      savedShown ? el("div", { class: "ph-build-section-body" }, items) : null) : null;
    /* A press on the pile opens it, as it opens a folder; scrolling never shuts it. */
    if (saved) saved.phOpen = toggleSavedRows;
    /* The gear has no title of its own; the build's title folds it. */
    if (saved && justOpened === key(build)) {
      justOpened = null;
      /* Once the redrawn list is on the page. */
      setTimeout(() => saved.scrollIntoView({ block: "start", behavior: "smooth" }), 60);
    }
    const restore = (e) => {
      tucked = null;
      keepSteps();
      if (raised) {
        raised = null;
        return PH.panel.refresh();
      }
      tuckGear(e.currentTarget.parentElement, false);
    };
    function gearStrip() {
      const strip = fold("Open Equipment", "", (e) => restore({ currentTarget: e.currentTarget }));
      /* The gear is filled in after it is placed, so it is counted as it arrives. */
      const count = () => {
        const worn = gear.querySelectorAll(".ph-slot:not(.ph-slot-empty)").length;
        strip.querySelector(".ph-bar-amount").textContent = worn ? counted(worn, "item") : "";
      };
      count();
      new MutationObserver(count).observe(gear, { childList: true, subtree: true });
      strip.classList.add("ph-gear-bar");
      return strip;
    }
    const worn = gear ? el("div", {
      class: up || tucked === key(build) ? "ph-gear-tucked" : "",
      dataset: { id: "gear" },
    },
      gearStrip(),
      gear) : null;
    /* The build's folders go where its saved items go, just above them. */
    const lower = [marks, saved];
    /* With nothing saved there is no title to drag the order back by. */
    const made = (saved && kept(ORDER_KEY)[0] === "saved" ? [...lower, worn] : [worn, ...lower]).filter(Boolean);
    const box = el("div", { class: "ph-build-sections", dataset: { build: key(build) } }, ...made);
    PH.ui.makeSortable(box, {
      handleSelector: ".ph-build-section > .ph-folder-head, .ph-fold-strip",
      /* Redrawn, so the folders follow the saved items to their new place. */
      onReorder: (ids) => {
        localStorage.setItem(ORDER_KEY, JSON.stringify(ids));
        if (marks) PH.panel.refresh();
      },
    });
    return box;
  }


  /* The title bar folds the equipment away and brings it back, as it folds
     what hangs under it on the other tabs. */
  /* The equipment slides away under its bar and back, as a tray does. */
  function keepFolded(build, fold) {
    const others = kept(FOLDED_KEY).filter((k) => k !== build);
    localStorage.setItem(FOLDED_KEY, JSON.stringify(fold ? [...others, build] : others));
  }

  /* Unfolds the saved items as the gear goes, on a list drawn with them open. */
  async function openSaved(body, build) {
    unfoldedByStep = kept(FOLDED_KEY).includes(build) ? build : null;
    keepFolded(build, false);
    await PH.panel.refresh();
    const sections = body.querySelector(`:scope > .ph-build-active .ph-build-sections[data-build="${CSS.escape(build)}"]`);
    const saved = sections?.querySelector(':scope > [data-id="saved"]');
    if (!saved) return;
    tucked = build;
    PH.unfold.grow(saved.querySelector(":scope > .ph-build-section-body"));
    await tuckGear(sections.querySelector(':scope > [data-id="gear"]'), true);
  }

  async function tuckGear(section, away) {
    const bar = section?.firstElementChild;
    const worn = section?.lastElementChild;
    if (!worn || section.classList.contains("ph-gear-tucked") === away) return;
    worn.classList.add("ph-slides");
    /* The bar and the equipment move together, so both show until they land. */
    bar.style.display = "flex";
    if (away) {
      PH.unfold.grow(bar);
      await PH.unfold.shut(worn);
      section.classList.add("ph-gear-tucked");
      PH.unfold.release(worn);
    } else {
      section.classList.remove("ph-gear-tucked");
      PH.unfold.grow(worn);
      await PH.unfold.shut(bar);
      PH.unfold.release(bar);
    }
    bar.style.display = "";
    PH.find.reseat();
  }

  const foldGear = (build) => (event) => {
    /* Nothing to fold while a new build is loading over the name. */
    if (event.target.closest(".ph-importing")) return;
    if (!event.target.closest(".ph-plate-top") || event.target.closest("button, .ph-menu, .ph-folder-total")) return;
    const away = raised || tucked === key(build);
    const listed = raised;
    raised = null;
    tucked = away ? null : key(build);
    if (away) keepSteps();
    /* With the other builds up, the whole view changes back. */
    if (listed) return PH.panel.refresh();
    /* The title bar is held above the list, apart from the card it came from. */
    tuckGear(document.querySelector('#ph-panel .ph-build-sections > [data-id="gear"]'), !away);
  };

  function buildCard({ build, folders, trades, listings }, context) {
    const url = (location, league) => (location
      ? PH.location.buildUrl(location, league ?? PH.location.resolveLeague(location, context))
      : null);
    const linked = linkedTo(build, context.allFolders);
    const total = linked.length === 1 ? el("span", { class: "ph-bar-total" },
      PH.bookmarks.totalBadge(linked[0], "") ?? el("span", { class: "ph-folder-total", text: "N/A" })) : null;
    const card = el("div", { class: "ph-folder ph-build-active" },
      el("div", { class: `${barClass(true)} ph-open ph-bar-fixed`, onclick: foldGear(build) },
        plate(build, context.imports, context.names, el("span", { class: "ph-build-tools" },
          linkTool(build, linkedTo(build, context.allFolders), context.allFolders),
          PH.ui.iconButton(PH.ui.icon("trash"), { title: "Remove this build", class: "ph-bar-tool ph-build-remove",
            onClick: (e) => askForget(e, { build, folders, trades, listings }) }),
          /* Without a source page, the cell beside the name already does this. */
          hasSource(build, context.imports) ? solvedTool(build) : "",
          rereadTool(build),
          switchTool(build),
          PH.ui.menu([
            editItem(build),
            { label: "Open build on Solved Exile", onClick: () => open(build) },
            refreshItem(build),
            "-",
            { label: "Remove this build", danger: true, onClick: (e) => askForget(e, { build, folders, trades, listings }) },
          ], { trigger: more() })), build.name, total, context.colors, context.allFolders)));

    /* Whatever there is to say about the build opens out of its title bar,
       one thing at a time, the latest action first. */
    const drawer = PH.find.notice(build, key(build), (e) => askForget(e, { build, folders, trades, listings },
      `Remove “${build.name}” from Trade Helper?`), () => addToSolved(build))
      ?? (saveFirst?.key === key(build) ? saveFirstPrompt(build) : null)
      ?? sourceNotice(build)
      ?? solvedWarning(build);
    if (drawer) card.querySelector(":scope > .ph-build-head").append(drawer);

    /* The items are the folder Saved shows, with its sub-folders. */
    const { own = [], items = null } = context.saved ?? {};
    /* Dragging inside it moves items, not the section around it. */
    items?.addEventListener("dragstart", (e) => e.stopPropagation());
    /* A search linked by itself stands with the build's folders, unless one of
       those already lists it. */
    const listed = new Set(linkedTo(build, context.allFolders)
      .flatMap((f) => [f.id, ...PH.subfolders.childrenOf(context.allFolders, f.id).map((sub) => sub.id)]));
    const loose = trades.filter(({ folderId }) => !listed.has(folderId)).map(({ trade, folderId }) => itemRow({
      title: trade.title,
      url: url(trade.location),
      price: latestPrice(trade) ? formatPrice(latestPrice(trade)) : null,
      done: Boolean(trade.completedAt),
      unlink: () => assign({ kind: "trade", id: `${folderId}/${trade.id}` }, null),
    }));
    let marks = context.marks ?? null;
    if (loose.length) {
      marks ??= el("div", { class: "ph-folders ph-build-marks" });
      marks.append(...loose);
    }
    card.append(sections(build, PH.find.section(build, key(build), { ...context, dress: folderDress(build, context.allFolders) }),
      marks, { items, own }, context.allFolders));
    return card;
  }

  /* A link made before classes were recorded gets one from the build list,
     read from Solved Exile once if the kept list has none either. */
  async function addClasses(groups) {
    const known = new Map((await storedList()).map((b) => [key(b), b.cls]));
    for (const { build } of groups) build.cls = build.cls || known.get(key(build));
    if (!listRead && groups.some((g) => !g.build.cls)) {
      listRead = true;
      PH.solved.builds("list", undefined, undefined, undefined, { quiet: true }).then(async (result) => {
        if (result.error) return;
        await keepList(result.builds);
        PH.panel.refresh();
      });
    }
    for (const { build, folders } of groups) {
      for (const folder of folders) {
        if (!folder.icon && picture(build.cls)) await PH.store.saveFolder({ id: folder.id, icon: picture(build.cls) });
      }
    }
  }

  async function render(container) {
    const pageLocation = PH.location.current();
    if (pageLocation.version !== "2") {
      container.append(empty("Builds link to Solved Exile for PoE 2."));
      return;
    }

    const data = await PH.store.readAll();
    const context = { pageLocation, lastSeenLeagues: data.leagues, target: await target(), imports: await imported(),
      names: await aliases(),
      colors: await colors(),
      allFolders: await PH.store.getFolders() };
    const groups = await tracked(data);
    /* The open build has a card even before anything is linked to it. */
    let open = null;
    if (context.target.build) {
      const at = groups.findIndex((g) => isSame(g.build, context.target.build));
      open = at < 0 ? { build: context.target.build, folders: [], trades: [], listings: [] } : groups.splice(at, 1)[0];
    }
    /* Risen under another build, the list is down again for this one. */
    if (raised !== (open && key(open.build))) raised = null;
    readKey = open && await PH.find.gear(open.build) ? key(open.build) : null;
    await addClasses(open ? [open, ...groups] : groups);

    watchOverscroll();
    const elsewhere = linkedElsewhere(open?.build ?? null, context.allFolders);
    const away = open && raised === key(open.build) ? () => { raised = null; } : null;
    const others = elsewhere.length ? el("div", { class: "ph-other-folders" },
      el("div", { class: "ph-build-hint", text: "Folders of other builds" }),
      await PH.bookmarks.buildFolders(elsewhere,
        { pageLocation, lastSeenLeagues: data.leagues, folders: context.allFolders, away, others: true })) : null;
    if (open) {
      /* Read ahead, as the card is built in one go. */
      const kept = await PH.saved.hungItems(open.build, { grouped: true });
      context.saved = { own: kept, items: kept.length ? await PH.saved.buildItems(open.build) : null };
      const linked = linkedTo(open.build, context.allFolders);
      /* Before the folders are drawn, as it may link bookmarks to their items. */
      context.bookmarked = await PH.find.bookmarkedFor(open.build, data);
      context.marks = linked.length ? await PH.bookmarks.buildFolders(linked,
        { pageLocation, lastSeenLeagues: data.leagues, folders: context.allFolders,
          away }) : null;
      const card = buildCard(open, context);
      container.append(card, others ?? "");
      /* Its title stays above the scrolling list, and the rest goes without a border. */
      const head = card.querySelector(":scope > .ph-build-head");
      card.classList.add("ph-build-flat");
      /* The equipment is a folder too: the build folder's look, not the nameplate's. */
      const dress = folderDress(open.build, context.allFolders);
      card.className += dress.cls;
      if (dress.style) card.style.cssText += `; ${dress.style}`;
      if (dress.shade) { card.classList.add("ph-build-colored"); card.style.setProperty("--build", dress.shade); }
      head.classList.add("ph-main-toolbar", "ph-build-top");
      container.prepend(head);
    } else container.append(empty(groups.length ? "No build open. Choose one below." : "No build open. Open one from Solved Exile below."), others ?? "");
    container.append(otherBuilds(groups, context, !open, open ? key(open.build) : null));
  }

  /* The builds that aren't open, in a menu at the foot of the panel. */
  let menuOpen = false;
  let closeMenu = null; // the previous render's outside-click listeners
  function openBuild(build) {
    menuOpen = false;
    raised = null;
    chosenAt = PH.location.current().slug;
    setCurrentBuild(build);
  }
  /* Solved Exile's builds that aren't in the panel yet, in the box beside it. */
  async function pickFromSolved() {
    const body = PH.subfolders.popout("Open from Solved Exile");
    /* Pressed again to close: nothing to fill, and nothing to read. */
    if (!body.isConnected) return;
    const known = [...(await tracked(await PH.store.readAll())).map((g) => g.build),
      await currentBuild(), (await target()).build].filter(Boolean);
    body.append(PH.subfolders.card("Builds", chooser((build) => {
      PH.subfolders.close();
      openBuild(build);
    }, null, null, known)));
  }

  function otherBuilds(groups, context, forced, openKey) {
    const root = el("div", { class: "ph-backup ph-others" });
    const paint = () => {
      root.classList.toggle("ph-backup-open", menuOpen || forced);
      toggle.setAttribute("aria-expanded", String(menuOpen || forced));
    };
    /* Scrolled up, the list stands under the folded sections as one more. */
    const up = !forced && raised !== null && raised === openKey;
    const toggle = el("button", {
      type: "button",
      class: "ph-backup-toggle",
      onclick: () => {
        if (up) {
          raised = null;
          return PH.panel.refresh();
        }
        menuOpen = !menuOpen;
        paint();
      },
    },
      up ? el("span", { class: "ph-section-arrow", text: "▾" }) : null,
      el("span", { text: groups.length ? `Other builds (${groups.length})` : "Builds" }),
      up ? null : el("span", { class: "ph-backup-chevron", text: "▴" }));
    if (up) root.classList.add("ph-others-up");
    if (up && rising) root.classList.add("ph-others-rising");
    rising = false;
    const rows = groups.map(({ build, folders, trades, listings }) => el("div", { class: "ph-other" },
      otherRow(build, () => openBuild(build)),
      PH.ui.iconButton(PH.ui.icon("trash"), { title: "Remove this build", class: "ph-bar-tool ph-build-remove",
        onClick: (e) => askForget(e, { build, folders, trades, listings }) })));
    root.append(
      el("div", { class: "ph-backup-menu" },
        el("div", { class: "ph-others-list" }, ...rows),
        button("Open another from Solved Exile", { onClick: () => pickFromSolved() })),
      toggle);
    paint();

    /* A click anywhere else, or Escape, puts the menu away. */
    closeMenu?.abort();
    closeMenu = new AbortController();
    const { signal } = closeMenu;
    const away = () => { if (menuOpen) { menuOpen = false; paint(); } };
    document.addEventListener("click", (e) => {
      if (!e.composedPath().includes(root) && !e.target.closest?.(".ph-ask, .ph-menu")) away();
    }, { capture: true, signal });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") away(); }, { signal });
    return root;
  }

  /* Opens the folder holding a worn item's saved searches, and brings it into
     view: under the build, or on Bookmarks for one that isn't linked to it. */
  async function showSearches(found) {
    const folders = await PH.store.getFolders();
    const held = found.map((one) => one.folderId);
    const id = held.reduce((most, one) => (held.filter((o) => o === one).length > held.filter((o) => o === most).length ? one : most));
    const top = folders.find((f) => f.id === id)?.parentId ?? id;
    for (const one of new Set([top, id])) {
      PH.bookmarks.setBuildExpanded(one, true);
      PH.scrollDock.keep(one);
    }
    await PH.panel.refresh();
    if (!document.querySelector(`#ph-panel .ph-build-marks .ph-folder[data-id="${CSS.escape(id)}"]`)) {
      await PH.bookmarks.showOnly(top);
      PH.bookmarks.setExpanded(id, true);
      PH.panel.selectTab("bookmarks");
      await PH.panel.refresh();
    }
    /* The build's folder comes up from the foot first, then what is in it. */
    await PH.scrollDock.show(top);
    if (id !== top) setTimeout(() => PH.scrollDock.show(id), 600);
  }

  return { showSearches, stayAt, trayOpen, setTray, releaseFolders, placeTray, tuckTray, flipTray, arrive, key, checkSolved, render, identify, letGo, pick, chooser, assign, sendToSolved, remove, currentBuild, setCurrentBuild, isSame, renderBar, target, foldStrip, open, hung, leadLook, lookOf, clearCharacters, followFolder };
})();
