// Your habit targets, set in Settings → Habits and goals: focus minutes a day, glasses of water,
// and the bedtime that counts as sleeping on time (hours after midnight of the day before: 24 is
// midnight, 23.5 is 11:30 pm). The daily walk goal lives with the walk log (fitness.js).
const KEY = 'cityexplorar:goals';
export const GOAL_LIMITS = { focusMin: [5, 120, 5], water: [1, 12, 1], bedtime: [21, 26, 0.5] };

let goals = { focusMin: 25, water: 6, bedtime: 24 };
try { goals = { ...goals, ...JSON.parse(localStorage.getItem(KEY)) }; } catch {}

export const goal = (k) => goals[k];
export function setGoal(k, v) {
  const [lo, hi] = GOAL_LIMITS[k];
  goals[k] = Math.min(hi, Math.max(lo, v));
  try { localStorage.setItem(KEY, JSON.stringify(goals)); } catch {}
}
// 23.5 → "11:30 pm", 25 → "1:00 am"
export function clockOf(hours) {
  const h = Math.floor(hours) % 24, m = Math.round((hours % 1) * 60);
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}
