// The Android app's phone features (RidePlugin.java), with browser stand-ins where there are any:
// the GPS position (kept coming in the background by a foreground service, only while setRideState
// says a recording is on), keeping the screen on, the screen's refresh rate and touch buzzes.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { uiSound } from './uisound.js';

const Ride = registerPlugin('Ride');

export const inApp = Capacitor.isNativePlatform();
// A file made here (a backup) to the phone's share sheet (RidePlugin.shareFile).
export const shareFile = (name, text, title) => Ride.shareFile({ name, text, title });

// Trips recorded by themselves (AutoRide.java): { trips: [{ id, fixes }], background (allowed all the time) }.
export const autoTrips = () => (inApp ? Ride.autoTrips() : Promise.resolve({ trips: [], background: false }));
export const deleteAutoTrip = (id) => { if (inApp) Ride.deleteAutoTrip({ id }).catch(() => {}); };
// The trip on now (or ended within half an hour) handed to the ride you start: its readings' text.
export const takeAutoTrip = () => (inApp ? Ride.takeAutoTrip().then((o) => o.fixes).catch(() => '') : Promise.resolve(''));
// A ride the app was closed during: { fixes (readings the phone kept writing), on (still recording) }.
export const rideSnapshot = () => inApp ? Ride.liveRide({ snapshot: true }) : Promise.resolve({ fixes: '' });
export const liveRide = () => (inApp ? Ride.liveRide().catch(() => ({ fixes: '', on: false })) : Promise.resolve({ fixes: '', on: false }));
export const askBackground =() => (inApp ? Ride.askBackground().catch(() => {}) : Promise.resolve());

// Calls onFix({ lat, lon, accuracy, speed, heading, time }) for each position (time: when it was
// taken, ms since 1970); onError('denied' | 'unavailable'). Returns a function that stops watching.
export function watchPosition(onFix, onError) {
  if (inApp) {
    const handle = Ride.addListener('position', onFix);
    Ride.startLocation().catch((err) => onError(err?.code === 'DENIED' ? 'denied' : 'unavailable'));
    return () => {
      handle.then((h) => h.remove());
      Ride.stopLocation().catch(() => {});
    };
  }
  if (!navigator.geolocation) {
    onError('unavailable');
    return () => {};
  }
  const id = navigator.geolocation.watchPosition(
    (p) => onFix({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy, speed: p.coords.speed, heading: p.coords.heading, time: p.timestamp }),
    (err) => onError(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'),
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
  );
  return () => navigator.geolocation.clearWatch(id);
}

export function buzz(ms = 60) {
  if (inApp) Ride.vibrate({ ms }).catch(() => {});
  else navigator.vibrate?.(ms);
}
// The feel of a touch: 'tick' (something moved or was picked), 'click' (a main action), 'done'
// (it worked: a double click), 'no' (it didn't).
export function feel(kind = 'click') {
  if (kind === 'done' || kind === 'no') uiSound(kind);
  if (inApp) Ride.vibrate({ kind }).catch(() => {});
  else navigator.vibrate?.(kind === 'done' ? [12, 60, 12] : kind === 'no' ? 30 : kind === 'tick' ? 5 : 12);
}

// The ride being recorded, shown in the Android notification, which is there only for it:
// state 'off' | 'recording' | 'paused'.
// held: paused by hand, not just standing still.
export function setRideState(state, text, kind = 'ride', held = false) {
  if (inApp) Ride.rideState({ state, text, kind, held }).catch(() => {});
}
// The notification's Pause/Resume and Finish buttons: cb('pause' | 'finish', time tapped in ms).
export function onRideAction(cb) {
  if (inApp) Ride.addListener('rideAction', (e) => cb(e.action, e.time ?? Date.now()));
}

// The screen's refresh: fast (120 Hz on the 9R) on the pages, 60 Hz while the map shows.
let fastScreen = false;
export function screenRate(fast) {
  if (!inApp || fast === fastScreen) return;
  fastScreen = fast;
  Ride.screenRate({ fast }).catch(() => {});
}

let lock = null;
export function keepAwake(on) {
  if (inApp) return void Ride.keepAwake({ on }).catch(() => {});
  if (on && !lock) navigator.wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => {});
  if (!on && lock) { lock.release().catch(() => {}); lock = null; }
}
