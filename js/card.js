// The city card: a bottom sheet on phones, a side panel on wider screens.

const sheet = document.getElementById('sheet');
const body = sheet.querySelector('.sheet-body');
let entries = [];      // [home, stop1, stop2, …] in travel order
let current = -1;
let onChange = () => {};

export function initCard(trip, { onSelect }) {
  entries = [trip.home, ...trip.stops];
  onChange = onSelect;
  sheet.querySelector('.sheet-close').addEventListener('click', closeCard);
  document.addEventListener('keydown', e => {
    if (current < 0) return;
    if (e.key === 'Escape') closeCard();
    if (e.key === 'ArrowRight') step(1);
    if (e.key === 'ArrowLeft') step(-1);
  });
  enableSwipeToClose();
}

export const indexOfStop = id => entries.findIndex(e => e.id === id);
export const isOpen = () => current >= 0;

export function openCard(i) {
  current = (i + entries.length) % entries.length;
  const e = entries[current];
  body.innerHTML = e.id === 'home' ? homeHtml(e) : stopHtml(e);
  body.scrollTop = 0;
  sheet.classList.add('open');
  sheet.setAttribute('aria-hidden', 'false');
  document.body.classList.add('card-open');

  body.querySelector('[data-prev]').onclick = () => step(-1);
  body.querySelector('[data-next]').onclick = () => step(1);
  body.querySelectorAll('[data-goto]').forEach(b => (b.onclick = () => openCard(indexOfStop(b.dataset.goto))));
  onChange(e);
}

export function closeCard() {
  if (current < 0) return;
  current = -1;
  sheet.classList.remove('open');
  sheet.setAttribute('aria-hidden', 'true');
  document.body.classList.remove('card-open');
  onChange(null);
}

const step = d => openCard(current + d);

// ── Formatting helpers ──────────────────────────────────────
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
export const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmt = (s, opts = { month: 'short', day: 'numeric' }) => parseDate(s).toLocaleDateString('en-CA', opts);
const money = n => 'C$' + Number(n).toLocaleString('en-CA', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });
const mapsUrl = e => 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(e.mapsQuery || `${e.lat},${e.lng}`);
const statusChip = s => `<span class="chip ${s}">${s === 'booked' ? 'Booked' : 'Planned'}</span>`;

function section(title, content) {
  if (!content || (Array.isArray(content) && !content.length)) return '';
  const inner = Array.isArray(content)
    ? `<ul>${content.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`
    : `<p>${esc(content)}</p>`;
  return `<section><h3>${title}</h3>${inner}</section>`;
}

function nav() {
  const prev = entries[(current - 1 + entries.length) % entries.length];
  const next = entries[(current + 1) % entries.length];
  const name = e => e.id === 'home' ? e.city : `${e.order}. ${e.city}`;
  return `<footer class="card-nav">
    <button data-prev aria-label="Previous stop: ${esc(name(prev))}"><span>‹ Previous</span><small>${esc(name(prev))}</small></button>
    <a class="maps-btn" href="${mapsUrl(entries[current])}" target="_blank" rel="noopener">Street map ↗</a>
    <button data-next aria-label="Next stop: ${esc(name(next))}"><span>Next ›</span><small>${esc(name(next))}</small></button>
  </footer>`;
}

function stopHtml(s) {
  // Bangkok (visited twice): little tabs to jump between the two visits.
  const visits = entries.filter(e => e.pin && e.pin === s.pin);
  const tabs = visits.length > 1 ? `<div class="visit-tabs">${visits.map(v =>
    `<button data-goto="${v.id}" class="${v.id === s.id ? 'on' : ''}">Visit ${v.order} · ${fmt(v.start)}–${fmt(v.end)}</button>`).join('')}</div>` : '';

  return `
  <header class="card-head">
    <div class="badge ${s.status}">${s.order}</div>
    <div>
      <p class="eyebrow">${s.flag || ''} ${esc(s.country)} · Stop ${s.order} of ${entries.length - 1}</p>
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
  ${section('Stay', s.stay)}
  ${section('Getting there', s.gettingThere)}
  ${section('Weather', s.weather)}
  ${section('Notes', s.notes)}
  ${s.todo.length ? `<section class="todo"><h3>To do</h3><ul>${s.todo.map(t => `<li>${esc(t)}</li>`).join('')}</ul></section>` : ''}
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
