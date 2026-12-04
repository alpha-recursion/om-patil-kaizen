// The app's icons: one line style (24 px box, 2 px round strokes, drawn by the `svg` rule in
// index.html), used instead of emoji so every icon matches. icon(name) gives the SVG markup;
// iconOf(value) also understands the emoji older versions saved with recent searches and places.
const P = {
  directions: '<path d="M3 11 21 3l-8 18-2-8z"/>',
  heart: '<path d="M12 20s-8-4.6-9-10a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-1 5.4-9 10-9 10z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  area: '<path d="M3 21V10l5-4 5 4v11"/><path d="M13 21v-7h8v7M3 21h18M8 21v-4"/>',
  street: '<path d="M8 3 5 21M16 3l3 18M12 4v2.5M12 10.5v3M12 17.5V20"/>',
  cafe: '<path d="M4 8h12v6a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v2M12 3v2"/>',
  food: '<path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 21V3c-2 1.5-3 4-3 7h3"/>',
  hospital: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M12 8v8M8 12h8"/>',
  bus: '<rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 11h14M8 18v3M16 18v3M8.5 14.5h.01M15.5 14.5h.01"/>',
  bank: '<path d="m3 9 9-5 9 5M5 9v9M10 9v9M14 9v9M19 9v9M3 21h18"/>',
  temple: '<path d="M12 2v3M8 9l4-4 4 4M6 21V12l6-3 6 3v9M4 21h16M10 21v-4h4v4"/>',
  park: '<path d="M12 22v-7M12 15a5 5 0 0 0 5-5 5 5 0 0 0-2-4 3 3 0 0 0-6 0 5 5 0 0 0-2 4 5 5 0 0 0 5 5z"/>',
  school: '<path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11v5c3 2 9 2 12 0v-5M22 9v6"/>',
  water: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
  plane: '<path d="M10.5 4.5a1.5 1.5 0 0 1 3 0V9l7 4v2l-7-2v4l2 1.5V20L12 19l-3.5 1v-1.5l2-1.5v-4l-7 2v-2l7-4z"/>',
  shop: '<path d="M5 8h14l-1 13H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  fuel: '<path d="M4 21V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v16M3 21h12M4 10h10M14 8l3 3v6a1.5 1.5 0 0 0 3 0V9l-3-3"/>',
  atm: '<rect x="3" y="6" width="18" height="12" rx="2"/><path d="M3 10h18M7 15h3"/>',
  pharmacy: '<rect x="3" y="9" width="18" height="6" rx="3" transform="rotate(-45 12 12)"/><path d="m9.5 9.5 5 5"/>',
  parking: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M10 16V8h3a2.5 2.5 0 0 1 0 5h-3"/>',
  ev: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  bike: '<circle cx="5.5" cy="17" r="3"/><circle cx="18.5" cy="17" r="3"/><path d="M5.5 17 9 10h5l4.5 7M14 10l-2-4H9M12 17l2-7"/>',
  home: '<path d="M3 11 12 4l9 7"/><path d="M5 10v10h14V10M10 20v-5h4v5"/>',
  work: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/>',
  star: '<path d="m12 3 2.7 5.6 6.1.8-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1-4.4-4.3 6.1-.8z"/>',
  starOn: '<path d="m12 3 2.7 5.6 6.1.8-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1-4.4-4.3 6.1-.8z" fill="currentColor"/>',
  repeat: '<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>',
  sound: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/>',
  soundOff: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="m16 9 5 6M21 9l-5 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  pause: '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/>',
  heritage: '<path d="M4 21V9h3V6h3v3h4V6h3v3h3v12M2 21h20M10 21v-5a2 2 0 0 1 4 0v5"/>',
  hill: '<path d="m2 20 7-12 4 6 3-4 6 10z"/><path d="m7.5 10.5 1.5 1.5 1.5-1.5"/>',
  museum: '<path d="m3 9 9-6 9 6M5 9v9M9 9v9M15 9v9M19 9v9M3 21h18M3 18h18"/>',
  map: '<path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15M15 6v15"/>',
  play: '<path d="M7 4v16l13-8z"/>',
  share: '<path d="M12 15V3M8 7l4-4 4 4"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
  check: '<path d="m5 12 5 5L20 7"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  medal: '<circle cx="12" cy="15" r="6"/><path d="M8.5 10 6 3h4l2 5M15.5 10 18 3h-4l-2 5"/>',
  route: '<circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="6" r="2.5"/><path d="M8.5 18H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5"/>',
  squares: '<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/>',
  flame: '<path d="M12 22a7 7 0 0 0 7-7c0-4-3-6-4-10-2 2-2 4-2 5-1-1-2-2-2-4-3 3-6 6-6 9a7 7 0 0 0 7 7z"/>',
  walk: '<circle cx="13" cy="4" r="1.5"/><path d="m10 21 2-6-2-3 1-5 3 3h3M7 12l3-5"/>',
  sleep: '<path d="M20 14A8 8 0 1 1 10 4a7 7 0 0 0 10 10z"/>',
  workout: '<path d="M6 7v10M3 9v6M18 7v10M21 9v6M6 12h12"/>',
};

// Emoji the app used before (saved in recent searches and places on the phone) -> icon name.
const EMOJI = {
  '📍': 'pin', '🏘️': 'area', '🛣️': 'street', '☕': 'cafe', '🍽️': 'food', '🏥': 'hospital', '🚌': 'bus',
  '🏦': 'bank', '🛕': 'temple', '🌳': 'park', '🎓': 'school', '💧': 'water', '✈️': 'plane', '🛍️': 'shop',
  '⛽': 'fuel', '🏧': 'atm', '💊': 'pharmacy', '🅿️': 'parking', '🔌': 'ev', '🏍️': 'bike', '🏠': 'home',
  '💼': 'work', '★': 'star', '⭐': 'star', '🔁': 'repeat', '🕘': 'clock', '⏸️': 'pause', '🧭': 'compass',
  '🏯': 'heritage', '⛰️': 'hill', '🏛️': 'museum', '◆': 'pin',
};

export const icon = (name) => `<svg viewBox="0 0 24 24" aria-hidden="true">${P[name] ?? P.pin}</svg>`;
export const iconOf = (v) => icon(P[v] ? v : EMOJI[v] ?? 'pin');

// An element holding an icon and a label (chips, buttons), built without HTML from the caller.
export function withIcon(el, name, label) {
  el.innerHTML = icon(name);
  if (label != null) el.appendChild(document.createElement('span')).textContent = label;
  return el;
}
