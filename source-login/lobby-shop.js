import { mountAvatarLayer } from './avatar-layer.js';
import { playBackClick } from './bgm.js';
import { renderActionCard } from './battle-card.js';
import { renderCharacterCard } from './character-card.js';
import { loadCharacterNextGrowthCatalog, readCharacterNextGrowth } from './character-card-next.js';
import { loadItemInventoryData } from './item-inventory-data.js';
import { loadDeckWeaponIcon } from './lobby-deck-slot-card.js';
import { bindLobbyFriendIndicator } from './lobby.js';
import { mountLobbyFriend } from './lobby-friend.js';
import { mountLobbyItem } from './lobby-item.js';
import { mountLobbyRecord } from './lobby-record.js';

const artPath = new URL('./lobby-shop-art/', import.meta.url);
const display = {
  items: { title: '道具', inventory: 'items' },
  cards: { title: '卡片', subtabs: ['人物卡', '武器', '裝備', '事件'] },
  body: { title: '身體', inventory: 'body' },
  clothes: { title: '衣裝', inventory: 'clothes' },
  accessories: { title: '配件', inventory: 'accessories' },
  premium: { title: 'Premium', subtabs: ['道具', '零部件', '卡片', 'ETC'] },
};
const pages = { first: '第一頁', previous: '上一頁', next: '下一頁', last: '最後一頁' };
const back = { x: 712, y: 0, width: 48, height: 32 };
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const originalAmounts = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100];
const coinCardIds = [10001, 10002, 10003, 10004, 10005, 10011];
const shopBuyers = [
  'buyLobbyShopItem', 'buyLobbyShopPart', 'buyLobbyShopEventCard', 'buyLobbyShopWeaponCard', 'buyLobbyShopCharacterCard',
];

function add(parent, tag, id, classes) {
  const element = document.createElement(tag);
  if (id) element.id = id;
  if (classes) element.className = classes;
  parent.append(element);
  return element;
}

function place(element, x, y, width, height) {
  Object.assign(element.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}

function paint(parent, layer, offsetX = 0, offsetY = 0, scale = 1, variant = '') {
  const { atlas } = layer;
  const image = add(parent, atlas ? 'span' : 'img', null, `lobby-shop-art ${variant}`);
  const url = layer.url ?? new URL(layer.file, artPath).href;
  if (atlas) {
    const sx = layer.width * scale / atlas.width;
    const sy = layer.height * scale / atlas.height;
    image.setAttribute('aria-hidden', 'true');
    image.dataset.atlasSource = url;
    image.style.backgroundImage = `url("${url}")`;
    image.style.backgroundSize = `${atlas.sheetWidth * sx}px ${atlas.sheetHeight * sy}px`;
    image.style.backgroundPosition = `${-atlas.x * sx}px ${-atlas.y * sy}px`;
    image.style.backgroundRepeat = 'no-repeat';
  } else {
    image.alt = '';
    image.draggable = false;
    image.src = url;
  }
  place(image, layer.x * scale + offsetX, layer.y * scale + offsetY, layer.width * scale, layer.height * scale);
  return image;
}

function control(parent, id, label, art, { offsetX = 0, offsetY = 0, signal, fps } = {}) {
  const [x, y, width, height] = art.hit;
  const button = add(parent, 'button', id, 'lobby-shop-button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  place(button, x + offsetX, y + offsetY, width, height);
  for (const state of ['up', 'over', 'down', 'selected']) {
    if (art[state]) paint(button, art[state], -x, -y, 1, `shop-state-${state}`);
  }
  if (art.hoverFrames?.length && !reduced.matches) {
    const image = button.querySelector('.shop-state-over');
    const frames = art.hoverFrames.map(frame => new URL(frame.file, artPath).href);
    let request = 0;
    let hovering = false;
    function start() {
      if (hovering || button.getAttribute('aria-pressed') === 'true') return;
      hovering = true;
      const startTime = performance.now();
      const step = now => {
        if (!hovering || signal.aborted) return;
        const index = Math.min(frames.length - 1, Math.floor(Math.max(0, now - startTime) * fps / 1000));
        if (image.src !== frames[index]) image.src = frames[index];
        if (index + 1 < frames.length) request = requestAnimationFrame(step);
      };
      request = requestAnimationFrame(step);
    }
    function stop() {
      hovering = false;
      cancelAnimationFrame(request);
      image.src = frames[0];
    }
    button.addEventListener('pointerenter', start, { signal });
    button.addEventListener('pointerleave', stop, { signal });
    signal.addEventListener('abort', stop, { once: true });
  }
  return button;
}

function sidebarControl(avatar, key, label, y = 0) {
  const entry = avatar.querySelector(`[data-symbol="${key}"]`);
  entry.replaceChildren();
  const box = { x: 0, y, width: 48, height: 32 };
  const layer = state => ({ ...box, url: new URL(`./lobby-art/hover/${key}-${state}.png`, import.meta.url).href });
  return control(entry, `lobby-shop-${key}-open`, label, { hit: [0, y, 48, 32], up: layer('up'), over: layer('over'), down: layer('over') });
}

async function readJson(name, signal) {
  const response = await fetch(new URL(name, artPath), {
    signal: AbortSignal.any([signal, AbortSignal.timeout(7000)]), redirect: 'error',
  });
  if (!response.ok) throw new Error('Could not load original shop data.');
  return response.json();
}

function price(product, coinNames) {
  return [
    product.price > 0 ? `${product.price} Gems` : null,
    ...product.coins.map((count, i) => count > 0 ? `${coinNames[i]} ×${count}` : null),
  ].filter(Boolean).join('　');
}

function readCoinBalances(session) {
  const binder = session.initialData?.deckCollection?.binder;
  return binder ? coinCardIds.map(id => binder.filter(row => row.cardId === id).length) : null;
}

function readCharacterCount(profile, cardId) {
  const binder = profile?.deckCollection?.binder;
  const decks = profile?.deckChoices;
  if (!binder || !decks?.length || decks.some(deck => !deck.cards)) return null;
  // CharaCard.num includes physical copies in the binder and in every deck.
  return binder.filter(row => row.cardId === cardId).length
    + decks.flatMap(deck => deck.cards).filter(row => row.cardId === cardId).length;
}

function coinLabels(parent, prefix, firstX, y, names) {
  return names.map((name, index) => {
    // The EX coin appears to the left of the five monster coin columns.
    const x = firstX + 72 * (index < 5 ? index : -1);
    return [0, 30].map((offset, side) => {
      const label = add(parent, 'span', `lobby-shop-${prefix}-${side ? 'after' : 'before'}-${index}`, 'lobby-shop-coin');
      label.setAttribute('aria-label', `${side ? '購買後' : '目前'}${name}`);
      place(label, x + offset, y, 40, 20);
      return label;
    });
  });
}

function paintCoinLabels(labels, balance, prices, quantity) {
  for (const [index, [before, after]] of labels.entries()) {
    const cost = (prices?.[index] ?? 0) * quantity;
    const remaining = balance ? balance[index] - cost : null;
    before.textContent = balance ? String(balance[index]) : '';
    after.textContent = remaining === null ? '' : String(remaining);
    after.dataset.balance = remaining === null ? '' : remaining < 0 ? 'insufficient' : cost > 0 ? 'reduced' : '';
  }
}

// BuySendPanel retains one selectable unit so the server can return its usual deficit alert.
export function shopBuyQuantities(balance, unitPrice, coinBalances = [], coinPrices = []) {
  const limits = unitPrice > 0 ? [Math.floor(balance / unitPrice)] : [];
  for (const [index, price] of coinPrices.entries()) {
    if (price > 0) limits.push(Math.floor((coinBalances?.[index] ?? 0) / price));
  }
  const maximum = limits.length ? Math.max(1, Math.min(...limits)) : 1;
  return originalAmounts.filter(amount => amount <= maximum);
}

export function mountLobbyShop(host, { session, signal, onBack, onPurchaseError, onPurchaseSuccess,
  onFriendSearchInvalid, onFriendConfirm, onFriendError, onItemUsed } = {}) {
  const scope = new AbortController();
  const lifetime = scope.signal;
  // ShopView checks the EX coin count when the scene is constructed. Spenders use the Binder below.
  const exCoin = coinCardIds.at(-1);
  const showPremium = readCoinBalances(session)?.at(-1) > 0
    || session.initialData?.deckChoices?.some(deck => deck.cards?.some(card => card.cardId === exCoin));
  const view = add(host, 'section', 'lobby-shop');
  view.setAttribute('aria-labelledby', 'lobby-shop-title');
  view.dataset.state = 'loading';
  const backdrop = add(view, 'div', 'lobby-shop-backdrop', 'lobby-shop-plane');
  const chrome = add(view, 'div', 'lobby-shop-chrome');
  const avatar = add(view, 'div', null, 'avatar-layer');
  const title = add(view, 'h1', 'lobby-shop-title');
  title.textContent = 'ItemShop';
  title.tabIndex = -1;
  const subtitle = add(view, 'p', 'lobby-shop-subtitle');
  subtitle.textContent = '道具商店';
  const error = add(view, 'p', 'lobby-shop-error');
  error.hidden = true;
  error.setAttribute('role', 'status');
  const backImage = file => ({ ...back, url: new URL(`./option-art/${file}`, import.meta.url).href });
  const backButton = control(view, 'lobby-shop-back', '返回大廳', {
    hit: [back.x, back.y, back.width, back.height],
    up: backImage('back.png'), over: backImage('back-over.png'), down: backImage('back-over.png'),
  });
  let leaving = false;
  let drawScope;
  let drawers = [];
  let drawerOpening;
  let quoteNo;
  let offer;
  let pending = false;
  let quickItemPending = false;
  let deferredFriendCheck = false;
  const drawerOpen = () => Boolean(view.querySelector('dialog[open]'));
  function cancelDrawerOpening() {
    if (!drawerOpening) return;
    const { entry } = drawerOpening;
    drawerOpening = undefined;
    entry.controller.abort();
    entry.panel = undefined;
  }
  function dispose() {
    if (lifetime.aborted) return;
    scope.abort();
    drawScope?.abort();
    signal?.removeEventListener('abort', dispose);
    view.remove();
  }
  const listen = (element, run) => element.addEventListener('click', run, { signal: lifetime });
  listen(backButton, () => {
    if (leaving || backButton.disabled || drawerOpen() || typeof onBack !== 'function') return;
    leaving = true;
    cancelDrawerOpening();
    onBack();
  });
  if (signal?.aborted) dispose();
  else signal?.addEventListener('abort', dispose, { once: true });

  function checkFriendClose() {
    if (pending) {
      deferredFriendCheck = true;
      return;
    }
    deferredFriendCheck = false;
    session.checkLobbyAchievements?.({ signal: AbortSignal.any([lifetime]) });
  }

  function mountDrawers() {
    const recordTrigger = sidebarControl(avatar, 'record', '紀錄');
    const friendTrigger = sidebarControl(avatar, 'friend', '好友', 5);
    friendTrigger.classList.add('source-friend-open');
    const itemTrigger = sidebarControl(avatar, 'item', '道具');
    const canOpen = () => !leaving && !view.inert && !view.ownerDocument.querySelector('dialog[open]');
    const canMutate = () => !pending;
    const options = {
      session, canOpen, canMutate, listenTrigger: false,
      onClose: () => { if (offer) quoteNo.focus({ preventScroll: true }); },
    };
    function connectDrawer(trigger, mount, events) {
      const entry = {};
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.setAttribute('aria-expanded', 'false');
      listen(trigger, () => {
        if (!canOpen() || drawerOpening?.entry === entry) return;
        // Flash locks the scene once its drawer appears. Waiting for HTML assets must remain cancellable.
        cancelDrawerOpening();
        if (!entry.panel) {
          entry.controller = new AbortController();
          const signal = AbortSignal.any([lifetime, entry.controller.signal]);
          entry.panel = mount(view, { ...options, ...events, trigger, signal });
        }
        const opening = { entry };
        drawerOpening = opening;
        void entry.panel.open().catch(() => {}).finally(() => {
          if (drawerOpening === opening) drawerOpening = undefined;
        });
      });
      return entry;
    }
    drawers = [
      connectDrawer(recordTrigger, mountLobbyRecord),
      connectDrawer(friendTrigger, mountLobbyFriend, {
        onClosing: checkFriendClose,
        onSearchInvalid: focus => onFriendSearchInvalid?.(focus, lifetime),
        onConfirm: onFriendConfirm, onError: onFriendError,
      }),
      connectDrawer(itemTrigger, mountLobbyItem, {
        onRowClick: playBackClick,
        async onUse(row, { signal, itemName }) {
          if (!canMutate()) return;
          quickItemPending = true;
          let receipt;
          try {
            receipt = await session.useLobbyAvatarItem(row.inventoryId, { signal });
          } finally {
            quickItemPending = false;
          }
          if (!lifetime.aborted && receipt?.inventoryId === row.inventoryId && receipt.itemId === row.itemId && itemName) {
            const panel = view.querySelector('#lobby-item[data-state="open"]');
            const focus = panel?.querySelector(`button[data-item-id="${row.itemId}"]`)
              ?? panel?.querySelector('#lobby-item-close') ?? (offer ? quoteNo : itemTrigger);
            onItemUsed?.({ name: itemName, focus, signal: lifetime });
          }
          return receipt;
        },
      }),
    ];
    bindLobbyFriendIndicator(friendTrigger, { session, signal: lifetime });
    return [recordTrigger, friendTrigger, itemTrigger];
  }

  function paintShopFrame(art) {
    paint(backdrop, art.background);
    // ShopEquipButton displays the original SWF control without a Click handler.
    const reset = add(chrome, 'div', 'lobby-shop-fit-reset', 'lobby-shop-button');
    reset.setAttribute('aria-hidden', 'true');
    const { x, y, width, height } = art.fitReset;
    place(reset, x, y, width, height);
    paint(reset, art.fitReset, -x, -y, 1, 'shop-state-up');
    paint(reset, { ...art.fitReset, file: 'fit-reset-over.png' }, -x, -y, 1, 'shop-state-over');
    paint(chrome, art.panel);
    paint(chrome, { ...back, x: 0, width: 760, url: new URL('./lobby-art/header.png', import.meta.url).href });
  }

  function build(art, sidebar, catalog, inventory) {
    const categories = Object.fromEntries(Object.keys(display).map(key => [key, {
      subtab: 0, page: 0, selected: null, showBuy: null,
    }]));
    let category = 'items';
    const characterFaces = new WeakMap();
    let nextCards = new Map();
    let requestedNext = false;
    let nextCollection = session.initialData?.deckCollection;
    let nextDecks = session.initialData?.deckChoices;
    const outer = new Map();
    const { grid, sourceFps } = art;
    const pageSize = grid.columns * grid.rows;
    for (const tab of art.outer) {
      if (tab.key === 'premium' && !showPremium) continue;
      const button = control(chrome, `lobby-shop-tab-${tab.key}`, display[tab.key].title, tab);
      outer.set(tab.key, button);
      listen(button, () => {
        if (leaving || category === tab.key) return;
        playBackClick();
        category = tab.key;
        render();
      });
    }
    const subtabs = add(chrome, 'div', 'lobby-shop-subtabs', 'lobby-shop-plane');
    const products = add(chrome, 'div', 'lobby-shop-products', 'lobby-shop-plane');
    products.setAttribute('aria-label', '商品');
    const details = add(chrome, 'div', 'lobby-shop-details', 'lobby-shop-plane');
    const pager = {};
    for (const [key, state] of Object.entries(art.pager)) {
      const button = control(chrome, `lobby-shop-page-${key}`, pages[key], state);
      pager[key] = button;
      listen(button, () => {
        if (leaving || button.hidden) return;
        const state = categories[category];
        const end = Math.ceil(rows(state).length / pageSize) - 1;
        state.page = { first: 0, previous: state.page - 1, next: state.page + 1, last: end }[key];
        state.selected = null;
        playBackClick();
        render(key);
      });
    }
    const beforeGems = add(chrome, 'span', 'lobby-shop-before-gems', 'lobby-shop-gems');
    const afterGems = add(chrome, 'span', 'lobby-shop-after-gems', 'lobby-shop-gems');
    const walletCoins = coinLabels(chrome, 'coins', 89, 602, catalog.coinNames);
    let balance = session.initialData.avatar?.gems;
    let items = session.readAvatarItems?.();
    let parts = session.readAvatarParts?.();
    let eventCards = session.readLobbyEventCards?.();
    let weapons = session.readLobbyWeaponCards?.();
    let ownedCount;
    let projectedCount;
    let uncertain = session.getLobbyShopPurchaseState?.() === 'uncertain';
    view.dataset.purchaseState = uncertain ? 'uncertain' : 'idle';

    const confirm = add(view, 'section', 'lobby-shop-buy-confirm', 'stage-panel');
    confirm.hidden = true;
    confirm.setAttribute('role', 'dialog');
    confirm.setAttribute('aria-labelledby', 'lobby-shop-buy-title');
    confirm.setAttribute('aria-describedby', 'lobby-shop-buy-message');
    const field = (tag, name, text, x, y, width, height) => {
      const node = add(confirm, tag, `lobby-shop-buy-${name}`);
      place(node, x, y, width, height);
      node.textContent = text;
      return node;
    };
    field('h2', 'title', '確認', 8, 2, 100, 23);
    const itemName = field('p', 'name', '', 35, 50, 230, 50);
    const symbol = field('span', 'quantity-symbol', '×', 285, 50, 20, 20);
    const unit = field('span', 'quantity-unit', '個', 345, 50, 20, 20);
    const quantity = field('select', 'quantity', '', 305, 50, 35, 18);
    quantity.setAttribute('aria-label', '購買數量');
    // AmountSelectComboBox: the Flex dropdown opens under the field, 50 px wide (dropdownWidth), five 22 px rows and a
    // Halo scroll bar that moves by whole rows. The select stays the value holder and keyboard control.
    const amountList = add(confirm, 'div', 'lobby-shop-buy-quantity-list');
    amountList.hidden = true;
    amountList.setAttribute('aria-hidden', 'true');
    let amountTop = 0;
    const closeAmountList = () => { amountList.hidden = true; };
    const paintAmountList = () => {
      const options = [...quantity.children];
      const shown = Math.min(5, options.length);
      const scrolls = options.length > shown;
      amountTop = Math.max(0, Math.min(options.length - shown, amountTop));
      place(amountList, 305, 68, 50, shown * 22 + 2);
      const rows = options.slice(amountTop, amountTop + shown).map(option => {
        const row = document.createElement('span');
        row.className = 'lobby-shop-buy-quantity-row';
        row.textContent = option.value;
        row.dataset.value = option.value;
        if (option.value === quantity.value) row.dataset.selected = 'true';
        return row;
      });
      amountList.replaceChildren(...rows);
      if (!scrolls) return;
      const bar = add(amountList, 'span', null, 'lobby-shop-buy-quantity-bar');
      const track = shown * 22 - 32;
      const size = Math.round(track * shown / options.length);
      const thumb = add(bar, 'span', null, 'lobby-shop-buy-quantity-thumb');
      thumb.style.height = `${size}px`;
      thumb.style.top = `${16 + Math.round((track - size) * amountTop / (options.length - shown))}px`;
      add(bar, 'span', null, 'lobby-shop-buy-quantity-up').dataset.step = '-1';
      add(bar, 'span', null, 'lobby-shop-buy-quantity-down').dataset.step = '1';
    };
    const openAmountList = () => {
      const index = [...quantity.children].findIndex(option => option.value === quantity.value);
      amountTop = Math.max(0, index);
      amountList.hidden = false;
      paintAmountList();
    };
    quantity.addEventListener('mousedown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      quantity.focus();
      if (amountList.hidden) openAmountList();
      else closeAmountList();
    }, { signal: lifetime });
    quantity.addEventListener('blur', closeAmountList, { signal: lifetime });
    quantity.addEventListener('keydown', closeAmountList, { signal: lifetime });
    amountList.addEventListener('mousedown', event => {
      event.preventDefault();
      const { value, step } = event.target.dataset ?? {};
      if (step) {
        amountTop += Number(step);
        paintAmountList();
      } else if (event.target.className === 'lobby-shop-buy-quantity-bar') {
        const thumb = amountList.querySelector('.lobby-shop-buy-quantity-thumb').getBoundingClientRect();
        amountTop += event.clientY < thumb.top ? -4 : 4;
        paintAmountList();
      } else if (value) {
        closeAmountList();
        if (quantity.value !== value) {
          quantity.value = value;
          quantity.dispatchEvent(new Event('change'));
        }
      }
    }, { signal: lifetime });
    amountList.addEventListener('wheel', event => {
      event.preventDefault();
      amountTop += Math.sign(event.deltaY) * 3;
      paintAmountList();
    }, { signal: lifetime, passive: false });
    const quoteBar = paint(confirm, art.purchaseBalance, 55, 90);
    const current = field('output', 'gems-before', '', 155, 89, 100, 20);
    const remaining = field('output', 'gems-after', '', 270, 89, 100, 20);
    current.setAttribute('aria-label', '目前 Gems');
    remaining.setAttribute('aria-label', '購買後 Gems');
    const coins = coinLabels(confirm, 'buy-coins', 144, 117, catalog.coinNames);
    const quoteFields = [itemName, symbol, unit, quantity, quoteBar, current, remaining, ...coins.flat()];
    const message = field('p', 'message', '確定要購買這個道具？', 161, 160, 228, 50);
    const yes = field('button', 'yes', 'Yes', 186, 200, 60, 23);
    const no = field('button', 'no', 'No', 296, 200, 60, 23);
    quoteNo = no;
    yes.type = no.type = 'button';

    function paintOwned() {
      const state = categories[category];
      const { selected } = state;
      if (!ownedCount || !selected) return;
      const snapshot = [items, parts, eventCards, weapons][selected.kind];
      const key = ['itemId', 'partId', 'cardId', 'cardId'][selected.kind];
      const count = selected.kind === 4 ? readCharacterCount(session.initialData, selected.id)
        : snapshot?.status === 'ready' ? snapshot.rows.filter(row => row[key] === selected.id).length : null;
      ownedCount.textContent = count === null ? '' : String(count);
      projectedCount.textContent = count === null ? '' : String(count + 1);
      if (selected.kind === 1 && state.showBuy === null && count !== null) state.showBuy = count === 0;
      if (selected.kind === 1 || state.showBuy === false) {
        details.querySelector('#lobby-shop-purchase').hidden = state.showBuy !== true;
      }
    }

    function paintConfirmation() {
      const amount = Number(quantity.value);
      const rest = offer.balance - offer.product.price * amount;
      current.textContent = String(offer.balance);
      remaining.textContent = String(rest);
      remaining.dataset.balance = rest < 0 ? 'insufficient' : offer.product.price > 0 ? 'reduced' : '';
      paintCoinLabels(coins, offer.coinBalances, offer.product.coins, amount);
    }

    function setPurchaseState() {
      const blocked = Boolean(offer) || pending;
      confirm.hidden = !offer;
      if (!offer) closeAmountList();
      chrome.inert = blocked;
      backButton.disabled = blocked;
      for (const drawer of drawers) drawer.panel?.refreshActions?.();
      view.dataset.purchaseState = offer ? 'confirming' : pending ? 'pending' : uncertain ? 'uncertain' : 'idle';
      view.dataset.buyQuoteVisual = offer?.keepBuyHover ? 'over' : '';
      chrome.setAttribute('aria-busy', String(pending));
    }

    function clearQuoteBuyHover() {
      if (!offer?.keepBuyHover) return;
      offer.keepBuyHover = false;
      view.dataset.buyQuoteVisual = '';
    }

    // The original locks the panel's input while the SimpleButton leaves its over frame on rollout.
    view.addEventListener('pointermove', ({ clientX, clientY }) => {
      if (!offer?.keepBuyHover) return;
      const bounds = offer.trigger.getBoundingClientRect();
      if (clientX < bounds.left || clientX >= bounds.right || clientY < bounds.top || clientY >= bounds.bottom) {
        clearQuoteBuyHover();
      }
    }, { signal: lifetime });
    view.addEventListener('pointerleave', clearQuoteBuyHover, { signal: lifetime });

    function mayQuote(product, coinBalances) {
      const state = session.getLobbyShopPurchaseState?.();
      return !uncertain && state !== 'uncertain' && state !== 'pending' && Number.isSafeInteger(balance)
        && (!(product.kind === 3 || product.category === 'premium') || coinBalances !== null);
    }

    function beginPurchase(product, trigger, event) {
      const coinBalances = readCoinBalances(session);
      if (leaving || offer || pending || drawerOpen() || trigger.disabled || trigger.hidden || !mayQuote(product, coinBalances)) return;
      playBackClick();
      const isPremium = product.category === 'premium';
      const single = product.kind === 1 && !isPremium;
      offer = { product, trigger, balance, coinBalances, keepBuyHover: (single || isPremium || product.kind >= 3) && event.detail > 0 };
      confirm.dataset.mode = single ? 'single' : 'quantity';
      for (const node of quoteFields) node.hidden = single;
      place(message, single ? 13 : 161, single ? 60 : 160, 228, 50);
      place(yes, single ? 40 : 186, single ? 100 : 200, 60, 23);
      place(no, single ? 150 : 296, single ? 100 : 200, 60, 23);
      if (!single) {
        itemName.textContent = product.name;
        const values = shopBuyQuantities(balance, product.price, coinBalances, product.coins);
        quantity.replaceChildren(...values.map(amount => new Option(String(amount), String(amount))));
        quantity.value = '1';
        closeAmountList();
        paintConfirmation();
      }
      setPurchaseState();
      no.focus({ preventScroll: true });
    }

    function restorePurchaseFocus(product, trigger) {
      const focus = trigger.hidden ? view.querySelector(`#lobby-shop-product-${product.kind}-${product.id}`) ?? title
        : trigger.disabled ? title : trigger;
      focus.focus({ preventScroll: true });
      return focus;
    }

    function presentPurchaseResult(product, trigger, announce, message) {
      if (lifetime.aborted) return;
      const document = view.ownerDocument;
      const activeAlert = announce && document.querySelector('#login-alert[open]');
      if (activeAlert) {
        // A validation alert from the open Friend drawer may already occupy the shared dialog.
        activeAlert.addEventListener('close', () => presentPurchaseResult(product, trigger, announce, message), {
          once: true, signal: lifetime,
        });
        return;
      }
      const drawer = view.querySelector('dialog[open]');
      const focused = document.activeElement;
      const focus = drawer?.contains(focused) ? focused
        : drawer?.querySelector('button[id$="-close"]') ?? restorePurchaseFocus(product, trigger);
      announce?.({ message, focus, signal: lifetime });
    }

    function cancelPurchase() {
      if (!offer || drawerOpen()) return;
      const { product, trigger } = offer;
      offer = undefined;
      playBackClick();
      setPurchaseState();
      restorePurchaseFocus(product, trigger);
    }

    async function submitPurchase() {
      if (!offer || pending || drawerOpen() || quickItemPending || session.getLobbyFriendWriteState?.() === 'pending') return;
      const { product, trigger, balance: quotedBalance, coinBalances } = offer;
      const isItem = product.kind === 0;
      const isPart = product.kind === 1;
      const isPremium = product.category === 'premium';
      const quantityQuoted = confirm.dataset.mode === 'quantity';
      const amount = quantityQuoted ? Number(quantity.value) : 1;
      if (quantityQuoted && !shopBuyQuantities(quotedBalance, product.price, coinBalances, product.coins).includes(amount)) return;
      offer = undefined;
      pending = true;
      // The premium and slot-card Yes handlers do not play the ordinary Item cue.
      if (isItem && !isPremium) playBackClick();
      setPurchaseState();
      let error;
      let accepted = false;
      try {
        const key = isItem ? 'itemId' : isPart ? 'partId' : 'cardId';
        const cost = { [key]: product.id, unitPrice: product.price };
        // The Premium quote shows the chosen count, but the original CS23 sends one part by ID.
        if (!isPart) cost.quantity = amount;
        if (product.kind === 3 || isPremium) cost.coins = product.coins;
        await session[shopBuyers[product.kind]](cost, { signal: lifetime });
        accepted = true;
      } catch (reason) {
        error = reason;
        uncertain = reason?.kind === 'lobby-shop-uncertain';
      }
      if (lifetime.aborted) return;
      pending = false;
      setPurchaseState();
      if (deferredFriendCheck) checkFriendClose();
      // The session publishes the actual Ruby inventory rows and balance. No count is synthesized.
      items = session.readAvatarItems?.();
      parts = session.readAvatarParts?.();
      eventCards = session.readLobbyEventCards?.();
      weapons = session.readLobbyWeaponCards?.();
      balance = session.initialData?.avatar?.gems;
      // Premium offUse handles Part and Event receipts (InventorySet.TYPE_EVENT is 3).
      if (accepted && isPremium && (isPart || product.kind === 2)) categories[category].showBuy = false;
      paintGems();
      paintOwned();
      trigger.disabled = !mayQuote(product, readCoinBalances(session));
      if (accepted) {
        // SC27 and SC44 open one Alerter. SC30 and SC31 update the card count.
        presentPurchaseResult(product, trigger, isItem || isPart ? onPurchaseSuccess : undefined, `獲得了${product.name}`);
      } else {
        const refusal = error?.kind === 'lobby-shop-rejected'
          ? { 20: '所持GEM或硬幣不足', 22: '已經取得過的裝備' }[error.code] : undefined;
        const message = refusal ?? (uncertain ? '無法確認購買結果，請查看所持品。' : '暫時無法完成購買。');
        presentPurchaseResult(product, trigger, onPurchaseError, message);
      }
    }

    listen(no, cancelPurchase);
    listen(yes, () => { void submitPurchase(); });
    quantity.addEventListener('change', () => {
      if (offer && confirm.dataset.mode === 'quantity') paintConfirmation();
    }, { signal: lifetime });
    const firstQuoteControl = () => confirm.dataset.mode === 'single' ? yes : quantity;
    confirm.addEventListener('keydown', event => {
      const first = firstQuoteControl();
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelPurchase();
      } else if (event.key === 'Tab' && ((event.shiftKey && event.target === first) || (!event.shiftKey && event.target === no))) {
        event.preventDefault();
        const next = event.shiftKey ? sidebar.at(-1) : sidebar[0];
        next.focus();
      }
    }, { signal: lifetime });
    for (const [index, trigger] of sidebar.entries()) {
      trigger.addEventListener('keydown', event => {
        if (!offer) return;
        if (event.key === 'Tab') {
          event.preventDefault();
          const neighbour = sidebar[index + (event.shiftKey ? -1 : 1)];
          (neighbour ?? (event.shiftKey ? no : firstQuoteControl())).focus();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          cancelPurchase();
        }
      }, { signal: lifetime });
    }
    session.subscribeAvatarItems?.(snapshot => {
      items = snapshot;
      paintOwned();
    }, { signal: lifetime });
    session.subscribeAvatarParts?.(snapshot => {
      parts = snapshot;
      paintOwned();
    }, { signal: lifetime });
    session.subscribeLobbyEventCards?.(snapshot => {
      eventCards = snapshot;
      paintOwned();
    }, { signal: lifetime });
    session.subscribeLobbyWeaponCards?.(snapshot => {
      weapons = snapshot;
      paintOwned();
    }, { signal: lifetime });

    function paintGems() {
      const selected = categories[category].selected;
      const known = selected && Number.isSafeInteger(balance);
      beforeGems.textContent = known ? String(balance) : '';
      const remaining = known ? balance - selected.price : null;
      afterGems.textContent = remaining === null ? '' : String(remaining);
      afterGems.dataset.balance = remaining === null ? '' : remaining < 0 ? 'insufficient' : remaining < balance ? 'reduced' : '';
      paintCoinLabels(walletCoins, selected ? readCoinBalances(session) : null, selected?.coins, 1);
    }
    session.subscribeAvatar?.(snapshot => {
      balance = snapshot?.gems;
      paintGems();
      if (categories[category].selected?.kind === 4) paintOwned();
      const { deckCollection, deckChoices } = session.initialData ?? {};
      if (deckCollection !== nextCollection || deckChoices !== nextDecks) {
        nextCollection = deckCollection;
        nextDecks = deckChoices;
        repaintCharacterFaces();
      }
    }, { signal: lifetime });

    function repaintCharacterFaces() {
      for (const canvas of view.querySelectorAll('canvas.lobby-shop-canvas')) characterFaces.get(canvas)?.();
    }

    function prepareCharacterNextGrowth() {
      if (requestedNext) return;
      requestedNext = true;
      const ids = catalog.products.filter(product => product.kind === 4).map(product => product.id);
      void loadCharacterNextGrowthCatalog(ids, lifetime).then(definitions => {
        if (lifetime.aborted) return;
        nextCards = definitions;
        repaintCharacterFaces();
      }).catch(() => {});
    }

    function rows(state) {
      return catalog.products.filter(p => p.category === category && p.subtab === state.subtab);
    }

    function preview(parent, product, x, y, scale, signal) {
      const definition = product.kind === 0 ? inventory.items[product.id] : inventory.parts[product.id];
      if (product.kind < 2 && definition?.icon) {
        paint(parent, definition.icon, x, y, scale);
      } else if (product.kind === 4 || product.kind === 2 || product.kind === 3) {
        const card = add(parent, 'div', null, 'lobby-shop-card');
        place(card, x, y, 168 * scale, 240 * scale);
        const face = product.kind === 4 ? undefined : art.cardFrames?.[product.color ?? 0];
        if (face) paint(card, face, 0, 0, scale);
        if (product.kind === 3) {
          const icon = art.weapons?.[product.weaponImage];
          if (icon) paint(card, icon, 83 * scale, 100 * scale, scale);
          else void loadDeckWeaponIcon(product.weaponImage, signal).then(fallback => {
            if (!fallback?.file || !card.isConnected || signal?.aborted) return;
            const painted = paint(card, fallback, 83 * scale, 100 * scale, scale);
            card.insertBefore(painted, card.querySelector('.lobby-shop-card-name'));
          }).catch(() => {});
        }
        if (product.kind === 3 || product.kind === 2) {
          const label = add(card, 'span', null, 'lobby-shop-card-name');
          label.textContent = product.name;
          place(label, 0, 5 * scale, 164 * scale, 18 * scale);
          label.style.fontSize = `${12 * scale}px`;
          const description = add(card, 'span', null, 'lobby-shop-card-caption');
          description.textContent = product.caption;
          place(description, 15 * scale, 180 * scale, 144 * scale, 60 * scale);
          description.style.fontSize = `${10 * scale}px`;
        }
        if (product.kind === 2 && art.events?.[product.id]) {
          const actionBase = { x: 56, y: 57, width: 56, height: 86, url: '/source-login/battle-card-art/action-front.png' };
          paint(card, actionBase, 0, 0, scale);
          paint(card, art.events[product.id], 0, 0, scale);
          if (product.color > 0) {
            const star = { x: 10, y: 9, width: 10, height: 10, url: `/source-login/card-art/star-${product.color}.png` };
            paint(card, star, 0, 0, scale);
          }
        } else if (product.kind !== 3) {
          const canvas = add(card, 'canvas', null, 'lobby-shop-canvas');
          canvas.setAttribute('aria-hidden', 'true');
          if (product.kind === 4) {
            place(canvas, 0, 0, 168 * scale, 240 * scale);
            const paintCharacter = () => {
              const nextGrowth = readCharacterNextGrowth(session.initialData, nextCards.get(product.id));
              void renderCharacterCard(canvas, product.character, {
                signal, nextGrowth, nextGrowthScale: nextGrowth ? scale : undefined,
              });
            };
            characterFaces.set(canvas, paintCharacter);
            paintCharacter();
            prepareCharacterNextGrowth();
          } else {
            place(canvas, 56 * scale, 57 * scale, 56 * scale, 86 * scale);
            void renderActionCard(canvas, product.action, { signal });
          }
        }
      }
    }

    function render(pagerFocus) {
      drawScope?.abort();
      drawScope = new AbortController();
      const signal = AbortSignal.any([lifetime, drawScope.signal]);
      const state = categories[category];
      const isPremium = category === 'premium';
      view.dataset.category = category;
      paintGems();
      for (const [key, button] of outer) button.setAttribute('aria-pressed', String(key === category));
      subtabs.replaceChildren();
      const config = display[category];
      const tabs = config.subtabs?.map((label, kind) => ({ label, kind }))
        ?? inventory.tabs[config.inventory].map(({ label, kind }) => ({ label, kind: kind % 10 }));
      for (const [index, { label, kind }] of tabs.entries()) {
        const subtab = art.inner[index];
        const button = control(subtabs, `lobby-shop-subtab-${index}`, label, subtab, { signal, fps: sourceFps });
        button.setAttribute('aria-pressed', String(kind === state.subtab));
        const text = add(subtabs, 'span', null, 'lobby-shop-subtab-label');
        text.textContent = label;
        place(text, ...subtab.label);
        button.addEventListener('click', () => {
          if (leaving || state.subtab === kind) return;
          state.subtab = kind;
          state.selected = null;
          state.page = 0;
          playBackClick();
          render();
          view.querySelector(`#lobby-shop-subtab-${index}`).focus({ preventScroll: true });
        }, { signal });
      }
      const filtered = rows(state);
      const last = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
      for (const key of ['first', 'previous']) pager[key].hidden = state.page === 0;
      for (const key of ['next', 'last']) pager[key].hidden = state.page === last;
      if (pagerFocus && pager[pagerFocus].hidden) subtabs.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      products.replaceChildren();
      products.dataset.page = String(state.page);
      products.dataset.total = String(filtered.length);
      for (const [index, product] of filtered.slice(state.page * pageSize, (state.page + 1) * pageSize).entries()) {
        const x = grid.x + index % grid.columns * grid.step;
        const y = grid.y + Math.floor(index / grid.columns) * grid.step;
        const id = `lobby-shop-product-${product.kind}-${product.id}`;
        const selected = product === state.selected;
        const cost = price(product, catalog.coinNames);
        const button = control(products, id, `${product.name} ${cost}`, art.tile, { offsetX: x, offsetY: y });
        button.setAttribute('aria-pressed', String(selected));
        const [iconX, iconY, scale] = product.kind === 0 ? [44, 44, 0.5]
          : product.kind === 1 ? [12, 12, 0.5] : [23, 13, 0.25];
        preview(button, product, iconX, iconY, scale, signal);
        if (product.coins.some(value => value > 0)) paint(button, art.coinPrice, 3, 74);
        const amount = add(button, 'span', null, 'lobby-shop-price');
        amount.textContent = isPremium || product.price > 0 ? `${product.price}Gems` : cost;
        button.addEventListener('click', () => {
          if (leaving || selected) return;
          state.selected = product;
          state.showBuy = null;
          playBackClick();
          render();
          view.querySelector(`#${id}`).focus({ preventScroll: true });
        }, { signal });
      }
      details.replaceChildren();
      ownedCount = projectedCount = undefined;
      details.hidden = !state.selected;
      const selected = state.selected;
      if (!selected) {
        delete details.dataset.product;
        return;
      }
      details.dataset.product = `${selected.kind}-${selected.id}`;
      const name = add(details, 'p', 'lobby-shop-product-name');
      name.textContent = selected.name;
      const caption = add(details, 'p', 'lobby-shop-product-caption');
      caption.textContent = selected.caption;
      ownedCount = add(details, 'p', 'lobby-shop-product-owned');
      ownedCount.setAttribute('aria-label', '所持數量');
      projectedCount = add(details, 'p', 'lobby-shop-product-projected-count');
      projectedCount.setAttribute('aria-label', '購買一件後的數量');
      // ShopItemListPanel and its Body and SlotCard subclasses always write "-" to both rows; only
      // the card branch of ShopPremiumListPanel leaves them empty.
      if (!isPremium || selected.kind < 2) {
        add(details, 'p', 'lobby-shop-product-time').textContent = '-';
        add(details, 'p', 'lobby-shop-product-timing').textContent = '-';
      }
      const [x, y, scale] = selected.kind === 0 ? [384, 480, 1]
        : selected.kind === 1 ? [320, 416, 1] : [341, 420, 0.5];
      preview(details, selected, x, y, scale, signal);
      const gemOnly = selected.kind !== 3 && selected.price > 0 && selected.coins.every(count => count === 0);
      const coinWeapon = selected.kind === 3 && selected.coins[5] === 0 && selected.coins.some(count => count > 0);
      const exOnly = isPremium && selected.price === 0 && selected.coins[5] > 0
        && selected.coins.slice(0, 5).every(count => count === 0);
      const supported = (gemOnly || coinWeapon || exOnly) && typeof session[shopBuyers[selected.kind]] === 'function';
      const over = { ...art.purchase, file: 'purchase-over.png' };
      const buy = control(details, 'lobby-shop-purchase', supported ? '購買' : '購買（尚未開放）', {
        hit: [art.purchase.x, art.purchase.y, art.purchase.width, art.purchase.height],
        up: art.purchase, over, down: over,
      });
      buy.disabled = !supported || !mayQuote(selected, readCoinBalances(session));
      if (supported) buy.addEventListener('click', event => beginPurchase(selected, buy, event), { signal });
      paintOwned();
    }
    render();
  }

  function unavailable() {
    if (lifetime.aborted) return;
    view.dataset.state = 'unavailable';
    error.hidden = false;
    error.textContent = '暫時無法載入商店。';
  }

  async function initialize() {
    if (lifetime.aborted) return false;
    try {
      // AvatarView starts loading its portrait independently of the sidebar controls.
      void mountAvatarLayer(avatar, { session, signal: lifetime, idPrefix: 'lobby-shop' }).catch(() => {});
      const productData = Promise.all([readJson('catalog.json', lifetime), loadItemInventoryData(lifetime)]).catch(() => null);
      const art = await readJson('index.json', lifetime);
      if (lifetime.aborted) return false;
      paintShopFrame(art);
      const sidebar = mountDrawers();
      void productData.then(data => {
        if (lifetime.aborted) return;
        if (!data) return unavailable();
        build(art, sidebar, ...data);
        view.dataset.state = 'ready';
      }).catch(unavailable);
      return true;
    } catch {
      unavailable();
      return false;
    }
  }

  return { ready: initialize(), dispose };
}
