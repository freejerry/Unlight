import { mountLobbyRanking } from './lobby-ranking.js';
import { readNews } from '/news.js';
import { currentNews, hasPendingNews, reloadNews, takePendingNews, watchPendingNews } from './news-feed.js';
import { mountLobbySerial } from './lobby-serial.js';
import { mountAvatarLayer, prepareLobbyArt } from './avatar-layer.js';
import { playBackClick, playLobbyClick, playQuestBattleEffect } from './bgm.js';
import { mountLobbyAchievementNotices } from './lobby-achievement.js';
import { mountFlexScrollBar } from './flex-scrollbar.js';
import { attachFlexToolTip } from './flex-tooltip.js';
import { mountLobbyItem } from './lobby-item.js';
import { focusForKeyboard, openDialog } from './input-focus.js';
import { artUrl } from './hd-art.js';
import { hasLobbyEntryMotion, lobbyEntryArt } from './lobby-entry-motion.js';

const entryArt = symbol => lobbyEntryArt(symbol, artUrl(`/source-login/lobby-art/hover/${symbol}-up.png`));
const ENTRY_FADE_MS = 2000;

const layout = `
  <section id="lobby-view" class="source-lobby lobby-stage" aria-labelledby="lobby-title">
    <h1 id="lobby-title" class="sr-only" tabindex="-1">大廳</h1>
    <!-- LobbyView.as: PRIO_BG, PRIO_CHARA, PRIO_AVATAR, PRIO_ENTRANCE. -->
    <div class="lobby-backdrop" data-source="entrance_bg.swf" aria-hidden="true"></div>
    <div class="art-slot standing-character"></div>
    <div class="avatar-layer"></div>
    <div id="lobby-entries" class="entrance-layer" role="group" aria-label="大廳入口">
      <!-- Entrance.initSaleMC: the entrance SWF's sale ribbon with the discount and remaining-time Labels. -->
      <div class="lobby-sale" role="status" hidden>
        <img class="lobby-sale-ribbon" src="/source-login/lobby-art/sale.png" width="192" height="24" alt="" />
        <span class="lobby-sale-discount" aria-hidden="true"></span>
        <span class="lobby-sale-rest" aria-hidden="true"></span>
      </div>
      <!-- EntranceSet.as binds these instance names from the TCN entrance SWF. -->
      <ul class="top-entries" aria-label="館舍入口">
        <li data-symbol="btn_i">${entryArt('btn_i')}<button id="lobby-shop-open" class="source-lobby-hall-entry" type="button" aria-label="商店"></button></li>
        <li data-symbol="btn_j">${entryArt('btn_j')}<button id="lobby-darkroom-open" class="source-lobby-hall-entry" type="button" aria-label="暗房"></button></li>
        <li data-symbol="btn_g">${entryArt('btn_g')}<button id="lobby-deck-open" class="source-lobby-hall-entry" type="button" aria-label="牌組"></button></li>
        <li data-symbol="btn_e">${entryArt('btn_e')}<button id="lobby-main-item-open" class="source-lobby-hall-entry" type="button" aria-label="道具"></button></li>
        <li data-symbol="btn_c">${entryArt('btn_c')}<button id="lobby-library-open" class="source-lobby-hall-entry" type="button" aria-label="圖書館"></button></li>
      </ul>
      <ul class="play-entries" aria-label="遊戲入口">
        <li class="duel" data-symbol="btn_f">${entryArt('btn_f')}<button id="lobby-match-open" class="source-lobby-hall-entry" type="button" aria-label="對戰"></button></li>
        <li class="quest" data-symbol="btn_b">
          ${entryArt('btn_b')}
          <button id="lobby-quest-load" class="source-lobby-quest-entry" type="button" aria-label="任務"></button>
        </li>
        <li class="raid" data-symbol="btn_k">${entryArt('btn_k')}<button id="lobby-raid-open" class="source-lobby-hall-entry" type="button" aria-label="襲擊"></button></li>
      </ul>
      <ul class="utility-entries" aria-label="輔助入口">
        <li class="options" data-symbol="btn_h">
          ${entryArt('btn_h')}
          <button id="lobby-option-open" class="source-lobby-option-entry" type="button" aria-label="設定"></button>
        </li>
        <li class="tutorial" data-symbol="btn_d">${entryArt('btn_d')}<button id="lobby-tutorial-open" class="source-lobby-hall-entry" type="button" aria-label="遊戲教學"></button></li>
        <li class="serial"><button id="lobby-serial-open" class="source-lobby-hall-entry" type="button" aria-label="虛擬寶物序號輸入">虛擬寶物<br>序號輸入</button></li>
        <li><button id="lobby-ranking-open" class="source-lobby-hall-entry" type="button" aria-label="排行榜" aria-haspopup="dialog" disabled>排行榜</button></li>
        <li><button id="lobby-info-open" class="source-lobby-hall-entry" type="button" lang="en" aria-label="INFO 最新消息" aria-haspopup="dialog" aria-controls="lobby-news" disabled>INFO</button></li>
      </ul>
    </div>
    <button id="lobby-record-open" class="source-record-open" type="button" aria-label="成就" disabled></button>
    <button id="lobby-friend-open" class="source-friend-open" type="button" aria-label="好友名單" disabled></button>
    <button id="lobby-item-open" class="source-item-open" type="button" aria-label="道具" aria-haspopup="dialog" disabled></button>
    <dialog id="lobby-ranking-dialog" aria-labelledby="lobby-ranking-title">
      <header class="lobby-ranking-heading">
        <h2 id="lobby-ranking-title" lang="en">Ranking</h2>
        <form method="dialog"><button id="lobby-ranking-close" type="submit" aria-label="關閉排行榜">×</button></form>
      </header>
      <div class="lobby-ranking-slot"></div>
    </dialog>
    <dialog id="lobby-news" class="lobby-notice" aria-labelledby="lobby-news-title" data-state="loading">
      <h2 id="lobby-news-title" class="lobby-notice-title">更新情報</h2>
      <div class="lobby-notice-body">
        <img class="lobby-notice-portrait" src="/source-login/lobby-achievement-art/braw.png" width="99" height="248" alt="" />
        <div class="lobby-notice-copy">
          <p id="lobby-news-status" role="status" aria-atomic="true">正在讀取最新消息…</p>
          <div class="lobby-notice-scroll-box">
            <div id="lobby-news-content" class="lobby-notice-scroll" role="region" aria-labelledby="lobby-news-title" tabindex="0" hidden></div>
            <div id="lobby-news-scroll" class="flex-scrollbar" aria-hidden="true"></div>
          </div>
        </div>
      </div>
      <form method="dialog" class="lobby-notice-actions">
        <button id="lobby-news-close" class="lobby-notice-ok" type="submit" lang="en">OK</button>
      </form>
    </dialog>
  </section>`;

const defaultFavorite = {
  file: 'favorite.png', source: 'standchara01.swf', name: '艾伯李斯特', x: 0, y: 206, width: 295, height: 458,
};
// Deliberately not the Flash layout (user decision, 2026-12-02). A Flash TextField only ends a line at </p> and
// </li>, so the original news, which leaves body text outside its paragraphs, runs each body on from the heading
// before it and puts the next heading on the body's last line, and condenseWhite folds a multi-line <li> into one
// item. Here every paragraph is its own block with its own alignment, loose text is a left-aligned block of its
// own, and each source line of an <li> is one item. Source line ends inside a block are kept as line ends.
function newsBlocks(news) {
  const blocks = document.createDocumentFragment();
  let loose = null;
  const block = (className) => {
    const target = blocks.appendChild(document.createElement('div'));
    if (className) target.className = className;
    return target;
  };
  const items = (item) => {
    let bullet = null;
    const walk = (parent, chain) => {
      for (const node of parent.childNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          if (node.localName === 'br') bullet?.append(node.cloneNode(false));
          else walk(node, [...chain, node]);
          continue;
        }
        for (const [index, text] of node.data.split('\n').entries()) {
          if (index) bullet = null;
          if (!text.trim() && !bullet) continue;
          bullet ??= block('lobby-news-bullet');
          // Formatting that spans several source lines is repeated on each item.
          chain.reduce((target, wrapper) => target.appendChild(wrapper.cloneNode(false)), bullet).append(text);
        }
      }
    };
    walk(item, []);
  };
  const walk = (parent) => {
    for (const node of [...parent.childNodes]) {
      const tag = node.nodeType === Node.ELEMENT_NODE ? node.localName : null;
      if (tag === 'ul' || tag === 'ol') { loose = null; walk(node); }
      else if (tag === 'li') { loose = null; items(node); }
      else if (tag === 'p') {
        loose = null;
        if (!node.textContent.trim()) continue;
        const target = block();
        if (node.style.textAlign) target.style.textAlign = node.style.textAlign;
        target.append(...node.childNodes);
      } else if (tag || loose || node.data.trim()) (loose ??= block()).append(node);
    }
  };
  walk(news);
  // The author's line ends are line ends (CSS pre-line), as in the two-line welcome heading; indentation, blank
  // lines and the line ends around a block's tags are not.
  for (const target of blocks.children) {
    const texts = [];
    const iterator = document.createNodeIterator(target, NodeFilter.SHOW_TEXT);
    for (let node = iterator.nextNode(); node; node = iterator.nextNode()) {
      node.data = node.data.replace(/\s*\n\s*/g, '\n');
      texts.push(node);
    }
    while (texts.length && !texts[0].data.trim()) texts.shift().data = '';
    while (texts.length && !texts.at(-1).data.trim()) texts.pop().data = '';
    if (texts.length) {
      texts[0].data = texts[0].data.trimStart();
      texts.at(-1).data = texts.at(-1).data.trimEnd();
    }
  }
  return blocks;
}

function fillNews(panel, xmlText) {
  const status = panel.querySelector('#lobby-news-status');
  const content = panel.querySelector('#lobby-news-content');
  let blocks;
  let state = 'loading';
  let message = '正在讀取最新消息…';
  if (xmlText != null) {
    try {
      const news = readNews(xmlText);
      if (news.textContent.trim()) blocks = newsBlocks(news);
      state = blocks ? 'ready' : 'empty';
      message = blocks ? '最新消息已載入。' : '目前沒有最新消息。';
    } catch {
      state = 'error';
      message = '暫時無法讀取最新消息。';
    }
  }
  content.replaceChildren(blocks ?? '');
  content.hidden = !blocks;
  panel.dataset.state = state;
  status.textContent = message;
  status.classList.toggle('sr-only', Boolean(blocks));
}

export function bindLobbyFriendIndicator(trigger, { session, signal }) {
  session.subscribeLobbyFriendRequests?.(pending => {
    trigger.dataset.pending = String(pending);
    if (pending) trigger.setAttribute('aria-description', '有待確認的好友申請');
    else trigger.removeAttribute('aria-description');
  }, { signal });
}

function mountLobbyFavorite(view, session, signal) {
  const stand = view.querySelector('.standing-character');
  const backdrop = view.querySelector('.lobby-backdrop');
  const menu = view.querySelector('.top-entries');
  const utilities = view.querySelector('.utility-entries');
  const modes = view.querySelector('.play-entries');
  const art = new URL('./lobby-art/', import.meta.url);
  const reducedMotion = view.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)');
  const catalogue = fetch(new URL('favorite-stands.json', art), {
    redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  }).then(response => response.ok ? response.json() : null).catch(() => null);
  let choice;
  let revision = 0;
  let entrance;
  let selectedPortrait;
  const fit = () => {
    if (!selectedPortrait || !menu.offsetHeight || !modes.offsetWidth) return;
    const heightRatio = Number.parseFloat(getComputedStyle(view).getPropertyValue('--lobby-favorite-height-ratio')) || .9;
    const compact = backdrop.offsetWidth < 1100;
    // On a compact stage the portrait continues behind the upper-left controls and the empty corners of the round buttons.
    const left = compact ? backdrop.offsetLeft + 8 : utilities.offsetLeft + utilities.offsetWidth + 12;
    const right = modes.offsetLeft - modes.offsetWidth / 2 - 12 + (compact ? modes.offsetWidth / 4.36 : 0);
    const availableWidth = Math.max(1, right - left);
    const availableHeight = view.clientHeight - menu.offsetTop - menu.offsetHeight;
    const scale = Math.min(availableHeight * heightRatio / selectedPortrait.height, availableWidth / selectedPortrait.width);
    stand.style.left = `${left + (availableWidth - selectedPortrait.width * scale) / 2 - selectedPortrait.x * scale}px`;
    stand.style.scale = String(scale);
    stand.style.translate = `0 ${(680 - selectedPortrait.y - selectedPortrait.height) * scale}px`;
  };
  const resize = new ResizeObserver(fit);
  resize.observe(backdrop);
  resize.observe(menu);
  resize.observe(utilities);
  resize.observe(modes);
  signal.addEventListener('abort', () => resize.disconnect(), { once: true });

  async function paint() {
    const assets = await catalogue;
    if (signal.aborted) return;
    // Older profiles omit the favorite extension. Avatar's authored default is Evarist.
    const characterId = session.initialData.avatar?.favoriteCharaId ?? 1;
    const costume = assets?.characters?.[characterId] ?? (characterId === 1 ? defaultFavorite : null);
    const portrait = session.readLibraryResultPortraits?.()?.[characterId];
    const base = portrait === 1 && costume?.result ? costume.result : costume;
    const key = `${characterId}:${base?.file ?? ''}`;
    if (key === choice) return;
    choice = key;
    const request = ++revision;
    entrance?.cancel();
    stand.replaceChildren();
    selectedPortrait = undefined;
    stand.dataset.characterId = String(characterId);
    delete stand.dataset.source;
    if (!base) {
      stand.dataset.state = characterId === 0 ? 'empty' : 'unavailable';
      return;
    }

    // Blau's stance picks a nested frame on load. Each authored frame is equally likely.
    const frame = base.poseOrder?.[Math.floor(Math.random() * base.poseOrder.length)];
    const pose = base.poses?.[frame];
    const selected = pose ? { ...base, ...pose } : base;
    stand.dataset.state = 'loading';
    const image = view.ownerDocument.createElement('img');
    image.src = new URL(selected.file, art).href;
    image.alt = costume.name;
    image.draggable = false;
    Object.assign(image.style, {
      left: `${selected.x}px`, top: `${selected.y}px`,
      width: `${selected.width}px`, height: `${selected.height}px`,
    });
    await image.decode().catch(() => {});
    if (signal.aborted || request !== revision) return;
    if (!image.naturalWidth) {
      stand.dataset.state = 'unavailable';
      return;
    }
    stand.dataset.state = 'ready';
    stand.dataset.source = selected.source.split('/').at(-1);
    stand.append(image);
    selectedPortrait = selected;
    fit();
    if (reducedMotion.matches) return;
    // LobbyStandChara moves the whole up clip from -580 to -80 at SPEED 1.7.
    entrance = stand.animate([{ transform: 'translateX(-500px)' }, { transform: 'translateX(0)' }],
      { duration: 800 / 1.7, easing: 'cubic-bezier(.39,.575,.565,1)' });
    if (selected.offsets?.length > 1) {
      const frames = selected.offsets.map(offset => offset ? {
        opacity: 1, transform: `translate(${offset[0]}px, ${offset[1]}px)`, easing: 'steps(1,end)',
      } : { opacity: 0, easing: 'steps(1,end)' });
      image.animate(frames, { duration: (frames.length - 1) * 1000 / (selected.frameRate ?? 24) });
    }
  }

  void paint();
  session.subscribeAvatar?.(paint, { signal });
  session.subscribeAvatarItems?.(paint, { signal });
}

// Const.SALE_DISCOUNT_VALUES: the Entrance shows the value × 10.
const SALE_DISCOUNT_VALUES = [6, 1, 1.5, 2, 3, 4, 6];

// TimeFormat.toString(milliseconds).
function saleTimeText(ms) {
  const int = value => Math.trunc(value) | 0;
  const pad = value => `0${value}`.slice(-2);
  const day = int(ms / (24 * 60 * 60 * 1000));
  const parts = [];
  if (ms > 24 * 60 * 60 * 1000) parts.push(String(day));
  if (ms > 60 * 60 * 1000) parts.push(pad(int(ms / (60 * 60 * 1000)) % 24));
  parts.push(pad(int(ms / (60 * 1000)) % 60));
  parts.push(pad(int(ms / 1000) % 60));
  return day > 0 ? `${parts[0]}d${parts[1]}h${parts[2]}m` : parts.join(':');
}

// Entrance's sale ribbon: shown while Avatar.isSaleTime (the last remaining time the server sent is positive),
// faded in or out at SALE_START / SALE_FINISH, its Labels redrawn by a one-second Timer.
function mountLobbySale(view, session, signal) {
  const sale = view.querySelector('.lobby-sale');
  const discount = sale.querySelector('.lobby-sale-discount');
  const rest = sale.querySelector('.lobby-sale-rest');
  let shown = false;
  let fade;

  function draw(avatar) {
    discount.textContent = String(SALE_DISCOUNT_VALUES[avatar.saleType] * 10);
    const text = `剩餘時間[${saleTimeText((avatar.saleEndsAt ?? performance.now()) - performance.now())}]`;
    // Label.truncateToFit: the 90 px Label drops characters and ends with "...".
    rest.textContent = text;
    for (let length = text.length - 1; length > 0 && rest.scrollWidth > rest.clientWidth; length -= 1) {
      rest.textContent = `${text.slice(0, length)}...`;
    }
    sale.setAttribute('aria-label', `特賣 ${discount.textContent}% off，${text}`);
  }

  function update(avatar) {
    if (!avatar) return;
    const on = !!avatar.saleEndsAt;
    if (on) {
      sale.hidden = false;
      draw(avatar);
    }
    if (on === shown) return;
    shown = on;
    fade?.cancel();
    const keyframes = on ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }];
    fade = sale.animate(keyframes, { duration: 800 / SPEED, easing: sineOut, fill: 'forwards' });
    if (!on) fade.finished.then(() => { if (!shown) sale.hidden = true; }, () => {});
  }

  let latest = session.initialData?.avatar;
  update(latest);
  session.subscribeAvatar?.(avatar => { latest = avatar; update(avatar); }, { signal });
  const timer = setInterval(() => { if (shown && latest) draw(latest); }, 1000);
  signal.addEventListener('abort', () => clearInterval(timer), { once: true });
}

const SPEED = 1.7;
const sineOut = 'linear(0, .1951, .3827, .5556, .7071, .8315, .9239, .9808, 1)';
const lobbyPlanes = view => view.querySelectorAll(':scope > :is(.lobby-backdrop, .entrance-layer)');
const lobbyAvatarParts = view => view.querySelectorAll(
  ':scope > :is(.avatar-layer, #lobby-record-open, #lobby-friend-open, #lobby-item-open)');

function together(animations) {
  return {
    finished: Promise.allSettled(animations.map(animation => animation.finished)),
    cancel() { for (const animation of animations) animation.cancel(); },
  };
}

/** LobbyView's show threads on a return: BG and Entrance fade in over 0.8 / SPEED. The stand and the AvatarView bring
 *  themselves on (mountLobbyFavorite, mountAvatarLayer). */
function playLobbyArrival(view) {
  const fade = { duration: 800 / SPEED, easing: sineOut, fill: 'backwards' };
  return together([...lobbyPlanes(view)].map(node => node.animate([{ opacity: 0 }, { opacity: 1 }], fade)));
}

/** LobbyView.hideThread: BG and Entrance fade out over 0.8 / SPEED, the stand slides back to x -580 in the same time
 *  without fading, and the AvatarView fades out over 0.5 / SPEED. Nothing else moves. */
export function playLobbyExit(view) {
  const fade = { duration: 800 / SPEED, easing: sineOut, fill: 'both' };
  view.dataset.leaving = 'true';
  const stand = view.querySelector('.standing-character');
  for (const animation of stand.getAnimations()) animation.finish();
  return together([
    ...[...lobbyPlanes(view)].map(node => node.animate([{ opacity: 1 }, { opacity: 0 }], fade)),
    stand.animate([{ transform: 'translateX(0)' }, { transform: 'translateX(-500px)' }], fade),
    ...[...lobbyAvatarParts(view)].map(node => {
      for (const running of node.getAnimations()) running.finish();
      return node.animate([{ opacity: 1 }, { opacity: 0 }], { ...fade, duration: 500 / SPEED });
    }),
  ]);
}

export function mountLobby(host, { session, fadeIn, returnFocus, onOptions, onMainItem, onShop, onDarkroom, onDeck, onLibrary, onTutorial, onMatch, onRaid, onQuest, onSelectableClaimed, onSelectableError,
  onFriend, onRecord, onSerialResult }) {
  const template = document.createElement('template');
  template.innerHTML = layout;
  const view = template.content.firstElementChild;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const title = view.querySelector('#lobby-title');
  const focus = (returnFocus && view.querySelector(returnFocus)) || title;
  const news = view.querySelector('#lobby-news');
  const infoTrigger = view.querySelector('#lobby-info-open');
  const newsContent = news.querySelector('#lobby-news-content');
  const syncNewsScroll = mountFlexScrollBar(news.querySelector('#lobby-news-scroll'), newsContent, {
    line: 40, container: true, measureArrow: true, retainDraggedOffset: true, signal,
  });
  let newsFocus = title;
  let newsPresentation = 0;
  function showNews(xmlText, opener = title) {
    fillNews(news, xmlText);
    newsFocus = opener;
    openDialog(news);
    newsContent.scrollTop = 0;
    syncNewsScroll();
    return ++newsPresentation;
  }
  const avatarArrival = mountAvatarLayer(view.querySelector('.avatar-layer'), {
    session, signal, firstShow: !returnFocus, statusLayout: 'top',
  });
  host.append(view);
  mountLobbyFavorite(view, session, signal);
  mountLobbySale(view, session, signal);
  const ranking = view.querySelector('#lobby-ranking-dialog');
  const rankingTrigger = view.querySelector('#lobby-ranking-open');
  void mountLobbyRanking(view.querySelector('.lobby-ranking-slot'), session, signal);
  // Entrance.as: each tip is created at the roll-over point, shifted left by the button's own offset and 8 px down.
  for (const [id, text, offsetX] of [
    ['lobby-deck-open', '牌組編輯。可以瀏覽和編輯卡組。', 85],
    ['lobby-option-open', '選項。可以調整音量之類的設定。', 150],
    ['lobby-tutorial-open', '遊戲教學。可以看到詳細的遊戲說明。', 280],
    ['lobby-match-open', '決鬥。可以跟其它玩家進行對戰。', 0],
    ['lobby-quest-load', '任務。可以在各個區域進行任務。', 0],
    ['lobby-main-item-open', '道具。可以確認和使用道具。', 140],
    ['lobby-shop-open', '商店。可以購買卡片和道具。', 0],
    ['lobby-darkroom-open', '暗房。卡片以及道具已經可以經由抽獎取得物品。', 40],
    ['lobby-library-open', '圖書館。可以觀看擁有的卡片名單以及故事劇情。', 280],
    ['lobby-raid-open', 'Raid。可以多人一起挑戰強大的BOSS。', 0],
  ]) {
    attachFlexToolTip(view.querySelector(`#${id}`).parentElement, {
      stage: view, text, place: (x, y) => [x - offsetX, y + 8], signal,
    });
  }
  const waitingNotices = [];
  let ready = false;
  let checkingAchievements = false;
  let entryLaunch;
  const achievements = mountLobbyAchievementNotices(view, {
    signal,
    returnFocus: focus,
    onFlip: () => playQuestBattleEffect('flip', signal),
    onChoice: () => playQuestBattleEffect('lobby-choice', signal),
    onAcknowledge: receipt => session.acknowledgeLobbyAchievement(receipt),
    getSelectableState: receipt => session.getLobbyAchievementRewardState(receipt),
    onClaimSelectable: (receipt, choice, options) => session.claimLobbyAchievementReward(receipt, choice, options),
    onSelectableClaimed: details => onSelectableClaimed?.(details, signal),
    onSelectableError,
    onIdle: () => {
      // NoticePanel.checkInfo clears the server notices once the last one has closed.
      session.clearLobbyNotices?.();
      presentNotices();
    },
  });
  const recordTrigger = view.querySelector('#lobby-record-open');
  const friendTrigger = view.querySelector('#lobby-friend-open');
  const itemTrigger = view.querySelector('#lobby-item-open');
  const canOpenSidePanel = () => ready && !entryLaunch && !checkingAchievements && !news.open && !ranking.open && !achievements.hasPending();
  const item = mountLobbyItem(view, {
    session, trigger: itemTrigger, signal,
    fitWithin: view.querySelector('.lobby-backdrop'),
    fitBelow: view.querySelector('.avatar-status'),
    canOpen: canOpenSidePanel,
    onClose: presentNotices,
    onRowClick: playBackClick,
    onUse: (row, options) => session.useLobbyAvatarItem(row.inventoryId, options),
  });
  for (const [trigger, open] of [[recordTrigger, onRecord], [friendTrigger, onFriend]]) {
    if (typeof open !== 'function') continue;
    trigger.addEventListener('click', () => {
      if (canOpenSidePanel() && !item.isOpen()) open();
    }, { signal });
  }
  rankingTrigger.addEventListener('click', () => {
    if (!canOpenSidePanel() || item.isOpen()) return;
    playLobbyClick();
    openDialog(ranking);
  }, { signal });
  ranking.addEventListener('close', () => {
    focusForKeyboard(rankingTrigger);
    presentNotices();
  }, { signal });
  infoTrigger.addEventListener('click', async () => {
    if (!canOpenSidePanel() || item.isOpen() || serial.isActive()) return;
    playLobbyClick();
    const cached = currentNews();
    const presentation = showNews(cached, infoTrigger);
    if (cached != null) return;
    await reloadNews();
    if (signal.aborted || !news.open || presentation !== newsPresentation) return;
    fillNews(news, currentNews() ?? '');
    syncNewsScroll();
  }, { signal });
  bindLobbyFriendIndicator(friendTrigger, { session, signal });

  function presentNotices() {
    if (!ready || entryLaunch || checkingAchievements || signal.aborted || news.open || ranking.open ||
        item.isOpen() || serial.isActive()) return;
    if (waitingNotices.length) {
      achievements.enqueue(waitingNotices.splice(0));
    } else if (hasPendingNews() && !achievements.hasPending() && document.activeElement === title) {
      showNews(takePendingNews());
    }
  }

  function checkAchievements(scope) {
    checkingAchievements = true;
    const finishCheck = () => {
      checkingAchievements = false;
      presentNotices();
    };
    if (!session.checkLobbyAchievements({ signal: scope, onBatchReady: finishCheck })) finishCheck();
  }

  const serialOpen = view.querySelector('#lobby-serial-open');
  const serial = mountLobbySerial(view, {
    session, trigger: serialOpen, signal,
    canOpen: () => canOpenSidePanel() && !item.isOpen(),
    onResult: onSerialResult,
    onIdle: presentNotices,
  });
  const options = view.querySelector('#lobby-option-open');
  const canOpenOptions = typeof onOptions === 'function';
  options.disabled = true;
  if (canOpenOptions) {
    options.addEventListener('click', () => {
      if (entryLaunch) return;
      playLobbyClick();
      onOptions();
    }, { signal });
  }
  const quest = view.querySelector('#lobby-quest-load');
  const canOpenQuest = typeof onQuest === 'function';
  quest.disabled = true;

  function clearEntryLaunch() {
    if (!entryLaunch) return;
    const { tile, shade, fade } = entryLaunch;
    entryLaunch = undefined;
    fade.cancel();
    shade.remove();
    tile.removeAttribute('data-entry-launch');
    tile.style.removeProperty('--entry-cycle');
  }
  signal.addEventListener('abort', clearEntryLaunch, { once: true });

  function bindEntry(trigger, open, canOpen) {
    const tile = trigger.parentElement;
    const animated = hasLobbyEntryMotion(tile.dataset.symbol);
    trigger.addEventListener('click', () => {
      if (entryLaunch || view.inert || !canOpen()) return;
      if (!animated) {
        open();
        return;
      }
      const launchAt = performance.now();
      playLobbyClick();
      const shade = document.createElement('div');
      shade.className = 'lobby-entry-fade';
      shade.setAttribute('aria-hidden', 'true');
      document.body.append(shade);
      tile.style.setProperty('--entry-cycle', `${ENTRY_FADE_MS}ms`);
      tile.setAttribute('data-entry-launch', '');
      const fade = shade.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ENTRY_FADE_MS, fill: 'both' });
      fade.startTime = launchAt;
      entryLaunch = { tile, shade, fade };
      view.inert = true;
      // Restart any already-running hover on the same document timeline as the fade.
      for (const motion of tile.querySelector('.lobby-entry-motion').getAnimations({ subtree: true })) motion.startTime = launchAt;
      void fade.finished.then(() => {
        view.inert = false;
        open({ fromBlack: true });
        // If a route declined, there is no screen cleanup to take down the shade.
        if (!signal.aborted) {
          clearEntryLaunch();
          presentNotices();
        }
      }, () => {});
    }, { signal });
  }

  if (canOpenQuest) bindEntry(quest, onQuest, () => ready);
  const hallEntries = [
    ['main-item', onMainItem], ['shop', onShop], ['darkroom', onDarkroom], ['deck', onDeck], ['library', onLibrary],
    ['tutorial', onTutorial], ['match', onMatch], ['raid', onRaid],
  ].map(([name, open]) => {
    const trigger = view.querySelector(`#lobby-${name}-open`);
    trigger.disabled = true;
    if (typeof open === 'function') bindEntry(trigger, open, () => canOpenSidePanel() && !item.isOpen());
    return { trigger, open };
  });
  news.addEventListener('close', () => {
    newsFocus.focus({ preventScroll: true });
    presentNotices();
  }, { signal });

  void prepareLobbyArt(view, signal);
  title.focus({ preventScroll: true });
  const entrance = (fadeIn && playLobbyArrival(view)) ?? host.getAnimations().find(animation => animation.animationName === 'login-destination-in');
  // The news queued when news.xml was first read, or later changed, waits in LobbyNotice until a Lobby shows it.
  watchPendingNews(presentNotices, signal);
  // LobbyView refreshes the avatar and checks notices after its entrance threads join.
  void Promise.allSettled([avatarArrival, entrance?.finished]).then(() => {
    if (signal.aborted) return;
    ready = true;
    options.disabled = !canOpenOptions;
    quest.disabled = !canOpenQuest;
    for (const { trigger, open } of hallEntries) trigger.disabled = typeof open !== 'function';
    recordTrigger.disabled = typeof onRecord !== 'function';
    friendTrigger.disabled = typeof onFriend !== 'function';
    itemTrigger.disabled = false;
    rankingTrigger.disabled = false;
    infoTrigger.disabled = false;
    if (document.activeElement === title) focusForKeyboard(focus);
    session.refreshLobbyAvatar?.();
    session.subscribeLobbyAchievementEvents(event => {
      if (!['achievement', 'new-achievement', 'selectable-achievement', 'quest-present', 'lobby-notice'].includes(event.kind)) return;
      waitingNotices.push(event);
      presentNotices();
    }, { signal });
    presentNotices();
    checkAchievements(signal);
  });

  return () => {
    lifetime.abort();
    for (const dialog of view.querySelectorAll('dialog[open]')) dialog.close();
    view.remove();
  };
}
