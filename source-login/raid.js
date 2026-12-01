import { mountAvatarLayer } from './avatar-layer.js';
import { readCharacterNextGrowth } from './character-card-next.js';
import { renderCharacterCard } from './character-card.js';
import { battleProfoundCount } from '/raid-data.js';

const artwork = '/source-login/raid-art/';
// QuestDeck places the tray 100 px left of its clip origin and the three cards inside it.
const deckCase = { url: '/source-login/quest-art/quest-deck-case.png', x: -100, y: 0, width: 329, height: 156 };
const deckCard = { x: -72, y: 20, stepX: 89, width: 84, height: 120 };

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
    <div class="raid-map" aria-hidden="true"></div>
    <section class="raid-list" aria-label="持有的渦">
      <div class="raid-list-art" aria-hidden="true"></div>
      <ol id="lobby-raid-list"></ol>
      <button id="lobby-raid-sort-time" type="button" aria-label="依剩餘時間排序" aria-pressed="false"></button>
      <button id="lobby-raid-sort-name" type="button" aria-label="依發現者排序" aria-pressed="false"></button>
      <button id="lobby-raid-sort-rare" type="button" aria-label="依稀有度排序" aria-pressed="false"></button>
      <button id="lobby-raid-list-back" type="button" aria-label="上一頁" hidden></button>
      <button id="lobby-raid-list-next" type="button" aria-label="下一頁" hidden></button>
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
    paintCount();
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
  back.disabled = false;

  lifetime.addEventListener('abort', () => {
    window.clearTimeout(chatTimer);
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
