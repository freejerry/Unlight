// Inventory (ItemList): the original item/part tabs, tiles, equip mark and use/remove/drop buttons in the shop's
// responsive frame. Rules and session calls are those of source-login/lobby-main-item.js (not importable: bgm.js).
import { formatPartDuration, loadItemInventoryData, projectMainItemInventory } from '/source-login/item-inventory-data.js';
import { renderLobbyAvatar } from '/source-login/lobby-avatar.js';
import { h, clear } from '../lib/dom.js';
import { onLayout, layout } from '../lib/layout.js';
import { playScene, sound } from '../lib/audio.js';
import { alertDialog, confirmDialog } from '../lib/dialog.js';
import { fitLayer } from './shop.js';

const MA = '/source-login/lobby-main-item-art/';
const LABELS = { items: '道具', body: '身體', clothes: '服飾', accessories: '裝飾品' };
const ACTIONS = { use: '使用', remove: '卸下', drop: '丟棄' };
const EMPTY = { status: 'unknown', rows: [] };

async function readJSON(url, signal) {
  const response = await fetch(url, { redirect: 'error', signal });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

export async function mountItems(host, { signal, app }) {
  const { session } = app;
  playScene('lobby');
  const [art, metadata] = await Promise.all([readJSON(`${MA}index.json`, signal), loadItemInventoryData(signal)]);
  const state = {
    category: 'items',
    inner: Object.fromEntries(Object.keys(LABELS).map(key => [key, 0])),
    selected: Object.fromEntries(Object.keys(LABELS).map(key => [key, null])),
    itemsSnapshot: session.sortAvatarItems?.() ?? session.readAvatarItems?.() ?? EMPTY,
    partsSnapshot: session.readAvatarParts?.() ?? EMPTY,
    inventory: null,
    busy: false,
    uncertainId: null,
  };
  const project = () => {
    state.inventory = projectMainItemInventory({ itemsSnapshot: state.itemsSnapshot, partsSnapshot: state.partsSnapshot, metadata });
  };
  project();

  // ---- Frame -----------------------------------------------------------------------------------------------------
  const capacity = h('span.s-capacity', { title: '配件持有數' });
  const header = h('header.s-head', null,
    h('button.btn.ghost.s-back', { type: 'button', on: { click: () => { sound('click'); app.go('lobby'); } } }, '‹ 大廳'),
    h('h1.s-title.display', null, 'ItemList', h('small', null, '所持品訊息')),
    h('span.spacer'), capacity);
  const outer = h('nav.s-outer', { 'aria-label': '分類' });
  const inner = h('nav.s-inner', { 'aria-label': '子分類' });
  const grid = h('div.s-grid', { role: 'listbox', 'aria-label': '所持品' });
  const browse = h('section.s-browse', null, outer, inner, h('div.s-grid-scroll', null, grid));
  const detail = h('section.s-detail.glass', null);
  const root = h('div.shop.inv', { dataset: { selected: 'false' } }, header, h('main.s-main', null, browse, detail));
  host.append(root);
  signal.addEventListener('abort', () => root.remove(), { once: true });

  const groups = () => {
    const kind = metadata.tabs[state.category][state.inner[state.category]]?.kind;
    return (state.category === 'items' ? state.inventory.items[kind] : state.inventory.parts[kind]) ?? [];
  };
  const selectedGroup = () => groups().find(group => group.id === state.selected[state.category]) ?? null;

  function paintCapacity() {
    const { count, capacity: max } = state.inventory.partCapacity;
    capacity.replaceChildren(...(Number.isInteger(count) && Number.isInteger(max)
      ? [h('small', null, 'PARTS'), h('b', null, `${count}/${max}`)] : []));
    capacity.dataset.over = String(Number.isInteger(count) && Number.isInteger(max) && count > max);
  }

  function paintTabs() {
    clear(outer);
    for (const entry of art.outerTabs) {
      const selected = entry.key === state.category;
      outer.append(h('button.s-outer-tab', {
        type: 'button', 'aria-pressed': String(selected), 'aria-label': LABELS[entry.key], title: LABELS[entry.key],
        on: { click: () => { if (selected) return; sound('click'); state.category = entry.key; paint(); } },
      }, h('img', { src: MA + (selected ? entry.selected : entry.up).file, alt: '', draggable: false }),
      entry.over ? h('img.over', { src: MA + entry.over.file, alt: '', draggable: false }) : null));
    }
    clear(inner);
    const frame = art.inner.tabs[0];
    for (const [index, { label, kind }] of metadata.tabs[state.category].entries()) {
      const selected = index === state.inner[state.category];
      const list = state.category === 'items' ? state.inventory.items[kind] : state.inventory.parts[kind];
      inner.append(h('button.s-inner-tab', {
        type: 'button', 'aria-pressed': String(selected),
        on: { click: () => { if (selected) return; sound('click'); state.inner[state.category] = index; state.selected[state.category] = null; paint(); } },
      }, h('img', { src: MA + (selected ? frame.selected : frame.up).file, alt: '', draggable: false }),
      h('span', null, label), h('small', null, String(list?.length ?? 0))));
    }
  }

  function paintGrid() {
    clear(grid);
    const size = layout() === 'tall' ? 64 : 76;
    const list = groups();
    if (!list.length) grid.append(h('p.s-empty', null, '沒有所持品。'));
    for (const group of list) {
      const selected = group.id === state.selected[state.category];
      grid.append(h('button.s-tile.inv-tile', {
        type: 'button', role: 'option', 'aria-selected': String(selected), title: group.definition.name,
        'aria-label': `${group.definition.name} x${group.count}`, dataset: { equipped: String(Boolean(group.equipped)) },
        on: { click: () => { if (selected) return; sound('click'); state.selected[state.category] = group.id; paintGrid(); paintDetail(); } },
      }, h('img.s-tile-frame', { src: MA + (selected ? art.tile.selected : art.tile.up).file, alt: '', draggable: false }),
      group.equipped ? h('img.inv-equip', { src: MA + art.tile.equip.file, alt: '裝備中', draggable: false }) : null,
      h('span.s-tile-face', null, fitLayer(group.definition.icon, size)),
      h('span.s-tile-name', null, group.definition.name),
      h('span.s-price', null, `x${group.count}`)));
    }
  }

  // ---- Avatar ---------------------------------------------------------------------------------------------------
  const avatarCanvas = h('canvas.s-avatar', { width: 290, height: 450, 'aria-hidden': 'true' });
  let drawnParts = '';
  function drawAvatar() {
    const parts = session.initialData?.avatar?.equippedPartIds ?? [];
    const key = parts.join(',');
    if (key === drawnParts) return;
    const first = !drawnParts;
    drawnParts = key;
    void renderLobbyAvatar(avatarCanvas, parts, { signal, arrival: first ? 'fade' : 'none' }).catch(() => {});
  }

  // ---- Detail ---------------------------------------------------------------------------------------------------
  let timer;
  signal.addEventListener('abort', () => clearInterval(timer), { once: true });
  const mayUseItem = group => state.inventory.itemsStatus === 'ready' && group?.definition.kind === 0 && group.row.state === 0
    && state.uncertainId !== group.row.inventoryId && session.canUseLobbyAvatarItem?.(group.row.inventoryId) === true
    && typeof session.useLobbyAvatarItem === 'function';
  const mayWritePart = group => Boolean(group) && !state.busy && state.inventory.partsStatus === 'ready'
    && typeof session.setLobbyAvatarPart === 'function';

  function actionButton(key, enabled, run) {
    const action = art.inner.actions[key];
    const img = h('img', { src: MA + action.up.file, alt: '', draggable: false });
    const button = h('button.s-buy', { type: 'button', 'aria-label': ACTIONS[key], disabled: !enabled, on: { click: run } }, img);
    button.addEventListener('pointerenter', () => { img.src = MA + action.over.file; });
    button.addEventListener('pointerleave', () => { img.src = MA + action.up.file; });
    return button;
  }

  function paintDetail() {
    clearInterval(timer);
    const group = selectedGroup();
    if (!group) state.selected[state.category] = null;
    const part = state.category !== 'items';
    root.dataset.selected = String(Boolean(group));
    root.dataset.fitting = String(part);
    drawAvatar();
    clear(detail);
    detail.append(h('header', null, h('span.display', null, LABELS[state.category]), h('span.spacer'),
      group ? h('button.icon-btn.s-detail-close', { type: 'button', 'aria-label': '關閉',
        on: { click: () => { state.selected[state.category] = null; paintGrid(); paintDetail(); } } }, '×') : null));
    const stage = h('div.s-stage', null, part ? h('div.s-fitting', null, avatarCanvas) : null,
      group && !part ? h('div.s-preview', null, fitLayer(group.definition.icon, layout() === 'short' ? 90 : 150)) : null,
      group && part ? h('div.s-preview.inv-part', null, fitLayer(group.definition.icon, layout() === 'short' ? 64 : 96)) : null);
    if (!group) {
      detail.append(stage, h('p.s-hint', null, '選擇所持品以查看詳細資訊。'));
      return;
    }
    const { definition, row, count, equipped } = group;
    const plate = (label, value) => h('div.s-plate', null, h('span.s-plate-label', null, label), h('span.s-plate-value', null, value));
    const duration = h('span');
    const paintDuration = () => { duration.textContent = part ? formatPartDuration(definition, row) : '-'; };
    paintDuration();
    if (part && group.activated) timer = setInterval(paintDuration, 1000);
    detail.append(stage, h('div.s-info', null,
      h('h2.s-name', null, h('span', null, definition.name)),
      definition.caption ? h('p.s-caption', null, definition.caption) : null,
      h('div.s-plates', null, plate('擁有數', String(count)), plate('效果時間', duration),
        part ? plate('狀態', equipped ? '裝備中' : '未裝備') : null)));
    const buttons = [];
    if (!part) {
      if (definition.kind === 0) buttons.push(actionButton('use', mayUseItem(group) && !state.busy, () => void useItem(group)));
      else buttons.push(h('small.s-note', null, definition.kind === 2 ? '在獎勵遊戲中使用' : '無法在此使用'));
    } else {
      const { count: partCount, capacity: max } = state.inventory.partCapacity;
      const overCapacity = Number.isInteger(partCount) && Number.isInteger(max) && partCount > max;
      const owned = groups().reduce((n, entry) => n + entry.ownedCount, 0);
      const ok = mayWritePart(group);
      if (!equipped) buttons.push(actionButton('use', ok, () => void usePart(group)));
      if (state.category !== 'body' && equipped) buttons.push(actionButton('remove', ok, () => void writePart('set', group)));
      if (overCapacity && !(state.category === 'body' && (equipped || owned <= 1))) buttons.push(actionButton('drop', ok, () => void dropPart(group)));
    }
    detail.append(h('div.s-actions.inv-actions', null, buttons));
  }

  // ---- Actions ------------------------------------------------------------------------------------------------------
  async function useItem(group) {
    if (state.busy || !mayUseItem(group)) return;
    sound('click');
    const item = { inventoryId: group.row.inventoryId, itemId: group.id, name: group.definition.name };
    if (!await confirmDialog(art.useConfirm.title, art.useConfirm.message.text, { yes: 'Yes', no: 'No' }) || signal.aborted) return;
    if (!mayUseItem(selectedGroup()) || selectedGroup()?.row.inventoryId !== item.inventoryId) return;
    state.busy = true;
    paintDetail();
    let receipt;
    try {
      const response = await session.useLobbyAvatarItem(item.inventoryId, { signal });
      if (response?.inventoryId === item.inventoryId && response.itemId === item.itemId) receipt = response;
      else state.uncertainId = item.inventoryId;
    } catch (error) {
      if (error?.kind === 'lobby-item-uncertain') state.uncertainId = item.inventoryId;
      // A full-AP potion or an unusable item gets no answer from Ruby, and Flash shows nothing.
    }
    if (signal.aborted) return;
    state.busy = false;
    refresh();
    if (receipt) await alertDialog('訊息', `使用了${item.name}`);
  }

  async function usePart(group) {
    if (!mayWritePart(group)) return;
    sound('click');
    const { count, capacity: max } = state.inventory.partCapacity;
    if (Number.isInteger(count) && Number.isInteger(max) && count > max) {
      await alertDialog('警告：配件已滿', '虛擬人物配件超過最大持有數量。請捨棄任一配件。');
      return;
    }
    if (group.definition.durationMinutes > 0 && !group.activated) {
      const accepted = await confirmDialog('時效道具的確認', '一旦使用之後，就會開始倒數計時，在時間歸零之後將會自動消失。\n確定要使用嗎？');
      if (!accepted || selectedGroup() !== group) return;
    }
    await writePart('set', group);
  }

  async function dropPart(group) {
    if (!mayWritePart(group)) return;
    sound('click');
    if (!await confirmDialog('確認', '真的要刪除這個道具嗎？') || selectedGroup() !== group) return;
    await writePart('drop', group);
  }

  async function writePart(kind, group) {
    state.busy = true;
    paintDetail();
    let result;
    try {
      result = await (kind === 'set' ? session.setLobbyAvatarPart : session.dropLobbyAvatarPart)(group.row.inventoryId, { signal });
    } catch {
      // The session marks an uncertain write; the inventory snapshot shows what Ruby kept.
    }
    if (signal.aborted) return;
    state.busy = false;
    if (result) state.selected[state.category] = null;
    refresh();
  }

  function refresh() {
    project();
    paintCapacity();
    paintTabs();
    paintGrid();
    paintDetail();
  }
  function paint() {
    root.dataset.category = state.category;
    refresh();
    grid.parentElement.scrollTop = 0;
  }
  session.subscribeAvatarItems?.(snapshot => { if (snapshot !== state.itemsSnapshot) { state.itemsSnapshot = snapshot; if (!state.busy) refresh(); } }, { signal });
  session.subscribeAvatarParts?.(snapshot => { if (snapshot !== state.partsSnapshot) { state.partsSnapshot = snapshot; if (!state.busy) refresh(); } }, { signal });
  session.subscribeAvatar?.(() => drawAvatar(), { signal });
  onLayout(() => { paintGrid(); paintDetail(); }, signal);
  paint();
}
