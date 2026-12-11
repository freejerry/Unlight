const inventories = new WeakMap();
const catalogBatchSize = 64;

function positiveId(value) {
  return Number.isInteger(value) && value > 0 && value <= 0x7fffffff;
}

function countOwnedCards(rowsByDeck) {
  const physical = new Map();
  const totals = new Map();
  for (const rows of rowsByDeck) {
    for (const row of rows) {
      if (!positiveId(row?.inventoryId) || !positiveId(row.cardId)) return;
      const known = physical.get(row.inventoryId);
      if (known !== undefined) {
        if (known !== row.cardId) return;
        continue;
      }
      physical.set(row.inventoryId, row.cardId);
      totals.set(row.cardId, (totals.get(row.cardId) ?? 0) + 1);
    }
  }
  return totals;
}

function ownedCardCounts(profile) {
  const { avatar, deckCollection, deckChoices } = profile ?? {};
  if (!positiveId(avatar?.id) || !Array.isArray(deckCollection?.binder) || !Array.isArray(deckChoices) || !deckChoices.length) return;
  let choices = inventories.get(deckCollection);
  if (!choices) {
    choices = new WeakMap();
    inventories.set(deckCollection, choices);
  }
  if (!choices.has(deckChoices)) {
    const rows = Array.from(deckChoices, (deck, index) => deck?.index === index + 1 ? deck.cards : undefined);
    const totals = rows.every(Array.isArray) ? countOwnedCards([deckCollection.binder, ...rows]) : undefined;
    choices.set(deckChoices, totals);
  }
  return choices.get(deckChoices);
}

export function readCharacterNextGrowth(profile, card) {
  const nextCardId = card?.nextCardId;
  const upgrades = card?.growth?.upgrades;
  if (!positiveId(nextCardId) || !Array.isArray(upgrades)) return;
  const requirements = upgrades.find(recipe => recipe?.cardId === nextCardId)?.requirements;
  if (!Array.isArray(requirements) || !requirements.length) return;
  const counts = ownedCardCounts(profile);
  if (!counts) return;
  const result = [];
  for (const row of requirements) {
    if (!positiveId(row?.cardId) || !positiveId(row.count)) return;
    const { cardId, count } = row;
    result.push(Object.freeze({ count, owned: Math.min(count, counts.get(cardId) ?? 0) }));
  }
  return Object.freeze(result);
}

export async function loadCharacterNextGrowthCatalog(ids, signal) {
  signal?.throwIfAborted();
  const requested = [...new Set(Array.from(ids).filter(positiveId))];
  const result = new Map();
  for (let offset = 0; offset < requested.length; offset += catalogBatchSize) {
    signal?.throwIfAborted();
    const batch = new Set(requested.slice(offset, offset + catalogBatchSize));
    const params = new URLSearchParams({ ids: [...batch].join(',') });
    const deadline = AbortSignal.timeout(5000);
    try {
      const response = await fetch(`/api/deck-character-catalog?${params}`, {
        redirect: 'error', signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
      });
      if (!response.ok) continue;
      const { cards } = await response.json();
      signal?.throwIfAborted();
      if (!Array.isArray(cards)) continue;
      for (const card of cards) if (batch.has(card?.id)) result.set(card.id, card);
    } catch {
      signal?.throwIfAborted();
    }
  }
  return result;
}
