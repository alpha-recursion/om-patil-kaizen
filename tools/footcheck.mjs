// Checks walks laid onto footpaths: a made-up walk down a real path must stay on it with the foot
// graph, where the road graph pulls it onto a road. Also that road pieces keep their numbers.
//   npx esbuild tools/footcheck.mjs --bundle --platform=node --format=esm \
//     --define:import.meta.env.BASE_URL='"/"' --outfile=node_modules/.cache/checks/footcheck.mjs && node node_modules/.cache/checks/footcheck.mjs
import { readFileSync } from 'node:fs';
import { Graph } from '../src/route.js';

const buf = (f) => { const b = readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); };
const info = JSON.parse(readFileSync('public/graph.json', 'utf8')), foot = JSON.parse(readFileSync('public/foot.json', 'utf8'));
const toWorld = (tx, ty) => [(tx - info.x0) * 2320, (ty - info.y0) * 2320];
const road = buf('public/graph.bin'), add = buf('public/foot.bin');

// The same joining as routeworker.js loadFoot.
const N = info.nodes, E = info.edges;
const all = new Uint8Array((N + foot.nodes) * 8 + (E + foot.edges) * 9), r8 = new Uint8Array(road), a8 = new Uint8Array(add);
all.set(r8.subarray(0, N * 8));
all.set(a8.subarray(0, foot.nodes * 8), N * 8);
let at = (N + foot.nodes) * 8;
all.set(r8.subarray(N * 8, N * 8 + E * 8), at);
all.set(a8.subarray(foot.nodes * 8), at + E * 8);
at += (E + foot.edges) * 8;
all.set(r8.subarray(N * 8 + E * 8), at);
all.fill(info.classes.length, at + E);
const roads = new Graph(info, road, toWorld);
const both = new Graph({ ...info, nodes: N + foot.nodes, edges: E + foot.edges, classes: [...info.classes, 'path'] }, all.buffer, toWorld);

let bad = 0;
const check = (name, ok, note = '') => { if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${note}`); };

let same = true;
for (let e = 0; e < E; e += 97) same &&= roads.ends[e * 2] === both.ends[e * 2] && roads.ends[e * 2 + 1] === both.ends[e * 2 + 1];
check('road pieces keep their numbers', same);

// Walk chains of footpath pieces, picked at random.
let seed = 3;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const walks = [];
const adj = new Map();
for (let e = E; e < both.E; e++) {
  const a = both.ends[e * 2], b = both.ends[e * 2 + 1];
  if (a < N || b < N) continue;
  (adj.get(a) ?? adj.set(a, []).get(a)).push(b);
  (adj.get(b) ?? adj.set(b, []).get(b)).push(a);
}
for (const start of adj.keys()) {
  if (walks.length >= 25) break;
  const path = [start], seen = new Set(path);
  let len = 0;
  while (len < 200) {
    const n = path[path.length - 1], next = adj.get(n).find((m) => !seen.has(m));
    if (next === undefined) break;
    len += Math.hypot(both.x[next] - both.x[n], both.z[next] - both.z[n]);
    path.push(next);
    seen.add(next);
  }
  if (len < 200) continue;
  if (rnd() > 0.05) continue;
  walks.push(path);
}

const off = (line, path) => {
  let sum = 0;
  for (const [x, z] of line) {
    let best = Infinity;
    for (let i = 1; i < path.length; i++) {
      const ax = both.x[path[i - 1]], az = both.z[path[i - 1]], vx = both.x[path[i]] - ax, vz = both.z[path[i]] - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1)));
      best = Math.min(best, Math.hypot(x - ax - vx * t, z - az - vz * t));
    }
    sum += best;
  }
  return sum / line.length;
};
let onFoot = 0, onRoad = 0, footPieces = 0;
for (const path of walks) {
  const pts = [];
  for (let i = 1; i < path.length; i++) {
    const ax = both.x[path[i - 1]], az = both.z[path[i - 1]], bx = both.x[path[i]], bz = both.z[path[i]];
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az) / 5));
    for (let k = 0; k < n; k++) pts.push([ax + ((bx - ax) * k) / n + (rnd() - 0.5) * 6, az + ((bz - az) * k) / n + (rnd() - 0.5) * 6]);
  }
  const a = both.matchTrack(pts, [], true, true), b = roads.matchTrack(pts, [], true);
  onFoot += off(a.line, path);
  onRoad += off(b.line, path);
  footPieces += a.pieces.filter(([e]) => e >= E).length;
}
const n = walks.length || 1;
check('walks tried', walks.length >= 5, `(${walks.length})`);
check('foot graph keeps the walk on the path', onFoot / n < 4, `(${(onFoot / n).toFixed(1)} m off on average; roads only: ${(onRoad / n).toFixed(1)} m)`);
check('its pieces include footpaths', footPieces > 0, `(${footPieces})`);
console.log(bad ? `\n${bad} failed` : '\nall good');
process.exit(bad ? 1 : 0);
