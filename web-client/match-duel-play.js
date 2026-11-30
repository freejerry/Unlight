import {
  QUEST_ACTION_REFILL_REPLY, QUEST_ATTACK_PHASE_START_REPLY, QUEST_ATTACK_PHASE_FINISH_REPLY,
  QUEST_BATTLE_CARD_ADD_REPLY, QUEST_BATTLE_CARD_REMOVE_REPLY, QUEST_BATTLE_CARDS_REPLY, QUEST_BATTLE_DICE_REPLY,
  QUEST_CHARA_CHANGE_FINISH_REPLY, QUEST_CHARA_CHANGE_REPLY, QUEST_CHARA_CHANGE_START_REPLY,
  QUEST_DEAD_CHARA_CHANGE_FINISH_REPLY, QUEST_DEAD_CHARA_CHANGE_REPLY, readQuestCharaChangeReply, readQuestCombatBoundaryReply,
  QUEST_DAMAGE_REPLY, QUEST_DEFENCE_PHASE_START_REPLY, QUEST_DEFENCE_PHASE_FINISH_REPLY, QUEST_DIRECTION_REPLY,
  QUEST_DUEL_BONUS_REPLY, QUEST_DUEL_FINISH_REPLY,
  QUEST_EVENT_REFILL_REPLY, QUEST_HIT_POINT_REPLY, QUEST_MOVE_CARD_ADD_REPLY,
  QUEST_MOVE_CARD_REMOVE_REPLY, QUEST_MOVE_PHASE_FINISH_REPLY, QUEST_MOVE_PHASE_START_REPLY,
  QUEST_MOVE_RESULT_REPLY, QUEST_POINT_REWRITE_REPLY, QUEST_PUBLIC_MOVE_DISTANCE_REPLY, QUEST_TURN_REPLY,
  readQuestAttackPhaseReply, readQuestBattleCardReply, readQuestBattleCardsReply, readQuestBattleDiceReply, readQuestDamageReply,
  readQuestDefencePhaseReply, readQuestDirectionReply, readQuestDuelBonusReply, readQuestDuelFinishReply,
  readQuestHitPointReply, readQuestPointRewriteReply,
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
const GAME_CHARA_CHANGE = 20;
const BATTLE_COMMANDS = {
  attack: { add: 13, remove: 14, commit: 18 },
  defense: { add: 15, remove: 16, commit: 19 },
};
const GAME_DUEL_FINISH = 11;
const GAME_TURN = 13;
const GAME_ACTION_REFILL = 14;
const GAME_EVENT_REFILL = 15;
const GAME_MOVE_START = 16;
const GAME_MOVE_FINISH = 17;
const GAME_MOVE_RESULT = 18;
const GAME_CHANGE_START = 19;
const GAME_CHANGE_FINISH = 20;
const GAME_ATTACK_START = 21;
const GAME_ATTACK_CLOSE = 22;
const GAME_DEFENSE_START = 23;
const GAME_DEFENSE_CLOSE = 24;
const GAME_DEAD_CHANGE_START = 27;
const GAME_DEAD_CHANGE_FINISH = 28;
const GAME_COMBAT_CARDS = 25;
const GAME_COMBAT_DICE = 26;
const GAME_DIRECTION_REPLY = 30;
const GAME_ADD_REPLY = 31;
const GAME_REMOVE_REPLY = 32;
const GAME_ROTATE_REPLY = 33;
const GAME_COMBAT_ADD_REPLY = 35;
const GAME_COMBAT_REMOVE_REPLY = 36;
const GAME_DONE_REPLY = 37;
const GAME_ATTACK_DONE = 38;
const GAME_DEFENSE_DONE = 39;
const GAME_PUBLIC_DISTANCE = 40;
const GAME_HIDDEN_DISTANCE = 41;
const GAME_CHARACTER_CHANGED = 42;
const GAME_DAMAGE = 43;
const GAME_HEAL = 47;
const GAME_HP = 49;
const GAME_FEAT_SEALED = 51;
const GAME_POINTS = 52;
const GAME_POINT_REWRITE = 53;
const GAME_DUEL_BONUS = 67;
const GAME_CLEAR_CARD_LOCKS = 70;
const GAME_FEAT_ON = 77;
const GAME_FEAT_OFF = 78;
const GAME_FEAT_USED = 80;
const GAME_FIRST_ATTACK_BONUS = 1;
const GAME_KNOCKOUT_BONUS = 2;
const GAME_FEAT_BONUS = 4;
const PRECISION_SHOT_FEAT_ID = 1;
const EVARIST_LEVEL_ONE_CARD_ID = 1;
const GAME_DIRECTION_PENDING = 2;
const GAME_DIRECTION_CHANGE = 3; // Ruby DIRECTION_CHARA_CHANGE.
const RULE_1VS1 = 0;
const RULE_3VS3 = 1;
const BATTLE_TIMEOUT_TURN = 18; // Ruby BATTLE_TIMEOUT_TURN.
const HAND_ZONE = 0;
const MOVE_TABLE_ZONE = 1;
const BATTLE_TABLE_ZONE = 2;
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
  [GAME_ATTACK_START]: QUEST_ATTACK_PHASE_START_REPLY,
  [GAME_ATTACK_CLOSE]: QUEST_ATTACK_PHASE_FINISH_REPLY,
  [GAME_DEFENSE_START]: QUEST_DEFENCE_PHASE_START_REPLY,
  [GAME_DEFENSE_CLOSE]: QUEST_DEFENCE_PHASE_FINISH_REPLY,
  [GAME_COMBAT_CARDS]: QUEST_BATTLE_CARDS_REPLY,
  [GAME_COMBAT_DICE]: QUEST_BATTLE_DICE_REPLY,
  [GAME_COMBAT_ADD_REPLY]: QUEST_BATTLE_CARD_ADD_REPLY,
  [GAME_COMBAT_REMOVE_REPLY]: QUEST_BATTLE_CARD_REMOVE_REPLY,
  [GAME_DAMAGE]: QUEST_DAMAGE_REPLY,
  [GAME_HP]: QUEST_HIT_POINT_REPLY,
  [GAME_POINT_REWRITE]: QUEST_POINT_REWRITE_REPLY,
  [GAME_DUEL_BONUS]: QUEST_DUEL_BONUS_REPLY,
  [GAME_DUEL_FINISH]: QUEST_DUEL_FINISH_REPLY,
  [GAME_CHANGE_START]: QUEST_CHARA_CHANGE_START_REPLY,
  [GAME_CHANGE_FINISH]: QUEST_CHARA_CHANGE_FINISH_REPLY,
  [GAME_DEAD_CHANGE_START]: QUEST_DEAD_CHARA_CHANGE_REPLY,
  [GAME_DEAD_CHANGE_FINISH]: QUEST_DEAD_CHARA_CHANGE_FINISH_REPLY,
  [GAME_CHARACTER_CHANGED]: QUEST_CHARA_CHANGE_REPLY,
};
const CHANGE_REPLIES = [GAME_CHANGE_START, GAME_CHANGE_FINISH, GAME_DEAD_CHANGE_START, GAME_DEAD_CHANGE_FINISH, GAME_CHARACTER_CHANGED];
// These out-of-slice events affect the duel, the hand, the table, or deck stock.
const UNSUPPORTED = [4, 12, 34, 44, 45, 48, 54, 55, 56, 57, 58, 59, 60, 61, 69, 71, 72];
const COMBAT_REPLIES = [
  GAME_ATTACK_START, GAME_ATTACK_CLOSE, GAME_DEFENSE_START, GAME_DEFENSE_CLOSE, GAME_COMBAT_CARDS, GAME_COMBAT_DICE,
  GAME_COMBAT_ADD_REPLY, GAME_COMBAT_REMOVE_REPLY, GAME_ATTACK_DONE, GAME_DEFENSE_DONE, GAME_DAMAGE, GAME_HP, GAME_POINT_REWRITE,
];
const REPLIES = [
  ...NEXT_DRAW_REPLY, GAME_MOVE_FINISH, GAME_MOVE_RESULT, GAME_DIRECTION_REPLY, GAME_ADD_REPLY, GAME_REMOVE_REPLY,
  GAME_ROTATE_REPLY, GAME_DONE_REPLY, GAME_PUBLIC_DISTANCE, GAME_HIDDEN_DISTANCE, GAME_HEAL, GAME_POINTS,
  ...COMBAT_REPLIES, GAME_DUEL_BONUS, GAME_DUEL_FINISH, GAME_FEAT_SEALED, GAME_CLEAR_CARD_LOCKS,
  GAME_FEAT_ON, GAME_FEAT_OFF, GAME_FEAT_USED, ...CHANGE_REPLIES, ...UNSUPPORTED,
];
const REPLY_TIMEOUT_MS = 7_000;
const START_TIMEOUT_MS = 60_000 + REPLY_TIMEOUT_MS;
const MOVE_DURATION_MS = 120_000; // Ruby INIT_WAIT_TIME.
const COMBAT_DURATION_MS = 120_000; // Ruby BATTLE_WAIT_TIME.
const CHANGE_DURATION_MS = 120_000; // Ruby CHARA_CHANGE_WAIT_TIME.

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

function freezeReveal(reveal, opponentBackCount) {
  return Object.freeze({ ...reveal, playerCards: freezeCards(reveal.playerCards),
    opponentCards: freezeCards(reveal.opponentCards), opponentBackCount });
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
export function observeMatchDuelPlay(socket, opening, { signal, now = () => performance.now(), onFinish } = {}) {
  const multi = opening?.rule === RULE_3VS3;
  const rosterSize = multi ? 3 : 1;
  if (![RULE_1VS1, RULE_3VS3].includes(opening?.rule) || opening.multi !== multi || !/^[0-9a-f]{11}$/.test(opening.roomId)
      || opening.playerCardIds?.length !== rosterSize || opening.opponentCardIds?.length !== rosterSize
      || !opening.playerCardIds.every(id => Number.isSafeInteger(id) && id > 0)
      // Original Entrant#mask hides the foe's reserves as zero until the Game peer reveals them.
      || !opening.opponentCardIds.every((id, index) => Number.isSafeInteger(id) && (index === 0 ? id > 0 : id >= 0))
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
  let drawHandBefore = Object.freeze([]);
  let drawOpponentCountBefore = 0;
  let turn = null;
  let startDistance = opening.distance;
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
  let outcome = null;
  let pending;
  let phaseTimer;
  let unsubscribe;
  let exchange;
  let nextCombatCommand = GAME_ATTACK_START;
  let openingPoints = { player: null, opponent: null };
  let heldOpponentPoints = null;
  let combatSerial = 0;
  let firstDamageExchangeKey;
  let precisionShotReady = false;
  let pendingFeat;
  let pendingFeatBonus;
  let earnedFeatBonus = false;
  let turnDirectionReset = false;
  let playFinished = false;
  const exchangeHistory = [];
  const usedFeats = [];
  const roster = {
    player: { activeIndex: 0, cards: opening.playerCardIds.map((cardId, index) => ({ index, cardId, seedDamage: 0, hp: null, alive: true })) },
    opponent: { activeIndex: 0, cards: opening.opponentCardIds.map((cardId, index) => ({ index, cardId, seedDamage: 0, hp: null, alive: true })) },
  };
  let characterChange = null;
  let lastCharacterChange = null;
  let snapshot = readSnapshot();

  function activeCardId(player) {
    const side = roster[player ? 'player' : 'opponent'];
    return side.cards[side.activeIndex].cardId;
  }

  function canRequestCharacterChange() {
    return multi && phase === 'move' && !moveSubmitted && roster.player.cards.filter(card => card.alive).length > 1;
  }

  function characterChoices() {
    if (phase !== 'character-change' || !characterChange || characterChange.closed || characterChange.playerDone
        || characterChange.applied.player) return [];
    return roster.player.cards.filter(card => card.alive
      && (characterChange.kind === 'movement' || card.index !== roster.player.activeIndex));
  }

  function readRoster() {
    const side = ({ activeIndex, cards }) => Object.freeze({ activeIndex,
      cards: Object.freeze(cards.map(card => Object.freeze({ ...card }))) });
    return Object.freeze({ player: side(roster.player), opponent: side(roster.opponent) });
  }

  function readCharacterChange() {
    if (!characterChange) return null;
    const choice = value => value && Object.freeze({ index: value.index, cardId: value.cardId });
    const choices = characterChoices();
    const { kind, turn: changeTurn, playerDone, opponentDone, closed, requestedIndex, applied } = characterChange;
    return Object.freeze({
      kind, turn: changeTurn, playerDone, opponentDone, closed, requestedIndex,
      canSelect: requestedIndex === null && choices.length > 0, choices: Object.freeze(choices.map(choice)),
      applied: closed ? Object.freeze({ player: choice(applied.player), opponent: choice(applied.opponent) }) : null,
      ...(characterChange.sweep ? { exchangeKey: characterChange.exchangeKey, sweep: characterChange.sweep } : {}),
    });
  }

  function readExchange() {
    if (!exchange) return null;
    const { points, playerPointCards, battleTable, damage, healthEvents, hitPoints, ...current } = exchange;
    const revealedTable = current.cards?.playerCards ?? battleTable;
    const activePlayerCardIds = playerPointCards?.ids.length === revealedTable.length
      && playerPointCards.ids.every((id, index) => id === revealedTable[index].id)
      ? Object.freeze(playerPointCards.ids.filter((_, index) => ((playerPointCards.mask >>> index) & 1) !== 0)) : null;
    return Object.freeze({ ...current, points: Object.freeze({ ...points }), activePlayerCardIds,
      battleTable: freezeCards(battleTable), damage: Object.freeze(damage.slice()),
      healthEvents: Object.freeze(healthEvents.slice()), hitPoints: Object.freeze({ ...hitPoints }),
      opponentTableCount: current.phase === 'uncertain' ? null : current.opponentTableCount });
  }

  function readSnapshot() {
    const locked = phase === 'uncertain';
    return Object.freeze({
      phase, turn, encounterKey, startDistance, direction, ready, result, outcome,
      hand: freezeCards(hand), moveTable: freezeCards(moveTable), moveStartedAt, moveDurationMs: MOVE_DURATION_MS,
      moveSubmitted, opponentMoveSubmitted, movePoints: locked ? null : movePoints,
      publicMoveDistance, moveHeals: Object.freeze(moveHeals.slice()), canRequestCharacterChange: canRequestCharacterChange(),
      roster: readRoster(), characterChange: readCharacterChange(), lastCharacterChange,
      opponentHandCount: locked ? null : opponentHandCount,
      opponentMoveCount: locked || result ? null : opponentMoveCount,
      deckSize, playerEventDeckSize, opponentEventDeckSize, operation: pending?.kind ?? null,
      exchange: readExchange(), exchangeHistory: Object.freeze(exchangeHistory.slice()),
      feats: Object.freeze({ readyIds: Object.freeze(precisionShotReady ? [PRECISION_SHOT_FEAT_ID] : []),
        used: Object.freeze(usedFeats.slice()) }),
      draw: turn && Object.freeze({ turn, status: ready ? 'complete' : 'receiving',
        handBefore: drawHandBefore, opponentCountBefore: drawOpponentCountBefore,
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
    if (phase === 'uncertain' || phase === 'closed' || playFinished) return;
    phase = 'uncertain';
    precisionShotReady = false;
    if (exchange) exchange.phase = 'uncertain';
    pauseObservation();
    settle(gamePlayError('match-duel-play-uncertain'));
  }

  function watchPhase(timeout) {
    clearTimeout(phaseTimer);
    phaseTimer = setTimeout(uncertain, timeout);
  }

  function receiveTurn(fields) {
    const next = readQuestTurnReply(fields);
    if (turn === null) {
      if (next !== 1 || phase !== 'preparing' || drawIndex !== 0) throw new Error('Unexpected Game first turn.');
    } else {
      if (next !== turn + 1 || phase !== 'moved' || nextCombatCommand !== GAME_TURN
          || !turnDirectionReset || pending) throw new Error('Unexpected Game next turn.');
      exchange.phase = 'complete';
      exchange.boundary ??= 'next-turn';
      exchangeHistory.push(readExchange());
      startDistance = result.distance;
      result = null;
      exchange = null;
      precisionShotReady = false;
      turnDirectionReset = false;
      nextCombatCommand = GAME_ATTACK_START;
      direction = null;
      moveStartedAt = null;
      moveSubmitted = false;
      opponentMoveSubmitted = false;
      movePoints = null;
      publicMoveDistance = null;
      opponentMoveCount = 0;
      moveHeals.length = 0;
      moveTable.length = 0;
      drawSteps.length = 0;
      ready = null;
      phase = 'preparing';
    }
    turn = next;
    drawIndex = 1;
    drawHandBefore = freezeCards(hand);
    drawOpponentCountBefore = opponentHandCount;
    watchPhase(REPLY_TIMEOUT_MS);
    publish();
  }

  function receiveDraw(command, fields) {
    if (phase !== 'preparing' || NEXT_DRAW_REPLY[drawIndex] !== command) throw new Error('Unexpected Game draw order.');
    drawIndex += 1;
    if (command === GAME_MOVE_START) {
      readQuestMovePhaseReply(fields);
      const [action, event] = drawSteps;
      const dealt = drawSteps.flatMap(step => step.cards.map(card => {
        const isEvent = step.command === GAME_EVENT_REFILL;
        return { ...card, event: isEvent, playable: !isEvent };
      }));
      ready = Object.freeze({ turn, action, event });
      hand.push(...dealt);
      if (opponentHandCount !== null) opponentHandCount += action.opponentDrawCount + event.opponentDrawCount;
      phase = 'move';
      moveStartedAt = now();
      watchPhase(MOVE_DURATION_MS + REPLY_TIMEOUT_MS);
      settle();
      return;
    } else {
      const { cards, opponentDrawCount } = readQuestRefillReply(fields);
      const dealt = [...hand, ...drawSteps.flatMap(step => step.cards), ...cards];
      if (new Set(dealt.map(card => card.id)).size !== dealt.length) throw new Error('Repeated card in Game hand.');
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
      const sourceCount = adding ? opponentHandCount : opponentMoveCount;
      if (sourceCount !== null && index >= sourceCount) throw new Error('Invalid covered Game transfer.');
      if (opponentHandCount !== null) opponentHandCount += adding ? -1 : 1;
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
    const tableZone = phase === 'moved' ? BATTLE_TABLE_ZONE : MOVE_TABLE_ZONE;
    if ((zone !== HAND_ZONE && zone !== tableZone) || index < 0 || (player ? id <= 0 : id !== 0)) {
      throw new Error('Invalid Game rotation.');
    }
    if (!player) return; // Its new face belongs to the hidden opponent card.
    if (pending?.kind !== 'rotate' || pending.zone !== zone || pending.index !== index
        || pending.card.id !== id || pending.card.up !== up) throw new Error('Unmatched Game rotation.');
    const source = zone === HAND_ZONE ? hand : (zone === BATTLE_TABLE_ZONE ? exchange.battleTable : moveTable);
    source[index] = pending.card;
    settle();
  }

  function receiveHeal(reply) {
    const player = readBoolean(reply);
    const amount = reply.byte();
    reply.done();
    // Original Stay can acknowledge its normal recover action with zero at full HP.
    if (amount < 0) throw new Error('Invalid Game heal.');
    if (!amount) return;
    if (phase === 'moved') {
      recordCombatHealth({ kind: 'heal', player, value: amount });
      return;
    }
    if (phase !== 'settling') throw new Error('Unexpected Game movement heal.');
    if (moveHeals.length >= 8) throw new Error('Too many Game movement heals.');
    moveHeals.push(Object.freeze({ side: player ? 'player' : 'opponent', amount }));
    publish();
  }

  function receivePoints(reply) {
    const player = readBoolean(reply);
    let list;
    if (player && phase === 'moved') list = reply.string(8192, true);
    else reply.discardString(8192, true);
    const mask = reply.uint();
    const value = reply.int();
    reply.done();
    if (player && (phase === 'move' || phase === 'committing')) {
      movePoints = value;
      publish();
    }
    if (phase !== 'moved') return;

    let pointCards = null;
    if (list !== undefined && (list === '' || /^[1-9]\d*(?:,[1-9]\d*)*$/.test(list))) {
      const ids = list ? list.split(',').map(Number) : [];
      if (ids.length <= 32 && ids.every(id => id <= 0x7fffffff) && new Set(ids).size === ids.length
          && (ids.length === 32 || (mask >>> ids.length) === 0)) pointCards = { ids, mask };
    }
    const side = player ? 'player' : 'opponent';
    if (!exchange || exchange.dice) {
      openingPoints[side] = value;
      if (player) openingPoints.playerPointCards = pointCards;
      return;
    }
    const role = currentBattleRole();
    if (!player && (role === 'attack' ? !exchange.playerAttacks : role === 'defense' && exchange.playerAttacks)) {
      // The closing SC52 precedes the drop-phase command that reveals this table.
      heldOpponentPoints = value;
      return;
    }
    if (player) exchange.playerPointCards = pointCards;
    exchange.points[side] = value;
    publish();
  }

  function openCombat(playerAttacks) {
    const index = exchange ? 2 : 1;
    const expectedAttacker = exchange ? !exchange.playerAttacks : result.playerInitiative;
    if (playerAttacks !== expectedAttacker) {
      throw new Error('Invalid Game initiative.');
    }
    if (exchange) {
      if (!exchange.dice) throw new Error('Game exchange ended before the ordinary dice.');
      exchange.phase = 'complete';
      exchange.boundary = 'next-attack';
      exchangeHistory.push(readExchange());
    }
    const { player, opponent, playerPointCards } = openingPoints;
    precisionShotReady = false;
    heldOpponentPoints = null;
    exchange = {
      key: `${turn}:${index}`, turn, index, phase: playerAttacks ? 'attack' : 'awaiting-defense', playerAttacks,
      submitted: false, opponentSubmitted: false, inputAvailable: true, boundary: null,
      attackStartedAt: now(), defenceStartedAt: null, durationMs: COMBAT_DURATION_MS,
      battleTable: [], opponentTableCount: 0, points: { player, opponent }, playerPointCards,
      attackCards: null, defenceCards: null, cards: null, dice: null, bonus: null, featBonus: null, knockoutBonus: null,
      damage: [], healthEvents: [], hitPoints: { player: null, opponent: null },
    };
    openingPoints = { player: null, opponent: null };
    nextCombatCommand = GAME_ATTACK_CLOSE;
    watchPhase(COMBAT_DURATION_MS + REPLY_TIMEOUT_MS);
    publish();
  }

  function currentBattleRole() {
    if (nextCombatCommand === GAME_ATTACK_CLOSE) return 'attack';
    if (nextCombatCommand === GAME_DEFENSE_CLOSE) return 'defense';
    return null;
  }

  function isPrecisionShotActor(player) {
    return phase === 'moved' && exchange?.playerAttacks === player && activeCardId(player) === EVARIST_LEVEL_ONE_CARD_ID
      && (result.distance === 2 || result.distance === 3);
  }

  function receiveFeat(command, reply) {
    const used = command === GAME_FEAT_USED;
    const player = !used || readBoolean(reply);
    const featId = reply.int();
    reply.done();
    if (featId <= 0) throw new Error('Invalid Game feat ID.');
    if (used) {
      if (featId !== PRECISION_SHOT_FEAT_ID || !isPrecisionShotActor(player)
          || nextCombatCommand !== GAME_COMBAT_CARDS || pendingFeat) throw new Error('Unexpected Game feat use.');
      // Retain SC80's order, but wait for the final card receipt before starting the effect.
      const presentationOrder = ++combatSerial;
      pendingFeat = Object.freeze({ featId, player, turn, exchangeKey: exchange.key,
        sequence: presentationOrder, presentationOrder });
    } else {
      if (featId !== PRECISION_SHOT_FEAT_ID || activeCardId(true) !== EVARIST_LEVEL_ONE_CARD_ID) return;
      if (command === GAME_FEAT_ON && (!isPrecisionShotActor(true) || currentBattleRole() !== 'attack')) {
        throw new Error('Unexpected Game feat readiness.');
      }
    }
    if (!player) return;
    const ready = command === GAME_FEAT_ON;
    if (precisionShotReady === ready) return;
    precisionShotReady = ready;
    publish();
  }

  function receiveCombatTransfer(command, fields) {
    const { player, index, id } = readQuestBattleCardReply(fields);
    const role = currentBattleRole();
    if (!role || player !== (role === 'attack' ? exchange.playerAttacks : !exchange.playerAttacks)) {
      throw new Error('Invalid Game combat transfer side.');
    }
    const adding = command === GAME_COMBAT_ADD_REPLY;
    if (!player) {
      if (index < 0) return;
      const sourceCount = adding ? opponentHandCount : exchange.opponentTableCount;
      if (sourceCount === 0) throw new Error('Invalid covered Game combat transfer.');
      exchange.opponentTableCount += adding ? 1 : -1;
      if (opponentHandCount !== null) opponentHandCount += adding ? -1 : 1;
      publish();
      return;
    }
    if (pending?.kind !== (adding ? 'add' : 'remove') || pending.role !== role) {
      throw new Error('Unmatched Game combat transfer.');
    }
    if (index === -1) {
      settle(gamePlayError('match-duel-card-rejected'));
      return;
    }
    if (pending.card.id !== id) throw new Error('Invalid Game combat transfer echo.');
    const [source, destination] = adding ? [hand, exchange.battleTable] : [exchange.battleTable, hand];
    source.splice(pending.index, 1);
    destination.push(pending.card);
    settle();
  }

  function receiveCombatDone(command, reply) {
    const player = readBoolean(reply);
    reply.done();
    const role = command === GAME_ATTACK_DONE ? 'attack' : 'defense';
    if (currentBattleRole() !== role || player !== (role === 'attack' ? exchange.playerAttacks : !exchange.playerAttacks)) {
      throw new Error('Invalid Game combat Done side.');
    }
    if (player) {
      if (pending?.kind !== 'commit' || pending.role !== role) throw new Error('Unmatched Game combat Done.');
      exchange.submitted = true;
    } else exchange.opponentSubmitted = true;
    publish();
  }

  function receiveCombatReveal(command, fields) {
    const reveal = readQuestBattleCardsReply(fields);
    const combined = [...reveal.playerCards, ...reveal.opponentCards];
    if (new Set(combined.map(card => card.id)).size !== combined.length || !sameCards(exchange.battleTable, reveal.playerCards)
        || reveal.opponentCards.some(card => hand.some(held => held.id === card.id))) {
      throw new Error('Invalid Game combat reveal.');
    }
    if (reveal.opponentCards.length !== exchange.opponentTableCount) throw new Error('Invalid Game combat opponent count.');
    if (command === GAME_ATTACK_CLOSE) {
      const inactive = exchange.playerAttacks ? reveal.opponentCards : reveal.playerCards;
      if (inactive.length) throw new Error('Game revealed a defense hand before defense.');
      exchange.attackCards = freezeReveal(reveal, exchange.opponentTableCount);
      if (!exchange.playerAttacks && heldOpponentPoints !== null) exchange.points.opponent = heldOpponentPoints;
      exchange.phase = 'awaiting-defense';
      nextCombatCommand = GAME_DEFENSE_START;
    } else if (command === GAME_DEFENSE_CLOSE) {
      const attackCards = exchange.playerAttacks ? reveal.playerCards : reveal.opponentCards;
      const prior = exchange.playerAttacks ? exchange.attackCards.playerCards : exchange.attackCards.opponentCards;
      if (!sameCards(prior, attackCards)) throw new Error('Game attack changed during ordinary defense.');
      exchange.defenceCards = freezeReveal(reveal, exchange.opponentTableCount);
      if (exchange.playerAttacks && heldOpponentPoints !== null) exchange.points.opponent = heldOpponentPoints;
      exchange.phase = 'resolving';
      nextCombatCommand = GAME_COMBAT_CARDS;
    } else {
      if (!sameCards(exchange.defenceCards.opponentCards, reveal.opponentCards)) throw new Error('Game final opponent table changed.');
      if (pendingFeatBonus && !pendingFeat?.player) throw new Error('Game feat bonus without a matching use.');
      if (pendingFeat) usedFeats.push(pendingFeat);
      if (pendingFeatBonus) {
        exchange.featBonus = pendingFeatBonus;
        earnedFeatBonus = true;
      }
      pendingFeat = undefined;
      pendingFeatBonus = undefined;
      precisionShotReady = false;
      exchange.cards = freezeReveal(reveal, exchange.opponentTableCount);
      exchange.opponentTableCount = null;
      exchange.battleTable.length = 0;
      nextCombatCommand = GAME_COMBAT_DICE;
    }
    heldOpponentPoints = null;
    watchPhase(REPLY_TIMEOUT_MS);
    if (pending?.kind === 'commit') settle();
    else if (pending) throw new Error('Game combat closed during a card edit.');
    else publish();
  }

  function recordCombatHealth(event) {
    if (!exchange?.dice || event.value < 0 || exchange.healthEvents.length >= 16) throw new Error('Unexpected Game combat HP.');
    const side = event.player ? 'player' : 'opponent';
    const presentationOrder = ++combatSerial;
    if (event.kind === 'absolute') exchange.hitPoints[side] = event.value;
    if (event.kind === 'damage') {
      if (event.value > 0) firstDamageExchangeKey ??= exchange.key;
      exchange.damage.push(Object.freeze({ player: event.player, damage: event.value,
        nonHostile: event.nonHostile, presentationOrder }));
    }
    exchange.healthEvents.push(Object.freeze({ ...event, beforeReveal: false, presentationOrder }));
    const party = roster[side];
    const active = party.cards[party.activeIndex];
    // Each Game seat starts undamaged. Damage and heal receipts keep the original running total for reserves.
    if (event.kind === 'absolute') active.hp = event.value;
    else {
      const delta = event.kind === 'damage' ? event.value : -event.value;
      active.seedDamage = Math.max(0, active.seedDamage + delta);
      if (active.hp !== null) active.hp = Math.max(0, active.hp - delta);
    }
    publish();
  }

  function openCharacterChange(kind, state) {
    characterChange = {
      kind, turn, playerDone: state.playerDone, opponentDone: state.opponentDone, closed: false,
      requestedIndex: null, applied: { player: null, opponent: null },
    };
    phase = 'character-change';
    watchPhase(CHANGE_DURATION_MS + REPLY_TIMEOUT_MS);
  }

  function receiveCharacterBoundary(command, fields) {
    const state = readQuestCombatBoundaryReply(fields, { includeOpponentCards: true });
    if (!multi) throw new Error('Game character change outside 3vs3.');
    if (command === GAME_CHANGE_START) {
      if (phase !== 'moved' || exchange || nextCombatCommand !== GAME_ATTACK_START || pending
          || (state.playerDone && state.opponentDone)) throw new Error('Unexpected Game character change.');
      openCharacterChange('movement', state);
      publish();
      return;
    }
    if (command === GAME_DEAD_CHANGE_START) {
      if (phase !== 'moved' || !exchange?.dice || pending || (state.playerDone && state.opponentDone)
          || ![GAME_ATTACK_START, GAME_TURN].includes(nextCombatCommand)) throw new Error('Unexpected Game defeated change.');
      for (const [side, done] of [['player', state.playerDone], ['opponent', state.opponentDone]]) {
        if (done) continue;
        const party = roster[side];
        Object.assign(party.cards[party.activeIndex], { hp: 0, alive: false });
      }
      const discarded = new Set(state.playerCards);
      for (let index = hand.length - 1; index >= 0; index--) if (discarded.has(hand[index].id)) hand.splice(index, 1);
      exchange.phase = 'complete';
      exchange.boundary = 'character-change';
      exchange.inputAvailable = false;
      openCharacterChange('defeated', state);
      characterChange.exchangeKey = exchange.key;
      characterChange.sweep = Object.freeze({ playerCardIds: Object.freeze(state.playerCards.slice()),
        opponentCardCount: state.opponentCards.length, opponentCardIds: Object.freeze(state.opponentCards.slice()) });
      publish();
      return;
    }
    const expected = characterChange?.kind === 'movement' ? GAME_CHANGE_FINISH : GAME_DEAD_CHANGE_FINISH;
    const { applied, playerDone, opponentDone } = characterChange ?? {};
    if (phase !== 'character-change' || characterChange.closed || command !== expected
        || (!playerDone && !applied.player) || (!opponentDone && !applied.opponent)) {
      throw new Error('Unexpected Game character change finish.');
    }
    characterChange.closed = true;
    for (const side of ['player', 'opponent']) {
      const update = applied[side];
      if (!update) continue;
      const party = roster[side];
      const selected = party.cards[update.index];
      if (selected.cardId !== update.cardId) {
        // The original foe seat was masked until this change disclosed it.
        if (side === 'player' || selected.cardId !== 0) throw new Error('Game changed a known character.');
        selected.cardId = update.cardId;
      }
      if (side === 'player' && party.activeIndex !== update.index) precisionShotReady = false;
      party.activeIndex = update.index;
    }
    const freezeChoice = value => value && Object.freeze({ index: value.index, cardId: value.cardId });
    lastCharacterChange = Object.freeze({ kind: characterChange.kind, turn: characterChange.turn,
      player: freezeChoice(applied.player), opponent: freezeChoice(applied.opponent) });
    const action = pending?.kind === 'character' ? pending : null;
    characterChange = null;
    phase = 'moved';
    nextCombatCommand = expected === GAME_CHANGE_FINISH ? GAME_ATTACK_START : GAME_TURN;
    watchPhase(REPLY_TIMEOUT_MS);
    if (action) {
      if (applied.player?.index === action.index) settle();
      else settle(gamePlayError('match-duel-character-overridden'));
    } else publish();
  }

  function receiveChangedCharacter(fields) {
    const update = readQuestCharaChangeReply(fields);
    if (phase !== 'character-change' || characterChange.closed) throw new Error('Game character outside its change phase.');
    const side = update.player ? 'player' : 'opponent';
    const card = roster[side].cards[update.index];
    const done = characterChange[update.player ? 'playerDone' : 'opponentDone'];
    // The phase finish repeats the current actor of a side that had nothing to change.
    const unchanged = done && update.index === roster[side].activeIndex;
    if (!card?.alive || (done && !unchanged) || (!done && characterChange.kind === 'defeated' && update.index === roster[side].activeIndex)
        || (side === 'player' ? card.cardId !== update.cardId : card.cardId !== 0 && card.cardId !== update.cardId)
        || characterChange.applied[side]) throw new Error('Invalid Game character change.');
    characterChange.applied[side] = { index: update.index, cardId: update.cardId };
    if (update.player && pending?.kind === 'character' && pending.index !== update.index) {
      throw new Error('Unmatched Game character change.');
    }
    publish();
  }

  function receiveDuelFinish(fields) {
    const duel = Object.freeze(readQuestDuelFinishReply(fields, { awards: true }));
    const { result, bonus, ...payout } = duel;
    const defender = roster[exchange?.playerAttacks ? 'opponent' : 'player'];
    // A knockout finish follows damage that leaves the defender without a living reserve.
    const knockout = exchange?.dice && exchange.damage.some(({ damage }) => damage > 0)
      && result === (exchange.playerAttacks ? 0 : 1)
      && defender.cards.every(card => card.index === defender.activeIndex || !card.alive);
    // Ruby MultiDuel#finish_game also closes the last turn by total HP, which may be a draw.
    const timeUp = turn === BATTLE_TIMEOUT_TURN && exchange?.index === 2 && exchange.dice && nextCombatCommand === GAME_TURN;
    if (phase !== 'moved' || pending || !(knockout || timeUp) || !bonus || Object.values(payout).some(value => value < 0)) {
      throw new Error('Unexpected Game ordinary duel finish.');
    }
    exchange.duelFinish = duel;
    exchange.finishReason = knockout ? 'knockout' : 'time-up';
    exchange.phase = 'terminal';
    exchange.boundary = 'terminal';
    exchange.inputAvailable = false;
    exchangeHistory.push(readExchange());
    outcome = Object.freeze({ state: 'bonus-pending', duel, receipt: null, canReturn: false });
    phase = 'terminal';
    nextCombatCommand = null;
    playFinished = true;
    pauseObservation();
    snapshot = readSnapshot();
    // The owner can attach the reward observer before the next frame on this Game peer.
    try { onFinish?.(duel); } catch { /* The combat announcement remains verified on this peer. */ }
    publish();
  }

  function receiveCombat(command, reply, fields) {
    if (command === GAME_ATTACK_START) {
      if (nextCombatCommand !== command) throw new Error('Unexpected Game attack.');
      openCombat(readQuestAttackPhaseReply(fields));
      return;
    }
    if (!exchange) throw new Error('Game combat reply before attack.');
    if (command === GAME_COMBAT_ADD_REPLY || command === GAME_COMBAT_REMOVE_REPLY) {
      receiveCombatTransfer(command, fields);
    } else if (command === GAME_ATTACK_DONE || command === GAME_DEFENSE_DONE) {
      receiveCombatDone(command, reply);
    } else if (command === GAME_DAMAGE) {
      const { player, damage, nonHostile } = readQuestDamageReply(fields);
      if (player === exchange.playerAttacks || nonHostile || exchange.damage.length) {
        throw new Error('Unexpected Game ordinary damage receipt.');
      }
      recordCombatHealth({ kind: 'damage', player, value: damage, nonHostile });
    } else if (command === GAME_HP) {
      const { player, hp } = readQuestHitPointReply(fields);
      recordCombatHealth({ kind: 'absolute', player, value: hp });
    } else if (command === GAME_POINT_REWRITE) {
      const { player, value } = readQuestPointRewriteReply(fields);
      if (exchange.dice) throw new Error('Unexpected Game resolved point rewrite.');
      exchange.points[player ? 'player' : 'opponent'] = value;
      publish();
    } else if (command !== nextCombatCommand) {
      throw new Error('Unexpected Game combat boundary.');
    } else if (command === GAME_DEFENSE_START) {
      const playerDefends = readQuestDefencePhaseReply(fields);
      if (playerDefends === exchange.playerAttacks) throw new Error('Invalid Game defense side.');
      exchange.phase = playerDefends ? 'defense' : 'resolving';
      exchange.defenceStartedAt = now();
      exchange.submitted = false;
      exchange.opponentSubmitted = false;
      nextCombatCommand = GAME_DEFENSE_CLOSE;
      watchPhase(COMBAT_DURATION_MS + REPLY_TIMEOUT_MS);
      publish();
    } else if (command === GAME_COMBAT_DICE) {
      const dice = readQuestBattleDiceReply(fields);
      if (dice.playerAttacks !== exchange.playerAttacks) throw new Error('Invalid Game dice side.');
      exchange.dice = Object.freeze({ ...dice, attackDice: Object.freeze(dice.attackDice),
        defenceDice: Object.freeze(dice.defenceDice), presentationOrder: ++combatSerial });
      nextCombatCommand = exchange.index === 1 ? GAME_ATTACK_START : GAME_TURN;
      watchPhase(REPLY_TIMEOUT_MS);
      publish();
    } else receiveCombatReveal(command, fields);
  }

  function receive(reply) {
    const command = reply.command;
    const fields = { ...reply, command: FIELD_COMMANDS[command] };
    try {
      if (command === GAME_TURN) {
        receiveTurn(fields);
        return;
      }
      if (command === GAME_CHARACTER_CHANGED) {
        receiveChangedCharacter(fields);
        return;
      }
      if (CHANGE_REPLIES.includes(command)) {
        receiveCharacterBoundary(command, fields);
        return;
      }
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
        watchPhase(REPLY_TIMEOUT_MS);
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
      if (command === GAME_POINTS) {
        receivePoints(reply);
        return;
      }
      if (command === GAME_DUEL_BONUS) {
        const bonus = readQuestDuelBonusReply(fields);
        if (bonus.type === GAME_FEAT_BONUS && isPrecisionShotActor(true) && nextCombatCommand === GAME_COMBAT_CARDS) {
          if (bonus.value !== 1 || earnedFeatBonus || pendingFeatBonus || pendingFeat) {
            throw new Error('Unexpected Game feat bonus.');
          }
          pendingFeatBonus = Object.freeze({ ...bonus, presentationOrder: ++combatSerial });
        } else if (bonus.type === GAME_KNOCKOUT_BONUS && exchange?.dice && exchange.playerAttacks) {
          const damage = exchange.damage[0]?.damage;
          if (exchange.knockoutBonus || !damage || bonus.value !== Math.floor(damage / 2)) {
            throw new Error('Unexpected Game knockout bonus.');
          }
          exchange.knockoutBonus = Object.freeze({ ...bonus, presentationOrder: ++combatSerial });
          publish();
        } else if (exchange?.dice && exchange.playerAttacks && exchange.key === firstDamageExchangeKey
            && !exchange.bonus && bonus.type === GAME_FIRST_ATTACK_BONUS && bonus.value === 1) {
          exchange.bonus = Object.freeze({ ...bonus, presentationOrder: ++combatSerial });
          publish();
        }
        return;
      }
      if (command === GAME_DUEL_FINISH) {
        receiveDuelFinish(fields);
        return;
      }
      if (command === GAME_FEAT_SEALED) {
        const player = readBoolean(reply);
        reply.done();
        if (player && precisionShotReady) {
          precisionShotReady = false;
          publish();
        }
        return;
      }
      if (command === GAME_FEAT_ON || command === GAME_FEAT_OFF || command === GAME_FEAT_USED) {
        receiveFeat(command, reply);
        return;
      }
      if (command === GAME_CLEAR_CARD_LOCKS) {
        reply.done();
        if (phase !== 'moved' || nextCombatCommand !== GAME_TURN || turnDirectionReset) {
          throw new Error('Unexpected Game round card lock reset.');
        }
        // At this boundary there are no projected card locks or open selections.
        return;
      }
      if (command === GAME_DIRECTION_REPLY && phase === 'moved') {
        const update = readQuestDirectionReply(fields);
        if (nextCombatCommand !== GAME_TURN || turnDirectionReset || !update.player
            || update.direction !== GAME_DIRECTION_PENDING) throw new Error('Unexpected Game turn direction reset.');
        turnDirectionReset = true;
        return;
      }
      if (phase === 'moved' && (COMBAT_REPLIES.includes(command) || command === GAME_ROTATE_REPLY)) {
        if (command === GAME_ROTATE_REPLY) receiveRotation(reply);
        else receiveCombat(command, reply, fields);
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
    const { signal, moveTurn, encounterKey: key, exchangeKey } = options;
    if (signal?.aborted) return Promise.reject(gamePlayError('cancelled'));
    const starting = action.kind === 'ready';
    const battle = Boolean(action.role);
    const activeSince = battle ? (action.role === 'attack' ? exchange?.attackStartedAt : exchange?.defenceStartedAt) : moveStartedAt;
    const choosing = action.kind === 'character';
    const available = choosing ? characterChoices().some(card => card.index === action.index)
      && characterChange.requestedIndex === null
      : battle ? phase === 'moved' && exchange?.inputAvailable && exchange.phase === action.role
      && exchange.key === exchangeKey && !exchange.submitted : phase === (starting ? 'opening' : 'move');
    if (pending || !available || (!starting && !choosing && now() - activeSince >= (battle ? COMBAT_DURATION_MS : MOVE_DURATION_MS))
        || (key !== undefined && key !== encounterKey) || (moveTurn !== undefined && moveTurn !== turn)) {
      return Promise.reject(gamePlayError('match-duel-play-unavailable'));
    }
    try { socket.assertOpen(); } catch { return Promise.reject(gamePlayError('match-duel-play-unavailable')); }
    const task = new Promise((resolve, reject) => { pending = { ...action, resolve, reject }; });
    const observed = waitForView(task, signal);
    if (starting) {
      phase = 'preparing';
      watchPhase(START_TIMEOUT_MS);
    } else if (action.kind === 'commit') {
      if (battle) exchange.phase = 'committing';
      else phase = 'committing';
    } else if (choosing) {
      // Ruby confirms the choice with SC42 at once, but only SC20/SC28 completes the phase.
      characterChange.requestedIndex = action.index;
    } else pending.timer = setTimeout(uncertain, REPLY_TIMEOUT_MS);
    try {
      socket.send(command, fields);
      publish();
    } catch {
      uncertain();
    }
    return observed;
  }

  function transfer(id, adding, options, role) {
    const source = adding ? hand : (role ? exchange.battleTable : moveTable);
    const index = source.findIndex(card => card.id === id);
    if (index < 0 || index > 127 || source[index].event || (options?.up !== undefined && typeof options.up !== 'boolean')) {
      return Promise.reject(gamePlayError('match-duel-card-unavailable'));
    }
    const card = adding ? { ...source[index], up: options?.up ?? source[index].up } : source[index];
    const wireIndex = role === 'defense' && adding ? 0 : index;
    const fields = [id, signedByte(wireIndex)];
    if (adding) fields.push(signedByte(card.up ? 1 : 0));
    const kind = adding ? 'add' : 'remove';
    const command = role ? BATTLE_COMMANDS[role][kind] : (adding ? GAME_ADD_CARD : GAME_REMOVE_CARD);
    return send({ kind, index, card, role }, command, fields, options);
  }

  function rotate(id, options, role) {
    const handIndex = hand.findIndex(card => card.id === id);
    const zone = handIndex >= 0 ? HAND_ZONE : (role ? BATTLE_TABLE_ZONE : MOVE_TABLE_ZONE);
    const source = zone === HAND_ZONE ? hand : (role ? exchange.battleTable : moveTable);
    const index = zone === HAND_ZONE ? handIndex : source.findIndex(card => card.id === id);
    if (index < 0 || index > 127 || source[index].event) return Promise.reject(gamePlayError('match-duel-card-unavailable'));
    const card = { ...source[index], up: !source[index].up };
    const fields = [id, signedByte(zone), signedByte(index), signedByte(card.up ? 1 : 0)];
    return send({ kind: 'rotate', zone, index, card, role }, GAME_ROTATE_CARD, fields, options);
  }

  function battleAction(kind, id, options) {
    const role = currentBattleRole();
    if (!exchange?.inputAvailable || !role) return Promise.reject(gamePlayError('match-duel-play-unavailable'));
    if (kind === 'commit') return send({ kind, role }, BATTLE_COMMANDS[role].commit, ['', ''], options);
    if (kind === 'rotate') return rotate(id, options, role);
    return transfer(id, kind === 'add', options, role);
  }

  function dispose() {
    if (phase === 'closed') return;
    phase = 'closed';
    precisionShotReady = false;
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
      if (![-1, 0, 1].includes(direction) && !(direction === GAME_DIRECTION_CHANGE && canRequestCharacterChange())) {
        return Promise.reject(gamePlayError('match-duel-play-unavailable'));
      }
      return send({ kind: 'direction', direction }, GAME_DIRECTION, [signedByte(direction)], options);
    },
    addMoveCard: (id, options) => transfer(id, true, options),
    removeMoveCard: (id, options) => transfer(id, false, options),
    rotateMoveCard: (id, options) => rotate(id, options),
    commitMove: options => send({ kind: 'commit' }, GAME_DONE, ['', ''], options),
    chooseCharacter(index, options) {
      if (!Number.isInteger(index) || index < 0 || index >= rosterSize) return Promise.reject(gamePlayError('match-duel-play-unavailable'));
      return send({ kind: 'character', index }, GAME_CHARA_CHANGE, [signedByte(index)], options);
    },
    addBattleCard: (id, options) => battleAction('add', id, options),
    removeBattleCard: (id, options) => battleAction('remove', id, options),
    rotateBattleCard: (id, options) => battleAction('rotate', id, options),
    commitBattle: options => battleAction('commit', undefined, options),
    dispose,
  });
}
