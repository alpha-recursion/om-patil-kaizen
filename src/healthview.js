// The Health tab: how the last 7 days went (walk, sleep, heart checks: how many are on track), the
// next thing to do, and a row each that opens its own page with a chart you can drag across. The
// walking settings sit behind the gear. Plain DOM; data text goes in as text.
import { rideName, rideSecs } from './trips.js';
import { computeInsights } from './analysis.js';
import { readings, renderResult, saveReadings } from './fitness/heart.js';
import { normal } from './fitness/insight.js';
import { night, sleptHours } from './sleep.js';
import { editSleep } from './sleepview.js';
import { openUsageAccess, kmText } from './fitness.js';
import { dayKey } from './walkstreak.js';
import { feel } from './native.js';
import { withIcon } from './icons.js';
import { slideIn } from './pagemotion.js';

const TITLES = { home: 'Health', walk: 'Walking', sleep: 'Sleep', heart: 'Heart', settings: 'Walking settings' };
// On track over 7 days: the walk goal met on WALK_DAYS, SLEEP_HOURS a night on average, HEART_WEEK checks.
const WALK_DAYS = 5, SLEEP_HOURS = 7, HEART_WEEK = 3;
let view = 'home', drawn = '', walkRange = 'day', heartKey = 'bpm', last = null, slide = '';

export const showHealth = (v) => { view = v; };
// A number counts up to its value when its page first shows: "6.4 km" from 0.0.
export function roll(el) {
  const node = el.firstChild, text = node?.nodeValue, m = text?.match(/\d+(\.\d+)?/);
  if (!m || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const to = Number(m[0]), places = m[1] ? m[1].length - 1 : 0, t0 = performance.now();
  const step = (t) => {
    const k = Math.min(1, (t - t0) / 500);
    node.nodeValue = text.replace(m[0], (to * (1 - (1 - k) ** 3)).toFixed(places));
    if (k < 1 && el.isConnected) requestAnimationFrame(step);
  };
  step(t0);
}
// The phone's Back on a Health page: back to the summary. False on the summary itself.
export function healthBack() {
  if (view === 'home' || !last) return false;
  feel('tick');
  go('home');
  return true;
}
function go(v) {
  if (v !== view) slide = v === 'home' ? 'hvBack' : 'hvIn'; // deeper comes in from the right; back, from the left
  view = v;
  renderHealth(last.body, last.f, last.o);
  const heading = last.body.querySelector('h1') ?? last.body.closest('.sheet').querySelector('#healthBack');
  heading.focus({ preventScroll: true });
}

export const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};
const svg = (markup) => {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstChild;
};
const daysBack = (n) => Array.from({ length: n }, (_, i) => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (n - 1 - i));
  return d;
});
const weekday = (d, today, style = 'short') => (dayKey(d) === today ? 'Today' : d.toLocaleDateString('en-IN', { weekday: style }));
const hourName = (i) => `${i % 12 || 12} ${i < 12 ? 'am' : 'pm'}`;
const clockAt = (t) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
const shortHours = (hrs) => {
  const m = Math.round(hrs * 60);
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
};
// Minutes after noon, so 11 pm and 1 am average well; the usual time of nights' starts or ends.
const afterNoon = (t) => {
  const d = new Date(t);
  return ((d.getHours() + 12) % 24) * 60 + d.getMinutes();
};
const usualClock = (nights, key) => clockAt(new Date(2000, 0, 1, 12, nights.reduce((s, x) => s + afterNoon(x[key]), 0) / nights.length));
const good = (r) => r.quality !== 'poor';

// ---------- the page ----------
// f: fitness.js Fitness. o: { onStartWalk, onOpenWalk, onMeasureHeart, heartContext, sleepAllowed }
export function renderHealth(body, f, o = {}) {
  last = { body, f, o };
  const sheet = body.closest('.sheet');
  const summary = view === 'home';
  const header = sheet.querySelector('.sheet-head');
  header.hidden = summary;
  sheet.classList.toggle('hv-summary-page', summary);
  sheet.querySelector('#healthTitle').textContent = 'Health';
  sheet.querySelector('#healthBack').onclick = () => go('home');

  const fresh = drawn !== view; // a new page animates in; a redraw of the same page stays still
  drawn = view;
  body.classList.add('hv');
  body.classList.toggle('hv-walking', view === 'walk');
  body.classList.toggle('hv-still', !fresh);
  body.replaceChildren();
  if (fresh) body.scrollTop = 0;
  if (fresh && slide) slideIn(body, slide === 'hvBack' ? -1 : 1);
  slide = '';
  if (!summary) {
    const title = h('h1', 'hv-detail-title', TITLES[view]);
    title.tabIndex = -1;
    body.appendChild(title);
  }
  ({ home, walk, sleep, heart, settings })[view](body, f, o);
}

// ---------- the summary ----------
function home(body, f, o) {
  const days = f.lastDays(7);
  const nights = days.map((d) => night(d.day));
  const have = nights.filter(Boolean);
  const metDays = days.filter((d) => d.met).length;
  const km = days.reduce((sum, d) => sum + d.walkKm, 0);
  const avg = have.reduce((sum, n) => sum + sleptHours(n), 0) / (have.length || 1);
  const list = readings().filter(good);
  const lastGood = list.at(-1);
  const heartByDay = new Map(list.map((r) => [dayKey(new Date(r.t)), r]));
  const heartWeek = days.map((d) => heartByDay.get(d.day)?.bpm ?? 0);
  const checks = days.filter((d) => heartByDay.has(d.day)).length;
  const walkOnTrack = metDays >= WALK_DAYS;
  const sleepOnTrack = have.length > 0 && avg >= SLEEP_HOURS;
  const heartOnTrack = checks >= HEART_WEEK;
  const count = [walkOnTrack, sleepOnTrack, heartOnTrack].filter(Boolean).length;

  const hero = h('section', 'hv-hero');
  const image = h('img');
  image.src = 'trail/health-forest.webp';
  image.alt = '';
  const copy = h('div', 'hv-hero-copy');
  const title = h('h1', null, 'Health');
  title.tabIndex = -1;
  title.append(h('span', null, ' · last 7 days'));
  const behind = [
    !walkOnTrack && 'walking', !sleepOnTrack && 'sleep', !heartOnTrack && 'heart checks',
  ].filter(Boolean);
  const message = behind.length === 3 ? 'Record a walk, log sleep or take a heart check.'
    : behind.length ? `Needs attention: ${behind.join(' and ')}.` : 'Walking, sleep and heart checks are on track.';
  const score = h('p', 'hv-hero-score', `${count} of 3`);
  score.append(h('span', null, ' on track'));
  copy.append(title, score, h('p', null, message));

  const gear = withIcon(button('', () => go('settings'), 'hv-gear'), 'settings');
  gear.setAttribute('aria-label', 'Walking settings');
  const actions = h('div', 'hv-hero-actions');
  const measure = () => {
    const hour = new Date().getHours();
    o.onMeasureHeart?.(hour >= 4 && hour < 11);
  };
  if (o.onMeasureHeart) actions.append(button('Heart check', measure, 'hv-pill'));
  if (o.onStartWalk) actions.append(button('Start a walk', o.onStartWalk, 'hv-link'));
  hero.append(image, copy, gear, actions);
  body.appendChild(hero);

  const week = h('section', 'hv-week');
  week.append(h('h2', null, 'This week'));
  if (f.available && (f.needsSetup || !f.status?.battery)) {
    const warn = h('button', 'hv-warn');
    warn.append(h('span', null, f.needsSetup ? 'Step counting is off' : 'Counting may stop in the background'),
      h('span', 'hv-link-label', 'Fix'));
    warn.onclick = () => go('settings');
    week.appendChild(warn);
  }
  week.append(
    healthTile('Walk', km ? `${kmText(km)} km` : 'No walks yet', `${metDays} of 7 goal days`,
      days.map((d) => d.walkKm), () => { walkRange = 'week'; go('walk'); }),
    healthTile('Sleep', have.length ? shortHours(avg) : 'No sleep logged', have.length ? `Bedtime ${usualClock(have, 'start')}` : 'Log last night',
      nights.map((n) => n ? sleptHours(n) : 0), () => go('sleep')),
    healthTile('Heart', lastGood ? `${lastGood.bpm} bpm` : 'No check yet', `${checks} of ${HEART_WEEK} check days`,
      heartWeek, () => go('heart')));
  body.appendChild(week);
}

function healthTile(name, value, note, values, open) {
  const tile = h('button', 'hv-tile');
  tile.onclick = open;
  const copy = h('span', 'hv-tile-copy');
  copy.append(h('span', null, name), h('span', 'hv-tile-value', value), h('span', null, note));
  const bars = h('span', 'hv-tile-bars');
  bars.setAttribute('aria-hidden', 'true');
  const top = Math.max(...values, 1);
  for (const value of values) {
    const bar = h('i');
    bar.style.height = `max(2px, ${value / top * 100}%)`;
    if (!value) bar.classList.add('none');
    bars.appendChild(bar);
  }
  if (values.at(-1)) bars.lastElementChild.classList.add('now');
  tile.append(copy, bars);
  return tile;
}

// ---------- Walking ----------
function walk(body, f, o) {
  const ranges = h('div', 'hv-ranges');
  ranges.setAttribute('role', 'group');
  ranges.setAttribute('aria-label', 'Walking period');
  for (const [value, label] of [['day', 'Today'], ['week', '7 days']]) {
    const choose = button(label, () => {
      if (walkRange === value) return;
      walkRange = value;
      renderHealth(body, f, o);
      body.querySelector('.hv-ranges [aria-pressed="true"]').focus();
    });
    choose.setAttribute('aria-pressed', String(walkRange === value));
    ranges.appendChild(choose);
  }
  const head = bigHead('walk');
  body.append(ranges, head.el);
  const start = (text) => {
    const empty = h('div', 'hv-walk-empty');
    empty.append(h('p', null, text));
    if (o.onStartWalk) empty.appendChild(button('Start a walk', o.onStartWalk, 'hv-pill'));
    body.appendChild(empty);
  };

  if (walkRange === 'day') {
    const km = f.todayRecordedWalkKm;
    head.set(kmText(km), 'km', `Recorded today · daily goal ${f.goalKm} km`);
    const steps = h('section', 'hv-walk-steps');
    const total = f.todaySteps;
    const rest = f.available ? `${total.toLocaleString('en-IN')} steps counted today` : 'Steps are counted on the phone';
    const detail = h('p', 'hv-walk-chart-detail', rest);
    detail.setAttribute('aria-live', 'polite');
    steps.append(h('h2', 'hv-walk-heading', 'Steps by hour'), detail);
    if (total) {
      const hours = f.todayHours;
      steps.appendChild(barChart(hours, {
        cls: 'c-steps', now: new Date().getHours(), ticks: ['12a', '6a', '12p', '6p', ''], name: 'Hourly steps',
        pick: (i) => {
          detail.textContent = i < 0 ? rest : `${hourName(i)}–${hourName((i + 1) % 24)} · ${hours[i].toLocaleString('en-IN')} steps`;
        },
      }));
    }
    body.appendChild(steps);

    const walks = f.todayWalks;
    if (!walks.length) return start('No walk recorded today.');
    const group = h('div', 'hv-trip-list');
    for (const w of walks) {
      const row = h(o.onOpenWalk ? 'button' : 'div', 'hv-trip-row');
      const label = h('span', null, rideName(w));
      label.appendChild(h('small', null, `${kmText(w.dist / 1000)} km · ${Math.max(1, Math.round(rideSecs(w) / 60))} min${w.steps ? ` · ${w.steps.toLocaleString('en-IN')} steps` : ''}`));
      row.appendChild(label);
      if (o.onOpenWalk) {
        row.appendChild(withIcon(h('span'), 'chevron'));
        row.onclick = () => o.onOpenWalk(w);
      }
      group.appendChild(row);
    }
    body.append(h('h2', 'hv-walk-heading', 'Recorded walks'), group);
    return;
  }

  const today = dayKey(), week = f.lastDays(7);
  const met = week.filter((d) => d.met).length, km = week.reduce((sum, d) => sum + d.walkKm, 0);
  head.set(kmText(km), 'km', `Recorded · goal met ${met} of 7 days`);
  if (km) {
    const chart = h('section', 'hv-walk-chart');
    const rest = `Recorded km · line at your ${f.goalKm} km goal`;
    const detail = h('p', 'hv-walk-chart-detail', rest);
    detail.setAttribute('aria-live', 'polite');
    chart.append(detail, barChart(week.map((d) => d.walkKm), {
      cls: 'c-walk', now: 6, goal: f.goalKm, name: 'Recorded walking distance by day',
      labels: week.map((d) => weekday(d.date, today)),
      pick: (i) => {
        detail.textContent = i < 0 ? rest : `${weekday(week[i].date, today, 'long')} · ${kmText(week[i].walkKm)} km recorded`;
      },
    }));
    body.appendChild(chart);
  } else start('No walks recorded in the last 7 days.');

  const pace = computeInsights().avgPace, streak = f.log?.stats;
  const stats = h('section', 'hv-walk-stats');
  const list = h('div', 'hv-list');
  if (f.available) kv(list, 'Steps a day', Math.round(week.reduce((sum, d) => sum + d.steps, 0) / 7).toLocaleString('en-IN'), 'Last 7 days');
  if (/\d/.test(pace)) kv(list, 'Average pace', `${pace} /km`, 'All recorded walks');
  if (streak) kv(list, 'Streak', `${streak.now} ${streak.now === 1 ? 'day' : 'days'}`, `${streak.freezeLeft} freeze left · one missed day a week is forgiven`);
  if (list.children.length) {
    stats.append(h('h2', 'hv-walk-heading', 'Your walking'), list);
    body.appendChild(stats);
  }
}

// ---------- Sleep ----------
// Sleep is filed by wake date. The headline always describes the night ending today.
function sleep(body, f, o) {
  const days = daysBack(7);
  const nights = days.map((day) => night(dayKey(day)));
  const logged = nights.filter(Boolean);
  const lastNight = nights.at(-1);
  const edit = (day) => editSleep(dayKey(day), () => go('sleep'));

  const head = h('section', 'hv-last-night');
  const heading = h('div', 'hv-last-heading');
  heading.append(h('h2', null, 'Last night'), button(lastNight ? 'Edit times' : 'Add sleep', () => edit(days.at(-1)), 'hv-link'));
  head.appendChild(heading);
  if (lastNight) {
    head.append(h('div', 'hv-reading', shortHours(sleptHours(lastNight))),
      h('p', 'hv-sub', `Asleep at ${clockAt(lastNight.start)} · woke at ${clockAt(lastNight.end)}`));
  } else {
    head.appendChild(h('p', 'hv-sub', 'No sleep logged for last night.'));
  }
  body.appendChild(head);

  const week = h('section', 'hv-sleep-week');
  week.appendChild(h('h2', 'hv-section-title', 'Last 7 nights'));
  const plot = h('div', 'hv-sleep-plot');
  const top = Math.max(10, ...logged.map(sleptHours));
  plot.style.setProperty('--sleep-reference', `${8 / top * 100}%`);
  const axis = h('div', 'hv-sleep-axis');
  const scale = h('span', 'hv-sleep-scale');
  scale.appendChild(h('span', null, '8 h ref.'));
  axis.appendChild(scale);
  plot.appendChild(axis);
  days.forEach((day, i) => {
    const n = nights[i], hours = n ? sleptHours(n) : 0;
    const date = day.toLocaleDateString('en-IN', {weekday: 'short', day: 'numeric'});
    const row = button('', () => edit(day), 'hv-sleep-row');
    const label = i === 6 ? 'Last night' : date;
    const track = h('span', 'hv-sleep-track');
    track.setAttribute('aria-hidden', 'true');
    if (n) track.appendChild(h('i')).style.width = `${hours / top * 100}%`;
    row.append(h('span', null, label), track, h('span', 'hv-sleep-duration', n ? shortHours(hours) : 'No log'));
    row.setAttribute('aria-label', n ? `${label}, ${shortHours(hours)}, ${clockAt(n.start)} to ${clockAt(n.end)}. Edit times`
      : `${label}, no sleep logged. Add sleep`);
    plot.appendChild(row);
  });
  week.append(plot, h('p', 'hv-sleep-hint', 'Tap a night to view or edit its times.'));
  body.appendChild(week);

  if (logged.length) {
    const avg = logged.reduce((sum, n) => sum + sleptHours(n), 0) / logged.length;
    const stats = h('section', 'hv-sleep-stats'), list = h('div', 'hv-list');
    kv(list, 'Average sleep', shortHours(avg), `Across ${logged.length} logged ${logged.length === 1 ? 'night' : 'nights'}`);
    if (logged.length > 1) {
      kv(list, 'Usual bedtime', usualClock(logged, 'start'));
      kv(list, 'Usual wake-up', usualClock(logged, 'end'));
      const shortest = logged.reduce((a, b) => sleptHours(a) <= sleptHours(b) ? a : b);
      kv(list, 'Shortest night', shortHours(sleptHours(shortest)), new Date(shortest.end).toLocaleDateString('en-IN', {weekday: 'long'}));
    }
    stats.append(h('h2', 'hv-section-title', 'Weekly summary'), list);
    body.appendChild(stats);
  }

  if (!o.sleepAllowed) {
    const ask = h('button', 'hv-empty');
    ask.append(h('b', null, 'Let me guess your sleep'), h('span', null, 'Turn on Usage access for Kaizen, so screen-off time becomes sleep ›'));
    ask.onclick = openUsageAccess;
    body.appendChild(ask);
  }
}

// ---------- Heart ----------
function heart(body, f, o) {
  const list = readings(), ok = list.filter(good);
  const act = h('div', 'hv-detail-actions');
  act.append(button('Morning check', () => o.onMeasureHeart?.(true), 'hv-pill'), button('Other time', () => o.onMeasureHeart?.(false), 'hv-link'));

  if (!list.length) {
    const empty = h('div', 'hv-stack');
    empty.append(h('div', 'hv-lg', 'Your first heart check'), h('div', 'hv-sub', 'Fingertip on the camera for 30–60 s, right after waking. After a week you get your own normal range.'));
    body.append(empty, act);
    return;
  }

  const latest = h('div', 'hv-stack');
  const explanation = h('div');
  const r = list.at(-1);
  renderResult(explanation, r, list, new Date(r.t).toDateString() === new Date().toDateString() ? o.heartContext?.() : {});
  const now = bigHead('heart');
  now.set(String(r.bpm), 'bpm', `${new Date(r.t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · ${r.morning ? 'morning' : 'daytime'}`);
  latest.appendChild(now.el);
  if (r.rmssd != null) latest.appendChild(h('div', 'hv-sub', `HRV ${r.rmssd} ms`));
  const why = h('details', 'hv-why');
  why.appendChild(h('summary', null, explanation.querySelector('.heart-head').textContent));
  why.append(...explanation.querySelectorAll('.heart-line, .heart-tip'));
  latest.appendChild(why);
  body.append(latest, act);

  // The trend: the last 30 good readings as a line, your usual range as a band behind it.
  if (ok.length > 1) {
    body.appendChild(segmented([['bpm', 'Heart rate'], ['rmssd', 'HRV']], heartKey, (v) => { heartKey = v; go('heart'); }));
    const pts = ok.slice(-30).filter((x) => x[heartKey] != null);
    const unit = heartKey === 'bpm' ? 'bpm' : 'ms';
    const usual = normal(list, heartKey);
    const chart = h('section', 'hv-heart-chart');
    const caption = h('p', 'hv-walk-chart-detail');
    const reference = usual.lo != null ? `Usual range ${usual.lo}–${usual.hi} ${unit}`
      : `${usual.count} of 7 morning checks for your usual range`;
    const rest = pts.length > 1 ? `Last ${pts.length} checks · ${reference}`
      : pts.length ? `One check · ${pts[0][heartKey]} ${unit}` : 'No HRV readings in these checks.';
    caption.textContent = rest;
    chart.appendChild(caption);
    if (pts.length > 1) chart.appendChild(lineChart(pts.map((x) => x[heartKey]), usual, (i) => {
      caption.textContent = i < 0 ? rest : `${pts[i][heartKey]} ${unit} · ${new Date(pts[i].t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`;
    }));
    body.appendChild(chart);
  }

  const all = h('section', 'hv-records');
  all.appendChild(h('h2', 'hv-section-title', 'All readings'));
  const g = h('div');
  for (const x of list.slice().reverse()) {
    const row = h('div', 'row');
    const label = h('span', 'label', `${x.bpm} bpm${x.rmssd != null ? ` · HRV ${x.rmssd} ms` : ''}`);
    label.appendChild(h('small', null, `${new Date(x.t).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · ${x.morning ? 'morning' : 'daytime'} · ${x.quality}`));
    const del = button('Delete', () => {
      if (!confirm('Delete this reading?')) return;
      saveReadings(readings().filter((y) => y.t !== x.t));
      go('heart');
    }, 'hv-link');
    row.append(label, del);
    g.appendChild(row);
  }
  all.appendChild(g);
  body.appendChild(all);
  body.appendChild(h('p', 'hv-foot', 'A guide for your own trends, not a medical device.'));
}

// ---------- Settings: counting, goal, stride ----------
function settings(body, f) {
  const s = f.status;
  const group = (title) => {
    const section = h('section', 'hv-setting-section');
    section.appendChild(h('h2', 'hv-section-title', title));
    body.appendChild(section);
    return section;
  };
  const label = (title, note) => {
    const l = h('span', 'label', title);
    l.appendChild(h('small', null, note));
    return l;
  };
  const stepper = (g, title, note, value, minus, plus) => {
    const r = h('div', 'row');
    const m = button('−', minus, 'hv-step'), p = button('+', plus, 'hv-step');
    m.setAttribute('aria-label', `Less ${title.toLowerCase()}`);
    p.setAttribute('aria-label', `More ${title.toLowerCase()}`);
    r.append(label(title, note), m, h('span', 'hv-step-value', value), p);
    g.appendChild(r);
  };

  const g = group('Goal');
  const goal = f.goalKm, st = f.strideM;
  stepper(g, 'Daily goal', 'Recorded walks, per day', `${goal} km`,
    () => f.set({ goalKm: Math.max(0.5, goal - 0.5) }), () => f.set({ goalKm: Math.min(20, goal + 0.5) }));
  stepper(g, 'Stride', f.settings.strideWalks ? `Learned from ${f.settings.strideWalks} walks` : 'Recorded walks will learn it', `${st.toFixed(2)} m`,
    () => f.set({ strideM: Math.max(0.4, Math.round((st - 0.01) * 100) / 100) }),
    () => f.set({ strideM: Math.min(1.1, Math.round((st + 0.01) * 100) / 100) }));

  if (s?.available) {
    const g = group('Step counting');
    const row = (title, note, text, act, done) => {
      const r = h('div', 'row');
      r.append(label(title, note), done ? h('span', 'hv-status', 'On') : button(text, act, 'hv-link'));
      g.appendChild(r);
    };
    const denied = s.permission === 'denied';
    row('Count my steps all day', denied ? 'Physical activity is off for Kaizen. Turn it on in its settings.' : 'The step counter chip counts even with Kaizen closed.',
      denied ? 'Settings' : 'Turn on', denied ? () => f.openAppSettings() : () => f.enable(), !f.needsSetup);
    row('Keep counting in the background', 'Let Kaizen run without battery limits, so OnePlus doesn\'t stop it.', 'Allow', () => f.askBattery(), s.battery);
  }

}

// ---------- pieces ----------
function button(text, onclick, cls = '') {
  const b = h('button', cls, text);
  b.onclick = onclick;
  return b;
}
function segmented(options, on, pick) {
  const seg = h('div', 'hv-ranges');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', 'Heart measurement');
  for (const [v, label] of options) {
    const b = h('button', v === on ? 'on' : '', label);
    b.setAttribute('aria-pressed', String(v === on));
    b.onclick = () => pick(v);
    seg.appendChild(b);
  }
  return seg;
}
// The big number over a chart, which the chart changes while you drag across it.
function bigHead(k) {
  const el = h('div', `hv-big c-${k}`), v = h('b'), u = h('span', 'u'), s = h('div', 'hv-big-s');
  const line = h('div');
  line.append(v, u);
  el.append(line, s);
  return { el, set: (value, unit, sub) => { v.textContent = value; u.textContent = unit; s.textContent = sub; } };
}
// Dragging or tapping across el picks one of n columns; letting go picks -1.
function scrub(el, n, pick) {
  const at = (e) => {
    const b = el.getBoundingClientRect();
    return Math.max(0, Math.min(n - 1, Math.floor(((e.clientX - b.left) / b.width) * n)));
  };
  let on = -1;
  const move = (e) => {
    const i = at(e);
    if (i !== on) feel('tick'); // a tick for each column crossed
    pick(on = i);
  };
  el.onpointerdown = (e) => {
    el.setPointerCapture(e.pointerId);
    on = -1;
    move(e);
  };
  el.onpointermove = (e) => { if (el.hasPointerCapture(e.pointerId)) move(e); };
  el.onpointerup = el.onpointercancel = () => setTimeout(() => pick(-1), 1600);
}
// A tall bar chart: optional goal line, the current column marked, drag to read each bar.
function barChart(values, { cls, now, goal, labels, ticks, name, pick }) {
  const top = Math.max(goal ? goal * 1.25 : 0, ...values, 1);
  const wrap = h('div', `hv-chart ${cls}`), plot = h('div', 'hv-bars');
  const cols = values.map((v, i) => {
    const col = h('div', `hv-col${i === now ? ' now' : ''}`);
    const bar = h('i');
    bar.style.height = `${v ? Math.max(3, (v / top) * 100) : 0}%`;
    bar.style.animationDelay = `${i * (300 / values.length)}ms`;
    col.appendChild(bar);
    plot.appendChild(col);
    return col;
  });
  if (goal) {
    const g = h('div', 'hv-goal');
    g.style.bottom = `${(goal / top) * 100}%`;
    plot.appendChild(g);
  }
  const select = (i) => {
    plot.classList.toggle('picking', i >= 0);
    cols.forEach((col, k) => col.classList.toggle('pick', k === i));
    pick(i);
  };
  scrub(plot, values.length, select);
  plot.tabIndex = 0;
  plot.setAttribute('role', 'group');
  plot.setAttribute('aria-label', `${name}. Use left and right arrows to read the bars.`);
  let index = now;
  plot.onkeydown = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    index = Math.max(0, Math.min(values.length - 1, index + step));
    select(index);
  };
  plot.onfocus = () => { if (plot.matches(':focus-visible')) select(index); };
  plot.onblur = () => select(-1);
  wrap.appendChild(plot);
  const axis = h('div', `hv-axis${labels ? ' each' : ''}`);
  for (const t of labels ?? ticks) axis.appendChild(h('span', null, t));
  wrap.appendChild(axis);
  return wrap;
}
// A line of readings over your usual range; drag to read each one.
function lineChart(values, usual, pick) {
  const lo = Math.min(...values, usual.lo ?? Infinity) - 3, hi = Math.max(...values, usual.hi ?? -Infinity) + 3;
  const x = (i) => 2 + (i / (values.length - 1)) * 96, y = (v) => 100 - ((v - lo) / (hi - lo)) * 100;
  const wrap = h('div', 'hv-chart c-heart hv-line');
  const band = usual.lo != null ? `<rect class="band" x="0" width="100" y="${y(usual.hi)}" height="${y(usual.lo) - y(usual.hi)}"/>` : '';
  const pts = values.map((v, i) => `${x(i)},${y(v)}`).join(' ');
  wrap.appendChild(svg(`<svg viewBox="0 0 100 100" preserveAspectRatio="none">${band}<polyline class="line" points="${pts}"/></svg>`));
  const dot = h('i', 'hv-dot');
  const place = (i) => {
    dot.style.left = `${x(i)}%`;
    dot.style.top = `${y(values[i])}%`;
  };
  place(values.length - 1);
  wrap.appendChild(dot);
  scrub(wrap, values.length, (i) => {
    place(i < 0 ? values.length - 1 : i);
    pick(i);
  });
  return wrap;
}
// The Me rows' little bar charts. The last bar is the current period.
export function mini(values, goal) {
  const top = Math.max(goal ? goal * 1.2 : 0, ...values, 1e-9), w = 128 / values.length, y = (v) => 56 - (v / top) * 56;
  return svg(`<svg class="hv-mini" viewBox="0 0 128 56" aria-hidden="true">${values.map((v, i) => {
    const bh = v ? Math.max(3, 56 - y(v)) : 2;
    return `<rect x="${i * w + w * 0.2}" width="${w * 0.6}" y="${56 - bh}" height="${bh}" rx="2" class="${v ? (i === values.length - 1 ? 'now' : '') : 'none'}"/>`;
  }).join('')}${goal ? `<line class="goal" x1="0" x2="128" y1="${y(goal)}" y2="${y(goal)}"/>` : ''}</svg>`);
}
// A plain row of a list: a name (and a note under it) with its value.
export function kv(list, name, value, note) {
  const row = h('div', 'hv-kv'), label = h('span', null, name);
  if (note) label.appendChild(h('small', null, note));
  row.append(label, h('b', null, value));
  list.appendChild(row);
}
