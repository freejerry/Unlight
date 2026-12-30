import { renderLobbyAvatar } from './lobby-avatar.js';
import { playBackClick } from './bgm.js';
import { mountLobbyFriendInvite } from './lobby-friend-invite.js';
import { positionStageDialog, stageRect } from './stage-zoom.js';
import { focusForKeyboard, openDialog } from './input-focus.js';
import { directoryButton } from './lobby-directory.js';

const art = new URL('./lobby-friend-art/', import.meta.url);
const tabs = [
  { id: 'friend', label: '好友', type: 1, count: 'friendCount', statuses: [2, 6] },
  { id: 'waiting', label: '等待認證', type: 0, count: 'requestCount', statuses: [0, 1] },
  { id: 'block', label: '封鎖', type: 2, count: 'blockCount', statuses: [3] },
  { id: 'search', label: '搜索', type: null, statuses: [7] },
];
const actionLabels = { 1: 'approve', 2: 'mail', 6: 'mail', 7: 'request' };
const viewsBySession = new WeakMap();
const refreshInterval = 300_000;
const refreshDelay = 3000;

function add(parent, tag, id, className) {
  const node = parent.ownerDocument.createElement(tag);
  if (id) node.id = `lobby-friend${id === true ? '' : `-${id}`}`;
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function place(node, x, y, width, height) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}

function sprite(parent, layer, { skin, dx = 0, dy = 0 } = {}) {
  if (!layer) return;
  const image = add(parent, 'img', null, 'lobby-friend-art');
  image.alt = '';
  image.src = layer.url ?? new URL(layer.file, art).href;
  if (skin) image.dataset.skin = skin;
  place(image, dx + layer.x, dy + layer.y, layer.width, layer.height);
}

function artButton(parent, id, label, source) {
  const [x, y, width, height] = source.hit;
  const button = add(parent, 'button', id, 'lobby-friend-button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  place(button, x, y, width, height);
  for (const skin of ['up', 'over', 'down']) sprite(button, source[skin], { skin, dx: -x, dy: -y });
  return button;
}

// FriendListView animates y -120 → 150 with Quad.easeOut, and reverses with Sine.easeOut.
function slide(panel, from, to, duration, easing, signal) {
  return new Promise(resolve => {
    let frame;
    const start = performance.now();
    const move = value => { panel.style.transform = `translateY(${value}px)`; };
    function finish(completed) {
      cancelAnimationFrame(frame);
      signal.removeEventListener('abort', cancel);
      resolve(completed);
    }
    function cancel() { finish(false); }
    function step(now) {
      const progress = Math.min(1, Math.max(0, (now - start) / duration));
      move(from + (to - from) * easing(progress));
      if (progress === 1) finish(true);
      else frame = requestAnimationFrame(step);
    }
    if (signal.aborted) return resolve(false);
    if (panel.ownerDocument.defaultView.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      move(to);
      return resolve(true);
    }
    move(from);
    signal.addEventListener('abort', cancel, { once: true });
    frame = requestAnimationFrame(step);
  });
}

function wait(duration, signal) {
  return new Promise(resolve => {
    if (signal.aborted) return resolve(false);
    const timer = setTimeout(() => finish(true), duration);
    function finish(completed) {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      resolve(completed);
    }
    function cancel() { finish(false); }
    signal.addEventListener('abort', cancel, { once: true });
  });
}

function buttonText(button, text, [x, y, width, height], [hitX, hitY]) {
  const label = add(button, 'span');
  label.textContent = text;
  place(label, x - hitX, y - hitY, width, height);
}

function placeCard(card, index, grid) {
  card.dataset.slot = String(index);
  place(card, grid.x + index % grid.columns * grid.stepX, grid.y + Math.floor(index / grid.columns) * grid.stepY,
    grid.stepX, grid.stepY);
}

function addCard(parent, row, index, grid, source, wording, present, standalone) {
  const card = add(parent, 'div', null, 'lobby-friend-card');
  card.setAttribute('role', 'listitem');
  Object.assign(card.dataset, {
    playerId: String(row.playerId), avatarId: String(row.avatarId), status: String(row.status),
  });
  placeCard(card, index, grid);
  const portrait = add(card, 'div', null, 'lobby-friend-avatar-clip');
  const canvas = add(portrait, 'canvas', null, 'lobby-friend-avatar');
  canvas.width = 290;
  canvas.height = 450;
  canvas.dataset.avatarState = 'loading';
  canvas.setAttribute('aria-hidden', 'true');
  const plate = add(card, 'div', null, 'lobby-friend-name-plate');
  place(plate, ...source.namePlate);
  const name = add(card, 'span', null, 'lobby-friend-name');
  place(name, ...source.labels.name);
  const level = add(card, 'span', null, 'lobby-friend-level');
  place(level, ...source.labels.level);
  const actions = [];
  const controls = standalone ? add(card, 'div', null, 'lobby-friend-card-controls') : card;
  if (row.status === 0) {
    const waiting = add(card, 'span', null, 'lobby-friend-waiting');
    place(waiting, ...source.labels.waiting);
    waiting.textContent = wording.waiting;
  }
  if (row.status === 6) sprite(card, source.online);
  // FriendListContainer.presentMode turns a friend's button into 選擇 and drops the remove control.
  const presenting = present && (row.status === 2 || row.status === 6);
  const label = presenting ? wording.selection : wording[actionLabels[row.status]];
  if (label && source.action) {
    const action = standalone ? directoryButton(controls, null, label) : artButton(card, null, label, source.action);
    action.classList.add('lobby-friend-card-action');
    if (!standalone) buttonText(action, label, source.actionText, source.action.hit);
    if (presenting) {
      action.dataset.friendAction = 'present';
      actions.push(action);
    } else if (row.status === 1 || row.status === 7) {
      action.dataset.friendAction = row.status === 1 ? 'accept' : 'apply';
      actions.push(action);
    }
    // FriendListContainer gives a friend's 送信 FriendButton clickMail, which only traces under
    // CONFIG::FRIEND_MAIL_ON: the SimpleButton stays live (hand cursor, over/down skins) and does nothing.
    action.disabled = Boolean(action.dataset.friendAction);
  }
  if (source.remove && !present) {
    const label = row.status === 7 ? wording.block ?? '封鎖' : row.status === 3 ? wording.unblock : wording.delete;
    const remove = standalone ? directoryButton(controls, null, label) : artButton(card, null, label, source.remove);
    remove.classList.add('lobby-friend-card-remove');
    remove.dataset.friendAction = row.status === 7 ? 'block' : 'remove';
    remove.disabled = true;
    actions.push(remove);
  }
  return { card, canvas, level, name, actions };
}

export function mountLobbyFriend(view, { session, trigger, signal, canOpen, canMutate, onOpen, onClosing, onClose,
  onSearchInvalid, onConfirm, onError, listenTrigger = true, present = null, standalone = false, heading } = {}) {
  const lifetime = new AbortController();
  const saved = viewsBySession.get(session) ?? {
    pages: [0, 0, 0, 0], retainedHover: new Set(), totals: null, uncertainSearch: false,
    write: null, uncertainWrite: false, updateWriteControls: null, updatedTime: 0,
  };
  const { pages, retainedHover } = saved;
  if (session) viewsBySession.set(session, saved);
  let current = null;
  let manifest;
  let loading = false;
  const isOpen = () => loading || current !== null;

  function dispose() {
    lifetime.abort();
    current?.controller.abort();
    current?.shell.remove();
    current = null;
    loading = false;
    trigger?.setAttribute('aria-expanded', 'false');
    signal?.removeEventListener('abort', dispose);
  }

  async function close() {
    const instance = current;
    if (!instance || instance.panel.dataset.state === 'closing') return false;
    const { shell, panel, controller, opening, stopRequests, stopRefresh, writeScope, y, start } = instance;
    const yOffset = stageRect(panel).top - stageRect(shell).top - y;
    panel.dataset.state = 'closing';
    panel.inert = true;
    opening.abort();
    stopRequests();
    stopRefresh();
    writeScope.abort();
    onClosing?.();
    if (!await slide(panel, yOffset, start, manifest.motion.closeMs, time => Math.sin(time * Math.PI / 2), controller.signal)) return false;
    controller.abort();
    shell.remove();
    current = null;
    trigger?.setAttribute('aria-expanded', 'false');
    if (trigger?.isConnected) focusForKeyboard(trigger);
    onClose?.();
    return true;
  }

  async function open() {
    if (isOpen() || lifetime.signal.aborted || !view.isConnected || canOpen?.() === false) return false;
    if (!manifest) {
      loading = true;
      try {
        const response = await fetch(new URL('index.json', art), { signal: lifetime.signal });
        if (!response.ok) return false;
        manifest = await response.json();
      } catch {
        return false;
      } finally {
        loading = false;
      }
    }
    if (lifetime.signal.aborted || !view.isConnected || canOpen?.() === false) return false;

    const [x, y] = manifest.origin;
    const start = (present ? -manifest.panel.height : manifest.motion.initialY) - y;
    const pageSize = manifest.grid.columns * manifest.grid.rows;
    const controller = new AbortController();
    const opening = new AbortController();
    const scope = controller.signal;
    const writeScope = new AbortController();
    const writeSignal = writeScope.signal;
    const shell = add(view, standalone ? 'div' : 'dialog', 'shell');
    shell.setAttribute('aria-label', '好友名單');
    const panel = add(shell, 'section', true);
    panel.dataset.state = 'opening';
    if (!standalone) {
      place(panel, x, y, manifest.panel.width, manifest.panel.height);
      panel.style.transform = `translateY(${start}px)`;
      const stage = view.closest('#stage') ?? view;
      const window = view.ownerDocument.defaultView;
      const position = () => {
        const box = stageRect(stage);
        positionStageDialog(shell, box.left, box.top);
        Object.assign(shell.style, { width: '780px', height: '680px' });
      };
      window.addEventListener('resize', position, { signal: scope });
      window.addEventListener('scroll', position, { capture: true, signal: scope });
      position();
      sprite(panel, manifest.panel);
    }
    const button = (parent, id, label, model) => standalone
      ? directoryButton(parent, `lobby-friend-${id}`, label) : artButton(parent, id, label, model);
    const toolbar = standalone ? add(panel, 'div', null, 'lobby-directory-toolbar') : panel;
    if (heading) toolbar.append(heading);
    const tabGroup = standalone ? add(toolbar, 'div', null, 'lobby-directory-filters') : toolbar;
    const tabButtons = tabs.map((tab, i) => button(tabGroup, `tab-${tab.id}`, tab.label, manifest.tabs[i]));
    const closeButton = standalone ? null : artButton(panel, 'close', '關閉好友名單', manifest.buttons.close);
    const previous = standalone ? null : button(panel, 'prev', '上一頁', manifest.buttons.previous);
    const page = standalone ? null : add(panel, 'span', 'page', 'lobby-friend-label');
    const next = standalone ? null : button(panel, 'next', '下一頁', manifest.buttons.next);
    const count = add(toolbar, 'span', 'count', 'lobby-friend-label');
    if (!standalone) place(count, ...manifest.count);
    const invites = [];
    let inviteCodeTrigger;
    for (const [id, invite] of [['invite', manifest.invites?.sns], ['invite-code', manifest.invites?.code]]) {
      if (!invite) continue;
      const control = button(toolbar, id, invite.label, invite.button);
      control.classList.add('lobby-friend-invite');
      // FriendListView never gives _inviteButton a click handler, so the SNS 邀請 button is live but inert;
      // _inviteButton2 opens NewInvitePanel once the player id is known.
      control.disabled = id === 'invite-code';
      if (!standalone) buttonText(control, invite.label, invite.buttonText, invite.button.hit);
      invites.push(control);
      if (id === 'invite-code') inviteCodeTrigger = control;
    }
    if (present && manifest.present) {
      // FriendListView#showSendQuest: only the friend tab answers, and _presentLabel asks for a recipient.
      for (const button of tabButtons.slice(1)) button.disabled = true;
      const label = add(panel, 'span', 'present', 'lobby-friend-label');
      label.textContent = manifest.present.label;
      place(label, ...manifest.present.box);
    }
    const rows = add(panel, 'div', 'rows');
    rows.setAttribute('role', 'list');
    rows.setAttribute('aria-label', '好友名單');
    if (standalone) rows.tabIndex = 0;
    if (page) place(page, ...manifest.page);
    const search = add(toolbar, 'form', 'search-form');
    const input = add(search, 'input', 'search-input');
    input.type = 'text';
    input.maxLength = manifest.search.maxLength;
    input.autocomplete = 'off';
    input.autocapitalize = 'none';
    input.spellcheck = false;
    input.setAttribute('aria-label', '虛擬人物名稱');
    place(input, ...manifest.search.input);
    const submit = button(search, 'search-submit', manifest.search.label, manifest.search.button);
    submit.type = 'submit';
    if (!standalone) buttonText(submit, manifest.search.label, manifest.search.buttonText, manifest.search.button.hit);
    const empty = standalone ? add(panel, 'p', 'empty') : null;
    if (empty) empty.setAttribute('role', 'status');
    const retry = standalone ? directoryButton(panel, 'lobby-friend-retry', '重新讀取') : null;
    if (retry) retry.hidden = true;

    const profiles = new Map();
    const handledChanges = new WeakSet();
    let selectedTab = 0;
    let request;
    let searchData;
    let loadedRows = [];
    let loadedUntil = 0;
    let lastQuery = '';
    let refreshTimer;
    let waitTimer;
    let refreshRequest;
    panel.dataset.refreshState = 'idle';
    let inviteCode;
    if (inviteCodeTrigger && Number.isSafeInteger(session?.playerId) && session.playerId > 0) {
      inviteCodeTrigger.disabled = false;
      inviteCode = mountLobbyFriendInvite(panel, { session, trigger: inviteCodeTrigger, signal: writeSignal, onOpen: cancelRefresh });
    }
    current = { shell, panel, controller, opening, stopRequests, stopRefresh, writeScope, y, start, updateWriteControls };
    saved.updateWriteControls = updateWriteControls;
    scope.addEventListener('abort', () => {
      opening.abort();
      stopRequests();
      stopRefresh();
      writeScope.abort();
      if (saved.updateWriteControls === updateWriteControls) saved.updateWriteControls = null;
    }, { once: true });

    function stopRequests() { request?.abort(); }
    function newRequest() {
      stopRequests();
      request = new AbortController();
      return request.signal;
    }
    function status(nextStatus) {
      panel.dataset.status = nextStatus;
      if (empty) {
        empty.hidden = rows.children.length > 0;
        empty.textContent = {
          loading: '正在載入好友名單…',
          unavailable: '目前無法載入好友名單。',
          ready: selectedTab === 3 ? '輸入虛擬人物名稱來搜尋。' : '目前沒有玩家。',
        }[nextStatus] ?? '';
      }
      if (retry) retry.hidden = nextStatus !== 'unavailable' || selectedTab === 3;
      rows.setAttribute('aria-busy', String(nextStatus === 'loading'));
      updateWriteControls();
    }

    function writeState() {
      return saved.write?.phase ?? session?.getLobbyFriendWriteState?.() ?? (saved.uncertainWrite ? 'uncertain' : 'idle');
    }

    function updateWriteControls() {
      const state = writeState();
      panel.dataset.writeState = state;
      const available = canMutate?.() !== false && panel.dataset.state === 'open' && panel.dataset.status === 'ready'
        && onConfirm && session?.changeLobbyFriend;
      for (const button of rows.querySelectorAll('button')) {
        if (!button.dataset.friendAction) continue;
        if (button.dataset.friendAction === 'present') {
          button.disabled = panel.dataset.state !== 'open' || panel.dataset.status !== 'ready'
            || button.dataset.friendReady !== 'true' || state !== 'idle' || presenting;
          continue;
        }
        const confirmingButton = state === 'confirming' && saved.write?.focus === button;
        button.disabled = !available || button.dataset.friendReady !== 'true' || (state !== 'idle' && !confirmingButton);
      }
    }

    function applyChange(result) {
      if (!result || writeSignal.aborted || handledChanges.has(result)) return;
      handledChanges.add(result);
      saved.uncertainWrite = false;
      const matches = row => row.playerId === result.playerId && row.avatarId === result.avatarId;
      const focus = saved.write?.focus;
      if (focus && rows.contains(focus)) focusForKeyboard(tabButtons[selectedTab]);
      if (selectedTab === 3) {
        if (searchData?.rows.some(matches)) {
          searchData.rows = searchData.rows.filter(row => !matches(row));
          if (panel.dataset.searchState !== 'searching') paintSearch();
        }
      } else {
        if (!tabs[selectedTab].statuses.includes(result.status)) {
          for (const card of Array.from(rows.children)) {
            if (matches({ playerId: Number(card.dataset.playerId), avatarId: Number(card.dataset.avatarId) })) card.remove();
          }
        }
        void loadPage({ preserve: true });
      }
      updateWriteControls();
    }

    async function writeFriend(action, row, name, focus) {
      if (writeSignal.aborted || canMutate?.() === false || focus.disabled || !rows.contains(focus) || saved.write) return;
      cancelRefresh();
      const write = { phase: 'confirming', focus };
      saved.write = write;
      updateWriteControls();
      if (action === 'remove' || action === 'block') playBackClick();
      let confirmed = false;
      try {
        confirmed = await onConfirm(action, { name, status: row.status, focus, signal: writeSignal });
        if (confirmed !== true || writeSignal.aborted || canMutate?.() === false || !rows.contains(focus)) return;
        write.phase = 'pending';
        updateWriteControls();
        applyChange(await session.changeLobbyFriend(action, row, { signal: writeSignal }));
      } catch (error) {
        if (error?.kind === 'friend-write-uncertain') saved.uncertainWrite = true;
        if (!writeSignal.aborted && error?.kind === 'friend-write-rejected') {
          onError?.(error.friendCode, { focus, signal: writeSignal });
        }
      } finally {
        if (saved.write === write) saved.write = null;
        saved.updateWriteControls?.();
        if (!confirmed && !writeSignal.aborted && rows.contains(focus)) focusForKeyboard(focus);
      }
    }
    let presenting = false;
    async function choose(row, name, focus) {
      if (presenting || focus.disabled || writeSignal.aborted) return;
      presenting = true;
      cancelRefresh();
      updateWriteControls();
      try {
        await present.onSelect(row, name, { focus, signal: writeSignal, close });
      } finally {
        presenting = false;
        if (!writeSignal.aborted) updateWriteControls();
      }
    }

    function pageCount() {
      const sourceCount = selectedTab === 3 ? searchData?.count : saved.totals?.[tabs[selectedTab].count];
      // The authored count includes a final empty page at exact multiples of ten.
      return 1 + Math.floor((sourceCount ?? 0) / pageSize);
    }
    function paintNavigation() {
      const { id } = tabs[selectedTab];
      const { totals } = saved;
      panel.dataset.tab = id;
      if (!standalone) panel.dataset.offset = String(pages[selectedTab] * pageSize);
      if (totals) {
        for (const key of ['friendCount', 'blockCount', 'requestCount']) panel.dataset[key] = String(totals[key]);
      }
      for (const [index, button] of tabButtons.entries()) button.setAttribute('aria-pressed', String(index === selectedTab));
      if (page) {
        const max = pageCount();
        page.textContent = `${pages[selectedTab] + 1}/${max}`;
        previous.hidden = next.hidden = max < 2;
        previous.disabled = next.disabled = panel.dataset.status === 'loading';
      }
      search.hidden = selectedTab !== 3;
      for (const button of invites) button.hidden = !search.hidden;
      count.hidden = id !== 'friend' && id !== 'block';
      const limit = session?.initialData?.avatar?.friendMax;
      const { friendPrefix, blockedPrefix } = manifest.wording;
      count.textContent = id === 'block' && totals ? `${blockedPrefix}${totals.blockCount}/10` : id === 'friend' && totals ?
        `${friendPrefix}${totals.friendCount}${Number.isInteger(limit) && limit >= 0 ? `/${limit}` : ''}` : '';
    }

    async function paintProfile(row, elements, rowSignal) {
      const { card, canvas, level, name, actions } = elements;
      try {
        const profile = profiles.get(row.avatarId) ?? await session.readLobbyFriendAvatar(row.avatarId, { signal: rowSignal });
        if (rowSignal.aborted) return;
        if (profile?.avatarId !== row.avatarId) throw new Error('Friend avatar mismatch');
        profiles.set(row.avatarId, profile);
        try {
          await renderLobbyAvatar(canvas, profile.equippedPartIds, { signal: rowSignal, fadeOnly: true });
          const [arrival] = canvas.getAnimations?.() ?? [];
          if (arrival) await arrival.finished.catch(() => {});
        } catch {
          // Actual names and levels remain available when an original part cannot be drawn.
        }
        if (rowSignal.aborted) return;
        card.dataset.avatarState = 'ready';
        name.textContent = profile.name;
        level.textContent = `${manifest.wording.levelPrefix}${profile.level}`;
        if (profile.name) {
          for (const button of actions) {
            button.dataset.friendReady = 'true';
            button.addEventListener('click', () => {
              if (button.dataset.friendAction === 'present') void choose(row, profile.name, button);
              else void writeFriend(button.dataset.friendAction, row, profile.name, button);
            });
          }
          updateWriteControls();
        }
      } catch {
        if (!rowSignal.aborted) {
          card.dataset.avatarState = 'unavailable';
          canvas.dataset.avatarState = 'unavailable';
        }
      }
    }

    function paintRows(records, rowSignal, { retain = false } = {}) {
      const key = (playerId, avatarId, status) => `${playerId}:${avatarId}:${status}`;
      const currentCards = retain ? [...rows.children] : [];
      const existing = new Map();
      const focused = view.ownerDocument.activeElement;
      if (retain) {
        for (const card of currentCards) {
          const { dataset } = card;
          existing.set(key(dataset.playerId, dataset.avatarId, dataset.status), card);
        }
      } else rows.replaceChildren();
      const ordered = [];
      const seen = new Set();
      const { statuses } = tabs[selectedTab];
      (standalone ? records : records.slice(0, pageSize)).forEach((row, index) => {
        if (!row || seen.has(row.playerId) || !statuses.includes(row.status) || !Number.isSafeInteger(row.avatarId) || row.avatarId < 1) return;
        seen.add(row.playerId);
        const existingCard = existing.get(key(row.playerId, row.avatarId, row.status));
        if (existingCard) {
          placeCard(existingCard, index, manifest.grid);
          ordered.push(existingCard);
          return;
        }
        const elements = addCard(rows, row, index, manifest.grid, manifest.card, manifest.wording, !!present, standalone);
        elements.card.dataset.avatarState = 'loading';
        ordered.push(elements.card);
        void paintProfile(row, elements, rowSignal);
      });
      if (retain && (ordered.length !== currentCards.length || ordered.some((card, index) => card !== currentCards[index]))) {
        const refocus = rows.contains(focused);
        const scrollTop = rows.scrollTop;
        rows.replaceChildren(...ordered);
        rows.scrollTop = scrollTop;
        if (refocus) focusForKeyboard(rows.contains(focused) ? focused : tabButtons[selectedTab]);
      }
      if (empty) {
        empty.hidden = ordered.length > 0;
        empty.textContent = selectedTab === 3 && !searchData ? '輸入虛擬人物名稱來搜尋。' : '目前沒有玩家。';
      }
    }

    async function readFriendRows(tab, start, end, signal, refresh = false) {
      const records = [];
      let totals;
      let offset = start;
      do {
        const page = await session.readLobbyFriendPage(tab.type, offset, { signal, refresh, friendView: true });
        signal.throwIfAborted();
        if (page?.type !== tab.type || page.offset !== offset) throw new Error('Friend page mismatch');
        totals = page;
        records.push(...page.rows);
        offset += pageSize;
      } while (offset < end && offset < totals[tab.count]);
      return { records, totals, offset };
    }

    function loadMoreIfNeeded() {
      if (selectedTab === 3 || panel.dataset.status !== 'ready' || saved.write || inviteCode?.isOpen()) return;
      if (loadedUntil >= (saved.totals?.[tabs[selectedTab].count] ?? 0)) return;
      if (rows.scrollHeight - rows.scrollTop - rows.clientHeight <= 4) void loadPage({ append: true });
    }

    async function loadPage({ preserve = false, append = false } = {}) {
      cancelRefreshRequest();
      const readSignal = newRequest();
      const tab = tabs[selectedTab];
      const offset = pages[selectedTab] * pageSize;
      if (!preserve && !append) {
        loadedRows = [];
        loadedUntil = 0;
        rows.replaceChildren();
        rows.scrollTop = 0;
      }
      status('loading');
      paintNavigation();
      try {
        if (standalone) {
          const from = append ? loadedUntil : 0;
          const { records, totals, offset: end } = await readFriendRows(tab, from,
            append ? from + pageSize : Math.max(pageSize, loadedUntil), readSignal);
          saved.totals = totals;
          loadedRows = append ? [...loadedRows, ...records] : records;
          loadedUntil = end;
          status('ready');
          paintNavigation();
          paintRows(loadedRows, scope, { retain: preserve || append });
          loadMoreIfNeeded();
          return;
        }
        const result = await session.readLobbyFriendPage(tab.type, offset, { signal: readSignal, friendView: true });
        if (readSignal.aborted) return;
        if (result?.type !== tab.type || result.offset !== offset) throw new Error('Friend page mismatch');
        saved.totals = result;
        if (pages[selectedTab] >= pageCount()) {
          pages[selectedTab] = pageCount() - 1;
          return loadPage();
        }
        status('ready');
        paintNavigation();
        paintRows(result.rows, readSignal);
      } catch {
        if (readSignal.aborted) return;
        status('unavailable');
        paintNavigation();
      }
    }

    function cancelRefreshRequest() {
      if (!refreshRequest) return;
      refreshRequest.abort();
      refreshRequest = undefined;
      panel.dataset.refreshState = 'idle';
    }

    function cancelRefresh() {
      clearTimeout(waitTimer);
      waitTimer = undefined;
      cancelRefreshRequest();
      panel.dataset.refreshState = 'idle';
    }

    function stopRefresh() {
      clearInterval(refreshTimer);
      cancelRefresh();
    }

    function canRefreshPage() {
      const state = writeState();
      return !writeSignal.aborted && !inviteCode?.isOpen() && selectedTab !== 3 && panel.dataset.status === 'ready' &&
        state !== 'confirming' && state !== 'pending';
    }

    async function refreshPage() {
      if (!canRefreshPage()) return;
      const controller = new AbortController();
      refreshRequest = controller;
      panel.dataset.refreshState = 'pending';
      const tab = tabs[selectedTab];
      const offset = pages[selectedTab] * pageSize;
      try {
        if (standalone) {
          const result = await readFriendRows(tab, 0, loadedUntil, controller.signal, true);
          if (!canRefreshPage()) return;
          saved.totals = result.totals;
          loadedRows = result.records;
          loadedUntil = result.offset;
          paintNavigation();
          paintRows(loadedRows, scope, { retain: true });
          loadMoreIfNeeded();
          return;
        }
        const result = await session.readLobbyFriendPage(tab.type, offset, { signal: controller.signal, refresh: true, friendView: true });
        if (controller.signal.aborted || !canRefreshPage() || result?.type !== tab.type || result.offset !== offset) return;
        saved.totals = result;
        if (pages[selectedTab] >= pageCount()) {
          pages[selectedTab] = pageCount() - 1;
          void loadPage({ preserve: true });
          return;
        }
        paintNavigation();
        paintRows(result.rows, request?.signal ?? scope, { retain: true });
      } catch {
        // A failed timed read leaves the last verified page in place.
      } finally {
        if (refreshRequest === controller) {
          refreshRequest = undefined;
          panel.dataset.refreshState = 'idle';
        }
      }
    }

    function scheduleRefresh() {
      // FriendListView stamps the shared timer when starting the three-second wait.
      const now = performance.now();
      if (writeSignal.aborted || selectedTab === 3 || waitTimer !== undefined || refreshRequest || now - saved.updatedTime <= refreshInterval) return;
      saved.updatedTime = now;
      panel.dataset.refreshState = 'waiting';
      waitTimer = setTimeout(() => {
        waitTimer = undefined;
        panel.dataset.refreshState = 'idle';
        void refreshPage();
      }, refreshDelay);
    }

    function paintSearch() {
      const rowSignal = newRequest();
      const pageIndex = pages[selectedTab];
      status('ready');
      paintNavigation();
      const results = searchData?.rows ?? [];
      paintRows(standalone ? results : results.slice(pageIndex * pageSize, (pageIndex + 1) * pageSize), rowSignal);
    }

    function showTab(index) {
      if (index === selectedTab) return;
      selectedTab = index;
      input.value = '';
      lastQuery = '';
      searchData = undefined;
      input.disabled = submit.disabled = saved.uncertainSearch;
      panel.dataset.searchState = saved.uncertainSearch ? 'uncertain' : 'idle';
      if (index === 3) {
        cancelRefresh();
        session.clearLobbyFriendSearchOrder?.();
        pages[index] = 0;
        paintSearch();
      } else {
        void loadPage();
      }
    }

    function changePage(delta) {
      const max = pageCount();
      if (max < 2 || panel.dataset.status === 'loading') return;
      const currentPage = pages[selectedTab];
      if (selectedTab === 3 && currentPage >= max) {
        // Flash only wraps after reaching the last valid page.
        if (delta > 0) return;
        pages[selectedTab] = currentPage - 1;
      } else {
        pages[selectedTab] = (currentPage + delta + max) % max;
      }
      if (selectedTab === 3) paintSearch();
      else void loadPage();
    }

    async function submitSearch() {
      const query = input.value;
      if (selectedTab !== 3 || !query || query === lastQuery || input.disabled) return;
      if (query.length < 3) return onSearchInvalid?.(input);
      if (query.length > manifest.search.maxLength) return;
      const readSignal = newRequest();
      lastQuery = query;
      input.value = manifest.search.pending;
      input.disabled = submit.disabled = true;
      panel.dataset.searchState = 'searching';
      status('loading');
      paintNavigation();
      try {
        const result = await session.searchLobbyFriends(query, { signal: readSignal });
        if (!await wait(1000, readSignal)) return;
        // FriendListContainer keeps the current page and uses the raw result count.
        // An empty SC26 clears the rows without changing FriendLink's counter.
        const count = result.count ?? result.rows.length;
        searchData = {
          rows: result.rows,
          count: count || (searchData?.count ?? saved.totals?.requestCount ?? 0),
        };
        input.disabled = submit.disabled = false;
        input.value = query;
        panel.dataset.searchState = 'idle';
        paintSearch();
      } catch (error) {
        if (readSignal.aborted) return;
        input.value = query;
        saved.uncertainSearch = error?.kind === 'friend-search-uncertain';
        input.disabled = submit.disabled = saved.uncertainSearch;
        panel.dataset.searchState = saved.uncertainSearch ? 'uncertain' : 'unavailable';
        status('unavailable');
        paintNavigation();
        if (!saved.uncertainSearch) lastQuery = '';
      }
    }

    const listen = (node, event, handler) => node.addEventListener(event, handler, { signal: scope });
    for (const [index, button] of tabButtons.entries()) {
      if (retainedHover.has(index)) button.dataset.retainedHover = 'true';
      listen(button, 'click', event => {
        // Flash hides the pressed SimpleButton without resetting its pointer frame.
        if (index !== selectedTab && event.detail > 0) {
          retainedHover.add(index);
          button.dataset.retainedHover = 'true';
        }
        showTab(index);
      });
      listen(button, 'pointerleave', () => {
        if (index !== selectedTab) {
          retainedHover.delete(index);
          delete button.dataset.retainedHover;
        }
      });
    }
    if (closeButton) listen(closeButton, 'click', () => { void close(); });
    if (standalone) {
      listen(rows, 'scroll', loadMoreIfNeeded);
      const resize = new ResizeObserver(loadMoreIfNeeded);
      resize.observe(rows);
      scope.addEventListener('abort', () => resize.disconnect(), { once: true });
      listen(retry, 'click', () => void loadPage({ preserve: true }));
    } else {
      listen(previous, 'click', () => changePage(-1));
      listen(next, 'click', () => changePage(1));
    }
    listen(search, 'submit', event => {
      event.preventDefault();
      void submitSearch();
    });
    listen(shell, 'cancel', event => {
      event.preventDefault();
      void close();
    });
    panel.dataset.searchState = saved.uncertainSearch ? 'uncertain' : 'idle';
    if (!standalone) openDialog(shell);
    trigger?.setAttribute('aria-expanded', 'true');
    onOpen?.();
    if (writeSignal.aborted) return false;
    void loadPage();
    refreshTimer = setInterval(scheduleRefresh, refreshInterval);
    scheduleRefresh();
    session?.subscribeAvatar?.(paintNavigation, { signal: scope });
    session?.subscribeLobbyFriendChanges?.(applyChange, { signal: scope });
    if (!standalone && !await slide(panel, start, 0, manifest.motion.openMs, time => 1 - (1 - time) ** 2, opening.signal)) return false;
    panel.dataset.state = 'open';
    updateWriteControls();
    return true;
  }

  trigger?.setAttribute('aria-haspopup', 'dialog');
  trigger?.setAttribute('aria-expanded', 'false');
  if (listenTrigger) trigger?.addEventListener('click', () => { void open(); }, { signal: lifetime.signal });
  if (signal?.aborted) dispose();
  else signal?.addEventListener('abort', dispose, { once: true });
  return { open, close, isOpen, dispose, refreshActions: () => current?.updateWriteControls() };
}
