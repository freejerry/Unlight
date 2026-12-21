import { layouts } from './configs.js';

const query = new URLSearchParams(location.search);
const aliases = { a: '01', b: '08', c: '04' };
const requested = aliases[query.get('battleLayout')] ?? query.get('battleLayout');
let layout = layouts.find(option => option.id === requested);
const enabled = Boolean(layout);
const root = document.documentElement;
let page = 0;
let expanded = false;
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

function rects() {
  if (!active()) return null;
  const { x, y } = arenaPosition();
  const factor = frameFactor();
  return (expanded && layout.expandedHand ? layout.expandedHand : layout.hand).map(rect => ({
    left: (layout.id === '02' ? rect.x : rect.x * factor) - x, right: (rect.x + rect.width) * factor - x, top: rect.y - y, height: rect.height, scale: rect.scale,
  }));
}

export function battleLayoutPreviewEnabled() { return enabled; }
export function previewHandRects() { return rects(); }
export function previewHandRect() { return rects()?.[0] ?? null; }

function geometry(count) {
  const areas = rects();
  if (!areas) return null;
  if (layout.id === '02') {
    count = Math.max(count, Number(battle?.querySelector('.quest-battle-hand-plate')?.dataset.slots) || 0);
  }
  const gap = layout.id === '02' ? 6 : 8;
  const zones = areas.map(rect => {
    if (layout.id === '02') {
      // Choose an integer number of complete slots at every frame width and then
      // fit their scale to the tray. The OK column never consumes a partial slot.
      const room = rect.right - rect.left - 12;
      const rows = count > 12 ? 2 : 1;
      const maximumScale = Math.min(rect.scale, (rect.height - 12 - (rows - 1) * gap) / (86 * rows));
      const normalColumns = Math.ceil((room + gap) / (56 * maximumScale + gap));
      const columns = rows === 1 ? Math.max(normalColumns, Math.min(count, 12)) : normalColumns;
      const scale = (room - (columns - 1) * gap) / (columns * 56);
      return { ...rect, scale, gap, columns, rows, capacity: columns * rows };
    }
    const scale = Math.min(rect.scale, (rect.height - 12) / 86, (rect.right - rect.left - 12) / 56);
    const columns = Math.max(1, Math.floor((rect.right - rect.left - 12 + gap) / (56 * scale + gap)));
    const rows = Math.max(1, Math.floor((rect.height - 12 + gap) / (86 * scale + gap)));
    return { ...rect, scale, gap, columns, rows, capacity: columns * rows };
  });
  const capacity = zones.reduce((sum, zone) => sum + zone.capacity, 0);
  return { zones, capacity, count, pages: Math.max(1, Math.ceil(count / capacity)) };
}

function distribute(zones, count) {
  const counts = zones.map(() => 0);
  for (let i = 0; i < count; i += 1) {
    const target = zones.reduce((best, zone, index) => {
      if (counts[index] >= zone.capacity) return best;
      return best === -1 || counts[index] / zone.capacity < counts[best] / zones[best].capacity ? index : best;
    }, -1);
    if (target !== -1) counts[target] += 1;
  }
  return counts;
}

export function previewHandPosition(index, count) {
  const fit = geometry(count);
  if (!fit) return null;
  let local = index % fit.capacity;
  const pageCount = Math.min(fit.capacity, Math.max(1, fit.count - Math.floor(index / fit.capacity) * fit.capacity));
  const counts = distribute(fit.zones, pageCount);
  let zoneIndex = 0;
  while (zoneIndex < counts.length - 1 && local >= counts[zoneIndex]) {
    local -= counts[zoneIndex++];
  }
  const { left, right, top, height, scale, gap, columns, rows } = fit.zones[zoneIndex];
  // Divide a partially filled two-row hand evenly, retaining the left alignment
  // and full-width slot grid for a complete hand.
  const rowColumns = layout.id === '02' && rows > 1
    ? Math.min(columns, Math.ceil(counts[zoneIndex] / rows)) : columns;
  const row = Math.floor(local / rowColumns);
  const rowCount = Math.ceil(counts[zoneIndex] / rowColumns);
  const columnCount = Math.min(rowColumns, counts[zoneIndex] - row * rowColumns);
  const width = columnCount * 56 * scale + (columnCount - 1) * gap;
  const blockHeight = rowCount * 86 * scale + (rowCount - 1) * gap;
  return {
    x: Math.round(left + (layout.id === '02' ? 6 : (right - left - width) / 2) + scale * 28 + (local % rowColumns) * (56 * scale + gap)),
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
  toolbar.querySelector('[data-expand]').hidden = !layout.expandedHand;
  toolbar.querySelector('[data-expand]').textContent = expanded ? '收合' : '展開';
  toolbar.querySelector('[data-chat]').textContent = chatOpen ? '收合紀錄' : '紀錄';
  toolbar.querySelector('[data-name]').textContent = layout.name;
  toolbar.querySelector('[data-ui]').textContent = root.hasAttribute('data-preview-toolbar-hidden') ? '版型' : '隱藏';
  for (const button of toolbar.querySelectorAll('[data-variant]')) button.setAttribute('aria-pressed', String(button.dataset.variant === layout.id));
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
  const { character, avatar, moves, done, reserve, touch } = layout;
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
  position('character', character);
  position('avatar', avatar);
  position('reserve', reserve);
  if (layout.id === '02') {
    // The native character card is 168px wide. Keep the dock and skill row flush with that edge at every frame width.
    property('reserve-x', 168 - arena.x);
    property('skill-shift', 168 - arena.x - 84);
    // Four original 148px slots fit between the deck and the opponent/turn information.
    property('foe-skill-shift', 120 + (990 * factor - 988) / 2 - arena.x);
  }
  const playerTable = previewPlayerTableRect();
  if (playerTable) {
    property('touch-x', (playerTable.left + playerTable.right) / 2);
    property('touch-y', playerTable.top + playerTable.height / 2);
  } else {
    position('touch', touch);
  }
  moves?.forEach((point, index) => position('move-' + ['back', 'stay', 'change', 'forward'][index], point));
  const areas = rects();
  if (layout.id === '02') {
    // The original OK plate and button centre is 28.5px from the button origin.
    // Use the whole confirmation column, from the hand's right edge to the frame.
    const hand = areas[0];
    property('done-x', (hand.right + 1360 * factor - arena.x) / 2 - 28.5);
    property('done-y', (layout.log.y + layout.log.height - arena.y + hand.top + hand.height) / 2 - 28.5);
  } else {
    position('done', done);
  }
  for (let index = 0; index < areas.length; index += 1) {
    const area = areas[index];
    for (const key of ['left', 'right', 'top', 'height']) property(`hand-${index}-${key}`, area[key]);
  }
  root.toggleAttribute('data-battle-dual-hand', areas.length > 1);
  root.toggleAttribute('data-battle-reserve-stack', Boolean(layout.reserveStack));
  root.toggleAttribute('data-battle-foe-stack', Boolean(layout.foe));
  if (layout.foe) position('foe', layout.foe);
  // Keep the game's existing chat area available as a popover, in the same location in all layouts.
  const log = layout.log ?? { x: 8, y: 470, width: 400, height: 145 };
  const logLeft = log.x * factor;
  root.style.setProperty('--chat-left', `${logLeft - arena.x}px`);
  root.style.setProperty('--chat-top', `${log.y - arena.y}px`);
  root.style.setProperty('--chat-width', `${(log.x + log.width) * factor - logLeft}px`);
  root.style.setProperty('--chat-height', `${log.height}px`);
  const barHeight = 36;
  root.style.setProperty('--chat-bar', `${barHeight}px`);
  if (layout.id === '02') {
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
}

function changed(resize = false) {
  if (!battle) return;
  root.dataset.battleLayout = layout.id;
  root.toggleAttribute('data-battle-hand-expanded', expanded);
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
  expanded = false;
  chatOpen = Boolean(layout.log);
  if (!battle) {
    delete root.dataset.battleLayout;
    root.removeAttribute('data-battle-landscape');
    root.removeAttribute('data-battle-hand-expanded');
    root.removeAttribute('data-battle-chat-open');
    root.removeAttribute('data-battle-dual-hand');
    root.removeAttribute('data-battle-reserve-stack');
    root.removeAttribute('data-battle-foe-stack');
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
  toolbar.setAttribute('aria-label', '手機橫向戰鬥版型');
  toolbar.innerHTML = `<span data-name></span>${layouts.map(option => `<button type="button" data-variant="${option.id}" title="${option.name}" aria-label="${option.id} ${option.name}">${option.id}</button>`).join('')}<button type="button" data-page="-1" aria-label="上一頁手牌">‹</button><span data-count></span><button type="button" data-page="1" aria-label="下一頁手牌">›</button><button type="button" data-expand>展開</button><button type="button" data-chat>紀錄</button><button type="button" data-ui aria-label="切換版型列">隱藏</button>`;
  document.body.append(toolbar);
  toolbar.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if ('ui' in button.dataset) {
      root.toggleAttribute('data-preview-toolbar-hidden');
      changed(true);
      return;
    }
    if (button.dataset.variant) {
      layout = layouts.find(option => option.id === button.dataset.variant);
      expanded = false; chatOpen = Boolean(layout.log); page = 0;
      query.set('battleLayout', layout.id);
      history.replaceState(null, '', '?' + query);
    } else if (button.dataset.page) page += Number(button.dataset.page);
    else if ('expand' in button.dataset) { expanded = !expanded; page = 0; }
    else if ('chat' in button.dataset) { chatOpen = !chatOpen; }
    changed();
  });
  stageObserver = new MutationObserver(records => {
    if (expanded && records.some(record => record.attributeName === 'data-phase')) {
      expanded = false; page = 0; changed();
    }
    updateToolbar();
  });
  stageObserver.observe(battle, { attributes: true, attributeFilter: ['data-phase'] });
  stageObserver.observe(battle.querySelector('#quest-battle-player-hand'), { childList: true, attributes: true, attributeFilter: ['data-count'] });
  battle.addEventListener('click', event => {
    if (expanded && event.target.closest('[data-move-command="done"],[data-combat-command="done"]')) {
      expanded = false; page = 0; changed();
    }
  }, { capture: true });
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
