// Run with Vite on 5173 and an isolated Chrome debugging target on 9401.
// Uses generated media in the isolated browser; never touches phone data.
import assert from 'node:assert/strict';
const targets = await (await fetch('http://127.0.0.1:9401/json')).json();
const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0;
const pending = new Map();
ws.addEventListener('message', e => {
  const msg = JSON.parse(e.data);
  if (msg.id) { pending.get(msg.id)?.(msg); pending.delete(msg.id); }
});
const send = async (method, params = {}) => {
  const n = ++id;
  const result = await new Promise(r => { pending.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
  if (result.error) throw Error(JSON.stringify(result.error));
  return result.result;
};
const evaluate = async expression => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw Error(JSON.stringify(r.exceptionDetails));
  return r.result.value;
};
try {
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
  await send('Page.navigate', { url: 'http://127.0.0.1:5173/' });
  for (let i = 0; i < 100; i++) {
    if (await evaluate('!!document.getElementById("btnPicture")')) break;
    await new Promise(r => setTimeout(r, 100));
  }
  await evaluate(`(async () => {
    localStorage.removeItem('cityexplorar:homePictureFrame');
    const c = document.createElement('canvas'); c.width = 800; c.height = 1200;
    const ctx = c.getContext('2d'); ctx.fillStyle = 'orange'; ctx.fillRect(0, 0, 400, 600);
    ctx.fillStyle = 'blue'; ctx.fillRect(400, 0, 400, 600);
    await (await import('/src/focus/media.js')).saveMedia(await new Promise(r => c.toBlob(r)), 'home-picture');
  })()`);
  await send('Page.reload');
  for (let i = 0; i < 100; i++) {
    if (await evaluate(`(async () => {
      if (!document.getElementById('btnPicture')) return false;
      const m = await import('/src/homepic.js'); return m.homePic.tile.classList.contains('set');
    })()`)) break;
    await new Promise(r => setTimeout(r, 100));
  }
  await evaluate(`(async () => {
    const m = await import('/src/homepic.js');
    // Use the actual profile CSS, including its grid container.
    document.getElementById('meBody')?.removeAttribute('id');
    const host = document.createElement('div'); host.id = 'meBody';
    host.style.cssText = 'position:fixed;inset:0;display:block';
    document.body.appendChild(host); host.appendChild(m.avatar());
    m.homePic.tile.click();
    await document.querySelector('.pic-stage img').decode();
  })()`);
  const geometry = () => evaluate(`(() => {
    const img = document.querySelector('.pic-stage img'), hole = document.querySelector('.pic-hole');
    const r = hole.getBoundingClientRect();
    return { width: img.getBoundingClientRect().width, transform: img.style.transform, hole: r.width, x: r.x + r.width / 2, y: r.y + r.height / 2 };
  })()`);
  const initial = await geometry();
  assert(initial.hole > 0 && initial.width >= initial.hole && !initial.transform.includes('NaN'));
  const touch = (type, points) => send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x, y })) });
  const { x, y } = initial;
  await touch('touchStart', [[1, x, y]]);
  await touch('touchMove', [[1, x, y + 25]]);
  await touch('touchEnd', []);
  assert.notEqual((await geometry()).transform, initial.transform, 'drag must reposition photo');
  await touch('touchStart', [[1, x - 35, y], [2, x + 35, y]]);
  await touch('touchMove', [[1, x - 75, y], [2, x + 75, y]]);
  await touch('touchEnd', []);
  assert((await geometry()).width > initial.width * 1.5, 'pinch must enlarge photo');
  const selected = await evaluate(`(() => {
    const image = document.querySelector('.pic-stage img').getBoundingClientRect();
    const hole = document.querySelector('.pic-hole').getBoundingClientRect();
    return [(hole.x - image.x) / image.width, (hole.y - image.y) / image.height,
      hole.width / image.width, hole.height / image.height];
  })()`);
  await evaluate(`[...document.querySelectorAll('.pic-actions button')].find(b => b.textContent === 'Done').click()`);
  const saved = await evaluate(`JSON.parse(localStorage.getItem('cityexplorar:homePictureFrame'))`);
  assert(saved.zoom > 1);
  const avatarScale = await evaluate(`parseFloat(document.querySelector('.me-pic img').style.transform.slice(6))`);
  assert(Math.abs(avatarScale - saved.zoom) < 0.00001, 'avatar must show saved zoom');
  const avatarBox = await evaluate(`(async () => {
    const img = document.querySelector('.me-pic img'); await img.decode();
    return { width: img.offsetWidth, height: img.offsetHeight, parent: img.parentElement.clientWidth };
  })()`);
  assert.equal(avatarBox.width, avatarBox.parent, 'image layout must fit avatar width before zoom');
  assert.equal(avatarBox.height, avatarBox.parent, 'image layout must fit avatar height before zoom');
  const displayed = await evaluate(`(() => {
    const img = document.querySelector('.me-pic img'), style = getComputedStyle(img);
    const box = img.getBoundingClientRect(), circle = img.parentElement.getBoundingClientRect();
    const position = style.objectPosition.split(' ').map(v => parseFloat(v) / 100);
    const scale = Math.max(box.width / img.naturalWidth, box.height / img.naturalHeight);
    const width = img.naturalWidth * scale, height = img.naturalHeight * scale;
    const left = box.x + position[0] * (box.width - width);
    const top = box.y + position[1] * (box.height - height);
    return [(circle.x - left) / width, (circle.y - top) / height, circle.width / width, circle.height / height];
  })()`);
  selected.forEach((v, i) => assert(Math.abs(v - displayed[i]) < 0.001,
    'saved avatar must display the same source-image region as the editor'));
  await evaluate(`(async () => (await import('/src/homepic.js')).homePic.tile.click())()`);
  await evaluate(`document.querySelector('.pic-stage img').decode()`);
  assert((await geometry()).width > initial.width * 1.5, 'saved crop must reopen');
  await send('Emulation.setDeviceMetricsOverride', { width: 812, height: 375, deviceScaleFactor: 1, mobile: true });
  await new Promise(r => setTimeout(r, 150));
  const landscape = await geometry();
  assert(landscape.hole > 0 && landscape.hole < 375 && !landscape.transform.includes('NaN'));
  await evaluate(`[...document.querySelectorAll('.pic-actions button')].find(b => b.textContent === 'Cancel').click()`);
  assert.deepEqual(await evaluate(`JSON.parse(localStorage.getItem('cityexplorar:homePictureFrame'))`), saved);
  console.log('PASS: valid crop without Home tile, touch drag, pinch zoom, save, live avatar zoom, reopen, landscape resize, cancel.');
} finally {
  ws.close();
}

