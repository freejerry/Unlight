const GAME_ERROR_REPLY = 4;
const GAME_MATCH_START_REQUEST = 4;
const GAME_SESSION_REPLY = 7;
const GAME_OTHER_START_REPLY = 9;
const GAME_DUEL_START_REPLY = 10;
const GAME_MESSAGE_REPLY = 5;
const GAME_MESSAGE_STR_DATA_REPLY = 6;
const GAME_MESSAGE_LIMIT = 4096;
const GAME_OPPONENT_LOGOUT = 55;
const RULE_1VS1 = 0;
const RULE_3VS3 = 1;
const MAX_INT32 = 0x7fffffff;

function positiveId(value) {
  return Number.isInteger(value) && value > 0 && value <= MAX_INT32;
}

function readGameRoster(reply, count, masked = false) {
  const values = reply.string(count * 11 - 1).split(',');
  if (values.length !== count) throw new Error('Invalid Game roster size.');
  return Object.freeze(values.map((value, index) => {
    const id = Number(value);
    if (String(id) !== value || (masked && index > 0 ? id !== 0 : !positiveId(id))) {
      throw new Error('Invalid Game roster card.');
    }
    return id;
  }));
}

function readGameSession(reply, { playerId, rule }) {
  const count = rule === RULE_3VS3 ? 3 : 1;
  const opponentPlayerId = reply.int();
  const opponentName = reply.string(1024);
  const playerCardIds = readGameRoster(reply, count);
  const opponentCardIds = readGameRoster(reply, count, true);
  const startDialogue = reply.string(64 * 1024, true);
  const startDialogueId = reply.int();
  reply.done();
  if (!positiveId(opponentPlayerId) || opponentPlayerId === playerId || startDialogueId < 0) {
    throw new Error('Invalid Game session opponent or dialogue.');
  }
  return { opponentPlayerId, opponentName, playerCardIds, opponentCardIds, startDialogue, startDialogueId };
}

function readGameStart(reply, rule) {
  const deckSize = reply.byte();
  const playerEventDeckSize = reply.byte();
  const opponentEventDeckSize = reply.byte();
  const distance = reply.byte();
  const multi = reply.byte();
  reply.done();
  if ([deckSize, playerEventDeckSize, opponentEventDeckSize].some(size => size < 0)
    || distance < 1 || distance > 3 || multi !== rule) throw new Error('Invalid Game duel start.');
  return { deckSize, playerEventDeckSize, opponentEventDeckSize, distance, multi: multi === 1 };
}

function validBoundary(boundary) {
  const { roomId, role, stage, rule, playerId } = boundary ?? {};
  return typeof roomId === 'string' && /^[0-9a-f]{11}$/.test(roomId) && (role === 'host' || role === 'guest')
    && Number.isInteger(stage) && stage >= 0 && stage <= 127
    && (rule === RULE_1VS1 || rule === RULE_3VS3) && positiveId(playerId);
}

function sameBoundary(left, right) {
  return left?.roomId === right.roomId && left.role === right.role && left.stage === right.stage
    && left.rule === right.rule && left.playerId === right.playerId;
}

// The caller owns Match room authorization and the already-authenticated Game socket.
export function observeMatchDuelOpening(gameSocket, { signal } = {}) {
  let expected;
  let confirmed = false;
  let session;
  let start;
  let opening = null;
  let failure = null;
  let disposed = false;
  let stopObserving;
  // Log lines sent before SC10 (DUEL_MSGDLG_START) belong to the battle's Game log.
  const messages = [];
  const subscriptions = new Set();

  function notify(subscription) {
    try {
      if (opening) subscription.listener(opening);
      else if (failure) subscription.onFailure?.(failure);
    } catch {
      // A closed or broken view cannot affect a verified wire result.
    }
  }

  function publish() {
    stopObserving?.();
    for (const subscription of [...subscriptions]) {
      if (subscriptions.has(subscription)) notify(subscription);
    }
  }

  function fail(kind = 'match-duel-unavailable', errorCode = null) {
    if (disposed || opening || failure) return;
    failure = Object.freeze({ kind, errorCode });
    publish();
  }

  function openWhenConfirmed() {
    if (disposed || opening || failure || !confirmed || !session || !start) return;
    const { roomId, role, stage, rule } = expected;
    opening = Object.freeze({ roomId, role, stage, rule, ...session, ...start, messages: Object.freeze(messages.slice()) });
    publish();
  }

  function receive(reply) {
    if (!expected || (expected.role === 'host' && !confirmed) || disposed || opening || failure) return;
    try {
      if (reply.command === GAME_MESSAGE_REPLY || reply.command === GAME_MESSAGE_STR_DATA_REPLY) {
        const value = reply.string(GAME_MESSAGE_LIMIT, true);
        reply.done();
        if (session) messages.push(Object.freeze({ command: reply.command, value }));
        return;
      }
      if (reply.command === GAME_ERROR_REPLY) {
        const code = reply.int();
        reply.done();
        if (expected.role === 'host' && !session && code === GAME_OPPONENT_LOGOUT) fail('match-duel-rejected', code);
        else fail();
      } else if (reply.command === GAME_SESSION_REPLY && !session) {
        session = readGameSession(reply, expected);
      } else if (reply.command === GAME_DUEL_START_REPLY && session && !start) {
        start = readGameStart(reply, expected.rule);
        openWhenConfirmed();
      } else {
        fail();
      }
    } catch {
      fail();
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    signal?.removeEventListener('abort', dispose);
    stopObserving?.();
    for (const subscription of subscriptions) subscription.unsubscribe();
  }

  if (signal?.aborted) dispose();
  else {
    stopObserving = gameSocket.observe([GAME_ERROR_REPLY, GAME_SESSION_REPLY, GAME_OTHER_START_REPLY, GAME_DUEL_START_REPLY,
      GAME_MESSAGE_REPLY, GAME_MESSAGE_STR_DATA_REPLY], receive);
    signal?.addEventListener('abort', dispose, { once: true });
    void gameSocket.closed.then(() => fail());
  }

  return Object.freeze({
    expect(boundary) {
      if (disposed || opening || failure || !validBoundary(boundary)) return false;
      if (expected) return sameBoundary(expected, boundary);
      const { roomId, role, stage, rule, playerId } = boundary;
      expected = { roomId, role, stage, rule, playerId };
      return true;
    },
    confirm(boundary) {
      if (disposed || !validBoundary(boundary) || !sameBoundary(expected, boundary) || failure) return false;
      if (confirmed) return true;
      confirmed = true;
      if (expected.role === 'host') {
        try {
          gameSocket.send(GAME_MATCH_START_REQUEST, [expected.roomId]);
        } catch {
          fail();
          return false;
        }
      }
      openWhenConfirmed();
      return !failure;
    },
    cancel(roomId) {
      if (!expected || expected.roomId !== roomId || confirmed || disposed || session || failure) return false;
      expected = undefined;
      return true;
    },
    read: () => disposed ? null : opening,
    readFailure: () => disposed ? null : failure,
    subscribe(listener, { signal, onFailure } = {}) {
      if (disposed || signal?.aborted || typeof listener !== 'function') return () => {};
      const subscription = { listener, onFailure, unsubscribe() {
        subscriptions.delete(subscription);
        signal?.removeEventListener('abort', subscription.unsubscribe);
      } };
      subscriptions.add(subscription);
      signal?.addEventListener('abort', subscription.unsubscribe, { once: true });
      notify(subscription);
      return subscription.unsubscribe;
    },
    dispose,
  });
}
