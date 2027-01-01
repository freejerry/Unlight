import { mountAvatarLayer } from './avatar-layer.js';
import { playBackClick } from './bgm.js';
import { ERROR_STRINGS } from './error-strings.js';
import { mountLobbyFriend } from './lobby-friend.js';
import { mountLobbyItem } from './lobby-item.js';
import { attachFlexComponentToolTip, attachFlexComponentToolTips } from './flex-tooltip.js';
import { getPreferences, setPreference } from './preferences.js';
import { renderCharacterCard } from './character-card.js';
import { readCharacterNextGrowth } from './character-card-next.js';
import { mountDeckCharacterInspection, mountQuestBattleEntry, prepareQuestBattleStage } from './quest-battle-entry.js';
import { focusQuestDeckCard } from './card-focus.js';
import { mountQuestTreasurePanel } from './quest-treasure-panel.js';
import { playQuestStory } from './quest-story.js';
import { mountQuestMapViewport } from './quest-map-viewport.js';
import {
  DEFAULT_QUEST_SEARCH_TIME, QUEST_SEARCH_TIMES, ordinaryQuestProgressMap, ordinaryQuestRegions,
  questProgressAtCap, tutorialQuestProgressMap, tutorialQuestRegion,
} from './quest-preview-data.js';
import { EX_MOONLAND_MAP_ID } from '/quest-data.js';
import { positionStageDialog, stageRect } from './stage-zoom.js';
import { LANG } from './language.js';
import { focusForKeyboard, openDialog } from './input-focus.js';

const art = '/source-login/quest-art/';
const resultArt = '/source-login/quest-result-art/';
const rowStatus = ['new', '', 'active', '', 'wait', '', 'present'];
const rowStatusNames = ['新任務', '未完成', '進行中', '已完成', '搜尋中', '失敗', '受贈'];
const rowKind = ['adventure', 'treasure', 'boss'];
const pickerPositions = [[64, 128], [144, 128], [224, 128], [304, 128], [64, 208], [144, 208]];
const detailStatuses = new Set([0, 1, 2, 6]);
const detailColumns = [88, 184, 280];
const detailRows = [100, 180, 260, 340, 420];
// The entrance bitmap has 31 transparent rows before the arrow. A pawn at the entrance can extend to y=41.
const detailRouteTop = 41;
const detailRouteMaxHeight = detailRows.at(-1) + 64 - detailRouteTop + 16;
const bossLandEvent = 1;
const terrainInputDelay = 1200;
const terrainEventDelay = 1200;
const terrainTreasureDelay = 1500;
const outerPassFrames = [0, 0, 0, 2, 0, 1, 3, 4];
const centerPassFrames = [0, 0, 0, 3, 0, 1, 10, 5, 0, 2, 8, 6, 9, 4, 11, 7];
// The region names are printed into these map bitmaps. The unprinted paper
// 200 pixels to the right shares the same grid and can cover each title.
const mapTitleBounds = {
  'map01.jpg': [300, 400, 140, 36],
  'map02.jpg': [270, 400, 170, 36],
  'map03.jpg': [294, 400, 146, 36],
  'map04.jpg': [296, 400, 144, 36],
  'map05.png': [300, 400, 140, 36],
  'map-tutorial.png': [264, 400, 176, 36],
};
const searchRejections = new Map([
  [1, 'AP不足'],
  [30, '因任務數量已達到上限，所以不能再取得任務'],
  [31, '錯誤的任務地圖編號'],
  [32, '你的等級不足以取得地圖'],
]);
const questRejections = new Map([
  [1, 'AP不足'],
  [16, '牌組不存在'],
  [40, '任務不存在'],
  [41, '無法開始任務'],
  [42, '此牌組已在任務中'],
  [43, '無法進入此地區'],
]);
const questItemRejections = new Map([
  [30, searchRejections.get(30)],
  [71, '達成度沒有到達最大值'],
  [72, '道具不存在'],
  [74, '此地圖無法使用'],
]);

const layout = `
  <section id="quest-map-view" class="source-quest-map" aria-labelledby="quest-map-title">
    <h1 id="quest-map-title" class="sr-only">任務地圖</h1>
    <div class="quest-map-board">
    <div class="quest-map-workspace" data-frame-keep>
      <section class="quest-map-map-pane" aria-label="地圖">
        <div class="quest-map-map-art">
          <div id="quest-map-world" class="quest-map-world" hidden>
            <div class="quest-map-world-art"></div>
            <div id="quest-map-progress" hidden>
              <progress aria-label="當前攻略地區的任務完成度"></progress>
              <span aria-hidden="true"></span>
            </div>
          </div>
        </div>
        <button id="quest-map-region-open" class="quest-map-art-button" type="button" aria-label="選擇地圖" aria-haspopup="dialog" aria-controls="quest-map-region-picker">
          <img src="/fluid2/hd/quest-art/quest-select-map-up.png" width="56" height="56" alt="">
          <img class="quest-map-art-over" src="/fluid2/hd/quest-art/quest-select-map-over.png" width="56" height="56" alt="">
        </button>
        <div class="quest-map-detail-layout">
          <section id="quest-map-detail" aria-labelledby="quest-map-detail-title" hidden>
            <div class="quest-map-detail-commands"></div>
            <div class="quest-map-detail-route-frame">
              <div class="quest-map-detail-route-layer">
                <div class="quest-map-detail-route"></div>
                <div id="quest-map-detail-pawn" aria-label="角色的當前位置" role="img" hidden></div>
              </div>
            </div>
            <aside class="quest-map-detail-info">
              <div class="quest-map-detail-copy" hidden>
                <div class="quest-map-detail-heading">
                  <h2 id="quest-map-detail-title"></h2>
                  <p id="quest-map-detail-region"></p>
                  <p id="quest-map-detail-points"></p>
                  <p id="quest-map-detail-sender" hidden></p>
                  <p id="quest-map-detail-caption"></p>
                </div>
              </div>
              <div class="quest-map-detail-data-art">
                <h3 lang="en">Land Data</h3>
                <section id="quest-map-detail-land-data" aria-labelledby="quest-map-detail-land-name" hidden>
                  <h4 id="quest-map-detail-land-name"></h4>
                  <div class="quest-map-detail-land-art"></div>
                  <p id="quest-map-detail-land-caption"></p>
                </section>
              </div>
            </aside>
            <label class="quest-map-quick-move">
              <input type="checkbox" id="quest-map-quick-move">
              <span>直接前進</span>
            </label>
            <p id="quest-map-detail-status" class="sr-only" role="status"></p>
          </section>
        </div>
        <p id="quest-map-region-name" lang="en" hidden><span></span></p>
        <p id="quest-map-status" role="status" hidden></p>
      </section>
      <aside class="quest-map-sidebar" aria-label="任務與牌組">
        <section class="quest-map-list" aria-labelledby="quest-map-list-title">
          <header class="quest-map-panel-heading">
            <h2 id="quest-map-list-title" lang="en">Quest List</h2>
            <span id="quest-map-capacity"></span>
          </header>
          <ol id="quest-map-inventory" tabindex="0" aria-labelledby="quest-map-list-title"></ol>
          <div class="quest-map-list-lock" aria-hidden="true"></div>
        </section>
        <section id="quest-map-deck" aria-labelledby="quest-map-deck-title">
          <header class="quest-map-panel-heading">
            <h2 id="quest-map-deck-title" lang="en">Deck</h2>
            <button id="quest-map-item-open" class="source-item-open" type="button" aria-label="道具" aria-haspopup="dialog">
              <img src="/fluid2/hd/lobby-art/hover/item-up.png" width="48" height="32" alt="">
              <img class="quest-map-art-over" src="/fluid2/hd/lobby-art/hover/item-over.png" width="48" height="32" alt="">
            </button>
          </header>
          <div class="quest-map-deck-preview">
            <div class="quest-map-deck-art">
              <img class="quest-map-deck-case" src="${art}quest-deck-case.png" width="329" height="156" alt="">
              <!-- These case tabs select the editor's inventory type. QuestDeck has no editor inventory pane. -->
              <button class="quest-map-deck-tab" type="button" tabindex="-1" aria-hidden="true" data-tab="character"><img src="/source-login/lobby-deck-art/case-character-over.png" width="24" height="47" alt=""></button>
              <button class="quest-map-deck-tab" type="button" tabindex="-1" aria-hidden="true" data-tab="weapon"><img src="/source-login/lobby-deck-art/case-weapon-over.png" width="24" height="45" alt=""></button>
              <button class="quest-map-deck-tab" type="button" tabindex="-1" aria-hidden="true" data-tab="event"><img src="/source-login/lobby-deck-art/case-event-over.png" width="24" height="47" alt=""></button>
              <ol id="quest-map-deck-cards"></ol>
            </div>
          </div>
          <div class="quest-map-deck-select">
            <button id="quest-map-deck-previous" class="quest-map-art-button" type="button" aria-label="上一個牌組" aria-disabled="true">
              <img src="${art}quest-deck-back-up.png" width="16" height="24" alt="">
              <img class="quest-map-art-over" src="${art}quest-deck-back-over.png" width="16" height="24" alt="">
            </button>
            <span id="quest-map-active-deck-name"></span>
            <button id="quest-map-deck-next" class="quest-map-art-button" type="button" aria-label="下一個牌組" aria-disabled="true">
              <img src="${art}quest-deck-next-up.png" width="16" height="24" alt="">
              <img class="quest-map-art-over" src="${art}quest-deck-next-over.png" width="16" height="24" alt="">
            </button>
          </div>
        </section>
      </aside>
    </div>
    <img class="quest-map-frame" data-frame-keep src="${art}quest-base.png" width="760" height="680" alt="">
    <div class="avatar-layer"></div>
    <p id="quest-map-search-status" class="sr-only" role="status"></p>
    <button id="quest-map-back" class="avatar-topbar-back" type="button" aria-label="返回大廳">
    </button>
    <button id="quest-map-detail-back" class="avatar-topbar-back" type="button" aria-label="返回地圖">
    </button>
    <dialog id="quest-map-region-picker" class="quest-map-dialog" aria-labelledby="quest-map-region-title">
      <h2 id="quest-map-region-title" class="sr-only">選擇地圖</h2>
      <img src="${art}quest-picker-plate.png" width="384" height="384" alt="">
      <button id="quest-map-region-close" class="quest-map-art-button" type="button" aria-label="關閉地圖選單">
        <img src="${art}quest-picker-close-up.png" width="24" height="24" alt="">
        <img class="quest-map-art-over" src="${art}quest-picker-close-over.png" width="24" height="24" alt="">
      </button>
      <div class="quest-map-region-options"></div>
    </dialog>
    <dialog id="quest-map-search-preview" class="quest-map-dialog" aria-labelledby="quest-map-search-title">
      <h2 id="quest-map-search-title">開始搜尋</h2>
      <img src="${art}quest-search-plate.png" width="368" height="152" alt="">
      <button id="quest-map-search-close" class="quest-map-art-button" type="button" aria-label="關閉搜尋預覽">×</button>
      <p id="quest-map-search-name"></p>
      <img id="quest-map-search-thumbnail" width="88" height="44" alt="" hidden>
      <div class="quest-map-search-time-copy">
        <label id="quest-map-search-time-label" for="quest-map-search-time">選擇搜尋時間</label>
        <output id="quest-map-search-time-value" for="quest-map-search-time" aria-hidden="true"></output>
      </div>
      <span class="quest-map-search-ticks" aria-hidden="true"></span>
      <input id="quest-map-search-time" type="range" min="0" max="10" step="1">
      <div class="quest-map-search-cost">
        <span><img src="${art}quest-row-ap.png" alt=""> × <output id="quest-map-search-ap" aria-label="搜尋消耗 AP"></output> <span>消耗</span></span>
      </div>
      <button id="quest-map-search-confirm" class="quest-map-art-button" type="button" aria-label="確認搜尋" disabled>
        <img src="${art}quest-search-ok-up.png" width="160" height="40" alt="">
        <img class="quest-map-art-over" src="${art}quest-search-ok-over.png" width="160" height="40" alt="">
        <span class="quest-map-search-confirm-label" aria-hidden="true">OK</span>
      </button>
    </dialog>
    <dialog id="quest-map-search-result" class="message-dialog" aria-labelledby="quest-map-search-result-title" aria-describedby="quest-map-search-result-message">
      <h2 id="quest-map-search-result-title">確認</h2>
      <div class="message-dialog-body">
        <span class="message-dialog-flourishes" aria-hidden="true"></span>
        <p id="quest-map-search-result-message"><span id="quest-map-search-result-name"></span><br>取得</p>
        <div class="message-dialog-actions">
          <button id="quest-map-search-result-ok" type="button" lang="en">OK</button>
        </div>
      </div>
    </dialog>
    </div>
  </section>`;

function place(node, [x, y, width, height]) {
  node.style.left = `${x}px`;
  node.style.top = `${y}px`;
  if (width !== undefined) node.style.width = `${width}px`;
  if (height !== undefined) node.style.height = `${height}px`;
}

function image(file, className) {
  const img = document.createElement('img');
  img.className = className;
  img.src = art + file;
  img.alt = '';
  return img;
}

function setupDialog(dialog, view, signal, {
  slide = true, slideOnClose = false, modal = true, dismissOnEscape = true, onDismiss, confirmDismiss, fitWithin,
} = {}) {
  const closeButton = dialog.querySelector('button');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const sineOut = 'linear(0, .1951, .3827, .5556, .7071, .8315, .9239, .9808, 1)';
  let opener;
  let animation;
  let closing = false;
  let panelTop = Number.parseFloat(dialog.style.top) || 0;

  // Non-modal results stay inside the transformed map. Modal overlays use viewport coordinates.
  const dialogOrigin = () => modal ? { left: 0, top: 0 } : stageRect(view);

  function position() {
    if (!dialog.open || !fitWithin) return;
    const { element, width, height, widthFraction = 1, heightFraction = 1 } = fitWithin;
    const box = stageRect(element);
    const scale = Math.min(box.width * widthFraction / width, box.height * heightFraction / height);
    const panelWidth = width * scale;
    const panelHeight = height * scale;
    dialog.style.setProperty('--quest-dialog-scale', scale);
    const origin = dialogOrigin();
    const left = box.left - origin.left + (box.width - panelWidth) / 2;
    panelTop = box.top - origin.top + (box.height - panelHeight) / 2;
    if (modal) {
      positionStageDialog(dialog, left, panelTop);
      Object.assign(dialog.style, { width: `${panelWidth}px`, height: `${panelHeight}px` });
    } else {
      place(dialog, [left, panelTop, panelWidth, panelHeight]);
    }
  }

  function stageTopOffset() {
    return stageRect(view).top - dialogOrigin().top - panelTop;
  }

  function slideStart() {
    return stageTopOffset() - dialog.offsetHeight;
  }

  function animate(from, to) {
    animation?.cancel();
    // Top-layer dialogs need their own clip as they cross the stage's top edge.
    // The offset is a margin, not a transform: a transform runs on the compositor and can get ahead of the clip while the
    // main thread is busy, which showed the window above the stage for a frame.
    const clipTop = stageTopOffset();
    const frame = offset => ({
      [modal && dialog.hasAttribute('data-stage-positioned') ? '--dialog-slide-y' : 'marginTop']: `${offset}px`,
      clipPath: `inset(${clipTop - offset}px -100px -100px -100px)`,
    });
    animation = dialog.animate([frame(from), frame(to)], { duration: 300, easing: sineOut, fill: 'both' });
    return animation;
  }

  async function dismiss() {
    if (!dialog.open || closing) return;
    closing = true;
    if (confirmDismiss) {
      closeButton.disabled = true;
      const confirmed = await confirmDismiss();
      if (signal.aborted) return;
      closeButton.disabled = false;
      if (!confirmed) {
        closing = false;
        focusForKeyboard(closeButton);
        return;
      }
    }
    onDismiss?.();
    if (slideOnClose && !reducedMotion.matches) {
      const offset = stageRect(dialog).top - dialogOrigin().top - panelTop;
      const leaving = animate(offset, slideStart());
      await leaving.finished.catch(() => {});
      if (signal.aborted) return;
    }
    dialog.close();
    animation?.cancel();
    focusForKeyboard(opener);
    closing = false;
  }

  closeButton.addEventListener('click', dismiss, { signal });
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (dismissOnEscape) void dismiss();
  }, { signal });
  window.addEventListener('resize', position, { signal });
  window.addEventListener('scroll', position, { signal, passive: true });
  if (fitWithin) {
    const observer = new ResizeObserver(position);
    observer.observe(fitWithin.element);
    signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  }
  signal.addEventListener('abort', () => {
    animation?.cancel();
    dialog.close();
  }, { once: true });

  return {
    show(target) {
      if (dialog.open) return;
      opener = target;
      openDialog(dialog, { modal });
      position();
      if (slide && !reducedMotion.matches) {
        const entering = animate(slideStart(), 0);
        void entering.finished.then(() => {
          if (animation === entering) entering.cancel();
        }, () => {});
      }
    },
    dismiss,
  };
}

// QuestCtrl's nextLand without an enemy: the land clears on arrival, with or without a chest.
const peacefulLand = land => land?.enemyId === 0 && Boolean(land.emptyTerrain || land.fixedGemTreasure
  || (land.eventNo === 0 && (land.fixedCharacterTreasure || land.fixedGrantTreasure)));

function showTerrainReceipt(view, treasure, card, inventoryId, slot, signal, confirmDismiss, onDismiss) {
  const dialog = document.createElement('dialog');
  dialog.id = 'quest-map-treasure';
  dialog.className = 'quest-map-dialog quest-treasure-plate';
  const isCard = !!treasure.card || !!treasure.grant;
  Object.assign(dialog.dataset, { art: 'unavailable', state: 'ready', treasureId: String(treasure.treasureId),
    type: String(treasure.type), slotType: String(treasure.slotType), value: String(treasure.value),
    questInventoryId: String(inventoryId), landSlot: String(slot) });
  if (treasure.card) Object.assign(dialog.dataset, { cardId: String(treasure.card.cardId), cardInventoryId: String(treasure.card.inventoryId) });
  else if (!isCard) dialog.dataset.gemBalance = String(treasure.balance);
  dialog.setAttribute('aria-labelledby', 'quest-map-treasure-title');
  dialog.innerHTML = `<h2 id="quest-map-treasure-title" class="quest-treasure-heading">獲得寶箱</h2>
    <div class="quest-treasure-copy"><p id="quest-map-treasure-${isCard ? 'card' : 'gem'}"></p>${isCard ? '' : '<p id="quest-map-treasure-balance"></p>'}</div>
    <button id="quest-map-treasure-ok" class="quest-treasure-confirm" type="button" lang="en"><span class="quest-treasure-confirm-face">OK</span></button>`;
  if (isCard) dialog.querySelector('#quest-map-treasure-card').textContent = card?.name || (treasure.card ? `角色卡 ${treasure.card.cardId}` : '獲得寶物');
  else {
    dialog.querySelector('#quest-map-treasure-gem').textContent = `${treasure.amount} Gem`;
    dialog.querySelector('#quest-map-treasure-balance').textContent = `Gem 餘額 ${treasure.balance}`;
  }
  view.append(dialog);
  const lifetime = new AbortController();
  const visual = AbortSignal.any([signal, lifetime.signal]);
  visual.addEventListener('abort', () => dialog.remove(), { once: true });
  dialog.addEventListener('close', () => {
    lifetime.abort();
    if (!signal.aborted) onDismiss?.();
  }, { once: true });
  setupDialog(dialog, view, visual, {
    dismissOnEscape: false, confirmDismiss,
    fitWithin: { element: view.querySelector('.quest-map-map-pane'), width: 224, height: 152, widthFraction: .8, heightFraction: .8 },
  }).show();
}

function showQuestSettlement(view, inventoryId, resultCode, assets, signal, onDismiss, { interactiveMap = false } = {}) {
  const dialog = document.createElement('dialog');
  dialog.id = 'quest-map-settlement';
  dialog.toggleAttribute('data-interactive-map', interactiveMap);
  dialog.className = 'quest-map-dialog';
  const result = resultCode === 0 ? 'clear' : 'failed';
  dialog.dataset.result = result;
  dialog.dataset.inventoryId = String(inventoryId);
  dialog.setAttribute('aria-labelledby', 'quest-map-settlement-title');
  const title = document.createElement('h2');
  title.id = 'quest-map-settlement-title';
  title.className = 'sr-only';
  title.textContent = result === 'clear' ? '任務完成' : '任務失敗';
  dialog.append(title);
  const button = document.createElement('button');
  button.id = 'quest-map-settlement-ok';
  button.type = 'button';
  button.setAttribute('aria-label', 'OK');
  button.className = 'quest-map-art-button';
  const { panel, ok } = assets?.quest?.[result] ?? {};
  function placeScaled(node, bounds) {
    for (const [index, property] of ['left', 'top', 'width', 'height'].entries()) {
      node.style[property] = `calc(${bounds[index]}px * var(--quest-dialog-scale))`;
    }
  }
  function appendArt(parent, asset, className = '', x = 0, y = 0) {
    const img = document.createElement('img');
    img.className = className;
    img.src = resultArt + asset.file;
    img.alt = '';
    placeScaled(img, [asset.x - x, asset.y - y, asset.width, asset.height]);
    parent.append(img);
  }
  if (panel && ok?.up && ok?.hit) {
    appendArt(dialog, panel, '', panel.x, panel.y);
    title.className = 'quest-map-settlement-heading';
    title.setAttribute('aria-label', title.textContent);
    title.lang = 'en';
    const heading = document.createElement('span');
    heading.textContent = result === 'clear' ? 'QUEST CLEAR !' : 'QUEST FAILED !';
    title.replaceChildren(heading);
    const message = document.createElement('p');
    message.className = 'quest-map-settlement-message';
    const copy = document.createElement('span');
    if (result === 'clear') {
      message.lang = 'en';
      copy.textContent = 'Congratulations!';
    } else {
      // The original English SWF also uses the Japanese failure message.
      message.lang = LANG === 'zh' ? 'zh-Hant-TW' : 'ja';
      copy.textContent = LANG === 'zh' ? '任務失敗了。。。！' : 'クエストに失敗しました...';
    }
    message.append(copy);
    dialog.append(message);
    placeScaled(button, [ok.hit[0] - panel.x, ok.hit[1] - panel.y, ok.hit[2], ok.hit[3]]);
    appendArt(button, ok.up, '', ok.hit[0], ok.hit[1]);
    if (ok.over) appendArt(button, ok.over, 'quest-map-art-over', ok.hit[0], ok.hit[1]);
    const label = document.createElement('span');
    label.className = 'quest-map-settlement-confirm-label';
    label.lang = 'en';
    label.setAttribute('aria-hidden', 'true');
    label.textContent = 'OK';
    button.append(label);
  } else {
    dialog.dataset.art = 'unavailable';
    title.className = '';
    button.textContent = 'OK';
  }
  dialog.append(button);
  view.append(dialog);
  const lifetime = new AbortController();
  const cleanup = () => lifetime.abort();
  signal.addEventListener('abort', cleanup, { once: true });
  const { show } = setupDialog(dialog, view, lifetime.signal, {
    modal: !interactiveMap, dismissOnEscape: false,
    fitWithin: { element: view.querySelector('.quest-map-map-pane'), width: panel?.width ?? 368,
      height: panel?.height ?? 104, widthFraction: .8 },
  });
  dialog.addEventListener('close', () => {
    signal.removeEventListener('abort', cleanup);
    cleanup();
    dialog.remove();
    if (!signal.aborted) onDismiss();
  }, { once: true });
  show();
}

function placeWorldImage(layer, className) {
  const node = image(layer.file, className);
  place(node, [layer.x, layer.y, layer.width, layer.height]);
  node.style.zIndex = String(layer.depth);
  return node;
}

function appendLandmarks(world, { geography, mapIds, type }, signal, openPreview) {
  world.replaceChildren(...geography.layers.map(layer => placeWorldImage(layer, 'quest-map-world-layer')));
  const background = geography.layers.find(layer => mapTitleBounds[layer.file]);
  if (background) {
    const [x, y, width, height] = mapTitleBounds[background.file];
    const paper = document.createElement('span');
    paper.className = 'quest-map-title-paper';
    paper.setAttribute('aria-hidden', 'true');
    place(paper, [background.x + x, background.y + y, width, height]);
    paper.style.backgroundImage = `url("${art}${background.file}")`;
    paper.style.backgroundPosition = `${-(x + 200)}px ${-y}px`;
    // Some unlocked terrain bitmaps also contain a fragment of the printed title.
    paper.style.zIndex = '90';
    world.append(paper);
  }
  const areas = new Map();
  for (const { id, base, up, over, hit } of geography.landmarks) {
    const unlocked = mapIds.includes(id);
    if (!unlocked && type !== 'tutorial') continue;
    const landmark = document.createElement('div');
    landmark.className = 'quest-map-landmark';
    landmark.append(placeWorldImage(base, 'quest-map-landmark-base'), placeWorldImage(up, 'quest-map-landmark-up'));
    world.append(landmark);
    // MemoryLand's locked ribbons are painted in the original, without interactive hit areas.
    if (!unlocked) continue;
    landmark.append(placeWorldImage(over, 'quest-map-landmark-over'));
    const target = document.createElement('button');
    target.type = 'button';
    target.className = 'quest-map-landmark-hit';
    target.dataset.mapId = String(id);
    target.disabled = true;
    target.style.zIndex = String(up.depth);
    target.setAttribute('aria-label', `地圖 ${id}`);
    target.setAttribute('aria-haspopup', 'dialog');
    target.setAttribute('aria-controls', 'quest-map-search-preview');
    target.addEventListener('click', () => openPreview(id, target), { signal });
    place(target, hit);
    landmark.append(target);
    areas.set(id, target);
  }
  return areas;
}

async function getCatalog(path, query, signal) {
  const response = await fetch(query?.size ? `${path}?${query}` : path, {
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (!response.ok) throw new Error('Quest map catalogue unavailable.');
  return response.json();
}

function paintProgress(progress, clearNum, map, position) {
  if (!position || !Number.isInteger(clearNum) || typeof map?.name !== 'string' || !map.name ||
      !Number.isInteger(map.clearTarget) || map.clearTarget <= 0) return;
  const gauge = progress.querySelector('progress');
  const clear = Math.min(clearNum, map.clearTarget);
  gauge.max = map.clearTarget;
  gauge.value = clear;
  progress.querySelector('span').textContent = `${clear}/${map.clearTarget}`;
  place(progress, position);
  progress.hidden = false;
}

function appendDetailArt(parent, layer, x = 0, y = 0) {
  if (!layer) return;
  const { loop } = layer;
  if (loop && !matchMedia('(prefers-reduced-motion: reduce)').matches) return appendLoopArt(parent, loop, x, y);
  const node = image(layer.file, 'quest-map-detail-sprite');
  place(node, [x + layer.x, y + layer.y, layer.width, layer.height]);
  parent.append(node);
  return node;
}

// A nested MovieClip in the event frame (the gold chest sparkle) keeps playing its own timeline at the stage rate
// after the parent stops on its label, starting from its first frame when the land is drawn.
function appendLoopArt(parent, loop, x, y) {
  const node = document.createElement('div');
  node.className = 'quest-map-detail-sprite quest-map-detail-loop';
  place(node, [x + loop.x, y + loop.y, loop.width, loop.height]);
  node.style.backgroundImage = `url("${art}${loop.file}")`;
  node.style.backgroundSize = `${loop.width * loop.frames}px ${loop.height}px`;
  node.dataset.frames = String(loop.frames);
  parent.append(node);
  node.animate([{ backgroundPositionX: '0px' }, { backgroundPositionX: `${-loop.width * loop.frames}px` }], {
    duration: loop.frames * 1000 / loop.framesPerSecond, iterations: Infinity, easing: `steps(${loop.frames}, end)`,
  });
  return node;
}

// QuestPassClip.judgeType selects each authored path frame from the three original next masks.
function detailPathFrames(left, center, right) {
  const leftBits = (left & 4 ? 5 : 0) | (left & 3 ? 3 : 0) | ((center | right) & 4 ? 6 : 0);
  const rightBits = (right & 1 ? 5 : 0) | (right & 6 ? 3 : 0) | ((center | left) & 1 ? 6 : 0);
  const centerBits = (center & 2 ? 5 : 0) | (center & 4 ? 9 : 0) | (center & 1 ? 3 : 0) |
    (left & 2 ? 12 : 0) | (right & 2 ? 6 : 0) | (left & 1 || right & 4 ? 10 : 0);
  return [outerPassFrames[leftBits], centerPassFrames[centerBits], outerPassFrames[rightBits]];
}

function appendTerrainArt(parent, assets, land, x, y, enabled = false, cleared = false) {
  const states = assets.terrain?.[land.stage];
  const terrain = enabled ? states?.up : states?.dis;
  appendDetailArt(parent, terrain, x, y)?.classList.add('quest-map-terrain-up');
  if (enabled) {
    const { pulse, over } = states;
    if (pulse) {
      const blink = appendDetailArt(parent, pulse.layer, x, y);
      blink.classList.add('quest-map-terrain-pulse');
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        blink.animate(pulse.alpha.map(value => ({ opacity: value, easing: 'steps(1, end)' })), {
          duration: pulse.alpha.length * 1000 / pulse.framesPerSecond, iterations: Infinity,
        });
      }
    }
    appendDetailArt(parent, over, x, y)?.classList.add('quest-map-terrain-over');
  }
  if (cleared) return terrain;
  if (land.enemyId > 0) {
    appendDetailArt(parent, assets.events[land.treasureType === 7 ? 'enemy_hl' : 'enemy'], x, y);
    if (land.treasureType > 0) appendDetailArt(parent, assets.subEvents[assets.subEventByTreasure[land.treasureType]], x, y);
  } else if (land.treasureType > 0 && land.treasureType !== 7) {
    appendDetailArt(parent, assets.events[assets.eventByTreasure[land.treasureType]], x, y);
  }
  return terrain;
}

function paintDetailRoute(route, positions, assets, setHover, reachableSlots, progress, visibleEventSlot, enterLand, selectLand) {
  route.replaceChildren();
  if (!Array.isArray(positions) || !assets) return;
  const bySlot = new Map(positions.map(land => [land.slot, land]));
  const lanes = ['left', 'center', 'right'];
  for (let column = 0; column < 4; column += 1) {
    const index = column * 3;
    const frames = detailPathFrames(bySlot.get(index)?.nextMask ?? 0, bySlot.get(index + 1)?.nextMask ?? 0,
      bySlot.get(index + 2)?.nextMask ?? 0);
    for (const [lane, frame] of frames.entries()) {
      if (frame) appendDetailArt(route, assets.paths?.[lanes[lane]]?.[frame], 80 + 96 * lane, 156 + 80 * column);
    }
  }

  const start = [2, 1, 0].find(slot => bySlot.has(slot)) ?? 0;
  appendDetailArt(route, assets.bases?.[4], detailColumns[start], 36);
  for (const land of positions) {
    const { id, slot, nextMask } = land;
    if (!Number.isInteger(slot) || slot < 0 || slot > 14) continue;
    const x = detailColumns[slot % 3];
    const y = detailRows[Math.floor(slot / 3)];
    const goal = slot >= 12 || nextMask === 0;
    const cell = document.createElement('div');
    cell.className = 'quest-map-terrain-cell';
    const cleared = (progress & (1 << slot)) !== 0;
    route.append(cell);
    appendDetailArt(cell, assets.bases?.[goal ? 5 : 2], x, y);
    const enabled = !cleared && reachableSlots.has(slot) && !!assets.terrain?.[land.stage]?.up;
    const terrain = appendTerrainArt(cell, assets, land, x + 40, y + 56, enabled, cleared && slot !== visibleEventSlot);
    if (!terrain) continue;

    const hit = document.createElement(enabled ? 'button' : 'span');
    hit.className = 'quest-map-detail-land';
    hit.dataset.slot = String(slot);
    hit.dataset.landId = String(id);
    hit.dataset.cleared = String(cleared);
    hit.tabIndex = 0;
    if (enabled) {
      hit.type = 'button';
    } else {
      hit.setAttribute('role', 'img');
    }
    const name = land.name || `地形 ${id}`;
    hit.setAttribute('aria-label', cleared ? `${name}，已通過` : name);
    if (land.caption) hit.setAttribute('aria-description', land.caption);
    const [offsetX, offsetY, width, height] = (enabled ? assets.terrain[land.stage].hit : assets.terrain[land.stage].disabledHit)
      ?? [terrain.x, terrain.y, terrain.width, terrain.height];
    place(hit, [x + 40 + offsetX, y + 56 + offsetY, width, height]);
    let pointerType;
    hit.addEventListener('pointerdown', event => { pointerType = event.pointerType; });
    hit.addEventListener('click', event => {
      const source = (event.detail > 0 ? pointerType : '') || event.pointerType;
      pointerType = undefined;
      if (source === 'touch' || source === 'pen') selectLand(land, hit, enabled);
      else if (enabled) enterLand(slot, hit);
    });
    hit.addEventListener('pointerenter', event => {
      if (event.pointerType !== 'mouse') return;
      hit.dataset.hovered = '';
      setHover(land);
    });
    hit.addEventListener('pointerleave', event => {
      if (event.pointerType !== 'mouse') return;
      delete hit.dataset.hovered;
      if (!hit.matches(':focus-visible')) setHover(null);
    });
    hit.addEventListener('focus', () => { if (hit.matches(':focus-visible')) setHover(land); });
    hit.addEventListener('blur', () => { if (!hit.hasAttribute('data-hovered')) setHover(null); });
    cell.append(hit);
  }
}

function setupQuestDetails(view, {
  scene, signal, recovery, definitions, loadDefinitions, loadCards, current, readResultPortraits, readNextGrowth, subscribeNextGrowth,
  session, onAlert, onConfirm, onEncounter, onBattleFinish, onBattleReturn, onBattleSound, readAvatarName, onMapRestored, restoredLoading, onResumeError,
}) {
  const get = selector => view.querySelector(selector);
  const detail = get('#quest-map-detail');
  const world = get('#quest-map-world');
  const picker = get('#quest-map-region-open');
  const copy = get('.quest-map-detail-copy');
  const localBack = get('#quest-map-detail-back');
  const route = get('.quest-map-detail-route');
  const routeLayer = get('.quest-map-detail-route-layer');
  const pawn = get('#quest-map-detail-pawn');
  const quickMove = get('#quest-map-quick-move');
  const commands = get('.quest-map-detail-commands');
  const panel = get('#quest-map-detail-land-data');
  const panelArt = get('.quest-map-detail-land-art');
  const notice = get('#quest-map-detail-status');
  const board = get('.quest-map-board');
  let assets;
  let battleAssets;
  let resultAssets;
  const preparedStages = new Map();
  let selectedId;
  let acknowledging;
  let starting = false;
  let entering = false;
  // A land answered with the Quest's finish: the board stays up (pawn walking, QuestServer's 1.5 s waits) though the
  // Quest has already left the list.
  let finishing = false;
  let pawnArrivesAt = 0;
  let removing = false;
  let terrainInputTimer;
  let terrainReward;
  let focusNextLand = false;
  let activeBattle;
  let pawnCard;
  let pawnOrigin;
  let pawnRestart;
  let rendered;
  let touchSelectedSlot;

  signal.addEventListener('abort', () => clearTimeout(terrainInputTimer), { once: true });
  quickMove.checked = getPreferences().questQuickMove;
  quickMove.addEventListener('change', () => setPreference('questQuickMove', quickMove.checked), { signal });

  function loadResultAssets() {
    resultAssets ??= getCatalog(`${resultArt}index.json`, null, signal).catch(() => {
      resultAssets = undefined;
      return null;
    });
    return resultAssets;
  }

  function showFinalPanel(inventoryId, result, artwork, interactiveMap = false) {
    if (interactiveMap) board.inert = false;
    showQuestSettlement(view, inventoryId, result, artwork, signal, () => {
      recovery?.dismissPanel(inventoryId);
      board.inert = false;
      focusForKeyboard(get('#quest-map-back'));
    }, { interactiveMap });
  }

  const pendingPanel = recovery?.current?.panel;
  if (pendingPanel) {
    board.inert = true;
    void loadResultAssets().then(artwork => {
      if (!signal.aborted && recovery.current?.panel === pendingPanel) {
        showFinalPanel(pendingPanel.inventoryId, pendingPanel.result, artwork);
      }
    });
  }

  function setHover(land) {
    panelArt.replaceChildren();
    panel.hidden = !land;
    if (!land) {
      delete panel.dataset.landId;
      delete panel.dataset.slot;
      get('#quest-map-detail-land-name').textContent = '';
      get('#quest-map-detail-land-caption').textContent = '';
      return;
    }
    panel.dataset.landId = String(land.id);
    panel.dataset.slot = String(land.slot);
    get('#quest-map-detail-land-name').textContent = land.name;
    get('#quest-map-detail-land-caption').textContent = land.caption;
    appendTerrainArt(panelArt, assets, land, 40, 62);
  }

  function selectedLand() {
    return rendered?.definition?.positions?.find(land => land.slot === touchSelectedSlot);
  }

  function syncTouchSelection() {
    for (const hit of route.querySelectorAll('.quest-map-detail-land')) {
      hit.toggleAttribute('data-selected', Number(hit.dataset.slot) === touchSelectedSlot);
    }
    setHover(selectedLand());
  }

  function clearTouchSelection() {
    touchSelectedSlot = undefined;
    syncTouchSelection();
  }

  function fitDetailRoute(positions) {
    if (!positions?.length) return;
    const slots = positions.map(land => land.slot).filter(slot => Number.isInteger(slot) && slot >= 0 && slot < 15);
    const deepest = Math.floor(Math.max(0, ...slots) / 3);
    const bottom = detailRows[deepest] + 64;
    // Reserve the entrance pawn's space from the start so showing or moving it cannot shift the route.
    routeLayer.style.setProperty('--quest-route-height', `${bottom - detailRouteTop + 16}px`);
    routeLayer.style.setProperty('--quest-route-top', `${8 - detailRouteTop}px`);
  }

  function selectLand(land, hit, enabled) {
    if (touchSelectedSlot === land.slot || (enabled && quickMove.checked)) {
      if (enabled) void enterLand(land.slot, hit);
      return;
    }
    touchSelectedSlot = land.slot;
    syncTouchSelection();
  }

  get('.quest-map-map-pane').addEventListener('click', event => {
    if (detail.hidden || event.target.closest('.quest-map-detail-land, .quest-map-detail-info, .quest-map-detail-commands')) return;
    clearTouchSelection();
  }, { signal });

  function close(restoreFocus = true) {
    if (current().adventure) return;
    const closed = selectedId;
    selectedId = undefined;
    rendered = undefined;
    detail.hidden = copy.hidden = true;
    world.inert = false;
    world.removeAttribute('data-flag-redraw');
    picker.hidden = false;
    delete view.dataset.detailOpen;
    delete detail.dataset.inventoryId;
    delete detail.dataset.questStatus;
    delete detail.dataset.confirmationState;
    delete detail.dataset.progress;
    clearTouchSelection();
    route.replaceChildren();
    const row = get(`#quest-map-inventory > li[data-inventory-id="${closed}"]`);
    row?.querySelector('.quest-map-row-open')?.removeAttribute('aria-current');
    if (restoreFocus) focusForKeyboard(row?.querySelector('.quest-map-row-open') ?? picker);
  }

  function drawPawn(adventure, deck, firstLand) {
    if (!assets?.movement || !adventure || !firstLand) return;
    const { x, startY, yByColumn, durationMs } = assets.movement;
    const { slot, restartCount = 0 } = adventure;
    const next = `${x[(slot ?? firstLand.slot) % 3]}px, ${slot === null ? startY : yByColumn[Math.floor(slot / 3)]}px`;
    const restarting = pawnRestart !== restartCount;
    pawnRestart = restartCount;
    if (pawnOrigin !== next || restarting) {
      // QuestView replaces the pawn at the entrance on a restart, bypassing its normal Walk thread.
      pawn.style.transitionDuration = pawnOrigin && !restarting ? `${durationMs}ms` : '0ms';
      if (pawnOrigin && !restarting) pawnArrivesAt = performance.now() + durationMs;
      pawn.style.transform = `translate(${next})`;
      pawn.dataset.slot = slot === null ? 'start' : String(slot);
      pawnOrigin = next;
    }
    const cardId = deck?.index === adventure.deckIndex ? deck.cards.find(card => card.position === 0)?.cardId : undefined;
    if (!cardId || pawnCard === cardId) return;
    pawnCard = cardId;
    void loadCards([cardId]).then(cards => {
      if (signal.aborted || pawnCard !== cardId) return;
      const layer = assets.pawns?.[cards.get(cardId)?.characterId]?.frames?.[0];
      if (appendDetailArt(pawn, layer)) pawn.hidden = false;
    });
  }

  function readyBattleStage(land) {
    const layers = battleAssets?.stages?.[land?.stage]?.layers;
    if (!(land?.enemyId > 0) || !assets?.terrain?.[land.stage]?.hit || !battleAssets?.transition || !layers?.length) return false;
    if (!preparedStages.has(land.stage)) {
      const stage = { ready: false };
      preparedStages.set(land.stage, stage);
      void prepareQuestBattleStage(layers).then(ready => {
        if (signal.aborted) return;
        stage.ready = ready;
        const { encounter } = current().adventure ?? {};
        if (!ready && encounter?.restored && encounter.stage === land.stage) void onResumeError?.();
        else refresh();
      });
    }
    return preparedStages.get(land.stage).ready;
  }

  // A land can be entered when its battle stage is loaded, or when it has no enemy and ends the Quest or leads on.
  function landPassable(positions, land) {
    if (!peacefulLand(land)) return readyBattleStage(land);
    if (!assets?.terrain?.[land.stage]?.hit) return false;
    const authored = positions?.find(({ slot, id }) => slot === land.slot && id === land.id);
    if (!Array.isArray(authored?.nextSlots)) return false;
    if (authored.nextMask === 0) return true;
    const onward = authored.nextSlots.map(slot => landPassable(positions, positions.find(position => position.slot === slot)));
    return onward.includes(true);
  }

  function canEnterFirstLand({ firstLand: land, positions, mapId } = {}) {
    if (!land) return false;
    if (!peacefulLand(land)) return readyBattleStage(land);
    const standardTerrain = mapId === EX_MOONLAND_MAP_ID
      || (Number.isInteger(mapId) && ordinaryQuestProgressMap(mapId - 1) === mapId);
    return standardTerrain && landPassable(positions, land);
  }

  function terrainEventTimeLeft(adventure) {
    if (adventure?.state !== 'terrain-reward' || !Number.isFinite(adventure.terrainReceivedAt)) return 0;
    return Math.max(0, terrainEventDelay - (performance.now() - adventure.terrainReceivedAt));
  }

  function presentTerrainTreasure({ treasure, inventoryId, slot, restartCount = 0, visual, confirm, onDismiss }) {
    const artwork = loadResultAssets();
    const definitions = treasure.card ? loadCards([treasure.value]) : null;
    const elapsed = Number.isFinite(treasure.receivedAt) ? performance.now() - treasure.receivedAt : 0;
    const timer = setTimeout(async () => {
      const [assets, cards] = await Promise.all([artwork, definitions]);
      if (visual.aborted) return;
      const card = cards?.get(treasure.value);
      const panel = mountQuestTreasurePanel(view, {
        treasure, card, land: { inventoryId, slot, restartCount }, assets, signal: visual, onSound: onBattleSound,
        async onConfirm() {
          if (visual.aborted || await confirm?.() === false) return false;
          if (onDismiss && !visual.aborted) {
            panel.dispose();
            onDismiss();
          }
          return true;
        },
      });
      if (!(await panel.ready.catch(() => false)) && !visual.aborted) {
        panel.dispose();
        showTerrainReceipt(view, treasure, card, inventoryId, slot, visual, confirm, onDismiss);
      }
    }, Math.max(0, terrainTreasureDelay - elapsed));
    visual.addEventListener('abort', () => clearTimeout(timer), { once: true });
  }

  function syncTerrainReward(adventure) {
    const treasure = adventure?.fixedGemTreasure ?? adventure?.cardTreasure;
    if (adventure?.state !== 'terrain-reward' || !treasure) {
      if (terrainReward) {
        terrainReward.abort();
        terrainReward = undefined;
        board.inert = false;
      }
      return;
    }
    if (terrainReward || activeBattle || !scene?.confirmTerrainReward) return;
    const { inventoryId, slot, restartCount } = adventure;
    const lifetime = terrainReward = new AbortController();
    const visual = AbortSignal.any([signal, lifetime.signal]);
    board.inert = true;
    const eventTimeLeft = terrainEventTimeLeft(adventure);
    if (eventTimeLeft > 0) {
      const hideEvent = setTimeout(refresh, eventTimeLeft);
      visual.addEventListener('abort', () => clearTimeout(hideEvent), { once: true });
    }
    presentTerrainTreasure({
      treasure, inventoryId, slot, restartCount, visual,
      async confirm() {
        if (visual.aborted) return false;
        focusNextLand = document.activeElement?.matches(':focus-visible') === true;
        try {
          await scene.confirmTerrainReward({ signal });
          return true;
        } catch {
          focusNextLand = false;
          return false;
        }
      },
    });
  }

  function refresh() {
    if (signal.aborted || !board.parentNode) return;
    const { rows, energy, selectedDeck, startState, searchState, deckSelectionState, adventure } = current();
    view.dataset.startState = startState ?? 'unavailable';
    if (adventure) view.dataset.adventureState = adventure.state;
    else delete view.dataset.adventureState;
    const ownAdventure = adventure?.inventoryId === selectedId ? adventure : null;
    syncTerrainReward(ownAdventure);
    if (!selectedId) return;
    const row = rows.find(item => item.inventoryId === selectedId);
    if (!row || !detailStatuses.has(row.status)) {
      if (!activeBattle && !entering && !finishing) close();
      return;
    }
    const definition = definitions.get(row.questId);
    const firstLand = definition?.firstLand;
    const positions = definition?.positions;
    fitDetailRoute(positions);
    const firstReady = canEnterFirstLand(definition);
    detail.dataset.inventoryId = String(row.inventoryId);
    detail.dataset.questStatus = String(row.status);
    detail.dataset.confirmationState = row.confirmationState ?? (acknowledging === row.inventoryId ? 'busy' : 'ready');
    const statusText = adventure?.state === 'uncertain' ? '無法確認地形移動結果。'
      : startState === 'uncertain' ? '無法確認任務是否已開始。'
      : detail.dataset.confirmationState === 'uncertain' ? '無法確認任務已讀狀態。' : '';
    if (notice.textContent !== statusText) notice.textContent = statusText;
    get('#quest-map-detail-title').textContent = definition?.name || `任務 ${row.questId}`;
    get('#quest-map-detail-region').textContent = definition?.map ? `[地區]${definition.map}` : '';
    get('#quest-map-detail-points').textContent = Number.isInteger(definition?.difficulty) ? `[QuestPoint]: ＋${definition.difficulty}` : '';
    get('#quest-map-detail-caption').textContent = definition?.caption || '';
    const sender = get('#quest-map-detail-sender');
    sender.hidden = !row.senderName;
    sender.textContent = row.senderName ? `[送礼来的大小姐]：${row.senderName}` : '';
    route.inert = terrainInputTimer !== undefined || ownAdventure?.state === 'terrain-reward';
    for (const button of commands.children) {
      const command = button.dataset.questCommand;
      button.hidden = row.status === 2 ? command !== 'quit' : command === 'quit' ||
        (command === 'present' && Number.isInteger(energy) && definition?.ap > energy);
      if (command === 'drop' || command === 'present') {
        button.disabled = !scene?.[command === 'drop' ? 'drop' : 'present'] || !!adventure || starting || removing || row.status === 2;
      }
      if (command === 'quit') {
        button.disabled = !scene?.abort || removing || entering || route.inert || ownAdventure?.inventoryId !== row.inventoryId
          || !['started', 'between-lands'].includes(ownAdventure.state);
      }
      if (command === 'start') {
        const emptyDeck = selectedDeck && !selectedDeck.cards.some(card => card.position === 0);
        button.disabled = !scene?.start || !firstReady || ![0, 1, 6].includes(row.status) || !!adventure || starting ||
          searchState === 'busy' || deckSelectionState !== 'ready' || detail.dataset.confirmationState !== 'ready' ||
          (startState !== 'ready' && !(emptyDeck && startState === 'unavailable'));
      }
    }
    const progress = ownAdventure?.progress ?? null;
    if (Number.isInteger(progress)) detail.dataset.progress = String(progress);
    else delete detail.dataset.progress;
    const reachableSlots = new Set();
    if (!route.inert && ownAdventure?.state === 'started' && firstReady) reachableSlots.add(firstLand.slot);
    if (!route.inert && ownAdventure?.state === 'between-lands') {
      for (const next of ownAdventure.nextLands ?? []) {
        const land = positions?.find(({ slot, id, stage }) => slot === next.slot && id === next.id && stage === next.stage);
        const quiet = next.enemyId === 0 && peacefulLand(land) && !!assets?.terrain?.[land.stage]?.hit;
        if (quiet || readyBattleStage(land)) reachableSlots.add(land.slot);
      }
    }
    const reachableKey = [...reachableSlots].join(',');
    const visibleEventSlot = terrainEventTimeLeft(ownAdventure) > 0 ? ownAdventure.slot : null;
    if (rendered?.definition !== definition || rendered?.assets !== assets || rendered?.reachableKey !== reachableKey ||
        rendered?.progress !== progress || rendered?.visibleEventSlot !== visibleEventSlot) {
      rendered = { definition, assets, reachableKey, reachableSlots, progress, visibleEventSlot };
      paintDetailRoute(route, positions, assets, land => setHover(land ?? selectedLand()), reachableSlots, progress, visibleEventSlot, enterLand, selectLand);
      syncTouchSelection();
    }
    if (focusNextLand && ownAdventure?.state === 'between-lands' && reachableSlots.size) {
      focusNextLand = false;
      focusForKeyboard(route.querySelector('button.quest-map-detail-land'));
    }
    drawPawn(ownAdventure, selectedDeck, firstLand);
    if (!activeBattle && ownAdventure?.state === 'encounter' && ownAdventure.encounter) {
      const { encounter } = ownAdventure;
      const land = positions?.find(({ slot, stage }) => slot === ownAdventure.slot && stage === encounter.stage);
      if (readyBattleStage(land)) {
        const { layers } = battleAssets.stages[encounter.stage];
        const lifetime = activeBattle = new AbortController();
        const battleSignal = AbortSignal.any([lifetime.signal, signal]);
        const settlementArt = loadResultAssets();
        // QuestView.loading shows the DuelTable's ResultScene, whose WindowItemListPanel.init sorts the items.
        session?.sortAvatarItems?.();
        void mountQuestBattleEntry(view, board, {
          encounter, landSlot: ownAdventure.slot, layers, assets: battleAssets, signal: battleSignal, scene, loadCards,
          avatarName: readAvatarName?.() ?? '',
          resultPortraits: readResultPortraits(), readNextGrowth, subscribeNextGrowth,
          isCurrent: () => current().adventure?.encounter === encounter && current().adventure.state === 'encounter',
          onEncounter: stage => onEncounter?.({
            stage, isBoss: land.eventNo === bossLandEvent,
          }),
          onBattleFinish, onBattleSound, onAlert, onConfirm, onMapRestored, restoredLoading, autoResume: recovery?.autoResume,
          onAbandon() {
            if (battleSignal.aborted || activeBattle !== lifetime) return;
            lifetime.abort();
            activeBattle = undefined;
            get('#quest-battle-screen')?.remove();
            pawn.hidden = true;
            pawn.replaceChildren();
            pawnCard = pawnOrigin = pawnRestart = undefined;
            view.prepend(board);
            close(false);
            board.inert = false;
            onMapRestored?.();
            onBattleReturn?.('abandoned');
            focusForKeyboard(get('#quest-map-back'));
          },
          async returnToMap({ stand } = {}) {
            if (battleSignal.aborted || activeBattle !== lifetime || view.inert) return false;
            const restoreFocus = document.activeElement?.matches(':focus-visible');
            const settlement = await scene.returnFromBattle({ signal: battleSignal, encounterKey: encounter.key });
            if (battleSignal.aborted || activeBattle !== lifetime || !settlement?.canReturn) return false;
            const returned = current().adventure;
            const continuing = settlement.state === 'land-cleared' && returned?.inventoryId === settlement.inventoryId &&
              ['between-lands', 'terrain-reward'].includes(returned.state);
            if (!continuing && !settlement.quest) return false;
            if (!continuing) recovery?.showPanel(settlement.inventoryId, settlement.quest.result);
            const award = settlement.quest?.result === 0 ? settlement.receipt?.treasure : null;
            const gem = award?.type === 5 && Number.isInteger(award.amount) && award.value === award.amount ? award : null;
            // A character card arrives with its inventory row, a slot card or an item with its grant.
            const cardTreasure = Number.isInteger(award?.value) && (award.card ? award.card.cardId === award.value
              : Boolean(award.grant)) ? award : null;
            const [assets, treasureCards] = await Promise.all([
              continuing ? null : settlementArt,
              cardTreasure?.card ? loadCards([cardTreasure.value]) : null,
            ]);
            if (battleSignal.aborted || activeBattle !== lifetime) return false;
            // The confirmed map sits above the battlefield; reveal it before disposing of the result scene.
            view.prepend(board);
            board.hidden = false;
            onMapRestored?.();
            if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
              const timing = { duration: 360, easing: 'cubic-bezier(0.23, 1, 0.32, 1)', fill: 'both' };
              const animations = [board.animate([{ opacity: 0 }, { opacity: 1 }], timing)];
              const battle = get('#quest-battle-screen');
              if (battle) animations.push(battle.animate([{ opacity: 1 }, { opacity: 0 }], timing));
              const cancel = () => animations.forEach(animation => animation.cancel());
              battleSignal.addEventListener('abort', cancel, { once: true });
              try { await Promise.all(animations.map(animation => animation.finished)); } catch { /* Leaving the map cancels the return animation. */ }
              finally {
                battleSignal.removeEventListener('abort', cancel);
                cancel();
              }
            }
            if (battleSignal.aborted || activeBattle !== lifetime) return false;
            lifetime.abort();
            activeBattle = undefined;
            get('#quest-battle-screen')?.remove();
            // QuestView#questFinishHandler: a won Quest with a story number tells the story before the clear panel.
            const storyNo = settlement.quest?.result === 0 && !continuing ? definitions.get(settlement.questId)?.storyNo : 0;
            onBattleReturn?.(storyNo ? 'story' : undefined);
            if (continuing) {
              clearTouchSelection();
              board.inert = returned.state === 'terrain-reward';
              refresh();
              if (restoreFocus && !board.inert) focusForKeyboard(route.querySelector('button.quest-map-detail-land'));
              return true;
            }
            pawn.hidden = true;
            pawn.replaceChildren();
            pawnCard = pawnOrigin = pawnRestart = undefined;
            close(false);
            let clearShown = false;
            const showClear = (interactiveMap = Boolean(storyNo)) => {
              if (signal.aborted || clearShown) return;
              clearShown = true;
              // QuestView re-enables the map when the treasure or story closes, with the clear panel still above it.
              showFinalPanel(settlement.inventoryId, settlement.quest.result, assets, interactiveMap);
            };
            const slot = ownAdventure.slot;
            const settle = () => {
              if (gem) {
                presentTerrainTreasure({ treasure: gem, inventoryId: settlement.inventoryId, slot, visual: signal,
                  onDismiss: () => showClear(true) });
              } else if (cardTreasure) {
                const panel = mountQuestTreasurePanel(view, { treasure: cardTreasure, card: treasureCards?.get(cardTreasure.value), assets, signal,
                  onConfirm: () => showClear(true), onSound: onBattleSound });
                void panel.ready.catch(() => false).then(ready => {
                  if (ready) return;
                  panel.dispose();
                  showClear();
                });
              } else showClear();
            };
            if (!storyNo) {
              settle();
              return true;
            }
            board.inert = false;
            void playQuestStory(board, {
              storyNo, dialogues: settlement.dialogues ?? [], stand, avatarName: readAvatarName?.() ?? '', signal,
            }).then(() => {
              if (signal.aborted) return;
              // storyEnd: the quest track returns, then the chest (if any) and the clear panel.
              onBattleReturn?.('story-end');
              board.inert = true;
              settle();
            });
            return true;
          },
        }).catch(() => {
          if (battleSignal.aborted) return;
          lifetime.abort();
          if (encounter.restored) void onResumeError?.();
          else onAlert?.('quest-battle-unavailable', '未能載入戰鬥畫面，請重新進入任務。');
        });
      }
    }
  }

  async function startQuest(button) {
    if (starting || button.disabled || !selectedId || signal.aborted || view.inert) return;
    playBackClick();
    const { selectedDeck } = current();
    if (!selectedDeck?.cards.some(card => card.position === 0)) {
      onAlert?.('quest-empty-deck', '卡組是空的', button);
      return;
    }
    starting = true;
    const restore = document.activeElement === button;
    refresh();
    try {
      await scene.start(selectedId);
      if (!signal.aborted && !view.inert && restore && document.activeElement === document.body) {
        focusForKeyboard(route.querySelector('button.quest-map-detail-land'));
      }
    } catch (error) {
      if (signal.aborted || view.inert) return;
      if (error.kind === 'quest-start-rejected') {
        onAlert?.(error.kind, questRejections.get(error.code) ?? '無法開始任務', button);
      } else if (error.kind === 'quest-start-uncertain') {
        onAlert?.(error.kind, '無法確認任務是否已開始。', button);
      }
    } finally {
      starting = false;
      refresh();
    }
  }

  // QuestCtrl#deleteQuest: cs_quest_delete, and the panel returns to the world map once SC22 removes the row.
  async function removeQuest(inventoryId, message, focus) {
    if (removing || !scene?.drop || signal.aborted || view.inert) return false;
    removing = true;
    refresh();
    try {
      if (!await onConfirm?.('quest-drop', message, focus)) return false;
      await scene.drop(inventoryId);
      return true;
    } catch (error) {
      if (!signal.aborted && !view.inert && error.kind === 'quest-drop-uncertain') {
        onAlert?.(error.kind, '無法確認任務是否已刪除。', focus);
      }
      return false;
    } finally {
      removing = false;
      if (!signal.aborted) refresh();
    }
  }

  async function dropQuest(button) {
    if (button.disabled || !selectedId) return;
    playBackClick();
    if (await removeQuest(selectedId, '確定要刪除這個任務?', button) && !signal.aborted) close();
  }

  // QuestItem#clickHandler: the confirm quotes the search time left when the row was pressed.
  function dropPending(inventoryId, expiry, button) {
    if (current().adventure) return;
    playBackClick();
    const left = Number.isFinite(expiry) ? formatTimer(Math.max(0, expiry - performance.now())) : '';
    void removeQuest(inventoryId, `確定要刪除這個任務?${left}`, button);
  }

  // QuestCommandImage#presentClickHandler opens FriendListView#showSendQuest. FriendListContainer#clickSend confirms,
  // then QuestCtrl#sendQuest sends cs_send_quest, hides the list and returns to the world map without waiting.
  let presentFriends;
  function presentQuest(button) {
    if (button.disabled || removing || !selectedId || signal.aborted || view.inert) return;
    playBackClick();
    const inventoryId = selectedId;
    presentFriends?.dispose();
    presentFriends = mountLobbyFriend(view, {
      session, trigger: button, signal, listenTrigger: false,
      present: {
        async onSelect(row, name, { focus, signal: writeSignal, close: closeFriends }) {
          const definition = definitions.get(current().rows.find(item => item.inventoryId === inventoryId)?.questId);
          const message = `將任務「${definition?.name ?? ''}」送給${name}嗎？（消耗AP${definition?.ap ?? 0}點）`;
          if (!await onConfirm?.('quest-present', message, focus) || writeSignal.aborted || signal.aborted) return;
          const sending = scene.present(inventoryId, row.avatarId);
          void closeFriends();
          if (selectedId === inventoryId) close(false);
          try {
            await sending;
          } catch (error) {
            if (signal.aborted || view.inert) return;
            const back = get('#quest-map-back');
            if (error.kind === 'quest-present-rejected') {
              onAlert?.(error.kind, ERROR_STRINGS[error.code] ?? '贈送任務失敗。', back);
            } else if (error.kind === 'quest-present-uncertain') {
              onAlert?.(error.kind, '無法確認任務是否已贈送。', back);
            }
          }
        },
      },
    });
    void presentFriends.open();
  }

  // QuestCommandImage#quitClickHandler, then QuestServer#scQuestFinish waits 1.5 s before QuestCtrl#exitQuest shows
  // the failed panel over the world map.
  async function quitQuest(button) {
    if (button.disabled || removing || !selectedId || signal.aborted || view.inert) return;
    playBackClick();
    const inventoryId = selectedId;
    removing = true;
    refresh();
    let result;
    try {
      if (!await onConfirm?.('quest-abort', '確定要放棄整個任務？已消耗的 AP 和道具不會退還。', button)) return;
      result = await scene.abort(inventoryId);
    } catch (error) {
      if (!signal.aborted && !view.inert && error.kind === 'quest-abort-uncertain') {
        onAlert?.(error.kind, '無法確認任務是否已放棄。', button);
      }
      return;
    } finally {
      removing = false;
      if (!signal.aborted) refresh();
    }
    if (signal.aborted) return;
    const artwork = loadResultAssets();
    board.inert = true;
    pawn.hidden = true;
    pawn.replaceChildren();
    pawnCard = pawnOrigin = pawnRestart = undefined;
    close(false);
    const timer = setTimeout(async () => {
      const assets = await artwork;
      if (signal.aborted) return;
      showFinalPanel(inventoryId, result.result, assets);
    }, 1500);
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  }

  // The last land had no enemy: the Quest leaves the list at once, so its chest, if any, and the Clear panel
  // open over the world map.
  function walkPawnTo(slot) {
    const movement = assets?.movement;
    if (!movement || !Number.isInteger(slot)) return Promise.resolve();
    const next = `${movement.x[slot % 3]}px, ${movement.yByColumn[Math.floor(slot / 3)]}px`;
    if (pawnOrigin === next) return wait(pawnArrivesAt - performance.now());
    pawn.style.transitionDuration = pawnOrigin ? `${movement.durationMs}ms` : '0ms';
    pawn.style.transform = `translate(${next})`;
    pawn.dataset.slot = String(slot);
    pawnOrigin = next;
    return wait(movement.durationMs);
  }

  function wait(ms) {
    return new Promise(resolve => {
      const timer = setTimeout(resolve, Math.max(0, ms));
      signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    });
  }

  // The last land: the pawn walks onto it first. QuestServer#scQuestFinish and #scGetQuestTreasure each wait 1.5 s
  // (WaitThread) before QuestCtrl closes the Quest and QuestView raises the chest, then the Clear panel.
  async function showTerrainFinish({ finish, fixedGemTreasure, cardTreasure }, inventoryId, slot, receivedAt) {
    recovery?.showPanel(inventoryId, finish.result);
    const artwork = loadResultAssets();
    board.inert = true;
    finishing = true;
    try {
      await Promise.all([walkPawnTo(slot), wait(terrainTreasureDelay - (performance.now() - receivedAt))]);
    } finally {
      finishing = false;
    }
    if (signal.aborted) return;
    pawn.hidden = true;
    pawn.replaceChildren();
    pawnCard = pawnOrigin = pawnRestart = undefined;
    close(false);
    const showClear = async (interactiveMap = false) => {
      const assets = await artwork;
      if (signal.aborted) return;
      showFinalPanel(inventoryId, finish.result, assets, interactiveMap);
    };
    const treasure = fixedGemTreasure ?? cardTreasure;
    // Both waits have run by now, so the chest or the Clear panel opens as soon as the board closes.
    if (treasure) presentTerrainTreasure({ treasure: { ...treasure, receivedAt: treasure.receivedAt ?? receivedAt }, inventoryId, slot,
      visual: signal, onDismiss: () => showClear(true) });
    else void showClear();
  }

  async function enterLand(slot, target) {
    if (!scene?.enterLand || entering || activeBattle || !rendered?.reachableSlots.has(slot) || signal.aborted || view.inert) return;
    entering = true;
    const selectedLand = rendered.definition.positions?.find(land => land.slot === slot);
    if (peacefulLand(selectedLand)) {
      focusNextLand = !!selectedLand.emptyTerrain && target === document.activeElement && target.matches(':focus-visible');
      terrainInputTimer = setTimeout(() => {
        terrainInputTimer = undefined;
        refresh();
      }, terrainInputDelay);
      refresh();
    }
    const inventoryId = selectedId;
    try {
      const sentAt = performance.now();
      const result = await scene.enterLand(slot);
      if (result?.finish && !signal.aborted) void showTerrainFinish(result, inventoryId, slot, result.finish.receivedAt ?? sentAt);
    } catch (error) {
      clearTimeout(terrainInputTimer);
      terrainInputTimer = undefined;
      focusNextLand = false;
      if (signal.aborted || view.inert) return;
      refresh();
      const hit = route.querySelector(`[data-slot="${slot}"]`);
      if (error.kind === 'quest-land-rejected') {
        onAlert?.(error.kind, questRejections.get(error.code) ?? '無法進入此地區', hit);
      } else if (error.kind === 'quest-land-uncertain') {
        onAlert?.(error.kind, '無法確認地形移動結果。', hit);
      } else if (error.kind === 'quest-reward-unavailable') {
        onAlert?.(error.kind, '無法確認這個地形的角色卡獎勵。', hit);
      }
    } finally {
      entering = false;
    }
  }

  localBack.addEventListener('click', () => close(), { signal });
  void getCatalog(`${art}sources.json`, null, signal).then(({ detail: source, battle }) => {
    if (signal.aborted) return;
    if (!source || !battle) {
      if (current().adventure?.encounter?.restored) void onResumeError?.();
      if (!source) return;
    }
    assets = source;
    battleAssets = battle;
    for (const [key, label, title] of [['start', '開始', 'START'], ['drop', '丟棄', 'DELETE'], ['present', '贈送', 'PRESENT'], ['quit', '放棄', 'GIVEUP']]) {
      if (!assets.commands?.[key]) continue;
      const command = document.createElement('button');
      command.className = 'quest-map-art-button';
      command.type = 'button';
      command.disabled = true;
      command.dataset.questCommand = key;
      command.setAttribute('aria-label', label);
      const { up, over } = assets.commands[key];
      command.append(image(up.file, ''));
      if (over) command.append(image(over.file, 'quest-map-art-over'));
      const text = document.createElement('span');
      text.className = 'quest-map-command-label';
      text.textContent = title;
      text.setAttribute('aria-hidden', 'true');
      command.append(text);
      if (key === 'start') command.addEventListener('click', () => startQuest(command), { signal });
      if (key === 'drop') command.addEventListener('click', () => dropQuest(command), { signal });
      if (key === 'quit') command.addEventListener('click', () => quitQuest(command), { signal });
      if (key === 'present') command.addEventListener('click', () => presentQuest(command), { signal });
      commands.append(command);
    }
    refresh();
  }).catch(() => {
    if (!signal.aborted && current().adventure?.encounter?.restored) void onResumeError?.();
  });

  return {
    get inventoryId() { return selectedId; },
    refresh,
    dropPending,
    async open(id, { restored = false } = {}) {
      const { rows, adventure } = current();
      const row = rows.find(item => item.inventoryId === id);
      if (!row || !detailStatuses.has(row.status) || row.questId <= 0 || (adventure && !restored) || starting) return;
      get(`#quest-map-inventory > li[data-inventory-id="${selectedId}"] .quest-map-row-open`)?.removeAttribute('aria-current');
      if (selectedId !== id) {
        world.removeAttribute('data-flag-redraw');
        clearTouchSelection();
      }
      selectedId = id;
      get(`#quest-map-inventory > li[data-inventory-id="${id}"] .quest-map-row-open`)?.setAttribute('aria-current', 'true');
      detail.hidden = copy.hidden = false;
      world.inert = true;
      picker.hidden = true;
      view.dataset.detailOpen = '';
      refresh();
      if (!restored) {
        playBackClick();
        focusForKeyboard(localBack);
      }
      void loadDefinitions([row.questId]).then(() => {
        if (restored && !signal.aborted && current().adventure?.encounter?.restored && !definitions.has(row.questId)) {
          void onResumeError?.();
        }
      });
      if (!scene || row.status !== 0 || row.confirmationState === 'uncertain' || acknowledging) return;
      acknowledging = id;
      refresh();
      try {
        await scene.acknowledge(id);
      } catch {
        // A later snapshot carries any uncertainty about an already-sent request.
      } finally {
        acknowledging = undefined;
        if (!signal.aborted) refresh();
      }
    },
  };
}

function setupQuestObtained(view, signal, definitions, loadDefinitions) {
  const dialog = view.querySelector('#quest-map-search-result');
  const title = dialog.querySelector('#quest-map-search-result-title');
  const name = dialog.querySelector('#quest-map-search-result-name');
  const result = setupDialog(dialog, view, signal, { slide: false, dismissOnEscape: false, onDismiss: playBackClick });
  return function showObtained(row, opener, fromItem = false) {
    const inventoryId = String(row.inventoryId);
    const fallback = fromItem ? '新的任務' : `任務 ${row.questId}`;
    const definition = definitions.get(row.questId);
    dialog.dataset.inventoryId = inventoryId;
    name.textContent = definition?.name || fallback;
    result.show(opener);
    if (!fromItem) return;
    // When the use alert closes, focus the heading so OK still takes a separate action.
    title.focus({ preventScroll: true });
    if (!definition) {
      void loadDefinitions([row.questId]).then(() => {
        if (!signal.aborted && dialog.open && dialog.dataset.inventoryId === inventoryId) {
          name.textContent = definitions.get(row.questId)?.name || fallback;
        }
      });
    }
    return title;
  };
}

function setupSearchPreview(view, thumbnails, signal, { dialog, mapPane, scene, onAlert, loadDefinitions, showObtained }) {
  const name = dialog.querySelector('#quest-map-search-name');
  const thumbnail = dialog.querySelector('#quest-map-search-thumbnail');
  const slider = dialog.querySelector('#quest-map-search-time');
  const time = dialog.querySelector('#quest-map-search-time-value');
  const ap = dialog.querySelector('#quest-map-search-ap');
  const confirm = dialog.querySelector('#quest-map-search-confirm');
  const panel = setupDialog(dialog, view, signal, {
    onDismiss: playBackClick,
    fitWithin: { element: mapPane, width: 368, height: 152, widthFraction: .8 },
  });
  const uncertainMessage = '無法確認搜尋結果。重新登入後請先查看任務清單。';
  // QuestWorldMap gives the whole GetSendPanel this help text (toolTipOwnerArray), shown while Option help is on.
  attachFlexComponentToolTip(dialog, {
    stage: view, host: dialog, text: '搜索的設定。搜索時間越長越能找到稀有的任務。',
    enabled: () => getPreferences().toolTip, signal,
  });
  let selected;
  let submitting = false;

  function showTime() {
    const { index, label, seconds } = QUEST_SEARCH_TIMES[slider.valueAsNumber];
    time.textContent = label;
    time.dataset.seconds = String(seconds);
    slider.setAttribute('aria-valuetext', label);
    slider.style.setProperty('--quest-time-complete', `${100 * index / slider.max}%`);
  }

  slider.valueAsNumber = DEFAULT_QUEST_SEARCH_TIME;
  slider.addEventListener('input', showTime, { signal });
  showTime();

  function canSearch() {
    return !!scene && scene.snapshot.searchState === 'ready' && !submitting;
  }

  function updateConfirm() {
    confirm.disabled = !canSearch();
  }

  scene?.subscribe(updateConfirm, { signal });
  confirm.addEventListener('click', async () => {
    if (!selected || !dialog.open || !canSearch()) return;
    const { map, opener } = selected;
    const timerIndex = slider.valueAsNumber;
    const focusTarget = () => opener.isConnected ? opener : view.querySelector('#quest-map-region-open');
    submitting = true;
    updateConfirm();
    try {
      const request = scene.search(map.id, timerIndex);
      void panel.dismiss();
      const { row } = await request;
      if (signal.aborted || view.inert || timerIndex !== 0 || row.status !== 0 || row.questId <= 0) return;

      await loadDefinitions([row.questId]);
      if (signal.aborted || view.inert) return;
      showObtained(row, focusTarget());
    } catch (error) {
      if (signal.aborted || view.inert) return;
      const kind = error?.kind;
      if (kind === 'search-rejected') {
        onAlert?.('quest-search-rejected', searchRejections.get(error.code) ?? '搜尋失敗。', focusTarget());
      } else if (kind === 'search-uncertain') {
        onAlert?.('quest-search-uncertain', uncertainMessage, focusTarget());
      } else {
        onAlert?.('quest-search-error', '無法開始搜尋。', focusTarget());
      }
    } finally {
      submitting = false;
      if (!signal.aborted) updateConfirm();
    }
  }, { signal });

  return (map, opener) => {
    const state = scene?.snapshot.searchState;
    if (signal.aborted || view.inert || submitting || state === 'busy') return;
    if (state === 'uncertain') {
      onAlert?.('quest-search-uncertain', uncertainMessage, opener);
      return;
    }
    selected = { map, opener };
    updateConfirm();
    dialog.dataset.mapId = String(map.id);
    name.textContent = map.name;
    ap.textContent = String(map.ap);
    ap.setAttribute('aria-label', `搜尋消耗 ${map.ap} AP`);
    const file = thumbnails[map.id];
    if (file) thumbnail.src = art + file;
    else thumbnail.removeAttribute('src');
    thumbnail.hidden = !file;
    panel.show(opener);
  };
}

function addPickerButton(options, region, slot, type, signal, choose) {
  const button = document.createElement('button');
  const tutorial = type === 'tutorial';
  const page = tutorial ? 'tutorial' : String(region.index + 1);
  const stem = tutorial ? 'tutorial' : `normal-${page}`;
  const name = region.geography?.name ?? (tutorial ? 'MemoryLand' : `區域 ${page}`);
  const [x, y] = tutorial ? [304, 208] : pickerPositions[slot];
  button.className = 'quest-map-art-button quest-map-region-option';
  button.type = 'button';
  button.dataset.regionPage = page;
  button.dataset.regionType = type;
  button.disabled = !region.geography || !region.mapIds.length;
  button.setAttribute('aria-label', name);
  button.style.setProperty('--quest-picker-x', `${x - 32 + 12}px`);
  button.style.setProperty('--quest-picker-y', `${y - 64 + 8}px`);
  button.append(image(`quest-picker-${stem}-up.png`, ''), image(`quest-picker-${stem}-over.png`, 'quest-map-art-over'));
  button.addEventListener('click', () => choose(region), { signal });
  options.append(button);
  return button;
}

function addWorldArrow(world, direction, states, signal, choose) {
  if (!states) return null;
  const { up, over, hit } = states;
  const button = document.createElement('button');
  button.type = 'button';
  button.id = `quest-map-region-${direction}`;
  button.className = 'quest-map-art-button quest-map-world-arrow';
  button.setAttribute('aria-label', direction === 'previous' ? '上一個地圖區域' : '下一個地圖區域');
  button.style.zIndex = String(up.depth);
  place(button, hit);
  for (const [layer, className] of [[up, ''], [over, 'quest-map-art-over']]) {
    const visual = image(layer.file, className);
    place(visual, [layer.x - hit[0], layer.y - hit[1], layer.width, layer.height]);
    button.append(visual);
  }
  button.addEventListener('click', choose, { signal });
  world.append(button);
  return button;
}

async function mountQuestRegions(view, snapshot, signal, search) {
  const get = selector => view.querySelector(selector);
  // Battle recovery can detach the map while its region data is loading.
  const mapPane = get('.quest-map-map-pane');
  const searchPreview = get('#quest-map-search-preview');
  const world = get('#quest-map-world');
  const worldArt = world.querySelector('.quest-map-world-art');
  const progress = get('#quest-map-progress');
  const status = get('#quest-map-status');
  const regionName = get('#quest-map-region-name');
  const opener = get('#quest-map-region-open');
  const picker = get('#quest-map-region-picker');
  const options = picker.querySelector('.quest-map-region-options');
  const loadedMaps = new Map();
  let activeRegion;
  let activeProgress;
  let arrows = {};
  view.dataset.state = 'loading';
  opener.disabled = true;

  function updateState(value, message = '') {
    view.dataset.state = value;
    status.textContent = message;
    status.hidden = !message;
  }

  function readMap(id) {
    if (!loadedMaps.has(id)) {
      loadedMaps.set(id, getCatalog('/api/quest-catalog', new URLSearchParams({ map: id }), signal)
        .then(({ map }) => {
          if (map?.id !== id || typeof map.name !== 'string' || !map.name || !Number.isInteger(map.ap) || map.ap < 0) {
            throw new Error('Invalid quest map metadata.');
          }
          return map;
        }).catch(() => {
          loadedMaps.delete(id);
          return null;
        }));
    }
    return loadedMaps.get(id);
  }

  let geography;
  try {
    geography = await getCatalog(`${art}worlds.json`, null, signal);
    if (!Array.isArray(geography?.normal)) throw new Error('Invalid quest world asset manifest.');
  } catch {
    if (!signal.aborted) updateState('partial', '無法讀取地圖素材。');
    return;
  }
  if (signal.aborted) return;

  const pickerPanel = setupDialog(picker, view, signal, {
    slideOnClose: true,
    fitWithin: { element: mapPane, width: 384, height: 384 },
  });
  const openPreview = setupSearchPreview(view, geography.searchThumbnails ?? {}, signal, { ...search, dialog: searchPreview, mapPane });
  opener.addEventListener('click', () => pickerPanel.show(opener), { signal });
  opener.disabled = false;

  const menu = new Map();
  let current = snapshot;
  let normal;
  let tutorial;
  // QuestWorldMap.moveMap (another area picked) and nextClickHandler add `questFlag < cap` to the gauge's
  // visibility; QuestClearGauge.updateMap/labelInit (entry, flag or clear count update) check only flag > cap.
  let capHidesProgress = false;
  const flagOf = region => (region?.type === 'tutorial' ? current.tutorialQuestFlag : current.questFlag);
  const clearCountOf = state => activeRegion?.type === 'tutorial' ? state.tutorialQuestClearNum : state.questClearNum;
  function updateProgress() {
    if (activeProgress && !capHidesProgress) {
      paintProgress(progress, clearCountOf(current), activeProgress.map, activeProgress.position);
    }
  }
  function pick(region) {
    if (region !== activeRegion) {
      capHidesProgress = questProgressAtCap(region?.type, flagOf(region));
      void showRegion(region);
    }
    void pickerPanel.dismiss();
  }

  function updateRegions(next) {
    const previous = current;
    current = next;
    capHidesProgress = false;
    normal = ordinaryQuestRegions(next.questFlag).map(region => ({
      ...region, type: 'normal', geography: geography.normal.find(page => page.index === region.index),
    }));
    tutorial = { mapIds: [], ...tutorialQuestRegion(next.tutorialQuestFlag), type: 'tutorial', geography: geography.tutorial };
    menu.clear();
    options.replaceChildren();
    for (const region of normal) menu.set(region, addPickerButton(options, region, region.index, 'normal', signal, pick));
    menu.set(tutorial, addPickerButton(options, tutorial, 0, 'tutorial', signal, pick));
    const destination = activeRegion?.type === 'tutorial' ? tutorial
      : next.questFlag === previous.questFlag ? normal[activeRegion?.index] ?? normal.at(-1) : normal.at(-1);
    return showRegion(destination);
  }

  function changeRegion(region, direction) {
    if (direction === 'next') capHidesProgress = questProgressAtCap(region?.type, flagOf(region));
    void showRegion(region);
    focusForKeyboard(arrows[direction] ?? opener);
  }

  async function showRegion(region) {
    if (activeRegion !== region) search.resetMapViewport(region?.geography);
    activeRegion = region;
    activeProgress = null;
    const selection = menu.get(region);
    for (const button of menu.values()) button.removeAttribute('aria-current');
    selection?.setAttribute('aria-current', 'true');
    world.hidden = true;
    progress.hidden = true;
    regionName.hidden = true;
    arrows = {};
    if (!region?.geography || !region.mapIds.length) {
      delete view.dataset.mapId;
      delete view.dataset.regionPage;
      delete view.dataset.mapType;
      updateState('unsupported', '這個區域的地圖尚未開放檢視。');
      return;
    }
    const { geography: artPage, index, mapIds, type } = region;
    regionName.dataset.name = artPage.name;
    regionName.firstElementChild.textContent = artPage.name;
    regionName.hidden = false;
    view.dataset.mapId = String(mapIds.at(-1));
    view.dataset.regionPage = selection.dataset.regionPage;
    view.dataset.mapType = type;
    updateState('loading');

    const areas = appendLandmarks(worldArt, region, signal, async (id, target) => {
      const map = await readMap(id);
      if (map && activeRegion === region && !signal.aborted) openPreview(map, target);
    });
    if (type === 'normal') {
      const previous = normal[index - 1];
      const next = normal[index + 1];
      if (previous?.geography) arrows.previous = addWorldArrow(worldArt, 'previous', artPage.previous, signal,
        () => changeRegion(previous, 'previous'));
      if (next?.geography) arrows.next = addWorldArrow(worldArt, 'next', artPage.next, signal,
        () => changeRegion(next, 'next'));
    }
    world.hidden = false;

    const progressId = type === 'tutorial' ? tutorialQuestProgressMap(current.tutorialQuestFlag)
      : ordinaryQuestProgressMap(current.questFlag);
    const mapped = await Promise.all(Array.from(areas, async ([id, button]) => {
      const map = await readMap(id);
      if (signal.aborted || activeRegion !== region) return false;
      if (!map) return false;
      button.setAttribute('aria-label', map.name);
      if (view.dataset.searchState === 'busy') button.setAttribute('aria-disabled', 'true');
      button.disabled = false;
      if (id === progressId) {
        const marker = artPage.landmarks.find(entry => entry.id === id);
        activeProgress = { map, position: marker.progress };
        updateProgress();
      }
      return true;
    }));
    if (signal.aborted || activeRegion !== region) return;
    if (!mapped.length || mapped.some(valid => !valid)) updateState('partial', '無法讀取部分地圖資料。');
    else updateState('ready');
  }

  const initial = updateRegions(snapshot);
  search.scene?.subscribe?.(next => {
    if (!Object.hasOwn(next, 'questFlag')) return;
    if (next.questFlag !== current.questFlag || next.tutorialQuestFlag !== current.tutorialQuestFlag) {
      if (next.questFlag !== current.questFlag) {
        // QuestWorldMap replaces the ordinary art at default brightness, while the gauge keeps its own fade.
        world.toggleAttribute('data-flag-redraw', view.hasAttribute('data-detail-open'));
      }
      void updateRegions(next);
      return;
    }
    const changed = clearCountOf(next) !== clearCountOf(current);
    current = next;
    if (changed) {
      // QuestClearGauge reacts to SC28 without rebuilding the displayed map or its picker.
      capHidesProgress = false;
      updateProgress();
    }
  }, { signal });
  await initial;
}

function formatTimer(milliseconds) {
  const seconds = Math.ceil(milliseconds / 1000);
  const pad = number => String(number).padStart(2, '0');
  const minutes = pad(Math.floor(seconds / 60) % 60);
  const hours = pad(Math.floor(seconds / 3600) % 24);
  if (seconds >= 86400) return `[${Math.floor(seconds / 86400)}d${hours}h${minutes}m]`;
  return `[${seconds >= 3600 ? `${hours}:` : ''}${minutes}:${pad(seconds % 60)}]`;
}

function rowText(row, className, value) {
  const label = document.createElement('span');
  label.className = className;
  label.textContent = value;
  row.append(label);
  return label;
}

function createQuestRow(item, definitions, receiptTime, timers, selectedId) {
  const row = document.createElement('li');
  row.dataset.inventoryId = String(item.inventoryId);
  row.dataset.questId = String(item.questId);
  row.dataset.questStatus = String(item.status);
  const status = rowStatus[item.status];
  if (status) row.append(image(`quest-row-state-${status}.png`, 'quest-map-row-state'));
  const statusLabel = rowText(row, 'sr-only', rowStatusNames[item.status] ?? '');
  statusLabel.id = `quest-map-row-status-${item.inventoryId}`;

  const definition = definitions.get(item.questId);
  const undiscovered = item.questId === 0;
  const kind = undiscovered ? 'adventure' : rowKind[definition?.kind];
  if (kind) row.append(image(`quest-row-kind-${kind}.png`, 'quest-map-row-kind'));
  if (undiscovered || Number.isInteger(definition?.difficulty)) {
    rowText(row, 'quest-map-row-level', undiscovered ? 'Lv ?' : `Lv ${definition.difficulty}`);
  }
  const name = definition?.name || (undiscovered ? '搜索中' : `任務 ${item.questId}`);
  const label = document.createElement('div');
  label.className = 'quest-map-row-label';
  rowText(label, 'quest-map-row-name', name);
  row.append(label);
  if (undiscovered || Number.isInteger(definition?.rarity)) {
    row.append(image('quest-row-rarity.png', 'quest-map-row-rarity-art'));
    rowText(row, 'quest-map-row-rarity', undiscovered ? '?' : String(definition.rarity));
  }
  if (undiscovered || Number.isInteger(definition?.ap)) {
    row.append(image('quest-row-ap.png', 'quest-map-row-ap-art'));
    rowText(row, 'quest-map-row-ap', undiscovered ? '?' : `x${definition.ap}`);
  }
  // QuestItem sets its Flex help tip to quest.caption; an empty caption leaves an empty tip that stops the walk up.
  row.dataset.help = definition?.caption ?? '';
  if (!undiscovered && detailStatuses.has(item.status)) {
    const button = document.createElement('button');
    button.className = 'quest-map-row-open';
    button.type = 'button';
    button.setAttribute('aria-label', name);
    button.setAttribute('aria-controls', 'quest-map-detail');
    button.setAttribute('aria-describedby', statusLabel.id);
    if (item.inventoryId === selectedId) button.setAttribute('aria-current', 'true');
    row.append(button);
  } else if (item.status === 4) {
    // QuestItem#clickHandler: a Quest still being searched for asks to be deleted.
    const button = document.createElement('button');
    button.className = 'quest-map-row-open';
    button.type = 'button';
    button.dataset.questAction = 'drop';
    button.setAttribute('aria-label', `刪除 ${name}`);
    button.setAttribute('aria-describedby', statusLabel.id);
    row.append(button);
  } else if (row.dataset.help) {
    row.setAttribute('aria-description', row.dataset.help);
    row.tabIndex = 0;
  }
  const expiry = (item.receivedAt ?? receiptTime) + Math.max(0, item.findSeconds) * 1000;
  if (item.status === 4 && Number.isFinite(expiry)) {
    row.dataset.expiry = String(expiry);
    const remaining = rowText(label, 'quest-map-row-timer', '');
    remaining.setAttribute('role', 'timer');
    remaining.setAttribute('aria-live', 'off');
    timers.push({ remaining, expiry });
  }
  return row;
}

async function paintDeck(view, selected, damage, signal, loadCards, readNextGrowth, inspect) {
  const deck = view.querySelector('#quest-map-deck');
  const name = deck.querySelector('#quest-map-active-deck-name');
  const cards = deck.querySelector('#quest-map-deck-cards');
  cards.replaceChildren();
  if (!selected) {
    delete deck.dataset.deckIndex;
    name.textContent = '';
    return;
  }
  deck.dataset.deckIndex = String(selected.index);
  name.textContent = `${selected.index}. ${selected.name}`;

  const entries = selected.cards.filter(({ position }) => position >= 0 && position < 3);
  if (!entries.length) return;
  const slots = new Map();
  for (const { cardId, inventoryId, position } of entries) {
    const slot = document.createElement('li');
    slot.dataset.cardId = String(cardId);
    slot.dataset.inventoryId = String(inventoryId);
    slot.dataset.position = String(position);
    slot.textContent = `#${cardId}`;
    place(slot, [28 + 89 * position, 20]);
    cards.append(slot);
    if (!slots.has(cardId)) slots.set(cardId, []);
    slots.get(cardId).push({ slot, position });
  }
  const metadata = await loadCards([...slots.keys()]);
  for (const [id, positions] of slots) {
    const definition = metadata.get(id);
    if (signal.aborted || !definition) continue;
    const nextGrowth = readNextGrowth(definition);
    for (const { slot, position } of positions) {
      if (slot.parentElement !== cards) continue;
      if (definition.name) slot.textContent = definition.name;
      const canvas = document.createElement('canvas');
      canvas.className = 'quest-map-card-face';
      canvas.dataset.cardId = String(id);
      void renderCharacterCard(canvas, definition, { signal, damage: damage?.[position], nextGrowth, nextGrowthScale: .5 }).then(painted => {
        if (!painted || signal.aborted || slot.parentElement !== cards) return;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'quest-map-card-open';
        button.setAttribute('aria-label', `檢視${definition.name || '角色卡'}`);
        button.append(canvas);
        button.addEventListener('click', () => inspect(button, definition, damage?.[position] ?? 0), { signal });
        slot.replaceChildren(button);
      });
    }
  }
}

function fitQuestWorkspace(view, signal) {
  const map = view.querySelector('.quest-map-map-pane');
  const world = map.querySelector('#quest-map-world');
  const routeFrame = map.querySelector('.quest-map-detail-route-frame');
  const board = view.querySelector('.quest-map-board');
  const preview = view.querySelector('.quest-map-deck-preview');
  const viewport = mountQuestMapViewport(map, { signal,
    canInteract: () => board.isConnected && !board.inert && !view.inert && !world.hidden && !world.inert &&
      !board.hasAttribute('data-story-playing') && !view.querySelector('dialog:modal') });
  const fit = () => {
    if (!map.clientWidth || !map.clientHeight || !preview.clientWidth || !preview.clientHeight) return;
    viewport.resize();
    if (routeFrame.clientWidth && routeFrame.clientHeight) {
      // All five rows of the authored route, including the start, goal and event markers, fit in this extent.
      routeFrame.style.setProperty('--quest-detail-scale', Math.min(routeFrame.clientWidth / 304, routeFrame.clientHeight / detailRouteMaxHeight));
    }
    preview.style.setProperty('--quest-deck-scale', stageRect(preview).width / 325);
    view.style.setProperty('--quest-map-pane-width', `${map.clientWidth}px`);
  };
  const observer = new ResizeObserver(fit);
  observer.observe(map);
  observer.observe(routeFrame);
  observer.observe(preview);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  fit();
  return viewport.reset;
}

export function mountQuestMap(host, {
  session, snapshot, scene, recovery, onBack, onAlert, onConfirm, onEncounter, onBattleFinish, onBattleReturn, onBattleSound, restoredLoading, onResumeError,
}) {
  const template = document.createElement('template');
  template.innerHTML = layout;
  const view = template.content.firstElementChild;
  const lifetime = new AbortController();
  const { signal } = lifetime;
  const board = view.querySelector('.quest-map-board');
  const get = selector => view.querySelector(selector);
  const back = get('#quest-map-back');
  const detailBack = get('#quest-map-detail-back');
  view.toggleAttribute('data-resuming-battle', Boolean(snapshot.adventure?.encounter?.restored));
  void mountAvatarLayer(get('.avatar-layer'), {
    session, signal, idPrefix: 'quest-map', statusLayout: 'top', navigation: [back, detailBack],
  });
  const inventory = get('#quest-map-inventory');
  const capacity = get('#quest-map-capacity');
  const searchStatus = get('#quest-map-search-status');
  const deckControls = [[get('#quest-map-deck-previous'), -1], [get('#quest-map-deck-next'), 1]];
  let closeDeckInspection;
  // QuestList, QuestDeck (with its CharaCardClips in _EDIT_HELP) and QuestClearGauge each own a Flex help tip.
  const hideMapHelp = attachFlexComponentToolTips(view, {
    stage: () => get('.quest-map-workspace'),
    host: view,
    regions: true,
    rules: [
      ['#quest-map-deck-cards > li', '所擁有的角色卡。'],
      // In a Quest: QuestLandClip (a land that can be entered), QuestCharaClip, QuestDataClip and QuestMapClip.
      ['button.quest-map-detail-land', '現在可以開始的任務。'],
      ['#quest-map-detail-pawn > *', '角色的當前位置。'],
      ['#quest-map-detail-land-data > *, #quest-map-detail-land-caption', '地形的詳細資訊。'],
      // QuestPassClip and a QuestLandClip that cannot be entered set an empty tip, which stops the walk up to
      // QuestMapClip. QuestDataClip's command buttons show the map's tip.
      ['.quest-map-detail-route > *', null],
      ['.quest-map-detail-commands > *', '任務地圖。移動到選擇的地方，並進行戰鬥。'],
      // QuestDeck holds a CharaCardDeckClip with its own tip; the deck name label falls back to QuestDeck's.
      ['#quest-map-deck :is(.quest-map-deck-case, .quest-map-deck-tab, .quest-map-deck-tab > img)', '所擁有的牌組。\n顯示牌組中的卡片。'],
      ['#quest-map-active-deck-name', '在任務中使用的牌組。'],
      // A row's mouse area starts at x24 (its ::before); the state icon left of it belongs to QuestList.
      ['#quest-map-inventory > li', (node, x, y) => {
        const viewport = stageRect(inventory);
        const pointerY = stageRect(node).top + y;
        return x < 24 || pointerY < viewport.top || pointerY >= viewport.bottom ? '' : node.dataset.help || null;
      }],
      ['.quest-map-list', '現在可以開始的任務一覽。'],
      ['#quest-map-progress, #quest-map-progress > *', '當前攻略地區的任務完成度。'],
    ],
    enabled: () => getPreferences().toolTip && board.isConnected && !board.inert && !closeDeckInspection &&
      !board.hasAttribute('data-story-playing') && !view.querySelector('dialog:modal'), signal,
  });
  inventory.addEventListener('scroll', hideMapHelp, { signal, passive: true });
  const definitions = new Map();
  const definitionRequests = new Map();
  const showObtained = setupQuestObtained(view, signal, definitions, loadDefinitions);
  const cards = new Map();
  const cardRequests = new Map();
  const timers = [];
  let latest = snapshot;
  let timer;
  let selectingDeck = false;
  let deckPreview;
  const readNextGrowth = card => readCharacterNextGrowth(session.initialData, card);

  async function inspectDeckCard(opener, definition, damage) {
    if (closeDeckInspection || signal.aborted || board.inert || !board.isConnected) return;
    const scope = new AbortController();
    const layer = document.createElement('div');
    layer.className = 'quest-battle-layer quest-map-card-inspection';
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-modal', 'true');
    layer.setAttribute('aria-label', `檢視${definition.name || '角色卡'}`);
    layer.tabIndex = -1;
    layer.style.visibility = 'hidden';
    board.append(layer);
    let returnCard;
    let controls = [];
    const observer = new MutationObserver(() => {
      if (board.inert || !board.isConnected || board.hasAttribute('data-story-playing')) close();
    });
    const cleanup = () => {
      if (scope.signal.aborted) return;
      scope.abort();
      observer.disconnect();
      layer.remove();
      for (const [control, inert] of controls) control.inert = inert;
      signal.removeEventListener('abort', close);
      if (closeDeckInspection === close) closeDeckInspection = undefined;
      if (opener.isConnected && !board.inert && !signal.aborted) focusForKeyboard(opener);
    };
    const close = () => {
      returnCard?.();
      if (!scope.signal.aborted) cleanup();
    };
    closeDeckInspection = close;
    hideMapHelp();
    signal.addEventListener('abort', close, { once: true });
    observer.observe(board, { attributes: true, attributeFilter: ['inert', 'data-story-playing'] });
    observer.observe(view, { childList: true });
    const inspection = mountDeckCharacterInspection(layer, definition, scope.signal,
      { face: 'front', featIndex: 0, passiveIndex: 0, skillTab: 'active' },
      { elementId: 'quest-map-inspected-character', readNextGrowth, damage, showTurnCue: true });
    const painted = await inspection.ready;
    if (scope.signal.aborted) return;
    if (!painted || !opener.isConnected || board.inert || !board.isConnected) { close(); return; }
    const box = stageRect(opener);
    const origin = stageRect(layer);
    const scale = box.height / 240;
    place(inspection.card, [box.x - origin.x + box.width / 2 - 80 - 4 * scale,
      box.y - origin.y + box.height / 2 - 120, 168, 240]);
    inspection.card.style.scale = String(scale);
    controls = [...board.querySelectorAll(':scope > .quest-map-workspace, :scope > .avatar-layer')]
      .map(control => [control, control.inert]);
    for (const [control] of controls) control.inert = true;
    layer.style.visibility = '';
    layer.focus({ preventScroll: true });
    returnCard = focusQuestDeckCard(inspection.card, cleanup);
  }
  const details = setupQuestDetails(view, {
    scene, signal, recovery, definitions, loadDefinitions, loadCards, current: () => latest, onConfirm, session,
    readResultPortraits: () => session.readLibraryResultPortraits?.(), readNextGrowth, subscribeNextGrowth, onAlert, onEncounter,
    onBattleFinish, onBattleReturn, onBattleSound, restoredLoading, onResumeError, readAvatarName: () => session.initialData?.avatar?.name ?? '',
    onMapRestored: () => {
      view.removeAttribute('data-resuming-battle');
      displaySnapshot(latest, true);
    },
  });

  function subscribeNextGrowth(listener, options) {
    let { deckCollection, deckChoices } = session.initialData ?? {};
    session.subscribeAvatar?.(() => {
      const profile = session.initialData;
      if (deckCollection === profile?.deckCollection && deckChoices === profile?.deckChoices) return;
      ({ deckCollection, deckChoices } = profile ?? {});
      listener();
    }, options);
  }

  const updateTimers = () => {
    if (!board.parentNode) { clearInterval(timer); return false; }
    let running = false;
    const now = performance.now();
    for (const { remaining, expiry } of timers) {
      const milliseconds = Math.max(0, expiry - now);
      remaining.textContent = formatTimer(milliseconds);
      running ||= milliseconds > 0;
    }
    if (!running) clearInterval(timer);
    return running;
  };

  const paintRows = () => {
    clearInterval(timer);
    if (!board.parentNode) return;
    timers.length = 0;
    const scrollTop = inventory.scrollTop;
    const anchor = scrollTop > 0 && [...inventory.children].find(row => row.offsetTop + row.offsetHeight > scrollTop);
    const anchorOffset = anchor ? anchor.offsetTop - scrollTop : 0;
    const focused = document.activeElement;
    const rowFocus = inventory.contains(focused) ? focused.closest('li')?.dataset.inventoryId : null;
    const items = latest.rows.map(row => createQuestRow(row, definitions, latest.receivedAt, timers, details.inventoryId));
    inventory.replaceChildren(...items);
    const restoredAnchor = anchor && items.find(item => item.dataset.inventoryId === anchor.dataset.inventoryId);
    inventory.scrollTop = restoredAnchor ? restoredAnchor.offsetTop - anchorOffset : scrollTop;
    if (rowFocus) {
      const restored = items.find(item => item.dataset.inventoryId === rowFocus);
      focusForKeyboard(restored?.querySelector('.quest-map-row-open') ?? restored);
    }
    capacity.textContent = `${latest.rows.length}/${latest.capacity}`;
    capacity.classList.toggle('quest-map-capacity-full', latest.rows.length >= latest.capacity);
    if (updateTimers()) timer = setInterval(updateTimers, 1000);
  };

  function loadDefinitions(ids) {
    const requested = new Set(ids.filter(id => id > 0));
    const missing = Array.from(requested).filter(id => !definitionRequests.has(id));
    if (missing.length) {
      const query = new URLSearchParams();
      for (const id of missing) query.append('id', String(id));
      const reading = getCatalog('/api/quest-catalog', query, signal).then(({ quests }) => {
        if (signal.aborted) return;
        for (const quest of quests) if (requested.has(quest.id)) definitions.set(quest.id, quest);
        paintRows();
        details.refresh();
      }).catch(() => {
        for (const id of missing) definitionRequests.delete(id);
      });
      for (const id of missing) definitionRequests.set(id, reading);
    }
    return Promise.all(Array.from(requested, id => definitionRequests.get(id)));
  }

  async function loadCards(ids, { retryMissing = false, signal: consumerSignal } = {}) {
    if (signal.aborted || consumerSignal?.aborted) return cards;
    const missing = ids.filter(id => !cardRequests.has(id));
    if (missing.length) {
      const query = new URLSearchParams({ ids: missing.join(',') });
      const catalogSignal = consumerSignal ? AbortSignal.any([signal, consumerSignal]) : signal;
      const request = getCatalog('/api/deck-character-catalog', query, catalogSignal).then(metadata => {
        if (catalogSignal.aborted) return;
        for (const card of metadata.cards) if (missing.includes(card.id)) cards.set(card.id, card);
      }).catch(() => {}).finally(() => {
        // The catalog can omit unknown card IDs. Cache confirmed definitions only.
        for (const id of missing) {
          if (!cards.has(id) && cardRequests.get(id) === request) cardRequests.delete(id);
        }
      });
      for (const id of missing) cardRequests.set(id, request);
    }
    await Promise.all(ids.map(id => cardRequests.get(id)));
    if (retryMissing && ids.some(id => !cards.has(id))) return loadCards(ids, { signal: consumerSignal });
    return cards;
  }

  function displayDeckControls() {
    const state = latest.deckSelectionState ?? 'unavailable';
    view.dataset.deckSelectionState = state;
    for (const [button] of deckControls) {
      button.hidden = !!latest.adventure;
      button.setAttribute('aria-disabled', String(!!latest.adventure || state !== 'ready' || latest.searchState === 'busy' || selectingDeck || !scene));
    }
  }

  function displayDeck() {
    if (signal.aborted || !board.parentNode) return;
    const { selectedDeck, questDeckWounds } = latest;
    const damage = questDeckWounds?.find(deck => deck.deckIndex === selectedDeck?.index)?.damage;
    const { deckCollection, deckChoices } = session.initialData ?? {};
    if (deckPreview && deckPreview.selectedDeck === selectedDeck && deckPreview.deckCollection === deckCollection
        && deckPreview.deckChoices === deckChoices && deckPreview.damage === damage) return;
    closeDeckInspection?.();
    deckPreview = { selectedDeck, deckCollection, deckChoices, damage };
    void paintDeck(view, selectedDeck, damage, signal, loadCards, readNextGrowth, inspectDeckCard);
  }

  function displaySnapshot(next, force = false) {
    if (signal.aborted) return;
    const previous = latest;
    latest = next;
    if (!board.parentNode) return;
    back.hidden = !!next.adventure;
    detailBack.hidden = !!next.adventure;
    get('.quest-map-list').inert = !!next.adventure;
    displayDeckControls();
    displayDeck();
    if (force || view.dataset.searchState !== next.searchState) {
      view.dataset.searchState = next.searchState;
      searchStatus.textContent = next.searchState === 'busy' ? '正在等待伺服器回覆。' : '';
      for (const button of view.querySelectorAll('.quest-map-landmark-hit:not(:disabled)')) {
        if (next.searchState === 'busy') button.setAttribute('aria-disabled', 'true');
        else button.removeAttribute('aria-disabled');
      }
    }
    const changed = force || previous.capacity !== next.capacity || previous.rows.length !== next.rows.length ||
      next.rows.some((item, index) => {
        const old = previous.rows[index];
        return item.inventoryId !== old.inventoryId || item.questId !== old.questId || item.status !== old.status ||
          item.findSeconds !== old.findSeconds || item.receivedAt !== old.receivedAt || item.dueAt !== old.dueAt ||
          item.senderName !== old.senderName || item.confirmationState !== old.confirmationState;
      });
    if (changed) {
      paintRows();
      void loadDefinitions(next.rows.map(row => row.questId));
    }
    if (next.adventure && !details.inventoryId) void details.open(next.adventure.inventoryId, { restored: true });
    else details.refresh();
  }

  inventory.addEventListener('click', event => {
    if (latest.adventure) return;
    const button = event.target.closest('.quest-map-row-open');
    if (!button) return;
    const row = button.closest('li');
    if (button.dataset.questAction === 'drop') void details.dropPending(Number(row.dataset.inventoryId), Number(row.dataset.expiry), button);
    else void details.open(Number(row.dataset.inventoryId));
  }, { signal });
  for (const [button, delta] of deckControls) {
    button.addEventListener('click', async () => {
      if (!scene || latest.adventure || selectingDeck || latest.deckSelectionState !== 'ready' || latest.searchState === 'busy') return;
      selectingDeck = true;
      displayDeckControls();
      try {
        await scene.selectDeck(delta);
      } catch (error) {
        if (!signal.aborted && !view.inert && error?.kind === 'deck-select-uncertain') {
          onAlert?.('quest-deck-uncertain', '無法確認牌組切換。', button);
        }
      } finally {
        selectingDeck = false;
        if (!signal.aborted) displayDeckControls();
      }
    }, { signal });
  }
  back.addEventListener('click', () => {
    if (latest.adventure) return;
    back.disabled = true;
    playBackClick();
    onBack();
  }, { signal });

  paintRows();
  // QuestView adds ItemListButton (quest/btn_item.swf) at depth 37: it opens ItemListView. The map select, the
  // treasure panels and a story switch the quest container's mouse off, and a battle replaces the map.
  const itemTrigger = get('#quest-map-item-open');
  const itemDrawer = mountLobbyItem(view, { session, signal, trigger: itemTrigger, itemKind: 1,
    fitWithin: get('.quest-map-workspace'), slideFromTop: true,
    canOpen: () => !board.inert && !view.inert && !get('#quest-battle-screen') && !view.querySelector('dialog:modal'),
    canUseItem: row => scene?.canUseAvatarItem(row.inventoryId),
    onRowClick: playBackClick,
    async onUse(row, { signal: itemSignal, itemName, itemType }) {
      // WorldMapImage sets QuestCtrl.currentMapNo to the current area's last unlocked zero-based map.
      const mapIndex = view.dataset.mapId ? Number(view.dataset.mapId) - 1 : 0;
      const focus = get('#lobby-item-close');
      let obtainedFocus;
      const onQuestObtained = quest => {
        if (quest.questId > 0 && quest.status === 0 && !signal.aborted && !view.inert) {
          obtainedFocus = showObtained(quest, itemTrigger, true);
        }
      };
      try {
        const receipt = await scene.useAvatarItem(row.inventoryId, { mapIndex, signal: itemSignal, onQuestObtained });
        if (receipt) {
          if (itemType !== 0) {
            if (receipt.quest && !obtainedFocus) onQuestObtained(receipt.quest);
            const returnFocus = obtainedFocus?.closest('dialog')?.open ? obtainedFocus : itemTrigger;
            onAlert?.('quest-item-used', `使用${itemName}`, returnFocus);
          }
          void itemDrawer.close();
        }
        return receipt;
      } catch (error) {
        if (error?.kind === 'quest-item-rejected' && questItemRejections.has(error.code)) {
          onAlert?.('quest-item-rejected', questItemRejections.get(error.code), focus);
        }
        throw error;
      }
    },
  });
  displayDeck();
  host.append(view);
  const resetMapViewport = fitQuestWorkspace(view, signal);
  focusForKeyboard(back);
  displaySnapshot(scene?.snapshot ?? snapshot);
  scene?.subscribe(displaySnapshot, { signal });
  session.subscribeAvatar?.(displayDeck, { signal });
  void mountQuestRegions(view, snapshot, signal, { scene, onAlert, loadDefinitions, showObtained, resetMapViewport });
  void loadDefinitions(latest.rows.map(row => row.questId));

  return () => {
    lifetime.abort();
    clearInterval(timer);
    view.remove();
  };
}
