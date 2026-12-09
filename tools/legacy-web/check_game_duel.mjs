import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { observeGameDuel } from '../../web-client/session.js';
import { encodeCommand, readReply } from '../../web-client/wire.js';
import { formatDuelMessage, formatHitPointMessage } from '../../web-client/duel-message.js';

import { opening, opening3v3, originalMove, originalCombat, originalTurnTwo, original3v3Change, original3v3Defeat }
  from './fixtures/match-duel-traces.mjs';

// The reply ordinal a view uses to keep Flash's single command queue (checked on its own).
const withoutCommandOrder = events => events.map(({ commandOrder, ...event }) => event);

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

test('the Quest battle core follows a 3vs3 knockout as Move starts into the defeated change', async t => {
  installCatalog(t);
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/match-3v3-move-start-knockout.json', import.meta.url), 'utf8'));
  const { duel, writes, receive } = gamePeer(t, { ...opening3v3, playerCardIds: fixture.roster,
    opponentCardIds: [fixture.opponentRoster[0], 0, 0] });
  // Ruby leaves the Forward sent after its own SC37 unanswered; the core sends it as Flash does and expects nothing.
  assert.deepEqual(await replayGameTrace(duel, writes, receive, fixture.trace, 'move-start knockout'),
    ['CS 0008ff: quest-battle-unavailable']);
  const { turn, phase, roster } = duel.snapshot;
  assert.deepEqual([turn, phase], [2, 'move']);
  assert.equal(roster.player.activeIndex, 1);
  assert.equal(roster.player.cards[0].alive, false);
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

test('skill steals and deals (SC89, SC88, SC90) change the hands without leaving the duel uncertain', async t => {
  installCatalog(t);
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/match-3v3-feat-deal.json', import.meta.url), 'utf8'));
  const { roster, trace } = fixture.host;
  // sc_entrant_steal_dealed_event(player, list, dir, size) as the original sends it for one card (chara_card.rb steal_deal).
  const steal = (player, id, dir, command = 59, size = 1) => {
    const list = Buffer.from(String(id));
    const body = Buffer.alloc(2 + 1 + 4 + list.length + 8);
    body.writeUInt16BE(command); // Game numbering (59); Quest sends the same body as SC89.
    body.writeUInt8(player ? 1 : 0, 2);
    body.writeUInt32BE(list.length, 3);
    list.copy(body, 7);
    body.writeUInt32BE(dir, 7 + list.length);
    body.writeUInt32BE(size, 11 + list.length);
    return `SC ${body.toString('hex')}`;
  };
  // Placed before the move result, where 精神力吸收 resolves in the original.
  // Game SC58 and SC60: a card from the discard pile, an event card for the player (size 0) and one for the foe.
  const lines = [...trace.slice(0, -1), steal(true, 29, 1), steal(true, 20, 0), steal(false, 3, 1),
    steal(true, 15, 1, 58), steal(false, 16, 1, 58), steal(true, 500, 1, 60, 0), steal(false, '', 0, 60, 1), trace.at(-1)];
  const { duel, writes, receive } = gamePeer(t, { ...opening3v3, playerCardIds: roster, opponentCardIds: [fixture.guest.roster[0], 0, 0] });
  assert.deepEqual(await replayGameTrace(duel, writes, receive, lines, 'steal'), []);
  const { extraDeals, hand, handDiscards, result } = duel.snapshot;
  assert.ok(result, 'move result');
  const steals = extraDeals.filter(({ command }) => command === 89);
  assert.deepEqual(steals.map(({ cards, opponentDrawCount }) => [cards.map(({ id, up }) => [id, up]), opponentDrawCount]),
    [[[[29, true]], 0], [[[20, false]], 0], [[], 1]]);
  assert.deepEqual([29, 20, 3].map(id => hand.some(card => card.id === id)), [true, true, false]);
  assert.equal(handDiscards.at(-1).id, 3);
  assert.equal(handDiscards.at(-1).steal, true);
  const dealt = extraDeals.filter(({ command }) => command === 88 || command === 90)
    .map(({ command, cards, opponentDrawCount }) => [command, cards.map(({ id }) => id), opponentDrawCount]);
  assert.deepEqual(dealt, [[88, [15], 0], [88, [], 1], [90, [500], 0], [90, [], 1]]);
  assert.equal(hand.find(card => card.id === 500)?.event, true);
  assert.ok(hand.some(card => card.id === 15));
  // Two cards had left the foe's hand when it took one back.
  assert.equal(steals[2].opponentCountBefore, steals[0].opponentCountBefore - 2);
});

test('Game log lines from SC5/SC6 land in the battle snapshot as DuelMessage text without touching the duel', async t => {
  installCatalog(t);
  const trace = original3v3Defeat.host;
  // Server lines (SC6) interleave with the line HP.as writes for the SC43 damage to the host's active character.
  // GameServer.scDuelStartTurnPhase (SC13) writes the turn-end line itself from the second turn on.
  const lines = trace.filter(line => /^SC (0006|002b01|000d)/.test(line)).map(line => {
    const body = Buffer.from(line.slice(3), 'hex');
    if (body.readUInt16BE() === 13) return body[2] > 1 ? `${body[2] - 1}回合結束。` : null;
    if (body.readUInt16BE() === 43) return formatHitPointMessage('damage', true, body.readUInt32BE(3));
    return formatDuelMessage(body.subarray(6, 6 + body.readUInt32BE(2)).toString('utf8'));
  });
  assert.ok(lines.length >= 4, 'the capture carries original log lines');
  const { duel, writes, receive } = gamePeer(t, { ...opening3v3, playerCardIds: [423, 1, 31], opponentCardIds: [421, 0, 0] });
  assert.deepEqual(await replayGameTrace(duel, writes, receive, trace, 'defeated host'), []);
  const { messages } = duel.snapshot;
  assert.equal(Object.isFrozen(messages), true);
  assert.deepEqual(messages.map(({ text }) => text), lines.filter(Boolean));
  assert.equal(messages.find(({ text }) => text === ' 決定攻擊力 15 點')?.afterDefenceDrop, true);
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
  assert.deepEqual(withoutCommandOrder(buffEvents), [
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
  assert.deepEqual(withoutCommandOrder(buffEvents), [
    { sequence: 1, turn: 10, stage: 3, exchangeKey: '10:1', op: 'on', side: 'opponent', index: 0, id: 1, value: 1, turns: 2 },
    { sequence: 2, turn: 11, stage: 1.5, phaseDamageSequence: 1, op: 'update', side: 'opponent', index: 0, id: 1, value: 1, turns: -1 },
    { sequence: 3, turn: 12, stage: 1.5, phaseDamageSequence: 2, op: 'update', side: 'opponent', index: 0, id: 1, value: 1, turns: -1 },
  ]);
  assert.deepEqual(hitPointEvents, [
    { sequence: 1, turn: 11, stage: 1.5, side: 'opponent', index: 0, kind: 'damage', value: 1, nonHostile: true, hp: 12 },
    { sequence: 2, turn: 12, stage: 1.5, side: 'opponent', index: 0, kind: 'damage', value: 1, nonHostile: true, hp: 11 },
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
    [1, 3, '1:1', 'on', 2], [2, 1.5, undefined, 'update', 2], [2, 5, '2:2', 'clear', 0],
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

test('skill events on cards and the turn count: value rewrite, lock, hand maximum and set turn', async t => {
  installCatalog(t);
  const trace = originalTurnTwo.host;
  const moveStart = trace.indexOf('SC 0010');
  const { duel, writes, receive } = gamePeer(t, opening);
  assert.deepEqual(await replayGameTrace(duel, writes, receive, trace.slice(0, moveStart + 1), 'turn one'), []);
  assert.deepEqual([duel.snapshot.cardsMax, duel.snapshot.turnOffset], [5, 0]);
  assert.deepEqual([duel.snapshot.cardValues, duel.snapshot.lockedCards], [[], []]);

  // sc_entrant_update_card_value_event (SC61) for a card of each side, sc_entrant_cards_max_update_event (SC63; only
  // the player's own counts), sc_card_lock_event (SC69) and sc_set_turn_event (SC68, sent once per entrant).
  receive('003d01000000120000000600000009' + '00', '003d00000000280000000200000001' + '00');
  receive('003f0003', '003f0106', '004500000024', '004400000003', '004400000003');
  await settle();
  const { hand, cardsMax, turn, turnOffset, lockedCards, cardValues } = duel.snapshot;
  assert.deepEqual([cardsMax, turn, turnOffset, lockedCards], [6, 1, 2, [36]]);
  assert.deepEqual(cardValues, [{ id: 18, upper: 6, lower: 9, reset: false }, { id: 40, upper: 2, lower: 1, reset: false }]);
  assert.deepEqual(hand.find(({ id }) => id === 18).values, { upper: 6, lower: 9, reset: false });
  assert.deepEqual([hand.find(({ id }) => id === 36).locked, hand.find(({ id }) => id === 36).playable], [true, false]);
  assert.equal(hand.find(({ id }) => id === 38).locked, undefined);
  // Entrant#card_is_enabled? drops a play or a turn of a locked card, so neither is sent.
  const sent = writes.length;
  await assert.rejects(duel.addMoveCard(36, { moveTurn: 1, up: true }), { kind: 'quest-card-unavailable' });
  await assert.rejects(duel.rotateMoveCard(36, { moveTurn: 1 }), { kind: 'quest-card-unavailable' });
  assert.equal(writes.length, sent);

  // sc_clear_card_locks_event (SC70), and the reset a thrown card sends: the mark stays until the next turn.
  receive('0046', '003d01000000120000000100000003' + '01');
  await settle();
  assert.deepEqual(duel.snapshot.lockedCards, []);
  assert.equal(duel.snapshot.hand.find(({ id }) => id === 36).playable, true);
  assert.deepEqual(duel.snapshot.cardValues[0], { id: 18, upper: 1, lower: 3, reset: true });

  // The server's next turn follows the rewritten count: 3 + 1.
  const rest = trace.slice(moveStart + 1).map(line => (line === 'SC 000d02' ? 'SC 000d04' : line));
  assert.deepEqual(await replayGameTrace(duel, writes, receive, rest, 'after the rewrite'), []);
  assert.deepEqual([duel.snapshot.turn, duel.snapshot.turnOffset], [2, 2]);
  assert.deepEqual(duel.snapshot.cardValues, [{ id: 40, upper: 2, lower: 1, reset: false }]);
});

test('trap marks and triggers queue by arrival with the clip TrapActionEvent picks for the feat', async t => {
  installCatalog(t);
  const trace = originalTurnTwo.host;
  const { duel, writes, receive } = gamePeer(t, opening);
  await replayGameTrace(duel, writes, receive, trace.slice(0, trace.indexOf('SC 0010') + 1), 'turn one');
  const int = value => value.toString(16).padStart(8, '0');
  // sc_entrant_trap_update_event (SC65): feat 276 on the foe at distance 2 with two turns left; feat 395 on the player.
  receive(`004100${int(276)}${int(2)}${int(2)}00`, `004101${int(395)}${int(2)}${int(1)}01`);
  // sc_entrant_trap_action_event (SC64): feat 278 springs on the player at distance 1. Feat 280 has no clip.
  receive(`004001${int(278)}${int(1)}`, `004000${int(280)}${int(1)}`, `004100${int(276)}${int(4)}${int(1)}00`);
  await settle();
  assert.deepEqual(withoutCommandOrder(duel.snapshot.trapEvents), [
    { sequence: 1, side: 'opponent', kind: 'a', op: 'update', distance: 2, turn: 2, visible: false, order: 1, duelTurn: 1, duelStage: 1 },
    { sequence: 2, side: 'player', kind: 'e', op: 'update', distance: 2, turn: 1, visible: true, order: 2, duelTurn: 1, duelStage: 1 },
    { sequence: 3, side: 'player', kind: 'b', op: 'action', distance: 1, order: 3, duelTurn: 1, duelStage: 1 },
  ]);
  assert.equal(Object.isFrozen(duel.snapshot.trapEvents), true);
});

test('transform, cat state and stuffed toy events reach the scene in arrival order', async t => {
  installCatalog(t);
  const trace = originalTurnTwo.host;
  const { duel, writes, receive } = gamePeer(t, opening);
  await replayGameTrace(duel, writes, receive, trace.slice(0, trace.indexOf('SC 0010') + 1), 'turn one');
  const int = value => value.toString(16).padStart(8, '0');
  // sc_entrant_on_transform_event (SC83), sc_cat_state_update_event (SC76), sc_entrant_off_transform_event (SC84)
  // and sc_entrant_stuffed_toys_set_event (SC91).
  receive(`005301${int(0)}`, `004c00${int(2)}01`, '005400', `005b01${int(3)}`);
  await settle();
  assert.deepEqual(withoutCommandOrder(duel.snapshot.standFormEvents), [
    { sequence: 1, side: 'player', op: 'transform', type: 0, order: 1, duelTurn: 1, duelStage: 1 },
    { sequence: 2, side: 'opponent', op: 'cat', index: 2, value: true, order: 2, duelTurn: 1, duelStage: 1 },
    { sequence: 3, side: 'opponent', op: 'restore', order: 3, duelTurn: 1, duelStage: 1 },
    { sequence: 4, side: 'player', op: 'toys', count: 3, order: 4, duelTurn: 1, duelStage: 1 },
  ]);
  // Each event keeps the arrival ordinal of its own reply, so the views can share Flash's single command queue.
  const orders = duel.snapshot.standFormEvents.map(({ commandOrder }) => commandOrder);
  assert.deepEqual(orders.map(order => order - orders[0]), [0, 1, 2, 3]);

  // The fog: sc_set_field_status_event (SC66), sc_entrant_on_lost_in_the_fog_event (SC87) with the true distance
  // for the hidden player only, sc_entrant_in_the_fog_event (SC89) with a range list, sc_entrant_hide_move_action
  // (SC41) and sc_entrant_off_lost_in_the_fog_event (SC88).
  const text = value => int(value.length) + Buffer.from(value).toString('hex');
  receive(`0042${int(1)}${int(1)}${int(1)}`, `005701${int(4)}${int(2)}`, `005700${int(4)}${int(0)}`);
  receive(`005901${text('1,2')}`, '002903', `005801${int(3)}`);
  await settle();
  assert.deepEqual(withoutCommandOrder(duel.snapshot.standFormEvents.slice(4)), [
    { sequence: 5, side: 'player', op: 'field', kind: 1, power: 1, turn: 1, order: 5, duelTurn: 1, duelStage: 1 },
    { sequence: 6, side: 'player', op: 'fog-on', distance: 4, truthDistance: 2, order: 6, duelTurn: 1, duelStage: 1 },
    { sequence: 7, side: 'opponent', op: 'fog-on', distance: 4, truthDistance: 0, order: 7, duelTurn: 1, duelStage: 1 },
    { sequence: 8, side: 'player', op: 'fog-light', range: [1, 2], order: 8, duelTurn: 1, duelStage: 1 },
    { sequence: 9, side: 'player', op: 'hide-move', distance: 3, order: 9, duelTurn: 1, duelStage: 1 },
    { sequence: 10, side: 'player', op: 'fog-off', distance: 3, order: 10, duelTurn: 1, duelStage: 1 },
  ]);
  // check_field_status_finish_turn: the true distance (SC40) comes before the fog's last field status.
  // With both sides hidden the first card's field status comes before the distance, which is still taken once.
  receive(`0042${int(1)}${int(1)}${int(1)}`, '002800', `0042${int(1)}${int(1)}${int(0)}`, '002802', '002803');
  await settle();
  assert.deepEqual(withoutCommandOrder(duel.snapshot.standFormEvents.slice(10)), [
    { sequence: 11, side: 'player', op: 'field', kind: 1, power: 1, turn: 1, order: 11, duelTurn: 1, duelStage: 1 },
    { sequence: 12, side: 'player', op: 'field', kind: 1, power: 1, turn: 0, order: 12, duelTurn: 1, duelStage: 1 },
    { sequence: 13, side: 'player', op: 'distance', distance: 2, order: 13, duelTurn: 1, duelStage: 1 },
  ]);
});

test('a feat\'s extra roll after the ordinary result is kept as a roll of its own', async t => {
  installCatalog(t);
  // Entrant.dice_roll_event (FinishDoubleAttackFeatEvent, the Ex cathedral's second roll and nine more) sends a
  // second SC26 for the same exchange once the result is out. An original 3vs3 duel sent these two in a row:
  //   SC 001a 00 "1,1,3,0,5,1,2,…"  then  SC 001a 00 "4,1,3,5,0,0,…".
  const trace = originalTurnTwo.host.slice();
  const result = trace.findIndex(line => line.startsWith('SC 001a'));
  const text = value => value.length.toString(16).padStart(8, '0') + Buffer.from(value).toString('hex');
  trace.splice(result + 1, 0, `SC 001a${trace[result].slice(7, 9)}${text('4,1,3')}${text('5,0')}`);
  const { duel, writes, receive } = gamePeer(t, opening);
  assert.deepEqual(await replayGameTrace(duel, writes, receive, trace, 'extra roll'), []);
  const first = duel.snapshot.exchangeHistory.find(({ key }) => key === '1:1');
  assert.notEqual(duel.snapshot.phase, 'uncertain');
  assert.equal(first.extraDice.length, 1);
  assert.deepEqual([first.extraDice[0].playerAttacks, first.extraDice[0].attackDice, first.extraDice[0].defenceDice],
    [first.dice.playerAttacks, [4, 1, 3], [5, 0]]);
  assert.ok(first.extraDice[0].presentationOrder > first.dice.presentationOrder);
});

test('a status line outside an exchange names the status change it follows', async t => {
  installCatalog(t);
  // pl_entrant_buff_on_event_handler sends sc_buff_on_event (SC73), then DUEL_MSGDLG_STATE (SC6 "11:id,name").
  // In the Move phase no exchange holds them: the line keeps the sequence of its status so the scene writes it
  // once the icon is on, as Server.commandPush plays one command after the other.
  const trace = originalTurnTwo.host;
  const moveStart = trace.indexOf('SC 0010');
  const { duel, writes, receive } = gamePeer(t, opening);
  assert.deepEqual(await replayGameTrace(duel, writes, receive, trace.slice(0, moveStart + 1), 'move phase'), []);
  const int = value => (value >>> 0).toString(16).padStart(8, '0');
  const text = value => int(Buffer.byteLength(value)) + Buffer.from(value).toString('hex');
  receive(`004900${int(0)}${int(1)}${int(1)}${int(2)}`, `0006${text('11:1,相手')}`);
  await new Promise(resolve => setImmediate(resolve));
  const { buffEvents, messages } = duel.snapshot;
  const status = buffEvents.at(-1);
  assert.deepEqual([status.op, status.side, status.id, status.stage, status.exchangeKey], ['on', 'opponent', 1, 1, undefined]);
  assert.equal(messages.at(-1).text, '相手 得到「毒」狀態');
  assert.equal(messages.at(-1).buffSequence, status.sequence);
});
