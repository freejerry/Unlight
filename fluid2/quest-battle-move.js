import { BATTLE_CARD_ART, renderActionCard, valueMarkKey, withCardValues } from './battle-card.js';
import { playQuestBattleEffect } from './bgm.js';
import { getPreferences } from './preferences.js';
import { frameSide, frameSplit } from './frame.js';
import { previewHandPosition, previewHandRect, previewHandRects, previewHandHidden, previewPlayerTablePosition, previewOpponentTablePosition } from './battle-layout-preview/layout.js';
import { createTouchSelect } from './touch-select.js';
import { BATTLE_FPS, SPEED, followStageRate, stageFpsAt, stageMsBetween, waitStageFrames } from './stage-clock.js';

const art = new URL('./quest-art/', import.meta.url);
const directions = [
  ['back', '後退一格', 1], ['stay', '原地待機', 0],
  ['change', '更換角色', 3], ['forward', '前進一格', -1], ['done', '完成', null],
];
const constraintBits = { forward: 1, back: 2, stay: 4, change: 8 };
const moveMs = 200 / 1.7;
const printedCardFaces = new WeakMap();
// BaseHand passes ms / SPEED to SleepThread, which divides the int again before Thread.sleep(uint).
const rewrittenBeforeResetMs = Math.trunc(Math.trunc(600 / SPEED) / SPEED);
const rewrittenAfterResetMs = Math.trunc(Math.trunc(300 / SPEED) / SPEED);

export function rememberPrintedCardFace(card, canvas, definition, options) {
  printedCardFaces.set(card, () => renderActionCard(canvas, definition, options));
}

const handMinScale = .68;
const sweepEase = 'linear(0, 0.35158, 0.57955, 0.72737, 0.82322, 0.88537, 0.92567, 0.95181, 0.96875, 0.97974, 0.98686, 0.99148, 0.99448, 0.99642, 0.99768, 0.99849, 1)';
const sineOut = 'linear(0, .1951, .3827, .5556, .7071, .8315, .9239, .9808, 1)';

/** Original BaseHand geometry, including the count-based vertical centering and AS3 int conversion. */
// fluid2, split frames (16:9, 2:1): the player's hand is a fixed rectangle (frame.css .quest-battle-hand-plate) from
// the player's card to the avatar's column, two full-size rows high. Cards fill rows from the top left, full size
// while they fit side by side; then more rows (all rows equally long), down to three rows at two thirds of the size;
// past that the three rows close up. Nothing outside the rectangle moves with the number of cards.
export const HAND_RECT = { right: 580, top: 464, height: 184 };
export function handRectPosition(index, count, side) {
  const preview = previewHandPosition(index, count, side);
  if (preview) return preview;
  const left = 168 - side;
  const width = HAND_RECT.right - left;
  const [cardWidth, cardHeight, gap, marginX, marginY] = [56, 86, 4, 6, 6];
  const room = HAND_RECT.height - 2 * marginY;
  // The largest scale at which `rows` rows of `perRow(rows)` cards fit the rectangle's height and width.
  const perRow = rows => Math.ceil(count / rows);
  const byHeight = rows => (room + gap) / (rows * (cardHeight + gap));
  const byWidth = rows => (width - 2 * marginX + gap) / (perRow(rows) * (cardWidth + gap));
  // One row (the user's rule): as large as it fits, up to ONE_ROW_MAX, while that is at least full size. Then two
  // rows, then three, each at most full size; past three rows the cards close up.
  let rows = 1;
  let scale = Math.min(ONE_ROW_MAX, byHeight(1), byWidth(1));
  if (scale < 1) {
    rows = [2, 3].find(n => Math.min(byHeight(n), byWidth(n)) >= byHeight(n) - .001) ?? 3;
    scale = Math.min(1, byHeight(rows));
  }
  const per = perRow(rows);
  const step = per > 1 ? Math.min((cardWidth + gap) * scale, (width - 2 * marginX - cardWidth * scale) / (per - 1)) : 0;
  const row = Math.floor(index / per);
  const column = index % per;
  // The rows stand in the middle of the rectangle's height.
  const block = rows * cardHeight * scale + (rows - 1) * gap * scale;
  const top = HAND_RECT.top + (HAND_RECT.height - block) / 2;
  return {
    x: Math.round(left + marginX + cardWidth * scale / 2 + column * step),
    y: Math.round(top + cardHeight * scale / 2 + row * (cardHeight + gap) * scale),
    scale,
  };
}
const ONE_ROW_MAX = 1.6;

// fluid2: the player's hand runs along the plate lengthened into the frame's bands (frame.css), from its left end; on
// the split frames it is laid out in its rectangle (handRectPosition).
// The player's hand size last laid out, for the empty slots under it (quest-battle-entry.js lays them with the cards).
let handCount = 0;
const handCountWatchers = new Set();
export function watchQuestHandCount(watcher) {
  handCountWatchers.add(watcher);
  return () => handCountWatchers.delete(watcher);
}
export function questHandCount() {
  return handCount;
}

export function questHandCardPosition(index, count, opponent = false) {
  if (!opponent && count !== handCount) {
    handCount = count;
    for (const watcher of handCountWatchers) watcher(count);
  }
  if (!opponent && (frameSplit() || previewHandRect(frameSide()))) return handRectPosition(index, count, frameSide());
  const side = opponent ? 0 : frameSide();
  const width = opponent ? 460 : 560 + side + (frameSplit() ? 0 : side);
  const height = opponent ? 55 : 95;
  const spacing = opponent ? 20 : 60;
  const scale = Math.min(1, Math.max(handMinScale, width / count / spacing));
  const row = value => Math.ceil(spacing / width * handMinScale * value + .0001) - 1;
  const column = index % Math.ceil(width / spacing / handMinScale);
  const firstY = Math.trunc(-row(count) * height / 2 * handMinScale);
  const x = (opponent ? 730 : 202 - side) + Math.trunc(column * spacing * scale * (opponent ? -1 : 1));
  const y = (opponent ? -6 : 512) + Math.trunc(firstY + row(index) * height * handMinScale);
  return { x, y, scale };
}

export function questPlayerTableCardPosition(index, count) {
  return previewPlayerTablePosition(index, count) ?? {
    x: 380 + (index - (count - 1) / 2) * 60, y: 389, scale: 1,
  };
}

export function questOpponentTableCardPosition(index, count, covered = false) {
  return previewOpponentTablePosition(index, count, covered) ?? {
    x: 378 + ((count - 1) / 2 - index) * (covered ? 20 : 60), y: 127, scale: 1,
  };
}

function position(node, x, y, width, height) {
  node.style.left = `${x}px`;
  node.style.top = `${y}px`;
  if (width !== undefined) node.style.width = `${width}px`;
  if (height !== undefined) node.style.height = `${height}px`;
}

function skin(parent, source, root, className, x = source?.x, y = source?.y) {
  if (!source?.file) return;
  const image = document.createElement('img');
  image.src = root instanceof URL ? new URL(source.file, root) : root + source.file;
  image.alt = '';
  image.className = `quest-battle-control-art ${className}`;
  position(image, x, y, source.width, source.height);
  parent.append(image);
}

function bounds(hit, art) {
  if (Array.isArray(hit)) return hit;
  const { x, y, width, height } = hit ?? art;
  return [x, y, width, height];
}

const VALUE_MARK_SLOWDOWN = 2;

function mountValueMark(parent, { framesPerSecond, layers }, bornAt, signal) {
  const mark = document.createElement('span');
  mark.dataset.activeValueMark = '';
  mark.setAttribute('aria-hidden', 'true');
  Object.assign(mark.style, { position: 'absolute', inset: '0', pointerEvents: 'none' });
  parent.append(mark);
  const elapsed = stageMsBetween(bornAt, performance.now());
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  // Deliberately slower than Flash (user request 2026-12-13): each ribbon frame holds two stage frames.
  const frameMs = VALUE_MARK_SLOWDOWN * 1000 / framesPerSecond;
  for (const { file, x, y, width, height, columns, frameCount, blend, reducedFrame, delayFrames = 0 } of layers) {
    const strip = document.createElement('span');
    position(strip, x, y, width, height);
    Object.assign(strip.style, { position: 'absolute',
      backgroundImage: `url("${BATTLE_CARD_ART}${file}")`, backgroundRepeat: 'no-repeat', mixBlendMode: blend });
    mark.append(strip);
    const offset = frame => `${-(frame % columns) * width}px ${-Math.floor(frame / columns) * height}px`;
    if (reduced) strip.style.backgroundPosition = offset(reducedFrame ?? Math.floor(frameCount / 2));
    else {
      const frames = Array.from({ length: frameCount + 1 }, (_, i) => ({
        backgroundPosition: offset(i % frameCount), easing: 'steps(1, end)',
      }));
      const duration = frameCount * frameMs;
      const animation = followStageRate(strip.animate(frames, { duration, iterations: Infinity }), BATTLE_FPS);
      animation.currentTime = Math.max(0, elapsed - delayFrames * frameMs) % duration;
      signal.addEventListener('abort', () => animation.cancel(), { once: true });
    }
  }
  return mark;
}

function displaced(node, frames, signal) {
  if (signal.aborted || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const animation = node.animate(frames, { duration: moveMs, easing: sineOut });
  const cancel = () => animation.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  void animation.finished.catch(() => {}).finally(() => signal.removeEventListener('abort', cancel));
  return animation;
}

function displayedCardPose(node, flight) {
  const style = flight ? getComputedStyle(node) : node.style;
  const [dx, dy] = (style.translate ?? '').split(' ').map(Number.parseFloat);
  return {
    x: Number.parseFloat(node.style.left) + (dx || 0),
    y: Number.parseFloat(node.style.top) + (dy || 0),
    scale: Number.parseFloat(style.scale) || 1,
  };
}

function placeCard(node, { x, y, scale }, signal, flight, animate = true) {
  if ((animate || !flight) && Number.parseFloat(node.style.left) === x && Number.parseFloat(node.style.top) === y &&
      Number.parseFloat(node.style.scale) === scale) return;
  const from = displayedCardPose(node, flight);
  flight?.cancel();
  position(node, x, y);
  node.style.scale = String(scale);
  if (!animate || !Number.isFinite(from.x) || !Number.isFinite(from.y)) return;
  const dx = from.x - x;
  const dy = from.y - y;
  if (dx || dy || from.scale !== scale) {
    return displaced(node, [{ translate: `${dx}px ${dy}px`, scale: String(from.scale) },
      { translate: '0px 0px', scale: String(scale) }], signal);
  }
}

// DeckArea.as:134–155 schedules count i+1 at 10 + i*20ms, without SPEED scaling.
export function animateInitialDeckCount(total, paint, signal) {
  if (!Number.isInteger(total) || total < 0 || signal.aborted) return;
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  if (total === 0 || preference.matches) {
    paint(total);
    return;
  }

  const started = performance.now();
  let current = 0;
  let frame;

  function cancel() {
    cancelAnimationFrame(frame);
    signal.removeEventListener('abort', cancel);
  }

  function update(now) {
    const elapsed = now - started;
    const next = preference.matches ? total : Math.min(total, Math.max(0, 1 + Math.floor((elapsed - 10) / 20)));
    if (next > current) {
      current = next;
      paint(current);
    }
    if (current === total || signal.aborted) cancel();
    else frame = requestAnimationFrame(update);
  }

  paint(current);
  if (signal.aborted) return;
  signal.addEventListener('abort', cancel, { once: true });
  frame = requestAnimationFrame(update);
  return cancel;
}

export async function sweepQuestTableCards(hands, reveal, { signal, isCurrent, animate, wait, retained = false, audience = false }) {
  const live = () => !signal.aborted && isCurrent();
  const sides = [
    [hands.playerTable, reveal.playerCards, audience && reveal.playerLocked, 0],
    [hands.opponentTable, reveal.opponentCards, reveal.opponentLocked, reveal.opponentBackCount ?? 0],
  ];

  for (const [table, cards, locked, backs] of sides) {
    if (!live()) return;
    const ids = new Set(cards.map(({ id }) => String(id)));
    const nodes = Array.from(table.children);
    const spent = nodes.filter(node =>
      (node.classList.contains('quest-battle-reveal-card') || (retained && node.classList.contains('quest-battle-hand-card'))) &&
      (locked ? node.dataset.locked === 'true' : ids.has(node.dataset.cardId))).slice(0, cards.length);
    if (backs > 0) {
      spent.push(...nodes.filter(node => node.dataset.cardId === undefined && (node.classList.contains('quest-battle-dealt-back') ||
        (node.classList.contains('quest-battle-reveal-card') && node.dataset.locked === 'true'))).slice(0, backs));
    }
    const hidden = table.hidden;
    if (retained && spent.length) table.hidden = false;
    await Promise.all(spent.map(async (card, index) => {
      await throwQuestCard(card, index, { signal, live, animate, wait });
      if (live()) card.remove();
    }));
    if (live()) {
      table.dataset.count = String(table.children.length);
      if (retained) table.hidden = hidden;
    }
  }

  if (live()) hands.opponentTable.setAttribute('aria-label', `對手已放置 ${hands.opponentTable.children.length} 張牌`);
}

function throwQuestCard(card, index, { signal, live, animate, wait }) {
  card.dataset.sweep = 'discard';
  const x = 40 - Number.parseFloat(card.style.left);
  const y = 105 - Number.parseFloat(card.style.top);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !Number.isFinite(x) || !Number.isFinite(y)) {
    if (live()) playQuestBattleEffect('deal', signal);
    return;
  }
  // BaseHand passes the slot delay in seconds. BaseSound converts to int ms, then SleepThread scales it.
  const stagger = (index + 1) * .04;
  const soundDelay = Math.trunc(Math.trunc(stagger * .7 * 1000) / SPEED);
  const fly = () => {
    void wait(soundDelay, signal).then(() => { if (live()) playQuestBattleEffect('deal', signal); });
    return animate(card, [{ translate: '0 0', scale: card.style.scale || '1' },
      { translate: `${x}px ${y}px`, scale: '1' }], moveMs, signal, stagger * 1000 / SPEED, sweepEase);
  };
  if (card.dataset.rewritten !== 'true') return fly();
  return wait(rewrittenBeforeResetMs, signal).then(async () => {
    if (!live()) return;
    await printedCardFaces.get(card)?.();
    if (!live()) return;
    printedCardFaces.delete(card);
    delete card.dataset.rewritten;
    await wait(rewrittenAfterResetMs, signal);
    if (live()) await fly();
  });
}

export function createCoveredOpponentCards(hands, signal) {
  const { opponent: hand, opponentTable: table } = hands;
  const active = new Map();
  const positionHand = (index, count) => questHandCardPosition(index, count, true);
  const positionTable = (index, count) => questOpponentTableCardPosition(index, count, true);

  function back() {
    const canvas = document.createElement('canvas');
    canvas.className = 'quest-battle-dealt-back';
    canvas.setAttribute('aria-hidden', 'true');
    void renderActionCard(canvas, null, { signal, back: true });
    return canvas;
  }

  function placeBacks(parent, cards, count, locate, moving, transfers, label) {
    if (!Number.isSafeInteger(count) || count < 0) return;
    while (cards.length > count) cards.pop().remove();
    while (cards.length < count) cards.push(back());
    cards.forEach((node, index) => {
      if (parent.children[index] !== node) parent.insertBefore(node, parent.children[index] ?? null);
      const flight = active.get(node);
      const animation = placeCard(node, locate(index, count), signal, flight, moving);
      node.style.zIndex = parent === table ? String(count - index) : '';
      if (!animation) return;
      if (transfers.has(node)) node.dataset.coveredTransfer = parent === table ? 'to-table' : 'to-hand';
      active.set(node, animation);
      void animation.finished.catch(() => {}).finally(() => {
        if (active.get(node) !== animation) return;
        active.delete(node);
        delete node.dataset.coveredTransfer;
      });
    });
    parent.dataset.count = String(count);
    parent.setAttribute('aria-label', label(count));
  }

  // FoeHand.addHandler runs once per deferred command and the duel loop (QuestView/GameView eventWait) evaluates one command
  // every two stage frames (stage-clock.js), so cards the server reports together still leave the hand one after another.
  const commandLoopMs = () => 2 * 1000 / stageFpsAt();
  let stagger = null;
  let lastTransfer = -Infinity;
  function cancelStagger() {
    if (!stagger) return;
    clearTimeout(stagger.timer);
    stagger.resolve();
    stagger = null;
  }
  function drawLater(handCount, tableCount, delay) {
    let resolve;
    const done = new Promise((settle) => { resolve = settle; });
    stagger = { done, resolve, hand: handCount, table: tableCount, timer: setTimeout(() => {
      stagger = null;
      resolve();
      cards.draw(handCount, tableCount);
    }, delay) };
  }

  const cards = {
    draw(handCount, tableCount, transfer = true) {
      if (stagger && transfer && stagger.hand === handCount && stagger.table === tableCount) return Array.from(hand.children);
      cancelStagger();
      const handCards = Array.from(hand.children);
      const sameHand = !Number.isSafeInteger(handCount) || hand.dataset.count === String(handCount);
      const sameTable = !Number.isSafeInteger(tableCount) ||
        (table.dataset.count === String(tableCount) && table.dataset.locked === undefined);
      if (signal.aborted || (sameHand && sameTable)) return handCards;
      const tableCards = Array.from(table.children).filter(node => node.classList.contains('quest-battle-dealt-back'));
      if (Number.isSafeInteger(tableCount) && tableCards.length !== table.children.length) table.replaceChildren(...tableCards);
      const toTable = tableCount - tableCards.length;
      const balanced = transfer && Number.isSafeInteger(handCount) && Number.isSafeInteger(tableCount) &&
        hand.dataset.count === String(handCards.length) && table.dataset.count === String(tableCards.length) &&
        handCards.length - handCount === toTable && toTable !== 0;
      if (balanced && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const now = performance.now();
        const wait = lastTransfer + commandLoopMs() - now;
        if (wait > 0) {
          drawLater(handCount, tableCount, wait);
          return handCards;
        }
        if (Math.abs(toTable) > 1) {
          const step = Math.sign(toTable);
          cards.draw(handCards.length - step, tableCards.length + step);
          drawLater(handCount, tableCount, commandLoopMs());
          return handCards;
        }
        lastTransfer = now;
      }
      const moves = new Set();
      if (balanced) {
        // FoeHand moves the first anonymous back on either transfer, regardless of the wire index.
        const [source, target] = toTable > 0 ? [handCards, tableCards] : [tableCards, handCards];
        for (const node of source.splice(0, Math.abs(toTable))) {
          target.push(node);
          moves.add(node);
        }
      }
      placeBacks(hand, handCards, handCount, positionHand, transfer, moves, count => `對手手牌 ${count} 張`);
      placeBacks(table, tableCards, tableCount, positionTable, transfer, moves, count => `對手已放置 ${count} 張牌`);
      if (Number.isSafeInteger(tableCount)) delete table.dataset.locked;
      return handCards;
    },
    async settled() {
      while (stagger) await stagger.done;
      return Promise.allSettled([...active.values()].map(animation => animation.finished));
    },
    async sweepLast(tableCount, { signal, live, animate, wait, revealedId, loadActionCards }) {
      const node = table.lastElementChild;
      if (table.children.length !== tableCount || !node?.classList.contains('quest-battle-dealt-back')) return;
      playQuestBattleEffect('event-card', signal);
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (revealedId !== undefined) {
        // FoeEntrant.openEventCard sends dir=true. FoeHand turns that same clip upright and brings it in front.
        const lookup = AbortSignal.any([signal, AbortSignal.timeout(300)]);
        const definitions = await loadActionCards([revealedId], lookup);
        const definition = definitions.get(revealedId);
        const face = document.createElement('canvas');
        const painted = definition && await renderActionCard(face, definition, { signal, reversed: false });
        if (!live() || node.parentNode !== table) return;
        playQuestBattleEffect('reveal', signal);
        if (painted) {
          // ActionCardClip.flip selects the static front frame with ActionCardFrame.onReverse.
          node.style.zIndex = String(tableCount + 1);
          node.width = face.width;
          node.height = face.height;
          node.getContext('2d').drawImage(face, 0, 0);
          node.dataset.revealedEventCardId = String(revealedId);
          node.dataset.up = 'true';
        }
        if (!reduced) {
          // FoeHand's openCard waits 100 ms, then next(waitEnd) runs on the next ENTER_FRAME and waits 300 ms.
          await wait(100, signal);
          await waitStageFrames(1, signal);
          await wait(300, signal);
        }
      } else if (!reduced) await wait(400, signal);
      if (!live() || node.parentNode !== table) return;
      await throwQuestCard(node, tableCount - 1, { signal, live, animate, wait });
      if (!live() || node.parentNode !== table) return;
      node.remove();
      table.dataset.count = String(table.children.length);
      table.setAttribute('aria-label', `對手已放置 ${table.children.length} 張牌`);
    },
  };
  return cards;
}

export function createQuestBattleMove({
  battle, scene, readBattle = () => scene?.snapshot?.adventure?.battle,
  encounterKey, hud, hands, controls, combatControls, status, multi, signal, isCurrent, animate, wait,
  beforeCardUse, holdCardUse, loadActionCards, audience = false, presentedConstraint, pacer,
}) {
  const cards = new Map();
  const buttons = new Map();
  const discardAnimations = new Set();
  const cardUseAnimations = new Map();
  let discardLayer;
  const removalSequence = { discards: 0, uses: 0 };
  let definitions = new Map();
  let cardArt;
  let snapshot;
  let localAction = null;
  let clickGate;
  let timedOut = false;
  let autoSent = false;
  let compactSignature;
  let audienceTableSwept = false;
  let drawn = false;
  let combat = false;
  let turn = 1;
  let exchangeKey;
  let combatRole;
  let moveEnabled = true;
  let moveCardsReady = false;
  let dealState;
  let combatDone;
  // fluid2 touch batches: while held, server snapshots do not re-lay the hand and table; present() has already shown
  // the batch's end state, card after card, and the release lays out what the server finally holds.
  let held = false;

  function live() { return !signal.aborted && isCurrent(); }
  function combatTurn() {
    return combat && snapshot?.phase === 'moved' && snapshot.exchange &&
      (snapshot.exchange.key ?? `${snapshot.exchange.turn}:${snapshot.exchange.index}`) === exchangeKey;
  }
  function selectable() {
    // A spectator only watches the host's drops (WatchView has no DuelCtrl input).
    if (audience) return false;
    if (!combat) return moveEnabled && snapshot?.phase === 'move' && (snapshot.ready?.turn ?? turn) === turn && !snapshot.moveSubmitted;
    return combatTurn() && snapshot.exchange.inputAvailable !== false && !snapshot.exchange.submitted &&
      ['attack', 'defense'].includes(combatRole) && snapshot.exchange.phase === combatRole;
  }
  function canSend(kind, batch = false) {
    return live() && drawn && selectable() && !snapshot.operation && !localAction && (batch || !clickGate)
      && (combat || kind === 'direction' || moveCardsReady);
  }

  signal.addEventListener('abort', () => clearTimeout(clickGate), { once: true });

  // fluid2: on touch-first devices a long press selects cards and the action buttons play, take back or rotate them
  // (touch-select.js); the taps on a card and its rotate button are then not used.
  const touch = createTouchSelect({
    battle, hands, cards, signal, selectable,
    send: (kind, value) => send(kind, value, undefined, true),
    canSend: (kind) => canSend(kind, true),
    hold(on) {
      held = on;
      if (on) return;
      compactSignature = undefined;
      if (live()) update(readBattle());
    },
    present,
    handRect() {
      const side = frameSide();
      const areas = previewHandRects();
      if (areas) return areas.map(rect => ({ left: rect.left, top: rect.top, width: rect.right - rect.left, height: rect.height }));
      if (frameSplit()) return { left: 168 - side, top: HAND_RECT.top, width: HAND_RECT.right - 168 + side, height: HAND_RECT.height };
      return { left: 172 - side, top: 464, width: 590 + 2 * side, height: 100 };
    },
  });

  function pauseClicks(milliseconds) {
    clearTimeout(clickGate);
    clickGate = setTimeout(() => {
      clickGate = undefined;
      update(readBattle());
    }, milliseconds);
  }

  function errorMessage(error) {
    if (error?.kind === 'quest-battle-uncertain') return combat ? '無法確認攻防操作。' : '無法確認移動操作。';
    if (['quest-card-rejected', 'match-duel-card-rejected', 'match-duel-rotation-rejected'].includes(error?.kind)) return '伺服器未接受這張牌的操作。';
    if (['quest-direction-rejected', 'match-duel-direction-rejected'].includes(error?.kind)) return '伺服器未接受這個移動方向。';
    if (error?.kind === 'quest-character-unavailable') return '目前無法更換角色。';
    return '';
  }

  async function send(kind, value, origin, batch = false) {
    const cardAction = kind === 'add' || kind === 'remove' || kind === 'rotate';
    if (!canSend(kind, batch) || (dealState && cardAction)) return;
    const operation = (combat ? {
      rotate: 'rotateBattleCard', add: 'addBattleCard', remove: 'removeBattleCard', commit: 'commitBattle',
    } : {
      direction: 'chooseMove', rotate: 'rotateMoveCard', add: 'addMoveCard',
      remove: 'removeMoveCard', commit: 'commitMove',
    })[kind];
    if (typeof scene?.[operation] !== 'function') return;
    const entry = cards.get(value)?.entry;
    const eventDrop = kind === 'add' && (entry?.recovery || entry?.chance);
    const previous = document.activeElement === origin && origin?.matches(':focus-visible');
    localAction = kind;
    if (!batch && (kind === 'add' || kind === 'remove')) pauseClicks(250);
    status.value = '';
    updateControls();
    try {
      const args = value === undefined ? [] : [value];
      const scope = combat ? { exchangeKey } : { moveTurn: turn };
      const next = await scene[operation](...args, { signal, encounterKey, ...scope });
      if (!live()) return;
      update(next ?? readBattle());
      const ownCard = cards.get(value);
      if (batch) return;
      if (kind === 'rotate') {
        pauseClicks(150);
        playQuestBattleEffect('rotate', signal);
      }
      else if ((kind === 'add' || kind === 'remove') && !eventDrop) playQuestBattleEffect('deal', signal);
      if (previous && kind === 'direction') {
        status.value = directions.find(([, , direction]) => direction === value)?.[1] ?? '';
        const alternative = [...buttons.values()].find(button => !button.hidden && !button.disabled);
        alternative?.focus({ preventScroll: true });
      } else if (previous && ownCard && (kind === 'add' || kind === 'remove')) {
        ownCard.primary.focus({ preventScroll: true });
      } else if (previous && kind === 'commit') {
        status.focus({ preventScroll: true });
      }
    } catch (error) {
      if (live()) status.value = errorMessage(error);
    } finally {
      localAction = null;
      if (live()) {
        update(readBattle());
      }
    }
  }

  function makeButton(key, name, value, combatButton = false) {
    if (key === 'change' && !multi) return;
    const command = key === 'done' ? hud.done : hud.moveButtons?.[key];
    if (!command?.up) return;
    const { up, over, down, hit, disabled } = command;
    const target = bounds(hit, up);
    const ox = key === 'done' ? 0 : command[multi ? 'x3v3' : 'x1v1'];
    const oy = key === 'done' ? 0 : command.y;
    const [x, y, width, height] = target;
    const button = document.createElement('button');
    button.type = 'button';
    // DropTable in watch mode: the done button is never visible, and moveButtonsEnabled(false) only turns
    // mouseChildren off, so the direction buttons keep their normal face without reacting.
    if (audience) {
      if (key === 'done') button.hidden = true;
      button.inert = true;
    }
    button.dataset[combatButton ? 'combatCommand' : 'moveCommand'] = key;
    button.setAttribute('aria-label', name);
    position(button, ox + x, oy + y, width, height);
    for (const [state, source] of [['up', up], ['over', over], ['down', down], ['disabled', disabled]]) {
      skin(button, source, art, `quest-battle-art-${state}`, source?.x - x, source?.y - y);
    }
    button.addEventListener('click', () => {
      if (button.hidden || button.disabled) return;
      if (combatButton !== combat) return;
      if (key === 'done') return send('commit', undefined, button);
      return send('direction', value, button);
    }, { signal });
    (combatButton ? combatControls : controls).append(button);
    if (!combatButton) buttons.set(key, button);
    return button;
  }

  for (const [key, name, value] of directions) makeButton(key, name, value);
  if (combatControls) combatDone = makeButton('done', '完成', null, true);

  function upgradeCard(node, entry) {
    const id = entry.id;
    const primary = document.createElement('button');
    primary.type = 'button';
    primary.className = 'quest-battle-card-primary';
    primary.append(...node.childNodes);
    const rotate = document.createElement('button');
    rotate.type = 'button';
    rotate.className = 'quest-battle-card-rotate';
    rotate.setAttribute('aria-label', `翻轉卡片 ${id}`);
    const hint = document.createElement('span');
    hint.className = 'quest-battle-card-hint';
    hint.setAttribute('aria-hidden', 'true');
    node.append(primary, hint, rotate);
    const record = { node, primary, rotate, hint, entry, zone: 'hand', bornAt: performance.now() };
    cards.set(id, record);
    primary.addEventListener('click', () => {
      if (touch.enabled) return;
      if (record.entry.playable) void send(record.zone === 'hand' ? 'add' : 'remove', id, primary);
    }, { signal });
    rotate.addEventListener('click', () => {
      if (touch.enabled) return;
      if (record.entry.playable) void send('rotate', id, rotate);
    }, { signal });
    return record;
  }

  function paintCard(record, entry, turned = true) {
    const { node, primary } = record;
    node.dataset.up = String(entry.up);
    node.setAttribute('aria-label', `${entry.event ? '事件牌' : '行動牌'} ${entry.id}，${entry.up ? '正向' : '反向'}`);
    const printed = definitions.get(entry.id);
    const card = withCardValues(printed, entry.values);
    const face = entry.up ? card?.upper : card?.lower;
    if (face) {
      node.dataset.faceType = String(face.type);
      node.dataset.faceValue = String(face.value);
    }
    if (card?.image) node.dataset.eventImage = card.image;
    else delete node.dataset.eventImage;
    // An ActionCardClip stays marked as rewritten until it is wiped, also after the values were reset.
    if (entry.values) node.dataset.rewritten = 'true';
    const locked = entry.locked === true;
    node.dataset.locked = String(locked);
    updateHint(node);
    if (!card) return;
    const canvas = document.createElement('canvas');
    const orientation = entry.up;
    const state = cardState(entry);
    // BaseHand.cardLock: FlipCardsThread shows the large locked back (acframe "lLock") over the hand card.
    const options = locked ? { signal, back: true, large: true, locked: true } : { signal, reversed: !orientation };
    if (locked) canvas.className = 'quest-battle-card-full-back';
    void renderActionCard(canvas, card, options).then(painted => {
      if (!painted || !live() || record.entry.up !== orientation || cardState(record.entry) !== state) return;
      primary.replaceChildren(canvas);
      if (entry.values && !locked) rememberPrintedCardFace(node, canvas, printed, options);
      if (turned) displaced(canvas, [{ transform: orientation ? 'rotate(180deg)' : 'rotate(-180deg)' }, { transform: 'none' }], signal);
    });
  }

  function cardState({ locked, values }) {
    return `${locked === true ? 'L' : ''}${values ? `${values.upper}/${values.lower}` : ''}`;
  }

  function updateHint(node) {
    const type = Number(node.dataset.faceType);
    const expected = combat ? snapshot?.exchange?.playerAttacks ? (snapshot.result?.distance === 1 ? 1 : 2) : 3 : 4;
    node.dataset.moveHint = String(type === expected && node.dataset.locked !== 'true' && getPreferences().arrow);
  }

  function syncZone(parent, entries, zone, keepPlacement = false) {
    parent.dataset.count = String(entries.length);
    // SC cardLock and the card value update come one per card (both sides' value updates included), each its own
    // queued command, so each card changes in its place in the battle's command order. The unlock is one command.
    entries.forEach((entry, i) => {
      const record = cards.get(entry.id);
      if (!record) return;
      const { node, primary } = record;
      const rotated = record.entry.up !== entry.up;
      const restated = cardState(record.entry) !== cardState(entry);
      const flipped = (record.entry.locked === true) !== (entry.locked === true);
      const eventDrop = zone === 'table' && record.zone === 'hand' && (entry.recovery || entry.chance);
      record.entry = entry;
      record.zone = zone;
      node.dataset.zone = combat && zone === 'table' ? 'combat' : zone;
      const action = zone === 'hand' ? '出牌' : '收回';
      primary.setAttribute('aria-label', `${action} ${entry.event ? '事件牌' : '行動牌'} ${entry.id}`);
      const perCard = !rotated && restated && Number.isSafeInteger(entry.commandOrder)
        && (entry.locked === true || entry.values);
      const apply = () => {
        if (rotated || restated) paintCard(record, entry, rotated);
        else updateHint(node);
        // FlipCardsThread: the card-open sound on a lock, the card-set sound when the lock is lifted.
        if (flipped) playQuestBattleEffect(entry.locked ? 'reveal' : 'reveal-locked', signal);
      };
      if (perCard && pacer) {
        // The battle's shared command queue keeps the card commands in line with the statuses and skill names.
        const order = entry.commandOrder;
        pacer.register?.(order);
        const run = () => {
          if (!live()) return;
          const delay = pacer.delay(undefined, order);
          if (delay > 0) { setTimeout(run, delay); return; }
          pacer.mark(undefined, undefined, order);
          if (record.entry === entry) apply();
        };
        run();
      } else apply();

      if (parent.children[i] !== node) parent.insertBefore(node, parent.children[i] ?? null);
      node.toggleAttribute("data-preview-hand-hidden", zone === "hand" && previewHandHidden(i, entries.length, frameSide()));
      if (keepPlacement) return;
      const target = zone === 'hand' ? questHandCardPosition(i, entries.length)
        : questPlayerTableCardPosition(i, entries.length);
      const flight = placeCard(node, target, signal, record.flight);
      if (flight) {
        record.flight = flight;
        void flight.finished.catch(() => {}).finally(() => {
          if (record.flight === flight) record.flight = undefined;
        });
      }
      if (eventDrop) {
        record.placement = flight?.finished.catch(() => {});
        playQuestBattleEffect('deal', signal);
      }
    });
  }

  // fluid2 touch batch: the cards move (or turn) one after another, each two stage frames after the one before, as the
  // opponent's covered cards leave its hand (createCoveredOpponentCards), while the server takes them one at a time.
  async function present(kind, ids) {
    const step = () => 2 * 1000 / stageFpsAt();
    const entriesOf = parent => [...parent.children].map(node => cards.get(Number(node.dataset.cardId)))
      .filter(record => record?.node.parentNode === parent).map(record => record.entry);
    let hand = entriesOf(hands.player);
    let table = entriesOf(hands.playerTable);
    for (const [index, id] of ids.entries()) {
      if (index) await wait(step(), signal);
      const record = cards.get(id);
      if (!live() || !record) continue;
      if (kind === 'rotate') {
        const entry = { ...record.entry, up: !record.entry.up };
        record.entry = entry;
        paintCard(record, entry, true);
        playQuestBattleEffect('rotate', signal);
        continue;
      }
      const [from, to] = kind === 'add' ? [hand, table] : [table, hand];
      const entry = from.find(item => item.id === id);
      if (!entry) continue;
      if (kind === 'add') { hand = hand.filter(item => item !== entry); table = [...table, entry]; }
      else { table = table.filter(item => item !== entry); hand = [...hand, entry]; }
      syncZone(hands.player, hand, 'hand');
      syncZone(hands.playerTable, table, 'table');
      if (!(kind === 'add' && (entry.recovery || entry.chance))) playQuestBattleEffect('deal', signal);
    }
  }

  function updateControls() {
    if (!snapshot) return;
    touch.sync();
    const enabled = canSend('add');
    const directionsEnabled = canSend('direction');
    const { direction, phase, operation, moveSubmitted } = snapshot;
    battle.dataset.operation = operation ?? localAction ?? '';
    battle.dataset.direction = Number.isInteger(direction) ? String(direction) : '';
    const active = combat ? selectable() : moveEnabled && moveCardsReady && drawn && (phase === 'move' || phase === 'committing');
    for (const [key, , value] of directions) {
      const button = buttons.get(key);
      if (!button) continue;
      const selected = value !== null && value === direction;
      button.hidden = selected || (key === 'done' && (audience || moveSubmitted || ['settling', 'moved'].includes(phase)));
      if (value !== null) button.setAttribute('aria-pressed', String(value === direction));
      // DropTable.plConstraintHandler is the only setFrame caller: a shut action (CONSTRAINT_CHARA_CHANGE = 8 for
      // the change button) shows the disabled frame until the flags clear; phase gating never changes the art.
      if (value !== null) button.disabled = Boolean((presentedConstraint?.() ?? snapshot.constraint ?? 0) & constraintBits[key]);
      const available = key === 'done' ? enabled : directionsEnabled;
      button.setAttribute('aria-disabled', String(audience || combat || !available || button.disabled));
    }
    if (combatDone) {
      const ownDrop = combatTurn() && snapshot.exchange.inputAvailable !== false && ['attack', 'defense', 'committing'].includes(snapshot.exchange.phase);
      combatDone.hidden = audience || !ownDrop || snapshot.exchange.submitted === true;
      combatDone.setAttribute('aria-disabled', String(!combat || !enabled));
    }
    const canRotate = typeof scene?.[combat ? 'rotateBattleCard' : 'rotateMoveCard'] === 'function';
    // Entrant point updates (SC82) activate the counted table cards: ActionCardClip.valueOn shows the ribbon of the
    // face on top, in the attack and the defence drop alike, until the card is swept or the next update clears it.
    // In the move phase Entrant#point_check(POINT_CHECK_MOVE) reports the player's own move table the same way.
    const valueMarks = cardArt?.valueMarks;
    const activePoints = !valueMarks ? null : combat ? (combatTurn() ? snapshot.exchange.activePlayerCardIds : null)
      : snapshot?.moveActiveCardIds ?? null;
    for (const record of cards.values()) {
      const { node, primary, rotate, entry } = record;
      const allowed = enabled && !dealState && entry.playable;
      node.dataset.playable = String(entry.playable);
      primary.tabIndex = active && !dealState && entry.playable ? 0 : -1;
      rotate.tabIndex = canRotate ? primary.tabIndex : -1;
      primary.setAttribute('aria-disabled', String(!allowed));
      rotate.setAttribute('aria-disabled', String(!allowed || !canRotate));
      rotate.hidden = !active || !entry.playable || !canRotate || !cardArt?.rotate?.up;
      const markType = record.zone === 'table' && activePoints?.includes(entry.id) ? valueMarkKey(node, cardArt) : '';
      const markArt = markType ? valueMarks[markType] : null;
      if (record.valueMark && record.valueMark.dataset.type !== markType && markArt) {
        record.valueMark.remove();
        record.valueMark = null;
      }
      if (markArt && !record.valueMark) {
        record.valueMark = mountValueMark(node, markArt, record.bornAt, signal);
        record.valueMark.dataset.type = markType;
      }
      if (record.valueMark) record.valueMark.hidden = !markArt;
    }
    markRevealedCards();
  }

  // The opened table cards (both sides after a drop finish, and the foe's) are separate nodes; each keeps its ribbon
  // while its id is active, as each side's ActionCardClip does until the sweep calls valueOff.
  function markRevealedCards() {
    const valueMarks = cardArt?.valueMarks;
    const snapshot = readBattle();
    const exchange = valueMarks && snapshot?.exchange;
    for (const [table, ids] of [[hands.playerTable, exchange?.activePlayerCardIds],
      [hands.opponentTable, exchange?.activeOpponentCardIds]]) {
      for (const node of table?.querySelectorAll(':scope > .quest-battle-reveal-card') ?? []) {
        const id = Number(node.dataset.cardId);
        const markType = ids?.includes(id) ? valueMarkKey(node, cardArt) : '';
        const markArt = markType ? valueMarks[markType] : null;
        let mark = node.querySelector(':scope > [data-active-value-mark]');
        if (mark && mark.dataset.type !== markType && markArt) {
          mark.remove();
          mark = null;
        }
        if (markArt && !mark) {
          mark = mountValueMark(node, markArt, performance.now(), signal);
          mark.dataset.type = markType;
        }
        if (mark) mark.hidden = !markArt;
      }
    }
  }
  for (const table of [hands.playerTable, hands.opponentTable]) {
    table?.addEventListener('quest-cards-revealed', () => { if (live()) markRevealedCards(); }, { signal });
  }

  async function revealAudienceEventCard({ node, primary }, revealedId) {
    // AudienceHand opens only the last drop. The art lookup is presentation-only, and cannot hold the Watch replay.
    const lookupSignal = AbortSignal.any([signal, AbortSignal.timeout(300)]);
    const definitions = await loadActionCards([revealedId], lookupSignal);
    if (!live()) return;
    const definition = definitions.get(revealedId);
    const canvas = document.createElement('canvas');
    const painted = definition && await renderActionCard(canvas, definition, { signal }).catch(() => false);
    if (!live()) return;
    playQuestBattleEffect('reveal', signal);
    const back = primary.firstElementChild;
    if (painted && back) await animate(back, [{ scale: '1 1' }, { scale: '.02 1' }], 50, signal);
    if (!live()) return;
    if (painted) {
      node.dataset.revealedEventCardId = String(revealedId);
      primary.replaceChildren(canvas);
      await animate(canvas, [{ scale: '.02 1' }, { scale: '1 1' }], 50, signal);
    } else if (!matchMedia('(prefers-reduced-motion: reduce)').matches) await wait(100, signal);
    if (live() && !matchMedia('(prefers-reduced-motion: reduce)').matches) await wait(300, signal);
  }

  function discardCards(discards, used = false) {
    if (!drawn || (!combat && !moveEnabled)) return;
    const kind = used ? 'uses' : 'discards';
    for (const receipt of discards ?? []) {
      const { sequence, id, revealedId, turn: receiptTurn, exchangeKey: receiptExchange } = receipt;
      if (sequence <= removalSequence[kind] || receiptTurn !== turn || receiptExchange !== (combat ? exchangeKey : null)) continue;
      const card = cards.get(id);
      if (!card) {
        removalSequence[kind] = sequence;
        continue;
      }
      const { node, primary, rotate } = card;
      const from = used ? hands.playerTable : hands.player;
      if (used && (receipt.kind === 'chance' || revealedId) && node.parentNode === hands.player) {
        // A single presentation update can contain both the confirmed placement and use.
        const placed = Array.from(from.children).flatMap(child => {
          const entry = cards.get(Number(child.dataset.cardId))?.entry;
          return entry ? [entry] : [];
        });
        syncZone(from, [...placed, card.entry], 'table');
      }
      if (used && holdCardUse?.(receipt)) break;
      removalSequence[kind] = sequence;
      const index = Array.from(from.children).indexOf(node);
      if (index === -1) continue;
      if (!discardLayer) {
        discardLayer = document.createElement('ol');
        discardLayer.id = 'quest-battle-hand-discards';
        discardLayer.setAttribute('aria-hidden', 'true');
        discardLayer.inert = true;
        hands.root.append(discardLayer);
      }
      if (node.contains(document.activeElement)) status.focus({ preventScroll: true });
      primary.disabled = true;
      rotate.disabled = true;
      rotate.hidden = true;
      node.dataset.playable = 'false';
      node.dataset[used ? 'cardUseSequence' : 'handDiscardSequence'] = String(sequence);
      discardLayer.append(node);
      if (revealedId) audienceTableSwept = true;
      from.dataset.count = String(from.children.length);
      cards.delete(id);
      const options = { signal, live, animate, wait };
      const throwCard = used ? Promise.all([card.placement, beforeCardUse?.(receipt)]).then(async () => {
        if (!live()) return;
        if (revealedId) await revealAudienceEventCard(card, revealedId);
        if (!live()) return;
        playQuestBattleEffect('event-card', signal);
        return throwQuestCard(node, index, options);
      // BaseHand.getVanishACThread: a stolen card disappears where it lies after 0.1 s.
      }) : receipt.steal ? wait(100 / 1.7, signal) : throwQuestCard(node, index, options);
      const removal = Promise.resolve(throwCard).finally(() => {
        node.remove();
        discardAnimations.delete(removal);
        if (used) cardUseAnimations.delete(sequence);
      });
      discardAnimations.add(removal);
      if (used) cardUseAnimations.set(sequence, removal);
    }
  }

  function update(result) {
    if (!result || !live()) return;
    snapshot = result;
    discardCards(result.handDiscards);
    discardCards(result.usedCards, true);
    const entries = result.hand;
    const table = combat ? result.exchange?.battleTable : result.moveTable;
    const currentMove = moveEnabled && (result.ready?.turn ?? turn) === turn && ['move', 'committing', 'settling'].includes(result.phase);
    if (held && Array.isArray(entries) && Array.isArray(table)) {
      for (const entry of [...entries, ...table]) {
        if (cards.has(entry.id)) cards.get(entry.id).entry = { ...entry, up: cards.get(entry.id).entry.up };
      }
    } else if (drawn && dealState !== 'dealing' && Array.isArray(entries) && Array.isArray(table)
        && (combat ? combatTurn() && !result.exchange.cards : currentMove)) {
      const sign = (entry) => `${entry.id}:${entry.up}:${cardState(entry)}`;
      const signature = [combat ? result.exchange.phase : '', ...entries.map(sign), '/', ...table.map(sign)].join(',');
      if (compactSignature !== signature) {
        compactSignature = signature;
        const visible = new Set([...entries, ...table].map(({ id }) => id));
        for (const [id, { node }] of cards) if (!visible.has(id)) node.remove();
        // BaseHand.getWipeTableCardsThread leaves the other drops in place until the next table change.
        const placed = hands.playerTable.children;
        audienceTableSwept = audienceTableSwept && table.length === placed.length
          && table.every(({ id }, index) => String(id) === placed[index].dataset.cardId);
        syncZone(hands.player, entries, 'hand');
        // Once the host is disclosed, keep the public row instead of reinserting anonymous Watch placeholders.
        const hostDisclosed = audience && combat && (result.exchange.playerAttacks
          ? result.exchange.attackCards : result.exchange.defenceCards);
        if (!hostDisclosed) syncZone(hands.playerTable, table, 'table', audienceTableSwept);
      } else {
        for (const entry of [...entries, ...table]) {
          if (cards.has(entry.id)) cards.get(entry.id).entry = entry;
        }
      }
    }
    updateControls();
    if (timedOut && !autoSent && canSend('commit')) {
      autoSent = true;
      void send('commit');
    }
  }

  window.addEventListener("fluid2handlayoutchange", () => {
    if (!live()) return;
    touch.clear();
    compactSignature = undefined;
    update(readBattle());
  }, { signal });

  function installCardArt(artwork) {
    cardArt = artwork;
    if (!drawn || !cardArt || !live()) return;
    for (const { rotate, hint } of cards.values()) {
      rotate.replaceChildren();
      hint.replaceChildren();
      const { up, over, down, hit } = cardArt.rotate ?? {};
      if (up) {
        const [x, y, width, height] = bounds(hit, up);
        position(rotate, 28 + x, 43 + y, width, height);
        for (const [state, source] of [['up', up], ['over', over], ['down', down]]) {
          skin(rotate, source, BATTLE_CARD_ART, `quest-battle-art-${state}`, source?.x - x, source?.y - y);
        }
      }
      if (cardArt.arrow) {
        const arrow = cardArt.arrow;
        skin(hint, arrow, BATTLE_CARD_ART, 'quest-battle-card-arrow', 28 + arrow.x, 43 + arrow.y);
      }
    }
    updateControls();
  }

  return {
    update,
    refreshControls() { if (live()) updateControls(); },
    installCardArt,
    cardPlacement(id) { return cards.get(id)?.placement; },
    cardUseSettled(sequence) { return cardUseAnimations.get(sequence); },
    placementsSettled() {
      const placements = [];
      for (const { node, flight } of cards.values()) {
        if (flight && (node.parentNode === hands.player || node.parentNode === hands.playerTable)) placements.push(flight.finished);
      }
      return Promise.allSettled(placements);
    },
    discardsSettled() { return Promise.all([...discardAnimations]); },
    setDealState(state) { dealState = state; },
    beginCombat(key = snapshot?.exchange?.key ?? `${snapshot?.exchange?.turn}:${snapshot?.exchange?.index}`) {
      if (!live() || (combat && key === exchangeKey)) return;
      touch.clear();
      combat = true;
      exchangeKey = key;
      combatRole = undefined;
      timedOut = false;
      autoSent = false;
      compactSignature = undefined;
      audienceTableSwept = false;
      hands.playerTable.replaceChildren();
      hands.playerTable.hidden = false;
      update(readBattle());
    },
    setCombatRole(role) {
      combatRole = role;
      updateControls();
    },
    beginDraw(nextTurn, survivors) {
      touch.clear();
      combat = false;
      combatRole = undefined;
      moveEnabled = false;
      moveCardsReady = false;
      drawn = false;
      turn = nextTurn;
      timedOut = false;
      autoSent = false;
      compactSignature = undefined;
      audienceTableSwept = false;
      const visible = new Set(survivors.map(({ id }) => id));
      for (const [id, { node }] of cards) if (!visible.has(id)) node.remove();
      syncZone(hands.player, survivors, 'hand');
      hands.playerTable.replaceChildren();
      updateControls();
    },
    beginMove(nextTurn) {
      touch.clear();
      turn = nextTurn;
      moveEnabled = true;
      compactSignature = undefined;
      hands.playerTable.hidden = false;
      update(readBattle());
    },
    finishMoveEntrance(currentTurn) {
      if (!live() || combat || !moveEnabled || turn !== currentTurn) return;
      moveCardsReady = true;
      update(readBattle());
    },
    attach(metadata) {
      if (!live()) return;
      for (const [id, data] of metadata) definitions.set(id, data);
      for (const node of Array.from(hands.player.children)) {
        const id = Number(node.dataset.cardId);
        if (cards.get(id)?.node === node) continue;
        upgradeCard(node, { id, up: node.dataset.up === 'true', event: node.dataset.kind === 'event', playable: false });
      }
      drawn = true;
      installCardArt(cardArt);
      update(readBattle());
    },
    onTimeout() {
      touch.clear();
      timedOut = true;
      if (localAction === 'commit' || ['commit', 'combat-commit'].includes(snapshot?.operation)) autoSent = true;
      update(snapshot);
    },
  };
}
