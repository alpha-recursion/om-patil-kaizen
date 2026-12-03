import assert from 'node:assert/strict';
import { Timer } from '../src/focus/timer.js';
import { writeTasks } from '../src/focus/tasks.js';

const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
let now = 1_000_000;
const restore = () => new Timer({ now: () => now });
const task = { id: 't1', name: 'Add two accounts', project: 'Kaizen', done: false };
const timer = restore();
writeTasks([task]);
timer.setTask(task.id, task.name, task.project);
timer.set({ autoFocus: true });
assert.equal(timer.taskId, task.id, 'an open task stays selected');
timer.start();
timer.pause();
writeTasks([{ ...task, done: true }]);
const resumed = restore();
resumed.start();
now += 55 * 60_000;
const entries = resumed.tick();
assert.deepEqual(entries.map(e => [e.kind, e.taskId, e.task, e.project]), [
  ['focus', task.id, task.name, task.project],
  ['short', '', '', ''],
  ['focus', '', '', ''],
]);

for (const savedTasks of [[{ ...task, done: true }], []]) {
  resumed.cancel();
  resumed.setTask(task.id, task.name, task.project); // simulate stale idle state from an older version
  writeTasks(savedTasks);
  const idle = restore();
  assert.deepEqual([idle.taskId, idle.task, idle.project], ['', '', '']);
}
console.log('PASS: task attribution across completion, auto-start, and reopening');
