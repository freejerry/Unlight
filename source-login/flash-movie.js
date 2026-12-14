// Plays the original Flash movies the client shows (feat cut-ins, quest story captions and balloons, the opening
// balloons) from the packages tools/legacy-web/bake_swf_art.mjs exports: the SWF's timeline and vector shapes as data
// and its bitmaps as JPEG, PNG and WebP files. Nothing here reads a SWF.
//
// A package (.flm) is "FLM1", a u32 header length, the header (deflate-raw JSON: width, height, frameRate, frames,
// scripts, dictionary) and the bitmap files one after another. The timeline logic is Flash's: nested timelines that
// keep playing while the root waits at a stop(), frame scripts (stop, play, gotoAnd…), buttons with up/over/down/hit
// states. Frames are drawn by flash-gl.js (WebGL 2: colour transforms, blend modes, masks, blur and glow on the GPU)
// or, without WebGL 2, by flash-canvas.js.
import { drawCanvas } from './flash-canvas.js';
import { drawWebGl, webGlAvailable } from './flash-gl.js';
import { IDENTITY, NO_TINT, buttonRecords, concat, contentBox } from './flash-shape.js';

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}

/** Reads a package's bytes into a movie and its decoded bitmaps. */
export async function readFlashMovie(buffer) {
  const bytes = new Uint8Array(buffer);
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== 'FLM1') throw new Error('Not a movie package');
  const length = new DataView(buffer instanceof ArrayBuffer ? buffer : bytes.buffer, bytes.byteOffset).getUint32(4, true);
  const header = JSON.parse(await inflateRaw(bytes.subarray(8, 8 + length)));
  const data = bytes.subarray(8 + length);
  const scripts = entries => new Map(entries ?? []);
  const dictionary = new Map(header.dictionary.map(([id, definition]) => [id,
    definition.type === 'sprite' ? { ...definition, scripts: scripts(definition.scripts) } : definition]));
  const movie = { width: header.width, height: header.height, frameRate: header.frameRate, frames: header.frames,
    frameCount: header.frames.length, scripts: scripts(header.scripts), dictionary };
  const images = new Map();
  await Promise.all([...dictionary].filter(([, definition]) => definition.type === 'bitmap').map(async ([id, definition]) => {
    const blob = new Blob([data.subarray(definition.offset, definition.offset + definition.length)], { type: definition.mime });
    try { images.set(id, await createImageBitmap(blob, { premultiplyAlpha: 'premultiply' })); } catch { /* left out, as Flash would */ }
  }));
  return { movie, images, paths: new WeakMap(), tints: new Map() };
}

/** Fetches and reads one package. */
export async function loadFlashMovie(url, { signal } = {}) {
  const response = await fetch(url, { signal, redirect: 'error' });
  if (!response.ok) throw Object.assign(new Error('Original movie unavailable.'), { status: response.status });
  return readFlashMovie(await response.arrayBuffer());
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


let preferred = 'webgl2';
/** Picks the renderer for later draws ('webgl2' or 'canvas'); the checks compare the two. */
export function useRenderer(name) { preferred = name; }

/**
 * A playing instance of a loaded movie. `draw` paints the current frame on a 2D context at `scale` device pixels per
 * stage pixel, and `step` moves every playing timeline one frame on; the root stops on its last frame as FeatImage's
 * movie does.
 */
export function createFlashMovieInstance(loaded) {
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
    /** The renderer the last draw used. */
    renderer: null,
    draw(context, scale = 1) {
      if (preferred === 'webgl2' && webGlAvailable() && drawWebGl(loaded, root, context, scale)) { this.renderer = 'webgl2'; return; }
      this.renderer = 'canvas';
      drawCanvas(loaded, root, context, scale, spare);
    },
  };
}
