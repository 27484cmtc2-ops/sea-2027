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
}
export function todos(trip) {
  const all = trip.stops.flatMap(s => s.todo.map(text => ({ stop: s, text, done: isDone(s, text) })));
  return { all, done: all.filter(t => t.done).length, total: all.length };
}

// ── Countdown ──────────────────────────────────────────────
export function countdown(trip) {
  const t = today(), start = parseDate(trip.trip.start), end = parseDate(trip.trip.end);
  const total = daysBetween(start, end) + 1;
  if (t < start) { const n = daysBetween(t, start); return { phase: 'before', n, total, text: n === 1 ? '1 day to go' : `${n} days to go` }; }
  if (t <= end) { const n = daysBetween(start, t) + 1; return { phase: 'during', n, total, text: `Day ${n} of ${total}` }; }
  return { phase: 'after', n: 0, total, text: 'Welcome home' };
}
