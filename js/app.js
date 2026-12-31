// App start-up: load the trip, draw the map, wire up the buttons.
/* global L */
import { loadTrip, forgetSheetCsv } from './data-source.js';
import { BASEMAPS, ASIA_BOUNDS, CARTO_KEY, DEFAULT_BASEMAP } from './config.js';
import { createMap, setBasemap, drawRoute, drawPins, selectPin, currentBasemap, highlightLeg, markHere, startRouteDot } from './map.js';
import { initTimeline } from './timeline.js';
import { initTour } from './tour.js';
import { forgetKey } from './crypto.js';
import { initCard, openCard, closeCard, indexOfStop } from './card.js';
import { planTiles, saveTiles, cancelSave } from './offline-maps.js';
import { initOverview, openOverview } from './overview.js';
import { initPanels } from './panels.js';
import { countdown, bookings, nextUp } from './trip-stats.js';
import { initCountries, countries } from './countries.js';
import { initSheetApi, testConnection } from './sheet-api.js';
import { startMoney, unsent, forgetSheetCopy } from './money-store.js';
import * as planner from './planner.js';
import * as money from './money.js';
import { initQuickAdd, openQuickAdd } from './quickadd.js';
import { closeModal } from './ui.js';

const $ = s => document.querySelector(s);
const isWide = () => matchMedia('(min-width: 768px)').matches;

async function start() {
  let trip;
  try { trip = await loadTrip(askPassphrase); }
  catch (err) { document.body.classList.remove('locked'); $('#title-sub').textContent = 'Couldn’t load the trip data. ' + err.message; throw err; }
  $('#lock').hidden = true;
  document.body.classList.remove('locked');

  // Keep the legend and hint sitting just above the dock, whatever its height.
  // (When the dock is swiped away, only its small tab is left at the bottom.)
  const dock = $('#dock');
  const dockHidden = () => document.body.classList.contains('dock-hidden');
  const dockCover = () => $('#tabbar').offsetHeight + (dockHidden() ? 50 : dock.offsetHeight + 30); // the dock sits above the tab bar
  const setDockH = () => document.documentElement.style.setProperty('--dock-h', (dockHidden() ? 0 : dock.offsetHeight) + 'px');
  new ResizeObserver(setDockH).observe(dock);
  initPanels({ onChange: setDockH });
  setDockH();

  const map = createMap('map');
  // Start with the style picked in the layers menu on this phone, else the default from config.js.
  let saved = DEFAULT_BASEMAP;
  try { saved = localStorage.getItem('map-style') || DEFAULT_BASEMAP; } catch {}
  setBasemap(map, BASEMAPS[saved] ? saved : DEFAULT_BASEMAP);

  initCountries(trip);
  renderCountryKey();
  const { allPoints, legLines } = drawRoute(map, trip);
  const tripBounds = L.latLngBounds(allPoints);
  const { pins } = drawPins(map, trip, pin => {
    hideHint();
    openCard(indexOfStop(pin.stops[0].id));
  });

  // First view: the stops, close enough to tell them apart (the Trip button shows the flights from home too).
  renderTitle(trip);
  renderNextUp(trip); // before fitting, so the map leaves room for it
  fitAsia(false);

  initCard(trip, {
    onSelect(entry) {
      const pin = entry && pins.find(p => p.stops.some(s => s.id === entry.id));
      selectPin(pins, pin?.key ?? null);
      if (pin) keepVisible(pin.marker.getLatLng());
    }
  });
  map.on('click', closeCard);

  // ── "Where are we on…" slider + budget strip ──
  const pinFor = stop => pins.find(p => p.stops.some(s => s.id === stop.id));
  initTimeline(trip, {
    onWhere(w, quiet) {
      markHere(pins, pinFor(w.stop)?.key ?? null);
      highlightLeg(map, legLines, w.type === 'travel' && !quiet ? w.leg?.n : null);
    },
    onSettle(w) { const p = pinFor(w.stop); if (p) keepVisible(p.marker.getLatLng()); },
    onOpen(stop) { hideHint(); openCard(indexOfStop(stop.id)); }
  });

  // ── Moving vehicle: only travels the route during Play route (▶) ──
  const routeDot = startRouteDot(map, legLines);
  try { localStorage.removeItem('route-dot'); } catch {} // old on/off setting, no longer used

  try { localStorage.removeItem('show-money'); } catch {} // old "budget on the main screen" setting (the strip is in Money now)

  // ── Play route (the ▶ button) ──
  initTour({
    map, trip, legLines, routeDot, closeCard, openCard, indexOfStop,
    view: padding,
    pinLatLng: entry => pinFor(entry).marker.getLatLng(),
    selectPin: entry => selectPin(pins, entry ? pinFor(entry)?.key ?? null : null),
    highlightLeg: n => highlightLeg(map, legLines, n),
    // Where to centre the map so `latlng` sits in the middle of the uncovered part of the screen.
    centerFor(latlng, z) {
      const { paddingTopLeft: [l, t], paddingBottomRight: [r, b] } = padding();
      return map.unproject(map.project(latlng, z).add([(r - l) / 2, (b - t) / 2]), z);
    },
    onEnd: () => fitTrip(true)
  });

  // ── Title chip: tap for the trip overview ──
  initOverview(trip);
  const chip = $('.title-chip');
  chip.onclick = () => { hideHint(); openOverview(); };
  chip.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); chip.onclick(); } };
  addEventListener('online', () => renderTitle(trip));
  addEventListener('offline', () => renderTitle(trip));

  // ── "Next up": the next to-do with a date; tap for the whole list ──
  $('#next-up').onclick = () => { hideHint(); openOverview({ toTodos: true }); };
  document.addEventListener('todos-changed', () => renderNextUp(trip));
  // Phones keep the app in the background for days: bring the dates up to date when it comes back.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { renderTitle(trip); renderNextUp(trip); }
  });

  // ── Buttons ──
  $('#zoom-in').onclick = () => map.zoomIn();
  $('#zoom-out').onclick = () => map.zoomOut();
  $('#fit-asia').onclick = () => fitAsia(true);
  $('#fit-trip').onclick = () => fitTrip(true);

  function fitTo(bounds, animate) {
    const opts = { ...padding(), animate };
    animate ? map.flyToBounds(bounds, { ...opts, duration: 0.9 }) : map.fitBounds(bounds, opts);
  }
  function fitTrip(animate) { fitTo(tripBounds, animate); }
  function fitAsia(animate) { fitTo(ASIA_BOUNDS, animate); }

  // Where the title chip and "Next up" end, from the top of the screen.
  function topCover() { return $('.top-left').getBoundingClientRect().bottom; }

  // How much of the bottom of the screen is covered (card on phones, else the date dock).
  function bottomCover() {
    const open = document.body.classList.contains('card-open');
    if (open && !isWide()) return $('#sheet').offsetHeight;
    if (document.body.classList.contains('touring')) return $('#tour').offsetHeight + 30;
    return isWide() ? $('#tabbar').offsetHeight : dockCover();
  }

  // Leave room for the title chip, buttons, the dock and (if open) the card.
  function padding() {
    const open = document.body.classList.contains('card-open');
    const panelW = open && isWide() ? $('#sheet').offsetWidth : 0;
    // Extra room on the right for the home label and the buttons.
    return { paddingTopLeft: [24, isWide() ? 90 : topCover() + 24], paddingBottomRight: [70 + panelW + (isWide() ? 70 : 0), 20 + bottomCover()] };
  }

  // If a pin is hidden behind the card/dock, slide the map so it's in view.
  function keepVisible(latlng) {
    requestAnimationFrame(() => {
      const size = map.getSize();
      const open = document.body.classList.contains('card-open');
      const visible = isWide()
        ? { x0: 0, x1: size.x - (open ? $('#sheet').offsetWidth : 0), y0: 90, y1: size.y - (open ? 0 : dockCover()) }
        : { x0: 0, x1: size.x, y0: topCover(), y1: size.y - bottomCover() };
      const pt = map.latLngToContainerPoint(latlng);
      const m = 40;
      if (pt.x > visible.x0 + m && pt.x < visible.x1 - m && pt.y > visible.y0 + m && pt.y < visible.y1 - m) return;
      const target = L.point((visible.x0 + visible.x1) / 2, (visible.y0 + visible.y1) / 2);
      map.panBy(pt.subtract(target), { animate: true, duration: 0.5 });
    });
  }

  // ── Layers menu (basemap + offline) ──
  const pop = $('#layers-pop');
  $('#layers-btn').onclick = e => { e.stopPropagation(); pop.hidden = !pop.hidden; refreshLayerButtons(); };
  document.addEventListener('click', e => { if (!pop.hidden && !pop.contains(e.target)) pop.hidden = true; });
  pop.querySelectorAll('[data-basemap]').forEach(b => (b.onclick = () => {
    setBasemap(map, b.dataset.basemap);
    try { localStorage.setItem('map-style', b.dataset.basemap); } catch {} // remember this choice
    refreshLayerButtons();
  }));

  function refreshLayerButtons() {
    pop.querySelectorAll('[data-basemap]').forEach(b => b.classList.toggle('on', b.dataset.basemap === currentBasemap));
    const cfg = BASEMAPS[currentBasemap];
    const btn = $('#save-offline');
    if (saving) return;
    btn.disabled = !cfg.offline;
    const n = cfg.offline ? planTiles(currentBasemap, trip.stops).length : 0;
    let when = null; try { when = localStorage.getItem('offline-' + currentBasemap); } catch {}
    $('#save-status').textContent = !cfg.offline
      ? (currentBasemap === 'satellite' || CARTO_KEY
          ? 'Satellite can’t be pre-saved (Esri’s terms). Switch to Dark or Street. Areas you’ve viewed still work offline.'
          : 'Needs a free CARTO key in js/config.js (see README). Areas you’ve viewed still work offline.')
      : when ? `${cfg.label} map saved ${new Date(when).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}. Tap again to top up.`
             : `${cfg.label} map: about ${n.toLocaleString()} tiles (~${Math.round(n * 0.025)} MB). Use Wi-Fi.`;
    btn.textContent = 'Save maps for offline';
  }

  let saving = false;
  $('#save-offline').onclick = async () => {
    const btn = $('#save-offline');
    if (saving) { cancelSave(); return; }
    saving = true;
    btn.textContent = 'Cancel';
    const urls = planTiles(currentBasemap, trip.stops);
    const res = await saveTiles(urls, (done, total) => {
      $('#save-status').textContent = `Saving ${BASEMAPS[currentBasemap].label} map… ${done.toLocaleString()} / ${total.toLocaleString()}`;
    });
    saving = false;
    if (!res.cancelled && res.failed < 20) { try { localStorage.setItem('offline-' + currentBasemap, new Date().toISOString()); } catch {} }
    refreshLayerButtons();
    if (res.cancelled) $('#save-status').textContent = 'Stopped. Tap again to finish (already-saved tiles are kept).';
    else if (res.failed) $('#save-status').textContent += ` (${res.failed} tiles failed — try again later)`;
  };

  // Legend: one coloured flag per country (the pin colours).
  function renderCountryKey() {
    $('#lg-countries').innerHTML = countries()
      .map(c => `<span title="${c.name}"><i class="lg-dot" style="--c:${c.color}"></i>${c.flag}</span>`).join('');
  }

  // ── Google Sheet: private connection (see js/sheet-api.js) ──
  initSheetApi(trip);
  let testing = false;
  $('#sheet-test').onclick = async () => {
    if (testing) return;
    testing = true;
    const btn = $('#sheet-test'), status = $('#sheet-status');
    btn.disabled = true;
    status.className = 'pop-note';
    status.textContent = 'Testing: reading Expenses, then adding and deleting a test row…';
    try {
      status.textContent = await testConnection();
      status.classList.add('ok');
    } catch (err) {
      status.textContent = 'Not connected. ' + err.message;
      status.classList.add('bad');
    } finally {
      btn.disabled = false;
      testing = false;
    }
  };

  // ── Tabs: Map | Planner | Money ──
  initQuickAdd(trip);
  planner.initPlanner(trip);
  money.initMoney(trip);
  startMoney(); // reads the sheet, sends anything waiting, gets today's exchange rates
  let firstPlanner = true;
  const showTab = name => {
    document.querySelectorAll('#tabbar [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === name));
    $('#planner-screen').hidden = name !== 'planner';
    $('#money-screen').hidden = name !== 'money';
    $('#fab').hidden = name === 'map';
    document.body.dataset.tab = name;
    closeModal();
    if (name !== 'map') closeCard();
    if (name === 'planner') { planner.render(); if (firstPlanner) { firstPlanner = false; planner.scrollToToday(); } }
    if (name === 'money') money.render();
  };
  document.querySelectorAll('#tabbar [data-tab]').forEach(b => b.onclick = () => showTab(b.dataset.tab));
  $('#fab').onclick = openQuickAdd;
  showTab('map');

  // ── Lock this phone again (it will ask for the passphrase next time) ──
  // The saved copy of the sheet goes too (it isn't locked). It's read again after unlocking, when online.
  $('#forget-btn').onclick = () => {
    const n = unsent();
    if (n && !confirm(`${n === 1 ? '1 entry hasn’t' : `${n} entries haven’t`} reached the sheet yet. ${n === 1 ? 'It stays' : 'They stay'} on this phone and will be sent after you unlock it again. Lock anyway?`)) return;
    forgetKey(); forgetSheetCopy(); forgetSheetCsv();
    location.reload();
  };

  // ── First-time hint ──
  let seen = false; try { seen = localStorage.getItem('hint-seen'); } catch {}
  if (!seen) $('#hint').hidden = false;
  $('#hint').onclick = hideHint;
  function hideHint() { $('#hint').hidden = true; try { localStorage.setItem('hint-seen', '1'); } catch {} }

  // Handy for testing in the browser console.
  window.tripApp = { map, trip, pins, openCard };
}

// "<trip title>" / "<travellers> · N days to go · 3 of 12 stays booked ›"
function renderTitle(trip) {
  const t = trip.trip, c = countdown(trip), b = bookings(trip);
  const esc = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  $('#title-main').textContent = t.title;
  document.title = t.title;
  const booked = b.booked < b.total ? ` · ${b.booked} of ${b.total} stays booked` : ' · all booked';
  $('#title-sub').innerHTML = `${esc(t.travellers)} · <b>${c.text}</b>${booked}${navigator.onLine ? '' : ' · <span class="offline">offline</span>'} <span class="chip-more">›</span>`;
}

// "Next up · by Jan 31 · 5 more" / "<the to-do, in short>". Hidden when nothing with a date is left.
function renderNextUp(trip) {
  const n = nextUp(trip), el = $('#next-up');
  el.hidden = !n;
  if (!n) return;
  el.classList.toggle('soon', n.due.days <= 7);
  $('#next-when').textContent = `Next up · ${n.due.label}${n.others ? ` · ${n.others} more` : ''}`;
  $('#next-what').textContent = n.due.short;
}

// The lock screen. Resolves with the typed passphrase; `message` shows after a wrong try.
function askPassphrase(message) {
  document.body.classList.add('locked');
  $('#title-sub').textContent = 'Locked';
  const form = $('#lock'), input = $('#lock-input'), btn = $('#lock-btn');
  form.hidden = false;
  $('#lock-error').textContent = message;
  btn.disabled = false; btn.textContent = 'Unlock';
  if (message) input.select(); else input.focus();
  return new Promise(resolve => {
    form.onsubmit = e => {
      e.preventDefault();
      btn.disabled = true; btn.textContent = 'Unlocking…';
      resolve(input.value);
    };
  });
}

start();

// Offline support (see sw.js). Only on http(s), not when opening the file directly.
// Updates: phones often bring the app back from the background instead of relaunching it, which never
// checks for a new version. So check on start and every time the app comes back to the front, and when a
// new version has taken over, reload once so it shows straight away (not only on the next launch).
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  const sw = navigator.serviceWorker;
  const hadController = !!sw.controller; // false on the very first visit: nothing to refresh then
  let reloading = false;
  // Only boxes on screen count (the lock screen keeps its passphrase box, hidden, after unlocking).
  const typing = () => [...document.querySelectorAll('input[type=password], input[type=text]')].some(i => i.value && i.offsetParent !== null);
  const reloadNow = () => { if (reloading) return; reloading = true; location.reload(); };

  sw.register('sw.js').then(reg => {
    const check = () => reg.update().catch(() => {}); // offline: just try again next time
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    setInterval(check, 60 * 60 * 1000); // and hourly while it stays open
  }).catch(err => console.warn('Service worker failed', err));

  sw.addEventListener('controllerchange', () => {
    if (!hadController) return;
    if (!typing()) return reloadNow();
    // Don't wipe a passphrase being typed: refresh the next time the app goes to the background.
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') reloadNow(); });
  });

  // Show which version this phone is running (layers menu).
  sw.addEventListener('message', e => {
    if (e.data && e.data.version) document.querySelector('#app-version').textContent = 'App version ' + e.data.version;
  });
  sw.ready.then(() => sw.controller && sw.controller.postMessage('version'));
}
