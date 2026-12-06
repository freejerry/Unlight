#!/usr/bin/env python3
"""Replay the original Quest defense and verify the SC54–56 timer and DropTable exit."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from check_battle_fixture import TIMEOUT, mount_fixture


PLAN = Path(__file__).with_name('fixtures') / 'quest-q1-timer-hide.json'
CLOCK = '.quest-battle-phase-timer'


def read_spec():
    spec = json.loads(PLAN.read_text())
    assert [step['command'] for step in spec['steps']] == [
        '0016', '0017ff', '001a00000000', '001e0000039d0001', '001e000000190001', '002200000000',
    ]
    final = spec['steps'][-1]['replies']
    assert [reply[:4] for reply in final[-3:]] == ['0036', '0037', '0038']
    assert final[-3][4:] == final[-2][4:], 'SC54 and SC55 confirm the same two original card packs.'
    return spec


def replay(page, origin, spec, directory):
    errors, sockets = mount_fixture(page, origin, spec)
    page.evaluate('''() => {
      const clock = () => document.querySelector('.quest-battle-phase-timer');
      const readClock = () => {
        const node = clock();
        return node ? {
          opacity: Number(getComputedStyle(node).opacity),
          gauges: [...node.querySelectorAll('.quest-battle-time-gauge')].map(gauge => gauge.style.transform),
          running: Boolean(node.querySelector('[role="timer"]')),
        } : null;
      };
      const tokens = new WeakMap();
      let nextToken = 0;
      const token = node => {
        if (!tokens.has(node)) tokens.set(node, ++nextToken);
        return tokens.get(node);
      };
      const readOpponent = () => [...document.querySelectorAll('#quest-battle-opponent-table > *')]
        .map(card => ({ id: Number(card.dataset.cardId) || null, type: card.className, token: token(card) }));
      const tableArtwork = () => document.querySelector('#quest-map-battle .quest-battle-table');
      const readTableArtwork = () => {
        const node = tableArtwork();
        const images = [...(node?.querySelectorAll('img') ?? [])];
        return images.length ? { opacity: Number(getComputedStyle(node).opacity),
          layers: images.map(image => ({ file: image.src.split('/').at(-1), token: token(image) })),
          ready: images.some(image => image.complete && image.naturalWidth > 0) } : null;
      };
      const evidence = window.qaQuestTimer = { sweeps: [], opponent: [], readClock, readOpponent, readTableArtwork };
      let lastTable;
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (frames, timing) {
        const animation = animate.call(this, frames, timing);
        if (evidence.armed && this.dataset.sweep === 'discard') {
          const sweep = { id: Number(this.dataset.cardId), token: token(this), at: performance.now(),
            clock: readClock(), artwork: readTableArtwork() };
          evidence.sweeps.push(sweep);
          animation.finished.then(() => { sweep.done = performance.now(); }, () => {});
        }
        if (evidence.armed && this === clock() && frames.at(-1)?.opacity === 0) {
          evidence.fade = { at: performance.now(), frames, timing };
          animation.finished.then(() => { evidence.fade.done = performance.now(); }, () => {});
        }
        if (evidence.armed && this === tableArtwork() && frames.at(-1)?.opacity === 0) {
          evidence.artworkFade = { at: performance.now(), frames, timing, artwork: readTableArtwork() };
          animation.finished.then(() => { evidence.artworkFade.done = performance.now(); }, () => {});
        }
        return animation;
      };
      new MutationObserver(() => {
        const cards = readOpponent();
        const table = JSON.stringify(cards);
        if (table !== lastTable) {
          lastTable = table;
          evidence.opponent.push({ cards, at: performance.now(),
            phase: document.getElementById('quest-map-battle')?.dataset.exchangePhase });
        }
        const dice = document.getElementById('quest-battle-dice-roll');
        if (evidence.armed && dice?.dataset.state === 'rolling' && !evidence.dice) {
          evidence.dice = { at: performance.now(), clock: readClock(), artwork: readTableArtwork() };
        }
      }).observe(document.getElementById('stage'), { subtree: true, attributes: true, childList: true });
    }''')
    battle = page.locator('#quest-map-battle')
    expect(battle).to_have_attribute('data-phase', 'move', timeout=TIMEOUT)

    def act(selector, position=None):
        button = battle.locator(selector)
        expect(button).to_have_attribute('aria-disabled', 'false', timeout=TIMEOUT)
        button.click(position=position)

    act('[data-move-command="forward"]')
    act('[data-move-command="done"]')
    expect(battle).to_have_attribute('data-combat-role', 'defense', timeout=TIMEOUT)
    for card in (925, 25):
        act(f'#quest-battle-player-hand [data-card-id="{card}"] .quest-battle-card-primary', {'x': 26, 'y': 16})
    expect(battle.locator('#quest-battle-player-table [data-card-id="25"]')).to_be_visible()
    page.evaluate('window.qaBattleFixture.peer.hold(55)')
    act('[data-combat-command="done"]')
    page.wait_for_function('window.qaBattleFixture.peer.blocked === 55', timeout=TIMEOUT)
    expect(battle.locator(f'{CLOCK} [role="timer"]')).to_have_count(0)
    frozen = page.evaluate('window.qaQuestTimer.readClock()')
    assert frozen and not frozen['running'] and frozen['opacity'] == 1
    prior_opponent = page.evaluate('window.qaQuestTimer.readOpponent()')
    prior_artwork = page.evaluate('window.qaQuestTimer.readTableArtwork()')
    page.evaluate('''() => {
      window.qaQuestTimer.armed = true;
      window.qaBattleFixture.peer.release();
    }''')
    partial = None
    partial_artwork = None
    failure = None
    try:
        page.wait_for_function("""(() => {
          const { fade, readClock, sweeps, dice } = window.qaQuestTimer;
          const opacity = readClock()?.opacity;
          return (fade && opacity > .12 && opacity < .78) || (!fade && sweeps.length && !readClock()) || !!dice;
        })()""", timeout=TIMEOUT)
        partial, partial_artwork = page.evaluate(
            '[window.qaQuestTimer.readClock(), window.qaQuestTimer.readTableArtwork()]'
        )
        page.locator('#stage').screenshot(path=directory / 'quest-timer-hide.jpg', animations='allow')
        page.wait_for_function('window.qaQuestTimer.dice !== undefined', timeout=TIMEOUT)
    except Exception as error:
        failure = error
    result = page.evaluate("""() => {
      const { sweeps, fade, artworkFade, dice, readClock, opponent } = window.qaQuestTimer;
      const stage = document.getElementById('quest-map-battle');
      const tables = [...stage.querySelectorAll('#quest-battle-player-table, #quest-battle-opponent-table')];
      return { sweeps, fade, artworkFade, dice, opponent, phase: { ...stage.dataset },
        tables: tables.map(table => [...table.children].map(card => ({ ...card.dataset }))),
        clock: readClock(), transcript: window.qaBattleFixture.peer.transcript };
    }""")
    result.update(frozen=frozen, priorOpponent=prior_opponent, priorArtwork=prior_artwork,
                  screenshotClock=partial, screenshotArtwork=partial_artwork)
    (directory / 'quest-timer-hide.json').write_text(json.dumps(result, indent=2) + '\n')
    if failure:
        raise failure
    transcript = result['transcript']
    assert not errors and not sockets and transcript['failure'] is None, (errors, sockets, transcript)
    assert transcript['held'] == [55]
    assert transcript['commands'] == [step['command'] for step in spec['steps']]
    assert transcript['replies'] == [reply for step in spec['steps'] for reply in step['replies']]
    assert len(prior_opponent) == 2 and {card['id'] for card in prior_opponent} == {46, 43}, (
        'The SC52 opponent faces must stay open through the later Chance refill and SC54.'
    )
    initially_revealed = next(frame['cards'] for frame in result['opponent']
                              if {card['id'] for card in frame['cards']} == {46, 43})
    assert prior_opponent == initially_revealed, 'Refill must keep the same disclosed opponent cards.'
    own, *foe = result['sweeps']
    assert own['id'] == 25 and len(foe) == 2
    assert {(sweep['id'], sweep['token']) for sweep in foe} == {
        (card['id'], card['token']) for card in prior_opponent
    }
    assert own['done'] <= min(sweep['at'] for sweep in foe)
    assert all(sweep['clock'] == frozen for sweep in result['sweeps']), 'Both table sweeps must show the frozen clock.'
    fade = result['fade']
    assert max(sweep['done'] for sweep in foe) <= fade['at']
    assert fade['frames'] == [{'opacity': 1}, {'opacity': 0}] and fade['timing']['duration'] == 200
    assert partial and 0 < partial['opacity'] < 1
    assert fade['done'] <= result['dice']['at'] and result['dice']['clock'] is None
    assert prior_artwork and prior_artwork['ready'] and any(
        layer['file'].startswith('quest-battle-table-def-') for layer in prior_artwork['layers']
    )
    assert all(sweep['artwork'] == prior_artwork for sweep in result['sweeps']), (
        'SC55 must retain the same fully visible defense artwork during every card sweep.'
    )
    artwork_fade = result['artworkFade']
    assert artwork_fade['artwork']['layers'] == prior_artwork['layers']
    assert max(sweep['done'] for sweep in foe) <= artwork_fade['at'] <= artwork_fade['done'] <= result['dice']['at']
    assert abs(artwork_fade['at'] - fade['at']) <= 20, 'The table and timer fade together.'
    assert artwork_fade['frames'] == [{'opacity': 1}, {'opacity': 0}] and artwork_fade['timing']['duration'] == 200
    assert partial_artwork and 0 < partial_artwork['opacity'] < 1
    assert result['dice']['artwork'] is None
    print('Quest retained the defense art and frozen timer through both sweeps, then faded them before SC56.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', default=4840, type=int)
    parser.add_argument('--screens', type=Path)
    parser.add_argument('--chromium', default='/usr/bin/chromium')
    parser.add_argument('--validate-plan', action='store_true')
    args = parser.parse_args()
    spec = read_spec()
    if args.validate_plan:
        print('Original Quest settlement packet boundaries validated.')
        return
    if not args.screens:
        parser.error('--screens is required for browser replay')
    args.screens.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as tool:
        browser = tool.chromium.launch(executable_path=args.chromium, args=[
            '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--renderer-process-limit=1',
        ])
        try:
            page = browser.new_page(viewport={'width': 780, 'height': 680}, reduced_motion='no-preference')
            replay(page, f'http://127.0.0.1:{args.port}', spec, args.screens)
        finally:
            browser.close()


if __name__ == '__main__':
    main()
