#!/usr/bin/env python3
"""The frontend's gateway (serve.py --gateway-only) with two more routes, forwarded to the admin console's
API (unlight-adminweb) on a loopback port of the same container: /admin/api/ (signed-in operators, through
the console's Pages function) and GET /admin/public/news.xml (the published news file, read by the game
site's news function).

serve.py is taken unchanged from the frontend branch at a pinned commit (see Dockerfile); this file only
adds the route to the app serve.py builds, then runs serve.py's own main(). The game's WebSocket relay is
not touched. Every admin request must still carry the console's token, which only the Cloudflare Pages
function holds; this proxy adds nothing of its own.

    python3 admin_gateway.py <serve.py arguments> [--admin-api http://127.0.0.1:12300]
"""

import sys

from aiohttp import ClientSession, ClientTimeout, web

import serve

ADMIN_API = "http://127.0.0.1:12300"
FORWARD_REQUEST = ("Accept", "Content-Type", "X-Admin-Token", "X-Admin-Email")
FORWARD_RESPONSE = ("Content-Type", "Content-Disposition")
MAX_BODY = 1024 * 1024


def admin_proxy(base):
    async def proxy(request):
        if request.method not in ("GET", "POST"):
            raise web.HTTPMethodNotAllowed(request.method, ["GET", "POST"])
        body = await request.read() if request.method == "POST" else None
        if body and len(body) > MAX_BODY:
            raise web.HTTPRequestEntityTooLarge(MAX_BODY, len(body))
        headers = {k: request.headers[k] for k in FORWARD_REQUEST if k in request.headers}
        url = base + request.rel_url.path_qs
        try:
            async with ClientSession(timeout=ClientTimeout(total=120)) as session:
                async with session.request(request.method, url, headers=headers, data=body) as r:
                    data = await r.read()
                    out = {k: r.headers[k] for k in FORWARD_RESPONSE if k in r.headers}
                    out["Cache-Control"] = "no-store"
                    return web.Response(status=r.status, body=data, headers=out)
        except OSError:
            return web.json_response({"error": "管理 API 未啟動"}, status=503, headers={"Cache-Control": "no-store"})
    return proxy


def news_proxy(base):
    async def news(request):
        try:
            async with ClientSession(timeout=ClientTimeout(total=10)) as session:
                async with session.get(base + "/admin/public/news.xml") as r:
                    data = await r.read()
                    headers = {"Cache-Control": r.headers.get("Cache-Control", "no-store")}
                    if "Content-Type" in r.headers:
                        headers["Content-Type"] = r.headers["Content-Type"]
                    return web.Response(status=r.status, body=data, headers=headers)
        except OSError:
            return web.Response(status=503, headers={"Cache-Control": "no-store"})
    return news


def main():
    base = ADMIN_API
    argv = sys.argv[1:]
    if "--admin-api" in argv:
        i = argv.index("--admin-api")
        base = argv[i + 1].rstrip("/")
        del argv[i:i + 2]
    sys.argv[1:] = argv
    original = serve.create_gateway_app

    def create_gateway_app(*args, **kwargs):
        app = original(*args, **kwargs)
        app.router.add_route("*", "/admin/api/{tail:.*}", admin_proxy(base))
        app.router.add_get("/admin/public/news.xml", news_proxy(base))
        return app

    serve.create_gateway_app = create_gateway_app
    serve.main()


if __name__ == "__main__":
    main()
