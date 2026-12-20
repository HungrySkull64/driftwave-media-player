'use strict';
// The right-click menu window: draws the items the player sends (all text goes
// in as text, never as HTML), tells it its size, and reports what was picked.
// Item shapes (made by openMenu in src/app/features.js):
//   'sep'                                   a line
//   { t: 'title', text, value: {id, text} } a small heading, with a value on the right
//   { t: 'chips', actions, chips: [{ id, label, on, tip, close }] }
//   { t: 'slider', id, min, max, step, value }
//   { t: 'grid', items: [...] }             two columns of items
//   { t: 'item', id, sid, label, on, off, hint, key, tip, keep }
const m = document.getElementById('m');
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const setFill = (r) => r.style.setProperty('--fill', `${((r.value - r.min) / (r.max - r.min || 1)) * 100}%`);

function item(it) {
  if (it === 'sep') return el('div', 'm-sep');
  if (it.t === 'title') {
    const d = el('div', 'm-title', it.text);
    if (it.value) { const v = el('span', 'm-val', it.value.text); v.dataset.sid = it.value.id; d.append(v); }
    return d;
  }
  if (it.t === 'chips') {
    // A row of choices that stays open, so you can see the change. With
    // `actions` they're buttons that don't stay lit.
    const d = el('div', it.actions ? 'm-chips m-actions' : 'm-chips');
    d.append(...it.chips.map((c) => {
      const b = el('button', c.on ? 'm-chip on' : 'm-chip', c.label);
      if (c.tip) b.title = c.tip;
      b.addEventListener('click', () => {
        d.querySelectorAll('.m-chip').forEach((x) => x.classList.toggle('on', x === b));
        window.menuHost.pick(c.id, null, !!c.close);
      });
      return b;
    }));
    return d;
  }
  if (it.t === 'slider') {
    const r = el('input');
    r.type = 'range'; r.min = it.min; r.max = it.max; r.step = it.step; r.value = it.value;
    setFill(r);
    r.addEventListener('input', () => { setFill(r); window.menuHost.pick(it.id, +r.value, false); });
    return r;
  }
  if (it.t === 'grid') { const d = el('div', 'm-grid'); d.append(...it.items.map(item)); return d; }
  const b = el('button', 'm-item');
  b.setAttribute('role', 'menuitem');
  b.classList.toggle('on', !!it.on);
  b.classList.toggle('off', !!it.off);
  const label = el('span', '', it.label);
  if (it.sid) label.dataset.sid = it.sid;
  b.append(label);
  if (it.hint) { const h = el('span', 'm-hint', it.hint); h.title = it.hint; b.append(h); }
  if (it.key) b.append(el('kbd', 'm-key', it.key));
  if (it.tip) b.title = it.tip;
  b.addEventListener('click', () => window.menuHost.pick(it.id, null, !it.keep));
  return b;
}

window.menuHost.onRender((items, compact) => {
  m.classList.toggle('compact', !!compact);
  m.replaceChildren(...items.map(item));
  if (!items.length) return;
  // Measure at full height; the window is then sized to fit (and scrolls if it can't).
  m.classList.add('measuring');
  const w = m.offsetWidth, h = m.offsetHeight;
  m.classList.remove('measuring');
  m.scrollTop = 0;
  window.menuHost.size(w, h);
});
// The player updates a value while the menu is open (zoom, speed, visual name…).
window.menuHost.onSet((id, text) => {
  for (const e of m.querySelectorAll('[data-sid]')) if (e.dataset.sid === id) e.textContent = text;
});
document.addEventListener('contextmenu', (e) => e.preventDefault());
