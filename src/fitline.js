// Ride lines as drawn: the recorded GPS points laid onto the roads (Graph.matchTrack, in the
// road-graph worker), so they sit on the road and turn its corners instead of running beside it
// and cutting across. The stored ride keeps its raw points; this is only for drawing. Until the
// fitted line is back (or with no road graph) the raw points are drawn. Each fit also tells which
// road pieces the ride went along (for the roads-you've-ridden layer).
export class FittedLines {
  // onChange(key, pieces): a fitted line has come back (pieces: [[e, share ridden]...]), so the
  // map should draw again.
  constructor(router, onChange) {
    this.router = router;
    this.onChange = onChange;
    this.lines = new Map(); // key -> { n (points fitted), fit, pieces, busy, out, outN, waiting }
    this.version = 0; // goes up with each fitted line that comes back
  }

  // The line to draw for `pts` ([[x, z]...], world metres; may grow, for the ride being recorded):
  // the fitted line for the points fitted so far, then any newer raw points. breaks: indices that
  // begin a new piece (after a pause by hand). Asks for a fresh fit whenever points were added.
  // foot: a walk, laid onto footpaths as well.
  line(key, pts, breaks = [], foot = false) {
    let c = this.lines.get(key);
    if (!c) this.lines.set(key, (c = { n: 0, fit: null, busy: false, out: pts, outN: -1, waiting: [] }));
    if (c.n !== pts.length && !c.busy && this.router.segs) this.refit(key, c, pts, breaks, foot);
    if (c.outN !== pts.length) {
      c.out = c.fit ? c.fit.concat(pts.slice(c.n)) : pts;
      c.outN = pts.length;
    }
    return c.out;
  }

  // The fitted line for a whole (finished) ride, once it is back.
  fit(key, pts, breaks = [], foot = false) {
    const c = this.lines.get(key);
    if (c?.fit && c.n === pts.length) return Promise.resolve(c.fit);
    this.line(key, pts, breaks, foot);
    const w = this.lines.get(key);
    if (!w.busy) return Promise.resolve(w.out); // no road graph: the raw points
    return new Promise((resolve) => w.waiting.push(resolve));
  }

  refit(key, c, pts, breaks, foot) {
    const n = pts.length;
    c.busy = true;
    this.router.ask('matchTrack', pts.slice(0, n), breaks, true, foot).then(({ line, pieces }) => {
      c.fit = line;
      c.pieces = pieces;
    }, (err) => {
      console.warn('ride line not fitted', err);
      c.fit = c.pieces = null; // the raw points, all of them
    }).finally(() => {
      c.n = n;
      c.busy = false;
      c.outN = -1;
      this.version++;
      for (const resolve of c.waiting.splice(0)) resolve(c.fit ?? pts);
      this.onChange?.(key, c.pieces);
    });
  }

  // The road pieces of the last fit for `key` ([[e, share ridden]...]), or null.
  pieces(key) {
    return this.lines.get(key)?.pieces ?? null;
  }

  // Forget the lines of rides no longer shown (keep: the keys still wanted).
  keepOnly(keep) {
    for (const key of this.lines.keys()) if (!keep.has(key)) this.lines.delete(key);
  }
}
