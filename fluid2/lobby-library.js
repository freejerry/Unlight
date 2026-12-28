import { mountAvatarLayer } from './avatar-layer.js';
import { readCharacterNextGrowth } from './character-card-next.js';
import { lobbyCardAbNames, renderCharacterCard } from './character-card.js';
import { mountLobbyLibraryStory } from './lobby-library-story.js';
import { focusForKeyboard } from './input-focus.js';
import { artUrl } from './hd-art.js';

const artRoot = new URL('./lobby-library-art/', import.meta.url);
const headerArt = { x: 0, y: 0, width: 760, height: 32,
  url: new URL('./lobby-art/header.png', import.meta.url).href };
const characterTabs = ['character', 'reborn'];
const tabs = { quest: '任務故事', story: '角色故事', character: '角色卡片', monster: '怪物卡片' };
const regularPageSize = 20;
const storyPageSize = 30;

const cardFields = [
  ['name', '名稱', 622, 342, 125],
  ['name-en', '英文名稱', 622, 360, 125],
  ['alias', '稱號', 622, 378, 125],
  ['voice', '聲優', 622, 396, 125],
  ['level', '等級', 622, 418, 40],
  ['hp', 'HP', 707, 418, 40],
  ['atk', 'ATK', 622, 436, 40],
  ['def', 'DEF', 707, 436, 40],
  ['rarity', '稀有度', 622, 454, 40],
  ['cost', '費用', 707, 454, 40],
  ['id', '卡片編號', 630, 472, 112, 49],
  ['caption', '卡片介紹', 597, 508, 136, 62],
];

function add(parent, tag, id, className) {
  const node = parent.ownerDocument.createElement(tag);
  if (id) node.id = `lobby-library-${id}`;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function place(node, x, y, width, height) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}

function art(parent, layer, x = layer.x, y = layer.y) {
  const node = add(parent, 'img', null, 'lobby-library-art');
  node.alt = '';
  node.draggable = false;
  node.src = artUrl(new URL(layer.url ?? layer.file, artRoot).href);
  place(node, x, y, layer.width, layer.height);
  return node;
}

function button(parent, id, name, skin, signal, onClick) {
  const node = add(parent, 'button', id, 'lobby-library-button');
  const [x, y] = skin.hit;
  node.type = 'button';
  node.setAttribute('aria-label', name);
  place(node, ...skin.hit);
  for (const state of ['up', 'over', 'down']) {
    const layer = skin[state];
    if (layer) art(node, layer, layer.x - x, layer.y - y).dataset.skin = state;
  }
  if (onClick) node.addEventListener('click', onClick, { signal });
  else node.disabled = true;
  return node;
}

function offsetButton(skin, x, y) {
  const [hitX, hitY, width, height] = skin.hit;
  const layout = { hit: [x + hitX, y + hitY, width, height] };
  for (const state of ['up', 'over', 'down']) {
    const layer = skin[state];
    layout[state] = { ...layer, x: x + layer.x, y: y + layer.y };
  }
  return layout;
}

async function readJSON(url, signal) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
  if (!response.ok) throw new Error('Library data unavailable.');
  return response.json();
}

function ownedCardIds(profile) {
  if (!Array.isArray(profile?.deckCollection?.binder)) return null;
  const decks = profile.deckChoices?.length ? profile.deckChoices : [profile.deckCollection.deck];
  const copies = new Map();
  for (const row of [...profile.deckCollection.binder, ...decks.flatMap(deck => deck?.cards ?? [])]) {
    if (Number.isInteger(row.inventoryId) && row.inventoryId > 0 && Number.isInteger(row.cardId) && row.cardId > 0) {
      copies.set(row.inventoryId, row.cardId);
    }
  }
  return new Set(copies.values());
}

// CharaCardListScene and MonsterCardListScene place definitions into authored level/rarity marks.
function ownedMarks(cards, owned) {
  const groups = new Map();
  for (const card of cards) {
    if (!owned?.has(card.id)) continue;
    const { kind, characterId, parentId, level, rarity } = card;
    let key;
    if (kind === 0 || kind === 13) key = `character:${kind === 13 ? parentId : characterId}`;
    if (kind === 8) key = `reborn:${characterId}`;
    if ([1, 6, 11].includes(kind)) key = `monster:${characterId}`;
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, { first: card, marks: new Map() });
    const offset = kind === 13 ? 10 : kind !== 1 && kind !== 8 && rarity > 5 ? 5 : 0;
    groups.get(key).marks.set(level - 1 + offset, card);
  }
  return groups;
}

// CharaCard.getCardListForStoryAge and CharaStoryListScene unlock lower rarities and
// place the immediately following chronological heading as a dim row.
function storyHeadings(catalog, owned) {
  const definitions = new Map(catalog.stories.map(story => [story.id, story]));
  const characterStories = new Map();
  const unlocked = new Map();
  const eligible = catalog.cards.filter(card => card.storyId > 0);
  for (const card of eligible) {
    if (!characterStories.has(card.characterId)) characterStories.set(card.characterId, []);
    characterStories.get(card.characterId).push(card);
  }
  for (const card of eligible) {
    if (!owned?.has(card.id) || !definitions.get(card.storyId)?.ageNo) continue;
    const cards = card.kind === 0
      ? characterStories.get(card.characterId).filter(candidate => candidate.rarity >= 5 && candidate.rarity <= card.rarity)
      : [card];
    for (const candidate of cards) if (definitions.has(candidate.storyId)) unlocked.set(candidate.storyId, candidate);
  }

  const chronology = eligible.map(card => definitions.get(card.storyId)).filter(Boolean)
    .sort((a, b) => a.ageNo < b.ageNo ? -1 : a.ageNo > b.ageNo ? 1 : 0);
  const successors = new Map(chronology.slice(0, -1).map((story, index) => [story.id, chronology[index + 1]]));
  const visible = new Map();
  for (const story of chronology) {
    if (!unlocked.has(story.id)) continue;
    visible.set(story.id, { ...story, characterId: unlocked.get(story.id).parentId, unlocked: true });
    const next = successors.get(story.id);
    if (next && !visible.has(next.id)) visible.set(next.id, { ...next, characterId: 1000, unlocked: false });
  }
  return [...visible.values()];
}

function sameOwnership(previous, current) {
  if (!previous || !current) return previous === current;
  return previous.size === current.size && [...previous].every(id => current.has(id));
}

function sameNextGrowth(previous, current) {
  if (!previous || !current) return previous === current;
  return previous.length === current.length && previous.every((row, index) =>
    row.count === current[index].count && row.owned === current[index].owned);
}

function markX(tab, index) {
  const group = tab === 'reborn' ? (index < 1 ? 0 : index < 4 ? 16 : 32) : (index < 5 ? 0 : index < 10 ? 16 : 32);
  return 214 + 16 * index + group;
}

export function mountLobbyLibrary(host, { session, signal, onBack, onStoryMusic, onRaidHelpUpdate } = {}) {
  const scope = new AbortController();
  const lifetime = scope.signal;
  const view = add(host, 'section', 'view');
  view.dataset.state = 'loading';
  view.setAttribute('aria-labelledby', 'lobby-library-title');
  const backdrop = add(view, 'div', null, 'lobby-library-plane');
  const list = add(view, 'div', 'list', 'lobby-library-plane');
  const navigation = add(view, 'div', null, 'lobby-library-plane lobby-library-navigation');
  const title = add(view, 'h1', 'title');
  title.textContent = 'Library';
  title.tabIndex = -1;
  add(view, 'p', 'subtitle').textContent = '圖書館';
  const detailMount = add(view, 'div', null, 'lobby-library-plane lobby-library-detail');
  const details = add(detailMount, 'section', 'card-fields', 'lobby-library-plane');
  details.setAttribute('aria-label', '卡片資料');
  details.hidden = true;
  const preview = add(details, 'div', 'preview');
  const fields = new Map(cardFields.map(([id, name, x, y, width, height = 16]) => {
    const field = add(details, id === 'caption' ? 'p' : 'span', `card-${id}`, 'lobby-library-card-field');
    field.setAttribute('aria-label', name);
    place(field, x, y, width, height);
    return [id, field];
  }));
  const backArt = { x: 712, y: 0, width: 48, height: 32,
    url: new URL('./option-art/back.png', import.meta.url).href };
  const avatar = add(view, 'div', 'avatar-layer', 'avatar-layer');
  const back = button(view.ownerDocument.createDocumentFragment(), 'back', '返回大廳', { hit: [712, 0, 48, 32], up: backArt,
    over: { ...backArt, url: new URL('./option-art/back-over.png', import.meta.url).href } }, lifetime, onBack);

  let cardSelection;
  let selectionScope;
  let selectedPortrait;
  const detailsCache = new Map();
  const storyView = mountLobbyLibraryStory(view, { session, signal: lifetime, onStoryMusic, onRaidHelpUpdate });
  function dispose() {
    scope.abort();
    view.remove();
  }
  if (signal?.aborted) dispose();
  else signal?.addEventListener('abort', dispose, { once: true, signal: lifetime });

  function clearSelection() {
    selectionScope?.abort();
    selectionScope = null;
    cardSelection = null;
    selectedPortrait = null;
    delete details.dataset.cardId;
    delete details.dataset.portrait;
    details.hidden = true;
    preview.replaceChildren();
    for (const field of fields.values()) field.textContent = '';
  }

  function syncSelection() {
    for (const mark of list.querySelectorAll('button[data-card-id]')) {
      mark.setAttribute('aria-pressed', String(Number(mark.dataset.cardId) === cardSelection?.id));
    }
  }

  async function paintPortrait(portrait) {
    const { canvas, definition, request } = portrait;
    const nextGrowth = readCharacterNextGrowth(session.initialData, definition);
    if (portrait.paint && sameNextGrowth(portrait.nextGrowth, nextGrowth)) return;
    portrait.nextGrowth = nextGrowth;
    const paint = renderCharacterCard(canvas, definition, { signal: request, nextGrowth });
    portrait.paint = paint;
    const painted = await paint;
    if (request.aborted || portrait.paint !== paint || (!painted && !canvas.hidden)) return;
    details.dataset.portrait = painted ? 'ready' : 'unavailable';
    canvas.hidden = !painted;
  }

  async function selectCard(card) {
    if (lifetime.aborted || view.inert) return;
    clearSelection();
    cardSelection = card;
    syncSelection();
    selectionScope = new AbortController();
    const request = AbortSignal.any([lifetime, selectionScope.signal]);
    details.hidden = false;
    details.dataset.cardId = String(card.id);
    details.dataset.portrait = 'loading';
    fields.get('id').textContent = String(card.id);
    try {
      let definition = detailsCache.get(card.id);
      if (!definition) {
        const { cards } = await readJSON(`/api/deck-character-catalog?ids=${card.id}`, request);
        definition = cards.find(row => row.id === card.id);
        if (!definition) throw new Error('Library card definition unavailable.');
        detailsCache.set(card.id, definition);
      }
      if (request.aborted) return;
      const abNames = lobbyCardAbNames(definition.abName ?? '');
      const values = {
        name: definition.name, 'name-en': abNames[0], alias: abNames[1],
        voice: (definition.kind === 0 && definition.rarity > 5) || definition.kind === 13 ? definition.voiceActor : '',
        level: definition.level, hp: definition.hp, atk: definition.ap, def: definition.dp,
        rarity: definition.rarity, cost: definition.deckCost, id: definition.id, caption: definition.caption,
      };
      for (const [key, value] of Object.entries(values)) {
        const field = fields.get(key);
        field.textContent = String(value ?? '');
        field.classList.toggle('lobby-library-small-field', ['name', 'name-en', 'alias', 'voice'].includes(key) &&
          field.textContent.length > 15);
      }
      const canvas = add(preview, 'canvas', null, 'lobby-library-card-face');
      canvas.hidden = true;
      canvas.setAttribute('aria-hidden', 'true');
      selectedPortrait = { canvas, definition, request };
      await paintPortrait(selectedPortrait);
    } catch {
      if (!request.aborted) details.dataset.portrait = 'unavailable';
    }
  }

  async function initialize() {
    const [manifest, catalog, quest] = await Promise.all([
      readJSON(new URL('index.json', artRoot), lifetime),
      session.readLibraryCatalog({ signal: lifetime }),
      session.readQuestInventory?.({ signal: lifetime }).catch(() => null),
    ]);
    if (lifetime.aborted) return;
    const { layers, buttons, marks } = manifest;
    art(backdrop, layers.background);
    art(backdrop, headerArt);
    const artViews = Object.fromEntries(Object.entries(layers.views).map(([key, layer]) => [key, art(backdrop, layer)]));
    const page = { character: 0, reborn: 0, monster: 0, story: 0 };
    let tab = 'character';
    let characterMode = tab;
    let owned = ownedCardIds(session.initialData);
    let favoriteCharaId = session.initialData.avatar?.favoriteCharaId;
    let favoritePending = false;
    let resultPortraits = session.readLibraryResultPortraits();
    let resultPortraitPending = false;
    let groups = ownedMarks(catalog.cards, owned);
    let stories = storyHeadings(catalog, owned);
    const grids = { character: catalog.characters, reborn: catalog.reborn, monster: catalog.monsters };
    const questTab = { ...buttons.quest, up: buttons.quest.disabled, over: null, down: null };
    const nav = Object.fromEntries(Object.entries(tabs).map(([key, name]) => [
      key, button(navigation, `tab-${key}`, name, key === 'quest' ? questTab : buttons[key], lifetime,
        key === 'quest' ? null : () => setTab(key)),
    ]));
    const previous = button(navigation, 'previous', '上一頁', buttons.previous, lifetime, () => turnPage(-1, previous));
    const next = button(navigation, 'next', '下一頁', buttons.next, lifetime, () => turnPage(1, next));
    const unlight = button(navigation, 'unlight', '顯示Unlight角色', buttons.unlight, lifetime, () => setMode('character', reborn));
    const reborn = button(navigation, 'reborn', '顯示復活角色', buttons.reborn, lifetime, () => setMode('reborn', unlight));
    // The original displays the blue state when the selected card has a story.
    const { hit, over } = buttons.readStory;
    const storyReader = button(details, 'read-story', '閱讀故事', { hit, up: over }, lifetime, () => {
      if (owned?.has(cardSelection?.id)) storyView.open(cardSelection.storyId, storyReader);
    });
    storyReader.hidden = true;

    function setTab(key) {
      if (view.inert) return;
      const target = key === 'character' ? characterMode : key;
      if (target === tab) return;
      tab = target;
      clearSelection();
      render();
    }

    function setMode(mode, nextFocus) {
      if (view.inert || !characterTabs.includes(tab)) return;
      characterMode = mode;
      const keyboard = view.ownerDocument.activeElement?.matches(':focus-visible');
      setTab('character');
      if (keyboard) nextFocus.focus();
    }

    function turnPage(delta, control) {
      if (view.inert || control.hidden) return;
      const keyboard = control.matches(':focus-visible');
      page[tab] += delta;
      render();
      if (keyboard && control.hidden) (delta < 0 ? next : previous).focus();
    }

    function syncFavoriteControls() {
      const state = favoritePending ? 'pending' : session.getLibraryFavoriteState();
      view.dataset.favoriteState = state;
      for (const control of list.querySelectorAll('button[data-favorite]')) {
        control.setAttribute('aria-disabled', String(state !== 'idle'));
      }
    }

    function syncResultPortraitControls() {
      const state = resultPortraitPending ? 'pending' : session.getLibraryResultPortraitState();
      view.dataset.resultPortraitState = state;
      for (const control of list.querySelectorAll('button[data-result-portrait]')) {
        control.setAttribute('aria-disabled', String(state !== 'idle'));
      }
    }

    async function changeFavorite(characterId) {
      if (lifetime.aborted || view.inert || favoritePending || session.getLibraryFavoriteState() !== 'idle'
          || characterId === favoriteCharaId) return;
      favoritePending = true;
      syncFavoriteControls();
      try {
        // The profile subscription paints the acknowledged favorite, never the requested one.
        await session.setLibraryFavoriteCharacter(characterId, { signal: lifetime });
      } catch {
        // A failed request keeps the current marker. The verified session owns any write lock.
      } finally {
        favoritePending = false;
        if (!lifetime.aborted) syncFavoriteControls();
      }
    }

    async function changeResultPortrait(characterId) {
      const imageNo = session.readLibraryResultPortraits()?.[characterId];
      if (lifetime.aborted || view.inert || resultPortraitPending || session.getLibraryResultPortraitState() !== 'idle'
          || (imageNo !== 0 && imageNo !== 1)) return;
      resultPortraitPending = true;
      syncResultPortraitControls();
      try {
        // Wait for the ordered server response before repainting this portrait.
        await session.setLibraryResultPortrait(characterId, 1 - imageNo, { signal: lifetime });
      } catch {
        // Failed or uncertain writes leave the authenticated portrait state visible.
      } finally {
        resultPortraitPending = false;
        if (!lifetime.aborted) syncResultPortraitControls();
      }
    }

    function paintFavorite(group, name, card, y) {
      const x = 512;
      const skin = buttons.favorite;
      if (card.characterId === favoriteCharaId) {
        const layer = skin.selected;
        const favorite = art(group, layer, x + layer.x, y + layer.y);
        favorite.dataset.favorite = 'true';
        favorite.alt = '最愛角色';
        return;
      }

      const favorite = button(group, `favorite-${card.characterId}`, `設為最愛角色 ${name}`, offsetButton(skin, x, y), lifetime,
        () => void changeFavorite(card.characterId));
      favorite.dataset.favorite = 'false';
      favorite.dataset.focusCard = `lobby-library-mark-${card.id}`;
    }

    function paintResultPortrait(group, name, card, imageNo, y) {
      const state = imageNo === 0 ? 'a' : 'b';
      const layout = offsetButton(buttons.result[state], 192, y);
      const control = button(group, `result-${card.characterId}`, `切換 ${name} 的戰果立繪`, layout, lifetime,
        () => void changeResultPortrait(card.characterId));
      control.dataset.resultPortrait = state;
      control.dataset.resultCharacterId = String(card.characterId);
      control.dataset.focusCard = `lobby-library-mark-${card.id}`;
      control.setAttribute('aria-pressed', String(imageNo === 1));
    }

    function paintRows(rows, start) {
      for (const [index, row] of rows.entries()) {
        const y = 132 + 24 * index;
        const group = add(list, 'div', null, 'lobby-library-plane');
        group.dataset.characterId = String(row.id);
        group.dataset.row = String(start + index);
        const name = add(group, 'span', null, 'lobby-library-row-name');
        name.textContent = row.questFlag > (quest?.questFlag ?? 0) ? '----------' : row.name;
        place(name, 55, y + 1, 200, 20);
        const ownedRow = groups.get(`${tab}:${row.id}`);
        const first = ownedRow?.first;
        if (favoriteCharaId != null && (first?.kind === 0 || first?.kind === 8)) {
          paintFavorite(group, name.textContent, first, y + 2);
        }
        if (first) {
          const portrait = resultPortraits?.[first.characterId];
          if (portrait === 0 || portrait === 1) paintResultPortrait(group, name.textContent, first, portrait, y + 3);
        }
        for (let index = row.markOffset; index < row.markOffset + row.markCount; index++) {
          const card = ownedRow?.marks.get(index);
          const layer = card ? marks.owned : marks.missing;
          const x = markX(tab, index);
          const [hitX, hitY, width, height] = marks.hit;
          const top = y + 3;
          const mark = button(group, card ? `mark-${card.id}` : null,
            card ? `${name.textContent} Lv.${card.level}` : `${name.textContent} 未取得`,
            { up: { ...layer, x: x + layer.x, y: top + layer.y }, hit: [x + hitX, top + hitY, width, height] }, lifetime,
            card ? () => {
              storyReader.hidden = !card.storyId;
              void selectCard(card);
            } : null);
          mark.dataset.owned = String(Boolean(card));
          mark.dataset.characterId = String(row.id);
          mark.dataset.markIndex = String(index);
          if (card) mark.dataset.cardId = String(card.id);
        }
      }
    }

    function paintStories(rows, start) {
      for (const [index, story] of rows.entries()) {
        const mirrored = (start + index) % 2 !== 0;
        const y = 130 + index * 16;
        const { up, over, down, hit, faces, lastPortraitHeldThrough } = marks.storyTitle;
        const stageX = (x, width) => mirrored ? 272 - x - width : 272 + x;
        const [hitX, hitY, width, height] = hit;
        const x = stageX(hitX, width);
        const top = y + hitY;
        const heading = button(list, `story-${story.id}`, story.title, {
          hit: [x, top, width, height],
          up: { ...up, x: stageX(up.x, up.width), y: y + up.y },
          over: { ...over, x: stageX(over.x, over.width), y: y + over.y },
          down: { ...down, x: stageX(down.x, down.width), y: y + down.y },
        }, lifetime, story.unlocked ? () => storyView.open(story.id, heading) : null);
        heading.dataset.storyId = String(story.id);
        heading.dataset.unlocked = String(story.unlocked);
        const portrait = story.characterId <= lastPortraitHeldThrough
          ? Math.min(story.characterId, Object.keys(faces).length) : 0;
        const face = faces[portrait];
        if (face) art(heading, face, stageX(face.x, face.width) - x, y + face.y - top);
        for (const banner of heading.children) {
          if (mirrored) banner.classList.add('lobby-library-mirrored');
          if (!story.unlocked) banner.classList.add('lobby-library-dim');
        }
        const text = add(heading, 'span', null, 'lobby-library-story-title');
        text.textContent = story.title;
        place(text, (mirrored ? 92 : 292) - x, y - 10 - top, 170, 20);
      }
    }

    function render() {
      const rows = tab === 'story' ? stories : grids[tab];
      const perPage = tab === 'story' ? storyPageSize : regularPageSize;
      const last = Math.max(0, Math.ceil(rows.length / perPage) - 1);
      page[tab] = Math.min(last, page[tab]);
      const start = page[tab] * perPage;
      view.dataset.tab = tab;
      view.dataset.page = String(page[tab]);
      view.dataset.ownership = owned ? 'verified' : 'unavailable';
      for (const [key, layer] of Object.entries(artViews)) layer.hidden = key !== tab;
      for (const [key, control] of Object.entries(nav)) {
        control.setAttribute('aria-pressed', String(key === (tab === 'reborn' ? 'character' : tab)));
      }
      previous.hidden = page[tab] === 0;
      next.hidden = page[tab] === last;
      unlight.hidden = tab !== 'reborn';
      reborn.hidden = tab !== 'character';
      list.replaceChildren();
      if (tab === 'story') paintStories(rows.slice(start, start + perPage), start);
      else paintRows(rows.slice(start, start + perPage), start);
      syncSelection();
      syncFavoriteControls();
      syncResultPortraitControls();
    }

    function renderPreservingFocus() {
      const document = view.ownerDocument;
      const active = document.activeElement;
      const focusId = (active?.dataset.cardId || active?.dataset.focusCard) && view.contains(active) ? active.id : null;
      render();
      if (focusId) {
        const control = document.getElementById(focusId) ?? document.getElementById(active.dataset.focusCard)
          ?? nav[tab === 'reborn' ? 'character' : tab];
        focusForKeyboard(control);
      }
    }

    render();
    const profile = mountAvatarLayer(avatar, { session, signal: lifetime, idPrefix: 'lobby-library', navigation: [back] });
    // A single decode per source texture keeps the first visible frame intact.
    const images = new Map();
    for (const image of view.querySelectorAll('img')) {
      if (image.getAttribute('src')) images.set(image.src, image);
    }
    await Promise.all([profile, ...Array.from(images.values(), image => image.decode())]);
    if (lifetime.aborted) return;
    view.dataset.state = 'ready';
    session.subscribeAvatar?.(() => {
      const current = ownedCardIds(session.initialData);
      const favorite = session.initialData.avatar?.favoriteCharaId;
      const inventoryChanged = !sameOwnership(owned, current);
      if (inventoryChanged) {
        owned = current;
        groups = ownedMarks(catalog.cards, owned);
        stories = storyHeadings(catalog, owned);
        if (cardSelection && !owned?.has(cardSelection.id)) clearSelection();
      }
      if (selectedPortrait) void paintPortrait(selectedPortrait);
      if (!inventoryChanged && favorite === favoriteCharaId) return;
      favoriteCharaId = favorite;
      renderPreservingFocus();
    }, { signal: lifetime });
    session.subscribeAvatarItems?.(() => {
      const current = session.readLibraryResultPortraits();
      if (resultPortraits !== current && (!resultPortraits || !current
          || Object.keys(resultPortraits).length !== Object.keys(current).length
          || Object.entries(resultPortraits).some(([id, imageNo]) => current[id] !== imageNo))) {
        resultPortraits = current;
        renderPreservingFocus();
      }
    }, { signal: lifetime });
  }

  return { ready: initialize(), dispose };
}
