// Tap Water on Home: a small card with the glass filling up and − / + so a wrong tap can be taken back.
import { WATER_GLASSES, addWater, logged } from './habits.js';
import { liveIcon } from './liveicon.js';
import { feel } from './native.js';

const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};

export function openWater(key, onChange) {
  const wrap = h('div', 'sleep-edit'), card = h('div', 'sleep-edit-card water-card');
  const count = h('div', 'water-count'), note = h('p', 'today-note');
  const less = h('button', 'pc-btn water-step', '−'), more = h('button', 'pc-btn water-step primary', '+');
  less.setAttribute('aria-label', 'One glass less');
  more.setAttribute('aria-label', 'One glass more');
  const glass = liveIcon('water', 'pop', 0);
  const show = () => {
    const n = logged(key).water ?? 0;
    glass.style.setProperty('--fill', Math.min(1, n / WATER_GLASSES));
    count.textContent = `${n} of ${WATER_GLASSES}`;
    note.textContent = n >= WATER_GLASSES ? 'Done' : `${WATER_GLASSES - n} more to go`;
    less.disabled = n === 0;
  };
  const step = (d) => { addWater(key, d); feel('tick'); show(); onChange?.(); };
  less.onclick = () => step(-1);
  more.onclick = () => step(1);
  const done = h('button', 'pc-btn', 'Done'), row = h('div', 'water-row');
  row.append(less, glass, more);
  card.append(h('h3', null, 'Water'), row, count, note, done);
  wrap.appendChild(card);
  const close = () => wrap.remove();
  wrap.onclick = (e) => { if (e.target === wrap) close(); };
  done.onclick = close;
  show();
  document.body.appendChild(wrap);
}
