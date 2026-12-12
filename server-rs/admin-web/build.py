#!/usr/bin/env python3
"""Build the admin console's static site for Cloudflare Pages (see README.md).

The pages reuse the game's own art. Images are loaded from the game's Pages site (`--asset-base`),
so nothing large is copied; the two art catalogues the pages need are read from the frontend
branch at a pinned commit and reduced to `game/catalog.json` (item and part icons, card
illustrations), because the game's site does not allow cross-origin `fetch`.

    python3 -B admin-web/build.py --out /tmp/unlight-admin --asset-base https://unlight-bmm.pages.dev/

`--frontend-git DIR` reads the catalogues from a local clone instead of GitHub.
"""

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
# The frontend commit whose art the deployed game site serves (codex/unlight-source-login).
FRONTEND_REV = "b9308a91ea01e8c2793a9c6066213b31c9fa8bd5"
CATALOGUES = {
    "source-login/item-inventory-art/index.json": "df00cb48f1e5d7ee443badc15700feadd57ea830",
    "source-login/card-art/index.json": "842d6f9b7a315132d265b0a94fea8f431d778763",
}


def git_blob_sha(data: bytes) -> str:
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def read_catalogue(path: str, frontend_git: str | None, rev: str) -> dict:
    if frontend_git:
        data = subprocess.run(["git", "-C", frontend_git, "show", f"{rev}:{path}"], check=True, capture_output=True).stdout
    else:
        url = f"https://raw.githubusercontent.com/freejerry/Unlight/{rev}/{path}"
        with urllib.request.urlopen(url, timeout=60) as r:
            data = r.read()
    if rev == FRONTEND_REV and git_blob_sha(data) != CATALOGUES[path]:
        sys.exit(f"{path}: content differs from the pinned commit")
    return json.loads(data)


def icon(entry: dict) -> dict | None:
    i = entry.get("icon")
    if not i or not i.get("url"):
        return None
    out = {"u": i["url"].lstrip("/")}
    if "atlas" in i:
        a = i["atlas"]
        out["a"] = [a["x"], a["y"], a["width"], a["height"], a["sheetWidth"], a["sheetHeight"]]
    return out


def catalogue(frontend_git: str | None, rev: str) -> dict:
    items = read_catalogue("source-login/item-inventory-art/index.json", frontend_git, rev)
    cards = read_catalogue("source-login/card-art/index.json", frontend_git, rev)
    out = {"items": {}, "parts": {}, "cards": {}, "cardFrames": {}, "license": cards.get("assetLicense", ""),
           "repository": cards.get("assetRepository", ""), "revision": cards.get("assetRevision", "")}
    for kind in ("items", "parts"):
        for key, entry in items.get(kind, {}).items():
            ic = icon(entry)
            out[kind][key] = {"n": entry.get("name", ""), **({"i": ic} if ic else {})}
    for key, file in cards.get("illustrations", {}).items():
        out["cards"][key] = "source-login/card-art/" + file
    for key, file in cards.get("base", {}).items():
        out["cardFrames"][key] = "source-login/card-art/" + file
    return out


def headers() -> str:
    csp = "; ".join((
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self' data: {assets}",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "form-action 'self'",
    ))
    return csp


# The static news file the game site serves when the console has published none (deploy branch
# claude/project-thread-tcn4zd), shown in the news editor as the starting point.
GAME_SITE_REV = "6e546b94ed06cb58790eb6f526f137047c7843e6"
GAME_NEWS = ("public/news.xml", "c5e6f71e7243666b93c3aa86a666e44f6445ff84")


def game_news(frontend_git: str | None) -> bytes:
    path, sha = GAME_NEWS
    if frontend_git:
        data = subprocess.run(["git", "-C", frontend_git, "show", f"{GAME_SITE_REV}:{path}"], check=True,
                              capture_output=True).stdout
    else:
        url = f"https://raw.githubusercontent.com/freejerry/Unlight/{GAME_SITE_REV}/{path}"
        with urllib.request.urlopen(url, timeout=60) as r:
            data = r.read()
    if git_blob_sha(data) != sha:
        sys.exit(f"{path}: content differs from the pinned game site commit")
    return data


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--asset-base", required=True, help="the game's site, e.g. https://unlight-bmm.pages.dev/")
    ap.add_argument("--frontend-git", help="a local clone of the repository to read the catalogues from")
    ap.add_argument("--frontend-rev", default=FRONTEND_REV)
    a = ap.parse_args()
    base = a.asset_base if a.asset_base.endswith("/") else a.asset_base + "/"
    out = Path(a.out)
    if out.exists():
        shutil.rmtree(out)
    shutil.copytree(HERE / "public", out)
    (out / "game").mkdir(exist_ok=True)
    (out / "game" / "catalog.json").write_text(json.dumps(catalogue(a.frontend_git, a.frontend_rev), ensure_ascii=False,
                                                           separators=(",", ":")), encoding="utf-8")
    (out / "game" / "news.xml").write_bytes(game_news(a.frontend_git))
    (out / "config.js").write_text(f"window.ADMIN_CONFIG = {json.dumps({'assetBase': base})};\n", encoding="utf-8")
    origin = "/".join(base.split("/")[:3])
    (out / "_headers").write_text(
        "/*\n"
        f"  Content-Security-Policy: {headers().format(assets=origin)}\n"
        "  X-Content-Type-Options: nosniff\n"
        "  Referrer-Policy: no-referrer\n"
        "  X-Robots-Tag: noindex, nofollow\n"
        "  Cache-Control: no-store\n",
        encoding="utf-8",
    )
    print(f"built {out} (assets from {base})")


if __name__ == "__main__":
    main()
