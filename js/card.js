// The city card: a bottom sheet on phones, a side panel on wider screens.
import { visaStayFor, isDone, setDone, dueFor } from './trip-stats.js';

const sheet = document.getElementById('sheet');
const body = sheet.querySelector('.sheet-body');
let entries = [];      // [home, stop1, stop2, …] in travel order
let current = -1;
let custom = false;    // showing another panel (the trip overview) instead of a stop
let trip = null;
let onChange = () => {};

export function initCard(t, { onSelect }) {
  trip = t;
  entries = [trip.home, ...trip.stops];
  onChange = onSelect;
  sheet.querySelector('.sheet-close').addEventListener('click', closeCard);
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && (current >= 0 || custom)) closeCard();
    if (current < 0) return;
    if (e.key === 'ArrowRight') step(1);
    if (e.key === 'ArrowLeft') step(-1);
  });
  enableSwipeToClose();
}

export const indexOfStop = id => entries.findIndex(e => e.id === id);
export const isOpen = () => current >= 0 || custom;
export const isPanel = () => custom;

function show(html) {
  body.innerHTML = html;
  body.scrollTop = 0;
  sheet.classList.add('open');
  sheet.setAttribute('aria-hidden', 'false');
  document.body.classList.add('card-open');
}

// Show other content in the same sheet (e.g. the trip overview). wire(body) adds its buttons.
export function openPanel(html, wire) {
  current = -1; custom = true;
  show(html);
  wire?.(body);
  onChange(null);
}

export function openCard(i) {
  custom = false;
  current = (i + entries.length) % entries.length;
  const e = entries[current];
  show(e.id === 'home' ? homeHtml(e) : stopHtml(e));
  if (e.id !== 'home') wireTodos(body);

  body.querySelector('[data-prev]').onclick = () => step(-1);
  body.querySelector('[data-next]').onclick = () => step(1);
  body.querySelectorAll('[data-goto]').forEach(b => (b.onclick = () => openCard(indexOfStop(b.dataset.goto))));
  onChange(e);
}

export function closeCard() {
  if (current < 0 && !custom) return;
  current = -1; custom = false;
  sheet.classList.remove('open');
  sheet.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('card-open');
  onChange(null);
}

const step = d => openCard(current + d);

// ── Formatting helpers ──────────────────────────────────────
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const fmt = (s, opts = { month: 'short', day: 'numeric' }) => parseDate(s).toLocaleDateString('en-CA', opts);
const money = n => 'C$' + Number(n).toLocaleString('en-CA', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
const mapsUrl = e => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(e.mapsQuery || `${e.lat},${e.lng}`);
const statusChip = s => `<span class="chip ${s}">${s === 'booked' ? 'Booked' : 'Planned'}</span>`;

function section(title, content, extra = '') {
  if (!content || (Array.isArray(content) && !content.length)) return '';
  const inner = Array.isArray(content)
    ? `<ul>${content.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`
    : `<p>${esc(content)}</p>`;
  return `<section><h3>${title}</h3>${inner}${extra}</section>`;
}

// Hotel links under "Stay", from the stop's "links": [{ "name": "…", "url": "https://…" }].
function stayLinks(links) {
  const ok = (links || []).filter(l => l?.name && /^https:\/\//.test(l.url || ''));
  if (!ok.length) return '';
  return `<div class="stay-links">${ok.map(l =>
    `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.name)} ↗</a>`).join('')}</div>`;
}

// "Top attractions", from "attractions": [{ name, type, cost, tip, hours, top, url }]. Several stays in one
// city share one list (it may sit on any of them). Top picks first; the rest fold away.
function attractionsHtml(s) {
  const list = s.attractions || entries.find(e => e.pin === s.pin && e.attractions)?.attractions;
  if (!list?.length) return '';
  const item = a => {
    const name = /^https:\/\//.test(a.url || '')
      ? `<a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.name)} ↗</a>` : esc(a.name);
    const meta = [a.type, a.cost].filter(Boolean).map(esc).join(' · ');
    // "When" line: opening hours / best time; FREE (a free day, time or show) is highlighted.
    const when = a.hours ? `<em>When: ${esc(a.hours).replace(/\bFREE\b/g, '<mark>FREE</mark>')}</em>` : '';
    return `<li class="${a.top ? 'top' : ''}"><b>${a.top ? '★ ' : ''}${name}</b>${meta ? `<small>${meta}</small>` : ''}${a.tip ? `<span>${esc(a.tip)}</span>` : ''}${when}</li>`;
  };
  const top = list.filter(a => a.top), rest = list.filter(a => !a.top);
  return `<section class="attractions"><h3>Top attractions</h3>
    <ul>${top.map(item).join('')}</ul>
    ${rest.length ? `<details><summary>${rest.length} more</summary><ul>${rest.map(item).join('')}</ul></details>` : ''}
  </section>`;
}

function nav() {
  const prev = entries[(current - 1 + entries.length) % entries.length];
  const next = entries[(current + 1) % entries.length];
  const name = e => e.id === 'home' ? e.city : `${e.num}. ${e.city}${e.visits > 1 ? ` (${e.visit})` : ''}`;
  return `<footer class="card-nav">
    <button data-prev aria-label="Previous stop: ${esc(name(prev))}"><span>‹ Previous</span><small>${esc(name(prev))}</small></button>
    <a class="maps-btn" href="${mapsUrl(entries[current])}" target="_blank" rel="noopener">Street map ↗</a>
    <button data-next aria-label="Next stop: ${esc(name(next))}"><span>Next ›</span><small>${esc(name(next))}</small></button>
  </footer>`;
}

function stopHtml(s) {
  // Several stays in one city: little tabs to jump between them.
  const visits = entries.filter(e => e.pin && e.pin === s.pin);
  const tabs = visits.length > 1 ? `<div class="visit-tabs">${visits.map(v =>
    `<button data-goto="${v.id}" class="${v.id === s.id ? 'on' : ''}">Stay ${v.visit} · ${fmt(v.start)}–${fmt(v.end)}</button>`).join('')}</div>` : '';

  return `
  <header class="card-head">
    <div class="badge ${s.status}">${s.num}</div>
    <div>
      <p class="eyebrow">${s.flag || ''} ${esc(s.country)} · Stop ${s.num} of ${trip.placeCount}${s.visits > 1 ? ` · stay ${s.visit} of ${s.visits}` : ''}</p>
      <h2>${esc(s.city)}</h2>
      <p class="subtitle">${esc(s.title)}</p>
    </div>
  </header>
  ${tabs}
  <div class="facts">
    <div><small>Dates</small><b>${fmt(s.start)} – ${fmt(s.end)}</b></div>
    <div><small>Nights</small><b>${s.nights}</b></div>
    <div><small>${s.status === 'booked' ? 'Cost (2 ppl)' : 'Target (2 ppl)'}</small><b>${money(s.costCad)}</b></div>
    <div>${statusChip(s.status)}</div>
  </div>
  ${section('Stay', s.stay, stayLinks(s.links))}
  ${section('Getting there', s.gettingThere)}
  ${section('Weather', s.weather)}
  ${section('Notes', s.notes)}
  ${attractionsHtml(s)}
  ${visaHtml(s)}
  ${s.todo.length ? `<section class="todo"><h3>To do</h3>${todoList(s.todo.map(t => ({ stop: s, text: t })))}</section>` : ''}
  ${nav()}`;
}

function homeHtml(h) {
  const flight = (label, f) => `
    <section class="flight">
      <h3>${label} ${statusChip(f.status)}</h3>
      <p class="flight-when">${fmt(f.date, { weekday: 'short', month: 'short', day: 'numeric' })}, ${esc(f.time)}</p>
      <p><b>${esc(f.route)}</b></p>
      <p class="muted">${esc(f.flight)} · ${esc(f.arrives)}</p>
    </section>`;
  return `
  <header class="card-head">
    <div class="badge booked home"><svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M12 3 2.5 11h2.8v9h5.2v-5.5h3V20h5.2v-9h2.8z"/></svg></div>
    <div>
      <p class="eyebrow">${h.flag || ''} ${esc(h.country)} · Home</p>
      <h2>${esc(h.city)}</h2>
      <p class="subtitle">Where it starts and ends</p>
    </div>
  </header>
  ${flight('Leaving', h.depart)}
  ${flight('Coming home', h.return)}
  ${section('Fare', h.fare)}
  <p class="cost-line">${money(h.costCad)} ${esc(h.costNote)}</p>
  ${nav()}`;
}

// ── To-dos with tick boxes (remembered on this phone) ──────
export function todoList(items, { showStop = false } = {}) {
  return `<ul class="checks">${items.map(({ stop, text }) => `
    <li><label class="check${isDone(stop, text) ? ' done' : ''}">
      <input type="checkbox" data-stop="${esc(stop.id)}" data-text="${esc(text)}"${isDone(stop, text) ? ' checked' : ''}>
      <span>${esc(text)}${showStop ? `<small>${stop.flag || ''} ${esc(stop.city)}${dueHtml(stop, text)}</small>` : ''}</span>
    </label></li>`).join('')}</ul>`;
}
function dueHtml(stop, text) {
  const due = !isDone(stop, text) && dueFor(stop, text);
  return due ? ` · <b class="due${due.days <= 7 ? ' soon' : ''}">${esc(due.label)}</b>` : '';
}
export function wireTodos(root, after) {
  root.querySelectorAll('.checks input').forEach(box => (box.onchange = () => {
    const stop = trip.stops.find(s => s.id === box.dataset.stop);
    setDone(stop, box.dataset.text, box.checked);
    box.closest('.check').classList.toggle('done', box.checked);
    after?.();
  }));
}

// ── Visa days for the country this stop is in ─────────────
export const fmtDay = d => d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
export function visaRow(v) {
  if (!v.limit) return `<p class="muted">No visa limit set for ${esc(v.country)} (add it to "visas" in trip.json).</p>`;
  const pct = Math.min(100, (v.days / v.limit) * 100);
  const say = v.level === 'over' ? `${-v.spare} day${v.spare === -1 ? '' : 's'} over the limit!`
    : v.level === 'tight' ? `only ${v.spare} spare day${v.spare === 1 ? '' : 's'}`
    : `${v.spare} spare days`;
  return `<div class="visa ${v.level}">
    <div class="visa-top"><b>${v.flag || ''} ${esc(v.country)}</b><span>${v.days} of ${v.limit} days</span></div>
    <div class="visa-bar"><i style="width:${pct}%"></i></div>
    <p class="visa-sub">${fmt(v.start)} – ${fmt(v.end)} · leave by ${fmtDay(v.leaveBy)} · ${say}${v.todayDay ? ` · <b>today is day ${v.todayDay}</b>` : ''}</p>
    ${v.how ? `<p class="visa-how">${esc(v.how)}</p>` : ''}
  </div>`;
}
function visaHtml(s) {
  const v = visaStayFor(trip, s);
  return v ? `<section><h3>Visa days</h3>${visaRow(v)}</section>` : '';
}

// Drag the sheet's handle down to close it (phones).
function enableSwipeToClose() {
  const grip = sheet.querySelector('.sheet-grip');
  let y0 = null, dy = 0;
  grip.addEventListener('touchstart', e => { y0 = e.touches[0].clientY; dy = 0; sheet.style.transition = 'none'; }, { passive: true });
  grip.addEventListener('touchmove', e => {
    if (y0 == null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    sheet.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  grip.addEventListener('touchend', () => {
    sheet.style.transition = ''; sheet.style.transform = '';
    if (dy > 70) closeCard();
    y0 = null;
  });
}
