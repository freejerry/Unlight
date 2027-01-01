import { viewportRect } from './stage-zoom.js';
import { mountAvatarLayer } from './avatar-layer.js';
import { mountOnboardingTutorial } from './onboarding-tutorial.js';
import { focusForKeyboard } from './input-focus.js';
import { currentLanguage } from './i18n.js';
import { battleOverviewEnd, mountBattleFlow, renderBattleFlowChoice } from './tutorial-battle-flow.js';

const artPath = '/source-login/lobby-tutorial-art/';
const reflowArt = '/fluid2/lobby-tutorial-reflow/';
const outline = [{ chapter: 0 }, ...[1, 2, 3].map(chapter => ({ chapter, progress: chapter }))];
const topicProgress = { 2: 4, 3: 5, 4: 6, 7: 8, 9: 9, 10: 10, 11: 11, 12: 12, 13: 13, 14: 14 };
const topicGroups = [
  ['遊戲入門', [1, 7, 9, 8]],
  ['戰鬥與對戰', [2, 3, 5, 4, 6, 11]],
  ['卡牌與道具', [10, 12, 13, 14]],
];
const fullScene = [0, 0, 760, 680];
const sceneContent = [0, 32, 760, 624];
const battleIntroBounds = [0, 32, 760, 524];
const battleFooterTop = 630;
const battleReturnLabel = '返回戰鬥教學';
const swapOverview = {
  openingStop: 17,
  overviewEnd: 51,
  // Draw, move, attack, defense, and arrows on the original timeline.
  panelTrack: [
    [1, 0, 0, 0, 0, 0],
    [18, 64, 64, 64, 64, 0],
    [19, 128, 128, 128, 128, 0],
    [20, 192, 192, 192, 192, 0],
    [21, 256, 256, 256, 256, 256],
    [32, 192, 256, 192, 192, 256],
    [33, 128, 256, 128, 128, 77],
    [34, 64, 256, 64, 64, 77],
  ],
};
const battleFilms = {
  'chapter-3.json': { frameOffset: 0, openingStop: 59, panelReveal: 50, returnLabel: battleReturnLabel },
  'topic-2.json': { frameOffset: 24, openingStop: 27, panelReveal: 28, returnLabel: '返回戰鬥教學選單' },
  'topic-3.json': swapOverview,
};
const battleReturnText = { zh: battleReturnLabel, en: 'Back to battle tutorial', ja: '戦闘チュートリアルに戻る' };
const battleReturnCaption = { zh: '返回', en: 'Back', ja: 'モドル' };
const chapterLabels = ['世界', '遊戲的進行方式', '任務的進行方式', '戰鬥的進行方式'];
const brawFilms = new Set([
  'index.json', 'chapter-2.json', 'chapter-4.json', 'topic-7.json', 'topic-9.json',
  'topic-10.json', 'topic-11.json', 'topic-12.json', 'topic-13.json', 'topic-14.json',
]);
const outlineGuideFilms = new Set(['index.json', 'chapter-4.json']);
const openingDemos = {
  'topic-10.json': { 31: [8, 40, 512, 452] },
};

function containsTarget([left, top, width, height], [x, y, w, h]) {
  return x >= left && y >= top && x + w <= left + width && y + h <= top + height;
}

function isBattleOverview(battle, frame) {
  return battle !== undefined && frame >= battle.openingStop
    && frame <= (battle.overviewEnd ?? battleOverviewEnd - battle.frameOffset);
}

function battleOverviewArt(battle, frame, language, moving) {
  const box = { x: 0, y: 32, width: 760, height: 528 };
  const scene = (file) => ({ ...box, file });
  const blank = scene('battle-flow-27.webp');
  if (battle === swapOverview) {
    const actor = file => ({ x: 580, y: 155, width: 180, height: 140, file });
    return {
      path: reflowArt,
      // In motion the original held sprite takes over at frame 34.
      still: !moving && frame >= 34 ? actor(`change-overview-${frame}.webp`) : blank,
      motion: frame === 34 ? actor('change-overview-entry.webp') : blank,
      holdLayers: [],
    };
  }
  const standalone = battle.frameOffset !== 0;
  if (standalone && frame === battle.openingStop) {
    return { path: reflowArt, still: blank, motion: blank };
  }
  const sharedFrame = frame + battle.frameOffset;
  const stem = `outline-battle-${language}-${sharedFrame}`;
  const withFairy = sharedFrame <= 84;
  const arrows = scene(`${stem}-hold.webp`);
  return {
    path: reflowArt,
    still: standalone && withFairy ? arrows : scene(`${stem}.webp`),
    motion: scene(standalone && frame === 35 ? 'battle-flow-35-motion.webp' : `${stem}-motion.webp`),
    // Only the outline has a separately animated fairy on the diagram.
    holdLayers: !standalone && withFairy ? [{ ...arrows, depth: 21 }] : undefined,
  };
}

function labelBattleReturn(button, language) {
  const label = button.ownerDocument.createElement('span');
  label.textContent = battleReturnCaption[language] ?? battleReturnCaption.zh;
  button.replaceChildren(label);
  button.lang = language === 'zh' ? 'zh-Hant' : language;
  button.setAttribute('aria-label', battleReturnText[language] ?? battleReturnLabel);
  button.setAttribute('data-i18n-skip', '');
}

function filmsFor(topic, films) {
  if (topic === 1) return outline;
  const topicManifest = films?.[topic];
  if (topic === 8 || typeof topicManifest !== 'string' || !/^[a-z\d][a-z\d._-]*\.json$/i.test(topicManifest)) return [];
  return [{ topicManifest, progress: topicProgress[topic] }];
}

export function mountTutorial(host, { session, signal, onBack, onRaidHelpUpdate, onComplete }) {
  const registration = typeof onComplete === 'function';
  const controller = new AbortController();
  const lifetime = AbortSignal.any([signal, controller.signal]);
  const view = document.createElement('section');
  view.id = 'lobby-tutorial';
  view.dataset.state = 'loading';
  view.dataset.topic = 'menu';
  view.setAttribute('aria-label', '遊戲教學');
  view.innerHTML = `
    <div class="avatar-layer"></div>
    <button id="lobby-tutorial-back" class="avatar-topbar-back" type="button" aria-label="返回大廳" disabled></button>
    <section class="lobby-tutorial-menu" aria-labelledby="lobby-tutorial-title">
      <header class="lobby-tutorial-heading">
        <h1 id="lobby-tutorial-title" tabindex="-1"><span lang="en">Tutorial</span> <span class="lobby-tutorial-title-local">遊戲教學</span></h1>
      </header>
      <img class="lobby-tutorial-guide" src="/source-login/lobby-achievement-art/braw.png" alt="" width="99" height="248" draggable="false">
      <div class="lobby-tutorial-topics" role="group" aria-label="教學主題"></div>
      <p class="lobby-tutorial-status" role="status" hidden></p>
    </section>
    <section class="lobby-tutorial-movies" aria-labelledby="lobby-tutorial-movie-title" data-frame-keep hidden>
      <h2 id="lobby-tutorial-movie-title" class="sr-only" tabindex="-1"></h2>
      <div class="lobby-tutorial-demonstration">
        <div class="lobby-tutorial-battle-footer" hidden>
          <button class="lobby-tutorial-battle-return lobby-tutorial-battle-end" type="button" hidden></button>
        </div>
        <div class="lobby-tutorial-demo-window">
          <div class="lobby-tutorial-player"></div>
        </div>
        <img class="lobby-tutorial-scene-guide" src="${reflowArt}outline-braw.webp" alt="" width="115" height="486" draggable="false" hidden>
        <p class="lobby-tutorial-scene-caption sr-only" aria-live="polite" data-i18n-skip></p>
      </div>
      <div class="lobby-tutorial-dialogue-box" hidden>
        <div class="lobby-tutorial-speaker">
          <img alt="" draggable="false">
          <span class="sr-only"></span>
        </div>
        <div class="lobby-tutorial-dialogue-copy" aria-live="polite">
          <p class="lobby-tutorial-lesson-dialogue" data-i18n-skip></p>
        </div>
        <div class="lobby-tutorial-dialogue-actions">
          <button class="lobby-tutorial-lesson-next" type="button" hidden>下一步</button>
          <button class="lobby-tutorial-lesson-finish" type="button" hidden>
            <span class="lobby-tutorial-finish-box" aria-hidden="true">
              <span class="onboarding-tutorial-button-art"></span>
            </span>
          </button>
        </div>
      </div>
    </section>
    <div class="lobby-tutorial-load-error" hidden>
      <p role="status"></p>
      <div>
        <button type="button">再試一次</button>
        <button type="button">進入大廳</button>
      </div>
    </div>`;
  host.append(view);
  lifetime.addEventListener('abort', () => view.remove(), { once: true });

  const menu = view.querySelector('.lobby-tutorial-menu');
  const movies = view.querySelector('.lobby-tutorial-movies');
  const movieTitle = view.querySelector('#lobby-tutorial-movie-title');
  const dialogue = view.querySelector('.lobby-tutorial-lesson-dialogue');
  const dialogueBox = view.querySelector('.lobby-tutorial-dialogue-box');
  const dialogueCopy = view.querySelector('.lobby-tutorial-dialogue-copy');
  const speaker = view.querySelector('.lobby-tutorial-speaker img');
  const speakerName = view.querySelector('.lobby-tutorial-speaker span');
  const primary = view.querySelector('.lobby-tutorial-lesson-next');
  const finishButton = view.querySelector('.lobby-tutorial-lesson-finish');
  const finishBox = finishButton.firstElementChild;
  const finishArt = finishBox.firstElementChild;
  const demo = view.querySelector('.lobby-tutorial-demonstration');
  const battleFooter = view.querySelector('.lobby-tutorial-battle-footer');
  const battleEnd = view.querySelector('.lobby-tutorial-battle-end');
  const demoWindow = view.querySelector('.lobby-tutorial-demo-window');
  const sceneGuide = view.querySelector('.lobby-tutorial-scene-guide');
  const sceneCaption = view.querySelector('.lobby-tutorial-scene-caption');
  const player = view.querySelector('.lobby-tutorial-player');
  const avatarLayer = view.querySelector('.avatar-layer');
  const topics = view.querySelector('.lobby-tutorial-topics');
  const status = view.querySelector('.lobby-tutorial-status');
  const back = view.querySelector('#lobby-tutorial-back');
  const loadError = view.querySelector('.lobby-tutorial-load-error');
  const [retry, leave] = loadError.querySelectorAll('button');
  let dialogueByFilm = {};
  const preparedArt = new Map();
  let sceneBounds = fullScene;
  let playback;
  let advanceFromBackdrop = false;
  let movieController;
  let topicButton;
  let retryChapter;

  const avatar = registration ? null : mountAvatarLayer(avatarLayer, {
    session, signal: lifetime, idPrefix: 'lobby-tutorial', statusLayout: 'top', statusOnly: true, navigation: [back],
  });
  if (registration) {
    menu.hidden = true;
    avatarLayer.hidden = true;
    back.hidden = true;
    retry.addEventListener('click', () => play(1, outline, retryChapter), { signal: lifetime });
    leave.addEventListener('click', onComplete, { signal: lifetime });
  }

  function setSceneBounds(bounds) {
    sceneBounds = bounds;
    demo.style.setProperty('--tutorial-scene-aspect', `${bounds[2]} / ${bounds[3]}`);
  }

  function fitMovie() {
    const { width: availableWidth, height: availableHeight } = viewportRect(demo);
    if (!availableWidth || !availableHeight) return;
    const [x, y, width, height] = sceneBounds;
    const scale = Math.min(availableWidth / width, availableHeight / height);
    const left = (availableWidth - width * scale) / 2 - x * scale;
    const top = (availableHeight - height * scale) / 2 - y * scale;
    const finishWidth = finishButton.hidden ? 0 : viewportRect(finishBox).width;
    demoWindow.style.inlineSize = `${width * scale}px`;
    demoWindow.style.blockSize = `${height * scale}px`;
    player.style.transform = `translate(${-x * scale}px, ${-y * scale}px) scale(${scale})`;
    if (!battleFooter.hidden) {
      battleFooter.style.top = `${top + battleFooterTop * scale}px`;
      battleFooter.style.setProperty('--battle-footer-height', `${(fullScene[3] - battleFooterTop) * scale}px`);
    }
    if (finishWidth) finishArt.style.setProperty('--finish-art-scale', String(finishWidth / 81));
    if (!sceneGuide.hidden) sceneGuide.style.blockSize = `${scale * 486 * .95}px`;
    movies.style.backgroundSize = `${95 * scale}px ${32 * scale}px`;
    movies.style.backgroundPosition = `${left}px ${top}px`;
  }

  const fit = new ResizeObserver(fitMovie);
  fit.observe(demo);
  lifetime.addEventListener('abort', () => fit.disconnect(), { once: true });

  primary.addEventListener('click', () => playback?.advance(), { signal: lifetime });
  finishButton.addEventListener('click', () => playback?.finish(), { signal: lifetime });
  battleEnd.addEventListener('click', () => playback?.advance(), { signal: lifetime });
  demo.addEventListener('click', event => {
    if (advanceFromBackdrop && !event.target.closest('button')) playback?.advance();
  }, { signal: lifetime });

  function illustrationFor(file, frame, language) {
    const illustration = dialogueByFilm[file]?.[frame]?.illustration
      ?? (file === 'topic-9.json' ? dialogueByFilm['chapter-2.json']?.[frame]?.illustration : undefined);
    return illustration?.localized?.[language] ?? illustration;
  }

  async function prepareDialogueArt(file, frame) {
    const record = dialogueByFilm[file]?.[frame];
    const film = file.slice(0, -5);
    const strips = (record?.patches ?? []).map(([page, x, y, top, height]) => ({
      url: `${reflowArt}${film}-${page}.webp`, x, y, top, height, left: 0, width: 760, depth: record.depth,
    }));
    if (record?.badgePatch) {
      const [y, left, top, width, height, depth] = record.badgePatch;
      strips.push({ url: `${reflowArt}${film}-badges.webp`, x: 0, y, top, height, left, width, depth, badges: true });
    }
    if (illustrationFor(file, frame) || isBattleOverview(battleFilms[file], frame)) return strips.filter(strip => strip.badges);
    try {
      await Promise.all(strips.map(({ url }) => {
        if (!preparedArt.has(url)) {
          const image = new Image();
          image.src = url;
          preparedArt.set(url, image.decode().catch(error => {
            preparedArt.delete(url);
            throw error;
          }));
        }
        return preparedArt.get(url);
      }));
      return strips;
    } catch {
      return [];
    }
  }

  function drawDialogueArt(layer, strips) {
    layer.replaceChildren(...strips.map(({ url, x, y, top, height, left, width, depth }) => {
      const strip = document.createElement('span');
      strip.style.left = `${left}px`;
      strip.style.top = `${top}px`;
      strip.style.width = `${width}px`;
      strip.style.height = `${height}px`;
      strip.style.zIndex = String(depth);
      strip.style.backgroundImage = `url("${url}")`;
      strip.style.backgroundPosition = `-${x}px -${y}px`;
      return strip;
    }));
  }

  function renderStep(step, file, cleanedScene, chapterTrack) {
    const { frame, ready, targets, canAdvance, advanceOnStage, advanceLabel, finish, nextArt, stepArt = [] } = step;
    const focus = document.activeElement;
    const focusedAction = focus === primary || focus === finishButton || focus === battleEnd;
    const record = dialogueByFilm[file]?.[frame];
    const lang = currentLanguage();
    const illustration = illustrationFor(file, frame, lang);
    const caption = record?.copy[lang] ?? record?.copy.ja ?? record?.copy.zh;
    const battleIntro = file === 'chapter-3.json' && frame <= 34;
    const battle = battleFilms[file];
    const battleOverview = isBattleOverview(battle, frame);
    const inset = openingDemos[file]?.[frame];
    const beforeDialogue = record && [0, 32, 760, record.band[0] - 32];
    const canCropDialogue = record?.band[1] >= 655 && targets.every(hit => containsTarget(beforeDialogue, hit));
    const canSeparate = !battleIntro && Boolean(caption
      && (battleOverview || canCropDialogue || stepArt.some(strip => !strip.badges)));
    const inBattleBranch = canSeparate && Boolean(battle?.returnLabel) && frame + battle.frameOffset > battleOverviewEnd;
    const returnOnAdvance = inBattleBranch && advanceLabel === battle.returnLabel;
    movies.toggleAttribute('data-dialogue-top', inBattleBranch);
    battleFooter.hidden = !inBattleBranch;
    battleEnd.hidden = !returnOnAdvance || !canAdvance;
    dialogueBox.hidden = !canSeparate;
    sceneGuide.hidden = !(illustration && outlineGuideFilms.has(file));
    demo.toggleAttribute('data-battle-overview', canSeparate && battleOverview);
    demo.toggleAttribute('data-battle-overview-entering', canSeparate && battleOverview && frame === battle.openingStop && !ready);
    const sceneText = battleIntro && ready ? caption ?? '' : '';
    if (sceneCaption.textContent !== sceneText) sceneCaption.textContent = sceneText;
    let bounds = canSeparate && targets.every(hit => containsTarget(sceneContent, hit)) ? sceneContent : fullScene;
    if (battleIntro) {
      bounds = battleIntroBounds;
    } else if (inBattleBranch) {
      bounds = fullScene;
    } else if (canSeparate && canCropDialogue) {
      bounds = inset && targets.every(hit => containsTarget(inset, hit)) ? inset : beforeDialogue;
    }
    setSceneBounds(bounds);

    const bottom = sceneBounds[1] + sceneBounds[3];
    const visibleStrips = stepArt.filter(strip => {
      const { top, height, badges } = strip;
      if (top >= bottom || top + height <= sceneBounds[1]) return false;
      if (badges) return true;
      return canSeparate && !battleOverview && (!ready || top < record.band[1] && top + height > record.band[0]);
    });
    drawDialogueArt(cleanedScene, illustration || battleOverview ? [] : visibleStrips);
    const engine = cleanedScene.parentElement;
    const ambient = engine.querySelector('.onboarding-tutorial-ambience');
    if (illustration?.ambient) {
      const [x, y, scale] = illustration.ambient;
      ambient.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    } else {
      ambient.style.removeProperty('transform');
    }
    engine.toggleAttribute('data-reflowed-dialogue', canSeparate);
    engine.querySelector('#onboarding-tutorial-continue').tabIndex = canSeparate ? -1 : 0;

    const badgeStrip = visibleStrips.find(strip => strip.badges);
    const badges = badgeStrip ? record.badges : [];
    const badgePositions = illustration ? badges.map(([index, , active]) => [index, 272 + index * 72, active]) : badges;
    const badgeKey = JSON.stringify(badgePositions);
    if (chapterTrack.dataset.layout !== badgeKey) {
      chapterTrack.dataset.layout = badgeKey;
      chapterTrack.replaceChildren(...badgePositions.map(([index, center, active]) => {
        const badge = document.createElement('li');
        badge.style.left = `${center}px`;
        if (active) badge.setAttribute('aria-current', 'step');
        badge.textContent = chapterLabels[index];
        return badge;
      }));
    }
    chapterTrack.hidden = badges.length === 0;
    chapterTrack.style.zIndex = badgeStrip?.depth ?? '';

    const text = canSeparate ? caption : '';
    if (dialogue.textContent !== text) {
      dialogue.textContent = text;
      dialogueCopy.scrollTop = 0;
    }

    primary.hidden = !canSeparate || returnOnAdvance || (ready ? !canAdvance : primary.hidden);
    primary.setAttribute('aria-disabled', String(!canAdvance));
    if (canAdvance && nextArt) primary.style.setProperty('--lesson-button-image', `url("${nextArt}")`);
    else primary.style.removeProperty('--lesson-button-image');
    advanceFromBackdrop = Boolean(advanceOnStage);

    const finishInDialogue = Boolean(canSeparate && finish?.art.childElementCount && !containsTarget(sceneBounds, finish.hit));
    engine.toggleAttribute('data-finish-in-dialogue', finishInDialogue);
    finishButton.hidden = !finishInDialogue;
    if (finishInDialogue) {
      finishArt.replaceChildren(...Array.from(finish.art.children, layer => layer.cloneNode(true)));
      finishButton.setAttribute('aria-label', finish.label);
    }
    if (focusedAction && focus.hidden) {
      const sceneAction = engine.querySelector('.onboarding-tutorial-choices button:not([hidden]):enabled');
      focusForKeyboard(!primary.hidden ? primary : !battleEnd.hidden && !battleEnd.disabled ? battleEnd
        : sceneAction ?? (!finishButton.hidden ? finishButton : movieTitle));
    }
    fitMovie();
  }

  function returnMenu(message = '') {
    // TutorialView.exitMovieHandler turns RaidHelpView back on when a movie leaves for the topic list.
    onRaidHelpUpdate?.(true);
    movieController?.abort();
    movieController = undefined;
    view.dataset.topic = 'menu';
    movies.hidden = true;
    playback = undefined;
    advanceFromBackdrop = false;
    avatarLayer.hidden = false;
    menu.hidden = false;
    back.hidden = false;
    status.textContent = message;
    status.hidden = !message;
    focusForKeyboard(topicButton);
    topicButton = undefined;
  }

  back.addEventListener('click', () => {
    if (!lifetime.aborted && !movieController && !back.disabled) onBack();
  }, { signal: lifetime });

  function play(topic, films, index = 0) {
    if (lifetime.aborted) return;
    movieController?.abort();
    movieController = new AbortController();
    const scope = AbortSignal.any([lifetime, movieController.signal]);
    const { progress, ...film } = films[index];
    // gotoRegistQuest, gotoRegistBattle and gotoRegistEnd turn RaidHelpView off for the outline's last three chapters.
    if (topic === 1 && index > 0) onRaidHelpUpdate?.(false);
    view.dataset.topic = String(topic);
    menu.hidden = true;
    avatarLayer.hidden = true;
    back.hidden = true;
    loadError.hidden = true;
    movies.hidden = false;
    movieTitle.textContent = topicButton?.querySelector('.lobby-tutorial-topic-name').textContent ?? '遊戲教學';
    advanceFromBackdrop = false;
    dialogueBox.hidden = true;
    sceneGuide.hidden = true;
    sceneCaption.textContent = '';
    primary.hidden = true;
    finishButton.hidden = true;
    movies.removeAttribute('data-dialogue-top');
    battleFooter.hidden = true;
    battleEnd.hidden = true;
    demo.removeAttribute('data-battle-overview');
    demo.removeAttribute('data-battle-overview-entering');
    setSceneBounds(fullScene);
    fitMovie();
    const file = film.topicManifest ?? (film.chapter === 0 ? 'index.json' : `chapter-${film.chapter + 1}.json`);
    const language = currentLanguage();
    const battle = battleFilms[file];
    if (battle?.returnLabel) labelBattleReturn(battleEnd, language);
    const isBraw = brawFilms.has(file);
    speaker.src = reflowArt + (isBraw ? 'braw.png' : 'flam.png');
    speakerName.textContent = isBraw ? '布勞' : '弗拉姆';
    const cleanedScene = document.createElement('div');
    cleanedScene.className = 'lobby-tutorial-dialogue-art';
    cleanedScene.setAttribute('aria-hidden', 'true');
    const chapterTrack = document.createElement('ol');
    chapterTrack.className = 'lobby-tutorial-chapters';
    chapterTrack.setAttribute('aria-label', '教學章節');
    chapterTrack.hidden = true;
    const hasNextChapter = index + 1 < films.length;
    let playBattleFlow;
    playback = mountOnboardingTutorial(player, {
      ...film,
      signal: scope,
      onEnter: progress === undefined ? undefined : () => {
        if (registration) session.recordAvatarTutorialChapter(progress, { signal: scope });
        else session.recordLobbyTutorialTopic(progress, { signal: scope });
      },
      prepareStepArt: frame => prepareDialogueArt(file, frame),
      sceneArt: (frame, moving) => {
        const illustration = illustrationFor(file, frame, language);
        if (illustration) {
          const { box: [x, y, width, height], still, motion } = illustration;
          return {
            path: reflowArt,
            still: { x, y, width, height, file: still },
            motion: { x, y, width, height, file: motion },
          };
        }
        return isBattleOverview(battle, frame) ? battleOverviewArt(battle, frame, language, moving) : null;
      },
      renderChoiceArt: battle?.returnLabel ? (name, art, choice) => {
        if (name !== 'return') return renderBattleFlowChoice(name, art, language);
        choice.classList.add('lobby-tutorial-battle-return');
        labelBattleReturn(choice, language);
        battleFooter.append(choice);
        scope.addEventListener('abort', () => choice.remove(), { once: true });
        return true;
      } : undefined,
      onStep: step => renderStep(step, file, cleanedScene, chapterTrack),
      onTimeline: (...args) => playBattleFlow?.(...args),
      onNext() {
        if (scope.aborted) return;
        if (hasNextChapter) play(topic, films, index + 1);
        else if (registration) onComplete();
        else returnMenu();
      },
      onUnavailable(reason) {
        if (scope.aborted) return;
        const message = reason === 'progress' ? '暫時無法記錄教學進度。' : '暫時無法播放這個主題。';
        if (!registration) return returnMenu(message);
        movieController.abort();
        retryChapter = index;
        movies.hidden = true;
        loadError.querySelector('p').textContent = message;
        loadError.hidden = false;
        focusForKeyboard(retry);
      },
    });
    player.firstElementChild.append(cleanedScene, chapterTrack);
    if (battle) playBattleFlow = mountBattleFlow(player, language, scope, battle);
    focusForKeyboard(movieTitle);
  }

  function loadDialogue() {
    return fetch('/fluid2/lobby-tutorial-dialogue.json', {
      redirect: 'error', signal: AbortSignal.any([lifetime, AbortSignal.timeout(5000)]),
    }).then(response => response.ok ? response.json() : {}).catch(() => ({}));
  }

  async function loadMenu() {
    const response = await fetch(artPath + 'index.json', {
      redirect: 'error', signal: AbortSignal.any([lifetime, AbortSignal.timeout(5000)]),
    });
    if (!response.ok) throw new Error('Tutorial menu unavailable');
    const dialogueResponse = loadDialogue();
    const { buttons, films } = await response.json();
    if (lifetime.aborted) return;

    for (const [index, [heading, group]] of topicGroups.entries()) {
      const section = document.createElement('section');
      section.className = 'message-plate lobby-tutorial-group';
      const title = document.createElement('h2');
      title.textContent = heading;
      title.id = `lobby-tutorial-group-${index + 1}`;
      section.setAttribute('aria-labelledby', title.id);

      const list = document.createElement('div');
      list.className = 'message-plate-body lobby-tutorial-lessons';
      for (const topic of group) {
        const { label } = buttons[topic];
        const available = filmsFor(topic, films);
        const button = document.createElement('button');
        button.type = 'button';
        button.id = `lobby-tutorial-topic-${topic}`;
        button.className = 'lobby-tutorial-topic';
        button.disabled = available.length === 0;

        const name = document.createElement('span');
        name.className = 'lobby-tutorial-topic-name';
        name.textContent = label.text;
        button.append(name);
        if (button.disabled) {
          const unavailable = document.createElement('small');
          unavailable.textContent = '尚未開放';
          button.append(unavailable);
        } else {
          button.addEventListener('click', () => {
            if (movieController || view.dataset.state !== 'ready') return;
            topicButton = button;
            play(topic, available);
          }, { signal: lifetime });
        }
        list.append(button);
      }
      section.append(title, list);
      topics.append(section);
    }

    [dialogueByFilm] = await Promise.all([dialogueResponse, avatar]);
    if (lifetime.aborted) return;
    view.dataset.state = 'ready';
    back.disabled = false;
  }

  async function startRegistration() {
    dialogueByFilm = await loadDialogue();
    if (lifetime.aborted) return;
    view.dataset.state = 'ready';
    play(1, outline);
  }

  return {
    ready: registration ? startRegistration() : loadMenu(),
    dispose: () => controller.abort(),
  };
}
