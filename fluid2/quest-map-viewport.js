const mapWidth = 760;
const mapHeight = 444;
// Approximate a complete geographic tile (including its ribbon) in the map artwork.
const tileWidth = 320;
const tileHeight = 280;
const maxTileCoverage = .85;
const dragThreshold = 8;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Zoom the geography and its hit areas together, leaving the pane's controls fixed. */
export function mountQuestMapViewport(pane, { signal, canInteract }) {
  const art = pane.querySelector('.quest-map-map-art');
  const pointers = new Map();
  let width = 0;
  let height = 0;
  let baseScale = 1;
  let maxZoom = 1;
  let zoom = 1;
  let left = 0;
  let top = 0;
  let pinch;
  let suppressClick = false;

  const scale = () => baseScale * zoom;
  const mapPoint = ({ x, y }) => ({ x: (x - left) / scale(), y: (y - top) / scale() });
  const point = event => {
    const bounds = pane.getBoundingClientRect();
    return { x: (event.clientX - bounds.left) * width / bounds.width,
      y: (event.clientY - bounds.top) * height / bounds.height };
  };

  function boundOffset(offset, viewport, content) {
    return content <= viewport ? (viewport - content) / 2 : clamp(offset, viewport - content, 0);
  }

  function paint() {
    if (zoom === 1) {
      left = Math.max(0, (width - mapWidth * baseScale) / 2);
      top = (height - mapHeight * baseScale) / 2;
    } else {
      left = boundOffset(left, width, mapWidth * scale());
      top = boundOffset(top, height, mapHeight * scale());
    }
    art.style.left = `${left}px`;
    art.style.top = `${top}px`;
    art.style.scale = String(scale());
    pane.dataset.mapZoom = String(zoom);
    pane.dataset.mapMaxZoom = String(maxZoom);
  }

  function zoomTo(next, anchor, destination) {
    zoom = clamp(next, 1, maxZoom);
    left = destination.x - anchor.x * scale();
    top = destination.y - anchor.y * scale();
    paint();
  }

  function resize() {
    const nextWidth = pane.clientWidth;
    const nextHeight = pane.clientHeight;
    if (!nextWidth || !nextHeight || (width === nextWidth && height === nextHeight)) return;
    if (pointers.size) {
      clearPointers();
      suppressClick = true;
    }
    const anchor = mapPoint({ x: width / 2, y: height / 2 });
    width = nextWidth;
    height = nextHeight;
    // At 100%, retain the opening framing and the first 510 authored columns containing all landmarks.
    baseScale = Math.min(height / mapHeight, width / 510);
    maxZoom = Math.max(1, Math.min(width * maxTileCoverage / tileWidth,
      height * maxTileCoverage / tileHeight) / baseScale);
    zoomTo(zoom, anchor, { x: width / 2, y: height / 2 });
  }

  const capture = id => {
    if (!pane.hasPointerCapture(id)) pane.setPointerCapture(id);
  };

  function clearPointers() {
    for (const id of pointers.keys()) if (pane.hasPointerCapture(id)) pane.releasePointerCapture(id);
    pointers.clear();
    pinch = undefined;
  }

  function beginPinch() {
    const [a, b] = [...pointers.values()].map(pointer => pointer.current);
    pinch = a && b ? { initialDistance: Math.max(1, distance(a, b)), initialZoom: zoom,
      anchor: mapPoint(midpoint(a, b)) } : undefined;
  }

  pane.addEventListener('pointerdown', event => {
    if (!pointers.size) suppressClick = false;
    if (!canInteract() || event.button !== 0 || event.target.closest('#quest-map-region-open')) return;
    const current = point(event);
    pointers.set(event.pointerId, { start: current, current });
    if (pointers.size > 1) {
      suppressClick = true;
      for (const id of pointers.keys()) capture(id);
      beginPinch();
    }
  }, { signal });

  pane.addEventListener('pointermove', event => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer || !canInteract()) return;
    const previous = pointer.current;
    pointer.current = point(event);
    if (pinch) {
      const [a, b] = [...pointers.values()].map(entry => entry.current);
      zoomTo(pinch.initialZoom * distance(a, b) / pinch.initialDistance, pinch.anchor, midpoint(a, b));
      event.preventDefault();
    } else if (suppressClick || distance(pointer.start, pointer.current) > dragThreshold) {
      suppressClick = true;
      capture(event.pointerId);
      if (zoom > 1) {
        left += pointer.current.x - previous.x;
        top += pointer.current.y - previous.y;
        paint();
      }
      event.preventDefault();
    }
  }, { signal });

  function endPointer(event) {
    if (!pointers.delete(event.pointerId)) return;
    beginPinch();
  }
  pane.ownerDocument.addEventListener('pointerup', endPointer, { signal, capture: true });
  pane.ownerDocument.addEventListener('pointercancel', endPointer, { signal, capture: true });
  pane.addEventListener('lostpointercapture', event => {
    if (event.target === pane) endPointer(event);
  }, { signal });
  pane.addEventListener('click', event => {
    if (!suppressClick || event.detail === 0) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { signal, capture: true });

  pane.addEventListener('wheel', event => {
    if (!canInteract() || event.target.closest('#quest-map-region-open')) return;
    event.preventDefault();
    const cursor = point(event);
    const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1);
    zoomTo(zoom * Math.exp(-delta * .0025), mapPoint(cursor), cursor);
  }, { signal, passive: false });

  return {
    resize,
    reset() {
      clearPointers();
      suppressClick = false;
      zoom = 1;
      paint();
    },
  };
}
