import { mountAvatarLayer } from './avatar-layer.js';
import { readCharacterNextGrowth } from './character-card-next.js';
import { lobbyCardDetailMarkup, mountLobbyCardDetailZoom, paintLobbyCharacterDetails } from './lobby-card-detail.js';
import { mountBlueScrollBar } from './blue-scrollbar.js';
import { mountLobbyLibraryStory } from './lobby-library-story.js';
import { focusForKeyboard } from './input-focus.js';
import { artUrl } from './hd-art.js';
import { currentLanguage, translateText } from './i18n.js';
import { mountDeckCharacterInspection } from './quest-battle-entry.js';

const artRoot = new URL('./lobby-library-art/', import.meta.url);
const characterTabs = ['character', 'reborn'];
const tabs = { quest: 'Quest Story', story: 'Chara Story', character: 'Chara Card', monster: 'Monster Card' };
const rebornMarks = ['N1', 'L2', 'N2', 'C2', 'L3', 'N3', 'C3'];

// Labels introduced by the reflow. The shared translation table still supplies existing game text.
const libraryLabels = {
  '圖書館分類': ['Library sections', 'ライブラリの分類'],
  '館藏清單': ['Collection list', '所蔵リスト'],
  '角色類型': ['Character type', 'キャラクターの種類'],
  '館藏': ['Collection', '所蔵'],
  '暫時無法確認卡片持有狀態。': ['Card ownership is unavailable.', 'カードの所持状況を確認できません。'],
  '正在讀取卡片資料…': ['Loading card data…', 'カードデータを読み込み中…'],
  '無法讀取卡片資料。': ['Card data is unavailable.', 'カードデータを読み込めません。'],
  '無法顯示卡片圖像。': ['Card image is unavailable.', 'カード画像を表示できません。'],
  '未發現': ['Undiscovered', '未発見'],
  '尚未解鎖角色故事。': ['No character stories unlocked.', '解放済みのキャラクターストーリーはありません。'],
  '暫時無法確認已解鎖的角色故事。': ['Unlocked stories are unavailable.', '解放済みのストーリーを確認できません。'],
  '目前沒有卡片資料。': ['No cards to show.', '表示できるカードがありません。'],
  '角色': ['Character', 'キャラ'],
  '怪物': ['Monster', 'モンスター'],
  '最愛': ['Fav.', '推し'],
  '戰果': ['Art', '戦果'],
  '未解鎖': ['Locked', '未解放'],
};

function label(text) {
  const languageIndex = ['en', 'ja'].indexOf(currentLanguage());
  return libraryLabels[text]?.[languageIndex] ?? text;
}

function add(parent, tag, id, className) {
  const node = parent.ownerDocument.createElement(tag);
  if (id) node.id = `lobby-library-${id}`;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function collectionList(parent, signal) {
  const wrap = add(parent, 'div', null, 'lobby-library-scroll');
  const region = add(wrap, 'ul', 'list');
  region.tabIndex = 0;
  region.setAttribute('aria-label', label('館藏'));
  region.setAttribute('role', 'list');
  mountBlueScrollBar(region, { signal, barId: 'lobby-library-list-bar' });
  return region;
}

function artSource(layer) {
  return artUrl(new URL(layer.url ?? layer.file, artRoot).href);
}

function art(parent, layer) {
  const node = add(parent, 'img', null, 'lobby-library-art');
  node.alt = '';
  node.draggable = false;
  node.src = artSource(layer);
  node.width = layer.width;
  node.height = layer.height;
  return node;
}

function button(parent, id, text, signal, onClick, className = 'lobby-library-icon') {
  const node = add(parent, 'button', id, className);
  node.type = 'button';
  node.textContent = text;
  if (onClick) node.addEventListener('click', onClick, { signal });
  else node.disabled = true;
  return node;
}

function iconButton(parent, id, label, skin, signal, onClick) {
  const node = button(parent, id, '', signal, onClick);
  node.setAttribute('aria-label', label);
  node.title = label;
  applySkin(node, skin);
  return node;
}

function applySkin(node, skin) {
  for (const state of ['up', 'over', 'down']) {
    const layer = skin[state];
    if (layer) art(node, layer).dataset.skin = state;
  }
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

function markLabel(tab, index) {
  if (tab === 'reborn') return rebornMarks[index] ?? String(index + 1);
  if (tab === 'character' && index >= 10) return `EP${index - 9}`;
  if (tab === 'character' && index >= 5) return `R${index - 4}`;
  return String(index + 1);
}

export function mountLobbyLibrary(host, { session, signal, onBack, onStoryMusic, onRaidHelpUpdate } = {}) {
  const scope = new AbortController();
  const lifetime = scope.signal;
  const view = add(host, 'section', 'view');
  view.dataset.state = 'loading';
  view.setAttribute('aria-labelledby', 'lobby-library-title');
  const avatar = add(view, 'div', 'avatar-layer', 'avatar-layer');
  const back = button(view.ownerDocument.createDocumentFragment(), 'back', '', lifetime, onBack, 'avatar-topbar-back');
  back.setAttribute('aria-label', '返回大廳');
  const content = add(view, 'div', 'content');
  const browse = add(content, 'section', 'browse');
  browse.setAttribute('aria-label', label('館藏清單'));
  const header = add(browse, 'header', null, 'lobby-library-header');
  const heading = add(header, 'div', null, 'lobby-library-heading');
  const title = add(heading, 'h1', 'title');
  title.textContent = 'Library';
  title.lang = 'en';
  title.tabIndex = -1;
  add(heading, 'span', 'subtitle').textContent = '圖書館';
  const navigation = add(header, 'nav', null, 'lobby-library-navigation');
  navigation.lang = 'en';
  navigation.setAttribute('aria-label', label('圖書館分類'));
  const register = add(browse, 'div', null, 'lobby-library-register');
  const modes = add(register, 'div', null, 'lobby-library-modes');
  modes.lang = 'en';
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', label('角色類型'));
  const columns = add(register, 'div', null, 'lobby-library-columns lobby-library-row');
  columns.setAttribute('aria-hidden', 'true');
  const nameColumn = add(columns, 'span');
  const ranks = add(columns, 'div', null, 'lobby-library-slots');
  const actionColumns = add(columns, 'div', null, 'lobby-library-actions');
  add(actionColumns, 'span').textContent = label('最愛');
  add(actionColumns, 'span').textContent = label('戰果');
  const list = collectionList(register, lifetime);
  const emptyList = add(list.parentElement, 'p', null, 'lobby-library-empty');
  emptyList.hidden = true;
  content.insertAdjacentHTML('beforeend', lobbyCardDetailMarkup('lobby-library'));
  const details = content.querySelector('#lobby-library-details');
  const emptyDetail = details.querySelector('#lobby-library-inspection-empty');
  const emptyPrompt = emptyDetail.textContent;
  const preview = details.querySelector('#lobby-library-preview');
  const previewActions = details.querySelector('#lobby-library-preview-actions');
  const facts = details.querySelector('#lobby-library-facts');
  const cardStatus = add(preview.parentElement, 'p', null, 'lobby-library-card-status');
  cardStatus.setAttribute('role', 'status');
  const zoom = mountLobbyCardDetailZoom(details, {
    host: view, signal: lifetime, canOpen: () => !view.inert && !content.inert,
    onClose: duration => selectedPortrait?.cardView.resetFace(duration),
  });
  const storyView = mountLobbyLibraryStory(view, { session, signal: lifetime, onStoryMusic, onRaidHelpUpdate });
  const storyReader = button(previewActions, 'read-story', '', lifetime, () => {
    if (cardSelection?.storyId && owned?.has(cardSelection.id)) storyView.open(cardSelection.storyId, storyReader);
  });
  storyReader.setAttribute('aria-label', '閱讀故事');
  storyReader.setAttribute('aria-haspopup', 'dialog');
  storyReader.hidden = true;

  let cardSelection;
  let selectionScope;
  let selectedPortrait;
  let owned;
  const detailsCache = new Map();
  function dispose() {
    scope.abort();
    view.remove();
  }
  if (signal?.aborted) dispose();
  else signal?.addEventListener('abort', dispose, { once: true, signal: lifetime });

  function clearSelection() {
    selectionScope?.abort();
    zoom.setCard('');
    selectionScope = null;
    cardSelection = null;
    selectedPortrait = null;
    delete details.dataset.cardId;
    delete details.dataset.portrait;
    facts.hidden = true;
    emptyDetail.hidden = false;
    storyReader.hidden = true;
    cardStatus.textContent = '';
    preview.replaceChildren();
    paintLobbyCharacterDetails(details, null);
  }

  function syncSelection() {
    for (const mark of list.querySelectorAll('button[data-card-id]')) {
      mark.setAttribute('aria-pressed', String(Number(mark.dataset.cardId) === cardSelection?.id));
    }
  }

  function refreshNextGrowth() {
    if (!selectedPortrait) return;
    const nextGrowth = readCharacterNextGrowth(session.initialData, selectedPortrait.definition);
    if (sameNextGrowth(selectedPortrait.nextGrowth, nextGrowth)) return;
    selectedPortrait.nextGrowth = nextGrowth;
    selectedPortrait.cardView.repaintFront();
  }

  async function mountPortrait({ definition, inspection }, request) {
    const portrait = { definition, nextGrowth: readCharacterNextGrowth(session.initialData, definition) };
    portrait.cardView = mountDeckCharacterInspection(preview, definition, request, inspection, {
      elementId: 'lobby-library-preview-character',
      readNextGrowth: () => portrait.nextGrowth,
      showTurnCue: true,
    });
    portrait.cardView.card.classList.add('quest-battle-layer');
    const painted = await portrait.cardView.ready;
    if (request.aborted) return;
    details.dataset.portrait = painted ? 'ready' : 'unavailable';
    cardStatus.textContent = painted ? '' : label('無法顯示卡片圖像。');
    if (!painted) return;
    selectedPortrait = portrait;
    refreshNextGrowth();
    zoom.setCard(definition.name);
  }

  async function selectCard(card) {
    if (lifetime.aborted || view.inert) return;
    clearSelection();
    cardSelection = card;
    syncSelection();
    selectionScope = new AbortController();
    const request = AbortSignal.any([lifetime, selectionScope.signal]);
    emptyDetail.hidden = true;
    details.dataset.cardId = String(card.id);
    details.dataset.portrait = 'loading';
    cardStatus.textContent = label('正在讀取卡片資料…');
    storyReader.hidden = !card.storyId;
    try {
      let entry = detailsCache.get(card.id);
      if (!entry) {
        const { cards } = await readJSON(`/api/deck-character-catalog?ids=${card.id}`, request);
        const definition = cards.find(row => row.id === card.id);
        if (!definition) throw new Error('Library card definition unavailable.');
        entry = { definition, inspection: { face: 'front', featIndex: 0, passiveIndex: 0, skillTab: 'active' } };
        detailsCache.set(card.id, entry);
      }
      if (request.aborted) return;
      paintLobbyCharacterDetails(details, entry.definition);
      facts.hidden = false;
      facts.scrollTop = 0;
      await mountPortrait(entry, request);
    } catch {
      if (!request.aborted) {
        details.dataset.portrait = 'unavailable';
        cardStatus.textContent = label('無法讀取卡片資料。');
      }
    }
  }

  async function initialize() {
    const [manifest, catalog, quest] = await Promise.all([
      readJSON(new URL('index.json', artRoot), lifetime),
      session.readLibraryCatalog({ signal: lifetime }),
      session.readQuestInventory?.({ signal: lifetime }).catch(() => null),
      mountAvatarLayer(avatar, { session, signal: lifetime, idPrefix: 'lobby-library', statusOnly: true,
        statusLayout: 'top', navigation: [back] }),
    ]);
    if (lifetime.aborted) return;
    const { layers, buttons, marks } = manifest;
    const background = `url("${artSource(layers.background)}")`;
    view.style.setProperty('--library-wallpaper', background);
    for (const state of ['up', 'over', 'down']) {
      list.style.setProperty(`--library-story-${state}`, `url("${artSource(marks.storyTitle[state])}")`);
    }
    art(storyReader, buttons.readStory.over);
    const listPositions = new Map();
    let rowScope;
    lifetime.addEventListener('abort', () => rowScope?.abort(), { once: true });
    let tab = 'character';
    let characterMode = tab;
    owned = ownedCardIds(session.initialData);
    let favoriteCharaId = session.initialData.avatar?.favoriteCharaId;
    let favoritePending = false;
    let resultPortraits = session.readLibraryResultPortraits();
    let resultPortraitPending = false;
    let groups = ownedMarks(catalog.cards, owned);
    const timelines = {
      story: storyHeadings(catalog, owned),
      quest: catalog.questStories ?? [],
    };
    const grids = { character: catalog.characters, reborn: catalog.reborn, monster: catalog.monsters };
    const slotCounts = Object.fromEntries(Object.entries(grids).map(([key, rows]) => [
      key, Math.max(key === 'character' ? 11 : key === 'monster' ? 10 : 5,
        ...rows.map(row => row.markOffset + row.markCount)),
    ]));
    const nav = Object.fromEntries(Object.entries(tabs).map(([key, name]) => [
      key, button(navigation, `tab-${key}`, name, lifetime,
        key === 'quest' && !timelines.quest.length ? null : () => setTab(key)),
    ]));
    const unlight = button(modes, 'unlight', 'UNLIGHT CARD', lifetime, () => setMode('character'));
    const reborn = button(modes, 'reborn', 'REBIRTH CARD', lifetime, () => setMode('reborn'));
    unlight.title = '顯示Unlight角色';
    reborn.title = '顯示復活角色';

    function setTab(key) {
      if (view.inert) return;
      const target = key === 'character' ? characterMode : key;
      if (target === tab) return;
      listPositions.set(tab, list.scrollTop);
      tab = target;
      clearSelection();
      render(listPositions.get(tab) ?? 0);
    }

    function setMode(mode) {
      if (view.inert || !characterTabs.includes(tab)) return;
      characterMode = mode;
      setTab('character');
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

    function paintFavorite(group, name, card) {
      const skin = buttons.favorite;
      if (card.characterId === favoriteCharaId) {
        const marker = add(group, 'span', null, 'lobby-library-icon lobby-library-favorite');
        const favorite = art(marker, skin.selected);
        favorite.dataset.favorite = 'true';
        favorite.alt = '最愛角色';
        return;
      }

      const favorite = iconButton(group, `favorite-${card.characterId}`, `設為最愛角色 ${name}`, skin, rowScope.signal,
        () => void changeFavorite(card.characterId));
      favorite.classList.add('lobby-library-favorite');
      favorite.dataset.favorite = 'false';
      favorite.dataset.focusCard = `lobby-library-mark-${card.id}`;
    }

    function paintResultPortrait(group, name, card, imageNo) {
      const state = imageNo === 0 ? 'a' : 'b';
      const control = iconButton(group, `result-${card.characterId}`, `切換 ${name} 的戰果立繪`, buttons.result[state], rowScope.signal,
        () => void changeResultPortrait(card.characterId));
      control.classList.add('lobby-library-result');
      control.dataset.resultPortrait = state;
      control.dataset.resultCharacterId = String(card.characterId);
      control.dataset.focusCard = `lobby-library-mark-${card.id}`;
      control.setAttribute('aria-pressed', String(imageNo === 1));
    }

    function paintRows(rows) {
      for (const [index, row] of rows.entries()) {
        const group = add(list, 'li', null, 'lobby-library-row');
        group.dataset.characterId = String(row.id);
        group.dataset.row = String(index);
        const name = add(group, 'span', null, 'lobby-library-row-name');
        name.textContent = row.questFlag > (quest?.questFlag ?? 0) ? label('未發現') : row.name;
        name.title = name.textContent;
        const ownedRow = groups.get(`${tab}:${row.id}`);
        const slots = add(group, 'div', null, 'lobby-library-slots');
        for (let index = row.markOffset; index < row.markOffset + row.markCount; index++) {
          const card = ownedRow?.marks.get(index);
          const rank = markLabel(tab, index);
          const mark = button(slots, card ? `mark-${card.id}` : null, '', rowScope.signal,
            card ? () => void selectCard(card) : null, 'lobby-library-mark');
          art(mark, card ? marks.owned : marks.missing);
          mark.style.gridColumn = String(index + 1);
          const cardLabel = `${translateText(name.textContent)} ${/^\d+$/.test(rank) ? `Lv.${rank}` : rank}`;
          mark.setAttribute('aria-label', card ? cardLabel : translateText(`${cardLabel} 未取得`));
          mark.dataset.owned = String(Boolean(card));
          mark.dataset.characterId = String(row.id);
          mark.dataset.markIndex = String(index);
          if (card) {
            mark.dataset.cardId = String(card.id);
            mark.setAttribute('aria-controls', details.id);
          }
        }
        const actions = add(group, 'div', null, 'lobby-library-actions');
        const first = ownedRow?.first;
        if (favoriteCharaId != null && (first?.kind === 0 || first?.kind === 8)) {
          paintFavorite(actions, name.textContent, first);
        }
        const portrait = resultPortraits?.[first?.characterId];
        if (portrait === 0 || portrait === 1) paintResultPortrait(actions, name.textContent, first, portrait);
      }
    }

    function paintStories(rows) {
      const { faces, lastPortraitHeldThrough } = marks.storyTitle;
      for (const [index, story] of rows.entries()) {
        const item = add(list, 'li');
        item.dataset.side = index % 2 === 0 ? 'right' : 'left';
        const heading = button(item, `story-${story.id}`, '', rowScope.signal,
          story.unlocked ? () => storyView.open(story.id, heading) : null, 'lobby-library-story-entry');
        heading.dataset.storyId = String(story.id);
        heading.dataset.unlocked = String(story.unlocked);
        heading.title = story.title;
        if (story.unlocked && story.characterId <= lastPortraitHeldThrough) {
          const face = faces[Math.min(story.characterId, Object.keys(faces).length)];
          if (face) art(heading, face).classList.add('lobby-library-story-portrait');
        }
        add(heading, 'span', null, 'lobby-library-story-name').textContent = story.title;
        if (!story.unlocked) add(heading, 'span', null, 'sr-only').textContent = label('未解鎖');
      }
    }

    function render(scrollTop = list.scrollTop) {
      const isStory = Object.hasOwn(timelines, tab);
      const rows = timelines[tab] ?? grids[tab];
      view.dataset.tab = tab;
      view.dataset.ownership = owned ? 'verified' : 'unavailable';
      browse.classList.toggle('lobby-library-timeline', isStory);
      browse.style.setProperty('--library-slot-count', String(slotCounts[tab] ?? 1));
      browse.style.setProperty('--library-list-art', `url("${artSource(layers.views[isStory ? 'story' : tab])}")`);
      for (const [key, control] of Object.entries(nav)) {
        control.setAttribute('aria-pressed', String(key === (tab === 'reborn' ? 'character' : tab)));
      }
      list.hidden = rows.length === 0;
      emptyList.hidden = rows.length > 0;
      emptyList.textContent = label(isStory
        ? (owned ? '尚未解鎖角色故事。' : '暫時無法確認已解鎖的角色故事。')
        : '目前沒有卡片資料。');
      emptyDetail.textContent = owned ? emptyPrompt : label('暫時無法確認卡片持有狀態。');
      modes.hidden = !characterTabs.includes(tab);
      unlight.setAttribute('aria-pressed', String(tab === 'character'));
      reborn.setAttribute('aria-pressed', String(tab === 'reborn'));
      details.hidden = isStory;
      emptyDetail.hidden = Boolean(cardSelection);
      columns.hidden = isStory;
      nameColumn.textContent = label(tab === 'monster' ? '怪物' : '角色');
      ranks.replaceChildren();
      for (let index = 0; index < (slotCounts[tab] ?? 0); index++) {
        const rank = markLabel(tab, index);
        add(ranks, 'span').textContent = /^\d+$/.test(rank) ? `L${rank}` : rank;
      }
      browse.dataset.actions = String(tab !== 'monster' || rows.some(row => {
        const first = groups.get(`${tab}:${row.id}`)?.first;
        return first && [0, 1].includes(resultPortraits?.[first.characterId]);
      }));
      rowScope?.abort();
      rowScope = new AbortController();
      list.replaceChildren();
      if (isStory) paintStories(rows);
      else paintRows(rows);
      list.scrollTop = scrollTop;
      syncSelection();
      syncFavoriteControls();
      syncResultPortraitControls();
    }

    function renderPreservingFocus() {
      const document = view.ownerDocument;
      const active = document.activeElement;
      const focusId = list.contains(active) ? active.id : null;
      render();
      if (focusId) {
        const control = document.getElementById(focusId) ?? document.getElementById(active.dataset.focusCard)
          ?? nav[tab === 'reborn' ? 'character' : tab];
        focusForKeyboard(control);
      }
    }

    render();
    view.dataset.state = 'ready';
    session.subscribeAvatar?.(() => {
      const current = ownedCardIds(session.initialData);
      const favorite = session.initialData.avatar?.favoriteCharaId;
      const inventoryChanged = !sameOwnership(owned, current);
      if (inventoryChanged) {
        owned = current;
        groups = ownedMarks(catalog.cards, owned);
        timelines.story = storyHeadings(catalog, owned);
        if (cardSelection && !owned?.has(cardSelection.id)) clearSelection();
      }
      refreshNextGrowth();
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
