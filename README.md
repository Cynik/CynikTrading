# PoE Trade Helper

This project is based in part on Better Trading by Exile Center, which is licensed under the MIT License. Seven newer ascendancy-class portraits (Reliquarian, Luminary, Warden, Disciple of Varashta, Spirit Walker, Martial Artist, Abyssal Lich) come from [poewiki.net](https://www.poewiki.net), used under [CC BY-NC-SA](https://creativecommons.org/licenses/by-nc-sa/4.0/).

Quality-of-life additions to the official Path of Exile trade site, as an
in-page panel.

- **Bookmarks** — folders with icons, drag to reorder, archive, mark searches
  done, share a folder as a code, back everything up to a file. Each saved
  search tracks its cheapest price over your last 5 visits, with a ▲/▼ for
  whether it's trending up or down — and for items poe.ninja has a fixed
  catalog for (uniques on both games; PoE1 also gems, corpses, ...), its
  average price alongside it, with a 7-day trend line graph on hover.
- **Saved listings** — snapshot a specific trade offer (item, price, seller,
  its mods) with a button on each result row. "Search this exact item" takes
  you straight back to real results for that item and its rolled mods
  (PoE1 only for now), and records the price if it's changed since you
  saved it — hover the price to see its history.
- **Auto-`~`** — stat filter boxes and the item search box get a leading `~`,
  making the search fuzzy by default (`~fury greaves` finds "Birth of Fury
  Stone Greaves"). It stays in place as you edit; turn it off in the popup
  for exact searches.
- **Currency conversion** — the other currency's value, next to each listed
  price: chaos ↔ divine on PoE1, exalt ↔ divine on PoE2.
- **Rate-limit info** — the panel header shows how much of the trade site's
  request budget you've used, straight from the site's own rate-limit
  headers.

Extension only runs on the official Path of Exile 1 and 2 trade websites.

## Permissions

- **storage** — saves your bookmarks, saved listings and settings locally.
- **activeTab** — interacts with the trade page you have open.
- **webRequest** and access to `pathofexile.com/api/trade*` — reads the
  rate-limit headers on responses to trade searches you run, to show your
  remaining request budget. Read-only: it never sends, blocks or changes a
  request.
- Access to `poe.ninja` — fetches currency rates and item prices.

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

1. Download the `-firefox.xpi` file from the [latest release](https://github.com/Cynik/CynikTrading/releases/latest)
2. Drag it into a Firefox window (or `about:addons` → gear icon →
   **Install Add-on From File…** and pick it)
3. Click **Add** on the permission prompt, then open the trade site. The panel
   appears the same way it does on Chromium.

---

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.
