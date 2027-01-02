import { pageZoom, viewportRect } from './stage-zoom.js';
import { createOpeningPop } from './opening-pop.js';
import { AVATAR_WIDTH, AVATAR_HEIGHT } from './lobby-avatar.js';
import { LANG } from './language.js';
import { replaceAvatarName } from './dialogue-text.js';
import { playQuestBattleEffect } from './bgm.js';
import { mountFlexScrollBar } from './flex-scrollbar.js';
import { BATTLE_CARD_ART, battleCardControls, battleCharacterReverse, battleExchangeArt, battlePassiveBar, battleStands, formatBattleSkill, prepareActionCardArt, renderActionCard, withCardValues } from './battle-card.js';
import { createLoadProgress, preloadGroup, preloadUrls, standFiles, withinTime } from './asset-preload.js';
import { beginBattleLoading, showLoadingRose } from './loading-screen.js';
import { renderCharacterCard, UNKNOWN_CHARACTER_CARD } from './character-card.js';
import { createQuestBattleExchange, createQuestDamageEffect } from './quest-battle-exchange.js';
import { createQuestBattleChange } from './quest-battle-change.js';
import { createQuestBattleReserve } from './quest-battle-reserve.js';
import { buffEventDue, createQuestBattleBuffs, createStagedEvents } from './quest-battle-buff.js';
import { createQuestFeatPlayback } from './quest-battle-feat.js';
import { createQuestBattleTraps } from './quest-battle-trap.js';
import {
  animateInitialDeckCount, createCoveredOpponentCards, createQuestBattleMove, questHandCardPosition, questHandCount,
  questPlayerTableCardPosition, questOpponentTableCardPosition,
  rememberPrintedCardFace, watchQuestHandCount, sweepQuestTableCards,
} from './quest-battle-move.js';
import { battleHandPosition, transitionBattleLayout } from './battle-layout/layout.js';
import { openingLayout } from './battle-layout/configs.js';
import { createBattleRibbon } from './battle-layout/ribbon.js';
import { prepareBattleFrameImages, prepareBattleOpeningBands } from './frame.js';
import { mountQuestDuelResult, playWatchResult } from './quest-battle-result.js';
import { attachFlexComponentToolTips } from './flex-tooltip.js';
import { getPreferences } from './preferences.js';
import { mountQuestBattleWeaponModifiers } from './quest-battle-weapon-modifiers.js';
import { playQuestDiceRoll, prepareQuestDiceRoll } from './quest-dice-roll.js';
import { playQuestAttackPose, playQuestHealEffect, playQuestHitEffect, prepareQuestHealEffect } from './quest-hit-effect.js';
import { BATTLE_FPS, SPEED, createCommandPacer, followStageRate, setStageRate, stageFpsAt, stageMsBetween, waitStageFrames } from './stage-clock.js';
import { playCharaVoice, playDialogueVoice, VOICE_METHOD, VOICE_SITUATION } from './voice.js';
import { focusForKeyboard, openDialog } from './input-focus.js';
import { recordQuestDiagnostic } from './diagnostics.js';

const art = new URL('./quest-art/', import.meta.url);
// op_down.swf: the original blood_p bitmap, extracted from DefineBitsLossless2 character 4.
const openingBlood = { file: 'quest-battle-opening-blood.png', x: 0, y: 608, width: 168, height: 64 };
let nextFogTintId = 0;
const deckArt = new URL('./quest-deck-stock-art/', import.meta.url);
const decodedStages = new WeakMap();
const sineOut = 'linear(0, .1951, .3827, .5556, .7071, .8315, .9239, .9808, 1)';
const quadIn = 'linear(0, .015625, .0625, .140625, .25, .390625, .5625, .765625, 1)';
const characterFlipTime = 300;
const characterFlipSwap = -Math.log2(1 - 94 / 180) * characterFlipTime / 10;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const isActionRefill = command => command === 14 || command === 44;
const isEventRefill = command => command === 15 || command === 45;

export function prepareQuestBattleStage(layers) {
  if (!decodedStages.has(layers)) {
    const media = new Map(layers.map(layer => [layer.file, layer]));
    const decoding = Promise.all(Array.from(media.values(), layer => {
      const image = new Image(layer.width, layer.height);
      image.src = new URL(layer.file, art);
      return image.decode();
    }))
      .then(() => true, () => false);
    decodedStages.set(layers, decoding);
  }
  return decodedStages.get(layers);
}

function wait(milliseconds, signal) {
  if (milliseconds <= 0 || signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(finish, milliseconds);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish, { once: true });
  });
}

function layer(parent, className, depth, id) {
  const node = document.createElement('div');
  node.className = `quest-battle-layer ${className}`;
  node.style.zIndex = depth;
  if (id) node.id = id;
  parent.append(node);
  return node;
}

// Retired views can still be referenced by completed animation callbacks. Drop
// their backing stores now, without touching shared artwork or the live scenery.
function releaseBattleLayer(node) {
  for (const animation of node.getAnimations({ subtree: true })) animation.cancel();
  const media = node.matches('canvas, img') ? [node] : node.querySelectorAll('canvas, img');
  for (const element of media) {
    if (element.tagName === 'CANVAS') element.width = element.height = 0;
    else element.removeAttribute('src');
  }
  node.remove();
}

function place(node, x, y, width, height) {
  node.style.left = `${x}px`;
  node.style.top = `${y}px`;
  if (width !== undefined) node.style.width = `${width}px`;
  if (height !== undefined) node.style.height = `${height}px`;
  return node;
}

function sprite(parent, artLayer, root = art) {
  if (!artLayer?.file) return null;
  const { file, x, y, width, height, depth } = artLayer;
  const image = new Image(width, height);
  image.src = root instanceof URL ? new URL(file, root) : root + file;
  image.alt = '';
  place(image, x, y, width, height);
  if (depth !== undefined) image.style.zIndex = depth;
  parent.append(image);
  return image;
}

function drawStageLayer(battle, source, signal, tracks) {
  if (source.animation) {
    const { x, y, width, height, depth, animation } = source;
    const { frameCount, columns, framesPerSecond } = animation;
    const clip = layer(battle, 'quest-battle-stage-animation', depth);
    place(clip, x, y, width, height);
    clip.style.overflow = 'clip';
    clip.dataset.frame = '0';
    const sheet = sprite(clip, { file: source.file, x: 0, y: 0, width: columns * width, height: Math.ceil(frameCount / columns) * height });
    tracks.push({ clip, sheet, width, height, frameCount, columns, framesPerSecond, frame: 0 });
    return;
  }
  if (source.drift) {
    // Stage 12's NearBG is bg_btl03b_mist.swf, the fog's mist: one tile drifting right by its width over the timeline.
    const { x, y, width, height, depth, drift: { tileWidth, tileHeight, shift, frameCount, framesPerSecond } } = source;
    const clip = layer(battle, 'quest-battle-stage-mist', depth);
    place(clip, x, y, width, height);
    clip.style.overflow = 'hidden';
    const strip = document.createElement('div');
    strip.style.position = 'absolute';
    place(strip, -shift, 0, width + shift * 2, height);
    strip.style.background = `url("${new URL(source.file, art)}") 0 0 / ${tileWidth}px ${tileHeight}px repeat-x`;
    clip.append(strip);
    if (!reduced()) {
      const animation = strip.animate([{ translate: '0 0' }, { translate: `${shift}px 0` }],
        { duration: frameCount * 1000 / framesPerSecond, iterations: Infinity });
      followStageRate(animation, BATTLE_FPS);
      signal.addEventListener('abort', () => animation.cancel(), { once: true });
    }
    return;
  }
  if (!source.scroll || reduced()) {
    sprite(battle, source);
    return;
  }
  const { x, y, width, height, depth, scroll: { direction, stepsPerSecond } } = source;
  const band = layer(battle, 'quest-battle-far-band', depth);
  place(band, x, y, width, height);
  const tile = { file: source.file, x: 0, y: 0, width, height };
  sprite(band, tile);
  sprite(band, { ...tile, x: -direction * width });
  // FarBG ScrollThread copies the cached bitmap twice, advancing one whole pixel every two source frames.
  const animation = band.animate([
    { transform: 'translateX(0px)' },
    { transform: `translateX(${direction * width}px)` },
  ], { duration: 1000 * width / stepsPerSecond, iterations: Infinity, easing: `steps(${width}, end)` });
  followStageRate(animation, BATTLE_FPS);
  signal.addEventListener('abort', () => animation.cancel(), { once: true });
}

function drawStageLayers(battle, layers, signal) {
  const tracks = [];
  for (const source of layers) drawStageLayer(battle, source, signal, tracks);
  if (!tracks.length || reduced() || signal.aborted) return;
  const started = performance.now();
  let animation;
  function advance(now) {
    if (signal.aborted) return;
    for (const track of tracks) {
      const frame = Math.floor(stageMsBetween(started, now) * track.framesPerSecond / 1000) % track.frameCount;
      if (frame === track.frame) continue;
      track.frame = frame;
      track.clip.dataset.frame = String(frame);
      const x = -(frame % track.columns) * track.width;
      const y = -Math.floor(frame / track.columns) * track.height;
      track.sheet.style.transform = `translate(${x}px, ${y}px)`;
    }
    animation = requestAnimationFrame(advance);
  }
  signal.addEventListener('abort', () => cancelAnimationFrame(animation), { once: true });
  animation = requestAnimationFrame(advance);
}

function mountBattleStage(battle, layers, signal, incoming = false) {
  const lifetime = new AbortController();
  const scenery = battle.querySelector('.quest-battle-scenery');
  const holder = document.createDocumentFragment();
  drawStageLayers(holder, layers, AbortSignal.any([signal, lifetime.signal]));
  const nodes = Array.from(holder.children);
  const artworkHeight = Math.min(680, Math.max(1, ...layers.map(({ y, height }) => y + height)));
  for (const node of nodes) {
    node.dataset.battleBackground = '';
    node.style.setProperty('--battle-background-x', node.style.left || '0px');
    node.style.setProperty('--battle-background-y', node.style.top || '0px');
    node.style.setProperty('--battle-background-center-y', `${artworkHeight / 2}px`);
    node.style.setProperty('--battle-background-cover-y', String(680 / artworkHeight));
  }
  if (incoming) {
    for (const node of nodes) node.style.opacity = '0';
    scenery.prepend(holder);
  } else scenery.append(holder);
  return {
    nodes,
    remove() {
      lifetime.abort();
      for (const node of nodes) releaseBattleLayer(node);
    },
  };
}

async function animate(node, frames, duration, signal, delay = 0, easing = sineOut, startedAt) {
  if (!node || reduced() || signal.aborted) return;
  const animation = node.animate(frames, { duration, delay, easing, fill: 'both' });
  if (startedAt !== undefined) animation.startTime = startedAt;
  const cancel = () => animation.cancel();
  signal.addEventListener('abort', cancel, { once: true });
  try { await animation.finished; } catch { /* Scene exit aborts the queued tween. */ }
  finally { signal.removeEventListener('abort', cancel); animation.cancel(); }
}

function output(parent, id, className, x, y, width, height) {
  const node = document.createElement('output');
  node.id = id;
  node.className = className;
  place(node, x, y, width, height);
  parent.append(node);
  return node;
}

function mountDeckStock(battle, initialCount, signal, restored) {
  const root = layer(battle, 'quest-battle-deck', 6, 'quest-battle-deck');
  const label = output(root, 'quest-battle-deck-count', 'quest-battle-deck-count', -6, 53);
  label.setAttribute('aria-label', '剩餘行動牌');
  // The displayed buildup is cosmetic. Card deals always use the confirmed stock count.
  let count = initialCount;
  let displayed;
  let draw;
  function paint(value) {
    if (signal.aborted) return;
    displayed = value;
    label.value = String(value);
    draw?.(value);
  }

  let cancelInitial;
  if (restored) paint(count);
  else cancelInitial = animateInitialDeckCount(count, paint, signal);
  void fetch(new URL('index.json', deckArt), { signal, redirect: 'error' }).then(async response => {
    if (!response.ok) return;
    const { atlas, frame, minCount, maxCount } = await response.json();
    if (atlas.file !== 'deck-stock.png' || signal.aborted) return;
    const image = new Image();
    image.src = new URL(atlas.file, deckArt);
    await image.decode();
    if (signal.aborted || image.naturalWidth !== atlas.width || image.naturalHeight !== atlas.height) return;
    const canvas = document.createElement('canvas');
    canvas.id = 'quest-battle-deck-stock';
    canvas.setAttribute('aria-hidden', 'true');
    const { x, y, width, height } = frame;
    canvas.width = width;
    canvas.height = height;
    place(canvas, x, y, width, height);
    const context = canvas.getContext('2d');
    if (!context) return;
    root.prepend(canvas);
    draw = value => {
      context.clearRect(0, 0, width, height);
      delete canvas.dataset.count;
      if (value < minCount || value > maxCount) return;
      const index = value - minCount;
      const sx = index % atlas.columns * width;
      const sy = Math.floor(index / atlas.columns) * height;
      context.drawImage(image, sx, sy, width, height, 0, 0, width, height);
      canvas.dataset.count = String(value);
    };
    if (Number.isInteger(displayed)) draw(displayed);
  }).catch(() => { /* The count stays readable if the stock artwork cannot be loaded. */ });

  function startDeal() {
    if (!cancelInitial) return;
    cancelInitial();
    cancelInitial = undefined;
    if (displayed !== count) paint(count);
  }

  async function rebuild(added, drawSignal, instant = false) {
    if (added <= 0 || drawSignal.aborted) return;
    startDeal();
    const previous = count;
    count += added;
    if (instant || reduced()) {
      paint(count);
      return;
    }
    const growth = new Promise(resolve => {
      const finish = () => {
        drawSignal.removeEventListener('abort', finish);
        resolve();
      };
      drawSignal.addEventListener('abort', finish, { once: true });
      animateInitialDeckCount(added, size => {
        paint(previous + size);
        if (size === added) finish();
      }, drawSignal);
    });
    const repetitions = Math.min(added, 5);
    const sound = wait(100, drawSignal).then(() => {
      if (drawSignal.aborted) return;
      playQuestBattleEffect('deck-init-start', drawSignal);
      playQuestBattleEffect('deck-init-loop', drawSignal, repetitions);
      return wait(100 * repetitions, drawSignal);
    });
    await Promise.all([growth, sound]);
  }

  /** DeckArea#resetDeck: WatchServer's SC94 restates the stock when a spectator joins mid-duel. */
  function reset(size) {
    if (!Number.isInteger(size) || size < 0 || signal.aborted) return;
    cancelInitial?.();
    cancelInitial = undefined;
    count = size;
    paint(0);
    if (reduced()) paint(count);
    else animateInitialDeckCount(count, paint, signal);
    playQuestBattleEffect('deck-init-start', signal);
  }

  return {
    root, startDeal, rebuild, reset,
    deal() { if (count > 0 && !signal.aborted) paint(--count); },
  };
}

function character(parent, definition, id, damage, x, y, scale, signal, { reveal = true, nextGrowth, enlarged = false } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = 168;
  canvas.height = 240;
  canvas.dataset.cardId = String(id);
  canvas.className = 'quest-battle-character-card';
  canvas.setAttribute('aria-label', definition?.name || `角色卡 ${id}`);
  place(canvas, x, y, 168 * scale, 240 * scale);
  canvas.hidden = true;
  parent.append(canvas);
  const ready = renderCharacterCard(canvas, definition, { signal, damage, nextGrowth, nextGrowthScale: scale, enlarged }).then(painted => {
    if (painted && reveal && !signal.aborted) canvas.hidden = false;
    return painted;
  });
  return { canvas, ready };
}

const reverseChipTypes = { 近: 'swd', 遠: 'gun', 移: 'mov', 特: 'str', 防: 'shd', 無: 'wld' };

function rewrittenCardCondition(raw) {
  if (raw === '') return raw;
  if (typeof raw !== 'string') return;
  // Ruby supplies already-localized range characters, which may be concatenated. Flash keeps the original range icons.
  const [range, cards, excess] = raw.split(':');
  if (typeof cards === 'string' && excess === undefined && /^[近中遠]*$/.test(range)) return cards;
}

function battleSkillChips(raw) {
  return raw.split(',').flatMap(token => {
    const set = /\[([^\]]+)\]/.exec(token);
    const symbol = Object.keys(reverseChipTypes).find(value => token.includes(value));
    const type = set ? set[1].length > 1 && 'wld3' : reverseChipTypes[symbol];
    const number = token.match(/[0-9]/)?.[0];
    if (!type || number === undefined) return [];
    const category = token.includes('+') ? 1 : token.includes('-') ? 2 : 0;
    return [{ type, frame: category * 10 + (Number(number) || 10) }];
  });
}

function mountCharacterTurnCue(button, artwork, signal, canShow) {
  if (!artwork?.file) return;
  const [left, top] = artwork.hit;
  place(button, ...artwork.hit);
  const cue = sprite(button, { ...artwork, x: artwork.x - left, y: artwork.y - top }, BATTLE_CARD_ART);
  cue.className = 'quest-battle-character-turn-cue';
  cue.style.pointerEvents = 'none';
  cue.setAttribute('aria-hidden', 'true');
  cue.hidden = true;
  const frames = artwork.alphaSteps256.map(alpha => ({ opacity: alpha / 256, easing: 'steps(1, end)' }));
  const duration = (frames.length - 1) * 1000 / artwork.framesPerSecond;
  let hovered = false;
  let loaded = false;
  let reveal;
  function refresh() {
    if (signal.aborted || !loaded || !hovered || !canShow()) {
      reveal?.cancel();
      reveal = undefined;
      cue.hidden = true;
    } else if (cue.hidden) {
      cue.hidden = false;
      if (!reduced()) reveal = cue.animate(frames, { duration, fill: 'both' });
    }
  }
  function leave() {
    hovered = false;
    refresh();
  }
  button.addEventListener('pointerenter', event => {
    if (event.pointerType === 'touch') return;
    hovered = true;
    refresh();
  }, { signal });
  button.addEventListener('pointerleave', leave, { signal });
  button.addEventListener('pointercancel', leave, { signal });
  signal.addEventListener('abort', refresh, { once: true });
  void cue.decode().then(() => {
    loaded = true;
    refresh();
  }).catch(() => {});
  return refresh;
}

function fitCharacterFeatNames(labels, signal) {
  if (!labels.length || !document.fonts) return;
  const style = getComputedStyle(labels[0]);
  const baseSize = Number.parseFloat(style.fontSize);
  const horizontalPadding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight);
  const { fontWeight, fontFamily, letterSpacing } = style;
  const fontAt = size => `${fontWeight} ${size}px ${fontFamily}`;
  const sample = labels.map(label => label.textContent).join('');
  function fit() {
    if (signal.aborted || !labels[0].isConnected) return;
    const measure = document.createElement('canvas').getContext('2d');
    if (!measure) return;
    measure.letterSpacing = letterSpacing === 'normal' ? '0px' : letterSpacing;
    for (const label of labels) {
      let size = baseSize;
      measure.font = fontAt(size);
      const available = Number.parseFloat(label.style.width) - horizontalPadding - 1;
      while (size > 6 && measure.measureText(label.textContent).width > available) {
        size -= 1;
        measure.font = fontAt(size);
      }
      if (size < baseSize) {
        label.style.setProperty('--quest-card-feat-name-size', `${size}px`);
      }
      // Center the painted glyphs as well as the line box. Different names have different ink bounds.
      const metrics = measure.measureText(label.textContent);
      const offset = (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent
        - metrics.fontBoundingBoxAscent + metrics.fontBoundingBoxDescent) / 2;
      if (Number.isFinite(offset)) label.style.setProperty('--quest-card-feat-name-offset', `${offset}px`);
    }
  }
  const font = fontAt(baseSize);
  if (document.fonts.check(font, sample)) fit();
  else void document.fonts.load(font, sample).then(fit, () => {});
}

function skinCharacterReverseControl(button, { hit, ...artwork }, offsetY = 0) {
  place(button, hit.x, hit.y + offsetY, hit.width, hit.height);
  for (const state of ['up', 'over', 'down', 'selected']) {
    const image = artwork[state];
    if (!image) continue;
    sprite(button, { ...image, x: image.x - hit.x, y: image.y - hit.y }, BATTLE_CARD_ART).dataset.artState = state;
  }
}

function characterDescription(parent) {
  const description = document.createElement('div');
  description.className = 'quest-battle-character-description';
  description.setAttribute('role', 'region');
  description.setAttribute('aria-label', '技能說明');
  place(description, 4, 146, 160, 90);
  parent.append(description);
  return description;
}

function fitCharacterDescription(description) {
  if (!description?.clientHeight) return;
  description.style.removeProperty('--quest-card-description-size');
  let size = Number.parseFloat(getComputedStyle(description).fontSize);
  // CharaCardFrame reduces the caption's font one point at a time until the full text fits.
  while (description.scrollHeight > description.clientHeight && size > 1) {
    size -= 1;
    description.style.setProperty('--quest-card-description-size', `${size}px`);
  }
}

function paintCharacterDescription(description, text, signal) {
  const [effect, ...story] = text.split('\n');
  const paragraph = document.createElement('p');
  paragraph.textContent = effect;
  description.replaceChildren(paragraph);
  if (story.length) {
    const flavor = document.createElement('p');
    flavor.className = 'quest-battle-character-flavor';
    flavor.textContent = story.join('\n');
    description.append('\n', flavor);
  }
  fitCharacterDescription(description);
  if (!document.fonts) return;
  const { fontWeight, fontSize, fontFamily } = getComputedStyle(description);
  const font = `${fontWeight} ${fontSize} ${fontFamily}`;
  if (!document.fonts.check(font, text)) void document.fonts.load(font, text).then(() => {
    if (!signal.aborted && description.isConnected) fitCharacterDescription(description);
  }, () => {});
}

function mountPassiveSkillReview(card, rear, active, passives, art, { view, signal, canSelect }) {
  sprite(rear, art.plate, BATTLE_CARD_ART);
  active.id = `${card.id}-active-skills`;
  const pane = document.createElement('div');
  pane.id = `${card.id}-passive-skills`;
  pane.className = 'quest-battle-character-passives';
  pane.hidden = true;
  rear.append(pane);
  const buttonClass = 'quest-battle-character-reverse-control';
  const rows = passives.map((skill, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = buttonClass;
    button.dataset.passiveIndex = String(index);
    button.dataset.passiveId = String(skill.id);
    skinCharacterReverseControl(button, art.tab, art.tab.stepY * index);
    const name = document.createElement('span');
    name.className = 'quest-battle-character-feat-name quest-battle-character-passive-name';
    name.textContent = skill.name;
    place(name, 6 - art.tab.hit.x, 0, 140, art.tab.hit.height);
    button.append(name);
    button.addEventListener('click', event => {
      event.stopPropagation();
      if (!canSelect()) return;
      view.passiveIndex = index;
      selectPassive();
    });
    pane.append(button);
    return { button, name };
  });
  const description = characterDescription(pane);
  description.id = `${card.id}-passive-description`;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = buttonClass;
  rear.append(toggle);

  function selectPassive() {
    const index = passives[view.passiveIndex] ? view.passiveIndex : 0;
    const skill = passives[index];
    for (const [position, { button }] of rows.entries()) {
      const selected = position === index;
      button.setAttribute('aria-pressed', String(selected));
      if (selected) button.setAttribute('aria-describedby', description.id);
      else button.removeAttribute('aria-describedby');
    }
    description.dataset.passiveId = String(skill.id);
    // CharaCardFrame removes the optional leading group and replaces the first pipe only.
    paintCharacterDescription(description, skill.caption.replace(/^\[[^\]]*\](?=[\s\S])/, '').replace('|', '\n'), signal);
  }

  function showTab() {
    const passive = view.skillTab === 'passive';
    const target = passive ? 'active' : 'passive';
    active.hidden = passive;
    pane.hidden = !passive;
    card.dataset.skillTab = passive ? 'passive' : 'active';
    if (toggle.dataset.skillSwitch !== target) {
      toggle.dataset.skillSwitch = target;
      toggle.setAttribute('aria-label', passive ? '查看主動技能' : '查看被動技能');
      toggle.setAttribute('aria-controls', passive ? active.id : pane.id);
      toggle.replaceChildren();
      skinCharacterReverseControl(toggle, passive ? art.switches.feat : art.switches.passive);
    }
    if (passive) selectPassive();
    else fitCharacterDescription(active.querySelector('.quest-battle-character-description'));
  }

  toggle.addEventListener('click', event => {
    event.stopPropagation();
    if (!canSelect()) return;
    view.skillTab = toggle.dataset.skillSwitch;
    showTab();
  });
  fitCharacterFeatNames(rows.map(({ name }) => name), signal);
  return showTab;
}

function inspectCharacter(parent, definition, id, damage, signal, rosterIndex = 0, elementId = 'quest-battle-player-character',
  view = { face: 'front', featIndex: 0, passiveIndex: 0, skillTab: 'active' },
  { recoverFront = false, readNextGrowth, readWeaponPower, sidebar = false, showTurnCue = true } = {}) {
  const card = document.createElement('div');
  card.id = elementId;
  card.className = 'quest-battle-character-inspect';
  card.dataset.cardId = String(id);
  card.dataset.rosterIndex = String(rosterIndex);
  const restoreBack = view.face === 'back';
  card.dataset.face = view.face;
  place(card, 0, sidebar ? 0 : 440, 168, 240);
  parent.append(card);

  const { canvas, ready } = character(card, definition, id, damage, 0, 0, 1, signal, {
    reveal: !restoreBack && !recoverFront, nextGrowth: readNextGrowth?.(definition), enlarged: true,
  });
  const updateWeaponModifiers = sidebar ? null : mountQuestBattleWeaponModifiers(card, { index: rosterIndex, cardId: id, signal });
  const flip = document.createElement('button');
  flip.className = 'quest-battle-character-flip';
  flip.type = 'button';
  flip.hidden = true;
  flip.setAttribute('aria-label', definition?.name ? `翻轉${definition.name}的角色卡` : '翻轉角色卡');
  flip.setAttribute('aria-pressed', String(restoreBack));
  place(flip, 0, 0, 168, 240);
  card.append(flip);

  const rear = document.createElement('div');
  rear.className = 'quest-battle-character-review';
  rear.hidden = true;
  card.append(rear);
  const requirementsId = elementId === 'quest-battle-player-character' ? 'quest-battle-character-requirements' : `${elementId}-requirements`;
  let activeFlip;
  let refreshTurnCue;
  let restoreInspection = () => {};
  let overrides;
  let refreshConditions = () => {};
  let rearState = 'loading';
  let frontWork;
  let frontDamage = damage;
  let frontUnavailable = false;
  function showFace(back, mirrored = false) {
    const frontReady = !recoverFront || card.dataset.frontArt === 'ready';
    const showRear = sidebar ? back && frontReady : back || (rearState === 'ready' && frontUnavailable);
    canvas.hidden = showRear || !frontReady;
    rear.hidden = !showRear;
    if (showRear) rear.querySelectorAll('.quest-battle-character-description').forEach(fitCharacterDescription);
    rear.style.transform = mirrored ? 'scaleX(-1)' : '';
    card.dataset.face = showRear ? 'back' : 'front';
    flip.setAttribute('aria-pressed', String(showRear));
    if (rearState === 'ready') flip.hidden = !frontReady;
  }
  function trackFront(paint) {
    frontWork = paint;
    void paint.then(painted => {
      if (signal.aborted || frontWork !== paint) return;
      frontWork = undefined;
      frontUnavailable = !painted;
      card.dataset.frontArt = painted ? 'ready' : 'unavailable';
      if (rearState === 'ready') restoreInspection();
      else if (painted && (!restoreBack || rearState === 'unavailable')) showFace(false);
    });
  }
  function paintFront() {
    if (!signal.aborted) trackFront(renderCharacterCard(canvas, definition, {
      signal, damage: frontDamage, nextGrowth: readNextGrowth?.(definition),
    }));
  }
  function repaintFront(nextDamage) {
    frontDamage = nextDamage;
    if (!frontUnavailable || frontWork) paintFront();
  }
  if (recoverFront) {
    card.dataset.frontArt = 'loading';
    trackFront(ready);
  }
  function updateRoster(row) {
    if (signal.aborted) return;
    const matchesCard = row?.index === rosterIndex && row.cardId === id;
    updateWeaponModifiers?.(matchesCard ? readWeaponPower?.() : undefined);
    if (row?.index !== rosterIndex) return;
    const next = matchesCard ? row.featConditions : undefined;
    if (next === overrides) return;
    overrides = next;
    refreshConditions();
  }
  const skills = (definition?.skills ?? []).slice(0, 4).map(skill => ({ ...skill, detail: formatBattleSkill(skill) }));
  const passives = (definition?.passives ?? []).slice(0, 4);
  // A verified opponent's authored reverse can load independently of its portrait.
  const reverseReady = Promise.all([recoverFront || ready, battleCharacterReverse(signal)]).then(([painted, art]) => {
    if (signal.aborted || !painted) return;
    if (!art) {
      rearState = 'unavailable';
      if (restoreBack) showFace(false);
      return;
    }
    sprite(rear, art.plate, BATTLE_CARD_ART);
    const content = document.createElement('div');
    rear.append(content);
    const groups = [];
    const atlas = art.requirementChips;
    refreshConditions = () => {
      for (const { i, skill, label, holder, selected } of groups) {
        const change = rewrittenCardCondition(overrides?.[i]);
        const cards = change ?? skill.detail?.cardCondition ?? '';
        const changed = String(change !== undefined);
        if (holder.dataset.cards === cards && label.dataset.conditionChanged === changed) continue;
        holder.dataset.cards = cards;
        label.dataset.conditionChanged = changed;
        holder.replaceChildren();
        if (!atlas) {
          if (selected) holder.textContent = change ?? skill.detail?.requirements.find(([name]) => name === '卡片')?.[1] ?? '';
          continue;
        }
        battleSkillChips(cards).forEach(({ type, frame }, index) => {
          const source = atlas.sources[type];
          if (!source) return;
          const chip = document.createElement('span');
          chip.className = 'quest-battle-character-chip';
          chip.dataset.type = type;
          chip.dataset.frame = String(frame);
          chip.setAttribute('aria-hidden', 'true');
          const sx = (frame - 1) % atlas.columns * atlas.width;
          const sy = (source.row + Math.floor((frame - 1) / atlas.columns)) * atlas.height;
          chip.style.backgroundImage = `url("${BATTLE_CARD_ART}${atlas.file}")`;
          chip.style.backgroundPosition = `-${sx}px -${sy}px`;
          place(chip, atlas.origin[0] + atlas.offset[0] + atlas.stepX * index,
            atlas.origin[1] + atlas.offset[1] + atlas.stepY * i, atlas.width, atlas.height);
          holder.append(chip);
        });
        const readable = document.createElement('span');
        readable.className = 'sr-only';
        readable.textContent = readableCondition(cards);
        holder.append(readable);
      }
    };
    let selectedIndex;
    function select(index) {
      if (index === selectedIndex) return;
      selectedIndex = index;
      content.replaceChildren();
      groups.length = 0;
      skills.forEach((skill, i) => {
        const y = 24 + i * 30;
        const selected = i === index;
        const tab = selected ? art.tab.selected : art.tab.up;
        const put = layer => {
          if (layer) sprite(content, { ...layer, x: layer.x + 5, y: layer.y + y }, BATTLE_CARD_ART);
        };
        put(tab);
        put(art.tab.phases[skill.kind]);
        const range = skill.detail?.requirements.find(([name]) => name === '距離')?.[1] ?? '';
        for (const [key, frames] of Object.entries(art.tab.ranges)) put(frames[Number(range.startsWith('全') || range.includes(key))]);
        const feat = document.createElement('button');
        feat.type = 'button';
        feat.className = 'quest-battle-character-feat';
        feat.dataset.featIndex = String(i);
        if (Number.isInteger(skill.id)) feat.dataset.featId = String(skill.id);
        feat.setAttribute('aria-pressed', String(selected));
        // tab0–tab3 keep button 24 (hit shape 23, 158x28 at the tab's origin) on their up frame, so the whole row,
        // name included, opens the skill; the selected frame's art covers the same rectangle.
        const hit = art.tab.selected;
        place(feat, hit.x + 5, hit.y + y, hit.width, hit.height);
        const name = document.createElement('span');
        name.className = 'quest-battle-character-feat-name';
        name.textContent = skill.name;
        // The unselected tab artwork begins at the condition strip, below the name's own row.
        place(name, -1 - hit.x, -hit.y, 154, art.tab.up.y);
        feat.append(name);
        feat.addEventListener('click', event => {
          event.stopPropagation();
          if (signal.aborted || activeFlip || selected) return;
          view.featIndex = i;
          select(i);
          focusForKeyboard(content.querySelectorAll('button')[i]);
        });
        const holder = document.createElement('div');
        holder.id = `${requirementsId}-${i}`;
        feat.setAttribute('aria-describedby', holder.id);
        if (!atlas) {
          holder.className = 'quest-battle-character-requirements';
          place(holder, 64, 25 + i * 30, 95);
        }
        groups.push({ i, skill, label: feat, name, holder, selected });
        content.append(feat, holder);
        if (!selected || !skill.detail) return;
        const description = characterDescription(content);
        description.id = `${requirementsId}-description`;
        feat.setAttribute('aria-describedby', `${holder.id} ${description.id}`);
        paintCharacterDescription(description, skill.detail.description, signal);
      });
      refreshConditions();
      fitCharacterFeatNames(groups.map(({ name }) => name), signal);
    }
    const restoreSkillTab = passives.length && art.passive
      ? mountPassiveSkillReview(card, rear, content, passives, art.passive, { view, signal, canSelect: () => !activeFlip && !signal.aborted })
      : null;
    if (showTurnCue) {
      refreshTurnCue = mountCharacterTurnCue(flip, art.frontTurn, signal, () => !activeFlip && card.dataset.face === 'front');
    }
    restoreInspection = () => {
      if (signal.aborted || activeFlip) return;
      select(skills[view.featIndex] ? view.featIndex : 0);
      restoreSkillTab?.();
      showFace(view.face === 'back');
      refreshTurnCue?.();
    };
    rearState = 'ready';
    restoreInspection();
    canvas.setAttribute('aria-hidden', 'true');
  });

  function stopFlip() {
    activeFlip?.animation?.cancel();
    activeFlip = undefined;
    card.removeAttribute('data-returning');
    rear.style.transform = '';
    flip.removeAttribute('aria-disabled');
  }

  // The battle layout scales from the bottom-left, while the flip turns about the card's middle.
  function cardRotation() {
    const offset = card.offsetWidth / 2 - Number.parseFloat(getComputedStyle(card).transformOrigin);
    return angle => ({ transform: `translateX(${offset}px) rotateY(${angle}deg) translateX(${-offset}px)` });
  }

  function resetFace(duration = 0) {
    // If the player dismisses a turning card, continue from the visible angle.
    let angle = card.dataset.face === 'back' ? 180 : 0;
    if (duration && activeFlip) {
      const transform = getComputedStyle(card).transform;
      if (transform !== 'none') {
        const matrix = new DOMMatrixReadOnly(transform);
        angle = Math.atan2(matrix.m31, matrix.m11) * 180 / Math.PI;
      }
    }
    stopFlip();
    view.face = 'front';
    function finish() {
      showFace(false);
      refreshTurnCue?.();
    }
    if (!duration || !angle || signal.aborted || reduced()) {
      finish();
      return;
    }
    const rotate = cardRotation();
    card.setAttribute('data-returning', '');
    canvas.hidden = rear.hidden = false;
    const animation = card.animate([rotate(angle), rotate(0)], {
      duration, easing: 'cubic-bezier(.35, 0, .28, 1)', fill: 'both',
    });
    activeFlip = { animation };
    const complete = () => {
      if (activeFlip?.animation !== animation) return;
      stopFlip();
      finish();
    };
    animation.finished.then(complete, complete);
  }

  flip.addEventListener('click', async () => {
    if (activeFlip || signal.aborted) return;
    const motion = {};
    activeFlip = motion;
    refreshTurnCue?.();
    flip.setAttribute('aria-disabled', 'true');
    const showRear = card.dataset.face === 'front';
    // The original flip continues on the same card when its role changes.
    view.face = showRear ? 'back' : 'front';
    const start = showRear ? 0 : 180;
    playQuestBattleEffect('flip', signal);
    if (!reduced()) {
      if (!showRear) rear.style.transform = 'scaleX(-1)';
      const rotate = cardRotation();
      const frames = Array.from({ length: 31 }, (_, index) => {
        const part = index / 30;
        const angle = part < 1 ? 1 - 2 ** (-10 * part) : 1;
        return rotate(start + angle * 180);
      });
      motion.animation = card.animate(frames, { duration: characterFlipTime, fill: 'both' });
      await wait(characterFlipSwap, signal);
    }
    if (activeFlip !== motion) return;
    if (!signal.aborted) {
      showFace(showRear, Boolean(motion.animation && showRear));
      if (motion.animation) await wait(characterFlipTime - characterFlipSwap, signal);
    }
    if (activeFlip !== motion) return;
    stopFlip();
    restoreInspection();
  });
  return {
    card, canvas, ready: restoreBack ? reverseReady : ready, updateRoster,
    repaintFront: recoverFront ? repaintFront : undefined,
    resetFace,
    restoreInspection() {
      restoreInspection();
      if (frontUnavailable && !frontWork && !signal.aborted) {
        card.dataset.frontArt = 'loading';
        paintFront();
      }
    },
  };
}

export function mountDeckCharacterInspection(parent, definition, signal, view,
  { readNextGrowth, showTurnCue, elementId = 'lobby-deck-preview-character', damage = 0 }) {
  const inspection = inspectCharacter(parent, definition, definition.id, damage, signal, 0, elementId, view,
    { sidebar: true, recoverFront: true, readNextGrowth, showTurnCue });
  // DataArea / RequirementsView show this card with getShowThread (_GAME_HELP): the card has no tip, but its Flex
  // name label (32,10 110x20) and HP/ATK/DEF labels (18/66/127,214 30x20) do. They lie over the turn button, so the
  // CLICK cue drops while the pointer is on one; their click bubbles to the card, which turns it.
  for (const [x, y, width, help] of [[32, 10, 110, '角色名稱。'], [18, 214, 30, '角色的最大生命值'],
    [66, 214, 30, '角色的攻擊力。\n影響攻擊骰子的數量。'], [127, 214, 30, '角色的防禦力。\n影響防禦骰子的數量。']]) {
    const label = document.createElement('span');
    label.className = 'lobby-deck-character-label';
    label.dataset.help = help;
    place(label, x, y, width, 20);
    label.addEventListener('click', () => inspection.card.querySelector('.quest-battle-character-flip:not([hidden])')?.click(),
      { signal });
    inspection.card.append(label);
  }
  return inspection;
}

function createStandEffectScopes(standees, signal, activeRoster) {
  const scopes = new Map();
  function target(side) {
    const actor = standees.querySelector(`.quest-battle-stand[data-side="${side}"]`);
    const roster = activeRoster()?.[side];
    const index = roster?.activeIndex;
    if (!actor || (roster && roster.cards[index]?.cardId !== Number(actor.dataset.cardId))) return null;
    return { actor, index };
  }
  function clear() {
    for (const scope of scopes.values()) scope.controller.abort();
    scopes.clear();
  }
  function sync() {
    for (const [side, scope] of scopes) {
      const current = target(side);
      if (current?.actor === scope.actor && current.index === scope.index) continue;
      scope.controller.abort();
      scopes.delete(side);
    }
  }
  return {
    get(side) {
      sync();
      if (signal.aborted) return null;
      const current = target(side);
      if (!current) return null;
      if (!scopes.has(side)) {
        const controller = new AbortController();
        scopes.set(side, { ...current, controller, signal: AbortSignal.any([signal, controller.signal]) });
      }
      return scopes.get(side).signal;
    },
    sync,
    clear,
  };
}

function renderHealth(layerNode, assets, encounter, definitions, signal, onChange) {
  const health = assets.hud.health;
  const indicators = new Map();
  sprite(layerNode, health?.base);
  for (const [index, [side, cardIds, damage, x]] of [
    ['player', encounter.playerCardIds, encounter.playerDamage, 10],
    ['opponent', encounter.opponentCardIds, encounter.opponentDamage, 600],
  ].entries()) {
    if (health?.base) {
      // Split the original splashes from the fixed HP track for the wide layout.
      const emblem = sprite(layerNode, { ...health.base, x: index === 0 ? 0 : health.base.width - 90, width: 90, height: 40 });
      emblem.className = 'quest-battle-health-emblem';
      emblem.dataset.side = side;
    }
    const gauge = health?.gauges?.[index];
    let line;
    if (gauge) {
      line = gaugeLine(layerNode, gauge);
      line.style.background = health.color;
    }
    const label = health?.labels?.[side === 'player' ? 'player' : 'foe'];
    const healthValue = output(layerNode, `quest-battle-${side}-hp`, 'quest-battle-hp', label?.x ?? x, label?.y ?? 397);
    healthValue.setAttribute('aria-label', side === 'player' ? '我方生命值' : '對手生命值');
    const current = document.createElement('strong');
    const total = document.createTextNode('');
    healthValue.append(current, total);
    indicators.set(side, { current, total, healthValue, line });
    const card = definitions.get(cardIds[0]);
    const hp = Number.isInteger(card?.hp) && Number.isInteger(damage[0]) ? Math.max(0, card.hp - damage[0]) : null;
    setActor(side, { index: 0, cardId: cardIds[0], seedDamage: damage[0], hp });
  }

  function scale(hp, max) {
    return `scaleX(${Math.max(0, Math.min(1, hp / max))})`;
  }

  function setActor(side, row) {
    const record = indicators.get(side);
    const { current, total, healthValue, line } = record;
    const max = definitions.get(row.cardId)?.hp;
    const hp = Number.isInteger(row.hp) ? row.hp : null;
    record.row = row;
    record.maximum = max;
    record.hp = hp;
    healthValue.dataset.cardId = String(row.cardId);
    healthValue.dataset.rosterIndex = String(row.index);
    healthValue.hidden = !Number.isInteger(max);
    if (Number.isInteger(max)) healthValue.dataset.max = String(max);
    else delete healthValue.dataset.max;
    if (hp !== null) healthValue.dataset.hp = String(hp);
    else delete healthValue.dataset.hp;
    current.textContent = hp === null ? '?' : String(hp);
    total.data = Number.isInteger(max) ? `/${max}` : '';
    if (line) {
      for (const animation of line.getAnimations()) animation.cancel();
      line.hidden = !(Number.isInteger(max) && max > 0 && hp !== null);
      line.style.transform = line.hidden ? 'scaleX(0)' : scale(hp, max);
    }
  }

  async function update(hitPoints) {
    const changes = [];
    for (const [side, record] of indicators) {
      const { current, healthValue, line, maximum, row } = record;
      const hp = hitPoints[side];
      if (!Number.isInteger(hp) || hp === record.hp) continue;
      if (!Number.isInteger(maximum)) {
        // Preserve the last presented damage while the card definition is unavailable.
        record.hp = hp;
        continue;
      }
      // HP.as queues its log line right before the gauge thread of the same change.
      onChange?.(side);
      const previous = line?.style.transform;
      const next = maximum > 0 ? scale(hp, maximum) : 'scaleX(0)';
      if (line) {
        line.hidden = maximum <= 0;
        line.style.transform = next;
      }
      changes.push((async () => {
        if (line) await animate(line, [{ transform: previous }, { transform: next }], 100, signal);
        if (signal.aborted || record.row !== row) return;
        record.hp = hp;
        healthValue.dataset.hp = String(hp);
        current.textContent = String(hp);
      })());
    }
    await Promise.all(changes);
  }
  function refreshActor(side) {
    const { row, maximum, hp } = indicators.get(side);
    const max = definitions.get(row.cardId)?.hp;
    if (Number.isInteger(maximum) || !Number.isInteger(max)) return;
    const startingHp = Number.isInteger(row.seedDamage) ? Math.max(0, max - row.seedDamage) : null;
    setActor(side, { ...row, hp: hp ?? startingHp });
  }

  return { setActor, update, refreshActor };
}

async function actionCards(ids, signal) {
  // A spectator's masked host cards use negative stand-ins and have no catalog face.
  ids = ids.filter(id => id > 0);
  if (!ids.length || signal.aborted) return new Map();
  const query = new URLSearchParams();
  for (const id of new Set(ids)) query.append('id', String(id));
  try {
    const response = await fetch(`/api/action-card-catalog?${query}`, {
      redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    if (response.ok) return new Map((await response.json()).cards.map(card => [card.id, card]));
  } catch { /* Only the server-confirmed ID/orientation are necessary for a fallback. */ }
  return new Map();
}

function handCardPose(node) {
  return { x: Number.parseFloat(node.style.left), y: Number.parseFloat(node.style.top), scale: Number(node.style.scale || 1) };
}

function placeHandCard(node, { x, y, scale }) {
  place(node, x, y);
  node.style.scale = String(scale);
}

function playerCard(parent, entry, index, count) {
  const card = document.createElement('li');
  card.className = 'quest-battle-hand-card';
  card.dataset.cardId = String(entry.id);
  card.dataset.up = String(entry.up);
  card.dataset.kind = entry.kind;
  const label = `${entry.kind === 'event' ? '事件牌' : '行動牌'} ${entry.id}，${entry.up ? '正向' : '反向'}`;
  card.setAttribute('aria-label', label);
  if (entry.id < 0) {
    // AudienceHand deals the host's cards face down.
    card.setAttribute('aria-label', entry.kind === 'event' ? '事件牌背面' : '行動牌背面');
    card.dataset.masked = 'true';
    // ActionCardClip's own back at the host's card scale; the small back belongs to FoeHand.
    const back = document.createElement('canvas');
    back.className = 'quest-battle-card-full-back';
    void renderActionCard(back, null, { back: true, large: true });
    card.append(back);
  } else {
    const detail = document.createElement('span');
    detail.textContent = `#${entry.id}`;
    card.append(detail);
  }
  placeHandCard(card, questHandCardPosition(index, count));
  parent.append(card);
  return card;
}

function refanHand(cards, count, opponent, signal, instant = false) {
  if (signal.aborted || !cards.length) return;
  const duration = 200 / 1.7;
  const motion = [];
  for (let index = 0; index < cards.length; index += 1) {
    const node = cards[index];
    const before = handCardPose(node);
    const after = questHandCardPosition(index, count, opponent);
    const { x, y, scale } = after;
    if (before.x === x && before.y === y && before.scale === scale) continue;
    placeHandCard(node, after);
    if (instant) continue;
    motion.push(animate(node, [
      { translate: `${before.x - x}px ${before.y - y}px`, scale: before.scale },
      { translate: '0 0', scale },
    ], duration, signal));
  }
  if (reduced()) return;
  return Promise.all(motion);
}

async function revealHandBatch(hands, step, signal, options) {
  const { onDeal, covered, opponentCount, newOpponentCount, cardValues = [], audience, instant = false } = options;
  const dealCount = step.cards.length + step.opponentDrawCount;
  if (audience && step.command === 90 && dealCount > 1) {
    // WatchServer queues one command for each SC60 card. Finish its entrance and hand movement before dealing another.
    const metadata = new Map();
    let dealtToOpponent = newOpponentCount - step.opponentDrawCount;
    for (let index = 0; index < dealCount && !signal.aborted; index += 1) {
      const card = step.cards[index];
      const opponentDrawCount = card ? 0 : 1;
      dealtToOpponent += opponentDrawCount;
      const part = { ...step, cards: card ? [card] : [], opponentDrawCount };
      const definitions = await revealHandBatch(hands, part, signal, { ...options, newOpponentCount: dealtToOpponent });
      for (const [id, definition] of definitions) metadata.set(id, definition);
    }
    return metadata;
  }
  // Duel.specialEventCardDealEvent raises the same event deal as the turn's event refill.
  const eventCards = isEventRefill(step.command) || step.command === 90;
  // DuelTable.stealDealHandler: a stolen card flies from the other hand, not from the deck.
  const steal = step.command === 89;
  // DuelTable.graveDealHandler: BaseHand.getAddACFromGraveThread starts 100 px below the deck.
  const grave = step.command === 88;
  const extraDeal = step.command === 102 || steal || grave || (step.command === 90 && step.sequence !== undefined);
  const entries = step.cards.map(card => ({ ...card, kind: eventCards ? 'event' : 'action' }));
  const metadata = actionCards(entries.map(card => card.id), signal);
  const survivors = Array.from(hands.player.children);
  const total = survivors.length + entries.length;
  const players = entries.map((entry, offset) => {
    const index = survivors.length + offset;
    const node = playerCard(hands.player, entry, index, total);
    if (extraDeal) node.dataset.extraDealSequence = String(step.sequence);
    return node;
  });
  hands.player.dataset.count = String(total);
  const count = (opponentCount ?? 0) + newOpponentCount;
  const retainedOpponentCount = count - step.opponentDrawCount;
  const priorOpponent = new Map(Array.from(hands.opponent.children).slice(0, retainedOpponentCount)
    .map(node => [node, handCardPose(node)]));
  const foeHand = extraDeal && !step.opponentDrawCount ? [] : covered.draw(count, extraDeal ? null : 0, false);
  const opponents = foeHand.slice(retainedOpponentCount);
  for (const [node, pose] of priorOpponent) if (node.parentNode === hands.opponent) placeHandCard(node, pose);
  opponents.forEach((node, offset) => {
    const index = retainedOpponentCount + offset;
    placeHandCard(node, questHandCardPosition(index, count, true));
  });
  if (opponentCount === null && (!extraDeal || step.opponentDrawCount)) {
    delete hands.opponent.dataset.count;
    hands.opponent.setAttribute('aria-label', `對手本次補牌 ${newOpponentCount} 張`);
  }

  const faceRendering = metadata.then(cards => {
    if (signal.aborted) return;
    return Promise.all(players.map(async (node, index) => {
      const entry = entries[index];
      // BaseHand deals a rewritten card with the values Duel keeps for it.
      const definition = withCardValues(cards.get(entry.id), cardValues.find(({ id }) => id === entry.id));
      if (!definition) return;
      const face = entry.up ? definition.upper : definition.lower;
      if (face) {
        node.dataset.faceType = String(face.type);
        node.dataset.faceValue = String(face.value);
      }
      // ActionCardClip draws an event face (ac.image) with EventCardValue, whose own ribbon valueMarkKey picks.
      if (definition.image) node.dataset.eventImage = definition.image;
      // ActionCardClip's help names an event card when the card has a caption or an event face.
      if (definition.caption || definition.upper?.type === 6) node.dataset.eventHelp = definition.caption ?? '';
      const canvas = document.createElement('canvas');
      if (await renderActionCard(canvas, definition, { signal, reversed: !entry.up }).catch(() => false) && !signal.aborted) {
        node.replaceChildren(canvas);
      }
    }));
  });

  const incoming = [];
  for (let offset = 0; offset < Math.max(players.length, opponents.length); offset += 1) {
    if (players[offset]) incoming.push({ node: players[offset], opponent: false });
    if (opponents[offset]) incoming.push({ node: opponents[offset], opponent: true });
  }
  // DealThread waits until ActionCardClip is loaded. Keep future cards invisible until their
  // faces are ready, then let the original deal and event-card tweens reveal them.
  const dealStartedAt = performance.now();
  for (const { node } of incoming) node.style.visibility = 'hidden';
  await faceRendering;
  if (signal.aborted) return metadata;
  // Settle the dock once before the first incoming card flies. Earlier
  // cards keep one position throughout the animation for this batch.
  await Promise.all([
    refanHand(survivors, total, false, signal, instant),
    refanHand(foeHand.slice(0, retainedOpponentCount), count, true, signal, instant),
  ]);
  if (signal.aborted) return metadata;
  for (const { node } of incoming) node.style.visibility = '';
  if (instant || reduced()) {
    if (!eventCards && !steal && !grave) for (const _ of incoming) onDeal();
    await faceRendering;
    return metadata;
  }
  const stock = [];
  const battle = hands.player.closest('#quest-battle-screen');
  const stockNode = battle?.querySelector('#quest-battle-deck-stock');
  const handBox = viewportRect(hands.root);
  const stockBox = stockNode && viewportRect(stockNode);
  const zoom = pageZoom(hands.root);
  const deckOrigin = stockBox ? {
    x: (stockBox.left + stockBox.width / 2 - handBox.left) / zoom + 4,
    y: (stockBox.bottom - handBox.top) / zoom + 4,
  } : { x: 40, y: 105 };
  const deal = ({ node, opponent }, i) => {
    // BaseHand.getAddACFromStealThread: wait i * 0.01 + 0.01, DealThread(moveTime 0.1, movedDelay 0.01).
    const delay = steal ? 10 + i * 10 : grave ? 100 + i * 300 : 10 + i * 300;
    const { x, y, scale } = handCardPose(node);
    // The player's card starts at FoeHand.endX/endY; FoeHand's own call passes the stage origin.
    const from = grave ? { x: deckOrigin.x, y: deckOrigin.y + 100 } : !steal ? deckOrigin : opponent ? { x: 0, y: 0 }
      : { x: 730 - 20 * Math.max(0, (opponentCount ?? 0) - players.length), y: -6 };
    if (!steal && !grave) stock.push(wait(10 + i * 330, signal).then(() => { if (!signal.aborted) onDeal(); }));
    return Promise.all([
      wait(Math.floor(delay * .9), signal).then(() => playQuestBattleEffect('deal', signal)),
      animate(node, [{ opacity: 0 }, { opacity: 1 }], (steal ? 10 : 100) / 1.7, signal, delay),
      animate(node, [{ translate: `${from.x - x}px ${from.y - y}px`, scale: 1 }, { translate: '0 0', scale }],
        (steal ? 100 : 300) / 1.7, signal, delay),
    ]);
  };
  const event = async (nodes, opponent) => {
    if (!nodes.length) return;
    const delay = Math.max(0, 100 / 1.7 - (performance.now() - dealStartedAt));
    await Promise.all(nodes.map(node => {
      const { scale } = handCardPose(node);
      const startScale = opponent ? 1 : battleHandPosition(0, 5).scale;
      return animate(node, [{ opacity: 0, scale: startScale }, { opacity: 1, scale }], 400 / 1.7, signal, delay);
    }));
  };
  const presentations = eventCards ? [event(players, false), event(opponents, true)] : incoming.map(deal);
  await Promise.all([faceRendering, ...presentations, ...stock]);
  return metadata;
}

function applyDrawBadge(badges, { player, index, cardId, passiveNo, enabled }) {
  const side = player ? 'player' : 'opponent';
  return { ...badges, [side]: badges[side].map(row => {
    if (row.index !== index || row.cardId !== cardId) return row;
    const activeNos = new Set(row.activeNos);
    if (enabled) activeNos.add(passiveNo);
    else activeNos.delete(passiveNo);
    return { ...row, activeNos: [...activeNos] };
  }) };
}

function assetAt(parent, part, x, y, flip = false) {
  const image = sprite(parent, part && { ...part, x: x + part.x, y: y + part.y }, BATTLE_CARD_ART);
  if (image && flip) image.style.transform = 'scaleX(-1)';
  return image;
}

const standPosition = {
  player: [288, 184, 80, 184],
  opponent: [472, 576, 680, 576],
};

function drawStand(parent, stands, side, id, distance, opening, distanceArt, { pose = stands?.[id], dolls = 0 } = {}) {
  const foe = side === 'opponent';
  // Opening.as strips the result suffix from the opponent, even though the live stand uses it.
  const part = opening ? (foe && pose?.resultKey ? pose.baseOpening : pose?.opening) : pose?.stand;
  if (!part) return;
  const xs = (foe ? distanceArt?.foeX : distanceArt?.playerX) ?? standPosition[side];
  // StandCharaImage.updateDistance: the hidden distance (4) stands at the middle one.
  const [x, y] = opening ? part.origin : [xs[(distance === 4 ? 2 : distance) - 1], distanceArt?.y ?? 416];
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const standNode = artwork => {
    const originX = foe ? x - artwork.width - artwork.x * 2 : x;
    const node = assetAt(parent, artwork, originX, y, foe);
    node.dataset.side = side;
    node.dataset.standOffsetX = String(Number.parseFloat(node.style.left) - x);
    node.dataset.distance = String(distance);
    return node;
  };
  if (!opening && pose.shadow) standNode(pose.shadow);
  const image = standNode(part);
  image.dataset.cardId = String(id);
  image.dataset.standSourceCardId = String(pose.sourceCardId ?? id);
  if (pose.resultKey && !(opening && foe)) image.dataset.standSourceKey = pose.resultKey;
  image.classList.add('quest-battle-stand');
  // StandCharaImage.setStuffedToys: the stand's doll clip stops at frame num + 1.
  if (!opening && pose.dolls?.[dolls]) standNode(pose.dolls[dolls]).classList.add('quest-battle-stand-doll');
  return { image, part, foe };
}

const RAGE_PASSIVE_NO = 6; // Duel.RAGE_SKILL_NO

/**
 * StandCharaImage's Rage passive for a Raid boss: `stand_hate` takes the stand's place in 0.3 s and RageRankingEffect
 * slides one QuestCharaImage per ranked character in from the right edge, holds it 2 s and takes it away.
 */
function createRaidRage(standees, stands, art, signal) {
  const pawnFor = (character) => {
    // QuestCharaImage: a reborn character past the reborn set, or any other unknown one, is the monster pawn.
    const reborn = character > art.rebornBase;
    return art.pawns[character] ?? (reborn ? undefined : art.pawns[0]);
  };
  let ranking = [];
  function fadeStand(raged) {
    const stand = standees.querySelector('.quest-battle-stand[data-side="opponent"]');
    const pose = stands?.[stand?.dataset.standSourceKey ?? stand?.dataset.cardId];
    // Without a stand_hate child the original tween fails and the stand stays as it is.
    if (!stand || !pose?.hate) return;
    const target = raged ? pose.hate : pose.stand;
    if ((stand.dataset.rage === 'true') === raged) return;
    stand.dataset.rage = String(raged);
    const over = stand.cloneNode();
    over.classList.remove('quest-battle-stand');
    over.src = BATTLE_CARD_ART + target.file;
    stand.after(over);
    const settle = () => {
      stand.src = over.src;
      over.remove();
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return settle();
    const timing = { duration: art.standFadeMs, easing: quadIn };
    stand.animate([{ opacity: 1 }, { opacity: 0 }], timing);
    over.animate([{ opacity: 0 }, { opacity: 1 }], timing).finished.then(settle, settle);
  }
  function showRanking() {
    const chips = ranking;
    ranking = [];
    for (const [index, chip] of chips.entries()) {
      const shift = `${art.shownX - art.x}px`;
      const total = art.slideMs * 2 + art.holdMs;
      const animation = chip.animate([
        { translate: '0 0', easing: quadIn }, { translate: `${shift} 0`, offset: art.slideMs / total },
        { translate: `${shift} 0`, offset: (art.slideMs + art.holdMs) / total, easing: quadIn }, { translate: '0 0' },
      ], { duration: total, delay: 1 + art.staggerMs * index, fill: 'backwards' });
      const leave = () => chip.remove();
      animation.finished.then(leave, leave);
    }
  }
  signal.addEventListener('abort', () => { for (const chip of ranking) chip.remove(); }, { once: true });
  return {
    /** sc_raid_rage_info: the boss's damage ranking by character. */
    on(characters) {
      for (const chip of ranking) chip.remove();
      ranking = [];
      for (const [index, character] of characters.entries()) {
        const pawn = pawnFor(character);
        const chip = pawn && sprite(standees, { ...pawn, x: art.x + pawn.x, y: art.y + art.step * index + pawn.y });
        if (!chip) continue;
        chip.className = 'raid-battle-rage-pawn';
        chip.dataset.character = String(character);
        chip.title = art.help;
        ranking.push(chip);
      }
      fadeStand(true);
      showRanking();
    },
    /** Duel#passiveSkillOff for the foe's Rage passive. */
    off() {
      fadeStand(false);
      showRanking();
    },
  };
}

function drawStands(parent, stands, encounter, {
  opening = false, distanceArt, openingOpponent = -1, distance = encounter.duel.distance,
} = {}) {
  const { playerCardIds, opponentCardIds } = encounter;
  return [
    drawStand(parent, stands, 'player', playerCardIds[0], distance, opening, distanceArt),
    drawStand(parent, stands, 'opponent', opening ? opponentCardIds.at(openingOpponent) : opponentCardIds[0], distance, opening, distanceArt),
  ].filter(Boolean);
}

function moveStands(actors, distance, signal, distanceArt) {
  const anchors = { player: distanceArt?.playerX ?? standPosition.player, opponent: distanceArt?.foeX ?? standPosition.opponent };
  const shifts = [];
  for (const actor of actors) {
    const x = anchors[actor.dataset.side]?.[(distance === 4 ? 2 : distance) - 1] + Number(actor.dataset.standOffsetX);
    if (!Number.isFinite(x)) continue;
    const nextLeft = `${x}px`;
    const oldLeft = actor.style.left;
    const offset = Number.parseFloat(getComputedStyle(actor).translate) || 0;
    actor.style.left = nextLeft;
    actor.dataset.distance = String(distance);
    if (oldLeft !== nextLeft) shifts.push(animate(actor,
      [{ translate: `${Number.parseFloat(oldLeft) - x + offset}px 0` }, { translate: '0 0' }],
      distanceArt?.durationMs ?? 300, signal, 0, quadIn));
  }
  return Promise.all(shifts);
}

function confirmedBattleActors(snapshot, actorsBeforeTransformation) {
  const { roster, characterChange } = snapshot;
  const applied = characterChange?.closed && ['movement', 'defeated'].includes(characterChange.kind) ? characterChange.applied : null;
  const actors = {};
  for (const side of ['player', 'opponent']) {
    const party = roster?.[side];
    const change = applied?.[side];
    const index = change?.index ?? party?.activeIndex;
    const row = actorsBeforeTransformation?.[side] ?? party?.cards?.[index];
    if (!row || row.index !== index || !Number.isSafeInteger(row.cardId) || (change && row.cardId !== change.cardId)) return null;
    actors[side] = row;
  }
  return actors;
}

function openingNames(parent, encounter, definitions, signal, match) {
  const names = layer(parent, 'quest-battle-opening-names', 8);
  const single = encounter.playerCardIds.length === 1 && encounter.opponentCardIds.length === 1;
  for (const [ids, x, step] of [[encounter.playerCardIds, 104, 12], [encounter.opponentCardIds, 432, -12]]) {
    ids.forEach((id, index) => {
      const definition = match && id === 0 ? UNKNOWN_CHARACTER_CARD : definitions.get(id);
      if (!definition?.name) return;
      const name = document.createElement('div');
      name.className = 'quest-battle-opening-name';
      name.textContent = definition.name;
      const abbreviation = definition.abName ?? '';
      const first = abbreviation.indexOf('-');
      const title = first === -1 ? abbreviation : abbreviation.slice(first + 1, abbreviation.lastIndexOf('-')).trim();
      if (title) {
        const short = document.createElement('small');
        short.textContent = title;
        name.append(short);
      }
      place(name, x + (single ? step : step * index), 598 + (single ? 24 : 24 * index));
      names.append(name);
    });
  }
  // Opening#getBringOnThread: BeTweenAS3 runs on the clock, 1 s after a 0.5 s delay, whatever the stage rate.
  return animate(names, [{ opacity: 0 }, { opacity: 1 }], 1000, signal, 500);
}

function bringOnStands(nodes, signal, framesPerSecond) {
  return Promise.all(nodes.map(({ image, part, foe }) => {
    const frames = part.frames.slice(0, part.settledFrame);
    const settledX = frames.at(-1)?.[2] ?? 0;
    const spread = settledX * (openingLayout.portraitSpread - 1);
    const rawTransform = (value) => {
      if (!value) return { visibility: 'hidden' };
      const [scaleX, scaleY, tx, ty] = value;
      const x = (foe ? -1 : 1) * (tx + spread);
      return { visibility: 'visible',
        transform: `translate(${x}px,${ty}px) scale(${foe ? -scaleX : scaleX},${scaleY})` };
    };
    const pose = rawTransform(frames.at(-1));
    image.style.transform = pose.transform;
    if (reduced() || signal.aborted) return;
    const animation = image.animate(frames.map((value, index) => ({
      ...rawTransform(value), offset: index / Math.max(1, frames.length - 1), easing: 'steps(1, end)',
    })), { duration: 1000 * frames.length / framesPerSecond });
    const abort = () => animation.cancel();
    signal.addEventListener('abort', abort, { once: true });
    return animation.finished.catch(() => {}).finally(() => signal.removeEventListener('abort', abort));
  }));
}

/**
 * DuelAvatars in watch mode: AvatarBase shows the "watch" sign and the "watchout" button instead of the spectator's
 * own avatar, with the host's name label. The button opens WatchExitPanel; Yes sends WatchCtrl.watchFinish.
 */
function renderWatchAvatar(battle, parent, art, { ownerName = '', leave }, signal) {
  if (!art) return null;
  sprite(parent, art.sign)?.classList.add('quest-battle-watch-sign');
  const owner = art.ownerName;
  const name = output(parent, 'quest-battle-watch-owner', '', owner.x, owner.y, owner.width, owner.height);
  name.textContent = ownerName.replace('_rename', '');
  name.style.color = owner.color;
  name.style.textAlign = owner.align;
  const [x, y, width, height] = art.roomOut.hit;
  const out = document.createElement('button');
  out.type = 'button';
  out.id = 'quest-battle-watch-out';
  out.setAttribute('aria-label', '退出觀戰');
  place(out, x, y, width, height);
  for (const state of ['up', 'over']) {
    const image = sprite(out, { ...art.roomOut[state], x: art.roomOut[state].x - x, y: art.roomOut[state].y - y });
    image?.classList.add(`quest-battle-art-${state}`);
  }
  parent.append(out);
  const panel = document.createElement('section');
  panel.id = 'quest-battle-watch-exit';
  panel.className = 'stage-panel';
  panel.setAttribute('role', 'alertdialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', 'quest-battle-watch-exit-title');
  panel.setAttribute('aria-describedby', 'quest-battle-watch-exit-message');
  panel.hidden = true;
  // WatchExitPanel: Panel (255, 230, 250x150), Label (13, 60, 228x50), Yes (40, 100) and No (150, 100), 60x23.
  place(panel, 255, 230, 250, 150);
  const title = document.createElement('h2');
  title.id = 'quest-battle-watch-exit-title';
  title.className = 'stage-panel-title';
  title.textContent = '退出';
  const message = document.createElement('p');
  message.id = 'quest-battle-watch-exit-message';
  message.textContent = '確定要退出嗎？';
  place(message, 13, 60, 228, 50);
  const buttons = [['yes', 'Yes', 40], ['no', 'No', 150]].map(([key, label, left]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `quest-battle-watch-exit-${key}`;
    button.className = 'match-room-panel-button';
    button.textContent = label;
    place(button, left, 100, 60, 23);
    return button;
  });
  panel.append(title, message, ...buttons);
  battle.append(panel);
  let enabled = true;
  // GameView#watchRoomOutBtnClickHandler turns the avatar base's mouse off until No restores it.
  const close = () => {
    if (panel.hidden) return;
    panel.hidden = true;
    out.disabled = !enabled;
    if (enabled) focusForKeyboard(out);
  };
  out.addEventListener('click', () => {
    if (!enabled) return;
    out.disabled = true;
    panel.hidden = false;
    focusForKeyboard(buttons[0]);
  }, { signal });
  buttons[0].addEventListener('click', () => {
    if (panel.hidden) return;
    panel.hidden = true;
    enabled = false;
    out.disabled = true;
    leave?.();
  }, { signal });
  buttons[1].addEventListener('click', close, { signal });
  panel.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); }, { signal });
  return {
    // GameView#viewWatchResult turns the avatar base's mouse off once the replay finishes.
    disable() {
      enabled = false;
      out.disabled = true;
      panel.hidden = true;
    },
  };
}

function cloneAvatar(parent, source, x, y) {
  if (!source || !['ready', 'partial'].includes(source.dataset.avatarState)) return null;
  const canvas = document.createElement('canvas');
  canvas.width = source.width;
  canvas.height = source.height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(source, 0, 0);
  canvas.className = 'quest-battle-avatar';
  canvas.setAttribute('aria-hidden', 'true');
  place(canvas, x, y, AVATAR_WIDTH, AVATAR_HEIGHT);
  parent.append(canvas);
  return canvas;
}

async function playFrames(frame, { frames, framesPerSecond }, signal, stageClock = false) {
  const show = next => {
    frame.hidden = !next;
    if (!next) return;
    place(frame, next.x, next.y, next.width, next.height);
    frame.src = new URL(next.file, art);
  };
  if (reduced()) { show(frames.at(-1)); return frame; }
  show(frames[0]);
  const frameMs = 1000 / framesPerSecond;
  const start = performance.now();
  for (let index = 1; index < frames.length && !signal.aborted; index += 1) {
    if (stageClock) await waitStageFrames(index, signal, start);
    else await wait(frameMs * index - (performance.now() - start), signal);
    if (!signal.aborted) show(frames[index]);
  }
  return frame;
}

async function runFrames(parent, timeline, signal) {
  const frame = sprite(parent, timeline?.frames?.find(Boolean));
  return frame ? playFrames(frame, timeline, signal) : null;
}

async function runOpening(battle, sourceAvatar, { assets, encounter, definitions, stands, signal, readNextGrowth, match,
  opponentName = match?.opponentName, avatarName = '' }) {
  const { opening } = assets;
  const scene = layer(battle, 'quest-battle-opening', 20, 'quest-battle-intro');
  // Dialogue's queue: the Quest sends the player's and the foe's line; the other servers send one, the player's.
  const pop = createOpeningPop(scene, {
    player: replaceAvatarName(encounter.openingDialogues?.player, avatarName),
    foe: replaceAvatarName(encounter.openingDialogues?.foe, avatarName), signal,
    // Dialogue.ID: only GameServer and WatchServer give the line one. Voice reads Duel's current player card.
    onPlayerLine: () => playDialogueVoice(encounter.openingDialogues?.playerId ?? 0,
      definitions.get(encounter.playerCardIds?.[0])?.rarity),
  });
  // Opening is shared by QuestView, GameView and RaidView: its SleepThreads wait ms / Unlight.SPEED, and its
  // BeTweenAS3 slides (0.9 s for the avatars) run on the clock.
  const interval = ms => reduced() ? Promise.resolve() : wait(ms / 1.7, signal);
  const clock = ms => reduced() ? Promise.resolve() : wait(ms, signal);
  const slideTime = 900;
  battle.dataset.intro = 'place';
  await interval(1000);
  if (signal.aborted) return;

  battle.dataset.intro = 'banner';
  const upper = layer(scene, 'quest-battle-opening-upper', 1);
  const lower = layer(scene, 'quest-battle-opening-lower', 1);
  upper.style.opacity = lower.style.opacity = '0';
  const bands = await prepareBattleOpeningBands(opening.up?.frames?.findLast(Boolean), opening.down?.frames?.findLast(Boolean), art);
  if (signal.aborted) return;
  for (const { part, image, width, height } of bands) {
    const strip = document.createElement('div');
    strip.className = `quest-battle-opening-band quest-battle-opening-band-${part}`;
    strip.style.height = `${height}px`;
    if (image) {
      strip.style.backgroundImage = `url("${image}")`;
      strip.style.backgroundSize = `${width}px ${height}px`;
    }
    (part === 'footer' ? lower : upper).append(strip);
  }
  const blood = sprite(lower, openingBlood);
  blood.className = 'quest-battle-opening-blood';
  if (match) {
    const foeBlood = sprite(lower, { ...openingBlood, x: 760 - openingBlood.width });
    foeBlood.className = 'quest-battle-opening-blood';
    foeBlood.dataset.side = 'opponent';
    foeBlood.style.transform = 'scaleX(-1)';
  }
  upper.style.opacity = lower.style.opacity = '';
  const slideRibbon = (node, distance) => animate(node,
    [{ transform: `translateY(${distance}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], 500, signal);
  const showOpponentName = opponentName && animate(opponentName,
    [{ transform: 'translateY(-56px)' }, { transform: 'none' }], 500, signal).then(() => {
    if (!signal.aborted) opponentName.style.transform = 'none';
  });
  await Promise.all([slideRibbon(upper, -56),
    slideRibbon(lower, Math.ceil(openingLayout.footerHeight * openingLayout.scale)),
    showOpponentName,
  ]);
  const ribbonTimelineMs = Math.max(...[opening.up, opening.down].map(timeline =>
    (timeline?.frames?.length ?? 0) * 1000 / (timeline?.framesPerSecond || 40.8)));
  await clock(Math.max(0, ribbonTimelineMs - 500));
  if (signal.aborted) return;

  const avatar = cloneAvatar(scene, sourceAvatar, 200, 230);
  const opponentAvatar = match && cloneAvatar(scene, match.avatar, 560, 230);
  if (avatar) avatar.dataset.side = 'player';
  if (opponentAvatar) opponentAvatar.dataset.side = 'opponent';
  await Promise.all([
    animate(avatar, [{ transform: 'translateX(-380px) scaleX(-1)' }, { transform: 'scaleX(-1)' }], slideTime, signal),
    animate(opponentAvatar, [{ transform: 'translateX(220px)' }, { transform: 'none' }], slideTime, signal),
  ]);
  if (avatar) avatar.style.transform = 'scaleX(-1)';
  const single = encounter.playerCardIds.length === 1 && encounter.opponentCardIds.length === 1;
  const namePanel = layer(scene, 'quest-battle-opening-name-panel', 8);
  namePanel.style.scale = String(openingLayout.scale);
  namePanel.style.transformOrigin = '380px 680px';
  const namesArt = sprite(namePanel, opening.names?.[single ? '1on1' : '3on3']);
  await animate(namesArt, [{ opacity: 0 }, { opacity: 1 }], 500 / 1.7, signal);

  battle.dataset.intro = 'roster';
  const names = openingNames(namePanel, encounter, definitions, signal, match);
  const lineup = [];
  const baseCardScale = .5 * openingLayout.scale;
  const cardScale = baseCardScale * openingLayout.rosterScale;
  const cardCenterOffset = 168 * (cardScale - baseCardScale) / 2;
  const lineupY = 680 - Math.ceil(openingLayout.footerHeight * openingLayout.scale) - 240 * cardScale - 7;
  for (const [side, ids, damage, x, step, readGrowth] of [
    ['player', encounter.playerCardIds, encounter.playerDamage, 272, -56, readNextGrowth],
    ['opponent', encounter.opponentCardIds, encounter.opponentDamage, 404, 56],
  ]) {
    // DuelCharaCards adds the outer cards first, leaving each lead in front of its reserves.
    for (let index = ids.length - 1; index >= 0; index -= 1) {
      const id = ids[index];
      const definition = match && id === 0 ? UNKNOWN_CHARACTER_CARD : definitions.get(id);
      const cardX = 380 + (x + index * step - 380) * openingLayout.scale - cardCenterOffset;
      const { canvas, ready } = character(scene, definition, id, damage[index], cardX, lineupY, cardScale, signal, {
        reveal: false, nextGrowth: readGrowth?.(definition),
      });
      canvas.dataset.side = side;
      canvas.dataset.rosterIndex = String(index);
      lineup.push({ canvas, ready, index });
    }
  }
  const [painted] = await Promise.all([Promise.all(lineup.map(({ ready }) => ready)), interval(1600)]);
  if (signal.aborted) return;
  await Promise.all([names, ...lineup.map(({ canvas, index }, slot) => {
    canvas.hidden = !painted[slot];
    return animate(canvas, [{ transform: `translateY(${-300 - lineupY}px)` }, { transform: 'none' }], 500, signal,
      600 - 200 * index);
  })]);
  await interval(1000);
  if (signal.aborted) return;

  battle.dataset.intro = 'characters';
  const openingStands = drawStands(scene, stands, encounter, { opening: true, openingOpponent: match ? 0 : -1 });
  // pExec7: both stands slide in over a second.
  await Promise.all([bringOnStands(openingStands, signal, assets.transition.framesPerSecond),
    ...openingStands.map(({ image, foe }) => animate(image,
      [{ translate: `${foe ? 500 : -500}px 0` }, { translate: '0 0' }], 1000, signal))]);
  if (signal.aborted) return;
  battle.dataset.intro = 'dialogue';
  await pop.play();
  await interval(2000);
  if (signal.aborted) return;
  battle.dataset.intro = 'exit';
  // Leave the opening in place until the battle HUD has been built and its cards are ready.
  return { scene, upper, lower, namePanel, avatar, opponentAvatar, lineup, openingStands, pop };
}

// The HUD pieces leave towards their own edge of the frame while they fade.
function leaveHudPiece(node, signal) {
  if (node.hidden) return Promise.resolve();
  const { opacity, transform } = getComputedStyle(node);
  const shift = node.matches('.quest-battle-standees') ? 'scale(.96)'
    : node.matches('.quest-battle-avatar-layer, [id*="quest-battle-chat"], [id*="quest-battle-game-log"]') ? 'translateX(72px)'
    : node.matches('.quest-battle-roster, .quest-battle-hand-plate, .quest-battle-hands, .quest-battle-reserve, [data-battle-layout-surface]') ? 'translateY(40px)'
    : node.matches('.match-battle-opponent, .quest-battle-deck') ? 'translateY(-28px)' : '';
  const away = shift ? `${shift} ${transform === 'none' ? '' : transform}` : transform;
  return animate(node, [{ opacity, transform }, { opacity: 0, transform: away }], 300, signal);
}

async function bringHudOn(nodes, signal) {
  if (reduced() || signal.aborted) return;
  // Read the destination styles in one batch, before creating the composited animations.
  const poses = nodes.filter(node => !node.hidden).map(node =>
    ({ node, frames: [{ opacity: 0 }, { opacity: getComputedStyle(node).opacity }] }));
  const animations = poses.map(({ node, frames }) => {
    const animation = node.animate(frames, { duration: 500, easing: sineOut, fill: 'both' });
    animation.pause();
    animation.currentTime = 0;
    return animation;
  });
  for (const animation of animations) void animation.finished.catch(() => {});
  const cancel = () => animations.forEach(animation => animation.cancel());
  try {
    // Drive this single entrance by rendered frames. Rasterising the complete HUD can stall the first
    // paint; capping each step prevents an elapsed wall-clock interval from skipping the whole fade.
    await new Promise(resolve => {
      let frame;
      let previous;
      let elapsed = 0;
      function finish() {
        cancelAnimationFrame(frame);
        signal.removeEventListener('abort', finish);
        resolve();
      }
      function advance(now) {
        if (signal.aborted) return finish();
        if (previous !== undefined) elapsed += Math.min(34, Math.max(0, now - previous));
        previous = now;
        for (const animation of animations) animation.currentTime = Math.min(elapsed, 500);
        if (elapsed >= 500) finish();
        else frame = requestAnimationFrame(advance);
      }
      signal.addEventListener('abort', finish, { once: true });
      frame = requestAnimationFrame(advance);
    });
  } finally {
    cancel();
  }
}

async function leaveOpening(opening, opponentBar, signal) {
  if (!opening) return;
  const { upper, lower, namePanel, avatar, opponentAvatar, openingStands, pop } = opening;
  const move = async (node, from, to, duration, opacity = 0) => {
    if (!node) return;
    await animate(node, [{ transform: from, opacity: 1 }, { transform: to, opacity }], duration, signal);
    node.hidden = true;
  };
  await Promise.all([
    move(upper, 'none', 'translateY(-150px)', 500),
    move(lower, 'none', 'translateY(150px)', 500),
    move(namePanel, 'none', 'translateY(150px)', 500),
    move(avatar, 'scaleX(-1)', 'translateX(-380px) scaleX(-1)', 900, 1),
    move(opponentAvatar, 'none', 'translateX(220px)', 900, 1),
    pop.bringOff(),
    ...openingStands.map(({ image, foe }) => {
      const pose = image.style.transform || 'none';
      return move(image, pose, `translateX(${foe ? 500 : -500}px) ${pose === 'none' ? '' : pose}`, 900, .5);
    }),
    move(opponentBar, 'none', 'translateY(-150px)', 500),
  ]);
}

async function moveOpeningCards(battle, opening, positions, activeCard, signal) {
  if (!opening) return;
  if (reduced() || signal.aborted) { releaseBattleLayer(opening.scene); return; }
  const flight = layer(battle, 'quest-battle-opening-card-flight', 31);
  const origin = viewportRect(flight);
  const zoom = pageZoom(flight);
  const moves = positions.map(({ canvas, from }) => {
    const player = canvas.dataset.side === 'player';
    const index = canvas.dataset.rosterIndex;
    const lead = player && index === '0';
    const target = lead ? activeCard : battle.querySelector(
      `.quest-battle-${player ? 'reserve' : 'opponent'}-tab[data-roster-index="${index}"] button`);
    const box = target && viewportRect(target);
    const width = box?.width || from.width;
    const height = lead && box?.height ? box.height : width * 240 / 168;
    const left = box?.width ? box.left : from.left;
    const top = lead && box?.height ? box.top : player ? (box?.top ?? origin.bottom) : (box?.bottom ?? origin.top) - height;
    flight.append(canvas);
    place(canvas, (left - origin.left) / zoom, (top - origin.top) / zoom, width / zoom, height / zoom);
    canvas.style.transformOrigin = 'left top';
    return animate(canvas, [
      { transform: `translate(${(from.left - left) / zoom}px, ${(from.top - top) / zoom}px) scale(${from.width / width}, ${from.height / height})`, opacity: 1 },
      { transform: 'none', opacity: lead ? 1 : .5 },
    ], 500, signal);
  });
  releaseBattleLayer(opening.scene);
  await Promise.all(moves);
  releaseBattleLayer(flight);
}

function gaugeLine(parent, { x, y, width, height, direction }) {
  const line = document.createElement('span');
  line.className = 'quest-battle-time-gauge';
  line.dataset.direction = String(direction);
  line.style.transformOrigin = direction === -1 ? 'right center' : 'left center';
  place(line, direction === -1 ? x - width : x, y, width, height);
  parent.append(line);
  return line;
}

function startMoveTimer(parent, time, signal, onTimeout, combat = false, frozen = false, revealFromHidden = !combat, onRevealed, readClock) {
  if (!time) {
    onRevealed?.();
    return () => {};
  }
  const display = layer(parent, 'quest-battle-phase-timer');
  const track = document.createElement('div');
  track.className = 'quest-battle-time-track';
  if (time.base?.file) {
    const { x, y, width, height } = time.base;
    place(track, x, y, width, height);
    display.append(track);
  }
  const meter = output(display, combat ? 'quest-battle-combat-time' : 'quest-battle-move-time', 'sr-only', 0, 0);
  meter.setAttribute('role', 'timer');
  meter.setAttribute('aria-live', 'off');
  meter.setAttribute('aria-label', combat ? '攻防階段時間' : '移動階段時間');
  const gauges = time.gauges.map(position => gaugeLine(display, position));
  let started;
  let reveal;
  const { colors, colorStops, warningAt } = time;
  let timerArt;
  let frame;
  function setTrackFrame(file) {
    if (!file || file === timerArt) return;
    timerArt = file;
    const url = new URL(file, art);
    track.style.setProperty('--timer-frame-art', `url("${url.href}")`);
  }
  setTrackFrame(time.base?.file);
  function freeze() {
    reveal?.cancel();
    reveal = undefined;
    if (frame) cancelAnimationFrame(frame);
    frame = undefined;
    setTrackFrame(time.base?.file);
    meter.remove();
  }
  function cancel() {
    freeze();
    signal.removeEventListener('abort', cancel);
    display.remove();
  }
  cancel.freeze = freeze;
  cancel.hide = async () => {
    freeze();
    await animate(display, [{ opacity: 1 }, { opacity: 0 }], 200, signal);
    cancel();
  };
  function draw(now) {
    const clock = readClock?.();
    const matchingClock = clock?.phase && (combat ? clock.phase !== 'move_card_drop_phase'
      : clock.phase === 'move_card_drop_phase');
    const serverClock = matchingClock && clock.remainingMs != null ? clock : null;
    const durationMs = serverClock?.durationMs ?? time.durationMs;
    const clockNow = serverClock?.paused ? Math.min(now, serverClock.receivedAt) : now;
    const remaining = Math.max(0, serverClock ? serverClock.remainingMs - Math.max(0, clockNow - serverClock.receivedAt)
      : durationMs - Math.max(0, now - (started ?? now)));
    const ratio = Math.min(1, remaining / durationMs);
    const seconds = String(Math.ceil(remaining / 1000));
    if (meter.value !== seconds) meter.value = seconds;
    meter.dataset.durationMs = String(durationMs);
    meter.dataset.warning = String(ratio < warningAt);
    if (time.base?.file && time.warning?.frames.length) {
      const { frames, framesPerSecond } = time.warning;
      const warningElapsedMs = durationMs * warningAt - remaining;
      // The warning clip uses stage frames, with its start based on the displayed countdown.
      const index = warningElapsedMs < 0 ? -1
        : Math.floor(stageMsBetween(clockNow - warningElapsedMs, clockNow) * framesPerSecond / 1000);
      const source = index >= 0 ? frames[reduced() ? 0 : index % frames.length] : time.base;
      setTrackFrame(source.file);
    }
    const elapsed = 1 - ratio;
    const first = elapsed < colorStops[1] ? 0 : 1;
    const weight = Math.min(100, (elapsed - colorStops[first]) / (colorStops[first + 1] - colorStops[first]) * 100);
    for (const line of gauges) {
      line.style.transform = `scaleX(${ratio})`;
      line.style.background = `color-mix(in srgb, ${colors[first]} ${100 - weight}%, ${colors[first + 1]})`;
    }
    if (signal.aborted) return;
    // PhaseTimer#onTimerStart only resets the gauge for a spectator: no countdown and no timeout.
    if (started === undefined || frozen) return;
    if (remaining > 0 || clock?.paused || readClock) frame = requestAnimationFrame(draw);
    else onTimeout?.();
  }
  signal.addEventListener('abort', cancel, { once: true });
  function begin() {
    started = performance.now();
    draw(started);
    onRevealed?.();
  }
  if (!reduced()) {
    // OnBattleThread also waits for the timer reveal before onTimerStart, even if the gauge is already visible.
    draw(performance.now());
    const entrance = display.animate([{ opacity: revealFromHidden ? 0 : 1 }, { opacity: 1 }],
      { duration: 300, easing: sineOut, fill: 'backwards' });
    reveal = entrance;
    entrance.finished.then(() => {
      if (reveal !== entrance) return;
      reveal = undefined;
      begin();
    }, () => {});
  } else begin();
  return cancel;
}

function createHands(battle) {
  const root = layer(battle, 'quest-battle-hands', 25);
  const player = document.createElement('ol');
  player.id = 'quest-battle-player-hand';
  player.setAttribute('aria-label', '我方手牌');
  const playerTable = document.createElement('ol');
  playerTable.id = 'quest-battle-player-table';
  playerTable.setAttribute('aria-label', '我方已放置的牌');
  const opponent = document.createElement('div');
  opponent.id = 'quest-battle-opponent-hand';
  opponent.setAttribute('role', 'img');
  const opponentTable = document.createElement('div');
  opponentTable.id = 'quest-battle-opponent-table';
  opponentTable.setAttribute('role', 'img');
  root.append(opponent, opponentTable, playerTable, player);
  return { root, player, opponent, opponentTable, playerTable };
}

function renderChatDecoration(battle, chat, { tabs = false } = {}) {
  if (!chat?.base) return;
  const decoration = layer(battle, 'quest-battle-chat-decoration', 16, 'quest-battle-chat-decoration');
  decoration.setAttribute('aria-hidden', 'true');
  sprite(decoration, chat.base);
  // ChatArea(true) in Game and Match shows ChatBase's tab_a/b/c buttons; Quest's ChatArea(false) hides them.
  if (tabs) {
    for (const [index, tab] of (chat.tabs ?? []).entries()) {
      const image = sprite(decoration, tab.up);
      if (!image) continue;
      image.className = 'quest-battle-chat-tab';
      image.dataset.tab = CHAT_TABS[index];
      // SimpleButton states share one footprint; the view swaps the drawn state.
      for (const state of ['up', 'over', 'down']) if (tab[state]?.file) image.dataset[state] = art + tab[state].file;
    }
  }
  // ChatArea adds its TextAreas above ChatBase, so the log's background covers the first column of the tabs.
  if (chat.log) {
    const { x, y, width, height, color, opacity } = chat.log;
    const log = document.createElement('div');
    log.className = 'quest-battle-chat-log';
    place(log, x, y, width, height);
    log.style.background = color;
    log.style.opacity = opacity;
    decoration.append(log);
  }
  for (const [index, { text, x, y, width, height, color }] of chat.labels.entries()) {
    const label = document.createElement('span');
    label.className = 'quest-battle-chat-label';
    label.dataset.tab = CHAT_TABS[index];
    label.textContent = text;
    label.style.color = color;
    place(label, x, y, width, height);
    decoration.append(label);
  }
  return decoration;
}

const CHAT_TABS = ['all', 'chat', 'game'];
const CHAT_TAB_COLORS = { selected: '#ff3030', idle: '#000000' }; // SelectedChatTab / ChatTab

// Tab clicks follow ChatBase: the chosen button hides, the others show, and ChatArea shows that log.
function renderChatTabs(battle, chat, decoration, gameLog, { tabs = true, signal } = {}) {
  if (!decoration || !chat?.tabs?.length) return null;
  const root = layer(battle, 'quest-battle-chat-tabs', 18, 'quest-battle-chat-tabs');
  let menu;
  let summary;
  let summaryLabel;
  const select = name => {
    battle.dataset.chatTab = name;
    for (const image of decoration.querySelectorAll('.quest-battle-chat-tab')) image.hidden = image.dataset.tab === name;
    for (const label of decoration.querySelectorAll('.quest-battle-chat-label')) {
      label.style.color = label.dataset.tab === name ? CHAT_TAB_COLORS.selected : CHAT_TAB_COLORS.idle;
    }
    gameLog?.showTab(name);
    if (menu && summaryLabel) {
      summaryLabel.textContent = chat.labels[CHAT_TABS.indexOf(name)]?.text ?? name;
      for (const option of menu.querySelectorAll('button[data-tab]')) {
        option.setAttribute('aria-pressed', String(option.dataset.tab === name));
      }
      menu.open = false;
    }
  };
  if (tabs) for (const [index, tab] of chat.tabs.entries()) {
    const name = CHAT_TABS[index];
    const [x, y, width, height] = tab.hit;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quest-battle-chat-tab-button';
    button.id = `quest-battle-chat-tab-${name}`;
    button.setAttribute('aria-label', chat.labels[index]?.text ?? name);
    place(button, x, y, width, height);
    const state = value => {
      const image = decoration.querySelector(`.quest-battle-chat-tab[data-tab="${name}"]`);
      if (image?.dataset[value]) image.src = image.dataset[value];
    };
    button.addEventListener('pointerenter', () => state('over'));
    button.addEventListener('pointerleave', () => state('up'));
    button.addEventListener('pointerdown', () => state('down'));
    button.addEventListener('pointerup', () => state('over'));
    button.addEventListener('click', () => select(name));
    root.append(button);
  }
  // fluid2: the three logs are chosen from one compact menu.
  menu = document.createElement('details');
  menu.className = 'quest-battle-chat-menu';
  summary = document.createElement('summary');
  summary.setAttribute('aria-label', '切換對戰紀錄');
  summaryLabel = document.createElement('span');
  summaryLabel.className = 'quest-battle-chat-choice-label';
  summary.append(summaryLabel);
  const options = document.createElement('div');
  options.className = 'quest-battle-chat-menu-options';
  for (const [index, name] of CHAT_TABS.entries()) {
    const option = document.createElement('button');
    option.type = 'button';
    option.dataset.tab = name;
    const label = document.createElement('span');
    label.className = 'quest-battle-chat-choice-label';
    label.textContent = chat.labels[index]?.text ?? name;
    option.append(label);
    option.addEventListener('click', () => {
      select(name);
      focusForKeyboard(summary);
    });
    options.append(option);
  }
  menu.append(summary, options);
  root.append(menu);
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.open) {
      event.preventDefault();
      menu.open = false;
      focusForKeyboard(summary);
    }
  });
  document.addEventListener('pointerdown', event => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  }, { signal });
  select('all');
  return { root, select };
}

// ChatArea's Game/All TextArea (GameChatArea: white 10px, leading 2, textIndent 1) shows DuelMessage lines.
function renderGameLog(battle, chat, pacer, signal) {
  const area = chat?.log;
  if (!area) return null;
  const root = layer(battle, 'quest-battle-game-log', 17, 'quest-battle-game-log');
  root.setAttribute('role', 'log');
  root.setAttribute('aria-label', '對戰記錄');
  place(root, area.x, area.y, area.width, area.height);
  root.dataset.tab = 'all';
  // The Flex VScrollBar is 16 px wide inside the TextArea; GameChatScrollBar only skins its arrows and thumb.
  const bar = layer(battle, 'quest-battle-game-log-bar flex-scrollbar flex-scrollbar-halo', 17);
  place(bar, area.x + area.width - 16, area.y, 16, area.height);
  const syncScrollBar = mountFlexScrollBar(bar, root, {
    line: Number.parseFloat(getComputedStyle(root).lineHeight), signal, measureArrow: true,
  });
  window.addEventListener('fluid2handlayoutchange', syncScrollBar, { signal });
  let shown = 0;
  let last = 0;
  let chatLines = 0;
  // HP.as writes its damage and recovery lines from the view sequence, together with the gauge. Server lines are
  // queued commands (Server.commandPush): one that arrives inside an exchange waits for the events before it, and
  // later lines keep their order behind it. No line is kept longer than this.
  const held = [];
  const dialogQueue = [];
  const HELD_LINE_LIMIT_MS = 20000;
  const lines = kind => root.querySelectorAll(`.quest-battle-game-log-line[data-kind="${kind}"]`);
  const write = message => {
    const line = document.createElement('p');
    line.className = 'quest-battle-game-log-line';
    line.dataset.kind = 'game';
    line.dataset.sequence = String(message.sequence);
    line.textContent = message.text;
    root.append(line);
    root.scrollTop = root.scrollHeight;
  };
  const release = index => {
    const [entry] = held.splice(index, 1);
    clearTimeout(entry.timer);
    write(entry.message);
  };
  // Each server line is its own command, so lines released together still come one command slot apart.
  let drainTimer = null;
  const drainDialog = () => {
    while (dialogQueue[0]?.ready) {
      const order = dialogQueue[0].message.commandOrder;
      const delay = pacer?.delay(undefined, order) ?? 0;
      if (delay > 0) {
        drainTimer ??= setTimeout(() => { drainTimer = null; if (root.isConnected) drainDialog(); }, delay);
        return;
      }
      const entry = dialogQueue.shift();
      clearTimeout(entry.timer);
      write(entry.message);
      pacer?.mark(undefined, undefined, order);
    }
  };
  const append = (kind, text) => {
    const line = document.createElement('p');
    line.className = 'quest-battle-game-log-line';
    line.dataset.kind = kind;
    // MessageLog.setMessage drops the first "_rename" of each line.
    line.textContent = text.replace('_rename', '');
    root.append(line);
    root.scrollTop = root.scrollHeight;
  };
  return {
    root,
    // ChatArea keeps three TextAreas: All (ALL_LOG), Chat (MATCH_LOG) and Game (GAME_LOG). One list holds every
    // line in arrival order and each tab shows its own lines.
    showTab(name) {
      root.dataset.tab = name;
      root.scrollTop = root.scrollHeight;
    },
    restore(messages) {
      for (const message of messages) write(message);
      last = messages.at(-1)?.sequence ?? 0;
      shown = messages.length;
      battle.dataset.gameLogCount = String(shown);
    },
    update(messages, holdLine) {
      if (!messages || messages.length === shown) return;
      // MessageLog keeps at most 999 lines; a shorter list means older lines were dropped.
      for (const message of messages) {
        if (message.sequence <= last) continue;
        last = message.sequence;
        if (!message.hitPointSide) {
          const line = { message, ready: true };
          if (holdLine) {
            const free = () => { line.ready = true; drainDialog(); };
            line.ready = false;
            if (holdLine(message, free)) line.timer = setTimeout(free, HELD_LINE_LIMIT_MS);
            else line.ready = true;
          }
          dialogQueue.push(line);
          drainDialog();
          continue;
        }
        const entry = { message };
        entry.timer = setTimeout(() => { const index = held.indexOf(entry); if (index >= 0) release(index); },
          HELD_LINE_LIMIT_MS);
        held.push(entry);
      }
      const game = lines('game');
      for (let index = 0; index < game.length - messages.length; index += 1) game[index].remove();
      shown = messages.length;
      battle.dataset.gameLogCount = String(shown);
      // LogTextArea.update scrolls to the newest line.
      root.scrollTop = root.scrollHeight;
    },
    /** The side's gauge starts to move: its oldest held HP line is written now. */
    releaseHitPoint(side) {
      const index = held.findIndex(({ message }) => message.hitPointSide === side);
      if (index >= 0) release(index);
    },
    /** The battle view leaves: nothing stays held. */
    flush() {
      while (held.length) release(0);
      while (dialogQueue.length) {
        const entry = dialogQueue.shift();
        clearTimeout(entry.timer);
        write(entry.message);
      }
    },
    // MessageLog.setMessageNormal wraps MATCH_LOG lines in yellow for both the Chat and All logs.
    appendChat(text) {
      append('chat', text);
      chatLines += 1;
      if (chatLines > CHAT_LOG_LINE_MAX) {
        lines('chat')[0].remove();
        chatLines -= 1;
      }
      battle.dataset.chatLogCount = String(chatLines);
    },
    // Other ChatServer lines reach only ALL_LOG, uncoloured.
    appendAll(text) {
      append('all', text);
      const all = lines('all');
      if (all.length > CHAT_LOG_LINE_MAX) all[0].remove();
    },
  };
}

const CHAT_LOG_LINE_MAX = 999; // MessageLog.LOG_LINE_MAX
const sineIn = 'linear(0, .0192, .0761, .1685, .2929, .4444, .6173, .8049, 1)';

// ChatTalk: talk.swf keeps playing from the duel start; each opponent line fades it in for 0.3 s, holds 0.5 s and
// fades it out for 0.5 s (BetweenAS3 Sine.easeIn), so the dots show wherever the loop has reached.
function renderChatTalk(battle, talk, signal) {
  if (!talk?.frames?.length) return null;
  // BaseCardFrameScene sits at GameView depth 6, so the phase bar (14) covers the bubble at (172,61).
  const root = layer(battle, 'quest-battle-chat-talk', 6, 'quest-battle-chat-talk');
  root.setAttribute('aria-hidden', 'true');
  const image = sprite(root, talk.frames[0]);
  image.style.opacity = '0';
  const started = performance.now();
  const lead = talk.loopStartFrame - 1;
  let animation;
  let frame;
  const draw = now => {
    const index = Math.floor(stageMsBetween(started, now) / 1000 * talk.framesPerSecond);
    const next = talk.frames[Math.max(0, index - lead) % talk.frames.length];
    if (next !== frame) {
      frame = next;
      image.src = new URL(next.file, art);
    }
    if (animation?.playState === 'running' && !signal?.aborted) requestAnimationFrame(draw);
  };
  return {
    root,
    flash() {
      if (signal?.aborted) return;
      const total = talk.fadeInMs + talk.holdMs + talk.fadeOutMs;
      animation?.cancel();
      animation = image.animate([
        { opacity: 0, easing: sineIn },
        { opacity: 1, offset: talk.fadeInMs / total },
        { opacity: 1, offset: (talk.fadeInMs + talk.holdMs) / total, easing: sineIn },
        { opacity: 0 },
      ], { duration: total, fill: 'forwards' });
      requestAnimationFrame(draw);
    },
  };
}

// Game ChatArea's ChatTextInput(MATCH_LOG): GameChatInput at (169,631) 258x20, 64 characters, sent on Enter.
function renderChatInput(battle, label, send) {
  const input = document.createElement('input');
  input.id = 'quest-battle-chat-input';
  input.className = 'quest-battle-chat-input';
  input.type = 'text';
  input.maxLength = 64;
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', label);
  place(input, 169, 631, 258, 20);
  input.style.zIndex = '19';
  battle.append(input);
  input.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    if (input.value === '') return;
    send(input.value);
    input.value = '';
  });
  return input;
}

// RaidDuelChatArea: All starts as a copy of the vortex's comment log (ProfoundLogs.clearLogs), Chat is that log, and
// the RaidCommentInput at the same place speaks to the vortex through RaidChat.
function renderRaidChatInput(battle, chat, gameLog, signal) {
  if (!chat || !gameLog) return null;
  const input = renderChatInput(battle, '這是襲擊頻道', text => chat.send(text));
  for (const text of chat.lines()) gameLog.appendChat(text);
  chat.subscribe(text => gameLog.appendChat(text), signal);
  chat.enter();
  return input;
}

function renderDuelChatInput(battle, chat, gameLog, signal, onTalk) {
  if (!chat || !gameLog) return null;
  const input = renderChatInput(battle, chat.audience ? '觀戰聊天' : '對戰聊天', text => chat.send(text));
  chat.subscribe(message => {
    // ChatServer sends duel lines to MATCH_LOG and sc_send_message to ALL_LOG; ChatArea.init left every channel.
    // A spectator's Chat tab holds WATCH_LOG instead: audience lines, yellow as well, without ChatTalk.
    if (message.kind === (chat.audience ? 'audience' : 'duel')) {
      gameLog.appendChat(message.text);
    } else gameLog.appendAll(message.text);
  }, { signal });
  if (onTalk) chat.subscribeTalk(onTalk, { signal });
  chat.enter();
  signal?.addEventListener('abort', () => chat.leave(), { once: true });
  return input;
}

function renderPassiveBadges(battle, art, definitions, signal) {
  if (!art) return null;
  const bySide = { player: [], opponent: [] };
  const weaponDefinitions = new Map();
  let root;
  let current;
  let shown = false;
  let transitionController;
  let transition;

  function createRow(side, skill, index) {
    if (!root) {
      root = layer(battle, 'quest-battle-passives', 26, 'quest-battle-passives');
      root.inert = !shown;
    }
    const foe = side === 'opponent';
    const offset = index * 16;
    const row = document.createElement('div');
    row.className = 'quest-battle-passive-row';
    row.dataset.side = side;
    row.dataset.passiveId = String(skill.id);
    row.dataset.passiveNo = String(skill.passiveNo);
    row.dataset.passiveSource = skill.weapon ? 'weapon' : 'innate';
    row.style.opacity = shown ? '1' : '0';
    const image = new Image();
    image.className = 'quest-battle-passive-bar';
    image.alt = '';
    row.append(image);
    const label = document.createElement('button');
    label.type = 'button';
    label.tabIndex = -1;
    label.className = 'quest-battle-passive-name';
    const name = document.createElement('span');
    name.className = 'quest-battle-passive-name-text';
    name.textContent = skill.name;
    label.append(name);
    place(label, foe ? 610 : 20, 100 + offset, 130, 20);
    const caption = document.createElement('span');
    caption.className = 'quest-battle-passive-tooltip';
    caption.id = `quest-battle-passive-${side}-${index}-caption`;
    caption.setAttribute('role', 'tooltip');
    caption.textContent = skill.caption.slice(0, skill.caption.indexOf('|'));
    caption.style.top = `${110 + offset}px`;
    label.setAttribute('aria-describedby', caption.id);
    // Flash samples the bar state when the caption opens.
    const prepareCaption = () => { caption.dataset.passiveState = row.dataset.passiveState; };
    label.addEventListener('pointerenter', prepareCaption, { signal });
    label.addEventListener('focus', () => {
      if (label.matches(':focus-visible')) prepareCaption();
    }, { signal });
    row.append(label, caption);
    root.append(row);
    return { row, image, skill, foe, offset };
  }

  async function loadWeaponPassives(ids) {
    const query = new URLSearchParams({ ids: ids.join(',') });
    for (let attempt = 0; attempt < 2 && !signal.aborted; attempt += 1) {
      let passives;
      try {
        const response = await fetch(`/api/quest-passive-catalog?${query}`, {
          redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
        });
        if (!response.ok) {
          if (response.status < 500) return;
          continue;
        }
        ({ passives } = await response.json());
      } catch {
        continue; // Retry a temporary catalog or network failure once within this battle.
      }
      if (signal.aborted || !Array.isArray(passives)) return;
      for (const skill of passives) {
        if (!ids.includes(skill?.id) || !Number.isSafeInteger(skill.passiveNo) || skill.passiveNo <= 0
          || typeof skill.name !== 'string' || typeof skill.caption !== 'string') continue;
        weaponDefinitions.set(skill.id, { ...skill, weapon: true });
      }
      paint();
      return;
    }
  }

  function requestWeaponPassives(ids) {
    const missing = [...new Set(ids.filter(id => !weaponDefinitions.has(id)))];
    for (let start = 0; start < missing.length; start += 8) {
      const batch = missing.slice(start, start + 8);
      for (const id of batch) weaponDefinitions.set(id, null);
      void loadWeaponPassives(batch);
    }
  }

  function paint() {
    if (signal.aborted) return;
    const { actors, badges, weaponBonuses } = current;
    for (const side of ['player', 'opponent']) {
      const { index, cardId } = actors[side];
      const passives = [...(definitions.get(cardId)?.passives ?? [])];
      const weaponIds = weaponBonuses?.[side]?.[index]?.passiveIds ?? [];
      if (passives.length < 4 && weaponIds.length) {
        requestWeaponPassives(weaponIds);
        for (const id of weaponIds) {
          const skill = weaponDefinitions.get(id);
          if (!skill) continue;
          // PassiveSkillScene stops appending on the first existing localized label.
          if (passives.some(passive => passive.name === skill.name)) break;
          passives.push(skill);
        }
      }
      const rows = bySide[side];
      let matching = 0;
      for (; matching < rows.length && matching < passives.length; matching += 1) {
        const { skill } = rows[matching];
        const next = passives[matching];
        if (skill.id !== next.id || skill.passiveNo !== next.passiveNo || skill.name !== next.name
          || skill.caption !== next.caption || skill.weapon !== next.weapon) break;
      }
      for (const { row } of rows.splice(matching)) row.remove();
      for (let i = matching; i < passives.length; i += 1) {
        rows.push(createRow(side, passives[i], i));
      }
      const badge = badges?.[side]?.find(actor => actor.index === index && actor.cardId === cardId);
      const active = new Set(badge?.activeNos);
      for (const { row, image, skill, foe, offset } of rows) {
        row.dataset.cardId = String(cardId);
        row.dataset.rosterIndex = String(index);
        const state = active.delete(skill.passiveNo) ? 'on' : 'off';
        if (row.dataset.passiveState === state) continue;
        row.dataset.passiveState = state;
        const source = art[state];
        image.src = BATTLE_CARD_ART + source.file;
        place(image, foe ? 760 - source.x - source.width : source.x, 110 + offset + source.y, source.width, source.height);
      }
    }
    if (root && !bySide.player.length && !bySide.opponent.length) {
      root.remove();
      root = undefined;
    }
  }

  function update(actors, badges, weaponBonuses) {
    current = { actors, badges, weaponBonuses };
    paint();
  }

  function setShown(visible) {
    if (shown === visible || signal.aborted) return transition;
    shown = visible;
    if (root) root.inert = !visible;
    transitionController?.abort();
    transitionController = new AbortController();
    const animationSignal = AbortSignal.any([signal, transitionController.signal]);
    transition = Promise.all(Object.values(bySide).flatMap(rows => rows.map(({ row }, index) => {
      row.style.opacity = visible ? '1' : '0';
      return animate(row, [{ opacity: visible ? 0 : 1 }, { opacity: visible ? 1 : 0 }],
        500, animationSignal, visible ? index * 500 : 0);
    })));
    return transition;
  }
  return { update, setShown };
}

function renderSkills(battle, skills, player, foe, { signal, definitions, pacer } = {}) {
  if (!skills?.base) return;
  const detail = document.createElement('div');
  detail.id = 'quest-battle-skill-detail';
  detail.setAttribute('role', 'tooltip');
  detail.setAttribute('aria-hidden', 'true');
  battle.append(detail);
  const strips = {};
  let activeLabel;
  for (const [side, position] of [['player', skills.player], ['opponent', skills.foe]]) {
    const own = side === 'player';
    const left = own ? 380 - position.step * 2 : position.x + position.step * 3;
    const top = position.y + (own ? 1 : 0);
    const step = Math.abs(position.step);
    const strip = layer(battle, 'quest-battle-skill-row', 5);
    strip.dataset.side = side;
    place(strip, left, top, step * 3 + skills.base.width, skills.base.height);
    strip.addEventListener('keydown', event => {
      if (event.key === 'Escape' && activeLabel) hideDetails(activeLabel);
    }, { signal });
    strips[side] = { strip, left, top, step };
  }
  const byId = new Map();
  for (const card of definitions?.values() ?? [player, foe]) {
    for (const skill of card?.skills ?? []) byId.set(skill.id, skill);
  }
  const requests = new Map();
  const rows = { player: [], opponent: [] };
  const defaults = { player, opponent: foe };
  let roster;
  let replacementRoster;
  let ready = new Set();
  function hideDetails(target) {
    if (target !== activeLabel) return;
    activeLabel.removeAttribute('aria-describedby');
    activeLabel = null;
    detail.setAttribute('aria-hidden', 'true');
  }
  function showDetails(target, data, x, y, side, id) {
    if (activeLabel && activeLabel !== target) hideDetails(activeLabel);
    activeLabel = target;
    target.setAttribute('aria-describedby', detail.id);
    detail.dataset.side = side;
    detail.dataset.skillId = String(id);
    place(detail, x, y, 150);
    const heading = title => {
      const label = document.createElement('strong');
      label.textContent = title;
      return label;
    };
    const list = document.createElement('dl');
    for (const [name, value] of data.requirements) {
      const term = document.createElement('dt');
      term.textContent = `${name} :`;
      const description = document.createElement('dd');
      description.textContent = value;
      list.append(term, description);
    }
    const effect = document.createElement('div');
    effect.className = 'quest-battle-skill-effect';
    effect.append(heading('[效果]'), data.effect);
    detail.replaceChildren(heading('[條件]'), list, effect);
    detail.setAttribute('aria-hidden', 'false');
  }
  function addRow(side, index) {
    const own = side === 'player';
    const { strip, left, top, step } = strips[side];
    const x = step * (own ? index : 3 - index);
    const slot = { ...skills.base, x: x + skills.base.x };
    const base = sprite(strip, slot);
    // The original frame contains four numbered blank skill slots for each side.
    // Draw an individual crop only for a vacant slot in the landscape layout.
    const empty = sprite(strip, { ...slot, file: 'quest-battle-base-frame.png' });
    empty.className = 'quest-battle-skill-empty';
    empty.dataset.skillSide = side;
    empty.dataset.skillIndex = String(index);
    const cropX = side === 'player' ? 168 + index * 148 : 444 - index * 148;
    empty.style.objectPosition = `-${cropX}px -${side === 'player' ? 440 : 32}px`;
    const phase = new Image();
    phase.alt = '';
    base.dataset.skillSide = side;
    phase.dataset.skillSide = side;
    const name = document.createElement('span');
    name.className = 'quest-battle-skill-name';
    name.dataset.side = side;
    name.dataset.featIndex = String(index);
    const label = skills.labelOffset;
    const labelX = left + x + label.x;
    const labelY = top + label.y;
    place(name, slot.x, slot.y, slot.width, slot.height);
    name.style.paddingInline = `${label.x}px ${slot.width - label.x - label.width}px`;
    name.style.lineHeight = `${slot.height}px`;
    const row = { base, empty, phase, name, slot };
    const show = () => {
      if (row.caption) showDetails(name, row.caption, labelX - (own ? 12 : 5),
        labelY + (own ? 0 : 26), side, row.definition.id);
    };
    name.addEventListener('pointerenter', show);
    name.addEventListener('pointerleave', () => {
      if (!name.matches(':focus-visible')) hideDetails(name);
    });
    name.addEventListener('focus', () => {
      if (name.matches(':focus-visible')) show();
    });
    name.addEventListener('blur', () => {
      if (!name.matches(':hover')) hideDetails(name);
    });
    strip.append(phase, name);
    return row;
  }

  function requestDefinition(featId) {
    if (requests.has(featId) || signal?.aborted) return;
    requests.set(featId, 'loading');
    const deadline = AbortSignal.timeout(5000);
    void fetch(`/api/quest-feat-catalog?ids=${featId}`, {
      redirect: 'error', signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    }).then(async response => {
      if (!response.ok) return;
      const { feats } = await response.json();
      const definition = feats?.find(item => item.id === featId && Number.isInteger(item.featNo));
      if (definition && !signal?.aborted) byId.set(featId, definition);
    }).catch(() => {}).finally(() => {
      requests.set(featId, 'unavailable');
      if (!signal?.aborted) paint();
    });
  }

  function paint() {
    for (const side of ['player', 'opponent']) {
      const current = roster?.[side];
      const index = current?.activeIndex ?? 0;
      const actor = current?.cards?.find(card => card.index === index);
      const replacementActor = replacementRoster?.[side]?.cards?.find(card => card.index === index && card.cardId === actor?.cardId);
      const fallback = defaults[side];
      const card = current ? definitions?.get(actor?.cardId) ?? (actor?.cardId === fallback?.id ? fallback : null) : fallback;
      const count = Math.min(4, card?.skills?.length ?? 0);
      for (let slot = 0; slot < 4; slot += 1) {
        const row = rows[side][slot] ??= addRow(side, slot);
        const baseSkill = slot < count ? card.skills[slot] : undefined;
        const replacement = baseSkill && replacementActor?.featReplacements?.[slot];
        const featId = replacement?.featId ?? baseSkill?.id;
        const original = replacement ? byId.get(featId) : baseSkill;
        const matches = !replacement || original?.featNo === replacement.featNo;
        const definition = matches ? original : undefined;
        if (replacement && !definition && !Number.isInteger(original?.featNo)) requestDefinition(featId);
        const marker = definition && skills.types[definition.kind];
        const key = `${index}:${card?.id}:${replacement?.featId}:${replacement?.featNo}`;
        if (row.key !== key || row.definition !== definition) {
          hideDetails(row.name);
          row.key = key;
          row.definition = definition;
          // Only a new rendered skill refreshes the source caption cache. SC120 changes the canonical card separately.
          const cardCondition = definition && definition.id === baseSkill.id
            ? rewrittenCardCondition(actor?.featConditions?.[slot]) : undefined;
          row.caption = formatBattleSkill(definition, cardCondition);
          row.name.textContent = definition?.name ?? '';
          if (definition) row.name.dataset.skillKind = definition.kind;
          else delete row.name.dataset.skillKind;
          if (row.caption) row.name.tabIndex = 0;
          else row.name.removeAttribute('tabindex');
          if (marker) {
            row.phase.src = new URL(marker.file, art);
            const height = Math.min(marker.height, row.slot.height);
            const top = Math.max(0, Math.min(marker.y, row.slot.height - height));
            place(row.phase, row.slot.x + marker.x, row.slot.y + top, marker.width, height);
          }
        }
        row.base.hidden = !baseSkill;
        if (row.empty) row.empty.hidden = Boolean(baseSkill);
        row.phase.hidden = !marker;
        row.name.hidden = !marker;
        row.name.dataset.rosterIndex = String(index);
        row.name.dataset.definitionState = definition ? 'ready' : requests.get(featId) ?? 'unavailable';
        if (Number.isInteger(featId)) row.name.dataset.skillId = String(featId);
        else delete row.name.dataset.skillId;
        row.name.dataset.ready = String(side === 'player' && Boolean(definition) && ready.has(featId));
      }
    }
  }
  paint();
  // FeatInfo.featOnHandler / featOffHandler / allFeatOffHandler change the names straight from their own queued
  // command, so names that change together still light or go out one command slot apart.
  let target;
  let logSeen = null;
  const pendingLog = [];
  let drainTimer = null;
  const drain = () => {
    while (pendingLog.length) {
      const delay = pendingLog[0].command ? pacer?.delay(undefined, pendingLog[0].order) ?? 0 : 0;
      if (delay > 0) {
        drainTimer ??= setTimeout(() => { drainTimer = null; if (!signal?.aborted) drain(); }, delay);
        return;
      }
      const { kind, featId, command, order } = pendingLog.shift();
      if (kind === 'on') ready.add(featId);
      else if (kind === 'off') ready.delete(featId);
      else ready.clear();
      if (command) pacer?.mark(undefined, undefined, order);
      paint();
    }
    ready = new Set(target?.readyIds);
    paint();
  };
  return { update(feats, parties, presentedReplacements = parties) {
    target = feats;
    roster = parties;
    replacementRoster = presentedReplacements;
    const log = feats?.readyLog ?? [];
    if (logSeen === null) {
      logSeen = log.at(-1)?.sequence ?? 0;
      ready = new Set(feats?.readyIds);
      paint();
      return;
    }
    for (const entry of log) {
      if (entry.sequence <= logSeen) continue;
      logSeen = entry.sequence;
      pendingLog.push(entry);
      if (entry.command) pacer?.register?.(entry.order);
    }
    if (drainTimer) { paint(); return; }
    drain();
  } };
}

// FeatInfo.plFeatChangeHandler / foeFeatChangeHandler swap one skill name per queued SC109, and
// CharaCardFrame.updateFeatCondition rewrites a card back per queued SC120, straight from the command. So each change
// (also a slot changed twice) is applied in its place in the battle's command order.
const COMMAND_STEP_FIELDS = ['featReplacements', 'featConditionSteps'];

function commandSteps(from, to) {
  const changes = [];
  for (const side of ['player', 'opponent']) {
    for (const card of to?.[side]?.cards ?? []) {
      const previousCard = from?.[side]?.cards?.find(item => item.index === card.index);
      for (const field of COMMAND_STEP_FIELDS) {
        const before = previousCard?.[field];
        for (const [slot, value] of Object.entries(card[field] ?? {})) {
          const known = before?.[slot];
          const chain = [];
          // A copied roster loses identity, so the order also stops the walk at the known change.
          for (let item = value; item && item !== known; item = item.previous) {
            if (known && !(item.commandOrder > known.commandOrder)) break;
            chain.push(item);
          }
          chain.reverse();
          chain.forEach((item, step) => changes.push({
            side, index: card.index, field, slot, value: item, from: step ? chain[step - 1] : known,
          }));
        }
      }
    }
  }
  const order = change => change.value.commandOrder ?? Infinity;
  return changes.sort((left, right) => order(left) - order(right));
}

function withCommandStep(card, { field, slot, value }) {
  const next = { ...card, [field]: { ...card[field] } };
  if (value) next[field][slot] = value;
  else delete next[field][slot];
  if (field === 'featConditionSteps') {
    next.featConditions = { ...card.featConditions };
    if (value) next.featConditions[slot] = value.condition;
    else delete next.featConditions[slot];
  }
  return next;
}

function createSkillPresentation(skills, { pacer, signal, onStep } = {}) {
  const queued = [];
  let feats;
  let roster;
  let presented = null;
  const pending = [];
  let timer = null;
  // The first change still waiting for each slot: the slot keeps the value it had before it.
  const holds = () => {
    const held = new Map();
    for (const change of pending) {
      const key = `${change.side}:${change.index}:${change.field}:${change.slot}`;
      if (!held.has(key)) held.set(key, change);
    }
    return [...held.values()];
  };
  const hold = (side, row) => {
    let card = row;
    for (const change of holds()) {
      if (change.side === side && change.index === card?.index) card = withCommandStep(card, { ...change, value: change.from });
    }
    return card;
  };
  const shown = () => presented && Object.fromEntries(Object.entries(presented).map(([side, party]) =>
    [side, party?.cards ? { ...party, cards: party.cards.map(card => hold(side, card)) } : party]));
  const paint = () => {
    skills?.update(feats, roster, shown());
    onStep?.();
  };
  const progress = { turn: 0, stage: 0 };
  const due = ({ released, value: { turn, stage } }) => released || !Number.isInteger(turn)
    || !Number.isFinite(stage) || buffEventDue({ turn, stage }, progress);
  const drain = () => {
    while (pending.length && due(pending[0])) {
      const delay = pacer?.delay(undefined, pending[0].value.commandOrder) ?? 0;
      if (delay > 0) {
        timer ??= setTimeout(() => { timer = null; if (!signal?.aborted) drain(); }, delay);
        return;
      }
      const { value } = pending.shift();
      pacer?.mark(undefined, undefined, value.commandOrder);
      paint();
    }
  };
  // An exchange's own queue releases its changes where it reaches them.
  function present(next, released = false) {
    const changes = commandSteps(presented, next).map(change => ({ ...change, released }));
    for (const change of changes) if (!released) pacer?.register?.(change.value.commandOrder);
    pending.push(...changes);
    presented = next;
    paint();
    if (!timer) drain();
  }
  return {
    observe(next, exchange) {
      const { roster: nextRoster } = next;
      const changed = ['player', 'opponent'].some(side => nextRoster?.[side]?.cards?.some(card =>
        COMMAND_STEP_FIELDS.some(field => card[field] !== roster?.[side]?.cards?.[card.index]?.[field])));
      ({ feats, roster } = next);
      if (changed) {
        const after = exchange?.cards ? exchange.key : queued.at(-1)?.after;
        if (after) queued.push({ after, roster });
        else { present(roster); return; }
      }
      paint();
    },
    /** A roster row as the queue has presented it: card backs keep a condition until its command slot. */
    held(side, row) {
      const waiting = queued.length ? null : row;
      if (!row) return row;
      // A change still behind an exchange keeps the presented value, as on the skill names.
      const base = waiting ?? presented?.[side]?.cards?.find(card => card.index === row.index && card.cardId === row.cardId);
      if (!base) return row;
      const card = hold(side, base);
      return card.featConditions === row.featConditions ? row
        : { ...row, featConditions: card.featConditions, featConditionSteps: card.featConditionSteps };
    },
    /** The scene has presented this point of the turn, as statuses wait for it. */
    reach(turn, stage) {
      if (turn < progress.turn || (turn === progress.turn && stage <= progress.stage)) return;
      Object.assign(progress, { turn, stage });
      if (!timer) drain();
    },
    waiting(after) { return queued[0]?.after === after; },
    release(after) {
      while (queued[0]?.after === after) present(queued.shift().roster, true);
    },
  };
}

function showMoveCutIns(battle, manifest, actors, signal, onlySide, stands, transformed = {}) {
  const cutIn = layer(battle, 'quest-battle-cut-ins', 17, onlySide ? undefined : 'quest-battle-cut-ins');
  const poses = [];
  for (const [id, foe] of [[actors.player.cardId, false], [actors.opponent.cardId, true]]) {
    if (onlySide && onlySide !== (foe ? 'opponent' : 'player')) continue;
    // DropTable.currentFace: a transformed character's face is "<standImage>ch_f".
    const source = manifest?.cutIns?.[transformed[foe ? 'opponent' : 'player']]
      ?? manifest?.cutIns?.[id] ?? manifest?.cutIns?.[stands?.[id]?.sourceCardId];
    if (!source?.image) continue;
    const actor = sprite(cutIn, source.image);
    actor.dataset.side = foe ? 'opponent' : 'player';
    actor.dataset.cardId = String(id);
    if (foe) actor.style.transform = 'scaleX(-1)';
    const { image, pivot, framesPerSecond } = source;
    async function play(frames) {
      if (!frames?.length) return;
      const start = performance.now();
      for (const [i, offset] of (reduced() ? [frames.at(-1)] : frames).entries()) {
        if (signal.aborted) return;
        if (i) await waitStageFrames(i * BATTLE_FPS / framesPerSecond, signal, start);
        if (signal.aborted) return;
        actor.hidden = !offset;
        if (!offset) continue;
        const x = pivot[0] + offset.x + image.x;
        const y = pivot[1] + offset.y + image.y;
        place(actor, foe ? 760 - x - image.width : x, y);
      }
    }
    const entered = play(source.enter);
    poses.push({ side: actor.dataset.side, exit: async () => { await entered; await play(source.exit); releaseBattleLayer(actor); } });
  }
  // With a side, only that face leaves (DropTable's transform handlers call outFace on the one that changes).
  return async (side) => {
    const leaving = poses.filter(pose => !side || pose.side === side);
    for (const pose of leaving) poses.splice(poses.indexOf(pose), 1);
    await Promise.all(leaving.map(({ exit }) => exit()));
    if (!side) cutIn.remove();
  };
}

function revealMoveCards(hands, result, signal, {
  holdEmptyOpponent = false, sides = 'both', openPlayer = false, watchTable = false, refresh = false, cardValues = [],
} = {}) {
  // FoeHand.openCardsHandler: an opened card takes the values Duel keeps for a rewritten card.
  const rewritten = new Map(cardValues.map(({ id, ...values }) => [id, values]));
  const rows = [
    [hands.playerTable, result.playerCards, watchTable && result.playerLocked, false],
    [hands.opponentTable, result.opponentCards, result.opponentLocked, true],
  ].filter(([, , , foe]) => sides === 'both' || sides === (foe ? 'opponent' : 'player'));
  const definitions = actionCards(rows.flatMap(([, cards, locked]) => locked ? [] : cards.map(card => card.id)), signal);
  // A spectator's AudienceHand opens its table with the same OpenTableCardsThread as FoeHand, before the foe's.
  const reveal = async ([parent, cards, locked, foe]) => {
    const side = !refresh && (foe || openPlayer);
    const backs = refresh ? [] : foe ? Array.from(parent.children).filter(node => node.classList.contains('quest-battle-dealt-back'))
      : side ? cards.map(() => {
        const back = document.createElement('canvas');
        back.className = 'quest-battle-card-full-back';
        void renderActionCard(back, null, { back: true, large: true });
        return back;
      })
        : [];
    parent.replaceChildren();
    parent.dataset.count = String(cards.length);
    parent.dataset.locked = String(foe ? result.opponentLocked : result.playerLocked);
    if (foe) parent.setAttribute('aria-label', `對手${locked ? '封鎖' : '亮出'} ${cards.length} 張牌`);
    const nodes = cards.map(({ id, up }, index) => {
      const card = document.createElement(foe ? 'div' : 'li');
      card.className = 'quest-battle-hand-card quest-battle-reveal-card';
      if (!locked) {
        card.dataset.cardId = String(id);
        card.dataset.up = String(up);
      }
      card.dataset.locked = String(locked);
      const { x, y, scale } = foe
        ? questOpponentTableCardPosition(index, cards.length)
        : questPlayerTableCardPosition(index, cards.length);
      place(card, x, y);
      card.style.scale = String(scale);
      parent.append(card);
      const back = backs[index];
      if (back) {
        const dx = foe ? Number.parseFloat(back.style.left) - x : 0;
        const dy = foe ? Number.parseFloat(back.style.top) - y : 0;
        const fromScale = foe ? Number.parseFloat(back.style.scale) || 1 : scale;
        back.classList.remove('quest-battle-dealt-back');
        back.removeAttribute('style');
        card.append(back);
        if (dx || dy || fromScale !== scale) {
          void animate(card, [
            { translate: `${dx}px ${dy}px`, scale: String(fromScale) },
            { translate: '0 0', scale: String(scale) },
          ], 200 / 1.7, signal);
        }
      }
      return card;
    });
    const known = await definitions;
    for (const [i, card] of nodes.entries()) {
      if (signal.aborted) return;
      const { id, up } = cards[i];
      const canvas = document.createElement('canvas');
      const printed = known.get(id);
      const values = locked ? undefined : rewritten.get(id);
      if (values) card.dataset.rewritten = 'true';
      const definition = withCardValues(printed, values);
      // ActionCardClip.flip: a locked card shows the large lock only after setLarge, which the player's own hand and a
      // spectator's AudienceHand call; FoeHand.openCardsHandler leaves the opponent's at the small one.
      const large = locked && (!foe || openPlayer);
      if (large) canvas.className = 'quest-battle-card-full-back';
      const painted = await renderActionCard(canvas, definition, { signal, reversed: !up, back: locked, large, locked });
      if (signal.aborted) return;
      if (side) {
        // OpenTableCardsThread raises each card above the still-covered cards in this row.
        card.style.zIndex = '1';
        playQuestBattleEffect(locked ? 'reveal-locked' : 'reveal', signal);
      }
      // ActionCardFrame stops directly on the prepared side. OpenTableCardsThread then waits for the next card.
      if (painted) {
        card.replaceChildren(canvas);
        if (values) rememberPrintedCardFace(card, canvas, printed, { signal, reversed: !up });
        // ActionCardClip.valueOn picks the ribbon from the face on top, or the event movie's own (valueMarkKey).
        const face = !locked ? (up ? definition?.upper : definition?.lower) : null;
        if (face) card.dataset.faceType = String(face.type);
        if (!locked && definition?.image) card.dataset.eventImage = definition.image;
        parent.dispatchEvent(new Event('quest-cards-revealed'));
      } else if (!locked) card.textContent = `#${id}`;
      if (side && !reduced()) await wait(100, signal);
    }
    if (side && (nodes.length || watchTable || (foe && holdEmptyOpponent)) && !reduced()) await wait(300, signal);
  };
  if (!openPlayer) return Promise.all(rows.map(reveal));
  return rows.reduce((previous, row) => previous.then(() => signal.aborted ? undefined : reveal(row)), Promise.resolve());
}

function opponentRevealKey({ opponentLocked, opponentBackCount = 0, opponentCards }) {
  return JSON.stringify([opponentLocked, opponentBackCount, opponentCards.map(({ id, up }) => [id, up])]);
}

function retainsOpponentReveal(table, reveal, count) {
  if (!reveal || table.children.length !== count || reveal.opponentCards.length !== count ||
      table.dataset.locked !== String(reveal.opponentLocked)) return false;
  return reveal.opponentCards.every(({ id, up }, index) => {
    const card = table.children[index];
    return card.classList.contains('quest-battle-reveal-card') && (reveal.opponentLocked
      ? card.dataset.locked === 'true'
      : card.dataset.cardId === String(id) && card.dataset.up === String(up));
  });
}

function bonusEntrance() {
  // BetweenAS3 Bounce.easeIn, sampled for the source's 100ms move from x=-140 to x=10.
  return Array.from({ length: 31 }, (_, tick) => {
    const t = 1 - tick / 30;
    const [turn, offset] = t < 1 / 2.75 ? [0, 0] : t < 2 / 2.75 ? [1.5, .75]
      : t < 2.5 / 2.75 ? [2.25, .9375] : [2.625, .984375];
    const bounce = 7.5625 * (t - turn / 2.75) ** 2 + offset;
    return { translate: `${-150 * bounce}px 0` };
  });
}

function createGameBonusPlayback(parent, meter, {
  firstAttack, feat, featFrames, knockout, knockoutFrames, survivorFrames, initial,
}, signal, restoredBonuses = []) {
  let count = restoredBonuses.reduce((total, { value }) => total + Math.max(0, value), initial);
  meter.value = `Bonus ${count}`;
  // DuelBonusMessImage: one clip per bonus type, with num_w stopped on the bonus value.
  const notices = new Map([['1:1', { artwork: firstAttack, id: 'quest-battle-initial-damage', label: '首次傷害獎勵' }]]);
  for (const [type, frames, id, label] of [
    [2, knockoutFrames ?? { 3: knockout }, 'quest-battle-knockout-bonus', '一擊擊倒獎勵'],
    [3, survivorFrames ?? {}, 'quest-battle-survivor-bonus', '生還獎勵'],
    [4, featFrames ?? { 1: feat }, 'quest-battle-feat-bonus', '技能獎勵'],
  ]) {
    for (const [value, artwork] of Object.entries(frames)) notices.set(`${type}:${value}`, { artwork, id, label });
  }
  const images = new Map();
  const load = ({ file, x, y, width, height }) => {
    if (!images.has(file)) {
      const image = new Image(width, height);
      image.src = new URL(file, art);
      image.alt = '';
      place(image, x, y, width, height);
      images.set(file, { image, ready: image.decode().then(() => true, () => false) });
    }
    return images.get(file);
  };
  // The usual three are ready before their first use; the rarer values load when they are earned.
  for (const key of ['1:1', '2:3', '4:1']) if (notices.get(key)?.artwork) load(notices.get(key).artwork);

  return async ({ type, value }) => {
    // DuelBonusNum adds every bonus; DuelBonusMessImage only has clips for types 1 to 4.
    if (!Number.isSafeInteger(value) || value < 1 || signal.aborted) return;
    const source = notices.get(`${type}:${type === 1 ? value : Math.min(value, 15)}`);
    const loaded = source?.artwork && !reduced() ? load(source.artwork) : null;
    if (await loaded?.ready && !signal.aborted) {
      const { artwork, id, label } = source;
      const { image } = loaded;
      const notice = layer(parent, id, 0, id);
      notice.classList.add('quest-battle-fate-notice');
      place(notice, 10, 174, artwork.width, artwork.height);
      notice.setAttribute('role', 'img');
      notice.setAttribute('aria-label', label);
      notice.append(image);
      const glow = 'drop-shadow(0 0 3px white)';
      try {
        notice.dataset.state = 'entering';
        await animate(notice, bonusEntrance(), 100, signal, 0, 'linear');
        await animate(notice, [{ filter: 'drop-shadow(0 0 1.8px red)' }, { filter: glow }], 200, signal, 0, 'linear');
        if (signal.aborted) return;
        notice.style.filter = glow;
        notice.dataset.state = 'shown';
        await wait(1000, signal);
        await animate(notice, [{ filter: glow }, { filter: 'drop-shadow(0 0 0 transparent)' }], 100, signal, 0, 'linear');
        notice.style.filter = '';
        if (signal.aborted) return;
        notice.dataset.state = 'leaving';
        await animate(notice, [{ translate: '0 0' }, { translate: '-150px 0' }], 100, signal, 0, quadIn);
      } finally {
        notice.remove();
      }
    }
    if (signal.aborted) return;
    count += value;
    meter.value = `Bonus ${count}`;
  };
}

async function showMoveArrows(battle, assets, result, signal) {
  const from = assets?.arrows;
  if (!from || reduced() || signal.aborted || !(result.playerPower || result.opponentPower)) return;
  const { playerX, foeX, y, step, staggerMs, showMs, glowTailMs = 100, holdMs, hideMs, cancelTargetX } = assets.arrowLayout;
  const entranceMs = showMs + glowTailMs;
  const holdTime = Math.trunc(holdMs / SPEED); // Flash SleepThread passes this delay to Thread.sleep(uint).
  const graphics = layer(battle, 'quest-battle-move-arrows', 31, 'quest-battle-move-arrows');
  const pairs = [];
  try {
    for (const [power, x, dx] of [[result.playerPower, playerX, step], [-result.opponentPower, foeX, -step]]) {
      const source = power > 0 ? from.left : from.right;
      if (!source) continue;
      const side = [];
      for (let i = 0; i < Math.abs(power); i += 1) {
        const image = sprite(graphics, { ...source, x: x + i * dx + source.x - source.width / 2, y: y + source.y });
        side.push(image);
        // MoveArrow's GlowFilter grows from its default red to pale yellow, then contracts at full opacity.
        // CSS drop-shadow approximates the Flash blur. The reveal timing uses the original linear tween.
        void animate(image, [
          { opacity: 0, filter: 'drop-shadow(0 0 1.8px red)' },
          { offset: showMs / entranceMs, opacity: 1, filter: 'drop-shadow(0 0 3px #ffff99)' },
          { opacity: 1, filter: 'drop-shadow(0 0 0 transparent)' },
        ], entranceMs, signal, i * staggerMs, 'linear');
      }
      pairs.push(side);
    }
    if (!graphics.childElementCount) return;
    // The Flash entrance threads play while the first hold runs.
    await wait(holdTime, signal);
    if (signal.aborted) return;
    if (result.playerPower * result.opponentPower < 0 && pairs.length === 2) {
      const pairsToCancel = Math.min(...pairs.map(side => side.length));
      const canceled = pairs.flatMap(side => side.slice(-pairsToCancel).reverse());
      await Promise.all(canceled.map(async (arrow, i) => {
        const dx = cancelTargetX - (Number.parseFloat(arrow.style.left) + arrow.width / 2);
        // A heavily staggered arrow can still be fading in when the cancellation group takes its starting values.
        const opacity = Number(getComputedStyle(arrow).opacity);
        await animate(arrow, [{ opacity }, { opacity: 0, translate: `${dx}px 0` }],
          hideMs, signal, i % pairsToCancel * staggerMs, 'linear');
        arrow.remove();
      }));
      await wait(holdTime, signal);
    }
    if (signal.aborted) return;
    const remaining = Array.from(graphics.children);
    if (remaining.length) {
      await Promise.all(remaining.map(arrow => animate(arrow,
        [{ opacity: Number(getComputedStyle(arrow).opacity) }, { opacity: 0 }], hideMs, signal, 0, 'linear')));
    } else {
      await wait(hideMs, signal);
    }
  } finally {
    graphics.remove();
  }
}

function mountQuestBattlePause(battle, scene, { signal, onConfirm, onAbandon, onBattleSound }) {
  const control = battle.querySelector('#battle-topbar > .quest-battle-pause-button');
  if (!control) return;

  const dialog = document.createElement('dialog');
  dialog.id = 'quest-battle-pause-dialog';
  dialog.className = 'message-dialog';
  dialog.setAttribute('aria-labelledby', 'quest-battle-pause-title');
  dialog.innerHTML = `
    <h2 id="quest-battle-pause-title">戰鬥已暫停</h2>
    <div class="message-dialog-body">
      <span class="message-dialog-flourishes" aria-hidden="true"></span>
      <p role="status">點選下方按鈕繼續戰鬥。</p>
      <div class="message-dialog-actions">
        <button type="button" value="resume">繼續戰鬥</button>
        <button type="button" value="no" hidden>放棄任務</button>
      </div>
    </div>`;
  battle.closest('#stage').append(dialog);
  signal.addEventListener('abort', () => dialog.remove(), { once: true });
  const message = dialog.querySelector('p');
  const resume = dialog.querySelector('[value="resume"]');
  const abandon = dialog.querySelector('[value="no"]');
  abandon.hidden = !scene.abandonBattle || !onConfirm || !onAbandon;
  let pending = false;

  function update(snapshot) {
    if (signal.aborted) return;
    const state = snapshot.adventure?.battle;
    const clock = scene.battleClock;
    const active = state && !state.outcome;
    const paused = active && clock?.paused;
    resume.disabled = abandon.disabled = pending || Boolean(snapshot.operation || state?.operation);
    control.hidden = !active;
    control.disabled = resume.disabled || !clock?.phase || Boolean(paused);
    if (paused && !dialog.open) openDialog(dialog);
    if (!paused && dialog.open) dialog.close();
  }

  async function change(paused) {
    if (pending || signal.aborted) return;
    pending = true;
    message.textContent = '點選下方按鈕繼續戰鬥。';
    update(scene.snapshot);
    try {
      await (paused ? scene.pauseBattle({ signal }) : scene.resumeBattle({ signal }));
    } catch {
      if (signal.aborted) return;
      if (paused) control.title = '暫停失敗，請再試一次';
      else message.textContent = '未能繼續戰鬥，請再試一次。';
    } finally {
      pending = false;
      update(scene.snapshot);
      if (!paused && !dialog.open && !signal.aborted) focusForKeyboard(control);
    }
  }

  dialog.addEventListener('cancel', event => event.preventDefault(), { signal });
  control.addEventListener('click', () => void change(true), { signal });
  resume.addEventListener('click', () => void change(false), { signal });
  abandon.addEventListener('click', async () => {
    if (pending || !scene.battleClock?.paused) return;
    onBattleSound?.('confirm');
    const confirmed = await onConfirm('quest-battle-abandon',
      '確定要放棄整個任務嗎？任務進度將清除，已消耗的道具和 AP 不會退還。', abandon);
    if (!confirmed || signal.aborted || pending || !scene.battleClock?.paused) return;
    pending = true;
    message.textContent = '正在放棄任務…';
    update(scene.snapshot);
    try {
      await scene.abandonBattle({ signal });
      if (!signal.aborted) onAbandon();
    } catch {
      if (!signal.aborted) message.textContent = '未能確認是否已放棄任務。';
    } finally {
      pending = false;
      update(scene.snapshot);
    }
  }, { signal });
  scene.subscribe(update, { signal });
  update(scene.snapshot);
}

async function renderBattleHud(battle, sourceAvatar, {
  assets, encounter, scene, matchPlay, readMatchReward, readRewardLevel, definitions, stands, signal, isCurrent, loadCards, onBattleFinish, onBattleSound, onAlert, mapIndex,
  returnToMap, initialStage, passiveArt, readNextGrowth, subscribeNextGrowth, matchOpponentBar, watch, raidBoss, opening, resultSignal = signal, releaseHud,
}) {
  const readBattle = () => matchPlay ? matchPlay.snapshot : scene?.snapshot.adventure?.battle;
  const initial = encounter.restored ? readBattle() : null;
  // Once the result takes over, later snapshots must only update the rewards.
  let chromeLeft = false;
  let latest;
  let duelResult;
  let recordedSettlement = false;
  let resultStatus;
  let matchReward;
  const currentReward = () => matchPlay ? matchReward?.snapshot : latest.reward;
  const canLeaveResult = () => matchPlay ? currentReward()?.phase === 'claimed' : latest.outcome?.canReturn === true;

  // A restored Quest journal can already contain the result. Skip the hand, character
  // canvases and layout switch to gameplay, but keep listening for reward updates.
  if (scene && initial?.outcome?.duel) {
    latest = initial;
    chromeLeft = true;
    battle.dataset.intro = 'complete';
    battle.dataset.phase = 'terminal';
    matchOpponentBar?.remove();
    onBattleFinish?.();
    releaseHud?.();
    openDuelResult(confirmedBattleActors(initial)?.player.cardId ?? encounter.playerCardIds[0]);
    recordQuestDiagnostic('battle-result-restored');
    return;
  }

  const previouslyInert = battle.inert;
  battle.inert = true;
  const previousLayers = new Set(battle.children);
  const field = battle.querySelector('#quest-map-battle');
  const stagePieces = field.querySelector('.quest-battle-stage-pieces');
  if (raidBoss) mountRaidHud(battle, assets.hud.raid, raidBoss, signal);
  const readClock = scene?.pauseBattle ? () => scene.battleClock : undefined;
  const restoreClock = encounter.restored && encounter.paused && !encounter.manualPause;
  const distance = initial?.visibleDistance ?? encounter.duel.distance;
  const restoredMoveTurn = initial?.result ? (initial.ready?.turn ?? initial.turn) : null;
  const restoredFieldOrder = initial?.standFormEvents?.at(-1)?.order ?? 0;
  const restoreHand = initial?.draw?.status === 'complete' && !initial.characterChange;
  const restoredFieldThrough = Math.max(restoredFieldOrder, initial?.trapEvents?.at(-1)?.order ?? 0);
  const restoredHpSequence = restoreHand ? initial.hitPointEvents?.at(-1)?.sequence ?? 0 : 0;
  const restoredBonusSequence = restoreHand ? initial.bonusEvents?.at(-1)?.sequence ?? 0 : 0;
  const restoredFeatSequence = restoreHand ? initial.feats?.used.at(-1)?.sequence ?? 0 : 0;
  // Only the first draw of a restored scene is replayed without the deal presentation.
  let restatingDraw = Boolean(initial && !initial.outcome && !restoreHand);
  const restatement = restatingDraw && initial.draw?.status === 'complete' ? Promise.withResolvers() : null;
  let resumeRequest;
  function resumeRestoredClock() {
    if (!restoreClock || signal.aborted) return;
    resumeRequest ??= scene.resumeBattle({ signal }).catch(() => {});
    return resumeRequest;
  }
  // Keep the server clock frozen until the resumed input phase has finished
  // mounting. A phase without a countdown may need a server tick to advance.
  function showRestoredTimer(onRevealed) {
    return () => {
      onRevealed?.();
      if (readClock?.()?.pauseKind === 'background') void resumeRestoredClock();
    };
  }
  const { hud } = assets;
  const standees = layer(stagePieces, 'quest-battle-standees', 2);
  const distanceArt = hud.movePresentation?.distance;
  drawStands(standees, stands, encounter, { distanceArt, distance });
  void prepareQuestHealEffect();
  // Trap marks and pillars are children of the StandCharaImages, over the stands and under the HUD base.
  const traps = createQuestBattleTraps(layer(stagePieces, 'quest-battle-traps', 3), signal);
  const base = layer(battle, 'quest-battle-base', 4);
  for (const common of assets.common) sprite(base, common);
  const handPlate = layer(battle, 'quest-battle-hand-plate', 7);
  sprite(handPlate, hud.hand?.base);
  // EmptyCardBase: one empty slot per card the hand may hold; fluid2 lays them in the hand dock where the cards go.
  const handSlots = [];
  let handSlotRun = 0;
  // A slot picture's box: where the dock lays a card (battle-layout/layout.js, for the larger of the slots and the
  // cards held), at the cards' scale.
  const slotBox = (art, index, count = handSlots.length) => {
    const { x, y, scale } = battleHandPosition(index, Math.max(count, index + 1, questHandCount()));
    return { ...art, x: x + art.x * scale, y: y + art.y * scale, width: art.width * scale, height: art.height * scale };
  };
  const layoutHandSlots = () => {
    handSlots.forEach((image, index) => {
      const { x, y, width, height } = slotBox(hud.hand.slot, index);
      place(image, x, y, width, height);
    });
  };
  function playHandSlotAdd(index) {
    const image = handSlots[index];
    if (!image || reduced()) return;
    const at = art => slotBox(art, index);
    const glow = sprite(handPlate, hud.hand.slotGlow && at(hud.hand.slotGlow));
    if (glow) handPlate.insertBefore(glow, image);
    const white = sprite(handPlate, at(hud.hand.slot));
    white.style.filter = 'brightness(0) invert(1)';
    const frame = 1000 / stageFpsAt();
    // cardempty.swf "add": the outline's color transform over frames 2 to 15; the glow leaves at frame 12.
    // The timeline runs at the stage rate (24 × SPEED in a battle).
    const multipliers = [0, 9, 20, 32, 47, 63, 81, 100, 122, 145, 170, 197, 226, 256];
    void wait(10 * frame, signal).then(() => glow?.remove());
    void animate(white, multipliers.map(value => ({ opacity: 1 - value / 256 })), multipliers.length * frame, signal, 0, 'linear')
      .then(() => white.remove());
  }
  function addHandSlot() {
    const slot = hud.hand.slot;
    const index = handSlots.length;
    handSlots.push(sprite(handPlate, slotBox(slot, index, index + 1)));
    // EmptyCardBaseImage.init plays "add" as soon as the slot exists.
    playHandSlotAdd(index);
    return index;
  }
  // EmptyCardBase.refillPhaseHandler: the slots follow Entrant.cardsMax at the refill; each new one flashes again
  // after 500 ms more, and the surplus ones are simply removed.
  function syncHandSlots(max = 5) {
    if (!hud.hand?.slot || !Number.isInteger(max)) return;
    const run = ++handSlotRun;
    const previousCount = handPlate.dataset.slots;
    handPlate.dataset.slots = String(Math.max(0, max));
    while (handSlots.length > Math.max(max, 0)) handSlots.pop().remove();
    const added = [];
    while (handSlots.length < max) added.push(addHandSlot());
    layoutHandSlots();
    if (previousCount !== handPlate.dataset.slots) {
      queueMicrotask(() => window.dispatchEvent(new Event('fluid2handlayoutchange')));
    }
    if (reduced()) return;
    void added.reduce((previous, index) => previous.then(() => wait(500, signal)).then(() => {
      if (!signal.aborted && run === handSlotRun) playHandSlotAdd(index);
    }), Promise.resolve());
  }
  if (hud.hand?.slot) {
    handPlate.dataset.slots = '5';
    for (let index = 0; index < 5; index += 1) addHandSlot();
    layoutHandSlots();
    window.addEventListener("fluid2handlayoutchange", layoutHandSlots, { signal });
    const unwatch = watchQuestHandCount(layoutHandSlots);
    signal.addEventListener('abort', unwatch, { once: true });
  }
  const avatar = layer(battle, 'quest-battle-avatar-layer', 11);
  if (hud.movePresentation?.avatarBase) sprite(avatar, { ...hud.movePresentation.avatarBase, depth: undefined });
  const audience = matchPlay?.audience === true;
  const avatarClip = audience ? null : cloneAvatar(avatar, sourceAvatar, 590, 473);
  const watchAvatar = audience ? renderWatchAvatar(battle, avatar, hud.movePresentation?.watch, watch ?? {}, signal) : null;
  let battlefield = initialStage;
  const main = layer(battle, 'quest-battle-hud', 14, 'quest-battle-hud');
  const player = encounter.playerCardIds[0];
  const commandPacer = createCommandPacer();
  const skills = renderSkills(battle, hud.skills, definitions.get(player), definitions.get(encounter.opponentCardIds[0]),
    { signal, definitions, pacer: commandPacer });
  let conditionViewsReady = false;
  const skillPresentation = createSkillPresentation(skills, {
    pacer: commandPacer, signal, onStep: () => { if (conditionViewsReady) refreshConditionViews(); },
  });
  const chat = renderChatDecoration(battle, hud.chat, { tabs: Boolean(matchPlay) });
  const gameLog = renderGameLog(battle, hud.chat, commandPacer, signal);
  const chatTabs = renderChatTabs(battle, hud.chat, chat, gameLog, { tabs: Boolean(matchPlay), signal });
  const chatTalk = matchPlay?.chat && !matchPlay.chat.audience ? renderChatTalk(battle, hud.chat?.talk, signal) : null;
  const chatInput = raidBoss?.chat ? renderRaidChatInput(battle, raidBoss.chat, gameLog, signal)
    : matchPlay?.chat ? renderDuelChatInput(battle, matchPlay.chat, gameLog, signal, chatTalk?.flash) : null;
  const health = renderHealth(main, assets, encounter, definitions, signal, side => gameLog?.releaseHitPoint(side));
  const opponentHealth = main.querySelector('#quest-battle-opponent-hp');
  const healthIndicators = [
    ['player', main.querySelector('#quest-battle-player-hp')],
    ['opponent', opponentHealth],
  ];
  const rangeNames = ['short', 'middle', 'long', 'hiding'];
  const rangeLayer = scene?.pauseBattle ? layer(field, 'quest-battle-field-info', 1, 'quest-battle-field-info') : main;
  let range = sprite(rangeLayer, hud.range?.[rangeNames[distance - 1]]);
  range?.classList.add('quest-battle-range');
  if (!reduced()) {
    for (const timeline of Object.values(hud.rangeAnimation ?? {})) {
      for (const pose of timeline.frames.filter(Boolean)) {
        const image = new Image();
        image.src = new URL(pose.file, art);
        void image.decode().catch(() => {}); // A stage tick cannot wait for its image.
      }
    }
  }
  const phaseSprites = layer(main, 'quest-battle-phase', 0);
  const table = layer(main, 'quest-battle-table', 1);
  const controls = layer(main, 'quest-battle-move-controls', 2, 'quest-battle-move-controls');
  controls.hidden = true;
  if (!audience) sprite(controls, hud.done?.plate);
  // DropTable#initButton leaves the done button invisible for a spectator, the draw phase included.
  const drawDone = matchPlay && !audience ? layer(main, 'quest-battle-draw-ok', 2, 'quest-battle-draw-ok') : null;
  if (drawDone) {
    drawDone.hidden = true;
    drawDone.setAttribute('aria-hidden', 'true');
    sprite(drawDone, hud.done?.plate);
    sprite(drawDone, hud.done?.up);
  }
  const combatControls = layer(main, 'quest-battle-combat-controls', 2, 'quest-battle-combat-controls');
  combatControls.hidden = true;
  if (!audience) sprite(combatControls, hud.done?.plate);
  const turn = output(main, 'quest-battle-turn', 'sr-only', 0, 0);
  turn.setAttribute('aria-label', '回合');
  let bonusLayer;
  let playBonus;
  if (hud.bonus) {
    const { x, y, width, height, color, fontSize, letterSpacing } = hud.bonus;
    if (matchPlay) bonusLayer = layer(battle, 'quest-battle-bonus-notice', 25);
    const bonus = output(bonusLayer ?? main, 'quest-battle-bonus-meter', 'quest-battle-bonus', x, y, width, height);
    bonus.style.color = color;
    bonus.style.fontSize = `${fontSize}px`;
    bonus.style.letterSpacing = `${letterSpacing}px`;
    if (matchPlay) bonus.style.zIndex = '1';
    // QuestView, GameView and the spectator's GameView all mount BonusMessScene.
    playBonus = createGameBonusPlayback(bonusLayer ?? layer(battle, 'quest-battle-bonus-notice', 25), bonus, hud.bonus, signal,
      restoreHand ? initial.bonusEvents : undefined);
  }
  const deck = mountDeckStock(battle, restoreHand ? initial.restoredStock ?? encounter.duel.deckSize : encounter.duel.deckSize,
    signal, encounter.restored);
  let shownDeckReset;
  const roster = layer(battle, 'quest-battle-roster', 30);
  const status = output(main, 'quest-battle-status', 'sr-only', 178, 24);
  status.setAttribute('role', 'status');
  status.tabIndex = -1;
  const inspections = { player: new Map(), opponent: new Map() };
  // A status line outside an exchange waits for the icon of the status it names (Server.commandPush order).
  const stateLines = [];
  const releaseStateLines = sequence => {
    while (stateLines.length && stateLines[0].sequence <= sequence) stateLines.shift().write();
  };
  let phaseHpTail = null;
  let phaseDamageStarted = restoredHpSequence;
  let phaseDamageFinished = restoredHpSequence;
  const buffs = createQuestBattleBuffs(battle, { layer, place, signal, raidBoss: Boolean(raidBoss), formatRest: raidBoss?.formatRest,
    pacer: commandPacer,
    onApply: releaseStateLines,
    canPresent({ phaseDamageSequence, afterPhaseDamageSequence }) {
      if (signal.aborted || !isCurrent()) return false;
      if (phaseDamageSequence !== undefined) return phaseDamageSequence <= phaseDamageStarted;
      if (afterPhaseDamageSequence !== undefined) return afterPhaseDamageSequence <= phaseDamageFinished;
      return !phaseHpTail;
    },
  });
  // The Flex help tips of the game scenes (BaseScene.updateHelp), found by the owners' boxes because most of the
  // battle's pieces take no pointer events. Topmost owner first.
  // CharaCardClip: the card, its name label (32,10 110×20) and the HP, ATK and DEF labels (18/66/127,214) each own
  // a tip; the HP/ATK/DEF captions printed on the card belong to the card itself.
  const characterCardTip = (x, y, [body, name, hp, ap, dp]) => {
    if (x >= 32 && x < 142 && y >= 10 && y < 30) return name;
    if (y >= 214) {
      if (x >= 18 && x < 48) return hp;
      if (x >= 66 && x < 96) return ap;
      if (x >= 127 && x < 157) return dp;
    }
    return body;
  };
  const statHelp = ['角色的攻擊力。\n影響攻擊骰子的數量。', '角色的防禦力。\n影響防禦骰子的數量。'];
  const gameCardHelp = ['', '角色名稱。', '角色的最大生命值', ...statHelp];
  const rewardCardHelp = ['可以獲得的卡片', '角色名稱。', '人物的最大生命值', ...statHelp];
  const actionHelp = '－－行動卡－－\n人物的行動力。影響到攻擊力跟必殺技。';
  const commandHelp = { done: '決定卡片。', stay: '原地待機。', forward: '前進一格', back: '後退一格', change: '更換角色。' };
  const phaseHelp = key => (key?.startsWith('drw') ? '現在是抽牌階段。\n可將手牌抽滿5張。'
    : key?.startsWith('mov') ? '現在是移動階段態。\n可以使用移動卡。'
      : key?.startsWith('atk') ? '現在攻擊階段。\n可以使用攻擊卡。'
        : key?.startsWith('def') ? '現在是防禦階段。\n可以使用防禦卡。' : '');
  attachFlexComponentToolTips(battle, {
    stage: () => battle.parentElement ?? battle,
    regions: true,
    rules: [
      // ResultScene: the reward cards sit in _cardsContainer (「可以獲得的卡片。」). The full-size character card
      // (getRewardShowThread) owns its own tips (_REWARD_HELP); on a running Flash the half-size cards in the row
      // only show the container's. The quantity label answers only over its text.
      ['.quest-battle-bonus-card', (node, x, y) => {
        if (!['3', '4', '5'].includes(node.dataset.genre) || !['current', 'claimed'].includes(node.dataset.zone)) {
          return '可以獲得的卡片。';
        }
        return characterCardTip(x, y, rewardCardHelp);
      }],
      ['.quest-battle-bonus-quantity', (node, x, y) => {
        if (!node.textContent) return undefined;
        const range = node.ownerDocument.createRange();
        range.selectNodeContents(node);
        const text = viewportRect(range);
        const box = viewportRect(node);
        const scale = box.width / node.offsetWidth || 1;
        const left = (text.left - box.left) / scale;
        const right = (text.right - box.left) / scale;
        return x >= left && x < right && y >= 6 && y < 24 ? '可以獲得的卡片。' : undefined;
      }],
      // The result scene covers the duel stage.
      ['#quest-battle-result', null],
      // A BuffClip owns its own tooltip, over both the card and the drop table.
      ['.quest-battle-buff', null],
      ['.quest-battle-hand-card', node => (node.dataset.eventHelp === undefined ? actionHelp : `－－事件卡－－\n${node.dataset.eventHelp}`)],
      ['.quest-battle-dealt-back', actionHelp],
      ['button[data-move-command], button[data-combat-command]',
        node => commandHelp[node.dataset.moveCommand ?? node.dataset.combatCommand]],
      ['.quest-battle-draw-ok img', commandHelp.done],
      // CharaCardClip in a game: its name and the three values own a tip, the card itself none.
      ['.quest-battle-character-inspect', (node, x, y) => characterCardTip(x, y, gameCardHelp)],
      ['.quest-battle-skill-name', '角色所擁有的必殺技'],
      ['.quest-battle-hp', '角色的生命值。\n變成0時就會死亡。'],
      // The strips span the stage; only their digits are drawn.
      // DropTable gives the player's own total a tip too, but on the Flash stage nothing shows over it.
      ['#quest-battle-player-points > img', null],
      ['#quest-battle-opponent-points > img', '對手在戰鬥時使用的骰子的合計值。'],
      ['.quest-battle-phase > img', () => phaseHelp(phaseSprites.dataset.phaseKey)],
      ['.quest-battle-range', '玩家之間的距離。\n影響各種行動。'],
      ['.quest-battle-chat-log', matchPlay?.chat?.audience ? '觀戰聊天室' : '對戰記錄。'],
      ['.quest-battle-table > :is(img, canvas)', '出行動卡的地方。\n依照卡片的組合來行動。'],
    ],
    enabled: () => getPreferences().toolTip, signal,
  });
  raidBoss?.subscribeBuffLimit(buffs.bossLimit, signal);
  const raidRage = raidBoss && hud.raid?.rage ? createRaidRage(standees, stands, hud.raid.rage, signal) : null;
  let ragePassive = false;
  raidBoss?.subscribeRage?.(characters => raidRage?.on(characters), signal);
  // Duel bonuses play one after another, each where the view sequence had reached when it arrived.
  let bonusTail = Promise.resolve();
  const bonuses = createStagedEvents(event => (bonusTail = bonusTail.then(() => playBonus?.(event))), commandPacer);
  // HP changes outside an exchange play one after another, as HP.as queues them in the view sequence.
  let phaseHpResume = null;
  let showPhaseDamage;
  const shownHp = side => Number(healthIndicators.find(([name]) => name === side)?.[1]?.dataset.hp);
  async function presentPhaseHp({ side, index, kind, value, nonHostile, hp }) {
    if (signal.aborted || !isCurrent() || actors[side]?.index !== index) return;
    const shown = shownHp(side);
    if (!Number.isInteger(shown)) return;
    const next = kind === 'absolute' ? value
      : kind === 'heal' ? Math.max(shown, Number.isInteger(hp) ? hp : shown + value)
        : Math.min(shown, Number.isInteger(hp) ? hp : Math.max(0, shown - value));
    const effectSignal = kind === 'absolute' ? null : standEffectScopes.get(side);
    if (kind === 'damage') {
      showPhaseDamage ??= createQuestDamageEffect(battle, layer(battle, 'quest-battle-phase-damage', 26), {
        art: battleExchangeArt(signal).catch(() => null), sprite, place, animate, wait, playHit: playQuestHitEffect,
      });
      showPhaseDamage({ player: side === 'player', damage: value, nonHostile }, Number(battle.dataset.distance), effectSignal);
      if (value > 0) {
        damageVoice(side, nonHostile, side === 'player' ? next : shownHp('player'), side === 'opponent' ? next : shownHp('opponent'));
      }
    } else if (kind === 'heal' && effectSignal) {
      void playHealVoiced({ side, amount: value, battle, signal: effectSignal }).catch(() => false);
    }
    combatView?.view?.setHp(side, next);
    await updateHp({ [side]: next });
    // HP.as keeps phase damage in the view sequence with the same speed-scaled SleepThread.
    if (kind === 'damage' && value > 0) await wait(Math.trunc(1000 / SPEED), signal);
  }
  const phaseHp = createStagedEvents(event => {
    if (!phaseHpTail && event.kind === 'absolute' && shownHp(event.side) === event.value) return;
    const tail = (phaseHpTail ?? Promise.resolve()).then(() => {
      const shown = presentPhaseHp(event);
      // Flash processes the paired SC75 before draining the HP gauge, number and hold queued by SC43.
      phaseDamageStarted = event.sequence;
      buffs.flush();
      return shown;
    }).catch(() => {}).then(() => {
      phaseDamageFinished = event.sequence;
      if (phaseHpTail === tail) {
        phaseHpTail = null;
        delete battle.dataset.phaseHp;
      }
      buffs.flush();
    });
    phaseHpTail = tail;
    battle.dataset.phaseHp = 'showing';
  });
  // SC94/95 traps and SC113/114 forms show where Flash's view sequence reaches them, not on arrival: a turn's
  // traps and transforms wait for its draw, and the Move phase start, as the phase HP changes and statuses do.
  // A transform holds the later ones until its face has left; with nothing held they apply at once (the fog's
  // distance feeds the Move slide in the same pass).
  let fieldTail = null;
  const runField = ({ trap, event }) => (trap ? traps.sync([event]) : syncStandForms([event]));
  const fieldEvents = createStagedEvents(entry => {
    const held = fieldTail ? fieldTail.then(() => runField(entry)) : runField(entry);
    if (!held) return;
    const tail = fieldTail = Promise.resolve(held).catch(() => {}).then(() => { if (fieldTail === tail) fieldTail = null; });
  }, commandPacer);
  // PassiveInfo changes a tag straight from each queued SC115/116 outside the draw (the draw paces its own).
  const passiveShown = new Set();
  let passiveBase = null;
  const passiveSteps = createStagedEvents(event => {
    passiveShown.add(event.sequence);
    if (latest) updatePassivePresentation();
  }, commandPacer);
  function syncPassiveSteps(log = []) {
    if (passiveBase === null) passiveBase = log.at(-1)?.sequence ?? 0;
    passiveSteps.sync(log.filter(event => event.sequence > passiveBase));
  }
  function heldPassiveBadges(badges) {
    const held = (latest?.passiveLog ?? []).filter(event => passiveBase !== null && event.sequence > passiveBase
      && !passiveShown.has(event.sequence));
    if (!held.length || !badges) return badges;
    const copy = Object.fromEntries(['player', 'opponent'].map(side =>
      [side, (badges[side] ?? []).map(badge => ({ ...badge, activeNos: [...badge.activeNos] }))]));
    for (const event of held.reverse()) {
      const badge = copy[event.side].find(item => item.index === event.index && item.cardId === event.cardId);
      if (!badge) continue;
      const active = new Set(badge.activeNos);
      if (event.enabled) active.delete(event.passiveNo);
      else active.add(event.passiveNo);
      badge.activeNos = [...active];
    }
    return copy;
  }
  const reachStage = (turn, stage, { field = true } = {}) => {
    phaseHp.reach(turn, stage);
    buffs.reach(turn, stage);
    bonuses.reach(turn, stage);
    if (field) fieldEvents.reach(turn, stage);
    skillPresentation.reach(turn, stage);
    passiveSteps.reach(turn, stage);
    constraintSteps.reach(turn, stage);
  };
  function inspectRosterCard(side, parent, definition, id, damage, cardSignal, index = 0, elementId) {
    const slots = inspections[side];
    let view = slots.get(index);
    if (view?.cardId !== id) {
      view = { cardId: id, face: 'front', featIndex: 0, passiveIndex: 0, skillTab: 'active' };
      slots.set(index, view);
    }
    const inspected = inspectCharacter(parent, definition, id, damage, cardSignal, index, elementId, view, {
      recoverFront: side === 'opponent', readNextGrowth: side === 'player' ? readNextGrowth : undefined,
      readWeaponPower: () => latest?.weaponPowers?.[side]?.[index],
    });
    buffs.attachCard(side, index, inspected.card, cardSignal ?? signal);
    return inspected;
  }
  battle.dataset.multi = String(encounter.duel.multi === true);
  const reserveTabs = createQuestBattleReserve(battle, {
    artwork: hud.characterChange?.reserveTab, definitions, signal, readNextGrowth, unknownHp: audience ? '0' : '',
    inspect: (parent, definition, row, damage, cardSignal) => inspectRosterCard(
      'player', parent, definition, row.cardId, damage, cardSignal, row.index, `quest-battle-reserve-character-${row.index}`,
    ),
    restoreFocus: () => status.focus({ preventScroll: true }),
  });
  const opponentCardIds = [...encounter.opponentCardIds];
  const confirmedCardId = id => Number.isSafeInteger(id) && id > 0;
  const knownOpponentCard = id => confirmedCardId(id) && definitions.has(id);
  // Flash installs rollover for each known foe card, including slot 0 in a normal Game duel.
  const opponentTab = opponentCardIds.some(confirmedCardId) ? createQuestBattleReserve(battle, {
      artwork: hud.characterChange?.reserveTab, definitions, signal, side: 'opponent', unknownHp: audience ? '0' : '',
      inspect: (parent, definition, row, damage, cardSignal, elementId) => inspectRosterCard(
        'opponent', parent, definition, row.cardId, damage, cardSignal, row.index, elementId,
      ),
      restoreFocus: () => status.focus({ preventScroll: true }),
    }) : null;
  const actors = {
    player: { index: 0, cardId: player }, opponent: { index: 0, cardId: encounter.opponentCardIds[0] },
  };
  const passiveBadges = renderPassiveBadges(battle, passiveArt, definitions, signal);
  passiveBadges?.update(actors);
  const visibleRows = {};
  for (const side of ['player', 'opponent']) battle.dataset[`${side}ActiveCardId`] = String(actors[side].cardId);
  let faceScope = new AbortController();
  let activeFace = inspectRosterCard('player', roster, definitions.get(player), player, encounter.playerDamage[0],
    AbortSignal.any([signal, faceScope.signal]));
  const hands = createHands(battle);
  window.addEventListener('fluid2handlayoutchange', () => {
    const cards = [...hands.playerTable.children];
    cards.forEach((card, index) => {
      if (!card.classList.contains('quest-battle-reveal-card')) return;
      const { x, y, scale } = questPlayerTableCardPosition(index, cards.length);
      place(card, x, y);
      card.style.scale = String(scale);
    });
    const opponents = [...hands.opponentTable.children];
    opponents.forEach((card, index) => {
      const covered = card.classList.contains('quest-battle-dealt-back');
      if (!covered && !card.classList.contains('quest-battle-reveal-card')) return;
      const { x, y, scale } = questOpponentTableCardPosition(index, opponents.length, covered);
      place(card, x, y);
      card.style.scale = String(scale);
    });
  }, { signal });
  const covered = createCoveredOpponentCards(hands, signal);
  // DropTable.plConstraintHandler changes the button frames when its queued command runs.
  let shownConstraint = null;
  const move = createQuestBattleMove({ battle, scene: matchPlay ?? scene, readBattle, encounterKey: encounter.key, hud, hands, controls, combatControls, status,
    presentedConstraint: () => shownConstraint,
    pacer: commandPacer,
    multi: encounter.duel.multi, signal, isCurrent, animate, wait, audience: matchPlay?.audience === true,
    loadActionCards: actionCards,
    holdCardUse({ sequence, turn, exchangeKey }) {
      return latest?.extraDeckRebuilds?.some(step => step.turn === turn && step.exchangeKey === exchangeKey
        && step.useSequence === sequence && step.sequence > extraDeckRebuildSequence);
    },
    beforeCardUse({ exchangeKey }) {
      if (exchangeKey === null) return moveHealPresentation;
      if (combatView?.key === exchangeKey) return combatView.view.pendingPresentation();
    },
  });
  let constraintBase = null;
  const constraintSteps = createStagedEvents(({ flag }) => {
    shownConstraint = flag;
    move.refreshControls();
  }, commandPacer);
  function syncConstraintSteps(snapshot) {
    const log = snapshot?.constraintLog;
    if (!log) { shownConstraint = null; return; } // A view without the log follows the flags directly.
    if (constraintBase === null) {
      constraintBase = log.at(-1)?.sequence ?? 0;
      shownConstraint = snapshot?.constraint ?? 0;
    }
    constraintSteps.sync(log.filter(event => event.sequence > constraintBase));
  }
  // A Game 3vs3 duel uses the same original chooser. Its Game peer stands in for the Quest scene.
  const changeView = matchPlay && !encounter.duel.multi ? null : createQuestBattleChange(battle, {
    scene: matchPlay ?? scene, readSnapshot: matchPlay ? readBattle : undefined,
    encounterKey: encounter.key, signal, isCurrent, assets: hud, definitions,
    inspect(parent, row, cardSignal, elementId) {
      // A spectator's DuelCharaCardClip for a masked reserve is the unknown card, and the chooser shows it as such.
      const definition = audience && row.cardId === 0 ? UNKNOWN_CHARACTER_CARD : definitions.get(row.cardId);
      const damage = Number.isInteger(row.hp) && Number.isInteger(definition?.hp) ? Math.max(0, definition.hp - row.hp) : row.seedDamage;
      const view = inspectRosterCard('player', parent, definition, row.cardId, damage, cardSignal, row.index, elementId);
      view.updateRoster(row);
      return view;
    },
    animate, startTimer: onTimeout => startMoveTimer(main, hud.time, signal, onTimeout, true, audience, false, showRestoredTimer(), readClock), status });
  void battleCardControls(signal).then(move.installCardArt);
  battle.dataset.distance = String(distance);
  let visibleTurn = 0;
  let turnArt;
  let shownTurn;
  let drawing;
  const observedExchanges = new Map();
  const defencePointLines = new Map();
  const observedMoves = new Map();
  const observedMoveDistances = new Map();
  const observedMoveHeals = new Map();
  const archivedCombat = [];
  let stopTimer;
  let drawn = false;
  let joinDeal;
  let holdDeal;
  let heldChange;
  let heldChangeFailure;
  let renderedState;
  let bufferedWatchMove;
  let endCutIns;
  let moveCutInExit;
  let presentedMove = false;
  let presentedHealCount = 0;
  let moveHealPresentation = Promise.resolve();
  let queuedMoveDistance;
  let moveDistanceStart = Promise.resolve();
  let moveDistanceAnimation;
  let extraDealSequence = 0;
  const resolutionDeals = new Set();
  let extraDeckRebuildSequence = 0;
  let playingExtraDeal;
  let tableLoop;
  let combatView;
  let moveTransformation;
  let terminalTask;
  let recordedExchangePhase;
  let characterPresentation;
  let defeatedChange;
  let opponentFaceDefeat;
  let opponentTransformCard;
  let opponentInspectionEnabled = false;
  const opponentCatalog = new AbortController();
  const opponentCatalogSignal = AbortSignal.any([signal, opponentCatalog.signal]);
  const featPlayback = createQuestFeatPlayback(battle, { signal, isCurrent,
    // Duel.featUseEvent: the player's feat line, before the clip is put on.
    onFeat: event => { if (event.player) charaVoice(VOICE_SITUATION.feat, event.featId); },
    onSound: matchPlay ? cue => playQuestBattleEffect(cue, signal) : onBattleSound, wait });
  if (matchPlay && Object.values(actors).some(({ cardId }) => cardId === 1)) featPlayback.warmup(1);
  const standEffectScopes = createStandEffectScopes(standees, signal, visualRoster);
  signal.addEventListener('abort', () => tableLoop?.cancel(), { once: true });

  async function updateHp(hitPoints) {
    if (signal.aborted || !isCurrent()) return;
    const face = activeFace;
    const card = definitions.get(actors.player.cardId);
    const hp = hitPoints.player;
    if (card && Number.isInteger(hp) && hp <= card.hp) {
      const cardSignal = AbortSignal.any([signal, faceScope.signal]);
      const paint = renderCharacterCard(face.canvas, card, {
        signal: cardSignal, damage: card.hp - hp, nextGrowth: readNextGrowth?.(card),
      });
      // Paint the ready card first without holding the gauge for any missing art.
      await Promise.race([paint.catch(() => false), wait(1, cardSignal)]);
    }
    if (signal.aborted || !isCurrent() || face !== activeFace) return;
    await health.update(hitPoints);
    if (signal.aborted || !isCurrent()) return;
    updateOpponentInspection();
  }

  function visualRoster() {
    const roster = latest?.roster;
    if (!roster) return;
    return Object.fromEntries(['player', 'opponent'].map(side => {
      const party = roster[side];
      const actor = actors[side];
      const { index, cardId } = actor;
      const cards = party.cards[index]?.cardId === cardId ? party.cards
        : party.cards.map(row => row.index === index ? visibleRows[side] ?? actor : row);
      return [side, { ...party, cards, activeIndex: index }];
    }));
  }

  function presentedOpponentHp(index, cardId) {
    const shown = opponentHealth?.dataset;
    if (Number(shown?.cardId) !== cardId || Number(shown?.rosterIndex) !== index) return undefined;
    const hp = Number(shown.hp);
    return Number.isInteger(hp) ? hp : null;
  }

  // DuelCharaCards.foeFeatConditionUpdate also rewrites the only foe's card back in a Game 1vs1 (SC120).
  function singleOpponentParty() {
    const foe = actors.opponent;
    const row = skillPresentation.held('opponent',
      latest?.roster?.opponent?.cards?.find(card => card.index === foe.index && card.cardId === foe.cardId));
    const conditions = row?.featConditions;
    return { activeIndex: 0, cards: [conditions && foe.featConditions !== conditions ? { ...foe, featConditions: conditions } : foe] };
  }

  function updateOpponentInspection() {
    if (!opponentTab) return;
    // The Game 1vs1 opening already confirms its only foe. A 3vs3 Game peer reports the original roster.
    const party = matchPlay && !encounter.duel.multi ? singleOpponentParty() : presentedRoster()?.opponent;
    const active = opponentTransformCard ?? party?.cards?.[party.activeIndex];
    const hp = opponentTransformCard ? active.hp : presentedOpponentHp(active?.index, active?.cardId);
    if (!active || party.cards.length !== opponentCardIds.length
      || active.index !== party.activeIndex || active.cardId !== opponentCardIds[active.index]) {
      opponentTab.update(undefined, true, { enabled: false });
      return;
    }
    // Follow the presented gauge so an early Ruby damage receipt cannot expose HP ahead of its animation.
    if (hp > 0 && opponentFaceDefeat === actors.opponent) opponentFaceDefeat = undefined;
    const faceDefeated = opponentFaceDefeat === actors.opponent;
    // A CPU deck can use the same character definition in different roster slots.
    const cards = party.cards.map((row, index) => {
      const card = index === active.index ? active : row;
      if (card?.index !== index || card.cardId !== opponentCardIds[index] || !knownOpponentCard(card.cardId)
        || (index === active.index && hp === undefined)) {
        // A Game foe's reserve stays card 0 until it enters; any other gap here is a card still loading.
        return { index, cardId: 0, masked: card?.cardId === 0 && opponentCardIds[index] === 0 };
      }
      return index === active.index ? { ...card, hp, alive: hp === null ? null : hp > 0, faceDefeated } : card;
    });
    opponentTab.update({ ...party, cards }, chromeLeft, { enabled: opponentInspectionEnabled });
  }

  function setOpponentInspectionEnabled(enabled) {
    opponentInspectionEnabled = enabled;
    if (!enabled) opponentCatalog.abort();
    updateOpponentInspection();
  }

  let revealedOpponents = Promise.resolve();
  function syncRevealedOpponents(party) {
    if (!matchPlay || !encounter.duel.multi || !party) return;
    const ids = [];
    party.cards.forEach((row, index) => {
      if (opponentCardIds[index] !== 0 || !confirmedCardId(row?.cardId)) return;
      opponentCardIds[index] = row.cardId;
      if (!definitions.has(row.cardId)) ids.push(row.cardId);
    });
    if (!ids.length || !loadCards) return;
    const loading = loadCards([...new Set(ids)], { signal }).then(async found => {
      for (const [id, card] of found ?? []) if (!definitions.has(id)) definitions.set(id, card);
      // The opening resolved stands for the cards known then; a disclosed reserve maps to its shared stand now.
      if (stands && found?.size) Object.assign(stands, await battleStands(signal, found) ?? {});
    }, () => {});
    revealedOpponents = Promise.all([revealedOpponents, loading]).then(() => {
      if (signal.aborted || !isCurrent()) return;
      health.refreshActor('opponent');
      receive(matchPlay.snapshot);
    });
  }

  // WatchServer masks the host's reserves as well (CharaCardDeck#mask_cards_id); SC42 discloses each on its change.
  const audiencePlayerIds = new Set(encounter.playerCardIds);
  function syncRevealedPlayers(party) {
    if (!audience || !encounter.duel.multi || !party || !loadCards) return;
    const ids = party.cards.map(row => row?.cardId).filter(id => confirmedCardId(id) && !audiencePlayerIds.has(id));
    if (!ids.length) return;
    for (const id of ids) audiencePlayerIds.add(id);
    const missing = ids.filter(id => !definitions.has(id));
    if (!missing.length) return;
    const loading = loadCards([...new Set(missing)], { signal }).then(async found => {
      for (const [id, card] of found ?? []) if (!definitions.has(id)) definitions.set(id, card);
      if (stands && found?.size) Object.assign(stands, await battleStands(signal, found) ?? {});
    }, () => {});
    revealedOpponents = Promise.all([revealedOpponents, loading]).then(() => {
      if (signal.aborted || !isCurrent()) return;
      health.refreshActor('player');
      receive(matchPlay.snapshot);
    });
  }

  // Game seats begin undamaged, so a 3vs3 reserve's HP follows from its card and the received damage.
  function withGameHitPoints(snapshot) {
    if (!matchPlay || !encounter.duel.multi || !snapshot?.roster) return snapshot;
    const side = party => Object.freeze({ ...party, cards: Object.freeze(party.cards.map(row => {
      const max = definitions.get(row.cardId)?.hp;
      if (row.hp !== null || !Number.isInteger(max) || !Number.isInteger(row.seedDamage)) return row;
      return Object.freeze({ ...row, hp: Math.max(0, max - row.seedDamage) });
    })) });
    return { ...snapshot, roster: Object.freeze({ player: side(snapshot.roster.player), opponent: side(snapshot.roster.opponent) }) };
  }

  async function recoverOpponentDefinitions() {
    if (!opponentTab || !loadCards) return;
    const live = () => !opponentCatalogSignal.aborted && isCurrent();
    const missing = () => [...new Set(opponentCardIds)].filter(id => confirmedCardId(id) && !definitions.has(id));
    for (const delay of [300, 900, 2000]) {
      if (!missing().length || !live()) return;
      await wait(delay, opponentCatalogSignal);
      const ids = missing();
      if (!ids.length || !live()) return;
      await loadCards(ids, { signal: opponentCatalogSignal });
      if (!live()) return;
      if (ids.some(knownOpponentCard)) {
        health.refreshActor('opponent');
        updateOpponentInspection();
        if (latest) observeCurrentSkills();
      }
    }
  }

  function observeCurrentSkills() {
    conditionViewsReady = true;
    const roster = visualRoster();
    skillPresentation.observe({ ...latest, roster }, latest.exchange ?? (combatView && latest.exchangeHistory?.at(-1)));
    activeFace.updateRoster(skillPresentation.held('player', roster?.player?.cards[actors.player.index]));
    updatePassivePresentation();
  }

  // A card back shows an SC120 condition once the queue reaches its command.
  function refreshConditionViews() {
    if (!latest || signal.aborted) return;
    activeFace.updateRoster(skillPresentation.held('player', visualRoster()?.player?.cards[actors.player.index]));
    updateOpponentInspection();
  }

  /** visualRoster with the card backs the command queue has presented. */
  function presentedRoster() {
    const roster = visualRoster();
    return roster && Object.fromEntries(Object.entries(roster).map(([side, party]) =>
      [side, { ...party, cards: party.cards.map(row => skillPresentation.held(side, row)) }]));
  }

  function updatePassivePresentation() {
    const source = latest.draw;
    const pendingDraw = source && (source.turn > visibleTurn || (source.turn === visibleTurn && !drawn));
    const staged = pendingDraw && drawing?.turn === source.turn ? drawing.badges : null;
    const baseline = pendingDraw ? source.passiveBaseline : null;
    const badges = staged ?? baseline ?? heldPassiveBadges(latest.passiveBadges);
    passiveBadges?.update(actors, badges, latest.weaponBonuses);
    if (raidRage) {
      const raged = Boolean(badges?.opponent?.some(actor => actor.activeNos?.includes?.(RAGE_PASSIVE_NO)
        || actor.activeNos?.has?.(RAGE_PASSIVE_NO)));
      if (ragePassive && !raged) raidRage.off();
      ragePassive = raged;
    }
  }

  // StandChara: Duel keeps the cat state by roster place, and a transform swaps the stand for "<standImage>ch".
  const catStates = { player: [false, false, false], opponent: [false, false, false] };

  // Voice.playCharaVoice reads Duel.instance: the player's current card, its BUFF_CONTROL status and cat state.
  const voiceDuel = (actor = actors.player) => ({
    rarity: definitions.get(actor.cardId)?.rarity,
    controlled: buffs.has('player', actor.index, 25),
    cat: Boolean(catStates.player[actor.index]),
  });
  const charaVoice = (situation, situationId = 0, otherId = 0, method = 0, actor = actors.player) => {
    const charaId = definitions.get(actor.cardId)?.parentId;
    if (Number.isInteger(charaId)) playCharaVoice(voiceDuel(actor), charaId, situation, situationId, otherId, method);
  };
  // StandChara.deadCountReset runs once per duel; Duel._playerStayHealDone outlives the Move result that set it.
  const voiceCounts = { win: 0, lose: 0 };
  let stayHealDone = false;
  let moveDetermined = false;
  /** StandChara.playerDamageHandler / foeDamageHandler, with both entrants' hit points after the damage. */
  function damageVoice(side, nonHostile, playerHp, opponentHp) {
    const opponentId = definitions.get(actors.opponent.cardId)?.parentId ?? 0;
    const lastLine = key => {
      if (voiceCounts[key] > 2) voiceCounts[key] += 1 + Math.floor(Math.random() * 2);
      const line = (voiceCounts[key] % 3) + 1;
      voiceCounts[key] += 1;
      return line;
    };
    if (side === 'player') {
      const max = definitions.get(actors.player.cardId)?.hp;
      if (playerHp > 0 && !nonHostile && playerHp <= max * 0.4) {
        charaVoice(VOICE_SITUATION.heavyDamageDefence, 0, 0, VOICE_METHOD.exclusive);
      } else if (playerHp < 1 && opponentHp > 0) {
        charaVoice(VOICE_SITUATION.lose, lastLine('lose'), opponentId, VOICE_METHOD.additional);
      }
      return;
    }
    if (raidBoss) return;
    const max = definitions.get(actors.opponent.cardId)?.hp;
    if (opponentHp > 0 && !nonHostile && opponentHp <= max * 0.4 && opponentHp <= 20) {
      charaVoice(VOICE_SITUATION.heavyDamageAttack, 0, 0, VOICE_METHOD.exclusive);
    } else if (playerHp > 0 && opponentHp < 1) {
      charaVoice(VOICE_SITUATION.win, lastLine('win'), opponentId, VOICE_METHOD.additional);
    }
  }
  /** StandChara.changeStartHandler: a player who still chooses and stands with HP left says the change-out line. */
  function changeOutVoice(change) {
    if (change?.playerDone === false && shownHp('player') > 0) charaVoice(VOICE_SITUATION.changeOut);
  }
  /** StandCharaImage.playPlayerHealEffect: the recovery line, and a heal in the Move result marks Duel's stay heal. */
  const playHealVoiced = args => {
    if (args.side === 'player') {
      if (moveDetermined) stayHealDone = true;
      charaVoice(VOICE_SITUATION.recover, 0, 0, VOICE_METHOD.exclusive);
    }
    return playQuestHealEffect(args);
  };
  const stuffedToys = { player: 0, opponent: 0 };
  const PILOTS = [20, 27]; // StandChara.HAS_PILOTS
  const VERONICA = 73;
  const BUFF_SEAL = 9;
  // DropTable keeps the transformed face apart from the stand: the cat leaves the face as it is.
  const faceForms = { player: false, opponent: false };
  const transformedFaces = () => Object.fromEntries(['player', 'opponent'].filter(side => faceForms[side]).map(side =>
    [side, `${definitions.get(actors[side].cardId)?.standImage?.replace(/_res\d/, '')}ch`]));
  let shownStandForms = 0;
  const standFormTurns = { player: 0, opponent: 0 };

  function standFormPose(actor, form) {
    const image = definitions.get(actor.cardId)?.standImage?.replace(/_res\d/, '');
    return form === 'cat' ? stands?.standchara01cat : form === 'ch' ? stands?.[`${image}ch`] : stands?.[actor.cardId];
  }

  function standExtras(side, actor, form) {
    const card = definitions.get(actor.cardId);
    const pose = standFormPose(actor, form) ?? stands?.[actor.cardId];
    // playerCharaCardChange gives only Veronica her dolls; the transform handlers start a stand without them.
    return { pose, dolls: form === undefined && card?.characterId === VERONICA ? stuffedToys[side] : 0 };
  }

  const sealedPilot = (side, actor) => PILOTS.includes(definitions.get(actor.cardId)?.characterId)
    && buffs.has(side, actor.index, BUFF_SEAL);

  // playerCharaCardChange: the cat first, then a sealed pilot character's "ch" stand, then the card's own.
  function enteringForm(side, actor) {
    return catStates[side][actor.index] ? 'cat' : sealedPilot(side, actor) ? 'ch' : undefined;
  }

  function standShift(side, actor, form = enteringForm(side, actor)) {
    const holder = document.createDocumentFragment();
    const distance = Number(battle.dataset.distance);
    if (!drawStand(holder, stands, side, actor.cardId, distance, false, distanceArt, standExtras(side, actor, form))) return null;
    const outgoing = standees.querySelectorAll(`img[data-side="${side}"][data-stand-offset-x]:not([data-fog-copy])`);
    return { side, actor, entering: Array.from(holder.children), outgoing };
  }

  function replaceStand({ side, outgoing, entering }) {
    for (const image of outgoing) image.remove();
    const before = side === 'player' ? standees.querySelector('img[data-side="opponent"]') : null;
    for (const image of entering) standees.insertBefore(image, before);
    standEffectScopes.sync();
  }

  // playerTransformHandler: the old stand fades for 0.5 s, then the new one fades in for 0.5 s, without holding the queue.
  function applyStandForm(event, instant = false) {
    const { side, op } = event;
    const actor = actors[side];
    if (op === 'toys') {
      stuffedToys[side] = event.count;
      const stand = standees.querySelector(`.quest-battle-stand[data-side="${side}"]`);
      const pose = stand && stands?.[actor.cardId];
      if (!pose?.dolls || stand.dataset.standForm) return;
      standees.querySelector(`.quest-battle-stand-doll[data-side="${side}"]`)?.remove();
      const holder = document.createDocumentFragment();
      drawStand(holder, stands, side, actor.cardId, Number(battle.dataset.distance), false, distanceArt, { dolls: event.count });
      const doll = holder.querySelector('.quest-battle-stand-doll');
      if (!doll) return;
      // The doll is a child of the stand's clip, so it carries the tone the fog gave the stand.
      doll.style.opacity = stand.style.opacity;
      const tint = fogTints.get(stand);
      if (tint) setFogColor(doll, tint.color);
      else doll.style.filter = stand.style.filter;
      stand.after(doll);
      const hidden = fogStands[side]?.[1];
      if (hidden) fogStands[side][1] = [...hidden.filter(image => image.isConnected), doll];
      return;
    }
    let form;
    if (op === 'cat') {
      // Duel.catStateUpdateEvent: only a place that was not a cat yet turns the standing character into one.
      if (catStates[side][event.index] || !event.value) return;
      form = 'cat';
    } else if (op === 'transform') {
      if (event.type !== 0 && event.type !== 1) return;
      form = event.type === 1 ? 'cat' : 'ch';
    }
    if (form !== 'ch') catStates[side][actor.index] = form === 'cat';
    // DropTable queues outFace and the face's HideThread (addViewSequence); only the stand change runs unqueued.
    let faceOut;
    if (op !== 'cat' && event.type !== 1) {
      // plCharaTransformHandler: the shown face leaves, and the changed one waits for the next phase to come in.
      faceForms[side] = form === 'ch';
      faceOut = endCutIns?.(side);
    }
    const shift = standShift(side, actor, form ?? null);
    if (!shift) return faceOut;
    for (const image of shift.entering) {
      if (form) image.dataset.standForm = form;
      if (!instant) image.style.opacity = '0';
    }
    if (instant) { replaceStand(shift); return; }
    // The handlers do not wait for each other: of several transforms that overlap, the last one's stand comes on.
    const turn = standFormTurns[side] += 1;
    const outgoing = Array.from(shift.outgoing);
    void (async () => {
      await Promise.all(outgoing.map(image =>
        animate(image, [{ opacity: getComputedStyle(image).opacity }, { opacity: 0 }], 500, signal)));
      if (signal.aborted || !isCurrent() || turn !== standFormTurns[side]) return;
      if (actors[side].index !== actor.index || actors[side].cardId !== actor.cardId) return;
      for (const image of outgoing) image.style.opacity = '0';
      // Stands a character change brought on meanwhile stay; only the ones this transform faded leave.
      replaceStand({ ...shift, outgoing: outgoing.filter(image => image.isConnected) });
      await Promise.all(shift.entering.map(image => animate(image, [{ opacity: 0 }, { opacity: 1 }], 500, signal)));
      if (turn === standFormTurns[side]) for (const image of shift.entering) image.style.opacity = '';
    })();
    return faceOut;
  }

  // StandChara's fog. A hidden character stands as three silhouettes, one per distance; the original is the middle one.
  const fogStands = { player: null, opponent: null };
  const FOG_DARK = { opacity: 0.3, filter: 'brightness(0)' };     // alphaMultiplier 0.3, colours 0
  const FOG_TRUE = { opacity: 0.7, filter: 'brightness(0.8)' };   // alphaMultiplier 0.7, colours 0.8
  const FOG_LIT = { opacity: 0.5, color: [0.8, 0.1, 0.1] };
  let truthDistance = 0; // Duel._truth_distance
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const fogFilters = document.createElementNS(svgNamespace, 'svg');
  fogFilters.setAttribute('width', '0');
  fogFilters.setAttribute('height', '0');
  fogFilters.setAttribute('aria-hidden', 'true');
  fogFilters.style.position = 'absolute';
  battle.append(fogFilters);
  const fogTints = new WeakMap();
  let fogBackground;

  function setFogColor(image, color) {
    let tint = fogTints.get(image);
    if (!tint) {
      const filter = document.createElementNS(svgNamespace, 'filter');
      const matrix = document.createElementNS(svgNamespace, 'feColorMatrix');
      filter.id = `quest-battle-fog-tint-${++nextFogTintId}`;
      filter.setAttribute('color-interpolation-filters', 'sRGB');
      matrix.setAttribute('type', 'matrix');
      filter.append(matrix);
      fogFilters.append(filter);
      tint = { filter, matrix };
      fogTints.set(image, tint);
      image.style.filter = `url(#${filter.id})`;
    }
    tint.color = color;
    const [red, green, blue] = color;
    tint.matrix.setAttribute('values', `${red} 0 0 0 0  0 ${green} 0 0 0  0 0 ${blue} 0 0  0 0 0 1 0`);
  }

  function fogColor(filter) {
    const gray = filter.startsWith('brightness(') ? Number.parseFloat(filter.slice(11)) : 1;
    return [gray, gray, gray];
  }

  // StandChara keeps one _animeThread: each fog handler interrupts the tweens of the one before, where they stand.
  let fogTweens = [];
  function interruptFog() {
    for (const { image, animation, paint, frame, settle } of fogTweens) {
      if (animation) {
        paint?.();
        const { opacity, filter } = getComputedStyle(image);
        image.style.opacity = opacity;
        image.style.filter = filter;
        animation.cancel();
      }
      cancelAnimationFrame(frame);
      settle(false);
    }
    fogTweens = [];
  }
  signal.addEventListener('abort', interruptFog, { once: true });

  /** Resolves true when every image reached the tone, false when a later handler interrupted the tween. */
  function fogTone(images, tone, duration) {
    return Promise.all(images.map(image => new Promise(settle => {
      const from = { opacity: getComputedStyle(image).opacity, filter: image.style.filter || 'none' };
      const tint = fogTints.get(image);
      const colored = Boolean(tone.color || tint);
      const tween = { image, settle };
      const finish = () => {
        cancelAnimationFrame(tween.frame);
        image.style.opacity = String(tone.opacity);
        if (tone.color) setFogColor(image, tone.color);
        else {
          image.style.filter = tone.filter;
          tint?.filter.remove();
          fogTints.delete(image);
        }
        fogTweens = fogTweens.filter(running => running !== tween);
        settle(true);
      };
      if (reduced() || signal.aborted) return finish();
      fogTweens.push(tween);
      const frames = colored ? [{ opacity: from.opacity }, { opacity: tone.opacity }]
        : [from, { opacity: tone.opacity, filter: tone.filter }];
      tween.animation = image.animate(frames, { duration, easing: sineOut, fill: 'forwards' });
      if (colored) {
        // Flash tweens the RGB multipliers and opacity together. Use the animation's eased progress for both.
        const first = tint?.color ?? fogColor(from.filter);
        const last = tone.color ?? fogColor(tone.filter);
        tween.paint = () => {
          const progress = tween.animation.effect.getComputedTiming().progress ?? 0;
          setFogColor(image, first.map((channel, index) => channel + (last[index] - channel) * progress));
        };
        const update = () => {
          tween.paint();
          tween.frame = requestAnimationFrame(update);
        };
        update();
      }
      tween.animation.finished.then(() => { finish(); tween.animation.cancel(); }, () => {});
    }))).then(done => done.every(Boolean));
  }

  function applyFog(event) {
    const { side, op } = event;
    // The current range is already painted from the restored journal. Its
    // older fog packets still restore the effects, but must not move the actors.
    const restoreRangeAlreadyShown = event.order <= restoredFieldOrder;
    if (op === 'field') {
      // GameView.fieldStatusUpdateHandler: the mist (NearBG UBOS) comes with the fog and leaves when its turns run out.
      if (event.kind !== 1) return;
      if (fogBackground) {
        if (event.turn === 0) {
          fogBackground.remove();
          fogBackground = undefined;
        }
      } else if (event.turn > 0 && hud.fog?.mist) {
        // NearBG inherits BaseImage.swfinit, which stops the embedded mist at its first frame.
        const { tile, x, y, width, height, shift } = hud.fog.mist;
        // GameView shows it at child index 4: over the stands and the near background, under the frame.
        fogBackground = layer(battle, 'quest-battle-fog', 3);
        place(fogBackground, x, y, width, height);
        fogBackground.style.overflow = 'hidden';
        const strip = document.createElement('div');
        strip.style.position = 'absolute';
        place(strip, -shift, 0, width + shift * 2, height);
        strip.style.background = `url("${new URL(tile.file, art)}") 0 0 / ${tile.width}px ${tile.height}px repeat-x`;
        fogBackground.append(strip);
      }
      return;
    }
    if (op === 'hide-move') {
      // Duel.setHideDistance: the player's own silhouette at the true distance stays lighter than the others.
      truthDistance = event.distance;
      battle.dataset.truthDistance = String(truthDistance);
      if (!fogStands.player) return;
      interruptFog();
      fogStands.player?.forEach((images, index) => void fogTone(images, index + 1 === event.distance ? FOG_TRUE : FOG_DARK, 500));
      return;
    }
    if (op === 'fog-light') {
      // Only InTheFogEvent.PLAYER has a listener: it lights the foe's silhouettes inside the player's range.
      if (side !== 'player') return;
      interruptFog();
      fogStands.opponent?.forEach((images, index) => void fogTone(images, event.range.includes(index + 1) ? FOG_LIT : FOG_DARK, 100));
      return;
    }
    if (op === 'distance') {
      // scEntrantMoveAction outside the move result (the fog running out, for one): Duel.setDistance.
      if (!restoreRangeAlreadyShown) moveDistanceAnimation = applyMoveDistance(event.distance) ?? moveDistanceAnimation;
      return;
    }
    interruptFog();
    const actor = actors[side];
    const original = () => Array.from(standees.querySelectorAll(`img[data-side="${side}"][data-stand-offset-x]:not([data-fog-copy])`));
    if (op === 'fog-on') {
      battle.dataset[`${side}InFog`] = 'true';
      if (side === 'player' && event.truthDistance > 0) truthDistance = event.truthDistance;
      battle.dataset.truthDistance = String(truthDistance);
      for (const images of fogStands[side] ?? []) for (const image of images) if (image.dataset.fogCopy) image.remove();
      const copy = distance => {
        const holder = document.createDocumentFragment();
        // The silhouettes load the card's own stand, whatever form the original shows.
        if (!drawStand(holder, stands, side, actor.cardId, distance, false, distanceArt)) return [];
        const images = Array.from(holder.children);
        for (const image of images) {
          image.dataset.fogCopy = String(distance);
          image.classList.remove('quest-battle-stand');
          image.style.opacity = '0';
        }
        standees.append(...images);
        return images;
      };
      fogStands[side] = [copy(1), original(), copy(3)];
      // Duel.setDistance(4): the range plate shows "hiding" and both originals take the middle distance.
      if (!restoreRangeAlreadyShown) moveDistanceAnimation = applyMoveDistance(4) ?? moveDistanceAnimation;
      const toned = Promise.all(fogStands[side].map(images => fogTone(images, FOG_DARK, 500)));
      const truth = side === 'player' && event.truthDistance;
      if (truth) void toned.then(done => done.every(Boolean) && fogStands.player ? fogTone(fogStands.player[truth - 1] ?? [], FOG_TRUE, 500) : null);
      return;
    }
    // off: the silhouettes fade away, the original shows again and the distance plate returns.
    delete battle.dataset[`${side}InFog`];
    const stood = fogStands[side];
    const showDistance = event.distance >= 1 && event.distance <= 3;
    fogStands[side] = null;
    if (stood) {
      stood.forEach((images, index) => {
        if (index === 1) {
          void fogTone(images, { opacity: 1, filter: 'none' }, 500).then(done => {
            if (done) for (const image of images) image.style.opacity = image.style.filter = '';
          });
        } else {
          // StandChara relocates both copies with the ordinary 300 ms distance tween while they fade.
          if (showDistance) void moveStands(images, event.distance, signal, distanceArt);
          void fogTone(images, { opacity: 0, filter: 'none' }, 500).then(done => { if (done) for (const image of images) image.remove(); });
        }
      });
    }
    if (showDistance && !restoreRangeAlreadyShown) moveDistanceAnimation = applyMoveDistance(event.distance) ?? moveDistanceAnimation;
  }

  /** Returns what the view sequence waits for before the next queued command (a transform's leaving face). */
  function syncStandForms(events = [], instant = false) {
    let held;
    for (const event of events) {
      if (event.sequence <= shownStandForms) continue;
      shownStandForms = event.sequence;
      if (['field', 'hide-move', 'fog-light', 'fog-on', 'fog-off', 'distance'].includes(event.op)) applyFog(event);
      else held = applyStandForm(event, instant) ?? held;
    }
    return held;
  }

  function displayActor(side, actor) {
    actors[side] = visibleRows[side] = actor;
    faceForms[side] = sealedPilot(side, actor);
    buffs.setActors(actors);
    battle.dataset[`${side}ActiveCardId`] = String(actor.cardId);
    health.setActor(side, actor);
    if (side === 'opponent') {
      updateOpponentInspection();
      return;
    }
    faceScope.abort();
    faceScope = new AbortController();
    const focus = activeFace.card.contains(document.activeElement);
    activeFace.card.remove();
    const card = definitions.get(actor.cardId);
    const damage = card && Number.isInteger(actor.hp) ? Math.max(0, card.hp - actor.hp) : undefined;
    activeFace = inspectRosterCard('player', roster, card, actor.cardId, damage, AbortSignal.any([signal, faceScope.signal]), actor.index);
    if (focus) status.focus({ preventScroll: true });
  }

  function transformLive(active) {
    return !signal.aborted && isCurrent() && (combatView === active || moveTransformation === active)
      && !['uncertain', 'closed'].includes(latest.phase);
  }

  async function presentTransform(event, active) {
    const { player: own, index, previousCardId, cardId, value } = event;
    const side = own ? 'player' : 'opponent';
    const live = () => transformLive(active);
    const outgoing = actors[side];
    if (!live() || outgoing.index !== index || outgoing.cardId !== previousCardId) return;
    const available = await loadCards([cardId], { retryMissing: true, signal });
    if (!live()) return;
    const definition = available.get(cardId);
    const hp = value ?? definition?.hp;
    const failed = () => {
      if (!live()) return;
      active.transformUnavailable = true;
      battle.dataset.transformPresentation = 'unavailable';
      status.value = '無法顯示已確認的變身角色。';
      status.className = 'quest-battle-status';
    };
    if (!Number.isInteger(hp) || hp !== definition?.hp) return failed();
    const canonical = latest.roster?.[side]?.cards[index];
    if (canonical?.cardId !== cardId || canonical.index !== index) return;
    const actor = { ...canonical, hp, alive: true };
    const shift = standShift(side, actor);
    if (!shift) return failed();
    active.transform = event;
    battle.dataset.transformPresentation = 'changing';
    const standReady = Promise.all(shift.entering.map(image => image.decode())).then(() => true, () => false);
    if (side === 'opponent') {
      // SC112 replaces the roster card before the foe's delayed CHANGE_DONE.
      opponentCardIds[index] = cardId;
      opponentFaceDefeat = undefined;
      opponentTransformCard = actor;
      updateOpponentInspection();
    }
    const ready = (async () => {
      if (!own && !reduced()) await wait(1500, signal);
      if (!await standReady) return failed();
      if (!live()) return;
      opponentTransformCard = undefined;
      displayActor(side, actor);
      observeCurrentSkills();
      await Promise.all(Array.from(shift.outgoing, image => animate(image, [{ opacity: 1 }, { opacity: 0 }], 500, signal)));
      if (!live()) return;
      replaceStand(shift);
      await Promise.all([
        ...(own ? [activeFace.ready] : []),
        ...shift.entering.map(image => animate(image, [{ opacity: 0 }, { opacity: 1 }], 500, signal)),
      ]);
      if (!live()) return;
      battle.dataset.transformPresentation = 'settled';
    })();
    return { hp, ready };
  }

  async function presentTransformCinematic(event, active) {
    const transformation = active.transform;
    const live = () => transformLive(active) && !active.transformUnavailable;
    if (!live() || event.passiveId !== 7 || transformation?.cardId !== event.cardId
      || transformation.player !== event.player || transformation.index !== event.index) return;
    const stage = 16;
    const layers = assets.stages?.[stage]?.layers;
    const ready = layers?.length && prepareQuestBattleStage(layers);
    const mounted = await featPlayback.playPassive(event);
    if (!live()) return;
    battle.dataset.transformCutIn = mounted ? 'shown' : 'unavailable';
    if (!reduced()) await wait(3000, signal);
    if (!live()) return;
    await animate(avatarClip, [{ opacity: 1 }, { opacity: 0 }], 2000, signal, 100);
    if (!live()) return;
    avatarClip?.remove();
    if (!await ready) {
      if (live()) battle.dataset.transformStage = 'unavailable';
      return;
    }
    if (!live()) return;
    // QuestView layers the second arena behind the current stage before their delayed crossfade.
    const next = mountBattleStage(battle, layers, signal, true);
    battle.dataset.transformStage = 'changing';
    const duration = 2000 / 1.7;
    const delay = 3000;
    await Promise.all([
      ...battlefield.nodes.map(node => animate(node, [{ opacity: 1 }, { opacity: 0 }], duration, signal, delay)),
      ...next.nodes.map(node => animate(node, [{ opacity: 0 }, { opacity: 1 }], duration, signal, delay)),
    ]);
    if (!live()) {
      next.remove();
      return;
    }
    battlefield.remove();
    for (const node of next.nodes) node.style.opacity = '';
    battlefield = next;
    battle.dataset.stage = String(stage);
    battle.dataset.transformStage = 'settled';
  }

  function presentMoveTransformation(source) {
    const events = source?.healthEvents.filter(event => event.beforeCombat) ?? [];
    if (!events.length) return true;
    const active = moveTransformation ??= { seen: 0, tail: Promise.resolve(), settled: false };
    if (active.seen === events.length) return active.settled && !active.transformUnavailable;
    active.settled = false;
    for (const event of events.slice(active.seen)) {
      active.tail = active.tail.then(async () => {
        if (event.kind === 'transform') active.standReady = (await presentTransform(event, active))?.ready;
        else if (event.kind === 'transform-cinematic') await presentTransformCinematic(event, active);
      });
    }
    active.seen = events.length;
    const pending = active.tail;
    void pending.then(() => active.standReady).then(() => {
      if (!transformLive(active) || active.tail !== pending) return;
      active.settled = true;
      advance();
    });
    return false;
  }

  function charactersBeforeMoveTransformation() {
    const before = {};
    const source = observedExchanges.get(`${visibleTurn}:1`);
    for (const event of source?.healthEvents ?? []) {
      if (!event.beforeCombat || event.kind !== 'transform') continue;
      const side = event.player ? 'player' : 'opponent';
      const row = latest.roster?.[side]?.cards?.[event.index];
      // SC72 confirms the ordinary switch with the old card, even if SC112 has already replaced its roster row.
      if (row?.index === event.index && row.cardId === event.cardId
        && actors[side].index === event.index && actors[side].cardId === event.previousCardId) before[side] = actors[side];
    }
    return confirmedBattleActors(latest, before);
  }

  async function presentChangedActors() {
    const fail = reason => {
      battle.dataset.characterChangeFailure = reason;
      return false;
    };
    // A Game foe's reserve stays masked until SC42 and SC20 disclose it. Load its card before presenting it.
    await revealedOpponents;
    if (signal.aborted || !isCurrent()) return false;
    const next = charactersBeforeMoveTransformation();
    if (!next) return fail('actors');
    const shifts = [];
    for (const side of ['player', 'opponent']) {
      const actor = next[side];
      if (actor.index === actors[side].index && actor.cardId === actors[side].cardId) continue;
      const shift = standShift(side, actor);
      if (!shift) return fail(`stand:${side}:${actor.cardId}`);
      shifts.push(shift);
    }
    // StandChara.plCharaCardChangeHandler: the incoming character's line as its stand starts to change.
    if (shifts.some(({ side }) => side === 'player')) charaVoice(VOICE_SITUATION.changeIn, 0, 0, 0, next.player);
    await Promise.all(shifts.flatMap(({ entering }) => entering.map(image => image.decode())));
    if (signal.aborted || !isCurrent()) return false;
    await Promise.all(shifts.flatMap(({ outgoing }) => Array.from(outgoing, image =>
      animate(image, [{ opacity: 1 }, { opacity: 0 }], 500, signal))));
    if (signal.aborted || !isCurrent()) return false;
    const now = charactersBeforeMoveTransformation();
    if (!now || shifts.some(({ side, actor }) => now[side].index !== actor.index || now[side].cardId !== actor.cardId)) return fail('moved');
    for (const shift of shifts) {
      displayActor(shift.side, now[shift.side]);
      replaceStand(shift);
    }
    observeCurrentSkills();
    // StandChara.plCharaCardChange starts the incoming player's 0.5 s fade-in as a second no-wait sequence alongside
    // the fade-out, while the image is still off stage: the ShowThread then adds it at full opacity (a logging build
    // of the original reports alpha 1 there). Only the foe's new stand fades in after its ShowThread.
    await Promise.all([
      activeFace.ready,
      changeView.settled(),
      passiveBadges?.setShown(true),
      ...shifts.filter(({ side }) => side !== 'player').flatMap(({ entering }) =>
        entering.map(image => animate(image, [{ opacity: 0 }, { opacity: 1 }], 500, signal))),
    ]);
    return !signal.aborted && isCurrent();
  }

  // A character change that arrives while a joined spectator waits for the next turn. Flash runs the change
  // handler on SC42 itself, so the stand, card and gauge change at once without any chooser.
  function presentHeldChange() {
    if (heldChange) return;
    const next = confirmedBattleActors(latest);
    if (!next || ['player', 'opponent'].every(side => next[side].index === actors[side].index
      && next[side].cardId === actors[side].cardId)) return;
    const key = ['player', 'opponent'].map(side => `${next[side].index}:${next[side].cardId}`).join();
    if (heldChangeFailure === key) return;
    battle.dataset.characterChangePresentation = 'changing';
    const run = heldChange = presentChangedActors().catch(() => false).then(settled => {
      if (heldChange !== run) return;
      heldChange = undefined;
      if (signal.aborted || !isCurrent()) return;
      if (!settled) heldChangeFailure = key;
      if (battle.dataset.characterChangePresentation === 'changing') {
        battle.dataset.characterChangePresentation = settled ? 'settled' : 'unavailable';
      }
      advance();
    });
  }

  function startCharacterPresentation(turn, kind) {
    if (characterPresentation?.turn === turn && characterPresentation.kind === kind) return;
    const presentation = { turn, kind, settled: false };
    characterPresentation = presentation;
    passiveBadges?.setShown(false);
    battle.dataset.characterChangeKind = kind;
    battle.dataset.characterChangePresentation = 'changing';
    presentation.done = Promise.all([presentChangedActors(), closeMoveCutIns()]).then(([settled]) => settled, () => false).then(settled => {
      for (const write of changeLines.splice(0)) write();
      if (signal.aborted || !isCurrent() || characterPresentation !== presentation) return;
      presentation.settled = settled;
      battle.dataset.characterChangePresentation = settled ? 'settled' : 'unavailable';
      if (settled) advance();
      // A replay that ends on SC92 during a dead character change never names the next character.
      else if (!(audience && latest.outcome?.duel)) {
        status.value = '無法顯示已確認的出戰角色。';
        status.className = 'quest-battle-status';
      }
    });
  }

  function rememberDefeatedChange(snapshot) {
    const change = snapshot.characterChange;
    if (change?.kind !== 'defeated' || !change.sweep || typeof change.exchangeKey !== 'string') return;
    if (defeatedChange?.change.exchangeKey === change.exchangeKey) {
      defeatedChange.change = change;
      return;
    }
    const { player, opponent } = snapshot.roster ?? {};
    const outgoing = player?.cards[player.activeIndex];
    const outgoingOpponent = opponent?.cards[opponent.activeIndex];
    defeatedChange = { change, outgoing, outgoingOpponent, sweepState: 'pending' };
  }

  async function finishDefeatedSweep(state) {
    const { playerCardIds, opponentCardIds, opponentCardCount } = state.change.sweep;
    const ownIds = new Set(playerCardIds);
    for (const node of Array.from(hands.player.children)) if (ownIds.has(Number(node.dataset.cardId))) node.remove();
    await sweepQuestTableCards(hands, {
      playerCards: playerCardIds.map(id => ({ id })),
      opponentCards: (opponentCardIds ?? []).map(id => ({ id })),
      opponentBackCount: opponentCardIds === null ? opponentCardCount : 0,
    }, { signal, isCurrent, animate, wait, retained: true });
    if (signal.aborted || !isCurrent() || defeatedChange !== state) return;
    const { outgoing, outgoingOpponent } = state;
    if (!state.change.playerDone && outgoing?.cardId === actors.player.cardId && outgoing.index === actors.player.index &&
        (outgoing.alive === false || (Number.isInteger(outgoing.hp) && outgoing.hp <= 0))) {
      activeFace.card.dataset.defeated = 'true';
      activeFace.card.style.filter = 'brightness(.5)';
      void animate(activeFace.card, [{ filter: 'brightness(1)' }, { filter: 'brightness(.5)' }], 500, signal, 0, 'linear');
    }
    const foe = actors.opponent;
    const foeHp = presentedOpponentHp(foe.index, foe.cardId);
    if (state.change.opponentDone === false && outgoingOpponent?.index === foe.index && outgoingOpponent.cardId === foe.cardId
      && Number.isInteger(foeHp) && foeHp <= 0) {
      opponentFaceDefeat = foe;
      updateOpponentInspection();
    }
    state.sweepState = 'settled';
    battle.dataset.characterChangePresentation = 'choosing';
    changeOutVoice(state.change);
    showTable('change');
    void buffs.setShown(false);
    advance();
  }

  function advanceDefeatedChange(exchange) {
    const state = defeatedChange;
    if (state?.change.exchangeKey !== exchange.key) return false;
    if (state.sweepState === 'pending') {
      state.sweepState = 'sweeping';
      passiveBadges?.setShown(false);
      battle.dataset.characterChangeKind = 'defeated';
      battle.dataset.characterChangePresentation = 'sweeping';
      void finishDefeatedSweep(state);
    }
    if (state.sweepState !== 'settled') return false;
    const complete = latest.lastCharacterChange;
    if (!state.change.closed && (complete?.kind !== 'defeated' || complete.turn !== exchange.turn)) return false;
    startCharacterPresentation(exchange.turn, 'defeated');
    return characterPresentation.settled && latest.turn === exchange.turn + 1;
  }

  function closeMoveCutIns() {
    if (!endCutIns) return moveCutInExit;
    const leave = endCutIns;
    endCutIns = undefined;
    const exit = leave().finally(() => {
      if (moveCutInExit === exit) moveCutInExit = undefined;
    });
    moveCutInExit = exit;
    return exit;
  }

  function queueChangeCutInExit() {
    const leave = endCutIns;
    if (!leave) return;
    // The original selection cards rise before DropTable plays both face_out timelines.
    const delay = reduced() ? 0 : hud.characterChange?.animation?.openMs ?? 500;
    void wait(delay, signal).then(() => {
      if (!signal.aborted && isCurrent() && endCutIns === leave) void closeMoveCutIns();
    });
  }

  function presentMoveHeals() {
    const turn = visibleTurn;
    const receipts = observedMoveHeals.get(turn) ?? [];
    const live = () => !signal.aborted && isCurrent() && visibleTurn === turn
      && !['uncertain', 'closed'].includes(latest.phase);
    for (const { side, amount, recoveryCardId } of receipts.slice(presentedHealCount)) {
      presentedHealCount += 1;
      const placement = recoveryCardId && move.cardPlacement(recoveryCardId);
      moveHealPresentation = moveHealPresentation.then(async () => {
        if (placement) await placement;
        if (!live()) return;
        // Flash starts StandChara's thread while the queued HP gauge and digits are still updating.
        const effectSignal = standEffectScopes.get(side);
        if (effectSignal) void playHealVoiced({ side, amount, battle, signal: effectSignal }).catch(() => false);
        const indicator = healthIndicators.find(([name]) => name === side)?.[1];
        const hp = Number(indicator?.dataset.hp);
        const max = Number(indicator?.dataset.max);
        if (Number.isInteger(hp) && Number.isInteger(max)) await updateHp({ [side]: Math.min(max, hp + amount) });
      });
    }
    return moveHealPresentation;
  }

  async function settleMoveTable() {
    await presentMoveHeals();
    if (signal.aborted || !isCurrent()) return false;
    // QuestView drains the last confirmed play's hand animation before its next command.
    await Promise.all([covered.settled(), move.placementsSettled(), move.discardsSettled()]);
    return !signal.aborted && isCurrent();
  }

  function applyMoveDistance(distance, announceMiddle = false) {
    const changed = Number(battle.dataset.distance) !== distance;
    const name = rangeNames[distance - 1];
    const timeline = hud.rangeAnimation?.[name];
    if (!changed && !(announceMiddle && name === 'middle' && timeline)) return;
    range?.remove();
    range = sprite(rangeLayer, timeline?.frames.find(Boolean) ?? hud.range?.[name]);
    range?.classList.add('quest-battle-range');
    // RangeImage advances its authored frames alongside the actors' move.
    if (range && timeline) void playFrames(range, timeline, signal, true);
    if (!changed) return;
    battle.dataset.distance = String(distance);
    const originals = standees.querySelectorAll('[data-stand-offset-x]:not([data-fog-copy])');
    return moveStands(originals, distance, signal, distanceArt);
  }

  function queueMoveDistance(distance) {
    if (visibleTurn === restoredMoveTurn || queuedMoveDistance === distance) return;
    queuedMoveDistance = distance;
    const turn = visibleTurn;
    // Original SC70 starts its public distance tween before SC48 opens the table.
    moveDistanceStart = moveDistanceStart.then(async () => {
      if (!await settleMoveTable() || visibleTurn !== turn || ['uncertain', 'closed'].includes(latest.phase)) return;
      await moveSettlementLead();
      if (signal.aborted || !isCurrent() || visibleTurn !== turn) return;
      // Duel.setDistance also announces an unchanged middle distance for the public Move command.
      moveDistanceAnimation = applyMoveDistance(distance, true) ?? moveDistanceAnimation;
    });
  }

  // QuestView/GameView queue the Move settlement's bonus notice (BonusMessScene's show and vanish tweens) and the start
  // of the feat clip (FeatClip's ShowThread) ahead of the feat's extra draw, the SC70 distance tween and the SC48 reveal.
  async function moveSettlementLead() {
    await bonusTail.catch(() => {});
    if (signal.aborted || !isCurrent()) return;
    await featPlayback.play(liveFeats().used, visibleTurn, null);
  }

  async function presentMove(result) {
    if (presentedMove) return;
    presentedMove = true;
    battle.dataset.moveResult = 'revealing';
    main.querySelector('#quest-battle-move-result')?.remove();
    const receipt = output(main, 'quest-battle-move-result', 'sr-only', 0, 0);
    receipt.dataset.turn = String(visibleTurn);
    receipt.dataset.distance = String(result.distance);
    receipt.dataset.playerInitiative = String(result.playerInitiative);
    receipt.dataset.playerPower = String(result.playerPower);
    receipt.dataset.opponentPower = String(result.opponentPower);
    receipt.dataset.playerLocked = String(result.playerLocked);
    receipt.dataset.opponentLocked = String(result.opponentLocked);
    receipt.value = `${['近距離', '中距離', '遠距離', '距離不明'][result.distance - 1] ?? ''}，${result.playerInitiative ? '我方先攻' : '對手先攻'}`;
    status.value = receipt.value;
    if (result.healing) {
      for (const [side] of healthIndicators) {
        const amount = result.healing[side];
        if (!Number.isInteger(amount) || amount <= 0) continue;
        receipt.dataset[`${side}Healing`] = String(amount);
      }
    }
    if (!await settleMoveTable()) return;
    // CharaCard#finish_joker_feat sends SC101 ahead of the feat bonus and use, and QuestView runs DeckArea.initDeck
    // from that packet before the next command: the stock grows before the bonus notice and the feat cut-in.
    for (const { count } of result.deckAdditions ?? []) {
      await deck.rebuild(count, signal);
      if (signal.aborted || !isCurrent()) return;
    }
    await moveSettlementLead();
    if (signal.aborted || !isCurrent()) return;
    await moveDistanceStart;
    if (signal.aborted || !isCurrent()) return;
    // HP changes after SC47 (stage 1.5, a poison tick) play here, ahead of the SC48 reveal.
    reachStage(visibleTurn, 1.5, { field: false });
    await phaseHpTail;
    if (signal.aborted || !isCurrent()) return;
    hands.opponentTable.hidden = false;
    // Duel.determineMovePhase (SC48): the initiative line unless a heal in the last Move result marked the stay heal.
    if (result.playerInitiative && !stayHealDone) charaVoice(VOICE_SITUATION.initiative, 0, 0, VOICE_METHOD.exclusive);
    stayHealDone = false;
    moveDetermined = true;
    // FoeHand's opening thread keeps its final pause even when no opponent cards were placed.
    await Promise.all([
      revealMoveCards(hands, result, signal, { holdEmptyOpponent: true, openPlayer: audience, cardValues: latest.cardValues }),
      featPlayback.play(liveFeats().used, visibleTurn, null),
    ]);
    if (signal.aborted || !isCurrent()) return;
    await showMoveArrows(battle, hud.movePresentation, result, signal);
    if (signal.aborted || !isCurrent()) return;
    battle.dataset.moveResult = 'sweeping';
    await sweepQuestTableCards(hands, result, { signal, isCurrent, animate, wait });
    if (signal.aborted || !isCurrent()) return;
    // SC18/SC48 enqueue another Duel.setDistance after the reveal and sweep.
    const shift = visibleTurn === restoredMoveTurn ? undefined : applyMoveDistance(result.distance, true) ?? moveDistanceAnimation;
    battle.dataset.initiative = result.playerInitiative ? 'player' : 'opponent';
    const change = latest.characterChange ?? latest.lastCharacterChange;
    const approachingChange = latest.direction === 3 || (change?.kind === 'movement' && change.turn === visibleTurn);
    await Promise.all([shift, approachingChange ? undefined : closeMoveCutIns()]);
    if (!signal.aborted && isCurrent()) {
      hands.playerTable.hidden = true;
      hands.opponentTable.hidden = true;
      controls.hidden = true;
      showTable('blank');
      battle.dataset.moveResult = 'settled';
      moveDetermined = false;
      releaseMoveLines();
      reachStage(visibleTurn, 2);
      advance();
    }
  }

  function showTable(state, crossfade = true) {
    if (table.dataset.tableState === state) return;
    table.dataset.tableState = state;
    tableLoop?.cancel();
    tableLoop = undefined;
    for (const node of [...table.children]) {
      if (!crossfade || reduced() || node.hasAttribute('data-table-exiting')) releaseBattleLayer(node);
      else {
        node.dataset.tableExiting = '';
        void animate(node, [{ opacity: getComputedStyle(node).opacity }, { opacity: 0 }], 180, signal).then(() => releaseBattleLayer(node));
      }
    }
    const { layers = [], animation } = hud.table?.[state] ?? {};
    for (const [index, tableArt] of layers.entries()) {
      if (index === 0 && tableArt.width === 760) {
        const timeline = animation?.layerIndex === index && !reduced() ? animation : undefined;
        tableLoop = createBattleRibbon(art, tableArt, timeline);
        table.append(tableLoop.canvas);
        if (crossfade) void animate(tableLoop.canvas, [{ opacity: 0 }, { opacity: 1 }], 180, signal);
        continue;
      }
      const image = sprite(table, tableArt);
      if (tableArt.blend) {
        image.style.mixBlendMode = tableArt.blend;
        if (tableArt.x === 0) image.dataset.tableEdge = 'player';
        if (tableArt.x + tableArt.width === 760) image.dataset.tableEdge = 'opponent';
      }
      if (crossfade) void animate(image, [{ opacity: 0 }, { opacity: 1 }], 180, signal);
    }
  }

  function showPhase(key, playEntrance = true) {
    if (phaseSprites.dataset.phaseKey === key) return;
    phaseSprites.replaceChildren();
    phaseSprites.dataset.phaseKey = key;
    // PhaseImage plays one authored timeline and stops on its last frame.
    const timeline = hud.phaseAnimation?.[key];
    if (playEntrance && timeline?.frames?.length && !reduced()) void runFrames(phaseSprites, timeline, signal);
    else sprite(phaseSprites, hud.phase?.[key]);
  }

  function updateCombat(source) {
    if (!source || !isCurrent()) return;
    if (scene && source.phase !== recordedExchangePhase) {
      recordedExchangePhase = source.phase;
      const step = { attack: 'battle-attack', defense: 'battle-defense', resolving: 'battle-resolving' }[source.phase];
      if (step) recordQuestDiagnostic(step);
    }
    const key = source.key ?? `${source.turn}:${source.index}`;
    if (typeof source.playerAttacks === 'boolean') {
      stopTimer?.();
      stopTimer = undefined;
    }
    if (!combatView) {
      const active = { key, turn: source.turn, index: source.index, settled: false };
      let shownOpponent;
      const shownWatchRows = new Map();
      combatView = active;
      const live = () => !signal.aborted && combatView === active && isCurrent();
      async function revealWatchCards(reveal, refresh = false) {
        await Promise.all([covered.settled(), move.discardsSettled(), move.placementsSettled()]);
        const cardValues = latest.cardValues ?? [];
        const rows = [
          ['player', hands.playerTable, reveal.playerCards, reveal.playerLocked],
          ['opponent', hands.opponentTable, reveal.opponentCards, reveal.opponentLocked],
        ];
        // Watch SC23/25 opens the host first. SC26 refreshes card data and starts the sweep without a new flip.
        for (const [side, table, cards, locked] of rows) {
          if (!live()) return;
          table.hidden = false;
          const values = locked ? [] : cardValues.filter(({ id }) => cards.some(card => card.id === id));
          const key = JSON.stringify(locked ? [true, cards.length] : [false, cards, values]);
          const prior = shownWatchRows.get(side);
          if (prior?.key === key && Array.from(table.children).every((node, i) => node === prior.nodes[i])
              && table.children.length === prior.nodes.length) {
            if (!refresh && !reduced()) await wait(300, signal);
            continue;
          }
          await revealMoveCards(hands, reveal, signal, { sides: side, openPlayer: true, watchTable: true, refresh, cardValues });
          shownWatchRows.set(side, { key, nodes: Array.from(table.children) });
        }
      }
      async function hideTableArtwork() {
        // An already blank or hidden spectator table has no fade to wait for.
        if (!audience || (table.childElementCount > 0 && getComputedStyle(table).opacity === '1')) {
          await animate(table, [{ opacity: 1 }, { opacity: 0 }], 200, signal);
        }
        if (live()) showTable('blank', false);
      }
      reachStage(active.turn, 1 + 2 * active.index);
      // fluid2: the dice textures decode before the first roll.
      prepareQuestDiceRoll(signal);
      active.view = createQuestBattleExchange(battle, {
        signal, isCurrent, assets: hud.combat, status, hands, move, combatControls, showPhase, layer, sprite, place, animate, wait,
        // DuelTable brings the status tables on with each drop phase and off when the battle points are determined.
        showTable(state, keepArtwork) {
          if (keepArtwork) return;
          showTable(state);
          return buffs.setShown(state !== 'blank');
        },
        hideDropTable: scene || matchPlay ? () => Promise.all([hideTableArtwork(), buffs.setShown(false)]) : undefined,
        presentBuff: buffs.present,
        async playResolutionDeal(step) {
          resolutionDeals.add(step.sequence);
          if (!live()) return;
          battle.dataset.extraDealSequence = String(step.sequence);
          markExtraDeal(key, 'dealing');
          const metadata = await revealHandBatch(hands, step, drawing.signal, {
            audience, onDeal: deck.deal, covered, opponentCount: step.opponentCountBefore, newOpponentCount: step.opponentDrawCount,
            cardValues: latest.cardValues,
          });
          if (live()) {
            move.attach(metadata);
            markExtraDeal(key, 'settled');
          }
        },
        presentBonus(sequence) {
          bonuses.present(sequence);
          return bonusTail;
        },
        cutIn: side => showMoveCutIns(battle, hud.movePresentation, actors, signal, side, stands, transformedFaces()),
        fadeResultTimer: Boolean(scene || matchPlay),
        holdOpeningInput: Boolean(matchPlay && !audience && !raidBoss),
        startTimer: (onTimeout, revealFromHidden, onRevealed) =>
          startMoveTimer(main, hud.time, signal, onTimeout, true, audience, revealFromHidden, showRestoredTimer(onRevealed), readClock),
        loadDiceArt: () => battleExchangeArt(signal), playDiceRoll: playQuestDiceRoll,
        playFeats: feat => featPlayback.play([feat], feat.turn, key),
        playHit: playQuestHitEffect, playHeal: playHealVoiced, getEffectSignal: standEffectScopes.get,
        onDamage: ({ side, nonHostile, health }) => damageVoice(side, nonHostile, health.player, health.opponent),
        playAttackPose: playQuestAttackPose, cardPlacement: move.cardPlacement,
        playTransform: event => presentTransform(event, active),
        playTransformCinematic: event => presentTransformCinematic(event, active),
        onSettled() {
          if (combatView !== active) return;
          active.settled = true;
          reachStage(active.turn, 2 + 2 * active.index);
          advance();
        },
        updateHp,
        initialHp: Object.fromEntries(healthIndicators.map(([side, indicator]) => [side, Number(indicator?.dataset.hp)])),
        drawOpponent: count => {
          if (count !== undefined) hands.opponentTable.hidden = false;
          const current = latest.exchange;
          const currentKey = current?.key ?? `${current?.turn}:${current?.index}`;
          covered.draw(currentKey === key ? latest.opponentHandCount : null, count);
        },
        matchPlay,
        revealWatchDropCards: audience ? revealWatchCards : undefined,
        // QuestServer opens the foe's cards in each drop-finish command, as GameServer does.
        revealOpponentCards: async reveal => {
          await covered.settled();
          if (!live()) return;
          hands.opponentTable.hidden = false;
          await revealMoveCards(hands, reveal, signal, { sides: 'opponent', holdEmptyOpponent: true, openPlayer: audience, cardValues: latest.cardValues });
          shownOpponent = opponentRevealKey(reveal);
        },
        revealCards: async reveal => {
          const placements = matchPlay ? move.placementsSettled() : undefined;
          await Promise.all([covered.settled(), move.discardsSettled(), placements]);
          if (!live()) return;
          hands.opponentTable.hidden = false;
          const spent = new Set(reveal.playerCards.map(({ id }) => id));
          for (const card of Array.from(hands.player.children)) if (spent.has(Number(card.dataset.cardId))) card.remove();
          if (audience) await revealWatchCards(reveal, true);
          else {
            const sides = shownOpponent === opponentRevealKey(reveal) ? 'player' : 'both';
            await revealMoveCards(hands, reveal, signal, { sides, cardValues: latest.cardValues });
          }
        },
      });
      covered.draw(null, 0, false);
      syncExtraDealInput();
      move.beginCombat(key);
    }
    const active = combatView;
    if (advanceExtraDeal(key, source.phase)) {
      active.view.holdCardDeal(source);
      const count = source.opponentTableCount;
      if (!holdingOpponentChanceTable(key) && Number.isSafeInteger(count)) {
        hands.opponentTable.hidden = false;
        // The defender's Chance adds to their hand without covering the attack cards opened at SC52.
        const revealedAttack = (!matchPlay || audience) && source.playerAttacks === false ? source.attackCards : null;
        if (!retainsOpponentReveal(hands.opponentTable, revealedAttack, count)) covered.draw(null, count, false);
      }
      return;
    }
    const pointLines = defencePointLines.get(key);
    if (pointLines) {
      defencePointLines.delete(key);
      for (const write of pointLines) active.view.queueLine(undefined, write, true);
    }
    active.view.update({ ...latest, feats: liveFeats(), exchange: source, result: observedMoves.get(source.turn) ?? latest.result });
    if (!active.settled && !active.waitingForSkills && skillPresentation.waiting(active.key)) {
      active.waitingForSkills = true;
      void active.view.whenPresented().then(presented => {
        active.waitingForSkills = false;
        if (presented && combatView === active && !signal.aborted && isCurrent()) skillPresentation.release(active.key);
      });
    }
  }

  function archiveCombat() {
    const { view, key, turn: oldTurn, index } = combatView;
    archivedCombat.push(view.archive(oldTurn, index));
    if (archivedCombat.length > 2) releaseBattleLayer(archivedCombat.shift());
    observedExchanges.delete(key);
    combatView = undefined;
  }

  function connectMatchReward() {
    if (!matchPlay || matchReward || !latest.outcome?.duel) return;
    matchReward = readMatchReward?.();
    matchReward?.subscribe(() => {
      if (!signal.aborted && isCurrent()) updateDuelOutcome(latest.outcome);
    }, { signal });
  }

  function updateDuelOutcome(outcome) {
    if (scene && !recordedSettlement && (outcome.state === 'settled' || outcome.state === 'land-cleared')) {
      recordedSettlement = true;
      recordQuestDiagnostic('battle-settled');
    }
    const reward = currentReward();
    const outcomeState = matchPlay && reward?.phase === 'claimed' ? 'settled'
      : matchPlay && reward?.phase === 'uncertain' ? 'uncertain' : outcome.state;
    battle.dataset.outcomeState = outcomeState;
    duelResult?.setLevelUp?.(outcome.receipt, outcome.state);
    duelResult?.setReward(reward);
    duelResult?.setCanReturn(canLeaveResult());
    if (!resultStatus) return;
    resultStatus.value = {
      'awaiting-settlement': '正在等待任務結算確認。',
      uncertain: matchPlay ? '無法確認對戰結算。' : '無法確認任務結算。',
      'bonus-pending': '正在等待獎勵結算。',
    }[outcomeState] ?? '';
    resultStatus.className = outcomeState === 'uncertain' ? 'quest-battle-status' : 'sr-only';
  }

  async function leaveBattleHud(fromBlack = false) {
    const pieces = [...stagePieces.children, ...field.querySelectorAll(':scope > .quest-battle-layer'), ...Array.from(battle.children)
      .filter(node => node !== field && node.id !== 'quest-map-battle-title')];
    for (const node of pieces) node.inert = true;
    chromeLeft = true;
    if (fromBlack) {
      // Many HUD pieces span the whole viewport. Fade one solid surface on phones
      // instead of promoting all those overlapping layers at once.
      const cover = document.createElement('div');
      Object.assign(cover.style, { position: 'absolute', inset: '0', margin: '0', zIndex: '100', background: '#000' });
      battle.append(cover);
      try {
        await animate(cover, [{ opacity: 0 }, { opacity: 1 }], 300, signal);
      } finally {
        cover.remove();
      }
      if (signal.aborted || !isCurrent()) return false;
      for (const node of pieces) node.hidden = true;
    } else {
      await Promise.all([passiveBadges?.setShown(false), buffs.leave(), ...pieces.map(async node => {
        await leaveHudPiece(node, signal);
        if (!signal.aborted) node.hidden = true;
      })]);
    }
    if (signal.aborted || !isCurrent()) return false;
    if (releaseHud) {
      releaseHud();
      for (const node of pieces) releaseBattleLayer(node);
    } else showTable('blank', false);
    return true;
  }

  async function presentWatchFinish({ end, winnerName, roomOut, aborted }) {
    drawing?.controller.abort();
    onBattleFinish?.();
    void closeMoveCutIns();
    renderedState = 'terminal';
    battle.dataset.phase = 'terminal';
    battle.dataset.watchFinish = roomOut ? 'room-out' : aborted ? 'aborted' : 'finished';
    status.value = '';
    stopTimer?.();
    combatControls.hidden = controls.hidden = true;
    move.setCombatRole(undefined);
    watchAvatar?.disable();
    setOpponentInspectionEnabled(false);
    if (signal.aborted || !isCurrent()) return;
    // GameView.watchFinishGame and abortGame run bringAllOff too, with its draw line.
    if (shownHp('player') > 0 && shownHp('opponent') > 0) charaVoice(VOICE_SITUATION.draw, 0, 0, VOICE_METHOD.additional);
    standEffectScopes.clear();
    if (!await leaveBattleHud()) return;
    if (!roomOut && !aborted && end) {
      transitionBattleLayout(battle, false, signal);
      if (signal.aborted || !isCurrent()) return;
      await playWatchResult(battle, { end, winnerName, signal });
      if (signal.aborted || !isCurrent()) return;
    }
    battle.dataset.watchFinish = 'returning';
    returnToMap?.();
  }

  async function presentDuelResult() {
    if (audience) return presentWatchFinish(latest.outcome.duel);
    // SC41 right after a dead character change (the turn-18 limit): Flash queues endGame behind the change's
    // view sequence, so the 1.5 s pause and the bring-off start once the new character stands.
    const changing = characterPresentation;
    if (changing && !changing.settled) await changing.done.catch(() => {});
    if (signal.aborted || !isCurrent()) return;
    // QuestView, GameView and RaidView.bringAllOff: with both characters standing the draw line joins the list.
    if (shownHp('player') > 0 && shownHp('opponent') > 0) charaVoice(VOICE_SITUATION.draw, 0, 0, VOICE_METHOD.additional);
    drawing?.controller.abort();
    if (scene) recordQuestDiagnostic('battle-result-opening');
    onBattleFinish?.();
    void closeMoveCutIns();
    renderedState = 'terminal';
    battle.dataset.phase = 'terminal';
    stopTimer?.();
    combatControls.hidden = controls.hidden = true;
    move.setCombatRole(undefined);
    if (!reduced()) await wait(1500, signal);
    if (signal.aborted || !isCurrent()) return;
    setOpponentInspectionEnabled(false);
    standEffectScopes.clear();
    if (scene) recordQuestDiagnostic('battle-hud-leaving');
    const fromBlack = Boolean(scene && !reduced() && (navigator.standalone ||
      matchMedia('(pointer: coarse), (display-mode: standalone)').matches));
    if (!await leaveBattleHud(fromBlack)) return;
    openDuelResult(actors.player.cardId, fromBlack);
    if (scene) recordQuestDiagnostic('battle-result-mounted');
  }

  function openDuelResult(playerCardId, fromBlack = false) {
    // The Quest HUD is already disposed. Settlement and reward controls must
    // remain live until the player returns to the map.
    const signal = resultSignal;
    const { duel, receipt } = latest.outcome;
    transitionBattleLayout(battle, false, signal);
    if (signal.aborted || !isCurrent()) return;
    connectMatchReward();
    duelResult = mountQuestDuelResult(battle, {
      outcome: duel, receipt, settlementState: latest.outcome.state, playerCardId, signal, canReturn: canLeaveResult(), fromBlack,
      onSound: onBattleSound, reward: currentReward(), loadCards,
      // GameServer has no item-used notice; its errors still go through BaseCtrl#errorAlert.
      onAlert: matchPlay ? (kind, ...rest) => kind !== 'quest-reward-item-used' && onAlert?.(kind, ...rest) : onAlert, readRewardLevel,
      openingPortrait: stands?.[playerCardId]?.opening, readNextGrowth, subscribeNextGrowth,
      onReturn: () => !signal.aborted && isCurrent() && canLeaveResult() && returnToMap?.(),
      runRewardAction(action, rewardRound, inventoryId) {
        if (signal.aborted || !isCurrent()) return false;
        const options = { signal, encounterKey: encounter.key, rewardRound };
        if (matchPlay) {
          if (!matchReward) return false;
          if (action === 'next') return matchReward.next(options);
          if (action === 'high' || action === 'low') return matchReward.guess(action, options);
          if (action === 'item-use') return matchReward.useItem(inventoryId, options);
          if (action === 'get' || action === 'exit') return matchReward.take(options);
          return false;
        }
        if (action === 'next') return scene.nextBattleReward(options);
        if (action === 'high' || action === 'low') return scene.guessBattleReward(action, options);
        if (action === 'item-use') return scene.useBattleRewardItem(inventoryId, { ...options, mapIndex });
        return scene.takeBattleReward(options);
      },
    });
    resultStatus = output(layer(battle, 'quest-battle-settlement-message', 50), 'quest-battle-settlement-status', 'sr-only', 178, 24);
    resultStatus.setAttribute('role', 'status');
    battle.querySelector('#quest-battle-result')?.setAttribute('aria-describedby', resultStatus.id);
    scene?.subscribe(({ adventure }) => {
      if (signal.aborted || !isCurrent() || !adventure?.battle?.outcome?.duel) return;
      latest = adventure.battle;
      updateDuelOutcome(latest.outcome);
    }, { signal });
    updateDuelOutcome(latest.outcome);
  }

  function paint(phase) {
    if (phase === renderedState || signal.aborted) return;
    if (scene && (phase === 'draw' || phase === 'move')) recordQuestDiagnostic(`battle-${phase}`);
    renderedState = phase;
    battle.dataset.phase = phase;
    status.value = { preparing: '正在等待戰鬥確認。', draw: '抽牌階段', move: '移動階段',
      committing: '正在等待移動確認。', settling: '正在結算移動。', moved: '移動已結算。',
      uncertain: drawn ? '無法確認移動操作。' : '無法確認就緒結果。', closed: '戰鬥連線已結束。' }[phase] ?? '';
    status.className = phase === 'uncertain' ? 'quest-battle-status' : 'sr-only';
    controls.hidden = !['move', 'committing', 'settling', 'moved'].includes(phase);
    if (drawDone && phase !== 'draw') drawDone.hidden = true;
    const phaseArt = { move: 'mov', committing: 'mov', settling: 'mov', moved: 'mov' }[phase] ?? 'blk';
    showPhase(phaseArt, phase === 'move' && !stopTimer);
    const showsMove = ['move', 'committing', 'settling', 'moved'].includes(phase);
    const tableState = showsMove ? encounter.duel.multi ? 'mov3on3' : 'mov' : 'blank';
    showTable(tableState);
    if (phase === 'settling' || phase === 'moved') stopTimer?.freeze?.();
    else if (!['move', 'committing'].includes(phase)) {
      stopTimer?.();
      stopTimer = undefined;
    } else if (phase === 'move' && !stopTimer) {
      move.beginMove(visibleTurn);
      endCutIns = showMoveCutIns(battle, hud.movePresentation, actors, signal, undefined, stands, transformedFaces());
      fieldEvents.reach(visibleTurn, 1);
      // DuelTable attaches the Move hand and Done callbacks after the timer and DropTable entrance threads.
      const turn = visibleTurn;
      stopTimer = startMoveTimer(main, hud.time, signal, move.onTimeout, false, audience, true,
        showRestoredTimer(() => move.finishMoveEntrance(turn)), readClock);
      if (!drawing?.restating) playQuestBattleEffect('phase', signal);
    }
  }

  function startDraw(turnNumber, restore = false) {
    drawing?.controller.abort();
    playingExtraDeal = undefined;
    const controller = new AbortController();
    drawing = { turn: turnNumber, controller, signal: AbortSignal.any([signal, controller.signal]),
      nextStep: 0, pending: false, eventDrawn: false, badges: null, newOpponentCount: 0, metadata: new Map(),
      restating: restatingDraw };
    restatingDraw = false;
    visibleTurn = turnNumber;
    for (const write of turnLines.splice(0)) write();
    reachStage(turnNumber, 0);
    for (const [key, exchange] of observedExchanges) if (exchange.turn < turnNumber) observedExchanges.delete(key);
    for (const priorTurn of observedMoves.keys()) if (priorTurn < turnNumber) observedMoves.delete(priorTurn);
    for (const priorTurn of observedMoveDistances.keys()) if (priorTurn < turnNumber) observedMoveDistances.delete(priorTurn);
    for (const priorTurn of observedMoveHeals.keys()) if (priorTurn < turnNumber) observedMoveHeals.delete(priorTurn);
    drawn = false;
    presentedMove = false;
    presentedHealCount = 0;
    moveHealPresentation = Promise.resolve();
    queuedMoveDistance = undefined;
    moveDistanceStart = Promise.resolve();
    moveDistanceAnimation = undefined;
    moveTransformation = undefined;
    endCutIns = undefined;
    delete battle.dataset.moveResult;
    delete battle.dataset.moveStartedAt;
    delete battle.dataset.initiative;
    delete battle.dataset.exchangeIndex;
    delete battle.dataset.exchangePhase;
    delete battle.dataset.combatRole;
    delete battle.dataset.playerAttacks;
    delete battle.dataset.characterChangeKind;
    delete battle.dataset.characterChangePresentation;
    main.querySelector('#quest-battle-move-result')?.remove();
    battle.dataset.turn = String(turnNumber);
    delete battle.dataset.readyTurn;
    battle.dataset.drawState = 'awaiting-cards';
    delete battle.dataset.drawStep;
    delete battle.dataset.drawCommand;
    delete battle.dataset.drawStepState;
    delete battle.dataset.extraDealState;
    delete battle.dataset.extraDealSequence;
    delete battle.dataset.extraDealExchangeKey;
    delete battle.dataset.extraDeckRebuildSequence;
    paintTurn(turnNumber);
    if (restore) return;
    const gameDraw = matchPlay && latest.draw?.turn === turnNumber ? latest.draw : null;
    if (gameDraw?.handBefore) {
      // SC13's surviving hand stays authoritative even when SC14–SC16 arrive during the previous sweep.
      move.beginDraw(turnNumber, gameDraw.handBefore);
      covered.draw(gameDraw.opponentCountBefore, 0, false);
    } else {
      const draw = latest.ready?.turn === turnNumber ? latest.ready : null;
      const incoming = new Set(draw ? [...draw.action.cards, ...draw.event.cards].map(({ id }) => id) : []);
      move.beginDraw(turnNumber, (latest.hand ?? []).filter(({ id }) => !incoming.has(id)));
    }
    paint('draw');
    updatePassivePresentation();
  }

  function advanceDraw(source) {
    const current = drawing;
    if (!current || source?.turn !== current.turn || drawn || current.signal.aborted) return;
    const ready = source.status === 'complete' && latest.ready?.turn === current.turn;
    if (ready) battle.dataset.readyTurn = String(current.turn);
    if (current.pending) return;
    const step = source.steps[current.nextStep];
    if (!step) {
      if (!current.eventDrawn) return;
      if (!ready) {
        battle.dataset.drawState = 'awaiting-move';
        return;
      }
      drawn = true;
      // The Move phase start (its faces) comes first in the view sequence: traps and transforms follow it in paint.
      reachStage(current.turn, 1, { field: false });
      syncExtraDealInput();
      move.attach(current.metadata);
      battle.dataset.drawState = 'settled';
      updatePassivePresentation();
      syncDeckReset();
      if (current.restating) restatement?.resolve();
      return;
    }
    current.pending = true;
    current.badges ??= source.passiveBaseline;
    const drawSignal = current.signal;
    const live = () => !drawSignal.aborted && isCurrent() && drawing === current;
    battle.dataset.drawState = 'dealing';
    battle.dataset.drawStep = String(current.nextStep + 1);
    battle.dataset.drawCommand = String(step.command);
    battle.dataset.drawStepState = 'playing';
    if (isActionRefill(step.command)) {
      syncHandSlots(latest.cardsMax);
      deck.startDeal();
      if (!current.restating) {
        showPhase('drw');
        showTable('drw_act');
        playQuestBattleEffect('phase', drawSignal);
      }
      void buffs.setShown(true);
      if (drawDone) drawDone.hidden = false;
    }
    async function presentStep() {
      if (step.command === 101) {
        await deck.rebuild(step.count, drawSignal, current.restating);
      } else if (step.command === 115 || step.command === 116) {
        if (current.badges) current.badges = applyDrawBadge(current.badges, step);
        updatePassivePresentation();
      } else {
        current.newOpponentCount += step.opponentDrawCount;
        const metadata = await revealHandBatch(hands, step, drawSignal, {
          audience, onDeal: deck.deal, covered, opponentCount: source.opponentCountBefore, newOpponentCount: current.newOpponentCount,
          cardValues: latest.cardValues, instant: current.restating,
        });
        if (live()) for (const [id, definition] of metadata) current.metadata.set(id, definition);
      }
      if (!live()) return;
      if (isEventRefill(step.command)) current.eventDrawn = true;
      current.nextStep += 1;
      current.pending = false;
      battle.dataset.drawStepState = 'settled';
      advance();
    }
    void presentStep();
  }

  function nextExtraPresentation(exchangeKey) {
    const current = step => step.turn === visibleTurn && step.exchangeKey === exchangeKey;
    // A deal inside the exchange resolution plays from the exchange's own queue (playResolutionDeal).
    const resolution = step => step.presentationOrder !== undefined
      && (resolutionDeals.has(step.sequence) || (combatView?.key ?? null) === step.exchangeKey);
    const deal = latest.extraDeals?.find(step => current(step) && step.sequence > extraDealSequence && !resolution(step));
    const build = latest.extraDeckRebuilds?.find(step => current(step) && step.sequence > extraDeckRebuildSequence);
    // Link the two receipt streams without letting a later rebuild overtake an already queued deal.
    if (build && (!deal || build.sequence <= (deal.deckRebuildSequence ?? 0))) return build;
    return deal;
  }

  function waitingForOwnExtraDeal(exchangeKey) {
    return latest.dealPending === true && (latest.exchange?.key ?? null) === exchangeKey;
  }

  function waitingForExtraDeal(exchangeKey) {
    const pending = latest.opponentDealPending;
    return waitingForOwnExtraDeal(exchangeKey) || (pending?.turn === visibleTurn && pending.exchangeKey === exchangeKey);
  }

  function holdingOpponentChanceTable(exchangeKey) {
    const step = nextExtraPresentation(exchangeKey);
    return step?.revealedOpponentCardId !== undefined ||
      (step?.useSequence === null && (step.command === 101 || step.deckRebuildSequence !== undefined));
  }

  function markExtraDeal(exchangeKey, state) {
    battle.dataset.extraDealState = state;
    if (exchangeKey === null) delete battle.dataset.extraDealExchangeKey;
    else battle.dataset.extraDealExchangeKey = exchangeKey;
  }

  function syncExtraDealInput() {
    const key = combatView?.key ?? null;
    const phase = key === null ? latest.phase : observedExchanges.get(key)?.phase;
    const active = drawn && !['uncertain', 'closed'].includes(phase) && !['uncertain', 'closed'].includes(latest.phase);
    const step = active ? nextExtraPresentation(key) : undefined;
    const foeRebuild = step?.command === 101 && step.useSequence === null;
    const state = step && !foeRebuild ? 'dealing'
      : active && waitingForOwnExtraDeal(key) ? 'awaiting-cards' : undefined;
    move.setDealState(state);
    if (active && !step && waitingForExtraDeal(key)) markExtraDeal(key, 'awaiting-cards');
    move.update(latest);
  }

  function advanceExtraDeal(exchangeKey, phase = latest.phase) {
    if (['uncertain', 'closed'].includes(phase) || ['uncertain', 'closed'].includes(latest.phase)) {
      playingExtraDeal?.abort();
      playingExtraDeal = undefined;
      return false;
    }
    if (playingExtraDeal) return true;
    const step = nextExtraPresentation(exchangeKey);
    if (!step) return waitingForExtraDeal(exchangeKey);
    const controller = new AbortController();
    playingExtraDeal = controller;
    const drawSignal = AbortSignal.any([drawing.signal, controller.signal]);
    const live = () => !drawSignal.aborted && isCurrent() && playingExtraDeal === controller && visibleTurn === step.turn
      && (combatView?.key ?? null) === exchangeKey;
    const rebuild = step.command === 101;
    if (rebuild) {
      battle.dataset.extraDeckRebuildSequence = String(step.sequence);
      markExtraDeal(exchangeKey, 'rebuilding');
    } else {
      battle.dataset.extraDealSequence = String(step.sequence);
      markExtraDeal(exchangeKey, 'consuming');
    }
    async function presentStep() {
      try {
        if (rebuild) {
          const count = step.opponentTableCountBefore;
          if (Number.isSafeInteger(count)) {
            hands.opponentTable.hidden = false;
            covered.draw(null, count, false);
          }
          await deck.rebuild(step.count, drawSignal);
          if (live() && Number.isSafeInteger(count)) {
            markExtraDeal(exchangeKey, 'consuming');
            await covered.sweepLast(count, { signal: drawSignal, live, animate, wait });
          }
          return;
        }
        if (step.revealedOpponentCardId !== undefined) {
          const count = step.opponentTableCountBefore;
          hands.opponentTable.hidden = false;
          covered.draw(step.opponentCountBefore, count);
          await covered.settled();
          if (live()) await covered.sweepLast(count, {
            signal: drawSignal, live, animate, wait, revealedId: step.revealedOpponentCardId, loadActionCards: actionCards,
          });
          return;
        }
        await move.cardUseSettled(step.useSequence);
        if (!live()) return;
        if (exchangeKey === null) {
          await moveSettlementLead();
          if (!live()) return;
        }
        markExtraDeal(exchangeKey, 'dealing');
        const metadata = await revealHandBatch(hands, step, drawSignal, {
          audience, onDeal: deck.deal, covered, opponentCount: step.opponentCountBefore, newOpponentCount: step.opponentDrawCount,
          cardValues: latest.cardValues,
        });
        if (live()) move.attach(metadata);
      } finally {
        if (live()) {
          if (rebuild) extraDeckRebuildSequence = step.sequence;
          else extraDealSequence = step.sequence;
          playingExtraDeal = undefined;
          markExtraDeal(exchangeKey, 'settled');
          syncExtraDealInput();
          advance();
        }
      }
    }
    void presentStep();
    return true;
  }

  function advance() {
    if (!latest || signal.aborted || !isCurrent()) return;
    const change = latest.characterChange;
    // A held spectator has no table to sweep: the selector opens once the restated hand is dealt.
    const presentable = latest.audienceHold ? holdDeal?.done === true : change?.kind === 'defeated'
      ? defeatedChange?.change.exchangeKey === change.exchangeKey && defeatedChange?.sweepState === 'settled'
      : battle.dataset.moveResult === 'settled';
    if (presentable && change && !change.closed) passiveBadges?.setShown(false);
    changeView?.update(latest, { presentable });
    const pickingPlayer = presentable && change?.playerDone === false && (change.kind === 'movement' || change.kind === 'defeated');
    const changingPlayer = characterPresentation?.turn === visibleTurn && !characterPresentation.settled
      && (characterPresentation.kind !== 'defeated' || defeatedChange?.change.playerDone === false);
    const outcome = latest.outcome;
    const battleInspectable = !['uncertain', 'closed'].includes(latest.phase)
      && latest.exchange?.phase !== 'uncertain';
    reserveTabs?.update(presentedRoster()?.player, pickingPlayer || changingPlayer || chromeLeft, {
      enabled: battleInspectable && !outcome?.duel && latest.phase !== 'terminal',
    });
    // SC41 can arrive during the final exchange. Flash keeps the foe card interactive until the HUD leaves.
    setOpponentInspectionEnabled(battleInspectable && (!terminalTask || opponentInspectionEnabled));
    if (outcome) updateDuelOutcome(outcome);
    if (terminalTask) return;
    if (phaseHpTail) {
      // The view sequence holds the next phase until the queued damage has shown.
      phaseHpResume ??= phaseHpTail.then(() => {
        phaseHpResume = null;
        advance();
      });
      return;
    }
    // WatchServer#scWatchDuelRoomOut and an aborted replay clear the queued presentation (commandClear).
    // A player's own duel aborted by the server (ERROR_GAME_ABORT) leaves the same way, under the Flash alert.
    if (outcome?.duel && (audience ? outcome.duel.roomOut || outcome.duel.aborted : outcome.duel.aborted === true)) {
      // Const.ERROR_STR[5] and [9].
      if (!audience && outcome.duel.code) onAlert?.('match-duel-aborted', outcome.duel.code === 9 ? '因為對手尚未準備完成，所以遊戲中止' : '遊戲中斷');
      terminalTask = presentWatchFinish(outcome.duel);
      return;
    }
    // A duel can also end outside an exchange (a status or skill damage at a phase start, the foe leaving), in a
    // Match as well: no exchange is left to play.
    if (!combatView && latest.phase === 'terminal' && outcome?.duel) {
      // Server.commandPush queues endGame behind the turn's refills, the Move start and its phase damage (a
      // knockout as Move starts), so their view sequences play out before the bring-off.
      if (drawing && !drawn && drawing.turn === visibleTurn && latest.draw?.turn === visibleTurn && !drawing.signal.aborted) {
        advanceDraw(latest.draw);
        if (!drawn) return;
        if (latest.ready?.turn === visibleTurn) paint('move');
        if (phaseHpTail) {
          phaseHpResume ??= phaseHpTail.then(() => {
            phaseHpResume = null;
            advance();
          });
          return;
        }
      }
      terminalTask = presentDuelResult();
      return;
    }
    if (combatView) {
      const active = combatView;
      const source = observedExchanges.get(active.key);
      updateCombat(source);
      if (!active.settled) return;
      if (active.transformUnavailable) return;
      skillPresentation.release(active.key);
      // WatchServer's SC92 can follow an exchange that already closed toward the next turn (the turn-18 limit).
      if ((source?.boundary === 'terminal' || (audience && latest.phase === 'terminal')) && outcome?.duel) {
        terminalTask = presentDuelResult();
        return;
      }
      const nextExchange = source?.boundary === 'next-attack' && observedExchanges.get(`${active.turn}:2`);
      if (nextExchange) {
        archiveCombat();
        updateCombat(nextExchange);
        return;
      }
      if (source?.boundary === 'character-change') {
        if (['uncertain', 'closed'].includes(latest.phase)) { paint(latest.phase); return; }
        if (!advanceDefeatedChange(active)) return;
      } else if (source?.boundary !== 'next-turn' || latest.turn !== visibleTurn + 1) return;
      archiveCombat();
      startDraw(latest.turn);
    }
    // A spectator who joined in an attack or defence drop phase. Flash deals the restated refill under the draw
    // band, moves the cards already dropped onto the table as their restated drops, and only then starts the phase.
    const joined = audience && !combatView && !drawn && (joinDeal || latest.phase === 'moved')
      ? Array.from(observedExchanges.values()).find(source => source.audienceJoin) : null;
    if (joined) {
      if (!joinDeal) {
        drawing?.controller.abort();
        drawing = undefined;
        visibleTurn = joined.turn;
        battle.dataset.turn = String(joined.turn);
        paintTurn(joined.turn);
        const state = joinDeal = { done: false };
        battle.dataset.audienceJoin = 'dealing';
        deck.startDeal();
        showPhase('drw');
        showTable('drw_act');
        playQuestBattleEffect('phase', signal);
        // The restated drops each took the first card of the hand, so they were dealt first.
        const cards = [...joined.battleTable, ...(latest.hand ?? [])].map(({ id, up }) => ({ id, up }));
        // FoeHand is dealt the restated count and then gives its first backs to the table, one per restated drop.
        const foeTable = Number.isSafeInteger(joined.opponentTableCount) ? joined.opponentTableCount : 0;
        const step = { command: 44, cards, opponentDrawCount: (latest.opponentHandCount ?? 0) + foeTable };
        void revealHandBatch(hands, step, signal, {
          onDeal: deck.deal, covered, opponentCount: 0, newOpponentCount: step.opponentDrawCount,
        }).then(metadata => {
          if (signal.aborted || !isCurrent() || joinDeal !== state) return;
          move.attach(metadata);
          state.done = true;
          advance();
        }, () => {});
        return;
      }
      if (!joinDeal.done) return;
      joinDeal = undefined;
      if (latest.deckReset && latest.deckReset.sequence !== shownDeckReset) {
        shownDeckReset = latest.deckReset.sequence;
        deck.reset(latest.deckReset.count);
      }
      drawn = true;
      presentedMove = true;
      paint('moved');
      controls.hidden = true;
      showTable('blank');
      battle.dataset.moveResult = 'settled';
      moveDetermined = false;
      releaseMoveLines();
      battle.dataset.audienceJoin = 'combat';
      if (Number.isSafeInteger(joined.opponentTableCount) && joined.opponentTableCount > 0) {
        hands.opponentTable.hidden = false;
        covered.draw(latest.opponentHandCount, joined.opponentTableCount);
      }
      reachStage(joined.turn, 2);
      updateCombat(joined);
      return;
    }
    // A spectator who joined in any other phase after the movement: the restated hand and counts show at once, as
    // Flash deals them from SC15, and the rest of that turn is followed without its table.
    if (holdDeal && !holdDeal.done) return;
    if (latest.audienceHold && !visibleTurn) {
      if (Number.isInteger(latest.turn) && battle.dataset.turn !== String(latest.turn)) {
        battle.dataset.turn = String(latest.turn);
        paintTurn(latest.turn);
      }
      const held = latest.hand ?? [];
      // Flash deals the restated refill from the stock under the draw band, as any refill, before the rest arrives.
      if (!holdDeal) {
        const state = holdDeal = { done: false };
        battle.dataset.audienceJoin = 'dealing';
        deck.startDeal();
        showPhase('drw');
        showTable('drw_act');
        playQuestBattleEffect('phase', signal);
        const step = { command: 44, cards: held.map(({ id, up }) => ({ id, up })), opponentDrawCount: latest.opponentHandCount ?? 0 };
        void revealHandBatch(hands, step, signal, {
          onDeal: deck.deal, covered, opponentCount: 0, newOpponentCount: step.opponentDrawCount,
        }).then(metadata => {
          if (signal.aborted || !isCurrent() || holdDeal !== state) return;
          move.attach(metadata);
          state.done = true;
          battle.dataset.audienceJoin = 'held';
          advance();
        }, () => {});
        return;
      }
      if (!holdDeal.done) return;
      presentHeldChange();
      const present = new Set(Array.from(hands.player.children, node => Number(node.dataset.cardId)));
      held.forEach((card, index) => {
        if (!present.has(card.id)) {
          playerCard(hands.player, { id: card.id, up: card.up, kind: card.event ? 'event' : 'action' }, index, held.length);
        }
      });
      move.beginDraw(latest.turn, held);
      covered.draw(latest.opponentHandCount, 0, false);
      // The restated drop phase brings the status tables on; nothing in this turn is presented step by step.
      if (battle.dataset.audienceHold !== 'true') {
        battle.dataset.audienceHold = 'true';
        void buffs.setShown(true);
      }
      reachStage(latest.turn ?? 0, 9);
      if (latest.deckReset && latest.deckReset.sequence !== shownDeckReset) {
        shownDeckReset = latest.deckReset.sequence;
        deck.reset(latest.deckReset.count);
      }
      return;
    }
    if (audience && !visibleTurn && holdDeal) presentHeldChange();
    if (!visibleTurn && Number.isInteger(latest.turn)) startDraw(latest.turn);
    if (['uncertain', 'closed'].includes(latest.phase)) {
      drawing?.controller.abort();
      void closeMoveCutIns();
      paint(latest.phase);
      return;
    }

    advanceDraw(latest.draw);
    if (!drawn || bufferedWatchMove) return;
    if (audience && renderedState === 'draw' && observedMoves.has(visibleTurn)) {
      // Draw's refill has settled. A queued SC19 must wait for SC17's Move entrance. DuelTable starts
      // DropTable and PhaseTimer's 300 ms entrance threads in parallel, and GameView waits before reading the next command.
      paint('move');
      bufferedWatchMove = wait(reduced() ? 0 : 300, drawing.signal);
      void bufferedWatchMove.then(() => {
        bufferedWatchMove = undefined;
        advance();
      });
      return;
    }
    if (advanceExtraDeal(null)) {
      if (renderedState === 'draw' && latest.phase === 'move') paint('move');
      if (!holdingOpponentChanceTable(null) && ['move', 'committing', 'settling'].includes(latest.phase)
          && Number.isSafeInteger(latest.opponentMoveCount)) {
        hands.opponentTable.hidden = false;
        covered.draw(null, latest.opponentMoveCount, false);
      }
      if (['settling', 'moved'].includes(latest.phase)) stopTimer?.freeze?.();
      return;
    }
    const publicDistance = observedMoveDistances.get(visibleTurn);
    if (publicDistance !== undefined) queueMoveDistance(publicDistance);
    const result = observedMoves.get(visibleTurn);
    if (result) {
      if (!presentedMove) {
        const source = observedExchanges.get(`${visibleTurn}:1`);
        // A knockout inside Ruby's move phase (a poison tick) transforms before SC48: Flash plays it before the result.
        if (source?.healthEvents.some(event => event.beforeMove) && !presentMoveTransformation(source)) return;
        paint('moved');
        void presentMove(result);
      } else if (battle.dataset.moveResult === 'settled') {
        const source = observedExchanges.get(restoreHand && initial.exchange?.turn === visibleTurn
          ? initial.exchange.key : `${visibleTurn}:1`);
        if (source?.boundary === 'terminal' && outcome?.duel) updateCombat(source);
        else {
          const { characterChange, lastCharacterChange } = latest;
          const change = characterChange ?? lastCharacterChange;
          const restoredChange = restoreHand && !characterChange && change?.turn === initial.lastCharacterChange?.turn;
          if (change?.kind === 'movement' && change.turn === visibleTurn && !restoredChange) {
            if (characterChange && !characterChange.closed) {
              if (battle.dataset.characterChangePresentation !== 'choosing') {
                battle.dataset.characterChangePresentation = 'choosing';
                changeOutVoice(characterChange);
                showTable('change');
                void buffs.setShown(false);
                queueChangeCutInExit();
              }
              return;
            }
            startCharacterPresentation(visibleTurn, 'movement');
            if (!characterPresentation.settled) return;
          }
          if (source?.boundary === 'character-change') {
            // A feat's self-damage can knock out an actor right after Move, before either exchange opens.
            if (defeatedChange?.change.exchangeKey === source.key) {
              if (['uncertain', 'closed'].includes(latest.phase)) { paint(latest.phase); return; }
              if (!advanceDefeatedChange(source)) return;
              startDraw(latest.turn);
              // The next turn's deal can already be complete; no later packet would start it.
              advance();
              return;
            }
            status.value = '等待角色更換。';
            return;
          }
          if (endCutIns && typeof source?.playerAttacks === 'boolean') void closeMoveCutIns()?.then(advance);
          if (moveCutInExit) return;
          // The Creator can replace a living actor immediately after Move on turn 18.
          if (!(restoreHand && source?.key === initial.exchange?.key) && !presentMoveTransformation(source)) return;
          if (latest.phase === 'character-change') {
            status.value = '等待角色更換。';
            return;
          }
          // Game 1vs1 uses the fixed actors confirmed by the opening; it has no roster switches.
          const current = matchPlay && !encounter.duel.multi ? actors : confirmedBattleActors(latest);
          if (current && ['player', 'opponent'].every(side => current[side].cardId === actors[side].cardId
            && current[side].index === actors[side].index)) updateCombat(source);
        }
      }
      return;
    }
    if (['move', 'committing', 'settling'].includes(latest.phase) && Number.isSafeInteger(latest.opponentMoveCount)) {
      hands.opponentTable.hidden = false;
      covered.draw(latest.opponentHandCount, latest.opponentMoveCount);
    }
    if (['move', 'committing', 'settling'].includes(latest.phase)) paint(latest.phase);
    if (['move', 'committing', 'settling'].includes(latest.phase)) void presentMoveHeals();
    if (Number.isFinite(latest.moveStartedAt)) battle.dataset.moveStartedAt = String(latest.moveStartedAt);
  }

  // Flash deals the restated hand from SC15 before SC94 resets DeckArea, so the stock waits for the deal to settle.
  function syncDeckReset() {
    if (!latest?.deckReset || latest.deckReset.sequence === shownDeckReset || !drawn || drawing?.turn !== latest.turn) return;
    shownDeckReset = latest.deckReset.sequence;
    deck.reset(latest.deckReset.count);
  }

  // BaseCardFrameScene.setTurn: the HUD shows the server's count, which a skill can move ahead of the turns played.
  function paintTurn(number) {
    shownTurn = number + (latest?.turnOffset ?? 0);
    turn.value = String(shownTurn);
    turnArt?.remove();
    turnArt = sprite(main, hud.turn?.[shownTurn]);
  }

  // A server line waits for the presentation of the commands that preceded it.
  const moveLines = [];
  const changeLines = [];
  const turnLines = [];
  function releaseMoveLines() { for (const write of moveLines.splice(0)) write(); }
  function holdLogLine(message, write) {
    if (message.moveTurn !== undefined) {
      if (battle.dataset.moveResult === 'settled' && visibleTurn === message.moveTurn) return false;
      moveLines.push(write);
      return true;
    }
    if (message.startTurn !== undefined) {
      // scDuelStartTurnPhase queues setTurn, then this line: both wait for the last exchange to finish playing.
      if (visibleTurn >= message.startTurn) return false;
      turnLines.push(write);
      return true;
    }
    if (message.changeTurn !== undefined) {
      // The swap this line follows starts later in the same update.
      void Promise.resolve().then(() => {
        if (characterPresentation?.turn === message.changeTurn && !characterPresentation.settled
            && battle.dataset.characterChangePresentation === 'changing') changeLines.push(write);
        else write();
      });
      return true;
    }
    if (message.buffSequence !== undefined) {
      if (Number(battle.dataset.buffSequence ?? 0) >= message.buffSequence) return false;
      stateLines.push({ sequence: message.buffSequence, write });
      return true;
    }
    if (message.exchangeKey) {
      if (combatView?.key === message.exchangeKey) {
        return combatView.view.queueLine(message.presentationOrder, write, message.afterDefenceDrop);
      }
      if (!message.afterDefenceDrop) return false;
      const lines = defencePointLines.get(message.exchangeKey) ?? [];
      lines.push(write);
      defencePointLines.set(message.exchangeKey, lines);
      return true;
    }
    // An HP change outside an exchange (poison at the end of Move) is still playing: the line follows it.
    if (!phaseHpTail) return false;
    void phaseHpTail.then(write);
    return true;
  }

  let shownOpponentQuit;
  function liveFeats() {
    const feats = latest.feats;
    return restoredFeatSequence ? { ...feats, used: feats.used.filter(event => event.sequence > restoredFeatSequence) } : feats ?? {};
  }

  // Use the replayed state as the starting frame. The journal's earlier
  // commands have already changed the hand, roster and field in the reducer.
  async function restoreBattleSurface() {
    latest = initial;
    const tableCards = initial.exchange?.battleTable ?? initial.moveTable ?? [];
    const held = [...(initial.hand ?? []), ...tableCards];
    const currentActors = confirmedBattleActors(initial);
    const missing = Object.values(currentActors ?? {}).map(({ cardId }) => cardId).filter(id => !definitions.has(id));
    const [metadata, found] = await Promise.all([
      actionCards(held.map(({ id }) => id), signal),
      missing.length ? loadCards([...new Set(missing)], { retryMissing: true, signal }) : null,
    ]);
    if (found?.size) {
      for (const [id, card] of found) definitions.set(id, card);
      Object.assign(stands, await battleStands(signal, found) ?? {});
    }
    if (signal.aborted || !isCurrent()) return;
    for (const [side, actor] of Object.entries(currentActors ?? {})) {
      const changed = actor.index !== actors[side].index || actor.cardId !== actors[side].cardId;
      const shift = changed ? standShift(side, actor) : null;
      displayActor(side, actor);
      if (shift) replaceStand(shift);
    }
    startDraw(initial.turn, true);
    extraDealSequence = initial.extraDeals?.at(-1)?.sequence ?? 0;
    extraDeckRebuildSequence = initial.extraDeckRebuilds?.at(-1)?.sequence ?? 0;
    presentedHealCount = initial.moveHeals?.length ?? 0;
    syncHandSlots(initial.cardsMax);
    move.restoreHand(initial.turn, held, metadata, initial);
    covered.draw(initial.opponentHandCount, 0, false);
    drawn = true;
    battle.dataset.drawState = 'settled';
    battle.dataset.readyTurn = String(initial.turn);
    gameLog?.restore(initial.messages ?? []);
    buffs.restore(initial.buffEvents ?? []);
    traps.sync(initial.trapEvents ?? []);
    syncStandForms(initial.standFormEvents, true);
    reachStage(initial.turn, initial.result ? 1.5 : 1);
    updatePassivePresentation();
    if (initial.result) {
      presentedMove = true;
      paint('moved');
      controls.hidden = true;
      showTable('blank', false);
      battle.dataset.moveResult = 'settled';
      battle.dataset.initiative = initial.result.playerInitiative ? 'player' : 'opponent';
    }
  }

  function receive(next) {
    if (signal.aborted || !isCurrent() || !next) return;
    if (scene && chromeLeft) {
      if (!next.outcome?.duel) return;
      latest = next;
      updateDuelOutcome(latest.outcome);
      return;
    }
    latest = withGameHitPoints(next);
    if (latest.opponentQuit && latest.opponentQuit.sequence !== shownOpponentQuit) {
      shownOpponentQuit = latest.opponentQuit.sequence;
      onAlert?.('match-opponent-quit', '對手已放棄遊戲。對手將由電腦取代');
    }
    if (shownTurn !== undefined && visibleTurn && shownTurn !== visibleTurn + (latest.turnOffset ?? 0)) paintTurn(visibleTurn);
    // DuelMessage alone writes to ProfoundLogs: a Raid duel's log has no HP lines and no turn-end line.
    gameLog?.update(raidBoss ? latest.messages?.filter(({ dialog }) => dialog) : latest.messages, holdLogLine);
    phaseHp.sync(latest.hitPointEvents?.filter(event => event.sequence > restoredHpSequence));
    buffs.sync(latest.buffEvents);
    bonuses.sync(latest.bonusEvents?.filter(event => event.sequence > restoredBonusSequence));
    syncPassiveSteps(latest.passiveLog);
    syncConstraintSteps(latest);
    fieldEvents.sync([
      ...(latest.trapEvents ?? []).map(event => ({ trap: true, event })),
      ...(latest.standFormEvents ?? []).map(event => ({ trap: false, event })),
    ].filter(({ event }) => !restoreHand || event.order > restoredFieldThrough)
      .map(entry => ({ ...entry, sequence: entry.event.order, commandOrder: entry.event.commandOrder,
      turn: entry.event.duelTurn, stage: entry.event.duelStage }))
      .sort((a, b) => a.sequence - b.sequence));
    syncDeckReset();
    syncRevealedOpponents(latest.roster?.opponent);
    syncRevealedPlayers(latest.roster?.player);
    connectMatchReward();
    if (matchPlay) {
      battle.dataset.moveSubmitted = String(latest.moveSubmitted);
      battle.dataset.opponentMoveSubmitted = String(latest.opponentMoveSubmitted);
    }
    const roster = visualRoster();
    for (const side of ['player', 'opponent']) {
      const cards = roster?.[side]?.cards;
      if (!cards) continue;
      visibleRows[side] = cards[actors[side].index];
      for (const [index, view] of inspections[side]) {
        if (cards[index]?.index !== index || cards[index].cardId !== view.cardId) inspections[side].delete(index);
      }
    }
    rememberDefeatedChange(latest);
    standEffectScopes.sync();
    featPlayback.preload(liveFeats().used);
    observeCurrentSkills();
    if (battle.dataset.moveResult === 'settled') void featPlayback.play(liveFeats().used, visibleTurn, null);
    const moveTurn = latest.ready?.turn ?? latest.turn;
    if (latest.moveHeals?.length && moveTurn >= visibleTurn) observedMoveHeals.set(moveTurn, latest.moveHeals);
    if (latest.publicMoveDistance && moveTurn >= visibleTurn) observedMoveDistances.set(moveTurn, latest.publicMoveDistance);
    if (latest.result && Number.isInteger(moveTurn) && !observedMoves.has(moveTurn)) observedMoves.set(moveTurn, latest.result);
    for (const source of [...(latest.exchangeHistory ?? []), latest.exchange]) {
      if (!source || source.turn < visibleTurn || (source.turn === visibleTurn && source.index < combatView?.index)) continue;
      observedExchanges.set(source.key ?? `${source.turn}:${source.index}`, source);
    }
    syncExtraDealInput();
    advance();
  }

  paint('opening');
  const hudLayers = [...stagePieces.children, ...field.querySelectorAll(':scope > .quest-battle-layer'),
    ...battle.children].filter(node => !previousLayers.has(node));
  for (const node of hudLayers) node.dataset.battleHudLayer = '';
  await Promise.all([activeFace.ready, prepareBattleFrameImages(hudLayers)]);
  if (signal.aborted || !isCurrent()) return;
  await leaveOpening(opening, matchOpponentBar, signal);
  if (signal.aborted || !isCurrent()) return;
  const openingCardPositions = opening?.lineup?.filter(({ canvas }) => !canvas.hidden)
    .map(({ canvas }) => ({ canvas, from: viewportRect(canvas) })) ?? [];
  battle.dataset.intro = 'bring-on';
  battle.dataset.battleLayoutTransition = '';
  transitionBattleLayout(battle, true, signal);
  const rosterLayers = hudLayers.filter(node => node === roster || node.matches('#quest-battle-reserve-tabs, #quest-battle-opponent-tabs'));
  if (!encounter.restored) {
    for (const node of rosterLayers) node.style.opacity = '0';
    battle.dataset.battleHudEntering = '';
  }
  delete battle.dataset.battleLayoutTransition;
  const layoutSurfaces = battle.querySelectorAll(':scope > [data-battle-layout-surface]');
  if (matchOpponentBar) matchOpponentBar.hidden = false;
  const entering = [...hudLayers, matchOpponentBar, ...layoutSurfaces]
    .filter(node => node && node !== standees && !rosterLayers.includes(node));
  const standMotion = encounter.restored ? [] : [...standees.children].map(node => animate(node,
    [{ translate: `${node.dataset.side === 'opponent' ? 500 : -500}px 0` }, { translate: '0 0' }], 1000, signal));
  const cardMotion = !encounter.restored && moveOpeningCards(battle, opening, openingCardPositions, activeFace.card, signal)
    .then(() => { for (const node of rosterLayers) node.style.opacity = ''; });
  const badgesShown = passiveBadges?.setShown(true);
  if (!encounter.restored) await Promise.all([badgesShown, bringHudOn(entering, signal), cardMotion, ...standMotion]);
  delete battle.dataset.battleHudEntering;
  if (signal.aborted || !isCurrent()) return;
  battle.inert = previouslyInert;
  battle.dataset.intro = 'complete';
  paint('preparing');
  if (!scene && !matchPlay) return;
  if (restoreHand) await restoreBattleSurface();
  if (signal.aborted || !isCurrent()) return;
  if (matchPlay) matchPlay.subscribe(receive, { signal });
  else scene.subscribe(next => receive(next.adventure?.battle), { signal });
  void recoverOpponentDefinitions();
  const options = { signal, encounterKey: encounter.key };
  const restored = encounter.restored;
  const alreadyStarted = restored && readBattle()?.phase !== 'encounter';
  const ready = matchPlay ? matchPlay.ready(options) : (async () => {
    const clock = readClock?.();
    if (clock?.pauseKind === 'background' && !clock.playerPhase) await resumeRestoredClock();
    if (alreadyStarted || signal.aborted) return;
    // An interrupted opening is still paused on the server. Wait for the
    // player's resume before sending the ready command the server would ignore.
    if (restoreClock && readClock?.()?.paused) {
      await new Promise(resolve => {
        const finish = () => {
          unsubscribe();
          signal.removeEventListener('abort', finish);
          resolve();
        };
        const unsubscribe = scene.subscribe(snapshot => {
          if (!readClock()?.paused && !snapshot.operation) finish();
        }, { signal });
        signal.addEventListener('abort', finish, { once: true });
      });
    }
    if (!signal.aborted) await scene.readyBattle(options);
  })();
  if (alreadyStarted) receive(readBattle());
  void ready.then(() => receive(readBattle())).catch(() => {
    if (signal.aborted || !isCurrent()) return;
    if (matchPlay && readBattle()?.outcome?.duel?.aborted) {
      // The opponent left before both sides were ready: leave as for any aborted duel.
      receive(readBattle());
      return;
    }
    drawing?.controller.abort();
    reserveTabs?.update(presentedRoster()?.player, false, { enabled: false });
    setOpponentInspectionEnabled(false);
    paint('uncertain');
  });
  if (restatement) {
    const guard = new AbortController();
    await Promise.race([restatement.promise, wait(3500, AbortSignal.any([signal, guard.signal]))]);
    guard.abort();
  }
}

function createBattleElement(encounter, landSlot) {
  const battle = document.createElement('section');
  battle.id = 'quest-battle-screen';
  battle.dataset.stage = String(encounter.stage);
  if (Number.isInteger(landSlot)) battle.dataset.landSlot = String(landSlot);
  if (encounter.key) battle.dataset.encounterKey = encounter.key;
  battle.dataset.phase = 'opening';
  battle.dataset.battleLayoutPending = '';
  battle.setAttribute('aria-labelledby', 'quest-map-battle-title');
  const title = document.createElement('h2');
  title.id = 'quest-map-battle-title';
  title.className = 'sr-only';
  title.tabIndex = -1;
  title.textContent = '戰鬥開場';
  const field = document.createElement('section');
  field.id = 'quest-map-battle';
  field.className = 'layout-field';
  field.setAttribute('aria-label', '戰鬥舞台');
  const scenery = document.createElement('div');
  scenery.className = 'quest-battle-scenery';
  const stagePieces = document.createElement('div');
  stagePieces.className = 'quest-battle-stage-pieces';
  field.append(scenery, stagePieces);
  battle.append(title, field);
  return { battle, title };
}

// A file that never answers lets the duel go on after this long, loading the rest as it plays.
const DUEL_PRELOAD_LIMIT_MS = 20_000;

/**
 * GameView#loading: all of the duel's art (the shared battle art with its effects and results, both sides' stands,
 * cut-in faces and character cards, the action card faces and the catalogues the deal reads) is loaded at once
 * before the opening starts, so nothing is drawn as a blank or fills in later.
 */
async function preloadDuelArt(assets, definitions, stands, raid, progress) {
  const cutIns = assets.hud?.movePresentation?.cutIns ?? {};
  const files = [];
  for (const [id, pose] of Object.entries(stands ?? {})) {
    if (!definitions?.has?.(Number(id))) continue;
    files.push(...standFiles(pose).map(file => BATTLE_CARD_ART + file));
    const face = cutIns[id] ?? cutIns[pose?.sourceCardId];
    if (face?.image?.file) files.push(new URL(face.image.file, art).href);
  }
  const cards = [...(definitions?.values?.() ?? [])].map(card => {
    const canvas = document.createElement('canvas');
    return renderCharacterCard(canvas, card).catch(() => false);
  });
  await Promise.all([
    preloadGroup('battle', { progress }), preloadGroup('battleSounds', { progress }), raid && preloadGroup('raid', { progress }),
    preloadUrls(files, { progress }), prepareActionCardArt(), ...cards,
    // The deal and the skill rows read these catalogues (static-api tables on a static deploy).
    ...['/api/action-card-catalog?id=1', '/api/quest-feat-catalog?ids=1', '/api/quest-passive-catalog?ids=1']
      .map(url => fetch(url, { redirect: 'error' }).then(response => response.arrayBuffer(), () => null).catch(() => null)),
  ]);
}

/** Everything a duel shows, loaded before its stage appears; the rose covers the current scene only while slow. */
export async function prepareOpeningArtwork(assets, definitionsTask, signal, resultPortraits, {
  raid = false, restored = false, resultOnly = false, progress: suppliedProgress,
} = {}) {
  const { up, down, names } = assets.opening;
  const openingLayers = new Map([...assets.common, up?.frames?.findLast(Boolean), down?.frames?.findLast(Boolean),
    ...Object.values(names ?? {}), openingBlood].filter(Boolean).map(item => [item.file, item]));
  const progress = suppliedProgress ?? createLoadProgress();
  const loading = suppliedProgress ? null : showLoadingRose({ signal, progress });
  try {
    const prepared = await Promise.all([
      definitionsTask,
      definitionsTask.then(definitions => battleStands(signal, definitions, resultPortraits)),
      !resultOnly && battlePassiveBar(signal),
      !restored && prepareQuestBattleStage([...openingLayers.values()]),
      !restored && prepareBattleOpeningBands(up?.frames?.findLast(Boolean), down?.frames?.findLast(Boolean), art),
    ]);
    if (!signal.aborted && !resultOnly) {
      await withinTime(preloadDuelArt(assets, prepared[0], prepared[1], raid, progress), DUEL_PRELOAD_LIMIT_MS, signal);
    }
    return prepared;
  } finally {
    loading?.stop();
  }
}

export async function mountMatchBattleOpening(view, {
  assets, layers, encounter, definitions, sourceAvatar, opponentAvatar, signal, matchPlay, readMatchReward, readRewardLevel,
  loadCards, onBattleFinish, onBattleSound, onAlert, returnFromBattle, watch, avatarName, prepared, loading,
}) {
  setStageRate(BATTLE_FPS); // GameView#loading, RaidView#loading (QuestView#show already did)
  const [cards, stands, passiveArt] = await (prepared ?? prepareOpeningArtwork(assets, Promise.resolve(definitions), signal));
  await loading?.ready;
  if (signal.aborted) return;
  const { battle, title } = createBattleElement(encounter);
  battle.dataset.roomId = encounter.key;
  const initialStage = mountBattleStage(battle, layers, signal);
  view.append(battle);
  await loading?.stop();
  if (signal.aborted) return;
  title.focus({ preventScroll: true });
  const matchOpponentBar = layer(battle, 'match-battle-opponent', 22);
  const opponentName = output(matchOpponentBar, 'match-battle-opponent-name', '', 600, 36, 168, 20);
  // ChatCtrl.foeName drops the first "_rename" of the name GameServer/WatchServer#scDetermineSession hands it.
  opponentName.textContent = String(encounter.opponentName ?? '').replace('_rename', '');
  if (!encounter.restored) opponentName.style.transform = 'translateY(-66px)';
  const opening = !encounter.restored && await runOpening(battle, sourceAvatar, { assets, encounter, definitions: cards, stands, signal,
    match: { avatar: opponentAvatar, opponentName }, avatarName,
  });
  if (signal.aborted) return;
  await renderBattleHud(battle, sourceAvatar, {
    assets, encounter, definitions: cards, stands, signal, isCurrent: () => !signal.aborted, matchPlay, readMatchReward, readRewardLevel,
    loadCards, onBattleFinish, onBattleSound, onAlert, returnToMap: returnFromBattle,
    initialStage, passiveArt, matchOpponentBar, watch, opening,
  });
}

/**
 * RaidView.loading and bring: the Raid scene burns away (Transition.getBurnigTransitionThread) to the boss duel.
 * Only the player's avatar joins the opening, and the duel runs on a Game-shaped play object.
 */
/**
 * RaidView#battle's additions to the duel: BaseCardFrame#setEndTurn ("/ N" over the word "turn"), AvatarBase's
 * "raid_point" plate with RaidScoreNum, and RaidDuelTime's count-down of the vortex.
 */
function mountRaidHud(battle, art, { turns, closeAtTime, readScore, subscribeScore, formatRest }, signal) {
  if (!art) return;
  const fade = [{ opacity: 0 }, { opacity: 1 }];
  const timing = { duration: art.fadeMs, easing: 'ease-out', fill: 'backwards' };
  const frame = layer(battle, 'raid-battle-end-turn', 15, 'raid-battle-end-turn');
  sprite(frame, art.endTurn[turns]);
  const plate = layer(battle, 'raid-battle-point', 12, 'raid-battle-point');
  sprite(plate, art.point);
  const scoreLayer = layer(battle, 'raid-battle-score-layer', 26);
  const { score: scoreBox, time: timeBox } = art;
  const score = output(scoreLayer, 'raid-battle-score', 'raid-battle-score', scoreBox.x, scoreBox.y, scoreBox.width);
  score.setAttribute('aria-label', 'POINTS');
  const paintScore = (value) => {
    score.value = String(value ?? 0);
    // RaidScoreNum#setScore: the white glow blinks black for 0.2 s on every update.
    score.getAnimations().forEach(animation => animation.cancel());
    score.animate([{ textShadow: '0 0 10px #000' }, { textShadow: '0 0 2px #000' }], { duration: 200 });
  };
  paintScore(readScore());
  subscribeScore(paintScore, signal);
  const timeLayer = layer(battle, 'raid-battle-time-layer', 32);
  const time = output(timeLayer, 'raid-battle-time', 'raid-battle-time', timeBox.x, timeBox.y, timeBox.width, timeBox.height);
  time.title = timeBox.help;
  const paintTime = () => {
    const rest = closeAtTime === null || closeAtTime === undefined ? 0 : closeAtTime - Date.now();
    time.dataset.finished = String(rest <= 0);
    time.value = rest > 0 ? formatRest(rest) : timeBox.finishedText;
  };
  paintTime();
  const clock = window.setInterval(paintTime, 1000);
  signal.addEventListener('abort', () => window.clearInterval(clock), { once: true });
  for (const node of [frame, plate, scoreLayer, timeLayer]) node.animate(fade, timing);
}

export async function mountRaidBattleEntry(view, board, {
  assets, layers, encounter, definitions, sourceAvatar, signal, matchPlay, readMatchReward, readRewardLevel,
  loadCards, onBattleFinish, onBattleSound, returnFromBattle, raidHud, prepared, loading,
}) {
  setStageRate(BATTLE_FPS); // GameView#loading, RaidView#loading (QuestView#show already did)
  board.inert = true;
  const [cards, stands, passiveArt] = await (prepared ?? prepareOpeningArtwork(assets, Promise.resolve(definitions), signal,
    undefined, { raid: true }));
  await loading?.ready;
  if (signal.aborted) return;
  const { battle, title } = createBattleElement(encounter);
  battle.dataset.roomId = encounter.key;
  const initialStage = mountBattleStage(battle, layers, signal);
  view.append(battle);
  board.hidden = true;
  await loading?.stop();
  if (signal.aborted) return;
  title.focus({ preventScroll: true });
  battle.dataset.burn = 'settled';
  const opening = await runOpening(battle, sourceAvatar, { assets, encounter, definitions: cards, stands, signal });
  if (signal.aborted) return;
  await renderBattleHud(battle, sourceAvatar, {
    assets, encounter, definitions: cards, stands, signal, isCurrent: () => !signal.aborted, matchPlay, readMatchReward, readRewardLevel,
    loadCards, onBattleFinish, onBattleSound, returnToMap: returnFromBattle, initialStage, passiveArt, raidBoss: raidHud, opening,
  });
}

export async function mountQuestBattleEntry(view, board, {
  encounter, landSlot, layers, assets, signal, scene, loadCards, resultPortraits, readNextGrowth, subscribeNextGrowth,
  isCurrent, onEncounter, onBattleFinish, onBattleSound, onAlert, onConfirm, onAbandon, returnToMap, avatarName, onMapRestored, restoredLoading, autoResume,
}) {
  setStageRate(BATTLE_FPS); // GameView#loading, RaidView#loading (QuestView#show already did)
  const mapIndex = view.dataset.mapType === 'normal' ? Number(view.dataset.mapId) - 1 : undefined;
  const { transition: timing } = assets;
  const delay = encounter.restored ? 0 : timing.delayAfterDetermineMs - (performance.now() - encounter.receivedAt);
  const ready = assets.opening && assets.hud && scene?.readyBattle;
  const cards = [...new Set([...encounter.playerCardIds, ...encounter.opponentCardIds])];
  await wait(delay, signal);
  if (signal.aborted || view.inert || !isCurrent()) return;
  const moveFocus = board.contains(document.activeElement) || document.activeElement === document.body;
  const sourceAvatar = board.querySelector('#quest-map-avatar');
  const { restored } = encounter;
  const loading = (restored ? restoredLoading : null) ?? beginBattleLoading(signal, { restored });
  const resultOnly = Boolean(restored && scene?.snapshot.adventure?.battle?.outcome?.duel);
  const boardWasInert = board.inert;
  board.inert = true;
  let battle;
  let mounted = false;
  try {
    await loading.covered;
    if (signal.aborted || view.inert || !isCurrent()) return;
    board.remove();
    const prepared = ready && await prepareOpeningArtwork(assets, loadCards(cards, { retryMissing: true, signal }), signal,
      resultPortraits, { progress: loading.progress, restored, resultOnly });
    await loading.ready;
    if (signal.aborted || view.inert || !isCurrent()) return;
    const entry = createBattleElement(encounter, landSlot);
    battle = entry.battle;
    const hud = new AbortController();
    const hudSignal = AbortSignal.any([signal, hud.signal]);
    signal.addEventListener('abort', () => releaseBattleLayer(battle), { once: true });
    battle.toggleAttribute('data-pause-available', Boolean(scene?.pauseBattle));
    battle.dataset.opponentRosterSize = String(encounter.opponentCardIds.length);
    if (restored) battle.dataset.restored = '';
    const initialStage = mountBattleStage(battle, layers, signal);
    view.append(battle);
    if (moveFocus) entry.title.focus({ preventScroll: true });
    onEncounter?.(encounter.stage);
    if (!restored) await loading.stop();
    if (signal.aborted || view.inert || !isCurrent() || !prepared) return;
    battle.dataset.burn = 'settled';
    const [definitions, stands, passiveArt] = prepared;
    const opponentBar = layer(battle, 'match-battle-opponent', 22);
    const opponentName = output(opponentBar, 'quest-battle-opponent-name', '', 600, 36, 168, 20);
    opponentName.textContent = 'Quest';
    if (!restored) opponentName.style.transform = 'translateY(-66px)';
    const opening = !restored && await runOpening(battle, sourceAvatar, {
      assets, encounter, definitions, stands, signal: hudSignal, readNextGrowth, opponentName, avatarName,
    });
    if (signal.aborted || view.inert || !isCurrent()) return;
    const storyStand = stands?.[encounter.playerCardIds[0]];
    await renderBattleHud(battle, sourceAvatar, {
      assets, encounter, scene, definitions, stands, signal: hudSignal, resultSignal: signal, releaseHud: () => hud.abort(),
      isCurrent, loadCards, onBattleFinish, onBattleSound, onAlert, mapIndex,
      returnToMap: () => returnToMap?.({ stand: storyStand }), initialStage, passiveArt, readNextGrowth, subscribeNextGrowth,
      matchOpponentBar: opponentBar, opening,
    });
    mounted = true;
    if (restored) await loading.stop();
    // A process restart has a new page ID. The server freezes its checkpoint
    // until the board is visible. Leave the pause menu available on failure.
    if (restored && autoResume && !encounter.manualPause && !hudSignal.aborted && isCurrent()
        && scene?.battleClock?.pauseKind === 'restore' && scene.battleClock.paused) {
      await scene.resumeBattle({ signal: hudSignal }).catch(() => {});
    }
    if (!hudSignal.aborted && isCurrent() && scene?.pauseBattle) {
      mountQuestBattlePause(battle, scene, { signal: hudSignal, onConfirm, onAbandon, onBattleSound });
    }
  } finally {
    if (!mounted && !signal.aborted && view.isConnected) {
      battle?.remove();
      view.prepend(board);
      board.inert = boardWasInert;
      onMapRestored?.();
    }
    await loading.stop();
  }
}

// Screen-reader text of a feat condition such as 近2+,移1: the chips' symbols in words, in the page's language.
const CONDITION_WORDS = {
  zh: { 近: '劍', 遠: '槍', '+': '以上', '-': '以下' },
  ja: { 近: '剣', 遠: '銃', '+': '以上', '-': '以下' },
  en: { 近: 'Sword ', 遠: 'Gun ', 移: 'Movement ', 特: 'Special ', 防: 'Def ', 無: 'None ', '+': ' or more', '-': ' or less' },
};
function readableCondition(cards) {
  const words = CONDITION_WORDS[LANG] ?? CONDITION_WORDS.zh;
  return cards.replace(/[近遠移特防無+-]/g, symbol => words[symbol] ?? symbol);
}
