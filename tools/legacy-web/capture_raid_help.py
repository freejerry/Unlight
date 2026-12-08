#!/usr/bin/env python3
"""Send a Raid call for help from one account and save what a second account sees.

Both accounts are registered through the native client and seeded with `match-3v3-fixture.rb`; the sender gets a
vortex from `raid-profound-fixture.rb`. The receiver logs in first (the new client, or the original SWF in Ruffle with
`--flash`) and may open one Lobby view (`--scene`). The sender then opens its vortex's copy panel in the new client
and sends the call; GlobalChat hands it out within 10 s. The receiver's stage is saved every `--interval` seconds and
the banner is pressed once it has come down when `--accept` is given (in Flash at `(300,20)`).
Needs `run.py serve --raid`, a native gateway and, for `--flash`, a Ruffle gateway, both started with `--raid`.
"""
import argparse
import time
from pathlib import Path
from secrets import token_hex

from PIL import Image
from playwright.sync_api import expect, sync_playwright

import capture_match_3v3 as cm
import capture_match_flash_guest as cf
import capture_raid

SCENES = {"raid": "#lobby-raid-open", "deck": "#lobby-deck-open", "shop": "#lobby-shop-open",
          "library": "#lobby-library-open", "item": "#lobby-main-item-open", "option": "#lobby-option-open",
          # The Library with the first unlocked story open (the receiver holds Eberist R1, card 6): StoryClip switches
          # RaidHelpView off while it shows.
          "story": "#lobby-library-open"}
TOUR = {"quest": (464, 240), "shop": (100, 90), "deck": (480, 90), "duel": (272, 240)}
# Lobby buttons of the original stage.
FLASH_SCENES = {"raid": (400, 395)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4392)
    parser.add_argument("--flash-port", type=int, default=4391)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--flash", action="store_true", help="The receiver uses the original SWF")
    parser.add_argument("--scene", choices=sorted(SCENES), help="View the receiver opens before the call is sent")
    parser.add_argument("--tour", default="", help="Views the new-client receiver enters and leaves before the call: "
                        "comma list of quest, shop, deck, duel")
    parser.add_argument("--relogin", action="store_true", help="The new-client receiver reloads the page and logs in again")
    parser.add_argument("--idle", type=int, default=0, help="Seconds the receiver waits in the Lobby before the call")
    parser.add_argument("--profounds", default="4,1,1,1:0", help="Vortex granted to the sender")
    parser.add_argument("--sender-name", help="Avatar name of the sender (Ruffle shows only ASCII in the banner)")
    parser.add_argument("--frames", type=int, default=60)
    parser.add_argument("--interval", type=float, default=0.5)
    parser.add_argument("--accept", action="store_true", help="Press the banner once it is fully shown")
    parser.add_argument("--after", type=int, default=8, help="Frames saved after the banner was pressed, 2 s apart")
    parser.add_argument("--co-duel", type=int, default=0,
                        help="With --accept: the receiver starts the boss duel of the accepted vortex and waits in it while "
                             "the sender plays its own duel on the same vortex for this many seconds; both stages are saved")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    args = parser.parse_args()
    server = (args.server / "app/server").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    origin = f"http://127.0.0.1:{args.port}"
    accounts = [("hs" + token_hex(4), token_hex(8)), ("hr" + token_hex(4), token_hex(8))]
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=args.chromium,
            args=["--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader"],
            ignore_default_args=["--enable-unsafe-swiftshader", "--mute-audio"])
        pages = []
        for index, (name, password) in enumerate(accounts):
            page = browser.new_context(viewport={"width": 780, "height": 680}, device_scale_factor=1).new_page()
            page.on("pageerror", lambda error: print("pageerror", str(error)[:300], flush=True))
            cm.register(page, origin, name, password)
            avatar = ("求援" if index == 0 else "收信") + token_hex(2).translate(cm.DIGITS)
            if index == 0 and args.sender_name:
                avatar = args.sender_name
            print(cm.seed(server, name, avatar, [6] if index and args.scene == "story" else [1]), flush=True)
            pages.append(page)
        print(capture_raid.grant_profounds(server, accounts[0][0], args.profounds.split(",")), flush=True)

        sender, receiver = pages
        name, password = accounts[1]
        if args.flash:
            receiver.close()
            receiver = cf.flash_page(browser, f"http://127.0.0.1:{args.flash_port}")
            # Inserted whole: at Ruffle's few frames a second under load, typed keys can be dropped.
            cf.at(receiver, 632, 88)
            receiver.keyboard.insert_text(name)
            cf.at(receiver, 632, 121)
            receiver.keyboard.insert_text(password)
            cf.at(receiver, 614, 154, 35000)
            cf.at(receiver, 380, 540, 3000)  # news OK
            if args.scene:
                cf.at(receiver, *FLASH_SCENES[args.scene], 12000)
            shoot = lambda path: receiver.screenshot(path=str(path))
        else:
            stage = cm.login(receiver, origin, name, password)
            expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
            cm.close_news(receiver)
            if args.relogin:
                receiver.wait_for_timeout(3000)
                stage = cm.login(receiver, origin, name, password)
                expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
                cm.close_news(receiver)
            box = stage.bounding_box()
            for view in filter(None, args.tour.split(",")):
                # Entrance buttons and the Back button at their stage points.
                receiver.mouse.click(box["x"] + TOUR[view][0], box["y"] + TOUR[view][1])
                receiver.wait_for_timeout(7000)
                for _ in range(2 if view == "duel" else 1):
                    receiver.mouse.click(box["x"] + 736, box["y"] + 16)
                    receiver.wait_for_timeout(4000)
                print("tour", view, stage.get_attribute("data-screen"), flush=True)
            receiver.wait_for_timeout(args.idle * 1000)
            if args.scene:
                receiver.locator(SCENES[args.scene]).click()
                receiver.wait_for_timeout(6000)
                if args.scene == "story":
                    receiver.locator("#lobby-library-tab-story").click()
                    receiver.wait_for_timeout(1500)
                    story = receiver.locator('[data-story-id][data-unlocked="true"]').first
                    story.click()
                    receiver.wait_for_timeout(3000)
                    print("story", story.get_attribute("data-story-id"),
                          receiver.locator("[data-story-state]").count(), flush=True)
            shoot = lambda path: stage.screenshot(path=str(path))
        shoot(args.out / "00-before.png")

        name, password = accounts[0]
        sender_stage = cm.login(sender, origin, name, password)
        expect(sender_stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
        cm.close_news(sender)
        sender.locator("#lobby-raid-open").click()
        expect(sender.locator("#lobby-raid")).to_have_attribute("data-phase", "ready", timeout=cm.TIMEOUT)
        sender.wait_for_timeout(1500)
        for selector in (".raid-vortex-hit >> nth=0", "#lobby-raid-url", "#lobby-raid-copy-help"):
            sender.locator(selector).click()
            sender.wait_for_timeout(1500)
        sender_stage.screenshot(path=str(args.out / "sender-help-panel.png"))
        sender.locator("#lobby-raid-help-yes").click()
        sent = time.monotonic()
        sender.wait_for_timeout(500)
        sender_stage.screenshot(path=str(args.out / "sender-sent.png"))

        banner = None if args.flash else receiver.locator("#raid-help-banner")
        pressed = False
        for index in range(args.frames):
            receiver.wait_for_timeout(int(args.interval * 1000))
            shoot(args.out / f"help-{index:03d}.png")
            if banner is not None:
                shown = banner.count() and banner.is_visible()
                top = banner.bounding_box()["y"] - stage.bounding_box()["y"] if shown else None
                print(round(time.monotonic() - sent, 1), "frame", index, "banner", top,
                      banner.inner_text() if shown else "", flush=True)
                if args.accept and not pressed and shown and top == 0:
                    banner.click()
                    pressed = True
            else:
                print(round(time.monotonic() - sent, 1), "frame", index, flush=True)
                # The panel's grey border reaches y 39 of the stage once it has come down.
                if args.accept and not pressed and Image.open(args.out / f"help-{index:03d}.png").convert("RGB").getpixel(
                        (cf.STAGE_X + 210, cf.STAGE_Y + 39)) == (183, 186, 188):
                    cf.at(receiver, 300, 20, 0)
                    pressed = True
                    print("pressed", flush=True)
        for index in range(args.after if pressed else 0):
            receiver.wait_for_timeout(2000)
            shoot(args.out / f"after-{index:02d}.png")
            if banner is not None:
                print("after", index, stage.get_attribute("data-screen"), receiver.locator("#lobby-raid-count").inner_text()
                      if receiver.locator("#lobby-raid-count").count() else "", flush=True)
        if args.co_duel and pressed:
            # The receiver joins the same boss and only watches; the sender deals the damage.
            if args.flash:
                cf.at(receiver, 30, 51, 4000)  # start
                cf.at(receiver, 406, 374, 25000)  # start OK
            else:
                for selector in ("#lobby-raid-start", "#lobby-raid-start-ok"):
                    receiver.locator(selector).click()
                    receiver.wait_for_timeout(3000)
                receiver.wait_for_timeout(19000)
            shoot(args.out / "co-receiver-start.png")
            for selector in ("#lobby-raid-copy-close", "#lobby-raid-start", "#lobby-raid-start-ok"):
                button = sender.locator(selector)
                if button.count() and button.is_visible():
                    button.click()
                    sender.wait_for_timeout(3000)
            expect(sender.locator("#quest-map-battle")).to_be_visible(timeout=60000)
            frame = [0]

            def tick():
                if time.monotonic() - tick.last < 4:
                    return
                tick.last = time.monotonic()
                frame[0] += 1
                shoot(args.out / f"co-receiver-{frame[0]:03d}.png")
                sender_stage.screenshot(path=str(args.out / f"co-sender-{frame[0]:03d}.png"))
                hp = sender.evaluate("document.querySelector('#quest-battle-opponent-hp')?.textContent ?? ''")
                print(round(time.monotonic() - sent, 1), "co", frame[0], "sender boss", hp, flush=True)
            tick.last = 0.0
            cm.play_to_finish({"host": sender}, args.out, seconds=args.co_duel, aggressive=True, on_tick=tick)
            for _ in range(8):
                sender.wait_for_timeout(4000)
                tick.last = 0.0
                tick()
        browser.close()


if __name__ == "__main__":
    main()
