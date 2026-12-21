import { layout } from './configs.js';

// Opt-in with ?battleLayout=02: the landscape phone battle with the hand dock and the chat column.
const enabled = new URLSearchParams(location.search).get('battleLayout') === layout.id;
const root = document.documentElement;
let page = 0;
let chatOpen = false;
let battle;
let toolbar;
let stageObserver;
let chrome;
const avatarBounds = new WeakMap();

function active() {
  return enabled && root.hasAttribute('data-battle-landscape') && root.hasAttribute('data-battle-layout');
}

function frameFactor() {
  return (parseFloat(root.style.getPropertyValue('--frame-width')) || 1360) / 1360;
}

function arenaPosition() {
  return { x: (layout.arena.x + 380) * frameFactor() - 380, y: layout.arena.y };
}

// The hand dock in stage coordinates: anchored at the character card's edge, running to the OK column.
function handRect() {
  if (!active()) return null;
  const { x, y } = arenaPosition();
  const { hand } = layout;
  return { left: hand.x - x, right: (hand.x + hand.width) * frameFactor() - x, top: hand.y - y, height: hand.height, scale: hand.scale };
}

export function battleLayoutPreviewEnabled() { return enabled; }
export function previewHandRect() { return handRect(); }

// An integer number of complete slots at every frame width, their scale fitted to the dock (the OK column never takes
// a partial slot): one row up to 12 cards, then two. The dock always shows the hand's slots, so it lays out for the
// larger of the cards and the slots; past its capacity the toolbar pages the hand.
function geometry(count) {
  const rect = handRect();
  if (!rect) return null;
  count = Math.max(count, Number(battle?.querySelector('.quest-battle-hand-plate')?.dataset.slots) || 0);
  const gap = 6;
  const room = rect.right - rect.left - 12;
  const rows = count > 12 ? 2 : 1;
  const maximumScale = Math.min(rect.scale, (rect.height - 12 - (rows - 1) * gap) / (86 * rows));
  const normalColumns = Math.ceil((room + gap) / (56 * maximumScale + gap));
  const columns = rows === 1 ? Math.max(normalColumns, Math.min(count, 12)) : normalColumns;
  const scale = (room - (columns - 1) * gap) / (columns * 56);
  const capacity = columns * rows;
  return { ...rect, scale, gap, columns, rows, capacity, count, pages: Math.max(1, Math.ceil(count / capacity)) };
}

export function previewHandPosition(index, count) {
  const fit = geometry(count);
  if (!fit) return null;
  const { left, top, height, scale, gap, columns, rows, capacity } = fit;
  const local = index % capacity;
  const pageCount = Math.min(capacity, Math.max(1, fit.count - Math.floor(index / capacity) * capacity));
  // A partly filled two-row hand is divided evenly between the rows, from the left.
  const rowColumns = rows > 1 ? Math.min(columns, Math.ceil(pageCount / rows)) : columns;
  const row = Math.floor(local / rowColumns);
  const rowCount = Math.ceil(pageCount / rowColumns);
  const blockHeight = rowCount * 86 * scale + (rowCount - 1) * gap;
  return {
    x: Math.round(left + 6 + scale * 28 + (local % rowColumns) * (56 * scale + gap)),
    y: Math.round(top + (height - blockHeight) / 2 + scale * 43 + row * (86 * scale + gap)),
    scale,
  };
}

export function previewHandHidden(index, count) {
  const fit = geometry(count);
  return fit ? Math.floor(index / fit.capacity) !== Math.min(page, fit.pages - 1) : false;
}

// The playable table is the strip between the timer and HP gauges. Keep the
// HP labels outside it, with equal insets at both sides of the battlefield.
function previewTableRect(table) {
  if (!active() || !layout[table]) return null;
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

export function previewPlayerTableRect() {
  return previewTableRect('playerTable');
}

export function previewOpponentTableRect() {
  return previewTableRect('opponentTable');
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

export function previewPlayerTablePosition(index, count) {
  const rect = previewPlayerTableRect();
  return rect ? fitTablePosition(rect, index, count) : null;
}

export function previewOpponentTablePosition(index, count, covered = false) {
  const rect = previewOpponentTableRect();
  if (!rect) return null;
  const room = rect.right - rect.left - 8;
  // The hidden table always keeps the original single, overlapping row.
  // Compress only its spacing if an unusually large drop would clip.
  if (covered) {
    const spacing = Math.min(20, Math.max(0, (room - 56) / Math.max(1, count - 1)));
    return spacing < 20 ? { x: 380 + ((count - 1) / 2 - index) * spacing, y: 127, scale: 1 } : null;
  }
  // Keep the authored small, revealed row. Larger hands spread out at
  // reveal time using the available opponent table, in the original order.
  return 56 + (count - 1) * 60 <= room ? null : fitTablePosition(rect, index, count, -1);
}

function updateToolbar() {
  if (!battle || !toolbar) return;
  const hand = battle.querySelector('#quest-battle-player-hand');
  const count = Number(hand?.dataset.count ?? hand?.children.length ?? 0);
  const fit = geometry(count);
  page = Math.min(page, (fit?.pages ?? 1) - 1);
  toolbar.querySelector('[data-count]').textContent = `${page + 1}/${fit?.pages ?? 1}・${count} 張`;
  toolbar.querySelector('[data-page="-1"]').disabled = page === 0;
  toolbar.querySelector('[data-page="1"]').disabled = page >= (fit?.pages ?? 1) - 1;
  toolbar.querySelector('[data-chat]').textContent = chatOpen ? '收合紀錄' : '紀錄';
  toolbar.querySelector('[data-ui]').textContent = root.hasAttribute('data-preview-toolbar-hidden') ? '版型' : '隱藏';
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

function applyLayout() {
  if (!active()) return;
  const arena = arenaPosition();
  const factor = frameFactor();
  const property = (key, value) => root.style.setProperty('--layout-' + key, value + 'px');
  const position = (key, point) => {
    property(key + '-x', point.x * factor - arena.x);
    property(key + '-y', point.y - arena.y);
  };
  property('arena-x', arena.x);
  property('arena-y', arena.y);
  property('field-left', layout.field[0] * factor - arena.x);
  property('field-right', layout.field[1] * factor - arena.x);
  position('character', layout.character);
  position('avatar', layout.avatar);
  property('reserve-y', layout.reserve.y - arena.y);
  // The native character card is 168px wide. Keep the dock and skill row flush with that edge at every frame width.
  property('reserve-x', 168 - arena.x);
  property('skill-shift', 168 - arena.x - 84);
  // Four original 148px slots fit between the deck and the opponent/turn information.
  property('foe-skill-shift', 120 + (990 * factor - 988) / 2 - arena.x);
  const playerTable = previewPlayerTableRect();
  property('touch-x', (playerTable.left + playerTable.right) / 2);
  property('touch-y', playerTable.top + playerTable.height / 2);
  // The original OK plate and button centre is 28.5px from the button origin.
  // Use the whole confirmation column, from the hand's right edge to the frame.
  const hand = handRect();
  const { log } = layout;
  property('done-x', (hand.right + 1360 * factor - arena.x) / 2 - 28.5);
  property('done-y', (log.y + log.height - arena.y + hand.top + hand.height) / 2 - 28.5);
  for (const key of ['left', 'right', 'top', 'height']) property(`hand-${key}`, hand[key]);
  const logLeft = log.x * factor;
  root.style.setProperty('--chat-left', `${logLeft - arena.x}px`);
  root.style.setProperty('--chat-top', `${log.y - arena.y}px`);
  root.style.setProperty('--chat-width', `${(log.x + log.width) * factor - logLeft}px`);
  root.style.setProperty('--chat-height', `${log.height}px`);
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

function changed(resize = false) {
  if (!battle) return;
  root.dataset.battleLayout = layout.id;
  root.toggleAttribute('data-battle-chat-open', chatOpen);
  if (resize) window.dispatchEvent(new Event('resize'));
  applyLayout();
  window.dispatchEvent(new Event('fluid2handlayoutchange'));
  updateToolbar();
}

function mount(next) {
  stageObserver?.disconnect();
  toolbar?.remove();
  chrome?.remove();
  battle = next;
  page = 0;
  chatOpen = true;
  if (!battle) {
    delete root.dataset.battleLayout;
    root.removeAttribute('data-battle-landscape');
    root.removeAttribute('data-battle-chat-open');
    root.removeAttribute('data-preview-toolbar-hidden');
    for (const key of ['--chat-left', '--chat-top', '--chat-width', '--chat-height', '--chat-bar']) root.style.removeProperty(key);
    window.dispatchEvent(new Event('resize'));
    return;
  }
  chrome = document.createElement('div');
  chrome.id = 'battle-layout-chrome';
  chrome.setAttribute('aria-hidden', 'true');
  chrome.innerHTML = ['upper', 'left', 'right', 'lower', 'header', 'footer', 'field', 'confirm'].map(part => `<div class="layout-${part}"></div>`).join('');
  battle.append(chrome);
  toolbar = document.createElement('div');
  toolbar.id = 'battle-layout-toolbar';
  toolbar.setAttribute('aria-label', '戰鬥版型工具列');
  toolbar.innerHTML = '<button type="button" data-page="-1" aria-label="上一頁手牌">‹</button><span data-count></span><button type="button" data-page="1" aria-label="下一頁手牌">›</button><button type="button" data-chat>紀錄</button><button type="button" data-ui aria-label="切換工具列">隱藏</button>';
  document.body.append(toolbar);
  toolbar.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if ('ui' in button.dataset) {
      root.toggleAttribute('data-preview-toolbar-hidden');
      changed(true);
      return;
    }
    if (button.dataset.page) page += Number(button.dataset.page);
    else if ('chat' in button.dataset) chatOpen = !chatOpen;
    changed();
  });
  stageObserver = new MutationObserver(updateToolbar);
  stageObserver.observe(battle.querySelector('#quest-battle-player-hand'), { childList: true, attributes: true, attributeFilter: ['data-count'] });
  changed(true);
}

if (enabled) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/fluid2/battle-layout-preview/preview.css';
  document.head.append(link);
  new MutationObserver(() => {
    const next = document.querySelector('#quest-map-battle:not([data-phase="opening"]):not([data-phase="terminal"]):has(#quest-battle-player-hand)');
    if (next !== battle) mount(next);
  }).observe(document.getElementById('stage'), { subtree: true, childList: true, attributes: true, attributeFilter: ['data-phase'] });
  window.addEventListener('resize', () => {
    if (battle) requestAnimationFrame(() => changed());
  });
}
