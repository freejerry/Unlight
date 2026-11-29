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
const { activeSession } = await (async () => {
  try {
    const code = (await readFile(source, 'utf8')).replace(
      /from '(\.\/[^']+\.js)'/g, (_, path) => `from '${new URL(path, source)}'`,
    );
    const file = join(directory, 'session.mjs');
    await writeFile(file, code + '\nexport { activeSession };\n');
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

function authenticatedLibrary(t) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    requests.push(url);
    return Response.json(catalog);
  });
  const writes = [];
  let observer;
  const data = {
    send(command, fields) {
      writes.push(Buffer.from(encodeCommand(command, fields).subarray(2, -1)).toString('hex'));
    },
    observe(commands, receive) {
      assert.deepEqual(commands, [10]);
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
  let receiveFavorite;
  const lobby = {
    ...auth,
    async ask(command, fields, replies, { signal, allowOther, onSend }) {
      assert.equal(command, 43);
      assert.deepEqual(replies, [63]);
      assert.equal(allowOther, true);
      assert.equal(receiveFavorite, undefined);
      const pending = new Promise((resolve, reject) => {
        const aborted = () => reject(signal.reason);
        signal.addEventListener('abort', aborted, { once: true });
        receiveFavorite = bytes => {
          signal.removeEventListener('abort', aborted);
          resolve(readReply(Buffer.from(bytes, 'hex')));
        };
      });
      favoriteWrites.push(Buffer.from(encodeCommand(command, fields).subarray(2, -1)).toString('hex'));
      onSend();
      try { return await pending; } finally { receiveFavorite = undefined; }
    },
  };
  const cards = [{ inventoryId: 71, cardId: 7, position: 0 }, { inventoryId: 211, cardId: 21, position: 1 }];
  const deck = { index: 1, cards };
  const revived = { index: 2, cards: [{ inventoryId: 72, cardId: 2001, position: 0 }] };
  const session = activeSession(auth, [
    { socket: lobby, port: 12002, verified: true },
    { socket: data, port: 12003, verified: true },
  ], 2, new Uint8Array(32), {
    avatar: { id: 2, favoriteCharaId: 3, questDecks: [] },
    deckCollection: { binder: [{ inventoryId: 10041, cardId: 1004 }], deck }, deckChoices: [deck, revived],
  }, () => {}, true, [], createAchievementRecords());
  t.after(() => session.close());
  return {
    session, writes, requests, favoriteWrites, feed: bytes => observer?.(readReply(Buffer.from(bytes))),
    feedFavorite: bytes => receiveFavorite?.(bytes),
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
  const { session, favoriteWrites, feedFavorite } = authenticatedLibrary(t);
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
  feedFavorite('003f00000001');
  assert.deepEqual(await normal, { favoriteCharaId: 1 });
  assert.equal(session.getLibraryFavoriteState(), 'idle');
  assert.deepEqual(updates, [1]);
  await assert.rejects(session.setLibraryFavoriteCharacter(1), { kind: 'library-favorite-unavailable' });

  const revived = session.setLibraryFavoriteCharacter(4001);
  await tick();
  assert.deepEqual(favoriteWrites, ['002b00000001', '002b00000fa1']);
  assert.equal(session.initialData.avatar.favoriteCharaId, 1);
  feedFavorite('003f00000fa1');
  assert.deepEqual(await revived, { favoriteCharaId: 4001 });
  assert.deepEqual(updates, [1, 4001]);
});

test('a wrong favorite echo preserves the verified choice and locks further sends', async t => {
  const { session, favoriteWrites, feedFavorite } = authenticatedLibrary(t);
  const result = assert.rejects(session.setLibraryFavoriteCharacter(1), { kind: 'library-favorite-uncertain' });
  await tick();
  feedFavorite('003f00000fa1');
  await result;
  feedFavorite('003f00000001');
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
