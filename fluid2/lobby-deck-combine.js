import { viewportPoint, viewportRect } from './stage-zoom.js';
import { playBackClick, playQuestBattleEffect } from './bgm.js';
import { mountFlexSelectList } from './flex-select-list.js';
import { attachFlexComponentToolTips } from './flex-tooltip.js';
import { flashWheelDelta } from './flex-scrollbar.js';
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

const artBase = new URL('./lobby-deck-combine-art/', import.meta.url);
const pageSize = 18;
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

function draw(parent, layer, relativeX = 0, relativeY = 0) {
  if (!layer) return undefined;
  const image = node(parent, 'img', null, 'lobby-deck-art');
  image.alt = '';
  image.draggable = false;
  image.src = artUrl(layerURL(layer));
  place(image, layer.x + relativeX, layer.y + relativeY, layer.width, layer.height);
  return image;
}

function control(parent, name, label, artwork) {
  const [x, y, width, height] = artwork.hit ?? [artwork.up.x, artwork.up.y, artwork.up.width, artwork.up.height];
  const button = place(node(parent, 'button', name, 'lobby-deck-art-button lobby-deck-combine-button'), x, y, width, height);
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

function expPosition(exp) {
  const next = expThresholds.findIndex(value => value > exp);
  if (next === -1) return { level: expThresholds.length, next: 0, progress: 1 };
  return {
    level: next,
    next: expThresholds[next] - exp,
    progress: (exp - expThresholds[next - 1]) / (expThresholds[next] - expThresholds[next - 1]),
  };
}

function gauge(parent, progress, x, y, width, height) {
  const root = place(node(parent, 'span', null, 'lobby-deck-combine-gauge'), x, y, width, height);
  const fill = node(root, 'span');
  const paint = value => fill.style.setProperty('--synthesis-progress', String(value > 0 ? Math.max(.005, value) : 0));
  paint(progress);
  return paint;
}

function weaponName(row) {
  return row.card?.name || String(row.cardId);
}

function weaponRestriction(row) {
  return row.card?.restriction ?? row.combinedData?.restriction;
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
      gauge(face, expPosition(data.exp).progress, 42, 27, 121, 1);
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
  source, session, manifest, signal: route, readWeapon, loadWeapon, paintWeapon,
  onBackLock, onVerified, onRejected, onClose, onBinderReturn,
}) {
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const win = view.ownerDocument.defaultView;
  const reducedMotion = win.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const root = node(view, 'section', null);
  root.id = 'lobby-deck-combine';
  root.setAttribute('aria-label', '武器合成');
  const backdrop = node(root, 'div', 'background', 'lobby-deck-combine-plane');
  draw(backdrop, manifest.layers.background);
  const main = node(root, 'div', 'board', 'lobby-deck-combine-plane');
  main.inert = true;
  const binder = node(main, 'div', 'binder', 'lobby-deck-combine-plane');
  const tray = node(main, 'div', 'tray', 'lobby-deck-combine-plane');
  const detail = node(main, 'div', 'detail', 'lobby-deck-combine-plane');
  const actions = node(main, 'div', 'actions', 'lobby-deck-combine-plane');
  const overlay = node(root, 'div', 'overlay', 'lobby-deck-combine-plane');
  const status = node(root, 'p', 'status', 'lobby-deck-combine-status');
  status.setAttribute('role', 'status');
  const submit = control(actions, 'submit', '合成', manifest.buttons.combine);
  const reset = control(actions, 'reset', '重置', manifest.buttons.reset);
  const amount = label(actions, 1, 568, 560, 100, 100, 'lobby-deck-combine-quantity');
  // CombineSetClip's help (BaseDeckClip owner): the five slots and the Reset button, as on the Flash stage.
  const setHelp = '合成卡片用的清單。';
  // The slot frames take no pointer events, so the moves are heard on the view below them.
  attachFlexComponentToolTips(view, {
    stage: view, regions: true,
    rules: [
      ['#lobby-deck-combine-overlay > *', null],
      ['#lobby-deck-combine-reset', setHelp],
      ['#lobby-deck-combine-tray', (_, x, y) => (x >= 16 && x < 512 && y >= 468 && y < 656 ? setHelp : undefined)],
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

  function setState(next, message = '') {
    state = next;
    root.dataset.state = next;
    status.textContent = message;
    main.inert = next !== 'ready';
    onBackLock?.(['opening', 'pending', 'presentation', 'comparison', 'closing'].includes(next));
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
      paintWeapon(parent, row, { signal });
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

  function showSelected(row) {
    selected = row;
    detail.replaceChildren();
    if (row) makeCard(detail, row, 580, 38, 1);
    for (const card of binder.querySelectorAll('button[data-inventory-id]')) {
      card.setAttribute('aria-pressed', String(card.dataset.inventoryId === String(row?.inventoryId)));
    }
  }

  // DeckEditView's weapon BinderArea keeps its MOUSE_WHEEL handler here: a delta of 3 or more turns one page, wrapping.
  listen(binder, 'wheel', event => {
    const pageCount = Math.ceil(groupedWeapons().length / pageSize);
    if (pageCount <= 1 || !event.deltaY) return;
    event.preventDefault();
    const delta = flashWheelDelta(event);
    if (Math.abs(delta) >= 3) goToPage((page - Math.sign(delta) + pageCount) % pageCount);
  });

  function goToPage(next) {
    page = next;
    paintBinder();
    focusForKeyboard(binder.querySelector('button[data-inventory-id]'));
  }

  function paintBinder() {
    binder.replaceChildren();
    const groups = groupedWeapons();
    const pageCount = Math.max(1, Math.ceil(groups.length / pageSize));
    page = Math.min(page, pageCount - 1);
    for (const [index, rows] of groups.slice(page * pageSize, (page + 1) * pageSize).entries()) {
      const free = rows.filter(isInBinder);
      const row = free[0] ?? rows[0];
      const x = 24 + 88 * (index % 3) + (index >= 9 ? 264 : 0);
      const y = 55 + 122 * (Math.floor(index / 3) % 3);
      const button = makeCard(binder, row, x, y, .5, true);
      button.dataset.freeCopies = String(free.length);
      button.setAttribute('aria-pressed', String(row.inventoryId === selected?.inventoryId));
      const copies = node(button, 'span', null, 'lobby-deck-card-copies');
      copies.textContent = `${free.length}/${rows.length}`;
      if (free.length) draggable(button, row, -1);
      else listen(button, 'click', () => showSelected(row));
    }
    for (const [direction, x, file, description] of [
      [-1, 224, 'binder-prev-up.png', '上一頁'],
      [1, 331.900312805, 'binder-next-up.png', '下一頁'],
    ]) {
      const skin = { file: `../lobby-deck-art/${file}`, x, y: 424, width: 16, height: 16 };
      const button = control(binder, `binder-page-${direction < 0 ? 'previous' : 'next'}`, description, { up: skin });
      // The same BG.binderPrev/binderNext SimpleButtons as the deck binder: live on a single page (hand cursor and over
      // skin), and DeckEditView's handlers only change the page, with no sound.
      listen(button, 'click', () => { if (pageCount > 1) goToPage((page + direction + pageCount) % pageCount); });
    }
    label(binder, `${page + 1}/${pageCount}`, 258, 424, 60, 18, 'lobby-deck-combine-page');
    label(binder, '排列', 124, 424, 48, 18, 'lobby-deck-combine-sort-caption');
    const sort = node(binder, 'select', 'sort', 'lobby-deck-select');
    sort.setAttribute('aria-label', '卡冊排序');
    for (const [value, title] of sortChoices) {
      const option = node(sort, 'option');
      option.value = value;
      option.textContent = title;
    }
    sort.value = order;
    mountFlexSelectList(sort, node(binder, 'div', null, 'lobby-deck-select-list'), { x: 24, y: 441, width: 95, signal });
    listen(sort, 'change', () => {
      order = sort.value;
      page = 0;
      paintBinder();
      focusForKeyboard(binder.querySelector('select'));
    });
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
    tray.replaceChildren();
    draw(tray, manifest.layers.materials);
    const cards = node(tray, 'div', 'materials', 'lobby-deck-combine-plane');
    const counts = node(tray, 'div', 'counts', 'lobby-deck-combine-plane');
    draw(counts, manifest.layers.numbers);
    const slots = [base && { row: base, quantity: 1 }, ...materials];
    for (let index = 0; index < 5; index++) {
      const group = slots[index];
      const x = 23 + 100 * index;
      const card = group ? makeCard(cards, group.row, x, 533, .5, true)
        : place(node(cards, 'span', null, 'lobby-deck-combine-card'), x, 533, 84, 120);
      card.dataset.combineSlot = String(index);
      if (!group) continue;
      const { row, quantity } = group;
      card.dataset.quantity = String(quantity);
      draggable(card, row, index);
      const owned = ownWeaponRows(session).filter(candidate => groupKey(candidate) === groupKey(row)).length;
      label(counts, quantity, 40 + 100 * index, 475, 50, 50, 'lobby-deck-combine-quantity');
      label(counts, `所持數x${owned}`, 12 + 100 * index, 638, 100, 15, 'lobby-deck-combine-owned');
      if (!index) continue;
      const max = maxQuantity(row);
      for (const [action, increment, visible] of [
        ['increase', 1, quantity < max], ['decrease', -1, quantity > 1],
        ['increaseTen', 10, quantity < max], ['decreaseTen', -10, quantity > 1],
      ]) {
        const artwork = manifest.buttons.quantity[action]?.[index];
        if (!visible || !artwork) continue;
        const button = control(counts, `quantity-${index}-${action}`, `${increment > 0 ? '+' : ''}${increment}`, artwork);
        listen(button, 'click', () => {
          if (state !== 'ready') return;
          changeQuantity(group, increment);
          paintBoard();
          focusForKeyboard(root.querySelector(`#${button.id}`) ?? root.querySelector(`[data-combine-slot="${index}"]`));
        });
      }
    }
    const canCombine = Boolean(base && materials.length);
    submit.hidden = amount.hidden = !canCombine;
    submit.disabled = !canCombine || !verifiedSelection();
  }

  function paintBoard() {
    paintBinder();
    paintTray();
  }

  function showWarning(title, message, focus) {
    onRejected?.(focus, signal, { title, message });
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
    return [(clientX - rect.left) * 760 / rect.width, (clientY - rect.top) * 680 / rect.height];
  }

  function draggable(button, row, index) {
    button.dataset.draggableCard = 'true';
    let wasDrag = false;
    listen(button, 'click', event => {
      if (state !== 'ready') return;
      if (!wasDrag || event.detail === 0) showSelected(row);
    });
    listen(button, 'pointerdown', event => {
      if (event.button !== 0 || state !== 'ready' || drag) return;
      const [x, y] = point(event);
      const rect = viewportRect(button);
      const { clientX, clientY } = viewportPoint(event, root);
      const rootRect = viewportRect(root);
      wasDrag = false;
      button.setPointerCapture(event.pointerId);
      drag = {
        id: event.pointerId, button, row, index, x, y,
        offsetX: (clientX - rect.left) * 760 / rootRect.width,
        offsetY: (clientY - rect.top) * 680 / rootRect.height,
      };
      playQuestBattleEffect('deck-card', signal);
      showSelected(row);
    });
    listen(button, 'pointermove', event => {
      if (drag?.id !== event.pointerId) return;
      const [x, y] = point(event);
      if (!drag.ghost && Math.hypot(x - drag.x, y - drag.y) > 4) {
        wasDrag = true;
        drag.ghost = makeCard(root, row, x - drag.offsetX, y - drag.offsetY, .5);
        drag.ghost.classList.add('lobby-deck-combine-drag');
        button.dataset.dragged = 'true';
      }
      if (drag.ghost) place(drag.ghost, x - drag.offsetX, y - drag.offsetY, 84, 120);
    });
    listen(button, 'pointerup', event => {
      if (drag?.id !== event.pointerId) return;
      const current = drag;
      const [x, y] = point(event);
      const trayHit = x > 0 && x < 560 && y > 445 && y < 665;
      const binderHit = x > 5 && x < 657 && y > 42 && y < 424;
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
    popup?.remove();
    popup = undefined;
    base = row;
    materials = [];
    showSelected(row);
    paintBoard();
    setState('ready');
    focusForKeyboard(reset);
  }

  function portrait(parent, row, y, id) {
    const card = makeCard(parent, row, 580, y, 1);
    card.id = `lobby-deck-combine-${id}`;
    return card;
  }

  function resultPassives(parent, before, after) {
    const slots = weaponPassiveSlots(after);
    const previous = weaponPassiveSlots(before);
    for (const [index, slot] of slots.entries()) {
      const frame = draw(parent, slot.kind === 'innate' ? manifest.resultSlots.unique : manifest.resultSlots.normal[index]);
      frame.dataset.combinePassiveSlot = String(index);
      frame.dataset.passiveKind = slot.kind;
      frame.dataset.passiveOccupied = String(Boolean(slot.id));
    }
    const ids = [...new Set(slots.map(slot => slot.id).filter(Boolean))];
    if (!ids.length) return;
    void readWeaponPassives(ids, signal).then(definitions => {
      if (signal.aborted || !parent.isConnected) return;
      for (const [index, { id, kind, count }] of slots.entries()) {
        const passive = definitions.find(definition => definition.id === id);
        if (!passive) continue;
        const y = 367 + index * 72;
        const nameLabel = label(parent, passive.name, 25, y, 390, 60, 'lobby-deck-combine-result-passive-name');
        Object.assign(nameLabel.dataset, { combinePassiveId: String(id), passiveKind: kind });
        const countLabel = label(parent, kind === 'innate' ? '@' : count, 344, y, 100, 60, 'lobby-deck-combine-result-passive-count');
        Object.assign(countLabel.dataset, { combinePassiveCountFor: String(id), passiveKind: kind });
        const caption = label(parent, passive.caption.replace('|', '\n'), 16, y + 29, 530, 60,
          'lobby-deck-combine-result-passive-caption');
        Object.assign(caption.dataset, { combinePassiveCaptionFor: String(id), passiveKind: kind });
        if (kind === 'added') {
          const previousCount = previous.find(slot => slot.id === id && slot.kind === 'added')?.count ?? 0;
          const change = count - previousCount;
          if (change) label(parent, Math.abs(change), 384, y, 100, 60, 'lobby-deck-combine-result-passive-count')
            .dataset.combinePassiveDeltaFor = String(id);
          if (change > 0) draw(parent, manifest.resultMarks.plus, 449, y + 5).dataset.combinePassiveGainFor = String(id);
        }
      }
    }).catch(() => {});
  }

  function comparison(before, after) {
    if (signal.aborted || state !== 'presentation') return;
    playBackClick();
    popup.replaceChildren();
    popup.id = 'lobby-deck-combine-result';
    setState('comparison');
    draw(popup, manifest.layers.result);
    // Flash's comparison copy omits added passives, while the original row supplies the count delta.
    const previousPortrait = before.combinedData
      ? { ...before, combinedData: { ...before.combinedData, passiveSlots: 0 } }
      : before;
    portrait(popup, previousPortrait, 38, 'previous-weapon');
    portrait(popup, after, 304, 'result-weapon');
    const old = before.combinedData ?? emptyAttributes;
    const data = after.combinedData;
    label(popup, weaponName(after), 20, 60, 350, 70, 'lobby-deck-combine-result-name');
    const restriction = after.card?.restrictionLabel ? `${after.card.restrictionLabel}專用武器` : '';
    if (restriction) label(popup, restriction, 350, 75, 200, 40, 'lobby-deck-combine-restriction');
    draw(popup, manifest.card.icons[after.card?.image], 481, 225);
    function valueWithChange(value, was, x, y, className, diffX, diffY) {
      const displayed = label(popup, value, x, y, 100, 60, className);
      const delta = value - was;
      if (delta) {
        if (diffX !== undefined) label(popup, Math.abs(delta), diffX, diffY, 100, 60, 'lobby-deck-combine-change');
        draw(popup, manifest.resultMarks[delta > 0 ? 'up' : 'down'], (diffX ?? x) + 65, (diffY ?? y) + 5);
      }
      return displayed;
    }
    valueWithChange(data.baseMax, old.baseMax, 75, 288, 'lobby-deck-combine-result-small');
    const oldAddLimit = weaponAddLimit(before);
    const newAddLimit = weaponAddLimit(after);
    const stats = ['near-attack', 'near-defence', 'far-attack', 'far-defence'];
    for (const [index, y] of [174, 230, 202, 258].entries()) {
      valueWithChange(data.base[index], old.base[index], 42, y, 'lobby-deck-combine-result-number', 75, y + 8)
        .dataset.resultStat = `${stats[index]}-base`;
      valueWithChange(data.add[index], old.add[index], 125, y + 8, 'lobby-deck-combine-result-small', 155, y + 8)
        .dataset.resultStat = `${stats[index]}-add`;
      const limit = valueWithChange(newAddLimit, oldAddLimit, 195, y + 8, 'lobby-deck-combine-result-small', 225, y + 8);
      limit.dataset.resultStat = `${stats[index]}-cap`;
      limit.dataset.previousValue = String(oldAddLimit);
      label(popup, data.base[index] + data.add[index], 302, y, 100, 60, 'lobby-deck-combine-result-number')
        .dataset.resultStat = `${stats[index]}-total`;
    }
    resultPassives(popup, before, after);
    const displayedLevel = label(popup, old.level, 60, 100, 100, 60, 'lobby-deck-combine-level');
    label(popup, '剩餘:', 325, 100, 100, 60, 'lobby-deck-combine-exp-caption');
    const atMaxLevel = data.level === expThresholds.length;
    const nextAmount = exp => atMaxLevel ? '------' : String(expPosition(exp).next);
    const next = label(popup, nextAmount(old.exp), 355, 95, 100, 60, 'lobby-deck-combine-exp');
    const remaining = label(popup, data.exp - old.exp, 435, 95, 100, 60, 'lobby-deck-combine-exp lobby-deck-combine-exp-remaining');
    const fill = gauge(popup, atMaxLevel ? 1 : expPosition(old.exp).progress, 285, 121, 258, 7);
    const ok = control(popup, 'result-ok', 'OK', manifest.buttons.resultOk);
    ok.disabled = true;
    listen(ok, 'click', () => { playBackClick(); returnToBoard(after); });
    const skip = place(node(popup, 'button', 'result-skip', 'lobby-deck-combine-result-skip'), 0, 30, 570, 630);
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
      effect = draw(popup, { ...image, url: source });
      effect.dataset.levelUp = String(level);
    }

    async function finish(skipped = false) {
      if (signal.aborted || !skip.isConnected) return;
      if (animationFrame !== undefined) win.cancelAnimationFrame(animationFrame);
      if (skipped && leveledAndSpecialized) showLevelEffect(data.level, true);
      skip.remove();
      displayedLevel.textContent = String(data.level);
      next.textContent = nextAmount(data.exp);
      remaining.textContent = '0';
      fill(expPosition(data.exp).progress);
      popup.dataset.expState = 'complete';
      if (levelIncrease > 0) {
        const count = data.passiveSlots - old.passiveSlots;
        const lines = [`武器Lv提昇了${levelIncrease}！`];
        if (parameterUp) lines.push(`變成${restriction}了！`);
        lines.push(`合成參數的最大值提昇了${levelIncrease + (parameterUp ? dedicatedBonus : 0)}！`);
        if (parameterUp) lines.push(`全合成參數提昇了${dedicatedBonus}！`);
        if (count > 0) lines.push(`追加被動技能數提昇了${count}！`);
        const title = parameterUp ? 'Level Up!!&Parameter Up!!' : 'Level Up!!';
        const notice = { title, message: lines.join('\n'), levelUp: true };
        if (parameterUp) notice.parameterUp = true;
        await onRejected?.(ok, signal, notice);
      } else if (parameterUp) {
        const message = `變成${restriction}了！\n全合成參數提昇了${dedicatedBonus}！\n合成參數的最大值提昇了${dedicatedBonus}！`;
        await onRejected?.(ok, signal, { title: 'Parameter Up!!', message, parameterUp: true });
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
    void waitAnimation(popup, 500 / 1.7, 0, 1).then(() => {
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
    showSelected(after);
    paintBoard();
    setState('presentation');
    popup = node(overlay, 'div', 'presentation', 'lobby-deck-combine-plane lobby-deck-combine-modal');
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-label', '合成結果');
    draw(popup, manifest.layers.presentation);
    const face = makeCard(popup, after, 204, 347, 1);
    face.id = 'lobby-deck-combine-created-weapon';
    const ok = control(popup, 'presentation-ok', 'OK', manifest.buttons.presentationOk);
    listen(ok, 'click', () => comparison(before, after));
    focusForKeyboard(ok);
    void waitAnimation(popup, 500 / 1.7, 0, 1);
  }

  listen(submit, 'click', async () => {
    if (state !== 'ready' || submit.disabled) return;
    const selection = verifiedSelection();
    if (!selection) { paintBoard(); return; }
    const { before, inventoryIds } = selection;
    const inputs = inventoryIds.slice(1).map(id => ownWeaponRows(session).find(row => row.inventoryId === id));
    setState('pending');
    try {
      const receipt = await session.combineLobbyWeapon({
        baseInventoryId: before.inventoryId, materialInventoryIds: inventoryIds.slice(1),
      }, { signal });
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
        if (error.kind?.endsWith('-rejected')) onRejected?.(submit, signal);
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
  const ready = Promise.all([
    waitAnimation(backdrop, 500 / 1.7, 0, 1),
    waitAnimation(main, 800 / 1.7, 0, 1),
  ]).then(() => {
    if (signal.aborted) return false;
    paintBoard();
    setState(session.getLobbyWeaponSynthesisState?.() === 'uncertain' ? 'uncertain' : 'ready');
    return true;
  });
  return { close, dispose, ready };
}
