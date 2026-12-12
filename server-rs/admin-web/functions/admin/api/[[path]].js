// Cloudflare Pages function: /admin/api/* of the console's site, forwarded to the admin API on Render.
//
// Cloudflare Access sits in front of the whole site and lets only the listed e-mail addresses in. This
// function checks Access's signed token again (so a site left without an Access policy still refuses
// everyone), then calls the API with the shared ADMIN_TOKEN and the verified e-mail. The token never
// reaches the browser.
//
// Settings (Pages project → Settings → Variables and Secrets):
//   ADMIN_API_ORIGIN    https://unlight-gateway.onrender.com
//   ADMIN_TOKEN         secret, the same value as on Render
//   ACCESS_TEAM_DOMAIN  <team>.cloudflareaccess.com
//   ACCESS_AUD          the Access application's Audience (AUD) tag

const json = (status, error) =>
  new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

let certCache = { at: 0, keys: [] };

async function accessKeys(team) {
  if (Date.now() - certCache.at < 10 * 60 * 1000 && certCache.keys.length) return certCache.keys;
  const r = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!r.ok) throw new Error("certs");
  const { keys } = await r.json();
  certCache = { at: Date.now(), keys };
  return keys;
}

function b64url(s) {
  const pad = s.length % 4 ? "=".repeat(4 - (s.length % 4)) : "";
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// The e-mail of a valid Access token for this application, or null.
async function verifyAccess(jwt, env) {
  const parts = (jwt || "").split(".");
  if (parts.length !== 3) return null;
  const header = JSON.parse(new TextDecoder().decode(b64url(parts[0])));
  const claims = JSON.parse(new TextDecoder().decode(b64url(parts[1])));
  if (header.alg !== "RS256") return null;
  const jwk = (await accessKeys(env.ACCESS_TEAM_DOMAIN)).find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!ok) return null;
  const now = Math.floor(Date.now() / 1000);
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (claims.exp < now || claims.nbf > now + 60) return null;
  if (!aud.includes(env.ACCESS_AUD) || claims.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) return null;
  return typeof claims.email === "string" ? claims.email : null;
}

export async function onRequest({ request, env }) {
  if (!env.ADMIN_API_ORIGIN || !env.ADMIN_TOKEN || !env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) {
    return json(500, "後台尚未設定完成（缺少環境變數）");
  }
  if (!["GET", "POST"].includes(request.method)) return json(405, "不支援的方法");
  let email = null;
  try {
    email = await verifyAccess(request.headers.get("Cf-Access-Jwt-Assertion"), env);
  } catch (_) {
    return json(502, "無法驗證 Cloudflare Access 登入");
  }
  if (!email) return json(401, "請先通過 Cloudflare Access 登入");

  const url = new URL(request.url);
  const headers = { "X-Admin-Token": env.ADMIN_TOKEN, "X-Admin-Email": email, Accept: request.headers.get("Accept") || "*/*" };
  if (request.headers.get("Content-Type")) headers["Content-Type"] = request.headers.get("Content-Type");
  let upstream;
  try {
    upstream = await fetch(env.ADMIN_API_ORIGIN.replace(/\/$/, "") + url.pathname + url.search, {
      method: request.method, headers, body: request.method === "POST" ? await request.arrayBuffer() : undefined,
    });
  } catch (_) {
    return json(502, "遊戲伺服器沒有回應；免費方案休眠時約需一分鐘喚醒，請稍後重新整理");
  }
  const out = new Headers({ "Cache-Control": "no-store" });
  for (const k of ["Content-Type", "Content-Disposition"]) {
    if (upstream.headers.get(k)) out.set(k, upstream.headers.get(k));
  }
  return new Response(upstream.body, { status: upstream.status, headers: out });
}
