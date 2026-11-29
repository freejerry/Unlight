import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createAchievementRecords } from '../../web-client/achievement-data.js';
import { encodeCommand, readReply } from '../../web-client/wire.js';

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

function authenticatedDeck(t, { binder = [...unchanged, ...materials], standardLevelUp = true } = {}) {
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/api/deck-character-catalog?ids=1%2C2');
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
    async ask(opcode, fields, replies, { signal, allowOther, onSend }) {
      assert.deepEqual(replies, [14]);
      assert.equal(allowOther, true);
      assert.equal(receive, undefined);
      let aborted;
      const pending = new Promise((resolve, reject) => {
        aborted = () => reject(signal.reason);
        signal.addEventListener('abort', aborted, { once: true });
        receive = resolve;
      });
      writes.push(Buffer.from(encodeCommand(opcode, fields).subarray(2, -1)).toString('hex'));
      onSend();
      try { return await pending; } finally {
        receive = undefined;
        signal.removeEventListener('abort', aborted);
      }
    },
  };
  const deck = Object.freeze({ index: 1, name: 'Deck 1', status: 0,
    cards: Object.freeze([{ inventoryId: 1948, cardId: 1, position: 0 }]) });
  const session = activeSession(auth, [
    { socket: lobby, port: 12002, verified: true }, { socket: auth, port: 12003, verified: true },
  ], 3, new Uint8Array(32), {
    avatar: { id: 2, energy: 5, energyMax: 5, gems: 1000, questDecks: [] }, questData: { rows: [] },
    deckCollection: Object.freeze({ deck, binder: Object.freeze(binder) }), deckChoices: [deck],
    avatarItemInventory: [{ inventoryId: 3, itemId: 9, state: 0 }], slotInventory: [],
  }, listener => { publishLobby = listener; }, true, [], createAchievementRecords());
  t.after(() => session.close());
  return {
    session, writes, deck,
    feed(...hex) {
      for (const packet of hex) {
        const reply = readReply(Buffer.from(packet, 'hex'));
        if (reply.command === 14 && receive) receive(reply);
        else observeLobbyAvatar(reply, publishLobby);
      }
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

test('an authored branch outside ordinary Lv1 → Lv2 writes nothing', async t => {
  const { session, writes } = authenticatedDeck(t, { standardLevelUp: false });
  await assert.rejects(session.levelUpLobbyDeckCard(upgrade), { kind: 'deck-growth-unavailable' });
  assert.deepEqual(writes, []);
});
