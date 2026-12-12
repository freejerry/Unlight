// The page has no fixed stage. Three layouts follow the window's shape, never a non-uniform scale:
//   wide  — landscape with room (desktop, tablet landscape)
//   tall  — portrait (phones and tablets upright, narrow windows)
//   short — landscape with little height (phones on their side)
// CSS reads `:root[data-layout]` and the unit `--u`, which grows with the window but keeps art proportions.
const listeners = new Set();
let current = null;

export function measureLayout(width = innerWidth, height = innerHeight) {
  const aspect = width / Math.max(1, height);
  if (aspect < 0.9) return 'tall';
  if (height < 560) return 'short';
  return 'wide';
}

function apply() {
  const root = document.documentElement;
  const width = innerWidth;
  const height = innerHeight;
  const layout = measureLayout(width, height);
  // One "u" is one design pixel: 1600x900 for wide, 420x860 for tall, 900x420 for short.
  const [baseW, baseH] = layout === 'tall' ? [420, 860] : layout === 'short' ? [900, 420] : [1600, 900];
  const unit = Math.max(0.62, Math.min(width / baseW, height / baseH, 2.4));
  root.style.setProperty('--u', `${unit.toFixed(4)}px`);
  root.style.setProperty('--un', unit.toFixed(4));
  root.style.setProperty('--vw', `${width}px`);
  root.style.setProperty('--vh', `${height}px`);
  if (layout !== current) {
    const previous = current;
    current = layout;
    root.dataset.layout = layout;
    for (const listener of listeners) listener(layout, previous);
  }
}

export function layout() {
  return current ?? measureLayout();
}

export function onLayout(listener, signal) {
  listeners.add(listener);
  signal?.addEventListener('abort', () => listeners.delete(listener), { once: true });
  return () => listeners.delete(listener);
}

export function startLayout() {
  apply();
  addEventListener('resize', apply);
  screen.orientation?.addEventListener?.('change', apply);
}
