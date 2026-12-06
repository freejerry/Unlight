#!/usr/bin/env python3
"""Replay the first Watch defense, sweep and roll from recorded original Ruby frames."""
import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright


TRACE = Path(__file__).with_name('fixtures') / 'match-watch-traces.mjs'
TIMEOUT = 18000


def read_trace():
    source = TRACE.read_text(encoding='utf-8').split('export const watchFromTurnThree', 1)[0]
    packets = re.findall(r"'((?:SC|CS) [0-9a-f]+)'", source)
    first_roll = next(i for i, line in enumerate(packets) if line.startswith('SC 001b'))
    return packets[:first_roll + 1]


def replay(page, origin, trace, directory):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    fixture = origin + '/watch-timer-hide-fixture'
    page.route(fixture, lambda route: route.fulfill(
        content_type='text/html', body='<!doctype html><link rel="stylesheet" href="/source-login/quest-map.css">'
        '<main id="stage"><button id="login-submit"></button><div id="match"></div></main>',
    ))
    page.goto(fixture)
    page.evaluate("""async trace => {
      const { prepareMatchOpening } = await import('/source-login/match-duel.js');
      const { observeWatchDuel } = await import('/session.js');
      const { readReply } = await import('/wire.js');
      const { readWatchSession, readWatchStart } = await import('/match-watch-data.js');
      const frame = line => Uint8Array.from(line.slice(3).match(/../g), byte => parseInt(byte, 16));
      const header = prefix => readReply(frame(trace.find(line => line.startsWith(prefix))));
      const session = readWatchSession(header('SC 0008'));
      const start = readWatchStart(header('SC 000b'), session.rule);
      const ready = trace.indexOf('CS 0005');
      const messages = trace.slice(2, ready).filter(line => line.startsWith('SC 0007'))
        .map(line => ({ command: 6, value: readReply(frame(line)).string(65536, true) }));
      const opening = { ...session, ...start, roomId: '690c755f9a9', playerName: '對戰七丁丙己', messages };
      const readClock = () => {
        const node = document.querySelector('.quest-battle-phase-timer');
        if (node) return {
          opacity: Number(getComputedStyle(node).opacity),
          gauges: [...node.querySelectorAll('.quest-battle-time-gauge')].map(gauge => gauge.style.transform),
          output: node.querySelector('[role="timer"]')?.value ?? null,
        };
        return null;
      };
      const result = window.qaWatchClock = { readClock, delivered: [], writes: [], sweeps: [] };
      let deliver;
      const socket = {
        closed: new Promise(() => {}), assertOpen() {},
        observe(commands, receive) {
          deliver = line => {
            const packet = readReply(frame(line));
            result.delivered.push(line);
            if (commands.includes(packet.command)) receive(packet);
          };
          return () => {};
        },
        send(opcode) { result.writes.push(opcode); },
      };
      const { signal } = new AbortController();
      const play = observeWatchDuel(socket, opening, { signal });
      const render = await prepareMatchOpening({ role: 'audience', opening, play, room: {
        id: opening.roomId, players: [
          { id: 1, name: opening.playerName }, { id: opening.opponentPlayerId, name: opening.opponentName },
        ],
      } }, { document, signal, session: { async readMatchRoomAvatar() { return { equippedPartIds: [] }; } } });
      await render(document.querySelector('#match'));

      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, timing) {
        const animation = animate.call(this, frames, timing);
        if (!result.armed) return animation;
        if (this.dataset.sweep === 'discard') {
          const sweep = { side: this.parentElement.id, id: Number(this.dataset.cardId),
            at: performance.now(), clock: readClock() };
          result.sweeps.push(sweep);
          animation.finished.then(() => { sweep.done = performance.now(); }, () => {});
        }
        if (this.classList.contains('quest-battle-phase-timer') && frames.at(-1)?.opacity === 0) {
          result.fade = { frames, timing, at: performance.now() };
          animation.finished.then(() => { result.fade.done = performance.now(); }, () => {});
        }
        return animation;
      };
      new MutationObserver(() => {
        if (result.armed && !result.dice && document.querySelector('#quest-battle-dice-roll[data-state="rolling"]')) {
          result.dice = { at: performance.now(), clock: readClock() };
        }
      }).observe(document.getElementById('stage'), { subtree: true, childList: true, attributes: true });
      const packets = trace.slice(ready + 1);
      let cursor = 0;
      result.through = prefix => {
        const end = packets.findIndex((line, index) => index >= cursor && line.startsWith(prefix));
        if (end < cursor) throw new Error('Original Watch packet was not found: ' + prefix);
        while (cursor <= end) deliver(packets[cursor++]);
      };
      result.through('SC 0011');
    }""", trace)
    arena = page.locator('#quest-map-battle')
    expect(arena).to_have_attribute('data-phase', 'move', timeout=TIMEOUT)
    page.evaluate("window.qaWatchClock.through('SC 001800')")
    page.wait_for_function("""() => {
      const clock = window.qaWatchClock.readClock();
      const stage = document.getElementById('quest-map-battle');
      return stage.dataset.exchangeIndex === '1' && stage.dataset.combatRole === 'waiting'
        && clock?.opacity === 1 && clock?.output === '60';
    }""", timeout=TIMEOUT)
    watching = page.evaluate('window.qaWatchClock.readClock()')
    assert watching['gauges'] == ['scaleX(1)', 'scaleX(1)']
    page.evaluate("window.qaWatchClock.through('SC 0019')")
    page.wait_for_function("window.qaWatchClock.readClock()?.output === null", timeout=TIMEOUT)
    frozen = page.evaluate('window.qaWatchClock.readClock()')
    assert frozen['gauges'] == watching['gauges'] and frozen['opacity'] == 1
    assert arena.locator('[data-combat-command="done"]:visible').count() == 0
    page.evaluate("""() => {
      window.qaWatchClock.armed = true;
      window.qaWatchClock.through('SC 001b');
    }""")

    failure = None
    capture = None
    try:
        page.wait_for_function("""(() => {
          const { fade, readClock, sweeps, dice } = window.qaWatchClock;
          const opacity = readClock()?.opacity;
          return (fade && opacity > .12 && opacity < .78) || (!fade && sweeps.length && !readClock()) || !!dice;
        })()""", timeout=TIMEOUT)
        capture = page.evaluate('window.qaWatchClock.readClock()')
        page.screenshot(path=directory / 'watch-timer-hide.jpg')
        page.wait_for_function('window.qaWatchClock.dice !== undefined', timeout=TIMEOUT)
    except Exception as error:
        failure = error
    evidence = page.evaluate("""() => {
      const { sweeps, fade, dice, delivered, writes } = window.qaWatchClock;
      const arena = document.getElementById('quest-map-battle');
      return { sweeps, fade, dice, delivered, writes, arena: { ...arena.dataset } };
    }""")
    evidence.update(watching=watching, frozen=frozen, capture=capture, errors=errors)
    (directory / 'watch-timer-hide.json').write_text(json.dumps(evidence, indent=2) + '\n')
    if failure:
        raise failure
    assert not errors and not evidence['writes'], evidence
    assert evidence['delivered'] == trace[trace.index('CS 0005') + 1:]
    own = [sweep for sweep in evidence['sweeps'] if sweep['side'] == 'quest-battle-player-table']
    foe = [sweep for sweep in evidence['sweeps'] if sweep['side'] == 'quest-battle-opponent-table']
    assert [sweep['id'] for sweep in own] == [44, 45, 259]
    assert [sweep['id'] for sweep in foe] == [48, 39, 459]
    assert max(sweep['done'] for sweep in own) <= min(sweep['at'] for sweep in foe)
    assert all(sweep['clock'] == frozen for sweep in own + foe), 'The Watch clock stays full and visible through both sweeps.'
    fade = evidence['fade']
    assert fade['frames'] == [{'opacity': 1}, {'opacity': 0}] and fade['timing']['duration'] == 200
    assert max(sweep['done'] for sweep in foe) <= fade['at'] <= fade['done'] <= evidence['dice']['at']
    assert evidence['dice']['clock'] is None
    assert capture and 0 < capture['opacity'] < 1 and capture['gauges'] == watching['gauges']
    print('Watch SC25 froze a full clock, SC26 swept both rows then faded it for 200 ms, and SC27 rolled after removal.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=4840)
    parser.add_argument('--screens', type=Path)
    parser.add_argument('--chromium', default='/usr/bin/chromium')
    parser.add_argument('--validate-trace', action='store_true')
    args = parser.parse_args()
    trace = read_trace()
    assert [line[:7] for line in trace[-4:]] == ['SC 0019', 'SC 0007', 'SC 001a', 'SC 001b']
    assert trace[-4][7:] == trace[-2][7:]
    if args.validate_trace:
        print(f'Validated {len(trace)} archived first-exchange Watch frames.')
        return
    if not args.screens:
        parser.error('--screens is required to store browser evidence')
    args.screens.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as tool:
        browser = tool.chromium.launch(executable_path=args.chromium, args=[
            '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--renderer-process-limit=1',
        ])
        try:
            page = browser.new_page(viewport={'width': 780, 'height': 680}, reduced_motion='no-preference')
            replay(page, f'http://127.0.0.1:{args.port}', trace, args.screens)
        finally:
            browser.close()


if __name__ == '__main__':
    main()
