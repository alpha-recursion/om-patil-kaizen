// Keeps a GPS position on the road being ridden. Readings are 5-20 m off, and the error leans the
// same way for several seconds, so the raw position wanders into buildings beside the street or
// onto a service lane running alongside it. Each frame the (glided) position is moved onto the
// fitting road: roads within 30 m are scored by how far the position is from the road's edge (so
// a wide main road is "under" you sooner than a narrow lane beside it) and by how well they line up
// with the direction of travel.
// Running on from one piece of a road to the next happens at once. Moving to a road that isn't
// joined to this one (a parallel lane) needs the other road to win clearly (by `margin` metres) for
// `jump` GPS readings in a row; a joined road needs `votes`. With no road within 40 m, or this one
// left 25 m behind, the best road is taken at once.
const DEFAULTS = { near: 30, far: 40, votes: 3, jump: 6, margin: 5, wide: 1, lost: 25, turn: 20 };

export class RoadSnap {
  constructor(router, opts = {}) {
    this.router = router;
    this.o = { ...DEFAULTS, ...opts };
    this.reset();
  }

  reset() {
    this.edge = -1;
    this.pending = -1;
    this.votes = 0;
    this.lastFix = null;
  }

  // (x, z): where GPS puts the rider; heading: nose direction in radians (0 = facing -z) or null;
  // fixTime: identifies the GPS reading.
  // Returns the snapped road point ({ x, z, ux, uz, ... } from Router.roadsNear) or null.
  snap(x, z, heading, fixTime) {
    const { near: NEAR, far, votes: VOTES, jump, margin, wide, lost, turn } = this.o;
    const near = this.router.roadsNear(x, z, far);
    if (!near.length) {
      this.reset();
      return null;
    }
    const fx = heading == null ? 0 : -Math.sin(heading), fz = heading == null ? 0 : -Math.cos(heading);
    const score = (c) => Math.max(0, c.dist - wide * c.halfW) // metres outside the road's edge
      + (heading == null ? 0 : turn * (1 - Math.abs(fx * c.ux + fz * c.uz))); // roads across the travel cost more
    const pool = near.filter((c) => c.dist <= NEAR);
    const pick = (list) => list.reduce((p, q) => (score(q) < score(p) ? q : p));
    const best = pick(pool.length ? pool : near.slice(0, 1));
    const cur = near.find((c) => c.e === this.edge);
    const take = (c) => {
      this.edge = c.e;
      this.pending = -1;
      return c;
    };
    if (!cur || cur.dist > lost) return take(best);
    const touches = (c) => c.a === cur.a || c.a === cur.b || c.b === cur.a || c.b === cur.b;
    // Past the end of this piece: run on along the road (the best piece joined to this one).
    if (cur.t === 0 || cur.t === 1) {
      const joined = pool.filter((c) => c.e !== cur.e && touches(c));
      const next = joined.length && pick(joined);
      if (next && score(next) < score(cur)) {
        if (next.e === best.e || score(next) <= score(best) + margin) return take(next);
      }
    }
    if (best.e === this.edge || score(best) > score(cur) - margin) {
      this.pending = -1;
      return cur;
    }
    if (fixTime !== this.lastFix) {
      this.lastFix = fixTime;
      this.votes = best.e === this.pending ? this.votes + 1 : 1;
      this.pending = best.e;
      if (this.votes >= (touches(best) ? VOTES : jump)) return take(best);
    }
    return cur;
  }
}
