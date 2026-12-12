// Weapon synthesis (CombineView, source-login/lobby-deck-combine.js) redrawn for the fluid deck. Cards are tapped
// into the five-slot tray instead of dragged; the tray, its quantity buttons, the weapon faces and the two result
// panels keep the original art and layout (lobby-deck-combine-art) and the original rules
// (source-login/lobby-deck-combine-rules.js, imported unchanged). The write is session.combineLobbyWeapon.
import { loadDeckWeaponIcon } from '/source-login/lobby-deck-slot-card.js';
import {
  checkCombineCardSet, combineInventoryIds, COMBINE_SET_MESSAGES, COMBINE_USE_MAX_NUM, flashWeaponCard,
  invalidCombineMaterials, materialQuantityLimit, SET_ERR_SAME_CHARA,
} from '/source-login/lobby-deck-combine-rules.js';
import { flashNumericSort } from '/quest-data.js';
import { getSynthesisPassiveId, SYNTHESIS_LEVEL_EXPERIENCE as expThresholds } from '/session.js';
import { h } from '../lib/dom.js';
import { sound } from '../lib/audio.js';
import { alertDialog } from '../lib/dialog.js';

const ART = '/source-login/lobby-deck-combine-art/';
const CREST_CHARACTERS = Object.freeze({ 35: '沃蘭德', 38: '伊芙琳' });
const DEDICATED_BONUS = 5; // WeaponCard.RESTRICTION_SET_ADD_PARAM
const SORTS = [['id', 'ID'], ['cardCost', 'COST'], ['name', '名字']];
const EMPTY = Object.freeze({ level: 1, exp: 0, baseMax: 0, addMax: 0, passiveSlots: 0, base: [0, 0, 0, 0], add: [0, 0, 0, 0] });
let manifestRequest;

function loadArt() {
  manifestRequest ??= fetch(`${ART}index.json`, { redirect: 'error', signal: AbortSignal.timeout(8000) })
    .then(response => (response.ok ? response.json() : Promise.reject(new Error('combine art'))))
    .catch(error => { manifestRequest = undefined; throw error; });
  return manifestRequest;
}

const url = layer => { const file = layer.url ?? layer.file; return /^(?:\/|https?:)/.test(file) ? file : ART + file; };
function draw(layer, dx = 0, dy = 0) {
  if (!layer) return null;
  const node = h('img', { src: url(layer), alt: '', draggable: false });
  Object.assign(node.style, { left: `${layer.x + dx}px`, top: `${layer.y + dy}px`, width: `${layer.width}px`, height: `${layer.height}px` });
  return node;
}
function label(value, x, y, width, height, className) {
  const node = h(`span.lobby-deck-combine-label.${className.split(' ').join('.')}`, null, String(value));
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  return node;
}
function gauge(progress, x, y, width, height) {
  const fill = h('span');
  const node = h('span.lobby-deck-combine-gauge', null, fill);
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  const paint = value => fill.style.setProperty('--synthesis-progress', String(value > 0 ? Math.max(.005, value) : 0));
  paint(progress);
  return { node, paint };
}
// An art button: the up/over images of a manifest button, positioned by its hit box (stage coordinates).
function artButton(art, label_, onClick, dx = 0, dy = 0) {
  const [x, y, width, height] = art.hit ?? [art.up.x, art.up.y, art.up.width, art.up.height];
  const button = h('button.c-art-btn', { type: 'button', 'aria-label': label_, on: { click: onClick } },
    draw(art.up, -x, -y), art.over ? Object.assign(draw(art.over, -x, -y), { className: 'over' }) : null);
  Object.assign(button.style, { left: `${x + dx}px`, top: `${y + dy}px`, width: `${width}px`, height: `${height}px` });
  return button;
}
// A block of art at its own pixel layout, scaled by --g design pixels per art pixel.
function block(width, height, ...children) {
  const inner = h('div.c-art', { style: { width: `${width}px`, height: `${height}px` } }, ...children);
  return h('div.c-block', { style: { '--bw': String(width), '--bh': String(height) } }, inner);
}

function expPosition(exp) {
  const next = expThresholds.findIndex(value => value > exp);
  if (next === -1) return { level: expThresholds.length, next: 0, progress: 1 };
  return { level: next, next: expThresholds[next] - exp, progress: (exp - expThresholds[next - 1]) / (expThresholds[next] - expThresholds[next - 1]) };
}
const weaponName = row => row.card?.name || String(row.cardId);
const weaponRestriction = row => row.card?.restriction ?? row.combinedData?.restriction;
const weaponAddLimit = row => (row.combinedData ? row.combinedData.level + (weaponRestriction(row) ? DEDICATED_BONUS : 0) : 0);
function passiveSlots(row) {
  const slots = (row.card?.passiveIds ?? []).map(id => ({ id, kind: 'innate' }));
  const data = row.combinedData;
  let occupied = 0;
  for (let slot = 0; slot < (data?.passiveSlots ?? 0); slot++) {
    const count = data.counts?.[slot];
    const pass = count > 0 ? data.passivePasses?.[occupied++] : undefined;
    slots.push({ id: getSynthesisPassiveId(pass), kind: 'added', pass, count, maxCount: data.maxCounts?.[slot] });
  }
  return slots.slice(0, 3);
}
async function readPassives(ids, signal) {
  const response = await fetch(`/api/quest-passive-catalog?${new URLSearchParams({ ids: ids.join(',') })}`, { redirect: 'error', signal });
  if (!response.ok) return [];
  const { passives } = await response.json();
  return Array.isArray(passives) ? passives : [];
}

// WeaponCardClip: the 168x240 face of a weapon, a combined one with its level, gauge, passives and parameters.
function weaponFace(row, manifest, signal) {
  const host = h('div.c-face', null, h('span.c-face-name', null, weaponName(row)));
  void (async () => {
    const data = row.combinedData;
    const frame = data ? manifest.card.frames[String(data.baseMax)] : manifest.card.normalFrame;
    const icon = manifest.card.icons[row.card?.image] ?? await loadDeckWeaponIcon(row.card?.image, signal).catch(() => null);
    if (!frame || !icon || signal.aborted) return;
    const parts = [draw(frame)];
    if (icon.file) parts.push(draw(icon, 83, 100));
    parts.push(label(weaponName(row), data ? 10 : 0, 5, 164, 50, 'lobby-deck-combine-face-name'));
    if (data) {
      parts.push(label(data.level, 17, 17, 25, 20, 'lobby-deck-combine-face-level'), gauge(expPosition(data.exp).progress, 42, 27, 121, 1).node);
      const icons = manifest.card.passiveIcons;
      for (const [index, passive] of passiveSlots(row).entries()) {
        if (!passive.id) continue;
        const added = passive.kind === 'added';
        const liveZeroPass = passive.pass === 0 && Array.isArray(data.passiveIds);
        const badge = draw(added && !liveZeroPass ? icons?.added?.[passive.pass] : icons?.innate, 4 + index * 48, 152);
        if (!badge) continue;
        parts.push(badge);
        if (added) parts.push(label(`${passive.count}/${passive.maxCount}`, 22 + index * 48, 158, 50, 20, 'lobby-deck-combine-face-passive-count'));
      }
      for (const [index, x] of [10, 80, 43, 115].entries()) {
        parts.push(label(data.base[index], x, 185, 50, 28, 'lobby-deck-combine-face-attr'), label(data.add[index], x, 212, 50, 28, 'lobby-deck-combine-face-attr'));
      }
    } else parts.push(label(row.card?.caption ?? '', 15, 180, 144, 60, 'lobby-deck-combine-face-caption'));
    const face = h('div.lobby-deck-combine-face', null, parts);
    await Promise.all(parts.filter(node => node.tagName === 'IMG').map(image => image.decode().catch(() => {})));
    if (signal.aborted) return;
    host.replaceChildren(face);
  })();
  return host;
}

const own = session => (session.initialData?.slotInventory ?? []).filter(row => row.kind === 0);
const inBinder = row => row.deckIndex === 0;
const groupKey = row => (row.combined !== false ? `physical:${row.inventoryId}` : `master:${row.cardId}`);

export async function openDeckCombine(host, { session, source, readWeapon, loadWeapon, signal }) {
  const manifest = await loadArt();
  return new Promise(resolve => {
    const scope = new AbortController();
    const life = AbortSignal.any([signal, scope.signal]);
    const read = row => ({ ...row, card: readWeapon(row.cardId) ?? row.card });
    let base = source ? read(source) : null;
    let materials = [];
    let selected = base;
    let order = 'id';
    let state = 'ready';
    let changed = false;

    // ---- Binder ----------------------------------------------------------------------------------------------
    const grid = h('div.c-grid', { role: 'list' });
    const sort = h('select.c-sort', { 'aria-label': '排序', on: { change: () => { order = sort.value; paintBinder(); } } },
      SORTS.map(([value, text]) => h('option', { value }, text)));
    function grouped() {
      const groups = new Map();
      let nextCombined = 50000; // Const.COMBINE_WEAPON_START_ID
      const rows = own(session).map(row => ({ row, sortId: row.combined === true ? nextCombined++ : row.cardId }));
      for (const { row } of flashNumericSort(flashNumericSort(rows, item => item.sortId), item => item.sortId)) {
        const info = read(row);
        const key = groupKey(info);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(info);
      }
      const list = [...groups.values()];
      if (order === 'cardCost') list.sort(([a], [b]) => (a.card?.cardCost ?? 0) - (b.card?.cardCost ?? 0));
      if (order === 'name') list.sort(([a], [b]) => Number((a.card?.name ?? '') > (b.card?.name ?? '')) - Number((a.card?.name ?? '') < (b.card?.name ?? '')));
      return list;
    }
    const staged = () => [base, ...materials.map(group => group.row)].filter(Boolean);
    function paintBinder() {
      const inTray = new Map();
      for (const row of staged()) inTray.set(groupKey(row), (inTray.get(groupKey(row)) ?? 0) + (row === base ? 1 : materials.find(group => group.row === row)?.quantity ?? 0));
      grid.replaceChildren(...grouped().map(rows => {
        const free = rows.filter(inBinder);
        const row = free[0] ?? rows[0];
        const used = inTray.get(groupKey(row)) ?? 0;
        const card = block(168, 240, weaponFace(row, manifest, life));
        return h('button.c-card', { type: 'button', role: 'listitem', 'aria-label': weaponName(row),
          'aria-pressed': String(selected?.inventoryId === row.inventoryId), dataset: { cardId: String(row.cardId), free: String(free.length - used) },
          on: { click: () => { sound('choice'); select(row); } } },
        card, h('span.c-copies', null, `${Math.max(0, free.length - used)}/${rows.length}`));
      }));
    }

    // ---- Tray: synthesis-materials.png with the five slots and the quantity buttons, stage origin 0,442 --------------
    const trayArt = h('div.c-tray-art');
    const tray = block(566, 216, trayArt);
    tray.classList.add('c-tray');
    const submit = h('button.c-combine', { type: 'button', 'aria-label': '合成', on: { click: () => void combine() } },
      draw(manifest.buttons.combine.up, -manifest.buttons.combine.up.x, -manifest.buttons.combine.up.y),
      Object.assign(draw(manifest.buttons.combine.over, -manifest.buttons.combine.over.x, -manifest.buttons.combine.over.y), { className: 'over' }));
    const entries = () => (base ? [{ row: base, quantity: 1 }, ...materials.map(group => ({ row: group.row, quantity: group.quantity }))] : []);
    const ownedCount = row => (row.combined === true ? 1 : own(session).filter(candidate => inBinder(candidate) && groupKey(candidate) === groupKey(row)).length);
    const trayCards = (list = entries()) => list.map(entry => flashWeaponCard(entry.row, ownedCount(entry.row)));
    function maxQuantity(row) {
      const list = entries();
      const index = materials.findIndex(group => groupKey(group.row) === groupKey(row)) + 1;
      return index > 0 ? materialQuantityLimit(list, trayCards(list), index) : 1;
    }
    function changeQuantity(group, increment) {
      // CombineSetClip#useNumUpdate: above the maximum it sets the maximum, otherwise CombineEditDeck#addUseNum.
      const max = maxQuantity(group.row);
      const next = increment > max ? max : group.quantity + increment;
      group.quantity = Math.max(1, Math.min(next, ownedCount(group.row), COMBINE_USE_MAX_NUM));
    }
    function verified() {
      if (!base || !materials.length) return null;
      const stock = own(session);
      const current = row => stock.find(candidate => candidate.inventoryId === row.inventoryId && candidate.cardId === row.cardId && inBinder(candidate));
      const before = current(base);
      if (!before || materials.some(group => !current(group.row))) return null;
      const inventoryIds = combineInventoryIds([{ row: before, quantity: 1 }, ...materials], stock.filter(inBinder));
      return { before: { ...before, card: readWeapon(before.cardId) ?? base.card }, inventoryIds };
    }
    function paintTray() {
      const dx = 0;
      const dy = -442;
      const parts = [draw(manifest.layers.materials, dx, dy), draw(manifest.layers.numbers, dx, dy)];
      const slots = [base && { row: base, quantity: 1 }, ...materials];
      for (let index = 0; index < 5; index++) {
        const group = slots[index];
        if (!group) continue;
        const x = 23 + 100 * index;
        const { row, quantity } = group;
        const cell = h('button.c-slot', { type: 'button', 'aria-label': `${weaponName(row)}，${quantity} 張`,
          'aria-pressed': String(selected === row), style: { left: `${x}px`, top: `${533 + dy}px` },
          on: { click: () => { sound('choice'); select(row); } } }, h('div.c-slot-face', null, weaponFace(row, manifest, life)));
        parts.push(cell, label(quantity, 40 + 100 * index, 475 + dy, 50, 50, 'lobby-deck-combine-quantity'));
        const owned = own(session).filter(candidate => groupKey(candidate) === groupKey(row)).length;
        parts.push(label(`所持數x${owned}`, 12 + 100 * index, 638 + dy, 100, 15, 'lobby-deck-combine-owned'));
        if (!index) continue;
        const max = maxQuantity(row);
        for (const [action, increment, visible] of [['increase', 1, quantity < max], ['decrease', -1, quantity > 1],
          ['increaseTen', 10, quantity < max], ['decreaseTen', -10, quantity > 1]]) {
          const art = manifest.buttons.quantity[action]?.[index];
          if (!visible || !art) continue;
          parts.push(artButton(art, `${increment > 0 ? '+' : ''}${increment}`, () => {
            if (state !== 'ready') return;
            sound('click');
            changeQuantity(group, increment);
            paintAll();
          }, dx, dy));
        }
      }
      parts.push(artButton(manifest.buttons.reset, '重置', () => {
        if (state !== 'ready') return;
        sound('back');
        base = null;
        materials = [];
        selected = null;
        paintAll();
      }, dx, dy));
      trayArt.replaceChildren(...parts);
      submit.hidden = !(base && materials.length);
      submit.disabled = state !== 'ready' || !verified();
    }

    // ---- Selection -----------------------------------------------------------------------------------------------
    const detail = h('div.c-detail');
    const detailActions = h('div.c-detail-actions');
    function select(row) {
      selected = row;
      paintAll();
    }
    function paintDetail() {
      detailActions.replaceChildren();
      if (!selected) {
        detail.replaceChildren(h('p.c-hint', null, base ? '點選卡冊中的素材卡，再放入合成清單。' : '點選要合成的武器作為基底卡。'));
        return;
      }
      detail.replaceChildren(block(168, 240, weaponFace(selected, manifest, life)));
      const inTray = selected === base || materials.some(group => group.row === selected);
      const busy = state !== 'ready';
      if (inTray) {
        detailActions.append(h('button.btn', { type: 'button', disabled: busy, on: { click: () => { sound('back'); takeOut(selected); } } }, '移回卡冊'));
      } else {
        const free = own(session).filter(row => inBinder(row) && groupKey(row) === groupKey(selected)).length;
        detailActions.append(h('button.btn.primary', { type: 'button', disabled: busy || !free,
          on: { click: () => { sound('click'); void put(selected); } } }, base ? '放入合成清單' : '設為基底卡'));
      }
    }
    async function put(row) {
      // The free copy to stage: the selected row may be in a deck; the Binder copy goes on the tray.
      const free = own(session).find(candidate => inBinder(candidate) && groupKey(candidate) === groupKey(row));
      if (!free) return;
      const candidate = read(free);
      if (!candidate.card) return;
      const list = entries();
      const result = checkCombineCardSet(list, trayCards(list), candidate, ownedCount(candidate));
      if (result.code) {
        const { title, message } = COMBINE_SET_MESSAGES[result.code];
        const name = CREST_CHARACTERS[result.charaId];
        await alertDialog(title, result.code === SET_ERR_SAME_CHARA && !name ? COMBINE_SET_MESSAGES[7].message : message.replace('__CNAME__', name ?? ''));
        return;
      }
      if (!base) base = candidate;
      else if (result.index) changeQuantity(materials[result.index - 1], 1);
      else materials.push({ row: candidate, quantity: 1 });
      selected = candidate;
      paintAll();
    }
    function takeOut(row) {
      if (row === base) {
        base = null;
        materials = [];
      } else {
        materials = materials.filter(group => group.row !== row);
        // CombineEditDeck#checkSetList: the rest that no longer fit return to the Binder.
        const list = entries();
        const removed = invalidCombineMaterials(list, trayCards(list));
        if (removed.length) {
          const returned = removed.map(index => materials[index - 1]);
          materials = materials.filter(group => !returned.includes(group));
        }
      }
      selected = null;
      paintAll();
    }
    function paintAll() {
      paintBinder();
      paintTray();
      paintDetail();
    }

    // ---- Exchange and the two result panels ------------------------------------------------------------------------
    async function combine() {
      if (state !== 'ready' || submit.disabled) return;
      const selection = verified();
      if (!selection) { paintAll(); return; }
      sound('click');
      const { before, inventoryIds } = selection;
      state = 'pending';
      paintAll();
      try {
        const receipt = await session.combineLobbyWeapon({ baseInventoryId: before.inventoryId, materialInventoryIds: inventoryIds.slice(1) }, { signal: life });
        if (life.aborted) return;
        changed = true;
        sound('growth');
        const definition = readWeapon(receipt.weapon.cardId) ?? await loadWeapon(receipt.weapon.cardId, life).catch(() => undefined);
        if (life.aborted) return;
        const after = { ...receipt.weapon, card: definition };
        base = null;
        materials = [];
        await presentation(after);
        await comparison(before, after);
        base = read(own(session).find(row => row.inventoryId === after.inventoryId) ?? after);
        selected = base;
        state = 'ready';
        paintAll();
      } catch (error) {
        if (life.aborted) return;
        if (session.getLobbyWeaponSynthesisState?.() === 'uncertain') {
          state = 'uncertain';
          paintAll();
          await alertDialog('合成結果', '無法確認合成結果。重新登入後可再次合成。');
          return;
        }
        state = 'ready';
        paintAll();
        if (error.kind?.endsWith('-rejected')) await alertDialog('合成結果', '合成失敗');
      }
    }

    // A result panel fitted to the window: --g is the largest scale (at most 1.6) that shows the whole block.
    function modal(content, className) {
      const dialog = h(`dialog.c-modal.${className}`, null, content);
      const u = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--u')) || 1;
      const width = Number(content.style.getPropertyValue('--bw'));
      const height = Number(content.style.getPropertyValue('--bh'));
      dialog.style.setProperty('--g', String(Math.min(1.6, (innerWidth - 16) / (width * u), (innerHeight - 16) / (height * u))));
      dialog.addEventListener('cancel', event => event.preventDefault());
      root.append(dialog);
      dialog.showModal();
      return dialog;
    }

    function presentation(after) {
      return new Promise(done => {
        const layer = manifest.layers.presentation;
        const dx = -layer.x;
        const dy = -layer.y;
        const ok = artButton(manifest.buttons.presentationOk, 'OK', () => { sound('click'); dialog.close(); }, dx, dy);
        const face = h('div.c-abs', { style: { left: `${204 + dx}px`, top: `${347 + dy}px` } }, weaponFace(after, manifest, life));
        const dialog = modal(block(layer.width, layer.height, draw(layer, dx, dy), face, ok), 'c-present');
        dialog.addEventListener('close', () => { dialog.remove(); done(); });
        ok.focus();
      });
    }

    function comparison(before, after) {
      return new Promise(done => {
        const dy = -32;
        const parts = [draw(manifest.layers.result, 0, dy)];
        const portrait = (row, y) => h('div.c-abs', { style: { left: '580px', top: `${y + dy}px` } }, weaponFace(row, manifest, life));
        const previous = before.combinedData ? { ...before, combinedData: { ...before.combinedData, passiveSlots: 0 } } : before;
        parts.push(portrait(previous, 38), portrait(after, 304));
        const old = before.combinedData ?? EMPTY;
        const data = after.combinedData ?? EMPTY;
        parts.push(label(weaponName(after), 20, 60 + dy, 350, 70, 'lobby-deck-combine-result-name'));
        const restriction = after.card?.restrictionLabel ? `${after.card.restrictionLabel}專用武器` : '';
        if (restriction) parts.push(label(restriction, 350, 75 + dy, 200, 40, 'lobby-deck-combine-restriction'));
        parts.push(draw(manifest.card.icons[after.card?.image], 481, 225 + dy));
        const withChange = (value, was, x, y, className, diffX, diffY) => {
          const shown = label(value, x, y + dy, 100, 60, className);
          parts.push(shown);
          const delta = value - was;
          if (delta) {
            if (diffX !== undefined) parts.push(label(Math.abs(delta), diffX, diffY + dy, 100, 60, 'lobby-deck-combine-change'));
            parts.push(draw(manifest.resultMarks[delta > 0 ? 'up' : 'down'], (diffX ?? x) + 65, (diffY ?? y) + 5 + dy));
          }
          return shown;
        };
        withChange(data.baseMax, old.baseMax, 75, 288, 'lobby-deck-combine-result-small');
        const oldLimit = weaponAddLimit(before);
        const newLimit = weaponAddLimit(after);
        for (const [index, y] of [174, 230, 202, 258].entries()) {
          withChange(data.base[index], old.base[index], 42, y, 'lobby-deck-combine-result-number', 75, y + 8);
          withChange(data.add[index], old.add[index], 125, y + 8, 'lobby-deck-combine-result-small', 155, y + 8);
          withChange(newLimit, oldLimit, 195, y + 8, 'lobby-deck-combine-result-small', 225, y + 8);
          parts.push(label(data.base[index] + data.add[index], 302, y + dy, 100, 60, 'lobby-deck-combine-result-number'));
        }
        // Passive slots and their names (the comparison copy omits added passives on the old portrait only).
        const slots = passiveSlots(after);
        const was = passiveSlots(before);
        const passiveLayer = h('div.c-abs', { style: { left: '0', top: '0' } });
        for (const [index, slot] of slots.entries()) {
          parts.push(draw(slot.kind === 'innate' ? manifest.resultSlots.unique : manifest.resultSlots.normal[index], 0, dy));
        }
        parts.push(passiveLayer);
        const ids = [...new Set(slots.map(slot => slot.id).filter(Boolean))];
        if (ids.length) void readPassives(ids, life).then(definitions => {
          for (const [index, { id, kind, count }] of slots.entries()) {
            const passive = definitions.find(entry => entry.id === id);
            if (!passive) continue;
            const y = 367 + index * 72 + dy;
            passiveLayer.append(label(passive.name, 25, y, 390, 60, 'lobby-deck-combine-result-passive-name'),
              label(kind === 'innate' ? '@' : count, 344, y, 100, 60, 'lobby-deck-combine-result-passive-count'),
              label(passive.caption.replace('|', '\n'), 16, y + 29, 530, 60, 'lobby-deck-combine-result-passive-caption'));
            if (kind === 'added') {
              const change = count - (was.find(entry => entry.id === id && entry.kind === 'added')?.count ?? 0);
              if (change) passiveLayer.append(label(Math.abs(change), 384, y, 100, 60, 'lobby-deck-combine-result-passive-count'));
              if (change > 0) passiveLayer.append(draw(manifest.resultMarks.plus, 449, y + 5));
            }
          }
        }).catch(() => {});
        // The experience count-up (sine ease, 1/2/3 s by the amount earned); a tap finishes it.
        const level = label(old.level, 60, 100 + dy, 100, 60, 'lobby-deck-combine-level');
        const atMax = data.level === expThresholds.length;
        const nextAmount = exp => (atMax ? '------' : String(expPosition(exp).next));
        const next = label(nextAmount(old.exp), 355, 95 + dy, 100, 60, 'lobby-deck-combine-exp');
        const remaining = label(data.exp - old.exp, 435, 95 + dy, 100, 60, 'lobby-deck-combine-exp lobby-deck-combine-exp-remaining');
        const bar = gauge(atMax ? 1 : expPosition(old.exp).progress, 285, 121 + dy, 258, 7);
        parts.push(level, label('剩餘:', 325, 100 + dy, 100, 60, 'lobby-deck-combine-exp-caption'), next, remaining, bar.node);
        const ok = artButton(manifest.buttons.resultOk, 'OK', () => { sound('click'); dialog.close(); }, 0, dy);
        ok.disabled = true;
        const skip = h('button.c-skip', { type: 'button', 'aria-label': '完成經驗值顯示', on: { click: () => void finish() } });
        const effectLayer = h('div.c-abs', { style: { left: '0', top: '0' } });
        parts.push(effectLayer, ok, skip);
        const dialog = modal(block(760, 624, ...parts), 'c-compare');
        dialog.addEventListener('close', () => { dialog.remove(); done(); });
        const levelIncrease = data.level - old.level;
        const parameterUp = Boolean(restriction && !weaponRestriction(before));
        let frame;
        let presented = old.level;
        const levelEffect = value => {
          const image = manifest.effects?.levelUp;
          if (!image || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
          effectLayer.replaceChildren(draw({ ...image, url: `${url(image)}?level=${value}` }, 0, dy));
        };
        let finished = false;
        async function finish() {
          if (finished) return;
          finished = true;
          cancelAnimationFrame(frame);
          skip.remove();
          level.textContent = String(data.level);
          next.textContent = nextAmount(data.exp);
          remaining.textContent = '0';
          bar.paint(expPosition(data.exp).progress);
          if (levelIncrease > 0) {
            const count = data.passiveSlots - old.passiveSlots;
            const lines = [`武器Lv提昇了${levelIncrease}！`];
            if (parameterUp) lines.push(`變成${restriction}了！`);
            lines.push(`合成參數的最大值提昇了${levelIncrease + (parameterUp ? DEDICATED_BONUS : 0)}！`);
            if (parameterUp) lines.push(`全合成參數提昇了${DEDICATED_BONUS}！`);
            if (count > 0) lines.push(`追加被動技能數提昇了${count}！`);
            await alertDialog(parameterUp ? 'Level Up!!&Parameter Up!!' : 'Level Up!!', lines.join('\n'));
          } else if (parameterUp) {
            await alertDialog('Parameter Up!!', `變成${restriction}了！\n全合成參數提昇了${DEDICATED_BONUS}！\n合成參數的最大值提昇了${DEDICATED_BONUS}！`);
          }
          effectLayer.replaceChildren();
          ok.disabled = false;
          ok.focus();
        }
        if (data.exp <= old.exp || matchMedia('(prefers-reduced-motion: reduce)').matches) { void finish(); return; }
        const earned = data.exp - old.exp;
        const duration = earned >= 200 ? 3000 : earned >= 100 ? 2000 : 1000;
        let start;
        const tick = now => {
          if (finished || !dialog.isConnected) return;
          start ??= now + 300;
          const fraction = Math.max(0, Math.min(1, (now - start) / duration));
          if (fraction === 1) { void finish(); return; }
          const raw = old.exp + earned * Math.sin(fraction * Math.PI / 2);
          const exp = Math.floor(raw);
          const position = expPosition(exp);
          if (raw > expThresholds[presented]) { presented = position.level; levelEffect(presented); }
          level.textContent = String(position.level);
          next.textContent = nextAmount(exp);
          remaining.textContent = String(data.exp - exp);
          if (!atMax) bar.paint(position.progress);
          frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      });
    }

    const back = h('button.btn.ghost.s-back', { type: 'button', on: { click: () => { if (state === 'ready' || state === 'uncertain') { sound('back'); close(); } } } }, '‹ 牌組');
    const root = h('div.combine', { role: 'dialog', 'aria-label': '武器合成' },
      h('header.s-head', null, back, h('h1.s-title.display', null, 'Synthesis', h('small', null, '武器合成')), h('span.spacer'),
        h('label.c-sort-label', null, h('span', null, '排列'), sort)),
      h('div.c-main', null,
        h('section.c-binder', { 'aria-label': '武器卡冊' }, grid),
        h('section.c-side', { 'aria-label': '卡片資料' }, detail, detailActions),
        h('section.c-bench', { 'aria-label': '合成清單' }, tray, submit)));
    host.append(root);
    paintAll();
    const unsubscribe = session.subscribeAvatar?.(() => { if (state === 'ready') paintAll(); }, { signal: life });

    function close() {
      scope.abort();
      if (typeof unsubscribe === 'function') unsubscribe();
      root.remove();
      resolve({ changed });
    }
    signal.addEventListener('abort', () => { root.remove(); resolve({ changed }); }, { once: true });
  });
}
