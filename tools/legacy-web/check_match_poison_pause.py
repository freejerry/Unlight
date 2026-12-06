#!/usr/bin/env python3
"""Replay stock poison ticks and check each countdown with its own damage presentation."""
import argparse
import base64
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--capture", type=Path)
parser.add_argument("--capture-interleave", type=Path, help="Save the stage after the first side loses HP.")
parser.add_argument("--paralysis", action="store_true", help="Replay simultaneous poison and expiring paralysis.")
parser.add_argument("--phase-bar", action="store_true", help="Check the authored Draw and Move banner frames.")
args = parser.parse_args()
filename = "match-poison-paralysis.json" if args.paralysis else "match-poison-first-move.json"
fixture = Path(__file__).parent / "fixtures" / filename
trace = json.loads(fixture.read_text(encoding="utf-8"))
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium, args=["--disable-gpu", "--renderer-process-limit=1"])
    page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="no-preference")
    entry = f"http://127.0.0.1:{args.port}/match-poison-first-move-fixture"
    page.route(entry, lambda route: route.fulfill(
        content_type="text/html", body='<!doctype html><link rel="stylesheet" href="/source-login/quest-map.css">'
        '<main id="stage"><button id="login-submit"></button><div id="match"></div></main>',
    ))
    page.goto(entry)
    screen = None
    video_frames = []
    if args.phase_bar and args.capture:
        screen = page.context.new_cdp_session(page)

        def on_frame(frame):
            video_frames.append((frame["metadata"].get("timestamp", 0) * 1000, frame["data"]))
            screen.send("Page.screencastFrameAck", {"sessionId": frame["sessionId"]})

        screen.on("Page.screencastFrame", on_frame)
        screen.send("Page.startScreencast", {"format": "jpeg", "quality": 88})
    page.evaluate("""async ({ opening, packets, phaseBar }) => {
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
      const room = { id: opening.roomId, players: [{ id: 2, name: '房主驗收' }, { id: opening.opponentPlayerId, name: opening.opponentName }] };
      const render = await prepareMatchOpening({ role: 'host', opening, play, room }, {
        document, signal, session: { async readMatchRoomAvatar() { return { equippedPartIds: [] }; } }
      });
      const timing = window.poisonTiming = { changes: [], countdowns: [], paralyzedUntil: [], waits: [], writes };
      const battle = () => document.getElementById('quest-map-battle');
      const phaseFrames = window.phaseFrames = [];
      if (phaseBar) {
        const identities = new WeakMap();
        const samplePhase = () => {
          const stage = battle();
          const banner = stage?.querySelector('.quest-battle-phase');
          const key = banner?.dataset.phaseKey;
          if (!['drw', 'mov'].includes(key)) return;
          const nodes = [...banner.children];
          const files = nodes.map(node => node.src.split('/').at(-1));
          for (const node of nodes) if (!identities.has(node)) identities.set(node, phaseFrames.length);
          const record = { key, state: stage.dataset.phase, files, nodes: nodes.map(node => identities.get(node)),
            decoded: nodes.every(node => node.complete && node.naturalWidth > 0) };
          if (JSON.stringify(record) !== JSON.stringify(phaseFrames.at(-1)?.record)) {
            phaseFrames.push({ record, time: performance.timeOrigin + performance.now() });
          }
        };
        new MutationObserver(samplePhase).observe(document.body, { subtree: true, childList: true, attributes: true,
          attributeFilter: ['src', 'data-phase', 'data-phase-key'] });
        document.addEventListener('load', samplePhase, true);
      }
      const hp = side => document.getElementById(`quest-battle-${side}-hp`)?.dataset.hp;
      const sides = ['player', 'opponent'];
      const paralyzed = new Set();
      window.readPoisonWindow = () => {
        const { playerBuffs, opponentBuffs, phase, phaseHp, moveResult } = battle().dataset;
        return { elapsed: performance.now() - timing.changes.at(-1)?.time, playerBuffs, opponentBuffs,
          playerHp: hp('player'), opponentHp: hp('opponent'), phase, phaseHp, moveResult };
      };
      const observe = new MutationObserver(() => {
        const stage = battle();
        if (!stage) return;
        for (const side of sides) {
          if (hp(side) === (side === 'player' ? '6' : '7') && !timing.changes.some(change => change.side === side)) {
            timing.changes.push({ side, time: performance.now() });
          }
          const flags = stage.dataset[`${side}Buffs`]?.split(' ') ?? [];
          if (flags.includes('2:1:1')) paralyzed.add(side);
          else if (paralyzed.has(side)) {
            timing.paralyzedUntil.push({ side, time: performance.now() });
            paralyzed.delete(side);
          }
          if (flags.includes('1:1:1') && !timing.countdowns.some(tick => tick.side === side)) {
            timing.countdowns.push({ side, time: performance.now() });
          }
        }
        if (stage.dataset.moveResult === 'revealing') timing.reveal ??= performance.now();
      });
      observe.observe(document.body, { subtree: true, childList: true, attributes: true,
        attributeFilter: ['data-hp', 'data-player-buffs', 'data-opponent-buffs', 'data-move-result'] });
      const schedule = window.setTimeout;
      window.setTimeout = function(callback, delay, ...args) {
        if (battle()?.dataset.phaseHp === 'showing' && (delay === 588 || delay === 1000)) {
          timing.waits.push({ delay, time: performance.now() });
        }
        return schedule.call(this, callback, delay, ...args);
      };
      await render(document.querySelector('#match'));
    }""", {**trace, "phaseBar": args.phase_bar})
    page.locator('#quest-map-battle[data-phase="move"]').wait_for(timeout=18000)
    page.wait_for_function("""paralysis => {
      const { playerBuffs, opponentBuffs } = window.readPoisonWindow();
      return [playerBuffs, opponentBuffs].every(value => {
        const flags = value?.split(' ') ?? [];
        return flags.includes('1:1:2') && (!paralysis || flags.includes('2:1:1'));
      });
    }""", arg=args.paralysis)
    move_ok = page.locator('[data-move-command="done"]')
    expect(move_ok).to_be_enabled(timeout=12000)
    move_ok.click()
    page.wait_for_function("window.poisonTiming.changes.length === 1", timeout=10000)
    page.wait_for_function("performance.now() - window.poisonTiming.changes[0].time >= 330")
    interleave = page.evaluate("window.readPoisonWindow()")
    if args.capture_interleave:
        page.screenshot(path=args.capture_interleave)
    page.wait_for_function("window.poisonTiming.changes.length === 2", timeout=10000)
    page.wait_for_function("ms => window.readPoisonWindow().elapsed >= ms", arg=330 if args.paralysis else 800)
    sample = page.evaluate("window.readPoisonWindow()")
    if args.capture and not screen:
        page.screenshot(path=args.capture)
    page.wait_for_function("window.poisonTiming.countdowns.length === 2 && window.poisonTiming.reveal !== undefined", timeout=7000)
    if args.paralysis:
        page.wait_for_function("window.poisonTiming.paralyzedUntil.length === 2", timeout=4000)
    result = page.evaluate("window.poisonTiming")
    last_hp = result["changes"][-1]["time"]
    phases = page.evaluate("window.phaseFrames")
    capture_offset = None
    if screen:
        screen.send("Page.stopScreencast")
        move = [item for item in phases if item["record"]["key"] == "mov"]
        move_start = move[0]["time"]
        decoded = [item["time"] for item in move if item["record"]["decoded"] and item["time"] - move_start < 240]
        assert decoded, "The Move strip must decode before its entrance finishes."
        frame_time, frame = min((item for item in video_frames if item[0] >= min(decoded)),
                                key=lambda item: abs(item[0] - move_start - 115))
        capture_offset = frame_time - move_start
        args.capture.write_bytes(base64.b64decode(frame))
    print(json.dumps({**result, "interleave": interleave, "sample": sample,
                      "lastHpToMoveRevealMs": result["reveal"] - last_hp,
                      **({"phases": phases, "captureOffsetMs": capture_offset} if args.phase_bar else {})}, indent=2))
    browser.close()

assert result["writes"] == [packet for packet in trace["packets"] if packet.startswith("CS ")]
assert [wait["delay"] for wait in result["waits"]] == [588, 588]
assert 550 <= result["reveal"] - last_hp <= 760
assert result["reveal"] >= result["countdowns"][-1]["time"]
assert sample["playerHp"] == "6" and sample["opponentHp"] == "7"
if not args.paralysis:
    assert sample["playerBuffs"] == sample["opponentBuffs"] == "1:1:1"
    assert sample["moveResult"] in ("revealing", "sweeping", "settled")
# Flash evaluates each SC75 before draining the gauge and number threads queued by its SC43.
assert [event["side"] for event in result["countdowns"]] == [event["side"] for event in result["changes"]] == ["player", "opponent"]
first_hp, second_hp = (event["time"] for event in result["changes"])
first_tick, second_tick = (event["time"] for event in result["countdowns"])
assert first_tick < first_hp < second_tick < second_hp, "Each poison icon changes before its own queued HP number."
assert 550 <= second_tick - first_hp <= 750, "The second poison tick waits for the first side's injury hold."
assert interleave["playerHp"] == "6" and interleave["opponentHp"] == "8"
assert "1:1:1" in interleave["playerBuffs"].split() and "1:1:2" in interleave["opponentBuffs"].split()
if args.paralysis:
    expiry = {event["side"]: event["time"] for event in result["paralyzedUntil"]}
    assert first_hp < expiry["player"] <= second_tick < second_hp < expiry["opponent"] <= result["reveal"]
    assert 550 <= expiry["player"] - first_hp <= 750
    assert 550 <= expiry["opponent"] - second_hp <= 750
    assert sample["playerBuffs"] == "1:1:1"
    assert set(sample["opponentBuffs"].split()) == {"1:1:1", "2:1:1"}
if args.phase_bar:
    for key, first, last in [("drw", "drw-02", "drw-13"), ("mov", "mov-14", "mov-25")]:
        frames = [item["record"] for item in phases if item["record"]["key"] == key]
        assert all(len(record["files"]) == 1 for record in frames), "Flash shows one phase timeline at a time."
        assert frames[0]["files"] == [f"quest-battle-phase-{first}.png"]
        assert frames[-1]["files"] == [f"quest-battle-phase-{last}.png"]
        assert len({node for frame in frames for node in frame["nodes"]}) == 1, "A phase entrance keeps the same strip."
    move = [item for item in phases if item["record"]["key"] == "mov"]
    committed = next(item for item in move if item["record"]["state"] in ("committing", "settling"))
    assert move[0]["record"]["nodes"] == committed["record"]["nodes"], "Keep the Move strip when the player confirms."
    assert move[-1]["record"]["state"] == "moved", "Track the same strip through the Move settlement."
