# Controls

Every button and pressable control: where it is, what it looks like, when it shows and what a press does. Icon names are those in `PH.ui.icon`. "…" is the `more` icon.

The panel's right-click opens the nearest "…" menu at the pointer, except on an item box of the equipment, which it marks as done or not done; Shift keeps the browser's menu. A question ("asks first") is a bubble beside what was pressed; Ctrl or Cmd held on a "Remove from build" or trash press that asks goes ahead without the question. Escape or a press outside closes menus, questions and foot menus.

## 1. Title bar and tabs

| Control | Looks like | Shows | Press | Right-click / modifiers |
|---|---|---|---|---|
| Collapse | chevron at the panel's left edge | always | Hides or shows the panel; kept after reload | |
| Rate limit | `clock` | always | Shows or hides the rate limit box; during a peek, brings it back. Hover: search and fetch readings | Moves to the box's own menu, showing the box first |
| Rate warning band | "Rate warning (Ns)" over the title | near a limit | Same as the clock | Same as the clock |
| Exchange rates | `coins` | always | Shows or hides the exchange rate box | The box's menu |
| Mods | letter "M" | always | Shows every result's mod details; lit while on | |
| Colors | `palette` | always | Opens the palette box (section 9) | |
| Update | `refresh` (two circular arrows) | always | Checks for a release and applies it without reloading the page; says "No update available" or "Couldn't check"; says to wait while an import is running | |
| Recycle bin | `recycle`, with a count | always | Opens or shuts the bin | Clears the count |
| Bookmarks, Saved, Builds | glyph and name | always | Changes tab | |
| Pasted item close | ✕ on "Copied Item Pasted" | while a pasted item is up | Returns to the list | |
| Update banner and bubble | "Update Ready" across the title bar; "Updated ✓" | after a check or an update | The banner fades by itself; a press dismisses the bubble | |
| Import box: Cancel | button | an import is running | Stops before another build is stored; those in are kept | |
| Import box: Try again | button | a stopped import with builds left; the box opens from the load build button (section 4) or sits under the tabs when there is no build bar | Imports the unfinished builds again | |
| Import box: OK / Dismiss | button | an import has ended | Puts the result away for good | |

## 2. Bookmarks tab

| Control | Looks like | Shows | Press | Right-click / modifiers |
|---|---|---|---|---|
| Folder title | the whole bar | each folder | Opens or shuts it | Folder menu. Drag reorders; dragging off the panel deletes |
| Folder icon | picture or class portrait; none, no control | each folder that has one | Opens the folder box and outlines the folder's title bar while it is open. A cog flag on hover does the same, unless a box is open | |
| Folder link | `link` | PoE 2 folders | Opens "Link to a build", where a linked folder is also changed or unlinked | |
| Folder total | price with trend | folders with priced searches | Opens the total's history | |
| Item Details: close | `✕` | frame under the equipment | Closes the item and its search | |
| Sparkline popup: pin | `pin` | price popups | Pins the popup; again closes it | |
| View on PoE Ninja | button | a price popup for a priced name | Opens the poe.ninja page | |
| Folder "…" | `more` | each folder | Menu: Edit name, color and icon; Open build on Solved Exile; Refresh from source (the build bar's only); Copy share code; New Solved Exile build; Archive or Restore from archive; Reset Total Cost trend (asks); Clear price history for this folder (asks); Delete folder | |
| Saved search | row with title, price, league tag | in an open folder | Runs the search on the open page. With no room left, counts down and then runs; a second press on the countdown cancels | Ctrl, Cmd, Shift or middle press opens a new tab. Drag reorders, files elsewhere or, off the panel, deletes |
| Price badge | price with trend arrow | priced searches | Opens the price history; the search is not run | |
| Search "…" | `more` | each search | Menu: Rename; Copy URL; Open live search; Link to a build; Remove from build; Link to a worn item; Point at the search I'm on now; Mark as done or not done; Delete | |
| Register | "＋ Register Search to …" | open folders and sub-folders | Saves the current search there; greyed until a search has run, when a press says to run one | |
| New folder | "＋ New folder" | below the last folder | Opens the folder box with a name field | |
| Folders and backups | foot button with chevron | foot of the tab | Opens or shuts the foot menu | |
| Import folder | button | foot menu | Shows a field for a share code, with Import and Cancel | |
| Archive (n) / Back to active | button | foot menu; also heads the archive | Shows the archive or the active folders | |
| Save file | button | foot menu | Downloads a backup | |
| Restore from file | button | foot menu | Picks a backup file and adds its folders | |

## 3. Saved tab

| Control | Looks like | Shows | Press | Right-click / modifiers |
|---|---|---|---|---|
| Saved folder title | name | each saved folder | Opens or shuts it | Folder menu. Drag reorders; off the panel deletes |
| Saved folder icon | picture | a folder with one chosen | Opens the folder box | |
| Fold all | open/shut all (`ph-saved-group-fold`) | folder titles holding items | Opens or shuts every item in it | |
| Compare (n) | button | two or more items (a sub-folder counts its worn piece) | Opens the compare window | |
| Saved folder "…" | `more` | each saved folder | Menu: Rename folder; Edit folder; Ungroup; Delete folder | |
| Shut item | one line: art, name, price | each shut item | Opens it. Hover on the name: seller and listing details | Item menu. A second item pressed is selected |
| Item "…" | `more` | shut items | Menu: Search item; Copy item; Rerun search; Add to bookmarks; Add to or Remove from the open build; Link to a build; Save to Solved Exile; Open in Craft of Exile; Delete. Unavailable entries are greyed | |
| Item title | the card head | open items | Shuts it | Item menu |
| Socket icon | art in the figure | socketed items | Shows that socketable's card; again hides it | |
| Search item | button | open items with something to search | Opens or closes the item's trade search | |
| Rerun | `refresh` beside Search item | open items; greyed with no saved search | Runs the saved search, waiting if the limit is full | As a saved search |
| Bookmark | `bookmark` | open items; greyed with no saved search | Opens "Add to bookmarks" | |
| Open build | `bust` | PoE 2 items | Adds to the open build, or asks and removes; says so when no build is open | |
| Save to Solved Exile | Solved Exile icon | PoE 2 items; greyed without the item's text and once it is in that stash | Sends the item to its build's stash; asks which build for one on none | |
| Link to a build | `link` | PoE 2 items | Opens "Link to a build" | |
| Craft of Exile | `anvil` | craftable items | Sends the item to the emulator, or reloads its search first | |
| Delete | `trash` | open items | Moves it to the recycle bin | |
| New folder | "＋ New folder" | below the last folder | Shows a name field | |
| Selection pill ✕ | ✕ by "N Items Selected" | with items selected | Clears the selection | |
| Bulk Delete | foot button | foot of the tab | Opens or shuts its menu: Delete all; Delete selected (n) | |

### Compare window

| Control | Press |
|---|---|
| ✕ (window) | Closes the window |
| ✕ (column) | Deletes that item from Saved |
| Bookmark, Craft of Exile (column foot) | As on the item card; the worn piece has Craft of Exile only |
| Property or modifier line | Sorts the columns by it |

## 4. Build bar and tray (Bookmarks and Saved)

| Control | Looks like | Shows | Press |
|---|---|---|---|
| Nameplate bar | portrait and name | a build is open | Folds or unfolds what hangs below; with nothing to hold, shows "No Items" for a moment |
| Portrait | class portrait | on the nameplate | Opens the character box; a cog flag on hover does the same |
| Source | site's icon or `chain`; Solved Exile's icon or `open` | beside the name | Opens the build's source page, or the build in Solved Exile when it has none |
| Folder link | `link`, lit when linked | on the nameplate | Opens "Link a folder" |
| Other tab | `disk` on Bookmarks, `folder` on Saved | a build is open | Shows the build on the other tab |
| Builds tab | `build` | a build is open | Shows the build on the Builds tab |
| **Load build** | see below | a build is open | see below |
| Switch build | `swap` | always | On Bookmarks and Saved opens the "Switch build" box; on the Builds tab raises the list of other builds |
| "…" | `more` | per tab | Bookmarks: the linked folder's menu headed by "Edit name and color". Saved: the build's items menu (below). Otherwise: Edit name and color, Open build on Solved Exile, Refresh from source, Open on the Builds tab |
| Count bar / tray handle | counts and "Bookmarks" or "Saved Items"; "No Items" | under the nameplate | Pulls the tray out or puts it back; Enter and Space too |
| Total | price with trend, or N/A | priced tabs | Opens the total's history |

**Saved items menu:** Edit name and color; Open build on Solved Exile; Refresh from source; Reset Total Cost trend (asks); Clear price history for these items (asks); Remove all from this build (asks).

### The load build button

One button whose picture, tooltip and press follow the build's state, checked in this order:

| State | Picture | Tooltip | Press |
|---|---|---|---|
| An import is running or its result is unread | `refresh`, turning and lit; then gold or red | Show import progress / Show how the import ended | Opens or shuts the import box under it |
| A read failed | `refresh`, warning | Sync Errors | Clears the failure |
| Something is wrong with the read or source check | `refresh`, warning | Sync Errors | Opens or shuts the warning; from another tab, goes to the Builds tab |
| Solved Exile does not yet hold the build | `plus` | Add to Solved Exile | Loads it into Solved Exile |
| Imported from poe.ninja | `refresh` | Check poe.ninja for changes | Compares with the source page |
| Otherwise | `refresh`, gold when stale | Read my gear again | Reads the gear from Solved Exile |

Messages that open under the nameplate: **Bring in new version** and **Keep mine** (source changed); **Try again**, **Open page** and **Close** (check failed).

## 5. Builds tab

| Control | Looks like | Press |
|---|---|---|
| Nameplate bar | portrait and name | Folds or unfolds the equipment |
| Folder link | `link`, lit when linked | Opens "Link a folder", as in section 4 |
| Remove this build | `trash` | Asks, then hides the build from Trade Helper; it does not go to the bin |
| Open in Solved Exile | Solved Exile icon | Only when the build has a source page |
| Load build, Switch build | as section 4 | |
| "…" | `more` | Edit name and color; Open build on Solved Exile; Refresh from source; Remove this build |
| Open Equipment strip | count bar | Slides the equipment out or back; Enter and Space too |
| Weapon set I / II | buttons | Shows that set's hands |
| Gear slot | item art | Opens the slot's item card and search; pressed again it opens or closes the search, and the card closes by its ✕. A gem opens its card. Hover: the item card |
| Socket dot | on a slot | Shows the socketable's card; hover previews it |
| Corner | top left of a filled slot: an empty box, scales, or a green check | Empty: marks the item done. Scales: runs its saved search, or shows the folder of several. Check: undoes done. Right-clicking the item switches done on and off, along with its saved searches |
| Folders of other builds | a stack of folder titles under the open build's own | The first press spreads them, the next opens one; each works as on Bookmarks |
| Read from Solved Exile | button, when there is no gear | Reads the gear |
| Bookmarks container title | the folder's title bar, total, "…" | Opens or shuts it |
| Register Search | foot of the bookmarks container, or its top while the foot is out of view | Saves the current search to the build's folder |
| Saved items title | "Saved items (n)", once something is saved | Folds or unfolds; holds total, fold all and the items menu |
| Section drag | the Saved items title, or the folded equipment bar | Puts the two containers above or below the equipment |
| Row ✕ | on a search linked by itself | Asks, then removes it from the build |
| Other builds | foot button | Opens or shuts the list; lowers a raised list |
| Other build row | portrait, level, class | Opens that build |
| Other build `trash` | beside the row | Asks, then removes it |
| Open another from Solved Exile | button | Opens the pick list beside the panel; Refresh list within it |

## 6. Boxes beside the panel

| Box | Controls |
|---|---|
| Every box | ✕ closes |
| Folder, sub-folder, saved folder | Name with ✓ (save) and ✕ (undo); colors, "…" for class colors, Fill, Fade to, icon groups and icons, class color squares, Font; `reset` arrow restores that box's colors and becomes an undo |
| Sub-folder | Link a worn piece / Worn piece: name; Unlink from name; Read my gear |
| New sub-folder | Name and Create; worn piece rows |
| Character ("Edit name and color") | Name; Nameplate and "Folders & buttons" cards, each with Fill, Fade to and a "Copy from …" button (lit while the two are linked); Font |
| Add to bookmarks | Folder and sub-folder rows |
| Link a folder | Linked rows ("Unlink"), free folders, folders linked to other builds (move, asks), Create a folder for this build |
| Link to a build | Build rows; Unlink or Remove from name |
| Builds (switch) | Build rows; Open another from Solved Exile |
| Recycle bin | Restore per entry; ✕ |
| Item trade search | Pin (`pin`, always open the trade search), width arrow (a left arrow, or two bars joined by a line while widened: widen until each modifier takes one line, again for the normal width, kept), both lit while on, › collapse, ✕; value fields, − / + percentage (lower or raise the numbers), Reset, chips (category or base type, element, corrupted, quality, sockets, item level, required level), modifier rows, "M" per total (split into modifiers), Mods switch, Hidden (n) switch, search link |
| Collapsed search tab | `impact`: reopens the search |
| Socket card | View on PoE Ninja, Search trade (skill and lineage gems), ✕ |

## 7. Palette box

| Control | Press |
|---|---|
| Match all to build; Match build (each card) | Follows the build's colors |
| Title & tabs: swatches, "…", Fill, Fade to; Copy from folders; Apply to all | Colors the title bar and tabs; "Copy from" links it to the folders, lit while linked; "Apply to all" puts its look on the folders too |
| Folders: swatches, "…", Fill, Fade to; Copy from title & tabs | Colors folders and buttons without their own; "Copy from" links it to the title, lit while linked |
| Font: Modern, Exile, Regal; Apply to all | Sets the font |
| Background slider | 0 to 100% transparency |
| Reset palette; Reset all colors | Restore defaults; each becomes its undo |

## 8. Questions, notices and popups

| Control | Press |
|---|---|
| Question: action and Cancel | Does or calls off the action |
| Folder color question | Use folder colors, Use build colors, Cancel |
| Rate limit question | Proceed or Cancel |
| Notice bubble | Dismisses it; an action button in it (Try again, Refresh page, Remove, Send again, Retry) does that |
| Countdown cover | Cancels the waiting search |
| Twin build chooser | Picks a build; Open Solved Exile; Cancel |
| Solved Exile problem box | `refresh` corner: Try again. Load Planner, Save Planner, Discard Planner (second press confirms), Add to Solved Exile, Remove from Trade Helper, a recovery button, Dismiss |
| Solved Exile work box | View Solved Exile; Cancel |
| Import cover on Solved Exile | `eye`: minimizes and restores; Cancel: ends the read |
| Cover on Solved Exile (open, add or new build) | Try again, or Save and open, after a failure |

## 9. Floating boxes

| Control | Press |
|---|---|
| `pin` | Locks the box where it is |
| `eye`, or a locked box's cover | Hides it for 5 seconds |
| Drag | Moves it |
| Right-click menu | Swap positions and Undock (docked pair), Unpin or Lock here, Align (four corners), Reset to default, Hide |

## 10. Trade site, keyboard and popup

| Control | Where | Press |
|---|---|---|
| Save | under a listing's buttons | Saves the listing; on the Builds tab reads "Save to build" and puts it on that build |
| Stash (`bust`) | on a PoE 2 listing | Adds the item to the open build's stash, asking which build with none open; shows progress, then a check |
| Craft of Exile (`anvil`) | on a craftable PoE 2 listing | Sends the item to the emulator |
| Wiki ("W") | on a listing | Opens the wiki page |
| Copy | on a PoE 2 listing | Copies the item text |
| Listing notice | under a listing | ✕ and its action buttons (Retry, Open Solved Exile, Save build, Stop using, Use this build) |
| Stat filter's name | the site's search form | Drag to reorder, into another group, or onto "+ Add Stat Group"; Ctrl copies, Escape cancels |
| Ctrl+Z / Cmd+Z | with the panel last pressed | Restores the last deletion |
| Ctrl+V | on the page | Stages a copied item: Search item, Save (`disk`, with a folder list), Link to a build, Bookmark, Open in Craft of Exile. Save and Link to a build close it. A square in its Sockets row opens that socketable's card |
| Alt+E, or the toolbar icon | on a guide, character, paste or Solved Exile | Opens the import question in the popup |
| Import question: Select all, version ticks, Import, ✕ | toolbar popup | Ticks versions; Import starts it and closes the popup; ✕ dismisses |
| Page cover while importing: `eye`, Cancel | guide or character page | `eye` sets the box aside and frees the page; Cancel ends the import |
| Toolbar popup | extension icon, elsewhere | Update now; Auto-type "~"; Show other currencies; Reorder results by true price; "Alt+E isn't set", while it isn't |

## 11. Shared pictures

| Picture | Used for |
|---|---|
| `refresh` | Update (title bar); Load build (nameplate); Rerun search (item card); Try again (Solved Exile problem box) |
| "M" | All mod details (title bar); split a total into modifiers (item search) |
| `pin` | Lock a floating box; keep the trade search open; pin a popup |
| `trash` | Delete an item; Remove this build |
| `eye` | Hide a floating box for 5 seconds; minimize the import cover |
| `link` | Link a folder; link a build; link to a build; worn piece |
| ✕ | Close a box; clear the selection; remove from a build; delete from Saved (compare column) |
