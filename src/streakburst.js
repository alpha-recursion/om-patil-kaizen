// The streak reward moves from flame to count to today's mark. Each sound is
// triggered by its visual beat, including when the WebView drops a frame.
import { feel } from './native.js';
import { prepareUiSound, uiSound } from './uisound.js';

const BIG = new Set([7, 14, 21, 30, 50, 75, 100, 150, 200, 250, 300, 365, 500, 1000]);
const FLAME = '<svg viewBox="0 0 100 120" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M55 4C57 27 86 44 86 74C86 98 71 115 50 115C28 115 13 98 13 75C13 58 22 44 31 35C30 47 34 54 41 58C39 36 45 16 55 4ZM52 64C51 76 37 81 37 92C37 100 42 106 50 106C59 106 64 99 64 91C64 81 57 72 52 64Z"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4.5 4.5L19 7" pathLength="1"/></svg>';
const ease = 'cubic-bezier(.22,.68,.16,1)';

function el(tag, cls, text = '') {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}

export function streakBurst({ n, week = [], note = '' }) {
  const milestone = BIG.has(n) || n % 100 === 0;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const root = el('dialog', 'sb');
  root.setAttribute('aria-label', n + '-day streak');
  const stage = el('div', 'sb-stage');
  const fire = el('div', 'sb-fire');
  fire.innerHTML = FLAME;
  const num = el('div', 'sb-num');
  num.setAttribute('aria-hidden', 'true');
  const count = el('span', '', String(n));
  num.append(count);
  const label = el('div', 'sb-label', 'day streak');
  const days = el('div', 'sb-week');
  for (const day of week) {
    const cell = el('div', 'sb-day');
    const today = day.today;
    cell.classList.toggle('today', !!today);
    cell.classList.toggle('good', !!day.good);
    cell.setAttribute('aria-label', [day.label, today && 'today', day.good && 'completed'].filter(Boolean).join(', '));
    const mark = el('i', '');
    mark.innerHTML = CHECK;
    cell.append(el('span', '', day.label), mark);
    days.append(cell);
  }
  const words = el('p', 'sb-note', note);
  const go = el('button', 'sb-go', 'Keep going');
  stage.append(fire, num, label, days, words);
  root.append(stage, go);
  document.body.append(root);
  root.showModal();
  prepareUiSound();
  const closed = new Promise(resolve => {
    go.onclick = () => root.close();
    root.addEventListener('close', () => { root.remove(); resolve(); }, { once: true });
  });
  const move = (node, frames, duration) => node.animate(frames, { duration, easing: ease });
  const reveal = (node, distance, duration) => move(node, [
    { opacity: 0, transform: 'translateY(' + distance + 'px)' },
    { opacity: 1, transform: 'none' },
  ], duration);
  const cue = kind => {
    if (root.open && !document.hidden) { uiSound(kind); feel('tick'); }
  };
  async function play() {
    if (still) { cue('streakCheck'); return; }
    // The action stays hidden and unfocusable until the check lands.
    go.hidden = days.hidden = words.hidden = true;
    count.textContent = String(n - 1);
    fire.classList.add('cold');
    await move(fire, [
      { transform: 'scale(.9)', opacity: 0 },
      { transform: 'scale(1)', opacity: 1, offset: .6 },
      { transform: 'scale(1.09,.88)' },
    ], 340).finished;
    if (!root.open) return;
    fire.classList.remove('cold');
    cue('streakLight');
    move(fire, [
      { transform: 'scale(1.09,.88)' },
      { transform: milestone ? 'translateY(-12px) scale(.94,1.14)' : 'translateY(-6px) scale(.97,1.08)', offset: .38 },
      { transform: 'none' },
    ], 420);
    await move(count, [{ transform: 'none' }, { opacity: 0, transform: 'translateY(-72%)' }], 170).finished;
    if (!root.open) return;
    count.textContent = String(n);
    await reveal(count, num.clientHeight * .72, 300).finished;
    if (!root.open) return;
    cue('streakCount');
    days.hidden = false;
    await reveal(days, 8, 220).finished;
    if (!root.open) return;
    const check = days.querySelector('.today.good path');
    if (check) {
      check.style.visibility = 'visible';
      cue('streakCheck');
      await move(check, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], 220).finished;
    }
    if (!root.open) return;
    words.hidden = go.hidden = false;
    reveal(words, 4, 180);
    reveal(go, 8, 220);
    go.focus({ preventScroll: true });
  }
  if (!still) root.classList.add('animated');
  void play();
  return closed;
}
