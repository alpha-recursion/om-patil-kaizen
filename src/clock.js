// Times and dates as the app shows them: Indian time (IST), with a 12-hour clock and AM/PM
// ("6:25 PM", never "18.25"), whatever the phone's own region and clock settings are.
const IST = 'Asia/Kolkata';
const timeFmt = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: IST });
const hourFmt = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hourCycle: 'h23', timeZone: IST });

// "6:25 PM" for a time (ms since 1970, or a Date).
export const clockAt = (t) => timeFmt.format(t).replace(/\s*([ap])\.?m\.?$/i, (_, p) => ` ${p.toUpperCase()}M`);

// A date in Indian time, e.g. dateAt(t, { day: 'numeric', month: 'short' }) -> "31 Oct".
export const dateAt = (t, opts) => new Date(t).toLocaleDateString('en-IN', { ...opts, timeZone: IST });

// The hour of the day (0-23) in Indian time.
export const hourAt = (t) => Number(hourFmt.formatToParts(t).find((p) => p.type === 'hour').value) % 24;
