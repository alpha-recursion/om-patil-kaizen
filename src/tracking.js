// Recording a ride or walk, by choice: the map's bottom card (This week with Record a ride and
// Record a walk; while recording, km, time and km/h with Finish and Pause), a reminder when you
// ride off in GPS mode without recording, and the same state in the phone's notification (with its
// own Pause and Finish). The ride itself (points, pauses, standing-still pauses) is the Recorder's
// (trips.js).
import { setRideState, onRideAction, buzz } from './native.js';
import { uiSound } from './uisound.js';
import { pausedMs } from './trips.js';

const REMIND_M = 400; // metres ridden in GPS mode without recording before the reminder
const NOTE_EVERY = 15000; // ms between notification text updates
const WEEK_EVERY = 30000; // ms between looks at this week's rides

const $ = (id) => document.getElementById(id);
const setText = (el, s) => { if (el.textContent !== s) el.textContent = s; };
const clock = (secs) => {
  const s = Math.floor(secs), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
};

export class Tracking {
  // recorder: trips.js Recorder. o: { needGps(), explored() -> chunks uncovered, finish() -> called
  // to end the ride, started(kind), week() -> { km, sub, fresh } (this week's rides), speed() ->
  // km/h or null, km(m), minutes(s), toast(text) }.
  constructor(recorder, o) {
    this.rec = recorder;
    this.o = o;
    this.card = $('mapCard');
    this.remind = $('remindRec');
    this.noteAt = 0;
    this.noteState = null;
    this.weekAt = 0;
    this.moved = 0; // metres ridden in GPS mode since it started (or since the reminder), unrecorded
    this.lastFix = null;
    this.reminded = false;
    recorder.onState = () => this.render(true);
    $('mcMain').onclick = () => (this.rec.recording ? this.finish() : this.start('ride'));
    $('mcAlt').onclick = () => (this.rec.recording ? this.togglePause() : this.start('walk'));
    $('remindWalk').onclick = () => { this.remind.hidden = true; this.start('walk'); };
    $('remindRide').onclick = () => { this.remind.hidden = true; this.start('ride'); };
    $('remindNo').onclick = () => { this.remind.hidden = true; };
    onRideAction((a, at) => (a === 'pause' ? this.togglePause(at) : this.finish()));
    this.render(true);
  }

  gpsStopped() {
    this.remind.hidden = true;
  }

  // Each GPS reading. inGps: GPS mode is on. Riding off without recording gets one reminder.
  onFix(f, inGps) {
    if (!inGps || this.rec.recording || this.reminded) return;
    const p = this.lastFix;
    this.lastFix = f;
    if (!p || !(f.accuracy <= 50)) return;
    const step = Math.hypot(f.x - p.x, f.z - p.z);
    if (step < 200) this.moved += step; // a jump is a fix settling, not a ride
    if (this.moved > REMIND_M) {
      this.reminded = true;
      this.remind.hidden = false;
      buzz(60);
    }
  }

  start(kind = 'ride') {
    if (this.rec.recording) return;
    this.remind.hidden = true;
    this.o.needGps();
    this.rec.start(this.o.explored(), kind);
    this.o.started?.(kind);
    uiSound('start');
    this.o.toast(kind === 'walk' ? 'Recording your walk' : 'Recording your ride');
  }

  // at: when it was tapped (the notification's button can reach a frozen page much later).
  togglePause(at = Date.now()) {
    if (!this.rec.recording) return;
    if (this.rec.paused) this.rec.resume(at);
    else this.rec.pause('user', at);
    buzz(30);
  }

  finish() {
    if (!this.rec.recording) return;
    this.o.finish();
  }

  // GPS mode has started: measure from here for the reminder.
  gpsStarted() {
    this.moved = 0;
    this.lastFix = null;
    this.reminded = false;
  }

  // Refresh the card and the notification (fresh: the state just changed).
  render(fresh = false) {
    const r = this.rec.ride, state = this.rec.state;
    const isWalk = (this.rec.kind || 'ride') === 'walk', on = state !== 'off';
    const now = Date.now(), held = this.rec.paused === 'user' ? now - this.rec.pausedAt.t : 0;
    const secs = r ? Math.max(0, (now - r.start - pausedMs(r, now) - held) / 1000) : 0;
    const label = state === 'paused'
      ? (this.rec.paused === 'auto' ? 'Paused · standing still' : 'Paused')
      : `Recording ${isWalk ? 'walk' : 'ride'}`;
    this.card.classList.toggle('rec', on);
    this.card.classList.toggle('paused', state === 'paused');
    this.card.setAttribute('aria-label', on ? label : 'This week');
    if (on) {
      setText($('mcState'), label);
      setText($('mcDist'), ((r?.dist ?? 0) / 1000).toFixed(1));
      setText($('mcTime'), clock(secs));
      const v = state === 'recording' ? this.o.speed() : null;
      setText($('mcSpeed'), v == null ? '–' : String(Math.round(v)));
      setText($('mcPeekRec'), ` · ${((r?.dist ?? 0) / 1000).toFixed(1)} km · ${clock(secs)}`);
      setText($('mcMain'), 'Finish');
      setText($('mcAlt'), this.rec.paused === 'user' ? 'Resume' : 'Pause');
    } else {
      if (fresh || now - this.weekAt > WEEK_EVERY) {
        this.weekAt = now;
        const w = this.o.week();
        setText($('mcKm'), w.km);
        setText($('mcPeekWeek'), ` · ${w.km}`);
        const sub = $('mcSub');
        sub.textContent = w.sub;
        if (w.fresh) sub.append(' · ', Object.assign(document.createElement('span'), { textContent: w.fresh }));
      }
      setText($('mcMain'), 'Record a ride');
      setText($('mcAlt'), 'Record a walk');
    }
    const line = r ? `${this.o.km(r.dist)} · ${this.o.minutes(secs)}` : '';
    if (fresh || state !== this.noteState || now - this.noteAt > NOTE_EVERY) {
      this.noteAt = now;
      this.noteState = state;
      setRideState(state, `${label} · ${line}`, isWalk ? 'walk' : 'ride', this.rec.paused === 'user');
    }
  }
}
