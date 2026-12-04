// The focus timer's phone side (FocusPlugin.java): keeps the end alarms and
// Do Not Disturb in step with the timer. Call sync(timer) after every change. In a browser it does
// nothing.
import { Capacitor, registerPlugin } from '@capacitor/core';

const Focus = registerPlugin('Focus');
export const inApp = Capacitor.isNativePlatform();
const NAMES = { focus: 'focus', short: 'short break', long: 'long break' };

// Words for the end of a period of `mode`, followed by `next` ({ mode, auto }) of `mins` minutes.
function words(mode, next, mins) {
  if (mode === 'focus') {
    return { title: 'Focus done', text: next.auto ? `Your ${mins} min ${NAMES[next.mode]} has started.` : `Time for a ${mins} min ${NAMES[next.mode]}.` };
  }
  return { title: 'Break over', text: next.auto ? `Next focus has started, ${mins} min.` : 'Ready for the next focus?' };
}

export function updateNotification(timer) {
  if (!inApp || reconciling) return;
  const mix = (() => { try { return JSON.parse(localStorage.getItem('cityexplorar:focussounds')) ?? {}; } catch { return {}; } })();
  const soundNames = [['rain', 'Rain'], ['waves', 'Waves'], ['wind', 'Wind'], ['fire', 'Fire'], ['brown', 'Brown noise'], ['chimes', 'Chimes']];
  const audible = soundNames.filter(([key]) => mix[key] > 0).map(([, name]) => name);
  const tickKind = { slow: 'clock', fast: 'clock' }[mix.tick] ?? mix.tick ?? 'cat';
  if (timer.mode === 'focus' && (mix.tick ?? 'cat') !== 'none' && (mix.tickVol ?? 0.5) > 0) audible.push('Ticking');
  Focus.notificationState({ state: {
    sessionId: timer.notificationSessionId, started: timer.started, until: timer.endsAt ?? 0,
    full: timer.s.full, left: timer.remaining, flow: timer.flowing, mode: timer.mode,
    title: timer.task || (timer.mode === 'focus' ? 'Focus time' : timer.mode === 'short' ? 'Short break' : 'Long break'),
    soundLabel: audible.length ? audible.join(' + ') : 'Quiet focus', muted: !!mix.muted,
    dnd: timer.mode === 'focus' && timer.settings.dnd, guard: timer.mode === 'focus' && timer.settings.guard,
    volumes: [...soundNames.map(([key]) => mix[key] ?? 0), ...['clock', 'interstellar', 'cat'].map(k => timer.mode === 'focus' && tickKind === k ? mix.tickVol ?? 0.5 : 0)],
  } }).catch(() => {});
}

export function sync(timer) {
  if (!inApp || reconciling) return;
  updateNotification(timer);
  const { settings } = timer;
  const focusing = timer.running && timer.mode === 'focus';
  Focus.dnd({ on: focusing && settings.dnd }).catch(() => {});
  Focus.setGuard({ until: focusing && settings.guard ? timer.endsAt : 0 }).catch(() => {});
  if (!timer.running || timer.flowing) { // a flow focus has no set end to ring at
    Focus.cancel().catch(() => {});
    return;
  }
  // This period's end and, if the next one starts by itself, the next one's too (so a break that
  // starts with the app frozen still says when it's over).
  const next = timer.following();
  const alarms = [{ at: timer.endsAt, ...words(timer.mode, next, settings[next.mode]), dndOff: timer.mode === 'focus' }];
  if (next.auto) {
    const after = { mode: next.mode === 'focus' ? 'short' : 'focus', auto: next.mode === 'focus' ? settings.autoBreak : settings.autoFocus };
    alarms.push({ at: timer.endsAt + settings[next.mode] * 60000, ...words(next.mode, after, settings[after.mode]), dndOff: next.mode === 'focus' });
  }
  Focus.schedule({ alarms, sound: { kind: settings.alarm, volume: settings.alarmVol, repeat: settings.alarmRepeat } }).catch(() => {});
}

// Time's-up sounds: [id, name]; plays one once to choose it (on the phone only).
export const ALARMS = [['fanfare', 'Fanfare'], ['bell', 'Bell'], ['birds', 'Birds'], ['digital', 'Digital'], ['wood', 'Wood'], ['kitchen', 'Kitchen'], ['phone', 'Phone default']];
export const alarmPreview = (kind, volume) => { if (inApp) Focus.alarmPreview({ kind, volume }).catch(() => {}); };

// The app is open: the time's-up notification has done its job.
export const clearNote = () => { if (inApp) Focus.clearNote().catch(() => {}); };

// ---------- app blocking (FocusGuard.java) ----------
// { enabled (the Accessibility switch is on), blocked: [package] }; null in a browser.
export const guardStatus = () => (inApp ? Focus.guard().catch(() => null) : Promise.resolve(null));
export const setBlocked = (blocked) => Focus.setGuard({ blocked }).catch(() => null);
export const installedApps = () => Focus.apps().then((r) => r.apps).catch(() => []);
export const takeEscapes = () => (inApp ? Focus.takeEscapes().then((r) => r.escapes).catch(() => []) : Promise.resolve([]));
export const openAccessibility = () => { if (inApp) Focus.openAccessibilitySettings().catch(() => {}); };

// ---------- sounds with the screen locked (FocusSound.java) ----------
export const soundStart = (volumes, until, title) => { if (inApp) Focus.soundStart({ volumes, until, title }).catch(() => {}); };
export const soundStop = (clear = false) => { if (inApp) Focus.soundStop({ clear }).catch(() => {}); };

// Read before ticking: native actions may have happened while the WebView was frozen.
export let reconciling = false;
let reconciliation;
export function reconcile(timer) {
  if (!inApp) return Promise.resolve(true);
  if (reconciliation) return reconciliation;
  reconciling = true;
  reconciliation = (async () => {
    try {
      // Until none are left. Each one once: if the phone hands the same ones back, the timer must
      // still tick.
      for (let seen = 0; ;) {
        const { actions = [] } = await Focus.notificationActions();
        const last = actions.at(-1)?.id;
        if (!(last > seen)) break;
        timer.applyNotificationActions(actions);
        await Focus.acknowledgeNotificationActions({ through: (seen = last) });
      }
      return true;
    } catch (error) { console.warn('Could not reconcile focus notification', error); return false; }
    finally { reconciling = false; reconciliation = null; }
  })();
  return reconciliation;
}

// dndAllowed: null in a browser (nothing to allow).
export const dndStatus = () => (inApp ? Focus.status().catch(() => ({ dndAllowed: false })) : Promise.resolve({ dndAllowed: null }));
export const openDndSettings = () => { if (inApp) Focus.openDndSettings().catch(() => {}); };
