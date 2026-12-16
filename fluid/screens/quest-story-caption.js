// Readable captions for the Quest story movie on a portrait phone. Every caption page of a story movie is one
// pre-rendered bitmap (white text with a dark rim, one or two lines, 500-590 px wide) placed on the root timeline
// inside the movie's scroll banner. Fitted to a phone's width the whole band is drawn at about 0.55x, so the text
// is 6-7 px high. This module finds the caption bitmap the root shows at a frame and cuts each of its lines at the
// gaps between glyphs into pieces short enough to be drawn at full size, so the same original lettering can be
// re-wrapped below the movie. Nothing is redrawn or re-typeset: the pieces are crops of the movie's own bitmap.

// A caption bitmap: one fill, wider than a title and no taller than two lines.
const MIN_WIDTH = 300;
const MAX_HEIGHT = 64;
// The chapter title of some movies (quest_story_a) is a bitmap of the same shape near the top of the stage; the
// captions sit lower, inside the scroll.
const MIN_TOP = 80;
const INK = 48; // alpha above which a pixel is lettering (the rim's soft edge is lower)

/** Reads the movie's dictionary once; `at(frame)` gives the caption bitmap the root shows then, with its alpha. */
export function captionTrack(loaded) {
  const { movie, images } = loaded;
  const captions = new Map();
  for (const [id, definition] of movie.dictionary) {
    if (definition.type !== 'shape' || definition.layers?.length !== 1 || definition.layers[0].fills.length !== 1) continue;
    const style = definition.layers[0].fills[0].style;
    const image = style?.type === 'bitmap' ? images.get(style.bitmap) : null;
    if (image && image.width >= MIN_WIDTH && image.height <= MAX_HEIGHT) captions.set(id, { id, image });
  }
  // The root display list, replayed from the frame tags (the story movies run straight through, without gotos).
  const list = new Map();
  let done = 0;
  function enter(number) {
    for (const command of movie.frames[number - 1] ?? []) {
      if (command.remove !== undefined) { list.delete(command.remove); continue; }
      const previous = list.get(command.depth);
      const entry = command.move && previous ? { ...previous } : command.id !== undefined ? { id: command.id, matrix: null, tint: null } : null;
      if (!entry) continue;
      if (command.id !== undefined) entry.id = command.id;
      if (command.matrix) entry.matrix = command.matrix;
      if (command.colorTransform) entry.tint = command.colorTransform;
      list.set(command.depth, entry);
    }
  }
  return {
    empty: captions.size === 0,
    at(frame) {
      if (frame < done) { list.clear(); done = 0; }
      while (done < frame) enter(++done);
      let best = null;
      for (const entry of list.values()) {
        const caption = captions.get(entry.id);
        const top = entry.matrix?.[5] ?? 0;
        if (!caption || top < MIN_TOP) continue;
        if (!best || top > best.top) best = { ...caption, top, alpha: entry.tint ? entry.tint[3] + entry.tint[7] / 255 : 1 };
      }
      return best;
    },
  };
}

/**
 * Cuts a caption bitmap into pieces no wider than `maxWidth` bitmap pixels: each line on its own, a line that is
 * too wide split into equal-ish parts at the glyph gaps nearest the even split. Returns source rectangles.
 */
export function wrapCaption(image, maxWidth) {
  const { width, height } = image;
  // The movie package's bitmaps are ImageBitmaps: read the pixels through a canvas.
  const surface = new OffscreenCanvas(width, height);
  const reader = surface.getContext('2d', { willReadFrequently: true });
  reader.drawImage(image, 0, 0);
  const data = reader.getImageData(0, 0, width, height).data;
  const ink = (x, y) => data[(y * width + x) * 4 + 3] > INK;
  const rowInk = (y) => { for (let x = 0; x < width; x += 1) if (ink(x, y)) return true; return false; };
  // Lines: runs of rows with ink, a gap of a row or two kept inside the line (punctuation, the rim).
  const bands = [];
  let start = -1;
  let blank = 0;
  for (let y = 0; y <= height; y += 1) {
    const has = y < height && rowInk(y);
    if (has) { if (start < 0) start = y; blank = 0; continue; }
    if (start < 0) continue;
    if (++blank > 2 || y === height) { bands.push([start, y - blank + 1]); start = -1; blank = 0; }
  }
  const pieces = [];
  for (const [top, bottom] of bands) {
    const column = new Uint8Array(width);
    for (let x = 0; x < width; x += 1) for (let y = top; y < bottom; y += 1) if (ink(x, y)) { column[x] = 1; break; }
    let left = column.indexOf(1);
    const right = column.lastIndexOf(1) + 1;
    if (left < 0) continue;
    const pad = 2;
    const rect = (x0, x1) => ({ x: Math.max(0, x0 - pad), y: Math.max(0, top - pad), w: Math.min(width, x1 + pad) - Math.max(0, x0 - pad),
      h: Math.min(height, bottom + pad) - Math.max(0, top - pad) });
    const parts = Math.max(1, Math.ceil((right - left) / maxWidth));
    for (let part = parts; part > 1; part -= 1) {
      const target = left + (right - left) / part;
      // The blank column nearest the even split that keeps the piece within maxWidth.
      let cut = -1;
      for (let d = 0; d < maxWidth; d += 1) {
        for (const x of [Math.round(target) - d, Math.round(target) + d]) {
          if (x > left && x < right && x - left <= maxWidth && !column[x]) { cut = x; break; }
        }
        if (cut >= 0) break;
      }
      if (cut < 0) cut = Math.min(right, left + maxWidth);
      pieces.push(rect(left, cut));
      left = cut;
      while (left < right && !column[left]) left += 1;
    }
    pieces.push(rect(left, right));
  }
  return pieces;
}
