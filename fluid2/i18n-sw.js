// Serve the installed catalog for every same-origin image, CSS URL, sound and
// animation request made by fluid2, including requests using Pages aliases.
import { coreMime } from './core-paths.mjs';
import { assetKey, installedCatalog, savedFile } from './core-store.js';

const STATE_CACHE = 'unlight-fluid2-i18n-state';
const STATE_KEY = '/__unlight-i18n-language';
let active;

async function loadCatalog(lang) {
  const catalog = await installedCatalog();
  const hashes = new Map(catalog?.files.map(([path, , hash]) => [assetKey(path), hash]));
  if (!lang) {
    const saved = await (await caches.open(STATE_CACHE)).match(STATE_KEY);
    lang = saved ? await saved.text() : 'zh';
  }
  const localized = hashes.get(`/source-login/i18n/${lang}-art.json`);
  const replacements = localized ? JSON.parse(new TextDecoder().decode(await savedFile(localized))).files : {};
  return { hashes, replacements, version: catalog?.version };
}

self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('message', event => {
  const { type, lang } = event.data ?? {};
  if (type !== 'unlight-core-ready') return;
  event.waitUntil((async () => {
    const cache = await caches.open(STATE_CACHE);
    await cache.put(STATE_KEY, new Response(lang));
    active = loadCatalog(lang);
    const { version } = await active;
    event.ports[0].postMessage({ version });
  })());
});

async function serve(request, path, mime) {
  const { hashes, replacements, version } = await (active ??= loadCatalog());
  const key = assetKey(path);
  const hash = hashes.get(replacements[key] ?? key);
  // Before first sign-in the language gate can request its own fonts. Never
  // fall back to the network for an unknown game asset (e.g. absent voice clips).
  if (!version && request.destination === 'font') return fetch(request);
  if (!hash) return new Response(null, { status: 404 });
  const bytes = await savedFile(hash);
  if (!bytes) return Response.error();
  const headers = { 'Content-Type': mime, 'Content-Length': String(bytes.byteLength), 'Cache-Control': 'no-store' };
  // Media elements may probe with a byte range, even with the full track on disk.
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get('Range') ?? '');
  if (range) {
    const start = Number(range[1]);
    const end = Math.min(Number(range[2] || Infinity), bytes.byteLength - 1);
    if (start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${bytes.byteLength}` } });
    headers['Content-Range'] = `bytes ${start}-${end}/${bytes.byteLength}`;
    headers['Content-Length'] = String(end - start + 1);
    return new Response(bytes.slice(start, end + 1), { status: 206, headers });
  }
  return new Response(bytes, { headers });
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('X-Unlight-Install')) return;
  const { origin, pathname } = new URL(request.url);
  if (origin !== self.location.origin || !/^\/(?:fluid2|source-login|public)\//.test(pathname)) return;
  const mime = coreMime(pathname.slice(1));
  if (mime) event.respondWith(serve(request, pathname, mime));
});
