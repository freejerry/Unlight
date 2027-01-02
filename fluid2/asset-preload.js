// The install step stores bytes on disk. Warm each scene from that local library
// before revealing it, without decoding the entire game into memory at login.
import { artUrl } from './hd-art.js';
import { coreMime } from './core-paths.mjs';

const MANIFEST = new URL('./preload-manifest.json', import.meta.url);
const PARALLEL = 8;
const loads = new Map();
const queue = [];
let running = 0;
let manifest;
let gameStyles;

export function loadGameStyles() {
  return gameStyles ??= activateStyles('template[data-game-styles]');
}

export function activateStyles(selector) {
  return Promise.all([...document.head.querySelectorAll(selector)].flatMap(template => {
    const content = template.content.cloneNode(true);
    const ready = [...content.querySelectorAll('link[rel="stylesheet"]')].map(link => new Promise(resolve => {
      link.addEventListener('load', () => resolve(), { once: true });
      link.addEventListener('error', () => resolve(), { once: true });
    }));
    template.replaceWith(content);
    return ready;
  }));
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
      queue.push(() => {
        const image = /\.(png|jpe?g|gif|webp)$/i.test(new URL(href).pathname);
        const load = image ? loadImage(href) : loadBody(href);
        return load.then(value => { entry.value = value; resolve(true); }, () => {
          if (loads.get(href) === entry) loads.delete(href);
          resolve(false);
        });
      });
    });
    loads.set(href, entry);
    pump();
  }
  return entry.promise;
}

/**
 * Loads every URL and reports the number of files ready for this scene.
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
  const { lobbyEntryMotionAssets, replacesLobbyEntryAsset } = await import('./lobby-entry-motion.js');
  const { loadTopbarEmblem, topbarEmblemUrl } = await import('./topbar-emblem.js');
  // The shared list includes the panel and fonts already used by the login page.
  const lobbyUrls = urls.filter(url => coreMime(url.slice(1)) && !replacesLobbyEntryAsset(url));
  const emblem = loadTopbarEmblem();
  return Promise.all([
    preloadUrls([...lobbyEntryMotionAssets.map(({ url }) => url), ...lobbyUrls.map(artUrl)], options),
    options.progress ? options.progress.track(topbarEmblemUrl, emblem) : emblem,
  ]).then(([assets]) => assets);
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

const mbFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const megabytes = bytes => mbFormat.format(Math.ceil(bytes / 10000) / 100);

// The same rose shows either transferred bytes or files prepared from local storage.
export function createLoadProgress() {
  const items = new Set();
  let files = 0;
  let download;
  return {
    startDownload(total, fileCount) {
      let received = 0;
      const samples = [{ time: performance.now(), bytes: 0 }];
      download = {
        bytes: 0, files: 0, total, fileCount,
        // Sample all parallel requests together. Keep sampling when no bytes
        // arrive, so a stalled connection falls to zero instead of freezing.
        rate(now) {
          samples.push({ time: now, bytes: received });
          while (samples.length > 1 && samples[1].time <= now - 2000) samples.shift();
          const first = samples[0];
          return (received - first.bytes) * 1000 / Math.max(250, now - first.time);
        },
      };
      return {
        received(count) { received += count; },
        saved(bytes) { download.bytes = bytes; download.files++; },
      };
    },
    endDownload() { download = null; },
    track(url, task) {
      const href = new URL(url, location.href).href;
      if (!items.has(href)) {
        items.add(href);
        Promise.resolve(task).then(() => files++, () => files++);
      }
      return task;
    },
    snapshot: () => ({ files, fileCount: items.size, download }),
  };
}
