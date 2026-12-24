import { mountAvatarLayer, prepareLobbyArt } from './avatar-layer.js';
import { playBackClick } from './bgm.js';
import { bindLobbyFriendIndicator } from './lobby.js';
import { mountLobbyFriend } from './lobby-friend.js';
import { mountLobbyItem } from './lobby-item.js';
import { mountLobbyRecord } from './lobby-record.js';
import { mountOnboardingTutorial } from './onboarding-tutorial.js';
import { focusForKeyboard } from './input-focus.js';

const artPath = '/source-login/lobby-tutorial-art/';
const outline = [{ chapter: 0 }, ...[1, 2, 3].map(chapter => ({ chapter, progress: chapter }))];
const topicProgress = { 2: 4, 3: 5, 4: 6, 7: 8, 9: 9, 10: 10, 11: 11, 12: 12, 13: 13, 14: 14 };

function filmsFor(topic, films) {
  if (topic === 1) return outline;
  const topicManifest = films?.[topic];
  if (topic === 8 || typeof topicManifest !== 'string' || !/^[a-z\d][a-z\d._-]*\.json$/i.test(topicManifest)) return [];
  return [{ topicManifest, progress: topicProgress[topic] }];
}

function place(node, [x, y, width, height]) {
  Object.assign(node.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
}

function placeLayer(node, { x, y, width, height }) {
  place(node, [x, y, width, height]);
}

function image(layer) {
  if (!layer || !/^[a-z\d][a-z\d._-]*\.(?:png|webp)$/i.test(layer.file)) throw new Error('Invalid tutorial menu image');
  const art = document.createElement('img');
  art.alt = '';
  art.draggable = false;
  placeLayer(art, layer);
  art.src = artPath + layer.file;
  return art;
}

export function mountLobbyTutorial(host, {
  session, signal, onBack, onFriendSearchInvalid, onFriendConfirm, onFriendError, onRaidHelpUpdate,
}) {
  const controller = new AbortController();
  const lifetime = AbortSignal.any([signal, controller.signal]);
  const view = document.createElement('section');
  view.id = 'lobby-tutorial';
  view.dataset.state = 'loading';
  view.dataset.topic = 'menu';
  view.setAttribute('aria-labelledby', 'lobby-tutorial-title');
  view.innerHTML = `
    <div class="lobby-tutorial-menu">
      <div class="lobby-tutorial-backdrop" aria-hidden="true"></div>
      <div class="avatar-layer"></div>
      <h1 id="lobby-tutorial-title" lang="en" tabindex="-1">Tutorial</h1>
      <span id="lobby-tutorial-subtitle">遊戲教學</span>
      <div class="lobby-tutorial-topics" role="group" aria-label="教學主題"></div>
      <button id="lobby-tutorial-back" type="button" aria-label="返回大廳" disabled></button>
      <button class="source-record-open" type="button" aria-label="紀錄"></button>
      <button class="source-friend-open" type="button" aria-label="好友"></button>
      <button class="source-item-open" type="button" aria-label="道具"></button>
      <p class="lobby-tutorial-status" role="status" hidden></p>
    </div>
    <div class="lobby-tutorial-movies"></div>`;
  host.append(view);

  const menu = view.querySelector('.lobby-tutorial-menu');
  const movies = view.querySelector('.lobby-tutorial-movies');
  const topics = view.querySelector('.lobby-tutorial-topics');
  const title = view.querySelector('#lobby-tutorial-title');
  const subtitle = view.querySelector('#lobby-tutorial-subtitle');
  const status = view.querySelector('.lobby-tutorial-status');
  const back = view.querySelector('#lobby-tutorial-back');
  let movieController;
  const canOpenDrawer = () => !movieController && view.dataset.state === 'ready';
  const record = mountLobbyRecord(view, {
    session, signal: lifetime, trigger: menu.querySelector('.source-record-open'),
    canOpen: () => canOpenDrawer() && !item.isOpen() && !friend.isOpen(),
  });
  const item = mountLobbyItem(view, {
    session, signal: lifetime, trigger: menu.querySelector('.source-item-open'),
    canOpen: () => canOpenDrawer() && !record.isOpen() && !friend.isOpen(),
    onRowClick: playBackClick,
    onUse: (row, options) => session.useLobbyAvatarItem(row.inventoryId, options),
  });
  const friendTrigger = menu.querySelector('.source-friend-open');
  const friend = mountLobbyFriend(view, {
    session, signal: lifetime, trigger: friendTrigger,
    canOpen: () => canOpenDrawer() && !record.isOpen() && !item.isOpen(),
    onSearchInvalid: focus => onFriendSearchInvalid?.(focus, lifetime),
    onConfirm: onFriendConfirm,
    onError: onFriendError,
  });
  bindLobbyFriendIndicator(friendTrigger, { session, signal: lifetime });
  const drawerOpen = () => record.isOpen() || item.isOpen() || friend.isOpen();

  back.addEventListener('click', () => {
    if (!lifetime.aborted && !movieController && !drawerOpen() && !back.disabled) onBack();
  }, { signal: lifetime });

  function returnMenu(button, message = '') {
    // TutorialView.exitMovieHandler turns RaidHelpView back on when a movie leaves for the topic list.
    onRaidHelpUpdate?.(true);
    movieController?.abort();
    movieController = undefined;
    view.dataset.topic = 'menu';
    menu.inert = false;
    status.textContent = message;
    status.hidden = !message;
    focusForKeyboard(button);
  }

  function play(topic, films, button, index = 0) {
    if (lifetime.aborted) return;
    movieController?.abort();
    movieController = new AbortController();
    const scope = AbortSignal.any([lifetime, movieController.signal]);
    const { progress, ...film } = films[index];
    // gotoRegistQuest, gotoRegistBattle and gotoRegistEnd turn RaidHelpView off for the outline's last three chapters.
    if (topic === 1 && index > 0) onRaidHelpUpdate?.(false);
    view.dataset.topic = String(topic);
    menu.inert = true;
    status.hidden = true;
    mountOnboardingTutorial(movies, {
      ...film,
      signal: scope,
      onEnter: progress === undefined ? undefined : () => session.recordLobbyTutorialTopic(progress, { signal: scope }),
      onNext() {
        if (scope.aborted) return;
        if (index + 1 < films.length) play(topic, films, button, index + 1);
        else returnMenu(button);
      },
      onUnavailable(reason) {
        if (!scope.aborted) returnMenu(button, reason === 'progress'
          ? '暫時無法記錄教學進度。' : '暫時無法播放這個主題。');
      },
    });
  }

  async function loadMenu() {
    const response = await fetch(artPath + 'index.json', {
      redirect: 'error', signal: AbortSignal.any([lifetime, AbortSignal.timeout(5000)]),
    });
    if (!response.ok) throw new Error('Tutorial menu unavailable');
    const { layers, buttons, header, films } = await response.json();
    if (lifetime.aborted) return;
    const backdrop = image(layers.background);
    menu.querySelector('.lobby-tutorial-backdrop').append(backdrop);
    placeLayer(title, header.en);
    placeLayer(subtitle, header.tcn);
    const artwork = [backdrop];

    for (let topic = 1; topic <= 14; topic += 1) {
      const { hit, up, over, down, label } = buttons[topic];
      const available = filmsFor(topic, films);
      const button = document.createElement('button');
      button.type = 'button';
      button.id = `lobby-tutorial-topic-${topic}`;
      button.className = 'lobby-tutorial-topic';
      button.dataset.availability = available.length ? 'ready' : topic === 8 ? 'no-op' : 'pending';
      button.setAttribute('aria-label', label.text);
      place(button, hit);
      if (button.dataset.availability === 'pending') {
        button.setAttribute('aria-disabled', 'true');
        button.tabIndex = -1;
      }
      if (available.length) button.addEventListener('click', () => {
        if (!movieController && !drawerOpen() && view.dataset.state === 'ready') play(topic, available, button);
      }, { signal: lifetime });

      const art = document.createElement('span');
      art.className = 'lobby-tutorial-topic-art';
      art.setAttribute('aria-hidden', 'true');
      place(art, hit);
      for (const [state, layer] of Object.entries({ up, over, down })) {
        const stateArt = image(layer);
        stateArt.dataset.buttonState = state;
        art.append(stateArt);
        artwork.push(stateArt);
      }
      const caption = document.createElement('span');
      caption.className = 'lobby-tutorial-topic-label';
      caption.setAttribute('aria-hidden', 'true');
      caption.textContent = label.text;
      caption.style.opacity = label.opacity ?? '';
      placeLayer(caption, label);
      topics.append(button, art, caption);
    }

    const avatar = mountAvatarLayer(menu.querySelector('.avatar-layer'), { session, signal: lifetime, idPrefix: 'lobby-tutorial' });
    void prepareLobbyArt(menu, lifetime);
    await Promise.all([avatar, ...artwork.map(art => art.decode()),
      document.fonts.load('12px "Unlight Tutorial Labels"'), document.fonts.load('10px "Unlight Tutorial Title"')]);
    if (lifetime.aborted) return;
    view.dataset.state = 'ready';
    back.disabled = false;
  }

  return {
    ready: loadMenu(),
    dispose() {
      controller.abort();
      view.remove();
    },
  };
}
