// Checks ride recording against made-up rides with known answers: noise that wanders the way real
// GPS noise does, wild jumps, a phone that understates its error, a gap, a stop, a pause by hand.
//   npx esbuild tools/kalmancheck.mjs --bundle --platform=node --format=esm \
//     --define:import.meta.env.BASE_URL='"/"' --outfile=node_modules/.cache/checks/kalmancheck.mjs && node node_modules/.cache/checks/kalmancheck.mjs
import { Recorder } from '../src/trips.js';
import { Kalman, smooth, simplify } from '../src/kalman.js';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const proj = { ground: () => 1, toLonLat: (x, z) => [x / 1e5, z / 1e5] };

let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

// A ride of `n` seconds at 9 m/s round square corners every 400 m. Returns readings and the truth.
function ride({ n = 600, sigma = 8, drift = 0.9, claimed = sigma * 1.5, jumps = 0, gapAt = -1, gapLen = 0, stopAt = -1, stopLen = 0 }) {
  const out = [], truth = [], fresh = Math.sqrt(1 - drift * drift);
  let ex = 0, ez = 0, along = 0;
  for (let t = 0; t < n; t++) {
    const stopped = stopAt >= 0 && t >= stopAt && t < stopAt + stopLen;
    if (!stopped) along += 9;
    const leg = Math.floor(along / 400), part = along - leg * 400, side = leg % 4;
    const base = [[0, 0], [400, 0], [400, 400], [0, 400]][side], dir = [[1, 0], [0, 1], [-1, 0], [0, -1]][side];
    const x = base[0] + dir[0] * part, z = base[1] + dir[1] * part;
    ex = drift * ex + fresh * gauss() * sigma;
    ez = drift * ez + fresh * gauss() * sigma;
    truth.push([x, z]);
    if (gapAt >= 0 && t >= gapAt && t < gapAt + gapLen) continue;
    const wild = jumps && t % jumps === jumps - 1 ? 120 : 0;
    out.push({
      x: x + ex + wild, z: z + ez, accuracy: claimed, at: 1e6 + t * 1000, truthAt: t,
      speed: stopped ? 0 : 9 + gauss() * 0.3,
      heading: stopped ? null : Math.atan2(-dir[0], -dir[1]) + gauss() * 0.14,
    });
  }
  return { out, truth, length: along };
}

const q = (a, p) => [...a].sort((m, n) => m - n)[Math.floor(p * (a.length - 1))];
const report = (name, e) => console.log(`     ${name.padEnd(20)} median ${q(e, 0.5).toFixed(1)} m  p90 ${q(e, 0.9).toFixed(1)}  worst ${Math.max(...e).toFixed(1)}`);
function compare(title, r) {
  console.log(title);
  const off = (x, z, f) => Math.hypot(x - r.truth[f.truthAt][0], z - r.truth[f.truthAt][1]);
  report('raw', r.out.map((f) => off(f.x, f.z, f)));
  for (const [name, adapt] of [['filter, reported', false], ['filter, adaptive', true]]) {
    const k = new Kalman(3, undefined, adapt);
    report(name, r.out.map((f) => { k.feed(f); return off(k.x, k.z, f); }));
  }
  const line = smooth(r.out, 3);
  report('smoothed', r.out.map((f, i) => off(line[i][0], line[i][1], f)));
}

let bad = 0;
function check(name, value, lo, hi) {
  const ok = value >= lo && value <= hi;
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${Math.round(value * 100) / 100} (want ${lo}..${hi})`);
}
function record(readings, during) {
  const rec = new Recorder(proj), now = Date.now;
  Date.now = () => 1e6;
  rec.start(0, 'ride');
  readings.forEach((r, i) => {
    Date.now = () => r.at;
    during?.(rec, r, i);
    rec.add(r);
  });
  const before = { dist: rec.ride.dist, n: rec.ride.pts.length, top: Math.max(...rec.ride.pts.map((p) => p[3])) };
  Date.now = () => readings[readings.length - 1].at;
  const out = rec.stop(() => 0);
  Date.now = now;
  return { r: out, before };
}

compare('Plain ride, fresh noise', ride({ drift: 0 }));
compare('Plain ride, wandering noise', ride({}));
compare('Phone claims 5 m, really 15 m', ride({ sigma: 15, claimed: 5 }));
compare('A 120 m jump every 30 s', ride({ jumps: 30 }));

const a = ride({}), A = record(a.out);
check('plain ride: raw km off by %', Math.abs(A.before.dist - a.length) / a.length * 100, 0, 30);
console.log(`     raw ${Math.round(A.before.dist)} m, smoothed ${Math.round(A.r.dist)} m, true ${a.length} m`);
check('plain ride: smoothed km off by %', Math.abs(A.r.dist - a.length) / a.length * 100, 0, Math.abs(A.before.dist - a.length) / a.length * 100);
check('plain ride: share of points left', A.r.pts.length / A.before.n, 0.05, 0.75);
check('plain ride: top speed kept (m/s lost)', A.before.top - Math.max(...A.r.pts.map((p) => p[3])), 0, 0.5);

const j = ride({ jumps: 30 }), J = record(j.out);
check('jumps: km off by %', Math.abs(J.r.dist - j.length) / j.length * 100, 0, 8);

const g = ride({ gapAt: 200, gapLen: 20 }), G = record(g.out);
check('20 s gap: km off by %', Math.abs(G.r.dist - g.length) / g.length * 100, 0, 8);
const g2 = ride({ gapAt: 200, gapLen: 60 }), G2 = record(g2.out);
check('60 s gap: km found (a tunnel is a straight hop)', G2.r.dist / g2.length, 0.85, 1.1);
const g3 = ride({ gapAt: 200, gapLen: 300 }), G3 = record(g3.out);
check('5 min gap (trips joined): line breaks', G3.r.gaps.length, 1, 1);

const s = ride({ stopAt: 300, stopLen: 15 }), S = record(s.out);
check('15 s at a signal: km off by %', Math.abs(S.r.dist - s.length) / s.length * 100, 0, 8);

// A sustained move the filter doesn't believe at first must still be followed.
const shift = ride({ drift: 0, sigma: 4 });
shift.out.forEach((f, i) => { if (i > 200) f.x += 200; });
const k = new Kalman(3);
shift.out.forEach((f) => k.feed(f));
check('reading jumps 200 m and stays: filter ends off by', Math.hypot(k.x - shift.out.at(-1).x, k.z - shift.out.at(-1).z), 0, 12);

// A pause by hand stays a break in the line, in the right place after thinning.
const p = ride({ n: 400 }), half = Math.floor(p.out.length / 2);
const P = record(p.out, (rec, r, i) => { if (i === half) { rec.pause('user', r.at); rec.resume(r.at + 1); } });
check('pause by hand: pieces', P.r.gaps.length, 1, 1);
const g0 = P.r.gaps[0], before0 = P.r.pts[g0 - 1][2], after0 = P.r.pts[g0][2];
check('pause by hand: break sits at the pause (s)', Math.abs((before0 + after0) / 2 - half), 0, 15);

check('out of order: ignored', (() => { const f = new Kalman(3); f.feed({ x: 0, z: 0, accuracy: 5, at: 2000 }); return f.feed({ x: 9, z: 9, accuracy: 5, at: 1000 }) ? 1 : 0; })(), 0, 0);
check('thinning: 2 points stay', simplify([{ x: 0, z: 0, t: 0, v: -1 }, { x: 9, z: 0, t: 1, v: -1 }], 3, 60).length, 2, 2);
check('thinning: one point stays', simplify([{ x: 0, z: 0, t: 0, v: -1 }], 3, 60).length, 1, 1);
check('thinning: long straight is split', simplify(Array.from({ length: 50 }, (_, i) => ({ x: i * 10, z: 0, t: i, v: -1 })), 3, 60).length, 9, 20);
check('smoother: empty', smooth([], 3).length, 0, 0);

console.log(bad ? `\n${bad} failed` : '\nall good');
process.exit(bad ? 1 : 0);
