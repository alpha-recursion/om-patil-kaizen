// Search helpers: name matching that forgives typos, category lists (food, petrol, ATM, hospital),
// and the places the user keeps on the phone: recent searches, saved places, Home and Work.

// Lower-case letters and digits only, so "Nal Stop", "nalstop" and "nal-stop" all match.
export const squash = (t) => t.toLowerCase().replace(/[^a-z0-9ऀ-ॿ]/g, '');

// Fewest edits (add, drop, change or swap a letter) that turn q into some stretch of key
// (approximate substring matching), or Infinity if it takes more than `max`. q: char codes.
// Three reused rows, since this runs over every name in Pune while typing.
let rows = [new Int16Array(64), new Int16Array(64), new Int16Array(64)];
function editsWithin(q, key, max) {
  const m = q.length;
  if (m + 1 > rows[0].length) rows = rows.map(() => new Int16Array(m + 1));
  let [prev2, prev, cur] = rows;
  for (let i = 0; i <= m; i++) prev[i] = i;
  let best = m;
  for (let j = 1; j <= key.length; j++) {
    const kj = key.charCodeAt(j - 1), kj1 = j > 1 ? key.charCodeAt(j - 2) : -1;
    cur[0] = 0; // a match may start anywhere in key
    for (let i = 1; i <= m; i++) {
      let v = prev[i - 1] + (q[i - 1] === kj ? 0 : 1);
      if (prev[i] + 1 < v) v = prev[i] + 1;
      if (cur[i - 1] + 1 < v) v = cur[i - 1] + 1;
      if (i > 1 && q[i - 1] === kj1 && q[i - 2] === kj && prev2[i - 2] + 1 < v) v = prev2[i - 2] + 1;
      cur[i] = v;
    }
    if (cur[m] < best) best = cur[m];
    const t = prev2;
    prev2 = prev;
    prev = cur;
    cur = t;
  }
  return best <= max ? best : Infinity;
}

// Places matching what was typed (q already squashed): names starting with it, then containing
// it, then, if that finds few, names within a typo or two ("shanivar" finds Shaniwar Wada).
// near: { x, z } (the middle of the map): among equally good matches, the closest come first.
export function findPlaces(index, q, limit = 40, near = null) {
  const starts = [], contains = [];
  for (const p of index) {
    if (p.key.startsWith(q)) starts.push(p);
    else if (p.key.includes(q)) contains.push(p);
  }
  if (near) {
    const away = (p) => Math.hypot(p.x - near.x, p.z - near.z);
    for (const list of [starts, contains]) list.sort((a, b) => away(a) - away(b));
  }
  const found = [...starts, ...contains];
  if (found.length < 8 && q.length >= 3) {
    const max = q.length >= 7 ? 2 : 1, have = new Set(found), close = [];
    const codes = Array.from(q, (c) => c.charCodeAt(0));
    for (const p of index) {
      if (have.has(p) || p.key.length < q.length - max) continue;
      const d = editsWithin(codes, p.key, max);
      if (d !== Infinity) close.push([d, p]);
    }
    close.sort((a, b) => a[0] - b[0] || a[1].key.length - b[1].key.length);
    for (const [, p] of close) found.push(p);
  }
  return found.slice(0, limit);
}

export const CATEGORIES = [
  { label: 'Food', icon: 'food', kinds: ['restaurant', 'fast_food', 'cafe', 'bakery', 'ice_cream', 'food_court'] },
  { label: 'Petrol', icon: 'fuel', kinds: ['fuel'] },
  { label: 'ATM', icon: 'atm', kinds: ['atm', 'bank'] },
  { label: 'Hospital', icon: 'hospital', kinds: ['hospital', 'clinic', 'doctors'] },
  { label: 'Pharmacy', icon: 'pharmacy', kinds: ['pharmacy', 'chemist'] },
  { label: 'Parking', icon: 'parking', kinds: ['parking', 'motorcycle_parking'] },
  { label: 'EV charging', icon: 'ev', kinds: ['charging_station'] },
  { label: 'Bike shops', icon: 'bike', kinds: ['motorcycle'] },
];

// The nearest `limit` places of a category to (x, z); index entries carry world x, z.
export function nearestOf(index, cat, x, z, limit = 30) {
  const kinds = new Set(cat.kinds);
  return index.filter((p) => kinds.has(p.k))
    .map((p) => [Math.hypot(p.x - x, p.z - z), p])
    .sort((a, b) => a[0] - b[0])
    .slice(0, limit);
}

// ---------- kept on the phone ----------
// Each place: { name, kind, icon, lon, lat }.
const read = (key) => {
  try { return JSON.parse(localStorage.getItem(key) || '[]'); } catch { return []; }
};
const write = (key, list) => {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch {}
};
const same = (a, b) => a.name === b.name && Math.abs(a.lon - b.lon) < 1e-5 && Math.abs(a.lat - b.lat) < 1e-5;
const RECENT = 'cityexplorar:recent', SAVED = 'cityexplorar:saved';

export const recent = {
  list: () => read(RECENT),
  add(p) {
    write(RECENT, [p, ...read(RECENT).filter((q) => !same(p, q))].slice(0, 8));
  },
};

export const saved = {
  list: () => read(SAVED),
  find: (p) => read(SAVED).find((q) => same(p, q)) ?? null,
  toggle(p) {
    const list = read(SAVED);
    write(SAVED, list.some((q) => same(p, q)) ? list.filter((q) => !same(p, q)) : [{ ...p }, ...list]);
  },
};
