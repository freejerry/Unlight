// Ruby RaidDataServer (raiddatacommand.rb), RaidChatServer and RaidRankServer command tables. RaidView keeps all
// three open next to RaidServer (raidcommand.rb), whose duel commands follow the Quest and Game layout.
import { readFields } from './wire.js';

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
export const RAID_DATA_UPDATE_BOSS_HP_REQUEST = 12; // cs_update_boss_hp(prf_id, now_dmg)
export const RAID_DATA_DECK_INDEX_REQUEST = 13;
export const RAID_DATA_GET_PROFOUND_REQUEST = 14;
export const RAID_DATA_HASH_REQUEST = 15;
export const RAID_DATA_CHANGE_CONFIG_REQUEST = 16; // cs_change_profound_config(id, type, set_defeat_reward)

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

/** sc_get_profound_hash: the Raid code of one Profound with its copy permission and defeat-reward switch. */
export function readRaidHash(reply) {
  const profoundId = reply.int();
  const hash = reply.string(TEXT_LIMIT, true);
  const copyType = reply.int();
  const defeatReward = flag(reply);
  reply.done();
  return Object.freeze({ profoundId, hash, copyType, defeatReward });
}

/**
 * RaiddataServer.scResendProfoundInventory: what a resent row means against the row already held
 * (Profound.getResendStatus, then ProfoundInventory.isGiveUp only when the state itself did not change).
 */
export function profoundResendChange(previous, row) {
  if (!previous) return 'add';
  const { state } = row;
  if ((state === 3 && previous.state !== 3) || (state === 4 && previous.state !== 4)) return 'vanish';
  if (state === 2 && previous.state !== 2) return 'finish';
  if (state === 1 && previous.state === 0) return 'update';
  const gaveUp = row.inventoryState === INVENTORY_GIVE_UP && ![3, INVENTORY_FAILED, INVENTORY_GIVE_UP].includes(previous.inventoryState);
  return gaveUp ? 'vanish' : 'same';
}

/** RaidCodePanel.hash: a pasted link keeps the eleven characters after its last "pn". */
export function raidCodeFromInput(text) {
  if (text === '') return '';
  return /^http/.test(text) ? text.split('pn').pop().slice(0, 11) : text;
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

export const RAID_DATA_RANK_INFO_REQUEST = 6;

export const PROFOUND_STATE = Object.freeze({ unknown: 0, battle: 1, finish: 2, vanish: 3, vanishDefeat: 4 });
export const PROFOUND_SORT = Object.freeze({ id: 0, time: 1, rare: 2, finder: 3 });
const INVENTORY_FAILED = 5;
const NEAR_CLOSE_MS = 2 * 60 * 60 * 1000; // Profound.LIMIT_ALERT_TIME
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** sc_update_rank: the avatar's own rank and point for one Profound. */
export function readRaidRank(reply) {
  const profoundId = reply.int();
  const rank = reply.int();
  const point = reply.int();
  reply.done();
  return Object.freeze({ profoundId, rank, point });
}

/** sc_update_boss_hp: the damage a Profound's boss has taken so far. */
export function readRaidBossHp(reply) {
  const profoundId = reply.int();
  const damage = reply.int();
  reply.done();
  return Object.freeze({ profoundId, damage });
}

/**
 * sc_send_boss_damage: one damage or repair log row. str_data is "prf_id:msg_type:names,...,amount"; message type 0
 * is damage and 1 a repair (ProfoundMessage.PRF_MSGDLG_*).
 */
export function readRaidBossDamage(reply) {
  const profoundId = reply.int();
  const damage = reply.int();
  const text = reply.string(TEXT_LIMIT, true);
  const state = reply.int();
  const stateUpdate = flag(reply);
  reply.done();
  const type = Number.parseInt(text.split(':')[1], 10);
  return Object.freeze({ profoundId, damage, text, state, stateUpdate, repair: type !== 0 });
}

/** Avatar#send_prf_info writes strftime("%a %b %d %H:%M:%S %Z %Y"); an empty string means no close time. */
export function parseRaidTime(text) {
  const parts = /^[A-Z][a-z]{2} ([A-Z][a-z]{2}) (\d{2}) (\d{2}):(\d{2}):(\d{2}) (UTC|GMT|[+-]\d{4}) (\d{4})$/.exec(text ?? '');
  const month = parts ? MONTHS.indexOf(parts[1]) : -1;
  if (month < 0) return null;
  const zone = /^[+-]/.test(parts[6]) ? (parts[6][0] === '-' ? -1 : 1) * (Number(parts[6].slice(1, 3)) * 60 + Number(parts[6].slice(3))) : 0;
  return Date.UTC(Number(parts[7]), month, Number(parts[2]), Number(parts[3]), Number(parts[4]), Number(parts[5])) - zone * 60000;
}

export const isProfoundVanished = ({ state }) => PROFOUND_VANISHED.includes(state);
export const isProfoundFinished = ({ state }) => state === PROFOUND_FINISHED;
/** ProfoundInventory.viewCheck: a failed or given-up vortex leaves the list. */
export const isProfoundListed = ({ inventoryState }) => inventoryState !== INVENTORY_FAILED && inventoryState !== INVENTORY_GIVE_UP;

/** Profound.isNearClosed: within two hours of closing, or with no close time at all. */
export function isProfoundNearClosed(closeAt, now) {
  return closeAt === null ? true : now > closeAt - NEAR_CLOSE_MS;
}

/** RaidPanelListScene.setCloseAtTime: hours:minutes above an hour, minutes:seconds below. */
export function formatProfoundRest(closeAt, now) {
  const rest = closeAt === null ? 0 : Math.max(0, closeAt - now);
  const pad = value => `0${value}`.slice(-2);
  const minutes = pad(Math.trunc(rest / 60000) % 60);
  // The hour is not zero-padded: ("" + n).substr(-2, 2).
  return rest > 3600000 ? `${String(Math.trunc(rest / 3600000) % 24).slice(-2)}:${minutes}`
    : `${minutes}:${pad(Math.trunc(rest / 1000) % 60)}`;
}

/** TimeFormat.toString: [days] [hours] minutes seconds joined by ":", or "NdHHhMMm" from the second day on. */
export function formatRaidClock(rest) {
  const pad = value => `0${value}`.slice(-2);
  const day = Math.trunc(rest / 86400000);
  const parts = [];
  if (rest > 86400000) parts.push(String(day));
  if (rest > 3600000) parts.push(pad(Math.trunc(rest / 3600000) % 24));
  parts.push(pad(Math.trunc(rest / 60000) % 60));
  parts.push(pad(Math.trunc(rest / 1000) % 60));
  return day > 0 ? `${parts[0]}d${parts[1]}h${parts[2]}m` : parts.join(':');
}

/** Boss HP as RaidList and RaidMiniInfo show it. */
export function profoundBossHp(maxHp, viewDamage) {
  return { now: maxHp > 0 ? Math.max(0, maxHp - viewDamage) : 0, max: maxHp };
}

/** Profound.getSortList: vanished vortices drop out; each order breaks ties by id. */
export function sortProfounds(rows, type, avatarId, now) {
  const byId = (a, b) => a.profoundId - b.profoundId;
  const live = rows.filter(row => !isProfoundVanished(row)).sort(byId);
  const rest = ({ closeAtTime }) => (closeAtTime === null || closeAtTime === undefined ? 0 : closeAtTime - now);
  if (type === PROFOUND_SORT.time) return live.sort((a, b) => rest(a) - rest(b) || byId(a, b));
  if (type === PROFOUND_SORT.rare) return live.sort((a, b) => a.rarity - b.rarity || byId(a, b));
  if (type === PROFOUND_SORT.finder) {
    return [...live.filter(row => row.finderId === avatarId), ...live.filter(row => row.finderId !== avatarId)];
  }
  return live;
}

/**
 * ProfoundPositionsManager: each map region offers ten cells, five to a row with odd columns half a cell lower.
 * A taken cell passes the vortex to the next free one; (0, 0) means no place.
 */
export function createVortexPositions({ regions, cellWidths, cellHeights, vortexStep: [stepX, stepY], columns, cells }) {
  const used = regions.map(() => new Map());
  const origin = regions.map(({ x, y }, index) => [Math.trunc(x - cellWidths[index] / 2), Math.trunc(y - cellHeights[index] / 2)]);
  return {
    place(profoundId, mapId, index) {
      if (!used[mapId]) return null;
      let cell = index;
      let free = false;
      for (let tries = 0; tries < 30 && !free; tries += 1) {
        if (used[mapId].get(cell) > 0) {
          cell += 1;
          if (cell >= cells) cell = 0;
        } else free = true;
      }
      if (!free) return null;
      const [left, top] = origin[mapId];
      const column = cell % columns;
      const point = cell > 0 ? [left + stepX * column, top + stepY * Math.floor(cell / columns) + stepY / 2 * (column % 2)] : [left, top];
      if (point[0] === 0 && point[1] === 0) return null;
      used[mapId].set(cell, profoundId);
      return point;
    },
    release(profoundId, mapId) {
      for (const [cell, holder] of used[mapId] ?? []) if (holder === profoundId) used[mapId].set(cell, 0);
    },
  };
}

// RaidChatServer (raidchatcommand.rb).
export const RAID_CHAT_SET_COMMENT_REQUEST = 4; // cs_set_comment(prf_id, comment, last_id)
export const RAID_CHAT_COMMENT_REQUEST = 5; // cs_request_comment(prf_id, last_id)
export const RAID_CHAT_COMMENT_REPLY = 4; // sc_update_comment(prf_id, comment, last_id), zlib
export const RAID_COMMENT_MAX = 64; // RaidCommentInput.MAX_CHARS
const COMMENT_LIMIT = 64 * 1024;
const LOG_LINE_MAX = 999; // ProfoundLog.LOG_LINE_MAX
const COMMENT_NOWAIT = 5; // RaidChatCtrl._MSG_NONWAIT_POP_NUM
const COMMENT_STOCK_MAX = 10; // RaidChatCtrl._MSG_PUSH_MAX_NUM
const COMMENT_POP_MAX = 10; // RaidChatCtrl._MSG_POP_MAX_NUM
const COMMENT_STOCK_INTERVAL = 5000; // RaidChatCtrl's singleton timer
const profoundLogHistories = new WeakMap();
export const PROFOUND_LOG = Object.freeze({ all: 0, chat: 1, profound: 2 }); // ProfoundLogs.ALL_LOG, CHAT_LOG, PRF_LOG

/** sc_update_comment: its body is deflated; the comments are "name:comment" joined by commas. */
export async function readRaidComments(reply, signal) {
  const fields = readFields(await inflate(reply, COMMENT_LIMIT, signal));
  const profoundId = fields.int();
  const comments = fields.string(COMMENT_LIMIT, true).split(',');
  const lastId = fields.int();
  fields.done();
  return Object.freeze({ profoundId, comments: Object.freeze(comments), lastId });
}

/**
 * ProfoundMessage.setMessage for the zh-TW build: "prf_id:msg_type:names,...,amount" becomes one log line. Flash
 * reads only the part between the second and third colon and gives no line for an unknown type.
 */
export function formatProfoundMessage(text) {
  const parts = text.split(':');
  const profoundId = Number.parseInt(parts.shift(), 10);
  const type = Number.parseInt(parts.shift(), 10);
  const data = parts.length > 0 ? parts[0].split(',') : [];
  const fill = (line, pairs) => pairs.reduce((out, [key, value]) => out.replace(key, () => String(value)), line);
  let line = null;
  if (type === 0) line = fill('__A_NAME__對__B_NAME__造成__DMG__傷害', [['__A_NAME__', data[0]], ['__B_NAME__', data[1]], ['__DMG__', data[2]]]);
  else if (type === 1) line = fill('__B_NAME__回復__POINT__', [['__B_NAME__', data[0]], ['__POINT__', data[1]]]);
  return Object.freeze({ profoundId, line });
}

/**
 * model.ProfoundLogs with RaidChatCtrl's comment stock: every vortex keeps an all, a chat and a vortex log of at
 * most 999 lines. Five comments or fewer are shown at once; a longer reply waits in a stock of ten that the
 * five-second timer empties. A line is { text, comment }; Flash colours comment lines yellow.
 */
export function createProfoundLogs({ session, onUpdate = () => {}, onComment = () => {}, isBlocked = () => false } = {}) {
  let history = profoundLogHistories.get(session);
  if (!history) {
    history = { logs: new Map(), stock: [], nextStockAt: null };
    if (session) profoundLogHistories.set(session, history);
  }
  const { logs, stock } = history;
  // A scene can request past these replies while block names load. Only commit the cursor with the accepted batch.
  const pending = new Map();
  let selected = 0;
  const entry = (profoundId) => {
    if (!logs.has(profoundId)) logs.set(profoundId, { lines: [[], [], []], lastId: 0 });
    return logs.get(profoundId);
  };
  const push = (profoundId, types, line) => {
    const { lines } = entry(profoundId);
    for (const type of types) {
      lines[type].push(line);
      if (lines[type].length > LOG_LINE_MAX) lines[type].shift();
    }
    onUpdate(profoundId);
  };
  // ProfoundLog.setMessage drops the first "_rename" of a line.
  const clean = text => text.replace('_rename', '');
  const addComment = (profoundId, text) => {
    if (profoundId === 0) return;
    // ProfoundLogs.setMessagePrfId: a line whose name (the text before the first ":") is on the block list is dropped.
    if (isBlocked(text.substring(0, text.indexOf(':')))) return;
    push(profoundId, [PROFOUND_LOG.chat, PROFOUND_LOG.all], Object.freeze({ text: clean(text), comment: true }));
    onComment(profoundId, clean(text));
  };
  return Object.freeze({
    get selected() { return selected; },
    /** ProfoundLogs.prfId: the caller asks for the comments of the newly shown vortex. */
    select(profoundId) {
      selected = profoundId;
      onUpdate(profoundId);
    },
    lastId(profoundId = selected) {
      if (profoundId === 0) return 0;
      return pending.get(profoundId)?.lastId ?? entry(profoundId).lastId;
    },
    lines: type => (selected === 0 ? [] : entry(selected).lines[type]),
    /** ProfoundLogs.setLogPrfId. */
    addLog(profoundId, text) {
      if (profoundId !== 0) push(profoundId, [PROFOUND_LOG.profound, PROFOUND_LOG.all], Object.freeze({ text: clean(text), comment: false }));
    },
    /** RaidChatCtrl.updateComment. */
    receive({ profoundId, comments, lastId }, show = add => add()) {
      if (!comments.length) return;
      const receipt = { lastId };
      pending.set(profoundId, receipt);
      show(() => {
        if (pending.get(profoundId) === receipt) pending.delete(profoundId);
        entry(profoundId).lastId = lastId;
        for (const comment of comments) {
          if (comments.length <= COMMENT_NOWAIT) addComment(profoundId, comment);
          else {
            stock.push([profoundId, comment]);
            if (stock.length > COMMENT_STOCK_MAX) stock.shift();
          }
        }
      });
    },
    /** The singleton Flash timer keeps its cadence while the player returns to the lobby. */
    stockDelay(now = performance.now()) {
      history.nextStockAt ??= now + COMMENT_STOCK_INTERVAL;
      return Math.max(0, history.nextStockAt - now);
    },
    /** RaidChatCtrl.setStockMsg, on its five-second timer. */
    popStock(now = performance.now()) {
      if (history.nextStockAt !== null && history.nextStockAt <= now) {
        const ticks = Math.floor((now - history.nextStockAt) / COMMENT_STOCK_INTERVAL) + 1;
        history.nextStockAt += ticks * COMMENT_STOCK_INTERVAL;
      }
      for (const [profoundId, comment] of stock.splice(0, COMMENT_POP_MAX)) addComment(profoundId, comment);
    },
  });
}

// model.ProfoundNotice: the Profound notices of sc_add_notice, kept in Profound and type order.
export const PROFOUND_NOTICE = Object.freeze({ get: 15, win: 16, reward: 17, ranking: 18, failed: 19 }); // LobbyNotice.TYPE_*
const PROFOUND_NOTICE_TYPES = Object.values(PROFOUND_NOTICE);
const int = text => { const value = Number.parseInt(text, 10); return Number.isNaN(value) ? 0 : value; };
// AS3 String.replace with a string pattern changes the first match only.
const unrenamed = text => String(text ?? '').replace('_rename', '');

function rankRows(cells) {
  return cells.map((cell) => {
    const [rank, name, damage] = cell.split('&');
    return Object.freeze({ rank: int(rank), name: unrenamed(name), damage: int(damage) });
  });
}

/**
 * ProfoundNotice sorts its Vector after every new notice and every getNotice, and its compare answers 0 for two
 * notices of one Profound and type. Vector.sort is not stable, so the reward notices of a Profound come out in the
 * order this sort leaves them: Adobe Flash Player's ArraySort::qsort (avmplus ArrayClass.cpp, which Ruffle's avm2
 * array.rs ports as is): a middle pivot, the left index stops at a greater element and the right one at a lower one.
 */
function sortNotices(list, compare, start = 0, end = list.length) {
  const length = end - start;
  if (length < 2) return;
  const swap = (left, right) => { [list[left], list[right]] = [list[right], list[left]]; };
  if (length <= 3) {
    if (compare(list[start], list[start + 1]) > 0) swap(start, start + 1);
    if (length === 3 && compare(list[start + 1], list[start + 2]) > 0) {
      swap(start + 1, start + 2);
      if (compare(list[start], list[start + 1]) > 0) swap(start, start + 1);
    }
    return;
  }
  swap(start, start + Math.floor(length / 2));
  const pivot = list[start];
  let left = start;
  let right = end;
  for (;;) {
    do { left += 1; } while (left < end && compare(list[left], pivot) <= 0);
    do { right -= 1; } while (right > start && compare(list[right], pivot) >= 0);
    if (right < left) break;
    swap(left, right);
  }
  swap(start, right);
  sortNotices(list, compare, start, right);
  sortNotices(list, compare, left, end);
}

/**
 * ProfoundNotice.setNotice over RaidDataCtrl.addNotice's split of the body. `add` returns the Profound of every
 * command for cs_request_update_inventory (0 for a notice of another kind) and the Profounds whose result ranking
 * the new notices ask for.
 */
export function createProfoundNotices() {
  let list = [];
  let nextId = 0;
  let count = 0;
  const has = (profoundId, type) => list.some(notice => notice.profoundId === profoundId && notice.type === type);
  const order = (left, right) => left.profoundId - right.profoundId || left.type - right.type;
  const push = (notice) => {
    list.push({ id: nextId, ...notice });
    nextId += 1;
    sortNotices(list, order);
  };
  function set(type, text) {
    count += 1;
    const cells = text.split(',');
    if (type === PROFOUND_NOTICE.get) {
      const [id, finderName, name, bossName, bossHp] = cells;
      push({ type, profoundId: int(id), finderName: unrenamed(finderName), name: name ?? '', bossName: bossName ?? '', bossHp: int(bossHp) });
      return [int(id), null];
    }
    if (type === PROFOUND_NOTICE.win) {
      const profoundId = int(cells[0]);
      if (!has(profoundId, type)) {
        const [name, bossName, finderName] = (cells[1] ?? '').split('_');
        push({ type, profoundId, name: name ?? '', bossName: bossName ?? '', finderName: unrenamed(finderName) });
      }
      return [profoundId, null];
    }
    if (type === PROFOUND_NOTICE.reward) {
      const profoundId = int(cells[0]);
      if (!has(profoundId, type)) {
        const rewards = cells[1] ?? '';
        const [all, rank, defeat, found] = rewards.split('-');
        // One notice for every reward, in found, participation, defeat and rank order.
        for (const group of [found, all, defeat, rank]) {
          for (const item of (group ?? '').split('+')) {
            const [kind, itemId, number, slotType] = item.split('_').map(int);
            if (kind !== 0) push({ type, profoundId, rewards, treasure: Object.freeze({ type: kind, id: itemId, num: number, slotType }) });
          }
        }
      }
      return [profoundId, null];
    }
    if (type === PROFOUND_NOTICE.ranking) {
      const data = (cells.shift() ?? '').split('_');
      const profoundId = int(data[0]);
      if (has(profoundId, type)) return [profoundId, null];
      const [rank, score] = (data[4] ?? '').split('-');
      push({ type, profoundId, name: data[1] ?? '', bossName: data[2] ?? '', treasureLevel: int(data[3]), selfRank: int(rank),
        selfDamage: int(score), ranking: Object.freeze(rankRows(cells)) });
      return [profoundId, profoundId];
    }
    const [id, name, bossName] = cells;
    push({ type, profoundId: int(id), name: name ?? '', bossName: bossName ?? '' });
    return [int(id), null];
  }
  return Object.freeze({
    add(body) {
      const updateIds = [];
      const rankingRequests = [];
      for (const command of body.split('|')) {
        if (command === '') continue;
        const cut = command.indexOf(':');
        const type = int(command.slice(0, cut));
        let profoundId = 0;
        if (PROFOUND_NOTICE_TYPES.includes(type)) {
          const [id, ranking] = set(type, command.slice(cut + 1));
          profoundId = id;
          if (ranking !== null) rankingRequests.push(ranking);
        }
        updateIds.push(profoundId);
      }
      return { updateIds, rankingRequests };
    },
    /** ProfoundNotice.getNotice(delID)[0]. */
    next(removeId = -1) {
      list = list.filter(({ id }) => id !== removeId);
      sortNotices(list, order);
      return list[0] ?? null;
    },
    /** ProfoundNotice.getNoticeNum: the commands read since the last call, for cs_profound_notice_clear. */
    takeCount() {
      const taken = count;
      count = 0;
      return taken;
    },
    /** ProfoundNotice.setRankingList, from sc_profound_result_ranking "prf+type+self+rows". */
    setRanking(text) {
      const [id, type, self, rows] = text.split('+');
      const notice = list.find(row => row.profoundId === int(id) && row.type === int(type));
      if (!notice) return null;
      const [rank, , damage] = (self ?? '').split('&');
      Object.assign(notice, { selfRank: int(rank), selfDamage: int(damage), ranking: Object.freeze(rankRows((rows ?? '').split(','))) });
      return notice;
    },
  });
}

/**
 * ProfoundNoticePanel.getItemName: the reward's catalogue name, "NGem" for Gems, and "×N" after more than one.
 */
export function profoundRewardName({ type, id, num, slotType }, names) {
  if (type === 5) return `${num}Gem`;
  const name = names[`${type}_${id}_${type === 2 ? slotType : 0}`] ?? '';
  return num > 1 ? `${name}×${num}` : name;
}

/** ProfoundNoticePanel.pageSet over ten rows a page: the page it settles on and which arrows show. */
export function profoundNoticePage(page, length) {
  if (length < 10) return { page: 0, back: false, next: false };
  if (page <= 0) return { page: 0, back: false, next: true };
  if (page < length / 10) return { page, back: true, next: true };
  return { page: Math.round(length / 10), back: true, next: false };
}

// GlobalChat (12020): RaidHelpSendPanel queues a call for help, the server sends one queued call every 10 s.
export const GLOBAL_CHAT_ADD_HELP_REQUEST = 4; // cs_add_help_list(key, help)
export const GLOBAL_CHAT_SEND_HELP_REPLY = 4; // sc_send_help(key, avatar_name, help)

// GlobalchatServer.scSendHelp: the key is the sender's player ID; GlobalChatCtrl.acceptHelp drops "_rename".
export function readRaidHelp(reply) {
  const playerId = Number.parseInt(reply.string(TEXT_LIMIT, true), 10);
  const name = reply.string(TEXT_LIMIT, true);
  const hash = reply.string(TEXT_LIMIT, true);
  reply.done();
  return Object.freeze({ playerId: Number.isFinite(playerId) ? playerId : 0, name, hash });
}

export const RAID_RANK_RESULT_REQUEST = 6; // cs_get_profound_result_ranking(prf_id)
export const RAID_RANK_RESULT_REPLY = 6; // sc_profound_result_ranking(result_ranking), zlib

/** sc_profound_result_ranking: its body is deflated. */
export async function readRaidResultRanking(reply, signal) {
  const fields = readFields(await inflate(reply, RANK_LIST_LIMIT, signal));
  const text = fields.string(RANK_LIST_LIMIT, true);
  fields.done();
  return text;
}

// RaidRankServer (raidrankcommand.rb): the detail panel's ranking goes through RaidRankCtrl.
export const RAID_RANK_LIST_REQUEST = 4; // cs_request_ranking_list(inv_id, offset char, count char)
export const RAID_RANK_INFO_REQUEST = 5; // cs_request_rank_info(inv_id)
export const RAID_RANK_LIST_REPLY = 4; // sc_update_ranking_list(prf_id, start char, rank_list), zlib
export const RAID_RANK_REPLY = 5; // sc_update_rank(prf_id, rank, point)
const RANK_LIST_LIMIT = 64 * 1024;
export const PROFOUND_RANK_PAGE = 5;
export const PROFOUND_RANK_TOTAL = 100;
const RANK_REFRESH_MS = 15 * 60 * 1000; // ProfoundRanking.UPDATE_INTERVAL

async function inflate(reply, limit, signal) {
  const compressed = reply.takeRest(limit);
  const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) throw new Error('Raid reply is too large.');
      chunks.push(value);
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
  signal?.throwIfAborted();
  const body = new Uint8Array(length);
  chunks.reduce((offset, chunk) => { body.set(chunk, offset); return offset + chunk.length; }, 0);
  return body;
}

/** sc_update_ranking_list: its body is deflated; rank_list is "name,arrow,point" repeated. */
export async function readRaidRankingList(reply, signal) {
  const body = await inflate(reply, RANK_LIST_LIMIT, signal);
  const fields = readFields(body);
  const profoundId = fields.int();
  const start = fields.byte();
  const cells = fields.string(RANK_LIST_LIMIT, true).split(',');
  fields.done();
  // Server.arraySeparateThree: an empty list still yields one row of an empty name.
  const rows = [];
  for (let index = 0; index < cells.length; index += 3) rows.push([cells[index], cells[index + 1], cells[index + 2]]);
  return Object.freeze({ profoundId, start, rows });
}

/**
 * model.ProfoundRanking for one Profound: a hundred ranks read five at a time, each page asked once and again after
 * fifteen minutes, and the avatar's own rank asked the first time it is read.
 */
export function createProfoundRanking({ requestList, requestMine, now = () => Date.now() }) {
  const names = Array(PROFOUND_RANK_TOTAL).fill('------');
  const arrows = Array(PROFOUND_RANK_TOTAL).fill(0);
  const points = Array(PROFOUND_RANK_TOTAL).fill(0);
  let loaded = new Set();
  let mineLoaded = false;
  let lastUpdate = now();
  let myRank = 0;
  let myPoint = 0;
  const toInt = value => { const parsed = Number.parseInt(value, 10); return Number.isNaN(parsed) ? 0 : parsed | 0; };
  const model = {
    updateData(start, rows) {
      for (let index = 0; index < PROFOUND_RANK_PAGE; index += 1) {
        if (start + index < 0 || start + index >= PROFOUND_RANK_TOTAL) continue;
        if (rows.length > index) {
          const [name, arrow, point] = rows[index];
          if (name !== undefined && name !== null && name !== '') {
            names[start + index] = name.replace('_rename', '');
            arrows[start + index] = toInt(arrow);
            points[start + index] = toInt(point);
          }
        } else {
          names[start + index] = '------';
          arrows[start + index] = 0;
          points[start + index] = 0;
        }
      }
    },
    updateMyRank(rank, point) {
      if (myRank !== rank && rank <= 100) loaded = new Set();
      myRank = rank;
      myPoint = point;
    },
    getRanking(offset, count) {
      if (!loaded.has(offset)) {
        requestList(offset, count);
        loaded.add(offset);
      } else if (now() - lastUpdate > RANK_REFRESH_MS) {
        loaded = new Set([offset]);
        lastUpdate = now();
        requestList(offset, count);
        if (model.myRank < 120) requestMine();
      }
      return { names: names.slice(offset, offset + count), arrows: arrows.slice(offset, offset + count),
        points: points.slice(offset, offset + count) };
    },
    get myRank() {
      if (!mineLoaded) {
        mineLoaded = true;
        requestMine();
      }
      return myRank;
    },
    get myPoint() { return myPoint; },
    /** The stored rank and point, without the first-read request of the myRank getter. */
    peek: () => ({ rank: myRank, point: myPoint }),
    resetRanking() {
      loaded = new Set();
      mineLoaded = false;
    },
  };
  return model;
}

// RaidServer (raidcommand.rb). Its duel commands are Game's (gamecommand.rb) under other numbers.
export const RAID_ERROR_REPLY = 4;
export const RAID_INVENTORY_REPLY = 5; // sc_resend_profound_inventory, as RaidData sends it
export const RAID_INVENTORY_FINISH_REPLY = 6;
export const RAID_DECK_INDEX_REPLY = 7;
export const RAID_PROFOUND_MESSAGE_REPLY = 9; // sc_prf_message_str_data
export const RAID_SESSION_REPLY = 10;
export const RAID_DUEL_START_REPLY = 11;
export const RAID_NOTICE_REPLY = 99;
export const RAID_ACHIEVEMENT_REPLIES = [100, 101, 102, 103];
export const RAID_COMBINE_WEAPON_REPLY = 104;
export const RAID_BUFF_LIMIT_REPLY = 105; // sc_add_buff_limit(buff_id, value, turn, limit_time)
export const RAID_SCORE_REPLY = 106;
export const RAID_RAGE_REPLY = 107;
export const RAID_FINISHED_DUEL_REPLY = 108;
export const RAID_BOSS_DUEL_START_REQUEST = 5; // cs_boss_duel_start(inv_id, turn, use_ap)

/** The RaidServer reply that carries a Game duel reply (gamecommand.rb number), or null when Raid has none. */
export function raidReplyForGame(game) {
  if (game === 4) return RAID_ERROR_REPLY;
  if (game === 6) return 8; // sc_message_str_data
  if (game === 11 || game === 12) return game + 1; // the two duel finishes
  if (game >= 13 && game <= 66) return game + 1; // phases, entrant actions and events up to sc_set_field_status_event
  if (game === 67 || game === 68) return game + 29; // sc_duel_bonus_event, sc_set_turn_event sit after the rewards
  if (game >= 69 && game <= 96) return game - 1; // sc_card_lock_event … sc_reward_final_result
  if (game === 97) return 98; // sc_use_item
  return null;
}

export function gameReplyForRaid(raid) {
  if (raid === RAID_ERROR_REPLY) return 4;
  if (raid === 8) return 6;
  if (raid === 12 || raid === 13) return raid - 1;
  if (raid >= 14 && raid <= 67) return raid - 1;
  if (raid >= 68 && raid <= 95) return raid + 1;
  if (raid === 96 || raid === 97) return raid - 29;
  if (raid === 98) return 97;
  return null;
}

/** cs_start_ok … cs_retry_reward are Game 7–24 and Raid 6–23; cs_avatar_use_item is Game 25 and Raid 4. */
export function raidRequestForGame(game) {
  if (game >= 7 && game <= 24) return game - 1;
  if (game === 25) return 4;
  return null;
}

function readRaidRoster(reply) {
  const text = reply.string(64);
  const ids = text === '' ? [] : text.split(',').map(Number);
  if (ids.length > 3 || ids.some((id, index) => !Number.isSafeInteger(id) || id < 0 || String(id) !== text.split(',')[index])) {
    throw new Error('Invalid Raid roster.');
  }
  return Object.freeze(ids);
}

/** sc_determine_session: RaidController#do_determine_session(-1, "Boss", …) with the damage both decks start from. */
export function readRaidSession(reply) {
  const opponentPlayerId = reply.int();
  const opponentName = reply.string(TEXT_LIMIT, true);
  const playerCardIds = readRaidRoster(reply);
  const opponentCardIds = readRaidRoster(reply);
  const startDialogue = reply.string(64 * 1024, true);
  const stage = reply.byte();
  const damage = [reply.int(), reply.int(), reply.int(), reply.int(), reply.int(), reply.int()];
  reply.done();
  if (!playerCardIds.length || !opponentCardIds.length || stage < 0 || damage.some(value => value < 0)) {
    throw new Error('Invalid Raid session.');
  }
  return Object.freeze({ opponentPlayerId, opponentName, playerCardIds, opponentCardIds, startDialogue, stage,
    playerDamage: Object.freeze(damage.slice(0, playerCardIds.length)),
    opponentDamage: Object.freeze(damage.slice(3, 3 + opponentCardIds.length)) });
}

/** sc_three_to_three_duel_start(deck, own event deck, foe event deck, distance, multi). */
export function readRaidDuelStart(reply) {
  const deckSize = reply.byte();
  const playerEventDeckSize = reply.byte();
  const opponentEventDeckSize = reply.byte();
  const distance = reply.byte();
  const multi = flag(reply);
  reply.done();
  if ([deckSize, playerEventDeckSize, opponentEventDeckSize].some(size => size < 0) || distance < 1 || distance > 3) {
    throw new Error('Invalid Raid duel start.');
  }
  return Object.freeze({ deckSize, playerEventDeckSize, opponentEventDeckSize, distance, multi });
}
