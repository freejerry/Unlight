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

function lobbyNotices(body) {
  const text = Buffer.from(body);
  const header = Buffer.alloc(6);
  header.writeUInt16BE(54);
  header.writeUInt32BE(text.length, 2);
  return Buffer.concat([header, text]).toString('hex');
}

function authenticatedLobby({
  tickets = true, gems = 2000, parts = [], holdQuote = false, energy = 4, energyMax = 5, binder = coinInventory, items, holdPong,
} = {}) {
  let publish;
  let observer;
  let releaseQuote;
  let releasePong;
  const writes = [];
  const socket = {
    send(command, args) {
      writes.push(Buffer.from(encodeCommand(command, args).subarray(2, -1)).toString('hex'));
    },
    async ask(command, args, replies, { signal, onSend, onReply }) {
      if (holdPong && command === 3) {
        assert.deepEqual(replies, [35]);
        assert.equal(releasePong, undefined);
        this.send(command, args);
        onSend();
        return new Promise((resolve, reject) => {
          const cancel = () => {
            releasePong = undefined;
            reject(signal.reason);
          };
          signal.addEventListener('abort', cancel, { once: true });
          releasePong = () => {
            signal.removeEventListener('abort', cancel);
            const reply = readReply(Buffer.from('0023', 'hex'));
            onReply?.(reply);
            resolve(reply);
          };
        });
      }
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
    avatar: { id: 2, energy, energyMax, gems, questDecks: [] },
    avatarPartInventory: { rows: parts, receivedAt: 0 },
    deckCollection: { binder, deck: { cards: [] } },
    slotInventory: [],
    questData: { rows: [] },
    avatarItemInventory: items ?? [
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
    pong() {
      assert.equal(typeof releasePong, 'function');
      const release = releasePong;
      releasePong = undefined;
      release();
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

const firstReward = { index: 0, itemId: 51 };

function stockSelectable(t, body = '26:2') {
  const connection = authenticatedLobby({ binder: [], holdPong: true });
  const offers = [];
  connection.session.subscribeLobbyAchievementEvents(event => {
    if (event.kind === 'selectable-achievement') offers.push(event);
  });
  connection.feed(lobbyNotices(body));
  t.after(() => connection.session.close());
  assert.ok(offers[0]);
  return { ...connection, offer: offers[0] };
}

test('stock selectable reward rechecks the notice and confirms a physical SC31 at the final Pong', async t => {
  const { session, offer, writes, feed, pong } = stockSelectable(t);
  const claim = session.claimLobbyAchievementReward(offer, firstReward);
  assert.deepEqual(writes, ['002301', '0003']);
  feed(lobbyNotices('26:2'), '001f0000000800000033');
  pong();
  await tick();
  assert.deepEqual(writes, ['002301', '0003', '00330003322c30', '0003']);
  feed('001f0000000900000033');
  assert.equal(session.getLobbyAchievementRewardState(offer), 'claiming');
  assert.deepEqual(session.initialData.deckCollection.binder, [{ inventoryId: 8, cardId: 51 }]);
  pong();
  assert.deepEqual(await claim, { achievementId: 2, selectionIndex: 0, grants: [{ inventoryId: 9, cardId: 51 }] });
  assert.deepEqual(session.initialData.deckCollection.binder, [{ inventoryId: 8, cardId: 51 }, { inventoryId: 9, cardId: 51 }]);
  await assert.rejects(session.claimLobbyAchievementReward(offer, firstReward), { kind: 'lobby-reward-unavailable' });
  assert.equal(writes.length, 4);
});

test('stock selectable reward preserves concurrent and duplicate pending notices', async t => {
  for (const body of ['26:2|26:691', '26:2|26:2', '26:2|26:bad']) {
    const { session, offer, writes } = stockSelectable(t, body);
    assert.equal(session.getLobbyAchievementRewardState(offer), 'unavailable');
    await assert.rejects(session.claimLobbyAchievementReward(offer, firstReward), { kind: 'lobby-reward-unavailable' });
    assert.deepEqual(writes, []);
  }
  const { session, offer, writes, feed, pong } = stockSelectable(t);
  const claim = session.claimLobbyAchievementReward(offer, firstReward);
  feed(lobbyNotices('26:2|26:691'));
  pong();
  await assert.rejects(claim, { kind: 'lobby-reward-unavailable' });
  assert.deepEqual(writes, ['002301', '0003']);
});

test('stock selectable reward sends nothing when its refreshed notice is absent', async t => {
  const { session, offer, writes, pong } = stockSelectable(t);
  const claim = session.claimLobbyAchievementReward(offer, firstReward);
  pong();
  await assert.rejects(claim, { kind: 'lobby-reward-unavailable' });
  assert.equal(session.getLobbyAchievementRewardState(offer), 'unavailable');
  assert.deepEqual(writes, ['002301', '0003']);
});

test('stock selectable reward cannot count a same-chunk late SC31 or resend without proof', async t => {
  const { session, offer, writes, feed, pong } = stockSelectable(t);
  const claim = session.claimLobbyAchievementReward(offer, firstReward);
  feed(lobbyNotices('26:2'));
  pong();
  await tick();
  pong();
  feed('001f0000000900000033');
  await assert.rejects(claim, { kind: 'lobby-reward-uncertain' });
  await assert.rejects(session.claimLobbyAchievementReward(offer, firstReward), { kind: 'lobby-reward-uncertain' });
  assert.equal(writes.length, 4);
});

test('a physical AP potion can settle while the original Darkroom award is held', async t => {
  const { session, writes, owned, feed } = authenticatedLobby();
  t.after(() => session.close());
  const draw = session.drawLobbyDarkroom(0);
  feed(ticket, ...prizeGrants);
  assert.deepEqual(owned(), [24, 18, 6, 7]);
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
  assert.deepEqual(owned(), [24, 18, 6, 7]);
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
  assert.deepEqual(owned(), [24, 18, 3]);
  assert.equal(session.canUseLobbyAvatarItem(18), true);
});

test('a physical SC28 confirms consumption even when the potion started at a known cap', async t => {
  const { session, writes, owned, feed } = authenticatedLobby({ energy: 5 });
  t.after(() => session.close());
  const use = session.useLobbyAvatarItem(18);
  assert.deepEqual(writes, ['001200000012', '0011']);
  feed(potionEnergy, potion, ...fullAPRefresh);
  assert.deepEqual(await use, { inventoryId: 18, itemId: 3 });
  assert.deepEqual(owned(), [24, 3]);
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
  assert.deepEqual(owned(), [24, 18, 3]);
  assert.equal(session.canUseLobbyAvatarItem(18), false);
});

test('original Fairy and Ancient Potions restore three or ten AP, clamp, and preserve stock on full AP', async t => {
  // Live Flash item order and AP replies from the isolated AP 2/16 account.
  const rows = [[3, 9], [4, 1], [5, 1], [6, 2], [7, 2], [8, 2], [9, 3], [10, 3]];
  const { session, writes, owned, feed } = authenticatedLobby({ energy: 2, energyMax: 16,
    items: rows.map(([inventoryId, itemId]) => ({ inventoryId, itemId, state: 0 })) });
  t.after(() => session.close());
  const refreshTail = ['002a03', '001700000000', '001800000001']; // Original Ruby CS17 refresh tail.
  assert.equal(session.refreshLobbyAvatar(), true);
  feed('001100000002000006fa', '001100000002000006fb', ...refreshTail);
  const expectedWrites = ['0011'];
  // Avatar.itemsInitialize sorts the physical list by item id (unstable sortOn).
  let remaining = owned();
  assert.deepEqual(remaining.map(id => rows.find(([inventoryId]) => inventoryId === id)[1]), [1, 1, 2, 2, 2, 3, 3, 9]);
  const successes = [
    [5, 1, 5, 1752, '001200000005', '001100000005000006d8', '001c00000005'],
    [7, 2, 15, 1744, '001200000007', '00110000000f000006d0', '001c00000007'],
    [6, 2, 16, 0, '001200000006', '00110000001000000000', '001c00000006'],
  ];
  for (const [inventoryId, itemId, energy, seconds, command, ap, receipt] of successes) {
    let settled = false;
    const stock = session.readAvatarItems();
    assert.equal(session.canUseLobbyAvatarItem(inventoryId), true);
    const use = session.useLobbyAvatarItem(inventoryId).then(result => { settled = true; return result; });
    expectedWrites.push(command);
    assert.deepEqual(writes, expectedWrites);
    feed(ap);
    await tick();
    assert.equal(settled, false);
    assert.equal(session.readAvatarItems(), stock);
    const avatar = session.initialData.avatar;
    assert.deepEqual([avatar.energy, avatar.energyMax, avatar.energyRemainingSeconds], [energy, 16, seconds]);
    await assert.rejects(session.useLobbyAvatarItem(inventoryId), { kind: 'busy' });
    feed(receipt);
    assert.deepEqual(await use, { inventoryId, itemId });
    remaining = remaining.filter(id => id !== inventoryId);
    assert.deepEqual(owned(), remaining);
    assert.equal(session.canUseLobbyAvatarItem(inventoryId), false);
  }

  for (const [inventoryId, command] of [[4, '001200000004'], [8, '001200000008']]) {
    let settled = false;
    const stock = session.readAvatarItems();
    const use = assert.rejects(session.useLobbyAvatarItem(inventoryId), { kind: 'lobby-item-full-ap' })
      .then(() => { settled = true; });
    expectedWrites.push(command, '0011');
    assert.deepEqual(writes, expectedWrites);
    // CS18 itself is silent. Keep the physical row usable until the ordered CS17 batch finishes.
    feed('00110000001000000000', ...refreshTail.slice(0, -1));
    await tick();
    assert.equal(settled, false);
    feed(refreshTail.at(-1));
    await use;
    assert.equal(session.readAvatarItems(), stock);
    assert.equal(session.canUseLobbyAvatarItem(inventoryId), true);
  }
  assert.deepEqual(owned(), remaining);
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
  assert.deepEqual(owned(), [24, 18, 3]);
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

// The five offers and their exchange bodies were captured from the original Lobby Ruby controller.
const premiumPurchases = [
  {
    method: 'buyLobbyShopItem', key: 'itemId', id: 38, articleKind: 0, cost: 1,
    command: '0014000000000000002600000001', inventoryId: 4, coinInventoryIds: [1952],
    grants: ['001b0000000400000026'], debit: '001d0000000431393532',
  },
  {
    method: 'buyLobbyShopPart', key: 'partId', id: 269, articleKind: 1, cost: 2,
    command: '0017000000000000010d', inventoryId: 9, coinInventoryIds: [1954, 1953],
    grants: ['002c000000090000010d'], debit: '001d00000009313935342c31393533',
  },
  {
    method: 'buyLobbyShopCharacterCard', key: 'cardId', id: 301, articleKind: 4, cost: 10,
    command: '0016000000000000012d00000001', inventoryId: 1965,
    coinInventoryIds: [1964, 1963, 1962, 1961, 1960, 1959, 1958, 1957, 1956, 1955],
    grants: ['001f000007ad0000012d'],
    debit: '001d00000031313936342c313936332c313936322c313936312c313936302c313935392c313935382c313935372c313935362c31393535',
  },
  {
    method: 'buyLobbyShopEventCard', key: 'cardId', id: 59, articleKind: 2, cost: 3,
    command: '001500000000000000030000003b00000001', inventoryId: 15306,
    coinInventoryIds: [1968, 1967, 1966],
    grants: ['001e00003bca000000020000003b'], debit: '001d0000000e313936382c313936372c31393636',
  },
  {
    method: 'buyLobbyShopWeaponCard', key: 'cardId', id: 27, articleKind: 3, cost: 10,
    command: '001500000000000000010000001b00000001', inventoryId: 15307,
    coinInventoryIds: [1978, 1977, 1976, 1975, 1974, 1973, 1972, 1971, 1970, 1969],
    grants: ['001e00003bcb000000000000001b', '001e00003bcc0000000200000021',
      '00330000017800000002000000210000000100000002', '003400000179'],
    debit: '001d00000031313937382c313937372c313937362c313937352c313937342c313937332c313937322c313937312c313937302c31393639',
  },
];

for (const { method, key, id, articleKind, cost, command, inventoryId, coinInventoryIds, grants, debit } of premiumPurchases) {
  test(`Premium ${key} ${id} requires the original EX debit and unchanged Gem balance`, async t => {
    const binder = coinInventoryIds.map(inventoryId => ({ inventoryId, cardId: 10011 }));
    const { session, writes, quote, feed } = authenticatedLobby({ gems: 1000, holdQuote: true, binder });
    t.after(() => session.close());
    const coins = [0, 0, 0, 0, 0, cost];
    const article = { [key]: id, unitPrice: 0, quantity: 1, coins };
    const offer = [articleKind, id, 0, ...coins].join(',');
    const purchase = session[method](article);
    assert.deepEqual(writes, ['001300000000']);
    quote(offer);
    await tick();
    assert.deepEqual(writes, ['001300000000', command]);
    feed(...grants);
    assert.equal(session.getLobbyShopPurchaseState(), 'pending');
    assert.deepEqual(session.initialData.deckCollection.binder.filter(card => card.cardId === 10011), binder);
    feed(debit);
    await tick();
    assert.equal(session.getLobbyShopPurchaseState(), 'pending');
    assert.equal(session.initialData.avatar.gems, 1000);
    assert.ok(!session.initialData.deckCollection.binder.some(card => card.cardId === 10011));
    feed(shirtWallet);
    assert.deepEqual(await purchase, { [key]: id, quantity: 1, inventoryIds: [inventoryId], coinInventoryIds, gems: 1000 });
    if (id === 38) {
      assert.equal(session.readAvatarItems().rows.find(row => row.inventoryId === inventoryId)?.itemId, 38);
      const shortage = assert.rejects(session[method](article), { kind: 'lobby-shop-rejected', code: 20 });
      quote(offer);
      await tick();
      feed('002200000014');
      await shortage;
      assert.deepEqual(writes, ['001300000000', command, '001300000000', command]);
      assert.equal(session.readAvatarItems().rows.filter(row => row.itemId === 38).length, 1);
    }
  });
}

test('Premium rejects a changed quote before buying and never repeats an unmatched EX debit', async t => {
  const binder = [{ inventoryId: 1952, cardId: 10011 }];
  const { session, writes, quote, feed } = authenticatedLobby({ gems: 1000, holdQuote: true, binder });
  t.after(() => session.close());
  const article = { itemId: 38, unitPrice: 0, quantity: 1, coins: [0, 0, 0, 0, 0, 1] };
  const wrongQuote = assert.rejects(session.buyLobbyShopItem(article), { kind: 'lobby-shop-unavailable' });
  quote('0,38,0,0,0,0,0,0,2');
  await wrongQuote;
  assert.deepEqual(writes, ['001300000000']);

  const unknownDebit = assert.rejects(session.buyLobbyShopItem(article), { kind: 'lobby-shop-uncertain' });
  quote('0,38,0,0,0,0,0,0,1');
  await tick();
  feed('001b0000000400000026', '001d0000000431393533', shirtWallet);
  await unknownDebit;
  await assert.rejects(session.buyLobbyShopItem(article), { kind: 'lobby-shop-uncertain' });
  assert.deepEqual(writes, ['001300000000', '001300000000', '0014000000000000002600000001']);
  assert.deepEqual(session.initialData.deckCollection.binder, binder);
});

test('grants append to the physical item list until an item panel sorts it again', async t => {
  const items = [[3, 9], [18, 3], [24, 2], [30, 9]].map(([inventoryId, itemId]) => ({ inventoryId, itemId, state: 0 }));
  const { session, owned, feed } = authenticatedLobby({ items });
  t.after(() => session.close());
  const itemIds = () => session.readAvatarItems().rows.map(row => row.itemId);
  assert.deepEqual(itemIds(), [2, 3, 9, 9]); // Avatar.itemsInitialize
  const draw = session.drawLobbyDarkroom(0);
  feed(ticket, ...prizeGrants);
  assert.deepEqual(owned(), [24, 18, 30, 6, 7]); // AvatarItemInventory splices and appends.
  const before = session.readAvatarItems();
  const sorted = session.sortAvatarItems(); // BaseItemListPanel.init
  assert.notEqual(sorted, before);
  assert.equal(session.readAvatarItems(), sorted);
  assert.deepEqual(itemIds(), [2, 3, 4, 4, 9]);
  assert.deepEqual(owned().slice().sort((a, b) => a - b), [6, 7, 18, 24, 30]);
  feed(prize);
  await draw;
});
