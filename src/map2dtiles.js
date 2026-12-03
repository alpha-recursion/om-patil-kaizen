// The 2D map's data side: its light and dark looks, and the bundled z14 tiles decoded into flat paths
// in tile units (0..1), ready to draw. Used by the tile worker (map2dworker.js), or on the main
// thread if workers are unavailable. Plain data in and out, so it runs anywhere.
// A decoded tile holds what each shape is (a park, a primary road), not its colour: the colours
// come from the theme when the map is drawn, so it can switch with the app at once.
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';

export const MINOR_FROM = 13; // map zoom where minor streets appear
export const DETAIL_FROM = 15; // map zoom where buildings, service roads and paths appear
export const STREETS_FROM = 15.3; // map zoom where street names appear
// Map zoom where each road class appears, like Google Maps: zoomed out only the highways draw the
// country's shape, and a road joins in once the map is close enough for it to tell you something.
// (Without this, the online tiles drew the whole of China's highway mesh at country zoom.)
export const ROAD_FROM = {
  motorway: 6, trunk: 7, primary: 8, secondary: 10, tertiary: 11, minor: MINOR_FROM, rail: 11,
  service: DETAIL_FROM, track: DETAIL_FROM, path: DETAIL_FROM,
};
const AREA_LAYERS = ['landuse', 'landcover', 'park', 'water'];
const NAMED = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']);

// Which kind of ground each land class is, so a theme needs only three land colours (sand, rock
// and snow aren't drawn).
const LAND = {
  park: 'green', grass: 'green', wood: 'green', garden: 'green', recreation_ground: 'green', pitch: 'green',
  cemetery: 'green', farmland: 'green', scrub: 'green', wetland: 'green',
  residential: 'built', commercial: 'built', retail: 'built', industrial: 'built',
  school: 'civic', university: 'civic', college: 'civic', hospital: 'civic',
  sand: 'sand', beach: 'sand', rock: 'rock', ice: 'snow', glacier: 'snow',
};
// Road width in CSS pixels at zoom 16 (doubling with each zoom step), and the least width zoomed
// out, so the big roads still draw the city's shape from afar. Small roads first, big ones on top.
export const ROAD_W = {
  rail: [1.2, 0.6], path: [1, 0.6], track: [1, 0.6], service: [1.8, 0.6], minor: [3, 0.6],
  tertiary: [4, 0.8], secondary: [5, 1.1], primary: [6, 1.4], trunk: [7, 1.8], motorway: [7, 1.8],
};
const RANK = Object.keys(ROAD_W);
// ---------- the map's two looks ----------
// v8 (the canvas's Map page): the map follows the app's Light or Dark theme. Quiet greys with soft
// water and muted parks; your lines are grey ink, this week's red, a recording red.
export const LIGHT = {
  bg: '#f2f2f2', water: '#d3dee8', waterLine: '#c3d2df', building: '#e4e4e4', buildingLine: '#dadada',
  land: { green: '#dfe8db', built: '#efefef', civic: '#ececec' },
  road: { motorway: '#ffffff', trunk: '#ffffff', primary: '#ffffff', secondary: '#ffffff', tertiary: '#ffffff',
    minor: '#ffffff', service: '#fbfbfb', track: '#f8f8f8', path: '#f8f8f8', rail: '#cfcfcf' },
  roadCase: '#dcdcdc', // a hairline either side, so white roads show on pale land
  border: '#9a9a9a', stateBorder: '#c4c4c4', country: '#404040', stateName: '#6b6b6b', town: '#404040',
  street: '#6b6b6b', area: '#6b6b6b', areaBig: '#404040', halo: 'rgba(242, 242, 242, 0.92)',
  ridden: '#3a3a3a', week: '#e8000f', trail: '#e8000f', track: '#000000', pin: '#e8000f',
  you: '#ffffff', youBg: '#000000', youHalo: 'rgba(0, 0, 0, 0.10)',
  tag: '#ffffff', tagLine: '#e5e5e5', tagInk: '#000000',
};
export const DARK = {
  bg: '#0a0a0a', water: '#0d1a24', waterLine: '#13232f', building: '#161616', buildingLine: '#1c1c1c',
  land: { green: '#0f1a10', built: '#0d0d0d', civic: '#101010' },
  road: { motorway: '#3a3a3a', trunk: '#363636', primary: '#333333', secondary: '#2e2e2e', tertiary: '#2a2a2a',
    minor: '#242424', service: '#1f1f1f', track: '#1c1c1c', path: '#1c1c1c', rail: '#262626' },
  border: '#5c5c5c', stateBorder: '#333333', country: '#d4d4d4', stateName: '#8a8a8a', town: '#c4c4c4',
  street: '#8a8a8a', area: '#8a8a8a', areaBig: '#a3a3a3', halo: 'rgba(10, 10, 10, 0.92)',
  ridden: '#ffffff', week: '#ff2d3a', trail: '#ff2d3a', track: '#ffffff', pin: '#ff2d3a',
  you: '#000000', youBg: '#ffffff', youHalo: 'rgba(255, 255, 255, 0.12)',
  tag: '#000000', tagLine: '#2a2a2a', tagInk: '#ffffff',
};

// The colour of a decoded shape in a theme (null: not drawn in it).
export function colourOf(theme, st) {
  if (st.road) return theme.road[st.road];
  if (st.border) return st.border === 2 ? theme.border : theme.stateBorder;
  if (st.water) return theme.water;
  if (st.waterway) return theme.waterLine ?? theme.water;
  if (st.land) return theme.land[st.land];
  return null;
}

// A tile's bytes -> { feats, names } (see the 2D map for how they are drawn).
export function decode(buf) {
  const vt = new VectorTile(new Pbf(new Uint8Array(buf)));
  const feats = [], names = [];
  const rings = (f) => f.loadGeometry().map((r) => {
    const a = new Float32Array(r.length * 2);
    for (let k = 0; k < r.length; k++) { a[2 * k] = r[k].x / f.extent; a[2 * k + 1] = r[k].y / f.extent; }
    return a;
  });
  const bbox = (rs) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const a of rs) for (let k = 0; k < a.length; k += 2) {
      if (a[k] < x0) x0 = a[k]; if (a[k] > x1) x1 = a[k];
      if (a[k + 1] < y0) y0 = a[k + 1]; if (a[k + 1] > y1) y1 = a[k + 1];
    }
    return [x0, y0, x1, y1];
  };
  const add = (layer, kind, pick) => {
    const l = vt.layers[layer];
    if (!l) return;
    for (let i = 0; i < l.length; i++) {
      const f = l.feature(i);
      const style = pick(f.properties.class, f);
      if (!style) continue;
      const rs = rings(f);
      const feat = { kind, rings: rs, style, bbox: bbox(rs) };
      feats.push(feat);
    }
  };
  for (const layer of AREA_LAYERS) {
    add(layer, 'area', (cls, f) => {
      if (f.type !== 3) return null;
      if (layer === 'water') return { water: true, order: 1 };
      const land = LAND[cls] ?? (layer === 'park' ? 'green' : null);
      return land && { land, order: 0 };
    });
  }
  add('waterway', 'line', (cls, f) => f.type === 2 && { waterway: true, w: cls === 'river' ? 6 : 2, min: cls === 'river' ? 1.5 : 0.6, order: 2 });
  add('building', 'building', (cls, f) => f.type === 3 && { order: 3, minZoom: DETAIL_FROM });
  add('transportation', 'line', (cls, f) => {
    if (f.type !== 2 || !ROAD_W[cls] || f.properties.brunnel === 'tunnel') return null;
    const minZoom = ROAD_FROM[cls];
    return { road: cls, w: ROAD_W[cls][0], min: ROAD_W[cls][1], order: 4 + RANK.indexOf(cls) / 100, minZoom };
  });
  // Country borders, and state borders closer in (not the lines out at sea). India's own border is
  // not taken from the tiles, which draw the de facto lines (LoC, LAC): the 2D map draws India's
  // official outline instead (tools/build-india-border.mjs). So no disputed line, none of India's,
  // and not the China–Pakistan line, which India's map places inside Ladakh.
  add('boundary', 'line', (cls, f) => {
    const p = f.properties, level = +p.admin_level;
    if (f.type !== 2 || p.maritime === 1 || (level !== 2 && level !== 4)) return null;
    // Nor the disputed state lines inside PoK and Gilgit-Baltistan (Pakistan's own divisions of them);
    // India's side of the line keeps its state borders.
    if (level === 4 && p.disputed === 1 && !/India/.test(p.disputed_name ?? '')) return null;
    if (level === 2 && (p.disputed === 1 || p.adm0_l === 'IND' || p.adm0_r === 'IND' || (p.adm0_l === 'CHN' && p.adm0_r === 'PAK') || (p.adm0_l === 'PAK' && p.adm0_r === 'CHN'))) return null;
    return { border: level, order: 5, minZoom: level === 4 ? 4.5 : 0 };
  });
  feats.sort((a, b) => a.style.order - b.style.order);
  const l = vt.layers.transportation_name;
  for (let i = 0; l && i < l.length; i++) {
    const f = l.feature(i), p = f.properties, name = p['name:en'] || p.name;
    if (f.type !== 2 || !name || !NAMED.has(p.class)) continue;
    for (const line of rings(f)) if (line.length >= 4) names.push({ name, line });
  }
  return { feats, names };
}

// The typed arrays inside a decoded tile, to hand it from the worker without copying.
export function buffersOf(src) {
  const out = [];
  for (const f of src.feats) {
    for (const a of f.rings) out.push(a.buffer);
  }
  for (const n of src.names) out.push(n.line.buffer);
  return out;
}
