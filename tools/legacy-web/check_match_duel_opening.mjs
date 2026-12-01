import assert from 'node:assert/strict';
import test from 'node:test';
import { observeMatchDuelOpening } from '../../web-client/match-duel-data.js';
import { encodeCommand, readReply } from '../../web-client/wire.js';

const host = Object.freeze({ roomId: 'a1b2c3d4e50', role: 'host', stage: 1, rule: 0, playerId: 31 });
const guest = Object.freeze({ ...host, role: 'guest', playerId: 55 });

function number(value, width = 4) {
  const bytes = Buffer.alloc(width);
  bytes.writeIntBE(value, 0, width);
  return bytes;
}

function string(value) {
  const bytes = Buffer.from(value);
  return Buffer.concat([number(bytes.length), bytes]);
}

function session({ foe = guest.playerId, ownCards = '21', foeCards = '1', dialogue = '', dialogueId = 0 } = {}) {
  return [7, number(foe), string('館舍驗收'), string(ownCards), string(foeCards), string(dialogue), number(dialogueId)];
}

function peer(args) {
  let observer;
  let close;
  const closed = new Promise((resolve) => { close = resolve; });
  const writes = [];
  const opening = observeMatchDuelOpening({
    closed,
    observe(commands, receive) {
      observer = { commands, receive };
      return () => { observer = undefined; };
    },
    send(command, fields) {
      writes.push(Buffer.from(encodeCommand(command, fields).slice(2, -1)).toString('hex'));
    },
  }, args);
  return { writes, opening, close, async settled() { await closed; }, receive(command, ...fields) {
    if (observer?.commands.includes(command)) observer.receive(readReply(Buffer.concat([number(command, 2), ...fields])));
  } };
}

test('host starts one Game only after confirmation of the expected Match boundary', () => {
  const { opening, writes, receive } = peer();
  assert.equal(opening.confirm(host), false);
  assert.equal(opening.expect(host), true);
  assert.equal(opening.confirm({ ...host, stage: 2 }), false);
  receive(...session());
  assert.equal(opening.read(), null);
  assert.deepEqual(writes, []);
  assert.equal(opening.confirm(host), true);
  assert.equal(opening.confirm(host), true);
  assert.deepEqual(writes, ['0004000b6131623263336434653530']);
  receive(...session({ dialogue: '準備戰鬥', dialogueId: 21 }));
  receive(6, string('0:館舍驗收'));
  assert.equal(opening.read(), null);
  receive(10, Buffer.from([60, 1, 2, 2, 0]));
  assert.deepEqual(opening.read(), {
    messages: [{ command: 6, value: '0:館舍驗收' }],
    roomId: host.roomId, role: 'host', stage: 1, rule: 0, opponentPlayerId: guest.playerId, opponentName: '館舍驗收',
    playerCardIds: [21], opponentCardIds: [1], startDialogue: '準備戰鬥', startDialogueId: 21,
    deckSize: 60, playerEventDeckSize: 1, opponentEventDeckSize: 2, distance: 2, multi: false,
  });
  assert.ok(Object.isFrozen(opening.read()) && Object.isFrozen(opening.read().opponentCardIds));
  assert.deepEqual(writes, ['0004000b6131623263336434653530']);
});

test('guest buffers the Game pair before Match SC6, preserving foe masks and writing nothing', () => {
  const { opening, writes, receive } = peer();
  const ruleThree = { ...guest, rule: 1 };
  const received = [];
  opening.subscribe(value => received.push(value));
  assert.equal(opening.expect(ruleThree), true);
  receive(...session({ foe: host.playerId, ownCards: '1,21,31', foeCards: '31,0,0' }));
  receive(10, Buffer.from([60, 0, 0, 3, 1]));
  assert.equal(opening.read(), null);
  assert.equal(opening.cancel(guest.roomId), false);
  assert.equal(opening.confirm(guest), false);
  assert.deepEqual(received, []);
  assert.equal(opening.confirm(ruleThree), true);
  assert.deepEqual(received, [opening.read()]);
  assert.deepEqual(opening.read().playerCardIds, [1, 21, 31]);
  assert.deepEqual(opening.read().opponentCardIds, [31, 0, 0]);
  opening.subscribe(value => received.push(value));
  assert.deepEqual(received, [opening.read(), opening.read()]);
  assert.deepEqual(writes, []);
});

test('an exact SC4(55) before the host roster is a definite Game start rejection', () => {
  const { opening, writes, receive } = peer();
  opening.expect(host);
  opening.confirm(host);
  receive(4, number(55));
  assert.equal(opening.read(), null);
  assert.deepEqual(opening.readFailure(), { kind: 'match-duel-rejected', errorCode: 55 });
  const failures = [];
  opening.subscribe(() => assert.fail(), { onFailure: value => failures.push(value) });
  assert.deepEqual(failures, [opening.readFailure()]);
  assert.equal(opening.confirm(host), false);
  assert.equal(writes.length, 1);
});

test('start ordering, masks, actor correlation, and raw schema are checked', () => {
  const one = Buffer.from([60, 0, 0, 2, 0]);
  const cases = [
    [[10, one]],
    [session({ foe: host.playerId })],
    [session(), session()],
    [session(), [9, one.subarray(0, 4)]],
    [session(), [10, Buffer.concat([one, Buffer.from([0])])]],
    [session(), [4, number(55)]],
    [session({ ownCards: '1,21,31', foeCards: '31,21,0' })],
    [session({ ownCards: '1,21,31', foeCards: '31,0,0' }), [10, one]],
  ];
  for (const [index, packets] of cases.entries()) {
    const { opening, receive } = peer();
    const boundary = { ...host, rule: index >= 6 ? 1 : 0 };
    opening.expect(boundary);
    opening.confirm(boundary);
    for (const packet of packets) receive(...packet);
    assert.deepEqual(opening.readFailure(), { kind: 'match-duel-unavailable', errorCode: null });
    assert.equal(opening.read(), null);
  }
});

test('unarmed and cancelled intents cannot authorize stale Game pushes', async () => {
  const scope = new AbortController();
  const { opening, close, receive, settled, writes } = peer({ signal: scope.signal });
  receive(...session());
  assert.equal(opening.expect(guest), true);
  assert.equal(opening.cancel(guest.roomId), true);
  receive(10, Buffer.from([60, 0, 0, 2, 0]));
  assert.equal(opening.confirm(guest), false);
  scope.abort();
  close();
  await settled();
  assert.equal(opening.expect(guest), false);
  assert.equal(opening.readFailure(), null);
  assert.deepEqual(writes, []);
});

test('a closed Game socket leaves an authorized pending opening unavailable', async () => {
  const { opening, close, settled } = peer();
  opening.expect(guest);
  opening.confirm(guest);
  close();
  await settled();
  assert.deepEqual(opening.readFailure(), { kind: 'match-duel-unavailable', errorCode: null });
});
