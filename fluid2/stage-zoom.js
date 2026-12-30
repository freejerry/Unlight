// Stage art has a local transform. Top-layer dialogs use their own zoom or native CSS pixels.
// Return measurements in the coordinate space used to place the element.

export function pageZoom(node = document) {
  const doc = node.ownerDocument ?? node;
  const element = node.nodeType === 1 ? node : node.parentElement;
  const dialog = element?.closest('dialog:modal');
  if (dialog) return Number.parseFloat(doc.defaultView?.getComputedStyle(dialog).zoom) || 1;
  if (element && !element.closest('#stage')) return 1;
  return Number.parseFloat(doc.documentElement?.style.getPropertyValue('--frame-zoom')) || 1;
}

// Measurements and pointer events are reported in physical viewport axes,
// including when the entire game is sideways. Convert both before using them
// for layout or dragging. Native hit tests still take physical coordinates.
function unrotate(root, x, y) {
  if (root.dataset.gameRotation === 'clockwise') return [y, root.clientWidth - x];
  if (root.dataset.gameRotation === 'counterclockwise') return [root.clientHeight - y, x];
  return [x, y];
}

function unrotateRect(root, box) {
  if (!root.dataset.gameRotation) return box;
  const [x1, y1] = unrotate(root, box.left, box.top);
  const [x2, y2] = unrotate(root, box.right, box.bottom);
  return new DOMRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
}

export function viewportRect(target) {
  const doc = (target.startContainer ?? target).ownerDocument;
  return unrotateRect(doc.documentElement, target.getBoundingClientRect());
}

export function viewportPoint(event, node = event.target) {
  const doc = node?.ownerDocument ?? document;
  const [clientX, clientY] = unrotate(doc.documentElement, event.clientX, event.clientY);
  return { clientX, clientY };
}

export function visibleViewportRect(doc) {
  const root = doc.documentElement;
  const viewport = doc.defaultView?.visualViewport;
  return unrotateRect(root, new DOMRect(viewport?.offsetLeft ?? 0, viewport?.offsetTop ?? 0,
    viewport?.width ?? root.clientWidth, viewport?.height ?? root.clientHeight));
}

export function positionStageDialog(dialog, left, top) {
  dialog.dataset.stagePositioned = '';
  dialog.style.setProperty('--dialog-left', `${left}px`);
  dialog.style.setProperty('--dialog-top', `${top}px`);
}

export function stageRect(target) {
  const box = viewportRect(target);
  const zoom = pageZoom(target.startContainer ?? target);
  if (zoom === 1) return box;
  return new DOMRect(box.x / zoom, box.y / zoom, box.width / zoom, box.height / zoom);
}

export function stagePoint(event, node = event.target) {
  const zoom = pageZoom(node instanceof Node ? node : document);
  const { clientX, clientY } = viewportPoint(event, node);
  return { clientX: clientX / zoom, clientY: clientY / zoom };
}
