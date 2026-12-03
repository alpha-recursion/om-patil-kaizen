// Area completion: how much of each area's roads you have ridden. Every road piece of the graph
// (route.js) belongs to the area named around its middle (from places.json, areanames.js); a
// piece counts as ridden once a recorded ride, laid onto the roads (Graph.matchTrack), has
// covered most of it. Riding without recording paints nothing (user's choice). Driveways,
// parking aisles and busways don't count towards an area.
// The map paints roads ridden in the last week in red.
export const RECENCY_WEEK = 7 * 864e5; // ms in a week

// Name of the area around (x, z): the nearest suburb or village within
// 2.5 km, else a neighbourhood within 1.5 km, else whatever place is nearest (the city).
// areas: [{ name, rank, x, z }] (areanames.js). Also run by the road worker (route.js), so plain.
export function areaNameAt(areas, x, z) {
  const near = [null, null, null], dist = [Infinity, Infinity, Infinity]; // squared, by rank
  for (const a of areas) {
    const dx = a.x - x, dz = a.z - z, d = dx * dx + dz * dz;
    if (d < dist[a.rank]) { near[a.rank] = a; dist[a.rank] = d; }
  }
  if (dist[1] < 2500 * 2500) return near[1].name;
  if (dist[2] < 1500 * 1500) return near[2].name;
  return near[dist.indexOf(Math.min(...dist))]?.name ?? null;
}

export class AreaProgress {
  constructor() {
    this.ready = false;
    this.building = null;
    this.saveTimer = 0;
  }

  // router: a loaded Router; areas: [{ name, rank, x, z }] (areanames.js). The road worker finds
  // each road piece's area (Graph.areaTable); resolves once progress can be read.
  build(router, areas) {
    this.building ??= router.areaTable(areas).then((t) => this.take(t));
    return this.building;
  }

  take({ names, edgeArea, edgeLen, total }) {
    const E = edgeArea.length;
    this.names = names;
    this.ids = new Map(names.map((n, i) => [n, i]));
    this.edgeArea = edgeArea;
    this.edgeLen = edgeLen;
    this.total = total;
    this.done = new Float64Array(names.length);
    this.version = 0; // changes whenever a road is ridden, for the map layer
    // What was ridden before, kept per graph (a rebuilt graph numbers its pieces afresh).
    this.key = `cityexplorar:ridden:${E}`;
    this.ridden = new Uint8Array(E);
    // When each edge was last ridden (Unix ms). 0 means the timestamp is unknown (loaded from old
    // saves that pre-date this field). Stored alongside the ridden list so it survives restarts.
    this.lastRidden = new Float64Array(E);
    this.tsKey = `cityexplorar:ridden-ts:${E}`;
    // Roads only ever walked, not ridden: the map paints these softer. Missing: not worked out yet
    // (main.js buildProgress goes through the saved rides once).
    this.walkedKey = `cityexplorar:walked:${E}`;
    this.walked = new Uint8Array(E);
    this.walkedKnown = false;
    try {
      const w = JSON.parse(localStorage.getItem(this.walkedKey));
      if (Array.isArray(w)) { this.walkedKnown = true; for (const e of w) this.walked[e] = 1; }
    } catch { }
    let kept = [], keptTs = [];
    try { kept = JSON.parse(localStorage.getItem(this.key) || '[]'); } catch { }
    try { keptTs = JSON.parse(localStorage.getItem(this.tsKey) || '[]'); } catch { }
    // keptTs is a parallel array of [edgeIndex, timestamp] pairs.
    const tsMap = new Map(keptTs);
    for (const e of kept) this.mark(e, tsMap.get(e) ?? 0);
    // The recorded rides painted so far (ids). Missing: what was saved came from snapping each
    // reading to its nearest road (stubs up side streets, gaps along the way), so it is cleared and
    // every saved ride painted afresh (main.js buildProgress).
    this.paintedKey = `cityexplorar:ridden-rides:${E}`;
    this.painted = null;
    try { const ids = JSON.parse(localStorage.getItem(this.paintedKey)); if (Array.isArray(ids)) this.painted = new Set(ids); } catch { }
    this.ready = true;
  }

  // Mark edge e as ridden. ts: Unix ms of when it was ridden (0 = unknown/old data).
  mark(e, ts = 0) {
    if (this.ridden[e] || e >= this.ridden.length) return;
    this.ridden[e] = 1;
    if (ts > 0) this.lastRidden[e] = ts;
    this.version++;
    const area = this.edgeArea[e];
    if (area >= 0) this.done[area] += this.edgeLen[e];
  }

  // Update the timestamp for an already-ridden edge (e.g. when replaying a recent past ride to
  // restore progress from a newer ride than what was last saved).
  touchRidden(e, ts) {
    if (e >= this.ridden.length) return;
    if (!this.ridden[e]) {
      this.mark(e, ts);
      return;
    }
    if (ts > this.lastRidden[e]) {
      this.lastRidden[e] = ts;
      this.version++;
    }
  }

  // Forget every road ridden.
  clear() {
    this.ridden.fill(0);
    this.walked.fill(0);
    this.lastRidden.fill(0);
    this.done.fill(0);
    this.painted = new Set();
    this.version++;
    this.save();
  }

  // The road pieces a recorded ride went along, laid onto the roads (Graph.matchTrack): [[e,
  // share of its length]...]. A piece counts once most of it is ridden, or all but its ends.
  // ts: when (ms). rideId: the ride, once it is finished (painted rides aren't painted again).
  // foot: it was a walk. sorting: going through saved rides to tell walked roads apart, walks first.
  paint(pieces, ts, rideId = null, foot = false, sorting = false) {
    if (!this.ready) return;
    const before = this.version;
    for (const [e, share] of pieces) {
      const l = this.edgeLen[e];
      if (l === undefined) continue; // a footpath: walks' lines show those
      if (share * l < Math.min(l * 0.5, l - 15)) continue;
      const walked = foot ? (!this.ridden[e] || sorting || this.walked[e]) : 0;
      if (this.walked[e] !== +walked) {
        this.walked[e] = walked ? 1 : 0;
        this.version++;
      }
      this.touchRidden(e, ts);
    }
    if (rideId) (this.painted ??= new Set()).add(rideId);
    if (this.version !== before || rideId) this.save();
  }

  save() {
    if (this.saveTimer) return; // already due: saved a moment after the first change
    this.saveTimer = setTimeout(() => {
      this.saveTimer = 0;
      try { localStorage.setItem(this.walkedKey, JSON.stringify(this.walked.reduce((l, w, e) => (w && l.push(e), l), []))); } catch { }
      const list = [], ts = [];
      for (let e = 0; e < this.ridden.length; e++) {
        if (!this.ridden[e]) continue;
        list.push(e);
        if (this.lastRidden[e] > 0) ts.push([e, this.lastRidden[e]]);
      }
      try { localStorage.setItem(this.key, JSON.stringify(list)); } catch { }
      try { localStorage.setItem(this.tsKey, JSON.stringify(ts)); } catch { }
      if (this.painted) try { localStorage.setItem(this.paintedKey, JSON.stringify([...this.painted])); } catch { }
    }, 2000);
  }

  // An area's progress: { pct (of its metres of road ridden) } or null.
  get(name) {
    if (!this.ready || !this.ids.has(name)) return null;
    const a = this.ids.get(name);
    return { pct: this.total[a] ? Math.min(100, (100 * this.done[a]) / this.total[a]) : 0 };
  }
}
