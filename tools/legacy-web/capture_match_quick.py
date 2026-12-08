#!/usr/bin/env python3
"""Quick match on a ranked channel, in the new client or in the original Flash client.

The Ruby stack needs a quick match channel: run.py --match-channel --match-channel-rule 4, with
--match-channel-cpu 2 for the CPU fallback (a player left waiting 60 to 120 s meets a CPU room).

Scenarios: cancel (press, wait, Cancel), onecard (a one-card deck is refused), pvp (two accounts are
paired after about 15 s; new client only), cpu (one account waits for the CPU room) and mixed (a new-client
account and a Flash account press quick match together, play the paired duel to its result and save both screens;
end it early with the stack's --duel-events, e.g. '1:damage=0/99;2:damage=0/99;3:damage=0/99').
"""
import argparse
import time
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import expect, sync_playwright

import capture_match_3v3 as cm
import capture_match_flash_guest as cf

QUICK = (284, 434)  # MatchBG.quick, 135x32 at (217,418)
CANCEL = (390, 359)  # WaitingPanel's Cancel button


def account(page, origin, server, roster):
    name, password = "qm" + token_hex(4), token_hex(8)
    cm.register(page, origin, name, password)
    print(cm.seed(server, name, "Quick" + token_hex(2), roster), flush=True)
    return name, password


def run_new(browser, args, server, roster):
    origin = f"http://127.0.0.1:{args.port}"
    pages = []
    for index in range(2 if args.scenario == "pvp" else 1):
        page = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
        page.on("pageerror", lambda error, index=index: print("pageerror", index, str(error)[:300]))
        name, password = account(page, origin, server, roster)
        stage = cm.login(page, origin, name, password)
        expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
        cm.close_news(page)
        page.locator("#lobby-match-open").click()
        page.locator(".match-channel").first.click(timeout=cm.TIMEOUT)
        expect(page.locator("#lobby-match")).to_have_attribute("data-phase", "rooms", timeout=cm.TIMEOUT)
        expect(page.locator("#lobby-match-quick")).to_be_visible()
        pages.append(page)
    shot = lambda page, name: page.locator("#stage").screenshot(path=str(args.out / f"{name}.png"))
    phase = lambda page: page.locator("#lobby-match").get_attribute("data-phase")
    shot(pages[0], "01-rooms")
    for page in pages:
        page.locator("#lobby-match-quick").click()
    pages[0].wait_for_timeout(3000)
    shot(pages[0], "02-wait")
    print("after press", [phase(page) for page in pages], flush=True)
    if args.scenario == "cancel":
        pages[0].locator("#lobby-match-host-cancel").click()
        pages[0].wait_for_timeout(1500)
        print("after cancel", phase(pages[0]))
        shot(pages[0], "03-cancelled")
    elif args.scenario == "onecard":
        shot(pages[0], "03-refused")
    else:
        start = time.time()
        while time.time() - start < args.wait:
            pages[0].wait_for_timeout(5000)
            screens = [page.locator("#stage").get_attribute("data-screen") for page in pages]
            print(round(time.time() - start), screens, flush=True)
            if all(screen == "match-duel" for screen in screens):
                for frame in range(4):
                    pages[0].wait_for_timeout(4000)
                    for index, page in enumerate(pages):
                        shot(page, f"{frame + 3:02d}-duel-p{index}")
                break
        else:
            raise SystemExit("No duel started.")


def run_flash(browser, args, server, roster):
    page = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
    name, password = account(page, f"http://127.0.0.1:{args.port}", server, roster)
    page.close()
    flash = cf.flash_page(browser, f"http://127.0.0.1:{args.flash_port}")
    cf.flash_login(flash, name, password)
    cf.at(flash, 380, 540, 3000)   # news OK
    cf.at(flash, 272, 250, 20000)  # Duel
    cf.at(flash, 95, 78, 15000)    # first channel
    clip = {"x": cf.STAGE_X, "y": cf.STAGE_Y, "width": 760, "height": 680}
    shot = lambda name: flash.screenshot(clip=clip, path=str(args.out / f"{name}.png"))
    shot("01-rooms")
    cf.at(flash, *QUICK, 3000)
    shot("02-wait")
    if args.scenario == "cancel":
        cf.at(flash, *CANCEL, 2500)
        shot("03-cancelled")
    elif args.scenario == "onecard":
        shot("03-refused")
    else:
        for frame in range(args.wait // 5):
            flash.wait_for_timeout(5000)
            shot(f"04-wait-{frame:02d}")


def run_mixed(browser, args, server, roster):
    origin = f"http://127.0.0.1:{args.port}"
    page = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
    page.on("pageerror", lambda error: print("pageerror", str(error)[:300]))
    name, password = account(page, origin, server, roster)
    flash_name, flash_password = account(page, origin, server, roster)
    stage = cm.login(page, origin, name, password)
    expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
    cm.close_news(page)
    page.locator("#lobby-match-open").click()
    page.locator(".match-channel").first.click(timeout=cm.TIMEOUT)
    expect(page.locator("#lobby-match")).to_have_attribute("data-phase", "rooms", timeout=cm.TIMEOUT)
    flash = cf.flash_page(browser, f"http://127.0.0.1:{args.flash_port}")
    cf.flash_login(flash, flash_name, flash_password)
    cf.at(flash, 380, 540, 3000)   # news OK
    cf.at(flash, 272, 250, 20000)  # Duel
    cf.at(flash, 95, 78, 15000)    # first channel
    clip = {"x": cf.STAGE_X, "y": cf.STAGE_Y, "width": 760, "height": 680}
    frames = [0]

    def flash_shot(label=None):
        frames[0] += 1
        flash.screenshot(clip=clip, path=str(args.out / f"{label or f'flash-{frames[0]:03d}'}.png"))
        page.locator("#stage").screenshot(path=str(args.out / f"{f'new-{label}' if label else f'new-{frames[0]:03d}'}.png"))
        print(round(time.monotonic(), 1), "frame", frames[0], flush=True)
    page.locator("#lobby-match-quick").click()
    cf.at(flash, *QUICK, 3000)
    flash_shot("02-wait")
    start = time.time()
    while page.locator("#stage").get_attribute("data-screen") != "match-duel":
        if time.time() - start > args.wait:
            flash_shot("no-duel")
            raise SystemExit("No duel started.")
        page.wait_for_timeout(2000)
    last = [time.monotonic()]

    def tick():
        if time.monotonic() - last[0] >= 5:
            last[0] = time.monotonic()
            flash_shot()
    finished = cm.play_to_finish({"host": page}, args.out, seconds=args.seconds, aggressive=True, on_tick=tick)
    print("finished", finished, flush=True)
    for frame in range(8):
        page.wait_for_timeout(3000)
        flash_shot(f"result-{frame:02d}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=4392, help="New-client gateway (also registers the Flash account)")
    parser.add_argument("--flash-port", type=int, help="Run the scenario in the Flash client on this gateway")
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--scenario", choices=("cancel", "onecard", "pvp", "cpu", "mixed"), default="cancel")
    parser.add_argument("--wait", type=int, default=150, help="Seconds to wait for a duel (pvp, cpu)")
    parser.add_argument("--seconds", type=int, default=900, help="mixed: how long the new client plays the duel")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    args = parser.parse_args()
    if args.scenario == "mixed" and not args.flash_port:
        parser.error("mixed needs --flash-port")
    if args.flash_port and args.scenario == "pvp":
        parser.error("pvp runs two new clients")
    server = (args.server / "app/server").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    roster = [1] if args.scenario == "onecard" else [1, 11, 21]
    with sync_playwright() as playwright:
        if args.flash_port:
            browser = playwright.chromium.launch(
                executable_path=args.chromium,
                args=["--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader"],
                ignore_default_args=["--enable-unsafe-swiftshader", "--mute-audio"])
            (run_mixed if args.scenario == "mixed" else run_flash)(browser, args, server, roster)
        else:
            browser = playwright.chromium.launch(executable_path=args.chromium)
            run_new(browser, args, server, roster)
        browser.close()


if __name__ == "__main__":
    main()
