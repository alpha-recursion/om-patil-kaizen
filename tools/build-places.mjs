// Build-time step: extract every named place from the bundled tiles into public/places.json,
// an offline search index: neighbourhoods, streets and points of interest with lon/lat.
//   npm run build-places     (run after fetch-tiles)
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TILES = join(ROOT, 'public', 'tiles');
const manifest = JSON.parse(await readFile(join(TILES, 'manifest.json'), 'utf8'));

// layer -> how to label its features in search results
const LAYERS = {
  place: (p) => p.class, // suburb, neighbourhood, village, city…
  poi: (p) => p.subclass || p.class,
  transportation_name: () => 'street',
  water_name: () => 'water',
  park: () => 'park',
  aerodrome_label: () => 'airport',
};
const RANK = { city: 0, town: 1, suburb: 2, quarter: 3, neighbourhood: 4, village: 5, hamlet: 6 };

// One middle point per feature: the point itself, a line's middle vertex, or a ring's average.
function anchor(geom) {
  const c = geom.coordinates;
  switch (geom.type) {
    case 'Point': return c;
    case 'MultiPoint': return c[0];
    case 'LineString': return c[Math.floor(c.length / 2)];
    case 'MultiLineString': return c[0][Math.floor(c[0].length / 2)];
    case 'Polygon': return avg(c[0]);
    case 'MultiPolygon': return avg(c[0][0]);
  }
  return null;
}
const avg = (ring) => [ring.reduce((a, p) => a + p[0], 0) / ring.length, ring.reduce((a, p) => a + p[1], 0) / ring.length];

const byKey = new Map();
for (const [x, y] of manifest.tiles) {
  const tile = new VectorTile(new Pbf(await readFile(join(TILES, String(manifest.z), String(x), `${y}.pbf`))));
  for (const [layer, kindOf] of Object.entries(LAYERS)) {
    const l = tile.layers[layer];
    if (!l) continue;
    for (let i = 0; i < l.length; i++) {
      const f = l.feature(i);
      const name = (f.properties['name:en'] || f.properties.name || '').trim();
      if (!name) continue;
      const kind = kindOf(f.properties);
      const at = anchor(f.toGeoJSON(x, y, manifest.z).geometry);
      if (!at) continue;
      // Streets are split across tiles and segments: keep one entry per name.
      const key = `${name.toLowerCase()}|${kind === 'street' ? 'street' : `${kind}|${at[0].toFixed(3)},${at[1].toFixed(3)}`}`;
      if (!byKey.has(key)) byKey.set(key, { n: name, k: kind, lon: +at[0].toFixed(5), lat: +at[1].toFixed(5) });
    }
  }
}
const places = [...byKey.values()].sort((a, b) => (RANK[a.k] ?? 9) - (RANK[b.k] ?? 9) || a.n.localeCompare(b.n));
await writeFile(join(ROOT, 'public', 'places.json'), JSON.stringify(places));
const kinds = {};
for (const p of places) kinds[p.k] = (kinds[p.k] ?? 0) + 1;
console.log(`${places.length} named places → public/places.json`);
console.log(Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k}:${n}`).join('  '));
