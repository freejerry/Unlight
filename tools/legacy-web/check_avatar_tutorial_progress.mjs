import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createAchievementRecords } from '../../web-client/achievement-data.js';
import { encodeCommand, readReply } from '../../web-client/wire.js';

// Exercise the production post-authenticated session without exposing a test API.
const moduleUrl = new URL('../../web-client/session.js', import.meta.url);
const code = (await readFile(moduleUrl, 'utf8')).replace(
  /from '(\.\/[^']+\.js)'/g, (_, path) => `from '${new URL(path, moduleUrl)}'`,
);
const { activeSession, SessionError } = await import(`data:text/javascript;base64,${Buffer.from(
  `${code}\nexport { activeSession };`,
).toString('base64')}`);

// Lobby SC4 from the original TCN registration capture, after creating TutorialQA.
const avatarReply = '0004789c8d524b4ec330109d9056292dbb4a6c408503bc85673c8913894d112b7695b800a25d5420902ab8068763c582c330ae9b944f11'
  + '9de7e719cfc79e3826a203221adebc3c3fad96b70fb329d1d12925c98cfdc462905cfd0ffa2e43e3b187a24485801a0dd881192c163963'
  + 'f38b420254a01ede07787546b3b5b294b1a5767009d1edf00be68ead5d3304bb8f047bb0824b70050ee01adc401cc46a04e2d7cd584b55'
  + '6c496adbed22567d19be837668fe82d5871d8dee032bed194f2e978ff3c50a578bbbfb734e4a92f2162eb6d9c5e6927e78b7e6c03eb5de'
  + 'd8232dd10e4afff8901b8dd7a1c11679b5de2877ad72b487f4fe4b88af6192db346f99b5a12c71f49696c57bd2e3d7387f021e245359';

const starter = { name: 'TutorialQA', partIds: [1, 5, 24, 27], cardId: 1 };

function authenticatedSession(t, initialData = {
  avatar: null, registration: { partIds: starter.partIds, cardIds: [1] },
}) {
  const authFrames = [];
  const lobbyFrames = [];
  const channel = { assertOpen() {}, closed: new Promise(() => {}), async close() {} };
  const auth = {
    ...channel,
    send(command, fields) {
      this.assertOpen();
      authFrames.push(Buffer.from(encodeCommand(command, fields)).toString('hex'));
    },
  };
  let receiveLobby;
  const lobby = {
    ...channel,
    observe(_commands, receive) {
      assert.equal(receiveLobby, undefined);
      receiveLobby = receive;
      return () => { receiveLobby = undefined; };
    },
    async ask(command, _fields, replies, { onSend }) {
      assert.deepEqual(replies, command === 11 ? [6] : [35]);
      onSend();
      return readReply(Buffer.from(command === 11 ? '000600000000' : '0023', 'hex'));
    },
    send(command, fields) {
      lobbyFrames.push(Buffer.from(encodeCommand(command, fields)).toString('hex'));
      if (command === 17) return;
      assert.equal(command, 10);
      for (const body of ['000501', avatarReply]) receiveLobby(readReply(Buffer.from(body, 'hex')));
    },
  };
  const data = {
    ...channel,
    send(command, fields) { assert.deepEqual([command, fields], [4, []]); },
    async ask(command, fields, replies) {
      assert.deepEqual([command, fields, replies], [3, [], [5]]);
      return readReply(Buffer.from('0005', 'hex'));
    },
  };
  const session = activeSession(auth, [
    { socket: lobby, port: 12002, verified: true },
    { socket: data, port: 12003, verified: true, pong: 5 },
  ], 2, new Uint8Array(20), initialData, () => {}, true, [], createAchievementRecords());
  t.after(() => session.close());
  return { session, authFrames, lobbyFrames, auth };
}

test('registration sends the captured one-byte Auth CS9 chapters without waiting for a reply', async t => {
  const { session, authFrames, lobbyFrames, auth } = authenticatedSession(t);
  const unavailable = { kind: 'avatar-registration-unavailable' };
  assert.throws(() => session.recordAvatarTutorialChapter(1), unavailable);
  assert.deepEqual(await session.createAvatar(starter), { avatarId: 2, name: starter.name });
  // RegistView.registration: CS10 alone, with Player.invitedPID -1 as an unsigned int when no code was given.
  assert.equal(lobbyFrames.length, 1);
  assert.match(lobbyFrames[0], /^.{4}000a.*ffffffff0a$/);
  assert.throws(() => session.recordAvatarTutorialChapter(1), unavailable);
  await session.enterAvatarTutorial();
  assert.deepEqual(authFrames, [], 'Play-label chapter 0 does not notify Auth.');

  assert.throws(() => session.recordAvatarTutorialChapter(0), unavailable);
  assert.throws(() => session.recordAvatarTutorialChapter('1'), unavailable);
  assert.throws(() => session.recordAvatarTutorialChapter(4), unavailable);
  assert.throws(() => session.recordAvatarTutorialChapter(1, { signal: AbortSignal.abort() }), { kind: 'cancelled' });
  assert.deepEqual(authFrames, []);
  for (const chapter of [1, 2, 3]) assert.equal(session.recordAvatarTutorialChapter(chapter), undefined);
  assert.deepEqual(authFrames, ['00030009010a', '00030009020a', '00030009030a']);
  auth.assertOpen = () => { throw new SessionError('network'); };
  assert.throws(() => session.recordAvatarTutorialChapter(3), { kind: 'network' });
  assert.equal(authFrames.length, 3);
});

test('an existing-avatar session cannot write registration tutorial progress', t => {
  const { session, authFrames } = authenticatedSession(t, { avatar: { id: 2 }, registration: null });
  assert.throws(() => session.recordAvatarTutorialChapter(1), { kind: 'avatar-registration-unavailable' });
  assert.deepEqual(authFrames, []);
});

test('manual tutorial entry refreshes Lobby while every played movie writes its original Auth type', t => {
  const { session, authFrames, lobbyFrames } = authenticatedSession(t, { avatar: { id: 2 }, registration: null });
  assert.equal(session.refreshLobbyAvatar(), true);
  assert.equal(session.refreshLobbyAvatar(), false);
  assert.deepEqual(lobbyFrames, ['000200110a']);
  assert.deepEqual(authFrames, []);

  for (const type of [0, 7, 15, '1']) {
    assert.throws(() => session.recordLobbyTutorialTopic(type), { kind: 'lobby-tutorial-unavailable' });
  }
  assert.throws(() => session.recordLobbyTutorialTopic(1, { signal: AbortSignal.abort() }), { kind: 'cancelled' });
  assert.deepEqual(authFrames, []);

  for (const type of [1, 2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 4, 4]) {
    assert.equal(session.recordLobbyTutorialTopic(type), undefined);
  }
  assert.deepEqual(authFrames, [
    '00030009010a', '00030009020a', '00030009030a', '00030009040a', '00030009050a', '00030009060a', '00030009080a',
    '00030009090a', '000300090a0a', '000300090b0a', '000300090c0a', '000300090d0a', '000300090e0a', '00030009040a',
    '00030009040a',
  ]);
  assert.deepEqual(lobbyFrames, ['000200110a']);
});

test('manual tutorial cannot update Auth before an avatar exists or after session closure', async t => {
  const { session, authFrames } = authenticatedSession(t);
  assert.throws(() => session.recordLobbyTutorialTopic(1), { kind: 'lobby-tutorial-unavailable' });
  await session.close();
  assert.throws(() => session.recordLobbyTutorialTopic(1), { kind: 'network' });
  assert.deepEqual(authFrames, []);
});
