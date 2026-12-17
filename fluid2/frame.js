// fluid2's wider frame (stage.js fitFullScreen): the original 760-wide stage stays where every module measures it, in
// the middle of the frame, and the bands beside it (--side wide, up to 300 px for the 2:1 frame) are filled here and
// in frame.css. Nothing here changes what a screen does; it only draws past the stage's edges and moves edge widgets.
//
// Backgrounds are continued into the bands by mirroring their own outer columns (a mirror keeps the art's colours,
// texture and light at the seam), darkened towards the frame's edge so the continuation stays quiet next to the
// authored picture. The padded pictures are made once per file from the original art and handed to CSS as
// custom properties on the root (--pad-<name>).
export const MAX_SIDE = 300;

const padded = new Map();

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Unable to load ${url}`));
    image.src = url;
  });
}

/** The picture at `url` widened by `pad` px of mirrored edge on each side, as an object URL. */
// `blur` (px) softens the mirrored bands: for a picture with figures near its edges, so a mirrored face reads as
// light and colour rather than as a second figure.
//
// `mode` "mirror" turns the outer columns over; "edge" stretches the outermost column (for a picture laid over others,
// such as a frame with gauges and plates near its edges, whose mirror would show them twice); "auto" picks "edge" when
// the picture has see-through pixels near its sides. `hollow` leaves the authored columns empty, for a padded copy
// drawn under the picture itself.
export function mirrorPad(url, { pad = MAX_SIDE, shade = 0.45, blur = 0, top = 0, height, mode = "mirror",
  hollow = false } = {}) {
  const key = `${url}|${pad}|${shade}|${blur}|${top}|${height}|${mode}|${hollow}`;
  if (!padded.has(key)) {
    padded.set(key, loadImage(url).then(image => {
      const rows = height ?? image.naturalHeight - top;
      const width = image.naturalWidth;
      const canvas = document.createElement("canvas");
      canvas.width = width + 2 * pad;
      canvas.height = rows;
      const context = canvas.getContext("2d");
      context.imageSmoothingEnabled = false;
      context.drawImage(image, 0, top, width, rows, pad, 0, width, rows);
      const edge = mode === "edge" || (mode === "auto" && seeThroughSides(context, pad, width, rows));
      const band = Math.min(pad, width);
      if (edge) {
        // The outermost column of each side, stretched over the band.
        context.drawImage(image, 0, top, 1, rows, 0, 0, pad, rows);
        context.drawImage(image, width - 1, top, 1, rows, pad + width, 0, pad, rows);
      } else {
        // Each band is the art's outer `pad` columns turned over, so the seam meets itself.
        for (const [from, to] of [[0, pad], [width - band, pad + width]]) {
          context.save();
          context.translate(from === 0 ? pad : to + band, 0);
          context.scale(-1, 1);
          context.drawImage(image, from, top, band, rows, 0, 0, band, rows);
          context.restore();
        }
      }
      if (blur > 0) {
        // Soften each band by drawing it down to a small copy and back up with smoothing (canvas `filter` is not
        // drawn by every browser). A little of the art beside the seam goes with it, so the seam does not jump.
        const step = Math.max(2, Math.round(blur / 2));
        for (const x of [0, pad + width - Math.min(blur, width)]) {
          const bandWidth = pad + Math.min(blur, width);
          const small = document.createElement("canvas");
          small.width = Math.max(1, Math.round(bandWidth / step));
          small.height = Math.max(1, Math.round(rows / step));
          const smallContext = small.getContext("2d");
          smallContext.imageSmoothingEnabled = true;
          smallContext.imageSmoothingQuality = "high";
          smallContext.drawImage(canvas, x, 0, bandWidth, rows, 0, 0, small.width, small.height);
          context.save();
          context.imageSmoothingEnabled = true;
          context.imageSmoothingQuality = "high";
          context.beginPath();
          context.rect(x === 0 ? 0 : pad + width, 0, pad, rows);
          context.clip();
          context.drawImage(small, 0, 0, small.width, small.height, x, 0, bandWidth, rows);
          context.restore();
        }
      }
      if (shade > 0) {
        for (const [start, end] of [[pad, 0], [pad + width, pad * 2 + width]]) {
          const gradient = context.createLinearGradient(start, 0, end, 0);
          gradient.addColorStop(0, "rgb(0 0 0 / 0)");
          gradient.addColorStop(1, `rgb(0 0 0 / ${shade})`);
          context.fillStyle = gradient;
          context.fillRect(Math.min(start, end), 0, Math.abs(end - start), rows);
        }
      }
      if (hollow) context.clearRect(pad, 0, width, rows);
      return new Promise(resolve => canvas.toBlob(blob => resolve(URL.createObjectURL(blob)), "image/png"));
    }));
  }
  return padded.get(key);
}

// True when the picture (drawn at `pad` in the canvas) has see-through pixels in its outer 24 columns.
function seeThroughSides(context, pad, width, rows) {
  const span = Math.min(24, width);
  for (const x of [pad, pad + width - span]) {
    const { data } = context.getImageData(x, 0, span, rows);
    for (let index = 3; index < data.length; index += 4) if (data[index] < 250) return true;
  }
  return false;
}

/** Sets --pad-<name> on the root to the padded picture once it is ready. */
export function providePad(name, url, options) {
  mirrorPad(url, options).then(
    href => document.documentElement.style.setProperty(`--pad-${name}`, `url("${href}")`),
    error => console.warn(`fluid2: no padded art for ${name}`, error),
  );
}

// The title (event_title.jpg is the 760x680 picture under the logo) and the Lobby's header and room.
providePad("title", "/source-login/title-art/event_title.jpg", { blur: 14, shade: 0.6 });
providePad("lobby-header", "/source-login/lobby-art/header.png", { shade: 0.3 });
providePad("lobby-room", "/source-login/lobby-art/background.png", { shade: 0.5 });
// The entrance banner (SHOP … LIBRARY, rows 32-144 of the entrance picture) continues as a soft band.
providePad("lobby-banner", "/source-login/lobby-art/entrances-blank.png", { top: 32, height: 112, blur: 24, shade: 0.6 });

// Screens draw their backgrounds as <img> elements the stage's width (760 px at the stage's left edge): each of those
// gets a band element under it that continues it into the frame's sides, following the image when its file changes
// (a battle's field changes with the stage it is fought on). The containers between such an image and the stage are
// the screen's own 760/780-wide roots; they stop clipping at the stage's edge (data-frame-open, frame.css) so the
// band can show. A screen that needs something else is handled by its own rules in frame.css.
const STAGE_WIDTHS = [760, 780];
const near = (value, target) => Math.abs(value - target) < 1.5;

function stageBox(node, stage) {
  const zoom = Number.parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const box = node.getBoundingClientRect();
  const origin = stage.getBoundingClientRect();
  return { x: (box.x - origin.x) / zoom, y: (box.y - origin.y) / zoom, width: box.width / zoom, height: box.height / zoom };
}

function isStageWide(node, stage) {
  if (!node.isConnected || node.closest("[data-frame-keep]")) return false;
  const box = stageBox(node, stage);
  return near(box.x, 0) && STAGE_WIDTHS.some(width => near(box.width, width)) && box.height > 0;
}

// Scenery is mirrored (a battle's field layers, the dark room); every other picture is a screen's panel art, often with
// captions and frames near its sides, and gets its outer column stretched instead, so nothing shows twice or reversed.
const SCENERY = [/\/quest-battle-stage\d+-/, /\/lobby-darkroom-art\/background\./];

// Pictures that are not backgrounds although they are the stage's size: the Lobby's entrance base (its banner row is
// continued by frame.css from the banner itself).
const KEEP = [/\/lobby-art\/hover\/entrances-base/];

// The picture itself is widened: it gets the band width as padding on both sides (moved left by as much, so the
// authored columns stay put) and the padded copy, hollow in the middle, as its background. Its opacity, transforms and
// hiding then apply to the continuation too.
function extend(image, stage) {
  const src = image.currentSrc;
  if (image.dataset.framePad === src) return;
  // A widened picture whose file changes stays widened (its box is no longer the stage's width to measure).
  if (image.dataset.framePad === undefined && (!src || KEEP.some(pattern => pattern.test(src)) ||
      !isStageWide(image, stage))) return;
  if (!src) return;
  image.dataset.framePad = src;
  for (let parent = image.parentElement; parent && parent !== stage; parent = parent.parentElement) {
    if (isStageWide(parent, stage)) parent.dataset.frameOpen = "";
  }
  const scenery = SCENERY.some(pattern => pattern.test(src));
  mirrorPad(src, { mode: scenery ? "mirror" : "edge", shade: scenery ? 0.5 : 0.25, hollow: true }).then(href => {
    if (image.dataset.framePad === src) image.style.setProperty("--frame-pad", `url("${href}")`);
  }, () => {});
}

function watchStage() {
  const stage = document.getElementById("stage");
  if (!stage) return;
  let queued = false;
  const pending = new Set();
  const scan = () => {
    queued = false;
    const images = pending.size ? [...pending] : [...stage.querySelectorAll("img")];
    pending.clear();
    for (const image of images) {
      if (image.complete) extend(image, stage);
      else image.addEventListener("load", () => extend(image, stage), { once: true });
    }
  };
  const queue = (nodes) => {
    for (const node of nodes) pending.add(node);
    if (!queued) {
      queued = true;
      requestAnimationFrame(scan);
    }
  };
  new MutationObserver(records => {
    const images = [];
    for (const record of records) {
      if (record.type === "attributes" && record.target instanceof HTMLImageElement) images.push(record.target);
      for (const node of record.addedNodes) {
        if (node instanceof HTMLImageElement) images.push(node);
        else if (node instanceof Element) images.push(...node.querySelectorAll("img"));
      }
    }
    if (images.length) queue(images);
  }).observe(stage, { subtree: true, childList: true, attributes: true, attributeFilter: ["src"] });
  // A screen that is shown or laid out again (no new image) is looked at once more.
  window.addEventListener("resize", () => queue(stage.querySelectorAll("img")));
  stage.addEventListener("game-screen-change", () => setTimeout(() => queue(stage.querySelectorAll("img")), 50));
  queue(stage.querySelectorAll("img"));
}
watchStage();
