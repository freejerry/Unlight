import { LANG } from './language.js';
import { noteOperation } from '/operation-clock.js';
import { mountAvatarLayer, prepareLobbyArt } from './avatar-layer.js';
import { playBackClick, playQuestBattleEffect } from './bgm.js';
import { readCharacterNextGrowth } from './character-card-next.js';
import { renderCharacterCard, UNKNOWN_CHARACTER_CARD } from './character-card.js';
import { bindLobbyFriendIndicator } from './lobby.js';
import { renderLobbyAvatar, AVATAR_WIDTH, AVATAR_HEIGHT } from './lobby-avatar.js';
import { prepareArtCanvas } from './art-raster.js';
import { mountLobbyFriend } from './lobby-friend.js';
import { mountLobbyItem } from './lobby-item.js';
import { mountLobbyRecord } from './lobby-record.js';
import { mountFlexComboBox as mountRoomPicker } from './flex-combo.js';
import { mountFlexScrollBar } from './flex-scrollbar.js';
import { attachFlexComponentToolTips } from './flex-tooltip.js';
import { getPreferences } from './preferences.js';

const artwork = '/source-login/match-art/';
const channelLimit = 14;
const roomLimit = 8;
const rankedRules = new Set([2, 4, 5, 6]);
const createRuleWarning = 'チャンネルルールに合わないため、作成できませんでした。';
const roomRejections = {
  1: 'AP不足', 2: '這個牌組不存在', 3: '這個牌組不符合遊戲規則', 25: '因為懲罰，而無法創建對戰室',
  26: '因為懲罰，而無法進入對戰室', 27: '為舉行活動，此頻道除了指定玩家以外無法創建對戰室。',
  28: '為舉行活動，此頻道除了指定玩家以外無法進入對戰室。',
  50: '無法進入此房間', 51: '無法進入此房間', 52: '一樣的IP在的對戰被禁止',
};
const guestPhases = ['joining', 'guest-wait'];
const watchPhases = ['watching', 'watch-cancelling'];
const waitingPhases = ['hosting', 'cancelling', 'quick-wait', ...guestPhases, ...watchPhases];
const deckPhases = ['channels', 'rooms'];
const roomPhases = ['rooms', 'create', 'creating', 'watch-confirm', ...waitingPhases, 'handoff', 'returning'];

function place(node, [x, y, width, height]) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}

function sprite(document, descriptor, state) {
  const { file, url, x, y, width, height } = descriptor ?? {};
  const source = url === '/source-login/quest-art/quest-deck-case.png' ? url
    : typeof file === 'string' && /^[a-z\d][a-z\d._-]*\.png$/i.test(file) ? artwork + file : null;
  if (!source) throw new Error('Invalid Match artwork');
  const image = document.createElement('img');
  image.className = 'match-art';
  image.alt = '';
  image.draggable = false;
  if (state) image.dataset.buttonState = state;
  place(image, [x, y, width, height]);
  image.src = source;
  return image;
}

function skin(button, descriptor, x = 0, y = 0) {
  const [left, top, width, height] = descriptor.hit;
  place(button, [left + x, top + y, width, height]);
  button.classList.add('match-art-button');
  for (const state of ['up', 'over', 'down', 'disabled']) {
    if (!descriptor[state]) continue;
    const layer = descriptor[state];
    button.append(sprite(button.ownerDocument, { ...layer, x: layer.x - left, y: layer.y - top }, state));
  }
}

function crowdedFrame(count, capacity) {
  const ratio = count / capacity;
  const frame = [0.4, 0.7, 0.9, 1].findIndex(limit => ratio <= limit);
  return frame < 0 ? 5 : frame + 1;
}

function animateWaitingText(label, text, { delayMs, durationMs }) {
  const window = label.ownerDocument.defaultView;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    label.textContent = text;
    return () => {};
  }
  const started = window.performance.now();
  let next;
  function tick(now) {
    const motion = Math.max(0, ((now - started) % (delayMs + durationMs) - delayMs) / durationMs);
    const length = Math.round(Math.sin(motion * Math.PI / 2) * text.length);
    const visible = text.slice(0, length);
    if (label.textContent !== visible) label.textContent = visible;
    next = window.requestAnimationFrame(tick);
  }
  label.textContent = '';
  next = window.requestAnimationFrame(tick);
  return () => window.cancelAnimationFrame(next);
}

async function paintUnknownRoomCard(canvas, signal) {
  if (!await renderCharacterCard(canvas, UNKNOWN_CHARACTER_CARD, { signal }) || signal.aborted) return;
  const context = canvas.getContext('2d');
  // ccframe_a_over frame 6, depth 44 applies this ColorMatrix only to the unknown badge.
  const scale = canvas.width / 168;
  const badge = context.getImageData(2 * scale, 2 * scale, 42 * scale, 42 * scale);
  for (let offset = 0; offset < badge.data.length; offset += 4) {
    const gray = Math.round(badge.data[offset] * .3086 + badge.data[offset + 1] * .6094 + badge.data[offset + 2] * .082);
    badge.data[offset] = badge.data[offset + 1] = badge.data[offset + 2] = gray;
  }
  context.putImageData(badge, 2 * scale, 2 * scale);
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
  const ids = new Set(cards.map(({ cardId }) => cardId));
  try {
    const byId = await readCardDefinitions(ids, signal);
    if (signal.aborted) return;
    for (const { cardId, inventoryId, position } of cards) {
      const card = byId.get(cardId);
      if (!card) continue;
      const face = holder.ownerDocument.createElement('canvas');
      face.dataset.cardId = String(cardId);
      face.dataset.inventoryId = String(inventoryId);
      face.dataset.position = String(position);
      face.setAttribute('aria-label', card.name);
      place(face, [396 + 44.5 * position, 553, 42, 60]);
      const nextGrowth = readCharacterNextGrowth(session.initialData, card);
      const painted = await renderCharacterCard(face, card, { signal, nextGrowth, nextGrowthScale: .25 });
      if (painted && !signal.aborted) holder.append(face);
    }
  } catch {
    // Portrait metadata is independent of channel certification and the authenticated deck label.
  }
}

export function mountMatch(host, { session, signal, onBack, onFriendSearchInvalid, onFriendConfirm, onFriendError, onMatchWarning, onMatchDuel }) {
  const controller = new AbortController();
  const lifetime = AbortSignal.any([controller.signal, signal]);
  const document = host.ownerDocument;
  const view = document.createElement('section');
  view.id = 'lobby-match';
  view.dataset.phase = 'loading';
  view.setAttribute('aria-labelledby', 'lobby-match-title');
  view.innerHTML = `
    <div class="match-backdrop" aria-hidden="true"></div>
    <div class="match-channel-surface" hidden>
      <div class="match-channel-art" aria-hidden="true"></div>
      <div id="lobby-match-channel-list" role="group" aria-label="頻道列表"></div>
    </div>
    <div class="match-room-surface" hidden>
      <div class="match-room-art" aria-hidden="true"></div>
      <h2 id="lobby-match-room-title" tabindex="-1"></h2>
      <button id="lobby-match-channel-back" type="button" aria-label="返回頻道列表"></button>
      <ul id="lobby-match-room-list" aria-labelledby="lobby-match-room-title"></ul>
      <div id="lobby-match-host-preview" aria-hidden="true" hidden></div>
      <button id="lobby-match-join-room" type="button" aria-label="加入對戰室" hidden></button>
      <button id="lobby-match-watch-room" type="button" aria-label="進入觀戰模式" hidden></button>
      <span class="match-room-page" aria-hidden="true">1/1</span>
      <div class="match-room-actions">
        <button id="lobby-match-create-room" type="button" aria-label="創建對戰室" disabled hidden></button>
        <button id="lobby-match-quick" type="button" aria-label="快速比賽" hidden></button>
      </div>
    </div>
    <section class="match-chat" aria-label="頻道聊天" data-connected="false">
      <p id="lobby-match-chat-message" role="log"></p>
      <div class="match-chat-log-bar flex-scrollbar" aria-hidden="true" hidden></div>
      <input id="lobby-match-chat-input" class="match-chat-input" type="text" maxlength="64" autocomplete="off" spellcheck="false" aria-label="訊息" disabled>
      <button id="lobby-match-chat-send" type="button" aria-label="送出訊息"></button>
      <button id="lobby-match-chat-channel" class="match-chat-channel" type="button" role="combobox" aria-expanded="false" aria-controls="lobby-match-chat-channel-options" disabled><span></span></button>
      <div id="lobby-match-chat-channel-options" class="match-create-options match-chat-channel-options" role="listbox" aria-label="聊天頻道" hidden></div>
    </section>
    <div class="avatar-layer"></div>
    <div class="match-deck" aria-label="目前牌組">
      <div class="match-deck-case" aria-hidden="true"></div>
      <div class="match-deck-cards"></div>
      <p id="lobby-match-deck-label"></p>
      <p id="lobby-match-deck-cost"></p>
      <div class="match-deck-index" aria-hidden="true"></div>
      <button id="lobby-match-deck-back" type="button" aria-label="上一個牌組" disabled></button>
      <button id="lobby-match-deck-next" type="button" aria-label="下一個牌組" disabled></button>
    </div>
    <p id="lobby-match-battle-point"></p>
    <p id="lobby-match-battle-record"></p>
    <h1 id="lobby-match-title" lang="en" tabindex="-1">MatchingLobby</h1>
    <span id="lobby-match-subtitle">對戰大廳</span>
    <button id="lobby-match-back" type="button" aria-label="返回大廳" disabled></button>
    <button class="source-record-open" type="button" aria-label="紀錄" disabled></button>
    <button class="source-friend-open" type="button" aria-label="好友" disabled></button>
    <button class="source-item-open" type="button" aria-label="道具" disabled></button>
    <button id="lobby-match-cancel-entry" class="stage-panel" type="button" aria-label="取消進入頻道" hidden>
      <span class="stage-panel-title">loading</span><span>Now Loading</span>
    </button>
    <p class="match-status" role="status" hidden></p>
    <div class="match-room-overlay" hidden>
      <form id="lobby-match-create-dialog" class="stage-panel" role="dialog" aria-modal="true" aria-labelledby="lobby-match-create-title" hidden>
        <h2 id="lobby-match-create-title" class="stage-panel-title">創建對戰房間</h2>
        <label class="match-create-label" for="lobby-match-room-name">房間名</label>
        <input id="lobby-match-room-name" name="roomName" type="text" maxlength="32" autocomplete="off" spellcheck="false" value="請多關照">
        <span id="lobby-match-stage-label" class="match-create-label">對戰地點</span>
        <button id="lobby-match-room-stage" class="match-create-picker" type="button" role="combobox" aria-expanded="false" aria-controls="lobby-match-stage-options"><span></span></button>
        <span id="lobby-match-rule-label" class="match-create-label">對戰規則</span>
        <button id="lobby-match-room-rule" class="match-create-picker" type="button" role="combobox" aria-expanded="false" aria-controls="lobby-match-rule-options"><span></span></button>
        <span id="lobby-match-create-cost" aria-label="所需行動力">x2</span>
        <button id="lobby-match-create-submit" class="match-room-panel-button" type="submit">ok</button>
        <button id="lobby-match-create-cancel" class="match-room-panel-button" type="button">cancel</button>
        <div id="lobby-match-stage-options" class="match-create-options" role="listbox" aria-labelledby="lobby-match-stage-label" hidden></div>
        <div id="lobby-match-rule-options" class="match-create-options" role="listbox" aria-labelledby="lobby-match-rule-label" hidden></div>
      </form>
      <section id="lobby-match-host-wait" class="stage-panel" role="dialog" aria-modal="true" aria-labelledby="lobby-match-host-title" aria-describedby="lobby-match-host-description" tabindex="-1" hidden>
        <h2 id="lobby-match-host-title" class="stage-panel-title">Waiting...</h2>
        <span id="lobby-match-host-description" class="sr-only">正在等待對手加入</span>
        <p id="lobby-match-host-message" aria-hidden="true"></p>
        <button id="lobby-match-host-cancel" class="match-room-panel-button" type="button">Cancel</button>
      </section>
      <section id="lobby-match-watch-confirm" class="stage-panel" role="alertdialog" aria-modal="true" aria-labelledby="lobby-match-watch-title" aria-describedby="lobby-match-watch-message" hidden>
        <h2 id="lobby-match-watch-title" class="stage-panel-title"></h2>
        <p id="lobby-match-watch-message"></p>
        <button id="lobby-match-watch-yes" class="match-room-panel-button" type="button">Yes</button>
        <button id="lobby-match-watch-no" class="match-room-panel-button" type="button">No</button>
      </section>
    </div>`;
  host.append(view);

  const get = selector => view.querySelector(selector);
  const back = get('#lobby-match-back');
  const channelBack = get('#lobby-match-channel-back');
  const cancelEntry = get('#lobby-match-cancel-entry');
  const selector = get('.match-channel-surface');
  const channelList = get('#lobby-match-channel-list');
  const rooms = get('.match-room-surface');
  const roomList = get('#lobby-match-room-list');
  const roomTitle = get('#lobby-match-room-title');
  const chat = get('.match-chat');
  const chatMessage = get('#lobby-match-chat-message');
  const chatStyle = getComputedStyle(chatMessage);
  const chatLine = Number.parseFloat(chatStyle.lineHeight);
  const chatHeight = chatMessage.clientHeight - Number.parseFloat(chatStyle.paddingTop) - Number.parseFloat(chatStyle.paddingBottom);
  const chatRows = Math.floor(chatHeight / chatLine);
  mountFlexScrollBar(get('.match-chat-log-bar'), chatMessage, {
    line: chatLine, arrowHeight: 16, minimumThumb: 16, pageRows: chatRows,
    retainDraggedOffset: true, repeatDelay: 500, repeatInterval: 35, repeatTrack: true, signal: lifetime,
  });
  const chatInput = get('#lobby-match-chat-input');
  const chatSend = get('#lobby-match-chat-send');
  const chatChannel = get('#lobby-match-chat-channel');
  const create = get('#lobby-match-create-room');
  const quick = get('#lobby-match-quick');
  const deckBack = get('#lobby-match-deck-back');
  const deckNext = get('#lobby-match-deck-next');
  let selectingDeck = false;
  // MatchView.leftDeckClickHandler and rightDeckClickHandler: SE.playClick, then the next deck becomes the current one.
  async function changeDeck(delta) {
    const phase = view.dataset.phase;
    if (selectingDeck || !session.selectMatchDeck || !deckPhases.includes(phase)) return;
    selectingDeck = true;
    playBackClick();
    deckBack.disabled = deckNext.disabled = true;
    try {
      await session.selectMatchDeck(delta, { signal: lifetime });
    } catch {
      // The avatar keeps the deck the server last confirmed.
    } finally {
      selectingDeck = false;
      if (!lifetime.aborted && deckPhases.includes(view.dataset.phase)) {
        deckBack.disabled = deckNext.disabled = (session.initialData.deckChoices?.length ?? 0) < 2;
      }
    }
  }
  const join = get('#lobby-match-join-room');
  const watchButton = get('#lobby-match-watch-room');
  const watchConfirm = get('#lobby-match-watch-confirm');
  const watchYes = get('#lobby-match-watch-yes');
  const watchNo = get('#lobby-match-watch-no');
  const status = get('.match-status');
  const recordTrigger = get('.source-record-open');
  const friendTrigger = get('.source-friend-open');
  const itemTrigger = get('.source-item-open');
  const roomOverlay = get('.match-room-overlay');
  const createDialog = get('#lobby-match-create-dialog');
  const nameInput = get('#lobby-match-room-name');
  const stagePicker = get('#lobby-match-room-stage');
  const rulePicker = get('#lobby-match-room-rule');
  const submit = get('#lobby-match-create-submit');
  const createCancel = get('#lobby-match-create-cancel');
  const hostWait = get('#lobby-match-host-wait');
  const hostCancel = get('#lobby-match-host-cancel');
  const hostDescription = get('#lobby-match-host-description');
  const preview = get('#lobby-match-host-preview');
  // The Flex help tips of ChannelArea, RoomClip, DataArea and AvatarArea (BaseScene.updateHelp).
  attachFlexComponentToolTips(view, {
    stage: view,
    regions: true,
    rules: [
      ['#lobby-match-host-preview span[data-help]', node => node.dataset.help],
      // The seats' CharaCardClips keep their binder help.
      ['#lobby-match-host-preview [data-seat-card-id]', '所擁有的角色卡。'],
      ['#lobby-match-host-preview > *', '選擇中對戰房的資訊。'],
      ['.match-room-row-player', '在對戰房裡的虛擬人物名稱。'],
      ['.match-room-row-hit', '對戰房間'],
      ['#lobby-match-channel-list > *', '目前頻道的列表'],
      ['#lobby-match-battle-point, #lobby-match-battle-record, .avatar-portrait', '你的虛擬人物資訊'],
    ],
    enabled: () => getPreferences().toolTip && roomOverlay.hidden, signal: lifetime,
  });
  const listen = (node, event, handler) => node.addEventListener(event, handler, { signal: lifetime });
  let attempt;
  let receipt;
  let deckShown;
  let deckScope;
  let deckArt;
  let deckIndicator = '';
  let roomArt;
  let stageChoice;
  let ruleChoice;
  let hosting;
  let roomRows = [];
  let selectedRoomId;
  let previewScope;
  let previewPlayers;
  let handedOff = false;
  let stopWaitingText;
  let warningOpen;
  let quickPressedAt = -Infinity;

  const canOpenDrawer = () => ['channels', 'rooms', 'error'].includes(view.dataset.phase);
  const record = mountLobbyRecord(view, { session, signal: lifetime, trigger: recordTrigger,
    canOpen: () => canOpenDrawer() && !friend.isOpen() && !item.isOpen() });
  const friend = mountLobbyFriend(view, { session, signal: lifetime, trigger: friendTrigger,
    canOpen: () => canOpenDrawer() && !record.isOpen() && !item.isOpen(),
    onSearchInvalid: focus => onFriendSearchInvalid?.(focus, lifetime), onConfirm: onFriendConfirm, onError: onFriendError });
  const item = mountLobbyItem(view, { session, signal: lifetime, trigger: itemTrigger,
    canOpen: () => canOpenDrawer() && !record.isOpen() && !friend.isOpen(),
    onRowClick: playBackClick, onUse: (row, options) => session.useLobbyAvatarItem(row.inventoryId, options) });
  const drawerOpen = () => record.isOpen() || friend.isOpen() || item.isOpen();
  // Match ChatArea: ChannelComboBox (Ch:A, Ch:B, Ch:C, Duel) joins a ChatServer channel; the input and MatchBG's
  // chat button speak in the current one.
  // ListEvent.CHANGE fires only when the selection changes.
  let chatIndex = 0;
  const chatChoice = mountRoomPicker(chatChannel, get('#lobby-match-chat-channel-options'), '聊天頻道',
    ['Ch:A', 'Ch:B', 'Ch:C', 'Duel'], index => {
      if (index === chatIndex) return;
      chatIndex = index;
      receipt?.selectChatChannel(index);
    }, lifetime);
  const resetChatChoice = () => {
    chatIndex = 0;
    chatChoice.show(0);
  };
  const sendChat = () => {
    if (chatInput.value === '' || !receipt) return;
    receipt.sendChannelChat(chatInput.value);
    chatInput.value = '';
  };
  const renderChat = () => {
    const content = document.createDocumentFragment();
    const unprinted = char => {
      const span = document.createElement('span');
      span.className = 'match-chat-unprinted';
      span.textContent = char;
      return span;
    };
    let buffer = '';
    for (const [index, { text, welcome }] of session.readMatchChannelChatEntries().entries()) {
      if (index) buffer += '\n';
      if (!welcome || LANG !== 'zh') { // the Japanese fonts of the other languages draw every glyph
        buffer += text;
        continue;
      }
      // cwTeX has no 参 or 数. The original device renderer draws and advances neither glyph.
      const count = text.lastIndexOf('[参加人数:') + 1;
      content.append(buffer + text.slice(0, count), unprinted('参'), '加人', unprinted('数'));
      buffer = text.slice(count + 4);
    }
    if (buffer) content.append(buffer);
    chatMessage.replaceChildren(content);
    chatMessage.scrollTop = chatMessage.scrollHeight;
  };
  renderChat();
  const setChatEnabled = enabled => {
    // ChatCtrl connects only once a channel is chosen and ChatArea masks itself until then, but the send button
    // belongs to MatchBG: it keeps its over and down states and pushChatButtonHandler's send goes nowhere.
    for (const control of [chatInput, chatChannel]) control.disabled = !enabled;
    if (!enabled) chatChoice.close();
  };
  listen(chatInput, 'keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    sendChat();
  });
  listen(chatSend, 'click', sendChat);
  // MatchView reads the first block page. FriendLink keeps every block learned earlier in this login.
  async function loadChatBlockNames(opened, connectionSignal) {
    try {
      await session.readLobbyFriendPage(2, 0, { signal: connectionSignal });
      const names = await Promise.allSettled(opened.readChatBlockAvatarIds().map(async avatarId => [
        avatarId, await opened.readChatBlockName(avatarId, { signal: connectionSignal }),
      ]));
      const blocked = names.filter(({ status }) => status === 'fulfilled').map(({ value }) => value);
      if (receipt === opened && !connectionSignal.aborted) opened.setChatBlockNames?.(blocked);
    } catch {
      // Flash keeps the chat open when the block list cannot be read.
    }
  }
  bindLobbyFriendIndicator(friendTrigger, { session, signal: lifetime });

  function setPhase(phase, message = '') {
    const returning = phase === 'returning';
    view.dataset.phase = phase;
    selector.hidden = !['channels', 'error'].includes(phase);
    rooms.hidden = !roomPhases.includes(phase);
    cancelEntry.hidden = phase !== 'entering' && !returning;
    cancelEntry.setAttribute('aria-label', returning ? '返回頻道列表' : '取消進入頻道');
    channelBack.disabled = phase !== 'rooms';
    back.disabled = returning || ['loading', 'leaving'].includes(phase);
    for (const trigger of [recordTrigger, friendTrigger, itemTrigger]) trigger.disabled = !canOpenDrawer();
    const roomLocked = roomPhases.includes(phase) && phase !== 'rooms' && !returning;
    for (const child of view.children) if (child !== roomOverlay) child.inert = roomLocked;
    roomOverlay.hidden = !roomLocked;
    createDialog.hidden = phase !== 'create';
    hostWait.hidden = !waitingPhases.includes(phase);
    hostWait.dataset.role = guestPhases.includes(phase) ? 'guest' : watchPhases.includes(phase) ? 'audience' : 'host';
    hostCancel.hidden = guestPhases.includes(phase);
    hostCancel.disabled = !['hosting', 'watching', 'quick-wait'].includes(phase);
    watchConfirm.hidden = phase !== 'watch-confirm';
    create.disabled = !roomArt?.create || phase !== 'rooms';
    quick.disabled = !session.startQuickMatch || phase !== 'rooms';
    // MatchView.deckSelectButtonChangeEnabled: the deck arrows stop while the create panel or a wait is up.
    deckBack.disabled = deckNext.disabled = selectingDeck || !session.selectMatchDeck
      || (session.initialData.deckChoices?.length ?? 0) < 2 || !deckPhases.includes(phase);
    join.hidden = phase !== 'rooms' || !canJoin(selectedRoom());
    watchButton.hidden = phase !== 'rooms' || !canWatch(selectedRoom());
    if (hostWait.hidden && stopWaitingText) {
      stopWaitingText();
      stopWaitingText = undefined;
    }
    if (rooms.hidden) preview.hidden = true;
    status.textContent = message;
    status.hidden = !message;
  }

  function clearChannel() {
    attempt?.abort();
    attempt = undefined;
    receipt = undefined;
    hosting = undefined;
    roomRows = [];
    setRoomSelection(undefined);
    delete view.dataset.hostRoomId;
    delete view.dataset.channelId;
    chat.dataset.connected = 'false';
    setChatEnabled(false);
    roomList.replaceChildren();
    create.hidden = true;
    quick.hidden = true;
  }

  async function leave({ returnToSelector = false, lobby = false, focus, message = '' } = {}) {
    if (lifetime.aborted || view.dataset.phase === 'leaving') return;
    const connected = Boolean(attempt || receipt);
    setPhase('leaving');
    clearChannel();
    try {
      if (connected || lobby) await session.leaveMatchChannel(returnToSelector ? { returnToSelector } : undefined);
    } catch {
      message ||= '無法保持頻道連線。';
    }
    if (lifetime.aborted) return;
    if (lobby) return onBack();
    setPhase(message ? 'error' : 'channels', message);
    (focus ?? back).focus({ preventScroll: true });
  }

  function watchDuel(opened, connectionSignal, channelButton) {
    void opened.gameOpening?.then(opening => {
      if (!opening || receipt !== opened || connectionSignal.aborted || !onMatchDuel) return;
      return handOff(opened, opening, connectionSignal, channelButton);
    }).catch(() => {
      if (receipt !== opened || connectionSignal.aborted) return;
      handedOff = false;
      void leave({ focus: channelButton, message: '無法開啟對戰。' });
    });
  }

  function handOff(opened, opening, connectionSignal, channelButton, returnFromGame = () => session.returnFromMatchDuel,
    { awaitDuel = true } = {}) {
    if (!onMatchDuel) return Promise.resolve();
    handedOff = true;
    // MatchWaitingView removes the panel before MatchView fades the room into Game.
    setPhase('handoff');
    // Game ChatArea.init clears the Channel log; later Channel lines still land in it.
    chatMessage.textContent = '';
    chatChoice.close();
    return Promise.resolve(onMatchDuel(opening, connectionSignal, async (showReturningMatch) => {
        let result;
        try {
          result = await returnFromGame()({
            signal: connectionSignal,
            async beforeRoomList() {
              // The selected Flash ChannelClip announces reconnect while MatchView opens.
              // RoomArea clears the old rows and shows this panel before requesting a list.
              hosting = undefined;
              delete view.dataset.hostRoomId;
              setRoomSelection(undefined);
              setPhase('returning');
              updateRoomList([]);
              await showReturningMatch();
            },
          });
        } catch (error) {
          if (receipt !== opened || connectionSignal.aborted) return false;
          if (view.dataset.phase !== 'returning') throw error;
          handedOff = false;
          await leave({ returnToSelector: true, focus: channelButton, message: '無法更新頻道房間。' });
          return false;
        }
        if (receipt !== opened || connectionSignal.aborted) return false;
        handedOff = false;
        roomTitle.textContent = result.channel.name;
        // GameView opens a new MatchView: its ChatArea selects Ch:A, joins channel 0 and reloads the block list.
        resetChatChoice();
        opened.selectChatChannel?.(0);
        void loadChatBlockNames(opened, connectionSignal);
        setPhase('rooms');
        updateRoomList(result.rooms);
        // A spectator's own Game round is still the one MatchView was already waiting on.
        if (awaitDuel) watchDuel(opened, connectionSignal, channelButton);
        return true;
      })).catch(() => {
      if (receipt !== opened || connectionSignal.aborted) return;
      handedOff = false;
      void leave({ focus: channelButton, message: '無法開啟對戰。' });
    });
  }

  async function enter(channel, button) {
    if (lifetime.aborted || drawerOpen() || !['channels', 'error'].includes(view.dataset.phase)) return;
    const request = new AbortController();
    const connectionSignal = AbortSignal.any([request.signal, lifetime]);
    attempt = request;
    playQuestBattleEffect('lobby-choice', lifetime);
    view.dataset.channelId = String(channel.id);
    roomTitle.textContent = channel.name;
    setPhase('entering');
    cancelEntry.focus({ preventScroll: true });
    try {
      const opened = await session.enterMatchChannel(channel.id, { signal: connectionSignal });
      if (connectionSignal.aborted) return;
      receipt = opened;
      const matching = opened.channel ?? channel;
      roomTitle.textContent = matching.name;
      chat.dataset.connected = 'true';
      renderChat();
      resetChatChoice();
      setChatEnabled(true);
      opened.subscribeChat?.(message => {
        if (receipt === opened && (message.kind === 'clear' || message.kind === 'channel')) renderChat();
      }, { signal: connectionSignal });
      void loadChatBlockNames(opened, connectionSignal);
      updateRoomList(opened.readRooms?.() ?? opened.rooms);
      opened.subscribeRooms?.(rows => {
        if (receipt !== opened || connectionSignal.aborted || handedOff || ['creating', 'cancelling'].includes(view.dataset.phase)) return;
        if (hosting && !rows.some(room => room.id === hosting.id)) finishHosting(opened);
        else updateRoomList(rows, { playSelectedUpdate: true });
      }, { signal: connectionSignal });
      create.hidden = rankedRules.has(matching.rule);
      quick.hidden = !rankedRules.has(matching.rule);
      setPhase('rooms');
      roomTitle.focus({ preventScroll: true });
      void opened.closed.then(reason => {
        if (reason === 'network' && receipt === opened && !lifetime.aborted && !handedOff) {
          void leave({ focus: button, message: '頻道連線已中斷。' });
        }
      });
      // ChatCtrl has no disconnect handler of its own: BaseCtrl shows serverName + _TRANS_MSG_CUTSV under "Error".
      void opened.chatLost?.then(() => {
        if (receipt === opened && !lifetime.aborted) warn('Error', '聊天：無法跟服務器通信。');
      });
      watchDuel(opened, connectionSignal, button);
    } catch {
      if (!connectionSignal.aborted) void leave({ focus: button, message: '無法進入頻道。' });
    }
  }

  function selectedChannel() {
    return get(`#lobby-match-channel-${view.dataset.channelId}`);
  }

  listen(back, 'click', () => {
    if (!drawerOpen() && ['channels', 'error', 'entering', 'rooms'].includes(view.dataset.phase)) void leave({ lobby: true });
  });
  listen(channelBack, 'click', () => {
    if (!drawerOpen() && view.dataset.phase === 'rooms') void leave({ returnToSelector: true, focus: selectedChannel() });
  });
  listen(cancelEntry, 'click', () => {
    if (['entering', 'returning'].includes(view.dataset.phase)) {
      void leave({ returnToSelector: true, focus: selectedChannel() });
    }
  });

  function selectedRoom() {
    return roomRows.find(room => room.id === selectedRoomId);
  }

  function canJoin(room) {
    return Boolean(roomArt?.join && room?.players[0] && !room.players[1] && [0, 1].includes(room.rule)
      && room.players[0].id !== 1 && room.players[0].id !== session.initialData.avatar.id
      && !rankedRules.has(receipt?.channel.rule));
  }

  // MatchView#roomClickHandler: a full room offers the watch button when the channel's watch mode is on.
  function canWatch(room) {
    return Boolean(roomArt?.watch && room?.players[0] && room.players[1] && receipt?.channel.watchMode === 1);
  }

  function roomSeatKey(room) {
    return room && JSON.stringify([room.id, room.rule, room.players]);
  }

  function updateRoomList(rows, { playSelectedUpdate = false } = {}) {
    const previous = selectedRoom();
    roomRows = rows;
    const current = selectedRoom();
    if (!current && selectedRoomId !== undefined && view.dataset.phase !== 'joining') {
      setRoomSelection(undefined);
      if (view.dataset.phase === 'guest-wait' || view.dataset.phase === 'watch-confirm') {
        setPhase('rooms');
        roomTitle.focus({ preventScroll: true });
      }
    }
    // DataArea keeps the preview for _beforeID. The row still reflects newer SC6 seats.
    if (previous && current && playSelectedUpdate && roomSeatKey(previous) !== roomSeatKey(current)) {
      playQuestBattleEffect('lobby-choice', lifetime);
    }
    paintRooms(rows);
    join.hidden = view.dataset.phase !== 'rooms' || !canJoin(current);
    watchButton.hidden = view.dataset.phase !== 'rooms' || !canWatch(current);
  }

  function setRoomSelection(room) {
    selectedRoomId = room?.id;
    if (room) view.dataset.selectedRoomId = String(room.id);
    else delete view.dataset.selectedRoomId;
    paintRoomPreview(room);
    join.hidden = view.dataset.phase !== 'rooms' || !canJoin(room);
    watchButton.hidden = view.dataset.phase !== 'rooms' || !canWatch(room);
  }

  function selectRoom(room) {
    if (view.dataset.phase !== 'rooms' || drawerOpen() || warningOpen) return;
    playQuestBattleEffect('lobby-choice', lifetime);
    if (selectedRoomId === room.id) return;
    setRoomSelection(room);
    paintRooms(roomRows);
  }

  function paintRooms(rows) {
    const focusedId = document.activeElement?.closest?.('#lobby-match-room-list [data-room-id]')?.dataset.roomId;
    let nextFocus;
    get('.match-room-page').textContent = `1/${Math.max(1, Math.ceil(rows.length / roomLimit))}`;
    roomList.replaceChildren();
    for (const room of rows.slice(0, roomLimit)) {
      const row = document.createElement('li');
      row.dataset.roomId = String(room.id);
      if (roomArt?.row) {
        const selected = room.id === selectedRoomId;
        const { base, full, highlight, ruleBadges, friendMark, friendMarkPositions, vs } = roomArt.row;
        if (selected) {
          row.dataset.selected = 'true';
          row.append(sprite(document, highlight));
        }
        row.append(sprite(document, room.players[1] && full ? full : base));
        const badge = ruleBadges[room.rule];
        if (badge) row.append(sprite(document, badge));
        const name = document.createElement('span');
        name.className = 'match-room-row-name';
        name.textContent = room.name;
        row.append(name);
        for (const [index, seat] of room.players.entries()) {
          if (!seat) continue;
          const player = document.createElement('span');
          player.className = 'match-room-row-player';
          player.style.left = `${14 + 173 * index}px`;
          player.textContent = `Lv.${seat.level} ${seat.name}`;
          row.append(player);
          if (friendMark && room.friendFlags?.[index]) {
            const [x, y] = friendMarkPositions[index];
            row.append(sprite(document, { ...friendMark, x, y }));
          }
        }
        if (room.players[1] && vs) {
          const versus = document.createElement('span');
          versus.className = 'match-room-row-vs';
          versus.textContent = vs.label;
          place(versus, vs.box);
          row.append(versus);
        }
        const hit = document.createElement('button');
        hit.type = 'button';
        hit.className = 'match-room-row-hit';
        hit.setAttribute('aria-label', room.name);
        hit.setAttribute('aria-pressed', String(selected));
        place(hit, [0, 0, base.width, base.height]);
        row.append(hit);
        if (row.dataset.roomId === focusedId) nextFocus = hit;
      } else {
        row.textContent = room.name;
      }
      roomList.append(row);
    }
    if (view.dataset.phase === 'rooms') nextFocus?.focus({ preventScroll: true });
  }

  function paintSeatPortrait(portrait, seat, index, scope) {
    function draw(source) {
      if (scope.aborted) return;
      const context = prepareArtCanvas(portrait, 98, 120);
      if (!context) return;
      // AvatarClip mirrors the original Match Room crop when placed in the guest seat.
      context.transform(index ? 1 : -1, 0, 0, 1, index ? -82 : 180, -70);
      context.drawImage(source, 0, 0, AVATAR_WIDTH, AVATAR_HEIGHT);
      portrait.dataset.avatarState = 'ready';
    }
    if (seat.id === session.initialData.avatar.id) {
      draw(get('#lobby-match-avatar'));
      return;
    }
    if (!session.readMatchRoomAvatar) return;
    void session.readMatchRoomAvatar(seat.id, { signal: scope }).then(async avatar => {
      if (scope.aborted || avatar.avatarId !== seat.id) return;
      const source = document.createElement('canvas');
      const painted = await renderLobbyAvatar(source, avatar.equippedPartIds, { signal: scope, fadeOnly: true });
      if (painted?.layerCount) draw(source);
    }).catch(() => {
      // The room's signed names and stats remain available if the wardrobe lookup fails.
    });
  }

  function paintSeatLabels(seat, index) {
    const total = seat.wins + seat.losses + seat.draws;
    const lines = [
      [`Level.${seat.level}`, 474, 53, false], [seat.name, 468, 65, true, '在對戰間裏的虛擬人物的名稱。'],
      ['BattlePoint', 474, 77, false], [seat.point, 468, 89, true, '虛擬人物的評分。'],
      ['勝負', 474, 101, false], [`${seat.wins}勝${seat.losses}負`, 468, 113, true, '虛擬人物的排名。'],
      ['勝率', 474, 125, false], [`${total ? Math.trunc(seat.wins * 100 / total) : 0}％`, 468, 137, true, '虛擬人物的勝率。'],
    ];
    for (const [content, x, y, value, help] of lines) {
      const label = document.createElement('span');
      label.dataset.value = String(value);
      // DataArea's help for _avatarName, _avatarPoint, _avatarResult and _avatarPercent, as the source pairs them.
      if (help) label.dataset.help = help;
      label.textContent = content;
      place(label, [x + 97 * index, y + 122 * index, 80, 20]);
      preview.append(label);
    }
  }

  function paintRoomPreview(room) {
    const key = roomSeatKey(room);
    if (key === previewPlayers) return;
    previewPlayers = key;
    previewScope?.abort();
    if (!room || !roomArt?.preview || !attempt) {
      preview.replaceChildren();
      preview.hidden = true;
      return;
    }
    previewScope = new AbortController();
    const scope = AbortSignal.any([lifetime, attempt.signal, previewScope.signal]);
    const { stage, frame } = roomArt.preview;
    preview.replaceChildren(sprite(document, stage), sprite(document, frame));
    const cards = [];
    for (const [index, seat] of room.players.entries()) {
      if (!seat) continue;
      const portrait = document.createElement('canvas');
      portrait.width = 98;
      portrait.height = 120;
      portrait.dataset.seatAvatarId = String(seat.id);
      place(portrait, index ? [644, 156, 98, 120] : [387, 35, 98, 120]);
      preview.append(portrait);
      paintSeatPortrait(portrait, seat, index, scope);
      paintSeatLabels(seat, index);
      for (const [position, id] of seat.cardIds.slice(0, room.rule === 0 ? 1 : 3).entries()) {
        const face = document.createElement('canvas');
        face.dataset.seatCardId = String(id);
        place(face, [index ? 481 - 47 * position : 555 + 47 * position, 35 + 122 * index, 84, 120]);
        preview.append(face);
        if (id === -1) void paintUnknownRoomCard(face, scope);
        else if (id > 0) cards.push([id, face]);
      }
    }
    if (cards.length) {
      void readCardDefinitions(new Set(cards.map(([id]) => id)), scope).then(definitions => {
        if (scope.aborted) return;
        for (const [id, face] of cards) {
          const card = definitions.get(id);
          if (card) void renderCharacterCard(face, card, { signal: scope });
        }
      }).catch(() => {});
    }
    preview.hidden = false;
  }

  function finishHosting(opened) {
    if (lifetime.aborted || opened !== receipt) return;
    hosting = undefined;
    delete view.dataset.hostRoomId;
    setRoomSelection(undefined);
    setPhase('rooms');
    updateRoomList(opened.readRooms?.() ?? opened.rooms);
    create.focus({ preventScroll: true });
  }

  listen(roomList, 'click', event => {
    const id = event.target.closest('.match-room-row-hit')?.parentElement.dataset.roomId;
    const room = roomRows.find(room => String(room.id) === id);
    if (room) selectRoom(room);
  });

  function warn(title, message, focus) {
    if (warningOpen) return;
    warningOpen = true;
    const scope = AbortSignal.any([lifetime, attempt.signal]);
    if (onMatchWarning) {
      void Promise.resolve(onMatchWarning({ title, message, focus, signal: scope })).finally(() => { warningOpen = false; });
    } else {
      status.textContent = message;
      status.hidden = false;
      warningOpen = false;
    }
  }

  function allowsDeckCost() {
    const { rule, costLimitMin, costLimitMax } = receipt.channel;
    const { deckChoices, selectedDeck } = session.initialData;
    const cost = deckChoices?.find(({ index }) => index === selectedDeck?.index)?.cost;
    if (rule === 5) return cost === 95;
    if (rule === 6) return cost === 75;
    return !costLimitMin || !costLimitMax || (Number.isSafeInteger(cost) && cost >= costLimitMin && cost <= costLimitMax);
  }

  function startWaiting() {
    stopWaitingText?.();
    const stopText = animateWaitingText(get('#lobby-match-host-message'), hostDescription.textContent, roomArt.animation);
    // MatchWaitingView calls Unlight.dummyClick on every pass so a long wait never counts as idle time.
    noteOperation();
    const keepAwake = setInterval(noteOperation, 1000);
    stopWaitingText = () => {
      stopText();
      clearInterval(keepAwake);
      noteOperation();
    };
  }

  async function joinRoom() {
    const room = selectedRoom();
    if (view.dataset.phase !== 'rooms' || drawerOpen() || warningOpen || !receipt || !canJoin(room)) return;
    playBackClick();
    if (!allowsDeckCost()) {
      warn('警告', '牌組COST與此區規定不合，所以無法進房。', join);
      return;
    }
    if (session.initialData.selectedDeck?.cards.length !== (room.rule === 0 ? 1 : 3)) {
      warn('警告', '牌組張數不同', join);
      return;
    }
    const scope = AbortSignal.any([attempt.signal, lifetime]);
    const opened = receipt;
    setPhase('joining');
    startWaiting();
    hostWait.focus({ preventScroll: true });
    let admitted;
    try {
      admitted = await session.joinMatchRoom(room.id, { signal: scope });
    } catch (error) {
      if (scope.aborted || opened !== receipt || handedOff || error.kind === 'match-room-uncertain') return;
      setPhase('rooms');
      updateRoomList(opened.readRooms?.() ?? opened.rooms);
      const focus = join.hidden ? roomTitle : join;
      focus.focus({ preventScroll: true });
      warn('警告', roomRejections[error.code] ?? '無法進入此房間', focus);
      return;
    }
    if (scope.aborted || opened !== receipt || handedOff) return;
    setPhase('guest-wait');
    const updatedRooms = opened.readRooms?.() ?? roomRows.map(item => item.id === admitted.id ? admitted : item);
    updateRoomList(updatedRooms);
  }

  function showCreate() {
    if (view.dataset.phase !== 'rooms' || create.hidden || !roomArt?.create || drawerOpen() || warningOpen || !receipt) return;
    if (!allowsDeckCost()) {
      warn('警告', '牌組COST與此區規定不合，所以無法編排。', create);
      return;
    }
    setPhase('create');
    nameInput.focus({ preventScroll: true });
  }

  function cancelDraft() {
    if (view.dataset.phase !== 'create' || warningOpen) return;
    stageChoice.close();
    ruleChoice.close();
    setPhase('rooms');
    create.focus({ preventScroll: true });
  }

  async function createRoom(event) {
    event.preventDefault();
    if (!receipt || view.dataset.phase !== 'create' || warningOpen) return;
    const rule = ruleChoice.value();
    const { selectedDeck } = session.initialData;
    if (selectedDeck?.cards.length !== (rule === 0 ? 1 : 3)) {
      warn('情報', createRuleWarning, submit);
      return;
    }
    const opened = receipt;
    const scope = AbortSignal.any([attempt.signal, lifetime]);
    stageChoice.close();
    ruleChoice.close();
    setPhase('creating');
    let created;
    try {
      created = await session.createMatchRoom({ name: nameInput.value, stage: stageChoice.value(), rule }, { signal: scope });
    } catch (error) {
      if (scope.aborted || opened !== receipt || error.kind === 'match-room-uncertain') return;
      setPhase('rooms');
      create.focus({ preventScroll: true });
      warn('警告', roomRejections[error.code] ?? '無法創建對戰室。', create);
      return;
    }
    if (scope.aborted || opened !== receipt) return;
    hosting = created;
    view.dataset.hostRoomId = String(created.id);
    setPhase('hosting');
    hostCancel.focus({ preventScroll: true });
    startWaiting();
    playQuestBattleEffect('lobby-choice', scope);
    setRoomSelection(created);
    updateRoomList(opened.readRooms?.() ?? [created]);
  }

  // MatchView#pushRoomWatchButtonHandler disables the hall and shows WatchConfirmPanel for the selected room.
  function showWatchConfirm() {
    if (view.dataset.phase !== 'rooms' || drawerOpen() || warningOpen || !receipt || !canWatch(selectedRoom())) return;
    setPhase('watch-confirm');
    watchYes.focus({ preventScroll: true });
  }

  function closeWatchConfirm() {
    if (view.dataset.phase !== 'watch-confirm') return;
    setPhase('rooms');
    (watchButton.hidden ? roomTitle : watchButton).focus({ preventScroll: true });
  }

  // MatchView#roomWatchStartHandler acts only while the room is still full; WatchWaitingView shows the waiting panel.
  async function startWatch() {
    const room = selectedRoom();
    if (view.dataset.phase !== 'watch-confirm' || !receipt || !room?.players[1]) return;
    const opened = receipt;
    const connectionSignal = AbortSignal.any([attempt.signal, lifetime]);
    hostDescription.textContent = roomArt.watchText;
    setPhase('watching');
    startWaiting();
    hostCancel.focus({ preventScroll: true });
    let watched;
    try {
      watched = await session.watchMatchRoom(room.id, { signal: connectionSignal });
    } catch {
      if (connectionSignal.aborted || opened !== receipt) return;
      // WatchCtrl#watchCancelSuccess: the panel closes and MatchView enables the hall again.
      hostDescription.textContent = roomArt.waitingText;
      setPhase('rooms');
      updateRoomList(opened.readRooms?.() ?? roomRows);
      roomTitle.focus({ preventScroll: true });
      return;
    }
    if (connectionSignal.aborted || opened !== receipt) return;
    hostDescription.textContent = roomArt.waitingText;
    void handOff(opened, watched, connectionSignal, selectedChannel(), () => session.returnFromMatchWatch, { awaitDuel: false });
  }

  function cancelWatch() {
    if (view.dataset.phase !== 'watching' || !session.cancelMatchWatch?.()) return;
    playBackClick();
    setPhase('watch-cancelling');
  }

  // MatchView.pushQuickStartButtonHandler: the deck arrows stop, the channel's cost limit is checked, the deck size picks
  // the rule and RadderWaitingView shows the shared WaitingPanel. The click listener comes back 3 s after a press.
  async function startQuick() {
    if (view.dataset.phase !== 'rooms' || quick.hidden || drawerOpen() || warningOpen || !receipt || !session.startQuickMatch
        || performance.now() - quickPressedAt < 3000) return;
    if (!allowsDeckCost()) {
      warn('警告', '牌組COST與此區規定不合，所以無法入場。', quick);
      return;
    }
    const opened = receipt;
    const scope = AbortSignal.any([attempt.signal, lifetime]);
    let wait;
    try {
      wait = session.startQuickMatch(session.initialData.selectedDeck?.cards.length === 3 ? 1 : 0, { signal: scope });
    } catch {
      return;
    }
    quickPressedAt = performance.now();
    hostDescription.textContent = roomArt.waitingText;
    setPhase('quick-wait');
    startWaiting();
    hostCancel.focus({ preventScroll: true });
    const result = await wait.ended;
    if (scope.aborted || opened !== receipt || handedOff) return;
    // MatchView.connection: the wait ended without a duel, so the hall takes clicks again with no join or watch button.
    setPhase('rooms');
    updateRoomList(opened.readRooms?.() ?? roomRows);
    join.hidden = watchButton.hidden = true;
    quick.focus({ preventScroll: true });
    // MatchServer.scErrorNo: the panel goes and BaseCtrl.errorAlert names the error.
    if (result.kind === 'rejected') warn('警告', roomRejections[result.code] ?? '無法進入此房間', quick);
  }

  // WaitingPanel.cancelHandler plays the click on every press; only the first one reaches cs_quickmatch_cancel.
  function cancelQuick() {
    if (view.dataset.phase !== 'quick-wait') return;
    playBackClick();
    session.cancelQuickMatch?.();
  }

  async function cancelHost() {
    if (view.dataset.phase !== 'hosting' || !receipt || !hosting || warningOpen) return;
    const opened = receipt;
    const scope = AbortSignal.any([attempt.signal, lifetime]);
    playBackClick();
    setPhase('cancelling');
    try {
      await session.cancelMatchRoom({ signal: scope });
    } catch (error) {
      if (scope.aborted || opened !== receipt || error.kind === 'match-room-uncertain') return;
      setPhase('hosting');
      hostCancel.focus({ preventScroll: true });
      warn('警告', roomRejections[error.code] ?? '無法關閉對戰室。', hostCancel);
      return;
    }
    finishHosting(opened);
  }

  listen(create, 'click', showCreate);
  listen(quick, 'click', () => { void startQuick(); });
  listen(deckBack, 'click', () => { void changeDeck(-1); });
  listen(deckNext, 'click', () => { void changeDeck(1); });
  listen(join, 'click', () => { void joinRoom(); });
  listen(createDialog, 'submit', event => { void createRoom(event); });
  listen(createCancel, 'click', cancelDraft);
  listen(hostCancel, 'click', () => {
    if (view.dataset.phase === 'watching') cancelWatch();
    else if (view.dataset.phase === 'quick-wait') cancelQuick();
    else void cancelHost();
  });
  listen(watchButton, 'click', showWatchConfirm);
  listen(watchYes, 'click', () => { void startWatch(); });
  listen(watchNo, 'click', closeWatchConfirm);
  listen(nameInput, 'keydown', event => {
    if (event.key !== 'Enter' || event.isComposing) return;
    event.preventDefault();
    stagePicker.focus({ preventScroll: true });
  });
  listen(nameInput, 'input', () => {
    if (!/[",]/.test(nameInput.value)) return;
    const caret = nameInput.value.slice(0, nameInput.selectionStart).replace(/[",]/g, '').length;
    nameInput.value = nameInput.value.replace(/[",]/g, '');
    nameInput.setSelectionRange(caret, caret);
  });

  function loadRoomArt(art) {
    if (!art.roomWaiting) return;
    const waiting = art.roomWaiting;
    place(hostWait, waiting.panel.box);
    place(hostCancel, waiting.cancel.box);
    place(get('#lobby-match-host-message'), waiting.textBox);
    hostDescription.textContent = waiting.text;
    const canCreate = Boolean(art.roomCreate && session.createMatchRoom && session.cancelMatchRoom);
    const canGuestJoin = Boolean(art.buttons.roomJoin && session.joinMatchRoom);
    const canWatchRoom = Boolean(art.buttons.roomWatch && art.watchConfirm && session.watchMatchRoom && session.returnFromMatchWatch);
    roomArt = { row: art.roomRow, preview: art.roomPreview, animation: waiting.animation, create: canCreate, join: canGuestJoin,
      watch: canWatchRoom, waitingText: waiting.text, watchText: art.watchConfirm?.waitingText };
    if (canGuestJoin) skin(join, art.buttons.roomJoin);
    if (canWatchRoom) {
      skin(watchButton, art.buttons.roomWatch);
      const confirm = art.watchConfirm;
      place(watchConfirm, confirm.panel.box);
      get('#lobby-match-watch-title').textContent = confirm.title;
      const message = get('#lobby-match-watch-message');
      message.textContent = confirm.text;
      place(message, confirm.textBox);
      place(watchYes, confirm.buttons.yes.box);
      place(watchNo, confirm.buttons.no.box);
    }
    if (!canCreate) return;
    const config = art.roomCreate;
    place(createDialog, config.panel.box);
    createDialog.querySelector('h2').textContent = config.labels.title;
    const { name, stage, rule } = config.fields;
    nameInput.defaultValue = name.initialValue;
    nameInput.maxLength = name.maxLength;
    place(nameInput, name.box);
    place(stagePicker, stage.box);
    place(rulePicker, rule.box);
    for (const [field, label] of [[name, createDialog.querySelector('label')],
      [stage, get('#lobby-match-stage-label')], [rule, get('#lobby-match-rule-label')]]) {
      place(label, [...field.labelAt, 85, 20]);
    }
    place(submit, config.buttons.ok.box);
    place(createCancel, config.buttons.cancel.box);
    const cost = get('#lobby-match-create-cost');
    place(cost, config.heartLabel);
    createDialog.append(sprite(document, config.heart));
    for (const [field, list] of [[stage, get('#lobby-match-stage-options')], [rule, get('#lobby-match-rule-options')]]) {
      const [x, y, width] = field.box;
      const { rows, rowHeight, anchorY } = field.dropdown;
      place(list, [x, y + anchorY + 1, width, rows * rowHeight]);
      list.style.setProperty('--match-option-height', `${rowHeight}px`);
    }
    stageChoice = mountRoomPicker(stagePicker, get('#lobby-match-stage-options'), stage.label, config.stages, null, lifetime);
    ruleChoice = mountRoomPicker(rulePicker, get('#lobby-match-rule-options'), rule.label, config.rules.map(({ label }) => label),
      ruleIndex => { cost.textContent = `x${config.rules[ruleIndex].ap}`; }, lifetime);
  }

  function paintAvatar(avatar) {
    const { point, win, lose, draw } = avatar;
    get('#lobby-match-battle-point').textContent = Number.isSafeInteger(point) ? `BattlePoint  ${point}` : '';
    get('#lobby-match-battle-record').textContent = [win, lose, draw].every(Number.isSafeInteger)
      ? `${win} win  ${lose} lose  ${draw} draw` : '';
    const { selectedDeck, deckChoices } = session.initialData;
    const deck = deckChoices?.find(({ index }) => index === selectedDeck?.index);
    get('#lobby-match-deck-label').textContent = selectedDeck ? `No.${selectedDeck.index}    ${selectedDeck.name}` : '';
    get('#lobby-match-deck-cost').textContent = Number.isSafeInteger(deck?.cost) ? `cost ${deck.cost}` : '';
    const count = Math.min(10, deckChoices?.length ?? 0);
    const index = deckChoices?.findIndex(({ index }) => index === selectedDeck?.index) ?? -1;
    const indicator = `${count}:${index}`;
    if (indicator !== deckIndicator) {
      deckIndicator = indicator;
      const layers = [deckArt.deckVolume?.[count - 1], deckArt.deckPosition?.[index < 0 ? -1 : count - index - 1]];
      get('.match-deck-index').replaceChildren(...layers.filter(Boolean).map(layer => sprite(document, layer)));
    }
    if (selectedDeck !== deckShown) {
      deckShown = selectedDeck;
      deckScope?.abort();
      deckScope = new AbortController();
      void paintDeckCards(selectedDeck, get('.match-deck-cards'), session, AbortSignal.any([lifetime, deckScope.signal]));
    }
  }

  function paintChannels(channels, descriptor) {
    for (const [index, channel] of channels.slice(0, channelLimit).entries()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.id = `lobby-match-channel-${channel.id}`;
      button.className = 'match-channel';
      button.disabled = !channel.available;
      button.dataset.sourceState = channel.state === 0 ? 'open' : 'closed';
      button.setAttribute('aria-label', channel.name);
      skin(button, descriptor, index % 2 ? 191 : 15, 55 + 55 * Math.floor(index / 2));
      const frame = crowdedFrame(channel.count, channel.max);
      const capacity = descriptor.capacity?.[frame - 1];
      if (capacity) {
        const [x, y] = descriptor.hit;
        const meter = sprite(document, { ...capacity, x: capacity.x - x, y: capacity.y - y });
        meter.classList.add('match-channel-capacity');
        button.append(meter);
      }
      const name = document.createElement('span');
      name.className = 'match-channel-name';
      name.textContent = channel.name;
      const caption = document.createElement('span');
      caption.className = 'match-channel-caption';
      caption.textContent = channel.caption;
      caption.hidden = channel.state !== 0;
      button.append(name, caption);
      channelList.append(button);
      if (channel.available) listen(button, 'click', () => { void enter(channel, button); });
    }
  }

  async function load() {
    const channels = typeof session.readMatchChannels === 'function'
      ? session.readMatchChannels({ signal: lifetime }).then(rows => ({ rows }), () => ({ error: true }))
      : Promise.resolve({ error: true });
    const response = await fetch(artwork + 'index.json', {
      redirect: 'error', signal: AbortSignal.any([lifetime, AbortSignal.timeout(5000)]),
    });
    if (!response.ok) throw new Error('Match artwork unavailable');
    const art = await response.json();
    if (lifetime.aborted) return;
    deckArt = art.layers;
    loadRoomArt(art);
    for (const [layer, parent] of Object.entries({ lobby: '.match-backdrop', channel: '.match-channel-art', rooms: '.match-room-art' })) {
      get(parent).append(sprite(document, art.layers[layer]));
    }
    get('.match-deck-case').append(sprite(document, art.layers.deckCase));
    skin(channelBack, art.buttons.channelBack);
    skin(create, art.buttons.create);
    skin(quick, art.buttons.quick);
    skin(chatSend, art.buttons.chatSend);
    for (const [key, parent] of Object.entries({ pageBack: '.match-room-art', pageNext: '.match-room-art' })) {
      if (art.buttons[key]) get(parent).append(sprite(document, art.buttons[key].up));
    }
    skin(deckBack, art.buttons.deckBack);
    skin(deckNext, art.buttons.deckNext);
    const avatar = mountAvatarLayer(get('.avatar-layer'), { session, signal: lifetime, idPrefix: 'lobby-match' });
    void prepareLobbyArt(view, lifetime);
    paintAvatar(session.initialData.avatar);
    session.subscribeAvatar?.(paintAvatar, { signal: lifetime });
    const { rows, error } = await channels;
    if (lifetime.aborted) return;
    if (rows) paintChannels(rows, art.buttons.channel);
    await Promise.all([avatar, ...Array.from(view.querySelectorAll('.match-art'), image => image.decode())]);
    if (!lifetime.aborted) setPhase(error ? 'error' : 'channels', error ? '無法讀取頻道列表。' : '');
  }

  lifetime.addEventListener('abort', () => {
    const connected = Boolean(attempt || receipt);
    stopWaitingText?.();
    clearChannel();
    if (connected && !handedOff) void session.leaveMatchChannel().catch(() => {});
  }, { once: true });

  return {
    ready: load(),
    dispose() {
      controller.abort();
      view.remove();
    },
  };
}
