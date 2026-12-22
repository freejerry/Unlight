import { pageZoom } from './stage-zoom.js';

// Match the stage's displayed device pixels, with a bounded backing surface for mobile animations.
export function artRasterScale(node = document) {
  const doc = node.ownerDocument ?? node;
  const density = doc.defaultView?.devicePixelRatio || 1;
  return Math.min(2, Math.max(1, Math.ceil(density * pageZoom(doc))));
}

// Keep the drawing coordinates and on-screen area in stage pixels.
export function prepareArtCanvas(canvas, width, height, scale = artRasterScale(canvas)) {
  canvas.width = width * scale;
  canvas.height = height * scale;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  return context;
}
