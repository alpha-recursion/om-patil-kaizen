// The projection, and the street names from the OpenFreeMap vector tiles (OpenMapTiles schema).
// The map's drawing reads the same tiles itself (map2dtiles.js).
// The tiles ship with the app (public/tiles, made by tools/fetch-tiles.mjs); nothing is fetched
// from the network, and tiles outside the bundled area are simply empty.
// World axes: +x = east, +z = south, metres from the origin. y is up.
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';

const Z = 14; // OpenMapTiles max zoom: full road detail and street names live here
const EARTH = 40075016.686;
const TILES = `${import.meta.env.BASE_URL}tiles`;

export function lonLatToTile(lon, lat, z = Z) {
  const n = 2 ** z;
  const r = (lat * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * n,
    y: ((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n,
  };
}

// Local flat projection around an origin. Good to well under 1% over a few km.
export class Projection {
  constructor(lat, lon) {
    const t = lonLatToTile(lon, lat);
    this.ox = t.x;
    this.oy = t.y;
    this.T = (EARTH * Math.cos((lat * Math.PI) / 180)) / 2 ** Z; // metres per z14 tile
    this.cos0 = Math.cos((lat * Math.PI) / 180);
  }
  // Ground metres per world metre at z: 1 around the origin, less towards the poles (the map is
  // Mercator, so a ride in Delhi measured in world metres would read 8% long without this).
  ground(z) {
    const lat = Math.atan(Math.sinh(Math.PI * (1 - (2 * (this.oy + z / this.T)) / 2 ** Z)));
    return Math.cos(lat) / this.cos0;
  }
  toWorld(tx, ty) {
    return [(tx - this.ox) * this.T, (ty - this.oy) * this.T];
  }
  worldToTile(x, z) {
    return [this.ox + x / this.T, this.oy + z / this.T];
  }
  toLonLat(x, z) {
    const [tx, ty] = this.worldToTile(x, z), n = 2 ** Z;
    return [(tx / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n))) * 180) / Math.PI];
  }
}

// Which tiles are bundled, so we never ask for one that isn't there.
let manifestPromise = null;
function bundled() {
  manifestPromise ??= fetch(`${TILES}/manifest.json`)
    .then((r) => r.json())
    .then((m) => new Set(m.tiles.map(([x, y]) => `${x}/${y}`)));
  return manifestPromise;
}

export class TileStore {
  constructor(proj) {
    this.proj = proj;
    this.onLoad = null;
    this.tiles = new Map(); // "x/y" -> { status, data }
  }
  get(x, y) {
    return this.tiles.get(`${x}/${y}`);
  }
  request(x, y) {
    const key = `${x}/${y}`;
    if (this.tiles.has(key)) return;
    const entry = { status: 'loading', data: null };
    this.tiles.set(key, entry);
    bundled()
      .then((have) => (have.has(key) ? fetch(`${TILES}/${Z}/${x}/${y}.pbf`) : null))
      .then((r) => {
        if (r && !r.ok) throw new Error(`tile ${key}: HTTP ${r.status}`);
        return r ? r.arrayBuffer() : null;
      })
      .then((buf) => {
        entry.data = buf ? parseTile(buf, x, y, this.proj) : emptyTile();
        entry.status = 'ready';
        this.version++;
        this.onLoad?.(entry);
      })
      .catch((err) => {
        console.warn(err);
        entry.status = 'error';
        entry.data = emptyTile();
        this.onLoad?.(entry);
      });
  }
  // Forget parsed tiles nobody needs any more (keys are "x/y"), so a long ride doesn't pile up
  // memory or slow down every bbox query. `version` changes whenever the set of tiles changes.
  prune(keep) {
    for (const [key, e] of this.tiles) {
      if (e.status !== 'loading' && !keep.has(key)) {
        this.tiles.delete(key);
        this.version++;
      }
    }
  }
  version = 0;
  // Every loaded tile's data, for bbox queries.
  *ready() {
    for (const e of this.tiles.values()) if (e.data) yield e.data;
  }
}

const emptyTile = () => ({ streetNames: [] });

function bboxOf(pts) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, z] of pts) {
    if (x < b[0]) b[0] = x;
    if (z < b[1]) b[1] = z;
    if (x > b[2]) b[2] = x;
    if (z > b[3]) b[3] = z;
  }
  return b;
}

// Named streets (one line per named way, split across tiles).
function parseTile(buf, tx, ty, proj) {
  const layer = new VectorTile(new Pbf(buf)).layers.transportation_name;
  const out = emptyTile();
  for (let i = 0; i < (layer?.length ?? 0); i++) {
    const f = layer.feature(i);
    const name = f.properties['name:en'] || f.properties.name;
    if (f.type !== 2 || !name) continue;
    for (const ring of f.loadGeometry()) {
      const pts = ring.map((p) => proj.toWorld(tx + p.x / f.extent, ty + p.y / f.extent));
      if (pts.length >= 2) out.streetNames.push({ name, pts, bbox: bboxOf(pts) });
    }
  }
  return out;
}

// The named street at (x, z) running along (ux, uz), from these parsed tiles, or null.
export function streetAt(tiles, x, z, ux, uz) {
  const l = Math.hypot(ux, uz) || 1;
  ux /= l;
  uz /= l;
  let best = null, bestScore = 16;
  for (const t of tiles) {
    for (const st of t.streetNames) {
      const b = st.bbox;
      if (x < b[0] - 16 || x > b[2] + 16 || z < b[1] - 16 || z > b[3] + 16) continue;
      for (let i = 1; i < st.pts.length; i++) {
        const [ax, az] = st.pts[i - 1], [bx, bz] = st.pts[i];
        const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
        const t2 = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
        const d = Math.hypot(x - ax - dx * t2, z - az - dz * t2);
        const score = d + 10 * (1 - Math.abs((dx * ux + dz * uz) / Math.sqrt(l2))); // along the way out
        if (score < bestScore) { bestScore = score; best = st.name; }
      }
    }
  }
  return best;
}
