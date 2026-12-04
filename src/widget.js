// The month widgets on the home screen (MonthWidget.java) get the month's good days from here; they
// move today on by themselves after midnight. The same card can sit on the lock screen.
import { Capacitor, registerPlugin } from '@capacitor/core';

const Widget = registerPlugin('Widget');
const inApp = Capacitor.isNativePlatform();
let sent = '';

// m: { ym, good: [day numbers], prevGood: [last month's], start: first day logged, yearGood: [days since start] }
export function monthWidget(m) {
  const s = JSON.stringify(m);
  if (!inApp || s === sent) return;
  sent = s;
  Widget.month(m).catch(() => { sent = ''; });
}

// The month card on the lock screen: on or off, and whether it is on (null outside the app).
export const lockMonth = (on) => (inApp ? Widget.lock({ on }).then((r) => r.on) : Promise.resolve(null));
export const lockMonthOn = () => (inApp ? Widget.lockState().then((r) => r.on).catch(() => null) : Promise.resolve(null));
