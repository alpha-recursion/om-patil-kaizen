const choices = {
  blossom: 'Red blossom', daisies: 'Blue daisies', island: 'Island house',
  bamboo: 'Bamboo grove', fuji: 'Mount Fuji', samurai: 'Samurai',
};
const key = 'cityexplorar:homeArtwork';
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
let saved;
try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
let selected = Object.hasOwn(choices, saved?.selected) ? saved.selected : 'blossom';
let tintEnabled = saved?.tintEnabled !== false;
const frames = {};
for (const id of Object.keys(choices)) {
  const frame = saved?.frames?.[id];
  frames[id] = {
    x: Number.isFinite(frame?.x) ? clamp(frame.x, 0, 100) : 50,
    y: Number.isFinite(frame?.y) ? clamp(frame.y, 0, 100) : 50,
    zoom: Number.isFinite(frame?.zoom) ? clamp(frame.zoom, 1, 3) : 1,
  };
}
export function applyHomeArtwork(img) {
  img.toggleAttribute('data-no-tint', !tintEnabled);
  const src = 'trail/home/' + selected + '.webp';
  if (img.getAttribute('src') !== src) img.src = src;
  const { x, y, zoom } = frames[selected];
  img.style.objectPosition = img.style.transformOrigin = x + '% ' + y + '%';
  img.style.transform = 'scale(' + zoom + ')';
}

export function initHomeArtwork() {
  const panel = document.getElementById('homeArtwork');
  const preview = panel.querySelector('.art-preview');
  const img = preview.querySelector('img');
  const select = panel.querySelector('select');
  const tint = panel.querySelector('#artTint');
  for (const [id, title] of Object.entries(choices)) select.add(new Option(title, id));
  const sliders = [...panel.querySelectorAll('input')];
  function render() {
    tint.classList.toggle('on', tintEnabled);
    tint.setAttribute('aria-checked', String(tintEnabled));
    select.value = selected;
    panel.querySelector('summary small').textContent = choices[selected];
    applyHomeArtwork(img);
    const frame = frames[selected];
    for (const slider of sliders) {
      const field = slider.name;
      slider.value = frame[field];
      slider.parentElement.querySelector('output').value = field === 'zoom' ? Math.round(frame.zoom * 100) + '%' : Math.round(frame[field]) + '%';
    }
  }
  function save() {
    try {
      localStorage.setItem(key, JSON.stringify({ selected, frames, tintEnabled }));
      localStorage.removeItem('cityexplorar:homeSnap');
    } catch {}
    const active = document.querySelector('#homeBody .hm-top > img');
    if (active) applyHomeArtwork(active);
  }
  select.onchange = () => { selected = select.value; render(); save(); };
  tint.onclick = () => { tintEnabled = !tintEnabled; render(); save(); };
  for (const slider of sliders) {
    slider.oninput = () => { frames[selected][slider.name] = Number(slider.value); render(); };
    slider.onchange = save;
  }
  // Match the phone header's width-to-height ratio, even after rotation.
  new ResizeObserver(() => {
    const width = panel.closest('.sheet').clientWidth;
    if (width) preview.style.aspectRatio = width + ' / 460';
  }).observe(panel.closest('.sheet'));
  render();
}
