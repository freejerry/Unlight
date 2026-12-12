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

const MANIFEST = new URL('./preload-manifest.json', import.meta.url);
const PARALLEL = 8;
const loads = new Map();
const queue = [];
let running = 0;
let manifest;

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

/** Loads every URL; `onProgress(done, total)` follows along. Resolves when all have settled. */
export function preloadUrls(urls, { onProgress } = {}) {
  const unique = [...new Set(urls.filter(Boolean).map(url => new URL(url, location.href).href))];
  let done = 0;
  onProgress?.(0, unique.length);
  return Promise.all(unique.map(url => preloadUrl(url).then(ok => {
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
  return preloadUrls(groups[name] ?? [], options);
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

let rose;

/**
 * The loading rose of Main.loadingStart (loading.swf over the stage's dark matte), for a stage that is still
 * loading after `delayMs`. `stop()` fades it out over 0.3 s as Main.loadingEnd does. Supplied by stage.js.
 */
export function registerLoadingRose(factory) {
  rose = factory;
}

export function showLoadingRose(parent, { delayMs = 400, signal } = {}) {
  let overlay = null;
  let stopped = false;
  const timer = setTimeout(() => {
    if (stopped || signal?.aborted || !rose || !parent.isConnected) return;
    overlay = rose(parent);
  }, delayMs);
  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    overlay?.stop();
  };
  signal?.addEventListener('abort', stop, { once: true });
  return { stop, get shown() { return !!overlay; } };
}
