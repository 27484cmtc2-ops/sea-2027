// Money data for the Planner and Money tabs: a copy of the sheet kept on the phone, a queue of entries
// waiting to be sent, exchange rates, and the sums worked out from them.
//
//  • Reading: the last copy of the sheet is kept on the phone, so both tabs work offline. When online it's
//    refreshed from the sheet (Expenses, Cash wallet, Exchange rates, Planner settings, Budget).
//  • Writing: every new entry goes into a queue on the phone first, then is sent. No signal → it waits and
//    is sent automatically when the phone is back online. Each entry carries its own Entry ID, so sending it
//    twice (e.g. the connection dropped before the answer came back) still makes only one row.
//    If the sheet can't be reached or has a hiccup, it's tried again by itself, a bit later each time.
//  • Exchange rates: fetched once a day when online, kept on the phone and copied to the Exchange rates tab.
import { readTab, appendRow, sheetReady } from './sheet-api.js';

const KEYS = { cache: 'money-cache-v1', queue: 'money-queue-v1', rates: 'money-rates-v1', who: 'money-who' };
const TABS = ['Expenses', 'Cash wallet', 'Exchange rates', 'Planner settings', 'Budget'];
// Money each country uses day to day (a general list; the trip's own currencies come from the sheet's
// Exchange rates tab). Countries not listed fall back to the home currency.
const COUNTRY_CURRENCY = {
  Thailand: 'THB', Cambodia: 'USD', Vietnam: 'VND', Laos: 'LAK', Myanmar: 'MMK', Malaysia: 'MYR', Singapore: 'SGD',
  Indonesia: 'IDR', Philippines: 'PHP', Japan: 'JPY', 'South Korea': 'KRW', China: 'CNY', Taiwan: 'TWD', 'Hong Kong': 'HKD',
  India: 'INR', 'Sri Lanka': 'LKR', Nepal: 'NPR', Australia: 'AUD', 'New Zealand': 'NZD', 'United States': 'USD',
  Mexico: 'MXN', 'United Kingdom': 'GBP', Canada: 'CAD'
};
export const HOME_CURRENCY = 'CAD';
export const currencyFor = country => COUNTRY_CURRENCY[country] || HOME_CURRENCY;
// The currencies in the Exchange rates tab, plus the home currency.
export function currencies() {
  const list = sheetRows('Exchange rates').map(r => String(r.Currency || '').trim()).filter(Boolean);
  return [...new Set([...list, HOME_CURRENCY])];
}
// What the daily planner and the daily target cover; everything else (flights, insurance, visas) is
// tracked only in Money → Budget. New entries in these categories get "Show in daily planner" = No.
export const NOT_IN_PLANNER = ['Long-haul flights', 'Regional flights', 'Travel insurance', 'Visas'];
export const inPlanner = category => !NOT_IN_PLANNER.includes(String(category || '').trim());
export const DAILY_COVERS = 'stays, food and daily spending, local transport, activities and entry fees, and SIM cards, laundry and other';
export const CATEGORIES = ['Accommodation', 'Food and daily spending', 'Transport', 'Regional flights',
  'Activities and entry fees', 'SIM cards, laundry, other'];
// Free daily rates (both include every currency we need, VND too). The first is used; the second if it's down.
// Rates by Exchange Rate API (https://www.exchangerate-api.com) and fawazahmed0's currency-api.
const RATE_SOURCES = [
  { url: 'https://open.er-api.com/v6/latest/CAD', read: d => d.result === 'success' && d.rates },
  { url: 'https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/cad.json',
    read: d => d.cad && Object.fromEntries(Object.entries(d.cad).map(([k, v]) => [k.toUpperCase(), v])) }
];

const load = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

let cache = load(KEYS.cache, { at: null, tabs: {} });   // { at, tabs: { Expenses: [rows], … } }
let queue = load(KEYS.queue, []);                       // [{ qid, tab, row, keyName, error? }]
let rates = load(KEYS.rates, { date: null, source: '', rates: {} }); // rates: { THB: CAD per 1 THB, … }
let syncing = false, refreshing = false, refreshAgain = false, locked = false, lastError = '', unreachable = false;
// Versions up to v34 marked entries "not saved" when Google sent an error page: those just need another try.
queue.forEach(q => { if (/answered with a web page/.test(q.error || '')) delete q.error; });

// Trying again by itself while something is waiting or the sheet can't be reached.
const RETRY_MS = [15e3, 30e3, 60e3, 120e3, 300e3];
const MAX_SCRIPT_ERRORS = 5; // the script itself failed this often for one entry: show it as "not saved"
let retryTimer = 0, retries = 0;
function retryLater() {
  clearTimeout(retryTimer);
  const waiting = () => queue.some(q => !q.error);
  if (!unreachable && !waiting()) { retries = 0; return; }
  if (!sheetReady() || !navigator.onLine) return; // the 'online' event starts it again
  retryTimer = setTimeout(async () => {
    retries++;
    await sync();
    if (unreachable && !waiting()) refresh();
  }, RETRY_MS[Math.min(retries, RETRY_MS.length - 1)]);
}
const listeners = new Set();

export const onChange = fn => listeners.add(fn);
const emit = () => listeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });

// ── Dates (local, as yyyy-mm-dd) ──
export const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const fromIso = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
export const todayIso = () => iso(new Date());
const addDays = (s, n) => { const d = fromIso(s); d.setDate(d.getDate() + n); return iso(d); };
const daysBetween = (a, b) => Math.round((fromIso(b) - fromIso(a)) / 86400000);
const num = v => (v === '' || v === null || v === undefined || isNaN(+v)) ? 0 : +v;

// ── Who is using this phone (asked once) ──
export const who = () => { try { return localStorage.getItem(KEYS.who) || ''; } catch { return ''; } };
export const setWho = name => { try { localStorage.setItem(KEYS.who, name); } catch {} emit(); };

// New Entry IDs made on the phone: E-300115-1432-D7 (date, time, person's initial, random). Unique enough
// for two people, and they don't take part in the sheet's own E0001 numbering.
export function newId(prefix) {
  const d = new Date(), p = n => String(n).padStart(2, '0');
  return `${prefix}-${String(d.getFullYear()).slice(2)}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}-` +
    (who()[0] || 'X').toUpperCase() + Math.random().toString(36).slice(2, 4).toUpperCase();
}

// ── Status for the little sync pill ──
export function status() {
  return {
    waiting: queue.filter(q => !q.error).length,
    failed: queue.filter(q => q.error),
    syncing: syncing || refreshing,
    online: navigator.onLine && !unreachable,
    ready: sheetReady(),
    loadedAt: cache.at,
    lastError
  };
}

// ── Reading ──
export async function refresh() {
  if (!sheetReady() || !navigator.onLine || refreshing) return;
  refreshing = true; emit();
  try {
    const results = await Promise.all(TABS.map(t => readTab(t)));
    if (locked) return;
    cache = { at: new Date().toISOString(), tabs: Object.fromEntries(TABS.map((t, i) => [t, results[i]])),
      budgetSummary: results[TABS.indexOf('Budget')].summary || {} };
    save(KEYS.cache, cache);
    lastError = ''; unreachable = false;
  } catch (err) {
    lastError = err.network ? '' : err.message;
    unreachable = !!err.network;
  } finally {
    refreshing = false; emit();
    if (refreshAgain) { refreshAgain = false; refresh(); }
    else retryLater();
  }
}

const sheetRows = tab => cache.tabs[tab] || [];

// Sheet rows with the queued (not yet sent) entries laid on top, matched by their key.
function merged(tab, keyName = 'Entry ID') {
  const rows = sheetRows(tab).map(r => ({ ...r }));
  for (const q of queue) {
    if (q.tab !== tab) continue;
    const k = q.row[keyName];
    const hit = k !== undefined && rows.find(r => String(r[keyName]) === String(k));
    if (hit) Object.assign(hit, q.row, { _pending: true, _q: q.row });
    else rows.push({ ...q.row, _pending: true, _q: q.row });
  }
  return rows;
}

// Expenses, with the amounts the sheet would work out for rows that haven't reached it yet.
export function expenses() {
  return merged('Expenses').map(r => {
    if (!r._pending) return r;
    // The sheet works Amount (CAD) out as local amount × rate unless the entry gives it directly.
    const amount = 'Amount (CAD)' in r._q ? num(r['Amount (CAD)']) : num(r['Amount (local currency)']) * num(r['Rate (CAD per 1 unit)']);
    const from = r['Use from'], until = r['Use until'];
    const days = from ? (until ? Math.max(1, daysBetween(from, until)) : 1) : '';
    return { ...r, 'Amount (CAD)': amount, 'Days in planner': days, 'CAD per day': days ? amount / days : '' };
  });
}
export const cashRows = () => merged('Cash wallet');
export const budgetRows = () => sheetRows('Budget');
export const budgetSummary = () => cache.budgetSummary || {};
// A value from the Budget tab's top lines, found by the start of its label (e.g. "Monthly budget").
export const budgetValue = start => { const k = Object.keys(budgetSummary()).find(l => l.toLowerCase().startsWith(start.toLowerCase())); return k ? num(budgetSummary()[k]) : 0; };

export function dailyTarget() {
  const row = sheetRows('Planner settings').find(r => /^daily target/i.test(String(r.Setting || '')));
  return row ? num(row.Value) : 0;
}

// ── Writing (through the queue) ──
export function add(tab, row, keyName = 'Entry ID') {
  // A newer change to the same row (e.g. today's cash total, or a currency's rate) replaces the waiting one.
  const k = row[keyName];
  const i = k === undefined ? -1 : queue.findIndex(q => q.tab === tab && q.keyName === keyName && String(q.row[keyName]) === String(k));
  const item = { qid: Math.random().toString(36).slice(2), tab, row, keyName };
  if (i >= 0) queue[i] = { ...item, row: { ...queue[i].row, ...row } };
  else queue.push(item);
  save(KEYS.queue, queue);
  emit();
  sync();
}

// Send everything waiting, oldest first. Stops at the first "no signal" error (keeps the rest for later);
// an entry the sheet refuses is kept, marked with the reason, so nothing is ever lost.
// An error inside the script (e.g. Google was slow) is tried a few more times before it counts as refused.
export async function sync() {
  if (syncing || !sheetReady() || !navigator.onLine) return;
  syncing = true; emit();
  let sent = 0, offline = false;
  try {
    // Keep going until nothing is left: entries added while this runs are sent too.
    for (let item; !offline && (item = queue.find(q => !q.error));) {
      try {
        await appendRow(item.tab, item.row);
        unreachable = false;
        queue = queue.filter(q => q.qid !== item.qid);
        sent++;
      } catch (err) {
        const q = queue.find(q => q.qid === item.qid);
        if (err.network) offline = unreachable = true;
        else if (err.code === 'script-error' && q && (q.tries = (q.tries || 0) + 1) < MAX_SCRIPT_ERRORS) offline = true;
        else if (q) q.error = err.message;
      }
      save(KEYS.queue, queue);
      emit();
    }
  } finally {
    syncing = false; emit();
    retryLater();
  }
  // Already reading? Then that copy may be from just before these entries arrived: read once more after it.
  if (sent) { if (refreshing) refreshAgain = true; else refresh(); }
}

export function retryFailed() {
  queue.forEach(q => { delete q.error; delete q.tries; });
  save(KEYS.queue, queue); emit(); sync();
}
export function removeQueued(qid) {
  queue = queue.filter(q => q.qid !== qid);
  save(KEYS.queue, queue); emit();
}

// ── Locking the phone: forget the saved copy of the sheet ──
// Entries that haven't reached the sheet yet are kept, or they would be lost.
export const unsent = () => queue.length;
export function forgetSheetCopy() {
  locked = true;
  cache = { at: null, tabs: {} };
  try { localStorage.removeItem(KEYS.cache); } catch {}
}

// ── Exchange rates (CAD per 1 unit) ──
// Today's fetched rate, else the last one this phone fetched, else the one in the sheet's Exchange rates tab.
export function rateFor(cur) {
  if (cur === HOME_CURRENCY) return { rate: 1, from: HOME_CURRENCY };
  if (rates.rates[cur]) return { rate: rates.rates[cur], from: rates.date === todayIso() ? 'today' : rates.date };
  const row = merged('Exchange rates', 'Currency').find(r => r.Currency === cur);
  if (row && num(row['Rate (CAD per 1 unit)'])) return { rate: num(row['Rate (CAD per 1 unit)']), from: row['Last updated'] || 'sheet' };
  return { rate: 0, from: '' };
}

export async function updateRates() {
  if (!navigator.onLine || rates.date === todayIso()) return;
  for (const src of RATE_SOURCES) {
    try {
      const res = await fetch(src.url, { cache: 'no-store' });
      const perCad = src.read(await res.json()); // units of each currency per 1 CAD
      if (!perCad) continue;
      const next = {};
      const want = currencies().filter(c => c !== HOME_CURRENCY);
      if (!want.length) return; // the sheet hasn't been read yet: try again next time
      for (const c of want) if (perCad[c] > 0) next[c] = 1 / perCad[c];
      if (!Object.keys(next).length) continue;
      rates = { date: todayIso(), source: new URL(src.url).hostname, rates: next };
      save(KEYS.rates, rates);
      for (const [c, r] of Object.entries(next))
        add('Exchange rates', { Currency: c, 'Rate (CAD per 1 unit)': +r.toPrecision(6), 'Last updated': todayIso(), Source: 'Auto' }, 'Currency');
      emit();
      return;
    } catch { /* try the next source */ }
  }
}
export const ratesInfo = () => rates;

// ── Planner: cost per day ──
// Only rows with "Show in daily planner" = Yes. Each is spread over the days it's used
// (Use from → Use until, one day if there's no end), at its "CAD per day".
export function dayCosts() {
  const days = new Map();
  for (const r of expenses()) {
    if (String(r['Show in daily planner']).trim().toLowerCase() !== 'yes') continue;
    const from = r['Use from'] || r.Date;
    if (!from) continue;
    const n = r['Use until'] ? Math.max(1, daysBetween(from, r['Use until'])) : 1;
    const perDay = r['CAD per day'] !== '' && r['CAD per day'] !== undefined ? num(r['CAD per day']) : num(r['Amount (CAD)']) / n;
    for (let i = 0; i < n; i++) {
      const d = addDays(from, i);
      const day = days.get(d) || { total: 0, items: [] };
      day.total += perDay;
      day.items.push({ what: r.What || r.Category || 'Expense', category: r.Category, perDay, nights: n, night: i + 1,
        paidWith: r['Paid with'], status: r.Status, pending: !!r._pending, local: r['Amount (local currency)'], currency: r.Currency });
      days.set(d, day);
    }
  }
  return days;
}

// ── Money tab: budget numbers ──
const isUnpaid = r => /not paid/i.test(r.Status || '');
export function paidSplit() {
  let paid = 0, unpaid = 0;
  for (const r of expenses()) {
    const a = num(r['Amount (CAD)']);
    if (isUnpaid(r)) unpaid += a; else paid += a;
  }
  return { paid, unpaid };
}

// Each category's entries, in the order they're used, and how much of them isn't paid yet.
export function paidByCategory() {
  const out = {};
  for (const r of expenses()) {
    const name = String(r.Category || '').trim(), amount = num(r['Amount (CAD)']);
    if (!name || !amount) continue;
    const c = out[name] ||= { unpaid: 0, items: [] }, unpaid = isUnpaid(r);
    if (unpaid) c.unpaid += amount;
    c.items.push({ what: r.What || name, amount, unpaid, from: String(r['Use from'] || r.Date || '') });
  }
  for (const c of Object.values(out)) c.items.sort((a, b) => a.from.localeCompare(b.from));
  return out;
}

// Ahead / behind: what the planner days so far cost vs. the daily target × days so far.
export function pace(tripStart, tripEnd) {
  const today = todayIso();
  if (today < tripStart) return { started: false, daysToGo: daysBetween(today, tripStart) };
  const last = today > tripEnd ? tripEnd : today;
  const n = daysBetween(tripStart, last) + 1;
  const costs = dayCosts();
  let spent = 0;
  for (let i = 0; i < n; i++) spent += costs.get(addDays(tripStart, i))?.total || 0;
  const target = dailyTarget() * n;
  return { started: true, days: n, spent, target, diff: target - spent };
}

// ── Cash wallet ──
const byDate = rows => [...rows].sort((a, b) => String(a.Date).localeCompare(String(b.Date)) || num(a._row || 1e9) - num(b._row || 1e9));
const isType = (r, t) => String(r.Type || '').toLowerCase() === t;

// Cash rows for one person and currency, in the order they happened (date, then the order they were added).
const cashFor = (person, cur) => byDate(cashRows().filter(r => r.Person === person && r.Currency === cur));

// Cash on hand for one person and currency: their last count, plus the withdrawals after it.
export function onHand(person, cur) {
  const rows = cashFor(person, cur);
  let i = rows.length - 1;
  while (i >= 0 && !isType(rows[i], 'count')) i--;
  return (i >= 0 ? num(rows[i]['Amount (local currency)']) : 0) +
    rows.slice(i + 1).filter(r => isType(r, 'withdrawal')).reduce((s, r) => s + num(r['Amount (local currency)']), 0);
}

export function wallet(people) {
  const curs = [...new Set(cashRows().map(r => r.Currency).filter(Boolean))];
  return curs.map(cur => {
    const each = people.map(p => ({ person: p, amount: onHand(p, cur) }));
    return { cur, total: each.reduce((s, e) => s + e.amount, 0), each };
  }).filter(w => w.total !== 0 || w.each.some(e => e.amount));
}

// Average real ATM rate for a currency: CAD charged ÷ cash taken out, over the withdrawals with a CAD amount.
export function atmRate(cur) {
  let local = 0, cad = 0;
  for (const r of cashRows()) {
    if (!isType(r, 'withdrawal') || r.Currency !== cur) continue;
    const c = num(r['CAD charged (withdrawals, fee included)']);
    if (c > 0) { cad += c; local += num(r['Amount (local currency)']); }
  }
  return local > 0 ? cad / local : 0;
}

// Cash spent on `date` = previous count + withdrawals since − the count on that date, per person and currency.
// (No previous count yet: everything taken out so far counts as "since".)
export function cashSpentOn(date, people) {
  const out = [];
  for (const person of people) {
    const curs = new Set(cashRows().filter(r => r.Person === person).map(r => r.Currency).filter(Boolean));
    for (const cur of curs) {
      const rows = cashFor(person, cur);
      let now = rows.length - 1;
      while (now >= 0 && !(isType(rows[now], 'count') && String(rows[now].Date) === date)) now--;
      if (now < 0) continue;
      let prev = now - 1;
      while (prev >= 0 && !(isType(rows[prev], 'count') && String(rows[prev].Date) < date)) prev--;
      const took = rows.slice(prev + 1, now).filter(r => isType(r, 'withdrawal')).reduce((s, r) => s + num(r['Amount (local currency)']), 0);
      const spent = (prev >= 0 ? num(rows[prev]['Amount (local currency)']) : 0) + took - num(rows[now]['Amount (local currency)']);
      out.push({ person, cur, spent: Math.max(0, spent) });
    }
  }
  return out;
}

const cashId = date => `E-CASH-${date}`;
const cashRowOf = date => expenses().find(r => r['Entry ID'] === cashId(date));
// The rate for a day's cash: the real ATM rate, else today's, else the one already saved for that day. 0 = none.
function cashRate(cur, date) {
  const row = cashRowOf(date);
  return atmRate(cur) || rateFor(cur).rate || (row && row.Currency === cur ? num(row['Rate (CAD per 1 unit)']) : 0);
}

// Days (last two weeks) with cash spent that isn't in Expenses, or is there as 0: they still need a rate.
export function cashNotAdded(people) {
  const from = addDays(todayIso(), -14);
  const dates = [...new Set(cashRows().filter(r => isType(r, 'count')).map(r => String(r.Date)))].filter(d => d >= from).sort();
  return dates.map(date => ({ date, parts: cashSpentOn(date, people).filter(p => p.spent) }))
    .filter(d => d.parts.length && !num(cashRowOf(d.date)?.['Amount (CAD)']));
}

// After a wallet count: one Expenses row for that day's cash spending (updated if counted again).
// Without a rate for every currency spent, nothing is written (it would count as 0): the result's
// `missing` lists those currencies, and `typed` ({ currency: CAD per 1 unit }) gives them.
export function saveDailyCash(date, people, typed = {}) {
  const parts = cashSpentOn(date, people);
  const byCur = {};
  for (const p of parts) byCur[p.cur] = (byCur[p.cur] || 0) + p.spent;
  const curs = Object.keys(byCur);
  const rateOf = c => typed[c] || cashRate(c, date);
  const missing = curs.filter(c => byCur[c] && !rateOf(c));
  if (missing.length) return { row: null, missing };
  const row = {
    'Entry ID': cashId(date), Date: date, Category: 'Food and daily spending', What: 'Cash spent (wallet count)',
    'Use from': date, 'Show in daily planner': 'Yes', 'Paid with': 'Cash', Status: 'Paid', 'Added by': who() || people[0],
    Notes: parts.map(p => `${p.person} ${Math.round(p.spent).toLocaleString('en-CA')} ${p.cur}`).join(' + ') + ' (from wallet counts)' +
      (curs.some(c => typed[c]) ? '. Rate typed in by hand' : '')
  };
  if (curs.length === 1) {
    const c = curs[0];
    Object.assign(row, { 'Amount (local currency)': byCur[c], Currency: c, 'Rate (CAD per 1 unit)': +rateOf(c).toPrecision(6) || '' });
  } else {
    // More than one currency that day (e.g. crossing a border): one CAD total, the split is in Notes.
    row['Amount (CAD)'] = Math.round(curs.reduce((s, c) => s + byCur[c] * rateOf(c), 0) * 100) / 100;
    Object.assign(row, { 'Amount (local currency)': '', Currency: '', 'Rate (CAD per 1 unit)': '' });
  }
  const total = parts.reduce((t, p) => t + p.spent, 0);
  if (!total && !expenses().some(r => r['Entry ID'] === row['Entry ID'])) return { row: null, missing: [] }; // nothing spent, nothing to fix
  add('Expenses', row);
  return { row, missing: [] };
}

// ── Start: load the saved copy, then refresh, send what's waiting and get today's rates ──
export function startMoney() {
  const kick = () => { sync(); refresh(); updateRates(); };
  addEventListener('online', kick);
  addEventListener('offline', emit);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') kick(); });
  kick();
}
