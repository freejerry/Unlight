#!/usr/bin/env python3
"""Replay and measure the native host's arrows from the captured stock Ruby Move."""
import argparse
import base64
import json
import subprocess
from collections import deque
from itertools import groupby
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--capture", type=Path)
parser.add_argument("--opposed", action="store_true", help="Replay the captured 1vs1 opposed movement.")
parser.add_argument("--open-cards", action="store_true", help="Check the three opponent card faces during the opposed Move.")
parser.add_argument("--range-entrance", choices=("short", "middle", "long", "hiding"), nargs="?", const="long",
                    help="Check a range banner in its original Move or fog replay.")
parser.add_argument("--fog-exit", action="store_true", help="Check the removal of the foe's fog silhouettes.")
parser.add_argument("--fog-light", action="store_true", help="Check the red fog-silhouette tint.")
timer_modes = parser.add_mutually_exclusive_group()
timer_modes.add_argument("--move-timer", action="store_true", help="Check the first Move clock's entrance.")
timer_modes.add_argument("--move-input-entrance", action="store_true",
                         help="Check the hand and Done input boundary on the first two original Move phases.")
timer_modes.add_argument("--combat-timer", choices=("host", "guest", "next-exchange"),
                         help="Check the first Attack or Defense clock, or the second exchange reentry.")
parser.add_argument("--combat-input-entrance", action="store_true",
                    help="With --combat-timer, check input during the entrance and replay the original Done.")
args = parser.parse_args()
if args.combat_input_entrance and not args.combat_timer:
    parser.error("--combat-input-entrance requires --combat-timer")
timer_probe = args.move_timer or args.combat_timer
combat_role = {"host": "attack", "guest": "defense", "next-exchange": "attack"}.get(args.combat_timer)
next_exchange = args.combat_timer == "next-exchange"
role = "guest" if args.combat_timer == "guest" else "host"
if (timer_probe or args.move_input_entrance) and (args.fog_light or args.fog_exit or args.opposed or args.open_cards or args.range_entrance):
    parser.error("The clock checks use their own original Game replays")
if args.fog_light and (args.fog_exit or args.opposed or args.open_cards or args.range_entrance):
    parser.error("--fog-light uses its own original Game replay")
if args.fog_exit and (args.opposed or args.open_cards or args.range_entrance):
    parser.error("--fog-exit uses its own original Game replay")
if args.open_cards and not args.opposed:
    parser.error("--open-cards requires --opposed")
if args.range_entrance and (args.range_entrance == "long") != args.opposed:
    parser.error("Only the long range fixture requires --opposed")
if args.open_cards and args.range_entrance:
    parser.error("Choose one capture target")

# Game host through the first Move in native-duel-reward-items/proof.json (Ruby 015d92e).
# The host stays put and the opponent plays card #30, for powers (0, -2).
packets = [
    "CS 0007",
    "SC 000d01",
    "SC 000e0000000d322c34342c31372c34322c32310000001f05",
    "SC 000f0000000236330000000101",
    "SC 0010",
    "CS 000800",
    "SC 001e0100",
    "SC 001f000100000000",
    "CS 000b00000000",
    "SC 002501",
    "SC 002500",
    "SC 0011",
    "SC 002f0100",
    "SC 002801",
    "SC 001200010000000000000000000000023330000000047472756500fe0000",
]
opening = {"roomId": "move-arrows", "stage": 1, "rule": 1, "multi": False, "distance": 2,
           "deckSize": 57, "playerEventDeckSize": 18, "opponentEventDeckSize": 18,
           "playerCardIds": [21], "opponentCardIds": [1], "opponentPlayerId": 3, "opponentName": "訪客驗收"}

middle = args.range_entrance == "middle"
hiding = args.range_entrance == "hiding"
if hiding or args.fog_exit or args.fog_light:
    fixture = "match-fog-light.json" if args.fog_light else "match-fog-exit.json" if args.fog_exit else "match-fog-range.json"
    fog = json.loads((Path(__file__).with_name("fixtures") / fixture).read_text(encoding="utf-8"))
    opening, packets = fog["host"]["opening"], fog["host"]["packets"]
elif middle or timer_probe or args.move_input_entrance:
    # Original Game SC10 000a3205050200 establishes the starting deck counts and distance.
    opening.update(deckSize=50, playerEventDeckSize=5, opponentEventDeckSize=5)
    fixture = Path(__file__).with_name("fixtures") / "match-duel-traces.mjs"
    if args.move_input_entrance:
        opening.update(roomId="move-input-entrance", rule=0)
    trace = "originalTurnTwo" if next_exchange or args.move_input_entrance else "originalCombat" if combat_role else "originalMove"
    packets = json.loads(subprocess.check_output([
        "node", "--input-type=module", "--eval",
        "const [file, trace, role] = process.argv.slice(1); "
        "console.log(JSON.stringify((await import(file))[trace][role]));",
        fixture.resolve().as_uri(), trace, role,
    ]))
    if args.move_timer:
        packets = packets[:packets.index("SC 0010") + 1]
    elif combat_role:
        # Rebuild this opening from the captured Match SC6 and Game SC7/SC10.
        opening.update(roomId="timer-reentry" if next_exchange else "d9ef3f46dc1", rule=0)
        if args.combat_timer == "guest":
            opening.update(playerCardIds=[1], opponentCardIds=[21], opponentPlayerId=2, opponentName="館舍驗收")
        end = "SC 001501" if combat_role == "attack" else "SC 001701"
        entrance = packets.index(end)
        if args.combat_input_entrance:
            finish = "CS 001200000000" if combat_role == "attack" else "CS 001300000000"
            done = packets.index(finish, entrance + 1)
            assert packets[done + 1] == ("SC 002601" if combat_role == "attack" else "SC 002701")
            entrance_write_index = sum(frame.startswith("CS ") for frame in packets[:entrance])
            packets = packets[:done + 2]
        else:
            packets = packets[:entrance + 1]
elif args.opposed:
    trace = json.loads((Path(__file__).parent / "fixtures/match-opposed-move.json").read_text(encoding="utf-8"))
    packets = trace["traces"]["host"]["packets"]
    player_power, foe_power = trace["traces"]["host"]["power"]
    pair_count = min(abs(player_power), abs(foe_power))

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium, args=["--disable-gpu", "--renderer-process-limit=1"])
    page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="no-preference")
    entry = f"http://127.0.0.1:{args.port}/match-move-arrows-fixture"
    page.route(entry, lambda route: route.fulfill(
        content_type="text/html", body='<!doctype html><link rel="stylesheet" href="/source-login/quest-map.css">'
        '<main id="stage"><button id="login-submit"></button><div id="match"></div></main>',
    ))
    page.goto(entry)
    screen = None
    frames = deque(maxlen=160)

    def start_capture():
        session = page.context.new_cdp_session(page)

        def on_frame(frame):
            frames.append((frame["metadata"].get("timestamp", 0) * 1000, frame["data"]))
            session.send("Page.screencastFrameAck", {"sessionId": frame["sessionId"]})

        session.on("Page.screencastFrame", on_frame)
        session.send("Page.startScreencast", {"format": "jpeg", "quality": 88})
        return session

    if (hiding or args.fog_light or (timer_probe and not next_exchange)) and args.capture:
        screen = start_capture()
    page.evaluate("""async ({ opening, packets, opposed, capture, openCards, rangeEntrance, fogExit, fogLight, timerProbe, combatRole, role, nextExchange, moveInput, combatInput }) => {
      const { prepareMatchOpening } = await import('/source-login/match-duel.js');
      const { observeGameDuel } = await import('/session.js');
      const { encodeCommand, readReply } = await import('/wire.js');
      const body = line => Uint8Array.from(line.slice(3).match(/../g), byte => parseInt(byte, 16));
      const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      const observers = new Set();
      const writes = [];
      const attempts = window.gameWriteAttempts = [];
      let cursor = 0;
      let receivedMiddle = false;
      let moveReceipts = 0;
      function receive(frame) {
        const bytes = body(frame);
        const command = readReply(bytes).command;
        if (frame === 'SC 002802') receivedMiddle = true;
        for (const observer of [...observers]) {
          if (observer.commands.includes(command)) observer.receive(readReply(bytes));
        }
      }
      const socket = {
        closed: new Promise(() => {}), assertOpen() {},
        observe(commands, receive) {
          const observer = { commands, receive };
          observers.add(observer);
          return () => observers.delete(observer);
        },
        send(command, fields) {
          const sent = 'CS ' + hex(encodeCommand(command, fields).slice(2, -1));
          attempts.push(sent);
          if (sent !== packets[cursor]) throw new Error(`Expected ${packets[cursor]}, got ${sent}`);
          writes.push(sent);
          const start = ++cursor;
          while (packets[cursor]?.startsWith('SC ')) cursor++;
          queueMicrotask(() => {
            for (const frame of packets.slice(start, cursor)) {
              if (moveInput && frame === 'SC 0010' && ++moveReceipts === 2) {
                window.releaseSecondMove = () => {
                  receive(frame);
                  delete window.releaseSecondMove;
                };
              } else receive(frame);
            }
          });
        }
      };
      window.gameWrites = writes;
      const arrows = window.arrowTweens = [];
      window.arrowPauses = [];
      window.arrowWaits = [];
      const schedule = window.setTimeout;
      window.setTimeout = function (callback, delay, ...args) {
        if (delay >= 400 && document.getElementById('quest-battle-move-arrows')) window.arrowWaits.push(delay);
        return schedule.call(this, callback, delay, ...args);
      };
      const faces = window.openedFaces = [];
      const scales = window.openingScales = [];
      const foeCard = '#quest-battle-opponent-table .quest-battle-reveal-card';
      const rangeFrames = window.rangeFrames = [];
      const standMoves = window.standMoves = [];
      const copiesLeaving = window.copiesLeaving = [];
      const copiesMoving = window.copiesMoving = [];
      const exchangeFilter = nextExchange ? '[data-exchange-index="2"]' : '';
      const moveEntrances = window.moveEntrances = {};
      const timerSelector = combatRole
        ? `[data-combat-role="${combatRole}"]${exchangeFilter} #quest-battle-combat-time` : '#quest-battle-move-time';
      if (timerProbe) {
        const samples = window.phaseTimerSamples = [];
        window.phaseTimerTweens = [];
        const sample = () => {
          const gauges = Array.from(document.querySelectorAll(timerSelector + ' ~ .quest-battle-time-gauge'));
          const at = performance.timeOrigin + performance.now();
          if (gauges.length) {
            const display = gauges[0].closest('.quest-battle-phase-timer') ?? gauges[0];
            samples.push({ at, opacity: Number(getComputedStyle(display).opacity),
              ratios: gauges.map(gauge => Number(gauge.style.transform.slice(7, -1))) });
          }
          if (!samples.length || at - samples[0].at < 600) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      }
      if (fogLight) {
        const samples = window.fogLightSamples = [];
        const picture = (battle, distance) => {
          const position = distance === 2 ? ':not([data-fog-copy])' : `[data-fog-copy="${distance}"]`;
          const image = battle.querySelector(`img[data-side="opponent"][data-stand-offset-x]${position}`);
          if (!image) return null;
          const { filter, opacity } = getComputedStyle(image);
          const id = /#([^")']+)/.exec(filter)?.[1];
          const matrix = id && document.getElementById(id)?.querySelector('feColorMatrix');
          const values = matrix?.getAttribute('values').trim().split(/\\s+/).map(Number);
          const gray = filter.startsWith('brightness(') ? Number.parseFloat(filter.slice(11)) : 1;
          return { color: values ? [values[0], values[6], values[12]] : [gray, gray, gray], opacity: Number(opacity) };
        };
        const sample = () => {
          const battle = document.querySelector('#quest-map-battle[data-opponent-in-fog="true"]');
          const stands = battle && [1, 2, 3].map(distance => picture(battle, distance));
          const at = performance.timeOrigin + performance.now();
          if (stands?.every(Boolean)) samples.push({ at, stands });
          if (!samples.length || at - samples[0].at < 215) requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      }
      if (rangeEntrance) {
        const { stageFramesBetween } = await import('/source-login/stage-clock.js');
        let start;
        let currentImage;
        let track = 0;
        const distance = ['short', 'middle', 'long', 'hiding'].indexOf(rangeEntrance) + 1;
        new MutationObserver(() => {
          if (rangeEntrance === 'middle' && !receivedMiddle) return;
          const battle = document.querySelector(`#quest-map-battle[data-distance="${distance}"]`);
          const image = battle?.querySelector('.quest-battle-range');
          if (!image) return;
          const file = new URL(image.src).pathname.split('/').at(-1);
          const last = rangeFrames.at(-1);
          const at = performance.now();
          if (image !== currentImage) {
            currentImage = image;
            start = at;
            track++;
          } else if (last?.file === file && last.hidden === image.hidden) {
            return;
          }
          rangeFrames.push({ file, hidden: image.hidden, track, moveResult: battle.dataset.moveResult,
            at: performance.timeOrigin + at, stageFrames: stageFramesBetween(start, at), imageWidth: image.naturalWidth });
        }).observe(document.body, { childList: true, subtree: true, attributes: true,
          attributeFilter: ['data-distance', 'src', 'hidden'] });
      }
      if (openCards) {
        new MutationObserver(changes => {
          for (const change of changes) {
            if (!(change.target instanceof Element) || !change.target.matches(foeCard) || !change.removedNodes.length) continue;
            for (const face of change.addedNodes) {
              if (face.nodeName !== 'CANVAS' || !face.offsetWidth) continue;
              const card = change.target;
              const row = [...card.parentElement.children];
              const order = node => (Number.parseInt(getComputedStyle(node).zIndex, 10) || 0) * row.length + row.indexOf(node);
              faces.push({ id: Number(card.dataset.cardId), at: performance.now(),
                timeOrigin: performance.timeOrigin, width: face.getBoundingClientRect().width / face.offsetWidth,
                slot: Number.parseFloat(card.style.left), atop: row.every(node => order(node) <= order(card)) });
            }
          }
        }).observe(document.body, { childList: true, subtree: true });
      }
      const native = Element.prototype.animate;
      Element.prototype.animate = function (frames, timing) {
        const animation = native.call(this, frames, timing);
        if (moveInput && this.classList.contains('quest-battle-phase-timer') && this.querySelector('#quest-battle-move-time')) {
          const turn = this.closest('#quest-map-battle').dataset.turn;
          animation.pause();
          animation.currentTime = 100;
          moveEntrances[turn] = { animation, display: this, duration: timing.duration, frames };
        }
        if (timerProbe && this.classList.contains('quest-battle-phase-timer') && this.querySelector(timerSelector)) {
          window.phaseTimerTweens.push({ frames, timing, at: performance.timeOrigin + performance.now() });
        }
        if (combatInput && !window.combatInputEntrance && timing.duration === 300
          && this.classList.contains('quest-battle-phase-timer') && this.querySelector(timerSelector)) {
          const stage = this.closest('#quest-map-battle');
          if (stage.dataset.combatRole !== combatRole || (nextExchange && stage.dataset.exchangeIndex !== '2')) return animation;
          animation.pause();
          animation.currentTime = 100;
          window.combatInputEntrance = { animation, duration: timing.duration };
        }
        if (fogExit && this.dataset.fogCopy) {
          const copy = Number(this.dataset.fogCopy);
          const at = performance.timeOrigin + performance.now();
          if (frames.at(-1).opacity === 0) copiesLeaving.push({ copy, at, duration: timing.duration });
          if (frames.at(-1).left) {
            const offset = Number(this.dataset.standOffsetX);
            copiesMoving.push({ copy, at, duration: timing.duration, easing: timing.easing,
              positions: frames.map(frame => Number.parseFloat(frame.left) - offset) });
          }
        }
        if (receivedMiddle && this.matches('[data-stand-offset-x]') && frames.some(frame => frame.left !== undefined)) {
          standMoves.push(frames);
        }
        if (openCards && this.closest(foeCard) && frames?.[0]?.scale !== undefined) scales.push({ frames, timing });
        if (!this.closest('#quest-battle-move-arrows')) return animation;
        const tween = { frames, timing, x: this.style.left, group: this.id === 'quest-battle-move-arrows',
                        start: performance.now() };
        arrows.push(tween);
        const paired = frames.at(-1).translate !== undefined;
        if (paired) {
          animation.finished.then(() => { tween.end = performance.now(); }, () => {});
        }
        if ((opposed && paired) || (!opposed && capture && arrows.length <= 2)) {
          animation.pause();
          animation.currentTime = opposed ? 150 : 190;
          window.arrowPauses.push(animation);
        }
        return animation;
      };
      const { signal } = new AbortController();
      const play = observeGameDuel(socket, opening, { signal });
      const player = role === 'guest' ? { id: 3, name: '訪客驗收' } : { id: 2, name: '館舍驗收' };
      const players = [player, { id: opening.opponentPlayerId, name: opening.opponentName }];
      const room = { id: opening.roomId, players: role === 'guest' ? players.reverse() : players };
      const render = await prepareMatchOpening({ role, opening, play, room }, {
        document, signal, session: { async readMatchRoomAvatar() { return { equippedPartIds: [] }; } }
      });
      await render(document.querySelector('#match'));
    }""", {"opening": opening, "packets": packets, "opposed": args.opposed, "capture": bool(args.capture), "openCards": args.open_cards,
           "rangeEntrance": args.range_entrance, "fogExit": args.fog_exit, "fogLight": args.fog_light,
           "timerProbe": bool(timer_probe), "combatRole": combat_role, "role": role, "nextExchange": next_exchange,
           "moveInput": args.move_input_entrance, "combatInput": args.combat_input_entrance})
    page.locator('#quest-map-battle[data-phase="move"]').wait_for(timeout=18000)
    move_turns = []

    def probe_move_entrance(turn, direction):
        battle = page.locator(f'#quest-map-battle[data-turn="{turn}"]')
        if turn == 2:
            expect(battle).to_have_attribute("data-draw-state", "awaiting-move", timeout=18000)
            expect(battle.locator("#quest-battle-player-hand [data-card-id]")).to_have_count(6)
            expect(battle.locator("#quest-battle-move-time")).to_have_count(0)
            expect(battle.locator('[data-move-command="done"]')).to_be_hidden()
            page.evaluate("() => window.releaseSecondMove()")
        page.wait_for_function("turn => Boolean(window.moveEntrances[turn])", arg=turn, timeout=18000)
        inspection = page.evaluate("""({turn, direction}) => {
          const {animation, display, duration, frames} = window.moveEntrances[turn];
          const battle = display.closest('#quest-map-battle');
          const card = battle.querySelector('#quest-battle-player-hand .quest-battle-card-primary');
          const rotate = battle.querySelector('#quest-battle-player-hand .quest-battle-card-rotate');
          const done = battle.querySelector('[data-move-command="done"]');
          const arrow = battle.querySelector(`[data-move-command="${direction}"]`);
          const disabled = node => node.getAttribute('aria-disabled') === 'true';
          return {turn, duration, frames, position: animation.currentTime, opacity: Number(getComputedStyle(display).opacity),
            gauge: display.querySelector('.quest-battle-time-gauge').style.transform, primary: disabled(card),
            rotate: disabled(rotate), rotateHidden: rotate.hidden, done: disabled(done), arrow: disabled(arrow)};
        }""", {"turn": turn, "direction": direction})
        print(json.dumps({"duringMoveEntrance": inspection}), flush=True)
        assert inspection["position"] == 100 and inspection["duration"] == 300
        assert inspection["frames"] == [{"opacity": 0}, {"opacity": 1}]
        assert 0 < inspection["opacity"] < 1 and inspection["gauge"] == "scaleX(1)"
        assert inspection["primary"] and inspection["rotate"] and inspection["rotateHidden"] and inspection["done"], inspection
        assert inspection["arrow"] is False
        if args.capture:
            path = args.capture.with_name(f"{args.capture.stem}-turn{turn}-100ms.jpg")
            page.screenshot(path=str(path), type="jpeg", quality=87)
        attempts = page.evaluate("window.gameWriteAttempts.length")
        # Native button click still goes through each real handler even when only aria-disabled guards it.
        page.evaluate("""() => {
          for (const selector of ['#quest-battle-player-hand .quest-battle-card-primary',
              '#quest-battle-player-hand .quest-battle-card-rotate', '[data-move-command="done"]']) {
            document.querySelector(selector).click();
          }
        }""")
        assert page.evaluate("window.gameWriteAttempts.length") == attempts
        battle.locator(f'[data-move-command="{direction}"]').click()
        expect(battle).to_have_attribute("data-direction", "0" if direction == "stay" else "-1")
        expect(battle.locator('[data-move-command="done"]')).to_have_attribute("aria-disabled", "true")
        page.evaluate("turn => window.moveEntrances[turn].animation.finish()", turn)
        expect(battle.locator('[data-move-command="done"]')).to_have_attribute("aria-disabled", "false")
        expect(battle.locator("#quest-battle-player-hand .quest-battle-card-primary").first).to_have_attribute("aria-disabled", "false")
        if args.capture:
            path = args.capture.with_name(f"{args.capture.stem}-turn{turn}-ready.jpg")
            page.screenshot(path=str(path), type="jpeg", quality=87)
        move_turns.append(inspection)
    def probe_combat_input():
        page.wait_for_function("() => Boolean(window.combatInputEntrance)", timeout=18000)
        inspection = page.evaluate("""() => {
          const { animation, duration } = window.combatInputEntrance;
          const hand = document.getElementById('quest-battle-player-hand');
          const card = hand.querySelector('.quest-battle-card-primary');
          const rotate = hand.querySelector('.quest-battle-card-rotate');
          const done = document.querySelector('[data-combat-command="done"]');
          const disabled = node => node.getAttribute('aria-disabled');
          return { position: animation.currentTime, duration, input: [disabled(card), disabled(rotate), disabled(done)],
            rotateHidden: rotate.hidden, doneVisible: Boolean(done.offsetWidth), tabIndex: card.tabIndex };
        }""")
        attempts = page.evaluate("window.gameWriteAttempts.length")
        page.evaluate("""() => {
          for (const selector of ['#quest-battle-player-hand .quest-battle-card-primary',
              '#quest-battle-player-hand .quest-battle-card-rotate', '[data-combat-command="done"]']) {
            document.querySelector(selector).click();
          }
        }""")
        early = page.evaluate("window.gameWriteAttempts")[attempts:]
        print(json.dumps({"duringCombatEntrance": inspection, "earlyWriteAttempts": early}), flush=True)
        assert inspection == {"position": 100, "duration": 300, "input": ["true"] * 3,
                              "rotateHidden": True, "doneVisible": True, "tabIndex": -1}, inspection
        assert not early, early
        if args.capture:
            page.screenshot(path=args.capture, type="jpeg", quality=87)
        page.evaluate("() => window.combatInputEntrance.animation.finish()")
        expect(page.locator('[data-combat-command="done"]')).to_have_attribute("aria-disabled", "false")
        if args.capture:
            ready = args.capture.with_name(f"{args.capture.stem}-ready.jpg")
            page.screenshot(path=ready, type="jpeg", quality=87)

    expected_writes = [packet for packet in packets if packet.startswith("CS ")]
    for index, packet in enumerate(expected_writes[1:], 1):
        if args.combat_input_entrance and index == entrance_write_index:
            probe_combat_input()
        body = bytes.fromhex(packet[3:])
        command = int.from_bytes(body[:2], "big")
        if command == 8:
            direction = {255: "forward", 0: "stay", 1: "back"}[body[2]]
            if args.move_input_entrance:
                probe_move_entrance(len(move_turns) + 1, direction)
            else:
                page.locator(f'[data-move-command="{direction}"]').click()
        elif command in (9, 15, 17) or (args.combat_input_entrance and command == 13):
            card_id = int.from_bytes(body[2:6], "big")
            card = page.locator(f'#quest-battle-player-hand [data-card-id="{card_id}"]')
            if command == 17:
                expect(card.locator('.quest-battle-card-primary')).to_have_attribute('aria-disabled', 'false')
                card.locator('.quest-battle-card-rotate').evaluate('button => button.click()')
                expect(card).to_have_attribute('data-up', str(bool(body[-1])).lower())
                page.wait_for_timeout(300)
            else:
                primary = card.locator('.quest-battle-card-primary')
                expect(primary).to_have_attribute('aria-disabled', 'false')
                primary.click(position={"x": 27, "y": 18})
                page.locator(f'#quest-battle-player-table [data-card-id="{card_id}"]').wait_for()
                if not args.move_input_entrance:
                    page.wait_for_timeout(300)
        elif command == 10 or (args.combat_input_entrance and command in (14, 16)):
            card_id = int.from_bytes(body[2:6], "big")
            table = page.locator(f'#quest-battle-player-table [data-card-id="{card_id}"]')
            primary = table.locator('.quest-battle-card-primary')
            expect(primary).to_have_attribute('aria-disabled', 'false')
            primary.click(position={"x": 27, "y": 18})
            page.locator(f'#quest-battle-player-hand [data-card-id="{card_id}"]').wait_for()
            page.wait_for_timeout(300)
        elif command == 11:
            if (args.open_cards or args.range_entrance) and args.capture:
                screen = start_capture()
            page.locator('[data-move-command="done"]').click()
        elif command in (18, 19) and (args.fog_exit or next_exchange or args.move_input_entrance or args.combat_input_entrance):
            done = page.locator('[data-combat-command="done"]')
            expect(done).to_have_attribute("aria-disabled", "false", timeout=15000)
            if args.capture and index == len(expected_writes) - 1 and not args.move_input_entrance:
                screen = start_capture()
            done.click()
        else:
            raise ValueError(f"Unsupported Move replay command {packet}")
    if args.combat_input_entrance:
        writes = page.evaluate("window.gameWrites")
        assert writes == expected_writes
        print(json.dumps({"combatRole": combat_role, "writes": writes}))
        browser.close()
        raise SystemExit(0)
    if args.move_input_entrance:
        assert [state["turn"] for state in move_turns] == [1, 2]
        assert page.evaluate("window.gameWriteAttempts") == expected_writes
        print(json.dumps({"writes": expected_writes, "testedMoveTurns": move_turns}))
        browser.close()
        raise SystemExit(0)
    if timer_probe:
        page.wait_for_function("window.phaseTimerSamples.at(-1)?.at - window.phaseTimerSamples[0]?.at >= 590",
                               timeout=15000)
        samples = page.evaluate("window.phaseTimerSamples")
        fades = page.evaluate("window.phaseTimerTweens")
        writes = page.evaluate("window.gameWrites")
        if screen:
            screen.send("Page.stopScreencast")
            start = samples[0]["at"]
            partial = [sample for sample in samples if 0.2 <= sample["opacity"] <= 0.8]
            target = start + (220 if combat_role and not next_exchange else 100)
            if partial:
                target = min(partial, key=lambda sample: abs(sample["opacity"] - 0.5))["at"]
            timestamp, frame = min((frame for frame in frames if frame[0] >= start),
                                   key=lambda frame: abs(frame[0] - target))
            args.capture.write_bytes(base64.b64decode(frame))
        else:
            timestamp = start = 0
        print(json.dumps({"writes": writes, "role": combat_role or "move", "samples": samples, "fades": fades,
                          "captureOffsetMs": timestamp - start if screen else None}))
        browser.close()
        assert writes == expected_writes
        assert all(sample["ratios"][0] == sample["ratios"][1] for sample in samples)
        running = next(sample for sample in samples if sample["ratios"][0] < 1)
        previously_visible = combat_role and not next_exchange
        if previously_visible:
            assert running["at"] - samples[0]["at"] >= 275, "Attack and Defense wait before shrinking."
            assert all(sample["opacity"] == 1 for sample in samples), "The visible clock stays visible."
        else:
            assert any(0 < sample["opacity"] < 1 for sample in samples), "The hidden clock fades back in."
            assert all(sample["ratios"] == [1, 1] for sample in samples if sample["opacity"] < 1)
        assert len(fades) == 1, "The original phase clock passes through its 300 ms tween."
        assert fades[0]["frames"] == [{"opacity": 1 if previously_visible else 0}, {"opacity": 1}]
        assert fades[0]["timing"]["duration"] == 300
        assert running["at"] - fades[0]["at"] >= 295, "PhaseTimer starts shrinking after its tween."
        raise SystemExit(0)
    if args.fog_light:
        page.wait_for_function("window.fogLightSamples.at(-1)?.at - window.fogLightSamples[0]?.at >= 200")
        samples = page.evaluate("window.fogLightSamples")
        writes = page.evaluate("window.gameWrites")
        if screen:
            screen.send("Page.stopScreencast")
            start = samples[0]["at"]
            in_progress = [sample for sample in samples if sample["stands"][0]["color"][1] > 0.12
                           and sample["stands"][0]["color"][0] > sample["stands"][0]["color"][1] + 0.02]
            target = min(in_progress, key=lambda sample: abs(sample["stands"][0]["opacity"] - 0.35))["at"] if in_progress else start + 54
            timestamp, frame = min((frame for frame in frames if frame[0] >= start),
                                   key=lambda frame: abs(frame[0] - target))
            args.capture.write_bytes(base64.b64decode(frame))
        else:
            timestamp = start = 0
        print(json.dumps({"writes": writes, "samples": samples, "captureOffsetMs": timestamp - start if screen else None}))
        browser.close()
        assert writes == expected_writes
        red = {"color": [0.8, 0.1, 0.1], "opacity": 0.5}
        black = {"color": [0, 0, 0], "opacity": 0.3}
        assert samples[-1]["stands"] == [red, red, black], "Only the original SC89 ranges 1 and 2 are illuminated."
        for index in (0, 1):
            intermediate = [sample["stands"][index] for sample in samples[:-1]]
            assert any(color["color"][0] > color["color"][1] + 0.02 and color["color"] != red["color"]
                       and abs(color["opacity"] - 0.5) > 0.015 for color in intermediate), (
                "Flash interpolates the selected fog silhouette's color and opacity before it reaches red."
            )
        raise SystemExit(0)
    if args.fog_exit:
        page.wait_for_function("window.copiesLeaving.length >= 2", timeout=15000)
        fades = page.evaluate("window.copiesLeaving")
        slides = page.evaluate("window.copiesMoving")
        copies = page.locator('#quest-map-battle [data-fog-copy]')
        expect(copies).to_have_count(0)
        distance = page.locator("#quest-map-battle").get_attribute("data-distance")
        writes = page.evaluate("window.gameWrites")
        if screen:
            screen.send("Page.stopScreencast")
            start = fades[0]["at"]
            timestamp, frame = min((frame for frame in frames if frame[0] >= start),
                                   key=lambda frame: abs(frame[0] - start - 225))
            args.capture.write_bytes(base64.b64decode(frame))
        else:
            timestamp = start = 0
        print(json.dumps({"writes": writes, "fades": fades, "slides": slides, "distance": distance,
                          "captureOffsetMs": timestamp - start if screen else None}))
        browser.close()
        assert writes == expected_writes and distance == "2"
        assert {fade["copy"] for fade in fades} == {1, 3}
        assert len(slides) == len(fades), "Each original fog copy moves as it fades out."
        for slide, fade in zip(slides, fades, strict=True):
            assert slide["copy"] == fade["copy"]
            assert slide["positions"] == [{1: 472, 3: 680}[slide["copy"]], 576]
            assert slide["duration"] == 300 and fade["duration"] == 500
            assert abs(slide["at"] - fade["at"]) < 50
        raise SystemExit(0)
    if args.opposed:
        page.wait_for_function("count => window.arrowPauses.length === 2 * count", arg=pair_count, timeout=12000)
        in_flight = page.evaluate("""window.arrowPauses.map(animation => {
          const target = animation.effect.target;
          const style = getComputedStyle(target);
          const origin = Number.parseFloat(target.style.left);
          return { origin, position: origin + Number.parseFloat(style.translate), opacity: Number(style.opacity),
                   delay: animation.effect.getTiming().delay };
        })""")
    elif middle:
        page.locator('#quest-map-battle[data-move-result="settled"]').wait_for(timeout=12000)
    elif not hiding:
        page.wait_for_function("window.arrowTweens.length >= 2", timeout=12000)
    faces = page.evaluate("window.openedFaces")
    scales = page.evaluate("window.openingScales")
    if args.range_entrance:
        final_file = f"quest-battle-range-{args.range_entrance}.png"
        page.wait_for_function("file => window.rangeFrames.at(-1)?.file === file", arg=final_file)
        range_frames = page.evaluate("window.rangeFrames")
        page.wait_for_function("document.querySelector('#quest-map-battle .quest-battle-range')?.naturalWidth > 0")
    capture_offset = None
    if screen:
        screen.send("Page.stopScreencast")
        if args.range_entrance:
            first = next((frame for frame in range_frames if frame["hidden"]), range_frames[0])
            start, offset = first["at"], 175
        else:
            start, offset = faces[0]["timeOrigin"] + faces[0]["at"], 25
        timestamp, frame = min((frame for frame in frames if frame[0] >= start),
                               key=lambda frame: abs(frame[0] - start - offset))
        capture_offset = timestamp - start
        args.capture.write_bytes(base64.b64decode(frame))
    elif args.capture:
        page.screenshot(path=args.capture)
    if hiding:
        fog_state = page.locator('#quest-map-battle').evaluate("""battle => ({
          distance: Number(battle.dataset.distance), truth: Number(battle.dataset.truthDistance),
          player: battle.dataset.playerInFog === 'true', opponent: battle.dataset.opponentInFog === 'true',
          mist: Boolean(battle.querySelector('.quest-battle-fog')),
          copies: [...new Set([...battle.querySelectorAll('[data-fog-copy]')].map(img => Number(img.dataset.fogCopy)))],
        })""")
        mist_motion = page.locator('.quest-battle-fog > div').evaluate("""tile => ({
          translate: getComputedStyle(tile).translate, animations: tile.getAnimations().length,
        })""")
    else:
        page.evaluate("window.arrowPauses.splice(0).forEach(animation => animation.play())")
        page.locator('#quest-map-battle[data-move-result="settled"]').wait_for(timeout=12000)
    moves = page.evaluate("window.arrowTweens")
    stand_moves = page.evaluate("window.standMoves")
    writes = page.evaluate("window.gameWrites")
    holds = page.evaluate("window.arrowWaits")
    print(json.dumps({"writes": writes, "arrows": moves, "holds": holds,
                      **({"inFlight": in_flight} if args.opposed else {}),
                      **({"fog": fog_state, "mistMotion": mist_motion} if hiding else {}),
                      **({"openedFaces": faces, "openingScales": scales, "captureOffsetMs": capture_offset}
                         if args.open_cards else {}),
                      **({"rangeFrames": range_frames, "standMoves": stand_moves, "captureOffsetMs": capture_offset}
                         if args.range_entrance else {})}))
    browser.close()

assert writes == expected_writes
if args.range_entrance:
    short = args.range_entrance == "short"
    stop = 21 if short else 17
    expected_files = [f"quest-battle-range-{args.range_entrance}-{frame:02}.png" for frame in range(2, stop)]
    tracks = [list(frames) for _, frames in groupby(range_frames, key=lambda frame: frame["track"])]
    if middle:
        # Distance 2 is already visible before the first acknowledgement is applied.
        tracks = [track for track in tracks if track[0]["hidden"]]
    assert len(tracks) == (2 if middle else 1), "Flash starts the range clip whenever this original scenario announces a distance."
    for track in tracks:
        assert [frame["file"] for frame in track] == [expected_files[0], *expected_files, final_file], (
            f"Flash RangeImage shows empty frame 1 and runs the {args.range_entrance} sprite through frame {stop}."
        )
        assert track[0]["hidden"] and all(not frame["hidden"] for frame in track[1:])
        first_visible_tick = 2 if short else 1
        # The fog event builds and styles the silhouettes before this observer measures the first frame.
        start_slack = 0.35 if hiding else 0.2
        for tick, frame in enumerate(track[1:], start=first_visible_tick):
            assert frame["stageFrames"] >= tick - start_slack, "An authored frame cannot appear before its stage tick."
            if not args.capture:
                assert frame["stageFrames"] <= tick + 3, "The range clip advances one frame per stage tick."
                assert frame["imageWidth"] > 0, "Each visible source frame has been loaded."
        assert track[-1]["stageFrames"] <= tick + 3
    if hiding:
        assert fog_state == {"distance": 4, "truth": 0, "player": False, "opponent": True, "mist": True, "copies": [1, 3]}
        assert mist_motion == {"translate": "none", "animations": 0}, "Flash NearBG holds the mist's first frame."
        assert not moves
        raise SystemExit(0)
    if middle:
        assert [track[0]["moveResult"] for track in tracks] == ["revealing", "sweeping"]
        assert not stand_moves, "Reannouncing distance 2 leaves both actors in place."
        assert not moves, "The original pair of ordinary cards yields no movement arrows."
        raise SystemExit(0)
if args.open_cards:
    assert [face["id"] for face in faces] == [37, 36, 25]
    assert all(face["width"] >= 0.98 for face in faces), "Flash shows each face at full width on opening."
    assert not scales, "The stopped Flash card-frame swap has no horizontal scale tween."
    assert [face["slot"] for face in faces] == [438, 378, 318], "Opening keeps each foe card in its original slot."
    assert all(face["atop"] for face in faces), "The opened card must paint above the other cards in its row."
    gaps = [later["at"] - earlier["at"] for earlier, later in zip(faces, faces[1:])]
    assert all(85 <= gap <= 150 for gap in gaps), "FoeHand schedules successive cards 100 ms apart."
    assert moves[0]["start"] - faces[-1]["at"] >= 385, "The last card's 100 ms slot and 300 ms hold precede the arrows."
if args.opposed:
    pair_moves = [move for move in moves if "translate" in move["frames"][-1]]
    player_x = [162 + index * 20 for index in range(abs(player_power))]
    foe_x = [598 - index * 20 for index in range(abs(foe_power))]
    expected_pairs = {
        x: {"delay": index * 100, "translate": f"{380 - x}px 0"}
        for side in (player_x, foe_x)
        for index, x in enumerate(reversed(side[-pair_count:]))
    }
    assert len(pair_moves) == pair_count * 2
    assert min(move["start"] for move in pair_moves) - moves[0]["start"] >= 455
    for move in pair_moves:
        original = expected_pairs[int(move["x"][:-2])]
        assert move["timing"]["delay"] == original["delay"]
        assert move["frames"][-1]["translate"] == original["translate"]
        assert move["timing"]["duration"] == 200 and move["timing"]["easing"] == "linear"
    for arrow in in_flight:
        fraction = (150 - arrow["delay"]) / 200
        assert abs(arrow["opacity"] - (1 - fraction)) < 0.001
        expected_x = arrow["origin"] + (380 - arrow["origin"]) * fraction
        assert abs(arrow["position"] - expected_x) < 0.05
    left_over = moves[abs(player_power) + abs(foe_power) + pair_count * 2:]
    assert {int(move["x"][:-2]) for move in left_over} == set(player_x + foe_x) - expected_pairs.keys()
    assert left_over and min(move["start"] for move in left_over) - max(move["end"] for move in pair_moves) >= 455
    assert holds == [470, 470]
    raise SystemExit(0)


if args.range_entrance == "short" and args.capture:
    assert holds.count(470) == 1
else:
    assert holds == [470]
shows, hides = moves[:2], moves[2:]
assert [(a["x"], a["timing"]["delay"]) for a in shows] == [("598px", 0), ("578px", 100)]
assert all(a["timing"]["easing"] == "linear" and a["timing"]["duration"] == 300 for a in shows)
for arrow in shows:
    start, peak, end = arrow["frames"]
    assert (start["opacity"], peak["opacity"], end["opacity"]) == (0, 1, 1)
    assert abs(peak["offset"] * arrow["timing"]["duration"] - 200) < 0.01
    assert "#ffff99" in peak["filter"] and "transparent" in end["filter"]
assert len(hides) == 2 and all(not a["group"] for a in hides)
assert all(a["timing"]["duration"] == 200 and a["timing"]["easing"] == "linear" for a in hides)
