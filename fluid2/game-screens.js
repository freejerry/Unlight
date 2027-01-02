import { mountAvatarLayer } from './avatar-layer.js';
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

export {
  mountAvatarLayer, mountLobby, playLobbyExit, loadItemInventoryData, mountLobbyMainItem, prepareMatchOpening,
  mountOnboarding, mountOptions, prepareRaidOpening, mountRaidHelp, mountQuestMap, lobbyScenes, lobbyFadeMs,
};
