// What recorded walks add up to: a log of each day's walking, and from it the
// streak, records, badges and the virtual journey. Only recorded walks count; all-day steps never do.
// The log is kept apart from the rides because only the latest rides are kept. Each day remembers
// the goal it was walked against, so raising the goal doesn't undo past days.
import { rideSecs } from './trips.js';
import { hourAt } from './clock.js';

const KEY = 'cityexplorar:walklog', EARNED_KEY = 'cityexplorar:walkbadges';
const SUNRISE = [5, 7]; // hours a walk must start between to count as a sunrise walk
const PACE_MIN_KM = 1; // a walk this long at least can set the best pace

// "2026-11-02" for a date, in the phone's own time zone (as StepStore.java keys its days).
export const dayKey = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dateOf = (key) => {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const mondayOf = (date) => {
  const d = new Date(date);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return dayKey(d);
};
const read = (key) => {
  try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
};
const write = (key, value) => {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
};

export const JOURNEY = [['Talegaon', 33], ['Lonavala', 64], ['Khandala', 68], ['Panvel', 118], ['Mumbai', 150]]; // km from Pune

export const BADGES = [
  ...[3, 7, 14, 30, 100].map((n) => ({ id: `streak${n}`, name: `${n} days in a row`, got: (s) => s.best >= n })),
  { id: 'day5', name: '5 km in a day', got: (s) => s.bestDay >= 5 },
  ...[50, 100, 500].map((n) => ({ id: `total${n}`, name: `${n} km walked`, got: (s) => s.total >= n })),
  { id: 'sunrise', name: 'A walk at sunrise', got: (s) => s.sunrise },
  ...JOURNEY.map(([name, km]) => ({ id: `to${name}`, name: `Walked to ${name}`, got: (s) => s.total >= km })),
];

// The streak over `days` ({ "2026-11-02": { km, goal } }): days in a row with the goal met. One
// missed day a week is forgiven by itself (a freeze); today isn't missed until it's over.
// -> { now, best, freezeLeft }
export function streakOf(days, today = dayKey()) {
  const keys = Object.keys(days).sort();
  let now = 0, best = 0, frozenWeek = null;
  if (keys.length) {
    for (let d = dateOf(keys[0]); dayKey(d) <= today; d.setDate(d.getDate() + 1)) {
      const key = dayKey(d), e = days[key];
      if (e && e.km >= e.goal) best = Math.max(best, ++now);
      else if (key === today) break;
      else if (now && frozenWeek !== mondayOf(d)) frozenWeek = mondayOf(d);
      else now = 0;
    }
  }
  return { now, best, freezeLeft: frozenWeek === mondayOf(dateOf(today)) ? 0 : 1 };
}

export class WalkLog {
  constructor() {
    this.days = read(KEY) ?? {};
    this.earned = read(EARNED_KEY); // { id: when } ; null: never worked out
  }

  // Bring the log up to date with the rides kept (list), newest first. Days older than the oldest
  // ride kept stay as logged. Returns the badges just earned.
  sync(list, goalKm) {
    const from = list.length ? dayKey(new Date(list[list.length - 1].start)) : null;
    const old = this.days;
    this.days = {};
    for (const [k, v] of Object.entries(old)) if (!from || k < from) this.days[k] = v;
    for (const r of list) {
      if (r.kind !== 'walk') continue;
      const k = dayKey(new Date(r.start)), km = (r.dist || 0) / 1000, hour = hourAt(r.start);
      const e = (this.days[k] ??= { km: 0, goal: old[k]?.goal ?? goalKm, longest: 0, pace: 0, streets: 0, sunrise: false });
      e.km += km;
      e.longest = Math.max(e.longest, km);
      e.streets += r.summary?.newStreets ?? 0;
      e.sunrise ||= hour >= SUNRISE[0] && hour < SUNRISE[1];
      if (km >= PACE_MIN_KM) {
        const pace = rideSecs(r) / km;
        if (!e.pace || pace < e.pace) e.pace = pace;
      }
    }
    write(KEY, this.days);
    const s = this.stats, quiet = !this.earned, fresh = [];
    this.earned ??= {};
    for (const b of BADGES) {
      if (this.earned[b.id] || !b.got(s)) continue;
      this.earned[b.id] = Date.now();
      if (!quiet) fresh.push(b); // what was walked before badges existed isn't announced
    }
    write(EARNED_KEY, this.earned);
    return fresh;
  }

  // Everything the Health tab and Me show, and what the badges go by.
  get stats() {
    const list = Object.entries(this.days), weeks = {};
    const s = { ...streakOf(this.days), total: 0, bestDay: 0, bestWeek: 0, longest: 0, pace: 0, streets: 0, sunrise: false };
    for (const [k, e] of list) {
      s.total += e.km;
      s.bestDay = Math.max(s.bestDay, e.km);
      s.longest = Math.max(s.longest, e.longest);
      s.streets += e.streets;
      s.sunrise ||= e.sunrise;
      if (e.pace && (!s.pace || e.pace < s.pace)) s.pace = e.pace;
      const w = mondayOf(dateOf(k));
      weeks[w] = (weeks[w] ?? 0) + e.km;
      s.bestWeek = Math.max(s.bestWeek, weeks[w]);
    }
    return s;
  }
}
