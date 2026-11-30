import {
  QUEST_ACTION_REFILL_REPLY, QUEST_DIRECTION_REPLY, QUEST_EVENT_REFILL_REPLY, QUEST_MOVE_CARD_ADD_REPLY,
  QUEST_MOVE_CARD_REMOVE_REPLY, QUEST_MOVE_PHASE_FINISH_REPLY, QUEST_MOVE_PHASE_START_REPLY,
  QUEST_MOVE_RESULT_REPLY, QUEST_PUBLIC_MOVE_DISTANCE_REPLY, QUEST_TURN_REPLY, readQuestDirectionReply,
  readQuestMoveCardReply, readQuestMovePhaseReply, readQuestMoveResultReply, readQuestPublicMoveDistanceReply,
  readQuestRefillReply, readQuestTurnReply,
} from './quest-data.js';
import { signedByte } from './wire.js';

const GAME_READY = 7;
const GAME_DIRECTION = 8;
const GAME_ADD_CARD = 9;
const GAME_REMOVE_CARD = 10;
const GAME_DONE = 11;
const GAME_ROTATE_CARD = 17;
const GAME_TURN = 13;
const GAME_ACTION_REFILL = 14;
const GAME_EVENT_REFILL = 15;
const GAME_MOVE_START = 16;
const GAME_MOVE_FINISH = 17;
const GAME_MOVE_RESULT = 18;
const GAME_DIRECTION_REPLY = 30;
const GAME_ADD_REPLY = 31;
const GAME_REMOVE_REPLY = 32;
const GAME_ROTATE_REPLY = 33;
const GAME_DONE_REPLY = 37;
const GAME_PUBLIC_DISTANCE = 40;
const GAME_HIDDEN_DISTANCE = 41;
const GAME_HEAL = 47;
const GAME_MOVE_POINTS = 52;
const HAND_ZONE = 0;
const MOVE_TABLE_ZONE = 1;
const NEXT_DRAW_REPLY = [GAME_TURN, GAME_ACTION_REFILL, GAME_EVENT_REFILL, GAME_MOVE_START];
const FIELD_COMMANDS = {
  [GAME_TURN]: QUEST_TURN_REPLY,
  [GAME_ACTION_REFILL]: QUEST_ACTION_REFILL_REPLY,
  [GAME_EVENT_REFILL]: QUEST_EVENT_REFILL_REPLY,
  [GAME_MOVE_START]: QUEST_MOVE_PHASE_START_REPLY,
  [GAME_MOVE_FINISH]: QUEST_MOVE_PHASE_FINISH_REPLY,
  [GAME_MOVE_RESULT]: QUEST_MOVE_RESULT_REPLY,
  [GAME_DIRECTION_REPLY]: QUEST_DIRECTION_REPLY,
  [GAME_ADD_REPLY]: QUEST_MOVE_CARD_ADD_REPLY,
  [GAME_REMOVE_REPLY]: QUEST_MOVE_CARD_REMOVE_REPLY,
  [GAME_PUBLIC_DISTANCE]: QUEST_PUBLIC_MOVE_DISTANCE_REPLY,
  [GAME_HIDDEN_DISTANCE]: QUEST_PUBLIC_MOVE_DISTANCE_REPLY,
};
// These out-of-slice events affect the duel, the hand, the table, or deck stock.
const UNSUPPORTED = [4, 11, 12, 34, 43, 44, 45, 48, 49, 53, 54, 55, 56, 57, 58, 59, 60, 61, 69, 70, 71, 72];
const REPLIES = [
  ...NEXT_DRAW_REPLY, GAME_MOVE_FINISH, GAME_MOVE_RESULT, GAME_DIRECTION_REPLY, GAME_ADD_REPLY, GAME_REMOVE_REPLY,
  GAME_ROTATE_REPLY, GAME_DONE_REPLY, GAME_PUBLIC_DISTANCE, GAME_HIDDEN_DISTANCE, GAME_HEAL, GAME_MOVE_POINTS, ...UNSUPPORTED,
];
const REPLY_TIMEOUT_MS = 7_000;
const START_TIMEOUT_MS = 60_000 + REPLY_TIMEOUT_MS;
const MOVE_DURATION_MS = 120_000; // Ruby INIT_WAIT_TIME.

function gamePlayError(kind) {
  return Object.assign(new Error(kind), { kind });
}

function readBoolean(reply) {
  const value = reply.byte();
  if (value !== 0 && value !== 1) throw new Error('Invalid Game side.');
  return value === 1;
}

function freezeCards(cards) {
  return Object.freeze(cards.map(card => Object.freeze({ ...card })));
}

function sameCards(left, right) {
  return left.length === right.length && left.every(({ id }) => right.some(card => card.id === id));
}

function waitForView(task, signal) {
  if (!signal) return task;
  return new Promise((resolve, reject) => {
    const abort = () => reject(gamePlayError('cancelled'));
    signal.addEventListener('abort', abort, { once: true });
    task.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort();
  });
}

// A caller must hold the same authenticated Game peer and its verified opening.
export function observeMatchDuelPlay(socket, opening, { signal, now = () => performance.now() } = {}) {
  if (opening?.rule !== 0 || opening.multi !== false || !/^[0-9a-f]{11}$/.test(opening.roomId)
      || ![opening.deckSize, opening.playerEventDeckSize, opening.opponentEventDeckSize]
        .every(size => Number.isInteger(size) && size >= 0 && size <= 127)
      || ![1, 2, 3].includes(opening.distance)) throw gamePlayError('match-duel-play-unavailable');

  const encounterKey = opening.roomId;
  const listeners = new Set();
  const hand = [];
  const moveTable = [];
  const drawSteps = [];
  const moveHeals = [];
  let phase = 'opening';
  let drawIndex = 0;
  let turn = null;
  let ready = null;
  let direction = null;
  let moveStartedAt = null;
  let moveSubmitted = false;
  let opponentMoveSubmitted = false;
  let movePoints = null;
  let publicMoveDistance = null;
  let deckSize = opening.deckSize;
  let playerEventDeckSize = opening.playerEventDeckSize;
  let opponentEventDeckSize = opening.opponentEventDeckSize;
  let opponentHandCount = 0;
  let opponentMoveCount = 0;
  let result = null;
  let pending;
  let phaseTimer;
  let unsubscribe;
  let snapshot = readSnapshot();

  function readSnapshot() {
    const locked = phase === 'uncertain';
    return Object.freeze({
      phase, turn, encounterKey, startDistance: opening.distance, direction, ready, result,
      hand: freezeCards(hand), moveTable: freezeCards(moveTable), moveStartedAt, moveDurationMs: MOVE_DURATION_MS,
      moveSubmitted, opponentMoveSubmitted, movePoints: locked ? null : movePoints,
      publicMoveDistance, moveHeals: Object.freeze(moveHeals.slice()), canRequestCharacterChange: false,
      opponentHandCount: locked ? null : opponentHandCount,
      opponentMoveCount: locked || result ? null : opponentMoveCount,
      deckSize, playerEventDeckSize, opponentEventDeckSize, operation: pending?.kind ?? null,
      draw: turn && Object.freeze({ turn, status: ready ? 'complete' : 'receiving', opponentCountBefore: 0,
        steps: Object.freeze(drawSteps.slice()) }),
    });
  }

  function notify(listener, value) {
    try { listener(value); } catch { /* View errors cannot change the packet state. */ }
  }

  function publish() {
    const value = readSnapshot();
    snapshot = value;
    for (const subscriber of [...listeners]) {
      if (listeners.has(subscriber)) notify(subscriber.listener, value);
    }
    return value;
  }

  function settle(error) {
    const action = pending;
    pending = undefined;
    clearTimeout(action?.timer);
    const value = publish();
    if (error) action?.reject(error);
    else action?.resolve(value);
  }

  function pauseObservation() {
    clearTimeout(phaseTimer);
    unsubscribe?.();
  }

  function uncertain() {
    if (phase === 'uncertain' || phase === 'closed' || phase === 'moved') return;
    phase = 'uncertain';
    pauseObservation();
    settle(gamePlayError('match-duel-play-uncertain'));
  }

  function watchPhase(timeout) {
    clearTimeout(phaseTimer);
    phaseTimer = setTimeout(uncertain, timeout);
  }

  function receiveDraw(command, fields) {
    if (phase !== 'preparing' || NEXT_DRAW_REPLY[drawIndex] !== command) throw new Error('Unexpected Game draw order.');
    drawIndex += 1;
    if (command === GAME_TURN) {
      if (readQuestTurnReply(fields) !== 1) throw new Error('Unexpected Game turn.');
      turn = 1;
    } else if (command === GAME_MOVE_START) {
      readQuestMovePhaseReply(fields);
      const [action, event] = drawSteps;
      const dealt = drawSteps.flatMap(step => step.cards.map(card => {
        const isEvent = step.command === GAME_EVENT_REFILL;
        return { ...card, event: isEvent, playable: !isEvent };
      }));
      if (new Set(dealt.map(card => card.id)).size !== dealt.length) throw new Error('Repeated card in Game hand.');
      ready = Object.freeze({ turn, action, event });
      hand.push(...dealt);
      opponentHandCount = action.opponentDrawCount + event.opponentDrawCount;
      phase = 'move';
      moveStartedAt = now();
      watchPhase(MOVE_DURATION_MS + REPLY_TIMEOUT_MS);
      settle();
      return;
    } else {
      const { cards, opponentDrawCount } = readQuestRefillReply(fields);
      if (command === GAME_ACTION_REFILL) {
        const spent = cards.length + opponentDrawCount;
        if (spent > deckSize) throw new Error('Invalid Game action deck stock.');
        deckSize -= spent;
      } else {
        if (cards.length > playerEventDeckSize || opponentDrawCount > opponentEventDeckSize) {
          throw new Error('Invalid Game event deck stock.');
        }
        playerEventDeckSize -= cards.length;
        opponentEventDeckSize -= opponentDrawCount;
      }
      drawSteps.push(Object.freeze({ command, cards: freezeCards(cards), opponentDrawCount }));
    }
    publish();
  }

  function receiveCard(command, fields) {
    const { player, index, id } = readQuestMoveCardReply(fields);
    const adding = command === GAME_ADD_REPLY;
    if (!player) {
      if (index < 0) return;
      if (index >= (adding ? opponentHandCount : opponentMoveCount)) throw new Error('Invalid covered Game transfer.');
      opponentHandCount += adding ? -1 : 1;
      opponentMoveCount += adding ? 1 : -1;
      publish();
      return;
    }
    if (pending?.kind !== (adding ? 'add' : 'remove')) throw new Error('Unmatched Game transfer.');
    if (index === -1) {
      settle(gamePlayError('match-duel-card-rejected'));
      return;
    }
    if (pending.index !== index || pending.card.id !== id) throw new Error('Invalid Game transfer echo.');
    const [source, destination] = adding ? [hand, moveTable] : [moveTable, hand];
    source.splice(index, 1);
    destination.push(pending.card);
    settle();
  }

  function receiveRotation(reply) {
    const player = readBoolean(reply);
    const zone = reply.byte();
    const index = reply.byte();
    const id = reply.int();
    const up = readBoolean(reply);
    reply.done();
    if ((zone !== HAND_ZONE && zone !== MOVE_TABLE_ZONE) || index < 0 || (player ? id <= 0 : id !== 0)) {
      throw new Error('Invalid Game rotation.');
    }
    if (!player) return; // Its new face belongs to the hidden opponent card.
    if (pending?.kind !== 'rotate' || pending.zone !== zone || pending.index !== index
        || pending.card.id !== id || pending.card.up !== up) throw new Error('Unmatched Game rotation.');
    const source = zone === HAND_ZONE ? hand : moveTable;
    source[index] = pending.card;
    settle();
  }

  function receiveHeal(reply) {
    const player = readBoolean(reply);
    const amount = reply.byte();
    reply.done();
    if (phase !== 'settling' || amount < 0) throw new Error('Unexpected Game movement heal.');
    // Original Stay can acknowledge its normal recover action with zero at full HP.
    if (!amount) return;
    if (moveHeals.length >= 8) throw new Error('Too many Game movement heals.');
    moveHeals.push(Object.freeze({ side: player ? 'player' : 'opponent', amount }));
    publish();
  }

  function receive(reply) {
    const command = reply.command;
    const fields = { ...reply, command: FIELD_COMMANDS[command] };
    try {
      if (NEXT_DRAW_REPLY.includes(command)) {
        receiveDraw(command, fields);
        return;
      }
      if (command === GAME_MOVE_RESULT) {
        if (phase !== 'settling') throw new Error('Game move result before close.');
        const value = readQuestMoveResultReply(fields);
        if (!sameCards(moveTable, value.playerCards)) throw new Error('Invalid own Game move reveal.');
        if (opponentMoveCount !== value.opponentCards.length) opponentHandCount = null;
        if (moveHeals.length) {
          const healing = { player: 0, opponent: 0 };
          for (const { side, amount } of moveHeals) healing[side] += amount;
          value.healing = Object.freeze(healing);
        }
        result = Object.freeze({ ...value, playerCards: freezeCards(value.playerCards), opponentCards: freezeCards(value.opponentCards) });
        moveTable.length = 0;
        movePoints = null;
        phase = 'moved';
        pauseObservation();
        settle();
        return;
      }
      if (command === GAME_PUBLIC_DISTANCE || command === GAME_HIDDEN_DISTANCE) {
        const distance = readQuestPublicMoveDistanceReply(fields);
        // The special hidden-distance event must not change visible range.
        if (command === GAME_PUBLIC_DISTANCE && phase === 'settling' && distance && distance !== publicMoveDistance) {
          publicMoveDistance = distance;
          publish();
        }
        return;
      }
      if (command === GAME_HEAL) {
        receiveHeal(reply);
        return;
      }
      if (command === GAME_MOVE_POINTS) {
        const player = readBoolean(reply);
        reply.discardString(8192, true);
        reply.uint();
        const points = reply.int();
        reply.done();
        if (player && (phase === 'move' || phase === 'committing')) {
          movePoints = points;
          publish();
        }
        return;
      }
      if (phase !== 'move' && phase !== 'committing') throw new Error('Game movement reply outside movement.');
      if (command === GAME_DIRECTION_REPLY) {
        const update = readQuestDirectionReply(fields);
        if (!update.player) return;
        if (pending?.kind !== 'direction' || (update.direction !== pending.direction && update.direction !== 2)) {
          throw new Error('Unmatched Game direction.');
        }
        direction = update.direction === 2 ? null : update.direction;
        settle(update.direction === 2 ? gamePlayError('match-duel-direction-rejected') : undefined);
      } else if (command === GAME_ADD_REPLY || command === GAME_REMOVE_REPLY) {
        receiveCard(command, fields);
      } else if (command === GAME_ROTATE_REPLY) {
        receiveRotation(reply);
      } else if (command === GAME_DONE_REPLY) {
        const player = readBoolean(reply);
        reply.done();
        if (player) {
          if (pending?.kind !== 'commit') throw new Error('Unmatched Game Done.');
          moveSubmitted = true;
        } else opponentMoveSubmitted = true;
        publish();
      } else if (command === GAME_MOVE_FINISH) {
        readQuestMovePhaseReply(fields);
        if (pending?.kind === 'add' || pending?.kind === 'remove' || pending?.kind === 'rotate') {
          throw new Error('Game move closed during a card edit.');
        }
        phase = 'settling';
        watchPhase(REPLY_TIMEOUT_MS);
        if (pending?.kind === 'direction') settle(gamePlayError('match-duel-play-unavailable'));
        else publish();
      } else uncertain();
    } catch {
      uncertain();
    }
  }

  function send(action, command, fields, options = {}) {
    const { signal, moveTurn, encounterKey: key } = options;
    if (signal?.aborted) return Promise.reject(gamePlayError('cancelled'));
    const starting = action.kind === 'ready';
    if (pending || phase !== (starting ? 'opening' : 'move') || (!starting && now() - moveStartedAt >= MOVE_DURATION_MS)
        || (key !== undefined && key !== encounterKey) || (moveTurn !== undefined && moveTurn !== turn)) {
      return Promise.reject(gamePlayError('match-duel-play-unavailable'));
    }
    try { socket.assertOpen(); } catch { return Promise.reject(gamePlayError('match-duel-play-unavailable')); }
    const task = new Promise((resolve, reject) => { pending = { ...action, resolve, reject }; });
    const observed = waitForView(task, signal);
    if (starting) {
      phase = 'preparing';
      watchPhase(START_TIMEOUT_MS);
    } else if (action.kind === 'commit') phase = 'committing';
    else pending.timer = setTimeout(uncertain, REPLY_TIMEOUT_MS);
    try {
      socket.send(command, fields);
      publish();
    } catch {
      uncertain();
    }
    return observed;
  }

  function transfer(id, adding, options) {
    const source = adding ? hand : moveTable;
    const index = source.findIndex(card => card.id === id);
    if (index < 0 || index > 127 || source[index].event || (options?.up !== undefined && typeof options.up !== 'boolean')) {
      return Promise.reject(gamePlayError('match-duel-card-unavailable'));
    }
    const card = adding ? { ...source[index], up: options?.up ?? source[index].up } : source[index];
    const fields = [id, signedByte(index)];
    if (adding) fields.push(signedByte(card.up ? 1 : 0));
    return send({ kind: adding ? 'add' : 'remove', index, card }, adding ? GAME_ADD_CARD : GAME_REMOVE_CARD, fields, options);
  }

  function rotate(id, options) {
    const handIndex = hand.findIndex(card => card.id === id);
    const zone = handIndex >= 0 ? HAND_ZONE : MOVE_TABLE_ZONE;
    const source = zone === HAND_ZONE ? hand : moveTable;
    const index = zone === HAND_ZONE ? handIndex : source.findIndex(card => card.id === id);
    if (index < 0 || index > 127 || source[index].event) return Promise.reject(gamePlayError('match-duel-card-unavailable'));
    const card = { ...source[index], up: !source[index].up };
    const fields = [id, signedByte(zone), signedByte(index), signedByte(card.up ? 1 : 0)];
    return send({ kind: 'rotate', zone, index, card }, GAME_ROTATE_CARD, fields, options);
  }

  function dispose() {
    if (phase === 'closed') return;
    phase = 'closed';
    pauseObservation();
    signal?.removeEventListener('abort', dispose);
    for (const subscriber of listeners) subscriber.stop();
    settle(gamePlayError('cancelled'));
  }

  if (signal?.aborted) dispose();
  else {
    unsubscribe = socket.observe(REPLIES, receive);
    signal?.addEventListener('abort', dispose, { once: true });
    void socket.closed.then(uncertain);
  }

  return Object.freeze({
    get snapshot() { return snapshot; },
    subscribe(listener, { signal } = {}) {
      if (signal?.aborted || phase === 'closed' || typeof listener !== 'function') return () => {};
      const subscriber = { listener, stop() {
        listeners.delete(subscriber);
        signal?.removeEventListener('abort', subscriber.stop);
      } };
      listeners.add(subscriber);
      signal?.addEventListener('abort', subscriber.stop, { once: true });
      notify(listener, snapshot);
      return subscriber.stop;
    },
    ready: options => send({ kind: 'ready' }, GAME_READY, [], options),
    chooseMove(direction, options) {
      if (![-1, 0, 1].includes(direction)) return Promise.reject(gamePlayError('match-duel-play-unavailable'));
      return send({ kind: 'direction', direction }, GAME_DIRECTION, [signedByte(direction)], options);
    },
    addMoveCard: (id, options) => transfer(id, true, options),
    removeMoveCard: (id, options) => transfer(id, false, options),
    rotateMoveCard: rotate,
    commitMove: options => send({ kind: 'commit' }, GAME_DONE, ['', ''], options),
    dispose,
  });
}
