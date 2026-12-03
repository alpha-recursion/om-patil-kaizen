// Walk lines: GPS wanders by metres, which at walking pace is as much as you move between readings,
// so the raw points zig-zag and their sum runs long. This follows you with a Kalman filter
// (kalman.js) and asks the step counter whether you're walking at all, since the receiver's speed
// means little this slow.
import { Kalman } from './kalman.js';

export const WANDER = 0.5; // m²/s³: how sharply a walker's velocity can change
const MIN_ERR = 3; // metres: no reading is trusted more than this
const GATE = 18; // readings further out than this (normalised, squared) are strays
const IDLE = 6000; // ms without a step: standing (the chip reports steps a few seconds late)
const STILL_ERR = 3; // standing, readings count for this many times less
const MIN_V = 0.9; // m/s reported while steps are coming, even if the position barely moved yet
const MAX_V = 4;

export class WalkFilter {
  constructor() {
    this.k = new Kalman(WANDER, GATE, false);
    this.stepAt = null; // when steps last rose
    this.total = null;
  }

  // A reading { x, z, accuracy, at, steps (the chip's total, may be missing) }. Returns where you
  // are: { x, z, speed, heading }, or null for a stray or a reading out of order.
  feed({ x, z, accuracy, at, steps }) {
    const k = this.k;
    if (k.t != null && at <= k.t) return null;
    const known = steps != null;
    if (known) {
      if (this.total != null && steps > this.total) this.stepAt = at;
      this.total = steps;
    }
    const idle = known && (this.stepAt == null || at - this.stepAt > IDLE);
    const err = Math.max(accuracy || 0, MIN_ERR) * (idle ? STILL_ERR : 1);
    const R = err * err;
    if (k.t == null) {
      k.start(x, z, R, at);
      k.vv = 1;
      return this.out(idle, known);
    }
    if (idle) {
      k.vx = k.vz = k.pv = 0;
      k.vv = 0.01;
    }
    k.predict(at);
    // A stray is left out, but the uncertainty above has grown, so a real move soon gets through.
    if (!k.correct(x, z, R, at)) return null;
    const v = Math.hypot(k.vx, k.vz);
    if (v > MAX_V) {
      k.vx *= MAX_V / v;
      k.vz *= MAX_V / v;
    }
    return this.out(idle, known);
  }

  out(idle, known) {
    const { x, z, vx, vz } = this.k, v = Math.hypot(vx, vz);
    return {
      x,
      z,
      speed: idle ? 0 : known ? Math.max(v, MIN_V) : v,
      heading: !idle && v > 0.3 ? Math.atan2(vx, vz) : null,
    };
  }
}
