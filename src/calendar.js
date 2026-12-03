// Home's good-day calendar. The date marks and staircase use the same daily records.
import { icon } from './icons.js';
import { dayKey } from './walkstreak.js';
import { GOOD_DAY, dayHabits, toggleWorkout } from './habits.js';
import { openWater } from './waterview.js';
import { editSleep } from './sleepview.js';
import { feel } from './native.js';

const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};

let open = null;

function growthChart(totals, monthName) {
  const total = totals.at(-1);
  const ceiling = Math.max(4, Math.ceil(total / 4) * 4);
  const x = day => 26 + 260 * day / totals.length;
  const y = count => 116 - 104 * count / ceiling;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 296 140');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Cumulative good days in ${monthName}: ${total} through day ${totals.length}.`);
  function add(tag, attrs, text) {
    const child = document.createElementNS(svg.namespaceURI, tag);
    for (const [key, value] of Object.entries(attrs)) child.setAttribute(key, value);
    if (text != null) child.textContent = text;
    svg.append(child);
  }
  for (const value of [0, ceiling / 2, ceiling]) {
    add('line', { x1: x(0), x2: 286, y1: y(value), y2: y(value), class: 'cal-rule' });
    add('text', { x: 17, y: y(value) + 4, 'text-anchor': 'end' }, value);
  }
  let path = `M ${x(0)} ${y(0)}`;
  totals.forEach((count, i) => { path += ` H ${x(i + 1)} V ${y(count)}`; });
  add('path', { d: path, class: 'cal-step' });
  add('circle', { cx: 286, cy: y(total), r: 3.5, class: 'cal-end' });
  if (totals.length > 1) add('text', { x: 26, y: 138 }, 'Day 1');
  add('text', { x: 286, y: 138, 'text-anchor': 'end' }, `Day ${totals.length}`);
  return svg;
}

export function openCalendar(load, onChange) {
  closeCalendar();
  const month = new Date();
  month.setDate(1);
  const root = h('div', 'cal-page');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Good days');
  const head = h('div', 'cal-head');
  const close = h('button', 'cal-nav cal-back');
  close.setAttribute('aria-label', 'Back to Home');
  close.innerHTML = icon('chevron');
  close.onclick = closeCalendar;
  const title = h('h2', 'cal-month');
  const prev = h('button', 'cal-nav cal-back'), next = h('button', 'cal-nav');
  prev.innerHTML = next.innerHTML = icon('chevron');
  prev.setAttribute('aria-label', 'Previous month');
  next.setAttribute('aria-label', 'Next month');
  head.append(close, title, prev, next);
  const heading = h('h3', 'cal-title');
  const names = h('div', 'cal-grid cal-names');
  for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']) names.appendChild(h('span', null, d));
  const grid = h('div', 'cal-grid');
  const growth = h('section', 'cal-growth');
  const count = h('strong', 'cal-count');
  const caption = h('span');
  const summary = h('div', 'cal-total');
  summary.append(count, caption);
  const chart = h('div', 'cal-chart');
  growth.append(summary, chart);

  const draw = () => {
    const { all } = load();
    const today = dayKey();
    const y = month.getFullYear(), m = month.getMonth();
    const monthName = month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
    title.textContent = monthName;
    const days = new Date(y, m + 1, 0).getDate(), lead = (month.getDay() + 6) % 7;
    grid.replaceChildren(...Array.from({ length: lead }, () => h('span')));
    const totals = [];
    let good = 0;
    for (let d = 1; d <= days; d++) {
      const date = new Date(y, m, d);
      const key = dayKey(date), future = key > today, isGood = !future && !!all[key]?.good;
      const cell = h(future ? 'span' : 'button', 'cal-day');
      cell.classList.toggle('good', isGood);
      cell.classList.toggle('today', key === today);
      cell.classList.toggle('future', future);
      cell.append(h('span', '', String(d)));
      if (key === today) cell.setAttribute('aria-current', 'date');
      cell.setAttribute('aria-label', date.toLocaleDateString('en-IN', { dateStyle: 'full' }) + (isGood ? ', good day' : ''));
      if (!future) {
        if (isGood) good++;
        totals.push(good);
        cell.onclick = () => openDay(key, load, () => { draw(); onChange?.(); });
      }
      grid.appendChild(cell);
    }
    next.disabled = today.slice(0, 7) <= dayKey(month).slice(0, 7);
    heading.textContent = next.disabled ? 'Good days so far' : 'Good days';
    count.textContent = String(good);
    caption.textContent = good === 1 ? 'good day' : 'good days';
    chart.replaceChildren(growthChart(totals, monthName));
  };
  prev.onclick = () => { month.setMonth(month.getMonth() - 1); draw(); };
  next.onclick = () => { month.setMonth(month.getMonth() + 1); draw(); };

  root.append(head, heading, names, grid, growth);
  document.body.appendChild(root);
  open = root;
  draw();
  close.focus();
}


// One day's six habits. Walk, Focus and Heart come from what was recorded; Water, Sleep and Workout
// can be filled in afterwards.
function openDay(key, load, changed) {
  const wrap = h('div', 'sleep-edit'), card = h('div', 'sleep-edit-card');
  const [y, m, d] = key.split('-').map(Number);
  const note = h('p', 'today-note'), group = h('div', 'group');
  const fill = () => {
    const day = load().all[key] ?? dayHabits({});
    note.textContent = day.good ? `Good day · ${day.count} of 6` : `${day.count} of ${GOOD_DAY} for a good day`;
    group.replaceChildren(...[
      ['Walk', 'walk'], ['Focus', 'focus'], ['Heart check', 'heart'],
      ['Water', 'water', () => openWater(key, edited)],
      ['Sleep on time', 'sleep', () => editSleep(key, edited)],
      ['Workout', 'workout', () => { toggleWorkout(key); feel('tick'); edited(); }],
    ].map(([name, k, edit]) => {
      const row = h(edit ? 'button' : 'div', 'row cal-habit');
      row.append(h('span', 'label', name), h('span', `cal-state${day[k] ? ' done' : ''}`, day[k] ? 'Done' : edit ? 'Add' : 'Not recorded'));
      if (edit) row.onclick = edit;
      return row;
    }));
  };
  const edited = () => { fill(); changed(); };
  const done = h('button', 'pc-btn', 'Done');
  card.append(h('h3', null, new Date(y, m - 1, d).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' })), note, group, done);
  wrap.appendChild(card);
  const close = () => wrap.remove();
  wrap.onclick = (e) => { if (e.target === wrap) close(); };
  done.onclick = close;
  fill();
  document.body.appendChild(wrap);
}

// Back on the phone closes this first. True if it was open.
export function closeCalendar() {
  if (!open) return false;
  open.remove();
  open = null;
  return true;
}
