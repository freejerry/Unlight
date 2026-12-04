import assert from 'node:assert/strict';
import test from 'node:test';
import { observeMatchDuelReward } from '../../web-client/match-duel-reward.js';
import { QUEST_DUEL_FINISH_REPLY, readQuestDuelFinishReply } from '../../web-client/quest-data.js';
import { encodeCommand, readReply } from '../../web-client/wire.js';

const duel = { result: 0, totalGems: 12, totalExp: 30, bonus: true };
const character = '3,23,1';
const event = '6,44,1';
const item = '2,38,2';
const weapon = '7,15,1';

function int(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeInt32BE(value);
  return bytes;
}

function utf(text) {
  const bytes = Buffer.from(text);
  return Buffer.concat([int(bytes.length), bytes]);
}

function receiveBody(command, ...fields) {
  return Buffer.concat([int(command).subarray(2), ...fields]);
}

function peer(t, { outcome = duel, ...options } = {}) {
  let resolveClose;
  let observer;
  let open = true;
  const writes = [];
  const awards = [];
  const lifetime = new AbortController();
  const socket = {
    closed: new Promise(resolve => { resolveClose = resolve; }),
    assertOpen() { assert(open, 'Game peer closed'); },
    observe(commands, receive) {
      const observed = { commands, receive };
      observer = observed;
      return () => { if (observer === observed) observer = null; };
    },
    send(command, fields) { writes.push(Buffer.from(encodeCommand(command, fields).subarray(2, -1)).toString('hex')); },
  };
  const reward = observeMatchDuelReward(socket, outcome, { signal: lifetime.signal, onAward: proof => awards.push(proof), ...options });
  t.after(() => lifetime.abort());
  function receive(body) {
    const reply = readReply(body);
    if (observer?.commands.includes(reply.command)) observer.receive(reply);
  }
  const emit = (command, ...fields) => receive(receiveBody(command, ...fields));
  return { reward, writes, awards, emit, receive, socket,
    close() { open = false; resolveClose(); },
    candidates(choices, rank) { emit(92, ...choices.map(utf), int(rank)); },
    dice(command, values) { emit(command, utf(values)); },
    decision(won, current, next, rank) { emit(94, Buffer.from([Number(won)]), utf(current), utf(next), int(rank)); },
    award(ids, choice) { emit(8, utf(ids), utf(choice)); },
    finish(choice, { gems = outcome.totalGems, exp = outcome.totalExp, added = 0 } = {}) {
      emit(96, utf(choice), int(gems), int(exp), int(added));
    },
  };
}

function offer(p, choices = [character, event, item, weapon]) {
  p.candidates(choices, 22);
  p.dice(93, '2,4');
}

test('replays both original same-peer Game streams through the host claim and guest High win', async t => {
  // Pinned Traditional Chinese Flash + stock Ruby terminal host/guest capture, retry run.
  const original = [
    {
      frames: ['000b010000000200000002000000000000006400000064000000020000000201',
        '005c00000005322c352c3100000007312c302c31323000000007302c302c31333000000007312c302c31353000000002',
        '005d00000003322c32'],
      result: 1, rank: 2, dice: [2, 2], choices: [[2, 5, 1], [1, 0, 120], [0, 0, 130], [1, 0, 150]],
    },
    {
      frames: ['000b000000000800000005000000280000006400000064000000080000002d01',
        '005c00000005332c312c3100000007302c302c32323000000006322c31312c3100000007302c302c32363000000016',
        '005d00000003332c32'],
      result: 0, rank: 22, dice: [3, 2], choices: [[3, 1, 1], [0, 0, 220], [2, 11, 1], [0, 0, 260]],
    },
  ];
  const [host, guest] = original.map(({ frames, result, rank, dice, choices }) => {
    const [terminal, ...prelude] = frames.map(hex => Buffer.from(hex, 'hex'));
    const outcome = readQuestDuelFinishReply({ ...readReply(terminal), command: QUEST_DUEL_FINISH_REPLY }, { awards: true });
    assert.equal(outcome.result, result);
    const p = peer(t, { outcome });
    prelude.forEach(p.receive);
    const snapshot = p.reward.snapshot;
    assert.equal(snapshot.phase, 'offer');
    assert.equal(snapshot.rank, rank);
    assert.deepEqual(snapshot.baseDice, dice);
    assert.deepEqual(snapshot.choices.map(({ genre, id, amount }) => [genre, id, amount]), choices);
    assert.deepEqual(p.writes, []);
    return p;
  });

  const direct = host.reward.take({ rewardRound: 0 });
  for (const hex of ['00620000000900000005', '00080000000000000005322c352c31', '006000000005322c352c31000000020000000200000000']) {
    host.receive(Buffer.from(hex, 'hex'));
  }
  const { award, claim } = await direct;
  assert.deepEqual(award.items, [{ inventoryId: 9, itemId: 5 }]);
  assert.deepEqual([claim.totalGems, claim.totalExp, claim.addPoint], [2, 2, 0]);
  assert.deepEqual(host.writes, ['0017']);

  const next = guest.reward.next({ rewardRound: 0 });
  guest.receive(Buffer.from('005c00000007312c302c32383000000000000000000000000000000017', 'hex'));
  guest.receive(Buffer.from('005d00000003332c32', 'hex'));
  await next;
  const high = guest.reward.guess('high', { rewardRound: 1 });
  guest.receive(Buffer.from('005f00000003332c32', 'hex'));
  guest.receive(Buffer.from('005e0100000007302c302c32323000000007312c302c32383000000017', 'hex'));
  const promoted = await high;
  assert.deepEqual(promoted.choices[0], { genre: 0, id: 0, amount: 220 });
  assert.equal(promoted.claim, null);
  assert.equal(promoted.canTake, true);
  assert.deepEqual(guest.writes, ['0018', '0015']);
});

test('validates the Game result, then settles direct Binder reward only after both physical and final replies', async t => {
  assert.throws(() => observeMatchDuelReward(null, { ...duel, bonus: false }), { kind: 'match-duel-reward-unavailable' });
  assert.throws(() => observeMatchDuelReward(null, { ...duel, result: 3 }), { kind: 'match-duel-reward-unavailable' });
  const p = peer(t);
  const snapshots = [];
  p.reward.subscribe(snapshot => snapshots.push(snapshot));
  // Achievement item pushes around SC11 belong to the Game peer, not this prize.
  p.emit(98, int(72), int(10));
  p.candidates([character, event, item, weapon], 22);
  await assert.rejects(p.reward.take({ rewardRound: 0 }), { kind: 'match-duel-reward-unavailable' });
  assert.deepEqual(p.writes, []);
  p.dice(93, '2,4');
  const open = p.reward.snapshot;
  assert.deepEqual(open.baseDice, [2, 4]);
  assert.equal(open.canNext && open.canTake, true);
  const pending = p.reward.take({ rewardRound: 0 });
  await assert.rejects(p.reward.take({ rewardRound: 0 }), { kind: 'match-duel-reward-unavailable' });
  p.emit(98, int(73), int(10));
  p.award('1965', character);
  assert.equal(p.reward.snapshot.phase, 'claiming');
  assert.equal(p.reward.snapshot.claim, null);
  assert.equal(p.reward.snapshot.award, p.awards[0]);
  assert.deepEqual(p.awards[0].cards, [{ inventoryId: 1965, cardId: 23 }]);
  assert.deepEqual(p.awards[0].items, []);
  assert.ok(Object.isFrozen(p.awards[0].cards[0]));
  p.finish(character);
  assert.equal((await pending).phase, 'claimed');
  p.award('1965', character);
  p.close();
  await p.socket.closed;
  assert.equal(p.awards.length, 1);
  assert.equal(p.reward.snapshot.phase, 'claimed');
  assert.equal(open.phase, 'offer');
  assert.ok(snapshots.includes(p.reward.snapshot));
  assert.deepEqual(p.writes, ['0017']);
});

test('repeats the same Game high/low with a shifted offer and always carries the previous dice forward', async t => {
  const p = peer(t);
  const other = peer(t);
  offer(p);
  offer(other, [weapon, item, event, character]);
  let action = p.reward.next({ rewardRound: 0 });
  p.candidates(['0,0,110', '', '', ''], 23);
  p.dice(93, '2,4');
  assert.equal((await action).round, 1);
  await assert.rejects(p.reward.guess('high', { rewardRound: 0 }), { kind: 'match-duel-reward-unavailable' });
  action = p.reward.guess('high', { rewardRound: 1 });
  p.dice(95, '1,5');
  assert.equal(p.reward.snapshot.decision, null);
  assert.equal(p.reward.snapshot.canGuess, false);
  p.decision(true, event, '0,0,110', 23);
  assert.equal((await action).choices[0].id, 44);

  action = p.reward.next({ rewardRound: 1 });
  p.candidates(['1,0,120', '', '', ''], 24);
  p.dice(93, '1,5');
  assert.equal((await action).round, 2);
  action = p.reward.guess('low', { rewardRound: 2 });
  p.dice(95, '1,4');
  p.decision(true, item, '1,0,120', 24);
  const second = await action;
  assert.deepEqual(second.choices.map(({ genre }) => genre), [2, 7, 0, 1]);
  assert.deepEqual(second.rolledDice, [1, 4]);
  assert.equal(second.canNext, true);
  p.emit(98, int(52), int(38)); // The same item can arrive as an achievement before Get.
  action = p.reward.take({ rewardRound: 2 });
  p.emit(98, int(53), int(10));
  p.emit(98, int(54), int(38));
  p.emit(98, int(55), int(38));
  p.award('', item);
  p.finish(item);
  assert.deepEqual((await action).award.items, [{ inventoryId: 54, itemId: 38 }, { inventoryId: 55, itemId: 38 }]);
  assert.deepEqual(p.writes, ['0018', '0015', '0018', '0016', '0017']);
  assert.deepEqual(other.writes, []);
  assert.equal(other.reward.snapshot.choices[0].id, 15);
  assert.equal(other.reward.snapshot.claim, null);
});

test('a lost guess leaves only exit and the original base payout', async t => {
  const p = peer(t);
  offer(p);
  let action = p.reward.next({ rewardRound: 0 });
  p.candidates(['0,0,110', '', '', ''], 23);
  p.dice(93, '2,4');
  await action;
  action = p.reward.guess('low', { rewardRound: 1 });
  p.dice(95, '2,5');
  p.decision(false, '', '', 23);
  await action;
  assert.equal(p.reward.snapshot.canTake, true);
  assert.equal(p.reward.snapshot.canNext, false);
  assert.equal(p.reward.snapshot.canUseItem, false);
  await assert.rejects(p.reward.next({ rewardRound: 1 }), { kind: 'match-duel-reward-unavailable' });
  action = p.reward.take({ rewardRound: 1 });
  p.award('', '');
  p.finish('');
  assert.deepEqual((await action).claim,
    { reward: null, totalGems: 12, totalExp: 30, addPoint: 0, inventoryIds: [] });
  assert.deepEqual(p.writes, ['0018', '0016', '0017']);
});

function rewardItems(rows, fence) {
  const owned = new Map(rows.map(([inventoryId, itemId]) => [inventoryId, { inventoryId, itemId, state: 0 }]));
  const consumed = [];
  const blocked = new Set();
  return {
    owned, consumed, blocked, fence,
    available: () => [...owned.values()].map(row => ({ ...row, blocked: blocked.has(row.inventoryId) })),
    consume(inventoryId) {
      assert.ok(owned.delete(inventoryId));
      consumed.push(inventoryId);
    },
    block: inventoryId => blocked.add(inventoryId),
  };
}

test('replays original Game Clover, silent Heather 1, and Heather 3 before both final claims', async t => {
  const hostStock = rewardItems([[9, 4]]);
  const guestStock = rewardItems([[10, 5], [11, 6]], async (_signal, send) => {
    send();
    guest.socket.send(3, []); // Native uses an ordered Pong for the original quiet refusal.
  });
  const host = peer(t, { outcome: { result: 1, totalGems: 2, totalExp: 2, bonus: true }, itemInventory: hostStock });
  const guest = peer(t, { outcome: { result: 0, totalGems: 10, totalExp: 45, bonus: true }, itemInventory: guestStock });
  const feed = (peer, ...bodies) => bodies.forEach(hex => peer.receive(Buffer.from(hex, 'hex')));

  feed(host, '005c00000005322c352c3100000007302c302c31323000000007312c302c31333000000007302c302c31353000000002',
    '005d00000003362c34');
  let next = host.reward.next({ rewardRound: 0 });
  feed(host, '005c00000005322c352c3100000000000000000000000000000003', '005d00000003362c34');
  await next;
  let high = host.reward.guess('high', { rewardRound: 1 });
  feed(host, '005f00000003312c36', '005e00000000000000000000000003');
  await high;
  let use = host.reward.useItem(9, { rewardRound: 1 });
  feed(host, '006100000009', '005d00000003312c36');
  assert.deepEqual((await use).baseDice, [1, 6]);
  high = host.reward.guess('high', { rewardRound: 2 });
  feed(host, '005f00000003332c32', '005e00000000000000000000000003');
  assert.equal((await high).decision.won, false);
  let take = host.reward.take({ rewardRound: 2 });
  feed(host, '00080000000000000000', '006000000000000000020000000200000000');
  assert.deepEqual((await take).claim, { reward: null, totalGems: 2, totalExp: 2, addPoint: 0, inventoryIds: [] });
  assert.deepEqual(hostStock.consumed, [9]);

  feed(guest, '005c00000005362c312c3100000006322c31312c3100000005332c312c3100000006362c32372c3100000016',
    '005d00000003362c34');
  next = guest.reward.next({ rewardRound: 0 });
  feed(guest, '005c00000007312c302c32383000000000000000000000000000000017', '005d00000003362c34');
  await next;
  high = guest.reward.guess('high', { rewardRound: 1 });
  feed(guest, '005f00000003322c36', '005e00000000000000000000000017');
  const lost = await high;
  await assert.rejects(guest.reward.useItem(10, { rewardRound: 1 }), { kind: 'match-duel-reward-item-insufficient' });
  assert.equal(guest.reward.snapshot.decision, lost.decision);
  assert.equal(guestStock.owned.has(10), true);
  use = guest.reward.useItem(11, { rewardRound: 1 });
  feed(guest, '00610000000b', '005d00000003322c36', '005e0100000006322c31312c3100000007312c302c32383000000017');
  assert.deepEqual((await use).choices[0], { genre: 2, id: 11, amount: 1 });
  take = guest.reward.take({ rewardRound: 1 });
  feed(guest, '00620000000c0000000b', '00080000000000000006322c31312c31', '006000000006322c31312c310000000a0000002d00000000');
  const { claim, award } = await take;
  assert.deepEqual(award.items, [{ inventoryId: 12, itemId: 11 }]);
  assert.deepEqual([claim.totalGems, claim.totalExp, claim.addPoint], [10, 45, 0]);
  assert.deepEqual([...guestStock.owned.keys()], [10]);
  assert.deepEqual(guestStock.consumed, [11]);
  assert.deepEqual(guest.writes, ['0018', '0015', '00190000000a', '0003', '00190000000b', '0017']);
  assert.deepEqual(host.writes, ['0018', '0015', '001900000009', '0015', '0017']);
});

async function loseGuess(p, rolled = '2,5') {
  offer(p);
  let action = p.reward.next({ rewardRound: 0 });
  p.candidates(['0,0,110', '', '', ''], 23);
  p.dice(93, '2,4');
  await action;
  action = p.reward.guess('low', { rewardRound: 1 });
  p.dice(95, rolled);
  p.decision(false, '', '', 23);
  return action;
}

test('same Game peer consumes the exact Clover and Heather, then applies their distinct reply sequences', async t => {
  // #140 (a cookie) and #606 (the green marble) amend by 3 in AvatarItem#use; #300 lies between two vote ticket ranges
  // and is no item, #478 is an event item of another kind and #3 is not a bonus-game item.
  const stock = rewardItems([[10, 4], [11, 5], [12, 6], [13, 7], [14, 8], [15, 3], [16, 140], [17, 606], [18, 478], [19, 300]]);
  const p = peer(t, { itemInventory: stock });
  assert.equal(p.reward.snapshot.canUseItem, false);
  await assert.rejects(p.reward.useItem(10, { rewardRound: 0 }), { kind: 'match-duel-reward-item-unavailable' });
  await loseGuess(p);
  assert.deepEqual(p.reward.snapshot.items.map(({ itemId, maximumDifference }) => [itemId, maximumDifference]),
    [[4, null], [5, 1], [6, 3], [7, 5], [8, 12], [140, 3], [606, 3]]);
  assert.ok(p.reward.snapshot.items.every(row => row.usable && Object.isFrozen(row)));
  assert.equal(p.reward.snapshot.canUseItem, true);
  await assert.rejects(p.reward.useItem(15, { rewardRound: 1 }), { kind: 'match-duel-reward-item-unavailable' });
  await assert.rejects(p.reward.useItem(10, { rewardRound: 0 }), { kind: 'match-duel-reward-item-unavailable' });

  let action = p.reward.useItem(10, { rewardRound: 1 });
  assert.equal(p.writes.at(-1), '00190000000a');
  assert.equal(p.reward.snapshot.phase, 'using-item');
  assert.equal(p.reward.snapshot.itemUse, null);
  assert.deepEqual(stock.consumed, []);
  await assert.rejects(p.reward.useItem(11, { rewardRound: 1 }), { kind: 'match-duel-reward-item-unavailable' });
  await assert.rejects(p.reward.take({ rewardRound: 1 }), { kind: 'match-duel-reward-unavailable' });
  p.receive(Buffer.from('00610000000a', 'hex'));
  assert.deepEqual(stock.consumed, [10]);
  assert.deepEqual(p.reward.snapshot.itemUse, { inventoryId: 10, itemId: 4, kind: 'reroll' });
  assert.equal(p.reward.snapshot.itemBaseDiceReceived, false);
  assert.equal(p.reward.snapshot.canGuess, false);
  p.receive(Buffer.from('005d00000003322c35', 'hex'));
  const rerolled = await action;
  assert.equal(rerolled.round, 2);
  assert.equal(rerolled.phase, 'guess');
  assert.equal(rerolled.canGuess, true);
  assert.equal(rerolled.itemBaseDiceReceived, true);
  assert.deepEqual(rerolled.baseDice, [2, 5]);
  assert.equal(rerolled.rolledDice, null);

  action = p.reward.guess('high', { rewardRound: 2 });
  p.dice(95, '2,4');
  p.decision(false, '', '', 23);
  await action;
  action = p.reward.useItem(11, { rewardRound: 2 });
  assert.equal(p.writes.at(-1), '00190000000b');
  p.receive(Buffer.from('00610000000b', 'hex'));
  p.receive(Buffer.from('005d00000003322c34', 'hex'));
  assert.deepEqual(stock.consumed, [10, 11]);
  assert.equal(p.reward.snapshot.phase, 'using-item');
  assert.equal(p.reward.snapshot.itemBaseDiceReceived, true);
  assert.equal(p.reward.snapshot.decision.won, false);
  p.decision(true, event, '0,0,110', 23);
  const amended = await action;
  assert.equal(amended.round, 2);
  assert.equal(amended.phase, 'offer');
  assert.equal(amended.canTake && amended.canNext, true);
  assert.equal(amended.canUseItem, false);
  assert.deepEqual(amended.choices[0], { genre: 6, id: 44, amount: 1 });
  assert.deepEqual(amended.baseDice, [2, 4]);
  assert.deepEqual(amended.itemUse, { inventoryId: 11, itemId: 5, kind: 'amend' });
  action = p.reward.take({ rewardRound: 2 });
  p.emit(99, int(1401), int(2), int(44));
  p.award('', event);
  p.finish(event);
  assert.equal((await action).phase, 'claimed');
  assert.deepEqual([...stock.owned.keys()], [12, 13, 14, 15, 16, 17, 18, 19]);
  assert.deepEqual(p.writes, ['0018', '0016', '00190000000a', '0015', '00190000000b', '0017']);
});

test('an ordered silent refusal keeps the failed offer and item, while SC4(72) blocks only the stale item', async t => {
  let dispatch;
  let pong;
  const stock = rewardItems([[11, 5], [12, 6]], (signal, send) => {
    assert.equal(signal.aborted, false);
    dispatch = () => { send(); p.socket.send(3, []); };
    return new Promise(resolve => { pong = resolve; });
  });
  const p = peer(t, { itemInventory: stock });
  const failedOffer = await loseGuess(p, '3,5');
  const insufficient = assert.rejects(p.reward.useItem(11, { rewardRound: 1 }), { kind: 'match-duel-reward-item-insufficient' });
  assert.deepEqual(p.writes, ['0018', '0016']);
  dispatch();
  assert.deepEqual(p.writes, ['0018', '0016', '00190000000b', '0003']);
  assert.equal(p.reward.snapshot.phase, 'using-item');
  pong();
  await insufficient;
  assert.equal(p.reward.snapshot.phase, 'offer');
  assert.equal(p.reward.snapshot.decision, failedOffer.decision);
  assert.deepEqual(stock.consumed, []);
  assert.equal(stock.owned.has(11), true);
  assert.deepEqual([...stock.blocked], []);

  const rejected = assert.rejects(p.reward.useItem(11, { rewardRound: 1 }), { kind: 'match-duel-reward-item-rejected', code: 72 });
  dispatch();
  p.receive(Buffer.from('000400000048', 'hex'));
  pong();
  await rejected;
  assert.deepEqual([...stock.blocked], [11]);
  assert.equal(stock.owned.has(11), true);
  assert.equal(p.reward.snapshot.items.find(row => row.inventoryId === 11).usable, false);
  assert.equal(p.reward.snapshot.items.find(row => row.inventoryId === 12).usable, true);
  assert.equal(p.reward.snapshot.itemUse, null);
  await assert.rejects(p.reward.useItem(11, { rewardRound: 1 }), { kind: 'match-duel-reward-item-unavailable' });
  assert.equal(p.writes.filter(hex => hex.startsWith('0019')).length, 2);
});

test('item receipt errors and timeouts preserve only confirmed stock changes and forbid resend', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const mode of ['wrong item', 'missing item receipt', 'missing base dice', 'wrong base dice', 'wrong amendment']) {
    const stock = rewardItems([[11, 5], [12, 5]]);
    const p = peer(t, { itemInventory: stock });
    await loseGuess(p);
    const pending = assert.rejects(p.reward.useItem(11, { rewardRound: 1 }), { kind: 'match-duel-reward-uncertain' });
    const consumed = !['wrong item', 'missing item receipt'].includes(mode);
    if (mode === 'wrong item') p.emit(97, int(12));
    if (consumed) p.emit(97, int(11));
    if (mode === 'wrong base dice') p.dice(93, '1,6'); // The same sum cannot identify the actual dice.
    if (mode === 'wrong amendment') {
      p.dice(93, '2,5');
      p.decision(true, weapon, '0,0,110', 23);
    }
    t.mock.timers.tick(8000);
    p.emit(97, int(11));
    p.dice(93, '2,5');
    await pending;
    assert.deepEqual(stock.consumed, consumed ? [11] : []);
    assert.deepEqual([...stock.blocked], consumed ? [] : [11]);
    assert.equal(stock.owned.has(12), true);
    assert.equal(p.reward.snapshot.phase, 'uncertain');
    assert.equal(p.reward.snapshot.decision.won, false);
    await assert.rejects(p.reward.useItem(12, { rewardRound: 1 }), { kind: 'match-duel-reward-uncertain' });
    assert.deepEqual(p.writes, ['0018', '0016', '00190000000b']);
  }
});

test('view cancellation before the item fence sends nothing and after dispatch leaves authoritative receipts active', async t => {
  let send;
  let fenceSignal;
  const stock = rewardItems([[10, 4], [11, 5]], (signal, sendItem) => {
    fenceSignal = signal;
    send = sendItem;
    return new Promise(() => {});
  });
  const p = peer(t, { itemInventory: stock });
  await loseGuess(p, '3,5');
  const early = new AbortController();
  const beforeSend = assert.rejects(p.reward.useItem(11, { signal: early.signal, rewardRound: 1 }), { kind: 'cancelled' });
  early.abort();
  await beforeSend;
  assert.equal(fenceSignal.aborted, true);
  assert.throws(send, { kind: 'cancelled' });
  assert.equal(p.reward.snapshot.phase, 'offer');
  assert.deepEqual(p.writes, ['0018', '0016']);

  const late = new AbortController();
  const afterSend = assert.rejects(p.reward.useItem(10, { signal: late.signal, rewardRound: 1 }), { kind: 'cancelled' });
  late.abort();
  await afterSend;
  assert.equal(p.reward.snapshot.phase, 'using-item');
  p.emit(97, int(10));
  p.dice(93, '3,5');
  assert.deepEqual(stock.consumed, [10]);
  assert.equal(p.reward.snapshot.phase, 'guess');
  assert.deepEqual(p.writes, ['0018', '0016', '00190000000a']);
});

test('an unavailable or interrupted item fence distinguishes whether the stock write was sent', async t => {
  for (const dispatched of [false, true]) {
    const stock = rewardItems([[11, 5]], async (_signal, send) => {
      if (dispatched) {
        send();
        p.socket.send(3, []);
      }
      throw new Error('Game Pong unavailable.');
    });
    const p = peer(t, { itemInventory: stock });
    await loseGuess(p, '3,5');
    await assert.rejects(p.reward.useItem(11, { rewardRound: 1 }),
      { kind: dispatched ? 'match-duel-reward-uncertain' : 'match-duel-reward-item-unavailable' });
    assert.deepEqual(p.writes, dispatched ? ['0018', '0016', '00190000000b', '0003'] : ['0018', '0016']);
    assert.equal(p.reward.snapshot.phase, dispatched ? 'uncertain' : 'offer');
    assert.equal(stock.owned.has(11), true);
    assert.equal(stock.blocked.has(11), dispatched);
    assert.deepEqual(stock.consumed, []);
  }
});

test('physical Game slot grants require the offered category, master and quantity', async t => {
  for (const [choice, kind, id] of [[event, 2, 44], [weapon, 0, 15]]) {
    const p = peer(t);
    offer(p, [choice, character, item, '1,0,120']);
    const pending = p.reward.take({ rewardRound: 0 });
    p.emit(99, int(1401), int(kind), int(id));
    p.award('', choice);
    p.finish(choice);
    assert.deepEqual((await pending).award.slots, [{ inventoryId: 1401, kind, cardId: id }]);
  }
  const p = peer(t);
  offer(p, [event, character, item, weapon]);
  const took = assert.rejects(p.reward.take({ rewardRound: 0 }), { kind: 'match-duel-reward-uncertain' });
  p.emit(99, int(1402), int(0), int(44));
  p.award('', event);
  p.finish(event);
  await took;
  assert.equal(p.reward.snapshot.award, null);
  assert.deepEqual(p.awards, []);
});

test('currency rewards apply the confirmed delta only to the corresponding payout', async t => {
  for (const [choice, payout] of [['1,0,120', { gems: 14, added: 2 }], ['0,0,90', { exp: 27, added: -3 }]]) {
    const p = peer(t);
    offer(p, [choice, character, item, weapon]);
    const pending = p.reward.take({ rewardRound: 0 });
    p.award('', choice);
    p.finish(choice, payout);
    const { award, claim } = await pending;
    assert.deepEqual([...award.cards, ...award.items, ...award.slots], []);
    assert.equal(claim.addPoint, payout.added);
    assert.equal(claim.totalGems, payout.gems ?? 12);
    assert.equal(claim.totalExp, payout.exp ?? 30);
  }
});

test('wrong high/low, reordered final and unexpected payout fail closed without another write', async t => {
  const p = peer(t);
  offer(p);
  let pending = p.reward.next({ rewardRound: 0 });
  p.candidates(['0,0,110', '', '', ''], 23);
  p.dice(93, '2,4');
  await pending;
  const guessed = assert.rejects(p.reward.guess('high', { rewardRound: 1 }), { kind: 'match-duel-reward-uncertain' });
  p.dice(95, '1,4');
  p.decision(true, event, '0,0,110', 23);
  await guessed;
  await assert.rejects(p.reward.take({ rewardRound: 1 }), { kind: 'match-duel-reward-uncertain' });
  assert.deepEqual(p.writes, ['0018', '0015']);

  for (const mode of ['before award', 'changed totals']) {
    const p = peer(t);
    offer(p);
    pending = assert.rejects(p.reward.take({ rewardRound: 0 }), { kind: 'match-duel-reward-uncertain' });
    if (mode === 'changed totals') p.award('1965', character);
    p.finish(character, { gems: 13 });
    await pending;
    assert.equal(p.reward.snapshot.claim, null);
    assert.equal(p.awards.length, mode === 'changed totals' ? 1 : 0);
    assert.deepEqual(p.writes, ['0017']);
  }
});

test('cancelling the view lets the same-peer confirmation finish; timeout disables any resend', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const p = peer(t);
  offer(p);
  const view = new AbortController();
  const cancelled = assert.rejects(p.reward.take({ rewardRound: 0, signal: view.signal }), { kind: 'cancelled' });
  view.abort();
  await cancelled;
  assert.equal(p.reward.snapshot.phase, 'claiming');
  p.award('1965', character);
  assert.equal(p.awards.length, 1);
  t.mock.timers.tick(8000);
  p.finish(character);
  assert.equal(p.reward.snapshot.phase, 'uncertain');
  assert.equal(p.reward.snapshot.claim, null);
  assert.equal(p.reward.snapshot.award, p.awards[0]);
  await assert.rejects(p.reward.take({ rewardRound: 0 }), { kind: 'match-duel-reward-uncertain' });
  assert.deepEqual(p.writes, ['0017']);

  const other = peer(t);
  offer(other);
  const closing = assert.rejects(other.reward.next({ rewardRound: 0 }), { kind: 'match-duel-reward-uncertain' });
  other.close();
  await closing;
  assert.equal(other.reward.snapshot.phase, 'uncertain');
  assert.deepEqual(other.writes, ['0018']);
});

test('the bonus item table is the Ruby use table for every kind-2 item', async () => {
  const { readFileSync } = await import('node:fs');
  const { BONUS_ITEM_EFFECTS } = await import('../../web-client/match-duel-reward.js');
  const root = new URL('../../app/server/', import.meta.url);
  // AvatarItem::ITEM_EFFECTS is keyed by item_no; the master rows give each id its item_no and kind.
  const effects = new Map([...readFileSync(new URL('src/model/avatar_item.rb', root), 'utf8')
    .matchAll(/^\s*(\d+)\s*=>\s*\[:(\w+),?\s*([^\]]*)\]/gm)].map(([, no, method, value]) => [Number(no), [method, value.trim()]]));
  const rows = readFileSync(new URL('data/csv/ja/AvatarItems.csv', root), 'utf8').trim().split('\n').slice(1)
    .map(line => line.match(/"([^"]*)"|([^,]+)|(?<=,)(?=,)/g));
  const expected = new Map();
  for (const [id, , no, kind] of rows.map(row => row.map(cell => cell.replace(/^"|"$/g, '')))) {
    if (kind !== '2') continue;
    const [method, value] = effects.get(Number(no)) ?? [];
    if (method === 'reward_dice_reroll') expected.set(Number(id), null);
    else if (method === 'reward_dice_amend') expected.set(Number(id), Number(value));
  }
  assert.equal(expected.size, 195);
  assert.deepEqual(new Map([...BONUS_ITEM_EFFECTS].sort(([a], [b]) => a - b)), new Map([...expected].sort(([a], [b]) => a - b)));
});
