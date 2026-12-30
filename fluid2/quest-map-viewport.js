import { viewportPoint, viewportRect } from './stage-zoom.js';
const mapWidth = 760;
const mapHeight = 444;
const mapTop = 32;
const gridSize = 100;
const overviewMargin = gridSize / 2;
const maxTileHeightCoverage = .9;
const dragThreshold = 8;

// Visible terrain outlines on the original 760 × 444 parchment, before landmark overlays.
// Some continents continue to the edges of their source bitmap.
const terrainBounds = {
  HexRealm: [110, 115, 341, 326],
  ShadowLand: [0, 38, 436, 444],
  MoonLand: [48, 41, 461, 444],
  Anemonea: [55, 0, 454, 420],
  AngelLand: [0, 0, 432, 403],
  'The Throne': [13, 0, 440, 444],
  MemoryLand: [60, 71, 403, 372],
};

function union(rects) {
  return [Math.min(...rects.map(rect => rect[0])), Math.min(...rects.map(rect => rect[1])),
    Math.max(...rects.map(rect => rect[2])), Math.max(...rects.map(rect => rect[3]))];
}

function artRect({ x, y, width, height }) {
  return [x, y - mapTop, x + width, y - mapTop + height];
}

const progressRect = ([x, y]) => [x - 26, y - mapTop, x + 38, y - mapTop + 39];

export function questMapGeometry(geography) {
  const tiles = geography.landmarks.map(({ id, base, up, over, progress }) => {
    const rects = [base, up, over].filter(Boolean).map(artRect);
    if (progress) rects.push(progressRect(progress));
    return { id, bounds: union(rects) };
  });
  const markers = [geography.previous?.up, geography.next?.up, ...geography.layers.slice(1)].filter(Boolean).map(artRect);
  for (const { up, progress } of geography.landmarks) {
    if (up) markers.push(artRect(up));
    if (progress) markers.push(progressRect(progress));
  }
  const terrain = terrainBounds[geography.name] ?? [0, 0, mapWidth, mapHeight];
  const [left, top, right, bottom] = union([terrain, ...markers]);
  const content = union([[left, top, right, bottom], ...tiles.map(tile => tile.bounds)]);
  const [x1, y1, x2, y2] = content;
  // Apply half-cell margins to the visible geography and markers when there is room on the original paper.
  // Large maps already fill the original map height, including any landmark art beyond its edge.
  const margin = left >= overviewMargin && top >= overviewMargin &&
    right <= mapWidth - overviewMargin && bottom <= mapHeight - overviewMargin ? overviewMargin : 0;
  const bounds = margin
    ? union([content, [left - margin, top - margin, right + margin, bottom + margin]])
    : [x1, Math.min(0, y1), x2, Math.max(mapHeight, y2)];
  const maxTileWidth = Math.max(...tiles.map(({ bounds }) => bounds[2] - bounds[0]));
  const maxTileHeight = Math.max(...tiles.map(({ bounds }) => bounds[3] - bounds[1]));
  return { bounds, tiles, margin, maxTileWidth, maxTileHeight };
}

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
  let geometry = { bounds: [0, 0, mapWidth, mapHeight], tiles: [], maxTileWidth: mapWidth, maxTileHeight: mapHeight };
  let pinch;
  let suppressClick = false;

  const scale = () => baseScale * zoom;
  const mapPoint = ({ x, y }) => ({ x: (x - left) / scale(), y: (y - top) / scale() });
  const point = event => {
    const { clientX, clientY } = viewportPoint(event, pane);
    const bounds = viewportRect(pane);
    return { x: (clientX - bounds.left) * width / bounds.width,
      y: (clientY - bounds.top) * height / bounds.height };
  };

  function boundOffset(offset, viewport, start, end) {
    const content = (end - start) * scale();
    return content <= viewport || zoom === 1
      ? (viewport - content) / 2 - start * scale()
      : clamp(offset, viewport - end * scale(), -start * scale());
  }

  function paint() {
    const [x1, y1, x2, y2] = geometry.bounds;
    left = boundOffset(left, width, x1, x2);
    top = boundOffset(top, height, y1, y2);
    art.style.left = `${left}px`;
    art.style.top = `${top}px`;
    art.style.scale = String(scale());
    // The blank parchment crop is two grid cells wide and shares the source map's grid offset.
    pane.style.setProperty('--quest-map-paper-size', `${2 * gridSize * scale()}px`);
    pane.style.setProperty('--quest-map-paper-position', `${left + 82 * scale()}px ${top + 82 * scale()}px`);
    pane.dataset.mapZoom = String(zoom);
    pane.dataset.mapMaxZoom = String(maxZoom);
  }

  function zoomTo(next, anchor, destination) {
    zoom = clamp(next, 1, maxZoom);
    left = destination.x - anchor.x * scale();
    top = destination.y - anchor.y * scale();
    paint();
  }

  function resize(force = false) {
    const nextWidth = pane.clientWidth;
    const nextHeight = pane.clientHeight;
    if (!nextWidth || !nextHeight || (!force && width === nextWidth && height === nextHeight)) return;
    if (pointers.size) {
      clearPointers();
      suppressClick = true;
    }
    const anchor = mapPoint({ x: width / 2, y: height / 2 });
    width = nextWidth;
    height = nextHeight;
    const [x1, y1, x2, y2] = geometry.bounds;
    baseScale = Math.min(height / (y2 - y1), width / (x2 - x1));
    maxZoom = Math.max(1, Math.min(width / geometry.maxTileWidth,
      height * maxTileHeightCoverage / geometry.maxTileHeight) / baseScale);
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
    reset(geography) {
      clearPointers();
      suppressClick = false;
      zoom = 1;
      if (geography) {
        geometry = questMapGeometry(geography);
        pane.dataset.mapBounds = JSON.stringify(geometry.bounds);
        pane.dataset.mapTiles = JSON.stringify(geometry.tiles);
        pane.dataset.mapMargin = String(geometry.margin);
      }
      resize(true);
    },
  };
}
