// Position and velocity followed through noisy GPS readings (a Kalman filter). East and north share
// one error figure (a reading's error is a circle), so the covariance is just pp, pv, vv.
export const RIDE_WANDER = 3; // m²/s³: how sharply a rider's velocity can change (tools/snapcheck.mjs)
const MIN_ERR = 3; // metres: no reading is trusted more than this
const GATE = 13.8; // chi-square, 2 degrees of freedom, 99.9%: a reading further out than this is a stray
const GIVE_UP = 5; // strays in a row: it's the filter that is wrong, so start again from the reading
const GAP = 30; // seconds without a reading: nothing carries over
// Phones often understate their error. How far readings really land from the prediction scales the
// reported error up or down, within reason (adaptive noise, from the normalised innovation).
const ADAPT = 0.05, SCALE_MIN = 0.5, SCALE_MAX = 6, SURPRISE_CAP = 4;
const STILL = 0.5; // m/s reported: standing
const V_ERR = 0.5, COURSE_ERR = 0.15; // m/s, and share of the speed: what Doppler velocity is good to

export class Kalman {
  // wander: m²/s³, how sharply the velocity can change. gate: see GATE. adapt: learn the noise (ADAPT).
  constructor(wander, gate = GATE, adapt = true) {
    Object.assign(this, { wander, gate, adapt, t: null, x: 0, z: 0, vx: 0, vz: 0, pp: 0, pv: 0, vv: 0, scale: 1, strays: 0, prior: null });
  }

  start(x, z, R, at) {
    Object.assign(this, { t: at, x, z, vx: 0, vz: 0, pp: R, pv: 0, vv: 4, strays: 0, prior: null });
  }

  // Runs the state forward to `at` (ms), and notes the prediction for the smoother.
  predict(at) {
    const dt = (at - this.t) / 1000, q = this.wander;
    this.t = at;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.pp += dt * (2 * this.pv + dt * this.vv) + (q * dt ** 3) / 3;
    this.pv += dt * this.vv + (q * dt * dt) / 2;
    this.vv += q * dt;
    this.prior = { dt, x: this.x, z: this.z, vx: this.vx, vz: this.vz, pp: this.pp, pv: this.pv, vv: this.vv };
  }

  // A position reading with error variance R. False: a stray, left out.
  correct(x, z, R, at) {
    R *= this.scale;
    const ix = x - this.x, iz = z - this.z, S = this.pp + R, surprise = (ix * ix + iz * iz) / S;
    if (this.adapt) this.scale = Math.min(SCALE_MAX, Math.max(SCALE_MIN, this.scale * Math.exp(ADAPT * (Math.min(surprise / 2, SURPRISE_CAP) - 1))));
    if (surprise > this.gate) {
      if (++this.strays < GIVE_UP) return false;
      this.start(x, z, R, at);
      return true;
    }
    this.strays = 0;
    const kp = this.pp / S, kv = this.pv / S;
    this.x += kp * ix;
    this.z += kp * iz;
    this.vx += kv * ix;
    this.vz += kv * iz;
    this.vv -= kv * this.pv;
    this.pv -= kp * this.pv;
    this.pp -= kp * this.pp;
    return true;
  }

  // A velocity reading with error `err` m/s.
  correctVelocity(vx, vz, err) {
    const S = this.vv + err * err, kp = this.pv / S, kv = this.vv / S;
    const ix = vx - this.vx, iz = vz - this.vz;
    this.x += kp * ix;
    this.z += kp * iz;
    this.vx += kv * ix;
    this.vz += kv * iz;
    this.pp -= kp * this.pv;
    this.pv -= kp * this.vv;
    this.vv -= kv * this.vv;
  }

  // A GPS reading { x, z, accuracy, at, speed (m/s or null), heading (radians, 0 = facing -z, or null) }.
  // Returns false for a stray or a reading out of order.
  feed({ x, z, accuracy, at, speed, heading }) {
    const err = Math.max(accuracy || 0, MIN_ERR), R = err * err;
    if (this.t == null || (at - this.t) / 1000 > GAP) {
      this.start(x, z, R, at);
      return true;
    }
    if (at <= this.t) return false;
    this.predict(at);
    const kept = this.correct(x, z, R, at);
    if (heading != null && speed != null) this.correctVelocity(-Math.sin(heading) * speed, -Math.cos(heading) * speed, Math.max(V_ERR, COURSE_ERR * speed));
    else if (speed != null && speed < STILL) this.correctVelocity(0, 0, V_ERR);
    return kept;
  }
}

// The best line through a whole track, each point using the readings after it as well as before
// (Rauch-Tung-Striebel smoother). rows: readings as for feed. Returns [[x, z]...].
export function smooth(rows, wander) {
  const k = new Kalman(wander);
  const out = rows.map((r) => {
    k.feed(r);
    return { x: k.x, z: k.z, vx: k.vx, vz: k.vz, pp: k.pp, pv: k.pv, vv: k.vv, prior: k.prior };
  });
  for (let i = rows.length - 2; i >= 0; i--) {
    const f = out[i], s = out[i + 1], p = s.prior;
    if (!p) continue; // the filter started afresh at i + 1
    const c11 = f.pp + p.dt * f.pv, c12 = f.pv, c21 = f.pv + p.dt * f.vv, c22 = f.vv;
    const det = p.pp * p.vv - p.pv * p.pv;
    if (!(det > 0)) continue;
    const g11 = (c11 * p.vv - c12 * p.pv) / det, g12 = (c12 * p.pp - c11 * p.pv) / det;
    const g21 = (c21 * p.vv - c22 * p.pv) / det, g22 = (c22 * p.pp - c21 * p.pv) / det;
    const dx = s.x - p.x, dz = s.z - p.z, dvx = s.vx - p.vx, dvz = s.vz - p.vz;
    f.x += g11 * dx + g12 * dvx;
    f.z += g11 * dz + g12 * dvz;
    f.vx += g21 * dx + g22 * dvx;
    f.vz += g21 * dz + g22 * dvz;
  }
  return out.map((p) => [p.x, p.z]);
}

// Which points of a track to keep (Ramer-Douglas-Peucker, measuring against where the rider would
// be at that moment on the straight line, so stops and changes of pace survive as well as corners).
// rows: [{ x, z, t (s), v (m/s, negative: unknown) }]. Returns ascending indices. A speed off by
// 1 m/s counts as VWEIGHT metres, and no two kept points end up over maxHop apart.
const VWEIGHT = 2;
export function simplify(rows, tol, maxHop) {
  const n = rows.length, keep = new Uint8Array(n), stack = [[0, n - 1]];
  if (n) keep[0] = keep[n - 1] = 1;
  while (stack.length) {
    const [a, b] = stack.pop();
    if (b - a < 2) continue;
    const A = rows[a], B = rows[b], T = B.t - A.t || 1;
    let worst = -1, at = -1;
    for (let i = a + 1; i < b; i++) {
      const p = rows[i], u = (p.t - A.t) / T;
      let d = Math.hypot(p.x - (A.x + (B.x - A.x) * u), p.z - (A.z + (B.z - A.z) * u));
      if (p.v >= 0 && A.v >= 0 && B.v >= 0) d = Math.max(d, VWEIGHT * Math.abs(p.v - (A.v + (B.v - A.v) * u)));
      if (d > worst) { worst = d; at = i; }
    }
    if (worst <= tol) {
      if (Math.hypot(B.x - A.x, B.z - A.z) <= maxHop) continue;
      at = (a + b) >> 1; // only too long: halve it
    }
    keep[at] = 1;
    stack.push([a, at], [at, b]);
  }
  const out = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}
