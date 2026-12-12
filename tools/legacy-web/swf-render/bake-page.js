// Runs inside the bake browser page (bake_swf_art.mjs): plays an original SWF with the reference player and hands
// each frame back as a PNG with the box its pixels cover.
import { createSwfClipInstance, jpegBytes, loadSwfClip } from './swf-clip-player.js';
import { parseSwfClip } from './swf-clip.js';
import { parseVectorMovie } from './swf-vector.js';

let session = null;

function alphaBox(context, width, height) {
  const { data } = context.getImageData(0, 0, width, height);
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      if (!data[row + x * 4 + 3]) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < 0 ? null : [left, top, right + 1 - left, bottom + 1 - top];
}

async function png(canvas) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let index = 0; index < bytes.length; index += 0x8000) text += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(text);
}

/** Loads a movie. `hidden` names root children that are never drawn (they are baked as separate layers). */
async function open(url, { width = 760, height = 680, hidden = [] } = {}) {
  const loaded = await loadSwfClip(url);
  const instance = createSwfClipInstance(loaded);
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const missing = [...loaded.movie.dictionary].filter(([id, item]) => item.type === 'bitmap' && !loaded.images.has(id)).length;
  session = { instance, canvas, context, width, height, hidden };
  return { frameCount: instance.frameCount, frameRate: instance.frameRate, width: instance.width, height: instance.height, missing };
}

function hide(names, visible = false) {
  const touched = [];
  for (const name of names) {
    const child = session.instance.child(name);
    if (child) { touched.push([child, child.visible]); child.visible = visible; }
  }
  return touched;
}

/** Draws the current frame (the named children hidden) and returns it. */
async function capture({ only = null, buttonState = null } = {}) {
  const { instance, canvas, context, width, height } = session;
  const restore = [];
  if (only) {
    const target = instance.child(only);
    if (!target) return null;
    for (const child of session.instance.children()) {
      if (child !== target) { restore.push([child, child.visible]); child.visible = false; }
    }
    if (buttonState !== null) { restore.push([target, target.visible, target.buttonState]); target.buttonState = buttonState; }
    target.visible = true;
  } else restore.push(...hide(session.hidden));
  instance.draw(context, 1);
  for (const [child, visible, state] of restore.reverse()) {
    child.visible = visible;
    if (state !== undefined) child.buttonState = state;
  }
  const box = alphaBox(context, width, height);
  return { box, png: await png(canvas) };
}

function state() {
  const { instance } = session;
  const named = {};
  for (const name of ['btn_next', 'btn_skip', 'clic', 'hukidasi_p', 'hukidasi_e', 'hukidasi_ava', 'hukidasi_chara']) {
    const child = instance.child(name);
    if (child) named[name] = { hitBox: instance.hitBox(name), matrix: child.matrix, tint: child.tint };
  }
  return { frame: instance.frame, playing: instance.playing, named };
}

async function vector(url) {
  const response = await fetch(url);
  const bytes = new Uint8Array(await response.arrayBuffer());
  let fws = bytes;
  if (bytes[0] === 0x43) {
    const body = new Uint8Array(await new Response(new Blob([bytes.subarray(8)]).stream()
      .pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    fws = new Uint8Array(8 + body.length);
    fws.set(bytes.subarray(0, 8));
    fws[0] = 0x46;
    fws.set(body, 8);
  }
  const movie = parseVectorMovie(fws);
  return {
    frameRate: movie.frameRate,
    frameCount: movie.frameCount,
    frames: Array.from({ length: movie.frameCount }, (_, index) => movie.toSvg(index)),
  };
}

/** The first embedded JPEG of a SWF (DefineBits family), joined with its tables as the reference player does. */
async function jpeg(url) {
  const response = await fetch(url);
  const movie = await parseSwfClip(new Uint8Array(await response.arrayBuffer()));
  const bitmaps = [...movie.dictionary.values()].filter(item => item.type === 'bitmap' && item.format === 'jpeg' && !item.alpha);
  if (bitmaps.length !== 1) throw new Error(`Expected one JPEG, found ${bitmaps.length}`);
  const bytes = jpegBytes(bitmaps[0], movie.jpegTables);
  let text = '';
  for (let index = 0; index < bytes.length; index += 0x8000) text += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(text);
}

window.bake = {
  open, capture, state, vector, jpeg,
  step() { session.instance.step(); },
  nextFrame() { session.instance.nextFrame(); },
  setVisible(name, visible) { const child = session.instance.child(name); if (child) child.visible = visible; },
  setTint(name, tint) { const child = session.instance.child(name); if (child) child.tint = tint; },
};
window.bakeReady = true;
