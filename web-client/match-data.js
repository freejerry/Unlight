import { readFields } from './wire.js';

// Source services advertised by Data SC14 for the isolated ordinary channel.
export const MATCH_PEERS = [
  { service: 'match', host: '0.0.0.0', port: 12016, pong: 16 },
  { service: 'game', host: '127.0.0.1', port: 12004, pong: 3 },
  { service: 'chat', host: '127.0.0.1', port: 12010, pong: 7 },
  { service: 'watch', host: '127.0.0.1', port: 12080, pong: 3 },
];

const CHANNEL_FIELD_COUNT = 19;
const ROOM_FIELD_COUNT = 24;
const MAX_MATCH_BYTES = 1024 * 1024;

async function matchFields(reply, signal, read) {
  const compressed = reply.takeRest(MAX_MATCH_BYTES);
  const buffer = new Uint8Array(MAX_MATCH_BYTES);
  const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  let length = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) break;
      if (value.length > buffer.length - length) throw new Error('Match reply is too large.');
      buffer.set(value, length);
      length += value.length;
    }
    signal.throwIfAborted();
    const fields = readFields(buffer.subarray(0, length));
    const result = read(fields);
    fields.done();
    return result;
  } finally {
    signal.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}

function number(value, minimum = 0) {
  const parsed = Number(value);
  if (!/^(0|-?[1-9]\d{0,9})$/.test(value) || parsed < minimum || parsed > 0x7fffffff) {
    throw new Error('Invalid Match numeric field.');
  }
  return parsed;
}

export function readMatchChannelsReply(reply, signal) {
  return matchFields(reply, signal, (fields) => {
    const values = Array.from({ length: CHANNEL_FIELD_COUNT }, () => fields.string(MAX_MATCH_BYTES, true));
    if (values.every(value => value === '')) return [];
    const columns = values.map(value => value.split(','));
    const ids = columns[0];
    if (columns.some(column => column.length !== ids.length) || new Set(ids).size !== ids.length) {
      throw new Error('Invalid Match channel list.');
    }
    return ids.map((_, index) => {
      const [id, name, rule, max, matchHost, matchPort, gameHost, gamePort, chatHost, chatPort, watchHost, watchPort,
        state, caption, count, penaltyType, costLimitMin, costLimitMax, watchMode] = columns.map(column => column[index]);
      return {
        id: number(id, 1), name, rule: number(rule), max: number(max), state: number(state), caption,
        count: number(count), penaltyType: number(penaltyType), costLimitMin: number(costLimitMin),
        costLimitMax: number(costLimitMax), watchMode: number(watchMode),
        endpoints: [[matchHost, matchPort], [gameHost, gamePort], [chatHost, chatPort], [watchHost, watchPort]],
      };
    });
  });
}

export async function readMatchChannelOffset(signal) {
  const response = await fetch('/api/match-channel-config', { signal, redirect: 'error' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('Match relay configuration unavailable.');
  const { serverOffset } = await response.json();
  if (!Number.isInteger(serverOffset) || MATCH_PEERS.some(({ port }) => port + serverOffset < 1 || port + serverOffset > 65535)) {
    throw new Error('Invalid Match relay configuration.');
  }
  return serverOffset;
}

export function localMatchChannels(rows, serverOffset) {
  return Object.freeze(rows.map(({ endpoints, ...channel }) => Object.freeze({
    ...channel,
    available: channel.state === 0 && serverOffset !== null && MATCH_PEERS.every(({ host, port }, index) =>
      endpoints[index][0] === host && endpoints[index][1] === String(port + serverOffset)),
  })));
}

function roomId(id) {
  if (!/^[0-9a-f]{11}$/.test(id)) throw new Error('Invalid Match room ID.');
  return id;
}

function roomRow(values) {
  if (values.length !== ROOM_FIELD_COUNT) throw new Error('Invalid Match room row.');
  const [id, name, stage, rule, ...slots] = values;
  const players = [slots.slice(0, 10), slots.slice(10)].map(([
    avatarId, avatarName, level, point, wins, losses, draws, ...cardIds
  ]) => avatarId === '-1' ? null : Object.freeze({
    id: number(avatarId, 1), name: avatarName.replace('_rename', ''), level: number(level), point: number(point, -0x80000000),
    wins: number(wins), losses: number(losses), draws: number(draws),
    cardIds: Object.freeze(cardIds.map(cardId => number(cardId, -1))),
  }));
  return Object.freeze({ id: roomId(id), name, stage: number(stage), rule: number(rule), players: Object.freeze(players) });
}

export function readMatchRoomsReply(reply, signal) {
  return matchFields(reply, signal, (fields) => {
    const values = fields.string(MAX_MATCH_BYTES).split(',');
    if (values.length === ROOM_FIELD_COUNT && values.every(value => value === '-1')) return Object.freeze([]);
    if (values.length % ROOM_FIELD_COUNT) throw new Error('Invalid Match room list.');
    const rooms = [];
    for (let index = 0; index < values.length; index += ROOM_FIELD_COUNT) {
      rooms.push(roomRow(values.slice(index, index + ROOM_FIELD_COUNT)));
    }
    return Object.freeze(rooms);
  });
}

export function readMatchRoomUpdate(reply) {
  const room = roomRow(reply.string(MAX_MATCH_BYTES).split(','));
  reply.done();
  return room;
}

export function readMatchRoomId(reply) {
  const id = roomId(reply.string(11));
  reply.done();
  return id;
}

export function readMatchRoomFriends(reply) {
  const id = roomId(reply.string(11));
  const host = reply.byte();
  const guest = reply.byte();
  reply.done();
  if (host < 0 || host > 1 || guest < 0 || guest > 1) throw new Error('Invalid Match room friendship.');
  return { id, friendFlags: Object.freeze([host === 1, guest === 1]) };
}

export function readMatchChatWelcome(reply) {
  const channelId = reply.uint();
  const message = reply.string(MAX_MATCH_BYTES);
  reply.done();
  if (channelId !== 0) throw new Error('Unexpected initial Match chat channel.');
  return Object.freeze({ channelId, message });
}

// ChatServer sc_send_message (3), sc_send_duel_message (4) and sc_send_channel_message (5), as ChatServer.as reads them.
export const CHAT_BROADCAST_REPLY = 3;
export const CHAT_DUEL_REPLY = 4;
export const CHAT_CHANNEL_REPLY = 5;
export const CHAT_AUDIENCE_REPLY = 6; // sc_send_audience_message: the spectators of one room.

export function readMatchChatMessage(reply) {
  if (reply.command === CHAT_BROADCAST_REPLY) {
    const text = reply.string(MAX_MATCH_BYTES);
    const type = reply.int();
    reply.done();
    return Object.freeze({ kind: 'all', type, text });
  }
  const id = reply.command === CHAT_DUEL_REPLY ? reply.int() : reply.uint();
  const text = reply.string(MAX_MATCH_BYTES);
  reply.done();
  if (reply.command === CHAT_DUEL_REPLY) return Object.freeze({ kind: 'duel', avatarId: id, text });
  if (reply.command === CHAT_CHANNEL_REPLY) return Object.freeze({ kind: 'channel', channelId: id, text });
  if (reply.command === CHAT_AUDIENCE_REPLY) return Object.freeze({ kind: 'audience', channelId: id, text });
  throw new Error('Unexpected Match chat command.');
}
