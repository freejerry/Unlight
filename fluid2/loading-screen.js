import { viewportRect } from './stage-zoom.js';
import { createLoadProgress, megabytes } from './asset-preload.js';
import { loadVectorArt } from './vector-art.js';

const TITLE_ART = '/source-login/title-art/';
const ART_WIDTH = 258;
const ART_HEIGHT = 234;
const DISSOLVE_MS = 900;
const BATTLE_HOLD_MS = 2000;
const FADE_IN_MS = 1000;
const FADE_OUT_MS = 300;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let loadingMovie;

function layoutLoadingFrame({ svg }) {
  // Each loading frame starts with the stationary caption, followed by the rose paths.
  // Give them independent native vector dimensions and keep a gap above the meter.
  const captionStart = svg.indexOf('<g ');
  const captionEnd = svg.indexOf('</g>', captionStart) + '</g>'.length;
  const end = svg.lastIndexOf('</svg>');
  const caption = svg.slice(captionStart, captionEnd);
  const rose = svg.slice(captionEnd, end);
  return {
    extent: [0, 0, 258, 234],
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 258 234" width="258" height="234" fill-rule="evenodd">
      <g transform="matrix(2 0 0 2 -628.3 -538)">${rose}</g>
      <g transform="matrix(2 0 0 2 -628.3 -558)">${caption}</g>
    </svg>`,
  };
}

function loadLoadingMovie() {
  loadingMovie ??= loadVectorArt(`${TITLE_ART}loading.json`, { prepareFrame: layoutLoadingFrame }).catch(error => {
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

function formatRate(bytesPerSecond) {
  return bytesPerSecond >= 1e6
    ? `${(bytesPerSecond / 1e6).toFixed(2)} MB/s`
    : `${Math.round(bytesPerSecond / 1000)} KB/s`;
}

function mountLoadingMeter(parent, progress) {
  const meter = document.createElement('div');
  meter.className = 'stage-loading-meter';
  meter.setAttribute('aria-hidden', 'true');
  const bar = document.createElement('div');
  bar.className = 'stage-loading-meter-bar';
  const fill = document.createElement('div');
  fill.className = 'stage-loading-meter-fill';
  bar.append(fill);
  const text = document.createElement('div');
  text.className = 'stage-loading-meter-text';
  meter.append(bar, text);
  parent.append(meter);
  let written = 0;
  let previous;
  let previousTotal;
  return {
    update() {
      const { files, fileCount, download } = progress.snapshot();
      const current = download ? download.bytes : files;
      const total = download ? download.total : fileCount;
      if (!download && current === previous && total === previousTotal) return;
      const now = performance.now();
      if (now - written < 250 && previousTotal === total && (current < total || previous === current)) return;
      previous = current;
      previousTotal = total;
      written = now;
      meter.hidden = !total;
      fill.style.transform = `scaleX(${total ? current / total : 0})`;
      text.textContent = download
        ? `${megabytes(current)} / ${megabytes(total)} MB　${formatRate(download.rate(now))}　(${download.files}/${download.fileCount})`
        : `${files} / ${fileCount}`;
    },
  };
}

// The matte dissolves independently of the centered artwork and progress meter.
function mountDissolve(overlay) {
  const bounds = viewportRect(overlay);
  const width = Math.max(1, Math.ceil(bounds.width / DISSOLVE_SCALE));
  const height = Math.max(1, Math.ceil(bounds.height / DISSOLVE_SCALE));
  const screen = document.createElement('canvas');
  screen.width = width;
  screen.height = height;
  screen.className = 'stage-loading-dissolve';
  const context = screen.getContext('2d');
  if (!context) return null;
  const noise = fractalNoise(width, height, 1 / (1.5 * DISSOLVE_FREQUENCY * DISSOLVE_SCALE), DISSOLVE_OCTAVES);
  const pixels = context.createImageData(width, height);
  overlay.prepend(screen);
  return amount => {
    overlay.dataset.dissolving = '';
    const offset = 24 * (amount - 1);
    for (let i = 0; i < noise.length; i += 1) {
      pixels.data[i * 4 + 3] = (24 * noise[i] + offset) * 255;
    }
    context.putImageData(pixels, 0, 0);
  };
}

export function showLoadingRose({ signal, progress, delayMs = 400, transition = 'fade' } = {}) {
  const covered = Promise.withResolvers();
  const ready = Promise.withResolvers();
  const exited = Promise.withResolvers();
  let overlay;
  let animation;
  let finishAt;
  let timer;

  function dispose() {
    clearTimeout(timer);
    cancelAnimationFrame(animation);
    overlay?.remove();
    overlay = undefined;
    signal?.removeEventListener('abort', dispose);
    covered.resolve();
    ready.resolve();
    exited.resolve();
  }

  function show() {
    if (signal?.aborted) { dispose(); return; }
    overlay = document.createElement('div');
    overlay.className = 'stage-loading-rose';
    overlay.innerHTML = `
      <p class="sr-only" role="status">Now Loading…</p>
      <div class="stage-loading-content" aria-hidden="true">
        <canvas></canvas><span class="stage-loading-caption">Now Loading…</span>
      </div>`;
    document.body.append(overlay);
    const content = overlay.lastElementChild;
    const picture = content.firstElementChild;
    picture.width = ART_WIDTH * 2;
    picture.height = ART_HEIGHT * 2;
    const context = picture.getContext('2d');
    const meter = progress && mountLoadingMeter(content, progress);
    const battle = transition === 'battle';
    const dissolve = transition !== 'fade' && !reduced.matches ? mountDissolve(overlay) : null;
    const start = performance.now();
    let coveredAt = battle && dissolve ? undefined : start;
    let movie;
    let previous = -1;
    if (coveredAt !== undefined) covered.resolve();
    if (!battle || !dissolve) ready.resolve();
    void loadLoadingMovie().then(data => { movie = data; }, () => {});

    function draw(now) {
      const exitDuration = dissolve ? DISSOLVE_MS : FADE_OUT_MS;
      const exiting = finishAt !== undefined;
      const fade = exiting ? 1 - Math.max(0, (now - finishAt) / exitDuration) : 1;
      if (fade <= 0 || (exiting && reduced.matches)) { dispose(); return; }
      if (exiting && dissolve) {
        overlay.dataset.transition = 'revealing';
        dissolve(fade);
      } else if (coveredAt === undefined) {
        overlay.dataset.transition = 'covering';
        const amount = Math.max(0, (now - start) / DISSOLVE_MS);
        if (amount < 1) dissolve(amount);
        else {
          coveredAt = now;
          delete overlay.dataset.dissolving;
          covered.resolve();
        }
      }
      if (coveredAt !== undefined && !exiting) {
        overlay.dataset.transition = 'loading';
        if (now - coveredAt >= BATTLE_HOLD_MS) ready.resolve();
      }
      const elapsed = Math.max(0, now - (coveredAt ?? now));
      const opacity = reduced.matches ? 1 : Math.sin(Math.min(1, elapsed / FADE_IN_MS) * Math.PI / 2);
      content.style.opacity = String(coveredAt === undefined ? 0 : opacity * (dissolve ? fade : 1));
      overlay.style.opacity = String(dissolve ? 1 : fade);
      const index = reduced.matches ? 22 : roseFrame(elapsed);
      if (movie && context && index !== previous) {
        try {
          const { image } = movie.rasterize(index, { scale: 2 });
          context.clearRect(0, 0, picture.width, picture.height);
          context.drawImage(image, 0, 0);
          picture.dataset.loadingFrame = String(index);
          previous = index;
        } catch {
          movie = undefined;
          delete picture.dataset.loadingFrame;
        }
      }
      meter?.update();
      animation = requestAnimationFrame(draw);
    }
    draw(start);
  }

  signal?.addEventListener('abort', dispose, { once: true });
  if (delayMs > 0) timer = setTimeout(show, delayMs);
  else show();
  return {
    covered: covered.promise,
    ready: ready.promise,
    stop() {
      if (!overlay || reduced.matches) dispose();
      else finishAt ??= performance.now();
      return exited.promise;
    },
  };
}

export function beginBattleLoading(signal, { restored = false } = {}) {
  const progress = createLoadProgress();
  return { ...showLoadingRose({ delayMs: 0, signal, progress, transition: restored ? 'reveal' : 'battle' }), progress };
}
