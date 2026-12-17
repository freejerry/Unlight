"""Export the native source-login client as a static site for Cloudflare Pages, with large art for R2.

The full-screen client (fluid/) is exported next to it under /fluid/. It is a second page on the same files: nothing
of the source-login export changes for it, apart from the header rules of its own paths.

fluid2/ (a copy of source-login's code with its UI laid out anew) is exported under /fluid2/ with only its own code
files. Every other /fluid2/ path is the same file as under /source-login/: _redirects answers it from there (a 200
rewrite, not a redirect), so the art is stored once.

The export starts serve.py's own application in-process and saves the body of every route it serves, so each static
file is exactly what the gateway would send. The /api catalogues become whole tables under static-api/, which
web-client/static-api.js filters with the handlers' own rules. Only the WebSocket relay stays dynamic: run it with
`serve.py --gateway-only` next to the backend and pass its public wss:// URL as --gateway.
"""

import argparse
import asyncio
from contextlib import suppress
from json import dumps
from pathlib import Path
import re
import shutil
import sys

from aiohttp.test_utils import TestClient, TestServer
from aiohttp.web_urldispatcher import DynamicResource, PlainResource
from yarl import URL

import serve


PAGES_MAX_FILES = 20_000  # Cloudflare Pages Free plan, files per site.
PAGES_MAX_FILE_BYTES = 25 * 1024 * 1024  # Cloudflare Pages, per asset.
DEFAULT_R2_PREFIXES = ("source-login/lobby-tutorial-art/", "source-login/onboarding-tutorial-art/")
# Files of an R2 prefix that stay on Pages too: the CSS loads its tutorial fonts by relative URL.
PAGES_KEPT_SUFFIXES = (".woff", ".json")
TEXT_SUFFIXES = (".html", ".js", ".css", ".json", ".xml")
# Diagnostics of the root page; the deployed site opens the source-login client.
SKIPPED_ROUTES = ("/", "/replay/", "/api/replay-baseline")
ROOT_PATH = re.compile(r"""(?<=["'`(])/(?=(?:source-login|fluid|fluid2|public|api|static-api)/|[a-z0-9-]+\.js["'`])""")
# The two pages that start a client: each gets the deployment settings and the static /api reader.
CLIENT_PAGES = ("source-login", "fluid", "fluid2")
# fluid/dev holds mock pages for local checks only.
FLUID_SKIPPED = ("dev/",)


def site_base(value):
    if not value.startswith("/") or not value.endswith("/") or "//" in value or re.search(r"[\s\"'`()<>\\]", value):
        raise argparse.ArgumentTypeError("use a site path that starts and ends with /, such as / or /unlight/")
    return value


def socket_base(value):
    url = URL(value)
    if url.scheme not in ("wss", "ws") or not url.host or url.user is not None or url.query_string or url.fragment:
        raise argparse.ArgumentTypeError("use the gateway's ws:// or wss:// URL, such as wss://gateway.example.com/")
    return str(url if url.path.endswith("/") else url.with_path(url.path + "/"))


def asset_base(value):
    url = URL(value)
    # http:// only for a local preview_static.py stand-in of the bucket.
    secure = url.scheme == "https" or url.scheme == "http" and url.host in ("127.0.0.1", "localhost")
    if not secure or not url.host or url.user is not None or url.query_string or url.fragment:
        raise argparse.ArgumentTypeError("use the R2 bucket's public https:// URL")
    return str(url if url.path.endswith("/") else url.with_path(url.path + "/"))


def r2_prefix(value):
    if not re.fullmatch(r"(?:[a-z0-9][a-z0-9_-]*/)+", value):
        raise argparse.ArgumentTypeError("use a site directory such as source-login/lobby-tutorial-art/")
    return value


def output_path(root, url_path):
    relative = url_path.lstrip("/")
    if not relative or relative.endswith("/"):
        relative += "index.html"
    path = (root / relative).resolve()
    if not path.is_relative_to(root):
        raise ValueError(f"route escapes the output directory: {url_path}")
    return path


def table_json(value):
    return dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def optional(function, *args):
    try:
        return function(*args)
    except OSError:
        return None


def static_tables(server_offset, match_channel):
    """The data each /api handler of serve.create_app reads, computed by the same functions."""
    quests, maps = optional(serve.native_quest_catalog) or ({}, {})
    reward_names = optional(serve.native_raid_reward_names)
    raid_rewards = None
    if reward_names is not None:
        levels = sorted({row["level"] for row in reward_names["treasures"]})
        raid_rewards = {
            "names": {key: reward_names[key] for key in ("cards", "weapons", "events", "items", "parts")},
            "bonus": {level: serve.native_raid_treasure_bonus(level) for level in levels},
        }
    return {
        "quests": {"quests": quests, "maps": maps},
        "raid-profounds": optional(serve.native_raid_profound_catalog) or {},
        "raid-rewards": raid_rewards,
        "action-cards": optional(serve.native_action_card_catalog) or {},
        "character-hp": optional(serve.native_quest_character_card_catalog) or {},
        "quest-feats": optional(serve.native_quest_feat_catalog),
        "quest-passives": optional(serve.native_quest_passive_catalog),
        "deck-characters": optional(serve.native_deck_character_card_catalog),
        "weapon-cards": optional(serve.native_deck_slot_card_catalog, True),
        "event-cards": optional(serve.native_deck_slot_card_catalog, False),
        "match-channel-config": {"serverOffset": server_offset} if match_channel else None,
    }


# The handlers without a query answer the same body every time; their JSON is saved as served.
QUERYLESS_TABLES = {
    "services": "/api/services",
    "assets": "/api/assets",
    "avatar-starters": "/api/avatar-starter-catalog",
    "deck-character-names": "/api/deck-character-names",
    "library-catalog": "/api/library-catalog",
}


def fluid_paths():
    """The URL paths of the full-screen client: every file serve.py's /fluid/ route would answer."""
    root = serve.FLUID_ROOT.resolve()
    paths = []
    for path in sorted(root.rglob("*")):
        relative = path.relative_to(root).as_posix()
        if path.is_file() and path.suffix in serve.FLUID_TYPES and not relative.startswith(FLUID_SKIPPED):
            paths.append("/fluid/" if relative == "index.html" else f"/fluid/{relative}")
    return paths


def fluid2_paths():
    """The fluid2 client's own files (serve.py's /fluid2/ route answers anything else from /source-login/)."""
    root = serve.FLUID2_ROOT.resolve()
    return [("/fluid2/" if path.name == "index.html" else f"/fluid2/{path.name}") for path in sorted(root.iterdir())
            if path.is_file() and path.suffix in serve.FLUID_TYPES]


async def crawl(app, assets, out):
    """Saves every GET route of the gateway application. Returns {url path: content type}."""
    plain, card_ids, fluid = [], [], []
    for resource in app.router.resources():
        info = resource.get_info()
        methods = {route.method for route in resource}
        if "GET" not in methods:
            continue
        if isinstance(resource, PlainResource):
            path = info["path"]
            if path not in SKIPPED_ROUTES and not path.startswith("/api/"):
                plain.append(path)
        elif isinstance(resource, DynamicResource):
            formatter = info["formatter"]
            if formatter == "/source-login/card-illustration/{card_id}.png":
                card_ids = sorted(serve.native_card_illustration_refs())
            elif formatter == "/fluid/{path}":
                fluid += fluid_paths()
            elif formatter == "/fluid2/{path}":
                fluid += fluid2_paths()
            elif formatter != r"/socket/{port}":
                raise ValueError(f"No static export for the dynamic route {formatter}")
        else:
            raise ValueError(f"No static export for the route {info}")

    targets = plain + fluid + [f"/source-login/card-illustration/{card_id}.png" for card_id in card_ids]
    types = {}
    async with TestClient(TestServer(app)) as client:
        semaphore = asyncio.Semaphore(16)

        async def save(path, required):
            async with semaphore:
                response = await client.get(path)
                body = await response.read()
            if response.status == 404 and not required:
                return
            if response.status != 200:
                raise ValueError(f"{path} answered {response.status}")
            target = output_path(out, path)
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(body)
            types[path] = response.headers.get("Content-Type", "")

        required = {*plain, *fluid}
        await asyncio.gather(*(save(path, path in required) for path in targets))
        tables = {}
        for name, path in QUERYLESS_TABLES.items():
            response = await client.get(path)
            if response.status == 200:
                tables[name] = await response.json()
            elif response.status == 503:
                tables[name] = None
            else:
                raise ValueError(f"{path} answered {response.status}")
    return types, tables


def deploy_meta(base, gateway, route_probe=False):
    settings = {"base": base, "staticApi": True}
    if route_probe:
        settings["routeProbe"] = True
    if gateway:
        settings["gateway"] = gateway
    content = dumps(settings, separators=(",", ":")).replace("&", "&amp;").replace('"', "&quot;")
    return f'<meta name="unlight-deploy" content="{content}" />'


def rewrite_text(path, text, base, r2_base, r2_prefixes, meta):
    if base != "/":
        text = ROOT_PATH.sub(base, text)
    if r2_base:
        for prefix in r2_prefixes:
            text = re.sub(rf"""(?<=["'`(]){re.escape(base + prefix)}""", r2_base + prefix, text)
    if path.name == "index.html" and path.parent.name in CLIENT_PAGES:
        head = "</title>"
        if text.count(head) != 1:
            raise ValueError(f"{path.parent.name}/index.html has no single <title>")
        text = text.replace(head, f'{head}\n    {meta}\n    <script type="module" src="{base}static-api.js"></script>', 1)
    return text


def content_security_policy(gateway, r2_base):
    """serve.py's policy for /source-login/, with the gateway and the R2 origin allowed."""
    sockets = [str(URL(gateway).origin())] if gateway else []
    assets = [str(URL(r2_base).origin())] if r2_base else []
    return "; ".join((
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self'",
        " ".join(["img-src 'self' data: blob:", *assets]),
        " ".join(["media-src 'self' blob:", *assets]),
        "worker-src 'self' blob:",
        " ".join(["connect-src 'self'", *sockets, *assets]),
        "object-src 'none'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
    ))


def write_pages_config(out, base, types, gateway, r2_base):
    csp = content_security_policy(gateway, r2_base)
    rules = [f"/*\n  X-Content-Type-Options: nosniff\n"]
    site = out / base.strip("/")
    pages = [name for name in CLIENT_PAGES if (site / name / "index.html").is_file()]
    for path in (f"{base}source-login/", f"{base}source-login/index.html"):
        rules.append(f"{path}\n  Content-Security-Policy: {csp}\n")
    # The title's 清除快取 button fetches this file: the header empties the browser HTTP cache for the site.
    rules.append(f'{base}source-login/cache-reset.txt\n  Clear-Site-Data: "cache"\n  Cache-Control: no-store\n')
    # The language service worker (source-login/i18n-sw.js) controls the whole site so it can swap localized art.
    rules.append(f"{base}source-login/i18n-sw.js\n  Service-Worker-Allowed: {base}\n  Cache-Control: no-cache\n")
    # Art, sound and catalogue directories: Pages answers every file with max-age=0, must-revalidate by default, so
    # each first use in a page cost a round trip even when cached. Fresh for ten minutes, then served from the
    # browser cache while it revalidates in the background; modules and pages keep the default so a deploy shows.
    cached = [f"{base}public/", f"{base}static-api/"]
    if (site / "source-login").is_dir():
        cached += [f"{base}source-login/{path.name}/" for path in sorted((site / "source-login").iterdir()) if path.is_dir()]
    for path in cached:
        rules.append(f"{path}*\n  Cache-Control: public, max-age=600, stale-while-revalidate=2592000\n")
    # Routes without a file extension (starter parts and portraits) keep the type serve.py sends.
    for path, content_type in sorted(types.items()):
        if not Path(path).suffix and not path.endswith("/"):
            rules.append(f"{base}{path.lstrip('/')}\n  Content-Type: {content_type}\n")
    # The full-screen client: the same policy for its page, and its own worker (fluid/sw.js, scope /fluid/ by its
    # place) is looked up again on every visit. These rules come last so the rules above stay as they were.
    if "fluid" in pages:
        for path in (f"{base}fluid/", f"{base}fluid/index.html"):
            rules.append(f"{path}\n  Content-Security-Policy: {csp}\n")
        rules.append(f"{base}fluid/sw.js\n  Cache-Control: no-cache\n")
    # fluid2: the same policy for its page; its language worker (scope /fluid2/) is looked up again on every visit.
    if "fluid2" in pages:
        for path in (f"{base}fluid2/", f"{base}fluid2/index.html"):
            rules.append(f"{path}\n  Content-Security-Policy: {csp}\n")
        rules.append(f"{base}fluid2/i18n-sw.js\n  Cache-Control: no-cache\n")
    if len(rules) > 100:
        raise ValueError("Cloudflare Pages accepts at most 100 _headers rules")
    (out / "_headers").write_text("\n".join(rules), encoding="utf-8")
    redirects = dict.fromkeys(("/", base))
    lines = [f"{path} {base}source-login/ 302\n" for path in redirects]
    if "fluid2" in pages:
        lines += fluid2_rewrites(site, base)
    if sum("*" in line.split()[0] for line in lines) > 100 or len(lines) > 2100:
        raise ValueError("Cloudflare Pages accepts at most 2,000 static and 100 dynamic _redirects rules")
    (out / "_redirects").write_text("".join(lines), encoding="utf-8")


def fluid2_rewrites(site, base):
    """Answers every /fluid2/ path that is not a fluid2 file with the source-login file of the same name.

    Static rules (one top-level file each) come before the dynamic ones (one directory each), as Pages asks.
    """
    own = {path.name for path in (site / "fluid2").iterdir()}
    files, directories = [], []
    for path in sorted((site / "source-login").iterdir()):
        if path.name in own:
            continue
        if path.is_dir():
            directories.append(f"{base}fluid2/{path.name}/* {base}source-login/{path.name}/:splat 200\n")
        else:
            files.append(f"{base}fluid2/{path.name} {base}source-login/{path.name} 200\n")
    return files + directories


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, required=True, help="New directory for the Pages site")
    parser.add_argument("--r2-out", type=Path, help="New directory for the files to upload to R2 (with --asset-base)")
    parser.add_argument("--assets", type=Path, help="Original assets' public directory (Unlight-Images/public)")
    parser.add_argument("--source-login-wasm", type=Path, required=True, help="Compiled source-login/swf-bitmap.rs")
    parser.add_argument("--news", type=Path, help="An existing original-client news.xml feed")
    parser.add_argument("--client-config", type=Path, help="An original-client config.xml override")
    parser.add_argument("--server-offset", type=int, default=0, help="Offset of the backend's TCP ports")
    parser.add_argument("--match-channel", action="store_true", help="The gateway relays the Match channel")
    parser.add_argument("--raid", action="store_true", help="The gateway relays the four Raid services")
    parser.add_argument("--base-path", type=site_base, default="/", help="Site path of the Pages deployment")
    parser.add_argument("--gateway", type=socket_base, help="Public ws(s):// URL of serve.py --gateway-only")
    parser.add_argument("--asset-base", type=asset_base, help="Public https:// URL of the R2 bucket")
    parser.add_argument("--r2-prefix", type=r2_prefix, action="append",
                        help=f"Site directory served from R2 (default: {', '.join(DEFAULT_R2_PREFIXES)})")
    parser.add_argument("--test-route-probe", action="store_true",
                        help="Test only: the page sends each /api request to preview_static.py before answering it, "
                             "so checkers that hold or fail /api requests work; never deploy this build")
    args = parser.parse_args()
    if bool(args.asset_base) != bool(args.r2_out):
        parser.error("--asset-base and --r2-out go together")
    r2_prefixes = tuple(args.r2_prefix or DEFAULT_R2_PREFIXES) if args.asset_base else ()
    for directory in filter(None, (args.out, args.r2_out)):
        if directory.exists():
            parser.error(f"{directory} already exists")
    try:
        app = serve.create_app(
            None, args.assets.resolve() if args.assets else None, None, 0, args.server_offset, native=True,
            news=args.news, source_login_wasm=args.source_login_wasm, match_channel=args.match_channel, raid=args.raid,
            config_file=args.client_config,
        )
    except ValueError as error:
        parser.error(str(error))

    out = args.out.resolve()
    # The output mirrors the URL space, so a base path is a directory of it and _headers stays at the root.
    site = out / args.base_path.strip("/")
    site.mkdir(parents=True)
    types, tables = asyncio.run(crawl(app, args.assets.resolve() if args.assets else None, site))
    tables |= static_tables(args.server_offset, args.match_channel)
    api = site / "static-api"
    api.mkdir()
    for name, value in tables.items():
        (api / f"{name}.json").write_bytes(table_json(value))

    meta = deploy_meta(args.base_path, args.gateway, args.test_route_probe)
    r2_root = args.r2_out.resolve() if args.r2_out else None
    moved = 0
    for path in sorted(site.rglob("*")):
        if not path.is_file():
            continue
        relative = path.relative_to(site).as_posix()
        if path.suffix in TEXT_SUFFIXES:
            text = rewrite_text(path, path.read_text(encoding="utf-8"), args.base_path, args.asset_base, r2_prefixes, meta)
            path.write_text(text, encoding="utf-8")
        if r2_root and relative.startswith(r2_prefixes):
            target = r2_root / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, target)
            if not path.name.endswith(PAGES_KEPT_SUFFIXES):
                path.unlink()
                moved += 1
    write_pages_config(out, args.base_path, types, args.gateway, args.asset_base)

    files = [path for path in out.rglob("*") if path.is_file()]
    large = [path for path in files if path.stat().st_size > PAGES_MAX_FILE_BYTES]
    if large:
        sys.exit(f"Files over the Pages size limit: {', '.join(map(str, large))}")
    if len(files) > PAGES_MAX_FILES:
        sys.exit(f"{len(files)} files exceed the Pages limit of {PAGES_MAX_FILES}; serve more directories from R2")
    size = sum(path.stat().st_size for path in files)
    print(f"Pages: {len(files)} files, {size / 2**20:.1f} MiB in {out}")
    if r2_root:
        r2_files = [path for path in r2_root.rglob("*") if path.is_file()]
        print(f"R2: {len(r2_files)} files, {sum(p.stat().st_size for p in r2_files) / 2**20:.1f} MiB in {r2_root}"
              f" ({moved} left Pages)")


if __name__ == "__main__":
    main()
