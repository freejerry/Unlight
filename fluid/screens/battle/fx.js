// Battle effects on top of the native layout: the original 3D dice, the original feat cut-in movies, damage and
// healing numbers on the stands. All of them are driven by the battle snapshot; nothing here sends a command.
import { h } from '../../lib/dom.js';
import { sound } from '../../lib/audio.js';
import { playQuestDiceRoll } from '/source-login/quest-dice-roll.js';
import { createQuestFeatPlayback } from '/source-login/quest-battle-feat.js';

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
  let health = null; // side → { cardId, hp }

  function playFeats(used) {
    feats.preload(used);
    const groups = new Map();
    for (const event of used ?? []) {
      if (seenFeats.has(event.sequence)) continue;
      seenFeats.add(event.sequence);
      groups.set(`${event.turn}|${event.exchangeKey}`, event);
    }
    for (const event of groups.values()) void feats.play(used, event.turn, event.exchangeKey);
  }

  async function playDice(exchange) {
    const { dice } = exchange;
    const key = exchange.key ?? `${exchange.turn}:${exchange.index}`;
    if (!dice?.attackDice?.length || !dice?.defenceDice?.length || seenDice.has(key)) return;
    seenDice.add(key);
    const playerDice = dice.playerAttacks ? dice.attackDice : dice.defenceDice;
    const foeDice = dice.playerAttacks ? dice.defenceDice : dice.attackDice;
    const canvas = h('canvas.bt-fx-dice-roll', { 'aria-hidden': 'true' });
    diceLayer.box.append(canvas);
    try {
      if (!reduced()) await playQuestDiceRoll(canvas, { playerDice, foeDice, playerAttacks: dice.playerAttacks },
        { signal, onThrow: () => sound('dice', { gap: 80 }) });
      await wait(500, signal);
      canvas.classList.add('out');
      await wait(500, signal);
    } catch { /* the dice record stays authoritative without the 3D roll */ }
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

  function trackHealth(snapshot) {
    const next = {};
    for (const side of ['player', 'opponent']) {
      const roster = snapshot?.roster?.[side];
      const card = roster?.cards?.[roster.activeIndex];
      if (!card || !Number.isInteger(card.hp)) continue;
      next[side] = { cardId: card.cardId, hp: card.hp };
      const before = health?.[side];
      if (before && before.cardId === card.cardId && before.hp !== card.hp) pop(side, card.hp - before.hp);
    }
    health = next;
  }

  function update(snapshot) {
    if (!snapshot || signal?.aborted) return;
    distance = snapshot.exchange?.distance ?? snapshot.publicMoveDistance ?? distance;
    playFeats(snapshot.feats?.used);
    if (snapshot.exchange?.dice) void playDice(snapshot.exchange);
    trackHealth(snapshot);
  }

  return { update, fit };
}
