// Manual cache reset only. Verified core files in IndexedDB survive both a
// cache reset and a code-only update. Never replay authenticated API requests.
import { navigateFromGame, questNavigationLocked } from './quest-recovery.js';

const RESET_URL = "/source-login/cache-reset.txt";

export async function clearCaches() {
  if (globalThis.caches) {
    const names = await caches.keys().catch(() => []);
    await Promise.all(names.map((name) => caches.delete(name).catch(() => false)));
  }
  const registrations = await navigator.serviceWorker?.getRegistrations?.().catch(() => []) ?? [];
  await Promise.all(registrations.map((registration) => registration.unregister().catch(() => false)));
  const signal = AbortSignal.timeout(8000);
  await fetch(RESET_URL, { cache: "no-store", credentials: "same-origin", signal }).catch(() => null);
  const loaded = new Set([location.href]);
  for (const entry of performance.getEntriesByType("resource")) {
    const url = new URL(entry.name, location.href);
    if (url.pathname.startsWith("/api/") || entry.workerStart > 0 || !/\.(?:js|css|html)$/.test(url.pathname)) continue;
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
