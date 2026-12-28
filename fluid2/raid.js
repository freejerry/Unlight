import { mountAvatarLayer } from './avatar-layer.js';
import { readCharacterNextGrowth } from './character-card-next.js';
import { renderCharacterCard } from './character-card.js';
import { ERROR_STRINGS } from './error-strings.js';
import { mountFlexComboBox } from './flex-combo.js';
import { mountFlexScrollBar } from './flex-scrollbar.js';
import {
  battleProfoundCount, createVortexPositions, formatProfoundRest, formatRaidClock, PROFOUND_RANK_PAGE, PROFOUND_RANK_TOTAL, isProfoundFinished, isProfoundListed, isProfoundNearClosed,
  isProfoundVanished, profoundBossHp, PROFOUND_SORT, raidCodeFromInput, sortProfounds, createProfoundLogs, formatProfoundMessage,
  PROFOUND_LOG, RAID_COMMENT_MAX, createProfoundNotices,
} from '/raid-data.js';
import { playBackClick } from './bgm.js';
import { BASE_FPS, followStageRate, onStageRateChange, stageFpsAt } from './stage-clock.js';
import { mountLobbyItem } from './lobby-item.js';
import { attachFlexComponentToolTips } from './flex-tooltip.js';
import { getPreferences } from './preferences.js';
import { mountRaidNotice } from './raid-notice.js';
import { stageRect } from './stage-zoom.js';
import { focusForKeyboard } from './input-focus.js';

const artwork = '/source-login/raid-art/';
// QuestDeck places the tray 100 px left of its clip origin and the three cards inside it.
const deckCase = { url: '/source-login/quest-art/quest-deck-case.png', x: -100, y: 0, width: 329, height: 156 };
const deckCard = { x: -72, y: 20, stepX: 89, width: 84, height: 120 };
const listPageSize = 5; // RaidList.LIST_MAX
const eventProfoundType = 3; // ProfoundData.PRF_TYPE_MMO_EVENT
const gaugeFloor = .005; // HPGauge._SCALE_MIM
const easeOutSine = 'cubic-bezier(.39, .575, .565, 1)';
const damageActiveMax = 10; // ProfoundDamageManager._ACT_MAX, and the ten label slots of a ProfoundScene
const damageNextMs = 500; // ProfoundDamageManager._NEXT_RAG
const damageShakeTicks = 15; // ProfoundDamageThread._COUNT_MAX
const logTypes = [['All', PROFOUND_LOG.all], ['Chat', PROFOUND_LOG.chat], ['Log', PROFOUND_LOG.profound]]; // LogTypeComboBox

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

export function mountRaid(host, { session, signal, onBack, onMatchWarning: onWarning, onRaidDuel, helpHash = '',
  onRaidHelpUpdate }) {
  const controller = new AbortController();
  const lifetime = AbortSignal.any([controller.signal, signal]);
  const document = host.ownerDocument;
  const window = document.defaultView;
  const view = document.createElement('section');
  view.id = 'lobby-raid';
  // RaidView#loading sets 24 × SPEED for a battle and nothing sets 24 again until the view closes.
  const scaleStage = fps => view.style.setProperty('--raid-stage-scale', String(BASE_FPS / fps));
  scaleStage(stageFpsAt());
  onStageRateChange(scaleStage, lifetime);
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
    <section class="raid-chat-area" aria-label="渦戰鬥紀錄及聊天頻道履歷。" data-type="0" inert>
      <button id="lobby-raid-chat-type" class="match-create-picker" type="button" role="combobox" aria-expanded="false" aria-controls="lobby-raid-chat-types"><span></span></button>
      <div id="lobby-raid-chat-types" class="match-create-options" role="listbox" aria-label="紀錄種類" hidden></div>
      ${logTypes.map(([name], index) => `<div class="raid-chat-box" data-type="${index}">
        <div class="raid-chat-scroll" aria-hidden="true" hidden></div>
        <div class="raid-chat-log" role="log" aria-label="${name}" tabindex="0"></div>
        <input class="raid-chat-input" type="text" maxlength="${RAID_COMMENT_MAX}" autocomplete="off" aria-label="輸入留言" disabled>
      </div>`).join('')}
    </section>
    <div class="raid-count-art" aria-hidden="true"></div>
    <p id="lobby-raid-count" aria-label="戰鬥中的渦">0</p>
    <button id="lobby-raid-code" type="button" aria-label="輸入Raid代碼" disabled></button>
    <div class="avatar-layer"></div>
    <section class="raid-deck" aria-label="在渦戰鬥所使用的牌組">
      <div class="raid-deck-clip">
        <div class="raid-deck-case" aria-hidden="true"></div>
        <!-- DeckCase's tab_chara/tab_equip/tab_event stay live SimpleButtons without listeners: hover only. -->
        <button class="raid-deck-tab" type="button" tabindex="-1" aria-hidden="true" data-tab="character"><img src="/source-login/lobby-deck-art/case-character-over.png" width="24" height="47" alt=""></button>
        <button class="raid-deck-tab" type="button" tabindex="-1" aria-hidden="true" data-tab="weapon"><img src="/source-login/lobby-deck-art/case-weapon-over.png" width="24" height="45" alt=""></button>
        <button class="raid-deck-tab" type="button" tabindex="-1" aria-hidden="true" data-tab="event"><img src="/source-login/lobby-deck-art/case-event-over.png" width="24" height="47" alt=""></button>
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
    <img class="raid-item-art" src="/fluid2/hd/lobby-art/hover/item-up.png" width="48" height="32" alt="">
    <img class="raid-item-art raid-item-over" src="/fluid2/hd/lobby-art/hover/item-over.png" width="48" height="32" alt="">
    <button id="lobby-raid-item-open" class="source-item-open" type="button" aria-label="道具" disabled></button>
    <button id="lobby-raid-back" type="button" aria-label="返回大廳" hidden disabled></button>
    <div class="raid-mini-info" aria-hidden="true" hidden>
      <div class="raid-mini-art"></div>
      <span class="raid-mini-name"></span>
      <span class="raid-mini-hp-label">HP</span>
      <span class="raid-mini-hp"></span>
      <span class="raid-mini-gauge"></span>
    </div>
    <div class="raid-front">
      <section id="lobby-raid-code-panel" class="raid-flex-panel" role="dialog" aria-labelledby="lobby-raid-code-title" hidden>
        <h2 id="lobby-raid-code-title" class="raid-panel-title">輸入</h2>
        <p class="raid-panel-label" data-box="left:13px;top:40px;width:228px;height:50px">請輸入渦的代碼</p>
        <input id="lobby-raid-code-input" type="text" maxlength="120" autocomplete="off" spellcheck="false" aria-label="渦的代碼">
        <button id="lobby-raid-code-confirm" class="raid-flex-button" type="button" data-box="left:50px;top:100px;width:60px">輸入</button>
        <button id="lobby-raid-code-cancel" class="raid-flex-button" type="button" data-box="left:120px;top:100px;width:80px">取消</button>
      </section>
      <section id="lobby-raid-give-up-panel" class="raid-flex-panel" role="alertdialog" aria-labelledby="lobby-raid-give-up-title" hidden>
        <h2 id="lobby-raid-give-up-title" class="raid-panel-title">確認</h2>
        <p class="raid-panel-label" data-box="left:13px;top:60px;width:228px;height:50px">確定要放棄這個渦嗎？</p>
        <button id="lobby-raid-give-up-yes" class="raid-flex-button" type="button" lang="en" data-box="left:40px;top:100px;width:60px">Yes</button>
        <button id="lobby-raid-give-up-no" class="raid-flex-button" type="button" lang="en" data-box="left:150px;top:100px;width:60px">No</button>
      </section>
      <section id="lobby-raid-help-panel" class="raid-flex-panel" role="alertdialog" aria-labelledby="lobby-raid-help-title" hidden>
        <h2 id="lobby-raid-help-title" class="raid-panel-title">確認</h2>
        <p class="raid-panel-text" data-box="left:13px;top:50px;width:228px;height:50px">要向上線中的其他玩家發出求救信號嗎?</p>
        <button id="lobby-raid-help-yes" class="raid-flex-button" type="button" lang="en" data-box="left:40px;top:100px;width:60px">Yes</button>
        <button id="lobby-raid-help-no" class="raid-flex-button" type="button" lang="en" data-box="left:150px;top:100px;width:60px">No</button>
      </section>
      <section id="lobby-raid-start-panel" role="dialog" aria-label="戰鬥開始" hidden>
        <div class="raid-start-art" aria-hidden="true"></div>
        <button id="lobby-raid-start-turn" class="match-create-picker" type="button" role="combobox" aria-expanded="false" aria-controls="lobby-raid-start-turns"><span></span></button>
        <div id="lobby-raid-start-turns" class="match-create-options" role="listbox" aria-label="參加戰鬥的回合數" hidden></div>
        <p id="lobby-raid-start-ap" aria-label="每回合消耗的AP"></p>
        <p id="lobby-raid-start-use-ap" aria-label="消耗的AP"></p>
        <button id="lobby-raid-start-ok" type="button" aria-label="OK"></button>
        <button id="lobby-raid-start-close" type="button" aria-label="關閉"></button>
      </section>
      <section id="lobby-raid-copy-panel" class="raid-flex-panel" role="dialog" aria-labelledby="lobby-raid-copy-title" data-owner="false" hidden>
        <h2 id="lobby-raid-copy-title" class="raid-panel-title">RAID代碼</h2>
        <button id="lobby-raid-copy-close" type="button" aria-label="關閉"></button>
        <p class="raid-panel-text raid-panel-dim" data-box="left:13px;top:40px;width:228px;height:50px">讓大家知道這個RAID代碼，同心協力與渦的BOSS戰鬥吧！</p>
        <p id="lobby-raid-copy-hash" class="raid-panel-text" data-box="left:13px;top:85px;width:228px;height:30px;text-align:center"></p>
        <div class="raid-copy-owner">
          <p class="raid-panel-text raid-panel-dim" data-box="left:13px;top:115px;width:228px;height:50px">傳送求救信號給可以參加的玩家</p>
          <button id="lobby-raid-copy-help" class="raid-flex-button" type="button" data-box="left:95px;top:145px;width:60px">送出</button>
          <p id="lobby-raid-copy-type-label" class="raid-panel-text raid-panel-dim" data-box="left:13px;top:175px;width:228px;height:30px;text-align:center">變更複製權限</p>
          <button id="lobby-raid-copy-type" class="match-create-picker" type="button" role="combobox" aria-expanded="false" aria-controls="lobby-raid-copy-types" data-box="left:55px;top:200px;width:140px;height:25px"><span></span></button>
          <div id="lobby-raid-copy-types" class="match-create-options" role="listbox" aria-labelledby="lobby-raid-copy-type-label" hidden></div>
          <p id="lobby-raid-copy-reward-label" class="raid-panel-text raid-panel-dim" data-box="left:13px;top:240px;width:228px;height:30px;text-align:center">變更擊破報酬的設定ON/OFF</p>
          <button id="lobby-raid-copy-reward" class="match-create-picker" type="button" role="combobox" aria-expanded="false" aria-controls="lobby-raid-copy-rewards" lang="en" data-box="left:55px;top:265px;width:140px;height:25px"><span></span></button>
          <div id="lobby-raid-copy-rewards" class="match-create-options" role="listbox" aria-labelledby="lobby-raid-copy-reward-label" lang="en" hidden></div>
          <button id="lobby-raid-copy-change" class="raid-flex-button" type="button" data-box="left:95px;top:320px;width:60px">變更</button>
        </div>
      </section>
    </div>
    <p class="raid-status" role="status" hidden></p>`;
  host.append(view);
  // The page's style policy drops style attributes in markup, so the Flex boxes are applied through CSSOM.
  for (const boxed of view.querySelectorAll('[data-box]')) {
    boxed.style.cssText = boxed.dataset.box;
    delete boxed.dataset.box;
  }

  const get = selector => view.querySelector(selector);
  const back = get('#lobby-raid-back');
  const status = get('.raid-status');
  const chatOpen = get('#lobby-raid-chat-open');
  const chatClose = get('#lobby-raid-chat-close');
  const chatWindow = get('.raid-chat-window');
  const chatArea = get('.raid-chat-area');
  const chatBoxes = [...view.querySelectorAll('.raid-chat-box')];
  // The fixed 363 × 130 TCN TextArea shows nine 14 px lines with a bottom gutter.
  const chatScrolls = chatBoxes.map(box => mountFlexScrollBar(box.querySelector('.raid-chat-scroll'), box.querySelector('.raid-chat-log'), {
    line: 14, arrowHeight: 16, minimumThumb: 16, pageRows: 9, signal: lifetime,
  }));
  const chatInputs = chatBoxes.map(box => box.querySelector('.raid-chat-input'));
  // RaidLogTextArea.update: each text area shows its log of the chosen vortex and scrolls to the newest line.
  const commentListeners = new Set();
  // FriendLink.getBlockNameList: the names of the block links read so far in this session, without the own name.
  const blockNames = new Set();
  async function loadBlockNames() {
    const ids = raid.readChatBlockAvatarIds();
    const names = await Promise.allSettled(ids.map(id => raid.readChatBlockName(id, { signal: lifetime })));
    for (const { status, value } of names) {
      if (status === 'fulfilled' && value !== session.initialData.avatar.name) blockNames.add(value);
    }
  }
  const logs = createProfoundLogs({
    session,
    isBlocked: name => blockNames.has(name),
    onUpdate: () => paintLogs(),
    onComment(profoundId, text) { if (profoundId === logs.selected) for (const listener of commentListeners) listener(text); },
  });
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
  let chatStockTimer;
  let chatType;
  let leaving = false;
  let positions;
  let sortType = PROFOUND_SORT.id;
  let listPage = 0;
  let listed = [];
  // RaidInfo._selectPrf, RaidPanelListScene._selectPrfId and the vortex whose button shows its selected frame.
  let selectedId = 0;
  let listSelectedId = 0;
  let imageSelectedId = 0;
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
  const front = get('.raid-front');
  let duelWait = false;
  const codeButton = get('#lobby-raid-code');
  const codePanel = get('#lobby-raid-code-panel');
  const codeInput = get('#lobby-raid-code-input');
  const giveUpPanel = get('#lobby-raid-give-up-panel');
  const helpPanel = get('#lobby-raid-help-panel');
  const startPanel = get('#lobby-raid-start-panel');
  const copyPanel = get('#lobby-raid-copy-panel');
  const copyTypes = ['無限制', '只限發現者', '只限發現者與好友']; // SelectCopyTypeComboBox, Profound.PRF_CODE_COPY_TYPE_* 0-2
  let modal = null;
  let modalReturn = null;
  // RaidDataCtrl._updatePrfIdList, ProfoundNotice and RaidView._prfNoticeType (none, a shown notice, the reload after it).
  const notices = createProfoundNotices();
  let noticeIds = [];
  let noticeType = 'none';
  let noticePanel;
  const closeWatch = new Map();
  let startProfoundId = 0;
  let startTurn;
  let copyType;
  let copyReward;

  function setPhase(phase, message = '') {
    view.dataset.phase = phase;
    status.textContent = message;
    status.hidden = !message;
    const ready = phase === 'ready';
    chatOpen.disabled = !ready;
    codeButton.disabled = !ready;
    if (!ready) closePanel();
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
    const chosen = profound.profoundId === imageSelectedId;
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
      // The swirl's frames step on the stage clock: 24 fps until the first Raid battle, 24 × SPEED after it.
      image.style.animationDuration = `calc(var(--raid-stage-scale, 1) * ${skinSet.swirlFrameMs * frames.length}ms)`;
      image.style.animationDelay = `calc(var(--raid-stage-scale, 1) * ${skinSet.swirlFrameMs * index}ms)`;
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
    const scene = { node, kind, profound, limitShown: false, hits: { queue: [], active: 0, nextAt: 0, timer: 0, labels: Array(damageActiveMax).fill(false) } };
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

  // ProfoundListContainer.setListProfoundScene: a vortex takes a cell of its map region; a new one fades in over 1 s.
  function addVortex(profound, fresh = false) {
    if (isProfoundVanished(profound)) return;
    const scene = vortices.get(profound.profoundId) ?? createVortex(profound);
    vortices.set(profound.profoundId, scene);
    scene.mapId = vortexMap(profound);
    const point = positions.place(profound.profoundId, scene.mapId, profound.positionIndex);
    if (!point) return;
    [scene.x, scene.y] = point;
    scene.node.style.left = `${point[0]}px`;
    scene.node.style.top = `${point[1]}px`;
    paintVortex(scene, profound);
    vortexLayer.append(scene.node);
    if (fresh && !reducedMotion.matches) {
      scene.node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1000, easing: 'cubic-bezier(.39, .575, .565, 1)' });
    }
  }

  // ProfoundListContainer.vanishProfound: the image is hidden and its cell freed.
  function removeVortex(profoundId) {
    const scene = vortices.get(profoundId);
    if (!scene) return;
    positions.release(profoundId, scene.mapId);
    scene.gone = true;
    window.clearTimeout(scene.hits.timer);
    for (const label of vortexLayer.querySelectorAll(`.raid-vortex-damage[data-profound-id="${profoundId}"]`)) label.remove();
    scene.node.remove();
    vortices.delete(profoundId);
  }

  // ProfoundListContainer.listInitialize: every cell is released, then each map region takes its vortices again.
  function layVortices() {
    for (const profoundId of [...vortices.keys()]) removeVortex(profoundId);
    const rows = profounds();
    for (let mapId = 0; mapId < art.map.regions.length; mapId += 1) {
      // Profound.getProfoundForMapId compares the data's own map, so a random-map vortex waits for its add event.
      for (const profound of rows.filter(row => row.data.questMapId === mapId)) addVortex(profound);
    }
  }

  // ProfoundListContainer.damage: a row for a vortex without a scene is dropped, and its HP is never shown changed.
  function queueBossHit(hit) {
    const scene = vortices.get(hit.profoundId);
    if (!scene) return;
    scene.hits.queue.push(hit);
    pumpBossHits(scene);
  }

  // ProfoundDamageManager: a row starts while fewer than ten are active and half a second after the last start.
  function pumpBossHits(scene) {
    const { hits } = scene;
    window.clearTimeout(hits.timer);
    if (scene.gone || lifetime.aborted || hits.queue.length === 0 || hits.active >= damageActiveMax) return;
    const now = performance.now();
    if (now < hits.nextAt) {
      hits.timer = window.setTimeout(() => pumpBossHits(scene), hits.nextAt - now);
      return;
    }
    hits.active += 1;
    hits.nextAt = now + damageNextMs;
    void playBossHit(scene, hits.queue.shift()).then(() => {
      hits.active -= 1;
      pumpBossHits(scene);
    });
    pumpBossHits(scene);
  }

  // ProfoundDamageThread: state, log line and shown HP change as the row starts; the number rises for 0.7 s and a
  // damage row shakes the vortex image for fifteen frames.
  async function playBossHit(scene, hit) {
    const { hits, node } = scene;
    raid?.showBossHit(hit);
    const { profoundId, line } = formatProfoundMessage(hit.text);
    if (line !== null) logs.addLog(profoundId, line);
    const pause = ms => new Promise(resolve => { window.setTimeout(resolve, ms); });
    const slot = hits.labels.indexOf(false);
    let label;
    if (slot >= 0) {
      hits.labels[slot] = true;
      label = document.createElement('span');
      label.className = 'raid-vortex-damage';
      label.dataset.profoundId = String(hit.profoundId);
      label.setAttribute('aria-hidden', 'true');
      label.textContent = String(hit.damage);
      label.style.left = `${scene.x - (Math.floor(Math.random() * 10) + 1)}px`;
      label.style.top = `${scene.y - 5}px`;
      node.after(label);
      // Flex Label.truncateToFit: while the text and its 5 px padding pass the 20 px box, a character goes and
      // "..." follows what is left, down to one character.
      let shown = label.textContent;
      const tooWide = () => stageRect(label.firstChild).width + 5 > 20;
      const measure = document.createElement('span');
      measure.textContent = shown;
      label.replaceChildren(measure);
      while (shown.length > 1 && tooWide()) {
        shown = shown.slice(0, -1);
        measure.textContent = `${shown}...`;
      }
      if (!reducedMotion.matches) {
        label.animate([{ translate: '0 0' }, { translate: '0 -10px' }], { duration: 700, easing: easeOutSine, fill: 'forwards' });
      }
    }
    const rise = pause(700).then(() => {
      label?.remove();
      if (slot >= 0) hits.labels[slot] = false;
    });
    if (!hit.repair && !reducedMotion.matches) {
      for (let tick = 0; tick < damageShakeTicks && !scene.gone; tick += 1) {
        const roll = (Math.floor(Math.random() * 3) + 1) * (Math.random() < .5 ? -1 : 1);
        const pitch = (Math.floor(Math.random() * 3) + 1) * (Math.random() < .5 ? -1 : 1);
        node.style.translate = tick % 2 === 0 ? `${roll}px ${pitch}px` : '';
        await pause(1000 / stageFpsAt()); // ProfoundDamageThread counts stage frames
      }
      node.style.translate = '';
    }
    await rise;
  }

  function paintLogs() {
    for (const [index, box] of chatBoxes.entries()) {
      const area = box.querySelector('.raid-chat-log');
      area.replaceChildren(...logs.lines(logTypes[index][1]).map(({ text, comment }) => {
        const line = document.createElement('p');
        line.textContent = text;
        line.dataset.comment = String(comment);
        return line;
      }));
      chatScrolls[index]();
      area.scrollTop = area.scrollHeight;
    }
  }

  function scheduleChatStock() {
    chatStockTimer = window.setTimeout(() => {
      logs.popStock();
      scheduleChatStock();
    }, logs.stockDelay());
  }

  // ProfoundLogs.prfId with RaidChatArea.inputFlag: the logs follow the vortex and ask for its comments.
  function showLogs(profoundId) {
    logs.select(profoundId);
    raid?.requestComment(profoundId, logs.lastId());
    for (const input of chatInputs) input.disabled = profoundId === 0;
  }

  // RaidCommentInput.enterChannelHandler: Enter sends a filled line through ProfoundLogs.speakComment and clears it.
  function speak(input) {
    if (input.value === '') return;
    if (logs.selected !== 0) raid?.setComment(logs.selected, input.value, logs.lastId());
    input.value = '';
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
  function paintList() {
    const sorted = sortProfounds(profounds(), sortType, session.initialData.avatar.id, Date.now());
    listed = sorted.filter(isProfoundListed).slice(listPage * listPageSize, (listPage + 1) * listPageSize);
    // RaidPanelListScene.pageUpdate starts with resetSelect.
    listSelectedId = 0;
    delete view.dataset.selected;
    for (const [index, row] of Array.from(list.children).entries()) {
      const profound = listed[index];
      row.hidden = !profound;
      row.dataset.profoundId = profound ? String(profound.profoundId) : '';
      row.dataset.selected = 'false';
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
    imageSelectedId = selectedId;
    selectListRow(selectedId);
    for (const scene of vortices.values()) paintVortex(scene, scene.profound);
    showInfo();
    showLogs(selectedId);
  }

  // RaidPanelListScene.setSelPrf: only a row on the shown page takes the selection.
  function selectListRow(profoundId) {
    for (const row of list.children) {
      const chosen = !row.hidden && row.dataset.profoundId === String(profoundId);
      row.dataset.selected = String(chosen);
      if (chosen) listSelectedId = profoundId;
    }
    if (listSelectedId) view.dataset.selected = 'true';
  }

  const selected = () => (selectedId ? profounds().find(({ profoundId }) => profoundId === selectedId) : undefined);

  function buildInfo() {
    const { layers, buttons, info: spec } = art;
    info.style.top = `${spec.y}px`;
    get('.raid-info-art').append(sprite(document, layers.info));
    const limit = get('.raid-info-limit');
    place(limit, [spec.timeLimit.x, spec.timeLimit.y, spec.timeLimit.width, spec.timeLimit.height]);
    limit.append(sprite(document, { ...spec.timeLimit, x: 0, y: 0 }), document.createElement('span'));
    // "timelimit" blinks the bar white and restores its original color in the last frame.
    limit.lastChild.animate(spec.blink.map(([multiply, add]) => ({
      backgroundColor: add ? '#fff' : '#000', opacity: String(1 - multiply / 256),
    })), { duration: spec.blink.length * 1000 / spec.frameRate, iterations: Infinity, easing: `steps(${spec.blink.length}, jump-none)` });
    followStageRate(limit.lastChild.getAnimations().at(-1), spec.frameRate);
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

  // RaidInfo.buttonVisibleCheck: start, give up and code stay only while the selected vortex is not finished.
  function paintInfoButtons() {
    const profound = selected();
    for (const button of infoButtons) button.hidden = !profound || isProfoundFinished(profound);
  }

  // RaidInfo.setProfoundInfo.
  function showInfo() {
    const profound = selected();
    if (!profound) return;
    paintInfoButtons();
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
    if (selectedId) {
      showLogs(0);
      hideInfo();
      selectedId = 0;
      listSelectedId = 0;
      for (const row of list.children) row.dataset.selected = 'false';
      delete view.dataset.selected;
      paintPageButtons();
      paintCount();
    }
    // ProfoundListContainer.resetImageButton(): every vortex shows its button again.
    imageSelectedId = 0;
    for (const scene of vortices.values()) paintVortex(scene, scene.profound);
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
        if (profound && !listSelectedId) select(profound);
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

  async function readCatalog() {
    const missing = [...new Set(raid.readProfounds().map(({ dataId }) => dataId))].filter(id => !catalog.has(id));
    if (missing.length) {
      for (const data of await readProfoundDefinitions(missing, lifetime)) catalog.set(data.id, data);
    }
  }

  async function refreshProfounds() {
    await readCatalog();
    if (lifetime.aborted || !raid) return;
    layVortices();
    paintList();
    paintCount();
    watchCloseTimes();
  }

  // RaidView's handlers for the four ProfoundEvents RaiddataServer.scResendProfoundInventory raises.
  async function changeProfound(profoundId, change) {
    await readCatalog();
    if (lifetime.aborted || !raid) return;
    const profound = profounds().find(row => row.profoundId === profoundId);
    if (!profound) return;
    watchCloseTimes();
    const scene = vortices.get(profoundId);
    if (scene) scene.profound = profound;
    if (change === 'add' && profound.hash === entryHash) {
      entryHash = '';
      addVortex(profound);
      paintList();
      paintCount();
      showHashProfound(profound);
    } else if (change === 'add') {
      imageSelectedId = 0;
      for (const other of vortices.values()) paintVortex(other, other.profound);
      addVortex(profound, true);
      selectedId = profoundId;
      showInfo();
      paintList();
      selectListRow(profoundId);
      paintCount();
      showLogs(profoundId);
    } else if (change === 'update') {
      if (scene) paintVortex(scene, profound);
      selectedId = profoundId;
      showInfo();
      paintCount();
    } else if (change === 'finish') {
      if (scene) paintVortex(scene, profound);
      paintInfoButtons();
      paintCount();
    } else if (change === 'vanish') {
      if (selectedId === profoundId) {
        showLogs(0);
        hideInfo();
        selectedId = 0;
      }
      for (const input of chatInputs) input.value = '';
      if (hoveredId === profoundId) hideMiniInfo();
      if (modal === startPanel && startProfoundId === profoundId) closePanel();
      removeVortex(profoundId);
      paintList();
      paintCount();
      imageSelectedId = 0;
      for (const other of vortices.values()) paintVortex(other, other.profound);
      raid.requestNotice();
      raid.checkReward();
    } else {
      // An unchanged state still replaces the row: Profound.addProfound resets the shown damage to the sent one.
      if (scene) paintVortex(scene, profound);
      paintTimes();
      paintHp();
      paintInfoHp();
    }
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
    // RaidChatArea.openWindow / closeWindow: the boxes and the type box slide between x -400 and their place.
    chatArea.inert = !opening;
    if (!opening) chatType?.close();
    if (reducedMotion.matches) {
      showChatFrame(frames.at(-1));
      focusForKeyboard(opening ? chatClose : chatOpen);
      return;
    }
    let index = 0;
    const step = () => {
      showChatFrame(frames[index]);
      index += 1;
      if (index < frames.length) chatTimer = window.setTimeout(step, 1000 / stageFpsAt());
      else if (view.contains(document.activeElement) || document.activeElement === document.body) {
        focusForKeyboard(opening ? chatClose : chatOpen);
      }
    };
    step();
  }

  // RaidView.setMouseEnabled(false): the scene under an open panel takes no pointer or key.
  function openPanel(panel, focus) {
    if (modal || view.dataset.phase !== 'ready') return false;
    modal = panel;
    modalReturn = document.activeElement;
    applyInert();
    panel.hidden = false;
    focusForKeyboard(focus ?? panel.querySelector('button'));
    return true;
  }

  function closePanel() {
    if (!modal) return;
    for (const picker of [startTurn, copyType, copyReward]) picker?.close();
    modal.hidden = true;
    modal = null;
    applyInert();
    if (modalReturn?.isConnected && !modalReturn.hidden) focusForKeyboard(modalReturn);
    modalReturn = null;
  }

  function setDuelWait(waiting) {
    duelWait = waiting;
    applyInert();
  }

  // The scene takes no pointer or key while it waits for a duel, under an open panel, and from a Profound notice
  // until the vortices it named are read again (Unlight.INS.topContainer, then RaidView.setMouseEnabled).
  // RaidView.setMouseEnabled also switches RaidHelpView; loading a boss duel switches it off until the return.
  let helpUpdate;
  function paintHelpUpdate() {
    const flag = !duelWait && noticeType === 'none' && modal === null;
    if (flag === helpUpdate) return;
    helpUpdate = flag;
    onRaidHelpUpdate?.(flag);
  }

  // RaidView.helpAcceptHandler to checkHash and show3: the vortex is asked for by its hash, and one already held is
  // selected at once.
  function acceptHelp(hash, entering = false) {
    if (!raid || typeof hash !== 'string' || hash === '') return;
    raid.getProfound(hash);
    const held = profounds().find(profound => profound.hash === hash);
    if (held) showHashProfound(held);
    // From the Lobby the vortex is already in the list RaidView loads, so show3 finds it there.
    else if (entering) entryHash = hash;
  }

  // RaidView.show3: the detail panel, the logs and the selected image, without the list row.
  let entryHash = '';
  function showHashProfound(profound) {
    selectedId = profound.profoundId;
    imageSelectedId = selectedId;
    for (const scene of vortices.values()) paintVortex(scene, scene.profound);
    showInfo();
    showLogs(selectedId);
  }

  function applyInert() {
    const notice = noticePanel?.root;
    for (const child of view.children) {
      if (child === status) continue;
      child.inert = duelWait || (child !== notice && (noticeType !== 'none' || (modal !== null && child !== front)));
    }
    paintHelpUpdate();
  }

  // RaidDataCtrl.addNotice: every sc_add_notice body is read once, then RaidView.noticeUpdateHandler runs.
  function readNotices() {
    const bodies = raid?.takeNotices() ?? [];
    for (const body of bodies) {
      const { updateIds, rankingRequests } = notices.add(body);
      noticeIds.push(...updateIds);
      for (const profoundId of rankingRequests) raid.requestResultRanking(profoundId);
    }
    if (bodies.length > 0 && !duelWait) noticeUpdateCheck();
  }

  // RaidView.noticeUpdateCheck: ProfoundNoticePanel.checkInfo shows the first notice, again if it already shows.
  function noticeUpdateCheck() {
    const first = notices.next();
    if (!first || !noticePanel || noticeType === 'reload') return;
    noticeType = 'profound';
    applyInert();
    void noticePanel.show(first);
  }

  // ProfoundNoticePanel.pushNextHandler: the next notice, or the panel leaves, the Lobby clears what was read and
  // RaidView.showPrfNoticeWait reads the named vortices again before the scene takes the mouse back.
  function nextNotice(shown) {
    const following = notices.next(shown.id);
    if (following) {
      void noticePanel.show(following);
      return;
    }
    noticePanel.hide();
    const count = notices.takeCount();
    if (count > 0) raid?.clearProfoundNotices(count);
    noticeType = 'reload';
    applyInert();
    raid?.updateInventory(noticeIds);
    noticeIds = [];
  }

  // RaidView.retryGetProfoundDataWaiting, once sc_resend_profound_inventory_finish has come.
  function finishNoticeReload() {
    if (noticeType !== 'reload') return;
    noticeType = 'none';
    applyInert();
    void refreshProfounds();
    // A notice read while the vortices were asked for shows now.
    noticeUpdateCheck();
  }

  // Profound.closeAtTime and updateCloseAtWaitThread: a new close time waits 4.5 s past it, then asks whether the
  // vortex has gone.
  function watchCloseTimes() {
    for (const row of raid?.readProfounds() ?? []) {
      const watch = closeWatch.get(row.profoundId) ?? { text: '', timer: undefined };
      closeWatch.set(row.profoundId, watch);
      if (row.closeAt === watch.text) continue;
      watch.text = row.closeAt;
      if (row.closeAt === '' || row.closeAtTime === null) continue;
      window.clearTimeout(watch.timer);
      const { profoundId, closeAtTime } = row;
      const check = () => {
        if (lifetime.aborted) return;
        const rest = closeAtTime - Date.now();
        if (rest > 0) watch.timer = window.setTimeout(check, Math.min(rest + 4500, 2 ** 31 - 1));
        else raid?.checkVanish(profoundId);
      };
      check();
    }
  }

  // RaidView.infoUpdate: the notices, the selected boss's HP and the ranking are read again.
  function infoUpdate() {
    raid?.requestNotice();
    if (selectedId) {
      raid?.requestBossHp(selectedId);
      paintRankPage();
      paintMyRank();
    }
    // A notice that came during the duel shows as soon as the scene is back.
    noticeUpdateCheck();
  }

  // RaidServer.scDetermineSession starts RaidCtrl.battle 1.1 s later; RaidView.loading then burns the scene away.
  const scoreListeners = new Set();
  const limitListeners = new Set();
  const rageListeners = new Set();
  async function openDuel(duel) {
    await new Promise(resolve => { window.setTimeout(resolve, 1100); });
    if (lifetime.aborted || !onRaidDuel) return;
    try {
      await onRaidDuel(duel, {
        raidView: view, sourceAvatar: get('.avatar-portrait'),
        // RaidView#battle: the chosen turn count, the selected vortex's rest time and the duel's score.
        raidHud: {
          turns: duel.turns, closeAtTime: selected()?.closeAtTime ?? null, formatRest: formatRaidClock,
          readScore: () => duel.score,
          subscribeScore(listener, scope) {
            scoreListeners.add(listener);
            scope.addEventListener('abort', () => scoreListeners.delete(listener), { once: true });
          },
          // RaidDuelChatArea: the duel's Chat log is the selected vortex's comment log, and its input speaks there.
          chat: {
            lines: () => logs.lines(PROFOUND_LOG.chat).map(({ text }) => text),
            subscribe(listener, scope) {
              commentListeners.add(listener);
              scope.addEventListener('abort', () => commentListeners.delete(listener), { once: true });
            },
            send(text) { if (logs.selected !== 0) raid?.setComment(logs.selected, text, logs.lastId()); },
            // RaidDuelChatArea.prfId asks for the comments again as the duel opens.
            enter() { raid?.requestComment(logs.selected, logs.lastId()); },
          },
          // sc_raid_rage_info comes with the first turn, before the HUD exists.
          subscribeRage(listener, scope) {
            if (duel.rage) listener(duel.rage);
            rageListeners.add(listener);
            scope.addEventListener('abort', () => rageListeners.delete(listener), { once: true });
          },
          // sc_add_buff_limit can arrive before the duel's HUD exists; the HUD takes those first.
          subscribeBuffLimit(listener, scope) {
            for (const limit of duel.buffLimits) listener(limit);
            limitListeners.add(listener);
            scope.addEventListener('abort', () => limitListeners.delete(listener), { once: true });
          },
        },
        // RaidView.exitGame: the boss HP and the list are refreshed before the Raid scene shows again.
        restore() {
          duel.close();
          setDuelWait(false);
          paintHp();
          paintInfoHp();
          paintList();
          infoUpdate();
        },
      });
    } catch {
      duel.close();
      setDuelWait(false);
      void onWarning?.({ title: '警告', message: '無法開啟對戰。', signal: lifetime });
    }
  }

  // BaseCtrl.errorAlert: Const.ERROR_STR under the "警告" title.
  function showError(code) {
    const message = ERROR_STRINGS[code];
    if (typeof message === 'string') void onWarning?.({ title: '警告', message, signal: lifetime });
  }

  // StartBattlePanel.setUseAp: the cost turns red when the avatar's AP cannot pay it.
  function paintStartAp() {
    const profound = selected();
    if (!profound) return;
    const useAp = (startTurn.value() + 1) * profound.data.level;
    const label = get('#lobby-raid-start-use-ap');
    get('#lobby-raid-start-ap').textContent = String(profound.data.level);
    label.textContent = String(useAp);
    label.dataset.short = String(!(session.initialData.avatar.energy >= useAp));
    return useAp;
  }

  function buildPanels() {
    const { layers, buttons, startPanel: spec } = art;
    const [x, y] = spec.origin;
    place(startPanel, [x, y, layers.startPanel.width, layers.startPanel.height]);
    get('.raid-start-art').append(sprite(document, layers.startPanel));
    skin(get('#lobby-raid-start-ok'), buttons.startOk);
    skin(get('#lobby-raid-start-close'), buttons.startClose);
    place(get('#lobby-raid-start-ap'), spec.ap);
    place(get('#lobby-raid-start-use-ap'), spec.useAp);
    const turnBox = get('#lobby-raid-start-turn');
    const turnList = get('#lobby-raid-start-turns');
    const [boxX, boxY, boxWidth, boxHeight] = spec.turnBox;
    const rowHeight = 20;
    place(turnBox, spec.turnBox);
    place(turnList, [boxX, boxY + boxHeight, boxWidth, spec.dropdownRows * rowHeight]);
    turnList.style.setProperty('--match-option-height', `${rowHeight}px`);
    startTurn = mountFlexComboBox(turnBox, turnList, '參加戰鬥的回合數', Array.from({ length: spec.turns }, (_, index) => String(index + 1)),
      () => { paintStartAp(); }, lifetime);
    for (const [list, top, rows] of [[get('#lobby-raid-copy-types'), 225, copyTypes.length], [get('#lobby-raid-copy-rewards'), 290, 2]]) {
      place(list, [55, top, 140, rows * rowHeight]);
      list.style.setProperty('--match-option-height', `${rowHeight}px`);
    }
    copyType = mountFlexComboBox(get('#lobby-raid-copy-type'), get('#lobby-raid-copy-types'), '變更複製權限', copyTypes, null, lifetime);
    copyReward = mountFlexComboBox(get('#lobby-raid-copy-reward'), get('#lobby-raid-copy-rewards'), '變更擊破報酬的設定ON/OFF', ['ON', 'OFF'], null, lifetime);
  }

  // RaidView.getHashHandler: the finder gets the long panel with the copy permission and the defeat-reward switch.
  function showCopyPanel(hash) {
    const profound = selected();
    if (!profound) return;
    const owner = profound.finderId === session.initialData.avatar.id;
    if (!openPanel(copyPanel, get('#lobby-raid-copy-close'))) return;
    copyPanel.dataset.owner = String(owner);
    copyPanel.dataset.hash = hash;
    get('#lobby-raid-copy-hash').textContent = hash;
    copyType.show(Math.min(copyTypes.length - 1, Math.max(0, profound.copyType)));
    copyReward.show(profound.defeatReward ? 0 : 1);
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
    // RaidMap's unnamed SimpleButton uses the map's ordinary unselect click handler.
    const mapHit = document.createElement('span');
    mapHit.className = 'raid-map-hover-hit';
    mapHit.setAttribute('aria-hidden', 'true');
    place(mapHit, buttons.map.hit);
    const mapOverlay = sprite(document, buttons.map.over);
    mapOverlay.classList.add('raid-map-hover-art');
    mapWorld.append(sprite(document, layers.map), mapHit, mapOverlay);
    get('.raid-list-art').append(sprite(document, layers.list));
    get('.raid-floor').append(sprite(document, layers.floor));
    get('.raid-count-art').append(sprite(document, layers.count));
    const [maskX, maskY, maskWidth, maskHeight] = art.chat.mask;
    const top = layers.chatPlate.y;
    place(get('.raid-chat-mask'), [maskX, top + maskY, maskWidth, maskHeight]);
    get('.raid-chat-blur').append(sprite(document, { ...layers.chatBlur, y: layers.chatBlur.y - top - maskY }));
    get('.raid-chat-plate').append(sprite(document, { ...layers.chatPlate, x: 0 }));
    get('.raid-deck-case').append(sprite(document, deckCase));
    // RaidDeck shows a CharaCardDeckClip: its DeckCase (tabs included) and each CharaCardClip own a Flex help tip.
    attachFlexComponentToolTips(view, {
      stage: view,
      regions: true,
      rules: [
        ['.raid-deck-cards > canvas', '所擁有的角色卡。'],
        ['.raid-deck-case > img, .raid-deck-tab, .raid-deck-tab > img', '所擁有的牌組。\n顯示牌組中的卡片。'],
      ],
      enabled: () => getPreferences().toolTip && !view.querySelector('dialog[open]'), signal: lifetime,
    });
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
    buildPanels();
    showChatFrame(art.chat.close.at(-1));
    const avatar = mountAvatarLayer(get('.avatar-layer'), { session, signal: lifetime, idPrefix: 'lobby-raid', navigation: [back] });
    back.hidden = false;
    paintDeck();
    session.subscribeAvatar?.(paintDeck, { signal: lifetime });
    const [{ opened, error }] = await Promise.all([entering, avatar,
      ...Array.from(view.querySelectorAll('.raid-art'), image => image.decode().catch(() => {}))]);
    if (lifetime.aborted) return;
    if (error) {
      // Host only logs an IOError and RaidView waits for its four servers, so the original stays on a black stage
      // with no message.
      setPhase('unreachable');
      return;
    }
    raid = opened;
    const blockNamesReady = loadBlockNames();
    void blockNamesReady.then(() => { if (!lifetime.aborted) scheduleChatStock(); });
    await refreshProfounds();
    if (lifetime.aborted) return;
    noticePanel = mountRaidNotice(view, { art, session, signal: lifetime, onNext: nextNotice });
    // ItemListButton (quest/btn_item.swf) opens ItemListView; RaidView.setMouseEnabled switches the button too.
    const itemTrigger = get('#lobby-raid-item-open');
    mountLobbyItem(view, { session, signal: lifetime, trigger: itemTrigger,
      canOpen: () => view.dataset.phase === 'ready' && modal === null && !duelWait && noticeType === 'none',
      onRowClick: playBackClick, onUse: (row, options) => session.useLobbyAvatarItem(row.inventoryId, options) });
    itemTrigger.disabled = false;
    raid.subscribe(({ kind, profoundId, change, code, hash, duel, score, limit, characters, hit, update, text }) => {
      if (kind === 'duel-rage') for (const listener of rageListeners) listener(characters);
      else if (kind === 'duel-score') for (const listener of scoreListeners) listener(score);
      else if (kind === 'duel-buff-limit') for (const listener of limitListeners) listener(limit);
      else if (kind === 'profound') void changeProfound(profoundId, change).catch(() => {});
      else if (kind === 'error') {
        // RaiddataServer.scErrorNo drops the kept hash with the alert.
        entryHash = '';
        showError(code);
        if (duel === true && duelWait) setDuelWait(false);
      } else if (kind === 'duel') void openDuel(duel);
      else if (kind === 'hash') showCopyPanel(hash);
      else if (kind === 'rank') {
        paintTimes();
        // ProfoundRanking's update functions belong to the selected vortex only.
        if (profoundId === selectedId) paintMyRank();
      } else if (kind === 'ranking') {
        if (profoundId === selectedId) paintRankPage();
      } else if (kind === 'boss-damage') queueBossHit(hit);
      else if (kind === 'comments') logs.receive(update, show => {
        // Keep the server cursor moving while already known names are read. Both Raid panels share these lines.
        void blockNamesReady.then(() => { if (!lifetime.aborted) show(); });
      });
      else if (kind === 'notice') readNotices();
      else if (kind === 'inventory-finish') finishNoticeReload();
      else if (kind === 'result-ranking') {
        const notice = notices.setRanking(text);
        if (notice) noticePanel.updateRanking(notice);
      }
      else if (kind === 'boss-hp') {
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
        if (!selectedId || !raid || duelWait || noticeType !== 'none') return;
        raid.ranking(selectedId).resetRanking();
        paintRankPage();
      }, 60000),
      // RaidView._COMMENT_CHECK_TIME.
      window.setInterval(() => {
        if (noticeType === 'none' && logs.selected !== 0) raid?.requestComment(logs.selected, logs.lastId());
      }, 10000),
      // RaidView._BOSS_HP_CHECK_TIME.
      window.setInterval(() => { if (selectedId && !duelWait) raid?.requestBossHp(selectedId); }, 30000),
      // RaidView._NOTICE_CHECK_TIME.
      window.setInterval(() => { if (!duelWait && noticeType === 'none') raid?.requestNotice(); }, 30000),
      // RaidView._NEW_PRF_CHECK_TIME: new vortices are asked for with whatever the notices named since.
      window.setInterval(() => {
        if (duelWait || noticeType !== 'none') return;
        raid?.updateInventory(noticeIds);
        noticeIds = [];
      }, 600000),
    ];
    setPhase('ready');
    // RaidView.show2 and show3: the reward check, then the notice check; what came with the connection shows now.
    raid.checkReward();
    // LobbyView.redirectRaid: the Lobby asks for the accepted vortex through the Data server (DataCtrl
    // .getProfoundForHash) as it enters; here the same Avatar#get_profound_from_hash runs on RaidData.
    if (helpHash) acceptHelp(helpHash, true);
    raid.requestNotice();
    readNotices();
    void raid.closed.then(reason => {
      if (lifetime.aborted || reason === 'closed') return;
      raid = undefined;
      // A lost connection ends the notice and the wait for the reload, so the way back stays open.
      noticePanel?.hide();
      noticeType = 'none';
      applyInert();
      setPhase('error', '與襲擊伺服器的連線已中斷。');
    });
  }

  listen(back, 'click', () => { void leave(); });
  listen(chatOpen, 'click', () => { if (view.dataset.phase === 'ready' && view.dataset.chat === 'closed') playChat('open'); });
  listen(chatClose, 'click', () => { if (view.dataset.chat === 'open') playChat('close'); });
  for (const input of chatInputs) {
    listen(input, 'keydown', (event) => {
      if (event.key !== 'Enter' || event.isComposing) return;
      event.preventDefault();
      speak(input);
    });
  }
  get('#lobby-raid-chat-types').style.setProperty('--match-option-height', '20px');
  chatType = mountFlexComboBox(get('#lobby-raid-chat-type'), get('#lobby-raid-chat-types'), '紀錄種類', logTypes.map(([name]) => name),
    (index) => { chatArea.dataset.type = String(index); paintLogs(); }, lifetime);
  for (const [button, delta] of deckArrows) listen(button, 'click', () => { void switchDeck(button, delta); });
  listen(get('#lobby-raid-sort-time'), 'click', () => changeSort(PROFOUND_SORT.time));
  listen(get('#lobby-raid-sort-name'), 'click', () => changeSort(PROFOUND_SORT.finder));
  listen(get('#lobby-raid-sort-rare'), 'click', () => changeSort(PROFOUND_SORT.rare));
  // RaidListImage wires the lower arrow (btn_next) to the next page and the upper one to the previous page.
  listen(listNext, 'click', () => turnPage(1));
  listen(listBack, 'click', () => turnPage(-1));
  listen(mapWorld, 'click', unselect);
  listen(codeButton, 'click', () => { openPanel(codePanel, codeInput); });
  // RaidView.sendRaidCodeHandler: a non-empty code is asked for, then the panel closes either way.
  listen(get('#lobby-raid-code-confirm'), 'click', () => {
    const hash = raidCodeFromInput(codeInput.value);
    if (hash !== '') raid?.getProfound(hash);
    codeInput.value = '';
    closePanel();
  });
  listen(get('#lobby-raid-code-cancel'), 'click', () => {
    codeInput.value = '';
    closePanel();
  });
  listen(get('#lobby-raid-give-up'), 'click', () => { if (selectedId) openPanel(giveUpPanel, get('#lobby-raid-give-up-no')); });
  listen(get('#lobby-raid-give-up-yes'), 'click', () => {
    if (selectedId) raid?.giveUp(selectedId);
    closePanel();
    imageSelectedId = 0;
    for (const scene of vortices.values()) paintVortex(scene, scene.profound);
  });
  listen(get('#lobby-raid-give-up-no'), 'click', closePanel);
  listen(get('#lobby-raid-start'), 'click', () => {
    if (!selected() || !openPanel(startPanel, get('#lobby-raid-start-ok'))) return;
    startProfoundId = selectedId;
    startTurn.show(0);
    paintStartAp();
  });
  listen(get('#lobby-raid-start-close'), 'click', closePanel);
  // RaidView.startBtlPanelOkHandler: too little AP raises the alert; the panel closes either way.
  listen(get('#lobby-raid-start-ok'), 'click', () => {
    const useAp = paintStartAp();
    const turns = startTurn.value() + 1;
    closePanel();
    if (selectedId && useAp !== undefined && session.initialData.avatar.energy >= useAp) {
      // The scene stays closed to the mouse until the duel opens or RaidCtrl.BTL_START_FAILED arrives.
      if (raid?.startBossDuel(selectedId, turns, useAp)) setDuelWait(true);
    } else void onWarning?.({ title: '警告', message: 'AP不足', signal: lifetime });
  });
  listen(get('#lobby-raid-url'), 'click', () => { if (selectedId && !modal) raid?.requestHash(selectedId); });
  listen(get('#lobby-raid-copy-close'), 'click', closePanel);
  listen(get('#lobby-raid-copy-change'), 'click', () => {
    if (selectedId) raid?.changeConfig(selectedId, copyType.value(), copyReward.value() === 0);
    closePanel();
  });
  // RaidView.copyPanelHelpButtonHander: the copy panel gives way to RaidHelpSendPanel.
  listen(get('#lobby-raid-copy-help'), 'click', () => {
    const hash = copyPanel.dataset.hash;
    closePanel();
    if (openPanel(helpPanel, get('#lobby-raid-help-no'))) helpPanel.dataset.hash = hash;
  });
  listen(get('#lobby-raid-help-yes'), 'click', () => {
    session.sendRaidHelp(helpPanel.dataset.hash);
    closePanel();
  });
  listen(get('#lobby-raid-help-no'), 'click', closePanel);
  // RaidInfo hands rankNextButtonHandler to btn_back and rankBackButtonHandler to btn_next.
  listen(rankBack, 'click', () => turnRankPage(-1));
  listen(rankNext, 'click', () => turnRankPage(1));
  back.disabled = false;

  lifetime.addEventListener('abort', () => {
    window.clearTimeout(chatTimer);
    window.clearTimeout(chatStockTimer);
    window.clearInterval(clock);
    for (const timer of timers) window.clearInterval(timer);
    for (const { timer } of closeWatch.values()) window.clearTimeout(timer);
    void raid?.leave().catch(() => {});
  }, { once: true });

  return {
    ready: load().catch(() => {
      if (!lifetime.aborted) setPhase('error', '無法讀取襲擊畫面。');
    }),
    acceptHelp,
    dispose() {
      controller.abort();
      view.remove();
    },
  };
}
