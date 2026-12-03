// The timer must keep ticking even if the phone never clears its notification actions.
//   npx esbuild tools/focus-reconcile-check.mjs --bundle --platform=node --format=esm --alias:@capacitor/core=./tools/fake-capacitor.mjs --outfile=node_modules/.cache/checks/focus-reconcile-check.mjs && node node_modules/.cache/checks/focus-reconcile-check.mjs
import assert from 'node:assert/strict';
import { phone } from './fake-capacitor.mjs';
import { reconcile } from '../src/focus/native.js';

let applied = 0;
const timer = { applyNotificationActions: () => applied++ };
phone.actions = [{ id: 1 }];
phone.clears = false;
assert.equal(await reconcile(timer), true);
assert.equal(applied, 1);
phone.clears = true;
assert.equal(await reconcile(timer), true);
assert.deepEqual(phone.actions, []);
console.log('PASS: stuck actions end the loop; cleared actions are acknowledged');
