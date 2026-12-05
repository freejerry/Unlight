#!/usr/bin/env python3
"""Replay and measure the native host's arrows from the captured stock Ruby Move."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--capture", type=Path)
args = parser.parse_args()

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

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium, args=["--disable-gpu", "--renderer-process-limit=1"])
    page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="no-preference")
    entry = f"http://127.0.0.1:{args.port}/match-move-arrows-fixture"
    page.route(entry, lambda route: route.fulfill(
        content_type="text/html", body='<!doctype html><link rel="stylesheet" href="/source-login/quest-map.css">'
        '<main id="stage"><button id="login-submit"></button><div id="match"></div></main>',
    ))
    page.goto(entry)
    page.evaluate("""async ({ opening, packets, capture }) => {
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
          queueMicrotask(() => {
            for (const frame of packets.slice(start, cursor)) {
              const bytes = body(frame);
              const command = readReply(bytes).command;
              for (const observer of [...observers]) if (observer.commands.includes(command)) observer.receive(readReply(bytes));
            }
          });
        }
      };
      window.gameWrites = writes;
      const arrows = window.arrowTweens = [];
      const native = Element.prototype.animate;
      Element.prototype.animate = function (frames, timing) {
        const animation = native.call(this, frames, timing);
        if (!this.closest('#quest-battle-move-arrows')) return animation;
        arrows.push({ frames, timing, x: this.style.left, group: this.id === 'quest-battle-move-arrows' });
        if (capture && arrows.length <= 2) {
          animation.pause();
          animation.currentTime = 190;
          this.addEventListener('resume-test-tween', () => animation.play(), { once: true });
        }
        return animation;
      };
      const { signal } = new AbortController();
      const play = observeGameDuel(socket, opening, { signal });
      const room = { id: opening.roomId, players: [{ id: 2, name: '館舍驗收' }, { id: opening.opponentPlayerId, name: opening.opponentName }] };
      const render = await prepareMatchOpening({ role: 'host', opening, play, room }, {
        document, signal, session: { async readMatchRoomAvatar() { return { equippedPartIds: [] }; } }
      });
      await render(document.querySelector('#match'));
    }""", {"opening": opening, "packets": packets, "capture": bool(args.capture)})
    page.locator('#quest-map-battle[data-phase="move"]').wait_for(timeout=18000)
    page.locator('[data-move-command="stay"]').click()
    page.locator('[data-move-command="done"]').click()
    page.wait_for_function("window.arrowTweens.length >= 2", timeout=12000)
    if args.capture:
        page.screenshot(path=args.capture)
        page.evaluate("""() => {
          for (const arrow of document.querySelector('#quest-battle-move-arrows').children)
            arrow.dispatchEvent(new Event('resume-test-tween'));
        }""")
    page.locator('#quest-map-battle[data-move-result="settled"]').wait_for(timeout=12000)
    moves = page.evaluate("window.arrowTweens")
    writes = page.evaluate("window.gameWrites")
    print(json.dumps({"writes": writes, "arrows": moves}))
    browser.close()

assert writes == ["CS 0007", "CS 000800", "CS 000b00000000"]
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
