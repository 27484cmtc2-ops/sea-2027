// Hide the bottom dock (swipe down) and the legend (swipe left) to see more map.
// A small tab stays at the edge; tap it (or swipe it back) to bring the panel back.
// Remembered on this phone.

const $ = s => document.querySelector(s);

export function initPanels({ onChange = () => {} } = {}) {
  setupPanel({
    el: $('#dock'), tab: $('#dock-tab'), grip: $('#dock-grip'),
    cls: 'dock-hidden', store: 'dock', axis: 'y', dir: 1, onChange
  });
  setupPanel({
    el: $('.legend'), tab: $('#legend-tab'), grip: $('#legend-grip'),
    cls: 'legend-hidden', store: 'legend', axis: 'x', dir: -1, onChange,
    startHidden: true // until someone opens it on this phone: more room for the map
  });
}

function setupPanel({ el, tab, grip, cls, store, axis, dir, onChange, startHidden = false }) {
  const key = 'hide-' + store;
  const set = hidden => {
    document.body.classList.toggle(cls, hidden);
    try { localStorage.setItem(key, hidden ? '1' : ''); } catch {}
    onChange();
  };
  let saved = startHidden; try { const v = localStorage.getItem(key); if (v !== null) saved = !!v; } catch {}
  document.body.classList.toggle(cls, saved);

  grip.addEventListener('click', e => { e.stopPropagation(); set(true); });
  tab.addEventListener('click', e => { e.stopPropagation(); set(false); });
  onSwipe(el, axis, dir, () => set(true), { follow: true });   // swipe the panel away
  onSwipe(tab, axis, -dir, () => set(false));                  // swipe the tab back in
}

// Calls `done` when a finger moves at least 45px along `axis` in direction `dir` (+1 = down/right).
// With `follow`, the panel moves with the finger. Ignores drags that start on the date slider.
function onSwipe(el, axis, dir, done, { follow = false } = {}) {
  let start = null, moved = 0, locked = null;
  el.addEventListener('touchstart', e => {
    if (e.target.closest('input[type="range"]')) return;
    const t = e.touches[0];
    start = { x: t.clientX, y: t.clientY }; moved = 0; locked = null;
  }, { passive: true });
  el.addEventListener('touchmove', e => {
    if (!start) return;
    const t = e.touches[0];
    const dx = t.clientX - start.x, dy = t.clientY - start.y;
    if (!locked && Math.hypot(dx, dy) > 8) locked = Math.abs(axis === 'y' ? dy : dx) > Math.abs(axis === 'y' ? dx : dy) ? 'mine' : 'other';
    if (locked !== 'mine') return;
    moved = Math.max(0, (axis === 'y' ? dy : dx) * dir);
    if (follow) {
      el.style.transition = 'none';
      el.style.transform = axis === 'y' ? `translateY(${moved * dir}px)` : `translateX(${moved * dir}px)`;
    }
  }, { passive: true });
  const end = () => {
    if (!start) return;
    if (follow) { el.style.transition = ''; el.style.transform = ''; }
    if (locked === 'mine' && moved > 45) done();
    start = null;
  };
  el.addEventListener('touchend', end);
  el.addEventListener('touchcancel', end);
}
