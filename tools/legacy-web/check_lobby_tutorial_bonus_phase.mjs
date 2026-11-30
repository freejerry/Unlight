// Run with node --experimental-vm-modules --test tools/legacy-web/check_lobby_tutorial_bonus_phase.mjs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';

const sourceRoot = new URL('../../source-login/', import.meta.url);
const source = await readFile(new URL('onboarding-tutorial.js', sourceRoot), 'utf8');
const manifest = JSON.parse(await readFile(new URL('lobby-tutorial-art/topic-4.json', sourceRoot), 'utf8'));
const tick = () => new Promise(resolve => setImmediate(resolve));
const selectors = [
  'h1', '.onboarding-tutorial-movie', '.onboarding-tutorial-ambience',
  '.onboarding-tutorial-choices', '.onboarding-tutorial-status',
  '#onboarding-tutorial-continue', '#onboarding-tutorial-outer-next',
];

async function mount({ reduced = false, holdMotion, missingAtlas } = {}) {
  const timers = new Map();
  const events = [];
  const controller = new AbortController();
  let release;
  const decoding = new Promise(resolve => { release = resolve; });
  const document = {
    createElement: type => new Node(type),
  };
  class Node {
    constructor(type) {
      Object.assign(this, { type, dataset: {}, style: {}, children: [], events: {}, ownerDocument: document });
    }
    set innerHTML(_) {
      this.refs = new Map(selectors.map(selector => [selector, new Node(selector)]));
      this.refs.get('#onboarding-tutorial-outer-next').nextElementSibling = new Node('outer-art');
    }
    querySelector(selector) { return this.refs.get(selector); }
    get firstElementChild() { return this.children[0]; }
    focus() { document.activeElement = this; }
    closest() { return null; }
    setAttribute() {}
    toggleAttribute() {}
    addEventListener(event, listener) { this.events[event] = listener; }
    append(...nodes) {
      for (const node of nodes) node.parent = this;
      this.children.push(...nodes);
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }
    replaceWith(...nodes) {
      for (const node of nodes) node.parent = this.parent;
      this.parent.children.splice(this.parent.children.indexOf(this), 1, ...nodes);
    }
    remove() {
      this.parent.children.splice(this.parent.children.indexOf(this), 1);
    }
    decode() {
      this.naturalWidth = 264;
      this.naturalHeight = 11;
      const file = this.src.split('/').pop();
      if (file === missingAtlas) return Promise.reject(new Error('Unavailable'));
      return file === holdMotion ? decoding : Promise.resolve();
    }
    animate(cells, timing) {
      this.animation = { cells, timing, currentTime: 0, cancel() { this.cancelled = true; } };
      return this.animation;
    }
  }
  const context = vm.createContext({
    AbortSignal,
    fetch(url) {
      assert.equal(url, '/source-login/lobby-tutorial-art/topic-4.json');
      return Promise.resolve({ ok: true, json: () => structuredClone(manifest) });
    },
    window: {
      matchMedia: () => ({ matches: reduced }),
      setTimeout(callback, delay) { timers.set(callback, delay); return callback; },
      clearTimeout(callback) { timers.delete(callback); },
    },
  });
  const module = new vm.SourceTextModule(source, { context });
  await module.link(() => assert.fail('Unexpected tutorial player dependency'));
  await module.evaluate();
  const host = document.createElement('host');
  module.namespace.mountOnboardingTutorial(host, {
    topicManifest: 'topic-4.json',
    signal: controller.signal,
    onEnter: () => events.push('start'),
    onNext: () => { events.push('exit'); controller.abort(); },
    onUnavailable: () => events.push('unavailable'),
  });
  await tick();
  const view = host.firstElementChild;
  const movie = view.querySelector('.onboarding-tutorial-movie');
  const continueButton = view.querySelector('#onboarding-tutorial-continue');
  const outer = view.querySelector('#onboarding-tutorial-outer-next');

  const frame = () => Number(view.dataset.frame);
  const active = () => view.children.find(node => node.dataset.persistentHold);
  const tiles = () => movie.children.filter(node => node.className === 'onboarding-tutorial-hold-tile');
  const advance = async () => { continueButton.events.click(); await tick(); };
  async function stopAt(expected) {
    for (const [callback] of [...timers].sort((a, b) => a[1] - b[1])) {
      if (!timers.delete(callback)) continue;
      callback();
      await tick();
    }
    assert.equal(frame(), expected);
  }
  return { active, advance, controller, events, frame, host, movie, outer, release, stopAt, tiles };
}

test('Bonus keeps one sprite clock through its authored cuts and removes it at the first outside paint', async () => {
  const run = await mount({ holdMotion: 'bonus-play-74-88.webp' });
  assert.deepEqual(run.events, ['start']);
  assert.equal(run.active(), undefined);
  await run.stopAt(16);
  await run.advance();
  await run.stopAt(34);

  const first = run.active();
  const firstClock = first.firstElementChild.animation;
  assert.equal(first.dataset.persistentHold, '34');
  assert.equal(first.style.pointerEvents, 'none');
  assert.equal(first.style.zIndex, 49);
  assert.equal(firstClock.cells[0].transform, 'translate(-110px, 0px)');
  assert.equal(firstClock.timing.duration, 1000);
  assert.equal(run.tiles().length, 0);
  for (const [motion, stopped, dwell] of [[35, 54, 17], [55, 73, 9]]) {
    firstClock.currentTime += dwell * 1000 / 24;
    const before = firstClock.currentTime;
    await run.advance();
    assert.equal(run.frame(), motion);
    assert.equal(run.active(), first);
    await run.stopAt(stopped);
    assert.equal(run.active(), first);
    assert.equal(first.firstElementChild.animation, firstClock);
    assert.equal(firstClock.currentTime, before);
    assert.equal(run.tiles().length, 0);
  }
  await run.advance();
  assert.equal(run.frame(), 73);
  assert.equal(run.active(), first);
  assert.equal(firstClock.cancelled, undefined);
  run.release();
  await tick();
  assert.equal(run.frame(), 74);
  assert.match(run.movie.firstElementChild.src, /bonus-play-74-88\.webp$/);
  assert.equal(run.active(), undefined);
  assert.equal(firstClock.cancelled, true);

  for (const frame of [88, 115, 132]) {
    await run.stopAt(frame);
    if (frame !== 132) await run.advance();
  }
  const second = run.active();
  const secondClock = second.firstElementChild.animation;
  assert.equal(second.dataset.persistentHold, '132');
  assert.notEqual(secondClock, firstClock);
  assert.equal(secondClock.cells[0].transform, 'translate(-165px, 0px)');
  secondClock.currentTime = 11 * 1000 / 24;
  await run.advance();
  assert.equal(run.frame(), 133);
  assert.equal(run.active(), second);
  await run.stopAt(145);
  assert.equal(run.active(), second);
  assert.equal(second.firstElementChild.animation, secondClock);
  assert.equal(secondClock.currentTime, 11 * 1000 / 24);
  assert.deepEqual(run.tiles().map(tile => tile.style.zIndex), [53, 55]);
  assert.deepEqual(run.tiles().map(tile => tile.firstElementChild.animation.currentTime), [0, 0]);
  await run.advance();
  assert.equal(run.frame(), 146);
  assert.equal(run.active(), undefined);
  assert.equal(secondClock.cancelled, true);
  assert.deepEqual(run.events, ['start']);
  run.controller.abort();
});

test('Bonus clears persistent artwork on exit and starts a new clock on replay', async () => {
  const first = await mount();
  await first.stopAt(16);
  await first.advance();
  await first.stopAt(34);
  const clock = first.active().firstElementChild.animation;
  clock.currentTime = 720;
  first.outer.events.click();
  assert.deepEqual(first.events, ['start', 'exit']);
  assert.equal(clock.cancelled, true);
  assert.equal(first.host.children.length, 0);

  const replay = await mount();
  await replay.stopAt(16);
  await replay.advance();
  await replay.stopAt(34);
  assert.equal(replay.active().firstElementChild.animation.currentTime, 0);
  replay.controller.abort();
});

test('Bonus keeps its still and ordinary holds when persistent animation cannot run', async () => {
  const still = await mount({ reduced: true });
  await still.advance();
  assert.equal(still.frame(), 34);
  assert.equal(still.active(), undefined);
  assert.match(still.movie.firstElementChild.src, /bonus-stop-34\.webp$/);
  assert.equal(still.tiles().length, 0);
  still.controller.abort();

  const missing = await mount({ missingAtlas: 'bonus-hold-74-34.webp' });
  await missing.stopAt(16);
  await missing.advance();
  await missing.stopAt(34);
  assert.equal(missing.active(), undefined);
  assert.match(missing.movie.firstElementChild.src, /bonus-stop-34\.webp$/);
  await missing.advance();
  await missing.stopAt(54);
  assert.equal(missing.active(), undefined);
  assert.equal(missing.tiles().length, 1);
  assert.deepEqual(missing.events, ['start']);
  missing.controller.abort();
});
