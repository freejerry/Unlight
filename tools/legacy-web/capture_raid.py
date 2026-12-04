#!/usr/bin/env python3
"""Open the new client's Raid scene for one seeded account and save its stage.

The account is registered, seeded with `match-3v3-fixture.rb` and logged in through the title screen. The lobby's
Raid entry is pressed, then each `--step` runs in order: the chat and deck buttons, `back`, `vortex` (the first
vortex on the map) and the buttons of the code, give-up, start, copy and notice panels, and `alert-ok` for a warning. `--code` is typed into the code panel
before a `code-confirm` step. Needs `run.py serve --raid` and a native gateway started with `--raid`.
"""
import argparse
import os
import subprocess
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import expect, sync_playwright

import capture_match_3v3 as cm

STEPS = {"chat-open": "#lobby-raid-chat-open", "chat-close": "#lobby-raid-chat-close", "deck-next": "#lobby-raid-deck-next",
         "deck-back": "#lobby-raid-deck-back", "back": "#lobby-raid-back", "code": "#lobby-raid-code",
         "code-cancel": "#lobby-raid-code-cancel", "code-confirm": "#lobby-raid-code-confirm",
         "vortex": ".raid-vortex-hit >> nth=0", "give": "#lobby-raid-give-up", "give-no": "#lobby-raid-give-up-no",
         "give-yes": "#lobby-raid-give-up-yes", "start": "#lobby-raid-start", "start-turn": "#lobby-raid-start-turn",
         "start-ok": "#lobby-raid-start-ok", "start-close": "#lobby-raid-start-close", "url": "#lobby-raid-url",
         "copy-close": "#lobby-raid-copy-close", "alert-ok": "#login-alert button",
         "notice-ok": "#lobby-raid-notice-ok", "notice-lobby-ok": "#lobby-raid-notice-lobby-ok",
         "notice-next": "#lobby-raid-notice-next", "notice-back": "#lobby-raid-notice-back",
         "item": "#lobby-raid-item-open", "item-close": "#lobby-item-close"}


def grant_profounds(server, name, arguments, boss_buffs="", damage_logs="", other_damage="", solved=0, notices=""):
    result = subprocess.run(
        ["ruby", str(cm.ROOT / "tools/legacy-server/raid-profound-fixture.rb"),
         str(cm.ROOT / "tools/legacy-server/isolated_server.rb"), name, *arguments],
        cwd=server, env={**os.environ, "UNLIGHT_LEGACY_STAGE": str(server), "TZ": "UTC", "RAID_BOSS_BUFFS": boss_buffs,
             "RAID_DAMAGE_LOGS": damage_logs, "RAID_OTHER_DAMAGE": other_damage, "RAID_SOLVED": str(solved),
             "RAID_NOTICES": notices},
        check=True, timeout=60, capture_output=True, text=True)
    return result.stdout.strip().splitlines()[-1]


def late_damage(server, name, hits):
    """Other avatars hit every vortex of the logged-in account (raid-damage-fixture.rb)."""
    result = subprocess.run(
        ["ruby", str(cm.ROOT / "tools/legacy-server/raid-damage-fixture.rb"),
         str(cm.ROOT / "tools/legacy-server/isolated_server.rb"), name, hits],
        cwd=server, env={**os.environ, "UNLIGHT_LEGACY_STAGE": str(server), "TZ": "UTC"},
        check=True, timeout=60, capture_output=True, text=True)
    return result.stdout.strip().splitlines()[-1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4392)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--roster", default="1")
    parser.add_argument("--profounds", help="MAP[,COUNT[,DATA_ID]] for raid-profound-fixture.rb before logging in")
    parser.add_argument("--boss-buffs", default="", help="ID:VALUE:TURN,... statuses put on each granted boss")
    parser.add_argument("--damage-logs", default="", help="CHARACTOR:DAMAGE,... earlier damage logged on each granted vortex")
    parser.add_argument("--other-damage", default="", help="NAME:DAMAGE,... damage logged by other avatars on each granted vortex")
    parser.add_argument("--hover-vortex", action="store_true", help="Hover the first vortex and save the mini info")
    parser.add_argument("--select-row", type=int, help="Click this list row (from 0) and save the stage")
    parser.add_argument("--code", help="Text typed into the code panel before a code-confirm step")
    parser.add_argument("--duel-shots", type=int, default=0, help="After the steps, save this many stage frames")
    parser.add_argument("--duel-interval", type=float, default=4, help="Seconds between the duel frames")
    parser.add_argument("--say", action="append", default=[], help="Comment typed into the open chat area after the steps")
    parser.add_argument("--duel-say", action="append", default=[], help="Comment typed into the boss duel's chat input before the duel frames")
    parser.add_argument("--solved", type=int, default=0, help="This many granted vortices are already defeated by the account")
    parser.add_argument("--notices", default="", help="TYPE:BODY|... notices written for the account, %%1 for the first granted vortex")
    parser.add_argument("--late-damage", help="NAME:DAMAGE,... hits by other avatars logged after the steps (NAME 0 repairs)")
    parser.add_argument("--late-shots", type=int, default=0, help="Stage frames saved after --late-damage")
    parser.add_argument("--late-interval", type=float, default=0.4, help="Seconds between those frames")
    parser.add_argument("--duel-hover", help="X,Y stage position hovered after the duel frames, then saved")
    parser.add_argument("--play", type=int, default=0,
                        help="After the steps, play the boss duel for up to this many seconds, close its result and wait for the Raid scene")
    parser.add_argument("--press-change", action="store_true",
                        help="In the first Move phase press the change button and OK before playing on")
    parser.add_argument("--step", action="append", default=[], choices=sorted(STEPS))
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    parser.add_argument("--host-trace", action="store_true",
                        help="Save the game wire to wire.json and the battle DOM changes to trace.json (performance.now())")
    args = parser.parse_args()
    server = (args.server / "app/server").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    origin = f"http://127.0.0.1:{args.port}"
    name, password = "rn" + token_hex(4), token_hex(8)
    with sync_playwright() as playwright:
        # Headless Chromium hides scroll bars unless told otherwise; the chat areas have a skinned one.
        browser = playwright.chromium.launch(executable_path=args.chromium, ignore_default_args=["--hide-scrollbars"])
        page = browser.new_context(viewport={"width": 780, "height": 680}, device_scale_factor=1).new_page()
        page.on("console", lambda message: print("console", message.type, message.text[:300], flush=True))
        page.on("response", lambda response: response.status >= 400 and print("http", response.status, response.url, flush=True))
        page.on("pageerror", lambda error: print("pageerror", str(error)[:300], flush=True))
        if args.host_trace:
            import json
            import capture_match_flash_guest as cf
            page.add_init_script(cf.HOST_TRACE)
            cm.tap_wire(page, f"http://127.0.0.1:{args.port}")
        cm.register(page, origin, name, password)
        print(cm.seed(server, name, "襲擊" + token_hex(2).translate(cm.DIGITS), [int(card) for card in args.roster.split(",")]),
              flush=True)
        if args.profounds:
            print(grant_profounds(server, name, args.profounds.split(","), args.boss_buffs, args.damage_logs, args.other_damage, args.solved, args.notices), flush=True)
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
        if args.hover_vortex:
            hit = page.locator(".raid-vortex-hit").first
            hit.hover()
            page.wait_for_timeout(600)
            shot += 1
            stage.screenshot(path=str(args.out / f"{shot:02d}-vortex-hover.png"))
            page.mouse.move(700, 660)
        if args.select_row is not None:
            page.locator(".raid-list-open").nth(args.select_row).click()
            page.wait_for_timeout(800)
            shot += 1
            stage.screenshot(path=str(args.out / f"{shot:02d}-row-{args.select_row}.png"))
        for step in args.step:
            if step == "code-confirm" and args.code:
                page.locator("#lobby-raid-code-input").fill(args.code)
            page.locator(STEPS[step]).click()
            page.wait_for_timeout(1500)
            shot += 1
            stage.screenshot(path=str(args.out / f"{shot:02d}-{step}.png"))
            if step == "back":
                expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
            else:
                print(step, "deck", page.locator("#lobby-raid-active-deck-name").inner_text(), "phase",
                      view.get_attribute("data-phase"), flush=True)
        log = page.locator(".raid-chat-area .raid-chat-box >> nth=0").locator(".raid-chat-log")
        for index, comment in enumerate(args.say):
            box = page.locator(".raid-chat-box:visible .raid-chat-input")
            box.fill(comment)
            box.press("Enter")
            page.wait_for_timeout(1500)
            stage.screenshot(path=str(args.out / f"say-{index:02d}.png"))
            print("say", repr(comment), "log", log.inner_text().splitlines(), flush=True)
        if args.late_damage:
            print(late_damage(server, name, args.late_damage), flush=True)
            for index in range(args.late_shots):
                page.wait_for_timeout(int(args.late_interval * 1000))
                stage.screenshot(path=str(args.out / f"late-{index:03d}.png"))
                labels = page.locator(".raid-vortex-damage").all_inner_texts()
                if labels:
                    print("late", index, "labels", labels, "hp", page.locator(".raid-info-hp").inner_text(), flush=True)
            print("log", log.inner_text().splitlines(), "hp", page.locator(".raid-info-hp").inner_text(), flush=True)
        for comment in args.duel_say:
            box = page.locator("#quest-battle-chat-input")
            box.wait_for(state="visible", timeout=cm.TIMEOUT)
            box.fill(comment)
            box.press("Enter")
        for index in range(args.duel_shots):
            page.wait_for_timeout(int(args.duel_interval * 1000))
            stage.screenshot(path=str(args.out / f"duel-{index:03d}.png"))
            battle = page.locator("#quest-map-battle")
            print("duel", index, stage.get_attribute("data-screen"),
                  battle.get_attribute("data-phase") if battle.count() else None,
                  battle.get_attribute("data-opponent-buffs") if battle.count() else None,
                  battle.get_attribute("data-boss-buff-panels") if battle.count() else None,
                  page.evaluate("(() => { const s = document.querySelector('.quest-battle-stand[data-side=opponent]');"
                                " return s ? `rage=${s.dataset.rage} ${s.src.split('/').pop()}` : null; })()"), flush=True)
        if args.duel_hover:
            x, y = (int(value) for value in args.duel_hover.split(","))
            box = stage.bounding_box()
            page.mouse.move(box["x"] + x, box["y"] + y)
            page.wait_for_timeout(1500)
            stage.screenshot(path=str(args.out / f"duel-hover-{x}-{y}.png"))
        if args.press_change:
            page.locator('[data-move-command="change"]').click()
            page.wait_for_timeout(800)
            stage.screenshot(path=str(args.out / "change-pressed.png"))
            page.locator('[data-move-command="done"]').click()
            for index in range(6):
                page.wait_for_timeout(2500)
                battle = page.locator("#quest-map-battle")
                print("change", index, battle.get_attribute("data-phase"), battle.get_attribute("data-direction"),
                      battle.get_attribute("data-combat-role"), flush=True)
            stage.screenshot(path=str(args.out / "change-after.png"))
        if args.play:
            try:
                finished = cm.play_to_finish({"host": page}, args.out, seconds=args.play, aggressive=True)
            finally:
                if args.host_trace:
                    (args.out / "wire.json").write_text(json.dumps(page.evaluate("globalThis.__wire ?? []")))
                    (args.out / "trace.json").write_text(json.dumps(page.evaluate("globalThis.__trace ?? []")))
            print("finished", finished, flush=True)
            page.wait_for_timeout(2500)
            stage.screenshot(path=str(args.out / "result.png"))
            for _ in range(20):
                ok = page.locator("#quest-battle-result-ok")
                if stage.get_attribute("data-screen") == "raid":
                    break
                if ok.count() and ok.is_visible() and ok.is_enabled():
                    ok.click()
                page.wait_for_timeout(1500)
            page.wait_for_timeout(2500)
            stage.screenshot(path=str(args.out / "returned.png"))
            print("screen", stage.get_attribute("data-screen"), "count", page.locator("#lobby-raid-count").inner_text(), flush=True)
        browser.close()


if __name__ == "__main__":
    main()
