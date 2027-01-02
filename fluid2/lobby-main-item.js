import { mountAvatarLayer } from './avatar-layer.js';
import { playBackClick } from './bgm.js';
import { mountBlueScrollBar } from './blue-scrollbar.js';
import { formatPartDuration, loadItemInventoryData, paintItemAtlas, projectMainItemInventory } from './item-inventory-data.js';
import { focusForKeyboard, openDialog } from './input-focus.js';
import { artUrl } from './hd-art.js';
import { currentLanguage, translateText } from './i18n.js';

const categoryLabels = { items: 'item', body: 'body', clothes: 'clothes', accessories: 'accessories' };
const labels = {
  category: { zh: '分類', en: 'Category', ja: '分類' },
  subcategory: { zh: '子分類', en: 'Subcategory', ja: 'サブカテゴリ' },
  capacity: { zh: '零部件的所持數', en: 'Wardrobe capacity', ja: 'パーツ所持枠' },
  equipped: { zh: '已裝備', en: 'Equipped', ja: '装備中' },
  equip: { zh: '裝備', en: 'Equip', ja: '装備する' },
  duration: { zh: '效果時間', en: 'Duration', ja: '効果時間' },
  location: { zh: '使用場所', en: 'Use location', ja: '使用場所' },
  effect: { zh: '效果', en: 'Effect', ja: '効果' },
  fullEffect: { zh: '查看全文', en: 'Read more', ja: '全文を表示' },
  close: { zh: '關閉', en: 'Close', ja: '閉じる' },
  name: { zh: '名字', en: 'Name', ja: '名前' },
  empty: { zh: '這個分類沒有物品。', en: 'There are no items in this category.', ja: 'このカテゴリに所持品はありません。' },
};
const empty = { status: 'unknown', rows: [] };
function add(parent, tag, id, className) {
  const node = parent.ownerDocument.createElement(tag);
  if (id) node.id = `lobby-main-item-${id}`;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function addButton(parent, id, text) {
  const button = add(parent, 'button', id, 'item-layout-button');
  button.type = 'button';
  button.textContent = text;
  return button;
}

function addIcon(parent, icon) {
  if (!icon) return;
  const image = add(parent, icon.atlas ? 'span' : 'img', null, 'item-layout-art');
  const longestSide = Math.max(icon.width, icon.height);
  const length = pixels => `calc(${pixels / longestSide} * var(--item-icon-size))`;
  image.style.width = length(icon.width);
  image.style.height = length(icon.height);
  if (icon.atlas) {
    paintItemAtlas(image, icon, icon.url, 1, length);
  } else {
    image.alt = '';
    image.draggable = false;
    image.src = artUrl(icon.url);
  }
}

export function mountLobbyMainItem(host, { session, signal, onBack, onItemUsed, onPartAlert, confirmItem, confirmPart } = {}) {
  const scope = new AbortController();
  const lifetime = scope.signal;
  const language = currentLanguage();
  const label = key => labels[key][language];
  const view = add(host, 'section', 'view', 'item-layout');
  view.dataset.state = 'loading';
  view.dataset.useState = 'idle';
  view.setAttribute('aria-labelledby', 'lobby-main-item-title');
  const scene = add(view, 'div', 'scene', 'item-layout-scene');
  const avatar = add(scene, 'div', null, 'avatar-layer');
  const back = add(view.ownerDocument.createDocumentFragment(), 'button', 'back', 'avatar-topbar-back');
  back.type = 'button';
  back.setAttribute('aria-label', '返回大廳');

  const content = add(scene, 'div', 'content', 'item-layout-content');
  const toolbar = add(content, 'header', 'toolbar', 'item-layout-toolbar');
  const heading = add(toolbar, 'h1', 'title', 'item-layout-title');
  heading.tabIndex = -1;
  heading.textContent = 'ItemList';
  heading.lang = 'en';
  const tabs = add(toolbar, 'nav', 'tabs', 'item-layout-tabs');
  tabs.lang = 'en';
  tabs.setAttribute('aria-label', label('category'));
  const capacity = add(toolbar, 'p', 'capacity');
  capacity.hidden = true;
  add(capacity, 'span', null).textContent = label('capacity');
  capacity.append(' ');
  const capacityCount = add(capacity, 'span', 'capacity-count');
  const capacityOwned = add(capacityCount, 'span', 'capacity-owned');
  add(capacityCount, 'span').textContent = '/';
  const capacityLimit = add(capacityCount, 'span', 'capacity-limit');
  const error = add(content, 'p', 'error');
  error.setAttribute('role', 'status');
  error.textContent = '取得訊息中';
  let durationTimer;
  let leaving = false;

  function dispose() {
    if (lifetime.aborted) return;
    scope.abort();
    clearInterval(durationTimer);
    signal?.removeEventListener('abort', dispose);
    view.remove();
  }
  function listen(element, event, handler) {
    element.addEventListener(event, handler, { signal: lifetime });
  }
  listen(back, 'click', () => {
    if (leaving || lifetime.aborted || !onBack) return;
    leaving = true;
    playBackClick();
    onBack();
  });
  if (signal?.aborted) dispose();
  else signal?.addEventListener('abort', dispose, { once: true });

  async function initialize() {
    if (lifetime.aborted) return false;
    try {
      const avatarReady = mountAvatarLayer(avatar, {
        session, signal: lifetime, idPrefix: 'lobby-main-item', statusLayout: 'top', navigation: [back],
        lockPortraitFrame: true,
      });
      const [metadata] = await Promise.all([
        loadItemInventoryData(lifetime), avatarReady.catch(() => {}),
      ]);
      if (lifetime.aborted) return false;
      build(metadata);
      error.hidden = true;
      view.dataset.state = 'ready';
      return true;
    } catch {
      if (!lifetime.aborted) {
        view.dataset.state = 'unavailable';
        error.textContent = '無法載入所持品資料。';
        error.hidden = false;
      }
      return false;
    }
  }

  function build(metadata) {
    const categories = Object.fromEntries(Object.keys(categoryLabels).map(key => [key, { inner: 0, selected: null }]));
    let category = 'items';
    let inventory;
    let itemsSnapshot = session?.readAvatarItems?.() ?? empty;
    let partsSnapshot = session?.readAvatarParts?.() ?? empty;
    let confirming = false;
    let using = false;
    let uncertainId;
    let writingPart = false;

    const outerButtons = new Map();
    for (const [key, text] of Object.entries(categoryLabels)) {
      const button = addButton(tabs, `tab-${key}`, text);
      outerButtons.set(key, button);
      listen(button, 'click', () => {
        if (leaving || category === key) return;
        playBackClick();
        category = key;
        render({ resetScroll: true });
      });
    }

    const layout = add(content, 'div', 'layout', 'item-layout-columns');
    const paneContent = add(layout, 'div', 'pane', 'item-layout-pane');
    const subtabs = add(paneContent, 'div', 'subtabs', 'item-layout-subtabs');
    subtabs.setAttribute('role', 'group');
    subtabs.setAttribute('aria-label', label('subcategory'));
    const maxTabs = Math.max(...Object.values(metadata.tabs).map(definitions => definitions.length));
    const innerButtons = Array.from({ length: maxTabs }, (_, index) => {
      const button = addButton(subtabs, `inner-tab-${index}`, '');
      listen(button, 'click', () => {
        const pane = categories[category];
        if (leaving || button.hidden || pane.inner === index) return;
        pane.inner = index;
        pane.selected = null;
        render({ resetScroll: true });
      });
      return button;
    });

    const collection = add(paneContent, 'div', 'collection', 'item-layout-scroll');
    const rows = add(collection, 'div', 'rows', 'item-layout-grid');
    rows.setAttribute('role', 'region');
    rows.setAttribute('aria-label', '所持品');
    rows.tabIndex = 0;
    mountBlueScrollBar(rows, { signal: lifetime });
    const status = add(collection, 'p', 'status', 'item-layout-list-status');
    status.setAttribute('role', 'status');
    listen(rows, 'click', event => {
      const button = event.target.closest('.item-layout-tile');
      if (leaving || !button || !rows.contains(button)) return;
      playBackClick();
      const pane = categories[category];
      pane.selected = Number(button.dataset.groupId);
      paintSelection(currentGroups(pane));
    });

    const sidebar = add(layout, 'aside', 'sidebar', 'item-layout-sidebar');
    const info = add(sidebar, 'div', 'info', 'item-layout-info');
    const details = add(info, 'section', 'detail', 'item-layout-detail');
    const previewSlot = add(details, 'div', 'detail-icon-slot', 'item-layout-preview-slot');
    previewSlot.setAttribute('aria-hidden', 'true');
    const preview = add(previewSlot, 'div', 'detail-icon', 'item-layout-preview');
    const paper = add(details, 'div', 'detail-paper', 'item-layout-detail-paper');
    const header = add(paper, 'div', 'detail-header', 'item-layout-detail-header');
    add(header, 'span', null, 'item-layout-info-label').textContent = label('name');
    const name = add(header, 'h2', 'name', 'item-layout-name');
    const summary = add(paper, 'div', 'summary', 'item-layout-summary');
    const stats = add(summary, 'dl', 'stats', 'item-layout-stats');
    function stat(id, title) {
      const group = add(stats, 'div');
      add(group, 'dt', null, 'item-layout-info-label').textContent = title;
      return add(group, 'dd', id);
    }
    const durationField = stat('duration', label('duration'));
    const locationField = stat('location', label('location'));
    const countField = stat('count', '擁有數');
    const effect = add(paper, 'div', 'effect', 'item-layout-effect');
    add(effect, 'h3', null, 'item-layout-info-label').textContent = label('effect');
    const caption = add(effect, 'p', 'caption', 'item-layout-caption');
    const moreEffect = addButton(effect, 'effect-more', label('fullEffect'));
    moreEffect.classList.add('item-layout-effect-more');
    moreEffect.hidden = true;
    moreEffect.setAttribute('aria-haspopup', 'dialog');

    const effectDialog = add(view, 'dialog', 'effect-dialog', 'message-dialog');
    effectDialog.setAttribute('aria-labelledby', 'lobby-main-item-effect-title');
    effectDialog.setAttribute('aria-describedby', 'lobby-main-item-effect-message');
    effectDialog.dataset.action = 'main-item-effect';
    const effectTitle = add(effectDialog, 'h2', 'effect-title');
    const effectBody = add(effectDialog, 'div', null, 'message-dialog-body');
    const effectMessage = add(effectBody, 'p', 'effect-message');
    const closeEffectForm = add(effectBody, 'form');
    closeEffectForm.method = 'dialog';
    const closeEffect = add(closeEffectForm, 'button');
    closeEffect.type = 'submit';
    closeEffect.textContent = label('close');

    function paintEffectOverflow() {
      moreEffect.hidden = caption.scrollHeight <= caption.clientHeight;
    }
    const effectSize = new ResizeObserver(paintEffectOverflow);
    effectSize.observe(caption);
    lifetime.addEventListener('abort', () => effectSize.disconnect(), { once: true });
    listen(view.ownerDocument.fonts, 'loadingdone', paintEffectOverflow);
    listen(moreEffect, 'click', () => {
      effectTitle.textContent = name.textContent;
      effectMessage.textContent = caption.textContent;
      openDialog(effectDialog);
    });

    const actionBar = add(info, 'div', 'actions', 'item-layout-actions');
    const actions = {
      use: addButton(actionBar, 'use', '使用道具'),
      remove: addButton(actionBar, 'remove', '卸下'),
      drop: addButton(actionBar, 'drop', '丟棄'),
    };
    const portraitDock = add(sidebar, 'div', 'portrait', 'item-layout-portrait');
    const portrait = avatar.querySelector('.avatar-portrait');
    const portraitViewport = add(portraitDock, 'div', 'portrait-viewport', 'item-layout-portrait-art');
    portraitViewport.append(portrait);

    listen(actions.use, 'click', () => {
      if (category === 'items') void useItem();
      else void usePart();
    });

    listen(actions.remove, 'click', () => {
      if (!mayWritePart(selectedPart())) return;
      playBackClick();
      void writePart('set', selectedPart());
    });
    listen(actions.drop, 'click', async () => {
      const group = selectedPart();
      if (!mayWritePart(group)) return;
      playBackClick();
      // BodyListPanel#dropPartHandler: ConfirmPanel("確認", "真的要刪除這個道具嗎？").
      writingPart = true;
      paintUseControls();
      const accepted = await confirmPart?.(group.definition.name, '真的要刪除這個道具嗎？', { focus: actions.drop, signal: lifetime });
      writingPart = false;
      if (accepted && selectedPart() === group) await writePart('drop', group);
      else paintUseControls();
    });

    function selectedPart() {
      if (category === 'items') return null;
      const pane = categories[category];
      return currentGroups(pane).find(group => group.id === pane.selected) ?? null;
    }

    function mayWritePart(group) {
      return Boolean(group) && !leaving && !writingPart && !using && inventory.partsStatus === 'ready' &&
        typeof session?.setLobbyAvatarPart === 'function';
    }

    async function usePart() {
      const group = selectedPart();
      if (!mayWritePart(group)) return;
      playBackClick();
      const { count, capacity: max } = inventory.partCapacity;
      // BodyListPanel#useItemHandler: over capacity, only a warning; a timed part asks before its clock starts.
      if (Number.isInteger(count) && Number.isInteger(max) && count > max) {
        onPartAlert?.('警告：配件已滿', '虛擬人物配件超過最大持有數量。請捨棄任一配件。', actions.use);
        return;
      }
      if (group.definition.durationMinutes > 0 && !group.activated) {
        writingPart = true;
        paintUseControls();
        const accepted = await confirmPart?.('時效道具的確認',
          '一旦使用之後，就會開始倒數計時，在時間歸零之後將會自動消失。\n確定要使用嗎？', { focus: actions.use, signal: lifetime });
        writingPart = false;
        if (!accepted || selectedPart() !== group) {
          paintUseControls();
          return;
        }
      }
      await writePart('set', group);
    }

    async function writePart(kind, group) {
      writingPart = true;
      view.dataset.partState = 'pending';
      paintUseControls();
      let result;
      try {
        result = await (kind === 'set' ? session.setLobbyAvatarPart : session.dropLobbyAvatarPart)(
          group.row.inventoryId, { signal: lifetime });
      } catch (error) {
        if (lifetime.aborted) return;
        view.dataset.partState = error?.kind === 'lobby-part-uncertain' ? 'uncertain' : 'idle';
      } finally {
        writingPart = false;
      }
      if (lifetime.aborted) return;
      if (result) {
        // equipPartSuccessHandler and partVanishHandler both clear the selection.
        view.dataset.partState = result.result;
        categories[category].selected = null;
      }
      render();
    }

    function currentGroups(pane) {
      const kind = metadata.tabs[category][pane.inner].kind;
      return (category === 'items' ? inventory.items[kind] : inventory.parts[kind]) ?? [];
    }

    function selectedItem() {
      if (category !== 'items') return null;
      const pane = categories.items;
      return currentGroups(pane).find(group => group.id === pane.selected);
    }

    function mayUse(group) {
      return inventory.itemsStatus === 'ready' && group?.definition.kind === 0 && group.row.state === 0 &&
        uncertainId !== group.row.inventoryId && session?.canUseLobbyAvatarItem?.(group.row.inventoryId) === true &&
        typeof session.useLobbyAvatarItem === 'function';
    }

    function paintUseControls() {
      const group = selectedItem();
      const part = selectedPart();
      const primaryAllowed = category === 'items' ? mayUse(group) : !part?.equipped && mayWritePart(part);
      actions.use.disabled = leaving || confirming || using || !primaryAllowed;
      actions.remove.disabled = actions.drop.disabled = !mayWritePart(part);
      view.dataset.useState = using ? 'pending' : confirming ? 'confirming' :
        group && uncertainId === group.row.inventoryId ? 'uncertain' : 'idle';
    }

    async function useItem() {
      const group = selectedItem();
      if (!mayUse(group) || leaving || using || confirming) return;
      const item = { inventoryId: group.row.inventoryId, itemId: group.id, name: group.definition.name };
      confirming = true;
      playBackClick();
      paintUseControls();
      const message = ['要使用此道具嗎？', group.definition.caption].filter(Boolean).map(translateText).join('\n\n');
      const accepted = await confirmItem?.(item.name, message, { focus: actions.use, signal: lifetime });
      confirming = false;
      const current = selectedItem();
      using = !lifetime.aborted && !leaving && accepted && mayUse(current) &&
        current.id === item.itemId && current.row.inventoryId === item.inventoryId;
      if (lifetime.aborted) return;
      paintUseControls();
      if (!using) {
        focusForKeyboard(actions.use.disabled ? back : actions.use);
        return;
      }
      let receipt;
      let fullAP = false;
      try {
        const response = await session.useLobbyAvatarItem(item.inventoryId, { signal: lifetime });
        if (response?.inventoryId === item.inventoryId && response.itemId === item.itemId) receipt = response;
        else uncertainId = item.inventoryId;
      } catch (error) {
        if (error?.kind === 'lobby-item-uncertain') uncertainId = item.inventoryId;
        // Ruby answers a full-AP potion or an unusable item with silence, as Flash shows nothing.
        fullAP = error?.kind === 'lobby-item-full-ap' || error?.kind === 'lobby-item-refused';
      } finally {
        using = false;
        if (!leaving && !lifetime.aborted) paintUseControls();
      }
      if (leaving || lifetime.aborted) return;
      const focus = actions.use.disabled ? back : actions.use;
      if (receipt) {
        onItemUsed?.({ name: item.name, inventoryId: receipt.inventoryId }, focus, lifetime);
      } else if (fullAP && selectedItem()?.row.inventoryId === item.inventoryId) {
        const { activeElement, body } = view.ownerDocument;
        if (activeElement === body || activeElement === actions.use) focusForKeyboard(focus);
      }
    }

    function paintSelection(groups) {
      const pane = categories[category];
      const selected = groups.find(group => group.id === pane.selected);
      if (!selected) pane.selected = null;
      delete details.dataset.itemId;
      delete details.dataset.partId;
      delete details.dataset.inventoryId;
      preview.replaceChildren();
      actions.use.hidden = false;
      actions.remove.hidden = true;
      actions.drop.hidden = true;
      clearInterval(durationTimer);
      durationTimer = undefined;
      for (const button of rows.querySelectorAll('.item-layout-tile')) {
        button.setAttribute('aria-pressed', String(Number(button.dataset.groupId) === pane.selected));
      }
      paintUseControls();
      if (!selected) {
        details.removeAttribute('aria-labelledby');
        name.textContent = '';
        name.title = '';
        durationField.textContent = '';
        locationField.textContent = '';
        countField.textContent = '';
        caption.textContent = '';
        moreEffect.hidden = true;
        return;
      }

      const { id, definition, row, count, equipped: isEquipped, activated } = selected;
      const part = category !== 'items';
      details.dataset[part ? 'partId' : 'itemId'] = String(id);
      details.dataset.inventoryId = String(row.inventoryId);
      name.textContent = definition.name;
      details.setAttribute('aria-labelledby', 'lobby-main-item-name');
      name.title = name.textContent;
      locationField.textContent = '–';
      countField.textContent = String(count);
      caption.textContent = definition.caption ? translateText(definition.caption) : '';
      paintEffectOverflow();
      const paintDuration = () => {
        durationField.textContent = part ? formatPartDuration(definition, row) : '–';
      };
      paintDuration();
      if (part && activated) durationTimer = setInterval(paintDuration, 1000);
      addIcon(preview, definition.icon);

      if (!part) return;
      const { count: partCount, capacity: max } = inventory.partCapacity;
      const overCapacity = Number.isInteger(partCount) && Number.isInteger(max) && partCount > max;
      actions.remove.hidden = category === 'body' || !isEquipped;
      actions.drop.hidden = !overCapacity || (category === 'body' && (isEquipped || groups.reduce((n, group) => n + group.ownedCount, 0) <= 1));
      actions.use.hidden = isEquipped && (!actions.remove.hidden || !actions.drop.hidden);
    }

    function render({ resetScroll = false } = {}) {
      const pane = categories[category];
      const groups = currentGroups(pane);
      const tabDefinitions = metadata.tabs[category];
      const tab = tabDefinitions[pane.inner];
      const part = category !== 'items';
      view.dataset.category = category;
      view.dataset.innerTab = String(pane.inner);
      view.dataset.kind = String(tab.kind);
      view.dataset.inventoryStatus = part ? inventory.partsStatus : inventory.itemsStatus;
      for (const [key, button] of outerButtons) button.setAttribute('aria-pressed', String(key === category));
      for (const [tabIndex, button] of innerButtons.entries()) {
        const definition = tabDefinitions[tabIndex];
        button.hidden = !definition;
        button.setAttribute('aria-pressed', String(tabIndex === pane.inner));
        if (!definition) continue;
        button.textContent = definition.label;
        button.dataset.kind = String(definition.kind);
      }
      actions.use.textContent = part ? label('equip') : '使用道具';

      const focused = view.ownerDocument.activeElement;
      const prior = rows.contains(focused) ? focused.closest('.item-layout-tile')?.dataset.groupId : null;
      const scrollTop = resetScroll ? 0 : rows.scrollTop;
      rows.replaceChildren();
      for (const group of groups) {
        const cell = add(rows, 'div', null, 'item-layout-cell');
        const button = addButton(cell, null, '');
        button.classList.add('item-layout-tile');
        Object.assign(button.dataset, {
          groupId: String(group.id), inventoryId: String(group.row.inventoryId), count: String(group.count),
          ownedCount: String(group.ownedCount ?? group.count), [part ? 'partId' : 'itemId']: String(group.id),
        });
        if (part) button.dataset.equipped = String(group.equipped);
        const icon = add(button, 'span', null, 'item-layout-tile-icon');
        addIcon(icon, group.definition.icon);
        button.setAttribute('aria-label', translateText(group.definition.name) + (part ? '' : ` ×${group.count}`) +
          (group.equipped ? ` ${label('equipped')}` : ''));
        if (!part) add(button, 'span', null, 'item-layout-tile-amount').textContent = `×${group.count}`;
        if (group.equipped) {
          const marker = add(button, 'span', null, 'item-layout-tile-tag');
          marker.setAttribute('aria-hidden', 'true');
          marker.textContent = 'EQUIP';
        }
        if (prior === button.dataset.groupId) focusForKeyboard(button);
      }
      rows.scrollTop = scrollTop;
      if (prior && !rows.contains(view.ownerDocument.activeElement)) focusForKeyboard(innerButtons[pane.inner]);
      status.hidden = groups.length > 0;
      status.textContent = view.dataset.inventoryStatus === 'ready' ? label('empty') : '無法載入所持品資料。';
      const { count, capacity: max } = inventory.partCapacity;
      capacity.hidden = !Number.isInteger(count) || !Number.isInteger(max);
      capacityOwned.textContent = capacity.hidden ? '' : String(count);
      capacityLimit.textContent = capacity.hidden ? '' : String(max);
      capacityCount.title = capacity.hidden ? '' : `${count}/${max}`;
      capacity.classList.toggle('lobby-main-item-over-capacity', !capacity.hidden && count > max);
      paintSelection(groups);
    }

    function update(entering = false) {
      // ItemListPanel.init sorts the shared inventory; later grants and uses edit the tiles in place.
      if (entering) itemsSnapshot = session?.sortAvatarItems?.() ?? itemsSnapshot;
      inventory = projectMainItemInventory({ itemsSnapshot, partsSnapshot, metadata });
      render();
    }
    update(true);
    session?.subscribeAvatarItems?.(snapshot => {
      if (snapshot === itemsSnapshot) return;
      itemsSnapshot = snapshot;
      update();
    }, { signal: lifetime });
    session?.subscribeAvatarParts?.(snapshot => {
      if (snapshot === partsSnapshot) return;
      partsSnapshot = snapshot;
      update();
    }, { signal: lifetime });
  }

  return { dispose, ready: initialize() };
}
