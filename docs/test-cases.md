# Test cases

Manual cases for PoE Trade Helper, run on a PoE 2 trade page. [behaviour.md](behaviour.md) says what each feature does; these cases say how to check it. `node test/logic-test.js` and `node test/wiring-test.js` run first; they do not draw the panel.

A case passes only when it is run with more rows than the panel can show, and the whole panel is then looked at: header, tabs and close controls intact, nothing drawn over anything it should not be.

## How to run

- A case marked **All tabs** is run on Bookmarks, Saved and Builds. **B/S** means Bookmarks and Saved.
- Use a long list (more than a screen) and a short one for every scrolling and folding case: dozens of searches in a folder, several shut folders under it, many saved items. After each add or delete, check the layout again without scrolling first.
- The tests do not draw: after any change to a drawing script, open all three tabs and watch the console.
- Run color cases with no palette, a solid palette, a gradient palette, a red palette and a light palette. `test/color-audit.js`, pasted in the console, lists surfaces left on a default color.
- Watch every animation from start to end, and again when it is pressed twice quickly.
- A case passes only if what is drawn matches what is selected; a control showing as present is not enough, so press it and check the result.
- After any Solved Exile update, run the Solved Exile cases to the end, not only up to the buttons: import two versions, switch builds and read gear, each once with unsaved changes in the open build. A step counts only when its result is seen in Solved Exile.

## 1. Design rules (every new control is checked against these)

| ID | Where | Steps | Expected |
|---|---|---|---|
| D01 | All tabs | Open and shut a folder, sub-folder, saved folder, item, tray, equipment, saved items section and foot menu | All use the same motion: content grows from under its title and rolls back into it. No flicker, hitch, reversal, jump or overlap with what moves beside it |
| D02 | All tabs | Compare the "…", "+" and fold-all buttons on every folder and shut bar | Same size (30×26), same flat style |
| D03 | All tabs | Compare the Register, Search item, rerun, action row, New sub-folder and New folder buttons | One solid fill in the folder color; no gradient on the buttons; no extra background box behind a row of them |
| D04 | All tabs | Look at every label inside a button | Vertically and horizontally centered; no extra padding above or below the row |
| D05 | All tabs | Look at each folder with its contents open | One solid piece with an edge and shadow; contents sit inside it on a darker ground; corners rounded at the foot; nothing appears to float on the page |
| D06 | All tabs | Compare widths of folders, the saved items section, the Open Equipment bar and the tray | The same |
| D07 | All tabs | Look at sub-folders | Slightly inset inside their folder |
| D08 | All tabs | Look at neighboring items and bars | A clear separation between each; shut bars carry a 4px band of the folder color on the left |
| D09 | All tabs | Open an item | No stray line down either side; the frame goes all round the item and follows the fill (one color when solid) |
| D10 | All tabs | Put a pale or same-hue name on a colored bar | Readable: the name has a dark outline |
| D11 | All tabs | Show a chat bubble while a menu or popout is open | The bubble sits where it covers neither (from the recycle bin, under the whole box); it leaves by itself |
| D12 | All tabs | Open a popout or menu, then look for headings and close buttons | Same header layout; no button looks hovered while it is not |
| D13 | All tabs | Hover any control with a tooltip | Tooltip is opaque and readable, and goes on press |
| D14 | All tabs | Ask for a confirmation from a menu and from inside a popout | Same question bubble, above everything, with a button named for the action; Ctrl+click skips it |
| D15 | All tabs | Right-click a folder, sub-folder, search, saved item, saved folder and nameplate | The "…" menu opens at the pointer; Shift+right-click keeps the browser menu |
| D16 | All tabs | Open each menu that can rename or edit | The rename or edit entry is first; in a build's menus, opening it on Solved Exile follows the edit entries |
| D17 | All tabs | Open each menu where an action is unavailable (unlinked search, item with no saved search, empty build list) | The entry is there, grayed; none is hidden. An item's card shows its bookmark button grayed too |
| D18 | All tabs | Press each button that opens a box beside the panel (Link to a build, Link a folder, Switch build, Add to bookmarks), then press it again | Opens beside the panel level with the control; the second press closes it |
| D19 | All tabs | Set a palette font, then raise a notice and a tooltip and open Compare | Notice, tooltip, compare title and window use that font |
| D20 | All tabs and boxes | Fill a folder, a saved folder, the recycle bin, a build list and a text box past their height, in Chrome and Firefox | A slim thumb with no arrows or track; no bar on the panel's list |

## 2. Panel, title bar, tabs

| ID | Where | Steps | Expected |
|---|---|---|---|
| P01 | All tabs | Load a trade page with results | Panel on the right, page narrowed; the site's account controls and language flags end at the panel edge |
| P02 | All tabs | Press the chevron, reload | Hidden or shown state is kept |
| P03 | Title bar | Read the buttons left to right | Rate limit, exchange rates, mods, then palette, update, recycle bin |
| P16 | B/S | On Saved and on Bookmarks, open a build folder long enough to scroll, and scroll it | The last button (new sub-folder, Register) stays at the foot on the list's own ground, with the same gap above the drawer lip |
| P17 | Palette box | Pick Modern, Exile, then Regal in the palette box, and look at the title | The title is in a different font for each; a fresh install shows Modern |
| P18 | Palette box | Press an Apply to all button, then pick another color or font | The undo arrow is replaced by the button again |
| P08 | Trade results | With a custom palette picked, look at a price's converted value | Grey text in a grey box, unchanged by the palette |
| P04 | All tabs | Switch tabs after scrolling each | Each returns to its place; pinned titles and the foot menu sit correctly, with no leftover gap |
| P05 | All tabs | Select each tab with a gradient palette | The selected tab shows the whole gradient |
| P06 | All tabs | Open another search, then a new browser tab | Same tab after a new search; Bookmarks in a new browser tab |
| P07 | All tabs | Press M | Mod details show or hide on every result; remembered |
| P10 | All tabs | Open a trade search whose modifiers wrap and press the arrow at its top right | The pop-out widens until each modifier takes one line; the side panel does not change; the arrow becomes a two-bar mark, lit; on a build with a dark color the lit marks of the arrow and pin stay readable |
| P11 | All tabs | With it widened, open another item's search, reload, open one again, then press the mark | Each search opens widened to its own modifiers, also after the reload; the press returns the normal width, which is kept too |
| P12 | All tabs | At a width that wraps a modifier in the trade search, look at the checkboxes | Each sits halfway down its row; a ticked one is filled with a tick and an empty one is plain |
| P13 | All tabs | Open a trade search with some modifiers ticked, then tick another | Ticked rows are plainly shaded apart from unticked ones; a sheen crosses each ticked row once on opening, and the row just ticked |
| P14 | All tabs | Look at the right and left edges in the trade search | The + button, the modifier rows, Search trade and the close button end on one line, and the title, chips, Reset and rows start on one |
| P15 | All tabs | Press a modifier row, a chip, a folder title and an item card quickly several times; then select the text in a number box | Nothing is highlighted and no browser popup comes up; the box's text still selects |

## 3. Scrolling and docked titles

| ID | Where | Steps | Expected |
|---|---|---|---|
| S01 | All tabs | Scroll a few notches down and up in a long list, then stop | The next item or title comes to the top, under the pinned titles by the same gap every time |
| S02 | All tabs | Stop between two items; scroll one notch | The list only moves on in the direction scrolled; it never pulls back |
| S03 | All tabs | Scroll to the end with the last item open | It can come to the top like the others |
| S04 | All tabs | Scroll inside an item taller than the view | It can be read through |
| S05 | All tabs | Scroll a folder title past the top and bottom | Docks at that edge, at most three; drawn inside its folder's frame, attached to its items, with no fold arrow on docked saved item or group titles; in a long list of shut folders none rests hidden under the three docked at the foot |
| S05a | Bookmarks | With more folders than fit, look at the last title docked at the foot, then scroll down | It says "+N more" for the titles below it; the number falls and goes as they come up; its link button stays beside its name |
| S06 | All tabs | Press a docked title | Scrolls to the folder and opens it |
| S07 | All tabs | Shut a parent folder whose child was docked | No title of the hidden child stays docked |
| S08 | B/S | With folders that were never pressed, scroll until one shows only its title | It shuts, then docks if the title cannot show in full; on Builds nothing shuts by scrolling |
| S09 | B/S | Scroll about two notches past the end | The topmost open folder in view shuts and the next opens, in one movement, with its sub-folders open |
| S10 | B/S | Scroll past the top | The reverse; a Saved folder that a step shut comes back with its items in it |
| S11 | B/S | Scroll hard several times in quick succession, with uneven wheel input | No folder is skipped; further wheel input waits for the step plus half a second |
| S12 | All tabs | Open a folder near the bottom by its title | It scrolls into view and stays open |
| S15 | All tabs | Open a folder by hand; scroll slowly until only its title shows, then past it and back, up and down; open one of its searches and do it again | It stays open throughout, while folders not opened by hand fold and reopen around it |
| S16 | Saved | Pull out the build's items, with one folder open and the last one shut; scroll slowly down past the open one | The list carries on down; it is never thrown back to the top |
| S17 | B/S | Scroll a list, go to another tab and come back; do it again with the tray out; then press "Show saved items" from Bookmarks | Each returns to its place with the tray folded; the button arrives at the top with the tray open |
| S13 | All tabs | Scroll up and down past cards near the edges | No fade or shadow covers an item's content or socket icons |
| S14 | All tabs | Scroll with a title pinned or docked at the top or the bottom edge | The fade at that edge stays inside the box's frame; the side borders run unbroken to the title |
| S14a | Builds | Pick items whose details are short and long, so the folders pile at the foot with a gap above them | No shadow band hangs in the gap; it shows only where a box carries on under the foot |

## 4. Tray under the nameplate (Bookmarks and Saved)

| ID | Where | Steps | Expected |
|---|---|---|---|
| T01 | B/S | Look at the shut tray | Count bar as wide as the folder cards, attached to the nameplate, an upside-down folder title: the build's folder color, else the extension's, else charcoal |
| T06 | B/S/Builds | With the default colors, pick a folder color on the portrait, then clear it; then pick an extension folder color | The count and equipment bars follow each in that order of precedence, and return to charcoal |
| T02 | B/S | Hover the bar or nameplate, then move away | Arrow only while hovered and shut; no arrow when open |
| T03 | B/S | Press the bar, then the grip | Slides out and back; open, a slim lip with a grip stays in view; no gap above the folder |
| T04 | B/S | With "No Items", press the nameplate's name; wait; press twice | The bar comes out, then slides back; the second press puts it away at once; it never stays |
| T05 | All tabs | Press between and beside the buttons under a nameplate | Nothing folds or unfolds |
| T07 | B/S | Expand a long list from the portrait or bar and collapse it | Bar and list move together without crossing |

## 5. Builds tab

| ID | Steps | Expected |
|---|---|---|
| B01 | Press the nameplate's name; press the portrait | The name folds or unfolds the equipment; the portrait opens the character box |
| B02 | Fold the equipment into "Open Equipment" and back, by bar, strip and hard scroll | It slides away and back, the bar moving in the same motion, exactly as the tray does |
| B23 | Scroll the Builds tab to its foot and close the open item there | The list travels back in step with the item closing; nothing snaps afterwards |
| B03 | On Builds, scroll hard past the end of an open build again and again, pausing between; then back past the top | One step each time: equipment tucks; then the bookmarks container and Saved items and what is shut in them open; then the other builds rise, the linked folder folded; going up drops the builds, then brings the equipment back while all the steps opened folds in the same movement, leaving what was opened by hand. A container shut by hand is opened by the next step; the wheel over docked titles counts |
| B04 | Fold and open "Saved items (n)" | A folder title with total cost, menu, fold-all and New sub-folder, no color choice, no arrow, no item art; state remembered per build |
| B04a | On a Builds sub-folder, edit it, press fold-all and Compare | Color and icon apply and the icon shows on the title; fold-all opens and shuts its items; Compare opens |
| B05 | Drag the saved items section above and below the equipment | Order kept |
| B06 | Compare a build saved item with the same item on Saved | Same card, menu and buttons |
| B07 | Look at the frame round equipment and saved items | One thin frame, rounded at the foot |
| B08 | Open "Other builds", press outside, press Escape | The list slides up over the build's content, which stays in place behind it; both close it; each entry uses its own build's colors |
| B09 | Switch build from the nameplate on each tab | Builds tab raises the list; other tabs open it beside the panel |
| B10 | Remove this build | Asks first; so does every other removal (unlink a folder, take off a search or item, from each menu, box and drag); saved items and the Solved Exile build remain |
| B11 | Press reload with stale gear, then with no change | "Gear Stale" fades over the portrait and name once; the button stays gold; presses pass through it |
| B12 | Watch Solved Exile during a gear read; raise a popup there; press the eye | Page dimmed, progress centred, no clicks through; popup: red border, pointing bubble, it alone takes input, read waits then finishes; eye minimizes and restores; says when it will go back to the trade window; nothing left behind; cancel works |
| B13 | Look at every list of builds (Other builds, "Open another from Solved Exile", Switch build, Link to a build) with a palette set, on builds with and without their own color | Names and level lines read clearly on every row's fill; each row shows a portrait, level and class; the class holds the class name alone, with no label from the Solved Exile list (such as "Currently open") run into it |
| B14 | Press "Open another from Solved Exile" in Other builds and in Switch build | A box opens beside the panel listing only builds not already in the panel; choosing one opens it and closes the box; the foot menu never lists Solved Exile's builds |
| B15 | With the build folder long and other folders after it, expand it and do not scroll | The other folders' titles are docked at the foot as soon as it has opened, the build folder's lip stands above them, never below or under them |
| B16 | Open a build folder, and an ordinary one, holding more searches than the view, with and without an open sub-folder | One scroll inside the folder, searches and sub-folders together, at their usual height; the title above it and Register Search at its foot stay put; nothing changes for a short folder |
| B18 | Wheel over that folder to the end of its list and on; then one more hard scroll | The list scrolls first and the same flick stops at its end; only the next hard scroll steps |
| B19 | Under that folder keep two or more shut folders. Look before scrolling, after a tab change and back, then scroll the panel gently down and back | Shut, they are stacked as soon as they are drawn: every one behind the front card, which is whole and unobscured, with a quarter of the next name and thin edges; they spread front first only with scrolling and stack again; no flicker |
| B20 | With the long folder at the end of its scroll, or part way, open a shut sub-folder by its title | The folder scrolls until the sub-folder's contents show |
| B21 | In that folder add a search, delete one, rename one, drag one to a new place, open a menu near the list's edge | The list keeps its place, a new search shows at its end, menus are not cut off |
| B22 | Keep the pointer and the panel still on any of these layouts | Nothing moves or repaints |
| B17 | At the foot of a long folder press Register Search; also edit its last search | The whole form, with its buttons, scrolls into view; nothing covers it |
| B24 | Alt+E on a guide; the same with the toolbar icon | The question opens in the toolbar popup with an X, Select all and a plain list; nothing is drawn on the page. Tick two versions, Import: the popup closes, the guide page dims with the stage centered, a bar and Cancel; the eye sets it aside; both builds appear on the Builds tab with gear and pictures; Solved Exile is not opened or changed |
| B25 | Import two versions with a build already open; dismiss the bubble; press the load build button during and after | It spins and glows; the box shows progress; at the end it lists the result or the error, and the button stays gold or red until Dismiss after a failure, while a success clears itself. The update button does not change |
| B26 | On a code-imported build never loaded, press "Add to Solved Exile" | Solved Exile gets the build (open build saved first); its tab comes forward, covered with the step and a sweeping bar, then reads "Added"; back on the trade page the button has become re-read |
| B27 | "Open build on Solved Exile", or add a saved item, on such a build | It loads first, once; a second use makes no second copy |
| B28 | Result box of an import | Its tail points at the load build button |
| B46 | Import with no build on the panel | The progress box sits under the tabs with Cancel; nothing is dimmed; a success leaves no box, a failure stays with Dismiss |
| B48 | Alt+E on a guide and press the X; again and click outside the popup; then Alt+E on an unsupported page | Nothing is imported either time; the last shows the settings, which name the pages that work |
| B49 | Press Cancel on the guide page's cover: while reading, and while sending | "Import cancelled."; nothing further appears on the page; no build is added after it; Alt+E works again at once |
| B50 | Press Cancel in the load build button's box during a two-build import, during the second | The first is kept and the box says 1 of 2, then cancelled; on a single import the progress goes and nothing is added |
| B51 | Press Cancel on Solved Exile's cover during a gear read, with and without a popup up | The read ends within a step, the view is put back, no error is left on the build; the eye still minimizes |
| B152 | Press the update button while an import runs | It says an import is running and does not reload |
| B29 | Any import that stops | The box offers Try again (only the unfinished builds, no return to the guide) and Dismiss. The heading counts the builds already in, and reads "Build not loaded" only when none are |
| B30 | Press OK or Dismiss on the result box, then reload the page | The box does not come back |
| B31 | Open "Open another from Solved Exile" after adding a code-imported build | Its copy is not listed |
| B32 | Delete a code-imported build's copy in Solved Exile, then re-read its gear | Says it was deleted; the button becomes "Add to Solved Exile", which puts it back |
| B33 | Delete a Solved Exile build that is on the panel, then re-read its gear | Says it is gone and offers Remove from Trade Helper (asks first), Open Solved Exile, Dismiss |
| B34 | Alt+E on an open Solved Exile build; then switch to another build there and press it again | The question opens in the toolbar popup and names the build in Solved Exile's title bar each time; Import makes that build the open one, with its gear. One never saved there is named in a message asking to save it first. The open trade tab comes forward on the Builds tab with its search unchanged; with none open, a new one opens |
| B35 | Rename a linked build in Solved Exile, then "Open build on Solved Exile" from the panel | The nameplate and links take the new name |
| B36 | Delete a build there, then add an item to it | The message offers Remove from Trade Helper, not Retry |
| B37 | Link an item already sent to that build's stash again | "Already sent" notice with Send again |
| B38 | Remove a build, then restore from the bin a folder that was linked to it | The build does not come back |
| B39 | Reload the extension and press a panel button on the open page | "Refresh page" notice; the page's own buttons still work |
| B40 | Remove a build with a second trade tab open | It leaves that tab's list too |
| B41 | Rerun the search of an item saved in a league that has ended | It opens in the current league; one saved in a running league opens there |
| B42 | Delete the open build in Solved Exile, leave it on screen, add an item to it | Reported as gone; nothing is added or saved |
| B43 | Rename one build and delete another there, then open "Link to a build" and "Open another" | Both lists correct themselves; the new name shows everywhere; imported builds are listed |
| B44 | Remove a build while a gear slot's card is showing | No card is left following the mouse |
| B45 | "Search item" on a saved item in a sub-folder | No second card appears |
| B47 | Alt+E on pobb.in/RBRj0TK7tAk9, tick both | "Default" and "Tankier" are listed, Tankier ticked; two builds arrive, each with its own gear and tree |
| B52 | Finish an import, then remove that build | The finished box is gone within five seconds; nothing covers the panel |
| B53 | Import from pobb.in, then press the source button beside the portrait | It carries the pobb.in icon and opens that paste |
| B54 | Import a build with magic flasks, charms and a magic jewel | Each shows its base's picture |
| B55 | Import a build holding a rune, idol or soul core with no market price | Its socket shows its picture |
| B56 | Reload the extension with an imported build that is missing pictures | They are filled in without importing again |
| B57 | On an imported build, hover and then click every socket | Both show the name, picture and effects; the click card shows a price where poe.ninja has one |
| B58 | Open the trade search of a rare item on an imported build and press the category chip | It names the item's base, not a modifier |
| B59 | Look up a Lesser rune | It is not priced as the plain one |
| B60 | Alt+E on a page already imported | It says so and the button reads Update |
| B61 | Alt+E on a guide with some variants imported | Those say "(imported)"; the button reads Update while one is ticked |
| B62 | "Refresh from source" with the page unchanged | A notice says no change; nothing is added to Saved |
| B63 | Update or refresh after items changed | The old items are in Saved under the build, once, with mods and sockets |
| B64 | Refresh a version the page no longer has, and the author's code once a guide with several versions has dropped it | An error; the build is unchanged |
| B65 | A build's "…" menu where there is no source page | "Refresh from source" is greyed |
| B66 | Refresh a build whose source page is gone or offline | The bubble points at the "…" it was chosen from and offers Try again |
| B67 | Choose a menu entry that answers with a notice | The notice points at the menu's button |
| B68 | Any bubble, in each palette, above and below its control | Dark fill, colored border and matching tail; only errors are red |
| B69 | With more builds than fit, scroll past the end until Other builds rises, then scroll through it | The header, tabs and close button are never covered or drawn over; scrolling back up lowers the list |
| B70 | With more folders than fit, scroll to every position, with three titles docked | No title covers a row still in view; every scrolled-past title docks |
| B71 | Open a "…" menu low in a scrolled list, on each tab | It lies over everything, fully on screen; no other bar or drawer is drawn over; Escape shuts it |
| B72 | A very long folder name | Register Search stays inside the panel, cut off, with the whole label on hover |
| B73 | Pick a slot, then hover it and other slots | Each shows its card |
| B74 | Craft of Exile on a picked item from a poe.ninja, pobb.in and Mobalytics build, one with a hybrid modifier | Every modifier arrives, as prefix or suffix |
| B75 | Import a build, then one with several variants | The character bar shows Loading New Build, the step, time left and Cancel over a sweeping gradient (no filling bar), until everything is in; no old details; bar buttons, Other builds and Update greyed; no build counts |
| B82 | Start a load on the Bookmarks and Saved tabs; cancel one partway | The same cover on each; after Cancel the result box offers a way on |
| B81 | Read a build's gear again | Its portrait dims and pulses; the equipment stays |
| B80 | Craft of Exile on Compare's equipped column and on a pasted item (copied plain, then with Ctrl+Alt+C) | Offered on both; the plain copy says to copy with Ctrl+Alt+C |
| B83 | Hover an empty socket, a filled one and a slot, under each font choice | The empty socket has a small tooltip that fits its words; all take the chosen font |
| B84 | Items with 1 to 6 sockets on a body armour, a helmet, gloves and a saved item | All squares stay inside the picture, in one column up to two and two columns after; the slot can still be pressed |
| B76 | Focus a text box in a box beside the panel | A thin gold ring, no white |
| B77 | Item Details for a rare with a rune line that repeats a modifier's words | The rune line is left out and the modifier with the same words stays; no socket icons in the card; prefixes and suffixes are grouped, with P and S codes and no headings |
| B78 | Item Details for items from poe.ninja, pobb.in and Mobalytics builds | Grouped where the code says so; no empty headings |
| B79 | Open an item or form low in a long list with titles docked | All of it is in view, clear of docked titles and trays |
| B85 | All tabs, and every box: Look at folders, portraits, sockets and slots that have no picture | Nothing is drawn: no "?", letter, empty frame or gap where an icon would be |
| B86 | Gear, saved items: Fill sockets with a rune, idol, soul core and Abyss eye; leave one empty; hover and press; change palette and build colors | Each kind has Solved Exile's color; hover and press show their own outline; no color setting changes them |
| B87 | Open a trade search from a gear slot with a build colored unlike the palette; look at every folder, tray and box under the build | All of them wear the build's colors, sub-folders included; no dark box inside a section that nothing else has |
| B88 | Item Details of code-built gear, a unique with variants among them | Quality, defences, level and item level where the code gives them; ranges after figures; U on unique lines; only the chosen variant's lines |
| B89 | Open a gear slot's search on a build imported from a code, on an armour piece with energy shield, armour or evasion | The search offers that defence as a filter, as it does for a build read from Solved Exile |
| B90 | Open a gear slot's search for a two-handed mace (maul, greathammer, greatclub) from a fresh import | The category is two-hand mace |
| B91 | Press Craft of Exile on a rare piece of a Solved Exile build, then add that piece to the stash | Craft of Exile gets prefixes, suffixes and quality; Solved Exile gets its own copy text and calculates every line |
| B92 | Link a second-set weapon to a sub-folder, on a Solved Exile build and on a code build | Both read "Weapon 1 (set II)" |
| B93 | Change the page Solved Exile draws its item rows with, then read gear | Equipment is found from the row's own test id |
| B94 | Add to a build's stash: a trade result with rune and desecrated lines, a catalyzed ring from a code build, and a pasted item | Solved Exile shows every line as the source has it, none "not calculated", and keeps desecrated, fractured and crafted marks |
| B95 | Hover a gear slot, then press it: a rare and a unique | The hover card and Item Details read the same: header, groups set apart without headings, P and S codes or marks at the right, ranges at the left |
| B110 | Item Details and the hover card of a unique with a range at the left | Every modifier line is centered on the same axis as the name, the properties and Corrupted, and each modifier stands apart from the next on black |
| B111 | B/S: Open the details of build items with quality, a rune, a fractured, a desecrated and a crafted modifier, and of a corrupted item | Labels grey; figures white, blue where raised; rune, enchantment and crafted lines pale blue; fractured gold; desecrated green; Corrupted red; no line in the red Solved Exile gives what it can't calculate |
| B112 | Search from a slot's pop out, then press the same slot, and again | The search comes back with the same ticks and numbers, then folds; Item Details stays |
| B113 | All tabs: Search from a saved or pasted item's pop out, then press its trade button or Search item, and again | The first press brings the search back with the same ticks and numbers; the next closes it; the button lights only while it shows |
| B114 | Open the search of gloves with "reduced Attack Speed" and search | The ordinary attack speed stat is asked, not the local one, with a minimum of the negative figure, and there are results |
| B115 | B/S: Open the search of an item with a "reduced" modifier that helps, such as ailment duration on you | The trade query asks a maximum of the negative figure |
| B116 | All tabs: Show one rare with implicit, prefix, suffix, a rune and Corrupted in Item Details, its hover card, a saved card, a pasted item and Compare | Each has the same groups with no headings, a band for each modifier, ranges at the left, P and S codes at the right and Corrupted under them; none lists the rune's line; socket squares still open their price |
| B117 | B/S: Open the search of a rare body armour with an armour rune | No row and no total counts the rune; Armour is asked without it and says so; Sockets is offered unlit |
| B118 | Pasted: Change ticks and numbers on a pasted item's search, close the box, search, reload the page | The search returns as it was set; Reset restores the defaults; a new paste starts fresh |
| B119 | Pasted: Save a pasted item, to Saved and, pasted again, by Link to a build | Each time the pasted view closes and a bubble on the Saved tab says it was saved |
| B120 | Pasted: Paste an item with a rune and an empty socket, and one with no sockets; press the rune; then look at the same item saved | The pasted one has a framed Sockets row under the card with a square for each socket and none on the picture; the rune's card opens under the row; the one without sockets has no row; the saved card has its squares on the picture |
| B121 | Pasted/S: Paste a plain Ctrl+C rare and a unique, then save the rare and open Compare | No headings anywhere; the rare's modifiers read P or S with the tier where known, one past every tier reads the side alone; the unique's read U |
| B122 | Open Item Details for a guide-import rare helmet or boots that states no defences | Prefixes and suffixes are apart and each modifier reads P or S with its tier, a hybrid's two lines under one code with its range at the left |
| B123 | Open a rare ring or amulet with catalyst quality from a read of Solved Exile | A raised modifier reads the tier of its figure before quality and shows no range |
| B124 | All tabs: Show a rare whose rows have no range, in Item Details, a saved card and Compare | The code columns narrow and no line wraps while there is room beside it |
| B125 | All tabs: Show a rare with a crafted modifier | It reads P or S with its tier, in the crafted color |
| B126 | On an imported rare with a fractured "Grants Skill" line, open its search | The line is offered as a fractured modifier and nothing is reported as having no filter |
| B127 | Just after a reload, open Item Details for an imported armour that states no defenses | The codes appear on the open card without closing and reopening it |
| B96 | Item Details of a rare with a hybrid modifier, a crafted one and a negative roll, from a pobb.in build and from a Solved Exile one | Each affix's range (left) and tier (right) is PoEDB's for the piece's class; a line two modifiers could have made has none; uniques keep their own text's ranges; negative figures keep one minus sign |
| B97 | Read gear from Solved Exile for a build it imported from a code | No "Base Type Id" or repeated figure rows; real implicits stay implicits in the trade search |
| B98 | Press a slot whose item has two modifiers that read alike, such as an implicit and an explicit to Dexterity | Each filter in the trade search holds its own modifier's value, and on a unique its own slider range |
| B99 | Press a slot holding a Twice Corrupted item | The trade search's chip starts at Corrupted if something on it can only have come from that, as in K57, else at Corrupted or not; never Not corrupted |
| B100 | Saved: Search a saved item whose text states tiers (saved from trade, or pasted with Ctrl+Alt+C) | Its modifier filters carry those tier badges, without waiting on PoEDB; an item filed from a build shows none there |
| B101 | Press a slot holding a magic item read from Solved Exile, such as a charm, or search a pasted magic item | The base type in the search is the item's base, not its whole name |
| B102 | Saved: Compare an equipped or build-filed rare item | Its affixes carry prefix and suffix codes and roll bars from PoEDB; a line whose tier is not known shows P or S alone |
| B103 | B/S: With no rate limit room, press a gear card's search, then close the card or switch tabs; again, then edit a filter during the countdown | Closed: the search is canceled and a bubble says so. Edited: the changed search runs |
| B104 | Saved: Search a pasted item, then save it; search a saved pasted item and a build-filed item from their cards | Each takes the cheapest match as its price; the totals include it |
| B105 | B/S: With priced items on a build, some in Saved folders, compare the build's Total Cost on Saved and Builds; Clear price history for these items | Same total on both; clearing also clears the total's trend |
| B106 | B: Link a folder to a build, register a search to one of its sub-folders only and price it; then Clear price history for this folder | The folder title and the build bar show that price as Total Cost, not N/A; clearing empties both and the sub-folder search price |
| B108 | B/S: Press Craft of Exile on a corrupted rare with a corruption enchantment, runes and sockets, and on an amulet with an anointment | The question for the corrupted one says it goes without its corruption; Craft of Exile takes both, craftable, with no enchantment, rune or socket |
| B109 | B/S: Open the search of Megalomaniac, Prism of Belief, Mageblood, a unique whose modifiers are all fixed, a corrupted unique with a requirement and a Fallen Formation | Only modifiers that roll within a range start ticked, those the same on every copy unticked however high they rolled (Fallen Formation's Spirit among them), none under Hidden; granted skills are under Hidden; runes are not listed; the skill level asks for at least the item's level; Prism of Belief and Megalomaniac do not ask for Not corrupted; the requirement line has no number; the corrupted unique's fixed values fill both minimum and maximum with its own numbers |
| B128 | B: Open the search of a rare weapon with physical and elemental damage, one with physical only, and a unique weapon | Damage per Second is ticked with its minimum on the first, with a physical and an elemental row; the one-kind weapon ticks that kind's DPS; the unique's rows are unticked; every modifier is listed; a search returns items at or above the minimum |
| B163 | B: On a ring with "Adds … Cold damage to Attacks", press Any, search, reload and open it again; press Cold | Results carry the modifier in any of the three elements at the same minimum; Any is still lit after the reload; Cold returns to cold alone |
| B129 | B: On a weapon with two elements, press one element's button, search, then right-click it | The row shows that element's damage a second; results add no other element; the right-click empties both bounds; a pasted item keeps the choice after a reload; ticking the other element's modifier returns to any element, and pressing an element unticks it |
| B132 | B: Open the search of every item on a full build, one after another, including items with elemental resistances | Each lists its rows; none says the filters couldn't be read |
| B130 | B: Import a build whose code has a rare and a unique martial weapon; open each, file one to Saved and compare it | Item Details lists physical and elemental damage, crit and attacks per second matching the game's figures; the saved card and Compare's equipped column show the same |
| B131 | B: Untick everything on an equipped item's search and run it | A line says no price is recorded, and the item's price badge does not change |
| B107 | B: Press "Add to Solved Exile" (on Bookmarks too, and after Refresh from source) with a code Solved Exile turns down | Within seconds the reason stays under the nameplate with Try again and Dismiss, the button is marked, no second copy is recorded, and the build still works |
| B133 | Read gear from Solved Exile for a build with runes and soul cores, then press each filled socket | Each card's effect is PoEDB's wording; a socketable PoEDB doesn't list shows Solved Exile's |
| B134 | All tabs: With a trade page open, turn the extension off on the extensions page and watch the page's console for a minute | The recycle bin's count logs no "Extension context invalidated" error |
| B135 | B/S: With gear and a saved item kept that show "()" after an allocation line, reload the extension and open both cards | Neither shows "()" |
| B136 | Import a Mobalytics guide whose uniques and jewels give ranges; open their Item Details and searches | Each such line keeps its range, at the left of its row, and a unique's has a slider |
| B137 | B/S: Open the search of a Megalomaniac, of an instilled amulet and of a jewel that allocates a passive | Only the amulet's allocation lists emotions and a cost to instil; both Megalomaniac rows start ticked |
| B138 | Link a folder to the open build, save an item to it, fold the equipment, then open an item's details | The bookmarks container sits above Saved items, both open; with details up they stack above Other builds, a first press spreading them and a second opening one; Saved items is absent while empty |
| B139 | Press "Search trade" in the pop-out, then Register Search in the bookmarks container | The search lands in the build's folder; the pop-out offers no register button; the view does not move; a long list scrolls inside the container with Register Search pinned |
| B140 | With results on the page, switch between Builds and another tab; on Builds, save a new listing, one already saved and one on another build | The disk reads "Save to build" and names the build, with no reload; nothing goes to Solved Exile; the item on another build asks before moving |
| B141 | With a trade search open, press, scroll (wheel, scrollbar, Page Down) and type on the trade site, pinned and unpinned; then pick another item. Scroll the panel, the search and a floating box too | The search folds into its button each time the site is used; pinned, it opens with the next item; scrolling anything of the extension's leaves it open |
| B142 | Give two builds folders and switch between them | The folder of the build not open is listed on Bookmarks with a thin gold border |
| B143 | Open the search of a unique with a "reduced" line that rolls; drag its slider, type past the bar's end, turn the wheel | The slider drags the maximum; a wheel notch never pulls the typed number back the other way |
| B144 | Show a unique with fixed modifiers, corrupted and not, in Item Details, hover, a saved card, a pasted item and Compare | Each fixed modifier shows PoEDB's figure at the left, so a scaled value stands out; granted skills and enchantment rows show none |
| B145 | With one folder linked and priced, and priced saved items, read the totals on Bookmarks, Saved and Builds | The nameplate shows the folder's total on Bookmarks and Builds and the items' on Saved; "Saved items" on Builds shows the items' |
| B146 | "Open build on Solved Exile", "Add to Solved Exile" and "New Solved Exile build", and each again when it fails (signed out, or unsaved changes) | Solved Exile comes forward under a cover with the step and a sweeping bar, then says "Opened", "Added" or "New build ready"; a failure stays there with Try again or Save and open, and a retry that works updates the trade page |
| B147 | Cause a bubble (a done notice, then an error) while the trade tab is hidden, wait, then return to it | Each shows when the tab is seen, then goes as usual |
| B148 | With a folder linked and Item Details open, scroll the list to its foot, press the shut folder title there, then wheel over it | The list does not jump to the top; the folder opens, stays open, comes into view and scrolls |
| B149 | Let scrolling shut a folder (on each tab), then press its title once | It opens at the first press |
| B150 | On items with no saved search, press the corner of a gear, flask, charm and jewel box, reload, then change what a marked slot holds; right-click each | Each takes a green check and a greenish veil without opening the item and keeps it after the reload; the new item starts unmarked; socket squares have no corner. Pointing at an item or opening it shows it plainly. A right-click switches done on and off, opening neither the item nor a menu; with Shift the browser's menu opens |
| B153 | With an item open so the build's folder runs under "Other builds", run a search, scroll the folder's own list part way, then press Register and save | Register stands at the folder's top with nothing showing above it; the form opens there in view; the panel does not move; a bubble says it was saved, and the search is last in the folder |
| B154 | With Register at the top, open a sub-folder in the folder, then press the sub-folder's own Register | The sub-folder's title shows clear of the Register row; its form opens at the sub-folder's foot |
| B155 | Open the search of a Silks of Veneration, and of a rare item whose base has one fixed implicit | The line without a figure is listed, unticked, at 100 in both boxes; the implicit fills both boxes with its figure; a base with a range fills only Min |
| B156 | Cancel a build while Solved Exile is opening it | Nothing says it was opened; the panel shows what is open there now |
| B157 | Ungroup a hand-made Saved folder; then delete one and restore it | Ungroup leaves the empty folder; the deleted one comes back with its items |
| B158 | On an equipped and on a saved item change a tick, a number, a chip and Mods; close the search, open another item's, come back, reload; then press Reset, close and open it. Change a pasted item's search, then save it | Each item's search opens as it was left and the other item's is untouched; after Reset it opens with the defaults; the saved copy of the pasted item opens as it was set |
| B159 | Press Link a folder on a build while another build has a folder; press that folder, Cancel, then again and Move | It is listed under "Linked to other builds" with that build's name; the question names both builds; Cancel changes nothing; Move brings it to this build with its searches |
| B160 | Search an item with fractured, desecrated or crafted modifiers, then open the site's filters | One list with each modifier once, by its plain name; results include items carrying it of any kind; "# to Spirit" alone makes a group of two |
| B161 | Move a folder whose sub-folder holds a saved item to another build | The question says how many saved items go with it; they are on the new build, in the same sub-folder; the old build's other items stay |
| B162 | Open a bookmark and a saved item's search from a page in a league that has ended | Both open in the running league, hardcore in hardcore; one fixed to a league keeps it |
| B151 | Rest the pointer on a trade result's disk button before and after saving, and on its person button while it sends | One box each time, the extension's, with the current wording ("Save to build: <build>", then "On <build>"); no browser tooltip appears over it |
## 6. Folders, sub-folders, saved folders

| ID | Where | Steps | Expected |
|---|---|---|---|
| F01 | B/S | Press New folder (Bookmarks, then Saved) and New sub-folder; enter a name | A bubble "Enter a Folder Name" points at the name field and covers no button. Once the name is taken the box or field closes, the new folder is open and in view and the others are shut; on Saved it stays with one item or none. Renaming an existing folder leaves its box open |
| F03 | Saved | On Saved, drag a folder by its title above another, reload; drag one out of the panel; press Ctrl+Z; click a title | The order is kept; dragging out deletes like "Delete folder" and undo brings it back; Ungrouped never moves; a click still folds |
| F02 | B/S | Reload after shutting and opening folders | State kept |
| F17 | All tabs | Hard scroll onto a folder with sub-folders | Sub-folders are open |
| F04 | B/S | Open the Register button's folder contexts | Names its destination: sub-folder name, "Lv N Class build", or "… folder" |
| F05 | B/S | Make a sub-folder; link, change and remove a worn piece | Shows on both tabs; art in the title, floating without a box |
| F06 | Saved | Drag an item onto a sub-folder, then back out | Filed and put on the build, nothing asked or sent to Solved Exile; unfiled |
| F07 | Saved | Look at items in no folder | Listed under "Ungrouped", with the same styling as other folders |
| F08 | All tabs | Look at folder titles with saved items | No item art on titles; each item shows its own art |
| F09 | All tabs | Delete the last item of a hand-made folder | The folder stays |
| F10 | All tabs | Delete folder, holding items from the other game | Folder stays and says so |
| F11 | Saved | Drag a saved folder's title off the panel | The delete cover shows; releasing deletes the folder to the recycle bin |
| F12 | Saved | Edit folder on a hand-made folder and on one that formed by itself; pick color, icon, font | All apply to it and last through a reload; its items wear them; the automatic one becomes kept only once something is changed. Resetting a build folder's colors, and undoing it, leaves the nameplate its own color |
| F13 | Saved | Press fold-all and Compare on a folder title; look for them on Bookmarks folders | Every item opens or shuts; compare opens; Bookmarks folders have neither |
| F14 | Saved | Press New folder | A plain name field on the list, with no icon or color choice |
| F15 | B/S | With fresh storage, open each tab | Folders are open, items shut, trays folded |
| F16 | Bookmarks | Open the Archive from "Folders and backups", reload, then open a new browser tab | Headed "Archive" with "Back to active" and no New folder; the reload stays in it, the new tab does not |
| F-COG | All tabs | Point at each folder icon and character portrait, at the top and foot of the list, then press the flag | A cog flag slides out to the left of that title bar, flush with it and no taller; it goes when the pointer leaves or the list scrolls; pressing it opens the same options as the picture |
| F-STACKTOTAL | B/S | With folders stacked, press a stacked folder's total, then press it again, then press inside the history | The first press only spreads the folders; the second opens the history; pressing in the history leaves the folders spread |
| F-TOTAL0 | Bookmarks, Builds | In a folder with a total, delete every priced search | The folder's and the nameplate's totals show N/A with no arrow, not the old figure; a total under one chaos reads "< 1c" |

## 7. Saved items

| ID | Where | Steps | Expected |
|---|---|---|---|
| I01 | All tabs | Shut an item | One line: art, rarity-colored name, price, "…" |
| I02 | All tabs | Hover a shut name; hover an open name | Seller and listing details; no popup |
| I03 | All tabs | Open the "…" menu and right-click the item | Search item, Copy item, Rerun search, Add to / Remove from the open build, Link to a build, Open in Craft of Exile (when allowed), Add to bookmarks, Delete |
| I04 | All tabs | Open an item with a saved search, not one on a build | Search item with rerun to its right, then the action row |
| I05 | All tabs | Press rerun, in the card and in the menu | The saved search opens with its results |
| I06 | All tabs | Open an item with no saved search | Rerun is present and greyed, in the card and in the menu |
| I07 | All tabs | Press Search item | The trade search popout opens for that item |
| I08 | All tabs | Click an item once, then others; double-click one | Selects and counts in the "N Items Selected" pill; double-click starts no search |
| I09 | Saved | Open "Bulk Delete"; look at every menu and title for a price sort | Delete all and Delete selected only; no price sort anywhere in the panel; no search box; with a long list and open cards the menu and the selection pill stay on screen |
| I10 | Builds; Saved tray | Open an item that is on a build | No button rows; page icon, trade search and anvil (where craftable) in the head, evenly spaced; no way to remove it from the card |
| I16 | All tabs | Click a socket icon, then shut the item | Effect card opens with no tooltips over it, and closes with the item; socketables sit in their sockets on the art |
| I11 | All tabs | Add an item to a build by drag, menu, button and a pasted item's Link to a build | None sends or asks about Solved Exile; the item's Solved Exile button sends it, asking which build for an item on none |
| I12 | Saved | Link to a build | A box beside the panel lists builds with a "Remove from" button for the linked one, which asks |
| I13 | All tabs | Compare several items, hover a ranged roll, click a differing modifier | Each column's head is the item card (rarity color, art, class, properties, sockets); modifier rows stay aligned, shared ones dimmed, ranges on hover, columns sort by the clicked stat |
| I14 | All tabs | Compare two copies of one item | Every shared line is dimmed, with no star and no best-column border, since nothing differs; clicking a ranged line still marks it with the sort arrow |
| I15 | All tabs | Compare pasted or worn items with others, click a ranged modifier | Columns sort by it, matched by kind and wording; a line with no roll range is not clickable |
| S-PAD | Saved, Builds | Open an item with several lines | The last line has clear space above the card's bottom border |

## 8. Pasting an item

| ID | Steps | Expected |
|---|---|---|
| V01 | Copy an item in game, paste on the page | Item replaces the list under one "Copied Item Pasted" tab; its trade search opens |
| V02 | Close it | The list returns as it was, at the same place |
| V03 | Check Saved without pressing any action | Nothing stored |
| V04 | Use Search item, Save (no folder and a folder), Add to build, Bookmark search | Each works; bookmark is greyed until a search has run; either Save or Add to build closes the pasted view |
| V05 | Paste a second item; paste ordinary text | Replaces the first; text pastes as usual |

## 9. Deleting and recycle bin

| ID | Where | Steps | Expected |
|---|---|---|---|
| X01 | All tabs | Delete a search, item, folder, sub-folder and saved folder from their menus | No question; each is tossed into the bin, which flashes |
| X02 | All tabs | Delete several, wait five minutes | Badge counts the last five minutes only |
| X03 | All tabs | Right-click the bin | Badge clears, contents stay, no browser menu |
| X04 | All tabs | Open the bin and restore each kind | Returns to its place; pairs remake, folders merge |
| X05 | All tabs | Delete, then Ctrl+Z with the panel last clicked | Last batch restored; again goes further back |
| X06 | All tabs | Ctrl+Z after clicking the page, inside a text field, or more than five minutes later | Nothing restored |
| X07 | All tabs | Drag an item off the panel and onto the toolbar | The same red cover over the panel; release deletes. Builds are not deleted |
| X08 | All tabs | Remove this build, Remove all from this build, Unlink a folder, Remove a search or item from a build (menu, box, drag), Reset palette, Reset all colors | Each asks first |
| X09 | B/S and Builds | Reset Total Cost trend and Clear price history, from every menu that has them | The same question bubble with "Reset" for the trend and "Clear" for price history |

## 10. Colors, styles, fonts

| ID | Where | Steps | Expected |
|---|---|---|---|
| C01 | All tabs | Set a title-and-tabs color in the palette box | Title, tabs, highlights, bubbles, foot menus and update bar take it |
| C02 | All tabs | Set a folders-and-buttons color | Every folder, sub-folder and button without its own color takes it, including bottom bars, weapon set buttons, gear slots, popouts and floating boxes; no default charcoal left; changed while on Saved, docked saved folder titles change too |
| C03 | All tabs | Set each fill: default, gradient, flipped, solid; pick the second color | What is drawn matches the lit choice on every part the card names |
| C04 | Character box | Change the Nameplate card | Nameplate and its count bar only |
| C05 | Character box | Change "Folders & buttons" | The build's folders, sub-folders, saved items, equipment and buttons; not the nameplate. On a build with no linked folder the card is there too, and colors the equipment, saved items and count bar (also with no items, on Bookmarks and Saved) |
| C16 | Folder link | Link a colored folder to a build with different colors: choose each answer in turn, then Cancel, Escape and a press outside | Folder's: every linked folder, the equipment, saved items and count bar take them. Build's: the folder is repainted. Called off: not linked, nothing repainted |
| C17 | Folder link | Link a folder or a build where only one has colors | Those colors are used, without a question |
| C06 | All tabs | Leave a build and its sub-folders with no color | Nameplate, folders, saved items and equipment follow the palette's folder color and fill, or its title color when it has neither; with no palette they are charcoal. Its color box lights the fill it wears. A sub-folder follows its folder |
| C23 | Character box | With a gradient palette and an uncolored build, pick the default fill for the nameplate | The nameplate drops the gradient and keeps the color |
| C21 | All tabs | Reset all colors, then look at each tab, Compare, an item's search and the Colors box | Charcoal throughout, folder titles in a soft gradient; gold only on what is open, lit or priced, New folder and Search trade |
| C22 | All tabs | Give the folders a color and try each fill; open two folders next to each other, one with a sub-folder | Title, rows and the next folder are told apart at a glance in every fill, solid included; the title keeps the picked color |
| C07 | All tabs | Open each box again | Color, fill and font in use are lit; the fade row fits on one line |
| C08 | Boxes | Hover the red-slash and bronze squares; press "…" in each color row (nameplate, folders, folder editor, palette, Fade to) | Tooltip names the default; each row has one "…", which opens the class colors by class and nothing else; the build's own class shows under its name without it; no color is listed twice below the first row; each row opens and shuts on its own |
| C09 | Boxes | Press each Copy from button (nameplate editor and palette), then change the other card's color, fill and fade | The button stays lit; its card wears the other's look and follows each change, fades drawn alike on both |
| C12 | Boxes | While linked, change the linked card by hand: color, fill, a folder's own box, a sub-folder, a reset, "Match build" on it, linking a folder with other colors | The button goes out; the card keeps what it shows, and the other card no longer drives it |
| C13 | Boxes | While linked, press the lit button; then link again and press the other card's button | The first puts back what the card had; the second turns the link round with nothing changing on screen |
| C14 | Boxes | Apply to all | Sends the title's look to everything, turns into an undo arrow until the box closes; the undo keeps any link as it was |
| C10 | Boxes | Reset arrow; Reset all colors and Undo | Box reset restores only that folder, sub-folder or character and becomes an undo arrow that brings the colors back; reset all asks, then offers Undo; font and background kept |
| C11 | All tabs | Turn on "Match build" on one color card, then the other; then use "Match all to build" | Only that card's section follows: title and tabs the nameplate, folders the build's folders; "Match all to build" turns both on or off and is lit when both are on |
| C18 | All tabs | Drag the Background slider to 0%, to 100% and between, then reload | The panel follows the drag; 0% is a dark ground; the value is kept |
| C19 | All tabs | Trigger rate warning and violation under a red palette | Warning yellow, violation dull red |
| C20 | All tabs | Pick each font at palette, folder, sub-folder and nameplate level | Modern, Exile, Regal; the nearest choice wins; docked floating boxes do not move |
| C15 | Boxes | Type a name, then press outside without saving | The box stays and the field shakes; check and cross save or undo without closing |
| C-PALE | All tabs | Choose a pale palette (Parchment) for title, tabs and folders, then scroll until a title is pinned | Fills are a deeper shade of the pick; folder, search, button and tab lettering is clean and readable, with no dark outline; a pinned title of a colored folder keeps that folder's border |
| C-RESET | All tabs | Set a palette and color a folder, a saved folder and a character; press Reset palette, undo; then Reset all colors, undo. After each, look at what is drawn | Reset palette clears only the palette; Reset all colors clears folders, saved folders and nameplates too; no gradient or color is left behind, and the lit choice in each card matches what is drawn; each undo restores what it took |
| C-NEWFOLDER | Saved | Press New folder, then Cancel; press it again, and once more before naming | No unnamed "New folder" is left behind in either case |
| B-MAKEFOLDER | Builds | Create a folder for a build, or link one, from each place offered | The folder takes the character's color, if set, and portrait, as a folder linked from the Link box does |

## 11. Rate limit

| ID | Steps | Expected |
|---|---|---|
| R00 | On a trade page, press a bookmark, then a rerun, then Ctrl-press one; press Back | No page reload and one search each, with full listings; Ctrl opens a new tab; Back shows the earlier address, results after Search |
| R07 | With the address held back (a router guard that never answers), run three saved searches in a row, then remove the guard and run a fourth | Each price goes to its own bookmark, none to the one opened last before; the address matches each search a second later; the fourth runs as usual |
| R01 | Fill the 5-second window | "Rate warning (5s)" band replaces the title, drains right to left, counts down; no confirmation |
| R02 | Watch the end of the band | Fades before the timer ends; band and title never overlap |
| R03 | Nearly fill a longer window and press a panel search link, then the trade page's Search button; answer each way | "Rate limit risk. Would you like to proceed?" |
| R04 | Receive a penalty | "Rate limit", red, countdown, button shakes once |
| R05 | Click a saved search with no room, then click the countdown | Countdown over the link; click cancels |
| R06 | With several saved items from one search and no room, press one item's rerun button, then "Rerun search" from a shut item's menu | The countdown is visible on the pressed button, then on the shut item's bar; neither opens at once |

## 12. Floating boxes and exchange rates

| ID | Steps | Expected |
|---|---|---|
| W01 | Show both boxes on first use | Exchange rates top left, rate limit docked to its right |
| W02 | Hide the rates with the pair docked, anywhere | Rate limit box takes the spot nearest the window edge; docks again when shown |
| W03 | Hover a box and press the eye | Box is drawn into its title button, which counts down over a draining band; it fades back after 5 seconds, or at once on a press |
| W04 | Lock a box and hover | A faint mark that leaves readings legible; click hides, right-click opens the menu |
| W05 | Drag an unlocked box | Moves; no cover in the way |
| W06 | Right-click a docked pair | Swap positions, Undock, Lock here or Unpin, align ×4, Reset to default, Hide |
| W07 | Swap positions, then drag, reload | The two change sides and stay so |
| W08 | Compare the rate limit box with the clock's hover popup | Box lists search only; popup lists search and fetch |
| W09 | Change font or palette with boxes placed | They keep their position and take the colors |

## 13. Updates and notices

| ID | Steps | Expected |
|---|---|---|
| U01 | Release a new build marker | Update button gold, "Update Ready" fades over the title bar once, toolbar "!" |
| U02 | Press it, with results on the page, the page scrolled and a folder open | "Updating…" in the title font, progress bar fills, then "Updated ✓" once; the page does not reload, sends no search or fetch, and keeps its results and scroll; the panel keeps its tab and open folder |
| U06 | After U02, look over the page, then use the tabs, folders, Rerun search, save from a result, and the rate and exchange boxes | One panel, one of each floating box and one set of result-row buttons; every control answers once; no console errors |
| U07 | Update twice in a row without reloading the page; have the second release drop a style rule | Same as U02 and U06 both times; the dropped rule no longer applies |
| U08 | Repeat U02 on a Path of Exile 1 trade tab and on a second tab in the background | Each is taken over without a load |
| U11 | Reload one trade tab and press update in another at the same moment | Both end with one panel and one set of buttons, each control answering once |
| U09 | Update a page still running a release without takeover | Trade tabs reload one at a time, then behave as normal |
| U10 | Press an item search filled into the site's page after an update | It runs once |
| U03 | Load a page that applied an update by itself | "Updated ✓" once |
| U12 | Press update while a source page is being read, and from the toolbar popup during an import | The first press says work is running; nothing is cut off unless pressed again |
| U13 | Leave the trade tab while two jobs fail, then come back and press something that answers with a bubble | The waiting bubbles show one after another; the answer to the press shows at once and the rest follow it, an error it replaced included |
| U04 | Press with nothing waiting | "No update available" |
| U05 | Reload the extension elsewhere, then press the button in a page that was not reloaded | The page says to refresh; it never stays on "Updating…" |

## 14. First run and empty states

| ID | Steps | Expected |
|---|---|---|
| E01 | With no folders, saved items or builds, open each tab and box | Each says what to do next and reads clearly over the page art; nothing blank or broken |
| E02 | Make the first folder, save the first item, open the first build | Each appears at once, open, with no reload |

## 15. Trade result rows

| ID | Steps | Expected |
|---|---|---|
| Q01 | Press Save on a result | It appears on Saved and the Register and total labels update |
| Q02 | Press the build stash button with no build open, then with one | "Which build?" lists builds in the shared row design; with a build, the item is added to its stash |
| Q03 | Press Wiki, Copy and Craft of Exile, and hover each | Each does what its tooltip says |
| Q04 | On the site's form, with a Count and a Weighted group, drag a stat filter by its name within its group, into each other group, into an empty one, into a folded one, and onto "+ Add Stat Group"; repeat with Ctrl; press Escape midway; let go outside the groups | It lands where the line showed with its numbers and tick; a weight of 1 is added or dropped; Ctrl keeps the original; Escape and outside change nothing; no search is sent |
| Q05 | Press a stat filter's name, tick, edit and remove buttons and number boxes without dragging; drag to select in a number box | Each does what the site has it do; nothing is dragged |
| Q06 | Update the extension with the form filled, then drag a filter | One name follows the pointer and it lands once |
| Q07 | Look at a result's extension buttons beside the site's own, on two palettes and on each tab; point at one, save the item, send one to a build | Same fill, border and sand color as the site's; darker under the pointer; dimmed once saved; the icon fades while it sends, then a check |

## 16. Menus, backups and controls beside the build

| ID | Steps | Expected |
|---|---|---|
| K01 | Search "…" → Copy URL | The search's address is on the clipboard and a bubble says "URL copied." |
| K02 | Search "…" → Open live search | A new tab opens the same search with live search running; the current page stays |
| K03 | Search "…" → Mark as done, then Mark as not done | The row takes the done look and loses it again; remembered after reload |
| K04 | Folder "…" → Copy share code | The share code is on the clipboard and a bubble says "Share code copied." |
| K05 | Folders and backups → Import folder, paste a share code, Import | The code previews the name and search count; the folder is added beside what was there |
| K06 | Folders and backups → Save file | A backup file of the folders and archive downloads |
| K07 | Folders and backups → Restore from file, pick a backup | Its folders are added, archived ones to the archive; nothing is replaced |
| K08 | Folder "…" → New Solved Exile build | A new build opens in Solved Exile and a notice says to name and save it, then link it; the Solved Exile page is covered with the step and a sweeping bar while it is made |
| K09 | Toolbar popup: Auto-type "~", Show other currencies, Reorder results by true price, off and on | Each takes effect on open trade tabs without a reload and is remembered |
| K10 | Item trade search: pin, then open another item | With the pin lit the trade search opens with each item; unpinned it stays shut |
| K11 | Item trade search: change values, chips and modifier rows, then Reset | − lowers the numbers and + raises them, leaving any typed by hand; a chip and a row toggle their filter; Reset restores the starting filters; nothing is searched by itself |
| K12 | Item trade search: "Hidden (n)" switch | Shows and hides the less useful filters |
| K13 | Click a skill or lineage gem, or a filled socket, on a build | A card shows its effect and price (or that none exists) with View on PoE Ninja, and Search trade for a gem; pressing a gem again keeps it open, a socket again closes it |
| K13a | Press an item slot, then press it again | "Item Details" opens under the equipment in the build's colors and stays open; each later press opens or closes its trade search |
| K13b | In a window too short for equipment and item, press a slot; scroll up; press it again | The item's frame ends at the foot of the list, above the Other builds tray, both times |
| K13c | Press the frame's × | The item and its search close |
| K14 | Price popup: View on PoE Ninja | The item's poe.ninja page opens in a new tab |
| K15 | Price popup: pin, move, press the pin again | The popup stays open and can be moved; the second press closes it |
| K16 | Build without gear: Read from Solved Exile | The gear is read with progress and a Cancel; the slots fill |
| K17 | Problem box on a build made for testing: Load Planner; with unsaved changes, Discard Planner | Load Planner loads the build; Discard Planner needs a second press before anything is dropped |
| K18 | Work box during a read: View Solved Exile | The Solved Exile tab comes forward and the read carries on |
| K19 | Changed poe.ninja import: reload → Bring in new version; again → Keep mine | A new version with the month and day in its name is added and the old one kept; Keep mine changes nothing |
| K20 | Compare window: ✕ on a column | That item leaves the window and Saved (to the recycle bin); the window shuts when fewer than two remain |
| K21 | Open a folder's, a sub-folder's, a Saved folder's and the character's options; point at folder icons while each is open; close it | The title bar being edited is outlined until the box closes, through color changes too; no cog flag shows while a box is open |
| K22 | Import a build with a jewel socketed in its gloves | It is listed last under Jewels as "Jewel in Gloves", and stays marked when the passive tree's jewels change |
| K23 | Search a jewel by "Recover #% of maximum Mana on Kill", a charm and a flask by "#% increased Duration" | Each search uses the site's filter for that kind of item and finds items |
| K25 | With a build open, search one of its items, then Register Search to the build's folder; press the item's corner | The item is greyed with the scales on its corner; the bookmark shows the item's picture, with the slot and name in its tooltip. The press runs the search, and with the limit full counts down over the box |
| K26 | Delete that bookmark, then restore it from the recycle bin; right-click the item twice | The scales go and return; the item takes the green check, with the bookmark crossed out and checked over its picture, then both clear |
| K59 | Mark the bookmark done from its own menu, then not done | The item takes the green check, then goes back to its scales |
| K63 | Save three searches for one slot, scroll the equipment into view and press that item's corner; then mark the item done | The slot's sub-folder opens and comes into view; done, all three are crossed out and checked, and so is the sub-folder's picture |
| K64 | On each game, type an item's name in the site's item box, press Enter without picking it from the list, and search | It finds the item, as it does without the "~" |
| K60 | Search a weapon by a Physical DPS minimum, and body armor by an Energy Shield one, where some listings hold runes that raise it; load more results | Those with such runes state the figure without them; those under the minimum say so and stand below Load More under a heading with their count, cheapest first; the rest keep the site's order; one more batch loads each time Load More comes into view |
| K61 | Search with no minimum on damage or defenses, then an item class with neither | The figure without runes is stated with no mark, and no listing moves; the other class shows nothing new |
| K62 | Open a saved search with a damage or defense minimum whose cheapest listing meets it only through runes | The search's price is that of the cheapest listing above Load More, and no listing below it glows as a deal |
| K27 | Change a number on the trade site after searching an item, search again, then register | Still linked to that item; a search for a different item instead is not |
| K28 | In a linked bookmark's menu, link it to another worn item, then unlink it | The picture and the mark move to that item, then go, and do not come back by themselves |
| K29 | With folders on two or more other builds, open the Builds tab; press the stack twice; register a search in the opened folder | "Folders of other builds" is under the open build's folders, stacked; it spreads, then one opens; the search is saved there and the open build stays open |
| K33 | B: Open the search of a rare ring with life, resistances and two or more of spell damage, element damage and cast speed; then of one with only life and resistances | The first ticks its damage, cast speed and life, not its resistances; the second ticks life and resistances |
| K34 | Builds: search a worn rare from its Item Details and press Register Search; then type over the name at once in a second try | The name offered is the worn item's, not the first result's; a name already typed is left alone |
| K35 | Builds: search a worn rare jewel with nothing ticked and register it; do it again after adding a filter on the site | Named after the jewel, with its picture, and the jewel takes the scales |
| K36 | Builds: open the search of an item priced in Orbs of Augmentation, with a long name | The price pill reads "1 aug" and covers none of the name |
| K37 | Builds: compare the open build's folder with one under Folders of other builds, short and long enough to scroll | Same width, no second frame round either, rows as far from the left edge as from the right |
| K38 | PoE 2 trade page, at 1920px and about 1440px wide, panel open then folded | Every entry of the site's menu is clear of the panel, the logo in the middle of the page that is left; folded, the menu is where the site puts it |
| K39 | Bookmarks and Builds: in a folder with priced searches, register another, delete one, restore it, move one to another folder; wait 5 seconds after each | The total follows, with no arrow on the folder or the nameplate, and its history lists no change |
| K40 | Then reopen one of its searches whose cheapest price has changed | The arrow shows that change alone, in the right direction and size, on the folder and the nameplate |
| K41 | Saved and Builds: save an item to a build that has priced ones, then delete it | Same as K39 for the Saved items total and the nameplate on Saved |
| K42 | Builds: open the search of a magic flask and a magic charm, and of a unique one | The magic ones' modifiers all start ticked; the unique ones follow the rule for uniques |
| K43 | Bookmarks: reset a folder's total trend, then point one of its searches at a different, dearer search; wait 5 seconds | The reset leaves the total with no arrow; the total then follows the new search, still with none |
| K44 | Leave a folder with several priced searches open for 20 seconds | Nothing is redrawn: an open popup stays open and the total's latest time stands still |
| K45 | Turn off the network and reload with a folder whose total had moved | The total shows with no arrow until the exchange rate is known |
| K46 | Remove this build, from the bar, its menu and Other builds: with no folder, one, several, an empty one; choose each answer; Ctrl+click | With no folder a plain question. Otherwise it names the folder and its searches: keep leaves it on Bookmarks unlinked, delete puts it in the recycle bin, from where it returns unlinked; Ctrl+Z brings back all that went. The folder has its own icon again. Ctrl+click keeps it |
| K47 | Check items off, change a search, name and color a build, then remove it and import it again | It comes back with nothing checked, default searches without prices, and its own name and look. Another build's checks stay. With its folder kept, the checks of the searches in it return once that folder is linked again |
| K48 | Open a saved search whose cheapest listing is 10 divine or more under the next cheapest (or change its price on the page to be so) | It glows with a tag of what it saves on the next one ("Save 10 Div (3%)"); the search's pill burns, no wider than itself, and its popup says the same with the prices that follow. Folder, build and Saved totals do not burn |
| K49 | The same with results sorted by anything but price, with one listing, with a saving under a divine, and with four or more listings at the lowest price | No glow, tag or flames |
| K50 | Leave a burning pill and listing in view for ten minutes; reload after that without the search | The flames hold still after five minutes; after ten the flames, glow and tag are gone and the popup says what it was |
| K51 | A burning price in each place: Bookmarks, a build's folder, its first row, Item Details, Saved; and with an arrow up or down | The flames are whole and the arrow can be read |
| K52 | Register two searches for one worn item, then a third; drag one out and register a fourth; do the same for two jewels of one name in different sockets | A sub-folder for the slot after the second, open, with a bubble; later ones join it, the dragged one stays out; each socket has its own |
| K53 | With several priced searches for a slot, look at its sub-folder's title and the build's total; make a dearer one's price move, then the cheapest's | The cheapest price only, in both; no arrow for the first, one for the second |
| K54 | Open the search of a runemastered unique, a plain copy of one that has such a version, a runeforged rare and an ordinary one; step the chip, by category and by base | It starts as the item is; each state finds only what it says; no chip where the site can't tell |
| K58 | Builds, a build with no colors of its own: set only the title color in the palette, then a folder color, then a gradient for folders, then reset the palette | Nameplate, folder and equipment all take the title's color, then the folder's, then the gradient, then charcoal again; never bronze. A second build given its own color keeps it throughout |
| K57 | Open the searches of corrupted items: a unique with an enchantment, one with a number past its range, gloves with 3 sockets, a flask at 23% quality, gloves with 2 sockets, a ring whose number only its quality took past the range, and a rare with none of these | The first four start on Corrupted, in red, and pointing at the chip says what came from it; the others start on Corrupted or not |
| K56 | File two priced saved items in a sub-folder tied to a worn piece, then take the dearer one out | Only the cheaper counts into the saved items' total, and the sub-folder's title shows its price; taken out, the other counts again, with no arrow |
| K55 | Open the search of a one-handed weapon with 2 sockets, a two-handed one with 2, and gloves with 1 | Only the first starts with Sockets lit, at 2 |
| K31 | Link a bookmark's folder to another build that wears the same item, or swap two rings and re-read the gear | The mark and the picture follow the item |
| K32 | With two folders linked to the open build and one or more to others, open a long one of the build's, then press the stacks in turn | Each list has its own stack; a press lets out only the one pressed and its cards stay under their own heading |
| K30 | On Bookmarks and Saved with more folders than fit, look at the foot, press it, then scroll | One title whole in front saying how many are behind it, thin edges under it; a press spreads them evenly with every total and menu at the right; scrolling stacks them again |
| K24 | Paste a jewel, a flask and a charm copied in the game | The closing line on how to use it is not listed as a modifier |
