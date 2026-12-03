// Google-Maps-style camera gestures for a perspective camera looking at `target` on the ground.
//
// Touch: one finger drags the map (and a flick keeps it gliding); pinch zooms on the point between
// the fingers; twisting rotates (after a small dead zone, so a pinch doesn't spin the map); two
// fingers sliding up or down together tilt. Double-tap zooms in there, a two-finger tap zooms out,
// and double-tap-hold-slide zooms with one finger. Mouse: drag, wheel, right-drag to rotate and tilt.
//
// The camera's place is read back from `camera.position - target` on every update, so the rest of
// the app can still move the camera and target directly (following you).
import { Vec3, clamp, degToRad } from './vec.js';

// The camera's place round the target: distance, tilt from straight down (phi), turn (theta).
class Spherical {
  constructor() { this.radius = 1; this.phi = 0; this.theta = 0; }
  setFromVector3(v) {
    this.radius = v.length();
    this.theta = this.radius === 0 ? 0 : Math.atan2(v.x, v.z);
    this.phi = this.radius === 0 ? 0 : Math.acos(clamp(v.y / this.radius, -1, 1));
    return this;
  }
}

// Times are the touches' own timestamps, so a busy frame doesn't turn a double-tap into two taps.
const TAP_MS = 300, TAP_PX = 10, DOUBLE_MS = 350, DOUBLE_PX = 40;
const ROTATE_DEAD = 0.17; // radians of twist before rotation starts (about 10°)
const ZOOM_DEAD = 0.08; // log of pinch spread before zoom starts
const TILT_PX = 12; // both fingers this far up or down, side by side, before tilt starts
const FLAT_TILT = 0.78; // steepest lean of the 2D map (45°); map2d.js may hold it lower when zoomed in close

export class MapControls {
  constructor(camera, dom) {
    this.camera = camera;
    this.dom = dom;
    this.target = new Vec3();
    this.minDistance = 4;
    this.maxDistance = 1300;
    // When following you, gestures turn and zoom around it instead of the fingers.
    this.follow = false;
    this.onPan = null; // called when the user drags the map away
    this.onTap = null; // (clientX, clientY): a single tap, after the double-tap window has passed
    this.onLongPress = null; // (clientX, clientY)
    this.sph = new Spherical();
    this.vel = new Vec3(); // fling, metres per second
    this.zoomTo = null; // { x, y, log } eased zoom towards a screen point
    this.turnTo = null; // { yaw, tilt } eased turn (compass)
    this.pointers = new Map();
    this.gesture = null;
    this.lastTap = null;
    this.tmpA = new Vec3();
    this.tmpB = new Vec3();
    this.offset = new Vec3();
    this.mid = new Vec3();
    dom.style.touchAction = 'none';
    dom.addEventListener('pointerdown', (e) => this.down(e));
    dom.addEventListener('pointermove', (e) => this.move(e));
    dom.addEventListener('pointerup', (e) => this.up(e));
    dom.addEventListener('pointercancel', (e) => this.up(e, true));
    dom.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    dom.addEventListener('contextmenu', (e) => e.preventDefault());
    this.read();
  }

  getDistance() {
    return this.sph.radius;
  }
  get yaw() {
    return this.sph.theta;
  }
  get tilt() {
    return this.sph.phi;
  }
  // Still gliding after a flick, or easing a zoom or turn: the view is moving without a finger on it.
  get moving() {
    return this.vel.lengthSq() > 0.01 || !!this.zoomTo || !!this.turnTo;
  }

  // ---------- camera <-> spherical ----------
  read() {
    this.sph.setFromVector3(this.offset.copy(this.camera.position).sub(this.target));
  }
  write() {
    const s = this.sph;
    s.radius = clamp(s.radius, this.minDistance, this.maxDistance);
    s.phi = clamp(s.phi, 0.001, FLAT_TILT); // leans back a little at most, like Google Maps
    const k = s.radius * Math.sin(s.phi);
    this.offset.set(k * Math.sin(s.theta), s.radius * Math.cos(s.phi), k * Math.cos(s.theta));
    this.camera.position.copy(this.target).add(this.offset);
  }
  // Moves the target and camera together (a pan).
  shift(d) {
    this.target.add(d);
    this.camera.position.add(d);
  }

  // The ground point under a screen point (on the plane through the target), or null near the horizon.
  ground(x, y, out) {
    const r = this.dom.getBoundingClientRect();
    const nx = ((x - r.left) / r.width) * 2 - 1, ny = -((y - r.top) / r.height) * 2 + 1;
    // The camera's axes: it looks from its position at the target, north-up on the screen when
    // unturned (z back towards the camera, x to the right, y up the screen).
    const c = this.camera.position, t = this.target;
    let zx = c.x - t.x, zy = c.y - t.y, zz = c.z - t.z;
    const zl = Math.hypot(zx, zy, zz) || 1;
    zx /= zl; zy /= zl; zz /= zl;
    let xx = zz, xz = -zx; // up (0, 1, 0) × z
    const xl = Math.hypot(xx, xz) || 1;
    xx /= xl; xz /= xl;
    const yx = zy * xz, yy = zz * xx - zx * xz, yz = -zy * xx; // z × x
    const h = Math.tan(degToRad(this.camera.fov) / 2), w = h * this.camera.aspect;
    const dx = -zx + nx * w * xx + ny * h * yx, dy = -zy + ny * h * yy, dz = -zz + nx * w * xz + ny * h * yz;
    if (dy >= -1e-6) return null; // at or above the horizon
    const k = (t.y - c.y) / dy;
    out.set(c.x + dx * k, t.y, c.z + dz * k);
    if (out.distanceTo(c) > this.sph.radius * 6) return null;
    return out;
  }

  // Changes the view with `fn` (on this.sph) while keeping the ground under (x, y) in place.
  anchored(x, y, fn) {
    const a = !this.follow && this.ground(x, y, this.tmpA);
    fn(this.sph);
    this.write();
    if (!a) return;
    const b = this.ground(x, y, this.tmpB);
    if (b) this.shift(a.sub(b));
  }
  zoomAt(x, y, factor) {
    this.anchored(x, y, (s) => { s.radius *= factor; });
  }
  center() {
    const r = this.dom.getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  }

  // ---------- programmatic ----------
  // Eased zoom by `factor` towards a screen point (double-tap, two-finger tap).
  animateZoom(x, y, factor) {
    this.zoomTo = { x, y, log: Math.log(factor) };
  }
  // Eased turn to a yaw and/or tilt (the compass).
  animateTurn(yaw, tilt) {
    this.turnTo = { yaw, tilt };
  }
  stop() {
    this.vel.set(0, 0, 0);
    this.zoomTo = this.turnTo = null;
  }

  update(dt = 1 / 60) {
    this.read();
    if (this.vel.lengthSq() > 0.01) {
      this.shift(this.tmpA.copy(this.vel).multiplyScalar(dt));
      this.vel.multiplyScalar(Math.exp(-dt * 3.5));
    } else this.vel.set(0, 0, 0);
    const k = 1 - Math.exp(-dt * 14);
    if (this.zoomTo) {
      const z = this.zoomTo, step = z.log * k;
      z.log -= step;
      this.zoomAt(z.x, z.y, Math.exp(step));
      if (Math.abs(z.log) < 0.002) this.zoomTo = null;
    }
    if (this.turnTo) {
      const t = this.turnTo;
      const dy = Math.atan2(Math.sin(t.yaw - this.sph.theta), Math.cos(t.yaw - this.sph.theta));
      this.sph.theta += dy * k;
      if (t.tilt != null) this.sph.phi += (t.tilt - this.sph.phi) * k;
      if (Math.abs(dy) < 0.002 && (t.tilt == null || Math.abs(t.tilt - this.sph.phi) < 0.002)) this.turnTo = null;
    }
    this.write();
  }

  // ---------- pointers ----------
  down(e) {
    this.dom.setPointerCapture?.(e.pointerId);
    this.stop();
    const now = e.timeStamp;
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, t0: now });
    const n = this.pointers.size;
    clearTimeout(this.pressTimer);
    clearTimeout(this.tapTimer);
    if (n === 1) {
      // A second tap starting soon after a tap, near it: double-tap (zoom in) or hold-and-slide zoom.
      const lt = this.lastTap;
      const again = lt && now - lt.t < DOUBLE_MS && Math.hypot(e.clientX - lt.x, e.clientY - lt.y) < DOUBLE_PX;
      this.lastTap = null;
      const turn = e.pointerType === 'mouse' && (e.button === 2 || e.ctrlKey || e.shiftKey);
      this.gesture = { kind: again ? 'quickzoom' : turn ? 'turn' : 'pan', moved: false, t0: now, at: now, v: new Vec3() };
      if (!again && !turn && this.onLongPress) {
        const { clientX: x, clientY: y } = e;
        this.pressTimer = setTimeout(() => {
          if (this.gesture && !this.gesture.moved && this.pointers.size === 1) {
            this.gesture.kind = 'done';
            this.onLongPress(x, y);
          }
        }, 550);
      }
    } else if (n === 2) {
      for (const q of this.pointers.values()) { q.x0 = q.x; q.y0 = q.y; } // measured from here on
      const prev = this.pair();
      // The ground under each finger: the gesture keeps these two spots under the fingers.
      const ga = this.ground(prev.a.x, prev.a.y, new Vec3()), gb = this.ground(prev.b.x, prev.b.y, new Vec3());
      this.gesture = {
        kind: 'two', mode: null, moved: false, t0: this.gesture?.t0 ?? now, maxPointers: 2,
        dist0: prev.dist, angle0: prev.angle, x0: prev.x, y0: prev.y, prev, ga, gb,
      };
    } else if (this.gesture) this.gesture.maxPointers = n;
  }

  pair() {
    const [a, b] = [...this.pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x), a: { ...a }, b: { ...b } };
  }

  move(e) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    let px = p.x, py = p.y;
    p.x = e.clientX;
    p.y = e.clientY;
    const g = this.gesture;
    if (!g) return;
    if (!g.moved && Math.hypot(p.x - p.x0, p.y - p.y0) < TAP_PX * 0.6) return;
    if (!g.moved) {
      clearTimeout(this.pressTimer);
      [px, py] = [p.x0, p.y0]; // past the slop: the map catches up with the finger
    }
    g.moved = true;
    if (g.kind === 'pan') {
      const a = this.ground(px, py, this.tmpA), b = this.ground(p.x, p.y, this.tmpB);
      if (!a || !b) return;
      if (this.follow) this.onPan?.(); // dragging the map stops following you
      const d = a.sub(b);
      this.shift(d);
      // Speed for a flick, smoothed over the last few moves (they may come merged, a frame apart).
      const dt = Math.max(8, e.timeStamp - g.at) / 1000;
      g.at = e.timeStamp;
      g.movedAt = performance.now(); // when handled: merged moves can carry stale timestamps
      g.v.multiplyScalar(0.4).addScaledVector(d, 0.6 / dt);
    } else if (g.kind === 'turn') {
      const [cx, cy] = this.center();
      this.anchored(cx, cy, (s) => {
        s.theta -= (p.x - px) * 0.006;
        s.phi -= (p.y - py) * 0.005;
      });
    } else if (g.kind === 'quickzoom') {
      // Slide down to zoom in, up to zoom out, around where the double-tap landed.
      this.zoomAt(p.x0, p.y0, Math.exp(-(p.y - py) * 0.008));
    } else if (g.kind === 'two' && this.pointers.size === 2) {
      this.twoFingers(g);
    }
  }

  twoFingers(g) {
    const cur = this.pair(), prev = g.prev;
    g.prev = cur;
    if (!g.mode) {
      // Decide once what the two fingers are doing; until then nothing moves.
      // Tilt is judged the way hands move: the fingers together go mostly up or down (within about
      // 40° of straight), both the same way, though one may lag or slant. Up-and-down movement
      // gets more room to become a tilt before it counts as a two-finger drag.
      const da = cur.a.y - cur.a.y0, db = cur.b.y - cur.b.y0;
      const mx = cur.x - g.x0, my = cur.y - g.y0, moved = Math.hypot(mx, my);
      const sideBySide = Math.abs(Math.sin(cur.angle)) < 0.8;
      const twist = Math.abs(Math.atan2(Math.sin(cur.angle - g.angle0), Math.cos(cur.angle - g.angle0)));
      const spread = Math.abs(Math.log(cur.dist / g.dist0));
      const upDown = Math.abs(my) > Math.abs(mx) * 1.2;
      const together = Math.sign(da) === Math.sign(db) && Math.min(Math.abs(da), Math.abs(db)) > TILT_PX / 2;
      // Spreading apart a little while pushing up is still a tilt; as much as a pinch is not.
      const steady = spread < ZOOM_DEAD * 1.5 && Math.abs(cur.dist - g.dist0) < Math.abs(my) * 0.5;
      // One finger moving up before the other looks like a twist round the still one: while the
      // fingers sit side by side and neither goes the other way, a twist must turn twice as far.
      const maybeTilt = sideBySide && upDown && da * db >= 0;
      if (sideBySide && upDown && together && Math.abs(my) > TILT_PX && steady) g.mode = 'tilt';
      else if (twist > (maybeTilt ? ROTATE_DEAD * 2 : ROTATE_DEAD)) g.mode = 'rotate'; // rotates, and zooms and pans as well
      else if (spread > ZOOM_DEAD) g.mode = 'zoom'; // zooms and pans
      else if (moved > (upDown && sideBySide ? TAP_PX * 5 : TAP_PX * 2)) g.mode = 'zoom'; // a two-finger drag
      if (!g.mode) return;
    }
    if (g.mode === 'tilt') {
      const [cx, cy] = this.center();
      this.anchored(cx, cy, (s) => { s.phi -= (cur.y - prev.y) * 0.006; });
      return;
    }
    if (g.mode === 'zoom' && Math.abs(Math.atan2(Math.sin(cur.angle - g.angle0), Math.cos(cur.angle - g.angle0))) > ROTATE_DEAD * 1.5) g.mode = 'rotate';
    if (g.ga && g.gb) this.holdUnder(g.ga, g.gb, cur.a, cur.b, g.mode === 'rotate');
    else {
      // The fingers started off the ground (on the sky): just zoom with their spread.
      this.sph.radius *= prev.dist / Math.max(1, cur.dist);
      this.write();
    }
  }

  // Put ground spots ga and gb back under fingers fa and fb: zoom by the ratio of the spots'
  // distance apart to the distance apart of the ground now under the fingers, turn by the
  // difference in their directions (turning the camera by d turns that ground by d too), then
  // move the map so the middle of the two lands between the fingers. Zoom and turn act about the
  // target, where they scale and turn the ground under any screen point exactly, so this is exact
  // up to what the limits on zoom allow. Following you, only the zoom and turn apply.
  holdUnder(ga, gb, fa, fb, turn) {
    const a = this.ground(fa.x, fa.y, this.tmpA), b = this.ground(fb.x, fb.y, this.tmpB);
    if (!a || !b) return;
    const want = Math.hypot(gb.x - ga.x, gb.z - ga.z), now = Math.hypot(b.x - a.x, b.z - a.z);
    if (now > 1e-3) this.sph.radius *= want / now;
    if (turn) {
      const d = Math.atan2(gb.x - ga.x, gb.z - ga.z) - Math.atan2(b.x - a.x, b.z - a.z);
      this.sph.theta += Math.atan2(Math.sin(d), Math.cos(d));
    }
    this.write();
    if (this.follow) return;
    const a2 = this.ground(fa.x, fa.y, this.tmpA), b2 = this.ground(fb.x, fb.y, this.tmpB);
    if (!a2 || !b2) return;
    this.shift(this.mid.copy(ga).add(gb).sub(a2).sub(b2).multiplyScalar(0.5)); // (ga + gb) / 2 - (a2 + b2) / 2
  }

  up(e, cancelled = false) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(e.pointerId);
    clearTimeout(this.pressTimer);
    const g = this.gesture;
    const now = e.timeStamp;
    if (!g || cancelled) {
      if (!this.pointers.size) this.gesture = null;
      return;
    }
    if (g.kind === 'two') {
      if (this.pointers.size === 1) {
        // One finger lifted: carry on panning with the other, without a jump.
        if (g.moved || g.mode) {
          this.gesture = { kind: 'pan', moved: true, t0: g.t0, at: now, v: new Vec3(), maxPointers: g.maxPointers };
          return;
        }
        g.waiting = true; // a two-finger tap ends when the second finger lifts
        return;
      }
      if (!this.pointers.size) {
        if (!g.moved && !g.mode && now - g.t0 < TAP_MS * 1.6 && (g.maxPointers ?? 2) === 2) {
          const [cx, cy] = this.center();
          this.animateZoom(cx, cy, 2); // two-finger tap: zoom out
        }
        this.gesture = null;
      }
      return;
    }
    if (this.pointers.size) return;
    this.gesture = null;
    if (g.kind === 'pan' && g.moved) {
      // Flick: if the finger was still moving when it lifted, the map glides on at its speed
      // (at most four screen-heights' worth a second) and slows to a stop.
      // Still moving: by the touches' own clock, or by when they were handled (a slow frame can
      // land between the last move and the lift, and merged moves can carry stale timestamps).
      const moving = now - g.at < 100 || performance.now() - (g.movedAt ?? -Infinity) < 100;
      if (moving && g.v.lengthSq() > 1 && !this.follow) {
        const max = this.sph.radius * 4;
        this.vel.copy(g.v).setY(0);
        if (this.vel.length() > max) this.vel.setLength(max);
      }
      return;
    }
    const tap = !g.moved && now - g.t0 < TAP_MS;
    if (g.kind === 'quickzoom' && !g.moved) {
      this.animateZoom(p.x0, p.y0, 0.5); // double-tap: zoom in there
      return;
    }
    if (tap && g.kind === 'pan') {
      this.lastTap = { t: now, x: p.x0, y: p.y0 };
      const { x0, y0 } = p;
      this.tapTimer = setTimeout(() => this.onTap?.(x0, y0), DOUBLE_MS);
    }
  }

  wheel(e) {
    e.preventDefault();
    this.stop();
    const lines = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
    this.zoomAt(e.clientX, e.clientY, Math.exp(clamp(e.deltaY * lines, -200, 200) * 0.0018));
  }
}
