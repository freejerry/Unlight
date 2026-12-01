import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { observeGameDuel } from '../../web-client/session.js';
import { encodeCommand, readReply } from '../../web-client/wire.js';
import { formatDuelMessage, formatHitPointMessage } from '../../web-client/duel-message.js';

import { opening, opening3v3, originalMove, originalCombat, originalTurnTwo, original3v3Change, original3v3Defeat }
  from './fixtures/match-duel-traces.mjs';

// Original master data base HP (chara_cards.hp) for the captured rosters.
const hitPoints = new Map([[421, 3], [321, 5], [61, 6], [422, 4], [141, 6], [351, 6], [21, 7], [31, 7], [111, 7],
  [401, 7], [451, 7], [1, 8], [3, 10], [41, 7], [423, 5], [131, 7], [42, 8], [155, 13], [434, 15], [351, 6]]);

/** `stockEvents`: event ActionCard IDs the action-card catalog reports as playable stock fillers. */
function installCatalog(t, stockEvents = []) {
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    const { pathname, searchParams } = new URL(url, 'http://catalog.invalid');
    if (pathname === '/api/action-card-catalog') {
      const cards = searchParams.getAll('id').map(Number).filter(id => stockEvents.includes(id))
        .map(id => ({ id, eventNo: 0, stockEventFiller: true }));
      return { ok: true, json: async () => ({ cards }) };
    }
    if (pathname !== '/api/quest-character-cards') return { ok: false, json: async () => ({}) };
    const ids = searchParams.get('ids').split(',').map(Number);
    return { ok: true, json: async () => ({ cards: ids.filter(id => hitPoints.has(id)).map(id => ({ id, hp: hitPoints.get(id) })) }) };
  };
  t.after(() => { globalThis.fetch = original; });
}

export function gamePeer(t, opening, { onFinish } = {}) {
  const observers = new Set();
  const writes = [];
  const lifetime = new AbortController();
  const socket = {
    closed: new Promise(() => {}),
    assertOpen() {},
    observe(commands, receive) {
      const observer = { commands, receive };
      observers.add(observer);
      return () => observers.delete(observer);
    },
    send(command, fields) {
      writes.push(Buffer.from(encodeCommand(command, fields).slice(2, -1)).toString('hex'));
    },
  };
  const duel = observeGameDuel(socket, opening, { onFinish, signal: lifetime.signal });
  t.after(() => lifetime.abort());
  return { duel, writes, receive(...bodies) {
    for (const hex of bodies) {
      const body = Buffer.from(hex, 'hex');
      const command = body.readUInt16BE();
      for (const observer of [...observers]) {
        if (observers.has(observer) && observer.commands.includes(command)) observer.receive(readReply(body));
      }
    }
  } };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

/** Drive one Game peer through an original trace, issuing each recorded request through the public duel API. */
export async function replayGameTrace(duel, writes, receive, trace, label) {
  const scope = extra => ({ ...extra, exchangeKey: duel.snapshot.exchange?.key });
  const moveScope = extra => ({ ...extra, moveTurn: duel.snapshot.ready?.turn });
  const requests = {
    7: () => duel.ready(),
    8: body => duel.chooseMove(body.readInt8(2), moveScope()),
    9: body => duel.addMoveCard(body.readInt32BE(2), moveScope({ up: body.readInt8(7) === 1 })),
    10: body => duel.removeMoveCard(body.readInt32BE(2), moveScope()),
    11: () => duel.commitMove(moveScope()),
    13: body => duel.addBattleCard(body.readInt32BE(2), scope({ up: body.readInt8(7) === 1 })),
    14: body => duel.removeBattleCard(body.readInt32BE(2), scope()),
    15: body => duel.addBattleCard(body.readInt32BE(2), scope({ up: body.readInt8(7) === 1 })),
    16: body => duel.removeBattleCard(body.readInt32BE(2), scope()),
    17: body => (duel.snapshot.phase === 'moved' ? duel.rotateBattleCard(body.readInt32BE(2), scope())
      : duel.rotateMoveCard(body.readInt32BE(2), moveScope())),
    18: () => duel.commitBattle(scope()),
    19: () => duel.commitBattle(scope()),
    20: body => duel.chooseCharacter(body.readInt8(2)),
  };
  const rejected = [];
  for (const line of trace) {
    const [direction, hex] = line.split(' ');
    if (line === 'CS 0003') continue; // The connection's keep-alive, which the duel does not send.
    const body = Buffer.from(hex, 'hex');
    if (direction === 'CS') {
      const action = requests[body.readUInt16BE()](body);
      void action.catch(error => rejected.push(`${line}: ${error?.kind ?? error}`));
      await settle();
      assert.equal(writes.at(-1), hex, `${label} ${line}`);
    } else {
      receive(hex);
      await settle();
      const { phase, exchange } = duel.snapshot;
      assert.notEqual(phase, 'uncertain', `${label} ${line}`);
      assert.notEqual(exchange?.phase, 'uncertain', `${label} ${line}`);
    }
  }
  await settle();
  return rejected;
}

test('the Quest battle core replays an original 18-turn 3vs3 Game duel with a knockout and a draw on both peers', async t => {
  installCatalog(t);
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/match-3v3-time-up.json', import.meta.url), 'utf8'));
  for (const role of ['host', 'guest']) {
    const { roster, trace } = fixture[role];
    const other = fixture[role === 'host' ? 'guest' : 'host'].roster;
    const finished = [];
    const { duel, writes, receive } = gamePeer(t, { ...opening3v3, playerCardIds: roster, opponentCardIds: [other[0], 0, 0] },
      { onFinish: value => finished.push(value) });
    assert.deepEqual(await replayGameTrace(duel, writes, receive, trace, role), []);
    const { turn, outcome, exchangeHistory, roster: parties } = duel.snapshot;
    assert.equal(turn, 18);
    assert.equal(finished.length, 1);
    assert.equal(outcome.state, 'bonus-pending');
    assert.equal(outcome.duel.result, fixture.hostResult);
    assert.equal(exchangeHistory.at(-1).boundary, 'terminal');
    const fallen = parties[role === 'guest' ? 'player' : 'opponent'];
    assert.equal(fallen.activeIndex, 1);
    assert.equal(fallen.cards[0].alive, false);
  }
});

test('the Quest battle core replays the original 1vs1 Move, both exchanges and turn-two Forward on both peers', async t => {
  installCatalog(t);
  for (const [name, fixture] of Object.entries({ originalMove, originalCombat, originalTurnTwo })) {
    for (const role of ['host', 'guest']) {
      const { duel, writes, receive } = gamePeer(t, opening);
      assert.deepEqual(await replayGameTrace(duel, writes, receive, fixture[role], `${name} ${role}`), []);
      const { turn, result, direction, exchangeHistory } = duel.snapshot;
      if (name === 'originalTurnTwo') {
        // The capture ends once turn two's Forward is acknowledged, after both turn-one exchanges.
        assert.deepEqual([turn, exchangeHistory.length, typeof direction], [2, 2, 'number'], `${name} ${role}`);
      } else assert.ok(result, `${name} ${role} move result`);
      if (name === 'originalCombat') assert.ok(exchangeHistory.length >= 1, `${name} ${role} exchanges`);
    }
  }
});

test('the Quest battle core replays the original 3vs3 voluntary and defeated changes with masked foe reserves', async t => {
  installCatalog(t);
  const cases = [
    ['voluntary', original3v3Change, { host: [21, 1, 31], guest: [21, 3, 41] }, () => [21, 0, 0]],
    ['defeated', original3v3Defeat, { host: [423, 1, 31], guest: [421, 3, 41] }, role => [role === 'host' ? 421 : 423, 0, 0]],
  ];
  for (const [kind, fixture, rosters, foe] of cases) {
    for (const role of ['host', 'guest']) {
      const { duel, writes, receive } = gamePeer(t, { ...opening3v3, playerCardIds: rosters[role], opponentCardIds: foe(role) });
      assert.deepEqual(await replayGameTrace(duel, writes, receive, fixture[role], `${kind} ${role}`), []);
      const { lastCharacterChange, roster } = duel.snapshot;
      assert.equal(lastCharacterChange?.kind, kind === 'voluntary' ? 'movement' : 'defeated');
      // The host changed to Evarist #1 in both captures; the guest sees that seat disclosed.
      const changed = roster[role === 'host' ? 'player' : 'opponent'];
      assert.equal(changed.activeIndex, 1);
      assert.equal(changed.cards[1].cardId, 1);
    }
  }
});

test('a movement feat that deals extra action cards lands in the hand and as an extra deal on both peers', async t => {
  installCatalog(t);
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/match-3v3-feat-deal.json', import.meta.url), 'utf8'));
  for (const role of ['host', 'guest']) {
    const { roster, trace } = fixture[role];
    const other = fixture[role === 'host' ? 'guest' : 'host'].roster;
    const { duel, writes, receive } = gamePeer(t, { ...opening3v3, playerCardIds: roster, opponentCardIds: [other[0], 0, 0] });
    assert.deepEqual(await replayGameTrace(duel, writes, receive, trace, role), []);
    const { extraDeals, hand, result, feats } = duel.snapshot;
    assert.ok(result, `${role} move result`);
    // Both Bridgets used feat #736: three action cards for the user, a covered count for the other side.
    const own = extraDeals.find(({ cards }) => cards.length === 3);
    const foe = extraDeals.find(({ opponentDrawCount }) => opponentDrawCount === 3);
    assert.ok(own && foe, `${role} extra deals`);
    for (const { id } of own.cards) assert.ok(hand.some(card => card.id === id), `${role} dealt ${id}`);
    assert.equal(feats.used.filter(({ featId }) => featId === 736).length, 2);
  }
});

test('Game log lines from SC5/SC6 land in the battle snapshot as DuelMessage text without touching the duel', async t => {
  installCatalog(t);
  const trace = original3v3Defeat.host;
  // Server lines (SC6) interleave with the line HP.as writes for the SC43 damage to the host's active character.
  const lines = trace.filter(line => line.startsWith('SC 0006') || line.startsWith('SC 002b01')).map(line => {
    const body = Buffer.from(line.slice(3), 'hex');
    if (body.readUInt16BE() === 43) return formatHitPointMessage('damage', true, body.readUInt32BE(3));
    return formatDuelMessage(body.subarray(6, 6 + body.readUInt32BE(2)).toString('utf8'));
  });
  assert.ok(lines.length >= 4, 'the capture carries original log lines');
  const { duel, writes, receive } = gamePeer(t, { ...opening3v3, playerCardIds: [423, 1, 31], opponentCardIds: [421, 0, 0] });
  assert.deepEqual(await replayGameTrace(duel, writes, receive, trace, 'defeated host'), []);
  const { messages } = duel.snapshot;
  assert.equal(Object.isFrozen(messages), true);
  assert.deepEqual(messages.map(({ text }) => text), lines.filter(Boolean));
  assert.ok(messages.some(({ text }) => text === '你受到了5點傷害'));
  assert.deepEqual(messages.map(({ sequence }) => sequence), messages.map((_, index) => index + 1));
});

test('DuelMessage formatting follows the Traditional Chinese client table', () => {
  assert.equal(formatDuelMessage('0:對手'), '開始遊戲與 對手');
  assert.equal(formatDuelMessage('3:'), '開始Multi Duel');
  assert.equal(formatDuelMessage('4:あなた'), 'あなた 取得主動權');
  assert.equal(formatDuelMessage('5:2'), '現在的距離 2');
  assert.match(formatDuelMessage('5:4'), /^距離變成不明了。\n/);
  assert.equal(formatDuelMessage('7:0'), '沒有攻擊');
  assert.equal(formatDuelMessage('7:13'), ' 決定攻擊力 13 點');
  assert.equal(formatDuelMessage('8:相手'), '相手 放棄攻擊');
  assert.equal(formatDuelMessage('11:1,利恩'), '利恩 得到「毒」狀態');
  assert.equal(formatDuelMessage('21:3,あなた'), 'あなた迴避了3點的傷害。');
  assert.equal(formatDuelMessage('22:9,相手'), '相手目前為禁止 前進, 換角状態');
  assert.equal(formatDuelMessage('10:'), null);
  assert.equal(formatDuelMessage('28:'), null);
});

test('status changes of an original 1vs1 Game duel are staged by the turn and exchange they arrived in', async t => {
  installCatalog(t, [61, 62, 63, 259, 457]);
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/match-buff-duel.json', import.meta.url), 'utf8'));
  const { duel, writes, receive } = gamePeer(t, { ...opening, playerCardIds: fixture.host.roster, opponentCardIds: fixture.guest.roster });
  assert.deepEqual(await replayGameTrace(duel, writes, receive, fixture.host.trace, 'host'), []);
  const { turn, buffEvents, exchangeHistory } = duel.snapshot;
  assert.equal(turn, 5);
  // Feat #228 after the host's turn-4 attack: SC73 before the dice of exchange 1, then the end-of-turn SC75 countdown
  // (turn delta -1) before exchange 2 closes. Both ride their exchange's presentation queue.
  assert.deepEqual(buffEvents, [
    { sequence: 1, turn: 4, stage: 3, exchangeKey: '4:1', op: 'on', side: 'player', index: 0, id: 3, value: 2, turns: 3 },
    { sequence: 2, turn: 4, stage: 5, exchangeKey: '4:2', op: 'update', side: 'player', index: 0, id: 3, value: 2, turns: -1 },
  ]);
  const queued = exchangeHistory.filter(({ turn }) => turn === 4)
    .map(({ key, healthEvents }) => [key, healthEvents.filter(({ kind }) => kind === 'buff').map(event => event.buffSequence)]);
  assert.deepEqual(queued, [['4:1', [1]], ['4:2', [2]]]);
});

test('poison of an original 1vs1 Game duel ticks before the Move result: damage first, then the countdown', async t => {
  installCatalog(t, [61, 62, 259, 457, 458]);
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/match-poison-duel.json', import.meta.url), 'utf8'));
  const { duel, writes, receive } = gamePeer(t, { ...opening, playerCardIds: fixture.host.roster, opponentCardIds: fixture.guest.roster });
  assert.deepEqual(await replayGameTrace(duel, writes, receive, fixture.host.trace, 'host'), []);
  const { turn, buffEvents, hitPointEvents, roster } = duel.snapshot;
  assert.equal(turn, 13);
  // Feat #253 lands in turn 10: the random curse is poison for two turns, queued in that exchange.
  // FinishPoisonStateEvent then runs after each determine_move_phase: SC43 (1, non-hostile) and SC75 (turn delta -1)
  // both arrive after the Move phase closes and before the Move result, so neither belongs to an exchange.
  assert.deepEqual(buffEvents, [
    { sequence: 1, turn: 10, stage: 3, exchangeKey: '10:1', op: 'on', side: 'opponent', index: 0, id: 1, value: 1, turns: 2 },
    { sequence: 2, turn: 11, stage: 1, op: 'update', side: 'opponent', index: 0, id: 1, value: 1, turns: -1 },
    { sequence: 3, turn: 12, stage: 1, op: 'update', side: 'opponent', index: 0, id: 1, value: 1, turns: -1 },
  ]);
  assert.deepEqual(hitPointEvents, [
    { sequence: 1, turn: 11, stage: 1, side: 'opponent', index: 0, kind: 'damage', value: 1, nonHostile: true, hp: 12 },
    { sequence: 2, turn: 12, stage: 1, side: 'opponent', index: 0, kind: 'damage', value: 1, nonHostile: true, hp: 11 },
  ]);
  assert.equal(roster.opponent.cards[0].hp, 11);
  // The source order of each tick: damage, then the countdown, then the Move result.
  const tick = fixture.host.trace.filter(line => /^SC (002b|004b|0012)/.test(line)).map(line => line.slice(3, 7));
  assert.deepEqual(tick.slice(tick.indexOf('004b') - 1, tick.indexOf('004b') + 2), ['002b', '004b', '0012']);
});

test('a cure of an original 1vs1 Game duel rides the last exchange of its turn', async t => {
  installCatalog(t, [259, 459]);
  const { cure } = JSON.parse(readFileSync(new URL('./fixtures/match-poison-duel.json', import.meta.url), 'utf8'));
  const { duel, writes, receive } = gamePeer(t, { ...opening, playerCardIds: cure.host.roster, opponentCardIds: cure.guest.roster });
  assert.deepEqual(await replayGameTrace(duel, writes, receive, cure.host.trace, 'host'), []);
  const { turn, buffEvents, hitPointEvents, feats, exchangeHistory, roster } = duel.snapshot;
  assert.equal(turn, 3);
  // The host's feat 253 paralyses C.C. in turn 1; the status counts down in the turn-2 Move phase.
  // finish_turn_antiseptic_feat then sends SC80 for feat 646, SC50 for the guest and SC48 healing its current
  // character by 1, all before the turn closes: they ride the queue of exchange 2 in that order.
  assert.deepEqual(buffEvents.map(({ turn, stage, exchangeKey, op, id }) => [turn, stage, exchangeKey, op, id]), [
    [1, 3, '1:1', 'on', 2], [2, 1, undefined, 'update', 2], [2, 5, '2:2', 'clear', 0],
  ]);
  const last = exchangeHistory.find(({ key }) => key === '2:2').healthEvents;
  const feat = feats.used.find(({ featId }) => featId === 646);
  assert.equal(feat.exchangeKey, '2:2');
  assert.deepEqual(last.slice(-2).map(({ kind, player, value, buffSequence }) => [kind, player, value, buffSequence]),
    [['buff', false, 0, 3], ['heal', false, 1, undefined]]);
  assert.ok(feat.presentationOrder < last.at(-2).presentationOrder);
  // Entrant.partyHeal names the current character, so the heal is an ordinary HEAL event of the exchange.
  assert.deepEqual(hitPointEvents, []);
  assert.equal(roster.opponent.cards[0].hp, 5);
});
