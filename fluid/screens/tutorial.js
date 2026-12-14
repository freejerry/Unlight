// Tutorial: TutorialView's fourteen topics (source-login/lobby-tutorial.js) as a responsive list on the original
// tutorial art. The topic films are authored 760x680 movies: they play through source-login/onboarding-tutorial.js,
// unchanged, on a stage fitted to the window, like a cut scene.
import { mountOnboardingTutorial } from '/source-login/onboarding-tutorial.js';
import { renderLobbyAvatar } from '/source-login/lobby-avatar.js';
import { h, clear } from '../lib/dom.js';
import { playScene, sound } from '../lib/audio.js';

const ART = '/source-login/lobby-tutorial-art/';
// Same tables as lobby-tutorial.js: topic 1 is the onboarding outline, 8 has no film, the rest record progress.
const OUTLINE = [{ chapter: 0 }, ...[1, 2, 3].map(chapter => ({ chapter, progress: chapter }))];
const PROGRESS = { 2: 4, 3: 5, 4: 6, 7: 8, 9: 9, 10: 10, 11: 11, 12: 12, 13: 13, 14: 14 };
const MOVIE = [760, 680];

function filmsFor(topic, films) {
  if (topic === 1) return OUTLINE;
  const manifest = films?.[topic];
  if (topic === 8 || typeof manifest !== 'string' || !/^[a-z\d][a-z\d._-]*\.json$/i.test(manifest)) return [];
  return [{ topicManifest: manifest, progress: PROGRESS[topic] }];
}

// The diamond wallpaper of background.png repeats every 16x32 pixels: one period becomes the screen's tile.
async function wallpaper(image) {
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = 16;
  canvas.height = 32;
  canvas.getContext('2d').drawImage(image, 304, 304, 16, 32, 0, 0, 16, 32);
  return canvas.toDataURL('image/png');
}

// The butler standing on the left of background.png, lifted off the wallpaper: a flood fill from the crop's edge
// clears the light neutral greys of the diamonds and the band, and stops at the figure's black outline.
const BUTLER = [24, 44, 122, 488];
function butler(image) {
  const [x, y, width, height] = BUTLER;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  context.drawImage(image, x, y, width, height, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height);
  const data = pixels.data;
  const wall = at => {
    const r = data[at], g = data[at + 1], b = data[at + 2];
    return Math.max(r, g, b) - Math.min(r, g, b) < 14 && r + g + b > 240;
  };
  const seen = new Uint8Array(width * height);
  const stack = [];
  for (let i = 0; i < width; i += 1) stack.push(i, (height - 1) * width + i);
  for (let j = 0; j < height; j += 1) stack.push(j * width, j * width + width - 1);
  while (stack.length) {
    const index = stack.pop();
    if (seen[index]) continue;
    seen[index] = 1;
    if (!wall(index * 4)) continue;
    data[index * 4 + 3] = 0;
    const px = index % width;
    if (px > 0) stack.push(index - 1);
    if (px < width - 1) stack.push(index + 1);
    if (index >= width) stack.push(index - width);
    if (index < width * (height - 1)) stack.push(index + width);
  }
  context.putImageData(pixels, 0, 0);
  return canvas.toDataURL('image/png');
}

export function mountTutorial(host, { signal, app }) {
  const session = app.session;
  playScene('tutorial'); // TutorialView#show: LobbyCtrl.playBGM(BGM_ID_TUTORIAL)
  const list = h('div.t-topics', { role: 'list' });
  const status = h('p.t-status', { role: 'status', hidden: true });
  const avatar = h('canvas.t-avatar', { width: 290, height: 450, 'aria-hidden': 'true' });
  const root = h('div.tutorial', null,
    h('header.s-head', null,
      h('button.btn.ghost.s-back', { type: 'button', on: { click: () => { sound('click'); app.go('lobby'); } } }, '‹ 大廳'),
      h('h1.s-title.display', null, 'Tutorial', h('small', null, '遊戲教學')), h('span.spacer')),
    h('main.t-main', null,
      h('figure.t-butler', { 'aria-hidden': 'true' }, h('span.t-butler-art')),
      h('section.t-panel', null,
        h('div.t-welcome', null, h('span.t-face', { 'aria-hidden': 'true' }),
          h('p', null, '歡迎光臨。', h('br'), '若是有什麼不明白的地方，請務必告訴我。')),
        list, status),
      h('figure.t-me', { 'aria-hidden': 'true' }, avatar)));
  host.append(root);
  const image = new Image();
  image.src = ART + 'background.png';
  void wallpaper(image).then(url => {
    if (signal.aborted) return;
    root.style.setProperty('--tile', `url("${url}")`);
    root.style.setProperty('--butler', `url("${butler(image)}")`);
  }).catch(() => {});
  void renderLobbyAvatar(avatar, session?.initialData?.avatar?.equippedPartIds ?? [],
    { signal, fadeOnly: true }).catch(() => {});

  let player = null;
  function play(topic, films, button, index = 0) {
    if (signal.aborted) return;
    player?.close(false);
    const controller = new AbortController();
    const scope = AbortSignal.any([signal, controller.signal]);
    const stage = h('div.t-stage#lobby-tutorial', { style: { width: `${MOVIE[0]}px`, height: `${MOVIE[1]}px` } });
    const close = h('button.btn.t-close', { type: 'button', 'aria-label': '結束教學',
      on: { click: () => { sound('back'); finish(); } } }, '✕ 結束');
    const overlay = h('div.t-player', { role: 'dialog', 'aria-label': list.children[topic - 1]?.textContent ?? '教學' }, stage, close);
    root.append(overlay);
    const fit = () => {
      const { width, height } = overlay.getBoundingClientRect();
      const k = Math.min(width / MOVIE[0], height / MOVIE[1]);
      stage.style.transform = `translate(${(width - MOVIE[0] * k) / 2}px, ${(height - MOVIE[1] * k) / 2}px) scale(${k})`;
    };
    const observer = new ResizeObserver(fit);
    observer.observe(overlay);
    fit();
    const finish = (message = '') => {
      player?.close(true, message);
    };
    player = {
      close(toMenu, message = '') {
        controller.abort();
        observer.disconnect();
        overlay.remove();
        player = null;
        if (!toMenu) return;
        status.textContent = message;
        status.hidden = !message;
        button.focus({ preventScroll: true });
      },
    };
    const { progress, ...film } = films[index];
    status.hidden = true;
    mountOnboardingTutorial(stage, {
      ...film,
      signal: scope,
      onEnter: progress === undefined ? undefined : () => session.recordLobbyTutorialTopic(progress, { signal: scope }),
      onNext() {
        if (scope.aborted) return;
        if (index + 1 < films.length) play(topic, films, button, index + 1);
        else finish();
      },
      onUnavailable(reason) {
        if (!scope.aborted) finish(reason === 'progress' ? '暫時無法記錄教學進度。' : '暫時無法播放這個主題。');
      },
    });
  }

  async function load() {
    const response = await fetch(ART + 'index.json', { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
    if (!response.ok) throw new Error('Tutorial menu unavailable');
    const { buttons, films } = await response.json();
    if (signal.aborted) return;
    clear(list);
    for (let topic = 1; topic <= 14; topic += 1) {
      const { up, over, label } = buttons[topic];
      const available = filmsFor(topic, films);
      const upArt = h('img.up', { src: ART + up.file, alt: '' });
      const overArt = h('img.over', { src: ART + over.file, alt: '' });
      const button = h('button.t-topic', { type: 'button', role: 'listitem', disabled: !available.length,
        dataset: { topic: String(topic) },
        on: { click: () => { if (player) return; sound('click'); play(topic, available, button); } } },
        upArt, overArt, h('span', null, label.text));
      list.append(button);
    }
  }
  void load().catch(() => {
    if (signal.aborted) return;
    status.textContent = '暫時無法開啟教學。';
    status.hidden = false;
  });

  signal.addEventListener('abort', () => {
    player?.close(false);
    root.remove();
  }, { once: true });
}
