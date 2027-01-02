import { mountAvatarLayer } from './avatar-layer.js';
import { playBackClick } from './bgm.js';
import { mountBlueScrollBar } from './blue-scrollbar.js';
import { renderActionCard } from './battle-card.js';
import { renderCharacterCard } from './character-card.js';
import { loadCharacterNextGrowthCatalog, readCharacterNextGrowth } from './character-card-next.js';
import { formatPartDuration, loadItemInventoryData } from './item-inventory-data.js';
import { renderLobbyAvatar } from './lobby-avatar.js';
import { loadDeckWeaponIcon } from './lobby-deck-slot-card.js';
import { focusForKeyboard, openDialog } from './input-focus.js';
import { artUrl } from './hd-art.js';

const artPath = new URL('./lobby-shop-art/', import.meta.url);
const display = {
  items: { title: '道具', inventory: 'items' },
  cards: { title: '卡片', subtabs: ['人物卡', '武器', '裝備', '事件'] },
  body: { title: '身體', inventory: 'body' },
  clothes: { title: '衣裝', inventory: 'clothes' },
  accessories: { title: '配件', inventory: 'accessories' },
  premium: { title: 'Premium', subtabs: ['道具', '零部件', '卡片', 'ETC'] },
};
const gemFormat = new Intl.NumberFormat('en-US');
const originalAmounts = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100];
const coinCardIds = [10001, 10002, 10003, 10004, 10005, 10011];
// Original purchase balance artwork, in the same order as the catalogue's coin names.
const shopCoinIcons = [
  { crop: [86, 30, 12, 12] },
  { crop: [158, 30, 12, 12] },
  { crop: [230, 30, 12, 12] },
  { crop: [302, 30, 12, 12] },
  { crop: [374, 27, 16, 15], shape: 'lobby-shop-platinum-icon' },
  { crop: [5, 27, 18, 18], shape: 'lobby-shop-stamp-icon' },
];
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

function paint(parent, layer, offsetX = 0, offsetY = 0, scale = 1) {
  const { atlas } = layer;
  const image = add(parent, atlas ? 'span' : 'img', null, 'lobby-shop-art');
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
    image.src = artUrl(url);
  }
  place(image, layer.x * scale + offsetX, layer.y * scale + offsetY, layer.width * scale, layer.height * scale);
  return image;
}

// Crop a section of the authored panel without including the controls baked into its other sections.
function paintSlice(parent, layer, classes, [x, y, width, height]) {
  const slice = add(parent, 'span', null, `lobby-shop-slice ${classes}`);
  slice.dataset.frameKeep = '';
  const image = add(slice, 'img', null, 'lobby-shop-art');
  image.alt = '';
  image.draggable = false;
  image.src = artUrl(new URL(layer.file, artPath).href);
  Object.assign(image.style, {
    left: `${-100 * x / width}%`, top: `${-100 * y / height}%`,
    width: `${100 * layer.width / width}%`, height: `${100 * layer.height / height}%`,
  });
}

function shopButton(parent, id, label) {
  const button = add(parent, 'button', id, 'item-layout-button');
  button.type = 'button';
  button.textContent = label;
  return button;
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
    product.price > 0 ? `${gemFormat.format(product.price)} Gems` : null,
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

function amountText(amount) {
  return Number.isSafeInteger(amount) ? gemFormat.format(amount) : '—';
}

function addChangeArrow(parent) {
  add(parent, 'span', null, 'lobby-shop-change-arrow').setAttribute('aria-hidden', 'true');
}

function addCurrencyIcon(label, { name, art, icon }) {
  if (icon) {
    paintSlice(label, art, `lobby-shop-currency-icon ${icon.shape ?? 'lobby-shop-coin-icon'}`, icon.crop);
  } else if (name === 'Gems') {
    add(label, 'span', null, 'lobby-shop-currency-icon lobby-shop-gem-icon').setAttribute('aria-hidden', 'true');
  }
}

function addCurrencyName(row, currency) {
  const label = add(row, 'dt', null, 'lobby-shop-currency-name');
  addCurrencyIcon(label, currency);
  add(label, 'span').textContent = currency.name;
}

function createBalanceStrip(parent, id, currencies, footer = false) {
  const strip = add(parent, 'div', id, 'lobby-shop-balance-strip');
  if (footer) strip.classList.add('item-layout-pane-footer');
  strip.setAttribute('role', 'region');
  strip.setAttribute('aria-label', '購買前後的餘額');
  const gems = add(strip, 'dl', null, 'lobby-shop-balance-gems');
  const coins = add(strip, 'dl', null, 'lobby-shop-balance-coins');
  coins.tabIndex = 0;
  const values = currencies.map((currency, index) => {
    const row = add(index === 0 ? gems : coins, 'div', null, 'lobby-shop-balance-row');
    const label = add(row, 'dt', null, 'lobby-shop-currency-name');
    label.title = currency.name;
    addCurrencyIcon(label, currency);
    add(label, 'span', null, 'sr-only').textContent = currency.name;
    const pair = add(row, 'dd');
    const before = add(pair, 'span');
    addChangeArrow(pair);
    const after = add(pair, 'strong');
    return { before, after };
  });
  // The original strip puts the EX stamp before the five monster coins.
  coins.prepend(coins.lastElementChild);
  return (product, quantity, balances) => {
    const costs = product ? [product.price, ...product.coins] : [];
    for (const [index, { before, after }] of values.entries()) {
      const current = balances[index];
      const total = (costs[index] ?? 0) * quantity;
      const remaining = Number.isSafeInteger(current) ? current - total : null;
      before.textContent = amountText(current);
      after.textContent = product ? amountText(remaining) : '';
      after.dataset.balance = remaining < 0 ? 'insufficient' : remaining !== null && total > 0 ? 'reduced' : '';
      before.setAttribute('aria-label', `持有 ${amountText(current)}`);
      after.setAttribute('aria-label', product ? `消耗 ${amountText(total)}，剩餘 ${amountText(remaining)}` : '');
    }
  };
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

export function mountLobbyShop(host, { session, signal, onBack, onPurchaseError, onPurchaseSuccess } = {}) {
  const scope = new AbortController();
  const lifetime = scope.signal;
  // ShopView checks the EX coin count when the scene is constructed. Spenders use the Binder below.
  const exCoin = coinCardIds.at(-1);
  const showPremium = readCoinBalances(session)?.at(-1) > 0
    || session.initialData?.deckChoices?.some(deck => deck.cards?.some(card => card.cardId === exCoin));
  const view = add(host, 'section', 'lobby-shop', 'item-layout');
  view.setAttribute('aria-labelledby', 'lobby-shop-title');
  view.dataset.state = 'loading';
  const scene = add(view, 'div', 'lobby-shop-backdrop', 'item-layout-scene');
  const avatar = add(scene, 'div', null, 'avatar-layer');
  const chrome = add(scene, 'div', 'lobby-shop-chrome', 'item-layout-content');
  const heading = add(chrome, 'header', 'lobby-shop-heading', 'item-layout-toolbar');
  const title = add(heading, 'h1', 'lobby-shop-title', 'item-layout-title');
  title.textContent = 'ItemShop';
  title.setAttribute('aria-label', '道具商店');
  title.tabIndex = -1;
  const error = add(chrome, 'p', 'lobby-shop-error');
  error.hidden = true;
  error.setAttribute('role', 'status');
  const backButton = add(avatar, 'button', 'lobby-shop-back', 'avatar-topbar-back');
  backButton.type = 'button';
  backButton.setAttribute('aria-label', '返回大廳');
  let leaving = false;
  let drawScope;
  let offer;
  let pending = false;
  function dispose() {
    if (lifetime.aborted) return;
    scope.abort();
    drawScope?.abort();
    signal?.removeEventListener('abort', dispose);
    view.remove();
  }
  const listen = (element, run) => element.addEventListener('click', run, { signal: lifetime });
  listen(backButton, () => {
    if (leaving || backButton.disabled || typeof onBack !== 'function') return;
    leaving = true;
    onBack();
  });
  if (signal?.aborted) dispose();
  else signal?.addEventListener('abort', dispose, { once: true });

  function build(art, catalog, inventory) {
    const categories = Object.fromEntries(Object.keys(display).map(key => [key, {
      subtab: 0, scrollPositions: new Map(), selected: null, purchaseLocked: false,
    }]));
    let category = 'items';
    const characterFaces = new WeakMap();
    let nextCards = new Map();
    let requestedNext = false;
    let nextCollection = session.initialData?.deckCollection;
    let nextDecks = session.initialData?.deckChoices;
    let wardrobe;
    let fittingPartIds = null;
    let fittingRevision = 0;
    let portraitKey;
    let portraitRequest;
    let detailRequest;
    const outer = new Map();
    const partTiles = [];
    const currencies = [
      { name: 'Gems' },
      ...catalog.coinNames.map((name, index) => ({ name, art: art.purchaseBalance, icon: shopCoinIcons[index] })),
    ];
    const categoriesNav = add(heading, 'nav', 'lobby-shop-categories', 'item-layout-tabs');
    categoriesNav.setAttribute('aria-label', '商品分類');
    for (const [key, { title: label }] of Object.entries(display)) {
      if (key === 'premium' && !showPremium) continue;
      const button = shopButton(categoriesNav, `lobby-shop-tab-${key}`, label);
      outer.set(key, button);
      listen(button, () => {
        if (leaving || category === key) return;
        playBackClick();
        const state = categories[category];
        state.scrollPositions.set(state.subtab, products.scrollTop);
        category = key;
        render();
      });
    }
    const workspace = add(chrome, 'div', 'lobby-shop-workspace', 'item-layout-columns');
    const catalogPanel = add(workspace, 'section', 'lobby-shop-catalog', 'item-layout-pane');
    catalogPanel.setAttribute('aria-label', '商品列表');
    const subtabs = add(catalogPanel, 'nav', 'lobby-shop-subtabs', 'item-layout-subtabs');
    subtabs.setAttribute('aria-label', '商品子分類');
    const collection = add(catalogPanel, 'div', 'lobby-shop-collection', 'item-layout-scroll');
    const products = add(collection, 'div', 'lobby-shop-products', 'item-layout-grid');
    products.setAttribute('role', 'region');
    products.setAttribute('aria-label', '商品');
    products.tabIndex = 0;
    const syncProductsScroll = mountBlueScrollBar(products, { signal: lifetime });
    const emptyProducts = add(collection, 'p', null, 'item-layout-list-status');
    emptyProducts.setAttribute('role', 'status');
    emptyProducts.textContent = '此分類目前沒有商品。';
    const paintCatalogueBalances = createBalanceStrip(catalogPanel, 'lobby-shop-catalog-balances', currencies, true);
    const sidebar = add(workspace, 'div', 'lobby-shop-sidebar', 'item-layout-sidebar');
    const details = add(sidebar, 'section', 'lobby-shop-details', 'item-layout-info');
    details.setAttribute('aria-label', '商品詳情');
    const detailBody = add(details, 'div', 'lobby-shop-detail-body', 'item-layout-detail');
    const detailActions = add(details, 'div', 'lobby-shop-detail-actions', 'item-layout-actions');
    const walletButton = shopButton(detailActions, 'lobby-shop-wallet-button', '錢包');
    walletButton.setAttribute('aria-haspopup', 'dialog');
    const buy = shopButton(detailActions, 'lobby-shop-purchase', '購買');
    buy.disabled = true;
    listen(buy, event => {
      const { selected } = categories[category];
      if (selected) beginPurchase(selected, buy, event);
    });
    const portraitDock = add(sidebar, 'div', 'lobby-shop-portrait', 'item-layout-portrait');
    const portraitViewport = add(portraitDock, 'div', 'lobby-shop-portrait-viewport', 'item-layout-portrait-art');
    const portrait = add(portraitViewport, 'canvas', 'lobby-shop-fitting-avatar');
    const framingPartIds = [...(session.initialData.avatar?.equippedPartIds ?? [])];
    const fittingStatus = add(portraitDock, 'div', 'lobby-shop-fit-status');
    fittingStatus.hidden = true;
    const resetFitting = shopButton(fittingStatus, 'lobby-shop-fit-reset', '');
    resetFitting.lang = 'en';
    resetFitting.setAttribute('aria-label', 'Reset fitting');
    const fittingLabel = add(fittingStatus, 'span', 'lobby-shop-fit-label');
    fittingLabel.setAttribute('role', 'status');
    add(fittingLabel, 'span', null, 'sr-only').textContent = '試穿中';
    paintSlice(fittingLabel, art.background, 'lobby-shop-fit-art', [495, 632, 74, 24]);
    listen(resetFitting, () => {
      if (leaving || fittingPartIds === null) return;
      fittingRevision += 1;
      fittingPartIds = null;
      playBackClick();
      paintPortrait();
      focusForKeyboard(products.querySelector('[aria-pressed="true"]') ?? outer.get(category));
    });
    const wallet = add(view, 'dialog', 'lobby-shop-wallet', 'message-dialog');
    wallet.setAttribute('aria-labelledby', 'lobby-shop-wallet-title');
    add(wallet, 'h2', 'lobby-shop-wallet-title').textContent = '錢包';
    const walletBody = add(wallet, 'div', null, 'message-dialog-body');
    add(walletBody, 'span', null, 'message-dialog-flourishes').setAttribute('aria-hidden', 'true');
    const walletMeter = add(walletBody, 'dl', 'lobby-shop-wallet-meter');
    const walletValues = currencies.map(currency => {
      const row = add(walletMeter, 'div');
      addCurrencyName(row, currency);
      return add(row, 'dd');
    });
    const walletForm = add(walletBody, 'form');
    walletForm.method = 'dialog';
    const walletClose = add(walletForm, 'button');
    walletClose.type = 'submit';
    walletClose.textContent = '關閉';
    listen(walletButton, () => {
      if (!leaving && !pending && !offer && !wallet.open) openDialog(wallet);
    });
    wallet.addEventListener('close', () => focusForKeyboard(walletButton), { signal: lifetime });
    let balance = session.initialData.avatar?.gems;
    // ShopView.createItemData shows ShopItemListPanel, whose BaseItemListPanel.init sorts the shared items.
    let items = session.sortAvatarItems?.() ?? session.readAvatarItems?.();
    let parts = session.readAvatarParts?.();
    let eventCards = session.readLobbyEventCards?.();
    let weapons = session.readLobbyWeaponCards?.();
    let ownedCount;
    let projectedCount;
    let caption;
    let moreCaption;
    let showpieceArt;
    let uncertain = session.getLobbyShopPurchaseState?.() === 'uncertain';
    view.dataset.purchaseState = uncertain ? 'uncertain' : 'idle';

    const captionDialog = add(view, 'dialog', 'lobby-shop-caption-dialog', 'message-dialog');
    captionDialog.setAttribute('aria-labelledby', 'lobby-shop-caption-title');
    captionDialog.setAttribute('aria-describedby', 'lobby-shop-caption-message');
    const captionTitle = add(captionDialog, 'h2', 'lobby-shop-caption-title');
    const captionBody = add(captionDialog, 'div', null, 'message-dialog-body');
    add(captionBody, 'span', null, 'message-dialog-flourishes').setAttribute('aria-hidden', 'true');
    const captionMessage = add(captionBody, 'p', 'lobby-shop-caption-message');
    const captionForm = add(captionBody, 'form');
    captionForm.method = 'dialog';
    const captionClose = add(captionForm, 'button');
    captionClose.textContent = '關閉';
    captionClose.type = 'submit';
    const syncCaptionOverflow = () => {
      if (caption && moreCaption) moreCaption.hidden = caption.scrollHeight <= caption.clientHeight + 1;
    };
    const detailSize = new ResizeObserver(() => {
      syncCaptionOverflow();
      if (showpieceArt) showpieceArt.style.zoom = String(showpieceArt.parentElement.clientWidth / 128);
    });
    lifetime.addEventListener('abort', () => detailSize.disconnect(), { once: true });
    view.ownerDocument.fonts?.addEventListener('loadingdone', syncCaptionOverflow, { signal: lifetime });
    captionDialog.addEventListener('close', () => focusForKeyboard(moreCaption), { signal: lifetime });

    const confirm = add(view, 'dialog', 'lobby-shop-buy-confirm', 'message-dialog');
    confirm.setAttribute('aria-labelledby', 'lobby-shop-buy-title');
    confirm.setAttribute('aria-describedby', 'lobby-shop-buy-name lobby-shop-buy-message');
    add(confirm, 'h2', 'lobby-shop-buy-title').textContent = '確認購買';
    const confirmBody = add(confirm, 'div', null, 'message-dialog-body');
    add(confirmBody, 'span', null, 'message-dialog-flourishes').setAttribute('aria-hidden', 'true');
    const quoteContent = add(confirmBody, 'div', 'lobby-shop-buy-content');
    const order = add(quoteContent, 'div', 'lobby-shop-buy-order');
    const itemName = add(order, 'p', 'lobby-shop-buy-name');
    const amountControl = add(order, 'div', 'lobby-shop-buy-amount');
    const amountLabel = add(amountControl, 'label', null, 'sr-only');
    amountLabel.htmlFor = 'lobby-shop-buy-quantity';
    amountLabel.textContent = '數量';
    add(amountControl, 'span').textContent = '×';
    const quantityField = add(amountControl, 'span', 'lobby-shop-buy-quantity-field');
    const quantity = add(quantityField, 'select', 'lobby-shop-buy-quantity');
    add(amountControl, 'span').textContent = '個';
    const singleAmount = add(order, 'span', 'lobby-shop-buy-single');
    singleAmount.textContent = '× 1 個';
    const paintQuoteBalances = createBalanceStrip(quoteContent, 'lobby-shop-buy-meter', currencies);
    add(quoteContent, 'p', 'lobby-shop-buy-message').textContent = '確定要購買這個道具嗎？';
    const actions = add(confirmBody, 'div', 'lobby-shop-buy-actions', 'message-dialog-actions');
    const yes = add(actions, 'button', 'lobby-shop-buy-yes');
    const no = add(actions, 'button', 'lobby-shop-buy-no');
    yes.textContent = '購買';
    no.textContent = '取消';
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
      const gemOnly = selected.kind !== 3 && selected.price > 0 && selected.coins.every(value => value === 0);
      const coinWeapon = selected.kind === 3 && selected.coins[5] === 0 && selected.coins.some(value => value > 0);
      const exOnly = category === 'premium' && selected.price === 0 && selected.coins[5] > 0
        && selected.coins.slice(0, 5).every(value => value === 0);
      const supported = (gemOnly || coinWeapon || exOnly) && typeof session[shopBuyers[selected.kind]] === 'function';
      buy.disabled = !supported || state.purchaseLocked || (selected.kind === 1 && count !== 0)
        || !mayQuote(selected, readCoinBalances(session));
    }

    function paintConfirmation() {
      paintQuoteBalances(offer.product, Number(quantity.value), [offer.balance, ...(offer.coinBalances ?? [])]);
    }

    function setPurchaseState() {
      const blocked = Boolean(offer) || pending;
      chrome.inert = blocked;
      avatar.inert = blocked;
      backButton.disabled = blocked;
      view.dataset.purchaseState = offer ? 'confirming' : pending ? 'pending' : uncertain ? 'uncertain' : 'idle';
      view.dataset.buyQuoteVisual = offer?.keepBuyHover ? 'over' : '';
      chrome.setAttribute('aria-busy', String(pending));
      if (!offer && confirm.open) confirm.close();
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
      if (leaving || offer || pending || trigger.disabled || !mayQuote(product, coinBalances)) return;
      playBackClick();
      const isPremium = product.category === 'premium';
      const single = product.kind === 1;
      offer = { product, trigger, balance, coinBalances, keepBuyHover: (single || isPremium || product.kind >= 3) && event.detail > 0 };
      amountControl.hidden = single;
      singleAmount.hidden = !single;
      itemName.textContent = product.name;
      const values = single ? [1] : shopBuyQuantities(balance, product.price, coinBalances, product.coins);
      quantity.replaceChildren(...values.map(amount => new Option(String(amount), String(amount))));
      quantity.value = '1';
      paintConfirmation();
      setPurchaseState();
      openDialog(confirm);
      quoteContent.scrollTop = 0;
      no.focus({ preventScroll: true });
    }

    function restorePurchaseFocus(product, trigger) {
      const focus = trigger.disabled ? view.querySelector(`#lobby-shop-product-${product.kind}-${product.id}`) ?? title : trigger;
      focusForKeyboard(focus);
      return focus;
    }

    function presentPurchaseResult(product, trigger, announce, message) {
      if (lifetime.aborted) return;
      const document = view.ownerDocument;
      const activeAlert = announce && document.querySelector('#login-alert[open]');
      if (activeAlert) {
        activeAlert.addEventListener('close', () => presentPurchaseResult(product, trigger, announce, message), {
          once: true, signal: lifetime,
        });
        return;
      }
      const focus = restorePurchaseFocus(product, trigger);
      announce?.({ message, focus, signal: lifetime });
    }

    function cancelPurchase() {
      if (!offer) return;
      const { product, trigger } = offer;
      offer = undefined;
      playBackClick();
      setPurchaseState();
      restorePurchaseFocus(product, trigger);
    }

    async function submitPurchase() {
      if (!offer || pending || session.getLobbyFriendWriteState?.() === 'pending') return;
      const { product, trigger, balance: quotedBalance, coinBalances } = offer;
      const isItem = product.kind === 0;
      const isPart = product.kind === 1;
      const isPremium = product.category === 'premium';
      const amount = isPart ? 1 : Number(quantity.value);
      if (!isPart && !shopBuyQuantities(quotedBalance, product.price, coinBalances, product.coins).includes(amount)) return;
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
        // CS23 sends one part by ID, including Premium parts.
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
      // The session publishes the actual Ruby inventory rows and balance. No count is synthesized.
      items = session.readAvatarItems?.();
      parts = session.readAvatarParts?.();
      eventCards = session.readLobbyEventCards?.();
      weapons = session.readLobbyWeaponCards?.();
      balance = session.initialData?.avatar?.gems;
      // Premium offUse handles Part and Event receipts (InventorySet.TYPE_EVENT is 3).
      if (accepted && isPremium && (isPart || product.kind === 2)) categories[category].purchaseLocked = true;
      paintBalances();
      paintOwned();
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
      if (offer && offer.product.kind !== 1) paintConfirmation();
    }, { signal: lifetime });
    confirm.addEventListener('cancel', event => {
      event.preventDefault();
      cancelPurchase();
    }, { signal: lifetime });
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

    function paintBalances() {
      const selected = categories[category].selected;
      const balances = [balance, ...(readCoinBalances(session) ?? [])];
      for (const [index, node] of walletValues.entries()) node.textContent = amountText(balances[index]);
      paintCatalogueBalances(selected, 1, balances);
    }

    function paintEquippedParts(partIds = session.initialData.avatar?.equippedPartIds) {
      const equipped = new Set(partIds ?? []);
      for (const { id, button, marker, label } of partTiles) {
        const isEquipped = equipped.has(id);
        marker.hidden = !isEquipped;
        button.setAttribute('aria-label', isEquipped ? `${label}，已裝備` : label);
      }
    }

    session.subscribeAvatar?.(snapshot => {
      balance = snapshot?.gems;
      paintBalances();
      paintEquippedParts(snapshot?.equippedPartIds);
      paintOwned();
      paintPortrait();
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

    function paintProductIcon(parent, product, size) {
      const definition = product.kind === 0 ? inventory.items[product.id] : inventory.parts[product.id];
      const icon = definition?.icon;
      if (!icon) return;
      const scale = size / Math.max(icon.width, icon.height);
      const width = icon.width * scale;
      const height = icon.height * scale;
      const x = (size - width) / 2;
      const y = (size - height) / 2;
      paint(parent, icon, x - icon.x * scale, y - icon.y * scale, scale);
    }

    function preview(parent, product, x, y, scale, signal) {
      if (product.kind === 4 || product.kind === 2 || product.kind === 3) {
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

    function paintPortrait() {
      const isFitting = fittingPartIds !== null;
      const partIds = fittingPartIds ?? session.initialData.avatar?.equippedPartIds ?? [];
      const key = `${isFitting}/${partIds.join(',')}`;
      if (portraitKey === key || lifetime.aborted) return;
      portraitKey = key;
      portraitRequest?.abort();
      portraitRequest = new AbortController();
      const signal = AbortSignal.any([lifetime, portraitRequest.signal]);
      fittingStatus.hidden = !isFitting;
      portrait.setAttribute('aria-label', isFitting ? '試穿預覽' : '虛擬人物');
      void renderLobbyAvatar(portrait, partIds, {
        signal, arrival: 'none', framingPartIds,
      }).then(result => {
        if (signal.aborted || !result?.reference) return;
        const { frame, reference } = result;
        const style = portrait.style;
        style.setProperty('--portrait-reference-width', reference.width);
        style.setProperty('--portrait-reference-height', reference.height);
        style.setProperty('--portrait-frame-width', frame.width);
        style.setProperty('--portrait-offset-x', frame.x - reference.x - reference.width / 2);
        style.setProperty('--portrait-offset-bottom', reference.y + reference.height - frame.y - frame.height);
      }).catch(() => {});
    }

    function toggleFitting(partId) {
      const revision = fittingRevision;
      wardrobe ??= fetch(new URL('./avatar-catalog.json', import.meta.url), { signal: lifetime })
        .then(response => {
          if (!response.ok) throw new Error('Avatar catalogue unavailable.');
          return response.json();
        }).catch(() => {
          wardrobe = undefined;
          return null;
        });
      void wardrobe.then(catalogue => {
        const part = catalogue?.parts?.[partId];
        if (leaving || lifetime.aborted || revision !== fittingRevision || !Array.isArray(part?.layers)) return;
        const equipped = session.initialData.avatar?.equippedPartIds ?? [];
        const current = fittingPartIds ?? equipped;
        let next;
        if (current.includes(partId)) {
          next = current.filter(id => id !== partId);
        } else {
          const depths = new Set(part.layers.map(layer => layer.depth));
          // Match equipment conflicts by layer, with base bodies in their own slot.
          next = current.filter(id => {
            const existing = catalogue.parts[id];
            if (part.type === 0) return existing?.type !== 0;
            return existing?.type === 0 || !existing?.layers?.some(layer => depths.has(layer.depth));
          });
          next.push(partId);
        }
        fittingPartIds = next.length === equipped.length && next.every(id => equipped.includes(id)) ? null : next;
        paintPortrait();
      });
    }

    function render() {
      drawScope?.abort();
      drawScope = new AbortController();
      const signal = AbortSignal.any([lifetime, drawScope.signal]);
      const state = categories[category];
      const isPremium = category === 'premium';
      view.dataset.category = category;
      for (const [key, button] of outer) button.setAttribute('aria-pressed', String(key === category));
      subtabs.replaceChildren();
      const config = display[category];
      const tabs = config.subtabs?.map((label, kind) => ({ label, kind }))
        ?? inventory.tabs[config.inventory].map(({ label, kind }) => ({ label, kind: kind % 10 }));
      for (const [index, { label, kind }] of tabs.entries()) {
        const button = shopButton(subtabs, `lobby-shop-subtab-${index}`, label);
        button.setAttribute('aria-pressed', String(kind === state.subtab));
        button.addEventListener('click', () => {
          if (leaving || state.subtab === kind) return;
          state.scrollPositions.set(state.subtab, products.scrollTop);
          state.subtab = kind;
          state.selected = null;
          playBackClick();
          render();
          focusForKeyboard(view.querySelector(`#lobby-shop-subtab-${index}`));
        }, { signal });
      }
      const filtered = rows(state);
      products.replaceChildren();
      partTiles.length = 0;
      products.dataset.total = String(filtered.length);
      emptyProducts.hidden = filtered.length > 0;
      // Prepare artwork near the viewport so a long category can scroll without rendering every card at once.
      const tileArt = new Map();
      const tileArtSize = new ResizeObserver(entries => {
        for (const { target, contentRect } of entries) {
          target.firstElementChild.style.zoom = String(Math.min(contentRect.width, contentRect.height) / 64);
        }
      });
      const tileObserver = new IntersectionObserver(entries => {
        if (signal.aborted) return;
        for (const { target, isIntersecting } of entries) {
          if (!isIntersecting) continue;
          const product = tileArt.get(target);
          const stage = add(target, 'span', null, 'lobby-shop-tile-stage');
          if (product.kind < 2) paintProductIcon(stage, product, 64);
          else {
            const scale = 64 / 240;
            preview(stage, product, (64 - 168 * scale) / 2, 0, scale, signal);
          }
          tileArtSize.observe(target);
          tileObserver.unobserve(target);
          tileArt.delete(target);
        }
      }, { root: products, rootMargin: '160px 0px' });
      signal.addEventListener('abort', () => {
        tileObserver.disconnect();
        tileArtSize.disconnect();
      }, { once: true });
      let selectedButton;
      for (const product of filtered) {
        const id = `lobby-shop-product-${product.kind}-${product.id}`;
        const selected = product === state.selected;
        const mixedPrice = product.price > 0 && product.coins.some(value => value > 0);
        const gems = amountText(product.price);
        const cost = mixedPrice ? `${gems} Gems，另需代幣` : price(product, catalog.coinNames);
        const cell = add(products, 'div', null, 'item-layout-cell');
        const button = shopButton(cell, id, '');
        button.classList.add('item-layout-tile');
        const label = `${product.name} ${cost}`;
        button.setAttribute('aria-label', label);
        button.title = `${product.name}｜${cost}`;
        button.setAttribute('aria-pressed', String(selected));
        if (selected) selectedButton = button;
        const graphic = add(button, 'span', null, 'item-layout-tile-icon');
        graphic.setAttribute('aria-hidden', 'true');
        tileArt.set(graphic, product);
        tileObserver.observe(graphic);
        if (product.kind === 1) {
          const marker = add(button, 'span', null, 'item-layout-tile-tag');
          marker.setAttribute('aria-hidden', 'true');
          marker.textContent = 'EQUIP';
          partTiles.push({ id: product.id, button, marker, label });
        }
        const amount = add(button, 'span', null, 'item-layout-tile-amount lobby-shop-price');
        if (mixedPrice) {
          amount.classList.add('lobby-shop-price-mixed');
          const coin = add(amount, 'img', null, 'lobby-shop-price-coin');
          coin.alt = '';
          coin.draggable = false;
          coin.src = artUrl(new URL(art.coinPrice.file, artPath).href);
          add(amount, 'span').textContent = `${gems} Gems`;
        } else if (product.price > 0) {
          addCurrencyIcon(amount, currencies[0]);
          add(amount, 'span').textContent = gems;
        } else {
          const stampOnly = isPremium && product.coins[5] > 0;
          if (stampOnly) addCurrencyIcon(amount, currencies.at(-1));
          add(amount, 'span').textContent = stampOnly ? `×${product.coins[5]}` : cost;
        }
        button.addEventListener('click', () => {
          const changesFitting = product.kind === 1;
          if (leaving || (state.selected === product && !changesFitting)) return;
          playBackClick();
          if (changesFitting) toggleFitting(product.id);
          if (state.selected === product) return;
          selectedButton?.setAttribute('aria-pressed', 'false');
          selectedButton = button;
          button.setAttribute('aria-pressed', 'true');
          state.selected = product;
          state.purchaseLocked = false;
          paintSelection();
        }, { signal });
      }
      paintEquippedParts();
      products.scrollTop = state.scrollPositions.get(state.subtab) ?? 0;
      syncProductsScroll();
      paintSelection();
    }

    function paintSelection() {
      detailRequest?.abort();
      detailRequest = new AbortController();
      const signal = AbortSignal.any([lifetime, detailRequest.signal]);
      const state = categories[category];
      detailBody.replaceChildren();
      detailSize.disconnect();
      caption = moreCaption = showpieceArt = undefined;
      ownedCount = projectedCount = undefined;
      const selected = state.selected;
      detailBody.tabIndex = selected ? 0 : -1;
      buy.disabled = true;
      if (selected) details.dataset.product = `${selected.kind}-${selected.id}`;
      else delete details.dataset.product;
      const slot = add(detailBody, 'div', 'lobby-shop-showpiece-slot', 'item-layout-preview-slot');
      const showpiece = add(slot, 'div', 'lobby-shop-showpiece', 'item-layout-preview');
      showpiece.setAttribute('aria-hidden', 'true');
      const icon = add(showpiece, 'div', null, 'lobby-shop-showpiece-icon');
      const stage = add(icon, 'div', null, 'lobby-shop-showpiece-art');
      showpieceArt = stage;
      detailSize.observe(icon);
      if (selected?.kind < 2) {
        paintProductIcon(stage, selected, 128);
      } else if (selected) {
        const scale = 128 / 240;
        preview(stage, selected, (128 - 168 * scale) / 2, 0, scale, signal);
      }
      const detailText = add(detailBody, 'div', 'lobby-shop-product-text', 'item-layout-detail-paper');
      const header = add(detailText, 'div', 'lobby-shop-product-header', 'item-layout-detail-header');
      add(header, 'span', null, 'item-layout-info-label').textContent = '名字';
      const name = add(header, 'h2', 'lobby-shop-product-name', 'item-layout-name');
      name.textContent = selected?.name ?? '';
      const summary = add(detailText, 'div', 'lobby-shop-product-summary', 'item-layout-summary');
      const stats = add(summary, 'dl', 'lobby-shop-product-stats', 'item-layout-stats');
      function stat(id, label) {
        const row = add(stats, 'div');
        add(row, 'dt', null, 'item-layout-info-label').textContent = label;
        return add(row, 'dd', id);
      }
      const duration = stat('lobby-shop-product-duration', '效果時間');
      const location = stat('lobby-shop-product-location', '使用場所');
      const part = selected?.kind === 1 ? inventory.parts[selected.id] : null;
      if (selected) {
        duration.textContent = part ? formatPartDuration(part, { used: 0 }) : '–';
        location.textContent = '–';
      }
      const stock = stat('lobby-shop-stock', '擁有數');
      ownedCount = add(stock, 'span', 'lobby-shop-product-owned');
      const afterPurchase = add(stock, 'span', null, 'lobby-shop-stock-after');
      addChangeArrow(afterPurchase);
      add(afterPurchase, 'span', null, 'sr-only').textContent = '，購買一件後 ';
      projectedCount = add(afterPurchase, 'span', 'lobby-shop-product-projected-count');
      const effect = add(detailText, 'div', 'lobby-shop-effect', 'item-layout-effect');
      add(effect, 'h3', null, 'item-layout-info-label').textContent = '效果';
      caption = add(effect, 'p', 'lobby-shop-product-caption', 'item-layout-caption');
      caption.textContent = selected?.caption ?? '';
      if (selected?.caption) {
        moreCaption = shopButton(effect, 'lobby-shop-caption-more', '查看全文');
        moreCaption.classList.add('item-layout-effect-more');
        moreCaption.hidden = true;
        moreCaption.setAttribute('aria-haspopup', 'dialog');
        detailSize.observe(caption);
        syncCaptionOverflow();
        moreCaption.addEventListener('click', () => {
          if (leaving || pending || offer || captionDialog.open) return;
          captionTitle.textContent = selected.name;
          captionMessage.textContent = selected.caption;
          openDialog(captionDialog);
        }, { signal });
      }
      detailBody.scrollTop = 0;
      paintBalances();
      paintOwned();
    }
    paintPortrait();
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
      void mountAvatarLayer(avatar, { session, signal: lifetime, idPrefix: 'lobby-shop',
        statusLayout: 'top', statusOnly: true, navigation: [backButton] }).catch(() => {});
      avatar.querySelector('.side-entries')?.remove();
      const productData = Promise.all([readJson('catalog.json', lifetime), loadItemInventoryData(lifetime)]).catch(() => null);
      const art = await readJson('index.json', lifetime);
      if (lifetime.aborted) return false;
      void productData.then(data => {
        if (lifetime.aborted) return;
        if (!data) return unavailable();
        build(art, ...data);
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
