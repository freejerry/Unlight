import {
  applyDeckSlotMoves, canAppendDeckCharacter, deckCharacterCosts, deckRemovalBlock, deckSwapBlock,
  deckWithAppendedCharacter, deckWithoutCharacter, deckWithSwappedCharacters, planDeckSlotSwap, readDeckEventColors,
} from '/session.js';
import { playBackClick, playQuestBattleEffect } from './bgm.js';
import { mountAvatarLayer } from './avatar-layer.js';
import { renderCharacterCard } from './character-card.js';

const art = new URL('./lobby-deck-art/', import.meta.url);
const deckCase = new URL('./quest-art/quest-deck-case.png', import.meta.url);
const pageSize = 18;
const monsterKinds = new Set([1, 6, 7, 11]);
const otherKinds = new Set([2, 3, 4, 5, 9, 10]);
const categories = {
  character: '角色卡', monster: '怪物卡', weapon: '武器卡', event: '事件卡', other: '其他卡',
};
const cardLabel = row => row?.card?.name || `卡片 #${row.cardId}`;
const returnCardEase = 'cubic-bezier(.39,.575,.565,1)';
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
  </section>
  <p id="lobby-deck-name" aria-live="polite"></p>
  <p id="lobby-deck-total" aria-label="牌組總成本"></p>
  <p id="lobby-deck-page" aria-label="卡冊頁碼"></p>
  <p id="lobby-deck-status" role="status" hidden></p>
`;

// InventorySet groups the copies in the binder and every deck, including a group with zero free copies.
export function projectLobbyDeckInventory(profile, drafts = [], catalog, eventColors) {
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
      if (deck?.cards.find(row => row.inventoryId === inventoryId)?.cardId !== cardId
          || deckRemovalBlock(deck, inventoryId, slots, catalog)) continue;
      decks[index] = deckWithoutCharacter(deck, inventoryId, catalog);
      binder.set(inventoryId, { inventoryId, cardId });
    } else if (kind === 'swap') {
      const { targetInventoryId, targetCardId } = draft;
      if (deckSwapBlock(deck, inventoryId, targetInventoryId, slots, catalog, eventColors)) continue;
      const source = deck.cards.find(row => row.inventoryId === inventoryId);
      const target = deck.cards.find(row => row.inventoryId === targetInventoryId);
      if (source.cardId !== cardId || target.cardId !== targetCardId) continue;
      const equipment = planDeckSlotSwap(deck, source.position, target.position, slots, catalog, eventColors);
      if (equipment.length) slots = applyDeckSlotMoves(slots, equipment);
      decks[index] = deckWithSwappedCharacters(deck, source.position, target.position);
    } else {
      const position = deckAppendPosition(deck);
      if (position === null || binder.get(inventoryId)?.cardId !== cardId
          || !canAppendDeckCharacter(catalog.get(cardId), deck.cards.map(row => catalog.get(row.cardId)))) continue;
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

export function isLobbyDeckDrop(x, y) {
  // BinderArea.collision uses these open bounds. Character drops append regardless of the hit column.
  return x > 50 && x < 490 && y > 472 && y < 722;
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

async function readJSON(url, signal) {
  const response = await fetch(url, {
    redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (!response.ok) throw new Error('Deck asset or card catalog unavailable');
  return response.json();
}

async function readCatalog(groups, signal) {
  const ids = groups.map(({ cardId }) => cardId);
  const result = new Map();
  // The existing public master catalog accepts up to 64 definitions per request.
  for (let offset = 0; offset < ids.length; offset += 64) {
    const batch = ids.slice(offset, offset + 64);
    const query = new URLSearchParams({ ids: batch.join(',') });
    const { cards } = await readJSON(`/api/deck-character-catalog?${query}`, signal);
    const requested = new Set(batch);
    for (const card of cards) if (requested.has(card.id)) result.set(card.id, card);
  }
  return result;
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
  node.src = layer.url ?? new URL(layer.file, art).href;
  place(node, layer.x - left, layer.y - top, layer.width, layer.height);
  return node;
}

function control(parent, name, label, { up, over }) {
  const button = element(parent, 'button', 'lobby-deck-art-button', name);
  button.type = 'button';
  button.setAttribute('aria-label', label);
  place(button, up.x, up.y, up.width, up.height);
  draw(button, up, up.x, up.y).dataset.skin = 'up';
  draw(button, over, up.x, up.y).dataset.skin = 'over';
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

export function mountLobbyDeck(host, { session, signal: route, onBack, onMonsterFirst } = {}) {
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
  const status = find('status');
  const pageLabel = find('page');
  const deckName = find('name');
  const total = find('total');
  let projection = projectLobbyDeckInventory(session?.initialData);
  let deckIndex = Math.max(0, projection?.selected ?? 0);
  let category = 'character';
  let page = 0;
  let selection;
  let order = 'id';
  let character = 0;
  let leaving = false;
  let writing = false;
  let saveDrafts;
  let drag;
  let suppressedClick;
  let partyAnimation;
  const tabs = new Map();
  const initialFaces = [];
  let starting = true;
  const listen = (target, event, callback) => target.addEventListener(event, callback, { signal });

  const up = { url: new URL('./option-art/back.png', import.meta.url).href, x: 712, y: 0, width: 48, height: 32 };
  const over = { ...up, url: new URL('./option-art/back-over.png', import.meta.url).href };
  const back = control(controls, 'back', '返回大廳', { up, over });
  const editBlocked = () => view.dataset.editState === 'uncertain'
    || ['moving', 'pending-verification', 'uncertain'].includes(session?.deckEditState);
  const busy = () => leaving || writing || Boolean(drag);
  function editNotice(state, message = '') {
    view.dataset.editState = state;
    status.textContent = message;
    status.hidden = !message;
  }
  editNotice(editBlocked() ? 'uncertain' : 'idle', editBlocked() ? '牌組更新尚未確認。請重新登入查看。' : '');
  function leave() {
    leaving = true;
    onBack();
  }
  listen(back, 'click', () => {
    if (!onBack || busy() || signal.aborted || view.dataset.editState === 'uncertain') return;
    if (projection?.drafts.length) void saveDrafts();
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

  function selectCard(row, play = true) {
    selection = row;
    if (row && play) playQuestBattleEffect('deck-card', signal);
    preview.replaceChildren();
    if (row) cardFace(preview, row);
    const card = row?.card;
    const info = {
      name: row ? cardLabel(row) : '', 'name-en': card?.nameEn ?? '', alias: card?.abName ?? '',
      voice: card && ((card.kind === 0 && card.rarity > 5) || card.kind === 13) ? card.voiceActor : '',
      level: card?.level ?? '', hp: card?.hp ?? '', atk: card?.ap ?? '', def: card?.dp ?? '',
      rarity: card?.rarity ?? '', cost: card?.deckCost ?? '', id: row?.cardId ?? '', caption: card?.caption ?? '',
    };
    for (const [field, value] of Object.entries(info)) find(`card-${field}`).textContent = String(value ?? '');
    for (const button of view.querySelectorAll('button[data-inventory-id]')) {
      button.setAttribute('aria-pressed', String(Boolean(row?.inventoryId === Number(button.dataset.inventoryId))));
    }
  }

  function cardFace(parent, row) {
    const fallback = element(parent, 'span', 'lobby-deck-card-fallback');
    fallback.textContent = cardLabel(row);
    if (!row.card) return;
    const face = element(parent, 'canvas', 'lobby-deck-card-face');
    face.hidden = true;
    face.setAttribute('aria-hidden', 'true');
    const rendered = renderCharacterCard(face, row.card, { signal }).then(drawn => {
      if (signal.aborted || !drawn) return;
      face.hidden = false;
      fallback.hidden = true;
    });
    if (starting) initialFaces.push(rendered);
  }

  function cardTile(parent, row, x, y, copies, submit, dropZone = isLobbyDeckDrop) {
    const button = element(parent, 'button', 'lobby-deck-card');
    button.type = 'button';
    button.dataset.cardId = String(row.cardId);
    if (row.inventoryId) button.dataset.inventoryId = String(row.inventoryId);
    button.disabled = !row.inventoryId;
    button.setAttribute('aria-pressed', String(Boolean(selection && selection.inventoryId === row.inventoryId)));
    button.setAttribute('aria-label', copies ? `${cardLabel(row)} ${copies}` : cardLabel(row));
    place(button, x, y, 84, 120);
    cardFace(button, row);
    if (copies) element(button, 'span', 'lobby-deck-card-copies').textContent = copies;
    if (submit && row.inventoryId && row.card) {
      button.dataset.draggableCard = 'true';
      button.addEventListener('pointerdown', event => startDrag(event, button, row, submit, dropZone));
    }
    // Card buttons are replaced during paging; detached buttons need no lifetime registration.
    button.addEventListener('click', event => {
      if (suppressedClick === button) return;
      if (!signal.aborted && !busy()) selectCard(row, button.dataset.draggableCard !== 'true' || event.detail === 0);
    });
    return button;
  }

  function startDrag(event, button, row, submit, dropZone) {
    if (event.button !== 0 || event.isPrimary === false || busy() || editBlocked() || signal.aborted) return;
    const stage = view.getBoundingClientRect();
    const { left, top } = button.getBoundingClientRect();
    drag = {
      id: event.pointerId, button, row, submit, dropZone, stage, left: left - stage.left, top: top - stage.top,
      startX: event.clientX, startY: event.clientY, ghost: null,
    };
    button.setPointerCapture(event.pointerId);
    playQuestBattleEffect('deck-card', signal);
  }

  function moveDrag(event) {
    const active = drag;
    if (!active || active.id !== event.pointerId) return;
    const dx = event.clientX - active.startX;
    const dy = event.clientY - active.startY;
    if (!active.ghost && Math.hypot(dx, dy) < 4) return;
    if (!active.ghost) {
      active.ghost = element(view, 'div', 'lobby-deck-drag-ghost');
      active.ghost.setAttribute('aria-hidden', 'true');
      const card = active.button.querySelector('canvas:not([hidden])');
      if (card) {
        const clone = element(active.ghost, 'canvas', 'lobby-deck-card-face');
        clone.width = card.width;
        clone.height = card.height;
        clone.getContext('2d')?.drawImage(card, 0, 0);
      } else {
        element(active.ghost, 'span', 'lobby-deck-card-fallback').textContent = cardLabel(active.row);
      }
      active.button.dataset.dragged = 'true';
      editNotice('dragging');
    }
    place(active.ghost, active.left + dx, active.top + dy, 84, 120);
  }

  function finishDrag(event, drop) {
    const active = drag;
    if (!active || (event && event.pointerId !== active.id)) return;
    drag = null;
    if (active.button.hasPointerCapture(active.id)) active.button.releasePointerCapture(active.id);
    if (!active.ghost) return;
    suppressedClick = active.button;
    setTimeout(() => {
      if (suppressedClick === active.button) suppressedClick = null;
    }, 0);
    const destination = drop ? active.dropZone(event.clientX - active.stage.left, event.clientY - active.stage.top) : null;
    const removeGhost = () => {
      active.ghost.remove();
      delete active.button.dataset.dragged;
    };
    if (destination !== false && destination !== null && active.submit(active.row, destination, {
      inventoryId: active.row.inventoryId,
      left: active.left + event.clientX - active.startX,
      top: active.top + event.clientY - active.startY,
      focus: active.button,
    })) {
      removeGhost();
      return;
    }
    if (view.dataset.editState === 'dragging') editNotice(projection.drafts.length ? 'draft' : 'idle');
    if (!event || view.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      removeGhost();
      return;
    }
    const animation = active.ghost.animate([{ left: `${active.left}px`, top: `${active.top}px` }],
      { duration: 200, easing: returnCardEase, fill: 'forwards' });
    void animation.finished.then(removeGhost, removeGhost);
  }
  listen(view, 'pointermove', moveDrag);
  listen(view, 'pointerup', event => finishDrag(event, true));
  listen(view, 'pointercancel', event => finishDrag(event, false));
  listen(view, 'lostpointercapture', event => finishDrag(event, false));
  listen(view, 'keydown', event => {
    if (event.key !== 'Escape' || !drag) return;
    event.preventDefault();
    finishDrag(null, false);
  });

  function renderScene(manifest, catalog, eventColors) {
    draw(chrome, manifest.background);
    draw(chrome, manifest.arrowsDivider);
    draw(chrome, manifest.details);
    const volume = element(chrome, 'div', null, 'volume');
    const marker = element(chrome, 'div', null, 'marker');
    const search = draw(chrome, manifest.search);
    const previous = control(controls, 'previous', '上一個牌組', manifest.buttons.previous);
    const next = control(controls, 'next', '下一個牌組', manifest.buttons.next);
    const remove = control(controls, 'delete', '刪除牌組', manifest.buttons.delete);
    remove.disabled = true;
    const backPage = control(controls, 'binder-previous', '卡冊上一頁', manifest.buttons['binder-prev']);
    const nextPage = control(controls, 'binder-next', '卡冊下一頁', manifest.buttons['binder-next']);
    const sort = element(controls, 'select', 'lobby-deck-select', 'sort');
    sort.setAttribute('aria-label', '卡冊排序');
    const filter = element(controls, 'select', 'lobby-deck-select', 'filter');
    filter.setAttribute('aria-label', '搜尋角色');
    for (const [value, label] of sortChoices) {
      const option = element(sort, 'option');
      option.value = value;
      option.textContent = label;
    }
    element(filter, 'option').textContent = '- ALL -';
    filter.firstElementChild.value = '0';

    let decks = projection?.decks ?? [];
    const ownedGroups = () => (projection?.groups ?? []).map(group => ({ ...group, card: catalog.get(group.cardId) }));
    let groups = ownedGroups();
    const identities = new Map();
    for (const { card } of groups) {
      if (!card || bookCategory(card) !== 'character') continue;
      const base = card.kind === 8 ? card.unlightCharacterId : card.parentId;
      if (Number.isSafeInteger(base)) identities.set(base, card.name);
    }
    for (const [id, name] of identities) {
      const option = element(filter, 'option');
      option.value = String(id);
      option.textContent = name;
    }

    function binderRows() {
      const rows = groups.filter(({ card }) => bookCategory(card) === category && (!character || category !== 'character'
        || [card?.parentId, card?.characterId, card?.unlightCharacterId].includes(character)));
      if (order === 'name') rows.sort((a, b) => {
        const left = cardLabel(a), right = cardLabel(b);
        return Number(left > right) - Number(left < right);
      });
      else if (order !== 'id') rows.sort((a, b) => (a.card?.[order] ?? 0) - (b.card?.[order] ?? 0));
      return rows;
    }

    function paintBinder(delta = 0) {
      const rows = binderRows();
      const count = Math.max(1, Math.ceil(rows.length / pageSize));
      page = (page + delta + count) % count;
      binder.replaceChildren();
      binder.dataset.category = category;
      for (const [index, row] of rows.slice(page * pageSize, (page + 1) * pageSize).entries()) {
        cardTile(binder, row, ...lobbyDeckBinderPosition(index), `${row.binder}/${row.total}`, draftBinderCard);
      }
      pageLabel.textContent = `${page + 1}/${count}`;
      backPage.disabled = nextPage.disabled = count < 2;
      filter.hidden = search.hidden = category !== 'character';
      for (const [key, tab] of tabs) tab.setAttribute('aria-pressed', String(key === category));
    }

    function sideCase(className, x) {
      const panel = element(party, 'div', className);
      draw(panel, { url: deckCase.href, x: -100, y: 0, width: 329, height: 156 });
      place(panel, x, 458, 0, 0);
    }

    function paintDeck(delta = 0, previousCards, released) {
      previous.disabled = next.disabled = decks.length < 2;
      const deck = decks[deckIndex];
      if (!deck) return;
      view.dataset.deckIndex = String(deck.index);
      party.dataset.deckIndex = String(deck.index);
      party.replaceChildren();
      if (decks.length > 1) {
        sideCase('lobby-deck-side-case lobby-deck-side-left', 42);
        sideCase('lobby-deck-side-case lobby-deck-side-right', 492);
      }
      const main = element(party, 'div', 'lobby-deck-main-case');
      draw(main, { url: deckCase.href, x: 115, y: 443, width: 329, height: 156 });
      const reducedMotion = view.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches;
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
      deckName.textContent = `${deck.index}. ${deck.name}`;
      deckName.dataset.current = String(deckIndex === projection.selected);
      total.textContent = deck.cost ?? '';
      for (const { position, base, correction } of deckCharacterCosts(deck.cards, catalog)) {
        const label = element(party, 'span', 'lobby-deck-member-cost');
        place(label, 110 + position * 89, 605, 150, 24);
        label.dataset.correction = String(correction);
        label.textContent = String(base);
        if (correction) element(label, 'small').textContent = ` +${correction}`;
      }
      volume.replaceChildren();
      marker.replaceChildren();
      const volumeSkin = manifest.volumes[Math.min(decks.length, manifest.volumes.length) - 1];
      if (volumeSkin) draw(volume, volumeSkin);
      if (deckIndex < manifest.volumes.length) draw(marker, { ...manifest.indexMarker,
        x: manifest.indexMarker.x + 9.958191 * deckIndex });
      if (delta && !reducedMotion) {
        partyAnimation?.cancel();
        partyAnimation = main.animate([
          { transform: `translateX(${delta * 52}px) scale(.7)`, opacity: 0.5 },
          { transform: 'translateX(0) scale(1)', opacity: 1 },
        ], { duration: 150, easing: 'cubic-bezier(.47,0,.745,.715)' });
      }
    }

    function renderProjection(update, previousCards, released) {
      projection = update;
      decks = update.decks;
      groups = ownedGroups();
      paintBinder();
      paintDeck(0, previousCards, released);
    }

    function draftBinderCard(row) {
      if (busy() || editBlocked()) return false;
      const deck = decks[deckIndex];
      const position = deckAppendPosition(deck);
      if (position === null || !row.inventoryId || !session.addDeckCard) {
        editNotice('rejected', '此卡片無法放入牌組');
        return false;
      }
      const current = deck.cards.map(({ cardId }) => catalog.get(cardId));
      if (!canAppendDeckCharacter(row.card, current)) {
        const duplicate = current.some(member => member && ['characterId', 'unlightCharacterId', 'parentId']
          .some(key => Number.isSafeInteger(member[key]) && member[key] === row.card[key]));
        const reason = duplicate ? '無法放入相同的角色'
          : position === 0 && bookCategory(row.card) === 'monster' ? '怪物卡不能放在牌組第一張' : '此卡片無法放入牌組';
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
      const blocked = deckRemovalBlock(deck, row.inventoryId, projection.slots, catalog);
      if (!session.removeDeckCard || blocked) {
        const message = blocked === 'slots' ? '此角色或後續位置的裝備資料需先確認。'
          : blocked === 'last-character' ? '牌組須保留可以擔任首位的角色。' : '此卡片無法放回卡冊。';
        editNotice('rejected', message);
        return false;
      }
      return stageCardMove(row, deck, { kind: 'remove' });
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

    function stageCardMove(row, deck, move, released) {
      const { kind } = move;
      const draft = { inventoryId: row.inventoryId, cardId: row.cardId, deckIndex: deck.index, ...move };
      const previous = projection.drafts.at(-1);
      const undoRemoval = kind === 'remove' && previous?.kind === 'append' && previous.inventoryId === row.inventoryId;
      const undoSwap = kind === 'swap' && previous?.kind === 'swap'
        && ((previous.inventoryId === draft.inventoryId && previous.targetInventoryId === draft.targetInventoryId)
          || (previous.inventoryId === draft.targetInventoryId && previous.targetInventoryId === draft.inventoryId));
      const undo = previous?.deckIndex === deck.index && (undoRemoval || undoSwap);
      const drafts = undo ? projection.drafts.slice(0, -1) : [...projection.drafts, draft];
      const update = projectLobbyDeckInventory(session.initialData, drafts, catalog, eventColors);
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
      return kind === 'remove' ? '此卡片無法放回卡冊。' : '此卡片無法放入牌組';
    }

    // Flash applies card moves locally and writes pending changes from DeckEditor.finalize().
    saveDrafts = async () => {
      // Append-only drafts can follow CharaCardInventory's deck order. Mixed drafts keep ownership dependencies.
      let remaining = projection.drafts.slice();
      if (remaining.every(draft => draft.kind === 'append')) remaining.sort((first, second) => first.deckIndex - second.deckIndex);
      writing = true;
      back.disabled = true;
      editNotice('moving', '正在儲存牌組…');
      try {
        while (remaining.length) {
          const [{ inventoryId, cardId, deckIndex, kind, targetInventoryId, targetCardId }, ...next] = remaining;
          const deck = session.initialData.deckChoices.find(choice => choice.index === deckIndex);
          const position = kind === 'append' ? deckAppendPosition(deck) : deck?.cards.find(row => row.inventoryId === inventoryId)?.position;
          if (!Number.isInteger(position)) throw new Error('Mismatch in the original deck position');
          const options = { signal, deckIndex, position };
          let receipt, cards;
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
            receipt = await session.removeDeckCard(inventoryId, options);
            cards = deck.cards.filter(row => row.inventoryId !== inventoryId);
          } else {
            receipt = await session.addDeckCard(inventoryId, { ...options, verify: true });
            cards = [...deck.cards, { inventoryId, cardId }];
          }
          if (signal.aborted) return;
          const updated = session.initialData.deckChoices.find(choice => choice.index === deckIndex);
          const returned = session.initialData.deckCollection.binder.find(row => row.inventoryId === inventoryId);
          const hasPlacement = (kind === 'remove' ? returned?.cardId === cardId : !returned)
            && updated?.cards.length === cards.length && cards.every((row, index) => {
              const actual = updated.cards[index];
              return actual.inventoryId === row.inventoryId && actual.cardId === row.cardId && actual.position === index;
            });
          if (!receipt.verified || receipt.inventoryId !== inventoryId || receipt.cardId !== cardId
              || receipt.deckIndex !== deckIndex || receipt.position !== position || !hasPlacement) {
            throw new Error('Mismatch in the verified deck inventory');
          }
          remaining = next;
          if (receipt.slotFailures?.length) {
            const update = projectLobbyDeckInventory(session.initialData, remaining, catalog, eventColors);
            if (!update) throw new Error('Missing source deck inventory');
            editNotice('rejected', '部分裝備無法放回角色，已退回卡冊。');
            renderProjection(update);
            return;
          }
        }
        const update = projectLobbyDeckInventory(session.initialData);
        if (!update) throw new Error('Missing source deck inventory');
        editNotice('confirmed');
        renderProjection(update);
      } catch (error) {
        if (signal.aborted) return;
        const uncertain = !error.kind || error.kind === 'deck-edit-uncertain';
        const message = uncertain ? '牌組更新尚未確認。請重新登入查看。'
          : error.kind === 'busy' ? '目前無法儲存牌組，請再試一次。'
          : error.code === 17 ? '無法放入相同的角色'
          : deckMoveRejectedMessage(remaining[0]?.kind);
        editNotice(uncertain ? 'uncertain' : 'rejected', message);
        const drafts = uncertain ? [] : error.kind === 'busy' ? remaining : remaining.slice(1);
        const update = projectLobbyDeckInventory(session.initialData, drafts, catalog, eventColors);
        if (update) renderProjection(update);
        return;
      } finally {
        writing = false;
        if (!signal.aborted) back.disabled = ['confirmed', 'uncertain'].includes(view.dataset.editState);
      }
      leave();
    };

    function turnDeck(delta) {
      if (decks.length < 2 || busy()) return;
      playBackClick();
      deckIndex = (deckIndex + delta + decks.length) % decks.length;
      selectCard(null);
      paintDeck(delta);
    }
    function turnPage(delta) {
      if (busy()) return;
      paintBinder(delta);
    }
    for (const [key, label] of Object.entries(categories)) {
      const tab = control(controls, `tab-${key}`, label, manifest.buttons[key]);
      tabs.set(key, tab);
      tab.disabled = key === 'weapon' || key === 'event';
      listen(tab, 'click', () => {
        if (category === key || busy()) return;
        playQuestBattleEffect('lobby-choice', signal);
        category = key;
        page = 0;
        selectCard(null);
        paintBinder();
      });
    }
    listen(previous, 'click', () => turnDeck(-1));
    listen(next, 'click', () => turnDeck(1));
    listen(backPage, 'click', () => turnPage(-1));
    listen(nextPage, 'click', () => turnPage(1));
    listen(sort, 'change', () => {
      if (busy()) { sort.value = order; return; }
      order = sort.value;
      page = 0;
      paintBinder();
    });
    listen(filter, 'change', () => {
      if (busy()) { filter.value = String(character); return; }
      character = Number(filter.value);
      page = 0;
      paintBinder();
    });
    listen(binder, 'wheel', event => {
      if (backPage.disabled || !event.deltaY) return;
      event.preventDefault();
      turnPage(Math.sign(event.deltaY));
    });
    paintDeck();
    paintBinder();
  }

  const ready = (async () => {
    try {
      const equippedEvents = (projection?.slots ?? []).filter(row => row.deckIndex > 0 && row.kind === 2).map(row => row.cardId);
      const [manifest, catalog, eventColors] = await Promise.all([
        readJSON(new URL('index.json', art), signal), readCatalog(projection?.groups ?? [], signal),
        readDeckEventColors(equippedEvents, signal),
      ]);
      if (signal.aborted) return;
      renderScene(manifest, catalog, eventColors);
      starting = false;
      const avatar = session?.initialData?.avatar && mountAvatarLayer(find('avatar-layer'), {
        session, signal, idPrefix: 'lobby-deck',
      });
      await Promise.all([avatar, ...initialFaces, ...[...view.querySelectorAll('img')].map(image => image.decode())]);
      initialFaces.length = 0;
      if (signal.aborted) return;
      view.dataset.state = projection ? 'ready' : 'unavailable';
      if (projection) return;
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
