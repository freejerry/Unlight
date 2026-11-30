import { mountAvatarLayer, prepareLobbyArt } from './avatar-layer.js';
import { playBackClick, playQuestBattleEffect } from './bgm.js';
import { readCharacterNextGrowth } from './character-card-next.js';
import { renderCharacterCard } from './character-card.js';
import { bindLobbyFriendIndicator } from './lobby.js';
import { mountLobbyFriend } from './lobby-friend.js';
import { mountLobbyItem } from './lobby-item.js';
import { mountLobbyRecord } from './lobby-record.js';

const artwork = '/source-login/match-art/';
const channelLimit = 14;
const roomLimit = 8;
const rankedRule = 4;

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

async function paintDeckCards(deck, holder, session, signal) {
  holder.replaceChildren();
  const cards = deck?.cards.filter(({ position }) => position >= 0 && position < 3) ?? [];
  if (!cards.length) return;
  const ids = new Set(cards.map(({ cardId }) => cardId));
  try {
    const query = new URLSearchParams({ ids: [...ids].join(',') });
    const response = await fetch(`/api/deck-character-catalog?${query}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(3500)]),
    });
    if (!response.ok) return;
    const { cards: definitions } = await response.json();
    if (signal.aborted || !Array.isArray(definitions)) return;
    const byId = new Map(definitions.map(card => [card.id, card]));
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

export function mountMatch(host, { session, signal, onBack, onFriendSearchInvalid, onFriendConfirm, onFriendError }) {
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
      <span class="match-room-page" aria-hidden="true">1/1</span>
      <div class="match-room-actions">
        <button id="lobby-match-create-room" type="button" aria-label="創建對戰室" aria-disabled="true" tabindex="-1" hidden></button>
        <button id="lobby-match-quick" type="button" aria-label="快速比賽" aria-disabled="true" tabindex="-1" hidden></button>
      </div>
    </div>
    <section class="match-chat" aria-label="頻道聊天" data-connected="false">
      <button class="match-chat-channel" type="button" disabled>Ch:A</button>
      <p id="lobby-match-chat-message" role="log"></p>
      <input class="match-chat-input" aria-label="訊息" disabled>
    </section>
    <div class="avatar-layer"></div>
    <div class="match-deck" aria-label="目前牌組">
      <div class="match-deck-case" aria-hidden="true"></div>
      <div class="match-deck-cards"></div>
      <p id="lobby-match-deck-label"></p>
      <p id="lobby-match-deck-cost"></p>
      <div class="match-deck-index" aria-hidden="true"></div>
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
    <p class="match-status" role="status" hidden></p>`;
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
  const create = get('#lobby-match-create-room');
  const quick = get('#lobby-match-quick');
  const status = get('.match-status');
  const recordTrigger = get('.source-record-open');
  const friendTrigger = get('.source-friend-open');
  const itemTrigger = get('.source-item-open');
  const listen = (node, event, handler) => node.addEventListener(event, handler, { signal: lifetime });
  let attempt;
  let receipt;
  let deckShown;
  let deckScope;
  let deckArt;
  let deckIndicator = '';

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
  bindLobbyFriendIndicator(friendTrigger, { session, signal: lifetime });

  function setPhase(phase, message = '') {
    view.dataset.phase = phase;
    selector.hidden = !['channels', 'error'].includes(phase);
    rooms.hidden = phase !== 'rooms';
    cancelEntry.hidden = phase !== 'entering';
    channelBack.disabled = phase !== 'rooms';
    back.disabled = ['loading', 'leaving'].includes(phase);
    for (const trigger of [recordTrigger, friendTrigger, itemTrigger]) trigger.disabled = !canOpenDrawer();
    status.textContent = message;
    status.hidden = !message;
  }

  function clearChannel() {
    attempt?.abort();
    attempt = undefined;
    receipt = undefined;
    delete view.dataset.channelId;
    chat.dataset.connected = 'false';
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
      if (opened.chat.message) chatMessage.append(chatMessage.textContent ? '\n' : '', opened.chat.message);
      chatMessage.scrollTop = chatMessage.scrollHeight;
      const page = get('.match-room-page');
      page.textContent = `1/${Math.max(1, Math.ceil(opened.rooms.length / roomLimit))}`;
      for (const room of opened.rooms.slice(0, roomLimit)) {
        const row = document.createElement('li');
        row.dataset.roomId = String(room.id);
        row.textContent = room.name;
        roomList.append(row);
      }
      create.hidden = matching.rule === rankedRule;
      quick.hidden = matching.rule !== rankedRule;
      setPhase('rooms');
      roomTitle.focus({ preventScroll: true });
      void opened.closed.then(reason => {
        if (reason === 'network' && receipt === opened && !lifetime.aborted) {
          void leave({ focus: button, message: '頻道連線已中斷。' });
        }
      });
    } catch {
      if (!connectionSignal.aborted) void leave({ focus: button, message: '無法進入頻道。' });
    }
  }

  function selectedChannel() {
    return get(`#lobby-match-channel-${view.dataset.channelId}`);
  }

  listen(back, 'click', () => { if (!drawerOpen()) void leave({ lobby: true }); });
  listen(channelBack, 'click', () => { if (!drawerOpen()) void leave({ returnToSelector: true, focus: selectedChannel() }); });
  listen(cancelEntry, 'click', () => { void leave({ returnToSelector: true, focus: selectedChannel() }); });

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
    for (const [layer, parent] of Object.entries({ lobby: '.match-backdrop', channel: '.match-channel-art', rooms: '.match-room-art' })) {
      get(parent).append(sprite(document, art.layers[layer]));
    }
    get('.match-deck-case').append(sprite(document, art.layers.deckCase));
    skin(channelBack, art.buttons.channelBack);
    skin(create, art.buttons.create);
    skin(quick, art.buttons.quick);
    for (const [key, parent] of Object.entries({ pageBack: '.match-room-art', pageNext: '.match-room-art',
      deckBack: '.match-deck', deckNext: '.match-deck', chatSend: '.match-chat' })) {
      if (art.buttons[key]) get(parent).append(sprite(document, art.buttons[key].up));
    }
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
    clearChannel();
    if (connected) void session.leaveMatchChannel().catch(() => {});
  }, { once: true });

  return {
    ready: load(),
    dispose() {
      controller.abort();
      view.remove();
    },
  };
}
