// The focus day log: every focus and break, kept on the phone, oldest first.
// An entry: { id, kind: 'focus' | 'short' | 'long', task, project, start, end, minutes, finished, reason }.
// minutes is the time the clock actually ran; finished is false when stopped or skipped early.
// The focus reports read it now, and the Today hub's habits will read it later.
const KEY = 'cityexplorar:focuslog';

let entries;
try { entries = JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { entries = []; }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(entries)); } catch {} };

export function add(e) {
  const entry = { id: `${e.start}-${e.kind}`, task: '', project: '', reason: '', ...e };
  entries.push(entry);
  save();
  return entry;
}

// Change an entry afterwards, e.g. the reason picked after stopping early.
export function update(id, o) {
  const e = entries.find((x) => x.id === id);
  if (e) { Object.assign(e, o); save(); }
}

export const all = () => entries;
export const between = (from, to) => entries.filter((e) => e.start >= from && e.start < to);

// Entries started on the day of `date` (the phone's own day).
export function onDay(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const from = d.getTime();
  d.setDate(d.getDate() + 1);
  return between(from, d.getTime());
}

export const focusMinutes = (list) => list.reduce((t, e) => t + (e.kind === 'focus' ? e.minutes : 0), 0);

// Focus minutes per project ('' for none), biggest first: [[project, minutes], ...].
export function byProject(list) {
  const m = new Map();
  for (const e of list) if (e.kind === 'focus') m.set(e.project, (m.get(e.project) ?? 0) + e.minutes);
  return [...m].sort((a, b) => b[1] - a[1]);
}
