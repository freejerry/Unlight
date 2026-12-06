// Run with node --experimental-vm-modules --test tools/legacy-web/check_lobby_tutorial_bonus_phase.mjs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import vm from 'node:vm';

const sourceRoot = new URL('../../source-login/', import.meta.url);
const source = await readFile(new URL('onboarding-tutorial.js', sourceRoot), 'utf8');
const manifest = JSON.parse(await readFile(new URL('lobby-tutorial-art/topic-4.json', sourceRoot), 'utf8'));
const changeManifest = JSON.parse(await readFile(new URL('lobby-tutorial-art/topic-3.json', sourceRoot), 'utf8'));
const deckManifest = JSON.parse(await readFile(new URL('lobby-tutorial-art/topic-10.json', sourceRoot), 'utf8'));
const questManifest = JSON.parse(await readFile(new URL('lobby-tutorial-art/topic-9.json', sourceRoot), 'utf8'));
const tick = () => new Promise(resolve => setImmediate(resolve));
const selectors = [
  'h1', '.onboarding-tutorial-movie', '.onboarding-tutorial-ambience',
  '.onboarding-tutorial-choices', '.onboarding-tutorial-status',
  '#onboarding-tutorial-continue', '#onboarding-tutorial-outer-next',
];

async function mount({ reduced = false, holdMotion, missingAtlas, film = manifest, topic = 'topic-4.json' } = {}) {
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
      Object.assign(this, { type, dataset: {}, children: [], events: {}, ownerDocument: document });
      this.style = { setProperty(name, value) { this[name] = value; } };
    }
    set innerHTML(_) {
      this.refs = new Map(selectors.map(selector => [selector, new Node(selector)]));
      this.refs.get('#onboarding-tutorial-continue').hidden = true;
      this.refs.get('#onboarding-tutorial-outer-next').nextElementSibling = new Node('outer-art');
    }
    querySelector(selector) { return this.refs.get(selector); }
    get firstElementChild() { return this.children[0]; }
    focus() { document.activeElement = this; }
    closest() { return null; }
    setAttribute(key, value) { (this.attributes ??= {})[key] = String(value); }
    getAttribute(key) { return this.attributes?.[key] ?? null; }
    removeAttribute(key) { if (this.attributes) delete this.attributes[key]; }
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
      this.animation = { cells, timing, currentTime: 0, play() { this.cancelled = false; }, cancel() { this.cancelled = true; } };
      return this.animation;
    }
  }
  const context = vm.createContext({
    AbortSignal,
    fetch(url) {
      assert.equal(url, `/source-login/lobby-tutorial-art/${topic}`);
      return Promise.resolve({ ok: true, json: () => structuredClone(film) });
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
    topicManifest: topic,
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
  const activeTracks = () => view.children.filter(node => node.dataset.persistentHold);
  const active = () => activeTracks()[0];
  const tiles = () => movie.children.filter(node => node.className === 'onboarding-tutorial-hold-tile');
  function choice(name) {
    const nodes = view.querySelector('.onboarding-tutorial-choices').children;
    const index = nodes.findIndex(node => node.id === `onboarding-tutorial-${name}`);
    return { button: nodes[index], art: nodes[index + 1] };
  }
  const advance = async () => { continueButton.events.click(); await tick(); };
  async function stopAt(expected, through = Infinity) {
    for (const [callback, delay] of [...timers].sort((a, b) => a[1] - b[1])) {
      if (delay > through) break;
      if (!timers.delete(callback)) continue;
      callback();
      await tick();
    }
    assert.equal(frame(), expected);
  }
  return { active, activeTracks, advance, choice, controller, events, frame, host, movie, outer, release, stopAt, tiles };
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

test('Bonus enables each page after its cursor and keeps the final OK decorative', async () => {
  const run = await mount();
  const next = run.host.firstElementChild.querySelector('#onboarding-tutorial-continue');
  const { button: early } = run.choice('early-continue');
  const { button: decorative } = run.choice('decorative-ok');
  assert.equal(early.events.click, undefined);
  assert.equal(decorative.events.click, undefined);

  for (const stop of [16, 34, 54, 73, 88, 115, 132, 145, 155, 174, 186, 199, 246, 261, 278, 293, 327, 344, 361, 390, 452, 463, 522]) {
    const start = run.frame();
    if (stop === 522) {
      await run.stopAt(start, (512 - start) * 1000 / 24 + .1);
      assert.equal(decorative.hidden, true);
      await run.stopAt(start, (513 - start) * 1000 / 24 + .1);
      assert.equal(decorative.hidden, false);
    }
    await run.stopAt(start, (stop - 1 - start) * 1000 / 24 + .1);
    assert.equal(early.hidden, false);
    assert.equal(next.hidden, true);
    await run.advance();
    assert.equal(run.frame(), start);
    await run.stopAt(stop);
    assert.equal(early.hidden, true);
    assert.equal(next.hidden, false);
    assert.equal(next.style.cursor, 'pointer');
    await run.advance();
  }

  await run.stopAt(539);
  assert.equal(decorative.hidden, false);
  assert.equal(next.hidden, true);
  assert.equal(run.outer.style.cursor, 'pointer');
  run.outer.events.click();
  assert.deepEqual(run.events, ['start', 'exit']);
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

test('a translucent carry stays hidden over a baked still while its clock continues', async () => {
  const film = structuredClone(manifest);
  film.persistentHolds[0].transparent = true;
  const run = await mount({ film, holdMotion: 'bonus-hold-base-34.webp', missingAtlas: 'bonus-hold-base-54.webp' });
  await run.stopAt(16);
  await run.advance();
  await run.stopAt(34);
  const retained = run.active();
  const clock = retained.firstElementChild.animation;
  assert.match(run.movie.firstElementChild.src, /bonus-stop-34\.webp$/);
  assert.equal(retained.style.visibility, 'hidden');
  clock.currentTime = 375;

  run.release();
  await tick();
  assert.match(run.movie.firstElementChild.src, /bonus-hold-base-34\.webp$/);
  assert.equal(run.active(), retained);
  assert.equal(retained.style.visibility, '');
  assert.equal(retained.firstElementChild.animation, clock);
  assert.equal(clock.currentTime, 375);

  await run.advance();
  assert.equal(run.frame(), 35);
  assert.equal(retained.style.visibility, '');
  await run.stopAt(54);
  assert.match(run.movie.firstElementChild.src, /bonus-stop-54\.webp$/);
  assert.equal(retained.style.visibility, 'hidden');
  clock.currentTime = 750;

  await run.advance();
  assert.equal(run.frame(), 55);
  assert.match(run.movie.firstElementChild.src, /bonus-play-55-73\.webp$/);
  assert.equal(run.active(), retained);
  assert.equal(retained.style.visibility, '');
  assert.equal(retained.firstElementChild.animation, clock);
  assert.equal(clock.currentTime, 750);
  assert.equal(clock.cancelled, undefined);
  run.controller.abort();
  assert.equal(clock.cancelled, true);
});

test('a missing required carry fails before progress, while reduced motion uses the baked still', async () => {
  const film = structuredClone(manifest);
  const track = film.persistentHolds[0];
  track.transparent = true;
  const missingAtlas = track.holdFiles[0];

  const full = await mount({ film, missingAtlas });
  assert.deepEqual(full.events, ['unavailable']);
  assert.equal(full.movie.firstElementChild, undefined);
  full.controller.abort();

  const reduced = await mount({ film, missingAtlas, reduced: true });
  assert.deepEqual(reduced.events, ['start']);
  await reduced.advance();
  assert.equal(reduced.frame(), 34);
  assert.equal(reduced.active(), undefined);
  assert.match(reduced.movie.firstElementChild.src, /bonus-stop-34\.webp$/);
  reduced.controller.abort();
});

test('concurrent holds with a shared atlas keep independent phases and expire at their authored frames', async () => {
  const film = structuredClone(manifest);
  const firstHold = film.segments.find(segment => segment.stopFrame === 34);
  const source = firstHold.holdLayers.find(layer => layer.sheet);
  const secondLayer = { ...source, x: 174, depth: 54, sheet: { ...source.sheet, phase: 7 } };
  const ordinaryLayer = { ...source, x: 196, depth: 75 };
  firstHold.holdLayers.push(secondLayer, ordinaryLayer);
  film.persistentHolds.push({ fromFrame: 34, throughFrame: 48, depth: 54, holdFiles: [source.file] });
  const laterHold = film.segments.find(segment => segment.stopFrame === 54);
  const laterLayer = { ...source, x: 218, depth: 58, sheet: { ...source.sheet, phase: 3 } };
  laterHold.holdLayers.push(laterLayer);
  film.persistentHolds.push({ fromFrame: 54, throughFrame: 70, depth: 58, holdFiles: [source.file] });

  const run = await mount({ film });
  await run.stopAt(16);
  await run.advance();
  await run.stopAt(34);
  const [first, second] = run.activeTracks();
  assert.deepEqual(run.activeTracks().map(node => node.dataset.persistentDepth), ['49', '54']);
  assert.deepEqual(run.tiles().map(node => node.style.zIndex), [75]);
  const firstClock = first.firstElementChild.animation;
  const secondClock = second.firstElementChild.animation;
  assert.equal(firstClock.cells[0].transform, 'translate(-110px, 0px)');
  assert.equal(secondClock.cells[0].transform, 'translate(-77px, 0px)');
  firstClock.currentTime = 200;
  secondClock.currentTime = 100;

  await run.advance();
  await run.stopAt(35, (48 - 35) * 1000 / 24);
  assert.deepEqual(run.activeTracks(), [first, second]);
  await run.stopAt(35, (49 - 35) * 1000 / 24);
  assert.deepEqual(run.activeTracks(), [first]);
  assert.equal(secondClock.cancelled, true);
  assert.equal(firstClock.cancelled, undefined);
  assert.equal(firstClock.currentTime, 200);
  await run.stopAt(54);
  assert.equal(run.active(), first);
  assert.equal(first.firstElementChild.animation, firstClock);
  assert.deepEqual(run.activeTracks().map(node => node.dataset.persistentDepth), ['49', '58']);
  const laterClock = run.activeTracks()[1].firstElementChild.animation;
  assert.equal(laterClock.cells[0].transform, 'translate(-33px, 0px)');
  run.controller.abort();
  assert.equal(firstClock.cancelled, true);
  assert.equal(laterClock.cancelled, true);
});

test('an authored Return can receive the click above Continue while its art stays at source depth', async () => {
  const film = structuredClone(manifest);
  film.buttons.return = { label: '返回選單', hit: [709.5, 634.5, 37, 43], depth: 151 };
  for (const stop of [34, 54]) {
    const scene = film.segments.find(segment => segment.stopFrame === stop);
    scene.control.depth = 162;
    scene.choices = [{ button: 'return', targetFrame: 1, stoppedOnly: true, aboveContinue: stop === 34 }];
  }
  const run = await mount({ film });
  await run.stopAt(16);
  await run.advance();
  await run.stopAt(34);
  const { button, art } = run.choice('return');
  assert.equal(button.disabled, false);
  assert.equal(button.style.zIndex, 163);
  assert.equal(art.style.zIndex, 151);
  button.events.click();
  await tick();
  assert.equal(run.frame(), 1);
  assert.deepEqual(run.events, ['start']);

  await run.stopAt(16);
  await run.advance();
  await run.stopAt(34);
  await run.advance();
  await run.stopAt(54);
  assert.equal(button.disabled, true);
  assert.equal(button.style.zIndex, 151);
  assert.equal(art.style.zIndex, 151);
  button.events.click();
  await tick();
  assert.equal(run.frame(), 54);
  run.controller.abort();
});

test('Change shows its transparent Continue hand exactly one frame before each normal stop', async () => {
  const firstHoverFrames = [16, 23, 33, 42, 50, 98, 121, 140, 173, 203, 226, 242, 286, 310, 403, 420, 443, 458];
  assert.deepEqual(changeManifest.buttons['early-continue'], { hit: [0, 0, 760, 680], depth: 155, hoverOnly: true });
  const run = await mount({ film: changeManifest, topic: 'topic-3.json' });
  const { button: hover, art } = run.choice('early-continue');
  assert.equal(hover.type, 'span');
  assert.equal(hover.getAttribute('aria-hidden'), 'true');
  assert.equal(hover.tabIndex, undefined);
  assert.equal(hover.events.click, undefined);
  assert.equal(art.children.length, 0);
  const seen = [];
  for (const { startFrame, stopFrame, control } of changeManifest.segments) {
    await run.stopAt(startFrame, (stopFrame - 2 - startFrame) * 1000 / 24 + .1);
    assert.equal(hover.hidden, true, `frame ${stopFrame - 2}`);
    await run.stopAt(startFrame, (stopFrame - 1 - startFrame) * 1000 / 24 + .1);
    if (control?.type === 'continue') {
      assert.equal(hover.hidden, false, `frame ${stopFrame - 1}`);
      assert.equal(hover.style.pointerEvents, '');
      assert.equal(hover.style.width, '760px');
      assert.equal(hover.style.zIndex, 155);
      seen.push(stopFrame - 1);
    } else {
      assert.equal(hover.hidden, true, `frame ${stopFrame - 1}`);
      assert.equal(run.choice('action-332').button.hidden, true);
    }
    await run.advance();
    assert.equal(run.frame(), startFrame);
    await run.stopAt(stopFrame);
    assert.equal(hover.hidden, true);
    if (control?.type === 'continue') {
      const activeContinue = run.host.firstElementChild.querySelector('#onboarding-tutorial-continue');
      assert.equal(activeContinue.style.cursor, 'pointer');
    }
    if (stopFrame === 332) {
      const gate = run.choice('action-332').button;
      assert.equal(gate.hidden, false);
      await run.advance();
      assert.equal(run.frame(), 332);
      gate.events.click({ detail: 1 });
      await tick();
      assert.equal(run.frame(), 333);
    } else if (control?.type === 'continue') {
      await run.advance();
      assert.equal(run.frame(), stopFrame + 1);
    }
  }
  assert.deepEqual(seen, firstHoverFrames);
  assert.deepEqual(run.events, ['start']);
  run.controller.abort();
});

test('Battle intro, Battle Reward and Event Card show the transparent hand before clickable stops', async () => {
  const routes = [
    [2, [27, 35, 42, 48, 54, 60, 66, 72, 81]],
    [5, [25, 46, 61]],
    [6, [86, 108, 127]],
  ];
  for (const [topic, stops] of routes) {
    const path = `topic-${topic}.json`;
    const film = JSON.parse(await readFile(new URL('lobby-tutorial-art/' + path, sourceRoot), 'utf8'));
    const run = await mount({ film, topic: path });
    const { button: hover, art } = run.choice('continue-preview');
    assert.equal(hover.type, 'span');
    assert.equal(hover.events.click, undefined);
    assert.equal(hover.getAttribute('aria-hidden'), 'true');
    assert.equal(art.children.length, 0);
    const segments = film.segments.slice(0, stops.length);
    assert.deepEqual(segments.map(segment => segment.stopFrame), stops);
    for (const { startFrame, stopFrame } of segments) {
      const advances = stopFrame !== stops.at(-1);
      const through = frame => (frame - startFrame) * 1000 / 24 + .1;
      await run.stopAt(startFrame, through(stopFrame - 2));
      assert.equal(hover.hidden, true);
      await run.stopAt(startFrame, through(stopFrame - 1));
      assert.equal(hover.hidden, !advances);
      if (advances) {
        assert.equal(hover.style.width, '760px');
      }
      await run.advance();
      assert.equal(run.frame(), startFrame);
      await run.stopAt(stopFrame);
      assert.equal(hover.hidden, true);
      const active = run.host.firstElementChild.querySelector('#onboarding-tutorial-continue');
      assert.equal(active.hidden, !advances);
      if (advances) assert.equal(active.style.cursor, 'pointer');
      await run.advance();
      assert.equal(run.frame(), stopFrame + Number(advances));
    }
    assert.deepEqual(run.events, ['start']);
    run.controller.abort();
  }
});

test('Battle Draw keeps its outlined Continue and Return hit areas at their original depths', async () => {
  const path = 'topic-2.json';
  const film = JSON.parse(await readFile(new URL('lobby-tutorial-art/' + path, sourceRoot), 'utf8'));
  const run = await mount({ film, topic: path });
  for (const frame of [27, 35, 42, 48, 54, 60, 66, 72]) {
    await run.stopAt(frame);
    await run.advance();
  }
  await run.stopAt(81);
  run.choice('draw').button.events.click({ detail: 1 });
  await tick();

  const { button: preview } = run.choice('draw-continue-preview');
  const { button: back, art } = run.choice('return');
  const next = run.host.firstElementChild.querySelector('#onboarding-tutorial-continue');
  const outline = 'path("M 0 0 H 760 V 631.5 H 695.5 V 680 H 0 Z")';
  await run.stopAt(82, (167 - 82) * 1000 / 24 + .1);
  assert.equal(preview.hidden, false);
  assert.equal(preview.events.click, undefined);
  assert.equal(preview.style.clipPath, outline);
  assert.equal(back.style.clipPath, 'path("M 16 0 H 72 V 50 H 16 L 0 25 Z")');
  assert.equal(back.style.left, '688px');
  assert.equal(art.style.left, '709.5px');

  await run.stopAt(168);
  assert.equal(preview.hidden, true);
  assert.equal(next.style.clipPath, outline);
  assert.equal(next.style.zIndex, 162);
  assert.equal(back.style.zIndex, 151);
  assert.equal(back.disabled, false);
  for (const frame of [190, 215, 231, 248, 265, 284]) {
    await run.advance();
    await run.stopAt(frame);
  }
  assert.equal(back.disabled, false);
  assert.equal(back.style.left, '772px');
  assert.equal(art.style.left, '793.5px');
  back.events.click({ detail: 1 });
  await tick();
  await run.stopAt(81);
  assert.equal(next.style.clipPath, '');
  assert.equal(back.hidden, true);
  run.controller.abort();
});

test('Battle Move switches between outlined pagers and the original action gates', async () => {
  const path = 'topic-2.json';
  const film = JSON.parse(await readFile(new URL('lobby-tutorial-art/' + path, sourceRoot), 'utf8'));
  const run = await mount({ film, topic: path });
  for (const frame of [27, 35, 42, 48, 54, 60, 66, 72]) {
    await run.stopAt(frame);
    await run.advance();
  }
  await run.stopAt(81);
  run.choice('movement').button.events.click({ detail: 1 });
  await tick();

  const { button: preview } = run.choice('draw-continue-preview');
  const { button: back } = run.choice('return');
  const { button: card } = run.choice('action-514');
  const next = run.host.firstElementChild.querySelector('#onboarding-tutorial-continue');
  await run.stopAt(289, (329 - 289) * 1000 / 24 + .1);
  assert.equal(preview.hidden, false);
  assert.equal(preview.events.click, undefined);
  assert.equal(back.style.zIndex, 151);
  assert.equal(card.hidden, true);

  for (const frame of [330, 354, 376, 396, 421, 451, 476, 487]) {
    await run.stopAt(frame);
    assert.equal(next.style.clipPath, preview.style.clipPath);
    assert.equal(next.style.cursor, 'pointer');
    await run.advance();
  }
  await run.stopAt(488, (513 - 488) * 1000 / 24 + .1);
  assert.equal(preview.hidden, true);
  assert.equal(card.hidden, true);
  await run.stopAt(514);
  assert.equal(next.hidden, true);
  assert.equal(next.style.clipPath, '');
  assert.equal(back.disabled, false);
  assert.equal(card.style.cursor, 'pointer');
  await run.advance();
  assert.equal(run.frame(), 514);
  card.events.click({ detail: 1 });
  await tick();
  assert.equal(run.frame(), 515);
  for (const [start, frame] of [[515, 540], [541, 568], [569, 598]]) {
    const { button: action } = run.choice(`action-${frame}`);
    await run.stopAt(start, (frame - 1 - start) * 1000 / 24 + .1);
    assert.equal(preview.hidden, true);
    assert.equal(action.hidden, true);
    await run.stopAt(frame);
    assert.equal(next.hidden, true);
    assert.equal(next.style.clipPath, '');
    assert.equal(action.style.cursor, 'pointer');
    assert.equal(back.style.clipPath, 'path("M 16 0 H 72 V 50 H 16 L 0 25 Z")');
    action.events.click({ detail: 1 });
    await tick();
    assert.equal(run.frame(), frame + 1);
  }
  for (const frame of [613, 631, 641, 676]) {
    const start = run.frame();
    await run.stopAt(start, (frame - 1 - start) * 1000 / 24 + .1);
    assert.equal(preview.hidden, false);
    await run.stopAt(frame);
    assert.equal(next.style.clipPath, preview.style.clipPath);
    await run.advance();
  }
  const { button: confirm } = run.choice('action-693');
  for (const frame of [690, 691, 692]) {
    await run.stopAt(677, (frame - 677) * 1000 / 24 + .1);
    const { button: displayed } = run.choice(`move-confirm-preview-${frame}`);
    assert.equal(displayed.hidden, false);
    assert.equal(displayed.events.click, undefined);
    assert.equal(confirm.hidden, true);
    await run.advance();
    assert.equal(run.frame(), 677);
  }
  await run.stopAt(693);
  assert.equal(next.hidden, true);
  assert.equal(confirm.style.cursor, 'pointer');
  assert.equal(run.choice('move-confirm-preview-692').button.hidden, true);
  confirm.events.click({ detail: 1 });
  await tick();
  assert.equal(run.frame(), 694);
  for (const frame of [744, 765, 785, 820, 837, 855, 874]) {
    const start = run.frame();
    await run.stopAt(start, (frame - 1 - start) * 1000 / 24 + .1);
    assert.equal(preview.hidden, false);
    await run.stopAt(frame);
    assert.equal(next.style.clipPath, preview.style.clipPath);
    await run.advance();
  }
  await run.stopAt(81);
  assert.equal(next.style.clipPath, '');
  run.controller.abort();
});

test('Battle Attack uses the authored card gates and page controls', async () => {
  const topic = 'topic-2.json';
  const film = JSON.parse(await readFile(new URL('lobby-tutorial-art/' + topic, sourceRoot), 'utf8'));
  const run = await mount({ film, topic });
  for (const stop of [27, 35, 42, 48, 54, 60, 66, 72]) {
    await run.stopAt(stop);
    await run.advance();
  }
  await run.stopAt(81);
  run.choice('attack').button.events.click({ detail: 1 });
  await tick();
  const next = run.host.firstElementChild.querySelector('#onboarding-tutorial-continue');
  const { button: outline } = run.choice('draw-continue-preview');
  const { button: idleConfirm } = run.choice('attack-idle-confirm');
  const { button: card } = run.choice('action-920');
  for (const stop of [896, 920, 943, 963, 1026, 1049]) {
    const first = run.frame();
    await run.stopAt(first, (stop - 1 - first) * 1000 / 24 + .1);
    assert.equal(idleConfirm.hidden, false);
    assert.equal(idleConfirm.events.click, undefined);
    assert.equal(card.hidden, true);
    assert.equal(outline.hidden, stop === 920);
    await run.stopAt(stop);
    if (stop === 920) {
      assert.equal(next.hidden, true);
      assert.equal(card.style.cursor, 'pointer');
      await run.advance();
      assert.equal(run.frame(), 920);
      card.events.click({ detail: 1 });
      await tick();
    } else {
      assert.equal(next.style.clipPath, outline.style.clipPath);
      await run.advance();
    }
    assert.equal(run.frame(), stop + 1);
  }
  const { button: secondCard } = run.choice('action-1079');
  const { button: confirm } = run.choice('action-1111');
  await run.stopAt(1050, 28 * 1000 / 24 + .1);
  assert.equal(secondCard.hidden, true);
  assert.equal(idleConfirm.hidden, false);
  await run.stopAt(1079);
  assert.equal(secondCard.hidden, false);
  assert.equal(secondCard.style.cursor, 'pointer');
  secondCard.events.click({ detail: 1 });
  await tick();
  await run.stopAt(1080, 27 * 1000 / 24 + .1);
  assert.equal(secondCard.hidden, true);
  assert.equal(idleConfirm.hidden, false);
  assert.equal(confirm.hidden, true);
  const previewFrames = [1108, 1109, 1110];
  for (const frame of previewFrames) {
    await run.stopAt(1080, (frame - 1080) * 1000 / 24 + .1);
    assert.equal(idleConfirm.hidden, true);
    assert.equal(confirm.hidden, true);
    for (const previewFrame of previewFrames) {
      const { button, art } = run.choice('attack-confirm-preview-' + previewFrame);
      assert.equal(button.hidden, previewFrame !== frame);
      assert.equal(button.events.click, undefined);
      assert.equal(art.hidden, previewFrame !== frame);
    }
  }
  await run.stopAt(1111);
  assert.equal(run.choice('attack-confirm-preview-1110').button.hidden, true);
  assert.equal(confirm.hidden, false);
  assert.equal(confirm.disabled, false);
  assert.equal(confirm.style.cursor, 'pointer');
  confirm.events.click({ detail: 1 });
  await tick();
  assert.equal(run.frame(), 1112);
  assert.equal(confirm.hidden, true);

  const { button: back } = run.choice('return');
  assert.equal(outline.events.click, undefined);
  for (const stop of [1165, 1202, 1253, 1280, 1304, 1368, 1434, 1458, 1479]) {
    const first = run.frame();
    if (stop === 1253) {
      await run.stopAt(first, (1227 - first) * 1000 / 24 + .1);
      assert.equal(outline.hidden, true);
      assert.equal(next.hidden, true);
      await run.advance();
      assert.equal(run.frame(), first);
    }
    await run.stopAt(first, (stop - 1 - first) * 1000 / 24 + .1);
    assert.equal(outline.hidden, false);
    assert.equal(next.hidden, true);
    await run.advance();
    assert.equal(run.frame(), first);
    await run.stopAt(stop);
    assert.equal(outline.hidden, true);
    assert.equal(next.style.clipPath, outline.style.clipPath);
    assert.equal(next.style.cursor, 'pointer');
    assert.equal(back.hidden, false);
    await run.advance();
  }
  await run.stopAt(81);
  run.controller.abort();
});

test('Battle Defense displays each original control before it accepts input', async () => {
  const topic = 'topic-2.json';
  const film = JSON.parse(await readFile(new URL('lobby-tutorial-art/' + topic, sourceRoot), 'utf8'));
  const run = await mount({ film, topic });
  for (const frame of [27, 35, 42, 48, 54, 60, 66, 72]) {
    await run.stopAt(frame);
    await run.advance();
  }
  await run.stopAt(81);
  run.choice('defense').button.events.click({ detail: 1 });
  await tick();
  const next = run.host.firstElementChild.querySelector('#onboarding-tutorial-continue');
  const { button: outline } = run.choice('draw-continue-preview');
  const { button: back } = run.choice('return');
  for (const stop of [1503, 1596]) {
    const first = run.frame();
    await run.stopAt(first, (stop - 1 - first) * 1000 / 24 + .1);
    assert.equal(outline.hidden, false);
    assert.equal(outline.events.click, undefined);
    await run.stopAt(stop);
    assert.equal(next.style.clipPath, outline.style.clipPath);
    await run.advance();
  }
  for (const stop of [1622, 1641]) {
    const first = run.frame();
    const { button: preview } = run.choice(`defense-preview-${stop - 1}`);
    const { button: action } = run.choice(`action-${stop}`);
    await run.stopAt(first, (stop - 2 - first) * 1000 / 24 + .1);
    assert.equal(preview.hidden, true);
    await run.stopAt(first, (stop - 1 - first) * 1000 / 24 + .1);
    assert.equal(preview.hidden, false);
    assert.equal(preview.events.click, undefined);
    assert.equal(action.hidden, true);
    await run.advance();
    assert.equal(run.frame(), first);
    await run.stopAt(stop);
    assert.equal(preview.hidden, true);
    assert.equal(next.hidden, true);
    assert.equal(action.style.cursor, 'pointer');
    assert.equal(back.style.clipPath, 'path("M 16 0 H 72 V 50 H 16 L 0 25 Z")');
    action.events.click({ detail: 1 });
    await tick();
    assert.equal(run.frame(), stop + 1);
  }
  for (const stop of [1658, 1678, 1735]) {
    const first = run.frame();
    await run.stopAt(first, (stop - 1 - first) * 1000 / 24 + .1);
    assert.equal(outline.hidden, false);
    await run.stopAt(stop);
    assert.equal(next.style.clipPath, outline.style.clipPath);
    await run.advance();
  }
  const { button: confirmPreview } = run.choice('defense-confirm-preview-1758');
  const { button: confirm } = run.choice('action-1759');
  await run.stopAt(1736, (1757 - 1736) * 1000 / 24 + .1);
  assert.equal(confirmPreview.hidden, true);
  await run.stopAt(1736, (1758 - 1736) * 1000 / 24 + .1);
  assert.equal(confirmPreview.hidden, false);
  assert.equal(confirmPreview.events.click, undefined);
  assert.equal(confirm.hidden, true);
  await run.advance();
  assert.equal(run.frame(), 1736);
  await run.stopAt(1759);
  assert.equal(confirmPreview.hidden, true);
  assert.equal(confirm.style.cursor, 'pointer');
  confirm.events.click({ detail: 1 });
  await tick();
  assert.equal(run.frame(), 1760);
  for (const stop of [1841, 1865, 1879]) {
    const first = run.frame();
    await run.stopAt(first, (stop - 1 - first) * 1000 / 24 + .1);
    assert.equal(outline.hidden, false);
    await run.stopAt(stop);
    assert.equal(next.style.clipPath, outline.style.clipPath);
    if (stop < 1879) await run.advance();
  }
  assert.equal(back.style.left, '772px');
  back.events.click({ detail: 1 });
  await tick();
  await run.stopAt(81);
  assert.equal(back.hidden, true);
  run.controller.abort();
});

test('Chapter 3 carries its opening marker through covered motion and four layered stops', async () => {
  const film = JSON.parse(await readFile(new URL('onboarding-tutorial-art/chapter-3.json', sourceRoot), 'utf8'));
  const run = await mount({ film, topic: 'chapter-3.json' });
  await run.stopAt(24);
  const actor = run.activeTracks().find(node => node.dataset.persistentHold === '24');
  assert.equal(actor.dataset.persistentDepth, '20');
  const clocks = actor.children.map(part => part.children[0].animation);
  const paintedImage = () => actor.children.find(node => !node.hidden)?.firstElementChild;
  assert.match(paintedImage().src, /chapter-3-layer-14-/);
  const allClocks = () => {
    assert.equal(run.activeTracks().find(node => node.dataset.persistentHold === '24'), actor);
    clocks.forEach((clock, index) => {
      assert.equal(actor.children[index].children[0].animation, clock);
      assert.equal(clock.cancelled, undefined);
      assert.equal(clock.currentTime, 41.67);
    });
  };
  clocks.forEach(clock => { clock.currentTime = 41.67; });

  for (const stop of [29, 34, 59]) {
    await run.advance();
    await run.stopAt(stop);
    allClocks();
  }
  let start = 60;
  for (const stop of [66, 72, 78, 84, 90]) {
    await run.advance();
    await run.stopAt(start, (stop - start - 1) * 1000 / 24 + .1);
    allClocks();
    assert.match(paintedImage().src, new RegExp('chapter-3-marker-overlap-' + (stop - 1) + '.webp'));
    await run.stopAt(stop);
    if (stop !== 90) {
      allClocks();
      assert.match(paintedImage().src, /chapter-3-layer-14-/);
      assert.equal(paintedImage().parent.style.zIndex, 20);
      assert.equal(run.movie.children.some(layer => layer.style.zIndex === 110), true);
    }
    start = stop + 1;
  }
  assert.equal(run.activeTracks().includes(actor), false);
  assert.ok(clocks.every(clock => clock.cancelled));
  assert.deepEqual(run.events, ['start']);
  run.controller.abort();
});

test('Change keeps each nested card loop on its own clock across stops until the root paints over it', async () => {
  const run = await mount({ film: changeManifest, topic: 'topic-3.json' });
  const byDepth = () => new Map(run.activeTracks().map(node => [node.dataset.persistentDepth, node]));
  for (const frame of [17, 24]) {
    await run.stopAt(frame);
    await run.advance();
  }
  await run.stopAt(34);
  const sprite = byDepth().get('33');
  const spriteImages = sprite.className === 'onboarding-tutorial-hold-parts'
    ? sprite.children.map(tile => tile.firstElementChild)
    : [sprite.firstElementChild];
  const spriteClocks = spriteImages.map(image => image.animation);
  const wait = 5 * 1000 / 24;
  assert.equal(sprite.dataset.persistentHold, '34');
  for (const clock of spriteClocks) clock.currentTime = wait;
  for (const frame of [43, 51]) {
    await run.advance();
    await run.stopAt(frame);
    assert.equal(byDepth().get('33'), sprite);
    assert.ok(spriteClocks.every(clock => clock.currentTime === wait));
  }
  assert.equal(run.tiles().filter(tile => tile.style.zIndex === 33).length, 0);
  await run.advance();
  const poses = [[610, 205], [635, 198], [661, 191], [686, 184], [712, 177]];
  for (const [index, [x, y]] of poses.entries()) {
    const frame = 53 + index;
    await run.stopAt(52, (frame - 52) * 1000 / 24 + .1);
    assert.equal(byDepth().get('33'), sprite, `same actor at frame ${frame}`);
    const visible = sprite.children.find(tile => !tile.hidden);
    assert.equal(visible.style.transform, `translate(${x}px, ${y}px)`);
    assert.match(visible.firstElementChild.src, new RegExp(`change-carry-52-${frame}\\.webp$`));
    assert.equal(visible.firstElementChild.animation, spriteClocks[index + 1]);
    assert.ok(spriteClocks.every(clock => clock.currentTime === wait));
    if (frame === 57) {
      assert.match(run.movie.style.mask, /712px 177px \/ 63px 82px/);
    } else {
      assert.ok(!run.movie.style.mask);
    }
  }
  await run.stopAt(52, (58 - 52) * 1000 / 24 + .1);
  assert.equal(byDepth().get('33'), undefined);
  assert.equal(run.movie.style.mask, '');
  assert.ok(spriteClocks.every(clock => clock.cancelled));
  await run.stopAt(99);

  const cards = byDepth();
  assert.deepEqual([...cards.keys()].sort(), ['63', '70', '77', '84']);
  const clock = depth => cards.get(depth).firstElementChild.animation;
  clock('77').currentTime = 7 * 1000 / 24;
  for (const frame of [122, 141, 174]) {
    await run.advance();
    await run.stopAt(frame);
  }
  // The 63 and 84 copies end at frame 155, where the root draws over them; 77 runs on through 243.
  const later = byDepth();
  assert.equal(later.get('77'), cards.get('77'));
  assert.equal(clock('77').currentTime, 7 * 1000 / 24);
  assert.notEqual(later.get('63'), cards.get('63'));
  assert.equal(clock('63').cancelled, true);
  assert.equal(later.get('63').dataset.persistentHold, '174');
  run.controller.abort();
});


test('Quest Search and Strategy show a hand and can branch as soon as they appear', async () => {
  const run = await mount({ film: questManifest, topic: 'topic-9.json' });
  for (const frame of [26, 43, 57]) {
    await run.stopAt(frame);
    await run.advance();
  }
  await run.stopAt(58, (65 - 58) * 1000 / 24 + .1);
  const { button: search } = run.choice('search');
  const { button: strategy } = run.choice('quest');
  assert.equal(search.getAttribute('aria-disabled'), null);
  assert.equal(search.style.cursor, 'pointer');
  assert.equal(strategy.style.cursor, 'pointer');
  strategy.events.click({ detail: 1 });
  await tick();
  assert.equal(run.frame(), 179);

  for (const frame of [201, 222, 243, 264, 287, 311, 334, 357, 368]) {
    await run.stopAt(frame);
    await run.advance();
  }
  await run.stopAt(58, (65 - 58) * 1000 / 24 + .1);
  assert.equal(search.getAttribute('aria-disabled'), null);
  search.events.click({ detail: 1 });
  await tick();
  assert.equal(run.frame(), 73);
  run.controller.abort();
});

test('Quest takes the pointer one frame before each authored Continue and Return', async () => {
  const run = await mount({ film: questManifest, topic: 'topic-9.json' });
  const { button: hover } = run.choice('early-continue');
  assert.ok(hover);
  assert.equal(hover.getAttribute('aria-hidden'), 'true');
  assert.equal(hover.events.click, undefined);
  assert.deepEqual(questManifest.buttons['early-continue'], { hit: [0, 0, 760, 680], depth: 42, hoverOnly: true });
  const { segments } = questManifest;
  const earlyFrames = [25, 42, 56, 95, 108, 130, 152, 166, 177, 200, 221, 242, 263, 286, 310, 333, 356, 367];
  assert.deepEqual(segments.flatMap(({ choices }) => (choices ?? [])
    .filter(({ button }) => button === 'early-continue').map(choice => {
      assert.equal(choice.fromFrame, choice.toFrame);
      return choice.fromFrame;
    })), earlyFrames);
  for (const { startFrame, stopFrame } of segments.slice(0, 3)) {
    await run.stopAt(startFrame, (stopFrame - 2 - startFrame) * 1000 / 24 + .1);
    assert.equal(hover.hidden, true);
    await run.stopAt(startFrame, (stopFrame - 1 - startFrame) * 1000 / 24 + .1);
    assert.equal(hover.hidden, false);
    assert.equal(hover.style.pointerEvents, '');
    await run.advance();
    assert.equal(run.frame(), startFrame);
    await run.stopAt(stopFrame);
    assert.equal(hover.hidden, true);
    const activeContinue = run.host.firstElementChild.querySelector('#onboarding-tutorial-continue');
    assert.equal(activeContinue.style.cursor, 'pointer');
    await run.advance();
  }
  run.controller.abort();
});

test('Deck choices take the pointer from frame 202 and activate from frame 209', async () => {
  const run = await mount({ film: deckManifest, topic: 'topic-10.json' });
  for (const stop of [31, 50, 75, 98, 113, 134, 156, 192]) {
    await run.stopAt(stop);
    await run.advance();
  }
  await run.stopAt(193, 9 * 1000 / 24 + 0.1);
  for (const name of ['binder', 'card', 'deck', 'level']) {
    const { button, art } = run.choice(name);
    assert.equal(art.hidden, false);
    assert.equal(button.disabled, false, name);
    assert.equal(button.getAttribute('aria-disabled'), 'true');
    assert.equal(button.tabIndex, -1);
    assert.equal(button.style.cursor, 'pointer');
    button.events.click({ detail: 1 });
    await tick();
    assert.equal(run.frame(), 193);
  }
  await run.stopAt(193, 16 * 1000 / 24 + 0.1);
  const binder = run.choice('binder').button;
  assert.equal(binder.getAttribute('aria-disabled'), null);
  assert.equal(binder.tabIndex, 0);
  assert.equal(binder.style.cursor, 'pointer');
  binder.events.click({ detail: 1 });
  await tick();
  assert.equal(run.frame(), 212);
  for (const stop of [229, 253, 274, 312, 336, 468, 486]) {
    await run.stopAt(stop);
    await run.advance();
  }
  assert.equal(run.frame(), 202);
  assert.equal(binder.getAttribute('aria-disabled'), 'true');
  assert.equal(binder.style.cursor, 'pointer');
  assert.deepEqual(run.events, ['start']);
  run.controller.abort();
});

test('Duel Channel previews page controls and keeps the marker clock across stops', async () => {
  const path = 'topic-11.json';
  const film = JSON.parse(await readFile(new URL('lobby-tutorial-art/' + path, sourceRoot), 'utf8'));
  const run = await mount({ film, topic: path });
  for (const frame of [32, 52, 77, 102, 127]) {
    await run.stopAt(frame);
    await run.advance();
  }
  await run.stopAt(149);
  run.choice('channel').button.events.click({ detail: 1 });
  await tick();
  const { button: preview } = run.choice('channel-page-preview');
  const next = run.host.firstElementChild.querySelector('#onboarding-tutorial-continue');
  assert.equal(preview.events.click, undefined);
  const stopAtPage = async stop => {
    const start = run.frame();
    await run.stopAt(start, (stop - 1 - start) * 1000 / 24 + .1);
    assert.equal(preview.hidden, false);
    assert.equal(next.hidden, true);
    await run.advance();
    assert.equal(run.frame(), start);
    await run.stopAt(stop);
    assert.equal(preview.hidden, true);
    assert.equal(next.style.cursor, 'pointer');
  };
  await stopAtPage(169);
  const marker = run.active();
  assert.ok(marker);
  assert.equal(marker.dataset.persistentDepth, '16');
  const clocks = marker.children.map(cell => cell.firstElementChild.animation);
  const visible = () => marker.children.find(cell => !cell.hidden);
  assert.equal(visible().style.transform, 'translate(13px, 40px)');
  const dwell = 7 * 1000 / 24;
  for (const clock of clocks) clock.currentTime = dwell;

  await run.advance();
  const positions = [[170, 'translate(180px, 34px)'], [171, 'translate(183px, 36px)'],
    [172, 'translate(186px, 38px)'], [173, 'translate(189px, 40px)']];
  for (const [frame, transform] of positions) {
    await run.stopAt(170, (frame - 170) * 1000 / 24 + .1);
    assert.equal(run.active(), marker);
    assert.equal(visible().style.transform, transform);
    assert.equal(visible().firstElementChild.animation.currentTime, dwell);
  }
  await stopAtPage(192);
  assert.equal(run.active(), marker);
  assert.equal(visible().style.transform, 'translate(189px, 40px)');
  assert.equal(visible().firstElementChild.animation, clocks[0]);
  assert.equal(clocks[0].currentTime, dwell);
  await run.advance();
  assert.equal(run.frame(), 193);
  assert.equal(run.active(), undefined);
  assert.ok(clocks.every(clock => clock.cancelled));
  await stopAtPage(206);
  await run.advance();
  await stopAtPage(218);
  assert.equal(next.style.left, '0px');
  assert.equal(next.style.top, '0px');
  await run.advance();
  await run.stopAt(149);
  assert.deepEqual(run.events, ['start']);
  run.controller.abort();
});

test('Duel Room matches the page gates while carrying both indicator clocks through frame 242', async () => {
  const path = 'topic-11.json';
  const film = JSON.parse(await readFile(new URL('lobby-tutorial-art/' + path, sourceRoot), 'utf8'));
  const run = await mount({ film, topic: path });
  for (const frame of [32, 52, 77, 102, 127]) {
    await run.stopAt(frame);
    await run.advance();
  }
  await run.stopAt(149);
  run.choice('room').button.events.click({ detail: 1 });
  await tick();
  const { button: preview } = run.choice('room-page-preview');
  const next = run.host.firstElementChild.querySelector('#onboarding-tutorial-continue');
  assert.equal(preview.events.click, undefined);
  const stopAtPage = async stop => {
    const start = run.frame();
    await run.stopAt(start, (stop - 1 - start) * 1000 / 24 + .1);
    assert.equal(preview.hidden, false);
    assert.equal(next.hidden, true);
    await run.advance();
    assert.equal(run.frame(), start);
    await run.stopAt(stop);
    assert.equal(preview.hidden, true);
    assert.equal(next.style.cursor, 'pointer');
  };
  await stopAtPage(233);
  await run.advance();
  await stopAtPage(241);
  assert.equal(next.style.top, '1px');
  assert.equal(next.style.clipPath, preview.style.clipPath);
  const indicator = depth => run.activeTracks().find(node => node.dataset.persistentDepth === depth);
  const carriedCue = () => run.host.firstElementChild.children.find(node => node.className === 'onboarding-tutorial-cue');
  const cue = carriedCue();
  assert.ok(cue);
  assert.equal(cue.getAttribute('aria-hidden'), 'true');
  const marker = indicator('16');
  const guide = indicator('20');
  assert.ok(marker);
  assert.ok(guide);
  const markerClock = marker.firstElementChild.animation;
  const guideClocks = guide.children.map(layer => layer.firstElementChild.animation);
  const guideImage = () => guide.children.find(layer => !layer.hidden).firstElementChild;
  assert.match(guideImage().src, /duel-hold-77-241\.webp$/);
  const wait = 7 * 1000 / 24;
  for (const clock of [markerClock, ...guideClocks]) clock.currentTime = wait;

  await run.advance();
  assert.equal(run.frame(), 242);
  assert.equal(indicator('16'), marker);
  assert.equal(indicator('20'), guide);
  assert.equal(marker.firstElementChild.animation, markerClock);
  assert.equal(guideImage().animation, guideClocks[1]);
  assert.match(guideImage().src, /duel-hold-77-242\.webp$/);
  for (const clock of [markerClock, ...guideClocks]) assert.equal(clock.currentTime, wait);

  assert.equal(carriedCue(), cue);
  await run.stopAt(242, 1000 / 24 + .1);
  assert.deepEqual(run.activeTracks(), []);
  assert.ok([markerClock, ...guideClocks].every(clock => clock.cancelled));
  assert.equal(carriedCue(), cue);
  await run.stopAt(242, 2 * 1000 / 24 + .1);
  assert.equal(carriedCue(), undefined);
  await stopAtPage(274);
  assert.ok(run.movie.children.find(node => node.className === 'onboarding-tutorial-cue'));
  for (const frame of [284, 304, 317, 329, 338]) {
    await run.advance();
    await stopAtPage(frame);
  }
  assert.equal(next.style.top, '-1px');
  assert.equal(next.style.left, '-1px');
  assert.equal(next.style.clipPath, preview.style.clipPath);
  await run.advance();
  await run.stopAt(149);
  run.controller.abort();
});


test('Duel Quick Match gives each page a one-frame cursor preview before accepting a click', async () => {
  const path = 'topic-11.json';
  const film = JSON.parse(await readFile(new URL('lobby-tutorial-art/' + path, sourceRoot), 'utf8'));
  const run = await mount({ film, topic: path });
  for (const frame of [32, 52, 77, 102, 127]) {
    await run.stopAt(frame);
    await run.advance();
  }
  await run.stopAt(149);
  run.choice('quick').button.events.click({ detail: 1 });
  await tick();

  const { button: preview } = run.choice('quick-page-preview');
  const next = run.host.firstElementChild.querySelector('#onboarding-tutorial-continue');
  assert.equal(preview.events.click, undefined);
  for (const stop of [353, 365, 390, 403, 419]) {
    const start = run.frame();
    await run.stopAt(start, (stop - 1 - start) * 1000 / 24 + .1);
    assert.equal(preview.hidden, false);
    assert.equal(next.hidden, true);
    await run.advance();
    assert.equal(run.frame(), start);
    await run.stopAt(stop);
    assert.equal(preview.hidden, true);
    assert.equal(next.style.cursor, 'pointer');
    if (stop === 419) {
      assert.equal(next.style.top, '-1px');
      assert.equal(next.style.left, '-1px');
      assert.equal(next.style.clipPath, preview.style.clipPath);
    }
    await run.advance();
  }

  await run.stopAt(149);
  run.controller.abort();
});

const earlyMenus = [
  { name: 'Battle', topic: 2, intro: [27, 35, 42, 48, 54, 60, 66, 72],
    start: 73, from: 74, enabled: 81, stop: 81, button: 'draw', branch: 82 },
  { name: 'Match', topic: 11, intro: [32, 52, 77, 102, 127],
    start: 128, from: 141, enabled: 147, stop: 149, button: 'channel', branch: 150 },
  { name: 'Weapon Combine', topic: 14, intro: [35, 56, 94],
    start: 95, from: 107, enabled: 114, stop: 116, button: 'synthesis', branch: 117 },
];
for (const {name, topic, intro, start, from, enabled, stop, button, branch} of earlyMenus) {
  test(`${name} keeps early pointer feedback separate from branch clicks`, async () => {
    const path = `topic-${topic}.json`;
    const film = JSON.parse(await readFile(new URL('lobby-tutorial-art/' + path, sourceRoot), 'utf8'));
    const run = await mount({ film, topic: path });
    for (const frame of intro) {
      await run.stopAt(frame);
      if (topic === 14 && frame === 56) {
        run.choice('action-56').button.events.click({ detail: 1 });
        await tick();
      } else {
        await run.advance();
      }
    }
    if (topic === 14) {
      const { button: binder } = run.choice('binder');
      await run.stopAt(start, (104 - start) * 1000 / 24 + .1);
      assert.equal(binder.hidden, true);
      for (const frame of [105, 106]) {
        await run.stopAt(start, (frame - start) * 1000 / 24 + .1);
        assert.equal(binder.hidden, false);
        assert.equal(binder.style.pointerEvents, '');
        assert.equal(binder.getAttribute('aria-hidden'), 'true');
        assert.equal(binder.events.click, undefined);
      }
    }
    await run.stopAt(start, (from - start) * 1000 / 24 + .1);
    if (topic === 14) assert.equal(run.choice('binder').button.hidden, true);
    const menu = film.segments.find(segment => segment.startFrame === start);
    for (const choice of menu.choices.filter(entry => entry.fromFrame === from)) {
      const { button: early } = run.choice(choice.button);
      assert.equal(early.style.cursor, 'pointer');
      assert.equal(early.getAttribute('aria-disabled'), 'true');
      assert.equal(early.tabIndex, -1);
      early.events.click({ detail: 1 });
      await tick();
      assert.equal(run.frame(), start);
    }
    await run.stopAt(enabled === stop ? stop : start, (enabled - start) * 1000 / 24 + .1);
    const { button: action } = run.choice(button);
    assert.equal(action.getAttribute('aria-disabled'), null);
    assert.equal(action.tabIndex, 0);
    assert.equal(action.style.cursor, 'pointer');
    action.events.click({ detail: 1 });
    await tick();
    assert.equal(run.frame(), branch);
    assert.deepEqual(run.events, ['start']);
    run.controller.abort();
  });
}
