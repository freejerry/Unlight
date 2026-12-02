import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createAchievementRecords } from '../../web-client/achievement-data.js';
import { createFrameParser, encodeCommand, readReply } from '../../web-client/wire.js';

const source = new URL('../../web-client/session.js', import.meta.url);
const scratch = await mkdtemp(join(tmpdir(), 'unlight-deck-growth-'));
const { activeSession, observeLobbyAvatar } = await (async () => {
  try {
    const code = (await readFile(source, 'utf8')).replace(
      /from '(\.\/[^']+\.js)'/g, (_, path) => `from '${new URL(path, source)}'`,
    );
    const session = join(scratch, 'session.mjs');
    await writeFile(session, code + '\nexport { activeSession, observeLobbyAvatar };\n');
    return await import(pathToFileURL(session));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
})();

// Bodies captured from the original Ruby Lobby controller for Evarist Lv1 → Lv2.
const command = '000f0000000200000001';
const emptyAchievementUpdate = '00380000000000000000000000000000000000000000';
const accepted = '000e0100000002000007a200000009313935332c31393532';
const rejected = '000e00000000020000000000000000';
const upgrade = { sourceCardId: 1, targetCardId: 2 };
const result = { ...upgrade, inventoryId: 1954, consumedInventoryIds: [1953, 1952] };
const materials = [1952, 1953].map(inventoryId => Object.freeze({ inventoryId, cardId: 1 }));
const unchanged = [[1947, 21], [1949, 22], [1950, 31], [1951, 1004]]
  .map(([inventoryId, cardId]) => Object.freeze({ inventoryId, cardId }));

function authenticatedDeck(t, { binder = [...unchanged, ...materials], standardLevelUp = true, catalog, decks,
  items = [{ inventoryId: 3, itemId: 9, state: 0 }],
} = {}) {
  const catalogReads = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const request = new URL(url, 'http://localhost');
    assert.equal(request.pathname, '/api/deck-character-catalog');
    const ids = request.searchParams.get('ids').split(',').map(Number);
    catalogReads.push(ids);
    if (catalog) return Response.json({ cards: catalog.filter(card => ids.includes(card.id)) });
    assert.deepEqual(ids, [1, 2]);
    return Response.json({ cards: [
      { id: 1, characterId: 1, kind: 0, level: 1, rarity: 5,
        growth: { upgrades: [{ cardId: 2, standardLevelUp, requirements: [{ cardId: 1, count: 2 }] }] } },
      { id: 2, characterId: 1, kind: 0, level: 2, rarity: 5 },
    ] });
  });
  let publishLobby;
  let receive;
  const writes = [];
  const auth = { assertOpen() {}, closed: new Promise(() => {}), async close() {} };
  const lobby = {
    ...auth,
    send(opcode, fields) {
      writes.push(Buffer.from(encodeCommand(opcode, fields).subarray(2, -1)).toString('hex'));
    },
    observe(replies, handler) {
      assert.deepEqual(replies, [14]);
      assert.equal(receive, undefined);
      receive = handler;
      return () => { receive = undefined; };
    },
  };
  const deckChoices = decks ?? [Object.freeze({ index: 1, name: 'Deck 1', status: 0,
    cards: Object.freeze([{ inventoryId: 1948, cardId: 1, position: 0 }]) })];
  const deck = deckChoices[0];
  const parser = createFrameParser();
  const session = activeSession(auth, [
    { socket: lobby, port: 12002, verified: true }, { socket: auth, port: 12003, verified: true },
  ], 3, new Uint8Array(32), {
    avatar: { id: 2, energy: 5, energyMax: 5, gems: 1000, questDecks: [] }, questData: { rows: [] },
    deckCollection: Object.freeze({ deck, binder: Object.freeze(binder) }), deckChoices,
    avatarItemInventory: items, slotInventory: [],
  }, listener => { publishLobby = listener; }, true, [], createAchievementRecords());
  t.after(() => session.close());
  return {
    session, writes, deck, catalogReads,
    feed(...hex) {
      const framed = hex.map(packet => {
        const body = Buffer.from(packet, 'hex');
        const header = Buffer.alloc(4);
        header.writeUInt32BE(body.length);
        return Buffer.concat([header, body, Buffer.from([10])]);
      });
      parser.push(Uint8Array.from(Buffer.concat(framed)).buffer, body => {
        const reply = readReply(body);
        if (reply.command === 14 && receive) receive(reply);
        else observeLobbyAvatar(reply, publishLobby);
      });
    },
  };
}

test('original SC14 alone exchanges the two exact Binder cards in a single published update', async t => {
  const { session, writes, deck, feed } = authenticatedDeck(t);
  const profile = session.initialData;
  const initial = profile.deckCollection;
  const items = session.readAvatarItems();
  const snapshots = [initial.binder];
  session.subscribeAvatar(() => snapshots.push(profile.deckCollection.binder));
  const view = new AbortController();
  const growing = session.levelUpLobbyDeckCard(upgrade, { signal: view.signal });
  await tick();
  assert.deepEqual(writes, [command]);
  assert.equal(session.getLobbyDeckGrowthState(), 'pending');
  await assert.rejects(session.levelUpLobbyDeckCard(upgrade), { kind: 'busy' });
  view.abort();
  feed(emptyAchievementUpdate, emptyAchievementUpdate);
  assert.equal(profile.deckCollection, initial);
  feed(accepted);
  assert.deepEqual(await growing, result);
  assert.equal(session.getLobbyDeckGrowthState(), 'idle');
  const expected = [...unchanged, { inventoryId: 1954, cardId: 2 }];
  assert.deepEqual(profile.deckCollection.binder, expected);
  assert.deepEqual(snapshots, [initial.binder, expected]);
  assert.equal(profile.deckChoices[0], deck);
  assert.equal(profile.deckCollection.deck, deck);
  assert.equal(session.readAvatarItems(), items);
  assert.equal(profile.avatar.gems, 1000);
  assert.equal(profile.avatar.energy, 5);
  feed(accepted, '001f000007a000000001'); // Replayed exchange and stale SC31 for a consumed physical card.
  assert.equal(snapshots.length, 2);
  await assert.rejects(session.levelUpLobbyDeckCard(upgrade), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, [command]);
});

test('original false SC14 is a definite refusal, and a concurrent unrelated grant remains owned', async t => {
  const { session, writes, feed } = authenticatedDeck(t);
  const decline = assert.rejects(session.levelUpLobbyDeckCard(upgrade), { kind: 'deck-growth-rejected' });
  await tick();
  feed(rejected);
  await decline;
  assert.equal(session.getLobbyDeckGrowthState(), 'idle');
  assert.deepEqual(session.initialData.deckCollection.binder, [...unchanged, ...materials]);

  const growing = session.levelUpLobbyDeckCard(upgrade);
  await tick();
  feed('001f000007a300002716'); // Independently granted #10006, physical ID1955.
  feed(accepted);
  assert.deepEqual(await growing, result);
  assert.deepEqual(session.initialData.deckCollection.binder, [...unchanged,
    { inventoryId: 1955, cardId: 10006 }, { inventoryId: 1954, cardId: 2 }]);
  assert.deepEqual(writes, [command, command]);
});

for (const [name, packet] of [
  ['lost SC14', null],
  ['equipped card in consumption list', '000e0100000002000007a200000009313934382c31393532'],
  ['repeated physical ID in consumption list', '000e0100000002000007a200000009313935322c31393532'],
  ['wrong target', '000e0100000003000007a200000009313935332c31393532'],
]) {
  test(`${name} preserves the previous snapshot and disables further Binder edits`, async t => {
    const { session, writes, feed } = authenticatedDeck(t);
    if (packet === null) t.mock.timers.enable({ apis: ['setTimeout'] });
    const before = session.initialData.deckCollection;
    const uncertain = assert.rejects(session.levelUpLobbyDeckCard(upgrade), { kind: 'deck-growth-uncertain' });
    await tick();
    if (packet === null) t.mock.timers.tick(8000);
    else feed(packet);
    await uncertain;
    feed(accepted);
    assert.equal(session.initialData.deckCollection, before);
    assert.equal(session.getLobbyDeckGrowthState(), 'uncertain');
    assert.equal(session.deckEditState, 'uncertain');
    await assert.rejects(session.levelUpLobbyDeckCard(upgrade), { kind: 'deck-growth-uncertain' });
    assert.deepEqual(writes, [command]);
  });
}

test('an equipped Lv1 cannot make up for the missing Binder copy, and cancellation sends no command', async t => {
  const { session, writes } = authenticatedDeck(t, { binder: [...unchanged, materials[0]] });
  await assert.rejects(session.levelUpLobbyDeckCard(upgrade), { kind: 'deck-growth-unavailable' });
  const view = new AbortController();
  const growing = assert.rejects(session.levelUpLobbyDeckCard(upgrade, { signal: view.signal }), { kind: 'cancelled' });
  view.abort();
  await growing;
  assert.equal(session.getLobbyDeckGrowthState(), 'idle');
  assert.deepEqual(writes, []);
});

test('a branch without an enabled ordinary-level recipe writes nothing', async t => {
  const { session, writes } = authenticatedDeck(t, { standardLevelUp: false });
  await assert.rejects(session.levelUpLobbyDeckCard(upgrade), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, []);
});

// Source-model Evarist chain uses the two newly awarded copies in Lv3→4 and its result in Lv4→5.
const chainPackets = [
  '000e0100000003000007be00000013313936362c313936352c313936342c31393633',
  '000e0100000003000007bf00000013313936322c313936312c313936302c31393539',
  '000e0100000004000007c00000001d313938332c313938322c313937302c313936392c313936382c31393637',
  '000e0100000005000007c10000003b313938342c313938312c313938302c313937392c313937382c313937372c313937362c313937352c313937342c313937332c313937322c31393731',
];
const [lv2, lv3, lv4] = [2, 3, 4].map(sourceCardId => ({ sourceCardId, targetCardId: sourceCardId + 1 }));
const chainWrites = ['000f0000000300000002', '000f0000000300000002', '000f0000000400000003', '000f0000000500000004'];
const chainOptions = {
  binder: [
    ...unchanged, { inventoryId: 1948, cardId: 1 },
    ...[[1955, 12, 2], [1967, 4, 3], [1971, 11, 4]].flatMap(([first, count, cardId]) =>
      Array.from({ length: count }, (_, i) => Object.freeze({ inventoryId: first + i, cardId }))),
  ],
  decks: [2, 3, 4].map((cardId, i) => ({ index: i + 1, name: `Deck ${i + 1}`, status: 0,
    cards: [{ inventoryId: 1952 + i, cardId, position: 0 }] })),
  catalog: Array.from({ length: 5 }, (_, i) => {
    const level = i + 1;
    return { id: level, characterId: 1, kind: 0, level, rarity: level,
      growth: { upgrades: level < 5 ? [{ cardId: level + 1, standardLevelUp: true,
        requirements: [{ cardId: level, count: [2, 4, 6, 12][i] }] }] : [] } };
  }),
};
const firstLevelThree = { ...lv2, inventoryId: 1982, consumedInventoryIds: [1966, 1965, 1964, 1963] };
const secondLevelThree = { ...lv2, inventoryId: 1983, consumedInventoryIds: [1962, 1961, 1960, 1959] };
const rejectedLevelThree = '000e00000000030000000000000000';

test('the actual two-copy burst, Lv4 and Lv5 reuse newly earned Binder cards and preserve the awarded item', async t => {
  const { session, writes, feed } = authenticatedDeck(t, chainOptions);
  const profile = session.initialData;
  const stages = [];
  const receipts = [];
  const handler = receipt => {
    receipts.push(receipt);
    stages.push([session.getLobbyDeckGrowthState(), profile.deckCollection.binder.some(row => row.inventoryId === receipt.inventoryId)]);
  };
  const growing = session.levelUpLobbyDeckCard({ ...lv2, quantity: 2 }, { onReceipt: handler });
  await tick();
  assert.deepEqual(writes, chainWrites.slice(0, 2));
  assert.deepEqual(receipts, []);
  assert.equal(profile.deckCollection.binder, chainOptions.binder);
  // Multiple complete authenticated responses can arrive in one websocket frame.
  feed(...Array(4).fill(emptyAchievementUpdate), chainPackets[0], ...Array(4).fill(emptyAchievementUpdate), chainPackets[1]);
  assert.deepEqual(await growing, { ...lv2, quantity: 2, rejectedQuantity: 0, receipts: [firstLevelThree, secondLevelThree] });
  assert.deepEqual(receipts, [firstLevelThree, secondLevelThree]);
  assert.deepEqual(stages, [['pending', true], ['idle', true]]);
  assert.deepEqual(profile.deckCollection.binder.filter(card => card.cardId === 2).map(card => card.inventoryId), [1955, 1956, 1957, 1958]);

  const growingFour = session.levelUpLobbyDeckCard(lv3);
  await tick();
  feed(emptyAchievementUpdate, emptyAchievementUpdate, chainPackets[2]);
  assert.deepEqual(await growingFour, { ...lv3, inventoryId: 1984, consumedInventoryIds: [1983, 1982, 1970, 1969, 1968, 1967] });

  const growingFive = session.levelUpLobbyDeckCard({ ...lv4, quantity: 1 });
  await tick();
  feed(...Array(3).fill(emptyAchievementUpdate), '001b000000050000000a', '00330000011e000000030000000a0000000100000000',
    '00340000011f', '003800000003323837000000013000000001300000000000000000',
    '003800000003323836000000013100000001310000000000000000');
  assert.ok(session.readAvatarItems().rows.some(row => row.inventoryId === 5 && row.itemId === 10));
  assert.equal(session.getLobbyDeckGrowthState(), 'pending');
  feed(chainPackets[3]);
  assert.deepEqual(await growingFive, { ...lv4, inventoryId: 1985,
    consumedInventoryIds: [1984, 1981, 1980, 1979, 1978, 1977, 1976, 1975, 1974, 1973, 1972, 1971] });
  assert.equal(profile.deckChoices, chainOptions.decks);
  assert.deepEqual(profile.deckChoices.map(({ cards: [card] }) => card.inventoryId), [1952, 1953, 1954]);
  assert.deepEqual(profile.deckCollection.binder.filter(card => card.cardId < 6).map(card => [card.inventoryId, card.cardId]),
    [[1948, 1], [1955, 2], [1956, 2], [1957, 2], [1958, 2], [1985, 5]]);
  assert.equal(profile.avatar.gems, 1000);
  assert.equal(profile.avatar.energy, 5);
  assert.deepEqual(writes, chainWrites);
});

for (const missing of ['refused', 'lost', 'duplicate']) {
  test(`a batch keeps its exact accepted physical changes when the other reply is ${missing}`, async t => {
    const { session, writes, feed } = authenticatedDeck(t, chainOptions);
    if (missing === 'lost') t.mock.timers.enable({ apis: ['setTimeout'] });
    const view = new AbortController();
    const cues = [];
    const growing = session.levelUpLobbyDeckCard({ ...lv2, quantity: 2 }, { signal: view.signal, onReceipt(receipt) {
      cues.push(receipt);
      throw new Error('A presentation error cannot affect the receipt stream.');
    } }).catch(error => error);
    await tick();
    assert.deepEqual(writes, chainWrites.slice(0, 2));
    feed(chainPackets[0]);
    assert.deepEqual(cues, [firstLevelThree]);
    const first = session.initialData.deckCollection.binder;
    assert.equal(session.getLobbyDeckGrowthState(), 'pending');
    view.abort();
    if (missing === 'refused') feed(rejectedLevelThree);
    else if (missing === 'lost') t.mock.timers.tick(8000);
    else feed(chainPackets[0], chainPackets[1]);
    const outcome = await growing;
    const batch = { ...lv2, quantity: 2, receipts: [firstLevelThree], rejectedQuantity: Number(missing === 'refused') };
    if (missing === 'refused') {
      assert.deepEqual(outcome, batch);
      assert.equal(session.getLobbyDeckGrowthState(), 'idle');
    } else {
      assert.equal(outcome.kind, 'deck-growth-uncertain');
      assert.deepEqual(outcome.batch, batch);
      assert.equal(session.getLobbyDeckGrowthState(), 'uncertain');
      await assert.rejects(session.levelUpLobbyDeckCard(lv2), { kind: 'deck-growth-uncertain' });
    }
    feed(chainPackets[1]);
    assert.equal(session.initialData.deckCollection.binder, first);
    assert.deepEqual(cues, [firstLevelThree]);
    assert.deepEqual(writes, chainWrites.slice(0, 2));
  });
}

test('whole-batch preflight checks quantity bounds and actual Binder capacity, and all false is definitive', async t => {
  const { session, writes, feed } = authenticatedDeck(t, chainOptions);
  for (const quantity of [0, 1.5, 4, 11]) {
    await assert.rejects(session.levelUpLobbyDeckCard({ ...lv2, quantity }), { kind: 'deck-growth-unavailable' });
  }
  await assert.rejects(session.levelUpLobbyDeckCard(lv3), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, []);
  const growing = session.levelUpLobbyDeckCard({ ...lv2, quantity: 2 }).catch(error => error);
  await tick();
  feed(rejectedLevelThree, rejectedLevelThree);
  const outcome = await growing;
  assert.equal(outcome.kind, 'deck-growth-rejected');
  assert.deepEqual(outcome.batch, { ...lv2, quantity: 2, rejectedQuantity: 2, receipts: [] });
  assert.equal(session.getLobbyDeckGrowthState(), 'idle');
  assert.equal(session.initialData.deckCollection.binder, chainOptions.binder);
});

const rareUpgrade = { sourceCardId: 1, targetCardId: 6 };
const rareCommand = '000f0000000600000001';
// Original Evarist R1 reply consumes ten physical cards from each of the five recipe rows.
const rareAccepted = [
  '000e0100000006000007d2000000f9',
  '313936312c313936302c313935392c313935382c313935372c313935362c313935352c313935342c313935332c313935322c',
  '313937312c313937302c313936392c313936382c313936372c313936362c313936352c313936342c313936332c313936322c',
  '313938312c313938302c313937392c313937382c313937372c313937362c313937352c313937342c313937332c313937322c',
  '313939312c313939302c313938392c313938382c313938372c313938362c313938352c313938342c313938332c313938322c',
  '323030312c323030302c313939392c313939382c313939372c313939362c313939352c313939342c313939332c31393932',
].join('');
const rareRejected = '000e00000000060000000000000000';
const rareRequirements = [1, 10006, 10007, 10008, 10009].map(cardId => ({ cardId, count: 10 }));
const rareCatalog = [
  { id: 1, characterId: 1, kind: 0, level: 1, rarity: 2,
    growth: { upgrades: [{ cardId: 6, standardLevelUp: false, rareLevelUp: true, requirements: rareRequirements }] } },
  { id: 6, characterId: 1, kind: 0, level: 1, rarity: 6 },
];
const rareMaterials = (requirements, first) => requirements.flatMap(({ cardId, count }) =>
  Array.from({ length: count }, () => Object.freeze({ inventoryId: first++, cardId })));
const rareBinder = rareMaterials(rareRequirements, 1952);
const rareReceipt = {
  ...rareUpgrade, inventoryId: 2002,
  consumedInventoryIds: rareRequirements.flatMap((_, group) => [...rareBinder.slice(group * 10, (group + 1) * 10)]
    .reverse().map(row => row.inventoryId)),
};

function growthPacket(target, newId, consumedIds) {
  const csv = Buffer.from(consumedIds.join(','));
  const header = Buffer.alloc(15);
  header.writeUInt16BE(14);
  header.writeUInt8(1, 2);
  header.writeInt32BE(target, 3);
  header.writeInt32BE(newId, 7);
  header.writeUInt32BE(csv.length, 11);
  return Buffer.concat([header, csv]).toString('hex');
}

test('original R1 receipts consume the exact five Binder groups and preserve the equipped Lv1', async t => {
  const { session, writes, deck, feed } = authenticatedDeck(t, { binder: [...unchanged, ...rareBinder], catalog: rareCatalog });
  const before = session.initialData.deckCollection;
  const items = session.readAvatarItems();
  const rejected = assert.rejects(session.levelUpLobbyDeckCard(rareUpgrade), { kind: 'deck-growth-rejected' });
  await tick();
  feed(rareRejected);
  await rejected;
  assert.equal(session.initialData.deckCollection, before);

  const receipts = [];
  const exchange = session.levelUpLobbyDeckCard(rareUpgrade, { onReceipt: receipt => receipts.push(receipt) });
  await tick();
  assert.deepEqual(writes, [rareCommand, rareCommand]);
  feed(...Array(4).fill(emptyAchievementUpdate));
  assert.equal(session.initialData.deckCollection, before);
  assert.deepEqual(receipts, []);
  feed(rareAccepted);
  assert.deepEqual(await exchange, rareReceipt);
  assert.deepEqual(receipts, [rareReceipt]);
  assert.equal(session.initialData.deckCollection.deck, deck);
  assert.equal(deck.cards[0].inventoryId, 1948);
  assert.deepEqual(session.initialData.deckCollection.binder, [...unchanged, { inventoryId: 2002, cardId: 6 }]);
  assert.equal(session.readAvatarItems(), items);
  assert.equal(session.initialData.avatar.gems, 1000);
  assert.equal(session.initialData.avatar.energy, 5);
});

test('R1 understock in one group cannot be supplied by extra fragments or the equipped copy', async t => {
  const excess = { inventoryId: 2100, cardId: 10006 };
  const { session, writes } = authenticatedDeck(t, { binder: [...unchanged, ...rareBinder.slice(0, -1), excess], catalog: rareCatalog });
  await assert.rejects(session.levelUpLobbyDeckCard(rareUpgrade), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, []);
  assert.equal(session.getLobbyDeckGrowthState(), 'idle');
});

for (const [name, consumed] of [
  ['missing one physical ID', rareReceipt.consumedInventoryIds.slice(0, -1)],
  ['repeating one physical ID', [...rareReceipt.consumedInventoryIds.slice(0, -1), 2001]],
  ['including a physical row from another recipe', [...rareReceipt.consumedInventoryIds.slice(0, -1), 1951]],
  ['including the equipped copy', [1948, ...rareReceipt.consumedInventoryIds.slice(1)]],
  ['using the correct total across the wrong groups', [...rareReceipt.consumedInventoryIds.slice(0, -1), 2100]],
]) {
  test(`R1 SC14 ${name} cannot consume confirmed inventory`, async t => {
    const binder = [...unchanged, ...rareBinder, { inventoryId: 2100, cardId: 10006 }];
    const { session, writes, feed } = authenticatedDeck(t, { binder, catalog: rareCatalog });
    const uncertain = assert.rejects(session.levelUpLobbyDeckCard(rareUpgrade), { kind: 'deck-growth-uncertain' });
    await tick();
    feed(growthPacket(6, 2002, consumed));
    await uncertain;
    assert.equal(session.initialData.deckCollection.binder, binder);
    assert.equal(session.getLobbyDeckGrowthState(), 'uncertain');
    await assert.rejects(session.levelUpLobbyDeckCard(rareUpgrade), { kind: 'deck-growth-uncertain' });
    assert.deepEqual(writes, [rareCommand]);
  });
}

test('R1 uses the existing two-receipt batch observer without consuming any group twice', async t => {
  const second = rareMaterials(rareRequirements, 2100);
  const independent = [...unchanged, { inventoryId: 2155, cardId: 10010 }];
  const { session, writes, feed } = authenticatedDeck(t, { binder: [...independent, ...rareBinder, ...second], catalog: rareCatalog });
  const exchange = session.levelUpLobbyDeckCard({ ...rareUpgrade, quantity: 2 });
  await tick();
  assert.deepEqual(writes, [rareCommand, rareCommand]);
  feed(rareAccepted);
  assert.equal(session.getLobbyDeckGrowthState(), 'pending');
  const secondConsumed = second.map(row => row.inventoryId);
  feed(growthPacket(6, 2156, secondConsumed));
  assert.deepEqual(await exchange, { ...rareUpgrade, quantity: 2, rejectedQuantity: 0,
    receipts: [rareReceipt, { ...rareUpgrade, inventoryId: 2156, consumedInventoryIds: secondConsumed }] });
  assert.deepEqual(session.initialData.deckCollection.binder, [...independent, { inventoryId: 2002, cardId: 6 }, { inventoryId: 2156, cardId: 6 }]);
  assert.equal(session.getLobbyDeckGrowthState(), 'idle');
});

test('a missing second R1 receipt leaves the verified first exchange and blocks further writes', async t => {
  const second = rareMaterials(rareRequirements, 2100);
  const { session, writes, feed } = authenticatedDeck(t, { binder: [...rareBinder, ...second], catalog: rareCatalog });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const exchange = session.levelUpLobbyDeckCard({ ...rareUpgrade, quantity: 2 }).catch(error => error);
  await tick();
  feed(rareAccepted);
  t.mock.timers.tick(8000);
  const error = await exchange;
  assert.equal(error.kind, 'deck-growth-uncertain');
  assert.deepEqual(error.batch, { ...rareUpgrade, quantity: 2, rejectedQuantity: 0, receipts: [rareReceipt] });
  feed(growthPacket(6, 2156, second.map(row => row.inventoryId)));
  assert.deepEqual(session.initialData.deckCollection.binder, [...second, { inventoryId: 2002, cardId: 6 }]);
  await assert.rejects(session.levelUpLobbyDeckCard(rareUpgrade), { kind: 'deck-growth-uncertain' });
  assert.deepEqual(writes, [rareCommand, rareCommand]);
});

test('the authored R1 recipe with three fragments accepts forty physical rows', async t => {
  // CharaCardRequirements.csv: normal #681 ×10 and fragments #10006/10007/10008 ×5/10/15.
  const upgrade = { sourceCardId: 681, targetCardId: 686 };
  const requirements = [681, 10006, 10007, 10008].map((cardId, i) => ({ cardId, count: [10, 5, 10, 15][i] }));
  const catalog = [
    { ...rareCatalog[0], id: 681, characterId: 69, rarity: 5, growth: { upgrades: [{ cardId: 686, rareLevelUp: true, requirements }] } },
    { ...rareCatalog[1], id: 686, characterId: 69 },
  ];
  const binder = rareMaterials(requirements, 3000);
  const { session, writes, feed } = authenticatedDeck(t, { binder, catalog });
  const exchange = session.levelUpLobbyDeckCard(upgrade);
  await tick();
  const consumedInventoryIds = binder.map(row => row.inventoryId);
  feed(growthPacket(686, 3040, consumedInventoryIds));
  assert.deepEqual(await exchange, { ...upgrade, inventoryId: 3040, consumedInventoryIds });
  assert.deepEqual(writes, ['000f000002ae000002a9']);
});

test('an R1 label cannot authorize other kinds, R2, EX fragments, or repeated material groups', async t => {
  const catalog = structuredClone(rareCatalog);
  const { session, writes } = authenticatedDeck(t, { binder: rareBinder, catalog });
  for (const target of [{ kind: 13 }, { rarity: 7, level: 2 }, { kind: 3 }, { characterId: 2 }]) {
    catalog[1] = { ...rareCatalog[1], ...target };
    await assert.rejects(session.levelUpLobbyDeckCard(rareUpgrade), { kind: 'deck-growth-unavailable' });
  }
  catalog[1] = rareCatalog[1];
  const { requirements } = catalog[0].growth.upgrades[0];
  for (const cardId of [10012, 10008]) {
    requirements[4].cardId = cardId;
    await assert.rejects(session.levelUpLobbyDeckCard(rareUpgrade), { kind: 'deck-growth-unavailable' });
  }
  assert.deepEqual(writes, []);
});

// The four original Ruby SC14 payloads are reconstructed from their captured physical ID ranges.
const laterRareRecipes = [
  [[6, 1], [2, 10], [10006, 10], [10007, 10], [10008, 10]],
  [[7, 1], [3, 10], [10006, 10], [10007, 10], [10008, 10]],
  [[8, 1], [4, 10], [10007, 10], [10008, 10], [10009, 20]],
  [[9, 1], [5, 10], [10012, 3], [10009, 15], [10010, 30]],
].map((rows, i) => ({ cardId: i + 7, standardLevelUp: false, rareLevelUp: true,
  requirements: rows.map(([cardId, count]) => ({ cardId, count })) }));
const laterRareCatalog = Array.from({ length: 9 }, (_, i) => {
  const id = i + 2;
  const level = id > 5 ? id - 5 : id;
  const rarity = id > 5 ? id : 2;
  const nextCardId = id === 5 || id === 10 ? 0 : id + 1;
  const upgrades = laterRareRecipes.filter(recipe => recipe.requirements.slice(0, 2).some(row => row.cardId === id));
  return { id, level, rarity, nextCardId, kind: 0, characterId: 1, growth: { upgrades } };
});
const laterRareUnchanged = [...unchanged, { inventoryId: 1948, cardId: 1 }];
const laterRareOptions = {
  catalog: laterRareCatalog,
  binder: [...laterRareUnchanged, ...rareMaterials([
    [6, 1], [2, 10], [3, 10], [4, 10], [5, 10], [10006, 20], [10007, 30], [10008, 30], [10009, 35], [10010, 30], [10012, 3],
  ].map(([cardId, count]) => ({ cardId, count })), 1954)],
  decks: [[1952, 6], [1953, 5]].map(([inventoryId, cardId], i) => ({ index: i + 1, status: 0,
    cards: [{ inventoryId, cardId, position: 0 }] })),
  items: [[3, 9], [4, 10], [5, 10]].map(([inventoryId, itemId]) => ({ inventoryId, itemId, state: 0 })),
};
const laterRareLossRanges = [
  [[1954, 1], [1964, 10], [2014, 10], [2044, 10], [2074, 10]],
  [[2143, 1], [1974, 10], [2004, 10], [2034, 10], [2064, 10]],
  [[2144, 1], [1984, 10], [2024, 10], [2054, 10], [2109, 20]],
  [[2145, 1], [1994, 10], [2142, 3], [2089, 15], [2139, 30]],
];
const laterRareReceipts = laterRareLossRanges.map((ranges, i) => ({
  sourceCardId: [6, 3, 8, 5][i], targetCardId: 7 + i, inventoryId: 2143 + i,
  consumedInventoryIds: ranges.flatMap(([last, length]) => Array.from({ length }, (_, offset) => last - offset)),
}));

test('original R2–R5 accepts both source buttons, spends the just-earned rare card, and preserves equipped cards', async t => {
  const { session, writes, feed, catalogReads } = authenticatedDeck(t, laterRareOptions);
  const original = session.initialData.deckCollection;
  for (const [index, receipt] of laterRareReceipts.entries()) {
    const { sourceCardId, targetCardId, inventoryId, consumedInventoryIds } = receipt;
    const exchange = session.levelUpLobbyDeckCard({ sourceCardId, targetCardId });
    await tick();
    if (index === 0) {
      feed(...Array(3).fill(emptyAchievementUpdate), '001b000000060000000a',
        '00330000011f000000030000000a0000000100000000', emptyAchievementUpdate,
        '003800000003323837000000013100000001310000000000000000');
      assert.equal(session.initialData.deckCollection, original);
      assert.deepEqual(session.readAvatarItems().rows.at(-1), { inventoryId: 6, itemId: 10, state: 0 });
    } else {
      feed(...Array(4).fill(emptyAchievementUpdate));
    }
    feed(growthPacket(targetCardId, inventoryId, consumedInventoryIds));
    assert.deepEqual(await exchange, receipt);
    assert.equal(session.getLobbyDeckGrowthState(), 'idle');
  }
  assert.deepEqual(writes, ['000f0000000700000006', '000f0000000800000003', '000f0000000900000008', '000f0000000a00000005']);
  assert.deepEqual(catalogReads, [[6, 7], [2], [3, 8], [7], [8, 9], [4], [5, 10], [9]]);
  assert.deepEqual(session.initialData.deckCollection.binder, [...laterRareUnchanged, { inventoryId: 2146, cardId: 10 }]);
  assert.equal(session.initialData.deckChoices, laterRareOptions.decks);
  assert.equal(session.initialData.avatar.gems, 1000);
  assert.equal(session.initialData.avatar.energy, 5);
  assert.deepEqual(session.readAvatarItems().rows, [...laterRareOptions.items, { inventoryId: 6, itemId: 10, state: 0 }]);
});

test('later rare metadata must identify the selected material, both leading cards, and the exact authored fragments', async t => {
  const catalog = structuredClone(laterRareCatalog);
  const { session, writes } = authenticatedDeck(t, { ...laterRareOptions, catalog });
  const get = id => catalog.find(row => row.id === id);
  const upgrade = { sourceCardId: 2, targetCardId: 7 };
  get(6).nextCardId = 8;
  await assert.rejects(session.levelUpLobbyDeckCard(upgrade), { kind: 'deck-growth-unavailable' });
  get(6).nextCardId = 7;
  get(6).characterId = 2;
  await assert.rejects(session.levelUpLobbyDeckCard(upgrade), { kind: 'deck-growth-unavailable' });
  get(6).characterId = 1;
  const [recipe] = get(2).growth.upgrades;
  get(4).growth.upgrades.push(recipe);
  await assert.rejects(session.levelUpLobbyDeckCard({ ...upgrade, sourceCardId: 4 }), { kind: 'deck-growth-unavailable' });
  recipe.requirements.at(-1).count = 6;
  await assert.rejects(session.levelUpLobbyDeckCard(upgrade), { kind: 'deck-growth-unavailable' });
  get(6).growth.upgrades.push({ cardId: 10012, rareLevelUp: true, requirements: [{ cardId: 6, count: 1 }] });
  catalog.push({ id: 10012, kind: 5, rarity: 10, level: 0, characterId: 0 });
  await assert.rejects(session.levelUpLobbyDeckCard({ sourceCardId: 6, targetCardId: 10012 }), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, []);
});

test('alternate authored R5 accepts two Chaos Elements only as materials', async t => {
  // CharaCardRequirements rows for #90, the alternate R5 cost.
  const requirements = [[89, 1], [85, 10], [10012, 2], [10009, 10], [10010, 25]].map(([cardId, count]) => ({ cardId, count }));
  const catalog = [
    { id: 89, kind: 0, rarity: 9, level: 4, characterId: 9, nextCardId: 90,
      growth: { upgrades: [{ cardId: 90, rareLevelUp: true, requirements }] } },
    { id: 85, kind: 0, rarity: 5, level: 5, characterId: 9 },
    { id: 90, kind: 0, rarity: 10, level: 5, characterId: 9 },
  ];
  const binder = rareMaterials(requirements, 3500);
  const { session, writes, feed } = authenticatedDeck(t, { binder, catalog });
  const upgrade = { sourceCardId: 89, targetCardId: 90 };
  const exchange = session.levelUpLobbyDeckCard(upgrade);
  await tick();
  const consumedInventoryIds = binder.map(row => row.inventoryId);
  feed(growthPacket(90, 3548, consumedInventoryIds));
  assert.deepEqual(await exchange, { ...upgrade, inventoryId: 3548, consumedInventoryIds });
  assert.deepEqual(writes, ['000f0000005a00000059']);
});

const chaosUpgrade = { sourceCardId: 6, targetCardId: 10012 };
const chaosCommand = '000f0000271c00000006';
const chaosRecipe = { cardId: 10012, standardLevelUp: false, rareLevelUp: false, chaosConversion: true,
  requirements: [{ cardId: 6, count: 1 }] };
const chaosCatalog = [
  { id: 6, kind: 0, level: 1, rarity: 6, characterId: 1, growth: { upgrades: [chaosRecipe] } },
  { id: 10012, kind: 5, level: 0, rarity: 10, characterId: 1003 },
];
const chaosDecks = [{ index: 1, status: 0, cards: [{ inventoryId: 1952, cardId: 6, position: 0 }] }];
const chaosBinder = [...laterRareUnchanged, { inventoryId: 1953, cardId: 6 }, { inventoryId: 1954, cardId: 6 }];
// Two authentic Evarist R1 conversions and the original empty result on shortage.
const chaosAccepted = ['000e010000271c000007a30000000431393534', '000e010000271c000007a40000000431393533'];
const chaosRejected = '000e000000271c0000000000000000';
const chaosReceipts = [1954, 1953].map((id, i) => ({ ...chaosUpgrade, inventoryId: 1955 + i, consumedInventoryIds: [id] }));

test('original two-copy Chaos exchange preserves the equipped rare, and each SC14 changes only one physical row', async t => {
  const { session, writes, feed, catalogReads } = authenticatedDeck(t, { binder: chaosBinder, catalog: chaosCatalog, decks: chaosDecks });
  const collected = [];
  const current = session.initialData;
  const originalItems = session.readAvatarItems();
  const exchange = session.levelUpLobbyDeckCard({ ...chaosUpgrade, quantity: 2 }, { onReceipt: receipt => collected.push(receipt) });
  await tick();
  assert.deepEqual(writes, [chaosCommand, chaosCommand]);
  assert.deepEqual(catalogReads, [[6, 10012]]);
  feed(emptyAchievementUpdate, emptyAchievementUpdate);
  assert.equal(current.deckCollection.binder, chaosBinder);
  assert.deepEqual(collected, []);
  feed(chaosAccepted[0]);
  assert.equal(session.getLobbyDeckGrowthState(), 'pending');
  assert.deepEqual(current.deckCollection.binder, [...laterRareUnchanged,
    { inventoryId: 1953, cardId: 6 }, { inventoryId: 1955, cardId: 10012 }]);
  assert.deepEqual(collected, [chaosReceipts[0]]);
  feed(emptyAchievementUpdate, emptyAchievementUpdate, chaosAccepted[1]);
  assert.deepEqual(await exchange, { ...chaosUpgrade, quantity: 2, rejectedQuantity: 0, receipts: chaosReceipts });
  assert.deepEqual(collected, chaosReceipts);
  assert.equal(session.getLobbyDeckGrowthState(), 'idle');
  assert.deepEqual(current.deckCollection.binder, [...laterRareUnchanged,
    { inventoryId: 1955, cardId: 10012 }, { inventoryId: 1956, cardId: 10012 }]);
  assert.equal(current.deckChoices, chaosDecks);
  assert.equal(current.deckChoices[0].cards[0].inventoryId, 1952);
  assert.equal(current.avatar.gems, 1000);
  assert.equal(current.avatar.energy, 5);
  assert.equal(session.readAvatarItems(), originalItems);
  await assert.rejects(session.levelUpLobbyDeckCard(chaosUpgrade), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, [chaosCommand, chaosCommand]);
});

for (const refusal of ['rejected', 'missing']) {
  test(`Chaos batch preserves its accepted change when the final SC14 is ${refusal}`, async t => {
    const { session, writes, feed } = authenticatedDeck(t, { binder: chaosBinder, catalog: chaosCatalog, decks: chaosDecks });
    if (refusal === 'missing') t.mock.timers.enable({ apis: ['setTimeout'] });
    const exchange = session.levelUpLobbyDeckCard({ ...chaosUpgrade, quantity: 2 }).catch(error => error);
    await tick();
    feed(chaosAccepted[0]);
    const partial = session.initialData.deckCollection.binder;
    if (refusal === 'missing') t.mock.timers.tick(8000);
    else feed(chaosRejected);
    const result = await exchange;
    const proof = { ...chaosUpgrade, quantity: 2, rejectedQuantity: Number(refusal === 'rejected'), receipts: [chaosReceipts[0]] };
    if (refusal === 'missing') {
      assert.equal(result.kind, 'deck-growth-uncertain');
      assert.deepEqual(result.batch, proof);
      await assert.rejects(session.levelUpLobbyDeckCard(chaosUpgrade), { kind: 'deck-growth-uncertain' });
    } else {
      assert.deepEqual(result, proof);
      assert.equal(session.getLobbyDeckGrowthState(), 'idle');
    }
    feed(chaosAccepted[1]);
    assert.equal(session.initialData.deckCollection.binder, partial);
    assert.deepEqual(writes, [chaosCommand, chaosCommand]);
  });
}

test('Chaos conversion requires the unambiguous original route flag and exact one-card recipe', async t => {
  const catalog = structuredClone(chaosCatalog);
  const binder = [...unchanged, { inventoryId: 2100, cardId: 6 }, { inventoryId: 2101, cardId: 6 }];
  const { session, writes } = authenticatedDeck(t, { binder, catalog, decks: chaosDecks });
  for (const type of [{ kind: 8 }, { kind: 13 }, { rarity: 5 }, { rarity: '6' }]) {
    catalog[0] = { ...chaosCatalog[0], ...type };
    await assert.rejects(session.levelUpLobbyDeckCard(chaosUpgrade), { kind: 'deck-growth-unavailable' });
  }

  for (const recipe of [
    { ...chaosRecipe, chaosConversion: false },
    { ...chaosRecipe, rareLevelUp: true },
    { ...chaosRecipe, standardLevelUp: true },
    { ...chaosRecipe, rareLevelUp: 'false' },
    { ...chaosRecipe, requirements: [{ cardId: 6, count: 2 }] },
    { ...chaosRecipe, requirements: [{ cardId: 1, count: 1 }] },
    { ...chaosRecipe, requirements: [...chaosRecipe.requirements, { cardId: 6, count: 1 }] },
  ]) {
    catalog[0] = { ...chaosCatalog[0], growth: { upgrades: [recipe] } };
    await assert.rejects(session.levelUpLobbyDeckCard(chaosUpgrade), { kind: 'deck-growth-unavailable' });
  }

  catalog[0].growth.upgrades = [chaosRecipe, { ...chaosRecipe, chaosConversion: false }];
  await assert.rejects(session.levelUpLobbyDeckCard(chaosUpgrade), { kind: 'deck-growth-unavailable' });
  catalog[0] = chaosCatalog[0];
  catalog[1] = { ...chaosCatalog[1], kind: 3 };
  await assert.rejects(session.levelUpLobbyDeckCard(chaosUpgrade), { kind: 'deck-growth-unavailable' });
  catalog[1] = { ...chaosCatalog[1], id: 10013 };
  catalog[0] = { ...chaosCatalog[0], growth: { upgrades: [{ ...chaosRecipe, cardId: 10013 }] } };
  await assert.rejects(session.levelUpLobbyDeckCard({ ...chaosUpgrade, targetCardId: 10013 }), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, []);
});

test('an equipped rare card cannot satisfy a Chaos conversion quantity', async t => {
  const binder = [...unchanged, { inventoryId: 2100, cardId: 6 }];
  const { session, writes } = authenticatedDeck(t, { binder, catalog: chaosCatalog, decks: chaosDecks });
  await assert.rejects(session.levelUpLobbyDeckCard({ ...chaosUpgrade, quantity: 2 }), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, []);
  assert.equal(session.getLobbyDeckGrowthState(), 'idle');
});

for (const [reason, consumed] of [['equipped', [1952]], ['other recipe', [1950]], ['excess', [2100, 2101]]]) {
  test(`Chaos SC14 containing ${reason} material preserves the original Binder`, async t => {
    const binder = [...unchanged, { inventoryId: 2100, cardId: 6 }, { inventoryId: 2101, cardId: 6 }];
    const { session, writes, feed } = authenticatedDeck(t, { binder, catalog: chaosCatalog, decks: chaosDecks });
    const uncertain = assert.rejects(session.levelUpLobbyDeckCard(chaosUpgrade), { kind: 'deck-growth-uncertain' });
    await tick();
    feed(growthPacket(10012, 2102, consumed));
    await uncertain;
    assert.equal(session.initialData.deckCollection.binder, binder);
    await assert.rejects(session.levelUpLobbyDeckCard(chaosUpgrade), { kind: 'deck-growth-uncertain' });
    assert.deepEqual(writes, [chaosCommand]);
  });
}

function episodeCatalogue(sourceId, targetId, sourceCharacter, targetCharacter) {
  const requirements = [[sourceId, 10], [10021, 15], [10022, 15], [10006, 5], [10010, 5]]
    .map(([cardId, count]) => ({ cardId, count }));
  return [
    { id: sourceId, kind: 0, level: 1, rarity: 2, characterId: sourceCharacter,
      growth: { upgrades: [{ cardId: targetId, standardLevelUp: false, episodeLevelUp: true, requirements }] } },
    { id: targetId, kind: 13, level: 1, rarity: 6, characterId: targetCharacter, parentId: sourceCharacter },
  ];
}

const episodeUpgrade = { sourceCardId: 1, targetCardId: 5001 };
const episodeCatalog = episodeCatalogue(1, 5001, 1, 5001);
const episodeRequirements = episodeCatalog[0].growth.upgrades[0].requirements;
const episodeBinder = rareMaterials(episodeRequirements, 1952);
const episodeConsumed = [[1961, 10], [1976, 15], [1991, 15], [1996, 5], [2001, 5]]
  .flatMap(([last, count]) => Array.from({ length: count }, (_, i) => last - i));
const episodeCommand = '000f0000138900000001';
// Captured from the original Evarist Episode exchange, after four genuine SC56 updates.
const episodeAccepted = growthPacket(5001, 2002, episodeConsumed);
const episodeRejected = '000e00000013890000000000000000';

test('original Evarist Episode applies the exact five Binder groups after SC14 and preserves the equipped copy', async t => {
  const binder = [...unchanged, ...episodeBinder];
  const { session, feed, writes, deck, catalogReads } = authenticatedDeck(t, { binder, catalog: episodeCatalog });
  const initial = session.initialData.deckCollection;
  const items = session.readAvatarItems();
  const rejected = assert.rejects(session.levelUpLobbyDeckCard(episodeUpgrade), { kind: 'deck-growth-rejected' });
  await tick();
  feed(episodeRejected);
  await rejected;
  assert.equal(session.initialData.deckCollection, initial);

  const receipts = [];
  const exchange = session.levelUpLobbyDeckCard(episodeUpgrade, { onReceipt: receipt => receipts.push(receipt) });
  await tick();
  assert.deepEqual(writes, [episodeCommand, episodeCommand]);
  assert.deepEqual(catalogReads, [[1, 5001], [1, 5001]]);
  feed(...Array(4).fill(emptyAchievementUpdate));
  assert.equal(session.initialData.deckCollection, initial);
  assert.deepEqual(receipts, []);
  feed(episodeAccepted);
  const expected = { ...episodeUpgrade, inventoryId: 2002, consumedInventoryIds: episodeConsumed };
  assert.deepEqual(await exchange, expected);
  assert.deepEqual(receipts, [expected]);
  assert.equal(session.initialData.deckCollection.deck, deck);
  assert.deepEqual(session.initialData.deckCollection.binder, [...unchanged, { cardId: 5001, inventoryId: 2002 }]);
  assert.equal(session.readAvatarItems(), items);
  assert.deepEqual([session.initialData.avatar.gems, session.initialData.avatar.energy], [1000, 5]);
});

test('original Sherry Episode accepts the same four fragment groups and preserves her equipped copy', async t => {
  const catalog = episodeCatalogue(101, 5101, 11, 5011);
  catalog[0].rarity = 5;
  const binder = [...laterRareUnchanged, ...rareMaterials(catalog[0].growth.upgrades[0].requirements, 1953)];
  const decks = [{ index: 1, status: 0, cards: [{ inventoryId: 1952, cardId: 101, position: 0 }] }];
  const { session, feed, writes } = authenticatedDeck(t, { binder, catalog, decks });
  const upgrade = { sourceCardId: 101, targetCardId: 5101 };
  const exchange = session.levelUpLobbyDeckCard(upgrade);
  await tick();
  assert.deepEqual(writes, ['000f000013ed00000065']);
  const consumedInventoryIds = episodeConsumed.map(id => id + 1); // The captured Sherry fixture's allocation starts one ID later.
  feed(...Array(4).fill(emptyAchievementUpdate), growthPacket(5101, 2003, consumedInventoryIds));
  assert.deepEqual(await exchange, { ...upgrade, inventoryId: 2003, consumedInventoryIds });
  assert.equal(session.initialData.deckChoices, decks);
  assert.deepEqual(session.initialData.deckCollection.binder, [...laterRareUnchanged, { inventoryId: 2003, cardId: 5101 }]);
});

test('an Episode request with a missing group or insufficient batch stock sends no packet', async t => {
  const binder = [...unchanged, ...episodeBinder.slice(0, -1), { cardId: 10021, inventoryId: 2100 }];
  const { session, feed, writes } = authenticatedDeck(t, { binder, catalog: episodeCatalog });
  await assert.rejects(session.levelUpLobbyDeckCard(episodeUpgrade), { kind: 'deck-growth-unavailable' });
  feed('001f000008350000271a'); // Legitimate physical #10010 arrives in Binder, enough for one exchange only.
  await assert.rejects(session.levelUpLobbyDeckCard({ ...episodeUpgrade, quantity: 2 }), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, []);
});

test('unsupported Episode targets, a mismatched parent, Artifact kind and conflicting flags send no packet', async t => {
  const catalog = structuredClone(episodeCatalog);
  const { session, writes } = authenticatedDeck(t, { binder: episodeBinder, catalog });
  for (const target of [{ parentId: 11 }, { kind: 10 }, { level: 2 }]) {
    catalog[1] = { ...episodeCatalog[1], ...target };
    await assert.rejects(session.levelUpLobbyDeckCard(episodeUpgrade), { kind: 'deck-growth-unavailable' });
  }
  const original = structuredClone(catalog[0].growth.upgrades[0]);
  catalog[1] = { ...episodeCatalog[1], id: 5002, level: 2, rarity: 7 };
  catalog[0].growth.upgrades = [{ ...original, cardId: 5002 }];
  await assert.rejects(session.levelUpLobbyDeckCard({ ...episodeUpgrade, targetCardId: 5002 }), { kind: 'deck-growth-unavailable' });
  catalog[1] = episodeCatalog[1];
  catalog[0].growth.upgrades = [{ ...original, rareLevelUp: true }];
  await assert.rejects(session.levelUpLobbyDeckCard(episodeUpgrade), { kind: 'deck-growth-unavailable' });
  catalog[0].growth.upgrades = [{ ...original, requirements: [original.requirements[0], ...original.requirements.slice(1).reverse()] }];
  await assert.rejects(session.levelUpLobbyDeckCard(episodeUpgrade), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, []);
});

function monsterCoinCatalog() {
  return [
    ...[1001, 1002, 1003].map((id, index) => ({
      id, kind: 1, level: index + 1, characterId: 101,
      growth: { upgrades: [[10001 + index, [[id, 1]]], [10004, [[id, 3]]], [10005, [[1001, 1], [1002, 1], [1003, 1]]]]
        .map(([cardId, recipe]) => ({ cardId, requirements: recipe.map(([cardId, count]) => ({ cardId, count })),
          standardLevelUp: false, monsterConversion: true, chainCount: 0 })) },
    })),
    ...[10001, 10002, 10003, 10004, 10005].map(id => ({ id, kind: 2, level: 0 })),
  ];
}

const monsterDecks = [{ index: 1, status: 0, cards: [
  { inventoryId: 1947, cardId: 21, position: 0 }, { inventoryId: 1952, cardId: 1002, position: 1 },
] }];
const monsterBinder = [[1948, 1], [1949, 22], [1950, 31], [1951, 1004], [1953, 1001], [1954, 1001],
  [1955, 1002], [1956, 1002], [1957, 1002], [1958, 1002], [1959, 1003]]
  .map(([inventoryId, cardId]) => Object.freeze({ inventoryId, cardId }));
// Original stock CS15/SC14 captures, including all five ordinary monster coin targets.
const monsterExchanges = {
  ironGoldPlatinum: [
    [1001, 10001, '000f00002711000003e9', '000e0100002711000007a80000000431393534', 1960, [1954]],
    [1002, 10004, '000f00002714000003ea', '000e0100002714000007a90000000e313935382c313935372c31393536', 1961, [1958, 1957, 1956]],
    [1003, 10005, '000f00002715000003eb', '000e0100002715000007aa0000000e313935332c313935352c31393539', 1962, [1953, 1955, 1959]],
  ],
  bronzeSilver: [
    [1002, 10002, '000f00002712000003ea', '000e0100002712000007a80000000431393538', 1960, [1958]],
    [1003, 10003, '000f00002713000003eb', '000e0100002713000007a90000000431393539', 1961, [1959]],
  ],
};

for (const [name, path] of Object.entries(monsterExchanges)) {
  test(`original monster conversion ${name} verifies each physical Binder grant and preserves the equipped monster`, async t => {
    const { session, feed, writes, deck } = authenticatedDeck(t, { binder: monsterBinder, catalog: monsterCoinCatalog(), decks: monsterDecks });
    const items = session.readAvatarItems();
    let binder = monsterBinder;
    const expectedWrites = [];
    for (const [sourceCardId, targetCardId, command, raw, inventoryId, consumedInventoryIds] of path) {
      const exchange = session.levelUpLobbyDeckCard({ sourceCardId, targetCardId });
      await tick();
      expectedWrites.push(command);
      assert.deepEqual(writes, expectedWrites);
      const before = session.initialData.deckCollection;
      feed(emptyAchievementUpdate, emptyAchievementUpdate);
      assert.equal(session.initialData.deckCollection, before);
      feed(raw);
      assert.deepEqual(await exchange, { sourceCardId, targetCardId, inventoryId, consumedInventoryIds });
      binder = [...binder.filter(row => !consumedInventoryIds.includes(row.inventoryId)), { inventoryId, cardId: targetCardId }];
      assert.deepEqual(session.initialData.deckCollection.binder, binder);
      assert.equal(session.initialData.deckCollection.deck, deck);
      assert.equal(session.initialData.deckChoices, monsterDecks);
    }
    assert.equal(session.readAvatarItems(), items);
    assert.deepEqual([session.initialData.avatar.gems, session.initialData.avatar.energy], [1000, 5]);
  });
}

test('monster conversion uses only complete Binder recipes, and the original Gold rejection leaves ownership unchanged', async t => {
  const binder = monsterBinder.filter(({ inventoryId }) => inventoryId !== 1955 && inventoryId !== 1956);
  const { session, feed, writes } = authenticatedDeck(t, { binder, catalog: monsterCoinCatalog(), decks: monsterDecks });
  const gold = { sourceCardId: 1002, targetCardId: 10004 };
  await assert.rejects(session.levelUpLobbyDeckCard(gold), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, []);
  feed('001f000007a6000003ea'); // Replaying physical #1958 does not add stock.
  assert.equal(session.initialData.deckCollection.binder, binder);
  feed('001f000007a8000003ea'); // A distinct SC31 makes one Gold exchange possible.
  const before = session.initialData.deckCollection;
  const declined = assert.rejects(session.levelUpLobbyDeckCard(gold), { kind: 'deck-growth-rejected' });
  await tick();
  assert.deepEqual(writes, ['000f00002714000003ea']);
  feed('000e00000027140000000000000000');
  await declined;
  assert.equal(session.initialData.deckCollection, before);
  assert.equal(session.getLobbyDeckGrowthState(), 'idle');
});

for (const [sourceCardId, level, characterId, command] of [
  [20053, 5, 2037, '000f0000271400004e55'],
  [20026, 10, 2025, '000f0000271400004e3a'],
]) {
  test(`Lv${level} monster Gold uses three same-master Binder copies and leaves the equipped copy in place`, async t => {
    const targetCardId = 10004;
    const gold = { sourceCardId, targetCardId };
    const equipped = { inventoryId: 1952, cardId: sourceCardId, position: 1 };
    const decks = [{ ...monsterDecks[0], cards: [monsterDecks[0].cards[0], equipped] }];
    const copies = [1953, 1954, 1955].map(inventoryId => ({ inventoryId, cardId: sourceCardId }));
    const trio = [0, 1, 2].map(index => ({ cardId: sourceCardId - level + 1 + index, count: 1 }));
    const catalog = [...monsterCoinCatalog(), { id: sourceCardId, kind: 1, level, characterId, growth: { upgrades: [
      { cardId: 0, requirements: [] },
      { cardId: 10004, monsterConversion: true, requirements: [{ cardId: sourceCardId, count: 3 }] },
      { cardId: 10005, requirements: trio },
    ] } }];
    const { session, feed, writes, deck } = authenticatedDeck(t, { binder: [...unchanged, ...copies.slice(0, 2)], catalog, decks });
    await assert.rejects(session.levelUpLobbyDeckCard(gold), { kind: 'deck-growth-unavailable' });
    for (const unavailableId of [0, 10003, 10005]) {
      await assert.rejects(session.levelUpLobbyDeckCard({ sourceCardId, targetCardId: unavailableId }),
        { kind: 'deck-growth-unavailable' });
    }
    assert.deepEqual(writes, []);
    feed(`001f000007a3${sourceCardId.toString(16).padStart(8, '0')}`);
    const exchange = session.levelUpLobbyDeckCard(gold);
    await tick();
    assert.deepEqual(writes, [command]);
    const consumedInventoryIds = [1955, 1954, 1953];
    feed(growthPacket(targetCardId, 1956, consumedInventoryIds));
    assert.deepEqual(await exchange, { ...gold, inventoryId: 1956, consumedInventoryIds });
    assert.deepEqual(session.initialData.deckCollection.binder, [...unchanged, { inventoryId: 1956, cardId: targetCardId }]);
    assert.equal(session.initialData.deckCollection.deck, deck);
  });
}

test('wrong monster tier, category, ordered recipe or conflicting flags do not send', async t => {
  const catalog = monsterCoinCatalog();
  const { session, writes } = authenticatedDeck(t, { binder: monsterBinder, catalog, decks: monsterDecks });
  const source = catalog[2];
  const [silver, gold, platinum] = source.growth.upgrades;
  source.growth.upgrades = [{ ...silver, cardId: 10001 }, { ...gold, rareLevelUp: true },
    { ...platinum, requirements: platinum.requirements.slice().reverse() }];
  for (const targetCardId of [10001, 10004, 10005]) {
    await assert.rejects(session.levelUpLobbyDeckCard({ sourceCardId: 1003, targetCardId }), { kind: 'deck-growth-unavailable' });
  }
  source.growth.upgrades = [{ ...platinum, monsterConversion: undefined }];
  await assert.rejects(session.levelUpLobbyDeckCard({ sourceCardId: 1003, targetCardId: 10005 }), { kind: 'deck-growth-unavailable' });
  source.growth.upgrades = [platinum];
  catalog[1].characterId = 102;
  await assert.rejects(session.levelUpLobbyDeckCard({ sourceCardId: 1003, targetCardId: 10005 }), { kind: 'deck-growth-unavailable' });
  catalog[1].characterId = 101;
  source.kind = 6;
  await assert.rejects(session.levelUpLobbyDeckCard({ sourceCardId: 1003, targetCardId: 10005 }), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, []);
});

test('a repeat monster family gates on the Flash trio and loses the cards Ruby names', async t => {
  // #1137-1139: RequirementsView previews id - level + 1 onward, CharaCardRequirement.exchange takes #1091-1093.
  const trio = [1101, 1102, 1103].map(cardId => ({ cardId, count: 1 }));
  const consumes = [1001, 1002, 1003].map(cardId => ({ cardId, count: 1 }));
  const platinum = { cardId: 10005, requirements: trio, consumes, standardLevelUp: false, monsterConversion: true, chainCount: 0 };
  const catalog = [...monsterCoinCatalog(),
    ...trio.map(({ cardId }, index) => ({ id: cardId, kind: 1, level: index + 1, characterId: 101, growth: { upgrades: [platinum] } }))];
  const repeats = [[1970, 1101], [1971, 1102], [1972, 1103]].map(([inventoryId, cardId]) => Object.freeze({ inventoryId, cardId }));
  const exchange = { sourceCardId: 1103, targetCardId: 10005 };
  const idle = authenticatedDeck(t, { binder: [...monsterBinder, ...repeats.slice(0, 2)], catalog, decks: monsterDecks });
  await assert.rejects(idle.session.levelUpLobbyDeckCard(exchange), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(idle.writes, []);

  const { session, feed, writes } = authenticatedDeck(t, { binder: [...monsterBinder, ...repeats], catalog, decks: monsterDecks });
  const pending = session.levelUpLobbyDeckCard(exchange);
  await tick();
  assert.deepEqual(writes, ['000f000027150000044f']);
  const consumedInventoryIds = [1954, 1958, 1959];
  feed(growthPacket(10005, 1980, consumedInventoryIds));
  assert.deepEqual(await pending, { ...exchange, inventoryId: 1980, consumedInventoryIds });
  assert.deepEqual(session.initialData.deckCollection.binder,
    [...monsterBinder.filter(row => !consumedInventoryIds.includes(row.inventoryId)), ...repeats, { inventoryId: 1980, cardId: 10005 }]);

  platinum.consumes = [{ cardId: 1001, count: 1 }, { cardId: 1001, count: 1 }];
  await assert.rejects(session.levelUpLobbyDeckCard(exchange), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, ['000f000027150000044f']);
});

for (const [label, consumed] of [['reordered', [1955, 1953, 1959]], ['equipped', [1953, 1952, 1959]]]) {
  test(`a Platinum receipt with ${label} physical materials leaves the pending exchange uncertain`, async t => {
    const { session, feed, writes } = authenticatedDeck(t, { binder: monsterBinder, catalog: monsterCoinCatalog(), decks: monsterDecks });
    const before = session.initialData.deckCollection;
    const exchange = { sourceCardId: 1003, targetCardId: 10005 };
    const rejected = assert.rejects(session.levelUpLobbyDeckCard(exchange), { kind: 'deck-growth-uncertain' });
    await tick();
    const [, , command, accepted] = monsterExchanges.ironGoldPlatinum[2];
    assert.deepEqual(writes, [command]);
    feed(growthPacket(10005, 1962, consumed), accepted);
    await rejected;
    assert.equal(session.initialData.deckCollection, before);
    await assert.rejects(session.levelUpLobbyDeckCard(exchange), { kind: 'deck-growth-uncertain' });
    assert.deepEqual(writes, [command]);
  });
}
