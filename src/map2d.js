// The 2D map of Pune on a plain 2D canvas.
//
// The bundled z14 tiles are decoded once into flat paths. The map is cut into squares of 256 CSS
// px that are drawn once per zoom level into small bitmaps and then only copied (moved, scaled,
// turned) while the map moves; with nothing changing, nothing is drawn at all. Ridden roads, the
// ride's trail, labels and you are drawn over the squares on each frame. Its look follows the
// app's Light or Dark theme (map2dtiles.js LIGHT, DARK).
import { DARK, decode, STREETS_FROM, colourOf } from './map2dtiles.js';
import { RECENCY_WEEK } from './areas.js';
import { online, getTile, MAX_Z } from './onlinemap.js';

const D = 256; // CSS pixels per cached square
const PLANE_W = 1.8, PLANE_H = 2.6; // tilted: the leaning sheet of map, in screens wide and tall
const SQ_SCALE = Math.min(globalThis.devicePixelRatio || 1, 2); // bitmap pixels per CSS pixel of a square
const MAX_SQUARES = 90; // bitmaps kept, about 1 MB each
const NEW_PER_FRAME = 3; // squares drawn per frame at most; the rest wait for the next frame
const FADE_MS = 160; // a newly drawn square fades in over this long
const MAX_SOURCES = 80; // decoded tiles kept (about 1 MB each)
const ONLINE_ONLY_BELOW = 11; // square level under which the online map draws without the bundle
const BASE = import.meta.env.BASE_URL;
const TILES = `${BASE}tiles`;
const LABEL_FONT = '"Google Sans Flex", system-ui, Roboto, sans-serif'; // the app's font (index.html)

// Names of the land, biggest first, as Google Maps does: countries from afar, then India's states,
// its cities, districts and towns, and Maharashtra's villages close in, each fading in and out over
// half a zoom step at the ends of its band. Places from india.json (tools/build-india-places.mjs).
const COUNTRIES = [
  ['India', 22.6, 79.2, true], ['Pakistan', 29.6, 69.3], ['China', 33.5, 96], ['Nepal', 28.2, 84], ['Bhutan', 27.4, 90.5],
  ['Bangladesh', 23.9, 90.3], ['Myanmar', 21.6, 95.9], ['Sri Lanka', 7.8, 80.7], ['Afghanistan', 33.8, 66.2],
  ['Iran', 31.5, 55], ['Oman', 20.8, 56.5], ['Thailand', 15.5, 101], ['Tajikistan', 38.8, 71.2], ['Maldives', 3.2, 73.2],
];
// [from, to] map zoom of each kind of name.
const BAND = { country: [0, 7], state: [4.3, 8], city: [5.3, 12.2], district: [7.5, 10], town: [8.6, 13.2], village: [11.2, 14.5] };
const fadeIn = (zoom, [from, to]) => Math.max(0, Math.min(1, (zoom - from) / 0.5, (to - zoom) / 0.5));

const xz = ([x, z]) => ({ x, z });
const UI_OVER_MAP = '#searchBar, #streetChip, #actions .fab, #scale, #mapCard, #tabs, #edgeArrow';
const SAME_PLACE = 1500; // metres: a town or village this near a city area is that area, named once

// ---------- one cached square ----------
// Square (L, i, j) covers 2^(14-L) z14 tiles each way; it is D CSS px wide at map zoom L - 1.
// Its parts are tiles of any zoom (sz). An online tile goes under the bundled ones: where the bundle
// has a tile, the online drawing is wiped first, so Pune is always drawn from the bundle.
function drawSquare(L, i, j, parts, theme) {
  const c = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(D * SQ_SCALE, D * SQ_SCALE) : Object.assign(document.createElement('canvas'), { width: D * SQ_SCALE, height: D * SQ_SCALE });
  const g = c.getContext('2d');
  g.fillStyle = theme.bg;
  g.fillRect(0, 0, c.width, c.height);
  g.lineCap = g.lineJoin = 'round';
  const under = parts.filter((p) => p.online), over = parts.filter((p) => !p.online);
  drawParts(g, L, i, j, under, theme);
  if (under.length) {
    g.fillStyle = theme.bg;
    for (const { sx, sy } of over) {
      const k = 2 ** (L - 14);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillRect((sx * k - i) * D * SQ_SCALE, (sy * k - j) * D * SQ_SCALE, D * k * SQ_SCALE, D * k * SQ_SCALE);
    }
  }
  drawParts(g, L, i, j, over, theme);
  return c;
}

function drawParts(g, L, i, j, parts, theme) {
  const zoom = L - 1;
  for (const pass of ['green', 'areas', 'water', 'case', 'rest']) {
    if (pass === 'case' && !theme.roadCase) continue;
    for (const { sx, sy, sz = 14, src } of parts) {
      const k = 2 ** (L - sz);
      const s = D * k * SQ_SCALE, ox = (sx * k - i) * D * SQ_SCALE, oy = (sy * k - j) * D * SQ_SCALE;
      const u0 = i / k - sx, u1 = (i + 1) / k - sx, v0 = j / k - sy, v1 = (j + 1) / k - sy, pad = 0.03 / k;
      g.setTransform(s, 0, 0, s, ox, oy);
      for (const f of src.feats) {
        const st = f.style, b = f.bbox;
        if (f.kind === 'area') {
          if (pass !== (st.water ? 'water' : st.land === 'green' ? 'green' : 'areas')) continue;
        } else if (pass === 'case' ? !st.road || st.road === 'rail' : pass !== 'rest') continue;
        if (st.minZoom && zoom < st.minZoom) continue;
        if (b[2] < u0 - pad || b[0] > u1 + pad || b[3] < v0 - pad || b[1] > v1 + pad) continue;
        // Shapes smaller than half a pixel are left out zoomed out: they cost time and show nothing.
        if (f.kind !== 'line' && Math.max(b[2] - b[0], b[3] - b[1]) * s < 0.5) continue;
        g.beginPath();
        for (const a of f.rings) {
          g.moveTo(a[0], a[1]);
          for (let n = 2; n < a.length; n += 2) g.lineTo(a[n], a[n + 1]);
        }
        const colour = f.kind === 'building' ? null : colourOf(theme, st);
        if (f.kind === 'area') {
          if (!colour) continue;
          g.fillStyle = colour;
          g.fill('evenodd');
          if (st.water && theme.waterLine) {
            g.strokeStyle = theme.waterLine;
            g.lineWidth = SQ_SCALE / s;
            g.stroke();
          }
        } else if (f.kind === 'building') {
          g.fillStyle = theme.building;
          g.fill('evenodd');
          g.strokeStyle = theme.buildingLine;
          g.lineWidth = SQ_SCALE / s;
          g.stroke();
        } else {
          if (!colour) continue;
          if (st.border) {
            // Borders: a solid line for a country, a fine dashed one for a state.
            const u = SQ_SCALE / s;
            g.strokeStyle = colour;
            g.lineWidth = (st.border === 2 ? 1.3 : 0.8) * u;
            if (st.border === 4) g.setLineDash([4 * u, 3 * u]);
            g.stroke();
            g.setLineDash([]);
            continue;
          }
          // Far out the least widths shrink too, so the few highways left read as fine threads.
          const far = Math.min(1, Math.max(0.4, (zoom - 4) / 7));
          const w = (Math.max((st.min ?? 0.6) * far, st.w * 2 ** (zoom - 16)) * SQ_SCALE) / s;
          g.strokeStyle = pass === 'case' ? theme.roadCase : colour;
          g.lineWidth = pass === 'case' ? w + (2 * SQ_SCALE) / s : w;
          g.stroke();
        }
      }
    }
  }
}

export class Map2D {
  // proj: the world's Projection; parent: the element the canvas goes in.
  constructor(proj, parent, { theme = DARK } = {}) {
    this.proj = proj;
    this.theme = theme;
    this.canvas = document.createElement('canvas');
    this.canvas.id = 'map2d';
    this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    parent.prepend(this.canvas);
    this.g = this.canvas.getContext('2d', { alpha: false });
    // Tilted, the map above leans back (a CSS perspective the GPU applies) and names, pins and you
    // are drawn upright on this layer over it.
    this.top = document.createElement('canvas');
    this.top.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
    this.top.hidden = true;
    this.canvas.after(this.top);
    this.gTop = this.top.getContext('2d');
    this.leaning = false;
    this.sources = new Map(); // "x/y" -> { feats, names } | Promise | null (outside the bundle)
    this.squares = new Map(); // "L/i/j" -> bitmap | 'pending'
    this.stale = new Set(); // squares to draw again when there's time, keeping the old one meanwhile
    this.born = new Map(); // "L/i/j" -> when it was drawn, to fade it in
    this.bundle = fetch(`${TILES}/manifest.json`).then((r) => r.json()).then((m) => {
      this.have = new Set(m.tiles.map(([x, y]) => `${x}/${y}`));
      this.haveLow = new Set((m.low ?? []).map((t) => t.join('/')));
      const xs = m.tiles.map((t) => t[0]), ys = m.tiles.map((t) => t[1]);
      this.tileBox = [Math.min(...xs), Math.min(...ys), Math.max(...xs) + 1, Math.max(...ys) + 1];
      this.dirty = true;
    }).catch(() => { this.have = new Set(); });
    // India's official outline (tools/build-india-border.mjs), in world metres, drawn over the tiles.
    this.india = null;
    fetch(`${BASE}india-border.json`).then((r) => r.json()).then(({ rings }) => {
      const path = new Path2D(), n = 2 ** 14;
      for (const a of rings) for (let k = 0; k < a.length; k += 2) {
        const r = (a[k + 1] * Math.PI) / 180;
        const [x, z] = this.proj.toWorld(((a[k] + 180) / 360) * n, ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n);
        if (k) path.lineTo(x, z); else path.moveTo(x, z);
      }
      this.india = path;
      this.dirty = true;
    }).catch(() => {});
    // The names of the land (see COUNTRIES): loaded once, kept as world points.
    this.regions = null;
    fetch(`${BASE}india.json`).then((r) => r.json()).then((j) => { this.regions = this.buildRegions(j); this.dirty = true; }).catch(() => {});
    // Labels drawn before the font arrives use the fallback; draw again once it's in.
    document.fonts?.load(`12px ${LABEL_FONT}`).then(() => { this.dirty = true; }, () => {});
    this.ridden = null; // { path, version }
    this.drawnLabels = []; // what the last frame printed, for taps: { name, kind, x, z, box }
    this.streetCands = null; // street name spots near the view: { at: [x, z, L], list }
    this.dirty = true;
    this.lastSig = '';
    this.complete = false; // the last frame had every square it needed
    this.resize();
  }

  // Light or Dark: the squares are drawn again in the new colours (the decoded tiles stay).
  setTheme(theme) {
    if (theme === this.theme) return;
    this.theme = theme;
    for (const [k, v] of this.squares) if (v !== 'pending') this.squares.delete(k);
    this.dirty = true;
  }

  resize() {
    const dpr = globalThis.devicePixelRatio || 1;
    this.W = innerWidth;
    this.H = innerHeight;
    this.dpr = dpr;
    this.top.width = this.canvas.width = Math.round(this.W * dpr);
    this.top.height = this.canvas.height = Math.round(this.H * dpr);
    this.lean(false, true);
    this.dirty = true;
  }

  // Switch the canvas between the screen (flat) and a larger sheet of map that leans back (tilted):
  // the sheet reaches further up than the screen, since tilted the top of the screen looks far ahead,
  // and is drawn at most 1.5 pixels per CSS pixel (the far part shrinks anyway).
  lean(on, force = false) {
    if (on === this.leaning && !force) return;
    this.leaning = on;
    const c = this.canvas;
    if (on) {
      this.PW = Math.round(this.W * PLANE_W);
      this.PH = Math.round(this.H * PLANE_H);
      this.pdpr = Math.min(this.dpr, 1.5);
      c.width = Math.round(this.PW * this.pdpr);
      c.height = Math.round(this.PH * this.pdpr);
      Object.assign(c.style, { inset: '', left: '0', top: '0', width: this.PW + 'px', height: this.PH + 'px', transformOrigin: '0 0' });
    } else {
      c.width = Math.round(this.W * this.dpr);
      c.height = Math.round(this.H * this.dpr);
      Object.assign(c.style, { inset: '0', width: '100%', height: '100%', transform: '' });
    }
    this.top.hidden = !on;
    this.dirty = true;
  }

  // The steepest lean (up to the one asked for) at which the leaning sheet still covers the screen.
  fitTilt(want, f, ay) {
    if (!(want > 0.02)) return 0;
    const { W, H } = this, above = H * PLANE_H - (H - ay) - 0.06 * H; // sheet above the centre
    const ok = (t) => {
      const sn = Math.sin(t), cs = Math.cos(t), den = cs - (ay * sn) / f;
      if (den <= 0.05) return false;
      const d = ay / den; // sheet pixels from the centre up to the top of the screen
      return d <= above - 0.04 * H && (W / 2) * (1 + (d * sn) / f) <= (W * PLANE_W) / 2 - 4;
    };
    if (ok(want)) return want;
    let lo = 0, hi = want;
    for (let n = 0; n < 12; n++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
    return lo;
  }

  // ---------- data ----------
  // Fetch and decode a tile in the tile worker (a phone takes 10–25 ms a tile, and zooming out asks
  // for dozens at once), or here if there is no worker.
  load(x, y, z = 14) {
    return this.decodeIn({ url: new URL(`${TILES}/${z}/${x}/${y}.pbf`, location.href).href });
  }
  // msg: { url } of a bundled tile, or { buf } with an online tile's bytes.
  decodeIn(msg) {
    if (this.worker === undefined) {
      try {
        this.worker = new Worker(new URL('./map2dworker.js', import.meta.url), { type: 'module' });
        this.waiting = new Map();
        this.worker.onmessage = ({ data }) => {
          const w = this.waiting.get(data.id);
          this.waiting.delete(data.id);
          if (data.error) w.fail(new Error(data.error));
          else w.done(data.src);
        };
        this.worker.onerror = () => { this.worker = null; }; // later tiles decode here
      } catch {
        this.worker = null;
      }
    }
    if (!this.worker) return (msg.buf ? Promise.resolve(msg.buf) : fetch(msg.url).then((r) => r.arrayBuffer())).then((buf) => decode(buf));
    const id = (this.nextId = (this.nextId ?? 0) + 1);
    return new Promise((done, fail) => {
      this.waiting.set(id, { done, fail });
      this.worker.postMessage({ id, ...msg }, msg.buf ? [msg.buf] : []);
    });
  }

  // An online tile (onlinemap.js) at any zoom, decoded, kept with the bundled ones (key "o z/x/y").
  // null when there is none for now; those are asked again once the online map's settings change.
  onlineSource(z, x, y) {
    const key = `o${z}/${x}/${y}`;
    if (this.sources.has(key)) return this.sources.get(key);
    const p = getTile(z, x, y)
      .then((buf) => (buf?.byteLength ? this.decodeIn({ buf }) : null))
      .then((s) => {
        this.sources.set(key, s);
        this.trimSources(key);
        if (s) this.dirty = true;
        return s;
      })
      .catch(() => { this.sources.set(key, null); return null; });
    this.sources.set(key, p);
    return p;
  }
  // The online map was turned on or off, or an area saved: look again where there was nothing.
  refreshOnline() {
    for (const [k, v] of this.sources) if (v === null && k[0] === 'o') this.sources.delete(k);
    for (const [k, v] of this.squares) if (v !== 'pending') this.squares.delete(k);
    this.dirty = true;
  }
  trimSources(keep) {
    if (this.sources.size <= MAX_SOURCES) return;
    for (const [k, v] of this.sources) if (v && !(v instanceof Promise) && k !== keep) { this.sources.delete(k); break; }
  }

  // A bundled tile: z14 (key "x/y"), or a zoomed-out one (key "z/x/y", only asked for when listed).
  source(x, y, z = 14) {
    const key = z === 14 ? `${x}/${y}` : `${z}/${x}/${y}`;
    if (this.sources.has(key)) {
      const s = this.sources.get(key);
      if (s && !(s instanceof Promise)) { this.sources.delete(key); this.sources.set(key, s); } // recently used
      return s;
    }
    if (!this.have) return this.bundle.then(() => this.source(x, y, z));
    if (z === 14 && !this.have.has(key)) {
      this.sources.set(key, null);
      return null;
    }
    const p = this.load(x, y, z).then((s) => {
      this.sources.set(key, s);
      this.trimSources(key);
      this.dirty = true;
      return s;
    }).catch(() => { this.sources.set(key, null); return null; });
    this.sources.set(key, p);
    return p;
  }

  square(L, i, j, budget) {
    const key = `${L}/${i}/${j}`;
    const have = this.squares.get(key);
    if (have && have !== 'pending' && !(this.stale.has(key) && budget.n > 0)) {
      this.squares.delete(key);
      this.squares.set(key, have);
      return have;
    }
    if (have === 'pending' || budget.n <= 0) return null;
    const span = L >= 14 ? 1 : 2 ** (14 - L);
    const sx0 = L >= 14 ? i >> (L - 14) : i * span, sy0 = L >= 14 ? j >> (L - 14) : j * span;
    // A bundled zoomed-out tile for the whole square (tools/fetch-tiles.mjs): one decode, not dozens.
    if (L < 14 && this.haveLow?.has(`${L}/${i}/${j}`)) {
      const s = this.source(i, j, L);
      if (s instanceof Promise) {
        this.squares.set(key, 'pending');
        s.then(() => { this.squares.delete(key); this.dirty = true; });
        return null;
      }
      const parts = s ? [{ sx: i, sy: j, sz: L, src: s }] : [];
      budget.n--;
      return this.keepSquare(key, drawSquare(L, i, j, parts, this.theme));
    }
    const parts = [];
    let waiting = null, bundled = 0;
    // Far out with the online map, the one online tile draws Pune too: a square of the whole bundle
    // would need all its 341 tiles decoded at once, more than are kept.
    const b = (online.on && L < ONLINE_ONLY_BELOW) || !this.tileBox ? [0, 0, 0, 0] : this.tileBox;
    for (let x = Math.max(sx0, b[0]); x < Math.min(sx0 + span, b[2]); x++) {
      for (let y = Math.max(sy0, b[1]); y < Math.min(sy0 + span, b[3]); y++) {
        if (this.have?.has(`${x}/${y}`)) bundled++;
        const s = this.source(x, y);
        if (s instanceof Promise) (waiting ??= []).push(s);
        else if (s) parts.push({ sx: x, sy: y, src: s });
      }
    }
    // Outside the bundle (or part of the square is): the one online tile covering the square.
    if (online.on && bundled < span * span) {
      const z = Math.min(L, MAX_Z), d = Math.max(0, L - MAX_Z), ox = i >> d, oy = j >> d;
      const s = ox >= 0 && oy >= 0 && ox < 2 ** z && oy < 2 ** z ? this.onlineSource(z, ox, oy) : null;
      if (s instanceof Promise) (waiting ??= []).push(s);
      else if (s) parts.push({ sx: ox, sy: oy, sz: z, src: s, online: true });
    }
    if (waiting && have && have !== 'pending') return have; // drawing it again must wait: keep the old one
    if (waiting) {
      this.squares.set(key, 'pending');
      Promise.all(waiting).then(() => { this.squares.delete(key); this.dirty = true; });
      return null;
    }
    budget.n--;
    return this.keepSquare(key, drawSquare(L, i, j, parts, this.theme));
  }
  keepSquare(key, c) {
    this.stale.delete(key);
    this.squares.set(key, c);
    // Fade it in only where something blurry stood in for it; a level drawn afresh shows at once.
    if (this.view && this.complete === false) this.born.set(key, performance.now());
    if (this.born.size > 200) this.born.clear();
    if (this.squares.size > MAX_SQUARES) {
      for (const [k, v] of this.squares) if (v !== 'pending') { this.squares.delete(k); this.stale.delete(k); break; }
    }
    return c;
  }

  // A square not drawn yet: stretch the part of a coarser square already drawn (blurry for a moment
  // instead of black), or failing that, shrink the finer squares inside it (zooming out), from up to
  // two levels closer in, so a quick zoom out shows the map it came from, not blank ground.
  standIn(g, L, i, j, x, z, size, deeper = 2) {
    for (let d = 1; d <= 6 && L - d >= 0; d++) {
      const c = this.squares.get(`${L - d}/${i >> d}/${j >> d}`);
      if (!c || c === 'pending') continue;
      const part = c.width / 2 ** d;
      g.drawImage(c, (i - ((i >> d) << d)) * part, (j - ((j >> d) << d)) * part, part, part, x, z, size, size);
      return;
    }
    this.finer(g, L, i, j, x, z, size, deeper);
  }
  finer(g, L, i, j, x, z, size, deeper) {
    const half = size / 2;
    for (let n = 0; n < 4; n++) {
      const ci = 2 * i + (n & 1), cj = 2 * j + (n >> 1), cx = x + (n & 1) * half, cz = z + (n >> 1) * half;
      const c = this.squares.get(`${L + 1}/${ci}/${cj}`);
      if (c && c !== 'pending') g.drawImage(c, cx, cz, half, half);
      else if (deeper > 1) this.finer(g, L + 1, ci, cj, cx, cz, half, deeper - 1);
    }
  }

  // Every road ridden, in three paths that each stroke in one call: ridden in the last 7 days
  // (week), ridden before (old), and only walked (foot). Rebuilt when the ridden set changes.
  // away: rides outside Pune as their own lines (away.js), [{ at, walk, runs: [[x, z, x, z...]] }].
  updateRidden(router, ridden, lastRidden, version, walked = null, away = []) {
    if (!router?.ends || !ridden || this.ridden?.version === version) return;
    const now = Date.now();
    const { ends, x, z } = router;
    const week = new Path2D(), old = new Path2D(), foot = new Path2D();
    for (const l of away) {
      const path = l.walk ? foot : now - l.at < RECENCY_WEEK ? week : old;
      for (const run of l.runs) {
        path.moveTo(run[0], run[1]);
        for (let i = 2; i < run.length; i += 2) path.lineTo(run[i], run[i + 1]);
      }
    }
    for (let e = 0; e < ridden.length; e++) {
      if (!ridden[e]) continue;
      const a = ends[e * 2], b = ends[e * 2 + 1];
      const ts = lastRidden?.[e] ?? 0;
      const path = walked?.[e] ? foot : ts > 0 && now - ts < RECENCY_WEEK ? week : old;
      path.moveTo(x[a], z[a]);
      path.lineTo(x[b], z[b]);
    }
    this.ridden = { week, old, foot, version };
    this.dirty = true;
  }

  // ---------- view ----------
  // Screen point (CSS px) <-> world metres for the view last drawn.
  // Tilted, a point of the sheet (pu, pv) is seen through a lens of focal length f (px) from a
  // camera leaning back by the tilt: the sheet's centre (ax, ay) lands on the screen centre (sx0, sy0).
  toScreen(x, z) {
    const v = this.view, dx = (x - v.x) * v.k, dz = (z - v.z) * v.k, c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    const pu = v.ax + dx * c - dz * s, pv = v.ay + dx * s + dz * c;
    if (!v.tilt) return [pu, pv];
    const w = 1 - ((pv - v.ay) * v.sn) / v.f;
    return [v.sx0 + (pu - v.ax) / w, v.sy0 + ((pv - v.ay) * v.cs) / w];
  }
  toWorld(sx, sy) {
    const v = this.view;
    let pu = sx, pv = sy;
    if (v.tilt) {
      const dy = sy - v.sy0, q = dy / (v.cs + (dy * v.sn) / v.f), w = 1 - (q * v.sn) / v.f;
      pu = v.ax + (sx - v.sx0) * w;
      pv = v.ay + q;
    }
    const dx = (pu - v.ax) / v.k, dy = (pv - v.ay) / v.k, c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    return [v.x + dx * c + dy * s, v.z - dx * s + dy * c];
  }
  // The CSS transform that lays the sheet (CSS px) onto the screen as toScreen does.
  leanTransform() {
    const v = this.view, k = v.sn / v.f, i = 1 + v.ay * k;
    const m = [1, 0, 0, 0, -v.sx0 * k, v.cs - v.sy0 * k, 0, -k, 0, 0, 1, 0, v.sx0 * i - v.ax, v.sy0 * i - v.ay * v.cs, 0, i];
    return 'matrix3d(' + m.map((n) => +n.toFixed(6)).join(',') + ')';
  }

  // The label printed under a screen point, if any: { name, kind, x, z }.
  labelAt(sx, sy) {
    for (const l of this.drawnLabels) {
      const [x0, y0, x1, y1] = l.box;
      if (sx >= x0 - 6 && sx <= x1 + 6 && sy >= y0 - 6 && sy <= y1 + 6) return l;
    }
    return null;
  }

  // Draw a frame. s: { x, z, k (CSS px per metre), yaw, rider: {x, z, heading}, overlays... }.
  // Skipped when nothing has changed since the last frame.
  draw(s) {
    const sig = [s.x.toFixed(2), s.z.toFixed(2), s.k.toFixed(5), s.yaw.toFixed(4), (s.tilt ?? 0).toFixed(4), s.rider.x.toFixed(1), s.rider.z.toFixed(1),
      s.rider.heading.toFixed(3), s.anchor ?? 0.5, s.riderLabel ?? '', s.sig].join('|');
    if (!this.dirty && sig === this.lastSig) return false;
    this.lastSig = sig;
    this.dirty = false;
    // The view's centre sits at (ax, ay) on screen: the middle, or lower down if asked, so
    // more of the road ahead shows.
    const ay0 = this.H * (s.anchor ?? 0.5), tilt = s.f ? this.fitTilt(s.tilt, s.f, ay0) : 0;
    this.lean(tilt > 0);
    this.view = tilt > 0
      ? { x: s.x, z: s.z, k: s.k, yaw: s.yaw, ax: this.PW / 2, ay: this.PH - (this.H - ay0) - 0.06 * this.H,
        tilt, f: s.f, sn: Math.sin(tilt), cs: Math.cos(tilt), sx0: this.W / 2, sy0: ay0 }
      : { x: s.x, z: s.z, k: s.k, yaw: s.yaw, ax: this.W / 2, ay: ay0 };
    const { g, W, H, dpr, proj: P, theme: t } = this;
    const sheetW = tilt ? this.PW : W, sheetH = tilt ? this.PH : H, sdpr = tilt ? this.pdpr : dpr;
    g.setTransform(sdpr, 0, 0, sdpr, 0, 0);
    g.fillStyle = t.bg;
    g.fillRect(0, 0, sheetW, sheetH);
    if (tilt) this.canvas.style.transform = this.leanTransform();

    // Squares: pick the level whose squares show at 128–256 CSS px (shrunk a little, never blurry).
    const pxPerTile = s.k * P.T, mapZoom = 13 + Math.log2(pxPerTile / D);
    // Online, down to the whole world in one square; the bundle alone stops at the city.
    const L = Math.max(online.on ? 0 : 9, Math.min(21, Math.ceil(14 - Math.log2(D / pxPerTile))));
    const span = 2 ** (14 - L); // z14 tiles per square
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [sx, sy] of [[0, 0], [W, 0], [0, H], [W, H]]) {
      const [x, z] = this.toWorld(sx, sy), [tx, ty] = P.worldToTile(x, z);
      u0 = Math.min(u0, tx); u1 = Math.max(u1, tx); v0 = Math.min(v0, ty); v1 = Math.max(v1, ty);
    }
    const box = online.on ? [0, 0, 2 ** 14, 2 ** 14] : this.tileBox;
    if (box) {
      u0 = Math.max(u0, box[0]); v0 = Math.max(v0, box[1]);
      u1 = Math.min(u1, box[2] - 1e-6); v1 = Math.min(v1, box[3] - 1e-6);
    }
    g.translate(this.view.ax, this.view.ay);
    g.rotate(s.yaw);
    g.scale(s.k, s.k);
    g.translate(-s.x, -s.z);
    const size = span * P.T, seam = 0.6 / s.k;
    const budget = { n: NEW_PER_FRAME };
    let missing = false;
    if (u1 >= u0 && v1 >= v0) {
      for (let j = Math.floor(v0 / span); j <= Math.floor(v1 / span); j++) {
        for (let i = Math.floor(u0 / span); i <= Math.floor(u1 / span); i++) {
          const c = this.square(L, i, j, budget);
          const [x, z] = P.toWorld(i * span, j * span);
          if (!c) { missing = true; this.standIn(g, L, i, j, x, z, size + seam); continue; }
          // A square just drawn fades in over its blurry stand-in instead of snapping in.
          const age = performance.now() - (this.born.get(`${L}/${i}/${j}`) ?? 0);
          if (age < FADE_MS) {
            this.standIn(g, L, i, j, x, z, size + seam);
            g.globalAlpha = age / FADE_MS;
            this.dirty = true;
          }
          g.drawImage(c, x, z, size + seam, size + seam);
          g.globalAlpha = 1;
        }
      }
    }
    this.complete = !missing && !!this.tileBox;
    if (missing) this.dirty = true;

    // India's border, as the Survey of India draws it.
    if (this.india && online.on) {
      g.strokeStyle = t.border;
      g.lineWidth = 1.3 / s.k;
      g.stroke(this.india);
    }

    const px = (n) => n / s.k; // CSS pixels -> metres at this zoom
    const line = (pts, from = 0) => {
      g.beginPath();
      g.moveTo(pts[from][0], pts[from][1]);
      for (let n = from + 1; n < pts.length; n++) {
        if (pts[n].breakBefore) g.moveTo(...pts[n]);
        else g.lineTo(...pts[n]);
      }
    };
    g.lineCap = g.lineJoin = 'round';
    // Roads you've ridden in ink (white in dark), the last week's in red, walked-only ones thinner.
    // Thin and shrinking with the roads as you zoom out (3 px at street zoom, under 1 px over the
    // city), so streets side by side stay apart; close in they keep to the road's middle. Opaque, so
    // where lines cross they don't pile up brighter. They sit on the tile roads: same graph points.
    if (s.riddenOn && this.ridden) {
      const { week, old, foot } = this.ridden;
      const w = Math.max(px(Math.min(3, Math.max(0.75, 3 * 2 ** ((mapZoom - 16) * 0.7)))), 1.2);
      g.strokeStyle = t.ridden;
      g.lineWidth = w * 0.7; g.stroke(foot);
      g.lineWidth = w; g.stroke(old);
      g.strokeStyle = t.week; g.stroke(week);
    }
    // A past ride shown, in ink over the page colour.
    if (s.track?.length > 1) {
      line(s.track);
      g.strokeStyle = t.bg; g.lineWidth = px(7); g.stroke();
      g.strokeStyle = t.track; g.lineWidth = px(4); g.stroke();
    }
    // The ride being recorded, in red.
    if (s.trail?.length > 1) {
      line(s.trail);
      g.strokeStyle = t.trail; g.lineWidth = px(5); g.stroke();
    }

    // Labels and markers keep their size and stay upright: drawn in screen space (tilted, on the
    // layer over the leaning map).
    const sheet = g;
    if (tilt) {
      this.g = this.gTop;
      this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.g.clearRect(0, 0, W, H);
    } else g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawLabels(s, mapZoom); // the zoom between levels, so names fade smoothly
    if (s.pin) this.drawPin(...this.toScreen(s.pin.x, s.pin.z));
    if (s.dest) this.drawPin(...this.toScreen(s.dest[0], s.dest[1]));
    const [rx, ry] = this.toScreen(s.rider.x, s.rider.z);
    this.drawYou(rx, ry, s.yaw - s.rider.heading);
    if (s.riderLabel) this.drawTag(rx, ry + 34, s.riderLabel);
    this.g = sheet;
    return true;
  }

  // The street you're on, in a small pill under the arrow (riding).
  drawTag(x, y, text) {
    const g = this.g;
    g.save();
    g.font = `13px ${LABEL_FONT}`;
    const w = Math.min(g.measureText(text).width, this.W - 60) + 22, h = 26;
    const t = this.theme;
    g.fillStyle = t.tag;
    g.strokeStyle = t.tagLine;
    g.lineWidth = 1;
    g.beginPath();
    g.roundRect(x - w / 2, y - h / 2, w, h, h / 2);
    g.fill();
    g.stroke();
    g.fillStyle = t.tagInk;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, x, y + 0.5, w - 22);
    g.restore();
  }

  drawPin(x, y) {
    const g = this.g;
    g.save();
    g.translate(x, y);
    g.fillStyle = this.theme.pin;
    g.strokeStyle = '#ffffff';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(-4, -8, -11, -13, -11, -21);
    g.arc(0, -21, 11, Math.PI, 0);
    g.bezierCurveTo(11, -13, 4, -8, 0, 0);
    g.fill();
    g.stroke();
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(0, -21, 4, 0, 7);
    g.fill();
    g.restore();
  }

  // "You are here": an arrow in a disc, its nose along your heading (-z at heading 0), in a soft halo.
  drawYou(x, y, angle) {
    const g = this.g, t = this.theme;
    g.save();
    g.translate(x, y);
    g.fillStyle = t.youHalo;
    g.beginPath(); g.arc(0, 0, 20, 0, 7); g.fill();
    g.fillStyle = t.youBg;
    g.beginPath(); g.arc(0, 0, 11, 0, 7); g.fill();
    g.rotate(angle);
    g.fillStyle = t.you;
    g.beginPath(); g.moveTo(0, -6); g.lineTo(5, 5); g.lineTo(0, 2.5); g.lineTo(-5, 5); g.closePath(); g.fill();
    g.restore();
  }

  // india.json -> { countries, states, cities, districts, towns, villages }: each { name, x, z }, a
  // state or district placed at the middle of its towns.
  buildRegions({ states, districts, places }) {
    const P = this.proj, n = 2 ** 14;
    const at = (lat, lon) => {
      const r = (lat * Math.PI) / 180;
      return P.toWorld(((lon + 180) / 360) * n, ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n);
    };
    const out = { countries: [], states: [], cities: [], districts: [], towns: [], villages: [] };
    for (const [name, lat, lon, big] of COUNTRIES) out.countries.push({ name, big, ...xz(at(lat, lon)) });
    const mid = (list, i, lat, lon) => { const m = (list[i] ??= [0, 0, 0]); m[0] += lat; m[1] += lon; m[2]++; };
    const st = [], ds = [];
    for (const [name, lat, lon, k, s, d] of places) {
      out[['cities', 'towns', 'villages'][k]].push({ name, ...xz(at(lat, lon)) });
      if (k < 2 && s >= 0) mid(st, s, lat, lon);
      if (d >= 0) mid(ds, d, lat, lon);
    }
    st.forEach((m, i) => m && out.states.push({ name: states[i], ...xz(at(m[0] / m[2], m[1] / m[2])) }));
    const cityNames = new Set(out.cities.map((c) => c.name.toLowerCase()));
    ds.forEach((m, i) => m && !cityNames.has(districts[i].replace(/ Division$/, '').toLowerCase()) && out.districts.push({ name: districts[i].replace(/ Division$/, ''), ...xz(at(m[0] / m[2], m[1] / m[2])) }));
    return out;
  }

  // The names of the land at this zoom (see COUNTRIES), each where nothing more important is.
  // India's towns and villages less those already named as one of the city's areas (the two lists
  // spell them differently: Yerandwane is Erandwane). Worked out again when the areas arrive.
  notAreas(areas) {
    const R = this.regions;
    if (this.kept?.n === areas.length) return this.kept;
    const cell = new Set(), key = (x, z) => `${Math.floor(x / SAME_PLACE)},${Math.floor(z / SAME_PLACE)}`;
    for (const a of areas) cell.add(key(a.x, a.z));
    const near = (p) => {
      const cx = Math.floor(p.x / SAME_PLACE), cz = Math.floor(p.z / SAME_PLACE);
      let any = false;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) any ||= cell.has(`${cx + i},${cz + j}`);
      return any && areas.some((a) => Math.hypot(a.x - p.x, a.z - p.z) < SAME_PLACE);
    };
    this.kept = { n: areas.length, towns: R.towns.filter((p) => !near(p)), villages: R.villages.filter((p) => !near(p)) };
    return this.kept;
  }

  // big: countries, states and cities; otherwise districts, towns and villages, which come after a
  // city's own suburbs and streets.
  drawRegions(zoom, placed, free, big, areas = []) {
    const R = this.regions;
    if (!R) return;
    const g = this.g, t = this.theme, W = this.W, H = this.H;
    const tryName = (p, text, font, colour, a, dot) => {
      const [x, y] = this.toScreen(p.x, p.z);
      if (x < -200 || x > W + 200 || y < -40 || y > H + 40) return;
      g.font = font;
      const w = g.measureText(text).width, h = parseInt(font.split(' ')[1]) + 4;
      const ty = dot ? y - h / 2 - 2 : y; // a town's name sits just above its dot
      const box = [x - w / 2 - 3, ty - h / 2, x + w / 2 + 3, (dot ? y + 4 : ty + h / 2)];
      if (box[0] < 4 || box[2] > W - 4 || box[1] < 4 || box[3] > H - 4 || !free(box)) return; // never cut off
      placed.push(box);
      g.globalAlpha = a;
      if (dot) {
        g.beginPath();
        g.arc(x, y, dot, 0, Math.PI * 2);
        g.fillStyle = colour; g.fill();
        g.lineWidth = 1.5; g.strokeStyle = t.halo; g.stroke();
      }
      g.strokeStyle = t.halo; g.lineWidth = 4; g.strokeText(text, x, ty);
      g.fillStyle = colour; g.fillText(text, x, ty);
      g.globalAlpha = 1;
    };
    const each = (list, band, draw) => {
      const a = fadeIn(zoom, band);
      if (a > 0.02) for (const p of list) draw(p, a);
    };
    const spaced = (on) => { if ('letterSpacing' in g) g.letterSpacing = on ? '1.5px' : '0px'; };
    if (!big) {
      const { towns, villages } = this.notAreas(areas);
      spaced(true);
      each(R.districts, BAND.district, (p, a) => tryName(p, p.name.toUpperCase(), `10px ${LABEL_FONT}`, t.stateName, a * 0.8));
      spaced(false);
      each(towns, BAND.town, (p, a) => tryName(p, p.name, `12px ${LABEL_FONT}`, t.town, a, 2.5));
      each(villages, BAND.village, (p, a) => tryName(p, p.name, `11px ${LABEL_FONT}`, t.area, a, 2));
      return;
    }
    each(R.countries, BAND.country, (p, a) => tryName(p, p.name.toUpperCase(),
      p.big ? `17px ${LABEL_FONT}` : `12px ${LABEL_FONT}`, p.big ? t.country : t.stateName, a));
    spaced(true);
    each(R.states, BAND.state, (p, a) => tryName(p, p.name.toUpperCase(), `11px ${LABEL_FONT}`, t.stateName, a));
    spaced(false);
    each(R.cities, BAND.city, (p, a) => tryName(p, p.name, `14px ${LABEL_FONT}`, t.country, a, 3));
  }

  // Area names (neighbourhoods and suburbs) and street names, never on top of each other.
  drawLabels(s, zoom) {
    const g = this.g, t = this.theme, placed = [];
    this.drawnLabels = [];
    const free = (b) => !placed.some((p) => b[0] < p[2] && b[2] > p[0] && b[1] < p[3] && b[3] > p[1]);
    const inside = (x, y) => x > -40 && x < this.W + 40 && y > -20 && y < this.H + 20;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    placed.push(...this.uiBoxes()); // no name under the search bar, the buttons or the tabs
    this.drawRegions(zoom, placed, free, true, s.areas); // first: they tell you where on the map you are

    // Street names along their roads, the right way up.
    if (zoom >= STREETS_FROM) {
      g.font = `12px ${LABEL_FONT}`;
      for (const c of this.streetSpots(s, zoom)) {
        const [x, y] = this.toScreen(c.x, c.z);
        if (!inside(x, y)) continue;
        let a = c.angle + s.yaw;
        a = Math.atan2(Math.sin(a), Math.cos(a));
        if (a > Math.PI / 2) a -= Math.PI; else if (a < -Math.PI / 2) a += Math.PI;
        const w = g.measureText(c.name).width;
        if (w > c.len * s.k * 0.9) continue; // longer than its stretch of road at this zoom
        const hw = (Math.abs(Math.cos(a)) * w + Math.abs(Math.sin(a)) * 14) / 2 + 2;
        const hh = (Math.abs(Math.sin(a)) * w + Math.abs(Math.cos(a)) * 14) / 2 + 2;
        const box = [x - hw, y - hh, x + hw, y + hh];
        if (!free(box)) continue;
        placed.push(box);
        g.save();
        g.translate(x, y);
        g.rotate(a);
        g.strokeStyle = t.halo; g.lineWidth = 3.5; g.strokeText(c.name, 0, 0);
        g.fillStyle = t.street; g.fillText(c.name, 0, 0);
        g.restore();
        this.drawnLabels.push({ name: c.name, kind: 'street', x: c.x, z: c.z, box });
      }
    }

    // Areas in three looks, like Google Maps: the best-known suburbs larger and brighter, the others
    // smaller, neighbourhoods in small plain type close in. Each keeps a margin clear around it, so the
    // important ones win the space and the rest fill in as you zoom. Names shown last frame are placed
    // first, so gliding across the city doesn't reshuffle them.
    const areas = s.areas ?? [], prev = this.areasShown ?? new Set(), shown = new Set();
    const LOOK = {
      1: { band: [11, 15.5], font: `13px ${LABEL_FONT}`, caps: true, gap: 26, colour: t.areaBig },
      2: { band: [12.2, 15.8], font: `11px ${LABEL_FONT}`, caps: true, gap: 18, colour: t.area },
      3: { band: [13.8, 16.8], font: `11px ${LABEL_FONT}`, caps: false, gap: 10, colour: t.area },
    };
    const onScreen = (b) => b[0] > 4 && b[2] < this.W - 4 && b[1] > 4 && b[3] < this.H - 4;
    const tryArea = (a) => {
      const look = LOOK[a.tier ?? a.rank];
      if (!look) return;
      const alpha = fadeIn(zoom, look.band);
      if (alpha < 0.02) return;
      const [x, y] = this.toScreen(a.x, a.z);
      if (!inside(x, y)) return;
      const text = look.caps ? a.name.toUpperCase() : a.name;
      g.font = look.font;
      if ('letterSpacing' in g) g.letterSpacing = look.caps ? '1.2px' : '0px';
      const w = g.measureText(text).width;
      const box = [x - w / 2 - 4, y - 9, x + w / 2 + 4, y + 9];
      if (!onScreen(box)) return;
      const room = [box[0] - look.gap, box[1] - look.gap / 2, box[2] + look.gap, box[3] + look.gap / 2];
      if (!free(room)) return;
      placed.push(room);
      shown.add(a.name);
      g.globalAlpha = alpha;
      g.strokeStyle = t.halo; g.lineWidth = 4; g.strokeText(text, x, y);
      g.fillStyle = look.colour; g.fillText(text, x, y);
      g.globalAlpha = 1;
      this.drawnLabels.push({ name: a.name, kind: 'area', x: a.x, z: a.z, box });
    };
    for (const a of areas) if (prev.has(a.name)) tryArea(a);
    for (const a of areas) if (!prev.has(a.name)) tryArea(a);
    this.areasShown = shown;
    if ('letterSpacing' in g) g.letterSpacing = '0px';
    this.drawRegions(zoom, placed, free, false, s.areas);
  }

  // Screen boxes of what floats over the map (CSS px), looked up at most twice a second.
  uiBoxes() {
    const now = performance.now();
    if (this.ui && now - this.ui.at < 500) return this.ui.boxes;
    const boxes = [];
    for (const el of document.querySelectorAll(UI_OVER_MAP)) {
      const r = el.getBoundingClientRect();
      if (r.width && r.height) boxes.push([r.left - 4, r.top - 4, r.right + 4, r.bottom + 4]);
    }
    this.ui = { at: now, boxes };
    return boxes;
  }

  // Spots for street names near the view: one per named stretch, the same name kept ~180 m apart.
  // Worked out again only once the view has moved or zoomed a fair way.
  streetSpots(s, zoom) {
    const P = this.proj, at = this.streetCands?.at;
    const reach = (Math.hypot(this.W, this.H) / 2) / s.k; // metres from the centre to a corner
    if (at && Math.hypot(at[0] - s.x, at[1] - s.z) < reach * 0.4 && Math.abs(at[2] - zoom) < 0.5 && !this.streetCands.partial) return this.streetCands.list;
    const [tx, ty] = P.worldToTile(s.x, s.z), r = reach * 1.4 / P.T;
    const list = [], byName = new Map();
    let partial = false;
    for (let x = Math.floor(tx - r); x <= Math.floor(tx + r); x++) {
      for (let y = Math.floor(ty - r); y <= Math.floor(ty + r); y++) {
        const src = this.sources.get(`${x}/${y}`) ?? this.sources.get(`o14/${x}/${y}`);
        if (src instanceof Promise) { partial = true; continue; }
        if (!src) continue;
        for (const { name, line } of src.names) {
          // The middle of the stretch, and the run of road around it.
          let total = 0;
          for (let k = 2; k < line.length; k += 2) total += Math.hypot(line[k] - line[k - 2], line[k + 1] - line[k - 1]);
          let half = total / 2, k = 2;
          for (; k < line.length - 2; k += 2) {
            const l = Math.hypot(line[k] - line[k - 2], line[k + 1] - line[k - 1]);
            if (half <= l) break;
            half -= l;
          }
          const ax = line[k - 2], ay = line[k - 1], bx = line[k], by = line[k + 1];
          const l = Math.hypot(bx - ax, by - ay) || 1e-9, f = Math.min(1, half / l);
          const [wx, wz] = P.toWorld(x + ax + (bx - ax) * f, y + ay + (by - ay) * f);
          const seen = byName.get(name) ?? [];
          if (seen.some(([px, pz]) => Math.hypot(px - wx, pz - wz) < 180)) continue;
          seen.push([wx, wz]);
          byName.set(name, seen);
          list.push({ name, x: wx, z: wz, angle: Math.atan2(by - ay, bx - ax), len: total * P.T });
        }
      }
    }
    list.sort((a, b) => b.len - a.len); // long roads get their names first
    this.streetCands = { at: [s.x, s.z, zoom], list, partial };
    return list;
  }
}
