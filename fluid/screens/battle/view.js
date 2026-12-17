// Full-screen battle, drawn natively from the battle snapshot (the same object Quest, Duel and Raid publish).
// The stage art, stands, faces, phase strip, range, digits, move buttons, OK and card faces are the original images;
// the layout is new and follows the window (wide / tall / short), never the 760x680 stage.
import { h, clear } from '../../lib/dom.js';
import { onLayout, layout as currentLayout } from '../../lib/layout.js';
import { preloadSounds, sound } from '../../lib/audio.js';
import { renderActionCard, withCardValues, formatBattleSkill } from '/source-login/battle-card.js';
import { createCharaCard } from './chara-card.js';
import { mountBattleFx } from './fx.js';
import { CARD_RATIO, activeFace, faceTotals, fitCards, orderCards, planHand } from './hand.js';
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
// Phone layouts: the original phase strip (four 112 px plates on a 128 px pitch, 496 x 16) with the plain run of each
// plate and of each link cut short. The caps, the captions and the lit plate's glow are the original pixels; the
// strip is 404 px long instead of 496, so the same width draws its captions a fifth larger.
const PHASE_COMPACT = { cap: 8, from: 18, to: 97, link: 4, width: 4 * (8 + 79 + 8) + 3 * 8, height: 16 };
const phaseStripCache = new Map();
function compactPhase(url) {
  if (!phaseStripCache.has(url)) {
    phaseStripCache.set(url, new Promise((resolve) => {
      const image = new Image();
      image.onload = () => {
        try {
          const { cap, from, to, link, width, height } = PHASE_COMPACT;
          const canvas = Object.assign(document.createElement('canvas'), { width, height });
          const pen = canvas.getContext('2d');
          let x = 0;
          const take = (sx, w) => { pen.drawImage(image, sx, 0, w, height, x, 0, w, height); x += w; };
          for (let plate = 0; plate < 4; plate += 1) {
            const sx = plate * 128;
            if (plate) take(sx - link, link);
            take(sx, cap);
            take(sx + from, to - from);
            take(sx + 112 - cap, cap);
            if (plate < 3) take(sx + 112, link);
          }
          resolve(canvas.toDataURL('image/png'));
        } catch { resolve(null); }
      };
      image.onerror = () => resolve(null);
      image.src = url;
    }));
  }
  return phaseStripCache.get(url);
}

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
// How much of its height a card in the row behind shows above the row in front: the value and the type mark.
const HAND_PEEK = 0.44;
const TABLE_SHOW = 0.72; // a table row takes cards while each shows this much of its face, then the next row begins

// The colours down the first and last pixel columns of a table band's base picture, as CSS gradients.
const bandEdgeCache = new Map();
function bandEdges(url) {
  if (!bandEdgeCache.has(url)) {
    bandEdgeCache.set(url, new Promise((resolve) => {
      const picture = new Image();
      picture.onerror = () => resolve(null);
      picture.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = picture.naturalWidth;
        canvas.height = picture.naturalHeight;
        const pen = canvas.getContext('2d');
        pen.drawImage(picture, 0, 0);
        const column = (x) => {
          const data = pen.getImageData(x, 0, 1, canvas.height).data;
          const stops = [];
          let from = 0;
          const colour = (y) => `rgb(${data[y * 4]} ${data[y * 4 + 1]} ${data[y * 4 + 2]} / ${(data[y * 4 + 3] / 255).toFixed(3)})`;
          for (let y = 1; y <= canvas.height; y += 1) {
            if (y < canvas.height && colour(y) === colour(from)) continue;
            stops.push(`${colour(from)} ${from}px ${y}px`);
            from = y;
          }
          return `linear-gradient(${stops.join(', ')})`;
        };
        resolve({ l: column(0), r: column(canvas.width - 1) });
      };
      picture.src = url;
    }));
  }
  return bandEdgeCache.get(url);
}

export function mountBattle(host, { signal, port, context }) {
  const cards = new Map(); // id → action card definition
  const canvases = new Map(); // `${id}:${up}:${values}` → painted canvas (reused across renders)
  const view = { order: 'auto', stack: 'auto', logOpen: false, sheet: null, busy: false };
  // `server` is the port's snapshot that is being presented (see the presentation queue: the port may be ahead of
  // it); `snapshot` is that with the card commands still on their way applied, so a tap moves or turns its card at
  // once and the answer only confirms it (or puts the card back).
  let server = port.snapshot;
  let snapshot = server;
  const sent = []; // { kind: 'add' | 'remove' | 'rotate', id, up, zone: zoneKey, doneAt?: serial of the answer }
  const swept = new Set(); // keys of the exchanges whose opened cards have been swept off the tables
  let queue = Promise.resolve();
  const hold = { until: 0, slots: new Map(), width: 0, step: 0, stacked: false, timer: 0 }; // see paintHand
  preloadSounds(['deal', 'rotate', 'phase', 'dice', 'slash', 'bullet', 'feat']);
  const standNodes = new Map(); // side → { holder, cardId, scale }

  const root = h('section.battle', { dataset: { phase: 'preparing' } });
  const stage = h('div.bt-stage', null, h('div.bt-backdrop'), h('div.bt-stands'), h('div.bt-range'));
  const foePlate = h('div.bt-plate.foe');
  const mePlate = h('div.bt-plate.me');
  const hud = h('div.bt-hud', null, h('div.bt-phase'), h('div.bt-deck'));
  const tables = h('div.bt-tables', null,
    h('div.bt-table.foe', null, h('div.bt-table-cards')),
    h('div.bt-table.me', null, h('div.bt-table-cards')));
  // The opponent's feat names, where FeatInfo lists them in the original (the top of the field, by its plate).
  const foeFeats = h('div.bt-foe-feats', { 'aria-label': '對手的必殺技' });
  const foeBar = h('div.bt-foe-bar', null, foeFeats, foePlate);
  const card = h('div.bt-card-panel');
  const handTray = h('div.bt-hand', null,
    h('div.bt-hand-bar', null,
      h('div.bt-hand-tools', null,
        h('button.bt-tool', { type: 'button', dataset: { tool: 'order' }, title: '排列方式' }),
        h('button.bt-tool', { type: 'button', dataset: { tool: 'stack' }, title: '同牌疊放' }),
        h('button.bt-tool', { type: 'button', dataset: { tool: 'expand' }, title: '全部手牌' }, '全部'))),
    // The original's hand plate (BaseHand on EmptyCardBase): the chequered table and one empty slot for each card
    // the hand may hold. The cards lie on the slots from the left; what is dealt past them lies beside the last.
    h('div.bt-hand-table'),
    h('div.bt-hand-cards', null, h('div.bt-hand-slots')));
  // Every layout keeps the original's table band (DropTable) across the middle of the field: the phase title, the
  // ATK/DEF emblems with each side's points outside them, in the move phase the move buttons (MoveButton, x 272-440
  // of the 760 stage), and PhaseTimer's gauge along its lower edge. The band is authored in the original's pixels.
  const moves = h('div.bt-moves');
  const status = h('p.bt-status', { role: 'status' });
  const timeArt = context.stages?.hud?.time?.base;
  const time = h('div.bt-time', null, timeArt ? img(timeArt.file) : null, h('i.bt-time-l'), h('i.bt-time-r'));
  // The turn count is the original's own plate (numeral and the word "turn"), on the band's foot above the TIME caption.
  const turnPlate = h('div.bt-turn');
  const band = h('div.bt-band', null, h('div.bt-band-art'), time, turnPlate, h('div.bt-band-points.me'), h('div.bt-band-points.foe'), moves);
  const centre = h('div.bt-centre', null, band, status);
  const actions = h('div.bt-actions', null, h('button.bt-ok', { type: 'button', 'aria-label': 'OK' },
    img('quest-battle-done-plate.png', QA, 'plate'), img('quest-battle-done-up.png', QA, 'up'),
    img('quest-battle-done-over.png', QA, 'over')),
  h('button.bt-log-toggle', { type: 'button' }, '紀錄'));
  const log = h('div.bt-log', null, h('ol.bt-log-list'));
  root.append(stage, foeBar, mePlate, hud, tables, card, handTray, actions, log);
  clear(host).append(root);

  const handCards = handTray.querySelector('.bt-hand-cards');
  const change = h('div.bt-change', { hidden: true, role: 'dialog', 'aria-label': '選擇出場角色' });
  const banner = h('div.bt-banner', { 'aria-hidden': 'true' });
  root.append(change);
  stage.append(centre, banner);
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
    const rangeScale = u * ({ wide: 1.5, tall: 0.9, short: 0.75 }[currentLayout()] ?? 1);
    range.style.setProperty('--rk', String(rangeScale));
    // The range plate sits just over the fighters' heads (a 202 px stand's head is 37% down the stands' box; the
    // plate's ink is 36 px high), wherever the layout puts them, and never over the opponent's row (CSS, max()).
    const head = box.getBoundingClientRect().top - stage.getBoundingClientRect().top + height * 0.37;
    root.style.setProperty('--range-low', `${head - 4 * u - 36 * rangeScale}px`);
  }

  // ---- Plates -----------------------------------------------------------------------------------------------------
  // Move-phase cut-in faces (248x80), looked up like the original: by card id, else by the stand's source card.
  function face(cardId) {
    const cutIns = context.stages?.hud?.movePresentation?.cutIns ?? {};
    const file = (cutIns[cardId] ?? cutIns[context.stands?.[cardId]?.sourceCardId])?.image?.file;
    return h('span.bt-face', { style: file ? { '--face': `url("${QA}${file}")` } : null });
  }

  // The original gauge (hud.health): the HP numeral on the blood splash at the outer end of a thin rule, and the red
  // line that runs along that rule from the same end.
  // Both sides read "now/max", as the original's labels do; the numeral has a slot as wide as the maximum, so the
  // slash never moves when a digit goes.
  function hpGauge(hp, maxHp) {
    const ratio = maxHp ? Math.max(0, Math.min(1, (hp ?? 0) / maxHp)) : 0;
    return h('div.bt-hp', { style: { '--hp': ratio.toFixed(3), '--digits': String(String(maxHp ?? 0).length) }, role: 'img',
      'aria-label': `HP ${hp ?? 0} / ${maxHp ?? 0}` },
    h('span.bt-hp-blood'),
    h('span.bt-hp-text', null, h('b', null, String(hp ?? 0)), h('small', null, `/${maxHp ?? 0}`)),
    h('span.bt-hp-line', null, h('i')));
  }

  function paintPlate(plate, side) {
    const roster = characterOf(context, side, snapshot);
    const active = roster.find((entry) => entry.active) ?? roster[0];
    const definition = active?.definition;
    const name = side === 'player' ? context.names?.player : context.names?.opponent;
    const handCount = snapshot?.opponentHandCount ?? 0;
    // Wide and landscape show the player's reserves as the original's tabs over the character card (paintCardPanel).
    // The two reserve places are always laid out, filled or not: a deck of one character keeps the same plate, so
    // the gauge and the figures beside it never stretch into them.
    const chips = side === 'opponent' || currentLayout() === 'tall';
    const reserves = roster.filter((entry) => !entry.active);
    const look = (node, entry) => {
      node.setAttribute('role', 'button');
      node.tabIndex = 0;
      node.setAttribute('aria-label', `查看 ${entry?.definition?.name ?? '角色'} 的卡片`);
      node.addEventListener('click', () => openInspect(side, entry.index));
      return node;
    };
    clear(plate).append(...[
      look(face(active?.cardId), active),
      h('div.bt-plate-body', null,
        h('div.bt-plate-name', null, h('b', null, definition?.name ?? '—'), h('small', null, `LV${definition?.level ?? '?'}`)),
        // The opponent's hand count sits over ATK: the card in the caption's column, the number in the figure's.
        side === 'opponent' ? h('span.bt-foe-hand', { title: '對手手牌' }, h('span', { 'aria-hidden': 'true' }, 'ATK ', h('i')), h('b', null, String(handCount))) : null,
        hpGauge(active?.hp, active?.maxHp),
        h('div.bt-plate-stats', null,
          h('span', null, 'ATK ', h('b', null, String(definition?.ap ?? '-'))),
          h('span', null, 'DEF ', h('b', null, String(definition?.dp ?? '-')))),
        name ? h('div.bt-plate-player', null, name) : null),
      chips ? h('div.bt-reserve', null, reserves.map((entry) =>
        look(h('span.bt-reserve-chip', { dataset: { alive: String(entry.alive) } }, face(entry.cardId),
          h('i', { style: { '--hp': (entry.maxHp ? entry.hp / entry.maxHp : 0).toFixed(3) } }),
          h('b', null, String(entry.hp))), entry)),
      Array.from({ length: Math.max(0, 2 - reserves.length) }, () =>
        h('span.bt-reserve-chip', { dataset: { empty: 'true' }, 'aria-hidden': 'true' }, face(null), h('i')))) : null,
    ].filter(Boolean));
  }

  // ---- Character card ----------------------------------------------------------------------------------------------
  // The duel keeps the card itself on screen, as the original does: its face with the damage taken, its reverse with
  // the feats (chara-card.js). Wide and landscape show it in the left panel; portrait has no room for it, so there it
  // opens from the face on the plate. Any face (own, opponent, reserves) opens that character's card for a closer look.
  // The feat names light when their condition is met: beside OK (wide, landscape) or in a strip over the hand.
  const ownCard = createCharaCard({ signal });
  const ownHolder = h('div.bt-own-card', null, ownCard.node);
  const featsNode = h('div.bt-feats');
  const reserveTabs = h('div.bt-tabs');
  // The original's tab of a character off the stage: name, HP (white when whole, yellow from half, red under),
  // level, ATK, DEF and the full HP on quest-battle-reserve-tab-base.png; the blood-stained plate once it has fallen.
  function reserveTab(entry) {
    const definition = entry.definition;
    const over = (value) => Number.isInteger(value) && value >= 100;
    const state = entry.hp >= entry.maxHp ? 'full' : entry.hp >= entry.maxHp / 2 ? 'half' : 'low';
    const node = h('button.bt-tab', { type: 'button', dataset: { alive: String(entry.alive) }, 'aria-label': `查看 ${definition?.name ?? '角色'} 的卡片` },
      h('span.bt-tab-in', null,
        img(entry.alive ? 'quest-battle-reserve-tab-base.png' : 'quest-battle-reserve-tab-dead.png'),
        h('span.name', null, definition?.name ?? ''),
        h('span.hp', { dataset: { state } }, !entry.alive ? '' : over(entry.hp) ? '@' : String(entry.hp ?? '?')),
        h('span.lv', null, String(definition?.level ?? '?')),
        h('span.atk', null, String(definition?.ap ?? '?')),
        h('span.def', null, String(definition?.dp ?? '?')),
        h('span.max', null, over(entry.maxHp) ? '∞' : String(entry.maxHp ?? '?'))));
    node.addEventListener('click', () => openInspect('player', entry.index));
    return node;
  }
  const peek = createCharaCard({ signal });
  const inspect = h('div.bt-inspect', { hidden: true }, h('div.bt-inspect-card', null, peek.node), h('p', null, '點卡片翻面　點旁邊關閉'));
  inspect.addEventListener('click', (event) => { if (!event.target.closest('.cc')) closeInspect(); });
  const fitCard = (holder) => {
    const { width, height } = holder.getBoundingClientRect();
    if (width && height) holder.style.setProperty('--cc-k', String(Math.min(width / 168, height / 240)));
  };
  function openInspect(side, index) {
    view.inspect = { side: side === 'player' ? 'player' : 'opponent', index };
    inspect.hidden = false;
    peek.show(false);
    sound('click');
    paintInspect();
  }
  function closeInspect() {
    if (!view.inspect) return;
    view.inspect = null;
    inspect.hidden = true;
    sound('back');
  }
  function paintInspect() {
    if (!view.inspect) return;
    const { side, index } = view.inspect;
    const roster = characterOf(context, side, snapshot);
    const entry = roster[index] ?? roster.find((item) => item.active);
    fitCard(inspect.firstElementChild);
    peek.update({ definition: entry?.definition, damage: (entry?.maxHp ?? 0) - (entry?.hp ?? 0),
      readyIds: side === 'player' && entry?.active ? snapshot?.feats?.readyIds ?? [] : [] });
  }
  function paintCardPanel() {
    const lay = currentLayout();
    const roster = characterOf(context, 'player', snapshot);
    const active = roster.find((entry) => entry.active) ?? roster[0];
    const definition = active?.definition;
    const readyIds = snapshot?.feats?.readyIds ?? [];
    const ready = new Set(readyIds);
    const skills = definition?.skills ?? [];
    clear(featsNode).append(...skills.map((skill) => {
      const text = formatBattleSkill(skill);
      const condition = text?.requirements?.map(([label, value]) => `${label}:${value}`).join('　') ?? skill.condition;
      return h('div.bt-feat', { dataset: { kind: skill.kind, ready: String(ready.has(skill.id)) }, title: text?.description ?? '' },
        h('b', null, skill.name), h('small', null, condition));
    }));
    // The feat names lie in one row along the top of the hand table, as FeatInfo lists them (portrait: its own row).
    const featsHost = lay === 'tall' ? card : handTray;
    if (featsNode.parentElement !== featsHost) featsHost.prepend(featsNode);
    if (lay === 'tall') {
      ownHolder.remove();
      reserveTabs.remove();
    } else {
      // The card stands in the corner beside the hand table, as wide as its column, with the reserves' tabs
      // (CharaCardSelectTabImage) on top of it; a tab opens that character's card.
      if (ownHolder.parentElement !== card) card.append(reserveTabs, ownHolder);
      card.style.setProperty('--cc-k', String(card.getBoundingClientRect().width / 168));
      clear(reserveTabs).append(...roster.filter((entry) => !entry.active).map(reserveTab));
      fitCard(ownHolder);
      ownCard.update({ definition, damage: (active?.maxHp ?? 0) - (active?.hp ?? 0), readyIds });
    }
    paintInspect();
  }

  // The server tells an opponent's feat only when it fires (the original never lights these names either): its name
  // is lit from then to the end of that exchange.
  function paintFoeFeats() {
    const roster = characterOf(context, 'opponent', snapshot);
    const active = roster.find((entry) => entry.active) ?? roster[0];
    const exchange = snapshot?.exchange;
    const key = exchange ? exchange.key ?? `${snapshot.turn}:${exchange.index}` : null;
    const fired = new Set((snapshot?.feats?.used ?? [])
      .filter((use) => !use.player && use.turn === snapshot?.turn && (use.exchangeKey ?? null) === key).map((use) => use.featId));
    foeFeats.dataset.reserve = String(roster.length > 1);
    clear(foeFeats).append(...(active?.definition?.skills ?? []).slice(0, 4).map((skill) =>
      h('span.bt-foe-feat', { dataset: { kind: skill.kind, fired: String(fired.has(skill.id)) } }, h('b', null, skill.name))));
  }

  // DropTable's state, as quest-battle-exchange.js reads it: the move table, the player's attack by range (sword,
  // gun, both when hiding), the defence, and the grey tables while the opponent lays cards.
  function bandKey() {
    const exchange = snapshot?.exchange;
    if (exchange && exchange.phase !== 'closed' && exchange.playerAttacks != null) {
      const shown = exchange.cards || exchange.dice || ['complete', 'terminal', 'resolving'].includes(exchange.phase);
      if (shown) return band.dataset.key && !band.dataset.key.startsWith('mov') ? band.dataset.key : exchange.playerAttacks ? 'wait_atk' : 'wait_def';
      if (!combatState()?.open || view.committing) return exchange.playerAttacks ? 'wait_atk' : 'wait_def';
      if (!exchange.playerAttacks) return 'def';
      const distance = exchange.distance ?? snapshot?.publicMoveDistance ?? 2;
      return distance === 4 ? 'atk_all' : distance === 1 ? 'atk' : 'atk_l';
    }
    const phase = snapshot?.phase;
    if (['move', 'committing', 'moved', 'settling'].includes(phase)) return context.encounter.playerCardIds.length > 1 ? 'mov3on3' : 'mov';
    if (phase === 'preparing' || phase === 'between-turns') return 'drw_act';
    return 'blank';
  }

  function paintBand() {
    const key = bandKey();
    const table = context.stages?.hud?.table?.[key];
    if (band.dataset.key !== key) {
      band.dataset.key = key;
      // The move tables end with a picture of the buttons; the real ones lie there instead.
      const layers = (table?.layers ?? []).slice(0, key.startsWith('mov') ? 4 : undefined);
      // Past the ends of the 760 px art a wide window shows the band's own edge colours, carried on sideways.
      const base = layers[0];
      const fill = (side) => {
        if (!base) return '';
        const node = h(`i.bt-band-fill.${side}`, { style: { top: `${base.y - 238}px`, height: `${base.height}px` } });
        bandEdges(QA + base.file).then((edges) => { if (edges) node.style.background = edges[side]; });
        return node;
      };
      clear(band.querySelector('.bt-band-art')).append(fill('l'), fill('r'), ...layers.map((layer, index) => {
        const moving = index === 0 && table.animation;
        const node = moving ? h('i.bt-band-anim', { style: { 'background-image': `url("${QA}${table.animation.file}")`,
          '--frames': String(table.animation.frameCount), '--fps': String(table.animation.framesPerSecond) } }) : img(layer.file);
        Object.assign(node.style, { left: `${layer.x}px`, top: `${layer.y - 238}px`, width: `${layer.width}px`, height: `${layer.height}px` });
        if (layer.blend) {
          node.style.mixBlendMode = layer.blend;
          node.classList.add('bt-band-blend', layer.x < 380 ? 'l' : 'r');
        }
        return node;
      }));
    }
    // Each side's points keep the original's place (centred on x 219 and 543; a third digit grows outward).
    const totals = view.totals;
    const show = Boolean(totals) && key !== 'blank' && !key.startsWith('drw');
    for (const [side, value] of [['me', totals?.mine], ['foe', totals?.foe]]) {
      const node = band.querySelector(`.bt-band-points.${side}`);
      const text = !show ? '' : value == null ? '?' : String(value);
      if (node.dataset.value === text) continue;
      node.dataset.value = text;
      clear(node);
      if (!show) continue;
      node.append(value == null ? h('b.bt-unknown', null, '?') : digits(value));
      if (totals.move) node.append(h('small', null, 'MOV'));
      node.style.setProperty('--grow', `${Math.max(0, text.length - 2) * 20 * (side === 'me' ? -1 : 1)}px`);
    }
    band.dataset.move = String(Boolean(totals?.move));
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
    const compact = currentLayout() !== 'wide';
    const strip = `${key}:${compact}`;
    if (art && phase.dataset.key !== strip) {
      phase.dataset.key = strip;
      phase.dataset.compact = String(compact);
      if (!compact) clear(phase).append(img(art.file));
      else {
        compactPhase(QA + art.file).then((url) => {
          if (phase.dataset.key !== strip) return;
          clear(phase).append(url ? h('img', { src: url, alt: '', draggable: false }) : img(art.file));
        });
      }
    }
    const turnNo = Math.max(1, snapshot?.turn ?? 1);
    if (turnPlate.dataset.turn !== String(turnNo)) {
      turnPlate.dataset.turn = String(turnNo);
      const plate = context.stages?.hud?.turn?.[String(turnNo)];
      const node = plate ? img(plate.file) : null;
      if (node) Object.assign(node.style, { width: `${plate.width}px`, height: `${plate.height}px` });
      clear(turnPlate).append(...(node ? [node] : [digits(turnNo), h('small', null, 'turn')]));
      turnPlate.setAttribute('aria-label', `Turn ${turnNo}`);
    }
    const deck = snapshot?.deckCount ?? context.encounter.duel?.deckSize;
    // The original's deck (DeckArea: deck.dae drawn as a stack as tall as its cards) from the pre-rendered sheet of
    // 128 counts, 16 to a row, with the count beside its foot.
    const stock = Math.min(127, Math.max(0, deck ?? 30));
    clear(hud.querySelector('.bt-deck')).append(
      h('i', { style: { '--dc': String(stock % 16), '--dr': String(Math.floor(stock / 16)) } }),
      h('b', null, deck === undefined ? '—' : String(deck)));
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
      count: String(pile.cards.length), ids: pile.cards.map((item) => item.id).join(','), up: String(entry.up !== false) } });
    const button = h('button.bt-card-face', { type: 'button', 'aria-label': describe(entry, definition) }, paintedCanvas(entry, { back }));
    // A mouse click (or Enter) plays or takes back; a finger is read by the gesture code below (tap = turn).
    if (onTap) button.addEventListener('click', () => { if (!fromTouch()) onTap(pile); });
    node.append(button);
    if (pile.cards.length > 1) {
      node.append(h('span.bt-pile-depth'), h('span.bt-pile-count', null, `×${pile.cards.length}`));
    }
    if (rotate && onRotate && !entry.locked && entry.playable !== false) {
      // Turning: the corner tab (always on the strip an overlapped card keeps visible), a right click, or R.
      const spin = (event) => { event.preventDefault(); event.stopPropagation(); if (event.type !== 'contextmenu' || !fromTouch()) onRotate(pile); };
      node.append(h('button.bt-rotate', { type: 'button', 'aria-label': '翻轉這張牌', title: '翻轉（右鍵或 R 也可以）', on: { click: spin } },
        h('i', null, img('control-rotate-up.png', BA))));
      node.addEventListener('contextmenu', spin);
      // The other half of a card is what a turn brings up: paint it now so the turn has its face ready.
      if (definition && !back) paintedCanvas({ ...entry, up: entry.up === false });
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
    // Nothing can be played while the queue is still showing what led here (DuelTable turns dragging on last).
    // Once the cards are opened the player's own lie where they were played until the table is swept, which is
    // right after the opening and before the dice.
    if (combat) {
      return { kind: 'combat', open: combat.open && !view.holding,
        table: swept.has(combat.exchange.key) ? [] : combat.exchange.cards?.playerCards ?? combat.exchange.battleTable ?? [] };
    }
    const open = snapshot?.phase === 'move' && !snapshot?.moveSubmitted && !view.holding;
    return { kind: 'move', open, table: snapshot?.moveTable ?? [] };
  }

  // The session takes one battle command at a time. Taps are never dropped: each joins a queue and is sent when the
  // one before it has been answered. `args` may be a function, read when the command's turn comes.
  function act(name, ...args) {
    if (typeof port[name] !== 'function') return Promise.resolve(false);
    const run = async () => {
      view.busy = true;
      root.dataset.busy = 'true';
      try {
        await port[name](...(typeof args[0] === 'function' ? args[0]() : args));
        return true;
      } catch (error) {
        console.warn('battle command', name, error?.kind ?? error);
        return false;
      } finally {
        view.busy = false;
        root.dataset.busy = 'false';
      }
    };
    queue = queue.then(run, run);
    return queue;
  }

  function options(extra = {}) {
    return { signal, encounterKey: server?.encounterKey, moveTurn: server?.ready?.turn ?? server?.turn,
      exchangeKey: server?.exchange?.key, ...extra };
  }

  // ---- Card commands, shown before they are answered ---------------------------------------------------------------
  const zoneKey = (state) => (state?.exchange && state.exchange.phase !== 'closed'
    ? `combat:${state.exchange.key ?? state.exchange.index}` : `move:${state?.turn}`);
  function withSent(base) {
    if (!base || !sent.length) return base;
    const key = zoneKey(base);
    const combat = key.startsWith('combat');
    let hand = base.hand ?? [];
    let table = (combat ? base.exchange.battleTable : base.moveTable) ?? [];
    let changed = false;
    for (const op of sent) {
      if (op.zone !== key) continue;
      if (op.kind === 'add' || op.kind === 'remove') {
        const [from, to] = op.kind === 'add' ? [hand, table] : [table, hand];
        const card = from.find((item) => item.id === op.id);
        if (!card) continue;
        const left = from.filter((item) => item.id !== op.id);
        const joined = [...to, card];
        [hand, table] = op.kind === 'add' ? [left, joined] : [joined, left];
        changed = true;
      } else if (op.kind === 'rotate') {
        const turnIn = (list) => (list.some((item) => item.id === op.id && (item.up !== false) !== op.up)
          ? list.map((item) => (item.id === op.id ? { ...item, up: op.up } : item)) : list);
        const [nextHand, nextTable] = [turnIn(hand), turnIn(table)];
        if (nextHand !== hand || nextTable !== table) changed = true;
        hand = nextHand;
        table = nextTable;
      }
    }
    if (!changed) return base;
    return combat ? { ...base, hand, exchange: { ...base.exchange, battleTable: table } } : { ...base, hand, moveTable: table };
  }
  function command(op, name, cue) {
    const entry = { ...op, zone: zoneKey(server) };
    sent.push(entry);
    sound(cue, { gap: 40 });
    snapshot = withSent(server);
    schedule();
    const combat = entry.zone.startsWith('combat');
    return act(name[combat ? 1 : 0], () => [op.id, options(op.kind === 'add' ? { up: op.up } : {})]).then((ok) => {
      // The answer is among what the port has published by now; the card stays where the tap put it until the
      // queue has shown that.
      entry.doneAt = received;
      settleSent();
      return ok;
    });
  }
  function settleSent() {
    for (let index = sent.length - 1; index >= 0; index -= 1) {
      if (sent[index].doneAt !== undefined && sent[index].doneAt <= presented) sent.splice(index, 1);
    }
    snapshot = withSent(server);
    schedule();
  }

  const HOLD_MS = 650;
  function holdHand() {
    hold.until = performance.now() + HOLD_MS;
    clearTimeout(hold.timer);
    hold.timer = setTimeout(schedule, HOLD_MS + 20);
  }
  const play = (pile) => {
    const current = zone();
    const [entry] = pile.cards;
    if (!current.open || entry.playable === false) return undefined;
    holdHand();
    return command({ kind: 'add', id: entry.id, up: entry.up !== false }, ['addMoveCard', 'addBattleCard'], 'deal');
  };
  const unplay = (pile) => {
    const current = zone();
    if (!current.open) return undefined;
    return command({ kind: 'remove', id: pile.cards[0].id }, ['removeMoveCard', 'removeBattleCard'], 'deal');
  };
  const turn = (pile) => {
    const current = zone();
    const [entry] = pile.cards;
    if (!current.open) return undefined;
    return command({ kind: 'rotate', id: entry.id, up: entry.up === false }, ['rotateMoveCard', 'rotateBattleCard'], 'rotate');
  };

  function handOptions() {
    const lay = currentLayout();
    const box = handCards.getBoundingClientRect();
    const u = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u')) || 1;
    // A card keeps one size in a layout however many are held, and its place on the slots while the row is not
    // pressed together: the width is chosen so the refill (cards_max action cards and the turn's event card, six
    // by default) lies side by side in portrait too. Portrait lays a second row over the first once a card would
    // show less than SPLIT of its width; the row behind shows PEEK of its height (value and type mark).
    const [maxWidth, gap] = (lay === 'wide' ? [104, 8] : lay === 'tall' ? [63, 3.6] : [62, 4]).map((value) => value * u);
    return { box, fit: { maxWidth, minWidth: maxWidth, gap, maxRows: lay === 'tall' ? 2 : 1, rowGap: 6 * u, below: 0, align: 'start',
      minVisible: lay === 'tall' ? 0.36 : 0.27, ...(lay === 'tall' ? { rowPeek: HAND_PEEK, splitBelow: 0.46, stackBelow: 0.4 } : {}) } };
  }

  // EmptyCardBase: as many empty slots as Entrant.cards_max (5; a fallen character or a feat changes it). A new
  // slot flashes in like cardempty.swf's "add".
  const slotBox = handCards.querySelector('.bt-hand-slots');
  function paintSlots(box, fit) {
    const max = Math.max(0, Math.min(12, snapshot?.cardsMax ?? 5));
    const height = fit.maxWidth * CARD_RATIO;
    const step = max > 1 ? Math.min(fit.maxWidth + fit.gap, (box.width - fit.maxWidth) / (max - 1)) : fit.maxWidth + fit.gap;
    const top = Math.max(0, (box.height - height) / 2);
    while (slotBox.children.length > max) slotBox.lastChild.remove();
    while (slotBox.children.length < max) slotBox.append(h('i.bt-hand-slot'));
    [...slotBox.children].forEach((node, index) => {
      Object.assign(node.style, { left: `${index * step}px`, top: `${top}px`, width: `${fit.maxWidth}px`, height: `${height}px` });
    });
  }

  // The row keeps its order while the same cards are in play: turning a card, playing it or taking it back never
  // reshuffles the hand under the finger. The order is worked out again only when new cards arrive (a deal), when
  // their definitions load, or when the player presses the order button.
  let steady = { wanted: null, known: -1, rank: new Map() };
  function steadyOrder(hand, table) {
    const pool = [...hand, ...table.filter((card) => !hand.some((item) => item.id === card.id))];
    if (steady.wanted !== view.order || steady.known !== cards.size || pool.some((card) => !steady.rank.has(card.id))) {
      const mode = view.order === 'auto' ? (pool.length > 10 ? 'type' : 'deal') : view.order;
      steady = { wanted: view.order, known: cards.size, rank: new Map(orderCards(pool, cards, mode).map((card, index) => [card.id, index])) };
    }
    return hand.slice().sort((a, b) => steady.rank.get(a.id) - steady.rank.get(b.id));
  }

  function paintHand() {
    const hand = snapshot?.hand ?? [];
    const current = zone();
    const { box, fit } = handOptions();
    const plan = planHand(steadyOrder(hand, current.table), cards, { width: box.width, height: box.height }, fit, { order: 'deal', stack: view.stack });
    // Playing a card leaves its slot open for a moment (HOLD_MS after the last play): the cards beside it stay under
    // the finger, so several can be played in a row, and the hand closes up once the taps stop.
    const held = performance.now() < hold.until && hold.stacked === plan.stacked && plan.piles.length > 0
      && plan.piles.every((pile) => hold.slots.has(pile.key));
    paintSlots(box, fit);
    root.dataset.handOpen = String(current.open);
    const order = handTray.querySelector('[data-tool="order"]');
    order.textContent = { auto: '自動', deal: '順序', type: '類型' }[view.order];
    const stack = handTray.querySelector('[data-tool="stack"]');
    stack.textContent = plan.stacked ? '疊放' : '展開';
    stack.setAttribute('aria-pressed', String(plan.stacked));
    handTray.dataset.stacked = String(plan.stacked);
    handTray.dataset.overflow = String(plan.fit.overflow);
    const width = held ? hold.width : plan.fit.width;
    const step = held ? hold.step : plan.fit.step;
    const slots = new Map();
    const rows = held ? hold.rows : plan.fit.rows;
    const nodes = plan.piles.map((pile, index) => {
      const node = cardNode(pile, { zone: 'hand', onTap: play, onRotate: turn });
      const { x, y, row } = held ? hold.slots.get(pile.key) : plan.positions[index];
      slots.set(pile.key, { x, y, row });
      // A card in the row behind shows only its top: a pointer lifts it clear of the row in front (CSS).
      node.dataset.covered = String(row < rows - 1);
      node.style.setProperty('--x', `${x}px`);
      node.style.setProperty('--y', `${y}px`);
      node.style.setProperty('--z', String(index + 1));
      return node;
    });
    Object.assign(hold, { slots, width, step, rows, stacked: plan.stacked });
    handCards.style.setProperty('--cw', `${width}px`);
    handCards.style.setProperty('--peek', String(HAND_PEEK));
    handCards.style.setProperty('--strip', `${Math.min(width, step)}px`);
    handCards.style.setProperty('--content', `${Math.max(0, ...[...slots.values()].map((slot) => slot.x)) + width}px`);
    // The slots stay (their flash must not start over with every snapshot); only the cards are laid again.
    for (const node of handCards.querySelectorAll(':scope > .bt-card')) node.remove();
    handCards.append(...nodes);
  }

  function paintTables() {
    const current = zone();
    const combat = combatState();
    const mine = current.table;
    const meBox = tables.querySelector('.bt-table.me .bt-table-cards');
    const foeBox = tables.querySelector('.bt-table.foe .bt-table-cards');
    const u = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u')) || 1;
    // A table shows every card laid on it, however many (a Jackpot table can hold a whole hand). Its box, one card
    // high at the owner's edge of the field, never changes its place or size, and neither do the cards. A row takes
    // cards while each still shows TABLE_SHOW of its face; past that the cards go on in further rows toward the
    // middle of the field (the opponent's downward, the player's upward), over the fighters and the band. The two
    // sides share the field at its middle line; in the move phase they stop short of the move buttons.
    const lay = currentLayout();
    const meEdge = meBox.getBoundingClientRect().bottom;
    const foeEdge = foeBox.getBoundingClientRect().top;
    const bandRect = band.getBoundingClientRect();
    const middle = (meEdge + foeEdge) / 2;
    const reach = combat || !bandRect.height
      ? { foe: middle, me: middle }
      : { foe: Math.min(middle, bandRect.top + bandRect.height * (22 / 107)), me: Math.max(middle, bandRect.top + bandRect.height * (75 / 107)) };
    const rowGap = 3 * u;
    const rowsFor = (side, cardWidth) => {
      const room = side === 'me' ? meEdge - reach.me : reach.foe - foeEdge;
      return Math.max(1, Math.floor((room + rowGap) / (cardWidth * CARD_RATIO + rowGap)));
    };
    const plan = (boxNode, count, cardWidth, side, align = 'center') => {
      const width = boxNode.getBoundingClientRect().width;
      const height = cardWidth * CARD_RATIO;
      const maxRows = rowsFor(side, cardWidth);
      const easy = Math.max(1, Math.floor((width - cardWidth) / (cardWidth * TABLE_SHOW)) + 1);
      const perRow = count <= easy ? Math.max(1, count) : Math.max(easy, Math.ceil(count / maxRows));
      const step = perRow > 1 ? Math.min(cardWidth + 4 * u, Math.max((width - cardWidth) / (perRow - 1), cardWidth * 0.16)) : cardWidth;
      const rows = Math.max(1, Math.ceil(count / perRow));
      boxNode.style.height = `${height}px`;
      boxNode.style.setProperty('--cw', `${cardWidth}px`);
      boxNode.dataset.rows = String(rows);
      return Array.from({ length: count }, (_, index) => {
        const row = Math.floor(index / perRow);
        const inRow = Math.min(perRow, count - row * perRow);
        const free = width - (cardWidth + step * (inRow - 1));
        return { x: (align === 'end' ? free : free / 2) + (index % perRow) * step, y: row * (height + rowGap) * (side === 'me' ? -1 : 1) };
      });
    };
    const cardWidth = { wide: [84, 84], tall: [46, 40], short: [40, 32] }[lay].map((value) => value * u);
    // Identical cards share a pile only when even every row, each card down to a third of its face, could not show them all.
    const room = rowsFor('me', cardWidth[0]) * (Math.floor((meBox.getBoundingClientRect().width - cardWidth[0]) / (cardWidth[0] * 0.3)) + 1);
    const piles = planHand(mine, cards, { width: 1, height: 1 }, { maxWidth: 1 }, { order: 'deal', stack: mine.length > room ? 'on' : 'off' }).piles;
    const mePositions = plan(meBox, piles.length, cardWidth[0], 'me');
    clear(meBox).append(...piles.map((pile, index) => {
      const node = cardNode(pile, { zone: 'table', onTap: unplay, onRotate: turn });
      node.style.setProperty('--x', `${mePositions[index].x}px`);
      node.style.setProperty('--y', `${mePositions[index].y}px`);
      node.style.setProperty('--z', String(index + 1));
      return node;
    }));
    const foeCount = combat ? (combat.exchange.opponentTableCount ?? 0) : (snapshot?.opponentMoveCount ?? 0);
    const revealed = combat ? (swept.has(combat.exchange.key) ? [] : combat.exchange.cards?.opponentCards ?? [])
      : (snapshot?.moveReveal?.opponentCards ?? []);
    const foeCards = revealed.length ? revealed : Array.from({ length: foeCount }, (_, index) => ({ id: -index - 1, up: true }));
    // Landscape: the opponent's box ends at its plate (CSS) and the row is laid from that edge, so it stays in one
    // place whatever its length and sits about the middle of the stage at the usual three to five cards.
    const foePositions = plan(foeBox, foeCards.length, cardWidth[1], 'foe', lay === 'short' ? 'end' : 'center');
    clear(foeBox).append(...foeCards.map((entry, index) => {
      const node = cardNode({ cards: [entry] }, { zone: 'foe', rotate: false, back: !revealed.length });
      node.style.setProperty('--x', `${foePositions[index].x}px`);
      node.style.setProperty('--y', `${foePositions[index].y}px`);
      node.style.setProperty('--z', String(index + 1));
      return node;
    }));
    // Totals: the server's points when it sent them, else the sum of the counting faces on the own table.
    const totals = faceTotals(mine, cards);
    const myPoint = combat ? (combat.exchange.points?.player ?? (combat.myTurn === 'attack'
      ? totals[1] + totals[2] + totals[5] : totals[3])) : (snapshot?.movePoints?.player ?? totals[4]);
    // The opened move cards count themselves (the opponent's points are not sent before the Move result).
    const foePoint = combat ? combat.exchange.points?.opponent
      : snapshot?.movePoints?.opponent ?? (snapshot?.moveReveal ? faceTotals(revealed, cards)[4] : undefined);
    view.totals = { mine: myPoint ?? 0, foe: Number.isInteger(foePoint) ? foePoint : null, move: !combat };
    // The opponent's rows hang from the top of the field; the range plate (and landscape's phase strip) keeps clear
    // below them.
    const top = foeBox.getBoundingClientRect().top - stage.getBoundingClientRect().top;
    root.style.setProperty('--range-top', `${top + (Number.parseFloat(foeBox.style.height) || 0) + 3 * u}px`);
  }

  function paintActions() {
    const current = zone();
    const combat = combatState();
    const constraint = snapshot?.constraint ?? 0;
    const multi = context.encounter.playerCardIds.length > 1;
    const moveOpen = !combat && current.open;
    root.dataset.zone = combat ? 'combat' : 'move';
    clear(moves).append(...(combat ? [] : MOVES.filter(([key]) => key !== 'change' || multi).map(([key, value, label]) => {
      const disabled = Boolean(constraint & CONSTRAINT[key]);
      const selected = (view.direction ?? snapshot?.direction) === value;
      const art = context.stages?.hud?.moveButtons?.[key];
      const button = h('button.bt-move', { type: 'button', dataset: { move: key, off: String(disabled) }, 'aria-pressed': String(selected),
        'aria-disabled': String(!moveOpen || disabled), title: label, 'aria-label': label,
        style: { '--mx': `${(multi ? art?.x3v3 : art?.x1v1) ?? 0}px` } },
      img(`quest-battle-button-${key}-${disabled ? 'disabled' : 'up'}.png`, QA, 'up'),
      img(`quest-battle-button-${key}-over.png`, QA, 'over'), h('span', null, label));
      button.addEventListener('click', () => {
        if (!moveOpen || disabled) return;
        // The button lights at once; the answer confirms it.
        view.direction = value;
        sound('click');
        paintActions();
        void act('chooseMove', () => [value, options()]).then(() => { if (view.direction === value) view.direction = undefined; paintActions(); });
      });
      return button;
    })));
    const ok = actions.querySelector('.bt-ok');
    ok.setAttribute('aria-disabled', String(!current.open));
    ok.onclick = () => {
      if (!current.open || view.committing) return;
      // OK answers at once (the plate dims and the status says what is being waited for); cards still on their way
      // are sent first.
      view.committing = zoneKey(server);
      sound('click');
      paintActions();
      void act(combat ? 'commitBattle' : 'commitMove', () => [options()]).then(() => { view.committing = null; schedule(); });
    };
    if (view.committing && view.committing !== zoneKey(server)) view.committing = null;
    const waiting = Boolean(view.committing) || (!current.open && (snapshot?.moveSubmitted || combat?.exchange.submitted === true
      || ['committing'].includes(snapshot?.phase) || combat?.exchange.phase === 'committing'));
    if (view.committing) ok.setAttribute('aria-disabled', 'true');
    root.dataset.waiting = String(waiting);
    // The field says only that the opponent is awaited; whose turn it is reads from the band, as in the original.
    const text = !snapshot?.outcome && waiting ? '等待對手…' : '';
    if (status.textContent !== text) status.textContent = text;
    status.hidden = !text;
    status.dataset.turn = current.open && !waiting ? 'mine' : 'wait';
  }

  function paintTime() {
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

  // ---- Touch -----------------------------------------------------------------------------------------------------
  // A finger does not hover and has no second button, so a card reads the gesture instead of the place touched:
  //   hand   tap = turn, swipe up or hold = play;   own table   tap = turn, swipe down or hold = take back.
  // The card follows the finger while it is pulled. Cards are redrawn by every snapshot, so the gesture is kept by
  // card id here, not on the node that was touched.
  const HOLD_PRESS_MS = 380;
  const PULL_GO = 26; // px toward the table (or back toward the hand) that commits the move
  let touchedAt = -1e9;
  let gesture = null;
  function fromTouch() { return performance.now() - touchedAt < 700; }
  function gestureNode() {
    if (!gesture) return null;
    const key = String(gesture.id);
    return [...root.querySelectorAll(gesture.zone === 'hand' ? '.bt-hand-cards .bt-card' : '.bt-table.me .bt-card')]
      .find((node) => node.dataset.ids.split(',').includes(key)) ?? null;
  }
  function showPull() {
    const node = gestureNode();
    if (!node) return;
    const pull = gesture.done ? 0 : gesture.pull;
    node.style.translate = pull ? `0 ${gesture.zone === 'hand' ? -pull : pull}px` : '';
    // From the moment it is touched the card rides above its neighbours, whole, until the finger lets go.
    node.dataset.pull = gesture.done ? 'off' : pull >= PULL_GO ? 'go' : 'on';
  }
  function gestureEntry() {
    const list = gesture.zone === 'hand' ? snapshot?.hand : zone().table;
    return list?.find((item) => item.id === gesture.id) ?? null;
  }
  function endGesture(kind) {
    if (!gesture) return;
    clearTimeout(gesture.timer);
    const current = gesture;
    const entry = current.done ? null : gestureEntry();
    current.done = true;
    showPull();
    gesture = null;
    if (!entry || !kind) return;
    const pile = { cards: [entry] };
    if (kind === 'turn') { if (!entry.locked && entry.playable !== false) turn(pile); return; }
    navigator.vibrate?.(8);
    if (current.zone === 'hand') play(pile); else unplay(pile);
  }
  root.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse') return;
    touchedAt = performance.now();
    const node = event.target.closest?.('.bt-hand-cards .bt-card, .bt-table.me .bt-card');
    if (!node || gesture || !zone().open) return;
    gesture = { pointer: event.pointerId, id: Number(node.dataset.ids.split(',')[0]), zone: node.dataset.zone,
      x: event.clientX, y: event.clientY, pull: 0, moved: false, done: false,
      timer: setTimeout(() => endGesture('go'), HOLD_PRESS_MS) };
    showPull();
  }, { signal });
  addEventListener('pointermove', (event) => {
    if (!gesture || event.pointerId !== gesture.pointer) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) > 8) { gesture.moved = true; clearTimeout(gesture.timer); }
    if (!gesture.moved) return;
    gesture.pull = Math.max(0, Math.min(90, gesture.zone === 'hand' ? -dy : dy));
    showPull();
  }, { signal });
  addEventListener('pointerup', (event) => {
    if (event.pointerType !== 'mouse') touchedAt = performance.now();
    if (!gesture || event.pointerId !== gesture.pointer) return;
    endGesture(gesture.pull >= PULL_GO ? 'go' : gesture.moved ? null : 'turn');
  }, { signal });
  addEventListener('pointercancel', (event) => { if (gesture && event.pointerId === gesture.pointer) endGesture(null); }, { signal });
  root.addEventListener('contextmenu', (event) => { if (fromTouch()) event.preventDefault(); }, { signal });

  // ---- Render loop ------------------------------------------------------------------------------------------------
  async function ensureCards() {
    const ids = new Set();
    for (const list of [snapshot?.hand, snapshot?.moveTable, snapshot?.exchange?.battleTable, snapshot?.exchange?.cards?.opponentCards,
      snapshot?.exchange?.cards?.playerCards, snapshot?.moveReveal?.opponentCards]) {
      for (const entry of list ?? []) if (entry.id > 0 && !cards.has(entry.id)) ids.add(entry.id);
    }
    if (!ids.size) return false;
    const found = await context.loadActionCards([...ids]);
    for (const [id, definition] of found) cards.set(id, definition);
    return true;
  }

  // ---- Card motion: every render rebuilds the card nodes, so cards are followed by id from where they were drawn
  // last to where they are drawn now (hand to table and back, a hand closing up), new cards come from the deck, and
  // a turned card spins as ActionCardClip's rotateTween does (0.2 s, ease-out sine).
  const MOVE_MS = 220;
  // The original's own paces (Unlight.SPEED divides its sleeps and most tweens): BaseHand deals a card every 0.3 s
  // with a 0.4 s flight; OpenTableCardsThread opens a card every 100 ms and rests 300 ms; a swept table goes card by
  // card 0.04 s apart in 0.2 s, with BaseHand's rests around its reset; the stands slide for 0.3 s; HP.as holds a
  // second after a damage; a changed character's stand comes in over half a second.
  const SPEED = 1.7;
  const DEAL_STEP_MS = 300 / SPEED;
  const DEAL_MS = 400 / SPEED;
  const OPEN_STEP_MS = 100;
  const OPEN_HOLD_MS = 300;
  const SWEEP_STEP_MS = 40 / SPEED;
  const SWEEP_MS = 200 / SPEED;
  const SWEEP_REST_MS = Math.trunc(Math.trunc(600 / SPEED) / SPEED) + Math.trunc(Math.trunc(300 / SPEED) / SPEED);
  const DISTANCE_MS = context.stages?.hud?.movePresentation?.distance?.durationMs ?? 300;
  const DAMAGE_HOLD_MS = Math.trunc(1000 / SPEED);
  const HEAL_HOLD_MS = 300;
  const CHANGE_MS = 500;
  const EASE_OUT = 'cubic-bezier(.2, .7, .3, 1)';
  const SINE_OUT = 'cubic-bezier(.39, .575, .565, 1)';
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let known = null; // ids of the cards drawn in the last render (null before the first)
  let foeCount = 0;
  let foeShown = false;
  function cardBoxes() {
    const boxes = new Map();
    for (const node of root.querySelectorAll('.bt-hand-cards .bt-card, .bt-table.me .bt-card')) {
      const rect = node.firstElementChild.getBoundingClientRect();
      if (!rect.width) continue;
      const box = { rect, up: node.dataset.up, zone: node.dataset.zone, canvas: node.querySelector('canvas') };
      for (const id of node.dataset.ids.split(',')) boxes.set(id, box);
    }
    boxes.foe = [...root.querySelectorAll('.bt-table.foe .bt-card')].map((node) => (
      { rect: node.firstElementChild.getBoundingClientRect(), canvas: node.querySelector('canvas') }));
    return boxes;
  }
  // A card that left the table for good (used, or cleared with the phase) fades where it lay instead of blinking out.
  function fadeCard({ rect, canvas }, index = 0) {
    if (!canvas || !rect.width) return;
    const frame = root.getBoundingClientRect();
    const ghost = h('div.bt-ghost', null, canvas);
    Object.assign(ghost.style, { left: `${rect.left - frame.left}px`, top: `${rect.top - frame.top}px`, width: `${rect.width}px` });
    root.append(ghost);
    ghost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-14%) scale(.92)' }],
      { duration: SWEEP_MS, delay: index * SWEEP_STEP_MS, easing: 'ease-in', fill: 'both' }).finished.then(() => ghost.remove(), () => ghost.remove());
  }
  function moveCards(before) {
    const drawn = new Set();
    const deck = hud.querySelector('.bt-deck')?.getBoundingClientRect();
    let dealt = 0;
    for (const node of root.querySelectorAll('.bt-hand-cards .bt-card, .bt-table.me .bt-card')) {
      const ids = node.dataset.ids.split(',');
      for (const id of ids) drawn.add(id);
      if (still()) continue;
      const face = node.firstElementChild;
      const rect = face.getBoundingClientRect();
      const from = before.get(ids[0]) ?? ids.map((id) => before.get(id)).find(Boolean);
      // The whole card travels (its face and its turn tab): `translate` and `scale` add to the slot transform.
      node.style.transformOrigin = '0 0';
      if (from) {
        const dx = from.rect.left - rect.left;
        const dy = from.rect.top - rect.top;
        const k = from.rect.width / rect.width;
        if (Math.abs(dx) > 1 || Math.abs(dy) > 1 || Math.abs(k - 1) > 0.02) {
          // Above its neighbours while it travels.
          node.style.zIndex = '300';
          node.animate([{ translate: `${dx}px ${dy}px`, scale: String(k) }, { translate: '0px 0px', scale: '1' }],
            { duration: MOVE_MS, easing: EASE_OUT }).finished.then(() => { node.style.zIndex = ''; }, () => {});
        }
        if (from.up !== node.dataset.up) {
          face.querySelector('canvas')?.animate([{ transform: 'rotate(180deg)' }, { transform: 'rotate(0deg)' }],
            { duration: 200, easing: SINE_OUT });
        }
      } else if (known && deck && node.dataset.zone === 'hand') {
        // A dealt card: from the deck counter, one after another (DeckObject deals at the same pace as its sound).
        const delay = dealt * DEAL_STEP_MS;
        dealt += 1;
        node.animate([
          { translate: `${deck.left - rect.left}px ${deck.top - rect.top}px`, scale: String(Math.max(0.2, deck.height / rect.height)), opacity: 0 },
          { opacity: 1, offset: 0.3 },
          { translate: '0px 0px', scale: '1', opacity: 1 }], { duration: DEAL_MS, delay, easing: EASE_OUT, fill: 'backwards' });
        setTimeout(() => sound('deal'), delay);
      }
    }
    if (!still() && known) {
      let gone = 0;
      for (const [id, box] of before) if (box.zone !== 'hand' && !drawn.has(id)) fadeCard(box, gone++);
    }
    known = drawn;
    // The other side's table: a card laid face down drops in; the reveal turns the row over.
    const foeCards = [...root.querySelectorAll('.bt-table.foe .bt-card')];
    const shown = foeCards.length > 0 && foeCards[0].dataset.type !== '';
    if (!still()) {
      foeCards.forEach((node, index) => {
        const face = node.firstElementChild;
        if (shown && !foeShown) {
          face.animate([{ transform: 'rotateY(90deg)' }, { transform: 'none' }], { duration: 220, delay: index * OPEN_STEP_MS, easing: EASE_OUT, fill: 'backwards' });
        } else if (index >= foeCount && !shown) {
          face.animate([{ transform: 'translateY(-60%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 200, easing: EASE_OUT });
        }
      });
      if (!foeCards.length) before.foe.forEach((box, index) => fadeCard(box, index));
    }
    if (foeCards.length > foeCount && !shown) sound('deal', { gap: 60 });
    if (shown && !foeShown) sound('reveal');
    foeCount = foeCards.length;
    foeShown = shown;
  }

  // The phase the player is entering, said once across the field (the strip in the HUD stays as the record).
  // (phaseKey names the HUD strip, where `def_b` is the player's attack in the second exchange: the words go by whose
  // turn the exchange is.)
  const PHASE_WORDS = { mov: ['MOVE', '移動階段'], attack: ['ATTACK', '你的攻擊'], defense: ['DEFENSE', '你的防禦'] };
  const phaseWord = () => { const key = phaseKey(); return key === 'mov' ? 'mov' : key === 'drw' || key === 'blk' ? null : combatState()?.myTurn; };
  let phaseShown = null;
  function announcePhase() {
    const key = `${phaseKey()}:${snapshot?.turn}:${snapshot?.exchange?.key ?? ''}`;
    if (key === phaseShown) return;
    const first = phaseShown === null;
    phaseShown = key;
    const word = phaseWord();
    const words = PHASE_WORDS[word];
    if (!words || first || snapshot?.outcome) return;
    sound('phase'); // the phase plate's cue (quest-battle-entry: 'phase')
    clear(banner).append(h('b.display', null, words[0]), h('span', null, words[1]));
    banner.dataset.kind = { mov: 'mov', attack: 'atk', defense: 'def' }[word];
    banner.getAnimations().forEach((animation) => animation.cancel());
    if (still()) return;
    banner.animate([
      { opacity: 0, transform: 'translateX(-6%)' }, { opacity: 1, transform: 'none', offset: 0.18 },
      { opacity: 1, transform: 'none', offset: 0.75 }, { opacity: 0, transform: 'translateX(4%)' }],
    { duration: 1100, easing: 'ease-out' });
  }

  function render() {
    if (signal?.aborted) return;
    const before = cardBoxes();
    paintHud();
    paintPlate(foePlate, 'opponent');
    paintFoeFeats();
    paintPlate(mePlate, 'player');
    paintCardPanel();
    paintStands();
    paintTables();
    paintBand();
    paintHand();
    if (scheduled) return; // the hand asked for another pass (its row count changed): finish there
    if (gesture) showPull();
    moveCards(before);
    paintActions();
    paintTime();
    paintLog();
    paintChange();
    view.sheet?.();
    // getVanishAllHandCards: the hand goes as the duel ends.
    root.dataset.finished = String(Boolean(snapshot?.outcome || snapshot?.exchange?.duelFinish));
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
        return h('button.bt-change-pick', { type: 'button', on: { click: () => { sound('click'); void act('chooseCharacter', () => [choice.index, options()]); } } },
          face(choice.cardId),
          h('span.bt-change-name', null, h('b', null, definition?.name ?? '—'), h('small', null, `LV${definition?.level ?? '?'}`)),
          hpGauge(entry?.hp, entry?.maxHp),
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

  // ---- Presentation queue -------------------------------------------------------------------------------------
  // The port publishes one snapshot for each packet, and the packets of one settlement come within a few
  // milliseconds (dice, damage, bonuses, the outcome). The original takes one command at a time and lets everything
  // that command shows finish before the next (Server.commandShift, GameView.eventWait): so does this queue. Each
  // snapshot is painted, what it changed plays to its end in the original's order, and only then the next one is
  // taken. The opponent laying cards, and anything else that shows nothing to wait for, passes without a pause.
  const incoming = []; // { state, serial }
  const watchers = new Set();
  let received = 0;
  let presented = 0;
  let pumping = false;
  let settled = server;
  const pause = (ms) => new Promise((resolve) => {
    if (!(ms > 0) || signal?.aborted || still()) { resolve(); return; }
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
  // A step that never ends (a clip that fails to load) must not stop the duel.
  const within = (task, ms) => Promise.race([Promise.resolve(task).catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]);
  const liveExchange = (state) => (state?.exchange && state.exchange.phase !== 'closed' ? state.exchange : null);
  const activeOf = (state, side) => { const roster = state?.roster?.[side]; return roster?.cards?.[roster.activeIndex] ?? null; };
  const distanceOf = (state) => state?.exchange?.distance ?? state?.publicMoveDistance ?? state?.startDistance
    ?? context.encounter.duel?.distance ?? 2;
  // The cards lying on the two tables in a state.
  function laid(state) {
    const exchange = liveExchange(state);
    if (exchange && swept.has(exchange.key)) return { mine: [], foe: 0 };
    if (exchange) {
      return { mine: exchange.cards?.playerCards ?? exchange.battleTable ?? [],
        foe: exchange.cards?.opponentCards?.length ?? exchange.opponentTableCount ?? 0 };
    }
    return { mine: state?.moveTable ?? [], foe: state?.moveReveal?.opponentCards?.length ?? state?.opponentMoveCount ?? 0 };
  }
  // What the change from one state to the next shows that the queue waits for.
  function beatsOf(prev, next) {
    if (!prev || !next || prev === next) return null;
    const before = laid(prev);
    const swept = zoneKey(prev) !== zoneKey(next) ? before.mine.length + before.foe : 0;
    const held = new Set([...(prev.hand ?? []), ...before.mine].map((entry) => entry.id));
    const dealt = prev.hand ? (next.hand ?? []).filter((entry) => !held.has(entry.id)).length : (next.hand ?? []).length;
    const exchange = liveExchange(next);
    const earlier = liveExchange(prev);
    const same = Boolean(exchange && earlier && exchange.key === earlier.key);
    const opened = exchange?.cards && !(same && earlier.cards) ? exchange.cards.opponentCards?.length ?? 0
      : next.moveReveal && !prev.moveReveal ? next.moveReveal.opponentCards?.length ?? 0 : -1;
    const dice = Boolean(exchange?.dice && !(same && earlier.dice));
    const seenFeats = new Set((prev.feats?.used ?? []).map((event) => event.sequence));
    const feats = (next.feats?.used ?? []).some((event) => !seenFeats.has(event.sequence));
    const seenBonuses = new Set((prev.bonusEvents ?? []).map((event) => event.sequence));
    const bonuses = (next.bonusEvents ?? []).filter((event) => !seenBonuses.has(event.sequence));
    const sides = ['player', 'opponent'].map((side) => [activeOf(prev, side), activeOf(next, side)]).filter(([a, b]) => a && b);
    const changed = sides.some(([a, b]) => a.cardId !== b.cardId);
    const health = sides.some(([a, b]) => a.cardId === b.cardId && a.hp !== b.hp);
    const moved = distanceOf(prev) !== distanceOf(next);
    if (!swept && !dealt && opened < 0 && !dice && !feats && !bonuses.length && !changed && !health && !moved) return null;
    return { swept, dealt, opened, dice, feats, bonuses, changed, moved };
  }

  async function show(state, beats) {
    server = state;
    snapshot = withSent(server);
    await ensureCards();
    if (signal?.aborted) return;
    view.holding = Boolean(beats);
    scheduled = false;
    render();
    if (!beats) { fx.health(server); return; }
    // In the order DuelTable and the scenes queue them: the last table is swept, the deal, the stands' move, the
    // feat's cut-in comes up, the cards are opened and (in an exchange) swept at once, the dice, the damage, the
    // bonus notices, a changed character.
    const sweep = (count) => pause(Math.max(0, count - 1) * SWEEP_STEP_MS + SWEEP_MS + SWEEP_REST_MS);
    if (beats.swept) await sweep(beats.swept);
    if (beats.dealt) await pause((beats.dealt - 1) * DEAL_STEP_MS + DEAL_MS);
    if (beats.moved) await pause(DISTANCE_MS);
    if (beats.feats) await within(fx.feats(server), 20000);
    if (beats.opened >= 0) {
      await pause(beats.opened * OPEN_STEP_MS + OPEN_HOLD_MS);
      const exchange = liveExchange(server);
      if (exchange?.cards && server === state && !signal?.aborted) {
        const { mine, foe } = laid(server);
        swept.add(exchange.key);
        snapshot = withSent(server);
        scheduled = false;
        render();
        if (mine.length + foe) await sweep(mine.length + foe);
      }
    }
    if (beats.dice) await within(fx.dice(liveExchange(server)), 20000);
    const hits = fx.health(server);
    if (hits.some((hit) => hit.amount < 0)) await pause(DAMAGE_HOLD_MS);
    else if (hits.length) await pause(HEAL_HOLD_MS);
    for (const event of beats.bonuses) await within(fx.bonus(band, context.stages?.hud?.bonus, event), 4000);
    if (beats.changed) await pause(CHANGE_MS);
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (incoming.length && !signal?.aborted) {
        const { state: next, serial } = incoming.shift();
        let prev = server;
        // The Move result: both sides' move cards are opened where they lie and the arrows count the move points
        // out, before the table is swept for the first attack.
        if (prev && next?.result && zoneKey(prev).startsWith('move') && zoneKey(next).startsWith('combat')) {
          const opening = { ...next, phase: 'settling', exchange: prev.exchange ?? null, moveSubmitted: true,
            moveTable: next.result.playerCards ?? prev.moveTable ?? [], opponentMoveCount: prev.opponentMoveCount,
            movePoints: prev.movePoints, moveReveal: next.result };
          await show(opening, beatsOf(prev, opening) ?? { opened: 0, bonuses: [] });
          await within(fx.arrows(band, context.stages?.hud?.movePresentation, next.result), 8000);
          prev = opening;
        }
        if (signal?.aborted) return;
        presented = serial;
        for (let index = sent.length - 1; index >= 0; index -= 1) {
          if (sent[index].doneAt !== undefined && sent[index].doneAt <= presented) sent.splice(index, 1);
        }
        const beats = beatsOf(prev, next);
        // A state with nothing to wait for, with more behind it, needs no paint of its own.
        if (!beats && incoming.length) {
          server = next;
          snapshot = withSent(server);
        } else await show(next, beats);
        if (signal?.aborted) return;
        view.holding = false;
        settled = server;
        for (const watcher of [...watchers]) watcher(settled);
      }
    } finally {
      pumping = false;
      view.holding = false;
    }
    if (signal?.aborted) return;
    fx.setDistance(distanceOf(server));
    announcePhase();
    schedule();
  }

  function update(next) {
    received += 1;
    incoming.push({ state: next, serial: received });
    void pump();
  }
  // What the queue has shown, for whatever follows the duel on screen (the result waits for the last hit).
  const presentedPort = Object.create(port, {
    snapshot: { get: () => settled },
    subscribe: { value: (listener, { signal: until } = {}) => {
      watchers.add(listener);
      until?.addEventListener('abort', () => watchers.delete(listener), { once: true });
    } },
  });

  root.append(inspect);
  paintBackdrop();
  const resize = new ResizeObserver(() => { fitBackdrop(); schedule(); });
  resize.observe(root);
  for (const box of [handCards, ...tables.querySelectorAll('.bt-table-cards')]) resize.observe(box);
  signal?.addEventListener('abort', () => resize.disconnect(), { once: true });
  onLayout(() => schedule(), signal);
  fx.prime(server);
  fx.setDistance(distanceOf(server));
  port.subscribe?.((next) => update(next), { signal });
  void ensureCards().then(schedule);
  schedule();
  // The opening plays over the field before the caller sends cs_start_ok (the server deals after it).
  const opening = context.opening === false ? Promise.resolve()
    : playBattleOpening(root, { context, signal }).catch((error) => { if (!signal?.aborted) console.warn('battle opening', error); });
  return { root, refresh: schedule, opening, port: presentedPort };
}
