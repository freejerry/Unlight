import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyDeckSlotMoves, deckSlotCardCost, deckWithoutCharacters, orderFlashDeckSlots, planDeckRemovalEquipment, planDeckRosterRemoval,
  planDeckSlotEdit, removedDeckSlotCost,
} from '../../web-client/session.js';

const deck = {
  index: 1, status: 0,
  cards: [{ inventoryId: 11, cardId: 21, position: 0 }, { inventoryId: 12, cardId: 1004, position: 1 },
    { inventoryId: 13, cardId: 31, position: 2 }],
};
const characters = new Map([
  [21, { kind: 0, slot: 0 }], [1004, { kind: 1, slot: 1 }], [31, { kind: 0, slot: 0 }], [22, { kind: 0, slot: 3 }],
]);
const definitions = new Map([
  [0, new Map([1, 2, 208].map(id => [id, { weaponType: 0, restriction: '' }]))],
  [2, new Map([[1, { color: 0 }], [9, { color: 0 }], [17, { color: 0 }], [33, { color: 1 }]])],
]);

function slot(inventoryId, kind, cardId, deckIndex, deckPosition = 0, cardPosition = 0) {
  return Object.freeze({ inventoryId, kind, cardId, deckIndex, deckPosition, cardPosition, combined: false });
}

// Authenticated inventory order from the slot-edit fixture, Binder before Deck 1.
const slots = Object.freeze([
  slot(15311, 0, 2, 0), slot(15312, 2, 9, 0), slot(15313, 0, 2, 0), slot(15314, 2, 9, 0), slot(15315, 2, 33, 0),
  slot(15306, 0, 208, 1), slot(15307, 2, 1, 1), slot(15308, 2, 17, 1, 1, 1), slot(15309, 0, 1, 1, 2), slot(15310, 2, 9, 1, 2),
]);

function plan(inventory, inventoryId, kind, deckPosition, direction) {
  return planDeckSlotEdit(deck, inventory, { inventoryId, kind, deckPosition, direction, binderCardId: 22 },
    characters, definitions.get(kind));
}

const position = ({ inventoryId, deckIndex, deckPosition, cardPosition }) => [inventoryId, deckIndex, deckPosition, cardPosition];

test('matches the original numeric sort for duplicate Binder weapons', () => {
  const weapons = slots.filter(row => row.kind === 0);
  assert.deepEqual(orderFlashDeckSlots(weapons).map(row => row.inventoryId), [15309, 15313, 15311, 15306]);
  assert.deepEqual(weapons.map(row => row.inventoryId), [15311, 15313, 15306, 15309]);
});

test('keeps a Binder weapon rank past 127 like Flash, which wraps it only on the wire', () => {
  const binder = Array.from({ length: 200 }, (_, index) => slot(20000 + index, 0, 2, 0));
  const unequip = plan([...binder, slot(15306, 0, 208, 1)], 15306, 0, 0, 'unequip');
  assert.deepEqual(unequip.map(({ after }) => position(after)), [[15306, 0, 0, 200]]);
});

test('rejects an occupied weapon slot and an event with no matching color', () => {
  assert.equal(plan(slots, 15313, 0, 0, 'equip'), null);
  assert.equal(plan(slots, 15315, 2, 0, 'equip'), null);
});

const combinedData = Object.freeze({ level: 3, exp: 35, base: Object.freeze([1, 0, 0, -1]), baseMax: 2,
  add: Object.freeze([0, 0, 0, 0]), addMax: 20, counts: Object.freeze([0, 0]), maxCounts: Object.freeze([0, 0]),
  passiveSlots: 1, passivePasses: Object.freeze([]) });
const combined = Object.freeze({ ...slot(15307, 0, 9005, 0), combined: true, combinedData });
const reinforced = { id: 9005, weaponType: 2, restriction: '', cardCost: 1 };

test('combined weapon cost uses the physical signed base totals and the strict original thresholds', () => {
  assert.equal(deckSlotCardCost(combined, reinforced), 1);
  for (const [base, cost] of [[[4, 0, 0, -1], 1], [[4, 0, 0, 0], 2], [[6, 0, 0, 0], 2],
    [[7, 0, 0, 0], 3], [[9, 0, 0, 0], 3], [[9, 1, 0, 0], 4]]) {
    const row = { ...combined, combinedData: { ...combinedData, base, add: [5, 5, 5, 5], exp: 100 } };
    assert.equal(deckSlotCardCost(row, reinforced), cost);
  }
  assert.equal(deckSlotCardCost({ ...combined, combinedData: undefined }, reinforced), null);
  assert.equal(deckSlotCardCost({ ...combined, combinedData: { ...combinedData, restriction: '3' } }, reinforced), null);
  assert.equal(deckSlotCardCost(combined, { ...reinforced, weaponType: 1 }), null);
});

test('combined equip and unequip preserve the physical row and reject occupied or unsupported slots', () => {
  const decoy = slot(15306, 0, 208, 1);
  const unbound = new Map([[9005, reinforced]]);
  const atSeat = { inventoryId: combined.inventoryId, kind: 0, deckPosition: 0, direction: 'equip' };
  assert.equal(planDeckSlotEdit(deck, [combined, decoy], atSeat, characters, unbound), null);
  assert.equal(planDeckSlotEdit(deck, [combined], atSeat, characters, new Map([[9005, { ...reinforced, weaponType: 0 }]])), null);
  assert.equal(planDeckSlotEdit(deck, [combined], atSeat, characters, new Map([[9005, { ...reinforced, restriction: '3' }]])), null);
  const binderDecoy = { ...decoy, deckIndex: 0 };
  const available = [combined, binderDecoy];
  const equip = planDeckSlotEdit(deck, available, atSeat, characters, unbound);
  assert.equal(equip[0].before, combined);
  assert.deepEqual(equip.map(({ after }) => position(after)), [[15307, 1, 0, 0]]);
  const equipped = applyDeckSlotMoves(available, equip);
  const unequip = planDeckSlotEdit(deck, equipped, { ...atSeat, direction: 'unequip' }, characters, unbound);
  assert.deepEqual(unequip.map(({ after }) => position(after)), [[15307, 0, 0, 1]]);
  assert.equal(unequip[0].after.combinedData, combinedData);
  assert.equal(removedDeckSlotCost(unequip, new Map([[0, unbound]])), 1);
  assert.equal(applyDeckSlotMoves(equipped, unequip)[1], binderDecoy);
});

test('Triumph Thorn uses the authored parent restriction and combined cost', () => {
  const thorn = { ...combined, cardId: 10000 };
  const definition = { id: 10000, weaponType: 2, restriction: '1', cardCost: 1 };
  const actors = new Map([
    [3, { characterId: 1, parentId: 1 }],
    [5001, { characterId: 5001, parentId: 1 }],
    [2001, { characterId: 4001, unlightCharacterId: 1, parentId: 4001 }],
  ]);
  function equip(cardId, rows = [thorn], master = definition) {
    const roster = { ...deck, cards: [{ inventoryId: 11, cardId, position: 0 }] };
    return planDeckSlotEdit(roster, rows, { inventoryId: thorn.inventoryId, kind: 0, deckPosition: 0, direction: 'equip' },
      actors, new Map([[10000, master]]));
  }
  assert.equal(deckSlotCardCost(thorn, definition), 1);
  const higherBase = { ...thorn, combinedData: { ...combinedData, base: [7, 0, 0, 0], restriction: '1' } };
  assert.equal(deckSlotCardCost(higherBase, definition), 3);
  assert.equal(equip(3)[0].before, thorn);
  assert.deepEqual(equip(5001).map(({ after }) => position(after)), [[thorn.inventoryId, 1, 0, 0]]);
  assert.equal(equip(2001), null);
  assert.equal(equip(3, [thorn, slot(15306, 0, 208, 1)]), null);
  assert.equal(equip(3, [{ ...thorn, combined: false }]), null);
  assert.equal(equip(3, [{ ...thorn, combinedData: { ...combinedData, restriction: '1' } }], { ...definition, restriction: '' }), null);
  assert.equal(equip(3, [{ ...thorn, combinedData: { ...combinedData, restriction: '3' } }]), null);
  assert.equal(equip(3, applyDeckSlotMoves([thorn], equip(3))), null);
});

test('every other dedicated combined weapon follows its own authored parent restriction', () => {
  // DeckEditor.binderToDeckWeaponCard reads WeaponCard.ID(cardId).restriction for each master, not only #10000.
  const definitions = new Map([
    [10005, { id: 10005, weaponType: 2, restriction: '6', cardCost: 1 }],
    [10010, { id: 10010, weaponType: 2, restriction: '11', cardCost: 1 }],
    [9000, { id: 9000, weaponType: 2, restriction: '', cardCost: 1 }],
  ]);
  const actors = new Map([[6, { characterId: 6, parentId: 6 }], [11, { characterId: 11, parentId: 11 }],
    [5006, { characterId: 5006, parentId: 6 }]]);
  for (const [cardId, restriction, fits, misfit] of [[10005, '6', 5006, 11], [10010, '11', 11, 6], [9000, '', 6, null]]) {
    const row = { ...combined, cardId, combinedData: { ...combinedData, restriction, base: [5, 0, 0, 0] } };
    assert.equal(deckSlotCardCost(row, definitions.get(cardId)), 2);
    const roster = actor => ({ ...deck, cards: [{ inventoryId: 11, cardId: actor, position: 0 }] });
    const input = { inventoryId: row.inventoryId, kind: 0, deckPosition: 0, direction: 'equip' };
    assert.deepEqual(planDeckSlotEdit(roster(fits), [row], input, actors, definitions).map(({ after }) => position(after)),
      [[row.inventoryId, 1, 0, 0]]);
    if (misfit !== null) assert.equal(planDeckSlotEdit(roster(misfit), [row], input, actors, definitions), null);
  }
});

test('plans and applies the six writes observed from the original Flash client', () => {
  const edits = [
    { input: [15306, 0, 0, 'unequip'], expected: [[15306, 0, 0, 2]] },
    { input: [15313, 0, 0, 'equip'], expected: [[15313, 1, 0, 0]] },
    { input: [15315, 2, 1, 'equip'], expected: [[15315, 1, 1, 0]] },
    { input: [15312, 2, 0, 'equip'], expected: [[15312, 1, 0, 1]] },
    { input: [15308, 2, 1, 'unequip'], expected: [[15314, 0, 0, 1], [15308, 0, 0, 2]] },
  ];
  let inventory = slots;
  for (const { input, expected } of edits) {
    const moves = plan(inventory, ...input);
    assert.ok(moves, `Expected a move for inventory ${input[0]}`);
    assert.deepEqual(moves.map(({ after }) => position(after)), expected);
    const before = inventory;
    inventory = applyDeckSlotMoves(inventory, moves);
    for (const { before: source, after } of moves) {
      assert.equal(before.find(row => row.inventoryId === source.inventoryId), source);
      assert.deepEqual(inventory.find(row => row.inventoryId === after.inventoryId), after);
    }
  }
  assert.deepEqual(inventory.map(position), [
    [15311, 0, 0, 0], [15312, 1, 0, 1], [15313, 1, 0, 0], [15314, 0, 0, 1], [15315, 1, 1, 0],
    [15306, 0, 0, 2], [15307, 1, 0, 0], [15308, 0, 0, 2], [15309, 1, 2, 0], [15310, 1, 2, 0],
  ]);
  assert.equal(inventory[0], slots[0]);
  assert.deepEqual(position(slots[7]), [15308, 1, 1, 1]);
});

test('returns the removed card’s equipment and shifts the remaining equipment into its place', () => {
  const attached = slots.filter(row => row.deckIndex === 1);
  const looseWeapon = slot(20, 0, 2, 1, 1);
  const inventory = [...attached, looseWeapon];
  const { cards } = planDeckRosterRemoval(deck, 12, inventory, characters);
  assert.deepEqual(cards, [deck.cards[1]]);
  const changes = planDeckRemovalEquipment(deck, cards, inventory, characters, new Map([[17, 0]]), 22);
  assert.deepEqual(changes.map(({ after }) => position(after)), [
    [20, 0, 0, 0], [15309, 1, 1, 0], [15308, 0, 0, 1], [15310, 1, 1, 0],
  ]);
  assert.equal(applyDeckSlotMoves(inventory, changes)[0], inventory[0]);
});

test('returns the sole character and both physical attachments while keeping its deck', () => {
  const solo = { ...deck, name: 'Deck 1', cards: deck.cards.slice(0, 1) };
  const equipped = slots.filter(row => row.deckIndex === 1 && row.deckPosition === 0);
  const { cards } = planDeckRosterRemoval(solo, 11, equipped, characters);
  assert.deepEqual(cards, solo.cards);
  const changes = planDeckRemovalEquipment(solo, cards, equipped, characters, new Map([[1, 0]]), 31);
  assert.deepEqual(changes.map(({ after }) => position(after)), [[15306, 0, 0, 0], [15307, 0, 0, 0]]);
  assert.deepEqual(deckWithoutCharacters(solo, cards, characters), { ...solo, cards: [], cost: 0 });
});

test('clears a mixed roster and returns attachments in the original Ruby fixture order', () => {
  const equipped = slots.filter(row => row.deckIndex === 1);
  const { cards } = planDeckRosterRemoval(deck, 11, equipped, characters);
  assert.deepEqual(cards.map(row => row.cardId), [31, 1004, 21]);
  const changes = planDeckRemovalEquipment(deck, cards, equipped, characters, new Map([[1, 0], [9, 0], [17, 0]]), 22);
  assert.deepEqual(changes.map(({ after }) => position(after)), [
    [15309, 0, 0, 0], [15306, 0, 0, 1], [15310, 0, 0, 1], [15308, 0, 0, 2], [15307, 0, 0, 3],
  ]);
  assert.ok(changes.every(({ before }) => equipped.includes(before)));
  assert.deepEqual(deckWithoutCharacters(deck, cards, characters).cards, []);
  assert.deepEqual(planDeckRosterRemoval(deck, 12, equipped, characters).cards, [deck.cards[1]]);
  assert.deepEqual(planDeckRosterRemoval(deck, 13, equipped, characters).cards, [deck.cards[2]]);
});

test('rejects an unverified slot snapshot or locked roster before placing a removal draft', () => {
  assert.deepEqual(planDeckRosterRemoval(deck, 11, null, characters), { blocked: 'slots' });
  assert.deepEqual(planDeckRosterRemoval(deck, 11, [slot(20, 1, 2, 1, 0)], characters), { blocked: 'slots' });
  assert.deepEqual(planDeckRosterRemoval({ ...deck, status: 6 }, 11, [], characters), { blocked: 'unavailable' });
  assert.deepEqual(planDeckRosterRemoval(deck, 999, [], characters), { blocked: 'unavailable' });
});
