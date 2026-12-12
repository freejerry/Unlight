// model.RankingData: the six Lobby rankings the Data server feeds, a hundred ranks read ten at a time.
import { readFields } from './wire.js';

export const DATA_RANK_INFO_REQUEST = 13; // cs_request_rank_info(kind, server_type)
export const DATA_RANK_LIST_REQUEST = 14; // cs_request_ranking_list(kind, offset, count, server_type)
export const DATA_RANK_REPLY = 15; // sc_update_rank(type, rank, point)
// sc_update_*_ranking_list (zlib): reply command to Const.RANK_TYPE_*.
export const DATA_RANK_LIST_REPLIES = Object.freeze({ 16: 1, 17: 0, 18: 3, 19: 2, 20: 5, 21: 4 });
export const RANK_TYPE_TV = 5;
// RankingData.getList under RANK_EVENT_OFF: weeklyDuel, totalDuel, weeklyQuest, totalQuest, totalEvent, totalCharaVote.
export const RANKING_LIST = Object.freeze([0, 1, 2, 3, 4, 5]);
const UPDATE_INTERVAL = 1000 * 60 * 15;
const RANK_LIST_LIMIT = 1 << 16;

async function inflate(bytes, limit, signal) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal?.addEventListener('abort', cancel, { once: true });
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > limit) throw new Error('Ranking reply is too large.');
      chunks.push(value);
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
  const body = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
  return body;
}

/** sc_update_rank. */
export function readRank(reply) {
  const kind = reply.byte();
  const rank = reply.int();
  const point = reply.int();
  reply.done();
  return { kind, rank, point };
}

/** One sc_update_*_ranking_list: the first rank's index and Server.arraySeparateThree's [name, arrow, point] rows. */
export async function readRankingList(reply, signal) {
  const fields = readFields(await inflate(reply.takeRest(RANK_LIST_LIMIT), RANK_LIST_LIMIT, signal));
  const start = fields.byte();
  const cells = fields.string(RANK_LIST_LIMIT, true).split(',');
  fields.done();
  const rows = [];
  for (let index = 0; index < cells.length; index += 3) rows.push([cells[index], cells[index + 1], cells[index + 2]]);
  return { start, rows };
}

const toInt = (value) => { const parsed = Number.parseInt(value, 10); return Number.isNaN(parsed) ? 0 : parsed | 0; };

/**
 * RankingData. requestList(offset, count) and requestMine() return false when nothing could be sent, so the page is
 * asked again on the next read. blockedNames() gives FriendLink.getMyBlockNameList's names.
 */
export function createRankingData({ kind, half = false, requestList, requestMine, blockedNames = () => new Set(), now = () => Date.now() }) {
  const size = half ? 60 : 100;
  // The Vectors hold a hundred cells; a half list leaves the names past sixty null.
  const names = Array.from({ length: 100 }, (_, index) => (index < size ? '------' : null));
  const arrows = Array(100).fill(0);
  const points = Array(100).fill(0);
  let loaded = new Set();
  let mineLoaded = false;
  let lastUpdate = now();
  let myRank = 0;
  let myPoint = 0;
  const model = {
    kind,
    updateData(index, rows) {
      const blocked = blockedNames();
      rows.forEach(([name, arrow, point], row) => {
        if (name === undefined || name === null || name === '') return;
        names[row + index] = blocked.has(name) ? '******' : name.replace('_rename', '');
        arrows[row + index] = toInt(arrow);
        points[row + index] = toInt(point);
      });
    },
    updateMyRank(rank, point) {
      if (myRank !== rank && rank <= 100) loaded = new Set();
      myRank = rank;
      myPoint = point;
    },
    getRanking(offset, count) {
      if (!loaded.has(offset)) {
        if (requestList(offset, count) !== false) loaded.add(offset);
      } else if (now() - lastUpdate > UPDATE_INTERVAL) {
        loaded = new Set();
        lastUpdate = now();
        if (requestList(offset, count) !== false) loaded.add(offset);
        if (model.myRank < 120) requestMine();
      }
      return { names: names.slice(offset, offset + count), arrows: arrows.slice(offset, offset + count),
        points: points.slice(offset, offset + count) };
    },
    get myRank() {
      if (!mineLoaded) mineLoaded = requestMine() !== false;
      return kind === RANK_TYPE_TV ? 0 : myRank;
    },
    get myPoint() { return kind === RANK_TYPE_TV ? 0 : myPoint; },
  };
  return model;
}
