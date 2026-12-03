// The dial's wind-up clicks (public/focuscat/audio, Pixabay licence), played with Web Audio so
// they start the moment they're asked for.
import { tickVolume } from './sounds.js';

const CLICKS = 11, WINDOW = 5, THROTTLE = 30, SLOW = 200; // FocusCat's own timings
const FILES = Array.from({ length: CLICKS }, (_, i) => `timer-wind-up-tick-${i + 1}`);
let ctx = null, idle = 0;
const bufs = {};

// Loads the clips the first time; call it from a touch (Android starts audio only after one).
export function prime() {
  if (ctx) return;
  ctx = new AudioContext();
  for (const f of FILES) {
    fetch(`focuscat/audio/${f}.mp3`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((x) => { bufs[f] = x; }).catch(() => {});
  }
}

function play(name, level) {
  prime();
  const b = bufs[name];
  if (!b) return;
  if (ctx.state === 'suspended') ctx.resume();
  const src = ctx.createBufferSource(), g = ctx.createGain();
  g.gain.value = level * Math.max(0.15, tickVolume() * 1.2);
  src.buffer = b;
  src.connect(g).connect(ctx.destination);
  src.start();
  clearTimeout(idle);
  idle = setTimeout(() => ctx.suspend(), 3000); // a silent context still costs battery
}


// One step of the dial, dir +1 or -1. Like a wind-up kitchen timer: turning slowly plays the low
// clicks, fast the high ones, and each step moves through a window of five so a long turn sounds
// like a ratchet. At most one click per 30 ms; false when this step was too soon for one.
let lastAt = 0, step = 0;
export function windClick(dir) {
  const now = performance.now(), since = now - lastAt;
  if (since < THROTTLE) return false;
  const speed = 1 - Math.min((since - THROTTLE) / (SLOW - THROTTLE), 1);
  step = (step + dir + WINDOW) % WINDOW;
  lastAt = now;
  play(`timer-wind-up-tick-${Math.round(speed * (CLICKS - WINDOW)) + step + 1}`, 0.7);
  return true;
}
