// MainView's F12 full screen scales the stage to the screen (fullScreenSourceRect 760x680). The page does the same
// with CSS `zoom` on the root, and then client coordinates and boxes are screen pixels while CSS lengths stay stage
// pixels. Code that turns a box or a pointer into a CSS length reads them through these helpers.

export function pageZoom(node = document) {
  const doc = node.ownerDocument ?? node;
  return Number.parseFloat(doc.defaultView?.getComputedStyle(doc.documentElement).zoom) || 1;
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
