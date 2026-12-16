// Friends: the original tab, card, online badge, action and remove art in a responsive grid that shows the
// friends' avatars. Pages, search, writes and their prompts follow source-login/lobby-friend.js and login.js.
import { renderLobbyAvatar } from '/source-login/lobby-avatar.js';
import { encodeFriendInviteCode } from '/source-login/friend-invite-code.js';
import { h, clear, toast } from '../lib/dom.js';
import { playScene, sound } from '../lib/audio.js';
import { alertDialog, confirmDialog } from '../lib/dialog.js';

const FA = '/source-login/lobby-friend-art/';
const TABS = [
  { id: 'friend', label: '好友', type: 1, count: 'friendCount', statuses: [2, 6] },
  { id: 'waiting', label: '等待認證', type: 0, count: 'requestCount', statuses: [0, 1] },
  { id: 'block', label: '封鎖', type: 2, count: 'blockCount', statuses: [3] },
  { id: 'search', label: '搜索', type: null, statuses: [7] },
];
const PROMPTS = {
  apply: name => `要向${name}\n申請成為朋友嗎？`,
  accept: name => `要同意${name}\n成為您的朋友嗎？`,
  remove: (name, status) => status === 3 ? `要解除對${name}的封鎖嗎？` : `要把${name}\n從朋友名單中刪除嗎？`,
  block: name => `確定要封鎖 ${name} 嗎？`,
};
const WARNINGS = {
  60: '無法向此玩家申請好友', 61: '玩家拒絕您的申請', 62: '無法刪除此玩家', 63: '朋友數已到達最大值,無法再申請了(包含等待認證中的)',
  64: '對方好友數已達到最大值無法申請', 65: '無法封鎖此玩家', 66: '已達到最大封鎖人數',
};

async function readJSON(url, signal) {
  const response = await fetch(url, { redirect: 'error', signal });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return response.json();
}

export async function mountFriend(host, { signal, app }) {
  const { session } = app;
  playScene('lobby');
  const manifest = await readJSON(`${FA}index.json`, signal);
  const { wording } = manifest;
  const pageSize = manifest.grid.columns * manifest.grid.rows;
  const state = { tab: 0, pages: [0, 0, 0, 0], totals: null, search: null, query: '', busy: false };
  const profiles = new Map();
  signal.addEventListener('abort', () => session.checkLobbyAchievements?.({ signal: AbortSignal.timeout(10000) }), { once: true });

  const tabs = h('nav.f-tabs');
  const count = h('span.f-count');
  const input = h('input.f-input', { type: 'text', maxlength: String(manifest.search.maxLength), autocomplete: 'off', spellcheck: false,
    placeholder: '虛擬人物名稱', 'aria-label': '虛擬人物名稱' });
  const searchForm = h('form.f-search', { on: { submit: event => { event.preventDefault(); void search(); } } },
    input, h('button.btn.primary', { type: 'submit' }, manifest.search.label));
  const code = Number.isSafeInteger(session.playerId) && session.playerId > 0 ? encodeFriendInviteCode(session.playerId) : null;
  const inviteButton = code ? h('button.btn', { type: 'button', on: { click: () => void showInvite() } }, manifest.invites?.code?.label ?? '邀請Code') : null;
  const grid = h('div.f-grid', { role: 'list' });
  const pageText = h('span.f-page');
  const prev = h('button.btn.ghost.f-pager', { type: 'button', 'aria-label': '上一頁', on: { click: () => turn(-1) } }, '‹');
  const next = h('button.btn.ghost.f-pager', { type: 'button', 'aria-label': '下一頁', on: { click: () => turn(1) } }, '›');
  const root = h('div.friend', null,
    h('header.s-head', null,
      h('button.btn.ghost.s-back', { type: 'button', on: { click: () => { sound('click'); app.go('lobby'); } } }, '‹ 大廳'),
      h('h1.s-title.display', null, 'Friend', h('small', null, '好友')), h('span.spacer'), count),
    h('main.f-main', null, h('div.f-bar', null, tabs, searchForm, inviteButton),
      h('div.f-scroll', null, grid), h('div.f-pagerbar', null, prev, pageText, next)));
  host.append(root);
  signal.addEventListener('abort', () => root.remove(), { once: true });

  const pageCount = () => 1 + Math.floor(((state.tab === 3 ? state.search?.count : state.totals?.[TABS[state.tab].count]) ?? 0) / pageSize);
  function paintBar() {
    clear(tabs);
    for (const [index, tab] of TABS.entries()) {
      const skin = manifest.tabs[index];
      tabs.append(h('button.f-tab', { type: 'button', 'aria-label': tab.label, 'aria-pressed': String(state.tab === index),
        on: { click: () => { if (state.tab === index) return; sound('click'); state.tab = index; if (index === 3) { state.search = null; state.query = ''; session.clearLobbyFriendSearchOrder?.(); } void load(); } } },
      h('img.up', { src: FA + skin.up.file, alt: '' }), h('img.over', { src: FA + skin.over.file, alt: '' })));
    }
    root.dataset.tab = TABS[state.tab].id;
    searchForm.hidden = state.tab !== 3;
    const { totals } = state;
    const limit = session.initialData?.avatar?.friendMax;
    count.textContent = !totals ? '' : state.tab === 2 ? `${wording.blockedPrefix}${totals.blockCount}/10`
      : `${wording.friendPrefix}${totals.friendCount}${Number.isInteger(limit) && limit >= 0 ? `/${limit}` : ''}`;
    const max = pageCount();
    pageText.textContent = `${state.pages[state.tab] + 1}/${max}`;
    prev.disabled = next.disabled = max < 2;
  }

  let request;
  async function load() {
    request?.abort();
    request = new AbortController();
    const readSignal = AbortSignal.any([signal, request.signal]);
    paintBar();
    clear(grid);
    if (state.tab === 3) {
      paintCards(state.search?.rows.slice(state.pages[3] * pageSize, (state.pages[3] + 1) * pageSize) ?? [], readSignal);
      if (!state.search) grid.append(h('p.f-empty', null, `輸入虛擬人物名稱搜索（${wording.minimumPrefix ?? '最少需要'}3個字）。`));
      else if (!grid.querySelector('.f-card')) grid.append(h('p.f-empty', null, '找不到符合的玩家。'));
      return;
    }
    grid.append(h('p.f-empty', null, '讀取中…'));
    const tab = TABS[state.tab];
    const offset = state.pages[state.tab] * pageSize;
    try {
      const result = await session.readLobbyFriendPage(tab.type, offset, { signal: readSignal, friendView: true });
      if (readSignal.aborted) return;
      state.totals = result;
      if (state.pages[state.tab] >= pageCount()) { state.pages[state.tab] = pageCount() - 1; return load(); }
      paintBar();
      clear(grid);
      paintCards(result.rows, readSignal);
    } catch {
      if (!readSignal.aborted) clear(grid).append(h('p.f-empty', null, '暫時無法讀取好友名單。'));
    }
  }
  function turn(delta) {
    const max = pageCount();
    if (max < 2) return;
    sound('click');
    state.pages[state.tab] = (state.pages[state.tab] + delta + max) % max;
    void load();
  }

  function paintCards(rows, readSignal) {
    const { statuses } = TABS[state.tab];
    const visible = rows.slice(0, pageSize).filter(row => row && statuses.includes(row.status) && Number.isSafeInteger(row.avatarId) && row.avatarId > 0);
    if (!visible.length && state.tab !== 3) grid.append(h('p.f-empty', null, '沒有玩家。'));
    for (const row of visible) {
      const canvas = h('canvas.f-avatar', { width: 290, height: 450, 'aria-hidden': 'true' });
      const name = h('b.f-name', null, '…');
      const level = h('span.f-level');
      const actions = h('div.f-actions');
      const card = h('div.f-card', { role: 'listitem', dataset: { status: String(row.status) } },
        row.status === 6 ? h('img.f-online', { src: FA + manifest.card.online.file, alt: '線上' }) : null,
        h('div.f-portrait', null, canvas),
        row.status === 0 ? h('span.f-waiting', null, wording.waiting) : null,
        h('div.f-plate', null, name, level), actions);
      grid.append(card);
      void (async () => {
        try {
          const profile = profiles.get(row.avatarId) ?? await session.readLobbyFriendAvatar(row.avatarId, { signal: readSignal });
          if (readSignal.aborted || profile?.avatarId !== row.avatarId) return;
          profiles.set(row.avatarId, profile);
          name.textContent = profile.name;
          level.textContent = `${wording.levelPrefix}${profile.level}`;
          void renderLobbyAvatar(canvas, profile.equippedPartIds, { signal: readSignal, fadeOnly: true }).catch(() => {});
          const action = row.status === 1 ? 'accept' : row.status === 7 ? 'apply' : null;
          if (action) actions.append(artButton(action === 'accept' ? wording.approve : wording.request, () => void write(action, row, profile.name)));
          const remove = row.status === 7 ? 'block' : 'remove';
          const label = row.status === 7 ? '封鎖' : row.status === 3 ? wording.unblock : wording.delete;
          actions.append(h('button.f-remove', { type: 'button', 'aria-label': label, title: label, on: { click: () => void write(remove, row, profile.name) } },
            h('img', { src: FA + manifest.card.remove.up.file, alt: '' }), h('span', null, label)));
        } catch {
          name.textContent = '—';
        }
      })();
    }
  }
  function artButton(label, run) {
    const img = h('img', { src: FA + manifest.card.action.up.file, alt: '' });
    const button = h('button.f-action', { type: 'button', on: { click: run } }, img, h('span', null, label));
    button.addEventListener('pointerenter', () => { img.src = FA + manifest.card.action.over.file; });
    button.addEventListener('pointerleave', () => { img.src = FA + manifest.card.action.up.file; });
    return button;
  }

  async function write(action, row, name) {
    if (state.busy || session.getLobbyFriendWriteState?.() === 'pending' || !session.changeLobbyFriend) return;
    if (action === 'remove' || action === 'block') sound('click');
    if (!await confirmDialog('確認', PROMPTS[action](name, row.status)) || signal.aborted) return;
    state.busy = true;
    try {
      await session.changeLobbyFriend(action, row, { signal });
      if (state.tab === 3 && state.search) state.search.rows = state.search.rows.filter(entry => !(entry.playerId === row.playerId && entry.avatarId === row.avatarId));
    } catch (error) {
      if (error?.kind === 'friend-write-rejected' && WARNINGS[error.friendCode]) await alertDialog('警告', WARNINGS[error.friendCode]);
    } finally {
      state.busy = false;
    }
    if (!signal.aborted) void load();
  }

  async function search() {
    const query = input.value;
    if (!query || query === state.query) return;
    if (query.length < 3) return void alertDialog('Error', '最少需要3個字');
    sound('click');
    state.query = query;
    input.disabled = true;
    clear(grid).append(h('p.f-empty', null, manifest.search.pending));
    try {
      const result = await session.searchLobbyFriends(query, { signal });
      const total = result.count ?? result.rows.length;
      state.search = { rows: result.rows, count: total || (state.search?.count ?? 0) };
      state.pages[3] = 0;
    } catch (error) {
      state.query = '';
      if (!signal.aborted) toast(error?.kind === 'friend-search-uncertain' ? '無法確認搜索結果。' : '暫時無法搜索。', { kind: 'error' });
    }
    input.disabled = false;
    if (!signal.aborted) void load();
  }

  async function showInvite() {
    sound('click');
    const dialog = h('dialog.s-dialog.glass', null, h('header', null, 'Invite Code'),
      h('form.s-form', { method: 'dialog' },
        h('p.f-invite', null, '你的邀請代碼是', h('b', null, code), '分享代碼來邀請朋友吧'),
        h('footer', null,
          h('button.btn', { type: 'button', on: { click: () => { void navigator.clipboard?.writeText(code).then(() => toast('已複製邀請代碼。'), () => {}); } } }, '複製代碼'),
          h('button.btn.primary', { value: 'close' }, '關閉'))));
    root.append(dialog);
    dialog.showModal();
    await new Promise(resolve => dialog.addEventListener('close', resolve, { once: true }));
    dialog.remove();
  }

  session.subscribeLobbyFriendChanges?.(() => { if (!state.busy && state.tab !== 3) void load(); }, { signal });
  void load();
}
