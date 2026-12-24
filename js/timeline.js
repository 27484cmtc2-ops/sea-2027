// "Where are we on…": the date slider, the Today button and the budget strip.
import { parseDate } from './card.js';
import { countryColor } from './countries.js';

const DAY = 86400000;
const $ = s => document.querySelector(s);
const fmt = (d, o = { weekday: 'short', month: 'short', day: 'numeric' }) => d.toLocaleDateString('en-CA', o);
const money = n => 'C$' + Math.round(n).toLocaleString('en-CA');
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); // DST-safe

// Works out where we are on date `d`:
//   { type: 'home' | 'stay' | 'travel', stop, leg, title, sub }
// A travel day is the day we leave a place. If the next place starts the day after
// (night bus, long flight) it's an overnight travel day, e.g. "Night bus to …".
export function whereOn(trip, d) {
  const { home, stops, legs } = trip;
  const start = parseDate(trip.trip.start), end = parseDate(trip.trip.end);
  if (d < start) return { type: 'home', stop: home, title: `At home in ${home.city}`, sub: 'Before the trip' };
  if (d > end) return { type: 'home', stop: home, title: `Home in ${home.city}`, sub: trip.trip.afterNote || 'Trip complete' };

  // Places in order, with arrival/departure dates. Home is both the first and the last.
  const seq = [
    { e: home, end: parseDate(home.depart.date) },
    ...stops.map(s => ({ e: s, start: parseDate(s.start), end: parseDate(s.end) })),
    { e: home, start: parseDate(home.return.date) }
  ];
  for (let i = 0; i < seq.length - 1; i++) {
    const a = seq[i], b = seq[i + 1], leg = legs[i];
    const label = leg?.dayLabel || `${leg?.mode || 'Travel'} to ${b.e.city}`;
    const overnight = b.start > a.end;
    if (+d === +a.end) return {
      type: 'travel', stop: b.e, leg, title: label,
      sub: `${a.e.city} → ${b.e.city}${overnight ? ' · overnight' : ''}`
    };
    if (d > a.end && d < b.start) return { type: 'travel', stop: b.e, leg, title: label, sub: `On the way to ${b.e.city}` };
    if (b.end && d >= b.start && d < b.end) {
      const night = Math.round((d - b.start) / DAY) + 1;
      return {
        type: 'stay', stop: b.e, leg: null,
        title: `${+d === +b.start && overnight ? 'Arriving in' : 'In'} ${b.e.city}`,
        sub: `Night ${night} of ${b.e.nights} · ${b.e.title}`
      };
    }
  }
  return { type: 'home', stop: home, title: home.city, sub: '' };
}

// Builds the slider + budget strip. `onWhere(where)` is called whenever the date changes;
// `onSettle(where)` when the finger lifts (good moment to pan the map); `onOpen(stop)` on tap.
export function initTimeline(trip, { onWhere, onSettle, onOpen }) {
  const start = parseDate(trip.trip.start), end = parseDate(trip.trip.end);
  const days = Math.round((end - start) / DAY) + 1;
  const slider = $('#day-slider');
  slider.max = days - 1;
  const pct = d => ((d - start) / DAY) / (days - 1) * 100;

  // Coloured track: one segment per stay in its country's colour (solid = booked, faint = planned) + month labels.
  const track = $('#day-track');
  track.innerHTML = trip.stops.map(s => {
    const l = pct(parseDate(s.start)), r = pct(parseDate(s.end));
    return `<i class="seg ${s.status}" style="left:${l}%;width:${r - l}%;--c:${countryColor(s.country)}" title="${s.city}"></i>`;
  }).join('');
  $('#day-ticks').innerHTML = [0, 1, 2, 3, 4].map(m => {
    const d = new Date(start.getFullYear(), start.getMonth() + m, 1);
    return `<span style="left:${pct(d)}%">${fmt(d, { month: 'short' })}</span>`;
  }).join('');

  let where = null;
  // quiet = just update the text (no leg highlighting), used when the app opens before the trip.
  function show(i, quiet = false) {
    const d = addDays(start, i);
    where = whereOn(trip, d);
    $('#where-date').textContent = `${fmt(d)} · Day ${i + 1} of ${days}`;
    $('#where-title').textContent = where.title;
    $('#where-sub').textContent = where.sub;
    $('#dock').dataset.type = where.type;
    onWhere(where, quiet);
  }
  slider.addEventListener('input', () => show(+slider.value));
  slider.addEventListener('change', () => onSettle(where));
  $('#where').onclick = () => where && onOpen(where.stop);

  // Today: jump to today's date (or to day 1 / the last day if we're outside the trip).
  function goToday(settle = true) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const i = Math.max(0, Math.min(days - 1, Math.round((today - start) / DAY)));
    slider.value = i; show(i, today < start && !settle);
    if (today < start) $('#where-date').textContent = `${fmt(start)} · Day 1 · trip starts in ${Math.round((start - today) / DAY)} days`;
    if (settle) onSettle(where);
  }
  $('#today-btn').onclick = () => goToday(true);
  goToday(false);

}

// Budget strip: paid or booked so far vs. the monthly goal (whole-trip budget), with the plan.
export function renderBudget(b) {
  const scale = Math.max(b.tripBudgetCad, b.plannedTotalCad, b.spentCad);
  const over = b.plannedTotalCad - b.tripBudgetCad;
  const planPerMonth = b.plannedTotalCad / b.tripBudgetCad * b.goalPerMonthCad;
  $('#budget-spent').style.width = `${b.spentCad / scale * 100}%`;
  $('#budget-plan').style.width = `${b.plannedTotalCad / scale * 100}%`;
  $('#budget-goal').style.left = `${b.tripBudgetCad / scale * 100}%`;
  // One short line (fits a phone); the rest shows when tapped.
  $('#budget-text').innerHTML =
    `<b>${money(b.spentCad)}</b> paid or booked · <em class="${over > 0 ? 'over' : 'under'}">${money(Math.abs(over))} ${over > 0 ? 'over' : 'under'} goal</em>` +
    `<span class="budget-caret" aria-hidden="true">›</span>`;
  $('#budget-more').innerHTML =
    `Plan <b>${money(b.plannedTotalCad)}</b> · goal <b>${money(b.tripBudgetCad)}</b>.<br>` +
    `Goal: ${money(b.goalPerMonthCad)}/month for two, flights included → ${money(b.tripBudgetCad)} for ${b.tripDays} days. ` +
    `The plan averages <b>${money(planPerMonth)}/month</b>. ${Math.round(b.spentCad / b.tripBudgetCad * 100)}% of the budget is already paid or booked${b.paidNote ? ` (${b.paidNote})` : ''}.`;
  $('#budget').onclick = () => $('#budget').classList.toggle('open');
}
