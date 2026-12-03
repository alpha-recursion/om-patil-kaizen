// Build-time step: the footpaths, steps and tracks of the bundled tiles, as an add-on to the road
// graph (public/foot.bin + foot.json), so walks can be laid onto paths as well as roads. The road
// graph stays as it is: bike routes and the roads-you've-ridden numbers don't change. New nodes are
// numbered after the road graph's, and path ends are joined to the nearest road point.
//   node tools/build-foot.mjs      (run after build-graph)
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUB = join(ROOT, 'public');
const manifest = JSON.parse(await readFile(join(PUB, 'tiles', 'manifest.json'), 'utf8'));
const info = JSON.parse(await readFile(join(PUB, 'graph.json'), 'utf8'));
const bin = await readFile(join(PUB, 'graph.bin'));
const roads = new Float32Array(bin.buffer.slice(bin.byteOffset, bin.byteOffset + info.nodes * 8));

const SKIP = new Set(['platform', 'corridor']); // inside stations and buildings
const TILE_M = 2320; // a z14 tile here is about this wide
const JOIN_END = 12 / TILE_M, JOIN_ANY = 3 / TILE_M; // reach to a road: from a path's end, from any point
const Q = 1 << 20;

const nodes = [], index = new Map(), edges = new Map();
const nodeAt = (x, y) => {
  const key = `${Math.round(x * Q)},${Math.round(y * Q)}`;
  let id = index.get(key);
  if (id === undefined) {
    id = nodes.length;
    nodes.push([x, y]);
    index.set(key, id);
  }
  return id;
};

for (const [tx, ty] of manifest.tiles) {
  const tile = new VectorTile(new Pbf(await readFile(join(PUB, 'tiles', String(manifest.z), String(tx), `${ty}.pbf`))));
  const layer = tile.layers.transportation;
  if (!layer) continue;
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i), { class: cls, subclass, brunnel } = f.properties;
    if (f.type !== 2 || (cls !== 'path' && cls !== 'track') || SKIP.has(subclass) || brunnel === 'tunnel') continue;
    for (const line of f.loadGeometry()) {
      for (let k = 1; k < line.length; k++) {
        const ax = line[k - 1].x / f.extent, ay = line[k - 1].y / f.extent;
        const bx = line[k].x / f.extent, by = line[k].y / f.extent;
        // Keep the tile's own part: a stretch reaching into the buffer round it belongs next door.
        if (Math.max(ax, bx) < 0 || Math.min(ax, bx) > 1 || Math.max(ay, by) < 0 || Math.min(ay, by) > 1) continue;
        const a = nodeAt(tx + ax - info.x0, ty + ay - info.y0), b = nodeAt(tx + bx - info.x0, ty + by - info.y0);
        if (a !== b) edges.set(a < b ? `${a},${b}` : `${b},${a}`, [a, b]);
      }
    }
  }
}

const degree = new Uint32Array(nodes.length);
for (const [a, b] of edges.values()) { degree[a]++; degree[b]++; }

// Road points on a grid, to join paths to.
const CELL = JOIN_END, grid = new Map();
const cell = (x, y) => `${Math.floor(x / CELL)},${Math.floor(y / CELL)}`;
for (let n = 0; n < info.nodes; n++) {
  const k = cell(roads[n * 2], roads[n * 2 + 1]);
  if (!grid.has(k)) grid.set(k, []);
  grid.get(k).push(n);
}
const links = [];
nodes.forEach(([x, y], n) => {
  const reach = degree[n] === 1 ? JOIN_END : JOIN_ANY;
  let best = -1, bestD = reach;
  const cx = Math.floor(x / CELL), cy = Math.floor(y / CELL);
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    for (const m of grid.get(`${cx + i},${cy + j}`) ?? []) {
      const d = Math.hypot(roads[m * 2] - x, roads[m * 2 + 1] - y);
      if (d < bestD) { bestD = d; best = m; }
    }
  }
  if (best >= 0) links.push([n, best]);
});

const N = nodes.length, E = edges.size + links.length;
const coords = Float32Array.from(nodes.flat());
const ends = new Uint32Array(E * 2);
let e = 0;
for (const [a, b] of edges.values()) { ends[e++] = info.nodes + a; ends[e++] = info.nodes + b; }
for (const [a, m] of links) { ends[e++] = info.nodes + a; ends[e++] = m; }
const buf = Buffer.concat([Buffer.from(coords.buffer), Buffer.from(ends.buffer)]);
await writeFile(join(PUB, 'foot.bin'), buf);
await writeFile(join(PUB, 'foot.json'), JSON.stringify({ nodes: N, edges: E, roadEdges: info.edges }));
console.log(`foot.bin: ${N} nodes, ${edges.size} path pieces, ${links.length} joins to roads, ${(buf.length / 1e6).toFixed(1)} MB`);
