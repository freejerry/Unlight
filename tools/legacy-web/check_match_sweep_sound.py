#!/usr/bin/env python3
"""Replay the original Game SC25 and measure the sound and motion of both table sweeps."""
import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--capture", type=Path)
args = parser.parse_args()
source = (Path(__file__).parent / "fixtures/match-duel-traces.mjs").read_text(encoding="utf-8")
section = source.split("export const originalCombat", 1)[1].split("guest: Object.freeze", 1)[0]
packets = re.findall(r"'((?:SC|CS) [0-9a-f]+)'", section)
packets = packets[:next(i for i, packet in enumerate(packets) if packet.startswith("SC 0019")) + 1]
opening = {"roomId": "first-combat-sweep", "stage": 1, "rule": 0, "multi": False, "distance": 2,
           "deckSize": 50, "playerEventDeckSize": 5, "opponentEventDeckSize": 5,
           "playerCardIds": [21], "opponentCardIds": [21], "opponentPlayerId": 2,
           "opponentName": "對戰驗收"}
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium, args=["--disable-gpu", "--renderer-process-limit=1"])
    page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="no-preference")
    entry = f"http://127.0.0.1:{args.port}/match-sweep-sound-fixture"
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
      const sweeps = window.sweepReadout = [];
      const effect = Element.prototype.animate;
      const schedule = window.setTimeout;
      const playAudio = HTMLMediaElement.prototype.play;
      const inSweep = () => document.querySelector('[data-sweep-state="moving"]');
      let lastWait;
      window.setTimeout = function (callback, delay, ...args) {
        if (inSweep()) lastWait = { delay, at: performance.now() };
        return schedule.call(this, callback, delay, ...args);
      };
      HTMLMediaElement.prototype.play = function () {
        if (inSweep() && this.src.endsWith('/ulse06.mp3')) {
          const row = sweeps.find(sweep => sweep.playedAt === undefined);
          if (row) row.playedAt = performance.now();
        }
        return playAudio.call(this);
      };
      Element.prototype.animate = function (frames, timing) {
        const animation = effect.call(this, frames, timing);
        if (!inSweep() || this.dataset.sweep !== 'discard') return animation;
        const row = { table: this.parentElement.id, id: Number(this.dataset.cardId), cue: lastWait,
                      motion: timing.delay, duration: timing.duration, at: performance.now() };
        sweeps.push(row);
        animation.finished.then(() => { row.finishedAt = performance.now(); }, () => {});
        if (capture && sweeps.length === 1) {
          animation.pause();
          animation.currentTime = timing.delay + 35;
          window.resumeSweep = () => animation.play();
        }
        return animation;
      };
      await render(document.querySelector('#match'));
    }""", {"opening": opening, "packets": packets, "capture": bool(args.capture)})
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
    if args.capture:
        page.wait_for_function("typeof window.resumeSweep === 'function'")
        page.screenshot(path=args.capture)
        page.evaluate("window.resumeSweep()")
    page.locator('[data-sweep-state="settled"]').wait_for(timeout=16000)
    sweeps = page.evaluate("window.sweepReadout")
    writes = page.evaluate("window.gameWrites")
    for row in sweeps:
        row["audioAfterQueueMs"] = round(row["playedAt"] - row["cue"]["at"], 2)
    print(json.dumps({"writes": writes, "sweeps": sweeps}))
    browser.close()

assert writes == [packet for packet in packets if packet.startswith("CS ")]
assert [(row["table"], row["id"]) for row in sweeps] == [
    ("quest-battle-player-table", 37), ("quest-battle-opponent-table", 46),
]
assert sweeps[0]["finishedAt"] <= sweeps[1]["at"], "The player's sweep finishes before the opponent's."
for row in sweeps:
    assert row["cue"]["delay"] == 15, "BaseSound converts the Sound's .04 * .7 seconds to int ms before SleepThread scales it."
    assert row["cue"]["delay"] < row["motion"]
