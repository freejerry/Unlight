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
