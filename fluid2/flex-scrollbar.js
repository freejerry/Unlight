import { pageZoom, viewportPoint, viewportRect } from './stage-zoom.js';

// The Flex VScrollBar with UL.css GameChatScrollBar: 10 px arrows, an 8 px scale-9 thumb and a black track. A Flex
// TextArea shows it once the text is taller than the area, and the text then wraps 10 px narrower. `root` scrolls
// natively with its own scrollbar hidden and the wheel moves it by TextField lines; `bar` is a positioned element
// as tall as the area.
export function mountFlexScrollBar(bar, root, {
  line = 16, arrowHeight = 10, minimumThumb = 12, pageRows = 0, container = false, measureArrow = false,
  retainDraggedOffset = false, repeatDelay = 80, repeatInterval = 80, repeatTrack = false, signal,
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
  let draggedOffset;
  let draggedScroll;
  let draggedRange;
  const viewportHeight = () => container ? bar.offsetHeight : root.clientHeight;
  const arrowSize = () => (measureArrow && up.offsetHeight) || arrowHeight;
  const sync = () => {
    const range = root.scrollHeight - root.clientHeight;
    const needed = range > 1;
    if (bar.hidden === needed) {
      bar.hidden = !needed;
      root.dataset.scrollable = String(needed);
    }
    if (!needed) {
      draggedOffset = undefined;
      return;
    }
    const arrow = arrowSize();
    const track = bar.offsetHeight - 2 * arrow;
    // TextArea supplies wrapped rows. A Flex Container supplies the full viewable panel in pixels.
    const viewport = viewportHeight();
    const fraction = pageRows ? pageRows / (pageRows + Math.round(range / line)) : viewport / (viewport + range);
    const size = Math.max(Math.round(minimumThumb * arrow / arrowHeight), Math.round(fraction * track));
    thumb.style.height = `${size}px`;
    if (root.scrollTop !== draggedScroll || range !== draggedRange) draggedOffset = undefined;
    const offset = draggedOffset ?? Math.round(root.scrollTop / range * (track - size));
    thumb.style.top = `${arrow + offset}px`;
  };
  let repeat;
  const stopRepeat = () => clearTimeout(repeat);
  const startRepeat = (step, delay) => {
    stopRepeat();
    const tick = () => {
      if (step() !== false) repeat = setTimeout(tick, repeatInterval);
    };
    repeat = setTimeout(tick, delay);
  };
  const hold = (node, step) => {
    node.addEventListener('pointerdown', event => {
      event.preventDefault();
      root.scrollTop += step;
      startRepeat(() => { root.scrollTop += step; }, repeatDelay);
    }, { signal });
    for (const type of ['pointerup', 'pointerleave', 'pointercancel']) {
      node.addEventListener(type, stopRepeat, { signal });
    }
  };
  hold(up, -line);
  hold(down, line);
  thumb.addEventListener('pointerdown', event => {
    event.preventDefault();
    thumb.setPointerCapture(event.pointerId);
    const scale = viewportRect(bar).height / bar.offsetHeight || 1;
    const startY = viewportPoint(event, bar).clientY;
    const startTop = root.scrollTop;
    const arrow = arrowSize();
    const startOffset = thumb.offsetTop - arrow;
    const move = moved => {
      const travel = bar.offsetHeight - 2 * arrow - thumb.offsetHeight;
      if (travel > 0) {
        const displacement = (viewportPoint(moved, bar).clientY - startY) / scale;
        const range = root.scrollHeight - root.clientHeight;
        const slideOffset = Math.max(0, Math.min(travel, startOffset + displacement));
        // Flex ScrollThumb maps its absolute position to the discrete TextArea.scrollV.
        const offset = retainDraggedOffset ? slideOffset / travel * range : startTop + displacement / travel * range;
        root.scrollTop = pageRows ? Math.round(offset / line) * line : offset;
        if (retainDraggedOffset) {
          draggedOffset = slideOffset;
          draggedScroll = root.scrollTop;
          draggedRange = range;
          sync();
        }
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
  const pageScroll = direction => {
    const page = pageRows ? pageRows * line : container ? viewportHeight() : root.clientHeight - line;
    root.scrollTop += direction * page;
  };
  if (repeatTrack) {
    let trackPress;
    const trackY = event => {
      const bounds = viewportRect(bar);
      return (viewportPoint(event, bar).clientY - bounds.top) * bar.offsetHeight / bounds.height;
    };
    const stepTrack = () => {
      const { direction, y } = trackPress;
      const top = thumb.offsetTop;
      // Flex ScrollBar holds its original direction and pages until the thumb passes the pointer.
      if (bar.hidden || (direction < 0 ? top < y : top + thumb.offsetHeight > y)) return false;
      pageScroll(direction);
      sync();
      trackPress.delay = repeatInterval;
    };
    bar.addEventListener('pointerdown', event => {
      if (event.target !== bar || event.button !== 0) return;
      event.preventDefault();
      const y = trackY(event);
      const top = thumb.offsetTop;
      const direction = y < top ? -1 : y > top + thumb.offsetHeight ? 1 : 0;
      if (!direction) return;
      trackPress = { pointerId: event.pointerId, direction, y, delay: repeatDelay };
      pageScroll(direction);
      sync();
      startRepeat(stepTrack, repeatDelay);
    }, { signal });
    bar.addEventListener('pointermove', event => {
      if (trackPress?.pointerId === event.pointerId) trackPress.y = trackY(event);
    }, { signal });
    bar.addEventListener('pointerout', event => {
      if (event.target === bar && trackPress?.pointerId === event.pointerId) stopRepeat();
    }, { signal });
    const endTrack = event => {
      if (!trackPress || (event.pointerId !== undefined && event.pointerId !== trackPress.pointerId)) return;
      trackPress = undefined;
      stopRepeat();
    };
    bar.addEventListener('pointerover', event => {
      if (event.target !== bar || trackPress?.pointerId !== event.pointerId) return;
      if (!(event.buttons & 1)) {
        endTrack(event);
        return;
      }
      trackPress.y = trackY(event);
      startRepeat(stepTrack, trackPress.delay);
    }, { signal });
    const ownerWindow = bar.ownerDocument.defaultView;
    ownerWindow.addEventListener('pointerup', endTrack, { signal, capture: true });
    ownerWindow.addEventListener('pointercancel', endTrack, { signal, capture: true });
    ownerWindow.addEventListener('blur', endTrack, { signal });
  } else {
    bar.addEventListener('pointerdown', event => {
      if (event.target !== bar) return;
      const y = (viewportPoint(event, bar).clientY - viewportRect(bar).top) / pageZoom(bar);
      pageScroll(y < thumb.offsetTop ? -1 : 1);
    }, { signal });
  }
  if (container) {
    // Container.mouseWheelHandler over the Flash Player plugin's MouseEvent.delta (three a notch).
    bar.parentElement.addEventListener('wheel', event => {
      if (bar.hidden || !event.deltaY) return;
      event.preventDefault();
      event.stopPropagation();
      const delta = flashWheelDelta(event);
      // A trackpad step under a third of a notch rounds to no delta; it is ignored here (not measured on the plugin).
      if (!delta) return;
      const direction = delta <= 0 ? 1 : -1;
      root.scrollTop += 3 * Math.max(Math.abs(delta), line) * direction;
    }, { passive: false, signal });
  } else {
    attachFlexTextWheel(root, line, signal);
    if (pageRows) attachFlexTextWheel(root, line, signal, bar);
  }
  root.addEventListener('scroll', sync, { passive: true, signal });
  const changes = new MutationObserver(() => {
    // A text or tab change recalculates the thumb from the scroll position.
    draggedOffset = undefined;
    // The narrower wrap can add lines; keep the newest line in view, as LogTextArea.update does.
    const before = bar.hidden;
    sync();
    if (!container && before !== bar.hidden) { root.scrollTop = root.scrollHeight; sync(); }
  });
  changes.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-tab', 'hidden'] });
  const size = retainDraggedOffset ? new ResizeObserver(sync) : null;
  size?.observe(root);
  signal?.addEventListener('abort', () => {
    changes.disconnect();
    size?.disconnect();
    stopRepeat();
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
