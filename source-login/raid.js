import { mountAvatarLayer } from './avatar-layer.js';
import { readCharacterNextGrowth } from './character-card-next.js';
import { renderCharacterCard } from './character-card.js';
import {
  battleProfoundCount, createVortexPositions, formatProfoundRest, formatRaidClock, PROFOUND_RANK_PAGE, PROFOUND_RANK_TOTAL, isProfoundFinished, isProfoundListed, isProfoundNearClosed,
  isProfoundVanished, profoundBossHp, PROFOUND_SORT, sortProfounds,
} from '/raid-data.js';

const artwork = '/source-login/raid-art/';
// QuestDeck places the tray 100 px left of its clip origin and the three cards inside it.
const deckCase = { url: '/source-login/quest-art/quest-deck-case.png', x: -100, y: 0, width: 329, height: 156 };
const deckCard = { x: -72, y: 20, stepX: 89, width: 84, height: 120 };
const listPageSize = 5; // RaidList.LIST_MAX
const eventProfoundType = 3; // ProfoundData.PRF_TYPE_MMO_EVENT
const gaugeFloor = .005; // HPGauge._SCALE_MIM

function place(node, [x, y, width, height]) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}

function sprite(document, descriptor, state) {
  const { file, url, x, y, width, height } = descriptor ?? {};
  const source = url === deckCase.url ? url
    : typeof file === 'string' && /^[a-z\d][a-z\d._-]*\.png$/i.test(file) ? artwork + file : null;
  if (!source) throw new Error('Invalid Raid artwork');
  const image = document.createElement('img');
  image.className = 'raid-art';
  image.alt = '';
  image.draggable = false;
  if (state) image.dataset.buttonState = state;
  place(image, [x, y, width, height]);
  image.src = source;
  return image;
}

function skin(button, descriptor) {
  const [left, top, width, height] = descriptor.hit;
  place(button, [left, top, width, height]);
  button.classList.add('raid-art-button');
  for (const state of ['up', 'over', 'down']) {
    const layer = descriptor[state];
    button.append(sprite(button.ownerDocument, { ...layer, x: layer.x - left, y: layer.y - top }, state));
  }
}

async function readProfoundDefinitions(ids, signal) {
  const query = new URLSearchParams();
  for (const id of ids) query.append('id', String(id));
  const response = await fetch(`/api/raid-profound-catalog?${query}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (!response.ok) throw new Error('Raid Profound catalog unavailable');
  const { profounds } = await response.json();
  return Array.isArray(profounds) ? profounds : [];
}

function gaugeScale({ now, max }) {
  const scale = max > 0 ? now / max : 0;
  return scale > 0 && scale <= gaugeFloor ? gaugeFloor : Math.max(0, scale);
}

async function readCardDefinitions(ids, signal) {
  const query = new URLSearchParams({ ids: [...ids].join(',') });
  const response = await fetch(`/api/deck-character-catalog?${query}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
  });
  if (!response.ok) return new Map();
  const { cards } = await response.json();
  return new Map(Array.isArray(cards) ? cards.map(card => [card.id, card]) : []);
}

async function paintDeckCards(deck, holder, session, signal) {
  holder.replaceChildren();
  const cards = deck?.cards.filter(({ position }) => position >= 0 && position < 3) ?? [];
  if (!cards.length) return;
  try {
    const byId = await readCardDefinitions(new Set(cards.map(({ cardId }) => cardId)), signal);
    if (signal.aborted) return;
    for (const { cardId, inventoryId, position } of cards) {
      const card = byId.get(cardId);
      if (!card) continue;
      const face = holder.ownerDocument.createElement('canvas');
      face.dataset.cardId = String(cardId);
      face.dataset.inventoryId = String(inventoryId);
      face.dataset.position = String(position);
      face.setAttribute('aria-label', card.name);
      place(face, [deckCard.x + deckCard.stepX * position, deckCard.y, deckCard.width, deckCard.height]);
      const nextGrowth = readCharacterNextGrowth(session.initialData, card);
      const painted = await renderCharacterCard(face, card, { signal, nextGrowth, nextGrowthScale: .5 });
      if (painted && !signal.aborted) holder.append(face);
    }
  } catch {
    // The portraits are independent of the four Raid services and of the authenticated deck label.
  }
}

export function mountRaid(host, { session, signal, onBack }) {
  const controller = new AbortController();
  const lifetime = AbortSignal.any([controller.signal, signal]);
  const document = host.ownerDocument;
  const window = document.defaultView;
  const view = document.createElement('section');
  view.id = 'lobby-raid';
  view.dataset.phase = 'loading';
  view.dataset.chat = 'closed';
  view.setAttribute('aria-labelledby', 'lobby-raid-title');
  view.innerHTML = `
    <h1 id="lobby-raid-title" class="sr-only" tabindex="-1">襲擊</h1>
    <div class="raid-map"></div>
    <div class="raid-vortices" role="group" aria-label="地圖上的渦"></div>
    <section class="raid-list" aria-label="持有的渦">
      <div class="raid-list-art" aria-hidden="true"></div>
      <ol id="lobby-raid-list"></ol>
      <button id="lobby-raid-sort-time" type="button" aria-label="依剩餘時間排序" aria-pressed="false"></button>
      <button id="lobby-raid-sort-name" type="button" aria-label="依發現者排序" aria-pressed="false"></button>
      <button id="lobby-raid-sort-rare" type="button" aria-label="依稀有度排序" aria-pressed="false"></button>
      <button id="lobby-raid-list-back" type="button" aria-label="上一頁" hidden></button>
      <button id="lobby-raid-list-next" type="button" aria-label="下一頁" hidden></button>
    </section>
    <section class="raid-info" aria-label="渦的詳情" hidden>
      <div class="raid-info-art" aria-hidden="true"></div>
      <div class="raid-info-limit" aria-hidden="true" hidden></div>
      <button id="lobby-raid-start" type="button" aria-label="開始戰鬥" hidden></button>
      <button id="lobby-raid-give-up" type="button" aria-label="放棄" hidden></button>
      <button id="lobby-raid-url" type="button" aria-label="複製Raid代碼" hidden></button>
      <button id="lobby-raid-rank-back" type="button" aria-label="排行上一頁" hidden></button>
      <button id="lobby-raid-rank-next" type="button" aria-label="排行下一頁" hidden></button>
      <p class="raid-info-label raid-info-name"></p>
      <p class="raid-info-label raid-info-boss"></p>
      <p class="raid-info-label raid-info-hp"></p>
      <p class="raid-info-label raid-info-close"></p>
      <span class="raid-info-gauge raid-info-hp-gauge"></span>
      <span class="raid-info-gauge raid-info-time-gauge"></span>
      <p class="raid-info-caption"></p>
      <p class="raid-info-label raid-info-items"></p>
      <ol class="raid-info-ranking" aria-label="排行"></ol>
      <p class="raid-info-my-rank" aria-label="自己的名次"></p>
      <p class="raid-info-my-point" aria-label="自己的積分"></p>
    </section>
    <div class="raid-floor" aria-hidden="true"></div>
    <div class="raid-chat-window" aria-hidden="true">
      <div class="raid-chat-mask"><div class="raid-chat-blur"></div></div>
      <div class="raid-chat-plate"></div>
    </div>
    <div class="raid-count-art" aria-hidden="true"></div>
    <p id="lobby-raid-count" aria-label="戰鬥中的渦">0</p>
    <button id="lobby-raid-code" type="button" aria-label="輸入Raid代碼" disabled></button>
    <div class="avatar-layer"></div>
    <section class="raid-deck" aria-label="在渦戰鬥所使用的牌組">
      <div class="raid-deck-clip">
        <div class="raid-deck-case" aria-hidden="true"></div>
        <div class="raid-deck-cards"></div>
      </div>
      <p id="lobby-raid-active-deck-name"></p>
      <div class="raid-deck-controls">
        <button id="lobby-raid-deck-back" type="button" aria-label="上一個牌組" aria-disabled="true"></button>
        <div class="raid-deck-icon" aria-hidden="true"></div>
        <button id="lobby-raid-deck-next" type="button" aria-label="下一個牌組" aria-disabled="true"></button>
      </div>
    </section>
    <button id="lobby-raid-chat-open" type="button" aria-label="開啟聊天" aria-expanded="false" disabled></button>
    <button id="lobby-raid-chat-close" type="button" aria-label="關閉聊天" hidden></button>
    <img class="raid-item-art" src="/source-login/lobby-art/hover/item-up.png" width="48" height="32" alt="">
    <button id="lobby-raid-back" type="button" aria-label="返回大廳" disabled></button>
    <div class="raid-mini-info" aria-hidden="true" hidden>
      <div class="raid-mini-art"></div>
      <span class="raid-mini-name"></span>
      <span class="raid-mini-hp-label">HP</span>
      <span class="raid-mini-hp"></span>
      <span class="raid-mini-gauge"></span>
    </div>
    <p class="raid-status" role="status" hidden></p>`;
  host.append(view);

  const get = selector => view.querySelector(selector);
  const back = get('#lobby-raid-back');
  const status = get('.raid-status');
  const chatOpen = get('#lobby-raid-chat-open');
  const chatClose = get('#lobby-raid-chat-close');
  const chatWindow = get('.raid-chat-window');
  const deckControls = get('.raid-deck-controls');
  const deckArrows = [[get('#lobby-raid-deck-back'), -1], [get('#lobby-raid-deck-next'), 1]];
  const listen = (node, event, handler) => node.addEventListener(event, handler, { signal: lifetime });
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let art;
  let raid;
  let deckShown;
  let deckScope;
  let selectingDeck = false;
  let chatTimer;
  let leaving = false;
  let positions;
  let sortType = PROFOUND_SORT.id;
  let listPage = 0;
  let listed = [];
  let selectedId = 0;
  let hoveredId = 0;
  let clock;
  const catalog = new Map();
  const vortices = new Map();
  const mapWorld = get('.raid-map');
  const vortexLayer = get('.raid-vortices');
  const list = get('#lobby-raid-list');
  const miniInfo = get('.raid-mini-info');
  const listBack = get('#lobby-raid-list-back');
  const listNext = get('#lobby-raid-list-next');
  const info = get('.raid-info');
  const infoButtons = [get('#lobby-raid-start'), get('#lobby-raid-give-up'), get('#lobby-raid-url')];
  const rankBack = get('#lobby-raid-rank-back');
  const rankNext = get('#lobby-raid-rank-next');
  const closeAtText = '剩餘[__CLOSE_TIME__]'; // RaidInfo._TRANS_AREA_CLOSE_AT
  const rankPages = PROFOUND_RANK_TOTAL / PROFOUND_RANK_PAGE;
  let rankPage = 0;
  let timeScale = 0;
  let timers = [];

  function setPhase(phase, message = '') {
    view.dataset.phase = phase;
    status.textContent = message;
    status.hidden = !message;
    const ready = phase === 'ready';
    chatOpen.disabled = !ready;
    for (const [button] of deckArrows) button.setAttribute('aria-disabled', String(!ready || selectingDeck || !canSwitchDeck()));
  }

  function canSwitchDeck() {
    const { deckChoices, selectedDeck } = session.initialData;
    return Boolean(raid && deckChoices?.some(({ index }) => index === selectedDeck?.index));
  }

  function paintDeck() {
    const { selectedDeck } = session.initialData;
    get('#lobby-raid-active-deck-name').textContent = selectedDeck ? `${selectedDeck.index}. ${selectedDeck.name}` : '';
    if (selectedDeck === deckShown) return;
    deckShown = selectedDeck;
    deckScope?.abort();
    deckScope = new AbortController();
    void paintDeckCards(selectedDeck, get('.raid-deck-cards'), session, AbortSignal.any([lifetime, deckScope.signal]));
  }

  function paintCount() {
    get('#lobby-raid-count').textContent = String(battleProfoundCount(raid?.readProfounds() ?? []));
  }

  // A Profound row joined with its ProfoundData; rows whose data the catalog lacks stay out of the scene.
  function profounds() {
    return (raid?.readProfounds() ?? []).flatMap(row => {
      const data = catalog.get(row.dataId);
      return data ? [{ ...row, data, rarity: data.rarity }] : [];
    });
  }

  const vortexMap = profound => (profound.data.questMapId !== art.map.randomMapId ? profound.data.questMapId : profound.mapId);
  const bossHp = profound => profoundBossHp(profound.data.bossMaxHp, profound.viewDamage);

  // ProfoundBaseImage: root frames 1/2 are the live vortex and its selected form, 3/4 the finished ones.
  function paintVortex(scene, profound) {
    const { node, kind } = scene;
    const skinSet = art.vortices[kind];
    const finished = isProfoundFinished(profound);
    const chosen = profound.profoundId === selectedId;
    scene.profound = profound;
    node.dataset.state = finished ? 'finished' : 'live';
    node.dataset.selected = String(chosen);
    place(node.querySelector('.raid-vortex-hit'), finished ? skinSet.finished.hit : skinSet.hit);
    node.querySelector('.raid-vortex-rare').replaceChildren(sprite(document, skinSet.rare[Math.min(10, Math.max(1, profound.rarity)) - 1]));
    node.querySelector('.raid-vortex-limit').hidden = !(scene.limitShown ||= isProfoundNearClosed(profound.closeAtTime, Date.now()));
    node.setAttribute('aria-label', `Lv${profound.data.level} ${profound.data.name}`);
  }

  function createVortex(profound) {
    const avatarId = session.initialData.avatar.id;
    // ProfoundScene.initImage: an MMO event vortex, the finder's own, or another avatar's.
    const kind = profound.data.type === eventProfoundType ? 'event' : profound.finderId === avatarId ? 'normal' : 'another';
    const skinSet = art.vortices[kind];
    const node = document.createElement('div');
    node.className = 'raid-vortex';
    node.dataset.kind = kind;
    node.dataset.profoundId = String(profound.profoundId);
    node.setAttribute('role', 'button');
    node.tabIndex = 0;
    const layer = (name, ...children) => {
      const part = document.createElement('span');
      part.className = name;
      part.append(...children);
      return part;
    };
    const swirl = frames => frames.map((frame, index) => {
      const image = sprite(document, frame);
      image.style.animationDuration = `${skinSet.swirlFrameMs * frames.length}ms`;
      image.style.animationDelay = `${skinSet.swirlFrameMs * index}ms`;
      return image;
    });
    const [shiftX, shiftY] = skinSet.selectedSwirlOffset;
    const chosenSwirl = layer('raid-vortex-swirl', ...swirl(skinSet.swirl));
    chosenSwirl.style.translate = `${shiftX}px ${shiftY}px`;
    node.append(
      layer('raid-vortex-live', sprite(document, skinSet.back), layer('raid-vortex-swirl', ...swirl(skinSet.swirl))),
      layer('raid-vortex-live-selected', sprite(document, skinSet.selectedBack), chosenSwirl),
      layer('raid-vortex-finished', sprite(document, skinSet.finished)),
      layer('raid-vortex-finished-selected', sprite(document, skinSet.finishedSelected)),
      layer('raid-vortex-rare'), layer('raid-vortex-limit', sprite(document, skinSet.timeLimit)), layer('raid-vortex-hit'));
    const scene = { node, kind, profound, limitShown: false };
    listen(node, 'click', event => { event.stopPropagation(); select(scene.profound); });
    listen(node, 'keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      select(scene.profound);
    });
    listen(node, 'pointerenter', () => showMiniInfo(scene));
    listen(node, 'pointerleave', hideMiniInfo);
    listen(node, 'focus', () => showMiniInfo(scene));
    listen(node, 'blur', hideMiniInfo);
    return scene;
  }

  // ProfoundListContainer.listInitialize: every cell is released, then each map region takes its vortices again.
  function layVortices() {
    for (const scene of vortices.values()) {
      positions.release(scene.profound.profoundId, scene.mapId);
      scene.node.remove();
    }
    const rows = profounds();
    for (let mapId = 0; mapId < art.map.regions.length; mapId += 1) {
      // Profound.getProfoundForMapId compares the data's own map, so a random-map vortex waits for its add event.
      for (const profound of rows.filter(row => row.data.questMapId === mapId)) {
        if (isProfoundVanished(profound)) continue;
        const scene = vortices.get(profound.profoundId) ?? createVortex(profound);
        vortices.set(profound.profoundId, scene);
        scene.mapId = vortexMap(profound);
        const point = positions.place(profound.profoundId, scene.mapId, profound.positionIndex);
        if (!point) continue;
        [scene.x, scene.y] = point;
        scene.node.style.left = `${point[0]}px`;
        scene.node.style.top = `${point[1]}px`;
        paintVortex(scene, profound);
        vortexLayer.append(scene.node);
      }
    }
  }

  // RaidMiniInfo sits 60 px left of and 15 px below the vortex origin.
  function showMiniInfo(scene) {
    hoveredId = scene.profound.profoundId;
    const [dx, dy] = art.miniInfo.offset;
    miniInfo.style.left = `${scene.x + dx}px`;
    miniInfo.style.top = `${scene.y + dy}px`;
    paintMiniInfo();
    miniInfo.hidden = false;
  }

  function paintMiniInfo() {
    const profound = vortices.get(hoveredId)?.profound;
    if (!profound) return;
    const hp = bossHp(profound);
    miniInfo.querySelector('.raid-mini-name').textContent = profound.data.bossName;
    miniInfo.querySelector('.raid-mini-hp').textContent = `${hp.now}/${hp.max}`;
    miniInfo.querySelector('.raid-mini-gauge').style.scale = `${gaugeScale(hp)} 1`;
  }

  function hideMiniInfo() {
    hoveredId = 0;
    miniInfo.hidden = true;
  }

  function paintTimes() {
    const now = Date.now();
    for (const [index, profound] of listed.entries()) {
      const row = list.children[index];
      row.querySelector('.raid-list-time').textContent = formatProfoundRest(profound.closeAtTime, now);
      row.querySelector('.raid-list-point').textContent = String(raid?.readRank(profound.profoundId)?.point ?? 0);
    }
    for (const scene of vortices.values()) {
      if (!scene.limitShown && isProfoundNearClosed(scene.profound.closeAtTime, now)) paintVortex(scene, scene.profound);
    }
  }

  function paintHp() {
    for (const [index, profound] of listed.entries()) {
      const row = list.children[index];
      const hp = bossHp(profound);
      row.querySelector('.raid-list-hp').textContent = `${hp.now}/${hp.max}`;
      row.querySelector('.raid-list-gauge').style.scale = `${gaugeScale(hp)} 1`;
    }
    paintMiniInfo();
  }

  // RaidList.setPageButton, with its original comparison kept: past the first page only "back" stays.
  function paintPageButtons() {
    const count = sortProfounds(profounds(), sortType, session.initialData.avatar.id, Date.now()).length;
    const more = count > listPageSize;
    listNext.hidden = !(more && (listPage <= 0 || count * listPageSize < (listPage + 1) * listPageSize));
    listBack.hidden = !(more && listPage > 0);
  }

  // RaidPanelListScene.pageUpdate: the selection is dropped, five listed vortices fill the rows and ask for their rank.
  function paintList({ keepSelection = false } = {}) {
    const sorted = sortProfounds(profounds(), sortType, session.initialData.avatar.id, Date.now());
    listed = sorted.filter(isProfoundListed).slice(listPage * listPageSize, (listPage + 1) * listPageSize);
    if (!keepSelection || !sorted.some(({ profoundId }) => profoundId === selectedId)) {
      if (selectedId) hideInfo();
      selectedId = 0;
      delete view.dataset.selected;
    }
    for (const [index, row] of Array.from(list.children).entries()) {
      const profound = listed[index];
      row.hidden = !profound;
      row.dataset.profoundId = profound ? String(profound.profoundId) : '';
      row.dataset.selected = String(Boolean(profound) && profound.profoundId === selectedId);
      if (!profound) continue;
      raid.requestRank(profound.inventoryId);
      row.querySelector('.raid-list-name').textContent = `Lv${profound.data.level} ${profound.data.name}`;
      row.querySelector('.raid-list-rare').textContent = String(profound.rarity);
      row.querySelector('.raid-list-ap').textContent = String(profound.data.level);
      row.querySelector('.raid-list-finder').textContent = profound.finderName.replace('_rename', '');
      row.querySelector('.raid-list-open').setAttribute('aria-label', `Lv${profound.data.level} ${profound.data.name}`);
    }
    paintTimes();
    paintHp();
    paintPageButtons();
    for (const scene of vortices.values()) paintVortex(scene, scene.profound);
  }

  // RaidView.selectProfoundHandler: the list row lights up and the chosen vortex shows its selected frame.
  function select(profound) {
    if (view.dataset.phase !== 'ready') return;
    selectedId = profound.profoundId;
    for (const row of list.children) row.dataset.selected = String(row.dataset.profoundId === String(selectedId));
    for (const scene of vortices.values()) paintVortex(scene, scene.profound);
    view.dataset.selected = 'true';
    showInfo();
  }

  const selected = () => (selectedId ? profounds().find(({ profoundId }) => profoundId === selectedId) : undefined);

  function buildInfo() {
    const { layers, buttons, info: spec } = art;
    info.style.top = `${spec.y}px`;
    get('.raid-info-art').append(sprite(document, layers.info));
    const limit = get('.raid-info-limit');
    place(limit, [spec.timeLimit.x, spec.timeLimit.y, spec.timeLimit.width, spec.timeLimit.height]);
    limit.append(sprite(document, { ...spec.timeLimit, x: 0, y: 0 }), document.createElement('span'));
    // "timelimit" multiplies its bar towards 0 while adding white, then ends on one black frame.
    limit.lastChild.animate(spec.blink.map(([multiply, add]) => ({
      backgroundColor: add ? '#fff' : '#000', opacity: String(1 - multiply / 256),
    })), { duration: spec.blink.length * 1000 / spec.frameRate, iterations: Infinity, easing: `steps(${spec.blink.length}, jump-none)` });
    for (const [selector, key] of Object.entries({
      '#lobby-raid-start': 'infoStart', '#lobby-raid-give-up': 'infoGive', '#lobby-raid-url': 'infoUrl',
      '#lobby-raid-rank-back': 'rankBack', '#lobby-raid-rank-next': 'rankNext',
    })) skin(get(selector), buttons[key]);
    for (const [name, key] of Object.entries({ name: 'name', boss: 'bossName', hp: 'bossHp', close: 'closeAt', items: 'items' })) {
      place(get(`.raid-info-${name}`), spec[key]);
    }
    place(get('.raid-info-caption'), spec.caption);
    place(get('.raid-info-hp-gauge'), spec.hpGauge);
    place(get('.raid-info-time-gauge'), spec.timeGauge);
    place(get('.raid-info-my-rank'), spec.ranking.myRank);
    place(get('.raid-info-my-point'), spec.ranking.myPoint);
    const { rows, rank, arrow, name, rowHeight, arrowArt } = spec.ranking;
    for (let index = 0; index < rows; index += 1) {
      const row = document.createElement('li');
      const top = rowHeight * index;
      const number = document.createElement('span');
      number.className = 'raid-rank-number';
      place(number, [rank[0], rank[1] + top, rank[2], rank[3]]);
      const mark = sprite(document, { ...arrowArt, x: arrow[0] + arrowArt.x, y: arrow[1] + top + arrowArt.y });
      mark.classList.add('raid-rank-arrow');
      const label = document.createElement('span');
      label.className = 'raid-info-label raid-rank-name';
      place(label, [name[0], name[1] + top, name[2], name[3]]);
      const point = document.createElement('span');
      point.className = 'raid-info-label raid-rank-point';
      place(point, [name[0], name[1] + top, name[2], name[3]]);
      row.append(number, mark, label, point);
      get('.raid-info-ranking').append(row);
    }
  }

  // ProfoundRankingList.updateMyRank: "--" and nothing until the rank and the point are above zero.
  function paintMyRank(clear = false) {
    const ranking = !clear && selectedId ? raid?.ranking(selectedId) : undefined;
    const rank = ranking?.myRank ?? 0;
    const point = ranking?.myPoint ?? 0;
    get('.raid-info-my-rank').textContent = rank > 0 ? String(rank) : '--';
    get('.raid-info-my-point').textContent = point > 0 ? String(point) : '';
  }

  // RaidInfo.setRankPage with RaidInfoImage.setPage and ProfoundRankingList.pageChange.
  function paintRankPage(clear = false) {
    const pages = clear ? 1 : rankPages;
    rankBack.hidden = pages === 1 || rankPage === 0;
    rankNext.hidden = pages === 1 || (rankPage !== 0 && rankPage + 1 === pages);
    if (!selectedId) return;
    const ranking = clear ? undefined : raid?.ranking(selectedId);
    const page = ranking?.getRanking(rankPage * PROFOUND_RANK_PAGE, PROFOUND_RANK_PAGE);
    for (const [index, row] of Array.from(get('.raid-info-ranking').children).entries()) {
      row.querySelector('.raid-rank-number').textContent = String((page ? rankPage * PROFOUND_RANK_PAGE : 0) + index + 1);
      row.querySelector('.raid-rank-arrow').hidden = !page;
      row.querySelector('.raid-rank-name').textContent = page ? page.names[index] : '------';
      row.querySelector('.raid-rank-point').textContent = `[${page ? page.points[index] : 0}]`;
    }
    paintMyRank(clear);
  }

  function paintInfoHp() {
    const profound = selected();
    if (!profound) return;
    const hp = bossHp(profound);
    get('.raid-info-hp').textContent = `${hp.now}/${hp.max}`;
    get('.raid-info-hp-gauge').style.scale = `${gaugeScale(hp)} 1`;
  }

  // RaidInfo.updateDuration: the rest time label and the blue time gauge, with the blink in its last quarter.
  function paintInfoTime() {
    const profound = selected();
    if (!profound) return;
    const now = Date.now();
    const rest = profound.closeAtTime === null ? 0 : Math.max(0, profound.closeAtTime - now);
    get('.raid-info-close').textContent = closeAtText.replace('__CLOSE_TIME__', formatRaidClock(rest));
    const close = profound.closeAtTime ?? 0;
    const max = Math.round(close - (profound.createdAtTime ?? 0));
    // TimeLimitGauge.timeLimitAlert reads the scale before this tick's tween moves it.
    get('.raid-info-limit').hidden = !(timeScale < art.info.alertScale && timeScale > 0);
    if (profound.closeAtTime === null) return;
    timeScale = Math.max(0, Math.round(close - now) / max);
    if (!Number.isFinite(timeScale)) timeScale = 0;
    get('.raid-info-time-gauge').style.scale = `${timeScale} 1`;
  }

  // RaidInfo.setProfoundInfo.
  function showInfo() {
    const profound = selected();
    if (!profound) return;
    const live = !isProfoundFinished(profound);
    for (const button of infoButtons) button.hidden = !live;
    get('.raid-info-name').textContent = profound.data.name;
    get('.raid-info-boss').textContent = profound.data.bossName;
    get('.raid-info-caption').textContent = profound.data.caption;
    get('.raid-info-items').textContent = profound.data.allItems.map(({ label }) => label ?? '').join('、');
    timeScale = 0;
    get('.raid-info-time-gauge').style.scale = '0 1';
    paintInfoHp();
    paintInfoTime();
    rankPage = 0;
    paintRankPage();
    info.hidden = false;
  }

  // RaidInfo.clearProfoundInfo.
  function hideInfo() {
    info.hidden = true;
    for (const button of infoButtons) button.hidden = true;
    get('.raid-info-limit').hidden = true;
    rankPage = 0;
    paintRankPage(true);
  }

  function turnRankPage(delta) {
    if (!selectedId || view.dataset.phase !== 'ready') return;
    rankPage = Math.min(rankPages - 1, Math.max(0, rankPage + delta));
    paintRankPage();
  }

  // RaidView.unSelectProfoundHandler, bound to a click on the map.
  function unselect() {
    if (!selectedId) return;
    hideInfo();
    selectedId = 0;
    for (const row of list.children) row.dataset.selected = 'false';
    for (const scene of vortices.values()) paintVortex(scene, scene.profound);
    paintPageButtons();
    paintCount();
    delete view.dataset.selected;
  }

  function buildList() {
    const { rows, rowY, rowHeight, labelHeight, columns, hpYOffset, gauge: [gaugeX, gaugeY] } = art.list;
    for (let index = 0; index < rows; index += 1) {
      const top = rowY + rowHeight * index;
      const row = document.createElement('li');
      row.hidden = true;
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'raid-list-open';
      place(open, [art.listRow.select.x, top, art.listRow.select.width, rowHeight]);
      const state = sprite(document, { ...art.listRow.state, y: top });
      const chosen = sprite(document, { ...art.listRow.select, y: top });
      chosen.classList.add('raid-list-select');
      const gauge = document.createElement('span');
      gauge.className = 'raid-list-gauge';
      place(gauge, [gaugeX, gaugeY + rowHeight * index, 144, 1]);
      row.append(state, chosen, gauge);
      for (const [name, [x, width]] of Object.entries(columns)) {
        const label = document.createElement('span');
        label.className = `raid-list-label raid-list-${name}`;
        place(label, [x, top + (name === 'hp' ? hpYOffset : 0), width, labelHeight]);
        row.append(label);
      }
      row.append(open);
      // RaidPanelListScene: a row answers the pointer only while nothing is selected.
      listen(open, 'click', () => {
        const profound = listed[index];
        if (profound && !selectedId) select(profound);
      });
      list.append(row);
    }
  }

  function changeSort(type) {
    if (view.dataset.phase !== 'ready') return;
    sortType = sortType === type ? PROFOUND_SORT.id : type;
    listPage = 0;
    paintList();
  }

  function turnPage(delta) {
    if (view.dataset.phase !== 'ready') return;
    const last = Math.trunc(sortProfounds(profounds(), sortType, session.initialData.avatar.id, Date.now()).length / listPageSize);
    listPage += delta;
    if (listPage > last) listPage = 0;
    if (listPage < 0) listPage = last;
    paintList();
  }

  async function refreshProfounds() {
    const missing = [...new Set(raid.readProfounds().map(({ dataId }) => dataId))].filter(id => !catalog.has(id));
    if (missing.length) {
      for (const data of await readProfoundDefinitions(missing, lifetime)) catalog.set(data.id, data);
    }
    if (lifetime.aborted || !raid) return;
    layVortices();
    paintList({ keepSelection: true });
    paintCount();
    // RaidView.updateProfoundStateHandler shows the changed vortex's detail again.
    if (selectedId && !info.hidden) showInfo();
  }

  // raid_base.swf plays "open" (frames 2-10) and "close" (11-20) at its own frame rate; RaidDeck tweens beside it.
  function showChatFrame({ plateX, deckX, open, closeX }) {
    chatWindow.style.setProperty('--raid-chat-x', `${plateX}px`);
    deckControls.style.translate = `${deckX}px 0`;
    chatOpen.hidden = !open;
    chatClose.hidden = closeX === null;
    if (closeX !== null) chatClose.style.left = `${closeX}px`;
  }

  function playChat(direction) {
    const frames = art.chat[direction];
    const opening = direction === 'open';
    window.clearTimeout(chatTimer);
    view.dataset.chat = opening ? 'open' : 'closed';
    chatOpen.setAttribute('aria-expanded', String(opening));
    if (reducedMotion.matches) {
      showChatFrame(frames.at(-1));
      (opening ? chatClose : chatOpen).focus({ preventScroll: true });
      return;
    }
    let index = 0;
    const step = () => {
      showChatFrame(frames[index]);
      index += 1;
      if (index < frames.length) chatTimer = window.setTimeout(step, 1000 / art.chat.frameRate);
      else if (view.contains(document.activeElement) || document.activeElement === document.body) {
        (opening ? chatClose : chatOpen).focus({ preventScroll: true });
      }
    };
    step();
  }

  async function switchDeck(button, delta) {
    if (view.dataset.phase !== 'ready' || selectingDeck || !canSwitchDeck()) return;
    selectingDeck = true;
    setPhase('ready');
    try {
      await raid.selectDeck(delta, { signal: lifetime });
    } catch {
      // The session closes the Raid services when a deck write cannot be confirmed; `closed` reports it.
    } finally {
      selectingDeck = false;
      if (!lifetime.aborted && view.dataset.phase === 'ready') setPhase('ready');
    }
  }

  async function leave() {
    if (leaving) return;
    leaving = true;
    await onBack?.();
  }

  async function load() {
    const entering = session.enterRaid({ signal: lifetime }).then(opened => ({ opened }), error => ({ error }));
    const response = await fetch(artwork + 'index.json', {
      redirect: 'error', signal: AbortSignal.any([lifetime, AbortSignal.timeout(5000)]),
    });
    if (!response.ok) throw new Error('Raid artwork unavailable');
    art = await response.json();
    if (lifetime.aborted) return;
    const { layers, buttons } = art;
    get('.raid-map').append(sprite(document, layers.map));
    get('.raid-list-art').append(sprite(document, layers.list));
    get('.raid-floor').append(sprite(document, layers.floor));
    get('.raid-count-art').append(sprite(document, layers.count));
    const [maskX, maskY, maskWidth, maskHeight] = art.chat.mask;
    const top = layers.chatPlate.y;
    place(get('.raid-chat-mask'), [maskX, top + maskY, maskWidth, maskHeight]);
    get('.raid-chat-blur').append(sprite(document, { ...layers.chatBlur, y: layers.chatBlur.y - top - maskY }));
    get('.raid-chat-plate').append(sprite(document, { ...layers.chatPlate, x: 0 }));
    get('.raid-deck-case').append(sprite(document, deckCase));
    get('.raid-deck-icon').append(sprite(document, layers.deckIcon));
    place(get('#lobby-raid-count'), art.count.label);
    for (const [selector, key] of Object.entries({
      '#lobby-raid-code': 'code', '#lobby-raid-deck-back': 'deckBack', '#lobby-raid-deck-next': 'deckNext',
      '#lobby-raid-chat-open': 'chatOpen', '#lobby-raid-chat-close': 'chatClose', '#lobby-raid-sort-time': 'sortTime',
      '#lobby-raid-sort-name': 'sortName', '#lobby-raid-sort-rare': 'sortRare', '#lobby-raid-list-back': 'listBack',
      '#lobby-raid-list-next': 'listNext',
    })) skin(get(selector), buttons[key]);
    const [originX, originY] = art.deck.origin;
    const [halfX, halfY] = art.deck.halfOrigin;
    view.style.setProperty('--raid-deck-x', `${originX}px`);
    view.style.setProperty('--raid-deck-y', `${originY}px`);
    view.style.setProperty('--raid-deck-half-x', `${halfX}px`);
    view.style.setProperty('--raid-deck-half-y', `${halfY}px`);
    view.style.setProperty('--raid-deck-name-x', `${art.deck.name[0]}px`);
    view.style.setProperty('--raid-deck-name-half-x', `${art.deck.halfName[0]}px`);
    view.style.setProperty('--raid-deck-name-y', `${art.deck.name[1]}px`);
    view.style.setProperty('--raid-deck-slide', `${art.deck.slideMs}ms`);
    get('.raid-mini-art').append(sprite(document, layers.miniInfo));
    place(miniInfo.querySelector('.raid-mini-name'), art.miniInfo.name);
    place(miniInfo.querySelector('.raid-mini-hp-label'), art.miniInfo.hp);
    place(miniInfo.querySelector('.raid-mini-hp'), art.miniInfo.hp);
    place(miniInfo.querySelector('.raid-mini-gauge'), art.miniInfo.gauge);
    positions = createVortexPositions(art.map);
    buildList();
    buildInfo();
    showChatFrame(art.chat.close.at(-1));
    const avatar = mountAvatarLayer(get('.avatar-layer'), { session, signal: lifetime, idPrefix: 'lobby-raid' });
    paintDeck();
    session.subscribeAvatar?.(paintDeck, { signal: lifetime });
    const [{ opened, error }] = await Promise.all([entering, avatar,
      ...Array.from(view.querySelectorAll('.raid-art'), image => image.decode().catch(() => {}))]);
    if (lifetime.aborted) return;
    if (error) {
      setPhase('error', '無法連線到襲擊伺服器。');
      return;
    }
    raid = opened;
    await refreshProfounds();
    if (lifetime.aborted) return;
    raid.subscribe(({ kind, profoundId }) => {
      if (kind === 'profound') void refreshProfounds().catch(() => {});
      else if (kind === 'rank') {
        paintTimes();
        // ProfoundRanking's update functions belong to the selected vortex only.
        if (profoundId === selectedId) paintMyRank();
      } else if (kind === 'ranking') {
        if (profoundId === selectedId) paintRankPage();
      } else if (kind === 'boss-hp') {
        paintHp();
        paintInfoHp();
      }
    }, { signal: lifetime });
    clock = window.setInterval(() => { paintTimes(); paintInfoTime(); }, 1000);
    timers = [
      // RaidInfo._RANKING_UPDATE_TIME: the shown page and own rank are read again every three minutes.
      window.setInterval(() => { if (selectedId) paintRankPage(); }, 180000),
      // RaidView._RANKING_CHECK_TIME: RaidInfo.updateRanking drops what was loaded and reads the page again.
      window.setInterval(() => {
        if (!selectedId || !raid) return;
        raid.ranking(selectedId).resetRanking();
        paintRankPage();
      }, 60000),
      // RaidView._BOSS_HP_CHECK_TIME.
      window.setInterval(() => { if (selectedId) raid?.requestBossHp(selectedId); }, 30000),
    ];
    setPhase('ready');
    void raid.closed.then(reason => {
      if (lifetime.aborted || reason === 'closed') return;
      raid = undefined;
      setPhase('error', '與襲擊伺服器的連線已中斷。');
    });
  }

  listen(back, 'click', () => { void leave(); });
  listen(chatOpen, 'click', () => { if (view.dataset.phase === 'ready' && view.dataset.chat === 'closed') playChat('open'); });
  listen(chatClose, 'click', () => { if (view.dataset.chat === 'open') playChat('close'); });
  for (const [button, delta] of deckArrows) listen(button, 'click', () => { void switchDeck(button, delta); });
  listen(get('#lobby-raid-sort-time'), 'click', () => changeSort(PROFOUND_SORT.time));
  listen(get('#lobby-raid-sort-name'), 'click', () => changeSort(PROFOUND_SORT.finder));
  listen(get('#lobby-raid-sort-rare'), 'click', () => changeSort(PROFOUND_SORT.rare));
  // RaidListImage wires the lower arrow (btn_next) to the next page and the upper one to the previous page.
  listen(listNext, 'click', () => turnPage(1));
  listen(listBack, 'click', () => turnPage(-1));
  listen(mapWorld, 'click', unselect);
  // RaidInfo hands rankNextButtonHandler to btn_back and rankBackButtonHandler to btn_next.
  listen(rankBack, 'click', () => turnRankPage(-1));
  listen(rankNext, 'click', () => turnRankPage(1));
  back.disabled = false;

  lifetime.addEventListener('abort', () => {
    window.clearTimeout(chatTimer);
    window.clearInterval(clock);
    for (const timer of timers) window.clearInterval(timer);
    void raid?.leave().catch(() => {});
  }, { once: true });

  return {
    ready: load().catch(() => {
      if (!lifetime.aborted) setPhase('error', '無法讀取襲擊畫面。');
    }),
    dispose() {
      controller.abort();
      view.remove();
    },
  };
}
