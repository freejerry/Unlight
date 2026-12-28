// Stage preloading, so a scene shows with its art instead of filling in while it plays.
//
// Flash had its UI, card and battle art embedded in the 17 MB main SWF that the Flex preloader downloaded before
// the title, kept the loading rose up until the Lobby was ready (Main.loadingStart … loadingEnd), and
// GameView#loading added the duel to the stage only after every layer's show thread had loaded. The new client
// fetches each image on first use, so opening a function (the Lobby, the Quest map, a duel) first loads all the
// files of its preload-manifest.json group (tools/legacy-web/build_preload_manifest.py) and, for a duel, the art of
// its own characters, and only then shows the scene. Nothing is fetched ahead for a function not yet opened.
//
// Loaded images stay referenced here for the whole page: the browser then serves them from memory the first time a
// scene asks for the same URL, without another request.

import { artUrl } from './hd-art.js';
import { lobbyEntryMotionAssets, replacesLobbyEntryAsset } from './lobby-entry-motion.js';

const MANIFEST = new URL('./preload-manifest.json', import.meta.url);
const PARALLEL = 8;
const loads = new Map();
const queue = [];
let running = 0;
let manifest;
let gameStyles;

export function loadGameStyles() {
  gameStyles ??= Promise.all([...document.head.querySelectorAll('template[data-game-styles]')].flatMap(template => {
    const content = template.content.cloneNode(true);
    const ready = [...content.querySelectorAll('link[rel="stylesheet"]')].map(link => new Promise(resolve => {
      link.addEventListener('load', () => resolve(), { once: true });
      link.addEventListener('error', () => resolve(), { once: true });
    }));
    template.replaceWith(content);
    return ready;
  }));
  return gameStyles;
}

function pump() {
  while (queue.length && running < PARALLEL) {
    const start = queue.shift();
    running += 1;
    start().finally(() => {
      running -= 1;
      pump();
    });
  }
}

// The image is kept loaded but not forced to decode: the bytes stay in the page's memory cache (about 11 MB for a
// duel) and each picture decodes when a scene first draws it, which takes milliseconds, unlike a network round trip.
function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
  });
}

async function loadBody(url) {
  const response = await fetch(url, { redirect: 'error' });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  await response.arrayBuffer();
  return true;
}

/** Loads one URL once per page; resolves to true when it is ready to draw, false if it failed (never rejects). */
export function preloadUrl(url) {
  const href = new URL(url, location.href).href;
  let entry = loads.get(href);
  if (!entry) {
    entry = {};
    entry.promise = new Promise(resolve => {
      queue.push(() => (/\.(png|jpe?g|gif|webp)$/i.test(new URL(href).pathname) ? loadImage(href) : loadBody(href))
        .then(value => { entry.value = value; resolve(true); }, () => { loads.delete(href); resolve(false); }));
    });
    loads.set(href, entry);
    pump();
  }
  return entry.promise;
}

/**
 * Loads every URL; `onProgress(done, total)` follows along, and `progress` (createLoadProgress) counts the files'
 * bytes for the loading rose. Resolves when all have settled.
 */
export function preloadUrls(urls, { onProgress, progress } = {}) {
  const unique = [...new Set(urls.filter(Boolean).map(url => new URL(url, location.href).href))];
  let done = 0;
  onProgress?.(0, unique.length);
  return Promise.all(unique.map(url => progress ? progress.track(url, preloadUrl(url)) : preloadUrl(url)).map(task => task.then(ok => {
    done += 1;
    onProgress?.(done, unique.length);
    return ok;
  })));
}

function loadManifest() {
  manifest ??= fetch(MANIFEST, { redirect: 'error' }).then(response => {
    if (!response.ok) throw new Error('Preload manifest unavailable.');
    return response.json();
  }).then(groups => {
    // File sizes from build_preload_manifest.py, so the rose can show a total before the files arrive.
    for (const [path, size] of Object.entries(groups.sizes ?? {})) knownSizes.set(new URL(path, location.href).href, size);
    return groups;
  }).catch(() => {
    manifest = undefined;
    return {};
  });
  return manifest;
}

/** Loads one preload-manifest.json group ("lobby", "questMap", "battle", "battleSounds", "raid"). */
export async function preloadGroup(name, options = {}) {
  const groups = await loadManifest();
  const urls = Array.isArray(groups[name]) ? groups[name] : [];
  if (name !== 'lobby') return preloadUrls(urls.map(artUrl), options);
  // Keep the manifest shared with source-login. Only fluid2 uses the lighter entrance animations.
  const lobbyUrls = urls.filter(url => !replacesLobbyEntryAsset(url));
  for (const { url, bytes } of lobbyEntryMotionAssets) knownSizes.set(url, bytes);
  return preloadUrls([...lobbyEntryMotionAssets.map(({ url }) => url), ...lobbyUrls.map(artUrl)], options);
}

/** Resolves after `promise` settles or `ms` pass, whichever is first: a slow file never blocks a stage for good. */
export function withinTime(promise, ms, signal) {
  return new Promise(resolve => {
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      signal?.removeEventListener('abort', finish);
      resolve();
    }
    signal?.addEventListener('abort', finish, { once: true });
    Promise.resolve(promise).then(finish, finish);
  });
}

/** The image files of the poses (stand, shadow, opening…) that battle-card.js resolved for one character. */
export function standFiles(pose) {
  const files = [];
  const visit = node => {
    if (Array.isArray(node)) node.forEach(visit);
    else if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (key === 'file' && typeof value === 'string' && /\.(png|jpg)$/.test(value)) files.push(value);
        else if (key !== 'frames') visit(value);
      }
    }
  };
  visit(pose);
  return files;
}

// --- download progress, shown under the loading rose's "Now Loading..." -------------------------------------------
//
// Not in Flash, whose rose had no meter (the user asked for one, 2026-12-12). Image elements do not report bytes,
// so sizes come from Resource Timing (same-origin files), from the manifest's sizes before a file arrives, and from
// streamed fetches that report as they read (the title's SWFs). The rate is the network bytes (transferSize, 0 for
// a cached file) of the transfers that overlapped the last RATE_WINDOW_MS.

const knownSizes = new Map(); // href → bytes, from preload-manifest.json
const measured = new Map(); // href → body bytes, from Resource Timing
const transfers = []; // { start, end, bytes } of recent network transfers
const streamed = new Set(); // hrefs whose bytes a streamed read reports itself
const RATE_WINDOW_MS = 1500;
const DEFAULT_FILE_BYTES = 40_000;

function noteTransfer(start, end, bytes) {
  if (!(bytes > 0)) return;
  transfers.push({ start, end: Math.max(end, start + 1), bytes });
  const old = performance.now() - RATE_WINDOW_MS * 4;
  while (transfers.length && transfers[0].end < old) transfers.shift();
}

if (typeof PerformanceObserver === 'function' && PerformanceObserver.supportedEntryTypes?.includes('resource')) {
  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (entry.encodedBodySize > 0) measured.set(entry.name, entry.encodedBodySize);
        if (entry.initiatorType !== 'fetch' || !streamed.has(entry.name)) {
          noteTransfer(entry.responseStart || entry.startTime, entry.responseEnd, entry.transferSize);
        }
      }
    }).observe({ type: 'resource', buffered: false });
  } catch {
    // No byte counts: the meter still shows the file count.
  }
}

/** Bytes per second over the last RATE_WINDOW_MS. */
function transferRate(now = performance.now()) {
  const from = now - RATE_WINDOW_MS;
  let bytes = 0;
  for (const { start, end, bytes: size } of transfers) {
    const overlap = Math.min(end, now) - Math.max(start, from);
    if (overlap > 0) bytes += size * overlap / (end - start);
  }
  return bytes * 1000 / RATE_WINDOW_MS;
}

/** The files one loading screen waits for, with their bytes. */
export function createLoadProgress() {
  const items = new Map(); // href → { done, read, total }
  const item = href => {
    let entry = items.get(href);
    if (!entry) items.set(href, entry = { done: false, read: 0, total: 0 });
    return entry;
  };
  return {
    /** Counts `href` until `task` settles; returns `task`. */
    track(url, task) {
      const entry = item(new URL(url, location.href).href);
      Promise.resolve(task).finally(() => { entry.done = true; });
      return task;
    },
    /** A streamed read of `url`: `read` of `total` bytes so far. Call `done` when it ends. */
    stream(url) {
      const href = new URL(url, location.href).href;
      const entry = item(href);
      streamed.add(href);
      let last = performance.now();
      return {
        report(read, total) {
          const now = performance.now();
          noteTransfer(last, now, read - entry.read);
          last = now;
          entry.read = read;
          if (total > 0) entry.total = total;
        },
        done() { entry.done = true; },
      };
    },
    snapshot() {
      let sized = 0;
      let count = 0;
      for (const [href, entry] of items) {
        const size = measured.get(href) || entry.total || knownSizes.get(href);
        if (size) { sized += size; count += 1; }
      }
      const guess = count ? sized / count : DEFAULT_FILE_BYTES;
      let loaded = 0;
      let total = 0;
      let files = 0;
      for (const [href, entry] of items) {
        const size = measured.get(href) || entry.total || knownSizes.get(href) || Math.max(guess, entry.read);
        total += size;
        loaded += entry.done ? size : Math.min(entry.read, size);
        if (entry.done) files += 1;
      }
      return { loaded, total, files, fileCount: items.size, rate: transferRate() };
    },
  };
}

function formatBytes(bytes) {
  if (bytes >= 1e6) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${Math.round(bytes / 1e3)} KB`;
}

/**
 * The meter under "Now Loading...": a bar and "loaded / total · rate", a child of the rose's overlay (`parent`), or
 * the next sibling of `after` when the rose is drawn on the stage canvas. `update()` reads `progress` again (call it
 * per frame; the text changes at most four times a second), `opacity` follows the rose's fade.
 */
export function mountLoadingMeter(parent, progress, { after } = {}) {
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
  // Part of the rose: inside its overlay, or right after the canvas that paints it, so that whatever covers or
  // replaces the rose covers or removes the meter with it.
  if (after) after.after(meter);
  else parent.append(meter);
  let written = 0;
  return {
    update(opacity = 1) {
      meter.style.opacity = String(opacity);
      const { loaded, total, files, fileCount, rate } = progress.snapshot();
      meter.hidden = !fileCount;
      const ratio = total > 0 ? Math.min(1, loaded / total) : 0;
      fill.style.transform = `scaleX(${ratio})`;
      const now = performance.now();
      // The text changes at most four times a second, except to show the first or the last count at once.
      const shownFiles = Number(meter.dataset.files ?? -1);
      if (now - written < 250 && shownFiles > 0 && files !== fileCount) return;
      meter.dataset.files = String(files);
      written = now;
      meter.dataset.loaded = String(Math.round(loaded));
      meter.dataset.total = String(Math.round(total));
      text.textContent = `${formatBytes(loaded)} / ${formatBytes(total)}　${formatBytes(rate)}/s　(${files}/${fileCount})`;
    },
    remove() { meter.remove(); },
  };
}

let rose;

/**
 * The loading rose of Main.loadingStart (loading.swf over the stage's dark matte), for a stage that is still
 * loading after `delayMs`. `stop()` fades it out over 0.3 s as Main.loadingEnd does. Supplied by stage.js, which
 * puts the meter of `progress` (createLoadProgress) under it.
 */
export function registerLoadingRose(factory) {
  rose = factory;
}

export function showLoadingRose(parent, { delayMs = 400, signal, progress, fullScreen = false } = {}) {
  let overlay = null;
  let stopped = false;
  let stopTask;
  const show = () => {
    if (stopped || signal?.aborted || !rose || !parent.isConnected) return;
    overlay = rose(parent, progress, { fullScreen });
  };
  const timer = delayMs > 0 ? setTimeout(show, delayMs) : null;
  if (timer === null) show();
  const stop = () => {
    if (stopped) return stopTask;
    stopped = true;
    clearTimeout(timer);
    stopTask = Promise.resolve(overlay?.stop());
    return stopTask;
  };
  signal?.addEventListener('abort', stop, { once: true });
  return { stop, get shown() { return !!overlay; }, get covered() { return overlay?.covered; }, get ready() { return overlay?.ready; } };
}

export function beginBattleLoading(signal) {
  const progress = createLoadProgress();
  const overlay = showLoadingRose(document.body, { delayMs: 0, signal, progress, fullScreen: true });
  return { progress, covered: overlay.covered, ready: overlay.ready, stop: overlay.stop };
}
