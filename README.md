# Trip map

A private, installable route map. Plain HTML/CSS/JS + Leaflet, no build step.
The trip details are locked with a passphrase, so this public repo and website show nothing personal.

## Privacy

- The real trip details live in `private/trip.json` on your computer only. **Never upload the `private` folder.**
- `node tools/lock.mjs` scrambles that file into `data/trip.enc.json` (AES-256, key from the passphrase in
  `private/passphrase.txt`). Only the scrambled file goes online.
- Each phone asks for the passphrase once and then remembers a key (not the passphrase), so it opens straight
  away, offline too. Layers menu → **Lock this phone** makes it ask again.
- **Changing the passphrase:** put the new one in `private/passphrase.txt`, run the lock script, upload
  `data/trip.enc.json`. Phones then ask for the new one.
- A published Google Sheet is readable by anyone with its link, so keep only harmless columns there (see below).

## Files

| File | What it is |
|---|---|
| `private/trip.json` | **All the trip data** (local only). Edit, then lock and upload. |
| `data/trip.enc.json` | The locked copy that goes online. |
| `tools/lock.mjs` | Makes the locked copy. |
| `js/config.js` | Settings: map tiles, CARTO key, data source, colours. |
| `index.html`, `css/app.css` | Page layout and styling, lock screen. |
| `js/app.js` | Start-up, buttons, title chip, lock screen. |
| `js/crypto.js` | Unlocks the trip data in the browser. |
| `js/map.js` | Map tiles, route lines, pins, label collision. |
| `js/geo.js` | The Pacific-centred trick + curved flight lines. |
| `js/card.js` | The city card (bottom sheet / side panel). |
| `js/offline-maps.js` | "Save maps for offline". |
| `js/vehicles.js` | The little plane / bus / train / ferry / car icons on the route. |
| `js/overview.js` | Trip overview (tap the title): countdown, still to book, visa days, all to-dos. |
| `js/trip-stats.js` | Works out visa days, bookings, to-dos and the countdown. |
| `js/panels.js` | Swipe the date panel / legend away and back. |
| `js/countries.js` | One colour per country for pins, slider and legend (palette in `config.js`). |
| `js/tour.js` | "Play route": the ▶ button's guided tour, stop by stop. |
| `js/timeline.js` | Date slider ("Where are we on…"), Today button, budget strip. |
| `js/data-source.js` | Loads and unlocks the trip (plus Google Sheet overrides, optional). |
| `js/sheet-api.js` | Private read/add/delete connection to the Google Sheet (see below). |
| `tools/apps-script/Code.gs` | The Apps Script that sits in the sheet and answers the app. |
| `sw.js`, `manifest.webmanifest`, `icons/` | Makes it installable and work offline. |
| `vendor/leaflet/` | Leaflet 1.9.4, stored locally so it works offline. |

## Updating the trip

1. Edit `private/trip.json`.
2. Run `node tools/lock.mjs`.
3. Upload `data/trip.enc.json` to the repo's `data` folder. Phones pick it up on the next open (when online).

What's in `trip.json`:

- Booked something? Change `"status": "planned"` to `"booked"` and update `"costCad"`. The pin turns solid orange.
- Each stop has `stay`, `notes` and `todo` lists: one line per item, in quotes, separated by commas.
- Optional `"links"`: buttons under Stay, e.g. `"links": [{ "name": "Hotel name", "url": "https://…" }]`
- Optional `"attractions"`: the "Top attractions" section, e.g. `"attractions": [{ "name": "…", "type": "Museum", "cost": "Free", "tip": "…", "hours": "9 am – 5 pm. FREE on Sundays", "top": true, "url": "https://…" }]`. Top picks show first; the rest fold under "more". Stays in the same city share one list. The word FREE in `hours` is highlighted.
  (only `https://` links are shown).
- `"order"` is the travel order. Stays in the same city share a `"pin"` value: they get one pin and one stop
  number (the card shows "stay 1 of 3" and tabs to switch between them).
- Route lines are in `"legs"` at the bottom. `"kind": "flight"` = orange curve, `"ground"` = dashed teal.
  A leg's optional `"dayLabel"` is what the date slider says on that travel day (e.g. "Night bus to …");
  without it the slider uses the leg's `mode`.
  The vehicle icons come from `mode` (flight → plane, bus, train, ferry, taxi/Grab → car;
  "Night bus, then ferry" → a bus then a ferry). To choose them yourself, add e.g. `"vehicles": ["bus", "ferry"]`.
- **Roads:** a ground leg's `"road"` is a list of `[lat, lng]` points the dashed line passes through, so it
  follows the real highway instead of cutting across water. Legs with `"via"` have one list per part
  (`[]` for the ferry part). Get a point by right-clicking a spot in Google Maps and clicking the numbers.
- **Budget strip:** update `"spentCad"` in `"budget"` as you pay for things.
  `"plannedTotalCad"` is the whole plan; the strip shows how far it is over or under the monthly goal.

If the lock script stops with a JSON error, paste the file into a JSON checker to find the comma or quote.
After changing code (not data), bump `VERSION` at the top of `sw.js` so phones refresh. The app checks for a
new version when it opens and whenever it comes back to the front, then reloads itself once. The layers menu
shows which version a phone is running (at the bottom).

## The date slider

"Where are we on…" at the bottom works out each day from the stop dates: the day you leave a place is a
travel day (that leg lights up), and if the next stop starts the day after, it's an overnight travel day.
**Today** jumps to today's date (day 1 before the trip). Tap the place name to open its card. The budget
strip can be switched off in the layers menu. The moving vehicle only travels the route while ▶ Play route runs.

**More map:** swipe the date panel down (or tap its little handle) and the legend left (or tap its ‹) to hide
them. A small tab stays at the edge: tap it or swipe it back to bring the panel back. Each phone remembers.

**Country colours:** each country gets its own colour (pins, date slider, legend), handed out
from `COUNTRY_PALETTE` in `js/config.js` in trip order. To choose them, add `"countryColors": { "<country>": "#hex" }`
to the locked data.

## Trip overview, visa days and to-dos

Tap the title (top left) for the overview: days to go, how many stays are booked (tap one to open it),
visa days per country and every to-do in one list.

- **Visa days:** back-to-back stops in one country count as one entry, arrival day = day 1. The limits are in
  `"visas"` in `trip.json` (e.g. `"<country>": { "days": 30, "how": "…" }`). Rules change, so recheck them
  before booking. Orange = 3 or fewer spare days, red = over the limit.
- **To-dos:** tap a box to tick it. Ticks are saved on that phone only (each phone keeps its own). Changing
  a to-do's wording in `trip.json` un-ticks it.

## Play route

The ▶ button (top right) plays the trip from home: it zooms out to each leg while the vehicle travels it,
then zooms in on the next stop. Use the bar at the bottom to go back, pause or skip; tap the place name to
open its card. Dragging the map pauses it; ■ or × stops it. To change the pace or how close it zooms in,
edit the numbers at the top of `js/tour.js`.

## Map tiles and the CARTO key

CARTO basemaps need a free key (<https://carto.com/basemaps/apikey>), set as `CARTO_KEY` in `js/config.js`.
The key is meant to be used in web pages; you can restrict it to your `github.io` address in CARTO's dashboard.
It also turns on **Save maps for offline**, which only pre-downloads CARTO tiles (OpenStreetMap and Esri
don't allow bulk downloads). Any area you've already looked at, on any map style, still works offline.

## Hosting (GitHub Pages)

Upload everything **except the `private` folder** (and the hidden `.claude` folder) to a public repo, then
**Settings → Pages → Deploy from a branch → main, / (root)**. GitHub Pages sites are always public,
which is why the trip data is locked.

## Add it to both phones

- **iPhone (Safari):** open the link → Share button → **Add to Home Screen** → Add.
- **Android (Chrome):** open the link → ⋮ menu → **Add to Home screen** / **Install app**.

Open it from the home-screen icon on Wi-Fi, enter the passphrase, then (layers button) **Save maps for
offline**. On iPhone the home-screen app has its own storage, separate from Safari, so unlock and save the
maps from the home-screen app.

## Google Sheet connection (private)

The app can read and add rows in the trip's Google Sheet (Expenses, Cash wallet, Exchange rates,
Planner settings) **without publishing the sheet**. It talks to a small Apps Script bound to the sheet,
and the script refuses every request that lacks a long random token.

1. Open the sheet → **Extensions → Apps Script**, paste `tools/apps-script/Code.gs`, save.
2. Run **makeToken** once (allow the permissions). The log shows the token.
3. **Deploy → New deployment → Web app**, Execute as **Me**, Who has access **Anyone**. Copy the `/exec` URL.
4. Add both to the locked data, never to `config.js`:
   `"sheetApi": { "url": "https://script.google.com/macros/s/…/exec", "token": "…" }` in `private/trip.json`,
   then lock and upload as usual.
5. Layers menu → **Test sheet connection**. It reads Expenses, adds a test row and deletes it again.

Rules the script follows: cells are matched by header name, formula columns are never written
(Expenses: Days in planner, CAD per day; Cash wallet: Rate), values in dropdown columns must be on the
dropdown's list (otherwise nothing is written), the next row goes after the last row with
anything typed in it, deleting moves the rows below up (whole rows are never deleted, so the
ARRAYFORMULAs in row 2 and the Cash wallet summary table in L:O stay put), and writes are locked so two
phones can't collide. Budget and Route can't be touched. After editing the script, deploy a **new
version** (Manage deployments → ✎ → New version) or the old code keeps running.

**Without pasting (clasp):** the script can also be uploaded with Google's `clasp` tool. Keep its project
files (`.clasp.json`, a `Secret.gs` holding `var SECRET_TOKEN = '…';`, and an `appsscript.json` limited to
`spreadsheets.currentonly`) in `private/apps-script/`, never in the repo. See the top of `Code.gs`.

In the app: `js/sheet-api.js` → `readTab(tab)`, `appendRow(tab, row)`, `deleteRow(tab, entryId)`.

## Google Sheet overrides (optional, public)


In `js/config.js` set `DATA_SOURCE.type` to `'sheet-csv'` and paste the sheet's
**File → Share → Publish to web → CSV** link into `sheetCsvUrl`. Don't use this for spending: use the private connection above. The sheet updates these columns for each
stop: `id` (must match `trip.json`), `status`, `title`, `start`, `end`, `nights`, `costCad`. Empty cells
are ignored. The published sheet is **not** locked, so leave out anything private.

## Testing on your computer

```bash
python3 -m http.server 8742
```

Then open <http://localhost:8742>.
