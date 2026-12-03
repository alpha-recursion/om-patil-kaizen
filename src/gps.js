// Where the rider really is: the phone's GPS, as world metres. Fixes arrive about once a second
// and jitter, so the shown position glides towards each new fix, and the heading comes from the
// receiver's course (or the direction of travel). In the Android app a foreground service keeps
// them coming with the screen off during a recording (native.js). With
// ?fakegps the position is simulated instead (standing still where you are on the map).
import { lonLatToTile } from './geo.js';
import { watchPosition } from './native.js';
import { Kalman, RIDE_WANDER } from './kalman.js';

const LATE = 3000; // ms: a reading that reaches the page this much later than usual was held up
// Standing still, readings wander by metres (indoors more: weak GPS, or the network fallback tens of
// metres off), and the arrow followed each one. So while the receiver says you aren't moving, a
// reading inside its own error circle (at least STILL_R) of where the arrow stands doesn't move it,
// and one outside moves it only if the next agrees (a single stray reading is ignored).
const STILL_SPEED = 0.5; // m/s: slower than this counts as standing still
const STILL_R = 8; // metres
const STILL_SHARE = 0.8; // of the reading's accuracy
// Between readings, and for a few seconds when they stop (a flyover, a tunnel), the arrow carries on
// at the filter's velocity; LEAD makes up for the glide trailing behind its target.
const COAST = 8; // seconds
const LEAD = 0.3; // seconds

export class Gps {
  constructor(proj) {
    this.proj = proj;
    this.fake = new URLSearchParams(location.search).has('fakegps');
    this.status = 'off'; // off | waiting | ok | denied | unavailable
    this.fix = null; // { x, z, accuracy, time }: where the arrow is heading for
    this.held = false; // standing still: the arrow stays put (STILL_*)
    this.stray = null; // a reading outside the circle while still, waiting for the next to agree
    this.x = 0;
    this.z = 0;
    this.heading = null; // radians, nose direction like the rider model (0 = facing -z)
    this.course = null; // the receiver's own direction of travel (same convention), while moving
    this.speed = 0; // m/s
    this.unwatch = null;
    this.onFix = null; // called with { x, z, accuracy, speed, heading, at, steps, provider } for each reading (trips.js records them)
    // With the app in the background its page is frozen, and the readings taken meanwhile arrive
    // all at once when it opens again. They are told apart by when they were taken: `lag` is the
    // shortest time from taking to arriving seen so far (it also absorbs any difference between the
    // satellite clock and the phone's). Readings that arrived late wait in `backlog` ({ x, z, at })
    // for the next frame, which draws the stretch they cover (main.js rideGps).
    this.lag = Infinity;
    this.backlog = [];
    this.track = new Kalman(RIDE_WANDER);
  }

  start(fromX, fromZ) {
    if (this.status === 'ok' || this.status === 'waiting') return;
    if (this.fake) {
      this.status = 'ok';
      this.fix = { x: fromX, z: fromZ, accuracy: 5, time: performance.now() };
      this.x = fromX;
      this.z = fromZ;
      this.fresh = true;
      this.onFix?.({ ...this.fix, speed: 0, heading: null, at: Date.now() });
      return;
    }
    this.status = 'waiting';
    this.unwatch = watchPosition((p) => {
      // Weak signal indoors, the receiver reports a walking pace while you sit still, with a speed
      // error as big as the speed: a speed within its own error counts as zero.
      if (p.speed > 0 && p.speed <= p.speedAcc) p = { ...p, speed: 0 };
      const t = lonLatToTile(p.lon, p.lat);
      const [x, z] = this.proj.toWorld(t.x, t.y);
      const first = !this.fix, now = Date.now();
      const taken = Number.isFinite(p.time) ? p.time : now;
      this.lag = Math.min(this.lag, now - taken);
      const at = taken + this.lag; // when it was taken, by the phone's clock
      const late = now - at > LATE;
      if (late && !first && p.accuracy <= 50) this.backlog.push({ x, z, at });
      const hold = !first && !late && this.still(x, z, p);
      this.held = hold;
      if (Number.isFinite(p.speed)) this.speed = p.speed;
      // Phones measure the course from the satellites' Doppler shift: far steadier than the
      // direction between two jittery fixes. Compass degrees (clockwise from north, -z) to ours.
      this.course = Number.isFinite(p.heading) && this.speed > 2 ? (-p.heading * Math.PI) / 180 : null;
      this.track.feed({ x, z, accuracy: p.accuracy, at: taken, speed: Number.isFinite(p.speed) ? p.speed : null, heading: this.course });
      const { x: fx, z: fz } = this.track;
      this.fix = hold ? { ...this.fix, accuracy: p.accuracy, time: performance.now() } : { x: fx, z: fz, accuracy: p.accuracy, time: performance.now() };
      // The first reading, or one that waited: be there at once rather than glide across the map.
      if (first || late) { this.x = fx; this.z = fz; this.fresh = true; }
      this.status = 'ok';
      this.onFix?.({ x, z, accuracy: p.accuracy, speed: p.speed, heading: this.course, at, steps: p.steps, provider: p.provider });
    }, (status) => { this.status = status; });
  }

  // Whether a reading (at x, z) leaves the arrow where it is: not moving, and inside the circle,
  // or outside it but not yet confirmed by a second reading.
  still(x, z, p) {
    if (!this.fix || !((p.speed ?? 0) < STILL_SPEED)) {
      this.stray = null;
      return false;
    }
    const r = Math.max(STILL_R, STILL_SHARE * (p.accuracy || 0));
    if (Math.hypot(x - this.fix.x, z - this.fix.z) <= r) {
      this.stray = null;
      return true;
    }
    const agree = this.stray && Math.hypot(x - this.stray.x, z - this.stray.z) <= r;
    this.stray = agree ? null : { x, z };
    return !agree;
  }

  stop() {
    this.unwatch?.();
    this.unwatch = null;
    this.status = 'off';
    this.fix = null;
    this.held = false;
    this.stray = null;
    this.heading = this.course = null;
    this.backlog = [];
    this.track = new Kalman(RIDE_WANDER);
  }

  // Advance the shown position; returns true if it moved (or this is the first fix, which lands
  // exactly where it is and so wouldn't otherwise count).
  update(dt) {
    if (this.status !== 'ok' || !this.fix) return false;
    const px = this.x, pz = this.z;
    const k = 1 - Math.exp(-dt * 3); // glide to the fix over about a second
    const on = this.held || this.fake || this.speed < STILL_SPEED ? 0 : Math.min((performance.now() - this.fix.time) / 1000, COAST) + LEAD;
    this.x += (this.fix.x + this.track.vx * on - this.x) * k;
    this.z += (this.fix.z + this.track.vz * on - this.z) * k;
    const dx = this.x - px, dz = this.z - pz;
    const step = Math.hypot(dx, dz);
    if (this.course != null) this.heading = this.course;
    else if (step > 0.02) this.heading = Math.atan2(dx, dz) + Math.PI; // nose points along travel (-z model)
    const moved = step > 0.001 || this.fresh;
    this.fresh = false;
    return moved;
  }
}

// Point `d` metres along a polyline, with a third value true once past its end.
export function pointAlong(pts, d) {
  for (let i = 1; i < pts.length; i++) {
    if (pts[i].breakBefore) continue;
    const [ax, az] = pts[i - 1], [bx, bz] = pts[i];
    const l = Math.hypot(bx - ax, bz - az);
    if (d <= l) return [ax + ((bx - ax) * d) / (l || 1), az + ((bz - az) * d) / (l || 1), false];
    d -= l;
  }
  const last = pts[pts.length - 1];
  return [last[0], last[1], true];
}
