import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
const { Timer } = await import('../src/focus/timer.js');
const log = await import('../src/focus/log.js');
let now = 1_000_000;
const timer = new Timer({ now: () => now });
timer.start();
const sessionId = timer.notificationSessionId;
now += 120_000;
timer.applyNotificationActions([{ id: 1, type: 'pause', at: now, sessionId }]);
assert.equal(timer.remaining, 23 * 60_000);
assert.equal(timer.running, false);
now += 3_600_000; // the app remains frozen much longer than the original deadline
timer.applyNotificationActions([{ id: 2, type: 'resume', at: now, sessionId }]);
assert.equal(timer.remaining, 23 * 60_000);
assert.equal(timer.endsAt, now + 23 * 60_000);
now += 60_000;
timer.applyNotificationActions([{ id: 3, type: 'end', at: now, sessionId }]);
assert.equal(timer.started, false);
assert.equal(log.all().at(-1).minutes, 3);
assert.equal(log.all().at(-1).finished, false);
const count = log.all().length;
timer.applyNotificationActions([{ id: 3, type: 'end', at: now, sessionId }]);
assert.equal(log.all().length, count, 'retries must not duplicate log entries');
timer.start();
timer.applyNotificationActions([{ id: 4, type: 'pause', at: now, sessionId }]);
assert.equal(timer.running, true, 'an old notification must not pause a new session');
// A single reconciliation can contain a whole sequence of background actions.
const session2 = timer.notificationSessionId;
const start2 = now;
now += 4_000_000;
timer.applyNotificationActions([
  { id: 5, type: 'pause', at: start2 + 60_000, sessionId: session2 },
  { id: 6, type: 'resume', at: start2 + 3_600_000, sessionId: session2 },
  { id: 7, type: 'pause', at: start2 + 3_660_000, sessionId: session2 },
]);
assert.equal(timer.running, false);
assert.equal(timer.remaining, 23 * 60_000);
assert.equal(timer.now(), now, 'replay must restore the real clock');
// Cold-start replay uses the saved timer and journal acknowledgement.
const restored = new Timer({ now: () => now });
restored.applyNotificationActions([{ id: 7, type: 'pause', at: start2 + 3_660_000, sessionId: session2 }]);
assert.equal(restored.remaining, 23 * 60_000);
restored.applyNotificationActions([{ id: 1, source: 'new-install', type: 'resume', at: now, sessionId: session2 }]);
assert.equal(restored.running, true, 'restoring a backup must not suppress another installation’s action sequence');
console.log('PASS: background pause/resume/end, long suspension, stale actions, duplicate delivery, cold restore');
