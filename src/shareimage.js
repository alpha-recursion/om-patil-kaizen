import { routeParts } from './ridegeometry.js';
// A ride as a picture to send to friends: the route drawn on paper, the numbers and the
// areas. Drawn on a canvas, entirely offline. Resolves to a PNG blob.
import { rideName } from './trips.js';
import { dateAt } from './clock.js';

const W = 1080, H = 1350;
const INK = '#1f2a37', INK2 = '#5b6573', INK3 = '#8b939e', ACCENT = '#ff7a45', PAPER = '#fbf8f1', CARD = '#f3f1ec';
const FONT = '"Google Sans Flex", "Segoe UI", system-ui, sans-serif'; // the app's font (index.html)

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fill();
}

// o: { km(m), minutes(s), toWorld(lon, lat) }
export function rideImage(ride, s, o) {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  g.fillStyle = PAPER;
  g.fillRect(0, 0, W, H);

  g.fillStyle = INK;
  g.font = `700 64px ${FONT}`;
  g.fillText(rideName(ride), 72, 130);
  g.fillStyle = INK3;
  g.font = `700 34px ${FONT}`;
  const when = new Date(ride.start);
  g.fillText(`${dateAt(when, { weekday: 'long', day: 'numeric', month: 'long' })} · Pune`, 72, 185);
  g.fillStyle = INK2;
  g.font = `700 36px ${FONT}`;
  const way = `${s.from.near ?? s.from.area ?? 'Start'}  →  ${s.to.near ?? s.to.area ?? 'Finish'}`;
  g.fillText(way.length > 46 ? `${way.slice(0, 45)}…` : way, 72, 240);

  // The route, fitted into a card.
  const box = { x: 72, y: 280, w: W - 144, h: 560 };
  g.fillStyle = CARD;
  roundRect(g, box.x, box.y, box.w, box.h, 40);
  const parts = routeParts(ride).map(p => p.line.map(([lon,lat]) => o.toWorld(lon,lat)));
  const pts = parts.flat();
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (const [x, z] of pts) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
  const pad = 70, k = Math.min((box.w - 2 * pad) / (x1 - x0 || 1), (box.h - 2 * pad) / (z1 - z0 || 1));
  const ox = box.x + (box.w - (x1 - x0) * k) / 2, oz = box.y + (box.h - (z1 - z0) * k) / 2;
  const at = ([x, z]) => [(x - x0) * k + ox, (z - z0) * k + oz];
  g.lineJoin = g.lineCap = 'round';
  for (const [w, col] of [[22, '#ffffff'], [11, ACCENT]]) {
    g.strokeStyle = col;
    g.lineWidth = w;
    g.beginPath();
    for (const part of parts) part.forEach((p, i) => (i ? g.lineTo(...at(p)) : g.moveTo(...at(p))));
    g.stroke();
  }
  const dot = (p, r, fill, label) => {
    const [x, y] = at(p);
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(x, y, r + 6, 0, Math.PI * 2); g.fill();
    g.fillStyle = fill;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    if (label) {
      g.fillStyle = '#fff';
      g.font = `700 ${r}px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(label, x, y + 1);
      g.textAlign = 'left';
      g.textBaseline = 'alphabetic';
    }
  };
  s.stops.forEach((st, i) => dot(o.toWorld(st.lon, st.lat), 22, INK, String(i + 1)));
  dot(pts[0], 16, '#2f9e8f');
  dot(pts[pts.length - 1], 16, INK);

  // The numbers.
  const stats = [[o.km(s.dist), 'distance'], [o.minutes(s.riding), 'riding'], [`${Math.round(s.avg * 3.6)} km/h`, 'average'],
    [String(s.stops.length), s.stops.length === 1 ? 'stop' : 'stops'], [String(s.streets.length), 'streets'], [String(s.areas.length), s.areas.length === 1 ? 'area' : 'areas']];
  const cw = (W - 144 - 2 * 24) / 3;
  stats.forEach(([v, l], i) => {
    const x = 72 + (i % 3) * (cw + 24), y = 880 + Math.floor(i / 3) * 150;
    g.fillStyle = CARD;
    roundRect(g, x, y, cw, 126, 28);
    g.fillStyle = INK;
    g.font = `700 50px ${FONT}`;
    g.fillText(v, x + 28, y + 66);
    g.fillStyle = INK3;
    g.font = `700 28px ${FONT}`;
    g.fillText(l, x + 28, y + 104);
  });

  // The areas ridden through.
  g.font = `700 32px ${FONT}`;
  g.fillStyle = INK2;
  const line = s.areas.map((a) => a.name).join(' · ');
  g.fillText(line.length > 52 ? `${line.slice(0, 51)}…` : line, 72, 1215);
  g.fillStyle = ACCENT;
  g.font = `700 34px ${FONT}`;
  g.fillText('Kaizen', 72, 1285);
  return new Promise((done) => c.toBlob(done, 'image/png'));
}
