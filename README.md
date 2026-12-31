# PoE Trade Helper

This project is based in part on Better Trading by Exile Center, which is licensed under the MIT License. Seven newer ascendancy-class portraits (Reliquarian, Luminary, Warden, Disciple of Varashta, Spirit Walker, Martial Artist, Abyssal Lich) come from [poewiki.net](https://www.poewiki.net), used under [CC BY-NC-SA](https://creativecommons.org/licenses/by-nc-sa/4.0/). The Master at Arms, Knight, Assassin, Infiltrator, Oracle and Shaman portraits are Path of Exile 2 game art, the property of Grinding Gear Games, as served by [poe2db](https://poe2db.tw).

Quality-of-life additions to the official Path of Exile trade site, as an
in-page panel.

- **Bookmarks** — folders with icons, drag to reorder, archive, mark searches
  done, share a folder as a code, back everything up to a file. Each saved
  search tracks the last 5 changes of its cheapest price, with a ▲/▼ for
  whether it's trending up or down — and for items poe.ninja has a fixed
  catalog for (uniques on both games; PoE1 also gems, corpses, ...), its
  average price alongside it, with a 7-day trend line graph on hover.
- **Builds** (PoE 2) — open a build to see its worn gear as a character sheet,
  search the trade site for any item on it, and save the searches to the
  build's folder, which adds up what the build costs. Each item shows whether
  a search is saved for it and whether it is done.
- **Real figures** (PoE 2) — a listing whose runes raise its damage or defenses
  says what they are without them, and one that only meets your minimum through
  its runes is marked and moved down.
- **Hot deals** — a listing well under the next cheapest glows and says what it
  saves.
- **Saved listings** — snapshot a specific trade offer (item, price, seller,
  its mods) with a button on each result row. "Rerun this search" reopens the
  search it was saved from, and a changed price is recorded when the listing
  shows up again — hover the price to see its history.
- **Drag stat filters** — on the trade site's own form, drag a stat filter by its
  name into another group, or onto "+ Add Stat Group"; Ctrl copies it.
- **Paste from the game** — copy a piece of PoE 2 gear in game and paste it
  anywhere on the trade page: it shows with its search, ready to save or to link
  to a build.
  Ctrl+Alt+C also carries each modifier's roll range.
- **Auto-`~`** — stat filter boxes and the item search box get a leading `~`,
  making the search fuzzy by default (`~fury greaves` finds "Birth of Fury
  Stone Greaves"). It stays in place as you edit; turn it off in the popup
  for exact searches.
- **Currency conversion** — listed prices also shown in chaos, divine or exalted,
  at poe.ninja's rates.
- **Rate-limit info** — the panel header shows how much of the trade site's
  request budget you've used, straight from the site's own rate-limit
  headers.

The panel only appears on the official Path of Exile 1 and 2 trade websites.

Press **Alt+E**, or click the toolbar icon, on a poe.ninja PoE 2 character, a Mobalytics
PoE 2 build guide, a pobb.in paste or a build open in
[Solved Exile](https://app.solvedexile.com/poe2) to bring that build in; it asks first.
Builds saved in Solved Exile can also be picked from the Builds tab. An imported build is
put into Solved Exile only when you use it there.

## Permissions

- **storage** — saves your bookmarks, saved listings and settings locally.
- **activeTab** — interacts with the trade page you have open.
- **scripting** — reads a build from the page you import it from, works in your
  Solved Exile tab, hands an item to Craft
  of Exile when you ask, and applies an update without reloading the trade page.
- **webRequest** and access to `pathofexile.com/api/trade*` and
  `pathofexile2.com/api/trade*` — reads the
  rate-limit headers on responses to trade searches you run, to show your
  remaining request budget. Reading the headers never sends, blocks or
  changes a request. The same access looks up the site's own lists of items and
  modifiers.
- Access to `poe.ninja` — fetches currency rates and item prices, and reads a
  character you import.
- Access to `poe2db.tw` — looks up modifier ranges and item data.
- Access to `mobalytics.gg` and `pobb.in` — reads a build guide or paste you import.
- Access to `app.solvedexile.com` — reads your builds there, and sends a build or
  item only when you ask.
- Access to `beta.craftofexile.com` — opens an item there when you ask.

## Install

Works in any Chromium browser — Opera GX, Chrome, Edge, Brave — and in Firefox.

**Chromium browsers**

1. Download the `-chrome.zip` file from the [latest release](https://github.com/Cynik/CynikTrading/releases/latest)
   and extract it
2. Open the extensions page: `opera://extensions` in Opera GX (or
   Ctrl+Shift+E), `chrome://extensions` in Chrome or Edge
3. Turn on **Developer mode** (top right)
4. Click **Load unpacked** and pick the extracted folder — the one
   containing `manifest.json`, not the file itself
5. Open the trade site. The panel appears on the right; the `‹` tab on its
   edge collapses it.

No Chrome Web Store account or "Install Chrome Extensions" addon is needed —
loading unpacked bypasses the store entirely.

After editing files: reload the extension card on the extensions page, then
reload the trade page.

**Firefox**

The signed Firefox file is added to a release after the Chromium one, so the newest
release with it may be an earlier one.

1. Download the `-firefox.xpi` file from the newest [release](https://github.com/Cynik/CynikTrading/releases)
   that has one
2. Drag it into a Firefox window (or `about:addons` → gear icon →
   **Install Add-on From File…** and pick it)
3. Click **Add** on the permission prompt, then open the trade site. The panel
   appears the same way it does on Chromium.

---

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.
