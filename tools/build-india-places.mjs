// Build-time step: places across India for offline search outside Pune, from GeoNames
// (geonames.org, CC BY 4.0), into public/india.json. Every place in Maharashtra; elsewhere the
// cities and towns (district and state seats, and places of 5,000 people or more). Each keeps its
// other spellings ("Vite" is also "Vita"), its district and its state.
//   node tools/build-india-places.mjs      (downloads ~18 MB into the system temp folder)
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'india.json');
const DUMP = 'https://download.geonames.org/export/dump/';
const WORK = join(tmpdir(), 'ptown-geonames');
const ALL_IN = new Set(['16']); // states kept down to the village: Maharashtra
const MAX_ALTS = 4;

await mkdir(WORK, { recursive: true });
for (const f of ['IN.zip', 'admin1CodesASCII.txt', 'admin2Codes.txt']) {
  const r = await fetch(DUMP + f);
  if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
  await writeFile(join(WORK, f), Buffer.from(await r.arrayBuffer()));
}
try {
  execFileSync('unzip', ['-o', '-q', 'IN.zip'], { cwd: WORK });
} catch {
  execFileSync(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', 'IN.zip'], { cwd: WORK }); // Windows' tar reads zip
}

const table = async (f) => new Map((await readFile(join(WORK, f), 'utf8')).split('\n').filter(Boolean).map((l) => l.split('\t')).map((c) => [c[0], c[2] || c[1]]));
const admin1 = await table('admin1CodesASCII.txt'), admin2 = await table('admin2Codes.txt');
const states = [], districts = [], idx = (list, v) => (list.includes(v) ? list.indexOf(v) : list.push(v) - 1);
const latin = (s) => /^[A-Za-z][A-Za-z .'-]*$/.test(s);

const places = [];
for (const line of (await readFile(join(WORK, 'IN.txt'), 'utf8')).split('\n')) {
  const c = line.split('\t');
  if (c[6] !== 'P') continue; // populated places only
  const code = c[7], pop = +c[14] || 0, a1 = c[10], a2 = c[11];
  const seat = /^PPL(A|A2|C)$/.test(code);
  if (!ALL_IN.has(a1) && !(seat || pop >= 5000)) continue;
  const name = c[1];
  const kind = code === 'PPLC' || code === 'PPLA' || pop >= 100000 ? 0 : seat || pop >= 5000 ? 1 : 2;
  const alts = [...new Set(c[3].split(',').filter((a) => latin(a) && a.toLowerCase() !== name.toLowerCase()))].slice(0, MAX_ALTS);
  const state = admin1.get(`IN.${a1}`), district = admin2.get(`IN.${a1}.${a2}`);
  places.push([name, +(+c[4]).toFixed(4), +(+c[5]).toFixed(4), kind, state ? idx(states, state) : -1, district ? idx(districts, district) : -1, ...(alts.length ? [alts] : [])]);
}
places.sort((a, b) => a[3] - b[3]); // cities first
await writeFile(OUT, JSON.stringify({ kinds: ['city', 'town', 'village'], states, districts, places, source: 'GeoNames (CC BY 4.0)', built: new Date().toISOString().slice(0, 10) }));
console.log(`Done: ${places.length} places, ${states.length} states, ${districts.length} districts`);
