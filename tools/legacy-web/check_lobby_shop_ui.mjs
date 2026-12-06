// Run with node --experimental-vm-modules tools/legacy-web/check_lobby_shop_ui.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SourceTextModule, SyntheticModule, createContext } from 'node:vm';
import { drawPanel, panelLayout } from '../../web-client/panel.js';

const frontend = new URL('../../source-login/', import.meta.url);
const read = name => readFileSync(new URL(name, frontend), 'utf8');
const waitForUpdate = () => new Promise(resolve => setImmediate(resolve));
let focus;
let clickSounds = 0;
let blockingAlert;
let openDrawerModal;

class Element extends EventTarget {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
    this.disabled = false;
    this.classList = { add: name => { this.className = [this.className, name].filter(Boolean).join(' '); } };
  }

  append(child) {
    child.parent = this;
    this.children.push(child);
  }

  prepend(child) {
    child.parent = this;
    this.children.unshift(child);
  }

  remove() {
    this.parent.children = this.parent.children.filter(child => child !== this);
  }

  replaceChildren(...children) {
    this.children = [];
    children.forEach(child => this.append(child));
  }

  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name); }
  focus() { focus = this; }
  closest(selector) { return selector === `#${this.id}` ? this : this.parent?.closest(selector); }

  querySelectorAll(selector) {
    const symbol = /^\[data-symbol="([a-z]+)"\]$/.exec(selector);
    const match = node => symbol ? node.dataset.symbol === symbol[1]
      : selector.startsWith('#') ? node.id === selector.slice(1)
      : selector.startsWith('.') ? node.className?.split(' ').includes(selector.slice(1))
      : selector === 'canvas.lobby-shop-canvas' ? node.tagName === 'CANVAS' && node.className === 'lobby-shop-canvas'
      : node.tagName === selector.toUpperCase();
    const nodes = this.children.flatMap(child => [child, ...child.querySelectorAll(selector)]);
    return nodes.filter(match);
  }

  querySelector(selector) {
    if (selector === 'dialog[open]' && this.id === 'lobby-shop') return openDrawerModal;
    return this.querySelectorAll(selector)[0];
  }
}

async function checkAmountThumbDrag() {
  const select = new Element('select');
  const list = new Element('div');
  list.style.setProperty = () => {};
  list.hidden = true;
  let captured;
  list.setPointerCapture = id => { captured = id; };
  list.hasPointerCapture = id => captured === id;
  list.releasePointerCapture = () => { captured = undefined; };
  select.value = '1';
  for (let amount = 1; amount <= 10; amount++) {
    const option = new Element('option');
    option.value = option.textContent = String(amount);
    select.append(option);
  }

  const scale = 0.75;
  const createElement = tag => {
    const node = new Element(tag);
    Object.defineProperties(node, {
      parentElement: { get: () => node.parent },
      offsetHeight: { get: () => node.className === 'flex-combobox-bar' ? 110 : parseInt(node.style.height, 10) },
      offsetTop: { get: () => parseInt(node.style.top, 10) },
    });
    node.getBoundingClientRect = () => ({ height: node.offsetHeight * scale });
    return node;
  };
  const context = createContext({ Event, document: { createElement } });
  const module = new SourceTextModule(read('flex-select-list.js'), { context });
  await module.link(() => { throw new Error('Unexpected import'); });
  await module.evaluate();
  const { close } = module.namespace.mountFlexSelectList(select, list, { x: 305, y: 68, width: 50, rowHeight: 22 });

  const rows = () => list.querySelectorAll('.flex-combobox-row').map(row => Number(row.dataset.value));
  const thumb = () => list.querySelector('.flex-combobox-thumb');
  const input = (receiver, type, target, clientY, pointerId = 1) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { button: 0, clientY, pointerId });
    Object.defineProperty(event, 'target', { value: target });
    receiver.dispatchEvent(event);
  };

  input(select, 'mousedown', select, 0);
  assert.deepEqual(rows(), [1, 2, 3, 4, 5]);
  const originalThumb = thumb();
  input(list, 'pointerdown', originalThumb, 300);
  assert.equal(captured, 1, 'Capture survives replacement of the scrollbar and thumb.');
  input(list, 'pointermove', list, 300 + scale * 20);
  assert.deepEqual(rows(), [4, 5, 6, 7, 8], 'Scale the client-space drag to whole stage rows.');
  assert.equal(thumb().offsetTop, 36, 'The drawn thumb tracks the pointer between rows.');
  assert.notEqual(thumb(), originalThumb);
  input(list, 'pointermove', list, 1000, 2);
  assert.deepEqual(rows(), [4, 5, 6, 7, 8], 'Ignore an unrelated pointer.');
  input(list, 'pointermove', list, 1000);
  assert.deepEqual(rows(), [6, 7, 8, 9, 10]);
  input(list, 'pointerup', list, 1000);
  input(list, 'pointermove', list, 0);
  assert.deepEqual(rows(), [6, 7, 8, 9, 10], 'Ignore motion after release.');
  assert.equal(select.value, '1');

  let changed = 0;
  select.addEventListener('change', () => changed++);
  input(list, 'mousedown', list.querySelectorAll('.flex-combobox-row').at(-1), 0);
  assert.equal(select.value, '10');
  assert.equal(changed, 1);
  assert.equal(list.hidden, true);
  input(select, 'mousedown', select, 0);
  assert.deepEqual(rows(), [6, 7, 8, 9, 10]);
  input(list, 'pointerdown', thumb(), 300);
  input(list, 'pointermove', list, 0);
  assert.deepEqual(rows(), [1, 2, 3, 4, 5]);
  input(list, 'pointercancel', list, 0);
  input(list, 'pointermove', list, 1000);
  assert.deepEqual(rows(), [1, 2, 3, 4, 5], 'Ignore motion after cancellation.');
  input(list, 'pointerdown', thumb(), 300);
  close();
  assert.equal(captured, undefined, 'Release the capture when the quote closes.');
  assert.equal(list.hidden, true);

  input(select, 'mousedown', select, 0);
  input(list, 'pointerdown', thumb(), 300);
  select.replaceChildren(...select.children.slice(0, 3));
  input(list, 'pointermove', list, 0);
  assert.equal(list.hidden, true, 'Close safely if the deck replaces its options during a drag.');
  assert.equal(captured, undefined);
}

await checkAmountThumbDrag();

async function checkFractionalSkinRetry(host, quote, openQuote) {
  let resize;
  let animationFrame;
  let attempts = 0;
  let left = 275.5;
  let top = 300.5;
  let width = 550;
  let height = 250;
  const slices = [];
  const clips = [];
  const canvas = new Element('canvas');
  canvas.getContext = (type, options) => {
    assert.equal(type, '2d');
    assert.equal(options?.willReadFrequently, true, 'Software clipping keeps opaque adjacent slices joined.');
    return {
      save() {}, restore() {}, beginPath() {}, clip() {},
      rect: (...bounds) => clips.push(bounds),
      drawImage: (_image, ...slice) => slices.push(slice),
    };
  };
  quote.getBoundingClientRect = () => quote.hidden ? { width: 0, height: 0 }
    : { left, top, right: left + width, bottom: top + height, width, height };
  const events = new Map();
  const window = {
    devicePixelRatio: 1.25,
    matchMedia: () => ({ addEventListener() {}, removeEventListener() {} }),
    addEventListener: (name, listener) => events.set(name, listener),
    requestAnimationFrame: callback => { animationFrame = callback; return 1; },
  };
  const nextPosition = name => {
    events.get(name)();
    const repaint = animationFrame;
    animationFrame = undefined;
    repaint?.();
  };
  const context = createContext({
    document: { getElementById: id => id === quote.id ? quote : host, createElement: () => canvas },
    window,
    ResizeObserver: class {
      constructor(callback) { resize = callback; }
      observe() {}
      unobserve() {}
    },
    MutationObserver: class { observe() {} disconnect() {} },
    Image: class {
      naturalWidth = 120;
      naturalHeight = 96;
      async decode() {
        if (++attempts === 1) throw new Error('The first panel image request failed.');
      }
    },
  });
  const skin = new SourceTextModule(read('panel-skin.js'), { context });
  await skin.link(specifier => {
    if (specifier === './stage-zoom.js') return new SourceTextModule(read('stage-zoom.js'), { context });
    assert.equal(specifier, '/panel.js');
    return new SyntheticModule(['drawPanel', 'panelLayout'], function () {
      this.setExport('drawPanel', drawPanel);
      this.setExport('panelLayout', panelLayout);
    }, { context });
  });
  await skin.evaluate();
  await waitForUpdate();
  assert.equal(attempts, 1, 'Preload the skin while the confirmation is hidden.');
  assert.equal(quote.querySelector('canvas'), undefined);
  openQuote();
  resize([{ target: quote }]);
  await waitForUpdate();
  assert.equal(attempts, 2, 'Retry once the confirmation becomes visible.');
  assert.equal(quote.querySelector('canvas'), canvas);
  assert.deepEqual([canvas.width, canvas.height, slices.length], [688, 312, 9]);
  assert.deepEqual(clips.at(-1), [635, 272, 53, 40], 'Snap the right guide against the viewport, independently of the panel origin.');
  assert.deepEqual(slices.at(-1), [78, 64, 42, 32, 635.375, 272.125, 52.5, 40], 'Sample the corner at its original scale and unsnapped stage position.');

  left = 306.5;
  top = 310;
  window.devicePixelRatio = 4 / 3;
  nextPosition('resize');
  assert.deepEqual([canvas.width, canvas.height, slices.length], [733, 334, 18]);
  assert.equal(canvas.style.left, '0.25px');
  assert.equal(canvas.style.top, '-0.25px');

  top = 310.5;
  nextPosition('scroll');
  assert.deepEqual([canvas.width, canvas.height, slices.length], [733, 333, 27]);
  nextPosition('scroll');
  assert.equal(slices.length, 27, 'An unchanged stage phase does not redraw the skin.');

  left = 420.5;
  top = 300.5;
  width = 250;
  height = 150;
  window.devicePixelRatio = 1.25;
  nextPosition('resize');
  assert.deepEqual([canvas.width, canvas.height, slices.length], [312, 187, 36]);
  assert.deepEqual(clips.at(-9), [0, 0, 52, 75], 'The compact quote keeps its own exact left guide.');
  assert.deepEqual(slices.at(-9), [0, 0, 42, 60, -0.375, -0.375, 52.5, 75]);

  window.devicePixelRatio = 2;
  nextPosition('resize');
  assert.equal(quote.querySelector('canvas'), canvas, 'Retina uses the Shop skin canvas at a half-CSS-pixel origin.');
  assert.deepEqual([canvas.width, canvas.height, slices.length], [500, 300, 45]);
  assert.deepEqual(clips.at(-9), [0, 0, 84, 120]);
  assert.deepEqual([canvas.style.left, canvas.style.top, canvas.style.transform],
    ['0.5px', '0.5px', 'translate3d(-0.5px, -0.5px, 0)']);
  left = 421;
  top = 301;
  nextPosition('resize');
  assert.equal(quote.querySelector('canvas'), undefined, 'Retina uses CSS at a whole-CSS-pixel origin.');

  window.devicePixelRatio = 1;
  nextPosition('resize');
  assert.equal(quote.querySelector('canvas'), undefined, 'Return to CSS at integer scaling.');
}

const context = createContext({
  AbortController, AbortSignal, Event, URL, URLSearchParams,
  document: {
    createElement(tag) {
      const element = new Element(tag);
      element.ownerDocument = this;
      return element;
    },
    querySelector: selector => selector === '#login-alert[open]' ? blockingAlert
      : selector === 'dialog[open]' ? (blockingAlert ?? openDrawerModal) : null,
  },
  fetch: async url => {
    const request = new URL(url, 'https://fixture.invalid');
    if (request.pathname === '/api/deck-character-catalog') {
      const ids = request.searchParams.get('ids').split(',').map(Number);
      const cards = [11, 301].filter(id => ids.includes(id)).map(id => ({ id, nextCardId: id + 1,
        growth: { upgrades: [{ cardId: id + 1, requirements: [{ cardId: id, count: 2 }] }] } }));
      return { ok: true, json: () => ({ cards }) };
    }
    return { ok: true, json: () => JSON.parse(read(`lobby-shop-art/${request.pathname.split('/').at(-1)}`)) };
  },
  Image: class {
    decode() {
      if (this.src.endsWith('/lobby-item-art/item-1.png') || this.src.endsWith('/lobby-shop-art/fit-reset-over.png')) {
        return new Promise(() => {});
      }
      return Promise.resolve();
    }
  },
  Option: class extends Element {
    constructor(text, value) {
      super('option');
      this.textContent = text;
      this.value = value;
    }
  },
  matchMedia: () => ({ matches: true }),
});
const openedDrawers = [];
const drawerMutability = [];
let releaseItemInventory;
const heldItemInventory = new Promise(resolve => { releaseItemInventory = resolve; });
const nextPaints = new WeakMap();
const heldDrawerManifests = new Map();
let displayDrawerModal = false;
const mountDrawer = (_view, { trigger, canOpen, canMutate, signal, listenTrigger = true }) => {
  let loading = false;
  async function open() {
    if (loading || signal.aborted || !canOpen()) return false;
    const request = heldDrawerManifests.get(trigger.id);
    if (request) {
      loading = true;
      request.signal = signal;
      // Deliberately resolve a stale request even after abort to exercise the final lifetime check.
      await request.ready;
      loading = false;
      if (signal.aborted || !canOpen()) return false;
    }
    openedDrawers.push(trigger.id);
    drawerMutability.push(canMutate());
    if (displayDrawerModal) openDrawerModal = trigger;
    return true;
  }
  if (listenTrigger) trigger.addEventListener('click', () => { void open(); }, { signal });
  return { open, isOpen: () => loading || openDrawerModal === trigger };
};
const amountLists = [];
const stubs = {
  './avatar-layer.js': { mountAvatarLayer: avatar => {
    for (const symbol of ['record', 'friend', 'item']) {
      const entry = new Element('li');
      entry.dataset.symbol = symbol;
      avatar.append(entry);
    }
    return new Promise(() => {}); // Hold only the optional portrait through the UI checks.
  } },
  './bgm.js': { playBackClick: () => { clickSounds++; } },
  './battle-card.js': { renderActionCard: async () => true },
  './character-card.js': { renderCharacterCard: async (canvas, card, options) => {
    if (card.id === 11 || card.id === 301) nextPaints.set(canvas, options);
    return true;
  } },
  './flex-select-list.js': { mountFlexSelectList: (select, list, options) => {
    amountLists.push([select.id, list.id, options.x, options.y, options.width, options.rowHeight]);
    return { close: () => {} };
  } },
  './item-inventory-data.js': { loadItemInventoryData: () => heldItemInventory },
  './lobby-deck-slot-card.js': { loadDeckWeaponIcon: async () => null },
  './lobby.js': { bindLobbyFriendIndicator: () => {} },
  './lobby-friend.js': { mountLobbyFriend: mountDrawer },
  './lobby-item.js': { mountLobbyItem: mountDrawer },
  './lobby-record.js': { mountLobbyRecord: mountDrawer },
};
const module = new SourceTextModule(read('lobby-shop.js'), {
  context,
  initializeImportMeta: meta => { meta.url = new URL('lobby-shop.js', frontend).href; },
});
await module.link(specifier => {
  if (specifier === './character-card-next.js') return new SourceTextModule(read('character-card-next.js'), { context });
  const values = stubs[specifier];
  return new SyntheticModule(Object.keys(values), function () {
    for (const [key, value] of Object.entries(values)) this.setExport(key, value);
  }, { context });
});
await module.evaluate();

const host = new Element('div');
const route = new AbortController();
const received = [];
const errors = [];
const notices = [];
let inventory = { status: 'ready', rows: [] };
let eventInventory = { status: 'ready', rows: [{ cardId: 1, inventoryId: 61 }, { cardId: 2, inventoryId: 62 }] };
let weaponInventory = { status: 'ready', rows: [] };
let accept;
let reject;
let paintItems;
let paintAvatar;
let paintEventCards;
let paintWeaponCards;
const session = {
  initialData: {
    avatar: { id: 1, gems: 1000 },
    deckCollection: { binder: [{ cardId: 10001 }] },
    deckChoices: [{ index: 1, cards: [{ cardId: 10011, inventoryId: 900 }] }],
  },
  readAvatarItems: () => inventory,
  readLobbyEventCards: () => eventInventory,
  readLobbyWeaponCards: () => weaponInventory,
  subscribeAvatarItems: callback => { paintItems = callback; },
  subscribeLobbyEventCards: callback => { paintEventCards = callback; },
  subscribeLobbyWeaponCards: callback => { paintWeaponCards = callback; },
  subscribeAvatar: callback => { paintAvatar = callback; },
  buyLobbyShopItem(offer, { signal }) {
    received.push({ ...offer });
    return new Promise((resolve, fail) => {
      accept = resolve;
      reject = fail;
      signal.addEventListener('abort', () => fail({ kind: 'cancelled' }), { once: true });
    });
  },
  buyLobbyShopEventCard(offer, options) {
    return this.buyLobbyShopItem(offer, options);
  },
  buyLobbyShopWeaponCard(offer, options) {
    return this.buyLobbyShopItem(offer, options);
  },
  buyLobbyShopCharacterCard(offer, options) {
    return this.buyLobbyShopItem(offer, options);
  },
};

const scene = module.namespace.mountLobbyShop(host, {
  session, signal: route.signal, onPurchaseError: value => errors.push(value),
  onPurchaseSuccess: value => notices.push(value),
});
assert.equal(await Promise.race([scene.ready, waitForUpdate()]), true, 'Pending product metadata or optional art must not block the Shop frame and drawers');
const find = id => host.querySelector(`#lobby-shop${id ? `-${id}` : ''}`);
const click = id => find(id).dispatchEvent(new Event('click'));
assert.equal(find('').dataset.state, 'loading');
assert.equal(Boolean(find('product-0-1')), false);
assert.equal(find('fit-reset').querySelectorAll('img').some(image => image.src.endsWith('/lobby-shop-art/fit-reset-over.png')), true);
for (const name of ['record', 'friend', 'item']) click(`${name}-open`);
assert.deepEqual(openedDrawers, ['lobby-shop-record-open', 'lobby-shop-friend-open', 'lobby-shop-item-open']);
assert.deepEqual(drawerMutability, [true, true, true]);
releaseItemInventory(JSON.parse(read('item-inventory-art/index.json')));
await waitForUpdate();
assert.equal(find('').dataset.state, 'ready');
assert.equal(find('product-0-1').querySelectorAll('img').some(image => image.src === '/source-login/lobby-item-art/item-1.png'), true);

click('product-0-1');
assert.equal(find('product-owned').textContent, '0');
assert.equal(find('before-gems').textContent, '1000');
assert.equal(find('after-gems').textContent, '500');
assert.equal(find('purchase').disabled, false);

await checkFractionalSkinRetry(host, find('buy-confirm'), () => click('purchase'));
assert.equal(find('buy-confirm').hidden, false);
assert.equal(find('chrome').inert, true);
assert.equal(focus, find('buy-no'));
for (const name of ['record', 'friend', 'item']) click(`${name}-open`);
assert.deepEqual(openedDrawers.slice(3), ['lobby-shop-record-open', 'lobby-shop-friend-open', 'lobby-shop-item-open']);
assert.equal(find('buy-gems-before').textContent, '1000');
assert.equal(find('buy-coins-before-0').textContent, '1');
const quantityControl = find('buy-quantity');
// AmountSelectComboBox: the list opens under the 35 x 18 field at (305,50), dropdownWidth 50.
assert.deepEqual(amountLists.at(-1), ['lobby-shop-buy-quantity', 'lobby-shop-buy-quantity-list', 305, 68, 50, 22]);
assert.equal(quantityControl.tagName, 'SELECT');
assert.equal(quantityControl.getAttribute('aria-label'), '購買數量');
assert.deepEqual(quantityControl.children.map(node => node.value), ['1', '2']);
function tabConfirmation(target, shiftKey) {
  const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Tab', shiftKey });
  // The small DOM fixture dispatches at the dialog without bubbling from child controls.
  Object.defineProperty(event, 'target', { value: target });
  find('buy-confirm').dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
}
tabConfirmation(find('buy-no'), false);
assert.equal(focus, find('record-open'));
for (const [name, next] of [['record', 'friend-open'], ['friend', 'item-open'], ['item', 'buy-quantity']]) {
  const trigger = find(`${name}-open`);
  assert.equal(trigger.disabled, false);
  const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Tab', shiftKey: false });
  trigger.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(focus, find(next));
}
tabConfirmation(quantityControl, true);
assert.equal(focus, find('item-open'));
click('buy-no');
assert.equal(find('buy-confirm').hidden, true);
assert.equal(focus, find('purchase'));
assert.equal(received.length, 0);
assert.equal(notices.length, 0);

click('purchase');
find('buy-quantity').value = '2';
find('buy-quantity').dispatchEvent(new Event('change'));
assert.equal(find('buy-gems-after').textContent, '0');
click('buy-yes');
click('buy-yes');
assert.deepEqual(received, [{ itemId: 1, quantity: 2, unitPrice: 500 }]);
assert.equal(find('').dataset.purchaseState, 'pending');
assert.equal(find('back').disabled, true);
assert.equal(find('chrome').inert, true);
for (const name of ['record', 'friend', 'item']) {
  assert.equal(find(`${name}-open`).disabled, false);
  click(`${name}-open`);
}
assert.deepEqual(openedDrawers.slice(6, 9), ['lobby-shop-record-open', 'lobby-shop-friend-open', 'lobby-shop-item-open']);
assert.deepEqual(drawerMutability.slice(-3), [false, false, false]);
assert.equal(find('product-owned').textContent, '0');
assert.equal(find('before-gems').textContent, '1000');
assert.equal(notices.length, 0);
inventory = { status: 'ready', rows: [{ itemId: 1, inventoryId: 41 }, { itemId: 1, inventoryId: 42 }] };
session.initialData.avatar.gems = 0;
paintItems(inventory);
paintAvatar(session.initialData.avatar);
blockingAlert = new Element('dialog');
accept({ itemId: 1, quantity: 2, inventoryIds: [41, 42], gems: 0 });
await waitForUpdate();
assert.equal(find('').dataset.purchaseState, 'idle');
assert.equal(find('product-owned').textContent, '2');
assert.equal(find('before-gems').textContent, '0');
assert.equal(errors.length, 0);
assert.equal(notices.length, 0, 'The purchase result must wait for an existing alert to close.');
const finishedAlert = blockingAlert;
blockingAlert = null;
finishedAlert.dispatchEvent(new Event('close'));
assert.equal(notices.length, 1);
assert.equal(notices[0].message, '獲得了精靈之藥');
assert.equal(notices[0].focus, find('purchase'));
assert.equal(notices[0].signal.aborted, false);
assert.equal(find('purchase').disabled, false);

click('purchase');
assert.deepEqual(find('buy-quantity').children.map(node => node.value), ['1']);
assert.equal(find('buy-gems-after').textContent, '-500');
assert.equal(find('buy-gems-after').dataset.balance, 'insufficient');
click('buy-yes');
reject({ kind: 'lobby-shop-rejected', code: 20 });
await waitForUpdate();
assert.equal(errors[0].message, '所持GEM或硬幣不足');
assert.equal(errors[0].focus, find('purchase'));
assert.equal(find('product-owned').textContent, '2');
assert.equal(find('before-gems').textContent, '0');
assert.equal(notices.length, 1);

session.initialData.avatar.gems = 1000;
paintAvatar(session.initialData.avatar);
click('tab-body');
click('subtab-1');
find('products').children[0].dispatchEvent(new Event('click'));
assert.equal(find('purchase').disabled, true);
click('tab-cards');
click('subtab-3');
click('product-2-1');
assert.equal(find('product-name').textContent, '劍1卡');
assert.equal(find('product-time').textContent, '-');
assert.equal(find('product-timing').textContent, '-');
assert.equal(find('product-owned').textContent, '1');
assert.equal(find('product-projected-count').textContent, '2');
paintEventCards({ status: 'partial', rows: eventInventory.rows });
assert.equal(find('product-owned').textContent, '');
paintEventCards(eventInventory);
assert.equal(find('purchase').disabled, false);
click('purchase');
assert.equal(find('buy-name').textContent, '劍1卡');
find('buy-quantity').value = '2';
find('buy-quantity').dispatchEvent(new Event('change'));
assert.equal(find('buy-gems-after').textContent, '800');
const beforeEventYes = clickSounds;
click('buy-yes');
assert.equal(clickSounds, beforeEventYes);
assert.deepEqual(received.at(-1), { cardId: 1, quantity: 2, unitPrice: 100 });
assert.equal(find('product-owned').textContent, '1');
assert.equal(find('before-gems').textContent, '1000');
eventInventory = {
  status: 'ready',
  rows: [...eventInventory.rows, { cardId: 1, inventoryId: 63 }, { cardId: 1, inventoryId: 64 }],
};
session.initialData.avatar.gems = 800;
paintEventCards(eventInventory);
paintAvatar(session.initialData.avatar);
accept({ cardId: 1, quantity: 2, inventoryIds: [63, 64], gems: 800 });
await waitForUpdate();
assert.equal(find('product-owned').textContent, '3');
assert.equal(find('before-gems').textContent, '800');
assert.equal(notices.length, 1);
assert.equal(focus, find('purchase'));

click('product-2-3');
assert.equal(find('product-owned').textContent, '0');
click('purchase');
assert.deepEqual(find('buy-quantity').children.map(node => node.value), ['1']);
assert.equal(find('buy-gems-after').textContent, '-1200');
click('buy-yes');
assert.deepEqual(received.at(-1), { cardId: 3, quantity: 1, unitPrice: 2000 });
reject({ kind: 'lobby-shop-rejected', code: 20 });
await waitForUpdate();
assert.equal(errors[1].message, '所持GEM或硬幣不足');
assert.equal(find('product-owned').textContent, '0');
assert.equal(find('before-gems').textContent, '800');

const iron = Array.from({ length: 10 }, (_, i) => ({ cardId: 10001, inventoryId: 301 + i }));
const gold = { cardId: 10004, inventoryId: 311 };
session.initialData.avatar.gems = 2000;
session.initialData.deckCollection.binder = [...iron, gold];
paintAvatar(session.initialData.avatar);
click('subtab-1');
click('product-3-1');
assert.equal(find('product-name').textContent, '妖魔短劍');
assert.equal(find('product-owned').textContent, '0');
assert.equal(find('coins-before-0').textContent, '10');
assert.equal(find('coins-after-0').textContent, '0');
assert.equal(find('coins-after-0').dataset.balance, 'reduced');
assert.equal(find('coins-before-3').textContent, '1');
assert.equal(find('coins-after-3').textContent, '0');
assert.equal(find('product-price'), undefined);
assert.equal(find('purchase').disabled, false);
const pointerClick = new Event('click');
Object.defineProperty(pointerClick, 'detail', { value: 1 });
find('purchase').dispatchEvent(pointerClick);
assert.equal(find('chrome').inert, true);
assert.equal(find('back').disabled, true);
assert.equal(focus, find('buy-no'));
assert.equal(find('').dataset.buyQuoteVisual, 'over');
assert.deepEqual(find('buy-quantity').children.map(node => node.value), ['1']);
assert.equal(find('buy-gems-before').textContent, '2000');
assert.equal(find('buy-gems-after').textContent, '1000');
assert.equal(find('buy-coins-before-0').textContent, '10');
assert.equal(find('buy-coins-after-0').textContent, '0');
assert.equal(find('buy-coins-after-0').dataset.balance, 'reduced');
assert.equal(find('buy-coins-before-3').textContent, '1');
assert.equal(find('buy-coins-after-3').textContent, '0');
click('buy-no');
assert.equal(received.length, 4);
assert.equal(find('').dataset.buyQuoteVisual, '');
click('purchase');
assert.equal(find('').dataset.buyQuoteVisual, '');
click('buy-yes');
assert.deepEqual(received.at(-1), { cardId: 1, quantity: 1, unitPrice: 1000, coins: [10, 0, 0, 1, 0, 0] });
assert.equal(find('coins-before-0').textContent, '10');
assert.equal(find('product-owned').textContent, '0');
weaponInventory = { status: 'ready', rows: [{ cardId: 1, inventoryId: 65 }] };
session.initialData.deckCollection.binder = [];
session.initialData.avatar.gems = 1000;
paintWeaponCards(weaponInventory);
paintAvatar(session.initialData.avatar);
accept({ cardId: 1, quantity: 1, inventoryIds: [65], coinInventoryIds: [...iron, gold].map(row => row.inventoryId), gems: 1000 });
await waitForUpdate();
assert.equal(find('product-owned').textContent, '1');
assert.equal(find('before-gems').textContent, '1000');
assert.equal(find('coins-before-0').textContent, '0');
assert.equal(find('coins-after-0').textContent, '-10');
assert.equal(find('coins-after-0').dataset.balance, 'insufficient');
assert.equal(notices.length, 1);

click('purchase');
assert.deepEqual(find('buy-quantity').children.map(node => node.value), ['1']);
assert.equal(find('buy-gems-after').textContent, '0');
assert.equal(find('buy-coins-after-0').textContent, '-10');
assert.equal(find('buy-coins-after-3').textContent, '-1');
assert.equal(find('buy-coins-after-3').dataset.balance, 'insufficient');
click('buy-yes');
reject({ kind: 'lobby-shop-rejected', code: 20 });
await waitForUpdate();
assert.equal(errors[2].message, '所持GEM或硬幣不足');
assert.equal(find('product-owned').textContent, '1');
assert.equal(find('before-gems').textContent, '1000');

session.initialData.avatar.gems = 2000;
session.initialData.deckCollection.binder = [{ cardId: 11, inventoryId: 410 }];
session.initialData.deckChoices = [
  { index: 1, cards: [{ cardId: 21, inventoryId: 420 }] },
  { index: 2, cards: [{ cardId: 11, inventoryId: 430 }] },
];
paintAvatar(session.initialData.avatar);
click('subtab-0');
click('product-4-11');
await waitForUpdate();
const characterGridFace = find('product-4-11').querySelector('canvas');
const characterDetailFace = find('details').querySelector('canvas');
assert.deepEqual(Array.from(nextPaints.get(characterGridFace).nextGrowth, row => [row.count, row.owned]), [[2, 2]]);
assert.deepEqual(Array.from(nextPaints.get(characterDetailFace).nextGrowth, row => [row.count, row.owned]), [[2, 2]]);
assert.equal(nextPaints.get(characterGridFace).nextGrowthScale, .25);
assert.equal(nextPaints.get(characterDetailFace).nextGrowthScale, .5);
assert.equal(find('product-name').textContent, '艾依查庫');
assert.equal(find('product-time').textContent, '-');
assert.equal(find('product-timing').textContent, '-');
assert.equal(find('product-price'), undefined);
assert.equal(find('product-owned').textContent, '2');
assert.equal(find('product-projected-count').textContent, '3');
assert.equal(find('purchase').disabled, false);
find('purchase').dispatchEvent(pointerClick);
assert.equal(find('').dataset.buyQuoteVisual, 'over');
assert.equal(find('buy-name').textContent, '艾依查庫');
assert.deepEqual(find('buy-quantity').children.map(node => node.value), ['1', '2']);
find('purchase').getBoundingClientRect = () => ({ left: 344, right: 424, top: 576, bottom: 600 });
function movePointer(x, y) {
  find('').dispatchEvent(Object.assign(new Event('pointermove'), { clientX: x, clientY: y }));
}
movePointer(384, 588);
assert.equal(find('').dataset.buyQuoteVisual, 'over');
movePointer(432, 289);
assert.equal(find('').dataset.buyQuoteVisual, '');
assert.equal(find('chrome').inert, true);
assert.equal(find('back').disabled, true);
movePointer(384, 588);
assert.equal(find('').dataset.buyQuoteVisual, '');
click('buy-no');
assert.equal(find('').dataset.buyQuoteVisual, '');
assert.equal(focus, find('purchase'));
assert.equal(received.length, 6);
click('purchase');
find('buy-quantity').value = '2';
find('buy-quantity').dispatchEvent(new Event('change'));
assert.equal(find('buy-gems-after').textContent, '0');
const beforeCharacterYes = clickSounds;
click('buy-yes');
assert.equal(clickSounds, beforeCharacterYes);
assert.deepEqual(received.at(-1), { cardId: 11, quantity: 2, unitPrice: 1000 });
assert.equal(find('product-owned').textContent, '2');
const beforeCharacterReceipt = nextPaints.get(characterDetailFace);
const grantCharacter = inventoryId => {
  const collection = session.initialData.deckCollection;
  session.initialData.deckCollection = { ...collection, binder: [...collection.binder, { cardId: 11, inventoryId }] };
};
grantCharacter(411);
paintAvatar(session.initialData.avatar);
assert.notEqual(nextPaints.get(characterDetailFace), beforeCharacterReceipt);
assert.equal(find('details').querySelector('canvas'), characterDetailFace);
assert.equal(find('product-owned').textContent, '3');
assert.equal(find('before-gems').textContent, '2000');
grantCharacter(412);
session.initialData.avatar.gems = 0;
paintAvatar(session.initialData.avatar);
accept({ cardId: 11, quantity: 2, inventoryIds: [411, 412], gems: 0 });
await waitForUpdate();
assert.equal(find('product-owned').textContent, '4');
assert.equal(find('before-gems').textContent, '0');
assert.equal(notices.length, 1);
assert.equal(focus, find('purchase'));
click('purchase');
assert.deepEqual(find('buy-quantity').children.map(node => node.value), ['1']);
assert.equal(find('buy-gems-after').textContent, '-1000');
assert.equal(find('buy-gems-after').dataset.balance, 'insufficient');
click('buy-yes');
reject({ kind: 'lobby-shop-rejected', code: 20 });
await waitForUpdate();
assert.equal(errors[3].message, '所持GEM或硬幣不足');
assert.equal(find('product-owned').textContent, '4');
assert.equal(find('before-gems').textContent, '0');

click('tab-premium');
click('subtab-2');
click('product-4-301');
const premiumGridFace = find('product-4-301').querySelector('canvas');
const premiumDetailFace = find('details').querySelector('canvas');
assert.deepEqual(Array.from(nextPaints.get(premiumGridFace).nextGrowth, row => [row.count, row.owned]), [[2, 0]]);
assert.equal(nextPaints.get(premiumGridFace).nextGrowthScale, .25);
assert.equal(nextPaints.get(premiumDetailFace).nextGrowthScale, .5);
click('tab-cards');

assert.deepEqual([...module.namespace.shopBuyQuantities(7500, 500)], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15]);
assert.equal(module.namespace.shopBuyQuantities(100000, 500).at(-1), 100);
assert.deepEqual([...module.namespace.shopBuyQuantities(9000, 1000, [35, 0, 0, 2], [10, 0, 0, 1])], [1, 2]);
assert.deepEqual([...module.namespace.shopBuyQuantities(1000, 0, [44, 0, 0, 8], [10, 0, 0, 1])], [1, 2, 3, 4]);
click('purchase');
click('buy-yes');
route.abort();
await waitForUpdate();
assert.equal(host.children.length, 0);
assert.equal(errors.length, 4);
assert.equal(notices.length, 1);
assert.equal(notices[0].signal.aborted, true);

const coldHost = new Element('div');
const coldRoute = new AbortController();
let backs = 0;
const coldShop = module.namespace.mountLobbyShop(coldHost, {
  session, signal: coldRoute.signal, onBack: () => { backs++; },
});
await coldShop.ready;
await waitForUpdate();
function holdDrawerManifest(name) {
  const request = {};
  request.ready = new Promise(resolve => { request.release = resolve; });
  heldDrawerManifests.set(`lobby-shop-${name}-open`, request);
  return request;
}
const clickCold = suffix => coldHost.querySelector(`#lobby-shop-${suffix}`).dispatchEvent(new Event('click'));
const initialDrawerCount = openedDrawers.length;
displayDrawerModal = true;
const recordRequest = holdDrawerManifest('record');
clickCold('record-open');
assert.ok(recordRequest.signal);
assert.equal(openDrawerModal, undefined);
clickCold('friend-open');
assert.equal(openDrawerModal?.id, 'lobby-shop-friend-open', 'A stalled Record request cannot block Friends.');
assert.equal(recordRequest.signal.aborted, true);
clickCold('item-open');
assert.deepEqual(openedDrawers.slice(initialDrawerCount), ['lobby-shop-friend-open'], 'Only one displayed drawer can open.');
clickCold('back');
assert.equal(backs, 0, 'Back remains blocked by a visible drawer.');
openDrawerModal = undefined;
recordRequest.release();
await waitForUpdate();
assert.equal(openDrawerModal, undefined, 'A discarded drawer request cannot open later.');
const itemRequest = holdDrawerManifest('item');
clickCold('item-open');
assert.ok(itemRequest.signal);
clickCold('back');
assert.equal(backs, 1, 'Back remains usable while a drawer manifest is pending.');
assert.equal(itemRequest.signal.aborted, true);
itemRequest.release();
await waitForUpdate();
assert.equal(openDrawerModal, undefined);
coldRoute.abort();
console.log('Shop Items, Event Cards, mixed-price Weapons, and Character Cards share verified settlement and rejection.');
