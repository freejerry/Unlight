import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';
import { createAchievementRecords } from '../../web-client/achievement-data.js';
import { createProfoundLogs, PROFOUND_LOG } from '../../web-client/raid-data.js';
import { applySessionKey, encodeCommand, readReply } from '../../web-client/wire.js';

const source = new URL('../../web-client/session.js', import.meta.url);
const directory = await mkdtemp(join(tmpdir(), 'unlight-match-channel-'));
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

const PLAYER_ID = 2;
const PLAYER_KEY = Uint8Array.from({ length: 20 }, (_, index) => index + 17);
const PEER_PORTS = [12016, 12004, 12010, 12080];
const RAID_TEST_PORTS = [12050, 12100, 12090, 12070];
const WELCOME = '館舍驗收:****** チャンネルAにログイン [参加人数:1] *****';
const CHANNEL_PACKET = '000e789c6360606034646060107ab663cd8b95cb5eb4af7a3e65e3cb05bb5f364e068a321a00091623030310cd6ea007864026ab9181a5b11990c16968640e1635848a1a9960133536c0143584980ab642e8e5ac292f672f82d8fb72e5f46753b6c1a430080098ec26e7';
const EMPTY_ROOM_PACKET = '0005789c63606070d735d4a1060200dfb20d0c';
const ROOM_ID = 'a1b2c3d4e50';
const OTHER_ROOM_ID = '0d123281d93';
const OTHER_HOST = [3, '房主驗收', 3, 1515, 1, 0, 1, 21, -1, -1];
const CURRENT_PLAYER = [2, '館舍驗收', 1, 1500, 0, 0, 0, 1, -1, -1];
const OPEN_ROOM = [OTHER_ROOM_ID, 'Room Alpha', 1, 0, ...OTHER_HOST.slice(0, 7), -1, -1, -1,
  ...Array(10).fill(-1)].join(',');
const FULL_ROOM = [OTHER_ROOM_ID, 'Room Alpha', 1, 0, ...OTHER_HOST, ...CURRENT_PLAYER].join(',');
// Data, Lobby and Ch:A from stock Ruby after the tenth owned block was made.
const ORIGINAL_CHAT_BLOCK_PAGES = {
  firstPage: '000c000000263130302c3130312c3130322c3130332c3130342c3130352c3130362c3130372c3130382c3134000000263130302c' +
      '3130312c3130322c3130332c3130342c3130352c3130362c3130372c3130382c313400000013332c332c332c332c332c332c332c' +
      '332c332c34000000b3626c6f636b2d666978747572652d3130302c626c6f636b2d666978747572652d3130312c626c6f636b2d66' +
      '6978747572652d3130322c626c6f636b2d666978747572652d3130332c626c6f636b2d666978747572652d3130342c626c6f636b' +
      '2d666978747572652d3130352c626c6f636b2d666978747572652d3130362c626c6f636b2d666978747572652d3130372c626c6f' +
      '636b2d666978747572652d3130382c66697273746169646669787475726531340000000200000000000000000000000a00000000',
  secondPage: '000c0000000231310000000231310000000133000000116669727374616964666978747572653131000000020000000a00000000' +
      '0000000a00000000',
  secondPageAfterDelete: '000c00000000000000000000000000000000000000020000000a000000000000000900000000',
  resolvedProfile: '00090000000b0000000ee680a5e69591e6b8ace8a9a631310000000a00000000000005dc',
  unreadChat: '00050000000000000019e680a5e69591e6b8ace8a9a631313a554e5245414450414745',
  readChat: '00050000000000000017e680a5e69591e6b8ace8a9a631313a5245414450414745',
  localDelete: '00260000000b',
  afterDeleteChat: '0005000000000000001ae680a5e69591e6b8ace8a9a631313a414654455244454c455445',
};
// Server frames from the original hosted account's first draw on the authenticated Game peer.
const ORIGINAL_FIRST_DRAW = ['000d01', '000e0000000c35312c31392c34392c352c390000001f05',
  '000f0000000236320000000101', '0010'];

function uint(value, width = 4) {
  const bytes = Buffer.alloc(width);
  bytes.writeUIntBE(value, 0, width);
  return bytes;
}

function string(value) {
  const bytes = Buffer.from(value);
  return Buffer.concat([uint(bytes.length), bytes]);
}

function reply(command, ...fields) {
  return Buffer.concat([uint(command, 2), ...fields]);
}

function channelMessage(text, channelId = 0) {
  return reply(5, uint(channelId), string(text));
}

function gameOpeningReplies(ownCardIds, opponentCardIds, multi = false) {
  return [
    reply(7, uint(3), string('房主驗收'), string(String(ownCardIds)), string(String(opponentCardIds)), string('開場'), uint(0)),
    reply(10, Buffer.from([50, 5, 5, 2, Number(multi)])),
  ];
}

function protectedFrame(body) {
  const protectedBody = Buffer.from(body);
  applySessionKey(protectedBody, PLAYER_KEY);
  return Buffer.concat([uint(body.length), protectedBody, Buffer.from([10])]);
}

function authenticatedMatch(t, { channels = CHANNEL_PACKET, offset = 8920 } = {}) {
  const peers = [];
  const requests = [];
  const retained = [];
  const dataReads = [];
  const options = {};
  const location = globalThis.location;
  const webSocket = globalThis.WebSocket;
  globalThis.location = { href: 'http://127.0.0.1:4330/source-login/' };
  globalThis.WebSocket = class WebSocket {
    static OPEN = 1;
    static CLOSING = 2;

    constructor(url) {
      assert.equal(url.origin, 'ws://127.0.0.1:4330');
      this.port = Number(url.pathname.split('/').at(-1));
      assert.ok(PEER_PORTS.includes(this.port) || RAID_TEST_PORTS.includes(this.port));
      this.readyState = 0;
      this.writes = [];
      this.friendQueries = [];
      peers.push(this);
      queueMicrotask(() => {
        if (this.readyState !== 0) return;
        this.readyState = WebSocket.OPEN;
        this.onopen?.();
      });
    }

    receive(...bodies) {
      const bytes = Uint8Array.from(Buffer.concat(bodies.map(protectedFrame)));
      queueMicrotask(() => {
        if (this.readyState === WebSocket.OPEN) this.onmessage({ data: bytes.buffer });
      });
    }

    send(frame) {
      const body = Buffer.from(frame.subarray(2, -1));
      if (this.writes.length) applySessionKey(body, PLAYER_KEY);
      const command = body.readUInt16BE();
      if (command === 0) {
        assert.deepEqual(frame, encodeCommand(0, [PLAYER_ID]));
        this.receive(reply(0, string('7318'), string('are you ok')));
      } else if (command === 1) {
        assert.deepEqual(frame, encodeCommand(1, ['yes, ok.', '7318'], PLAYER_KEY));
        const certificate = reply(1, string('connected'), string('session confirmed'));
        if (this.port === 12016) this.receive(certificate, reply(3, uint(options.channelId ?? 1)));
        else if (this.port === 12100) this.receive(certificate, reply(6));
        else if (this.port === 12010) {
          this.receive(certificate, channelMessage(WELCOME),
            ...(options.earlyChatLines ?? []).map(text => channelMessage(text)));
        }
        else if (this.port !== options.stalledPort) this.receive(certificate);
      } else if (command === 4 && this.port === 12016) {
        assert.equal(body.toString('hex'), '0004');
        const rooms = this.room ?? options.initialRooms?.join(',');
        this.receive(!rooms || options.hideRoomReadback ? Buffer.from(EMPTY_ROOM_PACKET, 'hex')
          : reply(5, deflateSync(string(rooms))));
      } else if (command === 4 && this.port === 12004) {
        assert.deepEqual(frame, encodeCommand(4, [ROOM_ID], PLAYER_KEY));
      } else if (command === 7 && this.port === 12004) {
        assert.deepEqual(frame, encodeCommand(7, [], PLAYER_KEY));
      } else if (command === 7 && this.port === 12016) {
        assert.equal(this.room, undefined);
        const length = body.readUInt16BE(2);
        const name = body.subarray(4, 4 + length).toString('utf-8');
        const [stage, rule, option, level] = body.subarray(4 + length);
        assert.equal(body.length, 8 + length);
        assert.equal(option, 0);
        assert.equal(level, 0);
        this.createBody = body.toString('hex');
        if (options.createError) this.receive(reply(10, uint(options.createError)));
        else {
          this.room = [ROOM_ID, name, stage, rule, PLAYER_ID, '館舍驗收', 1, 1500, 0, 0, 0,
            ...Array(13).fill(-1)].join(',');
          const update = reply(6, string(this.room));
          if (options.dropCreateAck) this.receive(update);
          else if (options.holdCreateUpdate) this.receive(reply(7, string(ROOM_ID)));
          else this.receive(reply(7, string(ROOM_ID)), update);
        }
      } else if (command === 8 && this.port === 12016) {
        assert.equal(body.toString('hex'), '0008000b3064313233323831643933');
        this.joinBody = body.toString('hex');
        if (options.joinError) this.receive(reply(10, uint(options.joinError)));
        else if (!options.joinNoMembership) {
          this.room = FULL_ROOM;
          if (!options.dropJoinUpdate) this.receive(reply(6, string(FULL_ROOM)));
        }
      } else if (command === 5 && this.port === 12016) {
        this.quickBody = body.toString('hex');
        this.receive(options.quickError ? reply(10, uint(options.quickError)) : reply(13));
      } else if (command === 6 && this.port === 12016) {
        assert.equal(body.toString('hex'), '0006');
        this.receive(reply(14));
      } else if (command === 9 && this.port === 12016 && this.quickBody) {
        // Match.exit_room finds no room for a player who only waited, so Ruby stays silent.
        assert.equal(body.toString('hex'), '0009');
      } else if (command === 9 && this.port === 12016) {
        assert.equal(body.toString('hex'), '0009');
        assert.ok(this.room);
        this.room = undefined;
        if (options.dropExitAck) this.receive(reply(9, string(ROOM_ID)));
        else this.receive(reply(9, string(ROOM_ID)), reply(8));
      } else if (command === 10 && this.port === 12016) {
        assert.ok(this.room);
        assert.deepEqual(frame, encodeCommand(10, [ROOM_ID], PLAYER_KEY));
        this.room = undefined;
        this.receive(reply(9, string(ROOM_ID)), reply(8));
      } else if (command === 15 && this.port === 12016) {
        assert.equal(body.length, 23);
        assert.equal(body.readUInt16BE(2), 11);
        const id = body.subarray(4, 15).toString('utf-8');
        this.friendQueries.push([id, body.readUInt32BE(15), body.readUInt32BE(19)]);
        if (!options.holdFriends) this.receive(reply(21, string(id), Buffer.from([0, 0])));
      } else if (command === 4 && this.port === 12080) {
        assert.deepEqual(frame, encodeCommand(4, [OTHER_ROOM_ID], PLAYER_KEY));
        this.receive(
          reply(8, uint(4), string('來賓驗收'), string('21'), string('1'), string('開場'), uint(0),
            Buffer.from([1]), string('0'), string('0')),
          reply(11, Buffer.from([50, 5, 5, 2, 0])),
        );
      } else if (command === 5 && this.port === 12080) {
        assert.deepEqual(frame, encodeCommand(5, [], PLAYER_KEY));
      } else if (command === 9 && this.port === 12010) {
        const channelId = body.readUInt32BE(2);
        assert.deepEqual(frame, encodeCommand(9, [channelId], PLAYER_KEY));
        assert.ok(channelId === 0 || options.chatChannelReply);
        if (options.chatChannelReply) this.receive(channelMessage(options.chatChannelReply, channelId));
      } else if (command === 10 && this.port === 12010) {
        assert.deepEqual(frame, encodeCommand(10, [0], PLAYER_KEY));
      } else if (command === 11 && this.port === 12010) {
        assert.deepEqual(frame, encodeCommand(11, [OTHER_ROOM_ID], PLAYER_KEY));
      } else if (command === 12 && this.port === 12010) {
        assert.deepEqual(frame, encodeCommand(12, [], PLAYER_KEY));
      } else assert.fail(`Unexpected Match ${this.port} command ${command}`);
      this.writes.push(command);
    }

    close(code) {
      this.readyState = WebSocket.CLOSING;
      queueMicrotask(() => {
        this.readyState = 3;
        this.onclose?.({ code, wasClean: true });
      });
    }
  };
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, '/api/match-channel-config');
    requests.push(url);
    return offset === null ? new Response(null, { status: 404 }) : Response.json({ serverOffset: offset });
  });
  const retainedSocket = (port) => ({
    assertOpen() {},
    closed: new Promise(() => {}),
    async close() { retained.push(port); },
  });
  let receiveLobbyAvatar;
  const lobby = {
    ...retainedSocket(12002),
    send(command, fields) {
      assert.deepEqual([command, fields], [29, [11]]);
      assert.ok(options.deleteBlockReply);
      queueMicrotask(() => observeLobbyAvatar(readReply(Buffer.from(options.deleteBlockReply, 'hex')), receiveLobbyAvatar));
    },
  };
  const data = {
    ...retainedSocket(12003),
    observe(commands, receive) {
      assert.equal(commands.length, 1);
      assert.ok(commands[0] === 9 || (commands[0] === 12 && options.blockPage));
      this.observedCommand = commands[0];
      this.receive = receive;
      return () => { this.receive = undefined; };
    },
    send(command, fields) {
      dataReads.push(command);
      if (command === 8) {
        const page = options.blockPage;
        assert.deepEqual(fields, [2, page?.offset ?? 0, 10]);
        assert.ok(page);
        assert.equal(this.observedCommand, 12);
        queueMicrotask(() => this.receive?.(readReply(Buffer.from(page.reply, 'hex'))));
        return;
      }
      const { id, name } = options.blockPage?.avatar ?? { id: 3, name: '房主驗收' };
      assert.equal(this.observedCommand, 9);
      assert.deepEqual([command, fields], [5, [id]]);
      const profile = options.blockPage?.avatar?.reply;
      const respond = () => this.receive?.(readReply(profile ? Buffer.from(profile, 'hex')
        : reply(9, uint(id), string(name), uint(3), string('1,5,10,15'), uint(1515))));
      if (options.holdAvatarRead) options.respondAvatar = respond;
      else queueMicrotask(respond);
    },
    async ask(command, fields, expected, { onSend }) {
      assert.deepEqual([command, fields, expected], [12, [], [14]]);
      onSend();
      dataReads.push(command);
      return readReply(Buffer.from(channels, 'hex'));
    },
  };
  const session = activeSession(retainedSocket(12001), [
    { port: 12002, socket: lobby, verified: true },
    { port: 12003, socket: data, verified: true },
    { port: 12020, socket: retainedSocket(12020), verified: true },
  ], PLAYER_ID, PLAYER_KEY.slice(),
  { avatar: { id: 2, name: '館舍驗收', equippedPartIds: [4, 8, 9, 20] } }, listener => { receiveLobbyAvatar = listener; }, true, [], createAchievementRecords());
  t.after(async () => {
    await session.close();
    globalThis.location = location;
    globalThis.WebSocket = webSocket;
  });
  return { session, peers, retained, requests, dataReads, options };
}

test('actual Match startup framing, separate Chat Back and exact four-peer reentry', async (t) => {
  const { session, peers, retained, requests, dataReads } = authenticatedMatch(t);
  const channels = await session.readMatchChannels();
  assert.deepEqual(channels, [{
    id: 1, name: '測試自由頻道', caption: '隔離頻道驗收', rule: 0, max: 2000, state: 0, count: 0,
    penaltyType: 0, costLimitMin: 0, costLimitMax: 0, watchMode: 0, available: true,
  }]);
  assert.equal(requests.length, 1);
  assert.deepEqual(dataReads, [12]);
  const first = await session.enterMatchChannel(channels[0].id);
  assert.deepEqual(first.rooms, []);
  assert.deepEqual(first.chat, { channelId: 0, message: WELCOME });
  assert.deepEqual(peers.map(({ port }) => port), PEER_PORTS);
  assert.deepEqual(peers[0].writes, [0, 1, 4]);
  await session.leaveMatchChannel({ returnToSelector: true });
  assert.equal(await first.closed, 'closed');
  assert.deepEqual(peers[2].writes, [0, 1, 9]);
  assert.ok(peers.every(({ readyState }) => readyState === 3));
  const second = await session.enterMatchChannel(channels[0].id);
  assert.deepEqual(second.rooms, []);
  assert.deepEqual(peers.slice(4).map(({ port }) => port), PEER_PORTS);
  await session.leaveMatchChannel();
  assert.equal(await second.closed, 'closed');
  assert.deepEqual(peers[6].writes, [0, 1]);
  assert.deepEqual(retained, []);
  assert.equal(session.initialData.avatar.id, 2);
});

test('Match marks only attributable system greetings and retains the original text', async (t) => {
  const { session, peers, options } = authenticatedMatch(t);
  const channels = await session.readMatchChannels();
  options.earlyChatLines = [WELCOME];
  const opened = await session.enterMatchChannel(channels[0].id);
  assert.equal(opened.chat.message, WELCOME);
  assert.deepEqual(session.readMatchChannelChatEntries?.(), [
    { text: WELCOME, welcome: true }, { text: WELCOME, welcome: false },
  ]);

  const welcomeB = WELCOME.replace('チャンネルA', 'チャンネルB');
  const welcomeC = WELCOME.replace('チャンネルA', 'チャンネルC');
  options.chatChannelReply = welcomeB;
  assert.equal(opened.selectChatChannel(1), true);
  await tick();
  const chat = peers[2];
  chat.receive(channelMessage(welcomeB), channelMessage(welcomeC, 1));
  await tick();

  options.chatChannelReply = welcomeC;
  assert.equal(opened.selectChatChannel(2), true);
  await tick();
  options.chatChannelReply = WELCOME;
  assert.equal(opened.selectChatChannel(0), true);
  await tick();
  assert.deepEqual(session.readMatchChannelChatEntries(), [
    { text: WELCOME, welcome: true }, { text: WELCOME, welcome: false },
    { text: welcomeB, welcome: true }, { text: welcomeB, welcome: false },
    { text: welcomeC, welcome: false }, { text: welcomeC, welcome: true },
    { text: WELCOME, welcome: false },
  ]);
  assert.equal(session.readMatchChannelChatLog(),
    [WELCOME, WELCOME, welcomeB, welcomeB, welcomeC, welcomeC, WELCOME].join('\n'));
  const entries = session.readMatchChannelChatEntries();
  assert.ok(Object.isFrozen(entries) && entries.every(Object.isFrozen));

  await session.leaveMatchChannel();
  assert.deepEqual(session.readMatchChannelChatEntries(), entries);
  await session.close();
  assert.equal(session.readMatchChannelChatLog(), '');
  assert.deepEqual(session.readMatchChannelChatEntries(), []);
});

test('Match channel history survives peer and MatchView reentry within one authenticated session', async (t) => {
  const { session, peers, options } = authenticatedMatch(t);
  assert.equal(session.readMatchChannelChatLog(), '');
  const channels = await session.readMatchChannels();
  options.earlyChatLines = ['早到:同一批收到'];
  const entry = await session.enterMatchChannel(channels[0].id);
  const initial = [WELCOME, '早到:同一批收到'];
  assert.equal(entry.chat.message, WELCOME);
  assert.equal(session.readMatchChannelChatLog(), initial.join('\n'));

  peers[2].receive(channelMessage('綁定前:不跳過'));
  await tick();
  const received = [];
  entry.subscribeChat(message => received.push(message.text));
  options.chatChannelReply = '頻道B:歡迎';
  assert.equal(entry.selectChatChannel(1), true);
  await tick();
  assert.deepEqual(received, ['頻道B:歡迎']);
  const history = [...initial, '綁定前:不跳過', '頻道B:歡迎'];
  assert.equal(session.readMatchChannelChatLog(), history.join('\n'));

  delete options.chatChannelReply;
  delete options.earlyChatLines;
  await session.leaveMatchChannel({ returnToSelector: true });
  assert.equal(session.readMatchChannelChatLog(), history.join('\n'));
  await session.enterMatchChannel(channels[0].id);
  await session.leaveMatchChannel();
  assert.equal(session.readMatchChannelChatLog(), [...history, WELCOME].join('\n'));
  await session.enterMatchChannel(channels[0].id);
  assert.equal(session.readMatchChannelChatLog(), [...history, WELCOME, WELCOME].join('\n'));
  await session.close();
  assert.equal(session.readMatchChannelChatLog(), '');
});

test('Match chat retains 999 message entries including embedded newlines', async (t) => {
  const { session, peers } = authenticatedMatch(t);
  await session.readMatchChannels();
  await session.enterMatchChannel(1);
  const messages = Array.from({ length: 1000 }, (_, index) => `玩家:${index}`);
  messages[999] += '\n末尾';
  peers[2].receive(...messages.map(text => channelMessage(text)));
  await tick();
  assert.equal(session.readMatchChannelChatLog(), messages.slice(1).join('\n'));
});

test('Watch clears Match channel history on entry and retains the new welcome on return', async (t) => {
  const channel = inflateSync(Buffer.from(CHANNEL_PACKET, 'hex').subarray(2));
  channel[channel.length - 1] = '1'.charCodeAt(); // The final Data channel field enables watching.
  const channels = Buffer.concat([uint(14, 2), deflateSync(channel)]).toString('hex');
  const { session, peers, options } = authenticatedMatch(t, { channels });
  const guest = [4, '來賓驗收', ...CURRENT_PLAYER.slice(2)];
  options.initialRooms = [[OTHER_ROOM_ID, 'Room Alpha', 1, 0, ...OTHER_HOST, ...guest].join(',')];
  await session.readMatchChannels();
  const entry = await session.enterMatchChannel(1);
  const { play } = await session.watchMatchRoom(OTHER_ROOM_ID);
  const messages = [];
  entry.subscribeChat(message => messages.push(message.kind));
  assert.equal(session.readMatchChannelChatLog(), WELCOME);
  assert.equal(play.chat.enter(), true);
  assert.equal(session.readMatchChannelChatLog(), '');
  assert.deepEqual(messages, []);
  peers[2].receive(channelMessage('旁人:觀戰中的頻道行'));
  await tick();
  assert.equal(session.readMatchChannelChatLog(), '旁人:觀戰中的頻道行');
  options.chatChannelReply = '館舍驗收:觀戰返回';
  assert.equal(play.chat.leave(), true);
  session.finishMatchWatch();
  await tick();
  assert.equal(session.readMatchChannelChatLog(), '館舍驗收:觀戰返回');
  assert.deepEqual(messages, ['channel', 'clear', 'channel']);
  assert.deepEqual(peers[2].writes, [0, 1, 10, 11, 12, 9]);
});

test('Raid chat hides a stock inbound block in map and duel without opening friend profile access', async (t) => {
  const { session, peers, dataReads, options } = authenticatedMatch(t);
  let raid = await session.enterRaid();
  assert.deepEqual(raid.readChatBlockAvatarIds(), []);
  await assert.rejects(raid.readChatBlockName(11), { kind: 'friend-data-unavailable' });
  assert.deepEqual(dataReads, [], 'Raid does not read unopened block pages or arbitrary avatar profiles.');
  await raid.leave();

  options.blockPage = {
    // Original Ruby Data SC12 status 4 with zero owned blocks and the corresponding SC9.
    reply: '000c00000002313100000002313100000001340000001166697273746169646669787475726531310000000200000000000000000000000000000000',
    avatar: { id: 11, reply: '00090000000b0000000ee680a5e69591e6b8ace8a9a631310000000a00000000000005dc' },
  };
  await session.readLobbyFriendPage(2, 0);
  await assert.rejects(session.readLobbyFriendAvatar(11), { kind: 'friend-data-unavailable' });
  raid = await session.enterRaid();
  assert.deepEqual(raid.readChatBlockAvatarIds(), [11]);
  options.holdAvatarRead = true;

  const blocked = new Set();
  const duelChat = [];
  const namesReady = raid.readChatBlockName(11).then(name => blocked.add(name));
  const map = createProfoundLogs({
    isBlocked: name => blocked.has(name),
    onComment: (_id, text) => duelChat.push(text),
  });
  map.select(71);
  raid.subscribe(({ kind, update }) => {
    if (kind === 'comments') map.receive(update, show => { void namesReady.then(show); });
  });
  // Actual zlib RaidChat SC4 read on the stock packet trace, starting with a blocked author.
  peers.findLast(peer => peer.port === 12090).receive(Buffer.from('0004789c63606070676060307dd6b0f4d9d489cf76ac79b17299a1a15590a3a78ba79f937fa89f8b0e8a941158cad9df2f24c8df07a89109006af51984', 'hex'));

  const deadline = performance.now() + 1000;
  while (map.lastId() === 0 && performance.now() < deadline) await tick();
  assert.equal(map.lastId(), 2, 'Use the wire cursor immediately, even when display waits for Data SC9.');
  assert.deepEqual(map.lines(PROFOUND_LOG.chat), []);
  assert.deepEqual(duelChat, []);
  assert.deepEqual(dataReads, [8, 5]);
  options.respondAvatar();
  await namesReady;
  await tick();
  const visible = [{ text: '急救測試12:RAIDCONTROL', comment: true }];
  assert.deepEqual(map.lines(PROFOUND_LOG.chat), visible);
  assert.deepEqual(map.lines(PROFOUND_LOG.all), visible);
  assert.deepEqual(duelChat, ['急救測試12:RAIDCONTROL']);
  assert.deepEqual([...blocked], ['急救測試11']);

  await assert.rejects(session.readLobbyFriendAvatar(11), { kind: 'friend-data-unavailable' });
  await assert.rejects(raid.readChatBlockName(12), { kind: 'friend-data-unavailable' });
  await raid.leave();
  assert.deepEqual(raid.readChatBlockAvatarIds(), []);
  await assert.rejects(raid.readChatBlockName(11), { kind: 'cancelled' });

  // An already authorized name survives returning to the same scene but never widens ordinary friend access.
  const reentry = await session.enterRaid();
  assert.equal(await reentry.readChatBlockName(11), '急救測試11');
  assert.deepEqual(dataReads, [8, 5]);
  await reentry.leave();
});

test('Match chat uses an incoming block name without exposing its friend profile', async (t) => {
  const { session, peers, dataReads, options } = authenticatedMatch(t);
  options.blockPage = {
    // Stock Ruby Data SC12: avatar 10 blocked the viewer, who owns zero blocks.
    reply: '000c00000002313000000002313000000001340000001166697273746169646669787475726531300000000200000000000000000000000000000000',
    avatar: { id: 10, name: '封鎖驗收' },
  };
  await session.readMatchChannels();
  const entry = await session.enterMatchChannel(1);
  const blockList = await session.readLobbyFriendPage(2, 0);
  assert.equal(blockList.blockCount, 0);
  assert.deepEqual(blockList.rows, [{ playerId: 10, avatarId: 10, status: 4 }]);

  await assert.rejects(session.readLobbyFriendAvatar(10), { kind: 'friend-data-unavailable' });
  await assert.rejects(entry.readChatBlockName(11), { kind: 'friend-data-unavailable' });
  assert.deepEqual(dataReads, [12, 8]);
  const blockName = await entry.readChatBlockName(10);
  assert.equal(blockName, '封鎖驗收');
  await assert.rejects(session.readLobbyFriendAvatar(10), { kind: 'friend-data-unavailable' });
  assert.deepEqual(dataReads, [12, 8, 5]);

  entry.setChatBlockNames([[10, blockName]]);
  const received = [];
  entry.subscribeChat(message => received.push(message));
  peers[2].receive(
    reply(5, uint(0), string('封鎖驗收:頻道行')),
    reply(4, uint(10), string('封鎖驗收:對戰行')),
    reply(6, uint(0), string('封鎖驗收:觀戰行')),
    reply(5, uint(0), string('其他玩家:頻道行')),
    reply(3, string('封鎖驗收:全體行'), uint(0)),
  );
  await tick();
  assert.deepEqual(received.map(({ kind, text }) => [kind, text]), [
    ['channel', '其他玩家:頻道行'], ['all', '封鎖驗收:全體行'],
  ]);

  await session.leaveMatchChannel();
  assert.equal(await entry.closed, 'closed');
  await assert.rejects(entry.readChatBlockName(10), { kind: 'cancelled' });
  options.earlyChatLines = ['封鎖驗收:重新連線時的頻道行', '其他玩家:綁定前的頻道行'];
  await session.enterMatchChannel(1);
  assert.equal(session.readMatchChannelChatLog(),
    [WELCOME, '其他玩家:頻道行', WELCOME, '其他玩家:綁定前的頻道行'].join('\n'));
  assert.deepEqual(dataReads, [12, 8, 5]);
});

test('Match chat uses only visited block pages and forgets an acknowledged local unblock', async (t) => {
  const { session, peers, dataReads, options } = authenticatedMatch(t);
  const stock = ORIGINAL_CHAT_BLOCK_PAGES;
  options.blockPage = { reply: stock.firstPage };
  await session.readMatchChannels();
  let entry = await session.enterMatchChannel(1);
  const firstPage = await session.readLobbyFriendPage(2, 0);
  assert.equal(firstPage.blockCount, 10);
  assert.deepEqual(entry.readChatBlockAvatarIds(), [100, 101, 102, 103, 104, 105, 106, 107, 108, 14]);
  await assert.rejects(entry.readChatBlockName(11), { kind: 'friend-data-unavailable' });
  assert.deepEqual(dataReads, [12, 8]);
  const received = [];
  entry.subscribeChat(({ text }) => received.push(text));
  peers[2].receive(Buffer.from(stock.unreadChat, 'hex'));
  await tick();
  assert.deepEqual(received, ['急救測試11:UNREADPAGE']);

  const profile = { id: 11, reply: stock.resolvedProfile };
  options.blockPage = { offset: 10, reply: stock.secondPage, avatar: profile };
  const secondPage = await session.readLobbyFriendPage(2, 10, { friendView: true });
  const [link] = secondPage.rows;
  assert.deepEqual(link, { playerId: 11, avatarId: 11, status: 3 });
  assert.equal((await session.readLobbyFriendAvatar(11)).name, '急救測試11');
  await session.leaveMatchChannel();
  entry = await session.enterMatchChannel(1);
  await session.readLobbyFriendPage(2, 0);
  assert.ok(entry.readChatBlockAvatarIds().includes(11));
  entry.setChatBlockNames([[11, await entry.readChatBlockName(11)]]);
  entry.subscribeChat(({ text }) => received.push(text));
  peers[6].receive(Buffer.from(stock.readChat, 'hex'));
  await tick();
  assert.deepEqual(received, ['急救測試11:UNREADPAGE']);
  assert.deepEqual(dataReads, [12, 8, 8, 5]);

  // A changed page alone must not erase a learned name or reauthorize the general profile.
  options.blockPage = { offset: 10, reply: stock.secondPageAfterDelete };
  await session.readLobbyFriendPage(2, 10, { refresh: true });
  await assert.rejects(session.readLobbyFriendAvatar(11), { kind: 'friend-data-unavailable' });
  assert.equal(await entry.readChatBlockName(11), '急救測試11');
  assert.deepEqual(dataReads, [12, 8, 8, 5, 8]);

  options.blockPage = { offset: 10, reply: stock.secondPage, avatar: profile };
  const restoredPage = await session.readLobbyFriendPage(2, 10, { refresh: true });
  options.deleteBlockReply = stock.localDelete;
  assert.equal((await session.changeLobbyFriend('remove', restoredPage.rows[0])).avatarId, 11);
  assert.ok(!entry.readChatBlockAvatarIds().includes(11));
  await assert.rejects(entry.readChatBlockName(11), { kind: 'friend-data-unavailable' });
  peers[6].receive(Buffer.from(stock.afterDeleteChat, 'hex'));
  await tick();
  assert.deepEqual(received, ['急救測試11:UNREADPAGE', '急救測試11:AFTERDELETE']);
  assert.deepEqual(dataReads, [12, 8, 8, 5, 8, 8]);
});

test('empty and unallowlisted Data channels do not open any Match socket', async (t) => {
  await t.test('default Ruby empty SC14 uses no configuration fetch', async (t) => {
    const channels = reply(14, deflateSync(Buffer.alloc(19 * 4))).toString('hex');
    const { session, peers, requests, dataReads } = authenticatedMatch(t, { channels });
    assert.deepEqual(await session.readMatchChannels(), []);
    assert.deepEqual(dataReads, [12]);
    assert.deepEqual(requests, []);
    await assert.rejects(session.enterMatchChannel(1), { kind: 'match-unavailable' });
    assert.deepEqual(peers, []);
  });
  await t.test('a valid SC14 with another actual offset is display-only', async (t) => {
    const { session, peers } = authenticatedMatch(t, { offset: 1 });
    assert.equal((await session.readMatchChannels())[0].available, false);
    await assert.rejects(session.enterMatchChannel(1), { kind: 'match-unavailable' });
    assert.deepEqual(peers, []);
  });
});

test('partial entry failures and unexpected peer loss release the four channels', async (t) => {
  const { session, peers, retained, options } = authenticatedMatch(t);
  await session.readMatchChannels();
  options.channelId = 2;
  await assert.rejects(session.enterMatchChannel(1), { kind: 'protocol' });
  assert.ok(peers.every(({ readyState }) => readyState === 3));
  assert.deepEqual(peers[0].writes, [0, 1]);
  delete options.channelId;
  options.stalledPort = 12080;
  const controller = new AbortController();
  const entering = session.enterMatchChannel(1, { signal: controller.signal });
  const cancelled = assert.rejects(entering, { kind: 'cancelled' });
  await tick();
  controller.abort();
  await cancelled;
  assert.ok(peers.every(({ readyState }) => readyState === 3));
  delete options.stalledPort;
  const entry = await session.enterMatchChannel(1);
  peers.at(-1).close(1000);
  assert.equal(await entry.closed, 'network');
  assert.ok(peers.every(({ readyState }) => readyState === 3));
  assert.deepEqual(retained, []);
});

test('host Create waits for the exact SC6 row and Cancel for matching delete and empty acknowledgement', async (t) => {
  const { session, peers, retained, options } = authenticatedMatch(t);
  await session.readMatchChannels();
  const entry = await session.enterMatchChannel(1);
  const results = [];
  const observed = [];
  const stop = entry.subscribeRooms((rooms) => observed.push(rooms));
  const match = peers[0];
  options.holdCreateUpdate = true;
  const create = session.createMatchRoom({ name: '房間驗收', stage: 3, rule: 0 }).then(room => {
    results.push(room);
    return room;
  });
  await tick();
  assert.deepEqual(results, []);
  assert.deepEqual(entry.readRooms(), []);
  assert.equal(match.createBody, '0007000ce688bfe99693e9a997e694b603000000');
  await assert.rejects(session.createMatchRoom({ name: '重複', stage: 3, rule: 0 }), { kind: 'busy' });
  match.receive(reply(6, string(match.room)));
  const room = await create;
  assert.equal(room.id, ROOM_ID);
  assert.deepEqual(room.players[0].cardIds, [-1, -1, -1]);
  assert.equal(room.players[1], null);
  assert.deepEqual(entry.readRooms()[0].friendFlags, [false, false]);
  assert.deepEqual(await session.readMatchRoomAvatar(2), { avatarId: 2, name: '館舍驗收', level: 1, bp: 1500,
    equippedPartIds: [4, 8, 9, 20] });
  options.dropExitAck = true;
  const cancel = session.cancelMatchRoom().then(removed => {
    results.push(removed);
    return removed;
  });
  await tick();
  assert.deepEqual(entry.readRooms(), []);
  assert.equal(results.length, 1);
  match.receive(reply(8));
  assert.equal((await cancel).id, ROOM_ID);
  stop();
  assert.deepEqual(observed, [[room], [{ ...room, friendFlags: [false, false] }], []]);
  assert.deepEqual(match.writes, [0, 1, 4, 7, 15, 9]);
  assert.ok(peers.every(peer => peer.readyState === 1));
  assert.deepEqual(retained, []);
});

test('room refusals and lost acknowledgements permit a same-peer authoritative readback', async (t) => {
  const { session, peers, options, retained } = authenticatedMatch(t);
  await session.readMatchChannels();
  const entry = await session.enterMatchChannel(1);
  const match = peers[0];
  const draft = { name: '', stage: 0, rule: 0 };
  options.createError = 1;
  await assert.rejects(session.createMatchRoom(draft), { kind: 'match-room-rejected', code: 1 });
  assert.deepEqual(entry.readRooms(), []);
  assert.ok(peers.every(peer => peer.readyState === 1));
  await assert.rejects(session.createMatchRoom({ ...draft, name: 'comma,excluded' }), { kind: 'match-room-unavailable' });
  delete options.createError;

  t.mock.timers.enable({ apis: ['setTimeout'] });
  options.dropCreateAck = true;
  const create = session.createMatchRoom(draft);
  await tick();
  assert.deepEqual(match.writes, [0, 1, 4, 7, 7, 15]);
  t.mock.timers.tick(8000);
  const room = await create;
  assert.equal(room.name, '');
  assert.deepEqual(match.writes, [0, 1, 4, 7, 7, 15, 4]);

  options.dropExitAck = true;
  const cancel = session.cancelMatchRoom();
  await tick();
  t.mock.timers.tick(8000);
  assert.equal((await cancel).id, ROOM_ID);
  assert.deepEqual(entry.readRooms(), []);
  assert.deepEqual(match.writes, [0, 1, 4, 7, 7, 15, 4, 9, 4]);
  assert.deepEqual(retained, []);
});

test('interrupting a dispatched create closes Match, and a later full room delivers only the matching host SC11', async (t) => {
  const { session, peers, options, retained } = authenticatedMatch(t);
  await session.readMatchChannels();
  const entry = await session.enterMatchChannel(1);
  options.dropCreateAck = true;
  const draft = { name: '房間驗收', stage: 3, rule: 0 };
  const controller = new AbortController();
  const create = assert.rejects(session.createMatchRoom(draft, { signal: controller.signal }), { kind: 'cancelled' });
  await tick();
  controller.abort();
  await create;
  assert.equal(await entry.closed, 'closed');
  assert.deepEqual(peers[0].writes, [0, 1, 4, 7, 15]);
  assert.equal(await entry.duel, null);
  assert.equal(await entry.gameOpening, null);
  assert.ok(peers.every(peer => peer.readyState === 3));
  assert.deepEqual(retained, []);

  delete options.dropCreateAck;
  const reentered = await session.enterMatchChannel(1);
  const created = await session.createMatchRoom(draft);
  const updates = [];
  void reentered.duel.then(duel => updates.push(duel));
  const full = [created.id, created.name, created.stage, created.rule, ...CURRENT_PLAYER, ...OTHER_HOST].join(',');
  peers[4].receive(reply(6, string(full)), reply(11, string(OTHER_ROOM_ID)));
  await tick();
  assert.deepEqual(updates, []);
  assert.deepEqual(peers[5].writes, [0, 1]);
  peers[4].receive(reply(11, string(ROOM_ID)));
  const started = await reentered.duel;
  assert.equal(started.role, 'host');
  assert.equal(started.room.players[1].id, 3);
  peers[4].receive(reply(11, string(ROOM_ID)));
  peers[5].receive(...gameOpeningReplies(1, 21));
  const receipt = await reentered.gameOpening;
  assert.equal(receipt.room.id, ROOM_ID);
  assert.equal(receipt.role, 'host');
  assert.deepEqual(receipt.opening.playerCardIds, [1]);
  assert.equal(receipt.play.snapshot.phase, 'encounter');
  assert.ok(peers.slice(4).every(peer => peer.readyState === 1));
  assert.deepEqual(peers[4].writes, [0, 1, 4, 7, 15, 15]);
  assert.deepEqual(peers[5].writes, [0, 1, 4]);
  assert.deepEqual(retained, []);
});

test('an unresolved create closes the four room peers after one readback and one write', async (t) => {
  const { session, peers, options, retained } = authenticatedMatch(t);
  await session.readMatchChannels();
  const entry = await session.enterMatchChannel(1);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  options.dropCreateAck = true;
  options.hideRoomReadback = true;
  const pending = session.createMatchRoom({ name: '房間驗收', stage: 3, rule: 0 });
  const uncertain = assert.rejects(pending, { kind: 'match-room-uncertain' });
  await tick();
  t.mock.timers.tick(8000);
  await uncertain;
  assert.equal(await entry.closed, 'network');
  assert.deepEqual(peers[0].writes, [0, 1, 4, 7, 15, 4]);
  assert.ok(peers.every(peer => peer.readyState === 3));
  assert.deepEqual(retained, []);
});

test('guest browses and joins the exact broadcast room with one CS8 and no Game start write', async (t) => {
  const { session, peers, options, dataReads, retained } = authenticatedMatch(t);
  options.holdFriends = true;
  options.joinNoMembership = true;
  options.initialRooms = [OPEN_ROOM];
  await session.readMatchChannels();
  const entry = await session.enterMatchChannel(1);
  const match = peers[0];
  assert.deepEqual(match.friendQueries, [[OTHER_ROOM_ID, 3, 0]]);
  const initial = entry.readRooms()[0];
  assert.equal(initial.id, OTHER_ROOM_ID);
  assert.equal(initial.players[0].id, 3);
  assert.equal(initial.players[1], null);
  assert.deepEqual(await session.readMatchRoomAvatar(3), { avatarId: 3, name: '房主驗收',
    level: 3, equippedPartIds: [1, 5, 10, 15], bp: 1515 });
  await session.readMatchRoomAvatar(3);
  await assert.rejects(session.readMatchRoomAvatar(99), { kind: 'match-room-unavailable' });
  assert.deepEqual(dataReads, [12, 5]);

  const take = [];
  const joined = session.joinMatchRoom(OTHER_ROOM_ID).then(value => {
    take.push(value);
    return value;
  });
  await tick();
  assert.deepEqual(take, []);
  assert.equal(match.joinBody, '0008000b3064313233323831643933');
  await assert.rejects(session.joinMatchRoom(OTHER_ROOM_ID), { kind: 'busy' });
  match.receive(reply(6, string(FULL_ROOM.replace(OTHER_ROOM_ID, ROOM_ID))));
  await tick();
  assert.deepEqual(take, []);
  match.receive(reply(6, string(FULL_ROOM.replace(',2,館舍驗收,', ',4,其他玩家,'))));
  await tick();
  assert.deepEqual(take, []);

  const openings = [];
  void entry.gameOpening.then(value => openings.push(value));
  peers[1].receive(...gameOpeningReplies(1, 21));
  await tick();
  assert.deepEqual(openings, []);
  match.receive(reply(6, string(FULL_ROOM)));
  const full = await joined;
  assert.deepEqual(await entry.duel, { room: full, role: 'guest' });
  const receipt = await entry.gameOpening;
  assert.equal(receipt.role, 'guest');
  assert.equal(receipt.room, full);
  assert.deepEqual(receipt.opening.opponentCardIds, [21]);
  assert.equal(receipt.play.snapshot.encounterKey, OTHER_ROOM_ID);
  assert.deepEqual(full.players.map(player => [player.id, player.cardIds[0]]), [[3, 21], [2, 1]]);
  assert.deepEqual(match.friendQueries, [[OTHER_ROOM_ID, 3, 0], [ROOM_ID, 3, 2],
    [OTHER_ROOM_ID, 3, 4], [OTHER_ROOM_ID, 3, 2]]);
  match.receive(reply(21, string(OTHER_ROOM_ID), Buffer.from([1, 0])),
    reply(21, string(OTHER_ROOM_ID), Buffer.from([0, 1])));
  await tick();
  assert.equal(entry.readRooms().find(({ id }) => id === OTHER_ROOM_ID).friendFlags, undefined);
  match.receive(reply(21, string(OTHER_ROOM_ID), Buffer.from([1, 0])));
  await tick();
  assert.deepEqual(entry.readRooms().find(({ id }) => id === OTHER_ROOM_ID).friendFlags, [true, false]);
  assert.deepEqual(match.writes.filter(command => command === 8 || command === 9), [8]);
  assert.deepEqual(peers[1].writes, [0, 1]);
  assert.deepEqual(retained, []);
});

test('guest refusal permits another join without ending the Match peers; missing SC6 uses one readback', async (t) => {
  const { session, peers, options } = authenticatedMatch(t);
  options.initialRooms = [OPEN_ROOM];
  await session.readMatchChannels();
  const entry = await session.enterMatchChannel(1);
  options.joinError = 50;
  await assert.rejects(session.joinMatchRoom(OTHER_ROOM_ID), { kind: 'match-room-rejected', code: 50 });
  assert.ok(peers.every(({ readyState }) => readyState === 1));
  delete options.joinError;
  options.dropJoinUpdate = true;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const joining = session.joinMatchRoom(OTHER_ROOM_ID);
  await tick();
  t.mock.timers.tick(8000);
  assert.equal((await joining).players[1].id, 2);
  assert.equal((await entry.duel).role, 'guest');
  assert.deepEqual(peers[0].writes, [0, 1, 4, 15, 8, 8, 4, 15]);
});

test('leaving a row while an avatar read is in flight discards that portrait', async (t) => {
  const { session, peers, options } = authenticatedMatch(t);
  options.initialRooms = [OPEN_ROOM];
  options.holdAvatarRead = true;
  await session.readMatchChannels();
  const entry = await session.enterMatchChannel(1);
  const reading = assert.rejects(session.readMatchRoomAvatar(3), { kind: 'match-room-unavailable' });
  const match = peers[0];
  match.receive(reply(9, string(OTHER_ROOM_ID)));
  await tick();
  assert.deepEqual(entry.readRooms(), []);
  options.respondAvatar();
  await reading;
  await assert.rejects(session.joinMatchRoom(OTHER_ROOM_ID), { kind: 'match-room-unavailable' });
  assert.deepEqual(match.writes, [0, 1, 4, 15]);
});

test('Game opponent logout deletes the host’s own room once and rejects the opening', async (t) => {
  const { session, peers, retained } = authenticatedMatch(t);
  await session.readMatchChannels();
  const entry = await session.enterMatchChannel(1);
  const created = await session.createMatchRoom({ name: '房間驗收', stage: 1, rule: 0 });
  const full = [created.id, created.name, created.stage, created.rule, ...CURRENT_PLAYER, ...OTHER_HOST].join(',');
  peers[0].receive(reply(6, string(full)), reply(11, string(ROOM_ID)));
  await entry.duel;
  const failed = assert.rejects(entry.gameOpening, { kind: 'match-duel-rejected', code: 55 });
  peers[1].receive(reply(4, uint(55)), reply(4, uint(55)));
  await failed;
  await tick();
  assert.deepEqual(entry.readRooms(), []);
  assert.deepEqual(peers[0].writes, [0, 1, 4, 7, 15, 15, 10]);
  assert.deepEqual(peers[1].writes, [0, 1, 4]);
  assert.ok(peers.every(({ readyState }) => readyState === 1));
  assert.deepEqual(retained, []);
});

test('verified normal duel attaches play to the authenticated Game peer and waits for the view ready', async (t) => {
  const { session, peers, retained } = authenticatedMatch(t);
  await session.readMatchChannels();
  const entry = await session.enterMatchChannel(1);
  const created = await session.createMatchRoom({ name: '房間驗收', stage: 1, rule: 0 });
  const own = [...CURRENT_PLAYER.slice(0, 7), 21, -1, -1];
  const foe = [...OTHER_HOST.slice(0, 7), 1, -1, -1];
  const full = [created.id, created.name, created.stage, created.rule, ...own, ...foe].join(',');
  const [match, game] = peers;
  match.receive(reply(6, string(full)), reply(11, string(ROOM_ID)));
  await entry.duel;
  game.receive(...gameOpeningReplies(21, 1));
  const { opening, play } = await entry.gameOpening;
  assert.equal(Object.isFrozen(play), true);
  assert.equal(play.snapshot.phase, 'encounter');
  assert.deepEqual(opening.playerCardIds, [21]);
  assert.deepEqual(game.writes, [0, 1, 4]);
  const snapshots = [];
  play.subscribe(snapshot => snapshots.push(snapshot));
  const ready = play.ready({ encounterKey: ROOM_ID });
  await assert.rejects(play.ready(), { kind: 'busy' });
  assert.deepEqual(game.writes, [0, 1, 4, 7]);
  game.receive(...ORIGINAL_FIRST_DRAW.map(hex => Buffer.from(hex, 'hex')));
  const first = await ready;
  assert.equal(first.turn, 1);
  assert.equal(first.phase, 'move');
  assert.deepEqual(first.hand.map(({ id }) => id), [51, 19, 49, 5, 9, 62]);
  assert.equal(first.opponentHandCount, 6);
  assert.equal(first.result, null);
  assert.equal(snapshots.at(-1), first);
  await session.leaveMatchChannel();
  assert.equal(await entry.closed, 'closed');
  assert.equal(play.snapshot.phase, 'closed');
  await assert.rejects(play.chooseMove(0), { kind: 'quest-battle-unavailable' });
  assert.deepEqual(game.writes, [0, 1, 4, 7]);
  assert.ok(peers.every(({ readyState }) => readyState === 3));
  assert.deepEqual(retained, []);
});

test('blocked Game opponent still triggers only the text-free stage cue', async (t) => {
  const { session, peers, options } = authenticatedMatch(t);
  await session.readMatchChannels();
  const entry = await session.enterMatchChannel(1);
  options.blockPage = {
    reply: reply(12, string('3,4'), string('3,4'), string('4,3'), string('opponent,other'),
      uint(2), uint(0), uint(0), uint(1), uint(0)).toString('hex'),
  };
  await session.readLobbyFriendPage(2, 0);
  const created = await session.createMatchRoom({ name: '房間驗收', stage: 1, rule: 0 });
  const own = [...CURRENT_PLAYER.slice(0, 7), 21, -1, -1];
  const foe = [...OTHER_HOST.slice(0, 7), 1, -1, -1];
  const full = [created.id, created.name, created.stage, created.rule, ...own, ...foe].join(',');
  const [match, game, chat] = peers;
  match.receive(reply(6, string(full)), reply(11, string(ROOM_ID)));
  await entry.duel;
  game.receive(...gameOpeningReplies(21, 1));
  const { play, opening } = await entry.gameOpening;
  const texts = [];
  const channelTexts = [];
  const talks = [];
  const view = new AbortController();
  play.chat.subscribe(message => texts.push(message));
  entry.subscribeChat(message => channelTexts.push(message));
  play.chat.subscribeTalk?.((...args) => talks.push(args), { signal: view.signal });
  entry.setChatBlockNames([[3, opening.opponentName], [4, '其他玩家']]);
  assert.equal(session.readMatchChannelChatLog(), WELCOME);
  assert.equal(play.chat.enter(), true);
  assert.equal(session.readMatchChannelChatLog(), '');
  assert.deepEqual(texts, []);

  // Plain receive bodies from pinned Ruby ChatController and its generated command serializer.
  const sourceFrames = [
    '00040000000300000019e688bfe4b8bbe9a997e694b63a424c4f434b45442d4455454c',
    '0005000000000000001ce688bfe4b8bbe9a997e694b63a424c4f434b45442d4348414e4e454c',
    '0006000000000000001ae688bfe4b8bbe9a997e694b63a424c4f434b45442d5741544348',
    '00040000000400000020e585b6e4bb96e78ea9e5aeb63a424c4f434b45442d4e4f4e4f50504f4e454e54',
    '00040000000200000015e9a4a8e8888de9a997e694b63a4f574e2d4543484f',
    '000300000013e688bfe4b8bbe9a997e694b63a474c4f42414c00000000',
    '0005000000000000000ee69781e4baba3a4348414e4e454c',
    '0006000000000000000fe69781e4baba3a41554449454e4345',
    '00040000000300000019e688bfe4b8bbe9a997e694b63a56495349424c452d4455454c',
    '00040000000300000017e688bfe4b8bbe9a997e694b63a41465445522d56494557',
  ].map(hex => Buffer.from(hex, 'hex'));
  chat.receive(...sourceFrames.slice(0, 8));
  await tick();
  const visible = [
    ['duel', '館舍驗收:OWN-ECHO'], ['all', '房主驗收:GLOBAL'],
    ['channel', '旁人:CHANNEL'], ['audience', '旁人:AUDIENCE'],
  ];
  assert.deepEqual(texts.map(({ kind, text }) => [kind, text]), visible);
  assert.deepEqual(channelTexts.map(({ kind, text }) => [kind, text]), visible);
  assert.deepEqual(talks, [[]]);

  entry.setChatBlockNames([]);
  chat.receive(sourceFrames[8]);
  await tick();
  assert.equal(texts.at(-1).text, '房主驗收:VISIBLE-DUEL');
  assert.deepEqual(talks, [[], []]);
  view.abort();
  chat.receive(sourceFrames[9]);
  await tick();
  assert.deepEqual(talks, [[], []]);
  assert.equal(session.readMatchChannelChatLog(), '旁人:CHANNEL');
  options.chatChannelReply = '館舍驗收:對戰返回';
  assert.equal(play.chat.leave(), true);
  await tick();
  assert.deepEqual(channelTexts.slice(-2).map(({ kind }) => kind), ['clear', 'channel']);
  assert.equal(session.readMatchChannelChatLog(), '館舍驗收:對戰返回');
  await session.leaveMatchChannel();
});

test('three-card Game opening keeps the original masked rivals in its 3vs3 play roster', async (t) => {
  const { session, peers } = authenticatedMatch(t);
  await session.readMatchChannels();
  const entry = await session.enterMatchChannel(1);
  const created = await session.createMatchRoom({ name: '房間驗收', stage: 1, rule: 1 });
  const own = [...CURRENT_PLAYER.slice(0, 7), 21, 22, 23];
  const foe = [...OTHER_HOST.slice(0, 7), 1, 2, 3];
  const full = [created.id, created.name, created.stage, created.rule, ...own, ...foe].join(',');
  const [match, game] = peers;
  match.receive(reply(6, string(full)), reply(11, string(ROOM_ID)));
  await entry.duel;
  game.receive(...gameOpeningReplies([21, 22, 23], [1, 0, 0], true));
  const { opening, play } = await entry.gameOpening;
  assert.deepEqual(opening.playerCardIds, [21, 22, 23]);
  assert.deepEqual(opening.opponentCardIds, [1, 0, 0]);
  const { roster, canRequestCharacterChange, characterChange } = play.snapshot;
  assert.deepEqual(roster.player.cards.map(({ index, cardId }) => [index, cardId]), [[0, 21], [1, 22], [2, 23]]);
  assert.deepEqual(roster.opponent.cards.map(({ index, cardId }) => [index, cardId]), [[0, 1], [1, 0], [2, 0]]);
  assert.equal(roster.player.activeIndex, 0);
  assert.equal(canRequestCharacterChange, false);
  assert.equal(characterChange, null);
  assert.deepEqual(game.writes, [0, 1, 4]);

  // sc_entrant_constraint_event (Game SC46): only the player's own flags count, and 0 lifts them.
  assert.equal(play.snapshot.constraint, 0);
  game.receive(reply(46, Buffer.from([0]), uint(3)));
  await tick();
  assert.equal(play.snapshot.constraint, 0);
  game.receive(reply(46, Buffer.from([1]), uint(9)));
  await tick();
  assert.equal(play.snapshot.constraint, 9);
  await assert.rejects(play.chooseMove(-1), { kind: 'quest-battle-unavailable' });
  game.receive(reply(46, Buffer.from([1]), uint(0)));
  await tick();
  assert.equal(play.snapshot.constraint, 0);
});

// The same channel list with rule 4 (CRULE_RADDER): MatchView shows the quick match button there.
const RANKED_CHANNEL_PACKET = (() => {
  const list = inflateSync(Buffer.from(CHANNEL_PACKET, 'hex').subarray(2));
  const rule = list.indexOf(Buffer.concat([string('0'), string('2000')]));
  list[rule + 4] = '4'.charCodeAt();
  return Buffer.concat([uint(14, 2), deflateSync(list)]).toString('hex');
})();
const QUICK_OWNED_ROOM = [ROOM_ID, 'QuickMatch', 3, 1, ...CURRENT_PLAYER, ...OTHER_HOST].join(',');
const QUICK_CPU_ROOM = [ROOM_ID, 'R1 CPU', 0, 1, 1, 'CPU', 1, 1500, 0, 0, 0, 1001, -1, -1, ...CURRENT_PLAYER].join(',');

async function enterRankedChannel(t, options = {}) {
  const match = authenticatedMatch(t, { channels: RANKED_CHANNEL_PACKET });
  Object.assign(match.options, options);
  await match.session.readMatchChannels();
  const entry = await match.session.enterMatchChannel(1);
  assert.equal(entry.channel.rule, 4);
  return { ...match, entry };
}

test('quick match registers with CS5, cancels once with CS6 and leaves its room when the wait ends', async (t) => {
  const { session, peers } = await enterRankedChannel(t);
  const match = peers[0];
  await assert.rejects(session.createMatchRoom({ name: 'Room', stage: 0, rule: 1 }), { kind: 'match-room-unavailable' });
  assert.throws(() => session.startQuickMatch(2), { kind: 'match-room-unavailable' });
  const { ended } = session.startQuickMatch(1);
  assert.equal(match.quickBody, '000501');
  assert.throws(() => session.startQuickMatch(1), { kind: 'match-room-unavailable' });
  await tick();
  assert.equal(session.cancelQuickMatch(), true);
  assert.equal(session.cancelQuickMatch(), false);
  assert.deepEqual(await ended, { kind: 'cancelled' });
  assert.deepEqual(match.writes.filter(command => [5, 6, 9].includes(command)), [5, 6, 9]);
  assert.equal(session.cancelQuickMatch(), false);

  // A refusal (sc_error_no) ends the wait the same way and carries the error code for the alert.
  const refused = await enterRankedChannel(t, { quickError: 3 });
  assert.deepEqual(await refused.session.startQuickMatch(0).ended, { kind: 'rejected', code: 3 });
  assert.equal(refused.peers[0].quickBody, '000500');
  assert.deepEqual(refused.peers[0].writes.filter(command => [5, 6, 9].includes(command)), [5, 9]);
});

test('quick match owner starts Game after sc_create_room_id, the joined row and sc_match_join_ok', async (t) => {
  const { session, peers, entry } = await enterRankedChannel(t);
  const [match, game] = peers;
  const { ended } = session.startQuickMatch(1);
  let finished = false;
  void ended.then(() => { finished = true; });
  match.receive(reply(13), reply(7, string(ROOM_ID)));
  await tick();
  assert.deepEqual(game.writes, [0, 1]);
  match.receive(reply(6, string(QUICK_OWNED_ROOM)), reply(11, string(ROOM_ID)));
  const duel = await entry.duel;
  assert.equal(duel.role, 'host');
  assert.equal(duel.room.name, 'QuickMatch');
  assert.deepEqual(game.writes, [0, 1, 4]);
  game.receive(...gameOpeningReplies('1,11,21', '21,0,0', true));
  assert.equal((await entry.gameOpening).opening.rule, 1);
  assert.equal(session.cancelQuickMatch(), false);
  assert.equal(finished, false);
  assert.deepEqual(match.writes.filter(command => [5, 6, 9].includes(command)), [5]);
});

test('quick match joiner takes the guest seat on sc_quickmatch_join_ok without a Game start write', async (t) => {
  const { session, peers, entry } = await enterRankedChannel(t);
  const [match, game] = peers;
  session.startQuickMatch(1);
  match.receive(reply(6, string(FULL_ROOM.replace(',1,0,', ',1,1,'))), reply(12, string(OTHER_ROOM_ID)));
  const duel = await entry.duel;
  assert.deepEqual([duel.role, duel.starts, duel.room.id], ['guest', undefined, OTHER_ROOM_ID]);
  game.receive(...gameOpeningReplies('1,11,21', '21,0,0', true));
  assert.equal((await entry.gameOpening).role, 'guest');
  assert.deepEqual(game.writes, [0, 1]);
});

test('quick match against a CPU room keeps the guest seat and sends the Game start on sc_match_join_ok', async (t) => {
  const { session, peers, entry } = await enterRankedChannel(t);
  const [match, game] = peers;
  session.startQuickMatch(1);
  match.receive(reply(6, string(QUICK_CPU_ROOM)), reply(12, string(ROOM_ID)));
  await tick();
  assert.deepEqual(game.writes, [0, 1]);
  match.receive(reply(11, string(ROOM_ID)), reply(6, string(QUICK_CPU_ROOM)));
  const duel = await entry.duel;
  assert.deepEqual([duel.role, duel.starts, duel.room.players[0].id], ['guest', true, 1]);
  assert.deepEqual(game.writes, [0, 1, 4]);
  game.receive(reply(7, uint(1), string('CPU'), string('1,11,21'), string('1001,0,0'), string(''), uint(0)),
    reply(10, Buffer.from([50, 5, 5, 2, 1])));
  const receipt = await entry.gameOpening;
  assert.equal(receipt.role, 'guest');
  assert.equal(receipt.opening.opponentName, 'CPU');
});
