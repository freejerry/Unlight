import { registerAccount, resumeWebSession, SessionError, startSession } from '/session.js';
import { connectTitleLogin, setLoginVerification } from './login-entry.js';
import { fadeTitleMusic, playBackClick, playLobbyClick, playQuestBattleEffect, playTitleAlert, selectQuestDuelMusic } from './bgm.js';
import { mountAvatarLayer } from './avatar-layer.js';
import { clearCaches } from './cache-clear.js';
import { enrolDevice, requestResumeTicket, revokeDevice } from './device-session.js';
import { LANGUAGES, saveLanguage } from './language.js';
import { mountLobby, playLobbyExit } from './lobby.js';
import { mountLobbyDarkroom } from './lobby-darkroom.js';
import { mountLobbyDeck } from './lobby-deck.js';
import { mountLobbyDirectory } from './lobby-directory.js';
import { mountLobbyFriend } from './lobby-friend.js';
import { mountLobbyRecord } from './lobby-record.js';
import { loadItemInventoryData } from './item-inventory-data.js';
import { mountLobbyLibrary } from './lobby-library.js';
import { mountLobbyMainItem } from './lobby-main-item.js';
import { mountLobbyShop } from './lobby-shop.js';
import { mountTutorial } from './lobby-tutorial.js';
import { mountMatch } from './match.js';
import { prepareMatchOpening } from './match-duel.js';
import { mountOnboarding } from './onboarding.js';
import { mountOptions } from './options.js';
import { mountRaid } from './raid.js';
import { mountRaidHelp } from './raid-help.js';
import { prepareRaidOpening } from './raid-duel.js';
import { mountQuestMap } from './quest-map.js';
import { startLoginTransition } from './stage.js';
import { createLoadProgress, loadGameStyles, preloadGroup, useFreshPreloads, withinTime } from './asset-preload.js';
import { clientRelease, continuingLoginUpdate, needsFreshAssets, readLatestRelease, rememberLoadedRelease, updateLocation } from './app-update.js';
import { beginBattleLoading, showLoadingRose } from './loading-screen.js';
import { BASE_FPS, BATTLE_FPS, setStageRate } from './stage-clock.js';
import { startAnnounce } from './announce.js';
import { listenNewsChange } from './news-feed.js';
import { DISCONNECT_TIME, DUEL_NO_OP_ALERT_TIME, DUEL_NO_OP_CLOSE_TIME, idleLongerThan, noteOperation } from '/operation-clock.js';
import { ERROR_STRINGS } from './error-strings.js';
import { focusForKeyboard, openDialog } from './input-focus.js';
import { recordDiagnosticScreen, recordQuestDiagnostic, reportQuestDiagnostic } from './diagnostics.js';
import { matchesQuest, navigateFromGame, takeInterruptedQuest, trackQuest } from './quest-recovery.js';

const stage = document.querySelector('#stage');
// The first TitleView.show builds a LobbyView: its NoticePanel first touches News, which reads news.xml, and its
// constructor runs Announce.init.
listenNewsChange();
startAnnounce(stage);
const postLogin = document.querySelector('#post-login');
const loginEntry = document.querySelector('#login-entry');
const connectionStatus = document.querySelector('#connection-status');
const connectionDialog = document.querySelector('#connection-dialog');
const connectionMessage = document.querySelector('#connection-message');
const connectionRetry = document.querySelector('#connection-retry');
const connectionExit = document.querySelector('#connection-exit');
const loginDialog = document.querySelector('#login-dialog');
const form = document.querySelector('#login');
const fields = document.querySelector('#login-fields');
const retryDevice = document.querySelector('#login-retry-device');
const title = document.querySelector('#login-title');
const submit = document.querySelector('#login-submit');
const accountMode = document.querySelector('#account-mode');
const username = document.querySelector('#username');
const password = document.querySelector('#password');
const confirmation = document.querySelector('#confirm-password');
const email = document.querySelector('#email');
const status = document.querySelector('#login-status');
const serverNotice = document.querySelector('#login-server-notice');
const titleServerState = fetch('/public/config.xml', { cache: 'no-store', signal: AbortSignal.timeout(3500) })
  .then(async response => {
    if (!response.ok) return '1';
    const root = new DOMParser().parseFromString(await response.text(), 'application/xml').documentElement;
    const state = root.querySelector(':scope > host > state')?.textContent.trim();
    return root.tagName === 'XML' && root.querySelector(':scope > version')?.textContent === 'multi_servers_111003'
      && (state === '0' || state === '2') ? state : '1';
  }).catch(() => '1');
const loginAlert = document.querySelector('#login-alert');
const loginAlertTitle = document.querySelector('#login-alert-title');
const loginAlertMessage = document.querySelector('#login-alert-message');
const loginAlertOK = document.querySelector('#login-alert-ok');
const friendConfirm = document.querySelector('#lobby-friend-confirm');
const friendConfirmForm = friendConfirm.querySelector('form');
const friendConfirmMessage = document.querySelector('#lobby-friend-confirm-message');
const friendConfirmTitle = document.querySelector('#lobby-friend-confirm-title');

// A slow or failing file never holds the rose for good; the Lobby then loads the rest as it shows.
const LOBBY_PRELOAD_LIMIT_MS = 30_000;
const SCENE_PRELOAD_LIMIT_MS = 20_000;

const failureMessages = {
  credentials: '認證失敗',
  network: '無法連線至遊戲服務。請稍後再試。',
  timeout: '遊戲服務未及時回覆。請再試一次。',
  protocol: '無法驗證遊戲服務的回覆。請再試一次。',
  cancelled: '登入已取消。',
  expired: '工作階段已逾時。請重新登入。',
  // AuthServer.scErrorNo(8) (ERROR_LOCK_ACOUNT, players.penalty has PN_LOCK): Const.ERROR_STR[8] under "Error".
  locked: ERROR_STRINGS[8],
};

const registrationFailures = {
  ...failureMessages,
  cancelled: '建立帳號已取消。',
  'account-register-invalid': '請確認帳號和密碼的格式。',
  'account-name-taken': '此帳號名稱已有人使用。',
  'account-register-rejected': '遊戲服務未接受這次建立帳號。',
  'account-register-uncertain': '尚未確認帳號是否已建立。請先嘗試登入。',
};
const registrationRejectionDetails = [
  '「名字無效」',
  '「郵件地址無效」',
  '無法與伺服器連線。請按下更新鈕,重新登錄。',
];

const friendPrompts = {
  apply: name => `要向${name}\n申請成為朋友嗎？`,
  accept: name => `要同意${name}\n成為您的朋友嗎？`,
  remove: (name, status) => status === 3 ? `要解除對${name}的封鎖嗎？` : `要把${name}\n從朋友名單中刪除嗎？`,
  block: name => `確定要封鎖 ${name} 嗎？`,
};

// BaseCtrl.errorAlert uses the Traditional Chinese Const.ERROR_STR values directly.
const friendWarnings = {
  60: '無法向此玩家申請好友',
  61: '玩家拒絕您的申請',
  62: '無法刪除此玩家',
  63: '朋友數已到達最大值,無法再申請了(包含等待認證中的)',
  64: '對方好友數已達到最大值無法申請',
  65: '無法封鎖此玩家',
  66: '已達到最大封鎖人數',
};

const deckSlotWarnings = {
  11: '牌組裡沒有合適顏色的空格',
  12: '這個人物無法裝備此卡片',
  13: '以超過此卡在牌組中所能放的數量',
  14: '已裝備',
  15: '牌組裡沒有角色卡',
};

let currentAttempt = null;
let alertReturnFocus = null;
let activeSession = null;
let recoverySession = null;
let allowDeviceRestore = true;
let retryWhenOnline = false;
let cleanupScreen;
let optionExit;
let itemRoute;
let lobbyRoute;
let questRoute;
let raidHelp;
let raidHelpHash = '';
let deferredRelease;
let refreshedAssets = false;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const LOGIN_VERIFICATION_MIN_MS = 280;
const lobbyFadeMs = 800 / 1.7;
const lobbyScenes = {
  friend: {
    mount: (host, options) => mountLobbyDirectory(host, {
      ...options, onSearchInvalid: focus => options.onFriendSearchInvalid?.(focus, options.signal),
      onConfirm: options.onFriendConfirm, onError: options.onFriendError,
    }, { kind: 'friend', title: '好友名單', mount: mountLobbyFriend }),
    enterMs: lobbyFadeMs, leaveMs: lobbyFadeMs, name: '好友名單',
  },
  record: {
    mount: (host, options) => mountLobbyDirectory(host, options, { kind: 'record', title: '成就', mount: mountLobbyRecord }),
    enterMs: lobbyFadeMs, leaveMs: lobbyFadeMs, name: '成就',
  },
  darkroom: { mount: mountLobbyDarkroom, enterMs: 0, leaveMs: lobbyFadeMs + 500 / 1.7, name: '暗房', soundscape: 'darkroom' },
  deck: { mount: mountLobbyDeck, enterMs: lobbyFadeMs, leaveMs: lobbyFadeMs, name: '牌組' },
  library: { mount: mountLobbyLibrary, enterMs: 0, leaveMs: lobbyFadeMs * 2, name: '圖書館' },
  shop: { mount: mountLobbyShop, enterMs: 200 / 1.7, leaveMs: lobbyFadeMs, name: '商店' },
  match: { mount: mountMatch, enterMs: lobbyFadeMs, leaveMs: lobbyFadeMs, name: '對戰', soundscape: 'match' },
  // RaidView plays the Match BGM (RaidCtrl.playMatchBGM) and fades both containers out over 0.8 s / SPEED.
  raid: { mount: mountRaid, enterMs: lobbyFadeMs, leaveMs: lobbyFadeMs, name: '襲擊', soundscape: 'match' },
  tutorial: { mount: mountTutorial, enterMs: 0, fadeOutMs: 1000 / 1.7, leaveMs: 1500 / 1.7,
    name: '遊戲教學', soundscape: 'tutorial' },
};
const sineOut = CSS.supports('animation-timing-function', 'linear(0, .7071, 1)')
  ? 'linear(0, .1951, .3827, .5556, .7071, .8315, .9239, .9808, 1)'
  : 'cubic-bezier(.39, .575, .565, 1)';

function showStatus(state, message = '', kind) {
  const authenticating = state === 'working' && form.dataset.mode === 'login';
  status.dataset.state = state;
  status.textContent = message;
  status.classList.toggle('sr-only', authenticating);
  status.ariaLabel = authenticating ? '正在登入' : null;
  if (kind) status.dataset.errorKind = kind;
  else delete status.dataset.errorKind;
}

function openAlert(kind, heading, message, field = null) {
  loginAlert.dataset.kind = kind;
  loginAlertTitle.textContent = heading;
  loginAlertTitle.lang = heading === 'Error' ? 'en' : 'zh-Hant-TW';
  loginAlertMessage.textContent = message;
  alertReturnFocus = field;
  openDialog(loginAlert);
  playTitleAlert();
}

// Main.as counts every click on the client as an operation.
document.addEventListener('click', noteOperation, true);

// Host#_DISSCONET_NO_OPERATION and GameServer#_DISSCONET_NO_OP_ALERT, CONFIG::LOCALE_TCN.
const NO_OPERATION_CLOSED = '因長時間無操作的關係與伺服器的連線中斷。';
const NO_OPERATION_WARNING = '暫時無法確認您的操作。\n若持續這樣的狀態，對戰將會被中斷。';

/** GameServer#checkMouseOperation: warn after five idle minutes, leave the Duel after eight. */
function checkDuelOperation(session) {
  if (idleLongerThan(DUEL_NO_OP_CLOSE_TIME)) {
    showSessionEnded(session, NO_OPERATION_CLOSED);
    void session.leaveMatchChannel?.().catch(() => {});
  } else if (idleLongerThan(DUEL_NO_OP_ALERT_TIME) && !loginAlert.open) {
    openAlert('no-operation-warning', '警告', NO_OPERATION_WARNING);
  }
}

// CONFIG::LOCALE_TCN: AuthServer._TRANS_DOUBLE and TitleCtrl._TRANS_MSG_CUTOUT.
const CONNECTION_ALERTS = {
  'double-login': '此帳號已在另一個裝置或視窗登入，這次連線已中斷。',
  disconnected: '與伺服器的連線已中斷，請重新登入。',
};

function showError(kind, message, field, alertKind = 'error') {
  showStatus('error', '', kind);
  openAlert(alertKind, 'Error', message, field);
}

function showScopedAlert(kind, heading, message, field, signal) {
  if (signal.aborted || loginAlert.open || friendConfirm.open) return Promise.resolve(false);
  openAlert(kind, heading, message, field);
  return new Promise(resolve => {
    const listeners = new AbortController();
    function finish(acknowledged) {
      listeners.abort();
      resolve(acknowledged);
    }
    loginAlert.addEventListener('close', () => {
      if (!loginAlert.open) finish(true);
    }, { signal: listeners.signal });
    signal.addEventListener('abort', () => {
      finish(false);
      if (loginAlert.open && loginAlert.dataset.kind === kind) {
        alertReturnFocus = null;
        loginAlert.close();
      }
    }, { once: true, signal: listeners.signal });
  });
}

function showFriendSearchError(field, signal) {
  showScopedAlert('lobby-friend-search-error', 'Error', '最少需要3個字', field, signal);
}

function showFriendWarning(code, { focus, signal }) {
  if (Number.isInteger(code) && Object.hasOwn(friendWarnings, code)) {
    showScopedAlert('lobby-friend-warning', '警告', friendWarnings[code], focus, signal);
  }
}

function confirmLobbyFriend(action, { name, status, focus, signal }) {
  if (signal.aborted || loginAlert.open || friendConfirm.open || !Object.hasOwn(friendPrompts, action) ||
      typeof name !== 'string' || !name) return Promise.resolve(false);
  return askConfirmPanel(action, '確認', friendPrompts[action](name, status), { focus, signal });
}

/** ConfirmPanel.show(title, text, …): the shared 250×150 YES/NO plate. */
function askConfirmPanel(action, heading, message, { focus, signal, localizedActions = false, choices } = {}) {
  if (signal.aborted || loginAlert.open || friendConfirm.open) return Promise.resolve(choices ? null : false);
  friendConfirm.dataset.action = action;
  friendConfirmTitle.textContent = heading;
  friendConfirmMessage.textContent = message;
  friendConfirmForm.lang = choices || localizedActions ? document.documentElement.lang : 'en';
  friendConfirmForm.querySelector('[value="yes"]').textContent = choices?.[0] ?? (localizedActions ? '確認' : 'YES');
  friendConfirmForm.querySelector('[value="no"]').textContent = choices?.[1] ?? (localizedActions ? '取消' : 'NO');
  openDialog(friendConfirm);
  return new Promise(resolve => {
    const listeners = new AbortController();
    function finish(answer, clicked) {
      listeners.abort();
      friendConfirm.close();
      delete friendConfirm.dataset.action;
      friendConfirmMessage.textContent = '';
      if (clicked) playBackClick();
      if (!signal.aborted && focus?.isConnected) focusForKeyboard(focus);
      resolve(choices ? (signal.aborted || !clicked ? null : answer) : answer && !signal.aborted);
    }
    friendConfirmForm.addEventListener('submit', event => {
      event.preventDefault();
      finish(event.submitter?.value === 'yes', true);
    }, { signal: listeners.signal });
    friendConfirm.addEventListener('cancel', event => {
      event.preventDefault();
      finish(false, !choices);
    }, { signal: listeners.signal });
    friendConfirm.addEventListener('close', () => {
      if (!friendConfirm.open) finish(false, false);
    }, { signal: listeners.signal });
    signal.addEventListener('abort', () => finish(false, false), { once: true, signal: listeners.signal });
  });
}

function confirmLobbyReward({ name }, signal) {
  return showScopedAlert('lobby-selectable-reward', '情報', `獲得了${name}。`, null, signal);
}

function confirmRegistration(signal) {
  if (signal.aborted) return Promise.resolve(false);
  showStatus('success');
  openAlert('registration-success', '登錄完畢', '登錄成功');
  return new Promise(resolve => {
    const listeners = new AbortController();
    function finish(confirmed) {
      listeners.abort();
      resolve(confirmed);
    }
    function acknowledge(event) {
      event.preventDefault();
      finish(true);
      loginAlert.close();
    }
    loginAlertOK.addEventListener('click', acknowledge, { signal: listeners.signal });
    // An OK-only Flex Alert calls the original completion handler on Escape too.
    loginAlert.addEventListener('cancel', acknowledge, { signal: listeners.signal });
    loginAlert.addEventListener('close', () => finish(false), { signal: listeners.signal });
    signal.addEventListener('abort', () => finish(false), { signal: listeners.signal });
  });
}

function showInputError(registering) {
  if (!username.validity.valid) {
    if (username.validity.valueMissing) showError('name-required', '請輸入名字。', username);
    else showError('name-invalid', '請確認帳號格式。', username);
    return true;
  }
  if (!password.validity.valid) {
    const kind = password.validity.valueMissing ? 'password-required' : 'password-invalid';
    const message = registering ? '請確認密碼欄位。' : failureMessages.credentials;
    showError(kind, message, password);
    return true;
  }
  if (registering && !email.validity.valid) {
    if (email.validity.valueMissing) showError('email-required', '請輸入 Email。', email);
    else showError('email-invalid', '請確認 Email 格式。', email);
    return true;
  }
  if (registering && confirmation.value !== password.value) {
    showError('password-mismatch', '兩次輸入的密碼不一致。', confirmation);
    return true;
  }
  return false;
}

function clearPasswords() {
  password.value = '';
  confirmation.value = '';
}

// LoginPanel.stateChange only swaps which rows are on the panel: the four inputs keep their text.
function setMode(mode) {
  const registering = mode === 'register';
  form.dataset.mode = mode;
  title.textContent = registering ? 'Register' : 'Login';
  submit.textContent = title.textContent;
  accountMode.textContent = registering ? 'Login Form' : 'Create New Account';
  password.autocomplete = registering ? 'new-password' : 'current-password';
  for (const field of [email, confirmation]) {
    field.closest('label').hidden = !registering;
    field.disabled = !registering;
    field.required = registering;
  }
}

function applyConnectedTitleState(state) {
  if (state === '0') {
    form.dataset.serverState = state;
    title.textContent = '維護';
    title.lang = 'zh-Hant';
    serverNotice.hidden = false;
  } else if (state === '2') {
    form.dataset.serverState = state;
    setMode('register');
  }
}

function resetConnectedTitleState() {
  if (!form.dataset.serverState) return;
  delete form.dataset.serverState;
  serverNotice.hidden = true;
  title.lang = 'en';
  setMode('login');
}

function closeSession(attempt) {
  if (!attempt.session) return Promise.resolve();
  attempt.closing ??= Promise.resolve().then(() => attempt.session.close());
  return attempt.closing;
}

function changeSoundscape(soundscape) {
  stage.dataset.soundscape = soundscape;
  stage.dispatchEvent(new Event('game-screen-change'));
}

// RaidHelpView.isUpdate as the views set it: on in the Lobby and the views opened from it, off in a duel.
const raidHelpScreens = new Set(['lobby', 'options', 'main-item', 'quest-map', 'darkroom', 'deck', 'library', 'shop',
  'match', 'raid']);

function updateRaidHelp() {
  const route = lobbyRoute;
  // QuestView: a shown quest map switches the view off, and a quest started in this visit keeps it off.
  if (questRoute && postLogin.querySelector('[data-adventure-state]')) questRoute.helpStop = true;
  // DeckEditView's requirements and combine views, BuySendPanel and LotView's draw switch it off while they show;
  // MatchView.setMouseEnabled does while it connects or shows the create and watch panels.
  const busy = postLogin.querySelector(raidHelpBusy)
    || (stage.dataset.screen === 'match' && !raidHelpMatchPhases.has(postLogin.querySelector('#lobby-match')?.dataset.phase));
  const allowsRaidHelp = raidHelpScreens.has(stage.dataset.screen)
    || (stage.dataset.screen === 'tutorial' && route?.name === 'tutorial');
  raidHelp?.setUpdate(allowsRaidHelp && route?.helpUpdate !== false && !questRoute?.helpStop
    && !busy);
}

const raidHelpBusy = '[data-growth-open], [data-combine-open], [data-purchase-state="confirming"], '
  + '[data-draw-state="awaiting-result"], [data-draw-state="revealing"]';
const raidHelpMatchPhases = new Set(['channels', 'rooms', 'hosting', 'cancelling', 'quick-wait', 'joining', 'guest-wait', 'watching',
  'watch-cancelling', 'error']);
new MutationObserver(updateRaidHelp).observe(postLogin, { subtree: true, attributes: true, attributeFilter: [
  'data-adventure-state', 'data-growth-open', 'data-combine-open', 'data-purchase-state', 'data-draw-state', 'data-phase'] });

// GlobalChatCtrl.acceptHelp: RaidView asks for the vortex itself; every other view goes back to the Lobby, whose
// checkRaid then enters the Raid view with the hash.
function acceptRaidHelp(session, { hash }) {
  if (activeSession !== session) return;
  const route = lobbyRoute;
  if (route?.name === 'raid') {
    if (!route.leaving) route.scene?.acceptHelp(hash);
    return;
  }
  raidHelpHash = hash;
  if (route) void route.back?.();
  else if (itemRoute) void switchMainItem(session, false);
  else if (questRoute) void leaveQuest(questRoute);
  else if (stage.dataset.screen === 'options') void switchOptions(session, false);
  else if (stage.dataset.screen === 'lobby') void openLobbyScene(session, 'raid');
}

function setScreen(screen, soundscape) {
  postLogin.hidden = screen === 'title';
  postLogin.dataset.screen = screen;
  stage.dataset.screen = screen;
  recordDiagnosticScreen(screen);
  if (screen !== 'title' && loginDialog.open) loginDialog.close();
  updateRaidHelp();
  changeSoundscape(soundscape);
}

function changeScreen(screen, soundscape = screen) {
  optionExit?.cancel();
  optionExit = undefined;
  delete stage.dataset.optionTransition;
  delete stage.dataset.itemTransition;
  delete stage.dataset.lobbyTransition;
  delete stage.dataset.questTransition;
  cleanupScreen?.();
  cleanupScreen = undefined;
  postLogin.replaceChildren();
  setScreen(screen, soundscape);
}

function retireSession(session) {
  if (activeSession !== session) return false;
  activeSession = null;
  raidHelpHash = '';
  itemRoute?.controller.abort();
  itemRoute?.animation?.cancel();
  itemRoute = undefined;
  lobbyRoute?.controller.abort();
  lobbyRoute?.animation?.cancel();
  lobbyRoute = undefined;
  questRoute?.controller.abort();
  questRoute?.animation?.cancel();
  questRoute = undefined;
  currentAttempt?.transition?.cancel();
  currentAttempt?.restoreTitleMusic?.();
  return true;
}

function returnToTitle(session, reason, focus = true) {
  if (!retireSession(session)) return;
  reportQuestDiagnostic('quest-title', reason);
  changeScreen('title');
  setStageRate(BASE_FPS);
  // TitleView.show builds a new LobbyView, with one more NoticePanel listening for news changes and one more Announce.
  listenNewsChange();
  startAnnounce(stage);
  resetConnectedTitleState();
  showStatus('idle');
  if (focus) focusForKeyboard(loginDialog.open ? username : loginEntry);
}

function showLobby(session, returnFocus) {
  if (activeSession !== session || !session.initialData?.avatar) return;
  // Leaving QuestView, GameView or RaidView: their finalize sets the stage back to 24 fps.
  setStageRate(BASE_FPS);
  changeScreen('lobby');
  const fadeIn = Boolean(returnFocus) && !reducedMotion.matches;
  const disposeLobby = mountLobby(postLogin, {
    session,
    fadeIn,
    returnFocus,
    onOptions: () => switchOptions(session, true),
    onMainItem: action => switchMainItem(session, true, action),
    onShop: () => openLobbyScene(session, 'shop'),
    onDarkroom: () => openLobbyScene(session, 'darkroom'),
    onDeck: action => openLobbyScene(session, 'deck', action),
    onLibrary: () => openLobbyScene(session, 'library'),
    onTutorial: () => openLobbyScene(session, 'tutorial'),
    onMatch: action => openLobbyScene(session, 'match', action),
    onRaid: action => openLobbyScene(session, 'raid', action),
    onQuest: action => openQuest(session, action),
    onSelectableClaimed: confirmLobbyReward,
    onSelectableError(message, signal) {
      return showScopedAlert('lobby-selectable-reward-error', '警告', message, null, signal);
    },
    onFriend: () => openLobbyScene(session, 'friend'),
    onRecord: () => openLobbyScene(session, 'record'),
    onSerialResult(heading, message, { focus, signal }) {
      return showScopedAlert('lobby-serial-result', heading, message, focus, signal);
    },
  });
  const updates = new AbortController();
  cleanupScreen = () => {
    updates.abort();
    disposeLobby();
  };
  watchLobbyUpdates(session, updates.signal);
  // LobbyView.checkRaid: an accepted call for help sends the Lobby on to the Raid view.
  if (raidHelpHash) void openLobbyScene(session, 'raid');
}

async function exitOptions(session, action, language) {
  if (activeSession !== session || stage.dataset.screen !== 'options') return;
  if (action === 'logout') {
    allowDeviceRestore = false;
    retryWhenOnline = false;
    returnToTitle(session, 'logout');
    const results = await Promise.allSettled([session.close(), revokeDevice()]);
    if (results[1].status === 'rejected') {
      showConnectionStatus('已離開遊戲。連線恢復後會完成登出。');
    }
    return;
  }

  // The title bootstraps its language and artwork again after this navigation.
  const target = new URL(location.href);
  if (action === 'language') {
    if (!LANGUAGES.includes(language)) return;
    if (saveLanguage(language)) target.searchParams.delete('lang');
    else target.searchParams.set('lang', language);
  }
  activeSession = null;
  changeSoundscape('silent');
  try {
    await session.close().catch(() => {});
    if (action === 'cache') await clearCaches();
  } finally {
    navigateFromGame('options-navigation', target);
  }
}

async function switchOptions(session, opening) {
  const current = opening ? 'lobby' : 'options';
  const view = postLogin.firstElementChild;
  if (!view || activeSession !== session || stage.dataset.screen !== current || optionExit || itemRoute || lobbyRoute || questRoute) return;
  if (opening) session.refreshLobbyAvatar?.();

  if (!reducedMotion.matches) {
    view.inert = true;
    stage.dataset.optionTransition = opening ? 'to-options' : 'to-lobby';
    const duration = opening ? lobbyFadeMs : 1000;
    // OptionView.hide2 removes the avatar after the scene has faded to black.
    const total = duration + (opening ? 0 : 500 / 1.7);
    const frames = [{ opacity: 1, easing: sineOut }, { opacity: 0, offset: duration / total }];
    if (!opening) frames.push({ opacity: 0 });
    const animation = opening ? playLobbyExit(view) : view.animate(frames, { duration: total, fill: 'forwards' });
    optionExit = animation;
    await animation.finished.catch(() => {});
    if (optionExit !== animation || activeSession !== session) return;
  }

  if (opening) {
    changeScreen('options', 'lobby');
    cleanupScreen = mountOptions(postLogin, {
      session,
      onBack: () => switchOptions(session, false),
      confirmExit: (action, heading, message, options) =>
        askConfirmPanel(`options-${action}`, heading, message, { ...options, localizedActions: true }),
      onExit: (action, language) => exitOptions(session, action, language),
    });
  } else {
    showLobby(session, '#lobby-option-open');
  }
}

async function switchMainItem(session, opening, { fromBlack = false } = {}) {
  const current = opening ? 'lobby' : 'main-item';
  const view = postLogin.firstElementChild;
  if (!view || activeSession !== session || stage.dataset.screen !== current || optionExit || lobbyRoute || questRoute) return;
  if (opening ? Boolean(itemRoute) : !itemRoute || itemRoute.leaving) return;

  if (opening) {
    itemRoute = { controller: new AbortController() };
    if (!fromBlack) playLobbyClick();
    session.checkLobbyItemEntry({ signal: itemRoute.controller.signal });
  } else {
    itemRoute.leaving = true;
  }
  const route = itemRoute;
  const { signal } = route.controller;
  view.inert = true;
  stage.dataset.itemTransition = opening ? 'to-item' : 'from-item';
  if (!fromBlack && !reducedMotion.matches) {
    const duration = lobbyFadeMs + (opening ? 0 : 500 / 1.7);
    const frames = [{ opacity: 1, easing: sineOut }, { opacity: 0, offset: lobbyFadeMs / duration }];
    // The ItemView exits through the AvatarView hide thread while the container is already black.
    if (!opening) frames.push({ opacity: 0 });
    route.animation = opening ? playLobbyExit(view) : view.animate(frames, { duration, fill: 'forwards' });
    await route.animation.finished.catch(() => {});
    if (itemRoute !== route || signal.aborted) return;
  }
  if (!opening) {
    itemRoute = undefined;
    route.controller.abort();
    showLobby(session, '#lobby-main-item-open');
    return;
  }

  changeScreen('main-item', 'lobby');
  stage.dataset.itemTransition = 'joining';
  const scene = mountLobbyMainItem(postLogin, {
    session,
    signal,
    onBack: () => switchMainItem(session, false),
    onItemUsed({ name }, focus) {
      showScopedAlert('lobby-main-item-used', '訊息', `使用了${name}`, focus, signal);
    },
    onPartAlert(heading, message, focus) {
      showScopedAlert('lobby-main-item-part-full', heading, message, focus, signal);
    },
    confirmPart: (heading, message, { focus, signal: viewSignal }) =>
      askConfirmPanel('main-item-part', heading, message, { focus, signal: AbortSignal.any([signal, viewSignal]) }),
  });
  cleanupScreen = scene.dispose;
  const itemView = postLogin.firstElementChild;
  itemView.inert = true;
  if (!fromBlack && !reducedMotion.matches) {
    // ItemView joins the avatar and the title animations before attaching its container to the stage.
    const joinMs = (0.2 + 1.5 + 0.8) * 1000 / 1.7;
    route.animation = itemView.animate([{ opacity: 0 }, { opacity: 0 }], { duration: joinMs, fill: 'both' });
  }
  await Promise.allSettled([scene.ready, route.animation?.finished]);
  if (itemRoute !== route || signal.aborted) return;
  route.animation?.cancel();
  route.animation = undefined;
  itemView.inert = false;
  delete stage.dataset.itemTransition;
  itemView.querySelector('h1[tabindex="-1"]')?.focus({ preventScroll: true });
}

async function animateLobbyScene(route, view, frames, duration) {
  if (reducedMotion.matches || !duration) return;
  route.animation = view.animate(frames, { duration, easing: sineOut, fill: 'both' });
  await route.animation.finished.catch(() => {});
}

async function openLobbyScene(session, name, { fromBlack = false } = {}) {
  const lobby = postLogin.firstElementChild;
  if (!lobby || activeSession !== session || stage.dataset.screen !== 'lobby' || optionExit || itemRoute || lobbyRoute || questRoute) return;
  const config = lobbyScenes[name];
  const route = { controller: new AbortController(), leaving: false, name };
  const { signal } = route.controller;
  const returnFocus = `#lobby-${name}-open`;
  const helpHash = name === 'raid' ? raidHelpHash : '';
  raidHelpHash = '';
  // LobbyView.raid builds a RaidView, whose NoticePanel also waits for the next news change.
  if (name === 'raid') listenNewsChange();
  lobbyRoute = route;
  lobby.inert = true;
  stage.dataset.lobbyTransition = 'out';
  if (name === 'tutorial') session.refreshLobbyAvatar();
  if (!fromBlack) playLobbyClick();
  if (name === 'deck' || name === 'match' || name === 'raid') session.refreshLobbyAvatar();
  else if (!['tutorial', 'friend', 'record'].includes(name)) session.checkLobbyItemEntry({ signal });
  // LobbyView stops the lobby audio before mounting a scene with its own BGM.
  if (config.soundscape) changeSoundscape('silent');
  if (!fromBlack && !reducedMotion.matches) {
    route.animation = playLobbyExit(lobby);
    await route.animation.finished;
  }
  if (signal.aborted) return;

  function restoreLobby() {
    if (signal.aborted) return;
    lobbyRoute = undefined;
    route.controller.abort();
    route.animation?.cancel();
    showLobby(session, returnFocus);
  }

  async function onBack() {
    const view = postLogin.firstElementChild;
    if (!view || route.leaving || signal.aborted) return;
    route.leaving = true;
    view.inert = true;
    playBackClick();
    if (name === 'match' || name === 'raid') changeSoundscape('silent');
    stage.dataset.lobbyTransition = 'out';
    const fadeOutMs = config.fadeOutMs ?? lobbyFadeMs;
    const frames = [{ opacity: 1 }, { opacity: 0, offset: fadeOutMs / config.leaveMs }];
    // LotView and LibraryView join their remaining hide threads after fading to black.
    if (config.leaveMs > fadeOutMs) frames.push({ opacity: 0 });
    await animateLobbyScene(route, view, frames, config.leaveMs);
    restoreLobby();
  }

  route.back = onBack;
  changeScreen(name, config.soundscape ?? 'lobby');
  stage.dataset.lobbyTransition = 'in';
  try {
    const scene = config.mount(postLogin, {
      session, signal, onBack, helpHash,
      onRaidHelpUpdate(flag) {
        route.helpUpdate = flag;
        if (lobbyRoute === route) updateRaidHelp();
      },
      onStoryMusic(reading) {
        if (lobbyRoute === route && !route.leaving && !signal.aborted) changeSoundscape(reading ? 'story' : 'lobby');
      },
      onFriendSearchInvalid: showFriendSearchError,
      onFriendConfirm: confirmLobbyFriend,
      onFriendError: showFriendWarning,
      // Alerter.showWithSize and BaseCtrl.errorAlert over DeckEditView.
      onDeckMessage(kind, heading, message, focus) {
        if (lobbyRoute === route && !route.leaving) void showScopedAlert(kind, heading, message, focus, signal);
      },
      onMatchWarning({ title, message, focus, signal: warningScope = signal }) {
        return showScopedAlert('lobby-match-room-warning', title, message, focus, warningScope);
      },
      async onMatchDuel(receipt, connectionSignal, restoreMatchRooms) {
        const match = postLogin.querySelector('#lobby-match');
        const duelScope = new AbortController();
        const openingSignal = AbortSignal.any([signal, connectionSignal, duelScope.signal]);
        if (!match || route.leaving || openingSignal.aborted || lobbyRoute !== route) return;
        const view = document.createElement('section');
        view.className = 'source-quest-map';
        view.id = 'lobby-match-duel';
        async function returnFromBattle() {
          if (openingSignal.aborted || lobbyRoute !== route) return false;
          const restored = await restoreMatchRooms(async () => {
            view.inert = true;
            stage.dataset.lobbyTransition = 'out';
            const battle = view.querySelector('#quest-battle-screen') ?? view;
            await animateLobbyScene(route, battle, [{ opacity: 1 }, { opacity: 0 }], lobbyFadeMs);
            openingSignal.throwIfAborted();
            route.animation?.cancel();
            duelScope.abort();
            view.remove();
            match.hidden = false;
            match.inert = false;
            setScreen('match', 'match');
            stage.dataset.lobbyTransition = 'in';
            await animateLobbyScene(route, match, [{ opacity: 0 }, { opacity: 1 }], lobbyFadeMs);
            if (signal.aborted || lobbyRoute !== route) return;
            route.animation?.cancel();
            route.animation = undefined;
            delete stage.dataset.lobbyTransition;
            connectionSignal.throwIfAborted();
            focusForKeyboard(match.querySelector('#lobby-match-cancel-entry'));
          });
          if (restored && !connectionSignal.aborted && lobbyRoute === route) {
            match.querySelector('#lobby-match-room-title')?.focus({ preventScroll: true });
          }
          return restored;
        }
        receipt.play?.subscribeOperationChecks?.(() => {
          if (!openingSignal.aborted && lobbyRoute === route) checkDuelOperation(session);
        }, { signal: openingSignal });
        const loading = beginBattleLoading(openingSignal);
        match.inert = true;
        await loading.covered;
        if (openingSignal.aborted) return;
        match.hidden = true;
        changeSoundscape('silent');
        const prepare = prepareMatchOpening(receipt, {
          document, session, sourceAvatar: match.querySelector('#lobby-match-avatar'), signal: openingSignal,
          loading,
          onBattleFinish() {
            if (!openingSignal.aborted && lobbyRoute === route) changeSoundscape('silent');
          },
          onBattleSound(cue) {
            if (openingSignal.aborted || lobbyRoute !== route) return;
            if (cue === 'confirm') playBackClick();
            else playQuestBattleEffect(cue, openingSignal);
          },
          onAlert(kind, message) {
            // BaseCtrl#errorAlert: Const.ERROR_STR under the「警告」title.
            // The shared alert outlives the duel view.
            if (lobbyRoute === route) void showScopedAlert(kind, '警告', message, null, signal);
          },
          returnFromBattle,
        });
        try {
          const open = await prepare;
          if (openingSignal.aborted) return;
          route.animation?.cancel();
          route.animation = undefined;
          postLogin.append(view);
          selectQuestDuelMusic(receipt.opening.stage, false);
          setScreen('match-duel', 'match-duel');
          await open(view);
        } catch (error) {
          if (openingSignal.aborted) return;
          duelScope.abort();
          route.animation?.cancel();
          route.animation = undefined;
          view.remove();
          match.hidden = false;
          match.inert = false;
          setScreen('match', 'match');
          throw error;
        } finally {
          await loading.stop();
        }
      },
      // RaidView.loading … exitGame: the loading overlay leads into the boss duel.
      async onRaidDuel(receipt, { raidView, sourceAvatar, restore, raidHud }) {
        const duelScope = new AbortController();
        const openingSignal = AbortSignal.any([signal, duelScope.signal]);
        if (route.leaving || openingSignal.aborted || lobbyRoute !== route) return;
        const view = document.createElement('section');
        view.className = 'source-quest-map';
        view.id = 'lobby-raid-duel';
        async function returnFromBattle() {
          if (openingSignal.aborted || lobbyRoute !== route) return false;
          view.inert = true;
          stage.dataset.lobbyTransition = 'out';
          const battle = view.querySelector('#quest-battle-screen') ?? view;
          await animateLobbyScene(route, battle, [{ opacity: 1 }, { opacity: 0 }], lobbyFadeMs);
          if (signal.aborted || lobbyRoute !== route) return false;
          route.animation?.cancel();
          duelScope.abort();
          view.remove();
          raidView.hidden = false;
          raidView.inert = false;
          restore();
          setScreen('raid', 'match');
          stage.dataset.lobbyTransition = 'in';
          await animateLobbyScene(route, raidView, [{ opacity: 0 }, { opacity: 1 }], lobbyFadeMs);
          if (signal.aborted || lobbyRoute !== route) return true;
          route.animation?.cancel();
          route.animation = undefined;
          delete stage.dataset.lobbyTransition;
          return true;
        }
        receipt.play.subscribeOperationChecks?.(() => {
          if (!openingSignal.aborted && lobbyRoute === route) checkDuelOperation(session);
        }, { signal: openingSignal });
        const loading = beginBattleLoading(openingSignal);
        raidView.inert = true;
        await loading.covered;
        if (openingSignal.aborted) return;
        raidView.hidden = true;
        try {
          const open = await prepareRaidOpening(receipt, {
            raidView, sourceAvatar, signal: openingSignal, session, loading,
            onBattleFinish() {
              if (!openingSignal.aborted && lobbyRoute === route) changeSoundscape('silent');
            },
            onBattleSound(cue) {
              if (openingSignal.aborted || lobbyRoute !== route) return;
              if (cue === 'confirm') playBackClick();
              else playQuestBattleEffect(cue, openingSignal);
            },
            returnFromBattle, raidHud,
          });
          if (openingSignal.aborted) return;
          postLogin.insertBefore(view, raidView);
          selectQuestDuelMusic(receipt.opening.stage, false);
          setScreen('raid-duel', 'match-duel');
          await open(view);
        } catch (error) {
          if (openingSignal.aborted) return;
          duelScope.abort();
          view.remove();
          raidView.hidden = false;
          raidView.inert = false;
          restore();
          setScreen('raid', 'match');
          throw error;
        } finally {
          await loading.stop();
        }
      },
      onMonsterFirst(focus) {
        showScopedAlert('lobby-deck-monster-first', '警告', '怪物卡無法放置於牌組第一張。', focus, signal);
      },
      onDeckDuplicateCharacter(focus, serverRejected = false) {
        const message = serverRejected ? '牌組裡已有同樣的角色卡' : '無法放入相同的角色';
        showScopedAlert('lobby-deck-duplicate-character', '警告', message, focus, signal);
      },
      onDeckSlotRejected({ code, focus }) {
        if (Number.isInteger(code) && Object.hasOwn(deckSlotWarnings, code)) {
          showScopedAlert('lobby-deck-slot-rejected', '警告', deckSlotWarnings[code], focus, signal);
        }
      },
      onDeckGrowthRejected(focus, scope) {
        showScopedAlert('lobby-deck-growth-rejected', '合成結果', '合成失敗', focus, scope ?? signal);
      },
      onDeckCombineRejected(focus, scope, { title = '合成結果', message = '合成失敗', levelUp = false, parameterUp = false } = {}) {
        const kind = parameterUp && levelUp ? 'lobby-deck-combine-level-parameter-notice'
          : parameterUp ? 'lobby-deck-combine-parameter-notice'
          : levelUp ? 'lobby-deck-combine-notice' : 'lobby-deck-combine-rejected';
        return showScopedAlert(kind, title, message, focus, scope ?? signal);
      },
      onPurchaseSuccess({ message, focus }) {
        showScopedAlert('lobby-shop-purchase-success', '訊息', message, focus, signal);
      },
      onPurchaseError({ message, focus }) {
        showScopedAlert('lobby-shop-purchase-error', '警告', message, focus, signal);
      },
      onItemUsed({ name, focus }) {
        showScopedAlert('lobby-shop-item-used', '訊息', `使用了${name}`, focus, signal);
      },
      onDrawConfirm(message, options) {
        return askConfirmPanel('lobby-darkroom-draw-confirm', '確認抽獎', message, { ...options, localizedActions: true });
      },
      onDrawResult(message, { focus, signal }) {
        return showScopedAlert('lobby-darkroom-draw-result', '抽獎結果', message, focus, signal);
      },
      onRejected(focus, scope) {
        showScopedAlert('lobby-darkroom-ticket-shortage', '警告', '抽獎卷不足', focus, scope);
      },
    });
    route.scene = scene;
    cleanupScreen = scene.dispose;
    const view = postLogin.firstElementChild;
    view.inert = true;
    await Promise.all([scene.ready, animateLobbyScene(route, view, [{ opacity: 0 }, { opacity: 1 }], config.enterMs)]);
    if (signal.aborted) return;
    route.animation?.cancel();
    route.animation = undefined;
    delete stage.dataset.lobbyTransition;
    view.inert = false;
    view.querySelector('h1[tabindex="-1"]')?.focus({ preventScroll: true });
  } catch (error) {
    if (signal.aborted) return;
    console.warn(`Failed to mount ${name}`, error);
    restoreLobby();
    showError('network', `無法開啟${config.name}。請稍後再試。`, postLogin.querySelector(returnFocus));
  }
}

async function fadeQuestRoute(route, transition) {
  const view = postLogin.firstElementChild;
  if (!view) return;
  view.inert = true;
  stage.dataset.questTransition = transition;
  if (reducedMotion.matches) return;
  const visible = view.querySelector('#quest-battle-screen') ?? view;
  route.animation = transition === 'to-quest' ? playLobbyExit(view) : visible.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: lobbyFadeMs, easing: sineOut, fill: 'forwards',
  });
  await route.animation.finished.catch(() => {});
  route.animation = undefined;
}

function mountQuestWait(route) {
  const view = document.createElement('section');
  view.id = 'quest-pending-view';
  view.innerHTML = `
    <p class="sr-only" role="status">正在連線至任務。</p>
    <div class="avatar-layer"></div>
    <button id="quest-pending-back" class="avatar-topbar-back" type="button" aria-label="返回大廳">
    </button>`;
  const back = view.querySelector('button');
  back.addEventListener('click', () => {
    back.disabled = true;
    playBackClick();
    route.controller.abort();
  }, { once: true });
  view.addEventListener('keydown', event => {
    if (event.key === 'Escape') back.click();
  });
  postLogin.append(view);
  void mountAvatarLayer(view.querySelector('.avatar-layer'), {
    session: route.session, signal: route.controller.signal, idPrefix: 'quest-map',
    statusLayout: 'top', statusOnly: true, navigation: [back],
  });
  focusForKeyboard(back);
  return () => view.remove();
}

function returnFromQuest(route, message = '') {
  if (questRoute !== route) return;
  questRoute = undefined;
  route.controller.abort();
  showLobby(route.session, '#lobby-quest-load');
  if (message) openAlert('quest-error', 'Error', message, postLogin.querySelector('#lobby-quest-load'));
}

async function leaveQuest(route) {
  if (questRoute !== route || route.leaving) return;
  route.leaving = true;
  route.recovery?.abandon();
  await fadeQuestRoute(route, 'to-lobby');
  if (questRoute !== route) return;
  changeScreen('quest-exiting', 'silent');
  try {
    await route.scene.close();
    returnFromQuest(route);
  } catch {
    returnFromQuest(route, '無法確認任務連線已關閉。請重新整理並登入後再試。');
  }
}

async function openQuest(session, { fromBlack = false, recovering = false, beforeLobby = false, resume } = {}) {
  if (activeSession !== session || (!beforeLobby && stage.dataset.screen !== 'lobby')
      || questRoute || optionExit || itemRoute || lobbyRoute) return;
  const route = { session, controller: new AbortController() };
  const { signal } = route.controller;
  questRoute = route;
  session.refreshLobbyAvatar?.();
  if (!fromBlack) playLobbyClick();
  changeSoundscape('silent');
  if (!fromBlack) await fadeQuestRoute(route, 'to-quest');
  if (questRoute !== route) return;
  changeScreen('quest-pending', beforeLobby ? 'silent' : 'quest');
  cleanupScreen = beforeLobby ? null : mountQuestWait(route);
  try {
    route.scene = await session.openQuestScene({ signal, continuity: true });
    const offer = route.scene.resumeOffer;
    const samePlayer = !!resume && resume.playerId === session.playerId;
    const restoreMap = samePlayer && resume.inventoryId === null && !offer;
    const restoreAdventure = samePlayer && matchesQuest(resume, offer);
    if (questRoute !== route || signal.aborted || (beforeLobby && !offer && !restoreMap)) {
      await route.scene.close();
      returnFromQuest(route);
      return;
    }
    let restoredLoading;
    if (offer) {
      recordQuestDiagnostic(offer.battle ? 'battle-resume-offered' : 'quest-resume-offered');
      const accepted = restoreAdventure || await askConfirmPanel('quest-resume', offer.battle ? '接續戰鬥' : '接續任務',
        offer.battle ? '要接續上次的戰鬥嗎？放棄會結束整個任務，已消耗的 AP 和道具不會退還。'
          : '要接續上次的任務嗎？放棄會結束整個任務，已消耗的 AP 和道具不會退還。',
        { signal, choices: ['繼續', '放棄'] });
      if (questRoute !== route || signal.aborted) return;
      if (accepted === null) {
        await route.scene.close();
        returnFromQuest(route);
        return;
      }
      if (accepted) {
        if (offer.battle) restoredLoading = beginBattleLoading(signal, { restored: true });
        await route.scene.continueAdventure({ signal });
        recordQuestDiagnostic(offer.battle ? 'battle-restored' : 'quest-restored');
      } else {
        await route.scene.discardAdventure({ signal });
        await route.scene.close();
        returnFromQuest(route);
        return;
      }
    }
    if (questRoute !== route || signal.aborted) return;
    route.recovery = trackQuest(session.playerId, route.scene, signal, restoreMap || restoreAdventure ? resume : null);
    if (!offer?.battle) {
      const progress = createLoadProgress();
      const loading = showLoadingRose({ signal, progress });
      try {
        await withinTime(preloadGroup('questMap', { progress }), SCENE_PRELOAD_LIMIT_MS, signal);
      } finally {
        void loading.stop();
      }
    }
    if (questRoute !== route || signal.aborted) return;
    changeScreen('quest-map', 'quest');
    setStageRate(BATTLE_FPS); // QuestView#show
    cleanupScreen = mountQuestMap(postLogin, {
      session,
      snapshot: route.scene.snapshot,
      scene: route.scene,
      recovery: route.recovery,
      restoredLoading,
      async onResumeError() {
        if (questRoute !== route || route.leaving || session.ending) return;
        reportQuestDiagnostic('quest-resume-error', 'quest-resume-failed');
        route.leaving = true;
        route.recovery.abandon();
        await route.scene.close().catch(() => {});
        returnFromQuest(route, '這次未能恢復戰鬥。請重新進入任務再試。');
      },
      onBack: () => leaveQuest(route),
      // QuestCommandImage and QuestItem ask through the shared ConfirmPanel.
      async onConfirm(kind, message, focus) {
        if (questRoute !== route || route.leaving) return false;
        const accepted = await askConfirmPanel(kind, '確認', message, { focus, signal, localizedActions: kind === 'quest-battle-abandon' });
        if (accepted && (kind === 'quest-abort' || kind === 'quest-battle-abandon')) route.recovery.abandon();
        return accepted;
      },
      onEncounter({ stage: duelStage, isBoss = false }) {
        if (questRoute !== route || route.leaving || stage.dataset.soundscape === 'quest-duel') return;
        selectQuestDuelMusic(duelStage, isBoss);
        changeSoundscape('quest-duel');
      },
      onBattleFinish() {
        if (questRoute !== route || route.leaving) return;
        changeSoundscape('silent');
      },
      onBattleReturn(kind) {
        if (questRoute !== route || route.leaving) return;
        recordQuestDiagnostic(kind === 'abandoned' ? 'quest-abandoned-in-battle' : 'battle-returned');
        if (kind !== 'story-end') session.refreshLobbyAvatar?.();
        changeSoundscape(kind === 'story' ? 'quest-story' : 'quest');
      },
      onBattleSound(cue) {
        if (questRoute !== route || route.leaving) return;
        if (cue === 'confirm') playBackClick();
        else playQuestBattleEffect(cue, signal);
      },
      onAlert(kind, message, focus) {
        if (questRoute !== route || route.leaving || loginAlert.open) return;
        const warning = ['quest-search-rejected', 'quest-empty-deck', 'quest-start-rejected', 'quest-land-rejected',
          'quest-reward-item-rejected', 'quest-item-rejected', 'quest-present-rejected'];
        let heading = warning.includes(kind) ? '警告' : 'Error';
        const usedItem = kind === 'quest-reward-item-used' || kind === 'quest-item-used';
        if (usedItem) heading = '信息';
        openAlert(kind, heading, message, focus?.isConnected ? focus : postLogin.querySelector('#quest-map-back'));
      },
    });
    void route.scene.closed.then(async () => {
      if (document.hidden && !signal.aborted) {
        await new Promise(resolve => {
          const shown = () => { if (!document.hidden || signal.aborted) cleanup(); };
          const cleanup = () => {
            document.removeEventListener('visibilitychange', shown);
            signal.removeEventListener('abort', cleanup);
            resolve();
          };
          document.addEventListener('visibilitychange', shown);
          signal.addEventListener('abort', cleanup, { once: true });
        });
      }
      if (route.leaving || questRoute !== route || activeSession !== session || session.ending) return;
      recordQuestDiagnostic('quest-connection-closed');
      const checkpoint = route.recovery.current;
      if (!checkpoint) {
        returnFromQuest(route, '任務連線已中斷，請重新進入任務。');
      } else {
        questRoute = undefined;
        route.controller.abort();
        void openQuest(session, { fromBlack: true, recovering: true, beforeLobby: true, resume: checkpoint });
      }
    });
  } catch (error) {
    if (!signal.aborted && questRoute === route && (recovering || error?.kind === 'quest-resume-unavailable')) {
      reportQuestDiagnostic('quest-resume-error', 'quest-resume-failed');
    }
    try {
      await route.scene?.close();
    } catch (closeError) {
      error = closeError;
    }
    const message = error?.kind === 'quest-return-uncertain'
      ? '無法確認任務連線已關閉。請重新整理並登入後再試。'
      : signal.aborted ? '' : recovering || error?.kind === 'quest-resume-unavailable'
        ? '這次未能恢復任務。請重新進入任務再試。' : '任務連線未完成。請再試一次。';
    if (!session.ending) returnFromQuest(route, message);
  }
}

function showPostLogin(session, resume) {
  if (session.initialData.avatar) {
    void openQuest(session, { fromBlack: true, recovering: true, beforeLobby: true, resume });
  } else if (session.initialData.registration) {
    changeScreen('onboarding');
    cleanupScreen = mountOnboarding(postLogin, {
      session,
      onTutorialStart: () => {
        if (activeSession === session) setScreen('tutorial', 'tutorial');
      },
      onTutorialFinish: playBackClick,
      onComplete: () => showLobby(session),
      // Alerter.showWithSize over RegistView.
      onAlert: (kind, heading, message, focus) => {
        if (activeSession !== session || loginAlert.open) return;
        openAlert(kind, heading, message, focus?.isConnected ? focus : null);
      },
    });
  } else {
    throw new SessionError('protocol');
  }
}

retryDevice.addEventListener('click', () => {
  if (currentAttempt) return;
  showStatus('idle');
  retryDevice.hidden = true;
  setLoginVerification('正在驗證登入…');
  void restoreDeviceSession();
});

function beginSessionTransition(attempt) {
  if (currentAttempt !== attempt || attempt.transition) return;
  attempt.restoreTitleMusic = fadeTitleMusic();
  attempt.transition = startLoginTransition({ signal: attempt.controller.signal });
}

async function loadLobbyAssets(attempt, reconnecting = false) {
  const { signal } = attempt.controller;
  const progress = createLoadProgress();
  attempt.transition?.showProgress?.(progress);
  if (!reconnecting) {
    const release = continuingLoginUpdate ? null : await readLatestRelease(signal);
    if (currentAttempt !== attempt || signal.aborted) return false;
    if (release && release !== clientRelease) {
      const target = updateLocation(release, true);
      if (target) {
        await clearCaches({ fluid2Update: true });
        if (currentAttempt !== attempt || signal.aborted) return false;
        await closeSession(attempt).catch(() => {});
        if (currentAttempt !== attempt || signal.aborted) return false;
        attempt.session = null;
        currentAttempt = null;
        navigateFromGame('login-update', target);
        return false;
      }
    }
    if (!refreshedAssets && needsFreshAssets()) {
      if (!continuingLoginUpdate) await clearCaches({ fluid2Update: true });
      if (currentAttempt !== attempt || signal.aborted) return false;
      useFreshPreloads();
      refreshedAssets = true;
    }
  }
  await withinTime(Promise.all([loadGameStyles(), preloadGroup('lobby', { progress })]), LOBBY_PRELOAD_LIMIT_MS, signal);
  if (currentAttempt !== attempt || signal.aborted) return false;
  if (!reconnecting) rememberLoadedRelease();
  return true;
}

function watchLobbyUpdates(session, signal) {
  let checking = false;
  const idleLobby = () => !signal.aborted && !document.hidden && activeSession === session && !session.ending
    && stage.dataset.screen === 'lobby' && !currentAttempt && !recoverySession
    && !optionExit && !itemRoute && !lobbyRoute && !questRoute && !postLogin.firstElementChild?.inert
    && !document.querySelector('dialog[open]');
  async function check() {
    if (checking || !idleLobby()) return;
    checking = true;
    try {
      const release = await readLatestRelease(signal);
      if (!release || release === clientRelease || release === deferredRelease || !idleLobby()) return;
      const accepted = await askConfirmPanel('app-update', '遊戲更新',
        '新版已推出。現在更新會回到標題畫面，也可以稍後自行重啟遊戲。', { signal, choices: ['現在更新', '稍後'] });
      if (accepted === false) deferredRelease = release;
      if (!accepted || !idleLobby()) return;
      const target = updateLocation(release);
      if (!retireSession(session)) return;
      changeScreen('app-update', 'silent');
      showLoadingRose({ delayMs: 0 });
      await Promise.allSettled([session.close(), clearCaches({ fluid2Update: true })]);
      navigateFromGame('lobby-update', target);
    } finally {
      checking = false;
    }
  }
  const first = setTimeout(check, 1500);
  const poll = setInterval(check, 120_000);
  document.addEventListener('visibilitychange', check, { signal });
  document.addEventListener('close', check, { signal, capture: true });
  window.addEventListener('online', check, { signal });
  signal.addEventListener('abort', () => { clearTimeout(first); clearInterval(poll); }, { once: true });
}

function showConnectionStatus(message) {
  connectionStatus.textContent = message;
  connectionStatus.hidden = !message;
}

function showConnectionDialog(message, { waiting = false, retryable = false } = {}) {
  connectionMessage.textContent = message;
  connectionRetry.hidden = !retryable;
  connectionExit.hidden = waiting;
  if (!connectionDialog.open) openDialog(connectionDialog);
}

function showSessionEnded(session, message) {
  if (activeSession !== session || recoverySession === session) return;
  questRoute?.recovery?.abandon();
  recoverySession = session;
  retryWhenOnline = false;
  changeSoundscape('silent');
  showConnectionDialog(message);
}

function reconnectWhenReady() {
  if (!retryWhenOnline || !recoverySession || currentAttempt || document.hidden || !navigator.onLine) return;
  retryWhenOnline = false;
  void restoreDeviceSession({ reconnecting: true });
}

connectionDialog.addEventListener('cancel', event => event.preventDefault());
connectionRetry.addEventListener('click', () => {
  retryWhenOnline = true;
  if (!navigator.onLine) showConnectionDialog('等候網路恢復後重新連線…');
  reconnectWhenReady();
});
connectionExit.addEventListener('click', () => {
  const session = recoverySession;
  if (!session || currentAttempt) return;
  recoverySession = null;
  retryWhenOnline = false;
  connectionDialog.close();
  returnToTitle(session, 'connection-exit');
  alertReturnFocus = null;
  if (loginAlert.open) loginAlert.close();
  if (friendConfirm.open) friendConfirm.close();
  void session.close().catch(() => {});
});

function waitBeforeRetry(ms, signal) {
  return new Promise(resolve => {
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish, { once: true });
    if (signal.aborted) finish();
  });
}

async function restoreDeviceSession({ reconnecting = false, interruptedQuest } = {}) {
  const fromDialog = !reconnecting;
  const previousSession = reconnecting ? recoverySession : null;
  if (currentAttempt || (activeSession && activeSession !== previousSession)
      || (reconnecting && !previousSession) || (!fromDialog && !allowDeviceRestore)) return;
  const attempt = { controller: new AbortController(), session: null };
  currentAttempt = attempt;
  const { signal } = attempt.controller;
  // An older server may need time to release the previous connection.
  const recovering = reconnecting || !!interruptedQuest;
  const delays = recovering ? [0, 1000, 2500, 5000] : [0, 400, 1200, 2500, 4000, 5000, 5000, 6000, 6500, 7500];
  const openedAt = performance.now();
  let message = '';
  let retryable = false;
  let waitingForPreviousConnection = false;
  let connectionFailures = 0;
  if (reconnecting) showConnectionDialog('正在重新連線…', { waiting: true });
  try {
    if (fromDialog && (await titleServerState) === '0') {
      applyConnectedTitleState('0');
      return;
    }
    for (const delay of delays) {
      if (delay) await waitBeforeRetry(delay, signal);
      if (signal.aborted || currentAttempt !== attempt) return;
      try {
        if (!navigator.onLine) throw new SessionError('network');
        const resume = allowDeviceRestore ? await requestResumeTicket(signal) : null;
        if (!resume) {
          retryWhenOnline = false;
          retryable = false;
          message = reconnecting ? '登入已失效，請重新登入。' : '';
          return;
        }
        if (!recovering && !waitingForPreviousConnection) setLoginVerification('正在登入…');
        // An automatic recovery must never displace a player on another device.
        attempt.session = await resumeWebSession(resume.ticket, {
          signal, keepQuests: true, takeOver: !recovering && resume.supportsTakeover,
        });
        if (currentAttempt !== attempt || signal.aborted) return;
        const session = attempt.session;
        const expectedPlayer = previousSession ?? interruptedQuest;
        if (expectedPlayer && session.playerId !== expectedPlayer.playerId) throw new SessionError('credentials');
        if (!recovering) {
          await waitBeforeRetry(Math.max(0, LOGIN_VERIFICATION_MIN_MS - (performance.now() - openedAt)), signal);
          beginSessionTransition(attempt);
        }
        if (!(await loadLobbyAssets(attempt, recovering))) return;
        if (session.ending) throw new SessionError('network');
        const checkpoint = previousSession ? questRoute?.recovery?.current : interruptedQuest;
        if (previousSession) {
          if (!retireSession(previousSession)) return;
          recoverySession = null;
          connectionDialog.close();
          alertReturnFocus = null;
          if (loginAlert.open) loginAlert.close();
          if (friendConfirm.open) friendConfirm.close();
        }
        bindAuthenticatedSession(session);
        if (attempt.transition) {
          const revealed = await attempt.transition.reveal(() => showPostLogin(session));
          if (!revealed) return;
        } else {
          showPostLogin(session, checkpoint);
        }
        attempt.session = null;
        retryWhenOnline = false;
        message = '';
        return;
      } catch (error) {
        if (activeSession && activeSession === attempt.session && recoverySession !== activeSession) {
          returnToTitle(activeSession, reconnecting ? 'reconnect-failed' : 'login-failed', false);
        }
        attempt.transition?.cancel();
        attempt.restoreTitleMusic?.();
        attempt.transition = null;
        attempt.restoreTitleMusic = null;
        await attempt.session?.close().catch(() => {});
        attempt.session = null;
        if (signal.aborted) return;
        if (error?.kind === 'credentials') {
          retryWhenOnline = false;
          retryable = false;
          message = '登入已失效，請重新登入。';
          return;
        }
        const busy = error?.kind === 'busy';
        if (fromDialog && busy && !waitingForPreviousConnection) {
          waitingForPreviousConnection = true;
          setLoginVerification('正在等待伺服器完成登入…');
        }
        retryable = true;
        retryWhenOnline = reconnecting && !busy;
        message = busy ? '帳號仍在連線中，請稍後再試。'
          : '暫時無法連線到伺服器。';
        if (fromDialog && !busy && (!navigator.onLine || ++connectionFailures >= 2)) return;
      }
    }
  } finally {
    if (attempt.session && attempt.session !== activeSession) await attempt.session.close().catch(() => {});
    if (fromDialog && (loginDialog.open || continuingLoginUpdate) && !signal.aborted) {
      await waitBeforeRetry(Math.max(0, LOGIN_VERIFICATION_MIN_MS - (performance.now() - openedAt)), signal);
    }
    if (currentAttempt === attempt) {
      currentAttempt = null;
      if (fromDialog) {
        document.documentElement.removeAttribute('data-login-update');
        if (interruptedQuest && !activeSession) {
          changeScreen('title');
          if (!loginDialog.open) openDialog(loginDialog);
        }
        if (continuingLoginUpdate && !activeSession && !loginDialog.open) openDialog(loginDialog);
        retryDevice.hidden = !retryable;
        showStatus(message ? 'error' : 'idle', message);
        await setLoginVerification();
        if (loginDialog.open && !currentAttempt) {
          focusForKeyboard(retryable ? retryDevice : username);
        }
      } else if (recoverySession === previousSession && previousSession) {
        showConnectionDialog(message || '暫時無法連線到伺服器。', { retryable });
      }
      if (!reconnecting || recoverySession !== previousSession) reconnectWhenReady();
    }
  }
}

function bindAuthenticatedSession(session) {
  if (!Number.isSafeInteger(session?.playerId) || session.playerId < 1 || !session.initialData
      || session.lobbyVerified !== true || session.dataVerified !== true || session.chatVerified !== true) {
    throw new SessionError('protocol');
  }
  activeSession = session;
  allowDeviceRestore = true;
  retryWhenOnline = false;
  const helpScope = new AbortController();
  raidHelp = mountRaidHelp(stage, { session, signal: helpScope.signal, onAccept: help => acceptRaidHelp(session, help) });
  updateRaidHelp();
  void session.closed.finally(() => helpScope.abort()).catch(() => {});
  // LobbyServer.scVanishPart: Alerter.showWithSize(「效果時間結束，」 + part name + 「的效果消失了」) with no title,
  // skipped while another Alerter is up, over whichever view is showing.
  session.subscribeLobbyAchievementEvents?.(event => {
    if (event.kind !== 'part-expired' || activeSession !== session) return;
    void loadItemInventoryData(helpScope.signal).then(data => {
      if (activeSession !== session || loginAlert.open || friendConfirm.open) return;
      openAlert('lobby-part-expired', '', `效果時間結束，${data?.parts?.[event.partId]?.name ?? ''}的效果消失了`);
    }, () => {});
  }, { signal: helpScope.signal });
  function onConnectionEnd(reason = 'network') {
    clearInterval(idleWatch);
    if (activeSession !== session || recoverySession === session) return;
    const competitive = ['match', 'match-duel', 'raid', 'raid-duel'].includes(stage.dataset.screen)
      || ['match', 'raid'].includes(lobbyRoute?.name);
    const transportLost = ['network', 'disconnected', 'expired'].includes(reason);
    recordQuestDiagnostic(transportLost ? 'session-connection-lost'
      : reason === 'double-login' ? 'session-replaced' : 'session-closed');
    if (session.resumable && !competitive && transportLost) {
      recoverySession = session;
      retryWhenOnline = true;
      changeSoundscape('silent');
      showConnectionDialog(navigator.onLine ? '正在重新連線…' : '等候網路恢復後重新連線…');
      reconnectWhenReady();
    } else {
      showSessionEnded(session, CONNECTION_ALERTS[reason] ?? failureMessages[reason] ?? CONNECTION_ALERTS.disconnected);
    }
  }
  void session.closed.then(onConnectionEnd, () => onConnectionEnd());
  // Host#heartBeatHandler checks Main.DISCONNECT_TIME every three minutes.
  const idleWatch = setInterval(() => {
    if (activeSession !== session) clearInterval(idleWatch);
    else if (idleLongerThan(DISCONNECT_TIME)) {
      clearInterval(idleWatch);
      showSessionEnded(session, NO_OPERATION_CLOSED);
      void session.close().catch(() => {});
    }
  }, 180_000);
}

window.addEventListener('online', () => {
  if (retryWhenOnline) reconnectWhenReady();
  else if (!allowDeviceRestore) void revokeDevice().then(() => showConnectionStatus(''), () => {});
});
document.addEventListener('visibilitychange', reconnectWhenReady);
window.addEventListener('pageshow', reconnectWhenReady);

accountMode.addEventListener('click', () => {
  if (currentAttempt || loginAlert.open || form.dataset.serverState === '0') return;
  const restoreFocus = document.activeElement === accountMode;
  setMode(form.dataset.mode === 'register' ? 'login' : 'register');
  showStatus('idle');
  if (restoreFocus) focusForKeyboard(username);
});

loginAlert.addEventListener('close', () => {
  if (loginAlert.open) return;
  delete loginAlert.dataset.kind;
  focusForKeyboard(alertReturnFocus);
  alertReturnFocus = null;
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (currentAttempt || loginAlert.open || form.dataset.serverState === '0') return;

  let registering = form.dataset.mode === 'register';
  if (showInputError(registering)) return;
  const accountName = username.value;
  let secret = password.value;

  const attempt = { controller: new AbortController(), session: null, closing: null, transition: null };
  const forgetSecret = () => { secret = ''; };
  attempt.controller.signal.addEventListener('abort', forgetSecret, { once: true });
  currentAttempt = attempt;
  const restoreFocus = form.contains(document.activeElement);
  let verificationStartedAt;
  function beginVerification() {
    verificationStartedAt = performance.now();
    setLoginVerification('正在驗證登入…');
  }
  let target = password;
  let failure;
  let focusAfterDismissal = false;
  fields.disabled = true;
  accountMode.disabled = true;
  showStatus('working', registering ? '正在建立帳號…' : '');
  if (restoreFocus) status.focus({ preventScroll: true });
  if (!registering) beginVerification();

  try {
    const state = await titleServerState;
    if (currentAttempt !== attempt) return;
    const options = {
      signal: attempt.controller.signal,
      onAuthSent: () => {
        if (currentAttempt === attempt) applyConnectedTitleState(state);
      },
    };
    if (registering) {
      try {
        await registerAccount(accountName, secret, options);
      } catch (error) {
        if (state === '1' && currentAttempt === attempt && error instanceof SessionError
            && ['account-name-taken', 'account-register-rejected', 'account-register-uncertain'].includes(error.kind)) {
          setMode('login');
        }
        throw error;
      }
      if (currentAttempt !== attempt) return;
      if (state === '1') setMode('login');
      const confirmed = await confirmRegistration(options.signal);
      if (currentAttempt !== attempt) return;
      if (!confirmed) {
        forgetSecret();
        showStatus('idle');
        focusAfterDismissal = true;
        return;
      }
      registering = false;
      showStatus('working');
      beginVerification();
    }

    const authentication = startSession(accountName, secret, {
      ...options,
      onWebEnrolment: enrolDevice,
      keepQuests: true,
    });
    forgetSecret();
    const session = await authentication;
    attempt.session = session;
    await waitBeforeRetry(Math.max(0, LOGIN_VERIFICATION_MIN_MS - (performance.now() - verificationStartedAt)), options.signal);
    if (currentAttempt !== attempt) return;
    beginSessionTransition(attempt);
    try {
      // Main.loadingStart … LobbyView#initEntrance loadingEnd: the rose stays up until the Lobby's art is loaded as
      // well as its data, so the Lobby opens complete (Flash had that art in the main SWF before the title).
      if (!(await loadLobbyAssets(attempt))) return;
      if (session.ending) throw new SessionError('network');
      bindAuthenticatedSession(session);
      if (attempt.transition) {
        const revealed = await attempt.transition.reveal(() => {
          if (currentAttempt === attempt && activeSession === session) showPostLogin(session);
        });
        if (!revealed || currentAttempt !== attempt || activeSession !== session) return;
      } else {
        showPostLogin(session);
      }
    } catch (error) {
      returnToTitle(session, 'login-failed', false);
      throw error;
    }
    attempt.session = null;
    username.value = '';
    clearPasswords();
    email.value = '';
    showStatus('idle');
  } catch (error) {
    if (currentAttempt !== attempt) return;
    const messages = registering ? registrationFailures : failureMessages;
    const kind = error instanceof SessionError && Object.hasOwn(messages, error.kind) ? error.kind : 'network';
    if (kind === 'account-name-taken') target = username;
    let message = messages[kind];
    let alertKind = 'error';
    if ((kind === 'account-name-taken' || kind === 'account-register-rejected')
        && Number.isInteger(error.code) && error.code > 0 && error.code <= 7) {
      const details = registrationRejectionDetails.filter((_, index) => error.code & (1 << index));
      message = ['在以下的註冊項目裏有錯誤', ...details].join('\n');
      alertKind = 'registration-error';
    }
    attempt.transition?.cancel();
    attempt.restoreTitleMusic?.();
    failure = { kind, message, alertKind };
  } finally {
    forgetSecret();
    attempt.controller.signal.removeEventListener('abort', forgetSecret);
    await closeSession(attempt).catch(() => {});
    if (failure && verificationStartedAt !== undefined && currentAttempt === attempt) {
      await waitBeforeRetry(Math.max(0, LOGIN_VERIFICATION_MIN_MS - (performance.now() - verificationStartedAt)), attempt.controller.signal);
    }
    if (currentAttempt === attempt) {
      currentAttempt = null;
      setLoginVerification();
      // LoginPanel.panelEditable(true) only runs on AUTH_FAILED: after AuthServer.scErrorNo(8) the form stays locked
      // until the page reloads, while Create New Account still switches the form.
      fields.disabled = false;
      accountMode.disabled = false;
      if (failure?.kind === 'locked') {
        for (const input of fields.querySelectorAll('input')) input.readOnly = true;
        fields.querySelector('#login-submit').disabled = true;
      }
      if (failure) {
        if (!recoverySession) showError(failure.kind, failure.message, target, failure.alertKind);
      } else if (focusAfterDismissal || (restoreFocus && document.activeElement === status)) {
        focusForKeyboard(target);
      }
      reconnectWhenReady();
    }
  }
});

window.addEventListener('pagehide', event => {
  // A page in the back-forward cache may return with the same battle and session.
  if (event.persisted) return;
  const attempt = currentAttempt;
  currentAttempt = null;
  if (attempt) {
    attempt.controller.abort();
    void closeSession(attempt).catch(() => {});
  }
  const session = activeSession;
  if (session && attempt?.session !== session) void session.close().catch(() => {});
});

fields.disabled = false;

connectTitleLogin(() => {
  showConnectionStatus('');
  void restoreDeviceSession();
}, () => !currentAttempt);

async function recoverInterruptedQuest() {
  const interruptedQuest = takeInterruptedQuest();
  if (!interruptedQuest || document.hidden || currentAttempt || activeSession) return;
  changeScreen('quest-pending', 'silent');
  const loading = showLoadingRose({ delayMs: 0 });
  try {
    await restoreDeviceSession({ interruptedQuest });
  } finally {
    void loading.stop();
  }
}

if (continuingLoginUpdate && !currentAttempt) {
  changeScreen('app-update', 'silent');
  setLoginVerification('正在驗證登入…');
  void restoreDeviceSession();
} else if (document.hidden) {
  document.addEventListener('visibilitychange', recoverInterruptedQuest, { once: true });
} else {
  void recoverInterruptedQuest();
}
