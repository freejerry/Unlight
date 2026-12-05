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
    page = browser.new_page(reduced_motion="no-preference")
    entry = origin + "/watch-parity-fixture"
    page.route(entry, lambda route: route.fulfill(
        content_type="text/html",
        body='<!doctype html><title>Watch SC54 fixture</title><div id="stage"><button id="login-submit"></button></div>',
    ))
    page.goto(entry)
    result = page.evaluate("""async trace => {
      const { createCoveredOpponentCards, createQuestBattleMove } = await import('/source-login/quest-battle-move.js');
      const { BATTLE_FPS, setStageRate } = await import('/source-login/stage-clock.js');
      const { observeWatchDuel } = await import('/session.js');
      const { readReply } = await import('/wire.js');
      const { readWatchSession, readWatchStart } = await import('/match-watch-data.js');
      const frame = line => Uint8Array.from(line.slice(3).match(/../g), byte => Number.parseInt(byte, 16));
      const prelude = trace.find(line => line.startsWith('SC 0008'));
      const opening = readWatchSession(readReply(frame(prelude)));
      const start = readWatchStart(readReply(frame(trace.find(line => line.startsWith('SC 000b')))), opening.rule);
      function replayUntil(event) {
        let deliver;
        const socket = {
          closed: new Promise(() => {}), assertOpen() {},
          observe(commands, receive) {
            deliver = line => { const reply = readReply(frame(line)); if (commands.includes(reply.command)) receive(reply); };
            return () => {};
          }
        };
        const lifetime = new AbortController();
        const duel = observeWatchDuel(socket, { ...opening, ...start, roomId: 'watch-replay' }, { signal: lifetime.signal });
        for (const line of trace.slice(trace.indexOf('CS 0005') + 1, trace.indexOf(event))) {
          if (line.startsWith('SC ')) deliver(line);
        }
        return { duel, lifetime, deliver };
      }
      const hostUse = 'SC 00360100000595';
      const { duel, lifetime, deliver } = replayUntil(hostUse);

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

      deliver(hostUse);
      move.update(readBattle());
      const atUse = positions();
      const receipt = readBattle().usedCards.at(-1);
      await move.cardUseSettled(receipt.sequence);
      const afterSweep = positions();

      // An ordinary withdrawal then a new drop, using the original Watch packet shapes.
      deliver('SC 0025010000000000');
      move.update(readBattle());
      const afterRemove = positions();
      deliver('SC 0024010000000000');
      move.update(readBattle());
      const afterDrop = positions();
      lifetime.abort();

      // Replay the captured guest's SC54 independently of the local test's host withdrawals and drops.
      const guestUse = 'SC 00360000000596';
      const guest = replayUntil(guestUse);
      guest.deliver(guestUse);
      const step = guest.duel.snapshot.extraDeals.at(-1);
      const guestHands = { opponent: add('ol'), opponentTable: add('ol') };
      const { signal } = guest.lifetime;
      const covered = createCoveredOpponentCards(guestHands, signal);
      setStageRate(BATTLE_FPS);
      covered.draw(step.opponentCountBefore, step.opponentTableCountBefore, false);
      const table = guestHands.opponentTable;
      const spent = table.lastElementChild;
      const survivors = Array.from(table.children).slice(0, -1);
      const left = survivors.map(node => node.style.left);
      const cues = [];
      const startTime = performance.now();
      const delay = duration => new Promise(resolve => setTimeout(resolve, duration));
      const record = (kind, value) => cues.push({
        kind, value, time: performance.now() - startTime, face: spent.dataset.revealedEventCardId ?? null,
      });
      await covered.sweepLast(step.opponentTableCountBefore, {
        signal, live: () => !signal.aborted, revealedId: step.revealedOpponentCardId,
        async loadActionCards(ids, lookup) {
          const query = new URLSearchParams(ids.map(id => ['id', String(id)]));
          const { cards } = await (await fetch('/api/action-card-catalog?' + query, { signal: lookup })).json();
          return new Map(cards.map(card => [card.id, card]));
        },
        async wait(ms) { record('wait', ms); await delay(ms); },
        async animate(node, frames, ms, _signal, stagger = 0) {
          record(node === spent && frames[0]?.translate ? 'sweep' : 'other animation', frames[0]);
          await delay(stagger + ms);
        },
      });
      const kept = Array.from(table.children).map((node, i) => node === survivors[i] && node.style.left === left[i]);
      const guestTiming = { cues, kept, removed: !spent.isConnected };
      guest.lifetime.abort();
      return { before, atUse, afterSweep, afterRemove, afterDrop, revealedId: receipt.revealedId, guestTiming };
    }""",trace)
    browser.close()
print(json.dumps(result, indent=2))
assert result["revealedId"] == 1429, result
assert len(result["before"]) == 3, result
assert result["atUse"] == result["before"][:2], "The retained backs moved at SC54"
assert result["afterSweep"] == result["before"][:2], "The retained backs moved after the sweep"
assert [c["x"] for c in result["afterRemove"]] == [380], "The next ordinary withdrawal did not reflow the table"
assert [c["x"] for c in result["afterDrop"]] == [350, 410], "The next ordinary drop did not reflow the table"

guest = result["guestTiming"]
cues = guest["cues"]
assert [(cue["kind"], cue["value"], cue["face"]) for cue in cues[:2]] == [
    ("wait", 100, "1430"), ("wait", 300, "1430"),
], "The guest's static face must appear before both original waits"
assert cues[1]["time"] - cues[0]["time"] >= 120, "The first wait must hand off on the next battle frame"
sweep = next(cue for cue in cues[2:] if cue["kind"] == "sweep")
assert sweep["face"] == "1430" and sweep["time"] - cues[1]["time"] >= 295
assert not any(cue["kind"] == "other animation" for cue in cues), "The face must open without scaling"
assert guest["kept"] == [True, True] and guest["removed"]
