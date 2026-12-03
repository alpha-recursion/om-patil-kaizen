// What a heart reading means: general bands for heart rate, and both numbers against your own
// normal from morning readings, the way Garmin and WHOOP judge HRV.
const DAY = 864e5;
export const LEARN = 7;

const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

// Your usual range from the last 30 days of morning readings before `before`; { count } while learning.
export function normal(list, key, before = Infinity, now = Date.now()) {
  const v = list.filter((r) => r.morning && r.quality !== 'poor' && r[key] != null && r.t < before && now - r.t < 30 * DAY).map((r) => r[key]);
  if (v.length < LEARN) return { count: v.length };
  const m = mean(v), sd = Math.max(Math.sqrt(mean(v.map((x) => (x - m) ** 2))), key === 'bpm' ? 3 : 5);
  return { count: v.length, lo: Math.round(m - sd), hi: Math.round(m + sd) };
}

const place = (v, n) => (v == null || n.lo == null ? null : v < n.lo ? 'below' : v > n.hi ? 'above' : 'within');
export const hrBand = (bpm) => (bpm < 50 ? 'low' : bpm < 60 ? 'fit' : bpm <= 100 ? 'typical' : 'high');

export function explain(r, list, now = Date.now()) {
  const hrN = normal(list, 'bpm', r.t, now), hrvN = normal(list, 'rmssd', r.t, now);
  const hr = place(r.bpm, hrN), hrv = place(r.rmssd, hrvN);
  const strain = (hr === 'above') + (hrv === 'below');
  const out = { hr, hrv, hrN, hrvN, band: hrBand(r.bpm), doctor: r.morning && (r.bpm > 100 || r.bpm < 45) };
  if (r.quality === 'poor') return { ...out, headline: 'Unclear reading', tip: 'Lay the phone flat and rest your fingertip on it without pressing, then measure again.' };
  if (!r.morning) return { ...out, headline: 'Daytime reading', tip: 'Only readings right after waking count toward your normal, since activity, food and coffee raise the pulse.' };
  if (hrN.lo == null) return { ...out, headline: `Learning your normal · ${Math.min(hrN.count + 1, LEARN)} of ${LEARN} mornings`, tip: 'Measure right after waking, before coffee, for a week. Then each reading is compared with your own usual range.' };
  if (strain) return { ...out, headline: strain === 2 ? 'Your body seems under strain today' : 'A little off your usual today', tip: 'Go easy today. Sleep, water and an easy walk help; a late night or alcohol often shows up like this.' };
  return { ...out, headline: hr === 'below' || hrv === 'above' ? 'Well recovered today' : 'About your usual', tip: 'A good day for a longer walk. Regular walking lowers resting heart rate and raises HRV over the weeks.' };
}
