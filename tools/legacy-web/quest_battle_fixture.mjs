import { readQuestEncounterReply, readQuestDuelStartReply } from '/quest-data.js';
import { createFrameParser, encodeCommand, readReply } from '/wire.js';
import { observeQuestBattle } from '/session.js?qa-battle-fixture';
import { mountQuestBattleEntry } from '/source-login/quest-battle-entry.js';
import { playQuestBattleEffect } from '/source-login/bgm.js';

function bytes(hex) {
  if (typeof hex !== 'string' || !/^(?:[\da-f]{2}){2,}$/i.test(hex)) throw new Error('Invalid fixture packet body.');
  return Uint8Array.from(hex.match(/../g), value => Number.parseInt(value, 16));
}

function asHex(body) {
  return Array.from(body, value => value.toString(16).padStart(2, '0')).join('');
}

function replyFrame(hex) {
  const body = bytes(hex);
  const frame = new Uint8Array(body.length + 5);
  new DataView(frame.buffer).setUint32(0, body.length);
  frame.set(body, 4);
  frame[frame.length - 1] = 10;
  return frame.buffer;
}

/** Replay archived original reply bodies after each exact UI command, without a real service connection. */
export function createBattleFixturePeer(steps) {
  const parser = createFrameParser();
  const subscriptions = new Set();
  const queued = [];
  const transcript = { commands: [], replies: [], held: [], failure: null };
  let gate = null;
  let blocked = null;

  function pump() {
    while (queued.length) {
      const hex = queued[0];
      const opcode = Number.parseInt(hex.slice(0, 4), 16);
      if (opcode === gate) {
        if (blocked === null) transcript.held.push(opcode);
        blocked = opcode;
        return;
      }
      queued.shift();
      parser.push(replyFrame(hex), body => {
        transcript.replies.push(hex);
        for (const { commands, receive } of subscriptions) {
          if (commands.has(opcode)) receive(readReply(body));
        }
      });
    }
  }

  return {
    socket: {
      observe(commands, receive) {
        const subscription = { commands: new Set(commands), receive };
        subscriptions.add(subscription);
        return () => subscriptions.delete(subscription);
      },
      send(command, fields) {
        const actual = asHex(encodeCommand(command, fields).subarray(2, -1));
        const next = steps[transcript.commands.length];
        transcript.commands.push(actual);
        if (next?.command !== actual) {
          transcript.failure = `Expected CS body ${next?.command ?? '(none)'}, received ${actual}`;
          throw new Error(transcript.failure);
        }
        // A real socket cannot acknowledge before the caller installs its pending action.
        queueMicrotask(() => {
          queued.push(...next.replies);
          pump();
        });
      },
    },
    get blocked() { return blocked; },
    hold(opcode) {
      if (gate !== null) throw new Error('A reply boundary is already armed.');
      gate = opcode;
    },
    release(nextGate = null) {
      if (blocked === null) throw new Error('No received reply is waiting at the boundary.');
      if (nextGate === blocked) throw new Error('Cannot advance to the same held reply.');
      gate = nextGate;
      blocked = null;
      pump();
    },
    transcript,
  };
}

export async function mountRecordedQuestBattle({ questId, inventoryId, slot, deckIndex, encounterBody, duelBody, steps }) {
  const life = new AbortController();
  const { signal } = life;
  const encounter = {
    ...readQuestEncounterReply(readReply(bytes(encounterBody))),
    duel: readQuestDuelStartReply(readReply(bytes(duelBody))),
    key: `${inventoryId}:${slot}`, receivedAt: performance.now(),
  };
  const peer = createBattleFixturePeer(steps);
  const subscribers = new Set();
  const definitions = new Map();
  let operation = null;
  function publish() {
    for (const listener of subscribers) listener(scene.snapshot);
  }

  const battle = observeQuestBattle(peer.socket, { questId, inventoryId, deckIndex }, slot, encounter,
    { avatar: {}, map: {}, awards: new Map() }, () => {}, publish);

  async function perform(kind, options, send) {
    if (options.encounterKey !== encounter.key || operation) throw new Error('Unexpected fixture action scope.');
    operation = kind;
    publish();
    try {
      await send(options.signal);
    } finally {
      operation = null;
      publish();
    }
    return battle.sceneSnapshot(operation);
  }

  const scene = {
    get snapshot() { return { adventure: { encounter, battle: battle.sceneSnapshot(operation) } }; },
    subscribe(listener, { signal: consumerSignal } = {}) {
      subscribers.add(listener);
      const unsubscribe = () => subscribers.delete(listener);
      consumerSignal?.addEventListener('abort', unsubscribe, { once: true });
      return unsubscribe;
    },
    readyBattle: options => perform('ready', options, active => battle.ready(active)),
    chooseMove: (direction, options) => perform('direction', options, active => battle.choose(direction, active)),
    addMoveCard: (id, options) => perform('add', options, active => battle.addCard(id, undefined, active)),
    removeMoveCard: (id, options) => perform('remove', options, active => battle.removeCard(id, active)),
    rotateMoveCard: (id, options) => perform('rotate', options, active => battle.rotateMoveCard(id, active)),
    commitMove: options => perform('commit', options, active => battle.commit(active)),
    addBattleCard: (id, options) => perform('combat-add', options, active => battle.addBattleCard(id, undefined, active)),
    removeBattleCard: (id, options) => perform('combat-remove', options, active => battle.removeBattleCard(id, active)),
    rotateBattleCard: (id, options) => perform('combat-rotate', options, active => battle.rotateBattleCard(id, active)),
    commitBattle: options => perform('combat-commit', options, active => battle.commitBattle(active)),
    chooseCharacter: (index, options) => perform('character', options, active => battle.chooseCharacter(index, active)),
  };

  async function loadCards(ids, { signal: consumerSignal } = {}) {
    const missing = ids.filter(id => !definitions.has(id));
    if (!missing.length) return definitions;
    const search = new URLSearchParams({ ids: missing.join(',') });
    const response = await fetch(`/api/deck-character-catalog?${search}`, { signal: consumerSignal ?? signal });
    if (!response.ok) throw new Error('Fixture character catalog unavailable.');
    const { cards } = await response.json();
    for (const card of cards) if (missing.includes(card.id)) definitions.set(card.id, card);
    return definitions;
  }

  const response = await fetch('/source-login/quest-art/sources.json', { signal });
  if (!response.ok) throw new Error('Fixture battle artwork manifest unavailable.');
  const { battle: assets } = await response.json();
  const stage = document.getElementById('stage');
  const view = stage.querySelector('.source-quest-map');
  const board = view.querySelector('.quest-map-board');
  await mountQuestBattleEntry(view, board, {
    encounter, landSlot: slot, layers: assets.stages[encounter.stage].layers, assets, signal, scene, loadCards,
    isCurrent: () => !signal.aborted, onBattleSound: cue => playQuestBattleEffect(cue, signal),
  });
  return {
    peer,
    snapshot: () => scene.snapshot.adventure.battle,
    async stop() {
      life.abort();
      subscribers.clear();
      await battle.stop('closed');
    },
  };
}
