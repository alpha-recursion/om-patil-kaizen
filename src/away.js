// Roads ridden outside Pune, anywhere in India. There's no bundled road list there to lay a ride
// on (areas.js), so the ride's own line is kept and painted instead, with its GPS zig-zag taken out
// (simplified to within TOLERANCE). Kept apart from the rides, which only hold the latest 60.
const KEY = 'cityexplorar:away';
const TOLERANCE = 8; // metres
// India with a margin (west, south, east, north).
const INDIA = [68, 6, 97.5, 37.5];

let lines = [];
try { lines = JSON.parse(localStorage.getItem(KEY)) ?? []; } catch {}
let fresh = !localStorage.getItem(KEY);

// Douglas–Peucker over [lon, lat] points, in local metres.
function simplify(pts) {
  if (pts.length < 3) return pts;
  const kx = 111320 * Math.cos((pts[0][1] * Math.PI) / 180), ky = 110540;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = pts[a][0] * kx, ay = pts[a][1] * ky, dx = pts[b][0] * kx - ax, dy = pts[b][1] * ky - ay;
    const len = Math.hypot(dx, dy) || 1;
    let far = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] * kx - ax) * dy - (pts[i][1] * ky - ay) * dx) / len;
      if (d > far) { far = d; at = i; }
    }
    if (far > TOLERANCE) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

export const away = {
  version: 0,
  // [{ id, at (when ridden, ms), walk, runs: [[lon, lat, lon, lat, ...], ...] }]
  lines: () => lines,
  // A finished ride: its stretches in India and outside Pune (inPune(lon, lat)) are kept.
  add(r, inPune) {
    if (!r.pts || lines.some((l) => l.id === r.id)) return;
    const runs = [];
    let run = [];
    const gaps = new Set(r.gaps ?? []);
    const close = () => {
      if (run.length > 1) runs.push(simplify(run).flatMap(([lon, lat]) => [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5]));
      run = [];
    };
    r.pts.forEach(([lon, lat], i) => {
      if (gaps.has(i)) close();
      const inIndia = lon >= INDIA[0] && lon <= INDIA[2] && lat >= INDIA[1] && lat <= INDIA[3];
      if (inIndia && !inPune(lon, lat)) run.push([lon, lat]);
      else close();
    });
    close();
    if (!runs.length) return;
    lines.push({ id: r.id, at: r.end, walk: r.kind === 'walk', runs });
    this.version++;
    try { localStorage.setItem(KEY, JSON.stringify(lines)); } catch {}
  },
  // The first time: the rides already kept.
  backfill(rides, inPune) {
    if (!fresh) return;
    fresh = false;
    for (const r of rides) this.add(r, inPune);
    try { localStorage.setItem(KEY, JSON.stringify(lines)); } catch {}
  },
};
