// Numbers worked out from the trip: visa days per country, bookings, to-dos.
const DAY = 86400000;
export const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const today = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t; };
export const daysBetween = (a, b) => Math.round((b - a) / DAY);
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// ── Visa days ──────────────────────────────────────────────
// Back-to-back stops in the same country are one entry. Days are counted the way
// immigration does: the arrival day is day 1 and the day you leave counts too.
// The limits come from trip.visas (inside the locked data), e.g.
//   "visas": { "<country>": { "days": 30, "how": "Visa-free on arrival" } }
export function visaStays(trip) {
  const rules = trip.visas || {};
  const stays = [];
  for (const s of trip.stops) {
    const last = stays[stays.length - 1];
    if (last && last.country === s.country) { last.end = s.end; last.stops.push(s); continue; }
    stays.push({ country: s.country, flag: s.flag, start: s.start, end: s.end, stops: [s] });
  }
  const t = today();
  for (const v of stays) {
    const rule = rules[v.country] || {};
    const a = parseDate(v.start), b = parseDate(v.end);
    v.days = daysBetween(a, b) + 1;
    v.limit = rule.days || null;
    v.how = rule.how || '';
    v.leaveBy = v.limit ? addDays(a, v.limit - 1) : null;
    v.spare = v.limit ? v.limit - v.days : null;
    v.level = !v.limit ? 'unknown' : v.spare < 0 ? 'over' : v.spare <= 3 ? 'tight' : 'ok';
    v.todayDay = t >= a && t <= b ? daysBetween(a, t) + 1 : null;
  }
  return stays;
}

export const visaStayFor = (trip, stop) => visaStays(trip).find(v => v.stops.includes(stop));

// ── Bookings ───────────────────────────────────────────────
export function bookings(trip) {
  const booked = trip.stops.filter(s => s.status === 'booked').length;
  const open = trip.stops.filter(s => s.status !== 'booked');
  return { booked, total: trip.stops.length, open };
}

// ── To-dos: ticked items are remembered on this phone ─────
// Saved as "stop id|to-do text", so editing a to-do's wording un-ticks it.
const TODO_STORE = 'todo-done';
let done = {};
try { done = JSON.parse(localStorage.getItem(TODO_STORE)) || {}; } catch {}
const todoKey = (stop, text) => `${stop.id}|${text}`;
export const isDone = (stop, text) => !!done[todoKey(stop, text)];
export function setDone(stop, text, on) {
  const k = todoKey(stop, text);
  if (on) done[k] = new Date().toISOString().slice(0, 10); else delete done[k];
  try { localStorage.setItem(TODO_STORE, JSON.stringify(done)); } catch {}
  document.dispatchEvent(new Event('todos-changed')); // so "Next up" can move on
}
export function todos(trip) {
  const all = trip.stops.flatMap(s => s.todo.map(text => ({ stop: s, text, done: isDone(s, text) })));
  return { all, done: all.filter(t => t.done).length, total: all.length };
}

// ── Dated to-dos and "Next up" ────────────────────────────
// A stop's optional "dates" give its to-dos a date (inside the locked data):
//   "dates": [{ "todo": "<how the to-do starts>", "by": "2030-01-31", "from": "2030-01-29", "short": "…" }]
// "from" is only for things that can't be done earlier (e.g. an arrival card).
const fmtShort = d => d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
export function dueFor(stop, text) {
  const d = (stop.dates || []).find(x => text.startsWith(x.todo));
  if (!d) return null;
  const t = today(), by = parseDate(d.by), from = d.from ? parseDate(d.from) : null;
  const days = daysBetween(t, by);
  const label = days < 0 ? `was due ${fmtShort(by)}`
    : days === 0 ? 'today' : days === 1 ? 'by tomorrow'
    : from && t < from ? `${fmtShort(from)} – ${fmtShort(by)}`
    : `by ${fmtShort(by)}${days <= 7 ? ` · ${days} days left` : ''}`;
  return { by, days, label, short: d.short || text };
}

// To-dos in date order; the ones without a date follow in trip order.
export function byDate(items) {
  return items.map(x => ({ ...x, due: dueFor(x.stop, x.text) }))
    .sort((a, b) => (a.due ? +a.due.by : Infinity) - (b.due ? +b.due.by : Infinity) || 0);
}

// The first open to-do with a date, and how many others share that date. A missed one stays for a
// week, then only the to-do list shows it (it may have been done and never ticked). Anything due in the
// next 7 days goes before a missed one, so an unticked box can't hide it. Null if none.
const LATE_DAYS = 7;
export function nextUp(trip) {
  const open = byDate(todos(trip).all.filter(t => !t.done)).filter(t => t.due && t.due.days >= -LATE_DAYS);
  if (!open.length) return null;
  const first = open.find(t => t.due.days >= 0 && t.due.days <= 7) || open[0];
  return { ...first, others: open.filter(t => +t.due.by === +first.due.by).length - 1 };
}

// ── Countdown ──────────────────────────────────────────────
export function countdown(trip) {
  const t = today(), start = parseDate(trip.trip.start), end = parseDate(trip.trip.end);
  const total = daysBetween(start, end) + 1;
  if (t < start) { const n = daysBetween(t, start); return { phase: 'before', n, total, text: n === 1 ? '1 day to go' : `${n} days to go` }; }
  if (t <= end) { const n = daysBetween(start, t) + 1; return { phase: 'during', n, total, text: `Day ${n} of ${total}` }; }
  return { phase: 'after', n: 0, total, text: 'Welcome home' };
}
