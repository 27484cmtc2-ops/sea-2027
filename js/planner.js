// Planner tab: a month calendar of the trip. Each day is coloured by country, travel days get a small
// vehicle icon, and each day shows what it costs (green = at or under the daily target, red = over).
// Tap a day: where we sleep, the transport that day, and that day's expenses.
//
// Costs come from the Expenses tab rows with "Show in daily planner" = Yes, spread over the days they're
// used (Use from → Use until) at their "CAD per day". So a 10-night stay shows a tenth on each night,
// on the nights we stay, not on the day it was paid.
import * as M from './money-store.js';
import { countryColor, countries } from './countries.js';
import { vehiclesFor, vehicleSvg } from './vehicles.js';
import { $, esc, cad, local, openModal, syncPill } from './ui.js';

let trip, days = [];

export function initPlanner(t) {
  trip = t;
  days = buildDays();
  M.onChange(() => { if (!$('#planner-screen').hidden) render(); });
}

// What each trip day is: where we sleep, which legs leave that day, which country it counts for.
function buildDays() {
  const { home, stops, legs } = trip;
  // Leg i goes from place i to place i+1 (home, the stops, home again) and leaves on place i's last day.
  const leaves = [home.depart.date, ...stops.map(s => s.end)];
  const places = [home, ...stops, home];
  const out = [];
  for (let d = trip.trip.start; d <= trip.trip.end; d = addDay(d)) {
    const sleep = stops.find(s => s.start <= d && d < s.end) || null;
    const going = legs.map((leg, i) => ({ leg, from: places[i], to: places[i + 1], date: leaves[i] }))
      .filter(x => x.date === d);
    // Between two places with no bed (e.g. an overnight flight): still a travel day.
    const onTheWay = !sleep && !going.length
      ? legs.map((leg, i) => ({ leg, from: places[i], to: places[i + 1], date: leaves[i] }))
          .find((x, i) => x.date < d && (places[i + 1] === home ? trip.trip.end : places[i + 1].start) > d)
      : null;
    const travel = going.length ? going : onTheWay ? [onTheWay] : [];
    const country = sleep?.country
      || travel.map(x => x.to !== home ? x.to.country : x.from.country).find(Boolean) || '';
    out.push({ date: d, sleep, travel, country, onTheWay: !!onTheWay });
  }
  return out;
}

const addDay = s => { const d = M.fromIso(s); d.setDate(d.getDate() + 1); return M.iso(d); };
const monthName = d => d.toLocaleDateString('en-CA', { month: 'long', year: 'numeric' });
const longDate = s => M.fromIso(s).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric' });
const short = n => n >= 1000 ? `$${(n / 1000).toFixed(1)}k` : `$${Math.round(n)}`;

export function dayInfo(date) { return days.find(x => x.date === date); }

// The currency we'd normally pay in on a date: the country we're in (home currency outside the trip).
export function currencyOn(date) {
  const day = dayInfo(date);
  return day?.country ? M.currencyFor(day.country) : M.HOME_CURRENCY;
}

export function render() {
  const body = $('#planner-body');
  syncPill($('#planner-screen .sync-pill'));
  const costs = M.dayCosts();
  const target = M.dailyTarget();
  const today = M.todayIso();
  const byDate = new Map(days.map(d => [d.date, d]));

  let html = `<div class="plan-key">
      <span>Daily target <b>${target ? cad(target) : '—'}</b> for two: ${M.DAILY_COVERS}</span>
      <span class="k-ok">● at or under</span><span class="k-over">● over</span>
    </div>
    <div class="plan-countries">${countries().map(c => `<span style="--c:${c.color}"><i></i>${c.flag} ${esc(c.name)}</span>`).join('')}</div>`;
  if (!M.status().loadedAt) html += `<p class="muted small">${M.status().online ? 'Loading the costs from the sheet…' : 'Offline: costs show once the sheet has been read once.'}</p>`;

  // Months from the trip's first to last day; weeks start on Monday.
  const first = M.fromIso(trip.trip.start), last = M.fromIso(trip.trip.end);
  for (let m = new Date(first.getFullYear(), first.getMonth(), 1); m <= last; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
    html += `<section class="month"><h3>${monthName(m)}</h3><div class="cal">` +
      ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<span class="dow">${d}</span>`).join('');
    const lead = (m.getDay() + 6) % 7;
    html += '<span class="day empty"></span>'.repeat(lead);
    const n = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    for (let i = 1; i <= n; i++) {
      const date = M.iso(new Date(m.getFullYear(), m.getMonth(), i));
      const day = byDate.get(date);
      if (!day) { html += `<span class="day off${date === today ? ' today' : ''}"><span class="dn">${i}</span></span>`; continue; }
      const c = costs.get(date);
      const cls = c ? (target && c.total > target + 0.005 ? 'over' : 'ok') : '';
      const icon = day.travel.length ? vehicleSvg(vehiclesFor(day.travel[0].leg)[0]) : '';
      const pend = c?.items.some(x => x.pending);
      html += `<button class="day${date === today ? ' today' : ''}" data-date="${date}" ${day.country ? `style="--c:${countryColor(day.country)}"` : ''}
          aria-label="${esc(longDate(date))}${c ? ', ' + cad(c.total) : ''}">
        <span class="dn">${i}</span>${icon ? `<span class="ic">${icon}</span>` : ''}
        <span class="cost ${cls}">${c ? short(c.total) + (pend ? '<span class="pend">*</span>' : '') : ''}</span>
      </button>`;
    }
    html += '</div></section>';
  }
  html += `<p class="muted small">* waiting to sync. Long-haul and regional flights, travel insurance and visas aren’t in the calendar or the daily target (“Show in daily planner” = No); they’re in Money → Budget.</p>`;
  body.innerHTML = html;
  body.querySelectorAll('.day[data-date]').forEach(b => b.onclick = () => openDay(b.dataset.date));
}

export function scrollToToday() {
  // During the trip: open on this month. Before it: stay at the top (the key and February).
  $(`#planner-body .day[data-date="${M.todayIso()}"]`)?.closest('.month')?.scrollIntoView({ block: 'start' });
}

function openDay(date) {
  const day = dayInfo(date);
  const c = M.dayCosts().get(date);
  const target = M.dailyTarget();
  const flag = day.country ? countries().find(x => x.name === day.country)?.flag || '' : '';
  let html = `<h2>${flag} ${esc(longDate(date))}</h2>`;

  html += `<h3>Sleeping</h3>`;
  if (day.sleep) {
    const s = day.sleep, night = Math.round((M.fromIso(date) - M.fromIso(s.start)) / 86400000) + 1;
    html += `<div class="dd-row"><div class="grow"><b>${esc(s.title || s.city)}</b><small>${esc(s.city)} · night ${night} of ${s.nights}</small></div></div>`;
  } else {
    html += `<div class="dd-row"><div class="grow muted">${day.travel.length ? 'Travelling (no bed booked this night)' : 'Home'}</div></div>`;
  }

  if (day.travel.length) {
    html += `<h3>Getting around</h3>`;
    for (const x of day.travel) {
      const v = vehiclesFor(x.leg);
      html += `<div class="dd-row"><span class="dd-ic">${vehicleSvg(v[0])}</span><div class="grow">
        <b>${esc(x.leg.dayLabel || x.leg.mode || 'Travel')}</b>
        <small>${esc(x.from.city)} → ${esc(x.to.city)}${x.leg.dayLabel && x.leg.mode ? ' · ' + esc(x.leg.mode) : ''}${day.onTheWay ? ' · on the way' : ''}</small></div></div>`;
    }
  }

  html += `<h3>Spending</h3>`;
  if (c) {
    for (const it of c.items) {
      const spread = it.nights > 1 ? `${it.category === 'Accommodation' ? 'night' : 'day'} ${it.night} of ${it.nights}` : '';
      const loc = it.local && it.currency && it.currency !== M.HOME_CURRENCY && it.nights === 1 ? local(it.local, it.currency) : '';
      html += `<div class="dd-row"><div class="grow"><b>${esc(it.what)}</b>${it.pending ? '<span class="tag">waiting to sync</span>' : ''}
        <small>${[it.category, spread, loc, it.paidWith, /not paid/i.test(it.status || '') ? 'not paid yet' : ''].filter(Boolean).map(esc).join(' · ')}</small></div>
        <span class="amt">${cad(it.perDay, 2)}</span></div>`;
    }
    const over = target && c.total > target + 0.005;
    html += `<div class="dd-total"><span>Day total</span><span class="${over ? 'pace-over' : 'pace-ok'}">${cad(c.total, 2)}</span></div>`;
    if (target) html += `<p class="small muted">Target ${cad(target, 2)} · ${over ? `${cad(c.total - target, 2)} over` : `${cad(target - c.total, 2)} under`}</p>`;
  } else {
    html += `<p class="muted">Nothing yet.${target ? ` Target ${cad(target)}.` : ''}</p>`;
  }
  openModal(html);
}
