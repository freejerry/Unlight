// Raid (Profound): the original vortex map, vortex sprites, list and info plates in a responsive layout,
// then the boss duel on the native battle view. Session calls are the ones source-login/raid.js makes.
import { renderCharacterCard } from '/source-login/character-card.js';
import { battleStands } from '/source-login/battle-card.js';
import { ERROR_STRINGS } from '/source-login/error-strings.js';
import {
  createVortexPositions, isProfoundFinished, isProfoundVanished, isProfoundListed, isProfoundNearClosed, formatProfoundRest,
  profoundBossHp, raidCodeFromInput, battleProfoundCount, createProfoundLogs, createProfoundNotices, formatProfoundMessage,
  PROFOUND_LOG, RAID_COMMENT_MAX,
} from '/raid-data.js';
import { h, clear, toast } from '../lib/dom.js';
import { onLayout } from '../lib/layout.js';
import { playDuelScene, playScene, sound } from '../lib/audio.js';
import { alertDialog, confirmDialog } from '../lib/dialog.js';
import { preloadDuel } from '../lib/stage.js';
import { mountBattle } from './battle/view.js';
import { mountBattleResult } from './battle/result.js';
import { mountProfoundNotice } from './raid-notice.js';

const RA = '/source-login/raid-art/';
const QA = '/source-login/quest-art/';
const EVENT_TYPE = 2;
// A Raid boss duel never offers the bonus game (sc_one_to_one_duel_finish from RaidController).
const SETTLED = Object.freeze({ phase: 'claimed', round: 0, rank: null, choices: [], baseDice: null, rolledDice: null, decision: null,
  items: [], canUseItem: false, canNext: false, canTake: false, canGuess: false });

function art(sprite, className = '') {
  const node = new Image();
  node.src = RA + sprite.file;
  node.alt = '';
  node.draggable = false;
  if (className) node.className = className;
  if (sprite.x !== undefined) {
    Object.assign(node.style, { left: `${sprite.x}px`, top: `${sprite.y}px`, width: `${sprite.width}px`, height: `${sprite.height}px` });
  }
  return node;
}

async function readJSON(url, signal) {
  const response = await fetch(url, { redirect: 'error', signal });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

export async function mountRaid(host, { signal, app, helpHash = '' }) {
  const { session } = app;
  const [index, sources] = await Promise.all([readJSON(`${RA}index.json`, signal), readJSON(`${QA}sources.json`, signal)]);
  const catalog = new Map();
  const characters = new Map();
  const state = { raid: null, selected: null, busy: false, duel: null, positions: createVortexPositions(index.map), vortices: new Map() };

  async function loadCatalog(ids) {
    const missing = [...new Set(ids)].filter((id) => id > 0 && !catalog.has(id));
    if (!missing.length) return;
    const query = new URLSearchParams();
    for (const id of missing) query.append('id', String(id));
    const reply = await readJSON(`/api/raid-profound-catalog?${query}`, signal).catch(() => ({ profounds: [] }));
    for (const data of reply.profounds ?? []) catalog.set(data.id, data);
  }
  async function loadCharacters(ids) {
    const missing = [...new Set(ids)].filter((id) => id > 0 && !characters.has(id));
    if (!missing.length) return;
    const reply = await readJSON(`/api/deck-character-catalog?ids=${missing.join(',')}`, signal).catch(() => null);
    for (const card of reply?.cards ?? []) characters.set(card.id, card);
  }
  async function loadActionCards(ids) {
    const query = new URLSearchParams();
    for (const id of ids) query.append('id', String(id));
    const reply = await readJSON(`/api/action-card-catalog?${query}`, signal).catch(() => ({ cards: [] }));
    return new Map(reply.cards.map((card) => [card.id, card]));
  }

  // ---- Frame -----------------------------------------------------------------------------------------------------
  const count = h('b.r-count-value');
  const header = h('header.r-head', null,
    h('button.btn.ghost.r-back', { type: 'button', on: { click: () => app.go('lobby') } }, '‹ 大廳'),
    h('h1.r-title.display', null, 'Raid', h('small', null, '襲擊')),
    h('span.r-count', { title: '戰鬥中的渦' }, h('small', null, 'BATTLE'), count),
    h('span.spacer'),
    h('button.btn.ghost.r-chat-toggle', { type: 'button', on: { click: () => toggleChat() } }, '留言'),
    h('button.btn.ghost.r-code', { type: 'button', on: { click: () => void enterCode() } }, h('span', null, h('span.r-long', null, '輸入'), '渦代碼')),
    h('span.r-ap', null, h('small', null, 'AP'), h('b.r-ap-value')));
  const mapInner = h('div.r-map-inner');
  const map = h('div.r-map', null, mapInner);
  const board = h('section.r-board', { 'aria-label': '渦的地圖' }, map);
  const list = h('ol.r-list');
  const listPanel = h('section.r-list-panel.glass', { 'aria-label': '渦清單' }, h('header', null, h('span', null, '渦清單'), h('small.r-list-count')), list);
  const info = h('section.r-info.glass', { 'aria-label': '渦的資訊' }, h('header', null, '渦的資訊'), h('div.r-info-body'));
  const deckCards = h('div.r-deck-cards');
  const deckName = h('span.r-deck-name');
  const arrow = (name, label, delta) => h('button.art-btn.r-deck-arrow', { type: 'button', 'aria-label': label, on: { click: () => void changeDeck(delta) } },
    h('img', { src: `${QA}quest-deck-${name}-up.png`, alt: '' }));
  const deck = h('section.r-deck', { 'aria-label': '襲擊牌組' }, h('div.r-deck-head', null, arrow('back', '上一個牌組', -1), deckName, arrow('next', '下一個牌組', 1)), deckCards);
  // RaidChatArea: the log of the chosen vortex (All / Chat / Log) and its comment line.
  const LOG_TABS = [['All', '全部', PROFOUND_LOG.all], ['Chat', '留言', PROFOUND_LOG.chat], ['Log', '紀錄', PROFOUND_LOG.profound]];
  let logTab = PROFOUND_LOG.all;
  const chatLog = h('div.r-chat-log', { role: 'log', 'aria-live': 'polite' });
  const chatInput = h('input.r-input.r-chat-input', { type: 'text', maxLength: RAID_COMMENT_MAX, placeholder: '選擇渦後可以留言', disabled: true });
  const chatTabs = LOG_TABS.map(([key, text, type]) => h('button.r-chat-tab', { type: 'button', dataset: { on: String(type === logTab), type: String(type) },
    title: key, on: { click: () => { sound('click'); logTab = type; for (const tab of chatTabs) tab.dataset.on = String(tab.dataset.type === String(type)); paintLogs(); } } }, text));
  const chatName = h('small.r-chat-name');
  const chat = h('section.r-chat.glass', { 'aria-label': '渦的留言' },
    h('header', null, h('span', null, '留言'), chatName, h('span.spacer'), h('span.r-chat-tabs', null, ...chatTabs),
      h('button.btn.ghost.r-chat-close', { type: 'button', 'aria-label': '關閉', on: { click: () => toggleChat(false) } }, '✕')),
    chatLog,
    h('form.r-chat-form', { on: { submit: (event) => { event.preventDefault(); speak(); } } }, chatInput,
      h('button.btn.primary', { type: 'submit' }, '送出')));
  const status = h('p.r-status', { role: 'status', hidden: true });
  const main = h('div.r-main', null, board, listPanel, info, chat, deck);
  const battleHost = h('div.r-battle', { hidden: true });
  const root = h('section.raid', { dataset: { phase: 'loading' } }, header, main, status, battleHost);
  clear(host).append(root);
  playScene('raid');

  function setStatus(text) { status.textContent = text; status.hidden = !text; }

  // ---- Logs and comments ------------------------------------------------------------------------------------------
  const blockNames = new Set();
  const logs = createProfoundLogs({
    session,
    isBlocked: (name) => blockNames.has(name),
    onUpdate: () => paintLogs(),
    onComment() {},
  });
  function paintLogs() {
    const lines = logs.lines(logTab);
    clear(chatLog).append(...lines.map(({ text, comment }) => h('p', { dataset: { comment: String(comment) } }, text)));
    if (!lines.length) chatLog.append(h('p.r-chat-empty', null, logs.selected ? '還沒有紀錄。' : '在地圖或清單中選擇一個渦。'));
    chatLog.scrollTop = chatLog.scrollHeight;
  }
  function showLogs(profoundId) {
    logs.select(profoundId);
    if (profoundId) state.raid?.requestComment(profoundId, logs.lastId());
    chatInput.disabled = !profoundId;
    chatInput.placeholder = profoundId ? `最多 ${RAID_COMMENT_MAX} 字，Enter 送出` : '選擇渦後可以留言';
    const row = selectedRow();
    chatName.textContent = row ? `Lv${row.data.level} ${row.data.name}` : '';
    paintLogs();
  }
  function speak() {
    const text = chatInput.value.trim();
    if (!text || !logs.selected) return;
    sound('click');
    state.raid?.setComment(logs.selected, text, logs.lastId());
    chatInput.value = '';
  }
  function toggleChat(force) {
    const open = force ?? root.dataset.chat !== 'open';
    if (open) root.dataset.chat = 'open'; else delete root.dataset.chat;
    if (open) paintLogs();
  }

  // ---- Map ------------------------------------------------------------------------------------------------------
  // The map plate is authored at y 32 of the 760x680 stage; vortex cells use stage coordinates.
  const MAP_W = 760;
  const MAP_H = 448;
  mapInner.append(art({ ...index.layers.map, y: 0 }, 'r-map-art'));
  const vortexLayer = h('div.r-vortices');
  mapInner.append(vortexLayer);
  function fitMap() {
    const { width, height } = board.getBoundingClientRect();
    const k = Math.min(width / MAP_W, height / MAP_H);
    map.style.width = `${MAP_W * k}px`;
    map.style.height = `${MAP_H * k}px`;
    mapInner.style.transform = `scale(${k})`;
  }
  new ResizeObserver(fitMap).observe(board);

  function rows() {
    return (state.raid?.readProfounds() ?? []).flatMap((row) => {
      const data = catalog.get(row.dataId);
      return data && isProfoundListed(row) && !isProfoundVanished(row) ? [{ ...row, data }] : [];
    });
  }
  const vortexMap = (row) => (row.data.questMapId !== index.map.randomMapId ? row.data.questMapId : row.mapId);

  function paintVortices() {
    const current = rows();
    const keep = new Set(current.map((row) => row.profoundId));
    for (const [id, node] of state.vortices) {
      if (keep.has(id)) continue;
      state.positions.release(id, node.mapId);
      node.el.remove();
      state.vortices.delete(id);
    }
    const avatarId = session.initialData.avatar.id;
    for (const row of current) {
      let entry = state.vortices.get(row.profoundId);
      if (!entry) {
        const mapId = vortexMap(row);
        const point = state.positions.place(row.profoundId, mapId, row.positionIndex);
        if (!point) continue;
        entry = { mapId, el: h('button.r-vortex', { type: 'button', on: { click: () => select(row.profoundId) } }) };
        entry.el.style.left = `${point[0]}px`;
        entry.el.style.top = `${point[1] - 32}px`;
        state.vortices.set(row.profoundId, entry);
        vortexLayer.append(entry.el);
      }
      const kind = row.data.type === EVENT_TYPE ? 'event' : row.finderId === avatarId ? 'normal' : 'another';
      const skin = index.vortices[kind];
      const finished = isProfoundFinished(row);
      const chosen = row.profoundId === state.selected;
      const key = `${kind}:${finished}:${chosen}:${row.data.rarity}`;
      entry.el.setAttribute('aria-label', `Lv${row.data.level} ${row.data.name}`);
      if (entry.key === key) continue;
      entry.key = key;
      entry.el.dataset.selected = String(chosen);
      const parts = finished ? [art(chosen ? { ...skin.finished, file: skin.finishedSelected.file } : skin.finished)]
        : [art(chosen ? skin.selectedBack : skin.back), h('span.r-swirl', { style: { '--frames': String(skin.swirl.length) } },
          ...skin.swirl.map((frame, i) => { const node = art(frame); node.style.animationDelay = `${i * skin.swirlFrameMs}ms`; node.style.animationDuration = `${skin.swirlFrameMs * skin.swirl.length}ms`; return node; }))];
      const rare = skin.rare[Math.min(10, Math.max(1, row.data.rarity)) - 1];
      clear(entry.el).append(...parts, rare ? art(rare) : '',
        isProfoundNearClosed(row.closeAtTime, Date.now()) ? art(skin.timeLimit) : '');
    }
  }

  // ---- List / info --------------------------------------------------------------------------------------------------
  function hpOf(row) { return profoundBossHp(row.data.bossMaxHp, row.viewDamage); }
  function paintList() {
    const current = rows().sort((a, b) => (a.closeAtTime ?? 0) - (b.closeAtTime ?? 0));
    listPanel.querySelector('.r-list-count').textContent = String(current.length);
    count.textContent = String(battleProfoundCount(state.raid?.readProfounds() ?? []));
    const now = Date.now();
    clear(list).append(...current.map((row) => {
      const hp = hpOf(row);
      return h('li.r-row', { dataset: { selected: String(row.profoundId === state.selected), finished: String(isProfoundFinished(row)) } },
        h('button.r-row-hit', { type: 'button', 'aria-label': row.data.name, on: { click: () => select(row.profoundId) } }),
        h('span.r-row-name', null, h('small', null, `Lv${row.data.level}`), row.data.name),
        h('span.r-row-time', null, isProfoundFinished(row) ? '已討伐' : formatProfoundRest(row.closeAtTime, now)),
        h('span.r-hp', { style: { '--hp': (hp.max ? hp.now / hp.max : 0).toFixed(3) } }, h('i'), h('b', null, `${hp.now}/${hp.max}`)),
        h('span.r-row-rare.display', null, `★${row.data.rarity}`),
        h('span.r-row-finder', null, row.finderName));
    }));
    if (!current.length) list.append(h('li.r-empty', null, '目前沒有渦。在任務中發現渦，或輸入朋友分享的渦代碼。'));
  }

  function selectedRow() { return rows().find((row) => row.profoundId === state.selected) ?? null; }
  function select(profoundId, { keep = false } = {}) {
    sound('click');
    state.selected = state.selected === profoundId && !keep ? null : profoundId;
    showLogs(state.selected ?? 0);
    if (state.selected) state.raid?.requestBossHp(state.selected);
    if (state.selected) {
      const row = selectedRow();
      if (row) state.raid?.requestRank(row.inventoryId);
    }
    paintAll();
  }

  function paintInfo() {
    const body = info.querySelector('.r-info-body');
    const row = selectedRow();
    root.dataset.selected = String(Boolean(row));
    if (!row) {
      clear(body).append(h('p.r-info-empty', null, '在地圖或清單中選擇一個渦。'));
      return;
    }
    const hp = hpOf(row);
    const rank = state.raid.readRank?.(row.profoundId);
    const finished = isProfoundFinished(row);
    const items = (row.data.allItems ?? []).map((item) => item.label).filter(Boolean);
    clear(body).append(
      h('div.r-info-title', null, h('b', null, row.data.bossName ?? row.data.name), h('small.display', null, `Lv${row.data.level}  ★${row.data.rarity}`)),
      h('span.r-hp.big', { style: { '--hp': (hp.max ? hp.now / hp.max : 0).toFixed(3) } }, h('i'), h('b', null, `HP ${hp.now}/${hp.max}`)),
      h('dl.r-info-facts', null,
        h('dt', null, '剩餘時間'), h('dd', null, finished ? '已討伐' : formatProfoundRest(row.closeAtTime, Date.now())),
        h('dt', null, '發現者'), h('dd', null, row.finderName),
        h('dt', null, '我的排名'), h('dd', null, rank?.rank > 0 ? `${rank.rank} 位（${rank.point} pt）` : '—'),
        h('dt', null, '獎勵'), h('dd', null, items.join('、') || '—')),
      Boolean(row.data.caption) && String(row.data.caption).trim() !== 'null' ? h('p.r-info-caption', null, row.data.caption) : '',
      h('footer.r-info-actions', null,
        h('button.btn.ghost', { type: 'button', on: { click: () => void giveUp(row) } }, '放棄'),
        h('button.btn.ghost', { type: 'button', on: { click: () => state.raid?.requestHash(row.profoundId) } }, '分享代碼'),
        h('button.btn.primary.r-start', { type: 'button', disabled: finished || state.busy, on: { click: () => void start(row) } }, '討伐')));
  }

  function paintAvatar() {
    const avatar = session.initialData?.avatar ?? {};
    root.querySelector('.r-ap-value').textContent = `${avatar.energy ?? '-'}/${avatar.energyMax ?? '-'}`;
  }
  let paintedDeck = '';
  async function paintDeck() {
    const selected = session.initialData?.selectedDeck;
    const key = selected ? `${selected.index}:${selected.cards.map((card) => card.cardId).join(',')}` : '';
    if (key === paintedDeck) return;
    paintedDeck = key;
    deckName.textContent = selected ? `${selected.index}. ${selected.name}` : '—';
    const cards = [...(selected?.cards ?? [])].filter(({ position }) => position >= 0 && position < 3).sort((a, b) => a.position - b.position);
    await loadCharacters(cards.map((card) => card.cardId));
    clear(deckCards).append(...cards.map((card) => {
      const canvas = h('canvas', { width: 160, height: 224 });
      void renderCharacterCard(canvas, characters.get(card.cardId), { signal });
      return h('span.r-deck-card', null, canvas);
    }));
  }
  async function changeDeck(delta) {
    if (!state.raid || state.busy) return;
    sound('click');
    try { await state.raid.selectDeck(delta, { signal }); } catch { /* keeps the confirmed deck */ }
    void paintDeck();
  }

  function paintAll() {
    paintVortices();
    paintList();
    paintInfo();
  }

  // ---- Commands ------------------------------------------------------------------------------------------------------
  async function enterCode() {
    if (!state.raid) return;
    const input = h('input.r-input', { type: 'text', maxLength: 64, placeholder: '貼上渦代碼或網址' });
    const dialog = h('dialog.r-dialog.glass', null, h('header', null, '輸入渦代碼'),
      h('form.r-form', { method: 'dialog' }, input,
        h('footer', null, h('button.btn.ghost', { value: 'cancel' }, '取消'), h('button.btn.primary', { value: 'ok' }, '加入'))));
    root.append(dialog);
    dialog.showModal();
    const choice = await new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
    dialog.remove();
    const hash = raidCodeFromInput(input.value);
    if (choice === 'ok' && hash) state.raid.getProfound(hash);
  }

  // RaidView.getHashHandler: the code panel. The finder also gets the call for help (RaidHelpSendPanel) and the
  // copy permission and defeat-reward switches (cs_change_profound_config).
  const COPY_TYPES = ['無限制', '只限發現者', '只限發現者與好友']; // Profound.PRF_CODE_COPY_TYPE_* 0-2
  async function showCode(hash) {
    const row = rows().find((entry) => entry.hash === hash) ?? selectedRow();
    if (!row || root.querySelector('.r-code-dialog')) return;
    const owner = row.finderId === session.initialData.avatar.id;
    const copied = h('span.r-copied', { role: 'status' });
    const copy = async () => {
      sound('click');
      try { await navigator.clipboard.writeText(hash); copied.textContent = '已複製'; } catch { copied.textContent = '請手動選取複製'; }
    };
    const picker = (options, value) => {
      const node = h('select.r-input', null, options.map((label, i) => h('option', { value: String(i) }, label)));
      node.value = String(value);
      return node;
    };
    const copyType = picker(COPY_TYPES, Math.min(2, Math.max(0, row.copyType ?? 0)));
    const reward = picker(['ON', 'OFF'], row.defeatReward === false ? 1 : 0);
    const dialog = h('dialog.r-dialog.r-code-dialog.glass', { 'aria-label': 'RAID代碼' },
      h('header', null, h('span.display', null, 'RAID'), '代碼', h('span.spacer'),
        h('button.icon-btn', { type: 'button', 'aria-label': '關閉', on: { click: () => dialog.close() } }, '✕')),
      h('div.r-form', null,
        h('p.r-note', null, '讓大家知道這個RAID代碼，同心協力與渦的BOSS戰鬥吧！'),
        h('div.r-code-box', null, h('output.r-code-hash', null, hash),
          h('button.btn', { type: 'button', on: { click: () => void copy() } }, '複製'), copied),
        owner ? h('section.r-code-help', null,
          h('h3', null, '求救信號'),
          h('p.r-note', null, '傳送求救信號給可以參加的玩家'),
          h('button.btn.primary', { type: 'button', on: { click: () => void callHelp(hash, dialog) } }, '送出求救信號')) : null,
        owner ? h('section.r-code-config', null,
          h('label', null, h('span', null, '變更複製權限'), copyType),
          h('label', null, h('span', null, '變更擊破報酬的設定ON/OFF'), reward),
          h('footer', null, h('button.btn', { type: 'button', on: { click: () => {
            sound('click');
            state.raid?.changeConfig(row.profoundId, Number(copyType.value), reward.value === '0');
            dialog.close();
          } } }, '變更'))) : null));
    root.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.showModal();
  }
  async function callHelp(hash, codeDialog) {
    codeDialog.close();
    if (!await confirmDialog('確認', '要向上線中的其他玩家發出求救信號嗎?', { yes: 'Yes', no: 'No' })) return;
    session.sendRaidHelp(hash);
    toast('已送出求救信號。');
  }

  // RaidView.helpAcceptHandler, checkHash and show3: the vortex is asked for by its hash; one already held is chosen
  // at once, a new one as soon as it is added to the list.
  let pendingHash = '';
  function acceptHelp(hash) {
    if (!state.raid || !hash) return;
    state.raid.getProfound(hash);
    const held = rows().find((row) => row.hash === hash);
    if (held) { pendingHash = ''; select(held.profoundId, { keep: true }); } else pendingHash = hash;
  }
  function pickPending() {
    if (!pendingHash) return;
    const row = rows().find((entry) => entry.hash === pendingHash);
    if (!row) return;
    pendingHash = '';
    select(row.profoundId, { keep: true });
  }
  app.setRaidScene?.({ acceptHelp });
  signal.addEventListener('abort', () => app.setRaidScene?.(null), { once: true });

  async function giveUp(row) {
    if (!await confirmDialog('放棄渦', `要放棄「${row.data.name}」嗎？放棄後不能再挑戰。`)) return;
    state.raid?.giveUp(row.profoundId);
  }

  async function start(row) {
    if (state.busy) return;
    const level = row.data.level;
    const turns = h('select.r-input', null, Array.from({ length: index.startPanel.turns }, (_, i) =>
      h('option', { value: String(i + 1) }, `${i + 1} 回合（AP ${(i + 1) * level}）`)));
    turns.value = '1';
    const energy = session.initialData.avatar.energy ?? 0;
    const dialog = h('dialog.r-dialog.glass', null, h('header', null, `討伐 ${row.data.bossName ?? row.data.name}`),
      h('form.r-form', { method: 'dialog' },
        h('label', null, h('span', null, '對戰回合數'), turns),
        h('p.r-note', null, `每回合消耗 AP ${level}，目前 AP ${energy}。`),
        h('footer', null, h('button.btn.ghost', { value: 'cancel' }, '取消'), h('button.btn.primary', { value: 'ok' }, '開始'))));
    root.append(dialog);
    dialog.showModal();
    const choice = await new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
    dialog.remove();
    if (choice !== 'ok') return;
    const count = Number(turns.value);
    const useAp = count * level;
    if (!(energy >= useAp)) return void alertDialog('警告', 'AP不足');
    if (state.raid?.startBossDuel(row.profoundId, count, useAp)) {
      state.busy = true;
      setStatus('準備對戰中…');
      paintInfo();
    }
  }

  async function openDuel(duel) {
    const { opening, play } = duel;
    const controller = new AbortController();
    const battleSignal = AbortSignal.any([signal, controller.signal]);
    state.duel = { duel, controller };
    await loadCharacters([...opening.playerCardIds, ...opening.opponentCardIds]);
    const stands = await battleStands(battleSignal, characters);
    // RaidView#loading: the duel's art and sounds are loaded before its stage appears (the rose covers a slow load).
    if (!battleSignal.aborted) {
      await preloadDuel(root, { stands, cardIds: [...opening.playerCardIds, ...opening.opponentCardIds], raid: true, signal: battleSignal });
    }
    if (battleSignal.aborted) return;
    setStatus('');
    const merged = () => {
      const snapshot = play.snapshot;
      if (!snapshot) return snapshot;
      return { ...snapshot, reward: SETTLED, outcome: snapshot.outcome && { ...snapshot.outcome, canReturn: Boolean(duel.outcome) } };
    };
    const port = {
      get snapshot() { return merged(); },
      subscribe(listener, { signal: viewSignal } = {}) { return play.subscribe(() => listener(merged()), { signal: viewSignal }); },
      chooseMove: (...args) => play.chooseMove(...args),
      chooseCharacter: (...args) => play.chooseCharacter(...args),
      addMoveCard: (...args) => play.addMoveCard(...args),
      removeMoveCard: (...args) => play.removeMoveCard(...args),
      rotateMoveCard: (...args) => play.rotateMoveCard(...args),
      commitMove: (...args) => play.commitMove(...args),
      addBattleCard: (...args) => play.addBattleCard(...args),
      removeBattleCard: (...args) => play.removeBattleCard(...args),
      rotateBattleCard: (...args) => play.rotateBattleCard(...args),
      commitBattle: (...args) => play.commitBattle(...args),
    };
    const encounter = {
      key: opening.roomId, stage: opening.stage, playerCardIds: opening.playerCardIds, opponentCardIds: opening.opponentCardIds,
      playerDamage: opening.playerDamage, opponentDamage: opening.opponentDamage,
      duel: { deckSize: opening.deckSize, distance: opening.distance, multi: opening.rule === 1 },
    };
    battleHost.hidden = false;
    root.dataset.battle = 'true';
    playDuelScene(opening.stage); // RaidView: stopMatchBGM, playDuelBGM
    const view = mountBattle(battleHost, { signal: battleSignal, port, context: {
      encounter, names: { player: session.initialData?.avatar?.name ?? '', opponent: '' }, characters, stands, stages: sources.battle, loadActionCards,
    } });
    // RaidView#battle: the chosen turn count and this duel's score stay on screen.
    const hud = h('div.r-duel-hud', null, h('span', null, h('small', null, 'TURN'), h('b', null, String(duel.turns))),
      h('span', null, h('small', null, 'SCORE'), h('b.r-score', null, String(duel.score ?? 0))));
    view.root.append(hud);
    const scoreTimer = setInterval(() => { hud.querySelector('.r-score').textContent = String(duel.score ?? 0); }, 500);
    battleSignal.addEventListener('abort', () => clearInterval(scoreTimer), { once: true });
    // The result reads what the battle view has shown; whether the duel may be left is read when it is asked.
    const shownPort = Object.create(view.port, { snapshot: { get: () => {
      const shown = view.port.snapshot;
      return shown && { ...shown, outcome: shown.outcome && { ...shown.outcome, canReturn: Boolean(duel.outcome) } };
    } } });
    mountBattleResult(view.root, { signal: battleSignal, port: shownPort, onLeave: async () => {
      duel.close();
      controller.abort();
      state.duel = null;
      state.busy = false;
      clear(battleHost);
      battleHost.hidden = true;
      delete root.dataset.battle;
      playScene('raid');
      paintAvatar();
      if (state.selected) state.raid?.requestBossHp(state.selected);
      state.raid?.requestNotice();
      paintAll();
      noticeUpdateCheck();
      return true;
    } });
    await view.opening;
    if (battleSignal.aborted) return;
    try { await play.ready?.({ signal: battleSignal }); } catch (error) { if (!battleSignal.aborted) console.warn('raid ready', error); }
  }

  // ---- Start ---------------------------------------------------------------------------------------------------------
  session.subscribeAvatar?.(() => { paintAvatar(); void paintDeck(); }, { signal });
  onLayout(() => fitMap(), signal);
  paintAvatar();
  void paintDeck();
  setStatus('連線中…');
  let opened;
  try {
    opened = await session.enterRaid({ signal });
  } catch {
    if (!signal.aborted) { root.dataset.phase = 'error'; setStatus('無法連線到襲擊伺服器。'); }
    return;
  }
  state.raid = opened;
  signal.addEventListener('abort', () => { if (!state.duel) opened.leave(); }, { once: true });
  await loadCatalog(opened.readProfounds().map((row) => row.dataId));
  // Block-linked names hide their comments (FriendLink.getBlockNameList).
  const blockNamesReady = Promise.allSettled(opened.readChatBlockAvatarIds().map((id) => opened.readChatBlockName(id, { signal })))
    .then((names) => { for (const { status: ok, value } of names) if (ok === 'fulfilled' && value !== session.initialData.avatar.name) blockNames.add(value); });
  let stockTimer;
  const scheduleStock = () => { stockTimer = setTimeout(() => { logs.popStock(); scheduleStock(); }, logs.stockDelay()); };
  void blockNamesReady.then(() => { if (!signal.aborted) scheduleStock(); });
  signal.addEventListener('abort', () => clearTimeout(stockTimer), { once: true });

  // ProfoundNotice and its panel: notices are read once, shown one by one; after the last, the Lobby clears what was
  // read and the named vortices are asked for again before the scene takes input back.
  const notices = createProfoundNotices();
  let noticeIds = [];
  let noticeMode = 'none';
  const noticePanel = mountProfoundNotice(root, { index, session, signal, onNext: nextNotice });
  function readNotices() {
    const bodies = opened.takeNotices() ?? [];
    for (const body of bodies) {
      const { updateIds, rankingRequests } = notices.add(body);
      noticeIds.push(...updateIds);
      for (const profoundId of rankingRequests) opened.requestResultRanking(profoundId);
    }
    if (bodies.length && !state.duel) noticeUpdateCheck();
  }
  // RaidView.paintHelpUpdate: no call for help drops in while notices are read.
  const setNoticeMode = (mode) => {
    noticeMode = mode;
    if (mode === 'none') delete root.dataset.helpBusy; else root.dataset.helpBusy = mode;
  };
  function noticeUpdateCheck() {
    const first = notices.next();
    if (!first || noticeMode === 'reload') return;
    setNoticeMode('profound');
    void noticePanel.show(first);
  }
  function nextNotice(shown) {
    const following = notices.next(shown.id);
    if (following) return void noticePanel.show(following);
    noticePanel.hide();
    const taken = notices.takeCount();
    if (taken > 0) opened.clearProfoundNotices(taken);
    setNoticeMode('reload');
    opened.updateInventory(noticeIds);
    noticeIds = [];
  }
  function finishNoticeReload() {
    if (noticeMode !== 'reload') return;
    setNoticeMode('none');
    void loadCatalog(opened.readProfounds().map((row) => row.dataId)).then(paintAll);
    noticeUpdateCheck();
  }

  opened.subscribe((event) => {
    const { kind, code, hash, duel } = event;
    if (kind === 'profound') void loadCatalog(opened.readProfounds().map((row) => row.dataId)).then(() => { paintAll(); pickPending(); });
    else if (kind === 'boss-damage') {
      const { profoundId, line } = formatProfoundMessage(event.hit.text);
      if (line !== null) logs.addLog(profoundId, line);
      paintAll();
    } else if (kind === 'boss-hp' || kind === 'rank') paintAll();
    else if (kind === 'comments') logs.receive(event.update, (show) => { void blockNamesReady.then(() => { if (!signal.aborted) show(); }); });
    else if (kind === 'notice') readNotices();
    else if (kind === 'inventory-finish') finishNoticeReload();
    else if (kind === 'result-ranking') {
      const notice = notices.setRanking(event.text);
      if (notice) noticePanel.updateRanking(notice);
    }
    else if (kind === 'duel') void openDuel(duel).catch(() => {
      duel.close();
      state.busy = false;
      setStatus('');
      void alertDialog('警告', '無法開啟對戰。');
    });
    else if (kind === 'error') {
      state.busy = false;
      setStatus('');
      paintInfo();
      const message = ERROR_STRINGS[code];
      if (typeof message === 'string') void alertDialog('警告', message);
    } else if (kind === 'hash') void showCode(hash);
  }, { signal });
  const clock = setInterval(() => { if (!state.duel) { paintList(); paintInfo(); } }, 1000);
  // RaidView _COMMENT_CHECK_TIME 10 s, _NOTICE_CHECK_TIME 30 s, _BOSS_HP_CHECK_TIME 30 s, _NEW_PRF_CHECK_TIME 10 min.
  const timers = [
    setInterval(() => { if (noticeMode === 'none' && logs.selected) opened.requestComment(logs.selected, logs.lastId()); }, 10000),
    setInterval(() => { if (!state.duel && noticeMode === 'none') opened.requestNotice(); }, 30000),
    setInterval(() => { if (state.selected && !state.duel) opened.requestBossHp(state.selected); }, 30000),
    setInterval(() => { if (state.duel || noticeMode !== 'none') return; opened.updateInventory(noticeIds); noticeIds = []; }, 600000),
  ];
  signal.addEventListener('abort', () => { clearInterval(clock); timers.forEach(clearInterval); }, { once: true });
  void opened.closed?.then((reason) => {
    if (signal.aborted || reason === 'closed') return;
    root.dataset.phase = 'error';
    setStatus('與襲擊伺服器的連線已中斷。');
  });
  root.dataset.phase = 'ready';
  setStatus('');
  opened.checkReward();
  opened.requestNotice();
  paintAll();
  showLogs(0);
  fitMap();
  // From another screen the vortex of an accepted call is asked for as the Raid screen opens.
  if (helpHash) acceptHelp(helpHash);
}
