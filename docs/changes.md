# Changes in 0.9.0, since 0.8.0

A summary of what the extension gained. `behaviour.md` describes each behaviour in checkable detail.

## Builds

- One open build at a time, with a framed nameplate: class portrait, editable character name, level and class, build name, total cost, reload, Switch build and a button to the source page or Solved Exile. The total is the linked folder's on the Builds tab.
- On Bookmarks and Saved the build's folders or saved items pull out from under the nameplate like a drawer, with a count bar.
- On Builds the linked bookmarks folder and "Saved items" are two containers under the equipment, piling at the foot when Item Details needs the room.
- A trade result's save button reads "Save to build" on the Builds tab. Nothing is sent to Solved Exile except by a control that says so, and a saved item has its own.
- Opening a build in Solved Exile, adding one and starting a new one show their progress and outcome on its page.
- Every build, with or without a linked folder, has its own folder colors for equipment, saved items and count bar; linking a folder asks which colors to keep when they differ.
- A list of other builds, each in the default scheme or its own custom colors: opening and removing them, and checking an imported build for changes.
- Character sheet of worn gear (both weapon sets, flasks, charms, jewels, lineage gems, Squire gear) with item and socket cards, sockets colored as Solved Exile colors them.
- Each item box's corner shows whether a trade search is saved for the item, and runs it or opens the folder of several; a green check marks an item done, along with its searches and its slot's sub-folder. Right-clicking the item switches done on and off.
- A listing well under the next cheapest in its results glows and says what buying it saves, and the price it leaves on a bookmark or item burns for ten minutes.
- A listing whose runes raise its damage or defenses says what they are without them, and one that meets the search's minimum only through its runes is marked, shown below the rest, and left out of the search's price and of hot deals.
- Several searches registered for one slot of a build share a sub-folder, and only the cheapest of them counts into the build's cost. Saved items in a slot's sub-folder are counted the same way.
- A build with no colors of its own wears the palette's, on its nameplate and with its gradient too.
- Prices go to the search the results came from, even when the site leaves the address behind, and such an address is put right.
- A corrupted item's search starts on Corrupted when something on it can only have come from corruption, and says what.
- An item's modifier of one element can be searched for in any element, by a button on its row.
- Alt+E on Solved Exile brings in the build named in its title bar, or says why it can't, and ends on the open trade tab with its search left alone.
- An item's search can ask for runemastered copies only, none or either, and starts with its sockets asked for when it has more than usual.
- Removing a build offers to delete its folder too, and clears the checks, searches, name and colors kept for it.
- A folder's total shows an arrow only when a price in it changed, not when something is added or removed.
- A bookmark registered from a worn item's search takes that item's name.
- Register Search moves to the top of the build's folder while its foot is out of view.
- An item on a build carries its trade search and Craft of Exile buttons in its card's head.

## Folders and colors

- Linked build folders hang from the nameplate, with sub-folders, each optionally tied to a worn piece, and Compare on the Saved tab.
- An editor beside the panel: name, color, button style with a second gradient color, font and class icons; the nameplate and folders, or the title and folders, can be linked so one follows the other; reset with undo.
- Every color row has one "…", which opens the class colors.
- A palette box for the title, tabs, folders, font and background; set colors replace the defaults everywhere, warnings excepted.
- With no color picked the panel is a quiet charcoal, gold kept for what is open, lit or priced. A folder's title carries its color over a much darker inside, so neighbors are told apart in any fill.
- Register buttons name where the search will go.

## Saved items

- Cards with item art, socketables seated on it, price pills and totals; one line when shut.
- A menu on each item (also by right-click): search, copy, rerun, bookmarks, builds, Craft of Exile, delete.
- New folder, an Ungrouped group, and click to select. The tab's search box and price sorting are gone; a "Bulk Delete" menu remains.
- A pasted item is held in the list's place, with its search as you left it, until you save or close it.
- A single item reads the same everywhere it is shown: grouped modifiers, without headings, with their ranges and tiers, a rare's written P1 or S2 as on the trade site. What is socketed is priced on its socket and is left out of the item's search.
- Nothing without a picture gets a stand-in one.

## Recycle bin

- Deletes of searches, saved items, folders and groups act at once, with a count badge, Ctrl+Z and drag-to-delete. The bin keeps the last ten and anything from the last half hour.

## Trade site

- Stat filters on the site's own form are dragged between groups, or copied with Ctrl.
- An item name typed and searched without picking it from the list finds the item, with the "~" left off.
- Search from any item, with filters, sliders, pseudo totals and a Mods switch, in a box beside the panel.
- A search is one plain list of modifiers, each found whether it is rolled, fractured, desecrated or crafted.
- Once a league has ended, saved searches open in the one running.
- A unique's search starts with only the modifiers that roll ticked; a "reduced" one has a slider for its maximum, and a fixed modifier fills both boxes. Fixed modifiers show PoEDB's figure beside the item's.
- Weapons from build codes state their damage, worked out from the base and modifiers.
- A weapon is searched by its damage per second, physical and elemental, with a choice of element, and armor's Runic Ward with its other defenses; a search with nothing ticked sets no price.
- The search widens from an arrow to put each modifier on one line, and ticked rows are shaded and catch a sheen. It folds while the trade site is used or scrolled, and each item's search is kept as it was last changed.
- Save, Craft of Exile and add-to-build buttons on listings, in the site's own style. Craft of Exile gets the item as crafting could make it, so a corrupted one can be sent too, without its corruption, enchantments, runes or sockets.

## Panel

- Exchange rate and rate limit boxes that dock, swap sides, lock, move together and hide for five seconds.
- Saved folders are reordered by dragging, and dragged out to delete.
- Search links run in the open trade page, costing one search instead of two.
- A rate limit band in place of the title that drains as the wait runs out, and a confirmation before a search that risks a penalty.
- An item's search, once bookmarked, greys the item and puts the search on its corner, and the bookmark shows which item it is for.
- Folders of other builds can be opened and saved to from the Builds tab without switching builds.
- Folder titles waiting at the foot of the panel are stacked like cards.
- Smooth folding, folders that shut when scrolled out of use unless opened by hand, and hard scroll to step through them once there is nothing left to scroll.
- Updates offered by a gold update button with progress across the title bar, applied without reloading the trade page; notices as chat bubbles, which wait for a hidden tab to be seen.
- Solved Exile is dimmed with the progress in the middle while gear is read; a popup there is bordered and pointed at for an answer, an eye button minimizes the cover and Cancel ends the read.

## Build import

- Alt+E, or the toolbar icon, on a poe.ninja PoE 2 character, a Mobalytics guide or a pobb.in paste asks in the toolbar popup, with a list of versions where there are several, and imports the build. "Refresh from source" reads the page again. The build and its gear are read from its code; it goes into Solved Exile only when needed there, or through "Add to Solved Exile". Alt+E on Solved Exile brings the open build in.
- An import's progress and result show on the build's load build button, or under the tabs when there is no build yet; nothing on the trade site is dimmed. Every cover shown over a guide page or Solved Exile while work is under way can be hidden with its eye or called off with Cancel.

## When things change outside the panel

- Build lists re-read Solved Exile, so deleted builds drop out and new names are taken up.
- A build renamed, deleted or signed out of in Solved Exile, an item already stashed, an ended league and a page left open across an extension update each say so and offer the next step.

## Tests

- `node test/logic-test.js` for behaviour, `node test/wiring-test.js` for references between files, `node --expose-internals test/names-test.js` for undeclared names, `node test/solved-test.js` for the build and Solved Exile code, `node test/import-test.js` for the build importer, `node test/match-test.js` for linked palettes. None of them draws the panel.
