const selector = 'meta[name="unlight-fluid2-release"]';
const releaseKey = 'unlight.fluid2.loaded-release';
const loginUpdateKey = 'unlight.fluid2.update-login';
export const clientRelease = document.querySelector(selector)?.content;
export const continuingLoginUpdate = document.documentElement.hasAttribute('data-login-update');

export async function readLatestRelease(signal) {
  if (!clientRelease) return null;
  try {
    const timeout = AbortSignal.timeout(3500);
    const response = await fetch('/fluid2/', { cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!response.ok) return null;
    const html = await response.text();
    // Read the release marker without loading any elements from the remote document.
    return html.match(/<meta name="unlight-fluid2-release" content="([0-9.]+)"\s*\/?\s*>/)?.[1] ?? null;
  } catch {
    return null;
  }
}

export function needsFreshAssets() {
  if (continuingLoginUpdate) return true;
  try {
    const loaded = localStorage.getItem(releaseKey);
    return Boolean(clientRelease && loaded && loaded !== clientRelease);
  } catch {
    return false;
  }
}

export function rememberLoadedRelease() {
  if (!clientRelease) return;
  try { localStorage.setItem(releaseKey, clientRelease); } catch {}
}

export function updateLocation(release, continueLogin = false) {
  const url = new URL(location.href);
  url.searchParams.set('fluid2-update', release);
  if (continueLogin) {
    try {
      sessionStorage.setItem(loginUpdateKey, JSON.stringify({ release, started: Date.now() }));
    } catch {
      return null;
    }
  }
  return url;
}
