// The heart check: fingertip resting on the camera, readings kept and explained.
import { openCamera, covered } from './camera.js';
import { analyse, live, wave, HZ } from './pulse.js';
import { explain } from './insight.js';
import { keepAwake, buzz } from '../native.js';

const KEY = 'cityexplorar:heart', MIN_SECS = 30, MAX_SECS = 60, SETTLE_MS = 2000, LIFT_MS = 1000;
const HOW = 'Lay the phone flat, camera up. Rest your fingertip on the camera and flash without pressing.';
const buzzes = (n, ms = 80) => { for (let i = 0; i < n; i++) setTimeout(() => buzz(ms), i * 250); };

export function readings() {
  try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
}
export const saveReadings = (list) => localStorage.setItem(KEY, JSON.stringify(list));

const h = (tag, cls, text) => Object.assign(document.createElement(tag), cls ? { className: cls } : {}, text != null ? { textContent: text } : {});

let stopRun = null;

// One check in the #heart sheet. morning: taken right after waking. context(): { walkedKm } yesterday.
export async function heartCheck({ morning, context }) {
  stopRun?.();
  const $ = (id) => document.getElementById(id);
  const el = $('heart'), bpmEl = $('heartBpm'), msg = $('heartMsg'), bar = $('heartBar'), again = $('heartAgain'),
    canvas = $('heartWave'), signal = $('heartSignal'), result = $('heartResult');
  const say = (text) => { if (msg.textContent !== text) msg.textContent = text; };
  let cam = null, samples = [], coverAt = 0, liftAt = 0, frames = 0, weak = 0, tip = '', blink = 0, waiting = true;
  again.hidden = true;
  canvas.hidden = false;
  result.replaceChildren();
  signal.textContent = '';
  bpmEl.textContent = '--';
  bar.style.width = '0';
  say('Starting the camera…');

  const finish = (text) => {
    clearInterval(blink);
    cam?.stop();
    cam = null;
    stopRun = null;
    keepAwake(false);
    document.removeEventListener('visibilitychange', onHide);
    signal.textContent = '';
    say(text ?? '');
    again.hidden = false;
  };
  const onHide = () => document.hidden && finish('Stopped: the app went to the background.');
  stopRun = finish;
  again.onclick = () => heartCheck({ morning, context });
  document.addEventListener('visibilitychange', onHide);
  keepAwake(true);

  const restart = () => {
    samples = [];
    coverAt = 0;
    bpmEl.textContent = '--';
    bar.style.width = '0';
    signal.textContent = '';
  };
  // The flash blinks while waiting for a finger, so it shows with the screen face down.
  const wait = () => {
    waiting = true;
    say(`${HOW} The flash blinks until it finds your finger.${tip}`);
    if (!cam?.torch) return;
    let on = true;
    blink = setInterval(() => cam?.light((on = !on)), 500);
  };
  const onFrame = (f) => {
    if (el.hidden) return finish();
    if (f.t - (samples.at(-1)?.t ?? f.t) > LIFT_MS) restart();
    if (!covered(f)) {
      if (waiting) return;
      liftAt ||= f.t;
      if (f.t - liftAt < LIFT_MS) return;
      restart();
      buzz(400);
      return wait();
    }
    if (waiting) {
      waiting = false;
      clearInterval(blink);
      cam.light(true);
      buzz(60);
    }
    liftAt = 0;
    coverAt ||= f.t;
    if (f.t - coverAt < SETTLE_MS) return say(`Hold still…${tip}`);
    samples.push(f);
    const secs = (f.t - samples[0].t) / 1000;
    bar.style.width = `${Math.min(100, (secs / MAX_SECS) * 100)}%`;
    say(`Keep still and breathe normally · ${Math.floor(secs)} s${tip}`);
    draw(canvas, samples.slice(-HZ * 5));
    if (++frames % HZ) return;
    const now = live(samples.slice(-HZ * 8));
    bpmEl.textContent = now.bpm ?? '--';
    weak = secs > 5 && now.share < 0.7 ? weak + 1 : 0;
    if (weak % 5 === 1) buzzes(2);
    if (secs > 5) signal.textContent = now.share >= 0.9 ? 'Signal strong · no need to press'
      : now.share >= 0.7 ? 'Signal good · keep this light touch' : 'Signal weak · touch lighter and keep still';
    const r = secs >= MIN_SECS && analyse(samples);
    if (secs >= MAX_SECS || (r.quality === 'good' && r.rmssd != null)) save(r || analyse(samples));
  };

  const save = (r) => {
    if (r.error) {
      buzz(600);
      return finish("Couldn't find a steady pulse. Rest your fingertip lightly and keep still, then try again.");
    }
    const reading = { t: Date.now(), bpm: r.bpm, rmssd: r.rmssd, quality: r.quality, torch: cam.torch, morning };
    saveReadings([...readings(), reading]);
    bpmEl.textContent = r.bpm;
    finish();
    buzzes(3);
    canvas.hidden = true;
    renderResult(result, reading, readings(), context?.());
  };

  try {
    cam = await openCamera(onFrame);
  } catch (err) {
    return finish(err?.name === 'NotAllowedError'
      ? 'Kaizen needs the camera for this. Allow it in Android settings, then try again.'
      : "The camera didn't start. Close any app using it and try again.");
  }
  if (stopRun !== finish) return cam.stop();
  if (!cam.torch) tip = " The flash didn't switch on, so readings may be poor.";
  wait();
}

function draw(canvas, samples) {
  const ctx = canvas.getContext('2d'), { width: w, height: hh } = canvas;
  ctx.clearRect(0, 0, w, hh);
  if (samples.length < HZ) return;
  const y = wave(samples), lo = Math.min(...y), span = Math.max(...y) - lo || 1;
  ctx.beginPath();
  y.forEach((v, i) => ctx.lineTo((i / (y.length - 1)) * w, hh - 6 - ((v - lo) / span) * (hh - 12)));
  ctx.strokeStyle = getComputedStyle(canvas).color;
  ctx.lineWidth = 3;
  ctx.stroke();
}

const BAND = { low: 'below the usual 60–100', fit: 'fit range (50–60)', typical: 'typical range (60–100)', high: 'high for resting (over 100)' };
const VS = { below: 'below', within: 'within', above: 'above' };

// What one reading means, in words: a headline, heart rate on a 40–120 scale, HRV against your normal.
export function renderResult(box, r, list, context = {}) {
  const e = explain(r, list);
  box.replaceChildren(h('div', 'heart-head', e.headline));

  const scale = h('div', 'hr-scale');
  scale.appendChild(h('i', 'hr-dot')).style.left = `${Math.min(100, Math.max(0, ((r.bpm - 40) / 80) * 100))}%`;
  const ticks = h('div', 'hr-ticks');
  for (const v of [40, 60, 100, 120]) ticks.appendChild(h('span', null, v)).style.left = `${((v - 40) / 80) * 100}%`;
  // What the scale's parts mean, under them: very low, fit, typical, high (bpm at rest).
  const key = h('div', 'hr-key');
  for (const [name, from, to] of [['Low', 40, 50], ['Fit', 50, 60], ['Typical', 60, 100], ['High', 100, 120]]) {
    const k = key.appendChild(h('span', `hr-${name.toLowerCase()}`, name));
    k.style.left = `${((from - 40) / 80) * 100}%`;
    k.style.width = `${((to - from) / 80) * 100}%`;
  }
  box.append(scale, ticks, key);
  const usual = (n, unit) => (n.lo != null ? `, your usual ${n.lo}–${n.hi} ${unit}` : '');
  box.appendChild(h('p', 'heart-line', `Heart rate ${r.bpm} bpm: ${BAND[e.band]}${e.hr ? ` · ${VS[e.hr]} your usual` : ''}${usual(e.hrN, 'bpm')}.`));
  if (r.rmssd != null) box.appendChild(h('p', 'heart-line', e.hrv
    ? `HRV ${r.rmssd} ms: ${VS[e.hrv]} your usual${usual(e.hrvN, 'ms')}. Higher than your usual means rested.`
    : `HRV ${r.rmssd} ms. HRV has no single good number; it's judged against your own usual once that's learned.`));
  if (context.walkedKm != null) box.appendChild(h('p', 'heart-line', `Yesterday you walked ${context.walkedKm.toFixed(1)} km.`));
  box.appendChild(h('p', 'heart-tip', e.tip));
  if (e.doctor) box.appendChild(h('p', 'heart-tip', 'If your resting pulse is often like this, especially with dizziness or breathlessness, see a doctor.'));
}
