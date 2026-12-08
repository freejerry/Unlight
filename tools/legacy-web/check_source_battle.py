"""Verify source Quest battle presentation and starter skills against a disposable Ruby stage."""

import argparse
import base64
import json
import re
from collections import deque
from hashlib import sha256
from io import BytesIO
from itertools import groupby
from math import ceil
from pathlib import Path
from urllib.parse import parse_qs, urljoin, urlsplit

from playwright.sync_api import expect, sync_playwright

import check_source_lobby as qa


STAGE = '#quest-map-battle'
HAND = '#quest-battle-player-hand'
TABLE = '#quest-battle-opponent-table'
# A card the foe dropped: a back, or the opened card once its drop-finish command has shown.
FOE_DROPPED = '.quest-battle-dealt-back, .quest-battle-reveal-card'


def defer_foe_catalog_recovery(page, origin, foe_id):
    endpoint = origin + '/api/deck-character-catalog'
    evidence = {'requests': [], 'responses': []}
    held = []

    def foe_ids(request):
        query = urlsplit(request.url)
        ids = parse_qs(query.query).get('ids', [''])[0].split(',')
        return ids if request.method == 'GET' and str(foe_id) in ids else None

    def respond(route):
        ids = foe_ids(route.request)
        if ids is None:
            route.continue_()
            return
        evidence['requests'].append(ids)
        attempt = len(evidence['requests'])
        if attempt <= 2:
            route.fulfill(status=503, content_type='text/plain', body='Temporary catalog failure')
        elif attempt == 3:
            held.append(route)
        else:
            route.continue_()

    def record(response):
        if response.url.partition('?')[0] == endpoint and foe_ids(response.request) is not None:
            evidence['responses'].append(response.status)

    page.route(re.compile(r'^' + re.escape(endpoint) + r'\?'), respond)
    page.on('response', record)
    return evidence, held


def check_foe_catalog_recovery(page, stage, battle, directory, recovery):
    evidence, held = recovery
    opponent = battle.locator('[data-opponent-trigger]')
    expect(battle).to_have_attribute('data-phase', 'draw')
    assert [packet[0] for packet in sent_quest_actions(page) if packet[0] >= 22] == [22]
    expect(opponent).to_have_count(0)
    before = snapshot(page, stage, directory, '02-q4-draw-before-foe-catalog-recovery')
    for _ in range(30):
        if held:
            break
        page.wait_for_timeout(25)
    assert len(held) == 1 and len(evidence['requests']) == 3 and evidence['responses'] == [503, 503], evidence
    held.pop().continue_()
    expect(opponent).to_be_enabled()
    expect(battle.locator('#quest-battle-opponent-hp')).to_have_text('3/3')
    expect(opponent.locator('xpath=..').locator('[data-reserve-field="name"]')).to_have_text('森林侏儒')
    after = snapshot(page, stage, directory, '02-q4-draw-after-foe-catalog-recovery')
    assert evidence['responses'] == [503, 503, 200] and before['sent'] == after['sent'], evidence
    return {**evidence, 'before': before, 'after': after}


def defer_foe_portrait_recovery(page, origin, foe_id):
    index = page.request.get(origin + '/source-login/card-art/index.json')
    assert index.ok, index.status
    illustration = index.json().get('illustrations', {}).get(str(foe_id))
    path = f'card-art/{illustration}' if illustration else f'card-illustration/{foe_id}.png'
    endpoint = origin + '/source-login/' + path
    state = {'endpoint': endpoint, 'recover': False, 'held': [], 'responses': []}

    def respond(route):
        if state['recover']:
            state['held'].append(route)
        else:
            route.fulfill(status=503, content_type='text/plain', body='Temporary original portrait failure')

    page.route(endpoint, respond)

    def record(response):
        if response.url == endpoint:
            state['responses'].append(response.status)

    page.on('response', record)
    return state


def observe_battle_receipts(page, origin):
    # Extend the existing recorder without modifying encoding, server traffic, or the original frame order.
    page.route(origin + '/wire.js?qa-original', lambda route: route.fulfill(content_type='text/javascript', body="""
      export * from './wire.js?battle-original';
      import { createFrameParser as parse, encodeCommand as encode, readReply as read } from './wire.js?battle-original';
      const captured = new WeakSet();
      export function createFrameParser() {
        const parser = parse();
        function dispatch(body, receive) {
          const wire = window.qaQuestWire;
          const gate = wire?.battleFrameHold;
          if (!gate || wire.receiving !== gate.peer) return receive(body);
          const command = ((body[0] ^ (gate.key?.[0] ?? 0)) << 8)
            | (body[1] ^ (gate.key?.[gate.key.length > 1 ? 1 : 0] ?? 0));
          if (!gate.frames.length && command === gate.stopBefore && gate.skip > 0) {
            gate.skip--;
            return receive(body);
          }
          if (gate.frames.length || command === gate.stopBefore) {
            gate.frames.push({command, deliver: () => dispatch(body, receive)});
          } else receive(body);
        }
        return {reset: () => parser.reset(), push: (chunk, receive) => parser.push(chunk, body => dispatch(body, receive))};
      }
      export function encodeCommand(command, fields, key) {
        const frame = encode(command, fields, key);
        const trace = window.qaQuestWire?.sockets.at(-1);
        if (trace?.characterRequests && command === 35) {
          trace.characterRequests.push([command, frame.byteLength, fields[0]?.value]);
        }
        return frame;
      }
      export function readReply(body) {
        const reply = read(body);
        const trace = window.qaQuestWire?.receiving;
        if (!trace || captured.has(body) || ![40,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,60,61,62,65,66,67,68,69,70,72,73,77,83,84,85,87,92,101,102,107,108,109,110,111,112,115,116,120].includes(reply.command)) return reply;
        captured.add(body);
        const audit = read(body);
        const values = reply.command === 40 && body.byteLength === 7 ? [audit.byte(), audit.byte(), audit.byte()]
          : [107,108].includes(reply.command) && body.byteLength === 6 ? [audit.int()]
          : [83,84,85,110,111,112,115,116].includes(reply.command) && body.byteLength === 7 ? [audit.byte(), audit.int()]
          : [87,102].includes(reply.command) && body.byteLength >= 15 ? [audit.byte(), audit.string(4096, true), audit.uint(), audit.int()]
          : reply.command === 92 && body.byteLength >= 11 ? [audit.byte(), audit.string(4096, true), audit.string(4096, true)]
          : reply.command === 109 && body.byteLength === 19 ? [audit.byte(), audit.int(), audit.int(), audit.int(), audit.int()]
          : reply.command === 120 && body.byteLength >= 15 ? [audit.byte(), audit.int(), audit.int(), audit.string(4096, true)]
          : reply.command === 72 && body.byteLength >= 12 ? [audit.byte(), audit.byte(), audit.int(), audit.string(4096, true)]
          : reply.command === 57 && body.byteLength >= 12 ? [audit.byte(), audit.byte(), audit.string(4096, true), audit.string(4096, true)]
          : reply.command === 49 && body.byteLength === 4 ? [audit.byte(), audit.byte()]
          : reply.command === 77 && body.byteLength === 4 ? [audit.byte(), audit.byte()]
          : [51,67,68,69,70,101].includes(reply.command) && body.byteLength === 3 ? [audit.byte()] : [];
        (trace.battleAudit ??= []).push([reply.command, body.byteLength, ...values, performance.now()]);
        return reply;
      }
    """))


def defer_battle_frames(page, stop_before, *, skip=0):
    assert page.evaluate("""({stopBefore, skip}) => {
      const wire = window.qaQuestWire;
      const {peer, key} = wire.actionHold;
      wire.battleFrameHold = {peer, key, stopBefore, skip, frames: []};
      return wire.endActionHold(true);
    }""", {'stopBefore': stop_before, 'skip': skip}) > 0


def extend_reply_deadline(page):
    # A checker hold that outlasts the client's 8 s reply deadline would void the exchange it is inspecting.
    page.evaluate("""() => {
      const wire = window.qaQuestWire;
      if (wire.restoreDeadline) return;
      const original = window.setTimeout;
      window.setTimeout = (handler, delay, ...rest) => original(handler, delay === 8000 ? 60000 : delay, ...rest);
      wire.restoreDeadline = () => { window.setTimeout = original; wire.restoreDeadline = null; };
    }""")


def release_battle_frames(page, *, next_gate=None):
    page.evaluate("""stopBefore => {
      const wire = window.qaQuestWire;
      const {peer, key, frames} = wire.battleFrameHold;
      wire.restoreDeadline?.();
      wire.battleFrameHold = stopBefore === null ? null : {peer, key, stopBefore, frames: []};
      wire.receiving = peer;
      try { for (const {deliver} of frames) deliver(); } finally { wire.receiving = null; }
    }""", next_gate)


def observe_battle_motion(page):
    page.evaluate("""() => {
      const evidence = window.qaBattleMotion = {
        deals: {}, backs: {}, sweeps: {}, moveSweeps: {}, standing: [], stages: [], health: [], featSlots: [], featFrames: {},
        chooserMotion: [], forcedSweeps: {},
      };
      const identities = new WeakMap();
      const bounds = ['x', 'y', 'width', 'height'];
      let serial = 0;
      let phaseKey;
      let healthKey;
      let featKey;
      let chooserKey;
      let lastStanding = 0;
      function box(node, boundsOrigin) {
        const rect = node.getBoundingClientRect();
        return bounds.map(key => Math.round(rect[key] - (key === 'x' || key === 'y' ? boundsOrigin[key] : 0)));
      }
      function painted(node) {
        if (!node || node.hidden || (node instanceof HTMLImageElement && !node.naturalWidth)) return false;
        for (let parent = node; parent; parent = parent.parentElement) {
          const style = getComputedStyle(parent);
          if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) <= 0) return false;
          if (parent.id === 'quest-map-battle') break;
        }
        return true;
      }
      function series(collection, node, root, now, context = {}) {
        if (!identities.has(node)) identities.set(node, ++serial);
        const samples = collection[identities.get(node)] ??= [];
        const pixels = box(node, root);
        if (samples.length < 24 && pixels.join() !== samples.at(-1)?.position.join()) {
          samples.push({at: now, position: pixels, opacity: Number(getComputedStyle(node).opacity), ...context,
            zone: node.parentNode.id, direction: node.dataset.coveredTransfer ?? null,
            identified: node.hasAttribute('data-card-id'), cardId: node.dataset.cardId ? +node.dataset.cardId : null});
        }
      }
      function frame(now) {
        const battle = document.getElementById('quest-map-battle');
        if (battle) {
          const root = battle.getBoundingClientRect();
          const {phase, exchangePhase, exchangeIndex, combatRole, moveResult, intro, burn, outcomeState, turn} = battle.dataset;
          const distance = battle.dataset.distance === undefined ? null : Number(battle.dataset.distance);
          const diceNode = battle.querySelector('#quest-battle-dice-roll');
          const dice = diceNode && (diceNode.dataset.state || 'mounted');
          const exchange = battle.querySelector('#quest-battle-exchange');
          const sweep = exchange?.dataset.sweepState;
          const result = battle.querySelector('#quest-battle-result')?.dataset.state;
          const key = [phase, exchangePhase, exchangeIndex, moveResult, intro, burn, outcomeState, turn, dice, sweep, result, distance].join(':');
          if (key !== phaseKey) {
            evidence.stages.push({at: now, phase, exchangePhase, exchangeIndex, moveResult, intro, burn,
              outcomeState, turn, dice, sweep, result, distance});
            phaseKey = key;
          }
          const chooser = battle.querySelector('#quest-battle-character-change[data-state="open"]');
          if (chooser) {
            if (!identities.has(chooser)) identities.set(chooser, ++serial);
            const identity = identities.get(chooser);
            const reserve = chooser.querySelector('#quest-battle-change-left');
            const enabled = Boolean(reserve && !reserve.disabled && reserve.getAttribute('aria-disabled') !== 'true');
            const layer = battle.querySelector('#quest-battle-cut-ins');
            const poses = [...(layer?.querySelectorAll('img[data-side]') ?? [])].filter(painted)
              .map(image => [image.dataset.side, Number(image.dataset.cardId)]);
            const mounted = Boolean(layer);
            const state = JSON.stringify([turn, identity, enabled, mounted, poses]);
            if (state !== chooserKey) {
              evidence.chooserMotion.push({at: now, turn, identity, enabled, mounted, poses});
              chooserKey = state;
            }
          }
          if (turn === '1' && ['1', '2'].includes(exchangeIndex)) {
            const indicator = battle.querySelector('#quest-battle-player-hp');
            const comparison = Array.from(battle.querySelectorAll('#quest-battle-dice-symbols img')).some(painted);
            const caption = Array.from(battle.querySelectorAll('.quest-battle-damage-number')).find(painted)?.textContent ?? null;
            const done = battle.querySelector('button[data-combat-command="done"]');
            const attackReady = exchangeIndex === '2' && combatRole === 'attack' && painted(done) && !done.disabled;
            const hp = painted(indicator) ? Number(indicator.dataset.hp) : null;
            const state = [exchangeIndex, dice, comparison, caption, hp, attackReady].join(':');
            if (state !== healthKey) {
              evidence.health.push({at: now, exchangeIndex, dice, comparison, caption, hp, attackReady});
              healthKey = state;
            }
          }
          if (battle.querySelector('#quest-battle-player-character[data-card-id="635"]') && exchange?.dataset.exchangeKey) {
            const exchangeKey = exchange.dataset.exchangeKey;
            const presentation = exchange.dataset.presentation ?? null;
            const audit = window.qaQuestWire.sockets.at(-1)?.battleAudit ?? [];
            const received = audit.filter(([command]) => command === 109).length;
            const slots = [['player', 3], ['opponent', 0]].map(([side, slot]) =>
              Number(battle.querySelector('.quest-battle-skill-name[data-side="' + side + '"][data-feat-index="' + slot + '"]')?.dataset.skillId) || null);
            const clips = [];
            for (const clip of battle.querySelectorAll('.quest-battle-feat')) {
              const image = clip.querySelector('img');
              if (!painted(image)) continue;
              const {activatedSkillId, featSequence, side} = clip.dataset;
              clips.push(Number(activatedSkillId));
              const samples = evidence.featFrames[activatedSkillId] ??= [];
              const file = (image.currentSrc || image.src).split('/').at(-1);
              if (samples.at(-1)?.file !== file || samples.at(-1)?.sequence !== featSequence) {
                samples.push({at: now, file, sequence: featSequence, side, exchangeKey});
              }
            }
            const hp = ['player', 'opponent'].map(side => Number(battle.querySelector('#quest-battle-' + side + '-hp')?.dataset.hp));
            const comparison = [...exchange.querySelectorAll('#quest-battle-dice-symbols img')].some(painted);
            const change = battle.dataset.characterChangePresentation ?? null;
            const state = JSON.stringify([exchangeKey, presentation, received, slots, clips, Boolean(dice), comparison, hp, change]);
            if (state !== featKey) {
              evidence.featSlots.push({at: now, exchangeKey, presentation, received, slots, clips, dice: Boolean(dice), comparison, hp, change});
              featKey = state;
            }
          }
          if (phase === 'draw') {
            for (const node of battle.querySelectorAll('#quest-battle-player-hand .quest-battle-hand-card')) {
              series(evidence.deals, node, root, now, {turn: Number(turn), command: Number(battle.dataset.drawCommand)});
            }
          }
          for (const node of battle.querySelectorAll('[data-covered-transfer]')) {
            series(evidence.backs, node, root, now);
          }
          const discard = battle.querySelectorAll('#quest-battle-player-table > [data-sweep="discard"], #quest-battle-opponent-table > [data-sweep="discard"]');
          const moveDiscard = moveResult === 'sweeping' && sweep !== 'moving' && discard.length > 0;
          for (const node of discard) {
            if (moveDiscard) {
              series(evidence.moveSweeps, node, root, now, {distance, up: node.dataset.up ?? null});
            } else if (sweep === 'moving') series(evidence.sweeps, node, root, now);
            else if (battle.dataset.characterChangeKind === 'defeated' && battle.dataset.characterChangePresentation === 'sweeping') {
              series(evidence.forcedSweeps, node, root, now);
            }
          }
          if (moveDiscard || ((phase === 'move' || ['revealing', 'sweeping'].includes(moveResult)) && now - lastStanding >= 50)) {
            const actors = Array.from(battle.querySelectorAll('.quest-battle-stand'));
            const stands = actors.map(node => [node.dataset.side, painted(node), box(node, root)]);
            const avatar = battle.querySelector('.quest-battle-avatar-layer .quest-battle-avatar');
            if (evidence.standing.length < 800) evidence.standing.push({at: now, phase,
              result: moveResult ?? null, stands, avatar: painted(avatar), distance, moveDiscard,
              standDistances: actors.map(node => Number(node.dataset.distance))});
            lastStanding = now;
          }
        }
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }""")


def sent_quest_actions(page):
    return [packet for packet in qa.read_movement_trace(page)['sent'] if packet != [3, 5]]


def expect_covered(opponent):
    # QuestServer opens the foe's dropped cards in each drop-finish command (SC52, SC54), so the foe's table is
    # either all backs or, once that command has shown, all opened cards. The foe's hand never opens.
    opened = opponent.locator('.quest-battle-reveal-card')
    if opened.count():
        assert opponent.get_attribute('id') == TABLE.lstrip('#'), opponent.get_attribute('id')
        expect(opponent.locator('canvas.quest-battle-dealt-back')).to_have_count(0)
        assert opponent.locator('[data-card-id]').count() == opened.count()
        return
    assert opponent.locator('[data-card-id]').count() == 0
    expect(opponent.locator('canvas:not([aria-hidden="true"])')).to_have_count(0)


def expect_foe_dropped(table):
    """The foe has cards on its table: backs before its drop-finish command shows, opened cards after."""
    expect(table.locator(FOE_DROPPED)).not_to_have_count(0)
    expect_covered(table)


def snapshot(page, stage, directory, name):
    qa.capture(stage, directory, name + '.png', animations='allow')
    return {'frame': name, 'sent': sent_quest_actions(page), 'replies': len(qa.read_movement_trace(page)['replies'])}


def character_raster(character):
    canvas = character.locator('canvas.quest-battle-character-card')
    expect(canvas).to_be_visible()
    pixels = canvas.evaluate("""async canvas => {
      const {width, height} = canvas;
      const {data} = canvas.getContext('2d').getImageData(0, 0, width, height);
      const hash = await crypto.subtle.digest('SHA-256', data);
      const sha256 = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
      return {width, height, sha256, opaque: data.filter((alpha, i) => i % 4 === 3 && alpha === 255).length};
    }""")
    assert (pixels['width'], pixels['height']) == (168, 240) and pixels['opaque'] > 10000, pixels
    return pixels


def match_reserve_bounds(locator, battle, expected):
    expect(locator).to_be_visible()
    bounds = locator.bounding_box()
    base = battle.bounding_box()
    observed = [bounds['x'] - base['x'], bounds['y'] - base['y'], bounds['width'], bounds['height']]
    assert all(abs(actual - source) < 1 for actual, source in zip(observed, expected, strict=True)), (observed, expected)
    return observed


REVERSE_CAPTIONS = {
    25: ('猛擊', 'ATK+5\n猛烈的打擊。'),
    521: ('碧之魔眼', 'HP+1\n用詭異的眼光治療自己的傷勢。'),
    524: ('青與白之座', '這次戰鬥所受到的傷害減少1\n以寄宿於土星貓之中的占星加護減輕傷害。'),
}


def reverse_ink(path, origin, skill_id):
    from PIL import Image

    title_y = 52 if skill_id == 524 else 22
    bands = [(5, title_y, 65, title_y + 17), (5, 145, 162, 158), (5, 158, 162, 172)]
    if skill_id == 524:
        bands[-1] = (5, 158, 162, 168)
        bands.append((5, 168, 162, 183))
    x, y = origin
    ink = []
    with Image.open(path) as image:
        assert image.size == (780, 680), (path, image.size)
        rgba = image.convert('RGB')
        for left, top, right, bottom in bands:
            points = [(u, v) for v in range(top, bottom) for u in range(left, right)
                      if ((rgb := rgba.getpixel((x + u, y + v))) and min(rgb) >= 145 and max(rgb) - min(rgb) < 35)]
            assert points, (path, [left, top, right, bottom])
            ink.append({'pixels': len(points), 'bounds': [min(u for u, _ in points), min(v for _, v in points),
                                                          max(u for u, _ in points), max(v for _, v in points)]})
    return ink


def check_reverse_typography(page, stage, directory, card, skill_id, reference=None, before=None):
    title, text = REVERSE_CAPTIONS[skill_id]
    label = card.locator(f'.quest-battle-character-feat[data-feat-id="{skill_id}"]')
    expect(label).to_have_text(title)
    if label.get_attribute('aria-pressed') != 'true':
        label.click()
    expect(label).to_have_attribute('aria-pressed', 'true')
    description = card.locator('.quest-battle-character-description')
    expect(description).to_be_visible()
    assert description.text_content() == text
    metrics = card.evaluate("""async (card, id) => {
      await document.fonts.ready;
      const layout = node => {
        const style = getComputedStyle(node);
        const family = style.fontFamily.split(',')[0].trim().replaceAll('"', '');
        return {family, size: style.fontSize, weight: style.fontWeight, tracking: style.letterSpacing,
          leading: style.lineHeight, ink: style.color, padding: [style.paddingLeft, style.paddingTop],
          loaded: [...document.fonts].some(font =>
            font.family.replaceAll('"', '') === family && font.status === 'loaded'),
          width: node.getBoundingClientRect().width};
      };
      const label = card.querySelector(`[data-feat-id="${id}"] .quest-battle-character-feat-name`);
      const body = card.querySelector('.quest-battle-character-description');
      const lines = new Map();
      const origin = card.getBoundingClientRect();
      const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (let i = 0; i < node.textContent.length; i++) {
          const glyph = node.textContent[i];
          if (glyph === '\\n') continue;
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const box = range.getBoundingClientRect();
          if (!box.width) continue;
          const row = Math.round(box.top - origin.top);
          if (!lines.has(row)) lines.set(row, {y: row, text: '', left: box.left - origin.left, right: 0});
          const line = lines.get(row);
          line.text += glyph;
          line.right = box.right - origin.left;
        }
      }
      const stage = document.getElementById('stage').getBoundingClientRect();
      return {title: layout(label), body: layout(body), lines: [...lines.values()],
        origin: [Math.round(origin.x - stage.x), Math.round(origin.y - stage.y)]};
    }""", skill_id)
    name_style, body_style = metrics['title'], metrics['body']
    assert (name_style['family'], name_style['size'], name_style['weight'], name_style['tracking'], name_style['loaded']) == (
        'Unlight Card Mincho', '11px', '400', '2px', True,
    ), name_style
    assert (body_style['family'], body_style['size'], body_style['tracking'], body_style['loaded'], body_style['width']) == (
        'Unlight Card Description Mincho', '10px', '1px', True, 160,
    ), body_style
    assert name_style['leading'] == '13px' and name_style['padding'] == ['2px', '2px'], name_style
    assert body_style['weight'] == '400' and body_style['leading'] == '10px' and body_style['padding'] == ['2px', '2px'], body_style
    assert all(style['ink'] == 'rgb(255, 255, 255)' for style in (name_style, body_style))
    rows = [row['text'] for row in metrics['lines']]
    effect, story = text.split('\n')
    expected_rows = [effect, story[:15], story[15:]] if skill_id == 524 else [effect, story]
    assert rows == expected_rows, metrics
    assert all(4 <= row['left'] < row['right'] <= 164 for row in metrics['lines']), metrics
    proof = snapshot(page, stage, directory, f'07-original-reverse-typography-feat-{skill_id}')
    ink = {'native': reverse_ink(directory / (proof['frame'] + '.png'), metrics['origin'], skill_id)}
    if reference:
        ink['flash'] = reverse_ink(reference, metrics['origin'], skill_id)
        for source, native in zip(ink['flash'], ink['native'], strict=True):
            assert source['bounds'][1::2] == native['bounds'][1::2], ink
    if before:
        ink['priorNative'] = reverse_ink(before, metrics['origin'], skill_id)
    return {'proof': proof, 'flashedInk': ink, 'layout': metrics}


def check_bench_hover(page, stage, battle, directory, *, reserve_index, card_id, hp, skill_id,
                      max_hp=None, name=None, prefix='04-q82', typography=None):
    tabs = battle.locator('#quest-battle-reserve-tabs')
    tab = tabs.locator(f'.quest-battle-reserve-tab[data-roster-index="{reserve_index}"][data-card-id="{card_id}"]')
    trigger = tab.locator('[data-reserve-trigger]')
    card = battle.locator(f'#quest-battle-reserve-character-{reserve_index}')
    slide = card.locator('xpath=..')
    active = battle.locator('#quest-battle-player-character')
    plate_kind = 'dead' if hp == 0 else 'base'
    plate = tab.locator(f'img[src$="quest-battle-reserve-tab-{plate_kind}.png"]')
    expect(tabs.locator('.quest-battle-reserve-tab')).to_have_count(1)
    expect(tab.locator('[data-reserve-field="hp"]')).to_have_text(str(hp) if hp else '')
    expect(tab.locator('[data-reserve-field="maxHp"]')).to_have_text(str(max_hp if max_hp is not None else hp))
    if name:
        expect(tab.locator('[data-reserve-field="name"]')).to_have_text(name)
    expect(trigger).to_have_attribute('aria-expanded', 'false')
    expect(card).to_be_hidden()
    closed_bounds = match_reserve_bounds(plate, battle, [168, 648, 168, 32])
    trigger_bounds = match_reserve_bounds(trigger, battle, [168, 648, 168, 32])
    expect(plate).to_have_js_property('naturalWidth', 168)
    expect(plate).to_have_js_property('naturalHeight', 32)
    active_id = active.get_attribute('data-card-id')
    active_health = battle.locator('#quest-battle-player-hp').inner_text()
    sent = sent_quest_actions(page)
    base = battle.bounding_box()
    page.mouse.move(base['x'] + 252, base['y'] + 664)
    expect(trigger).to_have_attribute('aria-expanded', 'true')
    expect(card).to_have_attribute('data-card-id', str(card_id))
    expect(card).to_have_attribute('data-face', 'front')
    expect(card).to_have_css('opacity', '1')
    expect(slide).to_have_css('transition-duration', '0.15s')
    expect(card).to_have_css('filter', 'brightness(0.5)' if hp == 0 else 'none')
    page.wait_for_function("""index => {
      const view = document.getElementById('quest-battle-reserve-character-' + index);
      const board = document.getElementById('quest-map-battle');
      return view && Math.abs(view.getBoundingClientRect().top - board.getBoundingClientRect().top - 440) < 0.25;
    }""", arg=reserve_index, timeout=qa.TIMEOUT)
    open_bounds = match_reserve_bounds(card, battle, [168, 440, 168, 240])
    open_plate = match_reserve_bounds(plate, battle, [168, 408, 168, 32])
    pixels = character_raster(card)
    flip = card.locator('.quest-battle-character-flip')
    cue = flip.locator('img.quest-battle-character-turn-cue[src$="/battle-card-art/chara-front-turn.png"]')
    expect(flip).to_be_visible()
    expect(flip).to_be_enabled()
    page.mouse.move(base['x'] + 252, base['y'] + 547)
    expect(trigger).to_have_attribute('aria-expanded', 'true')
    expect(cue).to_be_visible()
    expect(cue).to_have_js_property('naturalWidth', 88)
    expect(cue).to_have_js_property('naturalHeight', 48)
    expect(cue).to_have_css('opacity', '1')
    cue_bounds = match_reserve_bounds(cue, battle, [216, 544, 87.95, 47.95])
    opened = snapshot(page, stage, directory, f'{prefix}-bench-{card_id}-original-rollover-front')

    flip.click(position={'x': 84, 'y': 180})
    expect(card).to_have_attribute('data-face', 'back')
    expect(flip).to_be_enabled()
    expect(cue).to_be_hidden()
    expect(card.locator(f'.quest-battle-character-feat[data-feat-id="{skill_id}"]')).to_be_visible()
    if hp == 0:
        expect(card).to_have_css('filter', 'brightness(0.5)')
    reverse = snapshot(page, stage, directory, f'{prefix}-bench-{card_id}-authored-reverse')
    page.mouse.move(base['x'] + 380, base['y'] + 600)
    expect(trigger).to_have_attribute('aria-expanded', 'false')
    expect(card).to_have_js_property('inert', True)
    expect(card).to_have_css('opacity', '0')
    page.mouse.move(base['x'] + 252, base['y'] + 664)
    expect(trigger).to_have_attribute('aria-expanded', 'true')
    expect(card).to_have_attribute('data-face', 'back')
    expect(card).to_have_css('opacity', '1')
    expect(cue).to_be_hidden()
    reopened = snapshot(page, stage, directory, f'{prefix}-bench-{card_id}-retained-reverse-after-reopening')
    lettering = check_reverse_typography(page, stage, directory, card, skill_id, *typography) if typography else None
    flip.click(position={'x': 84, 'y': 180})
    expect(card).to_have_attribute('data-face', 'front')
    expect(flip).to_be_enabled()
    page.mouse.move(base['x'] + 380, base['y'] + 600)
    expect(trigger).to_have_attribute('aria-expanded', 'false')
    expect(card).to_have_js_property('inert', True)
    expect(card).to_have_css('opacity', '0')
    expect(slide).to_have_css('transition-duration', '0.08s')
    restored = match_reserve_bounds(plate, battle, [168, 648, 168, 32])
    expect(active).to_have_attribute('data-card-id', active_id)
    expect(battle.locator('#quest-battle-player-hp')).to_have_text(active_health)
    assert sent_quest_actions(page) == sent
    closed = snapshot(page, stage, directory, f'{prefix}-bench-{card_id}-after-original-rollout')
    return {'opened': opened, 'reverse': reverse, 'reopened': reopened, 'closed': closed, 'plateBounds': closed_bounds,
            'triggerBounds': trigger_bounds, 'expandedBounds': open_bounds, 'expandedPlateBounds': open_plate,
            'turnCueBounds': cue_bounds, 'restoredBounds': restored, 'raster': pixels, **({'typography': lettering} if lettering else {})}


def check_opponent_hover(page, stage, battle, directory, *,
                         stats=(1004, '蝙蝠', 1, 3, 1, 1), skills=(), slot=None, lane=0,
                         restore_front=True, prefix='05-q1-opponent', typography=None, player_hp=7,
                         player_max_hp=None, ready_phase='move', current_hp=None, passive=None):
    card_id, name, hp, attack, defense, level = stats
    shown_hp = hp if current_hp is None else current_hp
    index = 0 if slot is None else slot
    suffix = '' if slot is None else f'-{slot}'
    x = lane * 168
    tabs = battle.locator('#quest-battle-opponent-tabs')
    tab = tabs.locator(f'.quest-battle-opponent-tab[data-roster-index="{index}"][data-card-id="{card_id}"]')
    trigger = tab.locator(f'#quest-battle-opponent-trigger{suffix}[data-opponent-trigger]')
    plate = tab.locator('img[src$="quest-battle-reserve-tab-base.png"]')
    card = battle.locator(f'#quest-battle-opponent-character{suffix}')
    slide = card.locator('xpath=..')
    flip = card.locator('.quest-battle-character-flip')
    cue = flip.locator('img.quest-battle-character-turn-cue[src$="/battle-card-art/chara-front-turn.png"]')
    health = battle.locator('#quest-battle-opponent-hp')
    player_health = battle.locator('#quest-battle-player-hp')
    command = 'move' if ready_phase == 'move' else 'combat'
    ready_button = battle.locator(f'button[data-{command}-command="done"]')
    phase_attribute = 'data-phase' if ready_phase == 'move' else 'data-exchange-phase'
    stage.evaluate("stage => stage.scrollIntoView({block:'start', inline:'start', behavior:'instant'})")
    hit_points = []

    def pointer(x, y, target=None):
        base = battle.bounding_box()
        point = [base['x'] + x, base['y'] + y]
        if target:
            hit = target.evaluate("""(target, [x, y]) => {
              const found = document.elementFromPoint(x, y);
              return {reachable: !!found && target.contains(found), target: target.id, hit: found?.id};
            }""", point)
            assert hit['reachable'], (point, hit)
            hit_points.append({'stagePoint': [x, y], **hit})
        page.mouse.move(*point)

    def expand(face):
        pointer(x + 110, 17, trigger)
        expect(trigger).to_have_attribute('aria-expanded', 'true')
        expect(card).to_have_attribute('data-card-id', str(card_id))
        expect(card).to_have_attribute('data-face', face)
        expect(card).to_have_css('opacity', '1')
        expect(slide).to_have_css('transition-duration', '0.15s')
        page.wait_for_function("""suffix => {
          const view = document.getElementById('quest-battle-opponent-character' + suffix);
          const board = document.getElementById('quest-map-battle');
          return view && Math.abs(view.getBoundingClientRect().top - board.getBoundingClientRect().top) < 0.25;
        }""", arg=suffix, timeout=qa.TIMEOUT)
        pointer(x + 110, 170, card)
        expect(trigger).to_have_attribute('aria-expanded', 'true')
        if ready_phase == 'defense':
            expect_covered(battle.locator(TABLE))
        return match_reserve_bounds(card, battle, [x, 0, 168, 240])

    def collapse():
        pointer(535 if slot is not None else 205, 210)
        expect(trigger).to_have_attribute('aria-expanded', 'false')
        expect(card).to_have_js_property('inert', True)
        expect(card).to_have_css('opacity', '0')
        expect(slide).to_have_css('transition-duration', '0.08s')
        return match_reserve_bounds(plate, battle, [x, 0, 168, 32])

    if slot is None:
        expect(tabs.locator('.quest-battle-opponent-tab')).to_have_count(1)
        expect(health).to_have_text(f'{shown_hp}/{hp}')
        expect(player_health).to_have_text(f'{player_hp}/{player_max_hp or player_hp}')
    initial_health, initial_player_health = health.inner_text(), player_health.inner_text()
    expect(trigger).to_be_enabled()
    expect(trigger).to_have_attribute('aria-expanded', 'false')
    expect(card).to_be_hidden()
    expect(ready_button).to_be_enabled()
    expect(plate).to_have_js_property('naturalWidth', 168)
    expect(plate).to_have_js_property('naturalHeight', 32)
    collapsed = match_reserve_bounds(plate, battle, [x, 0, 168, 32])
    match_reserve_bounds(trigger, battle, [x, 0, 168, 32])
    fields = {'name': (name, (8, 2, 130, 18)), 'hp': (shown_hp, (138, -2, 30, 25)),
              'level': (level, (14, 19, 19, 14)), 'attack': (attack, (61, 19, 19, 14)),
              'defense': (defense, (100, 19, 19, 14)), 'maxHp': (hp, (150, 19, 19, 14))}
    for field, (text, (left, top, width, height)) in fields.items():
        label = tab.locator(f'[data-reserve-field="{field}"]')
        expect(label).to_have_text(str(text))
        match_reserve_bounds(label, battle, [x + left, top, width, height])
    sent = sent_quest_actions(page)
    rest = snapshot(page, stage, directory, f'{prefix}-tab-at-rest')
    opened = expand('front')
    raised_plate = match_reserve_bounds(plate, battle, [x, 240, 168, 32])
    raster = character_raster(card)
    expect(card.locator('canvas.quest-battle-character-card')).to_have_attribute(
        'aria-label', f'{name} Lv.{level} · HP {shown_hp} · ATK {attack} · DEF {defense}',
    )
    expect(cue).to_be_visible()
    expect(cue).to_have_css('opacity', '1')
    cue_bounds = match_reserve_bounds(cue, battle, [x + 48, 104, 87.95, 47.95])
    front = snapshot(page, stage, directory, f'{prefix}-raised-front')

    flip.click(position={'x': 110, 'y': 170})
    expect(card).to_have_attribute('data-face', 'back')
    expect(flip).to_be_enabled()
    expect(cue).to_be_hidden()
    rear = card.locator('.quest-battle-character-review img[src$="/battle-card-art/chara-reverse-plate.png"]')
    expect(rear).to_be_visible()
    expect(rear).to_have_js_property('naturalWidth', 168)
    feats = card.locator('.quest-battle-character-feat')
    expect(feats).to_have_count(len(skills))
    assert feats.evaluate_all('buttons => buttons.map(button => Number(button.dataset.featId))') == list(skills)
    switch = card.locator('button[data-skill-switch]')
    if passive is not None:
        expect(switch).to_have_count(int(bool(passive)))
    if passive:
        expect(card).to_have_attribute('data-skill-tab', 'active')
        expect(switch).to_have_attribute('data-skill-switch', 'passive')
    reverse = snapshot(page, stage, directory, f'{prefix}-raised-reverse')
    collapse()
    expand('back')
    expect(rear).to_be_visible()
    expect(cue).to_be_hidden()
    reopened = snapshot(page, stage, directory, f'{prefix}-reopened-reverse')
    if typography:
        golden, before, second = typography
        lettering = [check_reverse_typography(page, stage, directory, card, skills[0], golden, before),
                     check_reverse_typography(page, stage, directory, card, skills[1], second)]
        card.locator(f'.quest-battle-character-feat[data-feat-id="{skills[0]}"]').click()
        expect(card.locator('.quest-battle-character-description')).to_have_text(REVERSE_CAPTIONS[skills[0]][1])
    if passive:
        passive_id, passive_name, caption = passive
        rows = card.locator('.quest-battle-character-passives button[data-passive-index]')
        selected = card.locator(f'.quest-battle-character-passives button[data-passive-id="{passive_id}"][data-passive-index="0"]')
        detail = card.locator(f'.quest-battle-character-description[data-passive-id="{passive_id}"]')

        def show_passive():
            expect(switch).to_have_attribute('data-skill-switch', 'passive')
            switch.click()

        def expect_passive():
            expect(card).to_have_attribute('data-face', 'back')
            expect(card).to_have_attribute('data-skill-tab', 'passive')
            expect(switch).to_have_attribute('data-skill-switch', 'active')
            expect(rows).to_have_count(1)
            expect(selected).to_be_visible()
            expect(selected).to_have_attribute('aria-pressed', 'true')
            expect(selected.locator('.quest-battle-character-passive-name')).to_have_text(passive_name)
            expect(detail).to_be_visible()
            assert detail.text_content() == caption
            expect(feats.first).to_be_hidden()

        show_passive()
        expect_passive()
        passive_open = snapshot(page, stage, directory, f'{prefix}-raised-passive')
        collapse()
        expand('back')
        expect_passive()
        passive_reopened = snapshot(page, stage, directory, f'{prefix}-reopened-passive')
        switch.click()
        expect(card).to_have_attribute('data-face', 'back')
        expect(card).to_have_attribute('data-skill-tab', 'active')
        expect(switch).to_have_attribute('data-skill-switch', 'passive')
        expect(rows.first).to_be_hidden()
        expect(feats.first).to_be_visible()
        passive_active = snapshot(page, stage, directory, f'{prefix}-active-after-passive')
        if not restore_front:
            # Leave the old identity on Passive so a true replacement must reset it to Active.
            show_passive()
            expect_passive()
    if restore_front:
        flip.click(position={'x': 110, 'y': 170})
        expect(card).to_have_attribute('data-face', 'front')
        expect(flip).to_be_enabled()
        assert character_raster(card) == raster
    collapse()
    expect(health).to_have_text(initial_health)
    expect(player_health).to_have_text(initial_player_health)
    expect(battle).to_have_attribute(phase_attribute, ready_phase)
    expect(ready_button).to_be_enabled()
    assert sent_quest_actions(page) == sent
    restored = snapshot(page, stage, directory, f'{prefix}-tab-restored')
    return {'rest': rest, 'front': front, 'reverse': reverse, 'reopened': reopened, 'restored': restored,
            'restBounds': collapsed, 'openedBounds': opened, 'raisedPlateBounds': raised_plate, 'hitPoints': hit_points,
            'turnCueBounds': cue_bounds, 'raster': raster, **({'typography': lettering} if typography else {}),
            **({'passive': {'opened': passive_open, 'reopened': passive_reopened, 'active': passive_active}} if passive else {})}


def check_multi_opponent_hover(page, stage, battle, directory, *, player_hp=7, second_front=False, typography=None):
    tabs = battle.locator('#quest-battle-opponent-tabs')
    slots = tabs.locator('.quest-battle-opponent-tab')
    expect(slots).to_have_count(2)
    assert slots.evaluate_all("tabs => tabs.map(({dataset}) => [dataset.rosterIndex, dataset.cardId, dataset.active])") == [
        ['0', '1124', 'true'], ['1', '1124', 'false'],
    ]
    expect(battle.locator('#quest-battle-opponent-hp[data-roster-index="0"]')).to_have_text('15/15')
    expect(battle.locator('#quest-battle-player-hp')).to_have_text(f'{player_hp}/{player_hp}')
    sent = sent_quest_actions(page)
    stats = (1124, '聖女的貓', 15, 8, 11, 1)
    inspections = []
    for index in range(2):
        restore_front = second_front and index == 1
        inspections.append(check_opponent_hover(
            page, stage, battle, directory, stats=stats, skills=(521, 524), slot=index, lane=index,
            restore_front=restore_front, prefix=f'05-q970-opponent-slot-{index}', typography=typography if index == 0 else None,
        ))
        expect(battle.locator(f'#quest-battle-opponent-trigger-{index}')).to_have_attribute(
            'aria-controls', f'quest-battle-opponent-character-{index}',
        )
        expect(battle.locator(f'#quest-battle-opponent-character-{index}')).to_have_attribute(
            'data-face', 'front' if restore_front else 'back',
        )
    assert inspections[0]['raster'] == inspections[1]['raster'], inspections
    assert sent_quest_actions(page) == sent
    return inspections


def close_battle_lobby_notices(page, stage, origin):
    check = qa.wait_lobby_achievement_check(page, 1)
    response = page.request.get(origin + '/source-login/lobby-achievement-art/index.json')
    assert response.ok
    assets = response.json()
    challenges = qa.startup_challenges(page, check, assets)
    source = page.evaluate('window.qaQuestWire.startupData')
    grants = [packet[2:] for packet in source if packet[:2] == [22, 22]]
    grants.extend(packet[2:] for packet in check['replies'] if packet[:2] == [51, 22])
    cards = assets['card']
    supported = {1: cards.get('characters', {}), 3: cards.get('items', {}), 5: {'0': cards.get('gem')}}
    grants = [grant for grant in grants if str(grant[0]) in assets['achievements']
              and supported.get(grant[1], {}).get(str(grant[2]))]
    news_opened = False
    notice = page.locator('#lobby-achievement-notice[open]')
    while grants or challenges or not news_opened:
        page.wait_for_function("""() => document.querySelector(
          '#lobby-news[open], #lobby-achievement-notice[open][data-state="ready"]')""", timeout=qa.TIMEOUT)
        if page.locator('#lobby-news[open]').is_visible():
            assert not news_opened
            qa.close_lobby_news(page, stage, None, restores_title=not grants and not challenges)
            news_opened = True
        elif notice.get_attribute('data-kind') == 'new-achievement':
            assert challenges
            qa.confirm_new_lobby_challenge(page, stage, None, challenges.pop(0), '')
        else:
            fields = notice.evaluate("""({dataset: data}) =>
              ['achievementId', 'treasureType', 'itemId', 'amount', 'slotType'].map(field => +data[field])""")
            assert fields in grants, (fields, grants)
            grants.remove(fields)
            notice.locator('#lobby-achievement-notice-ok').click()
    expect(notice).to_have_count(0)
    assert qa.read_lobby_achievement_trace(page)['sent'] == check['sent']


def observe_staged_draw(page):
    page.evaluate("""() => {
      const evidence = window.qaStagedDraw = {frames: [], commands: [], sounds: [], stock: []};
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        const file = this.src.split('/').at(-1);
        const stage = document.getElementById('quest-map-battle');
        if (!stage || !['ulse05_a.mp3', 'ulse05_b.mp3', 'ulse06.mp3', 'ulse11.mp3', 'ulse12.mp3'].includes(file)) return play.call(this);
        const sample = {file, turn: Number(stage.dataset.turn), command: Number(stage.dataset.drawCommand),
          phase: stage.dataset.phase, extraDeal: stage.dataset.extraDealState, at: performance.now()};
        return play.call(this).then(() => { evidence.sounds.push(sample); });
      };

      let observed;
      let last;
      function frame(at) {
        const stage = document.getElementById('quest-map-battle');
        if (stage && stage !== observed) {
          observed = stage;
          new MutationObserver(records => {
            records.forEach((record, index) => {
              const next = records[index + 1];
              const value = next ? next.oldValue : stage.dataset.drawCommand;
              if (value != null && value !== record.oldValue) {
                evidence.commands.push({turn: Number(stage.dataset.turn), command: Number(value), at: performance.now()});
              }
            });
          }).observe(stage, {attributes: true, attributeOldValue: true, attributeFilter: ['data-draw-command']});
          new MutationObserver(records => {
            const stock = records.filter(record => record.target.id === 'quest-battle-deck-stock');
            for (const [index, record] of stock.entries()) {
              const value = index + 1 < stock.length ? stock[index + 1].oldValue : record.target.dataset.count;
              if (value == null || Number(value) === evidence.stock.at(-1)?.count) continue;
              evidence.stock.push({turn: Number(stage.dataset.turn), command: Number(stage.dataset.drawCommand),
                at: performance.now(), count: Number(value)});
            }
          }).observe(stage, {subtree: true, attributes: true, attributeOldValue: true, attributeFilter: ['data-count']});
        }
        if (stage && ['draw', 'move'].includes(stage.dataset.phase)) {
          const origin = stage.getBoundingClientRect();
          const {phase, turn, drawCommand, drawStep, drawStepState, drawState} = stage.dataset;
          const cards = [...stage.querySelectorAll('#quest-battle-player-hand .quest-battle-hand-card')];
          const events = cards.filter(card => card.dataset.kind === 'event').map(card => {
            const box = card.getBoundingClientRect();
            const style = getComputedStyle(card);
            return {id: Number(card.dataset.cardId), x: Math.round(box.x + box.width / 2 - origin.x),
              y: Math.round(box.y + box.height / 2 - origin.y),
              alpha: card.hidden || style.visibility === 'hidden' ? 0 : Math.round(Number(style.opacity) * 100) / 100};
          });
          const badges = [...stage.querySelectorAll('#quest-battle-passives [data-side="player"][data-passive-no]')]
            .map(row => [Number(row.dataset.passiveNo), row.dataset.passiveState]);
          const move = stage.querySelector('button[data-move-command="done"]');
          const state = {phase, turn: Number(turn), command: Number(drawCommand), step: Number(drawStep),
            stepState: drawStepState, drawState, hand: cards.map(card => Number(card.dataset.cardId)), events, badges,
            opponent: Number(stage.querySelector('#quest-battle-opponent-hand')?.dataset.count),
            deck: Number(stage.querySelector('#quest-battle-deck-stock')?.dataset.count),
            move: Boolean(move?.getClientRects().length && !move.disabled)};
          const key = JSON.stringify(state);
          if (key !== last) evidence.frames.push({at, ...state});
          last = key;
        }
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }""")


def enter_battle(page, origin, database, user, password, directory, quest_id, *, hold_ready_before=None, roster_size=1,
                 memory_land=False, observe_draw_batches=False):
    ((player_id, flags),) = qa.player(database, user)
    (profile,) = qa.avatar(database, player_id)
    avatar_id = profile[0]
    assert flags == 0
    deck = qa.quest_deck(database, avatar_id)
    assert len(deck) == roster_size and all(entry[2:] == (position, 0) for position, entry in enumerate(deck)), deck
    locked = [entry[:3] + (1,) for entry in deck]
    observe_battle_receipts(page, origin)
    stage, live, errors = qa.open_quest_fixture(page, origin, player_id, user, password,
                                              lobby_achievements=True, defer_lobby_notices=True)
    close_battle_lobby_notices(page, stage, origin)
    owned = qa.quest_inventory(database, avatar_id)
    if not owned:
        assert quest_id == 1 and not memory_land
        quest = qa.search_first_quest(page, stage, directory, database, avatar_id)
    else:
        (quest,) = owned
        assert quest[1:3] == (quest_id, 0), quest
        page.locator('#lobby-quest-load').click()
        qa.screen(stage, 'quest-map')
        view = page.locator('#quest-map-view')
        expect(view).to_have_attribute('data-state', 'ready', timeout=qa.TIMEOUT)
        if memory_land:
            page.locator('#quest-map-region-open').click()
            picker = page.locator('#quest-map-region-picker')
            picker.get_by_role('button', name='MemoryLand', exact=True).click()
            expect(picker).to_be_hidden()
            expect(view).to_have_attribute('data-region-page', 'tutorial')
            expect(view).to_have_attribute('data-map-type', 'tutorial')
            expect(view).to_have_attribute('data-state', 'ready', timeout=qa.TIMEOUT)
            snapshot(page, stage, directory, '01-memoryland-displayed-before-owned-quest')
        if quest_id == 82:
            expect(page.locator('#quest-map-view')).to_have_attribute('data-map-id', '6')
        elif quest_id in (817, 819):
            expect(page.locator('#quest-map-view')).to_have_attribute('data-map-id', '30')
        elif 970 <= quest_id <= 973:
            expect(page.locator('#quest-map-view')).to_have_attribute('data-map-id', '36')
        elif quest_id == 20380:
            for card_id in (1, 21):
                selector = f'#quest-map-deck-cards > li[data-card-id="{card_id}"] canvas.quest-map-card-face'
                qa.canvas_rgb(page, selector, [(70, 36), (130, 36)], [(229, 0, 0), (102, 76, 76)])
            snapshot(page, stage, directory, 'next-quest-deck-fronts')

    if owned:
        detail, _ = qa.start_preowned_quest(page, database, player_id, quest, locked,
                                           ap_cost={82: 2, 568: 4, 817: 7, 819: 7, 970: 1, 971: 1, 972: 1, 973: 9,
                                                    20380: 1, 20855: 1, 21047: 1}.get(quest_id, 0))
    else:
        inventory_id = quest[0]
        start_offset = len(qa.read_movement_trace(page)['replies'])
        page.locator(f'#quest-map-inventory > li[data-inventory-id="{inventory_id}"] .quest-map-row-open').click()
        detail = page.locator('#quest-map-detail')
        expect(detail).to_have_attribute('data-quest-status', '1')
        detail.locator('[data-quest-command="start"]').click()
        expect(detail).to_have_attribute('data-quest-status', '2', timeout=qa.TIMEOUT)
        qa.wait_quest_start_lock(page, database, avatar_id, quest[:2] + (2,) + quest[3:], locked)
        after_search = qa.read_movement_trace(page)['replies'][start_offset:]
        assert [packet for packet in after_search if packet[0] in (4, 17)] == [
            [17, 11, inventory_id, 1, 1], [4, 10, 4], [17, 11, inventory_id, 2, 1],
        ], after_search
    first_land = detail.locator('button.quest-map-detail-land[data-slot="1"]')
    if quest_id == 4:
        first_land.click()
        expect(detail).to_have_attribute('data-progress', '2', timeout=qa.TIMEOUT)
        entering = detail.locator('button.quest-map-detail-land[data-slot="4"]')
    else:
        assert quest_id in (1, 2, 82, 568, 817, 819, 970, 971, 972, 973, 20018, 20380, 20855, 21047)
        authored_first_land = {2: '204', 973: '20253', 20018: '20067', 20380: '10001', 20855: '20285'}.get(quest_id)
        if authored_first_land:
            expect(first_land).to_have_attribute('data-land-id', authored_first_land)
        entering = first_land
    page.emulate_media(reduced_motion='no-preference')
    observe_battle_motion(page)
    qa.observe_quest_opening_audio(page)
    if observe_draw_batches:
        observe_staged_draw(page)
    if hold_ready_before is not None:
        page.evaluate('code => window.qaQuestWire.holdAction(22, {before: [code]})', hold_ready_before)
    else:
        page.evaluate('window.qaQuestWire.holdAction(22, {through: 45})')
    entering.click()
    battle = page.locator(STAGE)
    expect(battle).to_have_attribute('data-burn', 'settled', timeout=qa.TIMEOUT)
    page.wait_for_function('() => window.qaQuestWire.actionHold.queued.length > 0', timeout=qa.TIMEOUT)
    return stage, battle, live, errors, avatar_id, quest, deck


def check_draw(page, stage, battle, directory, *, release=qa.release_movement_reply, extra_action_refill=None,
               check_before_ready=False):
    trace = qa.read_movement_trace(page)
    start = next(packet for packet in trace['replies'] if packet[0] == 40)
    (_, _, deck_size, player_event_size, foe_event_size, distance, _) = start
    replies = [packet for packet in trace['replies'] if 43 <= packet[0] <= 46]
    assert [packet[0] for packet in replies] == [43, 44, 45], replies
    assert trace['readySends'] == [['settled', 'complete']], trace['readySends']
    refills = [('action', *replies[1][2:]), ('event', *replies[2][2:])]
    if extra_action_refill is not None:
        refills.insert(1, ('action', *extra_action_refill))
    cards = [[card_id, bool(mask & (1 << index)), kind]
             for kind, ids, mask, _ in refills
             for index, card_id in enumerate(ids)]
    opponent_count = sum(foe_count for _, _, _, foe_count in refills)
    remaining = deck_size - sum(len(ids) + foe_count for kind, ids, _, foe_count in refills if kind == 'action')
    expect(battle).to_have_attribute('data-phase', 'draw')
    expect(battle).to_have_attribute('data-draw-state', 'awaiting-move', timeout=qa.TIMEOUT)
    expect(battle.locator('button[data-move-command="done"]')).to_be_hidden()
    hand = battle.locator(f'{HAND} .quest-battle-hand-card')
    expect(hand).to_have_count(len(cards))
    assert hand.evaluate_all('cards => cards.map(card => Number(card.dataset.cardId))') == [row[0] for row in cards]
    assert not any(packet[0] == 46 for packet in qa.read_movement_trace(page)['replies'])
    deck_count = battle.locator('#quest-battle-deck-count')
    expect(deck_count).to_have_text(str(remaining))
    # The native view must paint the source main deck, not just a numeric counter.
    deck = battle.locator('#quest-battle-deck-stock')
    expect(deck).to_be_visible()
    expect(deck).to_have_attribute('data-count', str(remaining))
    assert deck.evaluate("""canvas => {
      const {width, height} = canvas;
      const style = getComputedStyle(canvas);
      return width === 56 && height === 59 && style.left === '8px' && style.top === '42px'
        && canvas.getContext('2d').getImageData(0, 0, width, height).data
          .some((value, index) => index % 4 === 3 && value > 0);
    }"""), 'Missing rendered source deck'
    checkpoints = [snapshot(page, stage, directory, '02-deck-and-draw-before-sc46')]
    if check_before_ready:
        # The CPU may play a Chance immediately after Ready and change opponent stock.
        qa.check_dealt_cards(hand, cards)
        qa.check_opponent_backs(page, opponent_count)
    release(page)
    expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
    if not check_before_ready:
        qa.check_dealt_cards(hand, cards)
        qa.check_opponent_backs(page, opponent_count)
        expect(deck_count).to_have_text(str(remaining))
        expect(deck).to_have_attribute('data-count', str(remaining))
    evidence = page.evaluate('window.qaBattleMotion.deals')
    flights = []
    for samples in evidence.values():
        visible = [sample for sample in samples if sample['opacity'] > 0.1]
        if len(visible) < 2:
            continue
        origin_x, origin_y, *_ = visible[0]['position']
        destination_x, destination_y, *_ = visible[-1]['position']
        if destination_x - origin_x > 40 and destination_y - origin_y > 150:
            flights.append([visible[0], visible[-1]])
    assert flights, evidence
    checkpoints.append(snapshot(page, stage, directory, '06-action-and-event-hand-after-source-flight'))
    return {'deckStart': [deck_size, player_event_size, foe_event_size], 'openingRange': distance,
            'hand': cards, 'draws': replies, 'flights': flights, 'checkpoints': checkpoints}


def check_next_progress(page, stage, battle, directory):
    canvas = 'canvas.quest-battle-character-card'
    own = '#quest-battle-player-character[data-card-id="1"]'
    enemy = '#quest-battle-opponent-character[data-card-id="1"]'
    reserve = '#quest-battle-reserve-character-1[data-card-id="21"]'
    points = [(70, 36), (130, 36)]
    half = [(229, 0, 0), (102, 76, 76)]
    active = battle.locator(own)
    enemy_tab = battle.locator('#quest-battle-opponent-trigger[data-opponent-trigger]')
    bench_tab = battle.locator('.quest-battle-reserve-tab[data-card-id="21"] [data-reserve-trigger]')
    assert (bounds := battle.bounding_box()) is not None
    sent = sent_quest_actions(page)
    colors = {'active': qa.canvas_rgb(page, f'{own} {canvas}', points, half)}

    page.mouse.move(bounds['x'] + 110, bounds['y'] + 17)
    expect(enemy_tab).to_have_attribute('aria-expanded', 'true', timeout=qa.TIMEOUT)
    foe = battle.locator(enemy)
    expect(foe).to_have_attribute('data-face', 'front')
    expect(foe.locator(canvas)).to_be_visible()
    colors['same-card-opponent'] = qa.canvas_rgb(page, f'{enemy} {canvas}', points)
    assert all(tuple(pixel) not in half for pixel in colors['same-card-opponent']), colors
    foe.locator('xpath=..').evaluate('node => Promise.allSettled(node.getAnimations().map(animation => animation.finished))')
    snapshot(page, stage, directory, 'next-mirror-own-and-opposing-fronts')

    page.mouse.move(bounds['x'] + 252, bounds['y'] + 664)
    expect(bench_tab).to_have_attribute('aria-expanded', 'true', timeout=qa.TIMEOUT)
    bench = battle.locator(reserve)
    expect(bench).to_have_attribute('data-face', 'front')
    colors['reserve'] = qa.canvas_rgb(page, f'{reserve} {canvas}', points, half)
    bench.locator('xpath=..').evaluate('node => Promise.allSettled(node.getAnimations().map(animation => animation.finished))')
    snapshot(page, stage, directory, 'next-reserve-front')

    flip = active.locator('.quest-battle-character-flip')
    flip.click(position={'x': 84, 'y': 180})
    expect(active).to_have_attribute('data-face', 'back')
    expect(active.locator(canvas)).to_be_hidden()
    snapshot(page, stage, directory, 'next-active-back-without-meter')
    flip.click(position={'x': 84, 'y': 180})
    expect(active).to_have_attribute('data-face', 'front')
    colors['returned-to-front'] = qa.canvas_rgb(page, f'{own} {canvas}', points, half)
    assert sent_quest_actions(page) == sent
    return colors


def check_combined_weapon_modifiers(page, stage, battle, directory):
    weapon_row = '1,0,0,0,0,0,-1,0,'
    empty_row = '0,0,0,0,0,0,0,0,'
    active = battle.locator('#quest-battle-player-character')
    foe = battle.locator('#quest-battle-opponent-character[data-card-id="1"]')
    foe_trigger = battle.locator('#quest-battle-opponent-trigger')
    chooser = battle.locator('#quest-battle-character-change')
    choice = chooser.locator('#quest-battle-change-left[data-slot="1"]')
    mount = '.quest-battle-weapon-modifiers'
    glyphs = f'{mount} [data-modifier]'
    evidence = {}

    def record(name):
        evidence[name] = snapshot(page, stage, directory, f'weapon-{name}')

    def expect_armed(card):
        expect(card).to_have_attribute('data-card-id', '1')
        expect(card).to_have_attribute('data-face', 'front')
        expect(card.locator(glyphs)).to_have_count(2, timeout=qa.TIMEOUT)
        for stat, distance, value, x in (('attack', 'near', 1, 94), ('defence', 'far', -1, 155)):
            badge = card.locator(f'{mount} [data-stat="{stat}"][data-range="{distance}"][data-modifier="{value}"]')
            expect(badge).to_be_visible()
            assert badge.evaluate('node => [node.style.left, node.style.top, node.offsetWidth, node.offsetHeight]') == [
                f'{x}px', '228px', 10, 9,
            ]
            expect(badge.locator('.quest-battle-weapon-glyph-layer')).to_have_css('mix-blend-mode', 'multiply')

    def show_reserve(card_id, index):
        trigger = battle.locator(f'.quest-battle-reserve-tab[data-card-id="{card_id}"] [data-reserve-trigger]')
        trigger.hover(position={'x': 80, 'y': 13})
        expect(trigger).to_have_attribute('aria-expanded', 'true', timeout=qa.TIMEOUT)
        card = battle.locator(f'#quest-battle-reserve-character-{index}[data-card-id="{card_id}"]')
        expect(card).to_have_attribute('data-face', 'front')
        expect(card).to_have_css('opacity', '1')
        card.locator('xpath=..').evaluate('node => Promise.allSettled(node.getAnimations().map(animation => animation.finished))')
        return card

    def receipts():
        return [row[:-1] for row in qa.read_movement_trace(page)['battleAudit']]

    start = sent_quest_actions(page)
    (initial,) = [row for row in receipts() if row[0] == 92]
    own_roster = ','.join((weapon_row, empty_row, ',' * 8))
    foe_roster = ','.join((empty_row, ','.join(['0'] * 18)))
    assert initial[2:] == [1, own_roster, foe_roster], initial
    evidence['roster'] = initial
    expect_armed(active)
    bounds = battle.bounding_box()
    assert bounds
    page.mouse.move(bounds['x'] + 110, bounds['y'] + 17)
    expect(foe_trigger).to_have_attribute('aria-expanded', 'true', timeout=qa.TIMEOUT)
    expect(foe.locator('canvas.quest-battle-character-card')).to_be_visible()
    expect(foe.locator(glyphs)).to_have_count(0)
    foe.locator('xpath=..').evaluate('node => Promise.allSettled(node.getAnimations().map(animation => animation.finished))')
    record('front-and-mirror-foe')
    expect(show_reserve(21, 1).locator(glyphs)).to_have_count(0)
    record('unarmed-reserve')

    flip = active.locator('.quest-battle-character-flip')
    flip.click(position={'x': 84, 'y': 180})
    expect(active).to_have_attribute('data-face', 'back')
    expect(active.locator(f'{mount} [data-stat="attack"]')).to_be_hidden()
    record('reverse')
    flip.click(position={'x': 84, 'y': 180})
    expect_armed(active)
    assert sent_quest_actions(page) == start

    movement_start = len(receipts())
    select_battle_movement(page, battle, 3, [])
    battle.locator('button[data-move-command="done"]').click()
    expect(chooser).to_have_attribute('data-state', 'open', timeout=qa.TIMEOUT)
    change = [49, 4, 0, 1]
    player = [72, 28, 1, 1, 21, empty_row]
    opponent = [72, 28, 0, 0, 1, empty_row]

    def change_receipts():
        return [row for row in receipts()[movement_start:] if row[0] in (49, 72, 50, 51)]

    def expect_switch_gate(code):
        page.wait_for_function('code => window.qaQuestWire.battleFrameHold.frames[0]?.command === code',
                               arg=code, timeout=qa.TIMEOUT)

    assert change_receipts() == [change]
    requests = page.evaluate('(window.qaQuestWire.sockets.at(-1).characterRequests ??= []).length')
    qa.hold_movement_reply(page, 35, choice.click, before=[72])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 72
        expect(chooser).to_have_attribute('data-state', 'submitting')
        expect_armed(active)
        assert change_receipts() == [change]
        record('awaiting-sc72')
    finally:
        defer_battle_frames(page, 50)
    try:
        expect_switch_gate(50)
        assert change_receipts() == [change, player, opponent]
        expect_armed(active)
        record('roster-before-sc50')
    finally:
        release_battle_frames(page, next_gate=51)
    try:
        expect_switch_gate(51)
        assert change_receipts() == [change, player, opponent, [50, 2]]
        expect(chooser).to_be_hidden(timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-character-change-presentation', 'settled', timeout=qa.TIMEOUT)
        expect(active).to_have_attribute('data-card-id', '21')
        expect(active.locator(glyphs)).to_have_count(0)
    finally:
        release_battle_frames(page)

    expect(battle.locator('button[data-combat-command="done"]')).to_be_visible(timeout=qa.TIMEOUT)
    trace = qa.read_movement_trace(page)
    assert trace['characterRequests'][requests:] == [[35, 6, 1]], trace['characterRequests']
    (role,) = change_receipts()[4:]
    assert role[:2] == [51, 3], role
    sent = sent_quest_actions(page)
    expect_armed(show_reserve(1, 0))
    record('unarmed-active-and-armed-reserve')
    assert sent_quest_actions(page) == sent
    assert [code for code, _ in sent if code >= 22] == [22, 23, 26, 35], sent
    return {**evidence, 'change': change_receipts()}


def check_eased_condition(page, stage, battle, directory):
    receipt = [120, 30, 1, 0, 2, '近:防1+,特1+']
    first_turn = (92, 115, 120, 43)
    card = battle.locator('#quest-battle-player-character[data-card-id="3"]')
    flip = card.locator('.quest-battle-character-flip')
    reverse = card.locator('.quest-battle-character-review')
    thorn = reverse.locator('.quest-battle-character-feat[data-feat-id="7"][data-feat-index="2"]')
    chips = reverse.locator('#quest-battle-character-requirements-2')
    changed = card.locator('.quest-battle-character-feat[data-condition-changed="true"]')
    binding = battle.locator('#quest-battle-passives [data-side="player"][data-passive-id="41"][data-passive-source="weapon"]')
    assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 120
    trace = qa.read_movement_trace(page)
    equipped, enabled = [row[:-1] for row in trace['battleAudit'] if row[0] in first_turn]
    assert equipped[0] == 92 and equipped[2] == 1 and equipped[3].split(',')[8:9] == ['41'], equipped
    assert enabled == [115, 7, 1, 38], enabled
    baseline = sent_quest_actions(page)
    weapon_badge = check_battlefield_passive_badge(
        page, stage, battle, directory, '05-eased-thorn-battlefield-passive', side='player', card_id=3,
        passive_id=41, passive_no=38, name='茨林 +', caption='茨林 發動此技能所需要的行動卡值-1, 此效果不會讓條件值少於1',
    )
    expect(binding).to_have_attribute('data-passive-state', 'on')
    expect(flip).to_be_enabled()
    flip.click(position={'x': 84, 'y': 180})
    expect(card).to_have_attribute('data-face', 'back')
    expect(flip).to_be_enabled()
    expect(reverse.locator('[data-skill-switch], [data-passive-id="41"]')).to_have_count(0)
    expect(thorn).to_have_text('茨林')
    thorn.click()
    expect(thorn).to_have_attribute('aria-pressed', 'true')
    expect(changed).to_have_count(0)
    expect(chips).to_have_attribute('data-cards', '特2+,防2+')
    expect(battle.locator(f'{HAND} .quest-battle-hand-card')).to_have_count(0)
    base = snapshot(page, stage, directory, '05-original-thorn-condition-before-sc120')
    defer_battle_frames(page, 43)
    page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 43', timeout=qa.TIMEOUT)
    trace = qa.read_movement_trace(page)
    assert [row[:-1] for row in trace['battleAudit'] if row[0] in first_turn] == [equipped, enabled, receipt]
    expect(changed).to_have_count(1)
    expect(binding).to_have_attribute('data-passive-state', 'on')
    expect(thorn).to_have_attribute('data-condition-changed', 'true')
    expect(thorn).to_have_css('color', 'rgb(14, 224, 252)')
    expect(chips).to_have_attribute('data-cards', '防1+,特1+')
    for kind in ('shd', 'str'):
        expect(chips.locator(f'.quest-battle-character-chip[data-type="{kind}"][data-frame="11"]')).to_be_visible()
    expect(battle.locator(f'{HAND} .quest-battle-hand-card')).to_have_count(0)
    confirmed = snapshot(page, stage, directory, '07-authoritative-thorn-condition-before-sc43')
    flip.press('Enter')
    expect(card).to_have_attribute('data-face', 'front')
    expect(flip).to_be_enabled()
    assert sent_quest_actions(page) == baseline
    release_battle_frames(page, next_gate=46)
    page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 46', timeout=qa.TIMEOUT)
    return {'weaponProjection': equipped, 'activation': enabled, 'receipt': receipt, 'base': base,
            'confirmed': confirmed, 'weaponBattlefieldBadge': weapon_badge}


def check_attention_controls(page, stage, battle, directory, card_id, skill_id, skill_name):
    skill = battle.locator(f'#quest-battle-skills .quest-battle-skill-name[data-side="player"][data-skill-id="{skill_id}"]')
    tooltip = battle.locator(f'#quest-battle-skill-detail[data-side="player"][data-skill-id="{skill_id}"]')
    card = battle.locator('#quest-battle-player-character')
    flip = card.locator('.quest-battle-character-flip')
    front = card.locator('canvas.quest-battle-character-card')
    rear = card.locator('.quest-battle-character-review')
    expect(card).to_have_attribute('data-face', 'front')
    expect(front).to_be_visible()
    expect(flip).to_be_enabled()
    expect(skill).to_have_text(skill_name)
    sent = sent_quest_actions(page)
    skill.hover()
    expect(tooltip).to_have_attribute('aria-hidden', 'false')
    expect(tooltip).to_have_css('opacity', '1')
    if skill_id == 100:
        phase, distance, cards, effect = ('防禦', '近,中距離', '防1,防1', '讓防禦力變成與對戰對手的攻擊力相同')
    elif skill_id == 7:
        phase, distance, cards, effect = ('防禦', '近距離', '特合計2以上,防合計2以上', '防禦力+6')
    elif skill_id == 25:
        phase, distance, cards, effect = ('攻擊', '近距離', '劍1,劍1', '攻擊力+5')
    else:
        phase, distance, cards, effect = ('攻擊', '中,遠距離', '槍合計2以上', '攻擊力+5')
    for index, text in enumerate((phase, distance, cards)):
        expect(tooltip.locator('dd').nth(index)).to_have_text(text)
    expect(tooltip).to_contain_text(effect)
    hover = snapshot(page, stage, directory, '05-authored-starter-skill-hover')
    page.mouse.move(770, 340)
    expect(tooltip).to_have_attribute('aria-hidden', 'true')
    skill.focus()
    page.keyboard.press('Tab')
    page.keyboard.press('Shift+Tab')
    expect(skill).to_be_focused()
    expect(tooltip).to_have_attribute('aria-hidden', 'false')
    flip.click(position={'x': 84, 'y': 180})
    expect(card).to_have_attribute('data-face', 'back', timeout=qa.TIMEOUT)
    expect(flip).to_be_enabled()
    expect(front).to_be_hidden()
    if skill_id in (7, 100):
        rear.get_by_role('button', name=skill_name, exact=True).click()
    expect(rear.locator('.quest-battle-character-feat[aria-pressed="true"]')).to_have_text(skill_name)
    assert rear.locator('img').first.evaluate('image => image.complete && image.naturalWidth > 0')
    expect(tooltip).to_have_attribute('aria-hidden', 'true')
    back = snapshot(page, stage, directory, '07-canonical-character-back')
    flip.press('Enter')
    expect(card).to_have_attribute('data-face', 'front', timeout=qa.TIMEOUT)
    expect(flip).to_be_enabled()
    expect(rear).to_be_hidden()
    expect(front).to_be_visible()
    assert [packet for packet in qa.read_movement_trace(page)['replies'] if packet[0] == 37][0][4] == str(card_id)
    assert sent_quest_actions(page) == sent, sent_quest_actions(page)
    return {'skillId': skill_id, 'hover': hover, 'back': back}


def select_battle_movement(page, battle, direction, movement_cards):
    start = qa.read_movement_trace(page)
    name = {-1: 'forward', 0: 'stay', 1: 'back', 3: 'change'}[direction]
    battle.locator(f'button[data-move-command="{name}"]').click()
    if direction in (0, 3):
        # The displayed default can already be Stay before Ruby acknowledges this explicit click.
        page.wait_for_function("""({start, chosen}) => window.qaQuestWire.sockets.at(-1).replies.slice(start)
          .some(([command, width, player, direction]) => command === 60 && width === 4 && player === 1 && direction === chosen)""",
                               arg={'start': len(start['replies']), 'chosen': direction}, timeout=qa.TIMEOUT)
        assert qa.read_movement_trace(page)['movement'][len(start['movement']):] == [[23, direction]]
    expect(battle).to_have_attribute('data-direction', str(direction))
    hand = battle.locator(f'{HAND} .quest-battle-hand-card')
    for card_id, up in movement_cards:
        cards = hand.evaluate_all("""rows => rows.map(({dataset}) => [+dataset.cardId, dataset.up === 'true'])""")
        index, (_, current_up) = next((slot, card) for slot, card in enumerate(cards) if card[0] == card_id)
        row = battle.locator(f'{HAND} [data-card-id="{card_id}"]')
        if current_up != up:
            rotate = row.locator('.quest-battle-card-rotate')
            expect(rotate).to_be_enabled()
            rotate.press('Enter')
            expect(row).to_have_attribute('data-up', str(up).lower())
            assert [63, 10, 1, 0, index, card_id, int(up)] in qa.read_movement_trace(page)['replies']
        row.locator('.quest-battle-card-primary').click(position={'x': 27, 'y': 18})
        placed = battle.locator(f'#quest-battle-player-table [data-card-id="{card_id}"]')
        expect(placed).to_have_attribute('data-up', str(up).lower())
        expect(row).to_have_count(0)
        trace = qa.read_movement_trace(page)
        assert trace['movement'][-1] == [24, card_id, index, int(up)], trace['movement']
        assert [61, 8, 1, index, card_id] in trace['replies']
    return start


def play_movement(page, stage, battle, directory, direction, movement_cards):
    initial_distance = int(battle.get_attribute('data-distance'))
    start = select_battle_movement(page, battle, direction, movement_cards)
    done = battle.locator('button[data-move-command="done"]')
    qa.hold_movement_reply(page, 26, done.click, through=47)
    opponent = battle.locator(TABLE)
    expect_covered(opponent)
    pending = qa.read_movement_trace(page)
    assert [packet[0] for packet in pending['replies'][len(start['replies']):] if packet[0] in (47, 48)] == [47]
    expect(battle.locator('#quest-battle-move-result')).to_be_hidden()
    expect(battle.locator('[data-sweep="discard"]')).to_have_count(0)
    expect(battle).to_have_attribute('data-distance', str(initial_distance))
    before = snapshot(page, stage, directory, '08-move-ok-before-authoritative-reveal')
    qa.release_movement_reply(page)
    expect(battle).to_have_attribute('data-move-result', 'settled', timeout=qa.TIMEOUT)
    trace = qa.read_movement_trace(page)
    (result,) = [packet for packet in trace['replies'][len(start['replies']):] if packet[0] == 48]
    public_distances = [packet[2] for packet in trace['battleAudit'][len(start['battleAudit']):]
                        if packet[:2] == [70, 3] and 1 <= packet[2] <= 3]
    sweep_distance = public_distances[-1] if public_distances else initial_distance
    assert result[4] == movement_cards, result
    expect(battle).to_have_attribute('data-distance', str(result[3]))
    page.wait_for_function("() => window.qaBattleMotion.stages.some(sample => sample.moveResult === 'settled')")
    animation = page.evaluate('window.qaBattleMotion')
    motion = animation['standing']
    in_move = [sample for sample in motion if sample['phase'] == 'move']
    during_result = [sample for sample in motion if sample['result'] == 'revealing']
    during_sweep = [sample for sample in motion if sample['moveDiscard']]
    assert in_move, motion
    if result[5] or any(result[6:8]):
        assert len(during_result) >= 2, (result, motion)
    for sample in in_move + during_result + [sample for sample in motion if sample['result'] == 'sweeping']:
        assert sample['avatar'] and sorted((side, visible) for side, visible, _ in sample['stands']) == [
            ('opponent', True), ('player', True),
        ], sample
    position_before_sweep = (during_result or in_move)[-1]['stands']
    for sample in during_sweep:
        assert sample['distance'] == sweep_distance and sample['standDistances'] == [sweep_distance] * 2, sample
        if sweep_distance == initial_distance:
            assert sample['stands'] == position_before_sweep, sample

    sweeps = list(animation['moveSweeps'].values())
    for side, cards, locked, start_y in (
            ('player', result[4], False, 346), ('opponent', result[5], bool(result[9]), 84)):
        zone = f'quest-battle-{side}-table'
        flights = [flight for flight in sweeps if flight[0]['zone'] == zone]
        assert [[flight[0]['cardId'], flight[0]['up']] for flight in flights] == [
            [None, None] if locked else [card, str(up).lower()] for card, up in cards
        ], (side, cards, flights)
        for flight in flights:
            assert len(flight) > 1, flight
            assert all(sample['zone'] == zone and sample['distance'] == sweep_distance for sample in flight), flight
            start_x, first_y, width, height = flight[0]['position']
            end_x, end_y, *_ = flight[-1]['position']
            assert (width, height) == (56, 86) and start_x > 290 and first_y == start_y, flight
            assert abs(end_x + width / 2 - 40) <= 25 and abs(end_y + height / 2 - 105) <= 12, flight

    distance_changed_at = None
    if initial_distance != result[3]:
        if sweep_distance == result[3]:
            distance_changed_at = next(sample['at'] for sample in animation['stages'] if sample['distance'] == result[3])
            assert all(sample['at'] >= distance_changed_at for sample in during_sweep), during_sweep
        else:
            distance_changed_at = next(sample['at'] for sample in animation['stages']
                                       if sample.get('moveResult') in ('sweeping', 'settled') and sample['distance'] == result[3])
            assert all(sample['at'] < distance_changed_at for sample in during_sweep), during_sweep
    return {'before': before, 'receipt': result, 'standing': motion, 'initialDistance': initial_distance,
            'publicDistances': public_distances, 'distanceChangedAt': distance_changed_at, 'discardSweep': sweeps,
            'after': snapshot(page, stage, directory, '09-actors-after-real-move-receipt')}


def observe_battle_heal(page, *, side='player', amount=1, combat=False):
    page.evaluate("""({side, amount, combat}) => {
      const board = document.getElementById('quest-map-battle');
      const health = board.querySelector('#quest-battle-' + side + '-hp');
      const selector = '.quest-battle-heal-effect[data-side="' + side + '"][data-healing="' + amount + '"]';
      const evidence = window.qaBattleHeal = {mounts: [], removals: [], frames: [], health: [], order: []};
      const sideX = side === 'player' ? 0 : 360;
      let active;
      let sampledAt = 0;
      let signature;
      let lastOrder;
      function frame() {
        if (!board.isConnected) return;
        // The rAF timestamp denotes the preceding paint and can precede a just-handled packet.
        const at = performance.now();
        const canvas = board.querySelector(selector);
        const hp = health.dataset.hp;
        if (evidence.health.at(-1)?.hp !== hp) evidence.health.push({at, hp});
        if (combat) {
          const dice = board.querySelector('#quest-battle-dice-roll')?.dataset.state ?? null;
          const comparison = Boolean(board.querySelector('#quest-battle-dice-symbols img'));
          const feat = board.querySelector('.quest-battle-feat[data-activated-skill-id]')?.dataset.activatedSkillId ?? null;
          const reveal = Boolean(board.querySelector('#quest-battle-exchange[data-reveal-stage="final"]'));
          const key = [dice, comparison, feat, reveal, hp].join(':');
          if (key !== lastOrder) {
            evidence.order.push({at, dice, comparison, feat, reveal, hp});
            lastOrder = key;
          }
        }
        if (canvas !== active) {
          if (active) evidence.removals.push(at);
          active = canvas;
          signature = undefined;
          if (canvas) {
            const style = getComputedStyle(canvas);
            evidence.mounts.push({at, hp, size: [canvas.width, canvas.height],
              parent: canvas.parentElement.classList.contains('quest-battle-standees'),
              pointerEvents: style.pointerEvents});
          }
        }
        if (canvas && (signature === undefined || at - sampledAt >= 30)) {
          sampledAt = at;
          // Read the actor's half of the live particle layer around the original y=166 anchor.
          const {data} = canvas.getContext('2d').getImageData(sideX, 80, 400, 364);
          let opaque = 0;
          let checksum = 0;
          for (let index = 3; index < data.length; index += 4) {
            if (data[index] < 8) continue;
            opaque++;
            checksum = (checksum + data[index] * index) >>> 0;
          }
          if (opaque && checksum !== signature) {
            evidence.frames.push({at, hp, opaque, checksum});
            signature = checksum;
          }
        }
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }""", {'side': side, 'amount': amount, 'combat': combat})


def check_heal_motion(motion, receipt, *, before, after, amount):
    (mount,), (removed,) = motion['mounts'], motion['removals']
    assert mount['size'] == [780, 680] and mount['parent'] and mount['pointerEvents'] == 'none', mount
    assert receipt[-1] <= mount['at'] <= motion['frames'][0]['at'] < removed, motion
    assert [stage['hp'] for stage in motion['health']] == [str(before), str(after)], motion
    assert mount['hp'] == motion['frames'][0]['hp'] == str(before), motion
    assert any(frame['hp'] == str(after) for frame in motion['frames']), motion
    assert motion['frames'][0]['at'] < motion['health'][1]['at'] < removed, motion
    assert len({frame['checksum'] for frame in motion['frames']}) >= 3, motion
    expected = 1400 + amount * 300
    assert expected - 800 <= removed - mount['at'] <= expected + 600, motion


def check_move_heal(page, stage, battle, directory):
    health = battle.locator('#quest-battle-player-hp')
    effect = battle.locator('.quest-battle-heal-effect')
    move_result = battle.locator('#quest-battle-move-result')
    expect(health).to_have_text('6/7')
    expect(battle).to_have_attribute('data-distance', '2')
    observe_battle_heal(page)
    trace = select_battle_movement(page, battle, 0, [])
    offset = len(trace['replies'])
    done = battle.locator('button[data-move-command="done"]')
    qa.hold_movement_reply(page, 26, done.click, before=[77])
    assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 77
    expect(health).to_have_text('6/7')
    expect(effect).to_have_count(0)
    expect(move_result).to_have_count(0)
    before = snapshot(page, stage, directory, '07-before-original-sc77')

    defer_battle_frames(page, 48)
    page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 48', timeout=qa.TIMEOUT)
    try:
        trace = qa.read_movement_trace(page)
        assert [p for p in trace['replies'][offset:] if p[0] in (48, 51, 77) and p != [77, 4, 0, 0]] == [[77, 4, 1, 1]]
        assert [p[0] for p in trace['sent'] if p[0] >= 22] == [22, 23, 26]
        expect(health).to_have_text('7/7', timeout=qa.TIMEOUT)
        expect(move_result).to_have_count(0)
        expect(battle.locator('.quest-battle-heal-effect[data-side="opponent"]')).to_have_count(0)
        page.wait_for_function('() => window.qaBattleHeal.frames.some(frame => frame.opaque >= 350)', timeout=qa.TIMEOUT)
        active = snapshot(page, stage, directory, '08-heal-particles-before-original-sc48')
    finally:
        release_battle_frames(page)

    expect(battle).to_have_attribute('data-move-result', 'settled', timeout=qa.TIMEOUT)
    expect(move_result).to_have_attribute('data-player-healing', '1')
    expect(battle.locator('button[data-combat-command="done"]')).to_be_enabled(timeout=qa.TIMEOUT)
    expect(effect).to_have_count(0, timeout=qa.TIMEOUT)
    expect(health).to_have_text('7/7')
    settled = snapshot(page, stage, directory, '09-after-heal-and-original-movement-result')
    trace = qa.read_movement_trace(page)
    packets = [p for p in trace['replies'][offset:] if p[0] in (48, 51, 77)]
    assert [p[0] for p in packets if p != [77, 4, 0, 0]] == [77, 48, 51], packets
    assert [p[0] for p in trace['sent'] if p[0] >= 22] == [22, 23, 26]
    receipt = next(p for p in trace['battleAudit'] if p[:-1] == [77, 4, 1, 1])
    motion = page.evaluate('window.qaBattleHeal')
    check_heal_motion(motion, receipt, before=6, after=7, amount=1)
    return {'receipt': receipt, 'packets': packets, 'before': before, 'active': active, 'settled': settled, 'motion': motion}


def check_combat_heal(page, stage, battle, directory, source):
    replies = source['replies']
    (heal_index,) = [index for index, row in enumerate(replies) if row['opcode'] == 77
                     and row['fields'][0] and row['fields'][1] > 0
                     and any(prior['opcode'] == 56 for prior in replies[:index])]
    amount = replies[heal_index]['fields'][1]
    first_fence = next(index for index, row in enumerate(replies) if row['opcode'] == 55)
    first_dice = next(index for index, row in enumerate(replies) if row['opcode'] == 56)
    assert first_fence < first_dice < heal_index, replies
    player_attacks, swords, shields = replies[first_dice]['fields']
    expected_dice = [int(player_attacks), list(map(int, swords.split(','))), list(map(int, shields.split(',')))]
    raw_codes = [row['opcode'] for row in replies if row['opcode'] in (55, 56, 110)]
    assert raw_codes.count(55) == raw_codes.count(56) == raw_codes.count(110) == 1, raw_codes
    tracked = [row['opcode'] for row in replies[:heal_index + 1] if row['opcode'] in (55, 56, 77, 110)
               and (row['opcode'] != 77 or row['fields'][1] > 0)]
    (expected_feat,) = [row['fields'] for row in replies if row['opcode'] == 110]
    assert expected_feat == [True, 31] and tracked[-1] == 77, (expected_feat, tracked)

    health = battle.locator('#quest-battle-player-hp')
    effect = battle.locator('.quest-battle-heal-effect[data-side="player"]')
    heal_record = battle.locator('ol[id^="quest-battle-heal-events"] li[data-player="true"][data-healing]')
    evidence = {}

    def submit(turn, opcode, done):
        assert (turn, opcode) == (1, 34)
        observe_battle_heal(page, amount=amount, combat=True)
        observe_feat_sound(page, associate_skill=True)
        start = qa.read_movement_trace(page)
        replies_at = len(start['replies'])
        audit_at = len(start['battleAudit'])
        old_hp = int(health.get_attribute('data-hp'))
        maximum = int(health.get_attribute('data-max'))
        assert (old_hp, amount, maximum) == (6, 2, 8)
        qa.hold_movement_reply(page, 34, done.click, before=[56])
        try:
            assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 56
            pending = qa.read_movement_trace(page)
            assert [row[0] for row in pending['battleAudit'][audit_at:] if row[0] in (55, 56, 110)] == tracked[:-2]
            evidence['illustratedFrame'] = page.wait_for_function("""() => {
              const img = document.querySelector('.quest-battle-feat[data-activated-skill-id="31"][data-side="player"] img');
              if (!img || img.hidden || !img.complete || !img.naturalWidth) return false;
              const match = new URL(img.src).pathname.match(/blood-blessing-([0-9]+)[.]png$/);
              return match && +match[1] >= 12 && +match[1] <= 26 && {file: match[0], at: performance.now()};
            }""", timeout=qa.TIMEOUT).json_value()
            expect(battle.locator('#quest-battle-dice-roll')).to_have_count(0)
            expect(effect).to_have_count(0)
            expect(health).to_have_text(f'{old_hp}/{maximum}')
            evidence['cutIn'] = snapshot(page, stage, directory, '06-combat-blood-blessing-original-cut-in')
            evidence['cue'] = confirm_feat_sound(page, qa.read_movement_trace(page), 31)
        finally:
            defer_battle_frames(page, 77)

        try:
            page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 77', timeout=qa.TIMEOUT)
            pending = qa.read_movement_trace(page)
            before_heal = pending['replies'][replies_at:]
            assert [row[0] for row in pending['battleAudit'][audit_at:] if row[0] in (55, 56, 110)] == tracked[:-1]
            assert [row[2:] for row in before_heal if row[0] == 56] == [expected_dice]
            assert not any(row[0] == 77 for row in before_heal)
            expect(battle.locator('#quest-battle-dice-roll[data-state="rolling"]')).to_be_visible(timeout=qa.TIMEOUT)
            expect(effect).to_have_count(0)
            expect(heal_record).to_have_count(0)
            expect(health).to_have_text(f'{old_hp}/{maximum}')
            evidence['pending'] = snapshot(page, stage, directory, '07-combat-roll-before-original-sc77')
        finally:
            release_battle_frames(page)

        comparison = battle.locator('#quest-battle-dice-symbols img:visible').first
        expect(comparison).to_be_visible(timeout=qa.TIMEOUT)
        trace = qa.read_movement_trace(page)
        (receipt,) = [row for row in trace['battleAudit'][audit_at:] if row[:-1] == [77, 4, 1, amount]]
        expect(effect).to_have_count(0)
        expect(health).to_have_text(f'{old_hp}/{maximum}')
        evidence['comparison'] = snapshot(page, stage, directory, '08-combat-comparison-after-original-sc77')
        page.wait_for_function('() => window.qaBattleHeal.frames.some(frame => frame.opaque >= 350)', timeout=qa.TIMEOUT)
        expect(heal_record).to_have_count(1)
        expect(heal_record).to_have_attribute('data-healing', str(amount))
        expect(health).to_have_text(f'{old_hp + amount}/{maximum}')
        evidence['healed'] = snapshot(page, stage, directory, '09-combat-particles-after-original-comparison')
        expect(battle).to_have_attribute('data-exchange-index', '2', timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-exchange-phase', 'attack', timeout=qa.TIMEOUT)
        expect(done).to_be_enabled()
        expect(effect).to_have_count(0, timeout=qa.TIMEOUT)
        evidence['nextAttack'] = snapshot(page, stage, directory, '10-combat-after-heal-next-original-attack')

        trace = qa.read_movement_trace(page)
        audit = trace['battleAudit'][audit_at:]
        assert [row[0] for row in audit if row[0] in (55, 56, 77, 110)] == tracked
        (feat,) = [row for row in audit if row[:-1] == [110, 7, 1, 31]]
        assert [row[0] for row in trace['sent'][len(start['sent']):] if row[0] >= 22] == [34]
        assert any(row == [51, 3, 1] for row in trace['replies'][replies_at:])
        motion = page.evaluate('window.qaBattleHeal')
        check_heal_motion(motion, receipt, before=old_hp, after=old_hp + amount, amount=amount)
        visible_comparison = [row for row in motion['order'] if row['comparison']]
        visible_roll = [row for row in motion['order'] if row['dice']]
        cut_in = [row for row in motion['order'] if row['feat'] == '31']
        mounted = motion['mounts'][0]['at']
        assert feat[-1] <= cut_in[0]['at'] <= visible_roll[0]['at'] <= visible_comparison[0]['at'], motion
        assert feat[-1] <= evidence['cue']['at'] <= evidence['illustratedFrame']['at'] <= visible_roll[0]['at'], evidence
        assert receipt[-1] < mounted, (receipt, mounted)
        assert visible_comparison[-1]['at'] < mounted, motion
        assert all(row['hp'] == str(old_hp) for row in visible_roll + visible_comparison), motion
        evidence.update(receipt=receipt, feat=feat, audit=audit, expectedDice=expected_dice, motion=motion)
        return True

    play_q817_rounds(page, battle, source, submit=submit)
    assert 'motion' in evidence, evidence
    return evidence


def observe_event_card_use(page):
    page.evaluate("""() => {
      const evidence = window.qaEventCardUse = {cards: [], sounds: []};
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (...args) {
        const playing = play.apply(this, args);
        if (this.src.endsWith('/sound/se/ulse11.mp3')) {
          const cue = {at: performance.now(), played: null};
          evidence.sounds.push(cue);
          void playing.then(() => { cue.played = true; }, () => { cue.played = false; });
        }
        return playing;
      };
      const board = document.getElementById('quest-map-battle');
      const observer = new MutationObserver(() => {
        for (const card of board.querySelectorAll('#quest-battle-hand-discards [data-card-use-sequence][data-sweep="discard"]')) {
          const sequence = Number(card.dataset.cardUseSequence);
          if (evidence.cards.some(entry => entry.sequence === sequence)) continue;
          evidence.cards.push({at: performance.now(), card: Number(card.dataset.cardId), sequence, inert: card.parentElement.inert});
        }
      });
      observer.observe(board, {childList: true, subtree: true, attributes: true, attributeFilter: ['data-card-use-sequence', 'data-sweep']});
    }""")


def check_event_heal(page, stage, battle, directory, source):
    assert source['slot'] == 1 and source['landId'] == 201 and source['equippedEventCard'] == 37
    (old_hp,), (foe_hp,) = source['hp']
    (final_hp,), (foe_final_hp,) = source['afterHp']
    maximum = old_hp + source['playerDamage'][0]
    assert source['played'] == [943] and foe_final_hp == foe_hp == 1
    heals = [row['fields'] for row in source['replies'] if row['opcode'] == 77]
    assert heals == ([] if old_hp == maximum else [[True, 1]]), heals
    full = not heals
    healed_hp = old_hp + int(not full)
    (direction,) = [row['fields'][0] for row in source['commands'] if row['opcode'] == 23]
    (placement,) = [row for row in source['commands'] if row['opcode'] in (24, 30) and row['fields'][0] == 943]
    place_opcode = placement['opcode']
    in_move = place_opcode == 24
    _, hand_index, face = placement['fields']
    assert face
    table_ack = 61 if in_move else 65
    expected_add = [table_ack, 8, 1, hand_index if in_move else 0, 943]
    expected_send = [place_opcode, 943, hand_index if in_move else 0, 1]
    (authored_move,) = [row['fields'][:2] for row in source['replies'] if row['opcode'] == 48]
    (authored_dice,) = [row['fields'] for row in source['replies'] if row['opcode'] == 56]
    (authored_damage,) = [row['fields'] for row in source['replies'] if row['opcode'] == 73]
    (authored_attack,) = [row['fields'][2] for row in source['replies'] if row['opcode'] == 52]
    expected_dice = [int(authored_dice[0]), *[list(map(int, values.split(','))) for values in authored_dice[1:]]]
    assert not authored_move[0] and authored_damage[0] and final_hp == healed_hp - authored_damage[1]

    health = battle.locator('#quest-battle-player-hp')
    hand_card = battle.locator(f'{HAND} [data-card-id="943"]')
    primary = hand_card.locator('.quest-battle-card-primary')
    rotate = hand_card.locator('.quest-battle-card-rotate')
    player_table = battle.locator('#quest-battle-player-table')
    table_card = player_table.locator('[data-card-id="943"]')
    opponent = battle.locator(TABLE)
    effect = battle.locator('.quest-battle-heal-effect')
    reveal = battle.locator('#quest-battle-exchange[data-reveal-stage="final"]')
    heal_record = battle.locator('ol[id^="quest-battle-heal-events"] li[data-player="true"][data-healing="1"]')
    move_done = battle.locator('button[data-move-command="done"]')
    combat_done = battle.locator('button[data-combat-command="done"]')
    first_done = move_done if in_move else combat_done
    phase = 'data-phase' if in_move else 'data-exchange-phase'
    expected_phase = 'move' if in_move else 'defense'
    expect(health).to_have_text(f'{old_hp}/{maximum}')
    expect(hand_card).to_have_attribute('data-kind', 'event')
    expect(hand_card).to_have_attribute('data-up', 'true')
    # The source defaults to Stay and accepts an event placement without a previous direction click.
    expect(primary).to_be_enabled()
    trace = select_battle_movement(page, battle, direction, [])
    move_sent_at = len(trace['sent'])
    move_reply_at = len(trace['replies'])
    expect(primary).to_be_enabled()

    def finish_move(hp):
        move_done.click()
        expect(battle).to_have_attribute('data-move-result', 'settled', timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-exchange-index', '1')
        expect(battle).to_have_attribute('data-exchange-phase', 'defense', timeout=qa.TIMEOUT)
        expect(combat_done).to_be_enabled()
        movement = qa.read_movement_trace(page)
        (move,) = [packet for packet in movement['replies'][move_reply_at:] if packet[0] == 48]
        assert move[2:4] == authored_move and not move[4], move
        expected_moves = [23, 32, 32, 24, 26] if in_move else [23, 26]
        assert [row[0] for row in movement['sent'][move_sent_at:] if row[0] >= 22] == expected_moves
        expect(health).to_have_text(f'{hp}/{maximum}')
        expect_covered(opponent)
        expect(opponent.locator(FOE_DROPPED)).to_have_count(len(authored_attack.split(',')))

    if not in_move:
        finish_move(old_hp)
    expect_covered(opponent)

    # The original hand can turn the card over before placing it. Restore its stock seed face.
    for up in (False, True):
        offset = len(qa.read_movement_trace(page)['replies'])
        expect(rotate).to_be_enabled()
        rotate.press('Enter')
        expect(hand_card).to_have_attribute('data-up', str(up).lower())
        assert [63, 10, 1, 0, hand_index, 943, int(up)] in qa.read_movement_trace(page)['replies'][offset:]
        expect(health).to_have_text(f'{old_hp}/{maximum}')
        expect(effect).to_have_count(0)

    observe_battle_heal(page, combat=True)
    observe_event_card_use(page)
    before = qa.read_movement_trace(page)
    reply_offset = len(before['replies'])
    audit_offset = len(before['battleAudit'])
    first_held = 84 if full else 77
    qa.hold_movement_reply(page, place_opcode, lambda: primary.click(position={'x': 27, 'y': 18}), before=[first_held])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == first_held
        trace = qa.read_movement_trace(page)
        assert [row for row in trace['replies'][reply_offset:] if row[0] in (55, 77, 84) or row[:3] == [table_ack, 8, 1]] == [
            expected_add,
        ]
        expect(table_card).to_have_count(1)
        expect(table_card.locator('.quest-battle-card-primary')).to_be_disabled()
        expect(table_card.locator('.quest-battle-card-rotate')).to_be_hidden()
        expect(hand_card).to_have_count(0)
        expect(health).to_have_text(f'{old_hp}/{maximum}')
        expect(effect).to_have_count(0)
        expect(heal_record).to_have_count(0)
        expect(reveal).to_have_count(0)
        expect_covered(opponent)
        placed = snapshot(page, stage, directory, f'06-event-heal-placed-before-original-sc{first_held}')
    finally:
        if full:
            qa.release_movement_reply(page)
        else:
            defer_battle_frames(page, 84)

    early_heal = None
    if not full:
        try:
            page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 84', timeout=qa.TIMEOUT)
            expect(battle).to_have_attribute(phase, expected_phase)
            expect(first_done).to_be_enabled()
            if not in_move:
                expect(heal_record).to_have_count(1)
            expect(reveal).to_have_count(0)
            expect(health).to_have_text(f'{healed_hp}/{maximum}', timeout=qa.TIMEOUT)
            expect_covered(opponent)
            assert page.evaluate('window.qaEventCardUse') == {'cards': [], 'sounds': []}
            page.wait_for_function('() => window.qaBattleHeal.frames.some(frame => frame.opaque >= 350)', timeout=qa.TIMEOUT)
            early_heal = snapshot(page, stage, directory, '07-event-heal-before-original-sc84-and-sc55')
        finally:
            release_battle_frames(page)

    expect(table_card).to_have_count(0)
    expect(hand_card).to_have_count(0)
    expect(first_done).to_be_enabled()
    expect(effect).to_have_count(0, timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute(phase, expected_phase)
    expect(reveal).to_have_count(0)
    expect_covered(opponent)
    expect(health).to_have_text(f'{healed_hp}/{maximum}')
    before_ok = snapshot(page, stage, directory, '08-event-heal-consumed-before-own-ok')
    trace = qa.read_movement_trace(page)
    audit = trace['battleAudit'][audit_offset:]
    heal_receipts = [row for row in audit if row[0] == 77]
    (consumed,) = [row for row in audit if row[:-1] == [84, 7, 1, 943]]
    page.wait_for_function('() => window.qaEventCardUse.sounds.some(cue => cue.played)', timeout=qa.TIMEOUT)
    use = page.evaluate('window.qaEventCardUse')
    (flight,), (cue,) = use['cards'], use['sounds']
    assert flight['card'] == 943 and flight['inert'] and cue['played']
    assert consumed[-1] <= min(flight['at'], cue['at']), (consumed, use)
    assert [row[0] for row in trace['sent'][len(before['sent']):] if row[0] >= 22] == [place_opcode]
    category = 'movement' if in_move else 'combat'
    assert trace[category][len(before[category]):] == [expected_send], trace[category]
    motion = page.evaluate('window.qaBattleHeal')
    receipt = None
    if full:
        assert not heal_receipts and not motion['mounts'] and not motion['frames'], (audit, motion)
        assert [entry['hp'] for entry in motion['health']] == [str(maximum)], motion
    else:
        (receipt,) = heal_receipts
        assert receipt[:-1] == [77, 4, 1, 1] and receipt[-1] <= consumed[-1]
        check_heal_motion(motion, receipt, before=old_hp, after=healed_hp, amount=1)

    if in_move:
        finish_move(healed_hp)
    combat_done.click()
    expect(reveal).to_have_count(1, timeout=qa.TIMEOUT)
    expect(battle.locator('#quest-battle-dice-symbols img:visible').first).to_be_visible(timeout=qa.TIMEOUT)
    expect(health).to_have_text(f'{healed_hp}/{maximum}')
    comparison = snapshot(page, stage, directory, '09-event-heal-comparison-after-own-ok')
    expect(battle).to_have_attribute('data-exchange-index', '2', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-exchange-phase', 'attack', timeout=qa.TIMEOUT)
    expect(combat_done).to_be_enabled()
    expect(health).to_have_text(f'{final_hp}/{maximum}')
    expect(heal_record).to_have_count(int(not full and not in_move))
    expect(table_card).to_have_count(0)
    expect(hand_card).to_have_count(0)
    trace = qa.read_movement_trace(page)
    tail = trace['replies'][reply_offset:]
    expected_tail = [table_ack, *([] if full else [77]), 84, *([48] if in_move else []), 55, 56, 73]
    assert [row[0] for row in tail if row[0] in (48, 55, 56, 73, 77, 84) or row[:3] == [table_ack, 8, 1]] == expected_tail
    (dice,) = [row for row in tail if row[0] == 56]
    (damage,) = [row for row in tail if row[0] == 73]
    assert dice[2:] == expected_dice and damage[2:] == [int(value) for value in authored_damage], (dice, damage)
    expected_sent = [place_opcode, *([26] if in_move else []), 34]
    assert [row[0] for row in trace['sent'][len(before['sent']):] if row[0] >= 22] == expected_sent
    assert page.evaluate('window.qaBattleHeal.mounts.length') == int(not full)
    assert page.evaluate('window.qaEventCardUse') == use
    next_attack = snapshot(page, stage, directory, '10-event-heal-original-damage-and-next-attack')
    return {'receipt': receipt, 'consumed': consumed, 'placed': placed, 'earlyHeal': early_heal, 'beforeOk': before_ok,
            'comparison': comparison, 'damage': damage, 'dice': dice, 'nextAttack': next_attack, 'motion': motion, 'use': use}


def observe_chance_draw(page, card_ids):
    page.evaluate("""ids => {
      const stage = document.getElementById('quest-map-battle');
      const wanted = new Set(ids);
      const evidence = window.qaChanceDraw = {cards: {}, stock: [], finished: false};
      function frame() {
        if (!stage.isConnected || evidence.finished) return;
        const at = performance.now();
        const origin = stage.getBoundingClientRect();
        const count = Number(stage.querySelector('#quest-battle-deck-stock').dataset.count);
        if (Number.isInteger(count) && count !== evidence.stock.at(-1)?.count) evidence.stock.push({at, count});
        for (const card of stage.querySelectorAll('#quest-battle-player-hand .quest-battle-hand-card')) {
          const id = Number(card.dataset.cardId);
          if (!wanted.has(id)) continue;
          const box = card.getBoundingClientRect();
          const x = Math.round(box.x + box.width / 2 - origin.x);
          const y = Math.round(box.y + box.height / 2 - origin.y);
          const opacity = Number(getComputedStyle(card).opacity);
          const track = evidence.cards[id] ??= [];
          const last = track.at(-1);
          if (last?.x !== x || last?.y !== y || last?.opacity !== opacity) track.push({at, x, y, opacity});
        }
        requestAnimationFrame(frame);
      }
      frame();
    }""", card_ids)


def check_event_chance(page, stage, battle, directory, source, chance, opening):
    turn, physical = chance['turn'], chance['physicalId']
    assert turn == 1 and physical == 925, chance
    assert (source['slot'], source['landId'], source['stage'], source['enemy']) == (1, 201, 11, 201), source
    assert source['hp'] == [[10], [1]], source
    placement_at, placement_command = next((index, row) for index, row in enumerate(source['commands'])
                                           if row['opcode'] in (24, 28, 30) and row['fields'][0] == physical)
    place_command = placement_command['opcode']
    phase = {24: 'move', 28: 'attack', 30: 'defense'}[place_command]
    assert chance.get('phase', phase) == phase, chance
    in_move = phase == 'move'
    zone = 'movement' if in_move else 'combat'
    add_ack = 61 if in_move else 65
    expected_packets = chance['transport']
    assert [row['opcode'] for row in expected_packets] == [add_ack, 84, 102], expected_packets
    player, ids, mask, amount = chance['draw']['fields']
    new_ids = [int(card) for card in ids.split(',')]
    assert player and amount == len(new_ids) == 5 and len(set(new_ids)) == amount, chance['draw']
    draws = [[card, bool(mask & (1 << index)), 'action'] for index, card in enumerate(new_ids)]
    initial = [[row['id'], row['up'], 'event' if row['event'] else 'action']
               for row in expected_packets[0]['duelSnapshot'][0]['hand']]
    remaining = [row for row in initial if row[0] != physical]
    opened = [*remaining, *draws]
    if in_move:
        assert opening['hand'] == [*remaining, [physical, True, 'event']]
    assert not {row[0] for row in remaining}.intersection(new_ids)
    assert opened == [[row['id'], row['up'], 'event' if row['event'] else 'action']
                     for row in chance['draw']['duelSnapshot'][0]['hand']]
    opening_ids, _, original_enemy_draws = next(row['fields'] for row in source['replies'] if row['opcode'] == 44)
    original_stock = opening['deckStart'][0] - len(opening_ids.split(',')) - original_enemy_draws
    assert original_stock == 42
    initial_foe = chance['draw']['duelSnapshot'][1]['handSize']
    hp = chance['draw']['duelSnapshot'][0]['hp'][0]

    cards = battle.locator(f'{HAND} .quest-battle-hand-card')
    chance_card = battle.locator(f'{HAND} [data-card-id="{physical}"]')
    own_table = battle.locator('#quest-battle-player-table')
    placed = own_table.locator(f'[data-card-id="{physical}"]')
    spent = battle.locator(f'#quest-battle-hand-discards [data-card-id="{physical}"]')
    foe_hand, foe_table = (battle.locator(selector) for selector in ('#quest-battle-opponent-hand', TABLE))
    stock = battle.locator('#quest-battle-deck-stock')
    stock_label = battle.locator('#quest-battle-deck-count')
    health = battle.locator('#quest-battle-player-hp')
    move_done = battle.locator('button[data-move-command="done"]')
    done = move_done if in_move else battle.locator('button[data-combat-command="done"]')
    phase_attribute = 'data-phase' if in_move else 'data-exchange-phase'
    reveal = battle.locator('#quest-battle-exchange[data-reveal-stage="final"]')

    def check_stock(count):
        expect(stock).to_have_attribute('data-count', str(count))
        expect(stock_label).to_have_text(str(count))

    def check_hidden_foe():
        if in_move:
            qa.check_opponent_backs(page, initial_foe, since=ready_at)
        else:
            expect(foe_hand.locator('canvas[aria-hidden="true"]')).to_have_count(initial_foe)
            expect(foe_table.locator(FOE_DROPPED)).to_have_count(initial_foe_table)
            expect(reveal).to_have_count(0)
        expect_covered(foe_hand)
        expect_covered(foe_table)

    def check_same_card(locator, index):
        assert locator.evaluate('(card, index) => card === window.qaChanceOpening[index]', index)

    def check_no_draw():
        qa.check_dealt_cards(cards, remaining)
        check_stock(original_stock)
        assert not page.evaluate('Object.keys(window.qaChanceDraw.cards).length')
        expect(health).to_have_text(f'{hp}/10')
        expect(battle).to_have_attribute(phase_attribute, phase)
        if not in_move:
            expect(done).to_be_disabled()
        check_hidden_foe()

    if in_move:
        (direction,) = [row['fields'][0] for row in source['commands'] if row['opcode'] == 23]
        select_battle_movement(page, battle, direction, [])
    else:
        play_q817_rounds(page, battle, {'commands': source['commands'][:placement_at], 'replies': source['replies']})
        expect(battle).to_have_attribute(phase_attribute, phase, timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-exchange-index', str(chance['exchange']))
    initial_foe_table = foe_table.locator('.quest-battle-dealt-back').count()
    if not in_move:
        original_foe_table = chance['role']['duelSnapshot'][1]['battleTable']
        expect(foe_table.locator(FOE_DROPPED)).to_have_count(len(original_foe_table))
        initial_foe_table = len(original_foe_table)
    before = qa.read_movement_trace(page)
    ready_at = max(index for index, row in enumerate(before['replies']) if row[0] == 46) + 1
    _, source_index, up = placement_command['fields']
    hand_index = cards.evaluate_all('(cards, id) => cards.findIndex(card => Number(card.dataset.cardId) === id)', physical)
    assert up and (place_command == 30 or hand_index == source_index), placement_command
    expected_placement = [place_command, physical, 0 if place_command == 30 else source_index, 1]
    cards.evaluate_all('nodes => { window.qaChanceOpening = nodes; }')
    observe_event_card_use(page)
    observe_chance_draw(page, new_ids)
    primary = chance_card.locator('.quest-battle-card-primary')
    expect(primary).to_be_enabled()
    qa.hold_movement_reply(page, place_command, lambda: primary.click(position={'x': 27, 'y': 18}), before=[84])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 84
        expect(chance_card).to_have_count(0)
        expect(own_table.locator('[data-card-id]')).to_have_count(1)
        expect(placed).to_be_visible()
        expect(placed).to_have_attribute('data-up', str(up).lower())
        check_same_card(placed, hand_index)
        assert page.evaluate('window.qaEventCardUse') == {'cards': [], 'sounds': []}
        check_no_draw()
        before_use = snapshot(page, stage, directory, '07-chance-placed-before-original-sc84')
    finally:
        defer_battle_frames(page, 102)

    try:
        page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 102', timeout=qa.TIMEOUT)
        expect(own_table.locator('[data-card-id]')).to_have_count(0)
        expect(spent).to_have_count(0, timeout=qa.TIMEOUT)
        page.wait_for_function('() => window.qaEventCardUse.sounds.some(cue => cue.played)', timeout=qa.TIMEOUT)
        use = page.evaluate('window.qaEventCardUse')
        assert len(use['sounds']) == len(use['cards']) == 1 and use['cards'][0]['card'] == physical and use['cards'][0]['inert'], use
        check_no_draw()
        trace = qa.read_movement_trace(page)
        assert not any(row[0] == 102 for row in trace['battleAudit'])
        assert [row[:2] for row in trace['battleAudit'][len(before['battleAudit']):] if row[0] in (84, 102)] == [[84, 7]]
        before_draw = snapshot(page, stage, directory, '08-chance-consumed-before-original-sc102')
    finally:
        release_battle_frames(page)

    expect(cards).to_have_count(len(opened), timeout=qa.TIMEOUT)
    qa.check_dealt_cards(cards, opened)
    fan = check_hand_fan(page, 'player', len(opened))
    check_stock(original_stock - amount)
    check_hidden_foe()
    assert cards.evaluate_all('(cards, count) => cards.slice(0, count).every((card, index) => card === window.qaChanceOpening[index])', len(remaining))
    expect(done).to_be_enabled()
    motion = page.evaluate('() => { window.qaChanceDraw.finished = true; return window.qaChanceDraw; }')
    trace = qa.read_movement_trace(page)
    assert trace[zone][len(before[zone]):] == [expected_placement], trace[zone]
    (added,) = [row for row in trace['replies'][len(before['replies']):] if row[:3] == [add_ack, 8, 1]]
    assert added == [add_ack, 8, *expected_packets[0]['fields']], added
    audit = [row for row in trace['battleAudit'][len(before['battleAudit']):] if row[0] in (84, 102)]
    assert [row[:-1] for row in audit] == [[row['opcode'], len(row['bodyHex']) // 2, *row['fields']] for row in expected_packets[1:]], audit
    assert [row['count'] for row in motion['stock']] == list(range(original_stock, original_stock - amount - 1, -1)), motion['stock']
    assert audit[0][-1] <= min(use['cards'][0]['at'], use['sounds'][0]['at']) < audit[1][-1], (audit, use)
    for card in new_ids:
        track = motion['cards'][str(card)]
        assert audit[1][-1] <= track[0]['at'] and track[-1]['y'] == 512, track
        assert any(frame['x'] < 150 and frame['y'] < 230 for frame in track), track
        assert any(0 < frame['opacity'] and 105 < frame['y'] < 490 and frame['x'] > 40 for frame in track), track
    delivered = snapshot(page, stage, directory, '09-chance-five-cards-after-deck-flights')
    result = {'phase': phase, 'placed': before_use, 'consumed': before_draw, 'delivered': delivered,
              'deckFlight': motion, 'hand': opened, 'fan': fan, 'use': use, 'replies': [added, *audit]}

    if not in_move:
        expect(battle).to_have_attribute('data-extra-deal-state', 'settled')
        expect(battle).to_have_attribute('data-extra-deal-exchange-key', f'{turn}:{chance["exchange"]}')
        result['playedDrawnCard'] = check_chance_combat(page, stage, battle, directory, source, chance, draws, trace, place_command)
        assert page.evaluate('window.qaEventCardUse') == use
        final = qa.read_movement_trace(page)
        assert [row for row in final['battleAudit'] if row[0] == 102] == [audit[1]]
        return result

    # Pick the actual new card whose lower face is a movement point, and exercise the same retained peer.
    definitions = qa.action_card_definitions()
    (rotated_id, face, kind), *_ = [item for item in draws if item[1] and definitions[item[0]]['b_type'] == '4']
    index = opened.index([rotated_id, face, kind])
    row = battle.locator(f'{HAND} [data-card-id="{rotated_id}"]')
    tabled = own_table.locator(f'[data-card-id="{rotated_id}"]')
    row.evaluate('node => { window.qaChancePlayed = node; }')
    rotate = row.locator('.quest-battle-card-rotate')
    expect(rotate).to_be_enabled()
    rotate.press('Enter')
    expect(row).to_have_attribute('data-up', 'false')
    expect(row).to_have_attribute('data-face-type', '4')
    row.locator('.quest-battle-card-primary').click(position={'x': 26, 'y': 16})
    expect(tabled).to_have_attribute('data-up', 'false')
    expect(row).to_have_count(0)
    assert tabled.evaluate('node => node === window.qaChancePlayed')
    playable = snapshot(page, stage, directory, '10-chance-drawn-movement-card-placed')
    tabled.locator('.quest-battle-card-primary').click(position={'x': 26, 'y': 16})
    expect(row).to_have_attribute('data-up', 'false')
    expect(tabled).to_have_count(0)
    assert row.evaluate('node => node === window.qaChancePlayed')
    expect(rotate).to_be_enabled()
    rotate.press('Enter')
    expect(row).to_have_attribute('data-up', 'true')
    qa.check_dealt_cards(cards, [*(entry for entry in opened if entry[0] != rotated_id), [rotated_id, face, kind]])
    check_stock(original_stock - amount)
    check_hidden_foe()
    expect(health).to_have_text('10/10')
    expect(move_done).to_be_enabled()
    expect(chance_card).to_have_count(0)
    expect(spent).to_have_count(0)
    final = qa.read_movement_trace(page)
    writes = [[32, rotated_id, 0, index, 0], [24, rotated_id, index, 0], [25, rotated_id, 0],
              [32, rotated_id, 0, len(opened) - 1, 1]]
    receipts = [[63, 10, 1, 0, index, rotated_id, 0], [61, 8, 1, index, rotated_id], [62, 8, 1, 0, rotated_id],
                [63, 10, 1, 0, len(opened) - 1, rotated_id, 1]]
    assert final['movement'][len(trace['movement']):] == writes, final['movement']
    assert [row for row in final['replies'][len(trace['replies']):] if row[0] in (61, 62, 63) and row[2] == 1] == receipts
    actions = [row[0] for row in final['sent'][len(before['sent']):] if row[0] >= 22]
    assert actions == [24, 32, 24, 25, 32], actions
    assert [row for row in final['battleAudit'] if row[0] == 102] == [audit[1]]
    assert page.evaluate('window.qaEventCardUse') == use
    return {**result, 'playedDrawnCard': {'frame': playable, 'writes': writes, 'replies': receipts}}


def check_chance_combat(page, stage, battle, directory, source, chance, draws, before, place_command):
    phase = chance['phase']
    attack = phase == 'attack'
    drawn = chance['combatPlacement']
    card_id, up = drawn['id'], drawn['up']
    assert [card_id, up, 'action'] in draws
    assert (drawn['type'], drawn['points']) == ((1, 2) if attack else (3, 3)), drawn
    command = 33 if attack else 34
    role_commands = [[row['opcode'], *row['fields']] for row in source['commands']
                     if row['turn'] == chance['turn'] and row['opcode'] in (28, 30, 33, 34)]
    expected_place = [place_command, card_id, drawn['wireIndex'], int(up)]
    assert expected_place in role_commands and [command, '', ''] in role_commands

    card = battle.locator(f'{HAND} [data-card-id="{card_id}"]')
    table = battle.locator(f'#quest-battle-player-table [data-card-id="{card_id}"]')
    foe_table = battle.locator(TABLE)
    done = battle.locator('button[data-combat-command="done"]')
    revealed = battle.locator('#quest-battle-exchange[data-reveal-stage="final"]')
    expect(card).to_have_attribute('data-face-type', str(drawn['type']))
    expect(card).to_have_attribute('data-face-value', str(drawn['points']))
    index = battle.locator(f'{HAND} .quest-battle-hand-card').evaluate_all(
        '(cards, id) => cards.findIndex(card => Number(card.dataset.cardId) === id)', card_id)
    assert index == drawn['handIndex']
    card.evaluate('node => { window.qaChancePlayed = node; }')
    card.locator('.quest-battle-card-primary').click(position={'x': 26, 'y': 16})
    expect(table).to_have_attribute('data-up', str(up).lower())
    expect(card).to_have_count(0)
    assert table.evaluate('node => node === window.qaChancePlayed')
    placed = qa.read_movement_trace(page)
    assert placed['combat'][len(before['combat']):] == [expected_place], placed['combat']
    assert [row for row in placed['replies'][len(before['replies']):] if row[:3] == [65, 8, 1]] == [[65, 8, 1, 0, card_id]]
    expect_covered(foe_table)
    expect(revealed).to_have_count(0)
    assert not any(row[0] in (55, 56) for row in placed['replies'][len(before['replies']):])
    playable = snapshot(page, stage, directory, f'10-chance-drawn-card-placed-in-{phase}')

    def unpack_played(ids, orientations):
        return [[int(card), up == 'true'] for card, up in zip(ids.split(',') if ids else [], orientations.split(',') if ids else [], strict=True)]

    expected = chance['points']
    own, own_up, foe, foe_up, own_locked, foe_locked = expected['fields']
    player_faces, foe_faces = unpack_played(own, own_up), unpack_played(foe, foe_up)
    assert player_faces == [[card_id, up]] and foe_faces
    qa.hold_movement_reply(page, command, done.click, before=[55])
    try:
        held = qa.read_movement_trace(page)
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 55
        assert [row[0] for row in held['replies'][len(placed['replies']):] if row[0] in (54, 55, 56)] == [54]
        expect(foe_table.locator(FOE_DROPPED)).to_have_count(len(foe_faces))
        expect_covered(foe_table)
        expect(revealed).to_have_count(0)
        expect(battle.locator('#quest-battle-dice-roll')).to_have_count(0)
        both = snapshot(page, stage, directory, f'11-chance-{phase}-enemy-cards-covered-before-sc55')
    finally:
        qa.release_movement_reply(page)

    expect(revealed).to_have_count(1, timeout=qa.TIMEOUT)
    faces = foe_table.locator('[data-card-id]:visible')
    expect(faces).to_have_count(len(foe_faces))
    assert faces.evaluate_all('cards => cards.map(({dataset}) => [+dataset.cardId, dataset.up === "true"])') == foe_faces
    open_faces = snapshot(page, stage, directory, f'12-chance-{phase}-real-sc55-reveals-cards')
    expect(battle.locator('#quest-battle-dice-roll')).to_be_visible(timeout=qa.TIMEOUT)
    dice_frame = snapshot(page, stage, directory, f'13-chance-{phase}-original-dice-roll')
    resolved = qa.read_movement_trace(page)
    boundary = [row for row in resolved['replies'][len(placed['replies']):] if row[0] in (55, 56)]
    actor, attack_faces, defense_faces = chance['dice']['fields']
    dice = [56, len(chance['dice']['bodyHex']) // 2, int(actor), *[list(map(int, faces.split(','))) for faces in (attack_faces, defense_faces)]]
    assert boundary == [[55, len(expected['bodyHex']) // 2, player_faces, foe_faces, int(own_locked), int(foe_locked)], dice], boundary

    if not attack:
        expect(battle).to_have_attribute('data-exchange-index', '2', timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-exchange-phase', 'attack', timeout=qa.TIMEOUT)
        expect(done).to_be_enabled()
        done.click()
    continuation = chance['continuation']
    expect(battle).to_have_attribute('data-ready-turn', str(continuation['turn']), timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
    expect(battle.locator('#quest-battle-deck-count')).to_have_text(str(continuation['actionStock']))
    expect(battle.locator('#quest-battle-opponent-hp')).to_have_text('1/1')
    expect(battle.locator('#quest-battle-player-hp')).to_have_text(f'{source["afterHp"][0][0]}/10')
    expect_covered(foe_table)
    final = qa.read_movement_trace(page)
    assert final['combat'] == role_commands, final['combat']
    return {'frame': playable, 'beforeReveal': both, 'reveal': open_faces, 'diceFrame': dice_frame, 'dice': dice,
            'replies': boundary, 'turnTwo': snapshot(page, stage, directory, f'14-chance-{phase}-next-turn')}


def check_foe_portrait_recovery(page, stage, battle, directory, state):
    tab = battle.locator('.quest-battle-opponent-tab[data-card-id="1001"]')
    trigger = tab.locator('[data-opponent-trigger]')
    card = tab.locator('#quest-battle-opponent-character')
    portrait = card.locator('canvas.quest-battle-character-card')
    rear = card.locator('.quest-battle-character-review img[src$="/battle-card-art/chara-reverse-plate.png"]')
    done = battle.locator('button[data-combat-command="done"]')
    sent = sent_quest_actions(page)
    initial_failures = list(state['responses'])
    assert initial_failures and set(initial_failures) == {503}, initial_failures
    stage.evaluate("stage => stage.scrollIntoView({block:'start', inline:'start', behavior:'instant'})")
    bounds = battle.bounding_box()
    hover = (bounds['x'] + 110, bounds['y'] + 17)
    away = (bounds['x'] + 205, bounds['y'] + 210)

    def check_private_cards():
        opponent_table = battle.locator(TABLE)
        expect_foe_dropped(opponent_table)
        expect_covered(battle.locator('#quest-battle-opponent-hand'))
        assert not any(packet[0] == 55 for packet in qa.read_movement_trace(page)['replies'])
        assert sent_quest_actions(page) == sent

    expect(trigger).to_be_enabled()
    expect(trigger).to_have_attribute('aria-expanded', 'false')
    expect(tab.locator('[data-reserve-field="name"]')).to_have_text('森林侏儒')
    expect(battle.locator('#quest-battle-opponent-hp')).to_have_text('3/3')
    with page.expect_response(lambda response: response.url == state['endpoint']
                              and response.status == 503, timeout=qa.TIMEOUT):
        page.mouse.move(*hover)
    expect(trigger).to_have_attribute('aria-expanded', 'true')
    expect(card).to_have_attribute('data-card-id', '1001')
    expect(card).to_have_attribute('data-front-art', 'unavailable')
    expect(card).to_have_attribute('data-face', 'back')
    expect(rear).to_be_visible()
    expect(portrait).to_be_hidden()
    check_private_cards()
    failed = snapshot(page, stage, directory, '07-q4-opponent-original-portrait-unavailable')

    page.mouse.move(*away)
    expect(trigger).to_have_attribute('aria-expanded', 'false')
    expect(card).to_have_js_property('inert', True)
    state['recover'] = True
    with page.expect_request(lambda request: request.url == state['endpoint'], timeout=qa.TIMEOUT):
        page.mouse.move(*hover)
    expect(trigger).to_have_attribute('aria-expanded', 'true')
    expect(card).to_have_attribute('data-front-art', 'loading')
    expect(card).to_have_attribute('data-face', 'back')
    expect(rear).to_be_visible()
    check_private_cards()
    assert len(state['held']) == 1, state
    state['held'].pop().continue_()
    expect(card).to_have_attribute('data-front-art', 'ready')
    expect(card).to_have_attribute('data-face', 'front')
    expect(portrait).to_have_attribute('aria-label', '森林侏儒 Lv.1 · HP 3 · ATK 2 · DEF 2')
    expect(portrait).to_be_visible()
    expect(card.locator('.quest-battle-character-flip')).to_be_enabled()
    raster = character_raster(card)
    page.mouse.move(bounds['x'] + 110, bounds['y'] + 170)
    check_private_cards()
    recovered = snapshot(page, stage, directory, '07-q4-opponent-original-portrait-recovered')

    page.mouse.move(*away)
    expect(trigger).to_have_attribute('aria-expanded', 'false')
    expect(card).to_have_js_property('inert', True)
    expect(card).to_be_hidden()
    expect(done).to_be_enabled()
    check_private_cards()
    responses = state['responses']
    assert responses[:len(initial_failures)] == initial_failures and responses.count(503) > len(initial_failures)
    assert responses[-1] == 200, responses
    return {'openingFailureCount': len(initial_failures), 'responses': responses, 'failed': failed,
            'recovered': recovered, 'raster': raster}


def check_enemy_first(page, stage, battle, directory, defense, *, foe_portrait=None):
    opponent = battle.locator(TABLE)
    done = battle.locator('button[data-combat-command="done"]')
    expect(battle).to_have_attribute('data-exchange-phase', 'defense', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-exchange-index', '1')
    expect(battle.locator('#quest-battle-passives')).to_have_count(0)
    expect_covered(opponent)
    revealed = battle.locator('#quest-battle-exchange[data-reveal-stage="final"]')
    expect(revealed).to_have_count(0)
    trace = qa.read_movement_trace(page)
    assert [51, 3, 0] in trace['replies'] and [53, 3, 1] in trace['replies']
    masked = [packet for packet in trace['replies'] if packet[0] == 65 and packet[2:] == [0, 0, 0]]
    assert masked and not any(packet[0] == 55 for packet in trace['replies']), trace['replies']
    backs = page.evaluate('Object.values(window.qaBattleMotion.backs)')
    flights = [samples for samples in backs if len(samples) > 1 and samples[0]['direction'] == 'to-table'
               and samples[0]['position'][1] < samples[-1]['position'][1]
               and all(not sample['identified'] for sample in samples)]
    assert flights, backs
    portrait = check_foe_portrait_recovery(page, stage, battle, directory, foe_portrait) if foe_portrait else None
    inspection = check_opponent_hover(
        page, stage, battle, directory, stats=(1001, '森林侏儒', 3, 2, 2, 1),
        player_hp=6, player_max_hp=7, ready_phase='defense', prefix='07-q4-opponent-during-defense', passive=(),
    )
    expect_covered(opponent)
    expect(revealed).to_have_count(0)
    if defense:
        qa.place_terminal_cards(page, battle, 1, False, reserve_attack=False, choices=[tuple(card) for card in defense])
        expect_covered(opponent)
    before = snapshot(page, stage, directory, '03-and-08-enemy-attack-stays-covered-during-defense')
    qa.hold_movement_reply(page, 34, done.click, before=[55])
    try:
        held = qa.read_movement_trace(page)
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 55
        boundaries = [packet[0] for packet in held['replies'] if 51 <= packet[0] <= 56]
        assert boundaries == [51, 52, 53, 54], boundaries
        submitted = [packet[:-1] for packet in held['battleAudit'] if packet[0] in (68, 69)]
        assert submitted == [[68, 3, 0], [69, 3, 1]], submitted
        expect_covered(opponent)
        expect(revealed).to_have_count(0)
        expect(battle.locator('#quest-battle-attack-dice [data-value]')).to_have_count(0)
        both = snapshot(page, stage, directory, '08-both-roles-closed-awaiting-real-sc55')
        observe_rolling_dice_overlap(page)
        capture = capture_dice_compositor(page)
    finally:
        qa.release_movement_reply(page)
    page.wait_for_function("() => window.qaQuestWire.sockets.at(-1).replies.some(([id]) => id === 55)", timeout=qa.TIMEOUT)
    (reveal,) = [packet for packet in qa.read_movement_trace(page)['replies'] if packet[0] == 55]
    assert len(reveal[3]) == 2 and not reveal[5], reveal
    expect(revealed).to_have_count(1, timeout=qa.TIMEOUT)
    expect(opponent.locator('[data-card-id]').first).to_be_visible(timeout=qa.TIMEOUT)
    # The faces stay only until the sweep, so read them before the slower stage captures.
    faces = opponent.locator('[data-card-id]:visible')
    expect(faces).to_have_count(len(reveal[3]))
    expect(faces.locator('canvas:visible')).to_have_count(len(reveal[3]))
    assert faces.evaluate_all("""rows => rows.map(({dataset}) => [+dataset.cardId, dataset.up === 'true'])""") == reveal[3]
    after = snapshot(page, stage, directory, '08-enemy-faces-after-authoritative-both-ok')
    both_faces = snapshot(page, stage, directory, '08-enemy-both-faces-after-authoritative-reveal')
    roll = battle.locator('#quest-battle-dice-roll')
    expect(roll).to_be_visible(timeout=qa.TIMEOUT)
    expect(battle.locator('#quest-battle-exchange')).to_have_attribute('data-sweep-state', 'settled')
    expect(faces).to_have_count(0)
    animation = page.evaluate('window.qaBattleMotion')
    first_exchange = [sample for sample in animation['stages'] if sample.get('exchangeIndex') == '1']
    moving = next(sample for sample in first_exchange if sample.get('sweep') == 'moving')
    first_roll = next(sample for sample in first_exchange if sample.get('dice'))
    assert not moving['dice'] and moving['at'] < first_roll['at'] and first_roll['sweep'] == 'settled', first_exchange
    sweeps = list(animation['sweeps'].values())
    assert {flight[0]['cardId'] for flight in sweeps} == {card for card, _ in reveal[3]}, sweeps
    for flight in sweeps:
        assert len(flight) > 1 and all(sample['zone'] == 'quest-battle-opponent-table' for sample in flight), flight
        start_x, start_y, width, height = flight[0]['position']
        end_x, end_y, *_ = flight[-1]['position']
        assert start_x > 290 and start_y == 84, flight
        assert abs(end_x + width / 2 - 40) <= 25 and abs(end_y + height / 2 - 105) <= 12, flight
    dice, layering = check_dice_over_character(page, stage, battle, directory, capture)
    hit = check_first_dwarf_hit(page, stage, battle, directory)
    expect(battle).to_have_attribute('data-exchange-index', '2', timeout=qa.TIMEOUT)
    return {'maskedTransfers': masked, 'flights': flights, 'opponentInspection': inspection,
            **({'foePortraitRecovery': portrait} if portrait else {}),
            'before': before, 'closed': both, 'revealed': reveal,
            'submitted': submitted, 'after': after, 'bothFaces': both_faces, 'discardSweep': sweeps, 'movingAt': moving['at'],
            'firstRenderedDiceAt': first_roll['at'], 'rolled': dice, 'diceLayering': layering, 'firstHit': hit}


def observe_rolling_dice_overlap(page):
    page.evaluate("""() => {
      const board = document.querySelector('#quest-map-battle');
      const layers = window.qaDiceLayers = {moving: null, rollingSamples: [], sample};
      function sample(canvas) {
        const card = board.querySelector('#quest-battle-player-character canvas.quest-battle-character-card');
        const stack = card?.closest('.quest-battle-roster');
        if (stack?.parentElement !== board || canvas.parentElement !== board) return null;
        const diceStyle = getComputedStyle(canvas);
        const diceZ = Number(diceStyle.zIndex);
        const cardDepths = Object.fromEntries([...board.children].filter(node =>
          node.matches('.quest-battle-roster, #quest-battle-reserve-tabs, #quest-battle-opponent-tabs'))
          .map(node => [node.id || 'roster', Number(getComputedStyle(node).zIndex)]));
        if (!Object.values(cardDepths).every(depth => diceZ > depth)) return null;
        const diceBox = canvas.getBoundingClientRect();
        const { x, y, width, height } = card.getBoundingClientRect();
        const left = x - diceBox.x, top = y - diceBox.y;
        const gl = canvas.getContext('webgl2');
        const cardPixels = card.getContext('2d').getImageData(0, 0, width, height).data;
        const dicePixels = new Uint8Array(width * height * 4);
        gl.readPixels(left, canvas.height - top - height, width, height, gl.RGBA, gl.UNSIGNED_BYTE, dicePixels);
        const samples = [];
        let overlap = 0;
        for (let py = 1; py < height - 1; py += 3) {
          for (let px = 1; px < width - 1; px += 3) {
            const diceIndex = 4 * ((height - 1 - py) * width + px);
            const cardIndex = 4 * (py * width + px);
            if (dicePixels[diceIndex + 3] !== 255 || cardPixels[cardIndex + 3] !== 255) continue;
            const die = Array.from(dicePixels.subarray(diceIndex, diceIndex + 3));
            const under = Array.from(cardPixels.subarray(cardIndex, cardIndex + 3));
            if (Math.max(...die.map((value, index) => Math.abs(value - under[index]))) < 65) continue;
            overlap++;
            if (samples.length < 64) samples.push({x: left + px, y: top + py, die, under});
          }
        }
        return {state: canvas.dataset.state, diceZ, cardZ: Number(getComputedStyle(stack).zIndex), cardDepths,
          opacity: Number(diceStyle.opacity), pointerEvents: diceStyle.pointerEvents, cardBounds: [left, top, width, height],
          canvasSize: [canvas.width, canvas.height], overlap, samples};
      }
      function collect(at) {
        const canvas = board.querySelector('#quest-battle-dice-roll');
        const recent = layers.rollingSamples.at(-1)?.at ?? 0;
        if (canvas?.dataset.state === 'rolling' && Number(canvas.style.opacity) >= .5 && at - recent >= 35) {
          const proof = sample(canvas);
          if (proof?.overlap >= 24) {
            const frame = {at, ...proof};
            layers.moving ??= frame;
            layers.rollingSamples.push(frame);
            if (layers.rollingSamples.length === 14) return;
          }
        }
        if (board.isConnected && canvas?.dataset.state !== 'settled') requestAnimationFrame(collect);
      }
      requestAnimationFrame(collect);
    }""")


def capture_dice_compositor(page):
    client = page.context.new_cdp_session(page)
    frames = deque(maxlen=90)

    def receive(frame):
        client.send('Page.screencastFrameAck', {'sessionId': frame['sessionId']})
        timestamp = frame['metadata'].get('timestamp')
        if timestamp is not None:
            frames.append((timestamp, frame['data']))

    client.on('Page.screencastFrame', receive)
    client.send('Page.startScreencast', {
        'format': 'jpeg', 'quality': 93, 'maxWidth': 780, 'maxHeight': 680, 'everyNthFrame': 1,
    })
    return client, frames


def check_moving_dice_compositor(page, directory, frames):
    from PIL import Image

    clock, stages, samples = page.evaluate(
        '() => [performance.timeOrigin, window.qaBattleMotion.stages, window.qaDiceLayers.rollingSamples]',
    )
    exchange = [row for row in stages if row['turn'] == '1' and row.get('exchangeIndex') == '1']
    rolling = next(row['at'] for row in exchange if row.get('dice') == 'rolling')
    settled = next(row['at'] for row in exchange if row.get('dice') == 'settled')
    best = None
    best_score = (0, 0)
    for timestamp, payload in frames:
        at = timestamp * 1000 - clock
        if not rolling + 15 <= at <= settled - 15:
            continue
        nearby = [row for row in samples if abs(row['at'] - at) <= 140]
        if not nearby:
            continue
        with Image.open(BytesIO(base64.b64decode(payload))) as image:
            stage_pixels = image.convert('RGB')
        assert stage_pixels.size == (780, 680), stage_pixels.size
        for row in nearby:
            opacity = row['opacity']
            matching = 0
            for pixel in row['samples']:
                visible = stage_pixels.getpixel((pixel['x'], pixel['y']))
                foreground = [round(die * opacity + under * (1 - opacity))
                              for die, under in zip(pixel['die'], pixel['under'], strict=True)]
                dice_difference = max(abs(actual - expected) for actual, expected in zip(visible, foreground, strict=True))
                card_difference = max(abs(actual - under) for actual, under in zip(visible, pixel['under'], strict=True))
                matching += dice_difference <= 24 and dice_difference < card_difference
            score = (matching, -abs(row['at'] - at))
            if score > best_score:
                best_score = score
                best = (stage_pixels, at, row)
    assert best and best_score[0] >= max(12, len(best[2]['samples']) * .35), (best_score, rolling, settled)
    image, captured_at, matched = best
    name = '09-dice-moving-over-player-card.png'
    image.save(directory / name)
    return {'image': name, 'compositorAt': captured_at, 'rollStartAt': rolling, 'settledAt': settled,
            'webGlSampleAt': matched['at'], 'matchingMovingPixels': best_score[0], 'checkedPixels': len(matched['samples'])}


def check_dice_over_character(page, stage, battle, directory, capture):
    from PIL import Image

    roll = battle.locator('#quest-battle-dice-roll')
    client, frames = capture
    try:
        page.wait_for_function("() => document.querySelector('#quest-battle-dice-roll[data-state=\"settled\"]')", timeout=qa.TIMEOUT)
    finally:
        client.send('Page.stopScreencast')
        client.detach()
    moving = page.evaluate('window.qaDiceLayers.moving')
    proof = roll.evaluate('canvas => window.qaDiceLayers.sample(canvas)')
    assert (proof and proof['overlap'] >= 24 and proof['opacity'] == 1 and proof['pointerEvents'] == 'none'
            and proof['canvasSize'] == [780, 680] and proof['cardBounds'] == [0, 440, 168, 240]), proof
    assert (moving and moving['state'] == 'rolling' and moving['pointerEvents'] == 'none'
            and moving['overlap'] >= 24 and moving['samples'] != proof['samples']), (moving, proof)
    name = '09-dice-roll-after-foe-card-discard'
    painted = stage.screenshot(path=directory / (name + '.png'), scale='css', animations='allow')
    with Image.open(BytesIO(painted)) as image:
        visual = image.convert('RGB')
        for sample in proof['samples']:
            sample['visible'] = list(visual.getpixel((sample['x'], sample['y'])))
    matches = sum(all(abs(pixel - die) <= 8 for pixel, die in zip(sample['visible'], sample['die'], strict=True))
                  for sample in proof['samples'])
    assert matches >= len(proof['samples']) * 0.75, (matches, proof)
    proof['compositedMatches'] = matches
    proof['moving'] = moving
    proof['movingCompositor'] = check_moving_dice_compositor(page, directory, frames)
    return {'frame': name, 'sent': sent_quest_actions(page), 'replies': len(qa.read_movement_trace(page)['replies'])}, proof


def check_first_dwarf_hit(page, stage, battle, directory):
    hp = battle.locator('#quest-battle-player-hp')
    comparison = battle.locator('#quest-battle-dice-symbols img:visible').first
    expect(comparison).to_be_visible(timeout=qa.TIMEOUT)
    expect(hp).to_have_text('6/7')
    dice_comparison = snapshot(page, stage, directory, '09-first-hit-still-pending-during-dice-comparison')
    page.wait_for_function("() => window.qaBattleMotion.health.some(sample => sample.attackReady)", timeout=qa.TIMEOUT)
    expect(hp).to_have_text('3/7')
    expect(battle.locator('button[data-combat-command="done"]')).to_be_enabled()
    expect(battle.locator('.quest-battle-damage-number')).to_have_text('3')
    resumed = snapshot(page, stage, directory, '09-next-attack-with-confirmed-hp-and-lingering-damage')

    replies = qa.read_movement_trace(page)['replies']
    first_hit = next(packet for packet in replies if packet[0] == 73)
    assert first_hit == [73, 8, 1, 3, 0], first_hit
    assert next(i for i, packet in enumerate(replies) if packet[0] == 56) < replies.index(first_hit), replies
    timeline = page.evaluate('window.qaBattleMotion.health')
    attacked = next(sample for sample in timeline if sample['hp'] == 3)
    ready = next(sample for sample in timeline if sample['attackReady'])
    before_damage = [sample for sample in timeline if sample['at'] < attacked['at']]
    assert any(sample['dice'] for sample in before_damage) and any(sample['comparison'] for sample in before_damage), timeline
    assert all(sample['hp'] == 6 for sample in before_damage) and not attacked['comparison'], timeline
    assert attacked['exchangeIndex'] == '1' and ready['hp'] == 3 and ready['caption'] == '3', timeline
    # HP.as holds the view queue with SleepThread(1000) at battle speed 1.7 after the gauge: 588 ms.
    assert ready['at'] - attacked['at'] >= 588, timeline
    return {'receipt': first_hit, 'timeline': timeline, 'comparison': dice_comparison, 'nextAttack': resumed}


def wait_for_own_attack(page, battle, defense):
    expect(battle).to_have_attribute('data-exchange-phase', 'defense', timeout=qa.TIMEOUT)
    trace = qa.read_movement_trace(page)
    assert [51, 3, 0] in trace['replies'] and [53, 3, 1] in trace['replies'], trace['replies']
    if defense:
        qa.place_terminal_cards(page, battle, 1, False, reserve_attack=False, choices=[tuple(card) for card in defense])
    battle.locator('button[data-combat-command="done"]').click()
    expect(battle).to_have_attribute('data-exchange-index', '2', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-exchange-phase', 'attack', timeout=qa.TIMEOUT)
    assert [51, 3, 1] in qa.read_movement_trace(page)['replies']


def observe_feat_sound(page, *, associate_skill=False):
    page.evaluate("""associate => {
      const playback = window.qaStarterSkillPlayback = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (...args) {
        const result = play.apply(this, args);
        if (this.src.endsWith('/sound/se/ulse13.mp3')) {
          const cue = {at: performance.now(), played: null};
          if (associate) {
            const latest = [...document.querySelectorAll('.quest-battle-feat[data-activated-skill-id]')].at(-1);
            cue.featId = Number(latest?.dataset.activatedSkillId) || null;
          }
          playback.push(cue);
          void result.then(() => { cue.played = true; }, () => { cue.played = false; });
        }
        return result;
      };
    }""", associate_skill)


def confirm_feat_sound(page, trace, feat):
    page.wait_for_function('() => window.qaStarterSkillPlayback.some(cue => cue.played)', timeout=qa.TIMEOUT)
    cue, = page.evaluate('window.qaStarterSkillPlayback')
    receipt_at = next(packet[-1] for packet in trace['battleAudit'] if packet[:-1] == [110, 7, 1, feat])
    assert cue['played'] and cue['at'] >= receipt_at, (receipt_at, cue)
    return cue


def play_starter_skill(page, stage, battle, directory, plan):
    feat = plan['skillId']
    attack = plan['attacks']
    distance = int(battle.get_attribute('data-distance'))
    expect(battle).to_have_attribute('data-exchange-phase', 'attack', timeout=qa.TIMEOUT)
    skill = battle.locator(f'.quest-battle-skill-name[data-side="player"][data-skill-id="{feat}"]')
    expect(skill).to_have_attribute('data-ready', 'false')
    done = battle.locator('button[data-combat-command="done"]')
    trace = qa.read_movement_trace(page)
    before = len(trace['battleAudit'])
    baseline = sent_quest_actions(page)
    kind = 1 if distance == 1 else 2
    additions, placed = [], []
    for index, (card, up) in enumerate(attack, 1):
        next_actions, next_card = qa.place_terminal_cards(page, battle, kind, True, reserve_attack=False, choices=[(card, up)])
        additions.extend(next_actions)
        placed.extend(next_card)
        expect(skill).to_have_attribute('data-ready', str(index >= plan['qualifiesAfter']).lower())
    assert placed == attack
    limits = [row[:-1] for row in qa.read_movement_trace(page)['battleAudit'][before:] if row[0] in (107, 108, 110)]
    assert limits == [[107, 6, feat]], limits
    points = battle.locator('#quest-battle-player-points')
    if 'attackDice' in plan:
        expect(points).to_have_attribute('data-value', str(plan['attackDice']))
    if plan.get('recheckAvailability'):
        card, face = attack[-1]
        row = battle.locator(f'#quest-battle-player-table [data-card-id="{card}"]')
        row.locator('.quest-battle-card-primary').click(position={'x': 27, 'y': 18})
        expect(row).to_have_count(0)
        expect(skill).to_have_attribute('data-ready', 'false')
        if 'removedPoints' in plan:
            expect(points).to_have_attribute('data-value', str(plan['removedPoints']))
        additions.append([29])
        repush, _ = qa.place_terminal_cards(page, battle, kind, True, reserve_attack=False, choices=[(card, face)])
        additions.extend(repush)
        expect(skill).to_have_attribute('data-ready', 'true')
        if 'attackDice' in plan:
            expect(points).to_have_attribute('data-value', str(plan['attackDice']))
        limits = [row[:-1] for row in qa.read_movement_trace(page)['battleAudit'][before:] if row[0] in (107, 108, 110)]
        assert limits == [[107, 6, feat], [108, 6, feat], [107, 6, feat]], limits
    armed = snapshot(page, stage, directory, '01-starter-skill-authoritative-availability')
    observe_feat_sound(page)
    qa.hold_movement_reply(page, 33, done.click, before=[110])
    try:
        held = qa.read_movement_trace(page)
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 110
        assert not any(row[:-1] == [110, 7, 1, feat] for row in held['battleAudit'])
        width = {32: 12, 28: 11, 29: 10}
        assert sent_quest_actions(page)[len(baseline):] == [[command, width[command]] for command, *_ in additions] + [[33, 9]]
        expect(battle.locator(f'[data-activated-skill-id="{feat}"]')).to_have_count(0)
        assert page.evaluate('window.qaStarterSkillPlayback') == []
        waiting = snapshot(page, stage, directory, '01-skill-awaiting-real-activation')
    finally:
        qa.release_movement_reply(page)
    page.wait_for_function("""id => window.qaQuestWire.sockets.at(-1).battleAudit
      .some(([op, width, player, feat]) => op === 110 && width === 7 && player === 1 && feat === id)""", arg=feat, timeout=qa.TIMEOUT)
    picture = battle.locator(f'.quest-battle-feat[data-activated-skill-id="{feat}"][data-side="player"] img')
    expect(picture).to_be_visible(timeout=qa.TIMEOUT)
    assert picture.evaluate('image => image.complete && image.naturalWidth > 0')
    fired = snapshot(page, stage, directory, '01-real-starter-skill-activation')
    trace = qa.read_movement_trace(page)
    used = [packet[:-1] for packet in trace['battleAudit'] if packet[0] == 110]
    assert used.count([110, 7, 1, feat]) == 1, used
    page.wait_for_function("""index => window.qaQuestWire.sockets.at(-1).replies.slice(index)
      .some(([op]) => op === 56)""", arg=len(held['replies']), timeout=qa.TIMEOUT)
    after = qa.read_movement_trace(page)['replies'][len(held['replies']):]
    dice = next(packet for packet in after if packet[0] == 56)
    if 'attackDice' in plan:
        assert len(dice[3]) == plan['attackDice'], (dice, plan['attackDice'])
    return {'armed': armed, 'waiting': waiting, 'fired': fired, 'receipt': [110, 7, 1, feat],
            'availability': limits, 'cards': placed, 'attackDice': len(dice[3]), 'cue': confirm_feat_sound(page, trace, feat)}


def enter_second_defense(page, battle):
    done = battle.locator('button[data-combat-command="done"]')
    player_table = battle.locator('#quest-battle-player-table')
    expect(battle).to_have_attribute('data-exchange-phase', 'attack', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-exchange-index', '1')
    expect(player_table.locator('[data-card-id]')).to_have_count(0)
    baseline = sent_quest_actions(page)
    done.click()
    expect(battle).to_have_attribute('data-exchange-index', '2', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-exchange-phase', 'defense', timeout=qa.TIMEOUT)
    trace = qa.read_movement_trace(page)
    assert trace['combat'] == [[33, '', '']], trace['combat']
    assert sent_quest_actions(page)[len(baseline):] == [[33, 9]]
    roles = [packet for packet in trace['replies'] if packet[0] in (51, 53)]
    assert roles == [[51, 3, 1], [53, 3, 0], [51, 3, 0], [53, 3, 1]], roles
    first_reveal, = [packet for packet in trace['replies'] if packet[0] == 55]
    assert first_reveal[2] == [], first_reveal
    exchanged = max(index for index, packet in enumerate(trace['replies']) if packet == [51, 3, 0])
    return baseline, trace, exchanged


def play_counter_guard(page, stage, battle, directory):
    done = battle.locator('button[data-combat-command="done"]')
    player_table = battle.locator('#quest-battle-player-table')
    opponent_table = battle.locator(TABLE)
    player_points = battle.locator('#quest-battle-player-points')
    opponent_points = battle.locator('#quest-battle-opponent-points')
    skill = battle.locator('.quest-battle-skill-name[data-side="player"][data-skill-id="100"]')
    activation = battle.locator('.quest-battle-feat[data-side="player"][data-activated-skill-id="100"]')
    final = battle.locator('#quest-battle-exchange[data-reveal-stage="final"]')
    baseline, trace, exchanged = enter_second_defense(page, battle)
    audit_start = len(trace['battleAudit'])
    expect(skill).to_have_attribute('data-ready', 'false')
    actions, cards = [], []
    for card, ready in ((2, 'false'), (32, 'true')):
        commands, placed = qa.place_terminal_cards(page, battle, 3, False, reserve_attack=False, choices=[(card, False)])
        definition = qa.action_card_definitions()[card]
        assert (definition['b_type'], definition['b_value']) == ('3', '1'), definition
        actions.extend(commands)
        cards.extend(placed)
        expect(skill).to_have_attribute('data-ready', ready)
    assert cards == [[2, False], [32, False]], cards
    trace = qa.read_movement_trace(page)
    available = [item[:-1] for item in trace['battleAudit'][audit_start:] if item[0] in (107, 108, 110)]
    assert available == [[107, 6, 100]], available
    assert [packet for packet in trace['replies'][exchanged:] if packet[0] == 65 and packet[2] == 1] == [
        [65, 8, 1, 0, 2], [65, 8, 1, 0, 32],
    ]

    def read_board(replies):
        points = [next(packet for packet in reversed(replies) if packet[0] == 82 and packet[2] == side) for side in (1, 0)]
        assert points[0][3:5] == [[2, 32], 3], points
        expect_foe_dropped(opponent_table)
        expect(final).to_have_count(0)
        assert player_table.locator('[data-card-id]').evaluate_all("""rows =>
          rows.map(({dataset}) => [+dataset.cardId, dataset.up === 'true'])""") == cards
        return points

    observe_feat_sound(page)
    qa.hold_movement_reply(page, 34, done.click, before=[83])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 83
        held_replies = qa.read_movement_trace(page)['replies'][exchanged:]
        assert [packet[0] for packet in held_replies if packet[0] in (54, 55, 56, 83)] == [54], held_replies
        expect(activation).to_have_count(0)
        assert page.evaluate('window.qaStarterSkillPlayback') == []
        expect(done).to_be_disabled()
        preview = read_board(held_replies)
        expect(player_points).to_have_attribute('data-value', str(preview[0][-1]))
        expect(opponent_points).to_have_attribute('data-value', str(preview[1][-1]))
        pending = snapshot(page, stage, directory, '01-counter-guard-before-confirmed-point-rewrite')
    finally:
        defer_battle_frames(page, 55)

    try:
        page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 55', timeout=qa.TIMEOUT)
        trace = qa.read_movement_trace(page)
        point_changes = [item[:-1] for item in trace['battleAudit'][audit_start:] if item[0] in (83, 110)]
        assert len(point_changes) == 2, point_changes
        rewrite, activated = point_changes
        assert rewrite == [83, 7, 1, preview[1][-1]] and rewrite[-1] > 0, (rewrite, preview)
        assert activated == [110, 7, 1, 100], activated
        assert read_board(trace['replies'][exchanged:]) == preview
        expect(player_points).to_have_attribute('data-value', str(rewrite[-1]))
        expect(opponent_points).to_have_attribute('data-value', str(preview[1][-1]))
        confirmed = snapshot(page, stage, directory, '01-counter-guard-points-before-final-reveal')
    finally:
        release_battle_frames(page)

    page.wait_for_function("""start => window.qaQuestWire.sockets.at(-1).replies.slice(start)
      .some(([opcode]) => opcode === 56)""", arg=exchanged, timeout=qa.TIMEOUT)
    expect(final).to_have_count(1, timeout=qa.TIMEOUT)
    fired = activation.locator('img:visible').first
    expect(fired).to_be_visible(timeout=qa.TIMEOUT)
    assert fired.evaluate('image => image.complete && image.naturalWidth > 0')
    cut_in = snapshot(page, stage, directory, '01-counter-guard-original-feat-cut-in')
    trace = qa.read_movement_trace(page)
    combat = [packet for packet in trace['replies'][exchanged:] if packet[0] in (54, 55, 56, 83)][:4]
    assert [packet[0] for packet in combat] == [54, 83, 55, 56], combat
    _, _, reveal, dice = combat
    assert reveal[2] == cards and dice[2] == 0 and len(dice[3]) == len(dice[4]) == rewrite[-1], combat
    definitions = qa.action_card_definitions()
    assert any(definitions[card]['u_type' if up else 'b_type'] == '2' for card, up in reveal[3]), reveal
    assert trace['combat'] == [[33, '', ''], *[command for command in actions if command[0] == 30], [34, '', '']]
    widths = {32: 12, 30: 11}
    assert sent_quest_actions(page)[len(baseline):] == [[33, 9], *[[code, widths[code]] for code, *_ in actions], [34, 9]]
    return {'cards': cards, 'points': preview, 'rewrite': rewrite, 'dice': dice,
            'beforeRewrite': pending, 'beforeReveal': confirmed, 'cutIn': cut_in, 'cue': confirm_feat_sound(page, trace, 100)}


def play_eased_thorn(page, stage, battle, directory):
    done = battle.locator('button[data-combat-command="done"]')
    skill = battle.locator('.quest-battle-skill-name[data-side="player"][data-skill-id="7"]')
    activation = battle.locator('.quest-battle-feat[data-side="player"][data-activated-skill-id="7"]')
    definitions = qa.action_card_definitions()
    baseline, trace, exchanged = enter_second_defense(page, battle)
    audit_start = len(trace['battleAudit'])
    expect(skill).to_have_attribute('data-ready', 'false')
    own_cards = [[2, False], [27, False]]
    sent = [[33, 9]]
    for card, kind, available in ((2, '3', 'false'), (27, '5', 'true')):
        definition = definitions[card]
        assert (definition['b_type'], definition['b_value']) == (kind, '1'), definition
        hand = battle.locator(f'{HAND} .quest-battle-hand-card')
        hand_ids = hand.evaluate_all('cards => cards.map(card => Number(card.dataset.cardId))')
        index = hand_ids.index(card)
        row = hand.and_(battle.locator(f'[data-card-id="{card}"]'))
        expect(row).to_have_attribute('data-up', 'true')
        rotate = row.locator('.quest-battle-card-rotate')
        expect(rotate).to_be_enabled()
        rotate.press('Enter')
        expect(row).to_have_attribute('data-up', 'false')
        assert [63, 10, 1, 0, index, card, 0] in qa.read_movement_trace(page)['replies']
        row.locator('.quest-battle-card-primary').click(position={'x': 27, 'y': 18})
        expect(battle.locator(f'#quest-battle-player-table [data-card-id="{card}"][data-zone="combat"]')).to_have_attribute('data-up', 'false')
        expect(skill).to_have_attribute('data-ready', available)
        sent.extend([[32, 12], [30, 11]])
    trace = qa.read_movement_trace(page)
    available = [row[:-1] for row in trace['battleAudit'][audit_start:] if row[0] in (107, 108, 110)]
    assert available == [[107, 6, 7]], available
    assert [packet for packet in trace['replies'][exchanged:] if packet[0] == 65 and packet[2] == 1] == [
        [65, 8, 1, 0, 2], [65, 8, 1, 0, 27],
    ]
    points = battle.locator('#quest-battle-player-points')
    expect(points).to_have_attribute('data-value', '13')
    ready = snapshot(page, stage, directory, '01-eased-thorn-ready-with-two-one-point-cards')
    observe_feat_sound(page)
    qa.hold_movement_reply(page, 34, done.click, before=[110])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 110
        expect(activation).to_have_count(0)
        expect_covered(battle.locator(TABLE))
        assert page.evaluate('window.qaStarterSkillPlayback') == []
    finally:
        qa.release_movement_reply(page)

    page.wait_for_function("""start => window.qaQuestWire.sockets.at(-1).replies.slice(start)
      .some(([opcode]) => opcode === 56)""", arg=exchanged, timeout=qa.TIMEOUT)
    effect = activation.locator('img:visible').first
    expect(effect).to_be_visible(timeout=qa.TIMEOUT)
    assert effect.evaluate('image => image.complete && image.naturalWidth > 0')
    fired = snapshot(page, stage, directory, '01-real-eased-thorn-activation')
    trace = qa.read_movement_trace(page)
    used = [row[:-1] for row in trace['battleAudit'][audit_start:] if row[0] == 110]
    assert used == [[110, 7, 1, 7]], used
    final, dice = [packet for packet in trace['replies'][exchanged:] if packet[0] in (55, 56)][:2]
    assert final[:1] == [55] and final[2] == own_cards, final
    assert dice[0] == 56 and dice[2] == 0 and len(dice[4]) == 13, dice
    assert trace['combat'] == [[33, '', ''], [30, 2, 0, 0], [30, 27, 0, 0], [34, '', '']], trace['combat']
    assert sent_quest_actions(page)[len(baseline):] == [*sent, [34, 9]]
    advantage = sum(roll > 3 for roll in dice[4]) - sum(roll > 3 for roll in dice[3])
    damage = None
    if dice[3] and advantage > 0:
        page.wait_for_function("""start => window.qaQuestWire.sockets.at(-1).replies.slice(start)
          .some(([opcode, , side]) => opcode === 73 && side === 0)""", arg=exchanged, timeout=qa.TIMEOUT)
        damage = next(packet for packet in qa.read_movement_trace(page)['replies'][exchanged:] if packet[0] == 73 and not packet[2])
        # The Cave Bat has one HP. Original Entrant#damaged clamps the reported delta to available HP.
        assert damage == [73, 8, 0, 1, 0], (damage, dice)
        expect(battle.locator('#quest-battle-opponent-hp')).to_have_attribute('data-hp', '0', timeout=qa.TIMEOUT)
    return {'cards': own_cards, 'ready': ready, 'fired': fired, 'activation': used[0], 'dice': dice,
            'counterDamage': damage, 'cue': confirm_feat_sound(page, trace, 7)}


def check_gregor_feat_slots(page, battle, pair, *, captions=True):
    names = {123: '噴毒', 1264: '創贈麻煩'}
    effects = {123: '中毒', 1264: '對自身造成1點直接傷害'}
    for (side, slot), feat in zip((('player', 3), ('opponent', 0)), pair, strict=True):
        row = battle.locator(f'.quest-battle-skill-name[data-side="{side}"][data-roster-index="0"][data-feat-index="{slot}"]')
        expect(row).to_have_attribute('data-skill-id', str(feat))
        expect(row).to_have_attribute('data-definition-state', 'ready')
        expect(row).to_have_text(names[feat])
        if not captions:
            continue
        row.hover()
        tooltip = battle.locator(f'#quest-battle-skill-detail[data-side="{side}"][data-skill-id="{feat}"]')
        expect(tooltip).to_have_attribute('aria-hidden', 'false')
        expect(tooltip).to_contain_text(effects[feat])
        page.mouse.move(770, 340)
        expect(tooltip).to_have_attribute('aria-hidden', 'true')
    expect(battle.locator('.quest-battle-skill-name[data-side="player"][data-feat-index="2"]')).to_have_text('I Choose You')


def check_gregor_original_reverse(page, stage, battle, directory):
    card = battle.locator('#quest-battle-player-character[data-card-id="635"]')
    flip = card.locator('.quest-battle-character-flip')
    before = sent_quest_actions(page)
    expect(battle.locator('.quest-battle-skill-name[data-side="player"][data-feat-index="3"]')).to_have_text('噴毒')
    expect(card).to_have_attribute('data-face', 'front')
    flip.click(position={'x': 84, 'y': 180})
    expect(card).to_have_attribute('data-face', 'back')
    expect(flip).to_be_enabled()
    canonical = card.locator('.quest-battle-character-feat[data-feat-index="3"][data-feat-id="1264"]')
    expect(canonical).to_have_text('創贈麻煩')
    canonical.click()
    expect(canonical).to_have_attribute('aria-pressed', 'true')
    proof = snapshot(page, stage, directory, '01-q82-borrowed-hud-and-authored-reverse-card')
    flip.press('Enter')
    expect(card).to_have_attribute('data-face', 'front')
    expect(flip).to_be_enabled()
    assert sent_quest_actions(page) == before
    return proof


def place_gregor_cards(page, battle, cards, *, attack):
    hand = battle.locator(f'{HAND} .quest-battle-hand-card')
    commands = []
    for card, up in cards:
        index = hand.evaluate_all('nodes => nodes.map(node => Number(node.dataset.cardId))').index(card)
        row = hand.and_(battle.locator(f'[data-card-id="{card}"]'))
        orientation = str(up).lower()
        if row.get_attribute('data-up') != orientation:
            rotate = row.locator('.quest-battle-card-rotate')
            expect(rotate).to_be_enabled()
            rotate.press('Enter')
            expect(row).to_have_attribute('data-up', orientation)
            assert [63, 10, 1, 0, index, card, int(up)] in qa.read_movement_trace(page)['replies']
        row.locator('.quest-battle-card-primary').click(position={'x': 27, 'y': 18})
        expect(battle.locator(f'#quest-battle-player-table [data-card-id="{card}"][data-zone="combat"]')).to_have_attribute('data-up', orientation)
        commands.append([28 if attack else 30, card, index if attack else 0, int(up)])
    return commands


def gregor_feat_receipts(page):
    return [item[:-1] for item in qa.read_movement_trace(page)['battleAudit'] if item[0] == 109]


def check_gregor_cast_frames(page, exchange_key='1:2'):
    assert page.evaluate("matchMedia('(prefers-reduced-motion: no-preference)').matches")
    manifest = page.request.get(urljoin(page.url, '/source-login/quest-feat-art/index.json'))
    assert manifest.ok
    source = manifest.json()['feats']
    recorded = page.evaluate('window.qaBattleMotion.featFrames')
    assert set(recorded) == {'1262', '1264'}, recorded
    for feat, samples in recorded.items():
        track = source[feat]
        assert track['framesPerSecond'] == 24, track['framesPerSecond']
        expected = [frame['file'] for frame in track['frames'] if frame]
        assert len({sample['file'] for sample in samples}) >= 3, samples
        assert samples[-1]['at'] - samples[0]['at'] >= 300, samples
        assert len({sample['sequence'] for sample in samples}) == 1, samples
        assert all(sample['side'] == 'player' and sample['exchangeKey'] == exchange_key for sample in samples), samples
        last = -1
        for sample in samples:
            last = expected.index(sample['file'], last + 1)
    return recorded


def observe_foe_feat496(page):
    observe_feat_sound(page, associate_skill=True)
    page.evaluate("""() => {
      const motion = window.qaFoeFeat496 = {mounted: null, removed: null, frames: [], hp: [], healthOrder: [], dice: false};
      const gauge = document.getElementById('quest-battle-player-hp');
      const card = document.querySelector('#quest-battle-player-character canvas.quest-battle-character-card');
      function health() {
        // The canvas sets this label only after painting the card art and HP number.
        const displayedCard = card.getAttribute('aria-label')?.match(/ · HP (\\d+) · ATK/)?.[1];
        const displayedGauge = gauge.querySelector('strong')?.textContent;
        if (displayedCard == null || displayedGauge == null) return;
        const pair = [Number(displayedCard), Number(displayedGauge)];
        if (motion.healthOrder.at(-1)?.pair.join() !== pair.join()) {
          motion.healthOrder.push({at: performance.now(), pair});
        }
      }
      const watcher = new MutationObserver(health);
      watcher.observe(card, {attributes: true, attributeFilter: ['aria-label']});
      watcher.observe(gauge, {childList: true, subtree: true, characterData: true});
      health();
      function observe(at) {
        const arena = document.getElementById('quest-map-battle');
        const clip = arena?.querySelector('.quest-battle-feat[data-activated-skill-id="496"][data-side="opponent"]');
        const value = Number(arena?.querySelector('#quest-battle-player-hp')?.dataset.hp);
        if (Number.isFinite(value) && motion.hp.at(-1)?.value !== value) motion.hp.push({at, value});
        motion.dice ||= !!arena?.querySelector('#quest-battle-dice-roll');
        if (clip) {
          motion.mounted ??= at;
          const image = clip.querySelector('img');
          if (image && !image.hidden && image.complete && image.naturalWidth > 0) {
            const file = image.src.split('/').at(-1);
            if (motion.frames.at(-1)?.file !== file) {
              const box = image.getBoundingClientRect();
              const field = arena.getBoundingClientRect();
              motion.frames.push({at, file, bounds: [box.x - field.x, box.y - field.y, box.width, box.height],
                transform: getComputedStyle(image).transform, sequence: clip.dataset.featSequence});
            }
          }
        } else if (motion.mounted !== null) {
          motion.removed ??= at;
        }
        if (motion.removed === null || motion.hp.length < 2) requestAnimationFrame(observe);
        else watcher.disconnect();
      }
      requestAnimationFrame(observe);
    }""")


def check_foe_feat496(page, stage, battle, directory, done, original):
    receipt = [110, 7, 0, 496]
    hp = battle.locator('#quest-battle-player-hp')
    face = battle.locator('#quest-battle-player-character canvas.quest-battle-character-card')
    clip = battle.locator('.quest-battle-feat[data-activated-skill-id="496"][data-side="opponent"]')
    opponent = battle.locator(TABLE)
    baseline = int(hp.get_attribute('data-hp'))
    assert baseline == 13, baseline
    expect(face).to_be_visible()
    expect(face).to_have_attribute('aria-label', re.compile(r' · HP 13 · ATK'))
    target = [73, 8, 1, baseline // 2, 0]
    source = [[row['opcode'], *row['fields']] for row in original['replies'] if row['opcode'] in (110, 73, 79)]
    assert source.count([110, False, 496]) == 1 and source[-2:] == [[110, False, 496], [73, True, baseline // 2, False]], source

    expected = page.request.get(urljoin(page.url, '/source-login/quest-feat-art/index.json'))
    assert expected.ok
    assets = expected.json()
    track = assets['feats']['496']
    assert track['framesPerSecond'] == 24 and assets['otherMirrorX'] == 760, track
    frames = track['frames']
    observe_foe_feat496(page)
    trace = qa.read_movement_trace(page)
    sent = sent_quest_actions(page)
    offset = len(trace['replies'])
    audit = len(trace['battleAudit'])
    qa.hold_movement_reply(page, 34, done.click, before=[110])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 110
        pending_frames = qa.read_movement_trace(page)['replies'][offset:]
        (defence,) = [p for p in pending_frames if p[0] == 54]
        assert defence[2:] == [[], [[50, False], [20, False], [36, True], [40, True]], 0, 0], defence
        assert not any(p[0] in (110, 55, 73, 79) for p in pending_frames)
        expect_covered(opponent)
        expect(clip).to_have_count(0)
        expect(hp).to_have_attribute('data-hp', str(baseline))
        expect(face).to_have_attribute('aria-label', re.compile(r' · HP 13 · ATK'))
        withheld = snapshot(page, stage, directory, '11-q819-defended-before-original-skill-receipt')
    finally:
        defer_battle_frames(page, 55)

    try:
        page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 55', timeout=qa.TIMEOUT)
        accepted = qa.read_movement_trace(page)
        (activation,) = [p for p in accepted['battleAudit'][audit:] if p[0] == 110]
        assert activation[:-1] == receipt, activation
        assert [p for p in accepted['replies'][offset:] if p[0] in (73, 79)] == [target]
        assert not any(p[0] in (55, 56) for p in accepted['replies'][offset:])
        expect_covered(opponent)
        expect(clip).to_have_count(0)
        expect(hp).to_have_attribute('data-hp', str(baseline))
        expect(face).to_have_attribute('aria-label', re.compile(r' · HP 13 · ATK'))
        assert page.evaluate('window.qaStarterSkillPlayback') == []
        pending = snapshot(page, stage, directory, '12-q819-skill-and-half-hit-before-original-sc55')
    finally:
        release_battle_frames(page)

    assert page.evaluate("matchMedia('(prefers-reduced-motion: no-preference)').matches")
    expect(clip.locator('img:visible')).to_be_visible(timeout=qa.TIMEOUT)
    cast = snapshot(page, stage, directory, '13-q819-foe-feat496-original-mirrored-cut-in')
    expect(hp).to_have_attribute('data-hp', str(baseline - target[3]), timeout=qa.TIMEOUT)
    expect(face).to_have_attribute('aria-label', re.compile(r' · HP 7 · ATK'))
    expect(battle.locator('.quest-battle-damage-number')).to_have_text(str(target[3]))
    hit = snapshot(page, stage, directory, '14-q819-original-half-hit-on-player')
    page.wait_for_function("""() => window.qaFoeFeat496.removed !== null &&
      window.qaStarterSkillPlayback.some(cue => cue.played)""", timeout=qa.TIMEOUT)
    motion = page.evaluate('window.qaFoeFeat496')
    (cue,) = page.evaluate('window.qaStarterSkillPlayback')
    assert cue['featId'] == 496 and cue['played'] is True, cue
    trace = qa.read_movement_trace(page)
    (reveal,) = [p for p in trace['battleAudit'][audit:] if p[0] == 55]
    assert activation[-1] < reveal[-1] <= cue['at'], (activation, reveal, cue)
    assert [p[0] for p in trace['battleAudit'][audit:] if p[0] in (110, 73, 55, 56)] == [110, 73, 55, 56]
    (revealed_cards,) = [p for p in trace['replies'][offset:] if p[0] == 55]
    assert revealed_cards[2:] == defence[2:], revealed_cards
    (dice,) = [p for p in trace['replies'][offset:] if p[0] == 56]
    (original_dice,) = [p['fields'] for p in original['replies'] if p['opcode'] == 56]
    assert original_dice == [False, '', '2,3,4,3,0,1,4,1,4'], original_dice
    assert dice[2:] == [0, [], [2, 3, 4, 3, 0, 1, 4, 1, 4]], dice
    assert not motion['dice'], motion
    assert [sample['value'] for sample in motion['hp']] == [baseline, baseline - target[3]], motion
    assert motion['mounted'] <= motion['hp'][-1]['at'] and cue['at'] <= motion['hp'][-1]['at'], motion
    assert [sample['pair'] for sample in motion['healthOrder']] == [[13, 13], [7, 13], [7, 7]], motion
    _, card_hit, gauge_hit = motion['healthOrder']
    assert reveal[-1] <= card_hit['at'] < gauge_hit['at'], motion
    assert abs(motion['removed'] - motion['mounted'] - len(frames) * 1000 / track['framesPerSecond']) < 400, motion
    assert len({sample['file'] for sample in motion['frames']}) >= 3, motion
    last = -1
    for sample in motion['frames']:
        last = next(i for i in range(last + 1, len(frames)) if frames[i] and frames[i]['file'] == sample['file'])
        frame = frames[last]
        expected_bounds = [assets['otherMirrorX'] - frame['x'] - frame['width'], frame['y'], frame['width'], frame['height']]
        assert sample['transform'] == 'matrix(-1, 0, 0, 1, 0, 0)', sample
        assert all(abs(actual - expected) < 1 for actual, expected in zip(sample['bounds'], expected_bounds, strict=True)), sample
    assert sent_quest_actions(page)[len(sent):] == [[34, 9]], sent_quest_actions(page)
    return {'beforeSkill': withheld, 'beforeReveal': pending, 'cutIn': cast, 'damageFrame': hit,
            'skill': activation, 'sealedDefence': reveal, 'damage': target, 'dice': dice, 'cue': cue, 'motion': motion}


def check_gregor_feat_pair(page, stage, battle, directory, turn, expected, prior, interim, settled, *, activated=False, commit=33):
    done = battle.locator('button[data-combat-command="done"]')
    start = gregor_feat_receipts(page)
    exchange_key = f'{turn}:2'
    exchange = battle.locator(f'#quest-battle-exchange[data-exchange-key="{exchange_key}"]')
    if activated:
        # Two feat notices, the cut-ins and the roll take longer than the reply deadline while the second SC109 is held.
        extend_reply_deadline(page)
    qa.hold_movement_reply(page, commit, done.click, before=[109])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 109
        assert gregor_feat_receipts(page) == start
        check_gregor_feat_slots(page, battle, prior, captions=False)
        before = snapshot(page, stage, directory, f'01-q82-turn-{turn}-before-first-feat-receipt')
    finally:
        defer_battle_frames(page, 109, skip=1)
    try:
        page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 109', timeout=qa.TIMEOUT)
        assert gregor_feat_receipts(page) == [*start, expected[0]]
        if activated:
            casts = []
            for feat, name in ((1262, 'i-choose-you'), (1264, 'trouble-craft')):
                cut_in = battle.locator(f'.quest-battle-feat[data-side="player"][data-activated-skill-id="{feat}"] img:visible').first
                expect(cut_in).to_be_visible(timeout=qa.TIMEOUT)
                assert cut_in.evaluate('(image, name) => image.complete && image.naturalWidth > 0 && image.src.includes(name + "-")', name)
                casts.append(snapshot(page, stage, directory, f'01-q82-original-{name}-cut-in'))
        expect(exchange).to_have_attribute('data-presentation', 'settled', timeout=qa.TIMEOUT)
        check_gregor_feat_slots(page, battle, interim)
        assert qa.read_movement_trace(page)['replies'].count([60, 4, 1, 2]) == turn - 1
        half = snapshot(page, stage, directory, f'01-q82-turn-{turn}-one-side-confirmed')
        observed = page.evaluate('window.qaBattleMotion.featSlots')
        first_only = [frame for frame in observed if frame['exchangeKey'] == exchange_key and frame['received'] == len(start) + 1]
        held_label = next(frame for frame in first_only if frame['slots'] == list(interim))
        assert held_label['presentation'] == 'settled', first_only
        assert not held_label['clips'] and not held_label['dice'] and not held_label['comparison'], held_label
        assert all(frame['slots'] == list(prior) for frame in first_only if frame['presentation'] != 'settled'), first_only
        if activated:
            assert held_label['hp'] == [10, 4], held_label
            assert any(frame['presentation'] == 'settling' and (frame['clips'] or frame['dice'] or frame['comparison'])
                       for frame in first_only), first_only
    finally:
        release_battle_frames(page)
    page.wait_for_function("""count => window.qaQuestWire.sockets.at(-1).battleAudit
      .filter(([command]) => command === 109).length === count""", arg=len(start) + 2, timeout=qa.TIMEOUT)
    assert gregor_feat_receipts(page) == [*start, *expected]
    check_gregor_feat_slots(page, battle, settled)
    after = snapshot(page, stage, directory, f'01-q82-turn-{turn}-both-sides-confirmed')
    evidence = {'receipts': expected, 'before': before, 'oneSide': half, 'bothSides': after,
                'firstReceiptPresentation': first_only}
    if activated:
        evidence['activation'], evidence['troubleCraft'] = casts
    return evidence


def play_feat_replacement(page, stage, battle, directory):
    original = (1264, 123)
    changed = (123, 1264)
    replacement = [[109, 19, 1, 0, 3, 123, 14], [109, 19, 0, 0, 0, 1264, 371]]
    restoration = [[109, 19, 0, 0, 0, 123, 14], [109, 19, 1, 0, 3, 1264, 371]]
    done = battle.locator('button[data-combat-command="done"]')
    skill = battle.locator('.quest-battle-skill-name[data-side="player"][data-skill-id="1262"]')
    check_gregor_feat_slots(page, battle, original)
    observe_feat_sound(page, associate_skill=True)
    # Server.commandPush: a log line is written when the commands received before it have played.
    page.evaluate('''() => {
      const order = window.qaLogOrder = [];
      const battle = document.querySelector('#quest-map-battle');
      const log = battle.querySelector('#quest-battle-game-log');
      // One observer, so its records keep the order of the changes.
      const observer = new MutationObserver(records => {
        for (const {target, addedNodes} of records) {
          if (target === log) for (const node of addedNodes) order.push(['line', node.textContent.trim()]);
          else if (target === battle) order.push(['move', battle.dataset.moveResult ?? null]);
          else order.push(['hp', target.id.split('-')[2], Number(target.dataset.hp)]);
        }
      });
      observer.observe(log, {childList: true});
      observer.observe(battle, {attributes: true, attributeFilter: ['data-move-result']});
      for (const side of ['player', 'opponent']) {
        observer.observe(battle.querySelector('#quest-battle-' + side + '-hp'), {attributes: true, attributeFilter: ['data-hp']});
      }
    }''')
    evidence = {'initial': snapshot(page, stage, directory, '01-q82-original-skill-slots')}
    commands = []
    for turn, defense, attack in (
        (1, (), ((9, True), (4, True), (42, True))),
        (2, ((2, False), (457, True)), ()),
        (3, ((458, True),), ()),
    ):
        if turn == 2:
            expect(battle).to_have_attribute('data-ready-turn', '2', timeout=qa.TIMEOUT)
            expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
            evidence['authoredReverse'] = check_gregor_original_reverse(page, stage, battle, directory)
        if turn > 1:
            qa.check_terminal_movement(page, stage, directory, turn, direction=0)
        expect(battle).to_have_attribute('data-turn', str(turn))
        expect(battle).to_have_attribute('data-exchange-index', '1', timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-exchange-phase', 'defense', timeout=qa.TIMEOUT)
        commands.extend(place_gregor_cards(page, battle, defense, attack=False))
        done.click()
        commands.append([34, '', ''])
        expect(battle).to_have_attribute('data-exchange-index', '2', timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-exchange-phase', 'attack', timeout=qa.TIMEOUT)
        commands.extend(place_gregor_cards(page, battle, attack, attack=True))
        if turn == 1:
            expect(skill).to_have_attribute('data-ready', 'true')
            trace = qa.read_movement_trace(page)
            assert [op for op in trace['battleAudit'] if op[:-1] == [107, 6, 1262]]
            evidence['replaced'] = check_gregor_feat_pair(
                page, stage, battle, directory, turn, replacement, original, (123, 123), changed, activated=True)
            trace = qa.read_movement_trace(page)
            used = [item for item in trace['battleAudit'] if item[0] == 110]
            assert [item[:-1] for item in used] == [[110, 7, 1, 1262], [110, 7, 1, 1264]], used
            page.wait_for_function("""() => window.qaStarterSkillPlayback.length >= 2
              && window.qaStarterSkillPlayback.every(cue => cue.played)""", timeout=qa.TIMEOUT)
            cues = page.evaluate('window.qaStarterSkillPlayback')
            assert [cue['featId'] for cue in cues] == [1262, 1264], cues
            assert all(cue['at'] >= item[-1] for cue, item in zip(cues, used, strict=True)), (cues, used)
            evidence['castCues'] = cues
            evidence['castFrames'] = check_gregor_cast_frames(page)
            damage = [packet for packet in trace['replies'] if packet[0] == 73]
            assert damage == [[73, 8, 1, 1, 1], [73, 8, 0, 1, 0]], damage
            expect(battle.locator('#quest-battle-opponent-hp')).to_have_attribute('data-hp', '4', timeout=qa.TIMEOUT)
            evidence['triggerDamage'] = damage
        elif turn == 2:
            done.click()
            expect(battle).to_have_attribute('data-ready-turn', '3', timeout=qa.TIMEOUT)
            assert gregor_feat_receipts(page) == replacement
            check_gregor_feat_slots(page, battle, changed)
            evidence['retained'] = snapshot(page, stage, directory, '01-q82-no-unconfirmed-restore-on-turn-two')
        else:
            evidence['restored'] = check_gregor_feat_pair(
                page, stage, battle, directory, turn, restoration, changed, (123, 123), original)
        commands.append([33, '', ''])
    expect(battle).to_have_attribute('data-ready-turn', '4', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
    expect(battle.locator('#quest-battle-player-hp')).to_have_attribute('data-hp', '8')
    expect(battle.locator('#quest-battle-opponent-hp')).to_have_attribute('data-hp', '2')
    check_gregor_feat_slots(page, battle, original)
    trace = qa.read_movement_trace(page)
    assert gregor_feat_receipts(page) == replacement + restoration
    assert page.evaluate('window.qaStarterSkillPlayback') == evidence['castCues']
    assert trace['combat'] == commands, trace['combat']
    assert [packet for packet in trace['movement'] if packet[0] in (23, 26)] == [[23, 0], [26, '', '']] * 3
    assert [packet[0] for packet in trace['replies'] if packet[0] == 109 or packet == [60, 4, 1, 2]] == [
        109, 109, 60, 60, 109, 109, 60,
    ]
    assert [packet[2] for packet in trace['replies'] if packet[0] == 43] == [1, 2, 3, 4]
    order = page.evaluate('window.qaLogOrder')
    first = order.index(['line', '決定攻擊力 13 點'])
    assert order.index(['hp', 'player', 10]) < first < order.index(['hp', 'opponent', 4]), order
    distances = [index for index, event in enumerate(order) if event[0] == 'line' and event[1].startswith('現在的距離')]
    assert len(distances) >= 2, order
    for index in distances:
        earlier = order[:index]
        turn_start = max(i for i, event in enumerate(earlier) if event[0] == 'line' and event[1].endswith('取得主動權'))
        assert ['move', 'settled'] in earlier[turn_start:], order
    evidence['logOrder'] = order
    evidence['complete'] = snapshot(page, stage, directory, '01-q82-restored-through-real-fourth-draw')
    return evidence


def check_voluntary_change(page, stage, battle, directory, *, turn=1, previous=(0, 635, '11/11', 1262),
                           selected=(1, 21, '7/7', 25), player_attacks=False, split=True, inspect_opponent=False,
                           reserve_side='left', retained_face=None, inspect_choices=None):
    old_index, old_id, old_hp, old_skill = previous
    new_index, new_id, new_hp, new_skill = selected
    chooser = battle.locator('#quest-battle-character-change')
    reserve = chooser.locator(f'#quest-battle-change-{reserve_side}')
    front = battle.locator('#quest-battle-player-character')
    stands = battle.locator('.quest-battle-stand[data-side="player"]')
    health = battle.locator('#quest-battle-player-hp')
    combat_done = battle.locator('button[data-combat-command="done"]')
    options = chooser.locator(f'[data-character-change-card][data-slot="{new_index}"][data-card-id="{new_id}"]')
    expect(chooser).to_have_attribute('data-state', 'open', timeout=qa.TIMEOUT)
    expect(chooser).to_have_attribute('data-turn', str(turn))
    audit = qa.read_movement_trace(page)['battleAudit']
    start = max(index for index, entry in enumerate(audit) if entry[0] == 49)

    def gate_packets():
        return [entry[:-1] for entry in qa.read_movement_trace(page)['battleAudit'][start:] if entry[0] in (49, 72, 50, 51)]

    def before_slot_change():
        expect(front).to_have_attribute('data-card-id', str(old_id))
        expect(front).to_have_attribute('data-roster-index', str(old_index))
        if retained_face:
            expect(front).to_have_attribute('data-face', retained_face)
        expect(stands).to_have_attribute('data-card-id', str(old_id))
        expect(health).to_have_text(old_hp)
        expect(battle.locator(f'.quest-battle-skill-name[data-side="player"][data-skill-id="{old_skill}"]')).to_be_visible()
        expect(battle.locator(f'.quest-battle-skill-name[data-side="player"][data-skill-id="{new_skill}"]')).to_have_count(0)
        expect(combat_done).to_be_hidden()

    def confirmed_slot():
        expect(front).to_have_attribute('data-card-id', str(new_id))
        expect(front).to_have_attribute('data-roster-index', str(new_index))
        if retained_face:
            expect(front).to_have_attribute('data-face', retained_face)
        expect(stands).to_have_attribute('data-card-id', str(new_id))
        expect(stands).to_be_visible()
        expect(health).to_have_text(new_hp)
        expect(battle.locator(
            f'.quest-battle-skill-name[data-side="player"][data-roster-index="{new_index}"][data-skill-id="{new_skill}"]'
        )).to_be_visible()

    expect(options).to_be_visible()
    expect(reserve).to_be_enabled()
    expect(reserve).to_have_attribute('data-slot', str(new_index))
    before_slot_change()
    prefix = '04-q82' if turn == 1 else f'04-q82-turn-{turn}'
    evidence = {'opened': snapshot(page, stage, directory, f'{prefix}-voluntary-character-chooser')}
    if turn == 1:
        evidence['movePortraits'] = page.wait_for_function("""() => {
          const frames = window.qaBattleMotion.chooserMotion.filter(frame => frame.turn === '1' && frame.enabled);
          const entered = frames.find(frame => JSON.stringify(frame.poses) === '[["player",635],["opponent",1008]]');
          const exited = entered && frames.find(frame => frame.identity === entered.identity
            && frame.at > entered.at && !frame.mounted && frame.poses.length === 0);
          return entered && exited && [entered, exited];
        }""", timeout=qa.TIMEOUT).json_value()
        expect(chooser).to_have_attribute('data-state', 'open')
        expect(reserve).to_be_enabled()
        evidence['portraitsExited'] = snapshot(page, stage, directory, '04-q82-chooser-after-move-portraits-exit')
        if inspect_opponent:
            sent = sent_quest_actions(page)
            origin = battle.bounding_box()
            trigger = battle.locator('#quest-battle-opponent-trigger')
            opponent = battle.locator('#quest-battle-opponent-character[data-card-id="1008"]')
            page.mouse.move(origin['x'] + 110, origin['y'] + 17)
            expect(trigger).to_have_attribute('aria-expanded', 'true')
            expect(opponent).to_have_css('opacity', '1')
            page.mouse.move(origin['x'] + 110, origin['y'] + 170)
            match_reserve_bounds(opponent, battle, [0, 0, 168, 240])
            expect(chooser).to_have_attribute('data-state', 'open')
            expect(reserve).to_be_enabled()
            evidence['opponentDuringChoice'] = snapshot(page, stage, directory, '04-q82-opponent-open-during-own-choice')
            page.mouse.move(origin['x'] + 205, origin['y'] + 210)
            expect(trigger).to_have_attribute('aria-expanded', 'false')
            expect(opponent).to_have_css('opacity', '0')
            expect(reserve).to_be_enabled()
            assert sent_quest_actions(page) == sent
    if inspect_choices:
        evidence['localChoiceInspection'] = inspect_choices(chooser, reserve, options)
    assert gate_packets() == [[49, 4, 0, 1]]
    prior_requests = page.evaluate('(window.qaQuestWire.sockets.at(-1).characterRequests ??= []).length')
    earlier_sends = sent_quest_actions(page)
    weapon = '0,0,0,0,0,0,0,0,'
    changes = [[49, 4, 0, 1], [72, 28, 1, new_index, new_id, weapon], [72, 28, 0, 0, 1008, weapon]]
    if split:
        qa.hold_movement_reply(page, 35, reserve.click, before=[72])
        try:
            assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 72
            assert gate_packets() == changes[:1]
            assert qa.read_movement_trace(page)['characterRequests'][prior_requests:] == [[35, 6, new_index]]
            assert sent_quest_actions(page)[len(earlier_sends):] == [[35, 6]]
            expect(chooser).to_have_attribute('data-state', 'submitting')
            expect(reserve).to_be_disabled()
            before_slot_change()
            evidence['awaitingRoster'] = snapshot(page, stage, directory, f'{prefix}-awaiting-original-sc72')
        finally:
            defer_battle_frames(page, 50)

        try:
            page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 50', timeout=qa.TIMEOUT)
            assert gate_packets() == changes
            before_slot_change()
            evidence['rosterReceived'] = snapshot(page, stage, directory, f'{prefix}-roster-received-before-original-sc50')
        finally:
            release_battle_frames(page, next_gate=51)

        try:
            page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 51', timeout=qa.TIMEOUT)
            assert gate_packets() == [*changes, [50, 2]]
            expect(chooser).to_be_hidden(timeout=qa.TIMEOUT)
            expect(battle).to_have_attribute('data-character-change-presentation', 'settled', timeout=qa.TIMEOUT)
            confirmed_slot()
            expect(combat_done).to_be_hidden()
            evidence['chooserClosed'] = snapshot(page, stage, directory, f'{prefix}-chooser-closed-before-original-sc51')
        finally:
            release_battle_frames(page)
    else:
        reserve.click()
    role = 'attack' if player_attacks else 'defense'
    expect(battle).to_have_attribute('data-exchange-phase', role, timeout=qa.TIMEOUT)
    confirmed_slot()
    expect(combat_done).to_be_visible()
    expect(combat_done).to_be_enabled()
    assert gate_packets() == [*changes, [50, 2], [51, 3, int(player_attacks)]]
    assert sent_quest_actions(page)[len(earlier_sends):] == [[35, 6]]
    assert qa.read_movement_trace(page)['characterRequests'][prior_requests:] == [[35, 6, new_index]]
    evidence['confirmed'] = snapshot(page, stage, directory, f'{prefix}-switched-actors-and-authenticated-{role}')
    evidence['receipts'] = gate_packets()
    return evidence


def check_right_reserve_change(page, stage, battle, directory):
    active = battle.locator('#quest-battle-player-character')
    tabs = battle.locator('#quest-battle-reserve-tabs .quest-battle-reserve-tab')

    def flip_face(card, face):
        flip = card.locator('.quest-battle-character-flip')
        expect(flip).to_be_enabled()
        flip.click(position={'x': 80, 'y': 135})
        expect(card).to_have_attribute('data-face', face)
        expect(flip).to_be_enabled()

    def hover_reserve(slot, card_id, x, face):
        row = tabs.and_(battle.locator(f'[data-roster-index="{slot}"][data-card-id="{card_id}"]'))
        trigger = row.locator(f'#quest-battle-reserve-trigger-{slot}')
        plate = row.locator('img[src$="quest-battle-reserve-tab-base.png"]')
        card = battle.locator(f'#quest-battle-reserve-character-{slot}[data-card-id="{card_id}"]')
        expect(trigger).to_have_attribute('aria-expanded', 'false')
        match_reserve_bounds(plate, battle, [x, 648, 168, 32])
        trigger.hover(position={'x': 80, 'y': 13})
        expect(trigger).to_have_attribute('aria-expanded', 'true')
        expect(card).to_have_attribute('data-face', face)
        expect(card).to_have_css('opacity', '1')
        match_reserve_bounds(plate, battle, [x, 408, 168, 32])
        card.hover(position={'x': 80, 'y': 135})
        match_reserve_bounds(card, battle, [x, 440, 168, 240])
        return trigger, card

    def leave_reserve(trigger):
        board = battle.bounding_box()
        page.mouse.move(board['x'] + 535, board['y'] + 580)
        expect(trigger).to_have_attribute('aria-expanded', 'false')

    sent = sent_quest_actions(page)
    expect(active).to_have_attribute('data-card-id', '635')
    expect(active).to_have_attribute('data-face', 'front')
    expect(tabs).to_have_count(2)
    flip_face(active, 'back')
    skill = active.locator('.quest-battle-character-feat[data-feat-id="1264"]')
    expect(skill).to_have_text('創贈麻煩')
    expect(skill).to_have_attribute('data-feat-index', '3')
    expect(skill).to_have_attribute('aria-pressed', 'false')
    inactive_skill = match_reserve_bounds(skill, battle, [5, 571, 158, 11])
    original_point = [40, 579]
    hit = battle.evaluate("""(arena, [x, y]) => {
      const rect = arena.getBoundingClientRect();
      const point = [rect.x + x, rect.y + y];
      const skill = document.elementFromPoint(...point)?.closest('.quest-battle-character-feat');
      return {point, featId: skill?.dataset.featId};
    }""", original_point)
    assert hit.get('featId') == '1264', hit
    page.mouse.click(*hit['point'])
    expect(skill).to_have_attribute('aria-pressed', 'true')
    selected_skill = match_reserve_bounds(skill, battle, [5, 554, 158, 28])

    middle, _ = hover_reserve(1, 21, 168, 'front')
    leave_reserve(middle)
    right, abel = hover_reserve(2, 31, 336, 'front')
    expect(abel.locator('canvas.quest-battle-character-card')).to_have_attribute(
        'aria-label', '阿貝爾 Lv.1 · HP 7 · ATK 6 · DEF 4',
    )
    flip_face(abel, 'back')
    expect(abel.locator('.quest-battle-character-feat[data-feat-id="37"]')).to_have_text('霸王閃擊')
    before = snapshot(page, stage, directory, '04-q82-rightmost-abel-and-active-gregor-reversed')
    leave_reserve(right)
    assert sent_quest_actions(page) == sent

    movement = play_movement(page, stage, battle, directory, 3, [])
    receipt = movement['receipt']
    assert receipt[2:] == [0, 1, [], [[6, False], [15, False]], 0, -3, 0, 0], receipt

    def inspect_choices(chooser, reserve, right_preview):
        sent = sent_quest_actions(page)
        left = chooser.locator('[data-character-change-card][data-slot="1"][data-card-id="21"]')
        right = chooser.locator('#quest-battle-change-character-2[data-card-id="31"]')
        middle = chooser.locator('#quest-battle-change-character-1[data-card-id="21"]')
        match_reserve_bounds(left, battle, [200, 144, 168, 240])
        match_reserve_bounds(right_preview, battle, [392, 144, 168, 240])
        match_reserve_bounds(reserve, battle, [396, 388, 159.95, 31.95])
        expect(middle).to_have_attribute('data-face', 'front')
        expect(right).to_have_attribute('data-face', 'back')
        saved = snapshot(page, stage, directory, '04-q82-right-chooser-preserves-independent-faces')
        flip_face(right, 'front')
        flip_face(right, 'back')
        expect(middle).to_have_attribute('data-face', 'front')
        expect(reserve).to_be_enabled()
        assert sent_quest_actions(page) == sent
        return saved

    switched = check_voluntary_change(page, stage, battle, directory, selected=(2, 31, '7/7', 37),
                                      player_attacks=bool(receipt[2]), reserve_side='right', retained_face='back',
                                      inspect_choices=inspect_choices)
    sent = sent_quest_actions(page)
    expect(active).to_have_attribute('data-card-id', '31')
    expect(active).to_have_attribute('data-face', 'back')
    expect(active.locator('.quest-battle-character-feat[data-feat-id="37"]')).to_have_attribute('aria-pressed', 'true')
    old, gregor = hover_reserve(0, 635, 168, 'back')
    expect(gregor.locator('.quest-battle-character-feat[data-feat-id="1264"]')).to_have_attribute('aria-pressed', 'true')
    demoted = snapshot(page, stage, directory, '04-q82-demoted-gregor-keeps-reverse-and-selected-feat')
    leave_reserve(old)
    middle, _ = hover_reserve(1, 21, 336, 'front')
    untouched = snapshot(page, stage, directory, '04-q82-unswitched-middle-keeps-front-in-right-lane')
    leave_reserve(middle)
    trace = qa.read_movement_trace(page)
    assert trace['movement'] == [[23, 3], [26, '', '']] and trace['characterRequests'] == [[35, 6, 2]], trace
    assert sent_quest_actions(page) == sent
    return {'before': before, 'movement': movement, 'switch': switched, 'demoted': demoted, 'middle': untouched,
            'skillHit': {'point': original_point, 'inactive': inactive_skill, 'selected': selected_skill}}


def start_borrower_change(page, battle, turn, *, player_attacks):
    expect(battle).to_have_attribute('data-ready-turn', str(turn), timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
    start = len(qa.read_movement_trace(page)['replies'])
    battle.locator('button[data-move-command="change"]').click()
    page.wait_for_function("""start => window.qaQuestWire.sockets.at(-1).replies.slice(start)
      .some(([command, width, side, direction]) => command === 60 && width === 4 && side === 1 && direction === 3)""",
                           arg=start, timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-direction', '3')
    battle.locator('button[data-move-command="done"]').click()
    expect(battle.locator('#quest-battle-character-change')).to_have_attribute('data-turn', str(turn), timeout=qa.TIMEOUT)
    turn_replies = qa.read_movement_trace(page)['replies'][start:]
    move, = [packet for packet in turn_replies if packet[0] == 48]
    assert move[2:5] == [int(player_attacks), 1, []], move
    return move


def play_borrower_changes(page, stage, battle, directory):
    original = (1264, 123)
    borrowed = (123, 1264)
    replacement = [[109, 19, 1, 0, 3, 123, 14], [109, 19, 0, 0, 0, 1264, 371]]
    restoration = [[109, 19, 0, 0, 0, 123, 14], [109, 19, 1, 0, 3, 1264, 371]]
    done = battle.locator('button[data-combat-command="done"]')
    skill = battle.locator('.quest-battle-skill-name[data-side="player"][data-skill-id="1262"]')
    donor = battle.locator('.quest-battle-skill-name[data-side="opponent"][data-feat-index="0"]')
    check_gregor_feat_slots(page, battle, original)
    expect(battle).to_have_attribute('data-exchange-index', '1', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-exchange-phase', 'attack', timeout=qa.TIMEOUT)
    commands = place_gregor_cards(page, battle, ((40, True), (15, True), (35, True)), attack=True)
    assert commands == [[28, 40, 0, 1], [28, 15, 1, 1], [28, 35, 1, 1]], commands
    expect(skill).to_have_attribute('data-ready', 'true')
    assert [row for row in qa.read_movement_trace(page)['battleAudit'] if row[:-1] == [107, 6, 1262]]
    done.click()
    commands.append([33, '', ''])
    expect(battle).to_have_attribute('data-exchange-index', '2', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-exchange-phase', 'defense', timeout=qa.TIMEOUT)
    commands.extend(place_gregor_cards(page, battle, ((460, True),), attack=False))
    check = {'replaced': check_gregor_feat_pair(
        page, stage, battle, directory, 1, replacement, original, (123, 123), borrowed, commit=34,
    )}
    commands.append([34, '', ''])
    trace = qa.read_movement_trace(page)
    used = [row[:-1] for row in trace['battleAudit'] if row[0] == 110]
    assert used == [[110, 7, 1, 1262], [110, 7, 1, 1264]], used
    damage = [packet for packet in trace['replies'] if packet[0] == 73]
    assert damage == [[73, 8, 1, 1, 1], [73, 8, 0, 1, 0], [73, 8, 1, 1, 0]], damage

    check['moveTwo'] = start_borrower_change(page, battle, 2, player_attacks=False)
    check['benched'] = check_voluntary_change(
        page, stage, battle, directory, turn=2, previous=(0, 635, '9/11', 123), selected=(1, 21, '7/7', 25),
    )
    expect(donor).to_have_attribute('data-skill-id', '1264')
    expect(battle.locator('#quest-battle-reserve-tabs [data-roster-index="0"][data-card-id="635"]')).to_be_visible()
    done.click()
    commands.append([34, '', ''])
    expect(battle).to_have_attribute('data-exchange-index', '2', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-exchange-phase', 'attack', timeout=qa.TIMEOUT)
    done.click()
    commands.append([33, '', ''])

    check['moveThree'] = start_borrower_change(page, battle, 3, player_attacks=True)
    assert gregor_feat_receipts(page) == replacement
    check['returnedWithLoan'] = check_voluntary_change(
        page, stage, battle, directory, turn=3, previous=(1, 21, '5/7', 25), selected=(0, 635, '9/11', 123),
        player_attacks=True, split=False,
    )
    check_gregor_feat_slots(page, battle, borrowed)
    expect(battle.locator('#quest-battle-reserve-tabs [data-roster-index="1"][data-card-id="21"]')).to_be_visible()
    assert gregor_feat_receipts(page) == replacement
    check['loanStillActive'] = snapshot(page, stage, directory, '01-q82-borrowed-feat-on-returned-gregor')
    done.click()
    commands.append([33, '', ''])
    expect(battle).to_have_attribute('data-exchange-index', '2', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-exchange-phase', 'defense', timeout=qa.TIMEOUT)
    check['restored'] = check_gregor_feat_pair(
        page, stage, battle, directory, 3, restoration, borrowed, (123, 123), original, commit=34,
    )
    commands.append([34, '', ''])
    expect(battle).to_have_attribute('data-ready-turn', '4', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
    expect(battle.locator('#quest-battle-player-hp')).to_have_text('9/11')
    expect(battle.locator('#quest-battle-opponent-hp')).to_have_text('3/5')
    check_gregor_feat_slots(page, battle, original)
    trace = qa.read_movement_trace(page)
    assert gregor_feat_receipts(page) == replacement + restoration
    assert trace['combat'] == commands, trace['combat']
    assert trace['movement'] == [[23, 0], [26, '', ''], [23, 3], [26, '', ''], [23, 3], [26, '', '']]
    assert trace['characterRequests'] == [[35, 6, 1], [35, 6, 0]]
    check['complete'] = snapshot(page, stage, directory, '01-q82-restored-after-two-confirmed-character-changes')
    return check


def check_forced_change(page, stage, battle, directory, opening_hand):
    front = battle.locator('#quest-battle-player-character')
    stands = battle.locator('.quest-battle-stand[data-side="player"]')
    health = battle.locator('#quest-battle-player-hp')
    chooser = battle.locator('#quest-battle-character-change')
    combat_done = battle.locator('button[data-combat-command="done"]')
    move_done = battle.locator('button[data-move-command="done"]')
    expect(battle).to_have_attribute('data-exchange-phase', 'defense', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-exchange-index', '1')
    expect(health).to_have_text('1/7')
    expect(front).to_have_attribute('data-card-id', '21')
    expect(battle.locator('#quest-battle-player-table [data-card-id]')).to_have_count(0)
    before_defense = sent_quest_actions(page)

    def receipts():
        return [row[:-1] for row in qa.read_movement_trace(page)['battleAudit'] if row[0] in (57, 58, 72)]

    qa.hold_movement_reply(page, 34, combat_done.click, before=[57])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 57
        trace = qa.read_movement_trace(page)
        damage, = [packet for packet in trace['replies'] if packet[0] == 73]
        dice, = [packet for packet in trace['replies'] if packet[0] == 56]
        assert damage == [73, 8, 1, 1, 0] and trace['replies'].index(dice) < trace['replies'].index(damage), trace['replies']
        assert dice[2] == 0 and (len(dice[3]), len(dice[4])) == (13, 5), dice
        assert trace['combat'] == [[34, '', '']] and receipts() == []
        expect(chooser).to_have_count(0)
        expect(health).to_have_text('0/7', timeout=qa.TIMEOUT)
        before = snapshot(page, stage, directory, '04-q1-confirmed-defeat-with-forced-chooser-receipt-held')
    finally:
        qa.release_movement_reply(page)

    expect(chooser).to_have_attribute('data-kind', 'defeated', timeout=qa.TIMEOUT)
    expect(chooser).to_have_attribute('data-state', 'open', timeout=qa.TIMEOUT)
    expect(chooser).to_have_attribute('data-turn', '1')
    expect(front).to_have_attribute('data-roster-index', '0')
    expect(front).to_have_attribute('data-defeated', 'true')
    expect(front).to_have_css('filter', 'brightness(0.5)')
    defeated_raster = character_raster(front)
    expect(front).to_have_attribute('data-card-id', '21')
    expect(stands).to_have_attribute('data-card-id', '21')
    expect(chooser.locator('[data-character-change-card][data-slot="1"][data-card-id="82"]')).to_be_visible()
    expect(chooser.locator('[data-character-change-card]')).to_have_count(1)
    expect(chooser.locator('#quest-battle-change-close')).to_be_disabled()
    expect(chooser.locator('#quest-battle-change-left[data-slot="1"][data-card-id="82"]')).to_be_enabled()
    fallback = chooser.locator('#quest-battle-change-done')
    expect(fallback).to_have_attribute('data-fallback-slot', '1')
    expect(fallback).to_be_enabled()
    source_start = [57, 12, 0, 1, '', '']
    assert receipts() == [source_start]
    expect(battle.locator('#quest-battle-result')).to_have_count(0)
    opened = snapshot(page, stage, directory, '04-q1-genuine-forced-character-chooser')
    page.evaluate('window.qaQuestWire.sockets.at(-1).characterRequests = []')

    weapon = '0,0,0,0,0,0,0,0,'
    switched = [source_start, [72, 28, 1, 1, 82, weapon], [72, 28, 0, 0, 1004, weapon]]
    qa.hold_movement_reply(page, 35, fallback.click, before=[72])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 72
        assert receipts() == [source_start]
        assert qa.read_movement_trace(page)['characterRequests'] == [[35, 6, 1]]
        expect(chooser).to_have_attribute('data-state', 'submitting')
        expect(fallback).to_be_disabled()
        expect(front).to_have_attribute('data-card-id', '21')
        roster_pending = snapshot(page, stage, directory, '04-q1-forced-selection-before-original-sc72')
    finally:
        defer_battle_frames(page, 58)

    try:
        page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 58', timeout=qa.TIMEOUT)
        assert receipts() == switched
        expect(chooser).to_have_attribute('data-state', 'submitting')
        expect(front).to_have_attribute('data-card-id', '21')
        expect(stands).to_have_attribute('data-card-id', '21')
        expect(health).to_have_text('0/7')
        expect(move_done).to_be_hidden()
        close_pending = snapshot(page, stage, directory, '04-q1-forced-roster-awaiting-original-sc58')
    finally:
        release_battle_frames(page, next_gate=43)

    try:
        page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 43', timeout=qa.TIMEOUT)
        assert receipts() == [*switched, [58, 2]]
        expect(chooser).to_be_hidden(timeout=qa.TIMEOUT)
        expect(front).to_have_attribute('data-card-id', '82', timeout=qa.TIMEOUT)
        expect(front).to_have_attribute('data-roster-index', '1')
        expect(front).not_to_have_attribute('data-defeated', 'true')
        expect(stands).to_have_attribute('data-card-id', '82')
        expect(health).to_have_text('8/8')
        expect(battle).not_to_have_attribute('data-ready-turn', '2')
        expect(move_done).to_be_hidden()
        closed = snapshot(page, stage, directory, '04-q1-forced-cinema-finished-before-original-turn-two')
    finally:
        release_battle_frames(page, next_gate=46)

    try:
        page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 46', timeout=qa.TIMEOUT)
        trace = qa.read_movement_trace(page)
        assert [packet[2] for packet in trace['replies'] if packet[0] == 43] == [1, 2]
        assert [packet[2:] for packet in trace['replies'] if packet[0] in (44, 45)][-2:] == [
            [[], 0, 3], [[61], 1, 1],
        ]
        expect(battle).not_to_have_attribute('data-ready-turn', '2')
        expect(battle.locator(f'{HAND} [data-card-id="61"]')).to_have_count(0)
        expect(move_done).to_be_hidden()
        draw_pending = snapshot(page, stage, directory, '04-q1-turn-two-draw-awaiting-original-sc46')
    finally:
        release_battle_frames(page)

    expect(battle).to_have_attribute('data-ready-turn', '2', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
    expect(health).to_have_text('8/8')
    expect(battle.locator('.quest-battle-skill-name[data-side="player"][data-roster-index="1"][data-skill-id="100"]')).to_be_visible()
    expect(move_done).to_be_visible()
    expect(move_done).to_be_enabled()
    # DropTable keeps the change button live in every multi-card duel, also with one character left: Entrant#move
    # then opens no change phase. Only a constraint event shuts it.
    expect(battle.locator('button[data-move-command="change"]')).to_be_enabled()
    qa.check_dealt_cards(battle.locator(f'{HAND} .quest-battle-hand-card'), [*opening_hand, [61, True, 'event']])
    defeated_tab = battle.locator('#quest-battle-reserve-tabs [data-roster-index="0"][data-card-id="21"]')
    expect(defeated_tab.locator('[data-reserve-field="hp"]')).to_have_text('')
    trace = qa.read_movement_trace(page)
    assert trace['movement'] == [[23, 1], [26, '', '']]
    assert trace['combat'] == [[34, '', '']] and trace['characterRequests'] == [[35, 6, 1]]
    assert sent_quest_actions(page)[len(before_defense):] == [[34, 9], [35, 6]]
    assert not any(packet[0] in (41, 49, 50) for packet in trace['replies'])
    after = snapshot(page, stage, directory, '04-q1-new-active-markus-in-authoritative-turn-two')
    defeated_reserve = check_bench_hover(page, stage, battle, directory, reserve_index=0, card_id=21,
                                        hp=0, max_hp=7, skill_id=25, name='古魯瓦爾多', prefix='04-q1')
    assert defeated_reserve['raster'] == defeated_raster, defeated_reserve
    return {'dice': dice, 'damage': damage, 'receipts': receipts(), 'beforeChooser': before, 'opened': opened,
            'rosterPending': roster_pending, 'closePending': close_pending, 'closed': closed,
            'drawPending': draw_pending, 'confirmed': after, 'defeatedReserve': defeated_reserve}


def check_forced_change_before_dice(page, stage, battle, directory, opening_hand):
    front = battle.locator('#quest-battle-player-character')
    health = battle.locator('#quest-battle-player-hp')
    chooser = battle.locator('#quest-battle-character-change')
    hand = battle.locator(f'{HAND} .quest-battle-hand-card')
    table = battle.locator('#quest-battle-player-table [data-card-id]')
    dice = battle.locator('#quest-battle-dice-roll')
    done = battle.locator('button[data-combat-command="done"]')
    move_done = battle.locator('button[data-move-command="done"]')
    expect(battle).to_have_attribute('data-exchange-phase', 'attack', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-exchange-index', '1')
    expect(front).to_have_attribute('data-card-id', '635')
    expect(health).to_have_text('1/11')
    observe_feat_sound(page, associate_skill=True)
    played = [40, 15, 35]
    survivors = [card for card in opening_hand if card[0] not in played]
    commands = place_gregor_cards(page, battle, [(card, True) for card in played], attack=True)
    assert commands == [[28, 40, 0, 1], [28, 15, 1, 1], [28, 35, 1, 1]], commands
    expect(table).to_have_count(3)
    expect(battle.locator('.quest-battle-skill-name[data-side="player"][data-skill-id="1262"]')).to_have_attribute('data-ready', 'true')

    # SC110 and the self-hit precede SC55 in the stock stream. Delay the final reveal independently of SC57.
    qa.hold_movement_reply(page, 33, done.click, before=[55])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 55
        trace = qa.read_movement_trace(page)
        sequence = [packet[:-1] for packet in trace['battleAudit'] if packet[0] in (55, 56, 57, 73, 110)]
        assert [packet[0] for packet in sequence] == [110, 110, 73], sequence
        assert sequence[:2] == [[110, 7, 1, 1262], [110, 7, 1, 1264]], sequence
        damage, = [packet for packet in trace['replies'] if packet[0] == 73]
        assert damage == [73, 8, 1, 1, 1], damage
        expect(battle.locator('.quest-battle-feat, [data-sweep="discard"]')).to_have_count(0)
        expect(health).to_have_text('1/11')
        expect(chooser).to_have_count(0)
        reveal_pending = snapshot(page, stage, directory, '04-q82-self-hit-before-original-shared-reveal')
    finally:
        defer_battle_frames(page, 57)

    try:
        page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 57', timeout=qa.TIMEOUT)
        trace = qa.read_movement_trace(page)
        reveal, = [packet for packet in trace['replies'] if packet[0] == 55]
        assert reveal[2:] == [[[card, True] for card in played], [], 0, 0], reveal
        casts = []
        for feat in (1262, 1264):
            art = battle.locator(f'.quest-battle-feat[data-side="player"][data-activated-skill-id="{feat}"] img:visible').first
            expect(art).to_be_visible(timeout=qa.TIMEOUT)
            assert art.evaluate('image => image.complete && image.naturalWidth > 0')
            casts.append(snapshot(page, stage, directory, f'04-q82-self-defeat-authorized-skill-{feat}'))
        expect(health).to_have_text('0/11', timeout=qa.TIMEOUT)
        expect(chooser).to_have_count(0)
        expect(dice).to_have_count(0)
        expect(table).to_have_count(0)
        before = snapshot(page, stage, directory, '04-q82-self-defeat-before-original-sc57')
    finally:
        release_battle_frames(page)

    expect(chooser).to_have_attribute('data-kind', 'defeated', timeout=qa.TIMEOUT)
    expect(chooser).to_have_attribute('data-state', 'open', timeout=qa.TIMEOUT)
    expect(front).to_have_attribute('data-defeated', 'true')
    expect(front).to_have_css('filter', 'brightness(0.5)')
    expect(chooser.locator('#quest-battle-change-close')).to_be_disabled()
    expect(chooser.locator('[data-character-change-card][data-slot="1"][data-card-id="21"]')).to_be_visible()
    choose = chooser.locator('#quest-battle-change-left[data-slot="1"][data-card-id="21"]')
    expect(choose).to_be_enabled()
    expect(table).to_have_count(0)
    qa.check_dealt_cards(hand, survivors)
    opened = snapshot(page, stage, directory, '04-q82-self-defeat-after-single-table-cleanup')
    page.evaluate('window.qaQuestWire.sockets.at(-1).characterRequests = []')
    qa.hold_movement_reply(page, 35, choose.click, before=[46])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 46
        trace = qa.read_movement_trace(page)
        weapon = '0,0,0,0,0,0,0,0,'
        receipts = [packet[:-1] for packet in trace['battleAudit'] if packet[0] in (57, 58, 72)]
        assert receipts == [[57, 20, 0, 1, '40,15,35', ''], [72, 28, 1, 1, 21, weapon],
                            [72, 28, 0, 0, 1008, weapon], [58, 2]], receipts
        assert trace['characterRequests'] == [[35, 6, 1]], trace['characterRequests']
        assert [packet[2:] for packet in trace['replies'] if packet[0] in (44, 45)][-2:] == [
            [[48, 43, 47], 7, 0], [[61], 1, 1],
        ]
        expect(front).to_have_attribute('data-card-id', '21', timeout=qa.TIMEOUT)
        expect(front).to_have_attribute('data-roster-index', '1')
        expect(health).to_have_text('7/7')
        expect(battle).not_to_have_attribute('data-ready-turn', '2')
        expect(move_done).to_be_hidden()
        ready_pending = snapshot(page, stage, directory, '04-q82-new-active-before-original-turn-two-ready')
    finally:
        qa.release_movement_reply(page)

    expect(battle).to_have_attribute('data-ready-turn', '2', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
    expect(move_done).to_be_enabled()
    expect(move_done).to_be_visible()
    expect(battle.locator('button[data-move-command="change"]')).to_be_enabled()  # DropTable shuts it only on a constraint event
    expect(battle.locator('.quest-battle-stand[data-side="player"]')).to_have_attribute('data-card-id', '21')
    expect(battle.locator('#quest-battle-opponent-hp')).to_have_text('5/5')
    expect(battle.locator('#quest-battle-reserve-tabs [data-roster-index="0"][data-card-id="635"] [data-reserve-field="hp"]')).to_have_text('')
    qa.check_dealt_cards(hand, [*survivors, *[[card, True, 'action'] for card in (48, 43, 47)], [61, True, 'event']])
    after = snapshot(page, stage, directory, '04-q82-next-genuine-move-after-self-defeat')

    trace = qa.read_movement_trace(page)
    assert trace['combat'] == [*commands, [33, '', '']]
    assert trace['movement'] == [[23, 1], [26, '', '']]
    assert not any(packet[0] in (41, 49, 50, 56) for packet in trace['replies'])
    motion = page.evaluate('window.qaBattleMotion')
    assert not any(frame['dice'] for frame in motion['stages']), motion['stages']
    sweeps = [series for collection in ('sweeps', 'forcedSweeps') for series in motion[collection].values()]
    assert sorted(series[0]['cardId'] for series in sweeps) == sorted(played), sweeps
    for series in sweeps:
        origin_x, origin_y, *_ = series[0]['position']
        end_x, end_y, *_ = series[-1]['position']
        assert len(series) > 1 and end_x < origin_x - 60 and end_y < origin_y - 60, series
        assert all(frame['zone'] == 'quest-battle-player-table' for frame in series), series

    frames = check_gregor_cast_frames(page, '1:1')
    timeline = [frame for frame in motion['featSlots'] if frame['exchangeKey'] == '1:1']
    zero_hp = next(frame for frame in timeline if frame['hp'] == [0, 5])
    chooser_frame = next(frame for frame in timeline if frame['change'] == 'choosing')
    # FeatClip ShowThreads of consecutive uses show 9 stage frames apart (FEAT_SHOW_GAP_FRAMES). The held reveal outlasts
    # the 2.5 s FPS drop of the SC110 arrivals, so the stage is back at 24 × SPEED: 9 frames are 220 ms, less one sample.
    assert frames['1264'][0]['at'] - frames['1262'][0]['at'] >= 200, frames
    assert frames['1264'][0]['at'] <= zero_hp['at'] <= chooser_frame['at'], timeline
    cues = page.evaluate('window.qaStarterSkillPlayback')
    assert [(cue['featId'], cue['played']) for cue in cues] == [(1262, True), (1264, True)], cues
    return {'casts': casts, 'damage': damage, 'reveal': reveal, 'receipts': receipts, 'sweeps': sweeps,
            'revealPending': reveal_pending,
            'timeline': timeline, 'sounds': cues, 'beforeChooser': before, 'opened': opened,
            'readyPending': ready_pending, 'confirmed': after}


def verify_terminal(page, stage, directory, live, quest_id, quest):
    result = page.locator('#quest-battle-result')
    result_ok = result.locator('#quest-battle-result-ok')
    settlement = page.locator('#quest-map-settlement')
    expect(page.locator(STAGE)).to_have_attribute('data-outcome-state', 'settled', timeout=qa.TIMEOUT)
    # Leave room for the full dice, hit, awards and level-up presentation on the authored clocks.
    expect(result_ok).to_be_enabled(timeout=30000)
    expect(result).to_have_attribute('data-result', '0')
    expect(result).to_have_attribute('data-state', 'ready')
    expect(settlement).to_have_count(0)
    before = qa.read_movement_trace(page)
    assert [packet[0] for packet in before['replies'] if packet[0] in (41, 22, 24)][-3:] == [41, 22, 24]
    result_proof = snapshot(page, stage, directory, '09-win-before-first-ok')
    result_ok.click()
    expect(settlement).to_have_attribute('data-inventory-id', str(quest[0]))
    expect(settlement).to_have_attribute('data-result', 'clear')
    expect(page.locator('#quest-map-view')).to_have_attribute('data-map-id', '1' if quest_id == 1 else '2')
    assert sent_quest_actions(page) == result_proof['sent']
    clear = snapshot(page, stage, directory, '09-quest-clear-before-second-ok')
    settlement.locator('#quest-map-settlement-ok').click()
    expect(settlement).to_have_count(0)
    expect(page.locator('#quest-map-back')).to_be_enabled()
    assert sent_quest_actions(page) == result_proof['sent']
    page.locator('#quest-map-back').click()
    qa.screen(stage, 'lobby')
    after = qa.read_movement_trace(page)
    assert len(live) == 5 and live[-1].is_closed() and all(not socket.is_closed() for socket in live[:4])
    assert urlsplit(live[-1].url).path == qa.QUEST_PORT and after['close'] == [1000, True]
    assert after['sent'][-1] == [2, 5]
    return {'result': result_proof, 'clear': clear, 'close': after['close']}


def finish_stock_attack(page, battle):
    expect(battle).to_have_attribute('data-exchange-phase', 'attack', timeout=qa.TIMEOUT)
    _, cards = qa.place_terminal_cards(page, battle, 1, True, reserve_attack=False,
                                      choices=[(41, False), (26, True), (56, True)])
    assert cards == [[41, False], [26, True], [56, True]], cards
    battle.locator('button[data-combat-command="done"]').click()


def check_foe_inspection_during_final_roll(page, stage, battle, directory):
    tabs = battle.locator('#quest-battle-opponent-tabs')
    trigger = tabs.locator('#quest-battle-opponent-trigger')
    character = tabs.locator('#quest-battle-opponent-character')
    stage.evaluate("stage => stage.scrollIntoView({block:'start', inline:'start', behavior:'instant'})")
    bounds = battle.bounding_box()
    page.mouse.move(bounds['x'] + 380, bounds['y'] + 40)
    page.wait_for_function("""() => {
      const battle = document.getElementById('quest-map-battle');
      const roll = document.getElementById('quest-battle-dice-roll');
      return battle?.dataset.exchangeIndex === '2' && battle.dataset.exchangePhase === 'terminal'
        && roll?.dataset.state === 'rolling'
        && window.qaQuestWire.sockets.at(-1).replies.some(([command]) => command === 41);
    }""", timeout=qa.TIMEOUT)
    sent = sent_quest_actions(page)
    contact = battle.evaluate("""battle => {
      const {x, y} = battle.getBoundingClientRect();
      const point = [x + 110, y + 17];
      const hit = document.elementFromPoint(...point);
      const tab = battle.querySelector('#quest-battle-opponent-trigger');
      return {point, target: hit?.closest('[data-opponent-trigger]')?.id, hit: hit?.outerHTML.slice(0, 240),
        disabled: tab?.disabled, area: tab?.getBoundingClientRect().toJSON(), scrollY};
    }""")
    assert contact.get('target') == 'quest-battle-opponent-trigger', contact
    page.mouse.move(*contact['point'])
    expect(trigger).to_have_attribute('aria-expanded', 'true')
    expect(character).to_have_attribute('data-card-id', '1001')
    expect(character).to_have_css('opacity', '1')
    expect(character).to_have_js_property('inert', False)
    final_roll = snapshot(page, stage, directory, '10-q4-foe-hover-after-win-receipt-during-dice')
    assert sent_quest_actions(page) == sent
    expect(tabs).to_have_js_property('inert', True, timeout=qa.TIMEOUT)
    expect(trigger).to_have_attribute('aria-expanded', 'false')
    expect(tabs).to_be_hidden(timeout=qa.TIMEOUT)
    return {'stagePoint': [110, 17], 'hit': contact['target'], 'duringFinalRoll': final_roll, 'retiredWithBattle': True}


def check_foe_knockout(page, stage, battle, directory, plan):
    # The replay changes only player inputs. The browser receives the real stock Ruby packets.
    commands = [row for row in plan['commands'] if row['opcode'] in (23, 24, 26, 28, 30, 33, 34)]
    role_replies = [row['fields'][0] for row in plan['replies'] if row['opcode'] == 51]
    range_replies = [row['fields'][:2] for row in plan['replies'] if row['opcode'] == 48]
    move_done = battle.locator('button[data-move-command="done"]')
    combat_done = battle.locator('button[data-combat-command="done"]')
    turned = []
    combat = []
    exchange = 0
    for turn, source_rows in groupby(commands, key=lambda row: row['turn']):
        rows = list(source_rows)
        assert turn == len(turned) + 1 and rows[0]['opcode'] == 23, rows
        expect(battle).to_have_attribute('data-ready-turn', str(turn), timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
        end_move = next(index for index, row in enumerate(rows) if row['opcode'] == 26)
        assert all(row['opcode'] == 24 for row in rows[1:end_move]), rows
        movement_cards = [[row['fields'][0], bool(row['fields'][2])] for row in rows[1:end_move]]
        initial = select_battle_movement(page, battle, rows[0]['fields'][0], movement_cards)
        move_done.click()
        expect(battle).to_have_attribute('data-move-result', 'settled', timeout=qa.TIMEOUT)
        move, = [p for p in qa.read_movement_trace(page)['replies'][len(initial['replies']):] if p[0] == 48]
        assert move[2:4] == range_replies[turn - 1] and move[4] == movement_cards, move
        turned.append(move)
        cards = []
        for row in rows[end_move + 1:]:
            opcode = row['opcode']
            if opcode in (28, 30):
                cards.append(row)
                continue
            assert opcode in (33, 34), row
            attack = opcode == 33
            assert bool(role_replies[exchange]) == attack, (role_replies, exchange, opcode)
            exchange += 1
            expect(battle).to_have_attribute('data-exchange-phase', 'attack' if attack else 'defense', timeout=qa.TIMEOUT)
            assert all(card['opcode'] == (28 if attack else 30) for card in cards), cards
            placed = place_gregor_cards(page, battle, [(card['fields'][0], bool(card['fields'][2])) for card in cards], attack=attack)
            assert [record[:2] + record[3:] for record in placed] == [
                [card['opcode'], card['fields'][0], int(bool(card['fields'][2]))] for card in cards
            ], placed
            combat.extend(placed)
            combat.append([opcode, '', ''])
            if row is commands[-1]:
                held = check_foe_replacement(page, stage, battle, directory, plan, turn, opcode, combat_done)
                assert qa.read_movement_trace(page)['combat'] == combat
                return {'moves': turned, 'combat': combat, 'switch': held}
            combat_done.click()
            cards = []
    raise AssertionError('The original Q970 plan did not end at a combat commit')


def play_q817_rounds(page, battle, source, *, before_turn=None, after_move=None, submit=None, choose=None):
    actions = (23, 24, 26, 28, 30, 33, 34, 35) if choose else (23, 24, 26, 28, 30, 33, 34)
    commands = [packet for packet in source['commands'] if packet['opcode'] in actions]
    move_replies = [packet['fields'][:2] for packet in source['replies'] if packet['opcode'] == 48]
    move_done = battle.locator('button[data-move-command="done"]')
    combat_done = battle.locator('button[data-combat-command="done"]')
    before = sent_quest_actions(page)
    for turn, group in groupby(commands, key=lambda packet: packet['turn']):
        rows = list(group)
        expect(battle).to_have_attribute('data-ready-turn', str(turn), timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
        if before_turn:
            before_turn(turn)
        assert rows[0]['opcode'] == 23, rows
        commit = next(i for i, row in enumerate(rows) if row['opcode'] == 26)
        assert all(row['opcode'] == 24 for row in rows[1:commit]), rows
        movement = [[row['fields'][0], bool(row['fields'][2])] for row in rows[1:commit]]
        first = select_battle_movement(page, battle, rows[0]['fields'][0], movement)
        move_done.click()
        expect(battle).to_have_attribute('data-move-result', 'settled', timeout=qa.TIMEOUT)
        (move,) = [packet for packet in qa.read_movement_trace(page)['replies'][len(first['replies']):] if packet[0] == 48]
        assert move[2:4] == move_replies[turn - 1] and move[4] == movement, move
        if after_move:
            after_move(turn, move)
        cards = []
        for row in rows[commit + 1:]:
            opcode = row['opcode']
            if opcode in (28, 30):
                cards.append(row)
                continue
            if opcode == 35:
                assert not cards and choose, row
                choose(turn, *row['fields'])
                continue
            assert opcode in (33, 34), row
            attack = opcode == 33
            expect(battle).to_have_attribute('data-exchange-phase', 'attack' if attack else 'defense', timeout=qa.TIMEOUT)
            assert all(card['opcode'] == (28 if attack else 30) for card in cards), cards
            place_gregor_cards(page, battle, [(card['fields'][0], bool(card['fields'][2])) for card in cards], attack=attack)
            if submit is None or not submit(turn, opcode, combat_done):
                combat_done.click()
            cards = []
        assert not cards, cards
    filtered = [23, 24, 26, 28, 30, 33, 34, 35]
    assert [opcode for opcode, _ in sent_quest_actions(page)[len(before):] if opcode in filtered] == [row['opcode'] for row in commands]


def play_q817_prefix_battle(page, stage, battle, directory, source, quest, database, avatar_id, deck, progress):
    slot = source['slot']
    replies = qa.read_movement_trace(page)['replies']
    offset = max(i for i, packet in enumerate(replies) if packet == [128, 3, slot])
    play_q817_rounds(page, battle, source)
    ok = battle.locator('#quest-battle-result-ok')
    expect(ok).to_be_enabled(timeout=30000)
    expect(battle).to_have_attribute('data-outcome-state', 'land-cleared')
    expect(battle.locator('#quest-battle-result')).to_have_attribute('data-result', '0')
    actual = qa.read_movement_trace(page)['replies'][offset:]
    sent = sent_quest_actions(page)
    (win,) = [packet for packet in actual if packet[0] == 41]
    assert win[2] == 0 and win[-1] == 0, win
    assert [packet for packet in actual if packet[0] == 19] == [[19, 10, quest[0], progress]], actual
    (injury,) = [packet[4:] for packet in actual if packet[:4] == [20, 7, 1, 2]]
    settlement = actual[actual.index(win):]
    assert settlement.index([20, 7, 1, 2, *injury]) < settlement.index([3, 2]), settlement
    assert qa.quest_inventory(database, avatar_id) == [quest[:2] + (2, quest[3], progress, 1, *injury)]
    assert qa.quest_deck(database, avatar_id) == [entry[:3] + (1,) for entry in deck]
    confirm = snapshot(page, stage, directory, f'04-q817-slot-{slot:02d}-verified-win')
    ok.click()
    expect(battle).to_have_count(0)
    expect(page.locator('#quest-map-view')).to_have_attribute('data-adventure-state', 'between-lands', timeout=qa.TIMEOUT)
    expect(page.locator('#quest-map-detail')).to_have_attribute('data-progress', str(progress))
    assert sent_quest_actions(page) == sent
    print(f'Q817 slot {slot} won and confirmed on the same Quest peer (progress {progress}).', flush=True)
    return {'progress': progress, 'injury': injury, 'result': confirm}


def play_q819_feat496(page, stage, battle, directory, source):
    assert source['slot'] == 1 and source['landId'] == 3703 and source['playerDamage'] == [0, 0, 0], source
    assert [[row['opcode'], *row['fields']] for row in source['commands']] == [
        [16, source['commands'][0]['fields'][0], 1, 1], [22], [23, 0], [26, '', ''], [34, '', ''],
    ], source['commands']
    expect(battle).to_have_attribute('data-ready-turn', '1', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-phase', 'move')
    before = select_battle_movement(page, battle, 0, [])
    battle.locator('button[data-move-command="done"]').click()
    expect(battle).to_have_attribute('data-move-result', 'settled', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-exchange-phase', 'defense', timeout=qa.TIMEOUT)
    replies = qa.read_movement_trace(page)['replies'][len(before['replies']):]
    (move,) = [p for p in replies if p[0] == 48]
    (original_move,) = [p['fields'] for p in source['replies'] if p['opcode'] == 48]
    assert original_move == [False, 3, '', '', '23', 'false', 0, 1, False, False], original_move
    assert move[2:] == [0, 3, [], [[23, False]], 0, 1, 0, 0] and [53, 3, 1] in replies, replies
    done = battle.locator('button[data-combat-command="done"]')
    return check_foe_feat496(page, stage, battle, directory, done, source)


def check_q817_final(page, stage, battle, directory, plan, database, avatar_id, quest, deck):
    parts = plan['battles']
    slots = [1, 5, 6, 10]
    assert [part['slot'] for part in parts] == slots, parts
    assert [part['landId'] for part in parts] == [3701, 3703, 3701, 20133], parts
    expect(battle).to_have_attribute('data-encounter-key', f'{quest[0]}:1')
    expect(battle).to_have_attribute('data-stage', '13')
    detail = page.locator('#quest-map-detail')
    prefix = []
    page.emulate_media(reduced_motion='reduce')
    for part, after, next_part in zip(parts[:-1], (2, 34, 98), parts[1:], strict=True):
        proof = play_q817_prefix_battle(page, stage, battle, directory, part, quest, database, avatar_id, deck, after)
        assert proof['injury'] == next_part['playerDamage'], (proof, next_part['playerDamage'])
        prefix.append(proof)
        expect(detail.locator(f'span.quest-map-detail-land[data-slot="{part["slot"]}"][data-cleared="true"]')).to_be_visible()
        target = detail.locator(f'button.quest-map-detail-land[data-slot="{next_part["slot"]}"][data-land-id="{next_part["landId"]}"]')
        expect(target).to_be_enabled()
        if next_part['slot'] != 10:
            target.click()
            expect(battle).to_have_attribute('data-encounter-key', f'{quest[0]}:{next_part["slot"]}', timeout=qa.TIMEOUT)
            expect(battle).to_have_attribute('data-stage', '13')

    expect(detail.locator('button.quest-map-detail-land')).to_have_count(1)
    page.emulate_media(reduced_motion='no-preference')
    final_route = snapshot(page, stage, directory, '05-q817-same-peer-map-with-only-final-slot10-enabled')
    before = qa.read_movement_trace(page)
    qa.hold_movement_reply(page, 16, target.click, before=[37])
    try:
        pending = qa.read_movement_trace(page)
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 37
        assert [p for p in pending['replies'][len(before['replies']):] if p[0] != 3] == [[128, 3, 10]]
        assert pending['readySends'] == before['readySends']
        expect(battle).to_have_count(0)
        expect(page.locator('#quest-battle-opponent-tabs')).to_have_count(0)
        withheld = snapshot(page, stage, directory, '06-q817-final-slot-before-original-roster')
    finally:
        qa.release_movement_reply(page)

    expect(battle).to_have_attribute('data-encounter-key', f'{quest[0]}:10', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-stage', '2')
    expect(battle).to_have_attribute('data-ready-turn', '1', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
    qa.music(page, 'quest-duel', 'bgm010.mp3')
    trace = qa.read_movement_trace(page)
    replies = trace['replies'][len(before['replies']):]
    assert [p[0] for p in replies if p[0] in (128, 37, 40, 43, 44, 45, 46)] == [128, 37, 40, 43, 44, 45, 46], replies
    (encounter,) = [p for p in replies if p[0] == 37]
    (start,) = [p for p in replies if p[0] == 40]
    original_replies = parts[-1]['replies']
    original_ready = next(index for index, packet in enumerate(original_replies) if packet['opcode'] == 46)
    original_opening = original_replies[:original_ready + 1]
    (original_start,) = [p['fields'] for p in original_opening if p['opcode'] == 40]
    assert encounter[2:] == [-1, 'CPU', '30,10,40', '1109,1109,20007', 2, *prefix[-1]['injury'], 0, 0, 0], encounter
    assert start == [40, 7, *original_start], (start, original_start)
    for code in (44, 45):
        (native,) = [p[2:] for p in replies if p[0] == code]
        ((cards, mask, foe_count),) = [p['fields'] for p in original_opening if p['opcode'] == code]
        assert native == [[int(card) for card in cards.split(',') if card], mask, foe_count], native
    assert trace['readySends'] == [['settled', 'complete']] * 4 and not trace['overlaps']
    assert trace['actions'] == [[13, quest[0], 1], *[[16, quest[0], 1, slot] for slot in slots]], trace['actions']

    tabs = battle.locator('#quest-battle-opponent-tabs .quest-battle-opponent-tab')
    expect(tabs).to_have_count(3)
    assert tabs.evaluate_all('tabs => tabs.map(({dataset:d}) => [d.rosterIndex,d.cardId,d.active])') == [
        ['0', '1109', 'true'], ['1', '1109', 'false'], ['2', '20007', 'false'],
    ]
    expect(battle.locator('#quest-battle-opponent-hp[data-roster-index="0"]')).to_have_text('17/17')
    stage.evaluate("stage => stage.scrollIntoView({block:'start', inline:'start', behavior:'instant'})")
    all_three = snapshot(page, stage, directory, '07-q817-final-slot10-original-first-move-three-tabs')
    inspections = []
    ark = (1109, '律法之箱', 17, 6, 6, 1)
    for index, stats, skills in ((0, ark, (491,)), (1, ark, (491,)),
                                  (2, (20007, '守護者亞斯塔祿', 22, 12, 14, 10), (530, 531, 532, 533))):
        inspections.append(check_opponent_hover(page, stage, battle, directory, stats=stats, skills=skills,
                                               slot=index, lane=index, restore_front=index != 0,
                                               prefix=f'08-q817-final-foe-slot-{index}'))
    assert inspections[0]['raster'] == inspections[1]['raster'] != inspections[2]['raster'], inspections
    for index, face in enumerate(('back', 'front', 'front')):
        expect(battle.locator(f'#quest-battle-opponent-character-{index}')).to_have_attribute('data-face', face)
        expect(battle.locator(f'#quest-battle-opponent-trigger-{index}')).to_have_attribute('aria-expanded', 'false')
    inspection_replies = qa.read_movement_trace(page)['replies'][len(trace['replies']):]
    expect(battle).to_have_attribute('data-phase', 'move')
    expect(battle).to_have_attribute('data-ready-turn', '1')
    assert sent_quest_actions(page) == all_three['sent']
    assert qa.quest_inventory(database, avatar_id) == [quest[:2] + (2, quest[3], 98, 1, *prefix[-1]['injury'])]
    assert qa.quest_deck(database, avatar_id) == [entry[:3] + (1,) for entry in deck]
    return {'prefix': prefix, 'finalRoute': final_route, 'withheldRoster': withheld, 'firstMove': all_three,
            'roster': encounter, 'start': start, 'inspections': inspections,
            'inspectionReplyCodes': [reply[0] for reply in inspection_replies]}


def check_foe_replacement(page, stage, battle, directory, plan, turn, commit, combat_done, *,
                          foe=1124, restored_hp=15, right_foe=None, reply_offset=0, audit_offset=0, prefix='09-q970'):
    hp = battle.locator(f'#quest-battle-opponent-hp[data-card-id="{foe}"]')
    move_done = battle.locator('button[data-move-command="done"]')
    picker = battle.locator('#quest-battle-character-change')
    tabs = [battle.locator(f'.quest-battle-opponent-tab[data-roster-index="{index}"][data-card-id="{foe}"]') for index in (0, 1)]
    right = battle.locator(f'.quest-battle-opponent-tab[data-roster-index="2"][data-card-id="{right_foe}"]') if right_foe else None
    dead_plate = tabs[0].locator('img[src$="quest-battle-reserve-tab-dead.png"]')
    next_plate = tabs[1].locator('img[src$="quest-battle-reserve-tab-base.png"]')
    old_trigger = tabs[0].locator('#quest-battle-opponent-trigger-0')
    old_card = battle.locator('#quest-battle-opponent-character-0')
    next_card = battle.locator('#quest-battle-opponent-character-1')
    source_damage = [row['fields'] for row in plan['replies'] if row['opcode'] == 73]
    source_switch = [row for row in plan['replies'] if row['opcode'] in (57, 72, 58)]
    source_draw = [row['fields'] for row in plan['replies'] if row['opcode'] in (44, 45)][-2:]
    expected = [[row['opcode'], *row['fields']] for row in source_switch]
    assert [row[0] for row in expected] == [57, 72, 58] and expected[0][1:3] == [True, False], expected
    assert expected[1][1:4] == [False, 1, foe], expected

    def visible_slot(index, health):
        expect(hp).to_have_attribute('data-roster-index', str(index), timeout=qa.TIMEOUT)
        expect(hp).to_have_attribute('data-hp', str(health), timeout=qa.TIMEOUT)
        expect(tabs[index]).to_have_attribute('data-active', 'true')
        expect(tabs[1 - index]).to_have_attribute('data-active', 'false')
        expect(tabs[0].locator('[data-reserve-field="hp"]')).to_have_text('')
        expect(tabs[1].locator('[data-reserve-field="hp"]')).to_have_text(str(restored_hp))
        if right:
            expect(right).to_have_attribute('data-active', 'false')
            expect(right.locator('[data-reserve-field="hp"]')).to_have_text('22')
        expect(picker.locator('[data-character-change-card], button:not(:disabled)')).to_have_count(0)

    def received():
        audit = qa.read_movement_trace(page)['battleAudit'][audit_offset:]
        return [[row[0], *row[2:-1]] for row in audit if row[0] in (57, 72, 58)]

    def align_stage():
        stage.evaluate("""stage => {
          window.scrollTo({ left: 0, top: 0, behavior: 'instant' });
          stage.scrollIntoView({ block: 'start', inline: 'start', behavior: 'instant' });
          stage.scrollTo({ left: 0, top: 0, behavior: 'instant' });
        }""")

    def probe(checkpoint, target, dx, dy, *, point=None):
        return target.evaluate("""(anchor, {checkpoint, dx, dy, point}) => {
          const stage = document.getElementById('stage');
          const trigger = document.getElementById('quest-battle-opponent-trigger-0');
          const card = document.getElementById('quest-battle-opponent-character-0');
          const battle = document.getElementById('quest-map-battle');
          const audit = window.qaQuestWire.sockets.at(-1).battleAudit;
          const box = anchor.getBoundingClientRect();
          const [x, y] = point ?? [box.x + dx, box.y + dy];
          const hit = document.elementFromPoint(x, y);
          const row = {
            checkpoint, at: performance.now(), lastSc73At: audit.findLast(row => row[0] === 73)?.at(-1),
            phase: battle.dataset.phase, exchangePhase: battle.dataset.exchangePhase,
            enabled: !trigger?.disabled, expanded: trigger?.getAttribute('aria-expanded'), face: card?.dataset.face,
            viewport: { width: innerWidth, height: innerHeight, scrollX, scrollY }, point: [x, y],
            stage: stage.getBoundingClientRect().toJSON(), stageScroll: [stage.scrollLeft, stage.scrollTop],
            battle: battle.getBoundingClientRect().toJSON(), trigger: trigger?.getBoundingClientRect().toJSON(),
            hitsTrigger: !!hit && trigger.contains(hit), hitsCard: !!hit && card?.contains(hit),
            hit: document.elementsFromPoint(x, y).slice(0, 6).map(node => [node.tagName, node.id, node.className]),
          };
          (window.qaBattleMotion.foeKnockout ??= []).push(row);
          return row;
        }""", {'checkpoint': checkpoint, 'dx': dx, 'dy': dy, 'point': point})

    def hover_old_tab(checkpoint):
        contact = probe(checkpoint, old_trigger, 110, 17)
        viewport, bounds = contact['viewport'], contact['stage']
        assert (bounds['width'], bounds['height']) == (780, 680), contact
        assert bounds['left'] >= -0.25 and bounds['top'] >= -0.25, contact
        assert bounds['right'] <= viewport['width'] + 0.25 and bounds['bottom'] <= viewport['height'] + 0.25, contact
        assert contact['enabled'] and contact['hitsTrigger'], contact
        page.mouse.move(*contact['point'])
        probe(checkpoint + '-after-pointer', battle, 0, 0, point=contact['point'])
        expect(old_trigger).to_have_attribute('aria-expanded', 'true', timeout=2000)

    align_stage()
    expect(combat_done).to_be_enabled()
    combat_done.evaluate('button => button.focus({ preventScroll: true })')
    expect(combat_done).to_be_focused()
    hover_old_tab('before-tab-entry')
    expect(old_card).to_have_attribute('data-face', 'back')
    expect(old_card).to_have_css('opacity', '1')
    body = probe('before-focused-combat-ok', old_card, 110, 170)
    assert body['hitsCard'], body
    page.mouse.move(*body['point'])
    expect(combat_done).to_be_focused()
    assert int(hp.get_attribute('data-hp')) > 0

    qa.hold_movement_reply(page, commit, lambda: page.keyboard.press('Enter'), before=[57])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 57
        assert received() == []
        replies = qa.read_movement_trace(page)['replies'][reply_offset:]
        assert [row[2:] for row in replies if row[0] == 73] == source_damage, replies
        assert max(i for i, row in enumerate(replies) if row[0] == 56) < max(i for i, row in enumerate(replies) if row[0] == 73)
        visible_slot(0, 0)
        expect(picker).to_have_count(0)
        probe('fatal-before-sc57', old_card, 110, 170)
        match_reserve_bounds(dead_plate, battle, [0, 240, 168, 32])
        expect(old_trigger).to_have_attribute('aria-expanded', 'true', timeout=1000)
        expect(old_card).to_have_attribute('data-face', 'back')
        expect(old_card).to_have_css('filter', 'none')
        expect(old_card).not_to_have_attribute('data-defeated', 'true')
        fatal = snapshot(page, stage, directory, f'{prefix}-fatal-hp-before-original-sc57')
    finally:
        defer_battle_frames(page, 72)

    try:
        page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 72', timeout=qa.TIMEOUT)
        assert received() == expected[:1]
        visible_slot(0, 0)
        expect(old_card).to_have_attribute('data-defeated', 'true', timeout=qa.TIMEOUT)
        expect(old_card).to_have_css('filter', 'brightness(0.5)', timeout=qa.TIMEOUT)
        expect(old_card).to_have_attribute('data-face', 'back')
        expect(picker).to_have_attribute('data-kind', 'defeated')
        expect(picker.locator('#quest-battle-change-done')).to_be_disabled()
        dimmed = snapshot(page, stage, directory, f'{prefix}-fallen-face-dims-before-original-sc72')
    finally:
        release_battle_frames(page, next_gate=58)

    try:
        page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 58', timeout=qa.TIMEOUT)
        assert received() == expected[:2]
        visible_slot(0, 0)
        expect(move_done).to_be_hidden()
        waiting = snapshot(page, stage, directory, f'{prefix}-old-slot-awaiting-original-sc58')
        page.mouse.move(*probe('leave-tab-before-sc58', battle, 400, 210)['point'])
        expect(old_trigger).to_have_attribute('aria-expanded', 'false')
    finally:
        release_battle_frames(page, next_gate=46)

    try:
        page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 46', timeout=qa.TIMEOUT)
        assert received() == expected
        visible_slot(1, restored_hp)
        expect(battle).to_have_attribute('data-turn', str(turn + 1), timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-phase', 'draw', timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-draw-state', 'awaiting-move', timeout=qa.TIMEOUT)
        expect(picker).to_have_count(0)
        expect(battle).not_to_have_attribute('data-ready-turn', str(turn + 1))
        expect(move_done).to_be_hidden()
        match_reserve_bounds(next_plate, battle, [0, 0, 168, 32])
        match_reserve_bounds(dead_plate, battle, [168, 0, 168, 32])
        if right:
            match_reserve_bounds(right.locator('img[src$="quest-battle-reserve-tab-base.png"]'), battle, [336, 0, 168, 32])
        changed = snapshot(page, stage, directory, f'{prefix}-confirmed-slot1-awaiting-original-sc46')
    finally:
        release_battle_frames(page)

    expect(battle).to_have_attribute('data-ready-turn', str(turn + 1), timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
    expect(move_done).to_be_visible()
    expect(move_done).to_be_enabled()
    visible_slot(1, restored_hp)
    replies = qa.read_movement_trace(page)['replies'][reply_offset:]
    expected_draw = [[list(map(int, fields[0].split(','))) if fields[0] else [], *fields[1:]] for fields in source_draw]
    assert [row[2:] for row in replies if row[0] in (44, 45)][-2:] == expected_draw
    assert not any(row[0] == 41 for row in replies)
    sent = sent_quest_actions(page)
    assert all(row[0] != 35 for row in sent)
    align_stage()
    hover_old_tab('re-enter-shifted-old-tab')
    expect(old_card).to_have_attribute('data-face', 'back')
    expect(old_card).to_have_css('opacity', '1')
    expect(old_card).to_have_css('filter', 'brightness(0.5)')
    match_reserve_bounds(old_card, battle, [168, 0, 168, 240])
    expect(next_card).to_have_attribute('data-face', 'front')
    expect(next_card).to_have_js_property('inert', True)
    assert sent_quest_actions(page) == sent
    confirmed = snapshot(page, stage, directory, f'{prefix}-separate-slots-after-real-turn-ready')
    return {'fatalHp': fatal, 'dimmedFace': dimmed, 'pendingClose': waiting, 'pendingReady': changed,
            'confirmed': confirmed, 'receipts': received(), 'draw': expected_draw}


def observe_q817_discards(page):
    page.evaluate("""() => {
      const arena = document.getElementById('quest-map-battle');
      const hand = document.getElementById('quest-battle-player-hand');
      const raw = window.qaQuestWire.sockets.at(-1).battleAudit;
      const start = raw.length;
      const checks = window.qaQ817Discards = [];
      const readHand = () => Array.from(hand.querySelectorAll('.quest-battle-hand-card'));
      const ids = cards => cards.map(card => Number(card.dataset.cardId));
      let previous = readHand();
      const observer = new MutationObserver(() => {
        const nodes = readHand();
        const current = ids(nodes);
        const before = ids(previous);
        for (const [command, size, own, cardId, at] of raw.slice(start)) {
          if (command !== 85 || size !== 7 || own !== 1 || checks.some(row => row.receivedAt === at)) continue;
          if (before.includes(cardId) && !current.includes(cardId)) {
            const row = {turn: Number(arena.dataset.turn), cardId, receivedAt: at, shownAt: performance.now(),
              before, after: current};
            checks.push(row);
            if (row.turn === 10) {
              const layer = document.getElementById('quest-battle-hand-discards');
              const card = layer?.querySelector('[data-card-id="62"][data-hand-discard-sequence="1"][data-sweep="discard"]');
              const tween = card?.getAnimations().map(animation => animation.effect)
                .find(effect => effect.getKeyframes().some(frame => frame.translate));
              if (card && tween) {
                const origin = [parseFloat(card.style.left), parseFloat(card.style.top)];
                const translation = tween.getKeyframes().at(-1).translate.split(' ').map(value => parseFloat(value));
                const {duration, delay} = tween.getTiming();
                const flight = row.flight = {origin, target: origin.map((value, index) => value + translation[index]),
                  duration, delay, sameNode: previous[before.indexOf(cardId)] === card,
                  inert: layer.inert && layer.getAttribute('aria-hidden') === 'true', samples: []};
                function sample(now) {
                  if (!card.isConnected) { flight.removedAt = now; return; }
                  const field = arena.getBoundingClientRect();
                  const rect = card.getBoundingClientRect();
                  flight.samples.push([rect.x + rect.width / 2 - field.x, rect.y + rect.height / 2 - field.y]);
                  requestAnimationFrame(sample);
                }
                requestAnimationFrame(sample);
              }
            }
          }
        }
        previous = nodes;
        if (checks.length === 3) observer.disconnect();
      });
      observer.observe(hand, {childList: true, subtree: true});
    }""")


def check_q817_ancient_casket(page, stage, battle, directory, done):
    manifest = page.request.get(urljoin(page.url, '/source-login/quest-feat-art/index.json'))
    assert manifest.ok
    original = manifest.json()['feats']['491']
    assert original['framesPerSecond'] == 24
    files = {frame['file'] for frame in original['frames'] if frame}
    observe_feat_sound(page, associate_skill=True)
    began = page.evaluate('performance.now()')
    initial = qa.read_movement_trace(page)
    offset = len(initial['replies'])
    audit_offset = len(initial['battleAudit'])
    clip = battle.locator('.quest-battle-feat[data-side="opponent"][data-activated-skill-id="491"]')
    qa.hold_movement_reply(page, 33, done.click, before=[110])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 110
        pending = qa.read_movement_trace(page)
        (dice,) = [p for p in pending['replies'][offset:] if p[0] == 56]
        assert dice[2:] == [1, [], [4, 5, 0, 3, 5, 3, 5, 2, 4, 3]], dice
        assert [p[0] for p in pending['battleAudit'][audit_offset:] if p[0] in (54, 55, 56, 110)] == [54, 55, 56]
        expect(clip).to_have_count(0)
        expect(battle.locator('#quest-battle-dice-roll')).to_have_count(0)
        assert page.evaluate('window.qaStarterSkillPlayback') == []
    finally:
        qa.release_movement_reply(page)

    assert page.evaluate("matchMedia('(prefers-reduced-motion: no-preference)').matches")
    image = clip.locator('img:visible')
    expect(image).to_be_visible(timeout=qa.TIMEOUT)
    frame = image.evaluate("""img => ({file: img.src.split('/').at(-1), decoded: img.complete && img.naturalWidth > 0,
      transform: getComputedStyle(img).transform})""")
    assert frame['decoded'] and frame['file'] in files, frame
    assert frame['transform'] == 'matrix(-1, 0, 0, 1, 0, 0)', frame
    image_proof = snapshot(page, stage, directory, '09-q817-turn02-original-ancient-casket-cut-in')
    page.wait_for_function('() => window.qaStarterSkillPlayback.some(cue => cue.featId === 491 && cue.played)', timeout=qa.TIMEOUT)
    (cue,) = [cue for cue in page.evaluate('window.qaStarterSkillPlayback') if cue['featId'] == 491]
    tail = qa.read_movement_trace(page)['battleAudit'][audit_offset:]
    assert [p[0] for p in tail if p[0] in (54, 55, 56, 110)] == [54, 55, 56, 110], tail
    (receipt,) = [p for p in tail if p[0] == 110]
    assert receipt[:-1] == [110, 7, 0, 491] and receipt[-1] <= cue['at'], (receipt, cue)
    return {'dice': dice, 'receipt': receipt, 'frame': frame, 'visible': image_proof, 'cue': cue, 'began': began}


def check_q817_post_dice(page, stage, battle, directory, source):
    assert source['slot'] == 1 and source['landId'] == 20133 and source['hp'][1] == [1, 1, 1], source
    hp = battle.locator('#quest-battle-opponent-hp')
    tabs = [battle.locator(f'.quest-battle-opponent-tab[data-roster-index="{index}"]') for index in range(3)]
    for index, (tab, card_id) in enumerate(zip(tabs, (1109, 1109, 20007), strict=True)):
        expect(tab).to_have_attribute('data-card-id', str(card_id))
        expect(tab).to_have_attribute('data-active', str(index == 0).lower())
        expect(tab.locator('[data-reserve-field="hp"]')).to_have_text('1')
        match_reserve_bounds(tab.locator('img[src$="quest-battle-reserve-tab-base.png"]'), battle, [168 * index, 0, 168, 32])
    expect(hp).to_have_text('1/17')
    expect(hp).to_have_attribute('data-roster-index', '0')

    original = source['replies']
    ko_index = next(index for index, row in enumerate(original) if row['opcode'] == 58)
    ready_index = next(index for index, row in enumerate(original[ko_index:], ko_index) if row['opcode'] == 46)
    first_turn = {'replies': original[:ready_index + 1], 'commands': [row for row in source['commands'] if row['turn'] == 1]}
    (original_dice,) = [row['fields'] for row in first_turn['replies'] if row['opcode'] == 56 and row['fields'][0]]
    player, attack, defense = original_dice
    expected_dice = [int(player), list(map(int, attack.split(','))), list(map(int, defense.split(',')))]
    assert len(expected_dice[1]) == 16 and len(expected_dice[2]) == 14, expected_dice
    record = {}

    def submit(turn, opcode, done):
        if opcode != 33:
            return False
        assert turn == 1
        observe_feat_sound(page, associate_skill=True)
        page.evaluate("""() => {
          const evidence = window.qaBattleMotion.casketOrder = [];
          const arena = document.getElementById('quest-map-battle');
          const observeMount = new MutationObserver(() => {
            if (!arena.querySelector('.quest-battle-feat[data-activated-skill-id="491"]')) return;
            window.qaBattleMotion.casketMount = {at: performance.now(),
              hp: Number(document.getElementById('quest-battle-opponent-hp').dataset.hp),
              comparisonPresent: Boolean(document.getElementById('quest-battle-dice-symbols'))};
            observeMount.disconnect();
          });
          observeMount.observe(arena, {childList: true});
          function collect(at) {
            const shown = node => node && !node.hidden && Number(getComputedStyle(node).opacity) > 0;
            const roll = Boolean(shown(document.getElementById('quest-battle-dice-roll')));
            const symbols = document.getElementById('quest-battle-dice-symbols');
            const comparison = Boolean(shown(symbols) && [...symbols.querySelectorAll('img')].some(shown));
            const clip = document.querySelector('.quest-battle-feat[data-activated-skill-id="491"][data-side="opponent"]');
            const image = clip?.querySelector('img');
            const file = shown(image) && image.complete && image.naturalWidth ? image.src.split('/').at(-1) : null;
            const gauge = document.getElementById('quest-battle-opponent-hp');
            const state = {roll, comparison, comparisonPresent: Boolean(symbols), clip: Boolean(clip),
              file, hp: Number(gauge?.dataset.hp), slot: gauge?.dataset.rosterIndex};
            const key = JSON.stringify(state);
            if (evidence.at(-1)?.key !== key) evidence.push({at, key, ...state});
            if (state.slot === '0') requestAnimationFrame(collect);
          }
          requestAnimationFrame(collect);
        }""")
        offset = len(qa.read_movement_trace(page)['replies'])
        clip = battle.locator('.quest-battle-feat[data-activated-skill-id="491"][data-side="opponent"] img:visible')
        roll = battle.locator('#quest-battle-dice-roll[data-state="rolling"]')
        qa.hold_movement_reply(page, 33, done.click, before=[110])
        try:
            assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 110
            pending = qa.read_movement_trace(page)['replies'][offset:]
            (dice,) = [row for row in pending if row[0] == 56]
            assert dice[2:] == expected_dice and not any(row[0] in (73, 57) for row in pending), pending
            expect(roll).to_be_visible(timeout=5000)
            expect(clip).to_have_count(0)
            expect(hp).to_have_text('1/17')
            record['rolling'] = snapshot(page, stage, directory, '06-q817-nonempty-roll-before-original-sc110')
        finally:
            defer_battle_frames(page, 57)

        try:
            page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 57', timeout=qa.TIMEOUT)
            (feat,) = [row for row in qa.read_movement_trace(page)['battleAudit'] if row[:-1] == [110, 7, 0, 491]]
            assert [row for row in qa.read_movement_trace(page)['replies'][offset:] if row[0] == 73] == [[73, 8, 0, 1, 0]]
            symbols = page.wait_for_function("""() => {
              const board = document.getElementById('quest-battle-dice-symbols');
              if (!board || Number(getComputedStyle(board).opacity) <= 0) return false;
              const cards = [...board.querySelectorAll('img')].filter(img => !img.hidden && img.complete && img.naturalWidth > 0);
              const counts = ['player', 'opponent'].map(side => cards.filter(img => img.dataset.side === side).length);
              const gauge = document.getElementById('quest-battle-opponent-hp');
              const feat = document.querySelector('.quest-battle-feat[data-activated-skill-id="491"]');
              return counts[0] === 5 && counts[1] === 3 && !feat && gauge?.dataset.hp === '1' && {at: performance.now(), counts};
            }""", timeout=6000).json_value()
            assert feat[-1] <= symbols['at'], (feat, symbols)
            record['comparison'] = {'symbols': symbols, 'image': snapshot(page, stage, directory, '06a-q817-comparison-before-ancient-casket')}
            frame = page.wait_for_function("""() => {
              const img = document.querySelector('.quest-battle-feat[data-activated-skill-id="491"][data-side="opponent"] img');
              if (!img || img.hidden || !img.complete || !img.naturalWidth) return false;
              const match = img.src.match(/\\/ancient-casket-(\\d+)\\.png$/);
              return match && Number(match[1]) >= 12 && Number(match[1]) <= 25 && {file: match[0].slice(1), at: performance.now()};
            }""", timeout=6000).json_value()
            record['illustratedFrame'] = frame
            record['feat'] = snapshot(page, stage, directory, '07-q817-ancient-casket-after-nonempty-comparison')
            expect(hp).to_have_attribute('data-hp', '0', timeout=3000)
            expect(hp).to_have_attribute('data-roster-index', '0')
            expect(tabs[0]).to_have_attribute('data-active', 'true')
            expect(tabs[1]).to_have_attribute('data-active', 'false')
            record['fatal'] = snapshot(page, stage, directory, '08-q817-damage-rendered-before-original-sc57')
        finally:
            release_battle_frames(page, next_gate=58)

        try:
            page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 58', timeout=qa.TIMEOUT)
            expect(hp).to_have_attribute('data-roster-index', '0')
            expect(battle.locator('button[data-move-command="done"]')).to_be_hidden()
            record['switchHeld'] = snapshot(page, stage, directory, '09-q817-identical-definition-before-original-sc58')
        finally:
            release_battle_frames(page, next_gate=46)

        try:
            page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 46', timeout=qa.TIMEOUT)
            expect(battle).to_have_attribute('data-turn', '2')
            expect(battle).to_have_attribute('data-phase', 'draw')
            expect(hp).to_have_attribute('data-roster-index', '1')
            expect(hp).to_have_text('1/17')
            expect(battle.locator('button[data-move-command="done"]')).to_be_hidden()
            record['readyHeld'] = snapshot(page, stage, directory, '10-q817-slot1-confirmed-before-original-sc46')
        finally:
            release_battle_frames(page)

        expect(battle).to_have_attribute('data-ready-turn', '2', timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-phase', 'move')
        expect(battle.locator('button[data-move-command="done"]')).to_be_enabled()
        expect(tabs[1]).to_have_attribute('data-active', 'true')
        expect(tabs[0]).to_have_attribute('data-active', 'false')
        expect(tabs[0].locator('[data-reserve-field="hp"]')).to_have_text('')
        expect(tabs[2].locator('[data-reserve-field="hp"]')).to_have_text('1')
        page.wait_for_function("""() => {
          const battle = document.getElementById('quest-map-battle').getBoundingClientRect();
          return [168, 0, 336].every((x, index) => {
            const tab = document.querySelector(`.quest-battle-opponent-tab[data-roster-index="${index}"]`);
            return tab && Math.abs(tab.getBoundingClientRect().x - battle.x - x) < 1;
          });
        }""", timeout=qa.TIMEOUT)
        for index, x in ((0, 168), (1, 0), (2, 336)):
            plate = 'dead' if index == 0 else 'base'
            match_reserve_bounds(tabs[index].locator(f'img[src$="quest-battle-reserve-tab-{plate}.png"]'), battle, [x, 0, 168, 32])
        trace = qa.read_movement_trace(page)
        assert [row[:-1] for row in trace['battleAudit'] if row[0] in (57, 72, 58)] == [
            [57, 12, 1, 0, '', ''], [72, 28, 0, 1, 1109, '0,0,0,0,0,0,0,0,'], [58, 2],
        ], trace['battleAudit']
        assert [row[0] for row in trace['replies'][offset:] if row[0] in (55, 56, 73, 57, 72, 58, 43, 44, 45, 46)] == [
            55, 56, 73, 57, 72, 58, 43, 44, 45, 46,
        ], trace['replies'][offset:]
        sequence = page.evaluate('window.qaBattleMotion.casketOrder')
        rolls = [row['at'] for row in sequence if row['roll']]
        comparisons = [row['at'] for row in sequence if row['comparison']]
        mount = page.evaluate('window.qaBattleMotion.casketMount')
        first_frame = next(row for row in sequence if (row['file'] or '').startswith('ancient-casket-'))
        zero = next(row for row in sequence if row['slot'] == '0' and row['hp'] == 0)
        page.wait_for_function('() => window.qaStarterSkillPlayback.some(cue => cue.featId === 491 && cue.played)', timeout=qa.TIMEOUT)
        (cue,) = [cue for cue in page.evaluate('window.qaStarterSkillPlayback') if cue['featId'] == 491]
        assert min(rolls) < min(comparisons) <= max(comparisons) <= cue['at'] <= zero['at'], sequence
        assert feat[-1] <= symbols['at'] <= cue['at'] <= first_frame['at'], sequence
        assert mount['hp'] == 1 and not mount['comparisonPresent'] and mount['at'] <= zero['at'], mount
        assert all(not row['roll'] and not row['comparisonPresent'] for row in sequence if row['clip']), sequence
        record.update(orderedPaint=sequence, firstVisibleFrame=first_frame, cue=cue, rawSkill=feat, dice=dice,
                      final=snapshot(page, stage, directory, '11-q817-same-id-replacement-next-real-move'))
        return True

    play_q817_rounds(page, battle, first_turn, submit=submit)
    return record


def check_q817_terminal_receipt(page, stage, battle, directory, done, database, avatar_id, quest, deck, source):
    inventory_id = quest[0]
    original = source['afterQuest']
    progress = original['progress']
    avatar_flag, clear_count, _ = original['avatar']
    result = battle.locator('#quest-battle-result')
    result_ok = result.locator('#quest-battle-result-ok')
    treasure = page.locator('#quest-map-treasure')
    clear = page.locator('#quest-map-settlement')
    back = page.locator('#quest-map-back')
    before_cards = qa.owned_character_cards(database, avatar_id)
    offset = len(qa.read_movement_trace(page)['replies'])

    def blocked_result():
        expect(battle).to_have_attribute('data-outcome-state', 'awaiting-settlement', timeout=4000)
        expect(result_ok.and_(battle.locator('button:visible:not(:disabled)'))).to_have_count(0)
        expect(treasure).to_have_count(0)
        expect(clear).to_have_count(0)
        expect(back).to_be_hidden()

    qa.hold_movement_reply(page, 34, done.click, before=[25])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 25
        pending = qa.read_movement_trace(page)['replies'][offset:]
        (win,) = [p for p in pending if p[0] == 41]
        (source_win,) = [p['fields'] for p in source['replies'] if p['opcode'] == 41]
        assert win == [41, 32, *source_win] and win[2] == 0, win
        (award,) = [p for p in pending if p[0] == 13]
        _, _, physical, card = award
        assert card == 1109 and physical > 0 and (physical, card) not in before_cards
        assert [p for p in pending if p[0] == 19] == [[19, 10, inventory_id, progress]]
        assert not any(p[0] in (22, 24, 25, 26, 28, 57, 72, 73) for p in pending), pending
        assert [p[0] for p in pending if p[0] in (41, 19, 13)] == [41, 19, 13], pending
        blocked_result()
        waiting = snapshot(page, stage, directory, '13-q817-terminal-award-before-original-sc25')
    finally:
        defer_battle_frames(page, 24)

    try:
        page.wait_for_function('() => window.qaQuestWire.battleFrameHold.frames[0]?.command === 24', timeout=qa.TIMEOUT)
        pending = qa.read_movement_trace(page)['replies'][offset:]
        settlement = [p for p in pending if p[0] in (25, 20, 28, 26, 22, 24)]
        assert settlement == [[25, 11, 1, 1, card], [20, 7, 1, 2, 0, 0, 0], [20, 7, 1, 2, 0, 0, 0],
                              [28, 6, clear_count], [26, 6, avatar_flag], [22, 6, inventory_id]], settlement
        blocked_result()
        expect(battle.locator('#quest-battle-player-hp')).to_have_text('13/13')
        expect(battle.locator('#quest-battle-opponent-hp')).to_have_text('17/17')
        assert qa.owned_character_cards(database, avatar_id) == before_cards | {(physical, card)}
        archive_pending = snapshot(page, stage, directory, '14-q817-terminal-chest-proof-before-original-sc24')
    finally:
        release_battle_frames(page)

    expect(battle).to_have_attribute('data-outcome-state', 'settled', timeout=qa.TIMEOUT)
    expect(result_ok).to_be_enabled(timeout=30000)
    expect(result_ok).to_have_attribute('data-confirmation', 'return')
    expect(result).to_have_attribute('data-result', '0')
    expect(treasure).to_have_count(0)
    trace = qa.read_movement_trace(page)
    replies = trace['replies'][offset:]
    assert [p for p in replies if p[0] == 24] == [[24, 7, 0, inventory_id]], replies
    assert qa.query(database, """
        SELECT quest_id, avatar_id, before_avatar_id, status, progress, deck_index, hp0, hp1, hp2
        FROM avatar_quest_inventories WHERE id = ?
    """, inventory_id) == [(817, 0, avatar_id, original['inventory'], progress, 1, 0, 0, 0)]
    assert qa.quest_inventory(database, avatar_id) == []
    assert qa.quest_deck(database, avatar_id) == deck
    assert qa.query(database, 'SELECT quest_flag, quest_clear_num FROM avatars WHERE id = ?', avatar_id) == [(avatar_flag, clear_count)]
    assert qa.query(database, """
        SELECT i.id, i.chara_card_id, d.name FROM card_inventories i
        JOIN chara_card_decks d ON d.id = i.chara_card_deck_id WHERE d.avatar_id = ? AND i.id = ?
    """, avatar_id, physical) == [(physical, card, 'Binder')]
    assert qa.query(database, """
        SELECT quest_inventory_id, finish_point, result, chara_card_id_0, chara_card_id_1, chara_card_id_2
        FROM quest_clear_logs WHERE avatar_id = ?
    """, avatar_id) == [(inventory_id, 10, 0, 30, 10, 40)]
    result_frame = snapshot(page, stage, directory, '15-q817-turn18-win-with-living-foes')
    sent = sent_quest_actions(page)
    result_ok.click()
    expect(result).to_have_count(0)
    expect(treasure).to_have_attribute('data-state', 'ready', timeout=qa.TIMEOUT)
    for field, value in {'type': 1, 'slot-type': 1, 'value': card, 'card-id': card, 'card-inventory-id': physical}.items():
        expect(treasure).to_have_attribute(f'data-{field}', str(value))
    expect(treasure.locator('#quest-map-treasure-card')).to_have_attribute('aria-label', re.compile('律法之箱'))
    expect(clear).to_have_count(0)
    treasure_ok = treasure.locator('#quest-map-treasure-ok')
    expect(treasure_ok).to_be_focused()
    chest = snapshot(page, stage, directory, '16-q817-authenticated-ark-binder-award')
    treasure_ok.click()
    expect(treasure).to_have_count(0)
    expect(clear).to_have_attribute('open', '')
    expect(clear).to_have_attribute('data-result', 'clear')
    expect(clear).to_have_attribute('data-inventory-id', str(inventory_id))
    clear_frame = snapshot(page, stage, directory, '17-q817-local-quest-clear')
    clear.locator('#quest-map-settlement-ok').click()
    expect(clear).to_be_hidden()
    expect(back).to_be_focused()
    view = page.locator('#quest-map-view')
    expect(view).to_have_attribute('data-map-id', '31', timeout=qa.TIMEOUT)
    expect(view.locator('button[data-map-id="31"]')).to_be_enabled()
    expect(page.locator('#quest-map-progress')).to_have_text('0/60')
    expect(page.locator('#quest-map-capacity')).to_have_text('0/4')
    qa.music(page, 'quest', 'ulbgm03.mp3')
    assert sent_quest_actions(page) == sent
    assert qa.owned_character_cards(database, avatar_id) == before_cards | {(physical, card)}
    unlocked = snapshot(page, stage, directory, '18-q817-unlocked-map31-after-local-confirmations')
    return {'beforeTreasure': waiting, 'beforeArchive': archive_pending, 'win': result_frame, 'award': award,
            'chest': chest, 'clear': clear_frame, 'unlockedMap': unlocked, 'replies': replies}


def check_q817_terminal(page, stage, battle, directory, database, avatar_id, quest, deck, source):
    assert source['slot'] == 10 and source['result'] == 0 and source['turn'] == 18, source
    assert source['finalHp'] == [[13, 15, 14], [0, 17, 22]], source['finalHp']
    proof = {}
    original = source['replies']
    boundary = next(i for i, row in enumerate(original) if row['opcode'] == 58)
    draw = next(i for i, row in enumerate(original[boundary:], boundary) if row['opcode'] == 46)
    through_ko = {'replies': original[:draw + 1]}
    trace = qa.read_movement_trace(page)
    reply_offset = max(i for i, row in enumerate(trace['replies']) if row == [128, 3, 10])
    audit_offset = len(trace['battleAudit'])

    def before_turn(turn):
        page.emulate_media(reduced_motion='no-preference' if turn in (2, 10, 15, 18) else 'reduce')
        if turn == 11:
            samples = page.evaluate('window.qaQ817Discards')
            assert [(row['turn'], row['cardId']) for row in samples] == [(10, 62)], samples
            flight = samples[0]['flight']
            assert flight['sameNode'] and flight['inert'] and flight['target'] == [40, 105], flight
            assert all(abs(actual - expected) < 1 for actual, expected in zip(flight['origin'], (502, 512), strict=True)), flight
            assert abs(flight['duration'] - 200 / 1.7) < .01 and abs(flight['delay'] - 240 / 1.7) < .01, flight
            assert flight['removedAt'] > samples[0]['shownAt'] and len(flight['samples']) > 1, flight
            first, *rest = flight['samples']
            assert any(first[0] - x > 160 and first[1] - y > 140 for x, y in rest), flight
            print('Q817 turn 10 discarded authentic card 62 with the full deck-bound flight.', flush=True)

    def submit(turn, opcode, done):
        if (turn, opcode) == (2, 33):
            proof['ancientCasket'] = check_q817_ancient_casket(page, stage, battle, directory, done)
            print('Q817 turn 2 played the authenticated Ancient Casket cut-in and cue.', flush=True)
            return True
        if (turn, opcode) == (15, 33):
            proof['knockout'] = check_foe_replacement(page, stage, battle, directory, through_ko, turn, opcode, done,
                                                      foe=1109, restored_hp=17, right_foe=20007,
                                                      reply_offset=reply_offset, audit_offset=audit_offset, prefix='10-q817')
            print('Q817 turn 15 confirmed same-ID foe replacement and the next genuine Move.', flush=True)
            return True
        if (turn, opcode) == (18, 34):
            proof['terminal'] = check_q817_terminal_receipt(page, stage, battle, directory, done, database,
                                                            avatar_id, quest, deck, source)
            print('Q817 turn 18 verified result, Binder reward, clear, and map 31.', flush=True)
            return True
        return False

    observe_q817_discards(page)
    play_q817_rounds(page, battle, source, before_turn=before_turn, submit=submit)
    motion = page.evaluate('window.qaQ817Discards')
    expected = [(10, 62), (16, 30), (17, 61)]
    audit = qa.read_movement_trace(page)['battleAudit'][audit_offset:]
    assert [p[:-1] for p in audit if p[0] == 85 and p[2] == 1] == [[85, 7, 1, card] for _, card in expected]
    assert [(row['turn'], row['cardId']) for row in motion] == expected, motion
    for sample in motion:
        assert sample['after'] == [card for card in sample['before'] if card != sample['cardId']], sample
        assert sample['receivedAt'] <= sample['shownAt'], sample
    proof['discards'] = motion
    assert {'ancientCasket', 'knockout', 'terminal'} <= proof.keys()
    stages = page.evaluate('window.qaBattleMotion.stages')
    empty_attack = [sample for sample in stages if sample.get('turn') == '2' and sample.get('exchangeIndex') == '2'
                    and sample['at'] >= proof['ancientCasket']['began']]
    assert empty_attack and all(not sample['dice'] for sample in empty_attack), empty_attack
    return proof


def check_battlefield_passive_badge(page, stage, battle, directory, prefix, *, side, card_id, passive_id, passive_no, name, caption,
                                    index=0, enabled=True):
    badge = battle.locator(f'#quest-battle-passives .quest-battle-passive-row[data-side="{side}"][data-passive-no="{passive_no}"]')
    expect(badge).to_have_count(1)
    expect(badge).to_have_attribute('data-card-id', str(card_id))
    expect(badge).to_have_attribute('data-roster-index', '0')
    expect(badge).to_have_attribute('data-passive-id', str(passive_id))
    state = 'on' if enabled else 'off'
    expect(badge).to_have_attribute('data-passive-state', state)
    foe = side == 'opponent'
    offset = index * 16
    label = badge.locator('button.quest-battle-passive-name')
    expect(label).to_have_text(name)
    expect(label).to_have_css('text-align', 'right' if foe else 'left')
    label_bounds = match_reserve_bounds(label, battle, [610 if foe else 20, 100 + offset, 130, 20])
    art = badge.locator(f'img.quest-battle-passive-bar[src$="/passive-bar-{state}.png"]')
    expect(art).to_have_js_property('naturalWidth', 117)
    expect(art).to_have_js_property('naturalHeight', 16)
    expect(art).to_have_css('transform', 'matrix(-1, 0, 0, 1, 0, 0)' if foe else 'none')
    art_bounds = match_reserve_bounds(art, battle, [641 if foe else 2, 110 + offset, 117, 16])

    sent = sent_quest_actions(page)
    board = battle.bounding_box()
    hover = [723 if foe else 35, 109 + offset]
    hit = [board['x'] + hover[0], board['y'] + hover[1]]
    assert label.evaluate('(label, [x, y]) => label.contains(document.elementFromPoint(x, y))', hit)
    page.mouse.move(*hit)
    tooltip = badge.locator('.quest-battle-passive-tooltip')
    expect(tooltip).to_have_text(caption)
    assert tooltip.text_content() == caption
    expect(tooltip).to_be_visible()
    expect(battle.locator('#quest-battle-passives [role="tooltip"]:visible')).to_have_count(1)
    expect(tooltip).to_have_attribute('role', 'tooltip')
    expect(tooltip).to_have_css('opacity', '0.8')
    expect(tooltip).to_have_css('border-top-color', 'rgb(76, 225, 255)' if enabled else 'rgb(255, 255, 255)')
    expect(tooltip).to_have_css('color', 'rgb(255, 255, 255)' if enabled else 'rgb(187, 187, 187)')
    box = tooltip.bounding_box()
    edge = box['x'] - board['x'] + (box['width'] if foe else 0)
    assert abs(edge - (675 if foe else 85)) < 1, box
    assert abs(box['y'] - board['y'] - 110 - offset) < 1 and abs(box['height'] - 20) < 1, box
    frame = snapshot(page, stage, directory, prefix)
    page.mouse.move(board['x'] + 590, board['y'] + 140)
    expect(tooltip).to_be_hidden()
    expect(badge).to_have_attribute('data-passive-state', state)
    assert sent_quest_actions(page) == sent
    return {'cardId': card_id, 'passiveId': passive_id, 'passiveNo': passive_no, 'state': state, 'caption': caption,
            'labelBounds': label_bounds, 'artBounds': art_bounds, 'hover': hover, 'image': frame}


def check_mixed_passive_opening(page, stage, battle, directory, source):
    assert (source['slot'], source['landId'], source['stage'], source['enemy']) == (1, 201, 11, 201), source
    start = source['replies']
    ready = next(index for index, row in enumerate(start) if row['opcode'] == 46)
    activation_fields = (115, 92, 87, 116)
    ready_codes = (115, 92, 43, 44, 87, 116, 45, 46)
    expected = [[row['opcode'], len(row['bodyHex']) // 2, int(row['fields'][0]), *row['fields'][1:]]
                if row['opcode'] in activation_fields else [row['opcode'], len(row['bodyHex']) // 2]
                for row in start[:ready + 1] if row['opcode'] in ready_codes]
    assert [row[0] for row in expected] == [115, 92, 115, 43, 44, 87, 116, 45, 46], expected
    assert expected[0] == [115, 7, 1, 1] and expected[2] == [115, 7, 1, 35], expected
    assert expected[1][2] == 1 and expected[1][3].split(',')[8:9] == ['39'], expected[1]
    _, _, own, card_ids, mask, count = expected[5]
    extras = [int(identifier) for identifier in card_ids.split(',')]
    assert own and count == len(extras) == 2 and expected[6] == [116, 7, 1, 1], expected

    def opening_wire():
        return [row[:-1] for row in qa.read_movement_trace(page)['battleAudit'] if row[0] in ready_codes]

    rows = battle.locator('#quest-battle-passives .quest-battle-passive-row[data-side="player"]')
    assert opening_wire() == expected[:-1], opening_wire()
    page.wait_for_function("""() => {
      const battle = document.getElementById('quest-map-battle');
      const badges = battle?.querySelectorAll('#quest-battle-passives .quest-battle-passive-row[data-side="player"]');
      return battle?.dataset.drawCommand === '44' && badges?.length === 2 && [...badges].every(badge =>
        badge.dataset.passiveState === 'on' && Number(getComputedStyle(badge).opacity) > .98 && badge.querySelector('img')?.naturalWidth > 0);
    }""", timeout=3000)
    both = snapshot(page, stage, directory, '03-q1-both-passives-on-during-normal-refill')
    draw = check_draw(page, stage, battle, directory, extra_action_refill=(extras, mask, 0))
    assert opening_wire() == expected, opening_wire()
    assert rows.evaluate_all('rows => rows.map(({dataset}) => [+dataset.passiveId, +dataset.passiveNo, dataset.passiveSource])') == [
        [1, 1, 'innate'], [39, 35, 'weapon'],
    ]
    expect(battle).to_have_attribute('data-ready-turn', '1')
    expect(battle.locator('#quest-battle-player-hp[data-card-id="2001"]')).to_have_text('14/14')
    expect(battle.locator('.quest-battle-stand[data-side="player"]')).to_have_attribute('data-stand-source-card-id', '2001')

    sent = sent_quest_actions(page)
    innate = check_battlefield_passive_badge(page, stage, battle, directory, '07-q1-imperial-tactics-off',
                                            side='player', card_id=2001, passive_id=1, passive_no=1, name='帝國戰術',
                                            caption='在每回合開始時抽2張牌。', enabled=False)
    weapon = check_battlefield_passive_badge(page, stage, battle, directory, '07-q1-curse-sigil-stays-on',
                                            side='player', card_id=2001, passive_id=39, passive_no=35, name='咒印符',
                                            caption='自身受到的異常狀態回合數，延長1回合', index=1)
    assert rows.evaluate_all('rows => rows.map(({dataset}) => [dataset.passiveSource, dataset.passiveState])') == [
        ['innate', 'off'], ['weapon', 'on'],
    ]
    board = battle.bounding_box()
    first, second = rows.locator('[role="tooltip"]').all()
    page.mouse.move(board['x'] + 35, board['y'] + 109)
    expect(first).to_be_visible()
    expect(second).to_be_hidden()
    page.mouse.move(board['x'] + 35, board['y'] + 118)
    expect(second).to_be_visible()
    expect(first).to_be_hidden()
    overlap = snapshot(page, stage, directory, '08-q1-left-overlap-hands-off-to-weapon-tooltip')
    page.mouse.move(board['x'] + 190, board['y'] + 155)
    expect(second).to_be_hidden()

    card = battle.locator('#quest-battle-player-character[data-card-id="2001"]')
    flip = card.locator('.quest-battle-character-flip')
    flip.click(position={'x': 84, 'y': 180})
    expect(card).to_have_attribute('data-face', 'back')
    expect(card).to_have_attribute('data-skill-tab', 'active')
    card.locator('button[data-skill-switch="passive"]').click()
    expect(card).to_have_attribute('data-face', 'back')
    expect(card).to_have_attribute('data-skill-tab', 'passive')
    intrinsic = card.locator('button[data-passive-id="1"][data-passive-index="0"]')
    expect(card.locator('button[data-passive-id]')).to_have_count(1)
    expect(intrinsic).to_have_attribute('aria-pressed', 'true')
    expect(intrinsic.locator('.quest-battle-character-passive-name')).to_have_text('帝國戰術')
    description = card.locator('.quest-battle-character-description[data-passive-id="1"]')
    expect(description).to_be_visible()
    assert description.text_content() == '在每回合開始時抽2張牌。\n千錘百鍊的智略可以隨心所欲的操縱戰場。'
    reverse = snapshot(page, stage, directory, '09-q1-card-reverse-intrinsic-passive')
    flip.click(position={'x': 84, 'y': 180})
    expect(card).to_have_attribute('data-face', 'front')
    expect(battle).to_have_attribute('data-phase', 'move')
    assert sent_quest_actions(page) == sent
    return draw, {'opening': expected, 'bothOn': both, 'innateOff': innate, 'weaponOn': weapon,
                  'overlap': overlap, 'reverse': reverse}


def check_mixed_draw_turn(page, source, turn, survivors):
    def refill(fields, kind):
        ids, mask, _ = fields
        return [[int(card_id), bool(mask & (1 << index)), kind] for index, card_id in enumerate(filter(None, ids.split(',')))]

    replies = source['replies']
    start = next(index for index, row in enumerate(replies) if row['opcode'] == 43 and row['fields'] == [turn])
    end = next(index for index, row in enumerate(replies[start:], start) if row['opcode'] == 46)
    batches = {row['opcode']: row['fields'] for row in replies[start:end] if row['opcode'] in (44, 87, 45)}
    normal = refill(batches[44], 'action')
    assert batches[87][0] is True
    bonus = refill(batches[87][1:], 'action')
    events = refill(batches[45], 'event')
    full_hand = survivors + normal + bonus + events
    regular_ids = [card[0] for card in survivors + normal]
    bonus_ids = [card[0] for card in survivors + normal + bonus]
    final_ids = [card[0] for card in full_hand]
    event_ids = [card[0] for card in events]
    assert len(event_ids) == 1, batches

    audit = qa.read_movement_trace(page)['battleAudit']
    first = [index for index, row in enumerate(audit) if row[0] == 43][turn - 1]
    ready = next(index for index, row in enumerate(audit[first:], first) if row[0] == 46)
    actual = [row for row in audit[first:ready + 1] if row[0] in (43, 44, 87, 116, 45, 46)]
    assert [row[0] for row in actual] == [43, 44, 87, 116, 45, 46], actual
    assert actual[2][2:-1] == [int(batches[87][0]), *batches[87][1:]], actual
    assert actual[3][:-1] == [116, 7, 1, 1], actual
    page.wait_for_function("""turn => window.qaStagedDraw.frames.some(frame => frame.turn === turn && frame.phase === 'move')
      && window.qaStagedDraw.sounds.some(sound => sound.turn === turn && sound.phase === 'move' && sound.file === 'ulse12.mp3')""",
                           arg=turn, timeout=3000)
    evidence = page.evaluate('window.qaStagedDraw')
    timeline = [row for row in evidence['commands'] if row['turn'] == turn]
    assert [row['command'] for row in timeline] == [44, 87, 116, 45], timeline
    frames = [row for row in evidence['frames'] if row['turn'] == turn]
    before_move = [row for row in frames if row['phase'] == 'draw']
    on = [[1, 'on'], [35, 'on']]
    off = [[1, 'off'], [35, 'on']]
    assert any(row['command'] == 44 and row['hand'] == regular_ids and row['badges'] == on for row in before_move), before_move
    assert any(row['command'] == 87 and row['hand'] == bonus_ids and row['badges'] == on for row in before_move), before_move
    assert any(row['command'] == 45 and row['hand'] == final_ids and row['badges'] == off for row in before_move), before_move
    if turn == 1:
        assert any(row['drawState'] == 'awaiting-move' and row['hand'] == final_ids for row in before_move), before_move
    event_frames = [event for row in before_move if row['command'] == 45 for event in row['events'] if event['id'] in event_ids]
    assert any(0 < event['alpha'] < 1 for event in event_frames), event_frames
    assert len({(event['x'], event['y']) for event in event_frames if event['alpha'] > 0}) == 1, event_frames
    assert not any(row['move'] for row in before_move) and frames[-1]['phase'] == 'move' and frames[-1]['move'], frames
    assert frames[-1]['hand'] == final_ids and frames[-1]['badges'] == off, frames[-1]

    sounds = [row for row in evidence['sounds'] if row['turn'] == turn]
    throws = [row for row in sounds if row['phase'] == 'draw' and row['file'] == 'ulse06.mp3']
    assert [item['command'] for item in throws] == [44] * (len(normal) + batches[44][-1]) + [87] * len(bonus), throws
    for command in (44, 87):
        times = [sound['at'] for sound in throws if sound['command'] == command]
        assert all(150 <= right - left <= 500 for left, right in zip(times, times[1:])), times
    phase_cues = [row for row in sounds if row['file'] == 'ulse12.mp3' and row['phase'] in ('draw', 'move')]
    assert [row['phase'] for row in phase_cues] == ['draw', 'move'], phase_cues
    assert actual[1][-1] <= phase_cues[0]['at'] <= throws[0]['at'] and actual[-1][-1] <= phase_cues[1]['at'], phase_cues

    movements = page.evaluate('Object.values(window.qaBattleMotion.deals)')
    flew = {}
    for command, cards in ((44, normal), (87, bonus)):
        identities = {card[0] for card in cards}
        for track in movements:
            samples = [sample for sample in track if sample['turn'] == turn and sample['command'] == command
                       and sample['cardId'] in identities and sample['opacity'] > .1]
            if len(samples) >= 2 and samples[-1]['position'][1] - samples[0]['position'][1] > 150:
                flew.setdefault(command, []).append([samples[0], samples[-1]])
        if identities:
            assert flew.get(command), (command, identities)
    return full_hand, {'wire': actual, 'frames': frames, 'sounds': sounds, 'commands': timeline, 'flights': flew}


def check_stock_reshuffle(page, stage, battle, directory, source, plan):
    (shuffle,) = plan['reshuffles']
    original = shuffle['reply']
    turn = original['turn']
    (replacement,) = original['fields']
    assert original['opcode'] == 101 and shuffle['before']['stock'] == 0
    assert replacement > 0 and sorted(original['stockIds']) == sorted(shuffle['before']['discardIds'])
    start = next(i for i, row in enumerate(source['replies']) if row['opcode'] == 43 and row['fields'] == [turn])
    end = next(i for i, row in enumerate(source['replies'][start:], start) if row['opcode'] == 46)
    raw = [row for row in source['replies'][start:end + 1] if row['opcode'] in (43, 44, 45, 46, 87, 101, 116)]
    order = [row['opcode'] for row in raw]
    assert order == [43, 101, 44, 87, 116, 45, 46], raw
    prior = raw[0]['actionStock']
    rebuild = prior + replacement
    regular_ids, _, opposing = raw[2]['fields']
    bonus_side, bonus_ids, _, bonus_size = raw[3]['fields']
    regular_ids = [int(card) for card in regular_ids.split(',') if card]
    bonus_ids = [int(card) for card in bonus_ids.split(',') if card]
    after_regular = rebuild - len(regular_ids) - opposing
    assert bonus_side and len(bonus_ids) == bonus_size
    final_stock = after_regular - bonus_size
    assert (after_regular, final_stock, final_stock) == tuple(raw[i]['actionStock'] for i in (2, 3, 6))
    changed_hand = regular_ids + bonus_ids
    reused = set(changed_hand).intersection(original['stockIds'])
    used_earlier = {row['fields'][0] for row in source['commands'] if row['opcode'] == 24 and row['turn'] < turn}
    assert reused.intersection(used_earlier), (reused, used_earlier)

    deck = battle.locator('#quest-battle-deck-stock')
    count = battle.locator('#quest-battle-deck-count')
    hand = battle.locator(f'{HAND} .quest-battle-hand-card')
    foe_hand = battle.locator('#quest-battle-opponent-hand')
    foe_table = battle.locator(TABLE)
    move = battle.locator('button[data-move-command="done"]')
    proof = {'round': turn, 'actualEmptyStock': shuffle['before'], 'additiveStock': [prior, rebuild, after_regular, final_stock],
             'reusedCards': sorted(reused)}
    prefix = [row for row in source['commands'] if (row['turn'] or 0) < turn]
    last = prefix[-1]['opcode']

    def submit(round_number, opcode, done):
        if round_number != turn - 1 or opcode != last:
            return False
        qa.hold_movement_reply(page, opcode, done.click, before=[101])
        try:
            assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 101
            expect(battle).to_have_attribute('data-turn', str(turn), timeout=qa.TIMEOUT)
            expect(battle).to_have_attribute('data-phase', 'draw')
            page.emulate_media(reduced_motion='no-preference')
            expect(deck).to_have_attribute('data-count', str(prior))
            expect(count).to_have_text(str(prior))
            expect(hand).to_have_count(len(original['duelSnapshot'][0]['hand']))
            expect(move).to_be_hidden()
            expect_covered(foe_hand)
            expect_covered(foe_table)
            assert not any(row[0] == 101 for row in qa.read_movement_trace(page)['battleAudit'])
            proof['before'] = snapshot(page, stage, directory, '07-quest-remaining-old-stock-before-sc101')
        finally:
            qa.release_movement_reply(page)
        page.wait_for_function("""threshold => {
          const stage = document.getElementById('quest-map-battle');
          return stage.dataset.drawCommand === '101' && +stage.querySelector('#quest-battle-deck-stock').dataset.count >= threshold;
        }""", arg=prior + replacement // 2, timeout=qa.TIMEOUT)
        proof['building'] = snapshot(page, stage, directory, '08-quest-sc101-building-the-original-stock')
        return True

    page.emulate_media(reduced_motion='reduce')
    play_q817_rounds(page, battle, {'commands': prefix, 'replies': source['replies']}, submit=submit)
    expect(battle).to_have_attribute('data-ready-turn', str(turn), timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
    expect(move).to_be_enabled()
    expect(deck).to_have_attribute('data-count', str(final_stock))
    expect(count).to_have_text(str(final_stock))
    ready = plan['firstPlayAfter']['refill']
    assert ready['turn'] == turn and ready['actionStock'] == final_stock
    cards = [[row['id'], row['up'], 'event' if row['event'] else 'action'] for row in ready['duelSnapshot'][0]['hand']]
    qa.check_dealt_cards(hand, cards)
    trace = qa.read_movement_trace(page)
    ready_index = max(i for i, row in enumerate(trace['replies']) if row[0] == 46)
    qa.check_opponent_backs(page, ready['duelSnapshot'][1]['handSize'], since=ready_index + 1)
    expect_covered(foe_hand)
    expect_covered(foe_table)
    audit = trace['battleAudit']
    audit_start = [i for i, row in enumerate(audit) if row[0] == 43][turn - 1]
    audit_end = next(i for i, row in enumerate(audit[audit_start:], audit_start) if row[0] == 46)
    actual = [row for row in audit[audit_start:audit_end + 1] if row[0] in order]
    assert [row[0] for row in actual] == order, actual
    assert actual[1][:-1] == [101, 3, replacement], actual[1]
    assert actual[3][2:-1] == [int(bonus_side), *raw[3]['fields'][1:]], actual[3]
    assert actual[4][:-1] == [116, 7, *raw[4]['fields']], actual[4]
    target = max(i for i, row in enumerate(trace['replies']) if row == [43, 3, turn])
    for original_batch in (raw[2], raw[5]):
        ids, mask, foe_count = original_batch['fields']
        expected_batch = [original_batch['opcode'], len(original_batch['bodyHex']) // 2,
                          [int(card) for card in ids.split(',') if card], mask, foe_count]
        assert expected_batch in trace['replies'][target:ready_index], expected_batch

    staged = page.evaluate('window.qaStagedDraw')
    frames = [row for row in staged['frames'] if row['turn'] == turn]
    builds = [row for row in frames if row['command'] == 101]
    rebuild_frames = [row for row in staged['stock'] if row['turn'] == turn and row['command'] == 101]
    stock_steps = [row['count'] for row in rebuild_frames]
    assert builds and stock_steps and prior < stock_steps[0] < rebuild and stock_steps[-1] == rebuild, stock_steps
    assert stock_steps == sorted(stock_steps) and len(set(stock_steps)) >= 3, stock_steps
    old_hand = [row['id'] for row in original['duelSnapshot'][0]['hand']]
    assert all(row['hand'] == old_hand and row['phase'] == 'draw' and not row['move'] for row in builds), builds
    assert any(row['command'] == 44 and row['deck'] == after_regular and row['hand'] == old_hand + regular_ids for row in frames)
    assert any(row['command'] == 87 and row['deck'] == final_stock and row['hand'] == old_hand + changed_hand for row in frames)
    scene_commands = [row['command'] for row in staged['commands'] if row['turn'] == turn]
    assert scene_commands == order[1:-1], scene_commands
    assert not any(row['move'] for row in frames if row['phase'] == 'draw')
    sounds = [row for row in staged['sounds'] if row['turn'] == turn]
    starts = [row for row in sounds if row['file'] in ('ulse05_a.mp3', 'ulse05_b.mp3') and row['command'] == 101]
    throws = [row for row in sounds if row['file'] == 'ulse06.mp3' and row['command'] in (44, 87)]
    assert {row['file'] for row in starts} == {'ulse05_a.mp3', 'ulse05_b.mp3'} and throws, sounds
    assert actual[1][-1] <= min(row['at'] for row in starts) < throws[0]['at']
    assert rebuild_frames[-1]['at'] <= throws[0]['at']
    flights = page.evaluate('Object.values(window.qaBattleMotion.deals)')
    recycled_flights = []
    for track in flights:
        visible = [row for row in track if row['turn'] == turn and row['cardId'] in reused and row['opacity'] > .1]
        if len(visible) >= 2 and visible[0]['position'][1] < 250 and visible[-1]['position'][1] > 420:
            recycled_flights.append(visible)
    assert recycled_flights and min(row[0]['at'] for row in recycled_flights) >= rebuild_frames[-1]['at'], recycled_flights
    proof.update(wire=actual, frames=frames, rebuildFrames=rebuild_frames, sounds=sounds, recycledFlights=recycled_flights, hand=cards,
                 restored=snapshot(page, stage, directory, '09-quest-recycled-physical-cards-at-move'))

    next_move = [row for row in source['commands'] if row['turn'] == turn]
    play_q817_rounds(page, battle, {'commands': next_move, 'replies': source['replies']})
    received = [row for row in qa.read_movement_trace(page)['replies'][ready_index:] if row[0] == 48]
    move_receipt = plan['firstPlayAfter']['move']
    assert move_receipt['fields'][2:6] == ['', '', '', ''] and len(received) == 1
    assert received[0][2:] == [*move_receipt['fields'][:2], [], [], *move_receipt['fields'][6:]], received
    assert qa.read_movement_trace(page)['readySends'] == [['settled', 'complete']]
    proof['continued'] = snapshot(page, stage, directory, '10-quest-original-move-after-reshuffle')
    return proof


def check_own_chance_reshuffle(page, stage, battle, directory, source, plan):
    chance = plan['ownChance']
    phase = chance['phase']
    in_move = phase == 'move'
    place = chance['command']
    turn, physical = place['turn'], place['fields'][0]
    assert (turn, physical) == (6, 925) and plan['confirmedFollowingMove']
    assert place['opcode'] == {'move': 24, 'attack': 28, 'defense': 30}[phase] and place['fields'] == [925, 0, True]
    added, original, used, dealt = chance['replies']
    assert [row['opcode'] for row in (added, original, used, dealt)] == [61 if in_move else 65, 101, 84, 102]
    assert added['fields'] == [True, 0, physical] and used['fields'] == [True, physical]
    (shuffle,) = plan['reshuffles']
    assert shuffle['reply'] == original and shuffle['before']['stock'] == 0
    assert sorted(original['stockIds']) == sorted(shuffle['before']['discardIds'])
    assert len({row['tick'] for row in (added, original, used, dealt)}) == 1
    player, ids, mask, amount = dealt['fields']
    new_ids = list(map(int, ids.split(',')))
    assert player and amount == len(new_ids) == len(set(new_ids)) == 5
    before_stock = chance['beforeStock']
    rebuilt = before_stock + original['fields'][0]
    after_stock = rebuilt - amount
    assert [before_stock, rebuilt, after_stock] == ([3, 45, 40] if in_move else [3, 51, 46])
    assert after_stock == chance['afterStock'] == dealt['actionStock']

    def hand_cards(receipt):
        return [[row['id'], row['up'], 'event' if row['event'] else 'action']
                for row in receipt['duelSnapshot'][0]['hand']]

    def wire_row(packet):
        return [packet['opcode'], len(packet['bodyHex']) // 2,
                *(int(value) if isinstance(value, bool) else value for value in packet['fields'])]

    survivors, opened = hand_cards(added), hand_cards(dealt)
    draws = [[card, bool(mask & (1 << index)), 'action'] for index, card in enumerate(new_ids)]
    assert chance['beforeHand'] == [physical, *(row[0] for row in survivors)]
    assert chance['afterHand'] == [row[0] for row in opened] and opened == survivors + draws
    assert set(new_ids).intersection(original['stockIds'])
    commands = source['commands']
    placement = commands.index(place)
    page.emulate_media(reduced_motion='reduce')
    if in_move:
        prefix = [row for row in commands[:placement] if (row['turn'] or 0) < turn]
        play_q817_rounds(page, battle, {'commands': prefix, 'replies': source['replies']})
        expect(battle).to_have_attribute('data-ready-turn', str(turn), timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
        (direction,) = [row['fields'][0] for row in commands[:placement] if row['opcode'] == 23 and row['turn'] == turn]
        select_battle_movement(page, battle, direction, [])
    else:
        play_q817_rounds(page, battle, {'commands': commands[:placement], 'replies': source['replies']})
    page.emulate_media(reduced_motion='no-preference')
    phase_attr = 'data-phase' if in_move else 'data-exchange-phase'
    category = 'movement' if in_move else 'combat'
    expect(battle).to_have_attribute(phase_attr, phase, timeout=qa.TIMEOUT)
    if not in_move:
        expect(battle).to_have_attribute('data-exchange-index', '1' if phase == 'attack' else '2')

    hand = battle.locator(f'{HAND} .quest-battle-hand-card')
    chance_card = battle.locator(f'{HAND} [data-card-id="{physical}"]')
    table = battle.locator('#quest-battle-player-table')
    on_table = table.locator(f'[data-card-id="{physical}"]')
    discarded = battle.locator(f'#quest-battle-hand-discards [data-card-id="{physical}"]')
    stock = battle.locator('#quest-battle-deck-stock')
    count = battle.locator('#quest-battle-deck-count')
    foe_hand = battle.locator('#quest-battle-opponent-hand')
    foe_table = battle.locator(TABLE)
    reveal = battle.locator('#quest-battle-exchange[data-reveal-stage="final"]')
    done = battle.locator(f'button[data-{("move" if in_move else "combat")}-command="done"]')
    hp = battle.locator('#quest-battle-player-hp')
    foe_count = added['duelSnapshot'][1]['handSize']

    def check_stock(value):
        expect(stock).to_have_attribute('data-count', str(value), timeout=qa.TIMEOUT)
        expect(count).to_have_text(str(value))

    def check_foe():
        expect(foe_hand.locator('canvas[aria-hidden="true"]')).to_have_count(foe_count)
        expect_covered(foe_hand)
        expect_covered(foe_table)
        expect(reveal).to_have_count(0)

    def await_gate(code):
        page.wait_for_function('code => window.qaQuestWire.battleFrameHold.frames[0]?.command === code',
                               arg=code, timeout=qa.TIMEOUT)

    before = qa.read_movement_trace(page)
    reply_offset, audit_offset = len(before['replies']), len(before['battleAudit'])

    def receipt_rows():
        return [row for row in qa.read_movement_trace(page)['battleAudit'][audit_offset:] if row[0] in (101, 84, 102)]

    hand.evaluate_all('cards => { window.qaOwnChanceBefore = cards; }')
    qa.check_dealt_cards(hand, [[physical, True, 'event'], *survivors])
    check_stock(before_stock)
    check_foe()
    expect(hp).to_have_text('14/14')
    observe_event_card_use(page)
    observe_chance_draw(page, new_ids)
    primary = chance_card.locator('.quest-battle-card-primary')
    expect(primary).to_be_enabled()
    qa.hold_movement_reply(page, place['opcode'], lambda: primary.click(position={'x': 27, 'y': 18}), before=[101])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 101
        expect(chance_card).to_have_count(0)
        expect(on_table).to_be_visible()
        assert on_table.evaluate('node => node === window.qaOwnChanceBefore[0]')
        check_stock(before_stock)
        check_foe()
        assert not receipt_rows()
        before_rebuild = snapshot(page, stage, directory, f'04-q1-{phase}-chance-placed-before-original-sc101')
    finally:
        defer_battle_frames(page, 84)

    try:
        await_gate(84)
        assert [row[:-1] for row in receipt_rows()] == [wire_row(original)]
        check_stock(before_stock)
        expect(on_table).to_be_visible()
        assert page.evaluate('window.qaEventCardUse') == {'cards': [], 'sounds': []}
    finally:
        release_battle_frames(page, next_gate=102)

    try:
        await_gate(102)
        expect(battle).to_have_attribute('data-extra-deal-state', 'rebuilding')
        expect(battle).to_have_attribute('data-extra-deck-rebuild-sequence', re.compile(r'^\d+$'))
        page.wait_for_function("""([old, peak]) => {
          const count = Number(document.getElementById('quest-battle-deck-stock')?.dataset.count);
          return count > old && count < peak;
        }""", arg=[before_stock, rebuilt], timeout=qa.TIMEOUT)
        expect(on_table).to_be_visible()
        assert on_table.evaluate('node => node === window.qaOwnChanceBefore[0]')
        assert not page.evaluate('Object.keys(window.qaChanceDraw.cards).length')
        in_progress = snapshot(page, stage, directory, f'05-q1-{phase}-rebuilding-before-chance-card-consumption')
        check_stock(rebuilt)
        expect(on_table).to_have_count(0, timeout=qa.TIMEOUT)
        expect(discarded).to_have_count(0, timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-extra-deal-state', 'awaiting-cards')
        qa.check_dealt_cards(hand, survivors)
        assert not page.evaluate('Object.keys(window.qaChanceDraw.cards).length')
        assert [row[:-1] for row in receipt_rows()] == [wire_row(original), wire_row(used)]
        check_foe()
        before_draw = snapshot(page, stage, directory, f'06-q1-{phase}-chance-consumed-awaiting-original-sc102')
    finally:
        release_battle_frames(page)

    expect(battle).to_have_attribute('data-extra-deal-state', 'settled', timeout=qa.TIMEOUT)
    check_stock(after_stock)
    qa.check_dealt_cards(hand, opened)
    assert hand.evaluate_all('(cards, size) => cards.slice(0,size).every((node,index) => node === window.qaOwnChanceBefore[index+1])',
                             len(survivors))
    check_foe()
    expect(done).to_be_enabled()
    audit = receipt_rows()
    assert [row[:-1] for row in audit] == list(map(wire_row, (original, used, dealt))), audit
    trace = qa.read_movement_trace(page)
    assert trace[category][len(before[category]):] == [[place['opcode'], physical, 0, 1]]
    assert [row for row in trace['replies'][reply_offset:] if row[:3] == [added['opcode'], 8, 1]] == [wire_row(added)]
    assert not any(row[0] in (48, 55) for row in trace['replies'][reply_offset:])
    motion = page.evaluate('() => { window.qaChanceDraw.finished = true; return window.qaChanceDraw; }')
    for card in new_ids:
        flight = motion['cards'][str(card)]
        assert audit[-1][-1] <= flight[0]['at'] and len(flight) > 2, flight
        assert any(frame['x'] < 150 and frame['y'] < 230 for frame in flight), flight
        assert any(105 < frame['y'] < 490 and frame['opacity'] > 0 for frame in flight), flight
    timeline = page.evaluate('window.qaStagedDraw')
    stock_rows = [row for row in timeline['stock'] if row['turn'] == turn and row['at'] >= audit[1][-1]]
    peak = next(index for index, row in enumerate(stock_rows) if row['count'] == rebuilt)
    growth = [row['count'] for row in stock_rows[:peak + 1]]
    # Elapsed-time animation can skip intermediate paints on a slow browser.
    assert len(growth) >= 3 and growth[0] > before_stock and growth == sorted(set(growth)), stock_rows
    assert [row['count'] for row in stock_rows[peak:]] == list(range(rebuilt, after_stock - 1, -1)), stock_rows
    peak_at = stock_rows[peak]['at']
    cues = [row for row in timeline['sounds'] if row['turn'] == turn and row['at'] >= audit[1][-1]]
    deck_cues = [row for row in cues if row['file'] in ('ulse05_a.mp3', 'ulse05_b.mp3')]
    throw_cues = [row for row in cues if row['file'] == 'ulse06.mp3' and row.get('extraDeal') == 'dealing']
    assert {cue['file'] for cue in deck_cues} == {'ulse05_a.mp3', 'ulse05_b.mp3'} and len(throw_cues) == 5, cues
    use = page.evaluate('window.qaEventCardUse')
    (use_card,), (use_cue,) = use['cards'], use['sounds']
    assert use_card['card'] == physical and use_card['inert'] and use_cue['played'], use
    assert peak_at <= min(use_card['at'], use_cue['at']) < audit[-1][-1] <= throw_cues[0]['at'], (audit, use, cues)
    delivered = snapshot(page, stage, directory, f'07-q1-{phase}-five-physical-cards-after-original-shuffle')

    page.emulate_media(reduced_motion='reduce')
    continuation = [row for row in commands[placement + 1:] if row['turn'] == turn]
    for command in continuation:
        opcode = command['opcode']
        assert opcode in (26, 33, 34) and command['fields'] == ['', ''], command
        if opcode == 26:
            expect(battle).to_have_attribute('data-phase', 'move')
            execute = battle.locator('button[data-move-command="done"]')
        else:
            expect(battle).to_have_attribute('data-exchange-phase', 'attack' if opcode == 33 else 'defense', timeout=qa.TIMEOUT)
            execute = battle.locator('button[data-combat-command="done"]')
        expect(execute).to_be_enabled()
        execute.click()
    expect(battle).to_have_attribute('data-ready-turn', str(turn + 1), timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
    (following,) = [row for row in source['replies'] if row['turn'] == turn + 1 and row['opcode'] == 46]
    check_stock(following['actionStock'])
    qa.check_dealt_cards(hand, hand_cards(following))
    expect_covered(foe_hand)
    expect_covered(foe_table)
    expect(battle.locator('button[data-move-command="done"]')).to_be_enabled()
    assert [code for code, _ in sent_quest_actions(page) if code >= 22] == [row['opcode'] for row in commands if row['opcode'] >= 22]
    assert page.evaluate('window.qaEventCardUse') == use
    return {'phase': phase, 'stock': [before_stock, rebuilt, after_stock], 'before': before_rebuild,
            'rebuilding': in_progress, 'consumed': before_draw, 'delivered': delivered, 'hand': opened,
            'wire': [wire_row(added), *audit], 'motion': motion, 'deckCounts': stock_rows, 'sounds': cues, 'use': use,
            'followingMove': snapshot(page, stage, directory, f'08-q1-{phase}-following-original-move')}


def observe_foe_chance_cards(page):
    page.evaluate("""() => {
      const stage = document.getElementById('quest-map-battle');
      const hand = stage.querySelector('#quest-battle-opponent-hand');
      const table = stage.querySelector('#quest-battle-opponent-table');
      const own = stage.querySelector('#quest-battle-player-hand');
      const ownCards = [...own.children];
      const seen = new Set([...hand.children, ...table.children]);
      const flights = new Map();
      const evidence = window.qaFoeChanceReshuffle = {deals: [], sweep: [], disclosures: [], ownChanged: false, finished: false};
      function record(node, at, track) {
        const before = track.at(-1);
        const bounds = node.getBoundingClientRect();
        const origin = stage.getBoundingClientRect();
        const x = Math.round(bounds.x + bounds.width / 2 - origin.x);
        const y = Math.round(bounds.y + bounds.height / 2 - origin.y);
        const alpha = Math.round(Number(getComputedStyle(node).opacity) * 100) / 100;
        if (before?.x !== x || before?.y !== y || before?.alpha !== alpha) track.push({at, x, y, alpha});
      }
      function frame(at) {
        if (!stage.isConnected || evidence.finished) return;
        for (const node of stage.querySelectorAll('#quest-battle-opponent-hand [data-card-id], #quest-battle-opponent-table [data-card-id]')) {
          evidence.disclosures.push({at, zone: node.parentElement.id, id: node.dataset.cardId});
        }
        if (ownCards.length !== own.children.length || ownCards.some((node, index) => own.children[index] !== node)) evidence.ownChanged = true;
        for (const node of stage.querySelectorAll('canvas.quest-battle-dealt-back[data-sweep="discard"]')) {
          record(node, at, evidence.sweep);
        }
        if (stage.dataset.extraDealState === 'dealing') {
          for (const node of hand.children) {
            if (seen.has(node)) continue;
            if (!flights.has(node)) {
              const track = [];
              flights.set(node, track);
              evidence.deals.push(track);
            }
            record(node, at, flights.get(node));
          }
        }
        requestAnimationFrame(frame);
      }
      requestAnimationFrame(frame);
    }""")


def check_foe_chance_reshuffle(page, stage, battle, directory, source, plan):
    target = 11
    (shuffle,) = [row for row in plan['reshuffles'] if row['reply']['turn'] == target]
    original = shuffle['reply']
    assert shuffle['before']['stock'] == 0 and original['fields'] == [38] and original['bodyHex'] == '006526'
    assert sorted(original['stockIds']) == sorted(shuffle['before']['discardIds'])
    stock = source['replies']
    (ready,) = [row for row in stock if row['turn'] == target and row['opcode'] == 46]
    cut = stock.index(original)
    drop, _, used, deal = stock[cut - 1:cut + 3]
    assert [(row['opcode'], row['fields']) for row in (drop, used, deal)] == [
        (61, [False, 0, 0]), (84, [False, 929]), (102, [False, '', 0, 5]),
    ]
    assert len({row['tick'] for row in (drop, original, used, deal)}) == 1
    prior = ready['actionStock']
    rebuilt = prior + original['fields'][0]
    dealt = rebuilt - deal['fields'][-1]
    assert [prior, rebuilt, dealt] == [3, 41, 36] and deal['actionStock'] == dealt
    initial_count = ready['duelSnapshot'][1]['handSize']
    assert initial_count == 6 and deal['duelSnapshot'][1]['handSize'] == 10

    proof = {}
    page.emulate_media(reduced_motion='reduce')
    commands = [row for row in source['commands'] if (row['turn'] or 0) < target]

    def choose(turn, slot):
        assert (turn, slot) == (10, 1)
        chooser = battle.locator('#quest-battle-character-change[data-kind="defeated"][data-state="open"]')
        left = chooser.locator('#quest-battle-change-left[data-slot="1"][data-card-id="10"]')
        expect(left).to_be_enabled(timeout=qa.TIMEOUT)
        proof['turnTenSwitch'] = snapshot(page, stage, directory, '03-q20018-original-forced-choice-before-deck-rebuild')
        page.evaluate('window.qaQuestWire.sockets.at(-1).characterRequests = []')
        left.click()
        expect(battle.locator('#quest-battle-player-character')).to_have_attribute('data-card-id', '10', timeout=qa.TIMEOUT)
        assert qa.read_movement_trace(page)['characterRequests'] == [[35, 6, 1]]

    play_q817_rounds(page, battle, {'commands': commands, 'replies': stock}, choose=choose)
    expect(battle).to_have_attribute('data-ready-turn', str(target), timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
    page.emulate_media(reduced_motion='no-preference')
    deck = battle.locator('#quest-battle-deck-stock')
    count = battle.locator('#quest-battle-deck-count')
    hand = battle.locator('#quest-battle-opponent-hand')
    table = battle.locator(TABLE)
    done = battle.locator('button[data-move-command="done"]')
    reveal = battle.locator('#quest-battle-exchange[data-reveal-stage="final"]')

    def stock_count(size):
        expect(deck).to_have_attribute('data-count', str(size), timeout=qa.TIMEOUT)
        expect(count).to_have_text(str(size))

    def private_cards(hand_size, table_size):
        for zone, size in ((hand, hand_size), (table, table_size)):
            expect(zone).to_have_attribute('data-count', str(size))
            expect(zone.locator('canvas.quest-battle-dealt-back[aria-hidden="true"]')).to_have_count(size)
            expect_covered(zone)
        expect(reveal).to_have_count(0)

    def wait_gate(code):
        page.wait_for_function('code => window.qaQuestWire.battleFrameHold.frames[0]?.command === code',
                               arg=code, timeout=qa.TIMEOUT)

    def audited(source_rows):
        return [[row['opcode'], len(row['bodyHex']) // 2,
                 *(int(value) if isinstance(value, bool) else value for value in row['fields'])] for row in source_rows]

    stock_count(prior)
    private_cards(initial_count, 0)
    observe_foe_chance_cards(page)
    direction = select_battle_movement(page, battle, 0, [])
    reply_start = len(direction['replies'])
    audit_start = len(direction['battleAudit'])
    qa.hold_movement_reply(page, 26, done.click, before=[101])
    try:
        assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 101
        stock_count(prior)
        private_cards(initial_count - 1, 1)
        assert not any(row[0] in (101, 84, 102) for row in qa.read_movement_trace(page)['battleAudit'][audit_start:])
        proof['before'] = snapshot(page, stage, directory, '04-q20018-chance-covered-with-old-deck-stock')
    finally:
        defer_battle_frames(page, 84)

    try:
        wait_gate(84)
        stock_count(prior)
        private_cards(initial_count - 1, 1)
        trace = qa.read_movement_trace(page)
        assert [row[:-1] for row in trace['battleAudit'][audit_start:] if row[0] in (101, 84, 102)] == audited([original])
    finally:
        release_battle_frames(page, next_gate=102)

    try:
        wait_gate(102)
        expect(battle).to_have_attribute('data-extra-deal-state', 'rebuilding')
        expect(battle).to_have_attribute('data-extra-deck-rebuild-sequence', re.compile(r'^\d+$'))
        page.wait_for_function("""([low, high]) => {
          const count = Number(document.getElementById('quest-battle-deck-stock')?.dataset.count);
          return count > low && count < high;
        }""", arg=[prior, rebuilt], timeout=qa.TIMEOUT)
        private_cards(initial_count - 1, 1)
        proof['building'] = snapshot(page, stage, directory, '05-q20018-deck-rebuild-before-covered-chance-consumption')
        stock_count(rebuilt)
        expect(battle).to_have_attribute('data-extra-deal-state', 'awaiting-cards', timeout=qa.TIMEOUT)
        private_cards(initial_count - 1, 0)
        proof['awaiting'] = snapshot(page, stage, directory, '06-q20018-rebuilt-stock-awaiting-masked-chance-draw')
        assert [row[:-1] for row in qa.read_movement_trace(page)['battleAudit'][audit_start:]
                if row[0] in (101, 84, 102)] == audited([original, used])
    finally:
        release_battle_frames(page, next_gate=61)

    try:
        wait_gate(61)
        expect(battle).to_have_attribute('data-extra-deal-state', 'settled', timeout=qa.TIMEOUT)
        stock_count(dealt)
        private_cards(initial_count - 1 + deal['fields'][-1], 0)
        proof['maskedDraw'] = snapshot(page, stage, directory, '07-q20018-five-anonymous-backs-after-rebuilt-stock')
        motion = page.evaluate('() => { window.qaFoeChanceReshuffle.finished = true; return window.qaFoeChanceReshuffle; }')
        assert not motion['disclosures'] and not motion['ownChanged'], motion
        assert len(motion['deals']) == 5 and all(len(track) > 1 and track[0]['y'] > track[-1]['y']
                                               for track in motion['deals']), motion
        assert len(motion['sweep']) > 1 and motion['sweep'][0]['x'] > motion['sweep'][-1]['x'], motion
        timeline = page.evaluate('window.qaStagedDraw')
        stocks = [row for row in timeline['stock'] if row['turn'] == target]
        rebuilt_at = next(i for i, row in enumerate(stocks) if row['count'] == rebuilt)
        old_at = max(i for i, row in enumerate(stocks[:rebuilt_at]) if row['count'] == prior)
        growing = [row['count'] for row in stocks[old_at:rebuilt_at + 1]]
        # The animation follows elapsed time. A slow compositor can skip some intermediate counts.
        assert len(growing) > 2 and growing == sorted(set(growing)), stocks
        assert [row['count'] for row in stocks[rebuilt_at:]] == list(range(rebuilt, dealt - 1, -1)), stocks
        sounds = [row for row in timeline['sounds'] if row['turn'] == target]
        source_shuffle = [row for row in sounds if row['file'] in ('ulse05_a.mp3', 'ulse05_b.mp3')]
        use_sound = [row for row in sounds if row['file'] == 'ulse11.mp3']
        draw_sounds = [row for row in sounds if row['file'] == 'ulse06.mp3' and row.get('extraDeal') == 'dealing']
        assert {row['file'] for row in source_shuffle} == {'ulse05_a.mp3', 'ulse05_b.mp3'} and len(use_sound) == 1
        assert len(draw_sounds) == 5 and stocks[rebuilt_at]['at'] <= use_sound[0]['at'] < draw_sounds[0]['at']
        trace = qa.read_movement_trace(page)
        wire = trace['replies'][reply_start:]
        audit = [row for row in trace['battleAudit'][audit_start:] if row[0] in (61, 101, 84, 102)]
        assert [row[0] for row in audit] == [61, 101, 84, 102], audit
        assert [row[:-1] for row in audit[1:]] == audited([original, used, deal]), audit
        assert [row for row in wire if row[0] == 61] == audited([drop]), wire
        assert not any(row[0] == 48 for row in wire)
        proof.update(stock=[prior, rebuilt, dealt], wire=audit, motion=motion, deckCounts=stocks, sounds=sounds)
    finally:
        release_battle_frames(page)

    expect(battle).to_have_attribute('data-move-result', 'settled', timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-exchange-phase', 'defense', timeout=qa.TIMEOUT)
    expect(battle.locator('button[data-combat-command="done"]')).to_be_enabled()
    (move,) = [row for row in qa.read_movement_trace(page)['replies'][reply_start:] if row[0] == 48]
    assert move[2:] == [0, 3, [], [[24, False], [52, False]], 0, 2, 0, 0], move
    stock_count(dealt)
    # The foe attacks first. Its attack finish (SC52) opens the cards it dropped, as QuestServer does; the recorded
    # play decides whether there are any.
    attack = next(row for row in stock[cut:] if row['opcode'] == 52)
    foe_attack = [[int(card), face == 'true'] for card, face in zip(
        *(value.split(',') if value else [] for value in attack['fields'][2:4]))]

    def expect_foe_table():
        if not foe_attack:
            expect_covered(table)
            return
        opened = table.locator('.quest-battle-reveal-card')
        expect(opened).to_have_count(len(foe_attack), timeout=qa.TIMEOUT)
        shown = opened.evaluate_all("nodes => nodes.map(node => [Number(node.dataset.cardId), node.dataset.up === 'true'])")
        assert shown == foe_attack, shown
        expect(table.locator('canvas.quest-battle-dealt-back')).to_have_count(0)

    expect_covered(hand)
    expect_foe_table()
    sent = qa.read_movement_trace(page)
    assert place_gregor_cards(page, battle, [(460, True)], attack=False) == [[30, 460, 0, 1]]
    continued = qa.read_movement_trace(page)
    assert continued['combat'][len(sent['combat']):] == [[30, 460, 0, 1]]
    assert [row for row in continued['replies'][len(sent['replies']):] if row[:3] == [65, 8, 1]] == [[65, 8, 1, 0, 460]]
    expect(reveal).to_have_count(0)
    expect_covered(hand)
    expect_foe_table()
    proof['followingDefense'] = snapshot(page, stage, directory, '08-q20018-actual-defense-after-opponent-chance')
    return proof


def check_hand_fan(page, side, count):
    # PlayerHand.as / FoeHand.as inputs to BaseHand.as getHandX/getHandY.
    x, y, spacing, width, height, align = (202, 512, 60, 560, 95, 1) if side == 'player' else (730, -6, 20, 460, 55, -1)
    minimum = .68
    scale = max(minimum, min(1, width / count / spacing))
    columns = ceil(width / spacing / minimum)

    def row(index):
        return ceil(spacing / width * minimum * index + .0001) - 1

    top = int(-row(count) * height / 2 * minimum)
    bounds = []
    for index in range(count):
        center_x = x + int((index % columns) * spacing * scale * align)
        center_y = y + int(top + row(index) * height * minimum)
        bounds.append([center_x - 28 * scale, center_y - 43 * scale, 56 * scale, 86 * scale])

    card = '.quest-battle-hand-card' if side == 'player' else '.quest-battle-dealt-back'
    selector = f'#quest-battle-{side}-hand {card}'
    return page.wait_for_function("""({selector, bounds}) => {
      const origin = document.querySelector('#quest-map-battle').getBoundingClientRect();
      const actual = [...document.querySelectorAll(selector)].map(node => {
        const box = node.getBoundingClientRect();
        return [box.x - origin.x, box.y - origin.y, box.width, box.height];
      });
      return actual.length === bounds.length && actual.every((box, index) =>
        box.every((value, dimension) => Math.abs(value - bounds[index][dimension]) < .3)) && actual;
    }""", arg={'selector': selector, 'bounds': bounds}, timeout=qa.TIMEOUT).json_value()


def check_multirow_hand(page, stage, battle, directory, source, round_trip):
    hand = battle.locator(HAND)
    cards = hand.locator('.quest-battle-hand-card')
    foe_hand = battle.locator('#quest-battle-opponent-hand')
    foe_table = battle.locator(TABLE)
    record = {}

    def opening(turn, count):
        expect(battle).to_have_attribute('data-ready-turn', str(turn), timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
        ready = next(row for row in source['replies'] if row['opcode'] == 46 and row['turn'] == turn)
        owner, foe = ready['duelSnapshot']
        expected = [[row['id'], row['up'], 'event' if row['event'] else 'action'] for row in owner['hand']]
        assert len(expected) == count, expected
        qa.check_dealt_cards(cards, expected)
        replies = qa.read_movement_trace(page)['replies']
        since = max(index for index, row in enumerate(replies) if row[0] == 46) + 1
        qa.check_opponent_backs(page, foe['handSize'], since=since)
        foe_count = int(foe_hand.get_attribute('data-count'))
        expect_covered(foe_hand)
        expect_covered(foe_table)
        record[f'turn{turn}'] = {'player': check_hand_fan(page, 'player', count),
                                 'opponent': check_hand_fan(page, 'opponent', foe_count), 'hand': expected}
        return expected

    for turn, count, title in ((2, 14, '11-q1-fourteen-shifted-first-row'), (3, 17, '12-q1-seventeen-two-rows')):
        cards.evaluate_all('cards => { window.qaHandFanSurvivors = cards; }')
        play_q817_rounds(page, battle, {'commands': [row for row in source['commands'] if row['turn'] == turn],
                                        'replies': source['replies']})
        full_hand = opening(turn + 1, count)
        assert cards.evaluate_all('cards => window.qaHandFanSurvivors.every((card, index) => cards[index] === card)')
        record[f'turn{turn + 1}']['frame'] = snapshot(page, stage, directory, title)

    receipts = round_trip['replies']
    commands = [row for row in source['commands'] if row['turn'] == 4][:len(receipts) + 1]
    action_codes = [row['opcode'] for row in commands]
    if commands[0]['opcode'] == 23:
        choose, *commands = commands
        select_battle_movement(page, battle, choose['fields'][0], [])
    assert [row['opcode'] for row in commands] == [32, 24, 25, 32, 24, 24, 24, 25, 25, 25], commands
    rotation, placement, withdrawal = commands[:3]
    card_id, on_table, index, up = rotation['fields']
    assert (card_id, on_table, index, bool(up)) == (36, False, 14, False), rotation
    assert placement['fields'] == [card_id, index, up] and withdrawal['fields'] == [card_id, 0], commands
    assert full_hand[index] == [card_id, True, 'action']
    assert [row['opcode'] for row in receipts] == [63, 61, 62, 63, 61, 61, 61, 62, 62, 62], receipts

    def check_identity():
        assert battle.evaluate("""stage => Object.entries(window.qaMultirowCards).every(([id, node]) =>
          stage.querySelector(`:is(#quest-battle-player-hand, #quest-battle-player-table) [data-card-id="${id}"]`) === node)""")

    def click_card_body(primary):
        expect(primary).to_be_enabled()
        box = primary.bounding_box()
        pointer = [box['x'] + box['width'] / 2, box['y'] + box['height'] * .2]
        assert primary.evaluate('(button, [x, y]) => button.contains(document.elementFromPoint(x, y))', pointer)
        page.mouse.click(*pointer)

    owner = f'[data-card-id="{card_id}"]'
    row = hand.locator(owner)
    table = battle.locator(f'#quest-battle-player-table {owner}')
    rotate = row.locator('.quest-battle-card-rotate')
    primary = row.locator('.quest-battle-card-primary')
    before = qa.read_movement_trace(page)
    sent = sent_quest_actions(page)
    cards.evaluate_all('cards => { window.qaMultirowCards = Object.fromEntries(cards.map(card => [card.dataset.cardId, card])); }')
    origin = battle.bounding_box()
    hover = [origin['x'] + 202, origin['y'] + 544]
    page.mouse.move(*hover)
    assert row.evaluate('(card, [x, y]) => card.contains(document.elementFromPoint(x, y))', hover)
    expect(rotate).to_have_css('opacity', '1')
    assert sent_quest_actions(page) == sent
    primary.focus()
    page.mouse.move(origin['x'] + 600, origin['y'] + 300)
    page.keyboard.press('Tab')
    expect(rotate).to_be_focused()
    expect(rotate).to_have_css('opacity', '1')
    assert sent_quest_actions(page) == sent
    page.keyboard.press('Enter')
    expect(row).to_have_attribute('data-up', 'false')
    expect(rotate).to_be_focused()
    check_identity()
    record['rotated'] = snapshot(page, stage, directory, '13-q1-row-two-rotated-with-keyboard')

    click_card_body(primary)
    expect(table).to_have_attribute('data-up', 'false')
    expect(row).to_have_count(0)
    remaining = [entry for entry in full_hand if entry[0] != card_id]
    qa.check_dealt_cards(cards, remaining)
    shifted = check_hand_fan(page, 'player', len(remaining))
    expect(table).to_have_css('scale', '1')
    record['placedBounds'] = match_reserve_bounds(table, battle, [352, 346, 56, 86])
    assert remaining[index][0] == full_hand[index + 1][0]
    assert shifted[index][0] < record['turn4']['player'][index + 1][0]
    check_identity()
    record['placed'] = snapshot(page, stage, directory, '14-q1-row-two-placed-and-neighbors-reflowed')

    retract = table.locator('.quest-battle-card-primary')
    expect(retract).to_be_enabled()
    retract.focus()
    page.keyboard.press('Tab')
    expect(table.locator('.quest-battle-card-rotate')).to_be_focused()
    page.keyboard.press('Shift+Tab')
    expect(retract).to_be_focused()
    page.keyboard.press('Enter')
    expect(row).to_have_attribute('data-up', 'false')
    expect(primary).to_be_focused()
    expect(table).to_have_count(0)
    qa.check_dealt_cards(cards, [*remaining, [card_id, False, 'action']])
    restored = check_hand_fan(page, 'player', len(full_hand))
    check_identity()
    record['withdrawn'] = snapshot(page, stage, directory, '15-q1-row-two-withdrawn-at-end-of-hand')

    expect(rotate).to_be_enabled()
    rotate.press('Enter')
    expect(row).to_have_attribute('data-up', 'true')
    transitions = []
    for command, receipt in zip(commands[4:], receipts[4:], strict=True):
        add = command['opcode'] == 24
        moved = command['fields'][0]
        in_hand = hand.locator(f'[data-card-id="{moved}"]')
        on_table = battle.locator(f'#quest-battle-player-table [data-card-id="{moved}"]')
        click_card_body((in_hand if add else on_table).locator('.quest-battle-card-primary'))
        expect(on_table if add else in_hand).to_be_visible()
        expect(in_hand if add else on_table).to_have_count(0)
        expected = [[entry['id'], entry['up'], 'event' if entry['event'] else 'action']
                    for entry in receipt['duelSnapshot'][0]['hand']]
        qa.check_dealt_cards(cards, expected)
        check_identity()
        transition = {'hand': expected, 'bounds': check_hand_fan(page, 'player', len(expected))}
        if len(expected) == 14:
            transition['frame'] = snapshot(page, stage, directory, '16-q1-second-row-collapsed')
        elif len(expected) == 15 and not add:
            transition['frame'] = snapshot(page, stage, directory, '17-q1-second-row-reopened')
        transitions.append(transition)

    expect_covered(foe_hand)
    expect_covered(foe_table)
    expect(battle).to_have_attribute('data-phase', 'move')
    expect(battle).to_have_attribute('data-ready-turn', '4')
    expect(battle.locator('button[data-move-command="done"]')).to_be_enabled()
    after = qa.read_movement_trace(page)
    expected_writes = [[row['opcode'], *row['fields']] for row in commands]
    expected_receipts = [[row['opcode'], len(row['bodyHex']) // 2, *row['fields']] for row in receipts]
    assert after['movement'][len(before['movement']):] == expected_writes, after['movement']
    assert [row for row in after['replies'][len(before['replies']):]
            if row[0] in (61, 62, 63) and row[2] == 1] == expected_receipts, after['replies'][len(before['replies']):]
    assert [row[0] for row in sent_quest_actions(page)[len(sent):]] == [row[0] for row in expected_writes]
    return {**record, 'placedFan': shifted, 'withdrawnFan': restored, 'transitions': transitions,
            'actionCodes': action_codes, 'writes': expected_writes, 'receipts': expected_receipts}


def check_q20855_passive_rows(page, stage, battle, directory, source):
    assert (source['slot'], source['landId'], source['stage'], source['enemy']) == (1, 20285, 1, 10075), source
    expect(battle).to_have_attribute('data-stage', '1')
    health = battle.locator('#quest-battle-opponent-hp[data-card-id="40001"][data-roster-index="0"]')
    expect(health).to_have_text('9/9')
    expect(battle.locator('.quest-battle-stand[data-side="opponent"]')).to_have_attribute('data-stand-source-card-id', '40001')
    rows = battle.locator('#quest-battle-passives .quest-battle-passive-row[data-side="opponent"]')
    expect(rows).to_have_count(2)
    assert rows.evaluate_all('rows => rows.map(({dataset}) => [+dataset.passiveId, +dataset.passiveNo, dataset.passiveSource])') == [
        [21, 20, 'innate'], [22, 21, 'innate'],
    ]

    def wire_states(trace):
        return [row[:-1] for row in trace['battleAudit'] if row[0] in (115, 116) and row[2] == 0 and row[3] in (20, 21)]

    badges = [(21, 20, '小公主', '20%機率受到的傷害為0。只會在HP5以上時發動'),
              (22, 21, '深紅的魔女', '20%機率將造成的傷害變成2倍。只會在HP4以下時發動')]

    def inspect_badges(active, prefix):
        return [check_battlefield_passive_badge(
            page, stage, battle, directory, f'{prefix}-{passive_id}', side='opponent', card_id=40001,
            passive_id=passive_id, passive_no=number, name=name, caption=caption, index=index, enabled=number == active,
        ) for index, (passive_id, number, name, caption) in enumerate(badges)]

    opening_trace = qa.read_movement_trace(page)
    initial_wire = wire_states(opening_trace)
    assert initial_wire == [[115, 7, 0, 20]], initial_wire
    proof = {'initial': inspect_badges(20, '04-q20855-initial-badge'), 'initialWire': initial_wire}
    original_actions = sent_quest_actions(page)
    board = battle.bounding_box()
    first = rows.locator('[role="tooltip"]').nth(0)
    second = rows.locator('[role="tooltip"]').nth(1)
    page.mouse.move(board['x'] + 723, board['y'] + 109)
    expect(first).to_be_visible()
    expect(second).to_be_hidden()
    page.mouse.move(board['x'] + 723, board['y'] + 118)
    expect(second).to_be_visible()
    expect(first).to_be_hidden()
    proof['overlap'] = snapshot(page, stage, directory, '05-q20855-overlap-switches-to-second-tooltip')
    page.mouse.move(board['x'] + 590, board['y'] + 140)
    expect(second).to_be_hidden()
    assert sent_quest_actions(page) == original_actions

    switch = next(index for index, row in enumerate(source['replies']) if row['opcode'] == 115 and row['fields'] == [False, 21])
    source_ready = next(row for row in source['replies'][switch:] if row['opcode'] == 46)
    turn, = next(row['fields'] for row in reversed(source['replies'][:source['replies'].index(source_ready)]) if row['opcode'] == 43)
    lily = source_ready['duelSnapshot'][1]
    assert turn == 2 and lily['ids'] == [40001] and lily['hp'] == [4], source_ready
    dice_rolls = (row['fields'] for row in source['replies'][:switch] if row['opcode'] == 56)
    source_dice = [[int(attacker), list(map(int, attack.split(','))), list(map(int, defense.split(',')))]
                   for attacker, attack, defense in dice_rolls]
    assert len(source_dice) == 2, source_dice
    commands = [row for row in source['commands'] if row['turn'] is None or row['turn'] < turn]
    move_button = battle.locator('button[data-move-command="done"]')
    play_q817_rounds(page, battle, {'commands': commands, 'replies': source['replies']})
    expect(battle).to_have_attribute('data-ready-turn', str(turn), timeout=qa.TIMEOUT)
    expect(battle).to_have_attribute('data-phase', 'move')
    expect(move_button).to_be_enabled()
    expect(health).to_have_text(f'{lily["hp"][0]}/9')
    trace = qa.read_movement_trace(page)
    after_open = trace['replies'][len(opening_trace['replies']):]
    assert [row[2:] for row in after_open if row[0] == 56] == source_dice, after_open
    (damage,) = [row for row in after_open if row[0] == 73 and row[2] == 0]
    assert damage == [73, 8, 0, 5, 0], damage
    actual = wire_states(trace)
    expected = [[row['opcode'], 7, 0, row['fields'][1]] for row in source['replies'][:switch + 1]
                if row['opcode'] in (115, 116) and not row['fields'][0] and row['fields'][1] in (20, 21)]
    assert actual == expected and [116, 7, 0, 20] in actual, actual
    proof['reversedWire'] = actual
    proof['damage'] = damage
    proof['dice'] = source_dice
    proof['reversed'] = inspect_badges(21, '06-q20855-reversed-badge')
    return proof


def check_q973_transform(page, stage, battle, directory, source):
    creator_art = '/source-login/quest-feat-art/'
    manifest_reply = page.request.get(urljoin(page.url, creator_art + 'index.json'))
    assert manifest_reply.ok
    manifest = manifest_reply.json()
    creator = manifest['passives']['7']
    original_creator = ('public/image/cutinmon099_00_psv00_ch.swf', '9c03f9bc043c13c456aed266802e6238bcb2e84bba5e9070abce01af89542c89')
    assert (creator['source'], creator['sourceSha256']) == original_creator, creator['source']
    assert creator['framesPerSecond'] == 40.8
    caption_frames = {frame['file']: frame for frame in creator['frames'][28:74] if frame}
    assert 'creator-29.png' in caption_frames, caption_frames

    old_id, new_id = 20020, 20011
    assert (source['slot'], source['landId'], source['stage'], source['priorProgress']) == (7, 20253, 15, 18), source
    assert source['constructor']['appliedEnemyDamage'] == [39, 0, 0] and source['hp'][1] == [1], source
    assert source['transform']['bodyHex'] == '00700000004e2b', source['transform']
    own, foe = source['nextReady']['duelSnapshot']
    assert (foe['ids'], foe['hp'], foe['active'], foe['maxHp']) == ([new_id], [70], 0, 70), foe
    transform_index = next(index for index, row in enumerate(source['replies']) if row['opcode'] == 112)
    lethal = source['replies'][transform_index - 3:transform_index + 3]
    assert [row['opcode'] for row in lethal] == [55, 56, 73, 112, 111, 115], lethal
    assert [row['fields'] for row in lethal[2:]] == [[False, 1, False], [False, new_id], [False, 7], [False, 7]], lethal
    player, attack, defense = lethal[1]['fields']
    expected_dice = [int(player), list(map(int, attack.split(','))), list(map(int, defense.split(',')))]
    assert player and [len(dice) for dice in expected_dice[1:]] == [19, 14], expected_dice

    hp = battle.locator('#quest-battle-opponent-hp')
    tab = battle.locator('.quest-battle-opponent-tab[data-roster-index="0"]')
    stand = battle.locator('.quest-battle-stand[data-side="opponent"]')
    avatar = battle.locator('.quest-battle-avatar-layer .quest-battle-avatar')
    move = battle.locator('button[data-move-command="done"]')
    original_stage = battle.locator('img[src$="quest-battle-stage15-throne.png"]')
    transformed_stage = battle.locator('img[src$="quest-battle-stage16-throne.png"]')
    encounter_key = battle.get_attribute('data-encounter-key')
    assert encounter_key
    expect(battle).to_have_attribute('data-stage', '15')
    expect(original_stage).to_be_visible()
    expect(avatar).to_be_visible()
    expect(stand).to_have_attribute('data-stand-source-card-id', str(old_id))
    # The Vesta land uses event type 2; Flash's stage-15 track lookup falls back to 000.
    track = 'bgm000.mp3'
    creator_passive = (7, '創造主', '不會受到致命的傷害。不會暈眩。減輕詛咒效果\n創造世界的造物主。')
    qa.music(page, 'quest-duel', track)
    audio = page.locator('#stage > audio[data-bgm-scene="quest-duel"]').element_handle()
    initial_wire = qa.read_movement_trace(page)
    assert [row[:-1] for row in initial_wire['battleAudit'] if row[0] == 115] == [[115, 7, 0, 7]], initial_wire['battleAudit']
    creator_badge = dict(side='opponent', passive_id=7, passive_no=7, name=creator_passive[1],
                         caption=creator_passive[2].split('\n', 1)[0])
    old_badge = check_battlefield_passive_badge(page, stage, battle, directory, '04-q973-old-vesta-battlefield-creator-tooltip',
                                             card_id=old_id, **creator_badge)
    before = check_opponent_hover(page, stage, battle, directory, stats=(old_id, '炎之聖女', 40, 16, 14, 10),
                                  skills=(865, 866, 867, 543), current_hp=1, player_hp=13, restore_front=False,
                                  prefix='04-q973-old-vesta', passive=creator_passive)
    record = {'oldCard': before, 'oldBattlefieldBadge': old_badge, 'sourceDamageAndTransformation': lethal}

    def wait_gate(opcode):
        page.wait_for_function('opcode => window.qaQuestWire.battleFrameHold.frames[0]?.command === opcode',
                               arg=opcode, timeout=qa.TIMEOUT)

    def submit(turn, opcode, done):
        if (turn, opcode) != (2, 33):
            return False
        trace = qa.read_movement_trace(page)
        reply_offset = len(trace['replies'])
        audit_offset = len(trace['battleAudit'])
        qa.hold_movement_reply(page, 33, done.click, before=[112])
        try:
            assert page.evaluate('window.qaQuestWire.actionHold.blocked') == 112
            pending = qa.read_movement_trace(page)['replies'][reply_offset:]
            assert [row[0] for row in pending if row[0] in (55, 56, 73, 112)] == [55, 56, 73], pending
            assert next(row[2:] for row in pending if row[0] == 56) == expected_dice, pending
            assert [row for row in pending if row[0] == 73] == [[73, 8, 0, 1, 0]], pending
            expect(hp).to_have_text('0/40', timeout=qa.TIMEOUT)
            expect(tab).to_have_attribute('data-card-id', str(old_id))
            expect(stand).to_have_attribute('data-card-id', str(old_id))
            expect(original_stage).to_be_visible()
            record['damageBeforeSC112'] = snapshot(page, stage, directory, '06-q973-old-vesta-zero-before-original-sc112')
        finally:
            defer_battle_frames(page, 111)

        try:
            wait_gate(111)
            early = page.wait_for_function("""() => {
              const board = document.getElementById('quest-map-battle');
              const tab = board.querySelector('.quest-battle-opponent-tab[data-roster-index="0"][data-card-id="20011"]');
              const hp = board.querySelector('#quest-battle-opponent-hp[data-card-id="20020"][data-hp="0"]');
              const stand = board.querySelector('.quest-battle-stand[data-side="opponent"][data-card-id="20020"]');
              const badge = board.querySelector('.quest-battle-passive-row[data-side="opponent"][data-passive-no="7"]');
              const currentHp = tab?.querySelector('[data-reserve-field="hp"]')?.textContent;
              return board.dataset.transformPresentation === 'changing' && currentHp === '70' && hp && stand
                && {at: performance.now(), distance: board.dataset.distance,
                    battlefieldBadge: badge && [Number(badge.dataset.cardId), Number(badge.dataset.rosterIndex), badge.dataset.passiveState]};
            }""", timeout=qa.TIMEOUT).json_value()
            assert early['battlefieldBadge'] == [old_id, 0, 'on'], early
            record['tabBeforeSC111'] = {'state': early, 'image': snapshot(page, stage, directory, '07-q973-tab-replaced-before-original-sc111')}
            page.evaluate("""() => {
              const board = document.getElementById('quest-map-battle');
              const timeline = window.qaVestaStageTimeline = [];
              const track = () => {
                const {phase, turn, stage, transformStage} = board.dataset;
                const state = [phase, turn, stage, transformStage ?? null];
                if (JSON.stringify(state) !== JSON.stringify(timeline.at(-1))) timeline.push(state);
              };
              new MutationObserver(track).observe(board, {attributes: true,
                attributeFilter: ['data-phase', 'data-turn', 'data-stage', 'data-transform-stage']});
              track();
            }""")
        finally:
            # The real turn-open frames stay consecutive. Holding them through the cinematic would trip the wire watchdog.
            release_battle_frames(page)

        def sample_creator(files=None):
            return page.wait_for_function("""files => {
          const board = document.getElementById('quest-map-battle');
          const img = board.querySelector('.quest-battle-feat[data-activated-passive-id="7"][data-side="opponent"] img');
          const file = img?.src.split('/').at(-1);
          return board.dataset.transformCutIn === 'shown' && img?.getClientRects().length && !img.hidden
            && img.complete && img.naturalWidth && (!files || files.includes(file))
            && {file, width: img.naturalWidth, height: img.naturalHeight,
                phase: board.dataset.phase, turn: board.dataset.turn, at: performance.now()};
        }""", arg=files, timeout=10000).json_value()

        clip = sample_creator()
        assert clip['turn'] == '2' and clip['phase'] != 'move', clip
        caption = sample_creator(list(caption_frames))
        assert caption['turn'] == '2' and caption['phase'] != 'move' and caption['at'] > clip['at'], (clip, caption)
        presentation = snapshot(page, stage, directory, '08-q973-creator-tcn-dialogue')
        published = page.request.get(urljoin(page.url, creator_art + caption['file']))
        provenance = manifest['provenance'][caption['file']]
        assert published.ok and (provenance['source'], provenance['sourceSha256']) == original_creator, provenance
        artwork = published.body()
        assert sha256(artwork).hexdigest() == provenance['sha256'], provenance

        # Compare bright subtitle strokes in both rows with the localized source image as played on the foe's side.
        from PIL import Image

        frame = caption_frames[caption['file']]
        left = manifest['otherMirrorX'] - frame['x'] - frame['width']
        top = frame['y']
        with Image.open(BytesIO(artwork)) as asset, Image.open(directory / (presentation['frame'] + '.png')) as screenshot:
            mirrored = asset.convert('RGBA').transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            screen = screenshot.convert('RGB')
            visible_caption = []
            for start_y, end_y in ((344, 365), (366, 385)):
                source_ink = mirrored.crop((218 - left, start_y - top, 698 - left, end_y - top)).get_flattened_data()
                shown_ink = screen.crop((218, start_y, 698, end_y)).get_flattened_data()
                mask = [min(r, g, b) >= 220 and alpha >= 220 for r, g, b, alpha in source_ink]
                count = sum(mask)
                matched = sum(expected and min(pixel) >= 210 for expected, pixel in zip(mask, shown_ink, strict=True))
                assert count >= 150 and matched / count >= 0.85, (caption, start_y, count, matched)
                visible_caption.append({'source': count, 'visible': matched})
        record['creatorCinematic'] = {'frame': clip, 'caption': caption, 'image': presentation,
                                      'source': creator['source'], 'sourceSha256': creator['sourceSha256'],
                                      'captionPixels': visible_caption}
        expect(battle).to_have_attribute('data-transform-stage', 'settled', timeout=15000)
        expect(battle).to_have_attribute('data-transform-presentation', 'settled')
        expect(battle).to_have_attribute('data-stage', '16')
        expect(battle).to_have_attribute('data-opponent-active-card-id', str(new_id))
        expect(battle).to_have_attribute('data-distance', early['distance'])
        expect(stand).to_have_count(1)
        expect(stand).to_have_attribute('data-card-id', str(new_id))
        expect(stand).to_have_attribute('data-stand-source-card-id', str(new_id))
        expect(hp).to_have_attribute('data-card-id', str(new_id))
        expect(hp).to_have_attribute('data-max', '70')
        expect(hp).to_have_text('70/70')
        expect(tab).to_have_attribute('data-card-id', str(new_id))
        expect(original_stage).to_have_count(0)
        expect(transformed_stage).to_be_visible()
        assert transformed_stage.evaluate('img => img.complete && img.naturalWidth > 0')
        expect(avatar).to_have_count(0)
        assert audio.evaluate("(node, track) => node.isConnected && !node.paused && node.currentSrc.endsWith('/' + track)", track)
        record['stage16'] = snapshot(page, stage, directory, '09-q973-stage16-after-creator-transition')

        expect(battle).to_have_attribute('data-ready-turn', '3', timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-phase', 'move')
        expect(battle).to_have_attribute('data-encounter-key', encounter_key)
        expect(battle).to_have_attribute('data-opponent-active-card-id', str(new_id))
        expect(move).to_be_enabled()
        stage_timeline = page.evaluate('window.qaVestaStageTimeline')
        first_move = next(index for index, state in enumerate(stage_timeline) if state[0] == 'move')
        first_settled = next(index for index, state in enumerate(stage_timeline) if state[2:] == ['16', 'settled'])
        assert ['moved', '2', '15', 'changing'] in stage_timeline and first_settled < first_move, stage_timeline
        record['stageTimeline'] = stage_timeline
        trace = qa.read_movement_trace(page)
        timeline = [row[:-1] for row in trace['battleAudit'][audit_offset:] if row[0] in (55, 56, 73, 112, 111, 115, 43, 44, 45, 46)]
        assert [row[0] for row in timeline] == [55, 56, 73, 112, 111, 115, 43, 44, 45, 46], timeline
        assert timeline[3:6] == [[112, 7, 0, new_id], [111, 7, 0, 7], [115, 7, 0, 7]], timeline
        assert [row for row in trace['replies'][reply_offset:] if row[0] == 43] == [[43, 3, 3]], trace['replies'][reply_offset:]
        record['timeline'] = timeline
        return True

    play_q817_rounds(page, battle, source, submit=submit)
    record['newBattlefieldBadge'] = check_battlefield_passive_badge(
        page, stage, battle, directory, '10-q973-new-vesta-battlefield-creator-tooltip', card_id=new_id, **creator_badge,
    )
    record['newCard'] = check_opponent_hover(
        page, stage, battle, directory, stats=(new_id, '炎之聖女', 70, 16, 14, 10), skills=(544, 545, 546, 547),
        player_hp=own['hp'][0], player_max_hp=own['maxHp'], prefix='10-q973-new-vesta', passive=creator_passive,
    )
    assert record['newCard']['raster'] != before['raster'], record
    return record


def check_q973_turn18_transform(page, stage, battle, directory, source):
    assert (source['slot'], source['landId'], source['stage'], source['priorProgress']) == (7, 20253, 15, 18), source
    replies = source['replies']
    start = next(index for index, row in enumerate(replies) if row['opcode'] == 43 and row['fields'] == [18])
    final_turn = replies[start:]
    draw = next(row for row in final_turn if row['opcode'] == 46)
    move = next(row for row in final_turn if row['opcode'] == 48)
    transform = next(row for row in final_turn if row['opcode'] == 112)
    first_role = next(row for row in final_turn if row['opcode'] == 51)
    first_dice = next(row for row in final_turn if row['opcode'] == 56)
    before_dice = final_turn[:final_turn.index(first_dice)]
    order = [row['opcode'] for row in before_dice if row['opcode'] in (48, 112, 111, 115, 51, 55)]
    assert order == [48, 112, 111, 115, 51, 55], order
    assert not any(row['opcode'] == 73 and not row['fields'][0] for row in final_turn[:final_turn.index(transform)]), final_turn
    assert transform['fields'] == [False, 20011] and transform['bodyHex'] == '00700000004e2b', transform
    own, old = move['duelSnapshot']
    after_own, new = transform['duelSnapshot']
    assert old['ids'] == [20020] and old['active'] == 0 and 0 < old['hp'][0] <= 40, old
    assert own == after_own and (new['ids'], new['hp'], new['active'], new['maxHp']) == ([20011], [70], 0, 70), transform
    assert first_role['fields'][0] == first_dice['fields'][0], first_role
    expected_role = 'attack' if first_role['fields'][0] else 'defense'
    first_commit = 33 if expected_role == 'attack' else 34
    cutoff = next(index for index, row in enumerate(source['commands']) if row['turn'] == 18 and row['opcode'] == first_commit)
    commands = source['commands'][:cutoff + 1]
    assert not any(row['opcode'] == 35 for row in commands), commands

    health = battle.locator('#quest-battle-opponent-hp')
    own_health = battle.locator('#quest-battle-player-hp')
    done = battle.locator('button[data-combat-command="done"]')
    tab = battle.locator('.quest-battle-opponent-tab[data-roster-index="0"]')
    stand = battle.locator('.quest-battle-stand[data-side="opponent"]')
    reserves = battle.locator('#quest-battle-reserve-tabs .quest-battle-reserve-tab')
    encounter_key = battle.get_attribute('data-encounter-key')
    qa.music(page, 'quest-duel', 'bgm000.mp3')
    record = {'sourceMove': move, 'sourceTransform': transform, 'sourceFirstRole': first_role, 'sourceFirstDice': first_dice}
    offset = None

    def before_turn(turn):
        nonlocal offset
        page.emulate_media(reduced_motion='no-preference' if turn == 18 else 'reduce')
        if turn != 18:
            return
        trace = qa.read_movement_trace(page)
        offset = max(index for index, row in enumerate(trace['replies']) if row == [43, 3, 18])
        assert [row[2] for row in trace['replies'] if row[0] == 43] == list(range(1, 19)), trace['replies']
        initial_own, initial_foe = draw['duelSnapshot']
        expect(battle).to_have_attribute('data-stage', '15')
        expect(own_health).to_have_text(f'{initial_own["hp"][initial_own["active"]]}/{initial_own["maxHp"]}')
        expect(health).to_have_text(f'{initial_foe["hp"][0]}/40')
        expect(health).to_have_attribute('data-card-id', '20020')
        expect(health).to_have_attribute('data-roster-index', '0')
        expect(tab).to_have_attribute('data-card-id', '20020')
        expect(stand).to_have_attribute('data-card-id', '20020')
        expect(battle.locator('#quest-battle-character-change[data-state="open"]')).to_have_count(0)
        record['reserves'] = sorted(reserves.evaluate_all('tabs => tabs.map(({dataset}) => [+dataset.rosterIndex, +dataset.cardId])'))
        assert record['reserves'] == [[index, card] for index, card in enumerate(own['ids']) if index != own['active']], record
        record['livingBeforeMove'] = snapshot(page, stage, directory, '06-q973-turn18-living-creator-before-move')
        page.evaluate("""() => {
          const arena = document.getElementById('quest-map-battle');
          const history = window.qaVestaTurn18 = [];
          let last;
          const track = () => {
            const {phase, turn, stage, transformStage, transformPresentation, moveResult, exchangePhase, exchangeIndex} = arena.dataset;
            const gauge = arena.querySelector('#quest-battle-opponent-hp');
            const player = arena.querySelector('#quest-battle-player-hp');
            const table = arena.querySelector('button[data-combat-command="done"]');
            const chooser = arena.querySelector('#quest-battle-character-change[data-state="open"]');
            const state = {phase, turn, stage, transformStage, transformPresentation, moveResult, exchangePhase, exchangeIndex,
              foe: gauge?.dataset.cardId, hp: gauge?.dataset.hp, own: player?.dataset.cardId, ownHp: player?.dataset.hp,
              selectable: Boolean(table?.getClientRects().length && !table.disabled), chooser: Boolean(chooser)};
            const key = JSON.stringify(state);
            if (key !== last) history.push({...state, at: performance.now()});
            last = key;
            if (!history.some(row => row.selectable)) requestAnimationFrame(track);
          };
          track();
        }""")

    def after_move(turn, receipt):
        if turn != 18:
            return
        assert receipt[2:4] == move['fields'][:2], receipt
        clip = page.wait_for_function("""() => {
          const arena = document.getElementById('quest-map-battle');
          const artwork = arena.querySelector('.quest-battle-feat[data-activated-passive-id="7"][data-side="opponent"] img');
          return artwork?.getClientRects().length && !artwork.hidden && artwork.complete && artwork.naturalWidth === 760
            && artwork.src.endsWith('/creator-29.png') && {at: performance.now(), turn: arena.dataset.turn};
        }""", timeout=qa.TIMEOUT).json_value()
        assert clip['turn'] == '18', clip
        expect(done).to_be_hidden()
        record['creator'] = {'frame': clip, 'image': snapshot(page, stage, directory, '07-q973-turn18-creator-before-combat')}
        expect(battle).to_have_attribute('data-transform-stage', 'settled', timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-transform-presentation', 'settled')
        expect(battle).to_have_attribute('data-exchange-index', '1')
        expect(battle).to_have_attribute('data-exchange-phase', expected_role, timeout=qa.TIMEOUT)
        expect(battle).to_have_attribute('data-encounter-key', encounter_key)
        expect(battle).to_have_attribute('data-stage', '16')
        expect(battle).to_have_attribute('data-distance', str(move['fields'][1]))
        expect(battle.locator('#quest-battle-character-change')).to_be_hidden()
        expect(own_health).to_have_attribute('data-card-id', str(own['ids'][own['active']]))
        expect(own_health).to_have_attribute('data-roster-index', str(own['active']))
        expect(own_health).to_have_text(f'{own["hp"][own["active"]]}/{own["maxHp"]}')
        assert sorted(reserves.evaluate_all('tabs => tabs.map(({dataset}) => [+dataset.rosterIndex, +dataset.cardId])')) == record['reserves']
        expect(health).to_have_attribute('data-card-id', '20011')
        expect(health).to_have_attribute('data-roster-index', '0')
        expect(tab).to_have_attribute('data-card-id', '20011')
        expect(stand).to_have_attribute('data-stand-source-card-id', '20011')
        expect(battle.locator('.quest-battle-avatar-layer .quest-battle-avatar')).to_have_count(0)
        record['newCard'] = check_opponent_hover(
            page, stage, battle, directory, stats=(20011, '炎之聖女', 70, 16, 14, 10), skills=(544, 545, 546, 547),
            player_hp=own['hp'][own['active']], player_max_hp=own['maxHp'], ready_phase=expected_role,
            prefix='08-q973-turn18-same-slot-new-vesta',
        )
        states = page.evaluate('window.qaVestaTurn18')
        changing = next(index for index, row in enumerate(states) if row.get('transformPresentation') == 'changing')
        interactive = next(index for index, row in enumerate(states) if row['selectable'])
        assert changing < interactive and states[changing]['moveResult'] == 'settled', states
        assert states[interactive]['transformStage'] == 'settled' and states[interactive]['exchangePhase'] == expected_role, states
        assert all(not row['chooser'] and row['turn'] == '18' for row in states), states
        record['presentation'] = states

    play_q817_rounds(page, battle, {'commands': commands, 'replies': replies}, before_turn=before_turn, after_move=after_move)
    page.wait_for_function('offset => window.qaQuestWire.sockets.at(-1).replies.slice(offset).some(([code]) => code === 56)',
                           arg=offset, timeout=qa.TIMEOUT)
    trace = qa.read_movement_trace(page)
    rows = trace['replies'][offset:]
    dice_index = next(index for index, row in enumerate(rows) if row[0] == 56)
    shown_dice = rows[dice_index]
    player, attack, defense = first_dice['fields']
    assert shown_dice[2:] == [int(player), [int(face) for face in attack.split(',') if face],
                              [int(face) for face in defense.split(',') if face]], shown_dice
    assert [row[0] for row in rows[:dice_index] if row[0] in (48, 56, 57, 58, 72, 112, 111, 115, 51, 55)] == order, rows
    assert next(row for row in rows if row[0] == 51) == [51, 3, int(first_role['fields'][0])], rows
    transform_index = next(index for index, row in enumerate(rows) if row[0] == 112)
    assert not any(row[0] == 73 and not row[2] for row in rows[:transform_index]), rows
    assert [row[:-1] for row in trace['battleAudit'] if row[0] in (112, 111)] == [[112, 7, 0, 20011], [111, 7, 0, 7]], trace['battleAudit']
    record['wireFirstDice'] = shown_dice
    return record


def check_battle(page, args, plan):
    origin = f'http://127.0.0.1:{args.port}'
    player_card = plan['cardId']
    quest_id = plan['questId']
    eased = args.case == 'eased-condition'
    multirow_hand = args.case == 'q1-multirow-hand'
    stock_reshuffle = args.case == 'q1-stock-reshuffle'
    own_chance_reshuffle = args.case == 'q1-own-chance-reshuffle'
    foe_chance_reshuffle = args.case == 'q20018-foe-chance-reshuffle'
    mixed_passives = args.case == 'q1-mixed-passive-rows' or multirow_hand
    replacement = args.case == 'feat-replacement'
    bench_hover = args.case == 'bench-hover'
    right_change = args.case == 'right-reserve-change'
    q817 = args.case in ('q817-opening-hover', 'q817-opponents', 'q817-terminal')
    post_dice = args.case == 'q817-post-dice'
    foe_afterimage = args.case == 'q819-feat496'
    lily_passives = args.case == 'q20855-passive-rows'
    living_transform = args.case == 'q973-turn18-transform'
    transformation = args.case == 'q973-transform' or living_transform
    memory_land = args.case in ('memoryland-opponent-hover', 'memoryland-ordinary-opponent-hover')
    next_progress = args.case == 'next-progress'
    weapon_modifiers = args.case == 'weapon-modifiers'
    voluntary = args.case in ('voluntary-change', 'bench-hover')
    borrower = args.case == 'borrower-change'
    forced = args.case == 'forced-change'
    forced_before_dice = args.case == 'forced-change-before-dice'
    two_cards = voluntary or borrower or forced or forced_before_dice
    typography = (args.reverse_golden, args.reverse_before, args.reverse_golden_524) if args.reverse_golden else None
    foe_catalog = defer_foe_catalog_recovery(page, origin, 1001) if args.case == 'presentation' and not args.foe_portrait_recovery else None
    foe_portrait = defer_foe_portrait_recovery(page, origin, 1001) if args.foe_portrait_recovery else None
    stage, battle, live, errors, avatar_id, quest, deck = enter_battle(
        page, origin, args.database, args.user, args.password_file.read_text().rstrip('\r\n'), args.screens, quest_id,
        hold_ready_before=120 if eased else None,
        roster_size=len(plan['decks']['player']) if lily_passives or foe_chance_reshuffle
        else 3 if right_change or q817 or post_dice or foe_afterimage or transformation
        else 2 if two_cards or next_progress or weapon_modifiers else 1,
        memory_land=memory_land, observe_draw_batches=mixed_passives or stock_reshuffle or own_chance_reshuffle or foe_chance_reshuffle)
    assert deck[0][1] == player_card, deck
    if two_cards:
        assert [entry[1] for entry in deck] == ([21, 82] if forced else [635, 21]), deck
    if right_change:
        assert [entry[1] for entry in deck] == [635, 21, 31], deck
    evidence = {'case': args.case, 'questId': quest_id, 'inventoryId': quest[0], 'cardId': player_card}
    try:
        if next_progress or weapon_modifiers:
            assert [row[1] for row in deck] == [1, 21]
            encounter, = [packet for packet in qa.read_movement_trace(page)['replies'] if packet[0] == 37]
            assert encounter[4:7] == ['1,21', '1', 1], encounter
            evidence['encounter'] = encounter
            evidence['opening'] = check_draw(page, stage, battle, args.screens)
            if next_progress:
                evidence['nextSamples'] = check_next_progress(page, stage, battle, args.screens)
                assert [code for code, _ in sent_quest_actions(page) if code >= 22] == [22]
            else:
                evidence['weaponModifiers'] = check_combined_weapon_modifiers(page, stage, battle, args.screens)
                evidence['equippedWeapon'] = qa.query(args.database, """
                    SELECT s.id, s.card_id, s.kind, s.deck_position, s.card_position, s.level, s.exp,
                           s.combine_param1_str, s.combine_param2, s.combine_param3
                    FROM chara_card_slot_inventories s JOIN chara_card_decks d ON s.chara_card_deck_id = d.id
                    WHERE d.avatar_id = ? AND d.name = 'Deck 1'
                """, avatar_id)
                assert evidence['equippedWeapon'] == [(15307, 9005, 0, 0, 0, 3, 35, '72058148088709120', 536881152, 268435456)]
                assert qa.quest_deck(args.database, avatar_id) == [entry[:3] + (1,) for entry in deck]
                assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert len(live) == 5 and all(not socket.is_closed() for socket in live) and not errors, errors
            return
        if foe_catalog is not None:
            evidence['foeCatalogRetry'] = check_foe_catalog_recovery(page, stage, battle, args.screens, foe_catalog)
        if stock_reshuffle or own_chance_reshuffle:
            (source,) = plan['battles']
            equipment = qa.query(args.database, """
                SELECT s.card_id, s.kind, s.deck_position, s.card_position
                FROM chara_card_slot_inventories s JOIN chara_card_decks d ON d.id = s.chara_card_deck_id
                WHERE d.avatar_id = ? AND d.name = 'Deck 1'
                ORDER BY s.kind, s.deck_position, s.card_position
            """, avatar_id)
            expected_equipment = [(208, 0, 0, 0)]
            if own_chance_reshuffle:
                gear = plan['chanceEquipment']
                assert (gear['eventDefinition'], gear['color'], gear['firstPhysicalAction']) == (36, 1, 925), gear
                expected_equipment.append((36, 2, gear['partySlot'], gear['cardPosition']))
            assert equipment == expected_equipment, equipment
            owner, identifiers, mask, size = next(row['fields'] for row in source['replies'] if row['opcode'] == 87)
            bonus = [int(card) for card in identifiers.split(',') if card]
            assert owner and len(bonus) == size
            evidence['2-and-6'] = check_draw(page, stage, battle, args.screens, extra_action_refill=(bonus, mask, 0))
            if own_chance_reshuffle:
                (encounter,) = [row for row in qa.read_movement_trace(page)['replies'] if row[0] == 37]
                assert encounter[2:] == [-1, 'CPU', '2001', '1004', 11, 0, 0, 0, 0, 0, 0], encounter
                assert source['hp'] == [[14], [1]] and source['playerDamage'] == [0, 0, 0]
                evidence['encounter'] = encounter
                evidence['ownChanceReshuffle'] = check_own_chance_reshuffle(page, stage, battle, args.screens, source, plan)
            else:
                evidence['stockReshuffle'] = check_stock_reshuffle(page, stage, battle, args.screens, source, plan)
            trace = qa.read_movement_trace(page)
            assert trace['actions'] == [[13, quest[0], 1], [16, quest[0], 1, 1]], trace['actions']
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert qa.quest_deck(args.database, avatar_id) == [entry[:3] + (1,) for entry in deck]
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert not errors, errors
            return
        if mixed_passives:
            (source,) = plan['battles']
            equipped = qa.query(args.database, """
                SELECT s.card_id, s.kind, s.deck_position, s.card_position
                FROM chara_card_slot_inventories s JOIN chara_card_decks d ON d.id = s.chara_card_deck_id
                WHERE d.avatar_id = ? AND d.name = 'Deck 1'
            """, avatar_id)
            assert equipped == [(208, 0, 0, 0)], equipped
            evidence['weapon'] = equipped[0]
            (encounter,) = [row for row in qa.read_movement_trace(page)['replies'] if row[0] == 37]
            assert encounter[2:] == [-1, 'CPU', '2001', '1004', 11, 0, 0, 0, 0, 0, 0], encounter
            evidence['encounter'] = encounter
            evidence['2-and-6'], evidence['mixedPassiveRows'] = check_mixed_passive_opening(page, stage, battle, args.screens, source)
            opening_hand, turn_one = check_mixed_draw_turn(page, source, 1, [])
            assert opening_hand == evidence['2-and-6']['hand']
            evidence['mixedPassiveRows']['turnOne'] = turn_one
            nodes = battle.locator(f'{HAND} .quest-battle-hand-card')
            nodes.evaluate_all('cards => { window.qaMixedOpeningCards = cards; }')
            before = check_hand_fan(page, 'player', len(opening_hand))

            commands = [row for row in source['commands'] if row['turn'] == 1]
            play_q817_rounds(page, battle, {'commands': commands, 'replies': source['replies']})
            expect(battle).to_have_attribute('data-ready-turn', '2', timeout=qa.TIMEOUT)
            expect(battle).to_have_attribute('data-phase', 'move', timeout=qa.TIMEOUT)
            second_hand, turn_two = check_mixed_draw_turn(page, source, 2, opening_hand)
            evidence['mixedPassiveRows']['turnTwo'] = turn_two
            qa.check_dealt_cards(nodes, second_hand)
            assert nodes.evaluate_all('cards => window.qaMixedOpeningCards.every((card, index) => cards[index] === card)')
            assert len(second_hand) == 11
            after = check_hand_fan(page, 'player', len(second_hand))
            turn_two['survivorFan'] = {'start': before, 'settled': after}
            turn_two['hand'] = second_hand
            turn_two['frame'] = snapshot(page, stage, args.screens, '10-q1-turn2-survivors-and-original-refills')
            expected_actions = [22, 23, 26, 33, 34]
            if multirow_hand:
                proof = check_multirow_hand(page, stage, battle, args.screens, source, plan['multirowAction'])
                evidence['multirowHand'] = proof
                expected_actions = [row['opcode'] for row in source['commands'] if row['opcode'] >= 22 and row['turn'] < 4]
                expected_actions += proof['actionCodes']
            trace = qa.read_movement_trace(page)
            assert trace['actions'] == [[13, quest[0], 1], [16, quest[0], 1, 1]], trace['actions']
            assert [code for code, _ in sent_quest_actions(page) if code >= 22] == expected_actions
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert qa.quest_deck(args.database, avatar_id) == [entry[:3] + (1,) for entry in deck]
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert not errors, errors
            return
        if eased:
            equipped = qa.query(args.database, """
                SELECT s.id, s.card_id, s.kind, s.deck_position, s.card_position
                FROM chara_card_slot_inventories s JOIN chara_card_decks d ON d.id = s.chara_card_deck_id
                WHERE d.avatar_id = ? AND d.name = 'Deck 1'
            """, avatar_id)
            assert len(equipped) == 1 and equipped[0][1:] == (10000, 0, 0, 0), equipped
            evidence['weapon'] = equipped[0]
            evidence['easedCondition'] = check_eased_condition(page, stage, battle, args.screens)
            evidence['2-and-6'] = check_draw(page, stage, battle, args.screens, release=release_battle_frames)
        else:
            evidence['2-and-6'] = check_draw(page, stage, battle, args.screens, check_before_ready=foe_chance_reshuffle)
        if 'openingActions' in plan:
            assert [row[0] for row in evidence['2-and-6']['hand'] if row[2] == 'action'] == plan['openingActions']
        if foe_chance_reshuffle:
            (source,) = plan['battles']
            assert [entry[1] for entry in deck] == plan['decks']['player']
            (encounter,) = [row for row in qa.read_movement_trace(page)['replies'] if row[0] == 37]
            assert encounter[2:] == [-1, 'CPU', '30,10,40', '20004', 1, 0, 0, 0, 0, 0, 0], encounter
            assert source['landId'] == 20067 and source['enemy'] == 10023 and source['hp'] == [[13, 15, 14], [10]]
            evidence['encounter'] = encounter
            evidence['foeChanceReshuffle'] = check_foe_chance_reshuffle(page, stage, battle, args.screens, source, plan)
            trace = qa.read_movement_trace(page)
            assert trace['readySends'] == [['settled', 'complete']] and trace['characterRequests'] == [[35, 6, 1]]
            assert trace['actions'] == [[13, quest[0], 1], [16, quest[0], 1, 1]], trace['actions']
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert qa.quest_deck(args.database, avatar_id) == [entry[:3] + (1,) for entry in deck]
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert not errors, errors
            return
        if lily_passives:
            (source,) = plan['battles']
            player_ids = plan['decks']['player']
            assert [entry[1] for entry in deck] == player_ids, deck
            assert plan['activeReversal'] and plan['questGrant']['questStartAp'] == 1, plan['questGrant']
            evidence['originalQuestGrant'] = plan['questGrant']
            (encounter,) = [row for row in qa.read_movement_trace(page)['replies'] if row[0] == 37]
            assert encounter[2:] == [-1, 'CPU', ','.join(map(str, player_ids)), '40001', 1, 0, 0, 0, 0, 0, 0], encounter
            evidence['encounter'] = encounter
            evidence['lilyPassiveRows'] = check_q20855_passive_rows(page, stage, battle, args.screens, source)
            trace = qa.read_movement_trace(page)
            assert trace['actions'] == [[13, quest[0], 1], [16, quest[0], 1, 1]], trace['actions']
            assert trace['readySends'] == [['settled', 'complete']]
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert qa.quest_deck(args.database, avatar_id) == [entry[:3] + (1,) for entry in deck]
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert not errors, errors
            return
        if transformation:
            player_ids = plan['decks']['player']
            assert [entry[1] for entry in deck] == player_ids, deck
            assert plan['fixtureEntrySlot'] == 1 and quest[4] == plan['fixtureProgress'] == 0, quest
            (source,) = plan['battles']
            (encounter,) = [row for row in qa.read_movement_trace(page)['replies'] if row[0] == 37]
            if living_transform:
                assert encounter[2:] == [-1, 'CPU', ','.join(map(str, player_ids)), '20020', 15,
                                         *source['playerDamage'], *source['constructor']['appliedEnemyDamage']], encounter
                evidence['privatePlayerMaxHp'] = plan['privatePlayerMaxHp']
                assert evidence['privatePlayerMaxHp'] == {'cardId': 30, 'original': 13, 'override': 512}
            else:
                assert player_ids == [30, 10, 40] and encounter[2:] == [-1, 'CPU', '30,10,40', '20020', 15, 0, 0, 0, 39, 0, 0], encounter
            evidence['encounter'] = encounter
            check = check_q973_turn18_transform if living_transform else check_q973_transform
            evidence['q973Transformation'] = check(page, stage, battle, args.screens, source)
            trace = qa.read_movement_trace(page)
            assert trace['actions'] == [[13, quest[0], 1], [16, quest[0], 1, 1]], trace['actions']
            assert trace['readySends'] == [['settled', 'complete']] and not trace.get('characterRequests'), trace
            assert not any(packet[0] in (41, 57, 58, 72) for packet in trace['replies']), trace['replies']
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert qa.quest_deck(args.database, avatar_id) == [entry[:3] + (1,) for entry in deck]
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert not errors, errors
            return
        if args.case == 'event-chance':
            (source,) = plan['battles']
            equipment = plan['equipment']
            assert (equipment['eventDefinition'], equipment['firstPhysicalAction'], equipment['eventNo']) == (36, 925, 5), equipment
            slots = qa.query(args.database, """
                SELECT s.card_id, s.deck_position, s.card_position
                FROM chara_card_slot_inventories s JOIN chara_card_decks d ON d.id = s.chara_card_deck_id
                WHERE d.avatar_id = ? AND d.name = 'Deck 1' AND s.kind = 2
            """, avatar_id)
            assert slots == [(equipment['eventDefinition'], equipment['partyPosition'], equipment['cardPosition'])], slots
            (encounter,) = [p for p in qa.read_movement_trace(page)['replies'] if p[0] == 37]
            assert list(quest[6:]) == source['playerDamage'] == [0, 0, 0], quest
            assert encounter[2:] == [-1, 'CPU', str(player_card), '1004', 11, 0, 0, 0, 0, 0, 0], encounter
            evidence.update(equipment=equipment, encounter=encounter)
            evidence['eventChance'] = check_event_chance(page, stage, battle, args.screens, source, plan['chance'], evidence['2-and-6'])
            trace = qa.read_movement_trace(page)
            assert trace['actions'] == [[13, quest[0], 1], [16, quest[0], 1, 1]], trace['actions']
            assert trace['readySends'] == [['settled', 'complete']]
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert qa.quest_deck(args.database, avatar_id) == [entry[:3] + (1,) for entry in deck]
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert not errors, errors
            return
        if args.case == 'event-heal':
            (source,) = plan['battles']
            damage = source['playerDamage']
            assert list(quest[6:]) == damage, quest
            if player_card == 24:
                equipment = plan['equipment']
                assert (equipment['stockMutation'], equipment['accepted'], equipment['cardPosition']) == (
                    'Avatar#update_slot_card_deck', 0, 1,
                ), equipment
                slots = qa.query(args.database, """
                    SELECT s.card_id, s.deck_position, s.card_position
                    FROM chara_card_slot_inventories s JOIN chara_card_decks d ON d.id = s.chara_card_deck_id
                    WHERE d.avatar_id = ? AND d.name = 'Deck 1' AND s.kind = 2
                """, avatar_id)
                assert slots == [(37, 0, 1)], slots
                evidence['equipment'] = equipment
            (encounter,) = [p for p in qa.read_movement_trace(page)['replies'] if p[0] == 37]
            assert encounter[2:] == [-1, 'CPU', str(player_card), '1004', 11, *damage, 0, 0, 0], encounter
            assert [row for row in evidence['2-and-6']['hand'] if row[2] == 'event'] == [[943, True, 'event']]
            evidence['encounter'] = encounter
            evidence['eventHeal'] = check_event_heal(page, stage, battle, args.screens, source)
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert qa.quest_deck(args.database, avatar_id) == [deck[0][:3] + (1,)]
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert not errors, errors
            return
        if args.case == 'combat-heal':
            assert quest[6:] == (2, 0, 0), quest
            (encounter,) = [p for p in qa.read_movement_trace(page)['replies'] if p[0] == 37]
            assert encounter[2:] == [-1, 'CPU', '23', '1004', 11, 2, 0, 0, 0, 0, 0], encounter
            expect(battle.locator('#quest-battle-player-hp')).to_have_text('6/8')
            evidence['encounter'] = encounter
            (source,) = plan['battles']
            evidence['combatHeal'] = check_combat_heal(page, stage, battle, args.screens, source)
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert qa.quest_deck(args.database, avatar_id) == [deck[0][:3] + (1,)]
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert not errors, errors
            return
        if args.case == 'move-heal':
            assert quest[6:] == (1, 0, 0), quest
            (encounter,) = [p for p in qa.read_movement_trace(page)['replies'] if p[0] == 37]
            assert encounter[2:] == [-1, 'CPU', '21', '1004', 11, 1, 0, 0, 0, 0, 0], encounter
            evidence['encounter'] = encounter
            evidence['moveHeal'] = check_move_heal(page, stage, battle, args.screens)
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert qa.quest_deck(args.database, avatar_id) == [deck[0][:3] + (1,)]
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert not errors, errors
            return
        if post_dice:
            assert [entry[1] for entry in deck] == plan['decks']['player'] == [30, 10, 40], deck
            (encounter,) = [packet for packet in qa.read_movement_trace(page)['replies'] if packet[0] == 37]
            assert encounter[2:] == [-1, 'CPU', '30,10,40', '1109,1109,20007', 2, 0, 0, 0, 16, 16, 21], encounter
            assert plan['fixtureSlot'] == 1 and plan['canonicalSlot'] == 10 and plan['seeds'] == [13], plan['evidence']
            expect(battle).to_have_attribute('data-stage', '2')
            expect(battle).to_have_attribute('data-encounter-key', f'{quest[0]}:1')
            expect(battle.locator('#quest-battle-player-hp')).to_have_text('13/13')
            qa.music(page, 'quest-duel', 'bgm010.mp3')
            draw = evidence['2-and-6']
            assert draw['deckStart'] == [55, 18, 18] and draw['openingRange'] == 2, draw
            assert draw['hand'] == [[card, True, 'action'] for card in (13, 12, 14, 3, 35)] + [[464, True, 'event']], draw
            (source,) = plan['battles']
            binder = qa.owned_character_cards(args.database, avatar_id)
            evidence['postDiceFeat'] = check_q817_post_dice(page, stage, battle, args.screens, source)
            trace = qa.read_movement_trace(page)
            assert [p[0] for p in trace['sent'] if p[0] in (22, 23, 26, 33, 34, 35)] == [22, 23, 26, 34, 33]
            assert not any(p[0] in (13, 19, 22, 24, 25, 41) for p in trace['replies'])
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert qa.quest_deck(args.database, avatar_id) == [entry[:3] + (1,) for entry in deck]
            assert qa.owned_character_cards(args.database, avatar_id) == binder
            assert not errors, errors
            return
        if foe_afterimage:
            assert [entry[1] for entry in deck] == plan['decks']['player'] == [30, 10, 40], deck
            assert quest[4] == 0 and quest[6:] == (0, 0, 0), quest
            (encounter,) = [p for p in qa.read_movement_trace(page)['replies'] if p[0] == 37]
            assert encounter[2:] == [-1, 'CPU', '30,10,40', '1111', 13, 0, 0, 0, 0, 0, 0], encounter
            expect(battle).to_have_attribute('data-stage', '13')
            expect(battle).to_have_attribute('data-encounter-key', f'{quest[0]}:1')
            expect(battle.locator('#quest-battle-opponent-hp')).to_have_text('19/19')
            qa.music(page, 'quest-duel', 'bgm000.mp3')
            draw = evidence['2-and-6']
            assert draw['deckStart'] == [50, 18, 6] and draw['openingRange'] == 2, draw
            assert draw['hand'] == [[card, True, 'action'] for card in (35, 45, 31, 10, 44)] + [[61, True, 'event']], draw
            (source,) = plan['battles']
            evidence['foeAfterimage'] = play_q819_feat496(page, stage, battle, args.screens, source)
            assert [code for code, _ in sent_quest_actions(page) if code >= 22] == [22, 23, 26, 34]
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert qa.quest_deck(args.database, avatar_id) == [entry[:3] + (1,) for entry in deck]
            assert not errors, errors
            return
        if q817:
            assert [entry[1] for entry in deck] == plan['decks']['player'] == [30, 10, 40], deck
            assert quest[4] == 0 and quest[6:] == (0, 0, 0), quest
            encounter, = [packet for packet in qa.read_movement_trace(page)['replies'] if packet[0] == 37]
            assert encounter[2:] == [-1, 'CPU', '30,10,40', '1109', 13, 0, 0, 0, 0, 0, 0], encounter
            assert evidence['2-and-6']['deckStart'] == [50, 18, 6] and evidence['2-and-6']['openingRange'] == 2
            expect(battle.locator('#quest-battle-player-hp')).to_have_text('13/13')
            expect(battle.locator('#quest-battle-opponent-hp')).to_have_text('17/17')
            evidence['entryArk'] = check_opponent_hover(
                page, stage, battle, args.screens, stats=(1109, '律法之箱', 17, 6, 6, 1), skills=(491,),
                prefix='03-q817-entry-ark', player_hp=13,
            )
            if args.case in ('q817-opponents', 'q817-terminal'):
                evidence['q817Final'] = check_q817_final(page, stage, battle, args.screens, plan, args.database, avatar_id, quest, deck)
                if args.case == 'q817-terminal':
                    evidence['q817Terminal'] = check_q817_terminal(page, stage, battle, args.screens, args.database,
                                                                   avatar_id, quest, deck, plan['battles'][-1])
            else:
                assert [code for code, _ in sent_quest_actions(page) if code >= 22] == [22]
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert not errors, errors
            return
        if right_change:
            qa.music(page, 'quest-duel', 'bgm003.mp3')
            encounter, = [packet for packet in qa.read_movement_trace(page)['replies'] if packet[0] == 37]
            assert encounter[4:] == ['635,21,31', '1008', 3, 0, 0, 0, 0, 0, 0], encounter
            draw = evidence['2-and-6']
            assert draw['deckStart'] == [53, 18, 6] and draw['openingRange'] == 2, draw
            assert [card for card in draw['hand'] if card[2] == 'event'] == [[459, True, 'event']], draw
            evidence['encounter'] = encounter
            evidence['rightReserveChange'] = check_right_reserve_change(page, stage, battle, args.screens)
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert qa.quest_deck(args.database, avatar_id) == [entry[:3] + (1,) for entry in deck]
            assert [code for code, _ in sent_quest_actions(page) if code >= 22] == [22, 23, 26, 35]
            assert not errors, errors
            return
        if memory_land or args.case in ('opponent-hover', 'catalog-opponent-hover', 'multi-opponent-hover',
                                        'multi-opponent-knockout'):
            trace = qa.read_movement_trace(page)
            encounter, = [packet for packet in trace['replies'] if packet[0] == 37]
            assert quest[6:] == (0, 0, 0), quest
            evidence['encounter'] = encounter
            if quest_id == 970:
                assert encounter[4:] == [str(player_card), '1124,1124', 13, 0, 0, 0, 0, 0, 0], encounter
                knockout = args.case == 'multi-opponent-knockout'
                evidence['opponentHover'] = check_multi_opponent_hover(
                    page, stage, battle, args.screens, player_hp=13 if knockout else 7, second_front=knockout,
                    typography=typography,
                )
                if knockout:
                    evidence['opponentKnockout'] = check_foe_knockout(page, stage, battle, args.screens, plan)
            else:
                qa.music(page, 'quest-duel', 'bgm000.mp3')
                if memory_land:
                    expect(page.locator('#quest-map-view')).to_have_attribute('data-map-type', 'tutorial')
                    expect(battle).to_have_attribute('data-stage', '11')
                    expect(battle).to_have_attribute('data-encounter-key', f'{quest[0]}:1')
                    assert [p for p in trace['replies'] if p[0] == 128] == [[128, 3, 1]], trace['replies']
                    assert trace['actions'] == [[13, quest[0], 1], [16, quest[0], 1, 1]], trace['actions']
                if quest_id == 21047:
                    assert encounter[4:] == ['21', '1007', 11, 0, 0, 0, 0, 0, 0], encounter
                    evidence['opponentHover'] = check_opponent_hover(
                        page, stage, battle, args.screens, stats=(1007, '大蛙', 3, 2, 3, 1),
                        prefix='05-memoryland-large-frog',
                    )
                else:
                    assert encounter[4:] == ['21', '1004', 11, 0, 0, 0, 0, 0, 0], encounter
                    if quest_id == 2:
                        expect(battle).to_have_attribute('data-stage', '11')
                        expect(battle).to_have_attribute('data-encounter-key', f'{quest[0]}:1')
                    evidence['opponentHover'] = check_opponent_hover(
                        page, stage, battle, args.screens,
                        prefix='05-q2-map210-opponent' if quest_id == 2 else '05-q1-opponent',
                    )
            assert [code for code, _ in sent_quest_actions(page) if code == 22] == [22]
            if args.case != 'multi-opponent-knockout':
                assert [code for code, _ in sent_quest_actions(page) if code >= 22] == [22]
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            assert qa.quest_deck(args.database, avatar_id) == [deck[0][:3] + (1,)]
            assert not errors, errors
            return
        if forced:
            qa.music(page, 'quest-duel', 'bgm000.mp3')
            encounter, = [packet for packet in qa.read_movement_trace(page)['replies'] if packet[0] == 37]
            assert encounter[4:] == ['21,82', '1004', 11, 6, 0, 0, 0, 0, 0], encounter
            assert quest[6:] == (6, 0, 0), quest
            assert evidence['2-and-6']['deckStart'] == [52, 12, 18]
            assert [card for card in evidence['2-and-6']['hand'] if card[2] == 'event'] == [[262, True, 'event']]
            evidence['encounter'] = encounter
        elif replacement or two_cards:
            qa.music(page, 'quest-duel', 'bgm003.mp3')
            encounter, = [packet for packet in qa.read_movement_trace(page)['replies'] if packet[0] == 37]
            injury = 10 if forced_before_dice else 0
            assert encounter[4:] == ['635,21' if two_cards else '635', '1008', 3, injury, 0, 0, 0, 0, 0], encounter
            evidence['encounter'] = encounter
            if two_cards:
                assert evidence['2-and-6']['deckStart'] == [53, 12, 6]
                event = 460 if borrower or forced_before_dice else 262
                assert [card for card in evidence['2-and-6']['hand'] if card[2] == 'event'] == [[event, True, 'event']]
            if forced_before_dice:
                assert quest[6:] == (10, 0, 0), quest
        else:
            evidence['5-and-7'] = check_attention_controls(page, stage, battle, args.screens,
                                                           player_card, plan['skillId'], plan['skillName'])
        if bench_hover:
            active = battle.locator('#quest-battle-player-character')
            expect(active).to_have_attribute('data-card-id', '635')
            gregor_raster = character_raster(active)
            evidence['benchHover'] = {'before': check_bench_hover(
                page, stage, battle, args.screens, reserve_index=1, card_id=21, hp=7, skill_id=25,
                typography=typography[:2] if typography else None,
            )}
        evidence['4'] = play_movement(page, stage, battle, args.screens, plan['direction'], plan.get('movementCards', []))
        move = evidence['4']['receipt']
        assert move[2] in (0, 1) and move[3] == plan['range'], move
        if plan.get('playerFirst') is not None:
            assert bool(move[2]) is plan['playerFirst'], move
        if forced:
            assert move[4:] == [[], [[51, False]], 0, 1, 0, 0], move
        if forced_before_dice:
            assert move[4:] == [[], [], 0, 0, 0, 0], move
        if not move[2] and not (replacement or two_cards):
            if args.case == 'presentation':
                evidence['3-and-8'] = check_enemy_first(page, stage, battle, args.screens, plan.get('defense', []),
                                                         foe_portrait=foe_portrait)
            else:
                wait_for_own_attack(page, battle, plan.get('defense', []))
        if two_cards:
            if forced:
                evidence['4']['forcedChange'] = check_forced_change(
                    page, stage, battle, args.screens, evidence['2-and-6']['hand'],
                )
            elif forced_before_dice:
                evidence['4']['forcedChange'] = check_forced_change_before_dice(
                    page, stage, battle, args.screens, evidence['2-and-6']['hand'],
                )
            elif borrower:
                evidence['1'] = play_borrower_changes(page, stage, battle, args.screens)
            else:
                evidence['4']['voluntaryChange'] = check_voluntary_change(
                    page, stage, battle, args.screens, inspect_opponent=bench_hover,
                )
                if bench_hover:
                    expect(active).to_have_attribute('data-card-id', '21')
                    grunwald_raster = character_raster(active)
                    bench = evidence['benchHover']
                    bench['after'] = check_bench_hover(
                        page, stage, battle, args.screens, reserve_index=0, card_id=635, hp=11, skill_id=1262,
                    )
                    assert bench['before']['raster'] == grunwald_raster, bench['before']
                    assert bench['after']['raster'] == gregor_raster, bench['after']
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
            assert qa.quest_inventory(args.database, avatar_id) == [quest[:2] + (2,) + quest[3:]]
            expected_lock = [entry[:3] + (1,) for entry in deck]
            assert qa.quest_deck(args.database, avatar_id) == expected_lock, expected_lock
        elif replacement:
            evidence['1'] = play_feat_replacement(page, stage, battle, args.screens)
            assert len(live) == 5 and all(not socket.is_closed() for socket in live), live
        elif eased:
            evidence['1'] = play_eased_thorn(page, stage, battle, args.screens)
        elif args.case == 'counter-guard':
            evidence['1'] = play_counter_guard(page, stage, battle, args.screens)
        elif args.case == 'skill':
            evidence['1'] = play_starter_skill(page, stage, battle, args.screens, plan)
        else:
            finish_stock_attack(page, battle)
            if args.case == 'presentation':
                evidence['finalRollInspection'] = check_foe_inspection_during_final_roll(page, stage, battle, args.screens)
        if plan.get('wins', True):
            evidence['9'] = verify_terminal(page, stage, args.screens, live, quest_id, quest)
            assert qa.quest_inventory(args.database, avatar_id) == []
            assert qa.quest_deck(args.database, avatar_id)[0][-1] == 0
        trace = qa.read_movement_trace(page)
        assert [code for code, _ in trace['sent'] if code == 22] == [22]
        phases = page.evaluate('window.qaBattleMotion.stages')
        painted_order = [next((index for index, sample in enumerate(phases) if sample.get('phase') == phase), -1)
                         for phase in ('opening', 'draw', 'move')]
        assert painted_order[0] >= 0 and painted_order == sorted(set(painted_order)), phases
        assert not errors, errors
    finally:
        evidence['wire'] = qa.read_movement_trace(page)
        evidence['motion'] = page.evaluate('window.qaBattleMotion')
        if args.case == 'move-heal' and 'moveHeal' not in evidence:
            evidence['moveHealMotion'] = page.evaluate('window.qaBattleHeal')
        if args.case == 'combat-heal' and 'combatHeal' not in evidence:
            evidence['combatHealMotion'] = page.evaluate('window.qaBattleHeal')
        if args.case == 'event-heal' and 'eventHeal' not in evidence:
            evidence['eventHealMotion'] = page.evaluate('window.qaBattleHeal')
            evidence['eventUseMotion'] = page.evaluate('window.qaEventCardUse')
        if args.case == 'event-chance' and 'eventChance' not in evidence:
            evidence['chanceDrawMotion'] = page.evaluate('window.qaChanceDraw')
            evidence['eventUseMotion'] = page.evaluate('window.qaEventCardUse')
        if stock_reshuffle and 'stockReshuffle' not in evidence:
            evidence['reshuffleTimeline'] = page.evaluate('window.qaStagedDraw')
        if own_chance_reshuffle and 'ownChanceReshuffle' not in evidence:
            evidence['reshuffleTimeline'] = page.evaluate('window.qaStagedDraw')
            evidence['chanceDrawMotion'] = page.evaluate('window.qaChanceDraw')
            evidence['eventUseMotion'] = page.evaluate('window.qaEventCardUse')
        if foe_chance_reshuffle and 'foeChanceReshuffle' not in evidence:
            evidence['foeChanceMotion'] = page.evaluate('window.qaFoeChanceReshuffle')
            evidence['reshuffleTimeline'] = page.evaluate('window.qaStagedDraw')
        (args.screens / 'battle-numbered-wire.json').write_text(json.dumps(evidence, indent=2) + '\n')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=4389)
    parser.add_argument('--database', required=True, type=lambda name: Path(name).resolve())
    parser.add_argument('--user', required=True, help='Disposable original player')
    parser.add_argument('--password-file', type=Path, required=True)
    parser.add_argument('--screens', required=True, type=Path)
    parser.add_argument('--chromium', default='/usr/bin/chromium')
    parser.add_argument('--case', choices=('presentation', 'next-progress', 'weapon-modifiers', 'move-heal', 'combat-heal', 'event-heal', 'event-chance', 'skill', 'counter-guard', 'eased-condition',
                                          'feat-replacement', 'voluntary-change', 'borrower-change', 'forced-change',
                                          'forced-change-before-dice', 'bench-hover', 'opponent-hover',
                                          'catalog-opponent-hover', 'multi-opponent-hover',
                                          'multi-opponent-knockout', 'right-reserve-change', 'q817-opening-hover', 'q817-opponents',
                                          'q819-feat496', 'memoryland-opponent-hover', 'memoryland-ordinary-opponent-hover',
                                          'q817-terminal', 'q817-post-dice', 'q973-transform', 'q973-turn18-transform',
                                          'q20855-passive-rows', 'q1-mixed-passive-rows', 'q1-multirow-hand', 'q1-stock-reshuffle',
                                          'q1-own-chance-reshuffle', 'q20018-foe-chance-reshuffle'),
                        default='presentation')
    parser.add_argument('--plan', type=Path, help='Verified original duel plan for skill, healing, knockout, passive rows or advanced Quests')
    parser.add_argument('--foe-portrait-recovery', action='store_true',
                        help='Temporarily fail only the Q4 opponent portrait, then verify it recovers with live battle controls')
    parser.add_argument('--reverse-golden', type=Path, help='780×680 Flash frame for Q82 feat 25 or Q970 feat 521')
    parser.add_argument('--reverse-before', type=Path, help='Matching native frame before the reverse typography change')
    parser.add_argument('--reverse-golden-524', type=Path, help='Optional 780×680 Flash frame with Q970 feat 524 selected')
    args = parser.parse_args()
    if args.foe_portrait_recovery and args.case != 'presentation':
        parser.error('--foe-portrait-recovery requires --case presentation')
    if (args.case in ('skill', 'combat-heal', 'event-heal', 'event-chance', 'multi-opponent-knockout', 'q817-opening-hover', 'q817-opponents', 'q817-terminal',
                      'q817-post-dice', 'q819-feat496', 'q973-transform', 'q973-turn18-transform',
                      'q20855-passive-rows', 'q1-mixed-passive-rows', 'q1-multirow-hand', 'q1-stock-reshuffle',
                      'q1-own-chance-reshuffle', 'q20018-foe-chance-reshuffle')) != (args.plan is not None):
        parser.error('This case requires an original --plan' if args.plan is None else 'This case does not take an original --plan')
    if args.reverse_golden and args.case not in ('bench-hover', 'multi-opponent-hover'):
        parser.error('--reverse-golden is scoped to bench-hover or multi-opponent-hover')
    if args.reverse_before and not args.reverse_golden:
        parser.error('--reverse-before requires the matching --reverse-golden')
    if args.reverse_golden_524 and (not args.reverse_golden or args.case != 'multi-opponent-hover'):
        parser.error('--reverse-golden-524 requires the Q970 --reverse-golden baseline')
    if any(path and not path.is_file() for path in (args.reverse_golden, args.reverse_before, args.reverse_golden_524)):
        parser.error('Reverse comparisons use existing 780×680 image files')
    if args.case in ('next-progress', 'weapon-modifiers'):
        plan = {'questId': 20380, 'cardId': 1}
    elif args.case in ('memoryland-opponent-hover', 'memoryland-ordinary-opponent-hover'):
        plan = {'questId': 21047 if args.case == 'memoryland-opponent-hover' else 1, 'cardId': 21}
    elif args.case in ('move-heal', 'opponent-hover', 'catalog-opponent-hover', 'multi-opponent-hover'):
        quest_id = {'move-heal': 1, 'opponent-hover': 1, 'catalog-opponent-hover': 2, 'multi-opponent-hover': 970}[args.case]
        plan = {'questId': quest_id, 'cardId': 21}
    elif args.case == 'right-reserve-change':
        plan = {'questId': 82, 'cardId': 635, 'openingActions': [12, 24, 57, 41, 56]}
    elif args.case == 'forced-change':
        plan = {
            'questId': 1, 'cardId': 21, 'direction': 1, 'openingActions': [12, 18, 4, 2, 39],
            'playerFirst': False, 'range': 3, 'wins': False,
        }
    elif args.case in ('borrower-change', 'forced-change-before-dice'):
        plan = {
            'questId': 82, 'cardId': 635, 'direction': int(args.case == 'forced-change-before-dice'),
            'openingActions': [40, 38, 15, 35, 49],
            'playerFirst': True, 'range': 2, 'wins': False,
        }
    elif args.case in ('voluntary-change', 'bench-hover'):
        plan = {
            'questId': 82, 'cardId': 635, 'direction': 3, 'openingActions': [13, 19, 4, 2, 39],
            'playerFirst': False, 'range': 2, 'wins': False,
        }
    elif args.case == 'feat-replacement':
        plan = {
            'questId': 82, 'cardId': 635, 'direction': 0, 'openingActions': [9, 29, 4, 42, 47],
            'playerFirst': False, 'range': 2, 'wins': False,
        }
    elif args.case == 'eased-condition':
        plan = {
            'questId': 1, 'cardId': 3, 'skillId': 7, 'skillName': '茨林', 'direction': -1,
            'openingActions': [27, 2, 60, 45, 32], 'movementCards': [[45, False]],
            'playerFirst': True, 'range': 1, 'wins': False,
        }
    elif args.case == 'counter-guard':
        plan = {
            'questId': 1, 'cardId': 82, 'skillId': 100, 'skillName': '攻防抗衡', 'direction': 0,
            'openingActions': [27, 2, 60, 45, 32], 'movementCards': [[45, False]],
            'playerFirst': True, 'range': 2, 'wins': False,
        }
    elif args.plan:
        plan = json.loads(args.plan.read_text())
        if args.case == 'event-chance':
            assert plan['quest'] == 1 and plan['decks'] == {'player': [3], 'opponents': [[1004]]}, args.plan
            plan = {**plan, 'questId': 1, 'cardId': 3}
        elif args.case == 'event-heal':
            (player_card,) = plan['decks']['player']
            assert plan['quest'] == 1 and player_card in (21, 24), args.plan
            assert plan['decks']['opponents'] == [[1004]], args.plan
            plan = {**plan, 'questId': 1, 'cardId': player_card}
        elif args.case == 'combat-heal':
            assert plan['quest'] == 1 and plan['decks']['player'] == [23], args.plan
            assert plan['decks']['opponents'] == [[1004]], args.plan
            plan = {**plan, 'questId': 1, 'cardId': 23}
        elif args.case == 'multi-opponent-knockout':
            assert plan['playerCard'] == 30, plan['playerCard']
            plan = {**plan, 'questId': 970, 'cardId': plan['playerCard']}
        elif args.case.startswith('q817-'):
            assert plan['quest'] == 817 and plan['map'] == 30 and plan['reachedFinal'], args.plan
            if args.case == 'q817-terminal':
                assert plan['battles'][-1].get('result') == 0 and plan['battles'][-1].get('turn') == 18, args.plan
            plan = {**plan, 'questId': 817, 'cardId': plan['decks']['player'][0]}
        elif args.case == 'q819-feat496':
            assert plan['quest'] == 819 and plan['map'] == 30 and plan['decks']['opponents'] == [[1111]], args.plan
            plan = {**plan, 'questId': 819, 'cardId': plan['decks']['player'][0]}
        elif args.case in ('q973-transform', 'q973-turn18-transform'):
            assert plan['quest'] == 973 and plan['map'] == 36 and plan['decks']['opponents'][-1] == [20020], args.plan
            plan = {**plan, 'questId': 973, 'cardId': plan['decks']['player'][0]}
        elif args.case == 'q20855-passive-rows':
            assert plan['quest'] == 20855 and plan['map'] == 300 and plan['decks']['opponents'] == [[40001]], args.plan
            plan = {**plan, 'questId': 20855, 'cardId': plan['decks']['player'][0]}
        elif args.case == 'q20018-foe-chance-reshuffle':
            assert (plan['quest'], plan['map'], plan['seed']) == (20018, 201, 0), args.plan
            assert plan['decks'] == {'player': [30, 10, 40], 'opponents': [[20004]]}, args.plan
            plan = {**plan, 'questId': 20018, 'cardId': 30}
        elif args.case in ('q1-mixed-passive-rows', 'q1-multirow-hand', 'q1-stock-reshuffle', 'q1-own-chance-reshuffle'):
            assert plan['quest'] == 1 and plan['decks'] == {'player': [2001], 'opponents': [[1004]]}, args.plan
            if args.case == 'q1-own-chance-reshuffle':
                assert plan['seed'] == 0 and plan['ownChance']['phase'] in ('move', 'attack', 'defense'), args.plan
            plan = {**plan, 'questId': 1, 'cardId': 2001}
    else:
        plan = {
            'questId': 4, 'cardId': 21, 'skillId': 25, 'skillName': '猛擊', 'direction': 1, 'playerFirst': False,
            'range': 1, 'openingActions': [41, 26, 9, 27, 56],
        }
    args.screens.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as tool:
        browser = tool.chromium.launch(executable_path=args.chromium, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
        try:
            reduced_motion = 'no-preference' if args.case == 'feat-replacement' else 'reduce'
            page = browser.new_page(viewport={'width': 780, 'height': 680}, device_scale_factor=1, reduced_motion=reduced_motion)
            check_battle(page, args, plan)
        finally:
            browser.close()
    print(f'Original Ruby battle accepted ({args.case}).')


if __name__ == '__main__':
    main()
