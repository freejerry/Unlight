import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createAchievementRecords } from '../../web-client/achievement-data.js';
import { encodeCommand, readReply } from '../../web-client/wire.js';

// Exercise the real post-authenticated session and decoder without adding a production test export.
const sessionSource = new URL('../../web-client/session.js', import.meta.url);
const scratch = await mkdtemp(join(tmpdir(), 'unlight-commerce-race-'));
const { activeSession, observeLobbyAvatar } = await (async () => {
  try {
    const code = (await readFile(sessionSource, 'utf8')).replace(
      /from '(\.\/[^']+\.js)'/g, (_, path) => `from '${new URL(path, sessionSource)}'`,
    );
    const file = join(scratch, 'session.mjs');
    await writeFile(file, code + '\nexport { activeSession, observeLobbyAvatar };\n');
    return await import(pathToFileURL(file));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
})();

// Bronze and paid-weapon replies from the original Ruby model, potion fields from the original Lobby trace.
const ticket = '001c00000003';
const potion = '001c00000012';
const potionEnergy = '00110000000500000000';
const prizeGrants = ['001b0000000600000004', '001b0000000700000004'];
const prize = '002700000000040204000000b501000000000702';
const noTicket = '002200000046';
const paidCoins = '001d00000036313936312c313936302c313935392c313935382c313935372c313935362c313935352c313935342c313935332c313935322c31393632';
const coinInventory = Array.from({ length: 11 }, (_, i) => ({ inventoryId: 1952 + i, cardId: i < 10 ? 10001 : 10004 }));

function authenticatedLobby({ tickets = true } = {}) {
  let publish;
  let observer;
  const writes = [];
  const socket = {
    send(command, args) {
      writes.push(Buffer.from(encodeCommand(command, args).subarray(2, -1)).toString('hex'));
    },
    async ask(command, args, replies) {
      assert.equal(command, 19);
      assert.deepEqual(replies, [32]);
      this.send(command, args);
      const quote = Buffer.from('3,1,1000,10,0,0,1,0,0');
      const header = Buffer.alloc(10);
      header.writeUInt16BE(32);
      header.writeUInt32BE(quote.length, 6);
      return readReply(Buffer.concat([header, quote]));
    },
    observe(commands, receive, accepts) {
      assert.equal(observer, undefined, 'The overlapping potion must not replace the draw observer');
      observer = { commands, receive, accepts };
      return () => { observer = undefined; };
    },
    assertOpen() {},
    closed: new Promise(() => {}),
    async close() {},
  };
  const session = activeSession(socket, [
    { socket, port: 12002, verified: true },
    { socket, port: 12003, verified: true },
  ], 2, new Uint8Array(32), {
    avatar: { id: 2, energy: 4, gems: 2000, questDecks: [] },
    deckCollection: { binder: coinInventory, deck: { cards: [] } },
    questData: { rows: [] },
    avatarItemInventory: [
      ...(tickets ? [{ inventoryId: 3, itemId: 9, state: 0 }] : []),
      { inventoryId: 18, itemId: 3, state: 0 },
      { inventoryId: 24, itemId: 2, state: 0 },
    ],
  }, listener => { publish = listener; }, true, [], createAchievementRecords());
  return {
    session,
    writes,
    owned: () => session.readAvatarItems().rows.map(row => row.inventoryId),
    feed(...packets) {
      for (const hex of packets) {
        const body = Buffer.from(hex, 'hex');
        const reply = readReply(body);
        if (observer?.commands.includes(reply.command) && observer.accepts(readReply(body))) observer.receive(reply);
        else observeLobbyAvatar(reply, publish);
      }
    },
  };
}

test('a physical AP potion can settle while the original Darkroom award is held', async t => {
  const { session, writes, owned, feed } = authenticatedLobby();
  t.after(() => session.close());
  const draw = session.drawLobbyDarkroom(0);
  feed(ticket, ...prizeGrants);
  assert.deepEqual(owned(), [18, 24, 6, 7]);
  const view = new AbortController();
  const use = session.useLobbyAvatarItem(18, { signal: view.signal });
  assert.deepEqual(writes, ['001e00', '001200000012']);
  view.abort(); // A dispatched use survives navigation until its actual reply.
  feed(potionEnergy, potion);
  assert.deepEqual(await use, { inventoryId: 18, itemId: 3 });
  assert.equal(session.initialData.avatar.energy, 5);
  assert.equal(session.getLobbyDarkroomDrawState(), 'pending');
  feed(prize);
  assert.deepEqual(await draw, {
    tier: 0, ticketInventoryIds: [3], award: { kind: 0, id: 4, count: 2 },
    decoys: [{ kind: 4, id: 181, count: 1 }, { kind: 0, id: 7, count: 2 }], inventoryIds: [6, 7],
  });
  assert.deepEqual(owned(), [24, 6, 7]);
  assert.deepEqual(session.initialData.deckCollection.binder, coinInventory);
  assert.equal(session.initialData.avatar.gems, 2000);
});

test('the held potion retains the mutation lease when the draw settles first', async t => {
  const { session, writes, owned, feed } = authenticatedLobby();
  t.after(() => session.close());
  const draw = session.drawLobbyDarkroom(0);
  const use = session.useLobbyAvatarItem(18);
  feed(ticket, ...prizeGrants, prize);
  await draw;
  assert.deepEqual(owned(), [18, 24, 6, 7]);
  await assert.rejects(session.drawLobbyDarkroom(0), { kind: 'busy' });
  await assert.rejects(session.openQuestScene(), { kind: 'busy' });
  await assert.rejects(session.useLobbyAvatarItem(24), { kind: 'busy' });
  assert.equal(writes.length, 2);
  feed(potionEnergy, potion);
  await use;
  const shortage = session.drawLobbyDarkroom(0);
  feed(noTicket);
  await assert.rejects(shortage, { kind: 'lobby-darkroom-rejected', code: 70 });
  assert.deepEqual(writes, ['001e00', '001200000012', '001e00']);
});

test('authentic insufficient tickets stay a definitive rejection alongside a potion', async t => {
  const { session, owned, feed } = authenticatedLobby({ tickets: false });
  t.after(() => session.close());
  const rejectedDraw = assert.rejects(session.drawLobbyDarkroom(0), { kind: 'lobby-darkroom-rejected', code: 70 });
  const use = session.useLobbyAvatarItem(18);
  feed(potionEnergy, potion, noTicket);
  assert.deepEqual(await use, { inventoryId: 18, itemId: 3 });
  await rejectedDraw;
  assert.equal(session.getLobbyDarkroomDrawState(), 'idle');
  assert.deepEqual(owned(), [24]);
});

for (const [label, invalid] of [
  ['unknown ID', '001c000003e7'],
  ['different owned potion', '001c00000018'],
  ['repeated ticket', ticket],
  ['repeated potion', potion],
]) {
  test(`Darkroom fails closed on ${label}`, async t => {
    const { session, owned, feed, writes } = authenticatedLobby();
    t.after(() => session.close());
    const result = assert.rejects(session.drawLobbyDarkroom(0), { kind: 'lobby-darkroom-uncertain' });
    const use = session.useLobbyAvatarItem(18);
    feed(ticket, ...prizeGrants);
    if (invalid === potion) {
      feed(potionEnergy, potion, invalid);
    } else {
      feed(invalid);
      await tick();
      assert.ok(owned().includes(18), 'Unrelated SC28 cannot consume or confirm the selected potion');
      assert.equal(session.initialData.avatar.energy, 4);
      feed(potionEnergy, potion);
    }
    feed(prize);
    assert.deepEqual(await use, { inventoryId: 18, itemId: 3 });
    await result;
    await assert.rejects(session.drawLobbyDarkroom(0), { kind: 'lobby-darkroom-uncertain' });
    assert.equal(writes.length, 2);
    assert.ok(!owned().includes(3) && !owned().includes(18));
    assert.deepEqual(session.initialData.deckCollection.binder, coinInventory);
  });
}

test('a Shop purchase retains its original exclusive lease and physical coin debits', async t => {
  const { session, writes, owned, feed } = authenticatedLobby();
  t.after(() => session.close());
  const purchase = session.buyLobbyShopWeaponCard({ cardId: 1, quantity: 1, unitPrice: 1000, coins: [10, 0, 0, 1, 0, 0] });
  await tick();
  await assert.rejects(session.useLobbyAvatarItem(18), { kind: 'busy' });
  assert.deepEqual(writes, ['001300000000', '001500000000000000010000000100000001']);
  feed('001e00003bca0000000000000001', paidCoins, '0019000003e8');
  assert.equal((await purchase).coinInventoryIds.length, 11);
  assert.deepEqual(session.initialData.deckCollection.binder, []);
  assert.deepEqual(owned(), [3, 18, 24]);
});

test('session shutdown cancels both unresolved receipt waiters', async () => {
  const { session, writes } = authenticatedLobby();
  const draw = assert.rejects(session.drawLobbyDarkroom(0), { kind: 'lobby-darkroom-uncertain' });
  const use = assert.rejects(session.useLobbyAvatarItem(18), { kind: 'lobby-item-uncertain' });
  await session.close();
  await Promise.all([draw, use]);
  assert.deepEqual(writes, ['001e00', '001200000012']);
});
