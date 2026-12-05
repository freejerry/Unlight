#!/usr/bin/env python3
"""Replay Watch Time of Fate after damage and check the cards entering the hand."""
import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--capture", type=Path)
args = parser.parse_args()
fixtures = Path(__file__).parent / "fixtures"
fixture = json.loads((fixtures / "watch-karmic-grave-draw.json").read_text(encoding="utf-8"))
source = (fixtures / "match-watch-traces.mjs").read_text(encoding="utf-8")
segment = source.split("export const watchFromTurnThree", 1)[1].split("export const watchToTurnLimit", 1)[0]
trace = re.findall(r"'((?:SC|CS) [0-9a-f]+)'", segment)
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium)
    page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="no-preference")
    entry = f"http://127.0.0.1:{args.port}/watch-karmic-grave-fixture"
    page.route(entry, lambda route: route.fulfill(
        content_type="text/html", body='<!doctype html><link rel="stylesheet" href="/source-login/quest-map.css">'
        '<main id="stage"><button id="login-submit"></button><div id="match"></div></main>',
    ))
    page.goto(entry)
    page.evaluate("""async ({ trace, fixture }) => {
      const { prepareMatchOpening } = await import('/source-login/match-duel.js');
      const { observeWatchDuel } = await import('/session.js');
      const { readReply } = await import('/wire.js');
      const { readWatchSession, readWatchStart } = await import('/match-watch-data.js');
      const reply = line => readReply(Uint8Array.from(line.slice(3).match(/../g), byte => parseInt(byte, 16)));
      const first = prefix => reply(trace.find(line => line.startsWith(prefix)));
      const session = readWatchSession(first('SC 0008'));
      const opening = { ...session, ...readWatchStart(first('SC 000b'), session.rule),
        roomId: 'watch-karmic-grave', playerName: '對戰七己八七', playerCardIds: [fixture.playerCardId] };
      let deliver;
      const socket = {
        closed: new Promise(() => {}), assertOpen() {},
        observe(commands, receive) {
          deliver = line => { const packet = reply(line); if (commands.includes(packet.command)) receive(packet); };
          return () => {};
        }
      };
      const { signal } = new AbortController();
      const play = observeWatchDuel(socket, opening, { signal });
      const duel = { role: 'audience', opening, play, room: {
        id: opening.roomId, players: [{ id: 1, name: opening.playerName }, { id: opening.opponentPlayerId, name: opening.opponentName }]
      } };
      const render = await prepareMatchOpening(duel, {
        document, session: { async readMatchRoomAvatar() { return { equippedPartIds: [] }; } }, signal
      });
      await render(document.querySelector('#match'));
      const packets = trace.slice(trace.indexOf('CS 0005') + 1).filter(line => line.startsWith('SC '));
      const defense = packets.indexOf('SC 001801');
      const damage = packets.indexOf(fixture.afterDamage);
      packets.slice(0, defense + 1).forEach(deliver);
      window.finishDefense = () => [...packets.slice(defense + 1, damage + 1), ...fixture.packets].forEach(deliver);
    }""", {"trace": trace, "fixture": fixture})
    page.locator('#quest-map-battle[data-exchange-phase="defense"]').wait_for(timeout=30000)
    page.evaluate("window.finishDefense()")
    page.locator('#quest-map-battle[data-extra-deal-state="settled"]').wait_for(timeout=40000)
    cards = page.locator('#quest-battle-player-hand li[data-extra-deal-sequence]')
    receipts = cards.evaluate_all("""nodes => nodes.map(node => ({ id: Number(node.dataset.cardId), kind: node.dataset.kind,
      label: node.getAttribute('aria-label'), back: !!node.querySelector('.quest-battle-card-full-back') }))""")
    print(json.dumps(receipts, ensure_ascii=False), flush=True)
    if args.capture:
        page.screenshot(path=args.capture)
    browser.close()
assert len(receipts) == len(fixture["recoveredIds"])
assert all(card["id"] < 0 and card["kind"] == "action" and card["back"] and card["label"] == "行動牌背面"
           for card in receipts), "Watch SC58 cards must go into the hand as action-card backs."
