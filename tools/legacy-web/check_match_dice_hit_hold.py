#!/usr/bin/env python3
"""Replay the original player's defence and time the unopposed hit symbols."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--capture", type=Path)
args = parser.parse_args()
fixture = Path(__file__).parent / "fixtures/match-terminal-unopposed-dice.json"
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium, args=["--disable-gpu", "--renderer-process-limit=1"])
    page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="no-preference")
    entry = f"http://127.0.0.1:{args.port}/match-dice-hit-fixture"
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
          const replies = packets.slice(start, cursor);
          queueMicrotask(() => {
            for (const frame of replies) {
              const bytes = body(frame);
              const command = readReply(bytes).command;
              for (const observer of [...observers]) if (observer.commands.includes(command)) observer.receive(readReply(bytes));
            }
          });
        }
      };
      const { signal } = new AbortController();
      const play = observeGameDuel(socket, opening, { signal });
      const room = { id: opening.roomId, players: [{ id: 2, name: '館舍驗收' }, { id: opening.opponentPlayerId, name: opening.opponentName }] };
      const render = await prepareMatchOpening({ role: 'host', opening, play, room }, {
        document, signal, session: { async readMatchRoomAvatar() { return { equippedPartIds: [] }; } }
      });
      const hits = new Map();
      const measurement = { hits, writes };
      window.diceTiming = measurement;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        if (this.id === 'quest-battle-dice-symbols') measurement.fade = performance.now();
        return animate.apply(this, args);
      };
      new MutationObserver(records => {
        for (const record of records) {
          const node = record.target;
          if (node.parentElement?.id === 'quest-battle-dice-symbols' && node.src.includes('/dice-result-hit-') && !hits.has(node)) {
            hits.set(node, performance.now());
          }
          if (node.id === 'quest-battle-player-hp' && node.dataset.hp === '0') measurement.hpZero ??= performance.now();
        }
      }).observe(document.querySelector('#match'), { attributes: true, subtree: true, attributeFilter: ['src', 'data-hp'] });
      await render(document.querySelector('#match'));
    }""", json.loads(fixture.read_text(encoding="utf-8")))
    page.locator('#quest-map-battle[data-phase="move"]').wait_for(timeout=18000)
    page.locator('[data-move-command="stay"]').click()
    page.locator('[data-move-command="done"]').click()
    page.locator('[data-combat-command="done"]:visible').click(timeout=15000)
    page.wait_for_function("window.diceTiming.hits.size === 7", timeout=24000)
    if args.capture:
        page.wait_for_function("performance.now() - Math.max(...window.diceTiming.hits.values()) >= 835", timeout=3000)
        page.screenshot(path=args.capture)
    page.wait_for_function("window.diceTiming.fade !== undefined && window.diceTiming.hpZero !== undefined", timeout=10000)
    timing = page.evaluate("""() => {
      const { hits, writes, fade, hpZero } = window.diceTiming;
      const launches = Array.from(hits.values());
      return { launches, writes, fade, hpZero, lastHitToFade: fade - Math.max(...launches) };
    }""")
    print(json.dumps(timing, indent=2))
    browser.close()
assert timing["writes"][-1] == "CS 001300000000", "The player must commit the captured defence."
assert timing["hpZero"] - timing["fade"] >= 250, "Damage must still follow the results fade."
assert 435 <= timing["lastHitToFade"] <= 660, "Flash holds results for 500 ms from the last hit launch."
