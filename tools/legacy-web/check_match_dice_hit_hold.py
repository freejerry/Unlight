#!/usr/bin/env python3
"""Replay the original player's defence and measure the hit and damage captions."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--port", type=int, default=4543)
parser.add_argument("--chromium", default="/usr/bin/chromium")
parser.add_argument("--capture", type=Path)
args = parser.parse_args()
fixture = Path(__file__).parent / "fixtures/match-terminal-unopposed-dice.json"
trace = json.loads(fixture.read_text(encoding="utf-8"))
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=args.chromium, args=["--disable-gpu", "--renderer-process-limit=1"])
    page = browser.new_page(viewport={"width": 780, "height": 680}, reduced_motion="no-preference")
    entry = f"http://127.0.0.1:{args.port}/match-dice-hit-fixture"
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
          const replies = packets.slice(start, cursor);
          queueMicrotask(() => {
            for (const frame of replies) {
              const bytes = body(frame);
              const command = readReply(bytes).command;
              for (const observer of [...observers]) if (observer.commands.includes(command)) observer.receive(readReply(bytes));
            }
          });
        }
      };
      const { signal } = new AbortController();
      const play = observeGameDuel(socket, opening, { signal });
      const room = { id: opening.roomId, players: [{ id: 2, name: '館舍驗收' }, { id: opening.opponentPlayerId, name: opening.opponentName }] };
      const render = await prepareMatchOpening({ role: 'host', opening, play, room }, {
        document, signal, session: { async readMatchRoomAvatar() { return { equippedPartIds: [] }; } }
      });
      const hits = new Map();
      const hitBevel = 'invert(1) brightness(0.5) invert(1)';
      const measurement = { hits, writes, captions: [], bevels: [], hitBevel };
      window.diceTiming = measurement;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, options) {
        if (this.id === 'quest-battle-dice-symbols') {
          measurement.fade = performance.now();
          measurement.fadeDuration = options.duration;
        }
        const animation = animate.call(this, frames, options);
        if (options?.composite === 'add' && frames?.filter?.[0] === hitBevel) {
          const caption = this.matches('.quest-battle-damage-number') ? 'number'
            : this.matches('img[src$="/dice-damage-label.png"]') ? 'label' : null;
          const layer = caption ?? (this.matches('canvas.quest-battle-hit-effect') ? 'impact'
            : this.matches('img.quest-battle-stand') ? 'stand'
            : this.matches('.quest-battle-standees > img[data-side]') ? 'shadow' : 'unexpected');
          const bevel = { node: this, layer, side: this.dataset.side, started: performance.now() };
          if (caption) {
            const distance = Number(document.getElementById('quest-map-battle').dataset.distance);
            const playerX = [288, 184, 80][distance - 1];
            const offset = caption === 'number' ? -240 : 23;
            bevel.side = Number.parseFloat(this.style.left) === playerX + offset ? 'player' : 'unexpected';
          }
          const opacity = measurement.captions.find(entry =>
            entry.node === this && entry.properties.includes('opacity'))?.animation;
          measurement.bevels.push(bevel);
          requestAnimationFrame(() => {
            bevel.painted = getComputedStyle(this).filter.endsWith(hitBevel);
            if (!opacity) return;
            // Exercise the 20 ms overlap at a fixed caption age, independent of display refresh.
            const previousTime = opacity.currentTime;
            try {
              opacity.currentTime = 310;
              const style = getComputedStyle(this);
              bevel.overlap = { opacity: Number(style.opacity), painted: style.filter.endsWith(hitBevel) };
            } finally {
              opacity.currentTime = previousTime;
            }
            requestAnimationFrame(function sampleCaption() {
              if (bevel.cancelled !== undefined || opacity.currentTime >= 320) return;
              const style = getComputedStyle(bevel.node);
              const alpha = Number(style.opacity);
              if (alpha > 0 && style.filter.endsWith(hitBevel)) {
                bevel.naturalOverlap = { age: opacity.currentTime, opacity: alpha, translate: bevel.node.style.translate };
                return;
              }
              requestAnimationFrame(sampleCaption);
            });
          });
          const cancel = animation.cancel.bind(animation);
          animation.cancel = () => {
            bevel.cancelled ??= performance.now();
            bevel.captionAgeAtEnd = opacity?.currentTime;
            return cancel();
          };
        }
        if (options?.delay === 300 && this.matches('.quest-battle-damage-number, img[src$="/dice-damage-label.png"]')) {
          measurement.captions.push({ node: this, animation, properties: Object.keys(frames[0]) });
        }
        return animation;
      };
      new MutationObserver(records => {
        for (const record of records) {
          const node = record.target;
          if (node.parentElement?.id === 'quest-battle-dice-symbols' && node.src.includes('/dice-result-hit-') && !hits.has(node)) {
            hits.set(node, performance.now());
          }
          if (node.id === 'quest-battle-player-hp' && node.dataset.hp === '0') measurement.hpZero ??= performance.now();
        }
      }).observe(document.querySelector('#match'), { attributes: true, subtree: true, attributeFilter: ['src', 'data-hp'] });
      await render(document.querySelector('#match'));
    }""", trace)
    page.locator('#quest-map-battle[data-phase="move"]').wait_for(timeout=18000)
    page.locator('[data-move-command="stay"]').click()
    page.locator('[data-move-command="done"]').click()
    page.locator('[data-combat-command="done"]:visible').click(timeout=15000)
    page.wait_for_function("window.diceTiming.hits.size === 7", timeout=24000)
    page.wait_for_function("performance.now() - Math.max(...window.diceTiming.hits.values()) >= 635", timeout=3000)
    sample = page.evaluate("""() => ({
      elapsed: performance.now() - Math.max(...window.diceTiming.hits.values()),
      hasSymbols: Boolean(document.getElementById('quest-battle-dice-symbols')),
    })""")
    if args.capture:
        page.screenshot(path=args.capture)
    page.wait_for_function("window.diceTiming.fade !== undefined && window.diceTiming.hpZero !== undefined", timeout=10000)
    timing = page.evaluate("""() => {
      const { hits, writes, fade, fadeDuration, hpZero } = window.diceTiming;
      const launches = Array.from(hits.values());
      return { launches, writes, fade, fadeDuration, hpZero, lastHitToFade: fade - Math.max(...launches) };
    }""")
    page.wait_for_function("new Set(window.diceTiming.captions.map(entry => entry.node)).size === 2", timeout=5000)
    page.wait_for_function("window.diceTiming.bevels.some(bevel => bevel.cancelled !== undefined)", timeout=5000)
    bevels = page.evaluate("""() => {
      const { bevels, hitBevel } = window.diceTiming;
      return bevels.map(({ node, layer, side, started, cancelled, painted, overlap, naturalOverlap, captionAgeAtEnd }) => ({
        layer, side, painted, overlap, naturalOverlap, captionAgeAtEnd, duration: cancelled - started,
        cleared: !getComputedStyle(node).filter.includes(hitBevel),
        translateAfter: node.style.translate,
      }));
    }""")
    captions = page.evaluate("""async () => {
      const captions = window.diceTiming.captions;
      for (const { animation } of captions) {
        animation.pause();
        // Sample 120 ms into the original entrance, after its 300 ms delay.
        animation.currentTime = 420;
      }
      await Promise.all(captions.map(({ animation }) => animation.ready));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const nodes = [...new Set(captions.map(({ node }) => node))];
      return nodes.map(node => {
        const animations = captions.filter(entry => entry.node === node).map(({ animation, properties }) => {
          const { duration, delay } = animation.effect.getTiming();
          return { properties, duration, delay };
        });
        const { opacity, scale } = getComputedStyle(node);
        return { opacity: Number(opacity), scale: Number(scale), animations };
      });
    }""")
    print(json.dumps({**timing, "sample": sample, "captions": captions, "bevels": bevels}, indent=2))
    browser.close()
assert timing["writes"] == [packet for packet in trace["packets"] if packet.startswith("CS ")]
assert timing["fadeDuration"] == 300
assert timing["hpZero"] - timing["fade"] >= 250, "Damage must still follow the results fade."
assert 240 <= timing["lastHitToFade"] <= 390, "Flash scales the 500 ms results hold to 294 ms."
assert not sample["hasSymbols"], "The scaled hold and 300 ms fade must finish before the sample."
assert sorted((bevel["side"], bevel["layer"]) for bevel in bevels) == [
    ("player", "impact"), ("player", "label"), ("player", "number"), ("player", "shadow"), ("player", "stand"),
], bevels
assert all(bevel["painted"] and bevel["cleared"] and 90 <= bevel["duration"] <= 155 for bevel in bevels), bevels
for bevel in bevels:
    if bevel["layer"] in {"label", "number"}:
        assert bevel["overlap"]["painted"] and 0.002 <= bevel["overlap"]["opacity"] <= 0.005, bevel
        assert 300 < bevel["captionAgeAtEnd"] <= 337, bevel
        assert bevel["translateAfter"] == "", bevel
        if sample := bevel.get("naturalOverlap"):
            assert 300 < sample["age"] < 320 and 0 < sample["opacity"] <= 0.013, bevel
for caption in captions:
    assert caption["animations"] == [
        {"properties": ["opacity"], "duration": 200, "delay": 300},
        {"properties": ["scale"], "duration": 250, "delay": 300},
    ], "The caption's opacity and scale have independent tweens in Flash."
    assert 0.408 <= caption["opacity"] <= 0.416, "Sine-in opacity at 120/200 ms."
    assert 2.515 <= caption["scale"] <= 2.521, "Bounce.easeInOut scale at 120/250 ms."
