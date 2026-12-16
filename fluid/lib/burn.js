// Transition.getBurnigTransitionThread: the scene underneath burns away through a noise mask whose threshold climbs
// by a fixed share of what is left, 34 times at the stage's frame rate. The classic client keeps this in
// source-login/quest-battle-entry.js (makeNoise, dissolve), where it is not exported; this is the same sum, turned
// around so that the scene on top comes in through the holes instead of the one underneath being cut away.

// Gradient noise in the manner of BitmapData.perlinNoise's fractal grey channel.
function makeNoise(width, height, { baseX, baseY, octaves, seedUpperBound }) {
  const seed = Math.floor(Math.random() * seedUpperBound);
  const values = new Uint8Array(width * height);
  const smooth = (t) => t * t * (3 - 2 * t);
  const interpolate = (a, b, t) => a + (b - a) * t;
  function gradient(column, row, dx, dy) {
    let hash = Math.imul(column, 374761393) + Math.imul(row, 668265263) + seed;
    hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
    return ((hash & 1) ? dx : -dx) + ((hash & 2) ? dy : -dy);
  }
  for (let y = 0, pixel = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, pixel += 1) {
      let total = 0;
      for (let octave = 0, frequency = 1; octave < octaves; octave += 1, frequency *= 2) {
        const u = x * frequency / baseX;
        const v = y * frequency / baseY;
        const column = Math.floor(u);
        const row = Math.floor(v);
        const dx = u - column;
        const dy = v - row;
        const sx = smooth(dx);
        const sy = smooth(dy);
        const top = interpolate(gradient(column, row, dx, dy), gradient(column + 1, row, dx - 1, dy), sx);
        const bottom = interpolate(gradient(column, row + 1, dx, dy - 1), gradient(column + 1, row + 1, dx - 1, dy - 1), sx);
        total += interpolate(top, bottom, sy) / frequency;
      }
      values[pixel] = Math.max(0, Math.min(255, Math.round(128 + total * 100)));
    }
  }
  return values;
}

/**
 * burnIn(node, timing, signal) → Promise, settled when `node` is whole.
 * timing: sources.json battle.transition (width, height, framesPerSecond, mask, thresholdFactor, thresholdMax,
 * thresholdUpdates). `node` lies over the scene it replaces and shows through the burnt part of that scene.
 */
export function burnIn(node, timing, signal) {
  return new Promise((resolve) => {
    const settle = () => {
      node.style.maskImage = '';
      node.style.maskSize = '';
      delete node.dataset.burn;
      resolve();
    };
    if (!timing || signal?.aborted || matchMedia('(prefers-reduced-motion: reduce)').matches) { settle(); return; }
    const canvas = document.createElement('canvas');
    // The mask is sampled at half the authored size and stretched over the node.
    canvas.width = timing.width / 2;
    canvas.height = timing.height / 2;
    const context = canvas.getContext('2d');
    if (!context) { settle(); return; }
    const pixels = context.createImageData(canvas.width, canvas.height);
    const noise = makeNoise(canvas.width, canvas.height, { ...timing.mask, baseX: timing.mask.baseX / 2, baseY: timing.mask.baseY / 2 });
    const frameMs = 1000 / timing.framesPerSecond;
    let frame = 0;
    let threshold = 0;
    let request = 0;
    const started = performance.now();
    const stop = () => {
      cancelAnimationFrame(request);
      signal?.removeEventListener('abort', stop);
      settle();
    };
    const paint = () => {
      const gray = threshold / 0x010101;
      for (let pixel = 0; pixel < noise.length; pixel += 1) pixels.data[pixel * 4 + 3] = noise[pixel] > gray ? 0 : 255;
      context.putImageData(pixels, 0, 0);
      node.style.maskImage = `url("${canvas.toDataURL()}")`;
    };
    const advance = (now) => {
      if (signal?.aborted) { stop(); return; }
      const reached = Math.floor((now - started) / frameMs);
      if (reached >= timing.thresholdUpdates) { stop(); return; }
      if (frame < reached) {
        while (frame < reached) {
          threshold = Math.floor(threshold + (timing.thresholdMax - threshold) * timing.thresholdFactor);
          frame += 1;
        }
        paint();
      }
      request = requestAnimationFrame(advance);
    };
    node.dataset.burn = 'burning';
    node.style.maskSize = '100% 100%';
    paint();
    signal?.addEventListener('abort', stop, { once: true });
    request = requestAnimationFrame(advance);
  });
}
