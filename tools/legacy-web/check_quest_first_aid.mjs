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
const directory = await mkdtemp(join(tmpdir(), 'unlight-quest-first-aid-'));
let activeSession;
let rewardKey;
try {
  const code = (await readFile(source, 'utf8')).replace(
    /from '(\.\/[^']+\.js)'/g, (_, path) => `from '${new URL(path, source)}'`,
  );
  const file = join(directory, 'session.mjs');
  await writeFile(file, code + '\nexport { activeSession };\n');
  ({ activeSession } = await import(pathToFileURL(file)));
  const treasureSource = new URL('../../source-login/quest-treasure-panel.js', import.meta.url);
  const treasureCode = (await readFile(treasureSource, 'utf8')).replace(
    /from '(\.\/[^']+\.js)'/g, (_, path) => `from '${new URL(path, treasureSource)}'`,
  );
  const treasureFile = join(directory, 'quest-treasure-panel.mjs');
  await writeFile(treasureFile, treasureCode + '\nexport { rewardKey };\n');
  ({ rewardKey } = await import(pathToFileURL(treasureFile)));
} finally {
  await rm(directory, { recursive: true, force: true });
}

const KEY = Uint8Array.of(0x12, 0x34, 0x56, 0x78, 0x90, 0xab, 0xcd, 0xef);
const NEGOTIATION = '000000000004373331380000000a61726520796f75206f6b';
const CERTIFICATE = '000100000009636f6e6e65637465640000001173657373696f6e20636f6e6669726d6564';
const PONG = '0003';
const ACTION_COUNT = '002000000000';
// Matched original 015d92e4 and Rust d551e32e, quest-first-aid-parity/expected.json.
const ACTIVE_Q32 = '00060000004700000020000000000000006402000000016e';
const FOUND_Q32 = '00060000004700000020000000000000006401000000016e';
const SECOND_ACTIVE = '00060000004800000020000000000000006402000000016e';
const OTHER_UNSTARTED_Q32 = '00060000006300000020000000000000006401000000016e';
// Matched Quest replies and wire-order from quest-restart-door-parity/expected.json.
const DOOR_RESTART = ['00140102000000', '00130000004700000000', '0011000000470200000020'];
const FIRST_AID = [
  [13, 81, '001401020b0300', '007f00000051', [11, 3, 0]],
  [14, 82, '00140102090100', '007f00000052', [9, 1, 0]],
  [15, 83, '00140102070000', '007f00000053', [7, 0, 0]],
  [16, 84, '00140102020000', '007f00000054', [2, 0, 0]],
  [17, 85, '00140102000000', '007f00000055', [0, 0, 0]],
];

function frame(hex) {
  const body = Buffer.from(hex, 'hex');
  applySessionKey(body, KEY);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(body.length);
  return Buffer.concat([size, body, Buffer.from([10])]);
}

function useBody(inventoryId) {
  return '0007' + inventoryId.toString(16).padStart(8, '0') + '00000004';
}

async function openScene(t, {
  itemId = 13, inventoryId = 81, start = false, twoDecks = false, route = false, worldMap = false,
  questFlag = 4, questClearNum, heartbeat = false, emptyQuestInventory = false, questCapacity = 5, replay, avatarItems,
} = {}) {
  let quest;
  let pulse;
  if (heartbeat) {
    t.mock.method(globalThis, 'setInterval', (callback) => {
      pulse = callback;
      return 0;
    });
  }
  const moonFixture = itemId === 33 || itemId === 34;
  let holdPong = false;
  let firstLandVisits = 0;
  const remaining = replay?.steps.slice();
  const writes = [];
  const location = globalThis.location;
  const webSocket = globalThis.WebSocket;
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
      writes.push(body.toString('hex'));
      const opcode = body.readUInt16BE();
      if (remaining && opcode > 3) {
        const next = remaining.shift();
        assert.equal(writes.at(-1), next?.[0]);
        if (next[1].length) this.receive(...next[1]);
        return;
      }
      switch (opcode) {
        case 0:
          assert.deepEqual(bytes, encodeCommand(0, [1]));
          this.receive(NEGOTIATION);
          break;
        case 1:
          assert.deepEqual(bytes, encodeCommand(1, ['yes, ok.', '7318'], KEY));
          this.receive(CERTIFICATE, replay?.actionCount ?? ACTION_COUNT,
            ...(emptyQuestInventory ? [] : [start || worldMap ? FOUND_Q32 : ACTIVE_Q32]),
            ...(twoDecks ? [SECOND_ACTIVE] : []), ...(itemId === 21 ? [OTHER_UNSTARTED_Q32] : []));
          break;
        case 2:
          this.close(1000);
          break;
        case 3:
          if (!holdPong) this.receive(PONG);
          break;
        case 7:
          holdPong = true;
          break;
        case 12:
          if (writes.at(-1) === '000c0000004e01') {
            this.receive(moonFixture ? '00110000004e0100002762' : '00110000004e0100002711');
          } else {
            assert.equal(writes.at(-1), '000c0000004d01');
            this.receive('00110000004d0100000006');
          }
          break;
        case 13:
          if (writes.at(-1) === '000d0000004e01') {
            if (moonFixture) this.receive('00040000000100000000', '00110000004e0200002762');
            else this.receive('00040000000300000000', '00110000004e0200002711');
          } else if (writes.at(-1) === '000d0000004d01') {
            this.receive('00040000000300000000', '00110000004d0200000006');
          } else {
            assert.equal(writes.at(-1), '000d0000004701');
            this.receive('00040000000400000000', '0011000000470200000020');
          }
          break;
        case 16:
          assert.ok(route);
          if (body.at(-1) === 1) {
            assert.equal(writes.at(-1), '0010000000470101');
            firstLandVisits += 1;
            const gems = itemId === 21 ? (142 + firstLandVisits * 30).toString(16).padStart(8, '0') : '00000c3a';
            this.receive('008001', '00130000004700000002', '000a' + gems, '001905000000010000001e');
          } else assert.equal(writes.at(-1), '0010000000470105');
          break;
        case 17:
          assert.equal(writes.at(-1), moonFixture ? '00110000004d' : '00110000004e');
          holdPong = true;
          break;
        default:
          assert.fail('Unexpected Quest command ' + writes.at(-1));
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

  const idle = {
    assertOpen() {}, closed: new Promise(() => {}), async close() {},
    async ask() { return { done() {} }; },
  };
  const lobbyWrites = [];
  let receiveLobby;
  const lobby = { ...idle, send(code, fields) { lobbyWrites.push([code, fields]); } };
  const deck = {
    index: 1, name: 'Deck 1', status: start || worldMap ? 0 : 1,
    cards: [10, 21, 31].map((cardId, position) => ({ cardId, position, inventoryId: position + 30 })),
  };
  const otherDeck = { ...deck, index: 2, name: 'Deck 2', status: twoDecks ? 1 : 0 };
  const rows = emptyQuestInventory ? [] : [{ inventoryId: 71, questId: 32, status: start || worldMap ? 1 : 2 }];
  if (twoDecks) rows.push({ inventoryId: 72, questId: 32, status: 2 });
  const items = [{ inventoryId, itemId, state: 0 }];
  if (itemId === 21) {
    rows.push({ inventoryId: 99, questId: 32, status: 1 });
    items.push({ inventoryId: 122, itemId: 21, state: 0 }, { inventoryId: 81, itemId: 13, state: 0 });
  } else if (itemId === 22) {
    items.push({ inventoryId: 125, itemId: 22, state: 0 }, { inventoryId: 81, itemId: 13, state: 0 });
  } else if (itemId === 23) {
    items.push({ inventoryId: 132, itemId: 23, state: 0 }, { inventoryId: 81, itemId: 13, state: 0 });
  } else if (itemId === 24) {
    items.push({ inventoryId: 134, itemId: 24, state: 0 }, { inventoryId: 81, itemId: 13, state: 0 });
  } else if (itemId === 31) items.push({ inventoryId: 135, itemId: 32, state: 0 });
  else if (itemId === 32) items.push({ inventoryId: 134, itemId: 31, state: 0 });
  else if (itemId === 33) items.push({ inventoryId: 139, itemId: 34, state: 0 });
  else if (itemId === 34) items.push({ inventoryId: 138, itemId: 33, state: 0 });
  else items.push({ inventoryId: 95, itemId: 17, state: 0 });
  const canStart = start || ([24, 31, 32, 33, 34, 35, 36].includes(itemId) && worldMap);
  const session = activeSession(idle, [
    { socket: lobby, port: 12002, verified: true }, { socket: idle, port: 12003, verified: true },
  ], 1, KEY.slice(), {
    avatar: { id: 1, energy: 4, energyMax: 5, gems: 142, questDecks: canStart ? [{ index: 1, name: deck.name }] : [] },
    questData: { rows, capacity: questCapacity, receivedAt: performance.now(), questFlag, questClearNum },
    avatarItemInventory: avatarItems ?? items, slotInventory: [], selectedDeck: canStart ? deck : otherDeck,
    ...(replay ? { deckCollection: { binder: [], deck } } : {}),
    deckChoices: [deck, otherDeck],
  }, (callback) => { receiveLobby = callback; }, true, [], createAchievementRecords());
  t.after(async () => {
    await session.close();
    globalThis.location = location;
    globalThis.WebSocket = webSocket;
  });
  const scene = await session.openQuestScene();
  if (start) {
    assert.equal(session.refreshLobbyAvatar(), true);
    await scene.start(71);
  }
  const receive = (...frames) => {
    if (frames.includes(PONG)) holdPong = false;
    quest.receive(...frames);
  };
  return { session, scene, writes, receive, inventoryId, lobbyWrites, receiveLobby, pulse,
    holdNextPong() { holdPong = true; } };
}

test('all five original first-aid receipts change the named deck and consume only the selected copy', async (t) => {
  for (const [itemId, inventoryId, wound, consume, damage] of FIRST_AID) {
    await t.test('item ' + itemId, async (t) => {
      const { scene, session, writes, receive } = await openScene(t, { itemId, inventoryId });
      assert.equal(scene.snapshot.selectedDeck.index, 2);
      assert.equal(scene.canUseAvatarItem(inventoryId), true);
      const use = scene.useAvatarItem(inventoryId, { mapIndex: 4 });
      await tick();
      assert.deepEqual(writes.slice(-2), [useBody(inventoryId), PONG]);
      receive(wound);
      await tick();
      assert.deepEqual(scene.snapshot.questDeckWounds, [{ deckIndex: 1, status: 2, damage }]);
      assert.equal(session.readAvatarItems().rows[0].inventoryId, inventoryId);
      receive(consume, PONG);
      assert.deepEqual(await use, { inventoryId, itemId, deckStates: [{ deckIndex: 1, status: 2, damage }] });
      assert.equal(scene.snapshot.selectedDeck.index, 2);
      assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [95]);
    });
  }
});

test('a healthy party accepts each stock item, remains silent through the guarded Pong and retains the copies', async (t) => {
  for (const [itemId, inventoryId] of FIRST_AID) {
    await t.test('item ' + itemId, async (t) => {
      const { scene, session, writes, receive } = await openScene(t, { itemId, inventoryId });
      let completed = false;
      const use = scene.useAvatarItem(inventoryId, { mapIndex: 4 }).finally(() => { completed = true; });
      await tick();
      assert.equal(completed, false);
      assert.deepEqual(writes.slice(-2), [useBody(inventoryId), PONG]);
      receive(PONG);
      assert.equal(await use, null);
      assert.equal(scene.canUseAvatarItem(inventoryId), true);
      assert.deepEqual(scene.snapshot.questDeckWounds, []);
      assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [inventoryId, 95]);
    });
  }
});

test('two SC20s keep their physical decks, update a current adventure and coexist with an unrelated Lobby refresh', async (t) => {
  const { scene, session, receive, receiveLobby, lobbyWrites } = await openScene(t, { start: true, twoDecks: true });
  assert.equal(scene.snapshot.adventure.state, 'started');
  assert.equal(scene.snapshot.adventure.deckIndex, 1);
  const use = scene.useAvatarItem(81, { mapIndex: 4 });
  await tick();
  await assert.rejects(scene.useAvatarItem(95, { mapIndex: 4 }), { kind: 'busy' });
  assert.equal(session.refreshLobbyAvatar(), false);
  assert.deepEqual(lobbyWrites, [[17, []]]);
  receiveLobby({ gems: 144 }, 25);
  // The second reply is an extra original-shape deck push of the same use.
  receive('00140202000102', FIRST_AID[0][2], FIRST_AID[0][3], PONG);
  const deckStates = [
    { deckIndex: 2, status: 2, damage: [0, 1, 2] },
    { deckIndex: 1, status: 2, damage: [11, 3, 0] },
  ];
  assert.deepEqual((await use).deckStates, deckStates);
  assert.deepEqual(scene.snapshot.adventure.damage, [11, 3, 0]);
  assert.deepEqual(scene.snapshot.questDeckWounds, deckStates);
  assert.equal(session.initialData.avatar.gems, 144);
  assert.equal(scene.snapshot.energy, 4);
});

test('an original missing-inventory SC29 with no wound or consumption is a definitive rejection', async (t) => {
  const { scene, session, receive } = await openScene(t);
  const use = scene.useAvatarItem(81, { mapIndex: 4 });
  const rejected = assert.rejects(use, { kind: 'quest-item-rejected', code: 72 });
  await tick();
  receive('001d00000048', PONG);
  await rejected;
  assert.deepEqual(scene.snapshot.questDeckWounds, []);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [81, 95]);
});

test('wrong or missing replies fail closed on only the named item and named deck', async (t) => {
  const [, , wound, consume] = FIRST_AID[0];
  for (const [name, frames, wounded, consumed] of [
    ['wrong inventory', [wound, '007f0000005f'], true, false],
    ['wrong deck', ['001402020b0300', consume], false, true],
    ['negative wounds', ['00140102ff0300', consume], false, true],
    ['missing consume', [wound], true, false],
    ['missing wound', [consume], false, true],
    ['out of order', [consume, wound], false, true],
  ]) {
    await t.test(name, async (t) => {
      const { scene, session, receive } = await openScene(t);
      const use = scene.useAvatarItem(81, { mapIndex: 4 });
      const rejected = assert.rejects(use, { kind: 'quest-item-uncertain' });
      await tick();
      receive(...frames, PONG);
      await rejected;
      assert.equal(scene.canUseAvatarItem(81), false);
      assert.equal(scene.canUseAvatarItem(95), true);
      assert.deepEqual(scene.snapshot.questDeckWounds, wounded ? [{ deckIndex: 1, status: 2, damage: [11, 3, 0] }] : []);
      assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), consumed ? [95] : [81, 95]);
    });
  }
});

test('after a missing Pong no later request can borrow the old acknowledgement', async (t) => {
  const { scene, session, writes, receive } = await openScene(t);
  const controller = new AbortController();
  const use = scene.useAvatarItem(81, { mapIndex: 4, signal: controller.signal });
  const rejected = assert.rejects(use, { kind: 'quest-item-uncertain' });
  await tick();
  receive(FIRST_AID[0][2], FIRST_AID[0][3]);
  await tick();
  controller.abort();
  await rejected;
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [95]);
  receive(PONG);
  await assert.rejects(scene.useAvatarItem(95, { mapIndex: 4 }), { kind: 'quest-item-uncertain' });
  assert.equal(writes.filter(hex => hex.startsWith('0007')).length, 1);
  assert.equal(writes.filter(hex => hex === PONG).length, 2);
});

test('Pong alone does not prove refusal when every active deck has known wounds', async (t) => {
  const { scene, session, receive } = await openScene(t, { start: true });
  const first = scene.useAvatarItem(81, { mapIndex: 4 });
  await tick();
  receive(FIRST_AID[0][2], FIRST_AID[0][3], PONG);
  await first;
  assert.deepEqual(scene.snapshot.adventure.damage, [11, 3, 0]);
  const second = scene.useAvatarItem(95, { mapIndex: 4 });
  const rejected = assert.rejects(second, { kind: 'quest-item-uncertain' });
  await tick();
  receive(PONG);
  await rejected;
  assert.deepEqual(scene.snapshot.adventure.damage, [11, 3, 0]);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [95]);
  assert.equal(scene.canUseAvatarItem(95), false);
});

function installQ32Route(t) {
  const positions = [
    {
      slot: 1, id: 10, name: '寂靜之丘', caption: '', stage: 6, nextMask: 5, enemyId: 0, eventNo: 0,
      emptyTerrain: false, fixedGemTreasure: { treasureId: 50001, type: 5, slotType: 1, value: 30 },
      nextSlots: [3, 5],
    },
    { slot: 3, id: 304, name: '月光下的泥潭1', caption: '', stage: 3, nextMask: 4, enemyId: 301, nextSlots: [8] },
    { slot: 5, id: 104, name: '通往集落之路1', caption: '', stage: 2, nextMask: 1, enemyId: 101, nextSlots: [6] },
    { slot: 6, id: 10021, name: '黑太子1', caption: '', stage: 0, nextMask: 2, enemyId: 20021, nextSlots: [10] },
    { slot: 8, id: 6, name: '森林小道', caption: '', stage: 1, nextMask: 2, enemyId: 0, nextSlots: [10] },
    { slot: 10, id: 104, name: '通往集落之路1', caption: '', stage: 2, nextMask: 0, enemyId: 101, nextSlots: [] },
  ];
  t.mock.method(globalThis, 'fetch', async (input) => (
    input === '/api/quest-catalog?id=32'
      ? Response.json({ quests: [{ id: 32, mapId: 4, kind: 0, mapClearTarget: 5, positions }] })
      : new Response(null, { status: 404 })
  ));
}

test('between-land first aid is carried into the next authoritative encounter', async (t) => {
  installQ32Route(t);
  const { scene, receive } = await openScene(t, { start: true, route: true });
  await scene.enterLand(1);
  assert.equal(scene.snapshot.adventure.state, 'terrain-reward');
  assert.equal(scene.canUseAvatarItem(81), false);
  await scene.confirmTerrainReward();
  assert.equal(scene.snapshot.adventure.state, 'between-lands');
  const use = scene.useAvatarItem(81, { mapIndex: 4 });
  await tick();
  receive(FIRST_AID[0][2], FIRST_AID[0][3], PONG);
  await use;
  assert.deepEqual(scene.snapshot.adventure.damage, [11, 3, 0]);
  assert.deepEqual(scene.snapshot.adventure.nextLands.map(land => land.slot), [3, 5]);

  const battle = scene.enterLand(5);
  await tick();
  // Original Q32 encounter shape with this test's three-card roster and the verified wounds.
  receive('008005', '0025ffffffff000000034350550000000831302c32312c3331' +
    '00000004313030310000000000000000020b0300000000', '00283706120201');
  const result = await battle;
  assert.deepEqual(result.encounter.playerDamage, [11, 3, 0]);
  assert.equal(scene.snapshot.adventure.state, 'encounter');
  assert.equal(scene.canUseAvatarItem(95), false);
});

async function openDoorScene(t, { traveled = true, twoDecks = false } = {}) {
  installQ32Route(t);
  const fixture = await openScene(t, { start: true, route: true, itemId: 21, inventoryId: 121, twoDecks });
  if (traveled) {
    await fixture.scene.enterLand(1);
    await fixture.scene.confirmTerrainReward();
  }
  return fixture;
}

test('Morpheus Door uses one physical copy and lets the same active quest enter its first land again', async (t) => {
  const { scene, session, receive, writes } = await openDoorScene(t);
  assert.equal(scene.snapshot.adventure.progress, 2);
  assert.equal(scene.snapshot.adventure.restartCount, 0);
  assert.equal(scene.canUseAvatarItem(121), true);
  const firstVisit = scene.snapshot.adventure;
  const firstChest = rewardKey(firstVisit.fixedGemTreasure, null, firstVisit);
  assert.ok(firstChest);
  const unrelated = scene.snapshot.rows.find(row => row.inventoryId === 99);

  const use = scene.useAvatarItem(121, { mapIndex: 4 });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000007900000004', PONG]);
  receive(...DOOR_RESTART);
  await tick();
  assert.equal(scene.snapshot.adventure.state, 'between-lands');
  assert.equal(scene.snapshot.adventure.slot, 1);
  assert.equal(scene.snapshot.adventure.restartCount, 0);
  assert.ok(session.readAvatarItems().rows.some(row => row.inventoryId === 121));
  receive('007f00000079', PONG);
  assert.deepEqual(await use, { inventoryId: 121, itemId: 21, restart: { inventoryId: 71, questId: 32, deckIndex: 1 } });
  assert.deepEqual(scene.snapshot.adventure, {
    inventoryId: 71, questId: 32, deckIndex: 1, state: 'started', slot: null, restartCount: 1,
    progress: 0, encounter: null, finish: null, damage: [0, 0, 0],
    emptyTerrain: false, fixedGemTreasure: null, battle: null,
  });
  assert.deepEqual(scene.snapshot.rows.find(row => row.inventoryId === 99), unrelated);
  assert.equal(scene.snapshot.rows.find(row => row.inventoryId === 71).status, 2);
  assert.equal(scene.snapshot.deckChoices[0].status, 1);
  assert.equal(scene.snapshot.energy, 4);
  assert.equal(session.initialData.avatar.gems, 172);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [81, 122]);

  const atEntrance = scene.useAvatarItem(122, { mapIndex: 4 });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000007a00000004', PONG]);
  receive(PONG);
  assert.equal(await atEntrance, null);
  assert.equal(scene.snapshot.adventure.restartCount, 1);
  assert.equal(scene.canUseAvatarItem(122), true);
  await scene.enterLand(1);
  assert.equal(scene.snapshot.adventure.state, 'terrain-reward');
  assert.equal(scene.snapshot.adventure.progress, 2);
  assert.equal(session.initialData.avatar.gems, 202);
  const secondVisit = scene.snapshot.adventure;
  const secondChest = rewardKey(secondVisit.fixedGemTreasure, null, secondVisit);
  assert.ok(secondChest);
  assert.notEqual(firstChest, secondChest);
  assert.equal(rewardKey({ ...secondVisit.fixedGemTreasure }, null, { ...secondVisit }), secondChest);
  assert.equal(writes.filter(hex => hex === '0010000000470101').length, 2);
  assert.equal(writes.filter(hex => hex.startsWith('000d')).length, 1);
  assert.equal(writes.filter(hex => hex.startsWith('0000')).length, 1);
  await scene.confirmTerrainReward();

  const again = scene.useAvatarItem(122, { mapIndex: 4 });
  await tick();
  receive(...DOOR_RESTART, '007f0000007a', PONG);
  await again;
  assert.equal(scene.snapshot.adventure.restartCount, 2);
  assert.equal(scene.snapshot.adventure.progress, 0);
  assert.equal(scene.snapshot.adventure.slot, null);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [81]);
});

test('Morpheus Door at the entrance is silent even when the original quest has wounds', async (t) => {
  const { scene, session, receive } = await openDoorScene(t, { traveled: false });
  const firstAid = scene.useAvatarItem(81, { mapIndex: 4 });
  await tick();
  receive(FIRST_AID[0][2], FIRST_AID[0][3], PONG);
  await firstAid;
  assert.deepEqual(scene.snapshot.adventure.damage, [11, 3, 0]);
  const use = scene.useAvatarItem(121, { mapIndex: 4 });
  await tick();
  receive(PONG);
  assert.equal(await use, null);
  assert.deepEqual(scene.snapshot.adventure.damage, [11, 3, 0]);
  assert.equal(scene.snapshot.adventure.restartCount, 0);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [121, 122]);
});

test('Morpheus Door scopes each triplet to its own active inventory and bound deck', async (t) => {
  const { scene, receive } = await openDoorScene(t, { twoDecks: true });
  const use = scene.useAvatarItem(121, { mapIndex: 4 });
  await tick();
  receive('00140202000000', '00130000004800000000', '0011000000480200000020',
    ...DOOR_RESTART, '007f00000079', PONG);
  assert.deepEqual((await use).restart, { inventoryId: 71, questId: 32, deckIndex: 1 });
  assert.equal(scene.snapshot.adventure.restartCount, 1);
  assert.deepEqual(scene.snapshot.questDeckWounds, [
    { deckIndex: 2, status: 2, damage: [0, 0, 0] },
    { deckIndex: 1, status: 2, damage: [0, 0, 0] },
  ]);
  assert.equal(scene.snapshot.rows.find(row => row.inventoryId === 72).progress, 0);
});

test('Morpheus Door does not advance the pawn on malformed or partial receipts', async (t) => {
  const [wounds, progress, status] = DOOR_RESTART;
  for (const [name, frames, consumed] of [
    ['wrong deck', ['00140202000000', progress, status, '007f00000079'], true],
    ['unexpected wound', ['00140102010000', progress, status, '007f00000079'], true],
    ['wrong progress', [wounds, '00130000004700000001', status, '007f00000079'], true],
    ['wrong quest', [wounds, progress, '0011000000470200000021', '007f00000079'], true],
    ['different inventory', [wounds, progress, '0011000000630200000020', '007f00000079'], true],
    ['missing active update', [wounds, progress, '007f00000079'], true],
    ['out of order', [progress, wounds, status, '007f00000079'], true],
    ['wrong consumed physical copy', [wounds, progress, status, '007f0000007a'], false],
    ['missing consume', [wounds, progress, status], false],
    ['missing all replies on proven progress', [], false],
  ]) {
    await t.test(name, async (t) => {
      const { scene, session, receive, writes } = await openDoorScene(t);
      const use = scene.useAvatarItem(121, { mapIndex: 4 });
      const rejected = assert.rejects(use, { kind: 'quest-item-uncertain' });
      await tick();
      receive(...frames, PONG);
      await rejected;
      assert.equal(scene.snapshot.adventure.state, 'uncertain');
      assert.equal(scene.snapshot.adventure.slot, 1);
      assert.equal(scene.snapshot.adventure.restartCount, 0);
      assert.equal(scene.snapshot.adventure.progress, 2);
      assert.equal(scene.canUseAvatarItem(121), false);
      assert.equal(scene.canUseAvatarItem(122), false);
      assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), consumed ? [81, 122] : [81, 121, 122]);
      await assert.rejects(scene.enterLand(5), { kind: 'quest-land-uncertain' });
      assert.equal(writes.filter(hex => hex.startsWith('0010')).length, 1);
    });
  }
});

test('Morpheus Door with stock SC29(72) preserves the current route and eligibility', async (t) => {
  const { scene, receive } = await openDoorScene(t);
  const use = scene.useAvatarItem(121, { mapIndex: 4 });
  const rejected = assert.rejects(use, { kind: 'quest-item-rejected', code: 72 });
  await tick();
  receive('001d00000048', PONG);
  await rejected;
  assert.equal(scene.snapshot.adventure.state, 'between-lands');
  assert.equal(scene.snapshot.adventure.progress, 2);
  assert.equal(scene.snapshot.adventure.restartCount, 0);
  assert.equal(scene.canUseAvatarItem(121), true);
});

test('Morpheus Door from the world map with no active quest is actionable and silent', async (t) => {
  const { scene, session, receive, writes } = await openScene(t, { itemId: 21, inventoryId: 121, worldMap: true });
  assert.equal(scene.canUseAvatarItem(121), true);
  assert.equal(scene.snapshot.adventure, null);
  const use = scene.useAvatarItem(121, { mapIndex: 0 });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000007900000000', PONG]);
  receive(PONG);
  assert.equal(await use, null);
  assert.equal(scene.canUseAvatarItem(121), true);
  assert.equal(scene.snapshot.adventure, null);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [81, 121, 122]);
});

// Stock Ruby and Rust quest-traumerei-door-parity/expected.json, active Q32 and map 4.
const TRAUMEREI_WORLD_COUNT = '001c0000000c';
const TRAUMEREI_CONSUME = '007f0000007c';

test('Traumerei Door publishes unclamped world count and leaves the running quest and its wounds alone', async (t) => {
  installQ32Route(t);
  const { scene, session, receive, writes, receiveLobby, lobbyWrites } = await openScene(t, {
    start: true, route: true, itemId: 22, inventoryId: 124, questFlag: 3, questClearNum: 2,
  });
  await scene.enterLand(1);
  await scene.confirmTerrainReward();
  const herb = scene.useAvatarItem(81, { mapIndex: 4 });
  await tick();
  receive(FIRST_AID[0][2], FIRST_AID[0][3], PONG);
  await herb;
  const { adventure, selectedDeck, questDeckWounds, rows } = scene.snapshot;
  assert.equal(adventure.progress, 2);
  assert.deepEqual(adventure.damage, [11, 3, 0]);
  const use = scene.useAvatarItem(124, { mapIndex: 4 });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000007c00000004', PONG]);
  assert.deepEqual(lobbyWrites, [[17, []]]); // From the earlier profile refresh.
  receiveLobby({ gems: 3130 }, 25);
  receive(TRAUMEREI_WORLD_COUNT);
  await tick();
  assert.equal(scene.snapshot.questClearNum, 12);
  assert.equal(scene.snapshot.questFlag, 3);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [124, 125]);
  receive(TRAUMEREI_CONSUME, PONG);
  assert.deepEqual(await use, { inventoryId: 124, itemId: 22, questClearNum: 12 });
  assert.deepEqual(scene.snapshot.adventure, adventure);
  assert.deepEqual(scene.snapshot.questDeckWounds, questDeckWounds);
  assert.deepEqual(scene.snapshot.rows, rows);
  assert.equal(scene.snapshot.selectedDeck, selectedDeck);
  assert.equal(scene.snapshot.questFlag, 3);
  assert.equal((await session.readQuestInventory()).questClearNum, 12);
  assert.equal(session.initialData.avatar.gems, 3130);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [125]);

  const atThreshold = scene.useAvatarItem(125, { mapIndex: 4 });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000007d00000004', PONG]);
  receive(PONG);
  assert.equal(await atThreshold, null);
  assert.equal(scene.canUseAvatarItem(125), true);
  assert.equal(scene.snapshot.questClearNum, 12);
  assert.deepEqual(scene.snapshot.adventure, adventure);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [125]);
});

test('Traumerei Door with no next region stays usable and silent on a healthy Quest peer', async (t) => {
  const { scene, session, receive, writes } = await openScene(t, {
    worldMap: true, itemId: 22, inventoryId: 127, questFlag: 36, questClearNum: 0,
  });
  assert.equal(scene.canUseAvatarItem(127), true);
  const use = scene.useAvatarItem(127, { mapIndex: 36 });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000007f00000024', PONG]);
  receive(PONG);
  assert.equal(await use, null);
  assert.equal(scene.snapshot.questClearNum, 0);
  assert.equal(scene.snapshot.questFlag, 36);
  assert.equal(scene.snapshot.adventure, null);
  assert.equal(scene.canUseAvatarItem(127), true);
  assert.deepEqual(new Set(session.readAvatarItems().rows.map(row => row.inventoryId)), new Set([81, 125, 127]));
});

test('Traumerei Door cannot use a prior Quest heartbeat as its own Pong fence', async (t) => {
  const { scene, receive, writes, pulse, holdNextPong } = await openScene(t, {
    itemId: 22, inventoryId: 124, questFlag: 3, questClearNum: 2, heartbeat: true,
  });
  holdNextPong();
  await pulse();
  const use = scene.useAvatarItem(124, { mapIndex: 4 });
  await tick();
  assert.equal(writes.at(-1), PONG);
  assert.ok(!writes.includes('00070000007c00000004'));
  receive(PONG);
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000007c00000004', PONG]);
  receive(TRAUMEREI_WORLD_COUNT, TRAUMEREI_CONSUME, PONG);
  assert.equal((await use).questClearNum, 12);
});

test('Traumerei Door requires exact ordered replies and rejects the original SC29(72)', async (t) => {
  for (const [name, frames, count, consumed, error] of [
    ['truncated SC28', ['001c0000', TRAUMEREI_CONSUME], 2, true],
    ['negative SC28', ['001cffffffff', TRAUMEREI_CONSUME], 2, true],
    ['different amount', ['001c0000000b', TRAUMEREI_CONSUME], 2, true],
    ['duplicate SC28', [TRAUMEREI_WORLD_COUNT, TRAUMEREI_WORLD_COUNT, TRAUMEREI_CONSUME], 12, true],
    ['missing SC28', [TRAUMEREI_CONSUME], 2, true],
    ['missing SC127', [TRAUMEREI_WORLD_COUNT], 12, false],
    ['wrong physical copy', [TRAUMEREI_WORLD_COUNT, '007f0000007d'], 12, false],
    ['reordered', [TRAUMEREI_CONSUME, TRAUMEREI_WORLD_COUNT], 2, true],
    ['definitive rejection', ['001d00000048'], 2, false, { kind: 'quest-item-rejected', code: 72 }],
  ]) {
    await t.test(name, async (t) => {
      const { scene, session, receive } = await openScene(t, {
        itemId: 22, inventoryId: 124, questFlag: 3, questClearNum: 2,
      });
      const use = scene.useAvatarItem(124, { mapIndex: 4 });
      const rejected = assert.rejects(use, error ?? { kind: 'quest-item-uncertain' });
      await tick();
      receive(...frames, PONG);
      await rejected;
      assert.equal(scene.snapshot.questClearNum, count);
      assert.equal(scene.snapshot.questFlag, 3);
      assert.equal(scene.canUseAvatarItem(124), Boolean(error));
      assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), consumed ? [81, 125] : [81, 124, 125]);
    });
  }
});

// Stock Ruby and Rust quest-region-unlock-boss-parity/expected.json, item #23.
const PALADIN_CLEAR = '001c00000000';
const PALADIN_UNLOCK_TWO = '001a00000001';
const PALADIN_CONSUME = '007f00000080';

test('Paladin Testament rejects the tutorial map and uses the same physical copy on the ordinary map', async (t) => {
  const { scene, session, writes, receive } = await openScene(t, {
    worldMap: true, emptyQuestInventory: true, itemId: 23, inventoryId: 128, questFlag: 0, questClearNum: 2,
  });
  const tutorial = scene.useAvatarItem(128, { mapIndex: 2008 });
  const rejected = assert.rejects(tutorial, { kind: 'quest-item-rejected', code: 74 });
  await tick();
  assert.deepEqual(writes.slice(-2), ['000700000080000007d8', PONG]);
  receive('001d0000004a', PONG);
  await rejected;
  assert.equal(scene.canUseAvatarItem(128), true);
  assert.equal(scene.snapshot.questFlag, 0);
  assert.equal(scene.snapshot.questClearNum, 2);

  const ordinary = scene.useAvatarItem(128, { mapIndex: 1 });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000008000000001', PONG]);
  receive(PALADIN_CLEAR);
  await tick();
  assert.equal(scene.snapshot.questFlag, 0);
  assert.equal(scene.snapshot.questClearNum, 2);
  receive(PALADIN_UNLOCK_TWO);
  await tick();
  assert.equal(scene.snapshot.questFlag, 1);
  assert.equal(scene.snapshot.questClearNum, 0);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [81, 128, 132]);
  receive(PALADIN_CONSUME, PONG);
  assert.deepEqual(await ordinary, { inventoryId: 128, itemId: 23, questClearNum: 0, questFlag: 1 });
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [81, 132]);
  assert.equal(scene.snapshot.adventure, null);
  assert.deepEqual(scene.snapshot.rows, []);
  assert.equal((await session.readQuestInventory()).questFlag, 1);
});

test('Paladin Testament keeps active Q32 terrain, wounds, deck and AP when the ordinary region changes', async (t) => {
  installQ32Route(t);
  const { scene, session, receive, writes } = await openScene(t, {
    start: true, route: true, itemId: 23, inventoryId: 128, questFlag: 3, questClearNum: 2,
  });
  await scene.enterLand(1);
  await scene.confirmTerrainReward();
  const herb = scene.useAvatarItem(81, { mapIndex: 4 });
  await tick();
  receive(FIRST_AID[0][2], FIRST_AID[0][3], PONG);
  await herb;
  const { adventure, selectedDeck, questDeckWounds, rows, energy } = scene.snapshot;
  assert.deepEqual(adventure.damage, [11, 3, 0]);
  const use = scene.useAvatarItem(128, { mapIndex: 4 });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000008000000004', PONG]);
  receive(PALADIN_CLEAR, '001a00000004', PALADIN_CONSUME, PONG);
  assert.equal((await use).questFlag, 4);
  assert.equal(scene.snapshot.questClearNum, 0);
  assert.equal(scene.snapshot.questFlag, 4);
  assert.deepEqual(scene.snapshot.adventure, adventure);
  assert.deepEqual(scene.snapshot.questDeckWounds, questDeckWounds);
  assert.deepEqual(scene.snapshot.rows, rows);
  assert.equal(scene.snapshot.selectedDeck, selectedDeck);
  assert.equal(scene.snapshot.energy, energy);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [132]);
});

test('Paladin Testament advances from flag 35 to 36 and stays usable with a silent no-op at 36', async (t) => {
  const { scene, session, receive, writes } = await openScene(t, {
    worldMap: true, emptyQuestInventory: true, itemId: 23, inventoryId: 131, questFlag: 35, questClearNum: 2,
  });
  const last = scene.useAvatarItem(131, { mapIndex: 36 });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000008300000024', PONG]);
  receive(PALADIN_CLEAR, '001a00000024', '007f00000083', PONG);
  assert.deepEqual(await last, { inventoryId: 131, itemId: 23, questClearNum: 0, questFlag: 36 });
  const full = scene.useAvatarItem(132, { mapIndex: 36 });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000008400000024', PONG]);
  receive(PONG);
  assert.equal(await full, null);
  assert.equal(scene.canUseAvatarItem(132), true);
  assert.equal(scene.snapshot.questFlag, 36);
  assert.equal(scene.snapshot.questClearNum, 0);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [81, 132]);
});

test('Paladin Testament validates both ordered world replies and the physical consumption', async (t) => {
  for (const [name, frames, pairConfirmed, consumed, error] of [
    ['missing SC28', [PALADIN_UNLOCK_TWO, PALADIN_CONSUME], false, true],
    ['missing SC26', [PALADIN_CLEAR, PALADIN_CONSUME], false, true],
    ['wrong count', ['001c00000001', PALADIN_UNLOCK_TWO, PALADIN_CONSUME], false, true],
    ['wrong flag', [PALADIN_CLEAR, '001a00000002', PALADIN_CONSUME], false, true],
    ['wrong physical copy', [PALADIN_CLEAR, PALADIN_UNLOCK_TWO, '007f00000084'], true, false],
    ['reordered world replies', [PALADIN_UNLOCK_TWO, PALADIN_CLEAR, PALADIN_CONSUME], false, true],
    ['duplicate count', [PALADIN_CLEAR, PALADIN_CLEAR, PALADIN_UNLOCK_TWO, PALADIN_CONSUME], false, true],
    ['missing consumption', [PALADIN_CLEAR, PALADIN_UNLOCK_TWO], true, false],
    ['Pong alone on an eligible ordinary map', [], false, false],
    ['stock missing inventory rejection', ['001d00000048'], false, false, { kind: 'quest-item-rejected', code: 72 }],
  ]) {
    await t.test(name, async (t) => {
      const { scene, session, receive } = await openScene(t, {
        worldMap: true, emptyQuestInventory: true, itemId: 23, inventoryId: 128, questFlag: 0, questClearNum: 2,
      });
      const use = scene.useAvatarItem(128, { mapIndex: 1 });
      const rejected = assert.rejects(use, error ?? { kind: 'quest-item-uncertain' });
      await tick();
      receive(...frames, PONG);
      await rejected;
      assert.equal(scene.snapshot.questFlag, pairConfirmed ? 1 : 0);
      assert.equal(scene.snapshot.questClearNum, pairConfirmed ? 0 : 2);
      assert.equal(scene.canUseAvatarItem(128), Boolean(error));
      assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), consumed ? [81, 132] : [81, 128, 132]);
    });
  }
});

// Stock Ruby and Rust quest-region-unlock-boss-parity/expected.json, item #24 in map 2.
const COMPASS_GRANT = '00060000004d00000006000000000000006400000000016e';
const COMPASS_CONSUME = '007f00000082';
const COMPASS_QUEST = { inventoryId: 77, questId: 6, status: 0 };
const COMPASS_FIXTURE = { worldMap: true, emptyQuestInventory: true, itemId: 24, inventoryId: 130, questFlag: 1, questClearNum: 10 };

test('Demon Compass publishes the original SC6 before consumption and enables genuine confirm and start on the same peer', async (t) => {
  const { scene, session, receive, writes } = await openScene(t, COMPASS_FIXTURE);
  const callbacks = [];
  let lastPublished;
  const unsubscribe = scene.subscribe(snapshot => { lastPublished = snapshot; });
  t.after(unsubscribe);
  let settled = false;
  const use = scene.useAvatarItem(130, {
    mapIndex: 2,
    onQuestObtained(quest) {
      callbacks.push({
        quest, published: lastPublished.rows.slice(),
        owned: session.readAvatarItems().rows.some(row => row.inventoryId === 130),
      });
      throw new Error('A broken result panel cannot interrupt the receipt.');
    },
  }).finally(() => { settled = true; });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000008200000002', PONG]);
  receive(COMPASS_GRANT);
  await tick();
  assert.deepEqual(callbacks, [{ quest: COMPASS_QUEST, published: [COMPASS_QUEST], owned: true }]);
  assert.equal(settled, false);
  await assert.rejects(scene.acknowledge(77), { kind: 'busy' });
  receive(COMPASS_CONSUME);
  await tick();
  assert.equal(settled, false);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [81, 134]);
  receive(PONG);
  assert.deepEqual(await use, { inventoryId: 130, itemId: 24, quest: COMPASS_QUEST });
  assert.equal(callbacks.length, 1);
  assert.equal(scene.snapshot.questFlag, 1);
  assert.equal(scene.snapshot.questClearNum, 10);
  assert.equal(scene.snapshot.energy, 4);
  assert.deepEqual(scene.snapshot.rows, [COMPASS_QUEST]);

  assert.equal((await scene.acknowledge(77)).status, 1);
  await scene.start(77);
  assert.deepEqual(writes.slice(-4), ['000c0000004d01', PONG, '000d0000004d01', PONG]);
  assert.equal(writes.filter(hex => hex.startsWith('0000')).length, 1);
  assert.equal(scene.snapshot.adventure.inventoryId, 77);
  assert.equal(scene.snapshot.adventure.questId, 6);
  assert.equal(scene.snapshot.rows[0].status, 2);
  assert.equal(scene.snapshot.energy, 3);
});

test('Demon Compass consumes the no-boss sentinel without inventing a quest or callback', async (t) => {
  const { scene, session, receive } = await openScene(t, { ...COMPASS_FIXTURE, emptyQuestInventory: false });
  const before = scene.snapshot.rows;
  let callbacks = 0;
  const use = scene.useAvatarItem(130, { mapIndex: 2, onQuestObtained() { callbacks += 1; } });
  await tick();
  // get_boss_quest_id returns master 1 when the map has no boss. get_boss_quest emits no SC6 in this case.
  receive(COMPASS_CONSUME, PONG);
  assert.deepEqual(await use, { inventoryId: 130, itemId: 24, quest: null });
  assert.equal(callbacks, 0);
  assert.deepEqual(scene.snapshot.rows, before);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [81, 134]);
});

test('Demon Compass returns the original map, threshold, capacity and missing-inventory errors', async (t) => {
  for (const [code, item, map, full] of [[71, 130, 2, false], [74, 130, 2008, false], [30, 133, 2, true], [72, 130, 2, false]]) {
    await t.test('SC29 ' + code, async (t) => {
      const { scene, session, receive, writes } = await openScene(t, {
        ...COMPASS_FIXTURE, inventoryId: item, questClearNum: 0, emptyQuestInventory: !full, questCapacity: full ? 1 : 5,
      });
      const before = scene.snapshot.rows;
      let callbacks = 0;
      const use = scene.useAvatarItem(item, { mapIndex: map, onQuestObtained() { callbacks += 1; } });
      const rejected = assert.rejects(use, { kind: 'quest-item-rejected', code });
      await tick();
      assert.deepEqual(writes.slice(-2), [
        '0007' + item.toString(16).padStart(8, '0') + map.toString(16).padStart(8, '0'), PONG,
      ]);
      receive('001d' + code.toString(16).padStart(8, '0'), PONG);
      await rejected;
      assert.equal(callbacks, 0);
      assert.equal(scene.canUseAvatarItem(item), true);
      assert.deepEqual(scene.snapshot.rows, before);
      assert.equal(session.readAvatarItems().rows.length, 3);
    });
  }
});

test('Demon Compass admits a proven boss row during noncombat without disturbing the existing Q32 route', async (t) => {
  installQ32Route(t);
  const { scene, session, receive } = await openScene(t, {
    ...COMPASS_FIXTURE, emptyQuestInventory: false, start: true, route: true, questFlag: 3,
  });
  await scene.enterLand(1);
  await scene.confirmTerrainReward();
  const herb = scene.useAvatarItem(81, { mapIndex: 4 });
  await tick();
  receive(FIRST_AID[0][2], FIRST_AID[0][3], PONG);
  await herb;
  const { adventure, selectedDeck, questDeckWounds, rows, energy } = scene.snapshot;
  const use = scene.useAvatarItem(130, { mapIndex: 4 });
  await tick();
  // This original-shaped SC6 grants a valid Black Forest boss definition while the route continues.
  receive('00060000004d00000025000000000000006400000000016e', COMPASS_CONSUME, PONG);
  assert.deepEqual((await use).quest, { inventoryId: 77, questId: 37, status: 0 });
  assert.deepEqual(scene.snapshot.adventure, adventure);
  assert.deepEqual(scene.snapshot.questDeckWounds, questDeckWounds);
  assert.deepEqual(scene.snapshot.rows, [...rows, { inventoryId: 77, questId: 37, status: 0 }]);
  assert.equal(scene.snapshot.selectedDeck, selectedDeck);
  assert.equal(scene.snapshot.energy, energy);
  assert.equal(scene.snapshot.questFlag, 3);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [134]);
});

test('Demon Compass validates a fresh SC6 and exact SC127 independently on the ordered peer', async (t) => {
  for (const [name, frames, granted, consumed, existing] of [
    ['master sentinel falsely packed as SC6', ['00060000004d00000001000000000000006400000000016e', COMPASS_CONSUME], false, true],
    ['existing physical ID', ['00060000004700000006000000000000006400000000016e', COMPASS_CONSUME], false, true, true],
    ['different quest state', ['00060000004d00000006000000000000006401000000016e', COMPASS_CONSUME], false, true],
    ['timer instead of an instant grant', ['00060000004d00000006000000010000006400000000016e', COMPASS_CONSUME], false, true],
    ['mismatched power', ['00060000004d00000006000000000000006300000000016e', COMPASS_CONSUME], false, true],
    ['sender instead of a compass grant', ['00060000004d000000060000000000000064000000000178', COMPASS_CONSUME], false, true],
    ['duplicate SC6', [COMPASS_GRANT, COMPASS_GRANT, COMPASS_CONSUME], true, true],
    ['wrong physical consume ID', [COMPASS_GRANT, '007f00000086'], true, false],
    ['missing SC127', [COMPASS_GRANT], true, false],
    ['grant after consumption', [COMPASS_CONSUME, COMPASS_GRANT], false, true],
    ['Pong alone', [], false, false],
  ]) {
    await t.test(name, async (t) => {
      const { scene, session, receive } = await openScene(t, { ...COMPASS_FIXTURE, emptyQuestInventory: !existing });
      const before = scene.snapshot.rows;
      const callbacks = [];
      const use = scene.useAvatarItem(130, { mapIndex: 2, onQuestObtained: quest => callbacks.push(quest) });
      const rejected = assert.rejects(use, { kind: 'quest-item-uncertain' });
      await tick();
      receive(...frames, PONG);
      await rejected;
      assert.deepEqual(callbacks, granted ? [COMPASS_QUEST] : []);
      assert.deepEqual(scene.snapshot.rows, granted ? [...before, COMPASS_QUEST] : before);
      assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), consumed ? [81, 134] : [81, 130, 134]);
      assert.equal(scene.canUseAvatarItem(130), false);
    });
  }
});

test('Demon Compass rejects an SC6 whose existing authored route identifies an ordinary quest', async (t) => {
  installQ32Route(t);
  const { scene, session, receive } = await openScene(t, {
    ...COMPASS_FIXTURE, emptyQuestInventory: false, start: true, route: true, questFlag: 3,
  });
  await scene.enterLand(1);
  await scene.confirmTerrainReward();
  const before = scene.snapshot.adventure;
  const callbacks = [];
  const use = scene.useAvatarItem(130, { mapIndex: 4, onQuestObtained: quest => callbacks.push(quest) });
  const rejected = assert.rejects(use, { kind: 'quest-item-uncertain' });
  await tick();
  receive('00060000004d00000020000000000000006400000000016e', COMPASS_CONSUME, PONG);
  await rejected;
  assert.deepEqual(scene.snapshot.adventure, before);
  assert.deepEqual(scene.snapshot.rows.map(row => row.inventoryId), [71]);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [81, 134]);
  assert.deepEqual(callbacks, []);
});

// Stock Ruby and Rust quest-ex-shadowland-pass-parity/expected.json, items #31 and #32 on map 4.
const SHADOW_IMMEDIATE = '00060000004d00002711000000000000006400000000016e';
const SHADOW_SEARCHING = '00060000004e00000000000000050000006400000000016e';
const SHADOW_IMMEDIATE_CONSUME = '007f00000086';
const SHADOW_SEARCH_CONSUME = '007f00000087';
const SHADOW_OPTIONS = { worldMap: true, emptyQuestInventory: true, questFlag: 3, questClearNum: 2 };
const SHADOW_NEW = { inventoryId: 77, questId: 10001, status: 0 };

test('EX Shadowland passes preserve instant and redacted timed grant order through discovery and same-peer start', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { scene, session, receive, writes } = await openScene(t, { ...SHADOW_OPTIONS, itemId: 31, inventoryId: 134 });
  const obtained = [];
  const onQuestObtained = (quest) => obtained.push(quest);
  const first = scene.useAvatarItem(134, { mapIndex: 4, onQuestObtained });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000008600000004', PONG]);
  receive(SHADOW_IMMEDIATE);
  await tick();
  assert.deepEqual(obtained, [SHADOW_NEW]);
  assert.deepEqual(scene.snapshot.rows, [SHADOW_NEW]);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [134, 135]);
  receive(SHADOW_IMMEDIATE_CONSUME, PONG);
  assert.deepEqual(await first, { inventoryId: 134, itemId: 31, quest: SHADOW_NEW });

  const second = scene.useAvatarItem(135, { mapIndex: 4, onQuestObtained });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000008700000004', PONG]);
  receive(SHADOW_SEARCHING);
  await tick();
  const timed = { inventoryId: 78, questId: 0, status: 4, findSeconds: 7200, receivedAt: now, dueAt: now + 7200001 };
  assert.deepEqual(scene.snapshot.rows, [SHADOW_NEW, timed]);
  assert.deepEqual(obtained, [SHADOW_NEW]);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [135]);
  receive(SHADOW_SEARCH_CONSUME, PONG);
  assert.deepEqual(await second, { inventoryId: 135, itemId: 32, quest: timed });
  assert.deepEqual(session.readAvatarItems().rows, []);
  assert.equal(scene.snapshot.energy, 4);
  assert.equal(scene.snapshot.questFlag, 3);
  assert.equal(scene.snapshot.questClearNum, 2);
  assert.equal(scene.snapshot.adventure, null);
  await assert.rejects(scene.acknowledge(78), { kind: 'quest-confirm-unavailable' });

  now += 7200000;
  t.mock.timers.tick(7200000);
  await tick();
  assert.ok(!writes.includes('00110000004e'));
  now += 1;
  t.mock.timers.tick(1);
  await tick();
  assert.deepEqual(writes.slice(-2), ['00110000004e', PONG]);
  receive('00110000004e0000002711', PONG);
  await tick();
  assert.deepEqual(scene.snapshot.rows, [SHADOW_NEW, { inventoryId: 78, questId: 10001, status: 0 }]);
  assert.deepEqual(obtained, [SHADOW_NEW]);

  assert.equal((await scene.acknowledge(78)).status, 1);
  await scene.start(78);
  assert.deepEqual(writes.slice(-4), ['000c0000004e01', PONG, '000d0000004e01', PONG]);
  assert.equal(writes.filter(hex => hex.startsWith('0000')).length, 1);
  assert.equal(scene.snapshot.adventure.inventoryId, 78);
  assert.equal(scene.snapshot.adventure.questId, 10001);
  assert.equal(scene.snapshot.rows[1].status, 2);
  assert.equal(scene.snapshot.energy, 3);
});

test('EX passes at the owned quest cap restore the same copies on silent Pong and accept stock SC29(72)', async (t) => {
  for (const [itemId, inventoryId] of [[31, 136], [32, 137], [33, 140], [34, 141]]) {
    await t.test('item ' + itemId, async (t) => {
      const { scene, session, receive, writes } = await openScene(t, {
        ...SHADOW_OPTIONS, emptyQuestInventory: false, questCapacity: 1, itemId, inventoryId,
      });
      const oldRows = scene.snapshot.rows;
      const oldItems = session.readAvatarItems().rows;
      const use = scene.useAvatarItem(inventoryId, { mapIndex: 4 });
      await tick();
      assert.deepEqual(writes.slice(-2), [useBody(inventoryId), PONG]);
      receive(PONG);
      assert.equal(await use, null);
      assert.deepEqual(scene.snapshot.rows, oldRows);
      assert.deepEqual(session.readAvatarItems().rows, oldItems);
      assert.equal(scene.canUseAvatarItem(inventoryId), true);

      const rejectedUse = scene.useAvatarItem(inventoryId, { mapIndex: 4 });
      const rejected = assert.rejects(rejectedUse, { kind: 'quest-item-rejected', code: 72 });
      await tick();
      receive('001d00000048', PONG);
      await rejected;
      assert.equal(scene.canUseAvatarItem(inventoryId), true);
      assert.deepEqual(scene.snapshot.rows, oldRows);
      assert.deepEqual(session.readAvatarItems().rows, oldItems);
    });
  }
});

test('EX Shadowland preserves the authored find-power ratio and accepts a genuine master-1 fallback from an instant grant', async (t) => {
  await t.test('timed 125% find power', async (t) => {
    const { scene, receive } = await openScene(t, { ...SHADOW_OPTIONS, itemId: 32, inventoryId: 135 });
    const use = scene.useAvatarItem(135, { mapIndex: 4 });
    await tick();
    receive('00060000004e00000000000000050000007d00000000016e', SHADOW_SEARCH_CONSUME, PONG);
    const { quest } = await use;
    assert.equal(quest.questId, 0);
    assert.equal(quest.status, 4);
    assert.equal(quest.findSeconds, 9000);
    assert.equal(Math.round(quest.dueAt - quest.receivedAt), 9000001);
  });
  await t.test('private picker fallback master 1', async (t) => {
    const { scene, receive } = await openScene(t, { ...SHADOW_OPTIONS, itemId: 31, inventoryId: 134 });
    const use = scene.useAvatarItem(134, { mapIndex: 4 });
    await tick();
    // get_ex_quest always writes the returned master, including QuestMap#get_quest_id's fallback.
    receive('00060000004d00000001000000000000006400000000016e', SHADOW_IMMEDIATE_CONSUME, PONG);
    assert.deepEqual((await use).quest, { inventoryId: 77, questId: 1, status: 0 });
  });
});

test('EX Shadowland passes reject missing, reordered or mismatched quest and item receipts', async (t) => {
  for (const [name, itemId, frames, granted, consumed] of [
    ['no response with space', 31, [], false, false],
    ['named consume without an EX quest', 31, [SHADOW_IMMEDIATE_CONSUME], false, true],
    ['timed body for the instant pass', 31, [SHADOW_SEARCHING, SHADOW_IMMEDIATE_CONSUME], false, true],
    ['instant body for the timed pass', 32, [SHADOW_IMMEDIATE, SHADOW_SEARCH_CONSUME], false, true],
    ['wrong timer index', 32, ['00060000004e00000000000000040000006400000000016e', SHADOW_SEARCH_CONSUME], false, true],
    ['timed body exposes a master', 32, ['00060000004e00002711000000050000006400000000016e', SHADOW_SEARCH_CONSUME], false, true],
    ['wire pending instead of wire new', 32, ['00060000004e00000000000000050000006404000000016e', SHADOW_SEARCH_CONSUME], false, true],
    ['wrong physical copy', 32, [SHADOW_SEARCHING, SHADOW_IMMEDIATE_CONSUME], true, false],
    ['missing consumption', 31, [SHADOW_IMMEDIATE], true, false],
    ['consume before SC6', 32, [SHADOW_SEARCH_CONSUME, SHADOW_SEARCHING], false, true],
  ]) {
    await t.test(name, async (t) => {
      const inventoryId = itemId === 31 ? 134 : 135;
      const { scene, session, receive } = await openScene(t, { ...SHADOW_OPTIONS, itemId, inventoryId });
      const callbacks = [];
      const use = scene.useAvatarItem(inventoryId, { mapIndex: 4, onQuestObtained: quest => callbacks.push(quest) });
      const rejected = assert.rejects(use, { kind: 'quest-item-uncertain' });
      await tick();
      receive(...frames, PONG);
      await rejected;
      assert.equal(scene.snapshot.rows.length, granted ? 1 : 0);
      assert.deepEqual(callbacks, granted && itemId === 31 ? [SHADOW_NEW] : []);
      assert.equal(session.readAvatarItems().rows.some(row => row.inventoryId === inventoryId), !consumed);
      assert.equal(scene.canUseAvatarItem(inventoryId), false);
    });
  }
});

// Stock Ruby and Rust quest-ex-long-and-moon-pass-parity/expected.json, items #33 and #34 on map 4.
const SHADOW_THREE_DAYS = '00060000004d000000000000000a0000006400000000016e';
const MOON_IMMEDIATE = '00060000004e00002762000000000000006400000000016e';
const SHADOW_THREE_DAY_CONSUME = '007f0000008a';
const MOON_CONSUME = '007f0000008b';
const MOON_NEW = { inventoryId: 78, questId: 10082, status: 0 };

test('EX Moonland opens and starts the actual instant grant on the same peer while the three-day pass remains searching', async (t) => {
  const { scene, session, receive, writes } = await openScene(t, { ...SHADOW_OPTIONS, itemId: 33, inventoryId: 138 });
  const obtained = [];
  const onQuestObtained = quest => obtained.push(quest);
  const shadow = scene.useAvatarItem(138, { mapIndex: 4, onQuestObtained });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000008a00000004', PONG]);
  receive(SHADOW_THREE_DAYS);
  await tick();
  const searching = scene.snapshot.rows[0];
  assert.deepEqual(
    { inventoryId: searching.inventoryId, questId: searching.questId, status: searching.status, findSeconds: searching.findSeconds },
    { inventoryId: 77, questId: 0, status: 4, findSeconds: 259200 },
  );
  assert.equal(Math.round(searching.dueAt - searching.receivedAt), 259200001);
  assert.deepEqual(obtained, []);
  receive(SHADOW_THREE_DAY_CONSUME, PONG);
  assert.deepEqual(await shadow, { inventoryId: 138, itemId: 33, quest: searching });

  const moon = scene.useAvatarItem(139, { mapIndex: 4, onQuestObtained });
  await tick();
  assert.deepEqual(writes.slice(-2), ['00070000008b00000004', PONG]);
  receive(MOON_IMMEDIATE);
  await tick();
  assert.deepEqual(obtained, [MOON_NEW]);
  assert.deepEqual(scene.snapshot.rows, [searching, MOON_NEW]);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [139]);
  receive(MOON_CONSUME, PONG);
  assert.deepEqual(await moon, { inventoryId: 139, itemId: 34, quest: MOON_NEW });
  assert.deepEqual(session.readAvatarItems().rows, []);
  assert.equal(scene.snapshot.energy, 4);
  assert.equal(scene.snapshot.questFlag, 3);
  assert.equal(scene.snapshot.questClearNum, 2);
  assert.equal((await scene.acknowledge(78)).status, 1);
  const started = await scene.start(78);
  assert.equal(started.row.questId, 10082);
  assert.equal(started.row.status, 2);
  assert.deepEqual(writes.slice(-4), ['000c0000004e01', PONG, '000d0000004e01', PONG]);
  assert.equal(writes.filter(hex => hex.startsWith('0000')).length, 1);
  assert.equal(scene.snapshot.adventure.inventoryId, 78);
  assert.equal(scene.snapshot.adventure.questId, 10082);
  assert.equal(scene.snapshot.adventure.state, 'started');
  assert.equal(scene.snapshot.energy, 1);
  assert.deepEqual(scene.snapshot.rows[0], searching);
});

test('the three-day EX pass sends no discovery at the exact deadline and reveals the original physical quest after it', async (t) => {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { scene, receive, writes } = await openScene(t, { ...SHADOW_OPTIONS, itemId: 33, inventoryId: 138 });
  const obtained = [];
  const use = scene.useAvatarItem(138, { mapIndex: 4, onQuestObtained: quest => obtained.push(quest) });
  await tick();
  receive(SHADOW_THREE_DAYS, SHADOW_THREE_DAY_CONSUME, PONG);
  await use;
  now += 259200000;
  t.mock.timers.tick(259200000);
  await tick();
  assert.ok(!writes.includes('00110000004d'));
  assert.deepEqual(scene.snapshot.rows.map(({ questId, status }) => [questId, status]), [[0, 4]]);
  now += 1;
  t.mock.timers.tick(1);
  await tick();
  assert.deepEqual(writes.slice(-2), ['00110000004d', PONG]);
  receive('00110000004d0000002711', PONG);
  await tick();
  assert.deepEqual(scene.snapshot.rows, [{ inventoryId: 77, questId: 10001, status: 0 }]);
  assert.deepEqual(obtained, []);
});

test('new EX pass definitions still require their own SC6 shape and physical SC127', async (t) => {
  for (const [name, itemId, inventoryId, frames, grant, consumed] of [
    ['two-hour timer on pass 33', 33, 138,
      ['00060000004d00000000000000050000006400000000016e', SHADOW_THREE_DAY_CONSUME], false, true],
    ['instant grant on pass 33', 33, 138, [MOON_IMMEDIATE, SHADOW_THREE_DAY_CONSUME], false, true],
    ['timed grant on pass 34', 34, 139, [SHADOW_THREE_DAYS, MOON_CONSUME], false, true],
    ['missing instant grant', 34, 139, [MOON_CONSUME], false, true],
    ['wrong physical consumption', 34, 139, [MOON_IMMEDIATE, SHADOW_THREE_DAY_CONSUME], true, false],
  ]) {
    await t.test(name, async (t) => {
      const { scene, session, receive } = await openScene(t, { ...SHADOW_OPTIONS, itemId, inventoryId });
      const obtained = [];
      const use = scene.useAvatarItem(inventoryId, { mapIndex: 4, onQuestObtained: quest => obtained.push(quest) });
      const rejected = assert.rejects(use, { kind: 'quest-item-uncertain' });
      await tick();
      receive(...frames, PONG);
      await rejected;
      assert.deepEqual(scene.snapshot.rows, grant ? [MOON_NEW] : []);
      assert.deepEqual(obtained, grant ? [MOON_NEW] : []);
      assert.equal(session.readAvatarItems().rows.some(row => row.inventoryId === inventoryId), !consumed);
      assert.equal(scene.canUseAvatarItem(inventoryId), false);
    });
  }
});

// Authored Japanese master Quest Lands and TCN Quest entries, map 101.
const Q10001_POSITIONS = [
  { slot: 1, id: 110, name: "★通往集落之路1", caption: "小矮人們的通道", stage: 2, nextMask: 7, enemyId: 101,
    eventNo: 0, emptyTerrain: false, fixedCharacterTreasure: {"treasureId": 1001,"type": 1,"slotType": 1,"value": 1001}, nextSlots: [3,4,5] },
  { slot: 3, id: 207, name: "☆寬廣高原1", caption: "蝙蝠揮舞翅膀的廣大高原", stage: 11, nextMask: 2, enemyId: 201,
    eventNo: 0, emptyTerrain: false, fixedGrantTreasure: {"treasureId": 20001,"type": 2,"slotType": 2,"value": 1}, nextSlots: [7] },
  { slot: 4, id: 407, name: "☆鬼火飛舞的湖畔1", caption: "人魂飄蕩的地方", stage: 3, nextMask: 2, enemyId: 401,
    eventNo: 0, emptyTerrain: false, fixedGrantTreasure: {"treasureId": 20009,"type": 2,"slotType": 2,"value": 9}, nextSlots: [7] },
  { slot: 5, id: 307, name: "☆月光下的泥潭1", caption: "住著老蛤蟆的泥潭", stage: 3, nextMask: 1, enemyId: 301,
    eventNo: 0, emptyTerrain: false, fixedGrantTreasure: {"treasureId": 20001,"type": 2,"slotType": 2,"value": 1}, nextSlots: [8] },
  { slot: 7, id: 210, name: "★寬廣高原1", caption: "蝙蝠揮舞翅膀的廣大高原", stage: 11, nextMask: 1, enemyId: 201,
    eventNo: 0, emptyTerrain: false, fixedCharacterTreasure: {"treasureId": 1004,"type": 1,"slotType": 1,"value": 1004}, nextSlots: [11] },
  { slot: 8, id: 310, name: "★月光下的泥潭1", caption: "住著老蛤蟆的泥潭", stage: 3, nextMask: 1, enemyId: 301,
    eventNo: 0, emptyTerrain: false, fixedCharacterTreasure: {"treasureId": 1007,"type": 1,"slotType": 1,"value": 1007}, nextSlots: [11] },
  { slot: 11, id: 507, name: "☆荒廢的土地1", caption: "廢墟化的土地", stage: 6, nextMask: 0, enemyId: 501,
    eventNo: 0, emptyTerrain: false, fixedGrantTreasure: {"treasureId": 20009,"type": 2,"slotType": 2,"value": 9}, nextSlots: [] },
];

// Identical Quest bodies from Ruby and Rust, quest-ex-long-and-moon-pass-parity/land110-*.json.
// SC63 test acknowledgements reproduce the separate hand rotations used by the browser before those recorded drops.
const Q10001_LAND110 = [
  ['00070000008e00000004', [
    '00060000004d00002711000000000000006400000000016e',
    '007f0000008e',
  ]],
  ['000c0000004d01', ['00110000004d0100002711']],
  ['000d0000004d01', [
    '00040000000300000000',
    '00110000004d0200002711',
  ]],
  ['00100000004d0101', [
    '008001',
    '0025ffffffff000000034350550000000831302c32312c33310000000431303031000000000000000002000000000000',
    '00283712120201',
    '002400000002333a',
  ]],
  ['0016', [
    '005c0100000032302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c00000034302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c30',
    '002b01',
    '002c0000000c392c32322c34392c362c32370000001f05',
    '002d0000000236320000000101',
    '002e',
  ]],
  ['0017ff', ['003c01ff']],
  ['002000000016000100', ['003f0100010000001600']],
  ['0018000000160100', [
    '0052010000000232320000000100000001',
    '003d010100000016',
  ]],
  ['001a00000000', [
    '004301',
    '003d000000000000',
    '004300',
    '002f',
    '004602',
    '00240000000b343ae38182e381aae3819f',
    '003001020000000232320000000566616c73650000000235330000000566616c7365ff010000',
    '002400000003353a32',
    '005201000000000000000000000000',
    '005200000000000000000100000002',
    '005201000000000000000100000000',
    '003301',
  ]],
  ['001c0000001b0301', [
    '005201000000023237000000010000000d',
    '004101000000001b',
  ]],
  ['002000000031000100', ['003f0100010000003100']],
  ['001c000000310100', [
    '0052010000000532372c3439000000030000000f',
    '0041010000000031',
  ]],
  ['002100000000', [
    '004401',
    '005200000000000000000000000002',
    '0052010000000532372c3439000000030000000f',
    '00340000000532372c34390000000a747275652c66616c736500000000000000000000',
    '005200000000000000000000000002',
    '0052010000000532372c3439000000030000000f',
    '003500',
    '0041000000000000',
    '004500',
    '00520000000001310000000100000003',
    '0052010000000532372c3439000000030000000f',
    '00360000000532372c34390000000a747275652c66616c736500000001310000000566616c73650000',
    '002400000004373a3135',
    '00370000000532372c34390000000a747275652c66616c736500000001310000000566616c73650000',
    '0038010000001d352c342c342c312c312c352c322c302c342c322c342c302c322c332c3200000005342c312c35',
    '0049000000000300',
    '00610101',
    '00610201',
    '0029000000000b000000050000001400000064000000640000000b0000001900',
    '000700000271',
    '000a00000099',
    '00130000004d00000002',
    '00840000000000000000000000000000000000000000',
    '00840000000000000000000000000000000000000000',
    '000d00000031000003e9',
    '00190100000001000003e9',
    '00140102000000',
  ]],
  ['00100000004d0103', []],
];

async function openShadowlandScene(t, steps, avatarItems) {
  t.mock.method(globalThis, 'fetch', async (input) => {
    if (input === '/api/quest-catalog?id=10001') {
      return Response.json({ quests: [{ id: 10001, mapId: 101, kind: 0, mapClearTarget: 99, positions: Q10001_POSITIONS }] });
    }
    if (input.startsWith('/api/quest-character-cards?')) {
      const ids = new URLSearchParams(input.split('?')[1]).get('ids').split(',').map(Number);
      const hp = { 10: 15, 21: 7, 31: 7, 1001: 3, 1004: 1, 1010: 1, 1013: 4 };
      return Response.json({ cards: ids.map(id => ({ id, hp: hp[id] })) });
    }
    return new Response(null, { status: 404 });
  });
  return openScene(t, {
    itemId: 31, inventoryId: 142, worldMap: true, emptyQuestInventory: true, avatarItems,
    questClearNum: 0, replay: { actionCount: '0020000000cc', steps },
  });
}

async function winShadowlandFirstBattle(t, steps = Q10001_LAND110) {
  const fixture = await openShadowlandScene(t, steps);
  const { scene } = fixture;
  const pass = await scene.useAvatarItem(142, { mapIndex: 4 });
  assert.equal(pass.quest.questId, 10001);
  await scene.acknowledge(77);
  await scene.start(77);
  const { encounter } = await scene.enterLand(1);
  assert.deepEqual(encounter.opponentCardIds, [1001]);
  await playShadowlandFirstBattle(scene);
  return fixture;
}

async function playShadowlandFirstBattle(scene) {
  await scene.readyBattle();
  await scene.chooseMove(-1);
  await scene.rotateMoveCard(22);
  await scene.addMoveCard(22);
  await scene.commitMove();
  await scene.addBattleCard(27);
  await scene.rotateBattleCard(49);
  await scene.addBattleCard(49);
  await scene.commitBattle();
  await tick();
}

test('EX Shadowland Q10001 credits the first fixed enemy card and opens the three authored branches', async (t) => {
  const { session, scene, writes } = await winShadowlandFirstBattle(t);
  const { battle } = scene.snapshot.adventure;
  assert.equal(battle.outcome.state, 'land-cleared');
  assert.equal(battle.outcome.receipt.inventoryId, 77);
  assert.deepEqual(battle.outcome.receipt.damage, [0, 0, 0]);
  assert.deepEqual(battle.outcome.receipt.cards, [{ inventoryId: 49, cardId: 1001 }]);
  assert.deepEqual(session.initialData.deckCollection.binder, [{ inventoryId: 49, cardId: 1001 }]);
  assert.equal(session.initialData.avatar.exp, 625);
  assert.equal(session.initialData.avatar.gems, 153);
  assert.equal(scene.snapshot.energy, 3);
  assert.equal(scene.snapshot.rows[0].status, 2);

  await scene.returnFromBattle();
  assert.equal(scene.snapshot.adventure.state, 'terrain-reward');
  const { treasureId, type, slotType, value, card } = scene.snapshot.adventure.cardTreasure;
  assert.deepEqual({ treasureId, type, slotType, value, card }, {
    treasureId: 1001, type: 1, slotType: 1, value: 1001, card: { inventoryId: 49, cardId: 1001 },
  });
  assert.equal((await scene.confirmTerrainReward()).treasureId, 1001);
  assert.equal(scene.snapshot.adventure.state, 'between-lands');
  assert.deepEqual(scene.snapshot.adventure.nextLands.map(({ slot, id, enemyId, stage }) => [slot, id, enemyId, stage]), [
    [3, 207, 201, 11], [4, 407, 401, 3], [5, 307, 301, 3],
  ]);
  await assert.rejects(scene.enterLand(7), { kind: 'quest-land-unavailable' });
  // The first victory trace ends here. Verify the original button's request on the same peer without fabricating Land207's reply.
  const controller = new AbortController();
  const entering = assert.rejects(scene.enterLand(3, { signal: controller.signal }), { kind: 'quest-land-uncertain' });
  await tick();
  assert.equal(writes.at(-1), '00100000004d0103');
  assert.equal(writes.filter(hex => hex.startsWith('0000')).length, 1);
  controller.abort();
  await entering;
});

// Exact shared Ruby/Rust Quest openings and settlement suffixes from quest-ex-sword-gun-route-parity.
// Combat from Turn 1 through the second exchange is unaffected by this schema, so replay it only for Land110.
const Q10001_LATER_OPENINGS = [
  ['00100000004d0103', [
    '008003',
    '0025ffffffff000000034350550000000831302c32312c3331000000043130303400000000000000000b000000000000',
    '00283412120201',
    '002400000002333a',
  ]],
  ['00100000004d0107', [
    '008007',
    '0025ffffffff000000034350550000000831302c32312c3331000000043130303400000000000000000b030000000000',
    '00283412120201',
    '002400000002333a',
  ]],
  ['00100000004d010b', [
    '00800b',
    '0025ffffffff000000034350550000000831302c32312c33310000000431303133000000000000000006060000000000',
    '00283412120201',
    '002400000002333a',
  ]],
];

const Q10001_LATER_SETTLEMENTS = {
  3: [
    '0029000000000c000000050000000000000064000000640000000c0000000500',
    '000700000276',
    '000a000000a5',
    '00130000004d0000000a',
    '000c0000005b0000000200000001',
    '0019020000000200000001',
    '00140102030000',
  ],
  7: [
    '0029000000000c000000050000000000000064000000640000000c0000000500',
    '00070000027b',
    '000a000000b1',
    '00130000004d0000008a',
    ...Array(2).fill('00840000000000000000000000000000000000000000'),
    '000d00000036000003ec',
    '00190100000001000003ec',
    '00140102060000',
  ],
  11: [
    '0029000000000a000000050000001400000064000000640000000a0000001900',
    '000700000294',
    '000a000000bb',
    '00130000004d0000088a',
    '000c0000005c0000000200000009',
    '0019020000000200000009',
    '00140102090000',
    '00140102000000',
    '00160000004d',
    ...Array(12).fill('00840000000000000000000000000000000000000000'),
    '0018000000004d',
  ],
};

async function enterShadowlandBranch(t, openings, slot) {
  // The full-route account received physical #53 from the same first-land chest.
  const firstLand = Q10001_LAND110.slice(0, -1).map(([command, replies]) => [
    command, replies.map(reply => reply === '000d00000031000003e9' ? '000d00000035000003e9' : reply),
  ]);
  const fixture = await winShadowlandFirstBattle(t, [...firstLand, ...openings]);
  const { scene } = fixture;
  await scene.returnFromBattle();
  await scene.confirmTerrainReward();
  const { encounter } = await scene.enterLand(slot);
  return { ...fixture, encounter };
}

async function enterShadowlandSwordLand(t, openings = Q10001_LATER_OPENINGS) {
  const fixture = await enterShadowlandBranch(t, openings, 3);
  assert.deepEqual(fixture.encounter.opponentCardIds, [1004]);
  assert.equal(fixture.encounter.stage, 11);
  return fixture;
}

test('EX Shadowland confirms the real sword and final gun as physical slot cards on the same quest peer', async (t) => {
  const { session, scene, writes, receive, holdNextPong } = await enterShadowlandSwordLand(t);
  const ownedSlots = () => session.initialData.slotInventory.map(({ inventoryId, cardId, kind, deckIndex }) => [
    inventoryId, kind, cardId, deckIndex,
  ]);
  const sword = Q10001_LATER_SETTLEMENTS[3];
  receive(...sword.slice(0, -1));
  await tick();
  assert.equal(scene.snapshot.adventure.battle.outcome.state, 'awaiting-settlement');
  assert.deepEqual(ownedSlots(), []);
  holdNextPong();
  receive(sword.at(-1));
  await tick();
  assert.equal(writes.at(-1), PONG);
  assert.equal(scene.snapshot.adventure.battle.outcome.state, 'awaiting-settlement');
  assert.deepEqual(ownedSlots(), []);
  receive(PONG);
  await tick();

  const swordOutcome = await scene.returnFromBattle({ encounterKey: '77:3' });
  assert.equal(swordOutcome.state, 'land-cleared');
  assert.deepEqual(swordOutcome.receipt.damage, [3, 0, 0]);
  assert.deepEqual(swordOutcome.receipt.grants, [{ item: false, inventoryId: 91, kind: 2, cardId: 1 }]);
  assert.equal(scene.snapshot.adventure.progress, 10);
  const chest = await scene.confirmTerrainReward();
  assert.equal(chest.treasureId, 20001);
  assert.deepEqual(chest.grant, swordOutcome.receipt.grants[0]);
  assert.deepEqual(ownedSlots(), [[91, 2, 1, 0]]);

  assert.deepEqual(scene.snapshot.adventure.nextLands.map(land => land.slot), [7]);
  const bat = await scene.enterLand(7);
  assert.deepEqual(bat.encounter.playerDamage, [3, 0, 0]);
  receive(...Q10001_LATER_SETTLEMENTS[7]);
  await tick();
  await scene.returnFromBattle({ encounterKey: '77:7' });
  assert.equal((await scene.confirmTerrainReward()).card.cardId, 1004);
  assert.equal(scene.snapshot.adventure.progress, 138);
  assert.deepEqual(scene.snapshot.adventure.nextLands.map(land => land.slot), [11]);

  const terminal = await scene.enterLand(11);
  assert.deepEqual(terminal.encounter.opponentCardIds, [1013]);
  assert.deepEqual(terminal.encounter.playerDamage, [6, 0, 0]);
  const gun = Q10001_LATER_SETTLEMENTS[11];
  receive(...gun.slice(0, -1));
  await tick();
  assert.equal(scene.snapshot.adventure.battle.outcome.state, 'awaiting-settlement');
  assert.deepEqual(ownedSlots(), [[91, 2, 1, 0]]);
  receive(gun.at(-1));
  await tick();
  const { state, quest, receipt } = scene.snapshot.adventure.battle.outcome;
  assert.equal(state, 'settled');
  assert.deepEqual(quest, { inventoryId: 77, result: 0 });
  assert.deepEqual(receipt.map, { questFlag: null, questClearNum: null, progress: 2186 });
  assert.equal(receipt.treasure.treasureId, 20009);
  assert.deepEqual(receipt.treasure.grant, { item: false, inventoryId: 92, kind: 2, cardId: 9 });
  assert.deepEqual(ownedSlots(), [[91, 2, 1, 0], [92, 2, 9, 0]]);
  assert.deepEqual(session.initialData.deckCollection.binder, [
    { inventoryId: 53, cardId: 1001 }, { inventoryId: 54, cardId: 1004 },
  ]);
  assert.equal(session.initialData.avatar.exp, 660);
  assert.equal(session.initialData.avatar.gems, 187);
  assert.equal(scene.snapshot.energy, 3);
  assert.equal(scene.snapshot.questFlag, 4);
  assert.equal(scene.snapshot.questClearNum, 0);
  assert.equal(session.initialData.deckChoices[0].status, 0);
  assert.deepEqual(scene.snapshot.rows, []);
  await scene.returnFromBattle({ encounterKey: '77:11' });
  assert.equal(scene.snapshot.adventure, null);
  assert.equal(writes.filter(body => body.startsWith('0010')).length, 4);
  assert.equal(writes.filter(body => body.startsWith('0000')).length, 1);
});

test('EX Shadowland refuses the sword chest without its matching physical event card grant', async (t) => {
  for (const [name, substitute] of [
    ['missing SC12', []],
    ['different slot kind', ['000c0000005b0000000100000001']],
    ['different card ID', ['000c0000005b0000000200000009']],
  ]) {
    await t.test(name, async (t) => {
      const { session, scene, receive } = await enterShadowlandSwordLand(t, Q10001_LATER_OPENINGS.slice(0, 1));
      const frames = Q10001_LATER_SETTLEMENTS[3].flatMap(frame => frame.startsWith('000c') ? substitute : [frame]);
      receive(...frames);
      await tick();
      assert.equal(scene.snapshot.adventure.battle.outcome.state, 'uncertain');
      assert.deepEqual(session.initialData.slotInventory, []);
      assert.equal(scene.snapshot.adventure.progress, 2);
      await assert.rejects(scene.returnFromBattle({ encounterKey: '77:3' }), { kind: 'quest-return-uncertain' });
    });
  }
});

// Recorded middle route openings and settlement changes from the identical Ruby/Rust middle-*.json wire.
test('EX Shadowland preserves both physical copies when the middle and final chests award the same event card master', async (t) => {
  const openings = [
    ['00100000004d0104', [
      '008004',
      '0025ffffffff000000034350550000000831302c32312c33310000000431303130000000000000000003000000000000',
      '00283512120201',
      '002400000002333a',
    ]],
    ['00100000004d0107', [
      '008007',
      '0025ffffffff000000034350550000000831302c32312c3331000000043130303400000000000000000b040000000000',
      ...Q10001_LATER_OPENINGS[1][1].slice(2),
    ]],
    ['00100000004d010b', [
      '00800b',
      '0025ffffffff000000034350550000000831302c32312c33310000000431303133000000000000000006070000000000',
      ...Q10001_LATER_OPENINGS[2][1].slice(2),
    ]],
  ];
  const { session, scene, receive, encounter } = await enterShadowlandBranch(t, openings, 4);
  assert.deepEqual(encounter.opponentCardIds, [1010]);
  const stored = () => {
    const { rows, status } = session.readLobbyEventCards();
    assert.equal(status, 'ready');
    assert.deepEqual(rows, session.initialData.slotInventory);
    return rows.map(({ inventoryId, cardId, deckIndex }) => [inventoryId, cardId, deckIndex]);
  };
  receive(
    '0029000000000d000000050000000000000064000000640000000d0000000500',
    '000700000276',
    '000a000000a6',
    '00130000004d00000012',
    '000c0000005b0000000200000009',
    '0019020000000200000009',
    '00140102040000',
  );
  await tick();
  await scene.returnFromBattle({ encounterKey: '77:4' });
  const first = await scene.confirmTerrainReward();
  assert.deepEqual(first.grant, { item: false, inventoryId: 91, kind: 2, cardId: 9 });
  assert.deepEqual(stored(), [[91, 9, 0]]);

  const bat = await scene.enterLand(7);
  assert.deepEqual(bat.encounter.playerDamage, [4, 0, 0]);
  const batWin = Q10001_LATER_SETTLEMENTS[7];
  receive(...batWin.slice(0, 2), '000a000000b2', '00130000004d00000092',
    ...batWin.slice(4, -1), '00140102070000');
  await tick();
  await scene.returnFromBattle({ encounterKey: '77:7' });
  await scene.confirmTerrainReward();

  const terminal = await scene.enterLand(11);
  assert.deepEqual(terminal.encounter.playerDamage, [7, 0, 0]);
  const gun = Q10001_LATER_SETTLEMENTS[11];
  receive(...gun.slice(0, 2), '000a000000bc', '00130000004d00000892',
    ...gun.slice(4, 6), '001401020a0000', ...gun.slice(7, -1));
  await tick();
  assert.deepEqual(stored(), [[91, 9, 0]]);
  receive(gun.at(-1));
  await tick();
  const { receipt } = await scene.returnFromBattle({ encounterKey: '77:11' });
  assert.deepEqual(receipt.treasure.grant, { item: false, inventoryId: 92, kind: 2, cardId: 9 });
  assert.deepEqual(stored(), [[91, 9, 0], [92, 9, 0]]);
});

// Matched original Ruby and Rust Quest request/reply bodies from quest-ex-moonland-timed-pass-parity/expected.json.
const TIMED_MOON_WIRE = {
  shortGrant: ['00070000008f00000004', ['00060000004d00000000000000050000006400000000016e', '007f0000008f']],
  longGrant: ['00070000009000000004', ['00060000004e000000000000000a0000006400000000016e', '007f00000090']],
  full: ['00070000009100000004', []],
  shortReveal: ['00110000004d', ['00110000004d0000002762']],
  confirm: ['000c0000004d01', ['00110000004d0100002762']],
  start: ['000d0000004d01', ['00040000000100000000', '00110000004d0200002762']],
  fullAfterStart: ['00070000009200000004', []],
  longReveal: ['00110000004e', ['00110000004e0000002762']],
  discountGrant: ['00070000009300000004', ['00060000004f00000000000000050000004b00000000016e', '007f00000093']],
  discountReveal: ['00110000004f', ['00110000004f0000002762']],
};

function timedMoonClock(t) {
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return async (milliseconds) => {
    now += milliseconds;
    t.mock.timers.tick(milliseconds);
    await tick();
  };
}

test('timed Moon passes keep two redacted searches, refuse overflow quietly and start the revealed row at 3 AP', async (t) => {
  const advance = timedMoonClock(t);
  const { shortGrant, longGrant, full, shortReveal, confirm, start, fullAfterStart } = TIMED_MOON_WIRE;
  const { scene, session, writes } = await openScene(t, {
    itemId: 35, inventoryId: 143, worldMap: true, emptyQuestInventory: true, questClearNum: 0, questCapacity: 2,
    avatarItems: [[143, 35], [144, 36], [145, 35], [146, 36]]
      .map(([inventoryId, itemId]) => ({ inventoryId, itemId, state: 0 })),
    replay: { steps: [shortGrant, longGrant, full, shortReveal, confirm, start, fullAfterStart] },
  });
  const obtained = [];
  const onQuestObtained = quest => obtained.push(quest);
  const options = { mapIndex: 4, onQuestObtained };
  const short = { inventoryId: 77, questId: 0, status: 4, findSeconds: 7200, receivedAt: 1000, dueAt: 7201001 };
  const long = { inventoryId: 78, questId: 0, status: 4, findSeconds: 259200, receivedAt: 2000, dueAt: 259202001 };
  assert.deepEqual(await scene.useAvatarItem(143, options), { inventoryId: 143, itemId: 35, quest: short });
  await advance(1000);
  assert.deepEqual(await scene.useAvatarItem(144, options), { inventoryId: 144, itemId: 36, quest: long });
  assert.deepEqual(scene.snapshot.rows, [short, long]);
  assert.deepEqual(obtained, []);
  await assert.rejects(scene.acknowledge(77), { kind: 'quest-confirm-unavailable' });
  await assert.rejects(scene.start(78), { kind: 'quest-start-unavailable' });

  assert.equal(await scene.useAvatarItem(145, options), null);
  assert.equal(scene.canUseAvatarItem(145), true);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [145, 146]);
  assert.deepEqual(scene.snapshot.rows, [short, long]);
  assert.equal(scene.snapshot.energy, 4);

  await advance(7198999);
  assert.ok(!writes.includes(shortReveal[0]));
  await advance(1);
  assert.ok(!writes.includes(shortReveal[0]));
  await advance(1);
  assert.deepEqual(writes.slice(-2), [shortReveal[0], PONG]);
  assert.deepEqual(scene.snapshot.rows, [{ inventoryId: 77, questId: 10082, status: 0 }, long]);

  assert.deepEqual(await scene.acknowledge(77), { inventoryId: 77, questId: 10082, status: 1 });
  const started = await scene.start(77);
  assert.equal(started.row.status, 2);
  assert.equal(scene.snapshot.adventure.inventoryId, 77);
  assert.equal(scene.snapshot.adventure.questId, 10082);
  assert.equal(scene.snapshot.energy, 1);
  assert.deepEqual(scene.snapshot.rows[1], long);
  assert.equal(await scene.useAvatarItem(146, options), null);
  assert.equal(scene.canUseAvatarItem(146), true);
  assert.deepEqual(session.readAvatarItems().rows.map(row => row.inventoryId), [145, 146]);
  assert.deepEqual(obtained, []);
  assert.equal(writes.filter(hex => hex.startsWith('0000')).length, 1);
});

test('timed Moon discoveries preserve both the discounted 90-minute deadline and the three-day deadline', async (t) => {
  const { discountGrant, discountReveal, longGrant, longReveal } = TIMED_MOON_WIRE;
  for (const [name, itemId, inventoryId, questInventoryId, seconds, grant, reveal] of [
    ['75 percent find power', 35, 147, 79, 5400, discountGrant, discountReveal],
    ['three days at 100 percent', 36, 144, 78, 259200, longGrant, longReveal],
  ]) {
    await t.test(name, async (t) => {
      const advance = timedMoonClock(t);
      const { scene, session, writes } = await openScene(t, {
        itemId, inventoryId, worldMap: true, emptyQuestInventory: true,
        avatarItems: [{ inventoryId, itemId, state: 0 }],
        replay: { steps: [grant, reveal] },
      });
      const obtained = [];
      const use = await scene.useAvatarItem(inventoryId, { mapIndex: 4, onQuestObtained: quest => obtained.push(quest) });
      assert.deepEqual(use.quest, {
        inventoryId: questInventoryId, questId: 0, status: 4, findSeconds: seconds,
        receivedAt: 1000, dueAt: 1000 + seconds * 1000 + 1,
      });
      assert.deepEqual(session.readAvatarItems().rows, []);
      await advance(seconds * 1000 - 1);
      assert.ok(!writes.includes(reveal[0]));
      await advance(1);
      assert.ok(!writes.includes(reveal[0]));
      await advance(1);
      assert.deepEqual(writes.slice(-2), [reveal[0], PONG]);
      assert.deepEqual(scene.snapshot.rows, [{ inventoryId: questInventoryId, questId: 10082, status: 0 }]);
      assert.deepEqual(obtained, []);
      assert.equal(scene.snapshot.energy, 4);
      assert.equal(writes.filter(hex => hex.startsWith('0000')).length, 1);
    });
  }
});

test('a timed Moon pass reveals on the same peer after an active Q10082 land receipt without disturbing that adventure', async (t) => {
  const advance = timedMoonClock(t);
  const { shortGrant, longGrant, shortReveal, longReveal, confirm, start } = TIMED_MOON_WIRE;
  const landCommand = '00100000004d0101';
  const positions = [
    [1, 38, '審判之丘', 6, 7, [3, 4, 5], 'fixedGemTreasure', { treasureId: 50003, type: 5, slotType: 1, value: 100 }],
    [3, 26, '古代樹', 1, 2, [7], 'fixedGemTreasure', { treasureId: 50003, type: 5, slotType: 1, value: 100 }],
    [4, 22, '嫩綠之林', 1, 2, [7], 'fixedGemTreasure', { treasureId: 50003, type: 5, slotType: 1, value: 100 }],
    [5, 24, '★嫩綠之林', 1, 2, [7], 'fixedCharacterTreasure', { treasureId: 51, type: 1, slotType: 1, value: 51 }],
    [7, 30005, '幸運草原', 1, 0, [], 'fixedGrantTreasure', { treasureId: 30005, type: 3, slotType: 1, value: 5 }],
  ].map(([slot, id, name, stage, nextMask, nextSlots, kind, treasure]) => ({
    slot, id, name, caption: '', stage, nextMask, nextSlots, enemyId: 0, eventNo: 0, emptyTerrain: false,
    [kind]: treasure,
  }));
  t.mock.method(globalThis, 'fetch', async input => input === '/api/quest-catalog?id=10082'
    ? Response.json({ quests: [{ id: 10082, mapId: 102, kind: 0, mapClearTarget: 99, positions }] })
    : new Response(null, { status: 404 }));
  const { scene, session, writes, receive } = await openScene(t, {
    itemId: 35, inventoryId: 143, worldMap: true, emptyQuestInventory: true,
    avatarItems: [{ inventoryId: 143, itemId: 35, state: 0 }, { inventoryId: 144, itemId: 36, state: 0 }],
    replay: { steps: [shortGrant, longGrant, shortReveal, confirm, start, [landCommand, []], longReveal] },
  });
  const obtained = [];
  const options = { mapIndex: 4, onQuestObtained: quest => obtained.push(quest) };
  const short = (await scene.useAvatarItem(143, options)).quest;
  await advance(1000);
  const long = (await scene.useAvatarItem(144, options)).quest;
  await advance(short.dueAt - long.receivedAt);
  await scene.acknowledge(77);
  await scene.start(77);
  await advance(long.dueAt - short.dueAt - 1);

  const entering = scene.enterLand(1);
  await tick();
  assert.equal(writes.at(-1), landCommand);
  await advance(1);
  assert.ok(!writes.includes(longReveal[0]));
  // Genuine first_moon_land transfer and gem award before the already-due search can take the peer.
  receive('008001', '00130000004d00000002', '000a000000f2', '0019050000000100000064');
  await entering;
  const previousRow = scene.snapshot.rows[0];
  const previousAdventure = scene.snapshot.adventure;
  assert.equal(previousAdventure.state, 'terrain-reward');
  assert.equal(previousAdventure.slot, 1);
  assert.equal(previousAdventure.progress, 2);
  assert.equal(previousAdventure.fixedGemTreasure.amount, 100);
  await advance(1);

  assert.deepEqual(writes.slice(-2), [longReveal[0], PONG]);
  assert.deepEqual(scene.snapshot.rows, [previousRow, { inventoryId: 78, questId: 10082, status: 0 }]);
  assert.deepEqual(scene.snapshot.adventure, previousAdventure);
  assert.equal(session.initialData.deckChoices[0].status, 1);
  assert.deepEqual(scene.snapshot.questDecks, []);
  assert.equal(scene.snapshot.energy, 1);
  assert.equal(session.initialData.avatar.gems, 242);
  assert.deepEqual(obtained, []);
  assert.equal(writes.filter(hex => hex.startsWith('0000')).length, 1);
  await scene.confirmTerrainReward();
  assert.deepEqual(scene.snapshot.adventure.nextLands.map(land => land.slot), [3, 4, 5]);
});

test('due discovery and battle land settlement retain their observers and receive separate ordered Pongs', async (t) => {
  const { longGrant, longReveal } = TIMED_MOON_WIRE;
  for (const first of ['discovery', 'land settlement']) {
    await t.test(first, async (t) => {
      const advance = timedMoonClock(t);
      const scout = { inventoryId: 144, itemId: 36, state: 0 };
      const primary = { inventoryId: 142, itemId: 31, state: 0 };
      const [shadowPass, ...battleSteps] = Q10001_LAND110.slice(0, -2);
      const [commit, win] = Q10001_LAND110.at(-2);
      const steps = [shadowPass, longGrant, ...battleSteps, [commit, win.slice(0, -1)], longReveal];
      const { scene, session, writes, receive, holdNextPong } = await openShadowlandScene(t, steps, [primary, scout]);
      await scene.useAvatarItem(142, { mapIndex: 4 });
      await scene.useAvatarItem(144, { mapIndex: 4 });
      await advance(259200000);
      await scene.acknowledge(77);
      await scene.start(77);
      await scene.enterLand(1);
      await playShadowlandFirstBattle(scene);
      const battleOutcome = () => scene.snapshot.adventure.battle.outcome;
      assert.equal(battleOutcome().state, 'awaiting-settlement');
      const offset = writes.length;
      const wounds = win.at(-1);
      assert.equal(wounds, '00140102000000');
      holdNextPong();
      if (first === 'discovery') {
        await advance(1);
        assert.deepEqual(writes.slice(offset), [longReveal[0], PONG]);
        receive(wounds);
        await tick();
        assert.deepEqual(writes.slice(offset), [longReveal[0], PONG]);
        receive(PONG);
        await tick();
        assert.deepEqual(writes.slice(offset), [longReveal[0], PONG, PONG]);
      } else {
        receive(wounds);
        await tick();
        assert.deepEqual(writes.slice(offset), [PONG]);
        await advance(1);
        assert.deepEqual(writes.slice(offset), [PONG]);
        receive(PONG);
        await tick();
        await advance(1);
        assert.deepEqual(writes.slice(offset), [PONG, longReveal[0], PONG]);
      }
      assert.equal(battleOutcome().state, 'land-cleared');
      assert.deepEqual(battleOutcome().receipt.cards, [{ inventoryId: 49, cardId: 1001 }]);
      assert.deepEqual(scene.snapshot.rows[1], { inventoryId: 78, questId: 10082, status: 0 });
      assert.equal(session.initialData.deckChoices[0].status, 1);
      assert.equal(scene.snapshot.energy, 3);
      assert.equal(writes.filter(hex => hex.startsWith('0000')).length, 1);
      await scene.returnFromBattle();
      assert.equal((await scene.confirmTerrainReward()).card.cardId, 1001);
    });
  }
});

test('an unconfirmed discovery Pong cannot be borrowed by the current adventure', async (t) => {
  const { longGrant, longReveal } = TIMED_MOON_WIRE;
  for (const [name, discoveryReply] of [
    ['SC17 without a timely Pong', longReveal],
    ['confirmed silent discovery', [longReveal[0], []]],
  ]) {
    await t.test(name, async (t) => {
      const advance = timedMoonClock(t);
      const items = [{ inventoryId: 142, itemId: 31, state: 0 }, { inventoryId: 144, itemId: 36, state: 0 }];
      const [shadowPass, confirm, start, opening] = Q10001_LAND110;
      const steps = [shadowPass, longGrant, confirm, start, discoveryReply, opening];
      const { scene, writes, receive, holdNextPong } = await openShadowlandScene(t, steps, items);
      await scene.useAvatarItem(142, { mapIndex: 4 });
      await scene.useAvatarItem(144, { mapIndex: 4 });
      await scene.acknowledge(77);
      await scene.start(77);
      const current = scene.snapshot.adventure;
      holdNextPong();
      await advance(259200001);
      assert.deepEqual(writes.slice(-2), [longReveal[0], PONG]);
      const missingPong = discoveryReply[1].length > 0;
      if (missingPong) await advance(8000);
      receive(PONG);
      await tick();
      assert.deepEqual(scene.snapshot.adventure, current);
      assert.equal(scene.snapshot.rows[1].status, 4);
      if (missingPong) {
        await assert.rejects(scene.enterLand(1), { kind: 'quest-item-uncertain' });
        assert.ok(!writes.includes(opening[0]));
      } else {
        const { encounter } = await scene.enterLand(1);
        assert.deepEqual(encounter.opponentCardIds, [1001]);
        assert.ok(writes.includes(opening[0]));
      }
    });
  }
});
