import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { mountQuestBattleWeaponModifiers } from '../../source-login/quest-battle-weapon-modifiers.js';

class Node {
  constructor(ownerDocument) {
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.attributes = {};
  }

  get childElementCount() { return this.children.length; }
  append(node) { this.children.push(node); }
  replaceChildren() { this.children.length = 0; }
  setAttribute(key, value) { this.attributes[key] = value; }
}

test('weapon glyphs use original signed variants, identity, and image lifecycle', async t => {
  const manifest = JSON.parse(await readFile(new URL('../../source-login/card-art/index.json', import.meta.url), 'utf8'));
  const requests = [];
  let fetchCount = 0;
  let finishImage;
  t.mock.method(globalThis, 'fetch', async url => {
    assert.match(url.pathname, /\/card-art\/index\.json$/);
    fetchCount += 1;
    return { ok: true, json: async () => manifest };
  });
  const originalImage = Object.getOwnPropertyDescriptor(globalThis, 'Image');
  Object.defineProperty(globalThis, 'Image', { configurable: true, value: class {
    decode() {
      requests.push(this.src);
      if (requests.length === 1) return Promise.reject(new Error('test decode failed once'));
      return new Promise(resolve => { finishImage = resolve; });
    }
  } });
  t.after(() => {
    if (originalImage) Object.defineProperty(globalThis, 'Image', originalImage);
    else delete globalThis.Image;
  });

  const document = { createElement: () => new Node(document) };
  function actor(cardId, index) {
    const parent = new Node(document);
    const controller = new AbortController();
    const update = mountQuestBattleWeaponModifiers(parent, { index, cardId, signal: controller.signal });
    return { update, controller, root: parent.children[0] };
  }
  const starter = actor(1, 0);
  const reserve = actor(1, 1);
  const obsolete = actor(21, 0);
  const power = (cardId, index, nearAttack, farAttack, nearDefence, farDefence) => ({
    cardId, index, nearAttack, farAttack, nearDefence, farDefence,
  });
  const startup = power(1, 0, 1, 0, 0, -1);
  assert.equal(starter.root.hidden, true);
  starter.update(startup);
  await nextTurn();
  assert.equal(starter.root.hidden, true);
  assert.equal(requests.length, 1);

  // A later observation retries the missing asset. All current inspectors share that load.
  starter.update(startup);
  reserve.update(power(1, 1, -3, 5, 2, 2));
  obsolete.update(power(21, 0, 7, 0, 0, 5));
  obsolete.controller.abort();
  await nextTurn();
  assert.equal(fetchCount, 2);
  assert.equal(requests.length, 2);
  assert.match(requests[1], /\/card-art\/weapon-modifiers\.png$/);
  assert.equal(starter.root.hidden, true);
  finishImage();
  await nextTurn();

  const placements = root => root.children.map(({ dataset, style }) =>
    [dataset.stat, dataset.range, dataset.modifier, style.left, style.top]);
  assert.equal(starter.root.hidden, false);
  assert.deepEqual(placements(starter.root), [
    ['attack', 'near', '1', '94px', '228px'],
    ['defence', 'far', '-1', '155px', '228px'],
  ]);
  for (const [index, range, modifier, label] of [[0, 'near', 1, '近距攻擊 +1'], [1, 'far', -1, '遠距防禦 -1']]) {
    const sprite = starter.root.children[index];
    const crop = manifest.weaponModifiers.glyphs[range][modifier];
    assert.equal(sprite.style.backgroundPosition, `-${crop.sx}px -${crop.sy}px`);
    assert.equal(sprite.style.width, '10px');
    assert.equal(sprite.style.height, '9px');
    assert.deepEqual(sprite.attributes, { role: 'img', 'aria-label': label });
    assert.equal(sprite.childElementCount, 1);
    assert.equal(sprite.children[0].style.backgroundPosition, `-${crop.layers[0].sx}px -${crop.layers[0].sy}px`);
    assert.equal(sprite.children[0].style.mixBlendMode, 'multiply');
    assert.deepEqual(sprite.children[0].attributes, { 'aria-hidden': 'true' });
  }
  assert.equal(obsolete.root.hidden, true);
  assert.deepEqual(placements(reserve.root), [
    ['attack', 'near', '-3', '94px', '218px'],
    ['attack', 'far', '5', '94px', '228px'],
    ['defence', 'equal', '2', '155px', '228px'],
  ]);
  assert.equal(reserve.root.children[2].childElementCount, 0);

  const sameGlyph = starter.root.children[0];
  starter.update({ ...startup });
  assert.equal(starter.root.children[0], sameGlyph);
  starter.update(power(21, 0, 1, 0, 0, -1));
  assert.equal(starter.root.hidden, true);
  starter.update(power(1, 1, 1, 0, 0, -1));
  assert.equal(starter.root.hidden, true);
  starter.update(startup);
  assert.equal(starter.root.hidden, false);
  starter.update(power(1, 0, 0, 0, 0, 0));
  assert.equal(starter.root.hidden, true);
  assert.equal(starter.root.childElementCount, 0);
  const [largeValue, { layers }] = Object.entries(manifest.weaponModifiers.glyphs.near)
    .find(([, crop]) => crop.layers?.some(layer => !layer.multiply));
  starter.update(power(1, 0, Number(largeValue), 0, 0, 0));
  const [composed] = starter.root.children;
  assert.equal(composed.attributes.role, 'img');
  assert.deepEqual(composed.children.map(part => [
    part.style.backgroundPosition, part.style.mixBlendMode, part.attributes['aria-hidden'],
  ]), layers.map(layer => [`-${layer.sx}px -${layer.sy}px`, layer.multiply ? 'multiply' : undefined, 'true']));
  assert(layers.some(({ multiply }) => multiply) && layers.some(({ multiply }) => !multiply));
  reserve.update(undefined);
  assert.equal(reserve.root.hidden, true);
});
