// Title-screen "清除快取" button (not in Flash; the user asked for it, 2026-12-13). Art, sound and catalogue
// directories on the static site are fresh for ten minutes and then served stale while revalidating, so a fresh
// deploy can show old files. This drops every cache the page can reach and reloads from the server:
//   1. Cache Storage and service workers (a language build registers one);
//   2. the browser HTTP cache, through a response carrying `Clear-Site-Data: "cache"` (cache-reset.txt);
//   3. for browsers that ignore that header, every file this page has already loaded is fetched again with
//      `cache: "reload"`, which replaces its cached copy.
import { navigateFromGame, questNavigationLocked } from './quest-recovery.js';

const RESET_URL = "/source-login/cache-reset.txt";

export async function clearCaches({ fluid2Update = false } = {}) {
  if (globalThis.caches) {
    const names = await caches.keys().catch(() => []);
    const targets = fluid2Update ? names.filter(name => name.startsWith('unlight-fluid2-')) : names;
    await Promise.all(targets.map((name) => caches.delete(name).catch(() => false)));
  }
  // Keep the language worker in place during an update so startup does not fall back to the shared worker.
  if (!fluid2Update) {
    const registrations = await navigator.serviceWorker?.getRegistrations?.().catch(() => []) ?? [];
    await Promise.all(registrations.map((registration) => registration.unregister().catch(() => false)));
  }
  const signal = AbortSignal.timeout(8000);
  await fetch(RESET_URL, { cache: "no-store", credentials: "same-origin", signal }).catch(() => null);
  const loaded = new Set([location.href]);
  for (const entry of performance.getEntriesByType("resource")) {
    const url = new URL(entry.name, location.href);
    if (fluid2Update && url.pathname.startsWith("/api/")) continue;
    if (["audio", "video"].includes(entry.initiatorType) || /\.(?:ogg|mp3|m4a|wav|aac|flac|opus|mp4|webm)$/i.test(url.pathname)) continue;
    if (url.origin === location.origin && url.pathname !== RESET_URL) loaded.add(url.href);
  }
  await Promise.all([...loaded].map((url) => fetch(url, { cache: "reload", credentials: "same-origin", signal }).catch(() => null)));
}

const button = document.querySelector("#title-cache-clear");
button?.addEventListener("click", async () => {
  if (button.disabled || questNavigationLocked()) return;
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "清除中…";
  try {
    await clearCaches();
  } finally {
    if (!navigateFromGame('title-cache-clear')) {
      button.disabled = false;
      button.textContent = label;
    }
  }
});
