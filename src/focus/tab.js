import { feel } from '../native.js';
import * as log from './log.js';
import { readTasks, writeTasks } from './tasks.js';
import { renderReport, exportCsv } from './report.js';
import { ALARMS, alarmPreview, updateNotification } from './native.js';
import { TICKS, tick, setVolume, play, audible, muted, setMuted } from './sounds.js';
import { withIcon } from '../icons.js';
import cassette from './cassette.html?raw';
import { windClick, prime } from './catsound.js';
import './focus.css';

let tasks = readTasks();
const saveTasks = () => writeTasks(tasks);
let editing = null; // the task being edited, 'new' for the add form, or null
let appList = null, pickingApps = false; // the phone's apps, while choosing which to block
const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
const clockAt = (t) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
export const mmss = (ms) => {
  const s = Math.ceil(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const donePomos = (id) => log.all().filter((e) => e.taskId === id && e.kind === 'focus' && e.finished).length;


function renderTasks(body, timer, again) {
  const open = tasks.filter((t) => !t.done), closed = tasks.filter((t) => t.done);
  body.appendChild(h('h2', null, 'Tasks'));
  // A card per task: tick box, name, project tag and its pomodoros, done ones filled.
  const group = h('div', 'focus-tasks');
  for (const t of [...open, ...closed]) {
    if (editing === t) { group.appendChild(taskForm(t, again, timer)); continue; }
    const r = h('div', `focus-tcard${timer.taskId === t.id ? ' on' : ''}${t.done ? ' done' : ''}`);
    const tick = h('button', 'focus-tick');
    tick.innerHTML = CHECK;
    tick.setAttribute('aria-label', t.done ? `Not done: ${t.name}` : `Done: ${t.name}`);
    tick.onclick = () => {
      t.done = !t.done;
      if (t.done && timer.taskId === t.id && !timer.started) timer.setTask();
      saveTasks();
      again();
    };
    const n = donePomos(t.id);
    const l = h('button', 'label', t.name);
    const meta = h('span', 'focus-task-meta');
    if (t.project) meta.appendChild(h('span', 'focus-tag', t.project));
    meta.appendChild(h('small', null, `${n} of ${t.est} sessions`));
    l.appendChild(meta);
    if (timer.taskId === t.id && !t.done) l.prepend(h('span', 'focus-now', 'Now'));
    l.onclick = () => {
      if (timer.taskId === t.id) editing = t; // tapped again: edit it
      else if (!t.done) timer.setTask(t.id, t.name, t.project);
      again();
    };
    r.append(tick, l);
    group.appendChild(r);
  }
  if (editing === 'new') group.appendChild(taskForm(null, again, timer, editing === 'new'));
  else {
    const add = h('button', 'focus-add', '+ Add task');
    add.onclick = () => { editing = 'new'; again(); };
    group.appendChild(add);
  }
  body.appendChild(group);
  if (closed.length) {
    const clear = h('button', 'pc-btn small focus-clear', 'Clear done tasks');
    clear.onclick = () => { if (confirm('Clear completed tasks?')) { tasks = open; saveTasks(); again(); } };
    body.appendChild(clear);
  }
}

// Behind the gear, in groups: Timer, Style, Sounds, Automation, Block apps, then the CSV export.

// Add or edit a task: name, project (pick one used before or type a new one), estimated sessions.
function taskForm(t, again, timer, focus = true) {
  const box = h('div', 'row wrap focus-form');
  const name = h('input', 'focus-input');
  name.placeholder = 'What are you working on?';
  name.value = t?.name ?? '';
  const project = h('input', 'focus-input small');
  project.placeholder = 'Project (optional)';
  project.value = t?.project ?? '';
  const picker = h('select', 'focus-input');
  picker.setAttribute('aria-label', 'Project');
  const known = [...new Set([...tasks, ...log.all()].map(x => x.project?.trim()).filter(Boolean))].sort();
  picker.add(new Option('No project', ''));
  for (const title of known) picker.add(new Option(title, title));
  const create = new Option('Create a project…');
  picker.add(create);
  picker.value = t?.project || '';
  project.hidden = !!known.length;
  picker.onchange = () => {
    project.hidden = picker.selectedOptions[0] !== create;
    project.value = '';
    if (!project.hidden) project.focus();
  };
  const projectName = () => project.hidden ? picker.value : project.value.trim();
  let est = t?.est ?? 1;
  const estText = () => `${est} session${est === 1 ? '' : 's'}`;
  const estVal = h('span', 'today-val', estText());
  const m = h('button', 'pc-btn small', '−'), p = h('button', 'pc-btn small', '+');
  m.setAttribute('aria-label', 'Fewer sessions');
  p.setAttribute('aria-label', 'More sessions');
  m.onclick = () => { est = Math.max(1, est - 1); estVal.textContent = estText(); };
  p.onclick = () => { est = Math.min(12, est + 1); estVal.textContent = estText(); };
  const est_ = h('div', 'focus-est');
  est_.append(h('span', 'k', 'Estimate'), m, estVal, p);
  const save = h('button', 'pc-btn small primary', t ? 'Save' : 'Add');
  const cancel = h('button', 'pc-btn small', 'Cancel');
  const actions = h('div', 'focus-actions');
  if (t) {
    const del = h('button', 'danger-btn', 'Delete');
    del.onclick = () => {
      if (!confirm('Delete this task?')) return;
      tasks = tasks.filter((x) => x !== t);
      if (timer.taskId === t.id && !timer.started) timer.setTask();
      saveTasks();
      editing = null;
      again();
    };
    actions.appendChild(del);
  }
  actions.append(cancel);
  actions.append(save);
  save.onclick = () => {
    const n = name.value.trim();
    if (!n) {
      name.placeholder = 'Give the task a name first';
      name.setAttribute('aria-invalid', 'true');
      name.focus();
      return;
    }
    if (t) {
      Object.assign(t, { name: n, project: projectName(), est });
      if (timer.taskId === t.id) timer.setTask(t.id, t.name, t.project);
    }
    else tasks.push({ id: `t${Date.now().toString(36)}`, name: n, project: projectName(), est, done: false });
    saveTasks();
    editing = null;
    again();
  };
  cancel.onclick = () => { editing = null; again(); };
  name.onkeydown = (e) => { if (e.key === 'Enter') save.click(); };
  box.append(name, picker, project, est_, actions);
  if (focus) requestAnimationFrame(() => name.focus());
  return box;
}

function guardSettings(body, o, again) {
  const {timer} = o, s = timer.settings;
  const g = o.guard;
  if (g) {
    body.appendChild(h('div', 'group-title', 'Block apps while focusing'));
    const bg = h('div', 'group');
    if (!g.enabled) {
      const r = h('div', 'row');
      const l = h('span', 'label', 'Turn on Kaizen focus guard');
      l.appendChild(h('small', null, 'In Accessibility, once (or over adb). It only checks which app is in front.'));
      const b = h('button', 'pc-btn small primary', 'Open');
      b.onclick = o.onGuardSettings;
      r.append(l, b);
      bg.appendChild(r);
    }
    const gr = h('div', 'row');
    const gl = h('span', 'label', 'Block during focus');
    gl.appendChild(h('small', null, 'Opening one shows the focus screen: Back to focus, or Open anyway (counted)'));
    const sw = h('button', `switch${s.guard ? ' on' : ''}`);
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-checked', String(s.guard));
    sw.setAttribute('aria-label', 'Block during focus');
    sw.onclick = () => { timer.set({ guard: !s.guard }); again(); };
    gr.append(gl, sw);
    bg.appendChild(gr);
    const pick = h('button', 'row more', pickingApps ? 'Done choosing' : `Apps to block (${g.blocked.length})`);
    pick.onclick = () => {
      pickingApps = !pickingApps;
      if (pickingApps && !appList) o.apps().then((list) => { appList = list; again(); });
      again();
    };
    bg.appendChild(pick);
    if (pickingApps) {
      if (!appList) bg.appendChild(h('div', 'row slim', 'Finding your apps…'));
      for (const a of appList ?? []) {
        const on = g.blocked.includes(a.pkg);
        const r = h('button', `row slim focus-app${on ? ' on' : ''}`);
        r.append(h('span', 'label', a.label), h('span', 'focus-tick'));
        r.onclick = () => {
          const next = on ? g.blocked.filter((p) => p !== a.pkg) : [...g.blocked, a.pkg];
          o.onBlocked(next);
        };
        bg.appendChild(r);
      }
    }
    body.appendChild(bg);
  }
}

const modes = { focus: 'Focus', short: 'Short break', long: 'Long break' };
let draftMinutes = null;
let recordedToday = 0;
let view = 'main', redraw, clock, range, tape, goalText, goalBar;

export function focusMain() { view = 'main'; editing = null; }
export function focusSettingsBack() {
  if (view === 'main') return false;
  focusMain();
  redraw();
  return true;
}
export function syncFocusSound(timer) {
  updateNotification(timer);
  play(timer.running, { focus: timer.mode === 'focus', until: timer.endsAt, title: timer.task || modes[timer.mode] });
}
function button(text, action, cls) {
  const el = h('button', cls, text);
  el.onclick = action;
  return el;
}
function section(name) { view = name; redraw(); document.getElementById('focusBody').scrollTop = 0; }
function iconButton(name, label, action) {
  const el = withIcon(button('', action, 'ft-icon'), name);
  el.setAttribute('aria-label', label);
  return el;
}
export function tickFocusPage(timer) {
  if (view !== 'main' || !clock?.isConnected) return;
  const remaining = draftMinutes == null ? timer.remaining : draftMinutes * 60000;
  clock.textContent = mmss(timer.flowing ? timer.elapsed : remaining);
  const start = timer.startedAt ?? Date.now();
  if (timer.flowing) range.textContent = timer.started ? 'Since ' + clockAt(start) : 'Counts up from 0:00, finish when you’re done';
  else range.textContent = clockAt(start) + ' – ' + clockAt(timer.endsAt ?? Date.now() + remaining);
  liveRuler?.();
  tape.style.setProperty('--packL', 1.12 - timer.progress * 0.55);
  tape.style.setProperty('--packR', 0.57 + timer.progress * 0.55);
  const daily = recordedToday + (timer.mode === 'focus' ? Math.floor(timer.elapsed / 60000) : 0);
  goalText.textContent = daily + ' of ' + timer.settings.goal + ' min';
  goalBar.value = daily;
}

function settings(body, o) {
  const timer = o.timer, s = timer.settings;
  function field(label, input) {
    const row = h('label', 'ft-field');
    row.append(h('span', null, label), input);
    body.appendChild(row);
  }
  function number(label, key, min, max) {
    const input = h('input');
    Object.assign(input, { type: 'number', min, max, value: s[key] });
    input.onchange = () => {
      if (input.value && input.validity.valid) timer.set({ [key]: Number(input.value) });
      else input.value = s[key];
    };
    field(label, input);
  }
  function toggle(label, key) {
    const input = h('input');
    input.type = 'checkbox';
    input.checked = !!s[key];
    input.onchange = () => timer.set({ [key]: input.checked });
    field(label, input);
  }
  function select(label, options, value, set) {
    const input = h('select');
    for (const [key, name] of options) input.add(new Option(name, key));
    input.value = value;
    input.onchange = () => set(input.value);
    field(label, input);
  }
  for (const [key, name] of Object.entries(modes)) number(name + ' minutes', key, 1, 60);
  number('Sessions before a long break', 'longEvery', 1, 12);
  toggle('Start breaks automatically', 'autoBreak');
  toggle('Start focus after breaks', 'autoFocus');
  toggle('Ask for a session intention', 'askIntention');
  number('Daily goal in minutes', 'goal', 1, 1440);
  select('Ticking sound', TICKS, tick(), v => { setVolume('tick', v); syncFocusSound(timer); });
  select('Completion sound', ALARMS, s.alarm, v => { timer.set({alarm:v}); alarmPreview(v, s.alarmVol); });
  const volume = h('input');
  Object.assign(volume, { type:'range', min:0, max:100, value:s.alarmVol * 100 });
  volume.onchange = () => {
    const level = Number(volume.value) / 100;
    setVolume('tickVol', level);
    timer.set({alarmVol:level});
  };
  field('Sound volume', volume);
  if (o.dndAllowed != null) {
    toggle('Do Not Disturb during focus', 'dnd');
    if (!o.dndAllowed && s.dnd) body.appendChild(button('Allow Do Not Disturb', o.onDndSettings, 'ft-link'));
  }
  guardSettings(body, o, redraw);
}

// The cassette's label colour per mode: focus red, short break graphite, long break indigo (ai-iro).
const TAPE = { focus: '#dc0010', short: '#2b2b2b', long: '#26406e' };
const MARK = 10; // px per minute on the rulers (--mark-width in focus.css)
let liveRuler = null; // moves the count-up ruler on each second's tick
let flipIn = false; // the new side turns in on the redraw after a flip

function flipTape(timer, tape) {
  if (timer.started || tape.classList.contains('flipping')) return;
  prime();
  feel('click');
  tape.classList.add('flipping'); // a half turn, then the page redraws with the other side up
  flipIn = true;
  setTimeout(() => timer.set({ flow: !timer.settings.flow }), 260);
}

function marks(track, from, to, label) {
  for (let i = from; i <= to; i++) {
    const n = label(i), major = n % 5 === 0;
    track.append(h('i', major ? 'major' : '', major ? String(n) : ''));
  }
}

// Count up: a ruler from 0 that slides along as the minutes pass. It's set once a second, a second
// ahead, with a 1 s linear transition, so the compositor glides it at the screen's own frame rate.
function elapsedRuler(timer) {
  const ruler = h('div', 'ft-ruler'), track = h('div', 'ft-marks');
  ruler.setAttribute('aria-hidden', 'true');
  marks(track, 0, 240, (i) => i);
  ruler.append(track);
  const place = (ease) => {
    const v = (timer.elapsed + (ease ? 1000 : 0)) / 60000;
    track.style.transition = ease ? 'transform 1s linear' : 'none';
    track.style.transform = 'translate3d(' + (-(v + 0.5) * MARK) + 'px,0,0)';
  };
  place(false);
  liveRuler = () => place(timer.running);
  return ruler;
}

// Session length: an endless wheel of 1-60 minutes (after 60 comes 1 again). It follows the finger,
// a flick keeps it turning and slowing, and it settles on a whole minute. The tick comes as each
// minute line passes under the pointer.
function lengthRuler(timer) {
  liveRuler = null;
  const LAP = 60, saved = timer.settings[timer.mode];
  const wrap = (v) => ((Math.round(v) - 1) % LAP + LAP) % LAP + 1;
  const ruler = h('div', 'ft-ruler'), track = h('div', 'ft-marks');
  track.setAttribute('aria-hidden', 'true');
  marks(track, 0, 2 * LAP, wrap); // two laps; the view stays on the middle (lap, below)
  ruler.append(track);
  Object.assign(ruler, { tabIndex: timer.started ? -1 : 0 });
  for (const [k, v] of Object.entries({ role:'slider', 'aria-label':'Session length in minutes', 'aria-valuemin':1, 'aria-valuemax':LAP, 'aria-disabled':timer.started }))
    ruler.setAttribute(k, v);
  // at: minutes, unbounded; drawn at at - lap, where lap (whole laps) keeps it in the middle of the
  // marks. The marks repeat every lap, so a change of lap doesn't show.
  let at = saved, lap = 0, shown = saved, passed = saved, gesture = null, frame = 0, save = 0;
  function show(v, ease = false) {
    at = v;
    if (!ease) {
      while (at - lap < LAP / 2) lap -= LAP;
      while (at - lap > LAP * 1.5) lap += LAP;
    }
    track.style.transition = ease ? 'transform .26s cubic-bezier(.2,.9,.3,1)' : 'none';
    track.style.transform = 'translate3d(' + (-(at - lap + 0.5) * MARK) + 'px,0,0)';
    // passed: the last minute line passed. The next click needs a whole line further, so a finger
    // resting on a line doesn't buzz.
    if (ease) passed = Math.round(at);
    else if (Math.abs(at - passed) >= 1) {
      const dir = at > passed ? 1 : -1;
      passed = dir > 0 ? Math.floor(at) : Math.ceil(at);
      if (windClick(dir)) feel('tick'); // the ratchet click, at most one per 30 ms
    }
    const whole = wrap(at);
    ruler.setAttribute('aria-valuenow', whole);
    ruler.setAttribute('aria-valuetext', whole + ' minutes');
    if (whole === shown) return;
    shown = draftMinutes = whole;
    tape.querySelector('[data-tape=lengthText]').textContent = whole + ' min';
    tickFocusPage(timer);
  }
  // Settle on the nearest minute, then save once the snap has played (saving redraws the page).
  function commit(v) {
    const next = Math.round(v);
    if (wrap(next) !== shown && windClick(next > at ? 1 : -1)) feel('tick'); // a tap or a key; a drag has clicked already
    show(next, true);
    clearTimeout(save);
    if (shown !== saved) save = setTimeout(() => timer.set({ [timer.mode]: shown }), 260);
  }
  // A flick: vel in minutes per ms, slowed by friction each frame; a hard flick goes about 15 minutes.
  function glide(vel) {
    vel = Math.max(-0.15, Math.min(0.15, vel));
    let last = performance.now();
    const step = (now) => {
      const dt = now - last;
      last = now;
      vel *= Math.pow(0.99, dt);
      if (Math.abs(vel) < 0.004) return commit(at);
      show(at + vel * dt);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  }
  ruler.onpointerdown = (e) => {
    if (timer.started || gesture || e.button !== 0) return;
    prime();
    ruler.setPointerCapture(e.pointerId);
    cancelAnimationFrame(frame);
    clearTimeout(save);
    gesture = { id: e.pointerId, x: e.clientX, from: at, lx: e.clientX, t: e.timeStamp, vel: 0, moved: false };
  };
  ruler.onpointermove = (e) => {
    const g = gesture;
    if (g?.id !== e.pointerId) return;
    const dx = g.x - e.clientX;
    if (Math.abs(dx) >= 4) g.moved = true;
    if (!g.moved) return;
    const dt = e.timeStamp - g.t;
    if (dt > 0) g.vel = 0.8 * ((g.lx - e.clientX) / MARK / dt) + 0.2 * g.vel;
    g.lx = e.clientX;
    g.t = e.timeStamp;
    show(g.from + dx / MARK);
  };
  ruler.onpointerup = (e) => {
    const g = gesture;
    if (g?.id !== e.pointerId) return;
    gesture = null;
    if (!g.moved) {
      const box = ruler.getBoundingClientRect();
      return commit(at + (e.clientX - box.left - box.width / 2) / MARK); // a tap picks that mark
    }
    if (e.timeStamp - g.t > 80 || Math.abs(g.vel) < 0.01) commit(at);
    else glide(g.vel);
  };
  ruler.onpointercancel = () => {
    gesture = null;
    show(saved, true);
    draftMinutes = null;
    tickFocusPage(timer);
  };
  const steps = { ArrowLeft:-1, ArrowDown:-1, ArrowRight:1, ArrowUp:1, PageDown:-5, PageUp:5 };
  ruler.onkeydown = (e) => {
    if (timer.started) return;
    const to = e.key === 'Home' ? at - wrap(at) + 1 : e.key === 'End' ? at - wrap(at) + LAP : e.key in steps ? at + steps[e.key] : null;
    if (to == null) return;
    e.preventDefault();
    commit(to);
  };
  show(saved);
  return ruler;
}

// Sessions before a long break: a small vertical wheel (1-12) beside the minute ruler, higher numbers
// above. Drag it up or down; it clicks like the dial and settles on a number.
function sessionWheel(timer) {
  const ITEM = 22, MIN = 1, MAX = 12, saved = timer.settings.longEvery;
  const wheel = h('div', 'ft-wheel'), list = h('div', 'ft-wheel-list');
  for (let n = MIN; n <= MAX; n++) list.append(h('span', null, String(n)));
  wheel.append(list);
  Object.assign(wheel, { tabIndex: timer.started ? -1 : 0 });
  for (const [k, v] of Object.entries({ role:'slider', 'aria-label':'Sessions before a long break', 'aria-valuemin':MIN, 'aria-valuemax':MAX, 'aria-disabled':timer.started }))
    wheel.setAttribute(k, v);
  let at = saved, shown = saved, g = null, save = 0;
  function show(v, ease = false) {
    at = v;
    list.style.transition = ease ? 'transform .24s cubic-bezier(.2,.9,.3,1)' : 'none';
    list.style.transform = 'translate3d(0,' + (v - MIN) * ITEM + 'px,0)';
    const n = Math.min(MAX, Math.max(MIN, Math.round(v)));
    if (n !== shown && windClick(n > shown ? 1 : -1)) feel('tick');
    shown = n;
    wheel.setAttribute('aria-valuenow', n);
    for (const [i, el] of [...list.children].entries()) el.classList.toggle('on', i + MIN === n);
  }
  function commit(v) {
    show(Math.min(MAX, Math.max(MIN, Math.round(v))), true);
    clearTimeout(save);
    if (shown !== saved) save = setTimeout(() => timer.set({ longEvery: shown }), 260);
  }
  wheel.onpointerdown = (e) => {
    if (timer.started || g || e.button !== 0) return;
    prime();
    wheel.setPointerCapture(e.pointerId);
    clearTimeout(save);
    g = { id: e.pointerId, y: e.clientY, from: at };
  };
  wheel.onpointermove = (e) => {
    if (g?.id !== e.pointerId) return;
    const v = g.from + (e.clientY - g.y) / ITEM; // drag down: the higher numbers come down from above
    show(v < MIN ? MIN - (MIN - v) / 3 : v > MAX ? MAX + (v - MAX) / 3 : v);
  };
  wheel.onpointerup = wheel.onpointercancel = (e) => {
    if (g?.id !== e.pointerId) return;
    g = null;
    commit(at);
  };
  wheel.onkeydown = (e) => {
    const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (timer.started || !d) return;
    e.preventDefault();
    commit(shown + d);
  };
  show(saved);
  return wheel;
}

export function renderFocus(body, o) {
  const timer = o.timer;
  draftMinutes = null;
  redraw = () => { body.replaceChildren(); renderFocus(body, o); };
  body.classList.add('ft');
  const header = body.closest('.sheet').querySelector('.sheet-head');
  header.hidden = view === 'main';
  document.querySelector('#focusGear').hidden = true;
  const back = document.querySelector('#focusBack');
  back.hidden = false;
  back.onclick = focusSettingsBack;
  document.querySelector('#focusTitle').textContent = view === 'history' ? 'Focus history' : 'Focus settings';
  if (view === 'settings') return settings(body, o);
  if (view === 'history') {
    renderReport(body);
    body.appendChild(button('Export history', exportCsv, 'ft-link'));
    return;
  }
  recordedToday = log.focusMinutes(log.onDay());
  const top = h('div', 'ft-top'), goal = h('div', 'ft-goal'), line = h('div');
  goalText = h('span');
  line.append(h('span', null, 'Today’s focus'), goalText);
  goalBar = h('progress');
  goalBar.max = timer.settings.goal;
  goalBar.setAttribute('aria-label', 'Daily focus goal');
  goal.append(line, goalBar);
  top.append(goal);
  if (audible()) {
    const mute = iconButton(muted() ? 'soundOff' : 'sound', muted() ? 'Unmute focus sounds' : 'Mute focus sounds', () => {
      feel('click');
      setMuted(!muted());
      syncFocusSound(timer);
      redraw();
    });
    top.append(mute);
  }
  top.append(iconButton('clock','Focus history',()=>section('history')), iconButton('settings','Focus settings',()=>section('settings')));
  const tabs = h('div', 'ft-modes');
  for (const [mode, label] of Object.entries(modes)) {
    const b = button(label, () => { if (mode !== timer.mode) timer.setMode(mode); });
    b.setAttribute('aria-pressed', String(mode === timer.mode));
    b.disabled = timer.started;
    tabs.appendChild(b);
  }
  const holder = h('div');
  holder.innerHTML = cassette;
  tape = holder.firstElementChild;
  const focus = timer.mode === 'focus', up = focus && timer.flowing;
  const values = { kick: focus ? 'Round ' + (timer.rounds + 1) + ' of ' + timer.settings.longEvery : 'Break', side: focus ? (up ? 'Side B' : 'Side A') : 'Rest',
    tapeTitle: focus ? timer.s.intention || timer.task || 'Focus' : modes[timer.mode], project: focus ? timer.project : '',
    lengthText: up ? 'Count up' : Math.round(timer.s.full / 60000) + ' min' };
  for (const el of tape.querySelectorAll('[data-tape]')) el.textContent = values[el.dataset.tape];
  tape.style.setProperty('--label', TAPE[timer.mode]);
  tape.style.setProperty('--spin', timer.running ? 'running' : 'paused');
  // Flip the tape (tap it, or swipe it sideways): side A counts down from the set length, side B
  // counts up from 0:00. The side label says so, with a turn-over mark.
  if (flipIn) tape.classList.add('flip-in');
  flipIn = false;
  if (focus && !timer.started) {
    tape.querySelector('[data-tape=side]').after(' ⇄');
    tape.classList.add('ft-tape-flip');
    Object.assign(tape, { tabIndex: 0, onclick: () => flipTape(timer, tape) });
    tape.setAttribute('role', 'button');
    tape.setAttribute('aria-label', up ? 'Side B, counts up. Flip the tape to count down' : 'Side A, counts down. Flip the tape to count up');
    tape.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flipTape(timer, tape); } };
    let sx = null;
    tape.onpointerdown = (e) => { sx = e.clientX; };
    tape.onpointerup = (e) => { if (sx != null && Math.abs(e.clientX - sx) > 40) flipTape(timer, tape); sx = null; };
  }
  const deck = h('div', 'ft-deck');
  deck.append(tape);
  clock = h('div', 'ft-clock');
  clock.setAttribute('role','timer');
  range = h('div','ft-range');
  const adjust = h('div','ft-adjust');
  const ruler = up ? elapsedRuler(timer) : lengthRuler(timer);
  adjust.append(ruler, sessionWheel(timer));
  const actions = h('div','ft-controls');
  function start() {
    if (focus && !timer.started && timer.settings.askIntention) {
      const intention = window.prompt('What will you focus on?',timer.task);
      if (intention == null) return;
      timer.s.intention = intention.trim();
    }
    timer.start();
  }
  if (timer.running) {
    actions.appendChild(button('Pause', ()=>timer.pause(), 'ft-pill'));
    if (timer.flowing) actions.appendChild(button('Finish', ()=>timer.finish(), 'ft-link'));
  } else if (timer.started) {
    actions.append(button('Stop',()=>timer.cancel(),'ft-link'),button('Resume',start,'ft-pill'),button('Skip',()=>timer.skip(),'ft-link'));
  } else actions.appendChild(button(focus ? 'Start focus' : 'Start break',start,'ft-pill'));
  body.append(top,tabs,deck,clock,range,adjust,actions);
  tickFocusPage(timer);
  renderTasks(body,timer,redraw);
}
