// The Walking page's numbers (healthview.js): pace from recorded walks, and feet against wheels
// over the last 14 days.
import { rides, rideSecs } from './trips.js';

const paceText = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function computeInsights() {
  const all = rides.list(), since = Date.now() - 14 * 864e5;
  const walks = all.filter((r) => r.kind === 'walk');

  // Pace: walks of at least 100 m and a minute; the best between 4 and 30 min/km.
  let dist = 0, secs = 0, best = Infinity;
  for (const w of walks) {
    const d = w.dist || 0, t = rideSecs(w);
    if (d < 100 || t < 60) continue;
    dist += d;
    secs += t;
    const pace = t / (d / 1000);
    if (pace > 240 && pace < 1800) best = Math.min(best, pace);
  }

  const walkM = walks.filter((r) => r.start >= since).reduce((s, r) => s + (r.dist || 0), 0);
  const rideM = all.filter((r) => r.kind !== 'walk' && r.start >= since).reduce((s, r) => s + (r.dist || 0), 0);
  const walkPct = walkM + rideM ? Math.round((walkM / (walkM + rideM)) * 100) : 0;
  return {
    avgPace: dist ? paceText(secs / (dist / 1000)) : '–',
    bestPace: best < Infinity ? paceText(best) : '–',
    walkKm: walkM / 1000,
    rideKm: rideM / 1000,
    walkPct,
  };
}
