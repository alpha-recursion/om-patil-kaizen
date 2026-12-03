// Sleep on screen: the small card that fixes a night's times (from the Health tab or the Home habit
// row). The nights themselves: sleep.js.
import { night, fixSleep } from './sleep.js';
import { dayKey } from './walkstreak.js';
import { feel } from './native.js';

const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};
const clock = (t) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const hhmm = (t) => new Date(t).toTimeString().slice(0, 5);
// The Home row's value, short enough beside "Sleep on time": when you fell asleep, or null with no night found.
export const sleepText = (n) => n && clock(n.start);

// The card to set the night that ended on the morning of `key`. onDone(): saved.
export function editSleep(key, onDone) {
  const n = night(key);
  const wrap = h('div', 'sleep-edit');
  const card = h('div', 'sleep-edit-card');
  const bed = h('input'), wake = h('input');
  bed.type = wake.type = 'time';
  bed.value = n ? hhmm(n.start) : ''; // no guess: a default before midnight would tick the habit unasked
  wake.value = n ? hhmm(n.end) : '07:00';
  const row = (label, input) => {
    const r = h('label', 'row');
    r.append(h('span', 'label', label), input);
    return r;
  };
  const note = h('p', 'today-note', key === dayKey() ? 'Last night' : new Date(key).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' }));
  const cancel = h('button', 'pc-btn', 'Cancel'), save = h('button', 'pc-btn primary', 'Save');
  const actions = h('div', 'pc-actions');
  actions.append(cancel, save);
  const group = h('div', 'group');
  group.append(row('Fell asleep', bed), row('Woke up', wake));
  card.append(h('h3', null, 'Your sleep'), note, group, actions);
  wrap.appendChild(card);
  const close = () => wrap.remove();
  wrap.onclick = (e) => { if (e.target === wrap) close(); };
  cancel.onclick = close;
  save.onclick = () => {
    if (!bed.value) { note.textContent = 'Add when you fell asleep'; feel('no'); return; }
    if (!fixSleep(key, bed.value, wake.value)) { note.textContent = 'Waking must come after falling asleep'; feel('no'); return; }
    feel('done');
    close();
    onDone?.();
  };
  document.body.appendChild(wrap);
}
