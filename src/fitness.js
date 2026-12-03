// Walking every day: your steps, counted all day by the phone's step counter
// chip (read every 15 minutes, and live while Kaizen is open: StepReader.java, through the Steps
// plugin), turned into kilometres with your stride and measured against a daily goal. The steps are kept by the Android app, per hour of each day; this
// side reads them, keeps the goal and stride, and says when they change. In a browser there is no
// step counter: ?fakesteps makes up a fortnight so the Health pages can be tried on a PC.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { rides, walksOn } from './trips.js';
import { WalkLog, dayKey } from './walkstreak.js';

export { dayKey };

// Kilometres as the Health and Me pages say them: "0.62", "1.4", "12".
export const kmText = (km) => (km < 1 ? km.toFixed(2) : km < 10 ? km.toFixed(1) : String(Math.round(km)));

const Steps = registerPlugin('Steps');
const inApp = Capacitor.isNativePlatform();
const KEY = 'cityexplorar:fitness';
// When the screen went off and on since `from` (ms): [[time, 1 on / 0 off], ...] (src/sleep.js).
export const openUsageAccess = () => { if (inApp) Steps.openUsageAccess().catch(() => {}); };
export const screenEvents = (from) => (inApp ? Steps.screenEvents({ from }).then((o) => o.events ?? []).catch(() => []) : Promise.resolve([]));
const DEFAULTS = { goalKm: 1, strideM: 0.65 }; // a stride for under 165 cm, until walks teach it
const STRIDE_MIN_STEPS = 300, STRIDE_MIN_M = 200; // a walk this long at least can teach the stride
const STRIDE_RANGE = [0.4, 1.1]; // metres: anything else is a bad walk, not a stride
const STRIDE_STEPS_SHARE = 0.2; // a walk measured this much by steps can't teach them
const STRIDE_SLOWEST = 1 / 6; // how far one walk moves the stride, once several have taught it
const REFRESH_MS = 2000; // new steps arrive every few seconds while open: read them at most this often

const sum = (a) => (a ? a.reduce((s, v) => s + v, 0) : 0);

export class Fitness {
  // onChange(): the steps, the goal or the set-up changed. onOpen(what): the notification asked to
  // open something ('today').
  constructor({ onChange, onOpen } = {}) {
    this.onChange = onChange;
    this.onOpen = onOpen;
    this.settings = { ...DEFAULTS };
    try { Object.assign(this.settings, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch {}
    this.days = {}; // "2026-11-02" -> [24 hourly step counts]
    this.log = new WalkLog(); // recorded walks, day by day (streak, records, badges)
    this.status = null; // { available, permission, enabled, running, battery }, null until known
    this.fake = new URLSearchParams(location.search).has('fakesteps');
    this.lastRead = 0;
  }

  // The motion test (Motion.java): { on, log: [{ at, what, battery }] }, newest first; null in a browser.
  async motionTest() {
    if (!inApp) return null;
    const { on, log } = await Steps.motionTest();
    const rows = log.split('\n').filter(Boolean).map((l) => {
      const [at, what, battery] = l.split('\t');
      return { at: Number(at), what, battery };
    });
    return { on, log: rows.reverse() };
  }

  setMotionTest(on) { return inApp ? Steps.setMotionTest({ on }) : Promise.resolve(); }

  clearMotionTest() { return inApp ? Steps.clearMotionTest() : Promise.resolve(); }

  async start() {
    if (this.fake) {
      this.status = { available: true, permission: 'granted', enabled: true, running: true, battery: true };
      this.days = fakeDays();
      this.onChange?.();
      return;
    }
    if (!inApp) {
      this.status = { available: false };
      this.onChange?.();
      return;
    }
    Steps.addListener('steps', () => this.refresh(true));
    Steps.addListener('open', ({ open }) => this.onOpen?.(open));
    const live = () => Steps.setLive({ on: !document.hidden }).catch(() => {});
    document.addEventListener('visibilitychange', () => {
      live();
      if (!document.hidden) this.refresh();
    });
    live();
    Steps.setGoal(this.settings).catch(() => {});
    await this.refresh();
    const { open } = await Steps.takeOpen().catch(() => ({}));
    if (open) this.onOpen?.(open);
  }

  // Read the status and the kept steps again. soon: only if not read in the last moment.
  async refresh(soon = false) {
    if (!inApp || this.fake) return;
    const now = Date.now();
    if (soon && now - this.lastRead < REFRESH_MS) {
      clearTimeout(this.later);
      this.later = setTimeout(() => this.refresh(), REFRESH_MS);
      return;
    }
    this.lastRead = now;
    try {
      this.status = await Steps.status();
      this.days = (await Steps.history()).days ?? {};
    } catch {
      this.status ??= { available: false };
    }
    this.onChange?.();
  }

  // ---------- numbers ----------
  get goalKm() { return this.settings.goalKm; }
  get strideM() { return this.settings.strideM; }
  km(steps) { return (steps * this.settings.strideM) / 1000; }
  stepsOn(day) { return sum(this.days[day]); }
  get todaySteps() { return this.stepsOn(dayKey()); }
  get todayHours() { return this.days[dayKey()] ?? new Array(24).fill(0); }

  // Dedicated recorded walks: the daily goal counts only distance from walks you recorded.
  get todayWalks() {
    return walksOn(rides.list());
  }
  get todayRecordedWalkKm() {
    const list = this.todayWalks;
    if (!list.length && this.fake) return 0.85; // sample walk distance for ?fakesteps
    return list.reduce((t, r) => t + (r.dist || 0) / 1000, 0);
  }
  // The daily goal counts recorded walks only.
  get done() { return this.todayRecordedWalkKm >= this.goalKm; }

  // The last n days, oldest first: { day, date, steps, ambientKm, walkKm, walkSteps, walksCount, met }.
  lastDays(n = 7) {
    const out = [];
    const allRides = rides.list();
    for (let i = n - 1; i >= 0; i--) {
      const date = new Date();
      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() - i);
      const dayStartMs = date.getTime();
      const day = dayKey(date);
      const steps = this.stepsOn(day);
      const dayWalks = walksOn(allRides, dayStartMs);
      let walkKm = dayWalks.reduce((t, r) => t + (r.dist || 0) / 1000, 0);
      let walkSteps = dayWalks.reduce((t, r) => t + (r.steps || Math.round((r.dist || 0) / this.strideM)), 0);
      if (this.fake && !dayWalks.length) {
        walkKm = i === 0 ? 0.85 : (i % 2 === 0 ? 1.4 : 0.6);
        walkSteps = Math.round((walkKm * 1000) / this.strideM);
      }
      out.push({
        day,
        date,
        steps,
        ambientKm: this.km(steps),
        walkKm,
        walkSteps,
        walksCount: dayWalks.length,
        met: walkKm >= this.goalKm,
      });
    }
    return out;
  }

  // The recorded walks changed: returns the badges just earned, and tells the phone how far
  // today's walks have got.
  syncWalks() {
    const fresh = this.log.sync(rides.list(), this.goalKm);
    if (inApp && !this.fake) Steps.setWalked({ km: this.todayRecordedWalkKm }).catch(() => {});
    return fresh;
  }

  // A finished walk teaches the stride: its GPS distance over its counted steps, leaving out what
  // the steps measured themselves.
  learnStride(r) {
    const byGps = r.dist - (r.stepM ?? 0), steps = r.steps - (r.stepM ?? 0) / this.strideM;
    if (!(r.steps >= STRIDE_MIN_STEPS) || byGps < STRIDE_MIN_M || (r.stepM ?? 0) > r.dist * STRIDE_STEPS_SHARE) return;
    const stride = byGps / steps;
    if (stride < STRIDE_RANGE[0] || stride > STRIDE_RANGE[1]) return;
    const walks = (this.settings.strideWalks ?? 0) + 1;
    const moved = this.strideM + (stride - this.strideM) * Math.max(1 / (walks + 1), STRIDE_SLOWEST);
    this.set({ strideM: Math.round(moved * 1000) / 1000, strideWalks: walks });
  }

  // ---------- set-up ----------
  // Counting can be turned on (a step counter exists) but isn't counting yet.
  get needsSetup() {
    const s = this.status;
    return !!s?.available && !(s.enabled && s.permission === 'granted' && s.running);
  }
  get available() { return !!this.status?.available; }

  async enable() {
    if (!inApp) return;
    try { this.status = await Steps.enable(); } catch {}
    await this.refresh();
  }
  askBattery() { if (inApp) Steps.askBattery().catch(() => {}); }
  openAppSettings() { if (inApp) Steps.openAppSettings().catch(() => {}); }

  // Goal (km) and stride (m): kept here and handed to the Android side (for the goal buzz).
  set(o) {
    Object.assign(this.settings, o);
    try { localStorage.setItem(KEY, JSON.stringify(this.settings)); } catch {}
    if (inApp && !this.fake) Steps.setGoal(this.settings).catch(() => {});
    this.onChange?.();
  }
}

// A made-up fortnight of walking for ?fakesteps: quiet nights, a commute, an evening stroll.
function fakeDays() {
  const days = {}, now = new Date();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const hours = new Array(24).fill(0);
    for (let h = 7; h < 23; h++) {
      if (i === 0 && h > now.getHours()) break;
      const busy = h === 9 || h === 18 ? 900 : h === 20 ? (i % 3 ? 1400 : 200) : 150;
      hours[h] = Math.round(busy * (0.5 + ((i * 7 + h * 13) % 10) / 10));
    }
    days[dayKey(d)] = hours;
  }
  return days;
}
