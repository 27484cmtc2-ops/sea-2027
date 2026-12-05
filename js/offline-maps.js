// "Save maps for offline": politely pre-downloads map tiles for the trip region into the
// browser's storage, so the map still works with no data.
//
// What it saves (for the basemap you're looking at — Dark or Street):
//   • the whole region at zoom 4–8
//   • a few km around each stop at zoom 9–13 (city-level detail)
// It skips tiles you already have, downloads 2 at a time with a pause between them,
// and can be cancelled. Roughly 1,300 tiles / 20–40 MB.
import { BASEMAPS } from './config.js';

export const SAVED_CACHE = 'tiles-saved';     // must match sw.js
const RUNTIME_CACHE = 'tiles-runtime';        // must match sw.js
const REGION = { south: -1, north: 24, west: 96, east: 112 };
const CONCURRENCY = 2;
const PAUSE_MS = 120;

// Standard "slippy map" maths: lat/lng → tile x/y at zoom z.
const lng2x = (lng, z) => Math.floor((lng + 180) / 360 * 2 ** z);
const lat2y = (lat, z) => {
  const r = lat * Math.PI / 180;
  return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * 2 ** z);
};

// Build each tile URL exactly like Leaflet does, so the saved copy matches what the map asks for.
function tileUrl(cfg, z, x, y) {
  const subs = cfg.subdomains || '';
  const s = subs ? subs[Math.abs(x + y) % subs.length] : '';
  const r = (window.devicePixelRatio || 1) > 1 ? '@2x' : '';
  return cfg.url.replace('{s}', s).replace('{z}', z).replace('{x}', x).replace('{y}', y).replace('{r}', r);
}

export function planTiles(basemapKey, stops) {
  const cfg = BASEMAPS[basemapKey];
  const urls = new Set();
  for (let z = 4; z <= 8; z++) {
    for (let x = lng2x(REGION.west, z); x <= lng2x(REGION.east, z); x++)
      for (let y = lat2y(REGION.north, z); y <= lat2y(REGION.south, z); y++)
        urls.add(tileUrl(cfg, z, x, y));
  }
  for (const s of stops) {
    for (let z = 9; z <= 13; z++) {
      const r = z >= 12 ? 2 : 1; // a 5×5 block at city zooms, 3×3 above that
      const cx = lng2x(s.lng, z), cy = lat2y(s.lat, z);
      for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) urls.add(tileUrl(cfg, z, cx + dx, cy + dy));
    }
  }
  return [...urls];
}

let cancelled = false;
export const cancelSave = () => { cancelled = true; };

export async function saveTiles(urls, onProgress) {
  cancelled = false;
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {}); // ask the browser not to clear it
  const saved = await caches.open(SAVED_CACHE);
  const runtime = await caches.open(RUNTIME_CACHE);
  let done = 0, failed = 0, i = 0;

  async function worker() {
    while (i < urls.length && !cancelled) {
      const url = urls[i++];
      try {
        if (!(await saved.match(url))) {
          const hit = await runtime.match(url);
          if (hit) await saved.put(url, hit);
          else {
            const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
            if (res.ok) await saved.put(url, res); else failed++;
            await new Promise(r => setTimeout(r, PAUSE_MS));
          }
        }
      } catch { failed++; }
      onProgress(++done, urls.length, failed);
    }
  }
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return { done, failed, cancelled };
}
