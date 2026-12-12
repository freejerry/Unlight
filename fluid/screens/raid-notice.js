// ProfoundNoticePanel for the fluid Raid: the found / failed notices as a glass dialog, and the win, reward and
// ranking notices on the original raid_win plates (576x336, labels at their authored coordinates) fitted to the
// window. source-login/raid-notice.js cannot be imported here (it pulls in bgm.js), so this is its layout again.
import { loadTreasureArt, renderGemCardFace } from '/source-login/quest-treasure-panel.js';
import { readTreasureCatalog, treasureCardFace } from '/source-login/treasure-card-face.js';
import { PROFOUND_NOTICE, profoundNoticePage, profoundRewardName } from '/raid-data.js';
import { h, clear } from '../lib/dom.js';
import { sound } from '../lib/audio.js';

const RA = '/source-login/raid-art/';
const W = 576;
const H = 336;
const ROWS = 10; // ProfoundNoticePanel._SHOW_RANKING_NUM
const TITLES = { [PROFOUND_NOTICE.get]: 'Get Profound', [PROFOUND_NOTICE.failed]: 'Profound Failed' };
const MESSAGES = {
  [PROFOUND_NOTICE.get]: '__FRIEND_NAME__發現渦「__PRF__」了！\n協助他將「__B_NAME__」擊破吧！\nBOSS的最大HP為「__B_HP__」！',
  [PROFOUND_NOTICE.win]: '成功擊破渦「__PRF__」了！\n恭喜！',
  [PROFOUND_NOTICE.failed]: '渦「__PRF__」的「__B_NAME__」擊破失敗。',
};

const place = (node, x, y, width, height) => {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
  return node;
};
const img = (file, x, y, width, height) => place(h('img', { src: RA + file, alt: '', draggable: false }), x, y, width, height);

async function rewardFace(treasure, catalog, signal) {
  try {
    if (treasure.type >= 1 && treasure.type <= 4) return await treasureCardFace(document, treasure, catalog, signal);
    if (treasure.type === 5) {
      const art = await loadTreasureArt(null, signal);
      const face = document.createElement('div');
      return art && await renderGemCardFace(face, art.gem, treasure.num) ? face : null;
    }
  } catch { /* names still show */ }
  return null;
}

export function mountProfoundNotice(host, { index, session, signal, onNext }) {
  const button = (descriptor, label, className) => {
    const [x, y, w, hh] = descriptor.hit;
    const node = place(h(`button.rn-art-btn${className ? `.${className}` : ''}`, { type: 'button', 'aria-label': label }), x, y, w, hh);
    node.append(img(descriptor.up.file, descriptor.up.x - x, descriptor.up.y - y, descriptor.up.width, descriptor.up.height),
      img(descriptor.over.file, descriptor.over.x - x, descriptor.over.y - y, descriptor.over.width, descriptor.over.height));
    node.lastChild.classList.add('rn-over');
    return node;
  };
  const frames = index.notice.frames.map((frame) => img(frame.file, 0, 0, frame.width, frame.height));
  const label = (cls, x, y, w, hh) => place(h(`p.rn-label${cls ? `.${cls}` : ''}`), x, y, w, hh);
  const message = label('rn-message', 120, 80, 300, 230);
  const bossName = label('', 163, 175, 250, 40);
  const finderName = label('', 163, 215, 250, 40);
  const foundRewards = [0, 1, 2].map((i) => label('', 130, 65 + 15 * i, 250, 40));
  const joinReward = label('', 130, 135, 250, 40);
  const defeatRewards = [0, 1].map((i) => label('', 130, 175 + 15 * i, 250, 40));
  const rankRewards = [0, 1, 2].map((i) => label('', 130, 230 + 15 * i, 250, 40));
  const rewardLabels = [...foundRewards, joinReward, ...defeatRewards, ...rankRewards];
  const rankSet = (i, y = 110 + 16 * i) => {
    const row = { rank: label('rn-rank', 35, y, 190, 16), name: label('rn-plain', 75, y, 190, 16),
      damage: label('rn-plain.rn-damage', 35, y, 190, 16), reward: label('rn-plain', 235, y, 190, 16) };
    row.parts = [row.rank, row.name, row.damage, row.reward];
    row.show = (visible) => { for (const part of row.parts) part.hidden = !visible; };
    row.set = (rank, name, damage, rewards = '') => {
      row.rank.textContent = rank > 0 ? String(rank) : '--';
      row.name.textContent = name;
      row.damage.textContent = `[${damage}]`;
      row.reward.textContent = damage > 0 ? rewards : '';
      row.show(true);
    };
    row.show(false);
    return row;
  };
  const myRank = rankSet(0, 63);
  myRank.reward.style.top = '110px';
  const rankList = Array.from({ length: ROWS }, (_, i) => rankSet(i));
  const cardStage = h('div.rn-card-stage');
  const number = place(h('p.rn-number', { hidden: true }), 470, 250, 96, 48);
  const ok = button(index.buttons.noticeOk, 'OK');
  const back = button(index.buttons.noticeBack, '上一頁');
  const next = button(index.buttons.noticeNext, '下一頁');
  const plate = h('div.rn-art', null, ...frames, message, bossName, finderName, ...rewardLabels,
    ...myRank.parts, ...rankList.flatMap((row) => row.parts), cardStage, number, ok, back, next);
  const block = h('div.rn-block', null, plate);

  const lobbyTitle = h('header');
  const lobbyMessage = h('p.rn-lobby-message');
  const lobbyOk = h('button.btn.primary', { type: 'button' }, 'OK');
  const lobby = h('div.rn-lobby.glass', null, lobbyTitle, lobbyMessage, h('footer', null, lobbyOk));
  const root = h('div.rn-overlay', { hidden: true, role: 'dialog', 'aria-label': '渦的通知' }, block, lobby);
  host.append(root);

  function fit() {
    const k = Math.min(1.6, (window.innerWidth - 16) / W, (window.innerHeight - 16) / H);
    block.style.setProperty('--g', String(Math.max(0.3, k)));
  }
  window.addEventListener('resize', fit, { signal });

  let current = null;
  let sequence = new AbortController();
  let ranking = [];
  let page = 0;
  let bonus = null;

  function paintRanking(turned = true) {
    if (turned) {
      const state = profoundNoticePage(page, ranking.length);
      page = state.page;
      back.hidden = !state.back;
      next.hidden = !state.next;
    }
    const length = Math.min(ranking.length, ROWS);
    for (let i = 0; i < ROWS; i += 1) {
      const row = i < length ? ranking[i + page * ROWS] : null;
      if (!row) { rankList[i].show(false); continue; }
      const rewards = (bonus?.rank ?? []).filter(({ min, max }) => min <= row.rank && row.rank <= max).map(({ label: text }) => text);
      rankList[i].set(row.rank, row.name, row.damage, rewards.join('+'));
    }
  }
  function setRanking(notice, turned) {
    ranking = notice.ranking;
    myRank.set(notice.selfRank, session.initialData.avatar?.name ?? '', notice.selfDamage);
    paintRanking(turned);
  }

  async function show(notice) {
    sequence.abort();
    sequence = new AbortController();
    const scope = AbortSignal.any([signal, sequence.signal]);
    current = notice;
    const { type } = notice;
    const isLobby = type === PROFOUND_NOTICE.get || type === PROFOUND_NOTICE.failed;
    clear(cardStage);
    number.hidden = true;
    ok.hidden = true;
    frames.forEach((frame, i) => { frame.hidden = i !== type - PROFOUND_NOTICE.win; });
    for (const node of [message, bossName, finderName, ...rewardLabels]) node.hidden = true;
    myRank.show(false);
    for (const row of rankList) row.show(false);
    back.hidden = next.hidden = true;
    let face = Promise.resolve(null);
    let treasure = null;
    if (isLobby) {
      lobbyTitle.textContent = TITLES[type];
      lobbyMessage.textContent = MESSAGES[type].replace('__FRIEND_NAME__', notice.finderName ?? '').replace('__PRF__', notice.name)
        .replace('__B_NAME__', notice.bossName).replace('__B_HP__', String(notice.bossHp ?? ''));
    } else if (type === PROFOUND_NOTICE.win) {
      message.textContent = MESSAGES[type].replace('__PRF__', notice.name);
      bossName.textContent = notice.bossName;
      finderName.textContent = notice.finderName;
      message.hidden = bossName.hidden = finderName.hidden = false;
    } else if (type === PROFOUND_NOTICE.reward) {
      treasure = notice.treasure;
      const groups = notice.rewards.split('-').map((group) => group.split('+').map((item) => {
        const [kind, id, num, slotType] = item.split('_').map((value) => Number.parseInt(value, 10) || 0);
        return { type: kind, id, num, slotType };
      }).filter((item) => item.type !== 0));
      const [all = [], rank = [], defeat = [], found = []] = groups;
      const catalog = readTreasureCatalog([...all, ...rank, ...defeat, ...found], null, scope).catch(() => null);
      void catalog.then((loaded) => {
        if (!loaded || current !== notice) return;
        const names = (list) => list.map((item) => profoundRewardName(item, loaded.names));
        const fill = (nodes, list) => nodes.forEach((node, i) => { node.textContent = list[i] ?? ''; node.hidden = !list[i]; });
        const joined = names(all);
        joinReward.textContent = joined.join('+');
        joinReward.hidden = joined.length === 0;
        fill(rankRewards, names(rank));
        fill(defeatRewards, names(defeat));
        fill(foundRewards, names(found));
      });
      face = catalog.then((loaded) => (loaded ? rewardFace(treasure, loaded, scope) : null));
    } else {
      page = 0;
      bonus = null;
      setRanking(notice, true);
      void readTreasureCatalog([], notice.treasureLevel, scope).then((loaded) => {
        if (!loaded || current !== notice) return;
        bonus = loaded.bonus;
        paintRanking(false);
      }).catch(() => {});
    }
    fit();
    block.hidden = isLobby;
    lobby.hidden = !isLobby;
    root.dataset.type = String(type);
    root.hidden = false;
    sound('alert');
    if (isLobby) { lobbyOk.focus({ preventScroll: true }); return; }
    if (treasure) {
      const built = await face;
      if (scope.aborted) return;
      if (built) {
        const card = place(h('div.rn-card'), 360, 50, 168, 240);
        const backFace = place(h('img', { src: '/source-login/quest-result-art/treasure-card-back.png', alt: '' }), 0, 0, 168, 240);
        built.classList.add('rn-card-face');
        card.append(backFace, built);
        cardStage.append(card);
        // TreasureCardClip flip: 0.3 s, the face takes over past 94 degrees.
        built.hidden = true;
        await backFace.decode().catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (scope.aborted) return;
        sound('click');
        const started = performance.now();
        await new Promise((resolve) => {
          const step = (now) => {
            if (scope.aborted) return resolve();
            const ratio = Math.min(1, (now - started) / 300);
            const angle = 180 * (ratio === 1 ? 1 : 1 - 2 ** (-10 * ratio));
            card.style.transform = `rotateY(${angle}deg)`;
            built.hidden = angle < 94;
            built.style.scale = '-1 1';
            backFace.hidden = !built.hidden;
            if (ratio === 1) resolve(); else requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });
        if (scope.aborted) return;
        card.style.transform = 'none';
        built.style.scale = '';
        if (treasure.num > 1 && treasure.type !== 5) {
          number.replaceChildren('x', h('span', null, String(treasure.num)));
          number.hidden = false;
        }
      }
    }
    ok.hidden = false;
    ok.focus({ preventScroll: true });
  }

  function hide() {
    sequence.abort();
    current = null;
    root.hidden = true;
  }
  const press = () => {
    if (!current) return;
    sound('click');
    onNext(current);
  };
  ok.addEventListener('click', press, { signal });
  lobbyOk.addEventListener('click', press, { signal });
  next.addEventListener('click', () => { sound('click'); page += 1; paintRanking(); }, { signal });
  back.addEventListener('click', () => { sound('click'); page -= 1; paintRanking(); }, { signal });
  signal.addEventListener('abort', () => sequence.abort(), { once: true });

  return Object.freeze({
    show,
    hide,
    get shown() { return current !== null; },
    updateRanking(notice) { if (current === notice && notice.type === PROFOUND_NOTICE.ranking) setRanking(notice, false); },
  });
}
