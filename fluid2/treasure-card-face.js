// TreasureCardClip: the card a treasure of TG_CHARA_CARD, TG_SLOT_CARD, TG_AVATAR_ITEM or TG_AVATAR_PART shows.
import { renderCharacterCard } from './character-card.js';
import { renderDeckSlotCard } from './lobby-deck-slot-card.js';
import { artUrl } from './hd-art.js';

const itemFrame = '/source-login/lobby-shop-art/card-frame-0.png'; // CardFrame.FRAME_GREEN
const catalogs = new Map();
let itemIndex;

export const treasureKey = ({ type, id, slotType }) => `${type}_${id}_${type === 2 ? slotType : 0}`;

export function box(node, x, y, width, height) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  return node;
}

export function picture(document, url, x, y, width, height) {
  const image = document.createElement('img');
  image.alt = '';
  image.draggable = false;
  image.src = artUrl(url);
  return box(image, x, y, width, height);
}

function readItems(signal) {
  itemIndex ??= fetch('/source-login/item-inventory-art/index.json', { redirect: 'error' })
    .then(response => (response.ok ? response.json() : null)).catch(() => null);
  return Promise.race([itemIndex, new Promise(resolve => { signal.addEventListener('abort', () => resolve(null), { once: true }); })]);
}

/** The names and card faces the Flash client reads from its master data, with one treasure level's rank rewards. */
export async function readTreasureCatalog(treasures, level, signal) {
  const query = new URLSearchParams();
  for (const treasure of treasures) if (treasure.type >= 1 && treasure.type <= 4) query.append('item', treasureKey(treasure));
  if (level !== null) query.append('level', String(level));
  const key = query.toString();
  if (!catalogs.has(key)) {
    catalogs.set(key, fetch(`/api/raid-reward-catalog?${key}`, { signal: AbortSignal.timeout(5000) })
      .then(response => (response.ok ? response.json() : null)).catch(() => null));
  }
  const catalog = await catalogs.get(key);
  if (!catalog) catalogs.delete(key);
  return signal.aborted ? null : catalog ?? { names: {}, cards: {}, bonus: null };
}

/** ItemCardClip and PartCardClip: the green frame, the picture, the name and the caption. */
async function itemFace(document, entry, [imageX, imageY]) {
  const { icon, name, caption } = entry ?? {};
  if (!icon || typeof icon.url !== 'string' || !icon.url.startsWith('/source-login/')) return null;
  const face = document.createElement('div');
  face.className = 'treasure-card-face';
  const frame = picture(document, itemFrame, 0, 0, 168, 240);
  let image;
  let loaded;
  if (icon.atlas) {
    // An avatar part's icon is one cell of a sheet.
    const { x, y, sheetWidth, sheetHeight } = icon.atlas;
    image = box(document.createElement('div'), imageX + icon.x, imageY + icon.y, icon.width, icon.height);
    Object.assign(image.style, { backgroundImage: `url("${icon.url}")`, backgroundPosition: `${-x}px ${-y}px`,
      backgroundSize: `${sheetWidth}px ${sheetHeight}px` });
    const sheet = document.createElement('img');
    sheet.src = icon.url;
    loaded = sheet.decode();
  } else {
    image = picture(document, icon.url, imageX + icon.x, imageY + icon.y, icon.width, icon.height);
    loaded = image.decode();
  }
  const title = box(document.createElement('span'), 0, 5, 164, 100);
  title.className = 'treasure-card-name';
  title.textContent = name ?? '';
  const text = box(document.createElement('span'), 15, 180, 144, 90);
  text.className = 'treasure-card-caption';
  text.textContent = caption ?? '';
  face.append(frame, image, title, text);
  await Promise.all([frame.decode(), loaded]);
  return face;
}

/** The card of one treasure `{ type, id, slotType }` of kinds 1 to 4, or null when its face cannot be built. */
export async function treasureCardFace(document, treasure, catalog, signal) {
  const { type, id } = treasure;
  if (type === 1 || type === 2) {
    const card = catalog.cards?.[treasureKey(treasure)];
    const canvas = document.createElement('canvas');
    const drawn = card && await (type === 1 ? renderCharacterCard(canvas, card, { signal }) : renderDeckSlotCard(canvas, card, { signal }));
    return drawn ? canvas : null;
  }
  if (type === 3 || type === 4) {
    const items = await readItems(signal);
    return items ? itemFace(document, (type === 3 ? items.items : items.parts)?.[id], type === 3 ? [83, 100] : [20, 35]) : null;
  }
  return null;
}
