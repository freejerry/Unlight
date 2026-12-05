#!/usr/bin/env python3
"""Replay Watch Clockworks and SC60 before the SC19 movement result."""
import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--capture", type=Path)
parser.add_argument("--two", choices=("host", "guest"), help="deal two event cards via one SC60")
args = parser.parse_args()
origin = f"http://127.0.0.1:{args.port}"
fixtures = Path(__file__).parent / "fixtures"
clockworks_file = "watch-clockworks-multi-draw.json" if args.two else "watch-clockworks-draw.json"
clockworks = json.loads((fixtures / clockworks_file).read_text(encoding="utf-8"))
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
    page.evaluate("""async ({ trace, clockworks, isGuest }) => {
      const { prepareMatchOpening } = await import('/source-login/match-duel.js');
      const { observeWatchDuel } = await import('/session.js');
      const { readReply } = await import('/wire.js');
      const { readWatchSession, readWatchStart } = await import('/match-watch-data.js');
      const reply = line => readReply(Uint8Array.from(line.slice(3).match(/../g), byte => parseInt(byte, 16)));
      const first = prefix => reply(trace.find(line => line.startsWith(prefix)));
      const session = readWatchSession(first('SC 0008'));
      const opening = { ...session, ...readWatchStart(first('SC 000b'), session.rule),
        roomId: 'watch-clockworks-fixture', playerName: '對戰七丁丙己',
        ...(isGuest ? { opponentCardIds: [clockworks.playerCardId] } : { playerCardIds: [clockworks.playerCardId] }) };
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
      window.lockMove = () => packets.slice(move+1,finish+1).forEach(deliver);
      window.advanceClockworks = () => {
        const hand = document.querySelector(isGuest ? '#quest-battle-opponent-hand' : '#quest-battle-player-hand');
        const seen = new Set(hand.children);
        window.cardsDealt = [];
        new MutationObserver(records => {
          for (const record of records) for (const card of record.addedNodes) {
            if (seen.has(card)) continue;
            seen.add(card);
            window.cardsDealt.push({ time: performance.now(), id: card.dataset.cardId ?? null });
          }
        }).observe(hand, { childList: true });
        (isGuest ? clockworks.guestPackets : clockworks.packets).forEach(deliver);
      };
      const moveResult = isGuest ? clockworks.guestMoveResult : clockworks.moveResult;
      if (moveResult) packets[result] = moveResult;
      window.finishMove = () => packets.slice(finish+1,result+1).forEach(deliver);
      packets.slice(0,move+1).forEach(deliver);
    }""", {"trace": trace, "clockworks": clockworks, "isGuest": args.two == "guest"})
    battle = page.locator('#quest-map-battle')
    page.locator('#quest-map-battle[data-phase="move"]').wait_for(timeout=18000)
    page.evaluate("window.lockMove()")
    if args.two == "guest":
        # Keep only the three surviving guest backs before the skill creates two more.
        page.locator('#quest-battle-opponent-hand[data-count="3"]').wait_for(state="attached", timeout=8000)
    page.evaluate("window.advanceClockworks()")
    deal_count = 2 if args.two else 1
    if args.capture and args.two:
        page.wait_for_function("() => window.cardsDealt.length >= 1", timeout=15000)
        page.wait_for_function("() => performance.now() - window.cardsDealt[0].time >= 220")
        page.screenshot(path=args.capture)
    page.wait_for_function("count => window.cardsDealt.length >= count", arg=deal_count, timeout=15000)
    page.locator('#quest-map-battle[data-extra-deal-state="settled"]').wait_for(timeout=15000)
    cards = page.locator('#quest-battle-player-hand li[data-extra-deal-sequence]')
    receipts = cards.evaluate_all("""nodes => nodes.map(node => ({ id: Number(node.dataset.cardId), kind: node.dataset.kind,
      label: node.getAttribute('aria-label'), back: !!node.querySelector('.quest-battle-card-full-back') }))""")
    if args.capture and not args.two:
        page.screenshot(path=args.capture)
    dealt = page.evaluate("window.cardsDealt")
    if args.two == "guest":
        guest_count = page.locator('#quest-battle-opponent-hand > canvas').count()
    page.evaluate("window.finishMove()")
    page.locator('#quest-map-battle[data-move-result="settled"]').wait_for(timeout=12000)
    print(json.dumps({"deals": receipts, "added": dealt,
                      "moveResult": battle.get_attribute("data-move-result")}, ensure_ascii=False))
    browser.close()
assert len(dealt) == deal_count
if args.two == "guest":
    assert guest_count == 5, "The two new guest backs must remain in the hand."
else:
    assert len(receipts) == deal_count
    for receipt in receipts:
        assert receipt["id"] < 0 and receipt["kind"] == "event" and receipt["back"], "SC60 must deal face-down event cards."
        assert receipt["label"] == "事件牌背面"
if args.two:
    assert dealt[1]["time"] - dealt[0]["time"] >= 250, "The second SC60 card began before the first finished dealing."
