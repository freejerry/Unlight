import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';
import { createAchievementRecords } from '../../web-client/achievement-data.js';
import { encodeCommand, readReply } from '../../web-client/wire.js';

// Exercise the real post-authenticated session without adding a production test export.
const source = new URL('../../web-client/session.js', import.meta.url);
const directory = await mkdtemp(join(tmpdir(), 'unlight-library-story-'));
const { activeSession, observeLobbyAvatar } = await (async () => {
  try {
    const code = (await readFile(source, 'utf8')).replace(
      /from '(\.\/[^']+\.js)'/g, (_, path) => `from '${new URL(path, source)}'`,
    );
    const file = join(directory, 'session.mjs');
    await writeFile(file, code + '\nexport { activeSession, observeLobbyAvatar };\n');
    return await import(pathToFileURL(file));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
})();

const stories = [
  { id: 1, title: '3395年 「泥濘」', ageNo: '3395_010' },
  { id: 12, title: '3397年 「晚餐會」', ageNo: '3397_011' },
  { id: 44, title: '3398年', ageNo: '3398_000' },
];
const catalog = {
  characters: [{ id: 1 }, { id: 2 }, { id: 3 }], reborn: [{ id: 4001 }], monsters: [{ id: 102 }], stories,
  cards: [
    ...[6, 7, 9].map((id, index) => ({ id, storyId: stories[index].id, kind: 0, characterId: 1, parentId: 1, rarity: id })),
    { id: 11, kind: 0, characterId: 2, parentId: 2, storyId: 0 },
    { id: 21, kind: 0, characterId: 3, parentId: 3, storyId: 0 },
    { id: 1004, kind: 1, characterId: 102, parentId: 102, storyId: 0 },
    { id: 2001, kind: 8, characterId: 4001, parentId: 4001, storyId: 0 },
  ],
};
const direct = '000600000000000c0000';
const chronological = '00060000000000010000';

function packet(story, additions) {
  const body = { bookType: 1, content: '<br>測試內容', image: 'ch01_a.swf', version: 123, ...story, ...additions };
  const int = value => { const bytes = Buffer.alloc(4); bytes.writeInt32BE(value); return bytes; };
  const string = value => { const bytes = Buffer.from(value, 'utf8'); return [int(bytes.length), bytes]; };
  return Buffer.concat([Buffer.from([0, 10]), deflateSync(Buffer.concat([
    int(body.id), int(body.bookType), ...string(body.title), ...string(body.content),
    ...string(body.image), ...string(body.ageNo), int(body.version),
  ]))]);
}

function authenticatedLibrary(t, { items = [
  { inventoryId: 3, itemId: 9, state: 0 },
  { inventoryId: 4, itemId: 501, state: 0 },
  { inventoryId: 5, itemId: 506, state: 1 },
] } = {}) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests.push(url);
    if (url === '/api/deck-character-catalog?ids=1') {
      return Response.json({ cards: [{ id: 1, kind: 0, characterId: 1, parentId: 1, unlightCharacterId: 1, deckCost: 8 }] });
    }
    return Response.json(catalog);
  });
  const writes = [];
  let observer;
  const data = {
    send(command, fields) {
      writes.push(Buffer.from(encodeCommand(command, fields).subarray(2, -1)).toString('hex'));
    },
    observe(commands, receive) {
      assert.ok(commands.length === 1 && [10, 12].includes(commands[0]));
      assert.equal(observer, undefined);
      observer = receive;
      return () => { observer = undefined; };
    },
    assertOpen() {},
    closed: new Promise(() => {}),
    async close() {},
  };
  const auth = { assertOpen() {}, closed: new Promise(() => {}), async close() {} };
  const favoriteWrites = [];
  const portraitWrites = [];
  const deckWrites = [];
  const friendWrites = [];
  let receiveLobby;
  let lobbyObserver;
  let publishLobby;
  const lobby = {
    ...auth,
    send(command, fields) {
      assert.ok([5, 28, 44].includes(command));
      const written = command === 44 ? portraitWrites : command === 5 ? deckWrites : friendWrites;
      written.push(Buffer.from(encodeCommand(command, fields).subarray(2, -1)).toString('hex'));
    },
    async ask(command, fields, replies, { signal, allowOther, onSend }) {
      assert.ok(command === 43 || command === 3);
      assert.deepEqual(replies, command === 43 ? [63] : [35]);
      assert.equal(allowOther, true);
      assert.equal(receiveLobby, undefined);
      const pending = new Promise((resolve, reject) => {
        const aborted = () => reject(signal.reason);
        signal.addEventListener('abort', aborted, { once: true });
        receiveLobby = { replies, receive(reply) {
          signal.removeEventListener('abort', aborted);
          resolve(reply);
        } };
      });
      const written = command === 43 ? favoriteWrites : portraitWrites;
      written.push(Buffer.from(encodeCommand(command, fields).subarray(2, -1)).toString('hex'));
      onSend?.();
      try { return await pending; } finally { receiveLobby = undefined; }
    },
    observe(commands, receive, accepts) {
      assert.equal(lobbyObserver, undefined);
      lobbyObserver = { commands, receive, accepts };
      return () => { lobbyObserver = undefined; };
    },
  };
  const cards = [{ inventoryId: 71, cardId: 7, position: 0 }, { inventoryId: 211, cardId: 21, position: 1 }];
  const deck = { index: 1, cards };
  const revived = { index: 2, cards: [{ inventoryId: 72, cardId: 2001, position: 0 }] };
  const spare = { index: 3, status: 0, cards: [] };
  const session = activeSession(auth, [
    { socket: lobby, port: 12002, verified: true },
    { socket: data, port: 12003, verified: true },
  ], 2, new Uint8Array(32), {
    avatar: { id: 2, favoriteCharaId: 3, questDecks: [] },
    deckCollection: { binder: [{ inventoryId: 73, cardId: 1 }, { inventoryId: 10041, cardId: 1004 }], deck },
    deckChoices: [deck, revived, spare], questData: { rows: [] }, avatarItemInventory: items,
  }, listener => { publishLobby = listener; }, true, [], createAchievementRecords());
  t.after(() => session.close());
  return {
    session, writes, requests, favoriteWrites, portraitWrites, deckWrites, friendWrites,
    feed: bytes => observer?.(readReply(Buffer.from(bytes))),
    feedLobby(bytes) {
      const body = Buffer.from(bytes, 'hex');
      const reply = readReply(body);
      if (receiveLobby?.replies.includes(reply.command)) receiveLobby.receive(reply);
      else if (lobbyObserver?.commands.includes(reply.command)
          && (!lobbyObserver.accepts || lobbyObserver.accepts(readReply(body)))) lobbyObserver.receive(reply);
      else observeLobbyAvatar(reply, publishLobby);
    },
  };
}

test('Library opens the owned and lower-rarity stories and never requests a locked heading', async t => {
  const { session, writes, requests, feed } = authenticatedLibrary(t);
  const metadata = await session.readLibraryCatalog();
  assert.equal(Object.isFrozen(metadata.stories[0]), true);
  await assert.rejects(session.readLibraryStory(44), { kind: 'library-story-unavailable' });
  assert.deepEqual(writes, []);
  const opening = session.readLibraryStory(12);
  await tick();
  assert.deepEqual(writes, [direct]);
  feed(packet(stories[0])); // Exact but stale/nonmatching story ID.
  feed(packet(stories[1], { image: 'ch01_b.swf' }));
  const owned = await opening;
  assert.deepEqual(owned, { ...stories[1], bookType: 1, content: '<br>測試內容', image: 'ch01_b.swf', version: 123 });
  assert.equal(Object.isFrozen(owned), true);
  assert.equal(await session.readLibraryStory(12), owned);
  const inherited = session.readLibraryStory(1);
  await tick();
  assert.deepEqual(writes, [direct, chronological]);
  feed(packet(stories[0]));
  assert.equal((await inherited).id, 1);
  assert.deepEqual(requests, ['/api/library-catalog']);
});

test('closing the view only detaches its reader and cancels a different queued story before send', async t => {
  const { session, writes, feed } = authenticatedLibrary(t);
  const view = new AbortController();
  const queued = new AbortController();
  const first = assert.rejects(session.readLibraryStory(12, { signal: view.signal }), { name: 'AbortError' });
  await tick();
  const different = assert.rejects(session.readLibraryStory(1, { signal: queued.signal }), { name: 'AbortError' });
  await tick();
  view.abort();
  queued.abort();
  await Promise.all([first, different]);
  const reopen = session.readLibraryStory(12);
  feed(packet(stories[1]));
  assert.equal((await reopen).id, 12);
  await tick();
  assert.deepEqual(writes, [direct]);
});

test('an unverified reply cannot settle the story or allow a duplicate same-ID send', async t => {
  const { session, writes, feed } = authenticatedLibrary(t);
  const error = assert.rejects(session.readLibraryStory(12), { kind: 'library-story-uncertain' });
  await tick();
  feed(packet(stories[1], { title: 'Different heading' }));
  await error;
  feed(packet(stories[1]));
  await assert.rejects(session.readLibraryStory(12), { kind: 'library-story-uncertain' });
  assert.deepEqual(writes, [direct]);
  const other = session.readLibraryStory(1);
  await tick();
  feed(packet(stories[1]));
  feed(packet(stories[0]));
  assert.equal((await other).id, 1);
  assert.deepEqual(writes, [direct, chronological]);
});

test('a missing reply expires on the Data deadline, and logout drops another pending read', async t => {
  const { session, writes, feed } = authenticatedLibrary(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const missing = assert.rejects(session.readLibraryStory(12), { kind: 'library-story-uncertain' });
  await tick();
  t.mock.timers.tick(8000);
  await missing;
  feed(packet(stories[1]));
  await assert.rejects(session.readLibraryStory(12), { kind: 'library-story-uncertain' });
  const other = assert.rejects(session.readLibraryStory(1), { kind: 'cancelled' });
  await tick();
  assert.deepEqual(writes, [direct, chronological]);
  await session.close();
  await other;
  await assert.rejects(session.readLibraryStory(1), { kind: 'library-story-unavailable' });
});

test('favorite Character/Reborn choices update only on the exact original Lobby receipts', async t => {
  const { session, favoriteWrites, feedLobby } = authenticatedLibrary(t);
  const updates = [];
  session.subscribeAvatar(avatar => updates.push(avatar.favoriteCharaId));
  for (const unavailable of [2, 3, 102, 0]) {
    await assert.rejects(session.setLibraryFavoriteCharacter(unavailable), { kind: 'library-favorite-unavailable' });
  }
  assert.deepEqual(favoriteWrites, []);
  const view = new AbortController();
  const normal = session.setLibraryFavoriteCharacter(1, { signal: view.signal });
  await tick();
  assert.deepEqual(favoriteWrites, ['002b00000001']);
  assert.equal(session.getLibraryFavoriteState(), 'pending');
  assert.equal(session.initialData.avatar.favoriteCharaId, 3);
  assert.deepEqual(updates, []);
  await assert.rejects(session.setLibraryFavoriteCharacter(4001), { kind: 'busy' });
  view.abort();
  feedLobby('003f00000001');
  assert.deepEqual(await normal, { favoriteCharaId: 1 });
  assert.equal(session.getLibraryFavoriteState(), 'idle');
  assert.deepEqual(updates, [1]);
  await assert.rejects(session.setLibraryFavoriteCharacter(1), { kind: 'library-favorite-unavailable' });

  const revived = session.setLibraryFavoriteCharacter(4001);
  await tick();
  assert.deepEqual(favoriteWrites, ['002b00000001', '002b00000fa1']);
  assert.equal(session.initialData.avatar.favoriteCharaId, 1);
  feedLobby('003f00000fa1');
  assert.deepEqual(await revived, { favoriteCharaId: 4001 });
  assert.deepEqual(updates, [1, 4001]);
});

test('a wrong favorite echo preserves the verified choice and locks further sends', async t => {
  const { session, favoriteWrites, feedLobby } = authenticatedLibrary(t);
  const result = assert.rejects(session.setLibraryFavoriteCharacter(1), { kind: 'library-favorite-uncertain' });
  await tick();
  feedLobby('003f00000fa1');
  await result;
  feedLobby('003f00000001');
  assert.equal(session.initialData.avatar.favoriteCharaId, 3);
  assert.equal(session.getLibraryFavoriteState(), 'uncertain');
  await assert.rejects(session.setLibraryFavoriteCharacter(4001), { kind: 'library-favorite-uncertain' });
  assert.deepEqual(favoriteWrites, ['002b00000001']);
});

test('favorite cancellation before send and timeout after send do not mutate the snapshot', async t => {
  const { session, favoriteWrites } = authenticatedLibrary(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const closed = new AbortController();
  const cancelled = assert.rejects(session.setLibraryFavoriteCharacter(1, { signal: closed.signal }), { name: 'AbortError' });
  closed.abort();
  await cancelled;
  assert.deepEqual(favoriteWrites, []);
  assert.equal(session.getLibraryFavoriteState(), 'idle');

  const timeout = assert.rejects(session.setLibraryFavoriteCharacter(1), { kind: 'library-favorite-uncertain' });
  await tick();
  t.mock.timers.tick(8000);
  await timeout;
  assert.equal(session.initialData.avatar.favoriteCharaId, 3);
  assert.equal(session.getLibraryFavoriteState(), 'uncertain');
  assert.deepEqual(favoriteWrites, ['002b00000001']);
});

test('portrait toggles only the owned physical item after ordered Lobby Pong', async t => {
  const { session, portraitWrites, feedLobby } = authenticatedLibrary(t);
  const initialRows = session.readAvatarItems().rows;
  const projections = [];
  session.subscribeAvatarItems(() => projections.push(session.readLibraryResultPortraits()));
  assert.deepEqual(session.readLibraryResultPortraits(), { 1: 0, 3: 1 });
  for (const [characterId, imageNo] of [[1, 0], [1, 2], [10, 1], [102, 1]]) {
    await assert.rejects(session.setLibraryResultPortrait(characterId, imageNo), { kind: 'library-result-portrait-unavailable' });
  }
  assert.deepEqual(portraitWrites, []);

  const view = new AbortController();
  const enabled = session.setLibraryResultPortrait(1, 1, { signal: view.signal });
  await tick();
  assert.deepEqual(portraitWrites, ['002c0000000100000001', '0003']);
  assert.equal(session.getLibraryResultPortraitState(), 'pending');
  assert.deepEqual(session.readLibraryResultPortraits(), { 1: 0, 3: 1 });
  assert.equal(session.readAvatarItems().rows, initialRows);
  await assert.rejects(session.setLibraryResultPortrait(1, 1), { kind: 'busy' });
  view.abort();
  feedLobby('0023');
  assert.deepEqual(await enabled, { characterId: 1, imageNo: 1 });
  assert.equal(session.getLibraryResultPortraitState(), 'idle');
  assert.equal(session.readAvatarItems().rows[0], initialRows[0]);
  assert.equal(session.readAvatarItems().rows[2], initialRows[2]);
  assert.deepEqual(session.readAvatarItems().rows[1], { inventoryId: 4, itemId: 501, state: 1 });

  const restored = session.setLibraryResultPortrait(1, 0);
  await tick();
  assert.deepEqual(portraitWrites, ['002c0000000100000001', '0003', '002c0000000100000000', '0003']);
  assert.deepEqual(session.readLibraryResultPortraits(), { 1: 1, 3: 1 });
  feedLobby('0023');
  assert.deepEqual(await restored, { characterId: 1, imageNo: 0 });
  assert.deepEqual(session.readAvatarItems().rows, initialRows);
  assert.deepEqual(projections, [{ 1: 0, 3: 1 }, { 1: 1, 3: 1 }, { 1: 0, 3: 1 }]);
});

for (const receipt of ['error', 'malformed Pong', 'timeout']) {
  test(`portrait ${receipt} preserves the previous choice and prevents another send`, async t => {
    const { session, portraitWrites, feedLobby } = authenticatedLibrary(t);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const pending = assert.rejects(session.setLibraryResultPortrait(1, 1), { kind: 'library-result-portrait-uncertain' });
    await tick();
    if (receipt === 'error') {
      feedLobby('002200000014');
      feedLobby('0023');
    } else if (receipt === 'malformed Pong') feedLobby('002300');
    else t.mock.timers.tick(8000);
    await pending;
    feedLobby('0023');
    assert.deepEqual(session.readLibraryResultPortraits(), { 1: 0, 3: 1 });
    assert.equal(session.getLibraryResultPortraitState(), 'uncertain');
    await assert.rejects(session.setLibraryResultPortrait(1, 1), { kind: 'library-result-portrait-uncertain' });
    assert.deepEqual(portraitWrites, ['002c0000000100000001', '0003']);
  });
}

test('portrait ignores conflicting historical duplicate states and an unknown item profile', async t => {
  const { session, portraitWrites } = authenticatedLibrary(t, { items: [
    { inventoryId: 4, itemId: 501, state: 0 }, { inventoryId: 5, itemId: 501, state: 1 },
  ] });
  assert.deepEqual(session.readLibraryResultPortraits(), {});
  await assert.rejects(session.setLibraryResultPortrait(1, 1), { kind: 'library-result-portrait-unavailable' });
  assert.deepEqual(portraitWrites, []);
  await session.close();
  assert.equal(session.readLibraryResultPortraits(), null);
});

test('a delayed prior Deck Pong cannot settle a portrait write', async t => {
  const { session, deckWrites, portraitWrites, feedLobby } = authenticatedLibrary(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const deck = assert.rejects(session.addDeckCard(73, { deckIndex: 3, position: 0, verify: true }),
    { kind: 'deck-edit-uncertain' });
  await tick();
  assert.deepEqual(deckWrites, ['0005000000490000000300000000']);
  feedLobby('0043');
  await tick();
  assert.deepEqual(portraitWrites, ['0003']); // The previous Deck command's fence.
  t.mock.timers.tick(8000);
  await deck;
  const blocked = assert.rejects(session.setLibraryResultPortrait(1, 1), { kind: 'library-result-portrait-uncertain' });
  await tick();
  feedLobby('0023');
  await blocked;
  assert.deepEqual(portraitWrites, ['0003']);
  assert.deepEqual(session.readLibraryResultPortraits(), { 1: 0, 3: 1 });
});

test('a portrait completion retains a genuine unrelated item grant received before Pong', async t => {
  const { session, feedLobby } = authenticatedLibrary(t);
  const selected = session.setLibraryResultPortrait(1, 1);
  await tick();
  feedLobby('001b0000000600000003');
  assert.deepEqual(session.readLibraryResultPortraits(), { 1: 0, 3: 1 });
  const unrelated = session.readAvatarItems().rows.find(row => row.inventoryId === 6);
  assert.deepEqual(unrelated, { inventoryId: 6, itemId: 3, state: 0 });
  feedLobby('0023');
  await selected;
  assert.deepEqual(session.readLibraryResultPortraits(), { 1: 1, 3: 1 });
  assert.equal(session.readAvatarItems().rows.find(row => row.inventoryId === 6), unrelated);
});

test('an original late friend refusal does not reject the portrait or interrupt friend recovery', async t => {
  const { session, feed, feedLobby, friendWrites } = authenticatedLibrary(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const friends = session.readLobbyFriendPage(1, 0);
  await tick();
  // Data SC12: player3/avatar9 incoming, blank private account name, page1 offset0 and one request.
  feed(Buffer.from('000c000000013300000001390000000131000000000000000100000000000000000000000000000001', 'hex'));
  const { rows: [row] } = await friends;
  const timedOut = assert.rejects(session.changeLobbyFriend('accept', row), { kind: 'friend-write-uncertain' });
  await tick();
  assert.deepEqual(friendWrites, ['001c00000003']);
  t.mock.timers.tick(8000);
  await timedOut;

  const portrait = session.setLibraryResultPortrait(1, 1).catch(error => error);
  await tick();
  feedLobby('00220000003d');
  assert.equal(session.getLobbyFriendWriteState(), 'idle');
  feedLobby('0023');
  assert.deepEqual(await portrait, { characterId: 1, imageNo: 1 });
});
