// Quest, redrawn for the full-screen client. The world maps, landmarks, route tiles, paths, events, pawn, row icons and
// deck case are the original images; the screen around them is new: a quest list, a map board that fits any window,
// a detail panel and the native battle (screens/battle). Behaviour goes through the same quest scene as the classic
// client (session.openQuestScene), so the protocol is unchanged.
import {
  DEFAULT_QUEST_SEARCH_TIME, QUEST_SEARCH_TIMES, ordinaryQuestProgressMap, ordinaryQuestRegions, questProgressAtCap,
  tutorialQuestProgressMap, tutorialQuestRegion,
} from '/source-login/quest-preview-data.js';
import { renderCharacterCard } from '/source-login/character-card.js';
import { battleStands } from '/source-login/battle-card.js';
import { h, clear, toast } from '../lib/dom.js';
import { layout as currentLayout, onLayout } from '../lib/layout.js';
import { playDuelScene, playScene, sound } from '../lib/audio.js';
import { alertDialog, confirmDialog } from '../lib/dialog.js';
import { burnIn } from '../lib/burn.js';
import { preloadDuel } from '../lib/stage.js';
import { mountBattle } from './battle/view.js';
import { mountBattleResult } from './battle/result.js';
import { showQuestTreasure, showQuestFinish } from './quest-treasure.js';
import { playFluidQuestStory } from './quest-story.js';

const ART = '/source-login/quest-art/';
const ROW_STATUS = ['new', '', 'active', '', 'wait', '', 'present'];
const ROW_STATUS_NAMES = ['新任務', '未完成', '進行中', '已完成', '搜尋中', '失敗', '受贈'];
const ROW_KIND = ['adventure', 'treasure', 'boss'];
const DETAIL_STATUSES = new Set([0, 1, 2, 6]);
const DETAIL_COLUMNS = [88, 184, 280];
const DETAIL_ROWS = [100, 180, 260, 340, 420];
const OUTER_PASS = [0, 0, 0, 2, 0, 1, 3, 4];
const CENTER_PASS = [0, 0, 0, 3, 0, 1, 10, 5, 0, 2, 8, 6, 9, 4, 11, 7];
// The route's authored box on the 760x680 stage: x 70-375, y 20-490.
const ROUTE_BOX = [70, 20, 305, 470];
const SEARCH_REJECTIONS = new Map([[1, 'AP不足'], [30, '因任務數量已達到上限，所以不能再取得任務'], [31, '錯誤的任務地圖編號'], [32, '你的等級不足以取得地圖']]);
const QUEST_REJECTIONS = new Map([[1, 'AP不足'], [16, '牌組不存在'], [40, '任務不存在'], [41, '無法開始任務'], [42, '此牌組已在任務中'], [43, '無法進入此地區']]);

function art(file, className = '') {
  const node = new Image();
  node.src = ART + file;
  node.alt = '';
  node.draggable = false;
  if (className) node.className = className;
  return node;
}

function at(node, x, y, width, height) {
  node.style.left = `${x}px`;
  node.style.top = `${y}px`;
  if (width !== undefined) node.style.width = `${width}px`;
  if (height !== undefined) node.style.height = `${height}px`;
  return node;
}

function layerImage(layer, x = 0, y = 0) {
  if (!layer?.file) return null;
  return at(art(layer.file, 'q-sprite'), x + layer.x, y + layer.y, layer.width, layer.height);
}

async function readJSON(url, signal) {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

// A native block: authored pixels, scaled uniformly to fit its box (contain).
function nativeBlock(width, height, className = '') {
  const inner = h('div.q-native-inner');
  inner.style.width = `${width}px`;
  inner.style.height = `${height}px`;
  const outer = h(`div.q-native${className ? `.${className}` : ''}`, null, inner);
  outer.dataset.w = String(width);
  outer.dataset.h = String(height);
  return { outer, inner };
}

// focus: an authored rect [x, y, w, h] kept in view when cover crops the block (phones crop the wide world maps).
function fitNative(outer, { cover = false, max = 4, focus = null } = {}) {
  const parent = outer.parentElement;
  if (!parent) return;
  const { width, height } = parent.getBoundingClientRect();
  const w = Number(outer.dataset.w);
  const hh = Number(outer.dataset.h);
  const k = Math.min(max, cover ? Math.max(width / w, height / hh) : Math.min(width / w, height / hh));
  outer.style.setProperty('--k', String(k));
  outer.style.width = `${w * k}px`;
  outer.style.height = `${hh * k}px`;
  // Centre the block; when cover crops it, slide it (inside its edges) so the focus rect sits in the middle.
  const place = (view, size, start, extent) => {
    const centred = (view - size * k) / 2;
    if (!cover || !focus) return centred;
    return Math.min(0, Math.max(view - size * k, view / 2 - (start + extent / 2) * k));
  };
  outer.style.left = `${place(width, w, focus?.[0], focus?.[2])}px`;
  outer.style.top = `${place(height, hh, focus?.[1], focus?.[3])}px`;
}

function unionRect(rects, offsetY = 0) {
  if (!rects.length) return null;
  const x0 = Math.min(...rects.map((r) => r[0]));
  const y0 = Math.min(...rects.map((r) => r[1]));
  const x1 = Math.max(...rects.map((r) => r[0] + r[2]));
  const y1 = Math.max(...rects.map((r) => r[1] + r[3]));
  return [x0, y0 + offsetY, x1 - x0, y1 - y0];
}

// QuestPassClip.judgeType: each authored path frame from the three next masks of a row.
function pathFrames(left, center, right) {
  const leftBits = (left & 4 ? 5 : 0) | (left & 3 ? 3 : 0) | ((center | right) & 4 ? 6 : 0);
  const rightBits = (right & 1 ? 5 : 0) | (right & 6 ? 3 : 0) | ((center | left) & 1 ? 6 : 0);
  const centerBits = (center & 2 ? 5 : 0) | (center & 4 ? 9 : 0) | (center & 1 ? 3 : 0)
    | (left & 2 ? 12 : 0) | (right & 2 ? 6 : 0) | (left & 1 || right & 4 ? 10 : 0);
  return [OUTER_PASS[leftBits], CENTER_PASS[centerBits], OUTER_PASS[rightBits]];
}

function formatTimer(milliseconds) {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000));
  const pad = (number) => String(number).padStart(2, '0');
  if (seconds >= 86400) return `${Math.floor(seconds / 86400)}d${pad(Math.floor(seconds / 3600) % 24)}h`;
  return `${seconds >= 3600 ? `${Math.floor(seconds / 3600)}:` : ''}${pad(Math.floor(seconds / 60) % 60)}:${pad(seconds % 60)}`;
}

export async function mountQuest(host, { signal, app }) {
  const session = app.session;
  playScene('quest');
  const root = h('section.quest', { dataset: { view: 'world', tab: 'map' } });
  const loading = h('div.loading', { role: 'progressbar', 'aria-label': '載入中' }, h('i'));
  clear(host).append(root, loading);

  const [sources, worlds] = await Promise.all([
    readJSON(`${ART}sources.json`, signal), readJSON(`${ART}worlds.json`, signal),
  ]);
  let scene;
  try {
    scene = await session.openQuestScene({ signal });
  } catch (error) {
    loading.remove();
    await alertDialog('Quest', '無法開啟任務。');
    app.go('lobby');
    return;
  }
  signal.addEventListener('abort', () => { void scene.close?.().catch(() => {}); }, { once: true });
  loading.remove();

  const detailArt = sources.detail;
  const definitions = new Map(); // questId → quest
  const maps = new Map(); // mapId → Promise<map>
  const characters = new Map();
  let snapshot = scene.snapshot;
  const state = { regionKey: null, selectedId: null, landInfo: null, busy: false, entering: null, battle: null, sheet: null };

  // ---- Catalogues ---------------------------------------------------------------------------------------------
  async function loadQuests(ids) {
    const missing = [...new Set(ids)].filter((id) => id > 0 && !definitions.has(id));
    if (!missing.length) return;
    const query = new URLSearchParams();
    for (const id of missing) query.append('id', String(id));
    const reply = await readJSON(`/api/quest-catalog?${query}`, signal).catch(() => null);
    for (const quest of reply?.quests ?? []) definitions.set(quest.id, quest);
  }
  function readMap(id) {
    if (!maps.has(id)) {
      maps.set(id, readJSON(`/api/quest-catalog?map=${id}`, signal).then(({ map }) => map ?? null).catch(() => {
        maps.delete(id);
        return null;
      }));
    }
    return maps.get(id);
  }
  async function loadCharacters(ids) {
    const missing = [...new Set(ids)].filter((id) => id > 0 && !characters.has(id));
    for (let offset = 0; offset < missing.length; offset += 64) {
      const reply = await readJSON(`/api/deck-character-catalog?ids=${missing.slice(offset, offset + 64).join(',')}`, signal).catch(() => null);
      for (const card of reply?.cards ?? []) characters.set(card.id, card);
    }
    return characters;
  }
  async function loadActionCards(ids) {
    const query = new URLSearchParams();
    for (const id of ids) query.append('id', String(id));
    const reply = await readJSON(`/api/action-card-catalog?${query}`, signal).catch(() => ({ cards: [] }));
    return new Map(reply.cards.map((card) => [card.id, card]));
  }

  // ---- Header -------------------------------------------------------------------------------------------------
  const apValue = h('b.q-ap-value');
  const back = h('button.btn.ghost.q-back', { type: 'button', on: { click: leave } }, '‹ 大廳');
  const tabs = h('div.q-tabs', { role: 'tablist' },
    h('button.q-tab', { type: 'button', role: 'tab', dataset: { tab: 'map' }, on: { click: () => setTab('map') } }, '地圖'),
    h('button.q-tab', { type: 'button', role: 'tab', dataset: { tab: 'list' }, on: { click: () => setTab('list') } }, '任務', h('span.q-tab-count')));
  const header = h('header.q-head', null, back, h('h1.q-title.display', null, 'Quest', h('small', null, '任務')), tabs,
    h('span.spacer'), h('span.q-ap', null, h('small', null, 'AP'), apValue));

  // ---- List ---------------------------------------------------------------------------------------------------
  const listRows = h('ol.q-rows');
  const capacity = h('span.q-capacity.display');
  const list = h('section.q-list.glass', { 'aria-label': '任務清單' },
    h('header', null, h('span', null, '任務清單'), capacity), listRows);

  // ---- Deck ---------------------------------------------------------------------------------------------------
  const deckCards = h('div.q-deck-cards');
  const deckName = h('span.q-deck-name');
  const deckArrow = (name, label, delta) => h('button.art-btn.q-deck-arrow', { type: 'button', 'aria-label': label,
    on: { click: () => switchDeck(delta) } }, art(`quest-deck-${name}-up.png`, 'up'), art(`quest-deck-${name}-over.png`, 'over'));
  const deck = h('section.q-deck', { 'aria-label': '任務牌組' },
    h('div.q-deck-head', null, deckArrow('back', '上一個牌組', -1), deckName, deckArrow('next', '下一個牌組', 1)), deckCards);

  // ---- Board: world map or quest route ------------------------------------------------------------------------
  const regionChips = h('div.q-regions');
  const world = nativeBlock(760, 444, 'q-world');
  const worldHolder = h('div.q-world-holder', null, world.outer);
  const route = nativeBlock(ROUTE_BOX[2], ROUTE_BOX[3], 'q-route');
  const routeHolder = h('div.q-route-holder', null, route.outer);
  const info = h('section.q-info.glass');
  const board = h('section.q-board', null, regionChips, worldHolder, routeHolder, info);
  const battleHost = h('div.q-battle', { hidden: true });
  const main = h('div.q-main', null, list, board, deck);
  root.append(header, main, battleHost);

  function setTab(tab) {
    root.dataset.tab = tab;
    for (const button of tabs.children) button.setAttribute('aria-selected', String(button.dataset.tab === tab));
  }
  setTab('map');

  // ---- World map ---------------------------------------------------------------------------------------------
  function regions() {
    const normal = ordinaryQuestRegions(snapshot.questFlag).map((region) => ({ ...region, type: 'normal',
      key: `n${region.index}`, geography: worlds.normal.find((page) => page.index === region.index) }));
    const tutorial = { mapIds: [], ...tutorialQuestRegion(snapshot.tutorialQuestFlag), type: 'tutorial', key: 'tutorial', geography: worlds.tutorial };
    return [...normal, tutorial].filter((region) => region.geography);
  }

  function paintWorld() {
    const all = regions();
    if (!all.some((region) => region.key === state.regionKey)) state.regionKey = all.filter((r) => r.type === 'normal').at(-1)?.key ?? all[0]?.key;
    const region = all.find((entry) => entry.key === state.regionKey);
    clear(regionChips).append(...all.map((entry) => h('button.q-region', { type: 'button', 'aria-pressed': String(entry === region),
      disabled: !entry.mapIds.length, on: { click: () => { sound('click'); state.regionKey = entry.key; paintWorld(); } } },
    entry.geography.name ?? entry.key)));
    clear(world.inner);
    if (!region) return;
    for (const layer of region.geography.layers) {
      const node = layerImage(layer);
      node.style.zIndex = String(layer.depth);
      world.inner.append(node);
    }
    const progressId = region.type === 'tutorial' ? tutorialQuestProgressMap(snapshot.tutorialQuestFlag)
      : ordinaryQuestProgressMap(snapshot.questFlag);
    const focus = [];
    const capped = questProgressAtCap(region.type, region.type === 'tutorial' ? snapshot.tutorialQuestFlag : snapshot.questFlag);
    for (const { id, base, up, over, hit, progress } of region.geography.landmarks) {
      const unlocked = region.mapIds.includes(id);
      if (!unlocked && region.type !== 'tutorial') continue;
      for (const layer of [base, up]) {
        const node = layerImage(layer);
        node.style.zIndex = String(layer.depth);
        world.inner.append(node);
      }
      if (!unlocked) continue;
      focus.push(hit);
      const hover = layerImage(over);
      hover.classList.add('q-landmark-over');
      hover.style.zIndex = String(over.depth);
      const button = at(h('button.q-landmark', { type: 'button', 'aria-label': `地圖 ${id}` }), ...hit);
      button.style.zIndex = String(up.depth + 1);
      button.addEventListener('mouseenter', () => hover.classList.add('on'));
      button.addEventListener('mouseleave', () => hover.classList.remove('on'));
      button.addEventListener('click', async () => {
        const map = await readMap(id);
        if (map) openSearch(map);
      });
      world.inner.append(hover, button);
      void readMap(id).then((map) => {
        if (!map) return;
        button.setAttribute('aria-label', map.name);
        if (id === progressId && !capped && progress) {
          const clearNum = region.type === 'tutorial' ? snapshot.tutorialQuestClearNum : snapshot.questClearNum;
          const done = Math.min(clearNum ?? 0, map.clearTarget);
          const gauge = at(h('div.q-progress', null, h('i', { style: { '--p': (done / map.clearTarget).toFixed(3) } }),
            h('span', null, `${done}/${map.clearTarget}`)), progress[0] - 45, progress[1] - 4);
          gauge.style.zIndex = '40';
          world.inner.append(gauge);
        }
      });
    }
    state.worldFocus = unionRect(focus, -32);
    requestAnimationFrame(() => fitNative(world.outer, { cover: currentLayout() !== 'wide', focus: state.worldFocus }));
  }

  // ---- Search ------------------------------------------------------------------------------------------------
  function openSearch(map) {
    if (snapshot.searchState === 'uncertain') {
      void alertDialog('搜尋', '無法確認搜尋結果。重新登入後請先查看任務清單。');
      return;
    }
    sound('click');
    const slider = h('input.q-search-time', { type: 'range', min: '0', max: String(QUEST_SEARCH_TIMES.length - 1), step: '1' });
    slider.valueAsNumber = DEFAULT_QUEST_SEARCH_TIME;
    const label = h('b.q-search-label');
    const show = () => { label.textContent = QUEST_SEARCH_TIMES[slider.valueAsNumber].label; };
    slider.addEventListener('input', show);
    show();
    const thumb = worlds.searchThumbnails?.[map.id];
    const dialog = h('dialog.modal.q-search', null,
      h('header', null, '開始搜索'),
      h('div.body', null,
        h('div.q-search-map', null, thumb ? h('img', { src: ART + thumb, alt: '' }) : null, h('b', null, map.name)),
        h('p.q-search-help', null, '搜索時間越長越能找到稀有的任務。'),
        h('label.q-search-row', null, h('span', null, '搜索時間'), slider, label),
        h('p.q-search-cost', null, '消耗 ', h('b', null, `${map.ap} AP`), `（目前 ${snapshot.energy ?? '?'}）`)),
      h('footer', null,
        h('button.btn', { type: 'button', on: { click: () => dialog.close() } }, '取消'),
        h('button.btn.primary', { type: 'button', on: { click: () => { dialog.close(); void search(map, slider.valueAsNumber); } } }, '搜索')));
    dialog.addEventListener('close', () => dialog.remove());
    document.body.append(dialog);
    dialog.showModal();
  }

  async function search(map, timerIndex) {
    if (snapshot.searchState !== 'ready') return;
    try {
      const { row } = await scene.search(map.id, timerIndex);
      if (timerIndex === 0 && row?.status === 0 && row.questId > 0) {
        await loadQuests([row.questId]);
        await alertDialog('取得任務', `取得「${definitions.get(row.questId)?.name ?? '任務'}」`);
        select(row.inventoryId);
      } else toast('開始搜索任務。');
    } catch (error) {
      if (signal.aborted) return;
      const message = error?.kind === 'search-rejected' ? SEARCH_REJECTIONS.get(error.code) ?? '搜尋失敗。'
        : error?.kind === 'search-uncertain' ? '無法確認搜尋結果。重新登入後請先查看任務清單。' : '無法開始搜尋。';
      void alertDialog('搜尋', message);
    }
  }

  // ---- List rows ---------------------------------------------------------------------------------------------
  const timers = [];
  function paintList() {
    timers.length = 0;
    const rows = snapshot.rows ?? [];
    capacity.textContent = `${rows.length}/${snapshot.capacity ?? '?'}`;
    root.querySelector('.q-tab-count').textContent = rows.length ? ` ${rows.length}` : '';
    clear(listRows).append(...rows.map((row) => {
      const definition = definitions.get(row.questId);
      const undiscovered = row.questId === 0;
      const kind = undiscovered ? 'adventure' : ROW_KIND[definition?.kind];
      const name = definition?.name ?? (undiscovered ? '搜索中' : `任務 ${row.questId}`);
      const opens = !undiscovered && DETAIL_STATUSES.has(row.status);
      const node = h('li.q-row', { dataset: { status: String(row.status), selected: String(row.inventoryId === state.selectedId) } },
        h('button.q-row-hit', { type: 'button', 'aria-label': name, on: { click: () => {
          if (opens) { sound('click'); select(row.inventoryId); } else if (row.status === 4) void drop(row.inventoryId, name);
        } } }),
        h('span.q-row-state', null, ROW_STATUS[row.status] ? art(`quest-row-state-${ROW_STATUS[row.status]}.png`) : null),
        h('span.q-row-kind', null, kind ? art(`quest-row-kind-${kind}.png`) : null),
        h('span.q-row-level', null, undiscovered ? 'Lv ?' : `Lv ${definition?.difficulty ?? '?'}`),
        h('span.q-row-name', null, name, h('small', null, ROW_STATUS_NAMES[row.status] ?? '')),
        h('span.q-row-meta', null, art('quest-row-rarity.png'), undiscovered ? '?' : String(definition?.rarity ?? '?'),
          art('quest-row-ap.png'), undiscovered ? '?' : `x${definition?.ap ?? '?'}`));
      if (row.status === 4) {
        const expiry = (row.receivedAt ?? snapshot.receivedAt) + Math.max(0, row.findSeconds ?? 0) * 1000;
        const timer = h('span.q-row-timer');
        node.querySelector('.q-row-name').append(timer);
        timers.push({ timer, expiry });
      }
      return node;
    }));
    tickTimers();
  }
  function tickTimers() {
    for (const { timer, expiry } of timers) timer.textContent = ` ${formatTimer(expiry - performance.now())}`;
  }
  const timerInterval = setInterval(tickTimers, 1000);
  signal.addEventListener('abort', () => clearInterval(timerInterval), { once: true });

  // ---- Deck --------------------------------------------------------------------------------------------------
  let paintedDeck = '';
  async function paintDeck() {
    const selected = snapshot.selectedDeck;
    const key = selected ? `${selected.index}:${selected.cards.map((card) => card.cardId).join(',')}` : '';
    deck.dataset.state = snapshot.deckSelectionState;
    for (const arrow of deck.querySelectorAll('.q-deck-arrow')) arrow.disabled = snapshot.deckSelectionState !== 'ready' || Boolean(snapshot.adventure);
    if (key === paintedDeck) return;
    paintedDeck = key;
    deckName.textContent = selected ? `${selected.index}. ${selected.name}` : '—';
    const cards = [...(selected?.cards ?? [])].sort((a, b) => a.position - b.position);
    await loadCharacters(cards.map((card) => card.cardId));
    const wounds = new Map((snapshot.questDeckWounds ?? []).map((wound) => [wound.inventoryId, wound]));
    clear(deckCards).append(...cards.map((card) => {
      const canvas = h('canvas', { width: 160, height: 224 });
      const damage = wounds.get(card.inventoryId)?.damage ?? 0;
      void renderCharacterCard(canvas, characters.get(card.cardId), { signal, damage });
      return h('span.q-deck-card', null, canvas);
    }));
  }
  async function switchDeck(delta) {
    if (snapshot.deckSelectionState !== 'ready') return;
    sound('click');
    try { await scene.selectDeck(delta); } catch { toast('無法切換牌組。', { kind: 'error' }); }
  }

  // ---- Detail ------------------------------------------------------------------------------------------------
  function selectedRow() {
    return snapshot.rows?.find((row) => row.inventoryId === state.selectedId) ?? null;
  }

  async function select(inventoryId) {
    state.selectedId = inventoryId;
    state.landInfo = null;
    root.dataset.view = 'detail';
    if (currentLayout() === 'tall') setTab('map');
    const row = selectedRow();
    if (row) await loadQuests([row.questId]);
    // QuestView confirms a new Quest when its detail opens.
    if (row?.status === 0) void scene.acknowledge(inventoryId).catch(() => {});
    paint();
  }

  function closeDetail() {
    if (snapshot.adventure && snapshot.adventure.inventoryId === state.selectedId) return;
    state.selectedId = null;
    root.dataset.view = 'world';
    paint();
  }

  function adventureOf(row) {
    const adventure = snapshot.adventure;
    return adventure && row && adventure.inventoryId === row.inventoryId ? adventure : null;
  }

  function reachable(definition, adventure) {
    const slots = new Set();
    if (!definition || !adventure || state.busy) return slots;
    if (adventure.state === 'started') slots.add(definition.firstLand.slot);
    if (adventure.state === 'between-lands') {
      for (const next of adventure.nextLands ?? []) {
        if (definition.positions.some((land) => land.slot === next.slot && land.id === next.id)) slots.add(next.slot);
      }
    }
    return slots;
  }

  // QuestView's Walk thread: 0.9 s at the client's speed, ease in and out (sources.json detail.movement).
  const WALK_MS = detailArt.movement?.durationMs ?? 900 / 1.7;
  const SINE_IN_OUT = 'cubic-bezier(.445, .05, .55, .95)';
  const walk = { run: null, from: null, to: null, startedAt: 0 };
  // Where the pawn is drawn right now (part of the way when it is walking).
  function pawnPlace() {
    if (!walk.from) return walk.to;
    const t = Math.min(1, (performance.now() - walk.startedAt) / WALK_MS);
    const k = -(Math.cos(Math.PI * t) - 1) / 2;
    return [walk.from[0] + (walk.to[0] - walk.from[0]) * k, walk.from[1] + (walk.to[1] - walk.from[1]) * k];
  }
  const walked = () => pause(walk.from ? walk.startedAt + WALK_MS - performance.now() : 0);
  function pause(ms) {
    return new Promise((resolve) => {
      if (!(ms > 0) || signal.aborted) { resolve(); return; }
      const timer = setTimeout(resolve, ms);
      signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
  }

  let paintedRoute = '';
  function paintRoute(definition, adventure) {
    const positions = definition?.positions ?? [];
    const progress = adventure?.progress ?? 0;
    const open = reachable(definition, adventure);
    const key = `${definition?.id}:${progress}:${[...open].join(',')}:${adventure?.slot}:${adventure?.state}`;
    if (key === paintedRoute) return;
    paintedRoute = key;
    const inner = route.inner;
    clear(inner);
    const stageLayer = h('div.q-route-stage');
    stageLayer.style.transform = `translate(${-ROUTE_BOX[0]}px, ${-ROUTE_BOX[1]}px)`;
    inner.append(stageLayer);
    const bySlot = new Map(positions.map((land) => [land.slot, land]));
    const lanes = ['left', 'center', 'right'];
    for (let column = 0; column < 4; column += 1) {
      const index = column * 3;
      const frames = pathFrames(bySlot.get(index)?.nextMask ?? 0, bySlot.get(index + 1)?.nextMask ?? 0, bySlot.get(index + 2)?.nextMask ?? 0);
      for (const [lane, frame] of frames.entries()) {
        if (frame) stageLayer.append(layerImage(detailArt.paths?.[lanes[lane]]?.[frame], 80 + 96 * lane, 156 + 80 * column));
      }
    }
    const start = [2, 1, 0].find((slot) => bySlot.has(slot)) ?? 0;
    stageLayer.append(layerImage(detailArt.bases?.[4], DETAIL_COLUMNS[start], 36));
    for (const land of positions) {
      const { slot, nextMask } = land;
      const x = DETAIL_COLUMNS[slot % 3];
      const y = DETAIL_ROWS[Math.floor(slot / 3)];
      const goal = slot >= 12 || nextMask === 0;
      const cleared = (progress & (1 << slot)) !== 0;
      stageLayer.append(layerImage(detailArt.bases?.[goal ? 5 : 2], x, y));
      const states = detailArt.terrain?.[land.stage];
      const enabled = !cleared && open.has(slot) && Boolean(states?.up);
      const terrain = enabled ? states?.up : states?.dis;
      if (!terrain) continue;
      stageLayer.append(layerImage(terrain, x + 40, y + 56));
      if (enabled && states.over) {
        const glow = layerImage(states.over, x + 40, y + 56);
        glow.classList.add('q-terrain-pulse');
        stageLayer.append(glow);
      }
      if (!cleared) {
        if (land.enemyId > 0) {
          stageLayer.append(layerImage(detailArt.events[land.treasureType === 7 ? 'enemy_hl' : 'enemy'], x + 40, y + 56));
          if (land.treasureType > 0) stageLayer.append(layerImage(detailArt.subEvents[detailArt.subEventByTreasure[land.treasureType]], x + 40, y + 56));
        } else if (land.treasureType > 0 && land.treasureType !== 7) {
          stageLayer.append(layerImage(detailArt.events[detailArt.eventByTreasure[land.treasureType]], x + 40, y + 56));
        }
      }
      const hit = enabled ? states.hit : states.disabledHit;
      const [hx, hy, hw, hh] = hit ?? [terrain.x, terrain.y, terrain.width, terrain.height];
      const button = at(h('button.q-land', { type: 'button', dataset: { slot: String(slot), enabled: String(enabled), cleared: String(cleared) },
        'aria-label': land.name ?? `地形 ${land.id}` }), x + 40 + hx, y + 56 + hy, hw, hh);
      button.addEventListener('click', () => {
        state.landInfo = land;
        paintInfo();
        if (enabled) void enterLand(slot);
      });
      button.addEventListener('mouseenter', () => { state.landInfo = land; paintInfo(); });
      stageLayer.append(button);
    }
    // The pawn: the leader's character token at the current land (or the entrance). QuestView walks it to the land
    // that was entered (Walk thread, 0.9 s at the client's speed) and puts it back at the entrance on a restart.
    if (adventure) {
      const { x, startY, yByColumn } = detailArt.movement;
      const slot = adventure.slot;
      const px = x[(slot ?? definition.firstLand.slot) % 3];
      const py = slot === null || slot === undefined ? startY : yByColumn[Math.floor(slot / 3)];
      const leader = snapshot.selectedDeck?.cards.find((card) => card.position === 0)?.cardId;
      const frame = detailArt.pawns?.[characters.get(leader)?.characterId]?.frames?.[0];
      const run = `${adventure.inventoryId}:${adventure.restartCount ?? 0}`;
      if (walk.run !== run) Object.assign(walk, { run, to: null, from: null, startedAt: 0 });
      if (!walk.to) walk.to = [px, py];
      else if (walk.to[0] !== px || walk.to[1] !== py) Object.assign(walk, { from: pawnPlace(), to: [px, py], startedAt: performance.now() });
      if (frame) {
        const node = h('div.q-pawn', null, layerImage(frame, 0, 0));
        stageLayer.append(node);
        const [fx, fy] = walk.from ?? walk.to;
        const elapsed = performance.now() - walk.startedAt;
        node.style.translate = `${px}px ${py}px`;
        if (walk.from && elapsed < WALK_MS && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
          // Every paint rebuilds the route, so the walk is taken up where it was.
          const animation = node.animate([{ translate: `${fx}px ${fy}px` }, { translate: `${px}px ${py}px` }],
            { duration: WALK_MS, easing: SINE_IN_OUT });
          animation.currentTime = elapsed;
        }
      }
    } else Object.assign(walk, { run: null, to: null, from: null, startedAt: 0 });
    requestAnimationFrame(() => fitNative(route.outer, { max: currentLayout() === 'wide' ? 1.9 : 3 }));
  }

  function paintInfo() {
    const row = selectedRow();
    const definition = row && definitions.get(row.questId);
    if (!definition) { clear(info); return; }
    const adventure = adventureOf(row);
    const other = snapshot.adventure && !adventure;
    const land = state.landInfo;
    const start = h('button.btn.primary.q-start', { type: 'button', disabled: Boolean(snapshot.adventure) || snapshot.startState !== 'ready'
      || ![0, 1, 6].includes(row.status) || state.busy, on: { click: () => void startQuest(row) } },
    art('quest-detail-start-up.png'), '開始');
    const dropButton = h('button.btn.q-drop', { type: 'button', disabled: Boolean(adventure) || state.busy,
      on: { click: () => void drop(row.inventoryId, definition.name) } }, art('quest-detail-drop-up.png'), '刪除');
    const abortButton = adventure && ['started', 'between-lands'].includes(adventure.state)
      ? h('button.btn.q-abort', { type: 'button', on: { click: () => void abortQuest(row.inventoryId) } }, '放棄任務') : null;
    const backButton = h('button.btn.ghost.q-detail-back', { type: 'button', disabled: Boolean(adventure), on: { click: () => { sound('back'); closeDetail(); } } }, '‹ 回到地圖');
    const stars = '★'.repeat(Math.min(5, definition.difficulty ?? 0));
    clear(info).append(
      h('header', null, h('span', null, definition.name)),
      h('div.q-info-body', null,
        h('p.q-info-meta', null, h('span', null, `地區：${definition.map ?? ''}`), h('span.q-stars', null, stars),
          h('span', null, `Quest Point +${definition.rarity ?? 0}`)),
        h('p.q-info-caption', null, definition.caption ?? ''),
        adventure ? h('p.q-info-state', null, {
          started: '選擇入口的地形開始冒險。', 'between-lands': '選擇下一個地形。', encounter: '戰鬥中…',
          entering: '移動中…', 'terrain-reward': '取得地形獎勵…',
        }[adventure.state] ?? '') : other ? h('p.q-info-state', null, '另一個任務正在進行中。') : null,
        land ? h('div.q-land-data', null, h('b', null, land.name ?? ''), h('small', null, land.caption ?? '')) : null),
      h('footer', null, backButton, h('span.spacer'), abortButton, adventure ? null : dropButton, adventure ? null : start));
  }

  async function startQuest(row) {
    if (state.busy) return;
    if (!snapshot.selectedDeck?.cards.some((card) => card.position === 0)) {
      void alertDialog('Quest', '卡組是空的');
      return;
    }
    sound('click');
    state.busy = true;
    paint();
    try {
      await loadCharacters(snapshot.selectedDeck.cards.map((card) => card.cardId));
      await scene.start(row.inventoryId);
    } catch (error) {
      void alertDialog('Quest', error?.kind === 'quest-start-rejected' ? QUEST_REJECTIONS.get(error.code) ?? '無法開始任務' : '無法開始任務');
    } finally {
      state.busy = false;
      paint();
    }
  }

  async function drop(inventoryId, name) {
    if (!await confirmDialog('刪除任務', `要刪除「${name}」嗎？`)) return;
    try {
      await scene.drop(inventoryId);
      if (state.selectedId === inventoryId) closeDetail();
    } catch { void alertDialog('Quest', '無法刪除任務。'); }
  }

  async function abortQuest(inventoryId) {
    if (!await confirmDialog('放棄任務', '要放棄這個任務嗎？')) return;
    try { await scene.abort(inventoryId); } catch { void alertDialog('Quest', '無法放棄任務。'); }
  }

  // QuestView: a land with no enemy keeps the route closed for 1.2 s; the last land's answer is the Quest's finish,
  // and QuestServer#scQuestFinish and #scGetQuestTreasure each wait 1.5 s while the pawn walks onto it.
  const TERRAIN_INPUT_MS = 1200;
  const TERRAIN_TREASURE_MS = 1500;
  function walkPawnTo(slot) {
    const node = route.inner.querySelector('.q-pawn');
    const { x, yByColumn } = detailArt.movement;
    if (!node || !walk.to || !Number.isInteger(slot)) return Promise.resolve();
    const to = [x[slot % 3], yByColumn[Math.floor(slot / 3)]];
    if (walk.to[0] !== to[0] || walk.to[1] !== to[1]) {
      const from = pawnPlace();
      Object.assign(walk, { from, to, startedAt: performance.now() });
      node.getAnimations().forEach((animation) => animation.cancel());
      node.style.translate = `${to[0]}px ${to[1]}px`;
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        node.animate([{ translate: `${from[0]}px ${from[1]}px` }, { translate: `${to[0]}px ${to[1]}px` }], { duration: WALK_MS, easing: SINE_IN_OUT });
      }
    }
    return walked();
  }

  async function enterLand(slot) {
    if (state.busy) return;
    sound('click');
    state.busy = true;
    state.entering = slot;
    paint();
    try {
      const sentAt = performance.now();
      const result = await scene.enterLand(slot);
      if (result?.finish) {
        // The last land had no enemy. The board stays up while the pawn walks onto it; then its chest, if any, and
        // the clear plate over the world map.
        await Promise.all([walkPawnTo(slot), pause(TERRAIN_TREASURE_MS - (performance.now() - (result.finish.receivedAt ?? sentAt)))]);
        if (signal.aborted) return;
        state.entering = null;
        paint();
        const treasure = result.fixedGemTreasure ?? result.cardTreasure;
        if (treasure) await showQuestTreasure(root, treasure, { loadCard, signal });
        await showFinish(result.finish);
      } else if (['between-lands', 'terrain-reward'].includes(scene.snapshot.adventure?.state)) {
        await pause(TERRAIN_INPUT_MS - (performance.now() - sentAt));
      }
    } catch (error) {
      const message = error?.kind === 'quest-land-rejected' ? QUEST_REJECTIONS.get(error.code) ?? '無法進入此地區'
        : error?.kind === 'quest-land-uncertain' ? '無法確認地形移動結果。' : '無法進入此地區';
      void alertDialog('Quest', message);
    } finally {
      state.busy = false;
      state.entering = null;
      paint();
    }
  }

  const loadCard = async (id) => (await loadCharacters([id])).get(id) ?? null;
  async function showFinish(finish) {
    await showQuestFinish(root, finish, { signal });
    state.selectedId = null;
    root.dataset.view = 'world';
  }

  // ---- Battle ------------------------------------------------------------------------------------------------
  async function openBattle(adventure) {
    const { encounter } = adventure;
    const key = encounter.key ?? `${adventure.inventoryId}:${adventure.slot}`;
    if (state.battle?.key === key) return;
    state.battle?.controller.abort();
    const controller = new AbortController();
    const battleSignal = AbortSignal.any([signal, controller.signal]);
    state.battle = { key, controller };
    back.disabled = true;
    // QuestView#show … loading: the whole duel is loaded while the pawn walks to the land (the rose covers the map
    // only when that is slow), and the stage changes 1.1 s after the land answered, never before the load.
    const transition = sources.battle?.transition;
    const receivedAt = encounter.receivedAt ?? performance.now();
    const cardIds = [...new Set([...encounter.playerCardIds, ...encounter.opponentCardIds])];
    let stands;
    const preparing = (async () => {
      await loadCharacters(cardIds);
      stands = await battleStands(battleSignal, characters);
      if (!battleSignal.aborted) await preloadDuel(root, { stands, cardIds, signal: battleSignal });
    })();
    preparing.catch(() => {});
    await Promise.all([walked(), pause((transition?.delayAfterDetermineMs ?? 1100) - (performance.now() - receivedAt))]);
    if (battleSignal.aborted) return;
    main.inert = true;
    try { await preparing; } catch (error) { if (!battleSignal.aborted) console.warn('battle art', error); }
    if (battleSignal.aborted) { main.inert = false; return; }
    battleHost.hidden = false;
    root.dataset.battle = 'true';
    // QuestView: the Match track gives way to the duel track of the land's stage; the boss land has its own.
    const bossLand = definitions.get(snapshot.rows?.find((row) => row.inventoryId === adventure.inventoryId)?.questId)?.positions
      ?.find((land) => land.slot === adventure.slot && land.stage === encounter.stage)?.eventNo === 1;
    playDuelScene(encounter.stage, { boss: bossLand });
    const port = {
      get snapshot() { return scene.snapshot.adventure?.battle ?? null; },
      subscribe(listener, { signal: viewSignal } = {}) {
        return scene.subscribe((next) => { if (next.adventure?.battle) listener(next.adventure.battle); }, { signal: viewSignal });
      },
      chooseMove: (direction, options) => scene.chooseMove(direction, options),
      chooseCharacter: (index, options) => scene.chooseCharacter(index, options),
      addMoveCard: (id, options) => scene.addMoveCard(id, options),
      removeMoveCard: (id, options) => scene.removeMoveCard(id, options),
      rotateMoveCard: (id, options) => scene.rotateMoveCard(id, options),
      commitMove: (options) => scene.commitMove(options),
      addBattleCard: (id, options) => scene.addBattleCard(id, options),
      removeBattleCard: (id, options) => scene.removeBattleCard(id, options),
      rotateBattleCard: (id, options) => scene.rotateBattleCard(id, options),
      commitBattle: (options) => scene.commitBattle(options),
      nextReward: (options) => scene.nextBattleReward(options),
      guessReward: (direction, options) => scene.guessBattleReward(direction, options),
      takeReward: (options) => scene.takeBattleReward(options),
    };
    const avatarName = session.initialData?.avatar?.name ?? '';
    const view = mountBattle(battleHost, { signal: battleSignal, port, context: {
      encounter: { ...encounter, stage: encounter.stage }, names: { player: avatarName, opponent: '' },
      characters, stands, stages: sources.battle, loadActionCards,
    } });
    // Transition.getBurnigTransitionThread: the map burns away to the duel's stage.
    void burnIn(battleHost, transition, battleSignal);
    mountBattleResult(view.root, { signal: battleSignal, port: view.port, characters, encounter,
      onLeave: async () => {
        const settlement = await scene.returnFromBattle({ signal: battleSignal, encounterKey: encounter.key });
        if (!settlement?.canReturn) return false;
        controller.abort();
        state.battle = null;
        clear(battleHost);
        battleHost.hidden = true;
        main.inert = false;
        delete root.dataset.battle;
        playScene('quest');
        const continuing = settlement.state === 'land-cleared' && scene.snapshot.adventure?.inventoryId === settlement.inventoryId;
        if (!continuing && settlement.quest) {
          // QuestView#questFinishHandler: a won Quest with a story number tells the story first (the first
          // character's opening stand and the SC134 dialogues), then the chest and the clear plate.
          const storyNo = settlement.quest.result === 0 ? definitions.get(settlement.questId)?.storyNo ?? 0 : 0;
          if (storyNo > 0) {
            await playFluidQuestStory({ storyNo, dialogues: settlement.dialogues ?? [], stand: stands?.[encounter.playerCardIds[0]],
              avatarName, signal });
          }
          // Then a won Quest's reward chest (a Gem amount, a character card with its row, or a granted card).
          const award = settlement.quest.result === 0 ? settlement.receipt?.treasure : null;
          if (award && (award.type === 5 || award.card || award.grant)) await showQuestTreasure(root, award, { loadCard, signal });
          await showFinish(settlement.quest);
        }
        paint();
        return true;
      } });
    await view.opening;
    if (battleSignal.aborted) return;
    try {
      await scene.readyBattle({ signal: battleSignal, encounterKey: encounter.key });
    } catch (error) {
      if (!battleSignal.aborted) toast('戰鬥準備失敗。', { kind: 'error' });
    }
  }

  // ---- Leave -------------------------------------------------------------------------------------------------
  function leave() {
    if (state.battle) return;
    sound('back');
    app.go('lobby');
  }

  // ---- Render ------------------------------------------------------------------------------------------------
  function paint() {
    apValue.textContent = String(snapshot.energy ?? '—');
    paintList();
    void paintDeck();
    const row = selectedRow();
    // A land answered with the Quest's finish: the route stays up, as it was, until the pawn has walked onto it.
    const finishing = state.entering != null && !snapshot.adventure && root.dataset.view === 'detail';
    if (!finishing) {
      if (!row && root.dataset.view === 'detail' && !snapshot.adventure) root.dataset.view = 'world';
      if (snapshot.adventure && !row) {
        state.selectedId = snapshot.adventure.inventoryId;
        root.dataset.view = 'detail';
      }
      if (root.dataset.view === 'world') paintWorld();
      else {
        const current = selectedRow();
        const definition = current && definitions.get(current.questId);
        if (current && !definition) void loadQuests([current.questId]).then(paint);
        paintRoute(definition, adventureOf(current));
        paintInfo();
      }
    }
    back.disabled = Boolean(state.battle);
    const adventure = snapshot.adventure;
    if (adventure?.state === 'encounter' && adventure.encounter && adventure.battle) void openBattle(adventure);
    syncTerrainReward(adventure);
  }

  // A chest on the way (terrain reward): shown once, then confirmed so the route opens again.
  function syncTerrainReward(adventure) {
    const treasure = adventure?.fixedGemTreasure ?? adventure?.cardTreasure;
    if (adventure?.state !== 'terrain-reward' || !treasure || state.battle || !scene.confirmTerrainReward) return;
    const key = `${adventure.inventoryId}:${adventure.slot}:${adventure.restartCount ?? 0}:${treasure.treasureId ?? ''}`;
    if (state.terrainKey === key) return;
    state.terrainKey = key;
    void (async () => {
      // QuestServer#scGetQuestTreasure waits 1.5 s (the pawn is on the land by then) before the chest rises.
      const receivedAt = treasure.receivedAt ?? adventure.terrainReceivedAt ?? performance.now();
      await Promise.all([walked(), pause(TERRAIN_TREASURE_MS - (performance.now() - receivedAt))]);
      if (signal.aborted) return;
      await showQuestTreasure(root, treasure, { loadCard, signal });
      if (signal.aborted) return;
      try { await scene.confirmTerrainReward({ signal }); } catch { state.terrainKey = null; void alertDialog('Quest', '無法確認地形獎勵。'); }
    })();
  }

  scene.subscribe((next) => {
    snapshot = next;
    void loadQuests((next.rows ?? []).map((row) => row.questId)).then(paint);
    paint();
  }, { signal });
  await loadQuests((snapshot.rows ?? []).map((row) => row.questId));
  paint();
  const resize = new ResizeObserver(() => {
    fitNative(world.outer, { cover: currentLayout() !== 'wide', focus: state.worldFocus });
    fitNative(route.outer, { max: currentLayout() === 'wide' ? 1.9 : 3 });
  });
  resize.observe(worldHolder);
  resize.observe(routeHolder);
  signal.addEventListener('abort', () => resize.disconnect(), { once: true });
  onLayout(() => paint(), signal);
}
