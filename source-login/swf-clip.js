// Reads an original cut-in SWF (FeatImage, PassiveSkillImage) into a dictionary of shapes, morph shapes,
// bitmaps and sprites with their timelines and frame scripts, for swf-clip-player.js.
// Only what the cut-in movies use is read: DefineShape 1-4, DefineMorphShape 1-2, DefineBits/JPEG3/Lossless 1-2,
// DefineSprite, PlaceObject 2-3, RemoveObject2, SymbolClass and the stop()/gotoAnd…() frame scripts of DoABC.

const TWIP = 20;

class Reader {
  constructor(bytes, position = 0, end = bytes.length) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.position = position;
    this.end = end;
    this.bitBuffer = 0;
    this.bitCount = 0;
  }
  align() { this.bitCount = 0; }
  need(count) { if (this.position + count > this.end) throw new RangeError('The SWF ends inside a record'); }
  u8() { this.align(); this.need(1); return this.bytes[this.position++]; }
  u16() { this.align(); this.need(2); const value = this.view.getUint16(this.position, true); this.position += 2; return value; }
  s16() { this.align(); this.need(2); const value = this.view.getInt16(this.position, true); this.position += 2; return value; }
  u32() { this.align(); this.need(4); const value = this.view.getUint32(this.position, true); this.position += 4; return value; }
  s32() { this.align(); this.need(4); const value = this.view.getInt32(this.position, true); this.position += 4; return value; }
  f32() { this.align(); this.need(4); const value = this.view.getFloat32(this.position, true); this.position += 4; return value; }
  fixed() { return this.s32() / 65536; }
  fixed8() { return this.s16() / 256; }
  ub(count) {
    let value = 0;
    while (count > 0) {
      if (!this.bitCount) { this.need(1); this.bitBuffer = this.bytes[this.position++]; this.bitCount = 8; }
      const take = Math.min(count, this.bitCount);
      value = value * 2 ** take + ((this.bitBuffer >> (this.bitCount - take)) & ((1 << take) - 1));
      this.bitCount -= take;
      count -= take;
    }
    return value;
  }
  sb(count) { const value = this.ub(count); return count && value >= 2 ** (count - 1) ? value - 2 ** count : value; }
  string() {
    this.align();
    let end = this.position;
    while (end < this.end && this.bytes[end]) end += 1;
    const text = new TextDecoder().decode(this.bytes.subarray(this.position, end));
    this.position = end + 1;
    return text;
  }
  rect() {
    this.align();
    const bits = this.ub(5);
    const [xMin, xMax, yMin, yMax] = [this.sb(bits), this.sb(bits), this.sb(bits), this.sb(bits)];
    this.align();
    return [xMin / TWIP, yMin / TWIP, xMax / TWIP, yMax / TWIP];
  }
  /** [a, b, c, d, tx, ty] as canvas takes it: x' = a·x + c·y + tx, y' = b·x + d·y + ty. */
  matrix() {
    this.align();
    let [a, d, b, c] = [1, 1, 0, 0];
    if (this.ub(1)) { const bits = this.ub(5); a = this.sb(bits) / 65536; d = this.sb(bits) / 65536; }
    if (this.ub(1)) { const bits = this.ub(5); b = this.sb(bits) / 65536; c = this.sb(bits) / 65536; }
    const bits = this.ub(5);
    const [tx, ty] = [this.sb(bits) / TWIP, this.sb(bits) / TWIP];
    this.align();
    return [a, b, c, d, tx, ty];
  }
  /** [multiply r, g, b, a, add r, g, b, a], multipliers as fractions and additions in 0–255 steps. */
  colorTransform() {
    this.align();
    const [hasAdd, hasMultiply, bits] = [this.ub(1), this.ub(1), this.ub(4)];
    const transform = [1, 1, 1, 1, 0, 0, 0, 0];
    if (hasMultiply) for (let index = 0; index < 4; index += 1) transform[index] = this.sb(bits) / 256;
    if (hasAdd) for (let index = 0; index < 4; index += 1) transform[4 + index] = this.sb(bits);
    this.align();
    return transform;
  }
  rgb() { return [this.u8(), this.u8(), this.u8(), 255]; }
  rgba() { return [this.u8(), this.u8(), this.u8(), this.u8()]; }
}

function gradient(reader, alpha, focal) {
  const flags = reader.u8();
  const stops = [];
  for (let index = 0; index < (flags & 15); index += 1) stops.push({ ratio: reader.u8(), color: alpha ? reader.rgba() : reader.rgb() });
  return { spread: flags >> 6, interpolation: (flags >> 4) & 3, stops, focal: focal ? reader.fixed8() : 0 };
}

function fillStyle(reader, version) {
  const type = reader.u8();
  if (type === 0) return { type: 'solid', color: version >= 3 ? reader.rgba() : reader.rgb() };
  if (type === 0x10 || type === 0x12 || type === 0x13) {
    const matrix = reader.matrix();
    return { type: type === 0x10 ? 'linear' : 'radial', matrix, ...gradient(reader, version >= 3, type === 0x13) };
  }
  if (type >= 0x40 && type <= 0x43) {
    return { type: 'bitmap', bitmap: reader.u16(), matrix: reader.matrix(), repeat: type === 0x40 || type === 0x42, smooth: type < 0x42 };
  }
  throw new Error(`Unsupported fill style ${type}`);
}

function lineFlags(reader) {
  const first = reader.u8();
  const second = reader.u8();
  const join = (first >> 4) & 3;
  return { startCap: first >> 6, join, hasFill: !!(first & 8), noClose: !!(second & 4), endCap: second & 3,
    miterLimit: join === 2 ? reader.fixed8() : 3 };
}

function lineStyle(reader, version) {
  const width = reader.u16() / TWIP;
  if (version < 4) return { width, color: version >= 3 ? reader.rgba() : reader.rgb(), startCap: 0, endCap: 0, join: 0, miterLimit: 3 };
  const flags = lineFlags(reader);
  return flags.hasFill ? { width, ...flags, fill: fillStyle(reader, 4) } : { width, ...flags, color: reader.rgba() };
}

function styleArrays(reader, version) {
  const count = () => { const value = reader.u8(); return value === 0xff && version >= 2 ? reader.u16() : value; };
  const fills = Array.from({ length: count() }, () => fillStyle(reader, version));
  const lines = Array.from({ length: count() }, () => lineStyle(reader, version));
  return { fills, lines };
}

/** Shape records as { move, fill0, fill1, line, styles } changes and { control, to } edges, in twips. */
function shapeRecords(reader, version, fillBits, lineBits, readStyles) {
  const records = [];
  let [x, y] = [0, 0];
  for (;;) {
    if (!reader.ub(1)) {
      const flags = reader.ub(5);
      if (!flags) break;
      const change = {};
      if (flags & 1) { const bits = reader.ub(5); x = reader.sb(bits); y = reader.sb(bits); change.move = [x, y]; }
      if (flags & 2) change.fill0 = reader.ub(fillBits);
      if (flags & 4) change.fill1 = reader.ub(fillBits);
      if (flags & 8) change.line = reader.ub(lineBits);
      if (flags & 16) {
        if (!readStyles) throw new Error('Unexpected new styles in an edge-only shape');
        reader.align();
        change.styles = readStyles(reader, version);
        fillBits = reader.ub(4);
        lineBits = reader.ub(4);
      }
      records.push(change);
    } else if (reader.ub(1)) {
      const bits = reader.ub(4) + 2;
      if (reader.ub(1)) { x += reader.sb(bits); y += reader.sb(bits); }
      else if (reader.ub(1)) y += reader.sb(bits);
      else x += reader.sb(bits);
      records.push({ to: [x, y] });
    } else {
      const bits = reader.ub(4) + 2;
      const control = [x + reader.sb(bits), y + reader.sb(bits)];
      x = control[0] + reader.sb(bits);
      y = control[1] + reader.sb(bits);
      records.push({ control, to: [x, y] });
    }
  }
  reader.align();
  return records;
}

/**
 * Groups edges by the style on each side. Each edge is [x0, y0, cx, cy, x1, y1] in twips (cx null for a line); with
 * `pairs` (a morph's end records) an edge also carries its end-state coordinates at [6..11].
 * Returns layers of { fills: [{ style, edges }], lines: [{ style, edges }] }; a later layer covers an earlier one.
 */
function shapeLayers(records, styles, pairs) {
  const layers = [];
  let layer;
  const begin = ({ fills, lines }) => {
    layer = { fills: fills.map(style => ({ style, edges: [] })), lines: lines.map(style => ({ style, edges: [] })) };
    layers.push(layer);
  };
  begin(styles);
  let [fill0, fill1, line] = [0, 0, 0];
  let from = [0, 0];
  let endFrom = [0, 0];
  let endIndex = 0;
  const endRecord = () => {
    // The end shape repeats the moves; an edge of one kind pairs with an edge of either kind.
    while (pairs && pairs[endIndex] && !pairs[endIndex].to) { if (pairs[endIndex].move) endFrom = pairs[endIndex].move; endIndex += 1; }
    return pairs?.[endIndex++];
  };
  for (const record of records) {
    if (!record.to) {
      if (record.styles) { begin(record.styles); fill0 = 0; fill1 = 0; line = 0; }
      if (record.fill0 !== undefined) fill0 = record.fill0;
      if (record.fill1 !== undefined) fill1 = record.fill1;
      if (record.line !== undefined) line = record.line;
      if (record.move) {
        from = record.move;
        if (pairs && pairs[endIndex] && !pairs[endIndex].to) { if (pairs[endIndex].move) endFrom = pairs[endIndex].move; endIndex += 1; }
      }
      continue;
    }
    const edge = [from[0], from[1], record.control?.[0] ?? null, record.control?.[1] ?? null, record.to[0], record.to[1]];
    if (pairs) {
      const end = endRecord() ?? { to: endFrom };
      const middle = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      const endControl = end.control ?? (record.control ? middle(endFrom, end.to) : null);
      if (!record.control && end.control) [edge[2], edge[3]] = middle(from, record.to);
      edge.push(endFrom[0], endFrom[1], endControl?.[0] ?? null, endControl?.[1] ?? null, end.to[0], end.to[1]);
      endFrom = end.to;
    }
    from = record.to;
    if (fill1) layer.fills[fill1 - 1]?.edges.push(edge);
    if (fill0) layer.fills[fill0 - 1]?.edges.push(reversed(edge));
    if (line) layer.lines[line - 1]?.edges.push(edge);
  }
  for (const entry of layers) {
    entry.fills = entry.fills.filter(({ edges }) => edges.length);
    entry.lines = entry.lines.filter(({ edges }) => edges.length);
  }
  return layers.filter(({ fills, lines }) => fills.length || lines.length);
}

function reversed(edge) {
  const flip = offset => [edge[offset + 4], edge[offset + 5], edge[offset + 2], edge[offset + 3], edge[offset], edge[offset + 1]];
  return edge.length > 6 ? [...flip(0), ...flip(6)] : flip(0);
}

function defineShape(reader, version) {
  const id = reader.u16();
  const bounds = reader.rect();
  if (version === 4) { reader.rect(); reader.u8(); }
  const styles = styleArrays(reader, version);
  const [fillBits, lineBits] = [reader.ub(4), reader.ub(4)];
  const records = shapeRecords(reader, version, fillBits, lineBits, styleArrays);
  return [id, { type: 'shape', bounds, layers: shapeLayers(records, styles) }];
}

function morphFill(reader) {
  const type = reader.u8();
  if (type === 0) return { type: 'solid', color: reader.rgba(), endColor: reader.rgba() };
  if (type === 0x10 || type === 0x12 || type === 0x13) {
    const [matrix, endMatrix] = [reader.matrix(), reader.matrix()];
    const flags = reader.u8();
    const stops = [];
    for (let index = 0; index < (flags & 15); index += 1) {
      stops.push({ ratio: reader.u8(), color: reader.rgba(), endRatio: reader.u8(), endColor: reader.rgba() });
    }
    const [focal, endFocal] = type === 0x13 ? [reader.fixed8(), reader.fixed8()] : [0, 0];
    return { type: type === 0x10 ? 'linear' : 'radial', matrix, endMatrix, spread: flags >> 6, interpolation: (flags >> 4) & 3,
      stops, focal, endFocal };
  }
  if (type >= 0x40 && type <= 0x43) {
    return { type: 'bitmap', bitmap: reader.u16(), matrix: reader.matrix(), endMatrix: reader.matrix(),
      repeat: type === 0x40 || type === 0x42, smooth: type < 0x42 };
  }
  throw new Error(`Unsupported morph fill style ${type}`);
}

function defineMorphShape(reader, version) {
  const id = reader.u16();
  const [bounds, endBounds] = [reader.rect(), reader.rect()];
  if (version === 2) { reader.rect(); reader.rect(); reader.u8(); }
  const offset = reader.u32();
  const endPosition = reader.position + offset;
  const count = () => { const value = reader.u8(); return value === 0xff ? reader.u16() : value; };
  const fills = Array.from({ length: count() }, () => morphFill(reader));
  const lines = Array.from({ length: count() }, () => {
    const [width, endWidth] = [reader.u16() / TWIP, reader.u16() / TWIP];
    if (version === 1) return { width, endWidth, color: reader.rgba(), endColor: reader.rgba(), startCap: 0, endCap: 0, join: 0, miterLimit: 3 };
    const flags = lineFlags(reader);
    return flags.hasFill ? { width, endWidth, ...flags, fill: morphFill(reader) }
      : { width, endWidth, ...flags, color: reader.rgba(), endColor: reader.rgba() };
  });
  const records = shapeRecords(reader, 3, reader.ub(4), reader.ub(4), null);
  if (offset) reader.position = endPosition;
  reader.align();
  const endRecords = shapeRecords(reader, 3, reader.ub(4), reader.ub(4), null);
  return [id, { type: 'morph', bounds, endBounds, layers: shapeLayers(records, { fills, lines }, endRecords) }];
}

function filters(reader) {
  const list = [];
  const count = reader.u8();
  for (let index = 0; index < count; index += 1) {
    const kind = reader.u8();
    const blur = () => ({ blurX: reader.fixed(), blurY: reader.fixed() });
    const shadowFlags = () => { const flags = reader.u8(); return { inner: !!(flags & 128), knockout: !!(flags & 64), passes: flags & 31 }; };
    if (kind === 0) {
      list.push({ type: 'dropShadow', color: reader.rgba(), ...blur(), angle: reader.fixed(), distance: reader.fixed(),
        strength: reader.fixed8(), ...shadowFlags() });
    } else if (kind === 1) {
      list.push({ type: 'blur', ...blur(), passes: reader.u8() >> 3 });
    } else if (kind === 2) {
      list.push({ type: 'glow', color: reader.rgba(), ...blur(), strength: reader.fixed8(), ...shadowFlags() });
    } else if (kind === 3) {
      reader.position += 27;
      list.push({ type: 'bevel' });
    } else if (kind === 4 || kind === 7) {
      const colors = reader.u8();
      reader.position += colors * 5 + 19;
      list.push({ type: kind === 4 ? 'gradientGlow' : 'gradientBevel' });
    } else if (kind === 5) {
      const [columns, rows] = [reader.u8(), reader.u8()];
      reader.position += 8 + columns * rows * 4 + 5;
      list.push({ type: 'convolution' });
    } else if (kind === 6) {
      list.push({ type: 'colorMatrix', matrix: Array.from({ length: 20 }, () => reader.f32()) });
    } else throw new Error(`Unsupported filter ${kind}`);
  }
  return list;
}

function placeObject(reader, version, end) {
  const flags = reader.u8();
  const more = version === 3 ? reader.u8() : 0;
  const place = { depth: reader.u16(), move: !!(flags & 1) };
  if (more & 8 || (more & 16 && flags & 2)) place.className = reader.string();
  if (flags & 2) place.id = reader.u16();
  if (flags & 4) place.matrix = reader.matrix();
  if (flags & 8) place.colorTransform = reader.colorTransform();
  if (flags & 16) place.ratio = reader.u16() / 65535;
  if (flags & 32) place.name = reader.string();
  if (flags & 64) place.clipDepth = reader.u16();
  if (more & 1) place.filters = filters(reader);
  if (more & 2) place.blend = reader.u8();
  if (more & 4) place.cacheAsBitmap = reader.position < end ? reader.u8() !== 0 : true;
  if (more & 32) place.visible = reader.u8() !== 0;
  return place;
}

function* tagsOf(bytes, position, end) {
  const reader = new Reader(bytes, position, end);
  while (reader.position + 2 <= end) {
    const header = reader.u16();
    let length = header & 63;
    if (length === 63) length = reader.u32();
    const start = reader.position;
    if (start + length > end) throw new RangeError('A tag runs past the end of the SWF');
    yield [header >> 6, start, start + length];
    if (!(header >> 6)) return;
    reader.position = start + length;
  }
}

function timeline(bytes, position, end, movie) {
  const frames = [];
  let commands = [];
  for (const [code, start, stop] of tagsOf(bytes, position, end)) {
    const reader = new Reader(bytes, start, stop);
    if (code === 1) { frames.push(commands); commands = []; }
    else if (code === 26 || code === 70) commands.push(placeObject(reader, code === 70 ? 3 : 2, stop));
    else if (code === 28) commands.push({ remove: reader.u16() });
    else if (code === 5) { reader.u16(); commands.push({ remove: reader.u16() }); }
    else if (movie) define(code, reader, start, stop, bytes, movie);
  }
  return frames;
}

function define(code, reader, start, stop, bytes, movie) {
  const { dictionary } = movie;
  if (code === 2 || code === 22 || code === 32 || code === 83) {
    const [id, shape] = defineShape(reader, { 2: 1, 22: 2, 32: 3, 83: 4 }[code]);
    dictionary.set(id, shape);
  } else if (code === 46 || code === 84) {
    const [id, morph] = defineMorphShape(reader, code === 46 ? 1 : 2);
    dictionary.set(id, morph);
  } else if (code === 39) {
    const id = reader.u16();
    const frameCount = reader.u16();
    dictionary.set(id, { type: 'sprite', frameCount, frames: timeline(bytes, reader.position, stop, null), scripts: new Map() });
  } else if (code === 34) {
    // DefineButton2: each record shows a character in some of the up, over, down and hit states.
    const id = reader.u16();
    reader.u8();
    reader.u16();
    const records = [];
    for (let flags = reader.u8(); flags; flags = reader.u8()) {
      const record = { states: flags & 15, id: reader.u16(), depth: reader.u16(), matrix: reader.matrix() };
      reader.align();
      record.tint = reader.colorTransform();
      if (flags & 16) record.filters = filters(reader);
      if (flags & 32) record.blend = reader.u8();
      records.push(record);
    }
    dictionary.set(id, { type: 'button', records });
  } else if (code === 8) {
    movie.jpegTables = bytes.subarray(start, stop);
  } else if (code === 6 || code === 21) {
    dictionary.set(reader.u16(), { type: 'bitmap', format: 'jpeg', tables: code === 6, data: bytes.subarray(start + 2, stop) });
  } else if (code === 35) {
    const id = reader.u16();
    const alphaOffset = reader.u32();
    dictionary.set(id, { type: 'bitmap', format: 'jpeg', data: bytes.subarray(start + 6, start + 6 + alphaOffset),
      alpha: bytes.subarray(start + 6 + alphaOffset, stop) });
  } else if (code === 20 || code === 36) {
    const id = reader.u16();
    const format = reader.u8();
    const [width, height] = [reader.u16(), reader.u16()];
    const colors = format === 3 ? reader.u8() + 1 : 0;
    dictionary.set(id, { type: 'bitmap', format: 'lossless', pixelFormat: format, width, height, colors, hasAlpha: code === 36,
      data: bytes.subarray(reader.position, stop) });
  } else if (code === 76) {
    const count = reader.u16();
    for (let index = 0; index < count; index += 1) { const id = reader.u16(); movie.classes.set(reader.string(), id); }
  } else if (code === 82) {
    reader.u32();
    reader.string();
    movie.abc.push(bytes.subarray(reader.position, stop));
  } else if (code === 72) {
    movie.abc.push(bytes.subarray(start, stop));
  }
}

async function inflate(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Parses a whole SWF file (FWS or CWS). */
export async function parseSwfClip(file) {
  const signature = String.fromCharCode(file[0], file[1], file[2]);
  let body;
  if (signature === 'FWS') body = file.subarray(8);
  else if (signature === 'CWS') body = await inflate(file.subarray(8));
  else throw new Error('Not a SWF file');
  const reader = new Reader(body);
  const [, , width, height] = reader.rect();
  const frameRate = reader.u16() / 256;
  const frameCount = reader.u16();
  const movie = { width, height, frameRate, frameCount, dictionary: new Map(), classes: new Map(), abc: [], jpegTables: null, inflate };
  movie.frames = timeline(body, reader.position, body.length, movie);
  movie.scripts = new Map();
  for (const abc of movie.abc) {
    let scripts;
    try { scripts = frameScripts(abc); } catch { continue; }
    for (const [className, frames] of scripts) {
      const id = movie.classes.get(className);
      if (id === 0) movie.scripts = frames;
      else if (movie.dictionary.get(id)?.type === 'sprite') movie.dictionary.get(id).scripts = frames;
    }
  }
  return movie;
}

// --- DoABC frame scripts -------------------------------------------------------------------------------------------

function abcReader(bytes) {
  let position = 0;
  const u30 = () => {
    let [value, shift] = [0, 0];
    for (;;) {
      const byte = bytes[position++];
      value += (byte & 127) * 2 ** shift;
      if (!(byte & 128) || shift >= 28) return value;
      shift += 7;
    }
  };
  return {
    u8: () => bytes[position++], u30,
    u16: () => { position += 2; return bytes[position - 2] | (bytes[position - 1] << 8); },
    s24: () => { position += 3; const value = bytes[position - 3] | (bytes[position - 2] << 8) | (bytes[position - 1] << 16); return value & 0x800000 ? value - 0x1000000 : value; },
    skip: count => { position += count; },
    bytes: count => { position += count; return bytes.subarray(position - count, position); },
    get position() { return position; },
  };
}

// Operand layouts of the AVM2 instructions: '' none, 'u' one u30, 'uu' two, 'b' a byte, 's' an s24 branch.
const OPERANDS = new Map([
  ...[0x04, 0x05, 0x06, 0x08, 0x25, 0x2c, 0x2d, 0x2e, 0x2f, 0x31, 0x40, 0x41, 0x42, 0x49, 0x53, 0x55, 0x56, 0x58, 0x59, 0x5a,
    0x5d, 0x5e, 0x5f, 0x60, 0x61, 0x62, 0x63, 0x66, 0x68, 0x6a, 0x6c, 0x6d, 0x6e, 0x6f, 0x80, 0x86, 0x92, 0x94, 0xb2, 0xc2, 0xc3,
    0xf0, 0xf1, 0xf2].map(code => [code, 'u']),
  ...[0x32, 0x43, 0x44, 0x45, 0x46, 0x4a, 0x4c, 0x4e, 0x4f].map(code => [code, 'uu']),
  ...[0x24, 0x65].map(code => [code, 'b']),
  ...[0x0c, 0x0d, 0x0e, 0x0f, 0x10, 0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a].map(code => [code, 's']),
]);

function* instructions(code) {
  const reader = abcReader(code);
  while (reader.position < code.length) {
    const op = reader.u8();
    const layout = OPERANDS.get(op) ?? '';
    if (op === 0x1b) { reader.s24(); const count = reader.u30(); for (let index = 0; index <= count; index += 1) reader.s24(); yield [op]; }
    else if (op === 0xef) { reader.u8(); reader.u30(); reader.u8(); reader.u30(); yield [op]; }
    else if (layout === 'u') yield [op, reader.u30()];
    else if (layout === 'uu') yield [op, reader.u30(), reader.u30()];
    else if (layout === 'b') yield [op, reader.u8()];
    else if (layout === 's') yield [op, reader.s24()];
    else yield [op];
  }
}

/** Map of class name ("package.Class") to Map(frame number from 1 → { stop, goto, play }). */
function frameScripts(abc) {
  const reader = abcReader(abc);
  reader.skip(4);
  const ints = [0];
  for (let count = reader.u30(), index = 1; index < count; index += 1) { const value = reader.u30(); ints.push(value | 0); }
  for (let count = reader.u30(), index = 1; index < count; index += 1) reader.u30();
  for (let count = reader.u30(), index = 1; index < count; index += 1) reader.skip(8);
  const strings = [''];
  const decoder = new TextDecoder();
  for (let count = reader.u30(), index = 1; index < count; index += 1) strings.push(decoder.decode(reader.bytes(reader.u30())));
  const namespaces = [''];
  for (let count = reader.u30(), index = 1; index < count; index += 1) { reader.u8(); namespaces.push(strings[reader.u30()]); }
  for (let count = reader.u30(), index = 1; index < count; index += 1) { for (let size = reader.u30(); size > 0; size -= 1) reader.u30(); }
  const names = [{ name: '' }];
  for (let count = reader.u30(), index = 1; index < count; index += 1) {
    const kind = reader.u8();
    if (kind === 0x07 || kind === 0x0d) names.push({ namespace: namespaces[reader.u30()], name: strings[reader.u30()] });
    else if (kind === 0x0f || kind === 0x10) names.push({ name: strings[reader.u30()] });
    else if (kind === 0x11 || kind === 0x12) names.push({ name: '' });
    else if (kind === 0x09 || kind === 0x0e) { names.push({ name: strings[reader.u30()] }); reader.u30(); }
    else if (kind === 0x1b || kind === 0x1c) { reader.u30(); names.push({ name: '' }); }
    else if (kind === 0x1d) { reader.u30(); for (let size = reader.u30(); size > 0; size -= 1) reader.u30(); names.push({ name: '' }); }
    else throw new Error(`Unsupported multiname kind ${kind}`);
  }
  for (let count = reader.u30(); count > 0; count -= 1) {
    const parameters = reader.u30();
    reader.u30();
    for (let index = 0; index < parameters; index += 1) reader.u30();
    reader.u30();
    const flags = reader.u8();
    if (flags & 0x08) for (let options = reader.u30(); options > 0; options -= 1) { reader.u30(); reader.u8(); }
    if (flags & 0x80) for (let index = 0; index < parameters; index += 1) reader.u30();
  }
  for (let count = reader.u30(); count > 0; count -= 1) { reader.u30(); for (let items = reader.u30(); items > 0; items -= 1) { reader.u30(); reader.u30(); } }
  const traits = () => {
    const methods = new Map();
    for (let count = reader.u30(); count > 0; count -= 1) {
      const name = names[reader.u30()]?.name;
      const kind = reader.u8();
      const type = kind & 15;
      if (type === 0 || type === 6) { reader.u30(); reader.u30(); if (reader.u30()) reader.u8(); }
      else { reader.u30(); const method = reader.u30(); if (type === 1 || type === 2 || type === 3) methods.set(name, method); }
      if (kind & 0x40) for (let items = reader.u30(); items > 0; items -= 1) reader.u30();
    }
    return methods;
  };
  const classCount = reader.u30();
  const instances = [];
  for (let index = 0; index < classCount; index += 1) {
    const name = names[reader.u30()];
    reader.u30();
    const flags = reader.u8();
    if (flags & 0x08) reader.u30();
    for (let interfaces = reader.u30(); interfaces > 0; interfaces -= 1) reader.u30();
    const constructor = reader.u30();
    instances.push({ name: name.namespace ? `${name.namespace}.${name.name}` : name.name, constructor, methods: traits() });
  }
  for (let index = 0; index < classCount; index += 1) { reader.u30(); traits(); }
  for (let count = reader.u30(); count > 0; count -= 1) { reader.u30(); traits(); }
  const bodies = new Map();
  for (let count = reader.u30(); count > 0; count -= 1) {
    const method = reader.u30();
    reader.u30(); reader.u30(); reader.u30(); reader.u30();
    bodies.set(method, reader.bytes(reader.u30()));
    for (let handlers = reader.u30(); handlers > 0; handlers -= 1) { reader.u30(); reader.u30(); reader.u30(); reader.u30(); reader.u30(); }
    traits();
  }
  const pushed = ([op, value]) => (op === 0x24 ? (value << 24) >> 24 : op === 0x25 ? value : op === 0x2d ? ints[value] : undefined);
  const result = new Map();
  for (const { name, constructor, methods } of instances) {
    const frames = new Map();
    let frame;
    for (const instruction of instructions(bodies.get(constructor) ?? new Uint8Array())) {
      // addFrameScript(index, frameN, …): each zero-based index is pushed before its method is read (getlex or getproperty).
      const number = pushed(instruction);
      if (number !== undefined) frame = number;
      else if ((instruction[0] === 0x60 || instruction[0] === 0x66) && frame !== undefined && methods.has(names[instruction[1]]?.name)) {
        const script = { stop: false, play: false, goto: null };
        let argument;
        for (const step of instructions(bodies.get(methods.get(names[instruction[1]].name)) ?? new Uint8Array())) {
          const value = pushed(step);
          if (value !== undefined) argument = value;
          else if (step[0] === 0x4f || step[0] === 0x46) {
            const called = names[step[1]]?.name;
            if (called === 'stop') script.stop = true;
            else if (called === 'play') script.play = true;
            else if (called === 'gotoAndPlay' || called === 'gotoAndStop') { script.goto = argument ?? null; script.stop = called === 'gotoAndStop'; }
          }
        }
        frames.set(frame + 1, script);
        frame = undefined;
      }
    }
    if (frames.size) result.set(name, frames);
  }
  return result;
}

export const swfClipInternals = { Reader, frameScripts };
