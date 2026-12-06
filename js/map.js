// The map itself: base tiles, the route line, numbered pins and their labels.
/* global L */
import { BASEMAPS, COLORS } from './config.js';
import { latLng, greatCircle, bend, arc } from './geo.js';
import { vehiclesFor, vehicleHtml } from './vehicles.js';
import { countryColor } from './countries.js';

export function createMap(el) {
  const map = L.map(el, {
    zoomControl: false,          // we draw our own buttons
    attributionControl: true,
    minZoom: 1.5,
    maxZoom: 19,
    zoomSnap: 0.25,              // smoother pinch-zoom endings
    zoomDelta: 1,
    wheelPxPerZoomLevel: 90,
    worldCopyJump: false,        // we handle the date line ourselves (see geo.js)
    maxBounds: [[-75, -40], [82, 420]],
    maxBoundsViscosity: 0.7,
    tap: true
  });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  return map;
}

// ── Base tiles ───────────────────────────────────────────────

// A tile layer that repaints each tile once, when it loads (see `recolor` in config.js).
// Cheaper on phones than a live CSS filter, which would be re-applied while zooming.
const RecolorTileLayer = L.TileLayer.extend({
  createTile(coords, done) {
    const canvas = document.createElement('canvas');
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      try {
        const px = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = px.data, [R, G, B] = this.options.recolor;
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], b = d[i + 2];
          d[i] = R[0] * r + R[1] * b + R[2] * 255;     // the browser clamps to 0–255
          d[i + 1] = G[0] * r + G[1] * b + G[2] * 255;
          d[i + 2] = B[0] * r + B[1] * b + B[2] * 255;
        }
        ctx.putImageData(px, 0, 0);
      } catch { /* if the pixels can't be read, show the tile as it is */ }
      done(null, canvas);
    };
    img.onerror = e => done(e, canvas);
    img.src = this.getTileUrl(coords);
    return canvas;
  }
});

let currentLayer = null;
export let currentBasemap = 'dark';

export function setBasemap(map, key) {
  const cfg = BASEMAPS[key];
  const opts = {
    maxNativeZoom: cfg.maxNativeZoom,
    maxZoom: 19,
    crossOrigin: true,     // lets the service worker store tiles efficiently
    keepBuffer: 3,
    updateWhenIdle: false  // load tiles while panning (feels smoother on phones)
  };
  // Some providers keep place names on a separate transparent layer drawn on top.
  const Tiles = cfg.recolor ? RecolorTileLayer : L.TileLayer;
  const layer = cfg.labelsUrl
    ? L.layerGroup([
        L.tileLayer(cfg.url, { ...opts, className: cfg.className, attribution: cfg.attribution }),
        L.tileLayer(cfg.labelsUrl, { ...opts, className: cfg.className + ' tiles-labels' })
      ])
    : new Tiles(cfg.url, { ...opts, className: cfg.className, attribution: cfg.attribution, recolor: cfg.recolor });
  layer.addTo(map);
  if (!layer.once) layer.once = (ev, fn) => layer.getLayers()[0].once(ev, fn);
  if (currentLayer) { const old = currentLayer; layer.once('load', () => map.removeLayer(old)); setTimeout(() => map.hasLayer(old) && map.removeLayer(old), 3000); }
  currentLayer = layer;
  currentBasemap = key;
  document.documentElement.dataset.basemap = key;
}

// ── Route ────────────────────────────────────────────────────
// Each leg is made of one or more segments (more when it has named 'via' points), and each segment
// has its own vehicle: e.g. a bus to a port town, then a ferry to an island.
// Ground legs can also have a 'road': [lat, lng] points the line follows so a bus stays on land.
// For a leg with 'via' points, 'road' has one list per segment ([] for a ferry crossing).
// Returns every point drawn (so "Trip" can zoom to fit the whole thing) and the legs.
export function drawRoute(map, trip) {
  const byId = { home: trip.home };
  trip.stops.forEach(s => (byId[s.id] = s));
  const allPoints = [], legLines = [], vehicleMarkers = [];
  const group = L.layerGroup().addTo(map);
  const vehicleLayer = L.layerGroup().addTo(map);

  for (const leg of trip.legs) {
    const stops = [byId[leg.from], ...(leg.via || []), byId[leg.to]].map(latLng);
    const raw = leg.road || [];
    const perSeg = raw.some(p => !p.length || Array.isArray(p[0])) ? raw : [raw];
    const road = i => (perSeg[i] || []).map(([lat, lng]) => latLng({ lat, lng }));
    const vehicles = vehiclesFor(leg);
    const segments = [];

    if (leg.pacific) {
      // The two long-haul flights: real great-circle curves, nudged apart so they don't overlap.
      const line = bend(greatCircle(stops[0], stops[stops.length - 1]), leg.pacific === 'outbound' ? 2.5 : -2.5);
      segments.push({ line, vehicle: 'plane' });
    } else {
      for (let i = 0; i < stops.length - 1; i++) {
        segments.push({
          // flights: gentle arcs; ground legs: straight lines
          line: leg.kind === 'flight' ? arc(stops[i], stops[i + 1], 0.18) : [stops[i], ...road(i), stops[i + 1]],
          vehicle: vehicles[Math.min(i, vehicles.length - 1)]
        });
      }
    }
    const line = segments.flatMap((s, i) => (i ? s.line.slice(1) : s.line));

    const color = leg.kind === 'flight' ? COLORS.flight : COLORS.ground;
    const tip = `${leg.mode} · ${leg.status}`;
    // Soft glow underneath, then the crisp line on top.
    const glow = L.polyline(line, { color, weight: 9, opacity: 0.16, interactive: false, className: 'route-glow' }).addTo(group);
    const main = L.polyline(line, {
      color, weight: leg.kind === 'flight' ? 2.6 : 2.4, opacity: 0.95,
      dashArray: leg.kind === 'flight' ? null : '6 7', lineCap: 'round',
      className: `route-${leg.kind}`
    }).bindTooltip(tip, { sticky: true, className: 'route-tip' }).addTo(group);
    legLines.push({ leg, line, segments, paths: [glow, main] });

    // A vehicle icon in the middle of each segment (shown when there's room — see below).
    for (const seg of segments) {
      const { at, angle } = pointAlong(map, seg.line, 0.5);
      const marker = L.marker(at, {
        icon: L.divIcon({ className: 'veh-marker', iconSize: [24, 24], iconAnchor: [12, 12], html: vehicleHtml(seg.vehicle, leg.kind) }),
        interactive: false, keyboard: false
      });
      marker.on('add', () => turn(marker, seg.vehicle, angle));
      vehicleMarkers.push({ marker, seg, leg });
    }

    // Small dots for in-between points (a port, a connecting airport).
    (leg.via || []).forEach(v => {
      L.circleMarker(latLng(v), { radius: 3, color, weight: 1.5, fillColor: '#0b1a2e', fillOpacity: 1 })
        .bindTooltip(v.name, { direction: 'top', className: 'route-tip' }).addTo(group);
    });
    allPoints.push(...line);
  }

  // Only show a segment's icon when that segment is long enough on screen (≥ 70 px),
  // so zoomed-out views don't fill up with icons sitting on top of the pins.
  function showVehicles() {
    for (const v of vehicleMarkers) {
      const a = map.latLngToLayerPoint(v.seg.line[0]);
      const b = map.latLngToLayerPoint(v.seg.line[v.seg.line.length - 1]);
      const long = a.distanceTo(b) >= 70 || v.leg.pacific;
      if (long && !vehicleLayer.hasLayer(v.marker)) vehicleLayer.addLayer(v.marker);
      if (!long && vehicleLayer.hasLayer(v.marker)) vehicleLayer.removeLayer(v.marker);
    }
  }
  map.on('zoomend', showVehicles);
  map.whenReady(showVehicles);

  return { allPoints, legLines };
}

// The point `f` of the way along a line (0–1, by distance), and the screen direction there.
function pointAlong(map, line, f) {
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const d = f * cum[cum.length - 1];
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const t = (d - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
  const a = line[i - 1], b = line[i];
  return { at: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], angle: heading(map, a, b) };
}

// Screen direction from a to b in degrees (0 = up, 90 = right). Same at every zoom level.
function heading(map, a, b) {
  const p = map.project(a, 0), q = map.project(b, 0);
  return Math.atan2(q.x - p.x, -(q.y - p.y)) * 180 / Math.PI;
}

// Planes point the way they fly; other vehicles stay upright.
function turn(marker, vehicle, angle) {
  const el = marker.getElement()?.querySelector('.veh');
  if (el) el.style.transform = vehicle === 'plane' ? `rotate(${angle}deg)` : '';
}

// Date slider on a travel day: brighten that leg, fade the others. Pass null to reset.
export function highlightLeg(map, legLines, n) {
  map.getContainer().classList.toggle('route-focus', n != null);
  legLines.forEach(l => l.paths.forEach(p => p.getElement()?.classList.toggle('active', l.leg.n === n)));
}

// ── Moving vehicle ───────────────────────────────────────────
// A little plane / bus / ferry / train / car that travels the whole route, one leg every
// ~4 s, then loops. Each leg gets the same time so the long Pacific flights don't hog it.
export function startRouteDot(map, legLines) {
  const SECONDS_PER_LEG = 4; // higher = slower
  // Flatten each leg into points that remember which segment (vehicle) they belong to,
  // with running distances so the vehicle moves at an even pace.
  const legs = legLines.map(({ leg, segments }) => {
    const pts = [], seg = [];
    segments.forEach((s, si) => s.line.forEach((p, i) => { if (si && !i) return; pts.push(p); seg.push(si); }));
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { leg, segments, pts, seg, cum, total: cum[cum.length - 1] || 1 };
  });

  const mover = L.marker(legs[0].pts[0], {
    icon: L.divIcon({ className: 'veh-marker veh-moving', iconSize: [30, 30], iconAnchor: [15, 15], html: '' }),
    interactive: false, keyboard: false, zIndexOffset: 500
  });
  let shown = null; // which vehicle the icon is currently drawing

  let raf = null, t0 = null, last = 0;
  let looping = false;   // the endless loop (layers menu toggle)
  let solo = null;       // { i, t0, dur, done } while "Play route" drives one leg

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (now - last < 33) return; // ~30 fps is plenty and saves battery
    last = now;
    let L_, f;
    if (solo) {
      solo.t0 ??= now;
      L_ = legs[solo.i];
      f = Math.min(1, (now - solo.t0) / solo.dur);
      if (f >= 1 && solo.done) { solo.done(); solo.done = null; }
    } else {
      t0 ??= now;
      const t = ((now - t0) / 1000 / SECONDS_PER_LEG) % legs.length;
      L_ = legs[Math.floor(t)];
      f = t % 1;
    }
    const ease = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2; // slow out of / into each stop
    const d = ease * L_.total;
    let i = 1;
    while (i < L_.cum.length - 1 && L_.cum[i] < d) i++;
    const k = (d - L_.cum[i - 1]) / ((L_.cum[i] - L_.cum[i - 1]) || 1);
    const a = L_.pts[i - 1], b = L_.pts[i];
    mover.setLatLng([a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k]);

    const vehicle = L_.segments[L_.seg[i]].vehicle;
    const key = vehicle + L_.leg.kind;
    const el = mover.getElement();
    if (el && shown !== key) { el.innerHTML = vehicleHtml(vehicle, L_.leg.kind); shown = key; }
    turn(mover, vehicle, heading(map, a, b));
  }
  function run() { if (!raf) { shown = null; map.addLayer(mover); raf = requestAnimationFrame(frame); } }
  function halt() { cancelAnimationFrame(raf); raf = null; map.removeLayer(mover); }

  return {
    start() { looping = true; if (!solo) { t0 = null; run(); } },
    stop() { looping = false; if (!solo) halt(); },
    // Play route: move along leg n once, over `seconds`. Resolves when it arrives.
    playLeg(n, seconds) {
      return new Promise(done => {
        solo = { i: legs.findIndex(l => l.leg.n === n), t0: null, dur: seconds * 1000, done };
        run();
      });
    },
    // Play route finished: go back to the loop (if it's switched on) or hide.
    endSolo() { solo = null; t0 = null; looping ? run() : halt(); }
  };
}

// ── Pins ─────────────────────────────────────────────────────
// One pin per place, in its country's colour. A city visited twice (e.g. stops 1 and 3) gets
// one pin labelled "1·3". When zoomed out, pins that would sit on top of each other join into
// one bubble (flag + stop numbers); tap it to zoom in. See `regroup` below.
const PIN_GAP = 8;    // px of space wanted between pins of the same country
let S = null;         // { map, pins, onTap, onGroup, layer, visible }
let hereKey = null, lastSelected = null;

export function drawPins(map, trip, onTap, { onGroup } = {}) {
  const groups = new Map();
  trip.stops.forEach(s => {
    if (!groups.has(s.pin)) groups.set(s.pin, []);
    groups.get(s.pin).push(s);
  });

  const pins = [];

  // Home — house icon.
  const home = trip.home;
  pins.push(makePin(map, {
    key: 'home', stops: [home], latlng: latLng(home), label: home.city, always: true, order: 0,
    status: home.status, country: null,
    inner: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M12 3 2.5 11h2.8v9h5.2v-5.5h3V20h5.2v-9h2.8z"/></svg>'
  }, onTap));

  for (const [key, stops] of groups) {
    const first = stops[0];
    pins.push(makePin(map, {
      key, stops, latlng: latLng(first), label: first.city,
      always: stops.some(s => s.alwaysLabel), order: first.order,
      status: stops.every(s => s.status === 'booked') ? 'booked' : 'planned',
      country: first.country, flag: first.flag || '', color: countryColor(first.country),
      inner: `<span class="pin-num">${stops.map(s => s.order).join('·')}</span>`,
      wide: stops.length > 1
    }, onTap));
  }

  S = { map, pins, onTap, onGroup, layer: L.layerGroup().addTo(map), visible: pins };
  const relabel = () => { regroup(); updateLabels(); };
  map.on('zoomend', relabel);
  map.whenReady(() => requestAnimationFrame(relabel));
  return { pins, relabel };
}

function makePin(map, p, onTap) {
  const icon = L.divIcon({
    className: 'pin-marker',
    iconSize: [44, 44],     // 44px = comfortable touch target
    iconAnchor: [22, 22],
    html: `<button class="pin ${p.status}${p.wide ? ' wide' : ''}"${p.color ? ` style="--c:${p.color}"` : ''} aria-label="${p.label}">${p.inner}</button>
           <span class="pin-label">${p.label}</span>`
  });
  // Not added to the map here: regroup() adds the pins that aren't inside a bubble.
  const marker = L.marker(p.latlng, { icon, riseOnHover: true, keyboard: false, zIndexOffset: p.always ? 200 : 0 });
  marker.on('click', () => onTap(p));
  p.marker = marker;
  return p;
}

// Joins overlapping pins. First pins of the same country (→ "🇰🇭 4–7"), then anything still
// overlapping, across countries (→ all their flags, ringed in their colours). Home and the
// selected pin always stay on their own.
function regroup() {
  if (!S || !S.map._loaded) return; // wait until the map has a view
  const { map, pins } = S;
  const pt = p => map.latLngToLayerPoint(p.latlng);
  const free = pins.filter(p => p.key !== 'home' && p.key !== lastSelected);

  // Pass 1: same country.
  let items = [];
  for (const c of new Set(free.map(p => p.country))) {
    const list = free.filter(p => p.country === c);
    for (const comp of components(list.map(p => ({ members: [p], at: pt(p) })), PIN_GAP)) items.push(comp);
  }
  // Pass 2: whatever still overlaps (bubbles are wider than pins).
  items = components(items, 6);

  S.layer.clearLayers();
  const visible = pins.filter(p => !free.includes(p));
  for (const it of items) {
    if (it.members.length === 1) { visible.push(it.members[0]); continue; }
    visible.push(makeBubble(it.members));
  }
  for (const p of pins) {
    const show = visible.includes(p);
    if (show && !p.marker._map) map.addLayer(p.marker);
    if (!show && p.marker._map) map.removeLayer(p.marker);
  }
  S.visible = visible;
  applyState();
}

// Groups items that would touch (closer than their two half-widths + `gap` px), and chains of
// them, into one item. A pin is ~26 px wide, a bubble ~60.
const half = it => (it.members.length > 1 ? 32 : 13);
function components(items, gap) {
  const out = [];
  const left = [...items];
  while (left.length) {
    const group = [left.shift()];
    for (let i = 0; i < group.length; i++) {
      for (let j = left.length - 1; j >= 0; j--) {
        if (group[i].at.distanceTo(left[j].at) < half(group[i]) + half(left[j]) + gap) group.push(left.splice(j, 1)[0]);
      }
    }
    const members = group.flatMap(g => g.members);
    const at = members.length === 1 ? group[0].at
      : group.reduce((a, g) => a.add(g.at.multiplyBy(g.members.length)), L.point(0, 0)).divideBy(members.length);
    out.push({ members, at });
  }
  return out;
}

function makeBubble(members) {
  const { map } = S;
  const stops = members.flatMap(p => p.stops).sort((a, b) => a.order - b.order);
  const nums = stops.map(s => s.order);
  const range = nums.length > 1 ? `${nums[0]}–${nums[nums.length - 1]}` : `${nums[0]}`;
  const ctry = [...new Map([...members].sort((a, b) => a.order - b.order).map(p => [p.country, p])).values()];
  const one = ctry.length === 1;
  const lat = members.reduce((a, p) => a + p.latlng[0], 0) / members.length;
  const lng = members.reduce((a, p) => a + p.latlng[1], 0) / members.length;
  const status = members.every(p => p.status === 'booked') ? 'booked' : 'planned';
  const label = one ? (members.length === 2 ? members.map(p => p.label).join(' · ') : ctry[0].country) : `${stops.length} stops`;
  const ring = one ? '' : `--ring:conic-gradient(${ctry.map((p, i) => `${p.color} ${i / ctry.length * 360}deg ${(i + 1) / ctry.length * 360}deg`).join(',')});`;
  const style = `--c:${one ? ctry[0].color : '#fff'};${ring}`;
  const b = {
    key: 'group:' + members.map(p => p.key).join('+'), members, latlng: [lat, lng], label,
    always: members.some(p => p.always), order: Math.min(...members.map(p => p.order)), bubble: true
  };
  const icon = L.divIcon({
    className: 'pin-marker',
    iconSize: [44, 44], iconAnchor: [22, 22],
    html: `<button class="pin wide bubble ${one ? status : 'multi'}" style="${style}" aria-label="${label}: stops ${range}. Tap to zoom in">` +
          `<span class="pin-flags">${ctry.map(p => p.flag).join('')}</span><span class="pin-num">${range}</span></button>` +
          `<span class="pin-label">${label}</span>`
  });
  // zIndexOffset 600: above the vehicle icons on the route.
  b.marker = L.marker(b.latlng, { icon, keyboard: false, zIndexOffset: 600 }).addTo(S.layer);
  // The bubble is wider than a pin: put its label just past its right edge.
  const el = b.marker.getElement(), btn = el?.querySelector('.pin');
  if (btn) el.querySelector('.pin-label').style.left = `calc(50% + ${Math.round(btn.offsetWidth / 2) + 6}px)`;
  b.marker.on('click', () => {
    const bounds = L.latLngBounds(members.map(p => p.latlng));
    S.onGroup ? S.onGroup(bounds, members) : map.flyToBounds(bounds, { padding: [60, 60] });
  });
  return b;
}

// Re-applies the selected / "here" looks (pins lose them when they're re-added to the map).
function applyState() {
  for (const v of S.visible) {
    const el = v.marker.getElement();
    if (!el) continue;
    const has = k => v.bubble ? v.members.some(p => p.key === k) : v.key === k;
    el.classList.toggle('selected', !v.bubble && v.key === lastSelected);
    el.classList.toggle('here', has(hereKey));
    if (!v.bubble) v.marker.setZIndexOffset(v.key === lastSelected ? 1000 : (v.always ? 200 : 0));
  }
}

// Highlight the selected pin (white, a bit bigger). It leaves any bubble it was in.
export function selectPin(pins, key) {
  lastSelected = key;
  regroup();
  updateLabels();
}

// Date slider: a pulsing ring on the pin (or bubble) where we'll be that day (null = none).
export function markHere(pins, key) {
  hereKey = key;
  if (S) applyState();
  updateLabels();
}

// Hide labels that would overlap when zoomed out. Home and stops marked alwaysLabel
// (and the selected stop) always win; the rest go in travel order.
function updateLabels() {
  if (!S) return;
  const isHere = v => v.bubble ? v.members.some(p => p.key === hereKey) : v.key === hereKey;
  const items = S.visible.map(v => {
    const el = v.marker.getElement();
    return { p: v, label: el?.querySelector('.pin-label'), dot: el?.querySelector('.pin') };
  }).filter(i => i.label);

  items.forEach(i => i.label.classList.remove('hidden'));
  items.forEach(i => { i.r = i.label.getBoundingClientRect(); i.d = i.dot.getBoundingClientRect(); });

  const rank = i => (i.p.key === lastSelected ? -3 : isHere(i.p) ? -2 : i.p.always ? -1 : i.p.order);
  const placed = [];
  const hit = (a, b) => !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);

  for (const i of [...items].sort((a, b) => rank(a) - rank(b))) {
    const must = i.p.always || i.p.key === lastSelected || isHere(i.p);
    const clash = placed.some(r => hit(i.r, r)) ||
                  items.some(o => o !== i && hit(i.r, o.d));   // never cover another pin
    if (clash && !must) i.label.classList.add('hidden');
    else placed.push(i.r);
  }
}
