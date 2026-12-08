#!/usr/bin/env python3
"""Spectate an original Ruby 1vs1 or 3vs3 Match from a third native client through WatchServer.

Two native players duel with every card, as `capture_match_3v3.py --aggressive` does. A third native account
enters the same channel, selects the full room, presses the original watch button and confirms. Its stage and the
decoded Watch peer frames are saved, so the replay can be compared with the original client's spectator view and
replayed offline. `--join-turn` waits for that turn of the live duel before the spectator confirms, and
`--join-phase moved` also waits for its combat.
The isolated channel must have watch_mode 1 (`--enable-watch` sets it in the isolated database only).
"""
import argparse
import json
import sqlite3
import subprocess
import time
from pathlib import Path
from secrets import token_hex

from playwright.sync_api import expect, sync_playwright

import capture_match_3v3 as cm
import capture_match_flash_guest as cf


def battle_state(page):
    return page.evaluate("""() => { const b = document.querySelector('#quest-map-battle'); if (!b) return null;
      const d = b.dataset; return [d.turn, d.phase, d.exchangePhase, d.outcomeState, d.watchFinish,
        b.querySelector('#quest-battle-bonus-meter')?.value ?? ''].join(' '); }""")


def buff_state(page):
    return page.evaluate("""() => { const d = document.querySelector('#quest-map-battle')?.dataset;
      return d ? `${d.playerBuffs ?? ''}|${d.opponentBuffs ?? ''}${d.phaseHp ? '|hp' : ''}` : null; }""")


def hover_buffs(page, out, prefix, role):
    """The Flex help of each shown icon: 0.5 s after the pointer rests on it, with its face at cursor + (14, 23)."""
    icons = page.locator(".quest-battle-buff:visible")
    stage = page.locator("#stage").bounding_box()
    for index in range(min(icons.count(), 4)):
        box = icons.nth(index).bounding_box()
        if not box or box["width"] < 40:
            continue
        page.mouse.move(box["x"] + 22, box["y"] + 12)
        page.wait_for_timeout(800)
        tip = page.locator(".quest-battle-buff-tooltip:visible")
        shown = tip.bounding_box() if tip.count() else None
        print(round(time.monotonic(), 1), role, "help", index,
              [round(box["x"] + 22 - stage["x"]), round(box["y"] + 12 - stage["y"])], tip.inner_text() if shown else None,
              shown and [round(shown["x"] - stage["x"], 2), round(shown["y"] - stage["y"], 2), shown["width"], shown["height"]],
              flush=True)
        page.screenshot(path=str(out / f"{prefix}-help{index}.png"))
    page.mouse.move(stage["x"] + 700, stage["y"] + 120)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4392)
    parser.add_argument("--server", type=Path, required=True, help="Isolated Ruby work dir containing app/server")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--rule", type=int, choices=(0, 1), default=0, help="0 for 1vs1, 1 for 3vs3")
    parser.add_argument("--join-turn", type=int, default=0)
    parser.add_argument("--join-shots", type=int, default=14, help="Stage shots 0.6 s apart right after a mid-duel join")
    parser.add_argument("--join-phase", default="", help="With --join-turn: also wait for this host phase, e.g. moved")
    parser.add_argument("--join-change", action="store_true",
                        help="3vs3: join while a player's character change chooser is open, a phase with no table to restate")
    parser.add_argument("--seconds", type=int, default=900)
    parser.add_argument("--enable-watch", action="store_true")
    parser.add_argument("--disable-watch", action="store_true",
                        help="Set watch_mode 0 (isolated database only) and check the full room offers neither button")
    parser.add_argument("--host-roster", default="", help="Character card IDs, e.g. 42 for a paralysis and poison feat")
    parser.add_argument("--guest-roster", default="")
    parser.add_argument("--passive-guest", action="store_true", help="Guest defends with no cards, so attack feats land")
    parser.add_argument("--host-attack-face", type=int, default=0,
                        help="Host turns one card to this type before each attack (4 move, 5 special) to meet a feat condition; "
                             "negative saves every card with it and two gun cards, passes each attack until the hand "
                             "holds two points of it and a weapon for the range, then attacks with the whole hand")
    parser.add_argument("--meek-host", action="store_true", help="Host never drops a card, so its characters fall")
    parser.add_argument("--meek-guest", action="store_true", help="Guest never drops a card, so the duel lasts")
    parser.add_argument("--guest-move-face", type=int, default=0,
                        help="Guest drops one card of this type in each Move phase (5 special), for a movement feat")
    parser.add_argument("--stay", action="store_true", help="Nobody steps forward, so the distance stays at middle range")
    parser.add_argument("--hover-buffs", action="store_true",
                        help="Rest the pointer on each shown status icon after its frame and capture the help it opens")
    parser.add_argument("--idle", choices=("host", "guest"), default="",
                        help="Leave this player to the phase timeouts (about 60 s each), so a join lands in a drop phase")
    parser.add_argument("--hold", choices=("host", "guest"), default="",
                        help="This player drops its cards but leaves OK to the phase timeout; a join waits for that drop")
    parser.add_argument("--join-role", choices=("attack", "defense"), default="",
                        help="With --hold: wait until that player holds its cards in this drop phase")
    parser.add_argument("--flash-port", type=int, default=0,
                        help="Flash gateway port: an original Flash spectator joins at the same point and its stage is saved")
    parser.add_argument("--flash-console", action="store_true",
                        help="With --flash-port: save the Flash spectator's log.writeLog lines to flash-console.txt")
    parser.add_argument("--drop-watch", type=int, default=0,
                        help="Close the spectators' Watch connection (12080) at this watch shot, Flash's too")
    parser.add_argument("--host-trace", action="store_true",
                        help="Save the native spectator's wire and battle DOM changes to watch-dom-trace.json every 30 s")
    parser.add_argument("--chromium", default="/opt/pw-browsers/chromium")
    args = parser.parse_args()
    origin = f"http://127.0.0.1:{args.port}"
    server = (args.server / "app/server").resolve()
    if args.enable_watch or args.disable_watch:
        with sqlite3.connect(server / "data/game_dev2.db") as db:
            db.execute("UPDATE channels SET watch_mode = ? WHERE id = 1", (0 if args.disable_watch else 1,))
    args.out.mkdir(parents=True, exist_ok=True)
    rosters = {"host": [1] if args.rule == 0 else [1, 41, 351], "guest": [21] if args.rule == 0 else [21, 141, 191],
               "watch": [31], **({"flash": [31]} if args.flash_port else {})}
    for role in ("host", "guest"):
        chosen = getattr(args, f"{role}_roster")
        if chosen:
            rosters[role] = [int(value) for value in chosen.split(",")]
    actors = {role: {"name": f"w{role[0]}" + token_hex(4), "password": token_hex(8),
                     "avatar": ("觀戰" if role == "watch" else "對戰") + token_hex(2).translate(cm.DIGITS),
                     "roster": roster} for role, roster in rosters.items()}
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(
            executable_path=args.chromium,
            args=["--autoplay-policy=no-user-gesture-required", "--use-gl=angle", "--use-angle=swiftshader"],
            ignore_default_args=["--enable-unsafe-swiftshader", "--mute-audio"])
        pages = {}
        for role, actor in actors.items():
            context = browser.new_context(viewport={"width": 780, "height": 680})
            page = context.new_page()
            cm.register(page, origin, actor["name"], actor["password"])
            try:
                cm.seed(server, actor["name"], actor["avatar"], actor["roster"])
            except subprocess.CalledProcessError as error:
                raise SystemExit(f"Fixture failed: {(error.stderr or error.stdout or '').strip()[-400:]}")
            if role == "flash":
                context.close()
                continue
            pages[role] = page
            if role == "watch" and args.drop_watch:
                page.add_init_script(cf.KEEP_SOCKETS)
            if role == "watch" and args.host_trace:
                page.add_init_script(cf.HOST_TRACE)
            cm.tap_wire(page, origin)
            cm.login(page, origin, actor["name"], actor["password"])
        for page in pages.values():
            cm.close_news(page)
        cm.open_match(pages, args.out)
        host, guest, watcher = pages["host"], pages["guest"], pages["watch"]
        host.locator("#lobby-match-create-room").click()
        expect(host.locator("#lobby-match")).to_have_attribute("data-phase", "create", timeout=cm.TIMEOUT)
        host.locator("#lobby-match-room-rule").click()
        host.locator(f"#lobby-match-room-rule-option-{args.rule}").click()
        host.locator("#lobby-match-create-submit").click()
        expect(host.locator("#lobby-match")).to_have_attribute("data-phase", "hosting", timeout=cm.TIMEOUT)
        room_id = host.locator("#lobby-match").get_attribute("data-host-room-id")
        flash = record = None
        if args.flash_port:
            # The Flash spectator needs about 100 s to reach the room list, so it enters before the duel starts.
            sink = None
            if args.flash_console:
                console_file = (args.out / "flash-console.txt").open("w", buffering=1)
                sink = lambda ms, level, text: console_file.write(f"{ms / 1000:10.3f} {level} {text}\n")
            flash = cf.flash_page(browser, f"http://127.0.0.1:{args.flash_port}", sink,
                                  cf.KEEP_SOCKETS if args.drop_watch else None)
            cf.flash_login(flash, actors["flash"]["name"], actors["flash"]["password"])
            record = cf.Recorder(flash, args.out, every=1.0)
            record(force=True)
        row = guest.locator(f'[data-room-id="{room_id}"]')
        expect(row).to_be_visible(timeout=cm.TIMEOUT)
        row.click()
        guest.locator("#lobby-match-join-room").click()
        players = {"host": host, "guest": guest}
        for page in players.values():
            expect(page.locator("#quest-map-battle")).to_be_visible(timeout=60000)
        players.pop(args.idle, None)
        buff_seen, buff_shots = {}, [0]
        hold = {args.hold: None} if args.hold else None
        meek = (*(("guest",) if args.meek_guest else ()), *(("host",) if args.meek_host else ()))

        def shoot_buffs():
            # Status icons: one frame per actor each time its presented status list changes.
            for role, page in pages.items():
                state = buff_state(page)
                if state is None or state == buff_seen.get(role, "|"):
                    continue
                buff_seen[role] = state
                buff_shots[0] += 1
                print(round(time.monotonic(), 1), role, "buffs", state, flush=True)
                if not state.endswith("|hp"):
                    page.wait_for_timeout(300)  # A damage number is caught as it lands; an icon after its tween.
                page.screenshot(path=str(args.out / f"buff-{buff_shots[0]:03d}-{role}.png"))
                if args.hover_buffs and state.strip("|") and not state.endswith("|hp"):
                    hover_buffs(page, args.out, f"buff-{buff_shots[0]:03d}-{role}", role)
            if record:
                record()
        if args.join_turn or args.join_change:
            deadline = time.monotonic() + args.seconds
            def waiting():
                if args.join_change:
                    return not any(page.locator("#quest-battle-character-change").count()
                                   and page.locator("#quest-battle-character-change").is_visible() for page in players.values())
                turn, phase = ((battle_state(host) or "0 ").split(" ") + [""])[:2]
                if int(turn or 0) < args.join_turn or (args.join_phase and phase != args.join_phase):
                    return True
                held = hold[args.hold] if hold else None
                return bool(hold) and (held is None or int(held[0]) < args.join_turn
                                       or (args.join_role and held[2] != args.join_role))
            while waiting():
                assert time.monotonic() < deadline, "The live duel never reached the join point"
                assert "terminal" not in (battle_state(host) or ""), "The live duel ended before the join point"
                cm.play_to_finish(players, args.out, seconds=1 if args.join_phase else 3, aggressive=True, passive_guest=args.passive_guest,
                                  on_tick=shoot_buffs, attack_face={"host": args.host_attack_face}, hold=hold, meek=meek,
                                  move_face={"guest": args.guest_move_face}, stay=args.stay, keep_chooser=args.join_change)

        if flash:
            # MatchView: the full room's row, RoomJoinButton in its watch state, then WatchConfirmPanel's Yes.
            cf.at(flash, 185, 68, 1500)
            record(force=True)
            cf.at(flash, 440, 294, 1000)
            record(force=True)
            cf.at(flash, 325, 341, 200)
        # The spectator selects the full room: MatchView shows the watch button instead of join.
        watch_row = watcher.locator(f'[data-room-id="{room_id}"]')
        expect(watch_row).to_be_visible(timeout=cm.TIMEOUT)
        watch_row.click()
        expect(watcher.locator("#lobby-match-join-room")).to_be_hidden()
        if args.disable_watch:
            # MatchView.roomClickHandler shows the watch button only when the channel's watchMode is WATCH_MODE_ON.
            watcher.wait_for_timeout(1000)
            expect(watcher.locator("#lobby-match-watch-room")).to_be_hidden()
            watcher.screenshot(path=str(args.out / "01-no-watch-button.png"))
            if flash:
                flash.screenshot(path=str(args.out / "01-flash-no-watch-button.png"))
            print("watch_mode 0: the full room shows neither join nor watch")
            return
        expect(watcher.locator("#lobby-match-watch-room")).to_be_visible()
        watcher.screenshot(path=str(args.out / "01-watch-button.png"))
        watcher.locator("#lobby-match-watch-room").click()
        expect(watcher.locator("#lobby-match-watch-confirm")).to_be_visible()
        watcher.screenshot(path=str(args.out / "02-watch-confirm.png"))
        watcher.locator("#lobby-match-watch-yes").click()
        expect(watcher.locator("#quest-map-battle")).to_be_visible(timeout=60000)
        watcher.screenshot(path=str(args.out / "03-watch-opening.png"))
        if args.join_change or args.join_turn:
            # The restated hand is dealt before anything else of the joined turn shows.
            # With --join-change the players keep their selector open, so shots go on for a while after the deal.
            after = 0
            for index in range(40 if args.join_change else args.join_shots):
                state = watcher.evaluate("""() => { const b = document.querySelector('#quest-map-battle');
                  return [b.dataset.audienceJoin, b.dataset.audienceHold, b.dataset.turn, b.dataset.phase,
                    document.querySelectorAll('#quest-battle-player-hand > *').length,
                    document.querySelector('#quest-battle-opponent-hand')?.dataset.count,
                    document.querySelector('#quest-battle-opponent-table')?.dataset.count,
                    document.querySelector('#quest-battle-character-change')?.dataset.state ?? 'no-selector'].join(' '); }""")
                print(round(time.monotonic(), 1), "watch join", state, flush=True)
                watcher.screenshot(path=str(args.out / f"03-watch-join-{index:02d}.png"))
                watcher.wait_for_timeout(600)
                after += state.startswith("held")
                if args.join_change and after >= 6:
                    break
        # ChatArea in watch mode: cs_audience_channel_in at init, then lines reach this room's spectators only.
        line = f'{actors["watch"]["avatar"]}:觀戰聊天'
        watcher.locator("#quest-battle-chat-input").fill("觀戰聊天")
        watcher.locator("#quest-battle-chat-input").press("Enter")
        expect(watcher.locator('.quest-battle-game-log-line[data-kind="chat"]')).to_have_text(line, timeout=cm.TIMEOUT)
        watcher.screenshot(path=str(args.out / "04-watch-chat.png"))
        for page in (host, guest):
            assert page.locator('.quest-battle-game-log-line[data-kind="chat"]').count() == 0

        shots, last, trace_saved = 0, None, [time.monotonic()]
        deadline = time.monotonic() + args.seconds
        while time.monotonic() < deadline:
            cm.play_to_finish(players, args.out, seconds=3, aggressive=True, passive_guest=args.passive_guest,
                                  on_tick=shoot_buffs, attack_face={"host": args.host_attack_face}, hold=hold, meek=meek,
                                  move_face={"guest": args.guest_move_face}, stay=args.stay)
            state = battle_state(watcher)
            if args.host_trace and time.monotonic() - trace_saved[0] > 30:
                trace_saved[0] = time.monotonic()
                (args.out / "watch-dom-trace.json").write_text(json.dumps(watcher.evaluate(
                    "({ wire: globalThis.__wire ?? [], trace: globalThis.__trace ?? [] })")))
            if state != last:
                last = state
                shots += 1
                print(round(time.monotonic(), 1), "watch", state, flush=True)
                watcher.wait_for_timeout(500)  # Card backs paint shortly after the state attribute changes.
                chooser = watcher.evaluate("""() => Array.from(document.querySelectorAll('[data-character-change-card]'), node => {
                  const canvas = node.querySelector('canvas');
                  return [node.dataset.slot, node.dataset.cardId, node.hidden, canvas?.hidden, node.firstElementChild?.dataset.face].join(':'); }).join(' ')""")
                if chooser:
                    print(round(time.monotonic(), 1), "watch chooser", chooser, flush=True)
                watcher.screenshot(path=str(args.out / f"watch-{shots:03d}.png"))
                if shots == args.drop_watch:
                    print(round(time.monotonic(), 1), "watch dropped", cf.drop_socket(watcher, 12080),
                          cf.drop_socket(flash, 12080) if flash else "", flush=True)
            if watcher.locator("#lobby-match").is_visible():
                break
        watcher.screenshot(path=str(args.out / "99-watch-returned.png"))
        wire = watcher.evaluate("globalThis.__wire ?? []")
        host_wire = host.evaluate("globalThis.__wire ?? []")
        browser.close()
    (args.out / "host-wire.json").write_text(json.dumps(host_wire))
    peers = {entry["peer"] for entry in wire if entry["dir"] == "CS" and entry["data"].startswith("0004")
             and len(entry["data"]) == 4 + 4 + 22}
    trace = [f'{entry["dir"]} {entry["data"]}' for entry in wire if entry["peer"] in peers]
    (args.out / "watch-trace.json").write_text(json.dumps({"actors": actors, "room": room_id, "trace": trace},
                                                          ensure_ascii=False, indent=1))
    print(len(trace), "watch frames")


if __name__ == "__main__":
    main()
