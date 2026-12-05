#!/usr/bin/env python3
"""Compare the Quest world map for every exploration flag between Flash and the new client.

Reuses the accounts `capture_avatar_parts.py seed` made. For each flag in --flags it sets `avatars.quest_flag` (and
`quest_clear_num`, `--clears`) on the next account in the isolated SQLite, opens Quest from the lobby in both clients
and prints the share of stage pixels that differ by more than 40 levels (the Flash debug text in the top-left corner
and the avatar HUD are left out).
"""
import argparse
from io import BytesIO
import json
from pathlib import Path
import sqlite3

from PIL import Image, ImageChops
from playwright.sync_api import expect, sync_playwright

from capture_avatar_parts import flash_lobby, native_lobby
import capture_match_3v3 as cm

BOX = (0, 60, 780, 560)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--accounts", type=Path, required=True, help="accounts.json from capture_avatar_parts.py seed")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--flags", default="0-35", help="FIRST-LAST quest_flag values")
    parser.add_argument("--clears", type=int, default=0)
    parser.add_argument("--account-offset", type=int, default=0, help="First account to use")
    parser.add_argument("--port", type=int, default=4392)
    parser.add_argument("--flash-port", type=int, default=4394)
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    args = parser.parse_args()
    database = (args.server / "app/server/data/game_dev2.db").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    first, last = (int(value) for value in args.flags.split("-"))
    accounts = list(json.loads(args.accounts.read_text()).values())
    results_path = args.out / f"world-{first}-{last}.json"
    results = json.loads(results_path.read_text()) if results_path.exists() else {}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=args.chromium, args=["--use-gl=angle", "--use-angle=swiftshader"],
            ignore_default_args=["--enable-unsafe-swiftshader"])
        for flag in range(first, last + 1):
            if str(flag) in results:
                continue
            name, password, avatar_id, _ = accounts[args.account_offset + flag - first]
            with sqlite3.connect(database) as db:
                db.execute("update avatars set quest_flag=?, quest_clear_num=? where id=?", (flag, args.clears, avatar_id))
            page, stage = native_lobby(browser, f"http://127.0.0.1:{args.port}", name, password)
            page.locator("#lobby-quest-load").click()
            expect(page.locator("#quest-map-view")).to_have_attribute("data-state", "ready", timeout=cm.TIMEOUT)
            page.mouse.move(5, 5)
            page.wait_for_timeout(6000)
            native = Image.open(BytesIO(stage.screenshot())).convert("RGB")
            native.save(args.out / f"{flag:02d}-new.png")
            page.context.close()
            flash_lobby(browser, f"http://127.0.0.1:{args.flash_port}", name, password, args.out / f"{flag:02d}-flash.png",
                        clicks=[(462, 240, 10000)])
            flash = Image.open(args.out / f"{flag:02d}-flash.png").convert("RGB")
            histogram = ImageChops.difference(flash.crop(BOX), native.crop(BOX)).convert("L").histogram()
            results[str(flag)] = round(sum(histogram[40:]) / sum(histogram) * 100, 2)
            results_path.write_text(json.dumps(results, indent=1))
            print(flag, results[str(flag)], flush=True)
        browser.close()


if __name__ == "__main__":
    main()
