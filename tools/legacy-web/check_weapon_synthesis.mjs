import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';
import { createAchievementRecords } from '../../web-client/achievement-data.js';
import { createQuestDataReader } from '../../web-client/quest-data.js';
import { canCombineLobbyWeaponPair, canCombineLobbyWeaponSelection, getSynthesisPassiveId, isLobbyAddedPassiveBase, isLobbyCrestWeapon,
  LOBBY_PASSIVE_SYNTHESIS_MATERIALS } from '../../web-client/session.js';
import { encodeCommand, readReply } from '../../web-client/wire.js';

const sessionSource = new URL('../../web-client/session.js', import.meta.url);
const scratch = await mkdtemp(join(tmpdir(), 'unlight-weapon-synthesis-'));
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

// Captured from the original Lobby controller and verified against its fresh Data SC6 profiles.
const initialCommand = '0010000b31353330372c3135333038';
const reliefCommand = '0010000b31353330372c3135333039';
const initialUpdate = '0042789c6360b03ecdc0a0accbc8c0f09f81818189010244181080d9a0c60041011532b0c2e500ae870431';
const reliefUpdate = '0042789c6360b03ecdc0a0accbc8c0f09f81818189010244181080d9a0c6008902626546981c00afd80452';
const success = '000f010000232d00003bcb';
const refusal = '000f000000000000000000';
const mineral = { baseInventoryId: 15307, materialInventoryIds: [15308] };
const relief = { baseInventoryId: 15307, materialInventoryIds: [15309] };
const weapon = (inventoryId, cardId, deckIndex = 0) => Object.freeze({
  inventoryId, cardId, kind: 0, deckIndex, deckPosition: 0, cardPosition: 0, combined: false,
});
const equipped = weapon(15306, 208, 1);
const initialRows = Object.freeze([weapon(15307, 1), weapon(15308, 5000), weapon(15309, 5025), equipped]);
const combinedData = (level, exp, passiveSlots) => ({
  base: [1, 0, 0, -1], baseMax: 2, add: [0, 0, 0, 0], addMax: 20, counts: [0, 0], maxCounts: [0, 0],
  level, exp, passiveSlots, passivePasses: [], passiveIds: [], restriction: '',
});
const weapons = [[1, 0, 0, 10, 5], [208, 0, 2, 10, 5], [5000, 1, 0, 1, 5], [5025, 1, 0, 10, 30], [9005, 2, 1, 10, 20]]
  .map(([id, weaponType, cardCost, materialUseCount, materialExp]) => ({
    id, weaponType, cardCost, materialUseCount, materialExp, restriction: '',
  }));
weapons[0].materialAddParams = 0x01000000;
weapons.find(row => row.id === 5025).materialAddParams = 0;
weapons.find(row => row.id === 9005).passiveIds = [];
weapons.push({ id: 10000, weaponType: 2, cardCost: 1, materialUseCount: 10, materialExp: 30, restriction: '1', passiveIds: [41] });
const grunwald = { inventoryId: 1947, id: 21, parentId: 3, kind: 0, slot: 0, deckCost: 8 };

function authenticatedLobby(t, rows = initialRows, cost, actors = [grunwald], weaponDefinitions = weapons) {
  let pushed;
  let observer;
  let waitingPong;
  const writes = [];
  const weaponRequests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const request = new URL(url, 'http://localhost');
    assert.equal(request.pathname, '/api/deck-character-catalog');
    if (request.searchParams.has('ids')) {
      const ids = request.searchParams.get('ids').split(',').map(Number);
      return Response.json({ cards: actors.filter(actor => ids.includes(actor.id)) });
    }
    const ids = request.searchParams.get('weaponIds').split(',').map(Number);
    weaponRequests.push(ids);
    return Response.json({ weapons: weaponDefinitions.filter(row => ids.includes(row.id)) });
  });
  const auth = { assertOpen() {}, closed: new Promise(() => {}), async close() {} };
  const lobby = { ...auth,
    send(command, fields) { writes.push(Buffer.from(encodeCommand(command, fields).subarray(2, -1)).toString('hex')); },
    ask(command, fields, replies, { onSend }) {
      assert.equal(command, 3);
      assert.deepEqual(replies, [35]);
      this.send(command, fields);
      onSend();
      return new Promise(resolve => { waitingPong = resolve; });
    },
    observe(commands, receive, accepts) {
      assert.deepEqual(commands, commands.includes(66) ? [66, 15] : [34, 68, 11]);
      assert.equal(observer, undefined);
      observer = { commands, receive, accepts };
      return () => { observer = undefined; };
    },
  };
  const cards = actors.map(({ inventoryId, id }, position) => ({ inventoryId, cardId: id, position }));
  const deck = { index: 1, status: 0, cost, cards };
  const session = activeSession(auth, [{ socket: lobby, port: 12002, verified: true }, { socket: auth, port: 12003, verified: true }],
    2, new Uint8Array(32), {
      avatar: { id: 2, energy: 5, energyMax: 5, gems: 1000, questDecks: [] }, questData: { rows: [] },
      deckCollection: { binder: [], deck }, selectedDeck: deck, deckChoices: [deck], slotInventory: rows,
    }, listener => { pushed = listener; }, true, [], createAchievementRecords());
  t.after(() => session.close());
  return { session, writes, weaponRequests, feed(...packets) {
    for (const hex of packets) {
      const body = Buffer.from(hex, 'hex');
      const reply = readReply(body);
      if (reply.command === 35 && waitingPong) {
        const resolve = waitingPong;
        waitingPong = undefined;
        resolve(reply);
      } else if (observer?.commands.includes(reply.command) && (!observer.accepts || observer.accepts(readReply(body)))) observer.receive(reply);
      else observeLobbyAvatar(reply, pushed);
    }
  } };
}

test('original SC66 then SC15 mutates the same physical weapon and retires each confirmed Binder material', async t => {
  const { session, writes, feed } = authenticatedLobby(t);
  const deck = session.initialData.deckChoices;
  const states = [];
  session.subscribeLobbyWeaponCards(snapshot => states.push(snapshot));
  const view = new AbortController();
  const first = session.combineLobbyWeapon(mineral, { signal: view.signal });
  await tick();
  assert.deepEqual(writes, [initialCommand]);
  feed(initialUpdate);
  view.abort(); // Closing the view after CS16 leaves the session responsible for its receipt.
  await tick();
  assert.equal(session.getLobbyWeaponSynthesisState(), 'pending');
  assert.equal(session.initialData.slotInventory, initialRows);
  assert.equal(states.length, 1);
  await assert.rejects(session.combineLobbyWeapon(mineral), { kind: 'busy' });
  feed(success);
  const firstReceipt = await first;
  assert.deepEqual(firstReceipt, { weapon: { ...initialRows[0], cardId: 9005, combined: true,
    combinedData: combinedData(1, 5, 0) }, consumedInventoryIds: [15308] });
  assert.equal(session.initialData.slotInventory[2], equipped);
  assert.deepEqual(session.initialData.slotInventory.map(row => row.inventoryId), [15307, 15309, 15306]);
  assert.equal(states.length, 2);

  const second = session.combineLobbyWeapon(relief);
  await tick();
  assert.deepEqual(writes, [initialCommand, reliefCommand]);
  feed(reliefUpdate, success);
  const secondReceipt = await second;
  assert.deepEqual(secondReceipt, { weapon: { ...firstReceipt.weapon, combinedData: combinedData(3, 35, 1) },
    consumedInventoryIds: [15309] });
  assert.equal(session.readLobbyWeaponCards().rows[0], secondReceipt.weapon);
  assert.equal(session.initialData.deckChoices, deck);
  assert.equal(session.initialData.slotInventory[1], equipped);
  assert.equal(session.getLobbyWeaponSynthesisState(), 'idle');
  feed(reliefUpdate, success, '001e00003bcc0000001388'); // Stale grant of the retired physical mineral.
  assert.deepEqual(session.initialData.slotInventory, [secondReceipt.weapon, equipped]);
  assert.equal(states.length, 3);
});

test('authentic false SC15 keeps the selected weapon and material available', async t => {
  const { session, writes, feed } = authenticatedLobby(t);
  await assert.rejects(session.combineLobbyWeapon(relief), { kind: 'lobby-weapon-synthesis-unavailable' });
  await assert.rejects(session.combineLobbyWeapon({ ...mineral, materialInventoryIds: [equipped.inventoryId] }),
    { kind: 'lobby-weapon-synthesis-unavailable' });
  await assert.rejects(session.combineLobbyWeapon({ ...mineral, materialInventoryIds: [15308, 15308] }),
    { kind: 'lobby-weapon-synthesis-unavailable' });
  assert.deepEqual(writes, []);
  const rejected = assert.rejects(session.combineLobbyWeapon(mineral), { kind: 'lobby-weapon-synthesis-rejected' });
  await tick();
  assert.deepEqual(writes, [initialCommand]);
  feed(refusal);
  await rejected;
  assert.equal(session.getLobbyWeaponSynthesisState(), 'idle');
  assert.equal(session.initialData.slotInventory, initialRows);
});

for (const [label, packets] of [
  ['SC15 precedes SC66', [success, initialUpdate]],
  ['SC66 precedes a false SC15', [initialUpdate, refusal]],
  ['SC66 belongs to the wrong stage', [reliefUpdate, success]],
  ['SC66 repeats before SC15', [initialUpdate, initialUpdate, success]],
  ['SC66 contains invalid compressed data', ['00420000', success]],
]) {
  test(`weapon synthesis holds inventory unchanged if ${label}`, async t => {
    const { session, feed, writes } = authenticatedLobby(t);
    const result = assert.rejects(session.combineLobbyWeapon(mineral), { kind: 'lobby-weapon-synthesis-uncertain' });
    await tick();
    feed(...packets);
    await result;
    assert.equal(session.initialData.slotInventory, initialRows);
    assert.equal(session.getLobbyWeaponSynthesisState(), 'uncertain');
    await assert.rejects(session.combineLobbyWeapon(mineral), { kind: 'lobby-weapon-synthesis-uncertain' });
    assert.deepEqual(writes, [initialCommand]);
  });
}

test('a missing SC15 keeps Binder changes unconfirmed after timeout and ignores the late reply', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session, feed, writes } = authenticatedLobby(t);
  const pending = assert.rejects(session.combineLobbyWeapon(mineral), { kind: 'lobby-weapon-synthesis-uncertain' });
  await tick();
  feed(initialUpdate);
  t.mock.timers.tick(8000);
  await pending;
  feed(success);
  assert.equal(session.initialData.slotInventory, initialRows);
  assert.equal(session.getLobbyWeaponSynthesisState(), 'uncertain');
  await assert.rejects(session.combineLobbyWeapon(mineral), { kind: 'lobby-weapon-synthesis-uncertain' });
  assert.deepEqual(writes, [initialCommand]);
});

const { passiveIds: omittedFirstPassives, restriction: omittedFirstRestriction, ...initialPacked } = combinedData(1, 5, 0);
const ordinaryBase = Object.freeze({ ...weapon(15308, 9005), combined: true, combinedData: Object.freeze(initialPacked) });
const ordinaryEquipped = weapon(15306, 1, 1);
const ordinaryMaterial = weapon(15310, 1);
const firstWeaponReward = Object.freeze({ inventoryId: 15307, cardId: 33, kind: 2, deckIndex: 0, deckPosition: 0, cardPosition: 0 });
const ordinaryPair = { baseInventoryId: ordinaryBase.inventoryId, materialInventoryIds: [ordinaryMaterial.inventoryId] };
// Exact Lobby bodies from the stock Ruby purchase and synthesis of physical #15310.
const ordinaryCommand = '0010000b31353330382c3135333130';
const ordinaryShopGrant = '001e00003bce0000000000000001';
const ordinaryFinal = '000f010000232d00003bcc';
const ordinaryUpdate = '0042789c6360b03ec3c0a0accbc8c0f09f81818109488380080302301bd41820282620e682cb0100af320439';

test('only the supported physical Binder pair can use the ordinary El Knife as material', async t => {
  const baseMaster = weapons.find(row => row.id === 9005);
  const knifeMaster = weapons.find(row => row.id === 1);
  assert.equal(canCombineLobbyWeaponPair(ordinaryBase, ordinaryMaterial, baseMaster, knifeMaster), true);
  assert.equal(canCombineLobbyWeaponPair(ordinaryBase, ordinaryEquipped, baseMaster, knifeMaster), false);
  assert.equal(canCombineLobbyWeaponPair(ordinaryBase, ordinaryMaterial, baseMaster, { ...knifeMaster, materialAddParams: 0 }), false);
  assert.equal(canCombineLobbyWeaponPair({ ...ordinaryBase, combinedData: { ...initialPacked, add: [1, 0, 0, 0] } },
    ordinaryMaterial, baseMaster, knifeMaster), false);
  const rows = Object.freeze([ordinaryBase, ordinaryEquipped]);
  const { session, writes } = authenticatedLobby(t, rows);
  await assert.rejects(session.combineLobbyWeapon(ordinaryPair), { kind: 'lobby-weapon-synthesis-unavailable' });
  await assert.rejects(session.combineLobbyWeapon({ ...ordinaryPair, materialInventoryIds: [ordinaryEquipped.inventoryId] }),
    { kind: 'lobby-weapon-synthesis-unavailable' });
  assert.deepEqual(writes, []);
});

test('ordinary weapon synthesis applies the original paired receipt to the same dagger and retires only the purchased material', async t => {
  const { session, writes, feed } = authenticatedLobby(t, Object.freeze([firstWeaponReward, ordinaryBase, ordinaryEquipped]));
  const initialRoster = session.initialData.deckChoices;
  feed(ordinaryShopGrant, '001900000000');
  const before = session.initialData.slotInventory;
  assert.deepEqual(before, [firstWeaponReward, ordinaryBase, ordinaryEquipped, ordinaryMaterial]);
  const updates = [];
  session.subscribeLobbyWeaponCards(snapshot => updates.push(snapshot));
  const pending = session.combineLobbyWeapon(ordinaryPair);
  await tick();
  assert.deepEqual(writes, [ordinaryCommand]);
  feed(ordinaryUpdate);
  await tick();
  await assert.rejects(session.combineLobbyWeapon(ordinaryPair), { kind: 'busy' });
  assert.equal(session.getLobbyWeaponSynthesisState(), 'pending');
  assert.equal(session.initialData.slotInventory, before);
  assert.equal(updates.length, 1);
  feed(ordinaryFinal);
  const receipt = await pending;
  const improved = { ...ordinaryBase, combinedData: { ...combinedData(2, 10, 0), add: [1, 0, 0, 0] } };
  assert.deepEqual(receipt, { weapon: improved, consumedInventoryIds: [ordinaryMaterial.inventoryId] });
  assert.deepEqual(session.initialData.slotInventory, [firstWeaponReward, improved, ordinaryEquipped]);
  assert.equal(session.initialData.slotInventory[0], firstWeaponReward);
  assert.equal(session.initialData.slotInventory[2], ordinaryEquipped);
  assert.equal(session.initialData.deckChoices, initialRoster);
  assert.equal(session.initialData.avatar.gems, 0);
  assert.equal(updates.length, 2);
  feed(ordinaryShopGrant); // Repeated inventory receipt cannot revive the consumed copy.
  assert.deepEqual(session.initialData.slotInventory, [firstWeaponReward, improved, ordinaryEquipped]);
  assert.equal(updates.length, 2);
});

for (const [field, offset, value] of [['base vector', 8, 2], ['old-level clamp', 16, 2]]) {
  test(`ordinary weapon synthesis rejects a changed ${field}`, async t => {
    const rows = Object.freeze([ordinaryBase, ordinaryEquipped, ordinaryMaterial]);
    const { session, writes, feed } = authenticatedLobby(t, rows);
    const rejected = assert.rejects(session.combineLobbyWeapon(ordinaryPair), { kind: 'lobby-weapon-synthesis-uncertain' });
    await tick();
    const invalid = inflateSync(Buffer.from(ordinaryUpdate.slice(4), 'hex'));
    invalid.writeInt8(value, offset);
    feed('0042' + deflateSync(invalid).toString('hex'), ordinaryFinal);
    await rejected;
    assert.deepEqual(writes, [ordinaryCommand]);
    assert.equal(session.initialData.slotInventory, rows);
    assert.equal(session.getLobbyWeaponSynthesisState(), 'uncertain');
  });
}

// Existing combined weapon from the original Data SC6 packed `3|35|16777345|0|536881152|268435456`.
const { passiveIds: omittedIds, restriction: omittedRestriction, ...packed } = combinedData(3, 35, 1);
const packedCombined = Object.freeze({ ...weapon(15307, 9005), combined: true, combinedData: Object.freeze(packed) });
const weaponMove = direction => ({ deckIndex: 1, deckPosition: 0, kind: 0, direction });

test('original combined weapon edits use the same physical CS6 row and wait through SC68 and Pong', async t => {
  const { session, writes, feed } = authenticatedLobby(t, Object.freeze([packedCombined, equipped]), 10);
  await assert.rejects(session.editDeckSlot(15307, weaponMove('equip')), { kind: 'deck-slot-unavailable' });
  assert.deepEqual(writes, []);
  const expectedWrites = [];
  // Original equipped #208 is explicitly removed before the target seat can accept #9005.
  const placements = [
    [15306, 'unequip', '00060000003bca000001', 0, 1, 8],
    [15307, 'equip', '00060000003bcb010000', 1, 0, 9],
    [15307, 'unequip', '00060000003bcb000001', 0, 1, 8],
    [15306, 'equip', '00060000003bca010000', 1, 0, 10],
  ];
  for (const [inventoryId, direction, command, deckIndex, cardPosition, cost] of placements) {
    const before = session.initialData.slotInventory;
    const placement = session.editDeckSlot(inventoryId, weaponMove(direction));
    await tick();
    expectedWrites.push(command);
    assert.deepEqual(writes, expectedWrites);
    assert.equal(session.initialData.slotInventory, before);
    feed('0044');
    await tick();
    expectedWrites.push('0003');
    assert.deepEqual(writes, expectedWrites);
    assert.equal(session.initialData.slotInventory, before);
    feed('0023');
    const receipt = await placement;
    const moved = session.initialData.slotInventory.find(row => row.inventoryId === inventoryId);
    assert.deepEqual(receipt.slotRows, [moved]);
    assert.equal(receipt.verified, true);
    assert.deepEqual([moved.deckIndex, moved.deckPosition, moved.cardPosition], [deckIndex, 0, cardPosition]);
    assert.equal(session.initialData.slotInventory.find(row => row.inventoryId === 15307).combinedData, packedCombined.combinedData);
    assert.equal(session.initialData.deckChoices[0].cost, cost);
    assert.equal(session.initialData.deckCollection.deck.cost, cost);
  }
});

test('original occupied-slot SC11 is definitive for a combined weapon after the SC68 fence', async t => {
  const rows = Object.freeze([packedCombined, weapon(15306, 208)]);
  const { session, feed, writes } = authenticatedLobby(t, rows, 8);
  const rejected = assert.rejects(session.editDeckSlot(15307, weaponMove('equip')),
    { kind: 'deck-edit-rejected', code: 14, slotRows: [] });
  await tick();
  assert.deepEqual(writes, ['00060000003bcb010000']);
  feed('000b000000000e00003bcb000000', '0044'); // Genuine occupied rejection from an earlier server-side slot state.
  await tick();
  assert.deepEqual(writes, ['00060000003bcb010000', '0003']);
  feed('0023');
  await rejected;
  assert.equal(session.initialData.slotInventory, rows);
  assert.equal(session.initialData.deckChoices[0].cost, 8);
});

test('Binder position saves preserve dirty order and encode unchanged ranks and wrap ranks past 127 like Flash writeByte', async t => {
  const returned = { ...packedCombined, deckPosition: 2 };
  const ordinary = weapon(15308, 1);
  const wrongKind = { ...weapon(15309, 1), kind: 2 };
  const rows = Object.freeze([returned, ordinary, equipped, wrongKind]);
  const { session, feed, writes, weaponRequests } = authenticatedLobby(t, rows, 10);
  const place = (inventoryId, cardPosition = 0) => ({ inventoryId, cardPosition });
  assert.deepEqual(await session.saveLobbyWeaponBinderPositions([]), { slotRows: [], verified: true });
  for (const invalid of [
    [place(15307, -1)], [place(15307, 1.5)], [place(15307), place(15307, 1)],
    [place(15306)], [place(15309)], [place(15310)], [place(15307), undefined],
  ]) await assert.rejects(session.saveLobbyWeaponBinderPositions(invalid), { kind: 'deck-slot-unavailable' });
  assert.deepEqual(writes, []);
  assert.equal(session.initialData.slotInventory, rows);

  const pending = session.saveLobbyWeaponBinderPositions([place(15308), place(15307, 200)]);
  await tick();
  assert.deepEqual(writes, ['00060000003bcc000000']);
  await assert.rejects(session.saveLobbyWeaponBinderPositions([place(15307)]), { kind: 'busy' });
  feed('0044');
  await tick();
  assert.deepEqual(writes, ['00060000003bcc000000', '0003']);
  feed('0023');
  await tick();
  assert.deepEqual(writes, ['00060000003bcc000000', '0003', '00060000003bcb0000c8']);
  assert.equal(session.initialData.slotInventory, rows);
  feed('0044');
  await tick();
  assert.equal(writes.at(-1), '0003');
  feed('0023');
  const updated = { ...returned, deckPosition: 0, cardPosition: 200 };
  assert.deepEqual(await pending, { slotRows: [ordinary, updated], verified: true });
  assert.deepEqual(session.initialData.slotInventory, [updated, ordinary, equipped, wrongKind]);
  assert.equal(session.initialData.slotInventory[0].combinedData, returned.combinedData);
  assert.equal(session.initialData.deckChoices[0].cost, 10);
  assert.deepEqual(weaponRequests, []);
});

test('Binder position saving becomes uncertain when a later move repeats SC68 before Pong', async t => {
  const ordinary = weapon(15308, 1);
  const rows = [packedCombined, ordinary, equipped];
  const { session, feed, writes } = authenticatedLobby(t, rows, 10);
  const placements = [{ inventoryId: packedCombined.inventoryId, cardPosition: 1 }, { inventoryId: ordinary.inventoryId, cardPosition: 2 }];
  const rejected = assert.rejects(session.saveLobbyWeaponBinderPositions(placements), { kind: 'deck-edit-uncertain' });
  await tick();
  feed('0044');
  await tick();
  feed('0023');
  await tick();
  feed('0044');
  await tick();
  assert.equal(session.initialData.slotInventory, rows);
  feed('0044', '0023');
  await rejected;
  assert.equal(session.deckEditState, 'uncertain');
  assert.equal(session.initialData.slotInventory, null);
  await assert.rejects(session.saveLobbyWeaponBinderPositions(placements), { kind: 'deck-edit-unavailable' });
  assert.deepEqual(writes, ['00060000003bcb000001', '0003', '00060000003bcc000002', '0003']);
});

// Original Triumph Thorn initializes with Iron Fairy Relief and reloads as `2|10|0|0|536881152|0`.
const triumph = Object.freeze({ ...weapon(15306, 10000), combined: true, combinedData: Object.freeze({
  base: Object.freeze([0, 0, 0, 0]), baseMax: 2, add: Object.freeze([0, 0, 0, 0]), addMax: 20,
  counts: Object.freeze([0, 0]), maxCounts: Object.freeze([0, 0]), level: 2, exp: 10, passiveSlots: 0,
  passivePasses: Object.freeze([]),
}) });
const evarist = { inventoryId: 1952, id: 3, parentId: 1, kind: 0, slot: 41, deckCost: 14 };
const triumphCopper = weapon(15308, 5025);
const triumphLevelUp = { baseInventoryId: triumph.inventoryId, materialInventoryIds: [triumphCopper.inventoryId] };
// Original Lobby reply bodies for the dedicated Copper Fairy Relief fixture.
const triumphCommand = '0010000b31353330362c3135333038';
const triumphUpdate = '0042789c6360b03ec5c0a02ec000014c505a04c4363104928c2082d9a0c6008902620d46a84a06008fac03d6';
const triumphSuccess = '000f010000271000003bca';

test('only verified Binder Triumph Thorn Lv2/EXP10 and Copper Fairy Relief can level up together', async t => {
  const master = weapons.find(row => row.id === 10000);
  const copper = weapons.find(row => row.id === 5025);
  assert.equal(canCombineLobbyWeaponPair(triumph, triumphCopper, master, copper), true);
  const inSession = { ...triumph, combinedData: { ...triumph.combinedData, passiveIds: [41], restriction: '1' } };
  assert.equal(canCombineLobbyWeaponPair(inSession, triumphCopper, master, copper), true);
  assert.equal(canCombineLobbyWeaponPair({ ...triumph, deckIndex: 1 }, triumphCopper, master, copper), false);
  assert.equal(canCombineLobbyWeaponPair(triumph, { ...triumphCopper, cardId: 5024 }, master, copper), false);
  assert.equal(canCombineLobbyWeaponPair(triumph, triumphCopper, { ...master, passiveIds: [42] }, copper), false);
  assert.equal(canCombineLobbyWeaponPair(triumph, triumphCopper, master, { ...copper, materialAddParams: 1 }), false);
  assert.equal(canCombineLobbyWeaponPair({ ...triumph, combinedData: { ...triumph.combinedData, exp: 11 } },
    triumphCopper, master, copper), false);
  const { session, writes } = authenticatedLobby(t, Object.freeze([triumph, weapon(15308, 5025, 1)]), 22, [grunwald, evarist]);
  await assert.rejects(session.combineLobbyWeapon(triumphLevelUp), { kind: 'lobby-weapon-synthesis-unavailable' });
  assert.deepEqual(writes, []);
});

test('original Triumph Thorn level-up retains its dedicated stats and opens one empty passive slot after SC15', async t => {
  const rows = Object.freeze([triumph, triumphCopper]);
  const { session, feed, writes } = authenticatedLobby(t, rows, 22, [grunwald, evarist]);
  const originalRoster = session.initialData.deckChoices;
  const published = [];
  session.subscribeLobbyWeaponCards(snapshot => published.push(snapshot));
  const pending = session.combineLobbyWeapon(triumphLevelUp);
  await tick();
  assert.deepEqual(writes, [triumphCommand]);
  feed(triumphUpdate);
  await tick();
  assert.equal(session.getLobbyWeaponSynthesisState(), 'pending');
  assert.equal(session.initialData.slotInventory, rows);
  assert.equal(published.length, 1);
  await assert.rejects(session.combineLobbyWeapon(triumphLevelUp), { kind: 'busy' });
  feed(triumphSuccess);
  const receipt = await pending;
  const updated = { ...triumph, combinedData: { ...triumph.combinedData,
    level: 3, exp: 40, passiveIds: [41], passiveSlots: 1, restriction: '1',
  } };
  assert.deepEqual(receipt, { weapon: updated, consumedInventoryIds: [triumphCopper.inventoryId] });
  assert.deepEqual(session.initialData.slotInventory, [updated]);
  assert.equal(session.initialData.deckChoices, originalRoster);
  assert.equal(session.initialData.avatar.gems, 1000);
  assert.equal(published.length, 2);
  assert.equal(session.getLobbyWeaponSynthesisState(), 'idle');
  await assert.rejects(session.combineLobbyWeapon(triumphLevelUp), { kind: 'lobby-weapon-synthesis-unavailable' });
  assert.deepEqual(writes, [triumphCommand]);
});

for (const [field, offset, value] of [['accumulated attack', 16, 1], ['innate passive', 29, 0x32],
  ['character restriction', 34, 0x32], ['unlocked slot count', 57, 0]]) {
  test(`dedicated level-up rejects a mismatched ${field} without removing Copper`, async t => {
    const rows = Object.freeze([triumph, triumphCopper]);
    const { session, writes, feed } = authenticatedLobby(t, rows, 22, [grunwald, evarist]);
    const rejected = assert.rejects(session.combineLobbyWeapon(triumphLevelUp), { kind: 'lobby-weapon-synthesis-uncertain' });
    await tick();
    const invalid = inflateSync(Buffer.from(triumphUpdate.slice(4), 'hex'));
    invalid.writeInt8(value, offset);
    feed('0042' + deflateSync(invalid).toString('hex'), triumphSuccess);
    await rejected;
    assert.deepEqual(writes, [triumphCommand]);
    assert.equal(session.getLobbyWeaponSynthesisState(), 'uncertain');
    assert.equal(session.initialData.slotInventory, rows);
  });
}

test('original Triumph Thorn keeps its physical identity and cost through equip and unequip', async t => {
  const { session, feed, writes } = authenticatedLobby(t, Object.freeze([triumph]), 22, [grunwald, evarist]);
  await assert.rejects(session.editDeckSlot(15306, weaponMove('equip')), { kind: 'deck-slot-unavailable' });
  assert.deepEqual(writes, []);
  const originalRoster = session.initialData.deckChoices[0].cards;
  const expected = [];
  for (const [direction, command, deckIndex, deckPosition, cost] of [
    ['equip', '00060000003bca010100', 1, 1, 23],
    ['unequip', '00060000003bca000000', 0, 0, 22],
  ]) {
    const before = session.initialData.slotInventory;
    const move = () => session.editDeckSlot(15306, { ...weaponMove(direction), deckPosition: 1 });
    const pending = move();
    await tick();
    expected.push(command);
    assert.deepEqual(writes, expected);
    await assert.rejects(move(), { kind: 'busy' });
    assert.equal(session.initialData.slotInventory, before);
    feed('0044');
    await tick();
    expected.push('0003');
    assert.deepEqual(writes, expected);
    assert.equal(session.initialData.slotInventory, before);
    feed('0023');
    const receipt = await pending;
    const [row] = session.initialData.slotInventory;
    assert.equal(receipt.verified, true);
    assert.deepEqual(receipt.slotRows, [row]);
    assert.deepEqual(row, { ...triumph, deckIndex, deckPosition });
    assert.equal(row.combinedData, triumph.combinedData);
    assert.equal(session.initialData.deckChoices[0].cards, originalRoster);
    assert.equal(session.initialData.deckChoices[0].cost, cost);
  }
});

test('original wrong-parent refusal leaves Triumph Thorn in the Binder', async t => {
  // A stale client roster still has Evarist in the seat occupied by Grunwald on the server.
  const rows = Object.freeze([triumph]);
  const { session, feed, writes } = authenticatedLobby(t, rows, 22, [evarist, grunwald]);
  const rejected = assert.rejects(session.editDeckSlot(15306, weaponMove('equip')),
    { kind: 'deck-edit-rejected', code: 12, slotRows: [] });
  await tick();
  assert.deepEqual(writes, ['00060000003bca010000']);
  feed('000b000000000c00003bca000000', '0044');
  await tick();
  assert.deepEqual(writes, ['00060000003bca010000', '0003']);
  feed('0023');
  await rejected;
  assert.equal(session.initialData.slotInventory, rows);
  assert.equal(session.initialData.deckChoices[0].cost, 22);
});

const crestCases = (await readFile(new URL('../../app/server/data/csv/tcn/CombineCases.csv', import.meta.url), 'utf8'))
  .split(/\r?\n/).map(line => line.split(',')).filter(([material]) => material === '6001' || material === '6003');
const crestSingles = new Map([6001, 6003].map(id => [id, new Set(crestCases.filter(([material, condition, , , limit, priority]) =>
  Number(material) === id && condition === '"{:base=>[9000..11000]}"' && limit === '600' && priority === '0')
  .map(row => Number(row[6])))]));
const crestDual = new Set(crestCases.filter(([material, condition, , , limit, priority]) =>
  condition === `"{:add=>[[${material === '6001' ? '6003' : '6001'}]]}"` && limit === '600' && priority === '5')
  .map(row => Number(row[6])));
const crestUnion = new Set([...crestSingles.values()].flatMap(ids => [...ids]));
const crestResultMasters = (await readFile(new URL('../../app/server/data/csv/ja/WeaponCards.csv', import.meta.url), 'utf8'))
  .split(/\r?\n/).map(line => /^(\d+),"(?:[^"]|"")*",\d+,(\d+),(\d+),(\d+),"(?:[^"]|"")*","(?:[^"]|"")*",(\d+),/.exec(line))
  .filter(match => match && crestUnion.has(Number(match[1])))
  .map(([, id, passive, cost, restriction, type]) => ({ id: Number(id), passiveIds: [Number(passive)], cardCost: Number(cost),
    restriction, weaponType: Number(type), }));
const crestCatalog = [...weapons.filter(row => !crestUnion.has(row.id)), ...crestResultMasters,
  ...[6001, 6003].map(id => ({ id, weaponType: 1, cardCost: 0, restriction: '', materialUseCount: 1,
    materialExp: 10, materialAddParams: 0 }))];
const { passiveIds: omittedCrestPassives, restriction: omittedCrestRestriction, ...crestPacked }
  = combinedData(5, 105, 1);
const crestBase = Object.freeze({ ...weapon(15306, 9005), combined: true, combinedData: Object.freeze(crestPacked) });
const crestBaseAt = (level, exp, changes) => ({ ...crestBase, combinedData: { ...crestPacked, level, exp, ...changes } });
const mars = weapon(15309, 6001);
const haumea = weapon(15310, 6003);
const crestRows = Object.freeze([crestBase, mars, haumea]);
const crestStock = [grunwald, evarist];
const crestInput = (...materials) => ({ baseInventoryId: crestBase.inventoryId, materialInventoryIds: materials.map(row => row.inventoryId) });
const crestFalse = '000f000000232d00003bca';
// The pinned stock controller refused the single roll on zero, then crafted with both from the same inventory.
const crestSingleMarsCommand = '0010000b31353330362c3135333039';
const crestDualCommand = '0010001131353330362c31353330392c3135333130';
const crestDualThorn = '0042789c6360b03ec5c0a02ec0c8c0f09f81818189150880b408886d620824194104b3418d01820229a8056a800000cde70541';
const crestThornSuccess = '000f010000271000003bca';
const crestSingleMars = '0042789c6360b03ec5c0a02ec4c8c0f09f81818189150880b408886d620c24194104b3418d0182022928066a800000ce83053d';
const crestSingleMarsSuccess = '000f010000271200003bca';
// Original Lobby, with the partially used pass 1 packed in Data SC6 before and after the draw.
const occupiedCrestBase = crestBaseAt(5, 120, { counts: [3, 0], maxCounts: [5, 0], passivePasses: [1] });
const occupiedCrestMars = weapon(15310, 6001);
const occupiedCrestHaumea = weapon(15311, 6003);
const occupiedCrestRows = [occupiedCrestBase, occupiedCrestMars, occupiedCrestHaumea];
const occupiedCrestCommand = '0010001131353330362c31353331302c3135333131';
const occupiedCrestThorn = '0042789c6360b03ec5c0a02ec0c8c0f09f81818189150880b40810b39a18d6989800198c864082d9b8c60044998229909a1e46981c030001830671';
const occupiedCrestPayload = inflateSync(Buffer.from(occupiedCrestThorn.slice(4), 'hex'));
const carapace = weapon(15309, 7001);
const spareCarapace = weapon(15310, 7001);
const passiveMaterialDefinition = id => ({ id, weaponType: 1, cardCost: 0, restriction: '', materialUseCount: 1, materialExp: 15,
  materialAddParams: 0 });
const carapaceDefinition = passiveMaterialDefinition(carapace.cardId);
const carapaceRows = Object.freeze([crestBase, carapace, spareCarapace]);
const carapaceCatalog = [...crestCatalog, carapaceDefinition];
// Captured from the original Lobby and a fresh Data login with the spare copy still in the Binder.
const carapaceCommand = '0010000b31353330362c3135333039';
const carapaceUpdate = '0042789c6360b03ec5c0a0accbc8c0f09f81818189010244406c1313288fd9b4c60041b1027105503d03a321481200ce04054e';
const carapaceSuccess = '000f010000232d00003bca';
const carapaceAfterSynthesisData = '0006789c8551bd4ec4300cf6d11e3dae0b3f230231307ab0f3d77645bc08e28a84400c076c7d0084041312032b032c4c8807'
  + '6162b8f9d47b0b1cd25e8b1870f2d9fe9cc4c9a700c00a006c2e9e5fea9bbbfaed76fef4be787d9c3f7c004435041b088601'
  + 'c928948633f86dab8254a3418b0e33cc85ae2b6485caa1ced12834da6f615c0e4f099703c253226922212e907d290a2bb160'
  + 'fbe0f462524ef1b03c3edbe3105408be75d2f549ba1bfad52e1d112ad5e4a9b1d8ce46c80e17264771f288c29277ec69e633'
  + '251b36d89fd7522432a818755fcc1f6ddc684bd96a7228fe47db5a41643123e24ee8f86a7a5de2c9d1f965296cdf56aca862'
  + '97659936b6a2cae6c4da14ac2be572a3adb1ae3bdc0b31fc6363c16e246ed262d02e45e1cfd3cf4093af10b7eebdff06aa4a'
  + '4f7b';
const carapaceAfterBinderSaveData = '0006789c8551bd4ec33010be92949466e167442006c61beefc9bac881741344808c45060cb03202498901858196061423c08'
  + '1343e72a7d0bceb8698a1838fbbbbbef6c9ffdc900b002009bb3e797e6e6ae79bb9d3ebdcf5e1fa70f1f004903d17a827e44'
  + '3688a5fe047edbaa20d768d0a2438f85d07585ac5039d4051a8546872d8c8b1128e162407c4a224d24a4257228257125156c'
  + '1f9c5e8caa311e56c7677b1c838a21b4ceba3e5977c372b54b07844acdf3dc586ce75cc80e97a64071f288d252701ca80f99'
  + '920d1b1cce6b291219548c7a59cc1f6d3cd796b3d5e450fc8fb6b592c8a227e24ee8f06a7c5de1c9d1f965256cdfd6aca866'
  + 'e7bdd7c6d654db82589b9275ad5c61b435d67587dbc04829fc6343c16e226ed4a2d72e25f1cff3cf48b3af18b7ee83ff06aa'
  + 'a64f7c';

function readStockSlotRows(body) {
  const reader = createQuestDataReader();
  const reply = readReply(Buffer.from(body, 'hex'));
  assert.equal(reply.command, 6);
  reader.push(inflateSync(reply.takeRest(2048)));
  return reader.slotInventory();
}

// Independent original Lobby captures. Each run starts with the same Lv3/35 weapon and two copies of one material.
const passiveMaterialUpdates = [
  [7000, 0, 43, '0042789c6360b03ec5c0a0accbc8c0f09f81818189010244406c1363288fd9b4c60089026223a07a0646108f0100caba0504'],
  [7001, 1, 44, '0042789c6360b03ec5c0a0accbc8c0f09f81818189010244406c1313288fd9b4c60089026223a07a064643902400cae40506'],
  [7002, 2, 45, '0042789c6360b03ec5c0a0accbc8c0f09f81818189010244406c1353288fd9b4c60089026223a07a064623902400cb0e0508'],
  [7003, 3, 46, '0042789c6360b03ec5c0a0accbc8c0f09f81818189010244406c1333288fd9b4c60089026223a07a064663902400cb38050a'],
  [7004, 10, 121, '0042789c6360b03ec5c0a0accbc8c0f09f818181890102448098d9d0c810ca6536ad3140a280d88811a4da10c4650000da600564'],
  [7005, 13, 130, '0042789c6360b03ec5c0a0accbc8c0f09f818181890102448098d9d0d800ca6536ad3140a280d88811a4dad018240b00da700567'],
];
const passiveMaterialFreshData = new Map([
  [7000, '0006789c8551bd4ec4300cf6d11e3dae0b3f230221b17ab0f3d77645bc08e28a84400c076c7d0084041312032b032c4c8807'
    + '6162b8f9d47b0b1cd25e8b1870f2d9fe9cc4c9a700c00a006c2e9e5fea9bbbfaed76fef4be787d9c3f7c004435041b088601'
    + 'c928948633f86dab8254a3418b0e33cc85ae2b6485caa1ced12834da6f615c0e4f099703c253226922212e907d290a2bb160'
    + 'fbe0f462524ef1b03c3edbe3105408be75d2f549ba1bfad52e1d112ad5e4a9b1d8ce46c80e17264771f288c29277ec69e633'
    + '251b36d89fd7522432a818755fcc1f6ddc684bd96a7228fe47db5a41643123ea091d5f4daf4b3c393abf2c85edebca52c52e'
    + 'cb326d6c4595cd89b5295855cae5465b635d77b61762f8c7c682dd48dca4c5a05d8ac297a79f81265f216edd7bff0d4b864f48'],
  [7004, '0006789c8551bd4ec4300cf6d11e3dae0b3f230221b17a889d9fb62be24510572404623860eb03202498901858196061423c'
    + '0813c3cda7de5be090f65ac48093cff6e7244e3e050056006073f1fc52dfdcd56fb7f3a7f7c5ebe3fce10320aa21d840300c'
    + '4846a1349cc16f5b15a41a0d5a7498612e749d9118d9a1ced1301aedb7102e87a70a9703c253226922212e907c290a2bb160'
    + 'fbe0f462524ef1b03c3edba3103804df3ae9fa24dd0dfd6a978e143237796a2cb6b311b24385c9519c3ca2b0ca3bf234f319'
    + 'cb860df2e7b5149532c884ba2fe68f366ab4a564b57228fe47db5aa194c54c5a7442c757d3eb124f8ece2f4b61fbbab2aa22'
    + '97659936b65295cd1569533057ec72a3adb1ae3bdb0b31fc6363c16e246ed262d02e45e1cbd3cf4093af10b7eebdff064eac4f4d'],
]);

for (const [id, pass, passiveId, update] of passiveMaterialUpdates) {
  test(`original #${id} installs pass ${pass} on a Lv3 weapon`, async t => {
    const base = crestBaseAt(3, 35);
    const material = weapon(15309, id);
    const spare = weapon(15310, id);
    const rows = Object.freeze([base, material, spare]);
    const catalog = [...crestCatalog, passiveMaterialDefinition(id)];
    const { session, feed, writes, weaponRequests } = authenticatedLobby(t, rows, 22, crestStock, catalog);
    const pending = session.combineLobbyWeapon(crestInput(material));
    await tick();
    assert.deepEqual(writes, [carapaceCommand]);
    assert.deepEqual(weaponRequests, [[9005, id]]);
    feed(update);
    await tick();
    assert.equal(session.initialData.slotInventory, rows);
    feed(carapaceSuccess);
    const receipt = await pending;
    const installed = { ...base.combinedData, exp: 50, passivePasses: [pass], counts: [5, 0], maxCounts: [5, 0] };
    assert.deepEqual(receipt, { weapon: { ...base, combinedData: { ...installed, passiveIds: [passiveId], restriction: '' } },
      consumedInventoryIds: [material.inventoryId] });
    assert.deepEqual(session.initialData.slotInventory, [receipt.weapon, spare]);
    if (passiveMaterialFreshData.has(id)) {
      assert.deepEqual(readStockSlotRows(passiveMaterialFreshData.get(id)), [{ ...base, combinedData: installed }, spare]);
    }
    await assert.rejects(session.combineLobbyWeapon(crestInput(spare)), { kind: 'lobby-weapon-synthesis-unavailable' });
    assert.deepEqual(writes, [carapaceCommand]);
  });
}

test('direct passive installation matches original Lobby confirmation and fresh Data inventory', async t => {
  const { session, feed, writes, weaponRequests } = authenticatedLobby(t, carapaceRows, 22, crestStock, carapaceCatalog);
  const pending = session.combineLobbyWeapon(crestInput(carapace));
  await tick();
  assert.deepEqual(writes, [carapaceCommand]);
  assert.deepEqual(weaponRequests, [[9005, 7001]]);
  feed(carapaceUpdate);
  await tick();
  assert.equal(session.initialData.slotInventory, carapaceRows);
  feed(carapaceSuccess);
  const receipt = await pending;
  const installed = { ...crestPacked, exp: 120, counts: [5, 0], maxCounts: [5, 0], passivePasses: [1] };
  const packedWeapon = { ...crestBase, combinedData: installed };
  assert.deepEqual(receipt, { weapon: { ...packedWeapon, combinedData: { ...installed, passiveIds: [44], restriction: '' } },
    consumedInventoryIds: [carapace.inventoryId] });
  assert.deepEqual(session.initialData.slotInventory, [receipt.weapon, spareCarapace]);
  assert.deepEqual(readStockSlotRows(carapaceAfterSynthesisData), [packedWeapon, spareCarapace]);

  await assert.rejects(session.combineLobbyWeapon(crestInput(spareCarapace)), { kind: 'lobby-weapon-synthesis-unavailable' });
  const placement = { inventoryId: crestBase.inventoryId, cardPosition: 1 };
  const consumed = { inventoryId: carapace.inventoryId, cardPosition: 0 };
  await assert.rejects(session.saveLobbyWeaponBinderPositions([placement, consumed]), { kind: 'deck-slot-unavailable' });
  assert.deepEqual(writes, [carapaceCommand]);
  assert.deepEqual(session.initialData.slotInventory, [receipt.weapon, spareCarapace]);

  const save = session.saveLobbyWeaponBinderPositions([placement]);
  await tick();
  // Original Flash emits this CS6 on Deck Back after the successful result and Combine Back.
  assert.deepEqual(writes, [carapaceCommand, '00060000003bca000001']);
  feed('0044');
  await tick();
  assert.deepEqual(writes, [carapaceCommand, '00060000003bca000001', '0003']);
  assert.equal(session.initialData.slotInventory[0], receipt.weapon);
  feed('0023');
  const savedWeapon = { ...receipt.weapon, cardPosition: 1 };
  assert.deepEqual(await save, { slotRows: [savedWeapon], verified: true });
  assert.deepEqual(session.initialData.slotInventory, [savedWeapon, spareCarapace]);
  assert.equal(session.initialData.slotInventory[0].combinedData, receipt.weapon.combinedData);
  assert.deepEqual(readStockSlotRows(carapaceAfterBinderSaveData), [{ ...packedWeapon, cardPosition: 1 }, spareCarapace]);
});

test('direct passive installation checks the original open slot, stock and master before CS16', async t => {
  const [recipes, weaponMaster, flashConstants] = await Promise.all([
    '../../app/server/data/csv/tcn/CombineCases.csv', '../../app/server/data/csv/ja/WeaponCards.csv', '../../app/client/lib/Const.as',
  ].map(path => readFile(new URL(path, import.meta.url), 'utf8')));
  const [, flashChecks] = flashConstants.match(/CMB_PASSIVE_MATERIAL_SET:Object = \{([^}]+)\}/);
  const legality = new Map(flashChecks.split(',').map(pair => pair.split(':').map(Number)));
  const installation = new Map([...recipes.matchAll(/^(700[0-5]),"\{:base=>\[9000\.\.11000\]\}",8,(\d+),40,0,0,100$/gm)]
    .map(([, id, pass]) => [Number(id), Number(pass)]));
  const experience = new Map([...weaponMaster.matchAll(/^(700[0-5]),"[^"]*",0,,0,,"[^"]*","[^"]*",1,1,0,(\d+),/gm)]
    .map(([, id, exp]) => [Number(id), Number(exp)]));
  assert.equal(legality.size, 6);
  const expected = Object.fromEntries([...legality].map(([id, eligibilityPass]) => [id, {
    eligibilityPass, installedPass: installation.get(id), experience: experience.get(id),
  }]));
  assert.deepEqual(LOBBY_PASSIVE_SYNTHESIS_MATERIALS, expected);
  const master = crestCatalog.find(row => row.id === 9005);
  for (const id of legality.keys()) {
    const material = weapon(15309, id);
    const definition = passiveMaterialDefinition(id);
    assert.equal(canCombineLobbyWeaponSelection(crestBaseAt(3, 31), [material], master, [definition]), true,
      `#${id} when its first slot opens at Lv3`);
    assert.equal(canCombineLobbyWeaponSelection(occupiedCrestBase, [material], master, [definition]), false);
    assert.equal(canCombineLobbyWeaponSelection(crestBase, [material], master, [{ ...definition, id: id - 1 }]), false);
  }
  const eligible = base => canCombineLobbyWeaponSelection(base, [carapace], master, [carapaceDefinition]);
  assert.equal(eligible(crestBaseAt(3, 31)), true);
  assert.equal(eligible(crestBaseAt(20, 0x7fffffff - 15)), true);
  assert.equal(eligible(crestBaseAt(20, 0x7fffffff - 14)), false);
  assert.equal(eligible(crestBaseAt(2, 30, { passiveSlots: 0 })), false);
  assert.equal(eligible(crestBaseAt(2, 30)), false);
  assert.equal(eligible(occupiedCrestBase), false);
  assert.equal(eligible(crestBaseAt(5, 105, { base: [1, 1, 0, -1] })), false);
  assert.equal(eligible(crestBaseAt(5, 105, { base: [1, 0, -1, 1] })), true);
  assert.equal(eligible(crestBaseAt(5, 105, { base: [2, 0, -1, 2] })), false);
  assert.equal(eligible({ ...crestBase, deckIndex: 1 }), false);
  assert.equal(canCombineLobbyWeaponSelection(crestBase, [{ ...carapace, deckIndex: 1 }], master, [carapaceDefinition]), false);
  assert.equal(canCombineLobbyWeaponSelection(crestBase, [carapace], master, [{ ...carapaceDefinition, materialExp: 10 }]), false);

  const rows = [crestBaseAt(2, 30, { passiveSlots: 0 }), carapace, spareCarapace];
  const { session, writes } = authenticatedLobby(t, rows, 22, crestStock, carapaceCatalog);
  await assert.rejects(session.combineLobbyWeapon(crestInput(carapace)), { kind: 'lobby-weapon-synthesis-unavailable' });
  await assert.rejects(session.combineLobbyWeapon(crestInput(carapace, spareCarapace)), { kind: 'lobby-weapon-synthesis-unavailable' });
  assert.deepEqual(writes, []);
  assert.equal(session.initialData.slotInventory, rows);
});

test('passive installation sends no CS16 for multiple, mixed, or unauthorized materials', async t => {
  const claws = weapon(15308, 7000);
  const flint = weapon(15311, 7004);
  const other = weapon(15312, 7006);
  const reliefStock = weapon(15313, 5025);
  const rows = Object.freeze([crestBase, claws, carapace, flint, other, reliefStock, haumea]);
  const catalog = [...carapaceCatalog, ...[7000, 7004, 7006].map(passiveMaterialDefinition)];
  const { session, writes } = authenticatedLobby(t, rows, 22, crestStock, catalog);
  for (const inputs of [[claws, carapace], [flint, haumea], [flint, reliefStock], [other]]) {
    await assert.rejects(session.combineLobbyWeapon(crestInput(...inputs)), { kind: 'lobby-weapon-synthesis-unavailable' });
  }
  assert.deepEqual(writes, []);
  assert.equal(session.initialData.slotInventory, rows);
});

const genericPassiveBaseIds = [9000, 9001, 9002, 9003, 9004, 9005];
const genericPassiveBaseDefinition = id => ({ id, weaponType: 2, cardCost: 1, restriction: '', passiveIds: [] });
const triumphPassiveBaseDefinition = crestCatalog.find(row => row.id === 10000);
const passiveBaseAt = (cardId, level, exp, changes) => ({ ...crestBaseAt(level, exp, changes), cardId });

// Stock Lobby replies and the independent fresh Data projection after Binder placement.
const originalDedicatedPassiveStock = new Map([
  [10002, {
    command: '0010000b31353330362c3135333132',
    update: '0042789c6360b03ec5c0a02ec4c8c0f09f81818189150880b40810b39918d7181a1b00598cc64082d9b4c600418114353182741882241900146706d0',
    success: '000f010000271200003bca',
    placement: '00060000003bca000002',
    freshData: '0006789c8552bd4ec4300cced1969ee8c0012302b1e3217692feac8817415c911088e180ad0f80906042626065808509f120'
      + '4c0ccca7de5b6037edb5880127dfe79fc48e2d4529b5a294da5c3cbfd43777f5dbedfce97df1fa387ff8502aa895971123f2'
      + '88c73e147dabdfb2ca480c587090420639bb130224a0144c0e96c01ab982b05ce26a582ee55b09b808abb0009450e04f42c6'
      + 'f6c1e9c5b49cc161797cb6875e9157523aeeebc4fd0bc3686f8e3510b576621d74bb1d64070b9b03133751382d84e2666211'
      + '5fd840c9371cd4da022198e1307f66133768d29cd1293023362c69eb5c431364cc42d243d4f539b99a5d977072747ed932c7'
      + 'f65d85465798665966acab724be8341b2ed7686c41aea234b7c659970e6bf5463379a8fe9135c6ae743ded30ea8e02ff2992'
      + '4fefc65f5e6fdd0bff00f47f56fd',
  }],
  [10007, {
    command: '0010000b31353330362c3135333131',
    update: '0042789c6360b03ec5c0a02ecec8c0f09f81818189150880b40810b39958d4181a1902598c164082d9b4c600418114f53082741882b80c00179506e6',
    success: '000f010000271700003bca',
    placement: '00060000003bca000001',
    freshData: '0006789c8551bd4ec33010be929654c9c2cf8840ecdce03bff256bc58b201a24046228b0e50110124c480cac0cb030211e84'
      + '8981b94adf82b39c34450c9cfddddd77b63ffb6400580380adc5f34b7373d7bcddce9fde17af8ff3870f80a4816803c12822'
      + '1dc7d2e81b7edbba20d768d0a2438f85d00d46626487ba40c36874d842b81c812a5c0e884f494444c2b0440aa524ae0c053b'
      + '93d38b6935c3c3eaf86c9f62e0188274daeba4fd0dabd53e1d2b646ef3dc58ec66dbc82e95a64071f288d2aae028501f3296'
      + '0d9b14ce6b292a659009f56a337f7aa3b6b79cac560ec55350c9e4b4f2e845a3ef34bb9a5d577872747e59093bb035195593'
      + 'f3de6b63ebc2305925892d14695332d7ec0aa3adb1aed7e802a11ac23f9609f61271d30e836e29897f9f7f469a7ec5b87d1f'
      + 'fc0fb3655122',
  }],
]);

// Original Lobby synthesis and a fresh original Data read after the independent Binder save.
const fortifiedShortSetPassiveStock = {
  command: '0010000b31353330362c3135333131',
  update: '0042789c6360b03ec5c0a0acc1c8c8f09f81818189010244406c1363288fd9b4c600890262734620c108e2310000ca030505',
  success: '000f010000232800003bca',
  freshData: '0006789c8551bd4e03310c76b92b577a0b3f230221b17ab09de49a5b112f82e82121104381ed1e0021c184c4c0ca000b13e2'
    + '41981898abf62d7094bb5e11034ebecffe9cc4891500580180cdf9f3cbece66ef6763b7d7a9fbf3e4e1f3e00921944eb29fa'
    + '11d920a6fadff0db5615b9418b0e0b1ca157b92ec88252a0f16805ad095b18172348c2c580f894448ba84b4be4904ae24aaa'
    + 'd83e38bd1857133cac8ecff6383a892e94ceba3a5977c372b60b0784224d9c5b87ed6c1ad9e1d27a54d247948e027190a310'
    + '896ed8e070de6892c8a2309ae566fef4c64d6f393b43052a73a8b25612118e94ba46875793eb0a4f8ece2f2b55fba676aee6'
    + 'c25bf19e6baa9d2736b664a94593c6595774675bc74829fc6343c56ea2346ed16b9792f8e5f96794d957f45bf7817f004b96'
    + '4f49',
};
const directTriumphThornPassiveStock = {
  command: '0010000b31353330362c3135333039',
  update: '0042789c6360b03ec5c0a02ec000014c505a0488d94c0c6b0c8d0d802c464320c16c5a63804401b139234887a131480300ce530569',
  success: '000f010000271000003bca',
  freshData: '0006789c85513b4ec430109d2559b24a1a3e251f718029666c4f3e2de222880d1202512cd0e50008092a240a5a0a68a81007'
    + 'a1a2a05e656fc1186f368b2898f19b9f3d633f190056006063f6f4dc5edfb6af37d3c7b7d9cbc3f4fe1d206a21c840310c48'
    + '46a134fc82dfb2aac82c3a14ccb1c052d335836cd0e4684b74069df5471817ea53c28542784aa443d4c515b22f456127566c'
    + 'ed9f9c8feb091ed447a77b1c9c09ce8f4efa39497fc372b50f4784c6cce3cc09766b4e64872b57a21a7d4425e40dfbb4f091'
    + 'd103ebecfbad16891c1a46bb4ce60f379e73cb582ce5a8f6875baadd44581049cf34bd9c5cd5787c7876516bb66d1b918654'
    + 'a524b6ae32d298bc74569ce47d53e71829867f2455ec466ac61d06dd56143e3bfb0869f219fce69db7df059c4dfc',
};
const crestTriumphThornPassiveStock = {
  command: '0010000b31353330362c3135333131',
  update: '0042789c6360b03ec5c0a02ec0c8c0f09f81818189150880b40810b39918d6181a1b00598c864082d9b4c600418114f5308274181a0349060013c306d4',
  success: '000f010000271000003bca',
  freshData: '0006789c8551bd4ec33010be929654c9c2cf8840ecdc70e7df64ad7811448384400c05b63c00428209898195011626c48330'
    + '313057e95b709693a68881b3bfef7e6c9ffdc900b006005b8be797e6e6ae79bb9d3fbd2f5e1fe70f1f004903d1068251443a'
    + '8ea5d137fcb67541aed1a045871e0b493714b242e5501768141a1db6302e4748099703e2531269226e58228752125786829d'
    + 'c9e9c5b49ae161757cb6cfd1a9e842ebb4ef93f637ac56fb704ca8541be7c662375b21bb5c9a0285e411a5a5401c521f2225'
    + '1b36399cd7522432a818f5aa983fdab8d596b3d5e4509843974c4e13a127b2bdd2ec6a765de1c9d1f96525d981add950cdce'
    + '7baf8dad0ba3d89204b620d6a654b656ae30da1aebfa1e9d63a421fc6399602f119a7618744b49fcfbfc33a6e957f4dbf781'
    + '7f00b07b511f',
};

for (const [id, baseStats, materialId, materialInventoryId, pass, passiveIds, stock] of [
  [9000, [1, 1, 0, -1], 7000, 15311, 0, [43], fortifiedShortSetPassiveStock],
  [10000, [0, 0, 0, 0], 7005, 15309, 13, [41, 130], directTriumphThornPassiveStock],
]) {
  test(`original #${id} preserves its master and receives exactly one new passive`, async t => {
    const base = passiveBaseAt(id, 3, 40, { base: baseStats });
    const material = weapon(materialInventoryId, materialId);
    const spare = weapon(materialInventoryId + 1, materialId);
    const definition = id === 10000 ? triumphPassiveBaseDefinition : genericPassiveBaseDefinition(id);
    const catalog = [definition, passiveMaterialDefinition(materialId)];
    const rows = Object.freeze([base, material, spare]);
    const { session, feed, writes } = authenticatedLobby(t, rows, 22, crestStock, catalog);
    const pending = session.combineLobbyWeapon(crestInput(material));
    await tick();
    assert.deepEqual(writes, [stock.command]);
    feed(stock.update);
    await tick();
    assert.equal(session.initialData.slotInventory, rows);
    feed(stock.success);
    const installed = { ...base.combinedData, exp: 55, passivePasses: [pass], counts: [5, 0], maxCounts: [5, 0] };
    const expected = { ...base, combinedData: { ...installed, passiveIds, restriction: definition.restriction } };
    assert.deepEqual(await pending, { weapon: expected, consumedInventoryIds: [materialInventoryId] });
    assert.deepEqual(session.initialData.slotInventory, [expected, spare]);
    assert.deepEqual(readStockSlotRows(stock.freshData), [{ ...base, cardPosition: 1, combinedData: installed }, spare]);
  });
}

test('a Crest-created Triumph Thorn installs the new passive after its innate one and saves its Binder rank', async t => {
  const material = weapon(15311, 7005);
  const spare = weapon(15312, 7005);
  const stock = crestTriumphThornPassiveStock;
  const { session, feed, writes } = authenticatedLobby(t, crestRows, 22, crestStock, [...crestCatalog, passiveMaterialDefinition(7005)]);
  const crestPending = session.combineLobbyWeapon(crestInput(mars, haumea));
  await tick();
  assert.deepEqual(writes, [crestDualCommand]);
  feed(crestDualThorn, crestThornSuccess,
    '001e00003bcf0000000000001b5d', '001e00003bd00000000000001b5d');
  const { weapon: before } = await crestPending;
  assert.deepEqual(before.combinedData.passiveIds, [41]);
  assert.deepEqual(before.combinedData.add, [5, 5, 5, 5]);
  assert.deepEqual(session.initialData.slotInventory, [before, material, spare]);

  const passivePending = session.combineLobbyWeapon(crestInput(material));
  await tick();
  assert.deepEqual(writes, [crestDualCommand, stock.command]);
  feed(stock.update, stock.success);
  const { weapon: result, consumedInventoryIds } = await passivePending;
  assert.deepEqual(consumedInventoryIds, [material.inventoryId]);
  const installed = { ...before.combinedData, exp: 140, passivePasses: [13], passiveIds: [41, 130], counts: [5, 0], maxCounts: [5, 0] };
  assert.deepEqual(result, { ...before, combinedData: installed });
  assert.deepEqual(session.initialData.slotInventory, [result, spare]);

  const saved = session.saveLobbyWeaponBinderPositions([{ inventoryId: result.inventoryId, cardPosition: 1 }]);
  await tick();
  assert.deepEqual(writes, [crestDualCommand, stock.command, '00060000003bca000001']);
  feed('0044');
  await tick();
  assert.equal(writes.at(-1), '0003');
  assert.deepEqual(session.initialData.slotInventory, [result, spare]);
  feed('0023');
  const savedWeapon = { ...result, cardPosition: 1 };
  assert.deepEqual(await saved, { slotRows: [savedWeapon], verified: true });
  assert.deepEqual(session.initialData.slotInventory, [savedWeapon, spare]);
  const { passiveIds, restriction, ...packed } = installed;
  assert.deepEqual(readStockSlotRows(stock.freshData), [{ ...savedWeapon, combinedData: packed }, spare]);
});

test('passive installation predicts every original generic master and rejects mismatched signed base shapes', async () => {
  const original = await readFile(new URL('../../app/server/src/model/chara_card_slot_inventory.rb', import.meta.url), 'utf8');
  const [, originalRule] = original.match(/COMB_NORMAL_TYPE_PARAM_ID_RULE = \{([\s\S]+?)^    \}/m);
  const rules = new Map([...originalRule.matchAll(/:base_(\w+)\s*=>\s*\{([^}]+)\}/g)].map(([, first, columns]) => [first,
    new Map([...columns.matchAll(/(?:0|:base_\w+)\s*=>\s*\d+/g)].map(([item]) => {
      const [second, id] = item.split('=>').map(value => value.trim());
      return [second.replace(':base_', ''), Number(id)];
    }))]));
  const flashOrder = ['sap', 'sdp', 'aap', 'adp'];
  const seen = new Set();
  for (let mask = 0; mask < 1 << flashOrder.length; mask++) {
    const base = flashOrder.map((_, index) => (mask & (1 << index)) ? 1 : -1);
    const [first = 'sdp', second = '0'] = flashOrder.filter((_, index) => base[index] === 1);
    const expected = rules.get(first).get(second);
    seen.add(expected);
    const baseMax = Math.max(2, base.reduce((sum, value) => sum + value, 0));
    for (const id of genericPassiveBaseIds) {
      const weapon = passiveBaseAt(id, 3, 40, { base, baseMax });
      const definition = genericPassiveBaseDefinition(id);
      assert.equal(canCombineLobbyWeaponSelection(weapon, [carapace], definition, [carapaceDefinition]), id === expected,
        `#${id} with base [${base}] should preserve #${expected}`);
    }
  }
  const strongerFarAttack = passiveBaseAt(9004, 3, 40, { base: [1, 1, 2, 0], baseMax: 4 });
  assert.equal(canCombineLobbyWeaponSelection(strongerFarAttack, [carapace], genericPassiveBaseDefinition(9004), [carapaceDefinition]), true);
  assert.deepEqual([...seen].sort(), genericPassiveBaseIds);
  for (const id of [...genericPassiveBaseIds, 10000]) assert.equal(isLobbyAddedPassiveBase(id), true);
  for (const id of [8999, 9006, 10010, '9000']) assert.equal(isLobbyAddedPassiveBase(id), false);
});

test('Triumph Thorn passive eligibility requires its innate passive, original restriction and additive cap', () => {
  const base = passiveBaseAt(10000, 5, 125, { add: [5, 5, 5, 5] });
  const eligible = (changes, master = triumphPassiveBaseDefinition) => canCombineLobbyWeaponSelection(
    { ...base, combinedData: { ...base.combinedData, ...changes } }, [carapace], master, [carapaceDefinition]);
  assert.equal(eligible({}), true);
  assert.equal(eligible({ passiveIds: [41], restriction: '1', add: [10, 5, 0, 0] }), true);
  assert.equal(eligible({ add: [11, 5, 0, 0] }), false);
  assert.equal(eligible({ add: [-1, 5, 0, 0] }), false);
  assert.equal(eligible({ passiveIds: [] }), false);
  assert.equal(eligible({ passiveIds: [41, 44] }), false);
  assert.equal(eligible({ passiveIds: [41], restriction: '' }), false);
  assert.equal(eligible({}, { ...triumphPassiveBaseDefinition, restriction: '2' }), false);
  assert.equal(eligible({}, { ...triumphPassiveBaseDefinition, passiveIds: [42] }), false);
  assert.equal(eligible({ passiveSlots: 2 }), false);
  assert.equal(eligible({ exp: 152 }), false);
});

test('the reachable Crest master catalogue and Flash innate-duplicate guard authorize the exact passive material matrix', () => {
  const eligibleIds = Array.from({ length: 1001 }, (_, index) => index + 10000).filter(isLobbyAddedPassiveBase);
  assert.deepEqual(new Set(eligibleIds), crestUnion);
  const duplicates = [];
  for (const master of crestResultMasters) {
    const packed = passiveBaseAt(master.id, 5, 125, { add: [5, 5, 5, 5] });
    const reconciled = { ...packed, combinedData: { ...packed.combinedData, passiveIds: master.passiveIds, restriction: master.restriction } };
    for (const [key, { eligibilityPass }] of Object.entries(LOBBY_PASSIVE_SYNTHESIS_MATERIALS)) {
      const id = Number(key);
      const material = weapon(15309, id);
      const definition = passiveMaterialDefinition(id);
      const duplicate = master.passiveIds.includes(getSynthesisPassiveId(eligibilityPass));
      if (duplicate) duplicates.push([master.id, id]);
      assert.equal(canCombineLobbyWeaponSelection(packed, [material], master, [definition]), !duplicate, `#${master.id} + #${id} from Data`);
      assert.equal(canCombineLobbyWeaponSelection(reconciled, [material], master, [definition]), !duplicate, `#${master.id} + #${id} from Lobby`);
    }
    const material = weapon(15309, 7005);
    const definition = passiveMaterialDefinition(7005);
    const eligible = (base, candidate) => canCombineLobbyWeaponSelection(base, [material], candidate, [definition]);
    assert.equal(eligible(packed, { ...master, restriction: String(Number(master.restriction) + 1) }), false);
    assert.equal(eligible(packed, { ...master, passiveIds: [master.passiveIds[0] + 1] }), false);
    assert.equal(eligible(packed, { ...master, cardCost: 2 }), false);
  }
  assert.deepEqual(duplicates, [[10002, 7000], [10003, 7001], [10004, 7002], [10005, 7003]]);
});

test('a Crest catalogue with the wrong restricted character cannot authorize CS16', async t => {
  const wrongCharacters = crestCatalog.map(master => master.id === 10002 ? { ...master, restriction: '4' } : master);
  const { session, writes } = authenticatedLobby(t, crestRows, 22, crestStock, wrongCharacters);
  await assert.rejects(session.combineLobbyWeapon(crestInput(mars)), { kind: 'lobby-weapon-synthesis-unavailable' });
  assert.deepEqual(writes, []);
  assert.equal(session.initialData.slotInventory, crestRows);
});

for (const { id, exp, material, retained, duplicate, pass, passiveIds } of [
  { id: 10002, exp: 115, material: weapon(15312, 7005), retained: [weapon(15311, 7000), weapon(15313, 7005)],
    duplicate: weapon(15311, 7000), pass: 13, passiveIds: [43, 130] },
  { id: 10007, exp: 125, material: weapon(15311, 7004), retained: [weapon(15312, 7004)], pass: 10, passiveIds: [48, 121] },
]) {
  test(`the original #${id} preserves its role and innate skill through passive installation and fresh Data`, async t => {
    const before = passiveBaseAt(id, 5, exp, { add: [5, 5, 5, 5] });
    const master = crestResultMasters.find(row => row.id === id);
    const stock = originalDedicatedPassiveStock.get(id);
    const rows = Object.freeze([before, material, ...retained].sort((first, second) => first.inventoryId - second.inventoryId));
    const catalog = [...crestCatalog, passiveMaterialDefinition(material.cardId), passiveMaterialDefinition(7000)];
    const { session, feed, writes, weaponRequests } = authenticatedLobby(t, rows, 22, crestStock, catalog);
    const roster = session.initialData.deckChoices;
    if (duplicate) {
      await assert.rejects(session.combineLobbyWeapon(crestInput(duplicate)), { kind: 'lobby-weapon-synthesis-unavailable' });
      assert.deepEqual(writes, []);
      assert.deepEqual(weaponRequests, []);
      assert.equal(session.initialData.slotInventory, rows);
    }

    const pending = session.combineLobbyWeapon(crestInput(material));
    await tick();
    assert.deepEqual(writes, [stock.command]);
    assert.deepEqual(weaponRequests, [[id, material.cardId]]);
    feed(stock.update);
    await tick();
    assert.equal(session.initialData.slotInventory, rows);
    feed(stock.success);
    const packed = { ...before.combinedData, exp: exp + 15, passivePasses: [pass], counts: [5, 0], maxCounts: [5, 0] };
    const installed = { ...before, combinedData: { ...packed, restriction: master.restriction, passiveIds } };
    assert.deepEqual(await pending, { weapon: installed, consumedInventoryIds: [material.inventoryId] });
    assert.deepEqual(session.initialData.slotInventory, [installed, ...retained]);
    assert.equal(session.initialData.deckChoices, roster);
    const saved = session.saveLobbyWeaponBinderPositions([{ inventoryId: before.inventoryId, cardPosition: retained.length }]);
    await tick();
    assert.deepEqual(writes, [stock.command, stock.placement]);
    feed('0044');
    await tick();
    assert.equal(writes.at(-1), '0003');
    assert.deepEqual(session.initialData.slotInventory, [installed, ...retained]);
    feed('0023');
    const updated = { ...installed, cardPosition: retained.length };
    assert.deepEqual(await saved, { slotRows: [updated], verified: true });
    assert.deepEqual(session.initialData.slotInventory, [updated, ...retained]);
    assert.deepEqual(readStockSlotRows(stock.freshData), [{ ...updated, combinedData: packed }, ...retained]);
  });
}

test('Crest eligibility follows all original level boundaries and guards signed EXP before dispatch', async () => {
  const constants = await readFile(new URL('../../app/server/src/constants/common_constants.rb', import.meta.url), 'utf8');
  const [, table] = constants.match(/SC_LEVEL_EXP_TABLE = \[([^\]]+)\]/);
  const thresholds = table.split('\n').map(line => line.match(/^\s*(\d+),/)?.[1]).filter(Boolean).map(Number).slice(0, 20);
  const master = crestCatalog.find(row => row.id === 9005);
  const definitions = [6001, 6003].map(id => crestCatalog.find(row => row.id === id));
  const eligible = (base, dual = true) => canCombineLobbyWeaponSelection(base,
    dual ? [mars, haumea] : [mars], master, dual ? definitions : definitions.slice(0, 1));
  assert.equal(thresholds.length, 20);
  for (const [index, exp] of thresholds.entries()) {
    const level = index + 1;
    assert.equal(eligible(crestBaseAt(level, exp)), level >= 5, `${level} at its threshold`);
    assert.equal(eligible(crestBaseAt(level, exp - 1)), false, `${level} before its threshold`);
  }
  assert.equal(eligible(crestBaseAt(5, 145, { counts: [1, 0], maxCounts: [5, 0], passivePasses: [0] })), true);
  assert.equal(eligible(crestBaseAt(5, 145, { passiveSlots: 2 })), false);
  assert.equal(eligible(crestBaseAt(5, 145, { add: [6, 0, 0, 0] })), false);
  assert.equal(eligible(crestBaseAt(5, 145.5)), false);
  assert.equal(eligible(crestBaseAt(20, 0x7fffffff - 20)), true);
  assert.equal(eligible(crestBaseAt(20, 0x7fffffff - 19)), false);
  assert.equal(eligible(crestBaseAt(20, 0x7fffffff - 10), false), true);
  assert.equal(eligible(crestBaseAt(20, 0x7fffffff - 9), false), false);
});

test('Crest eligibility reads every packed added passive from both original tables', async () => {
  const [ruby, flash] = await Promise.all([
    readFile(new URL('../../app/server/src/model/chara_card_slot_inventory.rb', import.meta.url), 'utf8'),
    readFile(new URL('../../app/client/lib/Const.as', import.meta.url), 'utf8'),
  ]);
  const readPassives = (source, expression) => [...source.match(expression)[1].matchAll(/\[(\d+)\s*,\s*\d+\s*,\s*(\d+)\]/g)]
    .map(([, id, uses]) => [Number(id), Number(uses)]);
  const original = readPassives(ruby, /COMB_PASSIVE_SET = \[([\s\S]+?)\n\s+\]/);
  assert.deepEqual(readPassives(flash, /CMB_PASSIVE_SET:Array = \[([\s\S]+?)\n\s+\];/), original);
  const master = crestCatalog.find(row => row.id === 9005);
  const definitions = [6001, 6003].map(id => crestCatalog.find(row => row.id === id));
  const eligible = changes => canCombineLobbyWeaponSelection(crestBaseAt(5, 120, changes), [mars, haumea], master, definitions);
  assert.equal(original.length, 15);
  for (const [index, [id, maxUses]] of original.entries()) {
    assert.equal(getSynthesisPassiveId(index), id);
    assert.equal(eligible({ counts: [3, 0], maxCounts: [maxUses, 0], passivePasses: [index] }), true);
    assert.equal(eligible({ counts: [3, 0], maxCounts: [maxUses, 0], passivePasses: [index], passiveIds: [id] }), true);
    assert.equal(eligible({ counts: [3, 0], maxCounts: [maxUses, 0], passivePasses: [index], passiveIds: [id + 1] }), false);
  }
  assert.equal(getSynthesisPassiveId(-1), undefined);
  assert.equal(getSynthesisPassiveId(original.length), undefined);
  assert.equal(getSynthesisPassiveId('0'), undefined);
  assert.equal(eligible({ counts: [3, 0], maxCounts: [5, 0], passivePasses: [original.length] }), false);
  assert.equal(eligible({ counts: [3, 0], maxCounts: [5, 0], passivePasses: [] }), false);
  assert.equal(eligible({ counts: [0, 3], maxCounts: [0, 5], passivePasses: [1] }), false);
  assert.equal(eligible({ counts: [3, 0], maxCounts: [4, 0], passivePasses: [1] }), false);
  assert.equal(eligible({ counts: [6, 0], maxCounts: [5, 0], passivePasses: [1] }), false);
  assert.equal(eligible({ counts: [0, 0], maxCounts: [5, 0], passivePasses: [] }), false);
});

test('Crest crafting retains the occupied original pass and its remaining and maximum uses', async t => {
  const { session, feed, writes } = authenticatedLobby(t, occupiedCrestRows, 22, crestStock, crestCatalog);
  const pending = session.combineLobbyWeapon(crestInput(occupiedCrestMars, occupiedCrestHaumea));
  await tick();
  assert.deepEqual(writes, [occupiedCrestCommand]);
  feed(occupiedCrestThorn);
  await tick();
  assert.equal(session.initialData.slotInventory, occupiedCrestRows);
  feed(crestThornSuccess);
  const receipt = await pending;
  assert.deepEqual(receipt, {
    weapon: { ...occupiedCrestBase, cardId: 10000, combinedData: { ...occupiedCrestBase.combinedData,
      exp: 140, add: [5, 5, 5, 5], passiveIds: [41, 44], restriction: '1' } },
    consumedInventoryIds: [occupiedCrestMars.inventoryId, occupiedCrestHaumea.inventoryId],
  });
  assert.deepEqual(session.initialData.slotInventory, [receipt.weapon]);
});

function synthesisReplyWithChangedText(payload, field, replacement) {
  let offset = 24; // Physical ID, master ID, and the fixed base/add stats and maxima.
  for (const name of ['passiveIds', 'restriction', 'counts', 'maxCounts', 'passivePasses']) {
    if (name === 'passivePasses') offset += 9; // Level, EXP, and passive slot count.
    const end = offset + 4 + payload.readUInt32BE(offset);
    if (name === field) {
      const text = Buffer.from(replacement);
      const size = Buffer.alloc(4);
      size.writeUInt32BE(text.length);
      return Buffer.concat([payload.subarray(0, offset), size, text, payload.subarray(end)]);
    }
    offset = end;
  }
  throw new Error(`Unknown SC66 text field: ${field}`);
}

for (const [name, corrupt] of [
  ['swapped innate and added skills', payload => synthesisReplyWithChangedText(payload, 'passiveIds', '130|41')],
  ['different restricted character', payload => synthesisReplyWithChangedText(payload, 'restriction', '2')],
  ['changed additive stats', payload => {
    payload.writeInt8(1, 16); // First additive stat, after the two IDs, signed base vector and baseMax.
    return payload;
  }],
]) {
  test(`Triumph Thorn passive installation cannot settle with ${name}`, async t => {
    const base = passiveBaseAt(10000, 3, 40, { base: [0, 0, 0, 0] });
    const material = weapon(15309, 7005);
    const rows = [base, material, weapon(15310, 7005)];
    const catalog = [triumphPassiveBaseDefinition, passiveMaterialDefinition(7005)];
    const { session, feed, writes } = authenticatedLobby(t, rows, 22, crestStock, catalog);
    const pending = assert.rejects(session.combineLobbyWeapon(crestInput(material)), { kind: 'lobby-weapon-synthesis-uncertain' });
    await tick();
    const stock = directTriumphThornPassiveStock;
    const update = corrupt(inflateSync(Buffer.from(stock.update.slice(4), 'hex')));
    feed('0042' + deflateSync(update).toString('hex'), stock.success);
    await pending;
    assert.equal(session.initialData.slotInventory, rows);
    assert.deepEqual(writes, [stock.command]);
  });
}

test('a #7004 reply containing Flash’s eligibility pass instead of the installed pass cannot settle', async t => {
  const material = weapon(15309, 7004);
  const rows = [crestBaseAt(3, 35), material, weapon(15310, 7004)];
  const { session, feed, writes } = authenticatedLobby(t, rows, 22, crestStock, [...crestCatalog, passiveMaterialDefinition(7004)]);
  const pending = assert.rejects(session.combineLobbyWeapon(crestInput(material)), { kind: 'lobby-weapon-synthesis-uncertain' });
  await tick();
  const [, , , reply] = passiveMaterialUpdates.find(([id]) => id === 7004);
  const payload = inflateSync(Buffer.from(reply.slice(4), 'hex'));
  const withCheckedId = synthesisReplyWithChangedText(payload, 'passiveIds', '120');
  const withCheckedPass = synthesisReplyWithChangedText(withCheckedId, 'passivePasses', '9');
  feed('0042' + deflateSync(withCheckedPass).toString('hex'), carapaceSuccess);
  await pending;
  assert.equal(session.initialData.slotInventory, rows);
  assert.deepEqual(writes, [carapaceCommand]);
});

for (const [field, replacement] of [['passiveIds', '45'], ['passivePasses', '2'], ['counts', '4|0'], ['maxCounts', '6|0']]) {
  test(`direct passive installation leaves inventory intact after mismatched SC66 ${field}`, async t => {
    const { session, feed, writes } = authenticatedLobby(t, carapaceRows, 22, crestStock, carapaceCatalog);
    const pending = assert.rejects(session.combineLobbyWeapon(crestInput(carapace)), { kind: 'lobby-weapon-synthesis-uncertain' });
    await tick();
    const payload = inflateSync(Buffer.from(carapaceUpdate.slice(4), 'hex'));
    const changed = synthesisReplyWithChangedText(payload, field, replacement);
    feed('0042' + deflateSync(changed).toString('hex'), carapaceSuccess);
    await pending;
    assert.equal(session.initialData.slotInventory, carapaceRows);
    assert.deepEqual(writes, [carapaceCommand]);
  });
}

for (const [name, field, replacement] of [
  ['missing added passive', 'passiveIds', '41'],
  ['substituted added passive', 'passiveIds', '41|45'],
  ['swapped innate and added IDs', 'passiveIds', '44|41'],
  ['different packed pass', 'passivePasses', '2'],
  ['different remaining uses', 'counts', '4|0'],
  ['different maximum uses', 'maxCounts', '4|0'],
]) {
  test(`Crest crafting cannot settle a reply with ${name}`, async t => {
    const { session, feed, writes } = authenticatedLobby(t, occupiedCrestRows, 22, crestStock, crestCatalog);
    const pending = assert.rejects(session.combineLobbyWeapon(crestInput(occupiedCrestMars, occupiedCrestHaumea)),
      { kind: 'lobby-weapon-synthesis-uncertain' });
    await tick();
    const changed = synthesisReplyWithChangedText(occupiedCrestPayload, field, replacement);
    feed('0042' + deflateSync(changed).toString('hex'), crestThornSuccess);
    await pending;
    assert.equal(session.initialData.slotInventory, occupiedCrestRows);
    assert.deepEqual(writes, [occupiedCrestCommand]);
  });
}

test('Crest crafting retains an added passive that also occurs as the result weapon’s innate ID', async t => {
  const base = crestBaseAt(5, 120, { counts: [3, 0], maxCounts: [5, 0], passivePasses: [5] });
  const { session, feed } = authenticatedLobby(t, [base, occupiedCrestMars, occupiedCrestHaumea], 22, crestStock, crestCatalog);
  const pending = session.combineLobbyWeapon(crestInput(occupiedCrestMars, occupiedCrestHaumea));
  await tick();
  const withIds = synthesisReplyWithChangedText(occupiedCrestPayload, 'passiveIds', '48|48');
  const withRestriction = synthesisReplyWithChangedText(withIds, 'restriction', '8');
  const update = synthesisReplyWithChangedText(withRestriction, 'passivePasses', '5');
  update.writeInt32BE(10007, 4);
  feed('0042' + deflateSync(update).toString('hex'), '000f010000271700003bca');
  const { weapon: result } = await pending;
  assert.equal(result.cardId, 10007);
  assert.deepEqual(result.combinedData.passiveIds, [48, 48]);
  assert.deepEqual(result.combinedData.passivePasses, [5]);
  assert.deepEqual(result.combinedData.counts, [3, 0]);
});

function crestReplyWithExperience(body, level, exp) {
  const payload = inflateSync(Buffer.from(body.slice(4), 'hex'));
  // SC66 ends with level and EXP, the slot byte, and two empty length-prefixed fields.
  payload.writeInt32BE(level, payload.length - 17);
  payload.writeInt32BE(exp, payload.length - 13);
  return payload;
}

test('Crest crafting confirms the first level crossing only after both receipts', async t => {
  const base = crestBaseAt(5, 145);
  const levelMars = weapon(15311, 6001);
  const levelHaumea = weapon(15312, 6003);
  const rows = [base, levelMars, levelHaumea];
  const { session, feed, writes } = authenticatedLobby(t, rows, 22, crestStock, crestCatalog);
  const pending = session.combineLobbyWeapon(crestInput(levelMars, levelHaumea));
  await tick();
  // Original Lobby, with the genuine Lv5/145 fixture and a fixed draw selecting Triumph Thorn.
  assert.deepEqual(writes, ['0010001131353330362c31353331312c3135333132']);
  feed('0042789c6360b03ec5c0a02ec0c8c0f09f81818189150880b408886d620824194104b3418d01826203e2a5400d100000cf85056a');
  await tick();
  assert.equal(session.initialData.slotInventory, rows);
  feed(crestThornSuccess);
  const receipt = await pending;
  assert.deepEqual(receipt, { weapon: { ...base, cardId: 10000, combinedData: { ...combinedData(6, 165, 1),
    add: [5, 5, 5, 5], passiveIds: [41], restriction: '1' } }, consumedInventoryIds: [levelMars.inventoryId, levelHaumea.inventoryId] });
  assert.deepEqual(session.initialData.slotInventory, [receipt.weapon]);
});

test('Crest crafting rejects the wrong result level at the exact EXP threshold', async t => {
  const rows = [crestBaseAt(5, 142), mars, haumea];
  const { session, feed } = authenticatedLobby(t, rows, 22, crestStock, crestCatalog);
  const pending = assert.rejects(session.combineLobbyWeapon(crestInput(mars)), { kind: 'lobby-weapon-synthesis-uncertain' });
  await tick();
  const noLevelUp = crestReplyWithExperience(crestSingleMars, 5, 152);
  feed('0042' + deflateSync(noLevelUp).toString('hex'), crestSingleMarsSuccess);
  await pending;
  assert.equal(session.initialData.slotInventory, rows);
});

test('Crest crafting settles at Lv20 and the last signed EXP value with the original specialization cap', async t => {
  const max = 0x7fffffff;
  const base = crestBaseAt(20, max - 10, { add: [20, 0, 1, 2] });
  const rows = [base, mars, haumea];
  const { session, feed, writes } = authenticatedLobby(t, rows, 22, crestStock, crestCatalog);
  await assert.rejects(session.combineLobbyWeapon(crestInput(mars, haumea)), { kind: 'lobby-weapon-synthesis-unavailable' });
  assert.deepEqual(writes, []);
  const pending = session.combineLobbyWeapon(crestInput(mars));
  await tick();
  assert.deepEqual(writes, [crestSingleMarsCommand]);
  const update = crestReplyWithExperience(crestSingleMars, 20, max);
  update.set([25, 5, 6, 7], 16);
  feed('0042' + deflateSync(update).toString('hex'), crestSingleMarsSuccess);
  const receipt = await pending;
  assert.deepEqual(receipt, { weapon: { ...base, cardId: 10002, combinedData: { ...combinedData(20, max, 1),
    add: [25, 5, 6, 7], passiveIds: [43], restriction: '3' } }, consumedInventoryIds: [mars.inventoryId] });
  assert.deepEqual(session.initialData.slotInventory, [receipt.weapon, haumea]);
});

test('the three Crest requests preflight exactly the authored results and accept the original zero-roll refusal', async t => {
  assert.deepEqual([crestSingles.get(6001).size, crestSingles.get(6003).size, crestDual.size, crestResultMasters.length], [46, 40, 29, 57]);
  const artwork = JSON.parse(await readFile(new URL('../../source-login/lobby-deck-combine-art/index.json', import.meta.url), 'utf8'));
  const artRecipe = artwork.recipes.crest;
  assert.deepEqual(artRecipe.materialIds, [6001, 6003]);
  for (const [material, results] of crestSingles) assert.deepEqual(new Set(artRecipe.singleOutputIds[material]), results);
  assert.deepEqual(new Set(artRecipe.dualOutputIds), crestDual);
  const rendered = Array.from({ length: 76 }, (_, index) => 10000 + index).filter(isLobbyCrestWeapon);
  assert.deepEqual(new Set(rendered), crestUnion);
  const { session, feed, writes, weaponRequests } = authenticatedLobby(t, crestRows, 22, crestStock, crestCatalog);
  const attempts = [
    [[mars], crestSingles.get(6001), crestSingleMarsCommand],
    [[haumea], crestSingles.get(6003), '0010000b31353330362c3135333130'],
    [[haumea, mars], crestDual, '0010001131353330362c31353331302c3135333039'],
  ];
  for (const [index, [materials, results, command]] of attempts.entries()) {
    const refused = assert.rejects(session.combineLobbyWeapon(crestInput(...materials)), { kind: 'lobby-weapon-synthesis-rejected' });
    await tick();
    assert.equal(writes[index], command);
    assert.deepEqual(new Set(weaponRequests[index]), new Set([crestBase.cardId, ...materials.map(row => row.cardId), ...results]));
    feed(crestFalse);
    await refused;
    assert.equal(session.getLobbyWeaponSynthesisState(), 'idle');
    assert.equal(session.initialData.slotInventory, crestRows);
  }
});

test('both physically present distinct Crests are consumed only after complete original success', async t => {
  const { session, feed, writes } = authenticatedLobby(t, crestRows, 22, crestStock, crestCatalog);
  const roster = session.initialData.deckChoices;
  const refuseSingle = assert.rejects(session.combineLobbyWeapon(crestInput(mars)), { kind: 'lobby-weapon-synthesis-rejected' });
  await tick();
  feed(crestFalse);
  await refuseSingle;
  assert.equal(session.initialData.slotInventory, crestRows);
  const pending = session.combineLobbyWeapon(crestInput(mars, haumea));
  await tick();
  assert.deepEqual(writes, [crestSingleMarsCommand, crestDualCommand]);
  feed(crestDualThorn);
  await tick();
  assert.equal(session.getLobbyWeaponSynthesisState(), 'pending');
  assert.equal(session.initialData.slotInventory, crestRows);
  await assert.rejects(session.combineLobbyWeapon(crestInput(mars, haumea)), { kind: 'busy' });
  feed(crestThornSuccess);
  const receipt = await pending;
  const crafted = { ...crestBase, cardId: 10000, combinedData: { ...combinedData(5, 125, 1),
    add: [5, 5, 5, 5], restriction: '1', passiveIds: [41],
  } };
  assert.deepEqual(receipt, { weapon: crafted, consumedInventoryIds: [15309, 15310] });
  assert.deepEqual(session.initialData.slotInventory, [crafted]);
  assert.equal(session.initialData.deckChoices, roster);
  assert.equal(session.initialData.avatar.gems, 1000);
  await assert.rejects(session.combineLobbyWeapon(crestInput(mars, haumea)), { kind: 'lobby-weapon-synthesis-unavailable' });
  assert.deepEqual(writes, [crestSingleMarsCommand, crestDualCommand]);
});

for (const [name, materials, update, success, cardId, restriction, passiveId, exp] of [
  ['single Mars result unique to its pool', [mars], crestSingleMars, crestSingleMarsSuccess, 10002, '3', 43, 115],
  ['single Haumea result', [haumea],
    '0042789c6360b03ec5c0a02ec0c8c0f09f81818189150880b408886d620824194104b3418d0182022928066a800000cd830537',
    crestThornSuccess, 10000, '1', 41, 115],
  ['alternate result of both Crests', [mars, haumea],
    '0042789c6360b03ec5c0a02ec8c8c0f09f81818189150880b408886d620424194104b3418d01820229a8056a800000ce670544',
    '000f010000271100003bca', 10001, '2', 42, 125],
]) {
  test(`Crest crafting verifies the genuine ${name}`, async t => {
    const { session, feed } = authenticatedLobby(t, crestRows, 22, crestStock, crestCatalog);
    const pending = session.combineLobbyWeapon(crestInput(...materials));
    await tick();
    feed(update, success);
    const receipt = await pending;
    assert.deepEqual(receipt, { weapon: { ...crestBase, cardId, combinedData: { ...combinedData(5, exp, 1),
      add: [5, 5, 5, 5], restriction, passiveIds: [passiveId],
    } }, consumedInventoryIds: materials.map(row => row.inventoryId) });
    assert.deepEqual(session.initialData.slotInventory, [receipt.weapon, ...[mars, haumea].filter(row => !materials.includes(row))]);
  });
}

test('a result authorized for Mars alone cannot settle a dual Crest request', async t => {
  const { session, feed, writes } = authenticatedLobby(t, crestRows, 22, crestStock, crestCatalog);
  const refused = assert.rejects(session.combineLobbyWeapon(crestInput(mars, haumea)), { kind: 'lobby-weapon-synthesis-uncertain' });
  await tick();
  feed(crestSingleMars, crestSingleMarsSuccess);
  await refused;
  assert.equal(session.initialData.slotInventory, crestRows);
  assert.deepEqual(writes, [crestDualCommand]);
});

test('the selected Crest master and exact additive update must match the staged SC66', async t => {
  const { session, feed, writes } = authenticatedLobby(t, crestRows, 22, crestStock, crestCatalog);
  const refused = assert.rejects(session.combineLobbyWeapon(crestInput(mars, haumea)), { kind: 'lobby-weapon-synthesis-uncertain' });
  await tick();
  const invalid = inflateSync(Buffer.from(crestDualThorn.slice(4), 'hex'));
  invalid.writeInt8(6, 16);
  feed('0042' + deflateSync(invalid).toString('hex'), crestThornSuccess);
  await refused;
  assert.equal(session.initialData.slotInventory, crestRows);
  assert.deepEqual(writes, [crestDualCommand]);
});

test('Crest crafting sends no command for duplicate, out-of-scope base or conflicting source master', async t => {
  const master = crestCatalog.find(row => row.id === 9005);
  const definitions = [6001, 6003].map(id => crestCatalog.find(row => row.id === id));
  assert.equal(canCombineLobbyWeaponSelection(crestBase, [mars, haumea], master, definitions), true);
  assert.equal(canCombineLobbyWeaponSelection(ordinaryBase, [mars, haumea], master, definitions), false);
  assert.equal(canCombineLobbyWeaponSelection(crestBase, [mars, { ...haumea, cardId: 6001 }], master, definitions), false);
  assert.equal(canCombineLobbyWeaponSelection(crestBase, [mars, haumea], { ...master, restriction: '1' }, definitions), false);
  const catalog = crestCatalog.map(row => row === master ? { ...row, weaponType: 0 } : row);
  const { session, writes } = authenticatedLobby(t, crestRows, 22, crestStock, catalog);
  await assert.rejects(session.combineLobbyWeapon(crestInput(mars, mars)), { kind: 'lobby-weapon-synthesis-unavailable' });
  await assert.rejects(session.combineLobbyWeapon(crestInput(mars, haumea)), { kind: 'lobby-weapon-synthesis-unavailable' });
  assert.deepEqual(writes, []);
});

test('no Crest request can write with an incomplete prospective outcome catalog', async t => {
  const catalog = crestCatalog.filter(row => row.id !== 10074);
  const { session, writes } = authenticatedLobby(t, crestRows, 22, crestStock, catalog);
  await assert.rejects(session.combineLobbyWeapon(crestInput(mars, haumea)), { kind: 'lobby-weapon-synthesis-unavailable' });
  assert.deepEqual(writes, []);
});
