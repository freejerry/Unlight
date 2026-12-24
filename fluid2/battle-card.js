import { LANG } from './language.js';
import { translateText } from './i18n.js';
import { cardDetailScale, prepareCardRaster } from './card-raster.js';
import { artImage, drawArt } from './hd-art.js';
export const BATTLE_CARD_ART = '/source-login/battle-card-art/';
const art = new URL('./battle-card-art/', import.meta.url);
const SMALL_CARD = [56, 86];
const images = new Map();
const pending = new WeakMap();
let manifest;

function loadManifest() {
  manifest ??= fetch(new URL('index.json', art), { redirect: 'error' }).then(response => {
    if (!response.ok) throw new Error('Original battle art unavailable.');
    return response.json();
  }).catch(error => {
    manifest = undefined;
    throw error;
  });
  return manifest;
}

export async function battleStands(signal, definitions, resultPortraits) {
  if (signal?.aborted) return null;
  try {
    const { stands, resultStands, transformStands, provenance } = await loadManifest();
    if (signal?.aborted) return null;
    // Transformed and cat stands are keyed by their image name ("standchara20ch", "standchara01cat").
    const resolved = { ...stands, ...resultStands, ...transformStands };
    if (!definitions) return resolved;
    const bySource = new Map();
    for (const [id, pose] of Object.entries(stands)) {
      const source = provenance?.[pose.stand.file]?.source;
      if (source && !bySource.has(source)) bySource.set(source, { ...pose, sourceCardId: Number(id) });
    }
    for (const [id, card] of definitions) {
      // StandCharaImage loads the stand image name, shared by levels of the same character.
      const pose = bySource.get(`public/image/standchara/${card.standImage}.swf`);
      if (pose) resolved[id] = pose;
      // Only Episode cards look up the parent's ticket. Reborn characters retain their own ID.
      const characterId = card.kind === 13 ? card.parentId : card.characterId;
      const resultKey = `${card.standImage}_res0`;
      const result = resultPortraits?.[characterId] === 1 && resultStands?.[resultKey];
      if (result) {
        const base = resolved[id];
        resolved[id] = { ...result, resultKey, sourceCardId: base?.sourceCardId, baseOpening: base?.opening };
      }
    }
    return resolved;
  } catch {
    return null;
  }
}

const conditionSymbols = { S: '近', A: '遠', E: '特', D: '防', M: '移', W: '無' };
const rangeNames = { S: '近', M: '中', L: '遠' };

// Feat.condition_str_gen builds the localized caption before FeatInfo parses it.
function skillCondition(condition) {
  const [prefix, input] = condition.includes(':') ? condition.split(':', 2) : ['', condition];
  const range = [...'SML'].filter(letter => prefix.includes(letter)).map(letter => rangeNames[letter]).join(',');
  const cards = [];
  const types = Object.keys(conditionSymbols);
  const append = (types, pattern, format) => {
    for (const type of types) {
      for (const match of input.matchAll(new RegExp(pattern.replace('@', type), 'g'))) cards.push(format(match, type));
    }
  };
  for (const operator of ['+', '-']) {
    append(types.slice(0, 5), `@([1-9])\\${operator}`, ([, value], type) => conditionSymbols[type] + value + operator);
    if (operator === '+') append([''], '(\\[[SAEDM]+\\])([1-9])\\+', ([, set, value]) => set + value + '+');
  }
  append(types, '@([1-9])(?:[^+\\-*]|$)', ([, value], type) => conditionSymbols[type] + value);
  append(types, '@([1-9])[^+\\-]([1-9])', ([, value, count], type) => Array(Number(count)).fill(conditionSymbols[type] + value).join(','));
  append(['W'], '@\\*([1-9])', ([, count]) => Array(Number(count)).fill('無1+').join(','));
  append(types.slice(0, 5), '@0', (_, type) => conditionSymbols[type] + '0');
  return [range, cards.join(',')].filter((value, index) => index || value).join(':');
}

/** Localized source feat requirements, effect, and reverse-side description. */
// FeatInfo.as locale constants (TCN, JP, EN builds) used to decorate a feat caption.
const FEAT_TEXT = {
  zh: { atk: '攻擊', def: '防禦', mov: '移動', all: '全', near: '近', mid: '中', far: '遠', dist: '距離',
    above: '合計$1以上', below: '合計$1以下', sword: '劍', gun: '槍', special: '特', move: '移', guard: '防', wild: '無',
    atkPower: '攻擊力', defPower: '防禦力', movPower: '移動力' },
  ja: { atk: '攻撃', def: '防御', mov: '移動', all: '全', near: '近', mid: '中', far: '遠', dist: '距離',
    above: '合計$1以上', below: '合計$1以下', sword: '剣', gun: '銃', special: '特', move: '移', guard: '防', wild: '無',
    atkPower: '攻撃力', defPower: '防御力', movPower: '移動力' },
  en: { atk: 'Attack', def: 'Defense', mov: 'Movement', all: 'Any', near: 'Short', mid: 'Medium', far: 'Long',
    dist: 'Range', above: 'Total of at least $1', below: 'Total of less than $1', sword: 'Sword ', gun: 'Gun ',
    special: 'Special ', move: 'Movement ', guard: 'Def ', wild: 'None ',
    atkPower: 'Attack Power', defPower: 'Defensive Power', movPower: 'Movement Power' },
};

/** Localized source feat requirements, effect, and reverse-side description. */
export function formatBattleSkill(skill, cardCondition) {
  if (typeof skill?.caption !== 'string' || !skill.caption.startsWith('[')) return null;
  const text = FEAT_TEXT[LANG] ?? FEAT_TEXT.zh;
  // The caption is server data in Traditional Chinese; the other builds read their own language's caption.
  const source = translateText(skill.caption)
    .replaceAll('__CONDITION__', () => skillCondition(skill.condition ?? ''))
    .replaceAll('__POW__', () => String(skill.power ?? ''));
  // A combined card requirement can contain its own brackets, e.g. [SA]3+.
  let depth = 1;
  let end = 1;
  while (end < source.length && depth) {
    if (source[end] === '[') depth += 1;
    if (source[end] === ']') depth -= 1;
    end += 1;
  }
  if (depth) return null;
  const [phase, range, baseCards] = source.slice(1, end - 1).split(':');
  const cards = cardCondition ?? baseCards;
  const [effect, ...story] = source.slice(end).split('|');
  const requirements = [
    ['階段', phase.replace(/攻撃/g, text.atk).replace(/防御/g, text.def).replace(/移動/g, text.mov)],
  ];
  if (range !== undefined) {
    requirements.push(['距離', range.replace(/近,中,遠/g, text.all).replace(/近/g, text.near).replace(/中/g, text.mid)
      .replace(/遠/g, text.far) + text.dist]);
  }
  if (cards !== undefined) requirements.push(['卡片', cards
    .replace(/(.)\+/g, text.above).replace(/(.)-/g, text.below)
    .replace(/近/g, text.sword).replace(/遠/g, text.gun).replace(/特/g, text.special).replace(/移/g, text.move)
    .replace(/防/g, text.guard).replace(/無/g, text.wild)
    .replace(/S/g, text.sword).replace(/A/g, ',' + text.gun).replace(/D/g, ',' + text.guard)]);
  return {
    requirements,
    cardCondition: cards ?? '',
    effect: effect.replace(/,\s?/g, '\n').replace(/ATK/g, text.atkPower).replace(/DEF/g, text.defPower)
      .replace(/MOV/g, text.movPower),
    description: [effect, ...story].join('\n'),
  };
}

export async function battleCharacterReverse(signal) {
  try {
    if (signal?.aborted) return null;
    const { characterReverse } = await loadManifest();
    if (!characterReverse) return null;
    const { plate, tab, requirementChips } = characterReverse;
    const layers = [plate, tab.up, tab.selected, ...Object.values(tab.phases), ...Object.values(tab.ranges).flat()];
    const optionalChips = requirementChips
      ? Promise.resolve().then(() => loadImage(requirementChips.file)).then(() => true, () => false)
      : false;
    const [chipsReady] = await Promise.all([optionalChips, ...layers.map(layer => loadImage(layer.file))]);
    if (signal?.aborted) return null;
    return chipsReady ? characterReverse : { ...characterReverse, requirementChips: undefined };
  } catch {
    return null;
  }
}

export async function battlePassiveBar(signal) {
  try {
    if (signal?.aborted) return null;
    const { passiveBar } = await loadManifest();
    if (!passiveBar) return null;
    await Promise.all([loadImage(passiveBar.off.file), loadImage(passiveBar.on.file)]);
    return signal?.aborted ? null : passiveBar;
  } catch {
    return null;
  }
}

/** Original guidance arrow and rotate button, positioned about the authored card centre. */
export async function battleCardControls(signal) {
  if (signal?.aborted) return null;
  try {
    const { actionControls, actionValues, eventValues, eventValueMark } = await loadManifest();
    if (signal?.aborted || !actionControls) return null;
    // ActionCardValue's root child 1 (on_atk, on_bow, on_def, on_mov, on_str): the looping ribbon of a counted card.
    // EventCardValue's on_mov (upright) and on_mov_u (turned) draw one event ribbon, keyed 'event'.
    const valueMarks = {};
    const marks = Object.entries(actionValues ?? {}).map(([type, value]) => [type, value?.mark]);
    for (const [type, mark] of [...marks, ['event', eventValueMark]]) {
      if (!Array.isArray(mark?.layers)) continue;
      valueMarks[type] = mark;
      void Promise.all(mark.layers.map(({ file }) => loadImage(file))).catch(() => {});
    }
    const eventMarks = Object.fromEntries(Object.entries(eventValues ?? {}).map(([image, value]) => [image, value?.marks ?? []]));
    return Object.keys(valueMarks).length ? { ...actionControls, valueMarks, eventMarks } : actionControls;
  } catch {
    return null;
  }
}

/** Original first-exchange dice and result artwork. */
export async function battleExchangeArt(signal) {
  if (signal?.aborted) return null;
  try {
    const { exchange } = await loadManifest();
    return signal?.aborted ? null : exchange ?? null;
  } catch {
    return null;
  }
}

function loadImage(file) {
  if (typeof file !== 'string' || !/^[a-z0-9_-]+\.png$/.test(file)) throw new Error('Invalid original battle asset path.');
  if (!images.has(file)) {
    const image = artImage(new URL(file, art).href);
    images.set(file, image.decode().then(() => image).catch(error => {
      images.delete(file);
      throw error;
    }));
  }
  return images.get(file);
}

/** Decodes every action and event card face part before a duel deals, as Flash had them in the main SWF. */
export async function prepareActionCardArt() {
  try {
    const index = await loadManifest();
    const files = [
      ...Object.values(index.actionFrames ?? {}), ...Object.values(index.actionValues ?? {}),
      ...Object.values(index.eventValues ?? {}),
      ...Object.values(index.actionValues ?? {}).flatMap(value => value.mark?.layers ?? []),
      ...(index.eventValueMark?.layers ?? []),
    ].map(entry => entry?.file).filter(Boolean);
    const loaded = await Promise.allSettled([...new Set(files)].map(loadImage));
    return loaded.every(result => result.status === 'fulfilled');
  } catch {
    return false;
  }
}

// ActionCardValue draws types 1-6 (0 is blank). An event face replaces both values, so its sides may carry other
// types too, such as the focus card's FCS (7).
function validateSide(side, eventFace = false) {
  return side && Number.isInteger(side.type) && 0 <= side.type && (eventFace || side.type <= 6) && Number.isInteger(side.value);
}

function valueFrame(value) {
  return value > 9 ? 9 : value < 1 ? 9 + Math.abs(value) : value;
}

async function loadSide(value, source) {
  if (value.type === 0) return null;
  const metadata = source?.[value.type];
  const frame = valueFrame(value.value);
  if (!metadata || frame > metadata.frameCount) throw new Error('Unsupported original action card value.');
  return { image: await loadImage(metadata.file), frame, columns: metadata.columns };
}

function paintSide(context, side) {
  if (!side) return;
  const { image, frame, columns } = side;
  const [w, h] = SMALL_CARD;
  context.drawImage(image, (frame - 1) % columns * w, Math.floor((frame - 1) / columns) * h, w, h, 0, 0, w, h);
}

// ActionCardClip.__colorSet[0]: a card with a caption (every event card) wears
// GlowFilter(0xFFFFFF, 0.5, 3, 3, 2, 2, inner). Flash blurs with a box filter once per quality pass and treats the
// area outside the object as transparent, so the glow is the blurred outside, strengthened and kept on the card.
function innerGlow(context, width, height, { size = 3, passes = 2, strength = 2, alpha = 0.5 } = {}) {
  const pixels = context.getImageData(0, 0, width, height);
  const { data } = pixels;
  const pad = size * passes;
  const w = width + 2 * pad;
  const h = height + 2 * pad;
  let from = new Float32Array(w * h).fill(1);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) from[(y + pad) * w + x + pad] = 1 - data[(y * width + x) * 4 + 3] / 255;
  }
  let to = new Float32Array(w * h);
  const before = Math.floor((size - 1) / 2);
  const run = (count, lines, step, lineStep) => {
    for (let line = 0; line < lines; line += 1) {
      const base = line * lineStep;
      for (let index = 0; index < count; index += 1) {
        let sum = 0;
        for (let k = index - before; k < index - before + size; k += 1) sum += k < 0 || k >= count ? 1 : from[base + k * step];
        to[base + index * step] = sum / size;
      }
    }
    [from, to] = [to, from];
  };
  for (let pass = 0; pass < passes; pass += 1) {
    run(w, h, 1, w);
    run(h, w, w, 1);
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      if (!data[offset + 3]) continue;
      const glow = Math.min(1, from[(y + pad) * w + x + pad] * strength) * alpha;
      for (let channel = 0; channel < 3; channel += 1) data[offset + channel] += (255 - data[offset + channel]) * glow;
    }
  }
  context.putImageData(pixels, 0, 0);
}

/**
 * ActionCardClip.valueOn: the ribbon a counted card shows. An action card marks the value on top (ActionCardValue
 * type 1-5; the chance face 6 has none); an event face marks EventCardValue's on_mov when upright, on_mov_u when
 * turned, and nothing when its movie lacks that child. Returns the valueMarks key, or '' for none.
 */
export function valueMarkKey(node, controls) {
  const marks = controls?.valueMarks;
  if (!marks || node.dataset.locked === 'true') return '';
  const image = node.dataset.eventImage;
  if (image) return controls.eventMarks?.[image]?.includes(node.dataset.up === 'false' ? 'on_mov_u' : 'on_mov') && marks.event ? 'event' : '';
  const type = node.dataset.faceType;
  return type && marks[type] ? type : '';
}

/** ActionCardClip.updateCardValue: a skill's rewrite replaces both printed values of a card for as long as it lasts. */
export function withCardValues(card, values) {
  // An event face has no ActionCardValue to rewrite: Flash's updateCardValue stops on the missing _uValue.
  if (!card || !values || card.image) return card;
  return { ...card, upper: { ...card.upper, value: values.upper }, lower: { ...card.lower, value: values.lower } };
}

/** Paint a verified action/event card or the real face-down art when the protocol hides it. */
export async function renderActionCard(canvas, card, {
  signal, back = false, reversed = card?.up === false, large = false, locked = false,
} = {}) {
  const request = {};
  pending.set(canvas, request);
  if (signal?.aborted) return false;
  if (!back && (!Number.isSafeInteger(card?.id) || card.id < 1 || typeof card.image !== 'string'
      || !validateSide(card.upper, !!card.image) || !validateSide(card.lower, !!card.image))) return false;
  try {
    const index = await loadManifest();
    if (signal?.aborted || pending.get(canvas) !== request) return false;
    const state = back ? `back${large ? '-large' : ''}${locked ? '-locked' : ''}` : 'front';
    const base = index.actionFrames?.[state];
    if (!base) return false;
    let upper = null;
    let lower = null;
    let event = null;
    if (!back) {
      if (card.image) {
        const metadata = index.eventValues?.[card.image];
        if (!metadata?.frameCount) return false;
        // EventCardValue.atValue: gotoAndStop past the last frame stays on the last, so a one-frame movie shows any value.
        const frame = Math.min(valueFrame(card.upper.value), metadata.frameCount);
        event = loadImage(metadata.file).then(image => ({ image, frame, columns: metadata.columns }));
      } else {
        upper = loadSide(card.upper, index.actionValues);
        lower = loadSide(card.lower, index.actionValues);
      }
    }
    const [background, top, bottom, eventFace] = await Promise.all([loadImage(base.file), upper, lower, event]);
    if (signal?.aborted || pending.get(canvas) !== request) return false;
    // The frame has a retina copy (hd-art.js), so the card is painted at the screen's density like the other cards.
    const scale = cardDetailScale(canvas, base.width);
    const context = prepareCardRaster(canvas, base.width, base.height, scale);
    if (!context) return false;
    // Base and both asymmetric faces share the original card centre as their rotation origin.
    if (reversed && !back) {
      context.translate(base.width, base.height);
      context.rotate(Math.PI);
    }
    drawArt(context, background, 0, 0);
    if (eventFace) paintSide(context, eventFace);
    else if (!back) {
      paintSide(context, top);
      context.translate(base.width, base.height);
      context.rotate(Math.PI);
      paintSide(context, bottom);
    }
    if (!back && card.caption) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      innerGlow(context, canvas.width, canvas.height, { size: 3 * scale });
    }
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', back ? '背面卡片' : (card.caption || `行動卡 ${card.id}`));
    return true;
  } catch {
    return false;
  }
}
