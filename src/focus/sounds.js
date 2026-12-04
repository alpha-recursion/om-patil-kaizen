// Ambient sounds for focus, made in code rather than recorded files: nothing
// to download and nothing added to the app's size. Each sound has its own volume; the mix is
// remembered. They play while the timer runs and fade out when it stops or pauses.
// On the phone the Android side makes them (FocusSound.java), so they carry on with the screen
// locked; Android allows that only from the app's foreground and with a notification, which shows
// just while they play. In a browser, Web Audio makes them here.
import { inApp, soundStart, soundStop } from './native.js';

const KEY = 'cityexplorar:focussounds';
export const SOUNDS = [
  ['rain', 'Rain'],
  ['waves', 'Waves'],
  ['wind', 'Wind'],
  ['fire', 'Fire'],
  ['brown', 'Brown noise'],
  ['chimes', 'Wind chimes'],
];

let mix;
try { mix = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { mix = {}; }
export const volume = (id) => mix[id] ?? 0;
// Clock ticking while focusing: 'none', 'cat' (FocusCat's soft tick, every second), 'clock' (a
// pendulum wall clock's tick-tock, every 0.74 s) or 'interstellar' (a sharp dry tick every 1.25 s,
// as in the film), at its own volume. Real recordings, public/sounds (CREDITS.txt there).
export const TICKS = [['none', 'None'], ['cat', 'Cat tick'], ['clock', 'Clock'], ['interstellar', 'Interstellar']];
export const tick = () => ({ slow: 'clock', fast: 'clock' })[mix.tick] ?? mix.tick ?? 'cat'; // slow/fast were the old names
export const tickVolume = () => mix.tickVol ?? 0.5;
const ticking = () => tick() !== 'none' && tickVolume() > 0 && info?.focus;
// Something is picked to play (whether muted or not).
export const audible = () => SOUNDS.some(([id]) => volume(id) > 0) || (tick() !== 'none' && tickVolume() > 0);
// One-tap mute (the focus screen and its notification): silences everything, keeps the mix.
export const muted = () => !!mix.muted;

let ctx = null, master = null, playing = false;
let info = null, nativeUntil = 0, wanted = false; // { until, title } of the period playing (phone)
const gains = {};
let chimeTimer = 0, crackleTimer = 0;

// A looped noise buffer: white, or brown (white summed and leaked, for a deep rumble).
function noise(brown) {
  const len = ctx.sampleRate * 4, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    d[i] = brown ? (last = (last + 0.02 * white) / 1.02) * 3.5 : white;
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.loop = true;
  src.start();
  return src;
}
const filter = (type, freq, q = 0.7) => {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  return f;
};
// A slow wobble added onto an AudioParam (e.g. waves rolling in, wind gusting).
const lfo = (param, rate, depth) => {
  const o = ctx.createOscillator(), a = ctx.createGain();
  o.frequency.value = rate;
  a.gain.value = depth;
  o.connect(a).connect(param);
  o.start();
};

function build() {
  ctx = new AudioContext();
  master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);
  for (const [id] of SOUNDS) {
    gains[id] = ctx.createGain();
    gains[id].gain.value = volume(id);
    gains[id].connect(master);
  }
  // Rain: bright hiss, a little uneven.
  const rainAmp = ctx.createGain();
  rainAmp.gain.value = 0.35;
  lfo(rainAmp.gain, 0.3, 0.06);
  noise(false).connect(filter('highpass', 500)).connect(filter('lowpass', 7000)).connect(rainAmp).connect(gains.rain);
  // Waves: deep noise that swells and falls every ~9 s.
  const waveAmp = ctx.createGain();
  waveAmp.gain.value = 0.5;
  lfo(waveAmp.gain, 0.11, 0.45);
  noise(true).connect(filter('lowpass', 900)).connect(waveAmp).connect(gains.waves);
  // Wind: a band of noise whose pitch drifts.
  const windBand = filter('bandpass', 600, 1.2);
  lfo(windBand.frequency, 0.07, 350);
  const windAmp = ctx.createGain();
  windAmp.gain.value = 0.6;
  lfo(windAmp.gain, 0.05, 0.3);
  noise(false).connect(windBand).connect(windAmp).connect(gains.wind);
  // Fire: a low roar, crackles added below.
  const roar = ctx.createGain();
  roar.gain.value = 0.35;
  noise(true).connect(filter('lowpass', 350)).connect(roar).connect(gains.fire);
  // Brown noise: steady and deep.
  const brownAmp = ctx.createGain();
  brownAmp.gain.value = 0.6;
  noise(true).connect(filter('lowpass', 1200)).connect(brownAmp).connect(gains.brown);
}

// Fire's crackles and the chimes are single notes, scheduled now and then while playing.
function crackle() {
  if (volume('fire') > 0) {
    const n = ctx.createBufferSource(), len = Math.round(ctx.sampleRate * 0.03);
    n.buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = n.buffer.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
    const a = ctx.createGain();
    a.gain.value = 0.3 + Math.random() * 0.7;
    n.connect(filter('highpass', 1500 + Math.random() * 2500)).connect(a).connect(gains.fire);
    n.start();
  }
  crackleTimer = setTimeout(crackle, 60 + Math.random() * 400);
}
const PENTATONIC = [523.3, 587.3, 659.3, 784, 880, 1046.5];
function chime() {
  if (volume('chimes') > 0) {
    const now = ctx.currentTime;
    for (const mult of [1, 2.76]) { // a bell: the note and a bright, quicker overtone
      const o = ctx.createOscillator(), a = ctx.createGain();
      o.frequency.value = PENTATONIC[Math.floor(Math.random() * PENTATONIC.length)] * mult;
      a.gain.setValueAtTime(0, now);
      a.gain.linearRampToValueAtTime(mult === 1 ? 0.18 : 0.05, now + 0.01);
      a.gain.exponentialRampToValueAtTime(0.0001, now + (mult === 1 ? 4 : 1.5));
      o.connect(a).connect(gains.chimes);
      o.start(now);
      o.stop(now + 4.1);
    }
  }
  chimeTimer = setTimeout(chime, 2500 + Math.random() * 5000);
}

// The six sounds' volumes, then clock, Interstellar and cat ticking (FocusSound.java reads this order).
const mixNow = () => [...SOUNDS.map(([id]) => volume(id)), ...['clock', 'interstellar', 'cat'].map((k) => (ticking() && tick() === k ? tickVolume() : 0))];

// The recorded clips, loaded once the sounds first play; until then the ticks are skipped.
const CLIPS = { tick: 'clock-tick', tock: 'clock-tock', interstellar: 'interstellar-tick', cat: 'cat-tick' };
const clips = {};
const loadClips = () => {
  for (const [k, name] of Object.entries(CLIPS)) {
    fetch(`/sounds/${name}.wav`).then((r) => r.arrayBuffer()).then((b) => ctx.decodeAudioData(b)).then((buf) => { clips[k] = buf; }).catch(() => {});
  }
};
let tickTimer = 0, tock = false;
function tickOnce() {
  if (ticking()) {
    const kind = tick() === 'interstellar' || tick() === 'cat' ? tick() : tock ? 'tock' : 'tick';
    tock = !tock;
    if (clips[kind]) {
      const src = ctx.createBufferSource(), g = ctx.createGain();
      src.buffer = clips[kind];
      g.gain.value = tickVolume();
      src.connect(g).connect(master);
      src.start();
    }
  }
  tickTimer = setTimeout(tickOnce, { interstellar: 1250, cat: 1000 }[tick()] ?? 740);
}

// Play (fade in) or stop (fade out). i: { until, title } of the running period (for the phone).
// Call from a tap the first time: browsers start audio only then.
export function play(on, i) {
  const active = on;
  const was = info?.focus;
  info = i ?? info;
  wanted = on;
  const any = SOUNDS.some(([id]) => volume(id) > 0) || ticking();
  on = on && any && !mix.muted;
  if (inApp) {
    if (on && (!playing || info.until !== nativeUntil || info.focus !== was)) soundStart(mixNow(), (nativeUntil = info.until), info.title);
    else if (!on && playing) soundStop(active && !mix.muted); // muted: keep the mix for an unmute from the notification
    playing = on;
    return;
  }
  if (on === playing) return;
  playing = on;
  if (on) {
    if (!ctx) {
      build();
      loadClips();
    }
    ctx.resume();
    crackle();
    chime();
    tickOnce();
  } else {
    clearTimeout(crackleTimer);
    clearTimeout(chimeTimer);
    clearTimeout(tickTimer);
  }
  if (!ctx) return;
  const now = ctx.currentTime;
  master.gain.cancelScheduledValues(now);
  master.gain.setValueAtTime(master.gain.value, now);
  master.gain.linearRampToValueAtTime(on ? 1 : 0, now + (on ? 2 : 1));
  if (!on) setTimeout(() => { if (!playing) ctx.suspend(); }, 1100); // a silent context still costs battery
}

export function setMuted(m) {
  mix.muted = m;
  try { localStorage.setItem(KEY, JSON.stringify(mix)); } catch {}
  play(wanted);
}

// id: one of SOUNDS, or 'tick' ('none' | 'cat' | 'clock' | 'interstellar') or 'tickVol'.
export function setVolume(id, v) {
  mix[id] = v;
  try { localStorage.setItem(KEY, JSON.stringify(mix)); } catch {}
  if (inApp) {
    if (playing) soundStart(mixNow(), nativeUntil, info.title); // the new mix
    return;
  }
  if (gains[id]) gains[id].gain.setTargetAtTime(v, ctx.currentTime, 0.1);
}
