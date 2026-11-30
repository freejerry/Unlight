import {
  QUEST_ITEM_GRANTED_REPLY, QUEST_REWARD_AWARD_REPLY, QUEST_REWARD_BASE_DICE_REPLY, QUEST_REWARD_CANDIDATES_REPLY,
  QUEST_REWARD_DECISION_REPLY, QUEST_REWARD_FINAL_REPLY, QUEST_REWARD_ROLLED_DICE_REPLY, readQuestItemReply, readQuestRewardReply,
} from './quest-data.js';

const GAME_AWARD = 8;
const GAME_CANDIDATES = 92;
const GAME_BASE_DICE = 93;
const GAME_DECISION = 94;
const GAME_ROLLED_DICE = 95;
const GAME_FINAL = 96;
const GAME_ITEM_GRANT = 98;
const GAME_SLOT_GRANT = 99;
const REQUESTS = { high: 21, low: 22, take: 23, next: 24 };
const RESPONSE_FIELDS = {
  [GAME_AWARD]: QUEST_REWARD_AWARD_REPLY,
  [GAME_CANDIDATES]: QUEST_REWARD_CANDIDATES_REPLY,
  [GAME_BASE_DICE]: QUEST_REWARD_BASE_DICE_REPLY,
  [GAME_DECISION]: QUEST_REWARD_DECISION_REPLY,
  [GAME_ROLLED_DICE]: QUEST_REWARD_ROLLED_DICE_REPLY,
  [GAME_FINAL]: QUEST_REWARD_FINAL_REPLY,
};
const REPLIES = [...Object.keys(RESPONSE_FIELDS).map(Number), GAME_ITEM_GRANT, GAME_SLOT_GRANT];
const REPLY_TIMEOUT_MS = 8_000;
const SLOT_KIND = { 6: 2, 7: 0 }; // Reward event/weapon genres and the original Binder slot kinds.
const EMPTY = Object.freeze([]);

function rewardError(kind) {
  return Object.assign(new Error(kind), { kind });
}

function sameReward(first, second) {
  return first === second || Boolean(first && second && first.genre === second.genre
    && first.id === second.id && first.amount === second.amount);
}

function waitForView(task, signal) {
  if (!signal) return task;
  return new Promise((resolve, reject) => {
    const cancel = () => reject(rewardError('cancelled'));
    signal.addEventListener('abort', cancel, { once: true });
    void task.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
    if (signal.aborted) cancel();
  });
}

function readSlotGrant(reply) {
  const inventoryId = reply.int();
  const kind = reply.int();
  const cardId = reply.int();
  reply.done();
  if (inventoryId <= 0 || cardId <= 0 || ![0, 1, 2].includes(kind)) throw new Error('Invalid Game slot grant.');
  return { inventoryId, kind, cardId };
}

/** Attach synchronously after the validated Game SC11 on its authenticated socket. */
export function observeMatchDuelReward(socket, duel, { signal, onAward } = {}) {
  if (duel?.bonus !== true || ![0, 1, 2].includes(duel.result)
      || ![duel.totalGems, duel.totalExp].every(Number.isInteger)) throw rewardError('match-duel-reward-unavailable');
  const { totalGems, totalExp } = duel;
  const listeners = new Set();
  const grants = new Map();
  let phase = 'loading';
  let round = 0;
  let rank = null;
  let choices = EMPTY;
  let baseDice = null;
  let rolledDice = null;
  let decision = null;
  let nextReward;
  let award = null;
  let claim = null;
  let pending;
  let expected = GAME_CANDIDATES;
  let timer;
  let unsubscribe;
  let snapshot = readSnapshot();

  function readSnapshot() {
    const offer = !pending && phase === 'offer';
    return Object.freeze({ phase, round, rank, choices, baseDice, rolledDice, decision, award, claim,
      items: EMPTY, canUseItem: false, canNext: offer && decision?.won !== false,
      canTake: offer, canGuess: !pending && phase === 'guess' });
  }

  function notify(listener, value) {
    try { listener(value); } catch { /* A subscriber cannot change the authenticated reward. */ }
  }

  function publish() {
    const value = snapshot = readSnapshot();
    for (const subscription of [...listeners]) if (listeners.has(subscription)) notify(subscription.listener, value);
    return value;
  }

  function settle(error) {
    const operation = pending;
    pending = undefined;
    clearTimeout(timer);
    const value = publish();
    if (error) operation?.reject(error);
    else operation?.resolve(value);
  }

  function stop() {
    unsubscribe?.();
    unsubscribe = undefined;
  }

  function uncertain() {
    if (['uncertain', 'claimed', 'closed'].includes(phase)) return;
    phase = 'uncertain';
    stop();
    settle(rewardError('match-duel-reward-uncertain'));
  }

  function getOfferedReward() {
    return decision?.won === false ? null : choices[0];
  }

  function receiveGrant(reply) {
    const offered = getOfferedReward();
    const item = reply.command === GAME_ITEM_GRANT;
    const row = item ? readQuestItemReply({ ...reply, command: QUEST_ITEM_GRANTED_REPLY }) : readSlotGrant(reply);
    // The Game peer can also report unrelated achievement awards. Count only the selected prize.
    const matches = item ? offered?.genre === 2 && row.itemId === offered.id
      : row.kind === SLOT_KIND[offered?.genre] && row.cardId === offered.id;
    if (!matches) return;
    if (grants.has(row.inventoryId) || grants.size >= offered.amount) throw new Error('Unexpected Game reward grant.');
    grants.set(row.inventoryId, Object.freeze(row));
  }

  function acceptAward(data) {
    const offered = getOfferedReward();
    if (!sameReward(data.reward, offered)) throw new Error('Game award differs from the offered reward.');
    const item = offered?.genre === 2;
    const slot = SLOT_KIND[offered?.genre] !== undefined;
    if ((item || slot) && grants.size !== offered.amount) throw new Error('Missing physical Game reward grants.');
    const physical = grants.size ? Object.freeze([...grants.values()]) : EMPTY;
    const cards = data.inventoryIds.length ? Object.freeze(data.inventoryIds.map(inventoryId =>
      Object.freeze({ inventoryId, cardId: offered.id }))) : EMPTY;
    award = Object.freeze({ ...data, cards, items: item ? physical : EMPTY, slots: slot ? physical : EMPTY });
    expected = GAME_FINAL;
    if (onAward) notify(onAward, award);
  }

  function acceptFinal(data) {
    const { reward, addPoint } = data;
    if (!sameReward(reward, award.reward) || (reward?.genre !== 0 && reward?.genre !== 1 && addPoint !== 0)
        || data.totalGems !== totalGems + (reward?.genre === 1 ? addPoint : 0)
        || data.totalExp !== totalExp + (reward?.genre === 0 ? addPoint : 0)) throw new Error('Invalid final Game reward.');
    claim = Object.freeze({ ...data, inventoryIds: award.inventoryIds });
    phase = 'claimed';
    expected = null;
    stop();
  }

  function receive(reply) {
    const { command } = reply;
    try {
      if (command === GAME_ITEM_GRANT || command === GAME_SLOT_GRANT) {
        if (pending?.action === 'take' && expected === GAME_AWARD) receiveGrant(reply);
        return;
      }
      if (command !== expected) throw new Error('Unexpected Game reward reply.');
      const data = readQuestRewardReply({ ...reply, command: RESPONSE_FIELDS[command] });
      switch (command) {
        case GAME_CANDIDATES:
          if (phase === 'loading') {
            if (!data.choices.every(Boolean)) throw new Error('Incomplete first Game offer.');
            choices = Object.freeze(data.choices);
            rank = data.rank;
          } else {
            if (!data.choices[0] || data.choices.slice(1).some(Boolean) || data.rank < rank) {
              throw new Error('Invalid continued Game offer.');
            }
            nextReward = { choice: data.choices[0], rank: data.rank };
          }
          expected = GAME_BASE_DICE;
          break;
        case GAME_BASE_DICE:
          if (phase === 'loading') {
            phase = 'offer';
          } else {
            const prior = rolledDice ?? baseDice;
            if (!data.every((eye, index) => eye === prior[index])) throw new Error('Invalid Game base dice.');
            round += 1;
            rolledDice = decision = null;
            phase = 'guess';
          }
          baseDice = data;
          expected = null;
          break;
        case GAME_ROLLED_DICE:
          rolledDice = data;
          expected = GAME_DECISION;
          break;
        case GAME_DECISION: {
          const difference = rolledDice[0] + rolledDice[1] - baseDice[0] - baseDice[1];
          const won = pending.action === 'high' ? difference >= 0 : difference <= 0;
          if (data.won !== won || data.bonus !== nextReward.rank
              || (won && (!sameReward(data.current, choices[1]) || !sameReward(data.next, nextReward.choice)))) {
            throw new Error('Invalid Game high/low outcome.');
          }
          if (won) choices = Object.freeze([data.current, ...choices.slice(2), data.next]);
          rank = data.bonus;
          decision = data;
          phase = 'offer';
          expected = null;
          break;
        }
        case GAME_AWARD:
          acceptAward(data);
          break;
        case GAME_FINAL:
          acceptFinal(data);
          break;
      }
      if (expected === null) settle();
      else publish();
    } catch {
      uncertain();
    }
  }

  function request(action, { signal, rewardRound } = {}) {
    if (signal?.aborted) return Promise.reject(rewardError('cancelled'));
    if (phase === 'uncertain') return Promise.reject(rewardError('match-duel-reward-uncertain'));
    const next = action === 'next';
    const take = action === 'take';
    const guess = action === 'high' || action === 'low';
    if (pending || rewardRound !== round || !(next ? snapshot.canNext : take ? snapshot.canTake : guess && snapshot.canGuess)) {
      return Promise.reject(rewardError('match-duel-reward-unavailable'));
    }
    try { socket.assertOpen(); } catch {
      uncertain();
      return Promise.reject(rewardError('match-duel-reward-uncertain'));
    }
    const task = new Promise((resolve, reject) => { pending = { action, resolve, reject }; });
    const operation = pending;
    phase = next ? 'opening' : take ? 'claiming' : 'rolling';
    expected = next ? GAME_CANDIDATES : take ? GAME_AWARD : GAME_ROLLED_DICE;
    timer = setTimeout(uncertain, REPLY_TIMEOUT_MS);
    try {
      socket.send(REQUESTS[action], []);
      if (pending === operation) publish();
    } catch {
      uncertain();
    }
    return waitForView(task, signal);
  }

  function dispose() {
    if (phase === 'closed') return;
    phase = 'closed';
    stop();
    signal?.removeEventListener('abort', dispose);
    for (const subscription of listeners) subscription.stop();
    settle(rewardError('cancelled'));
  }

  if (signal?.aborted) dispose();
  else {
    unsubscribe = socket.observe(REPLIES, receive);
    signal?.addEventListener('abort', dispose, { once: true });
    timer = setTimeout(uncertain, REPLY_TIMEOUT_MS);
    void socket.closed.then(uncertain);
  }

  return Object.freeze({
    get snapshot() { return snapshot; },
    subscribe(listener, { signal } = {}) {
      if (signal?.aborted || phase === 'closed' || typeof listener !== 'function') return () => {};
      const subscription = { listener, stop() {
        listeners.delete(subscription);
        signal?.removeEventListener('abort', subscription.stop);
      } };
      listeners.add(subscription);
      signal?.addEventListener('abort', subscription.stop, { once: true });
      notify(listener, snapshot);
      return subscription.stop;
    },
    next: options => request('next', options),
    guess: (action, options) => request(action, options),
    take: options => request('take', options),
    dispose,
  });
}
