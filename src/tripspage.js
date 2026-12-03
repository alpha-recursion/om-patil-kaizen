// The Trips page: rides and walks by week, month or year (a big km number, three facts, a bar
// chart), then every trip grouped by month. Plain DOM; all text goes in as text. The chart
// (tripschart.js, ECharts) loads the first time the page opens.
import { rideName, rideSecs } from './trips.js';
import { icon } from './icons.js';
import { dateAt } from './clock.js';

const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};
const DAY = 864e5;
const KINDS = [['all', 'All'], ['ride', 'Rides'], ['walk', 'Walks']];
const PERIODS = [['week', 'Week'], ['month', 'Month'], ['year', 'Year']];
const MONTHS = 'JFMAMJJASOND';
// Kept while the app runs, so coming back from a trip shows the same view.
const view = { kind: 'all', period: 'week', back: 0 };

const isKind = (r, kind) => kind === 'all' || (r.kind === 'walk') === (kind === 'walk');
const moving = (r) => r.summary?.riding ?? rideSecs(r);
const kmNum = (m) => (m / 1000).toFixed(m < 1e6 ? 1 : 0);
// Time as "6 h 40 m" or "52 min", short enough for a third of the strip.
const hm = (s) => (s < 3600 ? `${Math.max(1, Math.round(s / 60))} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} m`);

// The span `back` periods ago: { from, to, bars: [{ from, to, label, tip }] }.
function span(period, back, now = new Date()) {
  const today = new Date(now).setHours(0, 0, 0, 0);
  if (period === 'week') {
    const from = today - ((now.getDay() + 6) % 7) * DAY - back * 7 * DAY;
    const bars = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(from + i * DAY + DAY / 2).setHours(0, 0, 0, 0);
      return { from: d, to: d + DAY, label: 'MTWTFSS'[i], tip: dateAt(d, { weekday: 'short', day: 'numeric', month: 'short' }) };
    });
    return { from: bars[0].from, to: bars[6].to, bars };
  }
  if (period === 'month') {
    const first = new Date(now.getFullYear(), now.getMonth() - back, 1);
    const n = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    const bars = Array.from({ length: n }, (_, i) => {
      const d = new Date(first.getFullYear(), first.getMonth(), i + 1).getTime();
      return { from: d, to: new Date(first.getFullYear(), first.getMonth(), i + 2).getTime(), label: String(i + 1), tip: dateAt(d, { weekday: 'short', day: 'numeric', month: 'short' }) };
    });
    return { from: bars[0].from, to: bars[n - 1].to, bars };
  }
  const y = now.getFullYear() - back;
  const bars = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(y, i, 1).getTime();
    return { from: d, to: new Date(y, i + 1, 1).getTime(), label: MONTHS[i], tip: dateAt(d, { month: 'long' }) };
  });
  return { from: bars[0].from, to: bars[11].to, bars };
}

// What the span is called: "this week", "last week", "16 – 22 Nov"; the same for months and years.
function spanName(period, back, s) {
  const near = ['this', 'last'][back];
  if (near) return `${near} ${period}`;
  if (period === 'week') return `${dateAt(s.from, { day: 'numeric', month: 'short' })} – ${dateAt(s.to - DAY, { day: 'numeric', month: 'short' })}`;
  if (period === 'month') return dateAt(s.from, { month: 'long', year: 'numeric' });
  return String(new Date(s.from).getFullYear());
}

// Fill `body`. o: { km(m), minutes(s), onOpen(ride) }.
export function renderTrips(body, list, o) {
  body.innerHTML = '';
  body.classList.add('tp');
  if (!list.length) {
    body.appendChild(h('p', 'tp-empty', 'No trips yet. Record a ride or a walk from the map, and it shows here.'));
    return;
  }

  const kinds = h('div', 'tp-kinds');
  kinds.setAttribute('role', 'group');
  kinds.setAttribute('aria-label', 'Show');
  const periods = h('div', 'tp-periods');
  const tabs = h('div', 'tp-tabs');
  const prev = h('button', 'tp-step'), next = h('button', 'tp-step');
  prev.innerHTML = icon('chevron');
  next.innerHTML = icon('chevron');
  prev.setAttribute('aria-label', 'Earlier');
  next.setAttribute('aria-label', 'Later');
  periods.append(tabs, prev, next);
  const big = h('div', 'tp-big'), sub = h('div', 'tp-sub');
  const strip = h('div', 'tp-strip');
  const chartBox = h('div', 'tp-chart');
  chartBox.setAttribute('role', 'img');
  const listBox = h('div', 'tp-list');
  body.append(kinds, periods, big, sub, strip, chartBox, listBox);

  const button = (box, cls, [id, label], key) => {
    const b = h('button', cls, label);
    b.onclick = () => {
      view[key] = id;
      if (key === 'period') view.back = 0;
      update();
    };
    b.dataset.id = id;
    box.appendChild(b);
  };
  for (const k of KINDS) button(kinds, 'tp-kind', k, 'kind');
  for (const p of PERIODS) button(tabs, 'tp-tab', p, 'period');
  const oldest = Math.min(...list.map((r) => r.start));
  prev.onclick = () => { view.back++; update(); };
  next.onclick = () => { view.back = Math.max(0, view.back - 1); update(); };

  function update() {
    for (const b of kinds.children) b.setAttribute('aria-pressed', String(b.dataset.id === view.kind));
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.id === view.period));
    const mine = list.filter((r) => isKind(r, view.kind));
    const s = span(view.period, view.back), before = span(view.period, view.back + 1);
    const inside = (r, sp) => r.start >= sp.from && r.start < sp.to;
    const here = mine.filter((r) => inside(r, s));
    const dist = here.reduce((t, r) => t + r.dist, 0);
    const was = mine.filter((r) => inside(r, before)).reduce((t, r) => t + r.dist, 0);
    prev.disabled = s.from <= oldest;
    next.disabled = view.back === 0;

    // The big number and how it compares with the span before.
    big.textContent = `${kmNum(dist)} km`;
    const name = spanName(view.period, view.back, s);
    const diff = dist - was, then = view.back === 0 ? `last ${view.period}` : `the ${view.period} before`;
    // No comparing with a span from before the first trip.
    sub.textContent = !here.length
      ? `${name} · no ${view.kind === 'walk' ? 'walks' : view.kind === 'ride' ? 'rides' : 'trips'}`
      : before.to <= oldest ? name : `${name} · ${Math.abs(diff) < 50 ? `the same as ${then}` : `${o.km(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than ${then}`}`;

    // Three facts: how many, time moving, and one that suits the kind.
    const secs = here.reduce((t, r) => t + moving(r), 0);
    const noun = { all: ['trip', 'trips'], ride: ['ride', 'rides'], walk: ['walk', 'walks'] }[view.kind];
    const third = view.kind === 'ride'
      ? [secs ? `${Math.round((dist / secs) * 3.6)} km/h` : '–', 'average']
      : view.kind === 'walk'
        ? [here.reduce((t, r) => t + (r.steps || Math.round(r.dist / 0.65)), 0).toLocaleString('en-IN'), 'steps']
        : [here.length ? o.km(Math.max(...here.map((r) => r.dist))) : '–', 'longest'];
    strip.innerHTML = '';
    for (const [v, l] of [[String(here.length), noun[here.length === 1 ? 0 : 1]], [secs ? hm(secs) : '–', 'moving'], third]) {
      const cell = h('div');
      cell.append(h('div', 'v', v), h('div', 'l', l));
      strip.appendChild(cell);
    }

    // The chart: km in each day (week, month) or month (year); today or this month in red.
    const now = Date.now();
    const bars = s.bars.map((b) => {
      const rs = here.filter((r) => r.start >= b.from && r.start < b.to);
      const m = rs.reduce((t, r) => t + r.dist, 0);
      return { ...b, km: Math.round(m / 100) / 10, tip: `${b.tip} · ${rs.length ? `${o.km(m)} · ${rs.length} ${noun[rs.length === 1 ? 0 : 1]}` : `no ${noun[1]}`}` };
    });
    const top = bars.reduce((a, b) => (b.km > a.km ? b : a), bars[0]);
    chartBox.setAttribute('aria-label', `Kilometres each ${view.period === 'year' ? 'month' : 'day'}, ${name}${top.km ? `. Most: ${top.tip}` : ''}`);
    const chart = {
      labels: bars.map((b) => b.label),
      values: bars.map((b) => b.km),
      tips: bars.map((b) => b.tip),
      now: bars.findIndex((b) => now >= b.from && now < b.to),
      ticks: view.period === 'month' ? [0, 7, 14, 21, 28] : null,
    };
    // Nothing in the span: no empty axes, the line above already says so.
    chartBox.hidden = !here.length;
    if (here.length) import('./tripschart.js').then(({ drawChart }) => { if (chartBox.isConnected) drawChart(chartBox, chart); });

    // Every trip of the kind, newest first, under its month.
    listBox.innerHTML = '';
    if (!mine.length) listBox.appendChild(h('p', 'tp-empty', `No ${noun[1]} yet.`));
    const thisYear = new Date().getFullYear();
    let month = null, group = null;
    for (const r of mine) {
      const d = new Date(r.start), key = `${d.getFullYear()}-${d.getMonth()}`;
      if (key !== month) {
        month = key;
        const inMonth = mine.filter((q) => { const e = new Date(q.start); return e.getFullYear() === d.getFullYear() && e.getMonth() === d.getMonth(); });
        const head = h('div', 'tp-head');
        head.append(
          h('h3', null, dateAt(r.start, d.getFullYear() === thisYear ? { month: 'long' } : { month: 'long', year: 'numeric' })),
          h('span', null, `${inMonth.length} ${noun[inMonth.length === 1 ? 0 : 1]} · ${o.km(inMonth.reduce((t, q) => t + q.dist, 0))}`),
        );
        group = h('div', 'tp-group');
        listBox.append(head, group);
      }
      const row = h('button', 'tp-row');
      const ico = h('span', 'tp-ico');
      ico.innerHTML = icon(r.kind === 'walk' ? 'walk' : 'bike');
      const text = h('span', 'tp-text');
      text.append(h('span', 't', rideName(r)), h('span', 'k', `${dateAt(r.start, { weekday: 'short', day: 'numeric', month: 'short' })} · ${o.km(r.dist)} · ${o.minutes(rideSecs(r))}`));
      const chev = h('span', 'tp-chev');
      chev.innerHTML = icon('chevron');
      row.append(ico, text, chev);
      row.onclick = () => o.onOpen(r);
      group.appendChild(row);
    }
  }
  update();
}
