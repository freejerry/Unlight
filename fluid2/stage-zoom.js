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

export function stageRect(target) {
  const box = target.getBoundingClientRect();
  const zoom = pageZoom(target.startContainer ?? target);
  if (zoom === 1) return box;
  return new DOMRect(box.x / zoom, box.y / zoom, box.width / zoom, box.height / zoom);
}

export function stagePoint(event, node = event.target) {
  const zoom = pageZoom(node instanceof Node ? node : document);
  return { clientX: event.clientX / zoom, clientY: event.clientY / zoom };
}
