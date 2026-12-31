/* =========================================================================
   craft.js — opens an item in the Craft of Exile emulator.
   =========================================================================
   The item is loaded into the emulator, on the crafting page, through the
   site's own "Import an item" box. Only items that can still be modified get a button.
   ========================================================================= */

window.PH = window.PH || {};

PH.craft = (() => {
  const RULE = /^-{4,}$/;
  const AFFIX = /^\{ .*(Prefix|Suffix) Modifier/;

  /* Uniques can't be crafted, nor can a mirrored, sanctified or unidentified
     item. A corrupted one is sent without its corruption. */
  const LOCKED = /^(?:Mirrored|Sanctified|Unidentified)\r?$/m;
  const CORRUPTED = /^(?:Twice )?Corrupted\r?$/m;
  /* Lines for what crafting doesn't make: corruption, enchantments, runes, the
     bonded effects of runes, and sockets. */
  const UNCRAFTED = /^(?:Bonded:|Rune:|Sockets:|(?:Twice )?Corrupted$)|\((?:rune|enchant)\)$/;
  const craftable = (text) => Boolean(text)
    && /^Rarity: (Rare|Magic|Normal)\r?$/mi.test(text) && !LOCKED.test(text);

  const eligible = (listing) => listing.location?.version === "2" && craftable(listing.itemText);

  /* A saved item that could be crafted, but whose saved text is missing or
     doesn't type its modifiers. Seeing it on the trade site again fills it in. */
  /* A build's item and a pasted one: neither has a saved search behind it. */
  const worn = (listing) => /^(build|paste):/.test(listing.sourceId ?? "");
  const needsReload = (listing) => listing.location?.version === "2"
    /* A build's own item has no saved search to open. */
    && !worn(listing)
    && ["rare", "magic", "normal"].includes(listing.rarity)
    && !listing.unidentified
    && (!listing.itemText || (craftable(listing.itemText) && importText(listing.itemText).untyped));

  /* The copied text as the importer reads it: the item as crafting could make
     it, with no price note and no modifier ahead of the first affix heading,
     which it can't take. `untyped` means no affix says whether it is a prefix
     or a suffix, so the importer would drop them all. */
  function importText(text) {
    const blocks = [[]];
    /* Every line under an enchantment's heading, to the next heading, is its own. */
    let enchanting = false;
    for (const line of String(text).split(/\r?\n/)) {
      if (RULE.test(line)) {
        blocks.push([]);
        enchanting = false;
        continue;
      }
      if (line.startsWith("{ ")) enchanting = /^\{ [^"]*Enhancement/.test(line);
      if (line && !enchanting && !UNCRAFTED.test(line)) blocks[blocks.length - 1].push(line);
    }
    let dropped = 0;
    const kept = blocks
      .filter((block) => block.length && !block[0].startsWith("Note:"))
      .map((lines) => {
        const first = lines.findIndex((line) => line.startsWith("{ "));
        if (first <= 0 || !lines.some((line) => AFFIX.test(line))) return lines;
        dropped += first;
        return lines.slice(first);
      });
    const untyped = /^Rarity: (Rare|Magic)$/mi.test(text) && !kept.some((block) => block.some((line) => AFFIX.test(line)));
    return { text: kept.map((block) => block.join("\n")).join("\n--------\n"), dropped, untyped };
  }

  async function send(itemText, untypedMessage) {
    const { text, dropped, untyped } = importText(itemText);
    if (untyped) return PH.ui.toast(untypedMessage, { error: true });
    /* Left on the clipboard too, in case the site's page has changed. */
    navigator.clipboard.writeText(text).catch(() => {});
    const result = await PH.browserAPI.runtime.sendMessage({ type: "CRAFT_ITEM", text })
      .catch(() => ({ error: "Refresh the page, then try again." }));
    if (result?.error) PH.ui.toast(result.error, { error: true });
    else if (dropped) PH.ui.toast(`Sent, without ${dropped} modifier${dropped > 1 ? "s" : ""} of unknown type.`);
  }

  const ask = (event, itemText, untypedMessage) => {
    const without = CORRUPTED.test(itemText) ? " It goes without its corruption, so it can be crafted." : "";
    PH.ui.askRemove(event, `Replace the item in your Craft of Exile emulator?${without}`,
      () => send(itemText, untypedMessage), "Replace");
  };

  /* The search the item was saved from: opening it is an ordinary page load. */
  function reload(event, listing) {
    const league = PH.location.openLeague(listing.location, listing.league, { pageLocation: PH.location.current() });
    const url = PH.location.buildUrl(listing.location, league);
    if (!url) return PH.ui.toast("This item has no saved search. Save it again from the trade site.", { error: true });
    PH.ui.askRemove(event, "This item was saved without its full details. Open its saved search to reload it?",
      () => window.open(url, "_blank", "noopener"), "Open search");
  }

  function untypedMessage(listing) {
    if (listing.sourceId?.startsWith("paste:")) return "This paste doesn't say which modifiers are prefixes and which are suffixes. Copy the item with Ctrl+Alt+C and paste it again.";
    return worn(listing) ? "The build's source doesn't say which of these modifiers are prefixes and which are suffixes."
      : "This item's modifiers were saved without their type. Save it again from its search.";
  }

  const open = (event, listing) => (needsReload(listing) ? reload(event, listing)
    : ask(event, listing.craftText ?? listing.itemText, untypedMessage(listing)));

  /* Null for an item that can't be crafted on. */
  function button(listing, className) {
    const stale = needsReload(listing);
    if (!stale && !eligible(listing)) return null;
    return PH.ui.iconButton(PH.ui.icon("anvil"), {
      title: "Open in Craft of Exile emulator",
      class: className,
      onClick: (e) => open(e, listing),
    });
  }

  /* The button on a PoE2 result row; the text is read when clicked. */
  function rowButton(row) {
    if (!craftable(PH.itemButtons.itemText(row))) return null;
    return PH.ui.el("button", {
      type: "button",
      class: "ph-build-btn",
      title: "Open in Craft of Exile emulator",
      "aria-label": "Open in Craft of Exile emulator",
      onclick: (e) => {
        e.preventDefault();
        e.stopPropagation();
        ask(e, PH.itemButtons.itemText(row),
          "This item doesn't show whether its modifiers are prefixes or suffixes, so Craft of Exile can't take them.");
      },
    }, PH.ui.icon("anvil"));
  }

  return { button, open, rowButton, craftable, eligible, needsReload, importText };
})();
