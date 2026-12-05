#!/usr/bin/env python3
"""Replay the original Watch Ex Clockworks cue and SC60 before a captured SC19."""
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
origin = f"http://127.0.0.1:{args.port}"
fixtures = Path(__file__).parent / "fixtures"
clockworks = json.loads((fixtures / "watch-clockworks-draw.json").read_text(encoding="utf-8"))
source = (fixtures / "match-watch-traces.mjs").read_text(encoding="utf-8")
trace = re.findall(r"'((?:SC|CS) [0-9a-f]+)'", source.split("export const watchFromTurnThree", 1)[0])
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium)
    page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="no-preference")
    entry = origin + "/watch-clockworks-fixture"
    page.route(entry, lambda route: route.fulfill(
        content_type="text/html", body='<!doctype html><link rel="stylesheet" href="/source-login/quest-map.css">'
        '<main id="stage"><button id="login-submit"></button><div id="match"></div></main>',
    ))
    page.goto(entry)
    page.evaluate("""async ({ trace, clockworks }) => {
      const { prepareMatchOpening } = await import('/source-login/match-duel.js');
      const { observeWatchDuel } = await import('/session.js');
      const { readReply } = await import('/wire.js');
      const { readWatchSession, readWatchStart } = await import('/match-watch-data.js');
      const reply = line => readReply(Uint8Array.from(line.slice(3).match(/../g), byte => parseInt(byte, 16)));
      const first = prefix => reply(trace.find(line => line.startsWith(prefix)));
      const session = readWatchSession(first('SC 0008'));
      const opening = { ...session, ...readWatchStart(first('SC 000b'), session.rule),
        roomId: 'watch-clockworks-fixture', playerName: '對戰七丁丙己', playerCardIds: [clockworks.playerCardId] };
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
      const packets = trace.slice(trace.indexOf('CS 0005')+1).filter(line => line.startsWith('SC '));
      const move = packets.indexOf('SC 0011');
      const finish = packets.indexOf('SC 0012');
      const result = packets.findIndex((line, index) => index > finish && line.startsWith('SC 0013'));
      window.advanceClockworks = () => [...packets.slice(move+1,finish+1), ...clockworks.packets].forEach(deliver);
      window.finishMove = () => packets.slice(finish+1,result+1).forEach(deliver);
      packets.slice(0,move+1).forEach(deliver);
    }""", {"trace": trace, "clockworks": clockworks})
    battle = page.locator('#quest-map-battle')
    page.locator('#quest-map-battle[data-phase="move"]').wait_for(timeout=18000)
    page.evaluate("window.advanceClockworks()")
    page.locator('#quest-map-battle[data-extra-deal-state="settled"]').wait_for(timeout=15000)
    card = page.locator('#quest-battle-player-hand li[data-extra-deal-sequence]')
    receipt = card.evaluate("""node => ({ id: Number(node.dataset.cardId), kind: node.dataset.kind,
      label: node.getAttribute('aria-label'), back: !!node.querySelector('.quest-battle-card-full-back') })""")
    if args.capture:
        page.screenshot(path=args.capture)
    page.evaluate("window.finishMove()")
    page.locator('#quest-map-battle[data-move-result="settled"]').wait_for(timeout=12000)
    print(json.dumps({"deal": receipt, "moveResult": battle.get_attribute("data-move-result")}, ensure_ascii=False))
    browser.close()
assert receipt["id"] < 0 and receipt["kind"] == "event" and receipt["back"], "The host's SC60 must deal a face-down event."
assert receipt["label"] == "事件牌背面"
