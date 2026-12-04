#!/usr/bin/env python3
"""Use every non-potion ITEM_BASIS effect from the full-page item view against the original Ruby Lobby.

Flash `ItemListPanel` shows Use for every kind-0 item and sends Lobby CS18 for it. The fixture
(`lobby-halls-mutation-fixture.rb main-item-basis`) gives one of each effect: friend, closet, mushroom AP,
AP max, record and BP resets, Gem bags, a deck book, the anniversary coin and #261, which Ruby refuses
without a reply. Each use is checked against the saved avatar and the screen.
"""
import argparse
import json
import os
import sqlite3
import subprocess
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import expect, sync_playwright

import capture_match_3v3 as cm

ROOT = Path(__file__).resolve().parents[2]
NAMES = {25: "白色餅乾", 37: "神秘衣櫃", 38: "特製蘑菇萃取液", 39: "至寶的神藥", 40: "青色淨化之炎",
         41: "紅色淨化之炎", 53: "黃之寶石袋", 85: "牌組之書Lv1", 233: "週年紀念幣", 261: None}


def saved(database, name):
    with sqlite3.connect(f"file:{database}?mode=ro", uri=True) as db:
        row = db.execute("""SELECT a.id, a.energy, a.energy_max, a.friend_max, a.part_inventory_max, a.gems,
                            a.win, a.lose, a.draw, a.point FROM avatars a JOIN players p ON p.id = a.player_id
                            WHERE p.name = ?""", (name,)).fetchone()
        decks = db.execute("SELECT COUNT(*) FROM chara_card_decks WHERE avatar_id = ?", (row[0],)).fetchone()[0]
        items = dict(db.execute("SELECT avatar_item_id, state FROM item_inventories WHERE avatar_id = ?", (row[0],)))
    keys = ("energy", "energyMax", "friendMax", "partMax", "gems", "win", "lose", "draw", "point")
    return {**dict(zip(keys, row[1:])), "decks": decks, "items": items}


# Stage points measured on the new client, which keeps the original 760×680 layout.
POINTS = {"open": (592, 88), "row": (68, 148), "use": (384, 588), "yes": (325, 342), "ok": (390, 369)}


def flash(browser, args, name, password, database, log):
    """Same uses on the original client: ItemListPanel's first tile, Use, Yes, then the Alerter OK."""
    import capture_match_flash_guest as fg
    page = fg.flash_page(browser, f"http://127.0.0.1:{args.flash_port}")
    at = fg.at
    stage = page.locator("#stage")
    at(page, 632, 88)
    page.keyboard.type(name, delay=60)
    at(page, 632, 121)
    page.keyboard.type(password, delay=60)
    at(page, 614, 154, 35000)
    at(page, 380, 540, 4000)  # news OK
    before = saved(database, name)
    log.append({"step": "start", **before})
    at(page, *POINTS["open"], 8000)
    stage.screenshot(path=str(args.out / "00-items.png"))
    for index, item in enumerate(NAMES, 1):
        at(page, *POINTS["row"], 1500)
        at(page, *POINTS["use"], 1500)
        stage.screenshot(path=str(args.out / f"{index:02}-item-{item}-confirm.png"))
        at(page, *POINTS["yes"], 4000)
        stage.screenshot(path=str(args.out / f"{index:02}-item-{item}.png"))
        if NAMES[item]:
            at(page, *POINTS["ok"], 1500)
        log.append({"step": item, **saved(database, name)})
    stage.screenshot(path=str(args.out / "20-after.png"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4390)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    parser.add_argument("--flash-port", type=int,
                        help="Drive the original Unlight.swf in Ruffle on this Flash gateway instead of the new client")
    args = parser.parse_args()
    origin = f"http://127.0.0.1:{args.port}"
    server = (args.server / "app/server").resolve()
    database = server / "data/game_dev2.db"
    args.out.mkdir(parents=True, exist_ok=True)
    name, password = "bi" + token_hex(4), token_hex(8)
    avatar_name = "道具" + token_hex(2).translate(cm.DIGITS)
    log = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium,
                                             args=["--autoplay-policy=no-user-gesture-required"])
        page = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
        cm.register(page, origin, name, password)
        subprocess.run(["ruby", str(ROOT / "tools/legacy-server/lobby-halls-mutation-fixture.rb"),
                        str(ROOT / "tools/legacy-server/isolated_server.rb"), name, "main-item-basis", avatar_name],
                       cwd=server, env={**os.environ, "UNLIGHT_LEGACY_STAGE": str(server), "TZ": "UTC"},
                       check=True, timeout=60)
        if args.flash_port:
            flash(browser, args, name, password, database, log)
            browser.close()
            (args.out / "basis-items.json").write_text(json.dumps(log, ensure_ascii=False, indent=1, default=str))
            print(json.dumps(log[-1], ensure_ascii=False))
            return
        cm.tap_wire(page, origin)
        cm.login(page, origin, name, password)
        cm.close_news(page)
        stage = page.locator("#stage")
        before = saved(database, name)
        log.append({"step": "start", **before})
        page.wait_for_timeout(2500)  # let the Lobby refresh cooldown pass
        frame = stage.bounding_box()

        def centre(locator):
            box = locator.bounding_box()
            return [round(box["x"] - frame["x"] + box["width"] / 2), round(box["y"] - frame["y"] + box["height"] / 2)]

        # Stage coordinates shared with the Flash client, for driving the same steps in Ruffle.
        points = {"open": centre(stage.locator("#lobby-main-item-open"))}
        stage.locator("#lobby-main-item-open").click()
        view = stage.locator("#lobby-main-item-view")
        expect(view).to_have_attribute("data-state", "ready", timeout=cm.TIMEOUT)
        expect(view).to_have_attribute("data-kind", "0")
        page.screenshot(path=str(args.out / "00-items.png"))
        use = view.locator("#lobby-main-item-use")
        alert = stage.locator("#login-alert[open]")
        for index, (item, label) in enumerate(NAMES.items(), 1):
            row = view.locator(f'#lobby-main-item-rows [data-item-id="{item}"]')
            row.click()
            expect(use).to_be_enabled(timeout=cm.TIMEOUT)
            points.setdefault(f"row-{item}", centre(row))
            points.setdefault("use", centre(use))
            use.click()
            expect(view.locator("#lobby-main-item-use-yes")).to_be_visible(timeout=cm.TIMEOUT)
            page.wait_for_timeout(800)
            page.screenshot(path=str(args.out / f"{index:02}-item-{item}-confirm.png"))
            points.setdefault("yes", centre(view.locator("#lobby-main-item-use-yes")))
            view.locator("#lobby-main-item-use-yes").click()
            if label:
                expect(alert).to_be_visible(timeout=cm.TIMEOUT)
                expect(stage.locator("#login-alert-message")).to_have_text(f"使用了{label}")
                page.wait_for_timeout(800)
                page.screenshot(path=str(args.out / f"{index:02}-item-{item}.png"))
                points.setdefault("ok", centre(stage.locator("#login-alert-ok")))
                stage.locator("#login-alert-ok").click()
                expect(alert).to_have_count(0)
            else:
                expect(view).to_have_attribute("data-use-state", "idle", timeout=cm.TIMEOUT)
                expect(alert).to_have_count(0)
                expect(row).to_have_attribute("data-count", "1")
                page.screenshot(path=str(args.out / f"{index:02}-item-{item}-refused.png"))
            page.wait_for_timeout(2500)
            after = saved(database, name)
            log.append({"step": item, **after})
        final = log[-1]
        expected = {"energy": 4 + 50, "energyMax": 6, "friendMax": before["friendMax"] + 1,
                    "partMax": before["partMax"] + 5, "gems": before["gems"] + 500 + 4,
                    "win": 0, "lose": 0, "draw": 0, "decks": before["decks"] + 1}
        mismatched = {key: (final[key], value) for key, value in expected.items() if final[key] != value}
        assert not mismatched, mismatched
        assert final["items"][261] == 0 and all(final["items"][item] == 2 for item in NAMES if item != 261), final["items"]
        screen = {
            "energy": view.locator("#lobby-main-item-energy").inner_text(),
            "wire": page.evaluate("(globalThis.__wire ?? []).filter(f => f.dir === 'CS').length"),
        }
        log.append({"step": "screen", **screen})
        points["back"] = centre(stage.locator("#lobby-main-item-back")) if stage.locator("#lobby-main-item-back").count() else None
        (args.out / "stage-points.json").write_text(json.dumps(points, indent=1))
        stage.locator("#lobby-main-item-back").click() if stage.locator("#lobby-main-item-back").count() else None
        page.wait_for_timeout(2000)
        page.screenshot(path=str(args.out / "20-lobby-after.png"))
        browser.close()
    (args.out / "basis-items.json").write_text(json.dumps(log, ensure_ascii=False, indent=1, default=str))
    print(json.dumps(log[-1], ensure_ascii=False))
    print("Every non-potion basis item used through Lobby CS18 matched the original Ruby save.")


if __name__ == "__main__":
    main()
