import { stageRect, viewportPoint, viewportRect } from './stage-zoom.js';
import { playBackClick, playQuestBattleEffect } from './bgm.js';
import { mountFlexSelectList } from './flex-select-list.js';
import { attachFlexComponentToolTips } from './flex-tooltip.js';
import { getPreferences } from './preferences.js';
import { loadDeckWeaponIcon } from './lobby-deck-slot-card.js';
import { flashNumericSort } from '/quest-data.js';
import { getSynthesisPassiveId, SYNTHESIS_LEVEL_EXPERIENCE as expThresholds } from '/session.js';
import {
  checkCombineCardSet, combineInventoryIds, COMBINE_SET_MESSAGES, COMBINE_USE_MAX_NUM, flashWeaponCard,
  invalidCombineMaterials, materialQuantityLimit, SET_ERR_SAME_CHARA,
} from './lobby-deck-combine-rules.js';
import { focusForKeyboard } from './input-focus.js';
import { artUrl } from './hd-art.js';
import { currentLanguage, t, translateText } from './i18n.js';

const artBase = new URL('./lobby-deck-combine-art/', import.meta.url);
const cardsPerPage = 6;
const pageSize = 2 * cardsPerPage;
const binderCardScale = .45;
// Charactor.ID(id).name for the two character-fixed Crests (Const.CMB_CHARA_CREST_MATERIAL_SET).
const crestCharacterNames = Object.freeze({ 35: '沃蘭德', 38: '伊芙琳' });
const dedicatedBonus = 5; // WeaponCard.RESTRICTION_SET_ADD_PARAM
const sortChoices = [['id', 'ID'], ['cardCost', 'COST'], ['name', '名字']];
const emptyAttributes = Object.freeze({ level: 1, exp: 0, baseMax: 0, addMax: 0, passiveSlots: 0, base: [0, 0, 0, 0], add: [0, 0, 0, 0] });
let artworkRequest;

export function loadDeckCombineArt(signal) {
  artworkRequest ??= fetch(new URL('index.json', artBase), {
    redirect: 'error', signal: AbortSignal.timeout(5000),
  }).then(response => {
    if (!response.ok) throw new Error('Weapon synthesis artwork unavailable');
    return response.json();
  }).catch(error => {
    artworkRequest = undefined;
    throw error;
  });
  return artworkRequest.then(artwork => {
    signal?.throwIfAborted();
    return artwork;
  });
}

function node(parent, tag, suffix, className) {
  const element = parent.ownerDocument.createElement(tag);
  if (suffix) element.id = `lobby-deck-combine-${suffix}`;
  if (className) element.className = className;
  parent.append(element);
  return element;
}

function place(element, x, y, width, height) {
  Object.assign(element.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  return element;
}

function layerURL(layer) {
  return new URL(layer.url ?? layer.file, artBase).href;
}

function picture(parent, layer, className) {
  const image = node(parent, 'img', null, className);
  image.alt = '';
  image.draggable = false;
  image.src = artUrl(layerURL(layer));
  return image;
}

function draw(parent, layer, relativeX = 0, relativeY = 0) {
  if (!layer) return undefined;
  return place(picture(parent, layer, 'lobby-deck-art'),
    layer.x + relativeX, layer.y + relativeY, layer.width, layer.height);
}

function control(parent, name, label, artwork, offsetX = 0, offsetY = 0) {
  const [x, y, width, height] = artwork.hit ?? [artwork.up.x, artwork.up.y, artwork.up.width, artwork.up.height];
  const button = place(node(parent, 'button', name, 'lobby-deck-art-button lobby-deck-combine-button'),
    x - offsetX, y - offsetY, width, height);
  button.type = 'button';
  button.setAttribute('aria-label', label);
  for (const state of ['up', 'over', 'down']) {
    const image = draw(button, artwork[state], -x, -y);
    if (image) image.dataset.skin = state;
  }
  return button;
}

function label(parent, value, x, y, width, height, className) {
  const text = place(node(parent, 'span', null, `lobby-deck-combine-label ${className}`), x, y, width, height);
  text.textContent = String(value);
  return text;
}

function resultText(parent, tag, text, className) {
  const element = node(parent, tag, null, className);
  element.textContent = String(text);
  return element;
}

function expPosition(exp) {
  const next = expThresholds.findIndex(value => value > exp);
  if (next === -1) return { level: expThresholds.length, next: 0, progress: 1 };
  return {
    level: next,
    next: expThresholds[next] - exp,
    progress: (exp - expThresholds[next - 1]) / (expThresholds[next] - expThresholds[next - 1]),
  };
}

function gauge(parent, progress, bounds) {
  const root = node(parent, 'span', null, 'lobby-deck-combine-gauge');
  if (bounds) place(root, ...bounds);
  const fill = node(root, 'span');
  const paint = value => fill.style.setProperty('--synthesis-progress', String(value > 0 ? Math.max(.005, value) : 0));
  paint(progress);
  return paint;
}

function weaponName(row) {
  return row.card?.name || String(row.cardId);
}

function weaponRestriction(row) {
  return row.combinedData?.restriction ?? row.card?.restriction ?? '';
}

function weaponRestrictionLabel(row, characterNames) {
  const restriction = weaponRestriction(row);
  if (!restriction) return '';
  const names = restriction === 'regiment' ? ['連隊'] : restriction.split('|')
    .map(id => characterNames?.[Number(id) - 1]?.replace(/\s*\(.+\)$/, '')).filter(Boolean);
  const name = [...new Set(names)].join(',') || row.card?.restrictionLabel || '';
  return `${translateText(name)}${t('專用武器')}`;
}

function weaponAddLimit(row) {
  if (!row.combinedData) return 0;
  return row.combinedData.level + (weaponRestriction(row) ? dedicatedBonus : 0);
}

function weaponPassiveSlots(row) {
  const slots = (row.card?.passiveIds ?? []).map(id => ({ id, kind: 'innate' }));
  const data = row.combinedData;
  let occupied = 0;
  for (let slot = 0; slot < (data?.passiveSlots ?? 0); slot++) {
    const count = data.counts?.[slot];
    const pass = count > 0 ? data.passivePasses?.[occupied++] : undefined;
    // The snapshot compacts occupied pass indexes, while the counters retain their physical slots.
    const id = getSynthesisPassiveId(pass);
    slots.push({ id, kind: 'added', pass, count, maxCount: data.maxCounts?.[slot] });
  }
  return slots.slice(0, 3);
}

async function readWeaponPassives(ids, signal) {
  const query = new URLSearchParams({ ids: ids.join(',') });
  const response = await fetch(`/api/quest-passive-catalog?${query}`, { redirect: 'error', signal });
  if (!response.ok) return [];
  const { passives } = await response.json();
  return Array.isArray(passives) ? passives : [];
}

function setIdentity(element, row, quantity = 1) {
  element.dataset.cardId = String(row.cardId);
  element.dataset.inventoryId = String(row.inventoryId);
  element.dataset.quantity = String(quantity);
  if (row.combinedData) {
    element.dataset.level = String(row.combinedData.level);
    element.dataset.exp = String(row.combinedData.exp);
  }
}

async function drawWeaponFace(parent, row, { signal, manifest, scale = 1 } = {}) {
  const data = row.combinedData;
  const fallback = node(parent, 'span', null, 'lobby-deck-card-fallback');
  fallback.textContent = weaponName(row);
  try {
    const artwork = manifest ?? await loadDeckCombineArt(signal);
    if (signal?.aborted || !parent.isConnected) return false;
    const frame = data ? artwork.card.frames[String(data.baseMax)] : artwork.card.normalFrame;
    if (!frame) return false;
    const icon = artwork.card.icons[row.card?.image] ?? await loadDeckWeaponIcon(row.card?.image, signal);
    if (!icon || signal?.aborted || !parent.isConnected) return false;
    const face = node(parent, 'span', null, 'lobby-deck-combine-face');
    face.setAttribute('aria-hidden', 'true');
    face.hidden = true;
    face.style.setProperty('--synthesis-card-scale', String(scale));
    const images = [draw(face, frame)];
    if (icon.file) images.push(draw(face, icon, 83, 100));
    label(face, weaponName(row), data ? 10 : 0, 5, 164, 50, 'lobby-deck-combine-face-name');
    if (data) {
      label(face, data.level, 17, 17, 25, 20, 'lobby-deck-combine-face-level');
      gauge(face, expPosition(data.exp).progress, [42, 27, 121, 1]);
      const passiveIcons = artwork.card.passiveIcons;
      for (const [index, passive] of weaponPassiveSlots(row).entries()) {
        if (!passive.id) continue;
        const added = passive.kind === 'added';
        // WeaponCard.setCombineWeaponParam drops live pass 0 (frame 1); setCombineWeaponParamByteData keeps it (frame 2).
        const liveZeroPass = passive.pass === 0 && Array.isArray(data.passiveIds);
        const passiveIcon = added && !liveZeroPass ? passiveIcons?.added?.[passive.pass] : passiveIcons?.innate;
        const badge = draw(face, passiveIcon, 4 + index * 48, 152);
        if (!badge) continue;
        Object.assign(badge.dataset, { weaponPassive: String(passive.id), passiveKind: passive.kind });
        images.push(badge);
        if (!added) continue;
        badge.dataset.weaponPassivePass = String(passive.pass);
        label(face, `${passive.count}/${passive.maxCount}`, 22 + index * 48, 158, 50, 20,
          'lobby-deck-combine-face-passive-count').dataset.weaponPassiveCountFor = String(passive.id);
      }
      for (const [index, x] of [10, 80, 43, 115].entries()) {
        label(face, data.base[index], x, 185, 50, 28, 'lobby-deck-combine-face-attr');
        label(face, data.add[index], x, 212, 50, 28, 'lobby-deck-combine-face-attr');
      }
    } else {
      const caption = row.card?.caption ?? '';
      label(face, caption, 15, 180, 144, 60, 'lobby-deck-combine-face-caption');
    }
    try {
      await Promise.all(images.map(image => image.decode()));
    } catch {
      face.remove();
      return false;
    }
    if (signal?.aborted || !parent.isConnected) {
      face.remove();
      return false;
    }
    fallback.hidden = true;
    face.hidden = false;
    return true;
  } catch {
    return false;
  }
}

export function paintCombinedDeckWeapon(parent, row, options) {
  if (row.combined && row.combinedData) return drawWeaponFace(parent, row, options);
  return Promise.resolve(false);
}

export function paintSynthesisMaterialWeapon(parent, row, options) {
  if (row.combined === false) return drawWeaponFace(parent, row, options);
  return Promise.resolve(false);
}

function ownWeaponRows(session) {
  return (session.initialData?.slotInventory ?? []).filter(row => row.kind === 0);
}

function isInBinder(row) {
  return row.deckIndex === 0;
}

function groupKey(row) {
  return row.combined !== false ? `physical:${row.inventoryId}` : `master:${row.cardId}`;
}

export function mountLobbyDeckCombine(view, {
  source, session, manifest, signal: route, readWeapon, loadWeapon, paintWeapon, characterNames,
  onBackLock, onVerified, onConfirm, onMessage, onClose, onBinderReturn,
}) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const win = view.ownerDocument.defaultView;
  const reducedMotion = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const language = currentLanguage();
  const ownedPrefix = { en: 'Own * ', ja: '所持数×' }[language] ?? '所持數x';
  const [setBaseLabel, addMaterialLabel] = {
    en: ['Set as base weapon', 'Add as material'],
    ja: ['ベース武器にする', '素材に追加する'],
  }[language] ?? ['設為基底', '加入素材'];
  const root = node(view, 'section', null);
  root.id = 'lobby-deck-combine';
  root.setAttribute('aria-label', '武器合成');
  const main = node(root, 'div', 'board');
  main.inert = true;
  const binder = node(main, 'section', 'binder');
  binder.setAttribute('aria-label', '武器卡冊');
  const book = node(binder, 'div', 'book');
  const previous = node(book, 'button', 'binder-page-previous', 'lobby-deck-page-turn');
  previous.type = 'button';
  previous.setAttribute('aria-label', '上一頁');
  const binderCards = node(book, 'div', 'binder-cards');
  const binderPages = Array.from({ length: 2 }, () => {
    const leaf = node(binderCards, 'div', null, 'lobby-deck-binder-page');
    const cards = node(leaf, 'div', null, 'lobby-deck-binder-cards');
    const number = node(leaf, 'p', null, 'lobby-deck-binder-page-number');
    number.setAttribute('aria-hidden', 'true');
    return { cards, number };
  });
  const next = node(book, 'button', 'binder-page-next', 'lobby-deck-page-turn');
  next.type = 'button';
  next.setAttribute('aria-label', '下一頁');
  const pageLabel = node(book, 'output', 'page', 'sr-only');
  pageLabel.setAttribute('aria-label', '頁碼');
  const binderControls = node(binder, 'div', 'binder-controls', 'lobby-deck-book-toolbar lobby-deck-material-heading');
  const sortLabel = node(binderControls, 'label');
  sortLabel.textContent = t('排列');
  const sort = node(sortLabel, 'select', 'sort');
  const reset = control(binderControls, 'reset', '重置', manifest.buttons.reset);
  reset.removeAttribute('style');
  const tray = node(main, 'section', 'tray');
  const trayGuide = node(tray, 'div', 'tray-guide');
  const trayHint = node(trayGuide, 'p', 'tray-hint');
  trayHint.textContent = {
    en: 'Drag weapons here to synthesize.',
    ja: '合成する武器をドラッグしてください。',
  }[language] ?? '請拖曳要進行合成的武器';
  tray.setAttribute('aria-labelledby', trayHint.id);
  node(trayGuide, 'span', null, 'lobby-deck-card-transition-arrow').setAttribute('aria-hidden', 'true');
  const traySlots = node(tray, 'div', 'materials');
  const detail = node(main, 'aside', 'detail', 'lobby-card-detail lobby-deck-combine-sidebar');
  detail.setAttribute('aria-label', '武器合成預覽');
  const detailTitle = node(detail, 'h3', null, 'sr-only');
  const portraits = node(detail, 'div', 'portraits', 'lobby-deck-combine-portraits');
  const preview = node(portraits, 'div', 'preview', 'lobby-deck-combine-portrait');
  const arrow = node(portraits, 'span', null, 'lobby-deck-card-transition-arrow');
  arrow.setAttribute('aria-hidden', 'true');
  const outcome = node(portraits, 'div', 'outcome', 'lobby-deck-combine-portrait');
  const placeholder = node(outcome, 'div', 'result-placeholder');
  placeholder.setAttribute('role', 'img');
  placeholder.setAttribute('aria-label', '合成結果尚未揭曉');
  const actions = node(detail, 'div', 'actions');
  const resultQuantity = node(actions, 'output', 'result-quantity');
  resultQuantity.setAttribute('aria-label', { en: 'Synthesis quantity', ja: '合成枚数' }[language] ?? '合成張數');
  resultQuantity.textContent = '1';
  const status = node(main, 'p', 'status', 'lobby-deck-combine-status');
  status.setAttribute('role', 'status');
  const submit = control(actions, 'submit', '合成', manifest.buttons.combine);
  submit.removeAttribute('style');
  attachFlexComponentToolTips(main, {
    stage: main,
    rules: [
      ['#lobby-deck-combine-reset', '清空基底武器和素材。'],
    ],
    enabled: () => getPreferences().toolTip, signal,
  });
  let base = source;
  let selected;
  let restoreInventoryId = source.inventoryId;
  let materials = [];
  let page = 0;
  let order = 'id';
  let drag;
  let popup;
  let animationFrame;
  let state = 'opening';
  let slotInventory = session.initialData?.slotInventory;
  const animations = new Set();
  const read = row => ({ ...row, card: readWeapon(row.cardId) ?? row.card });

  function boardButton(parent, name, text) {
    const button = node(parent, 'button', name, 'lobby-deck-workshop-button');
    button.type = 'button';
    button.textContent = text;
    return button;
  }

  function setState(next, message = '') {
    state = next;
    root.dataset.state = next;
    status.textContent = message;
    main.inert = next !== 'ready';
    onBackLock?.(['opening', 'confirming', 'pending', 'presentation', 'comparison', 'closing'].includes(next));
  }

  function waitAnimation(element, duration, from, to) {
    if (signal.aborted || reducedMotion) return Promise.resolve();
    const animation = element.animate([{ opacity: from }, { opacity: to }], {
      duration, fill: 'both', easing: 'cubic-bezier(.39,.575,.565,1)',
    });
    animations.add(animation);
    return animation.finished.catch(() => {}).finally(() => animations.delete(animation));
  }

  function dispose() {
    if (signal.aborted) return;
    lifetime.abort();
    if (animationFrame !== undefined) win.cancelAnimationFrame(animationFrame);
    for (const animation of animations) animation.cancel();
    cancelDrag();
    route?.removeEventListener('abort', dispose);
    root.remove();
  }

  function close() {
    if (state !== 'ready' && state !== 'uncertain') return;
    if (state === 'ready') clearTray();
    setState('closing');
    void waitAnimation(root, 200 / 1.7, 1, 0).then(() => {
      if (signal.aborted) return;
      dispose();
      onClose?.({ baseInventoryId: restoreInventoryId });
    });
  }

  function listen(element, name, callback) {
    element.addEventListener(name, callback, { signal });
  }

  function renderFace(parent, row, scale) {
    if (manifest.card.icons[row.card?.image] && (row.combined === false || row.combinedData)) {
      void drawWeaponFace(parent, row, { signal, manifest, scale });
    } else {
      paintWeapon(parent, row, { scale, signal });
    }
  }

  function makeCard(parent, row, x, y, scale, interactive = false) {
    const card = place(node(parent, interactive ? 'button' : 'div', null,
      `lobby-deck-combine-card${interactive ? ' lobby-deck-card lobby-deck-slot-card' : ''}`), x, y, 168 * scale, 240 * scale);
    setIdentity(card, row);
    if (interactive) {
      card.type = 'button';
      card.setAttribute('aria-label', weaponName(row));
    }
    renderFace(card, row, scale);
    return card;
  }

  function groupedWeapons() {
    const groups = new Map();
    let nextCombined = 50000; // Const.COMBINE_WEAPON_START_ID.
    const rows = ownWeaponRows(session).map(row => ({ row, sortId: row.combined === true ? nextCombined++ : row.cardId }));
    const sorted = flashNumericSort(flashNumericSort(rows, item => item.sortId), item => item.sortId);
    for (const { row } of sorted) {
      const info = read(row);
      const key = groupKey(info);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(info);
    }
    const groupsByCard = [...groups.values()];
    if (order === 'cardCost') groupsByCard.sort(([a], [b]) => (a.card?.cardCost ?? 0) - (b.card?.cardCost ?? 0));
    if (order === 'name') groupsByCard.sort(([a], [b]) => {
      const first = a.card?.name ?? '';
      const second = b.card?.name ?? '';
      return Number(first > second) - Number(first < second);
    });
    return groupsByCard;
  }

  function paintPreview(row) {
    preview.replaceChildren();
    detailTitle.textContent = row ? weaponName(row) : '選擇武器';
    if (row) return makeCard(preview, row, 0, 0, 1);
    node(preview, 'p', null, 'lobby-card-detail-empty').textContent = '選擇武器';
  }

  function showSelected(row) {
    selected = row;
    paintPreview(row);
    for (const card of binderCards.querySelectorAll('button[data-inventory-id]')) {
      card.setAttribute('aria-pressed', String(card.dataset.inventoryId === String(row?.inventoryId)));
    }
  }

  function goToPage(next) {
    page = next;
    paintBinder();
  }

  listen(previous, 'click', () => goToPage(page - 1));
  listen(next, 'click', () => goToPage(page + 1));
  for (const [value, title] of sortChoices) {
    const option = node(sort, 'option');
    option.value = value;
    option.textContent = title;
  }
  mountFlexSelectList(sort, node(main, 'div', null, 'lobby-deck-binder-options'), {
    signal, rowHeight: 32,
    position(height) {
      const anchor = stageRect(sort);
      const bounds = stageRect(main);
      const below = anchor.bottom - bounds.top;
      return { left: anchor.left - bounds.left, top: below + height <= bounds.height ? below : anchor.top - bounds.top - height,
        width: anchor.width };
    },
  });
  listen(sort, 'change', () => {
    order = sort.value;
    goToPage(0);
  });

  function paintBinder() {
    const groups = groupedWeapons();
    const pageCount = Math.max(1, Math.ceil(groups.length / pageSize));
    page = (page + pageCount) % pageCount;
    const leafCount = Math.ceil(groups.length / cardsPerPage);
    for (const [index, leaf] of binderPages.entries()) {
      const pageIndex = 2 * page + index;
      leaf.cards.replaceChildren();
      leaf.number.textContent = pageIndex < leafCount ? `${pageIndex + 1} / ${leafCount}` : '';
      for (let slot = 0; slot < cardsPerPage; slot++) {
        const rows = groups[pageIndex * cardsPerPage + slot];
        const cell = node(leaf.cards, 'div', null, 'lobby-deck-combine-binder-cell');
        if (!rows) continue;
        const free = rows.filter(isInBinder);
        const row = free[0] ?? rows[0];
        const button = makeCard(cell, row, 0, 0, binderCardScale, true);
        button.dataset.freeCopies = String(free.length);
        button.setAttribute('aria-pressed', String(row.inventoryId === selected?.inventoryId));
        const copies = node(button, 'span', null, 'lobby-deck-card-copies');
        copies.textContent = `${free.length}/${rows.length}`;
        if (free.length) {
          if (row.inventoryId !== base?.inventoryId) button.setAttribute('aria-description', base ? addMaterialLabel : setBaseLabel);
          draggable(button, row, -1);
        } else listen(button, 'click', () => showSelected(row));
      }
    }
    pageLabel.textContent = `${page + 1} / ${pageCount}`;
    previous.disabled = next.disabled = pageCount <= 1;
  }

  function ownedCount(row) {
    // WeaponCard#num: the Binder copies of a master card, or 1 for a combined weapon's own WeaponCard.
    if (row.combined === true) return 1;
    return ownWeaponRows(session).filter(candidate => isInBinder(candidate) && groupKey(candidate) === groupKey(row)).length;
  }

  function trayEntries() {
    return base ? [{ row: read(base), quantity: 1 }, ...materials.map(group => ({ row: read(group.row), quantity: group.quantity }))] : [];
  }

  function trayCards(entries = trayEntries()) {
    return entries.map(entry => flashWeaponCard(entry.row, ownedCount(entry.row)));
  }

  function maxQuantity(row) {
    const entries = trayEntries();
    const index = materials.findIndex(group => groupKey(group.row) === groupKey(row)) + 1;
    return index > 0 ? materialQuantityLimit(entries, trayCards(entries), index) : 1;
  }

  function changeQuantity(group, increment) {
    // CombineSetClip#useNumUpdate: above the maximum it sets the maximum, otherwise CombineEditDeck#addUseNum.
    const max = maxQuantity(group.row);
    const next = increment > max ? max : group.quantity + increment;
    group.quantity = Math.max(1, Math.min(next, ownedCount(group.row), COMBINE_USE_MAX_NUM));
  }

  function verifiedSelection() {
    if (!base || !materials.length) return;
    const stock = ownWeaponRows(session);
    const current = selected => stock.find(row =>
      row.inventoryId === selected.inventoryId && row.cardId === selected.cardId && isInBinder(row));
    const before = current(base);
    if (!before || materials.some(group => !current(group.row))) return;
    const binderRows = stock.filter(row => isInBinder(row));
    const inventoryIds = combineInventoryIds([{ row: before, quantity: 1 }, ...materials], binderRows);
    return { before: { ...before, card: readWeapon(before.cardId) ?? base.card }, inventoryIds };
  }

  function paintTray() {
    traySlots.replaceChildren();
    const slots = [base && { row: base, quantity: 1 }, ...materials];
    for (let index = 0; index < 5; index++) {
      const group = slots[index];
      const cell = node(traySlots, 'div', null, 'lobby-deck-combine-material');
      cell.dataset.kind = index ? 'material' : 'base';
      const face = node(cell, 'div', null, 'lobby-deck-combine-material-face');
      const card = group ? makeCard(face, group.row, 0, 0, .5, true) : face;
      card.dataset.combineSlot = String(index);
      if (!group) continue;
      const { row, quantity } = group;
      card.dataset.quantity = String(quantity);
      draggable(card, row, index);
      const owned = ownedCount(row);
      const used = node(cell, 'span', null, 'lobby-deck-combine-material-used');
      used.textContent = String(quantity);
      used.setAttribute('aria-hidden', 'true');
      const count = node(cell, 'output', null, 'lobby-deck-combine-material-count');
      count.textContent = ownedPrefix + owned;
      count.setAttribute('aria-label', `使用 ${quantity}，持有 ${owned}`);
      if (!index) continue;
      const max = maxQuantity(row);
      const adjust = node(cell, 'div', null, 'lobby-deck-combine-material-quantity');
      for (const [action, increment, visible] of [
        ['increase', 1, quantity < max], ['decrease', -1, quantity > 1],
        ['increaseTen', 10, quantity < max], ['decreaseTen', -10, quantity > 1],
      ]) {
        if (!visible) continue;
        const button = boardButton(adjust, `quantity-${index}-${action}`, `${increment > 0 ? '+' : ''}${increment}`);
        button.dataset.adjust = action;
        button.setAttribute('aria-label', `${increment > 0 ? '增加' : '減少'}${Math.abs(increment)}張素材`);
        listen(button, 'click', () => {
          if (state !== 'ready') return;
          changeQuantity(group, increment);
          paintBoard();
          focusForKeyboard(root.querySelector(`#${button.id}`) ?? root.querySelector(`[data-combine-slot="${index}"]`));
        });
      }
    }
    const canCombine = Boolean(base && materials.length);
    resultQuantity.hidden = !canCombine;
    submit.disabled = !canCombine || !verifiedSelection();
  }

  function paintBoard() {
    paintBinder();
    paintTray();
  }

  function showWarning(title, message, focus) {
    onMessage?.('lobby-deck-combine-material-warning', title, message, focus, signal);
    return false;
  }

  function appendMaterial(row, focus) {
    if (!row.card) return false;
    const entries = trayEntries();
    const result = checkCombineCardSet(entries, trayCards(entries), read(row), ownedCount(row));
    if (result.code) {
      const { title, message } = COMBINE_SET_MESSAGES[result.code];
      const name = crestCharacterNames[result.charaId];
      // CombineEditDeck.getErrMsg falls back to SET_ERR_CANT_CHANGE without a character.
      if (result.code === SET_ERR_SAME_CHARA && !name) return showWarning(title, COMBINE_SET_MESSAGES[7].message, focus);
      return showWarning(title, message.replace('__CNAME__', name ?? ''), focus);
    }
    if (!base) {
      base = row;
      restoreInventoryId = row.inventoryId;
      return true;
    }
    if (result.index) {
      // CombineSetClip#binderToDeckAddHandler adds one when it stays within the maximum.
      changeQuantity(materials[result.index - 1], 1);
      return true;
    }
    materials.push({ row, quantity: 1 });
    return true;
  }

  function dropInvalidMaterials() {
    // CombineEditDeck#checkSetList after a material leaves: the rest that no longer fit return to the Binder.
    const entries = trayEntries();
    const removed = invalidCombineMaterials(entries, trayCards(entries));
    if (!removed.length) return;
    const returned = removed.map(index => materials[index - 1]);
    for (const group of returned) reportReturns([group.row]);
    materials = materials.filter(group => !returned.includes(group));
  }

  function cancelDrag() {
    if (!drag) return;
    const previous = drag;
    drag = undefined;
    previous.ghost?.remove();
    delete previous.button.dataset.dragged;
    if (previous.button.hasPointerCapture?.(previous.id)) previous.button.releasePointerCapture(previous.id);
  }

  function reportReturns(rows, stock = ownWeaponRows(session)) {
    const staged = [base, ...materials.map(group => group.row)].filter(Boolean);
    if (rows.length) onBinderReturn?.(rows, staged, stock);
  }

  function clearTray(stock) {
    // Removing the first clip recursively removes the remaining clips before returning it to Binder.
    if (!base) return;
    reportReturns([...materials.map(group => group.row).reverse(), base], stock);
    base = null;
    materials = [];
  }

  function point(event) {
    const { clientX, clientY } = viewportPoint(event, root);
    const rect = viewportRect(root);
    return [(clientX - rect.left) * root.offsetWidth / rect.width, (clientY - rect.top) * root.offsetHeight / rect.height];
  }

  function hits(event, panel) {
    const { clientX, clientY } = viewportPoint(event, root);
    const { left, right, top, bottom } = viewportRect(panel);
    return clientX >= left && clientX < right && clientY >= top && clientY < bottom;
  }

  function draggable(button, row, index) {
    button.dataset.draggableCard = 'true';
    let wasDrag = false;
    listen(button, 'click', event => {
      if (state !== 'ready' || (wasDrag && event.detail !== 0)) return;
      showSelected(row);
      // The card itself is the keyboard and assistive-technology alternative to dragging into the tray.
      if (index !== -1 || event.detail !== 0 || row.inventoryId === base?.inventoryId || !appendMaterial(row, button)) return;
      paintBoard();
      focusForKeyboard(binderCards.querySelector(`button[data-inventory-id="${row.inventoryId}"]`) ?? reset);
    });
    listen(button, 'pointerdown', event => {
      if (event.button !== 0 || state !== 'ready' || drag) return;
      const [x, y] = point(event);
      const rect = viewportRect(button);
      const { clientX, clientY } = viewportPoint(event, root);
      const rootRect = viewportRect(root);
      const scaleX = root.offsetWidth / rootRect.width;
      const scaleY = root.offsetHeight / rootRect.height;
      wasDrag = false;
      button.setPointerCapture(event.pointerId);
      drag = {
        id: event.pointerId, button, row, index, x, y,
        scale: rect.width * scaleX / 168,
        offsetX: (clientX - rect.left) * scaleX,
        offsetY: (clientY - rect.top) * scaleY,
      };
      playQuestBattleEffect('deck-card', signal);
      showSelected(row);
    });
    listen(button, 'pointermove', event => {
      if (drag?.id !== event.pointerId) return;
      const [x, y] = point(event);
      if (!drag.ghost && Math.hypot(x - drag.x, y - drag.y) > 4) {
        wasDrag = true;
        drag.ghost = makeCard(root, row, x - drag.offsetX, y - drag.offsetY, drag.scale);
        drag.ghost.classList.add('lobby-deck-combine-drag');
        button.dataset.dragged = 'true';
      }
      if (drag.ghost) place(drag.ghost, x - drag.offsetX, y - drag.offsetY, 168 * drag.scale, 240 * drag.scale);
    });
    listen(button, 'pointerup', event => {
      if (drag?.id !== event.pointerId) return;
      const current = drag;
      const trayHit = hits(event, tray);
      const binderHit = hits(event, binder);
      cancelDrag();
      if (!current.ghost || state !== 'ready') return;
      if (index === -1 && trayHit) {
        if (!appendMaterial(row, button)) return;
      }
      else if (index === 0 && binderHit) clearTray();
      else if (index > 0 && binderHit) {
        reportReturns([materials[index - 1].row]);
        materials.splice(index - 1, 1);
        dropInvalidMaterials();
      }
      else return;
      paintBoard();
    });
    listen(button, 'pointercancel', cancelDrag);
    listen(button, 'lostpointercapture', cancelDrag);
  }

  listen(reset, 'click', () => {
    if (state !== 'ready') return;
    clearTray();
    showSelected(null);
    paintBoard();
  });

  function returnToBoard(row) {
    main.append(detail);
    detail.id = 'lobby-deck-combine-detail';
    detail.setAttribute('aria-label', '武器合成預覽');
    outcome.replaceChildren(placeholder);
    placeholder.hidden = false;
    popup?.remove();
    popup = undefined;
    base = row;
    materials = [];
    showSelected(row);
    paintBoard();
    setState('ready');
    focusForKeyboard(reset);
  }

  function resultPassives(parent, before, after) {
    const slots = weaponPassiveSlots(after);
    const previous = weaponPassiveSlots(before);
    const section = node(parent, 'section', null, 'lobby-deck-combine-result-passives');
    resultText(section, 'h3', 'Passive Skill');
    if (!slots.length) {
      resultText(section, 'p', {
        en: 'No passive skills', ja: 'パッシブスキルなし',
      }[language] ?? '無被動技能', 'lobby-deck-combine-result-empty');
      return;
    }
    const list = node(section, 'ul');
    const rows = slots.map(({ id, kind }, index) => {
      const row = node(list, 'li', null, 'lobby-deck-combine-result-passive');
      Object.assign(row.dataset, { combinePassiveSlot: String(index), passiveKind: kind, passiveOccupied: String(Boolean(id)) });
      if (!id) resultText(row, 'p', {
        en: 'Empty slot', ja: '空きスロット',
      }[language] ?? '空白技能欄', 'lobby-deck-combine-result-empty');
      return row;
    });
    const ids = [...new Set(slots.map(slot => slot.id).filter(Boolean))];
    if (!ids.length) return;
    void readWeaponPassives(ids, signal).then(definitions => {
      if (signal.aborted || !parent.isConnected) return;
      for (const [index, { id, kind, count }] of slots.entries()) {
        const passive = definitions.find(definition => definition.id === id);
        if (!passive) continue;
        const row = rows[index];
        const header = node(row, 'div', null, 'lobby-deck-combine-result-passive-header');
        const nameLabel = resultText(header, 'span', passive.name, 'lobby-deck-combine-result-passive-name');
        Object.assign(nameLabel.dataset, { combinePassiveId: String(id), passiveKind: kind });
        const countLabel = resultText(header, 'span', kind === 'innate' ? '@' : count, 'lobby-deck-combine-result-passive-count');
        Object.assign(countLabel.dataset, { combinePassiveCountFor: String(id), passiveKind: kind });
        const caption = resultText(row, 'p', passive.caption.replace('|', '\n'),
          'lobby-deck-combine-result-passive-caption');
        Object.assign(caption.dataset, { combinePassiveCaptionFor: String(id), passiveKind: kind });
        if (kind === 'added') {
          const previousCount = previous.find(slot => slot.id === id && slot.kind === 'added')?.count ?? 0;
          const change = count - previousCount;
          if (change) resultText(header, 'span', Math.abs(change), 'lobby-deck-combine-result-passive-count')
            .dataset.combinePassiveDeltaFor = String(id);
          if (change > 0) picture(header, manifest.resultMarks.plus, 'lobby-deck-combine-result-mark')
            .dataset.combinePassiveGainFor = String(id);
        }
      }
    }).catch(() => {});
  }

  function resultStats(parent, before, after) {
    const old = before.combinedData ?? emptyAttributes;
    const data = after.combinedData;
    const oldAddLimit = weaponAddLimit(before);
    const newAddLimit = weaponAddLimit(after);
    const table = node(parent, 'table', null, 'lobby-deck-combine-result-stats');
    const head = table.createTHead();
    const groups = head.insertRow();
    resultText(groups, 'td', '').rowSpan = 2;
    const duel = resultText(groups, 'th', 'Duel', 'lobby-deck-combine-result-mode');
    duel.rowSpan = 2;
    duel.scope = 'col';
    const quest = resultText(groups, 'th', 'Quest&Raid', 'lobby-deck-combine-result-mode');
    quest.colSpan = 3;
    const columns = {
      en: ['Bonus', 'Max', 'Total'],
      ja: ['追加', '上限', '合計'],
    }[language] ?? ['追加', '上限', '總計'];
    const columnLabels = head.insertRow();
    for (const title of columns) resultText(columnLabels, 'th', title).scope = 'col';

    function valueWithChange(parent, value, was, className, showDelta = true) {
      const group = node(parent, 'span', null, 'lobby-deck-combine-result-value');
      const displayed = resultText(group, 'span', value, className);
      const delta = value - was;
      if (delta) {
        const change = node(group, 'span', null, 'lobby-deck-combine-result-delta');
        change.setAttribute('aria-label', delta > 0 ? `+${delta}` : String(delta));
        picture(change, manifest.resultMarks[delta > 0 ? 'up' : 'down'], 'lobby-deck-combine-result-mark');
        if (showDelta) resultText(change, 'span', Math.abs(delta), 'lobby-deck-combine-change').setAttribute('aria-hidden', 'true');
      }
      return displayed;
    }
    const body = table.createTBody();
    for (const [index, title, stat, color] of [
      [0, 'ATK S', 'near-attack', 'red'], [2, 'ATK M,L', 'far-attack', 'green'],
      [1, 'DEF S', 'near-defence', 'blue'], [3, 'DEF M,L', 'far-defence', 'blue'],
    ]) {
      const row = body.insertRow();
      const label = resultText(row, 'th', title, 'lobby-deck-combine-result-stat-name');
      label.scope = 'row';
      label.dataset.color = color;
      valueWithChange(row.insertCell(), data.base[index], old.base[index], 'lobby-deck-combine-result-number')
        .dataset.resultStat = `${stat}-base`;
      valueWithChange(row.insertCell(), data.add[index], old.add[index], 'lobby-deck-combine-result-small')
        .dataset.resultStat = `${stat}-add`;
      const cap = valueWithChange(row.insertCell(), newAddLimit, oldAddLimit, 'lobby-deck-combine-result-small');
      Object.assign(cap.dataset, { resultStat: `${stat}-cap`, previousValue: String(oldAddLimit) });
      resultText(row.insertCell(), 'span', data.base[index] + data.add[index], 'lobby-deck-combine-result-number')
        .dataset.resultStat = `${stat}-total`;
    }
    const limits = table.createTFoot().insertRow();
    resultText(limits, 'td', 'Min: -2  Max: 9');
    const baseMax = limits.insertCell();
    resultText(baseMax, 'span', 'Total Max', 'lobby-deck-combine-result-total-max');
    valueWithChange(baseMax, data.baseMax, old.baseMax, 'lobby-deck-combine-result-small', false);
    limits.insertCell().colSpan = 3;
  }

  function comparison(before, after) {
    if (signal.aborted || state !== 'presentation') return;
    playBackClick();
    popup.replaceChildren();
    popup.id = 'lobby-deck-combine-result';
    setState('comparison');
    const resultBoard = node(popup, 'div', 'result-board');
    const sheet = node(resultBoard, 'div', 'result-sheet');
    popup.append(detail);
    detail.id = 'lobby-deck-combine-result-preview';
    detail.setAttribute('aria-label', '合成前後的武器');
    const old = before.combinedData ?? emptyAttributes;
    const data = after.combinedData;
    const restriction = weaponRestrictionLabel(after, characterNames);
    resultText(sheet, 'h2', 'RESULT', 'lobby-deck-combine-result-heading');
    const content = node(sheet, 'div', null, 'lobby-deck-combine-result-content');
    const summary = node(content, 'div', null, 'lobby-deck-combine-result-summary');
    const icon = manifest.card.icons[after.card?.image];
    if (icon) picture(summary, icon, 'lobby-deck-combine-result-icon');
    const weapon = node(summary, 'div', null, 'lobby-deck-combine-result-weapon-details');
    resultText(weapon, 'h3', weaponName(after), 'lobby-deck-combine-result-name');
    if (restriction) resultText(weapon, 'p', restriction, 'lobby-deck-combine-restriction');
    const progress = node(weapon, 'div', null, 'lobby-deck-combine-result-progress');
    const level = node(progress, 'p', null, 'lobby-deck-combine-result-level');
    resultText(level, 'span', 'Lv.', 'lobby-deck-combine-result-accent');
    const displayedLevel = resultText(level, 'span', old.level, 'lobby-deck-combine-level');
    const experience = node(progress, 'div', null, 'lobby-deck-combine-result-experience');
    const expLabels = node(experience, 'div', null, 'lobby-deck-combine-result-exp-labels');
    resultText(expLabels, 'span', 'EXP.', 'lobby-deck-combine-result-accent');
    resultText(expLabels, 'span', t('剩餘:'), 'lobby-deck-combine-exp-caption');
    const atMaxLevel = data.level === expThresholds.length;
    const nextAmount = exp => atMaxLevel ? '------' : String(expPosition(exp).next);
    const next = resultText(expLabels, 'span', nextAmount(old.exp), 'lobby-deck-combine-exp');
    const remaining = resultText(expLabels, 'span', data.exp - old.exp, 'lobby-deck-combine-exp lobby-deck-combine-exp-remaining');
    const fill = gauge(experience, atMaxLevel ? 1 : expPosition(old.exp).progress);
    resultStats(content, before, after);
    resultPassives(content, before, after);
    const footer = node(sheet, 'footer', null, 'lobby-deck-combine-result-footer');
    const ok = control(footer, 'result-ok', 'OK', manifest.buttons.resultOk);
    ok.style.removeProperty('left');
    ok.style.removeProperty('top');
    ok.disabled = true;
    listen(ok, 'click', () => { playBackClick(); returnToBoard(after); });
    const skip = node(sheet, 'button', 'result-skip', 'lobby-deck-combine-result-skip');
    skip.type = 'button';
    skip.setAttribute('aria-label', '完成經驗值顯示');

    const levelIncrease = data.level - old.level;
    const parameterUp = Boolean(restriction && !weaponRestriction(before));
    const leveledAndSpecialized = levelIncrease > 0 && parameterUp;
    skip.disabled = leveledAndSpecialized;
    let effect;
    let presentedLevel = old.level;
    function showLevelEffect(level, restart = false) {
      const image = manifest.effects?.levelUp;
      if (!image || reducedMotion) return;
      effect?.remove();
      const source = `${layerURL(image)}?level=${level}${restart ? '&restart=1' : ''}`;
      effect = picture(sheet, { ...image, url: source }, 'lobby-deck-combine-result-effect');
      effect.dataset.levelUp = String(level);
    }

    async function finish(skipped = false) {
      if (signal.aborted || !skip.isConnected) return;
      if (animationFrame !== undefined) win.cancelAnimationFrame(animationFrame);
      if (skipped && leveledAndSpecialized) showLevelEffect(data.level, true);
      skip.remove();
      displayedLevel.textContent = String(data.level);
      next.textContent = nextAmount(data.exp);
      remaining.hidden = true;
      fill(expPosition(data.exp).progress);
      popup.dataset.expState = 'complete';
      const levelTitle = currentLanguage() === 'ja' ? 'LevelUp!!' : 'Level Up!!';
      const parameterTitle = currentLanguage() === 'ja' ? 'ParameterUp!!' : 'Parameter Up!!';
      if (levelIncrease > 0) {
        const count = data.passiveSlots - old.passiveSlots;
        const lines = [t('武器Lv提昇了{0}！', levelIncrease)];
        if (parameterUp) lines.push(t('變成{0}了！', restriction));
        lines.push(t('合成參數的最大值提昇了{0}！', levelIncrease + (parameterUp ? dedicatedBonus : 0)));
        if (parameterUp) lines.push(t('全合成參數提昇了{0}！', dedicatedBonus));
        if (count > 0) lines.push(t('追加被動技能數提昇了{0}！', count));
        const title = parameterUp ? `${levelTitle}&${parameterTitle}` : levelTitle;
        await onMessage?.('lobby-deck-combine-level-up', title, lines.join('\n'), ok, signal);
      } else if (parameterUp) {
        const lines = [t('變成{0}了！', restriction), t('全合成參數提昇了{0}！', dedicatedBonus),
          t('合成參數的最大值提昇了{0}！', dedicatedBonus)];
        await onMessage?.('lobby-deck-combine-parameter-up', parameterTitle, lines.join('\n'), ok, signal);
      }
      effect?.remove();
      if (signal.aborted) return;
      ok.disabled = false;
      focusForKeyboard(ok);
    }

    listen(skip, 'click', () => { if (!skip.disabled) void finish(true); });
    if (reducedMotion || data.exp <= old.exp) {
      finish();
      return;
    }
    if (!skip.disabled) focusForKeyboard(skip);
    const earned = data.exp - old.exp;
    const duration = earned >= 200 ? 3000 : earned >= 100 ? 2000 : 1000;
    let start;
    function frame(now) {
      if (signal.aborted) return;
      start ??= now;
      const fraction = Math.min(1, (now - start) / duration);
      if (fraction === 1) {
        void finish();
        return;
      }
      const rawExp = old.exp + earned * Math.sin(fraction * Math.PI / 2);
      const exp = Math.floor(rawExp);
      const progress = expPosition(exp);
      if (rawExp > expThresholds[presentedLevel]) {
        presentedLevel = progress.level;
        showLevelEffect(presentedLevel);
      }
      displayedLevel.textContent = String(progress.level);
      next.textContent = nextAmount(exp);
      remaining.textContent = String(data.exp - exp);
      if (!atMaxLevel) fill(progress.progress);
      animationFrame = win.requestAnimationFrame(frame);
    }
    popup.dataset.expState = 'opening';
    void waitAnimation(resultBoard, 500 / 1.7, 0, 1).then(() => {
      if (signal.aborted || !skip.isConnected) return;
      popup.dataset.expState = 'counting';
      if (skip.disabled) {
        skip.disabled = false;
        focusForKeyboard(skip);
      }
      animationFrame = win.requestAnimationFrame(frame);
    });
  }

  function present(before, after) {
    // Use the same two card frames through the reveal and the comparison.
    const previousPortrait = before.combinedData
      ? { ...before, combinedData: { ...before.combinedData, passiveSlots: 0 } }
      : before;
    paintPreview(previousPortrait).id = 'lobby-deck-combine-previous-weapon';
    placeholder.hidden = true;
    makeCard(outcome, after, 0, 0, 1).id = 'lobby-deck-combine-result-weapon';
    paintBoard();
    setState('presentation');
    popup = node(root, 'div', 'presentation', 'lobby-deck-combine-modal');
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', '合成結果');
    const { x, y } = manifest.layers.presentation;
    draw(popup, manifest.layers.presentation, -x, -y);
    const face = makeCard(popup, after, 204 - x, 347 - y, 1);
    face.id = 'lobby-deck-combine-created-weapon';
    const ok = control(popup, 'presentation-ok', 'OK', manifest.buttons.presentationOk, x, y);
    listen(ok, 'click', () => comparison(before, after));
    focusForKeyboard(ok);
    void waitAnimation(popup, 500 / 1.7, 0, 1);
  }

  listen(submit, 'click', async () => {
    if (!onConfirm || state !== 'ready' || submit.disabled) return;
    const selection = verifiedSelection();
    if (!selection) { paintBoard(); return; }
    const quantity = selection.inventoryIds.length - 1;
    const name = translateText(weaponName(selection.before));
    const message = {
      zh: `要消耗 ${quantity} 張素材，合成「${name}」嗎？`,
      en: `Use ${quantity} materials to synthesize ${name}?`,
      ja: `素材を${quantity}枚消費して「${name}」を合成しますか？`,
    }[currentLanguage()];
    setState('confirming');
    const confirmed = await onConfirm('lobby-deck-combine-confirm', t('確認'), message, { signal });
    if (signal.aborted) return;

    const current = verifiedSelection();
    if (!confirmed || !current || current.inventoryIds.length !== selection.inventoryIds.length
        || current.inventoryIds.some((id, index) => id !== selection.inventoryIds[index])) {
      paintBoard();
      setState('ready');
      focusForKeyboard(submit.disabled ? reset : submit);
      return;
    }
    const { before, inventoryIds } = current;
    const materialInventoryIds = inventoryIds.slice(1);
    const stockBefore = ownWeaponRows(session);
    const inputs = materialInventoryIds.map(id => stockBefore.find(row => row.inventoryId === id));
    setState('pending');
    try {
      const receipt = await session.combineLobbyWeapon({ baseInventoryId: before.inventoryId, materialInventoryIds }, { signal });
      if (signal.aborted) return;
      // Flash puts the tray back before deleting paid rows. Here the verified session already removed them.
      const stock = ownWeaponRows(session);
      const paid = new Set(receipt.consumedInventoryIds);
      clearTray([...stock, ...inputs.filter(input => paid.has(input.inventoryId))]);
      restoreInventoryId = receipt.weapon.inventoryId;
      playQuestBattleEffect('deck-growth', signal);
      const definition = readWeapon(receipt.weapon.cardId) ?? await (
        loadWeapon?.(receipt.weapon.cardId, signal)?.catch(() => undefined)
      );
      if (signal.aborted) return;
      present(before, { ...receipt.weapon, card: definition });
      void Promise.resolve().then(() => onVerified?.(receipt)).catch(() => {});
    } catch (error) {
      if (signal.aborted) return;
      if (session.getLobbyWeaponSynthesisState?.() === 'uncertain') setState('uncertain', '無法確認合成結果。重新登入後可再次合成。');
      else {
        paintBoard();
        setState('ready');
        if (error.kind === 'lobby-weapon-synthesis-rejected') {
          onMessage?.('lobby-deck-combine-rejected', '合成結果', '合成失敗', submit, signal);
        }
        else focusForKeyboard(submit);
      }
    }
  });

  route?.addEventListener('abort', dispose, { once: true });
  const unsubscribe = session.subscribeAvatar?.(() => {
    if (session.initialData?.slotInventory === slotInventory) return;
    slotInventory = session.initialData?.slotInventory;
    if (state === 'ready' && !drag) paintBoard();
  }, { signal });
  if (typeof unsubscribe === 'function') signal.addEventListener('abort', unsubscribe, { once: true });
  setState('opening');
  const ready = waitAnimation(main, 800 / 1.7, 0, 1).then(() => {
    if (signal.aborted) return false;
    showSelected(base);
    paintBoard();
    setState(session.getLobbyWeaponSynthesisState?.() === 'uncertain' ? 'uncertain' : 'ready');
    return true;
  });
  return { close, dispose, ready };
}
