// Cloudflare Pages Function for the GAME site (not the console): answers /public/news.xml with the
// news the admin console published (M8), or with the site's own static news.xml when the console has
// none, cannot be reached within 3 seconds (Render asleep), or answers anything but 200.
//
// Copy this `functions/` folder to the root of the game site's deploy branch. Optional variable:
// NEWS_ORIGIN (default https://unlight-gateway.onrender.com). Nothing secret is needed: the console
// serves only the published file there.
//
// The client reads the file itself (title news, lobby "update news", maintenance ticker) and adds a
// random query; one copy per minute is kept in the edge cache, whatever the query.

export async function onRequestGet({ request, env, waitUntil }) {
  const origin = (env.NEWS_ORIGIN || "https://unlight-gateway.onrender.com").replace(/\/$/, "");
  const key = new Request(new URL("/public/news.xml", request.url).toString());
  const cache = caches.default;
  const hit = await cache.match(key);
  if (hit) return hit;
  try {
    const r = await fetch(origin + "/admin/public/news.xml", { signal: AbortSignal.timeout(3000), redirect: "error" });
    if (r.status === 200) {
      const res = new Response(await r.text(), {
        headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=60" },
      });
      waitUntil(cache.put(key, res.clone()));
      return res;
    }
  } catch (_) {
    // the static file below
  }
  return env.ASSETS.fetch(request);
}
