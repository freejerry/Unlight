#!/usr/bin/env python3
"""Replay the original Game defence and verify when the attack-point message appears."""
import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import TimeoutError, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--capture", type=Path)
args = parser.parse_args()
source = (Path(__file__).parent / "fixtures/match-duel-traces.mjs").read_text(encoding="utf-8")
section = source.split("export const original3v3Defeat", 1)[1].split("guest: Object.freeze", 1)[0]
packets = re.findall(r"'((?:SC|CS) [0-9a-f]+)'", section)
packets = packets[:packets.index("SC 002b010000000500") + 1]
opening = {"roomId": "3v3-defeat-log", "stage": 1, "rule": 1, "multi": True, "distance": 2,
           "deckSize": 57, "playerEventDeckSize": 18, "opponentEventDeckSize": 18,
           "playerCardIds": [423, 1, 31], "opponentCardIds": [421, 0, 0], "opponentPlayerId": 2,
           "opponentName": "對戰驗收"}
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium, args=["--disable-gpu", "--renderer-process-limit=1"])
    page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="no-preference")
    entry = f"http://127.0.0.1:{args.port}/match-defence-log-fixture"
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
          const replies = packets.slice(start, cursor);
          const fullReveal = replies.findIndex(frame => frame.startsWith('SC 0019'));
          if (fullReveal < 0) queueMicrotask(() => deliver(replies));
          else {
            window.resumeBattle = () => deliver(replies.slice(fullReveal));
            queueMicrotask(() => deliver(replies.slice(0, fullReveal)));
          }
        }
      };
      const { signal } = new AbortController();
      const play = observeGameDuel(socket, opening, { signal });
      const room = { id: opening.roomId, players: [{ id: 1, name: '館舍驗收' }, { id: opening.opponentPlayerId, name: opening.opponentName }] };
      const render = await prepareMatchOpening({ role: 'host', opening, play, room }, {
        document, signal, session: { async readMatchRoomAvatar() { return { equippedPartIds: [] }; } }
      });
      window.gameWrites = writes;
      await render(document.querySelector('#match'));
    }""", {"opening": opening, "packets": packets})
    page.locator('#quest-map-battle[data-phase="move"]').wait_for(timeout=18000)
    page.locator('[data-move-command="forward"]').click()
    page.locator('[data-move-command="done"]').click()
    page.locator('[data-combat-command="done"]:visible').click(timeout=15000)
    battle = page.locator('#quest-map-battle[data-exchange-phase="resolving"]')
    battle.wait_for(timeout=12000)
    log = page.locator('#quest-battle-game-log')
    points = log.get_by_text("決定攻擊力 15 點", exact=True)
    try:
        points.wait_for(timeout=1700)
        before_full_reveal = True
    except TimeoutError:
        before_full_reveal = False
    if args.capture:
        page.screenshot(path=args.capture)
    page.evaluate("window.resumeBattle()")
    log.get_by_text("你受到了5點傷害", exact=True).wait_for(timeout=30000)
    lines = log.locator('p').all_text_contents()
    writes = page.evaluate("window.gameWrites")
    print(json.dumps({"beforeFullReveal": before_full_reveal, "writes": writes, "lines": lines}, ensure_ascii=False))
    browser.close()
assert writes[-1] == "CS 001300000000", "The player must submit the captured defence."
assert lines.index(" 決定攻擊力 15 點") < lines.index("你受到了5點傷害")
assert before_full_reveal, "The attack-point line must already be visible with SC25 held."
