import { translateText } from './i18n.js';
import { artImage, artUrl, drawArt } from './hd-art.js';
import { renderActionCard } from './battle-card.js';
import { cardDetailScale, prepareCardRaster } from './card-raster.js';

const deck = new URL('./lobby-deck-art/', import.meta.url);
const shop = new URL('./lobby-shop-art/', import.meta.url);
const battle = new URL('./battle-card-art/', import.meta.url);
const cards = new URL('./card-art/', import.meta.url);
const weapons = new URL('./lobby-deck-weapon-art/', import.meta.url);
const originalColors = ['179 179 179', '255 255 255', '0 0 0', '255 0 0', '0 255 0', '0 0 255', '255 255 0', '255 0 255'];
const artwork = new Map();
const indexes = new Map();
const pending = new WeakMap();
const slotFontFamily = 'Unlight Deck Slot Ming';
const cardFonts = `"${slotFontFamily}", "Unlight Deck Ming", "Noto Serif TC", serif`;
let slotFont;

function readIndex(url) {
  if (!indexes.has(url.href)) {
    const loading = fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) }).then(response => {
      if (!response.ok) throw new Error('Deck slot artwork index unavailable.');
      return response.json();
    }).catch(error => {
      indexes.delete(url.href);
      throw error;
    });
    indexes.set(url.href, loading);
  }
  return indexes.get(url.href);
}

function readImage(base, file) {
  const url = new URL(file, base).href;
  if (!artwork.has(url)) {
    const image = artImage(url);
    const loading = image.decode().then(() => image).catch(error => {
      artwork.delete(url);
      throw error;
    });
    artwork.set(url, loading);
  }
  return artwork.get(url);
}

function loadSlotFont() {
  if (!slotFont) {
    const font = new FontFace(slotFontFamily, `url("${new URL('slot-mincho.woff', deck).href}")`);
    slotFont = font.load().then(loaded => document.fonts.add(loaded)).catch(() => { slotFont = null; });
  }
  return slotFont;
}

export async function loadDeckSlotArt(signal) {
  if (signal?.aborted) return null;
  try {
    const index = await readIndex(new URL('slot-cards.json', deck));
    if (signal?.aborted) return null;
    const details = Object.fromEntries(Object.entries(index.details).map(([type, layer]) => [
      type, { ...layer, url: new URL(layer.file, deck).href },
    ]));
    return { ...index, details };
  } catch {
    return null;
  }
}

export async function loadDeckWeaponIcon(reference, signal) {
  if (typeof reference !== 'string' || signal?.aborted) return null;
  const index = await readIndex(new URL('index.json', weapons));
  if (signal?.aborted || !Object.hasOwn(index.weapons, reference)) return null;
  const icon = index.weapons[reference];
  return icon.file ? { ...icon, url: new URL(icon.file, weapons).href } : icon;
}

// EventCardSlotScene draws this plate at runtime before laying in the physical card face.
export function styleDeckEventSlot(slot, color) {
  if (!Number.isInteger(color) || color < 0 || color >= originalColors.length) return false;
  const rgb = originalColors[color];
  Object.assign(slot.style, {
    width: '28px', height: '43px', pointerEvents: 'none',
    backgroundColor: `rgb(${rgb} / 60%)`,
    boxShadow: `inset 0 0 0 1px rgb(${rgb}), 0 0 0 1px rgb(${rgb})`,
  });
  slot.replaceChildren();
  if (color > 0) {
    const star = document.createElement('img');
    star.alt = '';
    star.draggable = false;
    star.src = artUrl(new URL(`star-${color}.png`, cards).href);
    Object.assign(star.style, {
      position: 'absolute', left: '9px', top: '16px', width: '10px', height: '10px',
      filter: 'drop-shadow(0 0 1px #222)',
    });
    slot.append(star);
  }
  return true;
}

async function eventAction(card, art, signal) {
  // EventCardClip uses its physical ActionCard, including the authored frame selection.
  const bundle = await readIndex(new URL('event-actions.json', deck)).catch(() => null);
  if (signal?.aborted) return null;
  const entry = bundle?.events?.[card.id];
  if (entry?.sourceActionId === card.eventNo) {
    const { file, width, height, columns } = bundle.atlas;
    const image = await readImage(deck, file);
    const face = document.createElement('canvas');
    face.width = width;
    face.height = height;
    const context = face.getContext('2d');
    if (!context) return null;
    const x = (entry.tile % columns) * width;
    const y = Math.floor(entry.tile / columns) * height;
    context.drawImage(image, x, y, width, height, 0, 0, width, height);
    return [face];
  }
  const layer = art.events?.[card.id];
  const bound = layer && art.provenance?.[layer.file]?.sourceActionId === card.eventNo;
  if (bound) {
    const [base, value] = await Promise.all([
      readImage(battle, 'action-front.png'), readImage(shop, layer.file),
    ]);
    return [base, value];
  }
  const response = await fetch(`/api/action-card-catalog?id=${card.eventNo}`, {
    redirect: 'error',
    signal: AbortSignal.any(signal ? [signal, AbortSignal.timeout(5000)] : [AbortSignal.timeout(5000)]),
  });
  if (!response.ok) return null;
  const { cards } = await response.json();
  const data = cards.find(row => row.id === card.eventNo);
  const face = document.createElement('canvas');
  return await renderActionCard(face, data, { signal }) ? [face] : null;
}

function wrapCaption(context, caption) {
  const output = [];
  for (const line of caption.split('\n')) {
    let part = '';
    for (const letter of line) {
      if (part && context.measureText(part + letter).width > 140) {
        output.push(part);
        part = '';
      }
      part += letter;
    }
    output.push(part);
  }
  return output;
}

function drawText(context, name, caption, scale) {
  name = translateText(name);
  caption = translateText(caption);
  context.fillStyle = '#000';
  context.shadowColor = '#fff';
  context.shadowBlur = 2 * scale;
  context.textAlign = 'center';
  context.textBaseline = 'top';
  context.letterSpacing = '1px';
  context.font = `12px ${cardFonts}`;
  context.fillText(name, 82, 7, 160);
  context.font = `9px ${cardFonts}`;
  for (const [index, line] of wrapCaption(context, caption).slice(0, 5).entries()) {
    context.fillText(line, 87, 182 + 11 * index, 140);
  }
}

export async function renderDeckSlotCard(canvas, card, { signal, compact = false } = {}) {
  const request = {};
  pending.set(canvas, request);
  const valid = () => !signal?.aborted && pending.get(canvas) === request;
  const isEvent = card?.kind === 2;
  const isWeapon = card?.kind === 0;
  if (!valid() || !Number.isSafeInteger(card?.id) || card.id < 1 || typeof card.name !== 'string'
      || typeof card.caption !== 'string' || (!isEvent && !isWeapon)
      || (isEvent && (!Number.isSafeInteger(card.eventNo) || card.eventNo < 1 || !Number.isInteger(card.color)
                      || card.color < 0 || card.color > 7))
      || (isWeapon && (compact || card.combined === true || typeof card.image !== 'string'))) return false;

  try {
    const art = await readIndex(new URL('index.json', shop));
    const color = isEvent ? card.color : 0;
    let pictures;
    let x = compact ? 0 : 56;
    let y = compact ? 0 : 57;
    if (isEvent) {
      pictures = eventAction(card, art, signal);
    } else {
      const extra = await loadDeckSlotArt(signal);
      const supplied = extra?.weapons?.[card.image];
      const weapon = supplied ?? art.weapons?.[card.image] ?? await loadDeckWeaponIcon(card.image, signal);
      if (!weapon) return false;
      if (weapon.file) {
        pictures = readImage(supplied ? deck : shop, weapon.url ?? weapon.file).then(image => [image]);
        x = 83 + weapon.x;
        y = 100 + weapon.y;
      } else pictures = [];
    }
    const frame = compact ? null : readImage(shop, art.cardFrames[color].file);
    const star = !compact && color > 0 && color < 7 ? readImage(cards, `star-${color}.png`) : null;
    const [plate, visible, marker] = await Promise.all([frame, pictures, star, compact ? null : loadSlotFont()]);
    if (!valid() || !visible) return false;
    const scale = compact ? 1 : cardDetailScale(canvas, 168);
    const context = prepareCardRaster(canvas, compact ? 56 : 168, compact ? 86 : 240, scale);
    if (!context) return false;
    if (plate) drawArt(context, plate, 0, 0);
    for (const image of visible) drawArt(context, image, x, y);
    if (!compact) drawText(context, card.name, card.caption, scale);
    if (marker) {
      context.shadowColor = '#222';
      context.shadowBlur = 2 * scale;
      drawArt(context, marker, 10, 9);
    }
    return true;
  } catch {
    return false;
  }
}
