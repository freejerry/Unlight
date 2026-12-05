#!/usr/bin/env python3
"""Replay a stock Watch duel through the real battle view, with adjacent-turn presentation lag."""
import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--wit", action="store_true", help="include the original SC60 special event draws")
parser.add_argument("--capture", type=Path, help="save the Draw stage (or the broken state) to this image")
args = parser.parse_args()
origin = f"http://127.0.0.1:{args.port}"
fixture = (Path(__file__).parent / "fixtures/match-watch-traces.mjs").read_text(encoding="utf-8")
trace = re.findall(r"'((?:SC|CS) [0-9a-f]+)'", fixture.split("export const watchFromTurnThree", 1)[0])
wit_packets = []
if args.wit:
    wit_packets = json.loads((Path(__file__).parent / "fixtures/watch-wit-draw.json").read_text(encoding="utf-8"))["packets"]
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium)
    page = browser.new_page(viewport={"width":780,"height":680}, reduced_motion="no-preference")
    page.route(origin + "/watch-adjacent-fixture",lambda route:route.fulfill(content_type="text/html",body=
        '<!doctype html><title>Watch adjacent turn fixture</title><link rel="stylesheet" href="/source-login/quest-map.css">'
        '<main id="stage"><button id="login-submit"></button><div id="match"></div></main>'))
    page.goto(origin + "/watch-adjacent-fixture")
    page.evaluate("""async ({ trace, witPackets }) => {
      const { prepareMatchOpening } = await import('/source-login/match-duel.js');
      const { observeWatchDuel } = await import('/session.js');
      const { readReply } = await import('/wire.js');
      const { readWatchSession, readWatchStart } = await import('/match-watch-data.js');
      const frame = line => Uint8Array.from(line.slice(3).match(/../g), byte => Number.parseInt(byte, 16));
      const reply = prefix => readReply(frame(trace.find(line => line.startsWith(prefix))));
      const session = readWatchSession(reply('SC 0008'));
      const start = readWatchStart(reply('SC 000b'), session.rule);
      const messages = trace.slice(trace.findIndex(line => line.startsWith('SC 0008')),trace.indexOf('CS 0005'))
        .filter(line => line.startsWith('SC 0007')).map(line => ({command: 6, value:readReply(frame(line)).string(65536,true)}));
      const opening = {...session, ...start, roomId: 'watch-adjacent-fixture', playerName: '對戰七丁丙己', messages};
      let deliver;
      const socket = {
        closed: new Promise(() => {}), assertOpen() {},
        observe(commands, receive) {
          deliver = line => { const packet = readReply(frame(line)); if (commands.includes(packet.command)) receive(packet); };
          return () => {};
        }
      };
      const lifetime = new AbortController();
      const play = observeWatchDuel(socket, opening, { signal:lifetime.signal });
      const duel = { role:'audience', opening, play, room: {
        id: opening.roomId, players:[{id:1,name:opening.playerName},{id: opening.opponentPlayerId,name:opening.opponentName}]
      }};
      const render = await prepareMatchOpening(duel, {
        document, session:{ async readMatchRoomAvatar() { return {equippedPartIds:[]}; } }, signal:lifetime.signal
      });
      await render(document.querySelector('#match'));
      const stage = document.querySelector('#quest-map-battle');
      const chronological = [];
      const watched = ['data-phase', 'data-draw-command', 'data-draw-step-state', 'data-draw-state', 'data-move-result'];
      new MutationObserver(changes => {
        for (const change of changes) {
          if (change.target === stage && watched.includes(change.attributeName)) {
            const value = changes.slice(changes.indexOf(change) + 1)
              .find(other => other.target === stage && other.attributeName === change.attributeName)?.oldValue
              ?? stage.getAttribute(change.attributeName);
            chronological.push({ turn: stage.dataset.turn, key: change.attributeName, value, at: performance.now() });
          }
        }
      }).observe(stage, { attributes:true, attributeOldValue:true });
      const packets = trace.slice(trace.indexOf('CS 0005')+1).filter(line => line.startsWith('SC '));
      const move1 = packets.indexOf('SC 0011');
      const turn2 = packets.indexOf('SC 000e02');
      const event2 = packets.findIndex((line,i) => i>turn2 && line.startsWith('SC 0010'));
      packets.splice(event2, 0, ...witPackets);
      const result2 = packets.findIndex((line,i) => i>turn2 && line.startsWith('SC 0013'));
      window.watchFixture = {
        snapshot: () => ({turn:play.snapshot.turn,phase:play.snapshot.phase}), chronological,
        feedOpening: () => packets.slice(0,move1+1).forEach(deliver),
        feedSecondMoveResult: () => packets.slice(move1+1,result2+1).forEach(deliver)
      };
      window.watchFixture.feedOpening();
    }""", {"trace": trace, "witPackets": wit_packets})
    stage = page.locator("#quest-map-battle")
    stage.wait_for()
    page.wait_for_function("""() => {
      const d=document.querySelector('#quest-map-battle')?.dataset;return d?.turn==='1' && d?.phase==='move';
    }""",timeout=18000)
    overlap = page.evaluate("""() => {
      window.watchFixture.feedSecondMoveResult();
      return {wire:window.watchFixture.snapshot(), renderedTurn:document.querySelector('#quest-map-battle').dataset.turn};
    }""")
    print("After the packet burst:", overlap, flush=True)
    expected = {"wire": {"turn": 2, "phase": "moved"}, "renderedTurn": "1"}
    if args.capture and overlap != expected:
        page.locator('#quest-map-battle[data-phase="uncertain"]').wait_for(timeout=4000)
        page.screenshot(path=args.capture)
    assert overlap == expected, overlap
    if args.wit or args.capture:
        page.locator('#quest-map-battle[data-turn="2"][data-phase="draw"][data-draw-command="45"]').wait_for(timeout=35000)
        event_backs = page.locator('#quest-battle-player-hand li[data-kind="event"][data-masked="true"]').count()
        print("Host event card backs during normal event refill:", event_backs, flush=True)
        if args.wit:
            assert event_backs == 3, "The two special cards and normal event card must all be face down."
        if args.capture:
            page.screenshot(path=args.capture)
    page.wait_for_function("""() => {
      const d=document.querySelector('#quest-map-battle')?.dataset;
      return d?.turn==='2' && d?.moveResult==='settled';
    }""",timeout=35000)
    chronological = page.evaluate("window.watchFixture.chronological")
    browser.close()

result = [row for row in chronological if row["turn"]=="2"]
print(json.dumps(result, indent=2))
move = next((i for i,r in enumerate(result) if r["key"]=="data-phase" and r["value"]=="move"),-1)
settle = next((i for i,r in enumerate(result) if r["key"]=="data-move-result" and r["value"]=="revealing"),-1)
assert 0 <= move < settle, "The second turn must present SC17 before its SC19 movement result."
event = next((i for i,r in enumerate(result) if r["key"]=="data-draw-command" and r["value"]=="45"),-1)
event_done = next((i for i,r in enumerate(result) if i>event and r["key"]=="data-draw-step-state"
                   and r["value"]=="settled"),-1)
assert 0 <= event < event_done < move, "Watch SC16 must finish dealing before the SC17 entrance."
assert result[settle]["at"] - result[move]["at"] >= 275, "The original Move entrance must be visible before the result."
if args.wit:
    special = [i for i,r in enumerate(result) if r["key"]=="data-draw-command" and r["value"]=="90"]
    assert len(special) == len(wit_packets) and all(i < event for i in special), "All SC60 deals must play before SC16."
    for start, following in zip(special, special[1:] + [event]):
        assert any(r["key"]=="data-draw-step-state" and r["value"]=="settled" for r in result[start:following]), \
            "Each SC60 deal must settle before the next draw."
