import assert from 'node:assert/strict';
import test from 'node:test';
import { RAID_DATA_INVENTORY_REPLY, RAID_PEERS, readRaidProfoundInventory } from '../../web-client/raid-data.js';
import { readReply } from '../../web-client/wire.js';

const int = value => { const bytes = Buffer.alloc(4); bytes.writeInt32BE(value); return bytes; };
const text = value => Buffer.concat([int(Buffer.byteLength(value)), Buffer.from(value)]);

test('the Raid services keep their original ports', () => {
  assert.deepEqual(RAID_PEERS.map(({ service, port }) => [service, port]),
    [['raid', 12050], ['data', 12100], ['chat', 12090], ['rank', 12070]]);
});

test('sc_resend_profound_inventory reads the Profound and then the holder inventory in raiddatacommand.rb order', () => {
  // Built from the command definition: data_id, hash, close_at, created_at, state, map_id, pos_idx, copy_type,
  // set_defeat_reward, now_damage, finder_id, finder_name, inv_id, profound_id, deck_id, three card damages,
  // damage_count, inv_state, deck_status.
  const command = Buffer.alloc(2);
  command.writeUInt16BE(RAID_DATA_INVENTORY_REPLY);
  const body = Buffer.concat([command, int(3), text('abc123'), text('2026-12-01 10:00:00 +0900'), text('2026-12-01 07:00:00 +0900'),
    int(1), int(2), int(4), int(0), Buffer.from([1]), int(120), int(77), text('發現者'), int(9), int(5), int(1),
    int(0), int(2), int(0), int(3), int(1), int(0)]);
  assert.deepEqual(readRaidProfoundInventory(readReply(body)), {
    dataId: 3, hash: 'abc123', closeAt: '2026-12-01 10:00:00 +0900', createdAt: '2026-12-01 07:00:00 +0900', state: 1,
    mapId: 2, positionIndex: 4, copyType: 0, defeatReward: true, damage: 120, finderId: 77, finderName: '發現者',
    inventoryId: 9, profoundId: 5, deckId: 1, cardDamage: [0, 2, 0], damageCount: 3, inventoryState: 1, deckStatus: 0,
  });
  assert.throws(() => readRaidProfoundInventory(readReply(Buffer.concat([body, Buffer.from([0])]))));
});

test('the Raid count plate counts held vortices that are neither over nor given up', async () => {
  const { battleProfoundCount } = await import('../../web-client/raid-data.js');
  // ProfoundInventory.battleProfoundCount: !isFinished (2), !isVanished (3, 4), inventory state != GIVE_UP (7).
  const rows = [[0, 0], [1, 2], [2, 3], [3, 3], [4, 3], [1, 7], [1, 5]].map(([state, inventoryState]) => ({ state, inventoryState }));
  assert.equal(battleProfoundCount(rows), 3);
  assert.equal(battleProfoundCount([]), 0);
});

test('the extracted Raid art matches its index and the raid_base chat timeline', async () => {
  const { readFile } = await import('node:fs/promises');
  const { createHash } = await import('node:crypto');
  const root = new URL('../../source-login/raid-art/', import.meta.url);
  const index = JSON.parse(await readFile(new URL('index.json', root), 'utf8'));
  for (const [file, { sha256 }] of Object.entries(index.files)) {
    assert.equal(createHash('sha256').update(await readFile(new URL(file, root))).digest('hex'), sha256, file);
  }
  // "open" ends with the plate at x 0, the deck arrows moved 376 px and Close at x 368; "close" restores frame 1.
  assert.deepEqual(index.chat.open.at(-1), { plateX: 0, deckX: 376, open: false, closeX: 368 });
  assert.deepEqual(index.chat.close.at(-1), { plateX: -368, deckX: 0, open: true, closeX: null });
  assert.deepEqual([index.chat.open.length, index.chat.close.length, index.chat.frameRate], [9, 10, 24]);
  // RaidMap.MAP_NAMES order is the map index of a Profound row.
  assert.deepEqual(index.map.regions.map(({ name }) => name),
    ['map_a', 'map_b', 'map_c0', 'map_c1', 'map_c2', 'map_c3', 'map_c4', 'map_d', 'map_e', 'map_f', 'map_g', 'map_h']);
  assert.deepEqual(index.deck.halfOrigin, [425, 545]);
  for (const key of ['code', 'deckBack', 'deckNext', 'chatOpen', 'chatClose', 'sortTime', 'sortName', 'sortRare', 'listBack', 'listNext']) {
    assert.ok(index.buttons[key].up.file in index.files && index.buttons[key].over.file in index.files, key);
  }
});
