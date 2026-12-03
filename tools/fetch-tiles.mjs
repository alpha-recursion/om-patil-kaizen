// Build-time step: download the OpenFreeMap z14 vector tiles covering all of Pune into
// public/tiles, so the app ships with its map and never touches the network.
//   npm run fetch-tiles            (skips tiles already on disk; delete public/tiles to refresh)
import { mkdir, writeFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'tiles');
const Z = 14;
const LOW = [9, 10, 11, 12, 13]; // zoomed-out tiles too, so a far view is one tile a square, not dozens
// Pune Municipal Corporation with a margin, Hinjewadi on the west edge included; and the road west
// to Tamhini Ghat (Pirangut, Paud, Mulshi lake, over the ghat to the Konkan side below it).
const BBOXES = [
  { name: 'Pune', west: 73.72, south: 18.4, east: 74.0, north: 18.66 },
  { name: 'Tamhini Ghat', west: 73.36, south: 18.36, east: 73.72, north: 18.56 },
];
const TILEJSON = 'https://tiles.openfreemap.org/planet';
const CONCURRENCY = 6;

const tileX = (lon, z = Z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const tileY = (lat, z = Z) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * 2 ** z);
};

const exists = (p) => stat(p).then((s) => s.size > 0, () => false);

async function fetchRetry(url, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url);
      if (r.status === 404 || r.status === 204) return null; // empty tile
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return Buffer.from(await r.arrayBuffer());
    } catch (err) {
      if (i >= tries) throw new Error(`${url}: ${err.message}`);
      await new Promise((res) => setTimeout(res, 500 * i));
    }
  }
}

const template = (await (await fetch(TILEJSON)).json()).tiles[0];
const seen = new Set(), jobs = [];
for (const b of BBOXES) {
  const xs = [tileX(b.west), tileX(b.east)], ys = [tileY(b.north), tileY(b.south)];
  for (let x = xs[0]; x <= xs[1]; x++) for (let y = ys[0]; y <= ys[1]; y++) {
    if (seen.has(`${x}/${y}`)) continue;
    seen.add(`${x}/${y}`);
    jobs.push([x, y]);
  }
  console.log(`${b.name} → tiles x ${xs[0]}–${xs[1]}, y ${ys[0]}–${ys[1]}`);
  for (const z of LOW) {
    for (let x = tileX(b.west, z); x <= tileX(b.east, z); x++) for (let y = tileY(b.north, z); y <= tileY(b.south, z); y++) {
      if (seen.has(`${z}/${x}/${y}`)) continue;
      seen.add(`${z}/${x}/${y}`);
      jobs.push([x, y, z]);
    }
  }
}
console.log(`${jobs.length} tiles (z${Z}, and z${LOW[0]}–${LOW.at(-1)} for far views)`);

const have = [], low = [];
let bytes = 0, done = 0, fetched = 0;
async function worker() {
  while (jobs.length) {
    const [x, y, z = Z] = jobs.shift();
    const file = join(OUT, String(z), String(x), `${y}.pbf`);
    if (!(await exists(file))) {
      const buf = await fetchRetry(template.replace('{z}', z).replace('{x}', x).replace('{y}', y));
      if (buf) {
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, buf);
        fetched++;
      }
    }
    if (await exists(file)) {
      (z === Z ? have : low).push(z === Z ? [x, y] : [z, x, y]);
      bytes += (await stat(file)).size;
    }
    if (++done % 20 === 0) console.log(`  ${done} tiles…`);
  }
}
await Promise.all(Array.from({ length: CONCURRENCY }, worker));

have.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
await writeFile(join(OUT, 'manifest.json'), JSON.stringify({
  z: Z, bboxes: BBOXES, tiles: have, low,
  source: 'OpenFreeMap (OpenMapTiles schema)',
  attribution: '© OpenMapTiles © OpenStreetMap contributors',
  fetched: new Date().toISOString().slice(0, 10),
}));
console.log(`Done: ${have.length} tiles (${fetched} downloaded now), ${(bytes / 1e6).toFixed(1)} MB in public/tiles`);
