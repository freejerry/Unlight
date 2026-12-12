// The WebGL 2 renderer of a movie (flash-movie.js). Vector shapes are drawn once with Canvas 2D paths into textures
// (kept per shape, tween ratio and a quarter-octave scale step, so a moving or zooming shape is not redrawn), and
// bitmap-filled rectangles are drawn straight from their bitmap. Everything after that runs on the GPU: colour
// transforms, blend modes (normal, add, multiply, screen, lighten, darken, difference, invert, overlay, hard light),
// masks, and the blur, glow, drop shadow and colour matrix filters. A blur is Flash's box filter, one pass per
// quality level; a wide blur runs on a copy reduced by halves, so a pass never reads more than 16 texels a side.
// A filtered object whose content and position did not change since the last frame keeps its filtered texture.
//
// Frames are drawn on one shared WebGL canvas and copied onto the caller's 2D canvas.
import {
  IDENTITY, NO_TINT, buttonRecords, compile, concat, contentBox, contentSignature, drawShape, filterReach, inverse,
  surface, tinted,
} from './flash-shape.js';

const TEXTURE_BUDGET = 128 * 1024 * 1024;
// A texture not drawn for this long is dropped; after this long with no frame at all, everything is.
const TEXTURE_IDLE_MS = 4000;
const MAX_TEXTURE = 4096;
const MAX_TAPS = 16;

const VERTEX = `#version 300 es
in vec2 unit;
uniform mat3 place;
uniform mat3 uvOf;
uniform vec2 size;
out vec2 uv;
out vec2 pos;
void main() {
  vec2 p = (place * vec3(unit, 1.0)).xy;
  pos = p;
  uv = (uvOf * vec3(unit, 1.0)).xy;
  gl_Position = vec4(p / size * 2.0 - 1.0, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
in vec2 uv;
in vec2 pos;
out vec4 color;
vec4 straight(vec4 c) { return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0); }
vec4 premultiplied(vec4 c) { return vec4(c.rgb * c.a, c.a); }
`;

const PROGRAMS = {
  // A texture with a colour transform (straight colour × multiplier + offset).
  draw: `${HEAD}
uniform sampler2D source;
uniform vec4 multiply;
uniform vec4 add;
uniform bool tint;
void main() {
  vec4 c = texture(source, uv);
  if (tint && c.a > 0.0) c = premultiplied(clamp(straight(c) * multiply + add, 0.0, 1.0));
  color = c;
}`,
  // The separable blend modes that need the backdrop: W3C compositing on premultiplied colour.
  blend: `${HEAD}
uniform sampler2D source;
uniform sampler2D backdrop;
uniform vec2 backdropOrigin;
uniform vec2 backdropScale;
uniform vec4 multiply;
uniform vec4 add;
uniform bool tint;
uniform int mode;
float hard(float b, float s) { return s <= 0.5 ? b * 2.0 * s : b + (2.0 * s - 1.0) - b * (2.0 * s - 1.0); }
vec3 mixed(vec3 b, vec3 s) {
  if (mode == 3) return b * s;
  if (mode == 4) return b + s - b * s;
  if (mode == 5) return max(b, s);
  if (mode == 6) return min(b, s);
  if (mode == 13) return vec3(hard(s.r, b.r), hard(s.g, b.g), hard(s.b, b.b));
  if (mode == 14) return vec3(hard(b.r, s.r), hard(b.g, s.g), hard(b.b, s.b));
  return abs(b - s);
}
void main() {
  vec4 s = texture(source, uv);
  if (tint && s.a > 0.0) s = premultiplied(clamp(straight(s) * multiply + add, 0.0, 1.0));
  if (mode == 10) s = vec4(s.a);
  vec4 d = texture(backdrop, (pos - backdropOrigin) * backdropScale);
  vec3 sc = s.a > 0.0 ? s.rgb / s.a : vec3(0.0);
  vec3 dc = d.a > 0.0 ? d.rgb / d.a : vec3(0.0);
  color = vec4(s.rgb * (1.0 - d.a) + d.rgb * (1.0 - s.a) + s.a * d.a * mixed(dc, sc), s.a + d.a - s.a * d.a);
}`,
  // One box pass along one axis: the mean of count texels from -before.
  box: `${HEAD}
uniform sampler2D source;
uniform vec2 stepUv;
uniform int before;
uniform int count;
void main() {
  vec4 sum = vec4(0.0);
  for (int index = 0; index < count; index += 1) sum += texture(source, uv + float(index - before) * stepUv);
  color = sum / float(count);
}`,
  // Glow and drop shadow from the object and its blurred copy.
  glow: `${HEAD}
uniform sampler2D source;
uniform sampler2D blurred;
uniform vec2 sourceSize;
uniform vec2 blurredSize;
uniform vec2 offset;
uniform vec4 tone;
uniform float strength;
uniform bool inner;
uniform bool knockout;
void main() {
  vec4 s = texture(source, uv);
  float b = texture(blurred, (uv * sourceSize - offset) / blurredSize).a;
  float h = min(1.0, (inner ? 1.0 - b : b) * tone.a * strength);
  vec4 halo = vec4(tone.rgb * h, h);
  if (inner) color = knockout ? halo * s.a : vec4(halo.rgb * s.a + s.rgb * (1.0 - h), s.a);
  else color = knockout ? halo * (1.0 - s.a) : s + halo * (1.0 - s.a);
}`,
  // A masked group: what was there before, replaced by the group's drawing as far as the mask covers.
  clip: `${HEAD}
uniform sampler2D source;
uniform sampler2D backdrop;
uniform sampler2D mask;
uniform vec2 origin;
uniform vec2 sourceScale;
uniform vec2 backdropScale;
uniform vec2 maskScale;
void main() {
  vec2 at = pos - origin;
  color = mix(texture(backdrop, at * backdropScale), texture(source, at * sourceScale), texture(mask, at * maskScale).a);
}`,
  colorMatrix: `${HEAD}
uniform sampler2D source;
uniform mat4 matrix;
uniform vec4 offset;
void main() {
  vec4 c = texture(source, uv);
  if (c.a <= 0.0) { color = vec4(0.0); return; }
  color = premultiplied(clamp(matrix * straight(c) + offset, 0.0, 1.0));
}`,
};

let renderer = null;
let unavailable = false;

function compileProgram(gl, source) {
  const program = gl.createProgram();
  for (const [type, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, source]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, 'unit');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  const uniforms = {};
  for (let index = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS) - 1; index >= 0; index -= 1) {
    const { name } = gl.getActiveUniform(program, index);
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
}

function createRenderer() {
  let canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1) : null;
  const options = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false };
  let gl = canvas?.getContext('webgl2', options);
  if (!gl && typeof document !== 'undefined') {
    canvas = document.createElement('canvas');
    gl = canvas.getContext('webgl2', options);
  }
  if (!gl) return null;
  const programs = Object.fromEntries(Object.entries(PROGRAMS).map(([name, source]) => [name, compileProgram(gl, source)]));
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const sampler = (filter, wrap) => {
    const made = gl.createSampler();
    gl.samplerParameteri(made, gl.TEXTURE_MIN_FILTER, filter);
    gl.samplerParameteri(made, gl.TEXTURE_MAG_FILTER, filter);
    gl.samplerParameteri(made, gl.TEXTURE_WRAP_S, wrap);
    gl.samplerParameteri(made, gl.TEXTURE_WRAP_T, wrap);
    return made;
  };
  const samplers = {
    linear: sampler(gl.LINEAR, gl.CLAMP_TO_EDGE), nearest: sampler(gl.NEAREST, gl.CLAMP_TO_EDGE),
    linearRepeat: sampler(gl.LINEAR, gl.REPEAT), nearestRepeat: sampler(gl.NEAREST, gl.REPEAT),
  };
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const self = { canvas, gl, programs, samplers, cache: new Map(), bytes: 0, frame: 0, now: 0, pool: [], kept: new Set(),
    generation: 0, idle: 0, lost: false, raster: null };
  canvas.addEventListener?.('webglcontextlost', () => { self.lost = true; });
  return self;
}

/** Whether WebGL 2 can draw movies here. */
export function webGlAvailable() {
  if (unavailable) return false;
  if (renderer?.lost) renderer = null;
  if (!renderer) {
    try { renderer = createRenderer(); } catch { renderer = null; }
    if (!renderer) unavailable = true;
  }
  return Boolean(renderer);
}

// --- textures --------------------------------------------------------------------------------------------------------

function newTexture(gl, width, height, source) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  if (source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  return texture;
}

/**
 * A cached texture: made by `make` (returning { texture, width, height, ... }) when the key is not held. A transient
 * one (a shape tween's in-between, a shape drawn for one matrix) is dropped as soon as a frame does not use it.
 */
function cached(key, make, transient = false) {
  const { cache } = renderer;
  let entry = cache.get(key);
  if (entry) {
    cache.delete(key);
    cache.set(key, entry);
  } else {
    entry = make();
    if (!entry) return null;
    entry.bytes = entry.width * entry.height * 4;
    entry.transient = transient;
    cache.set(key, entry);
    renderer.bytes += entry.bytes;
    for (const [oldKey, old] of cache) {
      if (renderer.bytes <= TEXTURE_BUDGET) break;
      if (old.frame === renderer.frame) continue;
      dropTexture(oldKey, old);
    }
  }
  entry.frame = renderer.frame;
  entry.time = renderer.now;
  return entry;
}

function dropTexture(key, entry) {
  renderer.gl.deleteTexture(entry.texture);
  renderer.bytes -= entry.bytes;
  renderer.cache.delete(key);
}

/** Drops transient textures the last frame did not use and any texture idle for TEXTURE_IDLE_MS. */
function sweep() {
  for (const [key, entry] of renderer.cache) {
    if ((entry.transient && entry.frame < renderer.frame - 1) || entry.time < renderer.now - TEXTURE_IDLE_MS) dropTexture(key, entry);
  }
}

/** Frees every texture and render target once no movie has drawn for a while. */
function scheduleIdle() {
  clearTimeout(renderer.idle);
  renderer.idle = setTimeout(() => {
    if (!renderer || renderer.lost) return;
    const { gl } = renderer;
    for (const [key, entry] of renderer.cache) dropTexture(key, entry);
    for (const target of [...renderer.pool, ...renderer.kept]) { gl.deleteFramebuffer(target.framebuffer); gl.deleteTexture(target.texture); }
    renderer.pool = [];
    renderer.kept.clear();
    renderer.generation += 1;
  }, TEXTURE_IDLE_MS + 1000);
}

const keys = new WeakMap();
let lastKey = 0;
const keyOf = object => { if (!keys.has(object)) keys.set(object, ++lastKey); return keys.get(object); };

function imageTexture(image) {
  return cached(`i${keyOf(image)}`, () => ({ texture: newTexture(renderer.gl, 0, 0, image), width: image.width, height: image.height }));
}

/** A shape filled with one bitmap over exactly a rectangle: { bitmap, rect, fill matrix, repeat, smooth } or null. */
const quads = new WeakMap();
function bitmapQuad(definition) {
  if (quads.has(definition)) return quads.get(definition);
  let quad = null;
  const [layer] = definition.layers;
  if (definition.type === 'shape' && definition.layers.length === 1 && layer.fills.length === 1 && !layer.lines.length
    && layer.fills[0].style.type === 'bitmap') {
    const { style, edges } = layer.fills[0];
    const xs = new Set();
    const ys = new Set();
    let straight = true;
    for (const edge of edges) {
      if (edge[2] !== null || (edge[0] !== edge[4] && edge[1] !== edge[5])) straight = false;
      xs.add(edge[0]); xs.add(edge[4]); ys.add(edge[1]); ys.add(edge[5]);
    }
    if (straight && edges.length === 4 && xs.size === 2 && ys.size === 2) {
      const [left, right] = [...xs].sort((a, b) => a - b).map(value => value / 20);
      const [top, bottom] = [...ys].sort((a, b) => a - b).map(value => value / 20);
      const [a, b, c, d, tx, ty] = style.matrix;
      quad = { bitmap: style.bitmap, rect: [left, top, right, bottom], fill: [a / 20, b / 20, c / 20, d / 20, tx, ty],
        repeat: style.repeat, smooth: style.smooth };
    }
  }
  quads.set(definition, quad);
  return quad;
}

function rasterSurface(width, height) {
  let { raster } = renderer;
  if (!raster) raster = renderer.raster = { canvas: surface(width, height) };
  if (raster.canvas.width !== width || raster.canvas.height !== height) {
    raster.canvas.width = width;
    raster.canvas.height = height;
    raster.context = null;
  }
  raster.context ??= raster.canvas.getContext('2d');
  raster.context.setTransform(1, 0, 0, 1, 0, 0);
  raster.context.clearRect(0, 0, width, height);
  return raster;
}

function shapeBounds(definition) {
  const [l, t, r, b] = definition.bounds;
  if (definition.type !== 'morph') return [l, t, r, b];
  const [l2, t2, r2, b2] = definition.endBounds;
  return [Math.min(l, l2), Math.min(t, t2), Math.max(r, r2), Math.max(b, b2)];
}

/**
 * The texture of a shape under device `matrix`: { texture, width, height, place } where `place` maps the unit square
 * onto the device. A shape is drawn at a scale step at or above its device scale and reused while it moves; a shape
 * tween, and a shape that would make a texture far larger than what shows of it, is drawn for this matrix only, cut
 * to `clip`.
 */
function shapeTexture(state, definition, ratio, matrix, clip, coverage) {
  const [left, top, right, bottom] = shapeBounds(definition);
  if (!(right > left && bottom > top)) return null;
  const scale = Math.max(Math.hypot(matrix[0], matrix[1]), Math.hypot(matrix[2], matrix[3]), 1e-3);
  const step = 2 ** (Math.ceil(Math.log2(scale) * 4) / 4);
  const pad = 2;
  const width = Math.ceil((right - left) * step) + pad * 2;
  const height = Math.ceil((bottom - top) * step) + pad * 2;
  const ratioKey = definition.type === 'morph' ? Math.round(ratio * 65535) : 0;
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const corners = [[left, top], [right, top], [left, bottom], [right, bottom]];
  for (const [x, y] of corners) {
    const px = matrix[0] * x + matrix[2] * y + matrix[4];
    const py = matrix[1] * x + matrix[3] * y + matrix[5];
    box[0] = Math.min(box[0], px); box[1] = Math.min(box[1], py); box[2] = Math.max(box[2], px); box[3] = Math.max(box[3], py);
  }
  const shown = [Math.max(box[0], clip[0]) - 1, Math.max(box[1], clip[1]) - 1, Math.min(box[2], clip[2]) + 1, Math.min(box[3], clip[3]) + 1];
  if (!(shown[2] > shown[0] && shown[3] > shown[1])) return null;
  const shownArea = (shown[2] - shown[0]) * (shown[3] - shown[1]);
  const id = keyOf(definition);
  const draw = (context, rasterMatrix) => drawShape(context, state.loaded, definition,
    definition.type === 'morph' ? ratio : null, rasterMatrix, NO_TINT, 1, coverage);
  // A shape tween is drawn anew each frame anyway: only the part that shows, for this matrix.
  if (definition.type !== 'morph' && width <= MAX_TEXTURE && height <= MAX_TEXTURE && (width * height <= 4 * shownArea + 512 * 512)) {
    const entry = cached(`s${id}:${ratioKey}:${step}:${coverage ? 1 : 0}`, () => {
      const { canvas, context } = rasterSurface(width, height);
      draw(context, [step, 0, 0, step, pad - left * step, pad - top * step]);
      return { texture: newTexture(renderer.gl, 0, 0, canvas), width, height };
    });
    const span = pad / step;
    return { ...entry, place: concat(matrix, [right - left + 2 * span, 0, 0, bottom - top + 2 * span, left - span, top - span]) };
  }
  // Drawn for this matrix: the part of the shape inside the clip, one texel per device pixel.
  const x0 = Math.floor(shown[0]);
  const y0 = Math.floor(shown[1]);
  const w = Math.min(MAX_TEXTURE, Math.ceil(shown[2]) - x0);
  const h = Math.min(MAX_TEXTURE, Math.ceil(shown[3]) - y0);
  const entry = cached(`d${id}:${ratioKey}:${matrix.join(',')}:${x0},${y0},${w},${h}:${coverage ? 1 : 0}`, () => {
    const { canvas, context } = rasterSurface(w, h);
    draw(context, [matrix[0], matrix[1], matrix[2], matrix[3], matrix[4] - x0, matrix[5] - y0]);
    return { texture: newTexture(renderer.gl, 0, 0, canvas), width: w, height: h };
  }, true);
  return { ...entry, place: [w, 0, 0, h, x0, y0] };
}

// --- render targets --------------------------------------------------------------------------------------------------

/** A transparent render target of at least width × height device pixels; only its top-left width × height is used. */
function borrow(width, height) {
  const { gl, pool } = renderer;
  width = Math.max(1, Math.ceil(width));
  height = Math.max(1, Math.ceil(height));
  let index = pool.findIndex(target => target.textureWidth >= width + 2 && target.textureHeight >= height + 2
    && target.textureWidth * target.textureHeight <= 4 * (width + 64) * (height + 64));
  let target;
  if (index >= 0) [target] = pool.splice(index, 1);
  else {
    const textureWidth = Math.min(MAX_TEXTURE, Math.ceil((width + 2) / 64) * 64);
    const textureHeight = Math.min(MAX_TEXTURE, Math.ceil((height + 2) / 64) * 64);
    const texture = newTexture(gl, textureWidth, textureHeight);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    target = { texture, framebuffer, textureWidth, textureHeight };
  }
  target.width = Math.min(width, target.textureWidth);
  target.height = Math.min(height, target.textureHeight);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
  gl.viewport(0, 0, target.textureWidth, target.textureHeight);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  return target;
}

function release(target) {
  const { gl, pool } = renderer;
  if (target.kept) return;
  renderer.kept.delete(target);
  pool.push(target);
  while (pool.length > 24) {
    const old = pool.shift();
    gl.deleteFramebuffer(old.framebuffer);
    gl.deleteTexture(old.texture);
  }
}

function bindTarget(target) {
  const { gl } = renderer;
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
  gl.viewport(0, 0, target.width, target.height);
}

const affine = ([a, b, c, d, tx, ty]) => [a, b, 0, c, d, 0, tx, ty, 1];

/** Draws the unit square through `place` (device) with `uv` into the bound target, using `name` and its uniforms. */
function quad(target, name, place, uv, uniforms, textures, blend) {
  const { gl, programs } = renderer;
  const { program, uniforms: locations } = programs[name];
  gl.useProgram(program);
  gl.uniformMatrix3fv(locations.place, false, affine(place));
  gl.uniformMatrix3fv(locations.uvOf, false, affine(uv));
  gl.uniform2f(locations.size, target.width, target.height);
  textures.forEach(([uniform, texture, sampler], unit) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.bindSampler(unit, sampler ?? renderer.samplers.linear);
    gl.uniform1i(locations[uniform], unit);
  });
  for (const [uniform, value] of Object.entries(uniforms)) {
    const location = locations[uniform];
    if (location === undefined) continue;
    if (typeof value === 'boolean') gl.uniform1i(location, value ? 1 : 0);
    else if (Number.isInteger(value) && uniform === 'mode' || uniform === 'before' || uniform === 'count') gl.uniform1i(location, value);
    else if (typeof value === 'number') gl.uniform1f(location, value);
    else if (value.length === 2) gl.uniform2fv(location, value);
    else if (value.length === 4) gl.uniform4fv(location, value);
    else if (value.length === 16) gl.uniformMatrix4fv(location, false, value);
  }
  if (blend === 'none') gl.disable(gl.BLEND);
  else {
    gl.enable(gl.BLEND);
    if (blend === 'add') gl.blendFunc(gl.ONE, gl.ONE);
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  // A texture left bound could be the next target: unbind, so no sampler ever reads what is being drawn.
  textures.forEach((_, unit) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, null); });
}

const tintUniforms = tint => ({
  tint: !(tint[0] === 1 && tint[1] === 1 && tint[2] === 1 && tint[3] === 1 && !tint[4] && !tint[5] && !tint[6] && !tint[7]),
  multiply: [tint[0], tint[1], tint[2], tint[3]], add: [tint[4] / 255, tint[5] / 255, tint[6] / 255, tint[7] / 255],
});

/** The whole used area of a target as a texture placed at device (x, y). */
const layerPlace = (layer, x = 0, y = 0) => [layer.width, 0, 0, layer.height, x, y];
const layerUv = layer => [layer.width / layer.textureWidth, 0, 0, layer.height / layer.textureHeight, 0, 0];

// --- filters ---------------------------------------------------------------------------------------------------------

/** One box-filter pass from `source` into a new target. */
function boxPass(source, size, horizontal) {
  const next = borrow(source.width, source.height);
  bindTarget(next);
  const count = Math.max(1, Math.round(size));
  quad(next, 'box', layerPlace(source), layerUv(source), {
    stepUv: horizontal ? [1 / source.textureWidth, 0] : [0, 1 / source.textureHeight],
    before: Math.floor((count - 1) / 2), count,
  }, [['source', source.texture, renderer.samplers.nearest]], 'none');
  return next;
}

/** `source` drawn at half size, or back at `width` × `height`. */
function resample(source, width, height) {
  const next = borrow(width, height);
  bindTarget(next);
  quad(next, 'draw', layerPlace(next), layerUv(source), { tint: false },
    [['source', source.texture, renderer.samplers.linear]], 'none');
  return next;
}

/** Flash's blur (box sizeX × sizeY device pixels, `passes` times) of `layer`, as a new target. */
function blur(layer, sizeX, sizeY, passes) {
  let factor = 1;
  while (Math.max(sizeX, sizeY) / factor > MAX_TAPS && factor < 64) factor *= 2;
  let current = layer;
  let owned = false;
  for (let reduced = 1; reduced < factor; reduced *= 2) {
    const next = resample(current, Math.ceil(current.width / 2), Math.ceil(current.height / 2));
    if (owned) release(current);
    current = next;
    owned = true;
  }
  for (let pass = 0; pass < Math.max(1, passes); pass += 1) {
    for (const [size, horizontal] of [[sizeX / factor, true], [sizeY / factor, false]]) {
      if (Math.round(size) <= 1) continue;
      const next = boxPass(current, size, horizontal);
      if (owned) release(current);
      current = next;
      owned = true;
    }
  }
  if (factor > 1) {
    const next = resample(current, layer.width, layer.height);
    release(current);
    return next;
  }
  if (!owned) {
    const copy = resample(current, layer.width, layer.height);
    return copy;
  }
  return current;
}

function applyFilters(state, layer, filters) {
  let current = layer;
  for (const filter of filters) {
    const sizeX = filter.blurX * state.pixel;
    const sizeY = filter.blurY * state.pixel;
    if (filter.type === 'blur') {
      const next = blur(current, sizeX, sizeY, filter.passes);
      release(current);
      current = next;
    } else if (filter.type === 'glow' || filter.type === 'dropShadow') {
      const blurred = blur(current, sizeX, sizeY, filter.passes);
      const offset = filter.type === 'dropShadow'
        ? [Math.cos(filter.angle) * filter.distance * state.pixel, Math.sin(filter.angle) * filter.distance * state.pixel] : [0, 0];
      const next = borrow(current.width, current.height);
      bindTarget(next);
      quad(next, 'glow', layerPlace(current), layerUv(current), {
        sourceSize: [current.textureWidth, current.textureHeight], blurredSize: [blurred.textureWidth, blurred.textureHeight], offset,
        tone: filter.color.map(value => value / 255), strength: filter.strength, inner: filter.inner, knockout: filter.knockout,
      }, [['source', current.texture, renderer.samplers.nearest], ['blurred', blurred.texture, renderer.samplers.linear]], 'none');
      release(blurred);
      release(current);
      current = next;
    } else if (filter.type === 'colorMatrix') {
      const m = filter.matrix;
      const next = borrow(current.width, current.height);
      bindTarget(next);
      quad(next, 'colorMatrix', layerPlace(current), layerUv(current), {
        // Column-major: column j holds the weights of input channel j.
        matrix: [m[0], m[5], m[10], m[15], m[1], m[6], m[11], m[16], m[2], m[7], m[12], m[17], m[3], m[8], m[13], m[18]],
        offset: [m[4] / 255, m[9] / 255, m[14] / 255, m[19] / 255],
      }, [['source', current.texture, renderer.samplers.nearest]], 'none');
      release(current);
      current = next;
    }
  }
  return current;
}

// --- drawing ---------------------------------------------------------------------------------------------------------

const BLENDED = new Set([3, 4, 5, 6, 7, 10, 13, 14]);

function drawShapeChild(state, target, definition, ratio, matrix, tint) {
  const quadOf = bitmapQuad(definition);
  if (quadOf) {
    const image = state.loaded.images.get(quadOf.bitmap);
    if (!image) return;
    const texture = imageTexture(image);
    const [left, top, right, bottom] = quadOf.rect;
    const back = inverse(quadOf.fill);
    if (!back) return;
    const sampler = renderer.samplers[`${quadOf.smooth ? 'linear' : 'nearest'}${quadOf.repeat ? 'Repeat' : ''}`];
    const corner = [right - left, 0, 0, bottom - top, left, top];
    const uv = concat([1 / image.width, 0, 0, 1 / image.height, 0, 0], concat(back, corner));
    quad(target, 'draw', concat(matrix, corner), uv, { ...tintUniforms(tint) }, [['source', texture.texture, sampler]], 'over');
    return;
  }
  const entry = shapeTexture(state, definition, ratio, matrix, [0, 0, target.width, target.height], false);
  if (!entry) return;
  quad(target, 'draw', entry.place, IDENTITY, { ...tintUniforms(tint) }, [['source', entry.texture]], 'over');
}

function drawContent(state, target, child, matrix, tint) {
  const definition = state.loaded.movie.dictionary.get(child.id);
  if (!definition) return;
  if (definition.type === 'sprite') drawList(state, target, sorted(child.clip.children), matrix, tint);
  else if (definition.type === 'button') {
    for (const record of buttonRecords(child, child.buttonState ?? 1)) {
      drawChild(state, target, record, concat(matrix, record.matrix), tinted(tint, record.tint));
    }
  } else if (definition.type === 'shape' || definition.type === 'morph') {
    bindTarget(target);
    drawShapeChild(state, target, definition, child.ratio ?? 0, matrix, tint);
  } else if (definition.type === 'bitmap') {
    const image = state.loaded.images.get(child.id);
    if (!image) return;
    bindTarget(target);
    quad(target, 'draw', concat(matrix, [image.width, 0, 0, image.height, 0, 0]), IDENTITY, { ...tintUniforms(tint) },
      [['source', imageTexture(image).texture]], 'over');
  }
}

/** Draws what a mask child covers, opaque, into `target`. */
function drawMask(state, target, child, matrix) {
  const definition = state.loaded.movie.dictionary.get(child.id);
  if (!definition) return;
  if (definition.type === 'sprite') {
    for (const [, nested] of sorted(child.clip.children)) drawMask(state, target, nested, concat(matrix, nested.matrix));
  } else if (definition.type === 'shape' || definition.type === 'morph') {
    const entry = shapeTexture(state, definition, child.ratio ?? 0, matrix, [0, 0, target.width, target.height], true);
    if (!entry) return;
    bindTarget(target);
    quad(target, 'draw', entry.place, IDENTITY, { tint: false }, [['source', entry.texture]], 'over');
  }
}

/** A new target holding a copy of `target`'s pixels from (left, top), width × height. */
function copyOut(target, left, top, width, height) {
  const { gl } = renderer;
  const copy = borrow(width, height);
  gl.bindTexture(gl.TEXTURE_2D, copy.texture);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, target.framebuffer);
  gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, left, top, width, height);
  gl.bindTexture(gl.TEXTURE_2D, null);
  return copy;
}

/** Composites a finished layer onto `target` at (left, top) with a colour transform and a blend mode. */
function composite(target, layer, left, top, tint, blend) {
  const { gl } = renderer;
  const place = layerPlace(layer, left, top);
  if (BLENDED.has(blend)) {
    // The backdrop under the layer is copied out so the shader can read it.
    const x0 = Math.max(0, Math.floor(left));
    const y0 = Math.max(0, Math.floor(top));
    const x1 = Math.min(target.width, Math.ceil(left + layer.width));
    const y1 = Math.min(target.height, Math.ceil(top + layer.height));
    if (!(x1 > x0 && y1 > y0)) return;
    const backdrop = copyOut(target, x0, y0, x1 - x0, y1 - y0);
    bindTarget(target);
    quad(target, 'blend', place, layerUv(layer), {
      ...tintUniforms(tint), mode: blend, backdropOrigin: [x0, y0], backdropScale: [1 / backdrop.textureWidth, 1 / backdrop.textureHeight],
    }, [['source', layer.texture, renderer.samplers.nearest], ['backdrop', backdrop.texture, renderer.samplers.nearest]], 'none');
    release(backdrop);
    return;
  }
  bindTarget(target);
  quad(target, 'draw', place, layerUv(layer), { ...tintUniforms(tint) },
    [['source', layer.texture, renderer.samplers.nearest]], blend === 8 ? 'add' : 'over');
}

function drawChild(state, target, child, matrix, tint) {
  const blend = child.blend > 1 ? child.blend : 0;
  if (!blend && !child.filters?.length) { drawContent(state, target, child, matrix, tint); return; }
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  contentBox(state, child, matrix, box);
  const reach = filterReach(child.filters) * state.pixel + 2;
  const left = Math.max(0, Math.floor(box[0] - reach));
  const top = Math.max(0, Math.floor(box[1] - reach));
  const width = Math.min(target.width, Math.ceil(box[2] + reach)) - left;
  const height = Math.min(target.height, Math.ceil(box[3] + reach)) - top;
  if (!(width > 0 && height > 0)) return;
  // A filtered object drawn at the same sub-pixel offset and crop as in this or the last frame keeps its texture.
  const key = child.filters?.length ? `${contentSignature(state, child)}|${matrix.slice(0, 4)}|${matrix[4] - left}|${matrix[5] - top}|`
    + `${width}x${height}|${left === 0 ? box[0] : ''}|${top === 0 ? box[1] : ''}` : null;
  let layer = key ? state.filtered.get(key) ?? state.previous.get(key) : null;
  if (layer) {
    state.previous.delete(key);
    state.filtered.set(key, layer);
  } else {
    layer = borrow(width, height);
    drawContent(state, layer, child, [matrix[0], matrix[1], matrix[2], matrix[3], matrix[4] - left, matrix[5] - top], NO_TINT);
    if (child.filters?.length) layer = applyFilters(state, layer, child.filters);
    if (key) { layer.kept = true; renderer.kept.add(layer); state.filtered.set(key, layer); }
  }
  composite(target, layer, left, top, tint, blend);
  release(layer);
}

const sorted = children => [...children].sort((left, right) => left[0] - right[0]);

/** Draws depth-sorted [depth, child] pairs; a mask covers the children up to its clip depth. */
function drawList(state, target, list, matrix, tint) {
  for (let index = 0; index < list.length; index += 1) {
    const [depth, child] = list[index];
    if (child.visible === false) {
      if (child.clipDepth !== undefined) while (index + 1 < list.length && list[index + 1][0] <= child.clipDepth) index += 1;
      continue;
    }
    const childMatrix = concat(matrix, child.matrix);
    if (child.clipDepth === undefined) { drawChild(state, target, child, childMatrix, tinted(tint, child.tint)); continue; }
    const group = [];
    while (index + 1 < list.length && list[index + 1][0] <= child.clipDepth) group.push(list[++index]);
    if (!group.length || depth > child.clipDepth) continue;
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    contentBox(state, { ...child, clipDepth: undefined }, childMatrix, box);
    const left = Math.max(0, Math.floor(box[0]) - 1);
    const top = Math.max(0, Math.floor(box[1]) - 1);
    const width = Math.min(target.width, Math.ceil(box[2]) + 1) - left;
    const height = Math.min(target.height, Math.ceil(box[3]) + 1) - top;
    if (!(width > 0 && height > 0)) continue;
    const moved = [matrix[0], matrix[1], matrix[2], matrix[3], matrix[4] - left, matrix[5] - top];
    // The group is drawn over a copy of what is under it, so its blend modes see the real backdrop; the mask then
    // picks, pixel by pixel, between that and the target as it was.
    const backdrop = copyOut(target, left, top, width, height);
    const content = copyOut(target, left, top, width, height);
    drawList(state, content, group, moved, tint);
    const mask = borrow(width, height);
    drawMask(state, mask, child, concat(moved, child.matrix));
    bindTarget(target);
    const scale = layer => [1 / layer.textureWidth, 1 / layer.textureHeight];
    quad(target, 'clip', [width, 0, 0, height, left, top], IDENTITY, {
      origin: [left, top], sourceScale: scale(content), backdropScale: scale(backdrop), maskScale: scale(mask),
    }, [['source', content.texture, renderer.samplers.nearest], ['backdrop', backdrop.texture, renderer.samplers.nearest],
      ['mask', mask.texture, renderer.samplers.nearest]], 'none');
    release(mask);
    release(backdrop);
    release(content);
  }
}

/**
 * Paints the root timeline of `loaded` on a 2D context at `scale` device pixels per stage pixel. Returns false when
 * WebGL cannot draw now (the context was lost), so the caller can fall back.
 */
export function drawWebGl(loaded, root, context, scale) {
  if (!renderer || renderer.lost || renderer.gl.isContextLost()) return false;
  const { gl, canvas } = renderer;
  const width = context.canvas.width;
  const height = context.canvas.height;
  if (!(width > 0 && height > 0)) return true;
  renderer.frame += 1;
  renderer.now = performance.now();
  sweep();
  scheduleIdle();
  if (root.webGlLayers?.generation !== renderer.generation) root.webGlLayers = { generation: renderer.generation, filtered: new Map() };
  const caches = root.webGlLayers;
  const state = { loaded, pixel: scale, filtered: new Map(), previous: caches.filtered };
  const frame = borrow(width, height);
  drawList(state, frame, sorted(root.children), [scale, 0, 0, scale, 0, 0], NO_TINT);
  for (const layer of state.previous.values()) { layer.kept = false; release(layer); }
  caches.filtered = state.filtered;
  // Onto the shared canvas (grown, never shrunk), top-left, then onto the caller's canvas.
  if (canvas.width < width || canvas.height < height) {
    canvas.width = Math.max(canvas.width, width);
    canvas.height = Math.max(canvas.height, height);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(0, canvas.height - height, width, height);
  gl.disable(gl.BLEND);
  quad({ width, height }, 'draw', [width, 0, 0, -height, 0, height], layerUv(frame), { tint: false },
    [['source', frame.texture, renderer.samplers.nearest]], 'none');
  release(frame);
  context.save();
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalAlpha = 1;
  context.globalCompositeOperation = 'source-over';
  context.clearRect(0, 0, width, height);
  context.drawImage(canvas, 0, 0, width, height, 0, 0, width, height);
  context.restore();
  return true;
}

/** Drops a root's kept filter layers (an instance that will not be drawn again). */
export function releaseWebGl(root) {
  if (!renderer || root.webGlLayers?.generation !== renderer.generation) return;
  for (const layer of root.webGlLayers.filtered.values()) { layer.kept = false; release(layer); }
  root.webGlLayers = null;
}

/** Texture memory the renderer holds now, for the checks: { textureBytes, cachedTextures, spareTargets }. */
export function webGlStats() {
  if (!renderer) return null;
  const targets = renderer.pool.reduce((sum, target) => sum + target.textureWidth * target.textureHeight * 4, 0);
  return { textureBytes: renderer.bytes, cachedTextures: renderer.cache.size, spareTargets: renderer.pool.length, targetBytes: targets };
}
