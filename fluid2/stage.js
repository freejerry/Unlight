import { loadVectorArt, loadVectorFrames } from "./vector-art.js";
import { createTitleMotion } from "./title-motion.js";
import { getPreferences, setPreference } from "./preferences.js";
import { showLoadingRose } from "./loading-screen.js";
import { languageChosen } from "./language.js";
import { artRasterScale } from "./art-raster.js";
import { viewportPoint, viewportRect } from "./stage-zoom.js";
import { clientRelease } from "./app-update.js";
import "./login-entry.js";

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
const canvas = document.getElementById("stage-background");
const stage = document.getElementById("stage");
const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
let beginLoginTransition;

const titleVersion = document.getElementById("title-version");
if (titleVersion && clientRelease) {
  const commit = titleVersion.dataset.commit;
  titleVersion.textContent = commit ? `v${clientRelease} · ${commit.slice(0, 8)}` : `v${clientRelease}`;
}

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
let landscapeRotation = 'clockwise';
const landscapeInsets = new Map();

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
  const width = right - left;
  const height = bottom - top;
  // On resume the visual viewport can miss the layout viewport without a later resize.
  // Fall back to the safe layout if even the dialog margins (32px) would consume either axis.
  if (!(width > 32 && height > 32)) {
    return { ...safe, width: layoutWidth - safe.left - safe.right, height: layoutHeight - safe.top - safe.bottom };
  }
  return { width, height, left, top, right: layoutWidth - right, bottom: layoutHeight - bottom };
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
  // Keep the game anchored to the layout viewport while the keyboard changes the visible area.
  const upright = matchMedia('(orientation: portrait)').matches;
  const angle = window.orientation ?? screen.orientation?.angle;
  if (!upright && (angle === 90 || angle === -90 || angle === 270)) {
    landscapeRotation = angle === 90 ? 'clockwise' : 'counterclockwise';
  }
  const mobile = installedWebApp || matchMedia('(pointer: coarse)').matches;
  const sideways = upright && mobile;
  const portraitLayout = upright && !sideways;
  const safeWidth = layoutWidth - safe.left - safe.right;
  const safeHeight = layoutHeight - safe.top - safe.bottom;
  if (!(safeWidth > 0 && safeHeight > 0)) return;
  const landscapeWidth = sideways ? layoutHeight : layoutWidth;
  let inlineInset = sideways ? Math.max(safe.top, safe.bottom) : Math.max(safe.left, safe.right);
  if (mobile) {
    // WebKit can reserve different safe areas for the same long edge after rotation.
    inlineInset = Math.max(inlineInset, landscapeInsets.get(landscapeWidth) ?? 0);
    if (inlineInset > 0 && inlineInset * 2 < landscapeWidth) landscapeInsets.set(landscapeWidth, inlineInset);
  }
  const gameWidth = portraitLayout ? safeWidth : landscapeWidth - 2 * inlineInset;
  // In landscape the game uses the full height. Dialogs still include the bottom inset.
  const gameHeight = upright ? (sideways ? safeWidth : safeHeight) : layoutHeight;
  if (!(gameWidth > 0 && gameHeight > 0)) return;
  const turned = portraitLayout && (layoutWidth < UPRIGHT_TABLET_SIDE || battle || presentation);
  const shape = portraitLayout ? FRAMES[0] : frameFor(gameWidth / gameHeight);
  const frameHeight = tutorial ? gameHeight : FRAME_HEIGHT;
  // Fill the height before calculating the width. Very narrow windows still need room for the 760 px controls.
  const scale = tutorial ? 1 : Math.min(gameHeight / FRAME_HEIGHT, gameWidth / (portraitLayout ? shape.width : ART_WIDTH));
  const frameWidth = tutorial ? gameWidth : portraitLayout ? shape.width : gameWidth / scale;
  root.toggleAttribute('data-viewport-scene', tutorial || !portraitLayout);
  root.toggleAttribute('data-turn', turned);
  root.toggleAttribute('data-short-viewport', gameHeight <= 360);
  showTurnPrompt(turned);
  // Dialogs may follow the keyboard without repositioning the game behind them.
  const { width, height, left, top, right, bottom } = visibleArea(layoutWidth, layoutHeight, safe);
  // Keep the login centered through small changes while the browser settles its viewport.
  root.toggleAttribute('data-viewport-compressed', height > 0 && height < safeHeight * .8);
  const dialogValues = {
    '--viewport-width': `${sideways ? height : width}px`,
    '--viewport-height': `${sideways ? width : height}px`,
    '--modal-available-height': String(Math.max(1, (sideways ? width : height) - 12)),
    '--viewport-left': `${left}px`,
    '--viewport-top': `${top}px`,
    '--viewport-right': `${right}px`,
    '--viewport-bottom': `${bottom}px`,
    '--modal-center-x': `${left + width / 2}px`,
    '--modal-center-y': `${top + height / 2}px`,
  };
  for (const [name, value] of Object.entries(dialogValues)) {
    if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
  }
  const frameValues = {
    '--layout-height': `${layoutHeight}px`,
    '--layout-width': `${layoutWidth}px`,
    '--game-width': `${gameWidth}px`,
    '--game-height': `${gameHeight}px`,
    '--game-inline-inset': `${inlineInset}px`,
    '--frame-zoom': String(scale),
    '--frame-width': `${frameWidth}px`,
    '--frame-height': `${frameHeight}px`,
    '--frame-left': `${(gameWidth - frameWidth * scale) / 2}px`,
    '--frame-top': `${(gameHeight - frameHeight * scale) / 2}px`,
    '--stage-left': `${tutorial ? 0 : (frameWidth - ART_WIDTH) / 2}px`,
    '--battle-background-scale': String(Math.max(1, frameWidth / ART_WIDTH)),
  };
  const rotation = sideways ? landscapeRotation : undefined;
  if (root.dataset.frame === shape.name && root.dataset.gameRotation === rotation &&
      Object.entries(frameValues).every(([name, value]) => root.style.getPropertyValue(name) === value)) return;
  root.dataset.frame = shape.name;
  if (rotation) root.dataset.gameRotation = rotation;
  else delete root.dataset.gameRotation;
  for (const [name, value] of Object.entries(frameValues)) root.style.setProperty(name, value);
  // Panels placed from the stage's screen box follow the new zoom the way they follow a window resize.
  queueMicrotask(() => window.dispatchEvent(new Event("resize")));
}
const installedWebApp = navigator.standalone === true || matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;
if (installedWebApp) history.scrollRestoration = 'manual';
const viewportInputs = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';

let viewportFrame;
let activationFrame;
function scheduleViewportFit() {
  if (viewportFrame !== undefined) return;
  viewportFrame = requestAnimationFrame(() => {
    viewportFrame = undefined;
    fitFullScreen();
  });
}

function refreshActiveViewport() {
  scheduleViewportFit();
  cancelAnimationFrame(activationFrame);
  // WebKit can report the old orientation and safe area in the first frame
  // after the app is opened or brought back from the background.
  activationFrame = requestAnimationFrame(() => {
    activationFrame = requestAnimationFrame(() => {
      const editing = document.activeElement?.matches(viewportInputs);
      if (installedWebApp && !editing && (window.scrollX || window.scrollY)) window.scrollTo(0, 0);
      fitFullScreen();
    });
  });
}

fitFullScreen();
const viewportObserver = new ResizeObserver(scheduleViewportFit);
viewportObserver.observe(document.documentElement);
viewportObserver.observe(document.body);
window.addEventListener("pageshow", refreshActiveViewport);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshActiveViewport();
});
document.addEventListener("focusout", event => {
  if (installedWebApp && event.target.matches?.(viewportInputs)) refreshActiveViewport();
});
document.addEventListener("fullscreenchange", refreshActiveViewport);
window.addEventListener("orientationchange", refreshActiveViewport);
screen.orientation?.addEventListener("change", refreshActiveViewport);
window.addEventListener("resize", scheduleViewportFit);
stage?.addEventListener("game-screen-change", fitFullScreen);

window.visualViewport?.addEventListener('resize', scheduleViewportFit);
window.visualViewport?.addEventListener('scroll', scheduleViewportFit);

// FULL_SCREEN (not FULL_SCREEN_INTERACTIVE) takes no typed text: text fields keep focus but get no characters.
document.addEventListener("beforeinput", (event) => {
  if (document.fullscreenElement && /^(insert|delete)/.test(event.inputType)) event.preventDefault();
}, true);

if (canvas) {
  canvas.dataset.state = "loading";
  loadStage().catch(reportUnavailable).finally(() => document.getElementById("title-boot")?.remove());
  canvas.addEventListener("webglcontextlost", () => reportUnavailable());
}

async function loadStage() {
  // lang-gate.js: until a language is chosen, only the plain background shows under the gate's veil.
  stage.dataset.entry = "language";
  const renderer = createStageRenderer();
  const bar = document.querySelector("#title-boot progress");
  const percentage = document.querySelector("#title-boot span");
  const advance = () => {
    if (!bar) return;
    bar.value++;
    percentage.textContent = `${Math.round(bar.position * 100)}%`;
  };
  const assets = Promise.allSettled([loadTitle(renderer, advance)]);
  await languageChosen;
  advance();
  stage.dataset.entry = "loading";
  const [title] = await assets;
  if (bar && bar.position === 1 && stage.dataset.screen === "title") {
    // Paint the completed bar before starting the title fade, even on a warm start.
    await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 350)));
  }
  if (canvas.dataset.state === "error") return;
  canvas.dataset.state = "ready";
  canvas.dataset.titleState = title.status === "fulfilled" ? "ready" : "error";
  if (title.status === "rejected") reportStatus("標題動畫無法載入，仍可登入。", title.reason);
  showTitle(renderer, title.status === "fulfilled" ? title.value : null);
}

async function loadTitle(renderer, advance) {
  const loadFrames = async filename => {
    const movie = await loadVectorFrames(`${TITLE_ART}${filename}`, { fetchBytes, scale: renderer.pixelRatio });
    return movie.frames.map(({ image, ...frame }) => ({
      ...frame,
      texture: renderer.upload(image),
    }));
  };
  const [logo, butterfly] = await Promise.all([
    loadVectorArt(`${TITLE_ART}logo.json`, { fetchBytes }).finally(advance),
    loadFrames("ageha.json").finally(advance),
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

export function startLoginTransition({ signal } = {}) {
  if (beginLoginTransition && !signal?.aborted && !reduced.matches &&
      stage.dataset.screen === "title" && canvas.dataset.state === "ready") {
    return beginLoginTransition(signal);
  }
  let loading;
  let cancelled = false;
  return {
    reveal(showDestination) {
      if (cancelled || signal?.aborted) return false;
      try { showDestination(); } finally { void loading?.stop(); }
      return true;
    },
    showProgress(progress) { loading ??= showLoadingRose({ signal, progress, delayMs: 120 }); },
    cancel() { cancelled = true; void loading?.stop(); },
  };
}

function playLoginTransition(drawDeparture, restore, signal) {
  const startedAt = performance.now();
  const result = Promise.withResolvers();
  let request;
  let loading;
  let progress;
  let destination;
  let departed = false;
  let cancelled = false;
  let revealed = false;

  function stop() {
    cancelAnimationFrame(request);
    signal?.removeEventListener("abort", cancel);
    delete stage.dataset.loginTransition;
    restore();
  }

  function cancel() {
    cancelled = true;
    void loading?.stop();
    stop();
    result.resolve(false);
  }

  function mountDestination() {
    if (!departed || !destination || cancelled || revealed) return;
    try {
      destination();
      revealed = true;
      result.resolve(true);
    } catch (error) {
      result.reject(error);
    } finally {
      void loading?.stop();
      stop();
    }
  }

  function skip() {
    cancelAnimationFrame(request);
    if (departed || cancelled) return;
    departed = true;
    stage.dataset.loginTransition = "rose";
    loading = showLoadingRose({ signal, progress, delayMs: 0 });
    mountDestination();
  }

  function draw(timestamp) {
    const departure = Math.min(1, Math.max(0, (timestamp - startedAt) / TITLE_FADE_MS));
    try {
      drawDeparture(timestamp, departure);
    } catch {
      skip();
      return;
    }
    if (departure < 1) {
      request = requestAnimationFrame(draw);
      return;
    }
    skip();
  }

  stage.dataset.loginTransition = "leaving";
  signal?.addEventListener("abort", cancel, { once: true });
  request = requestAnimationFrame(draw);
  return {
    reveal(showDestination) {
      if (signal?.aborted) cancel();
      else {
        destination ??= showDestination;
        mountDestination();
      }
      return result.promise;
    },
    get revealed() { return revealed; },
    showProgress(value) { progress = value; },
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
    const { clientX, clientY } = viewportPoint(event, canvas);
    const bounds = viewportRect(canvas);
    const width = currentFrameWidth();
    pointer = {
      x: (clientX - bounds.left) * width / bounds.width + (ART_WIDTH - width) / 2,
      y: (clientY - bounds.top) * STAGE_HEIGHT / bounds.height,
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
      login.style.opacity = String(faded);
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
    });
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
    activeTransition = playLoginTransition((time, fade) => paintTitle(time, fade, frozenMotion), () => {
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
  const response = await fetch(path, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Unable to load ${path} (${response.status})`);
  return new Uint8Array(await response.arrayBuffer());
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

  function upload(image) {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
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

  return {
    pixelRatio, upload,
    paint(drawLayers) {
      frameWidth = currentFrameWidth();
      const pixels = Math.round(frameWidth * pixelRatio);
      if (canvas.width !== pixels) {
        canvas.width = pixels;
        gl.viewport(0, 0, canvas.width, canvas.height);
      }
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      drawLayers(draw);
    },
  };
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
