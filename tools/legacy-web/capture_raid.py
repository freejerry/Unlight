#!/usr/bin/env python3
"""Open the new client's Raid scene for one seeded account and save its stage.

The account is registered, seeded with `match-3v3-fixture.rb` and logged in through the title screen. The lobby's
Raid entry is pressed, then each `--step` runs in order: `chat-open`, `chat-close`, `deck-next`, `deck-back`,
`back`. Needs `run.py serve --raid` and a native gateway started with `--raid`.
"""
import argparse
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import expect, sync_playwright

import capture_match_3v3 as cm

STEPS = {"chat-open": "#lobby-raid-chat-open", "chat-close": "#lobby-raid-chat-close", "deck-next": "#lobby-raid-deck-next",
         "deck-back": "#lobby-raid-deck-back", "back": "#lobby-raid-back"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4392)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--roster", default="1")
    parser.add_argument("--step", action="append", default=[], choices=sorted(STEPS))
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    args = parser.parse_args()
    server = (args.server / "app/server").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    origin = f"http://127.0.0.1:{args.port}"
    name, password = "rn" + token_hex(4), token_hex(8)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=args.chromium)
        page = browser.new_context(viewport={"width": 780, "height": 680}, device_scale_factor=1).new_page()
        page.on("console", lambda message: print("console", message.type, message.text[:300], flush=True))
        page.on("pageerror", lambda error: print("pageerror", str(error)[:300], flush=True))
        cm.register(page, origin, name, password)
        print(cm.seed(server, name, "襲擊" + token_hex(2).translate(cm.DIGITS), [int(card) for card in args.roster.split(",")]),
              flush=True)
        stage = cm.login(page, origin, name, password)
        expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
        cm.close_news(page)
        page.locator("#lobby-raid-open").click()
        view = page.locator("#lobby-raid")
        expect(view).to_have_attribute("data-phase", "ready", timeout=cm.TIMEOUT)
        page.wait_for_timeout(1500)
        shot = 1
        stage.screenshot(path=str(args.out / "01-raid-entry.png"))
        print("deck", page.locator("#lobby-raid-active-deck-name").inner_text(), "count", page.locator("#lobby-raid-count").inner_text(),
              flush=True)
        for step in args.step:
            page.locator(STEPS[step]).click()
            page.wait_for_timeout(1500)
            shot += 1
            stage.screenshot(path=str(args.out / f"{shot:02d}-{step}.png"))
            if step == "back":
                expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
            else:
                print(step, "deck", page.locator("#lobby-raid-active-deck-name").inner_text(), "phase",
                      view.get_attribute("data-phase"), flush=True)
        browser.close()


if __name__ == "__main__":
    main()
