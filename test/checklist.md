# Manual checklist

The automated checks do not draw the panel or talk to any site:

    node test/logic-test.js
    node test/wiring-test.js
    node --expose-internals test/names-test.js
    node test/solved-test.js
    node test/match-test.js

After a change to the panel, check these on a PoE 2 trade page. This is the short
pass; [the full cases](../docs/test-cases.md) cover each area.

1. Bookmarks, Saved and Builds tabs open, with the open build's bar above the list.
2. A folder opens and closes, and stays that way after a reload.
3. Save on a result row adds it to Saved; To Build lights and unlights.
4. Ctrl+C an item in game, paste on the page: it shows in the list's place with its trade search; Save adds it to Saved.
5. A gear slot opens the item and its filters; Search trade runs the search.
6. Add a saved item to a build: it appears on the build. "Save to Solved Exile" puts it in the stash there, and nothing else does.
7. Reload button on the build reads gear again.
8. Clock and coins buttons hide and show their boxes; dragging one beside the other docks them.
9. Right-click a box: Undock, Lock here, a corner, Reset, Hide.
10. Gold reload button appears after an update and applies it.
11. Delete a search, saved item and folder: each goes to the recycle bin; Ctrl+Z brings the last back.
12. Palette and folder boxes: each color, fill and font shows on what its card names; reset and undo restore it.
13. Hard scroll on Bookmarks and Saved steps one folder at a time; a normal scroll rests with an item at the top.
14. Shut and open items, folders and the build's tray: no flicker or stray boxes; right-click opens the menu.
