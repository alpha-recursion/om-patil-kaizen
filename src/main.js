import { rideMap } from './riderepair.js';
import { routeParts } from './ridegeometry.js';
// Kaizen: a personal app (habits, health, focus) with a 2D map for recording walks and rides.
// The map is flat 2D (map2d.js).
import { Projection, TileStore, lonLatToTile, streetAt } from './geo.js';
import { Gps, pointAlong } from './gps.js';
import { FittedLines } from './fitline.js';
import { clockAt, dateAt } from './clock.js';
import { RoadSnap } from './snap.js';
import { Router } from './route.js';
import { feel, keepAwake, inApp, autoTrips, deleteAutoTrip, askBackground, takeAutoTrip, rideSnapshot, liveRide, screenRate } from './native.js';
import { iconOf, withIcon } from './icons.js';
import { squash, findPlaces, CATEGORIES, nearestOf, recent, saved } from './places.js';
import { MapControls } from './mapcontrols.js';
import { Vec3, MapCamera, degToRad } from './vec.js';
import { Recorder, rides, rideName, tilesOf, summarize, everStreets, spots } from './trips.js';
import { readTrip, readFixes } from './detected.js';
import { away } from './away.js';
import { renderMe, meBack, showMe } from './mesheet.js';
import { rideImage } from './shareimage.js';
import { renderRide } from './ridesheet.js';
import { renderTrips } from './tripspage.js';
import { AreaProgress } from './areas.js';
import { loadAreas } from './areanames.js';
import { Map2D } from './map2d.js';
import { LIGHT, DARK } from './map2dtiles.js';
import { Tracking } from './tracking.js';
import { Fitness, dayKey } from './fitness.js';
import { renderHealth, showHealth, healthBack } from './healthview.js';
import { heartCheck, readings } from './fitness/heart.js';
import { streakBurst } from './streakburst.js';
import { GOOD_DAY, FOCUS_MIN, WATER_GLASSES, addWater, dayHabits, focusByDay, goodStreak, habitDays, heartByDay, logged, readGoals, toggleWorkout, weekCount, weekKeys } from './habits.js';
import { GOAL_LIMITS, clockOf, goal, setGoal } from './goals.js';
import { readBackup, saveBackup } from './backup.js';
import { weekGoals, GOALS } from './game.js';
import { online, saveArea, clearSaved, INDIA } from './onlinemap.js';
import { initTheme } from './theme.js';
import { Timer } from './focus/timer.js';
import { renderFocus, mmss, focusSettingsBack, focusMain, tickFocusPage, syncFocusSound } from './focus/tab.js';
import * as focusLog from './focus/log.js';
import { muted as focusMuted } from './focus/sounds.js';
import { renderHome, ask } from './homesheet.js';
import { monthWidget, lockMonth, lockMonthOn } from './widget.js';
import { initHomeArtwork } from './homeart.js';
import { openCalendar, closeCalendar } from './calendar.js';
import { refreshSleep, night, onTime, allNights } from './sleep.js';
import { editSleep, sleepText } from './sleepview.js';
import { openWater } from './waterview.js';
import { homePic, closeFrame, avatar } from './homepic.js';
import * as focusPhone from './focus/native.js';
import { uiSound, soundOn, setSound } from './uisound.js';
import { pageIn } from './pagemotion.js';


// The world's origin (local metres are measured from here): Deccan, Pune.
const ORIGIN = { lat: 18.5167, lon: 73.8415 };

// ---------- explored chunks survive reloads (per viewer, best effort) ----------
const STORE_KEY = 'cityexplorar:explored:deccan';
const explored = new Set();
try {
  for (const k of JSON.parse(localStorage.getItem(STORE_KEY) || '[]')) explored.add(k);
} catch {}
let saveTimer = 0;
function saveExplored() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify([...explored])); } catch {}
  }, 500);
}

const CHUNK = 250; // metres: the explored map's squares (a ride's new ground, in km²)
const REVEAL_R = 1; // squares round a real reading that count as explored
function exploreAround(x, z) {
  const cx = Math.floor(x / CHUNK), cz = Math.floor(z / CHUNK);
  let changed = false;
  for (let dz = -REVEAL_R; dz <= REVEAL_R; dz++) {
    for (let dx = -REVEAL_R; dx <= REVEAL_R; dx++) {
      const key = `${cx + dx},${cz + dz}`;
      if (!explored.has(key)) { explored.add(key); changed = true; }
    }
  }
  if (changed) saveExplored();
}

// ---------- the map's view ----------
// The gestures (mapcontrols.js) move a camera looking down at `controls.target`; the 2D map draws
// that view. The stage holds the map's canvas, and the gestures are read on it.
const stage = document.createElement('div');
stage.id = 'stage';
document.body.prepend(stage);
let map2d = null; // made once the projection exists (below)
const camera = new MapCamera(28, innerWidth / innerHeight);
camera.position.set(0, 330, 420);
const controls = new MapControls(camera, stage);
const MAX_2D = 40000, MAX_2D_WORLD = 2.5e7; // farthest zoom, metres: the whole city (the world with the online map)
controls.flat = true;
controls.minDistance = 30;
controls.sph.phi = 0.001; // lying flat; two fingers lean it back
function resize() {
  camera.aspect = innerWidth / innerHeight;
  map2d?.resize();
}
addEventListener('resize', resize);
// The draw loop: runs only while the map can be seen.
let rafId = 0;
const startLoop = () => { if (!rafId) rafId = requestAnimationFrame(tick); };
const stopLoop = () => { cancelAnimationFrame(rafId); rafId = 0; };
function tick(t) {
  rafId = requestAnimationFrame(tick);
  frame(t);
}

// You on the map: where the GPS (or a replay) puts you, and which way you face.
const player = { position: new Vec3() };
let heading = 0;

// ---------- data ----------
const ui = {
  loading: document.getElementById('loading'),
  loadingBar: document.getElementById('loadingBar'),
  loadingText: document.getElementById('loadingText'),
};
const proj = new Projection(ORIGIN.lat, ORIGIN.lon);
const tiles = new TileStore(proj); // street names under you and along rides
const areaNames = loadAreas(proj);
map2d = new Map2D(proj, stage);
// The map follows the app's Light or Dark theme.
const mapTheme = () => map2d.setTheme(document.documentElement.dataset.theme === 'light' ? LIGHT : DARK);
mapTheme();
new MutationObserver(mapTheme).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
resize();
// The bundled map's extent (z14 tiles), to tell Pune from elsewhere.
let mapInfo = null;
fetch(`${import.meta.env.BASE_URL}tiles/manifest.json`).then((r) => r.json()).then(({ tiles: list }) => {
  const xs = list.map((t) => t[0]), ys = list.map((t) => t[1]);
  mapInfo = { x0: Math.min(...xs), x1: Math.max(...xs) + 1, y0: Math.min(...ys), y1: Math.max(...ys) + 1 };
}).catch(() => {});

// ---------- sheets: search and settings slide up from the bottom (side cards on desktop) ----------
let fromTab = false; // a tab was tapped: what it opens has nothing to go back to
function openSheet(el) {
  const from = document.querySelector('.layer.open'), tab = tabButtons.find((b) => b.classList.contains('on'))?.dataset.tab;
  if (from !== el) el.dataset.from = from && !fromTab ? from.id : ''; // where Close and Back return to
  // A page over a page: the one you leave stays under until the new one is in (pagemotion.js).
  const handOver = el.classList.contains('page') && from?.classList.contains('page') && from !== el;
  for (const p of document.querySelectorAll('.page.leaving')) p.classList.remove('leaving');
  if (handOver) from.classList.add('leaving');
  for (const other of document.querySelectorAll('.layer')) if (other !== el) closeSheet(other);
  if (from) markTab(tab);
  if (mapReady && el.classList.contains('page')) stopLoop(); // it covers the map: no map frames
  el.hidden = false;
  document.body.classList.toggle('searching', el.id === 'search'); // typing: the tab bar steps aside
  if (document.documentElement.classList.contains('revealing')) el.classList.add('open'); // a circle reveal shows it, not a slide
  else if (el.classList.contains('page')) { // shown this frame, fading in over what was there
    el.classList.add('open');
    pageIn(el, handOver ? from : null, firstLook(el));
  } else requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('open'))); // paint closed first, so it slides
}
// The first look at Home, Health or Me since the app came to the front: the cards arrive one after
// another.
const staggered = new Set();
document.addEventListener('visibilitychange', () => { if (document.hidden) staggered.clear(); });
function firstLook(el) {
  if (!['home', 'today', 'me'].includes(el.id) || staggered.has(el.id)) return false;
  staggered.add(el.id);
  return true;
}
function closeSheet(el) {
  if (el.hidden) return;
  el.classList.remove('open');
  if (el.id === 'search') document.body.classList.remove('searching');
  if (el.classList.contains('page')) drawMapIfSeen();
  if (!document.querySelector('.layer.open')) markTab('map');
  setTimeout(() => { if (!el.classList.contains('open')) el.hidden = true; }, 260);
}
// Close: back to the sheet this one was opened from, redrawn, else to the map.
function sheetBack(el) {
  const from = el.dataset.from;
  closeSheet(el);
  if (from === 'home') openHome();
  else if (from === 'rides') openTabSheet('rides');
  else if (from === 'today') { openToday(); toRoot(todayEl); }
  else if (from === 'me') { openTabSheet('me'); toRoot(meEl); }
  else if (from === 'focusTab') { openFocusTab(); toRoot(focusEl); }
}
// The app opens on Home, and the tabs' own pages close to it.
staggered.add('home'); // already painted (Home's snapshot)
const toRoot = (el) => { el.dataset.from = 'home'; };
for (const el of document.querySelectorAll('.layer')) {
  el.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) sheetBack(el); });
}
const settingsEl = document.getElementById('settings');

// ---------- the tabs along the bottom: Home, Map, Health, Focus, Me ----------
// Each tab other than Map opens its sheet over the map. Trips hangs off the map itself.
const tabButtons = [...document.querySelectorAll('#tabs button')];
// Touch feel: every button answers a tap, a main button a little harder. The focus timer has its
// own, and the sleep card's Save says done or no itself.
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('button');
  if (b && !b.disabled && !b.closest('.sleep-edit')) feel(b.matches('.pc-btn.primary, .fab') ? 'click' : 'tick');
}, true);
function markTab(t) {
  // Full refresh while a page covers the map, 60 Hz while the map shows (checked once the sheets
  // have settled: opening a page first closes the others, which marks the map for a moment).
  requestAnimationFrame(() => screenRate(!!document.querySelector('.layer.page.open')));
  for (const b of tabButtons) {
    b.classList.toggle('on', b.dataset.tab === t);
    if (b.dataset.tab === t) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
}
function openTabSheet(t) {
  if (t === 'rides') {
    renderTrips(document.getElementById('rideList'), rides.list(), { km, minutes, onOpen: openRide });
    openSheet(document.getElementById('rides'));
  } else if (t === 'me') openMe();
  markTab(t === 'me' ? 'me' : 'map');
}
function openTab(t) {
  fromTab = true;
  if (t === 'home') openHome();
  else if (t === 'map') {
    for (const el of document.querySelectorAll('.layer')) closeSheet(el);
    markTab(t);
  } else if (t === 'health') {
    showHealth('home');
    openToday();
    toRoot(todayEl);
  } else if (t === 'focus') {
    focusMain();
    openFocusTab();
    toRoot(focusEl);
  } else {
    showMe('home');
    openTabSheet(t);
    toRoot(meEl);
  }
  fromTab = false;
}
document.getElementById('btnTrips').onclick = () => openTabSheet('rides');

// ---------- Home ----------
const homeEl = document.getElementById('home'), focusEl = document.getElementById('focusTab');
// Every day's habits (habits.js), from the walk log, focus log, heart readings and sleep.
function habitAll() {
  const sleep = Object.fromEntries(Object.entries(allNights()).filter(([, n]) => onTime(n)).map(([k]) => [k, true]));
  return habitDays({ walks: fitness.log.days, focus: focusByDay(focusLog.all()), heart: heartByDay(readings()), sleep });
}
let homeSeen = null;
// Home as last drawn, which index.html paints on the next start before any of this has loaded.
let homeSnapTimer = 0;
function saveHomeSnap() {
  clearTimeout(homeSnapTimer);
  homeSnapTimer = setTimeout(() => {
    try { localStorage.setItem('cityexplorar:homeSnap', JSON.stringify({ day: dayKey(), html: document.getElementById('homeBody').innerHTML })); } catch {}
  }, 1000);
}
function drawHome() {
  const left = focusTimer.flowing ? focusTimer.elapsed : focusTimer.remaining;
  const now = new Date(), today = dayKey(now);
  const focus = focusByDay(focusLog.all()), walks = fitness.log.days;
  const all = habitAll();
  const day = all[today] ?? dayHabits({}), streak = goodStreak(all).now;
  const weekK = weekKeys(now);
  // The day turning good while you watch is a moment; opening Home on a good day is not.
  const week = weekK.map((k, i) => ({ label: 'MTWTFSS'[i], good: all[k]?.good, today: k === today, future: k > today }));
  if (day.good && homeSeen?.day === today && !homeSeen.good) streakBurst({ n: streak, week, note: `Good day · ${day.count} of 6 habits done` });
  homeSeen = { day: today, good: day.good };
  // Up to a good day it counts to 3; past it, to all six.
  const tag = day.count === 6 ? 'Excellent day' : day.good ? 'Good day' : null;
  const togo = GOOD_DAY - day.count;
  const startWalk = () => {
    if (recorder.recording) openTab('map');
    else ask('Start a walk?', 'Recording uses GPS until you finish it.', 'Start', () => { tracking.start('walk'); openTab('map'); }); // the map shows it recording
  };
  const openCal = () => {
    let was = streak;
    openCalendar(() => { const all = habitAll(); return { all, streak: goodStreak(all).now }; }, () => {
      drawHome();
      const now = goodStreak(habitAll()).now;
      if (now > was) moment('Streak back', `${now}-day streak`);
      was = now;
    });
  };
  // The month: Monday-first calendar, then how it compares with last month.
  const y = now.getFullYear(), m = now.getMonth(), dim = new Date(y, m + 1, 0).getDate();
  const keyOf = (yy, mm, d) => dayKey(new Date(yy, mm, d));
  const goodIn = (yy, mm, upto) => Array.from({ length: upto }, (_, i) => all[keyOf(yy, mm, i + 1)]?.good).filter(Boolean).length;
  const goodNow = goodIn(y, m, now.getDate()), goodLast = goodIn(y, m - 1, new Date(y, m, 0).getDate());
  const lastName = new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long' });
  const diff = goodNow - goodLast;
  const versus = !goodLast ? '' : diff > 0 ? ` · ${diff} more than ${lastName}` : diff < 0 ? '' : ` · as many as ${lastName}`;
  const goodDays = (yy, mm) => Array.from({ length: new Date(yy, mm + 1, 0).getDate() }, (_, i) => i + 1).filter((d) => all[keyOf(yy, mm, d)]?.good);
  // The year widget: good days counted from the first day anything was logged.
  const dateOfKey = (k) => new Date(...k.split('-').map((v, i) => Number(v) - (i === 1 ? 1 : 0)));
  const start = Object.keys(all).filter((k) => all[k].count > 0).sort()[0] ?? today;
  const yearGood = Object.keys(all).filter((k) => all[k].good).map((k) => Math.round((dateOfKey(k) - dateOfKey(start)) / 864e5)).filter((o) => o >= 0 && o < 365).sort((a, b) => a - b);
  monthWidget({ ym: keyOf(y, m, 1).slice(0, 7), good: goodDays(y, m), prevGood: goodDays(y, m - 1), start, yearGood });
  const focusWeek = weekK.reduce((t, k) => t + (focus[k] ?? 0), 0), walkWeek = weekK.reduce((t, k) => t + (walks[k]?.km ?? 0), 0);
  renderHome(document.getElementById('homeBody'), {
    overline: `${now.toLocaleDateString('en-IN', { weekday: 'long' })}${streak ? ` · ${streak}-day streak` : ''}`,
    count: day.count,
    of: day.good ? 6 : GOOD_DAY,
    tag,
    line: day.count === 6 ? 'All six done.' : day.good ? `Good day. That makes ${streak} in a row.` : togo === 1 ? 'One more habit makes today a good day.' : `${togo} more habits make today a good day.`,
    week,
    onWalk: startWalk,
    onFocus: () => openTab('focus'),
    onCalendar: openCal,
    onMe: () => openTab('me'),
    running: focusTimer.started
      ? { title: `${focusWord()}${focusTimer.running ? '' : ' paused'} · ${mmss(left)}`, onOpen: () => openTab('focus') }
      : recorder.recording
        ? { title: `Recording a ${recorder.kind === 'walk' ? 'walk' : 'ride'} · ${km(recorder.ride?.dist ?? 0)}`, onOpen: () => openTab('map') }
        : null,
    trip: trips[0]?.live ? {
      title: 'Still riding?',
      text: `Recording by itself since ${clockAt(trips[0].ride.start)} · ${km(trips[0].ride.dist)}`,
      keep: 'Finished',
      onKeep: () => endTrip(trips[0], true),
      onDrop: () => endTrip(trips[0], false),
    } : trips[0] && {
      title: `Was this a ride?${trips.length > 1 ? ` · 1 of ${trips.length}` : ''}`,
      text: `${dayKey(new Date(trips[0].ride.start)) === today ? '' : `${dateAt(trips[0].ride.start, { weekday: 'short' })} `}${clockAt(trips[0].ride.start)} · ${km(trips[0].ride.dist)} · ${minutes((trips[0].ride.end - trips[0].ride.start) / 1000)}`,
      onKeep: () => endTrip(trips[0], true),
      onDrop: () => endTrip(trips[0], false),
    },
    habits: [
      // A tap logs or starts it and Home stays; Home redraws with the new count.
      { key: 'walk', name: 'Walk', value: `${(walks[today]?.km ?? 0).toFixed(1)} of ${walks[today]?.goal ?? fitness.goalKm} km`, done: day.walk, onTap: startWalk },
      { key: 'focus', name: 'Focus', value: `${Math.round(focus[today] ?? 0)} of ${FOCUS_MIN} min`, done: day.focus, onTap: () => openTab('focus') },
      {
        key: 'water', name: 'Water', value: `${logged(today).water ?? 0} of ${WATER_GLASSES}`, done: day.water,
        onTap: () => { if (addWater(today) === 1) toast('Hold Water to change it'); feel('tick'); drawHome(); },
        onHold: () => { feel('click'); openWater(today, drawHome); },
      },
      { key: 'sleep', name: 'Sleep on time', value: sleepText(night(today)) ?? 'Add', done: day.sleep, onTap: () => editSleep(today, drawHome) },
      { key: 'heart', name: 'Heart this week', value: `${weekCount(all, 'heart', now)} of 3`, done: day.heart, onTap: () => { const hour = now.getHours(); openHeart(hour >= 4 && hour < 11, 'home'); } },
      { key: 'workout', name: 'Workout this week', value: `${weekCount(all, 'workout', now)} of 3`, done: day.workout, onTap: () => { toggleWorkout(today); feel('tick'); drawHome(); } },
    ],
    strip: [
      ['days', `${week.filter((d) => d.good).length} of 7`, 'good days'],
      ['focus', focusWeek < 60 ? `${Math.round(focusWeek)} m` : `${Math.floor(focusWeek / 60)} h ${Math.round(focusWeek % 60)} m`, 'focused'],
      ['walk', `${walkWeek.toFixed(1)} km`, 'walked'],
    ],
    month: {
      name: now.toLocaleDateString('en-IN', { month: 'long' }),
      days: [
        ...Array((new Date(y, m, 1).getDay() + 6) % 7).fill(null),
        ...Array.from({ length: dim }, (_, i) => {
          const k = keyOf(y, m, i + 1);
          return k > today ? 'future' : all[k]?.good ? 'good' : k === today ? 'today' : 'some';
        }),
      ],
      big: `${goodNow} good day${goodNow === 1 ? '' : 's'}`,
      small: `of ${now.getDate()} so far${versus}`,
    },
  });
  saveHomeSnap();
}
function openHome() {
  drawHome();
  openSheet(homeEl);
  markTab('home');
}
function drawMapIfSeen() {
  if (mapLooping && !document.querySelector('.layer.page.open')) startLoop();
}
// The first look once the map is ready: a live session wins, then Home. Test runs (?debug) stay on the map.
let startShown = false, mapReady = false;
function showStart() {
  if (focusTimer.running) openTab('focus');
  else if (!recorder.recording && !reviewing && !document.querySelector('.layer.open') && !new URLSearchParams(location.search).has('debug')) openHome();
}
// ---------- walking and the Health tab ----------
// Steps are counted all day by the Android app (the app on the phone, or ?fakesteps on a PC).
const todayEl = document.getElementById('today');
const fitness = new Fitness({
  onChange: () => {
    if (!todayEl.hidden) renderHealth(document.getElementById('todayBody'), fitness, todayOptions);
  },
  onOpen: (what) => {
    if (what === 'today') openToday();
    if (what === 'focus') openTab('focus');
    if (what === 'home') openTab('home'); // the month widget
    if (what === 'me') openTab('me');
    if (what === 'focus-start') { // the quick-settings tile: starts the clock too
      if (!focusTimer.started) focusTimer.start();
      openTab('focus');
    }
    const hour = new Date().getHours();
    if (what === 'heart') openHeart(hour >= 4 && hour < 11);
  },
});
const todayOptions = {
  sleepAllowed: false, // Usage access: the screen's times can be read (sleep.js)
  onStartWalk: () => { closeSheet(todayEl); tracking.start('walk'); },
  onOpenWalk: openRide,
  onMeasureHeart: openHeart,
  heartContext,
};
function openToday() {
  renderHealth(document.getElementById('todayBody'), fitness, todayOptions);
  openSheet(todayEl);
  markTab('health');
  fitness.refresh();
}
function drawFocusTab() {
  const body = document.getElementById('focusBody');
  body.replaceChildren();
  renderFocus(body, focusOptions);
}
function openFocusTab() {
  drawFocusTab();
  openSheet(focusEl);
  markTab('focus');
  showFocusOn();
}
const heartEl = document.getElementById('heart');
function openHeart(morning, from = 'today') {
  showHealth('heart');
  openSheet(heartEl);
  heartEl.dataset.from = from; // closes to Home when opened there, else to the Heart tab
  markTab(from === 'home' ? 'home' : 'health');
  heartCheck({ morning, context: heartContext });
}
function heartContext() {
  if (!fitness.available) return {};
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return { walkedKm: fitness.km(fitness.stepsOn(dayKey(d))) };
}
// The walks changed: the day log, the streak and badges, and today's walked km for the goal buzz.
function walksChanged() {
  for (const b of fitness.syncWalks()) moment('Badge earned', b.name);
  fitness.refresh();
}
fitness.start().then(walksChanged);
// ---------- focus: the Pomodoro timer (src/focus/) ----------
// The timer works from end times; the phone side rings the end with the screen off and turns Do Not
// Disturb on during focus. The full-screen view stops the map from drawing while it's open.
let mapLooping = false; // the map's draw loop has started (at the end of this file)
let focusReady = !focusPhone.inApp, focusCycleBusy = false;
const focusTimer = new Timer({
  onChange: () => {
    if (focusReady && !focusPhone.reconciling) {
      focusPhone.sync(focusTimer);
      syncFocusSound(focusTimer);
    }
    showFocusOn();
    if (!focusEl.hidden) drawFocusTab();
  },
});
const focusOptions = {
  timer: focusTimer,
  onMoment: (title, text) => moment(title, text),
  onDndSettings: () => focusPhone.openDndSettings(),
  dndAllowed: null,
  guard: null,
  onGuardSettings: () => focusPhone.openAccessibility(),
  apps: focusPhone.installedApps,
  onBlocked: (list) => focusPhone.setBlocked(list).then((g) => {
    if (g) focusOptions.guard = g;
    if (!focusEl.hidden) drawFocusTab();
  }),
};
const focusBack = () => {
  focusCycle();
  focusPhone.clearNote();
  focusPhone.dndStatus().then(({ dndAllowed }) => { focusOptions.dndAllowed = dndAllowed; });
  focusPhone.guardStatus().then((g) => { focusOptions.guard = g; });
  focusPhone.takeEscapes().then((list) => focusTimer.noteEscapes(list.length));
};
document.addEventListener('visibilitychange', () => { if (!document.hidden) focusBack(); });
// A session on while you're elsewhere in the app: the time left on the Focus tab.
const focusTabBtn = document.querySelector('#tabs [data-tab="focus"]');
function focusWord() { return focusTimer.mode !== 'focus' ? 'Break' : focusTimer.flowing ? 'Flow' : 'Focus'; }
function showFocusOn() {
  const on = focusTimer.started;
  const what = focusWord();
  const left = mmss(focusTimer.flowing ? focusTimer.elapsed : focusTimer.remaining); // flow counts up
  const onPage = !focusEl.hidden; // the Focus page has its own clock: the tab keeps its name
  focusTabBtn.classList.toggle('focusing', on);
  focusTabBtn.classList.toggle('paused', on && !focusTimer.running);
  focusTabBtn.querySelector('span').textContent = on && !onPage ? left : 'Focus';
  if (on && !onPage) focusTabBtn.setAttribute('aria-label', `Focus tab, ${what.toLowerCase()} ${left} ${focusTimer.flowing ? 'so far' : 'left'}`);
  else focusTabBtn.removeAttribute('aria-label');
  if (on) document.documentElement.dataset.focusMode = focusTimer.mode;
}
async function focusCycle() {
  if (focusCycleBusy) return;
  focusCycleBusy = true;
  try {
    const before = JSON.stringify(focusTimer.s) + focusMuted(), wasReady = focusReady;
    if (!await focusPhone.reconcile(focusTimer)) return;
    focusReady = true;
    focusTimer.tick();
    if (!wasReady || before !== JSON.stringify(focusTimer.s) + focusMuted()) {
      focusPhone.sync(focusTimer);
      syncFocusSound(focusTimer);
    }
    showFocusOn();
    if (!focusEl.hidden) tickFocusPage(focusTimer);
    if (!homeEl.hidden && (focusTimer.started || recorder.recording)) drawHome();
  } finally { focusCycleBusy = false; }
}
setInterval(focusCycle, 1000);
focusBack();
if (focusReady) { focusPhone.sync(focusTimer); syncFocusSound(focusTimer); }
// Me: the long view (mesheet.js); the gear and its Settings row open Settings.
const meEl = document.getElementById('me');
const myName = () => { try { return localStorage.getItem('cityexplorar:name') ?? ''; } catch { return ''; } };
function drawMe() {
  renderMe(document.getElementById('meBody'), {
    name: myName(),
    all: habitAll(),
    focus: focusLog.all(),
    fitness,
    picture: avatar(),
    onSettings: openSettings,
  });
}
function openMe() {
  drawMe();
  openSheet(meEl);
}
function openSettings() {
  nameInput.value = myName();
  drawGoals();
  openSheet(settingsEl);
  markTab('me');
  showMotionTest();
}
// Settings → You: the name and picture Me shows.
const nameInput = document.getElementById('setName');
initHomeArtwork();
nameInput.onchange = () => { try { localStorage.setItem('cityexplorar:name', nameInput.value.trim()); } catch {} };
nameInput.onkeydown = (e) => { if (e.key === 'Enter') nameInput.blur(); };
document.getElementById('btnPicture').onclick = () => homePic.tile.click();
// Settings → Habits and goals: a − value + row each. The walk goal is the walk log's own.
function drawGoals() {
  const rows = document.getElementById('goalRows');
  const step = (title, note, value, canDown, canUp, set) => {
    const r = document.createElement('div'), l = document.createElement('span'), small = document.createElement('small');
    r.className = 'row';
    l.className = 'label';
    l.textContent = title;
    small.textContent = note;
    l.appendChild(small);
    const val = document.createElement('span');
    val.className = 'set-val';
    val.textContent = value;
    const btn = (text, label, ok, d) => {
      const b = document.createElement('button');
      b.className = 'set-step';
      b.textContent = text;
      b.disabled = !ok;
      b.setAttribute('aria-label', `${label} ${title.toLowerCase()}`);
      b.onclick = () => { set(d); readGoals(); drawGoals(); };
      return b;
    };
    r.append(l, btn('−', 'Less', canDown, -1), val, btn('+', 'More', canUp, 1));
    return r;
  };
  const g = (k) => goal(k), [fl, fh, fs] = GOAL_LIMITS.focusMin, [wl, wh] = GOAL_LIMITS.water, [bl, bh, bs] = GOAL_LIMITS.bedtime;
  rows.replaceChildren(
    step('Walk', 'Recorded, a day', `${fitness.goalKm} km`, fitness.goalKm > 0.5, fitness.goalKm < 20,
      (d) => fitness.set({ goalKm: Math.min(20, Math.max(0.5, fitness.goalKm + d * 0.5)) })),
    step('Focus', 'A day', `${g('focusMin')} min`, g('focusMin') > fl, g('focusMin') < fh, (d) => setGoal('focusMin', g('focusMin') + d * fs)),
    step('Water', 'Glasses a day', `${g('water')}`, g('water') > wl, g('water') < wh, (d) => setGoal('water', g('water') + d)),
    step('Bedtime', 'Asleep by then is on time', clockOf(g('bedtime')), g('bedtime') > bl, g('bedtime') < bh, (d) => setGoal('bedtime', g('bedtime') + d * bs)),
  );
}
// Settings → Backup: save everything to a file, or load one back over this phone's data.
document.getElementById('btnBackup').onclick = () => saveBackup().catch(() => toast('Couldn’t save the backup'));
const restoreFile = Object.assign(document.createElement('input'), { type: 'file', accept: 'application/json,.json' });
document.getElementById('btnRestore').onclick = () => restoreFile.click();
restoreFile.onchange = async () => {
  const file = restoreFile.files[0];
  restoreFile.value = '';
  if (!file) return;
  try {
    const b = await readBackup(file);
    ask('Load this backup?', `Saved ${b.saved.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })}. It replaces everything on this phone, and can't be undone.`, 'Load', b.apply);
  } catch (e) {
    toast(e.message);
  }
};
// The motion test's switch and log (Motion.java).
const btnMotion = document.getElementById('btnMotion'), motionLogEl = document.getElementById('motionLog');
async function showMotionTest() {
  const test = await fitness.motionTest().catch(() => null);
  press(btnMotion, !!test?.on);
  const { background } = await autoTrips();
  await fitness.refresh();
  document.getElementById('rowBackground').hidden = !test || background;
  document.getElementById('rowRideBattery').hidden = !test || fitness.status?.battery;
  motionLogEl.textContent = !test ? 'Only works in the app on your phone.' : test.log.length ? '' : 'Nothing logged yet. Go for a ride.';
  for (const e of test?.log ?? []) {
    const row = document.createElement('div');
    row.textContent = `${dateAt(e.at, { day: 'numeric', month: 'short' })}, ${clockAt(e.at)} · ${e.what} · battery ${e.battery}%`;
    motionLogEl.appendChild(row);
  }
}
btnMotion.onclick = () => fitness.setMotionTest(!btnMotion.classList.contains('on')).then(showMotionTest);
document.getElementById('btnBackground').onclick = () => askBackground().then(showMotionTest);
document.getElementById('btnRideBattery').onclick = () => fitness.askBattery();
document.addEventListener('visibilitychange', () => { if (!document.hidden && !settingsEl.hidden) showMotionTest(); });
// The month card on the lock screen (MonthWidget.java), with the switch showing whether it's on.
const btnLock = document.getElementById('btnLockMonth');
lockMonthOn().then((on) => { if (on == null) btnLock.closest('.row').hidden = true; else press(btnLock, on); });
btnLock.onclick = () => lockMonth(!btnLock.classList.contains('on')).then((on) => press(btnLock, on));
document.getElementById('btnMotionClear').onclick = () => fitness.clearMotionTest().then(showMotionTest);
for (const b of tabButtons) b.onclick = () => openTab(b.dataset.tab);

// A toggle button's look and its accessible state together.
function press(btn, on) {
  btn.classList.toggle('on', on);
  btn.setAttribute(btn.getAttribute('role') === 'switch' ? 'aria-checked' : 'aria-pressed', String(on));
}
// Free look (the default): the map moves under your fingers while your marker stays put.
// The location button cycles: free -> follow you -> follow and turn with you -> follow.
// Dragging the map goes back to free.
let free = false, headingUp = false;
const btnHome = document.getElementById('btnHome');
function setFree(on) {
  free = on;
  if (on) headingUp = false;
  press(btnHome, !on);
  btnHome.classList.toggle('heading', headingUp);
  controls.follow = !on;
}
controls.onPan = () => setFree(true);
// Bring the view back to you, keeping its angle and distance.
function goHome() {
  setFree(false);
  controls.stop();
  camera.position.add(player.position.clone().sub(controls.target).setY(0));
  controls.target.copy(player.position);
}
function setHeadingUp(on) {
  headingUp = on;
  btnHome.classList.toggle('heading', on);
}
// While recording, coming back to you turns the map with you straight away.
btnHome.onclick = () => (free ? (goHome(), recorder.recording && setHeadingUp(true)) : setHeadingUp(!headingUp));

// Compass: shown while the map is turned. A tap faces north. A dial of fine ticks with the four
// points and a red mark at north, turning with the map.
const btnCompass = document.getElementById('btnCompass');
{
  let ticks = '';
  for (let d = 0; d < 360; d += 10) {
    const a = (d * Math.PI) / 180, long = d % 90 === 0, r0 = long ? 14.5 : 16;
    ticks += `M${(Math.sin(a) * r0).toFixed(2)} ${(-Math.cos(a) * r0).toFixed(2)}L${(Math.sin(a) * 18.5).toFixed(2)} ${(-Math.cos(a) * 18.5).toFixed(2)}`;
  }
  const letters = [['N', 0, -9], ['E', 9, 0], ['S', 0, 9], ['W', -9, 0]]
    .map(([t, x, y]) => `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central">${t}</text>`).join('');
  btnCompass.innerHTML = `<svg viewBox="-24 -24 48 48" aria-hidden="true"><g><path class="ticks" d="${ticks}"/>${letters}<path class="north" d="M0 -23.5l3 4.5h-6z"/></g></svg>`;
}
const needle = btnCompass.querySelector('g');
const turned = () => Math.abs(Math.atan2(Math.sin(controls.yaw), Math.cos(controls.yaw))) > 0.01;
btnCompass.onclick = () => {
  setHeadingUp(false);
  controls.animateTurn(0, 0.001);
};
function updateCompass() {
  btnCompass.hidden = !turned();
  if (!btnCompass.hidden) needle.style.transform = `rotate(${((-controls.yaw * 180) / Math.PI).toFixed(1)}deg)`;
}

// Scale bar: a round length that fits in about 90 px at the middle of the view.
const scaleEl = document.getElementById('scale'), scaleBar = scaleEl.firstElementChild, scaleText = scaleEl.lastElementChild;
function updateScale(dist) {
  const perPx = (2 * dist * Math.tan(degToRad(camera.fov) / 2)) / innerHeight;
  const max = perPx * 90, p = 10 ** Math.floor(Math.log10(max));
  const nice = [5, 2, 1].map((k) => k * p).find((v) => v <= max) ?? p;
  scaleBar.style.width = `${Math.round(nice / perPx)}px`;
  setText(scaleText, nice >= 1000 ? `${nice / 1000} km` : `${nice} m`);
}

// Off-screen you: an arrow on the edge of the screen points to you; a tap brings the view back.
const edgeEl = document.getElementById('edgeArrow');
edgeEl.onclick = () => goHome();
function updateEdgeArrow() {
  if (!map2d.view) return;
  const [x, y] = map2d.toScreen(player.position.x, player.position.z);
  const sx = x - innerWidth / 2, sy = y - innerHeight / 2;
  const off = x < 0 || x > innerWidth || y < 0 || y > innerHeight;
  const show = free && off;
  edgeEl.hidden = !show;
  if (!show) return;
  // From the middle of the screen towards you, stopped at a margin inside the edges
  // (wider at the top and bottom, where the search bar and the cards are).
  const cx = innerWidth / 2, cy = innerHeight / 2;
  const dx = sx || 1e-3, dy = sy || 1e-3;
  const k = Math.min((dx > 0 ? innerWidth - 34 - cx : 34 - cx) / dx, (dy > 0 ? innerHeight - 120 - cy : 150 - cy) / dy);
  edgeEl.style.transform = `translate(${(cx + dx * k - 22).toFixed(0)}px, ${(cy + dy * k - 22).toFixed(0)}px)`;
  edgeEl.firstElementChild.style.transform = `rotate(${Math.atan2(dy, dx).toFixed(3)}rad)`;
}
// Put you on the nearest road (within `reach` metres), facing along it.
function snapToRoad(reach = 150) {
  const r = router.roadsNear(player.position.x, player.position.z, reach)[0];
  if (!r) return;
  const dx = r.x - player.position.x, dz = r.z - player.position.z;
  player.position.x = r.x;
  player.position.z = r.z;
  if (!free) {
    camera.position.x += dx;
    camera.position.z += dz;
  }
  const along = Math.atan2(r.ux, r.uz) + Math.PI; // nose along a -> b
  const back = along + Math.PI;
  heading = Math.cos(along - heading) >= Math.cos(back - heading) ? along : back;
}
let loadingSince = 0;

// Search every named place in Pune (offline index from tools/build-places.mjs).
const searchEl = document.getElementById('search'), qEl = document.getElementById('q'), resultsEl = document.getElementById('results');
let placesIndex = null, placesLoading = null;
const toWorld = (lon, lat) => {
  const t = lonLatToTile(lon, lat);
  return proj.toWorld(t.x, t.y);
};
function loadPlaces() {
  placesLoading ??= fetch(`${import.meta.env.BASE_URL}places.json`).then((r) => r.json()).then((list) => {
    for (const p of list) {
      p.key = squash(p.n);
      [p.x, p.z] = toWorld(p.lon, p.lat);
    }
    placesIndex = list;
  });
  return placesLoading;
}
// Cities and towns across India and Maharashtra's villages (tools/build-india-places.mjs), offline.
let indiaIndex = null, indiaLoading = null;
function loadIndia() {
  indiaLoading ??= fetch(`${import.meta.env.BASE_URL}india.json`).then((r) => r.json()).then(({ states, districts, kinds, places }) => {
    // Other spellings join the key ("vite|vita"), so either finds it; '|' never matches a letter.
    indiaIndex = places.map(([n, lat, lon, k, st, d, alts = []]) => {
      const [x, z] = toWorld(lon, lat);
      const keys = [n, ...alts].map(squash);
      const where = [districts[d]?.replace(/ Division$/, ''), states[st]].filter((v, i, a) => v && a.indexOf(v) === i).join(', ');
      return { n, lat, lon, k: kinds[k], rank: k, where, alts, keys, key: keys.join('|'), x, z };
    });
  }).catch(() => {});
  return indiaLoading;
}
document.getElementById('searchOpen').onclick = async () => {
  openSheet(searchEl);
  qEl.value = '';
  showResults();
  setTimeout(() => qEl.focus(), 60); // after the sheet starts moving, so phones open the keyboard
  if (!placesIndex || !indiaIndex) {
    await Promise.all([loadPlaces(), loadIndia()]);
    showResults(); // the user may have typed while the index was loading
  }
};
// Search once typing pauses: matching with typos runs over every name in Pune.
let searchTimer = 0;
qEl.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(showResults, 120);
});
qEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') resultsEl.querySelector('.result')?.click(); });
const KIND_ICON = [
  [/^(city|town|suburb|neighbourhood|village|hamlet|quarter)$/, 'area'], [/street/, 'street'],
  [/cafe|coffee|tea/, 'cafe'], [/restaurant|fast_food|food|bakery|ice_cream|bar|pub/, 'food'],
  [/hospital|clinic|doctor|pharmacy|dentist/, 'hospital'], [/bus|rail|station|transit/, 'bus'],
  [/bank|atm/, 'bank'], [/hindu|temple|place_of_worship|christian|muslim|jain|buddhist|sikh/, 'temple'],
  [/park|garden|playground|pitch|stadium/, 'park'], [/school|college|university|library/, 'school'],
  [/water|river|lake/, 'water'], [/airport/, 'plane'], [/clothes|shop|mall|supermarket|marketplace/, 'shop'],
];
const iconFor = (kind) => (KIND_ICON.find(([re]) => re.test(kind)) ?? [null, 'pin'])[1];
function resultRow(icon, title, kind, go) {
  const row = document.createElement('button');
  row.className = 'result';
  row.innerHTML = '<span class="ico"></span><span><div class="t"></div><div class="k"></div></span>';
  row.querySelector('.ico').innerHTML = iconOf(icon);
  row.querySelector('.t').textContent = title;
  row.querySelector('.k').textContent = kind;
  row.onclick = () => {
    closeSheet(searchEl);
    go();
  };
  return row;
}
// A search result: the map moves there and the place card opens. Remembered as a recent search.
const goToLonLat = (lon, lat, name, kind = 'place', icon = 'pin') => {
  const t = lonLatToTile(lon, lat);
  const [x, z] = proj.toWorld(t.x, t.y);
  recent.add({ name, kind, icon, lon, lat });
  setFree(true);
  controls.stop();
  const d = new Vec3(x - controls.target.x, 0, z - controls.target.z);
  controls.shift(d);
  openPlace({ x, z, name, kind, icon });
};
const kept = (p) => () => goToLonLat(p.lon, p.lat, p.name, p.kind, p.icon);
function groupTitle(text) {
  const head = document.createElement('div');
  head.className = 'group-title';
  head.textContent = text;
  resultsEl.appendChild(head);
}
function chip(label, onclick, iconName) {
  const b = document.createElement('button');
  b.className = 'chip';
  if (iconName) withIcon(b, iconName, label);
  else b.textContent = label;
  b.onclick = onclick;
  return b;
}
function showResults() {
  const q = squash(qEl.value);
  resultsEl.innerHTML = '';
  if (q.length < 2) {
    // Nothing typed yet: categories, saved places, recent searches, favourites.
    groupTitle('Find nearby');
    const cats = document.createElement('div');
    cats.className = 'search-cats';
    for (const c of CATEGORIES) cats.appendChild(chip(c.label, () => showCategory(c), c.icon));
    resultsEl.appendChild(cats);
    const keptPlaces = saved.list();
    if (keptPlaces.length) groupTitle('Saved');
    for (const p of keptPlaces) resultsEl.appendChild(resultRow('star', p.name, p.kind, kept(p)));
    const often = spots(rides.list()).slice(0, 5);
    if (often.length) groupTitle('Places you often stop');
    for (const p of often) resultsEl.appendChild(resultRow('repeat', p.name, `${p.visits} visits · last ${dateAt(p.last, { day: 'numeric', month: 'short' })}`, kept({ ...p, kind: 'spot', icon: 'repeat' })));
    const last = recent.list();
    if (last.length) groupTitle('Recent');
    for (const p of last) resultsEl.appendChild(resultRow(p.icon ?? 'clock', p.name, p.kind, kept(p)));
    return;
  }
  if (!placesIndex) return;
  const near = { x: controls.target.x, z: controls.target.z };
  // Matches that hold what was typed, Pune's first; close spellings only when nothing does.
  const sure = (p) => p.key.includes(q);
  const pune = findPlaces(placesIndex, q, 40, near);
  // Across India: the exact name first, then cities before towns before villages.
  const india = indiaIndex ? findPlaces(indiaIndex, q, 60, near).map((p, i) => [p, i])
    .sort(([a, i], [b, j]) => b.keys.includes(q) - a.keys.includes(q) || a.rank - b.rank || i - j).map(([p]) => p) : [];
  const punePlace = (p) => resultRow(iconFor(p.k), p.n, p.k.replace(/_/g, ' '), () => goToLonLat(p.lon, p.lat, p.n, p.k.replace(/_/g, ' '), iconFor(p.k)));
  // Named as typed when that is one of its spellings: "Vita (Vite)".
  const indiaPlace = (p) => {
    const alt = p.alts.find((a) => squash(a).includes(q) && !squash(p.n).includes(q));
    const name = alt ? `${alt} (${p.n})` : p.n, kind = `${p.k} · ${p.where}`;
    return resultRow('area', name, kind, () => goToLonLat(p.lon, p.lat, alt ?? p.n, kind, 'area'));
  };
  // A town named exactly what was typed beats a Pune shop that only has it in its name ("Vita"
  // before "VitaLife Clinic"), unless a Pune place has that exact name too.
  const exact = pune.some((p) => p.key === q) ? [] : india.filter((p) => p.keys.includes(q)).slice(0, 3);
  const puneSure = pune.filter(sure), indiaSure = india.filter((p) => sure(p) && !exact.includes(p)).slice(0, 12);
  for (const p of exact) resultsEl.appendChild(indiaPlace(p));
  if (exact.length && puneSure.length) groupTitle('In Pune');
  for (const p of puneSure) resultsEl.appendChild(punePlace(p));
  if (indiaSure.length) groupTitle(puneSure.length || exact.length ? 'Across India' : 'Towns and villages in India');
  for (const p of indiaSure) resultsEl.appendChild(indiaPlace(p));
  if (!puneSure.length && !indiaSure.length) {
    const close = [...india.filter((p) => !sure(p)).slice(0, 4).map(indiaPlace), ...pune.filter((p) => !sure(p)).slice(0, 4).map(punePlace)];
    if (close.length) groupTitle(`Did you mean`);
    for (const row of close) resultsEl.appendChild(row);
    if (!close.length && !online.on) resultsEl.insertAdjacentHTML('beforeend', '<div class="empty">No places found. Try a shorter name, or turn on Online map in Settings to search everywhere.</div>');
  }
  // Online, only when asked: what's typed goes to Photon (OpenStreetMap search), nothing else.
  if (online.on) {
    const typed = qEl.value.trim();
    const row = resultRow('search', `Search online for “${typed}”`, 'Shops, addresses and places anywhere · sends what you typed', () => {});
    row.onclick = () => searchOnline(typed, row);
    resultsEl.appendChild(row);
  }
}
const PHOTON = 'https://photon.komoot.io/api/';
async function searchOnline(text, row) {
  row.querySelector('.k').textContent = 'Searching…';
  try {
    // Kept to India by a fixed box (never where you are), so a name finds the Indian place.
    const ask = async (t) => (await (await fetch(`${PHOTON}?q=${encodeURIComponent(t)}&limit=10&lang=en&bbox=${INDIA.join(',')}`)).json()).features ?? [];
    let features = await ask(text);
    // Indian names are spelt many ways; the online search forgives less than ours. Nothing found:
    // once more with doubled letters single ("Kaas" -> "Kas").
    const simpler = text.replace(/([a-z])\1+/gi, '$1');
    if (!features.length && simpler !== text) features = await ask(simpler);
    if (qEl.value.trim() !== text) return; // typed on meanwhile
    const head = document.createElement('div');
    head.className = 'group-title';
    head.textContent = features.length ? 'Online results' : 'Nothing found online';
    row.replaceWith(head);
    let at = head;
    for (const f of features) {
      const p = f.properties, [lon, lat] = f.geometry.coordinates;
      const where = [p.city ?? p.county, p.state, p.country !== 'India' ? p.country : null].filter((v) => v && v !== p.name).join(', ');
      const kind = (p.osm_value ?? 'place').replace(/_/g, ' ');
      const name = p.name ?? p.street ?? text;
      const el = resultRow(iconFor(p.osm_value ?? ''), name, where ? `${kind} · ${where}` : kind, () => goToLonLat(lon, lat, name, kind, iconFor(p.osm_value ?? '')));
      at.after(el);
      at = el;
    }
  } catch {
    row.querySelector('.k').textContent = 'Couldn’t reach the search: check the connection';
  }
}
// The nearest places of a kind to the middle of the map, with how far each is.
function showCategory(c) {
  resultsEl.innerHTML = '';
  if (!placesIndex) return;
  groupTitle(`${c.label} near the middle of the map`);
  for (const [d, p] of nearestOf(placesIndex, c, controls.target.x, controls.target.z)) {
    const kind = p.k.replace(/_/g, ' ');
    resultsEl.appendChild(resultRow(c.icon, p.n, `${kind} · ${km(d)}`, () => goToLonLat(p.lon, p.lat, p.n, kind, c.icon)));
  }
}

// ---------- input ----------
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') for (const el of document.querySelectorAll('.layer')) closeSheet(el);
});

// The online map (Settings → Online map, onlinemap.js): off by default. On, the 2D map reaches
// past Pune to the whole world; saved areas and tiles already seen work offline.
const btnOnline = document.getElementById('btnOnline'), btnOnlineLive = document.getElementById('btnOnlineLive');
const btnSaveArea = document.getElementById('btnSaveArea'), btnSaveIndia = document.getElementById('btnSaveIndia');
const mb = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))} KB` : `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`);
// redraw: the online map's settings or saved areas changed (not just its counts), so the 2D map
// looks again where it had nothing. Redrawing on every tile seen made the map flicker zoomed out.
function showOnline(redraw = true) {
  const s = online.stats;
  press(btnOnline, online.on);
  press(btnOnlineLive, online.live);
  document.getElementById('onlineMore').hidden = !online.on;
  const parts = [];
  if (s.areas.length) parts.push(`${s.areas.map((a) => a.name).join(', ')} · ${mb(s.savedBytes)}`);
  if (s.live) parts.push(`${mb(s.liveBytes)} seen while looking around`);
  document.getElementById('savedNote').textContent = parts.join(' · ') || 'Nothing saved yet';
  controls.maxDistance = online.on ? MAX_2D_WORLD : MAX_2D;
  if (redraw) map2d.refreshOnline();
}
online.onChange(showOnline);
addEventListener('online', () => map2d.refreshOnline()); // look again where there was nothing
btnOnline.onclick = () => online.set({ on: !online.on });
btnOnlineLive.onclick = () => online.set({ live: !online.live });
// Save a box of map at every zoom (as deep as fits): shows its progress on the button.
async function saveMapArea(btn, name, box) {
  btn.setAttribute('aria-busy', 'true'); // a turning ring beside the %, and no second tap
  try {
    await saveArea(name, box, (done, total) => { btn.textContent = `${Math.floor((done / total) * 100)}%`; });
    toast(`Saved ${name} for offline use`);
  } catch {
    toast('Couldn’t save the map: check the connection');
  }
  btn.textContent = 'Save';
  btn.removeAttribute('aria-busy');
}
btnSaveArea.onclick = () => {
  const ll = [[0, 0], [innerWidth, 0], [0, innerHeight], [innerWidth, innerHeight]].map(([x, y]) => proj.toLonLat(...map2d.toWorld(x, y)));
  const lons = ll.map((p) => p[0]), lats = ll.map((p) => p[1]);
  const [lon, lat] = proj.toLonLat(controls.target.x, controls.target.z);
  saveMapArea(btnSaveArea, `Area near ${lat.toFixed(2)}, ${lon.toFixed(2)}`, [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)]);
};
btnSaveIndia.onclick = () => saveMapArea(btnSaveIndia, 'India', INDIA);
{
  const btnClear = document.getElementById('btnClearMap');
  btnClear.onclick = async () => {
    await clearSaved();
    toast('Saved map cleared');
  };
}

// ---------- modes: Map, and GPS (you follow your real position) ----------
const router = new Router(proj);
const gps = new Gps(proj);
// The ride so far behind you, a point every few metres.
const trail = {
  pts: [],
  add(x, z) {
    const last = this.pts[this.pts.length - 1];
    if (!last || Math.hypot(x - last[0], z - last[1]) >= 4) this.pts.push([x, z]);
  },
  clear() { this.pts = []; },
};
let shownTrack = null; // a past ride drawn on the map, in world metres
let pin = null; // { x, z }: a searched place or a dropped pin
let roadsOn = true;
try { roadsOn = localStorage.getItem('cityexplorar:roadsLayer') !== 'off'; } catch {}
// Streets you've ridden (Map layers).
const btnRoads = document.getElementById('btnRoads');
press(btnRoads, roadsOn);
btnRoads.onclick = () => {
  roadsOn = !roadsOn;
  press(btnRoads, roadsOn);
  try { localStorage.setItem('cityexplorar:roadsLayer', roadsOn ? 'on' : 'off'); } catch {}
};

const roadSnap = new RoadSnap(router);
// Ride lines laid onto the roads for drawing (the ride being recorded, past rides, a ride shown).
// The ride being recorded also paints the roads it has gone along so far, as each fit comes back
// (dated by its start, so the paint isn't redone each time); a finished ride is painted in
// paintRide.
const fitted = new FittedLines(router, (id, pieces) => {
  if (pieces && id === recorder.ride?.id) progress.paint(pieces, recorder.ride.start, null, recorder.kind === 'walk');
});
const navEl = document.getElementById('nav'), navTitle = document.getElementById('navTitle');
const navSub = document.getElementById('navSub');
let mode = 'map'; // map | gps
let hadFix = false;

// A ride is recorded when you choose to (tracking.js: the Track button, or Yes when GPS mode asks),
// from the GPS readings themselves (trips.js).
const recorder = new Recorder(proj);
// Count a ride's squares as explored (New ground, km², on its page), all along it: with the screen off none were.
const exploreRide = (r) => {
  for (const [lon, lat] of r.pts) exploreAround(...toWorld(lon, lat));
  return explored.size;
};
// Trips recorded by themselves wait here, newest first, until you mark them on Home.
let trips = [];
async function loadTrips() {
  const list = (await autoTrips()).trips;
  trips = list.flatMap((t) => {
    const rec = readTrip(proj, toWorld, t);
    if (!rec && !t.live) deleteAutoTrip(t.id);
    return rec ? [rec] : [];
  }).sort((a, b) => b.live - a.live || b.ride.start - a.ride.start); // the one going on first
  if (!homeEl.hidden) drawHome();
  reviewNext();
}
// A finished trip opens on the map, drawn where it went, to keep or delete (the chip under it).
// Closed with ×, it waits on Home instead.
let reviewing = null;
const passed = new Set();
function reviewNext() {
  if (reviewing || recorder.recording || replay) return;
  const rec = trips.find((t) => !t.live && !passed.has(t.ride.id));
  if (!rec) return;
  reviewing = rec;
  openTab('map');
  showRide(rec.ride);
  setText(document.getElementById('trackText'), 'Was this a ride?');
  setText(document.getElementById('trackSub'), `${dateAt(rec.ride.start, { weekday: 'short' })} ${clockAt(rec.ride.start)} · ${km(rec.ride.dist)}`);
  trackChip.classList.add('review');
  document.getElementById('trackDrop').hidden = document.getElementById('trackKeep').hidden = false;
}
async function endTrip(rec, keep) {
  const { id } = rec.ride;
  if (reviewing === rec) hideRide();
  trips = trips.filter((t) => t !== rec);
  if (rec.live && keep) { // finished now: read up to the last reading, its slow end trimmed
    const now = (await autoTrips()).trips.find((t) => t.id === id);
    rec = now && readTrip(proj, toWorld, { ...now, live: false });
  }
  deleteAutoTrip(id);
  drawHome();
  if (!keep || !rec) return reviewNext();
  rec.ride.explored0 = explored.size;
  const ride = rec.stop(exploreRide);
  if (ride) {
    paintRide(ride);
    openRide(ride);
  }
}
loadTrips();
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadTrips(); });
// Last night's sleep, guessed from the screen's times (sleep.js), whenever Kaizen comes back.
const sleepNow = () => refreshSleep().then((ok) => {
  todayOptions.sleepAllowed = ok;
  if (!homeEl.hidden) drawHome();
  if (!todayEl.hidden) renderHealth(document.getElementById('todayBody'), fitness, todayOptions);
});
sleepNow();
document.addEventListener('visibilitychange', () => { if (!document.hidden) sleepNow(); });
// A ride the app was closed during: the phone kept recording it, so it carries on from here, or is
// finished and kept if it was finished from the notification meanwhile.
liveRide().then(({ fixes, on }) => {
  if (recorder.reopen(readFixes(fixes, toWorld), on)) needGps();
  else if (recorder.recording) recorder.stop(exploreRide);
});
// The GPS runs while GPS mode is on or a ride is being recorded (in any mode); with Kaizen away,
// only for a recording (see visibilitychange below).
function needGps() {
  if (gps.status === 'off') gps.start(player.position.x, player.position.z);
  router.load().then(buildProgress).catch((err) => console.warn('road graph unavailable', err));
}
let finishingRide = false;
async function finishRide() {
  if (finishingRide || !recorder.recording) return;
  if (recorder.kind === 'ride' && inApp) {
    finishingRide = true;
    const ride = recorder.ride;
    try {
      const { fixes } = await rideSnapshot();
      if (ride !== recorder.ride) return;
      recorder.recoverRide(readFixes(fixes, toWorld));
    } catch {
      toast("Couldn't read the phone's recording. Tap Finish to retry.");
      return;
    } finally {
      finishingRide = false;
    }
  }
  if (recorder.tooShort) return askEndRecording();
  const wasDone = fitness.done;
  const ride = recorder.stop(exploreRide);
  if (mode !== 'gps') gps.stop();
  if (ride) {
    paintRide(ride);
    if (ride.kind === 'walk') fitness.learnStride(ride);
    openRide(ride);
    const fresh = ride.summary?.newStreets;
    moment(ride.kind === 'walk' ? 'Walk saved' : 'Ride saved', `${km(ride.dist)}${fresh ? ` · ${fresh} new ${fresh === 1 ? 'street' : 'streets'}` : ''}`);
    walksChanged();
    if (fitness.done && !wasDone) moment('Goal done', `${fitness.goalKm} km on foot today`);
  }
}
// A finished ride paints the roads it went along, laid onto the roads, once. Without the road
// graph yet it is painted when the progress is built (buildProgress).
function paintRide(r) {
  away.add(r, inPuneLonLat);
  if (!progress.ready) return;
  fitted.fit(r.id, r.pts.map(([lon, lat]) => toWorld(lon, lat)), r.gaps, r.kind === 'walk').then(() => {
    const pieces = fitted.pieces(r.id);
    if (pieces) progress.paint(pieces, r.end, r.id, r.kind === 'walk');
  });
}
const tracking = new Tracking(recorder, {
  needGps,
  explored: () => explored.size,
  finish: finishRide,
  // This week on the bottom card: km of the goal, ride days, and new streets in red.
  week: () => {
    const { days, km: dist, streets } = weekGoals(rides.list());
    return {
      km: `${dist.toFixed(1)} of ${GOALS.km} km`,
      sub: `${days} of ${GOALS.days} ride days`,
      fresh: streets ? `${streets} new street${streets === 1 ? '' : 's'}` : '',
    };
  },
  speed: () => (gps.status === 'ok' && gps.fix ? Math.max(0, gps.speed || 0) * 3.6 : null),
  // Riding/Walking: the view goes to you and turns with you, so the way ahead is always up the screen.
  started: (kind) => {
    // A trip the phone was recording by itself becomes this ride's start, not a ride of its own.
    if (kind === 'ride') takeAutoTrip().then((text) => { if (text) { recorder.adopt(readFixes(text, toWorld)); loadTrips(); } });
    goHome();
    setHeadingUp(true);
    recorder.stride = fitness.strideM;
  },
  km: (m) => km(m),
  minutes: (s) => minutes(s),
  toast: (t) => toast(t),
});
// The bottom card: swipe it down (or tap the handle) and it slides away but for a strip with the
// week's km or the recording; swipe up or tap the strip to bring it back. Kept between visits. The
// buttons and the scale ride on its top edge.
{
  const card = document.getElementById('mapCard'), handle = document.getElementById('mcHandle');
  const PEEK = 48, KEY = 'cityexplorar:mapCardDown';
  const fit = () => document.documentElement.style.setProperty('--map-card', `${card.classList.contains('down') ? PEEK : card.offsetHeight}px`);
  const slide = (down) => {
    card.classList.toggle('down', down);
    handle.setAttribute('aria-expanded', String(!down));
    handle.setAttribute('aria-label', down ? 'Show this card' : 'Hide this card');
    try { localStorage.setItem(KEY, down ? '1' : ''); } catch {}
    fit();
  };
  try { if (localStorage.getItem(KEY)) slide(true); } catch {}
  new ResizeObserver(fit).observe(card);
  let y0 = null;
  card.addEventListener('pointerdown', (e) => { y0 = e.clientY; });
  card.addEventListener('pointerup', (e) => {
    if (y0 == null) return;
    const dy = e.clientY - y0, down = card.classList.contains('down');
    y0 = null;
    if (dy > 24 && !down) slide(true);
    else if (dy < -24 && down) slide(false);
    else if (Math.abs(dy) < 8 && (down || handle.contains(e.target))) slide(!down); // a tap on the strip or the handle
  });
  handle.onclick = (e) => { if (!e.detail) slide(!card.classList.contains('down')); }; // the keyboard
}
gps.onFix = (f) => {
  recorder.add(f);
  tracking.onFix(f, mode === 'gps');
  tracking.render(); // keeps the notification's numbers fresh with the screen off (at most every 15 s)
  fitRecorded(); // lays the ride onto the roads as it grows, which paints the roads ridden
};

// How much of each area's roads you have ridden (areas.js), once the road graph is in.
const progress = new AreaProgress();
const buildProgress = () => {
  return areaNames.ready
    .then(() => progress.build(router, areaNames.areas))
    .then(async () => {
      // Saved rides not painted yet (one finished before the road graph was in, or every ride the
      // first time: the roads saved before were snapped reading by reading, stubs and gaps and
      // all, so they are cleared and painted afresh). Dated by when each ride ended.
      if (!progress.painted) progress.clear();
      const sorting = !progress.walkedKnown; // walks first, so the rides then claim what they share
      for (const r of [...rides.list()].sort((a, b) => (b.kind === 'walk') - (a.kind === 'walk'))) {
        if (!r.pts || (progress.painted.has(r.id) && !sorting)) continue; // old trips keep no track
        const { pieces } = await router.ask('matchTrack', r.pts.map(([lon, lat]) => toWorld(lon, lat)), r.gaps ?? [], true, r.kind === 'walk');
        progress.paint(pieces, r.end, r.id, r.kind === 'walk', sorting);
      }
      progress.walkedKnown = true;
      progress.save();
    })
    .catch((err) => console.warn('area progress unavailable', err));
};
const toastEl = document.getElementById('toast');
let toastTimer = 0;
function toast(text) {
  setText(toastEl, text);
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, 5000);
}
homePic.note = toast;
// A moment worth marking (a goal met, a badge, a ride saved): a card that drops in for two seconds
// with the 'done' feel. Several at once take turns.
const momentEl = document.getElementById('moment'), moments = [];
function moment(title, text) {
  moments.push([title, text]);
  if (moments.length > 1) return;
  const next = () => {
    if (!moments.length) { momentEl.hidden = true; return; }
    momentEl.replaceChildren(Object.assign(document.createElement('b'), { textContent: moments[0][0] }), Object.assign(document.createElement('span'), { textContent: moments[0][1] }));
    momentEl.hidden = false;
    momentEl.style.animation = 'none';
    void momentEl.offsetWidth;
    momentEl.style.animation = '';
    feel('done');
    setTimeout(() => { moments.shift(); next(); }, 2400);
  };
  next();
}
// A street you've never ridden before, once you've been on it for a bit: a note and a short buzz.
let knownStreets = new Set(), newOnThisRide = new Set(), street = { name: null, run: 0, check: 0 };
function watchStreets(x, z, step) {
  if (!recorder.ride) return;
  street.check += step;
  if (street.check < 10) {
    if (street.name) street.run += step;
    return;
  }
  street.check = 0;
  const name = streetNameAt(x, z, -Math.sin(heading), -Math.cos(heading));
  if (name !== street.name) street = { name, run: 0, check: 0 };
  else street.run += 10;
  if (name && street.run >= 60 && !knownStreets.has(name) && !newOnThisRide.has(name)) {
    newOnThisRide.add(name);
    toast(`New street · ${name}`);
    feel('click');
  }
}

function setMode(m) {
  const was = mode;
  mode = m;
  navEl.hidden = m !== 'gps';
  if (m === 'gps') {
    hadFix = false;
    roadSnap.reset();
    lastRoad = null;
    stopReplay();
    trail.clear();
    knownStreets = everStreets();
    newOnThisRide = new Set();
    needGps();
    tracking.gpsStarted(); // "Record this ride?" (unless one is already being recorded)
    goHome();
  } else if (was === 'gps') {
    // A ride being recorded carries on (the pill shows it); only its Finish ends it.
    if (!recorder.recording) gps.stop();
    tracking.gpsStopped();
    trail.clear(); // the ride sheet can draw it again (Show on map)
  }
  try { localStorage.setItem('cityexplorar:mode', m); } catch {}
  syncAwake();
  updateNavCard();
}

// The layers button at the end of the search bar opens a small card with the map's layers; a tap
// anywhere else closes it.
const btnLayers = document.getElementById('btnLayers'), layersEl = document.getElementById('layers');
const layersScrim = document.getElementById('layersScrim');
function showLayers(on) {
  layersEl.hidden = layersScrim.hidden = !on;
  btnLayers.setAttribute('aria-expanded', String(on));
  if (!on) return;
  const n = rides.list().reduce((t, r) => t + (r.summary?.newStreets ?? 0), 0);
  setText(document.getElementById('layersSub'), `${n} street${n === 1 ? '' : 's'} so far · this week's in red`);
}
document.getElementById('layersDone').onclick = () => showLayers(false);
btnLayers.onclick = () => showLayers(layersEl.hidden);
addEventListener('pointerdown', (e) => {
  if (!layersEl.hidden && !layersEl.contains(e.target) && !btnLayers.contains(e.target)) showLayers(false);
}, { capture: true });

// Fit a line in the view, flat and facing north.
function showWholeRoute(pts) {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of pts) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
  setFree(true);
  controls.stop();
  const aspect = innerWidth / innerHeight;
  const span = Math.max(x1 - x0, (z1 - z0) * aspect, 120);
  controls.shift(new Vec3((x0 + x1) / 2 - controls.target.x, 0, (z0 + z1) / 2 - controls.target.z));
  controls.sph.radius = (span * 1.35) / (2 * Math.tan(degToRad(28) / 2)) / aspect;
  controls.sph.theta = 0;
  controls.sph.phi = 0.001;
  controls.write();
}
// The screen stays on while you could be riding: in GPS mode or with a ride being recorded.
let awake = false;
function syncAwake() {
  const want = mode === 'gps' || recorder.recording;
  if (want !== awake) keepAwake((awake = want));
  tracking.render();
}
setInterval(syncAwake, 2000); // catches a recording started or finished from the notification

// Stopping a recording that's too short to save: Discard (two taps) or carry on.
const endRec = document.getElementById('endRec'), endDiscard = document.getElementById('endRecDiscard');
function askEndRecording() {
  endDiscard.textContent = 'Discard';
  endRec.hidden = false;
}
endDiscard.onclick = () => {
  if (endDiscard.textContent === 'Discard') {
    endDiscard.textContent = 'Tap to confirm';
    return;
  }
  endRec.hidden = true;
  recorder.discard();
  if (mode !== 'gps') gps.stop();
  toast('Recording discarded');
};
document.getElementById('endRecKeep').onclick = () => {
  endRec.hidden = true;
};
let locationAsked = false; // sent to the phone's settings: look again on the way back
document.getElementById('navStart').onclick = () => {
  if (gps.status === 'denied') {
    locationAsked = true;
    fitness.openAppSettings();
  } else if (gps.status === 'unavailable') {
    gps.stop();
    needGps();
    updateNavCard();
  }
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !locationAsked) return;
  locationAsked = false;
  gps.stop();
  needGps();
  updateNavCard();
});

// The street at (x, z) running along (ux, uz), from the loaded tiles' named streets, or null.
const streetNameAt = (x, z, ux, uz) => streetAt(tiles.ready(), x, z, ux, uz);

// ---------- rides: summed up in a sheet, and drawn on the map on request ----------
const rideEl = document.getElementById('ride'), rideBody = document.getElementById('rideBody');
const trackChip = document.getElementById('trackChip');
const rideTiles = new TileStore(proj); // the ride's own tiles, for street names; let go afterwards
let shownRide = null, trackRide = null;
function loadRideTiles(list) {
  return new Promise((done) => {
    const check = () => list.every(([x, y]) => rideTiles.get(x, y)?.status !== 'loading') && done();
    rideTiles.onLoad = check;
    for (const [x, y] of list) rideTiles.request(x, y);
    check();
  });
}
const NOT_NEAR = /^(city|town|suburb|neighbourhood|village|hamlet|quarter|street)$/;
// The name of a place within 60 m of (x, z), if any (shops, temples, cafés; not areas or streets).
function placeNear(x, z) {
  let best = null, bestD = 60;
  for (const p of placesIndex ?? []) {
    if (NOT_NEAR.test(p.k)) continue;
    const d = Math.hypot(p.x - x, p.z - z);
    if (d < bestD) { bestD = d; best = p.n; }
  }
  return best;
}
let removeRideMap;
async function openRide(r) {
  removeRideMap?.(); removeRideMap = null;
  shownRide = r;
  setText(document.getElementById('rideTitle'), rideName(r));
  openSheet(rideEl);
  if (!r.summary) {
    rideBody.innerHTML = '<div class="empty">Adding up your ride…</div>';
    try {
      await Promise.all([loadPlaces(), loadRideTiles(tilesOf(r))]);
      r.summary = summarize(r, {
        toWorld,
        areaAt: (x, z) => areaNames.at(x, z),
        streetAt(x, z, ux, uz) {
          const [tx, ty] = proj.worldToTile(x, z), tile = rideTiles.get(Math.floor(tx), Math.floor(ty))?.data;
          return tile ? streetAt([tile], x, z, ux, uz) : null;
        },
        placeNear,
      });
    } catch (err) {
      console.error(err);
      if (shownRide === r) rideBody.innerHTML = '<div class="empty">This ride couldn\'t be added up.</div>';
      return;
    } finally {
      rideTiles.prune(new Set());
    }
    rides.put(r); // worked out once, then kept with the ride
    walksChanged();
    if (shownRide !== r) return;
  }
  renderRide(rideBody, r, r.summary, {
    km,
    minutes,
    toWorld,
    mountMap(host) {
      removeRideMap = rideMap(host,r,{ router,toWorld,toLonLat:(x,z)=>proj.toLonLat(x,z),
        save(repairs) { r.repairs = repairs; rides.put(r); if (trackRide === r) shownTrack = displayTrack(r); }
      });
    },
    progress: (name) => progress.get(name),
    onMap: () => showRide(r),
    // Not while recording: the marker can't be in two places.
    onReplay: recorder.recording ? null : () => {
      const wasGps = mode === 'gps';
      if (wasGps) setMode('map');
      startReplay(r);
      replayFromGps = wasGps;
    },
    onShare: () => shareRide(r),
    onSpot(lon, lat, name) {
      const [x, z] = toWorld(lon, lat);
      showRide(r, false);
      setFree(true);
      controls.stop();
      controls.shift(new Vec3(x - controls.target.x, 0, z - controls.target.z));
      openPlace({ x, z, name, kind: 'stop', icon: 'pause' });
    },
    onRename(name) {
      r.name = name || undefined;
      rides.put(r);
      setText(document.getElementById('rideTitle'), rideName(r));
    },
    onSwitchKind(newKind) {
      rides.setKind(r.id, newKind);
      r.kind = newKind;
      if (r.summary) r.summary.kind = newKind;
      setText(document.getElementById('rideTitle'), rideName(r));
      openRide(r);
      walksChanged();
    },
    onDelete() {
      rides.remove(r.id);
      sheetBack(rideEl);
      if (trackRide === r) hideRide();
      walksChanged();
    },
  });
}
// Draw a ride on the map (fit: frame all of it), with a chip to bring the sheet back or hide it.
function displayTrack(r) {
  return routeParts(r).flatMap(({line}, part) => line.map(([lon,lat],i) => {
    const p = toWorld(lon,lat);
    if (part && !i) p.breakBefore = true;
    return p;
  }));
}
function showRide(r, fit = true) {
  if (!r.pts) { closeSheet(rideEl); return; } // an old trip: its route isn't kept
  const pts = displayTrack(r);
  shownTrack = pts;
  if (routeParts(r).length === 1 && !r.repairs?.length) {
    fitted.fit(r.id, pts, [], r.kind === 'walk').then(line => { if (trackRide === r && !r.repairs?.length) shownTrack = line; });
  }
  trackRide = r;
  closeSheet(rideEl);
  if (fit) showWholeRoute(pts);
  // Which ride this is: several share a name ("Night ride"), so its day and start time under it.
  setText(document.getElementById('trackText'), `${rideName(r)} · ${km(r.dist)}`);
  setText(document.getElementById('trackSub'), `${dateAt(r.start, { weekday: 'short', day: 'numeric', month: 'short' })}, ${clockAt(r.start)}`);
  trackChip.hidden = false;
}
function hideRide() {
  stopReplay();
  shownTrack = null;
  trackRide = null;
  fitted.keepOnly(new Set([recorder.ride?.id])); // forget the shown ride's line
  trackChip.hidden = true;
  if (reviewing) passed.add(reviewing.ride.id);
  reviewing = null;
  trackChip.classList.remove('review');
  document.getElementById('trackDrop').hidden = document.getElementById('trackKeep').hidden = true;
}
// ---------- replay: the marker rides a past ride again on the map, about a minute long ----------
let replay = null; // { pts, along, total, speed, back: { x, z, heading }, endedAt }
let replayAsked = null; // the replay last asked for, until its line is back
let replayFromGps = false; // GPS mode steps aside for a replay and comes back after it
function startReplay(r) {
  stopReplay();
  if (routeParts(r).length > 1 || r.repairs?.length) { rideReplay(r,displayTrack(r)); return; }
  const raw = r.pts.map(([lon, lat]) => toWorld(lon, lat));
  const asked = (replayAsked = {});
  // Along the line laid onto the roads, as the map draws it.
  fitted.fit(r.id, raw, r.gaps, r.kind === 'walk').then((pts) => { if (replayAsked === asked) rideReplay(r, pts); });
}
function rideReplay(r, pts) {
  let total = 0;
  for (let i = 1; i < pts.length; i++) if (!pts[i].breakBefore) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  showRide(r, false);
  replay = { pts, along: 0, total, speed: Math.max(30, total / 60), back: { x: player.position.x, z: player.position.z, heading }, endedAt: null };
  player.position.set(pts[0][0], 0, pts[0][1]);
  goHome();
  setHeadingUp(true);
}
function stopReplay() {
  replayAsked = null;
  if (replay) {
    const { back } = replay;
    replay = null;
    player.position.set(back.x, 0, back.z);
    heading = back.heading;
    setHeadingUp(false);
    goHome();
  }
  if (replayFromGps) {
    replayFromGps = false;
    setMode('gps');
  }
}
function tickReplay(dt, time) {
  const r = replay;
  r.along = Math.min(r.total, r.along + r.speed * dt);
  const [x, z, end] = pointAlong(r.pts, r.along), [ax, az] = pointAlong(r.pts, r.along + 10);
  const dx = x - player.position.x, dz = z - player.position.z;
  player.position.x = x;
  player.position.z = z;
  if (!free) {
    camera.position.x += dx;
    camera.position.z += dz;
  }
  if (Math.hypot(ax - x, az - z) > 1) {
    const d = Math.atan2(ax - x, az - z) + Math.PI - heading; // heading 0 faces -z
    heading += Math.atan2(Math.sin(d), Math.cos(d)) * Math.min(1, dt * 6);
  }
  if (end || r.along >= r.total) r.endedAt ??= time;
  if (r.endedAt != null && time - r.endedAt > 1.5) hideRide(); // a moment at the finish, then back
}
// Share: a picture of the ride, through the phone's share menu, else saved as a file.
async function shareRide(r) {
  const blob = await rideImage(r, r.summary, { km, minutes, toWorld });
  const file = new File([blob], `kaizen-ride-${new Date(r.start).toLocaleDateString('en-CA')}.png`, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: rideName(r) }); } catch {}
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast('Ride picture saved');
}
document.getElementById('trackOpen').onclick = () => (reviewing ? showRide(reviewing.ride) : trackRide && openRide(trackRide));
document.getElementById('trackDrop').onclick = () => reviewing && endTrip(reviewing, false);
document.getElementById('trackKeep').onclick = () => reviewing && endTrip(reviewing, true);
document.getElementById('trackHide').onclick = hideRide;

initTheme();


const btnUiSound = document.getElementById('btnUiSound');
press(btnUiSound, soundOn());
btnUiSound.onclick = () => { setSound(!soundOn()); press(btnUiSound, soundOn()); if (soundOn()) uiSound('pop'); };

// Rides outside Pune as world lines for the map (away.js), rebuilt when one is added.
let awayWorld = { version: -1, lines: [] };
function awayLines() {
  if (mapInfo && awayWorld.version !== away.version) {
    away.backfill(rides.list(), inPuneLonLat);
    awayWorld = {
      version: away.version,
      lines: away.lines().map((l) => ({ ...l, runs: l.runs.map((run) => run.flatMap((v, i) => (i % 2 ? [] : toWorld(v, run[i + 1])))) })),
    };
  }
  return awayWorld;
}
const inPuneLonLat = (lon, lat) => inPune(...toWorld(lon, lat));
// Is the GPS position inside the bundled map of Pune?
function inPune(x, z) {
  const info = mapInfo;
  if (!info) return true;
  const [tx, ty] = proj.worldToTile(x, z);
  return tx >= info.x0 && tx < info.x1 && ty >= info.y0 && ty < info.y1;
}

const ICONS = {
  warn: '<svg viewBox="0 0 24 24"><path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/></svg>',
  locate: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7.5"/></svg>',
};
const navStart = document.getElementById('navStart');
function showCard(kind, icon, title, sub, startLabel) {
  navEl.classList.remove('mini');
  delete navEl.dataset.tuck;
  navEl.classList.toggle('warn', kind === 'warn');
  document.getElementById('navIco').innerHTML = ICONS[icon];
  navTitle.textContent = title;
  navSub.textContent = sub;
  navStart.hidden = !startLabel;
  navEl.classList.toggle('actions', !!startLabel);
  if (startLabel) navStart.textContent = startLabel;
}
const km = (m) => (m < 950 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`);
const minutes = (s) => (s < 60 ? '1 min' : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);


// GPS mode's card: only when something needs you (no permission, no signal, outside the map).
let outsideOpen = false;
navEl.addEventListener('click', () => {
  if (!navEl.dataset.tuck) return;
  outsideOpen = !outsideOpen;
  navEl.classList.toggle('mini', !outsideOpen);
});
new MutationObserver(() => document.body.classList.toggle('nav-card', !navEl.hidden)).observe(navEl, { attributes: true, attributeFilter: ['hidden'] });
function updateNavCard() {
  if (mode !== 'gps') return;
  navEl.hidden = false;
  if (gps.status === 'denied') return showCard('warn', 'warn', 'Turn on your location', 'To record with GPS. Until then, the marker is only your last known spot.', 'Enable location');
  if (gps.status === 'unavailable') return showCard('warn', 'warn', 'No GPS signal', 'Try outdoors, away from tall buildings', 'Try again');
  if (gps.status === 'waiting' || !gps.fix) return showCard('', 'locate', 'Finding you…', 'Waiting for a GPS fix');
  if (!inPune(gps.x, gps.z) && !online.on) {
    showCard('warn', 'warn', 'No map here', 'Rides still record. Turn on Online map in Settings to see the map outside Pune');
    navEl.dataset.tuck = '1'; // a small chip; tap it for the rest
    navEl.classList.toggle('mini', !outsideOpen);
    return;
  }
  navEl.hidden = true;
}

// Your last GPS position, kept (every 10 s at most) so the next launch opens there.
const SPOT_KEY = 'cityexplorar:lastSpot:deccan';
let spotSaved = 0;
function rememberSpot(x, z) {
  const now = performance.now();
  if (now - spotSaved < 10000) return;
  spotSaved = now;
  try { localStorage.setItem(SPOT_KEY, JSON.stringify([Math.round(x), Math.round(z)])); } catch {}
}
// Move you to the GPS position each frame; the camera keeps up while following.
// Riding, the position is snapped to the road being ridden (snap.js) and
// glides along it between readings. Slower than that (walking, or at home) it isn't pulled onto a
// road: the arrow shows where you are, in a park or in your house. Stopped on a ride, it stays on
// the road where it stopped.
const SNAP_SPEED = 2; // m/s: riding
const TRAIL_SPEED = 0.5; // m/s: slower than this, the GPS says you aren't going anywhere
let lastRoad = null;
function rideGps(dt) {
  if (!gps.update(dt)) return;
  if (hadFix && gps.backlog.length) catchUp();
  gps.backlog.length = 0;
  let road = null;
  if (gps.held && lastRoad) road = lastRoad;
  else if (gps.speed >= SNAP_SPEED) road = roadSnap.snap(gps.x, gps.z, gps.heading, gps.fix.time);
  else roadSnap.reset();
  lastRoad = road;
  const x = road ? road.x : gps.x, z = road ? road.z : gps.z;
  if (!hadFix) {
    hadFix = true;
    player.position.set(x, 0, z);
    goHome(); // jump the view to where you really are
    return;
  }
  const dx = x - player.position.x, dz = z - player.position.z;
  rememberSpot(x, z);
  if (road) watchStreets(x, z, Math.hypot(dx, dz));
  player.position.x = x;
  player.position.z = z;
  // Only real travel draws: the first rough position settling onto GPS is the arrow correcting itself.
  if (gps.speed >= TRAIL_SPEED) trail.add(x, z);
  if (!free) {
    camera.position.x += dx;
    camera.position.z += dz;
  }
  if (gps.heading != null) {
    // On a road, face along it (whichever way is closer to the direction of travel).
    let h = gps.heading;
    if (road) {
      const along = Math.atan2(road.ux, road.uz) + Math.PI;
      h = Math.cos(along - h) >= 0 ? along : along + Math.PI;
    }
    heading = h;
  }
  exploreAround(x, z);
}
// Readings that reached the page late, all at once (it was frozen in the background, gps.js):
// ride the stretch they cover, reading by reading, so the trail and the explored squares follow
// the roads ridden instead of one straight jump to where you are now. (The roads-ridden paint
// comes from the recorded ride, trips.js and fitRecorded.)
function catchUp() {
  roadSnap.reset();
  for (const f of gps.backlog) {
    const road = roadSnap.snap(f.x, f.z, null, f.at);
    const x = road ? road.x : f.x, z = road ? road.z : f.z;
    const dx = x - player.position.x, dz = z - player.position.z;
    player.position.x = x;
    player.position.z = z;
    trail.add(x, z);
    if (!free) {
      camera.position.x += dx;
      camera.position.z += dz;
    }
    exploreAround(x, z);
  }
}

controls.onTap = (x, y) => {
  const lab = map2d.labelAt(x, y);
  if (lab) openPlace({ x: lab.x, z: lab.z, name: lab.name, kind: lab.kind, icon: lab.kind === 'area' ? 'area' : 'street' });
  else if (shownPlace) closePlace();
};
// Long-press the map to drop a pin.
controls.onLongPress = (x, y) => {
  if (!map2d.view) return;
  const [wx, wz] = map2d.toWorld(x, y);
  navigator.vibrate?.(15);
  openPlace({ x: wx, z: wz, name: 'Dropped pin', kind: 'pin', icon: 'pin' });
};

// ---------- place card: a searched place or a dropped pin, with Save and Google Maps ----------
const placeCard = document.getElementById('placeCard');
let shownPlace = null;
function openPlace(p) {
  [p.lon, p.lat] = proj.toLonLat(p.x, p.z);
  shownPlace = p;
  showSaved();
  document.getElementById('pcIco').innerHTML = iconOf(p.icon);
  document.getElementById('pcName').textContent = p.name;
  const away = !inPune(p.x, p.z) ? crowFlies(proj.toLonLat(player.position.x, player.position.z), [p.lon, p.lat]) : Math.hypot(p.x - player.position.x, p.z - player.position.z);
  document.getElementById('pcSub').textContent = `${p.kind === 'pin' ? 'Pin' : p.kind} · ${km(away)} from you`;
  withIcon(pcGo, 'share', 'Google Maps');
  placeCard.hidden = false;
  document.body.classList.add('placing');
  pin = { x: p.x, z: p.z };
}
function closePlace() {
  shownPlace = null;
  placeCard.hidden = true;
  document.body.classList.remove('placing');
  pin = null;
}
document.getElementById('pcClose').onclick = closePlace;
// The phone's Back button (MainActivity): the top thing on screen goes first. Returns false when
// there's nothing left to close, and the app steps aside; a recording carries on.
window.__back = () => {
  if (closeFrame() || closeCalendar()) return true;
  const openCard = ['endRec', 'remindRec'].find((id) => !document.getElementById(id).hidden);
  const sheet = document.querySelector('.layer.open:not(#home)'), onHome = homeEl.classList.contains('open');
  if (sheet === todayEl && healthBack()) { /* back to the Health summary */ }
  else if (sheet === meEl && meBack()) { /* back to Me */ }
  else if (sheet === focusEl && focusSettingsBack()) { /* back to the Focus page */ }
  else if (sheet) sheet.querySelector('[data-close]').click();
  else if (!layersEl.hidden) showLayers(false);
  else if (openCard) document.getElementById(openCard).hidden = true;
  else if (shownPlace) closePlace();
  else if (trackRide) hideRide();
  else if (!onHome && !recorder.recording) openHome(); // never over a live session
  else return false;
  return true;
};
// Save keeps the place (listed in Search).
const pcSave = document.getElementById('pcSave');
const keepable = (p) => ({ name: p.name, kind: p.kind, icon: p.icon, lon: p.lon, lat: p.lat });
function showSaved() {
  const s = saved.find(keepable(shownPlace));
  withIcon(pcSave, s ? 'starOn' : 'star', s ? 'Saved' : 'Save');
  pcSave.classList.toggle('on', !!s);
}
pcSave.onclick = () => {
  saved.toggle(keepable(shownPlace));
  showSaved();
};
// Metres between two [lon, lat] along the ground (haversine).
function crowFlies([lon1, lat1], [lon2, lat2]) {
  const r = Math.PI / 180, a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(a));
}
const pcGo = document.getElementById('pcGo');
pcGo.onclick = () => {
  const p = shownPlace;
  closePlace();
  // Only the destination goes in the link; Google Maps finds where you are itself.
  const url = `https://www.google.com/maps/dir/?api=1&destination=${p.lat.toFixed(5)},${p.lon.toFixed(5)}&travelmode=driving`;
  if (inApp) location.href = url; // the app hands web links to the phone (Maps)
  else window.open(url, '_blank', 'noopener');
};


// The app opens in GPS mode. Test runs (?debug) keep the last mode, Map by default, so they never
// ask for location.
let savedMode = 'map';
try { savedMode = localStorage.getItem('cityexplorar:mode') || 'map'; } catch {}
const startMode = new URLSearchParams(location.search).has('debug') ? (savedMode === 'gps' ? 'gps' : 'map') : 'gps';
let introOpen = false; // GPS mode waits until the first-launch cards are read

// Dev hook for PC checks (tools/gesturecheck.mjs): `__city` with ?debug.
if (new URLSearchParams(location.search).has('debug')) {
  window.__city = {
    recorder, progress, router, map2d, trail, gps, rides, openRide, proj, camera, controls, player,
    tracking, setFree, goHome, setMode, roadSnap,
    get replay() { return replay; },
    frame: (t) => frame(t), // step the loop by hand when the page gets no animation frames
  };
}

// ---------- loop ----------
let lastFrameAt = 0;
let hudTimer = 0;

// Writing the same text again still makes the WebView redo layout and paint.
const setText = (el, s) => { if (el.textContent !== s) el.textContent = s; };
// Riding or recording: the street you're on, the way you're heading, in a chip under the search
// bar. Checked 4 times a second; a name stays through a second without one (junctions, short gaps in the map data).
const streetChip = document.getElementById('streetChip'), streetNameEl = document.getElementById('streetName');
let streetShown = null, streetMisses = 0;
function updateStreetChip() {
  const name = mode === 'map' && !recorder.recording ? null : streetNameAt(player.position.x, player.position.z, -Math.sin(heading), -Math.cos(heading));
  if (name) {
    streetShown = name;
    streetMisses = 0;
  } else if ((mode === 'map' && !recorder.recording) || ++streetMisses > 4) streetShown = null;
  if (streetShown) setText(streetNameEl, streetShown);
  streetChip.hidden = !streetShown;
}
// Hidden (screen off, another app in front) there are no frames; in GPS mode a 1 s tick keeps a
// recording going. Otherwise the GPS stops while Kaizen is away, and starts again when it opens.
let hiddenTick = 0, gpsAway = false;
const gpsWhileAway = () => recorder.recording;
function stopGpsAway() {
  clearInterval(hiddenTick);
  gps.stop();
  gpsAway = true;
}
document.addEventListener('visibilitychange', () => {
  clearInterval(hiddenTick);
  if (!document.hidden) {
    if (gpsAway && mode === 'gps') needGps();
    gpsAway = false;
    return;
  }
  if (mode !== 'gps') return;
  if (!gpsWhileAway()) return stopGpsAway();
  hiddenTick = setInterval(() => {
    if (!gpsWhileAway()) return stopGpsAway();
    rideGps(1);
  }, 1000);
});

// ---------- frame pacing ----------
// 60 fps only while the view moves under a finger or glides on; 30 in GPS mode and once the map has
// been still for a second; 10 after half a minute untouched, or stopped in GPS mode.
let lastInput = performance.now(), pointersDown = 0, lastDrawAt = 0;
const touched = (e) => {
  if (e.type === 'pointermove' && !e.buttons) return; // a mouse merely hovering moves nothing
  lastInput = performance.now();
};
for (const ev of ['pointerdown', 'pointermove', 'wheel', 'keydown']) addEventListener(ev, touched, { capture: true, passive: true });
addEventListener('pointerdown', () => pointersDown++, { capture: true });
for (const ev of ['pointerup', 'pointercancel']) addEventListener(ev, () => { pointersDown = Math.max(0, pointersDown - 1); }, { capture: true });
addEventListener('blur', () => { pointersDown = 0; });
const STOPPED_SPEED = 0.5, STOPPED_SECS = 3; // m/s, s
let gpsMovedAt = 0;
function targetFps(now) {
  const active = pointersDown || controls.moving || ui.loading.style.opacity !== '0';
  if (active) lastInput = now;
  const idle = (now - lastInput) / 1000;
  if (mode === 'gps' && (gps.speed || 0) >= STOPPED_SPEED) gpsMovedAt = now;
  const stopped = mode === 'gps' && !active && Math.min(idle, (now - gpsMovedAt) / 1000) >= STOPPED_SECS;
  const fps = stopped ? 10 : mode === 'gps' ? 30 : active || idle < 1 ? 60 : idle < 30 ? 30 : 10;
  return fps;
}

const frame = (now) => {
  const fps = targetFps(now), interval = 1000 / fps;
  if (now - lastDrawAt < interval - 3) return; // not this screen refresh
  lastDrawAt = Math.max(lastDrawAt + interval, now - interval);
  const dt = Math.min((now - (lastFrameAt || now)) / 1000, 0.05);
  lastFrameAt = now;
  const time = now / 1000;
  if (mode === 'gps') rideGps(dt);
  else {
    gps.backlog.length = 0; // only GPS mode rides the late readings (the recorder has them anyway)
    if (replay) tickReplay(dt, time);
    if (gps.fake && recorder.recording) gps.update(dt); // ?fakegps: readings for a ride recorded outside GPS mode
  }
  if (!free) controls.target.copy(player.position);
  if (!free && headingUp) controls.animateTurn(heading, null); // the map turns with you
  controls.update(dt);
  updateCompass();
  updateEdgeArrow();
  loadNearTiles(free ? controls.target : player.position);
  hudTimer -= dt;
  if (hudTimer <= 0) {
    hudTimer = 0.25;
    updateNavCard();
    tracking.render();
    updateScale(controls.getDistance());
    if (replay) setText(document.getElementById('trackText'), `Replaying · ${km(replay.along)} of ${km(replay.total)}`);
    updateStreetChip();
    // Until the map on screen is drawn: keep the splash (if up). At start, Home may be over the map
    // instead, which goes on loading until then.
    if (!mapReady || ui.loading.style.opacity !== '0') {
      ui.loadingBar.style.width = map2d.complete ? '100%' : '22%';
      if (map2d.complete || time - loadingSince > 15) {
        if (!mapReady && (document.querySelector('.layer.page.open'))) stopLoop(); // loaded behind Home: now rest
        mapReady = true;
        router.load().then(() => { if (mode !== 'gps') snapToRoad(); buildProgress(); }).catch((err) => console.warn('road graph unavailable', err));
        ui.loading.style.opacity = '0';
        ui.loading.style.pointerEvents = 'none';
        if (!startShown) {
          startShown = true;
          showStart();
        }
        setTimeout(() => {
          if (ui.loading.style.opacity === '0') ui.loading.style.display = 'none';
        }, 700);
      }
    }
  }
  draw2d();
};

// The tiles around you and the middle of the view stay loaded for the street names.
let tilesKeptAt = 0;
function loadNearTiles(focus) {
  const now = performance.now();
  if (now - tilesKeptAt < 1000) return;
  tilesKeptAt = now;
  const keep = new Set();
  for (const [x, z] of [[player.position.x, player.position.z], [focus.x, focus.z]]) {
    const [a, b] = proj.worldToTile(x - 300, z - 300), [c, d] = proj.worldToTile(x + 300, z + 300);
    for (let tx = Math.floor(a); tx <= Math.floor(c); tx++) {
      for (let ty = Math.floor(b); ty <= Math.floor(d); ty++) {
        keep.add(`${tx}/${ty}`);
        if (!tiles.get(tx, ty)) tiles.request(tx, ty);
      }
    }
  }
  if (tiles.tiles.size > keep.size + 4) tiles.prune(keep);
}
// A ride recorded outside GPS mode (the marker stays put there): its track so far, in world metres,
// grown as points come in.
const recLine = { id: null, pts: [] };
// The ride being recorded, laid onto the roads as it grows: asked after each reading (so it goes
// on in GPS mode too, and paints the roads ridden) and for each 2D frame.
function fitRecorded() {
  const r = recorder.ride;
  if (!r) return null;
  if (recLine.id !== r.id) Object.assign(recLine, { id: r.id, pts: [] });
  for (let i = recLine.pts.length; i < r.pts.length; i++) recLine.pts.push(toWorld(r.pts[i][0], r.pts[i][1]));
  return fitted.line(r.id, recLine.pts, r.gaps, r.kind === 'walk');
}
// The line the map draws for it outside GPS mode (which draws your own trail).
const recordedLine = () => (mode === 'gps' ? null : fitRecorded());

// What the 2D map draws this frame (map2d.js): the view, you and every overlay.
function draw2d() {
  const live = recordedLine();
  const k = innerHeight / (2 * controls.getDistance() * Math.tan(degToRad(camera.fov) / 2));
  if (progress.ready) map2d.updateRidden(router, progress.ridden, progress.lastRidden, `${progress.version}:${awayLines().version}`, progress.walked, awayLines().lines);
  map2d.draw({
    x: controls.target.x, z: controls.target.z, k, yaw: controls.yaw,
    tilt: controls.tilt, f: innerHeight / (2 * Math.tan(degToRad(camera.fov) / 2)), // the lean, and the lens it's seen through
    rider: { x: player.position.x, z: player.position.z, heading },
    anchor: 0.5,
    riddenOn: roadsOn,
    track: shownTrack,
    trail: live ?? trail.pts,
    pin,
    areas: areaNames.areas,
    sig: [trail.pts.length, live?.length ?? -1, shownTrack?.length ?? 0, pin ? `${pin.x | 0},${pin.z | 0}` : '-',
      progress.version ?? 0, roadsOn, areaNames.areas.length, fitted.version].join(','),
  });
}

// Press and hold a round button: its name shows for a moment (touch has no hover), and the
// press doesn't also count as a tap.
for (const wrap of document.querySelectorAll('.fab-wrap')) {
  let timer = 0, shown = false;
  const cancel = () => clearTimeout(timer);
  wrap.addEventListener('pointerdown', () => {
    shown = false;
    timer = setTimeout(() => {
      shown = true;
      wrap.classList.add('hint');
      feel('click');
      setTimeout(() => wrap.classList.remove('hint'), 1600);
    }, 450);
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) wrap.addEventListener(ev, cancel);
  wrap.addEventListener('click', (e) => {
    if (!shown) return;
    shown = false;
    e.stopPropagation();
    e.preventDefault();
  }, { capture: true });
}

// First launch: four short cards on what the app does and why it asks for location. Once only
// (and never in test runs, which load with ?debug).
{
  const intro = document.getElementById('intro');
  let seen = true;
  try { seen = localStorage.getItem('cityexplorar:intro') === '1'; } catch {}
  if (!seen && !new URLSearchParams(location.search).has('debug')) {
    const cards = [...intro.querySelectorAll('section')], dots = [...intro.querySelectorAll('.intro-dots i')];
    const next = document.getElementById('introNext');
    let at = 0;
    const show = (i) => {
      at = i;
      cards.forEach((c, k) => c.classList.toggle('on', k === i));
      dots.forEach((d, k) => d.classList.toggle('on', k === i));
      next.textContent = i === cards.length - 1 ? 'Get started' : 'Next';
    };
    const done = () => {
      intro.hidden = true;
      try { localStorage.setItem('cityexplorar:intro', '1'); } catch {}
      if (introOpen) { introOpen = false; setMode(startMode); } // now the location question
    };
    next.onclick = () => (at < cards.length - 1 ? show(at + 1) : done());
    document.getElementById('introSkip').onclick = done;
    intro.hidden = false;
    introOpen = true;
    show(0);
  }
}

setFree(true); // start free to roam; the follow arrow goes to you
controls.maxDistance = online.on ? MAX_2D_WORLD : MAX_2D;
controls.read();
controls.write();
// Open where you were last time (your last GPS position) until the first fix comes in.
try {
  const at = JSON.parse(localStorage.getItem(SPOT_KEY));
  if (Array.isArray(at) && at.every(Number.isFinite)) player.position.set(at[0], 0, at[1]);
} catch {}
goHome();
setFree(true);
setMode(introOpen ? 'map' : startMode);
// Opening on Home: shown now, not after the map, which goes on loading behind it. index.html may
// already be showing last time's Home; this one replaces it.
if (!introOpen && !focusTimer.running && !recorder.recording && !reviewing && !new URLSearchParams(location.search).has('debug')) {
  startShown = true;
  homeEl.classList.remove('snap');
  openHome();
  Object.assign(ui.loading.style, { opacity: '0', pointerEvents: 'none', display: 'none' });
} else if (homeEl.classList.contains('snap')) {
  homeEl.classList.remove('snap', 'open');
  homeEl.hidden = true;
  ui.loading.style.display = '';
}
mapLooping = true;
if (!document.querySelector('.layer.page.open')) startLoop();
