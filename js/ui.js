// Small shared bits for the Planner and Money tabs: a pop-up panel, a toast, money formatting, the sync pill.
import * as M from './money-store.js';

export const $ = (s, el = document) => el.querySelector(s);
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const cad = (n, dp = 0) => (n < 0 ? '−' : '') + 'C$' + Math.abs(n).toLocaleString('en-CA', { minimumFractionDigits: dp, maximumFractionDigits: dp });
export const local = (n, cur) => `${(+n || 0).toLocaleString('en-CA', { maximumFractionDigits: cur === 'VND' ? 0 : 2 })} ${cur}`;

// Pop-up panel from the bottom (phones) / centred (wide screens). Returns the panel element.
let closeHook = null;
export function openModal(html, { onClose } = {}) {
  closeModal();
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true"><button class="modal-x" aria-label="Close">×</button>${html}</div>`;
  document.body.appendChild(wrap);
  wrap.addEventListener('click', e => { if (e.target === wrap) closeModal(); });
  $('.modal-x', wrap).onclick = closeModal;
  closeHook = onClose || null;
  requestAnimationFrame(() => wrap.classList.add('open'));
  return $('.modal', wrap);
}
export function closeModal() {
  const w = $('.modal-wrap');
  if (!w) return;
  w.remove();
  const h = closeHook; closeHook = null;
  if (h) h();
}

export function toast(msg) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2600);
}

// "✓ Up to date" / "2 waiting to sync" / "Offline · 2 waiting" / "1 not saved". Tap for details.
export function syncPill(el) {
  const s = M.status();
  let text, cls;
  if (!s.ready) { text = 'Sheet not connected'; cls = 'bad'; }
  else if (s.failed.length) { text = `${s.failed.length} not saved · tap`; cls = 'bad'; }
  else if (s.waiting) { text = `${navigator.onLine ? '' : 'Offline · '}${s.waiting} waiting to sync`; cls = 'wait'; }
  else if (!s.online) { text = navigator.onLine ? 'Can’t reach the sheet' : 'Offline'; cls = 'wait'; }
  else if (s.syncing) { text = 'Syncing…'; cls = 'wait'; }
  else { text = '✓ Up to date'; cls = 'ok'; }
  el.className = 'sync-pill ' + cls;
  el.textContent = text;
  el.onclick = () => {
    const st = M.status();
    if (!st.failed.length) { M.sync(); M.refresh(); toast(navigator.onLine ? (st.online ? 'Syncing with the sheet…' : 'Trying the sheet again. Entries are kept on this phone until it answers.') : 'Offline: entries are kept on this phone and sent when back online.'); return; }
    const p = openModal(`<h2>Not saved yet</h2>
      <p class="muted">The sheet refused these. They're kept on this phone until you try again or remove them.</p>
      <ul class="failed-list">${st.failed.map(q => `<li><b>${esc(q.row.What || q.row.Type || q.tab)}</b>
        ${q.row['Amount (local currency)'] ? esc(local(q.row['Amount (local currency)'], q.row.Currency)) : ''}
        <small>${esc(q.error)}</small><button class="link-btn" data-rm="${q.qid}">Remove</button></li>`).join('')}</ul>
      <button class="wide-btn" id="retry-failed">Try again</button>`);
    $('#retry-failed', p).onclick = () => { M.retryFailed(); closeModal(); };
    p.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => {
      if (!confirm('Remove this entry from the phone? It is not in the sheet.')) return;
      M.removeQueued(b.dataset.rm); closeModal();
    });
  };
}
