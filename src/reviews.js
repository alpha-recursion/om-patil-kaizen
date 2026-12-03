// The weekly review on Me: what went well and what slipped come from the week's habits; the one
// thing to change is typed and kept here, one entry per week (keyed by its Monday).
const KEY = 'cityexplorar:reviews';

let all = {}; // { "2026-11-23": { change, well, slipped, at } }
try { all = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch {}

export const reviewOf = (monday) => all[monday] ?? null;
export const pastReviews = () => Object.entries(all).sort(([a], [b]) => (a < b ? 1 : -1));
export function saveReview(monday, entry) {
  all[monday] = { ...entry, at: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch {}
}
