// How full-screen pages hand over to each other, with Motion (motion.dev). The page you leave stays
// under the new one until it has faded in, so there is never a frame of map between them; on the first
// look at Home, Health or Me the cards arrive one after another. Every move is a spring with no bounce.
import { animate, stagger } from 'motion';

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const SPRING = { type: 'spring', visualDuration: 0.32, bounce: 0 };
const running = new WeakMap();

// Motion starts on the next frame: set the first look now, so nothing shows fully for a frame first.
// When done, the inline styles go (a leftover transform would trap position: fixed children).
function run(key, els, from, to, opts) {
  els = [els].flat();
  for (const el of els) Object.assign(el.style, from);
  const v = (x) => (isNaN(x) ? x : +x); // opacity as a number, or Motion skips it
  const a = animate(els, Object.fromEntries(Object.keys(to).map((k) => [k, [v(from[k]), v(to[k])]])), opts);
  a.finished.then(() => setTimeout(() => { // after Motion writes its end values
    if (running.get(key)?.includes(a)) for (const el of els) for (const k in from) el.style[k] = ''; // not if a newer one took over
  }, 50), () => {});
  running.get(key)?.push(a) ?? running.set(key, [a]);
}
function stop(key) {
  running.get(key)?.forEach((a) => a.stop());
  running.delete(key);
}

// el: the page opening; from: the page under it (stays until this one is in); cards: arrive in turn.
export function pageIn(el, from, cards) {
  stop(el);
  const done = () => from && from !== el && from.classList.remove('leaving');
  if (still()) return done();
  const sheet = el.querySelector('.sheet'), body = el.querySelector('.sheet-body');
  run(el, sheet, { opacity: '0' }, { opacity: '1' }, { duration: 0.16, ease: 'easeOut' });
  if (cards && body.children.length) {
    run(el, [...body.children].slice(0, 8), { opacity: '0', transform: 'translateY(12px)' }, { opacity: '1', transform: 'translateY(0px)' }, { ...SPRING, delay: stagger(0.03) });
  } else run(el, body, { transform: 'translateY(8px)' }, { transform: 'translateY(0px)' }, SPRING);
  setTimeout(done, 200); // the fade is 160 ms; a timer, so a stopped fade can't leave it under
}

// A step inside a page (Health's pages): in from the side it was reached from. dir 1 deeper, -1 back.
export function slideIn(body, dir) {
  stop(body);
  if (still()) return;
  run(body, body, { opacity: '0', transform: `translateX(${dir * 24}px)` }, { opacity: '1', transform: 'translateX(0px)' }, SPRING);
}
