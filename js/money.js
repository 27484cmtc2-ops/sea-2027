// Money tab, with a switch at the top: Budget | Wallet.
//  • Budget: the budget strip, ahead/behind the daily target so far, and what's paid, not paid yet and
//    left of the plan, in total and per category (the Budget tab's category table).
//  • Wallet: cash on hand per currency. "Took out cash" adds a withdrawal; "Count my wallet" (each night)
//    adds a count, and the cash spent since the last count becomes one Expenses row for the day.
import * as M from './money-store.js';
import { renderBudget } from './timeline.js';
import { currencyOn } from './planner.js';
import { peopleList, askWho, perCad } from './quickadd.js';
import { $, esc, cad, local, openModal, closeModal, toast, syncPill } from './ui.js';

let trip, view = 'budget';
const num = v => (v === '' || v == null || isNaN(+v)) ? 0 : +v;
const CHARGED = 'CAD charged (withdrawals, fee included)';
const fmtDay = s => M.fromIso(s).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });

export function initMoney(t) {
  trip = t;
  try { view = localStorage.getItem('money-view') || 'budget'; } catch {}
  // The budget strip lives here now (it used to be under the map's date slider).
  const box = document.createElement('div');
  box.id = 'money-strip'; box.className = 'card-box'; box.hidden = true;
  box.innerHTML = '<h3>Whole trip</h3>';
  box.appendChild($('#budget'));
  $('#money-budget').before(box);
  $('#money-screen .screen-body').classList.add('money');
  document.querySelectorAll('.money-seg [data-view]').forEach(b => b.onclick = () => {
    view = b.dataset.view;
    try { localStorage.setItem('money-view', view); } catch {}
    render();
  });
  M.onChange(() => { if (!$('#money-screen').hidden) render(); });
}

export function render() {
  syncPill($('#money-screen .sync-pill'));
  document.querySelectorAll('.money-seg [data-view]').forEach(b => b.classList.toggle('on', b.dataset.view === view));
  $('#money-budget').hidden = view !== 'budget';
  $('#money-wallet').hidden = view !== 'wallet';
  if (view !== 'budget') $('#money-strip').hidden = true;
  if (view === 'budget') renderBudgetView(); else renderWallet();
}

// ── Budget ──────────────────────────────────────────────────
function renderBudgetView() {
  const rows = M.budgetRows();
  const el = $('#money-budget');
  if (!rows.length) {
    $('#money-strip').hidden = true;
    el.innerHTML = `<p class="muted">${M.status().online ? 'Loading the budget from the sheet…' : 'Offline: the budget shows once the sheet has been read once.'}</p>`;
    return;
  }
  // Entries still waiting to sync are added to their category, so the numbers move straight away.
  const pending = {};
  for (const r of M.expenses()) if (r._pending && r.Category) pending[r.Category] = (pending[r.Category] || 0) + num(r['Amount (CAD)']);
  const pendTotal = Object.values(pending).reduce((a, b) => a + b, 0);

  const total = rows.find(r => /^total$/i.test(String(r.Category).trim()));
  const cats = rows.filter(r => r !== total && String(r.Category).trim());
  const planned = total ? num(total['Planned (CAD)']) : cats.reduce((s, r) => s + num(r['Planned (CAD)']), 0);
  const actual = (total ? num(total['Actual (CAD)']) : cats.reduce((s, r) => s + num(r['Actual (CAD)']), 0)) + pendTotal;

  // The strip, with the sheet's live numbers (the trip data's numbers if the sheet's top lines are missing).
  const b = trip.budget || {};
  const tripBudget = M.budgetValue('Trip budget') || b.tripBudgetCad || planned;
  renderBudget({
    spentCad: actual, plannedTotalCad: planned,
    tripBudgetCad: tripBudget,
    goalPerMonthCad: M.budgetValue('Monthly budget') || b.goalPerMonthCad || 0,
    tripDays: M.budgetValue('Trip length') || b.tripDays || 0,
    paidNote: ''
  });
  $('#money-strip').hidden = false;

  // Ahead / behind the daily target so far.
  const pace = M.pace(trip.trip.start, trip.trip.end);
  const target = M.dailyTarget();
  let paceHtml;
  if (!pace.started) paceHtml = `<div class="big-line"><span>Trip starts in</span><b>${pace.daysToGo} day${pace.daysToGo === 1 ? '' : 's'}</b></div>
      <p class="small muted">Daily target ${cad(target)} for two: ${M.DAILY_COVERS}. Flights, insurance and visas are counted only below.
      Once we’re travelling this shows if we’re ahead or behind.</p>`;
  else {
    const ahead = pace.diff >= 0;
    paceHtml = `<div class="big-line"><span>${ahead ? 'Ahead' : 'Behind'} by</span><b class="${ahead ? 'pace-ok' : 'pace-over'}">${cad(Math.abs(pace.diff))}</b></div>
      <p class="small muted">Day ${pace.days}: spent ${cad(pace.spent)} vs. target ${cad(pace.target)} (${cad(target)} a day). Same days as the Planner.</p>`;
  }

  // Left over = trip budget − everything planned (the Budget tab's own numbers), with the sum shown.
  const leftOver = Math.round(tripBudget) - Math.round(planned);
  if (planned) paceHtml += `<div class="big-line"><span>${leftOver >= 0 ? 'Left over' : 'Over budget by'}</span><b class="${leftOver >= 0 ? 'pace-ok' : 'pace-over'}">${cad(Math.abs(leftOver))}</b></div>
      <p class="small muted">${cad(tripBudget)} trip budget − ${cad(planned)} planned = ${leftOver < 0 ? '−' : ''}${cad(Math.abs(leftOver))}.
      ${leftOver >= 0 ? 'Not planned for anything yet, and not for daily spending.' : 'The plan costs more than the trip budget.'}</p>`;

  // Paid / not paid yet / left, for the whole trip and for each category. "Left" is the sheet's own
  // Planned − Actual; Actual is split by each entry's Status.
  const split = M.paidByCategory();
  const catHtml = r => {
    const name = String(r.Category).trim(), c = split[name] || { unpaid: 0, items: [] };
    const got = num(r['Actual (CAD)']) + (pending[r.Category] || 0), p = num(r['Planned (CAD)']);
    const head = `<span class="cat-top"><b>${esc(name)}${pending[r.Category] ? ' <span class="tag">+ waiting</span>' : ''}</b><span class="muted">${cad(p)} planned</span></span>
      ${splitHtml(got - c.unpaid, c.unpaid, p)}`;
    if (!c.items.length) return `<div class="cat">${head}</div>`;
    return `<details class="cat" data-cat="${esc(name)}"${openCats.has(name) ? ' open' : ''}><summary>${head}</summary>
      <ul class="hist">${c.items.map(i => `<li><span>${esc(i.what)}<small class="${i.unpaid ? 'due' : 'done'}">${i.unpaid ? 'Not paid yet' : '✓ Paid'}</small></span><b>${cad(i.amount)}</b></li>`).join('')}</ul></details>`;
  };
  const unpaid = M.paidSplit().unpaid;

  el.innerHTML = `
    <div class="card-box">${paceHtml}</div>
    <div class="card-box">
      <h3>What’s paid so far</h3>
      <div class="cat total"><span class="cat-top"><b>Whole trip</b><span class="muted">${cad(planned)} planned</span></span>
        ${splitHtml(actual - unpaid, unpaid, planned)}</div>
      ${cats.map(catHtml).join('')}
      <p class="small muted">Not paid yet = booked, charged later. Left = not booked or spent. Tap a category with › to see what’s in it.</p>
    </div>`;
  el.querySelectorAll('details.cat').forEach(d => d.ontoggle = () => openCats[d.open ? 'add' : 'delete'](d.dataset.cat));
}

// Categories opened by a tap: kept open when the numbers refresh.
const openCats = new Set();

// A bar and the same three amounts in words: paid, booked but not paid yet, and left of the plan.
function splitHtml(paid, unpaid, planned) {
  const left = planned - paid - unpaid, all = Math.max(planned, paid + unpaid) || 1;
  const words = [
    Math.round(paid) && `<b class="done">${cad(paid)}</b> paid`,
    Math.round(unpaid) && `<b class="due">${cad(unpaid)}</b> not paid yet`,
    Math.round(left) < 0 ? `<b class="neg">${cad(-left)}</b> over` : `<b>${cad(left)}</b> left`
  ].filter(Boolean);
  return `<span class="split"><i class="paid" style="width:${paid / all * 100}%"></i><i class="unpaid" style="width:${unpaid / all * 100}%"></i></span>
    <span class="cat-nums">${words.map(w => `<span>${w}</span>`).join('')}</span>`;
}

// ── Wallet ──────────────────────────────────────────────────
function renderWallet() {
  const people = peopleList();
  const el = $('#money-wallet');
  const w = M.wallet(people);
  const rows = M.cashRows();
  const missing = rows.filter(r => /withdrawal/i.test(r.Type) && !num(r[CHARGED]));
  const toAdd = M.cashNotAdded(people);
  const recent = [...rows].sort((a, b) => String(b.Date).localeCompare(String(a.Date)) || num(b._row || 1e9) - num(a._row || 1e9)).slice(0, 12);

  el.innerHTML = `
    <div class="card-box">
      <h3>Cash on hand</h3>
      ${w.length ? `<div class="cash-list">${w.map(c => `<div class="cash-cur"><div><b>${esc(local(c.total, c.cur))}</b>
          <small>${c.each.filter(e => e.amount).map(e => `${esc(e.person)} ${esc(local(e.amount, c.cur))}`).join(' · ')}</small></div>
          <small>${M.atmRate(c.cur) ? `ATM: ${perCad(M.atmRate(c.cur), c.cur)}` : ''}</small></div>`).join('')}</div>`
        : `<p class="muted small">No cash yet. Tap “Took out cash” after an ATM.</p>`}
      <div class="btn-row"><button class="wide-btn" id="w-took">Took out cash</button><button class="ghost-btn" id="w-count">Count my wallet</button></div>
      <p class="small muted">Count what’s left each night: the cash spent that day goes into Expenses as one line (“Cash spent”).</p>
    </div>
    ${toAdd.length ? `<div class="card-box"><h3>Not in Expenses yet</h3>
      <p class="small muted">Cash you spent that still needs an exchange rate.</p>
      <ul class="hist">${toAdd.map(d => `<li><span>${esc(fmtDay(d.date))}<small>${d.parts.map(x => `${esc(x.person)} ${esc(local(x.spent, x.cur))}`).join(' · ')}</small></span>
        <button class="link-btn" data-cash-day="${esc(d.date)}">Add</button></li>`).join('')}</ul></div>` : ''}
    ${missing.length ? `<div class="card-box"><h3>Add the CAD charged</h3>
      <p class="small muted">From the bank app, fee included. It gives the real ATM rate.</p>
      <ul class="hist">${missing.map(r => `<li><span>${esc(fmtDay(r.Date))} · ${esc(r.Person)}<small>${esc(local(r['Amount (local currency)'], r.Currency))}</small></span>
        <button class="link-btn" data-charge="${esc(r['Entry ID'])}">Add CAD</button></li>`).join('')}</ul></div>` : ''}
    ${recent.length ? `<div class="card-box"><h3>Recent</h3><ul class="hist">${recent.map(r => `<li><span>${esc(fmtDay(r.Date))} · ${esc(r.Person)} · ${esc(r.Type === 'Count' ? 'counted' : 'took out')}
        ${r._pending ? '<span class="tag">waiting to sync</span>' : ''}<small>${esc(r.Note || '')}</small></span>
        <b>${esc(local(r['Amount (local currency)'], r.Currency))}</b></li>`).join('')}</ul></div>` : ''}`;

  $('#w-took', el).onclick = () => askWho(openWithdrawal);
  $('#w-count', el).onclick = () => askWho(openCount);
  el.querySelectorAll('[data-cash-day]').forEach(b => b.onclick = () => addCashDay(b.dataset.cashDay, 'Added to Expenses.'));
  el.querySelectorAll('[data-charge]').forEach(b => b.onclick = () => openCharged(rows.find(r => r['Entry ID'] === b.dataset.charge)));
}

const curChips = (sel, id) => `<div class="chips" id="${id}">${M.currencies().filter(c => c !== M.HOME_CURRENCY)
  .map(c => `<button class="chip sm${c === sel ? ' on' : ''}" data-cur="${c}">${c}</button>`).join('')}</div>`;
const personChips = (sel, id) => `<div class="seg" id="${id}">${peopleList().map(p => `<button data-person="${esc(p)}" class="${p === sel ? 'on' : ''}">${esc(p)}</button>`).join('')}</div>`;
const parse = v => { const n = parseFloat(String(v).replace(/[, ]/g, '')); return isFinite(n) ? n : NaN; };
function wireChips(p, sel, attr, set) {
  p.querySelectorAll(`${sel} [data-${attr}]`).forEach(b => b.onclick = () => {
    p.querySelectorAll(`${sel} [data-${attr}]`).forEach(x => x.classList.toggle('on', x === b));
    set(b.dataset[attr]);
  });
}

function openWithdrawal(me) {
  let cur = currencyOn(M.todayIso());
  if (cur === M.HOME_CURRENCY) cur = M.currencies().find(c => c !== M.HOME_CURRENCY) || cur;
  let person = me;
  const p = openModal(`<h2>Took out cash</h2>
    <label class="field"><span>Cash you got (local currency)</span><input id="wd-amt" type="text" inputmode="decimal" autocomplete="off" placeholder="0"></label>
    ${curChips(cur, 'wd-curs')}
    <div class="field-row">
      <label class="field"><span>ATM fee (local, if any)</span><input id="wd-fee" type="text" inputmode="decimal" autocomplete="off" placeholder="0"></label>
      <label class="field"><span>CAD charged (later is fine)</span><input id="wd-cad" type="text" inputmode="decimal" autocomplete="off" placeholder="from the bank app"></label>
    </div>
    <h3>Who</h3>${personChips(person, 'wd-who')}
    <p class="err" id="wd-err"></p>
    <button class="wide-btn" id="wd-save">Save</button>`);
  $('#wd-amt', p).focus();
  wireChips(p, '#wd-curs', 'cur', v => cur = v);
  wireChips(p, '#wd-who', 'person', v => person = v);
  $('#wd-save', p).onclick = () => {
    const a = parse($('#wd-amt', p).value), fee = parse($('#wd-fee', p).value || '0'), c = $('#wd-cad', p).value.trim() ? parse($('#wd-cad', p).value) : '';
    if (!(a > 0)) return $('#wd-err', p).textContent = 'Type how much cash you got.';
    if (isNaN(fee) || fee < 0 || c !== '' && !(c > 0)) return $('#wd-err', p).textContent = 'Check the fee and CAD amounts.';
    M.add('Cash wallet', { 'Entry ID': M.newId('C'), Date: M.todayIso(), Person: person, Type: 'Withdrawal', Currency: cur,
      'Amount (local currency)': a, 'ATM fee (local currency)': fee || '', [CHARGED]: c, Note: '' });
    closeModal();
    toast(`Saved: ${person} took out ${local(a, cur)}`);
  };
}

function openCount(me) {
  let person = me;
  const today = M.todayIso();
  const draw = () => {
    // The currencies this person has, plus today's.
    const curs = [...new Set([...M.currencies().filter(c => c !== M.HOME_CURRENCY && M.onHand(person, c)), currencyOn(today)].filter(c => c !== M.HOME_CURRENCY))];
    return curs.map(c => `<label class="field"><span>${c} left${M.onHand(person, c) ? ` (the app thinks ${esc(local(M.onHand(person, c), c))})` : ''}</span>
      <input data-count="${c}" type="text" inputmode="decimal" autocomplete="off" placeholder="0"></label>`).join('');
  };
  const p = openModal(`<h2>Count my wallet</h2>
    <p class="small muted">How much cash is left right now? Each of you counts your own.</p>
    ${personChips(person, 'ct-who')}
    <div id="ct-fields">${draw()}</div>
    <p class="err" id="ct-err"></p>
    <button class="wide-btn" id="ct-save">Save count</button>`);
  const focus = () => p.querySelector('[data-count]')?.focus();
  focus();
  wireChips(p, '#ct-who', 'person', v => { person = v; $('#ct-fields', p).innerHTML = draw(); focus(); });
  $('#ct-save', p).onclick = () => {
    const vals = [...p.querySelectorAll('[data-count]')].filter(i => i.value.trim() !== '').map(i => [i.dataset.count, parse(i.value)]);
    if (!vals.length) return $('#ct-err', p).textContent = 'Type what’s left (0 if none).';
    if (vals.some(([, v]) => !(v >= 0))) return $('#ct-err', p).textContent = 'Check the numbers.';
    for (const [cur, v] of vals)
      // One count per person, currency and day: counting again today corrects it.
      M.add('Cash wallet', { 'Entry ID': `C-${today.replace(/-/g, '').slice(2)}-${person}-${cur}`, Date: today, Person: person, Type: 'Count',
        Currency: cur, 'Amount (local currency)': v, Note: '' });
    closeModal();
    const spent = M.cashSpentOn(today, peopleList()).filter(x => x.person === person && x.spent);
    addCashDay(today, spent.length ? `Counted. ${person} spent ${spent.map(x => local(x.spent, x.cur)).join(' + ')} in cash (added to Expenses).` : 'Counted.');
  };
}

// Puts a day's cash spending in Expenses. If there's no exchange rate, asks for it instead of saving C$0.
function addCashDay(date, done) {
  const { missing } = M.saveDailyCash(date, peopleList());
  if (!missing.length) return toast(done);
  const p = openModal(`<h2>What’s the exchange rate?</h2>
    <p class="muted">Your count is saved. This phone has no ${missing.map(esc).join(' or ')} rate yet, so type it to add the cash you spent to Expenses.</p>
    ${missing.map(c => `<label class="field"><span>1 CAD = how many ${esc(c)}?</span><input data-rate="${esc(c)}" type="text" inputmode="decimal" autocomplete="off"></label>`).join('')}
    <p class="err" id="cr-err"></p>
    <button class="wide-btn" id="cr-save">Add to Expenses</button>
    <p class="small muted">No rate handy? Close this and add it later in Money → Wallet.</p>`);
  p.querySelector('[data-rate]').focus();
  $('#cr-save', p).onclick = () => {
    const typed = {};
    for (const i of p.querySelectorAll('[data-rate]')) {
      const n = parse(i.value);
      if (!(n > 0)) return $('#cr-err', p).textContent = `Type how many ${i.dataset.rate} you get for 1 CAD.`;
      typed[i.dataset.rate] = 1 / n;
    }
    M.saveDailyCash(date, peopleList(), typed);
    closeModal();
    toast(done);
  };
}

function openCharged(r) {
  if (!r) return;
  const p = openModal(`<h2>CAD charged</h2>
    <p class="muted">${esc(fmtDay(r.Date))} · ${esc(r.Person)} took out ${esc(local(r['Amount (local currency)'], r.Currency))}${num(r['ATM fee (local currency)']) ? ` (fee ${esc(local(r['ATM fee (local currency)'], r.Currency))})` : ''}.</p>
    <label class="field"><span>CAD the bank charged, fee included</span><input id="ch-cad" type="text" inputmode="decimal" autocomplete="off"></label>
    <p class="err" id="ch-err"></p>
    <button class="wide-btn" id="ch-save">Save</button>`);
  $('#ch-cad', p).focus();
  $('#ch-save', p).onclick = () => {
    const c = parse($('#ch-cad', p).value);
    if (!(c > 0)) return $('#ch-err', p).textContent = 'Type the CAD amount.';
    M.add('Cash wallet', { 'Entry ID': r['Entry ID'], [CHARGED]: c });
    closeModal();
    toast(`Saved. ATM rate: ${perCad(c / num(r['Amount (local currency)']), r.Currency)}`);
  };
}
