// ─────────────────────────────────────────────────────────────
// Settings you might want to change. Everything else reads from here.
// ─────────────────────────────────────────────────────────────

// Where the trip data comes from.
//   type 'json'      → data/trip.enc.json: the trip details, locked with the passphrase
//                      (made from private/trip.json by tools/lock.mjs; see README "Privacy")
//   type 'sheet-csv' → the same PLUS overrides from a Google Sheet published as CSV
//                      (File → Share → Publish to web → choose the sheet → CSV → copy link).
//                      See README "Google Sheet" for the column names it understands.
export const DATA_SOURCE = {
  type: 'json',
  url: 'data/trip.enc.json',
  sheetCsvUrl: '' // e.g. 'https://docs.google.com/spreadsheets/d/e/XXXX/pub?gid=0&single=true&output=csv'
};

// CARTO basemaps (Dark Matter + Voyager) need a free key since autumn 2026.
// Get one at https://carto.com/basemaps/apikey (free for personal use, no account),
// paste it here, and the app switches to CARTO + enables "Save maps for offline".
// Without a key the app uses keyless Esri Dark Gray and OpenStreetMap instead.
export const CARTO_KEY = 'cb1_5lkh_1_0af3064cde0a44c29bfdffbe';

const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const CARTO_ATTR = `${OSM_ATTR} &copy; <a href="https://carto.com/attributions">CARTO</a>`;

// Each tile provider with the attribution it requires.
// `offline: true` = the "Save maps for offline" button may pre-download it (only CARTO allows that).
const PROVIDERS = {
  cartoDark: {
    label: 'Dark', url: `https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?key=${CARTO_KEY}`,
    maxNativeZoom: 20, className: 'tiles-recolored', attribution: CARTO_ATTR, offline: true,
    // Dark Matter has near-black land and grey-blue sea. This formula repaints each tile as it
    // loads: sea → deep navy, land → slate, labels stay light. Each row is one output colour
    // channel (red, green, blue) = a × input red + b × input blue + c.
    recolor: [[4.4451, -3.4207, 0.0771], [4.7652, -3.7165, 0.1385], [5.2104, -4.1372, 0.2313]]
  },
  cartoVoyager: {
    label: 'Street', url: `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${CARTO_KEY}`,
    maxNativeZoom: 20, className: 'tiles-light', attribution: CARTO_ATTR, offline: true
  },
  esriDark: {
    label: 'Dark', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
    labelsUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
    maxNativeZoom: 16, className: 'tiles-dark', attribution: 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap contributors', offline: false
  },
  osm: {
    label: 'Street', url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    maxNativeZoom: 19, className: 'tiles-light', attribution: OSM_ATTR, offline: false // OSM forbids bulk downloads
  },
  esriImagery: {
    label: 'Satellite', url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxNativeZoom: 18, className: 'tiles-sat',
    attribution: 'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community', offline: false
  }
};

// The three choices in the map-style menu.
export const BASEMAPS = {
  dark: CARTO_KEY ? PROVIDERS.cartoDark : PROVIDERS.esriDark,
  light: CARTO_KEY ? PROVIDERS.cartoVoyager : PROVIDERS.osm,
  satellite: PROVIDERS.esriImagery
};

// Map style when the app opens: 'satellite', 'dark' or 'light'.
// (Once you pick a style in the layers menu, the app remembers your choice on that phone.)
export const DEFAULT_BASEMAP = 'satellite';

// "Asia" button: the box it zooms to (south-west, north-east).
export const ASIA_BOUNDS = [[0.5, 97], [21.5, 111]];

// Colours (keep in sync with css/app.css)
export const COLORS = {
  flight: '#ff8a3d',
  ground: '#55d0c8'
};

// Country colours, in the order the trip reaches each country (see js/countries.js).
// Bright enough to read on the dark, street and satellite maps.
export const COUNTRY_PALETTE = ['#ff8a3d', '#ffd166', '#ff6b8b', '#b48cff', '#5ec8ff', '#7ee081'];
