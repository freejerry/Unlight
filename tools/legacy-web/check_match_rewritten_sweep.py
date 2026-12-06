#!/usr/bin/env python3
"""Replay the original Game SC25 and verify a rewritten card restores its printed values before flight."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--capture", type=Path)
args = parser.parse_args()
fixture = json.loads((Path(__file__).parent / "fixtures/match-rewritten-sweep.json").read_text(encoding="utf-8"))
role = fixture["defender"]
own_card = fixture["cards"][role]
foe_card = fixture["cards"][fixture["attacker"]]
packets = fixture["traces"][role]
opening = {"roomId": "rewritten-card-sweep", "stage": 1, "rule": 0, "multi": False, "distance": 2,
           "deckSize": 50, "playerEventDeckSize": 5, "opponentEventDeckSize": 5,
           "playerCardIds": [21], "opponentCardIds": [21], "opponentPlayerId": 2,
           "opponentName": "對戰驗收"}
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium, args=["--disable-gpu", "--renderer-process-limit=1"])
    page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="no-preference")
    entry = f"http://127.0.0.1:{args.port}/match-rewritten-sweep-fixture"
    page.route(entry, lambda route: route.fulfill(
        content_type="text/html", body='<!doctype html><link rel="stylesheet" href="/source-login/quest-map.css">'
        '<main id="stage"><button id="login-submit"></button><div id="match"></div></main>',
    ))
    page.goto(entry)
    page.evaluate("""async ({ opening, packets, capture, role, foeCard }) => {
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
      const render = await prepareMatchOpening({ role, opening, play, room }, {
        document, signal, session: { async readMatchRoomAvatar() { return { equippedPartIds: [] }; } }
      });
      window.gameWrites = writes;
      const op = '#quest-battle-opponent-table';
      const row = window.sweepReadout = { waits: [] };
      const effect = Element.prototype.animate;
      const schedule = window.setTimeout;
      const watchedCard = () => document.querySelector(`${op} [data-card-id="${foeCard}"]`);
      const sweepingCard = () => watchedCard()?.dataset.sweep === 'discard';
      const watch = new MutationObserver(records => {
        const card = watchedCard();
        for (const change of records) {
          if (change.target !== card || !sweepingCard()) continue;
          if (change.attributeName === 'data-sweep') row.startedAt ??= performance.now();
          if (change.attributeName === 'data-rewritten' && card.dataset.rewritten !== 'true') {
            row.resetAt = performance.now();
            row.resetToPrinted = card.querySelector('canvas')?.toDataURL() === window.printedFace;
          }
        }
      });
      watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-sweep', 'data-rewritten'] });
      window.setTimeout = function (callback, delay, ...args) {
        if (sweepingCard() && row.flyAt === undefined) row.waits.push({ delay, at: performance.now() });
        return schedule.call(this, callback, delay, ...args);
      };
      Element.prototype.animate = function (frames, timing) {
        const animation = effect.call(this, frames, timing);
        if (this !== watchedCard() || !sweepingCard()) return animation;
        row.flyAt = performance.now();
        row.printedAtFlight = this.querySelector('canvas')?.toDataURL() === window.printedFace;
        row.flyDelay = timing.delay;
        if (capture) {
          animation.pause();
          animation.currentTime = 0;
          window.resumeSweep = () => animation.play();
        }
        return animation;
      };
      window.cardFaceReferences = async () => {
        const target = watchedCard();
        const { renderActionCard, withCardValues } = await import('/source-login/battle-card.js');
        const plain = (await (await fetch(`/api/action-card-catalog?id=${foeCard}`)).json()).cards[0];
        const printed = document.createElement('canvas');
        const rewritten = document.createElement('canvas');
        const options = { reversed: target.dataset.up === 'false' };
        await renderActionCard(printed, plain, options);
        await renderActionCard(rewritten, withCardValues(plain, { upper: 6, lower: 9 }), options);
        window.printedFace = printed.toDataURL();
        return target.querySelector('canvas').toDataURL() === rewritten.toDataURL();
      };
      await render(document.querySelector('#match'));
    }""", {"opening": opening, "packets": packets, "capture": bool(args.capture), "role": role, "foeCard": foe_card})
    page.locator('#quest-map-battle[data-phase="move"]').wait_for(timeout=18000)
    page.locator('[data-move-command="stay"]').click()
    page.locator('[data-move-command="done"]').click()
    expect(page.locator('#quest-map-battle')).to_have_attribute("data-combat-role", "defense")
    foe = page.locator(f'#quest-battle-opponent-table [data-card-id="{foe_card}"] canvas')
    foe.wait_for()
    opponent_started_rewritten = page.evaluate("window.cardFaceReferences()")
    if args.capture:
        page.screenshot(path=args.capture.with_name(f"{args.capture.stem}-before-sweep{args.capture.suffix}"))
    own = page.locator(f'#quest-battle-player-hand [data-card-id="{own_card}"] .quest-battle-card-primary')
    expect(own).to_have_attribute("aria-disabled", "false", timeout=12000)
    own.click(position={"x": 27, "y": 18})
    done = page.locator('[data-combat-command="done"]:visible')
    expect(done).to_have_attribute("aria-disabled", "false", timeout=12000)
    done.click()
    if args.capture:
        page.wait_for_function("typeof window.resumeSweep === 'function'")
        page.screenshot(path=args.capture)
        page.evaluate("window.resumeSweep()")
    page.locator('[data-sweep-state="settled"]').wait_for(timeout=16000)
    row = page.evaluate("window.sweepReadout")
    writes = page.evaluate("window.gameWrites")
    print(json.dumps({"opponentStartedRewritten": opponent_started_rewritten, "writes": writes,
                      "opponentId": foe_card, "sweep": row}))
    browser.close()

assert writes == [packet for packet in packets if packet.startswith("CS ")]
assert opponent_started_rewritten
assert row.get("resetToPrinted") and row["printedAtFlight"], "The opponent's face must regain its printed values before flight."
assert [timer["delay"] for timer in row["waits"]][:2] == [207, 103]
assert row["resetAt"] - row["startedAt"] >= 195
assert row["flyAt"] - row["resetAt"] >= 90
