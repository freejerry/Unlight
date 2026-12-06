import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { createAchievementRecords } from '../../web-client/achievement-data.js';
import { applySessionKey, encodeCommand, readReply } from '../../web-client/wire.js';

const source = new URL('../../web-client/session.js', import.meta.url);
const directory = await mkdtemp(join(tmpdir(), 'unlight-quest-lobby-ap-'));
let activeSession, observeLobbyAvatar;
try {
  const code = (await readFile(source, 'utf8')).replace(
    /from '(\.\/[^']+\.js)'/g, (_, path) => `from '${new URL(path, source)}'`,
  );
  const file = join(directory, 'session.mjs');
  await writeFile(file, code + '\nexport { activeSession, observeLobbyAvatar };\n');
  ({ activeSession, observeLobbyAvatar } = await import(pathToFileURL(file)));
} finally {
  await rm(directory, { recursive: true, force: true });
}

const KEY = Uint8Array.of(0x12, 0x34, 0x56, 0x78, 0x90, 0xab, 0xcd, 0xef);
const NEGOTIATION = '000000000004373331380000000a61726520796f75206f6b';
const CERTIFICATE = '000100000009636f6e6e65637465640000001173657373696f6e20636f6e6669726d6564';
const ACTION_COUNT = '002000000000';
const FOUND_QUEST = '00060000004700000001000000000000006401000000016e';
const USE_ITEM = '001200000051';
const REFRESH = '0011';
const CONSUMED = '001c00000051';
const PONG = '0003';
const QUEST_SEARCH_RESULT = '000600000048000000000000000a0000006400000000016e';

function ap(energy, remaining) {
  return '0011' + energy.toString(16).padStart(8, '0') + remaining.toString(16).padStart(8, '0');
}

function refresh(energy, remaining) {
  return [ap(energy, remaining), '002a03', '001700000000', '001800000001'];
}

function frame(hex) {
  const body = Buffer.from(hex, 'hex');
  applySessionKey(body, KEY);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([size, body, Buffer.from([10])]);
}

function authenticate(t, { energy = 2, itemId = 1 } = {}) {
  const location = globalThis.location;
  const webSocket = globalThis.WebSocket;
  const writes = [];
  let publishLobby;
  const lobbyWrites = [];
  globalThis.location = { href: 'http://127.0.0.1:4330/source-login/' };
  globalThis.WebSocket = class QuestSocket {
    static OPEN = 1;
    static CLOSING = 2;

    constructor(url) {
      assert.equal(url.pathname, '/socket/12005');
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
          this.receive(PONG);
          break;
        case 5:
          assert.equal(hex, '0005000000010000000a');
          this.receive(QUEST_SEARCH_RESULT, '00040000000200000708');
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
  const lobby = {
    ...idle,
    send(command, fields) {
      lobbyWrites.push(Buffer.from(encodeCommand(command, fields).subarray(2, -1)).toString('hex'));
    },
  };
  const items = [
    { inventoryId: 81, itemId, state: 0 },
    { inventoryId: 82, itemId: 12, state: 0 },
  ];
  const session = activeSession(idle, [
    { socket: lobby, port: 12002, verified: true }, { socket: idle, port: 12003, verified: true },
  ], 1, KEY.slice(), {
    avatar: { id: 1, level: 10, energy, energyMax: 5, gems: 142, questDecks: [] },
    questData: { rows: [], receivedAt: performance.now(), questFlag: 0 },
    avatarItemInventory: items, slotInventory: [],
  }, listener => { publishLobby = listener; }, true, [], createAchievementRecords());
  t.after(async () => {
    await session.close();
    globalThis.location = location;
    globalThis.WebSocket = webSocket;
  });
  return {
    session, lobbyWrites, writes,
    receive(...replies) {
      for (const hex of replies) observeLobbyAvatar(readReply(Buffer.from(hex, 'hex')), publishLobby);
    },
  };
}

test('Quest BASIS potion waits for its exact Lobby inventory receipt and ordered AP read', async (t) => {
  const { session, lobbyWrites, writes, receive } = authenticate(t, { energy: 4 });
  assert.equal(session.refreshLobbyAvatar(), true);
  const scene = await session.openQuestScene();
  await scene.search(1, 10);
  assert.equal(scene.snapshot.energy, 2);
  assert.equal(scene.canUseAvatarItem(81), true);
  const questWrites = writes.slice();
  const use = scene.useAvatarItem(81, { mapIndex: 7 });
  await tick();
  assert.deepEqual(lobbyWrites, [REFRESH, USE_ITEM, REFRESH]);
  assert.deepEqual(writes, questWrites);
  receive(...refresh(4, 1600));
  assert.equal(scene.snapshot.energy, 2);
  receive(ap(5, 0), CONSUMED);
  assert.equal(scene.snapshot.energy, 2);
  assert.equal(scene.canUseAvatarItem(81), false);
  receive(...refresh(5, 0), ap(1, 1000));
  assert.deepEqual(await use, { inventoryId: 81, itemId: 1 });
  assert.equal(scene.snapshot.energy, 5);
  assert.deepEqual(session.readAvatarItems().rows.map(item => item.inventoryId), [82]);
});

for (const [itemId, energy, remaining] of [[2, 5, 0], [3, 7, 1799]]) {
  test(`Quest ordinary potion ${itemId} is silently refused with AP at or above cap`, async (t) => {
    const { session, lobbyWrites, receive } = authenticate(t, { energy, itemId });
    const scene = await session.openQuestScene();
    assert.equal(scene.canUseAvatarItem(81), true);
    const use = scene.useAvatarItem(81);
    await tick();
    assert.deepEqual(lobbyWrites, [USE_ITEM, REFRESH]);
    receive(...refresh(energy, remaining));
    assert.equal(await use, null);
    assert.equal(scene.snapshot.energy, energy);
    assert.equal(scene.canUseAvatarItem(81), true);
  });
}

test('a queued pre-use Lobby refresh can reach the cap without taking over Quest AP', async (t) => {
  const { session, receive } = authenticate(t, { energy: 4 });
  assert.equal(session.refreshLobbyAvatar(), true);
  const scene = await session.openQuestScene();
  const use = scene.useAvatarItem(81);
  await tick();
  receive(...refresh(5, 0));
  assert.equal(scene.snapshot.energy, 4);
  receive(...refresh(5, 0));
  assert.equal(await use, null);
  assert.equal(scene.snapshot.energy, 5);
  assert.equal(scene.canUseAvatarItem(81), true);
});

test('Quest potion 38 is consumed when AP is already above the cap', async (t) => {
  const { session, lobbyWrites, receive } = authenticate(t, { energy: 7, itemId: 38 });
  const scene = await session.openQuestScene();
  const use = scene.useAvatarItem(81);
  await tick();
  assert.deepEqual(lobbyWrites, [USE_ITEM, REFRESH]);
  receive(ap(57, 1799), CONSUMED, ...refresh(57, 1799));
  assert.deepEqual(await use, { inventoryId: 81, itemId: 38 });
  assert.equal(scene.snapshot.energy, 57);
});

test('AP reaching the cap does not confirm a below-cap potion without its Lobby SC28', async (t) => {
  const { session, receive } = authenticate(t);
  const scene = await session.openQuestScene();
  const use = scene.useAvatarItem(81);
  const rejected = assert.rejects(use, { kind: 'quest-item-uncertain' });
  await tick();
  receive(ap(5, 0), ...refresh(5, 0));
  await rejected;
  assert.equal(scene.snapshot.energy, 2);
  assert.equal(scene.canUseAvatarItem(81), false);
  assert.equal(session.readAvatarItems().rows.length, 2);
});
