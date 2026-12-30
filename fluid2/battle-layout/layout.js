import { layout } from './configs.js';

// fluid2's battle screen (user 2026-12-22: the only one): a landscape frame with the hand dock and the chat column.
// During battle, horizontal positions follow the viewport and an upright screen is asked to turn.
const root = document.documentElement;
let battle;
let chrome;
let skillObserver;
let layoutFrame;
let lastFrameWidth;
let lastHeaderHeight;
const avatarBounds = new WeakMap();

function frameFactor() {
  return (parseFloat(root.style.getPropertyValue('--frame-width')) || 1360) / 1360;
}

function arenaPosition() {
  return { x: (layout.arena.x + 380) * frameFactor() - 380, y: layout.arena.y };
}

// The skill rows are 24 px high (quest-battle-entry.js renderSkills); the player's sits on the hand, the character
// card beside them spans the row and the hand (440-680), so a taller row raises the card's top and enlarges it.
const SKILL_ROW = 24;
const ROW_WIDTH = 4 * 148;
const HEADER_END_WIDTH = 120; // Deck at the left, turn plate at the right.
const OPPONENT_NAME_WIDTH = 156;
const SKILL_ROW_GAP = 4;
const STANDARD_HEADER_HEIGHT = 34;
const PAUSE_INSET = 6;
const PAUSE_ASPECT = 2.2;
const OPPONENT_TAB_WIDTH = 168;

function battleHeader() {
  if (!battle?.hasAttribute('data-pause-available')) return null;
  const zoom = parseFloat(root.style.getPropertyValue('--frame-zoom')) || 1;
  const pauseHeight = Math.max(64, 44 / zoom);
  const height = pauseHeight + 2 * PAUSE_INSET;
  const statusHeight = height - SKILL_ROW * playerSkillScale();
  const factor = frameFactor();
  const frameWidth = 1360 * factor;
  const right = Math.min(layout.field[1] * factor, frameWidth - pauseHeight * PAUSE_ASPECT - PAUSE_INSET - 12);
  const rosterWidth = (Number(battle.dataset.opponentRosterSize) || 0) * OPPONENT_TAB_WIDTH;
  const left = Math.max(138, arenaPosition().x + rosterWidth + 12);
  const handRight = right - HEADER_END_WIDTH;
  const rangeInField = handRight - left < 390;
  const handLeft = rangeInField ? left : left + (handRight - left) * .43;
  return { height, pauseHeight, statusHeight, right, left, handLeft, handRight, rangeInField };
}

export function battleOpponentHandPosition(index, count) {
  const header = battleHeader();
  if (!header) return;
  const { handLeft, handRight, statusHeight } = header;
  const room = Math.max(0, handRight - handLeft - 12);
  const scale = Math.min(1, (statusHeight - 8) / 86, room / 56);
  const spacing = Math.min(27 * scale, Math.max(0, room - 56 * scale) / Math.max(1, count - 1));
  return {
    x: handRight - arenaPosition().x - 6 - 28 * scale - index * spacing,
    y: statusHeight / 2 - arenaPosition().y,
    scale,
  };
}

function playerSkillScale() {
  const baseCardWidth = (680 - layout.hand.y) * 168 / 240;
  const room = layout.field[1] * frameFactor() - baseCardWidth;
  return Math.min(layout.skillScale, room / (ROW_WIDTH + SKILL_ROW * 168 / 240));
}
function playerTop() {
  return layout.hand.y - SKILL_ROW * playerSkillScale();
}
function characterScale() {
  // The HP track's artwork ends at y = 440.65.
  return (680 - Math.max(playerTop(), 441)) / 240;
}
// The hand dock in stage coordinates: anchored at the character card's edge, running to the OK column.
function handRect() {
  const { x, y } = arenaPosition();
  const { hand } = layout;
  const left = 168 * characterScale();
  return { left: left - x, right: (hand.x + hand.width) * frameFactor() - x, top: hand.y - y, height: hand.height, scale: hand.scale };
}

export function battleHandRect() { return handRect(); }

// An integer number of complete slots at every frame width, their scale fitted to the dock (the OK column never takes
// a partial slot): one row up to 12 cards, then two, with 40 cards as the reviewed layout limit.
// The dock always shows the hand's slots, so it lays out for the larger of the cards and the slots.
function geometry(count) {
  const rect = handRect();
  count = Math.max(1, count, Number(battle?.querySelector('.quest-battle-hand-plate')?.dataset.slots) || 0);
  const gap = 6;
  const room = rect.right - rect.left - 12;
  const rows = count > 12 ? 2 : 1;
  const maximumScale = Math.min(rect.scale, (rect.height - 12 - (rows - 1) * gap) / (86 * rows));
  const normalColumns = Math.ceil((room + gap) / (56 * maximumScale + gap));
  const columns = Math.max(normalColumns, Math.ceil(count / rows));
  const scale = (room - (columns - 1) * gap) / (columns * 56);
  return { ...rect, scale, gap, columns, rows, count };
}

export function battleHandPosition(index, count) {
  const fit = geometry(count);
  const { left, top, height, scale, gap, columns, rows } = fit;
  // A partly filled two-row hand is divided evenly between the rows, from the left.
  const rowColumns = rows > 1 ? Math.ceil(fit.count / rows) : columns;
  const row = Math.floor(index / rowColumns);
  const rowCount = Math.ceil(fit.count / rowColumns);
  const blockHeight = rowCount * 86 * scale + (rowCount - 1) * gap;
  return {
    x: Math.round(left + 6 + scale * 28 + (index % rowColumns) * (56 * scale + gap)),
    y: Math.round(top + (height - blockHeight) / 2 + scale * 43 + row * (86 * scale + gap)),
    scale,
  };
}

// The played rows sit above the phase ribbon and below its timer, with
// equal insets from the edges of the battlefield.
function tableRect(table) {
  const { inset, top, height } = layout[table];
  const factor = frameFactor();
  const arena = arenaPosition();
  return {
    left: layout.field[0] * factor - arena.x + inset,
    right: layout.field[1] * factor - arena.x - inset,
    top: top - arena.y,
    height,
  };
}

function playerTableRect() {
  return tableRect('playerTable');
}

function opponentTableRect() {
  const rect = tableRect('opponentTable');
  const header = battleHeader();
  if (!header) return rect;
  const bottom = rect.top + rect.height;
  const clearance = header.rangeInField ? 61 : 28;
  const top = Math.min(bottom - 46, Math.max(rect.top, header.height + clearance - arenaPosition().y));
  return { ...rect, top, height: bottom - top };
}

function fitTablePosition(rect, index, count, direction = 1) {
  const cardWidth = 56;
  const cardHeight = 86;
  const gap = 6;
  const margin = 4;
  const width = rect.right - rect.left;
  let fit;
  // Prefer the largest card face that fits. More rows are only worthwhile
  // once they allow larger cards than a single crowded row.
  for (let rows = 1; rows <= Math.min(3, Math.max(1, count)); rows += 1) {
    const columns = Math.ceil(Math.max(1, count) / rows);
    const scale = Math.min(
      (width - 2 * margin) / (columns * cardWidth + (columns - 1) * gap),
      (rect.height - 2 * margin) / (rows * cardHeight + (rows - 1) * gap),
    );
    if (!fit || scale > fit.scale) fit = { columns, rows, scale };
  }
  const { columns, rows, scale } = fit;
  const row = Math.floor(index / columns);
  const columnCount = Math.min(columns, count - row * columns);
  const blockHeight = (rows * cardHeight + (rows - 1) * gap) * scale;
  return {
    x: (rect.left + rect.right) / 2 + direction * (index % columns - (columnCount - 1) / 2) * (cardWidth + gap) * scale,
    y: rect.top + (rect.height - blockHeight) / 2 + (cardHeight / 2 + row * (cardHeight + gap)) * scale,
    scale,
  };
}

export function battlePlayerTablePosition(index, count) {
  return fitTablePosition(playerTableRect(), index, count);
}

export function battleOpponentTablePosition(index, count, covered = false) {
  const rect = opponentTableRect();
  const room = rect.right - rect.left - 8;
  const center = (rect.left + rect.right) / 2;
  const y = rect.top + rect.height / 2;
  // The hidden table always keeps the original single, overlapping row.
  // Compress only its spacing if an unusually large drop would clip.
  const scale = Math.min(1, (rect.height - 6) / 86);
  if (covered) {
    const spacing = Math.min(20 * scale, Math.max(0, (room - 56 * scale) / Math.max(1, count - 1)));
    return { x: center + ((count - 1) / 2 - index) * spacing, y, scale };
  }
  // Keep the authored small, revealed row. Larger hands spread out at
  // reveal time using the available opponent table, in the original order.
  if (56 * scale + (count - 1) * (56 * scale + 4) <= room) {
    return { x: center + ((count - 1) / 2 - index) * (56 * scale + 4), y, scale };
  }
  return fitTablePosition(rect, index, count, -1);
}

// Anchor the visible portion of the original avatar, rather than the transparent canvas around it.
// Keep the visible artwork anchored when its scale changes.
function visibleAvatarBounds(canvas) {
  if (avatarBounds.has(canvas)) return avatarBounds.get(canvas);
  const width = canvas.width;
  const crop = canvas.height > 243 ? 243 : 0;
  const height = canvas.height - crop;
  let right = width;
  let bottom = height;
  try {
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    let visibleRight = 0;
    let visibleBottom = 0;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (pixels[(y * width + x) * 4 + 3] < 12) continue;
        visibleRight = Math.max(visibleRight, x + 1);
        visibleBottom = y + 1;
      }
    }
    if (visibleRight && visibleBottom) {
      right = visibleRight;
      bottom = visibleBottom;
    }
  } catch { /* Some imported avatars cannot be read; the native crop still fits the panel. */ }
  const bounds = { right, bottom, crop };
  avatarBounds.set(canvas, bounds);
  return bounds;
}

function applyLayout(header) {
  const arena = arenaPosition();
  const factor = frameFactor();
  const property = (key, value) => root.style.setProperty('--layout-' + key, value + 'px');
  const position = (key, point) => {
    property(key + '-x', point.x * factor - arena.x);
    property(key + '-y', point.y - arena.y);
  };
  property('arena-x', arena.x);
  property('arena-y', arena.y);
  const fieldLeft = layout.field[0] * factor - arena.x;
  const fieldRight = layout.field[1] * factor - arena.x;
  property('field-left', fieldLeft);
  property('field-right', fieldRight);
  property('header-height', header?.height ?? STANDARD_HEADER_HEIGHT);
  if (header) {
    const rangeScale = header.rangeInField ? .54
      : Math.min(.68, (header.handLeft - header.left - 12) / 521, (header.statusHeight - 8) / 58);
    const rangeX = header.rangeInField ? (fieldLeft + fieldRight) / 2 : (header.left + header.handLeft) / 2 - arena.x;
    const rangeY = header.rangeInField ? header.height + 26 : (header.statusHeight - 58 * rangeScale) / 2;
    property('pause-height', header.pauseHeight);
    property('pause-width', header.pauseHeight * PAUSE_ASPECT);
    property('pause-inset', PAUSE_INSET);
    property('header-status-right', header.right - arena.x);
    property('header-range-x', rangeX);
    property('header-range-y', rangeY - arena.y);
    root.style.setProperty('--layout-header-range-scale', String(rangeScale));
  }
  position('character', layout.character);
  position('avatar', layout.avatar);
  property('reserve-y', layout.reserve.y - arena.y);
  // The native character card is 168px wide, scaled with the taller player row. Keep the dock and skill row flush with
  // that edge at every frame width.
  const cardRight = 168 * characterScale();
  root.style.setProperty('--layout-character-scale', String(characterScale()));
  property('player-top', playerTop() - arena.y);
  property('reserve-x', cardRight - arena.x);
  property('skill-shift', cardRight - arena.x - 84);
  const playerScale = playerSkillScale();
  root.style.setProperty('--layout-skill-scale', String(playerScale));
  property('skill-rise', SKILL_ROW * (playerScale - 1));
  property('skill-end', cardRight - arena.x + ROW_WIDTH * playerScale);
  // Centre the four slots in the space between the deck and the name, with a gap at each end.
  const foeNameLeft = fieldRight - HEADER_END_WIDTH - OPPONENT_NAME_WIDTH;
  const foeSkillsLeft = fieldLeft + HEADER_END_WIDTH + SKILL_ROW_GAP;
  const foeSkillsRoom = foeNameLeft - SKILL_ROW_GAP - foeSkillsLeft;
  const foeScale = Math.min(playerScale, foeSkillsRoom / ROW_WIDTH);
  property('foe-name-left', foeNameLeft);
  property('foe-name-width', OPPONENT_NAME_WIDTH);
  property('foe-row-height', SKILL_ROW * playerScale);
  property('foe-skill-shift', foeSkillsLeft + (foeSkillsRoom - ROW_WIDTH * foeScale) / 2);
  root.style.setProperty('--layout-foe-skill-scale', String(foeScale));
  // The original OK plate and button centre is 28.5px from the button origin.
  // Use the whole confirmation column, from the hand's right edge to the frame.
  const hand = handRect();
  const { log } = layout;
  property('done-x', (hand.right + 1360 * factor - arena.x) / 2 - 28.5);
  property('done-y', (log.y + log.height - arena.y + hand.top + hand.height) / 2 - 28.5);
  for (const key of ['left', 'right', 'top', 'height']) property(`hand-${key}`, hand[key]);
  const logLeft = log.x * factor;
  root.style.setProperty('--chat-left', `${logLeft - arena.x}px`);
  const logTop = header?.height ?? log.y;
  root.style.setProperty('--chat-top', `${logTop - arena.y}px`);
  root.style.setProperty('--chat-width', `${(log.x + log.width) * factor - logLeft}px`);
  root.style.setProperty('--chat-height', `${log.y + log.height - logTop}px`);
  const barHeight = 36;
  root.style.setProperty('--chat-bar', `${barHeight}px`);
  const canvas = battle.querySelector('.quest-battle-avatar-layer > canvas.quest-battle-avatar');
  if (canvas) {
    const { right, bottom, crop } = visibleAvatarBounds(canvas);
    const scale = 1.68;
    property('avatar-canvas-x', (log.x + log.width) * factor - arena.x - right * scale);
    property('avatar-canvas-y', log.y + log.height - barHeight - arena.y - bottom * scale);
    property('avatar-crop', crop);
    root.style.setProperty('--layout-avatar-scale', String(scale));
  }
}

// The skill pictures and names are placed one by one (left/top); each scales about its row's own corner, the player's
// bottom left (on the hand) and the opponent's top left, so the rows grow as wholes.
function syncSkillOrigins() {
  for (const node of battle?.querySelectorAll('#quest-battle-skills > *') ?? []) {
    const opponent = (node.dataset.skillSide ?? node.dataset.side) === 'opponent';
    const [x, y] = opponent ? [0, 32] : [84, 464];
    const origin = `${x - (parseFloat(node.style.left) || 0)}px ${y - (parseFloat(node.style.top) || 0)}px`;
    if (node.style.getPropertyValue('--skill-origin') !== origin) node.style.setProperty('--skill-origin', origin);
  }
}

function updateLayout() {
  if (!battle) return;
  const width = frameFactor();
  const header = battleHeader();
  applyLayout(header);
  syncSkillOrigins();
  if (width === lastFrameWidth && header?.height === lastHeaderHeight) return;
  lastFrameWidth = width;
  lastHeaderHeight = header?.height;
  window.dispatchEvent(new Event('fluid2handlayoutchange'));
}

function mount(next) {
  chrome?.remove();
  skillObserver?.disconnect();
  battle = next;
  lastFrameWidth = undefined;
  lastHeaderHeight = undefined;
  if (!battle) {
    root.removeAttribute('data-battle-landscape');
    for (const key of ['--chat-left', '--chat-top', '--chat-width', '--chat-height', '--chat-bar']) root.style.removeProperty(key);
    window.dispatchEvent(new Event('resize'));
    return;
  }
  root.setAttribute('data-battle-landscape', '');
  chrome = document.createElement('div');
  chrome.id = 'battle-layout-chrome';
  chrome.innerHTML = ['upper', 'left', 'right', 'lower', 'header', 'footer', 'field', 'skill-trim', 'confirm']
    .map(part => part === 'header' ? '<div id="battle-topbar" class="layout-header"></div>'
      : `<div class="layout-${part}" aria-hidden="true"></div>`).join('');
  if (battle.hasAttribute('data-pause-available')) {
    const pause = document.createElement('button');
    pause.type = 'button';
    pause.className = 'quest-battle-pause-button';
    pause.textContent = 'PAUSE';
    pause.lang = 'en';
    pause.disabled = true;
    chrome.querySelector('#battle-topbar').append(pause);
  }
  battle.append(chrome);
  const skills = battle.querySelector('#quest-battle-skills');
  if (skills) {
    skillObserver = new MutationObserver(syncSkillOrigins);
    skillObserver.observe(skills, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
  }
  window.dispatchEvent(new Event('resize'));
  updateLayout();
}

function syncBattleLayout() {
  const scene = document.getElementById('quest-map-battle');
  const next = scene?.querySelector('#quest-battle-player-hand') &&
    !scene.hasAttribute('data-battle-layout-pending') && !scene.hasAttribute('data-result-presentation') ? scene : null;
  const presentation = !!scene && !next;
  const presentationChanged = root.hasAttribute('data-battle-presentation') !== presentation;
  root.toggleAttribute('data-battle-presentation', presentation);
  if (next !== battle) mount(next);
  else if (presentationChanged) window.dispatchEvent(new Event('resize'));
}

// Switch the HUD layout atomically. The scenery has its own centred anchor, independent of the arena.
export function transitionBattleLayout(scene, gameplay, signal) {
  if (signal.aborted) return;
  if (gameplay) delete scene.dataset.battleLayoutPending;
  else scene.dataset.resultPresentation = '';
  syncBattleLayout();
}

new MutationObserver(syncBattleLayout).observe(document.getElementById('stage'), {
  subtree: true, childList: true, attributes: true, attributeFilter: ['data-battle-layout-pending', 'data-result-presentation'],
});
window.addEventListener('resize', () => {
  if (!battle || layoutFrame) return;
  layoutFrame = requestAnimationFrame(() => {
    layoutFrame = undefined;
    updateLayout();
  });
});
