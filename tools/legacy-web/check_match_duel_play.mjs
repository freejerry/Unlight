import assert from 'node:assert/strict';
import test from 'node:test';
import { observeMatchDuelPlay } from '../../web-client/match-duel-play.js';
import { encodeCommand, readReply } from '../../web-client/wire.js';

// Exact original Flash/Ruby Game bodies archived in
// flash-parity/multiplayer-source/original-room-join/proof.json, actors.*.wire.
const originalDraw = Object.freeze({
  host: ['000d01', '000e0000000c35312c31392c34392c352c390000001f05', '000f0000000236320000000101', '0010'],
  guest: ['000d01', '000e0000000e34372c31342c31322c32312c34340000001f05', '000f000000033236320000000101', '0010'],
});
// Stock Flash/Ruby two-account first Move. Only authenticated Game play bodies
// are copied from the capture, in each peer's receive/send order.
const originalMove = Object.freeze({
  host: Object.freeze([
    'CS 0007',
    'SC 000d01',
    'SC 000e0000000c352c31352c342c33362c35330000001f05',
    'SC 000f000000033236310000000101',
    'SC 0010',
    'CS 0008ff',
    'SC 001e01ff',
    'CS 0009000000050001',
    'SC 00340100000001350000000000000000',
    'SC 001f010000000005',
    'CS 000a0000000500',
    'SC 0020010000000005',
    'CS 0009000000050501',
    'SC 001f010500000005',
    'SC 001f000000000000',
    'SC 0020000000000000',
    'SC 001f000500000000',
    'CS 000b00000000',
    'SC 002501',
    'SC 002500',
    'SC 0011',
    'SC 002802',
    'SC 0012010200000001350000000474727565000000023230000000047472756500000000',
  ]),
  guest: Object.freeze([
    'CS 0007',
    'SC 000d01',
    'SC 000e0000000c32302c322c32312c34382c390000001f05',
    'SC 000f0000000236310000000101',
    'SC 0010',
    'SC 001f000000000000',
    'SC 0020000000000000',
    'SC 001f000500000000',
    'CS 0008ff',
    'SC 001e01ff',
    'CS 0009000000140001',
    'SC 0034010000000232300000000000000000',
    'SC 001f010000000014',
    'CS 000a0000001400',
    'SC 0020010000000014',
    'CS 0009000000140501',
    'SC 001f010500000014',
    'SC 002500',
    'CS 000b00000000',
    'SC 002501',
    'SC 0011',
    'SC 002802',
    'SC 0012000200000002323000000004747275650000000135000000047472756500000000',
  ]),
});
const opening = Object.freeze({ roomId: 'a1b2c3d4e50', rule: 0, multi: false, distance: 2,
  deckSize: 50, playerEventDeckSize: 5, opponentEventDeckSize: 5 });

function int(value, width = 4) {
  const buffer = Buffer.alloc(width);
  buffer.writeIntBE(value, 0, width);
  return buffer;
}

function string(value) {
  const bytes = Buffer.from(value);
  return Buffer.concat([int(bytes.length), bytes]);
}

function packet(command, ...fields) {
  return Buffer.concat([int(command, 2), ...fields]).toString('hex');
}

// Movement bodies here follow GameCommand.as and DuelController. The archived
// two-account original run ends at SC16, before actual card or Done commands.
function moveResult({ local = '', localFace = '', foe = '', foeFace = '', playerInitiative = true, distance = 2 } = {}) {
  return packet(18, Buffer.from([Number(playerInitiative), distance]), string(local), string(localFace),
    string(foe), string(foeFace), Buffer.from([0, 0, 0, 0]));
}

function gamePeer(t, { beforeSend = () => {}, assertOpen = () => {}, now = () => 750 } = {}) {
  let observer;
  let close;
  const lifetime = new AbortController();
  const writes = [];
  const closed = new Promise(resolve => { close = resolve; });
  const duel = observeMatchDuelPlay({
    closed,
    assertOpen,
    observe(commands, receive) {
      observer = { commands, receive };
      return () => { observer = undefined; };
    },
    send(command, fields) {
      const body = Buffer.from(encodeCommand(command, fields).slice(2, -1)).toString('hex');
      writes.push(body);
      beforeSend(body);
    },
  }, opening, { now, signal: lifetime.signal });
  t.after(() => lifetime.abort());
  return { duel, writes, close, closed, receive(...bodies) {
    for (const hex of bodies) {
      const reply = readReply(Buffer.from(hex, 'hex'));
      if (observer?.commands.includes(reply.command)) observer.receive(reply);
    }
  } };
}

test('per-peer ready emits only CS7 and authentic first draw keeps the other hand anonymous', async t => {
  const host = gamePeer(t);
  const guest = gamePeer(t);
  const snapshots = [];
  host.duel.subscribe(value => snapshots.push(value));
  const readyHost = host.duel.ready({ encounterKey: opening.roomId });
  await assert.rejects(host.duel.ready(), { kind: 'match-duel-play-unavailable' });
  await assert.rejects(host.duel.chooseMove(0), { kind: 'match-duel-play-unavailable' });
  assert.deepEqual(host.writes, ['0007']);
  assert.equal(host.duel.snapshot.phase, 'preparing');
  assert.deepEqual(host.duel.snapshot.hand, []);
  assert.equal(guest.duel.snapshot.phase, 'opening');
  assert.deepEqual(guest.writes, []);
  const readyGuest = guest.duel.ready();
  assert.deepEqual(guest.writes, ['0007']);
  host.receive(...originalDraw.host);
  guest.receive(...originalDraw.guest);
  const [a, b] = await Promise.all([readyHost, readyGuest]);
  assert.deepEqual(a.hand.map(row => row.id), [51, 19, 49, 5, 9, 62]);
  assert.deepEqual(b.hand.map(row => row.id), [47, 14, 12, 21, 44, 262]);
  assert.deepEqual(a.hand.at(-1), { id: 62, event: true, up: true, playable: false });
  assert.deepEqual(a.ready.action, { command: 14, cards: a.hand.slice(0, 5).map(({ id, up }) => ({ id, up })), opponentDrawCount: 5 });
  assert.equal(a.moveStartedAt, 750);
  assert.deepEqual([a.deckSize, a.playerEventDeckSize, a.opponentEventDeckSize, a.opponentHandCount, a.opponentMoveCount], [40, 4, 4, 6, 0]);
  assert.deepEqual([b.deckSize, b.playerEventDeckSize, b.opponentEventDeckSize, b.opponentHandCount], [40, 4, 4, 6]);
  assert.equal(a.result, null);
  assert.deepEqual(snapshots.filter(s => s.phase === 'preparing' && s.draw).map(s => s.draw.steps.map(step => step.command)), [[], [14], [14, 15]]);
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.hand[0]) && Object.isFrozen(a.draw.steps));
});

test('replays the original live Move on both peers with exact writes and mirrored reveals', async t => {
  for (const [role, trace] of Object.entries(originalMove)) {
    const { duel, writes, receive } = gamePeer(t);
    const requests = {
      7: () => duel.ready(),
      8: body => duel.chooseMove(body.readInt8(2)),
      9: body => duel.addMoveCard(body.readInt32BE(2)),
      10: body => duel.removeMoveCard(body.readInt32BE(2)),
      11: () => duel.commitMove(),
    };
    const actions = [];
    for (const line of trace) {
      const [direction, hex] = line.split(' ');
      const body = Buffer.from(hex, 'hex');
      const code = body.readUInt16BE();
      if (direction === 'CS') {
        const action = requests[code](body);
        actions.push(action);
        void action.catch(() => {});
        assert.equal(writes.at(-1), hex);
      } else {
        receive(hex);
        assert.notEqual(duel.snapshot.phase, 'uncertain');
        if (code !== 18) assert.equal(duel.snapshot.result, null);
        if (code === 40) assert.equal(duel.snapshot.publicMoveDistance, 2);
      }
    }
    await Promise.all(actions);
    const host = role === 'host';
    const { hand, moveSubmitted, opponentMoveSubmitted, opponentHandCount, result } = duel.snapshot;
    assert.deepEqual(hand.map(row => row.id), host ? [15, 4, 36, 53, 261] : [2, 21, 48, 9, 61]);
    assert.equal(opponentHandCount, 5);
    assert.ok(moveSubmitted && opponentMoveSubmitted);
    assert.equal(result.playerInitiative, host);
    assert.equal(result.distance, 2);
    assert.deepEqual(result.playerCards, [{ id: host ? 5 : 20, up: true }]);
    assert.deepEqual(result.opponentCards, [{ id: host ? 20 : 5, up: true }]);
  }
});

test('exact move command and acknowledgements reveal foe IDs only after SC17 and SC18', async t => {
  const { duel, writes, receive } = gamePeer(t);
  const ready = duel.ready();
  receive(...originalDraw.host);
  await ready;

  const move = duel.chooseMove(-1, { moveTurn: 1, encounterKey: opening.roomId });
  assert.equal(duel.snapshot.direction, null);
  receive('001e01ff');
  assert.equal((await move).direction, -1);

  const add = duel.addMoveCard(19, { up: false });
  assert.equal(writes.at(-1), '0009000000130100');
  assert.equal(duel.snapshot.hand.length, 6);
  receive(packet(52, int(0, 1), string('14'), int(1), int(3)));
  assert.equal(duel.snapshot.movePoints, null);
  receive('001f000100000000');
  assert.equal(duel.snapshot.opponentMoveCount, 1);
  assert.equal(duel.snapshot.opponentHandCount, 5);
  assert.equal(duel.snapshot.result, null);
  receive('001f010100000013');
  assert.deepEqual((await add).moveTable, [{ id: 19, up: false, event: false, playable: true }]);
  receive(packet(52, int(1, 1), string('19'), int(1), int(2)));
  assert.equal(duel.snapshot.movePoints, 2);
  const remove = duel.removeMoveCard(19);
  assert.equal(writes.at(-1), '000a0000001300');
  receive('0020010000000013', '0020000000000000');
  assert.equal((await remove).hand.at(-1).id, 19);
  assert.equal(duel.snapshot.opponentHandCount, 6);
  assert.equal(duel.snapshot.opponentMoveCount, 0);

  const addAgain = duel.addMoveCard(19);
  assert.equal(writes.at(-1), '0009000000130500');
  receive('001f010500000013', '001f000100000000');
  await addAgain;
  const done = duel.commitMove();
  assert.equal(writes.at(-1), '000b00000000');
  receive('002501');
  assert.equal(duel.snapshot.moveSubmitted, true);
  assert.equal(duel.snapshot.opponentMoveSubmitted, false);
  assert.equal(duel.snapshot.result, null);
  await assert.rejects(duel.commitMove(), { kind: 'match-duel-play-unavailable' });
  receive('002500', '0011');
  assert.equal(duel.snapshot.opponentMoveSubmitted, true);
  assert.equal(duel.snapshot.phase, 'settling');
  assert.equal(duel.snapshot.result, null);
  receive('002f0000', '002f0100', '002903', '002800');
  assert.equal(duel.snapshot.publicMoveDistance, null);
  assert.deepEqual(duel.snapshot.moveHeals, []);
  receive('002801');
  assert.equal(duel.snapshot.publicMoveDistance, 1);
  assert.equal(duel.snapshot.result, null);
  receive(moveResult({ local: '19', localFace: 'false', foe: '14', foeFace: 'true', distance: 1 }));
  const result = await done;
  assert.deepEqual(result.result.opponentCards, [{ id: 14, up: true }]);
  assert.deepEqual(result.result.playerCards, [{ id: 19, up: false }]);
  assert.equal(result.phase, 'moved');
  assert.equal(result.result.distance, 1);
  assert.equal(result.opponentHandCount, 5);
  assert.equal(result.opponentMoveCount, null);
  assert.deepEqual(writes, ['0007', '0008ff', '0009000000130100', '000a0000001300', '0009000000130500', '000b00000000']);
});

test('hand and table rotate only on exact source SC33 and never disclose the opponent face', async t => {
  const { duel, writes, receive } = gamePeer(t);
  const ready = duel.ready();
  receive(...originalDraw.host);
  await ready;

  const inHand = duel.rotateMoveCard(19, { moveTurn: 1 });
  assert.deepEqual(writes, ['0007', '001100000013000100']);
  assert.equal(duel.snapshot.hand[1].up, true);
  receive('00210000010000000000');
  assert.equal(duel.snapshot.hand[1].up, true);
  assert.equal(duel.snapshot.result, null);
  receive('00210100010000001300');
  assert.equal((await inHand).hand[1].up, false);

  const add = duel.addMoveCard(19);
  receive('001f010100000013');
  assert.equal((await add).moveTable[0].up, false);
  const onTable = duel.rotateMoveCard(19);
  assert.equal(writes.at(-1), '001100000013010001');
  receive('00210101000000001301');
  assert.equal((await onTable).moveTable[0].up, true);
  await assert.rejects(duel.rotateMoveCard(62), { kind: 'match-duel-card-unavailable' });
  const mismatch = duel.rotateMoveCard(19);
  receive('00210101000000001301');
  await assert.rejects(mismatch, { kind: 'match-duel-play-uncertain' });
  assert.equal(duel.snapshot.moveTable[0].up, true);
});

test('a source timed closure may settle without either Done receipt', async t => {
  const { duel, receive, writes } = gamePeer(t);
  const started = duel.ready();
  receive(...originalDraw.host);
  await started;
  receive('0011', moveResult({ playerInitiative: false }));
  assert.equal(duel.snapshot.phase, 'moved');
  assert.equal(duel.snapshot.moveSubmitted, false);
  assert.equal(duel.snapshot.opponentMoveSubmitted, false);
  assert.equal(duel.snapshot.result.playerInitiative, false);
  assert.deepEqual(writes, ['0007']);
});

test('source refusals are recoverable while ambiguous late replies cannot change hand', async t => {
  const { duel, receive, writes } = gamePeer(t);
  const started = duel.ready();
  receive(...originalDraw.host);
  await started;
  await assert.rejects(duel.addMoveCard(62), { kind: 'match-duel-card-unavailable' });
  await assert.rejects(duel.chooseMove(3), { kind: 'match-duel-play-unavailable' });
  await assert.rejects(duel.chooseMove(0, { moveTurn: 2 }), { kind: 'match-duel-play-unavailable' });
  assert.deepEqual(writes, ['0007']);

  const direction = duel.chooseMove(0);
  receive('001e0102');
  await assert.rejects(direction, { kind: 'match-duel-direction-rejected' });
  const rejected = duel.addMoveCard(19);
  receive('001f01ff00000000');
  await assert.rejects(rejected, { kind: 'match-duel-card-rejected' });
  assert.equal(duel.snapshot.phase, 'move');

  const action = duel.addMoveCard(19);
  receive('001f010100000005');
  await assert.rejects(action, { kind: 'match-duel-play-uncertain' });
  receive('001f010100000013');
  assert.equal(duel.snapshot.phase, 'uncertain');
  assert.equal(duel.snapshot.hand.length, 6);
  assert.deepEqual(duel.snapshot.moveTable, []);
  await assert.rejects(duel.addMoveCard(19), { kind: 'match-duel-play-unavailable' });
  assert.equal(writes.length, 4);
});

test('view abort stops waiting but leaves the exact transport receipt owned by the duel', async t => {
  const { duel, receive, close, closed } = gamePeer(t);
  const started = duel.ready();
  receive(...originalDraw.host);
  await started;
  const view = new AbortController();
  const transfer = duel.addMoveCard(19, { signal: view.signal });
  view.abort();
  await assert.rejects(transfer, { kind: 'cancelled' });
  await assert.rejects(duel.addMoveCard(19), { kind: 'match-duel-play-unavailable' });
  receive('001f010100000013');
  assert.equal(duel.snapshot.moveTable[0].id, 19);
  const done = duel.commitMove();
  close();
  await closed;
  await assert.rejects(done, { kind: 'match-duel-play-uncertain' });
  assert.equal(duel.snapshot.result, null);
});

test('wrong ordering, false Game shapes, and unsupported physical effects fail closed', async t => {
  const cases = [originalDraw.host.slice(1), ['000d02'], ['000d01', '000e00000000000000007f'],
    [...originalDraw.host, moveResult()], [...originalDraw.host, '001f000100000013'],
    [...originalDraw.host, '0036000000003e']];
  for (const wrong of cases) {
    const { duel, receive } = gamePeer(t);
    const started = duel.ready();
    receive(...wrong);
    await started.catch(() => {});
    assert.equal(duel.snapshot.phase, 'uncertain');
    assert.equal(duel.snapshot.result, null);
    assert.equal(duel.snapshot.opponentHandCount, null);
    assert.ok(duel.snapshot.deckSize >= 0);
  }
});

test('a missing receipt or the original input deadline cannot dispatch another move', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let time = 2_000;
  const missing = gamePeer(t, { now: () => time });
  const expired = gamePeer(t, { now: () => time });
  const starting = [missing.duel.ready(), expired.duel.ready()];
  missing.receive(...originalDraw.host);
  expired.receive(...originalDraw.host);
  await Promise.all(starting);

  const pending = missing.duel.chooseMove(0);
  const error = assert.rejects(pending, { kind: 'match-duel-play-uncertain' });
  t.mock.timers.tick(7_000);
  await error;
  missing.receive('001e0100');
  assert.equal(missing.duel.snapshot.direction, null);
  await assert.rejects(missing.duel.chooseMove(0), { kind: 'match-duel-play-unavailable' });
  assert.deepEqual(missing.writes, ['0007', '000800']);

  time += 120_000;
  await assert.rejects(expired.duel.commitMove(), { kind: 'match-duel-play-unavailable' });
  expired.receive('0011', moveResult());
  assert.equal(expired.duel.snapshot.phase, 'moved');
  assert.deepEqual(expired.writes, ['0007']);
});

test('a failed socket preflight sends nothing and an ambiguous send cannot be retried', async t => {
  let available = false;
  const { duel, writes } = gamePeer(t, { assertOpen() {
    if (!available) throw new Error('Socket has not opened.');
  }, beforeSend() { throw new Error('Transport did not return normally.'); } });
  await assert.rejects(duel.ready(), { kind: 'match-duel-play-unavailable' });
  assert.equal(duel.snapshot.phase, 'opening');
  assert.equal(duel.snapshot.operation, null);
  assert.deepEqual(writes, []);
  available = true;
  await assert.rejects(duel.ready(), { kind: 'match-duel-play-uncertain' });
  assert.equal(duel.snapshot.phase, 'uncertain');
  await assert.rejects(duel.ready(), { kind: 'match-duel-play-unavailable' });
  assert.deepEqual(writes, ['0007']);
});
