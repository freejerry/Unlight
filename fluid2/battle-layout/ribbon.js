import { BATTLE_FPS, stageFramesBetween } from '../stage-clock.js';

// Draw each frame and its edge extensions together, so fractional viewport zoom cannot leave a seam between them.
export function createBattleRibbon(art, source, animation) {
  const canvas = document.createElement('canvas');
  canvas.className = 'quest-battle-ribbon';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.top = `${source.y}px`;
  canvas.height = source.height;
  const context = canvas.getContext('2d');
  const edge = document.createElement('canvas');
  edge.width = 1;
  edge.height = source.height;
  const edgeContext = edge.getContext('2d');
  if (!context || !edgeContext) return { canvas, cancel() {} };

  const frame = new Image();
  frame.src = new URL(source.file, art);
  let sheet;
  let startedAt;
  let previousFrame;
  let request;
  let active = true;

  function paint(time) {
    const root = document.documentElement.style;
    const fieldLeft = parseFloat(root.getPropertyValue('--layout-field-left'));
    const fieldRight = parseFloat(root.getPropertyValue('--layout-field-right'));
    const left = Math.floor(Math.min(source.x, Number.isFinite(fieldLeft) ? fieldLeft : source.x));
    const right = Math.ceil(Math.max(source.x + source.width, Number.isFinite(fieldRight) ? fieldRight : source.x + source.width));
    const width = right - left;
    const elapsed = sheet ? Math.floor(stageFramesBetween(startedAt, time) * animation.framesPerSecond / BATTLE_FPS) : -1;
    const index = sheet ? (animation.loop ? elapsed % animation.frameCount : Math.min(elapsed, animation.frameCount - 1)) : -1;
    const x = source.x - left;
    if (previousFrame === index && canvas.width === width && parseFloat(canvas.style.left) === left) return;
    if (!sheet && !frame.naturalWidth) return;
    previousFrame = index;
    if (canvas.width !== width) canvas.width = width;
    canvas.style.left = `${left}px`;
    const sx = sheet ? index % animation.columns * animation.width : 0;
    const sy = sheet ? Math.floor(index / animation.columns) * animation.height : 0;
    const sw = sheet ? animation.width : frame.naturalWidth;
    const sh = sheet ? animation.height : frame.naturalHeight;
    const bitmap = sheet ?? frame;
    function extendEdge(sourceX, destinationX, destinationWidth) {
      // Isolate the column so stretching it cannot sample the neighbouring tile in the animation atlas.
      edgeContext.clearRect(0, 0, 1, source.height);
      edgeContext.drawImage(bitmap, sourceX, sy, 1, sh, 0, 0, 1, source.height);
      context.drawImage(edge, destinationX, 0, destinationWidth, source.height);
    }

    context.clearRect(0, 0, width, source.height);
    context.imageSmoothingEnabled = false;
    if (x > 0) extendEdge(sx, 0, x);
    context.drawImage(bitmap, sx, sy, sw, sh, x, 0, source.width, source.height);
    const end = x + source.width;
    if (end < width) extendEdge(sx + sw - 1, end, width - end);
  }

  const resize = () => paint(performance.now());
  const animateFrame = time => {
    paint(time);
    if (animation.loop || previousFrame < animation.frameCount - 1) request = requestAnimationFrame(animateFrame);
  };
  window.addEventListener('fluid2handlayoutchange', resize);
  void frame.decode().then(() => { if (active) resize(); }).catch(() => {});
  if (animation) {
    const atlas = new Image();
    atlas.src = new URL(animation.file, art);
    void atlas.decode().then(() => {
      if (!active) return;
      sheet = atlas;
      startedAt = performance.now();
      resize();
      request = requestAnimationFrame(animateFrame);
    }).catch(() => {});
  }
  return {
    canvas,
    cancel() {
      active = false;
      cancelAnimationFrame(request);
      window.removeEventListener('fluid2handlayoutchange', resize);
      // The visible canvas may be fading out. Its source images and sampling
      // canvas are no longer needed once the last frame has been painted.
      frame.removeAttribute('src');
      sheet?.removeAttribute('src');
      sheet = undefined;
      edge.width = edge.height = 0;
    },
  };
}
