#!/usr/bin/env python3
"""Equip, remove and drop avatar parts from the full-page item view against the original Ruby Lobby.

`lobby-halls-mutation-fixture.rb main-item-parts` gives the black blouse #69, the eye patch #83 and the
30-day Witch earring #63 with one part over capacity. The steps follow BodyListPanel: Use while over
capacity only warns, Drop asks first and sends cs_part_drop, Use and Remove send cs_set_avatar_part, and a
timed part asks before its clock starts. Each step is checked against the saved part inventory.
With --flash-port the same steps run on the original Unlight.swf in Ruffle at the measured stage points.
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
# (step, outer tab, inner tab index, part, action)
STEPS = [
    ("full", "clothes", 0, 69, "use"),
    ("drop", "accessories", 2, 83, "drop"),
    ("equip", "clothes", 0, 69, "use"),
    ("remove", "clothes", 0, 69, "remove"),
    ("timed", "accessories", 2, 63, "use"),
]


def saved(database, name):
    with sqlite3.connect(f"file:{database}?mode=ro", uri=True) as db:
        avatar_id, capacity = db.execute("""SELECT a.id, a.part_inventory_max FROM avatars a
                                             JOIN players p ON p.id = a.player_id WHERE p.name = ?""", (name,)).fetchone()
        rows = db.execute("""SELECT avatar_part_id, used, end_at IS NOT NULL FROM part_inventories
                             WHERE avatar_id = ? ORDER BY id""", (avatar_id,)).fetchall()
    return {"capacity": capacity, "parts": [list(row) for row in rows]}


def native(page, args, name, password, database, log, points):
    origin = f"http://127.0.0.1:{args.port}"
    cm.login(page, origin, name, password)
    cm.close_news(page)
    stage = page.locator("#stage")
    page.wait_for_timeout(2500)
    frame = stage.bounding_box()

    def centre(locator):
        box = locator.bounding_box()
        return [round(box["x"] - frame["x"] + box["width"] / 2), round(box["y"] - frame["y"] + box["height"] / 2)]

    points["open"] = centre(stage.locator("#lobby-main-item-open"))
    stage.locator("#lobby-main-item-open").click()
    view = stage.locator("#lobby-main-item-view")
    expect(view).to_have_attribute("data-state", "ready", timeout=cm.TIMEOUT)
    log.append({"step": "start", **saved(database, name)})
    alert = stage.locator("#login-alert[open]")
    confirm = stage.locator("#lobby-friend-confirm[open]")
    for index, (step, outer, inner, part, action) in enumerate(STEPS, 1):
        for key, locator in ((f"tab-{outer}", view.locator(f"#lobby-main-item-tab-{outer}")),
                             (f"inner-{inner}", view.locator(f"#lobby-main-item-inner-tab-{inner}"))):
            points.setdefault(key, centre(locator))
            if locator.get_attribute("aria-pressed") != "true":
                locator.click()
        tile = view.locator(f'#lobby-main-item-rows [data-group-id="{part}"]')
        points[f"part-{part}"] = centre(tile)
        tile.click()
        button = view.locator(f"#lobby-main-item-{action}")
        expect(button).to_be_enabled(timeout=cm.TIMEOUT)
        points.setdefault(action, centre(button))
        button.click()
        if step == "full":
            expect(alert).to_have_attribute("data-kind", "lobby-main-item-part-full")
            page.screenshot(path=str(args.out / f"{index:02}-{step}.png"))
            points["alert-ok"] = centre(stage.locator("#login-alert-ok"))
            stage.locator("#login-alert-ok").click()
        else:
            if step in ("drop", "timed"):
                expect(confirm).to_be_visible()
                page.screenshot(path=str(args.out / f"{index:02}-{step}-confirm.png"))
                points.setdefault("confirm-yes", centre(stage.locator("#lobby-friend-confirm-yes")))
                stage.locator("#lobby-friend-confirm-yes").click()
            expected = {"drop": "vanished", "equip": "equipped", "remove": "removed", "timed": "equipped"}[step]
            expect(view).to_have_attribute("data-part-state", expected, timeout=cm.TIMEOUT)
            page.wait_for_timeout(1200)
            page.screenshot(path=str(args.out / f"{index:02}-{step}.png"))
        log.append({"step": step, **saved(database, name)})
    # AvatarStateScene: the earring's shorter AP recovery shows its icon beside the avatar, with a caption on roll-over.
    icon = stage.locator('.avatar-state-icon[data-type="2"] > img')
    expect(icon).to_be_visible(timeout=cm.TIMEOUT)
    box = icon.bounding_box()
    assert [round(box["x"] - frame["x"]), round(box["y"] - frame["y"])] == [706, 330], box
    icon.hover()
    label = stage.locator('.avatar-state-icon[data-type="2"] .avatar-state-label')
    expect(label).to_have_text("縮短AP回復時間10分鐘")
    page.wait_for_timeout(400)
    page.screenshot(path=str(args.out / "06-state-caption.png"))


def flash(browser, args, name, password, database, log, points):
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
    at(page, *points["open"], 8000)
    log.append({"step": "start", **saved(database, name)})
    for index, (step, outer, inner, part, action) in enumerate(STEPS, 1):
        at(page, *points[f"tab-{outer}"], 1500)
        at(page, *points[f"inner-{inner}"], 1500)
        at(page, *points[f"part-{part}"], 1500)
        at(page, *points[action], 2500)
        stage.screenshot(path=str(args.out / f"{index:02}-{step}{'-confirm' if step in ('drop', 'timed') else ''}.png"))
        if step == "full":
            at(page, 390, 369, 1500)  # Flash keeps the Alerter at its fixed size, so OK sits higher
        elif step in ("drop", "timed"):
            at(page, *points["confirm-yes"], 3000)
            stage.screenshot(path=str(args.out / f"{index:02}-{step}.png"))
        else:
            page.wait_for_timeout(1500)
            stage.screenshot(path=str(args.out / f"{index:02}-{step}.png"))
        log.append({"step": step, **saved(database, name)})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4390)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    parser.add_argument("--flash-port", type=int, help="Also run the original client in Ruffle on this gateway")
    parser.add_argument("--points", type=Path, help="Stage points saved by a native run, for --flash-port")
    args = parser.parse_args()
    server = (args.server / "app/server").resolve()
    database = server / "data/game_dev2.db"
    args.out.mkdir(parents=True, exist_ok=True)
    name, password = "bp" + token_hex(4), token_hex(8)
    avatar_name = "配件" + token_hex(2).translate(cm.DIGITS)
    log, points = [], json.loads(args.points.read_text()) if args.points else {}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=args.chromium,
            args=["--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader"],
            ignore_default_args=["--enable-unsafe-swiftshader", "--mute-audio"])
        page = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
        cm.register(page, f"http://127.0.0.1:{args.port}", name, password)
        subprocess.run(["ruby", str(ROOT / "tools/legacy-server/lobby-halls-mutation-fixture.rb"),
                        str(ROOT / "tools/legacy-server/isolated_server.rb"), name, "main-item-parts", avatar_name],
                       cwd=server, env={**os.environ, "UNLIGHT_LEGACY_STAGE": str(server), "TZ": "UTC"},
                       check=True, timeout=60, capture_output=True)
        if args.flash_port:
            flash(browser, args, name, password, database, log, points)
        else:
            native(page, args, name, password, database, log, points)
            (args.out / "stage-points.json").write_text(json.dumps(points, indent=1))
        browser.close()
    (args.out / "parts.json").write_text(json.dumps(log, ensure_ascii=False, indent=1))
    for entry in log:
        print(json.dumps(entry, ensure_ascii=False))


if __name__ == "__main__":
    main()
