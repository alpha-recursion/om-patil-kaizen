// The focus timer: focus, short break, long break after every few focus
// rounds. It works from the end time, not a ticking count, and saves itself on every change, so an
// app frozen in the background or closed comes back in the right place: periods that ended
// meanwhile are logged as finished at their real end time, and auto-start chains the next one on.
// Flow (the tape's side B) counts a focus up instead of down; you finish it when you like and the
// break is a fifth of it. A focus may be paused only so many times (settings.pauses; null: any).
import * as log from './log.js';
import { readTasks } from './tasks.js';
import { setMuted } from './sounds.js';

const SETTINGS_KEY = 'cityexplorar:focus', STATE_KEY = 'cityexplorar:focustimer';
export const DEFAULTS = { focus: 25, short: 5, long: 15, longEvery: 4, autoBreak: true, autoFocus: false, dnd: true, pauses: 2, flow: false, walkBreaks: true, walkSteps: 300, guard: false,
  alarm: 'fanfare', alarmVol: 0.8, alarmRepeat: 2, goal: 120 }; // alarm: AlarmSound.java's kinds or 'phone'; goal: minutes a day
const MIN = 60000;
const FLOW_CAP = 240; // minutes: a flow focus ends by itself after 4 hours

const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const write = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
};

export class Timer {
  // onChange(ended): something changed; ended is the list of log entries of periods that just ran out.
  constructor({ onChange, now = Date.now } = {}) {
    this.onChange = onChange;
    this.now = now;
    this.settings = { ...DEFAULTS, ...read(SETTINGS_KEY, {}), pauses: null };
    // mode, rounds (focus rounds done since the last long break), full and left (ms), endsAt (ms,
    // only while running), startedAt (first start of this period, for the log), taskId, task, project
    this.s = read(STATE_KEY, null) ?? this.fresh('focus', 0);
    if (!this.started && (this.taskId || this.task || this.project)) {
      Object.assign(this.s, this.nextTask());
      write(STATE_KEY, this.s);
    }
    if (!this.started && this.flowing) this.s = this.fresh(this.mode, this.rounds);
  }

  // A new period of `mode`; mins: its length when not the settings' (a flow break).
  fresh(mode, rounds, mins) {
    const flow = mode === 'focus' && !!this.settings.flow;
    const full = Math.max(1, mins ?? (flow ? FLOW_CAP : this.settings[mode])) * MIN;
    return { mode, rounds, full, left: full, endsAt: null, startedAt: null, ...this.nextTask(), flow, pausesUsed: 0 };
  }

  nextTask() {
    const id = this.s?.taskId;
    const selected = id && readTasks().find(t => t.id === id && !t.done);
    return { taskId: selected?.id ?? '', task: selected?.name ?? '', project: selected?.project ?? '' };
  }

  get mode() { return this.s.mode; }
  get rounds() { return this.s.rounds; }
  get running() { return this.s.endsAt != null; }
  get started() { return this.s.startedAt != null; } // running or paused part-way
  get startedAt() { return this.s.startedAt; }
  get remaining() { return this.running ? Math.max(0, this.s.endsAt - this.now()) : this.s.left; }
  get flowing() { return !!this.s.flow; } // this focus counts up
  get elapsed() { return this.s.full - this.remaining; }
  // 0..1 through the period; a flow focus measures against the focus length (and stays full after).
  get progress() { return this.s.flow ? Math.min(1, this.elapsed / (this.settings.focus * MIN)) : 1 - this.remaining / this.s.full; }
  get pausesLeft() {
    const n = this.settings.pauses;
    return n == null || this.s.mode !== 'focus' ? Infinity : Math.max(0, n - (this.s.pausesUsed ?? 0));
  }
  get endsAt() { return this.s.endsAt; }
  get taskId() { return this.s.taskId; }
  get task() { return this.s.task; }
  get project() { return this.s.project; }
  get notificationSessionId() { return `${this.startedAt ?? 0}-${this.mode}-${this.s.full}`; }

  applyNotificationActions(actions) {
    let acknowledged = read('cityexplorar:focusAction', {});
    const realNow = this.now;
    try {
      for (const action of actions) {
        const source = action.source ?? '';
        if (source === acknowledged.source && action.id <= acknowledged.id) continue;
        if (action.type === 'mute' || action.type === 'unmute') setMuted(action.type === 'mute');
        this.now = () => action.at;
        this.tick();
        if (this.notificationSessionId === action.sessionId) {
          if (action.type === 'pause') this.pause();
          else if (action.type === 'resume') this.start();
          else if (action.type === 'end') this.cancel();
        }
        acknowledged = { source, id: action.id };
        write('cityexplorar:focusAction', acknowledged);
      }
    } finally { this.now = realNow; }
  }

  start() {
    if (this.running) return;
    const t = this.now();
    this.s.startedAt ??= t;
    this.s.endsAt = t + this.s.left;
    this.changed();
  }

  // false when this focus has no pauses left.
  pause() {
    if (!this.running) return true;
    if (this.pausesLeft <= 0) return false;
    if (this.s.mode === 'focus') this.s.pausesUsed = (this.s.pausesUsed ?? 0) + 1;
    this.s.left = Math.max(0, this.s.endsAt - this.now());
    this.s.endsAt = null;
    this.changed();
    return true;
  }

  // Flow: done with this focus. It counts as finished, and the break is a fifth of it.
  finish() {
    if (!this.s.flow || !this.started) return this.skip();
    if (this.elapsed < MIN) return this.reset(); // too short to count
    const entry = this.logPeriod(this.now(), true);
    this.advance(this.now(), true, Math.max(1, Math.round(entry.minutes / 5)));
    this.changed([entry]);
    return null;
  }

  // Stop this period early and go back to its start. A focus that ran at least a minute is logged
  // as unfinished; its entry comes back so the reason can be added.
  reset() {
    const entry = this.logEarly();
    this.s = this.fresh(this.s.mode, this.s.rounds);
    this.changed();
    return entry;
  }

  // Give up the whole run: like reset(), and the rounds start over from a fresh focus.
  cancel() {
    const entry = this.logEarly();
    this.s = this.fresh('focus', 0);
    this.changed();
    return entry;
  }

  // On to the next period now; the one skipped is logged unfinished (if it ran at least a minute).
  skip() {
    const entry = this.logEarly();
    this.advance(this.now(), false);
    this.changed();
    return entry;
  }

  // Pick a mode by hand (the switch at the top). Ends the current period like reset().
  setMode(mode) {
    const entry = this.logEarly();
    this.s = this.fresh(mode, this.s.rounds);
    this.changed();
    return entry;
  }

  // Blocked apps opened anyway during this focus (FocusGuard): counted on its log entry.
  noteEscapes(n) {
    if (!n || this.s.mode !== 'focus' || !this.started) return;
    this.s.escapes = (this.s.escapes ?? 0) + n;
    this.changed();
  }

  setTask(taskId = '', task = '', project = '') {
    Object.assign(this.s, { taskId, task, project });
    this.changed();
  }

  // Change the settings; a period that hasn't started takes the new length at once.
  set(o) {
    Object.assign(this.settings, o);
    write(SETTINGS_KEY, this.settings);
    if (!this.started) this.s = this.fresh(this.s.mode, this.s.rounds);
    this.changed();
  }

  // Call on every frame or second, and when the app comes back: logs and moves past every period
  // that has run out, chaining auto-started ones at their real end times.
  tick() {
    const ended = [];
    while (this.running && this.s.endsAt <= this.now()) {
      const end = this.s.endsAt;
      ended.push(this.logPeriod(end, true));
      this.advance(end, true);
    }
    if (ended.length) this.changed(ended);
    return ended;
  }

  // ---------- inside ----------
  logPeriod(end, finished) {
    const { mode, taskId, task, project, startedAt, full } = this.s;
    const ran = finished && end === this.s.endsAt ? full : full - this.remaining;
    return log.add({ kind: mode, taskId, task, project, start: startedAt, end, minutes: Math.round(ran / MIN), finished, escapes: this.s.escapes ?? 0 });
  }

  logEarly() {
    if (!this.started || this.s.mode !== 'focus' || this.s.full - this.remaining < MIN) return null;
    return this.logPeriod(this.now(), false);
  }

  // The period after this one: { mode, rounds, auto }. A focus counts towards the long break only
  // when it ran to the end (ran); auto: the settings start it by itself when this one runs out.
  following(ran = true) {
    let { mode, rounds } = this.s;
    if (mode === 'focus') {
      if (ran) rounds++;
      mode = rounds >= this.settings.longEvery ? 'long' : 'short';
    } else {
      if (mode === 'long') rounds = 0;
      mode = 'focus';
    }
    return { mode, rounds, auto: mode === 'focus' ? this.settings.autoFocus : this.settings.autoBreak };
  }

  // On to the next period; when this one ended by itself (ran), it may start at `at`.
  advance(at, ran, breakMins) {
    const { mode, rounds, auto } = this.following(ran);
    this.s = this.fresh(mode, rounds, mode === 'focus' ? undefined : breakMins);
    if (ran && auto) {
      this.s.startedAt = at;
      this.s.endsAt = at + this.s.full;
    }
  }

  changed(ended = []) {
    write(STATE_KEY, this.s);
    this.onChange?.(ended);
  }
}
