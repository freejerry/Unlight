// Responsive DeckEdit. The same rules and server writes as the original DeckEditor (source-login/lobby-deck.js), but
// every move is tapped instead of dragged and is written at once instead of when the editor closes.
import {
  planDeckRosterRemoval, deckSwapBlock, SessionError,
} from '/session.js';
import {
  projectLobbyDeckInventory, groupDeckSlotInventory, lobbyDeckDisplayedCost, deckAppendPosition, partyContainsCharacter,
} from '../lib/deck-model.js';
import { renderCharacterCard } from '/source-login/character-card.js';
import { renderDeckSlotCard } from '/source-login/lobby-deck-slot-card.js';
import { ERROR_STRINGS } from '/source-login/error-strings.js';
import { h, fmt, toast } from '../lib/dom.js';
import { layout, onLayout } from '../lib/layout.js';
import { playScene, sound } from '../lib/audio.js';
import { alertDialog, confirmDialog } from '../lib/dialog.js';
import { openDeckGrowth } from './deck-growth.js';
import { openDeckCombine } from './deck-combine.js';

const MONSTER_KINDS = new Set([1, 6, 7, 11]);
const OTHER_KINDS = new Set([2, 3, 4, 5, 9, 10]);
const CDS_RAID = 3;
const COPY_CARD_TICKET = 10; // Const.COPY_CARD_TICKET
const CC_KIND_RENTAL = 12;
const TABS = [
  { key: 'character', label: 'Character', name: '角色' },
  { key: 'monster', label: 'Monster', name: '怪物' },
  { key: 'weapon', label: 'Equipment', name: '武器', slotKind: 0 },
  { key: 'event', label: 'Event', name: '事件', slotKind: 2 },
  { key: 'other', label: 'Other', name: '其他' },
];
const SORTS = {
  character: [['id', 'ID'], ['level', '等級'], ['deckCost', 'COST'], ['hp', 'HP'], ['ap', '攻擊力'], ['dp', '防禦力'], ['rarity', '稀有度'], ['name', '名字']],
  slot: [['id', 'ID'], ['cardCost', 'COST'], ['name', '名字']],
};
let CASE_TABS = {};
const COLOR_NAMES = ['無', '白', '黑', '紅', '綠', '藍', '黃', '紫'];

function native(width, height, ...children) {
  const inner = h('div.native-inner', null, ...children);
  inner.style.width = `${width}px`;
  inner.style.height = `${height}px`;
  const outer = h('div.native', null, inner);
  outer.style.setProperty('--w', String(width));
  outer.style.setProperty('--h', String(height));
  return { outer, inner };
}

const category = card => (MONSTER_KINDS.has(card?.kind) ? 'monster' : OTHER_KINDS.has(card?.kind) ? 'other' : 'character');

async function readJSON(url, signal) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

// The public master catalogue answers 64 ids per request, like DeckEditor's own reads.
async function readCatalog(key, field, ids, signal) {
  const result = new Map();
  for (let offset = 0; offset < ids.length; offset += 64) {
    const query = new URLSearchParams({ [key]: ids.slice(offset, offset + 64).join(',') });
    const reply = await readJSON(`/api/deck-character-catalog?${query}`, signal).catch(() => null);
    for (const card of reply?.[field] ?? []) if (typeof card?.name === 'string') result.set(card.id, card);
  }
  return result;
}

const MESSAGES = {
  append: '此卡片無法放入牌組',
  remove: '此卡片無法放回卡冊。',
  swap: '無法交換角色位置。',
  slot: '無法變更裝備，請確認卡冊。',
};

export function mountDeck(host, { signal, app }) {
  const session = app.session;
  playScene('lobby');
  const state = {
    projection: projectLobbyDeckInventory(session.initialData),
    deckIndex: 0,
    tab: 'character',
    sort: 'id',
    query: '',
    selected: null, // { where: 'binder'|'party'|'slot', ... }
    busy: false,
  };
  state.deckIndex = state.projection?.selected ?? 0;
  const catalog = new Map();
  const slotCatalog = new Map([[0, new Map()], [2, new Map()]]);
  const eventColors = new Map();
  const currentDeck = () => state.projection?.decks[state.deckIndex];

  // ---- Header -----------------------------------------------------------------------------------------------
  const deckName = h('input.deck-name-input', { type: 'text', maxlength: 23, spellcheck: false, autocomplete: 'off', 'aria-label': '牌組名稱' });
  const deckNumber = h('span.deck-number.display');
  const deckActive = h('span.deck-active', { hidden: true }, '使用中');
  const deckCost = h('span.deck-cost.display');
  const back = h('button.btn.ghost.deck-back', { type: 'button', on: { click: () => { sound('back'); app.go('lobby'); } } }, '‹ 大廳');
  const header = h('header.deck-head', null,
    back,
    h('h1.deck-title.display', null, 'DeckEdit', h('small', null, '編輯牌組')),
    h('span.spacer'));
  deckName.addEventListener('change', () => {
    const deck = currentDeck();
    if (!deck || deckName.value === deck.name) return;
    if (!session.renameLobbyDeck?.(deck.index, deckName.value)) {
      toast('無法使用這個名稱。', { kind: 'error' });
      deckName.value = deck.name;
      return;
    }
    refresh();
    toast('牌組名稱已更新。');
  });

  // ---- Party: the original deck case (quest-deck-case.png) with the three cards at their authored places ----------
  const ART = '/source-login/lobby-deck-art/';
  const caseCards = h('div.case-cards');
  const caseTabs = h('div.case-tabs');
  const caseBox = native(329, 156, h('img.case-paper', { src: '/source-login/quest-art/quest-deck-case.png', alt: '', draggable: false }),
    caseCards, caseTabs);
  const partySlots = h('div.party-slots-row');
  const partyNote = h('p.party-note');
  const arrow = (name, label, delta) => h('button.art-btn.deck-arrow', { type: 'button', 'aria-label': label, on: { click: () => switchDeck(delta) } },
    h('img.up', { src: `${ART}${name}-up.png`, alt: '' }), h('img.over', { src: `${ART}${name}-over.png`, alt: '' }));
  const party = h('section.deck-party', { 'aria-label': '牌組' },
    h('div.party-head', null, arrow('previous', '上一個牌組', -1), deckNumber, deckName, deckActive, arrow('next', '下一個牌組', 1),
      h('span.spacer'), h('span.deck-total', null, h('span.total-label', null, 'Total Cost'), deckCost)),
    caseBox.outer, partySlots, partyNote);

  // ---- Binder: the original tab strip and slot cells ---------------------------------------------------------
  const tabs = h('div.binder-tabs', { role: 'tablist' });
  const sortSelect = h('select.binder-sort', { 'aria-label': '排序', on: { change: () => { state.sort = sortSelect.value; paintBinder(); } } });
  const search = h('input.binder-search', { type: 'search', placeholder: '搜尋名字', 'aria-label': '搜尋名字',
    on: { input: () => { state.query = search.value.trim(); paintBinder(); } } });
  const grid = h('div.binder-grid', { role: 'list' });
  const binderEmpty = h('p.binder-empty', { hidden: true });
  const binder = h('section.deck-binder', { 'aria-label': '卡冊' },
    tabs, grid, binderEmpty, h('div.binder-foot', null, search, h('span.sort-label', null, '排列'), sortSelect));

  // ---- Details: DataArea on the stone panel of edit_deck_base (EditCharaCardParam / slot parameters) -----------
  const detailCard = h('canvas.detail-card', { width: 168, height: 240 });
  const plate = h('img.param-plate', { src: `${ART}character-parameters.png`, alt: '' });
  const params = h('div.param-fields');
  const stoneTop = native(192, 272, h('div.stone.stone-top'), detailCard);
  const stoneBottom = native(192, 352, h('div.stone.stone-bottom'), plate, params);
  const detailActions = h('div.detail-actions');
  const detail = h('section.deck-detail', { 'aria-label': '卡片資料', 'aria-live': 'polite' },
    h('div.stone-pair', null, stoneTop.outer, stoneBottom.outer), detailActions);
  const sheet = h('dialog.sheet.deck-sheet', { on: { click: event => { if (event.target === sheet) sheet.close(); }, close: () => dock() } },
    h('header', null, h('span', null, 'Card'), h('span.spacer'),
      h('button.icon-btn.small', { type: 'button', 'aria-label': '關閉', text: '×', on: { click: () => sheet.close() } })),
    h('div.sheet-body'));
  const main = h('div.deck-main', null, binder, party, detail);
  function dock() { if (detail.parentNode !== main) main.append(detail); fitAll(); }
  function showDetail() {
    if (layout() === 'wide') { dock(); return; }
    sheet.querySelector('.sheet-body').append(detail);
    if (!sheet.open) sheet.showModal();
    fitAll();
  }

  const loading = h('div.loading', null, h('i'));
  const root = h('section.screen.deck', { 'aria-label': '牌組編輯' },
    h('div.deck-bg', { 'aria-hidden': 'true' }), header, main, sheet, loading);
  host.append(root);

  // Native blocks keep the original pixel layout and scale uniformly (--k) to the space they get.
  function fitAll() {
    const wide = layout() === 'wide';
    const caseK = Math.max(.4, Math.min((party.clientWidth - 20) / 329, (wide ? 1.7 : layout() === 'short' ? 1.5 : 1.25)) - .01);
    caseBox.outer.style.setProperty('--k', String(caseK));
    party.style.setProperty('--ck', String(caseK));
    let k;
    if (detail.parentNode === main) k = Math.max(.5, (detail.clientHeight - detailActions.offsetHeight - 4) / 624);
    else if (layout() === 'short') k = Math.max(.5, Math.min((innerHeight - 130) / 352, (sheet.clientWidth - 24) / 384));
    else k = Math.max(.5, Math.min((innerWidth - 28) / 384, 1.6));
    detail.style.setProperty('--k', k.toFixed(4));
  }
  const resize = new ResizeObserver(() => fitAll());
  resize.observe(party);
  resize.observe(detail);
  signal.addEventListener('abort', () => resize.disconnect(), { once: true });

  // ---- Rendering --------------------------------------------------------------------------------------------
  const drawn = new WeakMap();
  const lazy = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      lazy.unobserve(entry.target);
      drawn.get(entry.target)?.();
    }
  }, { root: null, rootMargin: '200px' });
  signal.addEventListener('abort', () => lazy.disconnect(), { once: true });

  function cardCanvas(definition, slotKind, { eager = false } = {}) {
    const canvas = h('canvas.card-face', { width: 168, height: 240 });
    const fallback = h('span.card-fallback', null, definition?.name ?? '?');
    const wrap = h('span.card-wrap', null, canvas, fallback);
    const paint = () => {
      const drawing = slotKind === undefined
        ? renderCharacterCard(canvas, definition, { signal })
        : renderDeckSlotCard(canvas, definition, { signal });
      void Promise.resolve(drawing).then(ok => { if (ok) wrap.dataset.drawn = ''; }, () => {});
    };
    if (!definition) return wrap;
    if (eager) paint();
    else { drawn.set(wrap, paint); lazy.observe(wrap); }
    return wrap;
  }

  function paintHeader() {
    const deck = currentDeck();
    const decks = state.projection?.decks ?? [];
    deckNumber.textContent = deck ? `${state.deckIndex + 1}/${decks.length}` : '';
    if (document.activeElement !== deckName) deckName.value = deck?.name ?? '';
    deckActive.hidden = deck?.index !== session.initialData?.selectedDeck?.index;
    const cost = deck ? lobbyDeckDisplayedCost(deck, state.projection.slots, slotCatalog.get(0)) : null;
    deckCost.textContent = Number.isSafeInteger(cost) ? String(cost) : '-';
    for (const node of party.querySelectorAll('.deck-arrow')) node.disabled = decks.length < 2;
    partyNote.textContent = deck?.status === CDS_RAID ? '正在參與渦的戰鬥，無法變更' : '';
    fitAll();
  }

  function equippedSlots(deck, position) {
    return (state.projection?.slots ?? []).filter(row => row.deckIndex === deck.index && row.deckPosition === position)
      .sort((a, b) => a.kind - b.kind || a.cardPosition - b.cardPosition);
  }

  function paintParty() {
    const deck = currentDeck();
    const slotTab = TABS.find(tab => tab.key === state.tab)?.slotKind;
    const cards = [];
    const rows = [];
    for (let position = 0; position < 3; position += 1) {
      const row = deck?.cards.find(card => card.position === position);
      const definition = row ? catalog.get(row.cardId) : null;
      if (row) {
        const selected = state.selected?.where === 'party' && state.selected.inventoryId === row.inventoryId;
        const button = h('button.case-card', { type: 'button', 'aria-pressed': String(selected), 'aria-label': definition?.name ?? '角色',
          on: { click: () => select({ where: 'party', inventoryId: row.inventoryId, cardId: row.cardId, position }) } },
        cardCanvas(definition, undefined, { eager: true }));
        // BaseDeckClip: each member at (143 + 89 × position, 463) on a case drawn at (115, 443).
        button.style.left = `${28 + 89 * position}px`;
        cards.push(button);
      }
      const slots = row ? equippedSlots(deck, position) : [];
      const target = row && slotTab !== undefined && state.selected?.where === 'binder' && state.selected.slotKind !== undefined;
      rows.push(h('div.party-slots', { dataset: { position: String(position) } },
        slots.map(slot => {
          const definitionOfSlot = slotCatalog.get(slot.kind)?.get(slot.cardId);
          const isSelected = state.selected?.where === 'slot' && state.selected.inventoryId === slot.inventoryId;
          return h('button.slot-chip', {
            type: 'button', 'aria-pressed': String(isSelected), dataset: { kind: String(slot.kind), color: String(definitionOfSlot?.color ?? 0) },
            title: definitionOfSlot?.name ?? '', on: { click: () => select({ where: 'slot', inventoryId: slot.inventoryId, cardId: slot.cardId,
              slotKind: slot.kind, position, combined: slot.combined === true }) },
          }, h('span', null, slot.kind === 0 ? '武' : '事'), h('small', null, definitionOfSlot?.name ?? `#${slot.cardId}`));
        }),
        target ? h('button.btn.primary.equip-here', { type: 'button', on: { click: () => equip(position) } }, '裝備') : null));
    }
    caseCards.replaceChildren(...cards);
    partySlots.replaceChildren(...rows);
    // The case's own tabs (chara / equip / event) follow the binder category, as DeckArea's do.
    const active = slotTab === 0 ? 'weapon' : slotTab === 2 ? 'event' : 'character';
    caseTabs.replaceChildren(...['character', 'weapon', 'event'].filter(key => CASE_TABS[key]).map(key => {
      const tab = CASE_TABS[key];
      const node = h('button.case-tab', { type: 'button', 'aria-label': { character: '角色', weapon: '武器', event: '事件' }[key],
        dataset: { active: String(key === active) },
        on: { click: () => { state.tab = key; state.selected = null; paintTabs(); paintSort(); paintAll(); } } },
      h('img', { src: `${ART}${key === active ? tab.file : tab.slot.up.file}`, alt: '' }));
      Object.assign(node.style, { left: `${tab.x}px`, top: `${tab.y}px`, width: `${tab.width}px`, height: `${tab.height}px` });
      return node;
    }));
  }

  function binderRows() {
    const tab = TABS.find(entry => entry.key === state.tab);
    const query = state.query.toLowerCase();
    let rows;
    if (tab.slotKind !== undefined) {
      rows = groupDeckSlotInventory(state.projection?.slots, tab.slotKind).map(group => ({
        ...group, slotKind: tab.slotKind, card: slotCatalog.get(tab.slotKind)?.get(group.cardId),
      }));
    } else {
      rows = (state.projection?.groups ?? []).map(group => ({ ...group, card: catalog.get(group.cardId) }))
        .filter(row => row.card && category(row.card) === tab.key);
    }
    if (query) rows = rows.filter(row => (row.card?.name ?? '').toLowerCase().includes(query));
    const key = state.sort;
    rows.sort((a, b) => {
      if (key === 'id') return a.cardId - b.cardId;
      if (key === 'name') return (a.card?.name ?? '').localeCompare(b.card?.name ?? '', 'zh-Hant') || a.cardId - b.cardId;
      return (b.card?.[key] ?? 0) - (a.card?.[key] ?? 0) || a.cardId - b.cardId;
    });
    return rows;
  }

  function paintBinder() {
    const rows = binderRows();
    const tab = TABS.find(entry => entry.key === state.tab);
    grid.replaceChildren(...rows.map(row => {
      const free = row.binder;
      const selected = state.selected?.where === 'binder' && state.selected.key === (row.key ?? String(row.cardId));
      return h('button.binder-card', {
        type: 'button', role: 'listitem', 'aria-pressed': String(selected), dataset: { free: String(free), cardId: String(row.cardId) },
        'aria-label': `${row.card?.name ?? row.cardId}，卡冊 ${free} 張，共 ${row.total} 張`,
        on: {
          click: () => select({ where: 'binder', key: row.key ?? String(row.cardId), inventoryId: row.inventoryId, cardId: row.cardId,
            slotKind: tab.slotKind, combined: row.combined === true, binder: row.binder, combinedData: row.combinedData }),
          dblclick: () => { if (tab.slotKind === undefined) void append(); },
        },
      }, cardCanvas(row.card, tab.slotKind), h('span.binder-count', null, `${free}/${row.total}`));
    }));
    padBinder();
    binderEmpty.hidden = rows.length > 0;
    binderEmpty.textContent = state.query ? '沒有符合的卡片。' : '卡冊裡沒有這類卡片。';
  }

  // Empty slot cells fill the visible page, as the original binder page always shows its cells.
  function padBinder() {
    for (const node of grid.querySelectorAll('.binder-slot')) node.remove();
    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
    const first = grid.querySelector('.binder-card');
    const count = grid.children.length;
    const cell = first?.offsetHeight || (grid.clientWidth / columns) * 120 / 84;
    const rows = Math.max(Math.ceil(count / columns), Math.floor(grid.clientHeight / Math.max(cell, 1)));
    const pad = rows * columns - count;
    for (let index = 0; index < pad; index += 1) grid.append(h('span.binder-slot', { 'aria-hidden': 'true' }));
  }
  const binderResize = new ResizeObserver(() => padBinder());
  binderResize.observe(grid);
  signal.addEventListener('abort', () => binderResize.disconnect(), { once: true });

  function paintTabs() {
    // DeckEditView's category buttons from edit_deck_base: the selected one shows its over state.
    tabs.replaceChildren(...TABS.map((tab, index) => h('button.art-btn.binder-tab', {
      type: 'button', role: 'tab', style: { '--tab': String(index) }, 'aria-selected': String(tab.key === state.tab), 'aria-label': tab.name,
      on: { click: () => { sound('choice'); state.tab = tab.key; state.selected = null; paintTabs(); paintSort(); paintAll(); } },
    }, h('img.up', { src: `${ART}${tab.key}-up.png`, alt: '' }), h('img.over', { src: `${ART}${tab.key}-over.png`, alt: '' }))),
    h('span.tab-fill'));
  }
  function paintSort() {
    const list = TABS.find(tab => tab.key === state.tab).slotKind === undefined ? SORTS.character : SORTS.slot;
    if (!list.some(([key]) => key === state.sort)) state.sort = 'id';
    sortSelect.replaceChildren(...list.map(([key, label]) => h('option', { value: key, selected: key === state.sort }, label)));
  }

  // DataArea's fields on the parameter plate (EditCharaCardParam), in plate coordinates (origin 568, 304).
  const CHARA_FIELDS = [
    ['name', 54, 38, 125], ['nameEn', 54, 56, 125], ['abName', 54, 74, 125], ['voiceActor', 54, 92, 125],
    ['level', 54, 114, 40], ['hp', 139, 114, 40], ['ap', 54, 132, 40], ['dp', 139, 132, 40],
    ['rarity', 54, 150, 40], ['deckCost', 139, 150, 40], ['id', 62, 168, 112],
  ];
  const SLOT_FIELDS = [
    ['name', 68, 38], ['color', 68, 56], ['cardCost', 68, 74], ['durability', 68, 92], ['restrictionLabel', 68, 110],
    ['levelLimit', 68, 128],
  ];
  function paramField(text, x, y, width = 125, height = 16, className = 'param') {
    const node = h(`span.${className}`, null, text === undefined || text === null ? '' : String(text));
    Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    return node;
  }

  function paintDetail() {
    const choice = state.selected;
    detailActions.replaceChildren();
    const slot = choice?.slotKind !== undefined;
    plate.src = `${ART}${slot ? 'slot' : 'character'}-parameters.png`;
    if (!choice) {
      params.replaceChildren();
      detailCard.getContext('2d').clearRect(0, 0, detailCard.width, detailCard.height);
      detailActions.append(h('p.detail-hint', null, '點選卡片查看資料。'));
      return;
    }
    const card = slot ? slotCatalog.get(choice.slotKind)?.get(choice.cardId) : catalog.get(choice.cardId);
    if (card) void (slot ? renderDeckSlotCard(detailCard, card, { signal }) : renderCharacterCard(detailCard, card, { signal }));
    if (slot) {
      const values = { name: card?.name, color: choice.slotKind === 2 ? COLOR_NAMES[card?.color] : '', cardCost: card?.cardCost,
        durability: '', restrictionLabel: card?.restrictionLabel, levelLimit: '' };
      params.replaceChildren(...SLOT_FIELDS.map(([key, x, y]) => paramField(values[key], x, y)),
        paramField(card?.caption ?? '', 29, choice.slotKind === 2 ? 194 : 186, 136, 62, 'param.caption'));
    } else {
      const values = { ...card, id: choice.cardId, abName: card?.abName ?? '' };
      params.replaceChildren(...CHARA_FIELDS.map(([key, x, y, width]) => paramField(values[key], x, y, width)),
        paramField((card?.caption ?? '').replace(/\|/g, '\n'), 29, 204, 136, 62, 'param.caption'));
    }
    const deck = currentDeck();
    const locked = deck?.status === CDS_RAID;
    const action = (label, run, primary = true) => h(`button.btn${primary ? '.primary' : ''}`, { type: 'button', disabled: state.busy || locked,
      on: { click: () => void run() } }, label);
    if (choice.where === 'binder' && !slot) {
      detailActions.append(action('放入牌組', append));
    } else if (choice.where === 'binder' && slot) {
      const buttons = (deck?.cards ?? []).map(row => action(`裝備到 ${row.position + 1}. ${catalog.get(row.cardId)?.name ?? ''}`, () => equip(row.position)));
      detailActions.append(...(buttons.length ? buttons : [h('p.detail-hint', null, '牌組裡沒有角色可以裝備。')]));
    } else if (choice.where === 'party') {
      const row = deck?.cards.find(card => card.inventoryId === choice.inventoryId);
      detailActions.append(action('移回卡冊', remove));
      if (row && deck.cards.length === 3) {
        if (row.position > 0) detailActions.append(action('‹ 左移', () => swap(row.position - 1), false));
        if (row.position < 2) detailActions.append(action('右移 ›', () => swap(row.position + 1), false));
      }
    } else if (choice.where === 'slot') {
      detailActions.append(action('卸下', unequip));
    }
    // DataArea.usefulCompoBaseWeaponCard: a Binder weapon that is neither a material nor an old dedicated card.
    if (slot && choice.slotKind === 0 && choice.where === 'binder' && session.combineLobbyWeapon && choice.binder > 0 && card
      && card.weaponType !== 1 && !(choice.cardId >= 22 && choice.cardId <= 300) && (choice.combined !== true || Boolean(choice.combinedData))) {
      detailActions.append(h('div.detail-extra', null, action('武器合成', () => openCombine(choice), false)));
    }
    if (!slot && card) {
      const extra = h('div.detail-extra');
      if (Array.isArray(card.growth?.upgrades) && session.levelUpLobbyDeckCard) extra.append(action('成長', () => openGrowth(choice), false));
      // DataArea.dupeVisibleUpdate: rarity 5 or less, not a rental, while the avatar holds a copy ticket.
      const tickets = copyTickets();
      if (session.sendLobbyCopyCard && card.rarity <= 5 && card.kind !== CC_KIND_RENTAL && tickets > 0) {
        extra.append(action(`複製（持有數${tickets}）`, () => copyCard(choice), false));
      }
      if (extra.childElementCount) detailActions.append(extra);
    }
    if (locked) detailActions.append(h('p.detail-hint', null, '正在參與渦的戰鬥，無法變更。'));
  }

  const copyTickets = () => (session.readAvatarItems?.()?.rows ?? []).filter(row => row.itemId === COPY_CARD_TICKET).length;
  async function copyCard(choice) {
    if (state.busy) return;
    sound('click');
    if (!await confirmDialog('確認', '是否複製這張卡片嗎？', { yes: 'Yes', no: 'No' }) || signal.aborted) return;
    if (!session.sendLobbyCopyCard(choice.cardId)) toast('無法複製卡片。', { kind: 'error' });
  }
  session.subscribeLobbyAchievementEvents?.(event => {
    if (signal.aborted) return;
    if (event.kind === 'copy-card-success') {
      // LobbyServer.scCopyCardSuccess: the message, then the binder and the ticket count reload.
      void alertDialog('訊息', '已成功複製卡片。');
      refresh();
    } else if (event.kind === 'copy-card-error') void alertDialog('警告', ERROR_STRINGS[event.code] ?? '無法複製卡片。');
  }, { signal });

  async function openCombine(choice) {
    if (state.busy) return;
    const source = (session.initialData?.slotInventory ?? []).find(row => row.kind === 0 && row.inventoryId === choice.inventoryId && row.deckIndex === 0);
    if (!source) return;
    sound('click');
    if (sheet.open) sheet.close();
    state.busy = true;
    const weapons = slotCatalog.get(0);
    try {
      const { changed } = await openDeckCombine(root, {
        session, signal, source,
        readWeapon: id => weapons.get(id),
        loadWeapon: async (id, scope) => {
          for (const [key, loaded] of await readCatalog('weaponIds', 'weapons', [id], scope)) weapons.set(key, { ...loaded, kind: 0 });
          return weapons.get(id);
        },
      });
      if (changed) {
        state.selected = null;
        refresh();
      }
    } catch {
      if (!signal.aborted) toast('無法開啟武器合成。', { kind: 'error' });
    } finally {
      state.busy = false;
      if (!signal.aborted) paintDetail();
    }
  }

  async function openGrowth(choice) {
    const card = catalog.get(choice.cardId);
    if (state.busy || !card) return;
    sound('click');
    if (sheet.open) sheet.close();
    state.busy = true;
    try {
      const { changed } = await openDeckGrowth(root, {
        session, signal, source: { cardId: choice.cardId, card },
        loadCards: async (ids, scope) => {
          const missing = ids.filter(id => !catalog.has(id));
          if (missing.length) for (const [id, loaded] of await readCatalog('ids', 'cards', missing, scope)) catalog.set(id, loaded);
          return new Map(ids.map(id => [id, catalog.get(id)]));
        },
      });
      if (changed) {
        state.selected = null;
        refresh();
      }
    } catch {
      if (!signal.aborted) toast('無法讀取卡片成長資料。', { kind: 'error' });
    } finally {
      state.busy = false;
      if (!signal.aborted) paintDetail();
    }
  }

  function paintAll() {
    paintHeader();
    paintParty();
    paintBinder();
    paintDetail();
  }

  function select(choice) {
    sound('choice');
    state.selected = choice;
    paintParty();
    for (const node of grid.querySelectorAll('.binder-card')) node.setAttribute('aria-pressed', 'false');
    if (choice.where === 'binder') {
      const index = binderRows().findIndex(row => (row.key ?? String(row.cardId)) === choice.key);
      grid.children[index]?.setAttribute('aria-pressed', 'true');
    }
    paintDetail();
    showDetail();
  }

  function switchDeck(delta) {
    const decks = state.projection?.decks ?? [];
    if (decks.length < 2) return;
    sound('click');
    state.deckIndex = (state.deckIndex + delta + decks.length) % decks.length;
    state.selected = null;
    paintAll();
  }

  function refresh() {
    const next = projectLobbyDeckInventory(session.initialData);
    if (next) state.projection = next;
    const decks = state.projection?.decks ?? [];
    state.deckIndex = Math.min(state.deckIndex, Math.max(0, decks.length - 1));
    paintAll();
  }

  // ---- Writes ------------------------------------------------------------------------------------------------
  function accepted(draft) {
    const update = projectLobbyDeckInventory(session.initialData, [draft], catalog, eventColors, slotCatalog);
    return !!update?.drafts.includes(draft);
  }

  async function write(kind, run) {
    if (state.busy) return;
    state.busy = true;
    loading.dataset.on = '';
    paintDetail();
    try {
      await run();
      sound('click');
      state.selected = null;
      if (sheet.open) sheet.close();
    } catch (error) {
      if (signal.aborted) return;
      const message = error?.kind === 'deck-edit-rejected' && error.code === 17 ? '無法放入相同的角色'
        : error?.kind === 'deck-edit-rejected' && Number.isInteger(error.code) && ERROR_STRINGS[error.code] ? ERROR_STRINGS[error.code]
        : error?.kind === 'busy' ? '目前無法儲存牌組，請再試一次。'
        : error instanceof SessionError || error?.kind ? '牌組更新尚未確認。請重新登入查看。'
        : error?.message ?? MESSAGES[kind];
      void alertDialog('警告', message);
    } finally {
      state.busy = false;
      delete loading.dataset.on;
      if (!signal.aborted) refresh();
    }
  }

  function reject(kind, message) {
    sound('alert');
    void alertDialog('警告', message ?? MESSAGES[kind]);
  }

  async function append() {
    const choice = state.selected;
    const deck = currentDeck();
    if (!choice || choice.where !== 'binder' || !deck) return;
    if (!choice.inventoryId) return reject('append', '卡冊裡已經沒有這張卡。');
    if (deck.cards.length >= 3) return reject('append', '牌組已滿，請先把角色移回卡冊。');
    const position = deckAppendPosition(deck);
    const draft = { inventoryId: choice.inventoryId, cardId: choice.cardId, deckIndex: deck.index, kind: 'append' };
    if (position === null || !accepted(draft)) {
      const card = catalog.get(choice.cardId);
      const party = deck.cards.map(row => catalog.get(row.cardId));
      const duplicate = partyContainsCharacter(party, card);
      return reject('append', duplicate ? '無法放入相同的角色' : position === 0 && category(card) === 'monster' ? '怪物卡不能放在牌組第一張' : undefined);
    }
    await write('append', () => session.addDeckCard(choice.inventoryId, { signal, deckIndex: deck.index, position, verify: true }));
  }

  async function remove() {
    const choice = state.selected;
    const deck = currentDeck();
    const row = deck?.cards.find(card => card.inventoryId === choice?.inventoryId);
    if (!row) return;
    const { cards, blocked } = planDeckRosterRemoval(deck, row.inventoryId, state.projection.slots, catalog);
    const returnedInventoryIds = (cards ?? []).map(card => card.inventoryId);
    const draft = { inventoryId: row.inventoryId, cardId: row.cardId, deckIndex: deck.index, kind: 'remove', returnedInventoryIds };
    if (blocked || !cards || !accepted(draft)) return reject('remove', blocked === 'slots' ? '此角色或後續位置的裝備資料需先確認。' : undefined);
    await write('remove', () => session.removeDeckCard(row.inventoryId, { signal, deckIndex: deck.index, position: row.position, returnedInventoryIds }));
  }

  async function swap(targetPosition) {
    const choice = state.selected;
    const deck = currentDeck();
    const row = deck?.cards.find(card => card.inventoryId === choice?.inventoryId);
    const target = deck?.cards.find(card => card.position === targetPosition);
    if (!row || !target) return;
    const blocked = deckSwapBlock(deck, row.inventoryId, target.inventoryId, state.projection.slots, catalog, eventColors);
    const draft = { inventoryId: row.inventoryId, cardId: row.cardId, deckIndex: deck.index, kind: 'swap',
      targetInventoryId: target.inventoryId, targetCardId: target.cardId };
    if (blocked || !accepted(draft)) return reject('swap', blocked === 'monster-first' ? '怪物卡不能放在牌組第一張' : undefined);
    await write('swap', () => session.swapDeckCards(row.inventoryId, target.inventoryId, { signal, deckIndex: deck.index,
      position: row.position, targetPosition }));
  }

  async function slotWrite(choice, deckPosition, direction) {
    const deck = currentDeck();
    if (!deck || !choice?.inventoryId) return reject('slot', '卡冊裡已經沒有這張卡。');
    if (!slotCatalog.get(choice.slotKind)?.has(choice.cardId)) return reject('slot', '這張卡的資料還在讀取，請稍候。');
    const draft = { kind: 'slot', slotKind: choice.slotKind, cardId: choice.cardId, inventoryId: choice.inventoryId,
      deckIndex: deck.index, deckPosition, direction };
    if (!accepted(draft)) return reject('slot', direction === 'equip' ? '這個角色無法裝備這張卡。' : undefined);
    await write('slot', () => session.editDeckSlot(choice.inventoryId, { signal, inventoryId: choice.inventoryId,
      deckIndex: deck.index, deckPosition, kind: choice.slotKind, direction }));
  }
  const equip = position => slotWrite(state.selected, position, 'equip');
  const unequip = () => slotWrite(state.selected, state.selected?.position, 'unequip');

  void fetch('/source-login/lobby-deck-art/index.json').then(r => r.json()).then(index => {
    CASE_TABS = index.caseTabs ?? {};
    if (!signal.aborted) paintParty();
  }).catch(() => {});

  // ---- Load -------------------------------------------------------------------------------------------------
  paintTabs();
  paintSort();
  if (!state.projection) {
    delete loading.dataset.on;
    grid.replaceChildren(h('p.binder-empty', null, '無法讀取牌組資料。'));
  } else {
    loading.dataset.on = '';
    const ids = (state.projection.groups ?? []).map(group => group.cardId);
    const slots = state.projection.slots ?? [];
    const weaponIds = [...new Set(slots.filter(row => row.kind === 0).map(row => row.cardId))];
    const eventIds = [...new Set(slots.filter(row => row.kind === 2).map(row => row.cardId))];
    void Promise.all([
      readCatalog('ids', 'cards', ids, signal),
      readCatalog('weaponIds', 'weapons', weaponIds, signal),
      readCatalog('eventIds', 'events', eventIds, signal),
    ]).then(([cards, weapons, events]) => {
      if (signal.aborted) return;
      for (const [id, card] of cards) catalog.set(id, card);
      for (const [id, card] of weapons) slotCatalog.get(0).set(id, { ...card, kind: 0 });
      for (const [id, card] of events) {
        slotCatalog.get(2).set(id, { ...card, kind: 2 });
        if (Number.isInteger(card.color)) eventColors.set(id, card.color);
      }
      delete loading.dataset.on;
      paintAll();
    }, () => {
      delete loading.dataset.on;
      void alertDialog('警告', '暫時無法讀取卡片資料。');
    });
    paintAll();
  }
  session.subscribeAvatar?.(() => { if (!state.busy) refresh(); }, { signal });

  root.dataset.layout = layout();
  onLayout(next => {
    root.dataset.layout = next;
    if (next === 'wide' && sheet.open) sheet.close();
  }, signal);
  signal.addEventListener('abort', () => {
    if (sheet.open) sheet.close();
    root.dataset.leaving = '';
    setTimeout(() => root.remove(), 400);
  }, { once: true });
  return root;
}
