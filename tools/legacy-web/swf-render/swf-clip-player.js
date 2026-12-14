// Plays a cut-in parsed by swf-clip.js on a 2D canvas: nested timelines with their stop() scripts, shapes, shape
// tweens, bitmap and gradient fills, colour transforms, masks, blend modes and the blur and glow filters.
import { parseSwfClip } from './swf-clip.js';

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

// --- bitmaps ---------------------------------------------------------------------------------------------------------

function unpremultiply(data) {
  for (let offset = 0; offset < data.length; offset += 4) {
    const alpha = data[offset + 3];
    if (alpha === 255) continue;
    if (!alpha) { data[offset] = 0; data[offset + 1] = 0; data[offset + 2] = 0; continue; }
    data[offset] = Math.min(255, Math.round(data[offset] * 255 / alpha));
    data[offset + 1] = Math.min(255, Math.round(data[offset + 1] * 255 / alpha));
    data[offset + 2] = Math.min(255, Math.round(data[offset + 2] * 255 / alpha));
  }
}

export function jpegBytes(definition, tables) {
  let { data } = definition;
  // Old authoring tools wrote an end-of-image and a start-of-image marker ahead of or inside the stream.
  if (data[0] === 0xff && data[1] === 0xd9 && data[2] === 0xff && data[3] === 0xd8) data = data.subarray(4);
  if (definition.tables && tables?.length > 4) {
    const head = tables[tables.length - 2] === 0xff && tables[tables.length - 1] === 0xd9 ? tables.subarray(0, -2) : tables;
    const joined = new Uint8Array(head.length + data.length - 2);
    joined.set(head);
    joined.set(data.subarray(2), head.length);
    return joined;
  }
  for (let index = 2; index + 3 < data.length; index += 1) {
    if (data[index] === 0xff && data[index + 1] === 0xd9 && data[index + 2] === 0xff && data[index + 3] === 0xd8) {
      const joined = new Uint8Array(data.length - 4);
      joined.set(data.subarray(0, index));
      joined.set(data.subarray(index + 4), index);
      return joined;
    }
    if (data[index] === 0xff && data[index + 1] === 0xda) break;
  }
  return data;
}

async function decodeBitmap(movie, definition) {
  if (definition.format === 'jpeg') {
    const bytes = jpegBytes(definition, movie.jpegTables);
    const type = bytes[0] === 0x89 ? 'image/png' : bytes[0] === 0x47 ? 'image/gif' : 'image/jpeg';
    const picture = await createImageBitmap(new Blob([bytes], { type }));
    const canvas = surface(picture.width, picture.height);
    const context = canvas.getContext('2d');
    context.drawImage(picture, 0, 0);
    picture.close?.();
    if (definition.alpha?.length && type === 'image/jpeg') {
      const alpha = await movie.inflate(definition.alpha);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let index = 0; index < alpha.length && index * 4 < pixels.data.length; index += 1) pixels.data[index * 4 + 3] = alpha[index];
      unpremultiply(pixels.data);
      context.putImageData(pixels, 0, 0);
    }
    return canvas;
  }
  const { width, height, pixelFormat, colors, hasAlpha } = definition;
  const raw = await movie.inflate(definition.data);
  const pixels = new ImageData(width, height);
  const out = pixels.data;
  if (pixelFormat === 3) {
    const entry = hasAlpha ? 4 : 3;
    const stride = (width + 3) & ~3;
    const table = colors * entry;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const color = raw[table + y * stride + x] * entry;
        const offset = (y * width + x) * 4;
        out[offset] = raw[color]; out[offset + 1] = raw[color + 1]; out[offset + 2] = raw[color + 2];
        out[offset + 3] = hasAlpha ? raw[color + 3] : 255;
      }
    }
  } else if (pixelFormat === 5) {
    for (let index = 0; index < width * height; index += 1) {
      out[index * 4] = raw[index * 4 + 1]; out[index * 4 + 1] = raw[index * 4 + 2]; out[index * 4 + 2] = raw[index * 4 + 3];
      out[index * 4 + 3] = hasAlpha ? raw[index * 4] : 255;
    }
  } else throw new Error(`Unsupported lossless bitmap format ${pixelFormat}`);
  if (hasAlpha) unpremultiply(out);
  const canvas = surface(width, height);
  canvas.getContext('2d').putImageData(pixels, 0, 0);
  return canvas;
}

/** Fetches and parses one cut-in and decodes its bitmaps. */
export async function loadSwfClip(url, { signal } = {}) {
  const response = await fetch(url, { signal, redirect: 'error' });
  if (!response.ok) throw Object.assign(new Error('Original cut-in unavailable.'), { status: response.status });
  const movie = await parseSwfClip(new Uint8Array(await response.arrayBuffer()));
  const images = new Map();
  await Promise.all([...movie.dictionary].filter(([, definition]) => definition.type === 'bitmap').map(async ([id, definition]) => {
    try { images.set(id, await decodeBitmap(movie, definition)); } catch { /* A bitmap that cannot be decoded is left out. */ }
  }));
  return { movie, images, paths: new WeakMap(), tints: new Map() };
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

function drawShape(context, loaded, definition, ratio, matrix, tint, pixel) {
  context.setTransform(...matrix);
  for (const layer of compile(loaded, definition, ratio)) {
    for (const { style, path, local } of layer.fills) {
      const fill = paint(context, loaded, style, tint);
      if (!fill) continue;
      context.fillStyle = fill;
      if (style.type === 'bitmap') {
        context.globalAlpha = clampByte(255 * tint[3] + tint[7]) / 255;
        context.imageSmoothingEnabled = style.smooth;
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

// --- timelines -------------------------------------------------------------------------------------------------------

class Timeline {
  constructor(movie, definition) {
    this.movie = movie;
    this.frames = definition.frames;
    this.scripts = definition.scripts ?? new Map();
    this.frame = 0;
    this.playing = true;
    this.children = new Map();
    this.enter(1);
  }

  place(command) {
    const previous = this.children.get(command.depth);
    if (command.remove !== undefined) { this.children.delete(command.remove); return; }
    let child;
    if (command.move && previous) {
      child = command.id !== undefined && command.id !== previous.id ? { ...previous, id: command.id, clip: null } : previous;
    } else if (command.id !== undefined) {
      child = { id: command.id, matrix: IDENTITY, tint: NO_TINT, ratio: 0, clip: null };
    } else return;
    for (const key of ['matrix', 'ratio', 'clipDepth', 'filters', 'blend', 'visible', 'name']) if (command[key] !== undefined) child[key] = command[key];
    if (command.colorTransform) child.tint = command.colorTransform;
    const definition = this.movie.dictionary.get(child.id);
    if (definition?.type === 'sprite' && !child.clip) child.clip = new Timeline(this.movie, definition);
    if (definition?.type === 'button' && !child.records) {
      // A button starts in its up state; each sprite record keeps its own timeline.
      child.buttonState = 1;
      child.records = definition.records.map(record => {
        const nested = this.movie.dictionary.get(record.id);
        return { ...record, clip: nested?.type === 'sprite' ? new Timeline(this.movie, nested) : null };
      });
    }
    this.children.set(command.depth, child);
  }

  enter(number) {
    this.frame = number;
    for (const command of this.frames[number - 1] ?? []) {
      if (command.remove !== undefined) this.children.delete(command.remove);
      else this.place(command);
    }
    const script = this.scripts.get(number);
    if (!script) return;
    if (script.stop) this.playing = false;
    if (script.play) this.playing = true;
    if (Number.isInteger(script.goto) && script.goto >= 1 && script.goto <= this.frames.length && script.goto !== number) this.seek(script.goto);
  }

  /** Rebuilds the display list at a frame, keeping an instance whose depth still holds the same character. */
  seek(number) {
    const before = this.children;
    this.children = new Map();
    const scripts = this.scripts;
    this.scripts = new Map();
    for (let frame = 1; frame <= number; frame += 1) this.enter(frame);
    this.scripts = scripts;
    for (const [depth, child] of this.children) {
      const kept = before.get(depth);
      if (kept?.clip && kept.id === child.id) child.clip = kept.clip;
    }
    const script = scripts.get(number);
    if (script?.stop) this.playing = false;
  }

  advance() {
    const present = [...this.children.values()].flatMap(child => [child.clip, ...(child.records ?? []).map(record => record.clip)])
      .filter(Boolean);
    if (this.playing && this.frames.length > 1) {
      if (this.frame < this.frames.length) this.enter(this.frame + 1);
      else this.seek(1);
    }
    const current = new Set([...this.children.values()].flatMap(child => [child.clip, ...(child.records ?? []).map(record => record.clip)]));
    for (const clip of present) if (current.has(clip)) clip.advance();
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
 */
export function createSwfClipInstance(loaded) {
  const { movie } = loaded;
  const root = new Timeline(movie, { frames: movie.frames, scripts: movie.scripts });
  const spare = [];
  return {
    frameCount: movie.frames.length,
    frameRate: movie.frameRate,
    width: movie.width,
    height: movie.height,
    get frame() { return root.frame; },
    get playing() { return root.playing; },
    step() { root.advance(); },
    /** MovieClip#nextFrame on the root: enters the next frame (running its script) and stops there unless it plays. */
    nextFrame() {
      if (root.frame >= root.frames.length) return;
      root.playing = false;
      root.enter(root.frame + 1);
    },
    /** Every child on the root's display list. */
    children() { return [...root.children.values()]; },
    /** The root child placed under this instance name, or undefined. */
    child(name) { return [...root.children.values()].find(child => child.name === name); },
    /** Whether the stage point lies in the hit area of the named root button. */
    hits(name, x, y) {
      const box = this.hitBox(name);
      return Boolean(box) && x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
    },
    /** [left, top, right, bottom] of the named root button's hit area on the stage, or null. */
    hitBox(name) {
      const button = this.child(name);
      if (!button?.records) return null;
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      for (const record of buttonRecords(button, 8)) contentBox({ loaded, pixel: 1 }, record, concat(button.matrix, record.matrix), box);
      return box[0] <= box[2] ? box : null;
    },
    draw(context, scale = 1) {
      const { canvas } = context;
      const state = {
        loaded, pixel: scale,
        // A spare surface is reused when it is large enough; only its top-left width × height is ever read.
        borrow(width, height) {
          const layer = spare.pop() ?? (() => { const made = surface(width, height); return { canvas: made, context: made.getContext('2d', { willReadFrequently: false }) }; })();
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
    },
  };
}
