import {
  applyDeckSlotMoves, canAppendDeckCharacter, deckCharacterCosts, deckSlotCardCost, deckSwapBlock, SessionError,
  deckWithAppendedCharacter, deckWithoutCharacters, deckWithSwappedCharacters, isLobbyCrestWeapon,
  LOBBY_PASSIVE_SYNTHESIS_MATERIALS, orderFlashDeckSlots,
  planDeckRemovalEquipment, planDeckRosterRemoval, planDeckSlotEdit, planDeckSlotSwap, readDeckEventColors, removedDeckSlotCost,
} from '/session.js';
import { playBackClick, playQuestBattleEffect } from './bgm.js';
import { mountFlexSelectList } from './flex-select-list.js';
import { attachFlexComponentToolTips } from './flex-tooltip.js';
import { mountAvatarLayer } from './avatar-layer.js';
import { lobbyCardAbNames, renderCharacterCard } from './character-card.js';
import { readCharacterNextGrowth } from './character-card-next.js';
import { getPreferences } from './preferences.js';
import { mountDeckCharacterInspection } from './quest-battle-entry.js';
import { loadDeckSlotArt, renderDeckSlotCard, styleDeckEventSlot } from './lobby-deck-slot-card.js';
import { createDeckGrowthButton, loadDeckGrowthArt, mountLobbyDeckGrowth } from './lobby-deck-growth.js';
import { mountLobbyLibraryStory } from './lobby-library-story.js';
import { ERROR_STRINGS } from './error-strings.js';
import {
  loadDeckCombineArt, mountLobbyDeckCombine, paintCombinedDeckWeapon, paintSynthesisMaterialWeapon,
} from './lobby-deck-combine.js';
import { flashWheelDelta } from './flex-scrollbar.js';
import { positionStageDialog, stagePoint, stageRect } from './stage-zoom.js';
import { focusForKeyboard, openDialog } from './input-focus.js';
import { artUrl } from './hd-art.js';

const art = new URL('./lobby-deck-art/', import.meta.url);
const deckCase = new URL('./quest-art/quest-deck-case.png', import.meta.url);
const pageSize = 18;
const monsterKinds = new Set([1, 6, 7, 11]);
const otherKinds = new Set([2, 3, 4, 5, 9, 10]);
const categories = {
  character: '角色卡', monster: '怪物卡', weapon: '武器卡', event: '事件卡', other: '其他卡',
};
const slotKinds = new Map([['weapon', 0], ['event', 2]]);
const COPY_CARD_TICKET = 10; // Const.COPY_CARD_TICKET
const CC_KIND_RENTAL = 12;
const CDS_RAID = 3; // CharaCardDeck status while the deck fights a Raid
const slotColorNames = ['NONE', 'WHITE', 'BLACK', 'RED', 'GREEN', 'BLUE', 'YELLOW', 'PURPLE'];
const combinedWeaponStartId = 50000; // Const.COMBINE_WEAPON_START_ID.
const synthesisMaterialMasters = new Set([5000, 5025, 6001, 6003]);
const cardLabel = row => row?.card?.name || `卡片 #${row.cardId}`;
const returnCardEase = 'cubic-bezier(.39,.575,.565,1)';

function hasCombinedWeaponFace(row) {
  return row?.kind === 0 && row.combined === true && row.combinedData;
}
// DeckArea.showInventory positions and turns the previous, current, and next cases.
const deckCasePositions = [[42, 458, .7, -80], [215, 443, 1, 0], [492, 458, .7, 70]];
// Flash's DeckEditor keeps the edit type while a new DeckArea is being constructed.
const lastDeckCategories = new WeakMap();
const layout = `
  <h1 id="lobby-deck-title" tabindex="-1">DeckEdit <span>編輯牌組</span></h1>
  <div id="lobby-deck-chrome" aria-hidden="true"></div>
  <div id="lobby-deck-controls" role="group" aria-label="牌組與卡冊控制"></div>
  <div id="lobby-deck-avatar-layer" class="avatar-layer"></div>
  <section id="lobby-deck-binder" aria-label="卡冊"></section>
  <section id="lobby-deck-party" aria-label="目前瀏覽的牌組"></section>
  <section id="lobby-deck-details" aria-label="卡片資料">
    <div id="lobby-deck-preview"></div>
    <div id="lobby-deck-card-fields" aria-live="polite">
      <span id="lobby-deck-card-name"></span>
      <span id="lobby-deck-card-name-en"></span>
      <span id="lobby-deck-card-alias"></span>
      <span id="lobby-deck-card-voice"></span>
      <span id="lobby-deck-card-level"></span>
      <span id="lobby-deck-card-hp"></span>
      <span id="lobby-deck-card-atk"></span>
      <span id="lobby-deck-card-def"></span>
      <span id="lobby-deck-card-rarity"></span>
      <span id="lobby-deck-card-cost"></span>
      <span id="lobby-deck-card-id"></span>
      <p id="lobby-deck-card-caption"></p>
    </div>
    <div id="lobby-deck-slot-details" aria-live="polite" hidden>
      <span id="lobby-deck-slot-name"></span>
      <span id="lobby-deck-slot-color"></span>
      <span id="lobby-deck-slot-cost"></span>
      <span id="lobby-deck-slot-durability"></span>
      <span id="lobby-deck-slot-restriction"></span>
      <span id="lobby-deck-slot-level"></span>
      <span id="lobby-deck-slot-timing"></span>
      <p id="lobby-deck-slot-caption"></p>
    </div>
  </section>
  <p id="lobby-deck-name"><span></span><input aria-label="牌組的名稱" maxlength="23" spellcheck="false" autocomplete="off"></p>
  <p id="lobby-deck-total" aria-label="牌組總成本"></p>
  <p id="lobby-deck-page" aria-label="卡冊頁碼"></p>
  <p id="lobby-deck-status" role="status" hidden></p>
  <span id="lobby-deck-cost-tooltip" role="tooltip" hidden>卡片的牌組需求值。<br>影響牌組編輯。</span>
`;

// InventorySet groups the copies in the binder and every deck, including a group with zero free copies.
export function projectLobbyDeckInventory(profile, drafts = [], catalog, eventColors, slotCatalog) {
  const owned = profile?.deckCollection;
  if (!owned) return null;
  const decks = profile.deckChoices?.length ? [...profile.deckChoices] : [owned.deck];
  if (!decks.length || decks.some(deck => !deck?.cards)) return null;
  const binder = new Map(owned.binder.map(row => [row.inventoryId, row]));
  let slots = profile.slotInventory;
  const accepted = [];
  for (const draft of drafts) {
    const { inventoryId, cardId, deckIndex, kind } = draft;
    const index = decks.findIndex(deck => deck.index === deckIndex);
    const deck = decks[index];
    if (kind === 'remove') {
      const { cards } = planDeckRosterRemoval(deck, inventoryId, slots, catalog);
      const expected = draft.returnedInventoryIds;
      if (!cards?.some(row => row.inventoryId === inventoryId && row.cardId === cardId)
          || (expected && (expected.length !== cards.length || !cards.every((card, i) => expected[i] === card.inventoryId)))) continue;
      const binderCardId = binder.values().next().value?.cardId ?? null;
      const equipment = planDeckRemovalEquipment(deck, cards, slots, catalog, eventColors, binderCardId);
      if (!equipment) continue;
      if (equipment.length) slots = applyDeckSlotMoves(slots, equipment);
      decks[index] = deckWithoutCharacters(deck, cards, catalog, removedDeckSlotCost(equipment, slotCatalog));
      for (const card of cards) binder.set(card.inventoryId, { inventoryId: card.inventoryId, cardId: card.cardId });
    } else if (kind === 'swap') {
      const { targetInventoryId, targetCardId } = draft;
      if (deckSwapBlock(deck, inventoryId, targetInventoryId, slots, catalog, eventColors)) continue;
      const source = deck.cards.find(row => row.inventoryId === inventoryId);
      const target = deck.cards.find(row => row.inventoryId === targetInventoryId);
      if (source.cardId !== cardId || target.cardId !== targetCardId) continue;
      const equipment = planDeckSlotSwap(deck, source.position, target.position, slots, catalog, eventColors);
      if (equipment.length) slots = applyDeckSlotMoves(slots, equipment);
      decks[index] = deckWithSwappedCharacters(deck, source.position, target.position);
    } else if (kind === 'slot') {
      const physical = slots?.find(row => row.inventoryId === inventoryId);
      if (physical?.cardId !== cardId) continue;
      const definitions = slotCatalog?.get(draft.slotKind);
      const binderCardId = binder.values().next().value?.cardId ?? null;
      const changes = planDeckSlotEdit(deck, slots, { ...draft, kind: draft.slotKind, binderCardId }, catalog, definitions);
      if (!changes) continue;
      slots = applyDeckSlotMoves(slots, changes);
      const { cost, ...other } = deck;
      const delta = deckSlotCardCost(physical, definitions?.get(cardId));
      decks[index] = Number.isSafeInteger(cost) && Number.isSafeInteger(delta)
        ? { ...other, cost: cost + (draft.direction === 'equip' ? delta : -delta) } : other;
    } else {
      const position = deckAppendPosition(deck);
      if (position === null || binder.get(inventoryId)?.cardId !== cardId) continue;
      const character = catalog.get(cardId);
      const party = deck.cards.map(row => catalog.get(row.cardId));
      if (partyContainsCharacter(party, character) || !canAppendDeckCharacter(character, party)) continue;
      decks[index] = deckWithAppendedCharacter(deck, { inventoryId, cardId, position }, catalog);
      binder.delete(inventoryId);
    }
    accepted.push(draft);
  }
  const groups = new Map();
  const add = (row, binder) => {
    const group = groups.get(row.cardId) ?? { cardId: row.cardId, inventoryId: null, binder: 0, total: 0 };
    group.total += 1;
    if (binder) {
      group.binder += 1;
      group.inventoryId ??= row.inventoryId;
    }
    groups.set(row.cardId, group);
  };
  for (const row of binder.values()) add(row, true);
  for (const deck of decks) for (const row of deck.cards) add(row, false);
  return {
    decks,
    slots,
    selected: Math.max(0, decks.findIndex(({ index }) => index === profile.selectedDeck?.index)),
    groups: [...groups.values()].sort((a, b) => a.cardId - b.cardId),
    drafts: accepted,
  };
}

export function lobbyDeckBinderPosition(index) {
  // BinderArea shows two adjacent 3 × 3 pages in one clipped container.
  return [24 + 88 * (index % 3) + (index >= 9 ? 264 : 0), 55 + 122 * (Math.floor(index / 3) % 3)];
}

export function groupDeckSlotInventory(slots, kind) {
  const groups = new Map();
  // Both Avatar.slotsInitialize and InventorySet.init apply Flash's numeric sort to the full kind list.
  let combinedId = combinedWeaponStartId;
  const originals = (slots ?? []).filter(row => row.kind === kind)
    .map(row => ({ row, cardId: row.kind === 0 && row.combined === true ? combinedId++ : row.cardId }));
  for (const { row } of orderFlashDeckSlots(orderFlashDeckSlots(originals))) {
    // Flash assigns each combined weapon a distinct definition. Old snapshots without the flag keep each identity too.
    const key = row.kind === 0 && row.combined !== false
      ? `${row.combined ? 'combined' : 'weapon'}-${row.inventoryId}` : String(row.cardId);
    const group = groups.get(key) ?? { key, kind, cardId: row.cardId, combined: row.combined, inventoryId: null, binder: 0, total: 0 };
    if (row.kind === 0 && row.combined === true) group.physicalInventoryId = row.inventoryId;
    if (row.combinedData) group.combinedData = row.combinedData;
    group.total += 1;
    if (row.deckIndex === 0) {
      group.binder += 1;
      group.inventoryId ??= row.inventoryId;
    }
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function lobbyDeckDisplayedCost(deck, slots, weaponDefinitions) {
  const cost = deck.cost;
  if (!Number.isSafeInteger(cost) || !slots) return cost;
  // Flash sums equipped weapons' master costs. The authenticated total also includes combined base-stat tiers.
  let displayed = cost;
  for (const row of slots) {
    if (row.kind !== 0 || row.deckIndex !== deck.index || row.combined === false) continue;
    const definition = weaponDefinitions?.get(row.cardId);
    const effectiveCost = deckSlotCardCost(row, definition);
    if (effectiveCost === null) return cost;
    displayed -= effectiveCost - definition.cardCost;
  }
  return displayed >= 0 ? displayed : cost;
}

export function lobbyDeckEquippedPosition(kind, position, slot) {
  return kind === 0 ? [143 + position * 89, 463] : [142 + position * 89 + slot % 3 * 30, 468.5 + Math.floor(slot / 3) * 65];
}

export function isLobbyDeckDrop(x, y) {
  // BinderArea.collision uses these open bounds. Character drops append regardless of the hit column.
  return x > 50 && x < 490 && y > 472 && y < 722;
}

export function lobbyDeckSlotParent(x, y) {
  // BinderArea assigns the whole open drop zone by column for slot cards.
  if (!isLobbyDeckDrop(x, y)) return null;
  return x < 230 ? 0 : x < 319 ? 1 : 2;
}

export function isLobbyBinderDrop(x, y) {
  // BaseDeckClip.collision treats the original Binder rectangle as an open target.
  return x > 5 && x < 657 && y > 42 && y < 424;
}

export function lobbyDeckPartyDropPosition(x, y) {
  if (!(y > 489 && y < 610)) return null;
  // BaseDeckClip.collision tests each open 85 px slot with a 4 px gap.
  const position = Math.floor((x - 143) / 89);
  const left = 143 + position * 89;
  return position >= 0 && position < 3 && x > left && x < left + 85 ? position : null;
}

function lobbyPartyDropZone(x, y) {
  return isLobbyBinderDrop(x, y) ? 'binder' : lobbyDeckPartyDropPosition(x, y);
}

function deckAppendPosition(deck) {
  if (!deck || deck.status !== 0 || deck.cards.length >= 3 || deck.cards.some((row, index) => row.position !== index)) {
    return null;
  }
  return deck.cards.length;
}

function deckCharacterIdentity(card) {
  // CharaCard.as resolves Revived characters to their original character ID.
  return card?.kind === 8 ? card.unlightCharacterId : card?.parentId;
}

function partyContainsCharacter(party, card) {
  const identity = deckCharacterIdentity(card);
  return party.some(member => (Number.isSafeInteger(identity) && identity > 0 && deckCharacterIdentity(member) === identity)
    || ['characterId', 'unlightCharacterId', 'parentId'].some(key =>
      Number.isSafeInteger(member?.[key]) && member[key] === card?.[key]));
}

async function readJSON(url, signal) {
  const response = await fetch(url, {
    redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (!response.ok) throw new Error('Deck asset or card catalog unavailable');
  return response.json();
}

async function readCatalogBatch(key, field, ids, signal) {
  const missing = new Set(ids);
  const definitions = new Map();
  let failure;
  // A transient response should not make the owned cards unusable until the player leaves DeckEdit.
  for (let attempt = 0; attempt < 2 && missing.size; attempt += 1) {
    signal.throwIfAborted();
    try {
      const query = new URLSearchParams({ [key]: [...missing].join(',') });
      const response = await readJSON(`/api/deck-character-catalog?${query}`, signal);
      if (!Array.isArray(response[field])) throw new Error('Deck card catalog unavailable');
      for (const card of response[field]) {
        if (typeof card?.name === 'string' && missing.delete(card.id)) definitions.set(card.id, card);
      }
      failure = undefined;
    } catch (error) {
      signal.throwIfAborted();
      failure = error;
    }
  }
  signal.throwIfAborted();
  if (failure && definitions.size === 0) throw failure;
  return definitions;
}

async function readCatalog(groups, signal) {
  const ids = groups.map(({ cardId }) => cardId);
  const result = new Map();
  let failure;
  // The existing public master catalog accepts up to 64 definitions per request.
  for (let offset = 0; offset < ids.length; offset += 64) {
    try {
      const cards = await readCatalogBatch('ids', 'cards', ids.slice(offset, offset + 64), signal);
      for (const [id, card] of cards) result.set(id, card);
    } catch (error) {
      signal.throwIfAborted();
      failure = error;
    }
  }
  if (ids.length && result.size === 0) throw failure ?? new Error('Deck card catalog unavailable');
  return result;
}

async function readSlotCatalog(slots, signal) {
  const catalog = new Map([[0, new Map()], [2, new Map()]]);
  for (const [kind, key, field] of [[0, 'weaponIds', 'weapons'], [2, 'eventIds', 'events']]) {
    const ids = [...new Set((slots ?? []).filter(row => row.kind === kind).map(row => row.cardId))];
    for (let offset = 0; offset < ids.length; offset += 64) {
      try {
        const cards = await readCatalogBatch(key, field, ids.slice(offset, offset + 64), signal);
        for (const [id, card] of cards) catalog.get(kind).set(id, { ...card, kind });
      } catch {
        signal.throwIfAborted();
      }
    }
  }
  return catalog;
}

function element(parent, tag, className, id) {
  const node = parent.ownerDocument.createElement(tag);
  if (className) node.className = className;
  if (id) node.id = `lobby-deck-${id}`;
  parent.append(node);
  return node;
}

function place(node, x, y, width, height) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}

function draw(parent, layer, left = 0, top = 0) {
  const node = element(parent, 'img', 'lobby-deck-art');
  node.alt = '';
  node.draggable = false;
  node.src = artUrl(layer.url ?? new URL(layer.file, art).href);
  place(node, layer.x - left, layer.y - top, layer.width, layer.height);
  return node;
}

/**
 * DupeSendPanel: a 250×150 Flex Panel at (255,230) titled 「確認」. DeckEditView only disables its container while it
 * shows, so nothing dims, and neither of its Yes/No handlers plays a sound.
 */
function mountDupeSendPanel(view, signal) {
  const dialog = element(view, 'dialog', null, 'dupe-confirm');
  dialog.setAttribute('role', 'alertdialog');
  dialog.setAttribute('aria-labelledby', 'lobby-deck-dupe-confirm-title');
  dialog.setAttribute('aria-describedby', 'lobby-deck-dupe-confirm-message');
  const panel = element(dialog, 'div', 'stage-panel', 'dupe-confirm-panel');
  element(panel, 'h2', null, 'dupe-confirm-title').textContent = '確認';
  element(panel, 'p', null, 'dupe-confirm-message').textContent = '是否複製這張卡片嗎？';
  const form = element(panel, 'form');
  form.method = 'dialog';
  form.lang = 'en';
  const yes = element(form, 'button', null, 'dupe-confirm-yes');
  yes.type = 'submit';
  yes.textContent = 'Yes';
  const no = element(form, 'button', null, 'dupe-confirm-no');
  no.type = 'submit';
  no.textContent = 'No';
  let answer = null;
  form.addEventListener('submit', event => {
    event.preventDefault();
    answer?.(event.submitter === yes);
  }, { signal });
  dialog.addEventListener('cancel', event => event.preventDefault(), { signal });
  signal.addEventListener('abort', () => answer?.(false), { once: true });
  return focus => new Promise(resolve => {
    const win = view.ownerDocument.defaultView;
    function position() {
      const stage = stageRect(view);
      positionStageDialog(dialog, stage.left, stage.top);
      Object.assign(dialog.style, { width: '760px', height: '680px' });
    }
    const listeners = new AbortController();
    win.addEventListener('resize', position, { signal: listeners.signal });
    win.addEventListener('scroll', position, { capture: true, signal: listeners.signal });
    answer = confirmed => {
      answer = null;
      listeners.abort();
      if (dialog.open) dialog.close();
      if (!signal.aborted && focus?.isConnected) focusForKeyboard(focus);
      resolve(confirmed && !signal.aborted);
    };
    position();
    openDialog(dialog);
  });
}

function control(parent, name, label, { up, over, hit = [up.x, up.y, up.width, up.height] }) {
  const button = element(parent, 'button', 'lobby-deck-art-button', name);
  button.type = 'button';
  button.setAttribute('aria-label', label);
  place(button, ...hit);
  draw(button, up, hit[0], hit[1]).dataset.skin = 'up';
  draw(button, over, hit[0], hit[1]).dataset.skin = 'over';
  return button;
}

function bookCategory(card) {
  if (monsterKinds.has(card?.kind)) return 'monster';
  if (otherKinds.has(card?.kind)) return 'other';
  return 'character';
}

const sortChoices = [
  ['id', 'ID'], ['level', '等級'], ['deckCost', 'COST'], ['hp', 'HP'], ['ap', '攻擊力'],
  ['dp', '防禦力'], ['rarity', '稀有度'], ['name', '名字'],
];
const slotSortChoices = [['id', 'ID'], ['cardCost', 'COST'], ['name', '名字']];

export function mountLobbyDeck(host, {
  session, signal: route, onBack, onMonsterFirst, onDeckDuplicateCharacter,
  onDeckSlotRejected, onDeckGrowthRejected, onDeckCombineRejected, onStoryMusic, onRaidHelpUpdate, onDeckMessage,
} = {}) {
  const scope = new AbortController();
  const { signal } = scope;
  const view = element(host, 'section', null, 'view');
  view.setAttribute('aria-labelledby', 'lobby-deck-title');
  view.dataset.state = 'loading';
  view.innerHTML = layout;
  const find = id => view.querySelector(`#lobby-deck-${id}`);
  const chrome = find('chrome');
  const controls = find('controls');
  const binder = find('binder');
  const party = find('party');
  const preview = find('preview');
  const characterDetails = find('card-fields');
  const slotDetails = find('slot-details');
  const status = find('status');
  const pageLabel = find('page');
  const deckName = find('name');
  const total = find('total');
  const slotCost = find('slot-cost');
  const costTooltip = find('cost-tooltip');
  const costHelpFont = view.ownerDocument.fonts?.load('12px "Unlight Deck Help Ming"', costTooltip.textContent).catch(() => {});
  let costTipShow;
  let costTipHide;
  let costTipPointer;
  function hideCostTip() {
    clearTimeout(costTipShow);
    clearTimeout(costTipHide);
    costTooltip.hidden = true;
  }
  slotCost.setAttribute('aria-describedby', costTooltip.id);
  slotCost.addEventListener('pointerenter', event => {
    if (!slotCost.textContent || !getPreferences().toolTip || event.pointerType === 'touch') return;
    costTipPointer = event;
    costTipShow = setTimeout(() => {
      if (slotDetails.hidden || !slotCost.textContent || !getPreferences().toolTip) return;
      const origin = stageRect(view);
      const pointer = stagePoint(costTipPointer, view);
      const x = pointer.clientX - origin.left + 14;
      const y = pointer.clientY - origin.top + 23;
      costTooltip.hidden = false;
      // Flex moves its ToolTip to cursor + (11, 22) and keeps it on the stage; the face sits (3, 1) inside it and
      // ends 3 px short of its right and bottom.
      const placeTip = () => {
        if (costTooltip.hidden) return;
        const { width, height } = stageRect(costTooltip);
        costTooltip.style.left = `${Math.min(x, origin.width - 3 - width)}px`;
        costTooltip.style.top = `${Math.min(y, origin.height - 3 - height)}px`;
      };
      placeTip();
      void costHelpFont?.then(placeTip);
      costTipHide = setTimeout(hideCostTip, 10000);
    }, 500);
  }, { signal });
  slotCost.addEventListener('pointermove', event => { costTipPointer = event; }, { signal });
  slotCost.addEventListener('pointerleave', hideCostTip, { signal });
  signal.addEventListener('abort', hideCostTip, { once: true });
  // CharaCardClip in a binder or deck (_EDIT_HELP) and DeckArea's name and number labels.
  attachFlexComponentToolTips(view, {
    stage: view,
    rules: [
      // RequirementsView: the selected recipe's card (getShowThread, _GAME_HELP) has no tip of its own, only its
      // name and HP/ATK/DEF labels; every other card there is _EDIT_HELP.
      ['.lobby-deck-character-label', node => node.dataset.help],
      ['.lobby-deck-growth-card:not(#lobby-deck-growth-details > *), .lobby-deck-growth-target', '所擁有的角色卡。'],
      ['.lobby-deck-card:not(.lobby-deck-slot-card)', '所擁有的角色卡。'],
      ['#lobby-deck-name > :first-child', '牌組的編號。'],
      ['#lobby-deck-name > :last-child', '牌組的名稱。'],
      // DataArea: the first eight status Text fields own a tip while a card is shown, an empty CV field included.
      ...[
        ['card-name', '卡片的名稱'], ['card-name-en', '卡片的英文名稱'], ['card-alias', '卡片的稱號'],
        ['card-voice', '擔任角色配音的聲優名。'], ['card-level', '卡片的等級。\n卡片的成長度'],
        ['card-hp', '卡片的生命值。\n影響卡片的耐久力。'], ['card-atk', '卡片的攻擊力。\n影響攻擊骰的數量。'],
        ['card-def', '卡片的防禦力。\n影響防禦骰的數量。'],
        ['slot-name', '卡片的名稱'], ['slot-color', '卡片屬性。\n影響牌組編輯'],
        ['slot-durability', '卡片的耐久力。\n變成0的時消滅。'], ['slot-restriction', '卡片的角色限制。\n影響牌組編輯'],
        ['slot-level', '卡片的等級限制。\n滿足條件的角色卡才能裝備。'], ['slot-caption', '卡片的說明。'],
      ].map(([id, text]) => [`#lobby-deck-${id}`, node => (node.parentElement.firstElementChild.textContent ? text : '')]),
      // BaseDeckClip (each deck case) and DeckArea itself (its cost labels).
      ['.lobby-deck-main-case, .lobby-deck-side-case', '所擁有的牌組。\n顯示牌組中的卡片。'],
      ['#lobby-deck-total, .lobby-deck-member-cost', '顯示所擁有的牌組。'],
    ],
    enabled: () => getPreferences().toolTip, signal,
  });
  let projection = projectLobbyDeckInventory(session?.initialData);
  let deckIndex = Math.max(0, projection?.selected ?? 0);
  let category = 'character';
  let page = 0;
  let selection;
  let previewInspection;
  const inspectionByMaster = new Map();
  let nextGrowthCollection = session?.initialData?.deckCollection;
  let nextGrowthDeckChoices = session?.initialData?.deckChoices;
  const nextGrowthFaces = new WeakMap();
  let order = 'id';
  const slotOrders = new Map();
  const binderPages = new Map();
  const slotSelections = new Map();
  let characterSelection;
  let character = 0;
  let leaving = false;
  let writing = false;
  let saveDrafts;
  let growth;
  let combine;
  const returnedWeaponRanks = new Map();
  const dirtyWeaponRanks = new Set();
  let syncGrowthEntry = () => {};
  let syncCombineEntry = () => {};
  let syncStoryEntry = () => {};
  let syncDupeEntry = () => {};
  let drag;
  let suppressedClick;
  let partyAnimation;
  const tabs = new Map();
  const listen = (target, event, callback) => target.addEventListener(event, callback, { signal });

  const up = { url: new URL('./option-art/back.png', import.meta.url).href, x: 712, y: 0, width: 48, height: 32 };
  const over = { ...up, url: new URL('./option-art/back-over.png', import.meta.url).href };
  const back = control(session?.initialData?.avatar ? view.ownerDocument.createDocumentFragment() : controls, 'back', '返回大廳', { up, over });
  const editBlocked = () => view.dataset.editState === 'uncertain'
    || ['loading', 'unavailable'].includes(view.dataset.characterCatalog)
    || ['moving', 'pending-verification', 'uncertain'].includes(session?.deckEditState)
    || ['pending', 'uncertain'].includes(session?.getLobbyDeckGrowthState?.())
    || ['pending', 'uncertain'].includes(session?.getLobbyWeaponSynthesisState?.());
  const busy = () => leaving || writing || Boolean(drag || growth || combine);
  function editNotice(state, message = '') {
    view.dataset.editState = state;
    status.textContent = message;
    status.hidden = !message;
  }
  function showCharacterCatalogStatus(state) {
    if (state !== 'unavailable' && state !== 'partial') return;
    status.textContent ||= state === 'partial' ? '部分卡片資料暫時無法讀取。' : '暫時無法讀取卡片資料。';
    status.hidden = false;
  }
  editNotice(editBlocked() ? 'uncertain' : 'idle', editBlocked() ? '牌組更新尚未確認。請重新登入查看。' : '');
  function leave() {
    leaving = true;
    onBack();
  }

  function forgetWeaponRank(inventoryId) {
    returnedWeaponRanks.delete(inventoryId);
    dirtyWeaponRanks.delete(inventoryId);
  }

  function rememberWeaponReturns(returned, tray, stock) {
    const staged = new Set(tray.map(row => row.inventoryId));
    const binder = new Map(stock.filter(row => row.kind === 0 && row.deckIndex === 0).map(row => [row.inventoryId, row]));
    let rank = [...binder.values()].filter(row => !staged.has(row.inventoryId)
      && (row.deckPosition === 0 || returnedWeaponRanks.has(row.inventoryId))).length;
    for (const { inventoryId } of returned) {
      const row = binder.get(inventoryId);
      if (!row) continue;
      const previous = returnedWeaponRanks.get(inventoryId) ?? row.cardPosition;
      returnedWeaponRanks.set(inventoryId, rank);
      if (previous !== rank) {
        // Each changed card goes to the end of Flash's dirty order, even if its rank changes back.
        dirtyWeaponRanks.delete(inventoryId);
        dirtyWeaponRanks.add(inventoryId);
      }
      rank += 1;
    }
  }

  function pendingWeaponRanks(drafts = []) {
    if (!session?.saveLobbyWeaponBinderPositions || session.getLobbyWeaponSynthesisState?.() === 'uncertain') return [];
    const stock = session.initialData?.slotInventory;
    if (!stock) return [];
    const owned = new Set(stock.filter(row => row.kind === 0 && row.deckIndex === 0).map(row => row.inventoryId));
    const moved = new Set(drafts.filter(row => row.kind === 'slot' && row.slotKind === 0).map(row => row.inventoryId));
    const placements = [];
    for (const inventoryId of dirtyWeaponRanks) {
      if (!owned.has(inventoryId)) {
        forgetWeaponRank(inventoryId);
        continue;
      }
      const cardPosition = returnedWeaponRanks.get(inventoryId);
      if (!moved.has(inventoryId) && cardPosition !== undefined) placements.push({ inventoryId, cardPosition });
    }
    return placements;
  }

  const hasPendingEdits = () => projection?.drafts.length || pendingWeaponRanks().length;
  listen(back, 'click', () => {
    if (growth) {
      growth.close();
      return;
    }
    if (combine) {
      combine.close();
      return;
    }
    if (!onBack || busy() || signal.aborted || view.dataset.editState === 'uncertain') return;
    if (hasPendingEdits()) void saveDrafts(true);
    else leave();
  });

  function dispose() {
    if (signal.aborted) return;
    finishDrag(null, false);
    scope.abort();
    route?.removeEventListener('abort', dispose);
    partyAnimation?.cancel();
    view.remove();
  }
  if (route?.aborted) dispose();
  else route?.addEventListener('abort', dispose, { once: true });

  function showPreview(row) {
    const card = row?.slotKey ? undefined : row?.card;
    if (card && card === previewInspection?.card) {
      previewInspection.view.restoreInspection();
      return;
    }
    previewInspection?.scope.abort();
    previewInspection = undefined;
    preview.replaceChildren();
    if (row?.slotKey) slotFace(preview, row);
    else if (row && !card) cardFace(preview, row);
    else if (card) {
      let inspection = inspectionByMaster.get(card.id);
      if (!inspection) {
        inspection = { face: 'front', featIndex: 0, passiveIndex: 0, skillTab: 'active' };
        inspectionByMaster.set(card.id, inspection);
      }
      const fallback = element(preview, 'span', 'lobby-deck-card-fallback');
      fallback.textContent = cardLabel(row);
      const renderScope = new AbortController();
      const request = AbortSignal.any([signal, renderScope.signal]);
      const cardView = mountDeckCharacterInspection(preview, card, request, inspection, {
        readNextGrowth: definition => readCharacterNextGrowth(session?.initialData, definition),
        showTurnCue: !otherKinds.has(card.kind),
      });
      previewInspection = { card, scope: renderScope, view: cardView };
      const { canvas, repaintFront } = cardView;
      canvas.classList.add('lobby-deck-card-face');
      if (card.nextCardId > 0) nextGrowthFaces.set(canvas, repaintFront);
    }
  }

  function selectCard(row, play = true) {
    selection = row;
    syncGrowthEntry();
    syncCombineEntry();
    syncStoryEntry();
    syncDupeEntry();
    if (row && play) playQuestBattleEffect('deck-card', signal);
    showPreview(row);
    const card = row?.card;
    if (slotKinds.has(category)) {
      slotSelections.set(category, row);
      const knownCombined = hasCombinedWeaponFace(row);
      slotDetails.toggleAttribute('data-dedicated-weapon', Boolean(knownCombined && isLobbyCrestWeapon(row.cardId)));
      const showMasterEffect = row?.kind !== 0 || row.combined === false || knownCombined;
      const knownCost = row?.kind !== 0 || typeof row.combined === 'boolean';
      const values = {
        name: row ? card?.name ?? cardLabel(row) : '', color: row ? slotColorNames[row.kind === 0 ? 0 : card?.color] : '',
        cost: knownCost ? card?.cardCost : null, durability: row ? '-' : '', restriction: card?.restrictionLabel,
        level: row ? (knownCombined ? '-' : row.combinedData?.level ?? '-') : '',
        timing: row ? '-' : '', caption: showMasterEffect ? card?.caption : '',
      };
      for (const [key, value] of Object.entries(values)) {
        const text = find(`slot-${key}`);
        text.textContent = String(value ?? '');
        // The weapon rows are name, colour, cost and timing: the first four of DataArea._textSet.
        text.classList.toggle('lobby-deck-small-field', ['name', 'color', 'cost', 'timing'].includes(key)
          && text.textContent.length > 15);
      }
      for (const button of view.querySelectorAll('button[data-slot-key]')) {
        button.setAttribute('aria-pressed', String(Boolean(row?.slotKey === button.dataset.slotKey)));
      }
      return;
    }
    characterSelection = row;
    const [nameEn, alias] = lobbyCardAbNames(card?.abName ?? '');
    const info = {
      name: row ? cardLabel(row) : '', 'name-en': nameEn, alias,
      voice: card && ((card.kind === 0 && card.rarity > 5) || card.kind === 13) ? card.voiceActor : '',
      level: card?.level ?? '', hp: card?.hp ?? '', atk: card?.ap ?? '', def: card?.dp ?? '',
      rarity: card?.rarity ?? '', cost: card?.deckCost ?? '', id: row?.cardId ?? '', caption: card?.caption ?? '',
    };
    for (const [field, value] of Object.entries(info)) {
      const text = find(`card-${field}`);
      text.textContent = String(value ?? '');
      // DataArea.initState: only the first four rows switch to EditCharaCardParamSmall.
      text.classList.toggle('lobby-deck-small-field', ['name', 'name-en', 'alias', 'voice'].includes(field)
        && text.textContent.length > 15);
    }
    for (const button of view.querySelectorAll('button[data-inventory-id]')) {
      button.setAttribute('aria-pressed', String(Boolean(row?.inventoryId && row.inventoryId === Number(button.dataset.inventoryId))));
    }
  }

  function slotFace(parent, row, compact = false, scale = 1) {
    if (hasCombinedWeaponFace(row)) {
      void paintCombinedDeckWeapon(parent, row, { signal, scale });
      return;
    }
    if (row.kind === 0 && row.combined === false && (synthesisMaterialMasters.has(row.cardId)
        || Object.hasOwn(LOBBY_PASSIVE_SYNTHESIS_MATERIALS, row.cardId))) {
      void paintSynthesisMaterialWeapon(parent, row, { signal, scale });
      return;
    }
    const fallback = element(parent, 'span', 'lobby-deck-card-fallback');
    fallback.textContent = cardLabel(row);
    if (!row.card) return;
    const canvas = element(parent, 'canvas', 'lobby-deck-card-face');
    canvas.hidden = true;
    canvas.setAttribute('aria-hidden', 'true');
    const card = row.kind === 0 && row.combined !== false ? { ...row.card, caption: '', combined: row.combined } : row.card;
    void renderDeckSlotCard(canvas, card, { signal, compact }).then(drawn => {
      if (signal.aborted || !drawn) return;
      canvas.hidden = false;
      fallback.hidden = true;
    }).catch(() => {});
  }

  function slotTile(parent, row, x, y, { copies, compact = false, submit, dropZone } = {}) {
    const button = element(parent, 'button', 'lobby-deck-card lobby-deck-slot-card');
    button.type = 'button';
    button.dataset.cardId = String(row.cardId);
    button.dataset.slotKind = String(row.kind);
    button.dataset.slotKey = row.slotKey;
    if (row.inventoryId) button.dataset.slotInventoryId = String(row.inventoryId);
    if (row.combined === true) button.dataset.slotPhysicalId = String(row.physicalInventoryId ?? row.inventoryId);
    if (copies) button.dataset.freeCopies = String(row.binder);
    else {
      button.dataset.deckPosition = String(row.deckPosition);
      button.dataset.cardPosition = String(row.cardPosition);
    }
    button.setAttribute('aria-pressed', String(selection?.slotKey === row.slotKey));
    button.setAttribute('aria-label', copies ? `${cardLabel(row)} ${copies}` : cardLabel(row));
    place(button, x, y, compact ? 28 : 84, compact ? 43 : 120);
    slotFace(button, row, compact, .5);
    if (copies) element(button, 'span', 'lobby-deck-card-copies').textContent = copies;
    if (row.inventoryId && row.card && submit && (row.combined !== true || deckSlotCardCost(row, row.card) !== null)) {
      enableCardDrag(button, row, submit, dropZone);
    }
    button.addEventListener('click', event => {
      if (suppressedClick === button || signal.aborted || busy()) return;
      selectCard(row, event.detail === 0 || (!button.dataset.draggableCard && (!copies || Boolean(row.inventoryId))));
    });
    return button;
  }

  function refreshNextGrowth() {
    const { deckCollection, deckChoices } = session?.initialData ?? {};
    if (signal.aborted || (nextGrowthCollection === deckCollection && nextGrowthDeckChoices === deckChoices)) return;
    nextGrowthCollection = deckCollection;
    nextGrowthDeckChoices = deckChoices;
    for (const face of view.querySelectorAll('canvas.lobby-deck-card-face')) nextGrowthFaces.get(face)?.();
  }

  function cardFace(parent, row, { showNextGrowth = true, nextGrowthScale, signal: faceSignal = signal } = {}) {
    const fallback = element(parent, 'span', 'lobby-deck-card-fallback');
    fallback.textContent = cardLabel(row);
    if (!row.card) return;
    const face = element(parent, 'canvas', 'lobby-deck-card-face');
    face.hidden = true;
    face.setAttribute('aria-hidden', 'true');
    function paint() {
      if (faceSignal.aborted) return;
      const nextGrowth = showNextGrowth ? readCharacterNextGrowth(session?.initialData, row.card) : undefined;
      void renderCharacterCard(face, row.card, {
        signal: faceSignal, nextGrowth, nextGrowthScale: nextGrowth ? nextGrowthScale : undefined,
      }).then(drawn => {
        if (faceSignal.aborted || !drawn) return;
        face.hidden = false;
        fallback.hidden = true;
      }).catch(() => {});
    }
    if (showNextGrowth && row.card.nextCardId > 0) nextGrowthFaces.set(face, paint);
    paint();
  }

  function cardTile(parent, row, x, y, copies, submit, dropZone = isLobbyDeckDrop) {
    const button = element(parent, 'button', 'lobby-deck-card');
    button.type = 'button';
    button.dataset.cardId = String(row.cardId);
    if (row.inventoryId) button.dataset.inventoryId = String(row.inventoryId);
    // BinderArea only removes the drag listeners of a card without a free copy and fades it to
    // 0.3; CharaCardClip keeps its own click, so DataArea still shows the card.
    if (copies) button.dataset.freeCopies = String(row.binder);
    button.setAttribute('aria-pressed', String(Boolean(selection && (row.inventoryId
      ? selection.inventoryId === row.inventoryId : !selection.inventoryId && selection.cardId === row.cardId))));
    button.setAttribute('aria-label', copies ? `${cardLabel(row)} ${copies}` : cardLabel(row));
    place(button, x, y, 84, 120);
    cardFace(button, row);
    if (copies) element(button, 'span', 'lobby-deck-card-copies').textContent = copies;
    if (submit && row.inventoryId && row.card) enableCardDrag(button, row, submit, dropZone);
    // Card buttons are replaced during paging; detached buttons need no lifetime registration.
    button.addEventListener('click', event => {
      if (suppressedClick === button) return;
      // playDeckCardClick belongs to the drag listener a card without a free copy does not have.
      if (!signal.aborted && !busy()) {
        selectCard(row, Boolean(row.inventoryId) && (button.dataset.draggableCard !== 'true' || event.detail === 0));
      }
    });
    return button;
  }

  function enableCardDrag(button, row, submit, dropZone) {
    button.dataset.draggableCard = 'true';
    button.addEventListener('dragstart', event => event.preventDefault());
    button.addEventListener('pointerdown', event => startDrag(event, button, row, submit, dropZone));
  }

  function startDrag(event, button, row, submit, dropZone) {
    if (event.button !== 0 || event.isPrimary === false || signal.aborted) return;
    // A fresh press from the same pointer supersedes a gesture whose release was lost.
    if (drag?.id === event.pointerId) finishDrag(null, false);
    if (busy() || editBlocked()) return;
    const stage = stageRect(view);
    const { left, top, width, height } = stageRect(button);
    const pointer = stagePoint(event, view);
    drag = {
      id: event.pointerId, button, row, submit, dropZone, left: left - stage.left, top: top - stage.top,
      startX: pointer.clientX - stage.left, startY: pointer.clientY - stage.top, width: width ?? parseFloat(button.style.width),
      height: height ?? parseFloat(button.style.height), ghost: null,
    };
    if (row.slotKey) button.dataset.grabbed = 'true';
    button.setPointerCapture(event.pointerId);
    playQuestBattleEffect('deck-card', signal);
  }

  function moveDrag(event) {
    const active = drag;
    if (!active || active.id !== event.pointerId) return;
    // Like Flash's stageX/stageY, use the stage's current origin after page scroll or resize.
    const origin = stageRect(view);
    const pointer = stagePoint(event, view);
    const x = pointer.clientX - origin.left;
    const y = pointer.clientY - origin.top;
    const dx = x - active.startX;
    const dy = y - active.startY;
    if (!active.ghost && Math.hypot(dx, dy) < 4) return;
    if (!active.ghost) {
      active.ghost = element(view, 'div', 'lobby-deck-drag-ghost');
      if (active.row.slotKey) active.ghost.dataset.slotKind = String(active.row.kind);
      if (active.row.combined === true) active.ghost.dataset.slotPhysicalId = String(active.row.inventoryId);
      active.ghost.setAttribute('aria-hidden', 'true');
      const card = active.button.querySelector('canvas:not([hidden])');
      const weapon = active.button.querySelector('.lobby-deck-combine-face:not([hidden])');
      if (weapon) {
        active.ghost.append(weapon.cloneNode(true));
      } else if (card) {
        const clone = element(active.ghost, 'canvas', 'lobby-deck-card-face');
        clone.width = card.width;
        clone.height = card.height;
        clone.style.imageRendering = 'auto';
        clone.getContext('2d')?.drawImage(card, 0, 0);
      } else if (active.row.combined === true) {
        slotFace(active.ghost, active.row, false, .5);
      } else {
        element(active.ghost, 'span', 'lobby-deck-card-fallback').textContent = cardLabel(active.row);
      }
      const stock = active.row.slotKey && active.button.querySelector('.lobby-deck-card-copies');
      if (stock) element(active.ghost, 'span', 'lobby-deck-card-copies').textContent = stock.textContent;
      active.button.dataset.dragged = 'true';
      editNotice('dragging');
    }
    const left = active.left + dx;
    const top = active.top + dy;
    place(active.ghost, left, top, active.width, active.height);
    return { x, y, left, top };
  }

  function finishDrag(event, drop) {
    const active = drag;
    if (!active || (event && event.pointerId !== active.id)) return;
    const release = drop ? moveDrag(event) : null;
    drag = null;
    delete active.button.dataset.grabbed;
    if (active.button.hasPointerCapture(active.id)) active.button.releasePointerCapture(active.id);
    if (!active.ghost) return;
    suppressedClick = active.button;
    setTimeout(() => {
      if (suppressedClick === active.button) suppressedClick = null;
    }, 0);
    const destination = release ? active.dropZone(release.x, release.y) : null;
    const removeGhost = () => {
      active.ghost.remove();
      delete active.button.dataset.dragged;
    };
    const result = destination !== false && destination !== null && active.submit(active.row, destination, {
      inventoryId: active.row.inventoryId,
      left: release.left,
      top: release.top,
      focus: active.button,
    });
    if (view.dataset.editState === 'dragging') editNotice(projection.drafts.length ? 'draft' : 'idle');
    if (result) {
      removeGhost();
      return;
    }
    if (!event || view.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      removeGhost();
      return;
    }
    if (active.row.slotKey) active.ghost.style.opacity = '1';
    const animation = active.ghost.animate([{ left: `${active.left}px`, top: `${active.top}px` }],
      { duration: 200, easing: returnCardEase, fill: 'forwards' });
    void animation.finished.then(removeGhost, removeGhost);
  }
  // A lost capture can be retargeted to the document when its button is removed.
  const pointerScope = { signal, capture: true };
  const document = view.ownerDocument;
  document.addEventListener('pointermove', moveDrag, pointerScope);
  document.addEventListener('pointerup', event => finishDrag(event, true), pointerScope);
  document.addEventListener('pointercancel', event => finishDrag(event, false), pointerScope);
  document.addEventListener('lostpointercapture', event => finishDrag(event, false), pointerScope);
  listen(document.defaultView, 'blur', () => finishDrag(null, false));
  listen(view, 'keydown', event => {
    if (event.key !== 'Escape' || !drag) return;
    event.preventDefault();
    finishDrag(null, false);
  });

  function renderScene(manifest, catalog, characterCatalog, eventColors, slotResources, filterNames) {
    draw(chrome, manifest.background);
    draw(chrome, manifest.arrowsDivider);
    const characterParameters = draw(chrome, manifest.details);
    const slotParameters = new Map();
    const caseDepths = new Map();
    const casePaper = { url: deckCase.href, x: 115, y: 443, width: 329, height: 156 };
    const slotTabsHaveOwnArt = Object.values(manifest.caseTabs).every(tab => tab.slot);
    let slotCatalog = new Map();
    const volume = element(chrome, 'div', null, 'volume');
    const marker = element(chrome, 'div', null, 'marker');
    const search = draw(chrome, manifest.search);
    const previous = control(controls, 'previous', '上一個牌組', manifest.buttons.previous);
    const next = control(controls, 'next', '下一個牌組', manifest.buttons.next);
    // DeckArea._name: a ValidTextInput (maxChars 23, restrict "^\",") whose Enter runs DeckEditor.renameDeck on the
    // shown deck, refused in a Raid like reset. LobbyServer then sends CS7 and DeckArea reloads.
    const nameField = deckName.lastElementChild;
    if (session?.renameLobbyDeck) {
      // The Flash field selects its whole text when a click focuses it, so typing replaces the name.
      let selectOnFocus = false;
      listen(nameField, 'pointerdown', () => { selectOnFocus = view.ownerDocument.activeElement !== nameField; });
      listen(nameField, 'pointerup', event => {
        if (!selectOnFocus) return;
        selectOnFocus = false;
        event.preventDefault();
        nameField.select();
      });
      listen(nameField, 'focus', () => nameField.select());
      listen(nameField, 'input', () => {
        const value = nameField.value.replace(/[",]/g, '');
        if (value !== nameField.value) nameField.value = value;
      });
      listen(nameField, 'keydown', event => {
        if (event.key !== 'Enter' || event.isComposing || busy() || signal.aborted) return;
        event.preventDefault();
        const deck = decks[deckIndex];
        if (!deck) return;
        if (deck.status === CDS_RAID) {
          onDeckMessage?.('lobby-deck-raid-locked', '警告', '由於正在參與渦的戰鬥所以無法變更', nameField);
          return;
        }
        if (!session.renameLobbyDeck(deck.index, nameField.value)) return;
        const update = projectLobbyDeckInventory(session.initialData, projection.drafts, catalog, eventColors, slotCatalog);
        if (update) renderProjection(update);
      });
    } else nameField.readOnly = true;
    // BG.deckdelete (the 「reset」 plate): DeckEditView.pushDeleteButtonHandler plays SE.playClick and runs
    // DeckEditor.deleteDeck, which refuses a deck in a Raid with CharaCardDeck.checkUseRaidDuel's alert and otherwise
    // sends every character back to the Binder from the last position to the first, keeping the deck itself.
    // edit_deck_base deckdelete's hitTest shape is (4,2) 56x20 inside its 65x24 art at (216,632).
    const remove = control(controls, 'delete', '清空牌組', { ...manifest.buttons.delete, hit: [220, 634, 56, 20] });
    remove.disabled = !session?.removeDeckCard;
    listen(remove, 'click', () => {
      if (busy() || signal.aborted) return;
      playBackClick();
      clearDeck();
    });
    const backPage = control(controls, 'binder-previous', '卡冊上一頁', manifest.buttons['binder-prev']);
    const nextPage = control(controls, 'binder-next', '卡冊下一頁', manifest.buttons['binder-next']);
    // DeckEditView hands BG.dupe (depth 43, under BG.story at 45) to the character DataArea, which the monster and
    // other tabs share. DataArea.dupeVisibleUpdate shows it with the 「持有數N」 count for a card of rarity under 6
    // that is not a rental while the avatar holds a copy ticket (item 10); a rental card leaves both as they were.
    if (manifest.buttons.dupe && session?.sendLobbyCopyCard) {
      const dupeEntry = control(controls, 'dupe', '複製卡片', manifest.buttons.dupe);
      const dupeCount = element(controls, 'p', null, 'dupe-count');
      dupeEntry.hidden = dupeCount.hidden = true;
      const tickets = () => (session.readAvatarItems?.()?.rows ?? []).filter(row => row.itemId === COPY_CARD_TICKET).length;
      // Returning to a character tab shows the DataArea's card again, which shows the button and count anew.
      syncDupeEntry = () => {
        const card = selection?.card;
        if (slotKinds.has(category)) {
          dupeEntry.hidden = dupeCount.hidden = true;
          return;
        }
        if (!card) return;
        if (card.rarity > 5) {
          dupeEntry.hidden = dupeCount.hidden = true;
          return;
        }
        if (card.kind === CC_KIND_RENTAL) return;
        const count = tickets();
        dupeCount.textContent = `持有數${count}`;
        dupeEntry.hidden = dupeCount.hidden = count === 0;
      };
      const confirm = mountDupeSendPanel(view, signal);
      let copying = false;
      listen(dupeEntry, 'click', async () => {
        const cardId = selection?.cardId;
        if (copying || !cardId || busy() || signal.aborted) return;
        playBackClick();
        copying = true;
        try {
          // DeckEditView.pushYesDupeButtonHandler copies the card DataArea shows when YES is pressed.
          if (await confirm(dupeEntry) && selection?.cardId) session.sendLobbyCopyCard(selection.cardId);
        } finally {
          copying = false;
        }
      });
      session.subscribeLobbyAchievementEvents?.(event => {
        if (signal.aborted) return;
        if (event.kind === 'copy-card-success') {
          // LobbyServer.scCopyCardSuccess: Alerter, then BinderArea and CombineListArea reload and
          // DeckEditView.copyDoneHandler refreshes the ticket count.
          onDeckMessage?.('lobby-deck-copy-card', '訊息', '已成功複製卡片。', dupeEntry);
          const update = projectLobbyDeckInventory(session.initialData, projection?.drafts ?? [], catalog, eventColors, slotCatalog);
          if (update) renderProjection(update);
          if (!slotKinds.has(category)) syncDupeEntry();
        } else if (event.kind === 'copy-card-error') onDeckMessage?.('lobby-deck-copy-card-error', '警告', ERROR_STRINGS[event.code], dupeEntry);
      }, { signal });
    }
    // DeckEditView hands BG.story to the character DataArea only: DataArea.showCard shows it while the selected
    // card's bookExist holds and opens CharaCardClip.pushStoryHandler's StoryClip over the view.
    if (manifest.buttons.story && session?.readLibraryCatalog) {
      const storyEntry = control(controls, 'story', '閱讀故事', manifest.buttons.story);
      storyEntry.hidden = true;
      const storyView = mountLobbyLibraryStory(view, { session, signal, onStoryMusic, onRaidHelpUpdate });
      let storyIds = new Map();
      const storyOf = () => (category === 'character' ? storyIds.get(selection?.cardId) ?? 0 : 0);
      syncStoryEntry = () => { storyEntry.hidden = !(storyOf() > 0); };
      void session.readLibraryCatalog({ signal }).then(catalog => {
        if (signal.aborted) return;
        storyIds = new Map(catalog.cards.filter(card => card.storyId > 0).map(card => [card.id, card.storyId]));
        syncStoryEntry();
      }, () => {});
      listen(storyEntry, 'click', () => {
        const storyId = storyOf();
        if (storyId > 0 && !busy() && !signal.aborted) storyView.open(storyId, storyEntry);
      });
    }
    const sort = element(controls, 'select', 'lobby-deck-select', 'sort');
    sort.setAttribute('aria-label', '卡冊排序');
    const filter = element(controls, 'select', 'lobby-deck-select', 'filter');
    filter.setAttribute('aria-label', '搜尋角色');
    // SortArea and SelectArea ComboBoxes: dropdownWidth 95 under the 96 x 18 fields at y 423, five and ten rows.
    mountFlexSelectList(sort, element(controls, 'div', 'lobby-deck-select-list'), { x: 24, y: 441, width: 95, signal });
    mountFlexSelectList(filter, element(controls, 'div', 'lobby-deck-select-list'), { x: 452, y: 441, width: 95, rowCount: 10, signal });
    function paintSortOptions() {
      const slotBrowse = slotKinds.has(category);
      sort.replaceChildren();
      for (const [value, label] of slotBrowse ? slotSortChoices : sortChoices) {
        const option = element(sort, 'option');
        option.value = value;
        option.textContent = label;
      }
      sort.value = slotBrowse ? slotOrders.get(category) ?? 'id' : order;
    }
    let decks = projection?.decks ?? [];
    let equipmentCostSeats = new Set();

    function loadEquipmentCostSeats(editType) {
      const seats = decks[deckIndex]?.cards.map(({ position }) => position) ?? [];
      // DeckArea.loadDeckData reveals occupied rows in Character/Monster and
      // clears vacant rows in every view. Tab changes alone only affect the role area.
      const reveal = editType === 'character' || editType === 'monster';
      equipmentCostSeats = new Set(seats.filter(position => reveal || equipmentCostSeats.has(position)));
    }
    loadEquipmentCostSeats(lastDeckCategories.get(session) ?? 'character');
    if (session) lastDeckCategories.set(session, category);

    const ownedGroups = () => (projection?.groups ?? []).map(group => ({ ...group, card: catalog.get(group.cardId) }));
    let groups = ownedGroups();

    function paintCharacterFilter() {
      const identities = new Map([[0, '- ALL -']]);
      // CharaSelectComboBox lists every released character, owned or not; its index is the character ID.
      for (const [index, name] of (filterNames ?? []).entries()) identities.set(index + 1, name);
      for (const { card } of filterNames ? [] : groups) {
        if (!card || bookCategory(card) !== 'character') continue;
        const base = deckCharacterIdentity(card);
        if (Number.isSafeInteger(base)) identities.set(base, card.name);
      }
      filter.replaceChildren();
      for (const [id, name] of identities) {
        const option = element(filter, 'option');
        option.value = String(id);
        option.textContent = name;
      }
      filter.value = String(character);
    }

    function binderRows() {
      const rows = groups.filter(({ card }) => card && bookCategory(card) === category && (!character || category !== 'character'
        // CharaCardInventory.getTypeItems: the brown Oran (55) does not list the black and white one (56).
        || ([card?.parentId, card?.characterId, card?.unlightCharacterId].includes(character)
          && !(character === 55 && card?.characterId === 56))));
      if (order === 'name') rows.sort((a, b) => {
        const left = cardLabel(a), right = cardLabel(b);
        return Number(left > right) - Number(left < right);
      });
      else if (order !== 'id') rows.sort((a, b) => (a.card?.[order] ?? 0) - (b.card?.[order] ?? 0));
      return rows;
    }

    const identifySlot = row => ({ ...row, card: slotCatalog.get(row.kind)?.get(row.cardId) });

    async function loadWeapon(cardId, scope) {
      const definitions = slotCatalog.get(0);
      if (definitions?.has(cardId)) return definitions.get(cardId);
      const loaded = await readSlotCatalog([{ kind: 0, cardId }], scope ?? signal);
      const definition = loaded.get(0)?.get(cardId);
      if (definition) slotCatalog.get(0)?.set(cardId, definition);
      return definition;
    }

    function slotBinderRows(kind) {
      const rows = groupDeckSlotInventory(projection?.slots, kind).map(group => identifySlot({ ...group, slotKey: `binder-${kind}-${group.key}` }));
      const field = slotOrders.get(category) ?? 'id';
      if (field === 'name') rows.sort((a, b) => {
        const left = a.card?.name ?? '', right = b.card?.name ?? '';
        return Number(left > right) - Number(left < right);
      });
      else if (field === 'cardCost') rows.sort((a, b) => (a.card?.cardCost ?? 0) - (b.card?.cardCost ?? 0));
      return rows;
    }

    function paintBinder(delta = 0) {
      const kind = slotKinds.get(category);
      const slotBrowse = kind !== undefined;
      const rows = slotBrowse ? slotBinderRows(kind) : binderRows();
      const count = Math.max(1, Math.ceil(rows.length / pageSize));
      page = (page + delta + count) % count;
      binderPages.set(category, page);
      binder.replaceChildren();
      binder.dataset.category = category;
      view.dataset.category = category;
      for (const [index, row] of rows.slice(page * pageSize, (page + 1) * pageSize).entries()) {
        const copies = `${row.binder}/${row.total}`;
        const [x, y] = lobbyDeckBinderPosition(index);
        if (slotBrowse) slotTile(binder, row, x, y, { copies, submit: draftSlotEquip, dropZone: lobbyDeckSlotParent });
        else cardTile(binder, row, x, y, copies, draftBinderCard);
      }
      pageLabel.textContent = `${page + 1}/${count}`;
      // BG.binderPrev/binderNext stay live SimpleButtons on a single page (hand cursor and over skin); a turn is a no-op.
      binder.dataset.pages = String(count);
      filter.hidden = search.hidden = category !== 'character';
      characterParameters.hidden = characterDetails.hidden = slotBrowse;
      slotDetails.hidden = !slotBrowse;
      for (const [key, panel] of slotParameters) panel.hidden = category !== key;
      for (const [key, tab] of tabs) tab.setAttribute('aria-pressed', String(key === category));
      for (const tab of party.querySelectorAll('[data-case-category]')) {
        tab.setAttribute('aria-pressed', String(tab.dataset.caseCategory === category));
      }
    }

    function paintEquipped(main, deck, kind, previousSlots, active) {
      for (const member of deck.cards) {
        const actor = element(main, 'div', 'lobby-deck-slot-parent');
        if (active) {
          actor.dataset.cardId = String(member.cardId);
          actor.dataset.deckPosition = String(member.position);
        } else actor.dataset.deckPreviewCard = String(member.cardId);
        actor.setAttribute('aria-hidden', 'true');
        place(actor, 143 + member.position * 89, 463, 84, 120);
        cardFace(actor, { ...member, card: catalog.get(member.cardId) });
      }
      const translucentPaper = draw(main, casePaper);
      translucentPaper.classList.add('lobby-deck-slot-case');
      if (slotTabsHaveOwnArt) translucentPaper.classList.add('lobby-deck-slot-case-paper-only');
      if (kind === 2) {
        for (const member of deck.cards) {
          const mask = catalog.get(member.cardId)?.slot;
          const colors = Number.isSafeInteger(mask) ? [...String(mask)].map(Number).filter(color => color >= 1 && color <= 7).sort((a, b) => a - b) : [];
          for (let index = 0; index < 6; index += 1) {
            const marker = element(main, 'span', 'lobby-deck-event-slot');
            marker.setAttribute('aria-hidden', 'true');
            place(marker, 142 + member.position * 88 + index % 3 * 30, 468 + Math.floor(index / 3) * 65, 28, 43);
            styleDeckEventSlot(marker, colors[index] ?? 0);
          }
        }
      }
      const equipped = (projection.slots ?? []).filter(row => row.kind === kind && row.deckIndex === deck.index);
      for (const item of equipped) {
        const row = identifySlot({ ...item, slotKey: `party-${item.inventoryId}` });
        const [x, y] = lobbyDeckEquippedPosition(kind, row.deckPosition, row.cardPosition);
        if (!active) {
          const face = element(main, 'div', 'lobby-deck-slot-parent');
          face.dataset.deckPreviewSlot = String(row.cardId);
          face.setAttribute('aria-hidden', 'true');
          place(face, x, y, kind === 2 ? 28 : 84, kind === 2 ? 43 : 120);
          slotFace(face, row, kind === 2, .5);
          continue;
        }
        const tile = slotTile(main, row, x, y, { compact: kind === 2, submit: draftSlotUnequip, dropZone: isLobbyBinderDrop });
        const previous = previousSlots?.find(slot => slot.inventoryId === row.inventoryId && slot.deckIndex === deck.index);
        if (kind === 2 && previous && previous.cardPosition !== item.cardPosition
            && !view.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches) {
          const [oldX, oldY] = lobbyDeckEquippedPosition(kind, previous.deckPosition, previous.cardPosition);
          tile.animate([{ transform: `translate(${oldX - x}px, ${oldY - y}px)` }, { transform: 'translate(0, 0)' }],
            { duration: 200, easing: returnCardEase });
        }
      }
    }

    function caseTransform([x, y, scale, rotation]) {
      // Flash's positive Z points away from the viewer; CSS's points toward it.
      return `translate(${x - 215}px, ${y - 443}px) rotateY(${-rotation}deg) scale(${scale})`;
    }

    function caseDepth(index) {
      // DeckArea keeps loaded cases and inserts newly seen ones behind the existing cases at depth 0.
      if (!caseDepths.has(index)) caseDepths.set(index, -caseDepths.size);
      return caseDepths.get(index);
    }

    function paintCaseTabs(panel, active) {
      for (const [key, over] of Object.entries(manifest.caseTabs)) {
        const tab = element(panel, 'button', 'lobby-deck-art-button lobby-deck-case-tab', active ? `case-tab-${key}` : null);
        tab.type = 'button';
        tab.tabIndex = active ? 0 : -1;
        tab.dataset.caseCategory = key;
        tab.setAttribute('aria-label', categories[key]);
        tab.setAttribute('aria-pressed', String(key === category));
        const x = 115 + over.x, y = 443 + over.y;
        place(tab, x, y, over.width, over.height);
        const slot = slotTabsHaveOwnArt && slotKinds.has(category) ? over.slot : null;
        if (slot) draw(tab, slot.up, over.x, over.y).dataset.skin = 'up';
        draw(tab, slot?.over ?? over, over.x, over.y).dataset.skin = 'over';
      }
    }

    function sideCase(deck, index, slotKind) {
      const panel = element(party, 'div', `lobby-deck-side-case lobby-deck-side-${index === 0 ? 'left' : 'right'}`);
      panel.dataset.previewDeckIndex = String(deck.index);
      panel.style.transform = caseTransform(deckCasePositions[index]);
      panel.style.zIndex = String(caseDepth(deck.index));
      draw(panel, casePaper).classList.add('lobby-deck-case-paper');
      if (slotKind !== undefined) paintEquipped(panel, deck, slotKind, undefined, false);
      else for (const member of deck.cards) {
        const face = element(panel, 'div', 'lobby-deck-slot-parent');
        face.dataset.deckPreviewCard = String(member.cardId);
        face.setAttribute('aria-hidden', 'true');
        place(face, 143 + member.position * 89, 463, 84, 120);
        cardFace(face, { ...member, card: catalog.get(member.cardId) });
      }
      paintCaseTabs(panel, false);
      return panel;
    }

    function paintDeck(delta = 0, previousCards, released, previousSlots) {
      previous.disabled = next.disabled = decks.length < 2;
      const deck = decks[deckIndex];
      if (!deck) return;
      const focusedTab = view.ownerDocument.activeElement?.closest('.lobby-deck-case-tab')?.dataset.caseCategory;
      view.dataset.deckIndex = String(deck.index);
      party.dataset.deckIndex = String(deck.index);
      party.replaceChildren();
      const slotKind = slotKinds.get(category);
      const sides = new Map();
      const activeDepth = caseDepth(deck.index);
      if (decks.length > 1) {
        sides.set(0, sideCase(decks[(deckIndex - 1 + decks.length) % decks.length], 0, slotKind));
        sides.set(2, sideCase(decks[(deckIndex + 1) % decks.length], 2, slotKind));
      }
      const main = element(party, 'div', 'lobby-deck-main-case');
      main.style.zIndex = String(activeDepth);
      draw(main, casePaper).classList.add('lobby-deck-case-paper');
      const reducedMotion = view.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (slotKind !== undefined) paintEquipped(main, deck, slotKind, previousSlots, true);
      else {
        for (let position = 0; position < 3; position += 1) {
          const slot = element(main, 'div', 'lobby-deck-drop-slot', `slot-${position}`);
          place(slot, 143 + position * 89, 489, 85, 121);
          slot.setAttribute('aria-hidden', 'true');
          slot.dataset.dropState = deck.cards.some(row => row.position === position) ? 'occupied'
            : !editBlocked() && deckAppendPosition(deck) === position ? 'available' : 'blocked';
        }
        for (const row of deck.cards) {
          if (row.position > 2) continue;
          const left = 143 + row.position * 89;
          const top = 463;
          const tile = cardTile(main, { ...row, card: catalog.get(row.cardId) }, left, top,
            undefined, draftPartyCard, lobbyPartyDropZone);
          tile.dataset.deckPosition = String(row.position);
          const oldPosition = previousCards?.find(entry => entry.inventoryId === row.inventoryId)?.position;
          if (!reducedMotion && oldPosition !== undefined && oldPosition !== row.position) {
            const fromRelease = released?.inventoryId === row.inventoryId;
            const dx = fromRelease ? released.left - left : (oldPosition - row.position) * 89;
            const dy = fromRelease ? released.top - top : 0;
            tile.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
              { duration: 200, easing: returnCardEase });
          }
        }
      }
      paintCaseTabs(main, true);
      if (focusedTab) focusForKeyboard(party.querySelector(`[data-case-category="${focusedTab}"][tabindex="0"]`));
      deckName.firstElementChild.textContent = `${deck.index}. `;
      // DeckArea.loadDeckName rewrites the field on every reload, dropping an unsent edit.
      deckName.lastElementChild.value = deck.name;
      deckName.dataset.current = String(deckIndex === projection.selected);
      total.textContent = lobbyDeckDisplayedCost(deck, projection.slots, slotCatalog.get(0)) ?? '';
      for (const { position, base, correction } of deckCharacterCosts(deck.cards, catalog)) {
        if (slotKind !== undefined && !equipmentCostSeats.has(position)) continue;
        const label = element(party, 'span', 'lobby-deck-member-cost');
        place(label, 110 + position * 89, 605, 150, 24);
        label.dataset.correction = String(correction);
        const value = element(label, 'span', 'lobby-deck-member-cost-base');
        value.textContent = String(base);
        if (correction) {
          // DeckArea centers the base against the correction width, and the correction against the sum width.
          const added = element(label, 'small', 'lobby-deck-member-cost-add');
          value.dataset.widthText = ` +${correction}`;
          added.textContent = value.dataset.widthText;
          added.dataset.widthText = String(base + correction);
        }
      }
      volume.replaceChildren();
      marker.replaceChildren();
      const volumeSkin = manifest.volumes[Math.min(decks.length, manifest.volumes.length) - 1];
      if (volumeSkin) draw(volume, volumeSkin);
      if (deckIndex < manifest.volumes.length) draw(marker, { ...manifest.indexMarker,
        x: manifest.indexMarker.x + 9.958191 * deckIndex });
      if (delta && !reducedMotion && sides.size) {
        const slide = (panel, from, to, opacity = 1) => panel.animate([
          { transform: caseTransform(from), opacity }, { transform: caseTransform(to), opacity: 1 },
        ], { duration: 150, easing: 'cubic-bezier(.47,0,.745,.715)' });
        const exiting = delta > 0 ? 0 : 2;
        const entering = 2 - exiting;
        const center = deckCasePositions[1];
        partyAnimation?.cancel();
        partyAnimation = slide(main, deckCasePositions[entering], center);
        slide(sides.get(exiting), center, deckCasePositions[exiting]);
        slide(sides.get(entering), [215 - delta * 225, 458, .3, deckCasePositions[entering][3]], deckCasePositions[entering], 0);
      }
    }

    function renderProjection(update, previousCards, released, previousSlots) {
      const focused = view.ownerDocument.activeElement?.dataset.slotPhysicalId;
      projection = update;
      decks = update.decks;
      loadEquipmentCostSeats(category);
      groups = ownedGroups();
      paintBinder();
      paintDeck(0, previousCards, released, previousSlots);
      if (category === 'weapon' && selection?.combined === true) {
        const physicalId = selection.physicalInventoryId ?? selection.inventoryId;
        const current = update.slots?.find(row => row.inventoryId === physicalId && row.combined === true);
        const selected = current && current.deckIndex === decks[deckIndex]?.index
          ? identifySlot({ ...current, slotKey: `party-${physicalId}` })
          : slotBinderRows(0).find(row => row.physicalInventoryId === physicalId);
        selectCard(selected, false);
        if (selected && focused === String(physicalId)) focusForKeyboard(view.querySelector(`button[data-slot-key="${selected.slotKey}"]`));
      }
    }

    function draftBinderCard(row, _destination, { focus }) {
      if (busy() || editBlocked()) return false;
      const deck = decks[deckIndex];
      // The original full-party drop returns the card to its Binder slot without a warning.
      if (deck?.cards.length >= 3) return false;
      const position = deckAppendPosition(deck);
      if (position === null || !row.inventoryId || !session.addDeckCard) {
        editNotice('rejected', '此卡片無法放入牌組');
        return false;
      }
      const current = deck.cards.map(({ cardId }) => catalog.get(cardId));
      if (partyContainsCharacter(current, row.card)) {
        editNotice('rejected');
        onDeckDuplicateCharacter?.(focus);
        return false;
      }
      if (!canAppendDeckCharacter(row.card, current)) {
        const reason = position === 0 && bookCategory(row.card) === 'monster' ? '怪物卡不能放在牌組第一張' : '此卡片無法放入牌組';
        editNotice('rejected', reason);
        return false;
      }
      return stageCardMove(row, deck, { kind: 'append' });
    }

    function draftPartyCard(row, destination, released) {
      if (busy() || editBlocked()) return false;
      // The original card follows the pointer and receives its selection click on release.
      selectCard(row, false);
      const deck = decks[deckIndex];
      if (destination !== 'binder') return draftPartySwap(row, deck, destination, released);
      const { cards, blocked } = planDeckRosterRemoval(deck, row.inventoryId, projection.slots, catalog);
      if (!session.removeDeckCard || blocked) {
        const message = blocked === 'slots' ? '此角色或後續位置的裝備資料需先確認。' : '此卡片無法放回卡冊。';
        editNotice('rejected', message);
        return false;
      }
      return stageCardMove(row, deck, { kind: 'remove', returnedInventoryIds: cards.map(card => card.inventoryId) });
    }

    function clearDeck() {
      const deck = decks[deckIndex];
      if (!deck) return;
      if (deck.status === CDS_RAID) {
        onDeckMessage?.('lobby-deck-raid-locked', '警告', '由於正在參與渦的戰鬥所以無法變更', remove);
        return;
      }
      if (editBlocked() || !deck.cards.length) return;
      const drafts = [...projection.drafts];
      let update = projection;
      let current = deck;
      while (current?.cards.length) {
        const last = current.cards.reduce((a, b) => (b.position > a.position ? b : a));
        const { cards, blocked } = planDeckRosterRemoval(current, last.inventoryId, update.slots, catalog);
        if (blocked) break;
        const draft = { inventoryId: last.inventoryId, cardId: last.cardId, deckIndex: deck.index, kind: 'remove',
          returnedInventoryIds: cards.map(card => card.inventoryId) };
        const next = projectLobbyDeckInventory(session.initialData, [...drafts, draft], catalog, eventColors, slotCatalog);
        if (!next?.drafts.includes(draft)) break;
        drafts.push(draft);
        update = next;
        current = next.decks.find(row => row.index === deck.index);
      }
      if (update === projection) {
        editNotice('rejected', deckMoveRejectedMessage('remove'));
        return;
      }
      editNotice('draft');
      renderProjection(update, deck.cards);
    }

    function draftPartySwap(row, deck, position, released) {
      if (!['character', 'monster', 'other'].includes(category) || deck.cards.length !== 3 || row.position === position) return false;
      const target = deck.cards[position];
      const blocked = deckSwapBlock(deck, row.inventoryId, target.inventoryId, projection.slots, catalog, eventColors);
      if (blocked === 'monster-first') {
        editNotice('rejected');
        onMonsterFirst?.(released.focus);
        return false;
      }
      if (!session.swapDeckCards || blocked) {
        editNotice('rejected', blocked === 'slots' ? '此角色或目標位置的裝備資料需先確認。' : '無法交換角色位置。');
        return false;
      }
      return stageCardMove(row, deck, { kind: 'swap', targetInventoryId: target.inventoryId, targetCardId: target.cardId }, released);
    }

    function draftSlotEquip(row, position) {
      return stageSlotMove(row, position, 'equip');
    }

    function draftSlotUnequip(row) {
      return stageSlotMove(row, row.deckPosition, 'unequip');
    }

    function stageSlotMove(row, position, direction) {
      if (busy() || editBlocked() || !session.editDeckSlot) return false;
      selectCard(row, false);
      const deck = decks[deckIndex];
      const draft = { kind: 'slot', slotKind: row.kind, cardId: row.cardId, inventoryId: row.inventoryId,
        deckIndex: deck.index, deckPosition: position, direction };
      const update = projectLobbyDeckInventory(session.initialData, [...projection.drafts, draft], catalog, eventColors, slotCatalog);
      if (!update?.drafts.includes(draft)) return 'snap'; // BinderArea reloads an invalid in-zone card immediately.
      playQuestBattleEffect('deck-set', signal);
      editNotice('draft');
      renderProjection(update, undefined, undefined, projection.slots);
      return true;
    }

    function stageCardMove(row, deck, move, released) {
      const { kind } = move;
      const draft = { inventoryId: row.inventoryId, cardId: row.cardId, deckIndex: deck.index, ...move };
      const previous = projection.drafts.at(-1);
      const undoRemoval = kind === 'remove' && move.returnedInventoryIds.length === 1
        && previous?.kind === 'append' && previous.inventoryId === row.inventoryId;
      const undoSwap = kind === 'swap' && previous?.kind === 'swap'
        && ((previous.inventoryId === draft.inventoryId && previous.targetInventoryId === draft.targetInventoryId)
          || (previous.inventoryId === draft.targetInventoryId && previous.targetInventoryId === draft.inventoryId));
      const undo = previous?.deckIndex === deck.index && (undoRemoval || undoSwap);
      const drafts = undo ? projection.drafts.slice(0, -1) : [...projection.drafts, draft];
      const update = projectLobbyDeckInventory(session.initialData, drafts, catalog, eventColors, slotCatalog);
      if (!update || (!undo && !update.drafts.includes(draft))) {
        editNotice('rejected', deckMoveRejectedMessage(kind));
        return false;
      }
      if (kind !== 'swap') playQuestBattleEffect('deck-set', signal);
      if (kind === 'append') selectCard(row, false);
      editNotice(update.drafts.length ? 'draft' : 'idle');
      renderProjection(update, kind === 'append' ? undefined : deck.cards, released);
      return true;
    }

    function deckMoveRejectedMessage(kind) {
      if (kind === 'swap') return '無法交換角色位置。';
      if (kind === 'slot') return '無法變更裝備，請確認卡冊。';
      return kind === 'remove' ? '此卡片無法放回卡冊。' : '此卡片無法放入牌組';
    }

    async function persistSlotMove(deck, { cardId, inventoryId, deckIndex, deckPosition, slotKind, direction }) {
      const { slotInventory, deckCollection } = session.initialData;
      const binderCardId = deckCollection.binder[0]?.cardId ?? null;
      const options = { inventoryId, deckIndex, deckPosition, kind: slotKind, direction };
      const changes = planDeckSlotEdit(deck, slotInventory, { ...options, binderCardId }, catalog, slotCatalog.get(slotKind));
      if (!changes) throw new SessionError('deck-slot-unavailable');
      const receipt = await session.editDeckSlot(inventoryId, { ...options, signal });
      if (signal.aborted) return;
      const live = session.initialData.slotInventory;
      const same = (row, expected) => row?.inventoryId === expected.inventoryId && row.kind === expected.kind
        && row.cardId === expected.cardId && row.deckIndex === expected.deckIndex && row.deckPosition === expected.deckPosition
        && row.cardPosition === expected.cardPosition
        && (expected.combined !== true || (row.combined === true && row.combinedData === expected.combinedData));
      if (!receipt?.verified || receipt.inventoryId !== inventoryId || receipt.cardId !== cardId || receipt.kind !== slotKind
          || receipt.deckIndex !== deckIndex || receipt.deckPosition !== deckPosition || receipt.direction !== direction
          || receipt.slotRows.length !== changes.length || !changes.every(({ after }, index) =>
            same(receipt.slotRows[index], after) && live?.some(row => same(row, after)))) {
        throw new Error('Mismatch in the verified slot inventory');
      }
      for (const { after } of changes) if (after.kind === 0) forgetWeaponRank(after.inventoryId);
    }

    function confirmWeaponRanks(placements, rows, rejected = false) {
      const matches = (row, placement) => row.kind === 0 && row.deckIndex === 0 && row.deckPosition === 0
        && row.inventoryId === placement.inventoryId && row.cardPosition === placement.cardPosition;
      if (!Array.isArray(rows) || (rejected ? rows.length >= placements.length : rows.length !== placements.length)
          || rows.some((row, index) => !matches(row, placements[index])
            || !session.initialData.slotInventory?.some(stock => matches(stock, placements[index])))) {
        throw new Error('Mismatch in the verified Binder weapon positions');
      }
      for (const row of rows) forgetWeaponRank(row.inventoryId);
      if (rejected) forgetWeaponRank(placements[rows.length].inventoryId);
    }

    // Flash applies card moves locally and writes pending changes from DeckEditor.finalize().
    saveDrafts = async (leaveAfter = false) => {
      // Append-only drafts can follow CharaCardInventory's deck order. Mixed drafts keep ownership dependencies.
      let remaining = projection.drafts.slice();
      if (remaining.every(draft => draft.kind === 'append')) remaining.sort((first, second) => first.deckIndex - second.deckIndex);
      if (remaining.every(draft => draft.kind === 'slot')) remaining.sort((first, second) => first.slotKind - second.slotKind);
      let savingWeaponRanks = false;
      let weaponRanksSaved = false;
      async function saveWeaponRanks() {
        const placements = pendingWeaponRanks(remaining);
        if (placements.length) {
          savingWeaponRanks = true;
          try {
            const receipt = await session.saveLobbyWeaponBinderPositions(placements, { signal });
            if (signal.aborted) return;
            if (!receipt.verified) throw new Error('Unverified Binder weapon positions');
            confirmWeaponRanks(placements, receipt.slotRows);
          } catch (error) {
            if (!signal.aborted && error.kind === 'deck-edit-rejected') confirmWeaponRanks(placements, error.slotRows, true);
            throw error;
          }
          savingWeaponRanks = false;
        }
        weaponRanksSaved = true;
      }
      writing = true;
      back.disabled = true;
      editNotice('moving', '正在儲存牌組…');
      try {
        while (remaining.length) {
          const [draft, ...next] = remaining;
          const { inventoryId, cardId, deckIndex, kind, targetInventoryId, targetCardId } = draft;
          if (kind === 'slot' && !weaponRanksSaved) await saveWeaponRanks();
          if (signal.aborted) return;
          const deck = session.initialData.deckChoices.find(choice => choice.index === deckIndex);
          if (kind === 'slot') {
            await persistSlotMove(deck, draft);
            if (signal.aborted) return;
            remaining = next;
            continue;
          }
          const position = kind === 'append' ? deckAppendPosition(deck) : deck?.cards.find(row => row.inventoryId === inventoryId)?.position;
          if (!Number.isInteger(position)) throw new Error('Mismatch in the original deck position');
          const options = { signal, deckIndex, position };
          let receipt, cards, removedCards;
          if (kind === 'swap') {
            const targetPosition = deck.cards.find(row => row.inventoryId === targetInventoryId)?.position;
            if (!Number.isInteger(targetPosition)) throw new Error('Mismatch in the original target position');
            receipt = await session.swapDeckCards(inventoryId, targetInventoryId, { ...options, targetPosition });
            if (receipt.targetInventoryId !== targetInventoryId || receipt.targetCardId !== targetCardId
                || receipt.targetPosition !== targetPosition) throw new Error('Mismatch in the verified displaced card');
            if (!receipt.slotRows.every(row => session.initialData.slotInventory?.includes(row))) {
              throw new Error('Mismatch in the verified slot inventory');
            }
            cards = deckWithSwappedCharacters(deck, position, targetPosition).cards;
          } else if (kind === 'remove') {
            const returnedInventoryIds = draft.returnedInventoryIds;
            receipt = await session.removeDeckCard(inventoryId, { ...options, returnedInventoryIds });
            removedCards = returnedInventoryIds.map(id => deck.cards.find(row => row.inventoryId === id));
            if (receipt.returnedCards?.length !== removedCards.length
                || !receipt.returnedCards.every((card, index) => card === removedCards[index])
                || receipt.slotRows?.some(row => !session.initialData.slotInventory?.includes(row))) {
              throw new Error('Mismatch in the verified returned cards');
            }
            cards = deck.cards.filter(row => !returnedInventoryIds.includes(row.inventoryId));
          } else {
            receipt = await session.addDeckCard(inventoryId, { ...options, verify: true });
            cards = [...deck.cards, { inventoryId, cardId }];
          }
          if (signal.aborted) return;
          const updated = session.initialData.deckChoices.find(choice => choice.index === deckIndex);
          const binder = session.initialData.deckCollection.binder;
          const hasPlacement = (kind === 'remove' ? removedCards.every(card => binder.some(row =>
            row.inventoryId === card.inventoryId && row.cardId === card.cardId)) : !binder.some(row => row.inventoryId === inventoryId))
            && updated?.cards.length === cards.length && cards.every((row, index) => {
              const actual = updated.cards[index];
              return actual.inventoryId === row.inventoryId && actual.cardId === row.cardId && actual.position === index;
            });
          if (!receipt.verified || receipt.inventoryId !== inventoryId || receipt.cardId !== cardId
              || receipt.deckIndex !== deckIndex || receipt.position !== position || !hasPlacement) {
            throw new Error('Mismatch in the verified deck inventory');
          }
          for (const row of receipt.slotRows ?? []) if (row.kind === 0) forgetWeaponRank(row.inventoryId);
          remaining = next;
          if (receipt.slotFailures?.length) {
            const update = projectLobbyDeckInventory(session.initialData, remaining, catalog, eventColors, slotCatalog);
            if (!update) throw new Error('Missing source deck inventory');
            editNotice('rejected', '部分裝備無法放回角色，已退回卡冊。');
            renderProjection(update);
            return;
          }
        }
        if (!weaponRanksSaved) await saveWeaponRanks();
        if (signal.aborted) return;
        const update = projectLobbyDeckInventory(session.initialData);
        if (!update) throw new Error('Missing source deck inventory');
        editNotice('confirmed');
        renderProjection(update);
      } catch (error) {
        if (signal.aborted) return;
        const uncertain = !error.kind || error.kind === 'deck-edit-uncertain';
        const rejectedSlot = !savingWeaponRanks && remaining[0]?.kind === 'slot' && error.kind === 'deck-edit-rejected' && Number.isInteger(error.code);
        const duplicate = remaining[0]?.kind === 'append' && error.kind === 'deck-edit-rejected' && error.code === 17;
        const hasModal = (rejectedSlot && onDeckSlotRejected) || (duplicate && onDeckDuplicateCharacter);
        const message = hasModal ? '' : uncertain ? '牌組更新尚未確認。請重新登入查看。'
          : error.kind === 'busy' ? '目前無法儲存牌組，請再試一次。'
          : error.code === 17 ? '無法放入相同的角色'
          : deckMoveRejectedMessage(savingWeaponRanks ? 'slot' : remaining[0]?.kind);
        editNotice(uncertain ? 'uncertain' : 'rejected', message);
        const drafts = uncertain ? [] : savingWeaponRanks || error.kind === 'busy' ? remaining : remaining.slice(1);
        const update = projectLobbyDeckInventory(session.initialData, drafts, catalog, eventColors, slotCatalog);
        if (update) renderProjection(update);
        if (rejectedSlot) {
          const inventoryId = remaining[0].inventoryId;
          const selector = `[data-slot-inventory-id="${inventoryId}"]`;
          const returned = binder.querySelector(selector) ?? party.querySelector(selector);
          onDeckSlotRejected?.({ code: error.code, focus: returned ?? back });
        }
        if (duplicate) {
          const returned = binder.querySelector(`button[data-inventory-id="${remaining[0].inventoryId}"]`);
          onDeckDuplicateCharacter?.(returned ?? back, true);
        }
        return;
      } finally {
        writing = false;
        if (!signal.aborted) back.disabled = view.dataset.editState === 'uncertain'
          || (leaveAfter && view.dataset.editState === 'confirmed');
      }
      if (leaveAfter) leave();
      return true;
    };

    function turnDeck(delta) {
      if (decks.length < 2 || busy() || partyAnimation?.playState === 'running') return;
      playBackClick();
      deckIndex = (deckIndex + delta + decks.length) % decks.length;
      loadEquipmentCostSeats(category);
      if (!slotKinds.has(category)) selectCard(null);
      paintDeck(delta);
    }
    function turnPage(delta) {
      if (busy() || binder.dataset.pages === '1') return;
      paintBinder(delta);
    }
    function changeCategory(key) {
      if (category === key || busy()) return;
      hideCostTip();
      const refreshParty = slotKinds.has(category) || slotKinds.has(key);
      category = key;
      if (session) lastDeckCategories.set(session, key);
      page = binderPages.get(key) ?? 0;
      selectCard(slotKinds.has(key) ? slotSelections.get(key) : characterSelection, false);
      paintSortOptions();
      paintBinder();
      if (refreshParty) paintDeck();
    }
    listen(party, 'click', event => {
      const tab = event.target.closest('[data-case-category]');
      if (tab) changeCategory(tab.dataset.caseCategory);
    });
    for (const [key, label] of Object.entries(categories)) {
      const tab = control(controls, `tab-${key}`, label, manifest.buttons[key]);
      tabs.set(key, tab);
      tab.className += ' lobby-deck-tab';
      listen(tab, 'click', () => changeCategory(key));
    }
    listen(previous, 'click', () => turnDeck(-1));
    listen(next, 'click', () => turnDeck(1));
    listen(backPage, 'click', () => turnPage(-1));
    listen(nextPage, 'click', () => turnPage(1));
    listen(sort, 'change', () => {
      const slotBrowse = slotKinds.has(category);
      if (busy()) { sort.value = slotBrowse ? slotOrders.get(category) ?? 'id' : order; return; }
      if (slotBrowse) {
        playQuestBattleEffect('lobby-choice', signal);
        slotOrders.set(category, sort.value);
      } else order = sort.value;
      page = 0;
      paintBinder();
    });
    listen(filter, 'change', () => {
      if (busy()) { filter.value = String(character); return; }
      character = Number(filter.value);
      page = 0;
      paintBinder();
    });
    // BinderArea.mouseWheelHandler turns a page only for a MouseEvent.delta of 3 or more either way. The Flash Player
    // plugin derived it from the browser's wheelDelta / 40 (one notch = 120 = 3), so a small trackpad step does nothing.
    listen(binder, 'wheel', event => {
      if (binder.dataset.pages === '1' || !event.deltaY) return;
      event.preventDefault();
      const delta = flashWheelDelta(event);
      if (Math.abs(delta) >= 3) turnPage(-Math.sign(delta));
    });
    paintSortOptions();
    paintCharacterFilter();
    paintDeck();
    paintBinder();
    if (view.dataset.characterCatalog === 'loading') {
      void characterCatalog.then(async state => {
        // Retain the already usable catalog or case animation while its character definitions arrive.
        await partyAnimation?.finished.catch(() => {});
        if (signal.aborted) return;
        view.dataset.characterCatalog = state;
        showCharacterCatalogStatus(state);
        if (state === 'unavailable') return;
        groups = ownedGroups();
        paintCharacterFilter();
        if (characterSelection) {
          characterSelection = { ...characterSelection, card: catalog.get(characterSelection.cardId) };
          if (!slotKinds.has(category)) selectCard(characterSelection, false);
        }
        paintBinder();
        paintDeck();
      });
    }
    const growthArtwork = session?.levelUpLobbyDeckCard || session?.combineLobbyWeapon ? loadDeckGrowthArt(signal) : null;
    if (session?.levelUpLobbyDeckCard) {
      void growthArtwork.then(growthArt => {
        if (signal.aborted) return;
        const entry = createDeckGrowthButton(controls, 'open', '成長', growthArt.buttons.entry);
        syncGrowthEntry = () => {
          entry.hidden = slotKinds.has(category) || !Array.isArray(selection?.card?.growth?.upgrades);
        };
        syncGrowthEntry();
        listen(entry, 'click', async () => {
          const source = selection;
          if (busy() || editBlocked() || entry.hidden || signal.aborted) return;
          // DataArea saves existing DeckEditor intentions before it opens Requirements.
          if (hasPendingEdits() && !await saveDrafts()) return;
          if (signal.aborted) return;
          playBackClick();
          view.dataset.growthOpen = 'true';
          binder.inert = party.inert = preview.inert = true;
          back.setAttribute('aria-label', '返回編輯牌組');
          focusForKeyboard(back);
          growth = mountLobbyDeckGrowth(view, {
            source, session, manifest: growthArt, signal, paintCard: cardFace,
            inspectCard: (host, definition, inspectSignal) => mountDeckCharacterInspection(host, definition, inspectSignal,
              { face: 'front', featIndex: 0, passiveIndex: 0, skillTab: 'active' }, {
                readNextGrowth: next => readCharacterNextGrowth(session?.initialData, next),
                showTurnCue: !otherKinds.has(definition.kind), elementId: 'lobby-deck-growth-detail-character',
              }),
            loadCards: async (ids, scope) => {
              const missing = ids.filter(id => !catalog.has(id));
              const loaded = await readCatalog(missing.map(cardId => ({ cardId })), scope);
              return new Map(ids.map(id => [id, catalog.get(id) ?? loaded.get(id)]));
            },
            fallbackFocus: back,
            onBackLock: locked => { back.disabled = locked; },
            onRejected: onDeckGrowthRejected,
            onVerified(cards) {
              for (const [id, card] of cards) if (card) catalog.set(id, card);
              const update = projectLobbyDeckInventory(session.initialData);
              if (update) renderProjection(update);
            },
            onClose() {
              growth = null;
              delete view.dataset.growthOpen;
              binder.inert = party.inert = preview.inert = false;
              back.disabled = false;
              back.setAttribute('aria-label', '返回大廳');
              const row = groups.find(group => group.cardId === source.cardId);
              // Flash retains the selected master while any one owned copy survives.
              const activeCopy = decks[deckIndex]?.cards.find(card => card.inventoryId === source.inventoryId);
              selectCard(activeCopy && row ? { ...row, ...activeCopy } : row, false);
              const focus = entry.hidden ? binder.querySelector('button:not(:disabled)') ?? back : entry;
              focusForKeyboard(focus);
            },
          });
        });
      }).catch(() => {});
    }
    if (session?.combineLobbyWeapon) {
      // DataArea.usefulCompoBaseWeaponCard: a Binder weapon that is neither a material nor an old dedicated card.
      const eligible = row => category === 'weapon' && row?.binder > 0 && row.card && row.card.weaponType !== 1
        && !(row.cardId >= 22 && row.cardId <= 300) && (row.combined !== true || Boolean(row.combinedData));
      void Promise.all([growthArtwork, loadDeckCombineArt(signal)]).then(([growthArt, combineArt]) => {
        if (signal.aborted) return;
        const entry = createDeckGrowthButton(controls, 'combine-entry', '合成', growthArt.buttons.entry);
        entry.id = 'lobby-deck-combine-open';
        syncCombineEntry = () => { entry.hidden = !eligible(selection); };
        syncCombineEntry();
        listen(entry, 'click', async () => {
          if (busy() || editBlocked() || entry.hidden || signal.aborted) return;
          const selectedId = selection.inventoryId;
          if (hasPendingEdits() && !await saveDrafts()) return;
          if (signal.aborted) return;
          const source = slotBinderRows(0).find(row => row.inventoryId === selectedId);
          if (!eligible(source)) return;
          playBackClick();
          view.dataset.combineOpen = 'true';
          binder.inert = party.inert = preview.inert = true;
          for (const tab of tabs.values()) tab.disabled = true;
          back.setAttribute('aria-label', '返回編輯牌組');
          focusForKeyboard(back);
          combine = mountLobbyDeckCombine(view, {
            source, session, manifest: combineArt, signal,
            paintWeapon(parent, row) { slotFace(parent, row); },
            readWeapon: cardId => slotCatalog.get(0)?.get(cardId),
            loadWeapon,
            onBackLock: locked => { back.disabled = locked; },
            onBinderReturn: rememberWeaponReturns,
            onRejected: onDeckCombineRejected,
            async onVerified(receipt) {
              const definition = await loadWeapon(receipt.weapon.cardId, signal);
              if (signal.aborted) return;
              const update = projectLobbyDeckInventory(session.initialData);
              if (update) renderProjection(update);
              return definition;
            },
            onClose({ baseInventoryId } = {}) {
              combine = null;
              delete view.dataset.combineOpen;
              binder.inert = party.inert = preview.inert = false;
              for (const tab of tabs.values()) tab.disabled = false;
              back.disabled = false;
              back.setAttribute('aria-label', '返回大廳');
              const row = slotBinderRows(0).find(candidate => candidate.inventoryId === (baseInventoryId ?? selectedId));
              selectCard(row, false);
              const focus = entry.hidden ? binder.querySelector('button:not(:disabled)') ?? back : entry;
              focusForKeyboard(focus);
            },
          });
        });
      }).catch(() => {});
    }
    void slotResources.definitions.then(definitions => {
      if (!definitions || signal.aborted) return;
      slotCatalog = definitions;
      for (const [id, card] of definitions.get(2)) if (Number.isInteger(card.color)) eventColors.set(id, card.color);
      if (slotKinds.has(category)) {
        if (selection?.slotKey) selectCard(identifySlot(selection), false);
        paintBinder();
        paintDeck();
      } else total.textContent = lobbyDeckDisplayedCost(decks[deckIndex], projection.slots, slotCatalog.get(0)) ?? '';
    }).catch(() => {});
    void slotResources.artwork.then(slotArt => {
      if (!slotArt || signal.aborted) return;
      for (const key of slotKinds.keys()) {
        const art = slotArt.details?.[key];
        if (!art) continue;
        const panel = draw(chrome, art);
        panel.className += ' lobby-deck-slot-parameters';
        panel.hidden = category !== key;
        slotParameters.set(key, panel);
      }
    }).catch(() => {});
    void Promise.all([slotResources.definitions, slotResources.artwork]).then(([definitions, artwork]) => {
      if (signal.aborted) return;
      const available = projection?.slots?.every(row => row.kind === 1 || definitions?.get(row.kind)?.has(row.cardId));
      view.dataset.slotBrowse = artwork && available ? 'ready' : 'partial';
    }).catch(() => {});
  }

  session?.subscribeAvatar?.(refreshNextGrowth, { signal });
  const ready = (async () => {
    try {
      const equippedEvents = (projection?.slots ?? []).filter(row => row.deckIndex > 0 && row.kind === 2).map(row => row.cardId);
      const binderEvents = (projection?.slots ?? []).filter(row => row.deckIndex === 0 && row.deckPosition === 0 && row.kind === 2)
        .map(row => row.cardId);
      const slotResources = {
        definitions: readSlotCatalog(projection?.slots, signal).catch(() => null),
        artwork: loadDeckSlotArt(signal),
      };
      const eventColors = new Map();
      // Browsing needs the owned inventory. Each edit still requires the colors for its affected slots.
      for (const ids of [equippedEvents, binderEvents]) {
        void readDeckEventColors(ids, signal).then(colors => {
          if (signal.aborted || !colors) return;
          for (const [id, color] of colors) eventColors.set(id, color);
        }).catch(() => {});
      }
      const catalog = new Map();
      const groups = projection?.groups ?? [];
      let catalogState = 'loading';
      const characterCatalog = readCatalog(groups, signal).then(definitions => {
        if (signal.aborted) return 'unavailable';
        for (const [id, card] of definitions) catalog.set(id, card);
        catalogState = catalog.size === groups.length ? 'ready' : 'partial';
        return catalogState;
      }, () => {
        catalogState = 'unavailable';
        return catalogState;
      });
      const [manifest, filterNames] = await Promise.all([
        readJSON(new URL('index.json', art), signal),
        readJSON('/api/deck-character-names', signal).then(reply => (Array.isArray(reply?.names) ? reply.names : null), () => null),
      ]);
      if (signal.aborted) return;
      view.dataset.characterCatalog = catalogState;
      renderScene(manifest, catalog, characterCatalog, eventColors, slotResources, filterNames);
      if (session?.initialData?.avatar) {
        void mountAvatarLayer(find('avatar-layer'), { session, signal, idPrefix: 'lobby-deck', navigation: [back] }).catch(() => {});
      }
      // Artwork decodes independently of the fixed hit areas and authenticated inventory.
      view.dataset.state = projection ? 'ready' : 'unavailable';
      if (projection) {
        showCharacterCatalogStatus(view.dataset.characterCatalog);
        return;
      }
      status.textContent = '無法讀取牌組資料。';
    } catch {
      if (signal.aborted) return;
      view.dataset.state = 'unavailable';
      status.textContent = '暫時無法讀取牌組。';
    }
    status.hidden = false;
  })();
  return { ready, dispose };
}
