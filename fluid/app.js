// The full-screen client's controller: one screen at a time, sharing one game session.
import * as sessionModule from '/session.js';
import { startLayout } from './lib/layout.js';
import { playScene } from './lib/audio.js';
import { alertDialog } from './lib/dialog.js';
import { mountTitle } from './screens/title.js';

startLayout();
const app = document.getElementById('app');
const state = { session: null, screen: null, controller: null };

const screens = {
  title: (host, signal, params) => mountTitle(host, { signal, notice: params?.notice, onSession: enterGame }),
  lobby: async (host, signal, params) => (await import('./screens/lobby.js')).mountLobby(host, { signal, app: api, ...params }),
  regist: async (host, signal) => (await import('./screens/regist.js')).mountRegist(host, { signal, app: api }),
  deck: async (host, signal, params) => (await import('./screens/deck.js')).mountDeck(host, { signal, app: api, ...params }),
  quest: async (host, signal, params) => (await import('./screens/quest.js')).mountQuest(host, { signal, app: api, ...params }),
  match: async (host, signal, params) => (await import('./screens/match.js')).mountMatch(host, { signal, app: api, ...params }),
  shop: async (host, signal, params) => (await import('./screens/shop.js')).mountShop(host, { signal, app: api, ...params }),
  item: async (host, signal, params) => (await import('./screens/items.js')).mountItems(host, { signal, app: api, ...params }),
  darkroom: async (host, signal, params) => (await import('./screens/darkroom.js')).mountDarkroom(host, { signal, app: api, ...params }),
  library: async (host, signal, params) => (await import('./screens/library.js')).mountLibrary(host, { signal, app: api, ...params }),
  options: async (host, signal, params) => (await import('./screens/options.js')).mountOptions(host, { signal, app: api, ...params }),
  tutorial: async (host, signal, params) => (await import('./screens/tutorial.js')).mountTutorial(host, { signal, app: api, ...params }),
  record: async (host, signal, params) => (await import('./screens/record.js')).mountRecord(host, { signal, app: api, ...params }),
  friend: async (host, signal, params) => (await import('./screens/friend.js')).mountFriend(host, { signal, app: api, ...params }),
  raid: async (host, signal, params) => (await import('./screens/raid.js')).mountRaid(host, { signal, app: api, ...params }),
  classic: async (host, signal, params) => (await import('./screens/classic.js')).mountClassic(host, { signal, app: api, ...params }),
};

export function go(name, params) {
  state.controller?.abort();
  const controller = new AbortController();
  state.controller = controller;
  state.screen = name;
  app.dataset.screen = name;
  document.getElementById('boot-status')?.remove();
  return Promise.resolve(screens[name](app, controller.signal, params)).catch(error => {
    console.error(error);
    if (!controller.signal.aborted) void alertDialog('Error', `無法開啟畫面。\n${error?.message ?? ''}`);
  });
}

const RELOAD = { 'double-login': '已從其他地方登入。請重新整理頁面。', locked: '帳號已被鎖定。' };

function enterGame(session) {
  state.session = session;
  void session.closed?.then(reason => {
    if (state.session !== session) return;
    state.session = null;
    go('title', { notice: RELOAD[reason] ?? '與遊戲服務的連線已中斷。請重新登入。' });
  }, () => {});
  const data = session.initialData;
  if (!data?.avatar || data.registration) go('regist');
  else go('lobby');
}

async function logout() {
  const session = state.session;
  state.session = null;
  playScene('title');
  await session?.close?.().catch(() => {});
  go('title');
}

export const api = {
  go,
  logout,
  get session() { return state.session; },
};
globalThis.fluidApp = api;
// The classic frame imports this page's session module through classic/session-shim.js (one realm owns the session).
globalThis.fluidSessionModule = sessionModule;

go('title');
