import {
  QUEST_ERROR_REPLY, QUEST_ITEM_CONSUMED_REPLY, QUEST_ITEM_GRANTED_REPLY, QUEST_REWARD_AWARD_REPLY,
  QUEST_REWARD_BASE_DICE_REPLY, QUEST_REWARD_CANDIDATES_REPLY, QUEST_REWARD_DECISION_REPLY, QUEST_REWARD_FINAL_REPLY,
  QUEST_REWARD_ROLLED_DICE_REPLY, readQuestErrorReply, readQuestItemReply, readQuestRewardReply,
} from './quest-data.js';

const GAME_ERROR = 4;
const GAME_AWARD = 8;
const GAME_CANDIDATES = 92;
const GAME_BASE_DICE = 93;
const GAME_DECISION = 94;
const GAME_ROLLED_DICE = 95;
const GAME_FINAL = 96;
const GAME_ITEM_USED = 97;
const GAME_ITEM_GRANT = 98;
const GAME_SLOT_GRANT = 99;
const GAME_ITEM_MISSING = 72;
const REQUESTS = { high: 21, low: 22, take: 23, next: 24, item: 25 };
const RESPONSE_FIELDS = {
  [GAME_AWARD]: QUEST_REWARD_AWARD_REPLY,
  [GAME_CANDIDATES]: QUEST_REWARD_CANDIDATES_REPLY,
  [GAME_BASE_DICE]: QUEST_REWARD_BASE_DICE_REPLY,
  [GAME_DECISION]: QUEST_REWARD_DECISION_REPLY,
  [GAME_ROLLED_DICE]: QUEST_REWARD_ROLLED_DICE_REPLY,
  [GAME_FINAL]: QUEST_REWARD_FINAL_REPLY,
};
const REPLIES = [...Object.keys(RESPONSE_FIELDS).map(Number), GAME_ERROR, GAME_ITEM_USED, GAME_ITEM_GRANT, GAME_SLOT_GRANT];
const REPLY_TIMEOUT_MS = 8_000;
const SLOT_KIND = { 6: 2, 7: 0 }; // Reward event/weapon genres and the original Binder slot kinds.
// AvatarItem#use's effect table for the bonus-game items (kind 2), keyed by AvatarItems master ID: null rerolls
// (reward_dice_reroll), a number is the largest dice difference reward_dice_amend lets the game go on with.
// Besides the clover, white heathers and skip star, the cookies, vote tickets, chocolates, macarons and the
// green marble all amend by 3.
const AMEND_THREE = [[140, 147], [171, 212], [301, 351], [402, 477], [484, 489], [492, 497], [606, 606]];
export const BONUS_ITEM_EFFECTS = new Map([[4, null], [5, 1], [6, 3], [7, 5], [8, 12],
  ...AMEND_THREE.flatMap(([first, last]) => Array.from({ length: last - first + 1 }, (_, index) => [first + index, 3]))]);
const EMPTY = Object.freeze([]);

function rewardError(kind, code) {
  return Object.assign(new Error(kind), { kind, ...(code === undefined ? {} : { code }) });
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
export function observeMatchDuelReward(socket, duel, { signal, onAward, itemInventory } = {}) {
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
  let itemUse = null;
  let itemBaseDiceReceived = false;
  let nextReward;
  let award = null;
  let claim = null;
  let pending;
  let expected = GAME_CANDIDATES;
  let timer;
  let unsubscribe;
  let snapshot = readSnapshot();

  function readItems(usable) {
    if (!itemInventory) return EMPTY;
    const rows = itemInventory.available();
    return Object.freeze(rows.filter(({ inventoryId, itemId, state }) => BONUS_ITEM_EFFECTS.has(itemId)
      && Number.isInteger(inventoryId) && inventoryId > 0 && inventoryId <= 0x7fffffff
      && (state === undefined || state === 0)).map(({ inventoryId, itemId, blocked }) => {
      const maximumDifference = BONUS_ITEM_EFFECTS.get(itemId);
      return Object.freeze({ inventoryId, itemId, maximumDifference, kind: maximumDifference === null ? 'reroll' : 'amend',
        usable: usable && !blocked });
    }));
  }

  function readSnapshot() {
    const offer = !pending && phase === 'offer';
    const items = readItems(offer && decision?.won === false);
    return Object.freeze({ phase, round, rank, choices, baseDice, rolledDice, decision, award, claim,
      items, itemUse, itemBaseDiceReceived, canUseItem: items.some(item => item.usable), canNext: offer && decision?.won !== false,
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
    operation?.stopWaitingForView?.();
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
    quarantineItemUse();
    phase = 'uncertain';
    stop();
    settle(rewardError('match-duel-reward-uncertain'));
  }

  function quarantineItemUse() {
    if (pending?.action !== 'item') return;
    if (!pending.dispatched) pending.controller?.abort();
    else if (!pending.consumed) itemInventory.block(pending.item.inventoryId);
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

  function acceptDecision(data, won) {
    if (data.won !== won || data.bonus !== nextReward.rank
        || (won && (!sameReward(data.current, choices[1]) || !sameReward(data.next, nextReward.choice)))) {
      throw new Error('Invalid Game high/low outcome.');
    }
    if (won) choices = Object.freeze([data.current, ...choices.slice(2), data.next]);
    rank = data.bonus;
    decision = data;
    phase = 'offer';
    expected = null;
  }

  function rejectItem(kind, code) {
    phase = 'offer';
    expected = null;
    settle(rewardError(kind, code));
  }

  function receiveItem(reply) {
    const { command } = reply;
    const operation = pending;
    if (!operation.dispatched) throw new Error('Game item receipt before request.');
    if (command === GAME_ERROR) {
      const code = readQuestErrorReply({ ...reply, command: QUEST_ERROR_REPLY });
      if (expected !== GAME_ITEM_USED || code !== GAME_ITEM_MISSING) throw new Error('Unexpected Game item error.');
      itemInventory.block(operation.item.inventoryId);
      rejectItem('match-duel-reward-item-rejected', code);
      return;
    }
    if (command !== expected) throw new Error('Unexpected Game item receipt order.');
    if (command === GAME_ITEM_USED) {
      const { inventoryId } = readQuestItemReply({ ...reply, command: QUEST_ITEM_CONSUMED_REPLY });
      const { itemId, kind } = operation.item;
      if (inventoryId !== operation.item.inventoryId) throw new Error('Wrong Game reward item consumed.');
      operation.consumed = true;
      itemUse = Object.freeze({ inventoryId, itemId, kind });
      itemBaseDiceReceived = false;
      itemInventory.consume(inventoryId);
      expected = GAME_BASE_DICE;
    } else if (command === GAME_BASE_DICE) {
      const dice = readQuestRewardReply({ ...reply, command: QUEST_REWARD_BASE_DICE_REPLY });
      if (!dice.every((eye, index) => eye === rolledDice[index])) throw new Error('Invalid Game item base dice.');
      operation.dice = dice;
      itemBaseDiceReceived = true;
      if (operation.item.kind === 'amend') expected = GAME_DECISION;
      else {
        baseDice = dice;
        round += 1;
        rolledDice = decision = null;
        phase = 'guess';
        expected = null;
      }
    } else {
      const data = readQuestRewardReply({ ...reply, command: QUEST_REWARD_DECISION_REPLY });
      acceptDecision(data, true);
      baseDice = operation.dice;
    }
    if (expected === null) settle();
    else publish();
  }

  function receive(reply) {
    const { command } = reply;
    try {
      if (command === GAME_ITEM_GRANT || command === GAME_SLOT_GRANT) {
        if (pending?.action === 'take' && expected === GAME_AWARD) receiveGrant(reply);
        return;
      }
      if (pending?.action === 'item') return receiveItem(reply);
      if (command === GAME_ERROR) return;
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
          acceptDecision(data, won);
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

  function useItem(inventoryId, { signal: viewSignal, rewardRound } = {}) {
    if (viewSignal?.aborted) return Promise.reject(rewardError('cancelled'));
    if (phase === 'uncertain') return Promise.reject(rewardError('match-duel-reward-uncertain'));
    const matches = readItems(!pending && phase === 'offer' && decision?.won === false)
      .filter(item => item.inventoryId === inventoryId && item.usable);
    if (rewardRound !== round || matches.length !== 1) return Promise.reject(rewardError('match-duel-reward-item-unavailable'));
    const [item] = matches;
    const difference = Math.abs(baseDice[0] + baseDice[1] - rolledDice[0] - rolledDice[1]);
    const needsFence = item.maximumDifference !== null && difference > item.maximumDifference;
    if (needsFence && !itemInventory.fence) return Promise.reject(rewardError('match-duel-reward-item-unavailable'));
    try { socket.assertOpen(); } catch {
      uncertain();
      return Promise.reject(rewardError('match-duel-reward-uncertain'));
    }
    const task = new Promise((resolve, reject) => { pending = { action: 'item', item, resolve, reject }; });
    const operation = pending;
    const observed = waitForView(task, viewSignal);
    phase = 'using-item';
    expected = GAME_ITEM_USED;
    timer = setTimeout(() => {
      operation.controller?.abort();
      rejectItem('match-duel-reward-item-unavailable');
    }, REPLY_TIMEOUT_MS);

    if (needsFence && viewSignal) {
      const cancel = () => {
        if (pending !== operation || operation.dispatched) return;
        operation.controller?.abort();
        rejectItem('cancelled');
      };
      viewSignal.addEventListener('abort', cancel, { once: true });
      operation.stopWaitingForView = () => viewSignal.removeEventListener('abort', cancel);
    }

    function send() {
      const current = readItems(true).filter(row => row.inventoryId === inventoryId && row.itemId === item.itemId && row.usable);
      if (pending !== operation || operation.dispatched || viewSignal?.aborted
          || current.length !== 1) {
        throw rewardError(viewSignal?.aborted ? 'cancelled' : 'match-duel-reward-item-unavailable');
      }
      socket.assertOpen();
      clearTimeout(timer);
      timer = setTimeout(uncertain, REPLY_TIMEOUT_MS);
      operation.dispatched = true;
      socket.send(REQUESTS.item, [inventoryId]);
    }

    function failed(error) {
      if (pending !== operation) return;
      if (operation.dispatched) uncertain();
      else rejectItem(error?.kind === 'cancelled' ? 'cancelled' : 'match-duel-reward-item-unavailable');
    }

    try {
      if (needsFence) {
        operation.controller = new AbortController();
        const fenceSignal = signal ? AbortSignal.any([signal, operation.controller.signal]) : operation.controller.signal;
        void Promise.resolve(itemInventory.fence(fenceSignal, send)).then(() => {
          if (pending !== operation || operation.consumed) return;
          // In the undersized case an ordered Pong proves the original silent refusal.
          rejectItem(operation.dispatched ? 'match-duel-reward-item-insufficient' : 'match-duel-reward-item-unavailable');
        }, failed);
      } else send();
      if (pending === operation) publish();
    } catch (error) { failed(error); }
    return observed;
  }

  function dispose() {
    if (phase === 'closed') return;
    quarantineItemUse();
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
    useItem,
    dispose,
  });
}
