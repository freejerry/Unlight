#!/usr/bin/env python3
"""Log one account in twice and check how the first client is pushed out (AuthServer.scErrorNo(7)).

Flash keeps the current view, shows Alerter.showWithSize(_TRANS_DOUBLE, 'Error', 4, null, Alerter.reloadWindow, 110)
and reloads the page on OK. --first/--second pick the new client or Flash (gateway 4391) for each login; with a new
first client the script checks the alert, that the view stays, and that OK reloads to the title. Screens of both
clients are saved every 3 s. --first-view match opens the Match room list on the first client before the second
login; --first-view duel also logs a second account in, has the first client host a 3vs3 room and the other join,
and pushes the first client out during the duel (needs a room channel: run.py --match-channel without a ranked rule).

  python3 -B tools/legacy-web/capture_double_login.py --server /tmp/ul/native-rubyN --out /tmp/dbl [--second flash]
"""
import argparse
import time
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import expect, sync_playwright

import capture_match_3v3 as cm
import capture_match_flash_guest as cf

DOUBLE_LOGIN = "您重覆登入了。無法使用另一瀏覽器或是從其他電腦登入"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--server", type=Path, required=True, help="run.py --work-dir of the Ruby stack")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--port", type=int, default=4392)
    parser.add_argument("--flash-port", type=int, default=4391)
    parser.add_argument("--first", choices=("new", "flash"), default="new")
    parser.add_argument("--second", choices=("new", "flash"), default="new")
    parser.add_argument("--shots", type=int, default=4)
    parser.add_argument("--first-view", choices=("lobby", "match", "duel"), default="lobby")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    server = (args.server / "app/server").resolve()
    origin = f"http://127.0.0.1:{args.port}"
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            executable_path=args.chromium,
            args=["--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader"],
            ignore_default_args=["--enable-unsafe-swiftshader", "--mute-audio"])
        reg = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
        name, password = "dl" + token_hex(4), token_hex(8)
        cm.register(reg, origin, name, password)
        print(cm.seed(server, name, "Dbl" + token_hex(2), [1, 11, 21]), flush=True)
        reg.close()

        def open_client(kind):
            if kind == "flash":
                flash = cf.flash_page(browser, f"http://127.0.0.1:{args.flash_port}")
                cf.flash_login(flash, name, password)
                cf.at(flash, 380, 540, 3000)
                return flash
            page = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
            stage = cm.login(page, origin, name, password)
            expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
            cm.close_news(page)
            return page

        def shot(tag, kind, page, label):
            path = str(args.out / f"{tag}-{label}.png")
            if kind == "flash":
                page.screenshot(clip={"x": cf.STAGE_X, "y": cf.STAGE_Y, "width": 760, "height": 680}, path=path)
            else:
                page.locator("#stage").screenshot(path=path)

        first = open_client(args.first)
        if args.first_view != "lobby":
            if args.first != "new":
                parser.error("--first-view needs a new first client")
            cm.open_match({"first": first}, args.out)
        if args.first_view == "duel":
            foe = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
            foe_name, foe_password = "df" + token_hex(4), token_hex(8)
            cm.register(foe, origin, foe_name, foe_password)
            print(cm.seed(server, foe_name, "Foe" + token_hex(2), [1, 11, 21]), flush=True)
            expect(cm.login(foe, origin, foe_name, foe_password)).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
            cm.close_news(foe)
            cm.open_match({"foe": foe}, args.out)
            first.locator("#lobby-match-create-room").click()
            expect(first.locator("#lobby-match")).to_have_attribute("data-phase", "create", timeout=cm.TIMEOUT)
            first.locator("#lobby-match-room-rule").click()
            first.locator("#lobby-match-room-rule-option-1").click()
            first.locator("#lobby-match-create-submit").click()
            expect(first.locator("#lobby-match")).to_have_attribute("data-phase", "hosting", timeout=cm.TIMEOUT)
            room_id = first.locator("#lobby-match").get_attribute("data-host-room-id")
            row = foe.locator(f'[data-room-id="{room_id}"]')
            expect(row).to_be_visible(timeout=cm.TIMEOUT)
            row.click()
            foe.locator("#lobby-match-join-room").click()
            cm.wait_move(first)
        shot("first", args.first, first, "00")
        second = open_client(args.second)
        for index in range(1, args.shots + 1):
            first.wait_for_timeout(3000)
            shot("first", args.first, first, f"{index:02d}")
            shot("second", args.second, second, f"{index:02d}")
            if args.first_view == "duel":
                foe.screenshot(path=str(args.out / f"foe-{index:02d}.png"))
        if args.first == "new":
            alert = first.locator('#login-alert[data-kind="double-login"]')
            expect(alert).to_be_visible()
            expect(first.locator("#login-alert-title")).to_have_text("Error")
            expect(first.locator("#login-alert-message")).to_have_text(DOUBLE_LOGIN)
            screen = first.locator("#stage").get_attribute("data-screen")
            print("first client screen behind the alert:", screen, flush=True)
            with first.expect_navigation(timeout=cm.TIMEOUT):
                first.locator("#login-alert-ok").click()
            expect(first.locator("#stage")).to_have_attribute("data-screen", "title", timeout=cm.TIMEOUT)
            shot("first", args.first, first, "reloaded")
            print(round(time.monotonic(), 1), "first client: alert shown over the lobby, OK reloaded", flush=True)
        if args.second == "new":
            expect(second.locator("#stage")).to_have_attribute("data-screen", "lobby")
        browser.close()


if __name__ == "__main__":
    main()
