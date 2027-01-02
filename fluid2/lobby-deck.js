import {
  applyDeckSlotMoves, canAppendDeckCharacter, deckCharacterCosts, deckSlotCardCost, deckSwapBlock, SessionError,
  deckWithAppendedCharacter, deckWithoutCharacters, deckWithSwappedCharacters, isLobbyCrestWeapon,
  LOBBY_PASSIVE_SYNTHESIS_MATERIALS, orderFlashDeckSlots,
  planDeckRemovalEquipment, planDeckRosterRemoval, planDeckSlotEdit, planDeckSlotSwap, readDeckEventColors, removedDeckSlotCost,
} from '/session.js';
import { playBackClick, playQuestBattleEffect } from './bgm.js';
import { attachFlexComponentToolTips } from './flex-tooltip.js';
import { mountAvatarLayer } from './avatar-layer.js';
import { renderCharacterCard } from './character-card.js';
import { lobbyCardDetailMarkup, mountLobbyCardDetailZoom, paintLobbyCharacterDetails } from './lobby-card-detail.js';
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
import { mountFlexSelectList } from './flex-select-list.js';
import { stagePoint, stageRect } from './stage-zoom.js';
import { focusForKeyboard } from './input-focus.js';
import { currentLanguage, t } from './i18n.js';

const monsterKinds = new Set([1, 6, 7, 11]);
const otherKinds = new Set([2, 3, 4, 5, 9, 10]);
const categories = {
  character: ['Character', '角色卡'], monster: ['Monster', '怪物卡'], weapon: ['Equipment', '武器卡'],
  event: ['Event', '事件卡'], other: ['Other', '其他卡'],
};
const slotKinds = new Map([['weapon', 0], ['event', 2]]);
const COPY_CARD_TICKET = 10; // Const.COPY_CARD_TICKET
const CC_KIND_RENTAL = 12;
const costWarningKinds = new Set([0, 1, 8, 11, CC_KIND_RENTAL, 13]); // CharaCardClip.setCaution
const CDS_RAID = 3; // CharaCardDeck status while the deck fights a Raid
const slotColorNames = ['NONE', 'WHITE', 'BLACK', 'RED', 'GREEN', 'BLUE', 'YELLOW', 'PURPLE'];
const combinedWeaponStartId = 50000; // Const.COMBINE_WEAPON_START_ID.
const synthesisMaterialMasters = new Set([5000, 5025, 6001, 6003]);
const cardLabel = row => row?.card?.name || `卡片 #${row.cardId}`;
const returnCardEase = 'cubic-bezier(.39,.575,.565,1)';
const totalCostLabel = new URL('./lobby-deck-art/total-cost.png', import.meta.url);

function isPartySelection(row) {
  return row?.slotKey?.startsWith('party-') || Number.isInteger(row?.position);
}

function hasCombinedWeaponFace(row) {
  return row?.kind === 0 && row.combined === true && row.combinedData;
}
function parameterLabel(zh, en, ja) {
  const language = currentLanguage();
  return (language === 'en' ? en : language === 'ja' ? ja : undefined) ?? t(zh);
}

const layout = () => `
  <div id="lobby-deck-workspace">
    <section class="lobby-deck-collection" aria-label="卡冊">
      <header class="lobby-deck-header">
        <div class="lobby-deck-heading">
          <h1 id="lobby-deck-title" lang="en" tabindex="-1">DeckEdit</h1>
          <span id="lobby-deck-subtitle">編輯牌組</span>
        </div>
        <div id="lobby-deck-tabs" role="group" aria-label="${parameterLabel('卡片種類', 'Card categories', 'カードの種類')}"></div>
      </header>
      <div id="lobby-deck-binder">
        <button type="button" id="lobby-deck-binder-previous" class="lobby-deck-page-turn" aria-label="卡冊上一頁"></button>
        <div id="lobby-deck-spread">
          ${Array.from({ length: 2 }, () => `
            <div class="lobby-deck-binder-page">
              <div class="lobby-deck-binder-cards"></div>
              <p class="lobby-deck-binder-page-number" aria-hidden="true"></p>
            </div>`).join('')}
        </div>
        <button type="button" id="lobby-deck-binder-next" class="lobby-deck-page-turn" aria-label="卡冊下一頁"></button>
        <p id="lobby-deck-page" class="sr-only" role="status"></p>
      </div>
    </section>
    <section class="lobby-deck-roster" aria-labelledby="lobby-deck-roster-title">
      <h2 id="lobby-deck-roster-title" class="sr-only">${parameterLabel('牌組與卡冊操作', 'Deck and binder controls', 'デッキとバインダーの操作')}</h2>
      <div class="lobby-deck-roster-toolbar">
        <div class="lobby-deck-book-toolbar" role="group" aria-label="${parameterLabel('卡冊操作', 'Binder controls', 'バインダーの操作')}">
          <label>${t('排列')} <select id="lobby-deck-sort"></select></label>
          <label id="lobby-deck-character-filter">${parameterLabel('角色', 'Character', 'キャラクター')} <select id="lobby-deck-filter" aria-label="搜尋角色"></select></label>
        </div>
        <div class="lobby-deck-deck-controls" role="group" aria-labelledby="lobby-deck-current-deck-title">
          <div class="lobby-deck-toolbar-heading">
            <h3 id="lobby-deck-current-deck-title">${parameterLabel('目前牌組', 'Current deck', '編集中のデッキ')}</h3>
            <button type="button" id="lobby-deck-delete">清空牌組</button>
          </div>
          <label id="lobby-deck-name">
            <span class="sr-only">${parameterLabel('牌組名稱', 'Deck name', 'デッキ名')}</span>
            <span id="lobby-deck-index" aria-hidden="true"></span>
            <input maxlength="23" spellcheck="false" autocomplete="off" enterkeyhint="done">
          </label>
        </div>
        <p id="lobby-deck-status" role="status" hidden></p>
      </div>
      <div class="lobby-deck-roster-board">
        <div class="lobby-deck-carousel">
          <button type="button" id="lobby-deck-previous" class="lobby-deck-neighbor" aria-label="上一個牌組" disabled>
            <span class="lobby-deck-cover" aria-hidden="true"><span class="lobby-deck-cover-slots"></span></span>
          </button>
          <div id="lobby-deck-case">
            <div id="lobby-deck-party" aria-label="目前瀏覽的牌組"></div>
            <div class="lobby-deck-case-tabs" role="group" aria-label="牌組卡槽">
              ${['character', 'weapon', 'event'].map(key => `<button type="button" class="lobby-deck-art-button" data-case-category="${key}" aria-label="${t(categories[key][1])}"></button>`).join('')}
            </div>
          </div>
          <button type="button" id="lobby-deck-next" class="lobby-deck-neighbor" aria-label="下一個牌組" disabled>
            <span class="lobby-deck-cover" aria-hidden="true"><span class="lobby-deck-cover-slots"></span></span>
          </button>
          <div id="lobby-deck-positions" role="img" hidden></div>
        </div>
        <div class="lobby-deck-roster-costs">
          <div class="lobby-deck-cost-key">
            <span data-correction="5"><span class="lobby-deck-cost-alert" aria-hidden="true"></span>Cost +5</span>
            <span data-correction="10"><span class="lobby-deck-cost-alert" aria-hidden="true"></span>Cost +10</span>
          </div>
          <div id="lobby-deck-member-costs" role="group" aria-label="角色 COST"></div>
          <p id="lobby-deck-total"><img src="${totalCostLabel}" width="64" height="13" alt="Total Cost" lang="en"><strong id="lobby-deck-total-value">–</strong></p>
        </div>
      </div>
    </section>
    ${lobbyCardDetailMarkup('lobby-deck', { hasSlots: true })}
    <span id="lobby-deck-cost-tooltip" role="tooltip" hidden>卡片的牌組需求值。<br>影響牌組編輯。</span>
  </div>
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

function textButton(parent, name, label) {
  const button = element(parent, 'button', null, name);
  button.type = 'button';
  button.textContent = label;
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
  onDeckSlotRejected, onStoryMusic, onRaidHelpUpdate, onDeckConfirm, onDeckMessage,
} = {}) {
  const scope = new AbortController();
  const { signal } = scope;
  const screen = element(host, 'div', null, 'screen');
  const avatarLayer = element(screen, 'div', 'avatar-layer', 'avatar-layer');
  const view = element(screen, 'section', null, 'view');
  view.setAttribute('aria-labelledby', 'lobby-deck-title');
  view.dataset.state = 'loading';
  view.innerHTML = layout();
  const find = id => view.querySelector(`#lobby-deck-${id}`);
  const workspace = find('workspace');
  const previewActions = find('preview-actions');
  const cardActions = find('card-actions');
  const binder = find('binder');
  const spread = find('spread');
  const party = find('party');
  const preview = find('preview');
  const detailPanel = find('details');
  const cardIdentity = find('card-identity');
  const slotIdentity = find('slot-identity');
  const characterDetails = find('card-fields');
  const slotDetails = find('slot-details');
  const facts = find('facts');
  const inspectionEmpty = find('inspection-empty');
  const status = find('status');
  const pageLabel = find('page');
  const deckName = find('name');
  const deckIndexLabel = find('index');
  const memberCosts = find('member-costs');
  const total = find('total-value');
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
      const origin = stageRect(workspace);
      const pointer = stagePoint(costTipPointer, workspace);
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
    stage: workspace, host: view,
    rules: [
      // RequirementsView: the selected recipe's card (getShowThread, _GAME_HELP) has no tip of its own, only its
      // name and HP/ATK/DEF labels; every other card there is _EDIT_HELP.
      ['.lobby-deck-character-label', node => node.dataset.help],
      ['.lobby-deck-growth-card:not(#lobby-deck-growth-details > *), .lobby-deck-growth-target', '所擁有的角色卡。'],
      ['.lobby-deck-card:not(.lobby-deck-slot-card)', '所擁有的角色卡。'],
      ['#lobby-deck-name input', '牌組的名稱。'],
      // DataArea: the first eight status Text fields own a tip while a card is shown, an empty CV field included.
      ...[
        ['card-name', '卡片的名稱'], ['card-name-en', '卡片的英文名稱'], ['card-alias', '卡片的稱號'],
        ['card-voice', '擔任角色配音的聲優名。'], ['card-level', '卡片的等級。\n卡片的成長度'],
        ['card-hp', '卡片的生命值。\n影響卡片的耐久力。'], ['card-atk', '卡片的攻擊力。\n影響攻擊骰的數量。'],
        ['card-def', '卡片的防禦力。\n影響防禦骰的數量。'],
        ['slot-name', '卡片的名稱'], ['slot-color', '卡片屬性。\n影響牌組編輯'],
        ['slot-durability', '卡片的耐久力。\n變成0的時消滅。'], ['slot-restriction', '卡片的角色限制。\n影響牌組編輯'],
        ['slot-level', '卡片的等級限制。\n滿足條件的角色卡才能裝備。'], ['slot-caption', '卡片的說明。'],
      ].map(([id, text]) => [`#lobby-deck-${id}`, node => (node.textContent ? text : '')]),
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
  const tabSelections = new Map();
  let character = 0;
  let leaving = false;
  let writing = false;
  let saveDrafts;
  let growth;
  let combine;
  const returnedWeaponRanks = new Map();
  const dirtyWeaponRanks = new Set();
  let syncEnhancementEntry = () => {};
  let syncStoryEntry = () => {};
  let syncDupeEntry = () => {};
  let drag;
  let suppressedClick;
  const tabs = new Map();
  const listen = (target, event, callback) => target.addEventListener(event, callback, { signal });

  const back = element(screen, 'button', 'avatar-topbar-back', 'back');
  back.type = 'button';
  back.setAttribute('aria-label', '返回大廳');

  function containsDrop(target, x, y) {
    const bounds = stageRect(target);
    const origin = stageRect(view);
    const left = bounds.left - origin.left;
    const top = bounds.top - origin.top;
    return x >= left && x < left + bounds.width && y >= top && y < top + bounds.height;
  }

  function binderDrop(x, y) {
    return containsDrop(spread, x, y);
  }

  function deckDrop(x, y) {
    return containsDrop(party, x, y);
  }

  function seatAt(x, y) {
    const seat = [...party.children].find(node => containsDrop(node, x, y));
    return seat ? Number(seat.dataset.seat) : null;
  }

  function partyDrop(x, y) {
    return binderDrop(x, y) ? 'binder' : seatAt(x, y);
  }

  function equipDrop(x, y) {
    const position = seatAt(x, y);
    return position !== null && party.children[position]?.dataset.dropState === 'occupied' ? position : null;
  }
  const editBlocked = () => view.dataset.editState === 'uncertain'
    || ['loading', 'unavailable'].includes(view.dataset.characterCatalog)
    || ['moving', 'pending-verification', 'uncertain'].includes(session?.deckEditState)
    || ['pending', 'uncertain'].includes(session?.getLobbyDeckGrowthState?.())
    || ['pending', 'uncertain'].includes(session?.getLobbyWeaponSynthesisState?.());
  const cardZoom = mountLobbyCardDetailZoom(detailPanel, {
    host: screen,
    signal,
    canOpen: () => !busy(),
    onClose: duration => previewInspection?.view.resetFace(duration),
  });
  const busy = () => leaving || writing || Boolean(drag || growth || combine || cardZoom.open);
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
    screen.remove();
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
      cardView.card.classList.add('quest-battle-layer');
      previewInspection = { card, scope: renderScope, view: cardView };
      const { canvas, repaintFront } = cardView;
      canvas.classList.add('lobby-deck-card-face');
      if (card.nextCardId > 0) nextGrowthFaces.set(canvas, repaintFront);
    }
  }

  function selectCard(row, play = true) {
    if (row !== selection) {
      facts.scrollTop = 0;
      if (row) cardZoom.close();
    }
    selection = row;
    if (row) tabSelections.set(category, row);
    else tabSelections.delete(category);
    const name = row ? cardLabel(row) : '';
    cardZoom.setCard(name);
    facts.hidden = !row;
    inspectionEmpty.hidden = Boolean(row);
    syncEnhancementEntry();
    syncStoryEntry();
    syncDupeEntry();
    if (row && play) playQuestBattleEffect('deck-card', signal);
    showPreview(row);
    const card = row?.card;
    const slotBrowse = slotKinds.has(category);
    cardIdentity.hidden = slotBrowse;
    slotIdentity.hidden = !slotBrowse;
    if (slotBrowse) {
      const slotName = find('slot-name');
      slotName.textContent = name;
      slotName.parentElement.hidden = !row;
      const knownCombined = hasCombinedWeaponFace(row);
      slotDetails.toggleAttribute('data-dedicated-weapon', Boolean(knownCombined && isLobbyCrestWeapon(row.cardId)));
      const showMasterEffect = row?.kind !== 0 || row.combined === false || knownCombined;
      const knownCost = row?.kind !== 0 || typeof row.combined === 'boolean';
      const values = {
        color: row ? slotColorNames[row.kind === 0 ? 0 : card?.color] : '',
        cost: knownCost ? card?.cardCost : null, durability: row ? '-' : '', restriction: card?.restrictionLabel,
        level: row ? (knownCombined ? '-' : row.combinedData?.level ?? '-') : '',
        timing: row ? '-' : '', caption: showMasterEffect ? card?.caption : '',
      };
      for (const [key, value] of Object.entries(values)) {
        const text = find(`slot-${key}`);
        text.textContent = String(value ?? '');
        text.parentElement.hidden = text.textContent === '' || text.textContent === '-';
      }
      for (const button of view.querySelectorAll('button[data-slot-key]')) {
        button.setAttribute('aria-pressed', String(Boolean(row?.slotKey === button.dataset.slotKey)));
      }
      return;
    }
    paintLobbyCharacterDetails(detailPanel, card, { name, id: row?.cardId, selected: Boolean(row) });
    for (const button of view.querySelectorAll('button.lobby-deck-card:not(.lobby-deck-slot-card)[data-card-id]')) {
      const selected = button.dataset.inventoryId ? row?.inventoryId === Number(button.dataset.inventoryId)
        : row?.cardId === Number(button.dataset.cardId) && !row.inventoryId;
      button.setAttribute('aria-pressed', String(selected));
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

  function cardTile(parent, row, x, y, copies, submit, dropZone = deckDrop) {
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
        const clone = weapon.cloneNode(true);
        clone.style.setProperty('--synthesis-card-scale', String(active.width / 168));
        active.ghost.append(clone);
      } else if (card) {
        const clone = element(active.ghost, 'canvas', 'lobby-deck-card-face');
        clone.width = card.width;
        clone.height = card.height;
        clone.style.imageRendering = 'auto';
        clone.getContext('2d')?.drawImage(card, 0, 0);
      } else if (active.row.combined === true) {
        slotFace(active.ghost, active.row, false, active.width / 168);
      } else {
        element(active.ghost, 'span', 'lobby-deck-card-fallback').textContent = cardLabel(active.row);
      }
      const stock = active.row.slotKey && active.button.querySelector('.lobby-deck-card-copies');
      if (stock) {
        const copies = element(active.ghost, 'span', 'lobby-deck-card-copies');
        copies.textContent = stock.textContent;
        const scale = active.width / 84;
        copies.style.transformOrigin = '0 0';
        copies.style.scale = String(scale);
        copies.style.left = `${stock.offsetLeft * scale}px`;
        copies.style.top = `${stock.offsetTop * scale}px`;
      }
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
    const result = destination !== false && destination !== null
      && active.submit(active.row, destination, { focus: active.button });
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

  function renderScene(catalog, characterCatalog, eventColors, slotResources, filterNames) {
    const sheets = [...spread.children].map(sheet => ({
      sheet,
      cards: sheet.querySelector('.lobby-deck-binder-cards'),
      number: sheet.querySelector('.lobby-deck-binder-page-number'),
    }));
    function readBinderLayout() {
      const { cards } = sheets[0];
      const style = view.ownerDocument.defaultView.getComputedStyle(cards);
      const read = key => Number.parseFloat(style.getPropertyValue(key)) || 0;
      const cardWidth = read('--binder-card-width') || 84;
      const cardHeight = read('--binder-card-height') || 120;
      const gap = read('--binder-card-gap');
      const width = cards.clientWidth - read('padding-inline-start') - read('padding-inline-end');
      const height = cards.clientHeight - read('padding-top') - read('padding-bottom');
      return {
        columns: Math.max(1, Math.floor((width + gap) / (cardWidth + gap))),
        rows: Math.max(1, Math.floor((height + gap) / (cardHeight + gap))),
      };
    }
    let binderLayout = readBinderLayout();
    let slotCatalog = new Map();
    const previous = find('previous');
    const next = find('next');
    const deckPositions = find('positions');
    const deckCase = find('case');
    const caseTabs = [...deckCase.querySelectorAll('[data-case-category]')];
    const reducedMotion = view.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)');
    let caseAnimation;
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
    const remove = find('delete');
    remove.disabled = !session?.removeDeckCard;
    listen(remove, 'click', () => {
      if (busy() || signal.aborted) return;
      playBackClick();
      clearDeck();
    });
    const backPage = find('binder-previous');
    const nextPage = find('binder-next');
    // DeckEditView hands BG.dupe (depth 43, under BG.story at 45) to the character DataArea, which the monster and
    // other tabs share. DataArea.dupeVisibleUpdate shows it with the 「持有數N」 count for a card of rarity under 6
    // that is not a rental while the avatar holds a copy ticket (item 10); a rental card leaves both as they were.
    if (session?.sendLobbyCopyCard && onDeckConfirm) {
      const dupeEntry = element(previewActions, 'button', 'lobby-deck-dupe-button', 'dupe');
      dupeEntry.type = 'button';
      dupeEntry.setAttribute('aria-haspopup', 'dialog');
      element(dupeEntry, 'span', 'sr-only').textContent = '複製卡片';
      element(dupeEntry, 'span', 'lobby-deck-dupe-art').setAttribute('aria-hidden', 'true');
      const dupeCount = element(dupeEntry, 'small', null, 'dupe-count');
      const tickets = () => (session.readAvatarItems?.()?.rows ?? []).filter(row => row.itemId === COPY_CARD_TICKET).length;
      const canCopy = row => !slotKinds.has(category) && row?.card?.rarity < 6 && row.card.kind !== CC_KIND_RENTAL;
      let copying = false;
      syncDupeEntry = () => {
        const count = tickets();
        dupeEntry.hidden = !canCopy(selection) || count === 0;
        dupeEntry.disabled = copying;
        dupeCount.textContent = `複製券 ${count} 張`;
      };
      syncDupeEntry();
      session.subscribeAvatarItems?.(syncDupeEntry, { signal });
      listen(dupeEntry, 'click', async () => {
        const source = selection;
        if (copying || !canCopy(source) || !tickets() || busy() || signal.aborted) return;
        playBackClick();
        const confirmed = await onDeckConfirm('lobby-deck-copy-card', parameterLabel('確認', 'Confirm', '確認'),
          parameterLabel('是否複製這張卡片嗎？', 'Copy this card?', 'このカードを複製しますか？'),
          { focus: dupeEntry, signal, labels: ['Yes', 'No'] });
        if (!confirmed || signal.aborted) return;
        if (selection?.cardId !== source.cardId || !canCopy(selection) || !tickets()) return;
        copying = true;
        syncDupeEntry();
        if (!session.sendLobbyCopyCard(source.cardId)) {
          copying = false;
          syncDupeEntry();
          onDeckMessage?.('lobby-deck-copy-card-error', '警告', '暫時無法複製卡片。', dupeEntry);
        }
      });
      session.subscribeLobbyAchievementEvents?.(event => {
        if (signal.aborted || !['copy-card-success', 'copy-card-error'].includes(event.kind)) return;
        copying = false;
        if (event.kind === 'copy-card-success') {
          // LobbyServer.scCopyCardSuccess: Alerter, then BinderArea and CombineListArea reload and
          // DeckEditView.copyDoneHandler refreshes the ticket count.
          onDeckMessage?.('lobby-deck-copy-card', '訊息', '已成功複製卡片。', dupeEntry);
          const update = projectLobbyDeckInventory(session.initialData, projection?.drafts ?? [], catalog, eventColors, slotCatalog);
          if (update) renderProjection(update);
        } else onDeckMessage?.('lobby-deck-copy-card-error', '警告', ERROR_STRINGS[event.code], dupeEntry);
        syncDupeEntry();
      }, { signal });
    }
    // DeckEditView hands BG.story to the character DataArea only: DataArea.showCard shows it while the selected
    // card's bookExist holds and opens CharaCardClip.pushStoryHandler's StoryClip over the view.
    if (session?.readLibraryCatalog) {
      const storyEntry = textButton(cardActions, 'story', '閱讀故事');
      storyEntry.hidden = true;
      const storyView = mountLobbyLibraryStory(screen, { session, signal, onStoryMusic, onRaidHelpUpdate });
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
    const sort = find('sort');
    const filter = find('filter');
    const filterLabel = find('character-filter');
    const mountBinderList = (select, minWidth, rowCount) => mountFlexSelectList(
      select, element(workspace, 'div', 'lobby-deck-binder-options'), {
        signal, rowCount, rowHeight: 32,
        position(height) {
          const anchor = stageRect(select);
          const bounds = stageRect(workspace);
          const width = Math.min(bounds.width, Math.max(anchor.width, minWidth));
          const below = anchor.bottom - bounds.top;
          return {
            left: Math.max(0, Math.min(anchor.left - bounds.left, bounds.width - width)),
            top: below + height <= bounds.height ? below : Math.max(0, anchor.top - bounds.top - height),
            width,
          };
        },
      });
    const sortList = mountBinderList(sort, 110, 6);
    const filterList = mountBinderList(filter, 184, 8);
    function paintSortOptions() {
      sortList.close();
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
    const ownedGroups = () => (projection?.groups ?? []).map(group => ({ ...group, card: catalog.get(group.cardId) }));
    let groups = ownedGroups();

    function paintCharacterFilter() {
      filterList.close();
      const identities = new Map([[0, parameterLabel('全部角色', 'All characters', 'すべてのキャラクター')]]);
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

    let cancelBinderTurn;

    function paintBinderCostWarnings(tile, row, deck, costs) {
      if (!row.binder || !costs.length || costs.length >= 3 || !costWarningKinds.has(row.card.kind)
          || partyContainsCharacter(deck.cards.map(member => catalog.get(member.cardId)), row.card)) return;

      const candidate = { cardId: row.cardId, position: costs.length };
      const updated = deckCharacterCosts([...deck.cards, candidate], catalog);
      if (!updated.length) return;

      const candidateCorrection = updated.at(-1).correction;
      const highest = Math.max(...costs.map(({ base }) => base));
      const warnings = costs.map(({ base, correction }, index) => candidateCorrection
        ? (base === highest ? candidateCorrection : 0)
        : updated[index].correction - correction).filter(Boolean);
      if (!warnings.length) return;

      const icons = element(tile, 'span', 'lobby-deck-card-cost-warnings');
      icons.setAttribute('aria-hidden', 'true');
      for (const warning of warnings) {
        element(icons, 'span', 'lobby-deck-cost-alert').dataset.correction = String(warning);
      }
      tile.setAttribute('aria-description', warnings.map(warning => `Cost +${warning}`).join(', '));
    }

    function paintBinder(delta = 0) {
      cancelBinderTurn?.();
      const kind = slotKinds.get(category);
      const slotBrowse = kind !== undefined;
      const rows = slotBrowse ? slotBinderRows(kind) : binderRows();
      const deck = decks[deckIndex];
      const costs = slotBrowse || !deck ? [] : deckCharacterCosts(deck.cards, catalog);
      const { columns, rows: gridRows } = binderLayout;
      const cardsPerSheet = columns * gridRows;
      const sheetCount = Math.ceil(rows.length / cardsPerSheet);
      const spreadCount = Math.max(1, Math.ceil(sheetCount / sheets.length));
      page = (Math.min(page, spreadCount - 1) + delta + spreadCount) % spreadCount;
      const firstSheet = page * sheets.length + 1;
      binderPages.set(category, page);
      spread.style.setProperty('--binder-columns', columns);
      spread.style.setProperty('--binder-rows', gridRows);
      binder.dataset.category = category;
      view.dataset.category = category;
      for (const [side, { cards, number }] of sheets.entries()) {
        const sheet = firstSheet + side;
        number.textContent = sheet <= sheetCount ? `${sheet} / ${sheetCount}` : '';
        cards.replaceChildren();
        for (let slot = 0; slot < cardsPerSheet; slot += 1) {
          const cell = element(cards, 'div', 'lobby-deck-binder-cell');
          const row = rows[(sheet - 1) * cardsPerSheet + slot];
          if (!row) continue;
          const copies = `${row.binder}/${row.total}`;
          if (slotBrowse) slotTile(cell, row, 0, 0, { copies, submit: draftSlotEquip, dropZone: equipDrop });
          else {
            const tile = cardTile(cell, row, 0, 0, copies, draftBinderCard);
            paintBinderCostWarnings(tile, row, deck, costs);
          }
        }
      }
      const lastSheet = Math.min(firstSheet + sheets.length - 1, sheetCount);
      const visiblePages = firstSheet === lastSheet ? String(firstSheet) : `${firstSheet}–${lastSheet}`;
      const announcement = sheetCount
        ? parameterLabel(`第 ${visiblePages} 頁，共 ${sheetCount} 頁`, `Page ${visiblePages} of ${sheetCount}`, `全 ${sheetCount} ページ中 ${visiblePages} ページ`)
        : parameterLabel('沒有符合的卡片', 'No matching cards', '該当するカードがありません');
      if (pageLabel.textContent !== announcement) pageLabel.textContent = announcement;
      binder.dataset.pages = String(spreadCount);
      backPage.disabled = nextPage.disabled = spreadCount === 1;
      filterLabel.hidden = category !== 'character';
      characterDetails.hidden = slotBrowse;
      slotDetails.hidden = !slotBrowse;
      for (const [key, tab] of tabs) tab.setAttribute('aria-pressed', String(key === category));
    }

    function deckEquipment(deck, kind) {
      return kind === undefined ? [] : (projection.slots ?? [])
        .filter(row => row.kind === kind && row.deckIndex === deck.index)
        .map(row => identifySlot({ ...row, slotKey: `party-${row.inventoryId}` }));
    }

    function paintEquipment(seat, member, slots, kind, active = true) {
      const tag = active ? 'div' : 'span';
      const loadout = element(seat, tag, 'lobby-deck-loadout');
      const drawSlot = (cell, row, compact) => {
        if (active) {
          const tile = slotTile(cell, row, 0, 0, { compact, submit: draftSlotUnequip, dropZone: binderDrop });
          if (!compact) tile.style.width = tile.style.height = '100%';
        } else slotFace(cell, row, compact, .5);
      };
      if (kind === 0) {
        const row = slots[0];
        if (row) drawSlot(element(loadout, tag, 'lobby-deck-weapon-cell'), row, false);
        return;
      }
      const mask = catalog.get(member.cardId)?.slot;
      const colors = Number.isSafeInteger(mask) ? [...String(mask)].map(Number)
        .filter(color => color >= 1 && color <= 7).sort((a, b) => a - b) : [];
      for (let index = 0; index < 6; index += 1) {
        const cell = element(loadout, tag, 'lobby-deck-event-cell');
        const row = slots.find(item => item.cardPosition === index);
        if (row) drawSlot(cell, row, true);
        else {
          const marker = element(cell, 'span', 'lobby-deck-event-slot');
          marker.setAttribute('aria-hidden', 'true');
          styleDeckEventSlot(marker, colors[index] ?? 0);
        }
      }
    }

    function paintNeighbor(button, deck, slotKind) {
      const cover = button.querySelector('.lobby-deck-cover-slots');
      cover.replaceChildren();
      button.disabled = !deck;
      const direction = button === previous
        ? parameterLabel('上一個牌組', 'Previous deck', '前のデッキ')
        : parameterLabel('下一個牌組', 'Next deck', '次のデッキ');
      button.setAttribute('aria-label', deck ? `${direction}　${deck.name}` : direction);
      button.title = deck?.name ?? '';
      if (!deck) return;
      const items = deckEquipment(deck, slotKind);
      for (const member of deck.cards) {
        const seat = element(cover, 'span', 'lobby-deck-cover-seat');
        seat.style.gridColumn = member.position + 1;
        const face = element(seat, 'span', 'lobby-deck-slot-parent');
        cardFace(face, { ...member, card: catalog.get(member.cardId) });
        if (slotKind !== undefined) {
          paintEquipment(seat, member, items.filter(item => item.deckPosition === member.position), slotKind, false);
        }
      }
    }

    function paintDeck(direction = 0) {
      const deck = decks[deckIndex];
      nameField.disabled = !deck;
      remove.disabled = !session?.removeDeckCard || !deck?.cards.length;
      deckPositions.hidden = !deck;
      if (!deck) return;
      const focused = view.ownerDocument.activeElement;
      const focusId = focused?.dataset.inventoryId ?? focused?.dataset.slotInventoryId;
      const restoreFocus = party.contains(focused) && focusId;
      view.dataset.deckIndex = String(deck.index);
      party.dataset.deckIndex = String(deck.index);
      party.replaceChildren();
      const slotKind = slotKinds.get(category);
      const equipmentCategory = slotKind === undefined ? 'character' : category;
      deckCase.parentElement.dataset.equipment = party.dataset.equipment = equipmentCategory;
      for (const tab of caseTabs) tab.setAttribute('aria-pressed', String(tab.dataset.caseCategory === equipmentCategory));
      const equipped = deckEquipment(deck, slotKind);
      const count = decks.length;
      const positionLabel = parameterLabel(`第 ${deckIndex + 1} 個牌組，共 ${count} 個`,
        `Deck ${deckIndex + 1} of ${count}`, `全 ${count} デッキ中 ${deckIndex + 1} 番目`);
      deckPositions.setAttribute('aria-label', positionLabel);
      deckPositions.replaceChildren();
      for (let index = 0; index < count; index += 1) {
        const dot = element(deckPositions, 'span', 'lobby-deck-position');
        dot.toggleAttribute('data-current', index === deckIndex);
      }
      paintNeighbor(previous, count > 1 ? decks[(deckIndex - 1 + count) % count] : null, slotKind);
      paintNeighbor(next, count > 1 ? decks[(deckIndex + 1) % count] : null, slotKind);
      for (let position = 0; position < 3; position += 1) {
        const seat = element(party, 'div', 'lobby-deck-seat', `slot-${position}`);
        seat.dataset.seat = String(position);
        const member = deck.cards.find(row => row.position === position);
        const available = slotKind === undefined && !editBlocked() && deckAppendPosition(deck) === position;
        seat.dataset.dropState = member ? 'occupied' : available ? 'available' : 'blocked';
        if (!member) {
          seat.setAttribute('role', 'group');
          seat.setAttribute('aria-label', available
            ? parameterLabel('拖曳卡片到此', 'Drop a card here', 'カードをここにドラッグ')
            : parameterLabel('空位', 'Empty slot', '空き枠'));
          continue;
        }
        const row = { ...member, card: catalog.get(member.cardId) };
        const portrait = element(seat, 'div', 'lobby-deck-seat-card');
        if (slotKind === undefined) {
          const tile = cardTile(portrait, row, 0, 0, undefined, draftPartyCard, partyDrop);
          tile.dataset.deckPosition = String(position);
          tile.style.width = tile.style.height = '100%';
        } else {
          const face = element(portrait, 'div', 'lobby-deck-slot-parent');
          face.dataset.deckPosition = String(position);
          face.setAttribute('aria-hidden', 'true');
          cardFace(face, row);
          paintEquipment(seat, member, equipped.filter(item => item.deckPosition === position), slotKind);
        }
      }
      memberCosts.hidden = slotKind !== undefined;
      memberCosts.replaceChildren();
      const costs = memberCosts.hidden ? [] : deckCharacterCosts(deck.cards, catalog);
      for (const { position, base, correction } of costs) {
        const cost = element(memberCosts, 'span', 'lobby-deck-member-cost');
        cost.style.gridColumn = String(position + 1);
        cost.dataset.correction = String(correction);
        element(cost, 'span', null).textContent = String(base);
        if (correction) element(cost, 'small', null).textContent = ` +${correction}`;
      }
      if (restoreFocus) focusForKeyboard(party.querySelector(`[data-inventory-id="${focusId}"], [data-slot-inventory-id="${focusId}"]`));
      deckIndexLabel.textContent = `${deck.index}.`;
      nameField.value = deck.name;
      deckName.dataset.current = String(deckIndex === projection.selected);
      total.textContent = lobbyDeckDisplayedCost(deck, projection.slots, slotCatalog.get(0)) ?? '–';
      if (direction && !reducedMotion.matches) {
        caseAnimation?.cancel();
        caseAnimation = deckCase.animate([
          { transform: `perspective(700px) translateX(${direction * 18}%) rotateY(${direction * -58}deg) scale(.78)`, opacity: .65 },
          { transform: 'perspective(700px) translateX(0) rotateY(0) scale(1)', opacity: 1 },
        ], { duration: 175, easing: 'ease-out' });
      }
    }

    function renderProjection(update) {
      const focused = view.ownerDocument.activeElement?.dataset.slotPhysicalId;
      projection = update;
      decks = update.decks;
      if (!growth && !combine) back.setAttribute('aria-label', hasPendingEdits() ? '儲存並返回大廳' : '返回大廳');
      groups = ownedGroups();
      paintBinder();
      paintDeck();
      if (selection?.slotKey && selection.inventoryId) {
        const physicalId = selection.physicalInventoryId ?? selection.inventoryId;
        const current = update.slots?.find(row => row.inventoryId === physicalId);
        const selected = current && current.deckIndex === decks[deckIndex]?.index
          ? identifySlot({ ...current, slotKey: `party-${physicalId}` })
          : slotBinderRows(selection.kind).find(row => selection.combined === true
            ? row.physicalInventoryId === physicalId
            : row.inventoryId === physicalId || (row.cardId === selection.cardId && row.combined === selection.combined));
        if (selected) {
          selectCard(selected, false);
          if (focused === String(physicalId)) focusForKeyboard(view.querySelector(`button[data-slot-key="${selected.slotKey}"]`));
        } else selectCard(null, false);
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
      renderProjection(update);
    }

    function draftPartySwap(row, deck, position, released) {
      const target = deck?.cards[position];
      if (!target || row.position === position || !['character', 'monster', 'other'].includes(category)) return false;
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
      return stageCardMove(row, deck, { kind: 'swap', targetInventoryId: target.inventoryId, targetCardId: target.cardId });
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
      renderProjection(update);
      return true;
    }

    function stageCardMove(row, deck, move) {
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
      renderProjection(update);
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
      if (decks.length < 2 || busy()) return;
      playBackClick();
      deckIndex = (deckIndex + delta + decks.length) % decks.length;
      for (const [key, row] of tabSelections) {
        if (isPartySelection(row)) tabSelections.delete(key);
      }
      if (isPartySelection(selection)) selectCard(null, false);
      paintDeck(delta);
      if (!slotKinds.has(category)) paintBinder();
    }
    function turnPage(delta) {
      if (busy() || binder.dataset.pages === '1') return;
      if (reducedMotion.matches) {
        paintBinder(delta);
        return;
      }

      // Retain the painted paper until the turn reaches the spine. The incoming sheet uses the live canvases.
      const oldSheets = sheets.map(({ sheet }) => {
        const snapshot = sheet.cloneNode(true);
        const copies = snapshot.querySelectorAll('canvas');
        sheet.querySelectorAll('canvas').forEach((canvas, index) => {
          if (!canvas.hidden && canvas.width && canvas.height) copies[index].getContext('2d')?.drawImage(canvas, 0, 0);
        });
        return snapshot;
      });
      paintBinder(delta);
      const overlay = element(spread, 'div', 'lobby-deck-page-turning-layer');
      overlay.inert = true;
      overlay.setAttribute('aria-hidden', 'true');
      overlay.append(...oldSheets);
      const outgoingSide = delta > 0 ? 1 : 0;
      const incomingSide = 1 - outgoingSide;
      const foldTime = 150;
      const fold = oldSheets[outgoingSide].animate([
        { transform: 'rotateY(0deg)' },
        { transform: `rotateY(${-delta * 90}deg)` },
      ].map(frame => ({ ...frame, transformOrigin: delta > 0 ? 'left center' : 'right center' })), {
        duration: foldTime, easing: 'ease-in', fill: 'forwards',
      });
      const unfold = sheets[incomingSide].sheet.animate([
        { transform: `rotateY(${delta * 90}deg)` },
        { transform: 'rotateY(0deg)' },
      ].map(frame => ({ ...frame, transformOrigin: delta > 0 ? 'right center' : 'left center' })), {
        delay: foldTime, duration: 190, easing: 'ease-out', fill: 'both',
      });
      const finish = () => {
        if (cancelBinderTurn !== finish) return;
        cancelBinderTurn = undefined;
        overlay.remove();
        fold.cancel();
        unfold.cancel();
      };
      cancelBinderTurn = finish;
      void fold.finished.then(() => overlay.remove(), () => {});
      void unfold.finished.then(finish, finish);
    }
    function restoreTabSelection() {
      const row = tabSelections.get(category);
      let current;
      const deck = decks[deckIndex];
      if (row?.slotKey) {
        const rows = isPartySelection(row) ? (deck ? deckEquipment(deck, row.kind) : []) : slotBinderRows(row.kind);
        current = rows.find(item => item.slotKey === row.slotKey);
      } else if (isPartySelection(row)) {
        const member = deck?.cards.find(item => item.inventoryId === row.inventoryId);
        if (member) current = { ...member, card: catalog.get(member.cardId) };
      } else if (row) {
        current = groups.find(group => group.cardId === row.cardId);
      }
      selectCard(current, false);
    }

    function changeCategory(key) {
      if (category === key || busy()) return;
      hideCostTip();
      const refreshParty = slotKinds.has(category) || slotKinds.has(key);
      category = key;
      page = binderPages.get(key) ?? 0;
      restoreTabSelection();
      paintSortOptions();
      paintBinder();
      if (refreshParty) paintDeck();
    }
    for (const [key, [label]] of Object.entries(categories)) {
      const tab = textButton(find('tabs'), `tab-${key}`, label);
      tab.lang = 'en';
      tabs.set(key, tab);
      listen(tab, 'click', () => changeCategory(key));
    }
    for (const tab of caseTabs) listen(tab, 'click', () => changeCategory(tab.dataset.caseCategory));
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
    paintSortOptions();
    paintCharacterFilter();
    paintDeck();
    paintBinder();
    function resizeBinder() {
      const nextLayout = readBinderLayout();
      if (signal.aborted || (binderLayout.columns === nextLayout.columns && binderLayout.rows === nextLayout.rows)) return;
      finishDrag(null, false);
      const oldCapacity = binderLayout.columns * binderLayout.rows;
      const newCapacity = nextLayout.columns * nextLayout.rows;
      for (const [key, index] of binderPages) binderPages.set(key, Math.floor(index * oldCapacity / newCapacity));
      binderLayout = nextLayout;
      page = binderPages.get(category) ?? 0;
      paintBinder();
    }
    const binderResize = new ResizeObserver(resizeBinder);
    binderResize.observe(spread);
    listen(view.ownerDocument.defaultView, 'resize', () => {
      sortList.close();
      filterList.close();
      resizeBinder();
    });
    signal.addEventListener('abort', () => {
      binderResize.disconnect();
      cancelBinderTurn?.();
    }, { once: true });
    if (view.dataset.characterCatalog === 'loading') {
      void characterCatalog.then(state => {
        if (signal.aborted) return;
        view.dataset.characterCatalog = state;
        showCharacterCatalogStatus(state);
        if (state === 'unavailable') return;
        groups = ownedGroups();
        paintCharacterFilter();
        if (!slotKinds.has(category) && selection) restoreTabSelection();
        paintBinder();
        paintDeck();
      });
    }
    if (session?.levelUpLobbyDeckCard || session?.combineLobbyWeapon) {
      const canCombine = row => category === 'weapon' && row?.binder > 0 && row.card && row.card.weaponType !== 1
        && !(row.cardId >= 22 && row.cardId <= 300) && (row.combined !== true || Boolean(row.combinedData));
      const canGrow = row => Boolean(session.levelUpLobbyDeckCard && !slotKinds.has(category)
        && row?.card?.growth?.upgrades?.length);
      const combineArtwork = session.combineLobbyWeapon ? loadDeckCombineArt(signal).catch(() => null) : null;
      void loadDeckGrowthArt(signal).then(growthArt => {
        if (signal.aborted) return;
        const entry = createDeckGrowthButton(previewActions, 'open', '成長', growthArt.buttons.entry);
        let combineArt;
        syncEnhancementEntry = () => {
          const weapon = Boolean(combineArt && canCombine(selection));
          entry.hidden = !weapon && !canGrow(selection);
          entry.setAttribute('aria-label', weapon ? '合成' : '成長');
        };
        syncEnhancementEntry();
        void combineArtwork?.then(art => {
          if (signal.aborted || !art) return;
          combineArt = art;
          syncEnhancementEntry();
        });
        listen(entry, 'click', async () => {
          const source = selection;
          if (busy() || editBlocked() || entry.hidden || signal.aborted) return;
          const mode = category;
          if (hasPendingEdits() && !await saveDrafts()) return;
          if (signal.aborted || category !== mode) return;
          if (combineArt && canCombine(source)) openCombine(source.inventoryId);
          else if (canGrow(source)) openGrowth(source);
        });

        function openGrowth(source) {
          playBackClick();
          view.dataset.growthOpen = 'true';
          workspace.inert = true;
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
            onConfirm: onDeckConfirm, onMessage: onDeckMessage,
            onVerified(cards) {
              for (const [id, card] of cards) if (card) catalog.set(id, card);
              const update = projectLobbyDeckInventory(session.initialData);
              if (update) renderProjection(update);
            },
            onClose() {
              growth = null;
              delete view.dataset.growthOpen;
              workspace.inert = false;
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
        }

        function openCombine(selectedId) {
          const source = slotBinderRows(0).find(row => row.inventoryId === selectedId);
          if (!canCombine(source)) return;
          playBackClick();
          view.dataset.combineOpen = 'true';
          workspace.inert = true;
          for (const tab of tabs.values()) tab.disabled = true;
          back.setAttribute('aria-label', '返回編輯牌組');
          focusForKeyboard(back);
          combine = mountLobbyDeckCombine(view, {
            source, session, manifest: combineArt, signal,
            paintWeapon(parent, row, { scale }) { slotFace(parent, row, false, scale); },
            readWeapon: cardId => slotCatalog.get(0)?.get(cardId),
            loadWeapon, characterNames: filterNames,
            onBackLock: locked => { back.disabled = locked; },
            onBinderReturn: rememberWeaponReturns,
            onConfirm: onDeckConfirm, onMessage: onDeckMessage,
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
              workspace.inert = false;
              for (const tab of tabs.values()) tab.disabled = false;
              back.disabled = false;
              back.setAttribute('aria-label', '返回大廳');
              const row = slotBinderRows(0).find(candidate => candidate.inventoryId === (baseInventoryId ?? selectedId));
              selectCard(row, false);
              const focus = entry.hidden ? binder.querySelector('button:not(:disabled)') ?? back : entry;
              focusForKeyboard(focus);
            },
          });
        }
      }).catch(() => {});
    }
    void slotResources.definitions.then(definitions => {
      if (!definitions || signal.aborted) return;
      slotCatalog = definitions;
      for (const [id, card] of definitions.get(2)) if (Number.isInteger(card.color)) eventColors.set(id, card.color);
      if (slotKinds.has(category)) {
        if (selection) restoreTabSelection();
        paintBinder();
        paintDeck();
      } else total.textContent = lobbyDeckDisplayedCost(decks[deckIndex], projection.slots, slotCatalog.get(0)) ?? '';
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
      if (session?.initialData?.avatar && !signal.aborted) {
        void mountAvatarLayer(avatarLayer, {
          session, signal, idPrefix: 'lobby-deck', statusLayout: 'top', statusOnly: true, navigation: [back],
        });
      }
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
      const filterNames = await readJSON('/api/deck-character-names', signal)
        .then(reply => (Array.isArray(reply?.names) ? reply.names : null), () => null);
      if (signal.aborted) return;
      view.dataset.characterCatalog = catalogState;
      renderScene(catalog, characterCatalog, eventColors, slotResources, filterNames);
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
