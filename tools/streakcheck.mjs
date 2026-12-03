// Checks the walking streak and day log with known answers.
//   npx esbuild tools/streakcheck.mjs --bundle --platform=node --format=esm \
//     --define:import.meta.env.BASE_URL='"/"' --outfile=node_modules/.cache/checks/streakcheck.mjs && node node_modules/.cache/checks/streakcheck.mjs
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const { streakOf, WalkLog, dayKey } = await import('../src/walkstreak.js');

let bad = 0;
const is = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`);
};
const met = { km: 1.2, goal: 1 }, short = { km: 0.4, goal: 1 };
// 2026-11-02 is a Monday.
is('nothing walked', streakOf({}, '2026-11-05'), { now: 0, best: 0, freezeLeft: 1 });
is('three days', streakOf({ '2026-11-03': met, '2026-11-04': met, '2026-11-05': met }, '2026-11-05'), { now: 3, best: 3, freezeLeft: 1 });
is('today not done yet', streakOf({ '2026-11-03': met, '2026-11-04': met }, '2026-11-05'), { now: 2, best: 2, freezeLeft: 1 });
is('a day missed is forgiven', streakOf({ '2026-11-02': met, '2026-11-04': met, '2026-11-05': met }, '2026-11-05'), { now: 3, best: 3, freezeLeft: 0 });
is('a short day is missed too', streakOf({ '2026-11-02': met, '2026-11-03': short, '2026-11-04': met }, '2026-11-04'), { now: 2, best: 2, freezeLeft: 0 });
is('two missed in a week break it', streakOf({ '2026-11-02': met, '2026-11-04': met, '2026-11-06': met }, '2026-11-06'), { now: 1, best: 2, freezeLeft: 0 });
is('two days in a row break it', streakOf({ '2026-11-02': met, '2026-11-05': met }, '2026-11-05'), { now: 1, best: 1, freezeLeft: 0 });
is('next week has a new freeze', streakOf({ '2026-11-05': met, '2026-11-07': met, '2026-11-08': met, '2026-11-10': met }, '2026-11-10'), { now: 4, best: 4, freezeLeft: 0 });
is('over a month end', streakOf({ '2026-10-31': met, '2026-11-01': met }, '2026-11-01'), { now: 2, best: 2, freezeLeft: 1 });
is('a raised goal leaves past days alone', streakOf({ '2026-11-03': { km: 1, goal: 1 }, '2026-11-04': { km: 1, goal: 2 } }, '2026-11-04').best, 1);

const at = (d, h = 18) => new Date(`${d}T${String(h).padStart(2, '0')}:00:00+05:30`).getTime();
const w = (d, km, o = {}) => ({ id: d + km, kind: 'walk', start: at(d, o.h), end: at(d, o.h) + km * 7e5, dist: km * 1000, pts: [], ...o });
const log = new WalkLog();
const first = log.sync([w('2026-11-03', 1.5), w('2026-11-02', 2), w('2026-11-02', 0.5), { id: 'b', kind: 'ride', start: at('2026-11-01'), end: at('2026-11-01') + 1, dist: 9000, pts: [] }], 1);
is('old walks earn quietly', first.length, 0);
is('rides stay out of the log', Object.keys(log.days).sort(), ['2026-11-02', '2026-11-03']);
is('a day adds its walks', log.days['2026-11-02'].km, 2.5);
is('longest walk', log.stats.longest, 2);
is('total', log.stats.total, 4);
is('new badge is told', log.sync([w('2026-11-04', 6, { h: 6, summary: { newStreets: 2 } }), w('2026-11-03', 1.5), w('2026-11-02', 2), w('2026-11-02', 0.5)], 1).map((b) => b.id), ['streak3', 'day5', 'sunrise']);
is('told once', log.sync([w('2026-11-04', 6, { h: 6, summary: { newStreets: 2 } }), w('2026-11-03', 1.5), w('2026-11-02', 2), w('2026-11-02', 0.5)], 1).length, 0);
log.sync([w('2026-11-03', 1.5), w('2026-11-02', 2)], 2);
is('deleting a walk takes it off', log.days['2026-11-04'], undefined);
is('a day keeps the goal it had', log.days['2026-11-03'].goal, 1);
log.sync([w('2026-11-03', 1.5)], 2);
is('days older than the rides kept stay', log.days['2026-11-02']?.km, 2);
is('saved', new WalkLog().days['2026-11-03'].km, 1.5);
is('day key', dayKey(new Date(2026, 10, 2)), '2026-11-02');
console.log(bad ? `\n${bad} failed` : '\nall good');
process.exit(bad ? 1 : 0);
