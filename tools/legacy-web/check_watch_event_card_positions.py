#!/usr/bin/env python3
import argparse
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description="Replay original Watch SC54 through the modern table renderer")
parser.add_argument("--port", type=int, default=4390)
parser.add_argument("--chromium", default="/usr/bin/chromium")
args = parser.parse_args()
origin = f"http://127.0.0.1:{args.port}"
fixture = Path(__file__).parent / "fixtures/watch-event-card-use.json"
trace = json.loads(fixture.read_text())["trace"]
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium)
    page = browser.new_page(reduced_motion="reduce")
    entry = origin + "/watch-parity-fixture"
    page.route(entry, lambda route: route.fulfill(
        content_type="text/html",
        body='<!doctype html><title>Watch SC54 fixture</title><div id="stage"><button id="login-submit"></button></div>',
    ))
    page.goto(entry)
    result = page.evaluate("""async trace => {
      const { createQuestBattleMove } = await import('/source-login/quest-battle-move.js');
      const { observeWatchDuel } = await import('/session.js');
      const { readReply } = await import('/wire.js');
      const { readWatchSession, readWatchStart } = await import('/match-watch-data.js');
      const frame = line => Uint8Array.from(line.slice(3).match(/../g), byte => Number.parseInt(byte, 16));
      const prelude = trace.find(line => line.startsWith('SC 0008'));
      const opening = readWatchSession(readReply(frame(prelude)));
      const start = readWatchStart(readReply(frame(trace.find(line => line.startsWith('SC 000b')))), opening.rule);
      let listener;
      const socket = {
        closed: new Promise(() => {}), assertOpen() {},
        observe(commands, receive) {
          listener = body => { const decoded = readReply(body); if (commands.includes(decoded.command)) receive(decoded); };
          return () => {};
        }
      };
      const lifetime = new AbortController();
      const duel = observeWatchDuel(socket, { ...opening, ...start, roomId: 'watch-replay' }, { signal: lifetime.signal });
      const use = trace.indexOf('SC 00360100000595');
      for (const line of trace.slice(trace.indexOf('CS 0005')+1,use)) {
        if (line.startsWith('SC ')) listener(frame(line));
      }

      const battle = document.createElement('main');
      const add = tag => battle.appendChild(document.createElement(tag));
      document.body.append(battle);
      const hands = { root:battle, player:add('ol'), playerTable:add('ol') };
      const readBattle = () => duel.snapshot;
      const move = createQuestBattleMove({
        battle, readBattle, audience: true, multi: false,
        hud: {}, hands, status:add('output'), controls:add('section'), signal:lifetime.signal, isCurrent:()=>true,
        loadActionCards: async () => new Map(), animate: async () => {}, wait: async () => {}
      });
      const initial = readBattle();
      move.beginDraw(initial.turn, []);
      for (const { id, up, event } of [...initial.hand,...initial.exchange.battleTable]) {
        const node=hands.player.appendChild(document.createElement('li'));
        node.dataset.cardId=String(id);
        node.dataset.up=String(up);
        node.dataset.kind=event?'event':'action';
      }
      move.attach(new Map());
      move.beginCombat(initial.exchange.key);
      const positions = () => [...hands.playerTable.children].map(c => ({id:Number(c.dataset.cardId), x:parseFloat(c.style.left)}));
      const before = positions();

      listener(frame(trace[use]));
      move.update(readBattle());
      const atUse = positions();
      const receipt = readBattle().usedCards.at(-1);
      await move.cardUseSettled(receipt.sequence);
      const afterSweep = positions();

      // An ordinary withdrawal then a new drop, using the original Watch packet shapes.
      listener(frame('SC 0025010000000000'));
      move.update(readBattle());
      const afterRemove = positions();
      listener(frame('SC 0024010000000000'));
      move.update(readBattle());
      const afterDrop = positions();
      const observed = { before, atUse, afterSweep, afterRemove, afterDrop, revealedId: receipt.revealedId };
      lifetime.abort();
      return observed;
    }""",trace)
    browser.close()
print(json.dumps(result, indent=2))
assert result["revealedId"] == 1429, result
assert len(result["before"]) == 3, result
assert result["atUse"] == result["before"][:2], "The retained backs moved at SC54"
assert result["afterSweep"] == result["before"][:2], "The retained backs moved after the sweep"
assert [c["x"] for c in result["afterRemove"]] == [380], "The next ordinary withdrawal did not reflow the table"
assert [c["x"] for c in result["afterDrop"]] == [350, 410], "The next ordinary drop did not reflow the table"
