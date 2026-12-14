// Library: the original tab, mode, mark, favourite, result-portrait and story-title art in a responsive list with
// a card detail panel, plus a story reader. Data rules follow source-login/lobby-library.js (not importable:
// avatar-layer.js); the reader reuses libraryStorySentences and playStoryVoice from their side-effect-free modules.
import { readCharacterNextGrowth } from '/source-login/character-card-next.js';
import { lobbyCardAbNames, renderCharacterCard } from '/source-login/character-card.js';
import { libraryStorySentences } from '/source-login/lobby-library-story.js';
import { playStoryVoice } from '/source-login/voice.js';
import { h, clear } from '../lib/dom.js';
import { playScene, sound } from '../lib/audio.js';

const LA = '/source-login/lobby-library-art/';
const SA = '/source-login/lobby-story-art/';
const TABS = [
  { key: 'quest', name: '任務故事', disabled: true },
  { key: 'story', name: '角色故事' },
  { key: 'character', name: '角色卡片' },
  { key: 'monster', name: '怪物卡片' },
];
// Column headings baked into view-character/reborn/monster.png, grouped as markX groups them.
const COLUMNS = {
  character: [['L1', 'L2', 'L3', 'L4', 'L5'], ['R1', 'R2', 'R3', 'R4', 'R5'], ['EP1', 'EP2', 'EP3', 'EP4', 'EP5']],
  reborn: [['W1'], ['L2', 'W2', 'C2'], ['L3', 'W3', 'C3']],
  monster: [['L1', 'L2', 'L3', 'L4', 'L5'], ['L6', 'L7', 'L8', 'L9', 'L10']],
};
const FIELDS = [
  ['name', '名字'], ['name-en', '英文名稱'], ['alias', '標題'], ['voice', 'CV'],
  ['level', 'LEVEL'], ['hp', 'HP'], ['atk', 'ATK'], ['def', 'DEF'], ['rarity', 'RARITY'], ['cost', 'COST'], ['id', 'ID'],
];

async function readJSON(url, signal) {
  const response = await fetch(url, { redirect: 'error', signal });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

function ownedCardIds(profile) {
  if (!Array.isArray(profile?.deckCollection?.binder)) return null;
  const decks = profile.deckChoices?.length ? profile.deckChoices : [profile.deckCollection.deck];
  const copies = new Map();
  for (const row of [...profile.deckCollection.binder, ...decks.flatMap(deck => deck?.cards ?? [])]) {
    if (Number.isInteger(row.inventoryId) && row.inventoryId > 0 && Number.isInteger(row.cardId) && row.cardId > 0) copies.set(row.inventoryId, row.cardId);
  }
  return new Set(copies.values());
}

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
      ? characterStories.get(card.characterId).filter(candidate => candidate.rarity >= 5 && candidate.rarity <= card.rarity) : [card];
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

function skinButton(skin, base, props, ...children) {
  const up = h('img.up', { src: base + skin.up.file, alt: '', draggable: false });
  const over = skin.over ? h('img.over', { src: base + skin.over.file, alt: '', draggable: false }) : null;
  return h('button.l-skin', { type: 'button', ...props }, up, over, ...children);
}

export async function mountLibrary(host, { signal, app }) {
  const { session } = app;
  playScene('lobby');
  const [manifest, catalog, quest] = await Promise.all([
    readJSON(`${LA}index.json`, signal),
    session.readLibraryCatalog({ signal }),
    session.readQuestInventory?.({ signal }).catch(() => null),
  ]);
  const { buttons, marks } = manifest;
  const state = {
    tab: 'character', mode: 'character', selected: null,
    owned: ownedCardIds(session.initialData),
    favorite: session.initialData.avatar?.favoriteCharaId,
    portraits: session.readLibraryResultPortraits(),
    pending: false,
  };
  let groups = ownedMarks(catalog.cards, state.owned);
  let stories = storyHeadings(catalog, state.owned);
  const grids = { character: catalog.characters, reborn: catalog.reborn, monster: catalog.monsters };
  const detailsCache = new Map();

  // ---- Frame ----------------------------------------------------------------------------------------------------
  const tabs = h('nav.l-tabs', { 'aria-label': '分類' });
  const modes = h('div.l-modes');
  const list = h('div.l-list');
  const detail = h('section.l-detail');
  const header = h('header.s-head.l-head', null,
    h('button.btn.ghost.s-back', { type: 'button', on: { click: () => { sound('click'); app.go('lobby'); } } }, '‹ 大廳'),
    h('h1.s-title.display', null, 'Library', h('small', null, '圖書館')), h('span.spacer'));
  const browse = h('section.l-browse', null, tabs, modes, h('div.l-list-scroll', null, list));
  const root = h('div.library', { dataset: { selected: 'false' } }, header, h('main.l-main', null, browse, detail));
  host.append(root);
  signal.addEventListener('abort', () => root.remove(), { once: true });

  function paintTabs() {
    clear(tabs);
    const current = state.tab === 'reborn' ? 'character' : state.tab;
    for (const tab of TABS) {
      const skin = buttons[tab.key];
      const art = tab.disabled ? { ...skin, up: skin.disabled, over: null } : skin;
      tabs.append(skinButton(art, LA, { 'aria-label': tab.name, 'aria-pressed': String(current === tab.key), disabled: tab.disabled,
        on: { click: () => setTab(tab.key) } }));
    }
    clear(modes);
    if (state.tab === 'character' || state.tab === 'reborn') {
      modes.append(
        skinButton(buttons.unlight, LA, { 'aria-label': '顯示Unlight角色', 'aria-pressed': String(state.tab === 'character'), on: { click: () => setMode('character') } }),
        skinButton(buttons.reborn, LA, { 'aria-label': '顯示復活角色', 'aria-pressed': String(state.tab === 'reborn'), on: { click: () => setMode('reborn') } }));
    }
  }
  function setTab(key) {
    const target = key === 'character' ? state.mode : key;
    if (target === state.tab) return;
    sound('click');
    state.tab = target;
    state.selected = null;
    render();
  }
  function setMode(mode) {
    if (state.tab === mode) return;
    state.mode = mode;
    setTab('character');
  }

  // ---- Rows ---------------------------------------------------------------------------------------------------------
  const mark = owned => h('img.l-mark', { src: LA + (owned ? marks.owned : marks.missing).file, alt: '', draggable: false });
  async function changeFavorite(characterId) {
    if (state.pending || session.getLibraryFavoriteState() !== 'idle' || characterId === state.favorite) return;
    sound('click');
    state.pending = true;
    try { await session.setLibraryFavoriteCharacter(characterId, { signal }); } catch { /* the profile shows what Ruby kept */ }
    state.pending = false;
  }
  async function changePortrait(characterId) {
    const imageNo = session.readLibraryResultPortraits()?.[characterId];
    if (state.pending || session.getLibraryResultPortraitState() !== 'idle' || (imageNo !== 0 && imageNo !== 1)) return;
    sound('click');
    state.pending = true;
    try { await session.setLibraryResultPortrait(characterId, 1 - imageNo, { signal }); } catch { /* unchanged on failure */ }
    state.pending = false;
  }
  function paintRows() {
    const columns = COLUMNS[state.tab];
    list.append(h('div.l-row.l-row-head', null, h('span.l-row-name'),
      h('span.l-marks', null, columns.map(group => h('span.l-mark-group', null, group.map(label => h('span.l-col', null, label))))),
      h('span.l-row-tools')));
    let flat = 0;
    const positions = columns.map(group => group.map(() => flat++));
    for (const row of grids[state.tab]) {
      const name = row.questFlag > (quest?.questFlag ?? 0) ? '----------' : row.name;
      const ownedRow = groups.get(`${state.tab}:${row.id}`);
      const first = ownedRow?.first;
      const tools = [];
      if (first) {
        const portrait = state.portraits?.[first.characterId];
        if (portrait === 0 || portrait === 1) {
          tools.push(skinButton(buttons.result[portrait === 0 ? 'a' : 'b'], LA, { 'aria-label': `切換 ${name} 的戰果立繪`,
            'aria-pressed': String(portrait === 1), title: '切換戰果立繪', on: { click: () => void changePortrait(first.characterId) } }));
        }
      }
      if (state.favorite != null && (first?.kind === 0 || first?.kind === 8)) {
        tools.push(first.characterId === state.favorite
          ? h('img.l-fav-on', { src: LA + buttons.favorite.selected.file, alt: '最愛角色', title: '最愛角色' })
          : skinButton(buttons.favorite, LA, { 'aria-label': `設為最愛角色 ${name}`, title: '設為最愛角色',
            on: { click: () => void changeFavorite(first.characterId) } }));
      }
      const markGroups = positions.map(group => h('span.l-mark-group', null, group.map(index => {
        if (index < row.markOffset || index >= row.markOffset + row.markCount) return h('span.l-col');
        const card = ownedRow?.marks.get(index);
        if (!card) return h('span.l-col', null, mark(false));
        return h('span.l-col', null, h('button.l-mark-btn', { type: 'button', 'aria-label': `${name} Lv.${card.level}`,
          'aria-pressed': String(state.selected?.id === card.id), on: { click: () => void select(card) } }, mark(true)));
      })));
      list.append(h('div.l-row', { dataset: { owned: String(Boolean(first)) } }, h('span.l-row-name', null, name),
        h('span.l-marks', null, markGroups), h('span.l-row-tools', null, tools)));
    }
  }
  function paintStories() {
    const { storyTitle } = marks;
    const held = storyTitle.lastPortraitHeldThrough;
    const faceCount = Object.keys(storyTitle.faces).length;
    if (!stories.length) list.append(h('p.l-empty', null, '還沒有可以閱讀的角色故事。取得角色卡後會在這裡出現。'));
    for (const story of stories) {
      const portrait = story.characterId <= held ? Math.min(story.characterId, faceCount) : 0;
      const face = storyTitle.faces[portrait];
      list.append(h('button.l-story', { type: 'button', disabled: !story.unlocked, dataset: { unlocked: String(story.unlocked) },
        on: { click: () => openStory(story.id) } },
      h('img.l-story-plate', { src: LA + storyTitle.up.file, alt: '' }),
      face ? h('img.l-story-face', { src: LA + face.file, alt: '' }) : null,
      h('span.l-story-title', null, story.title)));
    }
  }

  // ---- Detail -------------------------------------------------------------------------------------------------------
  let selectScope;
  async function select(card) {
    sound('click');
    selectScope?.abort();
    selectScope = new AbortController();
    const request = AbortSignal.any([signal, selectScope.signal]);
    state.selected = card;
    root.dataset.selected = 'true';
    for (const node of list.querySelectorAll('.l-mark-btn')) node.setAttribute('aria-pressed', 'false');
    paintDetail(null, card);
    let definition = detailsCache.get(card.id);
    if (!definition) {
      const reply = await readJSON(`/api/deck-character-catalog?ids=${card.id}`, request).catch(() => null);
      definition = reply?.cards?.find(row => row.id === card.id);
      if (definition) detailsCache.set(card.id, definition);
    }
    if (request.aborted) return;
    paintDetail(definition, card, request);
    render(false);
  }
  function paintDetail(definition, card, request) {
    clear(detail);
    if (!card) {
      detail.append(h('p.s-hint.l-hint', null, '點選已取得的卡片標記（蝴蝶）查看卡片資料。'));
      return;
    }
    const canvas = h('canvas.l-face', { width: 168, height: 240 });
    if (definition) void renderCharacterCard(canvas, definition, { signal: request, nextGrowth: readCharacterNextGrowth(session.initialData, definition) }).catch(() => {});
    const ab = lobbyCardAbNames(definition?.abName ?? '');
    const values = definition ? {
      name: definition.name, 'name-en': ab[0], alias: ab[1],
      voice: (definition.kind === 0 && definition.rarity > 5) || definition.kind === 13 ? definition.voiceActor : '',
      level: definition.level, hp: definition.hp, atk: definition.ap, def: definition.dp,
      rarity: definition.rarity, cost: definition.deckCost, id: definition.id,
    } : { id: card.id };
    const readStory = card.storyId && state.owned?.has(card.id)
      ? skinButton({ up: buttons.readStory.over, over: buttons.readStory.up }, LA, { 'aria-label': '閱讀故事', on: { click: () => openStory(card.storyId) } })
      : null;
    detail.append(...[
      h('button.icon-btn.l-detail-close', { type: 'button', 'aria-label': '關閉', on: { click: () => { state.selected = null; root.dataset.selected = 'false'; paintDetail(); render(false); } } }, '×'),
      h('div.l-face-box', null, canvas),
      h('dl.l-fields', null, FIELDS.map(([key, label]) => h(`div.l-field.f-${key}`, null, h('dt', null, label), h('dd', null, String(values[key] ?? ''))))),
      definition?.caption ? h('p.l-caption', null, definition.caption) : null,
      readStory ? h('div.l-read', null, readStory) : null].filter(Boolean));
  }

  let illustrations;
  const storyIllustrations = () => (illustrations ??= fetch('/source-login/lobby-story-art/illustration-sources.json', { redirect: 'error' })
    .then((reply) => (reply.ok ? reply.json() : {})).then((sources) => sources.images ?? {}, () => ({})));

  // ---- Story reader -------------------------------------------------------------------------------------------------
  async function openStory(storyId) {
    if (!Number.isSafeInteger(storyId) || storyId < 1) return;
    sound('click');
    const controller = new AbortController();
    const reading = AbortSignal.any([signal, controller.signal]);
    const body = h('div.l-reader-body');
    const scroller = h('div.l-reader-text', null, body);
    const hint = h('p.l-reader-hint', null, '點一下繼續閱讀');
    const picture = h('img.l-reader-image', { alt: '', hidden: true });
    const close = () => { controller.abort(); overlay.remove(); playScene('lobby'); };
    const overlay = h('div.l-reader', { role: 'dialog', 'aria-modal': 'true', 'aria-label': '閱讀故事' },
      picture, h('div.l-reader-panel', null,
        h('button.icon-btn.l-reader-close', { type: 'button', 'aria-label': '關閉故事', on: { click: close } }, '×'),
        scroller, hint));
    root.append(overlay);
    overlay.addEventListener('keydown', event => { if (event.key === 'Escape') close(); }, { signal: reading });
    let story;
    try {
      story = await session.readLibraryStory(storyId, { signal: reading });
      if (story?.id !== storyId) throw new Error('Mismatched story.');
    } catch {
      if (!reading.aborted) body.append(h('p', null, '暫時無法讀取故事。'));
      return;
    }
    if (reading.aborted) return;
    playScene('story');
    playStoryVoice(story.id);
    // story.image names the original's illustration movie; the classic reader's manifest maps it to the baked picture.
    void storyIllustrations().then((images) => {
      const baked = Object.hasOwn(images, story.image ?? '') ? images[story.image].file : null;
      if (!baked || reading.aborted) return;
      picture.src = `/source-login/lobby-story-art/illustrations/${baked}`;
      picture.decode().then(() => { picture.hidden = false; }, () => {});
    });
    body.append(h('h2.l-reader-title', null, story.title));
    const sentences = libraryStorySentences(story.content);
    let shown = 0;
    const advance = () => {
      if (shown >= sentences.length) return;
      const text = sentences[shown++];
      body.append(h('span.l-sentence', null, text));
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
      hint.textContent = shown >= sentences.length ? '— 完 —' : '點一下繼續閱讀';
    };
    scroller.addEventListener('click', advance, { signal: reading });
    hint.addEventListener('click', advance, { signal: reading });
    advance();
  }

  // ---- Render -------------------------------------------------------------------------------------------------------
  function render(resetScroll = true) {
    root.dataset.tab = state.tab;
    paintTabs();
    clear(list);
    if (state.tab === 'story') paintStories();
    else paintRows();
    if (resetScroll) list.parentElement.scrollTop = 0;
  }
  session.subscribeAvatar?.(() => {
    const owned = ownedCardIds(session.initialData);
    const favorite = session.initialData.avatar?.favoriteCharaId;
    const same = owned && state.owned && owned.size === state.owned.size && [...owned].every(id => state.owned.has(id));
    if (same && favorite === state.favorite) return;
    state.owned = owned;
    state.favorite = favorite;
    groups = ownedMarks(catalog.cards, owned);
    stories = storyHeadings(catalog, owned);
    render(false);
  }, { signal });
  session.subscribeAvatarItems?.(() => {
    const current = session.readLibraryResultPortraits();
    if (JSON.stringify(current) === JSON.stringify(state.portraits)) return;
    state.portraits = current;
    render(false);
  }, { signal });
  paintDetail();
  render();
}
