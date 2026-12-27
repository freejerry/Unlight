import { loadVectorArt, loadVectorFrames } from "./vector-art.js";
import { createTitleMotion } from "./title-motion.js";
import { getPreferences, setPreference } from "./preferences.js";
import { createLoadProgress, mountLoadingMeter, registerLoadingRose } from "./asset-preload.js";
import { languageChosen } from "./language.js";
import { artRasterScale, prepareArtCanvas } from "./art-raster.js";

// The logo, butterfly and rose are their vector movies as SVG frames (vector-art.js).
const TITLE_ART = "/source-login/title-art/";
const STAGE_WIDTH = 780;
const STAGE_HEIGHT = 680;
const ART_WIDTH = 760;
const ART_HEIGHT = 680;
const GLOW_RECT_HEIGHT = 50;
const GLOW_BLUR_Y = 110;
const GLOW_STRENGTH = 4;
const GLOW_HEIGHT = GLOW_RECT_HEIGHT + GLOW_BLUR_Y;
const TITLE_FADE_MS = 800 / 1.7;
const ROSE_IN_MS = 1000;
const ROSE_HOLD_MS = 4000;
const ROSE_OUT_MS = 300;
const BATTLE_DISSOLVE_MS = 900;
const BATTLE_LOADING_HOLD_MS = 2000;
const canvas = document.getElementById("stage-background");
const stage = document.getElementById("stage");
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
// The title's own downloads, counted by fetchBytes for the first loading rose's meter.
let titleProgress = null;
let loadingMovie;
let beginLoginTransition;

// MainView.startTitle (RELEASE): from the title on, the stage's KEY_DOWN F1 flips Option.help, which saves toolTip and
// tells the option page, the same as its tooltip checkbox. F12 sets displayState FULL_SCREEN with fullScreenSourceRect
// (0,0,760,680): that rectangle is scaled to fit the screen and the rest is black.
window.addEventListener("keydown", (event) => {
  if (stage?.dataset.entry === "loading") return;
  if (event.key === "F1") {
    event.preventDefault();
    setPreference("toolTip", !getPreferences().toolTip);
  } else if (event.key === "F12") {
    event.preventDefault();
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  }
});

// Redrawn landscape screens use the viewport width. The named ratios still select compact component variants.
const FRAME_HEIGHT = ART_HEIGHT;
const FRAMES = [
  { name: "4:3", ratio: 4 / 3 },
  { name: "16:10", ratio: 16 / 10 },
  { name: "16:9", ratio: 16 / 9 },
  { name: "2:1", ratio: 2 },
].map(frame => ({ ...frame, width: Math.round(FRAME_HEIGHT * frame.ratio) }));
const UPRIGHT_TABLET_SIDE = 600;

function currentFrameWidth() {
  return Number.parseFloat(document.documentElement.style.getPropertyValue('--frame-width')) || ART_WIDTH;
}

function frameFor(ratio) {
  return FRAMES.reduce((best, frame) =>
    Math.abs(Math.log(frame.ratio / ratio)) < Math.abs(Math.log(best.ratio / ratio)) ? frame : best);
}

const TURN_TEXT = {
  zh: "請將裝置轉為橫向",
  en: "Turn your device sideways",
  ja: "端末を横向きにしてください",
};
let turnPrompt;
function showTurnPrompt(show) {
  if (!show) {
    turnPrompt?.remove();
    return;
  }
  if (!turnPrompt) {
    turnPrompt = document.createElement("div");
    turnPrompt.id = "turn-prompt";
    turnPrompt.setAttribute("role", "alert");
    const icon = document.createElement("span");
    icon.className = "turn-prompt-icon";
    icon.setAttribute("aria-hidden", "true");
    const text = document.createElement("p");
    turnPrompt.append(icon, text);
  }
  const lang = document.documentElement.dataset.lang ?? "zh";
  turnPrompt.querySelector("p").textContent = TURN_TEXT[lang] ?? TURN_TEXT.zh;
  if (!turnPrompt.isConnected) document.documentElement.append(turnPrompt);
}

function visibleArea(layoutWidth, layoutHeight, safe) {
  const viewport = window.visualViewport;
  const offsetLeft = viewport?.offsetLeft ?? 0;
  const offsetTop = viewport?.offsetTop ?? 0;
  const left = Math.max(offsetLeft, safe.left);
  const top = Math.max(offsetTop, safe.top);
  const right = Math.min(offsetLeft + (viewport?.width ?? layoutWidth), layoutWidth - safe.right);
  const bottom = Math.min(offsetTop + (viewport?.height ?? layoutHeight), layoutHeight - safe.bottom);
  return { width: Math.max(0, right - left), height: Math.max(0, bottom - top),
    left, top, right: layoutWidth - right, bottom: layoutHeight - bottom };
}

function fitFullScreen() {
  const root = document.documentElement;
  const layoutWidth = root.clientWidth;
  const layoutHeight = root.clientHeight;
  const css = getComputedStyle(root);
  const safe = Object.fromEntries(['top', 'right', 'bottom', 'left'].map(edge =>
    [edge, Number.parseFloat(css.getPropertyValue(`--safe-area-${edge}`)) || 0]));
  const tutorial = stage?.dataset.screen === 'tutorial';
  const battle = root.hasAttribute("data-battle-landscape");
  const presentation = root.hasAttribute("data-battle-presentation");
  // The stage uses the layout viewport even when iOS offsets or shrinks the visual viewport.
  const upright = matchMedia('(orientation: portrait)').matches;
  const gameWidth = layoutWidth - safe.left - safe.right;
  const gameHeight = layoutHeight - (upright ? safe.top + safe.bottom : 0);
  if (!(gameWidth > 0 && gameHeight > 0)) return;
  const turned = upright && (layoutWidth < UPRIGHT_TABLET_SIDE || battle || presentation);
  const shape = upright ? FRAMES[0] : frameFor(gameWidth / gameHeight);
  const frameHeight = tutorial ? gameHeight : FRAME_HEIGHT;
  // Fill the height before calculating the width. Very narrow windows still need room for the 760 px controls.
  const scale = tutorial ? 1 : Math.min(gameHeight / FRAME_HEIGHT, gameWidth / (upright ? shape.width : ART_WIDTH));
  const frameWidth = tutorial ? gameWidth : upright ? shape.width : gameWidth / scale;
  root.toggleAttribute('data-viewport-scene', tutorial || !upright);
  root.toggleAttribute('data-turn', turned);
  root.toggleAttribute('data-short-viewport', gameHeight <= 360);
  showTurnPrompt(turned);
  // Dialogs may follow the keyboard without repositioning the game behind them.
  const { width, height, left, top, right, bottom } = visibleArea(layoutWidth, layoutHeight, safe);
  // Keep the login centered through small changes while the browser settles its viewport.
  root.toggleAttribute('data-viewport-compressed', height > 0 && height < (layoutHeight - safe.top - safe.bottom) * .8);
  const dialogValues = {
    '--viewport-width': `${width}px`,
    '--viewport-height': `${height}px`,
    '--viewport-left': `${left}px`,
    '--viewport-top': `${top}px`,
    '--viewport-right': `${right}px`,
    '--viewport-bottom': `${bottom}px`,
  };
  for (const [name, value] of Object.entries(dialogValues)) {
    if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
  }
  const frameValues = {
    '--frame-zoom': String(scale),
    '--frame-width': `${frameWidth}px`,
    '--frame-height': `${frameHeight}px`,
    '--frame-left': `${(gameWidth - frameWidth * scale) / 2}px`,
    '--frame-top': `${(gameHeight - frameHeight * scale) / 2}px`,
    '--stage-left': `${tutorial ? 0 : (frameWidth - ART_WIDTH) / 2}px`,
    '--battle-background-scale': String(Math.max(1, frameWidth / ART_WIDTH)),
  };
  if (root.dataset.frame === shape.name &&
      Object.entries(frameValues).every(([name, value]) => root.style.getPropertyValue(name) === value)) return;
  root.dataset.frame = shape.name;
  for (const [name, value] of Object.entries(frameValues)) root.style.setProperty(name, value);
  // Panels placed from the stage's screen box follow the new zoom the way they follow a window resize.
  queueMicrotask(() => window.dispatchEvent(new Event("resize")));
}
fitFullScreen();
new ResizeObserver(fitFullScreen).observe(document.body);
window.addEventListener("pageshow", () => requestAnimationFrame(fitFullScreen));
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) requestAnimationFrame(fitFullScreen);
});
document.addEventListener("fullscreenchange", fitFullScreen);
window.addEventListener("resize", fitFullScreen);
stage?.addEventListener("game-screen-change", fitFullScreen);

window.visualViewport?.addEventListener('resize', fitFullScreen);
window.visualViewport?.addEventListener('scroll', fitFullScreen);

// FULL_SCREEN (not FULL_SCREEN_INTERACTIVE) takes no typed text: text fields keep focus but get no characters.
document.addEventListener("beforeinput", (event) => {
  if (document.fullscreenElement && /^(insert|delete)/.test(event.inputType)) event.preventDefault();
}, true);

if (canvas) {
  canvas.dataset.state = "loading";
  loadStage().catch(reportUnavailable);
  canvas.addEventListener("webglcontextlost", () => reportUnavailable());
}

async function loadStage() {
  // lang-gate.js: until a language is chosen, only the plain background shows under the gate's veil.
  stage.dataset.entry = "language";
  const renderer = createStageRenderer();
  titleProgress = createLoadProgress();
  const assets = Promise.allSettled([loadTitle(renderer)]);
  await languageChosen;
  stage.dataset.entry = "loading";
  if (!reduced.matches) {
    try {
      const movie = await loadLoadingMovie();
      await playLoading(renderer, movie, assets);
    } catch (error) {
      console.warn("Source loading animation unavailable", error);
    }
  }
  const [title] = await assets;
  if (canvas.dataset.state === "error") return;
  canvas.dataset.state = "ready";
  canvas.dataset.titleState = title.status === "fulfilled" ? "ready" : "error";
  if (title.status === "rejected") reportStatus("標題動畫無法載入，仍可登入。", title.reason);
  showTitle(renderer, title.status === "fulfilled" ? title.value : null);
}

function loadLoadingMovie() {
  loadingMovie ??= loadVectorArt(`${TITLE_ART}loading.json`, { fetchBytes }).catch(error => {
    loadingMovie = undefined;
    throw error;
  });
  return loadingMovie;
}

function roseFrame(elapsed) {
  // The embedded movie's frame-100 script jumps to authored frame 23.
  const tick = Math.floor(Math.max(0, elapsed) * 24 / 1000);
  return tick < 99 ? tick : 22 + (tick - 99) % 77;
}

async function loadTitle(renderer) {
  const loadFrames = async filename => {
    const movie = await loadVectorFrames(`${TITLE_ART}${filename}`, { fetchBytes, scale: renderer.pixelRatio });
    return movie.frames.map(({ image, ...frame }) => ({
      ...frame,
      texture: renderer.upload(image),
    }));
  };
  const [logo, butterfly] = await Promise.all([
    loadVectorArt(`${TITLE_ART}logo.json`, { fetchBytes }), loadFrames("ageha.json"),
  ]);
  if (logo.frameCount !== 1 || butterfly.length !== 4) throw new Error("Unexpected title asset timeline");
  // Rasterize the scaled logo directly at the center of the visible stage.
  const { pixelRatio } = renderer;
  const { image, x, y, width, height } = logo.rasterize(0, {
    scale: 0.84 * pixelRatio, x: ART_WIDTH / 2 * pixelRatio, y: STAGE_HEIGHT / 2 * pixelRatio,
  });
  return {
    logo: {
      x: x / pixelRatio, y: y / pixelRatio, width: width / pixelRatio, height: height / pixelRatio,
      texture: renderer.upload(image),
    },
    butterfly,
  };
}

function rasterizeStageFrame(movie, index, scale) {
  const { image, x, y, width, height } = movie.rasterize(index, { scale });
  return { image, x: x / scale, y: y / scale, width: width / scale, height: height / scale };
}

function playLoading(renderer, movie, assets) {
  // Main.as retains the original loading layer for four seconds and fades it out.
  const start = performance.now();
  const meter = titleProgress ? mountLoadingMeter(stage, titleProgress, { after: canvas }) : null;
  const finish = () => meter?.remove();
  let previous = -1;
  let frame;
  let exit = null;
  let ready = false;
  void assets.then(() => { ready = true; });
  return new Promise((resolve, reject) => {
    function draw(timestamp) {
      if (reduced.matches || canvas.dataset.state === "error") {
        if (frame) renderer.release(frame.texture);
        delete canvas.dataset.loadingFrame;
        finish();
        resolve();
        return;
      }
      const elapsed = Math.max(0, timestamp - start);
      const index = roseFrame(elapsed);
      try {
        if (index !== previous) {
          const { image, ...bounds } = rasterizeStageFrame(movie, index, renderer.pixelRatio);
          frame = { ...bounds, texture: renderer.upload(image, "linear", frame?.texture) };
          previous = index;
          canvas.dataset.loadingFrame = String(index);
        }
        if (ready && elapsed >= 4000) exit ??= timestamp;
        const fade = exit === null ? 1 : Math.cos(Math.min((timestamp - exit) / 300, 1) * Math.PI / 2);
        renderer.paint(drawLayer => drawAsset(drawLayer, frame, 0, 0, 1, fade));
        meter?.update(fade);
        if (exit !== null && timestamp - exit >= 300) {
          renderer.release(frame.texture);
          delete canvas.dataset.loadingFrame;
          finish();
          resolve();
        } else requestAnimationFrame(draw);
      } catch (error) {
        if (frame) renderer.release(frame.texture);
        delete canvas.dataset.loadingFrame;
        finish();
        reject(error);
      }
    }
    requestAnimationFrame(draw);
  });
}

// Main.loadingStart/loadingEnd's rose for a stage that is still loading its art after the login (see
// asset-preload.js): the loading rose fades in over 1 s on a black matte and fades out over 0.3 s once the stage is ready.
// Transition.as thresholds a fractal grayscale field over the old scene; the battle's loading overlay comes and goes
// through the same kind of threshold. Performance (user 2026-12-22, the SVG feTurbulence filter stuttered: it
// recomputed five octaves of noise over the whole screen every frame): the noise is made once, at half the
// screen's size, each frame thresholds it into a small mask, and one canvas draws the overlay (black matte + rose)
// through that mask, scaled up smoothly. The edge keeps the filter's 1/24 ramp.
const DISSOLVE_SCALE = 2;
const DISSOLVE_FREQUENCY = .01; // the filter's baseFrequency, per CSS px
const DISSOLVE_OCTAVES = 5;

function fractalNoise(width, height, period, octaves) {
  const seed = Math.floor(Math.random() * 10000);
  const values = new Float32Array(width * height);
  const smooth = t => t * t * (3 - 2 * t);
  const mix = (a, b, t) => a + (b - a) * t;
  const gradient = (column, row, octave, dx, dy) => {
    let hash = Math.imul(column, 374761393) + Math.imul(row, 668265263) + Math.imul(octave + seed, 1442695041);
    hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
    hash ^= hash >>> 16;
    const angle = (hash & 1023) / 1024 * Math.PI * 2;
    return Math.cos(angle) * dx + Math.sin(angle) * dy;
  };
  let amplitudes = 0;
  for (let octave = 0, amplitude = 1; octave < octaves; octave += 1, amplitude /= 2) amplitudes += amplitude;
  for (let y = 0, pixel = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, pixel += 1) {
      let total = 0;
      for (let octave = 0, frequency = 1 / period, amplitude = 1; octave < octaves; octave += 1, frequency *= 2, amplitude /= 2) {
        const u = x * frequency;
        const v = y * frequency;
        const column = Math.floor(u);
        const row = Math.floor(v);
        const dx = u - column;
        const dy = v - row;
        const sx = smooth(dx);
        const top = mix(gradient(column, row, octave, dx, dy), gradient(column + 1, row, octave, dx - 1, dy), sx);
        const bottom = mix(gradient(column, row + 1, octave, dx, dy - 1), gradient(column + 1, row + 1, octave, dx - 1, dy - 1), sx);
        total += mix(top, bottom, smooth(dy)) * amplitude;
      }
      // fractalNoise: (sum + 1) / 2, about [0, 1].
      values[pixel] = (total / amplitudes) * 1.4 / 2 + .5;
    }
  }
  return values;
}

function battleLoadingDissolve(overlay, picture) {
  const bounds = overlay.getBoundingClientRect();
  const width = Math.max(1, Math.ceil(bounds.width / DISSOLVE_SCALE));
  const height = Math.max(1, Math.ceil(bounds.height / DISSOLVE_SCALE));
  // The period is matched to the filter's blobs by eye (screenshots side by side).
  const noise = fractalNoise(width, height, 1 / (1.5 * DISSOLVE_FREQUENCY * DISSOLVE_SCALE), DISSOLVE_OCTAVES);
  const mask = document.createElement('canvas');
  mask.width = width;
  mask.height = height;
  const maskContext = mask.getContext('2d');
  const pixels = maskContext.createImageData(width, height);
  const screen = document.createElement('canvas');
  screen.className = 'stage-loading-dissolve';
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  screen.width = Math.max(1, Math.round(bounds.width * ratio));
  screen.height = Math.max(1, Math.round(bounds.height * ratio));
  const context = screen.getContext('2d');
  overlay.prepend(screen);
  return {
    paint(visibility) {
      overlay.dataset.dissolving = '';
      // The filter's alpha row: 24 R + 24 (visibility - 1).
      const data = pixels.data;
      const offset = 24 * (visibility - 1);
      for (let pixel = 0; pixel < noise.length; pixel += 1) {
        data[pixel * 4 + 3] = Math.max(0, Math.min(255, (24 * noise[pixel] + offset) * 255));
      }
      maskContext.putImageData(pixels, 0, 0);
      context.globalCompositeOperation = 'source-over';
      context.globalAlpha = 1;
      context.fillStyle = '#000';
      context.fillRect(0, 0, screen.width, screen.height);
      const rose = Number(picture.style.opacity || 1);
      if (rose > 0) {
        const box = picture.getBoundingClientRect();
        const frame = overlay.getBoundingClientRect();
        const scaleX = screen.width / frame.width;
        const scaleY = screen.height / frame.height;
        context.globalAlpha = rose;
        context.drawImage(picture, (box.left - frame.left) * scaleX, (box.top - frame.top) * scaleY,
          box.width * scaleX, box.height * scaleY);
        context.globalAlpha = 1;
      }
      context.globalCompositeOperation = 'destination-in';
      context.imageSmoothingEnabled = true;
      context.drawImage(mask, 0, 0, screen.width, screen.height);
    },
    clear() { delete overlay.dataset.dissolving; },
    remove() { screen.remove(); },
  };
}

registerLoadingRose((parent, progress, { fullScreen = false } = {}) => {
  // One overlay element holds the rose's canvas and its meter, so both fade and leave together.
  const overlay = document.createElement("div");
  overlay.className = "stage-loading-rose";
  if (fullScreen) overlay.classList.add('stage-loading-rose-full');
  overlay.setAttribute("aria-hidden", "true");
  const picture = document.createElement("canvas");
  const scale = artRasterScale(parent);
  const context = prepareArtCanvas(picture, STAGE_WIDTH, STAGE_HEIGHT, scale);
  overlay.append(picture);
  const status = document.createElement("p");
  status.className = "sr-only";
  status.setAttribute("role", "status");
  status.textContent = "Now Loading…";
  parent.append(overlay, status);
  const dissolve = fullScreen && !reduced.matches ? battleLoadingDissolve(overlay, picture) : null;
  dissolve?.paint(0);
  // Not in Flash: the bytes and rate under "Now Loading..." (asked for 2026-12-12).
  const meter = progress ? mountLoadingMeter(overlay, progress) : null;
  const start = performance.now();
  let movie;
  let previous = -1;
  let frame;
  let exit = null;
  let request = 0;
  let resolveExit;
  let resolveCovered;
  let resolveReady;
  const covered = new Promise(resolve => { resolveCovered = resolve; });
  const ready = new Promise(resolve => { resolveReady = resolve; });
  let coveredAt = dissolve ? null : start;
  if (!dissolve) resolveCovered();
  if (!fullScreen || reduced.matches) resolveReady();
  const exited = new Promise(resolve => { resolveExit = resolve; });
  void loadLoadingMovie().then(value => { movie = value; }, () => {});
  function remove() {
    cancelAnimationFrame(request);
    overlay.remove();
    dissolve?.remove();
    status.remove();
    resolveCovered();
    resolveReady();
    resolveExit();
  }
  function draw(timestamp) {
    if (!overlay.isConnected) return remove();
    const elapsed = Math.max(0, timestamp - start);
    const exitDuration = dissolve ? BATTLE_DISSOLVE_MS : ROSE_OUT_MS;
    const fade = exit === null ? 1 : Math.cos(Math.min((timestamp - exit) / exitDuration, 1) * Math.PI / 2);
    if (exit !== null && timestamp - exit >= exitDuration) return remove();
    if (dissolve && exit !== null) {
      overlay.dataset.transition = 'revealing';
      dissolve.paint(fade);
    } else if (dissolve && coveredAt === null) {
      overlay.dataset.transition = 'covering';
      const amount = Math.min(elapsed / BATTLE_DISSOLVE_MS, 1);
      dissolve.paint(amount);
      if (amount === 1) {
        coveredAt = timestamp;
        dissolve.clear();
        overlay.dataset.transition = 'loading';
        resolveCovered();
      }
    }
    if (coveredAt !== null && timestamp - coveredAt >= BATTLE_LOADING_HOLD_MS) resolveReady();
    const roseElapsed = fullScreen ? Math.max(0, timestamp - (coveredAt ?? timestamp)) : elapsed;
    const opacity = reduced.matches ? 1 : Math.sin(Math.min(roseElapsed / ROSE_IN_MS, 1) * Math.PI / 2);
    if (movie) {
      const index = reduced.matches ? 0 : roseFrame(elapsed);
      if (index !== previous) {
        try {
          frame = rasterizeStageFrame(movie, index, scale);
        } catch {
          frame = null;
        }
        previous = index;
        picture.dataset.loadingFrame = String(index);
      }
    }
    overlay.style.opacity = String(dissolve ? 1 : fullScreen ? fade : opacity * fade);
    if (fullScreen) picture.style.opacity = String(opacity);
    meter?.update(fullScreen ? opacity : 1);
    context.fillStyle = "#000";
    context.fillRect(0, 0, STAGE_WIDTH, STAGE_HEIGHT);
    if (frame) context.drawImage(frame.image, frame.x, frame.y, frame.width, frame.height);
    request = requestAnimationFrame(draw);
  }
  request = requestAnimationFrame(draw);
  return {
    covered, ready,
    stop() {
      if (exit !== null) return exited;
      exit = performance.now();
      if (reduced.matches) remove();
      return exited;
    },
  };
});

export function startLoginTransition({ signal } = {}) {
  if (beginLoginTransition && !signal?.aborted && !reduced.matches &&
      stage.dataset.screen === "title" && canvas.dataset.state === "ready") {
    return beginLoginTransition(signal);
  }
  let cancelled = false;
  let result;
  return {
    reveal(showDestination) {
      result ??= Promise.resolve().then(() => {
        if (cancelled || signal?.aborted) return false;
        showDestination();
        return true;
      });
      return result;
    },
    cancel() { cancelled = true; },
  };
}

function playLoginTransition(renderer, drawDeparture, restore, signal) {
  const startedAt = performance.now();
  let request;
  let roseAt;
  let readyAt;
  let destination;
  let resolveReveal;
  let rejectReveal;
  let movie;
  let frame;
  let previous = -1;
  let animating = true;
  let cancelled = false;
  let revealed = false;
  let meter = null;
  const result = new Promise((resolve, reject) => { resolveReveal = resolve; rejectReveal = reject; });

  function stop() {
    if (!animating) return;
    animating = false;
    cancelAnimationFrame(request);
    signal?.removeEventListener("abort", cancel);
    if (frame) renderer.release(frame.texture);
    delete stage.dataset.loginTransition;
    delete canvas.dataset.loadingFrame;
    canvas.style.removeProperty("opacity");
    meter?.remove();
    meter = null;
    restore();
  }

  function cancel() {
    cancelled = true;
    stop();
    resolveReveal(false);
  }

  function mountDestination() {
    if (!destination || cancelled || signal?.aborted || revealed) return;
    if (animating) stage.dataset.loginTransition = "revealing";
    try {
      destination();
      revealed = true;
      resolveReveal(true);
    } catch (error) {
      stop();
      rejectReveal(error);
    }
  }

  function skip() {
    stop();
    mountDestination();
  }

  function draw(timestamp) {
    if (reduced.matches || canvas.dataset.state === "error") {
      skip();
      return;
    }
    try {
      const departure = Math.min(1, Math.max(0, (timestamp - startedAt) / TITLE_FADE_MS));
      if (departure < 1) {
        drawDeparture(timestamp, departure);
      } else {
        if (roseAt === undefined) {
          roseAt = timestamp;
          stage.dataset.loginTransition = "rose";
        }
        const elapsed = timestamp - roseAt;
        const opacity = Math.sin(Math.min(elapsed / ROSE_IN_MS, 1) * Math.PI / 2);
        if (movie) {
          const index = roseFrame(elapsed);
          if (index !== previous) {
            const { image, ...bounds } = rasterizeStageFrame(movie, index, renderer.pixelRatio);
            frame = { ...bounds, texture: renderer.upload(image, "linear", frame?.texture) };
            previous = index;
            canvas.dataset.loadingFrame = String(index);
          }
        }
        renderer.paint(frame ? drawLayer => drawAsset(drawLayer, frame, 0, 0, 1, opacity) : null, { transitionMatte: true });
        if (elapsed >= ROSE_IN_MS) mountDestination();
        let shown = opacity;
        if (revealed) {
          const cleanupAt = Math.max(readyAt + ROSE_HOLD_MS, roseAt + ROSE_IN_MS);
          const exiting = Math.max(0, (timestamp - cleanupAt) / ROSE_OUT_MS);
          if (exiting >= 1) stop();
          else if (exiting > 0) canvas.style.opacity = String(shown = Math.cos(exiting * Math.PI / 2));
        }
        meter?.update(shown);
      }
      if (animating) request = requestAnimationFrame(draw);
    } catch (error) {
      console.warn("Source login transition unavailable", error);
      skip();
    }
  }

  stage.dataset.loginTransition = "leaving";
  signal?.addEventListener("abort", cancel, { once: true });
  void loadLoadingMovie().then(value => { movie = value; }, error => {
    if (!animating) return;
    console.warn("Source login transition unavailable", error);
    skip();
  });
  request = requestAnimationFrame(draw);
  return {
    reveal(showDestination) {
      if (signal?.aborted) cancel();
      if (!cancelled && !destination) {
        readyAt = performance.now();
        destination = showDestination;
        if (!animating) mountDestination();
      }
      return result;
    },
    get revealed() { return revealed; },
    /** Puts the meter of `progress` (asset-preload.js createLoadProgress) under the rose while the Lobby loads. */
    showProgress(progress) {
      if (!animating || meter || !progress) return;
      meter = mountLoadingMeter(stage, progress, { after: canvas });
      meter.update(0);
    },
    cancel,
    skip,
  };
}

function showTitle(renderer, title) {
  const butterfly = title?.butterfly ?? [];
  const motion = createTitleMotion(butterfly.length);
  const start = performance.now();
  const login = document.getElementById("login-dialog");
  const news = document.getElementById("news");
  const credits = document.querySelector(".attribution");
  const copyright = document.getElementById("title-copyright");
  const backdrop = document.getElementById("title-backdrop");
  const ribbon = title && createLogoGlow();
  if (ribbon) backdrop.after(ribbon);
  let pointer = null;
  let request = 0;
  let activeTransition;
  let latestMotion;
  backdrop.style.opacity = "0";
  stage.dataset.entry = "entering";

  stage.addEventListener("pointermove", event => {
    if (stage.dataset.screen !== "title") return;
    const bounds = canvas.getBoundingClientRect();
    const width = currentFrameWidth();
    pointer = {
      x: (event.clientX - bounds.left) * width / bounds.width + (ART_WIDTH - width) / 2,
      y: (event.clientY - bounds.top) * STAGE_HEIGHT / bounds.height,
    };
  });
  stage.addEventListener('pointerleave', () => { pointer = null; });

  function paintTitle(timestamp, departure = 0, frozenMotion) {
    const elapsed = Math.max(0, timestamp - start);
    const intro = reduced.matches ? 1 : Math.sin(Math.min(elapsed / TITLE_FADE_MS, 1) * Math.PI / 2);
    const faded = 1 - Math.sin(departure * Math.PI / 2);
    const width = currentFrameWidth();
    const state = frozenMotion ?? motion(elapsed, pointer, reduced.matches, { width, left: (ART_WIDTH - width) / 2 });
    latestMotion = state;
    if (stage.dataset.entry === "entering" || departure > 0) {
      backdrop.style.opacity = String(intro * faded);
      login.style.opacity = String(intro * faded);
      news.style.opacity = String(intro * faded * 0.8);
      credits.style.opacity = String(intro * faded);
      copyright.style.opacity = String(intro * faded);
      if (intro === 1) stage.dataset.entry = "ready";
    }
    if (ribbon) ribbon.style.opacity = String(state.glowOpacity * faded);
    renderer.paint(drawLayer => {
      if (!title) return;
      drawAsset(drawLayer, title.logo, 0, 0, 1, state.logoOpacity * Math.cos(departure * Math.PI / 2));
      if (state.butterfly) {
        const { x, y, frame } = state.butterfly;
        const departY = y + (-200 - y) * Math.sin(departure * (0.8 / 5) * Math.PI / 2);
        const wing = frozenMotion ? Math.floor(elapsed * 24 / 1000) % butterfly.length : frame;
        drawAsset(drawLayer, butterfly[wing], x, departY, 0.9, 1);
      }
    }, { transparent: true });
    return intro;
  }
  function draw(timestamp) {
    const intro = paintTitle(timestamp);
    if (!reduced.matches && (title || intro < 1)) request = requestAnimationFrame(draw);
  }
  function stop() {
    cancelAnimationFrame(request);
  }
  function resume() {
    stop();
    if (!activeTransition && stage.dataset.screen === "title" && canvas.dataset.state === "ready") {
      request = requestAnimationFrame(draw);
    }
  }
  beginLoginTransition = signal => {
    activeTransition?.cancel();
    stop();
    const frozenMotion = latestMotion;
    activeTransition = playLoginTransition(renderer, (time, fade) => paintTitle(time, fade, frozenMotion), () => {
      activeTransition = undefined;
      backdrop.style.opacity = "1";
      login.style.opacity = "1";
      news.style.opacity = "0.8";
      credits.style.opacity = "1";
      copyright.style.opacity = "1";
      resume();
    }, signal);
    return activeTransition;
  };
  canvas.addEventListener("webglcontextlost", () => {
    activeTransition?.skip();
    stop();
  }, { once: true });
  stage.addEventListener("game-screen-change", () => {
    pointer = null;
    if (stage.dataset.screen !== "title") credits.style.opacity = "1";
    if (stage.dataset.screen === "title" && activeTransition?.revealed) activeTransition.cancel();
    resume();
  });
  window.addEventListener("pagehide", () => {
    activeTransition?.cancel();
    stop();
  });
  window.addEventListener("pageshow", resume);
  window.addEventListener("resize", resume);
  reduced.addEventListener("change", () => {
    if (reduced.matches) activeTransition?.skip();
    resume();
  });
  resume();
}

function drawAsset(drawLayer, frame, x, y, scale, alpha) {
  drawLayer(frame.texture, x + frame.x * scale, y + frame.y * scale,
    frame.width * scale, frame.height * scale, alpha);
}

function createLogoGlow() {
  // Logo.as applies one vertical blur pass, then multiplies its alpha by strength.
  const image = document.createElement("canvas");
  image.id = "title-ribbon";
  image.setAttribute("aria-hidden", "true");
  image.width = 96;
  image.height = GLOW_HEIGHT;
  image.style.blockSize = `${GLOW_HEIGHT}px`;
  const context = image.getContext("2d");
  const pixels = context.createImageData(image.width, image.height);
  const radius = GLOW_BLUR_Y / 2;
  const taps = GLOW_BLUR_Y + 1; // Both endpoints of the 110-pixel filter span.
  for (let row = 0; row < image.height; row += 1) {
    const y = row + 0.5 - GLOW_HEIGHT / 2;
    const overlap = Math.min(GLOW_RECT_HEIGHT / 2, y + radius) - Math.max(-GLOW_RECT_HEIGHT / 2, y - radius);
    const blurredAlpha = Math.round(255 * overlap / taps);
    const alpha = Math.min(255, blurredAlpha * GLOW_STRENGTH);
    for (let col = 0; col < image.width; col += 1) {
      const edge = Math.min(col, image.width - col - 1);
      const fade = Math.min(1, edge / 24);
      const opacity = fade * fade * (3 - 2 * fade);
      pixels.data.set([238, 238, 238, Math.round(alpha * opacity)], (row * image.width + col) * 4);
    }
  }
  context.putImageData(pixels, 0, 0);
  return image;
}

async function fetchBytes(path) {
  const stream = titleProgress?.stream(path);
  try {
    const response = await fetch(path, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`Unable to load ${path} (${response.status})`);
    if (!stream || !response.body) return new Uint8Array(await response.arrayBuffer());
    // Read in chunks so that the loading meter moves while a large file arrives.
    const total = Number(response.headers.get("content-length")) || 0;
    const encoded = response.headers.get("content-encoding");
    const chunks = [];
    let read = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      read += value.length;
      // A compressed response's Content-Length counts the compressed bytes, not these.
      stream.report(read, encoded && encoded !== "identity" ? 0 : total);
    }
    const bytes = new Uint8Array(read);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return bytes;
  } finally {
    stream?.done();
  }
}

function createStageRenderer() {
  const pixelRatio = artRasterScale(canvas);
  canvas.height = Math.round(STAGE_HEIGHT * pixelRatio);
  const gl = canvas.getContext("webgl2", { antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error("WebGL 2 is unavailable");

  const vertex = compileShader(gl, gl.VERTEX_SHADER, `#version 300 es
    uniform vec4 bounds;
    out vec2 uv;
    void main() {
      uv = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
      vec2 position = bounds.xy + uv * bounds.zw;
      gl_Position = vec4(position.x * 2.0 - 1.0, 1.0 - position.y * 2.0, 0.0, 1.0);
    }
  `);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, `#version 300 es
    precision highp float;
    uniform sampler2D layer;
    uniform float opacity;
    in vec2 uv;
    out vec4 pixel;
    void main() {
      vec4 color = texture(layer, uv);
      pixel = vec4(color.rgb, color.a * opacity);
    }
  `);
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }
  gl.useProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  const bounds = gl.getUniformLocation(program, "bounds");
  const opacity = gl.getUniformLocation(program, "opacity");
  gl.disable(gl.DITHER);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let frameWidth;

  function upload(image, mode = "linear", texture = gl.createTexture()) {
    const filter = mode === "nearest" ? gl.NEAREST : gl.LINEAR;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    if (gl.getError() !== gl.NO_ERROR) throw new Error("WebGL 2 texture upload failed");
    return texture;
  }

  function draw(texture, x, y, width, height, alpha) {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform4f(bounds, (x + (frameWidth - ART_WIDTH) / 2) / frameWidth,
      y / STAGE_HEIGHT, width / frameWidth, height / STAGE_HEIGHT);
    gl.uniform1f(opacity, alpha);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  return { pixelRatio, upload, release: texture => gl.deleteTexture(texture),
    paint(drawLayers, { transitionMatte = false, transparent = false } = {}) {
    frameWidth = currentFrameWidth();
    const pixels = Math.round(frameWidth * pixelRatio);
    if (canvas.width !== pixels) {
      canvas.width = pixels;
      gl.viewport(0, 0, canvas.width, canvas.height);
    }
    if (transparent) gl.clearColor(0, 0, 0, 0);
    else if (transitionMatte) gl.clearColor(0, 0, 0, 1);
    else gl.clearColor(14 / 255, 12 / 255, 16 / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    drawLayers?.(draw);
  } };
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader));
  }
  return shader;
}

function reportUnavailable(error) {
  canvas.dataset.state = "error";
  stage.dataset.entry = "ready";
  reportStatus("無法載入原始背景，仍可登入。", error);
}

function reportStatus(message, error) {
  let status = document.getElementById("stage-background-status");
  if (!status) {
    status = document.createElement("p");
    status.id = "stage-background-status";
    status.setAttribute("role", "status");
    canvas.after(status);
  }
  status.textContent = message;
  status.hidden = false;
  if (error) console.warn("Source background unavailable", error);
}

// fluid2 on touch screens: the game uses long presses of its own, so the browser's long-press actions (context menu,
// image callout and save, text selection with its magnifier, dragging a picture out) are turned off everywhere
// except in text the player types or that Flex makes selectable (the same places style.css opts back into selection).
const TYPED_TEXT = "input, textarea, [contenteditable]:not([contenteditable='false']), .quest-battle-game-log, " +
  "#lobby-match-chat-message, .raid-chat-log";
function inTypedText(target) {
  return target instanceof Element && Boolean(target.closest(TYPED_TEXT));
}
document.addEventListener("contextmenu", (event) => {
  if (!inTypedText(event.target)) event.preventDefault();
}, true);
document.addEventListener("selectstart", (event) => {
  if (!inTypedText(event.target instanceof Element ? event.target : event.target?.parentElement)) event.preventDefault();
}, true);
document.addEventListener("dragstart", (event) => {
  if (event.target instanceof HTMLImageElement || event.target instanceof HTMLCanvasElement) event.preventDefault();
}, true);
