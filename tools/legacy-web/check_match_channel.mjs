import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { deflateSync } from 'node:zlib';
import { createAchievementRecords } from '../../web-client/achievement-data.js';
import { applySessionKey, encodeCommand, readReply } from '../../web-client/wire.js';

const source = new URL('../../web-client/session.js', import.meta.url);
const directory = await mkdtemp(join(tmpdir(), 'unlight-match-channel-'));
let activeSession;
try {
  const code = (await readFile(source, 'utf8')).replace(
    /from '(\.\/[^']+\.js)'/g, (_, path) => `from '${new URL(path, source)}'`,
  );
  const file = join(directory, 'session.mjs');
  await writeFile(file, code + '\nexport { activeSession };\n');
  ({ activeSession } = await import(pathToFileURL(file)));
} finally {
  await rm(directory, { recursive: true, force: true });
}

const PLAYER_ID = 2;
const PLAYER_KEY = Uint8Array.from({ length: 20 }, (_, index) => index + 17);
const PEER_PORTS = [12016, 12004, 12010, 12080];
const WELCOME = '館舍驗收:****** チャンネルAにログイン [参加人数:1] *****';
const CHANNEL_PACKET = '000e789c6360606034646060107ab663cd8b95cb5eb4af7a3e65e3cb05bb5f364e068a321a00091623030310cd6ea007864026ab9181a5b11990c16968640e1635848a1a9960133536c0143584980ab642e8e5ac292f672f82d8fb72e5f46753b6c1a430080098ec26e7';
const EMPTY_ROOM_PACKET = '0005789c63606070d735d4a1060200dfb20d0c';
const ROOM_ID = 'a1b2c3d4e50';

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
      assert.ok(PEER_PORTS.includes(this.port));
      this.readyState = 0;
      this.writes = [];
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
        else if (this.port === 12010) this.receive(certificate, reply(5, uint(0), string(WELCOME)));
        else if (this.port !== options.stalledPort) this.receive(certificate);
      } else if (command === 4 && this.port === 12016) {
        assert.equal(body.toString('hex'), '0004');
        this.receive(this.room === undefined || options.hideRoomReadback ? Buffer.from(EMPTY_ROOM_PACKET, 'hex')
          : reply(5, deflateSync(string(this.room))));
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
      } else if (command === 9 && this.port === 12016) {
        assert.equal(body.toString('hex'), '0009');
        assert.ok(this.room);
        this.room = undefined;
        if (options.dropExitAck) this.receive(reply(9, string(ROOM_ID)));
        else this.receive(reply(9, string(ROOM_ID)), reply(8));
      } else if (command === 15 && this.port === 12016) {
        assert.ok(this.room);
        assert.deepEqual(frame, encodeCommand(15, [ROOM_ID, PLAYER_ID, 0], PLAYER_KEY));
        this.receive(reply(21, string(ROOM_ID), Buffer.from([0, 0])));
      } else if (command === 9 && this.port === 12010) {
        assert.equal(body.toString('hex'), '000900000000');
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
  const data = {
    ...retainedSocket(12003),
    async ask(command, fields, expected, { onSend }) {
      assert.deepEqual([command, fields, expected], [12, [], [14]]);
      onSend();
      dataReads.push(command);
      return readReply(Buffer.from(channels, 'hex'));
    },
  };
  const session = activeSession(retainedSocket(12001), [
    { port: 12002, socket: retainedSocket(12002), verified: true },
    { port: 12003, socket: data, verified: true },
    { port: 12020, socket: retainedSocket(12020), verified: true },
  ], PLAYER_ID, PLAYER_KEY.slice(), { avatar: { id: 2, name: '館舍驗收' } }, () => {}, true, [], createAchievementRecords());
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
  assert.deepEqual(match.writes, [0, 1, 4, 7, 7]);
  t.mock.timers.tick(8000);
  const room = await create;
  assert.equal(room.name, '');
  assert.deepEqual(match.writes, [0, 1, 4, 7, 7, 4, 15]);

  options.dropExitAck = true;
  const cancel = session.cancelMatchRoom();
  await tick();
  t.mock.timers.tick(8000);
  assert.equal((await cancel).id, ROOM_ID);
  assert.deepEqual(entry.readRooms(), []);
  assert.deepEqual(match.writes, [0, 1, 4, 7, 7, 4, 15, 9, 4]);
  assert.deepEqual(retained, []);
});

test('interrupting a dispatched create or receiving a duel start releases the Match group', async (t) => {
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
  assert.deepEqual(peers[0].writes, [0, 1, 4, 7]);
  assert.ok(peers.every(peer => peer.readyState === 3));
  assert.deepEqual(retained, []);

  delete options.dropCreateAck;
  const reentered = await session.enterMatchChannel(1);
  await session.createMatchRoom(draft);
  peers[4].receive(reply(11, string(ROOM_ID)));
  assert.equal(await reentered.closed, 'network');
  assert.ok(peers.every(peer => peer.readyState === 3));
  assert.deepEqual(peers[4].writes, [0, 1, 4, 7, 15]);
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
  assert.deepEqual(peers[0].writes, [0, 1, 4, 7, 4]);
  assert.ok(peers.every(peer => peer.readyState === 3));
  assert.deepEqual(retained, []);
});
