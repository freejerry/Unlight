#!/usr/bin/env python3
"""Replay the first Watch defense, sweep and DropTable exit from original Ruby frames."""
import argparse
import json
from pathlib import Path
import re

from playwright.sync_api import expect, sync_playwright


TRACE = Path(__file__).with_name('fixtures') / 'match-watch-traces.mjs'
TIMEOUT = 18000


def read_trace(case):
    if case == 'combat-join':
        joined = json.loads(TRACE.with_name('watch-combat-join.json').read_text())['hostAttack']
        packets = joined['trace']
        first_roll = next(i for i, line in enumerate(packets) if line.startswith('SC 001b'))
        return packets[:first_roll + 1], joined['hostName']
    source = TRACE.read_text(encoding='utf-8')
    source = source.split('export const watchToTurnLimit', 1)[1] if case == 'guest-attack' else source.split('export const watchFromTurnThree', 1)[0]
    packets = re.findall(r"'((?:SC|CS) [0-9a-f]+)'", source)
    first_roll = next(i for i, line in enumerate(packets) if line.startswith('SC 001b'))
    return packets[:first_roll + 1], '對戰七六七零' if case == 'guest-attack' else '對戰七丁丙己'


def replay(page, origin, trace, host_name, case, directory):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    fixture = origin + '/watch-timer-hide-fixture'
    page.route(fixture, lambda route: route.fulfill(
        content_type='text/html', body='<!doctype html><link rel="stylesheet" href="/source-login/quest-map.css">'
        '<main id="stage"><button id="login-submit"></button><div id="match"></div></main>',
    ))
    page.goto(fixture)
    page.evaluate("""async ({ trace, hostName, combatJoin }) => {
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
      const opening = { ...session, ...start, roomId: '690c755f9a9', playerName: hostName, messages };
      const readClock = () => {
        const node = document.querySelector('.quest-battle-phase-timer');
        if (node) return {
          opacity: Number(getComputedStyle(node).opacity),
          gauges: [...node.querySelectorAll('.quest-battle-time-gauge')].map(gauge => gauge.style.transform),
          output: node.querySelector('[role="timer"]')?.value ?? null,
        };
        return null;
      };
      const tokens = new WeakMap();
      let nextToken = 0;
      const tableArtwork = () => document.querySelector('#quest-map-battle .quest-battle-table');
      const readTableArtwork = () => {
        const table = tableArtwork();
        const images = [...(table?.querySelectorAll('img') ?? [])];
        if (!images.length) return null;
        return { opacity: Number(getComputedStyle(table).opacity), layers: images.map(image => {
          if (!tokens.has(image)) tokens.set(image, ++nextToken);
          return { file: image.src.split('/').at(-1), token: tokens.get(image) };
        }) };
      };
      const readCards = seat => [...document.querySelectorAll(`#quest-battle-${seat}-table > .quest-battle-reveal-card`)]
        .filter(card => card.querySelector('canvas[aria-label]:not([aria-label="背面卡片"])'));
      const readFaces = () => ['player', 'opponent'].map(seat => readCards(seat).map(card => Number(card.dataset.cardId)));
      const rememberFaces = () => ['player', 'opponent'].flatMap(seat => readCards(seat));
      const result = window.qaWatchClock = { readClock, readTableArtwork, readFaces, rememberFaces, delivered: [], writes: [], sweeps: [] };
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
            at: performance.now(), clock: readClock(), artwork: readTableArtwork(), timing, frames,
            location: [parseFloat(this.style.left), parseFloat(this.style.top)], retainedIdentity: result.beforeSweep?.includes(this) };
          result.sweeps.push(sweep);
          animation.finished.then(() => { sweep.done = performance.now(); }, () => {});
        }
        if (this.classList.contains('quest-battle-phase-timer') && frames.at(-1)?.opacity === 0) {
          result.fade = { frames, timing, at: performance.now() };
          animation.finished.then(() => { result.fade.done = performance.now(); }, () => {});
        }
        if (this === tableArtwork() && frames.at(-1)?.opacity === 0) {
          result.artworkFade = { frames, timing, at: performance.now(), artwork: readTableArtwork() };
          animation.finished.then(() => { result.artworkFade.done = performance.now(); }, () => {});
        }
        return animation;
      };
      new MutationObserver(() => {
        if (result.armed && !result.dice && document.querySelector('#quest-battle-dice-roll[data-state="rolling"]')) {
          result.dice = { at: performance.now(), clock: readClock(), artwork: readTableArtwork() };
        }
      }).observe(document.getElementById('stage'), { subtree: true, childList: true, attributes: true });
      const packets = trace.slice(ready + 1);
      let cursor = 0;
      result.through = prefix => {
        const end = packets.findIndex((line, index) => index >= cursor && line.startsWith(prefix));
        if (end < cursor) throw new Error('Original Watch packet was not found: ' + prefix);
        while (cursor <= end) deliver(packets[cursor++]);
      };
      result.through(combatJoin ? 'SC 001601' : 'SC 0011');
    }""", {'trace': trace, 'hostName': host_name, 'combatJoin': case == 'combat-join'})
    arena = page.locator('#quest-map-battle')
    if case == 'combat-join':
        expect(arena).to_have_attribute('data-audience-join', 'combat', timeout=TIMEOUT)
        expect(arena).to_have_attribute('data-combat-role', 'attack', timeout=TIMEOUT)
    else:
        expect(arena).to_have_attribute('data-phase', 'move', timeout=TIMEOUT)
    own_ids, foe_ids = {
        'from-start': ([44, 45, 259], [48, 39, 459]),
        'combat-join': ([9, 49], [50, 17, 64]),
        'guest-attack': ([44, 57, 259], [40, 45, 460]),
    }[case]
    guest_attacks = case == 'guest-attack'
    if case != 'combat-join':
        page.evaluate("window.qaWatchClock.through('SC 0016')")
        expect(arena).to_have_attribute('data-combat-role', 'waiting' if guest_attacks else 'attack', timeout=TIMEOUT)
    assert page.evaluate('window.qaWatchClock.readFaces()') == [[], []], 'No public face before SC23.'
    page.evaluate("window.qaWatchClock.through('SC 0017')")
    after_attack = [[], foe_ids] if guest_attacks else [own_ids, []]
    def check_faces(expected, phase):
        try:
            page.wait_for_function("expected => JSON.stringify(window.qaWatchClock.readFaces()) === JSON.stringify(expected)",
                                   arg=expected, timeout=5000)
        except Exception as error:
            found = page.evaluate('window.qaWatchClock.readFaces()')
            (directory / 'watch-reveal-failure.json').write_text(json.dumps(dict(phase=phase, expected=expected, found=found)))
            page.screenshot(path=directory / 'watch-reveal-failure.jpg')
            raise AssertionError(f'{phase}: expected {expected}, found {found}') from error
    check_faces(after_attack, 'SC23')
    page.screenshot(path=directory / 'watch-attack-open.jpg')
    page.evaluate("window.qaWatchClock.through('SC 0018')")
    page.wait_for_function("""role => {
      const clock = window.qaWatchClock.readClock();
      const stage = document.getElementById('quest-map-battle');
      return stage.dataset.exchangeIndex === '1' && stage.dataset.combatRole === role
        && clock?.opacity === 1 && clock?.output === '60';
    }""", arg='defense' if guest_attacks else 'waiting', timeout=TIMEOUT)
    watching = page.evaluate('window.qaWatchClock.readClock()')
    assert watching['gauges'] == ['scaleX(1)', 'scaleX(1)']
    page.evaluate("window.qaWatchClock.through('SC 0019')")
    page.wait_for_function("window.qaWatchClock.readClock()?.output === null", timeout=TIMEOUT)
    check_faces([own_ids, foe_ids], 'SC25')
    page.screenshot(path=directory / 'watch-defense-open.jpg')
    page.evaluate('window.qaWatchClock.beforeSweep = window.qaWatchClock.rememberFaces()')
    frozen = page.evaluate('window.qaWatchClock.readClock()')
    assert frozen['gauges'] == watching['gauges'] and frozen['opacity'] == 1
    prior_artwork = page.evaluate('window.qaWatchClock.readTableArtwork()')
    assert arena.locator('[data-combat-command="done"]:visible').count() == 0
    page.evaluate("""() => {
      window.qaWatchClock.armed = true;
      window.qaWatchClock.through('SC 001b');
    }""")

    failure = None
    capture = None
    capture_artwork = None
    try:
        page.wait_for_function("""(() => {
          const { fade, readClock, sweeps, dice } = window.qaWatchClock;
          const opacity = readClock()?.opacity;
          return (fade && opacity > .12 && opacity < .78) || (!fade && sweeps.length && !readClock()) || !!dice;
        })()""", timeout=TIMEOUT)
        capture, capture_artwork = page.evaluate(
            '[window.qaWatchClock.readClock(), window.qaWatchClock.readTableArtwork()]'
        )
        page.screenshot(path=directory / 'watch-timer-hide.jpg')
        page.wait_for_function('window.qaWatchClock.dice !== undefined', timeout=TIMEOUT)
    except Exception as error:
        failure = error
    evidence = page.evaluate("""() => {
      const { sweeps, fade, artworkFade, dice, delivered, writes } = window.qaWatchClock;
      const arena = document.getElementById('quest-map-battle');
      return { sweeps, fade, artworkFade, dice, delivered, writes, arena: { ...arena.dataset } };
    }""")
    evidence.update(watching=watching, frozen=frozen, capture=capture, priorArtwork=prior_artwork,
                    captureArtwork=capture_artwork, errors=errors)
    (directory / 'watch-timer-hide.json').write_text(json.dumps(evidence, indent=2) + '\n')
    if failure:
        raise failure
    assert not errors and not evidence['writes'], evidence
    assert evidence['delivered'] == trace[trace.index('CS 0005') + 1:]
    own = [sweep for sweep in evidence['sweeps'] if sweep['side'] == 'quest-battle-player-table']
    foe = [sweep for sweep in evidence['sweeps'] if sweep['side'] == 'quest-battle-opponent-table']
    assert all(sweep['retainedIdentity'] for sweep in own + foe), 'Identical SC25/26 must keep both sets of face-up cards.'
    for side in (own, foe):
        for slot, sweep in enumerate(side, start=1):
            assert abs(sweep['timing']['duration'] - 200 / 1.7) < .001
            assert abs(sweep['timing']['delay'] - slot * 40 / 1.7) < .001
            offset = [float(axis.removesuffix('px')) for axis in sweep['frames'][-1]['translate'].split()]
            assert [value + delta for value, delta in zip(sweep['location'], offset)] == [40, 105]
    assert [sweep['id'] for sweep in own] == own_ids
    assert [sweep['id'] for sweep in foe] == foe_ids
    assert max(sweep['done'] for sweep in own) <= min(sweep['at'] for sweep in foe)
    assert all(sweep['clock'] == frozen for sweep in own + foe), 'The Watch clock stays full and visible through both sweeps.'
    fade = evidence['fade']
    assert fade['frames'] == [{'opacity': 1}, {'opacity': 0}] and fade['timing']['duration'] == 200
    assert max(sweep['done'] for sweep in foe) <= fade['at'] <= fade['done'] <= evidence['dice']['at']
    assert evidence['dice']['clock'] is None
    assert capture and 0 < capture['opacity'] < 1 and capture['gauges'] == watching['gauges']
    assert prior_artwork and prior_artwork['opacity'] == 1
    assert all(sweep['artwork'] == prior_artwork for sweep in own + foe), 'SC26 must retain the same DropTable nodes.'
    artwork_fade = evidence['artworkFade']
    assert artwork_fade['artwork']['layers'] == prior_artwork['layers']
    assert max(sweep['done'] for sweep in foe) <= artwork_fade['at'] <= artwork_fade['done'] <= evidence['dice']['at']
    assert abs(artwork_fade['at'] - fade['at']) <= 20, 'The artwork and timer should fade together.'
    assert artwork_fade['frames'] == [{'opacity': 1}, {'opacity': 0}] and artwork_fade['timing']['duration'] == 200
    assert capture_artwork and 0 < capture_artwork['opacity'] < 1
    assert evidence['dice']['artwork'] is None
    print(f'Watch {case}: SC26 kept the same artwork and clock through both sweeps, then faded them before SC27.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=4840)
    parser.add_argument('--screens', type=Path)
    parser.add_argument('--chromium', default='/usr/bin/chromium')
    parser.add_argument('--case', choices=['from-start', 'combat-join', 'guest-attack'], default='from-start')
    parser.add_argument('--validate-trace', action='store_true')
    args = parser.parse_args()
    trace, host_name = read_trace(args.case)
    assert [line[:7] for line in trace[-2:]] == ['SC 001a', 'SC 001b']
    defence_close = next(line for line in reversed(trace[:-2]) if line.startswith('SC 0019'))
    assert defence_close[7:] == trace[-2][7:]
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
            replay(page, f'http://127.0.0.1:{args.port}', trace, host_name, args.case, args.screens)
        finally:
            browser.close()


if __name__ == '__main__':
    main()
