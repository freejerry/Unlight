#!/usr/bin/env python3
"""Measure the defence table atlas during a captured original Precision Shot."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--capture", type=Path)
args = parser.parse_args()
fixture = json.loads((Path(__file__).parent / "fixtures/match-precision-table-clock.json").read_text(encoding="utf-8"))
packets = fixture["packets"]
opening = {"roomId": "precision-table-clock", "stage": 1, "rule": 0, "multi": False, "distance": 2,
           "deckSize": 50, "playerEventDeckSize": 5, "opponentEventDeckSize": 5,
           "playerCardIds": [21], "opponentCardIds": [1], "opponentPlayerId": 2,
           "opponentName": "對戰驗收"}
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium, args=["--disable-gpu", "--renderer-process-limit=1"])
    page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="no-preference")
    entry = f"http://127.0.0.1:{args.port}/match-precision-table-fixture"
    page.route(entry, lambda route: route.fulfill(
        content_type="text/html", body='<!doctype html><link rel="stylesheet" href="/source-login/quest-map.css">'
        '<main id="stage"><button id="login-submit"></button><div id="match"></div></main>',
    ))
    page.goto(entry)
    page.evaluate("""async ({ opening, packets }) => {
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
      const { stageFpsAt } = await import('/source-login/stage-clock.js');
      const tableAnimation = () => document.querySelector('.quest-battle-table-loop img')?.getAnimations()[0];
      let normalTable;
      const atlasFps = animation => 25 * 1000 * animation.playbackRate / animation.effect.getTiming().duration;
      window.readTableClock = () => {
        normalTable = tableAnimation();
        return { stageFps: stageFpsAt(), playbackRate: normalTable.playbackRate, atlasFps: atlasFps(normalTable) };
      };
      window.observeStageDrop = () => {
        let first;
        let slowedFrames = 0;
        let slowedTableFrames = 0;
        const deadline = performance.now() + 5000;
        const sample = time => {
          const animation = tableAnimation();
          if (time > deadline) {
            window.stageDropError = { stageFps: stageFpsAt(), slowedFrames, slowedTableFrames };
            return;
          }
          if (stageFpsAt() === 24) slowedFrames += 1;
          if (stageFpsAt() !== 24 || !animation) {
            requestAnimationFrame(sample);
            return;
          }
          slowedTableFrames += 1;
          if (!first || first.animation !== animation) first = { animation, time, elapsed: animation.currentTime };
          if (animation === first.animation && time - first.time >= 50) {
            window.stageDrop = { sameAnimation: normalTable === animation, stageFps: stageFpsAt(),
              playbackRate: animation.playbackRate, atlasFps: atlasFps(animation), timedRate: (animation.currentTime - first.elapsed) / (time - first.time) };
            return;
          }
          requestAnimationFrame(sample);
        };
        requestAnimationFrame(sample);
      };

      await render(document.querySelector('#match'));
    }""", {"opening": opening, "packets": packets})
    page.locator('#quest-map-battle[data-phase="move"]').wait_for(timeout=18000)
    page.locator('[data-move-command="stay"]').click()
    page.locator('[data-move-command="done"]').click()
    expect(page.locator('#quest-map-battle')).to_have_attribute("data-combat-role", "defense")
    page.wait_for_function("document.querySelector('.quest-battle-table-loop img')?.getAnimations()[0]?.currentTime > 0")
    normal = page.evaluate("window.readTableClock()")
    if args.capture:
        page.screenshot(path=args.capture.with_name(f"{args.capture.stem}-defence{args.capture.suffix}"))
    card = page.locator(f'#quest-battle-player-hand [data-card-id="{fixture["defenceCard"]}"] .quest-battle-card-primary')
    expect(card).to_have_attribute("aria-disabled", "false", timeout=12000)
    card.click(position={"x": 27, "y": 18})
    done = page.locator('[data-combat-command="done"]:visible')
    expect(done).to_have_attribute("aria-disabled", "false", timeout=12000)
    page.evaluate("window.observeStageDrop()")
    done.click()
    page.wait_for_function("window.stageDrop || window.stageDropError", timeout=10000)
    during = page.evaluate("window.stageDrop || window.stageDropError")
    if args.capture:
        page.screenshot(path=args.capture)
    page.locator(f'[data-side="opponent"][data-activated-skill-id="{fixture["skill"]}"]').wait_for(timeout=15000)
    page.locator('[data-sweep-state="settled"]').wait_for(timeout=16000)
    writes = page.evaluate("window.gameWrites")
    print(json.dumps({"writes": writes, "defence": normal, "cutin": during}))
    browser.close()

assert writes == [packet for packet in packets if packet.startswith("CS ")]
assert normal["stageFps"] == 40.8 and normal["playbackRate"] == 1
assert during.get("sameAnimation") and during["stageFps"] == 24
expected = 24 / 40.8
assert abs(during["playbackRate"] - expected) < 1e-6
assert abs(during["timedRate"] - expected) < 0.05
assert abs(normal["atlasFps"] - 20.4) < 1e-6 and abs(during["atlasFps"] - 12) < 1e-6
