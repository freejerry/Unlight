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
