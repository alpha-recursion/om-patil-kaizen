// Backup and restore (Settings → Backup): everything the app keeps in this phone's storage, as one
// file you can save off the phone and load back. Your picture and the phone's own step history are
// kept elsewhere and aren't in it.
import { inApp, shareFile } from './native.js';

const PREFIX = 'cityexplorar:', SKIP = new Set(['cityexplorar:homeSnap']);

export async function saveBackup() {
  const keys = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k.startsWith(PREFIX) && !SKIP.has(k)) keys[k] = localStorage.getItem(k);
  }
  const name = `kaizen-backup-${new Date().toLocaleDateString('en-CA')}.json`;
  const text = JSON.stringify({ app: 'kaizen', version: 1, saved: new Date().toISOString(), keys });
  if (inApp) return shareFile(name, text, 'Kaizen backup');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
}

// Reads a backup file. -> { saved, count, apply() } or throws with a message to show.
export async function readBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error('That file isn’t a Kaizen backup.'); }
  if (data?.app !== 'kaizen' || typeof data.keys !== 'object') throw new Error('That file isn’t a Kaizen backup.');
  const keys = Object.entries(data.keys).filter(([k, v]) => k.startsWith(PREFIX) && typeof v === 'string');
  return {
    saved: new Date(data.saved),
    count: keys.length,
    // Replaces this phone's data with the file's, then starts the app again.
    apply() {
      for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k);
      for (const [k, v] of keys) localStorage.setItem(k, v);
      location.reload();
    },
  };
}
