// Area names (suburbs, villages, neighbourhoods) from the bundled places, for the 2D map's labels,
// ride summaries and area progress. Each: { name, rank, x, z, tilt, tier, score }.
import { lonLatToTile } from './geo.js';
import { areaNameAt } from './areas.js';

const AREA_KINDS = { city: 0, town: 0, suburb: 1, village: 1, neighbourhood: 2, hamlet: 2 };

export function loadAreas(proj) {
  const areas = [];
  const ready = fetch(`${import.meta.env.BASE_URL}places.json`).then((r) => r.json()).then((places) => {
    for (const p of places) {
      const rank = AREA_KINDS[p.k];
      if (rank == null) continue;
      const t = lonLatToTile(p.lon, p.lat);
      const [x, z] = proj.toWorld(t.x, t.y);
      // A slight, fixed tilt per name gives the hand-placed map look.
      let h = 0;
      for (let i = 0; i < p.n.length; i++) h = (h * 31 + p.n.charCodeAt(i)) | 0;
      areas.push({ name: p.n, rank, x, z, tilt: ((h % 100) / 100) * 0.36 - 0.18 });
    }
    // How busy each area is: the shops, cafés and stops within 800 m (busy places are the known ones).
    const pts = [];
    for (const p of places) if (AREA_KINDS[p.k] == null && p.k !== 'street') {
      const t = lonLatToTile(p.lon, p.lat);
      pts.push(proj.toWorld(t.x, t.y));
    }
    for (const a of areas) {
      let n = 0;
      for (const [x, z] of pts) if ((x - a.x) ** 2 + (z - a.z) ** 2 < 640000) n++;
      a.score = n;
    }
    // Tiers for the map: 1 the best-known suburbs, 2 the other suburbs and villages, 3 neighbourhoods.
    const scores = areas.filter((a) => a.rank === 1).map((a) => a.score).sort((x, y) => y - x);
    const top = scores[Math.floor(scores.length * 0.25)] ?? Infinity;
    for (const a of areas) a.tier = a.rank === 0 ? 0 : a.rank === 2 ? 3 : a.score >= top && a.score > 0 ? 1 : 2;
    areas.sort((a, b) => a.rank - b.rank || a.tier - b.tier || b.score - a.score);
  }).catch((err) => console.warn('area names unavailable', err));
  return { areas, ready, at: (x, z) => areaNameAt(areas, x, z) };
}
