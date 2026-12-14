// QuestView's boss story after a won story Quest, for the full-screen client. The same original pieces and rules as
// source-login/quest-story.js: QuestStoryBGImage's caption movie (each page stops on its "next" seal, a tap moves one
// frame on, btn_skip where the movie has one), then the first character's opening stand slides in and the SC134
// dialogues are read in QuestStoryDialogueImage's balloons. Only the layout is new: the movie's picture band
// (760x445) fills the window without stretching over a blurred copy of itself, the stand and the balloon strip are
// sized for the window, and a tap anywhere advances.
import { BATTLE_CARD_ART } from '/source-login/battle-card.js';
import { burnDialogue, replaceAvatarName, DIALOGUE_FRAME_MS, SPEED } from '/source-login/dialogue-text.js';
import { createFlashMovieInstance, loadFlashMovie } from '/source-login/flash-movie.js';
import { questStoryMovie } from '/source-login/quest-story.js';
import { h } from '../lib/dom.js';
import { layout, onLayout } from '../lib/layout.js';
import { playScene } from '../lib/audio.js';
import { captionTrack, wrapCaption } from './quest-story-caption.js';

const CLIPS = '/source-login/story-anim/';
const FILM_H = 445; // Every caption movie draws its picture in the top 760x445 of the stage.
const TALK = { x: 0, y: 325, w: 620, h: 150 }; // quest_story_talk: both balloons, their tails and the seal.
const TEXT = { x: 89, y: 377, w: 420, h: 98 }; // QuestStoryDialogueImage's DialogueTextField.
const NEXT = { x: 504, y: 400, w: 64, h: 63 };
const QUEST_END_CHARA = 3;
const CAPTION_ZOOM = 1.2; // portrait captions: bitmap pixels to CSS pixels (the lettering is about 14 px high) // Dialogue.QUEST_END_CHARA: the avatar's own line (QuestStoryDialogueImage lights hukidasi_ava).
const DIALOGUE_WAIT = 300 / SPEED;
const sine = (t) => Math.sin(t * Math.PI / 2);

const wait = (ms, signal) => new Promise((resolve) => {
  if (signal.aborted) return resolve();
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

/** Resolves once the story has been read (or skipped) and faded out; at once when the Quest has no movie. */
export async function playFluidQuestStory({ storyNo, dialogues = [], stand, avatarName = '', signal }) {
  const movie = questStoryMovie(storyNo);
  if (!movie || signal.aborted) return;
  const lines = dialogues.map(({ content, type }) => ({ text: replaceAvatarName(content, avatarName), type }));
  let background;
  let talk;
  try {
    [background, talk] = await Promise.all([
      loadFlashMovie(new URL(`${movie}.flm`, new URL(CLIPS, location.href)), { signal }),
      loadFlashMovie(new URL('quest_story_talk.flm', new URL(CLIPS, location.href)), { signal }),
    ]);
  } catch {
    return;
  }
  if (signal.aborted) return;

  const scale = Math.min(2, Math.max(1, devicePixelRatio || 1));
  const canvas = (width, height, cls) => {
    const node = h(`canvas.${cls}`, { 'aria-hidden': 'true' });
    node.width = Math.round(width * scale);
    node.height = Math.round(height * scale);
    return node;
  };

  const ambient = canvas(48, 28, 'qs-ambient');
  const filmCanvas = canvas(760, FILM_H, 'qs-film-canvas');
  const film = h('div.qs-film', null, filmCanvas);
  const talkCanvas = canvas(760, 680, 'qs-talk-canvas');
  Object.assign(talkCanvas.style, { left: `${-TALK.x}px`, top: `${-TALK.y}px` });
  const text = h('p.dialogue-text.qs-text', { 'aria-live': 'polite' });
  const talkNext = h('button.qs-talk-next', { type: 'button', 'aria-label': 'next', hidden: true });
  const talkBox = h('div.qs-talk', { dataset: { shown: 'false' } }, talkCanvas, text, talkNext);
  const at = (node, box) => Object.assign(node.style, { left: `${box.x - TALK.x}px`, top: `${box.y - TALK.y}px`, width: `${box.w}px`, height: `${box.h}px` });
  at(text, TEXT);
  at(talkNext, NEXT);
  const part = stand?.opening;
  const standImage = part?.file ? h('img.qs-stand', { src: BATTLE_CARD_ART + part.file, alt: '', draggable: false }) : null;
  // Portrait: the caption page re-wrapped at full size below the movie (quest-story-caption.js).
  const subtitle = h('div.qs-sub', { 'aria-hidden': 'true', dataset: { shown: 'false' } });
  const scene = h('section.qs', { role: 'dialog', 'aria-label': '劇情', dataset: { state: 'caption', story: String(storyNo) } },
    ambient, film, subtitle, standImage, talkBox);
  document.body.append(scene);
  scene.tabIndex = -1;
  scene.focus({ preventScroll: true });

  const playback = new AbortController();
  const live = AbortSignal.any([signal, playback.signal]);
  const bg = createFlashMovieInstance(background);
  const balloons = createFlashMovieInstance(talk);
  const filmContext = filmCanvas.getContext('2d');
  const talkContext = talkCanvas.getContext('2d');
  const ambientContext = ambient.getContext('2d');
  const avatarBalloon = balloons.child('hukidasi_ava');
  const charaBalloon = balloons.child('hukidasi_chara');
  const nextSeal = balloons.child('btn_next');
  const alpha = (child, value) => { if (child) child.tint = [1, 1, 1, value, 0, 0, 0, 0]; };
  const captions = captionTrack(background);
  let shownCaption = null;
  // The caption bitmap the movie shows now, cut into pieces that fit the phone's width at CAPTION_ZOOM.
  function updateSubtitle() {
    if (layout() !== 'tall' || captions.empty) { subtitle.dataset.shown = 'false'; return; }
    const caption = scene.dataset.state === 'caption' ? captions.at(bg.frame) : null;
    if (caption?.id !== shownCaption) {
      shownCaption = caption?.id ?? null;
      subtitle.replaceChildren();
      if (caption) {
        const room = innerWidth - 24;
        const zoom = Math.min(CAPTION_ZOOM, room / 260);
        const pieces = wrapCaption(caption.image, Math.floor(room / zoom));
        for (const piece of pieces) {
          const node = h('canvas.qs-sub-line');
          node.width = Math.round(piece.w * zoom * scale);
          node.height = Math.round(piece.h * zoom * scale);
          Object.assign(node.style, { width: `${piece.w * zoom}px`, height: `${piece.h * zoom}px` });
          const context = node.getContext('2d');
          context.imageSmoothingQuality = 'high';
          context.drawImage(caption.image, piece.x, piece.y, piece.w, piece.h, 0, 0, node.width, node.height);
          subtitle.append(node);
        }
      }
    }
    subtitle.dataset.shown = String(Boolean(caption));
    subtitle.style.opacity = caption ? String(Math.max(0, Math.min(1, caption.alpha))) : '0';
  }
  for (const child of [avatarBalloon, charaBalloon, nextSeal]) alpha(child, 0);

  // ---- Layout: the film band, the balloon strip and the stand in window pixels --------------------------------
  let filmBox = { left: 0, top: 0, k: 1, cropX: 0 };
  function place() {
    const W = innerWidth;
    const H = innerHeight;
    const mode = layout();
    scene.dataset.layout = mode;
    // Portrait drops the movie's dark side margins (the captions and their seals sit inside x 40-720).
    const cropX = mode === 'tall' ? 40 : 0;
    const filmW = 760 - cropX * 2;
    let k;
    let top;
    if (mode === 'tall') {
      // The captions read in the middle of the screen; the band moves up to make room for the stand and balloons.
      k = W / filmW;
      // With readable captions below it the band sits in the upper part of the screen.
      top = scene.dataset.state !== 'caption' ? Math.max(0, Math.min(H * 0.06, H - FILM_H * k))
        : captions.empty ? (H - FILM_H * k) / 2 : Math.max(0, H * 0.3 - FILM_H * k / 2);
    } else {
      k = Math.min(W / filmW, H / FILM_H);
      top = (H - FILM_H * k) / 2;
    }
    const left = (W - filmW * k) / 2;
    filmBox = { left, top, k, cropX };
    if (mode === 'tall') {
      Object.assign(subtitle.style, { left: '0px', width: `${W}px`, top: `${top + FILM_H * k}px`, height: `${Math.max(0, H - top - FILM_H * k)}px` });
    }
    subtitle.dataset.layout = mode;
    shownCaption = null; // re-wrap for the new width
    Object.assign(film.style, { left: `${left}px`, top: `${top}px`, width: `${filmW * k}px`, height: `${FILM_H * k}px` });
    Object.assign(filmCanvas.style, { width: `${760 * k}px`, height: `${FILM_H * k}px`, left: `${-cropX * k}px` });
    // The balloon strip: along the bottom, as wide as reads comfortably.
    const kt = mode === 'tall' ? Math.min(W / TALK.w, 1.4)
      : mode === 'short' ? Math.min(W * 0.66 / TALK.w, H * 0.36 / TALK.h) : Math.min(W * 0.56 / TALK.w, H * 0.26 / TALK.h);
    const tw = TALK.w * kt;
    const th = TALK.h * kt;
    const bottom = mode === 'tall' ? Math.max(8, H * 0.03) : H * 0.03;
    // Landscape: the strip keeps to the right so its left tail points at the stand.
    const tl = mode === 'tall' ? (W - tw) / 2 : W - tw - W * 0.03;
    Object.assign(talkBox.style, { left: `${tl}px`, top: `${H - bottom - th}px`, width: `${TALK.w}px`, height: `${TALK.h}px`,
      transform: `scale(${kt})` });
    if (standImage && part) {
      // The stand keeps its art proportions; it rises behind the balloon strip from the left.
      let sh = mode === 'tall' ? Math.min(H - top - FILM_H * k * 0.55, H * 0.7) : H * (mode === 'short' ? 0.96 : 0.9);
      // Landscape: the stand stays clear of the text, which starts 89 px into the strip.
      if (mode !== 'tall') sh = Math.min(sh, (tl + 80 * kt - W * 0.02) * part.height / part.width);
      const sw = sh * part.width / part.height;
      Object.assign(standImage.style, { height: `${sh}px`, width: `${sw}px`, top: `${H - sh}px`,
        left: `${mode === 'tall' ? W * 0.02 : Math.max(W * 0.02, tl + 80 * kt - sw)}px` });
    }
  }
  place();
  const stopLayout = onLayout(place, live);
  addEventListener('resize', place);
  live.addEventListener('abort', () => { stopLayout(); removeEventListener('resize', place); }, { once: true });

  // ---- Clock: the movie steps at QuestView's 24 x SPEED frames a second, the tweens on wall time --------------
  let tweens = [];
  const tween = (from, to, duration, delay, apply) => new Promise((resolve) => {
    if (live.aborted) return resolve();
    tweens.push({ from, to, duration, start: performance.now() + delay, apply, resolve });
  });
  let captionsDone;
  const captionEnd = new Promise((resolve) => { captionsDone = resolve; });
  let resolveEnd;
  const ended = new Promise((resolve) => { resolveEnd = resolve; });
  let playing = false;
  let last = performance.now();
  let frame;
  let ambientTick = 0;
  function draw() {
    filmContext.setTransform(1, 0, 0, 1, 0, 0);
    filmContext.clearRect(0, 0, filmCanvas.width, filmCanvas.height);
    bg.draw(filmContext, scale);
    talkContext.setTransform(1, 0, 0, 1, 0, 0);
    talkContext.clearRect(0, 0, talkCanvas.width, talkCanvas.height);
    balloons.draw(talkContext, scale);
    if (ambientTick++ % 6 === 0) ambientContext.drawImage(filmCanvas, 0, 0, ambient.width, ambient.height);
  }
  function tick(now) {
    if (live.aborted) return;
    tweens = tweens.filter((entry) => {
      const t = Math.min(1, Math.max(0, (now - entry.start) / entry.duration));
      entry.apply(entry.from + (entry.to - entry.from) * sine(t));
      if (t >= 1 && now >= entry.start) { entry.resolve(); return false; }
      return true;
    });
    while (now - last >= DIALOGUE_FRAME_MS) {
      last += DIALOGUE_FRAME_MS;
      if (playing) {
        bg.step();
        if (bg.frame === bg.frameCount) { playing = false; captionsDone(); }
      }
    }
    const stopped = captionStopped();
    scene.dataset.wait = stopped ? 'caption' : talkNext.hidden ? '' : 'line';
    const seal = bg.child('btn_next');
    if (seal) seal.buttonState = scene.dataset.hover === 'next' ? 2 : 1;
    draw();
    updateSubtitle();
    frame = requestAnimationFrame(tick);
  }
  live.addEventListener('abort', () => {
    playing = false;
    cancelAnimationFrame(frame);
    for (const entry of tweens) entry.resolve();
    tweens = [];
    captionsDone();
    resolveEnd();
  }, { once: true });

  // ---- Captions ---------------------------------------------------------------------------------------------------
  function captionStopped() {
    return playing && !bg.playing && Boolean(bg.child('btn_next') || bg.child('clic'));
  }
  function advanceCaption() {
    if (!captionStopped()) return false;
    bg.nextFrame();
    if (bg.frame === bg.frameCount) { playing = false; captionsDone(); }
    return true;
  }
  function stagePoint(event) {
    const { left, top, k, cropX } = filmBox;
    return [(event.clientX - left) / k + cropX, (event.clientY - top) / k];
  }
  function skipHit([x, y]) {
    const box = bg.hitBox('btn_skip');
    return box && x > box[0] && x <= box[2] && y >= box[1] && y < box[3];
  }
  scene.addEventListener('pointermove', (event) => {
    const point = stagePoint(event);
    const skip = bg.child('btn_skip');
    const overSkip = Boolean(skip) && skipHit(point);
    if (skip) skip.buttonState = overSkip ? ((event.buttons & 1) ? 4 : 2) : 1;
    scene.dataset.hover = overSkip ? 'skip' : bg.hits('btn_next', ...point) ? 'next' : '';
  });

  // A tap anywhere: the skip button where the movie has one, else the current page or line moves on.
  function press(event) {
    if (live.aborted || scene.dataset.state === 'ending') return;
    if (event && scene.dataset.state === 'caption' && bg.child('btn_skip') && skipHit(stagePoint(event))) {
      playback.abort();
      text.replaceChildren();
      return;
    }
    if (scene.dataset.state === 'caption') advanceCaption();
    else if (!talkNext.hidden) nextLine();
  }
  scene.addEventListener('click', press);
  scene.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); press(null); }
  });

  // ---- Run --------------------------------------------------------------------------------------------------------
  playScene('title'); // bgm.js "quest-story": QuestView#storyTelling plays the title theme.
  film.style.opacity = '0';
  frame = requestAnimationFrame(tick);
  // QuestStoryScene#fadeInThread: the movie fades in over a second, then plays.
  await tween(0, 1, 1000, 100, (value) => { film.style.opacity = String(value); ambient.style.opacity = String(value); });
  if (!live.aborted) {
    last = performance.now();
    playing = true;
    await captionEnd;
  }
  if (!live.aborted) {
    scene.dataset.state = 'dialogue';
    place();
    // bgCaptionFinishHandler: the stand slides in, then the first balloon.
    if (standImage) {
      standImage.style.visibility = 'visible';
      await tween(-1, 0, 1000, 0, (value) => { standImage.style.translate = `${value * 120}% 0`; });
    }
  }
  let index = 0;
  async function show(line, first) {
    const [on, off] = line.type === QUEST_END_CHARA ? [avatarBalloon, charaBalloon] : [charaBalloon, avatarBalloon];
    text.replaceChildren();
    talkBox.dataset.shown = 'true';
    talkBox.dataset.speaker = line.type === QUEST_END_CHARA ? 'avatar' : 'chara';
    if (first) {
      await tween(0, 1, 1000, 100, (value) => alpha(on, value));
      await wait(DIALOGUE_WAIT, live);
    } else {
      await tween(on?.tint?.[3] ?? 0, 1, 300, 10, (value) => alpha(on, value));
      void tween(off?.tint?.[3] ?? 0, 0, 300, 10, (value) => alpha(off, value));
    }
    if (live.aborted) return;
    await burnDialogue(text, line.text, live);
    await tween(0, 1, first ? 1000 : 300, first ? 100 : 10, (value) => alpha(nextSeal, value));
    if (live.aborted) return;
    talkNext.hidden = false;
  }
  function nextLine() {
    if (live.aborted || talkNext.hidden) return;
    talkNext.hidden = true;
    alpha(nextSeal, 0);
    const line = lines[index++];
    if (line?.text.length) void show(line, false);
    else resolveEnd();
  }
  talkNext.addEventListener('click', (event) => { event.stopPropagation(); nextLine(); });
  if (!live.aborted) {
    // getAnimeThread: an empty first line leaves the balloon and its seal hidden, as in the original.
    const first = lines[index++];
    if (first?.text.length) void show(first, true);
    await ended;
  }

  // storyEndFade: the scene fades out in half a second; the quest track comes back.
  const fadeOut = !signal.aborted;
  playback.abort();
  scene.dataset.state = 'ending';
  scene.inert = true;
  playScene('quest');
  if (fadeOut) {
    const animation = scene.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, delay: 400, easing: 'cubic-bezier(.39, .575, .565, 1)', fill: 'forwards' });
    await animation.finished.catch(() => {});
  }
  scene.remove();
}
