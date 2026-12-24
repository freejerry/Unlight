import { translateText } from './i18n.js';
import { cardDetailScale, prepareCardRaster } from './card-raster.js';
import { artImage, drawArt } from './hd-art.js';
// The authored card face uses the CharaCardClip layer order at its 168 × 240 asset size.
const ART = new URL('./card-art/', import.meta.url);
const WIDTH = 168;
const HEIGHT = 240;
const NAME_FONT = 'Unlight Card Mincho';
const NUMBER_FONT = 'Unlight Card Bradley';
const images = new Map();
const pending = new WeakMap();
const cardFrames = { 2: 7, 3: 8, 4: 9, 5: 9, 9: 9, 10: 9 };
const starX = [56, 45, 34, 23, 12, 1];
const nextColors = {
  owned: ['#e50000', '#00e500', '#0000e5'],
  missing: ['#664c4c', '#4c664c', '#4c0066'],
};
const nextX = 54;
const nextY = 35;
const nextWidth = 112;
const nextHeight = 5;
const nextSurfaces = new Map();
let artwork;
let fonts;

export const UNKNOWN_CHARACTER_CARD = Object.freeze({ id: 0, name: 'Unknown', kind: 0, level: 0, slot: 0, hp: 0, ap: 0, dp: 0 });

function loadArtwork() {
  artwork ??= fetch(new URL('index.json', ART), { redirect: 'error' }).then(async response => {
    if (!response.ok) throw new Error('Card artwork index unavailable.');
    const index = await response.json();
    if (index.width !== WIDTH || index.height !== HEIGHT) throw new Error('Unexpected card artwork dimensions.');
    return index;
  }).catch(error => {
    artwork = undefined;
    throw error;
  });
  return artwork;
}

function cardImage(url) {
  if (!images.has(url.href)) {
    const image = artImage(url.href);
    const request = image.decode().then(() => image).catch(error => {
      if (images.get(url.href) === request) images.delete(url.href);
      throw error;
    });
    if (images.size >= 96) images.delete(images.keys().next().value);
    images.set(url.href, request);
  }
  return images.get(url.href);
}

function originalLayer(file) {
  if (typeof file !== 'string' || !/^[a-z0-9-]+\.png$/.test(file)) {
    throw new Error('Unrecognized original card layer.');
  }
  return cardImage(new URL(file, ART));
}

function loadFonts(index) {
  if (index.font?.file !== 'card-names.woff') throw new Error('Unrecognized original card font.');
  fonts ??= Promise.all([
    new FontFace(NAME_FONT, `url("${new URL(index.font.file, ART)}")`),
    new FontFace(NUMBER_FONT, `url("${new URL('./fonts/bradley-gratis.ttf', import.meta.url)}")`),
  ].map(face => face.load())).then(loaded => {
    for (const face of loaded) document.fonts.add(face);
  }).catch(error => {
    fonts = undefined;
    throw error;
  });
  return fonts;
}

function number(context, value, x, y, color = '#fff') {
  context.font = `24px "${NUMBER_FONT}"`;
  context.letterSpacing = '2px';
  context.fillStyle = color;
  context.strokeText(String(value), x, y);
  context.fillText(String(value), x, y);
}

function nameLabel(context, name) {
  name = translateText(name);
  context.fillStyle = '#fff';
  context.letterSpacing = '1px';
  let size = 12;
  do {
    context.font = `${size}px "${NAME_FONT}", serif`;
    if (context.measureText(name).width <= 110) break;
    size -= 1;
  } while (size > 6);
  context.strokeText(name, 87, 23, 110);
  context.fillText(name, 87, 23, 110);
}

function drawNextGrowthCells(context, requirements, count, originX, originY) {
  const width = nextWidth / count;
  let cell = 0;

  // CharaCardExpTip draws each material unit with a hairline on a cropped bitmap.
  context.save();
  context.translate(originX, originY);
  context.beginPath();
  context.rect(0, 0, nextWidth, nextHeight);
  context.clip();
  context.shadowBlur = 0;
  context.shadowColor = 'transparent';
  context.lineWidth = 1;
  context.lineJoin = 'miter';
  context.strokeStyle = '#000';
  for (const [index, requirement] of requirements.entries()) {
    const group = index % nextColors.owned.length;
    for (let unit = 0; unit < requirement.count; unit += 1) {
      const x = cell * width;
      context.fillStyle = (unit < requirement.owned ? nextColors.owned : nextColors.missing)[group];
      context.fillRect(x, 0, width, 3);
      context.strokeRect(x, 0, width, 3);
      cell += 1;
    }
  }
  context.restore();
}

function nextSamplingSurfaces(step) {
  const existing = nextSurfaces.get(step);
  if (existing) return existing;
  const bitmap = document.createElement('canvas');
  bitmap.width = nextWidth;
  bitmap.height = nextHeight;
  const source = bitmap.getContext('2d', { willReadFrequently: true });
  const sampled = document.createElement('canvas');
  sampled.width = Math.ceil((nextX + nextWidth) / step) - Math.floor(nextX / step);
  sampled.height = 2;
  const target = sampled.getContext('2d');
  if (!source || !target) return null;
  const pixels = target.createImageData(sampled.width, sampled.height);
  const surfaces = { source, sampled, target, pixels, sampledWords: new Uint32Array(pixels.data.buffer) };
  nextSurfaces.set(step, surfaces);
  return surfaces;
}

function drawSampledNextGrowth(context, requirements, count, step, surfaces) {
  const { source, sampled, target, pixels, sampledWords } = surfaces;
  source.clearRect(0, 0, nextWidth, nextHeight);
  drawNextGrowthCells(source, requirements, count, 0, 0);
  const raw = source.getImageData(0, 0, nextWidth, nextHeight).data;
  const sourceWords = new Uint32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  const quarter = step === 4;
  const last = sampled.width - 1;
  for (let row = 0; row < sampled.height; row += 1) {
    const sourceStart = (row * 2 + (quarter ? 0 : 1)) * nextWidth;
    for (let column = 0; column < sampled.width; column += 1) {
      const to = row * sampled.width + column;
      sampledWords[to] = sourceWords[sourceStart + Math.min(column * step, nextWidth - 1)];
      // At quarter size, the bitmap covers only a quarter of the top pixel row
      // and half of each side pixel in the lower row. Its top right misses the sample.
      if (quarter) {
        const coverage = row === 0 ? (column === last ? 0 : .25) : (column === 0 || column === last ? .5 : 1);
        pixels.data[to * 4 + 3] *= coverage;
      }
    }
  }
  target.putImageData(pixels, 0, 0);
  context.save();
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.shadowColor = 'transparent';
  context.shadowBlur = 0;
  // Resample the compact growth indicator into the card backing bitmap.
  const x = Math.floor(nextX / step) * step;
  const y = quarter ? Math.floor(nextY / step) * step : nextY + 1;
  context.drawImage(sampled, x, y, sampled.width * step, sampled.height * step);
  context.restore();
}

function paintNextGrowth(context, requirements, scale) {
  if (!Array.isArray(requirements) || !requirements.length || !requirements.every(row =>
    Number.isSafeInteger(row?.count) && row.count > 0 && Number.isSafeInteger(row.owned) && row.owned >= 0)) return;
  const count = requirements.reduce((sum, row) => sum + row.count, 0);
  if (!Number.isSafeInteger(count)) return;
  const step = scale === .5 ? 2 : 4;
  const surfaces = scale === .5 || scale === .25 ? nextSamplingSurfaces(step) : null;
  if (surfaces) drawSampledNextGrowth(context, requirements, count, step, surfaces);
  else drawNextGrowthCells(context, requirements, count, nextX, nextY);
}

function completeCard(card) {
  return Number.isInteger(card?.id) && card.id > 0 && card.id <= 0x7fffffff
    && typeof card.name === 'string' && card.name.trim().length > 0
    && [card.kind, card.level, card.slot, card.hp, card.ap, card.dp].every(value => Number.isSafeInteger(value) && value >= 0)
    && /^[0-7]{1,6}$/.test(String(card.slot));
}

/**
 * Paint the original face using the authenticated card definition, optional deck damage,
 * and the ordered [{count, owned}] requirements of a known own card's NEXT recipe.
 * nextGrowthScale can opt a known half- or quarter-size face into the original bitmap sampling.
 * A false result leaves the caller's verified card label available.
 */
export async function renderCharacterCard(canvas, card, { signal, damage = 0, nextGrowth, nextGrowthScale, enlarged = false } = {}) {
  const request = {};
  pending.set(canvas, request);
  const unknown = card === UNKNOWN_CHARACTER_CARD;
  if (signal?.aborted || (!unknown && !completeCard(card)) || !Number.isSafeInteger(damage) || damage < 0) return false;
  const current = () => !signal?.aborted && pending.get(canvas) === request;
  try {
    const index = await loadArtwork();
    if (!current()) return false;
    const frameNumber = cardFrames[card.kind] ?? 2;
    const group = card.kind === 8 ? 'reborn' : card.kind === 13 ? 'episode' : 'normal';
    const level = Math.min(card.level, 5);
    const tail = card.id % 10;
    const requestedOverlay = [0, 8, 11].includes(card.kind) ? level + (tail === 0 || tail > 5 ? 6 : 0) : level + 11;
    const overlays = index.overlays?.[group];
    // Flash clamps numeric gotoAndStop requests to the authored timeline.
    const lastFrame = Math.max(...Object.keys(overlays ?? {}).map(Number));
    const overlayNumber = Math.min(Math.max(requestedOverlay, 1), lastFrame);
    const colors = String(card.slot).split('').filter(color => color !== '0').sort();
    const localArt = index.illustrations?.[card.id];
    const illustration = localArt
      ? originalLayer(localArt)
      : cardImage(new URL(`./card-illustration/${card.id}.png`, import.meta.url));
    const [base, portrait, overlay, emptySlots, stars] = await Promise.all([
      originalLayer(index.base?.[frameNumber]),
      illustration,
      frameNumber === 2 ? originalLayer(overlays?.[overlayNumber]) : null,
      frameNumber === 2 ? originalLayer(index.emptySlots?.[group]) : null,
      frameNumber === 2 ? Promise.all(colors.map(color => originalLayer(index.stars?.[color]))) : [],
      loadFonts(index),
    ]);
    if (!current()) return false;
    if (portrait.naturalWidth !== WIDTH || portrait.naturalHeight !== HEIGHT) throw new Error('Unexpected card illustration dimensions.');

    const scale = cardDetailScale(canvas, WIDTH, { displayScale: nextGrowthScale, enlarged });
    const context = prepareCardRaster(canvas, WIDTH, HEIGHT, scale);
    if (!context) return false;
    drawArt(context, base, 0, 0);
    context.drawImage(portrait, 0, 0);
    context.lineJoin = 'round';
    context.lineWidth = 2;

    const hp = card.hp - damage;
    if (overlay) {
      drawArt(context, overlay, 0, 0);
      drawArt(context, emptySlots, 96, 24);
      stars.forEach((star, position) => drawArt(context, star, 96 + starX[position], 24));
      context.textAlign = 'center';
      context.textBaseline = 'alphabetic';
      context.strokeStyle = '#000';
      context.shadowColor = '#000';
      context.shadowBlur = 2 * scale;
      const hpColor = hp >= card.hp ? '#fff' : hp >= card.hp / 2 ? '#ffff30' : '#ff7070';
      number(context, unknown ? '?' : hp < 100 ? hp : '@', 33, 235, hpColor);
      number(context, unknown ? '?' : card.ap, 81, 235);
      number(context, unknown ? '?' : card.dp, 142, 235);
      number(context, unknown ? '?' : card.level, 30, 34);
    }
    context.textAlign = 'center';
    context.textBaseline = 'alphabetic';
    context.strokeStyle = '#111';
    context.shadowColor = '#111';
    context.shadowBlur = 2 * scale;
    nameLabel(context, card.name);
    paintNextGrowth(context, nextGrowth, nextGrowthScale);
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', unknown ? card.name : `${card.name} Lv.${card.level} · HP ${hp} · ATK ${card.ap} · DEF ${card.dp}`);
    return true;
  } catch {
    return false;
  }
}

// CharaCard.updateParam splits ab_name ("-Title- English") into englishName and titleName.
export function lobbyCardAbNames(abName) {
  if (!abName.includes('-')) return [abName, ''];
  const pattern = /-(.*)- (.*)/g;
  return [abName.replace(pattern, '$2'), abName.replace(pattern, '$1')];
}
