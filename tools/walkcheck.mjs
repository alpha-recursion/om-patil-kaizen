// Checks walk recording against made-up walks with known answers: GPS noise that wanders the way
// real noise does, a street with corners, stops, a stretch of bad signal, a jump, a bike ride by
// mistake.
//   npx esbuild tools/walkcheck.mjs --bundle --platform=node --format=esm \
//     --define:import.meta.env.BASE_URL='"/"' --outfile=node_modules/.cache/checks/walkcheck.mjs && node node_modules/.cache/checks/walkcheck.mjs
import { Recorder } from '../src/trips.js';

globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
const proj = { ground: () => 1, toLonLat: (x, z) => [x / 1e5, z / 1e5] };

let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());

// A walk at 1.3 m/s, 0.7 m a step: an L-shaped path, then a stop if asked. Returns readings.
function walk({ metres = 1000, stopAt = -1, stopSecs = 0, noise = 5, accuracy = 8, withSteps = true, badFrom = -1, badTo = -1, jumpAt = -1 }) {
  const out = [];
  let nx = 0, nz = 0, along = 0, t = 0, chip = 5000, stopped = 0, part = 0;
  while (along < metres) {
    const stopping = stopAt >= 0 && along >= stopAt && stopped < stopSecs;
    if (stopping) stopped++;
    else {
      along += 1.3;
      part += 1.3 / 0.7;
      chip += Math.floor(part);
      part %= 1;
    }
    t++;
    nx = nx * 0.92 + gauss() * noise * 0.39; // noise that wanders slowly, about `noise` metres across
    nz = nz * 0.92 + gauss() * noise * 0.39;
    const half = metres / 2;
    const x = Math.min(along, half), z = Math.max(0, along - half);
    if (along >= badFrom && along < badTo) {
      if (withSteps) out.push({ x: 0, z: 0, accuracy: 90, speed: 0, heading: null, at: 1e6 + t * 1000, steps: chip, provider: 'gps' });
      continue;
    }
    const jump = Math.floor(along) === jumpAt ? 60 : 0;
    out.push({
      x: x + nx + jump, z: z + nz, accuracy, heading: null, at: 1e6 + t * 1000, provider: 'gps',
      speed: stopping ? Math.abs(gauss() * 0.5) : Math.max(0, 1.3 + gauss() * 0.7), // weak at this pace
      steps: withSteps ? chip : undefined,
    });
  }
  return { out, truth: metres, steps: chip - 5000 };
}

function run(readings) {
  const rec = new Recorder(proj);
  const now = Date.now;
  Date.now = () => 1e6;
  rec.start(0, 'walk');
  rec.stride = 0.7;
  for (const r of readings) {
    Date.now = () => r.at;
    rec.add(r);
  }
  Date.now = now;
  return rec.ride;
}

let bad = 0;
function check(name, value, lo, hi) {
  const ok = value >= lo && value <= hi;
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${Math.round(value * 100) / 100} (want ${lo}..${hi})`);
}
const off = (r, truth) => Math.abs(r.dist - truth) / truth * 100;
const spread = (r, f) => Math.max(...r.pts.map(f));

const plain = walk({ metres: 1000 }), a = run(plain.out);
check('plain walk: distance off by %', off(a, 1000), 0, 6);
check('plain walk: steps off by', Math.abs(a.steps - plain.steps), 0, 3);

for (let i = 0; i < 5; i++) {
  const w = walk({ metres: 800, noise: 8, accuracy: 12 });
  check(`noisy walk ${i}: distance off by %`, off(run(w.out), 800), 0, 10);
}

const stop = walk({ metres: 600, stopAt: 300, stopSecs: 300, noise: 6 }), b = run(stop.out);
check('5 min stop: distance off by %', off(b, 600), 0, 8);
check('5 min stop: steps off by', Math.abs(b.steps - stop.steps), 0, 3);

const lost = walk({ metres: 1000, badFrom: 300, badTo: 500 }), c = run(lost.out);
check('200 m of bad signal: distance off by %', off(c, 1000), 0, 8);
check('200 m of bad signal: steps off by', Math.abs(c.steps - lost.steps), 0, 3);

// A gap on the L's corner cuts it, so there the steps must measure what the straight hop misses.
const corner = walk({ metres: 1000, badFrom: 350, badTo: 650 }), e = run(corner.out);
check('300 m gap round a corner: distance off by %', off(e, 1000), 0, 8);
check('300 m gap round a corner: metres from steps', e.stepM ?? 0, 40, 120);

const jump = run(walk({ metres: 600, jumpAt: 200 }).out);
check('a 60 m jump: distance off by %', off(jump, 600), 0, 8);
check('a 60 m jump: furthest point from the path', spread(jump, ([lon]) => lon * 1e5), 0, 320);

const noSteps = walk({ metres: 800, withSteps: false }), d = run(noSteps.out);
check('no step counter: distance off by %', off(d, 800), 0, 12);
check('no step counter: steps', d.steps ?? 0, 0, 0);

// Without steps, the receiver's speed often reads nothing at this pace; the walk still counts.
const weak = walk({ metres: 800, withSteps: false }).out.map((r, i) => ({ ...r, speed: i % 3 ? 0 : r.speed }));
check('no step counter, weak speed: distance off by %', off(run(weak), 800), 0, 12);

// Standing still for ten minutes must add nothing.
const still = [];
for (let t = 1, nx = 0, nz = 0; t <= 600; t++) {
  nx = nx * 0.92 + gauss() * 2.5;
  nz = nz * 0.92 + gauss() * 2.5;
  still.push({ x: nx, z: nz, accuracy: 10, speed: Math.abs(gauss() * 0.6), heading: null, at: 1e6 + t * 1000, steps: 5000, provider: 'gps' });
}
check('standing 10 min: metres added', run(still).dist, 0, 5);

check('standing 10 min, no step counter: metres added', run(still.map((r) => ({ ...r, steps: undefined }))).dist, 0, 30);

// A bike or a bus by mistake: readings too fast are left out.
const fast = [];
for (let t = 1; t <= 120; t++) fast.push({ x: t * 9, z: 0, accuracy: 6, speed: 9, heading: null, at: 1e6 + t * 1000, steps: 5000, provider: 'gps' });
check('riding on a walk: metres added', run(fast).dist, 0, 0);

// A network position doesn't move the line.
const net = walk({ metres: 300 }).out;
net.splice(100, 0, { x: 500, z: 500, accuracy: 20, speed: 0, heading: null, at: net[99].at + 1, steps: net[99].steps, provider: 'network' });
check('network position: furthest point', spread(run(net), ([, lat]) => lat * 1e5), 0, 200);

console.log(bad ? `\n${bad} failed` : '\nall good');
process.exit(bad ? 1 : 0);
