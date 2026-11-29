import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyDeckSlotMoves, deckWithoutCharacters, orderFlashDeckSlots, planDeckRemovalEquipment, planDeckRosterRemoval, planDeckSlotEdit,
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

test('rejects an occupied weapon slot and an event with no matching color', () => {
  assert.equal(plan(slots, 15313, 0, 0, 'equip'), null);
  assert.equal(plan(slots, 15315, 2, 0, 'equip'), null);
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
