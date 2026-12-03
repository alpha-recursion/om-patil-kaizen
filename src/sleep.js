// Sleep, guessed from when the screen was off (StepsPlugin.screenEvents, which needs Usage access).
// A night's sleep is the longest stretch with the screen off that starts between EVENING and
// MORNING and lasts MIN_SLEEP or more; a quick look at the phone (under GLANCE) doesn't break it.
// Each night is filed under the day you woke. Nights are kept once guessed (Android forgets the
// screen events after about a week), and times you fix stay as you set them.
import { goal } from './goals.js';
import { screenEvents } from './fitness.js';
import { dayKey } from './walkstreak.js';

const KEY = 'cityexplorar:sleep';
const H = 3600e3;
const MIN_SLEEP = 3 * H, GLANCE = 3 * 60e3;
const EVENING = 20, MORNING = 6; // hours a night's sleep may start between
// Asleep before the bedtime in Settings (goals.js: hours after the evening's midnight, 24 = midnight).

let nights = {}; // { "2026-11-07": { start, end, fixed } }
try { nights = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(nights)); } catch {} };

export const night = (key) => nights[key] ?? null;
export const allNights = () => nights;
export const onTime = (n) => {
  if (!n) return false;
  const d = new Date(n.start), hour = d.getHours() + d.getMinutes() / 60;
  return (hour < 12 ? hour + 24 : hour) < goal('bedtime');
};
export const sleptHours = (n) => (n.end - n.start) / H;

// Reads the screen's last week and guesses the nights in it. Returns false without Usage access.
export async function refreshSleep() {
  const events = await screenEvents(Date.now() - 8 * 24 * H);
  if (!events.length) return false;
  const off = [];
  let offAt = null;
  for (const [t, on] of events) {
    if (!on) offAt ??= t;
    else if (offAt != null) {
      const last = off[off.length - 1];
      if (last && offAt - last[1] < GLANCE) last[1] = t; // a glance: still the same stretch
      else off.push([offAt, t]);
      offAt = null;
    }
  }
  const best = {};
  for (const [start, end] of off) {
    const hour = new Date(start).getHours();
    if (end - start < MIN_SLEEP || (hour < EVENING && hour >= MORNING)) continue;
    const key = dayKey(new Date(end));
    if (!best[key] || end - start > best[key].end - best[key].start) best[key] = { start, end };
  }
  for (const [key, n] of Object.entries(best)) if (!nights[key]?.fixed) nights[key] = n;
  save();
  return true;
}

// Times you set: the night that ended on the morning of `key`. bed, wake: "HH:MM".
export function fixSleep(key, bed, wake) {
  const [y, m, d] = key.split('-').map(Number);
  const at = (hhmm, dayOffset) => {
    const [hh, mm] = hhmm.split(':').map(Number);
    return new Date(y, m - 1, d + dayOffset, hh, mm).getTime();
  };
  const start = at(bed, Number(bed.slice(0, 2)) >= 12 ? -1 : 0); // an evening bedtime was the day before
  const end = at(wake, 0);
  if (end <= start) return false;
  nights[key] = { start, end, fixed: true };
  save();
  return true;
}
