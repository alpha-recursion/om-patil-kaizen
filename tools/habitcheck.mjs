// Checks the habits behind Home with known answers.
//   npx esbuild tools/habitcheck.mjs --bundle --platform=node --format=esm \
//     --define:import.meta.env.BASE_URL='"/"' --outfile=node_modules/.cache/checks/habitcheck.mjs && node node_modules/.cache/checks/habitcheck.mjs
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) };
const { addWater, toggleWorkout, focusByDay, heartByDay, dayHabits, habitDays, goodStreak, weekKeys, weekCount } = await import('../src/habits.js');
const { weekGoals } = await import('../src/game.js');

let bad = 0;
const is = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${JSON.stringify(got)}${ok ? '' : ` (want ${JSON.stringify(want)})`}`);
};
const met = { km: 1.2, goal: 1 }, short = { km: 0.9, goal: 1 };

// One day
is('empty day', dayHabits({}).count, 0);
is('empty day is not good', dayHabits({}).good, false);
is('walk under goal', dayHabits({ walked: short }).walk, false);
is('walk at goal', dayHabits({ walked: { km: 1, goal: 1 } }).walk, true);
is('focus 24 min', dayHabits({ focusMin: 24 }).focus, false);
is('focus 25 min', dayHabits({ focusMin: 25 }).focus, true);
is('water 5', dayHabits({ logged: { water: 5 } }).water, false);
is('water 6', dayHabits({ logged: { water: 6 } }).water, true);
is('water 7', dayHabits({ logged: { water: 7 } }).water, true);
is('2 habits', dayHabits({ walked: met, focusMin: 30 }).good, false);
is('3 habits', dayHabits({ walked: met, focusMin: 30, heart: true }).good, true);
is('weekly habits count too', dayHabits({ heart: true, slept: true, logged: { workout: true } }).good, true);
is('all 6', dayHabits({ walked: met, focusMin: 25, heart: true, slept: true, logged: { water: 6, workout: true } }).count, 6);

// What's saved
is('water adds', [addWater('2026-11-05'), addWater('2026-11-05')], [1, 2]);
is('water takes away', addWater('2026-11-05', -1), 1);
is('water stops at none', [addWater('2026-11-05', -1), addWater('2026-11-05', -1)], [0, 0]);
is('workout on', toggleWorkout('2026-11-05'), true);
is('workout off', toggleWorkout('2026-11-05'), false);
is('survives a restart', JSON.parse(store.get('cityexplorar:habits'))['2026-11-05'], { water: 0, workout: false });

// Reading what the app saves
const at = (y, m, d, h, min) => new Date(y, m - 1, d, h, min).getTime();
is('focus adds up, breaks left out', focusByDay([
  { kind: 'focus', start: at(2026, 11, 5, 9, 0), minutes: 15 },
  { kind: 'short', start: at(2026, 11, 5, 9, 15), minutes: 5 },
  { kind: 'focus', start: at(2026, 11, 5, 9, 20), minutes: 10 },
]), { '2026-11-05': 25 });
is('midnight splits days', focusByDay([
  { kind: 'focus', start: at(2026, 11, 5, 23, 59), minutes: 1 },
  { kind: 'focus', start: at(2026, 11, 6, 0, 1), minutes: 2 },
]), { '2026-11-05': 1, '2026-11-06': 2 });
is('poor heart reading is left out', heartByDay([
  { t: at(2026, 11, 3, 8, 0), quality: 'poor' },
  { t: at(2026, 11, 4, 8, 0), quality: 'good' },
]), { '2026-11-04': true });

// Days together
const walks = { '2026-11-02': met, '2026-11-03': short }, focus = { '2026-11-02': 30, '2026-11-04': 25 }, heart = { '2026-11-02': true };
const logged = { '2026-11-04': { water: 6, workout: true } };
const all = habitDays({ walks, focus, heart }, logged);
is('every day found', Object.keys(all).sort(), ['2026-11-02', '2026-11-03', '2026-11-04']);
is('counts by day', ['2026-11-02', '2026-11-03', '2026-11-04'].map((k) => all[k].count), [3, 0, 3]);
is('no days at all', habitDays({ walks: {}, focus: {}, heart: {} }, {}), {});

// Streak: the 5th is a Thursday
const day = (count) => ({ count });
is('today unfinished keeps the streak', goodStreak({ '2026-11-03': day(3), '2026-11-04': day(4), '2026-11-05': day(1) }, '2026-11-05').now, 2);
is('today good adds one', goodStreak({ '2026-11-03': day(3), '2026-11-04': day(3), '2026-11-05': day(3) }, '2026-11-05').now, 3);
is('one miss a week is forgiven', goodStreak({ '2026-11-02': day(3), '2026-11-03': day(1), '2026-11-04': day(3) }, '2026-11-05').now, 2);
is('two misses end it', goodStreak({ '2026-11-02': day(3), '2026-11-03': day(1), '2026-11-04': day(0), '2026-11-05': day(3) }, '2026-11-05').now, 1);
is('no days, no streak', goodStreak({}, '2026-11-05').now, 0);

// The week
const thu = new Date(2026, 10, 5, 12), sun = new Date(2026, 10, 8, 23, 30), mon = new Date(2026, 10, 9, 0, 10);
is('week from a Thursday', [weekKeys(thu)[0], weekKeys(thu)[6]], ['2026-11-02', '2026-11-08']);
is('Sunday stays in the week', weekKeys(sun)[0], '2026-11-02');
is('Monday starts a new week', weekKeys(mon)[0], '2026-11-09');
is('weekly count', weekCount({ '2026-11-02': { heart: true }, '2026-11-04': { heart: true }, '2026-11-01': { heart: true } }, 'heart', thu), 2);

// Weekly goals are for rides
const goals = weekGoals([
  { start: at(2026, 11, 3, 8, 0), dist: 10000, kind: 'ride', summary: { newStreets: 2 } },
  { start: at(2026, 11, 4, 8, 0), dist: 3000, kind: 'walk', summary: { newStreets: 4 } },
  { start: at(2026, 11, 5, 8, 0), dist: 5000, summary: {} },
], thu);
is('walks left out of weekly goals', goals, { days: 2, km: 15, streets: 2 });

console.log(bad ? `${bad} FAILED` : 'all good');
process.exit(bad ? 1 : 0);
