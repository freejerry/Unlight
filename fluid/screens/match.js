// Duel (Match): channels → room hall → waiting → the native battle → result → back to the hall.
// The original channel plates, rule badges, room preview frame and deck case art are reused; the layout is new.
// Every command is the session's own (the same calls source-login/match.js makes), so the protocol is unchanged.
import { renderCharacterCard } from '/source-login/character-card.js';
import { battleStands } from '/source-login/battle-card.js';
import { h, clear, toast } from '../lib/dom.js';
import { onLayout } from '../lib/layout.js';
import { playDuelScene, playScene, sound } from '../lib/audio.js';
import { alertDialog } from '../lib/dialog.js';
import { preloadDuel } from '../lib/stage.js';
import { mountBattle } from './battle/view.js';
import { mountBattleResult } from './battle/result.js';

const MA = '/source-login/match-art/';
const QA = '/source-login/quest-art/';
const RANKED = new Set([2, 4, 5, 6]);
const RULE_NAMES = ['1vs1', '3vs3'];
const REJECTIONS = {
  1: 'AP不足', 2: '這個牌組不存在', 3: '這個牌組不符合遊戲規則', 25: '因為懲罰，而無法創建對戰室',
  26: '因為懲罰，而無法進入對戰室', 27: '為舉行活動，此頻道除了指定玩家以外無法創建對戰室。',
  28: '為舉行活動，此頻道除了指定玩家以外無法進入對戰室。',
};

function art(file, root = MA, className = '') {
  const node = new Image();
  node.src = root + file;
  node.alt = '';
  node.draggable = false;
  if (className) node.className = className;
  return node;
}

async function readJSON(url, signal) {
  const response = await fetch(url, { redirect: 'error', signal });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

// FlexCrowdedFrame: the meter frame from the channel's fill ratio.
function crowdedFrame(count, max, thresholds) {
  const ratio = max > 0 ? count / max : 0;
  const index = thresholds.findIndex((limit) => ratio < limit);
  return index < 0 ? thresholds.length : index + 1;
}

export async function mountMatch(host, { signal, app }) {
  const { session } = app;
  const [matchArt, sources] = await Promise.all([readJSON(`${MA}index.json`, signal), readJSON(`${QA}sources.json`, signal)]);
  const characters = new Map();
  const state = { phase: 'channels', channel: null, receipt: null, attempt: null, rooms: [], selected: null, hosting: null,
    battle: null, busy: false, quickWait: null };

  async function loadCharacters(ids) {
    const missing = [...new Set(ids)].filter((id) => id > 0 && !characters.has(id));
    if (!missing.length) return characters;
    const reply = await readJSON(`/api/deck-character-catalog?ids=${missing.join(',')}`, signal).catch(() => null);
    for (const card of reply?.cards ?? []) characters.set(card.id, card);
    return characters;
  }
  async function loadActionCards(ids) {
    const query = new URLSearchParams();
    for (const id of ids) query.append('id', String(id));
    const reply = await readJSON(`/api/action-card-catalog?${query}`, signal).catch(() => ({ cards: [] }));
    return new Map(reply.cards.map((card) => [card.id, card]));
  }

  // ---- Frame ------------------------------------------------------------------------------------------------------
  const title = h('h1.m-title.display', null, 'Duel', h('small', null, '對戰'));
  const channelName = h('span.m-channel-name');
  const back = h('button.btn.ghost.m-back', { type: 'button', on: { click: () => void goBack() } }, '‹ 大廳');
  const header = h('header.m-head', null, back, title, channelName, h('span.spacer'),
    h('span.m-ap', null, h('small', null, 'AP'), h('b.m-ap-value')));
  const channelGrid = h('div.m-channels');
  const channelPanel = h('section.m-channel-panel.glass', { 'aria-label': '頻道' },
    h('header', null, h('span', null, '選擇頻道'), h('small', null, matchArt.labels?.titleTcn ?? '對戰大廳')), channelGrid);
  const roomList = h('ol.m-rooms');
  const roomButtons = h('div.m-room-actions');
  const roomPanel = h('section.m-room-panel.glass', { 'aria-label': '房間' },
    h('header', null, h('span.m-room-title', null, '房間列表'), h('button.btn.ghost.m-channel-back', { type: 'button',
      on: { click: () => void leaveChannel() } }, '換頻道')), roomList, roomButtons);
  const preview = h('section.m-preview', { 'aria-label': '房間資訊' });
  const deckCards = h('div.m-deck-cards');
  const deckName = h('span.m-deck-name');
  const deckArrow = (name, label, delta) => h('button.art-btn.m-deck-arrow', { type: 'button', 'aria-label': label,
    on: { click: () => void changeDeck(delta) } }, art(`quest-deck-${name}-up.png`, QA, 'up'), art(`quest-deck-${name}-over.png`, QA, 'over'));
  const deck = h('section.m-deck', { 'aria-label': '對戰牌組' },
    h('div.m-deck-head', null, deckArrow('back', '上一個牌組', -1), deckName, deckArrow('next', '下一個牌組', 1)), deckCards);
  const status = h('p.m-status', { role: 'status' });
  const main = h('div.m-main', null, channelPanel, roomPanel, preview, deck);
  const wait = h('div.m-wait', { hidden: true, role: 'dialog', 'aria-label': '等待對手' });
  const battleHost = h('div.m-battle', { hidden: true });
  const root = h('section.match', { dataset: { phase: 'channels' } }, header, main, status, wait, battleHost);
  clear(host).append(root);
  playScene('match');

  function setPhase(phase, message = '') {
    state.phase = phase;
    root.dataset.phase = phase;
    status.textContent = message;
    status.hidden = !message;
    paintActions();
    paintWait();
  }

  // ---- AP / deck ------------------------------------------------------------------------------------------------
  function paintAvatar() {
    const avatar = session.initialData?.avatar ?? {};
    root.querySelector('.m-ap-value').textContent = `${avatar.energy ?? '-'}/${avatar.energyMax ?? '-'}`;
  }
  let paintedDeck = '';
  async function paintDeck() {
    const selected = session.initialData?.selectedDeck;
    const key = selected ? `${selected.index}:${selected.cards.map((card) => card.cardId).join(',')}` : '';
    if (key === paintedDeck) return;
    paintedDeck = key;
    const cost = session.initialData?.deckChoices?.find(({ index }) => index === selected?.index)?.cost;
    deckName.textContent = selected ? `${selected.index}. ${selected.name}${Number.isInteger(cost) ? `  COST ${cost}` : ''}` : '—';
    const cards = [...(selected?.cards ?? [])].sort((a, b) => a.position - b.position);
    await loadCharacters(cards.map((card) => card.cardId));
    clear(deckCards).append(...cards.map((card) => {
      const canvas = h('canvas', { width: 160, height: 224 });
      void renderCharacterCard(canvas, characters.get(card.cardId), { signal });
      return h('span.m-deck-card', null, canvas);
    }));
  }
  async function changeDeck(delta) {
    if (state.busy || !['channels', 'rooms'].includes(state.phase) || !session.selectMatchDeck) return;
    state.busy = true;
    sound('click');
    try { await session.selectMatchDeck(delta, { signal }); } catch { /* keeps the confirmed deck */ }
    state.busy = false;
    void paintDeck();
  }
  function deckCostAllowed() {
    const { rule, costLimitMin, costLimitMax } = state.receipt.channel;
    const { deckChoices, selectedDeck } = session.initialData;
    const cost = deckChoices?.find(({ index }) => index === selectedDeck?.index)?.cost;
    if (rule === 5) return cost === 95;
    if (rule === 6) return cost === 75;
    return !costLimitMin || !costLimitMax || (Number.isSafeInteger(cost) && cost >= costLimitMin && cost <= costLimitMax);
  }

  // ---- Channels -------------------------------------------------------------------------------------------------
  const channelArt = matchArt.buttons.channel;
  function paintChannels(rows) {
    clear(channelGrid).append(...rows.map((channel) => {
      const frame = crowdedFrame(channel.count, channel.max, matchArt.channel.capacityThresholds);
      const meter = channelArt.capacity?.[frame - 1];
      const button = h('button.m-channel', { type: 'button', disabled: !channel.available, 'aria-label': channel.name,
        on: { click: () => void enterChannel(channel) } },
      art(channel.available ? channelArt.up.file : channelArt.disabled.file, MA, 'up'), art(channelArt.over.file, MA, 'over'),
      meter ? art(meter.file, MA, 'm-channel-meter') : null,
      h('span.m-channel-label', null, h('b', null, channel.name), h('small', null, channel.state === 0 ? channel.caption : '')),
      h('span.m-channel-count', null, `${channel.count}/${channel.max}`));
      return button;
    }));
  }
  async function loadChannels() {
    setPhase('loading', '讀取頻道中…');
    try {
      paintChannels(await session.readMatchChannels({ signal }));
      setPhase('channels');
    } catch {
      if (!signal.aborted) setPhase('error', '無法讀取頻道列表。');
    }
  }

  async function enterChannel(channel) {
    if (!['channels', 'error'].includes(state.phase)) return;
    sound('click');
    const attempt = new AbortController();
    const connection = AbortSignal.any([attempt.signal, signal]);
    state.attempt = attempt;
    state.channel = channel;
    channelName.textContent = channel.name;
    setPhase('entering', '連線中…');
    try {
      const opened = await session.enterMatchChannel(channel.id, { signal: connection });
      if (connection.aborted) return;
      state.receipt = opened;
      state.channel = opened.channel ?? channel;
      channelName.textContent = state.channel.name;
      updateRooms(opened.readRooms?.() ?? opened.rooms ?? []);
      opened.subscribeRooms?.((rows) => {
        if (state.receipt !== opened || state.battle) return;
        if (state.hosting && !rows.some((room) => room.id === state.hosting.id)) state.hosting = null;
        updateRooms(rows);
      }, { signal: connection });
      void opened.closed?.then((reason) => {
        if (reason === 'network' && state.receipt === opened && !state.battle) void leaveChannel('頻道連線已中斷。');
      });
      setPhase('rooms');
      awaitDuel(opened, connection);
    } catch {
      if (!connection.aborted) await leaveChannel('無法進入頻道。');
    }
  }

  async function leaveChannel(message = '') {
    const connected = Boolean(state.attempt || state.receipt);
    state.attempt?.abort();
    state.attempt = null;
    state.receipt = null;
    state.hosting = null;
    state.selected = null;
    state.rooms = [];
    channelName.textContent = '';
    setPhase('leaving');
    if (connected) await session.leaveMatchChannel({ returnToSelector: true }).catch(() => { message ||= '無法保持頻道連線。'; });
    if (signal.aborted) return;
    await loadChannels();
    if (message) setPhase(state.phase, message);
  }

  async function goBack() {
    if (state.battle || ['joining', 'creating', 'cancelling', 'leaving'].includes(state.phase)) return;
    if (state.phase === 'hosting') await cancelHost();
    if (state.receipt || state.attempt) {
      state.attempt?.abort();
      state.attempt = null;
      state.receipt = null;
      await session.leaveMatchChannel().catch(() => {});
    }
    app.go('lobby');
  }

  // ---- Rooms --------------------------------------------------------------------------------------------------------
  const rowArt = matchArt.roomRow;
  function selectedRoom() { return state.rooms.find((room) => room.id === state.selected) ?? null; }
  function canJoin(room) {
    return Boolean(room?.players[0] && !room.players[1] && [0, 1].includes(room.rule) && room.players[0].id !== 1
      && room.players[0].id !== session.initialData.avatar.id && !RANKED.has(state.receipt?.channel.rule));
  }
  function updateRooms(rows) {
    state.rooms = rows;
    if (state.selected && !selectedRoom() && state.phase !== 'joining') state.selected = null;
    clear(roomList).append(...rows.map((room) => {
      const full = Boolean(room.players[1]);
      const badge = rowArt.ruleBadges?.[room.rule];
      const seat = (player) => player ? h('span.m-seat', null, h('small', null, `Lv.${player.level}`), player.name) : h('span.m-seat.empty', null, '等待中');
      return h('li.m-room', { dataset: { selected: String(room.id === state.selected), full: String(full), mine: String(room.id === state.hosting?.id) } },
        h('button.m-room-hit', { type: 'button', 'aria-label': room.name, on: { click: () => selectRoom(room.id) } }),
        badge ? art(badge.file, MA, 'm-room-rule') : h('span.m-room-rule', null, RULE_NAMES[room.rule] ?? ''),
        h('span.m-room-name', null, room.name),
        h('span.m-room-seats', null, seat(room.players[0]), h('i.display', null, 'VS'), seat(room.players[1])));
    }));
    if (!rows.length) roomList.append(h('li.m-room-empty', null, RANKED.has(state.receipt?.channel.rule) ? '排名頻道：按「快速對戰」配對' : '目前沒有房間'));
    paintActions();
    void paintPreview();
  }
  function selectRoom(id) {
    if (!['rooms'].includes(state.phase)) return;
    sound('click');
    state.selected = state.selected === id ? null : id;
    updateRooms(state.rooms);
  }

  async function paintPreview() {
    const room = selectedRoom() ?? state.hosting;
    const key = room ? JSON.stringify([room.id, room.players]) : `none:${Boolean(state.receipt)}`;
    if (preview.dataset.key === key) return;
    preview.dataset.key = key;
    if (!room) {
      clear(preview).append(h('div.m-preview-empty', null, state.receipt ? '選擇一個房間查看對手' : '選擇頻道進入對戰大廳'));
      return;
    }
    // The duel stage itself (every static layer of the original backdrop), framed on its field band.
    const scene = h('div.m-preview-scene');
    for (const layer of sources.battle?.stages?.[String(room.stage)]?.layers ?? []) {
      if (!layer.file || layer.animation) continue;
      const node = art(layer.file, QA);
      Object.assign(node.style, { left: `${layer.x}px`, top: `${layer.y}px`, width: `${layer.width}px`, height: `${layer.height}px` });
      scene.append(node);
    }
    const stageName = matchArt.roomCreate?.stages?.[room.stage] ?? '';
    await loadCharacters(room.players.flatMap((player) => player?.cardIds ?? []));
    const side = (player) => h('div.m-preview-side', null,
      h('b', null, player ? player.name : '等待中'),
      player ? h('small', null, `Lv.${player.level}  ${player.wins}勝 ${player.losses}敗 ${player.draws}和`) : null,
      h('div.m-preview-cards', null, (player?.cardIds ?? []).filter((id) => id > 0).map((id) => {
        const canvas = h('canvas', { width: 160, height: 224 });
        void renderCharacterCard(canvas, characters.get(id), { signal });
        return canvas;
      })));
    clear(preview).append(
      h('div.m-preview-stage', null, scene,
        h('span.m-preview-stage-name', null, stageName), h('span.m-preview-rule.display', null, RULE_NAMES[room.rule] ?? '')),
      h('div.m-preview-sides', null, side(room.players[0]), h('i.m-preview-vs.display', null, 'VS'), side(room.players[1])));
    fitPreview();
  }
  function fitPreview() {
    const box = preview.querySelector('.m-preview-stage');
    const scene = box?.firstElementChild;
    if (!scene) return;
    const { width, height } = box.getBoundingClientRect();
    const k = Math.max(width / 760, height / 408);
    scene.style.transform = `translate(${(width - 760 * k) / 2}px, ${(height - 408 * k) / 2 - 40 * k}px) scale(${k})`;
  }
  new ResizeObserver(fitPreview).observe(preview);

  function paintActions() {
    const room = selectedRoom();
    const ranked = RANKED.has(state.receipt?.channel.rule);
    const open = state.phase === 'rooms';
    const buttons = [];
    if (state.receipt && !ranked && session.createMatchRoom) {
      buttons.push(h('button.art-btn.m-art-btn', { type: 'button', disabled: !open, 'aria-label': '創建房間', on: { click: showCreate } },
        art(matchArt.buttons.create.up.file, MA, 'up'), art(matchArt.buttons.create.over.file, MA, 'over')));
    }
    if (state.receipt && ranked && session.startQuickMatch) {
      buttons.push(h('button.art-btn.m-art-btn', { type: 'button', disabled: !open, 'aria-label': '快速對戰', on: { click: () => void startQuick() } },
        art(matchArt.buttons.quick.up.file, MA, 'up'), art(matchArt.buttons.quick.over.file, MA, 'over')));
    }
    if (open && canJoin(room)) {
      buttons.push(h('button.art-btn.m-art-btn.join', { type: 'button', 'aria-label': '加入房間', on: { click: () => void joinRoom() } },
        art(matchArt.buttons.roomJoin.up.file, MA, 'up'), art(matchArt.buttons.roomJoin.over.file, MA, 'over')));
    }
    clear(roomButtons).append(...buttons);
  }

  // ---- Create / join / quick ------------------------------------------------------------------------------------
  async function showCreate() {
    if (state.phase !== 'rooms') return;
    if (!deckCostAllowed()) return void alertDialog('警告', '牌組COST與此區規定不合，所以無法編排。');
    sound('click');
    const config = matchArt.roomCreate;
    const name = h('input.m-input', { type: 'text', maxLength: config.fields.name.maxLength, value: config.fields.name.initialValue });
    const stage = h('select.m-input', null, config.stages.map((label, index) => h('option', { value: String(index) }, label)));
    const rule = h('select.m-input', null, config.rules.map(({ label, ap }, index) => h('option', { value: String(index) }, `${label}（AP ${ap}）`)));
    rule.value = String(Math.min(1, Math.max(0, (session.initialData.selectedDeck?.cards.length ?? 1) === 3 ? 1 : 0)));
    const dialog = h('dialog.m-dialog.glass', null,
      h('header', null, config.labels.title),
      h('form.m-form', { method: 'dialog' },
        h('label', null, h('span', null, config.fields.name.label), name),
        h('label', null, h('span', null, config.fields.stage.label), stage),
        h('label', null, h('span', null, config.fields.rule.label), rule),
        h('footer', null, h('button.btn.ghost', { value: 'cancel' }, '取消'), h('button.btn.primary', { value: 'ok' }, '創建'))));
    root.append(dialog);
    dialog.showModal();
    const choice = await new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
    dialog.remove();
    if (choice !== 'ok' || state.phase !== 'rooms') return;
    const ruleIndex = Number(rule.value);
    if (session.initialData.selectedDeck?.cards.length !== (ruleIndex === 0 ? 1 : 3)) {
      return void alertDialog('情報', '牌組張數與規則不符，無法創建。');
    }
    const opened = state.receipt;
    const scope = AbortSignal.any([state.attempt.signal, signal]);
    setPhase('creating', '建立房間中…');
    try {
      const created = await session.createMatchRoom({ name: name.value, stage: Number(stage.value), rule: ruleIndex }, { signal: scope });
      if (scope.aborted || opened !== state.receipt) return;
      state.hosting = created;
      state.selected = created.id;
      setPhase('hosting');
      updateRooms(opened.readRooms?.() ?? [created]);
    } catch (error) {
      if (scope.aborted || opened !== state.receipt || error.kind === 'match-room-uncertain') return;
      setPhase('rooms');
      void alertDialog('警告', REJECTIONS[error.code] ?? '無法創建對戰室。');
    }
  }

  async function cancelHost() {
    if (state.phase !== 'hosting' || !state.receipt) return;
    const opened = state.receipt;
    const scope = AbortSignal.any([state.attempt.signal, signal]);
    sound('click');
    setPhase('cancelling');
    try {
      await session.cancelMatchRoom({ signal: scope });
    } catch (error) {
      if (scope.aborted || opened !== state.receipt || error.kind === 'match-room-uncertain') return;
      setPhase('hosting');
      return void alertDialog('警告', REJECTIONS[error.code] ?? '無法關閉對戰室。');
    }
    state.hosting = null;
    state.selected = null;
    setPhase('rooms');
    updateRooms(opened.readRooms?.() ?? state.rooms);
  }

  async function joinRoom() {
    const room = selectedRoom();
    if (state.phase !== 'rooms' || !canJoin(room)) return;
    if (!deckCostAllowed()) return void alertDialog('警告', '牌組COST與此區規定不合，所以無法進房。');
    if (session.initialData.selectedDeck?.cards.length !== (room.rule === 0 ? 1 : 3)) return void alertDialog('警告', '牌組張數不同');
    sound('click');
    const opened = state.receipt;
    const scope = AbortSignal.any([state.attempt.signal, signal]);
    setPhase('joining');
    try {
      const admitted = await session.joinMatchRoom(room.id, { signal: scope });
      if (scope.aborted || opened !== state.receipt || state.battle) return;
      setPhase('guest-wait');
      updateRooms(opened.readRooms?.() ?? state.rooms.map((item) => (item.id === admitted.id ? admitted : item)));
    } catch (error) {
      if (scope.aborted || opened !== state.receipt || state.battle || error.kind === 'match-room-uncertain') return;
      setPhase('rooms');
      void alertDialog('警告', REJECTIONS[error.code] ?? '無法進入此房間');
    }
  }

  async function startQuick() {
    if (state.phase !== 'rooms' || !session.startQuickMatch) return;
    if (!deckCostAllowed()) return void alertDialog('警告', '牌組COST與此區規定不合，所以無法入場。');
    const opened = state.receipt;
    let pending;
    try { pending = session.startQuickMatch(session.initialData.selectedDeck?.cards.length === 3 ? 1 : 0, { signal }); } catch { return; }
    sound('click');
    setPhase('quick-wait');
    const result = await pending.ended;
    if (signal.aborted || opened !== state.receipt || state.battle) return;
    setPhase('rooms');
    if (result.kind === 'rejected') void alertDialog('警告', REJECTIONS[result.code] ?? '無法進入此房間');
  }

  function paintWait() {
    const waiting = ['hosting', 'guest-wait', 'quick-wait', 'joining', 'cancelling'].includes(state.phase);
    wait.hidden = !waiting;
    if (!waiting) return;
    const text = { hosting: '等待挑戰者加入…', 'guest-wait': '等待對戰開始…', 'quick-wait': '正在尋找對手…', joining: '進入房間中…', cancelling: '關閉房間中…' }[state.phase];
    const cancel = state.phase === 'hosting' ? () => void cancelHost() : state.phase === 'quick-wait' ? () => { sound('click'); session.cancelQuickMatch?.(); } : null;
    clear(wait).append(h('div.m-wait-card.glass', null,
      h('header', null, 'MATCHING'),
      h('div.m-wait-body', null, h('span.m-spinner'), h('p', null, text)),
      cancel ? h('footer', null, h('button.btn', { type: 'button', on: { click: cancel } }, '取消')) : null));
  }

  // ---- Duel --------------------------------------------------------------------------------------------------------
  function awaitDuel(opened, connection) {
    void opened.gameOpening?.then((duel) => {
      if (!duel || state.receipt !== opened || connection.aborted) return;
      return openDuel(opened, duel, connection);
    }).catch(() => {
      if (state.receipt !== opened || connection.aborted) return;
      void leaveChannel('無法開啟對戰。');
    });
  }

  async function openDuel(opened, duel, connection) {
    const { opening, play } = duel;
    if (!play) {
      toast('這個規則的對戰尚未支援。', { kind: 'error' });
      return;
    }
    const controller = new AbortController();
    const battleSignal = AbortSignal.any([connection, controller.signal]);
    state.battle = { controller };
    setPhase('battle');
    await loadCharacters([...opening.playerCardIds, ...opening.opponentCardIds]);
    const stands = await battleStands(battleSignal, characters);
    // GameView#loading: the duel's art and sounds are loaded before its stage appears (the rose covers a slow load).
    if (!battleSignal.aborted) await preloadDuel(root, { stands, cardIds: [...opening.playerCardIds, ...opening.opponentCardIds], signal: battleSignal });
    if (battleSignal.aborted) return;
    // The reward observer only exists once the duel has finished: fold it into the snapshot the result reads.
    let reward = null;
    const listeners = new Set();
    const merged = () => {
      const snapshot = play.snapshot;
      const offer = reward?.snapshot ?? null;
      if (!snapshot) return snapshot;
      return { ...snapshot, reward: offer ?? snapshot.reward,
        outcome: snapshot.outcome && { ...snapshot.outcome, canReturn: offer ? offer.phase === 'claimed' : false } };
    };
    const publish = () => { const value = merged(); for (const listener of listeners) listener(value); };
    play.subscribe(() => {
      if (!reward && play.snapshot?.outcome?.duel && duel.reward) {
        reward = duel.reward;
        reward.subscribe(publish, { signal: battleSignal });
      }
      publish();
    }, { signal: battleSignal });
    const port = {
      get snapshot() { return merged(); },
      subscribe(listener, { signal: viewSignal } = {}) {
        listeners.add(listener);
        viewSignal?.addEventListener('abort', () => listeners.delete(listener), { once: true });
      },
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
      // A reward request names the round it answers (MatchDuelReward refuses a stale one).
      nextReward: (options) => reward?.next({ ...options, rewardRound: reward.snapshot.round }),
      guessReward: (direction, options) => reward?.guess(direction, { ...options, rewardRound: reward.snapshot.round }),
      takeReward: (options) => reward?.take({ ...options, rewardRound: reward.snapshot.round }),
    };
    const encounter = {
      key: duel.room.id, stage: opening.stage, playerCardIds: opening.playerCardIds, opponentCardIds: opening.opponentCardIds,
      playerDamage: opening.playerCardIds.map(() => 0), opponentDamage: opening.opponentCardIds.map(() => 0),
      duel: { deckSize: opening.deckSize, distance: opening.distance, multi: opening.multi },
    };
    battleHost.hidden = false;
    root.dataset.battle = 'true';
    playDuelScene(opening.stage); // GameView#init: GameCtrl.playDuelBGM
    const view = mountBattle(battleHost, { signal: battleSignal, port, context: {
      encounter, names: { player: session.initialData?.avatar?.name ?? '', opponent: opening.opponentName ?? '' },
      characters, stands, stages: sources.battle, loadActionCards,
    } });
    mountBattleResult(view.root, { signal: battleSignal, port: view.port, characters, encounter, onLeave: async () => {
      let result;
      try {
        result = await session.returnFromMatchDuel({ signal: connection, async beforeRoomList() {
          controller.abort();
          state.battle = null;
          clear(battleHost);
          battleHost.hidden = true;
          delete root.dataset.battle;
          state.hosting = null;
          state.selected = null;
          setPhase('returning', '回到大廳…');
          playScene('match');
        } });
      } catch {
        if (connection.aborted) return false;
        if (state.battle) return false;
        await leaveChannel('無法更新頻道房間。');
        return true;
      }
      if (connection.aborted || state.receipt !== opened) return true;
      paintAvatar();
      void paintDeck();
      setPhase('rooms');
      updateRooms(result.rooms ?? []);
      awaitDuel(opened, connection);
      return true;
    } });
    await view.opening;
    if (battleSignal.aborted) return;
    try {
      await play.ready?.({ signal: battleSignal });
    } catch (error) {
      if (!battleSignal.aborted) console.warn('duel ready', error);
    }
  }

  // ---- Start --------------------------------------------------------------------------------------------------------
  session.subscribeAvatar?.(() => { paintAvatar(); void paintDeck(); }, { signal });
  onLayout(() => void paintPreview(), signal);
  signal.addEventListener('abort', () => {
    state.attempt?.abort();
    if ((state.receipt || state.attempt) && !state.battle) void session.leaveMatchChannel().catch(() => {});
  }, { once: true });
  paintAvatar();
  void paintDeck();
  void paintPreview();
  await loadChannels();
}
