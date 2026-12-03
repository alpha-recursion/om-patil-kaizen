// Rides: a ride is recorded as a track (from the GPS readings themselves, so it keeps going with
// the screen off) when you choose to record (the Track button, or Yes when GPS mode asks), kept on
// the phone, and summed up afterwards: how far and how long, where you stopped, which areas and
// streets you rode through, how much new ground it covered. A ride can be paused by hand (that stretch is left
// out) and pauses itself while you stand still (that time counts as a stop).
// Points are stored as longitude and latitude, so a ride doesn't depend on the start place.
import { lonLatToTile } from './geo.js';
import { hourAt } from './clock.js';
import { WalkFilter, WANDER as WALK_WANDER } from './walkfilter.js';
import { Kalman, RIDE_WANDER, smooth, simplify } from './kalman.js';

// Thresholds per kind: a walker moves slower and stops longer; tighter GPS filtering catches drift.
const RIDE = { KEEP_EVERY: 12, WORST_FIX: 50, MOVING: 1, AUTO_PAUSE: 20, WALK_SPEED_CAP: Infinity, RESUME_M: 25, RESUME_V: 2 };
// A walk takes poorer readings too: the filter gives them little weight, and they keep the line going.
const WALK = { KEEP_EVERY: 5, WORST_FIX: 40, MOVING: 0.4, AUTO_PAUSE: 45, WALK_SPEED_CAP: 4, RESUME_M: 12, RESUME_V: 0.8 }; // 4 m/s ≈ 15 km/h
const THRESHOLDS = { ride: RIDE, walk: WALK };
const KEEP_TURN = 5; // metres: a turn keeps a point sooner, so the line doesn't cut the corner
const TURN = Math.PI / 6; // a change of direction (30°) that counts as a turn
const KEEP_IDLE = 20; // seconds: standing still still keeps a point this often, to time stops
const STOP_RADIUS = 40; // metres you can drift and still be stopped
const STOP_MIN = 90; // seconds before a halt counts as a stop (longer than a signal)
// A walk's distance is measured in chords of WALK_CHORD metres: added up in short hops, what wobble
// is left in the line counts as walking. Steps check each chord: it can't be much longer than they
// allow, and with the signal poor for over STEP_GAP seconds they measure the stretch themselves.
const WALK_CHORD = 25;
const STEP_GAP = 30;
const STEP_SLACK = 1.4;
const MAX_WALK_V = 2.5; // m/s: steps can't claim more than this across a gap
// Every trip is kept. The newest KEEP_TRACKS keep their GPS track too; older ones keep only what Trips
// needs (when, how far, how long, steps, stops), so years of trips still fit in storage.
const KEEP_TRACKS = 150;
const light = (r) => {
  if (!r.pts || !r.summary) return r; // not added up yet: it still needs its track for that
  const { pts, gaps, ...rest } = r;
  return { ...rest, summary: { ...r.summary, streets: [], areas: [] } };
};
// No reading for over DARK seconds and over DARK_M metres on: nothing is known of the way between
// (two automatic trips joined, GPS lost), so the line breaks there instead of cutting straight across.
const DARK = 120, DARK_M = 100;
// A finished track is thinned: points within SIMPLIFY_M of the line go, but never leaving more than
// SIMPLIFY_HOP between two, so the line can still be laid onto the right roads.
const SIMPLIFY_M = 3, SIMPLIFY_HOP = 60;
const REOPEN_ACCURACY = 12; // metres: assumed for points read back from a saved ride
const NOW_KEY = 'cityexplorar:ride', RIDES_KEY = 'cityexplorar:rides', STREETS_KEY = 'cityexplorar:streets';

const read = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
// A full store makes room by dropping the oldest ride.
function write(key, value) {
  for (;;) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return;
    } catch {}
    if (key === RIDES_KEY) {
      if (!value.length) return;
      value = value.slice(0, -1);
      continue;
    }
    const list = read(RIDES_KEY, []);
    if (!list.length) return;
    try { localStorage.setItem(RIDES_KEY, JSON.stringify(list.slice(0, -1))); } catch { return; }
  }
}
const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
// The angle between two directions (radians), 0..π.
const angleDiff = (a, b) => Math.abs(((a - b + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);

export const rides = {
  list: () => read(RIDES_KEY, []), // newest first
  get: (id) => read(RIDES_KEY, []).find((r) => r.id === id) ?? null,
  put(ride) {
    const list = read(RIDES_KEY, []).filter((r) => r.id !== ride.id);
    list.unshift(ride);
    list.sort((a, b) => b.start - a.start);
    write(RIDES_KEY, list.map((r, i) => (i < KEEP_TRACKS ? r : light(r))));
  },
  remove(id) {
    write(RIDES_KEY, read(RIDES_KEY, []).filter((r) => r.id !== id));
  },
  setKind(id, kind) {
    const list = read(RIDES_KEY, []);
    const r = list.find((x) => x.id === id);
    if (r) {
      r.kind = kind;
      write(RIDES_KEY, list);
    }
    return r;
  },
};

// Records one ride or walk from GPS readings. proj: the world projection. onState(): called when
// the ride starts, pauses, resumes or ends.
export class Recorder {
  // keep: false for a trip being read back (detected.js), which mustn't touch the ride being recorded.
  constructor(proj, keep = true) {
    this.proj = proj;
    this.keep = keep;
    this.ride = null;
    this.last = null; // the last kept point, in world metres: { x, z, t, heading }
    this.savedAt = 0;
    this.paused = null; // null | 'user' (by hand: that stretch is left out) | 'auto' (standing still)
    this.pausedAt = null; // { x, z, t (ms) } where and when it paused
    this.still = null; // ms since when the rider has stood still
    this.onState = null;
    this.th = RIDE; // active thresholds for the current kind
    this.stride = 0.65; // metres a step, for stretches of a walk without good readings
  }

  // explored: how many squares were explored when the ride began.
  // kind: 'ride' or 'walk'.
  start(explored, kind = 'ride') {
    if (this.ride) return;
    this.th = THRESHOLDS[kind] ?? RIDE;
    this.ride = { id: Date.now().toString(36), kind, start: Date.now(), end: Date.now(), pts: [], dist: 0, explored0: explored, pauses: [], gaps: [] };
    this.last = this.paused = this.pausedAt = this.still = null;
    this.filter = kind === 'walk' ? new WalkFilter() : null;
    this.gate = new Kalman(RIDE_WANDER); // a ride's strays are left out with this
    this.kept = []; // the reading behind each point of the ride, for smoothing at the end
    this.stepsAt = null; // the chip's total at the last reading
    this.newSteps = 0; // steps since the last kept point
    this.save();
    this.onState?.();
  }

  get kind() { return this.ride?.kind ?? 'ride'; }
  get recording() { return !!this.ride; }
  get state() { return !this.ride ? 'off' : this.paused ? 'paused' : 'recording'; }

  // at: when (ms), for a pause set off by a reading: the time it was taken.
  pause(kind = 'user', at = Date.now()) {
    if (!this.ride || this.paused === kind) return;
    if (this.paused === 'auto' && kind === 'user') { this.paused = 'user'; this.onState?.(); return; } // already still
    this.paused = kind;
    this.pausedAt = { ...(this.last ?? {}), t: at };
    this.save();
    this.onState?.();
  }

  // at: when (ms), for a tap that arrived late (the notification's button, tracking.js).
  resume(at = Date.now()) {
    const r = this.ride;
    if (!r || !this.paused) return;
    if (this.paused === 'user') {
      // A paused stretch is left out: no distance across it, its time not counted as riding, and
      // the next point starts a new piece of track.
      r.pauses.push([this.pausedAt.t, Math.max(at, this.pausedAt.t)]);
      if (r.pts.length) r.gaps.push(r.pts.length);
      this.last = null;
    }
    this.paused = this.pausedAt = this.still = null;
    this.save();
    this.onState?.();
  }

  // A GPS reading: { x, z, accuracy, speed, heading, at } (speed in m/s, may be missing; heading:
  // the receiver's direction of travel in radians, or null; at: when it was taken, ms). Readings
  // can arrive long after they were taken (with the app in the background, gps.js), so the ride is
  // timed by when they were taken.
  add(reading) {
    const r = this.ride, th = this.th;
    if (!r) return;
    const fix = this.filter ? this.walkFix(reading) : reading;
    if (!fix) return;
    const { x, z, accuracy, speed, heading = null, at = Date.now() } = fix;
    if (!(accuracy <= th.WORST_FIX)) return;
    if (!this.filter && !this.gate.feed({ ...reading, speed: Number.isFinite(speed) ? speed : null, heading, at })) return;
    const now = at, t = (now - r.start) / 1000;
    const p = this.last;
    if (t < 0 || (p && t < p.t)) return; // taken before the ride began, or out of order
    const v = Number.isFinite(speed) ? speed : null;
    // Standing still pauses the ride by itself; setting off again resumes it.
    if (this.paused === 'auto') {
      const from = this.pausedAt;
      const away = from?.x != null ? Math.hypot(x - from.x, z - from.z) : Infinity;
      if ((v ?? 0) < th.RESUME_V && away < th.RESUME_M) return;
      this.resume();
    } else if (this.paused) return;
    const step = p ? Math.hypot(x - p.x, z - p.z) : 0;
    const moving = (v ?? (p ? step / Math.max(t - p.t, 1) : 0)) > th.MOVING;
    if (moving) this.still = null;
    else {
      this.still ??= now;
      if (now - this.still > th.AUTO_PAUSE * 1000 && r.pts.length) {
        this.pause('auto', now);
        return;
      }
    }
    if (p) {
      const step = Math.hypot(x - p.x, z - p.z), dt = t - p.t;
      const turned = heading != null && p.heading != null && angleDiff(heading, p.heading) > TURN;
      if (step < th.KEEP_EVERY && dt < KEEP_IDLE && !(turned && step >= KEEP_TURN)) return;
      // Jitter while standing makes short hops; the receiver's own speed (or the hop's) tells.
      const segV = v ?? step / Math.max(dt, 1);
      const dark = dt > (this.filter ? DARK : 30) && step * this.proj.ground(z) > DARK_M;
      if (dark) r.gaps.push(r.pts.length);
      if (this.filter) this.walkDist(x, z, t);
      else if (!dark && segV > th.MOVING && segV < 60) r.dist += step * this.proj.ground(z);
    } else this.chord = { x, z, t };
    const [lon, lat] = this.proj.toLonLat(x, z);
    r.pts.push([round(lon, 6), round(lat, 6), round(t, 1), v == null ? -1 : round(v, 1)]);
    // At walking pace the receiver's speed means little: only the steps saying "standing" counts.
    this.kept.push({ x: reading.x, z: reading.z, accuracy: reading.accuracy, at: t * 1000, speed: this.filter ? (v === 0 ? 0 : null) : v, heading: this.filter ? null : heading });
    r.end = now;
    this.last = { x, z, t, heading: heading ?? p?.heading ?? null };
    if (Date.now() - this.savedAt > 15000) this.save();
  }

  // Adds the chord from the last one to (x, z) to the walk's distance, once it's long enough.
  walkDist(x, z, t) {
    const r = this.ride, a = this.chord, dt = t - a.t;
    const gps = Math.hypot(x - a.x, z - a.z) * this.proj.ground(z);
    const counted = this.stepsAt != null, steps = this.newSteps * this.stride;
    const gap = counted && dt > STEP_GAP && steps > WALK_CHORD ? Math.min(steps, dt * MAX_WALK_V) : 0;
    if (gps < WALK_CHORD && !gap) return;
    if (gap > gps) r.stepM = (r.stepM ?? 0) + gap - gps;
    r.dist += counted ? Math.min(Math.max(gps, gap), steps * STEP_SLACK) : gps;
    this.chord = { x, z, t };
    this.newSteps = 0;
  }

  // A walk's reading: counts its steps, then gives the smoothed position, or null if it's no use.
  // Network positions are too rough, and a reading faster than a run is a vehicle.
  walkFix(g) {
    if (g.steps != null) {
      const more = this.stepsAt == null ? 0 : g.steps - this.stepsAt; // less: the phone restarted
      if (more > 0 && this.paused !== 'user') {
        this.ride.steps = (this.ride.steps ?? 0) + more;
        this.newSteps += more;
      }
      this.stepsAt = g.steps;
    }
    if (g.provider === 'network' || !(g.accuracy <= this.th.WORST_FIX) || g.speed > this.th.WALK_SPEED_CAP) return null;
    const f = this.filter.feed(g);
    return f && { ...g, ...f };
  }

  save() {
    this.savedAt = Date.now();
    if (this.ride) this.ride.held = this.paused === 'user' ? this.pausedAt.t : undefined; // paused by hand since
    if (this.ride && this.keep) write(NOW_KEY, this.ride);
  }

  get tooShort() { return !!this.ride && tooShort(this.ride, Date.now()); }

  // End the ride and keep nothing.
  discard() {
    this.ride = this.last = this.paused = this.pausedAt = this.still = null;
    try { localStorage.removeItem(NOW_KEY); } catch {}
    this.onState?.();
  }

  // End the ride: returns it (kept with the others) if there was a ride worth keeping, else null.
  // explore(ride): marks the ride's squares explored and returns how many are now.
  stop(explore, meta = {}) {
    // A pause still on needs no closing: the ride ends at its last point, which came before it.
    const r = this.ride;
    this.ride = this.last = this.paused = this.pausedAt = this.still = null;
    if (this.keep) try { localStorage.removeItem(NOW_KEY); } catch {}
    this.onState?.();
    if (r && meta) Object.assign(r, meta);
    if (r && this.filter) r.dist += this.newSteps * this.stride; // the last, unfinished chord
    if (r) polish(r, this.kept, this.proj);
    return r ? finish(r, explore) : null;
  }

  // Merge service fixes by capture time before smoothing the finished ride.
  recoverRide(fixes) {
    const r = this.ride;
    if (r?.kind !== 'ride') return;
    const native = fixes.filter(f => !f.mark && f.at >= r.start && Number.isFinite(f.x) && Number.isFinite(f.z));
    if (!native.length) return;
    const rows = this.kept.map(f => ({ ...f, at: r.start + f.at }));
    const replay = new Recorder(this.proj, false);
    replay.start(r.explored0);
    replay.ride.start = replay.ride.end = r.start;
    const pauses = [...r.pauses];
    if (this.paused === 'user') pauses.push([this.pausedAt.t, Infinity]);
    let pause = 0;
    for (const f of rows.concat(native).sort((a, b) => a.at - b.at)) {
      while (pause < pauses.length && f.at >= pauses[pause][1]) {
        replay.pause('user', pauses[pause][0]);
        replay.resume(pauses[pause++][1]);
      }
      if (pause < pauses.length && f.at >= pauses[pause][0]) continue;
      replay.add(f);
    }
    if (!replay.kept.length) return;
    Object.assign(r, { pts: replay.ride.pts, gaps: replay.ride.gaps, dist: replay.ride.dist, end: replay.ride.end });
    this.kept = replay.kept;
    this.last = replay.last;
    this.gate = replay.gate;
  }

  // A trip the phone was already recording by itself (AutoRide.java) becomes the start of this
  // ride. fixes: readings (detected.js readFixes).
  adopt(fixes) {
    const r = this.ride, first = fixes.find((f) => !f.mark);
    if (!r || !first || first.at >= r.start) return;
    Object.assign(r, { start: first.at, end: first.at, pts: [], dist: 0 });
    this.last = this.paused = this.pausedAt = this.still = null;
    this.gate = new Kalman(RIDE_WANDER);
    this.kept = [];
    for (const f of fixes) if (!f.mark) this.add(f);
    this.save();
    this.onState?.();
  }

  // A ride left unfinished when the app was closed, picked up again with the readings the phone
  // kept writing meanwhile (RideService.java), and the Pause and Finish tapped in its notification.
  // going: the phone is still recording it. Returns whether the ride carries on; if not it is
  // left for stop() to finish.
  reopen(fixes, going) {
    const r = read(NOW_KEY, null);
    if (!r?.pts) return false;
    this.ride = r;
    this.th = THRESHOLDS[r.kind] ?? RIDE;
    this.filter = r.kind === 'walk' ? new WalkFilter() : null;
    this.gate = new Kalman(RIDE_WANDER);
    this.kept = r.pts.map(([lon, lat, t, v]) => {
      const tile = lonLatToTile(lon, lat), [x, z] = this.proj.toWorld(tile.x, tile.y);
      return { x, z, accuracy: REOPEN_ACCURACY, at: t * 1000, speed: v < 0 || r.kind === 'walk' ? null : v, heading: null };
    });
    this.stepsAt = null;
    this.newSteps = 0;
    const p = r.pts[r.pts.length - 1];
    if (p) {
      const tile = lonLatToTile(p[0], p[1]), [x, z] = this.proj.toWorld(tile.x, tile.y);
      this.last = { x, z, t: p[2], heading: null };
      this.chord = { x, z, t: p[2] };
    }
    if (r.held != null) {
      this.paused = 'user';
      this.pausedAt = { ...(this.last ?? {}), t: r.held };
    }
    const onState = this.onState;
    this.onState = null; // quiet while it's read back: an ended ride mustn't start the recording
    let ended = !going;
    for (const f of fixes) {
      if (f.mark === 'F') { ended = true; break; }
      if (f.mark === 'P') this.paused === 'user' ? this.resume(f.at) : this.pause('user', f.at);
      else this.add(f);
    }
    this.onState = onState;
    this.save();
    if (!ended) this.onState?.();
    return !ended;
  }
}

const tooShort = (r, end) => r.pts.length < 2 || (r.dist < 100 && end - r.start < 120000); // a glance, not a ride

// A finished track, piece by piece (a pause by hand starts a new one): each point moved to its best
// estimate given the whole ride, a ride's distance measured again along that, then thinned.
// A walk's distance stays as the steps checked it.
function polish(r, kept, proj) {
  if (kept.length !== r.pts.length) return;
  const walk = r.kind === 'walk', th = THRESHOLDS[r.kind] ?? RIDE;
  const starts = [0, ...[...new Set(r.gaps ?? [])].filter((g) => g > 0 && g < kept.length).sort((a, b) => a - b), kept.length];
  const pts = [], gaps = [];
  let dist = 0;
  for (let s = 0; s + 1 < starts.length; s++) {
    const part = kept.slice(starts[s], starts[s + 1]), line = smooth(part, walk ? WALK_WANDER : RIDE_WANDER);
    const rows = line.map(([x, z], i) => {
      const p = r.pts[starts[s] + i], [lon, lat] = proj.toLonLat(x, z);
      p[0] = round(lon, 6);
      p[1] = round(lat, 6);
      if (i) {
        const [ax, az] = line[i - 1], step = Math.hypot(x - ax, z - az), v = p[3] >= 0 ? p[3] : step / Math.max((part[i].at - part[i - 1].at) / 1000, 1);
        if (v > th.MOVING && v < 60) dist += step * proj.ground(z);
      }
      return { x, z, t: p[2], v: p[3] };
    });
    if (pts.length) gaps.push(pts.length);
    for (const i of simplify(rows, SIMPLIFY_M, SIMPLIFY_HOP)) pts.push(r.pts[starts[s] + i]);
  }
  if (!walk) r.dist = dist;
  r.pts = pts;
  r.gaps = gaps;
}

function finish(r, explore) {
  delete r.held;
  if (tooShort(r, r.end)) return null;
  const explored = explore(r);
  r.newChunks = Math.max(0, explored - (r.explored0 ?? explored));
  delete r.explored0;
  rides.put(r);
  return r;
}

const hourName = (h) => (h < 5 ? 'Night' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 21 ? 'Evening' : 'Night');
// The name you gave the ride, else one from the time of day it started.
export const rideName = (r) => r.name || `${hourName(hourAt(r.start))} ${r.kind === 'walk' ? 'walk' : 'ride'}`;
// Milliseconds paused by hand between the ride's start and `until` (its end, or now while it is on).
export const pausedMs = (r, until = r.end) =>
  (r.pauses ?? []).reduce((t, [a, b]) => t + Math.max(0, Math.min(b, until) - Math.max(a, r.start)), 0);
// Seconds a ride took, less any stretch paused by hand.
export const rideSecs = (r) => Math.max(0, (r.end - r.start - pausedMs(r)) / 1000);

// The z14 tiles a ride passes through, as [x, y].
export function tilesOf(r) {
  const keys = new Map();
  for (const [lon, lat] of r.pts) {
    const t = lonLatToTile(lon, lat), tx = Math.floor(t.x), ty = Math.floor(t.y);
    keys.set(`${tx}/${ty}`, [tx, ty]);
  }
  return [...keys.values()];
}

// Sum a ride up. ctx: toWorld(lon, lat) -> [x, z]; areaAt(x, z) -> name; streetAt(x, z, ux, uz)
// -> name (with the ride's tiles loaded); placeNear(x, z) -> name of a place within a few dozen
// metres, or null. Streets ridden for the first time are marked fresh, and remembered.
export function summarize(r, ctx) {
  const pts = r.pts.map(([lon, lat, t, v]) => {
    const [x, z] = ctx.toWorld(lon, lat);
    return { x, z, t, v: v < 0 ? null : v };
  });
  const n = pts.length;
  // Standing still there's no direction to go by, so any street close by will do.
  const streetHere = (x, z, ux, uz) => ctx.streetAt(x, z, ux, uz) ?? ctx.streetAt(x, z, 1, 0) ?? ctx.streetAt(x, z, 0, 1);
  const duration = rideSecs(r);
  const gaps = new Set(r.gaps ?? []); // points that begin a new piece after a pause by hand

  // Stops: runs of points that stay within STOP_RADIUS of where they began for STOP_MIN or more.
  const stopAt = new Int32Array(n).fill(-1), spans = [];
  for (let i = 0; i < n;) {
    let j = i;
    while (j + 1 < n && Math.hypot(pts[j + 1].x - pts[i].x, pts[j + 1].z - pts[i].z) < STOP_RADIUS) j++;
    if (pts[j].t - pts[i].t >= STOP_MIN && j > i) {
      for (let k = i; k <= j; k++) stopAt[k] = spans.length;
      spans.push([i, j]);
      i = j + 1;
    } else i++;
  }

  // Per stretch between points: moving or stopped, and the area and street it lies in.
  // A wait at the very start or end is part of setting off or arriving, not a stop.
  const middle = (k) => k >= 0 && spans[k][0] !== 0 && spans[k][1] !== n - 1;
  const areas = new Map(), streets = new Map();
  let stopped = 0, waited = 0, top = 0;
  for (let i = 1; i < n; i++) {
    if (gaps.has(i)) continue; // the jump across a pause is not ridden
    const a = pts[i - 1], b = pts[i], dt = b.t - a.t, step = Math.hypot(b.x - a.x, b.z - a.z);
    const still = stopAt[i] >= 0 && stopAt[i] === stopAt[i - 1];
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;
    const area = ctx.areaAt(mx, mz);
    if (area) {
      const e = areas.get(area) ?? { name: area, dist: 0, secs: 0 };
      if (!still) e.dist += step;
      e.secs += dt;
      areas.set(area, e);
    }
    if (still) {
      if (middle(stopAt[i])) stopped += dt;
      else waited += dt;
      continue;
    }
    const v = step / Math.max(dt, 1);
    // Top speed: two readings in a row, so a single jumpy one doesn't count.
    const sv = a.v != null && b.v != null ? Math.min(a.v, b.v) : v;
    if (sv < 40) top = Math.max(top, sv);
    if (step < 3 || v < (THRESHOLDS[r.kind] ?? RIDE).MOVING) continue;
    const name = ctx.streetAt(mx, mz, b.x - a.x, b.z - a.z);
    if (name) streets.set(name, (streets.get(name) ?? 0) + step);
  }
  const stops = spans.filter((_, k) => middle(k)).map(([i, j]) => {
    let x = 0, z = 0;
    for (let k = i; k <= j; k++) { x += pts[k].x; z += pts[k].z; }
    x /= j - i + 1;
    z /= j - i + 1;
    return { lon: r.pts[i][0], lat: r.pts[i][1], at: r.start + pts[i].t * 1000, secs: pts[j].t - pts[i].t,
      near: ctx.placeNear(x, z), area: ctx.areaAt(x, z), street: streetHere(x, z, pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z) };
  });
  const riding = Math.max(1, duration - stopped - waited);

  const ever = new Set(read(STREETS_KEY, []));
  const streetList = [...streets].filter(([, d]) => d >= 40).sort((a, b) => b[1] - a[1])
    .map(([name, dist]) => ({ name, dist, fresh: !ever.has(name) }));
  for (const s of streetList) ever.add(s.name);
  write(STREETS_KEY, [...ever]);

  const place = (k) => ({ lon: r.pts[k][0], lat: r.pts[k][1], near: ctx.placeNear(pts[k].x, pts[k].z), area: ctx.areaAt(pts[k].x, pts[k].z) });
  return {
    kind: r.kind ?? 'ride',
    steps: r.steps ?? null,
    dist: r.dist,
    duration,
    riding,
    stopped,
    avg: r.dist / riding,
    top,
    from: place(0),
    to: place(n - 1),
    stops,
    areas: [...areas.values()].filter((a) => a.dist >= 50 || a.secs >= STOP_MIN),
    streets: streetList,
    newStreets: streetList.filter((s) => s.fresh).length,
    newChunks: r.newChunks ?? 0,
  };
}

// Walks recorded on a given day (default: today).
export function walksOn(list, dayStartMs = new Date().setHours(0, 0, 0, 0)) {
  const DAY = 864e5;
  return list.filter((r) => (r.kind === 'walk') && r.start >= dayStartMs && r.start < dayStartMs + DAY);
}

// Every street ridden in a summed-up ride so far.
export const everStreets = () => new Set(read(STREETS_KEY, []));

// Totals for the rides list: this week (from Monday), this month, all of them, and the streak
// of days in a row with a ride (still alive if the last ride was yesterday).
export function totals(list, now = new Date()) {
  const dayStart = (t) => new Date(t).setHours(0, 0, 0, 0);
  const today = dayStart(now), DAY = 864e5;
  const week = today - ((now.getDay() + 6) % 7) * DAY, month = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const sum = (from) => {
    const rs = list.filter((r) => r.start >= from);
    return { n: rs.length, dist: rs.reduce((t, r) => t + r.dist, 0), secs: rs.reduce((t, r) => t + rideSecs(r), 0) };
  };
  const days = new Set(list.map((r) => dayStart(r.start)));
  let streak = 0;
  for (let d = days.has(today) ? today : today - DAY; days.has(d); d -= DAY) streak++;
  return { week: sum(week), month: sum(month), all: sum(-Infinity), streak };
}

// Places you keep stopping at: the stops and finishes of all summed-up rides, gathered within
// 80 m of each other; those visited on two rides or more, most visited first.
// Each: { lon, lat, name, visits, last (time) }.
export function spots(list) {
  const seen = [];
  for (const r of list) {
    const s = r.summary;
    if (!s) continue;
    const here = s.stops.map((st) => ({ lon: st.lon, lat: st.lat, name: st.near ?? st.street ?? st.area, at: st.at }));
    if (s.to?.lon != null) here.push({ lon: s.to.lon, lat: s.to.lat, name: s.to.near ?? s.to.area, at: r.end });
    for (const p of here) seen.push({ ...p, ride: r.id });
  }
  const M = 111320, groups = [];
  for (const p of seen) {
    const k = Math.cos((p.lat * Math.PI) / 180);
    const g = groups.find((q) => Math.hypot((q.lon - p.lon) * M * k, (q.lat - p.lat) * M) < 80);
    if (g) g.members.push(p);
    else groups.push({ lon: p.lon, lat: p.lat, members: [p] });
  }
  return groups.map((g) => {
    const names = new Map();
    for (const m of g.members) if (m.name) names.set(m.name, (names.get(m.name) ?? 0) + 1);
    const name = [...names].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'A spot you like';
    return { lon: g.lon, lat: g.lat, name, visits: new Set(g.members.map((m) => m.ride)).size, last: Math.max(...g.members.map((m) => m.at)) };
  }).filter((g) => g.visits >= 2).sort((a, b) => b.visits - a.visits || b.last - a.last);
}
