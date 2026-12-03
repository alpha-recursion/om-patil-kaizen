// The six habits behind Home. Walk, Focus and Heart come from what the app already
// saves (sleep: sleep.js); only water and workouts are kept here. A good day is any GOOD_DAY of the six.
import { dayKey, streakOf } from './walkstreak.js';
import { goal } from './goals.js';

const KEY = 'cityexplorar:habits';
export const GOOD_DAY = 3;
// The targets can change in Settings: read them live, not once.
export let FOCUS_MIN = goal('focusMin'), WATER_GLASSES = goal('water');
export function readGoals() { FOCUS_MIN = goal('focusMin'); WATER_GLASSES = goal('water'); }

let days = {}; // { "2026-11-05": { water, workout } }
try { days = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(days)); } catch {} };

export const logged = (key) => days[key] ?? {};

// Glasses can't go below none; past the target they keep counting.
export function addWater(key, n = 1) {
  const e = (days[key] ??= {});
  e.water = Math.max(0, (e.water ?? 0) + n);
  save();
  return e.water;
}
export function toggleWorkout(key) {
  const e = (days[key] ??= {});
  e.workout = !e.workout;
  save();
  return e.workout;
}

export function focusByDay(entries) {
  const out = {};
  for (const e of entries) {
    if (e.kind !== 'focus') continue;
    const k = dayKey(new Date(e.start));
    out[k] = (out[k] ?? 0) + e.minutes;
  }
  return out;
}
export function heartByDay(readings) {
  const out = {};
  for (const r of readings) if (r.quality !== 'poor') out[dayKey(new Date(r.t))] = true;
  return out;
}

// One day. walked: { km, goal } from the walk log; logged: this module's entry for the day.
export function dayHabits({ walked, focusMin = 0, heart = false, slept = false, logged = {} }) {
  const done = {
    walk: !!walked && walked.km >= walked.goal,
    focus: focusMin >= FOCUS_MIN,
    heart,
    sleep: slept,
    water: (logged.water ?? 0) >= WATER_GLASSES,
    workout: !!logged.workout,
  };
  const count = Object.values(done).filter(Boolean).length;
  return { ...done, count, good: count >= GOOD_DAY };
}

// Every day anything happened. walks: the walk log's days; focus and heart: as made above; sleep:
// { day: true } for nights asleep on time.
export function habitDays({ walks, focus, heart, sleep = {} }, logged = days) {
  const out = {};
  for (const k of new Set([walks, focus, heart, sleep, logged].flatMap(Object.keys))) {
    out[k] = dayHabits({ walked: walks[k], focusMin: focus[k], heart: !!heart[k], slept: !!sleep[k], logged: logged[k] });
  }
  return out;
}

// The walking streak's rules, with habits done in place of kilometres.
export const goodStreak = (all, today = dayKey()) => streakOf(
  Object.fromEntries(Object.entries(all).map(([k, d]) => [k, { km: d.count, goal: GOOD_DAY }])),
  today,
);

// This week's seven day keys, Monday first.
export function weekKeys(now = new Date()) {
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return dayKey(d);
  });
}
export const weekCount = (all, habit, now = new Date()) => weekKeys(now).filter((k) => all[k]?.[habit]).length;
