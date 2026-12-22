// Shared by the movie renderers (flash-gl.js, flash-canvas.js): matrices, colour transforms, vector shapes drawn
// with Canvas 2D paths, and the bounds and signatures of display objects. A movie is the data of an original SWF
// that tools/legacy-web/bake_swf_art.mjs exported (see flash-movie.js); nothing here reads a SWF.
const IDENTITY = [1, 0, 0, 1, 0, 0];
const NO_TINT = [1, 1, 1, 1, 0, 0, 0, 0];
const GRADIENT_EXTENT = 16384 / 20;
// SWF blend modes that canvas compositing has directly; 10 (invert) is drawn as a white difference.
const BLEND = { 3: 'multiply', 4: 'screen', 5: 'lighten', 6: 'darken', 7: 'difference', 8: 'lighter', 13: 'overlay', 14: 'hard-light' };
const CAPS = ['round', 'butt', 'square'];
const JOINS = ['round', 'bevel', 'miter'];

const concat = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
const tinted = (parent, child) => [
  parent[0] * child[0], parent[1] * child[1], parent[2] * child[2], parent[3] * child[3],
  parent[0] * child[4] + parent[4], parent[1] * child[5] + parent[5], parent[2] * child[6] + parent[6], parent[3] * child[7] + parent[7],
];
const plainAlpha = tint => tint[0] === 1 && tint[1] === 1 && tint[2] === 1 && !tint[4] && !tint[5] && !tint[6];
const clampByte = value => (value < 0 ? 0 : value > 255 ? 255 : value);
const lerp = (from, to, ratio) => from + (to - from) * ratio;
const lerpList = (from, to, ratio) => from.map((value, index) => lerp(value, to[index], ratio));

function css(color, tint) {
  const channel = index => Math.round(clampByte(color[index] * tint[index] + tint[4 + index]));
  return `rgba(${channel(0)},${channel(1)},${channel(2)},${clampByte(color[3] * tint[3] + tint[7]) / 255})`;
}

function surface(width, height) {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(width, height);
  return Object.assign(document.createElement('canvas'), { width, height });
}

// --- shapes ----------------------------------------------------------------------------------------------------------

const at = (edge, index, ratio) => (ratio === null ? edge[index] : lerp(edge[index], edge[index + 6], ratio)) / 20;

function segment(path, edge, ratio) {
  if (edge[2] === null) path.lineTo(at(edge, 4, ratio), at(edge, 5, ratio));
  else path.quadraticCurveTo(at(edge, 2, ratio), at(edge, 3, ratio), at(edge, 4, ratio), at(edge, 5, ratio));
}

function fillPath(edges, ratio) {
  const morph = ratio !== null;
  const startKey = edge => (morph ? `${edge[0]},${edge[1]},${edge[6]},${edge[7]}` : `${edge[0]},${edge[1]}`);
  const endKey = edge => (morph ? `${edge[4]},${edge[5]},${edge[10]},${edge[11]}` : `${edge[4]},${edge[5]}`);
  const starts = new Map();
  edges.forEach((edge, index) => {
    const key = startKey(edge);
    if (!starts.has(key)) starts.set(key, []);
    starts.get(key).push(index);
  });
  const used = new Uint8Array(edges.length);
  const path = new Path2D();
  for (let index = 0; index < edges.length; index += 1) {
    if (used[index]) continue;
    let edge = edges[index];
    used[index] = 1;
    const first = startKey(edge);
    path.moveTo(at(edge, 0, ratio), at(edge, 1, ratio));
    for (;;) {
      segment(path, edge, ratio);
      const key = endKey(edge);
      if (key === first) break;
      const candidates = starts.get(key);
      let next = -1;
      while (candidates?.length) {
        const candidate = candidates.pop();
        if (!used[candidate]) { next = candidate; break; }
      }
      if (next < 0) break;
      used[next] = 1;
      edge = edges[next];
    }
    path.closePath();
  }
  return path;
}

function linePath(edges, ratio) {
  const path = new Path2D();
  let last;
  for (const edge of edges) {
    const from = [at(edge, 0, ratio), at(edge, 1, ratio)];
    if (!last || last[0] !== from[0] || last[1] !== from[1]) path.moveTo(from[0], from[1]);
    segment(path, edge, ratio);
    last = [at(edge, 4, ratio), at(edge, 5, ratio)];
  }
  return path;
}

function inverse([a, b, c, d, tx, ty]) {
  const determinant = a * d - b * c;
  if (Math.abs(determinant) < 1e-12) return null;
  return [d / determinant, -b / determinant, -c / determinant, a / determinant,
    (c * ty - d * tx) / determinant, (b * tx - a * ty) / determinant];
}

/** A fill or line style at one tween ratio (null for a plain shape). */
function styleAt(style, ratio) {
  if (ratio === null || !style) return style;
  const result = { ...style };
  if (style.endColor) result.color = lerpList(style.color, style.endColor, ratio);
  if (style.endMatrix) result.matrix = lerpList(style.matrix, style.endMatrix, ratio);
  if (style.endWidth !== undefined) result.width = lerp(style.width, style.endWidth, ratio);
  if (style.endFocal !== undefined) result.focal = lerp(style.focal, style.endFocal, ratio);
  if (style.stops?.[0]?.endColor) {
    result.stops = style.stops.map(stop => ({ ratio: lerp(stop.ratio, stop.endRatio, ratio), color: lerpList(stop.color, stop.endColor, ratio) }));
  }
  if (style.fill) result.fill = styleAt(style.fill, ratio);
  return result;
}

function compile(loaded, definition, ratio) {
  const morph = definition.type === 'morph';
  const key = morph ? Math.round(ratio * 65535) : 0;
  let cache = loaded.paths.get(definition);
  if (!cache) loaded.paths.set(definition, cache = new Map());
  if (cache.has(key)) return cache.get(key);
  const use = morph ? ratio : null;
  const layers = definition.layers.map(layer => ({
    fills: layer.fills.map(({ style, edges }) => {
      const path = fillPath(edges, use);
      const current = styleAt(style, use);
      let local = null;
      if (current.type === 'linear' || current.type === 'radial') {
        // Canvas gradients take no matrix: the path is moved into the gradient's own space instead.
        const back = inverse(current.matrix);
        if (back) { local = new Path2D(); local.addPath(path, new DOMMatrix(back)); }
      }
      return { style: current, path, local };
    }),
    lines: layer.lines.map(({ style, edges }) => ({ style: styleAt(style, use), path: linePath(edges, use) })),
  }));
  if (cache.size > 96) cache.delete(cache.keys().next().value);
  cache.set(key, layers);
  return layers;
}

function tintedImage(loaded, id, tint) {
  const image = loaded.images.get(id);
  if (!image || (plainAlpha(tint) && !tint[7])) return image;
  const key = `${id}:${tint.map(value => Math.round(value * 256)).join(',')}`;
  const { tints } = loaded;
  if (tints.has(key)) return tints.get(key);
  const canvas = surface(image.width, image.height);
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const { data } = pixels;
  for (let offset = 0; offset < data.length; offset += 4) {
    if (!data[offset + 3]) continue;
    data[offset] = clampByte(data[offset] * tint[0] + tint[4]);
    data[offset + 1] = clampByte(data[offset + 1] * tint[1] + tint[5]);
    data[offset + 2] = clampByte(data[offset + 2] * tint[2] + tint[6]);
  }
  context.putImageData(pixels, 0, 0);
  if (tints.size >= 12) tints.delete(tints.keys().next().value);
  tints.set(key, canvas);
  return canvas;
}

function paint(context, loaded, style, tint, bounds) {
  if (style.type === 'solid') return css(style.color, tint);
  if (style.type === 'bitmap') {
    const image = tintedImage(loaded, style.bitmap, tint);
    if (!image) return null;
    const pattern = context.createPattern(image, style.repeat ? 'repeat' : 'no-repeat');
    const [a, b, c, d, tx, ty] = style.matrix;
    pattern.setTransform(new DOMMatrix([a / 20, b / 20, c / 20, d / 20, tx, ty]));
    return pattern;
  }
  const gradient = style.type === 'linear'
    ? context.createLinearGradient(-GRADIENT_EXTENT, 0, GRADIENT_EXTENT, 0)
    : context.createRadialGradient(style.focal * GRADIENT_EXTENT, 0, 0, 0, 0, GRADIENT_EXTENT);
  let last = 0;
  for (const stop of style.stops) {
    last = Math.max(last, Math.min(1, stop.ratio / 255));
    gradient.addColorStop(last, css(stop.color, tint));
  }
  return gradient;
}

/** With `coverage`, only the fills' outlines are drawn, in opaque white: the shape as a mask sees it. */
function drawShape(context, loaded, definition, ratio, matrix, tint, pixel, coverage = false) {
  context.setTransform(...matrix);
  for (const layer of compile(loaded, definition, ratio)) {
    if (coverage) {
      context.fillStyle = '#fff';
      for (const { path } of layer.fills) context.fill(path, 'nonzero');
      continue;
    }
    for (const { style, path, local } of layer.fills) {
      const fill = paint(context, loaded, style, tint);
      if (!fill) continue;
      context.fillStyle = fill;
      if (style.type === 'bitmap') {
        context.globalAlpha = clampByte(255 * tint[3] + tint[7]) / 255;
        context.imageSmoothingEnabled = true;
        context.imageSmoothingQuality = 'high';
        context.fill(path, 'evenodd');
        context.globalAlpha = 1;
      } else if (local) {
        context.save();
        context.transform(...style.matrix);
        context.fill(local, 'evenodd');
        context.restore();
      } else context.fill(path, 'evenodd');
    }
    for (const { style, path } of layer.lines) {
      const stroke = style.fill ? paint(context, loaded, style.fill.type === 'solid' ? style.fill : { type: 'solid', color: style.fill.stops?.[0]?.color ?? [0, 0, 0, 255] }, tint)
        : css(style.color, tint);
      if (!stroke) continue;
      context.strokeStyle = stroke;
      // A hairline stays one device pixel wide.
      const scale = Math.sqrt(Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2])) || 1;
      context.lineWidth = Math.max(style.width, pixel / scale);
      context.lineCap = CAPS[style.startCap] ?? 'round';
      context.lineJoin = JOINS[style.join] ?? 'round';
      context.miterLimit = style.miterLimit ?? 3;
      context.stroke(path);
    }
  }
}

// --- drawing ---------------------------------------------------------------------------------------------------------

function maskPath(loaded, path, child, matrix) {
  const definition = loaded.movie.dictionary.get(child.id);
  if (!definition) return;
  if (definition.type === 'sprite') {
    for (const [, nested] of [...child.clip.children].sort((left, right) => left[0] - right[0])) {
      maskPath(loaded, path, nested, concat(matrix, nested.matrix));
    }
  } else if (definition.type === 'shape' || definition.type === 'morph') {
    for (const layer of compile(loaded, definition, child.ratio ?? 0)) {
      for (const fill of layer.fills) path.addPath(fill.path, new DOMMatrix(matrix));
    }
  }
}

function blurSigma(size, passes) {
  return Math.sqrt(Math.max(1, passes) * Math.max(0, size * size - 1) / 12);
}

// How far a filter chain can paint outside the object, in stage pixels.
function filterReach(filters) {
  let reach = 0;
  for (const filter of filters ?? []) {
    if (!('blurX' in filter)) continue;
    reach += Math.ceil(Math.max(filter.blurX, filter.blurY) * Math.max(1, filter.passes) / 2) + 2;
    if (filter.type === 'dropShadow') reach += Math.ceil(Math.abs(filter.distance));
  }
  return reach;
}

function extend(box, matrix, [left, top, right, bottom]) {
  for (const [x, y] of [[left, top], [right, top], [left, bottom], [right, bottom]]) {
    const px = matrix[0] * x + matrix[2] * y + matrix[4];
    const py = matrix[1] * x + matrix[3] * y + matrix[5];
    if (px < box[0]) box[0] = px;
    if (py < box[1]) box[1] = py;
    if (px > box[2]) box[2] = px;
    if (py > box[3]) box[3] = py;
  }
}

/** Grows `box` to the device-pixel bounds of everything `child` can paint under `matrix`. */
/** The records a button shows in one state (1 up, 2 over, 4 down, 8 hit), lowest depth first. */
function buttonRecords(child, buttonState) {
  return (child.records ?? []).filter(record => record.states & buttonState).sort((left, right) => left.depth - right.depth);
}

function contentBox(state, child, matrix, box) {
  const definition = state.loaded.movie.dictionary.get(child.id);
  if (!definition) return;
  if (definition.type === 'sprite') {
    for (const nested of child.clip.children.values()) {
      if (nested.clipDepth !== undefined || nested.visible === false) continue;
      const nestedMatrix = concat(matrix, nested.matrix);
      if (!nested.filters?.length) { contentBox(state, nested, nestedMatrix, box); continue; }
      const inner = [Infinity, Infinity, -Infinity, -Infinity];
      contentBox(state, nested, nestedMatrix, inner);
      if (inner[0] > inner[2]) continue;
      const reach = filterReach(nested.filters) * state.pixel;
      extend(box, IDENTITY, [inner[0] - reach, inner[1] - reach, inner[2] + reach, inner[3] + reach]);
    }
  } else if (definition.type === 'button') {
    for (const record of buttonRecords(child, child.buttonState ?? 1)) contentBox(state, record, concat(matrix, record.matrix), box);
  } else if (definition.type === 'shape') extend(box, matrix, definition.bounds);
  else if (definition.type === 'morph') { extend(box, matrix, definition.bounds); extend(box, matrix, definition.endBounds); }
  else if (definition.type === 'bitmap') {
    const image = state.loaded.images.get(child.id);
    if (image) extend(box, matrix, [0, 0, image.width, image.height]);
  }
}

// Flash's blur is a box filter run once per quality pass. Canvas has only an isotropic Gaussian, so a blur whose
// Identity numbers for filter lists, so that a signature can name one without serialising it.
const objectIds = new WeakMap();
let lastObjectId = 0;
const objectId = object => {
  if (!object) return 0;
  if (!objectIds.has(object)) objectIds.set(object, ++lastObjectId);
  return objectIds.get(object);
};

/**
 * A string that is equal for two children exactly when they paint the same pixels under the same matrix. The outer
 * child's own matrix and colour transform are left out: the caller keys on the full matrix and tints afterwards.
 */
function contentSignature(state, child, outer = true) {
  const definition = state.loaded.movie.dictionary.get(child.id);
  let text = `${child.id}:${child.ratio ?? 0}:${objectId(child.filters)}:${child.blend ?? 0}:${child.visible !== false}:`
    + `${child.clipDepth ?? ''}${outer ? '' : `:${child.matrix}:${child.tint}`}`;
  if (definition?.type === 'sprite' && child.clip) {
    text += `[${child.clip.frame}`;
    for (const [depth, nested] of child.clip.children) text += `,${depth}=${contentSignature(state, nested, false)}`;
    text += ']';
  } else if (definition?.type === 'button') {
    text += `{${child.buttonState ?? 1}`;
    for (const record of buttonRecords(child, child.buttonState ?? 1)) text += `,${contentSignature(state, record, false)}`;
    text += '}';
  }
  return text;
}

export {
  IDENTITY, NO_TINT, BLEND, concat, tinted, plainAlpha, clampByte, css, surface, inverse, compile, paint, drawShape,
  tintedImage, maskPath, blurSigma, filterReach, extend, buttonRecords, contentBox, contentSignature,
};
