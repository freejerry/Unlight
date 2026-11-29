"""Play archived Quest packets through the fixed-stage client without a live Ruby server."""

import argparse
from contextlib import suppress
import json
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
FIXTURE_PATH = '/__qa-battle-fixture__'
DEFAULT_PLAN = HERE / 'fixtures' / 'quest-jaime-move.json'
TIMEOUT = 16000
FIXTURE_HTML = '''<!doctype html>
<html lang="zh-Hant"><meta charset="utf-8"><title>Unlight battle fixture</title>
<link rel="stylesheet" href="/source-login/style.css">
<link rel="stylesheet" href="/source-login/quest-map.css">
<main id="stage" data-screen="quest-map" data-soundscape="quest-duel" aria-label="Unlight">
  <button id="login-submit" type="button" hidden></button>
  <section class="source-quest-map"><div class="quest-map-board"></div></section>
</main></html>'''


def packet_body(row):
    body = row['bodyHex']
    if not re.fullmatch(r'(?:[\da-f]{2}){2,}', body) or int(body[:4], 16) != row['opcode']:
        raise ValueError(f'Fixture body does not identify SC/CS {row["opcode"]}')
    return body


def jaime_fixture(plan, case):
    source = plan['cases'][case] if 'cases' in plan else plan['battles'][0]
    commands = [row for row in source['commands'] if row['opcode'] != 16]
    assert [row['opcode'] for row in commands] == [22, 23, 24, 26]
    assert commands[1]['fields'] == [-1]
    selected = {'skill': [11, 2, True], 'control': [26, 0, True]}[case]
    assert commands[2]['fields'] == selected and commands[3]['fields'] == ['', '']
    replies = source['replies']

    def first(code):
        return next(index for index, row in enumerate(replies) if row['opcode'] == code)

    encounter, duel = first(37), first(40)
    direction = first(60)
    submitted = first(67)
    starts = [duel + 1, direction, direction + 1, submitted]
    ends = [direction, direction + 1, submitted, len(replies)]
    steps = [{'command': packet_body(command), 'replies': [packet_body(row) for row in replies[start:end]]}
             for command, start, end in zip(commands, starts, ends, strict=True)]
    assert first(43) > duel and first(46) < direction < first(61) < submitted < first(47) < first(48) < first(51)
    result = replies[first(48)]['fields']
    assert result[:4] == [case == 'skill', 2, str(selected[0]), 'true']
    added = [row for row in replies if row['opcode'] == 101]
    feats = [row for row in replies if row['opcode'] == 110]
    if case == 'skill':
        assert [row['fields'] for row in added] == [[1]] and [row['fields'] for row in feats] == [[True, 1410]]
        assert first(47) < first(101) < first(110) < first(48)
    else:
        assert not added and not feats
    return {'questId': plan['quest'], 'inventoryId': 1, 'slot': 1, 'deckIndex': 1,
            'encounterBody': packet_body(replies[encounter]), 'duelBody': packet_body(replies[duel]), 'steps': steps}


def mount_fixture(page, origin, spec):
    errors = []
    sockets = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('websocket', lambda socket: sockets.append(socket.url))
    page.route(origin + FIXTURE_PATH, lambda route: route.fulfill(content_type='text/html', body=FIXTURE_HTML))
    page.route(origin + FIXTURE_PATH + '.mjs', lambda route: route.fulfill(
        content_type='text/javascript', path=HERE / 'quest_battle_fixture.mjs'))
    observer = (ROOT / 'web-client/session.js').read_text(encoding='utf-8') + '\nexport { observeQuestBattle };\n'
    page.route(origin + '/session.js?qa-battle-fixture', lambda route: route.fulfill(
        content_type='text/javascript', body=observer))
    page.goto(origin + FIXTURE_PATH, wait_until='domcontentloaded')
    page.evaluate('''async ({ path, spec }) => {
      const { mountRecordedQuestBattle } = await import(path);
      window.qaBattleFixture = await mountRecordedQuestBattle(spec);
    }''', {'path': FIXTURE_PATH + '.mjs', 'spec': spec})
    return errors, sockets


def check_jaime(browser, origin, directory, plan, case):
    spec = jaime_fixture(plan, case)
    page = browser.new_page(viewport={'width': 780, 'height': 680}, device_scale_factor=1, reduced_motion='reduce')
    evidence = {'case': case, 'fixture': 'archived Ruby scenario through isolated test transport'}
    try:
        errors, sockets = mount_fixture(page, origin, spec)
        stage = page.locator('#stage')
        battle = page.locator('#quest-map-battle')
        stock = battle.locator('#quest-battle-deck-stock')
        count = battle.locator('#quest-battle-deck-count')
        player = battle.locator('#quest-battle-player-character')
        opponent = battle.locator('#quest-battle-opponent-hand')
        move_done = battle.locator('button[data-move-command="done"]')

        def stock_count(number):
            expect(stock).to_have_attribute('data-count', str(number), timeout=TIMEOUT)
            expect(count).to_have_text(str(number))
            assert stock.evaluate('''canvas => canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
              .some((value, offset) => offset % 4 === 3 && value > 0)'''), 'Missing original deck raster'

        def shot(label):
            filename = f'{case}-{label}.png'
            stage.screenshot(path=directory / filename, scale='css', animations='allow')
            return filename

        expect(battle).to_have_attribute('data-ready-turn', '1', timeout=TIMEOUT)
        expect(battle).to_have_attribute('data-phase', 'move', timeout=TIMEOUT)
        expect(player).to_have_attribute('data-card-id', '701')
        expect(opponent.locator('canvas[aria-hidden="true"]')).to_have_count(6)
        expect(opponent.locator('[data-card-id]')).to_have_count(0)
        stock_count(42)
        evidence['ready'] = shot('native-ready-stock42')
        battle.locator('button[data-move-command="forward"]').click()
        expect(battle).to_have_attribute('data-direction', '-1')
        selected = 11 if case == 'skill' else 26
        card = battle.locator(f'#quest-battle-player-hand [data-card-id="{selected}"]')
        card.locator('.quest-battle-card-primary').click(position={'x': 27, 'y': 18})
        expect(battle.locator(f'#quest-battle-player-table [data-card-id="{selected}"]')).to_be_visible()
        expect(move_done).to_be_enabled()
        page.emulate_media(reduced_motion='no-preference')
        page.evaluate('code => window.qaBattleFixture.peer.hold(code)', 101 if case == 'skill' else 48)
        move_done.click()
        page.wait_for_function('code => window.qaBattleFixture.peer.blocked === code',
                               arg=101 if case == 'skill' else 48, timeout=TIMEOUT)
        stock_count(42)
        if case == 'skill':
            page.evaluate('() => window.qaBattleFixture.peer.release(48)')
            page.wait_for_function('() => window.qaBattleFixture.peer.blocked === 48', timeout=TIMEOUT)
            stock_count(42)
        assert page.evaluate('() => window.qaBattleFixture.snapshot().result') is None
        evidence['awaitingMoveReceipt'] = shot('native-before-move-receipt')
        page.evaluate('''() => {
          const arena = document.getElementById('quest-map-battle');
          window.qaJaimePresentation = [];
          const frames = new MutationObserver(() => {
            const row = { at: performance.now(), count: arena.querySelector('#quest-battle-deck-stock')?.dataset.count,
              move: arena.dataset.moveResult, feat: arena.querySelector('[data-activated-skill-id="1410"]')?.dataset.activatedSkillId };
            const last = window.qaJaimePresentation.at(-1);
            if (!last || last.count !== row.count || last.move !== row.move || last.feat !== row.feat) window.qaJaimePresentation.push(row);
          });
          frames.observe(arena, { attributes: true, subtree: true, childList: true });
          window.qaBattleFixture.peer.release();
        }''')
        stock_count(43 if case == 'skill' else 42)
        if case == 'skill':
            cut_in = battle.locator('.quest-battle-feat[data-activated-skill-id="1410"][data-side="player"] img')
            expect(cut_in).to_be_visible(timeout=TIMEOUT)
            expect(cut_in).to_have_js_property('complete', True)
            assert cut_in.evaluate('image => image.naturalWidth > 0')
            evidence['skillCutIn'] = shot('native-troy-spread-cut-in')
        expect(battle).to_have_attribute('data-move-result', 'settled', timeout=TIMEOUT)
        expect(battle).to_have_attribute('data-distance', '2')
        expect(battle.locator('#quest-battle-move-result')).to_have_attribute('data-player-initiative', str(case == 'skill').lower())
        evidence['settled'] = shot('native-move-settled')
        evidence['presentation'] = page.evaluate('window.qaJaimePresentation')
        assert any(row.get('feat') == '1410' for row in evidence['presentation']) == (case == 'skill')
        if case == 'skill':
            stock_frame = next(index for index, row in enumerate(evidence['presentation']) if row.get('count') == '43')
            feat_frame = next(index for index, row in enumerate(evidence['presentation']) if row.get('feat') == '1410')
            assert stock_frame < feat_frame, 'The original updates the deck before the skill cut-in'
        actual = page.evaluate('window.qaBattleFixture.peer.transcript')
        assert actual['failure'] is None and not errors and not sockets, (actual['failure'], errors, sockets)
        assert actual['commands'] == [step['command'] for step in spec['steps']], actual
        assert actual['replies'] == [reply for step in spec['steps'] for reply in step['replies']], actual
        evidence['transcript'] = actual
        return evidence
    except Exception:
        with suppress(Exception):
            evidence['diagnostic'] = page.evaluate('''() => ({
              stage: { ...document.getElementById('quest-map-battle')?.dataset },
              transcript: window.qaBattleFixture?.peer.transcript, phase: window.qaBattleFixture?.snapshot().phase,
            })''')
        raise
    finally:
        (directory / f'{case}-fixture-evidence.json').write_text(json.dumps(evidence, ensure_ascii=False, indent=2) + '\n')
        with suppress(Exception):
            page.evaluate('() => window.qaBattleFixture?.stop()')
        page.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=4397, help='Existing loopback native asset gateway port')
    parser.add_argument('--plan', type=Path, default=DEFAULT_PLAN, help='Archived original Ruby scenario packet JSON')
    parser.add_argument('--case', choices=('skill', 'control', 'both'), default='both')
    parser.add_argument('--screens', type=Path, help='Output path for viewport captures and packet evidence')
    parser.add_argument('--validate-plan', action='store_true', help='Check archived packet boundaries without launching Chromium')
    parser.add_argument('--chromium', default='/usr/bin/chromium')
    args = parser.parse_args()
    if not args.validate_plan and args.screens is None:
        parser.error('--screens is needed for browser evidence')
    plan = json.loads(args.plan.read_text())
    cases = ('control', 'skill') if args.case == 'both' else (args.case,)
    for case in cases:
        jaime_fixture(plan, case)
    if args.validate_plan:
        print('Archived Jaime fixture packet boundaries accepted.')
        return
    args.screens.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as tool:
        browser = tool.chromium.launch(executable_path=args.chromium,
            args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--renderer-process-limit=1',
                  '--autoplay-policy=no-user-gesture-required'])
        try:
            for case in cases:
                check_jaime(browser, f'http://127.0.0.1:{args.port}', args.screens, plan, case)
        finally:
            browser.close()
    print('Deterministic Jaime fixtures accepted.')


if __name__ == '__main__':
    main()
