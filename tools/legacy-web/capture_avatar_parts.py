#!/usr/bin/env python3
"""Compare every AvatarParts entry between the original Flash lobby and the new client.

Outfit k equips, for each part type, the k-th part of that type (wrapping), so 150 outfits cover all 824 parts.
Run the steps in order against an isolated Ruby work dir and both gateways (native 4392, Flash 4394):

    seed   register one account per outfit (sequentially: the seed fixture cannot run twice at once) and equip it
           straight in the isolated SQLite
    shoot  log each account in to the new client and to Flash, and save both lobby stages
    match  in the new client, re-render each outfit with every random variant of its part movies (they pick a random
           frame on load, see extract_avatar_variants.py), keep the variants closest to the Flash shot, and print the
           share of avatar pixels that still differ by more than 40 levels

Outfits can be split across processes for `shoot` and `match` with --first/--last (separate --out for match results
is not needed: results are merged by outfit number).
"""
import argparse
import collections
import csv
from io import BytesIO
import json
from pathlib import Path
import re
from secrets import token_hex
import sqlite3

from PIL import Image, ImageChops
from playwright.sync_api import expect, sync_playwright

import capture_match_3v3 as cm
import capture_match_flash_guest as cf

ROOT = Path(__file__).resolve().parents[2]
BOX = (540, 290, 715, 660)  # the lobby avatar, inside the 780 x 680 stage
RENDER = """async ([parts, randoms]) => {
  const { renderLobbyAvatar } = await import('/source-login/lobby-avatar.js');
  const native = Math.random;
  const queue = randoms.slice();
  Math.random = () => queue.length ? queue.shift() : native();
  const off = document.createElement('canvas');
  try { await renderLobbyAvatar(off, parts, { arrival: 'none' }); } finally { Math.random = native; }
  const target = document.querySelector('canvas.avatar-portrait');
  const context = target.getContext('2d');
  context.clearRect(0, 0, target.width, target.height);
  context.drawImage(off, 0, 0);
}"""


def outfits(server):
    by_type = collections.defaultdict(list)
    with open(server / "data/csv/ja/AvatarParts.csv", encoding="utf-8-sig", newline="") as rows:
        for row in csv.DictReader(rows):
            by_type[int(row["parts_type"])].append(int(row["id"]))
    count = max(len(ids) for ids in by_type.values())
    return [[ids[k % len(ids)] for _, ids in sorted(by_type.items())] for k in range(count)]


def equip(server, avatar_id, parts):
    with sqlite3.connect(server / "data/game_dev2.db") as db:
        db.execute("delete from part_inventories where avatar_id=?", (avatar_id,))
        db.executemany("insert into part_inventories (avatar_id, avatar_part_id, used, created_at, updated_at) "
                       "values (?, ?, 1, datetime('now'), datetime('now'))", [(avatar_id, part) for part in parts])


def settle_lobby(page):
    """Close the news and any achievement notices until the lobby stays quiet for 4 s."""
    quiet = 0
    while quiet < 4:
        page.wait_for_timeout(1000)
        ok = page.locator("#lobby-news[open] #lobby-news-close, #lobby-achievement-notice[open] #lobby-achievement-notice-ok")
        if ok.count() and ok.first.is_visible():
            ok.first.click()
            quiet = 0
        else:
            quiet += 1
    page.mouse.move(5, 5)
    page.wait_for_timeout(2000)


def native_lobby(browser, origin, name, password):
    page = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
    stage = cm.login(page, origin, name, password)
    expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
    settle_lobby(page)
    return page, stage


def flash_lobby(browser, origin, name, password, path, clicks=()):
    context = browser.new_context(viewport={"width": 900, "height": 760}, service_workers="block")
    page = context.new_page()
    cf.cb.route_original_debug_bridge(page, origin)
    page.goto(origin + "/")
    page.get_by_role("button", name="開始遊戲").click()
    page.wait_for_timeout(22000)
    modal = page.locator("ruffle-player #hardware-acceleration-modal:not(.hidden)")
    if modal.count() and modal.is_visible():
        modal.locator(".close-modal").click()
    cf.at(page, 632, 88)
    page.keyboard.type(name, delay=60)
    cf.at(page, 632, 121)
    page.keyboard.type(password, delay=60)
    cf.at(page, 614, 154, 35000)
    cf.at(page, 380, 540, 3000)  # news OK
    for x, y, wait in clicks:
        cf.at(page, x, y, wait)
    page.mouse.move(5, 5)
    page.wait_for_timeout(6000)
    page.screenshot(path=str(path), clip={"x": cf.STAGE_X, "y": cf.STAGE_Y, "width": 780, "height": 680})
    context.close()


def variant_order(catalogue, variants, parts):
    """The part movies with variants, in the order lobby-avatar.js rolls them."""
    names = []
    for part in sorted(parts, key=lambda id: -catalogue["parts"][str(id)]["type"]):
        for layer in catalogue["parts"][str(part)]["layers"]:
            file = re.search(r"/([A-Za-z0-9_]+_p\d+)\.swf$", layer["path"])
            if layer["availability"] == "present" and file and file[1] in variants and file[1] not in names:
                names.append(file[1])
    return names


def differing(a, b):
    histogram = ImageChops.difference(a, b).convert("L").histogram()
    return sum(histogram[40:]) / sum(histogram) * 100


def match(page, stage, flash, parts, names, variants):
    renders = [0]

    def shoot(choice):
        # Each render needs a list the renderer has not rolled for yet; any order of the same parts draws the same.
        renders[0] += 1
        turn = renders[0] % len(parts)
        order = parts[turn:] + parts[:turn]
        if renders[0] >= len(parts):
            order.reverse()
        randoms = [(choice[name] - variants[name][0] + 0.5) / (variants[name][1] - variants[name][0] + 1) for name in names]
        page.evaluate(RENDER, [order, randoms])
        return Image.open(BytesIO(stage.screenshot())).convert("RGB").crop(BOX)

    choice = {name: variants[name][0] for name in names}
    best = differing(shoot(choice), flash)
    for name in names:
        for frame in range(variants[name][0], variants[name][1] + 1):
            trial = {**choice, name: frame}
            score = differing(shoot(trial), flash)
            if score < best:
                best, choice = score, trial
    return best, choice


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("step", choices=("seed", "shoot", "match"))
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--port", type=int, default=4392)
    parser.add_argument("--flash-port", type=int, default=4394)
    parser.add_argument("--first", type=int, default=0)
    parser.add_argument("--last", type=int, help="Last outfit, inclusive (default: all)")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    args = parser.parse_args()
    server = (args.server / "app/server").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    origin, flash_origin = f"http://127.0.0.1:{args.port}", f"http://127.0.0.1:{args.flash_port}"
    sets = outfits(server)
    last = len(sets) - 1 if args.last is None else args.last
    accounts_path = args.out / "accounts.json"
    accounts = json.loads(accounts_path.read_text()) if accounts_path.exists() else {}
    results_path = args.out / f"match-{args.first}-{last}.json"
    results = json.loads(results_path.read_text()) if results_path.exists() else {}
    catalogue = json.loads((ROOT / "source-login/avatar-catalog.json").read_text())
    variants = json.loads((ROOT / "source-login/avatar-variants.json").read_text())["variants"]
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=args.chromium, args=["--use-gl=angle", "--use-angle=swiftshader"],
            ignore_default_args=["--enable-unsafe-swiftshader"])
        for k in range(args.first, last + 1):
            key = str(k)
            if args.step == "seed":
                if key in accounts:
                    continue
                name, password = "pt" + token_hex(4), token_hex(8)
                page = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
                cm.register(page, origin, name, password)
                page.context.close()
                seeded = cm.seed(server, name, "衣" + token_hex(2).translate(cm.DIGITS), [1])
                avatar_id = int(seeded.split(":avatar=>")[1].split(",")[0])
                equip(server, avatar_id, sets[k])
                accounts[key] = [name, password, avatar_id, sets[k]]
                accounts_path.write_text(json.dumps(accounts))
                print("seeded", k, flush=True)
                continue
            name, password, _, parts = accounts[key]
            if args.step == "shoot":
                page, stage = native_lobby(browser, origin, name, password)
                stage.screenshot(path=str(args.out / f"{k:03d}-new.png"))
                page.context.close()
                flash_lobby(browser, flash_origin, name, password, args.out / f"{k:03d}-flash.png")
                print("shot", k, flush=True)
                continue
            if key in results:
                continue
            flash = Image.open(args.out / f"{k:03d}-flash.png").convert("RGB").crop(BOX)
            page, stage = native_lobby(browser, origin, name, password)
            score, choice = match(page, stage, flash, parts, variant_order(catalogue, variants, parts), variants)
            page.context.close()
            results[key] = {"differing": round(score, 2), "variants": choice}
            results_path.write_text(json.dumps(results, indent=1))
            print(k, results[key], flush=True)
        browser.close()


if __name__ == "__main__":
    main()
