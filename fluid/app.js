// The full-screen client's controller: one screen at a time, sharing one game session.
import { startLayout } from './lib/layout.js';
import { createStage } from './lib/stage.js';
import { playScene } from './lib/audio.js';
import { alertDialog } from './lib/dialog.js';
import { mountTitle } from './screens/title.js';
import { mountRaidHelp } from './lib/raid-help.js';

startLayout();
const app = document.getElementById('app');
const state = { session: null, screen: null, help: null, raid: null };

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
};

// One scene at a time (lib/stage.js): the scene on stage fades out and is removed whole before the next one loads
// and fades in, as LobbyView and the views opened from it do.
const stage = createStage(app, screens, {
  onChange(name, phase) {
    state.screen = name;
    app.dataset.transition = phase;
    if (phase === 'loading') document.getElementById('boot-status')?.remove();
    updateRaidHelp();
  },
  onError(error) {
    console.error(error);
    void alertDialog('Error', `無法開啟畫面。\n${error?.message ?? ''}`);
  },
});
export function go(name, params) {
  return stage.go(name, params);
}

const RELOAD = { 'double-login': '已從其他地方登入。請重新整理頁面。', locked: '帳號已被鎖定。' };

// RaidHelpView.isUpdate as the classic views set it: on in the Lobby and the screens opened from it, off on the
// Quest map and in every battle, and while a draw or any modal panel (growth, synthesis, purchase, room, Raid panels)
// is open. A plain message box (lib/dialog.js, role alertdialog) is Alerter's popup: the classic client leaves the
// view running under it, so the banner keeps sliding by beneath the box and can be tapped once the box is closed.
const HELP_SCREENS = new Set(['lobby', 'deck', 'match', 'raid', 'shop', 'item', 'darkroom', 'library', 'options', 'tutorial',
  'record', 'friend']);
const HELP_BUSY = '[data-battle="true"], [data-drawing="true"], [data-reveal="true"], [data-help-busy], dialog:modal:not([role="alertdialog"])';
function updateRaidHelp() {
  state.help?.setUpdate(HELP_SCREENS.has(state.screen) && !document.querySelector(HELP_BUSY));
}
new MutationObserver(updateRaidHelp).observe(document.body, { subtree: true, attributes: true,
  attributeFilter: ['data-battle', 'data-drawing', 'data-reveal', 'data-help-busy', 'open'] });

// GlobalChatCtrl.acceptHelp: the Raid screen asks for the vortex itself; any other screen opens the Raid screen
// with the hash (the classic client goes back through the Lobby, whose checkRaid does the same).
function acceptRaidHelp({ hash }) {
  if (!hash || !state.session) return;
  if (state.screen === 'raid' && state.raid) state.raid.acceptHelp(hash);
  else void go('raid', { helpHash: hash });
}

function enterGame(session) {
  state.session = session;
  state.helpController?.abort();
  state.helpController = new AbortController();
  state.help = session.subscribeRaidHelp
    ? mountRaidHelp({ session, signal: state.helpController.signal, onAccept: acceptRaidHelp }) : null;
  updateRaidHelp();
  void session.closed?.then(reason => {
    if (state.session !== session) return;
    state.session = null;
    state.helpController?.abort();
    state.help = null;
    go('title', { notice: RELOAD[reason] ?? '與遊戲服務的連線已中斷。請重新登入。' });
  }, () => {});
  const data = session.initialData;
  if (!data?.avatar || data.registration) go('regist');
  else go('lobby');
}

async function logout() {
  const session = state.session;
  state.session = null;
  state.helpController?.abort();
  state.help = null;
  playScene('title');
  await session?.close?.().catch(() => {});
  go('title');
}

export const api = {
  go,
  logout,
  get session() { return state.session; },
  /** The Raid screen registers its help hook while it is open. */
  setRaidScene(scene) { state.raid = scene; },
  get raidHelp() { return state.help; },
};
globalThis.fluidApp = api;

go('title');
