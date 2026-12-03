// The week's ride goals (ride days, km, new streets), shown on the map's bottom card.

// ---------- the week ----------
// Goals for this week (from Monday): days ridden, distance, new streets. list: the rides kept.
export const GOALS = { days: 3, km: 30 };
export function weekGoals(list, now = new Date()) {
  const DAY = 864e5, today = new Date(now).setHours(0, 0, 0, 0);
  const monday = today - ((now.getDay() + 6) % 7) * DAY;
  const rides = list.filter((r) => r.start >= monday && r.kind !== 'walk');
  const days = new Set(rides.map((r) => new Date(r.start).setHours(0, 0, 0, 0))).size;
  const km = rides.reduce((t, r) => t + r.dist, 0) / 1000;
  const streets = rides.reduce((t, r) => t + (r.summary?.newStreets ?? 0), 0);
  return { days, km, streets };
}
