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
const fullAPRefresh = [potionEnergy, '002a03', '001700000000', '001800000001'];
const prizeGrants = ['001b0000000600000004', '001b0000000700000004'];
const prize = '002700000000040204000000b501000000000702';
const noTicket = '002200000046';
const paidCoins = '001d00000036313936312c313936302c313935392c313935382c313935372c313935362c313935352c313935342c313935332c313935322c31393632';
const coinInventory = Array.from({ length: 11 }, (_, i) => ({ inventoryId: 1952 + i, cardId: i < 10 ? 10001 : 10004 }));
const shopOffers = '3,1,1000,10,0,0,1,0,0,1,69,5000,0,0,0,0,0,0';
const shirtPurchase = { partId: 69, unitPrice: 5000 };
// Original Ruby CS23/44/29/25 and duplicate SC34 from the clothing purchase fixture.
const shirtCommand = '00170000000000000045';
const shirtGrant = '002c0000000900000045';
const emptyCoinDebit = '001d00000000';
const shirtWallet = '0019000003e8';
const duplicatePart = '002200000016';

function shopQuote(offers = shopOffers) {
  const csv = Buffer.from(offers);
  const header = Buffer.alloc(10);
  header.writeUInt16BE(32);
  header.writeUInt32BE(csv.length, 6);
  return readReply(Buffer.concat([header, csv]));
}

function authenticatedLobby({ tickets = true, gems = 2000, parts = [], holdQuote = false, energy = 4 } = {}) {
  let publish;
  let observer;
  let releaseQuote;
  const writes = [];
  const socket = {
    send(command, args) {
      writes.push(Buffer.from(encodeCommand(command, args).subarray(2, -1)).toString('hex'));
    },
    async ask(command, args, replies, { signal }) {
      assert.equal(command, 19);
      assert.deepEqual(replies, [32]);
      this.send(command, args);
      if (!holdQuote) return shopQuote();
      return new Promise((resolve, reject) => {
        const cancel = () => reject(signal.reason);
        signal.addEventListener('abort', cancel, { once: true });
        releaseQuote = offers => {
          signal.removeEventListener('abort', cancel);
          resolve(shopQuote(offers));
        };
      });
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
    avatar: { id: 2, energy, energyMax: 5, gems, questDecks: [] },
    avatarPartInventory: { rows: parts, receivedAt: 0 },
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
    quote(offers) {
      assert.equal(typeof releaseQuote, 'function');
      releaseQuote(offers);
      releaseQuote = undefined;
    },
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

test('full-AP potion waits for its own complete refresh after an earlier batch', async t => {
  const { session, writes, owned, feed } = authenticatedLobby({ energy: 5 });
  t.after(() => session.close());
  assert.equal(session.refreshLobbyAvatar(), true);
  let settled = false;
  const use = assert.rejects(session.useLobbyAvatarItem(18), { kind: 'lobby-item-full-ap' })
    .then(() => { settled = true; });
  assert.deepEqual(writes, ['0011', '001200000012', '0011']);
  feed(...fullAPRefresh, ...fullAPRefresh.slice(0, -1));
  await tick();
  assert.equal(settled, false);
  feed(fullAPRefresh.at(-1));
  await use;
  assert.deepEqual(owned(), [3, 18, 24]);
  assert.equal(session.canUseLobbyAvatarItem(18), true);
});

test('a physical SC28 confirms consumption even when the potion started at a known cap', async t => {
  const { session, writes, owned, feed } = authenticatedLobby({ energy: 5 });
  t.after(() => session.close());
  const use = session.useLobbyAvatarItem(18);
  assert.deepEqual(writes, ['001200000012', '0011']);
  feed(potionEnergy, potion, ...fullAPRefresh);
  assert.deepEqual(await use, { inventoryId: 18, itemId: 3 });
  assert.deepEqual(owned(), [3, 24]);
});

test('an incomplete full-AP refresh remains uncertain after timeout or a late tail', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session, owned, feed } = authenticatedLobby({ energy: 5 });
  t.after(() => session.close());
  const use = assert.rejects(session.useLobbyAvatarItem(18), { kind: 'lobby-item-uncertain' });
  feed(...fullAPRefresh.slice(0, -1));
  t.mock.timers.tick(8000);
  await use;
  feed(fullAPRefresh.at(-1));
  assert.deepEqual(owned(), [3, 18, 24]);
  assert.equal(session.canUseLobbyAvatarItem(18), false);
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

test('clothing purchase waits for the original quote, physical grant, coin receipt and wallet', async t => {
  const starter = Object.freeze({ inventoryId: 3, partId: 2, remainingSeconds: 0, used: 1, receivedAt: 0 });
  const { session, writes, quote, feed } = authenticatedLobby({ gems: 6000, parts: [starter], holdQuote: true });
  t.after(() => session.close());
  const snapshots = [];
  session.subscribeAvatarParts(({ rows }) => snapshots.push(rows));
  const buy = session.buyLobbyShopPart(shirtPurchase);
  let settled = false;
  void buy.then(() => { settled = true; }, () => {});
  assert.deepEqual(writes, ['001300000000']);
  assert.deepEqual(session.readAvatarParts().rows, [starter]);
  assert.equal(session.initialData.avatar.gems, 6000);
  quote();
  await tick();
  assert.deepEqual(writes, ['001300000000', shirtCommand]);
  feed(shirtGrant);
  await tick();
  assert.equal(snapshots.length, 2);
  assert.deepEqual(snapshots.at(-1).map(({ inventoryId, partId, used }) => [inventoryId, partId, used]),
    [[3, 2, 1], [9, 69, 0]]);
  assert.equal(settled, false);
  feed(emptyCoinDebit);
  await tick();
  assert.equal(session.getLobbyShopPurchaseState(), 'pending');
  assert.equal(session.initialData.avatar.gems, 6000);
  assert.equal(settled, false);
  feed(shirtWallet);
  assert.deepEqual(await buy, { partId: 69, quantity: 1, inventoryIds: [9], gems: 1000 });
  assert.equal(session.initialData.avatar.gems, 1000);
  assert.deepEqual(session.initialData.deckCollection.binder, coinInventory);

  const duplicate = assert.rejects(session.buyLobbyShopPart(shirtPurchase), { kind: 'lobby-shop-rejected', code: 22 });
  quote();
  await tick();
  assert.equal(writes.at(-1), shirtCommand);
  feed(duplicatePart);
  await duplicate;
  assert.equal(session.getLobbyShopPurchaseState(), 'idle');
  assert.equal(session.readAvatarParts().rows.length, 2);
  assert.equal(session.initialData.avatar.gems, 1000);
});

test('clothing quote mismatch and cancellation stop before CS23', async t => {
  const { session, writes, quote } = authenticatedLobby({ gems: 6000, holdQuote: true });
  t.after(() => session.close());
  const wrongQuote = assert.rejects(session.buyLobbyShopPart(shirtPurchase), { kind: 'lobby-shop-unavailable' });
  quote('1,69,6000,0,0,0,0,0,0');
  await wrongQuote;
  const view = new AbortController();
  const cancelled = assert.rejects(session.buyLobbyShopPart(shirtPurchase, { signal: view.signal }), { kind: 'cancelled' });
  view.abort();
  quote();
  await cancelled;
  await assert.rejects(session.buyLobbyShopPart({ ...shirtPurchase, quantity: 2 }), { kind: 'lobby-shop-unavailable' });
  assert.deepEqual(writes, ['001300000000', '001300000000']);
  assert.deepEqual(session.readAvatarParts().rows, []);
});

test('clothing cannot settle with contradictory part or wallet receipts', async t => {
  const contradictions = [
    { replies: ['002c0000000900000046', emptyCoinDebit, shirtWallet], partCount: 1 },
    { replies: [shirtGrant, shirtGrant, emptyCoinDebit, shirtWallet], partCount: 1 },
    { replies: [shirtGrant, '00320000000900', emptyCoinDebit, shirtWallet], partCount: 0 },
    { replies: [shirtGrant, emptyCoinDebit, '001900000190'], partCount: 1 },
  ];
  for (const { replies, partCount } of contradictions) {
    const { session, writes, feed } = authenticatedLobby({ gems: 6000 });
    t.after(() => session.close());
    const buy = assert.rejects(session.buyLobbyShopPart(shirtPurchase), { kind: 'lobby-shop-uncertain' });
    await tick();
    feed(...replies);
    await buy;
    await assert.rejects(session.buyLobbyShopPart(shirtPurchase), { kind: 'lobby-shop-uncertain' });
    assert.deepEqual(writes, ['001300000000', shirtCommand]);
    assert.equal(session.readAvatarParts().rows.length, partCount);
  }
});
