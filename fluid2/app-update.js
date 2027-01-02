const selector = 'meta[name="unlight-fluid2-release"]';
const loginUpdateKey = 'unlight.fluid2.update-login';
export const clientRelease = document.querySelector(selector)?.content;
export const continuingLoginUpdate = consumeLoginUpdate();
if (continuingLoginUpdate) document.documentElement.dataset.loginUpdate = '';

// Continue a login only when this window initiated the update.
function consumeLoginUpdate() {
  const url = new URL(location.href);
  const release = url.searchParams.get('fluid2-update');
  if (!release) return false;
  try {
    url.searchParams.delete('fluid2-update');
    history.replaceState(history.state, '', url);
    const marker = JSON.parse(sessionStorage.getItem(loginUpdateKey));
    sessionStorage.removeItem(loginUpdateKey);
    return marker?.release === release && Date.now() - marker.started < 120000;
  } catch {
    return false;
  }
}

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
