// The ride sheet: one ride summed up (a sketch of the route, the numbers, the stops, areas and
// streets). The list of trips is tripspage.js. Plain DOM; all text goes in as text.
import { rideName } from './trips.js';
import { withIcon } from './icons.js';
import { clockAt, dateAt } from './clock.js';

const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};
const day = (t) => dateAt(t, { weekday: 'short', day: 'numeric', month: 'short' });
const clock = clockAt;
const kmh = (v) => `${Math.round(v * 3.6)} km/h`;
const placeName = (p) => p.near ?? p.area ?? 'Somewhere in Pune';

// The route as a little line drawing: start dot, finish dot, numbered stops. steps (optional, one
// per piece between points): 0 marks a road ridden before, drawn grey over the coloured line.
// end: where the finish dot goes, if not the last point (the turning point of a ride out and back).
export function sketch(pts, stops, steps = null, end = null) {
  const W = 360, H = 170, pad = 16;
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of pts) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
  const k = Math.min((W - 2 * pad) / (x1 - x0 || 1), (H - 2 * pad) / (z1 - z0 || 1));
  const ox = (W - (x1 - x0) * k) / 2, oz = (H - (z1 - z0) * k) / 2;
  const at = ([x, z]) => [((x - x0) * k + ox).toFixed(1), ((z - z0) * k + oz).toFixed(1)];
  const line = pts.map((p) => at(p).join(',')).join(' ');
  let old = '';
  for (let i = 0; steps && i < steps.length; i++) {
    if (steps[i] !== 0) continue;
    const run = [at(pts[i]).join(',')];
    while (steps[i] === 0) run.push(at(pts[++i]).join(','));
    old += `<polyline points="${run.join(' ')}" class="old"/>`;
  }
  const [sx, sz] = at(pts[0]), [ex, ez] = at(end ?? pts[pts.length - 1]);
  const marks = stops.map((s, i) => {
    const [x, z] = at(s.xz);
    return `<circle cx="${x}" cy="${z}" r="8" class="stop"/><text x="${x}" y="${z}">${i + 1}</text>`;
  }).join('');
  return `<svg viewBox="0 0 ${W} ${H}" class="ride-sketch" aria-hidden="true">
    <polyline points="${line}" class="halo"/><polyline points="${line}" class="path"/>${old}
    <circle cx="${sx}" cy="${sz}" r="6" class="from"/><circle cx="${ex}" cy="${ez}" r="6" class="to"/>${marks}</svg>`;
}

// Fill `body` with a ride's summary. o: { km, minutes, toWorld(lon, lat), progress(area), onMap(),
// onReplay() (or null), onShare(), onSpot(lon, lat, name), onRename(name), onDelete() }.
export function renderRide(body, ride, s, o) {
  body.innerHTML = '';
  const isWalk = (ride.kind ?? s.kind) === 'walk';
  body.appendChild(h('div', 'ride-when', `${day(ride.start)} · ${clock(ride.start)} – ${clock(ride.end)}`));
  const way = h('div', 'ride-way');
  way.append(h('b', null, placeName(s.from)), h('span', null, ' → '), h('b', null, placeName(s.to)));
  body.appendChild(way);

  // An old trip keeps its numbers but not its route (trips.js, KEEP_TRACKS).
  if (ride.pts) {
    const map = h('div', 'ride-map');
    body.appendChild(map);
    o.mountMap(map);
  } else body.appendChild(h('div', 'empty', 'The route of older trips isn’t kept, only their numbers.'));
  const actions = h('div', 'pc-actions ride-actions');
  for (const [name, label, fn] of [['map', 'Show on map', o.onMap], ['play', 'Replay', o.onReplay], ['share', 'Share', o.onShare]]) {
    if (!fn || !ride.pts) continue; // no replay while riding for real, and nothing to draw without the route
    const b = withIcon(h('button', 'pc-btn small'), name, label);
    b.onclick = fn;
    actions.appendChild(b);
  }
  if (o.onSwitchKind) {
    const sw = h('button', 'pc-btn small', isWalk ? 'Switch to Ride' : 'Switch to Walk');
    sw.onclick = () => o.onSwitchKind(isWalk ? 'ride' : 'walk');
    actions.appendChild(sw);
  }
  body.appendChild(actions);

  const grid = h('div', 'ride-stats');
  const km2 = (s.newChunks * 0.0625).toFixed(s.newChunks * 0.0625 < 10 ? 2 : 1); // chunks are 250 m square
  if (isWalk) {
    const paceSecs = s.dist > 50 ? (s.riding / (s.dist / 1000)) : 0;
    const paceM = Math.floor(paceSecs / 60), paceS = Math.floor(paceSecs % 60);
    const paceStr = paceSecs > 0 ? `${paceM}:${String(paceS).padStart(2, '0')} /km` : '–';
    const stepsVal = (ride.steps || s.steps || Math.round(s.dist / 0.65)).toLocaleString('en-IN');
    for (const [value, label] of [
      [o.km(s.dist), 'Distance'],
      [o.minutes(s.riding), 'Walking'],
      [paceStr, 'Pace'],
      [stepsVal, 'Steps'],
      [s.stops.length ? o.minutes(s.stopped) : '–', s.stops.length === 1 ? 'Stopped once' : s.stops.length ? `${s.stops.length} stops` : 'No stops'],
      [`${km2} km²`, 'New ground'],
    ]) {
      const tile = h('div', 'stat');
      tile.append(h('div', 'v', value), h('div', 'l', label));
      grid.appendChild(tile);
    }
  } else {
    for (const [value, label] of [
      [o.km(s.dist), 'Distance'],
      [o.minutes(s.riding), 'Riding'],
      [s.stops.length ? o.minutes(s.stopped) : '–', s.stops.length === 1 ? 'Stopped once' : s.stops.length ? `${s.stops.length} stops` : 'No stops'],
      [kmh(s.avg), 'Average'],
      [kmh(s.top), 'Top speed'],
      [`${km2} km²`, 'New ground'],
    ]) {
      const tile = h('div', 'stat');
      tile.append(h('div', 'v', value), h('div', 'l', label));
      grid.appendChild(tile);
    }
  }
  body.appendChild(grid);

  if (s.stops.length) {
    body.appendChild(h('div', 'group-title', 'Where you stopped'));
    s.stops.forEach((st, i) => {
      const name = st.near ?? st.street ?? st.area ?? 'Stop';
      const where = [st.street, st.area].filter((w) => w && w !== name).join(', ');
      const row = h('button', 'result');
      row.append(h('span', 'ico num', String(i + 1)));
      const text = h('span');
      text.append(h('div', 't', name), h('div', 'k', `${o.minutes(st.secs)} at ${clock(st.at)}${where ? ` · ${where}` : ''}`));
      row.appendChild(text);
      row.onclick = () => o.onSpot(st.lon, st.lat, name);
      body.appendChild(row);
    });
  }

  if (s.areas.length) {
    body.appendChild(h('div', 'group-title', s.areas.length === 1 ? 'Area' : `Areas · ${s.areas.length}`));
    const most = Math.max(...s.areas.map((a) => a.dist), 1);
    const list = h('div', 'group');
    for (const a of s.areas) {
      const row = h('div', 'bar-row');
      const head = h('div', 'bar-head');
      const p = o.progress(a.name);
      head.append(h('span', null, a.name), h('span', 'k', `${o.km(a.dist)} · ${o.minutes(a.secs)}${p ? ` · ${Math.floor(p.pct)}% ridden` : ''}`));
      const bar = h('div', 'bar');
      bar.appendChild(h('i')).style.width = `${Math.max(3, (a.dist / most) * 100)}%`;
      row.append(head, bar);
      list.appendChild(row);
    }
    body.appendChild(list);
  }

  if (s.streets.length) {
    body.appendChild(h('div', 'group-title', `Streets · ${s.streets.length}${s.newStreets ? ` · ${s.newStreets} new` : ''}`));
    const list = h('div', 'group');
    const streetRow = (st) => {
      const row = h('div', 'row slim');
      const label = h('span', 'label', st.name);
      if (st.fresh) label.appendChild(h('em', 'new', 'New'));
      row.append(label, h('span', 'k', o.km(st.dist)));
      return row;
    };
    const shown = s.streets.slice(0, 8);
    for (const st of shown) list.appendChild(streetRow(st));
    if (s.streets.length > shown.length) {
      const more = h('button', 'row slim more', `${s.streets.length - shown.length} more`);
      more.onclick = () => {
        for (const st of s.streets.slice(shown.length)) list.insertBefore(streetRow(st), more);
        more.remove();
      };
      list.appendChild(more);
    }
    body.appendChild(list);
  }

  // A name of your own; left empty, the ride is named after the time of day again.
  if (o.onRename) {
    const row = h('label', 'ride-name');
    row.append(h('span', null, 'Name'));
    const input = h('input');
    input.type = 'text';
    input.maxLength = 40;
    input.value = ride.name ?? '';
    input.placeholder = rideName({ ...ride, name: '' });
    input.onchange = () => o.onRename(input.value.trim());
    input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
    row.appendChild(input);
    body.appendChild(row);
  }

  // Deleting takes a second tap, so a slip doesn't lose a ride.
  const del = h('button', 'danger-btn ride-delete', 'Delete this ride');
  let armed = 0;
  del.onclick = () => {
    if (!armed) {
      del.textContent = 'Tap to confirm';
      del.classList.add('confirm');
      armed = setTimeout(() => { armed = 0; del.textContent = 'Delete this ride'; del.classList.remove('confirm'); }, 3000);
      return;
    }
    clearTimeout(armed);
    o.onDelete();
  };
  body.appendChild(del);
}
