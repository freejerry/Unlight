// Ruby RaidDataServer (raiddatacommand.rb), RaidChatServer and RaidRankServer command tables. RaidView keeps all
// three open next to RaidServer (raidcommand.rb), whose duel commands follow the Quest and Game layout.

export const RAID_PEERS = [
  { service: 'raid', port: 12050, pong: 3 },
  { service: 'data', port: 12100, pong: 3 },
  { service: 'chat', port: 12090, pong: 3 },
  { service: 'rank', port: 12070, pong: 3 },
];

export const RAID_DATA_ERROR_REPLY = 4;
export const RAID_DATA_INVENTORY_REPLY = 5; // sc_resend_profound_inventory
export const RAID_DATA_INVENTORY_FINISH_REPLY = 6;
export const RAID_DATA_DECK_INDEX_REPLY = 7;
export const RAID_DATA_RANKING_LIST_REPLY = 8;
export const RAID_DATA_RANK_REPLY = 9;
export const RAID_DATA_BOSS_DAMAGE_REPLY = 10;
export const RAID_DATA_BOSS_HP_REPLY = 11;
export const RAID_DATA_USE_ITEM_REPLY = 12;
export const RAID_DATA_NOTICE_REPLY = 13;
export const RAID_DATA_ACHIEVEMENT_REPLIES = [14, 15, 16, 17];
export const RAID_DATA_HASH_REPLY = 18;

export const RAID_DATA_NOTICE_REQUEST = 7;
export const RAID_DATA_UPDATE_INVENTORY_REQUEST = 8;
export const RAID_DATA_GIVE_UP_REQUEST = 9;
export const RAID_DATA_CHECK_VANISH_REQUEST = 10;
export const RAID_DATA_CHECK_REWARD_REQUEST = 11;
export const RAID_DATA_DECK_INDEX_REQUEST = 13;
export const RAID_DATA_GET_PROFOUND_REQUEST = 14;
export const RAID_DATA_HASH_REQUEST = 15;

const MAX_INT32 = 0x7fffffff;
const TEXT_LIMIT = 4096;

function flag(reply) {
  const value = reply.byte();
  if (value !== 0 && value !== 1) throw new Error('Invalid Raid flag.');
  return value === 1;
}

/**
 * sc_resend_profound_inventory: one Profound (vortex) the avatar holds, with its own inventory row.
 * Avatar#send_prf_info sends the Profound first and the holder's ProfoundInventory after it.
 */
export function readRaidProfoundInventory(reply) {
  const dataId = reply.int();
  const hash = reply.string(TEXT_LIMIT, true);
  const closeAt = reply.string(TEXT_LIMIT, true);
  const createdAt = reply.string(TEXT_LIMIT, true);
  const state = reply.int();
  const mapId = reply.int();
  const positionIndex = reply.int();
  const copyType = reply.int();
  const defeatReward = flag(reply);
  const damage = reply.int();
  const finderId = reply.int();
  const finderName = reply.string(TEXT_LIMIT, true);
  const inventoryId = reply.int();
  const profoundId = reply.int();
  const deckId = reply.int();
  const cardDamage = [reply.int(), reply.int(), reply.int()];
  const damageCount = reply.int();
  const inventoryState = reply.int();
  const deckStatus = reply.int();
  reply.done();
  const counts = [dataId, state, mapId, positionIndex, copyType, damage, finderId, inventoryId, profoundId, deckId,
    ...cardDamage, damageCount, inventoryState, deckStatus];
  if (counts.some(value => value < 0 || value > MAX_INT32) || dataId === 0 || inventoryId === 0 || profoundId === 0) {
    throw new Error('Invalid Raid Profound inventory.');
  }
  return Object.freeze({ dataId, hash, closeAt, createdAt, state, mapId, positionIndex, copyType, defeatReward, damage,
    finderId, finderName, inventoryId, profoundId, deckId, cardDamage: Object.freeze(cardDamage), damageCount,
    inventoryState, deckStatus });
}

/** sc_error_no on RaidData. */
export function readRaidError(reply) {
  const code = reply.int();
  reply.done();
  return code;
}

/** sc_add_notice: Avatar#get_profound_notice text, parsed by the scene as LobbyNotice does. */
export function readRaidNotice(reply) {
  const body = reply.string(64 * 1024, true);
  reply.done();
  return body;
}

const PROFOUND_FINISHED = 2;
const PROFOUND_VANISHED = [3, 4];
const INVENTORY_GIVE_UP = 7;

/** ProfoundInventory.battleProfoundCount: held vortices neither finished, vanished nor given up. */
export function battleProfoundCount(rows) {
  return rows.filter(({ state, inventoryState }) => state !== PROFOUND_FINISHED && !PROFOUND_VANISHED.includes(state)
    && inventoryState !== INVENTORY_GIVE_UP).length;
}
