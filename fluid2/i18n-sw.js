// Localized art for the chosen interface language. The port's screens load their art from fixed paths that were
// extracted from the Traditional Chinese `_ch` SWFs; i18n/<lang>-art.json maps each of those paths to the Japanese
// or English export (tools/legacy-web/i18n/build_art_manifest.py), and to the `_jp` / `_en` builds of SWFs that the
// client plays at run time. Pages choose the language on the title gate and tell this worker before any game module
// loads. Paths missing from the map (and everything in Traditional Chinese) pass through untouched.
//
// fluid2: this copy is registered for /fluid2/ only and keeps its language in its own cache, so the original page's
// worker (scope /) never answers a fluid2 page and the two never see each other's language. The art itself is the
// original page's: a request for /fluid2/<art> is the same file as /source-login/<art>, so the map is read with that
// name.
const STATE_CACHE = 'unlight-fluid2-i18n-state';
const STATE_KEY = '/__unlight-i18n-language';
let state;
let settled = null;
function track(next) {
  state = next;
  settled = null;
  next.then(value => { if (state === next) settled = value; });
}
track(restore());

async function mapFor(lang) {
  if (!lang || lang === 'zh') return { lang: 'zh', files: {} };
  try {
    const response = await fetch(`/source-login/i18n/${lang}-art.json`, { cache: 'no-cache' });
    if (!response.ok) return { lang, files: {} };
    return { lang, files: (await response.json()).files ?? {} };
  } catch {
    return { lang, files: {} };
  }
}

async function restore() {
  try {
    const cache = await caches.open(STATE_CACHE);
    const saved = await cache.match(STATE_KEY);
    return mapFor(saved ? await saved.text() : 'zh');
  } catch {
    return { lang: 'zh', files: {} };
  }
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('message', event => {
  if (event.data?.type !== 'unlight-language') return;
  const lang = event.data.lang;
  track(mapFor(lang));
  event.waitUntil((async () => {
    const current = await state;
    try {
      const cache = await caches.open(STATE_CACHE);
      await cache.put(STATE_KEY, new Response(lang));
    } catch {}
    event.ports[0]?.postMessage({ lang: current.lang, files: Object.keys(current.files).length });
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith('/source-login/') && !url.pathname.startsWith('/fluid2/') &&
      !url.pathname.startsWith('/public/')) return;
  const key = url.pathname.startsWith('/fluid2/') ? `/source-login/${url.pathname.slice('/fluid2/'.length)}` : url.pathname;
  // Once the map is known, requests it does not name go straight to the network without the worker.
  if (settled && !settled.files[key]) return;
  event.respondWith((async () => {
    const { files } = await state;
    const target = files[key];
    if (!target) return fetch(request);
    const localized = new URL(target + url.search, url);
    const response = await fetch(localized, { credentials: request.credentials, cache: request.cache === 'only-if-cached' ? 'default' : request.cache });
    return response.ok ? response : fetch(request);
  })());
});
