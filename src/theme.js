// Light/Dark theme. index.html sets it from storage before the first frame; this wires the day/night
// switch in Settings. v8 has one accent (red), no picker.
const root = document.documentElement;

const save = (k, v) => { try { localStorage.setItem(`cityexplorar:${k}`, v); } catch {} };

function mark() {
  const el = document.getElementById('themeSwitch'), dark = root.dataset.theme === 'dark';
  el.classList.toggle('on', dark);
  el.setAttribute('aria-checked', String(dark));
}

// A change shown as a circle growing from the tapped control, slowly enough to watch it cover the
// app: the light/dark switch, and going in or out of the café Focus page. While the new look is
// photographed, sheets skip their slide (main.js openSheet) so it's caught finished, not half-way.
export function reveal(from, change) {
  if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return change();
  const r = from.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.classList.add('revealing');
  const t = document.startViewTransition(change); // must finish at once: frames are paused meanwhile
  t.ready.then(() => {
    root.classList.remove('revealing');
    root.animate(
      { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
      { duration: 800, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', pseudoElement: '::view-transition-new(root)' },
    );
  }, () => root.classList.remove('revealing'));
}

function setTheme(next, from) {
  save('theme', next);
  reveal(from, () => { root.dataset.theme = next; mark(); });
}

export function initTheme() {
  mark();
  {
    const el = document.getElementById('themeSwitch');
    el.onclick = () => setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark', el);
  }
}
