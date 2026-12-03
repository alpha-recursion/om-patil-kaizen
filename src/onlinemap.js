// The online map: OpenFreeMap tiles for everywhere outside the bundled Pune area, only when the
// rider turns it on (Settings → Online map). Off by default; off, nothing here touches the network.
//
// What leaves the phone: requests for map squares (z/x/y) to tiles.openfreemap.org, and the tile
// list it publishes (its TileJSON). Never a GPS point, a ride or anything else of yours.
// Where a tile comes from, in order: the bundle (map2d.js), saved areas (kept until cleared), tiles
// seen while looking around (capped, oldest dropped first), and the network last, and then only if
// "Load as I look around" is on. Saving an area fetches the whole box at once, so the server learns
// only that someone wanted that box, not where in it you are.
const TILEJSON = 'https://tiles.openfreemap.org/planet';
const HOST = 'https://tiles.openfreemap.org/';
export const MAX_Z = 14; // OpenMapTiles' deepest zoom
const SAVED = 'ptown-saved-tiles', LIVE = 'ptown-live-tiles';
const LIVE_MAX = 4000; // tiles kept from looking around (about 150–250 MB)
const AREA_MAX = 6000; // tiles in one saved area at most
const IN_FLIGHT = 10;
const KEY = 'cityexplorar:online';
const key = (z, x, y) => `https://tiles.ptown.local/${z}/${x}/${y}`; // cache key, never fetched

let opts = { on: false, live: true };
try { opts = { ...opts, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch {}
let stats = { saved: 0, savedBytes: 0, live: 0, liveBytes: 0, areas: [] };
try { stats = { ...stats, ...JSON.parse(localStorage.getItem(KEY + ':stats') || '{}') }; } catch {}
const listeners = new Set();
// Listeners hear `redraw`: false when only the counts changed (a tile seen while looking around),
// which changes nothing the map can draw, so the map isn't thrown away and drawn again for it.
const save = (redraw = true) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(opts));
    localStorage.setItem(KEY + ':stats', JSON.stringify(stats));
  } catch {}
  for (const f of listeners) f(redraw);
};
export const online = {
  get on() { return opts.on; },
  get live() { return opts.live; },
  get stats() { return stats; },
  set(o) { opts = { ...opts, ...o }; save(); },
  onChange(f) { listeners.add(f); },
};
const hasCaches = () => typeof caches !== 'undefined';

// The tile URL template from OpenFreeMap's TileJSON (it changes with each weekly planet build).
let template = null;
async function tileUrl(z, x, y) {
  template ??= fetch(TILEJSON).then((r) => r.json()).then((j) => {
    const t = j.tiles?.[0];
    if (!t?.startsWith(HOST)) throw new Error('unexpected tile host'); // only ever OpenFreeMap
    return t;
  }).catch((err) => { template = null; throw err; });
  return (await template).replace('{z}', z).replace('{x}', x).replace('{y}', y);
}

// Network requests, a few at a time.
let running = 0;
const queue = [];
function limited(job) {
  return new Promise((done, fail) => {
    queue.push(() => job().then(done, fail).finally(() => { running--; next(); }));
    next();
  });
}
function next() {
  // Newest first: zooming through levels asks for each on the way, and the one stopped at is last.
  while (running < IN_FLIGHT && queue.length) { running++; queue.pop()(); }
}
async function download(z, x, y) {
  const r = await limited(async () => fetch(await tileUrl(z, x, y)));
  if (r.status === 204 || r.status === 404) return new ArrayBuffer(0); // nothing there (the sea)
  if (!r.ok) throw new Error(`tile ${z}/${x}/${y}: HTTP ${r.status}`);
  return r.arrayBuffer();
}

// A tile's bytes, or null when it isn't saved and can't be fetched now (offline, or online map off).
export async function getTile(z, x, y) {
  if (!opts.on) return null;
  const k = key(z, x, y);
  if (hasCaches()) {
    for (const name of [SAVED, LIVE]) {
      const hit = await (await caches.open(name)).match(k);
      if (hit) return hit.arrayBuffer();
    }
  }
  if (!opts.live || navigator.onLine === false) return null;
  const buf = await download(z, x, y);
  if (hasCaches()) {
    const c = await caches.open(LIVE);
    await c.put(k, new Response(buf.slice(0)));
    stats.live++;
    stats.liveBytes += buf.byteLength;
    if (stats.live > LIVE_MAX + 100) await trimLive(c);
    save(false);
  }
  return buf;
}

// Drop the oldest looked-around tiles (keys come back in the order they were put).
async function trimLive(c) {
  const keys = await c.keys();
  const drop = keys.slice(0, Math.max(0, keys.length - LIVE_MAX));
  for (const r of drop) await c.delete(r);
  stats.live = keys.length - drop.length;
  stats.liveBytes = Math.round(stats.liveBytes * (stats.live / Math.max(1, keys.length)));
}

// Every tile of a box (lon/lat), zoom 0 up to the deepest zoom that keeps it under AREA_MAX.
export function areaTiles(west, south, east, north, maxZ = MAX_Z) {
  const t = (lon, lat, z) => {
    const n = 2 ** z, r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180;
    return [Math.floor(((lon + 180) / 360) * n), Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n)];
  };
  let list = [];
  for (let z = 0; z <= maxZ; z++) {
    const [x0, y0] = t(west, north, z), [x1, y1] = t(east, south, z);
    const more = (x1 - x0 + 1) * (y1 - y0 + 1);
    if (list.length + more > AREA_MAX) break;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) list.push([z, x, y]);
  }
  return list;
}

// Save an area for offline use. onProgress(done, total). Resolves to the tiles saved.
export async function saveArea(name, box, onProgress) {
  if (!hasCaches()) throw new Error('This phone cannot save map tiles');
  const list = areaTiles(...box), c = await caches.open(SAVED);
  let done = 0, bytes = 0, added = 0;
  await Promise.all(list.map(async ([z, x, y]) => {
    const k = key(z, x, y);
    if (!(await c.match(k))) {
      const buf = await download(z, x, y);
      await c.put(k, new Response(buf));
      bytes += buf.byteLength;
      added++;
    }
    onProgress?.(++done, list.length);
  }));
  stats.saved += added;
  stats.savedBytes += bytes;
  stats.areas = [...stats.areas.filter((a) => a.name !== name), { name, box, tiles: list.length, maxZ: list.at(-1)[0] }];
  save();
  return list.length;
}

export async function clearSaved() {
  if (hasCaches()) { await caches.delete(SAVED); await caches.delete(LIVE); }
  stats = { saved: 0, savedBytes: 0, live: 0, liveBytes: 0, areas: [] };
  save();
}

export const INDIA = [68, 6.5, 97.5, 35.7]; // west, south, east, north
