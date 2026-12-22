/** Provide enough backing pixels for the card's live lettering, especially on the enlarged inspection card. */
export function cardDetailScale(canvas, width, { displayScale = 1, enlarged = false } = {}) {
  const density = globalThis.devicePixelRatio || 1;
  const desired = Math.min(enlarged ? 4 : 3,
    Math.max(displayScale < 1 ? 1 : 2, Math.ceil(density * (enlarged ? 1.6 : displayScale))));
  // Repainting HP or NEXT growth on an already enlarged card must retain its backing resolution.
  const existing = canvas.style.getPropertyValue('--card-raster-width') === `${width}px` ? canvas.width / width : 1;
  return Math.max(desired, existing);
}

/** Keep the card in its original layout size while painting into a suitably sized bitmap. */
export function prepareCardRaster(canvas, width, height, scale = 1) {
  canvas.width = width * scale;
  canvas.height = height * scale;
  canvas.dataset.cardRaster = '';
  canvas.style.setProperty('--card-raster-width', `${width}px`);
  canvas.style.setProperty('--card-raster-height', `${height}px`);
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  return context;
}
