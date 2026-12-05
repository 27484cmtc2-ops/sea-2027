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

  if (DATA_SOURCE.type === 'sheet-csv' && DATA_SOURCE.sheetCsvUrl) {
    try {
      const csv = await (await fetch(DATA_SOURCE.sheetCsvUrl, { cache: 'no-cache' })).text();
      applySheetOverrides(trip, parseCsv(csv));
    } catch (err) {
      console.warn('Google Sheet not reachable, using trip.json only', err);
    }
  }
  return normalise(trip);
}

// Sheet rows are matched to stops by the `id` column (e.g. "siem-reap").
// Any of these columns that are filled in replace the trip.json value.
const SHEET_FIELDS = ['status', 'title', 'start', 'end', 'nights', 'costCad'];
function applySheetOverrides(trip, rows) {
  for (const row of rows) {
    const stop = trip.stops.find(s => s.id === (row.id || '').trim());
    if (!stop) continue;
    for (const f of SHEET_FIELDS) {
      const v = (row[f] ?? '').trim();
      if (v === '') continue;
      stop[f] = (f === 'nights' || f === 'costCad') ? Number(v.replace(/[^0-9.]/g, '')) : v;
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
    s.stay = s.stay || []; s.notes = s.notes || []; s.todo = s.todo || [];
  });
  trip.stops.sort((a, b) => a.order - b.order);
  return trip;
}
