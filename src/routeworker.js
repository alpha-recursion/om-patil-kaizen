// Builds and searches the road graph off the main thread (see Router in route.js). The first
// message loads and builds it and sends back the arrays the main thread reads every frame; every
// later one runs a Graph method ({ id, op, args }) and answers { id, result } or { id, error }.
//
// Walks are laid onto a second graph: Pune's roads with the footpaths added after them (foot.bin,
// tools/build-foot.mjs), built the first time a walk asks. Road pieces keep their numbers in it.
import { Graph } from './route.js';

let graph = null, footUrls = null, roads = null, toWorld = null;

onmessage = async ({ data }) => {
  if (data.init) {
    try {
      const { info: infoUrl, bin, proj: { ox, oy, T }, foot } = data.init;
      footUrls = foot;
      toWorld = (tx, ty) => [(tx - ox) * T, (ty - oy) * T]; // Projection.toWorld
      const [info, buf] = await Promise.all([
        fetch(infoUrl).then((r) => r.json()),
        fetch(bin).then((r) => r.arrayBuffer()),
      ]);
      graph = new Graph(info, buf, toWorld);
      roads = { info, buf };
      const shared = graph.shared(true);
      const transfer = [shared.x, shared.z, shared.ends, shared.flags, shared.halfW, shared.segs.start, shared.segs.items].map((a) => a.buffer);
      postMessage({ graph: shared }, transfer);
    } catch (err) {
      postMessage({ failed: String(err?.stack ?? err) });
    }
    return;
  }
  const { id, op, args } = data;
  try {
    if (op === 'matchTrack' && args[3]) {
      const g = await loadFoot().catch((err) => {
        console.warn('footpaths unavailable, using the roads', err);
        return graph;
      });
      postMessage({ id, result: g.matchTrack(...args) });
      return;
    }
    postMessage({ id, result: graph[op](...args) });
  } catch (err) {
    postMessage({ id, error: String(err?.stack ?? err) });
  }
};

let footLoading = null;
function loadFoot() {
  footLoading ??= Promise.all([
    fetch(footUrls.info).then((r) => r.json()),
    fetch(footUrls.bin).then((r) => r.arrayBuffer()),
  ]).then(([foot, add]) => {
    const { info, buf } = roads, N = info.nodes, E = info.edges;
    const all = new Uint8Array((N + foot.nodes) * 8 + (E + foot.edges) * 9);
    const road = new Uint8Array(buf), extra = new Uint8Array(add);
    all.set(road.subarray(0, N * 8));
    all.set(extra.subarray(0, foot.nodes * 8), N * 8);
    let at = (N + foot.nodes) * 8;
    all.set(road.subarray(N * 8, N * 8 + E * 8), at);
    all.set(extra.subarray(foot.nodes * 8), at + E * 8);
    at += (E + foot.edges) * 8;
    all.set(road.subarray(N * 8 + E * 8), at);
    all.fill(info.classes.length, at + E); // the footpaths' class
    return new Graph({ ...info, nodes: N + foot.nodes, edges: E + foot.edges, classes: [...info.classes, 'path'] }, all.buffer, toWorld);
  });
  return footLoading;
}
