// Small sounds made in code (nothing to download), landing with the main moments: recording started,
// a habit done, something saved, a refusal. Taps stay silent. One switch in Settings, on by default.
const KEY = 'cityexplorar:uiSound';
let on = true;
try { on = localStorage.getItem(KEY) !== '0'; } catch {}
let ctx = null;

export const soundOn = () => on;
export function setSound(v) {
  on = v;
  try { localStorage.setItem(KEY, v ? '1' : '0'); } catch {}
}

// One soft note: a quick rise, then a fade; glides to `to` if given.
function note(freq, at, len, vol, to) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = 'sine';
  o.frequency.setValueAtTime(freq, at);
  if (to) o.frequency.exponentialRampToValueAtTime(to, at + len);
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(vol, at + 0.006);
  g.gain.exponentialRampToValueAtTime(0.0001, at + len);
  o.connect(g).connect(ctx.destination);
  o.start(at);
  o.stop(at + len + 0.02);
}

export function prepareUiSound() {
  if (!on) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  } catch {}
}

export function uiSound(kind) {
  if (!on) return;
  prepareUiSound();
  if (!ctx) return;
  const t = ctx.currentTime + 0.01;
  // Drop a missed streak beat if Android has suspended audio. Queuing it
  // would play the earlier notes together after the picture has moved on.
  if (kind.startsWith('streak')) {
    if (ctx.state !== 'running') return;
    if (kind === 'streakLight') note(392, t, 0.16, 0.055, 523.25);
    if (kind === 'streakCount') note(659.25, t, 0.20, 0.072);
    if (kind === 'streakCheck') {
      note(783.99, t, 0.30, 0.065);
      note(1046.5, t, 0.36, 0.03);
    }
    return;
  }
  if (kind === 'done') { note(880, t, 0.14, 0.07); note(1318, t + 0.07, 0.22, 0.06); } // two rising notes
  else if (kind === 'start') note(520, t, 0.12, 0.08, 780); // a short upward swoop
  else if (kind === 'pop') note(1100, t, 0.07, 0.06, 1500); // a drop of water
  else if (kind === 'no') note(240, t, 0.14, 0.07, 170); // a low dip
}
