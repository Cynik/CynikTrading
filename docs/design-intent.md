# Design intent

What each element is for, what it is meant to be like, and where it departs from the general rules. [behaviour.md](behaviour.md) describes how each one works step by step, [controls.md](controls.md) lists every button, and [test-cases.md](test-cases.md) says how to check them. When an intent changes, replace the old statement here.

## Purpose

The extension adds to the trade site the power a build maker, an economist or someone improving a build needs: a place to quickly store, review, save and analyze anything to do with trading, tied to a build or kept in folders of the user's choosing. Every tab serves this.

In short, it is a fast path from spotting an item or a build to saving and pricing it, with prices that can be trusted and clear control over what happens.

## Sources

- Game facts (items, modifiers, ranges, tiers, art, prices) come from the trade site and GGG, PoEDB, the
  PoE2 wiki and poe.ninja.
- Anything else (Solved Exile, Path of Building, Mobalytics) shows how something can be done. It is not
  where facts come from. What Solved Exile computes or looks up is taken from a source above, its way.
- Reviewing a build keeps working when Solved Exile is down or changed. Its design still leads where the
  panel has no rule of its own.
- Doing something the way Solved Exile does it means studying how it does it and building the same method
  from a source above, not lifting its output or data.
- Each build is read from the page it lives on, and each fact from its source directly: nothing is passed
  through another tool to get it.
- It is a browser extension: nothing relies on the game being installed, or on any file on the machine.
- Lookups stay light: data is read when first needed, and again only when it is stale or something is not
  recognized. There are no big downloads or syncs at arbitrary moments.

## General principles

**Purpose**
- A companion to the trade site for building and pricing a character: keep searches and items, see a build's gear, and search for better pieces without leaving the page.
- A feature earns its place by being quicker than doing the job by hand. It should not add steps over copy and paste.
- Every action is started by hand. Nothing searches, collects, whispers or runs on a timer against the trade site, and no trade search or fetch endpoint is called. Solved Exile is driven only for something pressed. Checking what it has open never opens or wakes its tab.

**Consistency**
- Bookmarks, Saved and Builds look and behave alike. A rule set for one applies to the matching thing on the others.
- One kind of thing has one design and one wording everywhere: rows, cards, titles, buttons, portraits, menus, boxes, questions.
- Bookmarks folders are the visual standard. The item card on the Builds tab is the standard for showing an item whose icon and modifiers are known.
- The panel borrows the look of Path of Exile and its trade site: dark ground, bronze grain and gold, small-caps titles. Item and socket art is the game's.
- Where the panel has no rule of its own for how something is shown, it follows the look of the source it came from: Solved Exile for builds and equipment.

**Behavior**
- The user can always tell what the app is doing, and it stays clean: what is running, what is waiting and
  how far it has got. Notices, loading bars, overlays and blocking covers all serve this.
- One load is one thing to the user, however many variants it brings: no counting them.
- Controls say what they will do in context. A button names its target ("Register Search to Gloves upgrades").
- What is drawn matches what is selected.
- There are no icon placeholders. Where there is nothing to picture, nothing is drawn.
- Everything connected to a build wears the build's colors.
- Nothing shifts, jumps or flickers. Opening and closing move smoothly from the title they belong to, and turning one control on should not move the others.
- Lists grow to show their contents, and scrolling is added deliberately, not by default. Partly hidden items should not peek out; a fade shows there is more.
- The panel keeps the place, tab and open folders through actions, redraws and updates. A press acts on what is on screen: a folder that scrolling shut opens at the first press, and what a press opens ends up in view.
- Anything slow shows that it is working, and on what, and can be cancelled or put aside.
- A failure comes with the button that resolves it, where it is shown. "Try again" answers failures that
  cannot be prevented; an intermittent one with a cause that can be avoided is fixed at the cause.
- The interface explains itself through layout and labels, not help text or tutorials. Wording is short.
- Labels use title case where they are labels ("No Items", "Open Equipment"), sentence case otherwise. American spelling.

**Color**
- Color has two levels: the extension's palette (charcoal by default), and a folder's or build's own color, which then supplies its whole scheme.
- Fills are dark or dark gradients, never light or bright solids. Color is carried by borders and dark tints.
- Violation and penalty red is never replaced by a palette. A warning follows
  the palette, and stays yellow under a red one.

## Title bar

Panel-wide switches, in two groups: rate limit, exchange rates, mods; then palette, update, recycle bin.

- **Name**: "Trade Helper" takes the chosen font. Its place is also where the rate warning shows.
- **Mods ("M")**: a compact replacement for a checkbox, lit while on.
- **Update**: only checks for and applies releases. Gold means one is ready.
- **Collapse chevron**: hides the panel; the choice is kept.

See [Shell and title bar](behaviour.md#shell-and-title-bar).

## Tabs

Three file-folder tabs, joined to what lies under them: searches, discrete items, builds.

- The selected tab shows the whole gradient of a gradient palette, not a slice of one spread over the bar.
- A tab keeps its place and scroll position through searches and reloads.

See [Tabs](behaviour.md#tabs).

## Folders

Group searches (Bookmarks) and items (Saved). Each reads as one solid box: unbroken frame, contents inside, much darker ground, a lighter edge and a drop shadow, clear space between neighbors. The title carries the color, the inside and its rows only a little of it, so an open folder's title, rows and the next folder never run together, in a gradient or a solid.

- The whole title bar opens and shuts it and drags it. The "…" and right-click give the same menu.
- Folders start open and remember being shut. Items start open too, and trays start folded.
- A new folder is named, then closes its form, opens, comes into view and shuts the others, with a bubble asking for the name.
- A title's picture (icon or class portrait) is large, fills the left end without a box, and opens the folder box. A cog flag on hover says it can be pressed.
- "New folder" sits below the last folder, as Register Search sits at the foot of a folder.
- A linked folder wears its class portrait; unlinking restores the old icon.
- A build's folder is listed on Bookmarks whenever that build isn't the open one.

**Departures**
- A Bookmarks folder holding more searches than the view scrolls its own contents, so rows keep their height and the title and Register Search stay put. The one other such scroll is the build's folder on the Builds tab.
- Saved "New folder" is a plain text field, with no icon or color at creation. They are set afterwards with "Edit folder".
- Compare and fold-all are on saved-item folder titles only: search rows have nothing to fold or compare.
- "Ungrouped" holds loose items, styled like any folder, and stays last. Every set of items sits under a titled group.
- A saved folder formed by similar items becomes a kept one only when something about it is changed.

**Sub-folders** split a linked build's folder, one level deep, for several options per slot. They are inset in their parent, may be tied to a worn piece (optional, changeable later), and follow the parent's color unless given their own. Searches appear on Bookmarks and items on Saved; comparing is for items only. Items are filed by dragging.

**Folders and backups** is a foot drawer that slides up over the list and closes on an outside press. It keeps import, archive, save and restore out of the way.

See [Folders](behaviour.md#folders) and [Linking folders and sub-folders](behaviour.md#linking-folders-and-sub-folders).

## Saved searches

A search kept as a reference, to run again in the current league. It holds no listing, so it survives a league change.

- Pressing a row runs the search on the open page, in one request, without losing the panel's place.
- Where the rate limit has no room, a dull red countdown covers what was pressed, runs the search when it ends, and cancels on a press. A search whose countdown has been closed or collapsed away is canceled, not run unseen.
- Rows are dragged from anywhere, within and between folders.
- "Register Search to …" always names its destination and stays reachable at the foot of a long folder.

**Price pill.** Small and in one piece: movement is shown by an angled top or bottom edge, and a large change colors the whole border. History opens on a press only, never on hover, and states the change without commentary. A hot deal is measured by what buying that one listing now saves on the next cheapest, since that is the choice in front of the buyer, and the tag states that saving. Ten divine counts whatever the share: on costly uniques the floor is held within a few divine, so a seller breaking it by ten is rare. A search with few results is for something rare, so a wide gap there counts as well. It is compared with live listings of the same search, never with an average from elsewhere, which lags. The flames are as wide as the pill at most, on a dark fill; the listing's glow is steady. A folder's total follows the same pattern, and moves only when a price in it does: putting something in or taking it out is not a price change.

See [Saved searches](behaviour.md#saved-searches) and [Price history](behaviour.md#price-history).

## Saved items and item cards

Records of specific items: saved from a listing, pasted, or taken from a build. The only place besides listings and builds where item actions live, since a search is not a discrete item.

- A shut item is one line matching a bookmark row: art, name in rarity color with a thin dark outline, price, "…". Its actions are in "…" and right-click.
- An open item shows the full card with sockets and socketables on the art, one thin frame round card and buttons.
- A press selects; it never searches. A pill counts the selection.
- One item reads the same wherever it is shown, as Item Details lays it out.
  Where a view differs it is for that view's job: a saved card has the item's
  picture and sockets, Compare has its stars, borders and sorting, a pasted item is held until saved or closed.
- What is socketed is an item of its own: it is pressed and priced on its
  socket, is not listed among the item's modifiers and is no part of its search.
- An item that is on a build offers what one does with a worn item: its details, a trade search and Craft of Exile, in the card's head. It is not removed from the build from its card.
- Seller, league and times sit behind a small page icon, not on the card face.
- An action that cannot apply stays, grayed (bookmark and rerun on an item with no saved search).
- "Add to bookmarks" and "Link to a build" open boxes beside the panel.
- Craft of Exile is offered everywhere a single concrete item is shown (a
  search of one item, saved items, the Builds tab), and only where the item can
  be made by crafting. A corrupted item is offered too: it goes as it was
  before corrupting. What crafting does not make stays behind: corruption,
  enchantments, runes and sockets.
- A rare worn for its damage is priced by its damage: two or more damage
  modifiers of one kind start ticked with its life, and its resistances and
  attributes are listed unticked. Life and resistances alone match thousands of
  cheap items and say nothing of what the item is worth. A magic flask or charm
  starts with its modifiers ticked for the same reason.
- A unique's search starts with only the modifiers that roll within a range
  ticked. One whose number is the same on every copy starts unticked, since
  asking for it narrows nothing; how high this copy rolled makes no difference.
  Where neither the item nor PoEDB can tell whether it rolls, it is ticked, and
  so is a modifier only some copies carry, such as a random allocation.

**Departure:** Rerun and Search item both stay: one repeats the saved search, the other builds a new one from the item.

See [Item cards](behaviour.md#item-cards).

## Compare

Shows a group's items side by side to pick the best. Each head is the standard item card; modifier rows stay aligned.

- The modifier list is the core of it: a restyle may change heads and type, never how the list marks, aligns or sorts.
- Identical modifiers are dimmed. A higher value on a shared explicit modifier or property is starred, on every column that has it, and the cheapest item's price counts as one more star.
- The one column with the most stars is bordered: gold if the price star is among them, green if it won on modifiers alone. A tie borders none, and an unidentified item never takes it.
- Intangibility, where more is worse, is never starred, though it sorts.
- Pressing a modifier that has a roll range sorts the columns by it.
- The title and window take the palette's font.
- Against a sub-folder's worn piece, that piece comes first.

See [Folder compare](behaviour.md#folder-compare).

## Pasted item

A holding place, so what happens to a copied item is chosen rather than assumed: search, save, add to a build, or bookmark the search.

- It takes the list's place under one "Copied Item Pasted" tab until closed, then the list returns as it was. It is not a popout, which would fight the trade search.
- Nothing is stored until an action asks.
- It stays, with its search as last set, until it is acted on: saved or closed.
- Its sockets are a labelled row under the item, framed like the gear sheet's rows, and its picture is left clean. Saved cards keep their sockets on the picture.

See [Pasting an item](behaviour.md#pasting-an-item).

## Builds and the nameplate

The Builds tab exists to price a build quickly. A feature there is judged by whether it gets to the price sooner or makes it more accurate.

The extension sits between where a build is found and where its items are bought or made. It carries them across, so searching, saving, comparing, crafting and pricing happen from the trade page without retyping or moving between sites, for a build found elsewhere and for improving one's own. One path through that:

1. Import a build found elsewhere.
2. See every item on it that might cost something.
3. Build a trade search from each of those items quickly.
4. Save the searches, compare the saved items, or look at crafting them in Craft of Exile.
5. Follow their prices over time.
6. Import your own version and find upgrades from it.

One build is open at a time, and build actions apply to it. The nameplate follows the look of the game's: framed portrait, name band, level and class, build name, total cost under the level, and the actions inside the frame.

- Searches and saved items are totaled apart. The nameplate carries the linked folder's total on Bookmarks and Builds and the saved items' total on Saved; on Builds, "Saved items" carries its own. Items kept in Saved folders count too. A worn piece's own price is not added.

- The name is the character's where known, "Imported Build" only where it is not. It can be edited in the character box; there is no separate pencil.
- The source button carries the source site's own icon (poe.ninja, Mobalytics, pobb.in), or Solved Exile's for a build with no source page.
- The load build button (circular arrows) is where loading, rereading, source checks and import progress live. Its color is the lasting notice; a bubble only draws attention.
- A portrait opens the character box, and shows a small cog flag on hover to say
  so. The flag pops out to the side and is no taller than its title bar. The
  portrait follows the class or ascendancy.
- A gear read shows on the portrait, dimmed and pulsing. A new build on the way
  covers the character bar instead. No bubble says either. Neither the bar nor the portrait has a spinner.
- That cover reads "Loading New Build" with the step, the time left and Cancel
  over a gradient that sweeps round until the whole load is in. It is
  deliberately not a filling bar. None of the old build's details show, and what
  would disturb the load (the bar's buttons, Other builds, Update) is greyed out.
- A nameplate folds on its portrait and name only; a press that misses a button
  in its row does nothing.
- A linked folder's search shows that folder's build; a build picked by hand
  wins until the search changes.
- "…" menus about a build open with editing it and opening it on Solved Exile. Entries are a fixed set; unavailable ones are grayed.
- Imported builds are snapshots to work toward. Nothing changes them unasked: a source check runs only when pressed, and a changed version is offered, not applied.
- An item an update or refresh replaces is kept in Saved items.
- An item sent to Solved Exile, from the trade site or from a build, arrives as it is there: rune effects and their bonded lines, desecrated and fractured marks, quality and catalysts.

**Departure:** on the Builds tab, pressing the bar or folding folds the equipment; elsewhere the bar works the tray.

See [The open build](behaviour.md#the-open-build).

## Build bar and tray

Keeps the open build at hand on Bookmarks and Saved: its nameplate, with its folders or items pulled out from under it.

- The count bar is an upside-down folder title: same width, height, shadow and color rules. It states what it holds (action left, count middle, sub-folders right), so nothing is hidden without saying so.
- Its arrow shows only on hover while shut. Open, it is a slim grip.
- It starts shut after a tab change or reload; its state is deliberately not remembered.
- Empty, it is not left out: a press shows "No Items" briefly and it slides back into the nameplate.

See [The build bar and tray](behaviour.md#the-build-bar-and-tray-bookmarks-and-saved).

## Equipment and slots

A character sheet in the manner of Solved Exile's: weapon sets, flasks, charms, jewels, coins socketed in ascendancy nodes, Lineage supports and Squire gear, the last set apart by a thin separator. Both weapon sets are drawn even when empty, since every character has two; a third appears where an ascendancy node grants it. Of gems only Lineage supports are listed: gems cut from uncut gems cost nothing to price.

- The equipment is a folder of the build's. It takes the folders' colors, not the nameplate's, in one thin frame with a light ground. The folders under it stand on their own, spaced and framed like any other.
- Hover previews an item by the pointer; a press marks the slot unmistakably and opens its details.
- Sockets and socketables are large enough to see and press, and are arranged as Solved Exile arranges them: one or two in a column, three or more in two
  columns, smaller from five, and smaller again only where a slot is shorter than Solved Exile's (helmet from three; gloves and boots from five).
- Socket colors are Solved Exile's, by kind of socketable. They are the one piece the palette and build colors leave alone.
- Each filled item box has a small corner, flush in its top left, that says where the item stands and takes the next step: an empty box, then the scales of a trade search once one is saved, then a green check once it is done, for one that is bought, owned already or not wanted. A press on the scales runs the search, or shows the folder of several. The item greys out once a search is saved and takes a greenish grey once done, so what is left to do stands out; it clears while pointed at or open, so it can still be read. A right-click anywhere on the item switches done on and off, so a build is worked through quickly. Done means the same on the item and on its saved searches, so either shows the other's, and a check over the picture says so on the search and on its slot's sub-folder. It is kept across reloads, and a different item in that slot starts unmarked. Socket squares have no corner.
- Registering an item's search greys the item and puts the search on its corner by itself, and deleting that bookmark clears it. The bookmark shows the item's picture, so either end says what it belongs to.

**Folders on the Builds tab**
- With a folder linked, its bookmarks folder and "Saved items" are two separate containers under the equipment and Item Details, above "Other builds".
- The bookmarks container is the same folder as on Bookmarks (searches, sub-folders, link, total, menu, Register Search) in the build's colors, and sits above "Saved items".
- "Saved items" holds discrete listings only, with the same cards as on Saved; searches, linked one at a time or not, belong to the bookmarks container. It is hidden until something is saved.
- Both are open when there is room (the equipment folded, or no item details up). One shut by hand stays shut here, remembered apart from the Bookmarks tab.
- Folders of other builds stay in reach under the open build's own, as several builds can be worked on at once: opening one or a search in it, or saving a search to it, does not switch builds. Shut, they are a stack of cards, so they cost little room.
- When Item Details needs the room they drop into a tight overlapping pile above "Other builds", with 7px edges: a first press spreads them, a second opens one, and Item Details ends above the pile.
- A long list of searches scrolls inside its container, with Register Search pinned. Where the container's foot is out of view the row stands at its top, so a search is saved to the build without scrolling.
- Dragging "Saved items" above the equipment, or back below it, moves both containers. Dragging the folded equipment bar does the same.
- Scrolling on past the end steps the view: the equipment tucks into a bar, the containers and what is in them open, then the other builds rise. Scrolling back drops the builds, then brings the equipment back while all that the steps opened folds with it.
- Scrolling alone shuts nothing here; the equipment, item and searches are moved between while pricing.

**Departure:** the Saved items folder has no color of its own; its sub-folders do.

See [Equipment and saved items](behaviour.md#equipment-and-saved-items-builds-tab).

## Item details and trade search

Each modifier of the search has a checkbox halfway down its row, empty or filled with a tick, so what is searched for reads at a glance even when all of it is.

Pricing a worn or saved piece: the item with its roll ranges, and a trade search built from it, on the filter model of Awakened PoE Trade in the style of the trade site. It builds a search, not a price list.

**Item Details frame** (under the equipment)
- Styled like the "Other builds" tray: slim bar, faded "Item Details" title, thin frame in the
  build's colors, boxed ×. It does not fold.
- The card reads as Solved Exile's does, for every source of a build: header and properties, then implicit, prefix and suffix groups, each set apart by a rule and without headings, with tier or mark at the right (on a rare or magic item P1 or S3, as the trade site writes it, crafted and desecrated modifiers included since their color tells them apart, or P or S alone where the tier isn't known) and each roll's range at the left edge (both sides take the same width, so every line stays centered on the card, and narrow together where no line has a range; each modifier has its own dark band with a gap, as in the search box), outside the
  line. Hovering a piece of gear shows the same card.
  A unique's modifier with no range of its own has PoEDB's figures in the range's place (its ranges, or each
  fixed number), so a value corruption has scaled can be told from the usual one; granted skills and enchant
  rows show none, and neither does a rare or magic item scaled past every tier.
  Socketables are not repeated in it: they are items of their own on the paper doll, each with its own
  Item Details, in the same titled frame as a piece of gear (lineage gems too).
- Item text is colored by what it is, after Solved Exile: labels grey; plain figures white; raised
  figures and ordinary modifiers blue; runes, enchantments, anointments and crafted modifiers pale
  blue; fractured gold; desecrated green; Corrupted red. Its red for what it can't calculate is not
  used, as nothing is calculated here. Names keep the trade site's rarity colors.
- What is pressed to be seen is brought fully into view, clear of docked titles and trays; what is taller
  than the list shows from its top.
- Pressing the same slot again keeps it open, opens or closes its trade search and brings it into view: a press on what is already picked is never a dead one. When it does not all fit, the item's foot rests at the foot of the list.

**Search popout**
- **Width**: the panel's is fixed. The search widens from an arrow at its top, as far as its modifiers need, and stays that way until pressed back.
- **Toggles**: the pin and the arrow are lit while on, as the dock toggles are, in the build's color where the search wears one.
- **Ticked rows**: a ticked modifier is plainly shaded apart from an unticked one, and a sheen crosses it once when it is ticked or when the search opens with it ticked.
- **Out of the way**: using or scrolling the trade site folds the search into its button. With the pin on it opens by itself again with Item Details, folded only until the next item is picked. Folding this way counts neither as a search nor as closing it.
- **Kept as set**: an item's search opens as it was last changed, so pricing it again asks the same question and its price history carries on. Reset is the way back.
- The popout only searches. A search is filed by a folder's Register Search, so one place does it.
- Beside the panel, level with the item, only as tall as it needs, "Search trade" near the last input. It opens from the trade button or a second press on the item unless pinned, and folds away on searching. Its numbers ask for copies at least as good as this one: a minimum where more is better, a maximum where less is.
- Sliders only for values that can roll, drawn as an outlined groove so the whole range shows on any row. The minimum is filled by default; an
  empty maximum fills when it is clicked. A unique's line where less is better
  has its bar too, and dragging it moves the maximum. Values may be taken beyond
  the item's own.
- A fixed modifier fills both boxes with the item's own value, on a corrupted or
  sanctified item too: corruption can move its number off the usual one, but it
  is still a fixed modifier.
- Totals are shown by default and can be split into their parts, per row or all at once. The choice belongs to that item and is kept with its search.
- A weapon is priced by its damage per second, in total, physical and elemental as Awakened offers them, and armor by its defense totals; the modifiers behind them stay available. A search that asks for nothing about the item never sets its price.
- Each row toggles from its whole area. Corrupted reads red.
- A skill or lineage gem, or a socketable, opens its own card: effect first, then price.

See [Item trade search popout](behaviour.md#item-trade-search-popout) and [Socket cards](behaviour.md#socket-cards).

## Other builds and build lists

Switching builds without crowding the open one.

- "Other builds" is a foot drawer listing only builds already in the panel and not open. It slides over the open build, which stays in place, and closes on an outside press.
- Every build list shares one row design: portrait, level, class, in that build's color, font and fill.
- Builds found only on Solved Exile are picked from a separate box, so the drawer stays a short list.

**Departure:** the drawer is a little wider than the folders, on the Builds tab only.

See [Other builds](behaviour.md#other-builds).

## Colors, fonts and patterns

**Palette box.** Two sections, "Title & tabs" and "Folders & buttons", a font, a background transparency slider (the art shows through the panel; black stays the ground) and resets.

**Folder and character boxes.** Choices grouped into named cards, the ones in use always lit. The character box mirrors the two levels: Nameplate, and "Folders & buttons" for the build's folders.

- With nothing picked the panel is quiet: charcoal, with titles in a soft gradient. Gold is kept for what is open, lit, priced or the main thing to press, so it still means something.
- A set palette replaces every charcoal default, including drawers, gear slots, bubbles, progress and floating boxes.
- A palette dresses everything that has no color of its own, builds included, so one choice is enough. With no palette all of it is charcoal; a nameplate given a fill but no color takes patterned bronze. The red-slash square clears a pick and names what it gives.
- Fills: default (the color fading into its own dark shade), gradient, flipped, solid. A gradient's second color stays distinct enough to show and fades across the piece without looking like a cut-off box.
- Fonts: Modern (default), Exile, Regal, each visibly different, title included.
- "Match build": nameplate to title and tabs, build folders to folders, per section or both.
- "Copy from" links one card to the other: lit while linked, following every change, and let go by changing the linked card itself.
- "Apply to all" and reset buttons act at once or after a question, and turn into an undo arrow while the box is open. Each element can be reset alone; "Reset all colors" covers everything and says that custom folder colors go too.
- Linking keeps one set of colors, asking only when both sides differ.
- Pale colors are deepened so light lettering stays readable without outlines.

**Departures**
- The floating rate warning stays yellow under a red palette, so it is not mistaken for a penalty.
- The converted price on result rows stays gray on every palette.
- The rate band's gradient always runs left to right, whatever the palette's direction.

See [Colors, styles and fonts](behaviour.md#colors-styles-and-fonts).

## Menus

- "…" and right-click open the same menu; right-click opens it at the mouse, Shift keeps the browser's.
- Editing or renaming is first. Unavailable entries are grayed, never removed.
- Boxes opened from a button open beside the panel, level with it, and close on a second press. They may overlay other things, being temporary, and scroll only when they run out of page.
- Pressing elsewhere closes pop-outs. Tooltips go when pressed.
- A control has one tooltip, the extension's own; the browser's is never used.
- A truncated name has a tooltip after a short hover; a name shown in full has none.

See [Menus, questions and notices](behaviour.md#menus-questions-and-notices).

## Confirmations

Asked only where nothing can restore the result.

- Deleting searches, items and folders does not ask: the recycle bin and Ctrl+Z cover it.
- Removing a build with a folder linked asks what becomes of the folder, since clearing a build out usually means both. Nothing kept for a removed build may show again when it is imported anew.
- Removing from a build, unlinking, removing a build, resetting colors, resetting a total's trend and clearing price history ask, in one shared question bubble above everything, with a button named for the action. Ctrl+click skips it.
- In a question the action is on the left and Cancel on the right.
- A search that risks a penalty asks first; the 5-second window never does.
- A link to Craft of Exile asks before replacing the emulator's item.

## Chat bubbles

The one form of notice, pointing at what was pressed, or at the update button when nothing was.

- Dark, thin border and tail in the palette color, a dark tint; errors are red. The same design everywhere, including header notices.
- A brief attention grabber: it goes on its own or on a press, with no ×. A lasting state is shown by the button's color.
- One raised while the tab is hidden waits until the tab is next seen, so it is not spent unread.
- It does not cover an open menu or popout.
- A success that is already visible needs no bubble.

## Scrolling and pinned titles

Keeps track of where one is in a long list.

- Titles scrolled out of view dock at the edges, drawn as part of their folder, at most three an edge. A hidden child of a shut parent never docks.
- What a person opened stays open until they shut it or step past it. Only folders that were open to begin with fold as they are left behind.
- Scrolling comes to rest with an item at the top, always the same gap, and only moves on in the scrolled direction.
- Scrolling past an end steps to the next folder, shutting the last and opening it in one movement, with a short pause so none is skipped.
- Shut folders under a long one stack like cards, showing a 7px edge of each. They spread as space appears; a press spreads them all before any is opened. Folder titles waiting at the foot of any tab are stacked the same way.
- The wheel scrolls what can scroll under the pointer, and opens or shuts where nothing can. Reaching an end takes one more hard scroll to step.
- The wheel over the panel does not scroll the results behind it.
- Fades mark more content and never lie over an item card's content.

See [Scrolling and docked titles](behaviour.md#scrolling-and-docked-titles) and [Motion](behaviour.md#motion).

## Rate limit display

Warns before the site refuses, without crying wolf.

- A single search or reload does not warn. The 5-second window warns in the palette's warning color, yellow with none; longer windows and penalties are red.
- The band takes the name's place rather than pushing controls, drains as time runs out, shows the seconds, and fades as the state ends.
- The offending line is marked in both the hover popup and the box, in red for a violation or penalty; a new danger shakes once.

See [Rate limits](behaviour.md#rate-limits) and [Search links](behaviour.md#search-links).

## Floating boxes

Optional rate limit and exchange rate readouts, placed where wanted.

- Both show by default, docked together at the top left. They move together when docked; with one hidden, the other takes the place nearest the edge.
- Placement and the choice to show persist. Changing fonts or showing a box does not move other things.
- The eye lets the page beneath be reached for a few seconds, its button counting down.

**Departures:** fetch limits are in the hover popup only, and locked boxes show a faint full cover in place of the corner eye, so readings stay legible.

See [Floating boxes and exchange rates](behaviour.md#floating-boxes-and-exchange-rates).

## Recycle bin

Makes deleting safe without questions. Named and drawn as a recycle bin, not a trash can.

- Deletions are tossed into the button, which flashes; a count shows recent ones (the
  last five minutes, which Ctrl+Z also covers) and a right-click clears it.
- Holds discrete things: searches, items and folders. Builds are not kept or deleted by drag.
- Dragging off the panel or onto the toolbar deletes, under the same red cover over the whole panel.

See [Recycle bin](behaviour.md#recycle-bin).

## Trade site form

- Rearranging a search is quick: a stat filter is dragged between groups instead of being removed and added again.
- Everything about the filter travels with it, and nothing is searched by it.
- The site's form stays the site's: no added buttons, and its own presses work as before.

See [Stat filters](behaviour.md#stat-filters).

## Buttons on trade results

- The site's own buttons are left as they are. The extension's are icons in a row beneath, in the same style as the site's, so they read as part of the listing and draw no more attention than its own.
- Save, add to build and Craft of Exile act on that one listing; Copy shows that it copied.
- With the Builds tab up, the save button reads "Save to build" and names the build shown. It files the listing without touching Solved Exile, and changes with the tab, with no reload. An item already saved can still be added; one on another build is moved only after a question, since an item belongs to one build.
- On PoE 2, Copy Item gives text that pastes cleanly into Solved Exile; a change to it is checked by pasting there.

See [Buttons on listings](behaviour.md#buttons-on-listings) and [Craft of Exile](behaviour.md#craft-of-exile).

## Solved Exile

Supplies the gear of builds made there, and receives builds and items on demand.

- It is opened or driven only for an action that needs it, after asking where a tab must be opened. Nothing interrupts unprovoked.
- Nothing is sent to it except by a control that says it sends there. Putting an item on a build, by button, menu, drag or a pasted item's "Link to a build", changes only the panel and asks nothing about Solved Exile: sending unasked adds a wait that pricing does not need.
- The person button on a trade result sends that listing to the build's stash, when pressed. A saved item has its own button for this; for an item on no build it asks which build.
- Builds are matched by Solved Exile's id, or by name with a chooser among same-named ones, so a build never has to be made public.
- A build out of step with it is flagged on the load build button before other actions are taken.
- Gear is stored and reread on request; after two hours it is marked stale, not reread. "Gear Stale" fades over the character's bar, as "Update Ready" does over the title bar; neither is a bubble.
- Unsaved work is saved, or asked about, never silently lost.
- While gear is read, its page is covered with the progress in the middle so the read is not disturbed, with an eye and Cancel. A popup needing an answer is pointed out.
- Opening a build there, adding one to it and starting a new one cover its page too, with the current step and a sweeping bar, and finish there with a plain "Opened" or "Added", or the error with the way out. Progress and failures belong where the user is looking, never only on a tab that has been left.

See [Solved Exile](behaviour.md#solved-exile).

## Import

Turns a build from poe.ninja, Mobalytics, pobb.in or Solved Exile into one that can be priced piece by piece. Rare items serve as shopping templates.

- Started by Alt+E or the toolbar icon, on the page that holds the build. Nothing is drawn on that page and nothing happens until Import is pressed, and it can be dismissed.
- The question comes from the extension's popup, not the page: a short question and a plain list of variants.
- A build code is read directly; Solved Exile is not needed until something requires it.
- A source already imported is offered as an update, not duplicated.
- Progress is on the source page while it is read, then on the character bar. It can be cancelled at each stage.
- A success clears itself; a failure stays, with "Try again".

**Departure:** nothing on the trade site dims or hides behind an eye. Dimmed covers belong to source pages and Solved Exile, while work runs.

See [Importing a build](behaviour.md#importing-a-build).

## Updates

An update should cost nothing: it takes over open trade pages without reloading them or searching.

- Ready: gold button and "Update Ready" fading over the title bar. Applying: a filling bar over the title bar, then "Updated ✓".
- Nothing stays up to be dismissed.

See [Updates](behaviour.md#updates).

## Toolbar popup

The import question on a page with a build; elsewhere, settings that apply to open tabs, and the current rate. See [Popup window](behaviour.md#popup-window).

## Across saved items, imports and sources

- A saved item's search moves to the current league when its own has ended.
- After an import the new build is the open one, on the trade site.
- "Refresh from source" in a build's "…" menu reads its source page again.

## Menus, pickers and small values

- A "…" menu lies over everything, under its button or over it when there is no room below; opening one changes no other layer. Escape shuts the menu and leaves what it was opened in.
- A price change too small to show is left out; a real move under one percent reads "<1%".
- A long folder name is cut off inside its Register Search button, with the whole label on hover.
