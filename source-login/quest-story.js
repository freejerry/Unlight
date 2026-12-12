import { BATTLE_CARD_ART } from './battle-card.js';
import { burnDialogue, createDialogueText, DIALOGUE_FRAME_MS, replaceAvatarName, SPEED } from './dialogue-text.js';
import { createStackedVideo, loadStackedVideo } from './stacked-video.js';

// QuestStoryBGImage.BG_URL_SET, indexed by Quest#storyNo. The gaps (5, 8) name movies the client never had.
const STORY_MOVIES = [
  'quest_story_a', 'quest_story_b', 'quest_story_c', 'quest_story_d', 'quest_story_e', 'quest_story_f',
  'quest_story_g', 'quest_story_g', 'eventstory_01_a', 'eventstory_01_b', 'eventstory_01_c', 'eventstory_01_d',
  'eventstory_00_a', 'eventstory_00_b', 'eventstory_00_c', 'eventstory_02_a', 'eventstory_02_b', 'eventstory_02_c',
  'eventstory_03_a', 'eventstory_03_b', 'eventstory_03_c', 'eventstory_04_a', 'eventstory_04_b', 'eventstory_04_c',
  'eventstory_05_a', 'eventstory_05_b', 'eventstory_06_a', 'eventstory_06_b', 'eventstory_06_c',
];
const movies = new URL('./story-movie/', import.meta.url);
let storyIndex;
// QuestView#show sets the stage to 24 × SPEED frames a second, and the story movie plays at that rate.
const frameMs = DIALOGUE_FRAME_MS;
// Dialogue.QUEST_END_CHARA. QuestStoryDialogueImage swaps its two clip names, so this type lights hukidasi_ava.
const QUEST_END_CHARA = 3;
const DIALOGUE_WAIT = 300 / SPEED; // QuestStoryDialogueImage._DIALOGUE_WAIT through SleepThread
const easeOutSine = 'cubic-bezier(.39, .575, .565, 1)';

export function questStoryMovie(storyNo) {
  return Number.isInteger(storyNo) && storyNo > 0 ? STORY_MOVIES[storyNo] ?? null : null;
}

const wait = (ms, signal) => new Promise(resolve => {
  if (signal.aborted) return resolve();
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

function fade(node, from, to, duration, delay, signal) {
  if (signal.aborted) return Promise.resolve();
  node.style.opacity = String(to);
  const animation = node.animate([{ opacity: from }, { opacity: to }], { duration, delay, easing: easeOutSine, fill: 'backwards' });
  signal.addEventListener('abort', () => animation.cancel(), { once: true });
  return animation.finished.then(() => {}, () => {});
}

function add(parent, type, className) {
  const node = parent.ownerDocument.createElement(type);
  if (className) node.className = className;
  parent.append(node);
  return node;
}

function loadStoryIndex() {
  storyIndex ??= fetch(new URL('index.json', movies), { redirect: 'error', signal: AbortSignal.timeout(5000) })
    .then(response => {
      if (!response.ok) throw new Error('Story movies unavailable.');
      return response.json();
    }).catch(error => {
      storyIndex = undefined;
      throw error;
    });
  return storyIndex;
}

/** A baked still (bake_swf_art.mjs) placed on the stage; `states` maps a SimpleButton state to its picture. */
function stillLayer(parent, states, className) {
  if (!states?.[1]) return null;
  const image = add(parent, 'img', className);
  image.alt = '';
  const show = state => {
    const picture = states[state] ?? states[1];
    image.src = new URL(picture.file, movies);
    Object.assign(image.style, { left: `${picture.x}px`, top: `${picture.y}px`, width: `${picture.width}px`,
      height: `${picture.height}px` });
  };
  show(1);
  let buttonState = 1;
  let alphaValue = 1;
  return {
    image,
    get buttonState() { return buttonState; },
    set buttonState(state) { if (state !== buttonState) { buttonState = state; show(state); } },
    get alpha() { return alphaValue; },
    set alpha(value) { alphaValue = value; image.style.opacity = String(value); },
  };
}

const inside = (box, x, y) => Boolean(box) && x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];

/**
 * QuestView's boss story: after a won story Quest, QuestStoryScene plays QuestStoryBGImage's captions (each page
 * stops on btn_next), slides in the first character's opening stand and reads the SC134 dialogues in
 * QuestStoryDialogueImage's balloons. Resolves once the last line is passed and the scene has faded out.
 */
export async function playQuestStory(board, { storyNo, dialogues, stand, avatarName = '', signal, onMusic }) {
  const movie = questStoryMovie(storyNo);
  if (!movie || signal.aborted) return;
  const lines = dialogues.map(({ content, type }) => ({
    text: replaceAvatarName(content, avatarName), type,
  }));
  const scene = board.ownerDocument.createElement('section');
  scene.id = 'quest-story';
  scene.setAttribute('aria-label', '劇情');
  scene.dataset.storyNo = String(storyNo);
  scene.dataset.storyState = 'caption';
  board.querySelector('.quest-map-frame')?.before(scene);
  // setStoryVisible(false): the world map and the Quest list leave while the story shows.
  const hidden = [...board.querySelectorAll('.quest-map-world, .quest-map-list')].filter(node => !node.hidden);
  for (const node of hidden) node.hidden = true;
  // QuestView turns the Quest container's mouse off: only the story takes input.
  const blocked = [...board.children].filter(node => node !== scene && !node.inert);
  for (const node of blocked) node.inert = true;
  add(scene, 'div', 'quest-story-black');
  const view = board.ownerDocument.defaultView;
  const playback = new AbortController();
  const playbackSignal = AbortSignal.any([signal, playback.signal]);
  let frame;
  let background;
  let talk;
  let videos;
  try {
    const index = await loadStoryIndex();
    background = index.captions?.[movie];
    talk = index.talk;
    // QuestStoryBGImage's movie, baked as one video per run of frames up to each stop on btn_next.
    videos = background && await Promise.all(background.segments.map(segment =>
      loadStackedVideo(new URL(segment.file, movies), { signal })));
  } catch {
    background = null;
  }
  if (!background || !videos || signal.aborted) return finish(false);
  const bg = add(scene, 'div', 'quest-story-background');
  bg.style.opacity = '0';
  // The movie's place: its segment, whether that run has reached its stop, and the root frame shown.
  let segment = 0;
  let stopped = false;
  let rootFrame = 1;
  let player = null;
  const rate = 1000 / background.frameRate / frameMs;
  async function showSegment(number) {
    const run = background.segments[number];
    const next = createStackedVideo(videos[number], { width: background.width, height: background.height,
      frameRate: background.frameRate, onFrame: shown => { if (segment === number) rootFrame = Math.min(run.last, run.first + shown); } });
    Object.assign(next.canvas.style, { position: 'absolute', left: `${background.x}px`, top: `${background.y}px`,
      width: `${background.width}px`, height: `${background.height}px` });
    playbackSignal.addEventListener('abort', () => next.dispose(), { once: true });
    await next.ready.catch(() => undefined);
    if (playbackSignal.aborted) return next;
    bg.prepend(next.canvas);
    player?.canvas.remove();
    player?.dispose();
    player = next;
    segment = number;
    rootFrame = run.first;
    stopped = run.first === run.last;
    return next;
  }
  function playSegment() {
    const run = background.segments[segment];
    const current = player;
    if (stopped) { reachStop(); return; }
    void current.play(rate);
    void current.ended.then(() => {
      if (player !== current || playbackSignal.aborted) return;
      rootFrame = run.last;
      stopped = true;
      reachStop();
    });
  }
  // QuestStoryBGImage#test: the captions end when the root reaches its last frame.
  function reachStop() {
    if (rootFrame === background.frameCount && playing) { playing = false; captionsDone(); }
  }
  const skipButton = stillLayer(bg, background.buttons?.btn_skip, 'quest-story-button');
  const captionButton = stillLayer(bg, background.buttons?.btn_next, 'quest-story-button');
  const skipBox = () => background.skip?.find(range => rootFrame >= range.from && rootFrame <= range.to)?.hitBox ?? null;
  const stopOf = () => (stopped ? background.segments[segment] : null);
  let standImage;
  const part = stand?.opening;
  if (part?.file && Array.isArray(part.origin)) {
    const [x, y] = part.origin;
    standImage = add(scene, 'img', 'quest-story-stand');
    standImage.src = BATTLE_CARD_ART + part.file;
    standImage.alt = '';
    Object.assign(standImage.style, { left: `${x + part.x}px`, top: `${y + part.y}px`, width: `${part.width}px`,
      height: `${part.height}px` });
  }
  // The opening "up" clip has long settled by the time the story slides the stand in.
  const settled = part?.frames?.[part.settledFrame - 1];
  const pose = settled ? ` translate(${settled[2]}px,${settled[3]}px) scale(${settled[0]},${settled[1]})` : '';
  if (standImage) standImage.style.transform = `translateX(-500px)${pose}`;
  const balloons = add(scene, 'div', 'quest-story-talk');
  const avatarBalloon = stillLayer(balloons, talk?.layers?.hukidasi_ava, 'quest-story-button');
  const charaBalloon = stillLayer(balloons, talk?.layers?.hukidasi_chara, 'quest-story-button');
  const nextButton = stillLayer(balloons, talk?.layers?.btn_next, 'quest-story-button');
  const alpha = (child, value) => { if (child) child.alpha = value; };
  for (const child of [avatarBalloon, charaBalloon, nextButton]) alpha(child, 0);
  const text = createDialogueText(scene, 'quest-story-dialogue');
  const captionNext = add(scene, 'button', 'quest-story-caption-next');
  captionNext.type = 'button';
  captionNext.setAttribute('aria-label', 'next');
  captionNext.hidden = true;
  const dialogueNext = add(scene, 'button', 'quest-story-dialogue-next');
  dialogueNext.type = 'button';
  dialogueNext.setAttribute('aria-label', 'next');
  dialogueNext.hidden = true;

  onMusic?.('story-start');
  let tweening = [];
  const tween = (from, to, duration, delay, apply) => new Promise(resolve => {
    if (playbackSignal.aborted) return resolve();
    const start = performance.now() + delay;
    tweening.push({ from, to, duration, start, apply, resolve });
  });
  let captionsDone;
  const captionEnd = new Promise(resolve => { captionsDone = resolve; });
  let resolveEnd;
  const ended = new Promise(resolve => { resolveEnd = resolve; });
  let playing = false;
  function tick(now) {
    if (playbackSignal.aborted) return;
    tweening = tweening.filter(entry => {
      const t = Math.min(1, Math.max(0, (now - entry.start) / entry.duration));
      entry.apply(entry.from + (entry.to - entry.from) * Math.sin(t * Math.PI / 2));
      if (t >= 1 && now >= entry.start) { entry.resolve(); return false; }
      return true;
    });
    syncCaptionButton();
    frame = view.requestAnimationFrame(tick);
  }
  playbackSignal.addEventListener('abort', () => {
    playing = false;
    view.cancelAnimationFrame(frame);
    for (const entry of tweening) entry.resolve();
    tweening = [];
    captionsDone();
    resolveEnd();
  }, { once: true });

  // The caption pages stop on frames that place btn_next (and a stage-wide "clic"); either moves one frame on.
  function captionStopped() {
    const stop = stopOf();
    return playing && stop && (stop.next || stop.clic);
  }
  function syncCaptionButton() {
    const stopped = Boolean(captionStopped());
    if (captionNext.hidden === stopped) {
      captionNext.hidden = !stopped;
      if (stopped && scene.contains(scene.ownerDocument.activeElement)) captionNext.focus({ preventScroll: true });
    }
    if (captionButton) {
      captionButton.image.hidden = !stopOf()?.next;
      captionButton.buttonState = captionNext.matches(':hover, :focus-visible') ? 2 : 1;
    }
    if (skipButton) skipButton.image.hidden = !skipBox();
  }
  let advancing = false;
  async function advanceCaption() {
    if (!captionStopped() || advancing) return;
    advancing = true;
    await showSegment(segment + 1);
    advancing = false;
    if (!playbackSignal.aborted) playSegment();
  }
  captionNext.addEventListener('click', advanceCaption);
  function stagePoint(event) {
    const bounds = bg.getBoundingClientRect();
    return [(event.clientX - bounds.left) * 760 / bounds.width, (event.clientY - bounds.top) * 680 / bounds.height];
  }

  function skipHit([x, y]) {
    const box = skipBox();
    // Flash's filled rectangle excludes its left edge and includes its top.
    return box && x > box[0] && x <= box[2] && y >= box[1] && y < box[3];
  }

  let skipPressed = false;
  function updateSkip(event, over = event && skipHit(stagePoint(event))) {
    if (playbackSignal.aborted) return;
    const button = skipBox() && skipButton;
    if (button) {
      const down = over && skipPressed && (event.buttons & 1) !== 0;
      // Use the original SimpleButton states on the story canvas.
      button.buttonState = down ? 4 : over ? 2 : 1;
    }
    scene.style.cursor = over ? 'pointer' : '';
  }
  scene.addEventListener('pointermove', updateSkip);
  scene.addEventListener('pointerleave', () => updateSkip(null));
  scene.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    skipPressed = skipHit(stagePoint(event));
    updateSkip(event, skipPressed);
  });
  scene.addEventListener('pointerup', updateSkip);
  scene.addEventListener('pointercancel', () => {
    skipPressed = false;
    updateSkip(null);
  });

  scene.addEventListener('click', event => {
    if (playbackSignal.aborted) return;
    const pressed = skipPressed;
    skipPressed = false;
    const point = stagePoint(event);
    // The SWF places Skip above its transparent stage-wide caption target.
    if (skipHit(point)) {
      if (!pressed) return;
      updateSkip(null);
      playback.abort();
      text.replaceChildren();
      return;
    }
    if (pressed || (event.target !== scene && !(event.target instanceof HTMLCanvasElement))) return;
    const stop = stopOf();
    if (inside(stop?.next, ...point) || inside(stop?.clic, ...point)) void advanceCaption();
  });

  await showSegment(0);
  frame = view.requestAnimationFrame(tick);
  // QuestStoryScene#fadeInThread: the movie fades in over a second, then plays.
  await tween(0, 1, 1000, 100, value => { bg.style.opacity = String(value); });
  if (playbackSignal.aborted) return finish(!signal.aborted);
  playing = true;
  playSegment();
  await captionEnd;
  if (playbackSignal.aborted) return finish(!signal.aborted);
  captionNext.hidden = true;
  scene.dataset.storyState = 'dialogue';

  // bgCaptionFinishHandler: the stand slides in (the tween makes the hidden StandCharaImage visible), then the
  // first balloon.
  if (standImage) {
    await tween(-500, 0, 1000, 0, value => { standImage.style.transform = `translateX(${value}px)${pose}`; });
  }
  if (playbackSignal.aborted) return finish(!signal.aborted);
  let index = 0;
  async function show(line, first) {
    const [on, off] = line.type === QUEST_END_CHARA ? [avatarBalloon, charaBalloon] : [charaBalloon, avatarBalloon];
    text.replaceChildren();
    if (first) {
      await tween(0, 1, 1000, 100, value => alpha(on, value));
      await wait(DIALOGUE_WAIT, playbackSignal);
    } else {
      await tween(on?.tint?.[3] ?? 0, 1, 300, 10, value => alpha(on, value));
      void tween(off?.tint?.[3] ?? 0, 0, 300, 10, value => alpha(off, value));
    }
    if (playbackSignal.aborted) return;
    await burnDialogue(text, line.text, playbackSignal);
    await tween(0, 1, first ? 1000 : 300, first ? 100 : 10, value => alpha(nextButton, value));
    if (playbackSignal.aborted) return;
    dialogueNext.hidden = false;
    dialogueNext.focus({ preventScroll: true });
  }
  dialogueNext.addEventListener('click', () => {
    if (playbackSignal.aborted || dialogueNext.hidden) return;
    dialogueNext.hidden = true;
    alpha(nextButton, 0);
    const line = lines[index++];
    if (line?.text.length) void show(line, false);
    else resolveEnd();
  });
  dialogueNext.addEventListener('pointerenter', () => { if (nextButton) nextButton.buttonState = 2; });
  dialogueNext.addEventListener('pointerleave', () => { if (nextButton) nextButton.buttonState = 1; });
  // getAnimeThread: an empty first line leaves the balloon and its button hidden, as in the original.
  const first = lines[index++];
  if (first?.text.length) void show(first, true);
  await ended;
  return finish(!signal.aborted);

  async function finish(fadeOut) {
    playback.abort();
    scene.inert = true;
    // QuestView#storyTelling stops the title music; storyEndFade fades the scene out in half a second.
    onMusic?.('story-end');
    if (fadeOut && !signal.aborted) await fade(scene, 1, 0, 500, 400, signal);
    scene.remove();
    for (const node of hidden) node.hidden = false;
    for (const node of blocked) node.inert = false;
  }
}
