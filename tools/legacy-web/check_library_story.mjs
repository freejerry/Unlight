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
  characters: [], reborn: [], monsters: [], stories,
  cards: [6, 7, 9].map((id, index) => ({
    id, storyId: stories[index].id, kind: 0, characterId: 1, parentId: 1, rarity: id,
  })),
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
  const cards = [{ inventoryId: 71, cardId: 7, position: 0 }];
  const deck = { index: 1, cards };
  const session = activeSession(auth, [
    { socket: auth, port: 12002, verified: true },
    { socket: data, port: 12003, verified: true },
  ], 2, new Uint8Array(32), {
    avatar: { id: 2, questDecks: [] }, deckCollection: { binder: [], deck }, deckChoices: [deck],
  }, () => {}, true, [], createAchievementRecords());
  t.after(() => session.close());
  return { session, writes, requests, feed: bytes => observer?.(readReply(Buffer.from(bytes))) };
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
