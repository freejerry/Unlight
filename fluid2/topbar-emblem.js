export const topbarEmblemUrl = new URL('./topbar-emblem.svg', import.meta.url);
let artwork;

export function loadTopbarEmblem() {
  artwork ??= fetch(topbarEmblemUrl, { signal: AbortSignal.timeout(5000) }).then(async response => {
    if (!response.ok) throw new Error('Lobby emblem unavailable');
    const svg = new DOMParser().parseFromString(await response.text(), 'image/svg+xml').documentElement;
    return svg.localName === 'svg' ? svg : null;
  }).catch(() => {
    artwork = undefined;
    return null;
  });
  return artwork;
}

export async function mountTopbarEmblem(bar, signal) {
  const svg = await loadTopbarEmblem();
  if (!svg || signal.aborted) return;
  // Safari can paint an animated SVG background as a static image. An inline
  // SVG uses the document's animation timeline and starts on each lobby visit.
  const slot = document.createElement('div');
  slot.className = 'avatar-status-emblem';
  slot.setAttribute('aria-hidden', 'true');
  const label = document.createElement('dt');
  label.hidden = true;
  const figure = document.createElement('dd');
  const emblem = document.importNode(svg, true);
  figure.append(emblem);
  slot.append(label, figure);
  bar.prepend(slot);
  emblem.setCurrentTime?.(0);
}
