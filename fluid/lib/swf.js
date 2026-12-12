// Reads the original SWFs the way the classic title does, without its stage: inflate a CWS movie, then either pick
// its embedded JPEG (DefineBitsJPEG2/3) or hand it to source-login's vector reader for crisp logos at any scale.
import { parseVectorMovie } from '/source-login/swf-vector.js';

export async function fetchMovie(url, signal) {
  const response = await fetch(url, { signal, redirect: 'error' });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] === 0x46) return bytes; // FWS
  if (bytes[0] !== 0x43 || bytes[1] !== 0x57 || bytes[2] !== 0x53) throw new Error('Not a SWF');
  const length = new DataView(bytes.buffer).getUint32(4, true);
  const stream = new Blob([bytes.subarray(8)]).stream().pipeThrough(new DecompressionStream('deflate'));
  const body = new Uint8Array(await new Response(stream).arrayBuffer());
  const out = new Uint8Array(length);
  out.set([0x46, 0x57, 0x53, bytes[3]]);
  new DataView(out.buffer).setUint32(4, length, true);
  out.set(body.subarray(0, length - 8), 8);
  return out;
}

function tags(fws) {
  const view = new DataView(fws.buffer, fws.byteOffset, fws.byteLength);
  const nbits = fws[8] >> 3;
  let offset = 8 + Math.ceil((5 + nbits * 4) / 8) + 4;
  const list = [];
  while (offset + 2 <= fws.length) {
    const header = view.getUint16(offset, true);
    offset += 2;
    const code = header >> 6;
    let length = header & 0x3f;
    if (length === 0x3f) { length = view.getUint32(offset, true); offset += 4; }
    list.push({ code, start: offset, length });
    offset += length;
    if (code === 0) break;
  }
  return list;
}

// The first JPEG bitmap of the movie as an ImageBitmap-ready Blob.
export function firstJpeg(fws) {
  for (const { code, start, length } of tags(fws)) {
    if (code !== 6 && code !== 21 && code !== 35) continue;
    let body = fws.subarray(start + 2, start + length);
    if (code === 35) {
      const size = new DataView(fws.buffer, fws.byteOffset + start + 2, 4).getUint32(0, true);
      body = fws.subarray(start + 6, start + 6 + size);
    }
    // Flash tolerates an erroneous FFD9FFD8 header in front of the real stream.
    if (body[0] === 0xff && body[1] === 0xd9 && body[2] === 0xff && body[3] === 0xd8) body = body.subarray(4);
    return new Blob([body], { type: 'image/jpeg' });
  }
  return null;
}

export async function vectorFrame(url, { scale = 1, signal } = {}) {
  const movie = parseVectorMovie(await fetchMovie(url, signal));
  return movie.rasterize(0, { scale });
}
