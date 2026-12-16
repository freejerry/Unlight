// Hand and table geometry for the full-screen battle. A hand can reach about 50 cards (梅倫's Jackpot and ExJackpot
// deal table cards x2 + 2 with no hand limit), so the tray never assumes a fixed count:
//   1. spread    every card at full size when they fit;
//   2. overlap   cards fan over each other, always keeping the value corner readable (minimum visible strip);
//   3. stack     identical cards (same face values, orientation and state) share one pile with a count badge;
//   4. rows      the tall layout lays a second row over the first once the strips get narrow: the row behind keeps
//                its value corner showing above the row in front, so the tray's height never changes;
//   5. scroll    only if a stacked, overlapped, two-row hand still cannot fit (practically never).
// Everything here is pure: it takes sizes and card records and returns positions.

export const CARD_RATIO = 86 / 56; // ActionCardClip's small face, 56x86

// The face that counts: the upper half when the card is up, the lower half when it is turned.
export function activeFace(card, definition) {
  if (!definition) return null;
  return card.up === false ? definition.lower : definition.upper;
}

const TYPE_ORDER = { 1: 0, 2: 1, 5: 2, 3: 3, 4: 4, 6: 5, 0: 6 };

// Piles gather cards by the face that counts now (type and value), not by the hidden half: 50 cards fall into
// about 12-18 piles. Event faces, unplayable and locked cards keep piles of their own.
export function cardKey(card, definition) {
  if (!definition) return `unknown:${card.id}`;
  const face = activeFace(card, definition);
  return [face.type, face.value, definition.image || '', card.playable === false ? 'x' : '', card.locked ? 'l' : ''].join(':');
}

// Original order keeps the deal order (Flash). Type order groups attack, special, defence and move faces, big first.
export function orderCards(cards, definitions, mode) {
  if (mode === 'deal') return cards.slice();
  const rank = (card) => {
    const definition = definitions.get(card.id);
    const face = activeFace(card, definition);
    if (!face) return [9, 0, card.id];
    return [definition.image ? 7 : TYPE_ORDER[face.type] ?? 8, -face.value, card.id];
  };
  return cards.map((card) => [rank(card), card]).sort(([a], [b]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2])
    .map(([, card]) => card);
}

// Piles of identical cards, in the order of their first card. Each pile lists its cards; the first is the one a tap uses.
export function pileCards(cards, definitions, stack) {
  if (!stack) return cards.map((card) => ({ key: `card:${card.id}`, cards: [card] }));
  const piles = new Map();
  for (const card of cards) {
    const key = cardKey(card, definitions.get(card.id));
    if (!piles.has(key)) piles.set(key, { key, cards: [] });
    piles.get(key).cards.push(card);
  }
  return [...piles.values()];
}

/**
 * Fit `count` cards into a box. Returns { width, step, rows, perRow, overflow }:
 * width   card width in px; step horizontal distance between card origins; rows used.
 * The card shrinks from `maxWidth` toward `minWidth` before cards overlap; overlap stops at `minVisible` of a card.
 * `rowPeek` (a fraction of the card's height) makes the rows overlap: each row shows that much above the next one.
 * `splitBelow` takes another row only once a card would show less than that fraction of its width.
 */
export function fitCards(count, box, { maxWidth, minWidth = maxWidth * 0.72, gap = 6, minVisible = 0.34, maxRows = 1,
  rowGap = 8, below = 0, rowPeek = null, splitBelow = null } = {}) {
  if (!count) return { width: maxWidth, step: maxWidth + gap, rows: 1, perRow: 0, overflow: false };
  let best = null;
  for (let rows = 1; rows <= maxRows; rows += 1) {
    const perRow = Math.ceil(count / rows);
    // The height bounds the card width: each row holds a card and the control strip under it.
    const byHeight = rowPeek == null ? (box.height - (rows - 1) * rowGap) / rows - below
      : box.height / (1 + (rows - 1) * rowPeek) - below;
    const tallest = Math.min(maxWidth, byHeight / CARD_RATIO);
    if (tallest < minWidth * 0.8 && rows > 1) break;
    const spreadWidth = (box.width - gap * (perRow - 1)) / perRow;
    let width = Math.min(tallest, Math.max(minWidth, spreadWidth));
    width = Math.max(Math.min(width, tallest), 1);
    let step = perRow > 1 ? Math.min(width + gap, (box.width - width) / (perRow - 1)) : width;
    const overflow = step < width * minVisible;
    if (overflow) step = width * minVisible;
    // Prefer a single row while it keeps a readable overlap; use more rows only when they are clearly better.
    const visible = step / width;
    const score = (overflow ? -10 : 0) + Math.min(visible, 1.1) * width - (rows - 1) * 4;
    const candidate = { width, step, rows, perRow, overflow, score };
    if (splitBelow != null) {
      best = candidate;
      if (visible >= splitBelow) break;
    } else if (!best || score > best.score) best = candidate;
  }
  return best;
}

/** Positions for `count` items: [{ x, y, row, column }], centred in the box (or laid from its start or end). */
export function placeCards(count, fit, box, { rowGap = 8, below = 0, align = 'center', rowPeek = null } = {}) {
  const { width, step, rows, perRow } = fit;
  const height = width * CARD_RATIO + below;
  const pitch = rowPeek == null ? height + rowGap : height * rowPeek;
  const positions = [];
  for (let index = 0; index < count; index += 1) {
    const row = Math.floor(index / perRow);
    const inRow = row === rows - 1 ? count - row * perRow : perRow;
    const column = index - row * perRow;
    const span = width + step * (inRow - 1);
    const room = Math.max(0, box.width - span);
    const left = align === 'start' ? 0 : align === 'end' ? room : room / 2;
    const top = Math.max(0, (box.height - (height + pitch * (rows - 1))) / 2) + row * pitch;
    positions.push({ x: left + column * step, y: top, row, column });
  }
  return positions;
}

/** The hand's display plan: when to stack automatically, and the final geometry. */
export function planHand(cards, definitions, box, options, { order = 'auto', stack = 'auto' } = {}) {
  const fitFor = (count) => fitCards(count, box, options);
  const ordered = orderCards(cards, definitions, order === 'auto' ? (cards.length > 10 ? 'type' : 'deal') : order);
  let stacked = stack === 'on';
  let fit = fitFor(ordered.length);
  // Auto: stack once the overlap hides more than half of each card (or `options.stackBelow` of it).
  if (stack === 'auto' && (fit.overflow || fit.step < fit.width * (options.stackBelow ?? 0.5))) stacked = true;
  const piles = pileCards(ordered, definitions, stacked);
  if (stacked) fit = fitFor(piles.length);
  return { piles, fit, stacked, positions: placeCards(piles.length, fit, box, options) };
}

/** Sum of the counting faces by type (1 sword, 2 gun, 3 defence, 4 move, 5 special). */
export function faceTotals(cards, definitions) {
  const totals = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const card of cards) {
    const definition = definitions.get(card.id);
    if (!definition) continue;
    const face = activeFace(card, definition);
    if (face && totals[face.type] !== undefined) totals[face.type] += face.value;
  }
  return totals;
}
