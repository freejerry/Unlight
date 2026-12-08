#!/usr/bin/env python3
"""Open the new client's Raid scene for one seeded account and save its stage.

The account is registered, seeded with `match-3v3-fixture.rb` and logged in through the title screen. The lobby's
Raid entry is pressed, then each `--step` runs in order: the chat and deck buttons, `back`, `vortex` (the first
vortex on the map) and the buttons of the code, give-up, start, copy and notice panels, and `alert-ok` for a warning. `--code` is typed into the code panel
before a `code-confirm` step. Needs `run.py serve --raid` and a native gateway started with `--raid`.
"""
import argparse
import os
import time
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


def grant_profounds(server, name, arguments, boss_buffs="", damage_logs="", other_damage="", solved=0, notices="", close_in=None):
    result = subprocess.run(
        ["ruby", str(cm.ROOT / "tools/legacy-server/raid-profound-fixture.rb"),
         str(cm.ROOT / "tools/legacy-server/isolated_server.rb"), name, *arguments],
        cwd=server, env={**os.environ, "UNLIGHT_LEGACY_STAGE": str(server), "TZ": "UTC", "RAID_BOSS_BUFFS": boss_buffs,
             "RAID_DAMAGE_LOGS": damage_logs, "RAID_OTHER_DAMAGE": other_damage, "RAID_SOLVED": str(solved),
             "RAID_NOTICES": notices, "RAID_CLOSE_IN": "" if close_in is None else str(close_in)},
        check=True, timeout=60, capture_output=True, text=True)
    return result.stdout.strip().splitlines()[-1]


def late_damage(server, name, hits, defeat=False):
    """Other avatars hit every vortex of the logged-in account (raid-damage-fixture.rb); `defeat` finishes the vortex
    as a killing hit by another player does."""
    result = subprocess.run(
        ["ruby", str(cm.ROOT / "tools/legacy-server/raid-damage-fixture.rb"),
         str(cm.ROOT / "tools/legacy-server/isolated_server.rb"), name, hits],
        cwd=server, env={**os.environ, "UNLIGHT_LEGACY_STAGE": str(server), "TZ": "UTC",
                         **({"RAID_DEFEAT": "1"} if defeat else {})},
        check=True, timeout=60, capture_output=True, text=True)
    return result.stdout.strip().splitlines()[-1]


def open_raid_entry(page):
    """Press the Lobby's Raid entry once every achievement notice (LobbyNotice) is closed: an account the master data
    gives an achievement on login sees those first, and they block the Lobby."""
    quiet = time.monotonic()
    while time.monotonic() - quiet < 3:
        notice = page.locator('#lobby-achievement-notice[open][data-state="ready"]')
        if notice.count() and notice.is_visible():
            print("lobby notice", notice.inner_text().strip().splitlines()[:3], flush=True)
            combo = notice.locator('[role="combobox"]')
            if combo.count() and combo.is_visible():
                combo.click()
                notice.locator('[role="option"]').first.click()
            notice.locator("#lobby-achievement-notice-ok:not([disabled])").click()
            quiet = time.monotonic()
        page.wait_for_timeout(400)
    page.locator("#lobby-raid-open").click()


NOTICE_BUTTONS = ("#lobby-raid-notice[data-state=ready] #lobby-raid-notice-ok",
                  "#lobby-raid-notice[data-state=ready] #lobby-raid-notice-lobby-ok")


def close_notices(page, out, prefix):
    """Press through every notice panel; return how many were pressed."""
    pressed = idle = 0
    while idle < 8 and pressed < 40:
        button = next((page.locator(selector) for selector in NOTICE_BUTTONS
                       if page.locator(selector).count() and page.locator(selector).is_visible()), None)
        if button is None:
            idle += 1
            page.wait_for_timeout(500)
            continue
        idle = 0
        page.wait_for_timeout(800)
        page.locator("#stage").screenshot(path=str(out / f"{prefix}-notice-{pressed:02d}.png"))
        button.click()
        pressed += 1
    return pressed


def assets(server, avatar):
    """The avatar's paid-out state: gems, items, cards, parts and its Profound inventories."""
    import sqlite3
    with sqlite3.connect(server / "data/game_dev2.db") as db:
        gems, exp = db.execute("select gems, exp from avatars where id = ?", (avatar,)).fetchone()
        count = lambda table, key: db.execute(f"select count(*) from {table} where {key} = ?", (avatar,)).fetchone()[0]
        cards = db.execute("select count(*) from card_inventories c join chara_card_decks d on c.chara_card_deck_id = d.id"
                           " where d.avatar_id = ?", (avatar,)).fetchone()[0]
        profounds = db.execute("select profound_id, state, reward_state, defeat from profound_inventories where avatar_id = ?",
                               (avatar,)).fetchall()
        notice = db.execute("select body from avatar_notices where avatar_id = ?", (avatar,)).fetchone()
        return {"notice": notice and notice[0], "gems": gems, "exp": exp, "items": count("item_inventories", "avatar_id"),
                "parts": count("part_inventories", "avatar_id"), "cards": cards, "profounds": profounds}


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
    parser.add_argument("--defeat-at", default="", help="DUEL_SHOT:NAME:DAMAGE: before that duel frame another avatar "
                        "lands the killing hit and the vortex is finished (Profound#finish)")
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
    parser.add_argument("--reenter", action="store_true",
                        help="After the steps, close every notice, then leave and reopen the Raid scene, then log in again;"
                             " print the account's assets and notices each time (rewards are paid once)")
    parser.add_argument("--close-in", type=int,
                        help="The granted vortices close this many seconds after the grant; after the steps, wait for"
                             " that and save the scene as the vortex vanishes")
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
        seeded = cm.seed(server, name, "襲擊" + token_hex(2).translate(cm.DIGITS), [int(card) for card in args.roster.split(",")])
        print(seeded, flush=True)
        avatar_id = int(seeded.split(":avatar=>", 1)[1].split(",", 1)[0])
        granted_at = time.monotonic()
        if args.profounds:
            print(grant_profounds(server, name, args.profounds.split(","), args.boss_buffs, args.damage_logs, args.other_damage, args.solved, args.notices, args.close_in), flush=True)
        if args.reenter:
            # The Lobby connection clears read Profound notices through the avatar's notice row as it was at login;
            # a row created later by RaidData's reward check is not seen there (original Ruby), so give the new
            # account the empty row a played account has.
            import sqlite3
            with sqlite3.connect(server / "data/game_dev2.db") as db:
                if not db.execute("select 1 from avatar_notices where avatar_id = ?", (avatar_id,)).fetchone():
                    db.execute("insert into avatar_notices (avatar_id, body, created_at, updated_at)"
                               " values (?, '', datetime('now'), datetime('now'))", (avatar_id,))
        stage = cm.login(page, origin, name, password)
        expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
        cm.close_news(page)
        open_raid_entry(page)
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
        if args.reenter:
            for round_ in ("first", "reentered", "relogged"):
                if round_ == "relogged":
                    page.reload()
                    stage = cm.login(page, origin, name, password)
                    expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
                    cm.close_news(page)
                    open_raid_entry(page)
                    expect(view).to_have_attribute("data-phase", "ready", timeout=cm.TIMEOUT)
                elif round_ == "reentered":
                    page.locator("#lobby-raid-back").click()
                    expect(stage).to_have_attribute("data-screen", "lobby", timeout=cm.TIMEOUT)
                    page.wait_for_timeout(1500)
                    open_raid_entry(page)
                    expect(view).to_have_attribute("data-phase", "ready", timeout=cm.TIMEOUT)
                page.wait_for_timeout(2500)
                stage.screenshot(path=str(args.out / f"{round_}-entry.png"))
                print("reenter", round_, "before", assets(server, avatar_id)["notice"], flush=True)
                pressed = close_notices(page, args.out, round_)
                print("reenter", round_, "notices", pressed, assets(server, avatar_id), flush=True)
                stage.screenshot(path=str(args.out / f"{round_}-closed.png"))
        if args.close_in is not None:
            closed_at = granted_at + args.close_in
            for index in range(40):
                page.wait_for_timeout(1000)
                left = closed_at - time.monotonic()
                notice = page.locator("#lobby-raid-notice")
                state = notice.get_attribute("data-state") if notice.count() else None
                if index % 3 == 0 or state == "ready":
                    print("close", round(left, 1), "count", page.locator("#lobby-raid-count").inner_text(),
                          "vortices", page.locator(".raid-vortex-hit").count(), "notice", state,
                          notice.get_attribute("data-type") if notice.count() else None, flush=True)
                if left < 3 or state:
                    stage.screenshot(path=str(args.out / f"close-{index:02d}.png"))
                if state == "ready":
                    break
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
            if args.defeat_at and index == int(args.defeat_at.split(":", 1)[0]):
                print("defeat", late_damage(server, name, args.defeat_at.split(":", 1)[1], defeat=True), flush=True)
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
