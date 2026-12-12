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
import { alertDialog } from '../lib/dialog.js';

const MONSTER_KINDS = new Set([1, 6, 7, 11]);
const OTHER_KINDS = new Set([2, 3, 4, 5, 9, 10]);
const CDS_RAID = 3;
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
const COLOR_NAMES = ['無', '白', '黑', '紅', '綠', '藍', '黃', '紫'];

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
  const deckCost = h('span.deck-cost');
  const prevDeck = h('button.icon-btn', { type: 'button', 'aria-label': '上一個牌組', text: '‹', on: { click: () => switchDeck(-1) } });
  const nextDeck = h('button.icon-btn', { type: 'button', 'aria-label': '下一個牌組', text: '›', on: { click: () => switchDeck(1) } });
  const back = h('button.btn.ghost.deck-back', { type: 'button', on: { click: () => { sound('back'); app.go('lobby'); } } }, '‹ 大廳');
  const classic = h('button.btn.deck-classic', { type: 'button', title: '卡片成長、武器合成與複製卡片在原版畫面進行',
    on: { click: () => { sound('click'); app.go('classic', { target: 'deck', returnTo: 'deck' }); } } }, '成長・合成');
  const header = h('header.deck-head', null,
    back,
    h('h1.deck-title.display', null, 'Deck Edit'),
    h('div.deck-switch', null, prevDeck, deckNumber, deckName, deckActive, nextDeck),
    h('span.chip.deck-total', null, h('b', null, 'Cost'), deckCost),
    h('span.spacer'),
    classic);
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

  // ---- Party ------------------------------------------------------------------------------------------------
  const partyRow = h('div.party-row');
  const partyNote = h('p.party-note');
  const party = h('section.deck-party.glass', { 'aria-label': '牌組' }, h('header', null, 'Deck', h('span.spacer'), partyNote), partyRow);

  // ---- Binder -----------------------------------------------------------------------------------------------
  const tabs = h('div.binder-tabs', { role: 'tablist' });
  const sortSelect = h('select.binder-sort', { 'aria-label': '排序', on: { change: () => { state.sort = sortSelect.value; paintBinder(); } } });
  const search = h('input.binder-search', { type: 'search', placeholder: '搜尋名字', 'aria-label': '搜尋名字',
    on: { input: () => { state.query = search.value.trim(); paintBinder(); } } });
  const grid = h('div.binder-grid', { role: 'list' });
  const binderEmpty = h('p.binder-empty', { hidden: true });
  const binder = h('section.deck-binder.glass', { 'aria-label': '卡冊' },
    h('header', null, h('span.panel-title', null, 'Binder'), tabs, h('span.spacer'), search, sortSelect), grid, binderEmpty);

  // ---- Details ----------------------------------------------------------------------------------------------
  const detailCard = h('canvas.detail-card', { width: 168, height: 240 });
  const detailFields = h('dl.detail-fields');
  const detailCaption = h('p.detail-caption');
  const detailActions = h('div.detail-actions');
  const detailTitle = h('h2.detail-title');
  const detail = h('section.deck-detail.glass', { 'aria-label': '卡片資料', 'aria-live': 'polite' },
    h('header', null, 'Card'),
    h('div.detail-body', null, detailCard, h('div.detail-text', null, detailTitle, detailFields, detailCaption)),
    detailActions);
  const sheet = h('dialog.sheet.deck-sheet', { on: { click: event => { if (event.target === sheet) sheet.close(); }, close: () => dock() } },
    h('header', null, h('span', null, 'Card'), h('span.spacer'),
      h('button.icon-btn.small', { type: 'button', 'aria-label': '關閉', text: '×', on: { click: () => sheet.close() } })),
    h('div.sheet-body'));
  const side = h('div.deck-side', null, party, detail);
  function dock() { if (detail.parentNode !== side) side.append(detail); }
  function showDetail() {
    if (layout() === 'wide') { dock(); return; }
    sheet.querySelector('.sheet-body').append(detail);
    if (!sheet.open) sheet.showModal();
  }

  const loading = h('div.loading', null, h('i'));
  const root = h('section.screen.deck', { 'aria-label': '牌組編輯' },
    h('div.deck-bg', { 'aria-hidden': 'true' }), header, h('div.deck-main', null, side, binder), sheet, loading);
  host.append(root);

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
    prevDeck.disabled = nextDeck.disabled = decks.length < 2;
    partyNote.textContent = deck?.status === CDS_RAID ? '正在參與渦的戰鬥，無法變更' : '';
  }

  function equippedSlots(deck, position) {
    return (state.projection?.slots ?? []).filter(row => row.deckIndex === deck.index && row.deckPosition === position)
      .sort((a, b) => a.kind - b.kind || a.cardPosition - b.cardPosition);
  }

  function paintParty() {
    const deck = currentDeck();
    const slotTab = TABS.find(tab => tab.key === state.tab)?.slotKind;
    const cells = [];
    for (let position = 0; position < 3; position += 1) {
      const row = deck?.cards.find(card => card.position === position);
      const definition = row ? catalog.get(row.cardId) : null;
      const selected = state.selected?.where === 'party' && state.selected.inventoryId === row?.inventoryId;
      const slots = row ? equippedSlots(deck, position) : [];
      const target = row && slotTab !== undefined && state.selected?.where === 'binder' && state.selected.slotKind !== undefined;
      cells.push(h('div.party-cell', { dataset: { position: String(position), filled: String(!!row) } },
        h('button.party-card', {
          type: 'button', 'aria-pressed': String(selected), 'aria-label': definition?.name ?? (row ? '角色' : `空位 ${position + 1}`),
          disabled: !row, on: { click: () => select({ where: 'party', inventoryId: row.inventoryId, cardId: row.cardId, position }) },
        }, row ? cardCanvas(definition, undefined, { eager: true }) : h('span.party-empty.display', null, String(position + 1))),
        h('div.party-slots', null, slots.map(slot => {
          const definitionOfSlot = slotCatalog.get(slot.kind)?.get(slot.cardId);
          const isSelected = state.selected?.where === 'slot' && state.selected.inventoryId === slot.inventoryId;
          return h('button.slot-chip', {
            type: 'button', 'aria-pressed': String(isSelected), dataset: { kind: String(slot.kind), color: String(definitionOfSlot?.color ?? 0) },
            title: definitionOfSlot?.name ?? '', on: { click: () => select({ where: 'slot', inventoryId: slot.inventoryId, cardId: slot.cardId,
              slotKind: slot.kind, position, combined: slot.combined === true }) },
          }, h('span', null, slot.kind === 0 ? '武' : '事'), h('small', null, definitionOfSlot?.name ?? `#${slot.cardId}`));
        })),
        target ? h('button.btn.primary.equip-here', { type: 'button', on: { click: () => equip(position) } }, '裝備到這裡') : null));
    }
    partyRow.replaceChildren(...cells);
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
        type: 'button', role: 'listitem', 'aria-pressed': String(selected), dataset: { free: String(free) },
        'aria-label': `${row.card?.name ?? row.cardId}，卡冊 ${free} 張，共 ${row.total} 張`,
        on: {
          click: () => select({ where: 'binder', key: row.key ?? String(row.cardId), inventoryId: row.inventoryId, cardId: row.cardId,
            slotKind: tab.slotKind, combined: row.combined === true }),
          dblclick: () => { if (tab.slotKind === undefined) void append(); },
        },
      }, cardCanvas(row.card, tab.slotKind), h('span.binder-count', null, `${free}/${row.total}`));
    }));
    binderEmpty.hidden = rows.length > 0;
    binderEmpty.textContent = state.query ? '沒有符合的卡片。' : '卡冊裡沒有這類卡片。';
  }

  function paintTabs() {
    tabs.replaceChildren(...TABS.map(tab => h('button.binder-tab', {
      type: 'button', role: 'tab', 'aria-selected': String(tab.key === state.tab),
      on: { click: () => { sound('choice'); state.tab = tab.key; state.selected = null; paintTabs(); paintSort(); paintAll(); } },
    }, h('span.display', null, tab.label), h('small', null, tab.name))));
  }
  function paintSort() {
    const list = TABS.find(tab => tab.key === state.tab).slotKind === undefined ? SORTS.character : SORTS.slot;
    if (!list.some(([key]) => key === state.sort)) state.sort = 'id';
    sortSelect.replaceChildren(...list.map(([key, label]) => h('option', { value: key, selected: key === state.sort }, label)));
  }

  function field(label, value) {
    return value === undefined || value === null || value === '' ? [] : [h('dt', null, label), h('dd', null, String(value))];
  }

  function paintDetail() {
    const choice = state.selected;
    detailActions.replaceChildren();
    if (!choice) {
      detailTitle.textContent = '';
      detailFields.replaceChildren(h('dd.dim', null, '點選卡片查看資料。'));
      detailCaption.textContent = '';
      detailCard.hidden = true;
      return;
    }
    const slot = choice.slotKind !== undefined;
    const card = slot ? slotCatalog.get(choice.slotKind)?.get(choice.cardId) : catalog.get(choice.cardId);
    detailCard.hidden = false;
    if (card) void (slot ? renderDeckSlotCard(detailCard, card, { signal }) : renderCharacterCard(detailCard, card, { signal }));
    detailTitle.replaceChildren(card?.name ?? `#${choice.cardId}`, card?.nameEn ? h('small', null, card.nameEn) : null);
    detailFields.replaceChildren(...(slot ? [
      ...field('COST', card?.cardCost),
      ...field('顏色', choice.slotKind === 2 ? COLOR_NAMES[card?.color] : undefined),
      ...field('限制', card?.restrictionLabel),
      ...field('ID', choice.cardId),
    ] : [
      ...field('LEVEL', card?.level), ...field('HP', card?.hp), ...field('ATK', card?.ap), ...field('DEF', card?.dp),
      ...field('RARITY', card?.rarity), ...field('COST', card?.deckCost), ...field('CV', card?.voiceActor), ...field('ID', choice.cardId),
    ]));
    detailCaption.textContent = (card?.caption ?? '').replace(/\|/g, '\n');
    const deck = currentDeck();
    const locked = deck?.status === CDS_RAID;
    const action = (label, run, primary = true) => h(`button.btn${primary ? '.primary' : ''}`, { type: 'button', disabled: state.busy || locked,
      on: { click: () => void run() } }, label);
    if (choice.where === 'binder' && !slot) {
      detailActions.append(action('放入牌組', append));
    } else if (choice.where === 'binder' && slot) {
      const hint = h('p.dim.detail-hint', null, '選擇要裝備的角色：');
      const buttons = (deck?.cards ?? []).map(row => action(`${row.position + 1}. ${catalog.get(row.cardId)?.name ?? ''}`, () => equip(row.position)));
      detailActions.append(hint, ...buttons);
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
