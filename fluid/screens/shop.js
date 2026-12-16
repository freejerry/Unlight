// Item shop: the original shop catalogue, tab art, product tiles, price bar and purchase button in a responsive
// layout. Purchases use the same session calls as source-login/lobby-shop.js (which cannot be imported: bgm.js).
// Added over the original: a scrolling grid instead of 15-tile pages, and a fitting preview that dresses the
// avatar in the selected body/clothes/accessory part (the original's 'Fitting' control had no handler).
import { renderActionCard } from '/source-login/battle-card.js';
import { renderCharacterCard } from '/source-login/character-card.js';
import { loadCharacterNextGrowthCatalog, readCharacterNextGrowth } from '/source-login/character-card-next.js';
import { loadItemInventoryData, paintItemAtlas } from '/source-login/item-inventory-data.js';
import { loadDeckWeaponIcon } from '/source-login/lobby-deck-slot-card.js';
import { renderLobbyAvatar } from '/source-login/lobby-avatar.js';
import { h, clear, fmt } from '../lib/dom.js';
import { onLayout, layout } from '../lib/layout.js';
import { playScene, sound } from '../lib/audio.js';
import { alertDialog } from '../lib/dialog.js';

const SA = '/source-login/lobby-shop-art/';
const DISPLAY = {
  items: { title: '道具', inventory: 'items' },
  cards: { title: '卡片', subtabs: ['人物卡', '武器', '裝備', '事件'] },
  body: { title: '身體', inventory: 'body' },
  clothes: { title: '衣裝', inventory: 'clothes' },
  accessories: { title: '配件', inventory: 'accessories' },
  premium: { title: 'Premium', subtabs: ['道具', '零部件', '卡片', 'ETC'] },
};
const AMOUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100];
const COIN_CARDS = [10001, 10002, 10003, 10004, 10005, 10011];
// Coin faces on purchase-balance.png (448x48): the EX coin sits left of the five monster coins.
const COIN_FACE = [0, 1, 2, 3, 4, 5].map(i => ({ x: i === 5 ? 4 : 82 + 72 * i, y: 26, w: 20, h: 20 }));
const BUYERS = ['buyLobbyShopItem', 'buyLobbyShopPart', 'buyLobbyShopEventCard', 'buyLobbyShopWeaponCard', 'buyLobbyShopCharacterCard'];
const REFUSAL = { 20: '所持GEM或硬幣不足', 22: '已經取得過的裝備' };

async function readJSON(url, signal) {
  const response = await fetch(url, { redirect: 'error', signal });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

export function shopBuyQuantities(balance, unitPrice, coinBalances = [], coinPrices = []) {
  const limits = unitPrice > 0 ? [Math.floor(balance / unitPrice)] : [];
  for (const [index, price] of coinPrices.entries()) if (price > 0) limits.push(Math.floor((coinBalances?.[index] ?? 0) / price));
  const maximum = limits.length ? Math.max(1, Math.min(...limits)) : 1;
  return AMOUNTS.filter(amount => amount <= maximum);
}

export function coinFace(index) {
  const { x, y, w, h: height } = COIN_FACE[index];
  return h('i.s-coin', { 'aria-hidden': 'true', style: { '--x': String(x), '--y': String(y), '--w': String(w), '--h': String(height) } });
}

// Art drawn at its native size inside a box of design pixels: the box scales with --u, the art with --un.
export function nativeBox(node, width, height, scale) {
  Object.assign(node.style, { width: `${width}px`, height: `${height}px` });
  node.classList.add('s-nat-art');
  return h('span.s-nat', { style: { '--w': String(width * scale), '--h': String(height * scale), '--s': String(scale) } }, node);
}

// One original layer (an <img> or a cut from a shared atlas) fitted into a box of `size` design pixels.
export function fitLayer(layer, size) {
  if (!layer) return null;
  const scale = Math.min(size / layer.width, size / layer.height, 1.5);
  if (layer.atlas) {
    const node = h('span');
    paintItemAtlas(node, layer, layer.url, 1);
    return nativeBox(node, layer.width, layer.height, scale);
  }
  return nativeBox(h('img', { src: layer.url, alt: '', draggable: false }), layer.width, layer.height, scale);
}

export async function mountShop(host, { signal, app }) {
  const { session } = app;
  playScene('lobby');
  const [art, catalog, inventory] = await Promise.all([
    readJSON(`${SA}index.json`, signal), readJSON(`${SA}catalog.json`, signal), loadItemInventoryData(signal),
  ]);
  const binderCoins = () => {
    const binder = session.initialData?.deckCollection?.binder;
    return binder ? COIN_CARDS.map(id => binder.filter(row => row.cardId === id).length) : null;
  };
  const exCoin = COIN_CARDS.at(-1);
  const showPremium = binderCoins()?.at(-1) > 0
    || session.initialData?.deckChoices?.some(deck => deck.cards?.some(card => card.cardId === exCoin));
  const state = {
    category: 'items',
    subtabs: Object.fromEntries(Object.keys(DISPLAY).map(key => [key, 0])),
    selected: null,
    pending: false,
    uncertain: session.getLobbyShopPurchaseState?.() === 'uncertain',
    items: session.sortAvatarItems?.() ?? session.readAvatarItems?.(),
    parts: session.readAvatarParts?.(),
    events: session.readLobbyEventCards?.(),
    weapons: session.readLobbyWeaponCards?.(),
    nextCards: new Map(),
    fitting: true,
  };
  const gems = () => session.initialData?.avatar?.gems;

  // ---- Frame -----------------------------------------------------------------------------------------------------
  const gemValue = h('b');
  const coinChips = h('span.s-wallet-coins');
  const header = h('header.s-head', null,
    h('button.btn.ghost.s-back', { type: 'button', on: { click: () => { sound('click'); app.go('lobby'); } } }, '‹ 大廳'),
    h('h1.s-title.display', null, 'ItemShop', h('small', null, '道具商店')),
    h('span.spacer'),
    h('span.s-wallet', null, h('span.s-gem', null, h('i.s-gem-face', { 'aria-hidden': 'true' }), gemValue), coinChips));
  const outer = h('nav.s-outer', { 'aria-label': '分類' });
  const inner = h('nav.s-inner', { 'aria-label': '子分類' });
  const grid = h('div.s-grid', { role: 'listbox', 'aria-label': '商品' });
  const browse = h('section.s-browse', null, outer, inner, h('div.s-grid-scroll', null, grid));
  const detail = h('section.s-detail.glass', null);
  const root = h('div.shop', { dataset: { selected: 'false' } }, header, h('main.s-main', null, browse, detail));
  host.append(root);
  signal.addEventListener('abort', () => root.remove(), { once: true });

  function paintWallet() {
    gemValue.textContent = fmt(gems());
    const coins = binderCoins();
    clear(coinChips);
    if (!coins) return;
    for (const index of [5, 0, 1, 2, 3, 4]) {
      if (index === 5 && !showPremium) continue;
      coinChips.append(h('span.s-coin-chip', { title: catalog.coinNames[index] }, coinFace(index), h('b', null, String(coins[index]))));
    }
  }

  // ---- Tabs -------------------------------------------------------------------------------------------------------
  function tabArt(entry, selected) {
    const frame = selected ? entry.selected : entry.up;
    return h('img', { src: SA + frame.file, alt: '', draggable: false });
  }
  function paintTabs() {
    clear(outer);
    for (const entry of art.outer) {
      if (entry.key === 'premium' && !showPremium) continue;
      const selected = entry.key === state.category;
      outer.append(h('button.s-outer-tab', {
        type: 'button', 'aria-pressed': String(selected), title: DISPLAY[entry.key].title, 'aria-label': DISPLAY[entry.key].title,
        on: { click: () => { if (selected) return; sound('click'); state.category = entry.key; state.selected = null; paint(); } },
      }, tabArt(entry, selected), entry.over ? h('img.over', { src: SA + entry.over.file, alt: '', draggable: false }) : null));
    }
    clear(inner);
    const config = DISPLAY[state.category];
    const tabs = config.subtabs?.map((label, kind) => ({ label, kind }))
      ?? inventory.tabs[config.inventory].map(({ label, kind }) => ({ label, kind: kind % 10 }));
    const frame = art.inner[0];
    for (const { label, kind } of tabs) {
      const count = catalog.products.filter(p => p.category === state.category && p.subtab === kind).length;
      if (!count) continue;
      const selected = kind === state.subtabs[state.category];
      inner.append(h('button.s-inner-tab', {
        type: 'button', 'aria-pressed': String(selected),
        on: { click: () => { if (selected) return; sound('click'); state.subtabs[state.category] = kind; state.selected = null; paint(); } },
      }, h('img', { src: SA + (selected ? frame.selected : frame.up).file, alt: '', draggable: false }),
        h('span', null, label), h('small', null, String(count))));
    }
  }
  function products() {
    const subtab = state.subtabs[state.category];
    return catalog.products.filter(p => p.category === state.category && p.subtab === subtab);
  }
  // Keep the first subtab that has products selected when a category opens.
  function ensureSubtab() {
    const config = DISPLAY[state.category];
    const kinds = (config.subtabs?.map((_, kind) => kind) ?? inventory.tabs[config.inventory].map(({ kind }) => kind % 10))
      .filter(kind => catalog.products.some(p => p.category === state.category && p.subtab === kind));
    if (!kinds.includes(state.subtabs[state.category])) state.subtabs[state.category] = kinds[0] ?? 0;
  }

  // ---- Product faces -----------------------------------------------------------------------------------------------
  const characterFaces = new Set();
  let requestedNext = false;
  function prepareNextGrowth() {
    if (requestedNext) return;
    requestedNext = true;
    const ids = catalog.products.filter(product => product.kind === 4).map(product => product.id);
    void loadCharacterNextGrowthCatalog(ids, signal).then(definitions => {
      state.nextCards = definitions;
      for (const repaint of characterFaces) repaint();
    }).catch(() => {});
  }
  // A card face in original 168x240 coordinates; CSS scales the box with --k.
  function cardFace(product, drawSignal) {
    const card = h('div.s-card');
    const place = (node, x, y, w, height) => Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${height}px` });
    const layer = (sprite, base = SA) => {
      const img = h('img', { src: sprite.url ?? base + sprite.file, alt: '', draggable: false });
      place(img, sprite.x, sprite.y, sprite.width, sprite.height);
      card.append(img);
      return img;
    };
    if (product.kind === 4) {
      const canvas = h('canvas', { width: 168, height: 240 });
      place(canvas, 0, 0, 168, 240);
      card.append(canvas);
      const repaint = () => {
        if (!canvas.isConnected && characterFaces.size > 400) return characterFaces.delete(repaint);
        const nextGrowth = readCharacterNextGrowth(session.initialData, state.nextCards.get(product.id));
        void renderCharacterCard(canvas, product.character, { signal: drawSignal, nextGrowth }).catch(() => {});
      };
      characterFaces.add(repaint);
      drawSignal.addEventListener('abort', () => characterFaces.delete(repaint), { once: true });
      repaint();
      prepareNextGrowth();
      return card;
    }
    const frame = art.cardFrames?.[product.color ?? 0];
    if (frame) layer(frame);
    if (product.kind === 3) {
      const icon = art.weapons?.[product.weaponImage];
      const placeIcon = sprite => {
        const img = layer({ ...sprite, x: 83 + sprite.x, y: 100 + sprite.y }, sprite.url ? '' : SA);
        card.querySelector('.s-card-name')?.before(img);
      };
      if (icon) placeIcon(icon);
      else void loadDeckWeaponIcon(product.weaponImage, drawSignal).then(fallback => {
        if (fallback?.file && card.isConnected) placeIcon({ ...fallback, url: fallback.url ?? fallback.file });
      }).catch(() => {});
    }
    if (product.kind === 2 && art.events?.[product.id]) {
      layer({ x: 56, y: 57, width: 56, height: 86, url: '/source-login/battle-card-art/action-front.png' });
      layer(art.events[product.id]);
      if (product.color > 0) layer({ x: 10, y: 9, width: 10, height: 10, url: `/source-login/card-art/star-${product.color}.png` });
    } else if (product.kind === 2) {
      const canvas = h('canvas', { width: 56, height: 86 });
      place(canvas, 56, 57, 56, 86);
      card.append(canvas);
      void renderActionCard(canvas, product.action, { signal: drawSignal }).catch(() => {});
    }
    const name = h('span.s-card-name', null, product.name);
    place(name, 0, 5, 164, 18);
    const caption = h('span.s-card-caption', null, product.caption);
    place(caption, 15, 180, 144, 60);
    card.append(name, caption);
    return card;
  }
  function face(product, size, drawSignal) {
    if (product.kind === 0) return fitLayer(inventory.items[product.id]?.icon, size);
    if (product.kind === 1) return fitLayer(inventory.parts[product.id]?.icon, size);
    return nativeBox(cardFace(product, drawSignal), 168, 240, size / 240);
  }
  function priceText(product) {
    if (product.price > 0) return `${fmt(product.price)} Gems`;
    return product.coins.map((count, i) => count > 0 ? `${catalog.coinNames[i]}×${count}` : null).filter(Boolean).join(' ');
  }
  function priceNode(product) {
    const parts = [];
    if (product.price > 0) parts.push(h('span.s-price-gem', null, h('i.s-gem-face', { 'aria-hidden': 'true' }), fmt(product.price)));
    for (const [i, count] of product.coins.entries()) {
      if (count > 0) parts.push(h('span.s-price-coin', { title: catalog.coinNames[i] }, coinFace(i), `×${count}`));
    }
    return h('span.s-price', null, parts);
  }

  // ---- Grid ---------------------------------------------------------------------------------------------------------
  let gridScope;
  function paintGrid() {
    gridScope?.abort();
    gridScope = new AbortController();
    const drawSignal = AbortSignal.any([signal, gridScope.signal]);
    clear(grid);
    const size = layout() === 'tall' ? 64 : 76;
    for (const product of products()) {
      const selected = product === state.selected;
      grid.append(h('button.s-tile', {
        type: 'button', role: 'option', 'aria-selected': String(selected), title: product.name,
        'aria-label': `${product.name} ${priceText(product)}`,
        on: { click: () => { if (selected) return; sound('click'); state.selected = product; paintGrid(); paintDetail(); } },
      }, h('img.s-tile-frame', { src: SA + (selected ? art.tile.selected : art.tile.up).file, alt: '', draggable: false }),
        h('span.s-tile-face', null, face(product, size, drawSignal)),
        h('span.s-tile-name', null, product.name),
        priceNode(product)));
    }
  }

  // ---- Fitting room -------------------------------------------------------------------------------------------------
  const avatarCanvas = h('canvas.s-avatar', { width: 290, height: 450, 'aria-hidden': 'true' });
  let drawnParts = '';
  function fittingParts(product) {
    const equipped = session.initialData?.avatar?.equippedPartIds ?? [];
    if (!state.fitting || product?.kind !== 1) return equipped;
    const kind = inventory.parts[product.id]?.kind;
    if (kind === undefined) return equipped;
    return [...equipped.filter(id => inventory.parts[id]?.kind !== kind), product.id];
  }
  function drawAvatar(product) {
    const parts = fittingParts(product);
    const key = parts.join(',');
    if (key === drawnParts) return;
    const first = !drawnParts;
    drawnParts = key;
    void renderLobbyAvatar(avatarCanvas, parts, { signal, arrival: first ? 'fade' : 'none' }).catch(() => {});
  }

  // ---- Detail ---------------------------------------------------------------------------------------------------------
  function owned(product) {
    if (product.kind === 4) {
      const binder = session.initialData?.deckCollection?.binder;
      const decks = session.initialData?.deckChoices;
      if (!binder || !decks?.length || decks.some(deck => !deck.cards)) return null;
      return binder.filter(row => row.cardId === product.id).length
        + decks.flatMap(deck => deck.cards).filter(row => row.cardId === product.id).length;
    }
    const snapshot = [state.items, state.parts, state.events, state.weapons][product.kind];
    const key = ['itemId', 'partId', 'cardId', 'cardId'][product.kind];
    return snapshot?.status === 'ready' ? snapshot.rows.filter(row => row[key] === product.id).length : null;
  }
  function supported(product) {
    const gemOnly = product.kind !== 3 && product.price > 0 && product.coins.every(count => count === 0);
    const coinWeapon = product.kind === 3 && product.coins[5] === 0 && product.coins.some(count => count > 0);
    const exOnly = product.category === 'premium' && product.price === 0 && product.coins[5] > 0
      && product.coins.slice(0, 5).every(count => count === 0);
    return (gemOnly || coinWeapon || exOnly) && typeof session[BUYERS[product.kind]] === 'function';
  }
  function mayQuote(product) {
    const purchase = session.getLobbyShopPurchaseState?.();
    return !state.uncertain && purchase !== 'uncertain' && purchase !== 'pending' && Number.isSafeInteger(gems())
      && (!(product.kind === 3 || product.category === 'premium') || binderCoins() !== null);
  }
  const previewSize = product => (layout() === 'short' ? [90, 90, 112] : layout() === 'tall' ? [120, 120, 200] : [150, 150, 240])[Math.min(2, product.kind)];
  let detailScope;
  function paintDetail() {
    detailScope?.abort();
    detailScope = new AbortController();
    const drawSignal = AbortSignal.any([signal, detailScope.signal]);
    const product = state.selected;
    root.dataset.selected = String(Boolean(product));
    const isPart = product?.kind === 1 || (!product && ['body', 'clothes', 'accessories'].includes(state.category));
    root.dataset.fitting = String(isPart);
    drawAvatar(product);
    clear(detail);
    const head = h('header', null, h('span.display', null, product ? DISPLAY[product.category].title : DISPLAY[state.category].title),
      h('span.spacer'),
      product ? h('button.icon-btn.s-detail-close', { type: 'button', 'aria-label': '關閉',
        on: { click: () => { state.selected = null; paintGrid(); paintDetail(); } } }, '×') : null);
    detail.append(head);
    const stage = h('div.s-stage', null, isPart ? h('div.s-fitting', null, avatarCanvas,
      product ? h('button.btn.ghost.s-fit-toggle', { type: 'button', 'aria-pressed': String(state.fitting),
        on: { click: () => { state.fitting = !state.fitting; paintDetail(); } } }, state.fitting ? '試穿中' : '試穿') : null) : null,
    product && (product.kind !== 1 || !state.fitting) ? h('div.s-preview', null, face(product, previewSize(product), drawSignal)) : null);
    if (!product) {
      detail.append(stage, h('p.s-hint', null, '選擇商品以查看詳細資訊。'));
      return;
    }
    const count = owned(product);
    const plate = (label, value, baked) => h('div.s-plate', null, h(`span.s-plate-label${baked ? '.baked' : ''}`, null, label), h('span.s-plate-value', null, value));
    const info = h('div.s-info', null,
      h('h2.s-name', null, h('span', null, product.name)),
      product.caption ? h('p.s-caption', null, product.caption) : null,
      h('div.s-plates', null,
        plate('擁有數', count === null ? '—' : `${count} ▶ ${count + 1}`, true),
        plate('價格', priceNode(product))));
    const can = supported(product);
    const purchaseArt = h('img', { src: SA + art.purchase.file, alt: '', draggable: false });
    const buy = h('button.s-buy', { type: 'button', 'aria-label': can ? '購買' : '購買（尚未開放）', disabled: !can || !mayQuote(product) || state.pending,
      on: { click: () => void purchase(product) } }, purchaseArt);
    buy.addEventListener('pointerenter', () => { purchaseArt.src = `${SA}purchase-over.png`; });
    buy.addEventListener('pointerleave', () => { purchaseArt.src = SA + art.purchase.file; });
    detail.append(stage, info, h('div.s-actions', null, buy, can ? null : h('small.s-note', null, '此商品尚未開放購買')));
  }

  // ---- Purchase -------------------------------------------------------------------------------------------------------
  async function quote(product) {
    const isPremium = product.category === 'premium';
    const single = product.kind === 1 && !isPremium;
    const balance = gems();
    const coins = binderCoins();
    const quantity = h('select.s-qty', { 'aria-label': '購買數量' },
      (single ? [1] : shopBuyQuantities(balance, product.price, coins, product.coins)).map(n => h('option', { value: String(n) }, String(n))));
    const after = h('div.s-quote-rows');
    const paintQuote = () => {
      const amount = Number(quantity.value);
      clear(after);
      if (product.price > 0 || !product.coins.some(Boolean)) {
        const rest = balance - product.price * amount;
        after.append(h('div.s-quote-row', { dataset: { short: String(rest < 0) } }, h('i.s-gem-face', { 'aria-hidden': 'true' }),
          h('span', null, fmt(balance)), h('span.arrow', null, '▶'), h('b', null, fmt(rest))));
      }
      for (const [i, price] of product.coins.entries()) {
        if (!(price > 0)) continue;
        const have = coins?.[i] ?? 0;
        const rest = have - price * amount;
        after.append(h('div.s-quote-row', { dataset: { short: String(rest < 0) } }, coinFace(i),
          h('span', null, `${catalog.coinNames[i]} ${have}`), h('span.arrow', null, '▶'), h('b', null, String(rest))));
      }
    };
    quantity.addEventListener('change', paintQuote);
    paintQuote();
    const dialog = h('dialog.s-dialog.glass', null, h('header', null, '確認'),
      h('form.s-form', { method: 'dialog' },
        h('div.s-quote-head', null, h('span.s-quote-face', null, face(product, 72, signal)),
          h('div', null, h('b.s-quote-name', null, product.name),
            single ? null : h('label.s-qty-label', null, '×', quantity, '個'))),
        single ? null : after,
        h('p.s-quote-message', null, '確定要購買這個道具？'),
        h('footer', null, h('button.btn.ghost', { value: 'no' }, 'No'), h('button.btn.primary', { value: 'yes' }, 'Yes'))));
    root.append(dialog);
    dialog.showModal();
    const choice = await new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
    dialog.remove();
    return choice === 'yes' ? Number(quantity.value) || 1 : 0;
  }

  async function purchase(product) {
    if (state.pending || !supported(product) || !mayQuote(product)) return;
    sound('click');
    const amount = await quote(product);
    if (!amount || signal.aborted) return;
    const isItem = product.kind === 0;
    const isPart = product.kind === 1;
    const isPremium = product.category === 'premium';
    state.pending = true;
    paintDetail();
    let error;
    try {
      const key = isItem ? 'itemId' : isPart ? 'partId' : 'cardId';
      const cost = { [key]: product.id, unitPrice: product.price };
      if (!isPart) cost.quantity = amount;
      if (product.kind === 3 || isPremium) cost.coins = product.coins;
      await session[BUYERS[product.kind]](cost, { signal });
    } catch (reason) {
      error = reason ?? new Error('failed');
      state.uncertain = reason?.kind === 'lobby-shop-uncertain';
    }
    if (signal.aborted) return;
    state.pending = false;
    refreshInventories();
    paintWallet();
    paintGrid();
    paintDetail();
    if (!error) {
      await alertDialog('', `獲得了${product.name}`);
    } else {
      const refusal = error?.kind === 'lobby-shop-rejected' ? REFUSAL[error.code] : undefined;
      await alertDialog('', refusal ?? (state.uncertain ? '無法確認購買結果，請查看所持品。' : '暫時無法完成購買。'));
    }
  }

  function refreshInventories() {
    state.items = session.readAvatarItems?.();
    state.parts = session.readAvatarParts?.();
    state.events = session.readLobbyEventCards?.();
    state.weapons = session.readLobbyWeaponCards?.();
  }
  const repaintOwned = () => { if (state.selected && !state.pending) paintDetail(); };
  session.subscribeAvatarItems?.(snapshot => { state.items = snapshot; repaintOwned(); }, { signal });
  session.subscribeAvatarParts?.(snapshot => { state.parts = snapshot; repaintOwned(); }, { signal });
  session.subscribeLobbyEventCards?.(snapshot => { state.events = snapshot; repaintOwned(); }, { signal });
  session.subscribeLobbyWeaponCards?.(snapshot => { state.weapons = snapshot; repaintOwned(); }, { signal });
  session.subscribeAvatar?.(() => { paintWallet(); drawAvatar(state.selected); }, { signal });

  function paint() {
    ensureSubtab();
    root.dataset.category = state.category;
    paintTabs();
    paintGrid();
    paintDetail();
    grid.parentElement.scrollTop = 0;
  }
  onLayout(() => { paintGrid(); paintDetail(); }, signal);
  paintWallet();
  paint();
}
