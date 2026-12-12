// The Canvas 2D renderer of a movie (flash-movie.js), for a browser without WebGL 2: filters and colour transforms
// work on pixels read back from the canvas, so a frame with blur or glow can take tens of milliseconds. flash-gl.js is
// the renderer every current browser uses.
import {
  BLEND, IDENTITY, NO_TINT, buttonRecords, blurSigma, clampByte, concat, contentBox, contentSignature, css, drawShape,
  filterReach, maskPath, surface, tinted, tintedImage,
} from './flash-shape.js';

// two axes differ (a motion blur) is filtered here on premultiplied pixels.
function boxBlur(layer, sizeX, sizeY, passes) {
  const { width, height } = layer;
  const pixels = layer.context.getImageData(0, 0, width, height);
  const { data } = pixels;
  let from = new Float32Array(data.length);
  let to = new Float32Array(data.length);
  for (let offset = 0; offset < data.length; offset += 4) {
    const alpha = data[offset + 3] / 255;
    from[offset] = data[offset] * alpha;
    from[offset + 1] = data[offset + 1] * alpha;
    from[offset + 2] = data[offset + 2] * alpha;
    from[offset + 3] = data[offset + 3];
  }
  // One box pass along lines of `count` pixels, `step` floats apart; four channels per running sum.
  const run = (source, target, size, count, lines, step, lineStep) => {
    const before = Math.floor((size - 1) / 2);
    const after = size - 1 - before;
    const first = Math.min(after, count - 1);
    for (let line = 0; line < lines; line += 1) {
      const base = line * lineStep;
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (let index = 0, at = base; index <= first; index += 1, at += step) {
        r += source[at]; g += source[at + 1]; b += source[at + 2]; a += source[at + 3];
      }
      for (let index = 0, at = base; index < count; index += 1, at += step) {
        target[at] = r / size; target[at + 1] = g / size; target[at + 2] = b / size; target[at + 3] = a / size;
        const leaving = index - before;
        const entering = index + after + 1;
        if (leaving >= 0) {
          const out = base + leaving * step;
          r -= source[out]; g -= source[out + 1]; b -= source[out + 2]; a -= source[out + 3];
        }
        if (entering < count) {
          const into = base + entering * step;
          r += source[into]; g += source[into + 1]; b += source[into + 2]; a += source[into + 3];
        }
      }
    }
  };
  for (let pass = 0; pass < Math.max(1, passes); pass += 1) {
    if (sizeX > 1) { run(from, to, sizeX, width, height, 4, width * 4); [from, to] = [to, from]; }
    if (sizeY > 1) { run(from, to, sizeY, height, width, width * 4, 4); [from, to] = [to, from]; }
  }
  for (let offset = 0; offset < data.length; offset += 4) {
    const alpha = from[offset + 3];
    if (alpha <= 0) { data[offset] = data[offset + 1] = data[offset + 2] = data[offset + 3] = 0; continue; }
    const scale = 255 / alpha;
    data[offset] = from[offset] * scale;
    data[offset + 1] = from[offset + 1] * scale;
    data[offset + 2] = from[offset + 2] * scale;
    data[offset + 3] = alpha;
  }
  layer.context.putImageData(pixels, 0, 0);
}

const copy = (context, layer, x = 0, y = 0) => context.drawImage(layer.canvas, 0, 0, layer.width, layer.height, x, y, layer.width, layer.height);

/** A blurred copy of `layer`, moved by `offset` device pixels. */
function blurred(state, layer, filter, offset = [0, 0]) {
  const next = state.borrow(layer.width, layer.height);
  const [sizeX, sizeY] = [filter.blurX * state.pixel, filter.blurY * state.pixel];
  if (Math.abs(sizeX - sizeY) <= 1) {
    const sigma = blurSigma((sizeX + sizeY) / 2, filter.passes);
    next.context.filter = sigma > 0.05 ? `blur(${sigma}px)` : 'none';
    copy(next.context, layer, offset[0], offset[1]);
    next.context.filter = 'none';
  } else {
    copy(next.context, layer, offset[0], offset[1]);
    boxBlur(next, Math.max(1, Math.round(sizeX)), Math.max(1, Math.round(sizeY)), filter.passes);
  }
  return next;
}

function applyFilters(state, layer, filters) {
  let current = layer;
  const { width, height } = layer;
  for (const filter of filters) {
    if (filter.type === 'blur') {
      const next = blurred(state, current, filter);
      state.release(current);
      current = next;
    } else if (filter.type === 'glow' || filter.type === 'dropShadow') {
      const offset = filter.type === 'dropShadow'
        ? [Math.cos(filter.angle) * filter.distance * state.pixel, Math.sin(filter.angle) * filter.distance * state.pixel] : [0, 0];
      const halo = blurred(state, current, filter, offset);
      // An inner glow is the colour wherever the blurred object is thin, kept inside the object.
      halo.context.globalCompositeOperation = filter.inner ? 'source-out' : 'source-in';
      halo.context.fillStyle = css(filter.color, NO_TINT);
      halo.context.fillRect(0, 0, width, height);
      halo.context.globalCompositeOperation = 'source-over';
      const next = state.borrow(width, height);
      // The strength multiplies the halo's alpha; adding premultiplied copies does the same and saturates at 1.
      const strengthen = target => {
        target.globalCompositeOperation = 'lighter';
        for (let strength = filter.strength; strength > 0; strength -= 1) {
          target.globalAlpha = Math.min(1, strength);
          copy(target, halo);
        }
        target.globalAlpha = 1;
        target.globalCompositeOperation = 'source-over';
      };
      if (filter.inner) {
        const strong = state.borrow(width, height);
        strengthen(strong.context);
        copy(next.context, current);
        next.context.globalCompositeOperation = filter.knockout ? 'source-in' : 'source-atop';
        copy(next.context, strong);
        next.context.globalCompositeOperation = 'source-over';
        state.release(strong);
      } else {
        strengthen(next.context);
        if (filter.knockout) next.context.globalCompositeOperation = 'destination-out';
        copy(next.context, current);
        next.context.globalCompositeOperation = 'source-over';
      }
      state.release(halo);
      state.release(current);
      current = next;
    } else if (filter.type === 'colorMatrix') {
      const pixels = current.context.getImageData(0, 0, width, height);
      const { data } = pixels;
      const m = filter.matrix;
      for (let offset = 0; offset < data.length; offset += 4) {
        if (!data[offset + 3]) continue;
        const [r, g, b, a] = [data[offset], data[offset + 1], data[offset + 2], data[offset + 3]];
        data[offset] = clampByte(m[0] * r + m[1] * g + m[2] * b + m[3] * a + m[4]);
        data[offset + 1] = clampByte(m[5] * r + m[6] * g + m[7] * b + m[8] * a + m[9]);
        data[offset + 2] = clampByte(m[10] * r + m[11] * g + m[12] * b + m[13] * a + m[14]);
        data[offset + 3] = clampByte(m[15] * r + m[16] * g + m[17] * b + m[18] * a + m[19]);
      }
      current.context.putImageData(pixels, 0, 0);
    }
  }
  return current;
}

function drawContent(state, target, child, matrix, tint) {
  const { loaded } = state;
  const { context } = target;
  const definition = loaded.movie.dictionary.get(child.id);
  if (!definition) return;
  if (definition.type === 'sprite') drawTimeline(state, target, child.clip, matrix, tint);
  else if (definition.type === 'button') {
    for (const record of buttonRecords(child, child.buttonState ?? 1)) {
      drawChild(state, target, record, concat(matrix, record.matrix), tinted(tint, record.tint));
    }
  } else if (definition.type === 'shape' || definition.type === 'morph') {
    drawShape(context, loaded, definition, definition.type === 'morph' ? child.ratio ?? 0 : null, matrix, tint, state.pixel);
  } else if (definition.type === 'bitmap') {
    const image = tintedImage(loaded, child.id, tint);
    if (!image) return;
    context.setTransform(...matrix);
    context.globalAlpha = clampByte(255 * tint[3] + tint[7]) / 255;
    context.drawImage(image, 0, 0);
    context.globalAlpha = 1;
  }
}

function drawChild(state, target, child, matrix, tint) {
  const blend = child.blend > 1 ? child.blend : 0;
  if (!blend && !child.filters?.length) { drawContent(state, target, child, matrix, tint); return; }
  // Flash renders a filtered or blended object on its own surface first; the colour transform then applies to the
  // whole. The surface covers only what the object and its filters can reach on the target.
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  contentBox(state, child, matrix, box);
  const reach = filterReach(child.filters) * state.pixel + 2;
  const left = Math.max(0, Math.floor(box[0] - reach));
  const top = Math.max(0, Math.floor(box[1] - reach));
  const width = Math.min(target.width, Math.ceil(box[2] + reach)) - left;
  const height = Math.min(target.height, Math.ceil(box[3] + reach)) - top;
  if (!(width > 0 && height > 0)) return;
  const alphaOnly = tint[0] === 1 && tint[1] === 1 && tint[2] === 1 && !tint[4] && !tint[5] && !tint[6] && !tint[7];
  // A filtered copy of an object that this frame has already filtered at the same sub-pixel offset and crop (a cut-in
  // that repeats one blurred sprite across the stage) reuses that surface: the filters are the slow part.
  const shared = child.filters?.length && alphaOnly && blend !== 10;
  const key = shared ? `${contentSignature(state, child)}|${matrix.slice(0, 4)}|${matrix[4] - left}|${matrix[5] - top}|`
    + `${width}x${height}|${left === 0 ? box[0] : ''}|${top === 0 ? box[1] : ''}` : null;
  let layer = shared ? state.filtered.get(key) : null;
  if (!layer) {
    layer = state.borrow(width, height);
    drawContent(state, layer, child, [matrix[0], matrix[1], matrix[2], matrix[3], matrix[4] - left, matrix[5] - top], NO_TINT);
    layer.context.setTransform(1, 0, 0, 1, 0, 0);
    if (child.filters?.length) layer = applyFilters(state, layer, child.filters);
    if (shared) { state.filtered.set(key, layer); layer.kept = true; }
  }
  const { context } = target;
  context.setTransform(1, 0, 0, 1, 0, 0);
  if (!alphaOnly) {
    const pixels = layer.context.getImageData(0, 0, width, height);
    const { data } = pixels;
    for (let offset = 0; offset < data.length; offset += 4) {
      if (!data[offset + 3]) continue;
      data[offset] = clampByte(data[offset] * tint[0] + tint[4]);
      data[offset + 1] = clampByte(data[offset + 1] * tint[1] + tint[5]);
      data[offset + 2] = clampByte(data[offset + 2] * tint[2] + tint[6]);
      data[offset + 3] = clampByte(data[offset + 3] * tint[3] + tint[7]);
    }
    layer.context.putImageData(pixels, 0, 0);
  } else context.globalAlpha = Math.max(0, Math.min(1, tint[3]));
  if (blend === 10) {
    layer.context.globalCompositeOperation = 'source-in';
    layer.context.fillStyle = '#fff';
    layer.context.fillRect(0, 0, width, height);
    layer.context.globalCompositeOperation = 'source-over';
    context.globalCompositeOperation = 'difference';
  } else context.globalCompositeOperation = BLEND[blend] ?? 'source-over';
  copy(context, layer, left, top);
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';
  if (!layer.kept) state.release(layer);
}

function drawTimeline(state, target, timeline, matrix, tint) {
  const { context } = target;
  const masks = [];
  for (const [depth, child] of [...timeline.children].sort((left, right) => left[0] - right[0])) {
    while (masks.length && depth > masks[masks.length - 1]) { masks.pop(); context.restore(); }
    if (child.visible === false) continue;
    const childMatrix = concat(matrix, child.matrix);
    if (child.clipDepth !== undefined) {
      const path = new Path2D();
      maskPath(state.loaded, path, child, childMatrix);
      context.save();
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.clip(path, 'nonzero');
      masks.push(child.clipDepth);
      continue;
    }
    drawChild(state, target, child, childMatrix, tinted(tint, child.tint));
  }
  while (masks.length) { masks.pop(); context.restore(); }
}

/**
 * A playing instance of a loaded cut-in. `draw` paints the current frame at `scale` device pixels per stage pixel,
 * and `step` moves every playing timeline one frame on; the root stops on its last frame as FeatImage's movie does.

/** Paints the root timeline of `loaded` on a 2D context at `scale` device pixels per stage pixel. */
export function drawCanvas(loaded, root, context, scale, spare) {
  const { canvas } = context;
  const state = {
    loaded, pixel: scale,
    // A spare surface is reused when it is large enough; only its top-left width × height is ever read.
    borrow(width, height) {
      const layer = spare.pop() ?? (() => { const made = surface(width, height); return { canvas: made, context: made.getContext('2d') }; })();
      if (layer.canvas.width < width || layer.canvas.height < height) {
        layer.canvas.width = Math.max(layer.canvas.width, width);
        layer.canvas.height = Math.max(layer.canvas.height, height);
      }
      layer.width = width;
      layer.height = height;
      layer.context.setTransform(1, 0, 0, 1, 0, 0);
      layer.context.globalAlpha = 1;
      layer.context.globalCompositeOperation = 'source-over';
      layer.context.filter = 'none';
      layer.context.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
      return layer;
    },
    release(layer) { if (spare.length < 8) spare.push(layer); },
    filtered: new Map(),
  };
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  drawTimeline(state, { context, width: canvas.width, height: canvas.height }, root, [scale, 0, 0, scale, 0, 0], NO_TINT);
  context.restore();
  for (const layer of state.filtered.values()) { layer.kept = false; state.release(layer); }
}
