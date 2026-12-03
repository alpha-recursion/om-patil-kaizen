// Heartbeats from the fingertip's colour over time. Samples: [{ t: ms, r, g }].
export const HZ = 30;
const MIN_IBI = 350, MAX_IBI = 1500; // 40–171 bpm

const median = (a) => {
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function movingAvg(x, w) {
  const c = [0];
  for (const v of x) c.push(c.at(-1) + v);
  const h = w >> 1;
  return x.map((_, i) => {
    const a = Math.max(0, i - h), b = Math.min(x.length, i + h + 1);
    return (c[b] - c[a]) / (b - a);
  });
}

function resample(samples, key) {
  const out = [];
  for (let t = samples[0].t, i = 0; t <= samples.at(-1).t; t += 1000 / HZ) {
    while (i < samples.length - 2 && samples[i + 1].t < t) i++;
    const a = samples[i], b = samples[i + 1] ?? a;
    out.push(b.t === a.t ? a[key] : a[key] + ((b[key] - a[key]) * (t - a.t)) / (b.t - a.t));
  }
  return out;
}

// Drift removed, smoothed, and flipped so each beat (more blood, darker) is a peak.
export function wave(samples, key = 'r') {
  const x = resample(samples, key);
  const base = movingAvg(x, Math.round(HZ * 1.5));
  return movingAvg(x.map((v, i) => base[i] - v), 7);
}

// The typical beat-to-beat gap in samples: the first strong self-similarity (later ones are every
// second beat).
function period(y) {
  const lo = Math.round((MIN_IBI / 1000) * HZ) - 1, ac = [];
  for (let k = lo; k <= Math.round((MAX_IBI / 1000) * HZ) + 1; k++) {
    let s = 0;
    for (let i = k; i < y.length; i++) s += y[i] * y[i - k];
    ac.push(s / (y.length - k));
  }
  const top = Math.max(...ac);
  const j = ac.findIndex((v, i) => i > 0 && v >= ac[i - 1] && v >= ac[i + 1] && v >= 0.5 * top);
  return j < 0 ? 0 : lo + j;
}

// Beat times in ms: the highest point within ±0.4 of a typical gap, refined between frames.
export function beats(y) {
  const r = Math.max(Math.round(0.4 * period(y)), Math.round((MIN_IBI / 1000) * HZ / 2)), out = [];
  for (let i = r; i < y.length - r; i++) {
    if (y.slice(i - r, i + r + 1).some((v, j) => v > y[i] || (v === y[i] && j < r))) continue;
    const d = y[i - 1] - 2 * y[i] + y[i + 1];
    out.push(((i + (d ? (0.5 * (y[i - 1] - y[i + 1])) / d : 0)) * 1000) / HZ);
  }
  return out;
}

// Gaps between beats, each marked usable when plausible and near the median.
export function intervals(times) {
  const ibi = times.slice(1).map((t, i) => t - times[i]);
  if (!ibi.length) return [];
  const m = median(ibi);
  return ibi.map((ms) => ({ ms, ok: ms >= MIN_IBI && ms <= MAX_IBI && Math.abs(ms - m) <= 0.25 * m }));
}

const shareOk = (ibi) => (ibi.length ? ibi.filter((b) => b.ok).length / ibi.length : 0);

// Red saturates under a bright flash, so take whichever channel gives cleaner beats.
const cleanest = (samples) => ['r', 'g'].map((k) => intervals(beats(wave(samples, k))))
  .reduce((a, b) => (shareOk(b) > shareOk(a) ? b : a));

export function analyse(samples) {
  if (samples.length < 2 || samples.at(-1).t - samples[0].t < 20000) return { error: 'short' };
  const ibi = cleanest(samples), ok = ibi.filter((b) => b.ok), share = shareOk(ibi);
  if (ok.length < 15 || share < 0.6) return { error: 'noisy' };
  const diffs = ibi.slice(1).flatMap((b, i) => (b.ok && ibi[i].ok ? [(b.ms - ibi[i].ms) ** 2] : []));
  return {
    bpm: Math.round(60000 / median(ok.map((b) => b.ms))),
    rmssd: diffs.length >= 10 ? Math.round(Math.sqrt(diffs.reduce((s, v) => s + v, 0) / diffs.length)) : null,
    quality: share >= 0.9 ? 'good' : share >= 0.75 ? 'fair' : 'poor',
  };
}

// The last few seconds: beats per minute (null until steady) and the share of clean beats.
export function live(samples) {
  if (samples.length < HZ * 5) return { bpm: null, share: 0 };
  const ibi = cleanest(samples), ok = ibi.filter((b) => b.ok), share = shareOk(ibi);
  return { bpm: ok.length >= 4 && share >= 0.8 ? Math.round(60000 / median(ok.map((b) => b.ms))) : null, share };
}
