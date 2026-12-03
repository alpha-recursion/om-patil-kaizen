// Live icons: the water glass that fills with what you've drunk today. Other names fall back to the
// line icon. Each place keeps its own element, so the motion never restarts on a redraw.
import { icon } from './icons.js';

const ART = {
  // A glass that fills with what you've drunk today: --fill 0 (empty) to 1 (the day's target).
  water: `<svg class="art glass" viewBox="8 5 32 42">
    <defs><clipPath id="glassIn"><path d="M12 8h24l-3 34q-.3 2-2.3 2H17.3q-2 0-2.3-2z"/></clipPath></defs>
    <g clip-path="url(#glassIn)"><g class="lvl">
      <path class="wave back" d="M-24 11q6-3 12 0t12 0 12 0 12 0 12 0 12 0 12 0 12 0V60H-24z"/>
      <path class="wave" d="M-24 12q6 3 12 0t12 0 12 0 12 0 12 0 12 0 12 0 12 0V60H-24z"/>
    </g></g>
    <path class="rim" d="M12 8h24l-3 34q-.3 2-2.3 2H17.3q-2 0-2.3-2z"/>
    <path class="shine" d="M16 12l2.2 26"/>
  </svg>`,
};
const kept = new Map();

// fill: how full the glass is (water only).
export function liveIcon(name, place, fill) {
  const key = `${place}:${name}`;
  let el = kept.get(key);
  if (!el) {
    el = document.createElement('span');
    el.className = 'live';
    el.innerHTML = ART[name] ?? icon(name);
    kept.set(key, el);
  }
  // Put back in the page, a CSS animation starts over: begin it where it would be by now.
  if (fill != null) el.style.setProperty('--fill', Math.min(1, fill));
  el.style.setProperty('--t', `-${Math.round(performance.now())}ms`);
  return el;
}
