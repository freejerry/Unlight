// DeckEditor's inventory model, copied from source-login/lobby-deck.js (that module starts the classic page's music
// and stage when imported, so it cannot be loaded here). Keep in step with the original when it changes.
import {
  applyDeckSlotMoves, canAppendDeckCharacter, deckSlotCardCost, deckSwapBlock, deckWithAppendedCharacter,
  deckWithoutCharacters, deckWithSwappedCharacters, orderFlashDeckSlots, planDeckRemovalEquipment,
  planDeckRosterRemoval, planDeckSlotEdit, planDeckSlotSwap, removedDeckSlotCost,
} from '/session.js';

const combinedWeaponStartId = 50000; // Const.COMBINE_WEAPON_START_ID.

export function deckAppendPosition(deck) {
  if (!deck || deck.status !== 0 || deck.cards.length >= 3 || deck.cards.some((row, index) => row.position !== index)) {
    return null;
  }
  return deck.cards.length;
}

function deckCharacterIdentity(card) {
  // CharaCard.as resolves Revived characters to their original character ID.
  return card?.kind === 8 ? card.unlightCharacterId : card?.parentId;
}

export function partyContainsCharacter(party, card) {
  const identity = deckCharacterIdentity(card);
  return party.some(member => (Number.isSafeInteger(identity) && identity > 0 && deckCharacterIdentity(member) === identity)
    || ['characterId', 'unlightCharacterId', 'parentId'].some(key =>
      Number.isSafeInteger(member?.[key]) && member[key] === card?.[key]));
}

// InventorySet groups the copies in the binder and every deck, including a group with zero free copies.
export function projectLobbyDeckInventory(profile, drafts = [], catalog, eventColors, slotCatalog) {
  const owned = profile?.deckCollection;
  if (!owned) return null;
  const decks = profile.deckChoices?.length ? [...profile.deckChoices] : [owned.deck];
  if (!decks.length || decks.some(deck => !deck?.cards)) return null;
  const binder = new Map(owned.binder.map(row => [row.inventoryId, row]));
  let slots = profile.slotInventory;
  const accepted = [];
  for (const draft of drafts) {
    const { inventoryId, cardId, deckIndex, kind } = draft;
    const index = decks.findIndex(deck => deck.index === deckIndex);
    const deck = decks[index];
    if (kind === 'remove') {
      const { cards } = planDeckRosterRemoval(deck, inventoryId, slots, catalog);
      const expected = draft.returnedInventoryIds;
      if (!cards?.some(row => row.inventoryId === inventoryId && row.cardId === cardId)
          || (expected && (expected.length !== cards.length || !cards.every((card, i) => expected[i] === card.inventoryId)))) continue;
      const binderCardId = binder.values().next().value?.cardId ?? null;
      const equipment = planDeckRemovalEquipment(deck, cards, slots, catalog, eventColors, binderCardId);
      if (!equipment) continue;
      if (equipment.length) slots = applyDeckSlotMoves(slots, equipment);
      decks[index] = deckWithoutCharacters(deck, cards, catalog, removedDeckSlotCost(equipment, slotCatalog));
      for (const card of cards) binder.set(card.inventoryId, { inventoryId: card.inventoryId, cardId: card.cardId });
    } else if (kind === 'swap') {
      const { targetInventoryId, targetCardId } = draft;
      if (deckSwapBlock(deck, inventoryId, targetInventoryId, slots, catalog, eventColors)) continue;
      const source = deck.cards.find(row => row.inventoryId === inventoryId);
      const target = deck.cards.find(row => row.inventoryId === targetInventoryId);
      if (source.cardId !== cardId || target.cardId !== targetCardId) continue;
      const equipment = planDeckSlotSwap(deck, source.position, target.position, slots, catalog, eventColors);
      if (equipment.length) slots = applyDeckSlotMoves(slots, equipment);
      decks[index] = deckWithSwappedCharacters(deck, source.position, target.position);
    } else if (kind === 'slot') {
      const physical = slots?.find(row => row.inventoryId === inventoryId);
      if (physical?.cardId !== cardId) continue;
      const definitions = slotCatalog?.get(draft.slotKind);
      const binderCardId = binder.values().next().value?.cardId ?? null;
      const changes = planDeckSlotEdit(deck, slots, { ...draft, kind: draft.slotKind, binderCardId }, catalog, definitions);
      if (!changes) continue;
      slots = applyDeckSlotMoves(slots, changes);
      const { cost, ...other } = deck;
      const delta = deckSlotCardCost(physical, definitions?.get(cardId));
      decks[index] = Number.isSafeInteger(cost) && Number.isSafeInteger(delta)
        ? { ...other, cost: cost + (draft.direction === 'equip' ? delta : -delta) } : other;
    } else {
      const position = deckAppendPosition(deck);
      if (position === null || binder.get(inventoryId)?.cardId !== cardId) continue;
      const character = catalog.get(cardId);
      const party = deck.cards.map(row => catalog.get(row.cardId));
      if (partyContainsCharacter(party, character) || !canAppendDeckCharacter(character, party)) continue;
      decks[index] = deckWithAppendedCharacter(deck, { inventoryId, cardId, position }, catalog);
      binder.delete(inventoryId);
    }
    accepted.push(draft);
  }
  const groups = new Map();
  const add = (row, binder) => {
    const group = groups.get(row.cardId) ?? { cardId: row.cardId, inventoryId: null, binder: 0, total: 0 };
    group.total += 1;
    if (binder) {
      group.binder += 1;
      group.inventoryId ??= row.inventoryId;
    }
    groups.set(row.cardId, group);
  };
  for (const row of binder.values()) add(row, true);
  for (const deck of decks) for (const row of deck.cards) add(row, false);
  return {
    decks,
    slots,
    selected: Math.max(0, decks.findIndex(({ index }) => index === profile.selectedDeck?.index)),
    groups: [...groups.values()].sort((a, b) => a.cardId - b.cardId),
    drafts: accepted,
  };
}

export function groupDeckSlotInventory(slots, kind) {
  const groups = new Map();
  // Both Avatar.slotsInitialize and InventorySet.init apply Flash's numeric sort to the full kind list.
  let combinedId = combinedWeaponStartId;
  const originals = (slots ?? []).filter(row => row.kind === kind)
    .map(row => ({ row, cardId: row.kind === 0 && row.combined === true ? combinedId++ : row.cardId }));
  for (const { row } of orderFlashDeckSlots(orderFlashDeckSlots(originals))) {
    // Flash assigns each combined weapon a distinct definition. Old snapshots without the flag keep each identity too.
    const key = row.kind === 0 && row.combined !== false
      ? `${row.combined ? 'combined' : 'weapon'}-${row.inventoryId}` : String(row.cardId);
    const group = groups.get(key) ?? { key, kind, cardId: row.cardId, combined: row.combined, inventoryId: null, binder: 0, total: 0 };
    if (row.kind === 0 && row.combined === true) group.physicalInventoryId = row.inventoryId;
    if (row.combinedData) group.combinedData = row.combinedData;
    group.total += 1;
    if (row.deckIndex === 0) {
      group.binder += 1;
      group.inventoryId ??= row.inventoryId;
    }
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function lobbyDeckDisplayedCost(deck, slots, weaponDefinitions) {
  const cost = deck.cost;
  if (!Number.isSafeInteger(cost) || !slots) return cost;
  // Flash sums equipped weapons' master costs. The authenticated total also includes combined base-stat tiers.
  let displayed = cost;
  for (const row of slots) {
    if (row.kind !== 0 || row.deckIndex !== deck.index || row.combined === false) continue;
    const definition = weaponDefinitions?.get(row.cardId);
    const effectiveCost = deckSlotCardCost(row, definition);
    if (effectiveCost === null) return cost;
    displayed -= effectiveCost - definition.cardCost;
  }
  return displayed >= 0 ? displayed : cost;
}

