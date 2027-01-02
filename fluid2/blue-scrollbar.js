import { mountFlexScrollBar } from './flex-scrollbar.js';

// Import blue-scrollbar.css and give the scrollable region its own sized wrapper.
// Keep the native list and its focus/scroll position in place when content changes.
export function mountBlueScrollBar(region, { signal, line = 30, barId } = {}) {
  const wrap = region.parentElement;
  wrap.classList.add('blue-scrollbox');
  region.classList.add('blue-scroll-viewport');
  const rail = region.ownerDocument.createElement('div');
  rail.className = 'blue-scroll-rail';
  rail.setAttribute('aria-hidden', 'true');
  const bar = region.ownerDocument.createElement('div');
  bar.className = 'flex-scrollbar';
  if (barId) bar.id = barId;
  rail.append(bar);
  wrap.append(rail);

  // The rail handles Flex wheel steps. The content keeps native touch and trackpad scrolling.
  const sync = mountFlexScrollBar(bar, region, {
    line, container: true, measureArrow: true, minimumThumb: 19, retainDraggedOffset: true, signal,
  });
  signal?.addEventListener('abort', () => {
    rail.remove();
    region.classList.remove('blue-scroll-viewport');
    wrap.classList.remove('blue-scrollbox');
  }, { once: true });
  return sync;
}
