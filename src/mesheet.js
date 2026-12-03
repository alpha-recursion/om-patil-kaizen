// The Me page (v8, the canvas's combined Me): the long view. Your picture and streak, the year's
// good days or focus hours adding up month by month, how often each habit happened over 12 weeks,
// records, then rows to this week's review, badges, the walk to Mumbai and Settings. What Home,
// Health and Trips already show (this week, the month, km, sleep) is left to them.
// Plain DOM; data text goes in as text.
import { kmText } from './fitness.js';
import { h, roll } from './healthview.js';
import { BADGES, JOURNEY, dayKey } from './walkstreak.js';
import { focusByDay, goodStreak, weekKeys } from './habits.js';
import { reviewOf, pastReviews, saveReview } from './reviews.js';
import { icon } from './icons.js';
import { feel } from './native.js';
import { slideIn } from './pagemotion.js';

const DAY = 864e5, SPAN = 84; // the habit rows look back 12 weeks
const HABITS = [['walk', 'Walk'], ['focus', 'Focus'], ['water', 'Water'], ['sleep', 'Sleep on time'], ['heart', 'Heart check'], ['workout', 'Workout']];
const TITLES = { review: "This week's review", badges: 'Badges', journey: 'Pune to Mumbai on foot' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

let view = 'home', metric = 'good', picked = null, last = null, slide = 0;

const dateOf = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
const fmt = (d, o = { day: 'numeric', month: 'short' }) => d.toLocaleDateString('en-IN', o);
const many = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const hoursText = (min) => (min >= 60 ? `${Math.floor(min / 60)} h${Math.round(min % 60) ? ` ${Math.round(min % 60)} min` : ""}` : `${Math.round(min)} min`);
const btn = (cls, text, onClick) => {
  const b = h('button', cls, text);
  b.onclick = onClick;
  return b;
};
// A section title with a hairline under it, and an optional note on the right.
function head(title, note) {
  const el = h('div', 'me-head');
  el.appendChild(h('h2', null, title));
  if (note) el.appendChild(h('span', null, note));
  return el;
}
function row(title, sub, onClick) {
  const b = h('button', 'me-row'), words = h('span');
  words.append(h('span', 'name', title), h('span', 'sub', sub));
  b.append(words);
  b.insertAdjacentHTML('beforeend', icon('chevron'));
  b.onclick = () => { feel('tick'); onClick(); };
  return b;
}

export const showMe = (v) => { view = v; };
// The phone's Back on a Me page: back to Me. False on Me itself.
export function meBack() {
  if (view === 'home' || !last) return false;
  go('home');
  return true;
}
function go(v) {
  feel('tick');
  slide = v === 'home' ? -1 : 1;
  view = v;
  renderMe(last.body, last.o);
  (last.body.querySelector('h1') ?? last.body).focus({ preventScroll: true });
}

// o: { name, all (habits.js habitDays), focus (focus log), fitness, picture (a button), onSettings }
export function renderMe(body, o) {
  last = { body, o };
  const sheet = body.closest('.sheet'), summary = view === 'home';
  sheet.querySelector('.sheet-head').hidden = summary;
  sheet.classList.toggle('me-summary-page', summary);
  sheet.querySelector('#meTitle').textContent = TITLES[view] ?? 'Me';
  sheet.querySelector('#meBack').onclick = () => go('home');
  body.classList.add('me');
  body.replaceChildren();
  body.scrollTop = 0;
  if (slide) slideIn(body, slide);
  slide = 0;
  if (!summary) {
    const t = h('h1', 'me-title', TITLES[view]);
    t.tabIndex = -1;
    body.appendChild(t);
  }
  ({ home, review, badges, journey })[view](body, o);
}

// ---------- Me ----------
function home(body, o) {
  const now = new Date(), today = dayKey(now), year = now.getFullYear();
  const keys = Object.keys(o.all).filter((k) => o.all[k].count > 0).sort();
  const first = keys[0], streak = goodStreak(o.all);
  const focusDays = focusByDay(o.focus);

  // The header: you, your streak, and the year in one sentence.
  const top = h('section', 'me-top'), who = h('div', 'me-who'), words = h('div', 'me-words');
  const title = h('h1', null, o.name ? `Hi, ${o.name}` : 'Hi');
  title.tabIndex = -1;
  words.append(title, h('span', 'me-since', first ? `Showing up since ${fmt(dateOf(first), { day: 'numeric', month: 'long' })}` : 'Starting today'));
  if (streak.now || streak.best) {
    const s = h('span', 'me-streak');
    s.append(h('span', 'now', `${streak.now}-day streak`), h('span', null, ` · best ${streak.best}`));
    words.appendChild(s);
  }
  const gear = btn('me-gear', '', o.onSettings);
  gear.innerHTML = icon('settings');
  gear.setAttribute('aria-label', 'Settings');
  who.append(o.picture, words, gear);

  const inYear = keys.filter((k) => k.startsWith(`${year}-`));
  const good = inYear.filter((k) => o.all[k].good).length;
  const yearStart = Math.max(dateOf(inYear[0] ?? today).getTime(), new Date(year, 0, 1).getTime());
  const daysIn = Math.round((dateOf(today) - yearStart) / DAY) + 1, left = Math.round((new Date(year, 11, 31) - dateOf(today)) / DAY);
  const pace = daysIn >= 14 && left > 0 ? Math.round(good + (good / daysIn) * left) : 0;
  const line = !first ? 'Your first good day is three habits away.'
    : `${many(good, 'good day')} so far.${pace > good ? ` On course for ${pace}.` : ''}`;
  top.append(who, h('p', 'me-line', line));
  body.appendChild(top);

  if (!first) {
    const sec = h('section', 'me-sec');
    sec.append(head('How this page works'), h('p', 'me-note', 'Do three of your six habits in a day and it counts as a good day. Your year, your habits and your records fill in here as you go. A missed day never takes anything away.'));
    body.appendChild(sec);
  } else {
    body.appendChild(yearLine(o, inYear, focusDays, now));
    body.appendChild(habitRows(o, first, today));
    const rec = records(o, keys, focusDays, streak);
    if (rec) body.appendChild(rec);
  }

  // Rows to the rest.
  const monday = weekKeys(now)[0], saved = reviewOf(monday);
  const s = o.fitness.log?.stats, earned = o.fitness.log?.earned ?? {};
  const got = BADGES.filter((b) => earned[b.id]).length, next = BADGES.find((b) => !earned[b.id]);
  const walked = s?.total ?? 0, end = JOURNEY.at(-1)[1], stop = JOURNEY.find(([, km]) => km > walked);
  const rows = h('section', 'me-rows');
  rows.append(
    row("This week's review", saved ? `Saved: ${saved.change}` : 'Went well, slipped, one thing to change', () => go('review')),
    row('Badges', `${got} of ${BADGES.length}${next ? ` · next: ${next.name}` : ''}`, () => go('badges')),
    row('Pune to Mumbai on foot', `${walked ? kmText(walked) : 0} of ${end} km${stop ? ` · ${stop[0]} next` : ' · you made it'}`, () => go('journey')),
    row('Settings', 'Theme, habits and goals, backup, map', o.onSettings),
  );
  body.appendChild(rows);
}

// The year adding up: good days or focus hours by the end of each month, and a dashed guess to
// 31 Dec. With under three months to show, a point a week instead (and no guess yet).
function yearLine(o, inYear, focusDays, now) {
  const year = now.getFullYear(), today = dayKey(now);
  const per = metric === 'good'
    ? (k) => (o.all[k]?.good ? 1 : 0)
    : (k) => (focusDays[k] ?? 0) / 60;
  const keys = metric === 'good' ? inYear : Object.keys(focusDays).filter((k) => k.startsWith(`${year}-`));
  const start = dateOf(inYear[0] ?? today);
  const byWeek = now.getMonth() - start.getMonth() < 2;
  const buckets = [];
  if (byWeek) {
    for (let m = dateOf(weekKeys(start)[0]); m <= now; m = new Date(m.getFullYear(), m.getMonth(), m.getDate() + 7)) {
      buckets.push({ label: fmt(m), name: `Week of ${fmt(m)}`, last: dayKey(new Date(m.getFullYear(), m.getMonth(), m.getDate() + 6)) });
    }
  } else {
    for (let mo = start.getMonth(); mo <= now.getMonth(); mo++) buckets.push({ label: MONTHS[mo], name: MONTHS[mo], last: dayKey(new Date(year, mo + 1, 0)) });
  }
  const ends = buckets.map((b) => keys.filter((k) => k <= b.last).reduce((sum, k) => sum + per(k), 0));
  const total = ends.at(-1);
  const daysSoFar = Math.round((dateOf(today) - start) / DAY) + 1;
  const guess = !byWeek && now.getMonth() < 11 ? total + (total / daysSoFar) * Math.round((new Date(year, 11, 31) - dateOf(today)) / DAY) : null;
  const vals = guess == null ? ends : [...ends, guess];
  const labels = [...buckets.map((b) => b.label), ...(guess == null ? [] : ['Dec'])];
  const nowAt = ends.length - 1;
  if (picked == null || picked >= vals.length) picked = nowAt;
  const num = (v) => (metric === 'good' ? String(Math.round(v)) : `${Math.round(v)} h`);
  const unit = metric === 'good' ? 'good days' : 'focused';

  const sec = h('section', 'me-sec'), tabs = h('div', 'me-tabs');
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Show');
  for (const [k, name] of [['good', 'Good days'], ['focus', 'Focus']]) {
    const t = btn(k === metric ? 'on' : '', name, () => { metric = k; picked = null; feel('tick'); renderMe(last.body, last.o); });
    t.setAttribute('aria-pressed', String(k === metric));
    tabs.appendChild(t);
  }
  const big = h('div', 'me-big');
  const sub = picked === vals.length - 1 && guess != null ? `${unit} by 31 Dec, at this pace`
    : picked === nowAt ? `${unit} so far` : `${unit} by the end of ${byWeek ? `the week of ${buckets[picked].label}` : buckets[picked].name}`;
  big.append(h('span', 'value', num(vals[picked])), h('span', 'sub', sub));

  // The chart: grid, axis, straight lines, hollow dots; the picked month in red.
  const W = Math.min(608, innerWidth) - 32, H = 220, L = 36, R = 8, T = 8, B = 24, n = vals.length;
  const cw = W - L - R, ch = H - T - B, r1 = (v) => Math.round(v * 10) / 10;
  const nice = (x) => { const p = 10 ** Math.floor(Math.log10(x)); for (const s of [1, 2, 2.5, 5, 10]) if (s * p >= x) return s * p; return 10 * p; };
  const hi = 4 * nice((Math.max(4, ...vals) * 1.05) / 4); // four round steps up the side
  const X = (i) => L + (n > 1 ? (i * cw) / (n - 1) : cw / 2), Y = (v) => T + ch - (v / hi) * ch;
  const pts = vals.map((v, i) => [r1(X(i)), r1(Y(v))]);
  const ticks = [0, 1, 2, 3, 4].map((k) => (hi * k) / 4);
  const dot = ([x, y]) => `M${x - 3.5} ${y}a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0`;
  const solid = pts.slice(0, nowAt + 1), line = solid.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
  const [sx, sy] = pts[picked];
  const box = h('div', 'me-chart');
  box.style.width = `${W}px`;
  box.style.height = `${H}px`;
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true">
    <path class="area" d="${line}L${solid.at(-1)[0]} ${T + ch}L${solid[0][0]} ${T + ch}Z"/>
    <path class="grid" d="${ticks.slice(1).map((t) => `M${L} ${r1(Y(t))}H${W - R}`).join('')}${pts.map(([x]) => `M${x} ${T}V${T + ch}`).join('')}"/>
    <path class="axis" d="M${L} ${T + ch}H${W - R}"/>
    <path class="cursor" d="M${sx} ${T}V${T + ch}"/>
    ${guess != null ? `<path class="guess" d="M${pts[nowAt][0]} ${pts[nowAt][1]}L${pts[n - 1][0]} ${pts[n - 1][1]}"/><path class="gdot" d="${dot(pts[n - 1])}"/>` : ''}
    <path class="line" d="${line}"/>
    <path class="dots" d="${solid.map(dot).join('')}"/>
    <circle class="pick" cx="${sx}" cy="${sy}" r="5"/></svg>`;
  for (const t of ticks) {
    const l = box.appendChild(h('span', 'y', String(Math.round(t))));
    l.style.top = `${r1(Y(t) - 8)}px`;
  }
  vals.forEach((v, i) => {
    const l = box.appendChild(h('span', 'x', n > 6 && (n - 1 - i) % 2 ? '' : labels[i])); // every other one when crowded
    l.style.left = `${r1(X(i) - 22)}px`;
    const hit = btn('hit', '', () => { picked = i; feel('tick'); renderMe(last.body, last.o); });
    const w = n > 1 ? cw / (n - 1) : cw;
    const from = Math.max(0, X(i) - w / 2), to = Math.min(W, X(i) + w / 2); // never wider than the page
    hit.style.left = `${r1(from)}px`;
    hit.style.width = `${r1(to - from)}px`;
    hit.setAttribute('aria-label', `${labels[i]}: ${num(v)}${i === n - 1 && guess != null ? ', at this pace' : ''}`);
    box.appendChild(hit);
  });
  const key = h('div', 'me-key');
  key.append(h('span', 'solid', 'so far'));
  if (guess != null) key.append(h('span', 'dash', 'at this pace'));

  const inMonth = picked <= nowAt ? vals[picked] - (picked ? vals[picked - 1] : 0) : 0;
  const card = h('div', 'me-card');
  card.append(
    h('div', 'name', picked > nowAt ? 'December, if you keep going' : `${buckets[picked].name}: ${num(inMonth)} ${unit}${picked === nowAt ? ' so far' : ''}`),
    h('div', 'sub', `About ${num((total / daysSoFar) * 7)} a week since ${fmt(start)}. A missed day never takes anything away.`),
  );
  sec.append(head(`${year} so far`, 'adds up, never goes down'), tabs, big, box, key, card);
  return sec;
}

// Each habit: share of days done over the last 12 weeks (or since you started), against the 12 before.
function habitRows(o, first, today) {
  const start = Math.max(dateOf(first).getTime(), dateOf(today).getTime() - (SPAN - 1) * DAY);
  const span = Math.round((dateOf(today) - start) / DAY) + 1;
  const count = (from, n, k) => {
    let c = 0;
    for (let i = 0; i < n; i++) if (o.all[dayKey(new Date(from + i * DAY))]?.[k]) c++;
    return c;
  };
  const before = dateOf(first).getTime() <= start - SPAN * DAY;
  const list = HABITS.map(([k, name]) => {
    const n = count(start, span, k), pct = Math.round((n / span) * 100);
    const was = before ? Math.round((count(start - SPAN * DAY, SPAN, k) / SPAN) * 100) : null;
    return { name, pct, note: `${n} of ${many(span, 'day')}${was != null ? ` · was ${was}%` : ''}` };
  }).sort((a, b) => b.pct - a.pct);

  const sec = h('section', 'me-sec');
  sec.appendChild(head('Your habits', span < SPAN ? `days done, since ${fmt(dateOf(first))}` : 'days done, last 12 weeks'));
  for (const x of list) {
    const r = h('div', 'me-habit'), words = h('span');
    r.setAttribute('role', 'img');
    r.setAttribute('aria-label', `${x.name}: ${x.pct}% of days. ${x.note}`);
    words.append(h('span', 'name', x.name), h('span', 'sub', x.note));
    const bar = h('i');
    bar.style.setProperty('--w', `${x.pct}%`);
    r.append(words, h('span', 'value', `${x.pct}%`), bar);
    sec.appendChild(r);
  }
  return sec;
}

function records(o, keys, focusDays, streak) {
  const walk = Object.entries(o.fitness.log?.days ?? {}).sort((a, b) => b[1].longest - a[1].longest)[0];
  const best = Object.entries(focusDays).sort((a, b) => b[1] - a[1])[0];
  const months = {};
  for (const k of keys) if (o.all[k].good) months[k.slice(0, 7)] = (months[k.slice(0, 7)] ?? 0) + 1;
  const bm = Object.entries(months).sort((a, b) => b[1] - a[1])[0];
  const list = [
    walk?.[1].longest && ['Longest walk', `${kmText(walk[1].longest)} km`, fmt(dateOf(walk[0]), { day: 'numeric', month: 'short', year: 'numeric' })],
    best && ['Most focus in a day', hoursText(best[1]), fmt(dateOf(best[0]), { day: 'numeric', month: 'short', year: 'numeric' })],
    streak.best && ['Longest streak', many(streak.best, 'day'), 'good days in a row'],
    bm && ['Best month', many(bm[1], 'good day'), fmt(dateOf(`${bm[0]}-01`), { month: 'long', year: 'numeric' })],
  ].filter(Boolean);
  if (!list.length) return null;
  const sec = h('section', 'me-sec');
  sec.appendChild(head('Records'));
  for (const [name, value, when] of list) {
    const r = h('div', 'me-rec'), right = h('span');
    right.append(h('span', 'value', value), h('span', 'sub', when));
    r.append(h('span', 'name', name), right);
    sec.appendChild(r);
  }
  return sec;
}

// ---------- This week's review ----------
// Went well: habits done on most days so far. Slipped: the ones done least.
function weekNotes(all, now = new Date()) {
  const keys = weekKeys(now).filter((k) => k <= dayKey(now)), n = keys.length;
  const counts = HABITS.map(([k, name]) => [name, keys.filter((d) => all[d]?.[k]).length]).sort((a, b) => b[1] - a[1]);
  const say = (list) => list.map(([name, c]) => (c === n ? `${name} every day` : c ? `${name} on ${c} of ${n} days` : `No ${name.toLowerCase()} yet`)).join('. ') + '.';
  const well = counts.filter(([, c]) => c && c >= n / 2).slice(0, 3), slipped = counts.filter(([, c]) => c < n / 2).slice(-2).reverse();
  return {
    well: well.length ? say(well) : 'Nothing on most days yet. There is still time this week.',
    slipped: slipped.length ? say(slipped) : 'Nothing slipped. Every habit happened on most days.',
  };
}

function review(body, o) {
  const monday = weekKeys()[0], saved = reviewOf(monday), notes = weekNotes(o.all);
  const from = dateOf(monday), to = new Date(from.getTime() + 6 * DAY);
  body.appendChild(h('p', 'me-note', `${fmt(from, { day: 'numeric' })}–${fmt(to)} · written from your habits so far`));
  const cards = h('div', 'me-cards');
  for (const [name, text] of [['Went well', notes.well], ['Slipped', notes.slipped]]) {
    const c = h('div', 'me-card');
    c.append(h('div', 'sub', name), h('div', 'name', text));
    cards.appendChild(c);
  }
  const field = h('label', 'me-card me-field'), area = h('textarea');
  area.rows = 2;
  area.placeholder = 'Phone on the charger by 11 pm';
  area.value = saved?.change ?? '';
  field.append(h('span', 'sub', 'One thing to change next week'), area);
  cards.appendChild(field);
  const acts = h('div', 'me-acts'), save = btn('me-pill', saved ? 'Save changes' : 'Save review', () => {
    const change = area.value.trim();
    if (!change) { area.focus(); return; }
    saveReview(monday, { change, ...notes });
    feel('done');
    renderMe(body, o);
  });
  acts.appendChild(save);
  body.append(cards, acts);

  const past = pastReviews().filter(([k]) => k !== monday);
  const sec = h('section', 'me-sec');
  sec.appendChild(head('Past reviews', past.length ? many(past.length, 'week') : null));
  if (!past.length) sec.appendChild(h('p', 'me-note', 'Each review you save is kept here, newest first.'));
  for (const [k, r] of past) {
    const item = h('div', 'me-past');
    item.append(h('span', 'sub', `Week of ${fmt(dateOf(k), { day: 'numeric', month: 'short', year: 'numeric' })}`), h('span', 'name', r.change));
    if (r.well) item.append(h('span', 'sub', `Went well: ${r.well}`));
    if (r.slipped) item.append(h('span', 'sub', `Slipped: ${r.slipped}`));
    sec.appendChild(item);
  }
  body.appendChild(sec);
}

// ---------- Badges ----------
function badges(body, o) {
  const earned = o.fitness.log?.earned ?? {};
  const got = BADGES.filter((b) => earned[b.id]), rest = BADGES.filter((b) => !earned[b.id]);
  body.appendChild(h('p', 'me-note', `${got.length} of ${BADGES.length} · from your recorded walks and your streak`));
  for (const [title, list, cls] of [['Earned', got, 'got'], ['Still to earn', rest, 'next']]) {
    if (!list.length) continue;
    const sec = h('section', 'me-sec'), chips = h('div', 'me-chips');
    for (const b of list) {
      const c = chips.appendChild(h('span', cls, b.name));
      if (earned[b.id]) c.title = `Earned ${fmt(new Date(earned[b.id]))}`;
    }
    sec.append(head(title), chips);
    body.appendChild(sec);
  }
}

// ---------- Pune to Mumbai ----------
function journey(body, o) {
  const walked = o.fitness.log?.stats?.total ?? 0, end = JOURNEY.at(-1)[1], next = JOURNEY.find(([, km]) => km > walked);
  const big = h('div', 'me-big');
  big.append(h('span', 'value', `${walked ? kmText(walked) : 0} km`), h('span', 'sub', `of ${end} · ${next ? `${next[0]} next, ${kmText(next[1] - walked)} km to go` : 'you reached Mumbai'}`));
  const track = h('div', 'me-track');
  track.style.setProperty('--w', `${Math.min(100, (walked / end) * 100)}%`);
  for (const [name, km] of [['Pune', 0], ...JOURNEY]) {
    const s = track.appendChild(h('i', km <= walked ? 'on' : ''));
    s.style.left = `${(km / end) * 100}%`;
    s.title = name;
  }
  const sec = h('section', 'me-sec');
  sec.appendChild(head('Stops'));
  for (const [name, km] of JOURNEY) {
    const r = h('div', 'me-rec'), right = h('span');
    right.append(h('span', 'value', `${km} km`), h('span', 'sub', km <= walked ? 'reached' : `${kmText(km - walked)} km to go`));
    r.append(h('span', 'name', name), right);
    sec.appendChild(r);
  }
  body.append(h('p', 'me-note', 'Every recorded walk moves you along the old road to Mumbai.'), big, track, sec);
  roll(big.querySelector('.value'));
}
