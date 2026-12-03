// Your own picture or GIF on Home, and the screen for choosing which part of it shows. Where it sits
// is kept as x, y (0 to 1, how far along the spare image the frame is) and zoom, so it holds for any
// frame shape. The tile is built once: a redraw that made a new one would restart the GIF.
import { loadMedia, saveMedia, clearMedia } from './focus/media.js';
import { icon } from './icons.js';

const MEDIA_KEY = 'home-picture', FRAME_KEY = 'cityexplorar:homePictureFrame';
const MAX_ZOOM = 4, CENTRE = { x: 0.5, y: 0.5, zoom: 1 };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const h = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};

const tile = h('button', 'home-pic'), tileImg = tile.appendChild(h('img')), file = h('input');
tile.insertAdjacentHTML('beforeend', icon('plus'));
tile.appendChild(h('span', 'pic-add', 'Add picture'));
tile.setAttribute('aria-label', 'Your picture. Tap to choose it or set which part shows.');
file.type = 'file';
file.accept = 'image/*';
let stored = null, frame = CENTRE, url = null, editor = null;

function show(blob, f) {
  stored = blob ?? null;
  frame = f;
  if (url) URL.revokeObjectURL(url);
  url = stored ? URL.createObjectURL(stored) : null;
  tile.classList.toggle('set', !!stored);
  if (url) tileImg.src = url;
  else tileImg.removeAttribute('src');
  tileImg.style.objectPosition = tileImg.style.transformOrigin = `${f.x * 100}% ${f.y * 100}%`;
  tileImg.style.transform = `scale(${f.zoom})`;
  document.querySelectorAll('.me-pic').forEach(drawAvatar);
}
loadMedia(MEDIA_KEY).then((b) => {
  let f = null;
  try { f = JSON.parse(localStorage.getItem(FRAME_KEY)); } catch {}
  show(b, f ?? CENTRE);
});

export const homePic = { tile, note: () => {} };

// The same picture, round, for the Me page's title; a tap opens the same chooser. Without one, a +.
export function avatar() {
  const b = h('button', 'me-pic');
  drawAvatar(b);
  b.onclick = () => tile.click();
  return b;
}

function drawAvatar(b) {
  b.replaceChildren();
  b.setAttribute('aria-label', stored ? 'Your picture. Tap to change it.' : 'Add your picture');
  if (url) {
    const img = b.appendChild(h('img'));
    img.src = url;
    img.style.objectPosition = `${frame.x * 100}% ${frame.y * 100}%`;
    img.style.transformOrigin = img.style.objectPosition;
    img.style.transform = `scale(${frame.zoom})`;
  } else b.insertAdjacentHTML('beforeend', icon('plus'));
}

// Back on the phone closes this first. True if it was open.
export function closeFrame() {
  if (!editor) return false;
  editor.resize.disconnect();
  URL.revokeObjectURL(editor.src);
  editor.root.remove();
  editor = null;
  return true;
}

function openFrame(blob, start) {
  closeFrame();
  const f = { ...start };
  const root = h('div', 'pic-frame'), stage = h('div', 'pic-stage'), img = stage.appendChild(h('img'));
  const hole = stage.appendChild(h('div', 'pic-hole')), tools = h('div', 'pic-tools'), actions = h('div', 'pic-actions');
  const src = URL.createObjectURL(blob);
  const button = (parent, label, fn, cls = '') => {
    const b = parent.appendChild(h('button', `pc-btn ${cls}`, label));
    b.onclick = fn;
  };
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', 'Set which part of your picture shows');
  button(tools, 'Change picture', () => file.click(), 'small');
  if (blob === stored) button(tools, 'Remove', () => {
    clearMedia(MEDIA_KEY);
    localStorage.removeItem(FRAME_KEY);
    show(null, CENTRE);
    closeFrame();
  }, 'small');
  button(actions, 'Cancel', closeFrame);
  button(actions, 'Done', async () => {
    if (blob !== stored && !await saveMedia(blob, MEDIA_KEY).then(() => true, () => false)) {
      homePic.note("Couldn't keep that file");
      return;
    }
    localStorage.setItem(FRAME_KEY, JSON.stringify(f));
    show(blob, f);
    closeFrame();
  }, 'primary');
  root.append(h('p', 'pic-hint', 'Drag to move, pinch to zoom'), stage, tools, actions);
  document.body.appendChild(root);
  // The profile is square (clipped to a circle). The old Home tile is detached
  // and has zero bounds, so it cannot supply the crop geometry.
  let W, H, left, top;
  const size = () => {
    const s = Math.max(W / img.naturalWidth, H / img.naturalHeight) * f.zoom;
    return [img.naturalWidth * s, img.naturalHeight * s];
  };
  const draw = () => {
    if (!img.naturalWidth || !W || !H) return;
    const [iw, ih] = size();
    img.style.width = `${iw}px`;
    img.style.height = `${ih}px`;
    img.style.transform = `translate(${left + f.x * (W - iw)}px, ${top + f.y * (H - ih)}px)`;
  };
  const layout = () => {
    W = H = Math.min(stage.clientWidth * 0.7, stage.clientHeight * 0.92);
    left = (stage.clientWidth - W) / 2;
    top = (stage.clientHeight - H) / 2;
    Object.assign(hole.style, { left: `${left}px`, top: `${top}px`, width: `${W}px`, height: `${H}px`, borderRadius: '50%' });
    draw();
  };
  const resize = new ResizeObserver(layout);
  editor = { root, src, resize };
  layout();
  resize.observe(stage);
  img.onload = draw;
  img.onerror = () => {
    closeFrame();
    homePic.note("Couldn't open that picture");
  };
  img.src = src;

  const fingers = new Map();
  let spread = 0;
  stage.onpointerdown = (e) => {
    if (!img.naturalWidth || !W || !H) return;
    stage.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    const [a, b] = [...fingers.values()];
    spread = fingers.size === 2 ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0;
  };
  stage.onpointermove = (e) => {
    const was = fingers.get(e.pointerId);
    if (!was) return;
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
    const [iw, ih] = size(), n = fingers.size;
    if (iw > W) f.x = clamp(f.x - (e.clientX - was[0]) / n / (iw - W), 0, 1);
    if (ih > H) f.y = clamp(f.y - (e.clientY - was[1]) / n / (ih - H), 0, 1);
    if (n === 2) {
      const [a, b] = [...fingers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (spread) f.zoom = clamp(f.zoom * (d / spread), 1, MAX_ZOOM);
      spread = d;
    }
    draw();
  };
  stage.onpointerup = stage.onpointercancel = stage.onlostpointercapture = (e) => {
    fingers.delete(e.pointerId);
    spread = 0;
  };
}

tile.onclick = () => {
  if (stored) openFrame(stored, frame);
  else file.click();
};
file.onchange = () => {
  const f = file.files[0];
  file.value = '';
  if (f) openFrame(f, CENTRE);
};
