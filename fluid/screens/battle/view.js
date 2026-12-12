// Full-screen battle, drawn natively from the battle snapshot (the same object Quest, Duel and Raid publish).
// The stage art, stands, faces, phase strip, range, digits, move buttons, OK and card faces are the original images;
// the layout is new and follows the window (wide / tall / short), never the 760x680 stage.
import { h, clear } from '../../lib/dom.js';
import { onLayout, layout as currentLayout } from '../../lib/layout.js';
import { renderActionCard, withCardValues, formatBattleSkill } from '/source-login/battle-card.js';
import { mountBattleFx } from './fx.js';
import { CARD_RATIO, activeFace, faceTotals, fitCards, orderCards, placeCards, planHand } from './hand.js';
import { playBattleOpening } from './opening.js';

const QA = '/source-login/quest-art/';
const BA = '/source-login/battle-card-art/';
const RANGE_NAMES = ['short', 'middle', 'long', 'hiding'];
const RANGE_LABEL = ['近距離', '中距離', '遠距離', '距離不明'];
// StandCharaImage puts the stands at x 288/472 (short), 184/576 (middle), 80/680 (long) on the 760 stage, i.e.
// 0.121, 0.258 and 0.395 of the width from the centre; 4 (hidden) stands at the middle.
const MOVES = [['back', 1, '後退'], ['stay', 0, '待機'], ['change', 3, '換人'], ['forward', -1, '前進']];
const CONSTRAINT = { forward: 1, back: 2, stay: 4, change: 8 };
const TYPE_LABEL = { 1: '劍', 2: '槍', 3: '防', 4: '移', 5: '特' };

function img(file, root = QA, className = '') {
  const node = new Image();
  node.src = root + file;
  node.alt = '';
  node.draggable = false;
  if (className) node.className = className;
  return node;
}

// The combat digits (quest-battle-combat-point-0..9) as an inline number.
function digits(value) {
  const box = h('span.bt-digits', { 'aria-label': String(value) });
  for (const char of String(Math.max(0, value | 0))) box.append(img(`quest-battle-combat-point-${char}.png`));
  return box;
}

function characterOf(context, side, snapshot) {
  const roster = snapshot?.roster?.[side];
  const ids = side === 'player' ? context.encounter.playerCardIds : context.encounter.opponentCardIds;
  const active = roster?.activeIndex ?? 0;
  return ids.map((cardId, index) => {
    const entry = roster?.cards?.[index] ?? {};
    const definition = context.characters.get(entry.cardId ?? cardId) ?? null;
    const maxHp = definition?.hp ?? 0;
    const hp = Number.isInteger(entry.hp) ? entry.hp : Math.max(0, maxHp - (entry.seedDamage ?? 0));
    return { index, cardId: entry.cardId ?? cardId, definition, hp, maxHp, active: index === active, alive: hp > 0 };
  });
}

/**
 * Mount the battle. `port` is the battle API (scene or duel): snapshot, subscribe and the card/move commands.
 * context: { encounter, names: { player, opponent }, characters: Map, loadActionCards(ids) → Promise<Map>,
 *            stages (quest-art sources.json battle), stands (battle-card-art index stands), onLeave? }
 */
export function mountBattle(host, { signal, port, context }) {
  const cards = new Map(); // id → action card definition
  const canvases = new Map(); // `${id}:${up}:${values}` → painted canvas (reused across renders)
  const view = { order: 'auto', stack: 'auto', logOpen: false, sheet: null, busy: false };
  let snapshot = port.snapshot;
  const standNodes = new Map(); // side → { holder, cardId, scale }

  const root = h('section.battle', { dataset: { phase: 'preparing' } });
  const stage = h('div.bt-stage', null, h('div.bt-backdrop'), h('div.bt-stands'), h('div.bt-range'), h('div.bt-time', null,
    h('i.bt-time-l'), h('i.bt-time-r')));
  const foePlate = h('div.bt-plate.foe');
  const mePlate = h('div.bt-plate.me');
  const hud = h('div.bt-hud', null, h('div.bt-phase'), h('div.bt-turn'), h('div.bt-deck'));
  const tables = h('div.bt-tables', null,
    h('div.bt-table.foe', null, h('div.bt-table-cards'), h('div.bt-table-total')),
    h('div.bt-vs', null, 'VS'),
    h('div.bt-table.me', null, h('div.bt-table-total'), h('div.bt-table-cards')));
  const card = h('div.bt-card-panel');
  const handTray = h('div.bt-hand', null,
    h('div.bt-hand-bar', null,
      h('span.bt-hand-count'),
      h('div.bt-hand-tools', null,
        h('button.bt-tool', { type: 'button', dataset: { tool: 'order' }, title: '排列方式' }),
        h('button.bt-tool', { type: 'button', dataset: { tool: 'stack' }, title: '同牌疊放' }),
        h('button.bt-tool', { type: 'button', dataset: { tool: 'expand' }, title: '全部手牌' }, '全部'))),
    h('div.bt-hand-cards'));
  const actions = h('div.bt-actions', null, h('div.bt-moves'), h('button.bt-ok', { type: 'button', 'aria-label': 'OK' },
    img('quest-battle-done-plate.png', QA, 'plate'), img('quest-battle-done-up.png', QA, 'up'),
    img('quest-battle-done-over.png', QA, 'over')),
  h('button.bt-log-toggle', { type: 'button' }, '紀錄'));
  const log = h('div.bt-log', null, h('ol.bt-log-list'));
  root.append(stage, foePlate, mePlate, hud, tables, card, handTray, actions, log);
  clear(host).append(root);

  const handCards = handTray.querySelector('.bt-hand-cards');
  const change = h('div.bt-change', { hidden: true, role: 'dialog', 'aria-label': '選擇出場角色' });
  root.append(change);
  const fx = mountBattleFx(root, stage, { signal });

  // ---- Stage ------------------------------------------------------------------------------------------------------
  function paintBackdrop() {
    const backdrop = stage.querySelector('.bt-backdrop');
    const layers = context.stages?.stages?.[String(context.encounter.stage ?? 0)]?.layers ?? [];
    const scene = h('div.bt-scene');
    for (const layer of layers) {
      if (!layer.file) continue;
      const node = img(layer.file);
      node.style.left = `${layer.x}px`;
      node.style.top = `${layer.y}px`;
      node.style.width = `${layer.width}px`;
      node.style.height = `${layer.height}px`;
      if (layer.animation) {
        // Animated sheets (candles, water) hold their first frame: a full-screen backdrop stays calm behind the UI.
        const { columns, frameCount } = layer.animation;
        const box = h('div.bt-anim', { style: { left: `${layer.x}px`, top: `${layer.y}px`, width: `${layer.width}px`, height: `${layer.height}px` } });
        node.style.left = '0';
        node.style.top = '0';
        node.style.width = `${columns * 100}%`;
        node.style.height = `${Math.ceil(frameCount / columns) * 100}%`;
        box.append(node);
        scene.append(box);
        continue;
      }
      scene.append(node);
    }
    clear(backdrop).append(scene);
    fitBackdrop();
  }

  function fitBackdrop() {
    const backdrop = stage.querySelector('.bt-backdrop');
    const scene = backdrop.firstElementChild;
    if (!scene) return;
    const { width, height } = backdrop.getBoundingClientRect();
    // The authored field is y 40-448 of the 760x680 stage: cover that band, centred on the fighters.
    const k = Math.max(width / 760, height / 408);
    scene.style.transform = `translate(${(width - 760 * k) / 2}px, ${(height - 408 * k) / 2 - 40 * k}px) scale(${k})`;
  }

  function paintStands() {
    const box = stage.querySelector('.bt-stands');
    const { width, height } = box.getBoundingClientRect();
    if (!width) return;
    const distance = snapshot?.exchange?.distance ?? snapshot?.publicMoveDistance ?? snapshot?.startDistance
      ?? context.encounter.duel?.distance ?? 2;
    const slot = (distance === 4 ? 2 : distance) - 1;
    const scale = height * 0.56 / 202;
    // Offsets from the centre keep the original order (short < middle < long), but a narrow field neither lets the
    // short stands overlap nor pushes the long ones off screen.
    const standWidth = 103 * scale;
    const offsets = [0.121, 0.258, 0.395];
    const near = Math.max(standWidth * 0.5, offsets[0] * width);
    const far = Math.min(width / 2 - standWidth * 0.45, offsets[2] * width);
    const offset = near + (offsets[slot] - offsets[0]) / (offsets[2] - offsets[0]) * Math.max(0, far - near);
    // Holders are kept per side while the character stays, so a distance change slides them (CSS transition on left)
    // and a hit animation survives the next render.
    for (const side of ['player', 'opponent']) {
      const active = characterOf(context, side, snapshot).find((entry) => entry.active);
      const pose = context.stands?.[active?.cardId];
      let kept = standNodes.get(side);
      if (!pose?.stand) { kept?.holder.remove(); standNodes.delete(side); continue; }
      const x = 0.5 + (side === 'player' ? -offset : offset) / width;
      // Boss stands (Raid) are drawn far taller than the 202 px characters: keep them inside the field.
      const standScale = Math.min(scale, height * 0.9 / Math.max(1, -pose.stand.y));
      if (!kept || kept.cardId !== active.cardId || kept.scale !== standScale) {
        kept?.holder.remove();
        const foe = side === 'opponent';
        const holder = h('div.bt-stand', { dataset: { side } });
        for (const piece of [pose.shadow, pose.stand]) {
          if (!piece) continue;
          const node = img(piece.file, BA);
          node.style.left = `${foe ? -(piece.x + piece.width) : piece.x}px`;
          node.style.top = `${piece.y}px`;
          node.style.width = `${piece.width}px`;
          node.style.height = `${piece.height}px`;
          holder.append(node);
        }
        holder.style.setProperty('--k', String(standScale));
        if (kept) holder.classList.add('enter');
        box.append(holder);
        kept = { holder, cardId: active.cardId, scale: standScale };
        standNodes.set(side, kept);
      }
      kept.holder.style.left = `${x * width}px`;
      kept.holder.style.top = `${height * 0.93}px`;
      kept.holder.dataset.alive = String(active.alive);
    }
    const range = stage.querySelector('.bt-range');
    const art = context.stages?.hud?.range?.[RANGE_NAMES[distance - 1]];
    clear(range).append(art ? img(art.file) : '', h('span.sr-only', null, RANGE_LABEL[distance - 1] ?? ''));
    const u = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u')) || 1;
    range.style.setProperty('--rk', String(u * ({ wide: 1.5, tall: 0.9, short: 0.9 }[currentLayout()] ?? 1)));
  }

  // ---- Plates -----------------------------------------------------------------------------------------------------
  // Move-phase cut-in faces (248x80), looked up like the original: by card id, else by the stand's source card.
  function face(cardId) {
    const cutIns = context.stages?.hud?.movePresentation?.cutIns ?? {};
    const file = (cutIns[cardId] ?? cutIns[context.stands?.[cardId]?.sourceCardId])?.image?.file;
    return h('span.bt-face', { style: file ? { '--face': `url("${QA}${file}")` } : null });
  }

  function paintPlate(plate, side) {
    const roster = characterOf(context, side, snapshot);
    const active = roster.find((entry) => entry.active) ?? roster[0];
    const definition = active?.definition;
    const ratio = active?.maxHp ? active.hp / active.maxHp : 0;
    const name = side === 'player' ? context.names?.player : context.names?.opponent;
    const handCount = side === 'opponent' ? (snapshot?.opponentHandCount ?? 0) : (snapshot?.hand?.length ?? 0);
    clear(plate).append(...[
      face(active?.cardId),
      h('div.bt-plate-body', null,
        h('div.bt-plate-name', null, h('b', null, definition?.name ?? '—'), h('small', null, `LV${definition?.level ?? '?'}`)),
        h('div.bt-hp', { style: { '--hp': ratio.toFixed(3) } }, h('i'),
          h('span.bt-hp-num', null, h('b', null, String(active?.hp ?? 0)), `/${active?.maxHp ?? 0}`)),
        h('div.bt-plate-stats', null,
          h('span', null, 'ATK ', h('b', null, String(definition?.ap ?? '-'))),
          h('span', null, 'DEF ', h('b', null, String(definition?.dp ?? '-'))),
          side === 'opponent' ? h('span.bt-foe-hand', { title: '對手手牌' }, h('i'), String(handCount)) : null),
        name ? h('div.bt-plate-player', null, name) : null),
      roster.length > 1 ? h('div.bt-reserve', null, roster.filter((entry) => !entry.active).map((entry) =>
        h('span.bt-reserve-chip', { dataset: { alive: String(entry.alive) } }, face(entry.cardId),
          h('i', { style: { '--hp': (entry.maxHp ? entry.hp / entry.maxHp : 0).toFixed(3) } }),
          h('b', null, String(entry.hp))))) : null,
    ].filter(Boolean));
  }

  // ---- Character panel: big portrait, feats lit when ready ---------------------------------------------------------
  function paintCardPanel() {
    const roster = characterOf(context, 'player', snapshot);
    const active = roster.find((entry) => entry.active) ?? roster[0];
    const definition = active?.definition;
    const pose = context.stands?.[active?.cardId];
    const ready = new Set(snapshot?.feats?.readyIds ?? []);
    const skills = definition?.skills ?? [];
    const portrait = pose?.opening ? h('div.bt-portrait', null, img(pose.opening.file, BA)) : h('div.bt-portrait');
    clear(card).append(portrait, h('div.bt-feats', null, skills.map((skill) => {
      const text = formatBattleSkill(skill);
      const condition = text?.requirements?.map(([label, value]) => `${label}:${value}`).join('　') ?? skill.condition;
      return h('div.bt-feat', { dataset: { kind: skill.kind, ready: String(ready.has(skill.id)) }, title: text?.description ?? '' },
        h('b', null, skill.name), h('small', null, condition));
    })));
  }

  // ---- HUD --------------------------------------------------------------------------------------------------------
  function phaseKey() {
    const phase = snapshot?.phase;
    const exchange = snapshot?.exchange;
    if (exchange && !['closed'].includes(exchange.phase)) {
      const first = exchange.index <= 1;
      if (exchange.playerAttacks) return first ? 'atk_a' : 'def_b';
      return first ? 'def_a' : 'atk_b';
    }
    if (phase === 'move' || phase === 'committing' || phase === 'moved' || phase === 'settling') return 'mov';
    if (phase === 'preparing' || phase === 'between-turns') return 'drw';
    return 'blk';
  }

  function combatState() {
    const exchange = snapshot?.exchange;
    if (!exchange) return null;
    const myTurn = exchange.playerAttacks ? 'attack' : 'defense';
    const open = ['attack', 'defense', 'committing'].includes(exchange.phase) && exchange.submitted !== true;
    return { exchange, myTurn, open };
  }

  function paintHud() {
    const key = phaseKey();
    root.dataset.phase = key;
    const art = context.stages?.hud?.phase?.[key];
    const phase = hud.querySelector('.bt-phase');
    if (art && phase.dataset.key !== key) {
      phase.dataset.key = key;
      clear(phase).append(img(art.file));
    }
    clear(hud.querySelector('.bt-turn')).append(h('small', null, 'TURN'), digits(snapshot?.turn ?? 1));
    const deck = snapshot?.deckCount ?? context.encounter.duel?.deckSize;
    clear(hud.querySelector('.bt-deck')).append(h('i'), h('b', null, deck === undefined ? '—' : String(deck)));
  }

  // ---- Cards ------------------------------------------------------------------------------------------------------
  function paintedCanvas(entry, { back = false } = {}) {
    const definition = cards.get(entry.id);
    const values = (snapshot?.cardValues ?? []).find((value) => value.id === entry.id);
    const key = back ? 'back' : `${entry.id}:${entry.up !== false}:${values ? `${values.upper}/${values.lower}` : ''}:${entry.locked ? 'l' : ''}`;
    const canvas = document.createElement('canvas');
    canvas.width = 56;
    canvas.height = 86;
    const cached = canvases.get(key);
    if (cached) {
      canvas.getContext('2d').drawImage(cached, 0, 0);
      return canvas;
    }
    const target = document.createElement('canvas');
    target.width = 56;
    target.height = 86;
    const painting = back || entry.locked
      ? renderActionCard(target, null, { back: true, locked: entry.locked })
      : definition ? renderActionCard(target, withCardValues(definition, values), { reversed: entry.up === false }) : Promise.resolve(false);
    void painting.then((ok) => {
      if (!ok) return;
      canvases.set(key, target);
      canvas.getContext('2d').drawImage(target, 0, 0);
    });
    return canvas;
  }

  function cardNode(pile, { zone, onTap, onRotate, rotate = true, back = false }) {
    const [entry] = pile.cards;
    const definition = cards.get(entry.id);
    const faceValue = activeFace(entry, definition);
    const node = h('div.bt-card', { dataset: { zone, type: String(faceValue?.type ?? ''), playable: String(entry.playable !== false),
      count: String(pile.cards.length) } });
    const button = h('button.bt-card-face', { type: 'button', 'aria-label': describe(entry, definition) }, paintedCanvas(entry, { back }));
    if (onTap) button.addEventListener('click', () => onTap(pile));
    node.append(button);
    if (pile.cards.length > 1) {
      node.append(h('span.bt-pile-depth'), h('span.bt-pile-count', null, `×${pile.cards.length}`));
    }
    if (rotate && onRotate) {
      node.append(h('button.bt-rotate', { type: 'button', 'aria-label': '翻轉', on: { click: (event) => { event.stopPropagation(); onRotate(pile); } } },
        img('control-rotate-up.png', BA)));
    }
    return node;
  }

  function describe(entry, definition) {
    const faceValue = activeFace(entry, definition);
    if (!faceValue) return '卡片';
    return `${TYPE_LABEL[faceValue.type] ?? ''}${faceValue.value}${definition?.caption ? `（${definition.caption}）` : ''}`;
  }

  // Which command set applies now: the move table, or the attack/defence table of the current exchange.
  function zone() {
    const combat = combatState();
    if (combat) return { kind: 'combat', open: combat.open, table: combat.exchange.battleTable ?? [] };
    const open = snapshot?.phase === 'move' && !snapshot?.moveSubmitted;
    return { kind: 'move', open, table: snapshot?.moveTable ?? [] };
  }

  async function act(name, ...args) {
    if (view.busy || typeof port[name] !== 'function') return;
    view.busy = true;
    root.dataset.busy = 'true';
    try {
      await port[name](...args);
    } catch (error) {
      console.warn('battle command', name, error);
    } finally {
      view.busy = false;
      root.dataset.busy = 'false';
    }
  }

  function options(extra = {}) {
    return { signal, encounterKey: snapshot?.encounterKey, moveTurn: snapshot?.ready?.turn ?? snapshot?.turn,
      exchangeKey: snapshot?.exchange?.key, ...extra };
  }

  const play = (pile) => {
    const current = zone();
    const [entry] = pile.cards;
    if (!current.open || entry.playable === false) return;
    return act(current.kind === 'combat' ? 'addBattleCard' : 'addMoveCard', entry.id, options({ up: entry.up !== false }));
  };
  const unplay = (pile) => {
    const current = zone();
    if (!current.open) return;
    return act(current.kind === 'combat' ? 'removeBattleCard' : 'removeMoveCard', pile.cards[0].id, options());
  };
  const turn = (pile) => {
    const current = zone();
    if (!current.open) return;
    return act(current.kind === 'combat' ? 'rotateBattleCard' : 'rotateMoveCard', pile.cards[0].id, options());
  };

  function handOptions() {
    const lay = currentLayout();
    const box = handCards.getBoundingClientRect();
    const u = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u')) || 1;
    const maxWidth = (lay === 'wide' ? 104 : lay === 'tall' ? 74 : 62) * u;
    return { box, fit: { maxWidth, minWidth: maxWidth * (lay === 'wide' ? 0.8 : 0.86), gap: 6 * u, maxRows: lay === 'tall' ? 2 : 1,
      rowGap: 6 * u, below: 18 * u, minVisible: lay === 'wide' ? 0.3 : 0.36 } };
  }

  function paintHand() {
    const hand = snapshot?.hand ?? [];
    const current = zone();
    const { box, fit } = handOptions();
    const plan = planHand(hand, cards, { width: box.width, height: box.height }, fit, { order: view.order, stack: view.stack });
    // Portrait: a big hand takes height from the field (a second row) instead of hiding cards. The test uses the
    // normal tray, so the choice does not flip back and forth.
    if (currentLayout() === 'tall') {
      const capacity = Math.floor((box.width - fit.maxWidth) / (fit.maxWidth * 0.42)) + 1;
      const large = plan.piles.length > capacity;
      if (String(large) !== root.dataset.handLarge) {
        root.dataset.handLarge = String(large);
        schedule();
        return;
      }
    } else root.dataset.handLarge = 'false';
    root.dataset.handOpen = String(current.open);
    handTray.querySelector('.bt-hand-count').textContent = `手牌 ${hand.length}`;
    const order = handTray.querySelector('[data-tool="order"]');
    order.textContent = { auto: '自動', deal: '順序', type: '類型' }[view.order];
    const stack = handTray.querySelector('[data-tool="stack"]');
    stack.textContent = plan.stacked ? '疊放' : '展開';
    stack.setAttribute('aria-pressed', String(plan.stacked));
    handTray.dataset.stacked = String(plan.stacked);
    handTray.dataset.overflow = String(plan.fit.overflow);
    const nodes = plan.piles.map((pile, index) => {
      const node = cardNode(pile, { zone: 'hand', onTap: play, onRotate: turn });
      const { x, y } = plan.positions[index];
      node.style.setProperty('--x', `${x}px`);
      node.style.setProperty('--y', `${y}px`);
      node.style.setProperty('--z', String(index + 1));
      return node;
    });
    handCards.style.setProperty('--cw', `${plan.fit.width}px`);
    handCards.style.setProperty('--content', `${(plan.positions.at(-1)?.x ?? 0) + plan.fit.width}px`);
    clear(handCards).append(...nodes);
  }

  function paintTables() {
    const current = zone();
    const combat = combatState();
    const mine = current.table;
    const meBox = tables.querySelector('.bt-table.me .bt-table-cards');
    const foeBox = tables.querySelector('.bt-table.foe .bt-table-cards');
    const u = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u')) || 1;
    const sizeFor = (boxNode, count) => {
      const rect = boxNode.getBoundingClientRect();
      const maxWidth = Math.min(rect.height / CARD_RATIO, 64 * u * (currentLayout() === 'wide' ? 1.25 : 1));
      const fit = fitCards(count, { width: rect.width, height: rect.height }, { maxWidth, minWidth: maxWidth, gap: 4 * u, minVisible: 0.18 });
      return { fit, positions: placeCards(count, fit, { width: rect.width, height: rect.height }) };
    };
    // The own table always stacks identical cards: a Jackpot table can hold the whole hand.
    const piles = planHand(mine, cards, { width: 1, height: 1 }, { maxWidth: 1 }, { order: 'deal', stack: mine.length > 8 ? 'on' : 'off' }).piles;
    const meLayout = sizeFor(meBox, piles.length);
    meBox.style.setProperty('--cw', `${meLayout.fit.width}px`);
    clear(meBox).append(...piles.map((pile, index) => {
      const node = cardNode(pile, { zone: 'table', onTap: unplay, onRotate: turn });
      node.style.setProperty('--x', `${meLayout.positions[index].x}px`);
      node.style.setProperty('--y', `${meLayout.positions[index].y}px`);
      return node;
    }));
    const foeCount = combat ? (combat.exchange.opponentTableCount ?? 0) : (snapshot?.opponentMoveCount ?? 0);
    const revealed = combat ? (combat.exchange.cards?.opponentCards ?? []) : [];
    const foeCards = revealed.length ? revealed : Array.from({ length: foeCount }, (_, index) => ({ id: -index - 1, up: true }));
    const foeLayout = sizeFor(foeBox, foeCards.length);
    foeBox.style.setProperty('--cw', `${foeLayout.fit.width}px`);
    clear(foeBox).append(...foeCards.map((entry, index) => {
      const node = cardNode({ cards: [entry] }, { zone: 'foe', rotate: false, back: !revealed.length });
      node.style.setProperty('--x', `${foeLayout.positions[index].x}px`);
      node.style.setProperty('--y', `${foeLayout.positions[index].y}px`);
      return node;
    }));
    // Totals: the server's points when it sent them, else the sum of the counting faces on the own table.
    const totals = faceTotals(mine, cards);
    const myPoint = combat ? (combat.exchange.points?.player ?? (combat.myTurn === 'attack'
      ? totals[1] + totals[2] + totals[5] : totals[3])) : (snapshot?.movePoints?.player ?? totals[4]);
    const foePoint = combat ? combat.exchange.points?.opponent : snapshot?.movePoints?.opponent;
    const label = combat ? (combat.myTurn === 'attack' ? 'ATK' : 'DEF') : 'MOV';
    const foeLabel = combat ? (combat.myTurn === 'attack' ? 'DEF' : 'ATK') : 'MOV';
    clear(tables.querySelector('.bt-table.me .bt-table-total')).append(h('small', null, label), digits(myPoint ?? 0));
    clear(tables.querySelector('.bt-table.foe .bt-table-total')).append(h('small', null, foeLabel),
      Number.isInteger(foePoint) ? digits(foePoint) : h('b.bt-unknown', null, '?'));
  }

  function paintActions() {
    const current = zone();
    const combat = combatState();
    const moves = actions.querySelector('.bt-moves');
    const constraint = snapshot?.constraint ?? 0;
    const multi = context.encounter.playerCardIds.length > 1;
    const moveOpen = !combat && current.open;
    root.dataset.zone = combat ? 'combat' : 'move';
    clear(moves).append(...(combat ? [] : MOVES.filter(([key]) => key !== 'change' || multi).map(([key, value, label]) => {
      const disabled = Boolean(constraint & CONSTRAINT[key]);
      const selected = snapshot?.direction === value;
      const button = h('button.bt-move', { type: 'button', dataset: { move: key }, 'aria-pressed': String(selected),
        'aria-disabled': String(!moveOpen || disabled), title: label },
      img(`quest-battle-button-${key}-${disabled ? 'disabled' : 'up'}.png`), h('span', null, label));
      button.addEventListener('click', () => { if (moveOpen && !disabled) void act('chooseMove', value, options()); });
      return button;
    })));
    const ok = actions.querySelector('.bt-ok');
    ok.setAttribute('aria-disabled', String(!current.open));
    ok.onclick = () => { if (current.open) void act(combat ? 'commitBattle' : 'commitMove', options()); };
  }

  function paintTime() {
    const time = stage.querySelector('.bt-time');
    const combat = combatState();
    const started = combat ? (combat.myTurn === 'attack' ? combat.exchange.attackStartedAt : combat.exchange.defenceStartedAt)
      : snapshot?.moveStartedAt;
    const duration = combat ? combat.exchange.durationMs : snapshot?.moveDurationMs;
    time.dataset.running = String(Boolean(started && duration && zone().open));
    if (started && duration) {
      time.style.setProperty('--elapsed', `${Math.max(0, performance.now() - started)}ms`);
      time.style.setProperty('--duration', `${duration}ms`);
      // Restart the CSS countdown from the right point.
      for (const bar of time.querySelectorAll('i')) {
        bar.style.animation = 'none';
        void bar.offsetWidth;
        bar.style.animation = '';
      }
    }
  }

  function paintLog() {
    const list = log.querySelector('.bt-log-list');
    const messages = snapshot?.messages ?? [];
    clear(list).append(...messages.slice(-80).map((message) => h('li', null, typeof message === 'string' ? message : message.text ?? '')));
    list.scrollTop = list.scrollHeight;
    root.dataset.log = String(view.logOpen);
  }

  // ---- Full hand sheet: every card large, multi-select, batch commands --------------------------------------------
  function openSheet() {
    const dialog = h('dialog.bt-sheet');
    const selected = new Set();
    const grid = h('div.bt-sheet-grid');
    const bar = h('div.bt-sheet-bar');
    const paint = () => {
      const current = zone();
      const hand = orderCards(snapshot?.hand ?? [], cards, 'type');
      clear(grid).append(...hand.map((entry) => {
        const node = cardNode({ cards: [entry] }, { zone: 'sheet', onTap: () => {
          if (selected.has(entry.id)) selected.delete(entry.id); else selected.add(entry.id);
          paint();
        }, onRotate: turn });
        node.dataset.selected = String(selected.has(entry.id));
        return node;
      }));
      const types = [[0, '全選'], [1, '攻擊面'], [3, '防禦面'], [4, '移動面']];
      clear(bar).append(
        h('b', null, `手牌 ${hand.length}　已選 ${selected.size}`),
        ...types.map(([type, label]) => h('button.bt-tool', { type: 'button', on: { click: () => {
          selected.clear();
          for (const entry of hand) {
            const faceValue = activeFace(entry, cards.get(entry.id));
            if (entry.playable !== false && (type === 0 || faceValue?.type === type || (type === 1 && [2, 5].includes(faceValue?.type)))) selected.add(entry.id);
          }
          paint();
        } } }, label)),
        h('button.bt-tool', { type: 'button', on: { click: () => { selected.clear(); paint(); } } }, '清除'),
        h('button.btn.primary', { type: 'button', 'aria-disabled': String(!current.open || !selected.size), on: { click: async () => {
          if (!zone().open) return;
          for (const id of [...selected]) {
            const entry = (snapshot?.hand ?? []).find((item) => item.id === id);
            if (entry) await play({ cards: [entry] });
          }
          selected.clear();
          dialog.close();
        } } }, '放入檯面'),
        h('button.btn', { type: 'button', on: { click: () => dialog.close() } }, '關閉'));
    };
    dialog.append(h('header', null, h('h2', null, '全部手牌')), grid, bar);
    dialog.addEventListener('close', () => { dialog.remove(); view.sheet = null; });
    root.append(dialog);
    view.sheet = paint;
    paint();
    dialog.showModal();
  }

  handTray.querySelector('[data-tool="order"]').addEventListener('click', () => {
    view.order = { auto: 'deal', deal: 'type', type: 'auto' }[view.order];
    paintHand();
  });
  handTray.querySelector('[data-tool="stack"]').addEventListener('click', () => {
    const stacked = handTray.dataset.stacked === 'true';
    view.stack = stacked ? 'off' : 'on';
    paintHand();
  });
  handTray.querySelector('[data-tool="expand"]').addEventListener('click', openSheet);
  actions.querySelector('.bt-log-toggle').addEventListener('click', () => { view.logOpen = !view.logOpen; paintLog(); });

  // ---- Render loop ------------------------------------------------------------------------------------------------
  async function ensureCards() {
    const ids = new Set();
    for (const list of [snapshot?.hand, snapshot?.moveTable, snapshot?.exchange?.battleTable, snapshot?.exchange?.cards?.opponentCards]) {
      for (const entry of list ?? []) if (entry.id > 0 && !cards.has(entry.id)) ids.add(entry.id);
    }
    if (!ids.size) return false;
    const found = await context.loadActionCards([...ids]);
    for (const [id, definition] of found) cards.set(id, definition);
    return true;
  }

  function render() {
    if (signal?.aborted) return;
    paintHud();
    paintPlate(foePlate, 'opponent');
    paintPlate(mePlate, 'player');
    paintCardPanel();
    paintStands();
    paintTables();
    paintHand();
    paintActions();
    paintTime();
    paintLog();
    paintChange();
    view.sheet?.();
    fx.update(snapshot);
  }

  // Character change (after a knockout, or the change move): pick one of the living reserve characters.
  function paintChange() {
    const state = snapshot?.characterChange;
    const open = Boolean(state?.canSelect && !state.closed && !snapshot?.outcome);
    const key = open ? `${state.turn}:${state.kind}:${state.choices.map((c) => c.index).join(',')}` : '';
    if (change.dataset.key === key) return;
    change.dataset.key = key;
    change.hidden = !open;
    if (!open) { clear(change); return; }
    const roster = characterOf(context, 'player', snapshot);
    clear(change).append(h('div.bt-change-card', null,
      h('header', null, h('b.display', null, 'CHANGE'), h('span', null, state.kind === 'movement' ? '選擇要出場的角色' : '角色倒下了，選擇下一位')),
      h('div.bt-change-list', null, state.choices.map((choice) => {
        const entry = roster[choice.index];
        const definition = entry?.definition;
        return h('button.bt-change-pick', { type: 'button', on: { click: () => void act('chooseCharacter', choice.index, options()) } },
          face(choice.cardId),
          h('span.bt-change-name', null, h('b', null, definition?.name ?? '—'), h('small', null, `LV${definition?.level ?? '?'}`)),
          h('span.bt-hp', { style: { '--hp': (entry?.maxHp ? entry.hp / entry.maxHp : 0).toFixed(3) } }, h('i'),
            h('span.bt-hp-num', null, h('b', null, String(entry?.hp ?? 0)), `/${entry?.maxHp ?? 0}`)),
          h('span.bt-change-stats', null, `ATK ${definition?.ap ?? '-'}  DEF ${definition?.dp ?? '-'}`));
      }))));
  }

  let scheduled = false;
  function schedule() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      render();
    });
  }

  async function update(next) {
    snapshot = next;
    if (await ensureCards()) schedule();
    schedule();
  }

  paintBackdrop();
  const resize = new ResizeObserver(() => { fitBackdrop(); schedule(); });
  resize.observe(root);
  for (const box of [handCards, ...tables.querySelectorAll('.bt-table-cards')]) resize.observe(box);
  signal?.addEventListener('abort', () => resize.disconnect(), { once: true });
  onLayout(() => schedule(), signal);
  port.subscribe?.((next) => void update(next), { signal });
  void update(snapshot);
  // The opening plays over the field before the caller sends cs_start_ok (the server deals after it).
  const opening = context.opening === false ? Promise.resolve()
    : playBattleOpening(root, { context, signal }).catch((error) => { if (!signal?.aborted) console.warn('battle opening', error); });
  return { root, refresh: schedule, opening };
}
