// Loads the trip. The rest of the app only calls loadTrip(), so the source can be swapped here.
import { DATA_SOURCE } from './config.js';
import { unlockWithSavedKey, unlockWithPassphrase } from './crypto.js';

// askPassphrase(message) shows the lock screen and resolves with what was typed.
export async function loadTrip(askPassphrase) {
  // 'no-cache' = always ask the server for the newest copy (the service worker falls back
  // to the saved copy when offline).
  const res = await fetch(DATA_SOURCE.url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Couldn't load ${DATA_SOURCE.url} (${res.status})`);
  const box = await res.json();

  // Unlock: with the key this phone saved last time, else ask for the passphrase.
  let trip = await unlockWithSavedKey(box);
  let message = '';
  while (!trip) {
    const passphrase = await askPassphrase(message);
    try { trip = await unlockWithPassphrase(box, passphrase); }
    catch { message = 'That passphrase didn’t work. Check it and try again.'; }
  }

  // Google Sheet (optional): its link is kept INSIDE the locked data (trip.sheetCsvUrl),
  // so only someone with the passphrase can find it. config.js can also give one.
  const sheetUrl = trip.sheetCsvUrl || (DATA_SOURCE.type === 'sheet-csv' && DATA_SOURCE.sheetCsvUrl);
  if (sheetUrl) {
    const csv = await fetchSheet(sheetUrl);
    if (csv) applySheetOverrides(trip, parseCsv(csv));
  }
  return normalise(trip);
}

// Newest sheet when online (gives up after 6 s), else the copy saved last time on this phone.
const SHEET_STORE = 'sheet-csv';
async function fetchSheet(url) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 6000);
    const res = await fetch(url, { cache: 'no-cache', signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) throw new Error(res.status);
    const csv = await res.text();
    if (!/^\s*id\b/i.test(csv)) throw new Error('not the trip sheet'); // e.g. a Google error page
    try { localStorage.setItem(SHEET_STORE, csv); } catch {}
    return csv;
  } catch (err) {
    console.warn('Google Sheet not reachable, using the last saved copy', err);
    try { return localStorage.getItem(SHEET_STORE); } catch { return null; }
  }
}

export function forgetSheetCsv() { try { localStorage.removeItem(SHEET_STORE); } catch {} }

// Sheet rows are matched to stops by the `id` column (e.g. "stop-1"). If the row also has a
// `city`, it must match that stop's city, so a moved row can't put dates on the wrong stop.
// Filled-in cells replace the locked value; empty cells keep it.
const SHEET_FIELDS = ['status', 'title', 'start', 'end', 'nights', 'costCad'];
const ISO = /^\d{4}-\d{2}-\d{2}$/;
function applySheetOverrides(trip, rows) {
  for (const row of rows) {
    const stop = trip.stops.find(s => s.id === (row.id || '').trim());
    if (!stop) continue;
    const city = (row.city || '').trim().toLowerCase();
    if (city && !stop.city.toLowerCase().startsWith(city) && !city.startsWith(stop.city.toLowerCase())) {
      console.warn(`Sheet row "${row.id}" says ${row.city}, expected ${stop.city}: skipped`);
      continue;
    }
    for (const f of SHEET_FIELDS) {
      const v = (row[f] ?? '').trim();
      if (v === '' || v.startsWith('#')) continue;               // empty, or a sheet error like #REF!
      if (f === 'nights' || f === 'costCad') {
        const n = Number(v.replace(/[^0-9.]/g, ''));
        if (Number.isFinite(n)) stop[f] = n;
      } else if (f === 'start' || f === 'end') {
        if (ISO.test(v)) stop[f] = v;
      } else if (f === 'status') {
        stop.status = /book/i.test(v) ? 'booked' : 'planned';
      } else stop[f] = v;
    }
  }
}

// Small CSV parser (handles quoted cells with commas/newlines). First row = headers.
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ''])));
}

// Fill in defaults so the rest of the code can rely on them.
function normalise(trip) {
  trip.stops.forEach(s => {
    s.pin = s.pin || s.id;
    s.stay = s.stay || []; s.notes = s.notes || []; s.todo = s.todo || []; s.dates = s.dates || [];
  });
  trip.stops.sort((a, b) => a.order - b.order);
  // Stops are numbered by place: several stays in one city (same pin) share one number.
  // s.num = place number, s.visit / s.visits = which stay in that place, trip.placeCount = places.
  const places = new Map();
  trip.stops.forEach(s => { if (!places.has(s.pin)) places.set(s.pin, []); places.get(s.pin).push(s); });
  [...places.values()].forEach((list, i) => list.forEach((s, j) => Object.assign(s, { num: i + 1, visit: j + 1, visits: list.length })));
  trip.placeCount = places.size;
  // Legs are numbered by position, so the route, date slider and Play route always agree.
  trip.legs.forEach((l, i) => (l.n = i));
  return trip;
}
