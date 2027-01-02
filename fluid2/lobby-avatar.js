import { artRasterScale, prepareArtCanvas } from './art-raster.js';

export const AVATAR_WIDTH = 290;
export const AVATAR_HEIGHT = 450;
const ORIGIN_X = 130;
const ORIGIN_Y = 410;
const AVATAR_FRAME = { x: 0, y: 0, width: AVATAR_WIDTH, height: AVATAR_HEIGHT };
// A few accessories extend beyond the original portrait bitmap.
const PORTRAIT_BLEED = 32;
const FITTING_FRAME = {
  x: -PORTRAIT_BLEED,
  y: -PORTRAIT_BLEED,
  width: AVATAR_WIDTH + 2 * PORTRAIT_BLEED,
  height: AVATAR_HEIGHT + 2 * PORTRAIT_BLEED,
};
const PART_FILE = /^public\/image\/avatar_parts\/([A-Za-z0-9_]+_p(\d{1,3}))\.swf$/;
const WARDROBE = new URL("avatar-wardrobe/", import.meta.url);
const previews = new WeakMap();
const images = new Map();
// AvatarClip.CASHED_CONTAINER: one part container per equipped-part list for the page, so the random variants a list
// rolled (each part movie's first frame runs gotoAndStop on a random frame) stay the same wherever it is shown.
const rolls = new Map();
let manifest;

async function readIndex(path) {
  const response = await fetch(new URL(path, import.meta.url));
  if (!response.ok) throw new Error(`Avatar index unavailable (${response.status})`);
  return response.json();
}

function loadManifest() {
  manifest ??= Promise.all([
    readIndex("avatar-catalog.json"),
    readIndex(new URL("index.json", WARDROBE)),
  ]).catch(error => {
    manifest = undefined;
    throw error;
  });
  return manifest;
}

function sourceSheet(raster, index) {
  const sheet = raster.sheets[index];
  if (!Number.isInteger(index) || !sheet || !/^sheet-\d+\.png$/.test(sheet.file) ||
      ![sheet.width, sheet.height].every(value => Number.isInteger(value) && value > 0 && value <= 4096)) return null;
  return { ...sheet, url: new URL(sheet.file, WARDROBE) };
}

function variantName(raster, name, roll) {
  const span = raster.variants?.[name];
  if (!Array.isArray(span) || span.length !== 2 || !span.every(Number.isInteger) || span[0] > span[1]) return name;
  if (!roll.has(name)) roll.set(name, span[0] + Math.floor(Math.random() * (span[1] - span[0] + 1)));
  return `${name}@${roll.get(name)}`;
}

function sourceLayer(catalogue, raster, layer, roll) {
  const file = PART_FILE.exec(layer.path);
  if (layer.availability !== "present" || !file || Number(file[2]) !== layer.depth ||
      !catalogue.assets[layer.path] || catalogue.depthAnchors[layer.depth] !== layer.anchor) return null;
  const clip = raster.parts[variantName(raster, file[1], roll)];
  const anchor = layer.anchor === null ? [0, 0] : raster.anchors[layer.anchor];
  if (!clip || !Array.isArray(anchor) || anchor.length !== 2 || !anchor.every(Number.isFinite) ||
      ![clip.x, clip.y, clip.width, clip.height].every(Number.isInteger)) return null;
  if (clip.width === 0 && clip.height === 0) return { blank: true };
  const sheet = sourceSheet(raster, clip.sheet);
  if (!sheet || ![clip.sx, clip.sy].every(value => Number.isInteger(value) && value >= 0) ||
      clip.width < 1 || clip.width > 512 || clip.height < 1 || clip.height > 512 ||
      clip.sx + clip.width > sheet.width || clip.sy + clip.height > sheet.height) return null;
  return { ...clip, sheet, x: ORIGIN_X + anchor[0] + clip.x, y: ORIGIN_Y + anchor[1] + clip.y };
}

function variantRoll(partIds) {
  const key = partIds.join(",");
  if (!rolls.has(key)) rolls.set(key, new Map());
  return rolls.get(key);
}

function layout(catalogue, raster, partIds, roll) {
  const ordered = partIds.map(id => ({ id, part: catalogue.parts[id] }));
  // AvatarPartInventory sorts equipped parts by descending part type before attaching them.
  ordered.sort((a, b) => (b.part?.type ?? -1) - (a.part?.type ?? -1));
  const missing = new Set();
  const layers = [];
  for (const { id, part } of ordered) {
    if (!part || !Array.isArray(part.layers) || !Array.isArray(part.color) || part.color.length !== 4 || part.color[3] !== 1 ||
        part.color.some(value => !Number.isFinite(value) || value < 0 || value >= 10)) {
      missing.add(id);
      continue;
    }
    if (part.emptyImageReference) missing.add(id);
    for (const layer of part.layers) {
      const clip = sourceLayer(catalogue, raster, layer, roll);
      if (!clip) missing.add(id);
      else if (!clip.blank) layers.push({ ...clip, id, depth: layer.depth, order: layers.length, color: part.color });
    }
  }
  // At equal depth the original inserts later attachments below earlier ones.
  layers.sort((a, b) => a.depth - b.depth || b.order - a.order);
  return { layers, missing };
}

function visibleBounds(layers) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const { x, y, width, height } of layers) {
    left = Math.min(left, Math.floor(x));
    top = Math.min(top, Math.floor(y));
    right = Math.max(right, Math.ceil(x + width));
    bottom = Math.max(bottom, Math.ceil(y + height));
  }
  return Number.isFinite(left)
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : AVATAR_FRAME;
}

function loadImage(url) {
  if (!images.has(url.href)) {
    const image = new Image();
    image.src = url.href;
    images.set(url.href, image.decode().then(() => image).catch(error => {
      images.delete(url.href);
      throw error;
    }));
  }
  return images.get(url.href);
}

function drawLayer(context, image, { sx, sy, x, y, width, height, color: [red, green, blue] }) {
  if (red === 1 && green === 1 && blue === 1) {
    context.drawImage(image, sx, sy, width, height, x, y, width, height);
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const scratch = canvas.getContext("2d");
  scratch.drawImage(image, sx, sy, width, height, 0, 0, width, height);
  const pixels = scratch.getImageData(0, 0, width, height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i] *= red;
    pixels.data[i + 1] *= green;
    pixels.data[i + 2] *= blue;
  }
  scratch.putImageData(pixels, 0, 0);
  context.drawImage(canvas, x, y);
}

function showAvatarArrival(canvas, request, signal, fadeOnly) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || typeof canvas.animate !== "function") return;
  // AvatarClip uses sine-out opacity in Match mode and a sine-in slide in the Lobby.
  const frames = Array.from({ length: 13 }, (_, step) => {
    const angle = step * Math.PI / 24;
    if (fadeOnly) return { opacity: Math.sin(angle) };
    const opacity = 1 - Math.cos(angle);
    return { opacity, transform: `translateX(${200 * (1 - opacity)}px)` };
  });
  const animation = canvas.animate(frames, (fadeOnly ? 500 : 2100) / 1.7);
  request.animation = animation;
  const stop = () => animation.cancel();
  signal?.addEventListener("abort", stop, { once: true });
  const cleanup = () => signal?.removeEventListener("abort", stop);
  void animation.finished.then(cleanup, cleanup);
}

export function applyPortraitFrame(canvas, { frame, reference }) {
  const style = canvas.style;
  style.setProperty('--portrait-reference-width', reference.width);
  style.setProperty('--portrait-reference-height', reference.height);
  style.setProperty('--portrait-frame-width', frame.width);
  style.setProperty('--portrait-offset-x', frame.x - reference.x - reference.width / 2);
  style.setProperty('--portrait-offset-bottom', reference.y + reference.height - frame.y - frame.height);
}

// `arrival`: "slide" is AvatarClip's Lobby show thread, "fade" its show thread elsewhere, "none" draws without one
// (an AvatarClip that already exists is not shown again when a view returns).
// `framingPartIds` uses the initial outfit as the placement reference for subsequent outfit changes.
export async function renderLobbyAvatar(canvas, equippedPartIds, {
  signal, fadeOnly = false, arrival = fadeOnly ? 'fade' : 'slide', framingPartIds,
} = {}) {
  if (signal?.aborted) return null;
  const partIds = Array.isArray(equippedPartIds) && equippedPartIds.every(id => Number.isSafeInteger(id) && id > 0)
    ? equippedPartIds.slice() : [];
  const request = {};
  previews.get(canvas)?.animation?.cancel();
  previews.set(canvas, request);
  const current = () => previews.get(canvas) === request && !signal?.aborted;
  const scale = artRasterScale(canvas);
  const frame = framingPartIds ? FITTING_FRAME : AVATAR_FRAME;
  const { x, y, width, height } = frame;
  const prepare = () => {
    const context = prepareArtCanvas(canvas, width, height, scale);
    if (framingPartIds) {
      canvas.style.removeProperty('width');
      canvas.style.removeProperty('height');
    }
    return context;
  };
  // Keep showing the current fitting while the next outfit's sheets load.
  const initialContext = !framingPartIds || !partIds.length ? prepare() : null;
  canvas.dataset.avatarParts = partIds.join(",");
  canvas.dataset.avatarLayers = "0";
  delete canvas.dataset.avatarMissingParts;
  if (!partIds.length) {
    canvas.dataset.avatarState = "unavailable";
    return { partIds, missingPartIds: [], layerCount: 0 };
  }
  canvas.dataset.avatarState = "loading";
  try {
    const [catalogue, raster] = await loadManifest();
    if (!current()) return null;
    const roll = variantRoll(framingPartIds ?? partIds);
    const { layers, missing } = layout(catalogue, raster, partIds, roll);
    const artwork = await Promise.all(layers.map(async layer => {
      try {
        const { url, width, height } = layer.sheet;
        const image = await loadImage(url);
        if (image.naturalWidth === width && image.naturalHeight === height) return image;
      } catch {
        // A failed raster sheet must not hide available equipment from other sheets.
      }
      missing.add(layer.id);
      return null;
    }));
    if (!current()) return null;
    const reference = framingPartIds
      ? visibleBounds(layout(catalogue, raster, framingPartIds, roll).layers)
      : undefined;
    const context = initialContext ?? prepare();
    if (!context) throw new Error("Avatar canvas unavailable");
    const container = document.createElement("canvas");
    const parts = prepareArtCanvas(container, width, height, scale);
    parts.translate(-x, -y);
    let layerCount = 0;
    for (const [index, layer] of layers.entries()) {
      if (!artwork[index]) continue;
      drawLayer(parts, artwork[index], layer);
      layerCount += 1;
    }
    // AvatarClip's DrawThread draws the part container into the cached bitmap, and again a second later over the
    // first draw without clearing it, so partly transparent edges are drawn twice.
    context.drawImage(container, 0, 0, width, height);
    context.drawImage(container, 0, 0, width, height);
    const missingPartIds = [...new Set(partIds.filter(id => missing.has(id)))];
    if (missingPartIds.length) canvas.dataset.avatarMissingParts = missingPartIds.join(",");
    canvas.dataset.avatarLayers = String(layerCount);
    canvas.dataset.avatarState = !layerCount ? "unavailable" : missingPartIds.length ? "partial" : "ready";
    if (layerCount && arrival !== 'none') showAvatarArrival(canvas, request, signal, arrival === 'fade');
    return { partIds, missingPartIds, layerCount, ...(reference && { frame, reference }) };
  } catch (error) {
    if (!current()) return null;
    canvas.width = width * scale;
    canvas.dataset.avatarState = "error";
    throw error;
  }
}
