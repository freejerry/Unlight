import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createAchievementRecords } from '../../web-client/achievement-data.js';
import { applySessionKey, encodeCommand } from '../../web-client/wire.js';

const source = new URL('../../web-client/session.js', import.meta.url);
const directory = await mkdtemp(join(tmpdir(), 'unlight-quest-hourglass-'));
let activeSession;
try {
  const code = (await readFile(source, 'utf8')).replace(
    /from '(\.\/[^']+\.js)'/g, (_, path) => `from '${new URL(path, source)}'`,
  );
  const file = join(directory, 'session.mjs');
  await writeFile(file, code + '\nexport { activeSession };\n');
  ({ activeSession } = await import(pathToFileURL(file)));
} finally {
  await rm(directory, { recursive: true, force: true });
}

const KEY = Uint8Array.of(0x12, 0x34, 0x56, 0x78, 0x90, 0xab, 0xcd, 0xef);
const NEGOTIATION = '000000000004373331380000000a61726520796f75206f6b';
const CERTIFICATE = '000100000009636f6e6e65637465640000001173657373696f6e20636f6e6669726d6564';
// Quest request and reply bodies captured from stock Ruby 015d92e4 with inventory 81.
const ACTION_COUNT = '002000000000';
const FOUND_QUEST = '0006000000470000007d000000000000006401000000016e';
const USE_ITEM = '00070000005100000007';
const CLOCK = ['001200000048ffffffff', '00120000004900000000', '00120000004a00000001'];
const CONSUMED = '007f00000051';
const PONG = '0003';

function frame(hex) {
  const body = Buffer.from(hex, 'hex');
  applySessionKey(body, KEY);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([size, body, Buffer.from([10])]);
}

function authenticate(t, { pending = true, itemId = 11 } = {}) {
  const location = globalThis.location;
  const webSocket = globalThis.WebSocket;
  const writes = [];
  let quest;
  globalThis.location = { href: 'http://127.0.0.1:4330/source-login/' };
  globalThis.WebSocket = class QuestSocket {
    static OPEN = 1;
    static CLOSING = 2;

    constructor(url) {
      assert.equal(url.pathname, '/socket/12005');
      quest = this;
      this.readyState = 0;
      queueMicrotask(() => {
        this.readyState = QuestSocket.OPEN;
        this.onopen();
      });
    }

    receive(...replies) {
      const data = Uint8Array.from(Buffer.concat(replies.map(frame))).buffer;
      queueMicrotask(() => {
        if (this.readyState === QuestSocket.OPEN) this.onmessage({ data });
      });
    }

    send(bytes) {
      const body = Buffer.from(bytes.subarray(2, -1));
      if (writes.length) applySessionKey(body, KEY);
      const hex = body.toString('hex');
      writes.push(hex);
      switch (body.readUInt16BE()) {
        case 0:
          assert.deepEqual(bytes, encodeCommand(0, [1]));
          this.receive(NEGOTIATION);
          break;
        case 1:
          assert.deepEqual(bytes, encodeCommand(1, ['yes, ok.', '7318'], KEY));
          this.receive(CERTIFICATE, ACTION_COUNT, FOUND_QUEST);
          break;
        case 2:
          this.close(1000);
          break;
        case 3:
          if (!writes.includes(USE_ITEM)) this.receive(PONG);
          break;
        case 7:
          assert.equal(hex, USE_ITEM);
          break;
        default:
          assert.fail(`Unexpected Quest command ${hex}`);
      }
    }

    close(code) {
      this.readyState = QuestSocket.CLOSING;
      queueMicrotask(() => {
        this.readyState = 3;
        this.onclose?.({ code, wasClean: true });
      });
    }
  };

  const idle = { assertOpen() {}, closed: new Promise(() => {}), async close() {} };
  const rows = [{ inventoryId: 71, questId: 125, status: 1 }];
  if (pending) rows.push(...[72, 73, 74].map(inventoryId => ({ inventoryId, questId: 0, status: 4, findSeconds: 10800 })));
  const items = [
    { inventoryId: 81, itemId, state: 0 },
    { inventoryId: 82, itemId: 12, state: 0 },
  ];
  const session = activeSession(idle, [
    { socket: idle, port: 12002, verified: true }, { socket: idle, port: 12003, verified: true },
  ], 1, KEY.slice(), {
    avatar: { id: 1, energy: 5, energyMax: 5, gems: 142, questDecks: [] },
    questData: { rows, receivedAt: performance.now(), questFlag: 6 },
    avatarItemInventory: items, slotInventory: [],
  }, () => {}, true, [], createAchievementRecords());
  t.after(async () => {
    await session.close();
    globalThis.location = location;
    globalThis.WebSocket = webSocket;
  });
  return { session, writes, receive: (...replies) => quest.receive(...replies) };
}

test('Quest CS7 consumes the actual hourglass after the original timer updates', async (t) => {
  const { session, writes, receive } = authenticate(t);
  const scene = await session.openQuestScene();
  assert.equal(scene.canUseAvatarItem(81), true);
  assert.equal(scene.canUseAvatarItem(82), true);
  const use = scene.useAvatarItem(81, { mapIndex: 7 });
  await tick();
  assert.deepEqual(writes.slice(-2), [USE_ITEM, PONG]);
  receive(...CLOCK, CONSUMED, PONG);
  assert.deepEqual(await use, { inventoryId: 81, itemId: 11 });
  assert.equal(scene.canUseAvatarItem(81), false);
  assert.deepEqual(session.readAvatarItems().rows.map(item => item.inventoryId), [82]);

  const [found, ...searches] = scene.snapshot.rows;
  assert.equal(found.inventoryId, 71);
  assert.equal(found.receivedAt, undefined);
  assert.deepEqual(searches.map(({ inventoryId, findSeconds }) => [inventoryId, findSeconds]), [[72, -1], [73, 0], [74, 1]]);
  assert.deepEqual(searches.map(({ dueAt, receivedAt }) => Math.round(dueAt - receivedAt)), [1000, 1000, 2000]);
});

test('the three-day hourglass uses the captured signed timers and only consumes its own copy', async (t) => {
  const { session, writes, receive } = authenticate(t, { itemId: 12 });
  const scene = await session.openQuestScene();
  assert.equal(scene.canUseAvatarItem(81), true);
  const use = scene.useAvatarItem(81, { mapIndex: 7 });
  await tick();
  assert.deepEqual(writes.slice(-2), [USE_ITEM, PONG]);
  // Quest CS7 on the original greater hourglass with one expired and two sub-second deadlines.
  receive('001200000048fffd4ef0', '00120000004900000000', '00120000004a00000000', CONSUMED, PONG);
  assert.deepEqual(await use, { inventoryId: 81, itemId: 12 });
  assert.deepEqual(session.readAvatarItems().rows.map(({ inventoryId }) => inventoryId), [82]);
  assert.deepEqual(scene.snapshot.rows.slice(1).map(({ findSeconds }) => findSeconds), [-176400, 0, 0]);
});

test('the original silent refusal with no pending search waits for Pong and leaves the hourglass', async (t) => {
  const { session, writes, receive } = authenticate(t, { pending: false });
  const scene = await session.openQuestScene();
  assert.equal(scene.canUseAvatarItem(81), true);
  let settled = false;
  const use = scene.useAvatarItem(81, { mapIndex: 7 }).finally(() => { settled = true; });
  await tick();
  assert.equal(settled, false);
  assert.deepEqual(writes.slice(-2), [USE_ITEM, PONG]);
  receive(PONG);
  assert.equal(await use, null);
  assert.equal(scene.canUseAvatarItem(81), true);
  assert.equal(session.readAvatarItems().rows.length, 2);
});

test('timer updates cannot confirm consumption of a different inventory ID', async (t) => {
  const { session, receive } = authenticate(t);
  const scene = await session.openQuestScene();
  const use = scene.useAvatarItem(81, { mapIndex: 7 });
  const rejected = assert.rejects(use, { kind: 'quest-item-uncertain' });
  await tick();
  receive(...CLOCK, '007f00000052', PONG);
  await rejected;
  assert.equal(scene.canUseAvatarItem(81), false);
  assert.equal(session.readAvatarItems().rows.length, 2);
  assert.equal(scene.snapshot.rows[1].findSeconds, -1);
});
