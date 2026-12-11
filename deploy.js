// Deployment settings for a static build (tools/legacy-web/build_static.py). serve.py sends no settings, so the page
// keeps its same-origin WebSocket relay and live /api catalogues.
const meta = globalThis.document?.querySelector?.('meta[name="unlight-deploy"]');

/** The parsed `unlight-deploy` meta: `base` (site path ending in "/"), `gateway` (ws/wss URL ending in "/"). */
export const deploySettings = Object.freeze(meta ? JSON.parse(meta.content) : {});

/** The WebSocket address of one relayed service port. */
export function socketUrl(port) {
  if (deploySettings.gateway) return new URL(`socket/${port}`, deploySettings.gateway);
  const address = new URL(`/socket/${port}`, location.href);
  address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:';
  return address;
}
