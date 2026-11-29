import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';
import { createAchievementRecords } from '../../web-client/achievement-data.js';
import { canCombineLobbyWeaponPair } from '../../web-client/session.js';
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
weapons.push({ id: 10000, weaponType: 2, cardCost: 1, materialUseCount: 10, materialExp: 30, restriction: '1', passiveIds: [41] });
const grunwald = { inventoryId: 1947, id: 21, parentId: 3, kind: 0, slot: 0, deckCost: 8 };

function authenticatedLobby(t, rows = initialRows, cost, actors = [grunwald]) {
  let pushed;
  let observer;
  let waitingPong;
  const writes = [];
  t.mock.method(globalThis, 'fetch', async url => {
    const request = new URL(url, 'http://localhost');
    assert.equal(request.pathname, '/api/deck-character-catalog');
    if (request.searchParams.has('ids')) {
      const ids = request.searchParams.get('ids').split(',').map(Number);
      return Response.json({ cards: actors.filter(actor => ids.includes(actor.id)) });
    }
    const ids = request.searchParams.get('weaponIds').split(',').map(Number);
    return Response.json({ weapons: weapons.filter(row => ids.includes(row.id)) });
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
  return { session, writes, feed(...packets) {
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
