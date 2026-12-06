#!/usr/bin/env python3
"""Replay the original Game SC26 and measure the pause from the landed roll to result."""
import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--capture", type=Path)
parser.add_argument("--phase-timer-hide", action="store_true", help="Check the PhaseTimer fade after the two SC25 sweeps.")
parser.add_argument("--drop-table-hide", action="store_true", help="Check the SC25 table artwork fade alongside PhaseTimer.")
args = parser.parse_args()
phase_timer_hide = args.phase_timer_hide or args.drop_table_hide
source = (Path(__file__).parent / "fixtures/match-duel-traces.mjs").read_text(encoding="utf-8")
section = source.split("export const originalCombat", 1)[1].split("guest: Object.freeze", 1)[0]
packets = re.findall(r"'((?:SC|CS) [0-9a-f]+)'", section)
packets = packets[:next(i for i, packet in enumerate(packets) if packet.startswith("SC 001a")) + 1]
opening = {"roomId": "first-combat-dice-pause", "stage": 1, "rule": 0, "multi": False, "distance": 2,
           "deckSize": 50, "playerEventDeckSize": 5, "opponentEventDeckSize": 5,
           "playerCardIds": [21], "opponentCardIds": [1], "opponentPlayerId": 3,
           "opponentName": "對戰驗收"}
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--renderer-process-limit=1"])
    page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="no-preference")
    entry = f"http://127.0.0.1:{args.port}/match-dice-settle-fixture"
    page.route(entry, lambda route: route.fulfill(
        content_type="text/html", body='<!doctype html><link rel="stylesheet" href="/source-login/quest-map.css">'
        '<main id="stage"><button id="login-submit"></button><div id="match"></div></main>',
    ))
    page.goto(entry)
    page.evaluate("""async ({ opening, packets, phaseTimerHide, dropTableHide }) => {
      const { prepareMatchOpening } = await import('/source-login/match-duel.js');
      const { observeGameDuel } = await import('/session.js');
      const { encodeCommand, readReply } = await import('/wire.js');
      const body = line => Uint8Array.from(line.slice(3).match(/../g), byte => parseInt(byte, 16));
      const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      const observers = new Set();
      const writes = [];
      let cursor = 0;
      const deliver = frames => {
        for (const frame of frames) {
          const bytes = body(frame);
          const command = readReply(bytes).command;
          for (const observer of [...observers]) if (observer.commands.includes(command)) observer.receive(readReply(bytes));
        }
      };
      const socket = {
        closed: new Promise(() => {}), assertOpen() {},
        observe(commands, receive) {
          const observer = { commands, receive };
          observers.add(observer);
          return () => observers.delete(observer);
        },
        send(command, fields) {
          const sent = 'CS ' + hex(encodeCommand(command, fields).slice(2, -1));
          if (sent !== packets[cursor]) throw new Error(`Expected ${packets[cursor]}, got ${sent}`);
          writes.push(sent);
          const start = ++cursor;
          while (packets[cursor]?.startsWith('SC ')) cursor++;
          queueMicrotask(() => deliver(packets.slice(start, cursor)));
        }
      };
      const { signal } = new AbortController();
      const play = observeGameDuel(socket, opening, { signal });
      const room = { id: opening.roomId, players: [{ id: 1, name: '館舍驗收' }, { id: opening.opponentPlayerId, name: opening.opponentName }] };
      const render = await prepareMatchOpening({ role: 'host', opening, play, room }, {
        document, signal, session: { async readMatchRoomAvatar() { return { equippedPartIds: [] }; } }
      });
      window.gameWrites = writes;
      const timing = window.diceTiming = { waits: [] };
      const clock = () => document.querySelector('.quest-battle-phase-timer');
      const timerSample = () => {
        const display = clock();
        return display ? {
          opacity: Number(getComputedStyle(display).opacity),
          ratios: Array.from(display.querySelectorAll('.quest-battle-time-gauge'),
            gauge => Number(gauge.style.transform.slice(7, -1))),
          running: Boolean(display.querySelector('[role="timer"]')),
        } : null;
      };
      const timer = window.phaseTimerHide = { sweeps: [] };
      window.readTimerSample = timerSample;
      const table = () => document.querySelector('.quest-battle-table');
      const tableSample = () => {
        const node = table();
        const images = Array.from(node?.querySelectorAll('img') ?? []);
        return images.length ? {
          opacity: Number(getComputedStyle(node).opacity),
          art: images.map(image => image.src.split('/').at(-1)),
          ready: images.some(image => image.complete && image.naturalWidth > 0),
        } : null;
      };
      window.readTableSample = tableSample;
      const diceCanvas = () => document.querySelector('#quest-battle-dice-roll');
      const stateObserver = new MutationObserver(changes => {
        for (const { target } of changes) {
          if (target !== diceCanvas()) continue;
          if (target.dataset.state === 'rolling') {
            timing.rolled ??= performance.now();
            if (phaseTimerHide) timer.diceSawTimer = Boolean(clock());
            if (dropTableHide) timer.diceSawTable = Boolean(tableSample());
          }
          if (target.dataset.state === 'settled') timing.settled ??= performance.now();
        }
      });
      stateObserver.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-state'] });
      const effect = Element.prototype.animate;
      const schedule = window.setTimeout;
      window.setTimeout = function(callback, delay, ...args) {
        if (!timing.fadeAt && diceCanvas()?.dataset.state === 'settled') timing.waits.push(delay);
        return schedule.call(this, callback, delay, ...args);
      };
      Element.prototype.animate = function (frames, options) {
        const animation = effect.call(this, frames, options);
        if (phaseTimerHide && this.dataset.sweep === 'discard') {
          const sample = { id: Number(this.dataset.cardId), timer: timerSample(), at: performance.now() };
          if (dropTableHide) sample.table = tableSample();
          timer.sweeps.push(sample);
          animation.finished.then(() => { sample.finishedAt = performance.now(); }, () => {});
        }
        if (phaseTimerHide && this === clock() && frames.at(-1)?.opacity === 0) {
          timer.fade = { at: performance.now(), frames, options, timer: timerSample() };
          animation.finished.then(() => { timer.fade.finishedAt = performance.now(); }, () => {});
        }
        if (dropTableHide && this === table() && frames.at(-1)?.opacity === 0) {
          timer.tableFade = { at: performance.now(), frames, options, table: tableSample() };
          animation.finished.then(() => { timer.tableFade.finishedAt = performance.now(); }, () => {});
        }
        if (dropTableHide && this.id === 'quest-battle-combat-points' && frames.at(-1)?.opacity === 0) {
          timer.pointsFade = { at: performance.now(), frames, options };
          animation.finished.then(() => { timer.pointsFade.finishedAt = performance.now(); }, () => {});
        }
        if (this === diceCanvas() && frames.at(-1)?.opacity === 0) {
          timing.fadeAt = performance.now();
          timing.fadeDuration = options.duration;
        } else if (this.closest('#quest-battle-dice-symbols')) {
          timing.symbolsAt ??= performance.now();
        }
        return animation;
      };
      window.readDiceWindow = () => ({
        state: diceCanvas()?.dataset.state,
        hasSymbols: Boolean(document.getElementById('quest-battle-dice-symbols')),
        elapsed: performance.now() - timing.settled,
      });
      await render(document.querySelector('#match'));
    }""", {"opening": opening, "packets": packets, "phaseTimerHide": phase_timer_hide, "dropTableHide": args.drop_table_hide})
    page.locator('#quest-map-battle[data-phase="move"]').wait_for(timeout=18000)
    page.locator('[data-move-command="forward"]').click()
    page.locator('[data-move-command="done"]').click()
    hand = page.locator('#quest-battle-player-hand [data-card-id="37"] .quest-battle-card-primary')
    table = page.locator('#quest-battle-player-table [data-card-id="37"] .quest-battle-card-primary')
    for action in (hand, table, hand):
        expect(action).to_have_attribute("aria-disabled", "false", timeout=12000)
        action.click(position={"x": 27, "y": 18})
    done = page.locator('[data-combat-command="done"]:visible')
    expect(done).to_have_attribute("aria-disabled", "false", timeout=12000)
    done.click()
    if phase_timer_hide:
        sample = None
        screen_table = None
        if args.capture:
            page.wait_for_function("""(() => {
                const { sweeps, fade } = window.phaseTimerHide;
                const alpha = window.readTimerSample()?.opacity;
                return fade ? (alpha > 0.15 && alpha < 0.72) : sweeps.length === 2 && !sweeps[1].timer;
            })()""", timeout=12000)
            sample = page.evaluate("window.readTimerSample()")
            if args.drop_table_hide:
                screen_table = page.evaluate("window.readTableSample()")
            page.screenshot(path=args.capture)
        page.wait_for_function("window.diceTiming.rolled !== undefined", timeout=16000)
        result = page.evaluate("window.phaseTimerHide")
        writes = page.evaluate("window.gameWrites")
        rolled_at = page.evaluate("window.diceTiming.rolled")
        report = {"writes": writes, "screenSample": sample, "timer": result, "rolledAt": rolled_at}
        if args.drop_table_hide:
            report["screenTable"] = screen_table
        print(json.dumps(report))
        browser.close()
        assert writes == [packet for packet in packets if packet.startswith("CS ")]
        first, second = result["sweeps"]
        assert (first["id"], second["id"]) == (37, 46)
        assert first["finishedAt"] <= second["at"]
        assert first["timer"] and second["timer"], "Both sweeps keep the frozen clock visible."
        assert first["timer"] == second["timer"], "The gauges stay frozen across the two sweeps."
        assert not second["timer"]["running"] and second["timer"]["opacity"] == 1
        fade = result["fade"]
        assert fade["at"] >= second["finishedAt"], "The clock does not fade before the last sweep finishes."
        assert fade["frames"] == [{"opacity": 1}, {"opacity": 0}] and fade["options"]["duration"] == 200
        assert not result["diceSawTimer"], "SC26 waits for the clock exit before rolling."
        if args.drop_table_hide:
            assert first["table"] and second["table"], "Both sweeps keep the original DropTable artwork visible."
            assert all(sweep["table"]["opacity"] == 1 and sweep["table"]["ready"] for sweep in (first, second))
            assert first["table"]["art"] == second["table"]["art"]
            assert any(name.startswith(("quest-battle-table-wait_atk-", "quest-battle-table-atk_l-"))
                       for name in first["table"]["art"])
            table_fade = result["tableFade"]
            assert second["finishedAt"] <= table_fade["at"] <= table_fade["finishedAt"] <= rolled_at
            assert abs(fade["at"] - table_fade["at"]) <= 20, "DropTable and PhaseTimer fade in parallel."
            assert table_fade["frames"] == [{"opacity": 1}, {"opacity": 0}] and table_fade["options"]["duration"] == 200
            if result.get("pointsFade"):
                assert result["pointsFade"]["finishedAt"] <= rolled_at
            assert not result["diceSawTable"], "DropTable artwork is cleared before the roll."
            if args.capture:
                assert screen_table and 0 < screen_table["opacity"] < 1, screen_table
        raise SystemExit(0)
    page.wait_for_function("window.diceTiming.settled !== undefined", timeout=16000)
    page.wait_for_function("window.readDiceWindow().elapsed >= 365")
    sample = page.evaluate("window.readDiceWindow()")
    if args.capture:
        page.screenshot(path=args.capture)
    page.wait_for_function("window.diceTiming.fadeAt && window.diceTiming.symbolsAt", timeout=12000)
    result = page.evaluate("window.diceTiming")
    writes = page.evaluate("window.gameWrites")
    print(json.dumps({"writes": writes, "sample": sample, "timing": result,
                      "actualPauseMs": result["fadeAt"] - result["settled"],
                      "symAfterFadeMs": result["symbolsAt"] - result["fadeAt"]}))
    browser.close()

assert writes == [packet for packet in packets if packet.startswith("CS ")]
assert result["rolled"] < result["settled"] < result["fadeAt"], "The 3D renderer must draw and settle."
assert result["waits"][0] == 294
assert 270 <= result["fadeAt"] - result["settled"] <= 370
assert 0 <= result["symbolsAt"] - result["fadeAt"] <= 50
assert result["fadeDuration"] == 500
assert sample["state"] == "settled" and sample["hasSymbols"], "The 3D dice and 2D result overlap."
