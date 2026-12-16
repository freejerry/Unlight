// The responsive Lobby: the same entrances, status, ranking and notices as the original LobbyView, laid out for any
// window. Every scene it opens is redrawn for the responsive client.
import { openSerialDialog } from '../lib/serial.js';
import { renderLobbyAvatar } from '/source-login/lobby-avatar.js';
import { mountLobbyAchievementNotices } from '/source-login/lobby-achievement.js';
import { ERROR_STRINGS } from '/source-login/error-strings.js';
import { readNews } from '/news.js';
import { h, fmt } from '../lib/dom.js';
import { layout, onLayout } from '../lib/layout.js';
import { playScene, sound } from '../lib/audio.js';
import { alertDialog, confirmDialog } from '../lib/dialog.js';

const ART = '/source-login/lobby-art/';
// Scenes with their own responsive screen.
const REDRAWN = new Set(['deck', 'quest', 'match', 'raid', 'shop', 'item', 'darkroom', 'library', 'options', 'record', 'friend', 'tutorial']);
// The bag drawer's quick use is the inventory screen here.
const ROUTES = { bag: 'item' };
const HOVER = `${ART}hover/`;

// Each entrance: the original button art (entrance_ch.swf symbols), its label and the scene it opens.
const HALLS = [
  { key: 'shop', symbol: 'btn_i', label: 'Shop', name: '商店', tip: '購買卡片和道具', wide: true },
  { key: 'darkroom', symbol: 'btn_j', label: 'Darkroom', name: '暗房', tip: '抽獎取得卡片與道具', wide: true },
  { key: 'deck', symbol: 'btn_g', label: 'Deck', name: '牌組', tip: '瀏覽和編輯卡組' },
  { key: 'item', symbol: 'btn_e', label: 'Item', name: '道具', tip: '確認和使用道具' },
  { key: 'library', symbol: 'btn_c', label: 'Library', name: '圖書館', tip: '卡片名單與故事劇情' },
];
const PLAYS = [
  { key: 'match', symbol: 'btn_f', label: 'Duel', name: '對戰', tip: '與其他玩家對戰' },
  { key: 'quest', symbol: 'btn_b', label: 'Quest', name: '任務', tip: '在各個區域進行任務' },
  { key: 'raid', symbol: 'btn_k', label: 'Raid', name: '襲擊', tip: '多人挑戰強大的 Boss' },
];
const UTILITIES = [
  { key: 'record', icon: 'record', name: '戰績' },
  { key: 'friend', icon: 'friend', name: '好友' },
  { key: 'bag', icon: 'item', name: '背包' },
];
const MORE = [
  { key: 'serial', name: '虛擬寶物序號輸入' },
  { key: 'tutorial', name: '遊戲教學' },
  { key: 'options', name: '設定' },
];
const RANK_TABS = [
  { tab: 1, label: 'Battle Point', sub: '總計' },
  { tab: 0, label: 'Battle Point', sub: '本週' },
  { tab: 2, label: 'Quest Point', sub: '總計' },
  { tab: 3, label: 'Quest Point', sub: '本週' },
];
const RANK_ROWS = 10;
const RANK_PAGES = 10;
const ARROWS = { 0: 'ranking-arrow-1.png', 2: 'ranking-arrow-3.png', 3: 'ranking-arrow-4.png', 4: 'ranking-arrow-5.png' };

let hoverIndex;
const readHoverIndex = () => (hoverIndex ??= fetch(`${HOVER}index.json`).then(r => (r.ok ? r.json() : null)).catch(() => null));
let levelTable;
const readLevels = () => (levelTable ??= fetch('/source-login/avatar-levels.json').then(r => (r.ok ? r.json() : null)).catch(() => null));
let standCatalogue;
const readStands = () => (standCatalogue ??= fetch(`${ART}favorite-stands.json`).then(r => (r.ok ? r.json() : null)).catch(() => null));

function svg(path) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  node.setAttribute('viewBox', '0 0 24 24');
  node.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  node.append(shape);
  return node;
}
const ICONS = {
  menu: 'M3 6h18v2H3zm0 5h18v2H3zm0 5h18v2H3z',
  rank: 'M7 21v-8h3v8zm7 0V3h3v18zM0 21v-5h3v5zm21 0v-11h3v11z',
  info: 'M11 7h2v2h-2zm0 4h2v6h-2zm1-9a10 10 0 1 0 0 20 10 10 0 0 0 0-20z',
  home: 'M12 3 2 12h3v8h5v-5h4v5h5v-8h3z',
  close: 'M18.3 5.7 12 12l6.3 6.3-1.4 1.4L10.6 13.4 4.3 19.7 2.9 18.3 9.2 12 2.9 5.7 4.3 4.3l6.3 6.3 6.3-6.3z',
};

// One original entrance button: the idle art, and on hover or focus the SWF's own looping animation strip.
function entranceArt(symbol, index) {
  const source = index?.buttons?.[symbol];
  const wrap = h('span.entrance-art');
  wrap.append(h('img.up', { src: `${HOVER}${symbol}-up.png`, alt: '', draggable: false }));
  wrap.append(h('img.over', { src: `${HOVER}${symbol}-over.png`, alt: '', draggable: false }));
  const motion = source?.animation;
  if (motion?.file && motion.frameCount > 1) {
    const strip = h('img.strip', { src: `${HOVER}${motion.file}`, alt: '', draggable: false });
    strip.style.setProperty('--frames', String(motion.frameCount));
    strip.style.setProperty('--frame-ms', `${motion.frameCount * motion.frameMs}ms`);
    wrap.append(h('span.strip-box', null, strip));
  }
  return wrap;
}

export function mountLobby(host, { signal, app, firstVisit = false }) {
  const session = app.session;
  const avatar = () => session?.initialData?.avatar ?? {};
  playScene('lobby');
  const open = (target, event) => {
    event?.preventDefault();
    if (busyNotices()) return;
    sound('click');
    closeSheet();
    if (target === 'serial') { openSerialDialog(session); return; }
    if (ROUTES[target]) app.go(ROUTES[target]);
    else if (REDRAWN.has(target)) app.go(target);
  };

  // ---- Status bar --------------------------------------------------------------------------------------------
  const nameValue = h('span.name');
  const levelValue = h('b');
  const gemValue = h('span');
  const expFill = h('i');
  const expText = h('span.exp-text');
  const apFill = h('i');
  const apText = h('span');
  const stars = h('img.stars', { alt: '', hidden: true });
  const starsChip = h('span.chip.duel-chip', { title: '今日剩餘的免費對戰次數' }, h('b', null, 'Free'), stars, h('span.count'));
  const friendBadge = h('span.badge', { hidden: true });

  const utilityButtons = UTILITIES.map(entry => h('button.icon-btn.utility', {
    type: 'button', title: entry.name, 'aria-label': entry.name, dataset: { target: entry.key },
    on: { click: event => open(entry.key, event) },
  }, h('img', { src: `${ART}${entry.icon}.png`, alt: '' }), h('span.utility-label', null, entry.name),
    entry.key === 'friend' ? friendBadge : null));

  const rankButton = h('button.icon-btn.only-compact', { type: 'button', title: '排行榜', 'aria-label': '排行榜',
    on: { click: () => openSheet('ranking') } }, svg(ICONS.rank));
  const infoButton = h('button.icon-btn.only-compact.info-btn', { type: 'button', title: '最新消息', 'aria-label': '最新消息',
    on: { click: () => openSheet('info') } }, svg(ICONS.info));
  const menuButton = h('button.icon-btn', { type: 'button', title: '選單', 'aria-label': '選單',
    on: { click: () => openSheet('menu') } }, svg(ICONS.menu));

  const top = h('header.lobby-top', null,
    h('span.lobby-logo.display', { 'aria-hidden': 'true' }, 'Unlight'),
    h('span.chip.who', null, h('b', null, 'Lv.', levelValue), nameValue),
    h('span.chip.gem', null, h('b', null, 'Gem'), gemValue),
    h('span.chip.exp', { title: '經驗值' }, h('b', null, 'Exp'), h('span.meter', null, expFill), expText),
    h('span.chip.ap', { title: 'AP' }, h('b', null, 'AP'), h('span.meter.ap-meter', null, apFill), apText),
    starsChip,
    h('span.spacer'),
    h('span.tools', null, rankButton, infoButton, utilityButtons, menuButton),
  );

  function paintStatus() {
    const a = avatar();
    nameValue.textContent = a.name ?? '';
    levelValue.textContent = Number.isSafeInteger(a.level) ? String(a.level) : '-';
    gemValue.textContent = fmt(a.gems);
    const hasAp = Number.isSafeInteger(a.energy) && Number.isSafeInteger(a.energyMax) && a.energyMax > 0;
    apText.textContent = hasAp ? `${a.energy}/${a.energyMax}` : '';
    apFill.style.width = hasAp ? `${Math.min(100, 100 * a.energy / a.energyMax)}%` : '0';
    const count = a.freeDuelCount;
    const hasCount = Number.isSafeInteger(count) && count >= 0 && count <= 3;
    stars.hidden = !hasCount;
    if (hasCount) stars.src = `${ART}duel-stars-${count}.png`;
    starsChip.querySelector('.count').textContent = hasCount ? String(count) : '';
    expText.textContent = fmt(a.exp);
    void readLevels().then(table => {
      if (signal.aborted || !table) return;
      const level = avatar().level;
      const exp = avatar().exp;
      if (!Number.isSafeInteger(level) || !Number.isSafeInteger(exp)) return;
      const next = level >= table.levelMax ? 0 : table.thresholds?.[level];
      const prev = level > 1 ? table.thresholds?.[level - 1] ?? 0 : 0;
      expText.textContent = next ? `${fmt(exp)}/${fmt(next)}` : `${fmt(exp)}`;
      const ratio = next && next > prev ? (exp - prev) / (next - prev) : 1;
      expFill.style.width = `${Math.max(0, Math.min(100, ratio * 100))}%`;
    });
  }

  // ---- Stage: background, favourite character, avatar ------------------------------------------------------
  const stand = h('div.lobby-stand', { 'aria-hidden': 'true' });
  const avatarCanvas = h('canvas.lobby-avatar', { width: 290, height: 450, 'aria-hidden': 'true' });
  let drawnParts = '';
  const drawAvatar = () => {
    const parts = avatar().equippedPartIds ?? [];
    const key = parts.join(',');
    if (key === drawnParts) return;
    const first = !drawnParts;
    drawnParts = key;
    void renderLobbyAvatar(avatarCanvas, parts, { signal, arrival: first ? 'fade' : 'none' }).catch(() => {});
  };
  let standKey = '';
  const drawStand = async () => {
    const catalogue = await readStands();
    if (signal.aborted) return;
    const id = avatar().favoriteCharaId ?? 1;
    const costume = catalogue?.characters?.[id];
    const portrait = session.readLibraryResultPortraits?.()?.[id];
    const base = portrait === 1 && costume?.result ? costume.result : costume;
    const key = `${id}:${base?.file ?? ''}`;
    if (key === standKey) return;
    standKey = key;
    stand.replaceChildren();
    if (!base) return;
    const frame = base.poseOrder?.[Math.floor(Math.random() * base.poseOrder.length)];
    const pose = base.poses?.[frame];
    const selected = pose ? { ...base, ...pose } : base;
    const image = h('img', { src: new URL(selected.file, location.origin + ART).href, alt: '', draggable: false });
    // The art keeps its own aspect: only its height follows the window.
    image.style.aspectRatio = `${selected.width} / ${selected.height}`;
    await image.decode().catch(() => {});
    if (signal.aborted || key !== standKey) return;
    stand.append(image);
  };

  // ---- Entrances ---------------------------------------------------------------------------------------------
  const hallList = h('nav.lobby-halls', { 'aria-label': '館舍入口' });
  const playList = h('nav.lobby-plays', { 'aria-label': '遊戲入口' });
  void readHoverIndex().then(index => {
    if (signal.aborted) return;
    hallList.append(...HALLS.map(entry => h('a.hall', {
      href: '#', dataset: { target: entry.key, wide: String(!!entry.wide) }, title: `${entry.name}：${entry.tip}`,
      'aria-label': entry.name, on: { click: event => open(entry.key, event) },
    }, entranceArt(entry.symbol, index), h('span.hall-name', null, entry.name))));
    playList.append(...PLAYS.map(entry => h('a.play', {
      href: '#', dataset: { target: entry.key }, title: `${entry.name}：${entry.tip}`, 'aria-label': entry.name,
      on: { click: event => open(entry.key, event) },
    }, entranceArt(entry.symbol, index), h('span.play-tip', null, entry.tip))));
  });

  // ---- Ranking -----------------------------------------------------------------------------------------------
  const rankState = { tab: 1, page: 0 };
  const rankTabs = h('div.rank-tabs', { role: 'tablist' });
  const rankRows = h('ol.rank-rows');
  const rankMine = h('p.rank-mine');
  const rankPage = h('span.rank-page');
  const rankPrev = h('button.icon-btn.small', { type: 'button', 'aria-label': '上一頁', text: '‹',
    on: { click: () => { rankState.page = Math.max(0, rankState.page - 1); paintRanking(); } } });
  const rankNext = h('button.icon-btn.small', { type: 'button', 'aria-label': '下一頁', text: '›',
    on: { click: () => { rankState.page = Math.min(RANK_PAGES - 1, rankState.page + 1); paintRanking(); } } });
  const paintRankTabs = () => rankTabs.replaceChildren(...RANK_TABS.map(entry => h('button.rank-tab', {
    type: 'button', role: 'tab', 'aria-selected': String(entry.tab === rankState.tab),
    on: { click: () => { sound('choice'); rankState.tab = entry.tab; rankState.page = 0; paintRankTabs(); paintRanking(); } },
  }, h('span.display', null, entry.label), h('small', null, entry.sub))));
  function paintRanking() {
    const model = session.readLobbyRanking?.(rankState.tab);
    const start = rankState.page * RANK_ROWS;
    const list = model?.getRanking(start, RANK_ROWS);
    const rows = [];
    for (let row = 0; row < RANK_ROWS; row += 1) {
      const name = list?.names?.[row];
      if (name === null || name === undefined) continue;
      const arrow = ARROWS[list.arrows?.[row]];
      rows.push(h('li', null,
        h('b.rank-no.display', null, String(start + row + 1)),
        arrow ? h('img.rank-arrow', { src: `${ART}${arrow}`, alt: '' }) : h('span.rank-arrow'),
        h('span.rank-name', null, name),
        h('span.rank-point', null, fmt(list.points?.[row]))));
    }
    rankRows.replaceChildren(...(rows.length ? rows : [h('li.empty', null, model ? '讀取中…' : '目前沒有排行資料')]));
    rankPage.textContent = `${rankState.page + 1} / ${RANK_PAGES}`;
    rankPrev.disabled = rankState.page === 0;
    rankNext.disabled = rankState.page === RANK_PAGES - 1;
    const rank = model?.myRank ?? 0;
    const point = model?.myPoint ?? 0;
    rankMine.replaceChildren(h('span', null, '我的名次'), h('b.display', null, rank ? fmt(rank) : '--'),
      h('span', null, point ? `${fmt(point)} pt` : ''));
  }
  const rankingPanel = h('section.glass.lobby-panel.lobby-ranking', { 'aria-label': '排行榜' },
    h('header', null, h('span.panel-title', null, 'Ranking'), h('span.spacer'), rankPrev, rankPage, rankNext),
    rankTabs, rankRows, rankMine);

  // ---- Info (news.xml) ---------------------------------------------------------------------------------------
  const newsBody = h('div.news-body', null, h('p.dim', null, '正在讀取最新消息…'));
  const infoPanel = h('section.glass.lobby-panel.lobby-info', { 'aria-label': '最新消息' },
    h('header', null, 'Info'), newsBody);
  void fetch('/public/news.xml', { cache: 'no-store', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) })
    .then(response => (response.ok ? response.text() : Promise.reject(new Error(String(response.status)))))
    .then(text => {
      const content = readNews(text);
      newsBody.replaceChildren(content.textContent.trim() ? content : h('p.dim', null, '目前沒有最新消息。'));
    })
    .catch(() => { if (!signal.aborted) newsBody.replaceChildren(h('p.dim', null, '暫時無法讀取最新消息。')); });

  // ---- Side list (wide) and menu ----------------------------------------------------------------------------
  const menuEntry = (entry, extra) => h('button.menu-entry', {
    type: 'button', dataset: { target: entry.key }, on: { click: event => open(entry.key, event) },
  }, entry.symbol ? h('img.thumb', { src: `${HOVER}${entry.symbol}-over.png`, alt: '' })
    : entry.icon ? h('img', { src: `${ART}${entry.icon}.png`, alt: '' }) : h('span.menu-dot'), h('span', null, entry.name), extra);
  const menuBody = h('div.menu-body', null,
    h('div.menu-group.halls', null, h('h3.display', null, 'Hall'), ...[...HALLS, ...PLAYS].map(entry => menuEntry(entry))),
    h('div.menu-group', null, h('h3.display', null, 'Utility'), ...UTILITIES.map(entry => menuEntry(entry)), ...MORE.map(entry => menuEntry(entry))),
    h('div.menu-group', null, h('h3.display', null, 'System'),
      h('a.menu-entry', { href: '/source-login/' }, h('span.menu-dot'), h('span', null, '原版介面')),
      h('button.menu-entry.danger', { type: 'button', on: { click: () => void logout() } }, h('span.menu-dot'), h('span', null, '登出'))));

  // ---- Sheets: ranking, info and the menu on small windows -------------------------------------------------
  const sheetTitle = h('span');
  const sheetBody = h('div.sheet-body');
  const sheet = h('dialog.sheet', { on: { close: () => restoreSheet(), click: event => { if (event.target === sheet) sheet.close(); } } },
    h('header', null, sheetTitle, h('span.spacer'),
      h('button.icon-btn.small', { type: 'button', 'aria-label': '關閉', on: { click: () => sheet.close() } }, svg(ICONS.close))),
    sheetBody);
  let borrowed = null;
  function openSheet(kind) {
    if (busyNotices()) return;
    sound('choice');
    restoreSheet();
    const content = { ranking: rankingPanel, info: infoPanel, menu: menuBody }[kind];
    sheetTitle.textContent = { ranking: 'Ranking', info: 'Info', menu: 'Menu' }[kind];
    sheet.dataset.kind = kind;
    borrowed = { node: content, parent: content.parentNode, next: content.nextSibling };
    sheetBody.append(content);
    if (!sheet.open) sheet.showModal();
    if (kind === 'ranking') paintRanking();
  }
  function restoreSheet() {
    if (!borrowed) return;
    const { node, parent, next } = borrowed;
    borrowed = null;
    if (parent) parent.insertBefore(node, next);
    else node.remove();
  }
  function closeSheet() { if (sheet.open) sheet.close(); restoreSheet(); }

  async function logout() {
    closeSheet();
    if (!await confirmDialog('登出', '要登出遊戲嗎？', { yes: '登出', no: '取消' })) return;
    await app.logout();
  }

  // ---- Bottom tab bar (tall) ---------------------------------------------------------------------------------
  const tabbar = h('nav.lobby-tabbar', { 'aria-label': '主要功能' },
    h('button.tab', { type: 'button', 'aria-current': 'page', on: { click: () => main.scrollTo({ top: 0, behavior: 'smooth' }) } },
      svg(ICONS.home), h('span', null, '大廳')),
    ...['deck', 'shop', 'item'].map(key => {
      const entry = HALLS.find(hall => hall.key === key);
      return h('button.tab', { type: 'button', dataset: { target: key }, on: { click: event => open(key, event) } },
        h('img', { src: `${HOVER}${entry.symbol}-over.png`, alt: '' }), h('span', null, entry.name));
    }),
    h('button.tab', { type: 'button', on: { click: () => openSheet('menu') } }, svg(ICONS.menu), h('span', null, '更多')));

  // ---- Assemble ----------------------------------------------------------------------------------------------
  const main = h('div.lobby-main', null,
    h('div.lobby-hero', null, stand, avatarCanvas),
    playList, hallList,
    h('div.lobby-column', null, rankingPanel, infoPanel));
  const root = h('section.screen.lobby', { 'aria-label': '大廳' },
    h('div.lobby-bg', { 'aria-hidden': 'true' }),
    top, main, tabbar, sheet);
  host.append(root);

  // ---- Achievement and Lobby notices: the original NoticePanel, scaled to fit the window -------------------
  // The panel art covers (116,144)-(644,560) of the 780x680 notice stage: fit that box, not the whole stage.
  const fitNotices = () => {
    const zoom = Math.min(innerWidth / 552, innerHeight / 440, 1.6);
    const style = document.documentElement.style;
    style.setProperty('--notice-zoom', zoom.toFixed(4));
    style.setProperty('--notice-left', `${(innerWidth / zoom / 2 - 380).toFixed(2)}px`);
    style.setProperty('--notice-top', `${(innerHeight / zoom / 2 - 352).toFixed(2)}px`);
  };
  fitNotices();
  addEventListener('resize', fitNotices, { signal });
  const waiting = [];
  let ready = false;
  let checking = false;
  const notices = mountLobbyAchievementNotices(root, {
    signal,
    onFlip: () => sound('choice'),
    onChoice: () => sound('choice'),
    onAcknowledge: receipt => session.acknowledgeLobbyAchievement(receipt),
    getSelectableState: receipt => session.getLobbyAchievementRewardState(receipt),
    onClaimSelectable: (receipt, choice, options) => session.claimLobbyAchievementReward(receipt, choice, options),
    onSelectableClaimed: ({ name }) => alertDialog('情報', `獲得了${name}。`),
    onIdle: () => {
      session.clearLobbyNotices?.();
      present();
    },
  });
  function busyNotices() { return notices.hasPending(); }
  function present() {
    if (!ready || checking || signal.aborted) return;
    if (waiting.length) notices.enqueue(waiting.splice(0));
  }
  function check() {
    checking = true;
    const finish = () => { checking = false; present(); };
    if (!session.checkLobbyAchievements?.({ signal, onBatchReady: finish })) finish();
  }

  // ---- Live data ---------------------------------------------------------------------------------------------
  const refresh = () => { paintStatus(); drawAvatar(); void drawStand(); };
  refresh();
  paintRankTabs();
  paintRanking();
  session.subscribeAvatar?.(refresh, { signal });
  session.subscribeAvatarItems?.(() => void drawStand(), { signal });
  session.subscribeLobbyRanking?.(() => paintRanking(), { signal });
  session.subscribeLobbyFriendRequests?.(pending => {
    friendBadge.hidden = !pending;
    friendBadge.textContent = pending ? '!' : '';
  }, { signal });
  session.subscribeLobbyAchievementEvents?.(event => {
    // LobbyCtrl.serialCodeSuccess / infectionCollaboSerialSuccess and BaseCtrl.errorAlert(90): a refused serial is told too.
    if (event.kind === 'serial-success') void alertDialog('Info', `虛擬寶物序號輸入成功。您獲得${event.items}`);
    else if (event.kind === 'infection-serial-success') void alertDialog('Info', `與Infection合作的序號輸入成功！得到${event.items}了！`);
    else if (event.kind === 'serial-error') void alertDialog('警告', ERROR_STRINGS[event.code]);
    if (!['achievement', 'new-achievement', 'selectable-achievement', 'quest-present', 'lobby-notice'].includes(event.kind)) return;
    waiting.push(event);
    present();
  }, { signal });
  // LobbyView refreshes the avatar and checks the notices once its entrance has played.
  setTimeout(() => {
    if (signal.aborted) return;
    ready = true;
    session.refreshLobbyAvatar?.();
    present();
    check();
  }, firstVisit ? 600 : 350);

  root.dataset.layout = layout();
  onLayout(next => { root.dataset.layout = next; if (next === 'wide') closeSheet(); }, signal);

  signal.addEventListener('abort', () => {
    closeSheet();
    root.dataset.leaving = '';
    setTimeout(() => root.remove(), 400);
  }, { once: true });
  return root;
}
