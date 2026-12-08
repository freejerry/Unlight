#!/usr/bin/env python3
"""Open the original Flash Raid scene in Ruffle for one seeded account and save its stage.

The account is registered through the native client, seeded with `match-3v3-fixture.rb` and logged in to the
original SWF. The lobby's Raid button is pressed and the stage is saved every few seconds, with optional clicks.
Needs `run.py serve --raid` and a Ruffle gateway started with `--raid`.
"""
import argparse
import time
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import sync_playwright

import capture_match_3v3 as cm
import capture_match_flash_guest as cf
import capture_raid


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4392, help="Native gateway, used to register the account")
    parser.add_argument("--flash-port", type=int, default=4391)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--roster", default="1")
    parser.add_argument("--boss-buffs", default="", help="ID:VALUE:TURN,... statuses put on each granted boss")
    parser.add_argument("--damage-logs", default="", help="CHARACTOR:DAMAGE,... earlier damage logged on each granted vortex")
    parser.add_argument("--other-damage", default="", help="NAME:DAMAGE,... damage logged by other avatars on each granted vortex")
    parser.add_argument("--profounds", help="MAP[,COUNT[,DATA_ID]] for raid-profound-fixture.rb before logging in")
    parser.add_argument("--hover", action="append", default=[], help="X,Y stage positions to hover after the scene opens")
    parser.add_argument("--frames", type=int, default=12)
    parser.add_argument("--after-frames", type=int, default=0, help="Frames saved after the clicks, for a boss duel")
    parser.add_argument("--after-interval", type=float, default=4, help="Seconds between those frames")
    parser.add_argument("--click-wait", type=int, default=3000, help="Milliseconds waited after each click")
    parser.add_argument("--say", action="append", default=[], help="Comment typed into the open chat area after the clicks")
    parser.add_argument("--after-say", action="append", default=[], help="Comment typed into the boss duel's chat input before the after frames")
    parser.add_argument("--after-say-wait", type=float, default=12, help="Seconds waited for the duel before --after-say")
    parser.add_argument("--solved", type=int, default=0, help="This many granted vortices are already defeated by the account")
    parser.add_argument("--notices", default="", help="TYPE:BODY|... notices written for the account, %%1 for the first granted vortex")
    parser.add_argument("--defeat-at", default="", help="AFTER_FRAME:NAME:DAMAGE: before that after-frame another "
                        "avatar lands the killing hit and the vortex is finished (Profound#finish)")
    parser.add_argument("--late-damage", help="NAME:DAMAGE,... hits by other avatars logged after the clicks (NAME 0 repairs)")
    parser.add_argument("--after-hover", help="X,Y stage position hovered after those frames, then saved")
    parser.add_argument("--close-in", type=int, help="The granted vortices close this many seconds after the grant")
    parser.add_argument("--click", action="append", default=[], help="X,Y stage clicks after the scene opens")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    parser.add_argument("--flash-console", action="store_true",
                        help="Save the DEBUG build's log.writeLog lines with timestamps to flash-console.txt")
    args = parser.parse_args()
    server = (args.server / "app/server").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    name, password = "rf" + token_hex(4), token_hex(8)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=args.chromium,
            args=["--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader"],
            ignore_default_args=["--enable-unsafe-swiftshader", "--mute-audio"])
        page = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
        cm.register(page, f"http://127.0.0.1:{args.port}", name, password)
        print(cm.seed(server, name, "襲擊" + token_hex(2).translate(cm.DIGITS), [int(card) for card in args.roster.split(",")]),
              flush=True)
        if args.profounds:
            print(capture_raid.grant_profounds(server, name, args.profounds.split(","), args.boss_buffs, args.damage_logs, args.other_damage, args.solved, args.notices, args.close_in), flush=True)
        page.close()
        sink = None
        if args.flash_console:
            console_file = (args.out / "flash-console.txt").open("w", buffering=1)
            sink = lambda ms, level, text: console_file.write(f"{ms / 1000:10.3f} {level} {text}\n")
        flash = cf.flash_page(browser, f"http://127.0.0.1:{args.flash_port}", sink)
        cf.at(flash, 632, 88)
        flash.keyboard.type(name, delay=60)
        cf.at(flash, 632, 121)
        flash.keyboard.type(password, delay=60)
        cf.at(flash, 614, 154, 35000)
        cf.at(flash, 380, 540, 3000)  # news OK
        flash.screenshot(path=str(args.out / "00-lobby.png"))
        cf.at(flash, 400, 395, 4000)  # Raid
        shot = 0
        for index in range(args.frames):
            shot += 1
            flash.screenshot(path=str(args.out / f"raid-{shot:02d}.png"))
            print(round(time.monotonic(), 1), "frame", shot, flush=True)
            flash.wait_for_timeout(4000)
        for hover in args.hover:
            x, y = (int(value) for value in hover.split(","))
            flash.mouse.move(cf.STAGE_X + x, cf.STAGE_Y + y)
            flash.wait_for_timeout(1500)
            shot += 1
            flash.screenshot(path=str(args.out / f"raid-{shot:02d}-hover-{x}-{y}.png"))
        for click in args.click:
            x, y = (int(value) for value in click.split(","))
            cf.at(flash, x, y, args.click_wait)
            shot += 1
            flash.screenshot(path=str(args.out / f"raid-{shot:02d}-click-{x}-{y}.png"))
        for index, comment in enumerate(args.say):
            # RaidCommentInput of the shown Box: the last 22 px of the 363 x 158 area at (1, 498).
            cf.at(flash, 150, 645, 500)
            flash.keyboard.type(comment, delay=60)
            flash.keyboard.press("Enter")
            flash.wait_for_timeout(2500)
            flash.screenshot(path=str(args.out / f"say-{index:02d}.png"))
        if args.late_damage:
            print(capture_raid.late_damage(server, name, args.late_damage), flush=True)
        for comment in args.after_say:
            # RaidDuelChatArea's input: (169, 631) 258 x 20.
            flash.wait_for_timeout(int(args.after_say_wait * 1000))
            cf.at(flash, 290, 641, 500)
            flash.keyboard.type(comment, delay=60)
            flash.keyboard.press("Enter")
        for index in range(args.after_frames):
            if args.defeat_at and index == int(args.defeat_at.split(":", 1)[0]):
                print("defeat", capture_raid.late_damage(server, name, args.defeat_at.split(":", 1)[1], defeat=True),
                      flush=True)
            flash.wait_for_timeout(int(args.after_interval * 1000))
            flash.screenshot(path=str(args.out / f"after-{index:03d}.png"))
            print(round(time.monotonic(), 1), "after", index, flush=True)
        if args.after_hover:
            x, y = (int(value) for value in args.after_hover.split(","))
            flash.mouse.move(cf.STAGE_X + x, cf.STAGE_Y + y)
            flash.wait_for_timeout(1500)
            flash.screenshot(path=str(args.out / f"after-hover-{x}-{y}.png"))
        browser.close()


if __name__ == "__main__":
    main()
