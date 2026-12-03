// The road graph baked by tools/build-graph.mjs (public/graph.bin): it lays recorded rides onto
// the roads (matchTrack), answers "nearest point on a road" to snap GPS to the streets, and finds
// the area each road belongs to (areaTable). It doesn't plan routes: directions are Google Maps'.
//
// The graph (330k junctions, 350k road pieces) is built and searched in a worker
// (routeworker.js): on the phone building it froze the screen for over a second just as the
// loading screen faded, The main thread
// gets back only the arrays it reads every frame (road pieces and their grid, for roadsNear).
import { areaNameAt } from './areas.js';

// Road width in metres by graph class (graph.json classes; 'path' is the footpaths').
const ROAD_W = {
  motorway: 16, trunk: 14, primary: 12, secondary: 10, tertiary: 8, minor: 6, service: 4, busway: 6, path: 1.6,
};
const CELL = 60; // metres per cell of the road-segment grid
const AREA_CELL = 250; // metres per cell of the area lookup (areaTable)
const SKIP_CLASSES = new Set([6, 7]); // service, busway: don't count towards an area
// Laying a ride onto the roads (Graph.matchTrack): roads within MATCH_R metres of a reading are
// its candidates (the nearest MATCH_K); GPS error of about MATCH_SIGMA metres is normal, and a way
// along the roads MATCH_BETA metres longer than the straight hop costs as much as that error.
// A reading within MATCH_WIDE of a road's half width counts as on it (not the whole width: a
// divided road is two one-way roads about 12 m apart, and the near one should clearly win).
// Roads that meet in life don't always share a junction in the map data (a side road joined to
// only the far half of a divided road), so a hop straight across to a road not joined within
// reach is allowed, at MATCH_JUMP: a few readings clearly on the other road outweigh it.
const MATCH_R = 30, MATCH_K = 5, MATCH_SIGMA = 5, MATCH_BETA = 5, MATCH_WIDE = 0.5, MATCH_JUMP = 6;
// On foot you often walk where nothing is mapped, so a road must be closer to claim the line.
const MATCH_R_FOOT = 15;

// A grid of CELL-metre cells over a box, its items in one flat array (compressed rows):
// cell i holds items[start[i] .. start[i + 1]).
function makeGrid(x0, z0, x1, z1, cell = CELL) {
  const gx = Math.floor(x0 / cell), gz = Math.floor(z0 / cell);
  const nx = Math.floor(x1 / cell) - gx + 1, nz = Math.floor(z1 / cell) - gz + 1;
  return { cell, gx, gz, nx, nz, start: new Uint32Array(nx * nz + 1), items: null };
}
// The cell (column cx, row cz in world cells) of a grid, or -1 outside it.
function cellOf(g, cx, cz) {
  const i = cx - g.gx, j = cz - g.gz;
  return i < 0 || j < 0 || i >= g.nx || j >= g.nz ? -1 : j * g.nx + i;
}
// Fill a grid from `each(add)`, which calls add(cell, item) for every entry, twice over.
function fillGrid(g, each) {
  const { start } = g;
  each((c) => start[c + 1]++);
  for (let i = 0; i < start.length - 1; i++) start[i + 1] += start[i];
  g.items = new Uint32Array(start[start.length - 1]);
  const at = start.slice(0, -1);
  each((c, item) => { g.items[at[c]++] = item; });
}

// The whole graph and its searches. Built in the worker (or in-thread by Router.build, for the
// node tools); `toWorld(tx, ty)` is the projection's.
export class Graph {
  constructor(info, buf, toWorld) {
    const N = info.nodes, E = info.edges;
    const C = CELL;
    const coords = new Float32Array(buf, 0, N * 2);
    const ends = new Uint32Array(buf, N * 8, E * 2);
    const flags = new Uint8Array(buf, N * 8 + E * 8, E);
    // World positions of the nodes, and the box round them.
    const x = new Float32Array(N), z = new Float32Array(N);
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (let i = 0; i < N; i++) {
      [x[i], z[i]] = toWorld(info.x0 + coords[i * 2], info.y0 + coords[i * 2 + 1]);
      if (x[i] < x0) x0 = x[i];
      if (x[i] > x1) x1 = x[i];
      if (z[i] < z0) z0 = z[i];
      if (z[i] > z1) z1 = z[i];
    }
    // Grid of road segments (every edge, either direction), for nearest-point-on-a-road lookups.
    const segs = makeGrid(x0, z0, x1, z1, C);
    fillGrid(segs, (add) => {
      for (let e = 0; e < E; e++) {
        const a = ends[e * 2], b = ends[e * 2 + 1];
        const c0 = Math.floor(Math.min(x[a], x[b]) / C), c1 = Math.floor(Math.max(x[a], x[b]) / C);
        const r0 = Math.floor(Math.min(z[a], z[b]) / C), r1 = Math.floor(Math.max(z[a], z[b]) / C);
        for (let cx = c0; cx <= c1; cx++) for (let cz = r0; cz <= r1; cz++) add(cellOf(segs, cx, cz), e);
      }
    });
    const halfW = Float32Array.from({ length: E }, (_, e) => (ROAD_W[info.classes[flags[e] & 15]] ?? 6) / 2);
    Object.assign(this, { N, E, x, z, box: [x0, z0, x1, z1], ends: ends.slice(), flags: flags.slice(), segs, halfW });
  }

  // What the main thread keeps: everything roadsNear and the ridden-roads layer read.
  // copy: fresh arrays the worker can hand over (transfer) and still keep its own.
  shared(copy = false) {
    const c = (a) => (copy ? a.slice() : a);
    const { N, E, segs } = this;
    return {
      N, E, x: c(this.x), z: c(this.z), ends: c(this.ends), flags: c(this.flags), halfW: c(this.halfW),
      segs: { ...segs, start: c(segs.start), items: c(segs.items) },
    };
  }

  // A recorded ride's line laid onto the roads it was ridden on, for drawing (map matching).
  // GPS readings are 5-20 m off and kept every 12 m or so, so joined straight up they run beside
  // the road and cut across corners. Each reading may be on any road within MATCH_R; the likeliest
  // run of roads is the one whose readings sit closest to them and where the way along the roads
  // from one reading to the next is about as long as the straight hop between them (a parallel
  // road or a lane across costs a long detour). Between two readings the line follows the roads,
  // round the corner. Where no road is near (a campus, an unmapped lane) the readings themselves
  // are used, joined straight; a hop the roads don't join up is drawn straight (MATCH_JUMP).
  // pts: [[x, z]...]; breaks: indices that begin a new piece (after a pause by hand), joined
  // straight as before. Returns [[x, z]...]. Bikes ride one-way roads both ways, so direction
  // doesn't count. With `pieces`, returns { line, pieces }: the road pieces ridden along the way,
  // as [e, share of its length ridden (0..1)] (the roads-you've-ridden layer, areas.js).
  // foot: a walk (a closer reach; asked of the graph with the footpaths, routeworker.js).
  repairPath(start, end) {
    const a = roadsNear(this, ...start, 80).slice(0, 4);
    const b = roadsNear(this, ...end, 80).slice(0, 4);
    if (!a.length || !b.length) return null;
    const limit = Math.min(80000, 2000 + 4 * Math.hypot(end[0]-start[0], end[1]-start[1]));
    let best = Infinity, line = null;
    for (const from of a) {
      const costs = this.wayAlong(from, b, limit, true);
      b.forEach((to, i) => {
        const score = costs[i] + 4 * (from.dist + to.dist);
        if (score >= best) return;
        const way = this.wayNodes(to);
        best = score;
        line = [[from.x, from.z], ...way.nodes.map(n => [this.x[n], this.z[n]]), [to.x, to.z]];
      });
    }
    return line;
  }

  matchTrack(pts, breaks = [], pieces = false, foot = false) {
    const n = pts.length, cut = new Set(breaks), out = [];
    const spans = new Map(); // e -> [[t0, t1]...]: the stretches of each piece ridden
    const span = (e, t0, t1) => {
      if (t1 < t0) [t0, t1] = [t1, t0];
      if (t1 - t0 < 1e-6) return;
      if (!spans.has(e)) spans.set(e, []);
      spans.get(e).push([t0, t1]);
    };
    const near = pts.map(([px, pz]) => roadsNear(this, px, pz, foot ? MATCH_R_FOOT : MATCH_R).slice(0, MATCH_K));
    // How unlikely: a reading this far off the road.
    const offRoad = (c) => { const d = Math.max(0, c.dist - c.halfW * MATCH_WIDE); return (d * d) / (2 * MATCH_SIGMA * MATCH_SIGMA); };
    const hopOf = (k) => Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
    for (let i = 0; i < n;) {
      if (!near[i].length) {
        out.push(pts[i++]);
        continue;
      }
      // One run of readings on the roads, from i to j: the cheapest choice of road per reading.
      let cost = near[i].map(offRoad);
      const back = [null];
      let j = i;
      while (j + 1 < n && !cut.has(j + 1) && near[j + 1].length) {
        const from = near[j], to = near[j + 1], hop = hopOf(j + 1);
        const next = new Float64Array(to.length).fill(Infinity), via = new Int32Array(to.length).fill(-1);
        for (let a = 0; a < from.length; a++) {
          const ways = this.wayAlong(from[a], to, hop * 2 + 50);
          for (let b = 0; b < to.length; b++) {
            const way = ways[b] < Infinity ? ways[b] : Math.hypot(to[b].x - from[a].x, to[b].z - from[a].z);
            const c = cost[a] + Math.abs(way - hop) / MATCH_BETA + (ways[b] < Infinity ? 0 : MATCH_JUMP) + offRoad(to[b]);
            if (c < next[b]) { next[b] = c; via[b] = a; }
          }
        }
        cost = next;
        back.push(via);
        j++;
      }
      // Back along the run from its cheapest end, then draw it road by road.
      const pick = new Array(j - i + 1);
      pick[j - i] = cost.indexOf(Math.min(...cost));
      for (let k = j - i; k > 0; k--) pick[k - 1] = back[k][pick[k]];
      for (let k = i; k <= j; k++) {
        const c = near[k][pick[k - i]];
        if (k > i) {
          const prev = near[k - 1][pick[k - 1 - i]];
          this.wayAlong(prev, [c], hopOf(k) * 2 + 50);
          const way = this.wayNodes(c);
          for (const node of way.nodes) out.push([this.x[node], this.z[node]]);
          if (way.along) span(c.e, prev.t, c.t);
          else if (way.nodes.length) {
            const first = way.nodes[0], last = way.nodes[way.nodes.length - 1];
            span(prev.e, prev.t, first === prev.a ? 0 : 1);
            for (const e of way.pieces) span(e, 0, 1);
            span(c.e, last === c.a ? 0 : 1, c.t);
          }
        }
        out.push([c.x, c.z]);
      }
      i = j + 1;
    }
    if (!pieces) return out;
    // The share of each piece ridden: its stretches merged.
    const ridden = [];
    for (const [e, list] of spans) {
      list.sort((a, b) => a[0] - b[0]);
      let sum = 0, [a, b] = list[0];
      for (const [c, d] of list) {
        if (c > b) { sum += b - a; [a, b] = [c, d]; } else b = Math.max(b, d);
      }
      ridden.push([e, Math.min(1, sum + b - a)]);
    }
    return { line: out, pieces: ridden };
  }

  // Metres along the roads (either way) from road point `p` to each of `targets` (points on road
  // pieces, as roadsNear gives them), Infinity past `limit`. Leaves the search for wayNodes.
  wayAlong(p, targets, limit, directed = false) {
    const { x, z, ends } = this;
    const len = (e) => Math.hypot(x[ends[e * 2 + 1]] - x[ends[e * 2]], z[ends[e * 2 + 1]] - z[ends[e * 2]]);
    if (!this.both) {
      // Every piece from each node, either way: compressed rows of (neighbour, piece).
      const { N, E } = this, start = new Uint32Array(N + 1);
      for (let e = 0; e < E; e++) { start[ends[e * 2] + 1]++; start[ends[e * 2 + 1] + 1]++; }
      for (let i = 0; i < N; i++) start[i + 1] += start[i];
      const next = new Uint32Array(E * 2), piece = new Uint32Array(E * 2), at = start.slice(0, N);
      for (let e = 0; e < E; e++) {
        const a = ends[e * 2], b = ends[e * 2 + 1];
        next[at[a]] = b; piece[at[a]++] = e;
        next[at[b]] = a; piece[at[b]++] = e;
      }
      this.both = { start, next, piece, gen: 0, stamp: new Uint32Array(N), dist: new Float64Array(N), from: new Int32Array(N), via: new Int32Array(N), heap: new MinHeap() };
    }
    const w = this.both, gen = ++w.gen, { stamp, dist, from, via, heap } = w;
    const L = len(p.e);
    heap.clear();
    const reach = (node, d, prev, piece) => {
      if (d > limit || (stamp[node] === gen && dist[node] <= d)) return;
      stamp[node] = gen; dist[node] = d; from[node] = prev; via[node] = piece;
      heap.push(node, d);
    };
    if (!directed || !(this.flags[p.e] & 16) || p.t === 0) reach(p.a, p.t * L, -1, -1);
    if (!directed || !(this.flags[p.e] & 32) || p.t === 1) reach(p.b, (1 - p.t) * L, -1, -1);
    while (heap.size) {
      const node = heap.pop(), d = dist[node];
      for (let k = w.start[node]; k < w.start[node + 1]; k++) {
        const edge = w.piece[k];
        if (directed && (this.flags[edge] & (node === ends[edge*2] ? 32 : 16))) continue;
        reach(w.next[k], d + len(edge), node, edge);
      }
    }
    w.p = p;
    w.directed = directed;
    const at = (node) => (stamp[node] === gen ? dist[node] : Infinity);
    return targets.map((c) => {
      const Lc = len(c.e);
      const along = c.e === p.e && (!directed || !(this.flags[c.e] & (c.t >= p.t ? 32 : 16))) ? Math.abs(c.t - p.t) * L : Infinity; // further along the same piece
      return Math.min(along, directed && c.t > 0 && (this.flags[c.e] & 32) ? Infinity : at(c.a) + c.t * Lc, directed && c.t < 1 && (this.flags[c.e] & 16) ? Infinity : at(c.b) + (1 - c.t) * Lc);
    });
  }

  // The way to road point `c` from the last wayAlong: { nodes (the junctions passed, in order),
  // pieces (the whole road pieces between them), along (true: further along the same piece) }.
  // No nodes and not along: the roads don't join up within reach.
  wayNodes(c) {
    const { x, z, ends } = this, w = this.both, p = w.p;
    const len = (e) => Math.hypot(x[ends[e * 2 + 1]] - x[ends[e * 2]], z[ends[e * 2 + 1]] - z[ends[e * 2]]);
    const Lc = len(c.e), at = (node) => (w.stamp[node] === w.gen ? w.dist[node] : Infinity);
    const viaA = w.directed && c.t > 0 && (this.flags[c.e] & 32) ? Infinity : at(c.a) + c.t * Lc;
    const viaB = w.directed && c.t < 1 && (this.flags[c.e] & 16) ? Infinity : at(c.b) + (1 - c.t) * Lc;
    const nodes = [], pieces = [];
    if (c.e === p.e && (!w.directed || !(this.flags[c.e] & (c.t >= p.t ? 32 : 16))) && Math.abs(c.t - p.t) * len(p.e) <= Math.min(viaA, viaB)) return { nodes, pieces, along: true };
    let node = viaA <= viaB ? c.a : c.b;
    if (at(node) === Infinity) return { nodes, pieces, along: false };
    for (; node >= 0; node = w.from[node]) {
      nodes.push(node);
      if (w.via[node] >= 0) pieces.push(w.via[node]);
    }
    return { nodes: nodes.reverse(), pieces, along: false };
  }

  // The area each road piece belongs to, for area completion (areas.js). areas: [{ name, rank,
  // x, z }] (areanames.js). Every road piece belongs to the area named around its middle, found
  // once per 250 m cell. Returns { names, edgeArea (index into names, or -1), edgeLen,
  // total (metres of road per area) }.
  areaTable(areas) {
    const { E, ends, x, z, flags } = this;
    const [x0, z0, x1, z1] = this.box;
    const big = new Set(areas.filter((a) => a.rank === 0).map((a) => a.name)); // whole cities aren't areas
    const nx = Math.floor((x1 - x0) / AREA_CELL) + 1, nz = Math.floor((z1 - z0) / AREA_CELL) + 1;
    const names = [], ids = new Map(), cells = new Int16Array(nx * nz);
    for (let j = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++) {
        const name = areaNameAt(areas, x0 + (i + 0.5) * AREA_CELL, z0 + (j + 0.5) * AREA_CELL);
        if (!name || big.has(name)) { cells[j * nx + i] = -1; continue; }
        if (!ids.has(name)) { ids.set(name, names.length); names.push(name); }
        cells[j * nx + i] = ids.get(name);
      }
    }
    const edgeArea = new Int16Array(E), edgeLen = new Float32Array(E);
    const total = new Float64Array(names.length);
    for (let e = 0; e < E; e++) {
      const a = ends[e * 2], b = ends[e * 2 + 1];
      const i = Math.floor(((x[a] + x[b]) / 2 - x0) / AREA_CELL), j = Math.floor(((z[a] + z[b]) / 2 - z0) / AREA_CELL);
      const skip = SKIP_CLASSES.has(flags[e] & 15);
      const area = skip ? -1 : cells[j * nx + i];
      const l = Math.hypot(x[b] - x[a], z[b] - z[a]);
      edgeArea[e] = area;
      edgeLen[e] = l;
      if (area >= 0) total[area] += l;
    }
    return { names, edgeArea, edgeLen, total };
  }
}

// The main thread's side: the arrays it reads every frame, and searches asked of the worker.
export class Router {
  constructor(proj) {
    this.proj = proj;
    this.ready = null;
    this.graph = null; // the in-thread Graph, when there is no worker
    this.worker = null;
    this.calls = new Map(); // id -> { resolve, reject }
    this.nextId = 1;
  }

  load() {
    this.ready ??= this.startWorker().catch((err) => {
      console.warn('route worker unavailable, building the road graph here', err);
      return this.loadHere();
    });
    return this.ready;
  }

  url(name) {
    return new URL(`${import.meta.env.BASE_URL}${name}`, location.href).href;
  }

  startWorker() {
    return new Promise((resolve, reject) => {
      const w = new Worker(new URL('./routeworker.js', import.meta.url), { type: 'module' });
      const fail = (err) => {
        w.terminate();
        for (const call of this.calls.values()) call.reject(err);
        this.calls.clear();
        if (this.worker === w) this.worker = null;
        reject(err);
      };
      w.onmessage = ({ data }) => {
        if (data.graph) {
          Object.assign(this, data.graph);
          this.worker = w;
          resolve();
        } else if (data.failed) fail(new Error(data.failed));
        else {
          const call = this.calls.get(data.id);
          this.calls.delete(data.id);
          if (data.error) call?.reject(new Error(data.error));
          else call?.resolve(data.result);
        }
      };
      w.onerror = (e) => fail(e.error ?? new Error(e.message || 'route worker failed'));
      const { ox, oy, T } = this.proj;
      w.postMessage({ init: { info: this.url('graph.json'), bin: this.url('graph.bin'), proj: { ox, oy, T },
        foot: { info: this.url('foot.json'), bin: this.url('foot.bin') } } });
    });
  }

  async loadHere() {
    const [info, buf] = await Promise.all([
      fetch(this.url('graph.json')).then((r) => r.json()),
      fetch(this.url('graph.bin')).then((r) => r.arrayBuffer()),
    ]);
    this.build(info, buf);
  }

  // Build the graph on this thread (the node tools, or no worker).
  build(info, buf) {
    this.graph = new Graph(info, buf, (tx, ty) => this.proj.toWorld(tx, ty));
    Object.assign(this, this.graph.shared());
  }

  // Run a Graph method where the graph lives; resolves to its result.
  ask(op, ...args) {
    if (this.graph) return Promise.resolve(this.graph[op](...args));
    if (!this.worker) return Promise.reject(new Error('road graph not loaded'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.calls.set(id, { resolve, reject });
      this.worker.postMessage({ id, op, args });
    });
  }

  // Resolves to what Graph.areaTable returns.
  areaTable(areas) {
    return this.ask('areaTable', areas.map(({ name, rank, x, z }) => ({ name, rank, x, z })));
  }

  // Road segments within `radius` of (px, pz), each with the nearest point on it (see roadsNear).
  roadsNear(px, pz, radius) {
    return roadsNear(this, px, pz, radius);
  }
}

// Road segments within `radius` of (px, pz), each with the nearest point on it:
// [{ e, a, b, x, z, t (0..1 from a to b), dist, halfW, ux, uz (unit a -> b) }], nearest first.
// g: a Graph, or the Router's copy of its arrays. Runs every frame while riding, so pieces seen
// in an earlier cell are skipped by a stamp per piece rather than a fresh Set.
function roadsNear(g, px, pz, radius) {
  const grid = g.segs;
  if (!grid) return [];
  g.seenAt ??= new Uint32Array(g.E);
  const q = (g.query = ((g.query ?? 0) + 1) >>> 0 || 1);
  const out = [], { seenAt, ends, x, z, halfW } = g;
  const C = grid.cell ?? CELL, c0 = Math.floor((px - radius) / C), c1 = Math.floor((px + radius) / C);
  const r0 = Math.floor((pz - radius) / C), r1 = Math.floor((pz + radius) / C);
  for (let cx = c0; cx <= c1; cx++) for (let cz = r0; cz <= r1; cz++) {
    const c = cellOf(grid, cx, cz);
    if (c < 0) continue;
    for (let k = grid.start[c]; k < grid.start[c + 1]; k++) {
      const e = grid.items[k];
      if (seenAt[e] === q) continue;
      seenAt[e] = q;
      const a = ends[e * 2], b = ends[e * 2 + 1];
      const ax = x[a], az = z[a], dx = x[b] - ax, dz = z[b] - az;
      const l2 = dx * dx + dz * dz || 1, l = Math.sqrt(l2);
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2));
      const qx = ax + dx * t, qz = az + dz * t, dist = Math.hypot(px - qx, pz - qz);
      if (dist <= radius) out.push({ e, a, b, x: qx, z: qz, t, dist, halfW: halfW[e], ux: dx / l, uz: dz / l });
    }
  }
  return out.sort((p, q2) => p.dist - q2.dist);
}

// Binary min-heap of (id, priority).
class MinHeap {
  constructor() {
    this.ids = [];
    this.pri = [];
  }
  get size() {
    return this.ids.length;
  }
  clear() {
    this.ids.length = this.pri.length = 0;
  }
  push(id, p) {
    const { ids, pri } = this;
    let i = ids.length;
    ids.push(id);
    pri.push(p);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (pri[up] <= p) break;
      ids[i] = ids[up]; pri[i] = pri[up];
      i = up;
    }
    ids[i] = id; pri[i] = p;
  }
  pop() {
    const { ids, pri } = this;
    const top = ids[0], lastId = ids.pop(), lastP = pri.pop();
    if (ids.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= ids.length) break;
        if (c + 1 < ids.length && pri[c + 1] < pri[c]) c++;
        if (pri[c] >= lastP) break;
        ids[i] = ids[c]; pri[i] = pri[c];
        i = c;
      }
      ids[i] = lastId; pri[i] = lastP;
    }
    return top;
  }
}
