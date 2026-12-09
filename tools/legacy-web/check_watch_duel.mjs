import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { observeWatchDuel } from '../../web-client/session.js';
import { readReply } from '../../web-client/wire.js';
import { readWatchSession, readWatchStart } from '../../web-client/match-watch-data.js';

import { watchFromStart, watchFromTurnThree, watchToTurnLimit } from './fixtures/match-watch-traces.mjs';

// The reply ordinal a view uses to keep Flash's single command queue (checked on its own).
const withoutCommandOrder = events => events.map(({ commandOrder, ...event }) => event);

const hitPoints = new Map([[1, 8], [21, 7], [31, 7], [41, 7], [63, 6], [141, 6], [191, 7], [351, 6], [387, 9]]);

function installCatalog(t) {
  const original = globalThis.fetch;
  globalThis.fetch = async url => {
    const { pathname, searchParams } = new URL(url, 'http://catalog.invalid');
    if (pathname !== '/api/quest-character-cards') return { ok: false, json: async () => ({}) };
    const ids = searchParams.get('ids').split(',').map(Number);
    // The gateway answers 400 for anything but positive IDs, a masked reserve's 0 included.
    if (ids.some(id => !(id > 0))) return { ok: false, json: async () => ({}) };
    return { ok: true, json: async () => ({ cards: ids.filter(id => hitPoints.has(id)).map(id => ({ id, hp: hitPoints.get(id) })) }) };
  };
  t.after(() => { globalThis.fetch = original; });
}

// MatchRoom.avatarName[0], which GameView hands to HP#setName for a spectator.
const hostNames = new Map([[watchFromStart, '對戰七丁丙己'], [watchFromTurnThree, '對戰七己八七'], [watchToTurnLimit, '對戰七六七零']]);

const frame = line => Buffer.from(line.split(' ')[1], 'hex');

/** The opening watchMatchRoom resolves: SC8, the messages that follow it, then SC11. */
function watchOpening(trace, playerName = hostNames.get(trace)) {
  let session;
  const messages = [];
  for (const line of trace) {
    if (!line.startsWith('SC ')) continue;
    const reply = readReply(frame(line));
    if (reply.command === 8) session = readWatchSession(reply);
    else if ((reply.command === 6 || reply.command === 7) && session) {
      messages.push({ command: reply.command - 1, value: reply.string(64 * 1024, true) });
    } else if (reply.command === 11) {
      return { roomId: '690c755f9a9', role: 'audience', playerName, ...session, ...readWatchStart(reply, session.rule), messages };
    }
  }
  throw new Error('No Watch opening');
}

function watchPeer(t, opening, options = {}) {
  const observers = new Set();
  const socket = {
    closed: new Promise(() => {}),
    assertOpen() {},
    observe(commands, receive) {
      const observer = { commands, receive };
      observers.add(observer);
      return () => observers.delete(observer);
    },
    send() { throw new Error('The spectator battle never sends.'); },
  };
  const lifetime = new AbortController();
  t.after(() => lifetime.abort());
  const play = observeWatchDuel(socket, opening, { signal: lifetime.signal, ...options });
  return { play, receive(line) {
    const body = frame(line);
    const command = body.readUInt16BE();
    for (const observer of [...observers]) {
      if (observers.has(observer) && observer.commands.includes(command)) observer.receive(readReply(body));
    }
  } };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('a spectator replays a whole original 1vs1 Watch trace without losing the duel state', async t => {
  installCatalog(t);
  const opening = watchOpening(watchFromStart);
  assert.equal(opening.opponentName, '對戰零三一八');
  assert.deepEqual([opening.playerCardIds, opening.opponentCardIds, opening.rule, opening.distance],
    [[1], [21], 0, 2]);
  const finishes = [];
  const { play, receive } = watchPeer(t, opening, { onFinish: finish => finishes.push(finish) });
  assert.equal(play.snapshot.phase, 'preparing');
  assert.equal(play.snapshot.audience, true);
  const replay = watchFromStart.slice(watchFromStart.indexOf('CS 0005') + 1).filter(line => line.startsWith('SC '));
  const seen = [];
  const hands = new Map();
  const lines = new Map();
  let maxTurn = 0;
  let opened = 0;
  for (const line of replay) {
    receive(line);
    await settle();
    const snapshot = play.snapshot;
    for (const { sequence, text } of snapshot.messages) lines.set(sequence, text);
    assert.notEqual(snapshot.phase, 'uncertain', `uncertain after ${line}`);
    assert.notEqual(snapshot.exchange?.phase, 'uncertain', `uncertain exchange after ${line}`);
    const state = `${snapshot.turn} ${snapshot.phase} ${snapshot.exchange?.key ?? '-'} ${snapshot.exchange?.phase ?? '-'}`;
    if (seen.at(-1) !== state) seen.push(state);
    maxTurn = Math.max(maxTurn, snapshot.turn ?? 0);
    // WatchServer's drop-finish commands open the foe's cards (FoeEntrant.openBattleCards) before the shared reveal.
    const dropped = snapshot.exchange;
    if (dropped && !dropped.cards) {
      opened = Math.max(opened, dropped.attackCards?.opponentCards.length ?? 0, dropped.defenceCards?.opponentCards.length ?? 0);
    }
    if (snapshot.phase === 'move' && !hands.has(snapshot.turn)) {
      hands.set(snapshot.turn, [snapshot.hand.length, snapshot.opponentHandCount]);
    }
  }
  if (process.env.WATCH_DEBUG) console.log(seen.join("\n"), [...lines.values()].join("\n"));
  // HP.as names the damaged player for a spectator (_TRANS_MSG_DMG5).
  const damage = [...lines.values()].filter(text => /受到\d+點傷害$/.test(text));
  assert.ok(damage.length > 0 && damage.every(text => /^對戰(七丁丙己|零三一八)受到[1-9]\d*點傷害$/.test(text)), damage.join('\n'));
  assert.ok(damage.some(text => text.startsWith('對戰七丁丙己')) && damage.some(text => text.startsWith('對戰零三一八')));
  const final = play.snapshot;
  assert.equal(maxTurn, 8, seen.join('\n'));
  // Turn 1 deals five actions and one event to each side; masked host cards still count.
  assert.deepEqual(hands.get(1), [6, 6]);
  // Masked host cards stay face down under distinct negative stand-ins.
  assert.ok(final.hand.every(card => card.id < 0 && !card.playable), 'the host hand stays face down');
  assert.equal(new Set(final.hand.map(card => card.id)).size, final.hand.length);
  assert.equal(final.outcome.state, 'watch-finished');
  assert.deepEqual(final.outcome.duel, { end: true, winnerName: '對戰七丁丙己', roomOut: false, aborted: false });
  assert.equal(finishes.length, 1);
  // Revealed tables carry real IDs: the first move result lays the host's 5, 11 and 10.
  assert.ok(seen.some(state => state.startsWith('1 moved 1:1')), seen.join('\n'));
  assert.ok(opened > 0, 'the foe cards open at a drop finish');
});

test('Watch deals Wit event cards face down before its normal event refill', t => {
  installCatalog(t);
  const { packets } = JSON.parse(readFileSync(new URL('./fixtures/watch-wit-draw.json', import.meta.url), 'utf8'));
  const opening = watchOpening(watchFromStart);
  const stock = watchPeer(t, opening);
  const wit = watchPeer(t, opening);
  const replay = watchFromStart.slice(watchFromStart.indexOf('CS 0005') + 1).filter(line => line.startsWith('SC '));
  const turn = replay.indexOf('SC 000e02');
  const eventRefill = replay.findIndex((line, index) => index > turn && line.startsWith('SC 0010'));
  for (const packet of replay.slice(0, eventRefill)) {
    stock.receive(packet);
    wit.receive(packet);
  }
  for (const packet of packets) {
    wit.receive(packet);
    assert.equal(wit.play.snapshot.phase, 'preparing', packet);
  }
  for (const packet of replay.slice(eventRefill, eventRefill + 2)) {
    stock.receive(packet);
    wit.receive(packet);
  }
  const baseline = stock.play.snapshot;
  const snapshot = wit.play.snapshot;
  assert.equal(snapshot.phase, 'move');
  assert.deepEqual(snapshot.draw.steps.map(({ command }) => command), [44, 90, 90, 90, 90, 45]);
  assert.equal(snapshot.extraDeals.length, baseline.extraDeals.length);
  assert.equal(snapshot.opponentHandCount, baseline.opponentHandCount + 2);
  assert.equal(snapshot.hand.length, baseline.hand.length + 2);
  const received = snapshot.hand.slice(-3);
  assert.ok(received.every(({ id, event, playable }) => id < 0 && event && !playable));
  assert.equal(new Set(received.map(({ id }) => id)).size, 3);
  assert.deepEqual(received.map(({ id }) => id), snapshot.ready.event.cards.map(({ id }) => id));
});

test('Watch masks the event card Ex Clockworks deals after movement locks', t => {
  installCatalog(t);
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/watch-clockworks-draw.json', import.meta.url), 'utf8'));
  const { play, receive } = watchPeer(t, { ...watchOpening(watchFromStart), playerCardIds: [fixture.playerCardId] });
  const replay = watchFromStart.slice(watchFromStart.indexOf('CS 0005') + 1).filter(line => line.startsWith('SC '));
  const finish = replay.indexOf('SC 0012');
  for (const packet of replay.slice(0, finish + 1)) receive(packet);
  const before = play.snapshot;
  for (const packet of fixture.packets) receive(packet);
  const after = play.snapshot;
  assert.equal(after.phase, 'settling');
  assert.equal(after.hand.length, before.hand.length + 1);
  assert.equal(after.opponentHandCount, before.opponentHandCount);
  assert.equal(after.extraDeals.at(-1).command, 90);
  const card = after.hand.at(-1);
  assert.ok(card.id < 0 && card.event && !card.playable, 'the new host card is a covered event');
  assert.deepEqual(after.extraDeals.at(-1).cards, [{ id: card.id, up: true }]);
  const result = replay.findIndex((line, index) => index > finish && line.startsWith('SC 0013'));
  for (const packet of replay.slice(finish + 1, result + 1)) receive(packet);
  assert.equal(play.snapshot.phase, 'moved');
  assert.equal(play.snapshot.result.distance, 2);
});

test('Time of Fate leaves already revealed cards face down when Watch deals them back', t => {
  installCatalog(t);
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/watch-karmic-grave-draw.json', import.meta.url), 'utf8'));
  const opening = { ...watchOpening(watchFromTurnThree), playerCardIds: [fixture.playerCardId] };
  const { play, receive } = watchPeer(t, opening);
  const replay = watchFromTurnThree.slice(watchFromTurnThree.indexOf('CS 0005') + 1);
  const damage = replay.indexOf(fixture.afterDamage);
  for (const packet of replay.slice(0, damage + 1)) if (packet.startsWith('SC ')) receive(packet);
  const before = play.snapshot;
  assert.equal(before.exchange.playerAttacks, false);
  assert.deepEqual(before.exchange.cards.opponentCards.map(({ id }) => id), fixture.recoveredIds);
  for (const packet of fixture.packets) receive(packet);
  const after = play.snapshot;
  const deal = after.extraDeals.at(-1);
  assert.equal(deal.command, 88);
  assert.equal(deal.exchangeKey, before.exchange.key);
  assert.ok(deal.presentationOrder > before.exchange.healthEvents.at(-1).presentationOrder);
  const newHand = after.hand.slice(before.hand.length);
  assert.equal(newHand.length, fixture.recoveredIds.length);
  assert.ok(newHand.every(({ id, event, playable }) => id < 0 && !event && !playable));
  assert.equal(new Set(newHand.map(({ id }) => id)).size, fixture.recoveredIds.length);
  assert.deepEqual(deal.cards, newHand.map(({ id, up }) => ({ id, up })));
  assert.deepEqual(after.exchange.cards, before.exchange.cards, 'the public table stays revealed');
});

test('a spectator drops follow the host hand positions and return on removal', async t => {
  installCatalog(t);
  const opening = watchOpening(watchFromStart);
  const { play, receive } = watchPeer(t, opening);
  const replay = watchFromStart.slice(watchFromStart.indexOf('CS 0005') + 1).filter(line => line.startsWith('SC '));
  const firstAdd = replay.findIndex(line => line.startsWith('SC 002001'));
  for (const line of replay.slice(0, firstAdd)) receive(line);
  await settle();
  assert.equal(play.snapshot.phase, 'move');
  assert.equal(play.snapshot.hand.length, 6);
  receive('SC 0020010000000000');
  assert.deepEqual([play.snapshot.hand.length, play.snapshot.moveTable.length], [5, 1]);
  receive('SC 0021010000000000');
  assert.deepEqual([play.snapshot.hand.length, play.snapshot.moveTable.length], [6, 0]);
});

test('original Watch SC54 discloses only the spent event card on either side', async t => {
  installCatalog(t); // The fixture supplies roster HP without an action-card catalog.
  const { trace } = JSON.parse(readFileSync(new URL('./fixtures/watch-event-card-use.json', import.meta.url), 'utf8'));
  const { play, receive } = watchPeer(t, watchOpening(trace));
  const replay = trace.slice(trace.indexOf('CS 0005') + 1).filter(line => line.startsWith('SC '));
  let hostUse = false;
  let guestUse = false;
  for (const line of replay) {
    const before = play.snapshot.exchange;
    receive(line);
    await settle();
    const { exchange, phase, usedCards } = play.snapshot;
    assert.notEqual(phase, 'uncertain', line);
    assert.notEqual(exchange?.phase, 'uncertain', line);
    if (line === 'SC 00360100000595') {
      const beforeIds = before.battleTable.map(({ id }) => id);
      assert.equal(beforeIds.length, 3);
      const receipt = usedCards.at(-1);
      assert.deepEqual([receipt.turn, receipt.exchangeKey, receipt.id, receipt.revealedId],
        [1, '1:1', beforeIds.at(-1), 1429]);
      assert.deepEqual(exchange.battleTable.map(({ id }) => id), beforeIds.slice(0, -1));
      assert.ok(!play.snapshot.hand.some(({ id }) => id === beforeIds.at(-1)));
      assert.ok(exchange.battleTable.every(({ id }) => id < 0), 'the other drops stay covered until the shared reveal');
      hostUse = true;
    } else if (line === 'SC 00360000000596') {
      assert.equal(exchange.opponentTableCount, before.opponentTableCount - 1);
      assert.deepEqual(play.snapshot.extraDeals.at(-1), {
        command: 84, sequence: usedCards.at(-1).sequence + 1, turn: 1, exchangeKey: '1:1',
        revealedOpponentCardId: 1430, opponentTableCountBefore: 3, opponentCountBefore: 0,
      });
      guestUse = true;
    } else if (!guestUse) {
      assert.ok(!play.snapshot.extraDeals.some(step => step.revealedOpponentCardId !== undefined),
        'The guest SC54 is the first packet that exposes the event face');
    }
  }
  assert.equal(hostUse, true);
  assert.equal(guestUse, true);
  assert.deepEqual([play.snapshot.turn, play.snapshot.phase], [2, 'move']);
});

test('a watched host Chance draw follows its own revealed card in the active exchange', async t => {
  installCatalog(t);
  const { trace } = JSON.parse(readFileSync(new URL('./fixtures/watch-event-card-use.json', import.meta.url), 'utf8'));
  const { play, receive } = watchPeer(t, watchOpening(trace));
  const replay = trace.slice(trace.indexOf('CS 0005') + 1, trace.indexOf('SC 00360100000595'));
  for (const line of replay) if (line.startsWith('SC ')) receive(line);
  const handCount = play.snapshot.hand.length;

  // Replace the captured host's immediate use with a Chance 1 use and its one masked draw (Watch SC72).
  receive('SC 00360100000343');
  receive('SC 00480100000001300000000000000001');
  await settle();
  const { exchange, hand, usedCards, extraDeals } = play.snapshot;
  const use = usedCards.at(-1);
  const deal = extraDeals.at(-1);
  assert.deepEqual([exchange.phase, use.revealedId, deal.exchangeKey, deal.useSequence, deal.usedCardId],
    ['attack', 835, '1:1', use.sequence, 835]);
  assert.equal(hand.length, handCount + 1);
  assert.deepEqual(deal.cards, [{ id: hand.at(-1).id, up: false }]);
  assert.ok(hand.at(-1).id < 0, 'the drawn card stays masked');
});

test('a watched opponent Chance still pairs its SC54 with the masked SC72 draw', async t => {
  installCatalog(t);
  const { trace } = JSON.parse(readFileSync(new URL('./fixtures/watch-event-card-use.json', import.meta.url), 'utf8'));
  const { play, receive } = watchPeer(t, watchOpening(trace));
  const replay = trace.slice(trace.indexOf('CS 0005') + 1, trace.indexOf('SC 00360000000596'));
  for (const line of replay) if (line.startsWith('SC ')) receive(line);
  const before = play.snapshot;
  // Replace the guest's immediate replay use with Chance 1 and the other side's one covered draw.
  receive('SC 00360000000343');
  assert.deepEqual(play.snapshot.opponentDealPending, { turn: 1, exchangeKey: '1:1' });
  receive('SC 004800000000000000000000000001');
  await settle();
  const { exchange, extraDeals, opponentDealPending, opponentHandCount } = play.snapshot;
  assert.equal(opponentDealPending, null);
  assert.equal(exchange.phase, before.exchange.phase);
  assert.equal(exchange.opponentTableCount, before.exchange.opponentTableCount - 1);
  assert.equal(opponentHandCount, before.opponentHandCount + 1);
  assert.equal(extraDeals.at(-1).command, 102);
  assert.equal(extraDeals.at(-1).opponentDrawCount, 1);
  assert.deepEqual(extraDeals.at(-1).cards, []);
  assert.ok(extraDeals.every(step => step.revealedOpponentCardId === undefined));
});

test('WatchServer abort and room-out end the replay', async t => {
  installCatalog(t);
  const opening = watchOpening(watchFromStart);
  const aborted = watchPeer(t, opening);
  aborted.receive('SC 000400000007');
  assert.deepEqual(aborted.play.snapshot.outcome.duel, { end: false, winnerName: '', roomOut: false, aborted: true });
  const left = watchPeer(t, opening);
  left.receive('SC 0060');
  assert.deepEqual(left.play.snapshot.outcome.duel, { end: false, winnerName: '', roomOut: true, aborted: false });
});

test('a spectator joining in turn 3 deals the restated hands and follows the rest of the duel', async t => {
  installCatalog(t);
  const opening = watchOpening(watchFromTurnThree);
  assert.equal(opening.distance, 1);
  const { play, receive } = watchPeer(t, opening);
  const replay = watchFromTurnThree.slice(watchFromTurnThree.indexOf('CS 0005') + 1).filter(line => line.startsWith('SC '));
  const states = [];
  let firstMove;
  for (const line of replay) {
    receive(line);
    await settle();
    const snapshot = play.snapshot;
    assert.notEqual(snapshot.phase, 'uncertain', `uncertain after ${line}`);
    assert.notEqual(snapshot.exchange?.phase, 'uncertain', `uncertain exchange after ${line}`);
    const state = `${snapshot.turn} ${snapshot.phase} ${snapshot.exchange?.key ?? '-'}`;
    if (states.at(-1) !== state) states.push(state);
    if (snapshot.phase === 'move' && !firstMove) firstMove = snapshot;
  }
  // SC15 restated six masked actions and six foe cards; SC95 the distance; SC14 turn 3; SC17 its movement phase.
  assert.equal(firstMove.turn, 3);
  assert.equal(firstMove.startDistance, 1);
  assert.deepEqual([firstMove.hand.length, firstMove.opponentHandCount, firstMove.deckReset.count], [6, 6, 27]);
  assert.deepEqual(firstMove.draw.steps.map(step => [step.command, step.cards.length, step.opponentDrawCount]),
    [[44, 6, 6], [45, 0, 0]]);
  assert.equal(states[0], 'null preparing -');
  assert.ok(states.includes('3 moved 3:1') && states.includes('4 move -'), states.join('\n'));
  assert.equal(play.snapshot.outcome.state, 'watch-finished');
});

const combatJoin = JSON.parse(readFileSync(new URL('./fixtures/watch-combat-join.json', import.meta.url), 'utf8'));

/** Replays a genuine mid-combat join: `stop` frames first, then the rest, never reaching the uncertain state. */
async function joinCombat(t, { hostName, trace }, stop) {
  installCatalog(t);
  hostNames.set(trace, hostName);
  const { play, receive } = watchPeer(t, watchOpening(trace), { onStateChange() {} });
  const lines = trace.slice(trace.indexOf('CS 0005') + 1).filter(line => line.startsWith('SC '));
  const queues = new Map();
  const feed = async part => {
    for (const line of part) {
      receive(line);
      await settle();
      assert.notEqual(play.snapshot.phase, 'uncertain', `uncertain after ${line}`);
      const { exchange } = play.snapshot;
      if (exchange) queues.set(exchange.key, exchange.healthEvents);
    }
  };
  await feed(lines.slice(0, stop));
  return { play, queues, rest: () => feed(lines.slice(stop)) };
}

test('a spectator joining in the foe attack phase enters the exchange with the restated points', async t => {
  // make_init_commands for :duel_attack_card_phase_start: masked hand, deck, SC95, turn, both points, then SC22.
  const { play, rest } = await joinCombat(t, combatJoin.foeAttack, 7);
  const joined = play.snapshot;
  assert.deepEqual([joined.turn, joined.phase, joined.audienceHold, joined.hand.length, joined.opponentHandCount],
    [1, 'moved', false, 3, 6]);
  assert.deepEqual([joined.exchange.audienceJoin, joined.exchange.index, joined.exchange.phase, joined.exchange.playerAttacks],
    [true, 1, 'awaiting-defense', false]);
  // SC95 always restates initiative false (WatchRealDuel never assigns @initi), so PhaseArea's wait shows def_a.
  assert.equal(joined.exchange.phaseBanner, 'def_a');
  assert.deepEqual([joined.exchange.points, joined.exchange.battleTable.length, joined.exchange.opponentTableCount],
    [{ player: 5, opponent: 0 }, 0, 0]);
  await rest();
  // The joined exchange is the turn's first; the turn closes after the next one and turn 2 is an ordinary turn.
  const next = play.snapshot;
  assert.deepEqual([next.turn, next.audienceHold, next.exchange?.audienceJoin ?? false], [2, false, false]);
});

test('a spectator joining in the host attack phase finds the cards already on the table', async t => {
  // Two entrant_battle_card_add_action (player, 0, 0) frames restate the host's two dropped cards after the masked hand of three.
  const { play, queues, rest } = await joinCombat(t, combatJoin.hostAttack, 9);
  const joined = play.snapshot;
  assert.deepEqual([joined.turn, joined.phase, joined.hand.length, joined.opponentHandCount], [1, 'moved', 1, 3]);
  assert.deepEqual([joined.exchange.audienceJoin, joined.exchange.phase, joined.exchange.playerAttacks,
    joined.exchange.battleTable.length, joined.exchange.phaseBanner], [true, 'attack', true, 2, 'def_b']);
  assert.deepEqual(joined.exchange.points, { player: 0, opponent: 5 });
  await rest();
  assert.deepEqual([play.snapshot.turn, play.snapshot.audienceHold], [2, false]);
  // sc_duel_bonus_event reaches the spectator for the host only: the feat bonus before the dice of the joined
  // exchange, the first-attack bonus after its damage. Both keep their place in that exchange's queue.
  assert.deepEqual(play.snapshot.bonusEvents, [
    { sequence: 1, turn: 1, stage: 3, exchangeKey: '1:1', type: 4, value: 1 },
    { sequence: 2, turn: 1, stage: 3, exchangeKey: '1:1', type: 1, value: 1 },
  ]);
  const queued = queues.get('1:1')
    .filter(({ kind }) => kind === 'bonus' || kind === 'damage').map(({ kind, bonusSequence }) => bonusSequence ?? kind);
  assert.deepEqual(queued, [1, 'damage', 2]);
});

test('a join restated in a phase without a drop table holds until the next turn', async t => {
  installCatalog(t);
  const opening = watchOpening(watchFromTurnThree);
  const { play, receive } = watchPeer(t, opening, { onStateChange() {} });
  const ids = text => Buffer.from(text).toString('hex');
  const refill = (command, text, foe) =>
    `SC ${command}${text.length.toString(16).padStart(8, '0')}${ids(text)}00000000${foe.toString(16).padStart(2, '0')}`;
  // make_init_commands for :duel_attack_card_phase_finish restates no table; built from the frame shapes above.
  for (const line of [refill('000f', '0,0,0,0,0,0', 6), 'SC 005e0000001b', 'SC 005f0000000002', 'SC 000e03', 'SC 002701']) receive(line);
  await settle();
  assert.deepEqual([play.snapshot.turn, play.snapshot.phase, play.snapshot.exchange], [3, 'preparing', null]);
  assert.deepEqual([play.snapshot.audienceHold, play.snapshot.hand.length, play.snapshot.opponentHandCount,
    play.snapshot.deckReset.count], [true, 6, 6, 27]);
  // The host's late drops and a use alter the restated table without playing an offstage sweep.
  const [kept, used] = play.snapshot.hand;
  for (const line of ['SC 0024010000000000', 'SC 0024010000000000',
    'SC 00360100000595', 'SC 0025010000000000']) receive(line);
  assert.deepEqual(play.snapshot.usedCards, []);
  assert.ok(play.snapshot.hand.some(({ id }) => id === kept.id));
  assert.ok(!play.snapshot.hand.some(({ id }) => id === used.id));
  // SC55 spends the tables; turn 4 then deals two actions and one event to each side.
  for (const line of ['SC 001a000000000000000000000000000000000000', 'SC 001f0102', 'SC 000e04',
    refill('000f', '0,0', 1), refill('0010', '0', 1), 'SC 0011']) receive(line);
  await settle();
  const snapshot = play.snapshot;
  assert.deepEqual([snapshot.turn, snapshot.phase, snapshot.startDistance], [4, 'move', 2]);
  assert.equal(snapshot.audienceHold, false);
  assert.deepEqual([snapshot.hand.length, snapshot.hand.filter(card => card.event).length, snapshot.opponentHandCount],
    [8, 1, 8]);
});

test('a 3vs3 spectator follows a host knockout as Move starts into the defeated change', async t => {
  installCatalog(t);
  const { hostName, trace } = JSON.parse(readFileSync(new URL('./fixtures/watch-move-start-knockout.json', import.meta.url), 'utf8'));
  const { play, receive } = watchPeer(t, watchOpening(trace, hostName));
  let changed = false;
  for (const line of trace.slice(trace.indexOf('CS 0005') + 1).filter(entry => entry.startsWith('SC '))) {
    receive(line);
    await settle();
    const { phase, exchange, characterChange } = play.snapshot;
    // Ruby resolves that Move with SC18 and no SC17; the spectator takes it in Move as Flash does.
    assert.notEqual(phase, 'uncertain', `uncertain after ${line}`);
    assert.notEqual(exchange?.phase, 'uncertain', `uncertain exchange after ${line}`);
    if (characterChange?.kind === 'defeated' && characterChange.turn === 1) changed = true;
  }
  assert.ok(changed, 'the turn-one defeated change opens');
  const { turn, roster } = play.snapshot;
  assert.ok(turn >= 5, `turn ${turn}`);
  assert.equal(roster.player.cards[0].alive, false);
  assert.notEqual(roster.player.activeIndex, 0);
});

test('a 3vs3 spectator joining during a dead character change takes the masked rosters and each change from SC42', async t => {
  const changeJoin = JSON.parse(readFileSync(new URL('./fixtures/watch-change-join.json', import.meta.url), 'utf8'));
  // make_init_commands for :dead_chara_change_phase_start: masked hand, deck, SC95, turn, then SC28 (foe still choosing).
  const { play, rest } = await joinCombat(t, changeJoin, 6);
  const state = () => {
    const { turn, phase, audienceHold, roster } = play.snapshot;
    return [turn, phase, audienceHold, ...['player', 'opponent'].flatMap(side =>
      [roster[side].activeIndex, roster[side].cards.map(({ cardId }) => cardId).join()])];
  };
  // WatchServer sends CharaCardDeck#mask_cards_id for both decks, so a spectator knows no reserve of either side.
  // The foe's SC42 arrives while the join still holds for the next turn, and names its second character.
  assert.deepEqual(state(), [16, 'preparing', true, 0, '1,0,0', 1, '21,141,0']);
  // DuelCharaCards opens on the restated SC28 as on a live one; here only the foe is still choosing.
  const held = play.snapshot.characterChange;
  assert.deepEqual([held.kind, held.turn, held.playerDone, held.opponentDone, held.closed, held.canSelect],
    ['defeated', 16, true, false, false, false]);
  await rest();
  assert.equal(play.snapshot.characterChange, null);
  // The host's own dead character change in turn 17 is followed as an ordinary one.
  assert.deepEqual(state(), [18, 'move', false, 1, '1,41,0', 1, '21,141,0']);
  // The known leads start from their own HP less the restated damage; a disclosed reserve takes its card's HP.
  await settle();
  const hp = side => play.snapshot.roster[side].cards.map(({ hp, alive }) => [hp, alive]);
  assert.deepEqual(hp('player'), [[0, false], [7, true], [null, null]]);
  assert.deepEqual(hp('opponent'), [[0, false], [6, true], [null, null]]);
});

test('a spectator reaches the turn-18 limit and ends on SC92 after the last exchange closed', async t => {
  installCatalog(t);
  const opening = watchOpening(watchToTurnLimit);
  const finishes = [];
  const { play, receive } = watchPeer(t, opening, { onFinish: finish => finishes.push(finish) });
  const replay = watchToTurnLimit.slice(watchToTurnLimit.indexOf('CS 0005') + 1).filter(line => line.startsWith('SC '));
  let maxTurn = 0;
  for (const line of replay) {
    receive(line);
    await settle();
    assert.notEqual(play.snapshot.phase, 'uncertain', `uncertain after ${line}`);
    maxTurn = Math.max(maxTurn, play.snapshot.turn ?? 0);
  }
  const final = play.snapshot;
  assert.equal(maxTurn, 18);
  // The renderer presents the result from this terminal phase even though the exchange already completed.
  assert.equal(final.phase, 'terminal');
  assert.equal(final.exchange?.phase, 'complete');
  assert.deepEqual(final.outcome.duel, { end: true, winnerName: '對戰七六七零', roomOut: false, aborted: false });
  assert.equal(finishes.length, 1);
});

test('a spectator stages the host status changes of an original Watch trace like the host itself', async t => {
  installCatalog(t);
  const { host, watch } = JSON.parse(readFileSync(new URL('./fixtures/match-buff-duel.json', import.meta.url), 'utf8'));
  hostNames.set(watch.trace, host.name);
  const opening = watchOpening(watch.trace);
  const { play, receive } = watchPeer(t, opening);
  for (const line of watch.trace.slice(watch.trace.indexOf('CS 0005') + 1).filter(line => line.startsWith('SC '))) {
    receive(line);
    await settle();
    assert.notEqual(play.snapshot.phase, 'uncertain', `uncertain after ${line}`);
  }
  // WatchServer SC73 and SC75 keep the Game numbers; the spectator sees the host as the player side.
  assert.deepEqual(withoutCommandOrder(play.snapshot.buffEvents), [
    { sequence: 1, turn: 4, stage: 3, exchangeKey: '4:1', op: 'on', side: 'player', index: 0, id: 3, value: 2, turns: 3 },
    { sequence: 2, turn: 4, stage: 5, exchangeKey: '4:2', op: 'update', side: 'player', index: 0, id: 3, value: 2, turns: -1 },
  ]);
});

test('a spectator joining a duel with a status in effect takes it from SC93 at once', async t => {
  installCatalog(t);
  const { watchJoin } = JSON.parse(readFileSync(new URL('./fixtures/match-buff-duel.json', import.meta.url), 'utf8'));
  hostNames.set(watchJoin.trace, watchJoin.hostName);
  const { play, receive } = watchPeer(t, watchOpening(watchJoin.trace));
  for (const line of watchJoin.trace.slice(watchJoin.trace.indexOf('CS 0005') + 1)) {
    receive(line);
    await settle();
    assert.notEqual(play.snapshot.phase, 'uncertain', `uncertain after ${line}`);
  }
  // make_init_commands: "id,value,turn,index" for the host's ATK+2 with two turns left, before the restated hands.
  assert.deepEqual(withoutCommandOrder(play.snapshot.buffEvents),
    [{ sequence: 1, turn: 0, stage: 0, op: 'on', side: 'player', index: 0, id: 3, value: 2, turns: 2 }]);
  assert.deepEqual([play.snapshot.turn, play.snapshot.phase], [6, 'move']);
});

test('a spectator sees poison tick before the Move result, on the side the host sees it', async t => {
  installCatalog(t);
  const { host, watch } = JSON.parse(readFileSync(new URL('./fixtures/match-poison-duel.json', import.meta.url), 'utf8'));
  hostNames.set(watch.trace, host.name);
  const { play, receive } = watchPeer(t, watchOpening(watch.trace));
  for (const line of watch.trace.slice(watch.trace.indexOf('CS 0005') + 1).filter(line => line.startsWith('SC '))) {
    receive(line);
    await settle();
    assert.notEqual(play.snapshot.phase, 'uncertain', `uncertain after ${line}`);
  }
  // WatchServer numbers the damage one above Game's SC43 (002c) and keeps SC75. The test catalog has no card HP, so
  // the events carry the damage alone and the scene subtracts it from the gauge it shows.
  assert.deepEqual(play.snapshot.buffEvents.map(({ turn, stage, exchangeKey, op, side, turns }) => [turn, stage, exchangeKey, op, side, turns]), [
    [10, 3, '10:1', 'on', 'opponent', 2], [11, 1.5, undefined, 'update', 'opponent', -1], [12, 1.5, undefined, 'update', 'opponent', -1],
  ]);
  assert.deepEqual(play.snapshot.buffEvents.map(({ phaseDamageSequence }) => phaseDamageSequence), [undefined, 1, 2]);
  assert.deepEqual(play.snapshot.hitPointEvents, [
    { sequence: 1, turn: 11, stage: 1.5, side: 'opponent', index: 0, kind: 'damage', value: 1, nonHostile: true, hp: null },
    { sequence: 2, turn: 12, stage: 1.5, side: 'opponent', index: 0, kind: 'damage', value: 1, nonHostile: true, hp: null },
  ]);
});

