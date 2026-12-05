import { pageZoom } from './stage-zoom.js';

// The Flex VScrollBar with UL.css GameChatScrollBar: 10 px arrows, an 8 px scale-9 thumb and a black track. A Flex
// TextArea shows it once the text is taller than the area, and the text then wraps 10 px narrower. `root` scrolls
// natively with its own scrollbar hidden and the wheel moves it by TextField lines; `bar` is a positioned element
// as tall as the area.
export function mountFlexScrollBar(bar, root, {
  line = 16, arrowHeight = 10, minimumThumb = 12, pageRows = 0, signal,
} = {}) {
  bar.hidden = true;
  const part = name => {
    const node = document.createElement('span');
    node.className = `flex-scrollbar-${name}`;
    bar.append(node);
    return node;
  };
  const up = part('up');
  const thumb = part('thumb');
  const down = part('down');
  const sync = () => {
    const range = root.scrollHeight - root.clientHeight;
    const needed = range > 1;
    if (bar.hidden === needed) {
      bar.hidden = !needed;
      root.dataset.scrollable = String(needed);
    }
    if (!needed) return;
    const track = bar.offsetHeight - 2 * arrowHeight;
    // TextArea.adjustScrollBars supplies visible rows and the scrollable remainder, including wrapped rows.
    const fraction = pageRows ? pageRows / (pageRows + Math.round(range / line)) : root.clientHeight / root.scrollHeight;
    const size = Math.max(minimumThumb, Math.round(fraction * track));
    thumb.style.height = `${size}px`;
    thumb.style.top = `${arrowHeight + Math.round(root.scrollTop / range * (track - size))}px`;
  };
  let repeat;
  const hold = (node, step) => {
    node.addEventListener('pointerdown', event => {
      event.preventDefault();
      root.scrollTop += step;
      clearInterval(repeat);
      repeat = setInterval(() => { root.scrollTop += step; }, 80);
    }, { signal });
    for (const type of ['pointerup', 'pointerleave', 'pointercancel']) {
      node.addEventListener(type, () => clearInterval(repeat), { signal });
    }
  };
  hold(up, -line);
  hold(down, line);
  thumb.addEventListener('pointerdown', event => {
    event.preventDefault();
    thumb.setPointerCapture(event.pointerId);
    const scale = bar.getBoundingClientRect().height / bar.offsetHeight || 1;
    const startY = event.clientY;
    const startTop = root.scrollTop;
    const move = moved => {
      const travel = bar.offsetHeight - 2 * arrowHeight - thumb.offsetHeight;
      if (travel > 0) {
        const offset = startTop + (moved.clientY - startY) / scale / travel * (root.scrollHeight - root.clientHeight);
        root.scrollTop = pageRows ? Math.round(offset / line) * line : offset;
      }
    };
    const end = () => {
      thumb.removeEventListener('pointermove', move);
      thumb.removeEventListener('pointerup', end);
      thumb.removeEventListener('pointercancel', end);
    };
    thumb.addEventListener('pointermove', move, { signal });
    thumb.addEventListener('pointerup', end, { signal });
    thumb.addEventListener('pointercancel', end, { signal });
  }, { signal });
  bar.addEventListener('pointerdown', event => {
    if (event.target !== bar) return;
    const page = pageRows ? pageRows * line : root.clientHeight - line;
    root.scrollTop += event.offsetY / pageZoom(bar) < thumb.offsetTop ? -page : page;
  }, { signal });
  attachFlexTextWheel(root, line, signal);
  if (pageRows) attachFlexTextWheel(root, line, signal, bar);
  root.addEventListener('scroll', sync, { passive: true, signal });
  const changes = new MutationObserver(() => {
    // The narrower wrap can add lines; keep the newest line in view, as LogTextArea.update does.
    const before = bar.hidden;
    sync();
    if (before !== bar.hidden) { root.scrollTop = root.scrollHeight; sync(); }
  });
  changes.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-tab', 'hidden'] });
  signal?.addEventListener('abort', () => {
    changes.disconnect();
    clearInterval(repeat);
  }, { once: true });
  sync();
  return sync;
}

// The Flash Player plugin's MouseEvent.delta: the browser's wheelDelta / 40, so one wheel notch (120) is 3.
export function flashWheelDelta(event) {
  if (event.wheelDelta) return Math.trunc(event.wheelDelta / 40);
  const lines = event.deltaMode === 1 ? event.deltaY : event.deltaMode === 2 ? event.deltaY * 3 : event.deltaY * 1.2 / 40;
  return -Math.trunc(lines);
}

// A Flex TextArea leaves the wheel to its TextField (TextArea.mouseWheelHandler only stops propagation), and the
// TextField scrolls MouseEvent.delta lines: three lines a notch, none for a trackpad step under a third of a notch.
export function attachFlexTextWheel(root, line, signal, target = root) {
  target.addEventListener('wheel', event => {
    if (!event.deltaY || root.scrollHeight - root.clientHeight <= 1) return;
    event.preventDefault();
    root.scrollTop -= flashWheelDelta(event) * line;
  }, { passive: false, signal });
}
