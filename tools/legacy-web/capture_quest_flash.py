#!/usr/bin/env python3
"""Play one Quest battle in the original Flash client under Ruffle and save its stage.

The account is registered through the native client, seeded with `match-3v3-fixture.rb`, given one Quest with
`quest-grant-fixture.rb` and logged in to the original SWF. The given stage clicks open the Quest; afterwards the
script presses OK in every lit phase and saves the stage every few seconds. With `--enemy` the Ruby stack must run
with `run.py --quest-enemy`; `--duel-events '2:turn=15'` on the stack reaches turn 18 quickly.
"""
import argparse
import io
import time
from pathlib import Path
from secrets import token_hex
import os
import subprocess

from PIL import Image
from playwright.sync_api import sync_playwright

import capture_match_3v3 as cm
import capture_match_flash_guest as cf


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4392, help="Native gateway, used to register the account")
    parser.add_argument("--flash-port", type=int, default=4391)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--roster", default="10,20,30")
    parser.add_argument("--map", type=int, required=True)
    parser.add_argument("--quest", type=int, default=0)
    parser.add_argument("--enemy", type=int, default=0, help="CpuCardData ID standing on the battle land")
    parser.add_argument("--click", action="append", default=[], help="X,Y[,WAIT_MS] stage clicks after the lobby opens, or type:TEXT / key:NAME / wait:MS / move:X,Y")
    parser.add_argument("--after", action="append", default=[], help="X,Y[,WAIT_MS] stage clicks after the battle loop, or play,SECONDS for another battle loop, drop:PORT to close that connection, or watch,SECONDS[,GAP_MS] to save frames without clicking, or move:X,Y")
    parser.add_argument("--seconds", type=int, default=600, help="How long the battle loop runs")
    parser.add_argument("--change-move", type=int, default=0,
                        help="On this Move phase (counted from 1), press --change-command before OK, then --change-pick")
    parser.add_argument("--change-command", default="456,322", help="X,Y of the Move panel's change button")
    parser.add_argument("--change-pick", default="476,404", help="X,Y of the chosen card's OK in the change panel")
    parser.add_argument("--interval", type=float, default=4, help="Seconds between saved frames")
    parser.add_argument("--inspect", type=int, default=0,
                        help="From this saved frame on, raise the foe's card at (110,17) and turn it at (110,170) each frame")
    parser.add_argument("--flash-console", action="store_true",
                        help="Save the DEBUG build's log.writeLog lines with timestamps to flash-console.txt")
    parser.add_argument("--weapons", default="", help="Weapon card per party position, e.g. 208 (match-3v3-fixture.rb)")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    args = parser.parse_args()
    server = (args.server / "app/server").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    name, password = "qf" + token_hex(4), token_hex(8)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=args.chromium,
            args=["--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader"],
            ignore_default_args=["--enable-unsafe-swiftshader", "--mute-audio"])
        page = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
        cm.register(page, f"http://127.0.0.1:{args.port}", name, password)
        print(cm.seed(server, name, "任務" + token_hex(2).translate(cm.DIGITS), [int(card) for card in args.roster.split(",")], args.weapons),
              flush=True)
        grant = subprocess.run(
            ["ruby", str(cm.ROOT / "tools/legacy-server/quest-grant-fixture.rb"),
             str(cm.ROOT / "tools/legacy-server/isolated_server.rb"), name, str(args.map),
             *([str(args.quest)] if args.quest else [])],
            cwd=server, env={**os.environ, "UNLIGHT_LEGACY_STAGE": str(server), "TZ": "UTC"},
            check=True, timeout=60, capture_output=True, text=True).stdout.strip().splitlines()[-1]
        print(grant, flush=True)
        if args.enemy:
            avatar_id = int(grant.split(":avatar=>")[1].split(",")[0])
            with (args.server / "quest-enemy.txt").open("a") as enemies:
                enemies.write(f"{avatar_id} {args.enemy}\n")
        if os.environ.get("LOBBY_NOTICES"):
            # Env LOBBY_NOTICES=14,10,... writes those notice rows through the original Avatar#write_notice.
            notices = subprocess.run(
                ["ruby", str(cm.ROOT / "tools/legacy-server/lobby-notice-fixture.rb"),
                 str(cm.ROOT / "tools/legacy-server/isolated_server.rb"), name],
                cwd=server, env={**os.environ, "UNLIGHT_LEGACY_STAGE": str(server), "TZ": "UTC"},
                check=True, timeout=60, capture_output=True, text=True)
            print(notices.stdout.strip().splitlines()[-1], flush=True)
        page.close()
        sink = None
        if args.flash_console:
            console_file = (args.out / "flash-console.txt").open("w", buffering=1)
            sink = lambda ms, level, text: console_file.write(f"{ms / 1000:10.3f} {level} {text}\n")
        flash = cf.flash_page(browser, f"http://127.0.0.1:{args.flash_port}", sink,
                              cf.KEEP_SOCKETS if any(click.startswith("drop:") for click in args.after) else None)
        cf.at(flash, 632, 88)
        flash.keyboard.type(name, delay=60)
        cf.at(flash, 632, 121)
        flash.keyboard.type(password, delay=60)
        cf.at(flash, 614, 154, 35000)
        cf.at(flash, 380, 540, 3000)  # news OK
        flash.screenshot(path=str(args.out / "00-lobby.png"))
        def hover(click, name):
            # move:X,Y rests the pointer on a stage point, e.g. to open a Flex tool tip.
            x, y = (int(value) for value in click[5:].split(","))
            flash.mouse.move(cf.STAGE_X + x, cf.STAGE_Y + y, steps=3)
            flash.wait_for_timeout(3000)
            flash.screenshot(path=str(args.out / name))
            flash.mouse.move(cf.STAGE_X + 770, cf.STAGE_Y + 675, steps=2)
            flash.wait_for_timeout(800)
            print(round(time.monotonic(), 1), "move", name, x, y, flush=True)

        for index, click in enumerate(args.click, 1):
            if click.startswith("move:"):
                hover(click, f"click-{index:02d}.png")
                continue
            if click.startswith(("type:", "key:", "wait:")):
                # type:TEXT inserts text into the focused Flash field; key:NAME presses one key (e.g. key:Enter);
                # wait:MS only waits before the shot.
                kind, value = click.split(":", 1)
                if kind == "wait":
                    flash.wait_for_timeout(int(value) - 3000)
                elif kind == "type":
                    flash.keyboard.insert_text(value)
                else:
                    flash.keyboard.down(value)
                    flash.wait_for_timeout(400)
                    flash.keyboard.up(value)
                flash.wait_for_timeout(3000)
                flash.screenshot(path=str(args.out / f"click-{index:02d}.png"))
                print(round(time.monotonic(), 1), kind, index, value, flush=True)
                continue
            x, y, *wait = (int(value) for value in click.split(","))
            cf.at(flash, x, y, wait[0] if wait else 4000)
            flash.screenshot(path=str(args.out / f"click-{index:02d}.png"))
            print(round(time.monotonic(), 1), "click", index, x, y, flush=True)

        def press(x, y):
            # At Ruffle's two or three frames a second a press and release in one instant is lost: hold each press.
            flash.mouse.move(cf.STAGE_X + x, cf.STAGE_Y + y, steps=2)
            flash.wait_for_timeout(400)
            flash.mouse.down()
            flash.wait_for_timeout(500)
            flash.mouse.up()
            flash.wait_for_timeout(700)

        state = {"shot": 0, "acted": 0.0, "moves": 0, "move_lit": False, "pick_at": 0.0}

        def play(seconds):
            end = time.monotonic() + seconds
            while time.monotonic() < end:
                state["shot"] += 1
                shot = state["shot"]
                flash.screenshot(path=str(args.out / f"battle-{shot:03d}.png"))
                # PhaseArea: the lit pill is purple (Move, x 290), red (attack) or blue (defense) at x 410 or 560, y 66.
                strip = Image.open(io.BytesIO(flash.screenshot(
                    clip={"x": cf.STAGE_X, "y": cf.STAGE_Y + 60, "width": 780, "height": 12}))).convert("RGB")
                lit = [x for x in (290, 410, 560) if max(strip.getpixel((x, 6))) - min(strip.getpixel((x, 6))) > 80]
                moving = 290 in lit
                if moving and not state["move_lit"]:
                    state["moves"] += 1
                state["move_lit"] = moving
                title = Image.open(io.BytesIO(flash.screenshot(
                    clip={"x": cf.STAGE_X + 250, "y": cf.STAGE_Y + 118, "width": 260, "height": 12}))).convert("RGB")
                shade = [sum(title.getdata(band=band)) / (260 * 12) for band in range(3)]
                panel = max(shade) - min(shade) < 8 and 50 < sum(shade) / 3 < 110
                if state["pick_at"] and panel:
                    # The change panel (its grey CHARACTER CHANGE title bar) opens once both Moves are settled.
                    state["pick_at"] = 0.0
                    flash.screenshot(path=str(args.out / "change-panel.png"))
                    press(*(int(value) for value in args.change_pick.split(",")))
                    flash.screenshot(path=str(args.out / "change-picked.png"))
                    print(round(time.monotonic(), 1), "change pick", flush=True)
                if lit and time.monotonic() - state["acted"] > 6:
                    state["acted"] = time.monotonic()
                    if moving and state["moves"] == args.change_move and not state.get("changed"):
                        state["changed"] = True
                        press(*(int(value) for value in args.change_command.split(",")))
                        flash.screenshot(path=str(args.out / "change-command.png"))
                        state["pick_at"] = time.monotonic() + 14
                        print(round(time.monotonic(), 1), "change command", flush=True)
                    press(566, 600)
                    flash.mouse.move(cf.STAGE_X + 620, cf.STAGE_Y + 300)
                if args.inspect and shot >= args.inspect:
                    flash.mouse.move(cf.STAGE_X + 110, cf.STAGE_Y + 17, steps=2)
                    flash.wait_for_timeout(1500)
                    flash.screenshot(path=str(args.out / f"inspect-{shot:03d}-front.png"))
                    press(110, 170)
                    flash.wait_for_timeout(800)
                    flash.screenshot(path=str(args.out / f"inspect-{shot:03d}-back.png"))
                    press(110, 170)
                    flash.mouse.move(cf.STAGE_X + 620, cf.STAGE_Y + 300, steps=2)
                print(round(time.monotonic(), 1), "frame", shot, lit, flush=True)
                flash.wait_for_timeout(int(args.interval * 1000))

        play(args.seconds)
        for index, click in enumerate(args.after, 1):
            if click.startswith("play,"):
                # Another battle on the same Quest: keep pressing OK in each lit phase.
                play(int(click.split(",")[1]))
                continue
            if click.startswith("drop:"):
                # A server or network drop, e.g. drop:12005 for the Quest server in a battle.
                print(round(time.monotonic(), 1), "dropped", cf.drop_socket(flash, int(click[5:])), flush=True)
                continue
            if click.startswith("move:"):
                hover(click, f"after-{index:02d}.png")
                continue
            if click.startswith("watch,"):
                # Save frames without clicking, e.g. through a story scene.
                _, seconds, *gap = click.split(",")
                for frame in range(1, int(float(seconds) * 1000 / int(gap[0] if gap else 1000)) + 1):
                    flash.wait_for_timeout(int(gap[0] if gap else 1000))
                    flash.screenshot(path=str(args.out / f"after-{index:02d}-{frame:03d}.png"))
                print(round(time.monotonic(), 1), "watched", index, flush=True)
                continue
            x, y, *wait = (int(value) for value in click.split(","))
            press(x, y)
            flash.wait_for_timeout(wait[0] if wait else 4000)
            flash.screenshot(path=str(args.out / f"after-{index:02d}.png"))
            print(round(time.monotonic(), 1), "after", index, x, y, flush=True)
        browser.close()


if __name__ == "__main__":
    main()
