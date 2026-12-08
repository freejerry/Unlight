#!/usr/bin/env python3
"""Drop one Raid connection while the Raid scene is open, in Flash or in the new client, and save the stage.

Both clients reach the isolated Ruby servers through the gateway's `/socket/PORT` WebSockets. An init script keeps
every WebSocket the page opens, and after the scene is ready the one to `--port-to-drop` (12050 Raid, 12070 RaidRank,
12090 RaidChat, 12100 RaidData) is closed, as a server or network drop would. Frames are saved for `--watch` seconds
and the sockets still open are printed. Needs `run.py serve --raid` and gateways started with `--raid`.
"""
import argparse
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import expect, sync_playwright

import capture_match_3v3 as cm
import capture_match_flash_guest as cf
import capture_raid

KEEP_SOCKETS = """(() => {
  const Native = window.WebSocket;
  window.__sockets = [];
  window.WebSocket = class extends Native {
    constructor(...args) { super(...args); window.__sockets.push(this); }
  };
})();"""
OPEN_SOCKETS = "window.__sockets.filter(s => s.readyState === 1).map(s => new URL(s.url).pathname)"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4392, help="Native gateway, also used to register the account")
    parser.add_argument("--flash-port", type=int, help="Flash gateway: drive Flash instead of the new client")
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--profounds", default="1,1,1,1:0")
    parser.add_argument("--port-to-drop", type=int, default=12100)
    parser.add_argument("--watch", type=float, default=20)
    parser.add_argument("--scene", choices=("raid", "lobby", "match", "quest"), default="raid",
                        help="lobby: drop the connection on the Lobby instead (12001 Auth, 12002 Lobby, 12003 Data, "
                             "12020 GlobalChat); match: in the room list of channel 1 (12016 Match, 12004 Game, "
                             "12010 Chat, 12080 Watch); quest: on the Quest map (12005 Quest)")
    parser.add_argument("--duel", action="store_true",
                        help="raid: open the first vortex, start its boss duel and drop the connection 25 s into it")
    parser.add_argument("--then-click", action="append", default=[],
                        help="X,Y stage clicks after the watch (Flash), or a CSS selector (new client)")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    args = parser.parse_args()
    server = (args.server / "app/server").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    origin = f"http://127.0.0.1:{args.port}"
    name, password = "rd" + token_hex(4), token_hex(8)
    with sync_playwright() as playwright:
        flash = args.flash_port is not None
        browser = playwright.chromium.launch(
            executable_path=args.chromium,
            args=["--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader"] if flash else [],
            ignore_default_args=["--enable-unsafe-swiftshader", "--mute-audio"] if flash else None)
        page = browser.new_context(viewport={"width": 780, "height": 680}, device_scale_factor=1).new_page()
        cm.register(page, origin, name, password)
        print(cm.seed(server, name, "斷線" + token_hex(2).translate(cm.DIGITS), [1]), flush=True)
        print(capture_raid.grant_profounds(server, name, args.profounds.split(",")), flush=True)
        if flash:
            page.close()
            context = browser.new_context(viewport={"width": 900, "height": 760}, service_workers="block")
            context.add_init_script(KEEP_SOCKETS)
            page = context.new_page()
            cf.cb.route_original_debug_bridge(page, f"http://127.0.0.1:{args.flash_port}")
            page.goto(f"http://127.0.0.1:{args.flash_port}/")
            page.get_by_role("button", name="開始遊戲").click()
            page.wait_for_timeout(25000)
            modal = page.locator("ruffle-player #hardware-acceleration-modal:not(.hidden)")
            if modal.is_visible():
                modal.locator(".close-modal").click()
            cf.at(page, 632, 88)
            page.keyboard.type(name, delay=60)
            cf.at(page, 632, 121)
            page.keyboard.type(password, delay=60)
            cf.at(page, 614, 154, 35000)
            cf.at(page, 380, 540, 3000)  # news OK
            if args.scene == "raid":
                cf.at(page, 400, 395, 12000)  # Raid
                if args.duel:
                    cf.at(page, 442, 165, 4000)  # vortex
                    cf.at(page, 30, 51, 4000)  # start
                    cf.at(page, 406, 374, 25000)  # start OK
            elif args.scene == "match":
                cf.at(page, 272, 250, 20000)  # DUEL
                cf.at(page, 95, 78, 15000)  # first channel
            elif args.scene == "quest":
                cf.at(page, 465, 230, 20000)  # QUEST
            shoot = lambda path: page.screenshot(path=path, clip={"x": cf.STAGE_X, "y": cf.STAGE_Y, "width": 780, "height": 680})
        else:
            page.add_init_script(KEEP_SOCKETS)
            page.reload()
            stage = cm.login(page, origin, name, password)
            expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
            cm.close_news(page)
            if args.scene == "raid":
                capture_raid.open_raid_entry(page)
                expect(page.locator("#lobby-raid")).to_have_attribute("data-phase", "ready", timeout=cm.TIMEOUT)
                if args.duel:
                    for step in ("vortex", "start", "start-ok"):
                        page.locator(capture_raid.STEPS[step]).click()
                        page.wait_for_timeout(3000)
                    page.wait_for_timeout(19000)
            elif args.scene == "match":
                cm.open_match({"drop": page}, args.out)
            elif args.scene == "quest":
                page.locator("#lobby-quest-load").click()
                expect(page.locator("#quest-map-view")).to_have_attribute("data-state", "ready", timeout=cm.TIMEOUT)
            page.wait_for_timeout(3000)
            shoot = lambda path: stage.screenshot(path=path)
        shoot(str(args.out / "00-ready.png"))
        print("open before", page.evaluate(OPEN_SOCKETS), flush=True)
        dropped = page.evaluate(f"""() => {{ const hit = window.__sockets.filter(s => s.readyState === 1
            && new URL(s.url).pathname.endsWith('/{args.port_to_drop}')); hit.forEach(s => s.close()); return hit.length; }}""")
        print("dropped", dropped, flush=True)
        for index in range(int(args.watch / 2)):
            page.wait_for_timeout(2000)
            shoot(str(args.out / f"{index + 1:02d}-after.png"))
            if index % 3 == 0:
                print("t", (index + 1) * 2, "open", page.evaluate(OPEN_SOCKETS), flush=True)
        for index, click in enumerate(args.then_click):
            if flash:
                x, y = (int(value) for value in click.split(","))
                cf.at(page, x, y, 3000)
            else:
                page.locator(click).click()
                page.wait_for_timeout(3000)
            shoot(str(args.out / f"click-{index:02d}.png"))
            print("click", click, "open", page.evaluate(OPEN_SOCKETS), flush=True)
        browser.close()


if __name__ == "__main__":
    main()
