// Build-time step: bake a routable road graph of all of Pune from the bundled map tiles into
// public/graph.bin (+ graph.json), so GPS mode can find routes offline.
//   npm run build-graph      (run after fetch-tiles)
// Nodes are road points in z14 tile coordinates relative to the bundle's first tile; edges join
// consecutive points of a road, with its class and whether it is one-way.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TILES = join(ROOT, 'public', 'tiles');
const manifest = JSON.parse(await readFile(join(TILES, 'manifest.json'), 'utf8'));

// Classes a bike can ride, in the order stored in each edge (index = class id).
const CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service', 'busway'];
// One-way rules are kept on the main roads (mostly dual carriageways); lanes and service roads
// are often tagged loosely, so both ways stay open there.
const ONEWAY_CLASSES = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary']);
const Q = 4096; // key grid per tile, about 0.57 m
const BORDER_Q = 1024; // coarser along tile edges, where neighbouring tiles' clipped lines meet

const x0 = Math.min(...manifest.tiles.map((t) => t[0])), y0 = Math.min(...manifest.tiles.map((t) => t[1]));
const nodes = []; // [x, y] relative tile coordinates
const index = new Map(); // key -> node id
const edges = new Map(); // "a,b" (a < b) -> { a, b, cls, oneway: 0 | 1 (a->b only) | -1 (b->a only) }

function nodeAt(tx, ty) {
  const onX = Math.abs(tx - Math.round(tx)) < 1e-9, onY = Math.abs(ty - Math.round(ty)) < 1e-9;
  const kx = Math.round(tx * (onY ? BORDER_Q : Q)), ky = Math.round(ty * (onX ? BORDER_Q : Q));
  const key = `${onY ? 'b' : ''}${kx},${onX ? 'b' : ''}${ky}`;
  let id = index.get(key);
  if (id === undefined) {
    id = nodes.length;
    nodes.push([tx - x0, ty - y0]);
    index.set(key, id);
  }
  return id;
}

// Liang–Barsky clip of segment a-b to the unit tile [0, 1]², as [t0, t1] or null.
function clip(ax, ay, bx, by) {
  let t0 = 0, t1 = 1;
  const dx = bx - ax, dy = by - ay;
  for (const [p, q] of [[-dx, ax], [dx, 1 - ax], [-dy, ay], [dy, 1 - ay]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return t0 < t1 ? [t0, t1] : null;
}

let segments = 0;
for (const [tx, ty] of manifest.tiles) {
  const tile = new VectorTile(new Pbf(await readFile(join(TILES, String(manifest.z), String(tx), `${ty}.pbf`))));
  const layer = tile.layers.transportation;
  if (!layer) continue;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i);
    const cls = CLASSES.indexOf(f.properties.class);
    if (f.type !== 2 || cls < 0 || f.properties.brunnel === 'tunnel') continue;
    const oneway = ONEWAY_CLASSES.has(f.properties.class) ? Number(f.properties.oneway) || 0 : 0;
    for (const line of f.loadGeometry()) {
      for (let k = 1; k < line.length; k++) {
        const ax = line[k - 1].x / f.extent, ay = line[k - 1].y / f.extent;
        const bx = line[k].x / f.extent, by = line[k].y / f.extent;
        const c = clip(ax, ay, bx, by); // keep only this tile's own part (tiles overlap in a buffer)
        if (!c) continue;
        const a = nodeAt(tx + ax + (bx - ax) * c[0], ty + ay + (by - ay) * c[0]);
        const b = nodeAt(tx + ax + (bx - ax) * c[1], ty + ay + (by - ay) * c[1]);
        if (a === b) continue;
        const [lo, hi] = a < b ? [a, b] : [b, a];
        const dir = oneway === 0 ? 0 : (oneway > 0) === (a < b) ? 1 : -1;
        const key = `${lo},${hi}`;
        const old = edges.get(key);
        // The same stretch from two features: keep it two-way if either says so.
        if (!old) edges.set(key, { a: lo, b: hi, cls, oneway: dir });
        else if (old.oneway !== dir) old.oneway = 0;
        segments++;
      }
    }
  }
}

// The tiles simplify road shapes, so a side road often ends a little short of (or past) the
// road it joins, without a shared point. Join every loose end to the nearest road within SNAP,
// splitting that road where they meet.
const SNAP = 4 / 2320; // metres in tile units (a z14 tile here is about 2.32 km wide)
const list = [...edges.values()];
const degree = new Uint32Array(nodes.length + list.length);
for (const { a, b } of list) { degree[a]++; degree[b]++; }
const CELL = 30 / 2320;
const grid = new Map(); // cell -> edge indices
const cellKey = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
const addToGrid = (i) => {
  const { a, b } = list[i];
  const [ax, ay] = nodes[a], [bx, by] = nodes[b];
  for (let cx = Math.floor(Math.min(ax, bx) / CELL); cx <= Math.floor(Math.max(ax, bx) / CELL); cx++) {
    for (let cy = Math.floor(Math.min(ay, by) / CELL); cy <= Math.floor(Math.max(ay, by) / CELL); cy++) {
      const k = `${cx},${cy}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(i);
    }
  }
};
list.forEach((_, i) => addToGrid(i));
let joined = 0;
for (let n = 0; n < nodes.length; n++) {
  if (degree[n] !== 1) continue;
  const [px, py] = nodes[n];
  let best = null;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const k = `${Math.floor(px / CELL) + dx},${Math.floor(py / CELL) + dy}`;
    for (const i of grid.get(k) ?? []) {
      const ed = list[i];
      if (!ed || ed.a === n || ed.b === n) continue;
      const [ax, ay] = nodes[ed.a], [bx, by] = nodes[ed.b];
      const vx = bx - ax, vy = by - ay, l2 = vx * vx + vy * vy || 1e-18;
      const t = Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / l2));
      const d = Math.hypot(px - ax - vx * t, py - ay - vy * t);
      if (d < SNAP && (!best || d < best.d)) best = { d, i, t };
    }
  }
  if (!best) continue;
  const ed = list[best.i];
  const segLen = Math.hypot(nodes[ed.b][0] - nodes[ed.a][0], nodes[ed.b][1] - nodes[ed.a][1]);
  let m; // the node on that road to join to
  if (best.t * segLen < SNAP / 4) m = ed.a;
  else if ((1 - best.t) * segLen < SNAP / 4) m = ed.b;
  else {
    m = nodes.length;
    nodes.push([nodes[ed.a][0] + (nodes[ed.b][0] - nodes[ed.a][0]) * best.t, nodes[ed.a][1] + (nodes[ed.b][1] - nodes[ed.a][1]) * best.t]);
    const second = { a: m, b: ed.b, cls: ed.cls, oneway: ed.oneway };
    ed.b = m; // the first half keeps the edge, the second half is new
    list.push(second);
    addToGrid(list.length - 1);
    degree[m] += 2;
  }
  if (m === n) continue;
  list.push({ a: n, b: m, cls: ed.cls, oneway: 0 });
  addToGrid(list.length - 1);
  degree[n]++;
  degree[m]++;
  joined++;
}
console.log(`joined ${joined} loose road ends`);
edges.clear();
list.forEach((ed, i) => edges.set(i, ed));

const N = nodes.length, E = edges.size;
const coords = new Float32Array(N * 2);
nodes.forEach(([x, y], i) => { coords[i * 2] = x; coords[i * 2 + 1] = y; });
const ends = new Uint32Array(E * 2);
const info = new Uint8Array(E); // class in the low 4 bits, one-way in bits 4-5 (1: a->b, 2: b->a)
let e = 0;
for (const { a, b, cls, oneway } of edges.values()) {
  ends[e * 2] = a;
  ends[e * 2 + 1] = b;
  info[e] = cls | (oneway === 1 ? 16 : oneway === -1 ? 32 : 0);
  e++;
}
const buf = Buffer.concat([Buffer.from(coords.buffer), Buffer.from(ends.buffer), Buffer.from(info.buffer)]);
await writeFile(join(ROOT, 'public', 'graph.bin'), buf);
await writeFile(join(ROOT, 'public', 'graph.json'), JSON.stringify({ z: manifest.z, x0, y0, nodes: N, edges: E, classes: CLASSES }));
console.log(`graph.bin: ${N} nodes, ${E} edges from ${segments} segments, ${(buf.length / 1e6).toFixed(1)} MB`);
