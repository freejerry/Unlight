#!/usr/bin/env python3
"""Replay the original guest taking damage and measure the next attack unlock."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--capture", type=Path)
args = parser.parse_args()
fixture = Path(__file__).parent / "fixtures/match-hp-wound.json"
trace = json.loads(fixture.read_text(encoding="utf-8"))
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--renderer-process-limit=1"])
    page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="no-preference")
    entry = f"http://127.0.0.1:{args.port}/match-wounded-guest-fixture"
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
      const room = { id: opening.roomId, players: [{ id: opening.opponentPlayerId, name: opening.opponentName }, { id: 3, name: '訪客驗收' }] };
      const render = await prepareMatchOpening({ role: 'guest', opening, play, room }, {
        document, signal, session: { async readMatchRoomAvatar() { return { equippedPartIds: [] }; } }
      });
      const timing = window.hpTiming = { waits: [], writes };
      const battle = () => document.getElementById('quest-map-battle');
      const hp = () => document.getElementById('quest-battle-player-hp')?.dataset.hp;
      window.readHpWindow = () => ({
        elapsed: performance.now() - timing.changed,
        hp: hp(),
        combatRole: battle()?.dataset.combatRole,
        attackAllowed: Boolean(document.querySelector('#quest-map-battle[data-combat-role="attack"] [data-combat-command="done"][aria-disabled="false"]')?.getClientRects().length),
      });
      const observe = new MutationObserver(() => {
        if (hp() === '7') timing.changed ??= performance.now();
        if (timing.changed && window.readHpWindow().attackAllowed) timing.unlocked ??= performance.now();
      });
      observe.observe(document.body, { subtree: true, childList: true, attributes: true,
        attributeFilter: ['data-hp', 'data-combat-role', 'aria-disabled', 'hidden'] });
      const schedule = window.setTimeout;
      window.setTimeout = function(callback, delay, ...args) {
        if (!timing.unlocked && hp() === '7' && battle()?.dataset.combatRole === 'result') timing.waits.push(delay);
        return schedule.call(this, callback, delay, ...args);
      };
      await render(document.querySelector('#match'));
    }""", trace)
    page.locator('#quest-map-battle[data-phase="move"]').wait_for(timeout=18000)
    page.locator('[data-move-command="forward"]').click()
    page.locator('[data-move-command="done"]').click()
    hand = page.locator('#quest-battle-player-hand [data-card-id="459"] .quest-battle-card-primary')
    table = page.locator('#quest-battle-player-table [data-card-id="459"] .quest-battle-card-primary')
    for action in (hand, table, hand):
        expect(action).to_have_attribute("aria-disabled", "false", timeout=12000)
        action.click(position={"x": 27, "y": 18})
    done = page.locator('[data-combat-command="done"]:visible')
    expect(done).to_have_attribute("aria-disabled", "false", timeout=12000)
    done.click()
    page.wait_for_function("window.hpTiming.changed !== undefined", timeout=20000)
    page.wait_for_function("window.readHpWindow().elapsed >= 800")
    sample = page.evaluate("window.readHpWindow()")
    if args.capture:
        page.screenshot(path=args.capture)
    page.wait_for_function("window.hpTiming.unlocked !== undefined", timeout=4000)
    result = page.evaluate("window.hpTiming")
    print(json.dumps({**result, "postHpWaitMs": result["unlocked"] - result["changed"], "sample": sample}, indent=2))
    browser.close()

assert result["writes"] == [packet for packet in trace["packets"] if packet.startswith("CS ")]
assert result["waits"][0] == 588, "HP.as applies its speed-scaled 1000 ms SleepThread after updating the gauge and number."
assert 550 <= result["unlocked"] - result["changed"] <= 750
assert sample["hp"] == "7" and sample["attackAllowed"], "After the injury hold, the guest may attack."
