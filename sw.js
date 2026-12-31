// Service worker: makes the app work offline.
//
//  • App files (HTML/CSS/JS/icons): served from storage instantly, refreshed in the background.
//    → after you push a change, bump VERSION: the app checks for it on start and whenever it comes back
//      to the front, and reloads once when the new version takes over.
//  • data/trip.enc.json (the locked trip): always tries the network first, so your edits show up right away;
//    falls back to the saved copy offline.
//  • Map tiles: served from storage if we have them; every tile you look at is kept
//    (up to MAX_RUNTIME_TILES, oldest dropped first — like a normal browser cache).
//    "Save maps for offline" fills a separate, permanent store (CARTO only).

const VERSION = 'v35'; // bump this after changing app files to force phones to refresh
const SHELL = 'shell-' + VERSION;
const FONTS = 'fonts';
const TILES_RUNTIME = 'tiles-runtime';   // tiles you've viewed (trimmed)
const TILES_SAVED = 'tiles-saved';       // "Save maps for offline" (kept)
const MAX_RUNTIME_TILES = 3000;
const TILE_HOSTS = ['basemaps.cartocdn.com', 'server.arcgisonline.com', 'tile.openstreetmap.org'];

const SHELL_FILES = [
  './', 'index.html', 'manifest.webmanifest',
  'css/app.css', 'css/money.css',
  'js/app.js', 'js/config.js', 'js/data-source.js', 'js/geo.js', 'js/map.js', 'js/card.js', 'js/offline-maps.js', 'js/timeline.js', 'js/vehicles.js', 'js/tour.js', 'js/crypto.js', 'js/trip-stats.js', 'js/overview.js', 'js/panels.js', 'js/countries.js', 'js/sheet-api.js',
  'js/money-store.js', 'js/ui.js', 'js/planner.js', 'js/quickadd.js', 'js/money.js',
  'vendor/leaflet/leaflet.js', 'vendor/leaflet/leaflet.css',
  'data/trip.enc.json',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'
];

self.addEventListener('install', e => {
  // cache: 'reload' = skip the browser's own HTTP cache so we store the newest files.
  e.waitUntil(caches.open(SHELL)
    .then(c => c.addAll(SHELL_FILES.map(u => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const key of await caches.keys())
      if (key.startsWith('shell-') && key !== SHELL) await caches.delete(key);
    await self.clients.claim();
  })());
});

// The page asks which version is running (shown in the layers menu).
self.addEventListener('message', e => {
  if (e.data === 'version' && e.source) e.source.postMessage({ version: VERSION });
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (TILE_HOSTS.includes(url.hostname)) return e.respondWith(tile(req));
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') return e.respondWith(staleWhileRevalidate(req, FONTS));
  if (url.origin !== location.origin) return; // everything else (the sheet, exchange rates): normal network

  if (url.pathname.endsWith('/data/trip.enc.json')) return e.respondWith(networkFirst(req));
  e.respondWith(staleWhileRevalidate(req, SHELL, req.mode === 'navigate'));
});

async function tile(req) {
  const hit = (await caches.match(req.url, { cacheName: TILES_SAVED })) ||
              (await caches.match(req.url, { cacheName: TILES_RUNTIME }));
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok || res.type === 'opaque') {
      const cache = await caches.open(TILES_RUNTIME);
      await cache.put(req.url, res.clone());
      if (Math.random() < 0.02) trim(cache); // now and then, drop the oldest tiles
    }
    return res;
  } catch {
    return new Response('', { status: 504 }); // offline and not saved: blank tile
  }
}

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - MAX_RUNTIME_TILES; i++) await cache.delete(keys[i]);
}

async function networkFirst(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(req.url.split('?')[0], res.clone());
    return res;
  } catch {
    return (await cache.match(req, { ignoreSearch: true })) || Response.error();
  }
}

async function staleWhileRevalidate(req, cacheName, isPage = false) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req, { ignoreSearch: true }) || (isPage && await cache.match('index.html'));
  // 'no-cache' = always check with the server (cheap: unchanged files come back as "not modified").
  const fresh = (isPage ? fetch(req.url, { cache: 'no-cache' }) : fetch(req, { cache: 'no-cache' })).then(res => {
    if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
    return res;
  }).catch(() => cached || Response.error());
  return cached || fresh;
}
