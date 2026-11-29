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
export function projectLobbyDeckInventory(profile) {
  const owned = profile?.deckCollection;
  if (!owned) return null;
  const decks = profile.deckChoices?.length ? profile.deckChoices : [owned.deck];
  if (!decks.length || decks.some(deck => !deck?.cards)) return null;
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
  for (const row of owned.binder) add(row, true);
  for (const deck of decks) for (const row of deck.cards) add(row, false);
  return {
    decks,
    selected: Math.max(0, decks.findIndex(({ index }) => index === profile.selectedDeck?.index)),
    groups: [...groups.values()].sort((a, b) => a.cardId - b.cardId),
  };
}

export function lobbyDeckBinderPosition(index) {
  // BinderArea shows two adjacent 3 × 3 pages in one clipped container.
  return [24 + 88 * (index % 3) + (index >= 9 ? 264 : 0), 55 + 122 * (Math.floor(index / 3) % 3)];
}

export function lobbyDeckCharacterCosts(cards, catalog) {
  const values = cards.map(row => catalog.get(row.cardId)?.deckCost);
  if (values.some(value => !Number.isSafeInteger(value))) return [];
  // CharaCardDeck.as compares each base cost to the largest card cost in the deck.
  const high = Math.max(...values);
  return values.map((base, index) => ({
    position: cards[index].position, base, correction: Math.min(2, Math.floor((high - base) / 7)) * 5,
  }));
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

export function mountLobbyDeck(host, { session, signal: route, onBack } = {}) {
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
  const projection = projectLobbyDeckInventory(session?.initialData);
  let deckIndex = Math.max(0, projection?.selected ?? 0);
  let category = 'character';
  let page = 0;
  let selection;
  let order = 'id';
  let character = 0;
  let leaving = false;
  let partyAnimation;
  const tabs = new Map();
  const initialFaces = [];
  let starting = true;
  const listen = (target, event, callback) => target.addEventListener(event, callback, { signal });

  const up = { url: new URL('./option-art/back.png', import.meta.url).href, x: 712, y: 0, width: 48, height: 32 };
  const over = { ...up, url: new URL('./option-art/back-over.png', import.meta.url).href };
  const back = control(controls, 'back', '返回大廳', { up, over });
  listen(back, 'click', () => {
    if (!onBack || leaving || signal.aborted) return;
    leaving = true;
    onBack();
  });

  function dispose() {
    if (signal.aborted) return;
    scope.abort();
    route?.removeEventListener('abort', dispose);
    partyAnimation?.cancel();
    view.remove();
  }
  if (route?.aborted) dispose();
  else route?.addEventListener('abort', dispose, { once: true });

  function selectCard(row) {
    selection = row;
    if (row) playQuestBattleEffect('deck-card', signal);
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

  function cardTile(parent, row, x, y, copies) {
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
    // Card buttons are replaced during paging; detached buttons need no lifetime registration.
    button.addEventListener('click', () => {
      if (!signal.aborted && !leaving) selectCard(row);
    });
  }

  function renderScene(manifest, catalog) {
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

    const decks = projection?.decks ?? [];
    const groups = (projection?.groups ?? []).map(group => ({ ...group, card: catalog.get(group.cardId) }));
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
        cardTile(binder, row, ...lobbyDeckBinderPosition(index), `${row.binder}/${row.total}`);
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

    function paintDeck(delta = 0) {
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
      for (const row of deck.cards) {
        if (row.position > 2) continue;
        cardTile(main, { ...row, card: catalog.get(row.cardId) }, 143 + row.position * 89, 463);
      }
      deckName.textContent = `${deck.index}. ${deck.name}`;
      deckName.dataset.current = String(deckIndex === projection.selected);
      total.textContent = deck.cost ?? '';
      for (const { position, base, correction } of lobbyDeckCharacterCosts(deck.cards, catalog)) {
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
      if (delta && !view.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        partyAnimation?.cancel();
        partyAnimation = main.animate([
          { transform: `translateX(${delta * 52}px) scale(.7)`, opacity: 0.5 },
          { transform: 'translateX(0) scale(1)', opacity: 1 },
        ], { duration: 150, easing: 'cubic-bezier(.47,0,.745,.715)' });
      }
    }

    function turnDeck(delta) {
      if (decks.length < 2 || leaving) return;
      playBackClick();
      deckIndex = (deckIndex + delta + decks.length) % decks.length;
      selectCard(null);
      paintDeck(delta);
    }
    function turnPage(delta) {
      if (leaving) return;
      paintBinder(delta);
    }
    for (const [key, label] of Object.entries(categories)) {
      const tab = control(controls, `tab-${key}`, label, manifest.buttons[key]);
      tabs.set(key, tab);
      tab.disabled = key === 'weapon' || key === 'event';
      listen(tab, 'click', () => {
        if (category === key || leaving) return;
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
    listen(sort, 'change', () => { order = sort.value; page = 0; paintBinder(); });
    listen(filter, 'change', () => { character = Number(filter.value); page = 0; paintBinder(); });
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
      const [manifest, catalog] = await Promise.all([
        readJSON(new URL('index.json', art), signal), readCatalog(projection?.groups ?? [], signal),
      ]);
      if (signal.aborted) return;
      renderScene(manifest, catalog);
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
