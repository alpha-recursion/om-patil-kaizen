// Home (v8, the canvas's Home page): a picture header with today's count, the six habits as tiles,
// this week in three numbers, and the month's good days.

import { applyHomeArtwork } from './homeart.js';

const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};
const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
export const ICONS = {
  walk: 'M8 3.5a1.5 1.5 0 1 0 0 .01M7 8l-2 5 3 1 1 7M7 8l4 1 2 4M9 14l3 2 1 5',
  focus: 'M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9',
  water: 'M6 3h12l-1.5 17a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1zM7 9h10',
  sleep: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  heart: 'M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z',
  workout: 'M3 10v4M6 7v10M18 7v10M21 10v4M6 12h12',
  days: 'M4 5h16v15H4zM4 10h16M9 3v4M15 3v4',
  chevron: 'M9 5l7 7-7 7',
};

// A live session redraws the page every second. A finger that's down holds that off, or the tile
// it pressed would vanish and the tap with it.
let pressing = false;
for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, () => { pressing = false; });

// A small card that asks before something that can't be taken back from Home (starting a walk).
export function ask(title, text, okLabel, onOk) {
  const wrap = h('div', 'sleep-edit'), card = h('div', 'sleep-edit-card');
  const cancel = h('button', 'pc-btn', 'Cancel'), ok = h('button', 'pc-btn primary', okLabel), actions = h('div', 'pc-actions');
  actions.append(cancel, ok);
  card.append(h('h3', null, title), h('p', 'today-note', text), actions);
  wrap.appendChild(card);
  const close = () => wrap.remove();
  wrap.onclick = (e) => { if (e.target === wrap) close(); };
  cancel.onclick = close;
  ok.onclick = () => { close(); onOk(); };
  document.body.appendChild(wrap);
  ok.focus();
}

// A section title with an optional link on the right.
function head(title, link, onLink) {
  const el = h('div', 'hm-head');
  el.appendChild(h('h2', null, title));
  if (link) {
    const a = h('button', 'hm-more', link);
    a.insertAdjacentHTML('beforeend', svg(ICONS.chevron));
    a.onclick = onLink;
    el.appendChild(a);
  }
  return el;
}

// Read out when the count changes, and only then.
const said = h('p', 'sr-only');
said.setAttribute('aria-live', 'polite');

// o: { overline, count, of, tag ('Good day' | 'Excellent day' | null), line, week: [{ label, good, today }],
//      running: { title, onOpen } or null, trip: { title, text, keep, onKeep, onDrop } or null,
//      onWalk, onFocus, onCalendar, onMe,
//      habits: [{ key, name, value, done, onTap, onHold }],
//      strip: [[icon, value, label] × 3], month: { name, days: [null | 'good' | 'some' | 'today' | 'future'], big, small } }
export function renderHome(body, o) {
  if (pressing) return;
  body.onpointerdown = () => { pressing = true; };
  const headline = `${o.count} of ${o.of}${o.tag ? `, ${o.tag}` : ''}`;
  if (said.textContent !== headline) said.textContent = headline;

  const top = h('section', `hm-top${o.tag ? ' good' : ''}`);
  const pic = h('img');
  applyHomeArtwork(pic);
  pic.alt = '';
  const text = h('div', 'hm-text'), over = h('div', 'hm-over');
  over.appendChild(h('span', null, o.overline));
  if (o.tag) over.appendChild(h('span', 'hm-tag', o.tag));
  const big = h('button', 'hm-big', `${o.count} of ${o.of}`);
  big.setAttribute('aria-label', `${o.count} of ${o.of} habits. Opens the calendar`);
  big.onclick = o.onCalendar;
  const week = h('button', 'hm-week');
  week.setAttribute('aria-label', `Good days this week: ${o.week.filter((d) => d.good).length}. Opens the calendar`);
  week.onclick = o.onCalendar;
  for (const d of o.week) {
    const day = h('span', `${d.good ? 'good' : ''}${d.today ? ' today' : ''}`);
    day.append(h('i'), h('span', null, d.label));
    week.appendChild(day);
  }
  text.append(over, big, h('div', 'hm-line', o.line), week);
  const acts = h('div', 'hm-acts');
  const walk = h('button', 'hm-pill', 'Start a walk'), focus = h('button', 'hm-link', 'Start focus');
  walk.onclick = o.onWalk;
  focus.onclick = o.onFocus;
  acts.append(walk, focus);
  top.append(pic, text, acts);

  const parts = [h('h1', 'sr-only', 'Home'), said, top];

  if (o.running) {
    const live = h('button', 'hm-live', o.running.title);
    live.insertAdjacentHTML('afterbegin', '<i></i>');
    live.onclick = o.running.onOpen;
    parts.push(live);
  }
  if (o.trip) {
    const trip = h('section', 'hm-trip'), info = h('div');
    info.append(h('h2', null, o.trip.title), h('span', null, o.trip.text));
    const drop = h('button', 'pc-btn small', 'Delete'), keep = h('button', 'pc-btn small primary', o.trip.keep ?? 'Ride');
    drop.onclick = o.trip.onDrop;
    keep.onclick = o.trip.onKeep;
    trip.append(info, drop, keep);
    parts.push(trip);
  }

  // Each tile logs or starts its habit and Home stays. onHold (a long press) opens its editor.
  const today = h('section', 'hm-sec'), grid = h('div', 'hm-grid');
  for (const x of o.habits) {
    const tile = h('button', `hm-tile${x.done ? ' done' : ''}`);
    tile.innerHTML = svg(ICONS[x.key]);
    tile.append(h('span', 'name', x.name), h('span', 'value', x.value));
    tile.setAttribute('aria-label', `${x.name}: ${x.value}${x.done ? ', done' : ''}${x.onHold ? '. Hold to change' : ''}`);
    let held = false, timer = 0;
    if (x.onHold) {
      const stop = () => clearTimeout(timer);
      tile.onpointerdown = () => { held = false; timer = setTimeout(() => { held = true; x.onHold(); }, 500); };
      tile.onpointerup = tile.onpointercancel = tile.onpointerleave = stop;
      tile.oncontextmenu = (e) => e.preventDefault();
    }
    tile.onclick = () => { if (!held) x.onTap(); };
    grid.appendChild(tile);
  }
  today.append(head('Today', 'Habits', o.onCalendar), grid);

  const wk = h('section', 'hm-sec'), strip = h('button', 'hm-strip');
  strip.onclick = o.onCalendar;
  for (const [ic, value, label] of o.strip) {
    const cell = h('span');
    cell.innerHTML = svg(ICONS[ic]);
    cell.append(h('span', 'value', value), h('span', 'name', label));
    strip.appendChild(cell);
  }
  strip.setAttribute('aria-label', `This week: ${o.strip.map(([, v, l]) => `${v} ${l}`).join(', ')}. Opens the calendar`);
  wk.append(head('This week'), strip);

  const mo = h('section', 'hm-sec'), card = h('button', 'hm-month'), cal = h('span', 'hm-cal');
  cal.setAttribute('aria-hidden', 'true');
  for (const d of o.month.days) cal.appendChild(h('i', d ?? 'blank'));
  const words = h('span', 'hm-words');
  words.append(h('span', 'value', o.month.big), h('span', 'name', o.month.small));
  card.append(cal, words);
  card.setAttribute('aria-label', `${o.month.name}: ${o.month.big}, ${o.month.small}. Opens the calendar`);
  card.onclick = o.onCalendar;
  mo.append(head(o.month.name, 'Me', o.onMe), card);

  body.replaceChildren(...parts, today, wk, mo);
}
