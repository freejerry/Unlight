#!/usr/bin/env python3
"""Play one Quest battle of a native player against the original Ruby with a status-raising lead.

A disposable account gets the given character as its Quest deck and one found Quest of the map from the original
model. The native client starts that Quest, enters its first land and plays the battle as `capture_match_3v3.py
--aggressive` does. Each time the shown status lists or the Bonus meter change, a frame is saved, so the Quest numbering
of the status commands (Game + 30) and the Bonus notice are seen live.
"""
import argparse
import json
import os
import subprocess
import time
from base64 import b64decode
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import TimeoutError as PlaywrightTimeout, expect, sync_playwright

import capture_match_3v3 as cm
import capture_match_flash_guest as cf
import capture_match_watch as cw


# Stage points on the Quest page and in a started Quest, shared with the Flash run for --hover-help.
HOVER_LIST = ((40, 550), (190, 553), (330, 600), (600, 150), (720, 220), (420, 320), (230, 240), (30, 440),
              (100, 640), (700, 580))
# The reward cards of a Q579 bonus land under run.py --reward-plan 'own_card@12,event_card@11,…': the big card's
# body, name, HP, ATK and DEF, the three small cards and the small character card's ATK, the quantity and GET CHANCE
# labels, and the Gem row; after Get the kept card moves up, so its points move with it.
HOVER_REWARD = ((370, 420), (380, 352), (310, 564), (365, 564), (430, 564), (507, 500), (590, 500), (675, 500),
                (660, 568), (455, 307), (360, 327), (100, 610))
HOVER_TAKEN = ((370, 300), (380, 208), (310, 420), (365, 420), (430, 420), (475, 420), (100, 610))
HOVER_QUEST = ((223, 60), (223, 122), (223, 205), (223, 165), (510, 370), (365, 45), (38, 90), (90, 453),
               (262, 116), (100, 300))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4392)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--roster", default="131",
                        help="Deck cards, lead first, e.g. 131 for an ATK+ feat or 310,470,530 for a strong party")
    parser.add_argument("--map", type=int, default=1, help="Quest map whose first found Quest is played")
    parser.add_argument("--quest", type=int, default=0, help="Replace the found Quest by this Quest of the same map")
    parser.add_argument("--enemy", type=int, default=0,
                        help="CpuCardData ID to stand on the battle land instead (Ruby stack started with run.py --quest-enemy)")
    parser.add_argument("--meek", action="store_true", help="Never drop a card, so the enemy's attack feats land")
    parser.add_argument("--attack-face", type=int, default=4,
                        help="Turn one card to this type before each attack (4 move, 5 special) to meet a feat condition")
    parser.add_argument("--hover-buffs", action="store_true", help="Rest the pointer on each shown status icon")
    parser.add_argument("--walk", action="store_true",
                        help="Walk a Quest whose lands hold no enemy: save each chest and the Clear panel")
    parser.add_argument("--treasure", action="store_true",
                        help="After the battle, confirm the result and save the land's treasure panel")
    parser.add_argument("--lobby-notices", action="store_true",
                        help="After the battle, confirm every panel, return to the lobby and save each achievement notice")
    parser.add_argument("--seconds", type=int, default=600)
    parser.add_argument("--log-wheel", action="store_true",
                        help="Once the Game log overflows, turn the wheel over it and print the scroll position before and after")
    parser.add_argument("--probe", type=Path,
                        help="Script injected before the page loads; its console lines that start with PROBE are printed")
    parser.add_argument("--inspect-turn", type=int, default=0,
                        help="From this battle turn (1 = first), once per turn in combat, raise the foe's card at (110,17) and turn it at (110,170)")
    parser.add_argument("--frames-turn", type=int, default=0,
                        help="Save the stage on every tick of this battle turn (frame-NNN.png, at most 80)")
    parser.add_argument("--list-only", action="store_true",
                        help="Save the lobby, the Quest list and the first row's detail, then stop (no battle)")
    parser.add_argument("--change-frames", action="store_true",
                        help="Screencast the battle and keep the frames shown while a character change is choosing "
                             "(change-NNN.jpg, 0.3 s either side)")
    parser.add_argument("--hover-reward", action="store_true",
                        help="On the bonus game after the result, print the Flex tip at fixed stage points before and after Get")
    parser.add_argument("--after-result", action="store_true",
                        help="Press the result OK and save what follows (after-result-NN.png), pressing any settlement OK")
    parser.add_argument("--opening-frames", type=int, metavar="MS",
                        help="Save the battle opening every MS milliseconds (opening-NNN.png) until it leaves")
    story = parser.add_mutually_exclusive_group()
    story.add_argument("--story", action="store_true",
                       help="After the result OK, save the boss story every 0.5 s and press each next button")
    story.add_argument("--skip-story", action="store_true",
                       help="For story 12, click its original Skip button and require the Quest clear panel")
    parser.add_argument("--battles", type=int, default=1,
                        help="Play this many battles of the Quest in a row (later ones save under battleN/)")
    parser.add_argument("--route", default="", help="Land slots to enter in this order, e.g. 1,5,6,10")
    parser.add_argument("--host-trace", action="store_true",
                        help="Save the client's battle DOM changes with performance.now() to trace.json beside wire.json")
    parser.add_argument("--hover-help", action="store_true",
                        help="Rest the pointer on each Quest page help owner, save hover-*.png and stop")
    parser.add_argument("--change-turn", type=int, action="append", default=[],
                        help="Press the Move phase's change command on this battle turn (dataset turn, 1-based)")
    parser.add_argument("--idle-move-turn", type=int, action="append", default=[],
                        help="Battle turn whose Move cards stay on the table without OK, so the server's timer ends it")
    parser.add_argument("--move-face", type=int, default=0,
                        help="Drop one Move card of this face type (5 special, the E of E1+) every Move phase, for movement feats such as E1+")
    parser.add_argument("--defense-face", type=int, default=0,
                        help="Defend with one card of this face type only (5 special), so a feat like 反撃の狼煙 sees damage")
    parser.add_argument("--weapons", default="", help="Weapon card per party position, e.g. 208 (match-3v3-fixture.rb)")
    parser.add_argument("--drop-turn", type=int, default=0,
                        help="Close the Quest connection (12005) when this turn starts and save the stage while it stays")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    args = parser.parse_args()
    origin = f"http://127.0.0.1:{args.port}"
    server = (args.server / "app/server").resolve()
    args.out.mkdir(parents=True, exist_ok=True)
    name, password = "qb" + token_hex(4), token_hex(8)
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=args.chromium,
            args=["--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader"],
            ignore_default_args=["--enable-unsafe-swiftshader", "--mute-audio"])
        page = browser.new_context(viewport={"width": 780, "height": 680}).new_page()
        if args.drop_turn:
            page.add_init_script(cf.KEEP_SOCKETS)
        screencast = []
        if args.change_frames:
            # The choosing state can last a third of a second, shorter than one play tick; record every painted frame
            # and keep those inside the windows that the page itself timestamps.
            change_windows = []

            def mark_change(state, at):
                if state == "choosing":
                    change_windows.append([at])
                elif change_windows and len(change_windows[-1]) == 1:
                    change_windows[-1].append(at)

            page.expose_function("__markChange", mark_change)
            page.add_init_script("""
              let choosing = false;
              new MutationObserver(() => {
                const now = document.getElementById('quest-map-battle')?.dataset.characterChangePresentation === 'choosing';
                if (now !== choosing) window.__markChange((choosing = now) ? 'choosing' : 'left', Date.now() / 1000);
              }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-character-change-presentation'] });
            """)
            cdp = page.context.new_cdp_session(page)

            def on_frame(event):
                screencast.append((event["metadata"]["timestamp"], event["data"]))
                cdp.send("Page.screencastFrameAck", {"sessionId": event["sessionId"]})

            cdp.on("Page.screencastFrame", on_frame)
            cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 90, "everyNthFrame": 1})
        if args.host_trace:
            page.add_init_script(cf.HOST_TRACE)
        if args.probe:
            page.add_init_script(path=str(args.probe))
            page.on("console", lambda message: message.text.startswith("PROBE") and print(message.text, flush=True))
        cm.register(page, origin, name, password)
        for attempt in range(3):
            try:
                print(cm.seed(server, name, "任務" + token_hex(2).translate(cm.DIGITS),
                              [int(card) for card in args.roster.split(",")], args.weapons), flush=True)
                break
            except subprocess.CalledProcessError as error:
                # The original name check can refuse a random name; the account still has no avatar.
                if attempt == 2:
                    raise SystemExit(f"Fixture failed: {(error.stderr or error.stdout or '').strip()[-400:]}")
        grant = subprocess.run(
            ["ruby", str(cm.ROOT / "tools/legacy-server/quest-grant-fixture.rb"),
             str(cm.ROOT / "tools/legacy-server/isolated_server.rb"), name, str(args.map),
             *([str(args.quest)] if args.quest else [])],
            cwd=server, env={**os.environ, "UNLIGHT_LEGACY_STAGE": str(server), "TZ": "UTC"},
            timeout=60, capture_output=True, text=True)
        if grant.returncode:
            raise SystemExit(f"Fixture failed: {(grant.stderr or grant.stdout).strip()[-400:]}")
        print(grant.stdout.strip().splitlines()[-1], flush=True)
        if args.enemy:
            avatar_id = int(grant.stdout.strip().splitlines()[-1].split(":avatar=>")[1].split(",")[0])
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
        cm.tap_wire(page, origin)
        cm.login(page, origin, name, password)
        cm.close_news(page)
        if args.list_only:
            page.wait_for_timeout(3000)
            page.screenshot(path=str(args.out / "list-lobby.png"))
            quiet, shown = time.monotonic(), 0
            while time.monotonic() - quiet < 6:
                notice = page.locator('#lobby-achievement-notice[open][data-state="ready"]')
                if notice.count() and notice.is_visible():
                    shown += 1
                    page.wait_for_timeout(400)
                    page.screenshot(path=str(args.out / f"list-notice-{shown:02d}.png"))
                    notice.locator("#lobby-achievement-notice-ok").click()
                    quiet = time.monotonic()
                page.wait_for_timeout(250)
            print("lobby notices", shown, flush=True)
            page.wait_for_timeout(2500)
            page.screenshot(path=str(args.out / "list-after.png"))
        # A cleared earlier map grants achievements; their notices open one after another over the lobby.
        quiet = time.monotonic()
        while time.monotonic() - quiet < 3:
            notice = page.locator('#lobby-achievement-notice[open][data-state="ready"] #lobby-achievement-notice-ok')
            if notice.count() and notice.is_visible():
                notice.click()
                quiet = time.monotonic()
            page.wait_for_timeout(250)
        page.locator("#lobby-quest-load").click()
        view = page.locator("#quest-map-view")
        expect(view).to_have_attribute("data-state", "ready", timeout=cm.TIMEOUT)
        stage = page.locator("#stage").bounding_box()
        if args.list_only:
            page.wait_for_timeout(2000)
            page.screenshot(path=str(args.out / "list-rows.png"))
            page.mouse.click(stage["x"] + 590, stage["y"] + 51)
            page.wait_for_timeout(4000)
            page.screenshot(path=str(args.out / "list-detail.png"))
            browser.close()
            return

        def hover_help(prefix, points):
            # The Flex tool tip opens 0.5 s after the pointer stops on its owner.
            for index, (x, y) in enumerate(points, 1):
                page.mouse.move(stage["x"] + x, stage["y"] + y, steps=3)
                page.wait_for_timeout(900)
                tip = page.locator(".flex-tooltip:not(.flex-tooltip-held):visible")
                text = tip.first.inner_text() if tip.count() else ""
                print("hover", prefix, index, x, y, repr(text), flush=True)
                page.screenshot(path=str(args.out / f"hover-{prefix}-{index:02d}.png"))
                page.mouse.move(stage["x"] + 770, stage["y"] + 675, steps=2)
                page.wait_for_timeout(300)

        if args.hover_reward:
            # The bonus game after the result: hover its candidates before Get, then the kept card after it.
            def before_get(_):
                page.wait_for_timeout(3000)
                hover_help("reward", HOVER_REWARD)

            def after_get(_):
                page.wait_for_timeout(9000)
                hover_help("taken", HOVER_TAKEN)
            cm.GET_HOOKS.update(before=before_get, after=after_get)
        if args.hover_help:
            hover_help("list", HOVER_LIST)
        page.locator("#quest-map-inventory > li[data-inventory-id] .quest-map-row-open").first.click()
        detail = page.locator("#quest-map-detail")
        expect(detail).to_have_attribute("data-quest-status", "1", timeout=cm.TIMEOUT)
        detail.locator('[data-quest-command="start"]').click()
        expect(detail).to_have_attribute("data-quest-status", "2", timeout=cm.TIMEOUT)
        page.screenshot(path=str(args.out / "quest-started.png"))
        if args.hover_help:
            page.wait_for_timeout(1500)
            hover_help("quest", HOVER_QUEST)
            browser.close()
            return
        if args.walk:
            # QuestCtrl clears a land without an enemy on arrival: a chest may follow, and the last land ends the Quest.
            chest, clear, shots = page.locator("#quest-map-treasure"), page.locator("#quest-map-settlement"), 0
            deadline = time.monotonic() + args.seconds
            while time.monotonic() < deadline:
                if clear.count() and clear.is_visible():
                    page.wait_for_timeout(600)
                    page.screenshot(path=str(args.out / "walk-clear.png"))
                    print("clear", clear.get_attribute("data-result"), flush=True)
                    page.locator("#quest-map-settlement-ok").click()
                    page.wait_for_timeout(1200)
                    page.screenshot(path=str(args.out / "walk-after-clear.png"))
                    break
                if chest.count() and chest.get_attribute("data-state") == "ready":
                    shots += 1
                    print("treasure", chest.evaluate("node => JSON.stringify(node.dataset)"), flush=True)
                    page.screenshot(path=str(args.out / f"walk-treasure-{shots}.png"))
                    page.locator("#quest-map-treasure-ok").click()
                    page.wait_for_timeout(800)
                    continue
                lands = detail.locator("button.quest-map-detail-land:not([disabled])")
                if not (chest.count() and chest.is_visible()) and detail.is_visible() and lands.count():
                    slot = lands.first.get_attribute("data-slot")
                    print(round(time.monotonic(), 1), "land", slot, view.get_attribute("data-adventure-state"), flush=True)
                    try:
                        lands.first.click(timeout=2000)
                    except Exception as error:  # The board turns inert while the land resolves.
                        print("click skipped", str(error).splitlines()[0][:80], flush=True)
                page.wait_for_timeout(700)
            else:
                page.screenshot(path=str(args.out / "walk-timeout.png"))
                raise SystemExit(f"Walk did not reach the Clear panel: {view.get_attribute('data-adventure-state')}")
            browser.close()
            return
        # Walk the open lands in order until one of them holds an enemy.
        battle, entered = page.locator("#quest-map-battle"), set()
        seen_intro = [None]
        route = [slot for slot in args.route.split(",") if slot]

        def enter_battle():
            for _ in range(8):
                if battle.count() and battle.is_visible():
                    break
                chest_ok = page.locator("#quest-map-treasure-ok")
                if chest_ok.count() and chest_ok.is_visible():
                    page.screenshot(path=str(args.out / f"chest-{len(entered):02d}.png"))
                    chest_ok.click()
                    page.wait_for_timeout(1500)
                    continue
                lands = detail.locator("button.quest-map-detail-land:not([disabled])")
                slots = [lands.nth(index).get_attribute("data-slot") for index in range(lands.count())]
                wanted = [slot for slot in route if slot not in entered] if route else []
                slot = wanted[0] if wanted and wanted[0] in slots else next(
                    (slot for slot in slots if slot not in entered and not wanted), None)
                assert slot, f"No open land left after {sorted(entered)} (open {slots})"
                entered.add(slot)
                button = detail.locator(f'button.quest-map-detail-land[data-slot="{slot}"]')
                box, origin = button.bounding_box(), page.locator("#stage").bounding_box()
                # The same stage point opens this land in the original client (capture_quest_flash.py --click).
                print(round(time.monotonic(), 1), "land", slot, "stage", round(box["x"] + box["width"] / 2 - origin["x"]),
                      round(box["y"] + box["height"] / 2 - origin["y"]), flush=True)
                button.click()
                page.wait_for_timeout(5000)
            expect(battle).to_be_visible(timeout=60000)

        enter_battle()
        if args.opening_frames:
            # The opening, frame by frame until its scene leaves: the stands, OpeningPop's balloons and the exit.
            for shot in range(1, 161):
                intro = battle.get_attribute("data-intro")
                page.screenshot(path=str(args.out / f"opening-{shot:03d}.png"))
                if shot == 1 or intro != seen_intro[0]:
                    print(round(time.monotonic(), 1), "opening", shot, intro, flush=True)
                    seen_intro[0] = intro
                if not page.locator("#quest-battle-intro").count():
                    break
                page.wait_for_timeout(args.opening_frames)
        seen, shots = {}, [0]

        wheeled = [not args.log_wheel]

        def wheel_log():
            log = page.locator(".quest-battle-game-log")
            if wheeled[0] or not log.count() or not log.is_visible():
                return
            before, room = log.evaluate("node => [node.scrollTop, node.scrollHeight - node.clientHeight]")
            if room < 34:
                return
            wheeled[0] = True
            box = log.bounding_box()
            page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
            page.mouse.wheel(0, -34)
            page.wait_for_timeout(300)
            print(round(time.monotonic(), 1), "log wheel", before, "->", log.evaluate("node => node.scrollTop"), "of", room, flush=True)
            page.screenshot(path=str(args.out / "log-wheel.png"))

        def inspect_opponent():
            # The foe's tab as in QuestScene: rest on the status bar to raise the card, click the card to turn it.
            state = (cw.battle_state(page) or "").split(" ")
            if not args.inspect_turn or len(state) < 2 or not state[0].isdigit() or state[1] != "moved" or state[2] not in ("attack", "defense"):
                return
            turn = int(state[0])
            if turn < args.inspect_turn or turn in seen.setdefault("inspected", set()):
                return
            seen["inspected"].add(turn)
            battle = page.locator("#quest-map-battle")
            battle.evaluate("node => node.scrollIntoView({block: 'start', inline: 'start', behavior: 'instant'})")
            box = battle.bounding_box()
            page.mouse.move(box["x"] + 110, box["y"] + 17)
            page.wait_for_timeout(800)
            page.screenshot(path=str(args.out / f"inspect-{turn:02d}-front.png"))
            page.mouse.click(box["x"] + 110, box["y"] + 170)
            page.wait_for_timeout(800)
            page.screenshot(path=str(args.out / f"inspect-{turn:02d}-back.png"))
            page.mouse.click(box["x"] + 110, box["y"] + 170)
            page.mouse.move(box["x"] + 620, box["y"] + 300)
            page.wait_for_timeout(400)
            print(round(time.monotonic(), 1), "inspected", turn, flush=True)

        def shoot():
            if args.frames_turn and (cw.battle_state(page) or "").split(" ")[0] == str(args.frames_turn):
                seen["frames"] = seen.get("frames", 0) + 1
                if seen["frames"] <= 80:
                    # The page footer scrolls the 780x680 viewport about 34 px; show the stage from its top edge.
                    page.locator("#quest-map-battle").evaluate(
                        "node => node.scrollIntoView({block: 'start', inline: 'start', behavior: 'instant'})")
                    page.screenshot(path=str(args.out / f"frame-{seen['frames']:03d}.png"))
            inspect_opponent()
            wheel_log()
            state = cw.buff_state(page)
            bonus = (cw.battle_state(page) or "").split(" ")[-1]
            for kind, value in (("buffs", state), ("bonus", bonus)):
                if value is None or value == seen.get(kind, {"buffs": "|", "bonus": ""}[kind]):
                    continue
                seen[kind] = value
                shots[0] += 1
                print(round(time.monotonic(), 1), kind, value, flush=True)
                if not value.endswith("|hp"):
                    page.wait_for_timeout(300)
                page.screenshot(path=str(args.out / f"{kind}-{shots[0]:03d}.png"))
                if kind == "buffs" and args.hover_buffs and value.strip("|") and not value.endswith("|hp"):
                    cw.hover_buffs(page, args.out, f"{kind}-{shots[0]:03d}", "quest")

        if args.drop_turn:
            # QuestCtrl never enters DuelCtrl.GAME_STAGE, so Flash only marks the Quest server as gone.
            deadline = time.monotonic() + args.seconds
            while (cw.battle_state(page) or "").split(" ")[0] != str(args.drop_turn):
                assert time.monotonic() < deadline, "drop turn never reached"
                page.wait_for_timeout(500)
            print(round(time.monotonic(), 1), "dropped", cf.drop_socket(page, 12005), cw.battle_state(page), flush=True)
            for index in range(1, 9):
                done = page.locator('[data-move-command="done"]')
                if index == 2 and done.count() and done.is_visible():
                    done.click()  # Flash sends the move to the lost server and waits for a reply that never comes
                    print(round(time.monotonic(), 1), "move OK pressed", flush=True)
                page.wait_for_timeout(4000)
                page.screenshot(path=str(args.out / f"dropped-{index:02d}.png"))
                print(round(time.monotonic(), 1), index, cw.battle_state(page), page.evaluate(
                    "document.querySelector('#stage')?.dataset.screen"), flush=True)
            return
        try:
            cm.play_to_finish({"host": page}, args.out, seconds=args.seconds, aggressive=True, on_tick=shoot,
                              attack_face={"host": args.attack_face}, meek=("host",) if args.meek else (),
                              change_turns=tuple(args.change_turn), idle_move_turns=tuple(args.idle_move_turn),
                              move_face={"host": args.move_face} if args.move_face else None,
                              defense_face={"host": args.defense_face} if args.defense_face else None)
        finally:
            # The Quest wire, for a battle that stops on a reply the client cannot place.
            (args.out / "wire.json").write_text(json.dumps(page.evaluate("globalThis.__wire ?? []")))
            if args.host_trace:
                (args.out / "trace.json").write_text(json.dumps(page.evaluate("globalThis.__trace ?? []")))
        for number in range(2, args.battles + 1):
            page.wait_for_timeout(3000)
            enter_battle()
            out = args.out / f"battle{number}"
            out.mkdir(exist_ok=True)
            print(round(time.monotonic(), 1), "battle", number, flush=True)
            cm.play_to_finish({"host": page}, out, seconds=args.seconds, aggressive=True, on_tick=shoot,
                              attack_face={"host": args.attack_face}, meek=("host",) if args.meek else (),
                              change_turns=tuple(args.change_turn),
                              move_face={"host": args.move_face} if args.move_face else None,
                              defense_face={"host": args.defense_face} if args.defense_face else None)
        page.wait_for_timeout(1500)
        page.screenshot(path=str(args.out / "quest-finished.png"))
        confirm = page.locator("#quest-battle-result-ok:not([disabled])")
        try:
            # The result scene settles once OK fades in and the portrait has slid in (QuestResultScene).
            confirm.wait_for(state="visible", timeout=30000)
            page.wait_for_timeout(1500)
            page.screenshot(path=str(args.out / "quest-result-ready.png"))
        except PlaywrightTimeout:
            print("result OK never shown", flush=True)
        if args.skip_story:
            page.locator("#quest-battle-result-ok:not([disabled])").click(timeout=cm.TIMEOUT)
            story = page.locator('#quest-story[data-story-no="12"][data-story-state="caption"]')
            next_page = story.locator(".quest-story-caption-next:not([hidden])")
            expect(next_page).to_be_visible(timeout=12000)
            page.screenshot(path=str(args.out / "story-before-skip.png"))
            stage = story.bounding_box()
            page.mouse.click(stage["x"] + 96, stage["y"] + 52)
            expect(page.locator("#quest-map-settlement-ok")).to_be_visible(timeout=7000)
            expect(page.locator('#quest-story')).to_have_count(0)
            page.screenshot(path=str(args.out / "story-after-skip.png"))
            print("Story 12 skipped at original button x96 y52; settlement showed without dialogue.", flush=True)
        if args.story:
            # QuestStoryScene: captions stop on btn_next, then the dialogues; the clear panel follows the story.
            page.locator("#quest-battle-result-ok:not([disabled])").click(timeout=cm.TIMEOUT)
            shot, pressed, deadline = 0, 0.0, time.monotonic() + 180
            while time.monotonic() < deadline and not page.locator("#quest-map-settlement-ok").count():
                shot += 1
                page.screenshot(path=str(args.out / f"story-{shot:03d}.png"))
                state = page.evaluate("JSON.stringify(document.querySelector('#quest-story')?.dataset ?? null)")
                for selector in (".quest-story-caption-next:not([hidden])", ".quest-story-dialogue-next:not([hidden])"):
                    button = page.locator(selector)
                    if button.count() and time.monotonic() - pressed > 2.5:
                        button.click()
                        pressed = time.monotonic()
                        print(round(time.monotonic(), 1), "story", shot, state, selector, flush=True)
                page.wait_for_timeout(500)
            page.screenshot(path=str(args.out / "story-clear.png"))
        if args.after_result:
            for index in range(1, 7):
                for selector in ("#quest-battle-result-ok:not([disabled])", "#quest-map-treasure-ok", "#quest-map-settlement-ok"):
                    button = page.locator(selector)
                    if button.count() and button.is_visible():
                        button.click()
                        print(round(time.monotonic(), 1), "after-result click", selector, flush=True)
                        break
                page.wait_for_timeout(3000)
                page.screenshot(path=str(args.out / f"after-result-{index:02d}.png"))
                print("after-result", index, page.evaluate("""() => {
                  const view = document.querySelector('#quest-map-view');
                  return view && [view.dataset.adventureState, document.querySelector('#quest-map-battle')?.dataset.outcomeState];
                }"""), flush=True)
        if args.treasure:
            # QuestTreasurePanel follows the result scene: confirm each result page, then save the turned card.
            panel, deadline = page.locator("#quest-map-treasure"), time.monotonic() + 90
            try:
                while time.monotonic() < deadline and (not panel.count() or panel.get_attribute("data-state") != "ready"):
                    confirm = page.locator("#quest-battle-result-ok:not([disabled])")
                    if confirm.count() and confirm.is_visible():
                        confirm.click()
                    page.wait_for_timeout(500)
                expect(panel).to_have_attribute("data-state", "ready", timeout=cm.TIMEOUT)
            finally:
                (args.out / "wire-after.json").write_text(json.dumps(page.evaluate("globalThis.__wire ?? []")))
            print("treasure", panel.evaluate("node => JSON.stringify(node.dataset)"), flush=True)
            page.screenshot(path=str(args.out / "quest-treasure.png"))
            page.locator("#quest-map-treasure-ok").click()
            page.wait_for_timeout(1500)
            page.screenshot(path=str(args.out / "quest-treasure-confirmed.png"))
        if args.lobby_notices:
            # LobbyNotice queues the achievements cleared during the Quest; they open one by one in the lobby.
            quiet = time.monotonic()
            while time.monotonic() - quiet < 6:
                for selector in ("#quest-battle-result-ok:not([disabled])", "#quest-map-treasure-ok", "#quest-map-settlement-ok"):
                    button = page.locator(selector)
                    if button.count() and button.is_visible():
                        button.click()
                        quiet = time.monotonic()
                page.wait_for_timeout(500)
            page.locator("#quest-map-back").click()
            quiet, shown = time.monotonic(), 0
            while time.monotonic() - quiet < 8:
                notice = page.locator('#lobby-achievement-notice[open][data-state="ready"]')
                if notice.count() and notice.is_visible():
                    shown += 1
                    page.wait_for_timeout(400)
                    page.screenshot(path=str(args.out / f"lobby-notice-{shown:02d}.png"))
                    notice.locator("#lobby-achievement-notice-ok").click()
                    quiet = time.monotonic()
                page.wait_for_timeout(250)
            print("lobby notices", shown, flush=True)
            page.wait_for_timeout(2500)
            page.screenshot(path=str(args.out / "list-after.png"))
        if args.change_frames:
            windows = change_windows
            kept = [(at, data) for at, data in screencast
                    if any(window[0] - 0.3 <= at <= (window[1] if len(window) > 1 else window[0]) + 0.3 for window in windows)]
            for number, (at, data) in enumerate(kept, 1):
                (args.out / f"change-{number:03d}.jpg").write_bytes(b64decode(data))
            print("change windows", windows, "frames", len(kept), flush=True)
        browser.close()


if __name__ == "__main__":
    main()
