"""Serve a build_static.py site locally the way Cloudflare Pages serves it, for checks before a deployment.

Directories answer with their index.html, `_redirects` lines of the form `<from> <to> <status>` (a `<from>` ending in
`/*` with `:splat` in `<to>`, and status 200 answering with the target's file as Pages' proxying does) and the
`_headers` rules (exact paths and `/*`) apply, and nothing is generated: a missing file is a 404, as on Pages.
"""

import argparse
import mimetypes
from pathlib import Path

from aiohttp import ClientSession, web


def read_headers(site):
    rules, current = {}, None
    path = site / "_headers"
    for line in path.read_text(encoding="utf-8").splitlines() if path.is_file() else ():
        if not line.strip():
            continue
        if not line[0].isspace():
            current = rules.setdefault(line.strip(), {})
        elif current is not None:
            name, _, value = line.strip().partition(":")
            current[name.strip()] = value.strip()
    return rules


def read_redirects(site):
    path = site / "_redirects"
    redirects = {}
    for line in path.read_text(encoding="utf-8").splitlines() if path.is_file() else ():
        source, target, status = line.split()
        redirects[source] = (target, int(status))
    return redirects


def create_app(site, checker_api=None, cors_origin=None):
    site = site.resolve()
    rules = read_headers(site)
    redirects = read_redirects(site)
    mimetypes.add_type("application/wasm", ".wasm")
    mimetypes.add_type("font/woff", ".woff")
    mimetypes.add_type("image/webp", ".webp")
    mimetypes.add_type("text/javascript", ".js")

    async def handle(request):
        path = request.path
        if path.startswith("/api/") and "X-Static-Api-Probe" in request.headers:
            # A page built with --test-route-probe asks before it answers from static-api/.
            return web.Response(status=200, headers={"X-Static-Api": "pass", "Cache-Control": "no-store"})
        if path.startswith("/api/"):
            # Pages has no /api: the page answers it from static-api/. Only a checker's own HTTP client (no
            # Sec-Fetch-Mode header) may read the live catalogue that it compares with.
            if checker_api is None or "Sec-Fetch-Mode" in request.headers:
                print(f"page requested {request.path_qs}: the static API is not installed", flush=True)
                raise web.HTTPNotFound()
            async with ClientSession() as client:
                async with client.get(checker_api.rstrip("/") + request.path_qs) as reply:
                    return web.Response(body=await reply.read(), status=reply.status,
                                        content_type=reply.content_type)
        rewrite = None
        if path in redirects:
            rewrite = redirects[path]
        else:
            for source, (target, status) in redirects.items():
                if source.endswith("/*") and path.startswith(source[:-1]):
                    rewrite = (target.replace(":splat", path[len(source) - 1:]), status)
                    break
        if rewrite:
            target, status = rewrite
            if status != 200:
                raise web.HTTPFound(target) if status == 302 else web.HTTPMovedPermanently(target)
            path = target
        file = (site / path.lstrip("/")).resolve()
        if not file.is_relative_to(site) or file.name in ("_headers", "_redirects"):
            raise web.HTTPNotFound()
        if file.is_dir():
            if not path.endswith("/"):
                raise web.HTTPMovedPermanently(path + "/")
            file = file / "index.html"
        if not file.is_file():
            raise web.HTTPNotFound()
        headers = dict(rules.get("/*", {}))
        headers.update(rules.get(path, {}))
        if cors_origin:
            # The CORS rule an R2 bucket needs for the pages' origin.
            headers["Access-Control-Allow-Origin"] = cors_origin
        if "Content-Type" not in headers:
            headers["Content-Type"] = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
        return web.FileResponse(file, headers=headers)

    app = web.Application()
    app.router.add_get("/{tail:.*}", handle)
    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site", type=Path, help="build_static.py --out directory")
    parser.add_argument("--port", type=int, default=4500)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--checker-api", help="Test only: serve.py origin that answers a checker's direct /api reads")
    parser.add_argument("--cors-origin", help="Stand in for the R2 bucket: allow this page origin to read the files")
    args = parser.parse_args()
    web.run_app(create_app(args.site, args.checker_api, args.cors_origin), host=args.host, port=args.port)


if __name__ == "__main__":
    main()
