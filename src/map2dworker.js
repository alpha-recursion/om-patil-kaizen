// The 2D map's tile worker: fetches a bundled tile (or takes an online one's bytes) and decodes it
// off the main thread (map2dtiles.js), handing back the flat paths without copying them.
import { decode, buffersOf } from './map2dtiles.js';

self.onmessage = async ({ data: { id, url, buf } }) => {
  try {
    const src = decode(buf ?? (await (await fetch(url)).arrayBuffer()));
    self.postMessage({ id, src }, buffersOf(src));
  } catch (err) {
    self.postMessage({ id, error: String(err) });
  }
};
