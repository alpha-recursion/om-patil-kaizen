// Checks the map gestures against how Google Maps behaves: the ground under each finger must stay
// under that finger while dragging, pinching and twisting; two fingers sliding up must tilt the
// view further over; a double-tap must zoom in on the tapped spot; and so on. Prints PASS / FAIL
// per gesture with the numbers.
//
// In a phone-sized headless Chrome with touch (capped at 5 fps, which it can keep up with):
//   npx vite build && npx vite preview --port 4173
//   chrome --headless=new --remote-debugging-port=9400 --window-size=412,860 about:blank
//   node tools/gesturecheck.mjs
// On the phone (the debug app installed, over USB):
//   node tools/gesturecheck.mjs --phone
import { execFileSync } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const phone = process.argv.includes('--phone');
let port = 9400;
if (phone) {
  const ADB = process.env.ADB ?? `${process.env.LOCALAPPDATA}/Android/Sdk/platform-tools/adb.exe`, APP = 'com.ompatil.cityexplorar';
  const adb = (...a) => execFileSync(ADB, a, { encoding: 'utf8' });
  adb('shell', `am force-stop ${APP}`);
  await sleep(800);
  adb('shell', `am start -n ${APP}/.MainActivity`);
  let socket = '';
  for (let i = 0; i < 60 && !socket; i++) {
    await sleep(250);
    const pid = adb('shell', `pidof ${APP}`).trim();
    if (pid && adb('shell', 'cat /proc/net/unix').includes(`webview_devtools_remote_${pid}`)) socket = `webview_devtools_remote_${pid}`;
  }
  port = 9337;
  adb('forward', `tcp:${port}`, `localabstract:${socket}`);
}
let targets = [];
for (let i = 0; i < 40 && !targets.length; i++) {
  try { targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === 'page'); } catch {}
  await sleep(250);
}
const ws = new WebSocket(targets[0].webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let id = 0;
const waiting = new Map();
ws.addEventListener('message', (m) => {
  const d = JSON.parse(m.data);
  if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d); waiting.delete(d.id); }
});
const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 500));
  return r.result?.result?.value;
};
const url = phone ? `${new URL(targets[0].url).origin}/?debug&view=3d&heat=0` : 'http://localhost:4173/?debug&view=3d&quality=low&heat=0&fps=5';
if (!phone) {
  await send('Emulation.setDeviceMetricsOverride', { width: 412, height: 860, deviceScaleFactor: 1, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
}
await send('Page.navigate', { url });
await sleep(1500);
await ev(`localStorage.clear(), 0`).catch(() => {});
await send('Page.navigate', { url });
await sleep(1500);
for (let i = 0; i < 240; i++) {
  if (await ev(`!!window.__city && document.getElementById('loading').style.opacity === '0'`).catch(() => false)) break;
  await sleep(500);
}
await sleep(1500);
const W = await ev('innerWidth'), H = await ev('innerHeight');
console.log(`${phone ? 'phone' : 'headless Chrome'} ${W}x${H}`);

const touch = (type, pts) => send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i })) });
// hold: ms to keep still before lifting (lifting while moving is a flick).
async function drag(from, to, n = 16, hold = 0) {
  await touch('touchStart', from);
  for (let k = 1; k <= n; k++) {
    await touch('touchMove', from.map(([x, y], i) => [x + ((to[i][0] - x) * k) / n, y + ((to[i][1] - y) * k) / n]));
    await sleep(20);
  }
  if (hold) await sleep(hold);
  await touch('touchEnd', []);
  await sleep(150);
}
// Twist: fingers on a circle round (cx, cy), turned by `turn` radians, radius r0 -> r1.
async function twist(cx, cy, r0, r1, a0, turn, n = 20) {
  const at = (k) => { const t = k / n, r = r0 + (r1 - r0) * t, a = a0 + turn * t;
    return [[cx - r * Math.cos(a), cy - r * Math.sin(a)], [cx + r * Math.cos(a), cy + r * Math.sin(a)]]; };
  await touch('touchStart', at(0));
  for (let k = 1; k <= n; k++) { await touch('touchMove', at(k)); await sleep(20); }
  await touch('touchEnd', []);
  await sleep(150);
  return at(n);
}
const reset = (tilt = 0.7) => ev(`(() => { const C = __city; C.setFree(true); C.controls.stop(); C.controls.target.set(0, 0, 0);
  C.controls.sph.set(260, ${tilt}, 0); C.controls.write(); return 0; })()`);
// Fingers along any path: at(t) gives the finger positions for t from 0 to 1.
async function path(at, n = 20, hold = 150) {
  await touch('touchStart', at(0));
  for (let k = 1; k <= n; k++) { await touch('touchMove', at(k / n)); await sleep(20); }
  await sleep(hold);
  await touch('touchEnd', []);
  await sleep(150);
}
const view = () => ev(`(() => { const k = __city.controls; return { dist: k.getDistance(), yaw: k.yaw, tilt: k.tilt, x: k.target.x, z: k.target.z }; })()`);
// Ground points under screen points, and later where they are on screen.
const grab = (pts) => ev(`(${JSON.stringify(pts)}).map(([x, y]) => { const v = __city.controls.ground(x, y, __city.camera.position.clone()); return v && [v.x, v.y, v.z]; })`);
const whereNow = (gp) => ev(`(${JSON.stringify(gp)}).map((g) => { if (!g) return null; const C = __city, v = C.camera.position.clone().set(...g).project(C.camera);
  return [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight]; })`);
const off = (a, b) => Math.max(...a.map((p, i) => (p && b[i] ? Math.hypot(p[0] - b[i][0], p[1] - b[i][1]) : Infinity)));
const results = [];
const report = (name, pass, detail) => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name.padEnd(34)} ${detail}`); };

// Under-the-finger checks.
async function stays(name, from, to, tol = 6) {
  await reset();
  const gp = await grab(from);
  await drag(from, to, 16, 300);
  const now = await whereNow(gp);
  const e = off(now, to);
  report(name, e < tol, `ground under fingers ends ${e.toFixed(1)} px from the fingers`);
}
const cx = W / 2, cy = H / 2;
await stays('one finger drag up', [[cx, cy + 150]], [[cx, cy - 100]]);
await stays('one finger drag diagonal', [[120, 600]], [[300, 350]]);
await stays('one finger drag high on screen', [[cx, 200]], [[cx + 80, 260]]);
await stays('pinch out, centred', [[cx - 50, cy], [cx + 50, cy]], [[cx - 150, cy], [cx + 150, cy]]);
await stays('pinch in, centred', [[cx - 150, cy], [cx + 150, cy]], [[cx - 60, cy], [cx + 60, cy]]);
// (Pinches keep the fingers' direction: a small twist is inside the turn dead zone, as in Google Maps.)
await stays('pinch out, off centre', [[100, 600], [200, 650]], [[50, 575], [250, 675]]);
await stays('two-finger drag', [[cx - 60, cy], [cx + 60, cy]], [[cx + 20, cy + 60], [cx + 140, cy + 60]]);
await stays('pinch while moving', [[150, 500], [250, 500]], [[100, 360], [300, 360]]);
{
  await reset();
  const from = [[cx - 90, cy], [cx + 90, cy]];
  const gp = await grab(from);
  const v0 = await view();
  const end = await twist(cx, cy, 90, 90, 0, 0.7);
  const v1 = await view();
  const e = off(await whereNow(gp), end);
  report('twist 40° clockwise', e < 8, `ground under fingers ends ${e.toFixed(1)} px away; yaw ${v0.yaw.toFixed(2)} -> ${v1.yaw.toFixed(2)}`);
}
{
  await reset();
  const from = [[cx - 90, cy + 40], [cx + 90, cy - 40]];
  const gp = await grab(from);
  const end = await twist(cx, cy, Math.hypot(90, 40), 140, Math.atan2(-40, 90), -0.6);
  const e = off(await whereNow(gp), end);
  report('twist anticlockwise + pinch', e < 8, `ground under fingers ends ${e.toFixed(1)} px away`);
}
// Tilt: two fingers side by side sliding up tilt the view further over (Google), down flattens.
for (const [name, dy, more] of [['two fingers slide up: tilt more', -120, true], ['two fingers slide down: tilt less', 120, false]]) {
  await reset();
  const v0 = await view();
  await drag([[cx - 70, cy], [cx + 70, cy]], [[cx - 70, cy + dy], [cx + 70, cy + dy]], 20);
  const v1 = await view();
  const ok = more ? v1.tilt > v0.tilt + 0.15 : v1.tilt < v0.tilt - 0.15;
  report(name, ok && Math.abs(v1.dist - v0.dist) < 5, `tilt ${v0.tilt.toFixed(2)} -> ${v1.tilt.toFixed(2)}, distance ${v0.dist.toFixed(0)} -> ${v1.dist.toFixed(0)}`);
}
{
  // Slightly slanted fingers and a slightly sideways slide, as real hands do.
  await reset();
  const v0 = await view();
  await drag([[cx - 70, cy + 10], [cx + 70, cy - 10]], [[cx - 50, cy - 110], [cx + 90, cy - 130]], 20);
  const v1 = await view();
  report('tilt with real-hand wobble', v1.tilt > v0.tilt + 0.15, `tilt ${v0.tilt.toFixed(2)} -> ${v1.tilt.toFixed(2)}`);
}
// Tilting the way real hands do: slanted, one finger lagging, fingers not level, thumbs arcing.
// Each starts flatter (0.3) so there is room to tilt further over.
const L = (a, b, t) => a + (b - a) * t;
const hands = [
  ['tilt: push slanted 35° off vertical', (t) => [[cx - 70 + 80 * t, cy + 60 - 120 * t], [cx + 70 + 80 * t, cy + 60 - 120 * t]]],
  ['tilt: one finger starts late', (t) => { const u = Math.max(0, (t - 0.3) / 0.7); return [[cx - 70, cy + 60 - 120 * t], [cx + 70, cy + 60 - 120 * u]]; }],
  ['tilt: fingers not level (35°)', (t) => [[cx - 70, cy + 105 - 120 * t], [cx + 70, cy + 5 - 120 * t]]],
  ['tilt: fingers drift apart a little', (t) => [[cx - 70 - 12 * t, cy + 60 - 120 * t], [cx + 70 + 8 * t, cy + 60 - 110 * t]]],
  ['tilt: short quick push (40 px)', (t) => [[cx - 70, cy + 20 - 40 * t], [cx + 70, cy + 20 - 40 * t]]],
];
for (const [name, at] of hands) {
  await reset(0.3);
  const v0 = await view();
  await path(at, name.includes('quick') ? 6 : 20);
  const v1 = await view();
  const slid = Math.hypot(v1.x - v0.x, v1.z - v0.z);
  report(name, v1.tilt > v0.tilt + 0.12 && slid < 3, `tilt ${v0.tilt.toFixed(2)} -> ${v1.tilt.toFixed(2)}, map slid ${slid.toFixed(1)} m`);
}
// ...while two-finger drags that aren't up-and-down still move the map, not the tilt.
for (const [name, dx, dy] of [['two-finger drag sideways', 140, 0], ['two-finger drag diagonal (60° off vertical)', 120, -70]]) {
  await reset(0.3);
  const v0 = await view();
  await path((t) => [[cx - 70 + dx * t, cy + dy * t], [cx + 70 + dx * t, cy + dy * t]]);
  const v1 = await view();
  const slid = Math.hypot(v1.x - v0.x, v1.z - v0.z);
  report(name, Math.abs(v1.tilt - v0.tilt) < 0.03 && slid > 10, `tilt ${v0.tilt.toFixed(2)} -> ${v1.tilt.toFixed(2)}, map slid ${slid.toFixed(1)} m`);
}

// Taps.
{
  await reset();
  const spot = [[150, 350]];
  const gp = await grab(spot);
  const v0 = await view();
  for (let i = 0; i < 2; i++) { await touch('touchStart', spot); await sleep(40); await touch('touchEnd', []); await sleep(90); }
  await sleep(900);
  const v1 = await view();
  const e = off(await whereNow(gp), spot);
  report('double-tap zooms in on the spot', v1.dist < v0.dist * 0.6 && e < 8, `distance ${v0.dist.toFixed(0)} -> ${v1.dist.toFixed(0)}, tapped spot moved ${e.toFixed(1)} px`);
}
{
  await reset();
  const v0 = await view();
  await touch('touchStart', [[cx - 40, cy], [cx + 40, cy]]); await sleep(60); await touch('touchEnd', []);
  await sleep(900);
  const v1 = await view();
  report('two-finger tap zooms out', v1.dist > v0.dist * 1.6, `distance ${v0.dist.toFixed(0)} -> ${v1.dist.toFixed(0)}`);
}
{
  await reset();
  const v0 = await view();
  await touch('touchStart', [[cx, cy]]); await sleep(40); await touch('touchEnd', []); await sleep(90);
  await touch('touchStart', [[cx, cy]]);
  for (let k = 1; k <= 12; k++) { await touch('touchMove', [[cx, cy + k * 10]]); await sleep(20); }
  await touch('touchEnd', []);
  await sleep(300);
  const v1 = await view();
  report('double-tap, hold, slide down: zoom in', v1.dist < v0.dist * 0.7, `distance ${v0.dist.toFixed(0)} -> ${v1.dist.toFixed(0)}`);
}
{
  await reset();
  const v0 = await view();
  await drag([[cx, cy + 100]], [[cx, cy - 20]], 4);
  const v1 = await view();
  await sleep(1200);
  const v2 = await view();
  const glide = Math.hypot(v2.x - v1.x, v2.z - v1.z), dragged = Math.hypot(v1.x - v0.x, v1.z - v0.z);
  report('flick keeps gliding, then stops', glide > 5 && glide < dragged * 6, `dragged ${dragged.toFixed(0)} m, glided ${glide.toFixed(0)} m more`);
}
{
  // Pinching at the closest zoom must not slide the map.
  await ev(`(() => { const C = __city; C.setFree(true); C.controls.stop(); C.controls.sph.set(C.controls.minDistance, 0.7, 0); C.controls.write(); return 0; })()`);
  await sleep(100);
  const v0 = await view();
  await drag([[100, 500], [200, 520]], [[40, 480], [260, 540]]);
  const v1 = await view();
  report('pinch at the zoom limit: no slide', Math.hypot(v1.x - v0.x, v1.z - v0.z) < 1, `map slid ${Math.hypot(v1.x - v0.x, v1.z - v0.z).toFixed(1)} m`);
}
console.log(`\n${results.filter(Boolean).length} of ${results.length} pass`);
ws.close();
