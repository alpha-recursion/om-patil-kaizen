// Your own focus background (a picture, GIF or video from the gallery): kept on the phone in
// IndexedDB, since it's far too big for localStorage. One per key; Home keeps its picture here too.
const DB = 'lma-focus', STORE = 'media', KEY = 'background';

const open = () => new Promise((resolve, reject) => {
  const req = indexedDB.open(DB, 1);
  req.onupgradeneeded = () => req.result.createObjectStore(STORE);
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const run = (mode, fn) => open().then((db) => new Promise((resolve, reject) => {
  const tx = db.transaction(STORE, mode), req = fn(tx.objectStore(STORE));
  tx.oncomplete = () => resolve(req.result);
  tx.onerror = () => reject(tx.error);
}));

export const loadMedia = (key = KEY) => run('readonly', (s) => s.get(key)).catch(() => null); // a Blob, or undefined
export const saveMedia = (blob, key = KEY) => run('readwrite', (s) => s.put(blob, key));
export const clearMedia = (key = KEY) => run('readwrite', (s) => s.delete(key)).catch(() => {});
