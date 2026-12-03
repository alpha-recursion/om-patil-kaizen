// Build-time step: India's boundary as the Survey of India draws it (all of Jammu & Kashmir and
// Ladakh, Aksai Chin and the Shaksgam valley inside it), into public/india-border.json for the 2D
// map. The online tiles draw the de facto lines (the Line of Control, the Line of Actual Control);
// the map hides those and draws this outline instead, as maps in India must.
// Source: DataMeet's india-composite.geojson (CC-0), github.com/datameet/maps/tree/master/Country.
//   node tools/build-india-border.mjs
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'india-border.json');
const SRC = 'https://raw.githubusercontent.com/datameet/maps/master/Country/india-composite.geojson';
const TOL = 0.004; // degrees (~400 m): finer than the map shows at the zooms where the border draws
const MIN_RING = 0.05; // degrees: islets smaller than this across are left out

const r = await fetch(SRC);
if (!r.ok) throw new Error(`india-composite.geojson: HTTP ${r.status}`);
const gj = await r.json();

// Douglas–Peucker on [lon, lat] points.
function simplify(pts) {
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1e-12;
    let far = -1, best = TOL;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L;
      if (d > best) { best = d; far = i; }
    }
    if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

const rings = [];
const polys = gj.features.flatMap((f) => (f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates));
for (const poly of polys) {
  const ring = poly[0]; // the outer edge; holes are none in this file
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of ring) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  if (Math.max(x1 - x0, y1 - y0) < MIN_RING) continue;
  // A closed ring starts and ends on one point, which Douglas–Peucker can't split on: do two halves.
  const m = ring.length >> 1, pts = [...simplify(ring.slice(0, m + 1)), ...simplify(ring.slice(m)).slice(1)];
  rings.push(pts.flatMap(([x, y]) => [+x.toFixed(4), +y.toFixed(4)]));
}
await writeFile(OUT, JSON.stringify({ rings, source: 'DataMeet india-composite (CC-0), Survey of India boundary', built: new Date().toISOString().slice(0, 10) }));
console.log(`Done: ${rings.length} rings, ${rings.reduce((n, r) => n + r.length / 2, 0)} points`);
