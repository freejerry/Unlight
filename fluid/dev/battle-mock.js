// Layout check for the full-screen battle: real art and catalogues, a fake snapshot that answers the card commands
// locally. ?s=move5 | atk50 | def24 | move12 and ?multi=0 for a 1 vs 1.
import { startLayout } from '../lib/layout.js';
import { battleStands } from '/source-login/battle-card.js';
import { mountBattle } from '../screens/battle/view.js';

startLayout();
const params = new URLSearchParams(location.search);
const scenario = params.get('s') ?? 'move5';
const multi = params.get('multi') !== '0';

let seed = Number(params.get('seed') ?? 7);
const random = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

const json = (url) => fetch(url).then((response) => response.json());
const playerCardIds = multi ? [210, 25, 45] : [210];
const opponentCardIds = multi ? [35, 1, 11] : [35];

const [{ cards: characterList }, sources] = await Promise.all([
  json(`/api/deck-character-catalog?ids=${[...playerCardIds, ...opponentCardIds].join(',')}`),
  json('/source-login/quest-art/sources.json'),
]);
const characters = new Map(characterList.map((card) => [card.id, card]));
const stands = await battleStands(null, characters);

// The action deck: ids 1-60 are the plain cards (many share a face), plus a few event faces.
const pool = Array.from({ length: 60 }, (_, index) => index + 1).concat([100, 300, 1000]);
for (let index = pool.length - 1; index > 0; index -= 1) {
  const other = Math.floor(random() * (index + 1));
  [pool[index], pool[other]] = [pool[other], pool[index]];
}
const count = Number(/\d+/.exec(scenario)?.[0] ?? 5);
const hand = pool.slice(0, count).map((id) => ({ id, up: random() > 0.3, playable: true }));

const combat = scenario.startsWith('atk') || scenario.startsWith('def');
// ?table=N and ?foe=M set how many cards lie on each table; ?show=1 turns the opponent's cards face up (the reveal).
const tableCount = Number(params.get('table') ?? (combat ? Math.min(12, Math.floor(count / 3)) : 2));
const foeCount = Number(params.get('foe') ?? 4);
const shown = params.has('show');
const table = hand.splice(0, tableCount);
let snapshot = {
  cardsMax: Number(params.get('max') ?? 5),
  phase: combat ? 'between-turns' : 'move', turn: 4, startDistance: 2, publicMoveDistance: 2, moveSubmitted: false,
  moveStartedAt: performance.now() - 12000, moveDurationMs: 60000,
  hand, moveTable: combat ? [] : table, opponentHandCount: combat ? 7 : 5, opponentMoveCount: combat ? 0 : 3,
  movePoints: null, direction: combat ? null : 0, constraint: 0, deckCount: 23, encounterKey: 'mock',
  feats: { readyIds: combat ? [372, 375] : [] },
  messages: ['開始 3vs3 對戰', '梅倫 使用了 ExJackpot', '抽了 26 張牌', '對手 阿貝爾 移動了'],
  roster: {
    player: { activeIndex: 0, cards: playerCardIds.map((cardId, index) => ({ index, cardId, hp: [9, 6, 0][index] })) },
    opponent: { activeIndex: 0, cards: opponentCardIds.map((cardId, index) => ({ index, cardId, hp: [5, 8, 3][index] })) },
  },
  exchange: combat ? {
    key: '4:1', index: 1, phase: scenario.startsWith('atk') ? 'attack' : 'defense', playerAttacks: scenario.startsWith('atk'),
    battleTable: table, opponentTableCount: foeCount,
    ...(shown ? { phase: 'resolving', submitted: true, cards: { opponentCards: pool.slice(-foeCount).map((id) => ({ id, up: random() > 0.4 })) } } : {}),
    attackStartedAt: performance.now() - 8000, defenceStartedAt: performance.now() - 8000,
    durationMs: 60000, submitted: false, points: { opponent: undefined }, distance: 1,
  } : null,
};

const listeners = new Set();
const publish = () => { for (const listener of listeners) listener(snapshot); };
const tableKey = () => (snapshot.exchange ? 'battleTable' : 'moveTable');
const getTable = () => (snapshot.exchange ? snapshot.exchange.battleTable : snapshot.moveTable);
const setTable = (cards) => {
  snapshot = snapshot.exchange ? { ...snapshot, exchange: { ...snapshot.exchange, battleTable: cards } } : { ...snapshot, moveTable: cards };
};
// ?lag=150 answers every command that many ms late, one at a time, as the session does.
const lag = Number(params.get('lag') ?? 0);
let answering = false;
const answer = async () => {
  if (answering) throw Object.assign(new Error('busy'), { kind: 'busy' });
  answering = true;
  try { if (lag) await new Promise((resolve) => setTimeout(resolve, lag)); } finally { answering = false; }
};
const add = async (id) => {
  await answer();
  const card = snapshot.hand.find((entry) => entry.id === id);
  if (!card) return;
  snapshot = { ...snapshot, hand: snapshot.hand.filter((entry) => entry.id !== id) };
  setTable([...getTable(), card]);
  publish();
};
const remove = async (id) => {
  await answer();
  const card = getTable().find((entry) => entry.id === id);
  if (!card) return;
  setTable(getTable().filter((entry) => entry.id !== id));
  snapshot = { ...snapshot, hand: [...snapshot.hand, card] };
  publish();
};
const rotate = async (id) => {
  await answer();
  const flip = (list) => list.map((entry) => (entry.id === id ? { ...entry, up: !entry.up } : entry));
  snapshot = { ...snapshot, hand: flip(snapshot.hand) };
  setTable(flip(getTable()));
  publish();
};
void tableKey;

const port = {
  get snapshot() { return snapshot; },
  subscribe(listener, { signal } = {}) {
    listeners.add(listener);
    signal?.addEventListener('abort', () => listeners.delete(listener));
  },
  addMoveCard: add, addBattleCard: add, removeMoveCard: remove, removeBattleCard: remove,
  rotateMoveCard: rotate, rotateBattleCard: rotate,
  chooseMove: async (direction) => { await answer(); snapshot = { ...snapshot, direction }; publish(); },
  commitMove: async () => { await answer(); snapshot = { ...snapshot, moveSubmitted: true }; publish(); },
  commitBattle: async () => { snapshot = { ...snapshot, exchange: { ...snapshot.exchange, submitted: true } }; publish(); },
};

const loadActionCards = async (ids) => {
  const query = new URLSearchParams();
  for (const id of ids) query.append('id', String(id));
  const { cards } = await json(`/api/action-card-catalog?${query}`);
  return new Map(cards.map((card) => [card.id, card]));
};

mountBattle(document.getElementById('app'), {
  signal: new AbortController().signal,
  port,
  context: {
    encounter: { playerCardIds, opponentCardIds, stage: Number(params.get('stage') ?? 0), duel: { distance: 2, deckSize: 40, multi },
      playerDamage: [0, 3, 0], opponentDamage: [0, 0, 0],
      openingDialogues: params.has('talk') ? { player: '${avatar_name}，準備好了嗎？', foe: '來吧，讓我看看你的實力！' } : undefined },
    names: { player: 'Fltest01', opponent: 'Fltest02' }, characters, stands, stages: sources.battle, loadActionCards,
    opening: params.has('op'),
  },
});
globalThis.mockReady = true;

// Test hooks: mockFx.dice(), .damage(side, n), .feat(id, player), .change(kind), .deal(n), .foe(n), .phase(kind)
let featSequence = 0;
globalThis.mockFx = {
  dice() {
    snapshot = { ...snapshot, exchange: { ...(snapshot.exchange ?? { key: '9:1', index: 1, battleTable: [] }), key: `d${Date.now()}`,
      dice: { playerAttacks: true, attackDice: [1, 2, 3, 6, 7], defenceDice: [1, 4, 5] } } };
    publish();
  },
  damage(side = 'opponent', amount = 3) {
    const roster = snapshot.roster[side];
    const cards = roster.cards.map((card) => (card.index === roster.activeIndex ? { ...card, hp: Math.max(0, card.hp - amount) } : card));
    snapshot = { ...snapshot, roster: { ...snapshot.roster, [side]: { ...roster, cards } } };
    publish();
  },
  feat(featId = 1, player = true) {
    const used = [...(snapshot.feats.used ?? []), { sequence: ++featSequence, player, featId, turn: snapshot.turn, exchangeKey: snapshot.exchange?.key ?? null, receivedAt: performance.now() }];
    snapshot = { ...snapshot, feats: { ...snapshot.feats, used } };
    publish();
  },
  deal(count = 3) {
    const taken = new Set([...snapshot.hand, ...getTable()].map((entry) => entry.id));
    const fresh = pool.filter((id) => !taken.has(id)).slice(0, count).map((id) => ({ id, up: true, playable: true }));
    snapshot = { ...snapshot, hand: [...snapshot.hand, ...fresh], deckCount: snapshot.deckCount - fresh.length };
    publish();
  },
  foe(count = 1) {
    snapshot = snapshot.exchange ? { ...snapshot, exchange: { ...snapshot.exchange, opponentTableCount: (snapshot.exchange.opponentTableCount ?? 0) + count } }
      : { ...snapshot, opponentMoveCount: (snapshot.opponentMoveCount ?? 0) + count };
    publish();
  },
  phase(kind = 'attack') {
    snapshot = { ...snapshot, phase: 'moved', moveTable: [], exchange: { key: `${snapshot.turn}:${kind}`, index: kind === 'attack' ? 1 : 2, phase: kind,
      playerAttacks: kind === 'attack', battleTable: [], opponentTableCount: 0, attackStartedAt: performance.now(), defenceStartedAt: performance.now(),
      durationMs: 60000, submitted: false, points: { opponent: undefined }, distance: 1 } };
    publish();
  },
  change(kind = 'dead') {
    snapshot = { ...snapshot, characterChange: { kind, turn: snapshot.turn, closed: false, canSelect: true,
      choices: snapshot.roster.player.cards.filter((card) => card.hp > 0 && card.index !== snapshot.roster.player.activeIndex)
        .map(({ index, cardId }) => ({ index, cardId })) } };
    publish();
  },
};
port.chooseCharacter = async (index) => {
  snapshot = { ...snapshot, characterChange: { ...snapshot.characterChange, closed: true, canSelect: false },
    roster: { ...snapshot.roster, player: { ...snapshot.roster.player, activeIndex: index } } };
  publish();
};
