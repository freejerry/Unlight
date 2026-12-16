// Battle effects on top of the native layout: the original 3D dice, the original feat cut-in movies, damage and
// healing numbers on the stands. All of them are driven by the battle snapshot; nothing here sends a command.
import { h } from '../../lib/dom.js';
import { sound } from '../../lib/audio.js';
import { playQuestDiceRoll } from '/source-login/quest-dice-roll.js';
import { createQuestFeatPlayback } from '/source-login/quest-battle-feat.js';

const QA = '/source-login/quest-art/';
// SleepThread and most tweens of the original run at Unlight.SPEED.
const SPEED = 1.7;
const STAGE_W = 760;
const STAGE_H = 680;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function wait(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted || !(ms > 0)) return resolve();
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

// A 760x680 authored box, contain-fitted to its parent (feat movies are composed for the whole Flash stage).
function stageBox(className) {
  const box = h(`div.${className}`);
  const fit = () => {
    const parent = box.parentElement;
    if (!parent) return;
    const { width, height } = parent.getBoundingClientRect();
    const k = Math.min(width / STAGE_W, height / STAGE_H);
    box.style.transform = `translate(${(width - STAGE_W * k) / 2}px, ${(height - STAGE_H * k) / 2}px) scale(${k})`;
  };
  return { box, fit };
}

/**
 * mountBattleFx(root, stage, { signal }) → { update(snapshot), fit() }
 * root: the .battle section (cut-ins cover it); stage: the .bt-stage field (dice and numbers stay on the field).
 */
export function mountBattleFx(root, stage, { signal }) {
  const featLayer = stageBox('bt-fx-feats');
  const diceLayer = stageBox('bt-fx-dice');
  const pops = h('div.bt-fx-pops');
  root.append(h('div.bt-fx', null, featLayer.box));
  stage.append(h('div.bt-fx.on-stage', null, diceLayer.box), pops);
  // A phone has no room for a cut-in at stage scale (the 760 px stage is 390 px wide in portrait) and nothing can be
  // touched while a feat plays, so there the cut-in takes the whole screen: each side's panel (a 240x680 slanted
  // strip at x 23-263 of its own side) is enlarged to the screen's height and brought toward the middle, the
  // player's left of centre and the opponent's right, over a darkened field.
  const PANEL_X = 143; // centre of the player's panel on the 760 px stage; the opponent's is mirrored
  const fitFeats = () => {
    featLayer.fit();
    const layout = document.documentElement.dataset.layout;
    const { width, height } = root.getBoundingClientRect();
    const phone = layout === 'tall' || layout === 'short';
    featLayer.box.dataset.full = String(phone);
    if (!phone || !width) return;
    const base = Math.min(width / STAGE_W, height / STAGE_H);
    // Portrait fills the height. Landscape is already as tall as the screen: it closes in on the figure instead.
    const zoom = layout === 'tall' ? (height / STAGE_H) / base : 1.7;
    const left = (width - STAGE_W * base) / 2;
    const at = (share) => (width * share - left) / base; // a screen x as a stage x
    const lean = layout === 'tall' ? 0.42 : 0.36;
    featLayer.box.style.setProperty('--feat-zoom', String(zoom));
    featLayer.box.style.setProperty('--feat-player', `${at(lean) - PANEL_X}px`);
    featLayer.box.style.setProperty('--feat-foe', `${at(1 - lean) - (STAGE_W - PANEL_X)}px`);
  };
  const fit = () => { fitFeats(); diceLayer.fit(); };
  new MutationObserver(() => { featLayer.box.parentElement.dataset.playing = String(Boolean(featLayer.box.querySelector('[data-activated-skill-id]'))); })
    .observe(featLayer.box, { childList: true });
  const resize = new ResizeObserver(fit);
  resize.observe(root);
  resize.observe(stage);
  signal?.addEventListener('abort', () => resize.disconnect(), { once: true });
  requestAnimationFrame(fit);

  const feats = createQuestFeatPlayback(featLayer.box, { signal: signal ?? new AbortController().signal, isCurrent: () => true, wait,
    onSound: (cue) => sound(cue) });
  const seenFeats = new Set();
  const seenDice = new Set();
  const seenBonus = new Set();
  let health = null; // side → { cardId, hp }
  const phone = () => featLayer.box.dataset.full === 'true';
  // Resolves when no cut-in is on the layer any more.
  function featsOver() {
    return new Promise((resolve) => {
      const check = () => {
        if (signal?.aborted || !featLayer.box.querySelector('[data-activated-skill-id]')) { observer.disconnect(); resolve(); }
      };
      const observer = new MutationObserver(check);
      observer.observe(featLayer.box, { childList: true });
      check();
    });
  }

  // FeatScene: each use of a feat starts its cut-in in the command queue (the queue goes on once the clip is up).
  // On a phone the cut-in covers the whole screen, so there the queue waits until it has left.
  async function playFeats(snapshot) {
    const used = snapshot?.feats?.used;
    feats.preload(used);
    const groups = new Map();
    for (const event of used ?? []) {
      if (seenFeats.has(event.sequence)) continue;
      seenFeats.add(event.sequence);
      groups.set(`${event.turn}|${event.exchangeKey}`, event);
    }
    if (!groups.size) return;
    await Promise.all([...groups.values()].map((event) => feats.play(used, event.turn, event.exchangeKey)));
    if (phone()) await featsOver();
  }

  // Duel's battle result: both sides' dice roll together, SleepThread(500) at the client's speed, then the dice
  // leave for the result (DiceResult).
  const DICE_HOLD_MS = Math.trunc(500 / SPEED);
  async function playDice(exchange) {
    const dice = exchange?.dice;
    const key = exchange?.key ?? `${exchange?.turn}:${exchange?.index}`;
    if (!dice?.attackDice?.length || !dice?.defenceDice?.length || seenDice.has(key)) return;
    seenDice.add(key);
    const playerDice = dice.playerAttacks ? dice.attackDice : dice.defenceDice;
    const foeDice = dice.playerAttacks ? dice.defenceDice : dice.attackDice;
    const canvas = h('canvas.bt-fx-dice-roll', { 'aria-hidden': 'true' });
    diceLayer.box.append(canvas);
    try {
      if (!reduced()) await playQuestDiceRoll(canvas, { playerDice, foeDice, playerAttacks: dice.playerAttacks },
        { signal, onThrow: () => sound('dice', { gap: 80 }) });
      await wait(DICE_HOLD_MS, signal);
    } catch { /* the dice record stays authoritative without the 3D roll */ }
    // The dice fade for half a second as the result takes their place.
    canvas.classList.add('out');
    await wait(reduced() ? 0 : 500, signal);
    canvas.remove();
  }

  let distance = 1;
  function pop(side, amount) {
    // quest-battle-exchange: a hit at short range is a blade, at middle and long range a bullet.
    if (amount < 0) sound(distance === 1 ? 'slash' : 'bullet', { gap: 120 });
    const stand = stage.querySelector(`.bt-stand[data-side="${side}"]`);
    const field = stage.getBoundingClientRect();
    const rect = (stand?.lastElementChild ?? stand)?.getBoundingClientRect();
    const x = rect ? rect.left + rect.width / 2 - field.left : field.width * (side === 'player' ? 0.3 : 0.7);
    const y = rect ? rect.top - field.top + rect.height * 0.3 : field.height * 0.4;
    const node = h('div.bt-pop', { dataset: { kind: amount < 0 ? 'damage' : 'heal' } }, `${amount < 0 ? '' : '+'}${Math.abs(amount)}`);
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
    pops.append(node);
    stand?.classList.remove('hit', 'heal');
    void stand?.offsetWidth;
    stand?.classList.add(amount < 0 ? 'hit' : 'heal');
    setTimeout(() => node.remove(), 1400);
  }

  // The active characters' HP against what was shown last: each change pops its number on the stand.
  // Returns the changes, so that the caller can hold the queue as HP.as does (SleepThread(1000) after a damage).
  function trackHealth(snapshot) {
    const next = {};
    const changes = [];
    for (const side of ['player', 'opponent']) {
      const roster = snapshot?.roster?.[side];
      const card = roster?.cards?.[roster.activeIndex];
      if (!card || !Number.isInteger(card.hp)) continue;
      next[side] = { cardId: card.cardId, hp: card.hp };
      const before = health?.[side];
      if (before && before.cardId === card.cardId && before.hp !== card.hp) {
        pop(side, card.hp - before.hp);
        changes.push({ side, amount: card.hp - before.hp });
      }
    }
    health = next;
    return changes;
  }

  // DuelBonusMessImage / BonusMessScene: the notice of a duel bonus (first damage, knockout, survivor, feat) comes
  // in from the left over the table's end, glows, stays a second and leaves. One at a time, in the command queue.
  // `box` is authored in the stage's pixels with the table band's top at y 238.
  const BOUNCE_IN = Array.from({ length: 31 }, (_, tick) => {
    // BetweenAS3 Bounce.easeIn, sampled for the source's 100 ms move from x -140 to x 10.
    const t = 1 - tick / 30;
    const [turn, offset] = t < 1 / 2.75 ? [0, 0] : t < 2 / 2.75 ? [1.5, 0.75] : t < 2.5 / 2.75 ? [2.25, 0.9375] : [2.625, 0.984375];
    return { translate: `${-150 * (7.5625 * (t - turn / 2.75) ** 2 + offset)}px 0` };
  });
  const step = (node, frames, duration, easing = 'linear') => (signal?.aborted ? Promise.resolve()
    : node.animate(frames, { duration, easing, fill: 'forwards' }).finished.catch(() => {}));
  async function playBonus(box, art, { type, value, sequence }) {
    if (seenBonus.has(sequence)) return;
    seenBonus.add(sequence);
    if (!Number.isSafeInteger(value) || value < 1 || signal?.aborted || reduced() || !art) return;
    const frames = { 1: { 1: art.firstAttack }, 2: art.knockoutFrames ?? { 3: art.knockout }, 3: art.survivorFrames ?? {},
      4: art.featFrames ?? { 1: art.feat } }[type];
    const layer = frames?.[type === 1 ? value : Math.min(value, 15)];
    if (!layer?.file) return;
    const image = new Image(layer.width, layer.height);
    image.src = QA + layer.file;
    image.alt = '';
    if (!await image.decode().then(() => true, () => false) || signal?.aborted) return;
    // Where the field is narrower than the band, the notice keeps its 10 px from the field's own left edge.
    const frame = box.getBoundingClientRect();
    const cut = frame.width ? Math.max(0, (stage.getBoundingClientRect().left - frame.left) / (frame.width / STAGE_W)) : 0;
    const notice = h('div.bt-bonus-note', { style: { left: `${10 + cut + layer.x}px`, top: `${174 - 238 + layer.y}px` } }, image);
    box.append(notice);
    const glow = 'drop-shadow(0 0 3px white)';
    try {
      await step(notice, BOUNCE_IN, 100);
      await step(notice, [{ filter: 'drop-shadow(0 0 1.8px red)' }, { filter: glow }], 200);
      await wait(1000, signal);
      await step(notice, [{ filter: glow }, { filter: 'drop-shadow(0 0 0 transparent)' }], 100);
      await step(notice, [{ translate: '0 0' }, { translate: '-150px 0' }], 100, 'cubic-bezier(.55, .085, .68, .53)');
    } finally {
      notice.remove();
    }
  }

  // MoveArrow: after the move cards are opened each side's move points stand as arrows by the table; opposed
  // arrows meet in the middle and cancel, what is left fades (SleepThread(800) around each part).
  async function playArrows(box, presentation, result) {
    const from = presentation?.arrows;
    if (!from || reduced() || signal?.aborted || !(result?.playerPower || result?.opponentPower)) return;
    const { playerX, foeX, y, step: dx, staggerMs, showMs, glowTailMs = 100, holdMs, hideMs, cancelTargetX } = presentation.arrowLayout;
    const holdTime = Math.trunc(holdMs / SPEED);
    const layer = h('div.bt-move-arrows');
    box.append(layer);
    const pairs = [];
    try {
      for (const [power, x, shift] of [[result.playerPower, playerX, dx], [-result.opponentPower, foeX, -dx]]) {
        const source = power > 0 ? from.left : from.right;
        if (!source || !power) continue;
        const side = [];
        for (let i = 0; i < Math.abs(power); i += 1) {
          const image = h('img', { src: QA + source.file, alt: '', draggable: false,
            style: { left: `${x + i * shift + source.x}px`, top: `${y - 238 + source.y}px`, width: `${source.width}px`, height: `${source.height}px` } });
          layer.append(image);
          side.push(image);
          image.animate([
            { opacity: 0, filter: 'drop-shadow(0 0 1.8px red)' },
            { offset: showMs / (showMs + glowTailMs), opacity: 1, filter: 'drop-shadow(0 0 3px #ffff99)' },
            { opacity: 1, filter: 'drop-shadow(0 0 0 transparent)' },
          ], { duration: showMs + glowTailMs, delay: i * staggerMs, fill: 'both' });
        }
        pairs.push(side);
      }
      if (!layer.childElementCount) return;
      await wait(holdTime, signal);
      if (result.playerPower * result.opponentPower < 0 && pairs.length === 2) {
        const count = Math.min(...pairs.map((side) => side.length));
        const cancelled = pairs.flatMap((side) => side.slice(-count).reverse());
        await Promise.all(cancelled.map(async (arrow, i) => {
          const move = cancelTargetX - Number.parseFloat(arrow.style.left);
          await arrow.animate([{ opacity: Number(getComputedStyle(arrow).opacity) }, { opacity: 0, translate: `${move}px 0` }],
            { duration: hideMs, delay: (i % count) * staggerMs, fill: 'both' }).finished.catch(() => {});
          arrow.remove();
        }));
        await wait(holdTime, signal);
      }
      const rest = [...layer.children];
      if (rest.length) {
        await Promise.all(rest.map((arrow) => arrow.animate([{ opacity: Number(getComputedStyle(arrow).opacity) }, { opacity: 0 }],
          { duration: hideMs, fill: 'both' }).finished.catch(() => {})));
      } else await wait(hideMs, signal);
    } finally {
      layer.remove();
    }
  }

  /** What is already on the field when the view opens (a duel joined part of the way) is not played again. */
  function prime(snapshot) {
    for (const event of snapshot?.feats?.used ?? []) seenFeats.add(event.sequence);
    for (const event of snapshot?.bonusEvents ?? []) seenBonus.add(event.sequence);
    const exchange = snapshot?.exchange;
    if (exchange?.dice) seenDice.add(exchange.key ?? `${exchange.turn}:${exchange.index}`);
    feats.preload(snapshot?.feats?.used);
    trackHealth(snapshot);
  }
  function setDistance(value) { if (value) distance = value; }

  return { fit, prime, setDistance, feats: playFeats, dice: playDice, health: trackHealth, bonus: playBonus, arrows: playArrows };
}
