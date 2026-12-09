// The "+" button: add an expense in a few taps. Amount first (the number pad opens straight away),
// currency pre-set from where we are today, a category, Card or Cash, and an optional note.
// It's saved on the phone first and sent to the Expenses tab (straight away, or when back online).
import * as M from './money-store.js';
import { currencyOn } from './planner.js';
import { $, esc, cad, local, openModal, closeModal, toast } from './ui.js';

const CAT_LABELS = { 'SIM cards, laundry, other': 'SIM, laundry, other' };
let people = [];

export function initQuickAdd(trip) { people = trip.people?.length ? trip.people : ['Person 1', 'Person 2']; }
export const peopleList = () => people;

// "Who's using this phone?" — asked once, then remembered. Calls `then` with the name.
export function askWho(then, { force = false } = {}) {
  if (M.who() && !force) return then(M.who());
  const p = openModal(`<h2>Who’s using this phone?</h2>
    <p class="muted">Asked once. It goes in “Added by” in the sheet.</p>
    <div class="who-pick">${people.map(n => `<button data-who="${esc(n)}">${esc(n)}</button>`).join('')}</div>`);
  p.querySelectorAll('[data-who]').forEach(b => b.onclick = () => { M.setWho(b.dataset.who); closeModal(); then(b.dataset.who); });
}

export function openQuickAdd() {
  // The number pad only opens if the field is focused during the tap itself, so the form opens first
  // and "who" is asked on Save (only the very first time).
  const today = M.todayIso();
  let cur = currencyOn(today);
  let cat = '', paid = 'Card', manualRate = 0;
  const curs = M.currencies();
  if (!curs.includes(cur)) curs.unshift(cur);

  const p = openModal(`
    <h2>Add an expense <small class="muted" style="font-weight:500;font-size:13px">· today, ${M.fromIso(today).toLocaleDateString('en-CA', { month: 'short', day: 'numeric' })}</small></h2>
    <label class="qa-amount"><input id="qa-amt" type="text" inputmode="decimal" autocomplete="off" placeholder="0" aria-label="Amount"><span class="cur" id="qa-cur"></span></label>
    <div class="qa-conv" id="qa-conv"></div>
    <div class="chips" id="qa-curs">${curs.map(c => `<button class="chip sm" data-cur="${c}">${c}</button>`).join('')}</div>
    <div class="rate-line" id="qa-rate"></div>
    <h3>Category</h3>
    <div class="chips" id="qa-cats">${M.CATEGORIES.map(c => `<button class="chip" data-cat="${esc(c)}">${esc(CAT_LABELS[c] || c)}</button>`).join('')}</div>
    <p class="small muted" id="qa-catnote"></p>
    <h3>Paid with</h3>
    <div class="seg" id="qa-paid"><button data-paid="Card" class="on">Card</button><button data-paid="Cash">Cash</button></div>
    <label class="field"><span>Note (optional)</span><input id="qa-note" type="text" maxlength="120" placeholder="e.g. Dinner at the night market" autocomplete="off"></label>
    <p class="err" id="qa-err" role="alert"></p>
    <button class="wide-btn" id="qa-save" disabled>Save</button>`);
  const amt = $('#qa-amt', p);
  amt.focus();

  const amount = () => { const v = parseFloat(String(amt.value).replace(/[, ]/g, '')); return isFinite(v) && v > 0 ? v : 0; };
  const rate = () => manualRate || M.rateFor(cur).rate;

  function update() {
    $('#qa-cur', p).textContent = cur;
    p.querySelectorAll('[data-cur]').forEach(b => b.classList.toggle('on', b.dataset.cur === cur));
    p.querySelectorAll('[data-cat]').forEach(b => b.classList.toggle('on', b.dataset.cat === cat));
    $('#qa-catnote', p).textContent = cat && !M.inPlanner(cat) ? 'Not in the daily planner: tracked in Money → Budget.' : '';
    p.querySelectorAll('[data-paid]').forEach(b => b.classList.toggle('on', b.dataset.paid === paid));
    const r = rate(), a = amount();
    $('#qa-conv', p).innerHTML = cur === M.HOME_CURRENCY ? '' : a && r ? `≈ <b>${cad(a * r, 2)}</b>` : '';
    const info = M.rateFor(cur);
    const rl = $('#qa-rate', p);
    if (cur === M.HOME_CURRENCY) rl.innerHTML = '';
    else if (manualRate) rl.innerHTML = `Your rate: ${perCad(manualRate, cur)} <button class="link-btn" id="qa-rate-btn">Change</button>`;
    else if (info.rate) rl.innerHTML = `${perCad(info.rate, cur)}${info.from === 'today' ? '' : ` <span class="warn">(rate from ${esc(info.from)})</span>`} <button class="link-btn" id="qa-rate-btn">Use my own rate</button>`;
    else rl.innerHTML = `<span class="warn">No ${cur} rate yet (offline?).</span> <button class="link-btn" id="qa-rate-btn">Type the rate</button>`;
    const btn = $('#qa-rate-btn', p);
    if (btn) btn.onclick = askRate;
    $('#qa-save', p).disabled = !(a && cat && (cur === M.HOME_CURRENCY || r));
    $('#qa-save', p).textContent = !a ? 'Type an amount' : !cat ? 'Pick a category' : !r && cur !== M.HOME_CURRENCY ? 'Needs a rate' : 'Save';
  }

  // Own rate, e.g. from the bank app or a receipt, when the daily rate couldn't be fetched.
  function askRate() {
    const rl = $('#qa-rate', p);
    // Asked the way banks and exchange counters show it: 1 CAD = 18,250 VND.
    const shown = manualRate || M.rateFor(cur).rate;
    rl.innerHTML = `<label class="field" style="flex:1;margin:0"><span>1 CAD = how many ${cur}?</span>
      <input id="qa-rate-in" type="text" inputmode="decimal" value="${shown ? +(1 / shown).toPrecision(5) : ''}" autocomplete="off"></label>`;
    const inp = $('#qa-rate-in', p);
    inp.focus(); inp.select();
    const take = () => {
      const n = parseFloat(String(inp.value).replace(/,/g, ''));
      const r = isFinite(n) && n > 0 ? 1 / n : 0;
      const known = M.rateFor(cur).rate;
      manualRate = r && !(known && Math.abs(r / known - 1) < 1e-4) ? r : 0;
    };
    inp.oninput = () => { take(); const r = rate(), a = amount();
      $('#qa-conv', p).innerHTML = a && r ? `≈ <b>${cad(a * r, 2)}</b>` : '';
      $('#qa-save', p).disabled = !(a && cat && r); $('#qa-save', p).textContent = !r ? 'Needs a rate' : !a ? 'Type an amount' : !cat ? 'Pick a category' : 'Save'; };
    inp.onblur = () => { take(); update(); };
  }

  amt.oninput = update;
  p.querySelectorAll('[data-cur]').forEach(b => b.onclick = () => { cur = b.dataset.cur; manualRate = 0; update(); });
  p.querySelectorAll('[data-cat]').forEach(b => b.onclick = () => { cat = b.dataset.cat; update(); });
  p.querySelectorAll('[data-paid]').forEach(b => b.onclick = () => { paid = b.dataset.paid; update(); });
  update();

  $('#qa-save', p).onclick = () => {
    const a = amount(), r = cur === M.HOME_CURRENCY ? 1 : rate();
    if (!a || !cat || !r) return;
    const note = $('#qa-note', p).value.trim();
    const save = person => {
      const row = {
        'Entry ID': M.newId('E'), Date: today, Category: cat, What: note || cat,
        'Use from': today, 'Show in daily planner': M.inPlanner(cat) ? 'Yes' : 'No', 'Paid with': paid, Status: 'Paid',
        'Amount (local currency)': a, Currency: cur, 'Rate (CAD per 1 unit)': +(+r).toPrecision(6),
        'Added by': person, Notes: manualRate ? 'Rate typed in by hand' : ''
      };
      M.add('Expenses', row);
      closeModal();
      toast(`Saved ${local(a, cur)}${cur === M.HOME_CURRENCY ? '' : ` (≈ ${cad(a * r, 2)})`}${M.status().online ? '' : ' · will sync when online'}`);
    };
    if (M.who()) save(M.who());
    else askWho(save);
  };
}

// "1 CAD = 18,249 VND" (from a rate in CAD per 1 unit)
export const perCad = (r, cur) => `1 CAD = ${(1 / r).toLocaleString('en-CA', { maximumFractionDigits: 1 / r >= 100 ? 0 : 1 / r >= 10 ? 2 : 4 })} ${cur}`;
