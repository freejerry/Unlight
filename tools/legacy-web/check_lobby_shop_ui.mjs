// Run with node --experimental-vm-modules tools/legacy-web/check_lobby_shop_ui.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SourceTextModule, SyntheticModule, createContext } from 'node:vm';

const frontend = new URL('../../source-login/', import.meta.url);
const read = name => readFileSync(new URL(name, frontend), 'utf8');
let focus;

class Element extends EventTarget {
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.style = {};
  }

  append(child) {
    child.parent = this;
    this.children.push(child);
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

  querySelectorAll(selector) {
    const match = node => selector.startsWith('#') ? node.id === selector.slice(1)
      : node.tagName === selector.toUpperCase();
    const nodes = this.children.flatMap(child => [child, ...child.querySelectorAll(selector)]);
    return nodes.filter(match);
  }

  querySelector(selector) { return this.querySelectorAll(selector)[0]; }
}

const context = createContext({
  AbortController, AbortSignal, Event, URL,
  document: { createElement: tag => new Element(tag) },
  fetch: async url => ({ ok: true, json: () => JSON.parse(read(`lobby-shop-art/${url.pathname.split('/').at(-1)}`)) }),
  Image: class { decode() { return Promise.resolve(); } },
  Option: class extends Element {
    constructor(text, value) {
      super('option');
      this.textContent = text;
      this.value = value;
    }
  },
  matchMedia: () => ({ matches: true }),
});
const stubs = {
  './avatar-layer.js': { mountAvatarLayer: async () => {} },
  './bgm.js': { playBackClick: () => {} },
  './battle-card.js': { renderActionCard: async () => true },
  './character-card.js': { renderCharacterCard: async () => true },
  './item-inventory-data.js': { loadItemInventoryData: async () => JSON.parse(read('item-inventory-art/index.json')) },
};
const module = new SourceTextModule(read('lobby-shop.js'), {
  context,
  initializeImportMeta: meta => { meta.url = new URL('lobby-shop.js', frontend).href; },
});
await module.link(specifier => {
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
let accept;
let reject;
let paintItems;
let paintAvatar;
const session = {
  initialData: { avatar: { gems: 1000 }, deckCollection: { binder: [{ cardId: 10001 }] } },
  readAvatarItems: () => inventory,
  subscribeAvatarItems: callback => { paintItems = callback; },
  subscribeAvatar: callback => { paintAvatar = callback; },
  buyLobbyShopItem(offer, { signal }) {
    received.push({ ...offer });
    return new Promise((resolve, fail) => {
      accept = resolve;
      reject = fail;
      signal.addEventListener('abort', () => fail({ kind: 'cancelled' }), { once: true });
    });
  },
};

const scene = module.namespace.mountLobbyShop(host, {
  session, signal: route.signal, onPurchaseError: value => errors.push(value),
  onPurchaseSuccess: value => notices.push(value),
});
assert.equal(await scene.ready, true);
const find = id => host.querySelector(`#lobby-shop${id ? `-${id}` : ''}`);
const click = id => find(id).dispatchEvent(new Event('click'));
const waitForUpdate = () => new Promise(resolve => setImmediate(resolve));

click('product-0-1');
assert.equal(find('product-owned').textContent, '0');
assert.equal(find('before-gems').textContent, '1000');
assert.equal(find('after-gems').textContent, '500');
assert.equal(find('purchase').disabled, false);

click('purchase');
assert.equal(find('buy-confirm').hidden, false);
assert.equal(find('chrome').inert, true);
assert.equal(focus, find('buy-no'));
assert.equal(find('buy-gems-before').textContent, '1000');
assert.equal(find('buy-coins-before-0').textContent, 1);
assert.deepEqual(find('buy-quantity').children.map(node => node.value), ['1', '2']);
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
assert.equal(find('product-owned').textContent, '0');
assert.equal(find('before-gems').textContent, '1000');
assert.equal(notices.length, 0);
inventory = { status: 'ready', rows: [{ itemId: 1, inventoryId: 41 }, { itemId: 1, inventoryId: 42 }] };
session.initialData.avatar.gems = 0;
paintItems(inventory);
paintAvatar(session.initialData.avatar);
accept({ itemId: 1, quantity: 2, inventoryIds: [41, 42], gems: 0 });
await waitForUpdate();
assert.equal(find('').dataset.purchaseState, 'idle');
assert.equal(find('product-owned').textContent, '2');
assert.equal(find('before-gems').textContent, '0');
assert.equal(errors.length, 0);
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

assert.deepEqual([...module.namespace.shopBuyQuantities(7500, 500)], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15]);
assert.equal(module.namespace.shopBuyQuantities(100000, 500).at(-1), 100);
click('purchase');
click('buy-yes');
route.abort();
await waitForUpdate();
assert.equal(host.children.length, 0);
assert.equal(errors.length, 1);
assert.equal(notices.length, 1);
assert.equal(notices[0].signal.aborted, true);
console.log('Shop modal quantity, cancel, confirmed ownership, rejection and teardown verified.');
