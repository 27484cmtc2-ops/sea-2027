// Trip overview: tap the title chip. Countdown, what's still to book, visa days, all to-dos.
import { openPanel, isPanel, openCard, indexOfStop, todoList, wireTodos, visaRow, esc, fmt } from './card.js';
import { countdown, bookings, visaStays, todos, byDate, parseDate, today, daysBetween } from './trip-stats.js';

let trip, onChanged = () => {};

export function initOverview(t, { onChange } = {}) {
  trip = t;
  if (onChange) onChanged = onChange;
}

// `toTodos` opens it scrolled down to the to-do list.
export function openOverview({ toTodos = false } = {}) {
  openPanel(html(), root => {
    wire(root);
    if (toTodos) root.scrollTop += root.querySelector('.todo').getBoundingClientRect().top - root.getBoundingClientRect().top;
  });
}

function html() {
  const c = countdown(trip), b = bookings(trip), td = todos(trip), visas = visaStays(trip);
  const t = today();
  const big = c.phase === 'before' ? `<b>${c.n}</b><small>${c.n === 1 ? 'day' : 'days'} to go</small>`
    : c.phase === 'during' ? `<b>${c.n}</b><small>day of ${c.total}</small>`
    : `<b>✓</b><small>home</small>`;
  const warn = visas.filter(v => v.level === 'over' || v.level === 'tight');
  const open = byDate(td.all.filter(x => !x.done)), doneItems = td.all.filter(x => x.done);

  return `
  <header class="card-head">
    <div class="badge booked home"><svg viewBox="0 0 24 24" width="18" height="18"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" d="M5 6h14v14H5zM5 10h14M9 3.5v4M15 3.5v4"/></svg></div>
    <div>
      <p class="eyebrow">Trip overview</p>
      <h2>${esc(trip.trip.title)}</h2>
      <p class="subtitle">${fmt(trip.trip.start)} – ${fmt(trip.trip.end)} · ${c.total} days</p>
    </div>
  </header>

  <div class="ov-stats">
    <div class="ov-stat">${big}</div>
    <div class="ov-stat"><b>${b.booked}<i>/${b.total}</i></b><small>stays booked</small></div>
    <div class="ov-stat"><b>${td.done}<i>/${td.total}</i></b><small>to-dos done</small></div>
  </div>

  <section>
    <h3>Still to book</h3>
    <div class="ov-bar"><i style="width:${(b.booked / b.total) * 100}%"></i></div>
    ${b.open.length ? `<ul class="ov-list">${b.open.map(s => {
      const n = daysBetween(t, parseDate(s.start));
      const when = n > 1 ? `in ${n} days` : n === 1 ? 'tomorrow' : n === 0 ? 'today' : 'started';
      return `<li><button data-open="${esc(s.id)}"><span class="ov-num">${s.num}</span>
        <span class="ov-main"><b>${s.flag || ''} ${esc(s.city)}</b><small>${fmt(s.start)} · ${s.nights} nights · ${when}</small></span>
        <span class="ov-go">›</span></button></li>`;
    }).join('')}</ul>` : '<p>Everything is booked. 🎉</p>'}
  </section>

  <section>
    <h3>Visa days</h3>
    ${warn.length ? `<p class="visa-alert">${warn.map(v => `${v.flag || ''} ${esc(v.country)}: ${v.level === 'over' ? 'over the limit' : 'close to the limit'}`).join(' · ')}</p>` : ''}
    ${visas.map(visaRow).join('')}
    <p class="muted small">${esc(trip.visas?._note || 'Limits are for your passport. Check the official sites before you go.')}</p>
  </section>

  <section class="todo">
    <h3>To do · ${open.length} left</h3>
    ${open.length ? todoList(open, { showStop: true }) : '<p>All done. ✓</p>'}
    ${doneItems.length ? `<details class="ov-done"><summary>${doneItems.length} done</summary>${todoList(doneItems, { showStop: true })}</details>` : ''}
  </section>
  <div class="ov-end"></div>`;
}

function wire(root) {
  root.querySelectorAll('[data-open]').forEach(b => (b.onclick = () => openCard(indexOfStop(b.dataset.open))));
  // Ticking a box updates the counts; re-draw shortly after so the tick is seen first.
  wireTodos(root, () => {
    onChanged();
    clearTimeout(wire.t);
    wire.t = setTimeout(() => {
      if (!isPanel()) return; // they've moved on to a stop card or closed it
      const y = root.scrollTop; openPanel(html(), wire); root.scrollTop = y;
    }, 450);
  });
}
