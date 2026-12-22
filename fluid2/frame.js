import { openingLayout } from './battle-layout/configs.js';

// fluid2's wider frame (stage.js fitFullScreen): the original 760-wide stage stays where every module measures it, in
// the middle of the frame, and the bands beside it (--side wide, up to 500 px in battles) are filled here and
// in frame.css. Nothing here changes what a screen does; it only draws past the stage's edges and moves edge widgets.
//
// Backgrounds are continued into the bands by mirroring their own outer columns (a mirror keeps the art's colours,
// texture and light at the seam), darkened towards the frame's edge so the continuation stays quiet next to the
// authored picture. The padded pictures are made once per file from the original art and handed to CSS as
// custom properties on the root (--pad-<name>).
export const MAX_SIDE = 300;
const BATTLE_MAX_SIDE = 500; // 1760 px maximum battle frame, minus the 760 px artwork.
const BATTLE_SCENERY_SIDE = 760; // The camera also pans the scenery towards the left-hand arena.

const padded = new Map();
const pendingPads = new WeakMap();

// Decoded before it is drawn: WebKit (Safari) can draw a picture that has loaded but is still decoding as nothing,
// which left the battle scenery's bands empty when they were made during the loading screen.
async function loadImage(url) {
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    throw new Error(`Unable to load ${url}`);
  }
  return image;
}

/** The picture at `url` widened by `pad` px of mirrored edge on each side, as an object URL. */
// `blur` (px) softens the mirrored bands: for a picture with figures near its edges, so a mirrored face reads as
// light and colour rather than as a second figure.
//
// `mode` "mirror" turns the outer columns over; "edge" stretches the outermost column (for a picture laid over others,
// such as a frame with gauges and plates near its edges, whose mirror would show them twice); "auto" picks "edge" when
// the picture has see-through pixels near its sides. `hollow` leaves the authored columns empty, for a padded copy
// drawn under the picture itself.
//
// `tiles` repeats a run of the picture's columns over the right band for some rows instead (a row of stone tiles would
// otherwise stretch into streaks): each is { top, height, from, period, whole }, the run starting at column `from`;
// `whole` covers the left band and the authored columns too (the picture's own pixels are then hidden, frame.css).
export function mirrorPad(url, { pad = MAX_SIDE, shade = 0.45, shadeDistance = pad, blur = 0, top = 0, height, mode = "mirror",
  hollow = false, tiles = [], clear = [], hatch = false, moves = [], footer } = {}) {
  const key = `${url}|${pad}|${shade}|${shadeDistance}|${blur}|${top}|${height}|${mode}|${hollow}|${hatch}|${JSON.stringify([tiles, clear, moves, footer])}`;
  if (!padded.has(key)) {
    padded.set(key, loadImage(url).then(image => {
      const rows = height ?? image.naturalHeight - top;
      const width = image.naturalWidth;
      const canvas = document.createElement("canvas");
      canvas.width = width + 2 * pad;
      canvas.height = rows;
      const context = canvas.getContext("2d");
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, top, width, rows, pad, 0, width, rows);
      const edge = mode === "edge" || (mode === "auto" && seeThroughSides(context, pad, width, rows));
      const band = Math.min(pad, width);
      if (edge) {
        // The outermost column of each side, stretched over the band.
        context.drawImage(image, 0, top, 1, rows, 0, 0, pad, rows);
        context.drawImage(image, width - 1, top, 1, rows, pad + width, 0, pad, rows);
      } else {
        // Each band is the art's outer `pad` columns turned over, so the seam meets itself.
        for (const [from, offset] of [[0, pad], [width - band, pad + width + band]]) {
          context.save();
          context.translate(offset, 0);
          context.scale(-1, 1);
          context.drawImage(image, from, top, band, rows, 0, 0, band, rows);
          context.restore();
        }
      }
      for (const tile of tiles) {
        if (tile.span) {
          // A seamless run: `span` columns from `from` laid side by side, every other copy flipped so that each
          // joint meets the same column on both sides (no seam line, no joint piece).
          if (tile.whole) context.clearRect(0, tile.top, canvas.width, tile.height);
          let index = 0;
          for (let x = tile.whole ? -pad : width; x < width + pad; index++) {
            const run = Math.min(tile.span, width + pad - x);
            context.save();
            if (index % 2) {
              context.translate(pad + x + tile.span, 0);
              context.scale(-1, 1);
              context.drawImage(image, tile.from + tile.span - run, top + tile.top, run, tile.height,
                tile.span - run, tile.top, run, tile.height);
            } else {
              context.drawImage(image, tile.from, top + tile.top, run, tile.height, pad + x, tile.top, run, tile.height);
            }
            context.restore();
            x += run;
          }
          continue;
        }
        for (let x = tile.whole ? -pad : width; x < width + pad;) {
          const column = tile.from + ((((x - tile.from) % tile.period) + tile.period) % tile.period);
          const run = Math.min(tile.from + tile.period - column, width + pad - x);
          context.drawImage(image, column, top + tile.top, run, tile.height, pad + x, tile.top, run, tile.height);
          x += run;
        }
      }
      // Enlarge the opening footer about the bottom centre, keeping the diamonds' proportions and continuous pattern.
      if (footer) {
        const strip = document.createElement("canvas");
        strip.width = canvas.width;
        strip.height = footer.height;
        strip.getContext("2d").drawImage(canvas, 0, rows - footer.height, canvas.width, footer.height, 0, 0, strip.width, strip.height);
        const scaledWidth = strip.width * footer.scale;
        const scaledHeight = strip.height * footer.scale;
        context.clearRect(0, rows - Math.ceil(scaledHeight), canvas.width, Math.ceil(scaledHeight));
        context.drawImage(strip, (canvas.width - scaledWidth) / 2, rows - scaledHeight, scaledWidth, scaledHeight);
      }
      // `moves` lays a run of columns somewhere else along its rows, over a plain ground (column `plain` stretched over
      // the whole width): { top, height, from, width, to, plain }.
      for (const move of moves) {
        context.clearRect(0, move.top, canvas.width, move.height);
        context.drawImage(image, move.plain, top + move.top, 1, move.height, 0, move.top, canvas.width, move.height);
        context.drawImage(image, move.from, top + move.top, move.width, move.height, pad + move.to, move.top, move.width,
          move.height);
      }
      // `hatch` covers what the bands hold with dim diagonal stripes, dark and light by turns: a continuation that is
      // plainly not the authored part (the health track continued in the same look read as a gauge not full).
      if (hatch) {
        context.save();
        context.globalCompositeOperation = "source-atop";
        for (const [from, to] of [[0, pad], [pad + width, 2 * pad + width]]) {
          context.save();
          context.beginPath();
          context.rect(from, 0, to - from, rows);
          context.clip();
          context.fillStyle = "#1c1c1c";
          context.fillRect(from, 0, to - from, rows);
          context.strokeStyle = "#5a5a5a";
          context.lineWidth = 2;
          context.beginPath();
          for (let x = from - rows; x < to + rows; x += 6) {
            context.moveTo(x, rows);
            context.lineTo(x + rows, 0);
          }
          context.stroke();
          context.restore();
        }
        context.restore();
      }
      // `clear` empties rows across the whole width (bands and authored columns: used with `whole` tiles).
      for (const { top: from, height: rows } of clear) context.clearRect(0, from, canvas.width, rows);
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
          gradient.addColorStop(Math.min(1, shadeDistance / pad), `rgb(0 0 0 / ${shade})`);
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
// The battle's health base is continued hatched (mirrorPad `hatch`), at the user's word: the track to the frame's edges,
// dim and striped so that a full gauge does not look half empty.
const HATCH = [/\/quest-battle-health-base\./];

// Pictures with rows of tiles: the battle frame's stone strips (top and foot) repeat every 168 columns from 168.
// Both strips run the whole width: the player's card that hid the foot's left end now stands in the left band, and the
// top strip (the opponent's side) reaches the frame's left edge, under the opponent's card tab and the deck.
// The row under the opponent's strip (56-80: the deck's and the turn's black bars) is emptied: frame.css draws those
// two bars one row up, at the frame's edges, with the deck and the turn plate on them.
// The strips are laid from their plain stone (columns 170-302, flipped every other time), without the darker joint
// pieces and their thin white edge (303-335) that marked the 168-wide tab places (the user asked for no white lines).
// The player's skill row (440-463: four places of 148 from 168, marked by one to four crosses) goes with the skill
// plates to the middle of the frame (from 84, quest-battle-entry.js renderSkills), on the row's plain ground.
const TILED = [[/\/quest-battle-base-frame\./, { tiles: [{ top: 0, height: 32, from: 170, span: 133, whole: true },
  { top: 648, height: 32, from: 170, span: 133, whole: true }], clear: [{ top: 56, height: 25 }],
  moves: [{ top: 440, height: 24, from: 168, width: 592, to: 84, plain: 100 }] }],
  // Draw the entire opening banner from one blood-free diamond run, flipping each repeat at its edge.
  // The blood is rendered separately (quest-battle-entry.js), so there is no seam at the original stage edge.
  [/\/quest-battle-opening-down-\d+\.png$/, { tiles: [{ top: 0, height: 680, from: 192, span: 512, whole: true }], shade: 0,
    footer: { height: openingLayout.footerHeight, scale: openingLayout.scale } }],
  [/\/game-opening-down-\d+\.png$/, { tiles: [{ top: 0, height: 680, from: 192, span: 384, whole: true }], shade: 0,
    footer: { height: openingLayout.footerHeight, scale: openingLayout.scale } }],
  [/\/quest-battle-opening-up-\d+\.png$/, { shade: 0 }],
];

function paddingOptions(src, battle) {
  const scenery = SCENERY.some(pattern => pattern.test(src));
  const camera = battle && /\/quest-battle-stage\d+-/.test(src);
  const { tiles = [], clear = [], moves = [], footer, shade = scenery ? 0.5 : 0.25 } = TILED.find(([pattern]) => pattern.test(src))?.[1] ?? {};
  const pad = camera ? BATTLE_SCENERY_SIDE : battle ? BATTLE_MAX_SIDE : MAX_SIDE;
  return { pad, shadeDistance: camera ? BATTLE_MAX_SIDE : pad, mode: scenery ? 'mirror' : 'edge', shade,
    hollow: !tiles.some(tile => tile.whole), tiles, clear, moves, footer, hatch: HATCH.some(pattern => pattern.test(src)) };
}

// Prime the same continuation cache used at render time, so a new opening frame never waits for its sides.
export function prepareBattleFrameArt(layers, art) {
  return Promise.allSettled(layers.filter(item => item && near(item.x, 0) && STAGE_WIDTHS.some(width => near(item.width, width)))
    .map(item => {
      const src = new URL(item.file, art).href;
      return mirrorPad(src, paddingOptions(src, true));
    }));
}

// The picture itself is widened: it gets the band width as padding on both sides (moved left by as much, so the
// authored columns stay put) and the padded copy, hollow in the middle, as its background. Its opacity, transforms and
// hiding then apply to the continuation too.
function extend(image, stage) {
  const src = image.currentSrc || image.src;
  if (image.dataset.framePad === src) return pendingPads.get(image);
  // A widened picture whose file changes stays widened (its box is no longer the stage's width to measure).
  // Measuring a box costs a layout, and a battle adds pictures all the time (cards, buttons, effects): only a picture
  // drawn or placed at the stage's width is measured.
  const wide = STAGE_WIDTHS.some(width => near(image.naturalWidth, width) ||
    near(Number.parseFloat(image.style.width), width));
  const stageBackground = image.hasAttribute('data-battle-background') && near(Number.parseFloat(image.style.left), 0);
  if (image.dataset.framePad === undefined && (!src || !wide || KEEP.some(pattern => pattern.test(src)) ||
      (!stageBackground && !isStageWide(image, stage)))) return;
  if (!src) return;
  image.dataset.framePad = src;
  for (let parent = image.parentElement; parent && parent !== stage; parent = parent.parentElement) {
    if (isStageWide(parent, stage)) parent.dataset.frameOpen = "";
  }
  const options = paddingOptions(src, !!image.closest("#quest-map-battle"));
  if (!options.hollow) image.dataset.frameWhole = "";
  if (options.pad === BATTLE_SCENERY_SIDE) image.dataset.battleScenery = "";
  const pending = mirrorPad(src, options).then(href => {
    if (image.dataset.framePad === src) image.style.setProperty("--frame-pad", `url("${href}")`);
  }, () => {});
  pendingPads.set(image, pending);
  return pending;
}

export async function prepareBattleFrameImages(layers) {
  const stage = document.getElementById('stage');
  const images = layers.flatMap(layer => layer instanceof HTMLImageElement ? [layer] : [...layer.querySelectorAll('img')])
    .filter(image => image.src && STAGE_WIDTHS.some(width => near(image.naturalWidth, width) || near(Number.parseFloat(image.style.width), width)));
  await Promise.allSettled(images.map(async image => {
    await image.decode();
    return extend(image, stage);
  }));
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
