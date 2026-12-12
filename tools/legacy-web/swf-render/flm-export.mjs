// Turns one original SWF movie (a feat cut-in, a quest story caption, a balloon) into the client's movie package:
// the timeline as data plus the movie's bitmaps in web image formats, so the browser never reads a SWF.
//
// Package (.flm), little-endian:
//   "FLM1"  u32 header length  header (deflate-raw JSON)  bitmap bytes, one after another
// Header JSON: { width, height, frameRate, frames, scripts, dictionary: [[id, definition], ...] }, the movie exactly as
// swf-clip.js parses it (shapes and morph shapes as edges and styles in twips, sprites with their place/remove
// commands, buttons, frame scripts as stop/play/goto). A bitmap definition becomes
// { type: 'bitmap', width, height, mime, offset, length }, offset counted from the first byte after the header.
//
// Bitmaps: a plain JPEG keeps its original bytes (joined with the movie's JPEG tables); a lossless bitmap becomes a
// PNG (palette or RGBA, colours unpremultiplied, the same pixels); a JPEG with an alpha plane becomes a WebP
// (colour unpremultiplied, alpha lossless), decoded with ffmpeg.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync, deflateSync, inflateSync } from 'node:zlib';
import { parseSwfClip } from './swf-clip.js';
import { jpegBytes } from './swf-clip-player.js';

function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'latin1'), data])) >>> 0, 0);
  return Buffer.concat([head, data, crc]);
}

function png(width, height, colorType, rows, palette, transparency) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = colorType;
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header)];
  if (palette) parts.push(chunk('PLTE', palette));
  if (transparency) parts.push(chunk('tRNS', transparency));
  parts.push(chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

const unpremultiplied = (value, alpha) => (alpha === 255 ? value : alpha ? Math.min(255, Math.round(value * 255 / alpha)) : 0);

/** A PNG of a DefineBitsLossless(2) bitmap. */
function losslessPng(definition) {
  const { width, height, pixelFormat, colors, hasAlpha } = definition;
  const raw = inflateSync(definition.data);
  if (pixelFormat === 3) {
    const entry = hasAlpha ? 4 : 3;
    const palette = Buffer.alloc(colors * 3);
    const alphas = Buffer.alloc(colors);
    for (let index = 0; index < colors; index += 1) {
      const alpha = hasAlpha ? raw[index * entry + 3] : 255;
      for (let channel = 0; channel < 3; channel += 1) {
        const value = raw[index * entry + channel];
        palette[index * 3 + channel] = hasAlpha ? unpremultiplied(value, alpha) : value;
      }
      alphas[index] = alpha;
    }
    const stride = (width + 3) & ~3;
    const rows = Buffer.alloc((width + 1) * height);
    for (let y = 0; y < height; y += 1) raw.copy(rows, y * (width + 1) + 1, colors * entry + y * stride, colors * entry + y * stride + width);
    let last = colors;
    if (hasAlpha) while (last > 0 && alphas[last - 1] === 255) last -= 1;
    return png(width, height, 3, rows, palette, hasAlpha && last ? alphas.subarray(0, last) : null);
  }
  if (pixelFormat === 5) {
    const rows = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const from = (y * width + x) * 4;
        const to = y * (width * 4 + 1) + 1 + x * 4;
        const alpha = hasAlpha ? raw[from] : 255;
        rows[to] = unpremultiplied(raw[from + 1], alpha);
        rows[to + 1] = unpremultiplied(raw[from + 2], alpha);
        rows[to + 2] = unpremultiplied(raw[from + 3], alpha);
        rows[to + 3] = alpha;
      }
    }
    return png(width, height, 6, rows);
  }
  throw new Error(`Unsupported lossless bitmap format ${pixelFormat}`);
}

function ffmpeg(args, input) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args], { input, maxBuffer: 1 << 30 });
  if (result.status !== 0) throw new Error(`ffmpeg failed: ${result.stderr}`);
  return result.stdout;
}

/** A WebP of a DefineBitsJPEG3 bitmap: the JPEG's premultiplied colour with its alpha plane. */
function alphaJpegWebp(bytes, alphaPlane) {
  const probe = ffmpeg(['-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], bytes);
  const info = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', 'pipe:0'],
    { input: bytes });
  const [width, height] = String(info.stdout).trim().split(',').map(Number);
  const alpha = inflateSync(alphaPlane);
  for (let index = 0; index < width * height; index += 1) {
    const value = alpha[index] ?? 255;
    for (let channel = 0; channel < 3; channel += 1) probe[index * 4 + channel] = unpremultiplied(probe[index * 4 + channel], value);
    probe[index * 4 + 3] = value;
  }
  // Written to a file: through a pipe the muxer cannot go back to fill in the RIFF size.
  const folder = mkdtempSync(join(tmpdir(), 'flm-'));
  const file = join(folder, 'image.webp');
  ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-i', 'pipe:0',
    '-c:v', 'libwebp', '-quality', '92', '-pix_fmt', 'yuva420p', '-y', file], probe);
  const webp = readFileSync(file);
  rmSync(folder, { recursive: true });
  if (webp.readUInt32LE(4) !== webp.length - 8) throw new Error('Broken WebP');
  return { webp, width, height };
}

function imageSize(bytes) {
  if (bytes[0] === 0x89) return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  if (bytes[0] === 0x47) return [bytes.readUInt16LE(6), bytes.readUInt16LE(8)];
  for (let offset = 2; offset + 9 < bytes.length;) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    const marker = bytes[offset + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return [bytes.readUInt16BE(offset + 7), bytes.readUInt16BE(offset + 5)];
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
    offset += 2 + bytes.readUInt16BE(offset + 2);
  }
  throw new Error('Image size not found');
}

const mimeOf = bytes => (bytes[0] === 0x89 ? 'image/png' : bytes[0] === 0x47 ? 'image/gif' : 'image/jpeg');

/** Serialises maps and typed arrays of the parsed movie for JSON. */
function plain(value) {
  if (value instanceof Map) return [...value].map(([key, entry]) => [key, plain(entry)]);
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, plain(entry)]));
  return value;
}

/** The .flm package of one SWF file, and counts of what it holds. */
export async function exportMovie(swf) {
  const movie = await parseSwfClip(new Uint8Array(swf));
  const blobs = [];
  let offset = 0;
  const dictionary = new Map();
  const stats = { jpeg: 0, png: 0, webp: 0 };
  for (const [id, definition] of movie.dictionary) {
    if (definition.type !== 'bitmap') {
      dictionary.set(id, definition.type === 'sprite' ? { ...definition, scripts: definition.scripts } : definition);
      continue;
    }
    let bytes;
    let mime;
    let size;
    if (definition.format === 'jpeg') {
      const joined = Buffer.from(jpegBytes(definition, movie.jpegTables));
      if (definition.alpha?.length && mimeOf(joined) === 'image/jpeg') {
        const { webp, width, height } = alphaJpegWebp(joined, Buffer.from(definition.alpha));
        [bytes, mime, size] = [webp, 'image/webp', [width, height]];
        stats.webp += 1;
      } else {
        [bytes, mime, size] = [joined, mimeOf(joined), imageSize(joined)];
        stats.jpeg += 1;
      }
    } else {
      [bytes, mime, size] = [losslessPng(definition), 'image/png', [definition.width, definition.height]];
      stats.png += 1;
    }
    dictionary.set(id, { type: 'bitmap', width: size[0], height: size[1], mime, offset, length: bytes.length });
    blobs.push(bytes);
    offset += bytes.length;
  }
  const header = deflateRawSync(Buffer.from(JSON.stringify({
    width: movie.width, height: movie.height, frameRate: movie.frameRate,
    frames: plain(movie.frames), scripts: plain(movie.scripts), dictionary: plain(dictionary),
  })), { level: 9 });
  const head = Buffer.alloc(8);
  head.write('FLM1', 0, 'latin1');
  head.writeUInt32LE(header.length, 4);
  return { bytes: Buffer.concat([head, header, ...blobs]), header: header.length, bitmaps: offset, stats };
}
