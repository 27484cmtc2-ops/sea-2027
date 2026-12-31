// Private connection to the trip's Google Sheet, through the Apps Script in tools/apps-script/Code.gs.
// The script's address and token live INSIDE the locked trip data ("sheetApi": { "url", "token" }),
// so only someone with the passphrase can reach the sheet. Nothing here is published.
//
//   readTab(tab)              → [{ <header>: value, …, _row }]
//   appendRow(tab, row)       → { row, entryId }   (row = { "<header>": value }, matched by header name)
//   deleteRow(tab, entryId)   → { deleted }
// Each throws an Error with a plain-words message if it can't reach the sheet.

const TIMEOUT_MS = 20000;
let api = null;

export function initSheetApi(trip) {
  let s = trip && trip.sheetApi;
  // Testing on a computer only: a fake sheet server can stand in for the real one
  // (localStorage "test-sheet-api" = {"url": "http://localhost:…/exec", "token": "…"}).
  if (typeof location !== 'undefined' && location.hostname === 'localhost') try { s = JSON.parse(localStorage.getItem('test-sheet-api')) || s; } catch {}
  // https only (http://localhost is allowed for testing on a computer).
  api = s && /^(https:\/\/|http:\/\/localhost[:/])/.test(s.url || '') && s.token ? { url: s.url, token: s.token } : null;
}

export const sheetReady = () => !!api;

export async function readTab(tab) {
  const data = await call({ action: 'read', tab });
  if (data.summary) data.rows.summary = data.summary; // label | value pairs above a table (Budget tab)
  return data.rows;
}

export async function appendRow(tab, row) {
  const r = await call({ action: 'append', tab, row });
  return { row: r.row, entryId: r.entryId };
}

export async function deleteRow(tab, entryId) {
  return { deleted: (await call({ action: 'delete', tab, entryId })).deleted };
}

async function call(body) {
  if (!api) throw new Error('The sheet connection isn’t set up yet: add "sheetApi" (url and token) to the trip data, then lock and upload it.');
  if (!navigator.onLine) throw netError('You’re offline. The sheet needs an internet connection.');

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  let res;
  try {
    // text/plain keeps this a "simple" request, so the browser sends it straight away (no CORS preflight).
    res = await fetch(api.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...body, token: api.token }),
      signal: ctrl.signal,
      cache: 'no-store',
      redirect: 'follow'
    });
  } catch (err) {
    throw netError(err.name === 'AbortError'
      ? 'The sheet didn’t answer within 20 seconds. Check the connection and try again.'
      : 'Couldn’t reach the sheet. Check the internet connection and the script address (sheetApi.url).');
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch {
    // Google sometimes sends an error page for a minute or two: worth trying again later, like no signal.
    throw netError('The script answered with a web page instead of data. This usually passes by itself. If it doesn’t: deploy it as a web app with "Who has access: Anyone" and use the address ending in /exec.');
  }
  if (!data.ok) {
    const e = new Error(MESSAGES[data.error] || data.message || 'The sheet said no.');
    e.code = data.error;
    if (data.error === 'busy') e.network = true; // worth trying again later
    throw e;
  }
  return data;
}

// "No signal" kind of error: the entry can wait and be sent later. Any other error needs a fix first.
function netError(message) {
  const e = new Error(message);
  e.network = true;
  return e;
}

const MESSAGES = {
  'bad-token': 'The sheet rejected this app’s token. Check that sheetApi.token in the trip data matches TOKEN in the script’s properties.',
  'no-token-set': 'The script has no token yet. In Apps Script, run makeToken once.',
  busy: 'Someone else is saving to the sheet right now. Try again in a moment.'
};

// For the "Test sheet connection" button: read Expenses, add a test row, delete it again.
// The test row has no Category and isn't shown in the planner, so the budget ignores it.
export async function testConnection() {
  const n = (await readTab('Expenses')).length;
  const today = new Date();
  const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const added = await appendRow('Expenses', {
    Date: iso, What: 'Connection test', 'Amount (CAD)': 0, 'Show in daily planner': 'No',
    Notes: 'Added by the app to test the connection. It deletes this row straight away.'
  });
  try {
    await deleteRow('Expenses', added.entryId);
  } catch (err) {
    throw new Error(`Read and write work, but the test row (${added.entryId}) couldn’t be deleted: ${err.message} Delete it in the sheet.`);
  }
  return `Connected: read ${n} expense${n === 1 ? '' : 's'}, write test OK.`;
}
