import { playQuestBattleEffect } from './bgm.js';
import { renderCharacterCard } from './character-card.js';
import { renderDeckSlotCard } from './lobby-deck-slot-card.js';
import { loadTreasureArt, renderGemCardFace } from './quest-treasure-panel.js';
import { PROFOUND_NOTICE, profoundNoticePage, profoundRewardName } from '/raid-data.js';

const raidArt = '/source-login/raid-art/';
const itemFrame = '/source-login/lobby-shop-art/card-frame-0.png'; // CardFrame.FRAME_GREEN
const stage = { width: 780, height: 680 };
const focalLength = stage.width / (2 * Math.tan(15 * Math.PI / 360));
const rankingRows = 10; // ProfoundNoticePanel._SHOW_RANKING_NUM
const startY = -120; // ProfoundNoticePanel._START_Y
// ProfoundNoticePanel._TITLE_SET and the LOCALE_TCN _MESSAGE_SET.
const titles = { [PROFOUND_NOTICE.get]: 'Get Profound', [PROFOUND_NOTICE.failed]: 'Profound Failed' };
const messages = {
  [PROFOUND_NOTICE.get]: '__FRIEND_NAME__發現渦「__PRF__」了！\n協助他將「__B_NAME__」擊破吧！\nBOSS的最大HP為「__B_HP__」！',
  [PROFOUND_NOTICE.win]: '成功擊破渦「__PRF__」了！\n恭喜！',
  [PROFOUND_NOTICE.failed]: '渦「__PRF__」的「__B_NAME__」擊破失敗。',
};
const rewardKey = ({ type, id, slotType }) => `${type}_${id}_${type === 2 ? slotType : 0}`;

function box(node, x, y, width, height) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  return node;
}

function picture(document, url, x, y, width, height) {
  const image = document.createElement('img');
  image.alt = '';
  image.draggable = false;
  image.src = url;
  return box(image, x, y, width, height);
}

function raidPicture(document, { file, x, y, width, height }) {
  if (!/^[a-z\d][a-z\d._-]*\.png$/i.test(file)) throw new Error('Invalid Raid artwork');
  return picture(document, raidArt + file, x, y, width, height);
}

function skinned(button, descriptor, source) {
  const [left, top, width, height] = descriptor.hit;
  box(button, left, top, width, height);
  for (const state of ['up', 'over', 'down']) {
    const layer = descriptor[state];
    const image = source(layer);
    box(image, layer.x - left, layer.y - top, layer.width, layer.height);
    image.dataset.buttonState = state;
    button.append(image);
  }
}

let itemIndex;
function readItems(signal) {
  itemIndex ??= fetch('/source-login/item-inventory-art/index.json', { redirect: 'error' })
    .then(response => (response.ok ? response.json() : null)).catch(() => null);
  return Promise.race([itemIndex, new Promise(resolve => { signal.addEventListener('abort', () => resolve(null), { once: true }); })]);
}

const catalogs = new Map();
/** The names, card faces and rank rewards ProfoundNoticePanel reads from the client's master data. */
async function readRewardCatalog(treasures, level, signal) {
  const query = new URLSearchParams();
  for (const treasure of treasures) if (treasure.type >= 1 && treasure.type <= 4) query.append('item', rewardKey(treasure));
  if (level !== null) query.append('level', String(level));
  const key = query.toString();
  if (!catalogs.has(key)) {
    catalogs.set(key, fetch(`/api/raid-reward-catalog?${key}`, { signal: AbortSignal.timeout(5000) })
      .then(response => (response.ok ? response.json() : null)).catch(() => null));
  }
  const catalog = await catalogs.get(key);
  if (!catalog) catalogs.delete(key);
  return signal.aborted ? null : catalog ?? { names: {}, cards: {}, bonus: null };
}

/** ItemCardClip and PartCardClip: the green frame, the picture, the name and the caption. */
async function itemFace(document, entry, [imageX, imageY]) {
  const { icon, name, caption } = entry ?? {};
  if (!icon || typeof icon.url !== 'string' || !icon.url.startsWith('/source-login/')) return null;
  const face = document.createElement('div');
  const frame = picture(document, itemFrame, 0, 0, 168, 240);
  let image;
  let loaded;
  if (icon.atlas) {
    // An avatar part's icon is one cell of a sheet.
    const { x, y, sheetWidth, sheetHeight } = icon.atlas;
    image = box(document.createElement('div'), imageX + icon.x, imageY + icon.y, icon.width, icon.height);
    Object.assign(image.style, { backgroundImage: `url("${icon.url}")`, backgroundPosition: `${-x}px ${-y}px`,
      backgroundSize: `${sheetWidth}px ${sheetHeight}px` });
    const sheet = document.createElement('img');
    sheet.src = icon.url;
    loaded = sheet.decode();
  } else {
    image = picture(document, icon.url, imageX + icon.x, imageY + icon.y, icon.width, icon.height);
    loaded = image.decode();
  }
  const title = box(document.createElement('span'), 0, 5, 164, 100);
  title.className = 'raid-notice-card-name';
  title.textContent = name ?? '';
  const text = box(document.createElement('span'), 15, 180, 144, 90);
  text.className = 'raid-notice-card-caption';
  text.textContent = caption ?? '';
  face.append(frame, image, title, text);
  await Promise.all([frame.decode(), loaded]);
  return face;
}

/** TreasureCardClip.createNoticeTreasure: the card of one reward, or null when its face cannot be built. */
async function rewardFace(document, treasure, catalog, signal) {
  try {
    const { type, id, num } = treasure;
    if (type === 1 || type === 2) {
      const card = catalog.cards?.[rewardKey(treasure)];
      const canvas = document.createElement('canvas');
      const drawn = card && await (type === 1 ? renderCharacterCard(canvas, card, { signal }) : renderDeckSlotCard(canvas, card, { signal }));
      return drawn ? canvas : null;
    }
    if (type === 3 || type === 4) {
      const items = await readItems(signal);
      return items ? await itemFace(document, (type === 3 ? items.items : items.parts)?.[id], type === 3 ? [83, 100] : [20, 35]) : null;
    }
    if (type === 5) {
      const art = await loadTreasureArt(null, signal);
      const face = document.createElement('div');
      return art && await renderGemCardFace(face, art.gem, num) ? face : null;
    }
  } catch { /* A reward without a face still shows its names. */ }
  return null;
}

/**
 * ProfoundNoticePanel: the win, reward and ranking notices on raid_win.swf and the found and failed notices on the
 * Lobby's information panel. `onNext(notice)` is its OK button; the caller answers with `show` or `hide`.
 */
export function mountRaidNotice(view, { art, session, signal, onNext }) {
  const document = view.ownerDocument;
  const window = document.defaultView;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const add = (parent, tag, className) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    parent.append(node);
    return node;
  };
  const root = add(view, 'section', 'raid-notice');
  root.id = 'lobby-raid-notice';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', '渦的通知');
  root.hidden = true;

  // VIEW_TYPE_RAID: ProfoundInfoImage with its labels, card and buttons.
  const raidPane = add(root, 'div', 'raid-notice-pane');
  const frames = art.notice.frames.map((frame) => {
    const image = raidPicture(document, frame);
    raidPane.append(image);
    return image;
  });
  const label = (className, x, y, width, height) => box(add(raidPane, 'p', `raid-notice-label ${className}`), x, y, width, height);
  const message = label('raid-notice-message', 120, 80, 300, 230);
  const bossName = label('', 163, 175, 250, 40);
  const finderName = label('', 163, 215, 250, 40);
  const foundRewards = [0, 1, 2].map(index => label('', 130, 65 + 15 * index, 250, 40));
  const joinReward = label('', 130, 135, 250, 40);
  const defeatRewards = [0, 1].map(index => label('', 130, 175 + 15 * index, 250, 40));
  const rankRewards = [0, 1, 2].map(index => label('', 130, 230 + 15 * index, 250, 40));
  const rankSet = (index) => {
    // RankingLabelSet: rank and damage share one 190 px box, the name starts 40 px in and the reward 200 px in.
    const y = 110 + 16 * index;
    const row = { rank: label('raid-notice-rank', 35, y, 190, 16), name: label('raid-notice-plain', 75, y, 190, 16),
      damage: label('raid-notice-plain raid-notice-damage', 35, y, 190, 16), reward: label('raid-notice-plain', 235, y, 190, 16) };
    row.show = (visible) => { for (const part of [row.rank, row.name, row.damage, row.reward]) part.hidden = !visible; };
    row.set = (rank, name, damage, rewards = '') => {
      // "N位" in the embedded Bradley face, which has no glyph for 位.
      row.rank.textContent = rank > 0 ? String(rank) : '--';
      row.name.textContent = name;
      row.damage.textContent = `[${damage}]`;
      row.reward.textContent = damage > 0 ? rewards : '';
      row.show(true);
    };
    row.show(false);
    return row;
  };
  const myRank = rankSet(0);
  // RankingLabelSet.resetPos(35, 63) leaves the reward label where the constructor put it.
  for (const [part, x] of [[myRank.rank, 35], [myRank.name, 75], [myRank.damage, 35]]) Object.assign(part.style, { left: `${x}px`, top: '63px' });
  const rankList = Array.from({ length: rankingRows }, (_, index) => rankSet(index));
  const cardStage = add(raidPane, 'div', 'raid-notice-card-stage');
  const number = box(add(raidPane, 'p', 'raid-notice-number'), 470, 250, 96, 48);
  number.hidden = true;
  const button = (key, name) => {
    const node = add(raidPane, 'button', 'raid-art-button');
    node.type = 'button';
    node.id = `lobby-raid-notice-${key}`;
    node.setAttribute('aria-label', name);
    return node;
  };
  const ok = button('ok', 'OK');
  const backButton = button('back', '上一頁');
  const nextButton = button('next', '下一頁');
  skinned(ok, art.buttons.noticeOk, layer => raidPicture(document, layer));
  skinned(backButton, art.buttons.noticeBack, layer => raidPicture(document, layer));
  skinned(nextButton, art.buttons.noticeNext, layer => raidPicture(document, layer));

  // VIEW_TYPE_LOBBY: LoginInfoImage in news mode, read from the Lobby's information panel art.
  const lobbyPane = add(root, 'div', 'raid-notice-pane');
  const lobbyTitle = box(add(lobbyPane, 'p', 'raid-notice-lobby-title'), 300, 166, 150, 30);
  const lobbyMessage = box(add(lobbyPane, 'p', 'raid-notice-lobby-message'), 210, 200, 400, 300);
  const lobbyOk = add(lobbyPane, 'button', 'raid-art-button');
  lobbyOk.type = 'button';
  lobbyOk.id = 'lobby-raid-notice-lobby-ok';
  lobbyOk.setAttribute('aria-label', 'OK');
  let lobbyArt;
  async function readLobbyArt() {
    if (lobbyArt !== undefined) return lobbyArt;
    try {
      const response = await fetch('/source-login/lobby-achievement-art/index.json', { redirect: 'error', signal });
      const index = response.ok ? await response.json() : null;
      const source = ({ file, x, y, width, height }) => picture(document, `/source-login/lobby-achievement-art/${file}`, x, y, width, height);
      if (index && lobbyArt === undefined) {
        lobbyPane.prepend(source(index.panel), source(index.portrait));
        skinned(lobbyOk, index.ok, source);
        lobbyArt = true;
      }
    } catch { lobbyArt ??= false; }
    return lobbyArt ?? false;
  }

  let current = null;
  let enabled = false;
  let y = 0; // The panel's own y: 0 until its first hide leaves it at _START_Y.
  let motion;
  let sequence = new AbortController();
  let ranking = [];
  let page = 0;
  let bonus = null;

  const pause = (ms, scope) => new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(true), ms);
    scope.addEventListener('abort', () => { window.clearTimeout(timer); resolve(false); }, { once: true });
  });

  function slide(targetY, ms, easing, after) {
    motion?.cancel();
    const from = y;
    y = targetY;
    root.style.translate = `0 ${targetY}px`;
    if (from === targetY || reduced.matches) {
      after?.();
      return;
    }
    motion = root.animate({ translate: [`0 ${from}px`, `0 ${targetY}px`] }, { duration: ms, easing });
    if (after) motion.finished.then(after, () => {});
  }

  function paintRanking(turned = true) {
    if (turned) {
      const state = profoundNoticePage(page, ranking.length);
      page = state.page;
      backButton.hidden = !state.back;
      nextButton.hidden = !state.next;
    }
    // ProfoundNoticePanel.updateRanking walks the first ten rows of the list, whatever the page.
    const length = Math.min(ranking.length, rankingRows);
    for (let index = 0; index < length; index += 1) {
      const row = ranking[index + page * rankingRows];
      if (row) {
        const rewards = (bonus?.rank ?? []).filter(({ min, max }) => min <= row.rank && row.rank <= max).map(({ label: text }) => text);
        rankList[index].set(row.rank, row.name, row.damage, rewards.join('+'));
      } else rankList[index].show(false);
    }
  }

  function setRanking(notice, turned) {
    ranking = notice.ranking;
    myRank.set(notice.selfRank, session.initialData.avatar?.name ?? '', notice.selfDamage);
    paintRanking(turned);
  }

  async function flip(card, back, face, scope) {
    // FlipCardThread.run: SE.playCharaCardRotate as the turn starts.
    playQuestBattleEffect('flip', scope);
    if (!reduced.matches) {
      face.style.scale = '-1 1';
      const started = window.performance.now();
      await new Promise((resolve) => {
        const frame = (now) => {
          if (scope.aborted) return resolve();
          const ratio = Math.min(1, (now - started) / 300);
          const angle = 180 * (ratio === 1 ? 1 : 1 - 2 ** (-10 * ratio));
          card.style.transform = `rotateY(${angle}deg)`;
          // TreasureCardClip.rotationY: the face takes over from 94 degrees.
          face.hidden = angle < 94;
          back.hidden = !face.hidden;
          if (ratio === 1) resolve();
          else window.requestAnimationFrame(frame);
        };
        window.requestAnimationFrame(frame);
      });
      if (scope.aborted) return;
    }
    card.style.transform = 'none';
    face.style.scale = '';
    back.hidden = true;
    face.hidden = false;
  }

  /** ProfoundNoticePanel.setNotice and show. */
  async function show(notice) {
    sequence.abort();
    sequence = new AbortController();
    const scope = AbortSignal.any([signal, sequence.signal]);
    current = notice;
    const { type } = notice;
    const lobby = type === PROFOUND_NOTICE.get || type === PROFOUND_NOTICE.failed;
    const rankingType = type === PROFOUND_NOTICE.ranking;
    cardStage.replaceChildren();
    number.hidden = true;
    for (const [index, frame] of frames.entries()) frame.hidden = lobby || index !== type - PROFOUND_NOTICE.win;
    // A label keeps its text between notices; setNotice only changes which labels show.
    if (!rankingType) {
      myRank.show(false);
      for (const row of rankList) row.show(false);
      backButton.hidden = nextButton.hidden = true;
    }
    let face = Promise.resolve(null);
    let treasure = null;
    if (lobby) {
      lobbyTitle.textContent = titles[type];
      lobbyMessage.textContent = messages[type].replace('__FRIEND_NAME__', notice.finderName ?? '').replace('__PRF__', notice.name)
        .replace('__B_NAME__', notice.bossName).replace('__B_HP__', String(notice.bossHp ?? ''));
    } else if (type === PROFOUND_NOTICE.win) {
      message.textContent = messages[type].replace('__PRF__', notice.name);
      message.hidden = false;
      bossName.textContent = notice.bossName;
      finderName.textContent = notice.finderName;
      bossName.hidden = finderName.hidden = false;
      for (const node of [...foundRewards, joinReward, ...defeatRewards, ...rankRewards]) node.hidden = true;
    } else if (type === PROFOUND_NOTICE.reward) {
      message.hidden = bossName.hidden = finderName.hidden = true;
      treasure = notice.treasure;
      const groups = notice.rewards.split('-').map(group => group.split('+').map((item) => {
        const [kind, id, num, slotType] = item.split('_').map(value => Number.parseInt(value, 10) || 0);
        return { type: kind, id, num, slotType };
      }).filter(item => item.type !== 0));
      const [all = [], rank = [], defeat = [], found = []] = groups;
      const catalog = readRewardCatalog([...all, ...rank, ...defeat, ...found], null, scope);
      for (const node of [...foundRewards, joinReward, ...defeatRewards, ...rankRewards]) node.hidden = true;
      void catalog.then((loaded) => {
        if (!loaded || current !== notice) return;
        const names = list => list.map(item => profoundRewardName(item, loaded.names));
        const fill = (nodes, list) => nodes.forEach((node, index) => {
          node.textContent = list[index] ?? '';
          node.hidden = !list[index];
        });
        const joined = names(all);
        joinReward.textContent = joined.join('+');
        joinReward.hidden = joined.length === 0;
        fill(rankRewards, names(rank));
        fill(defeatRewards, names(defeat));
        fill(foundRewards, names(found));
      });
      face = catalog.then(loaded => (loaded ? rewardFace(document, treasure, loaded, scope) : null));
    } else {
      // The found bonus line is written into the hidden message label, so the frame shows only the two lists.
      message.hidden = bossName.hidden = finderName.hidden = true;
      for (const node of [...foundRewards, joinReward, ...defeatRewards, ...rankRewards]) node.hidden = true;
      for (const row of rankList) row.show(true);
      page = 0;
      bonus = null;
      setRanking(notice, true);
      void readRewardCatalog([], notice.treasureLevel, scope).then((loaded) => {
        if (!loaded || current !== notice) return;
        bonus = loaded.bonus;
        paintRanking(false);
      });
    }
    if (lobby && !await readLobbyArt()) lobbyOk.textContent = 'OK';
    if (scope.aborted) return;
    raidPane.hidden = lobby;
    lobbyPane.hidden = !lobby;
    root.style.left = lobby ? '0' : `${art.notice.origin[0]}px`;
    ok.hidden = true;
    enabled = true;
    root.hidden = false;
    root.dataset.type = String(type);
    root.dataset.profoundId = String(notice.profoundId);
    root.dataset.state = 'showing';
    slide(lobby ? 0 : art.notice.origin[1], 300, 'cubic-bezier(.25, .46, .45, .94)');
    if (lobby) lobbyOk.focus({ preventScroll: true });
    if (treasure) {
      const built = await face;
      if (scope.aborted) return;
      if (built) {
        // The clip sits at (440, 170): its frame spans 80 px to the left and 88 px to the right of the turning axis.
        const card = box(add(cardStage, 'div', 'raid-notice-card'), 360, 50, 168, 240);
        const back = picture(document, '/source-login/quest-result-art/treasure-card-back.png', 0, 0, 168, 240);
        built.classList.add('raid-notice-card-face');
        built.hidden = true;
        card.append(back, built);
        await back.decode().catch(() => {});
        if (!reduced.matches && !await pause(200, scope)) return;
        await flip(card, back, built, scope);
        if (scope.aborted) return;
        // FlipCardThread.fin: TreasureCardClip.showNum. A Gem reward hands its amount to the card, not to the count.
        if (treasure.num > 1 && treasure.type !== 5) {
          number.replaceChildren('x');
          add(number, 'span').textContent = String(treasure.num);
          number.hidden = false;
        }
      }
    }
    ok.hidden = false;
    root.dataset.state = 'ready';
    (lobby ? lobbyOk : ok).focus({ preventScroll: true });
  }

  /** ProfoundNoticePanel.hide. */
  function hide() {
    sequence.abort();
    current = null;
    if (!enabled) return;
    enabled = false;
    root.dataset.state = 'hiding';
    slide(startY, 150, 'cubic-bezier(.39, .575, .565, 1)', () => {
      if (!enabled) root.hidden = true;
    });
  }

  const press = () => {
    if (!current || root.dataset.state === 'hiding') return;
    cardStage.replaceChildren();
    number.hidden = true;
    onNext(current);
  };
  ok.addEventListener('click', press, { signal });
  lobbyOk.addEventListener('click', press, { signal });
  nextButton.addEventListener('click', () => { page += 1; paintRanking(); }, { signal });
  backButton.addEventListener('click', () => { page -= 1; paintRanking(); }, { signal });
  signal.addEventListener('abort', () => { sequence.abort(); motion?.cancel(); }, { once: true });
  cardStage.style.perspective = `${focalLength}px`;
  cardStage.style.perspectiveOrigin = `${stage.width / 2 - art.notice.origin[0]}px ${stage.height / 2 - art.notice.origin[1]}px`;

  return Object.freeze({
    root,
    show,
    hide,
    get enabled() { return enabled; },
    /** ProfoundNotice.PRF_RESULT_RANKING_UPD: the shown ranking notice reads its rows again. */
    updateRanking(notice) { if (current === notice && notice.type === PROFOUND_NOTICE.ranking) setRanking(notice, false); },
  });
}
