import { createSwfClipInstance, loadSwfClip } from './swf-clip-player.js';
import { noteFeatFpsDrop, stageFpsAt, stageFrameTimes, waitStageFrames } from './stage-clock.js';

const art = new URL('./quest-feat-art/', import.meta.url);
const STAGE = { width: 760, height: 680 };
let catalog;
const loaded = new Map();
const decodedFrames = new Map();

function loadCatalog() {
  catalog ??= fetch(new URL('index.json', art), {
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  }).then(response => {
    if (!response.ok) throw new Error('Original feat artwork unavailable.');
    return response.json();
  }).catch(error => {
    catalog = undefined;
    throw error;
  });
  return catalog;
}

// FeatImage loads feats.effect_image as a movie and plays it from its first frame. A feat with no baked frames
// plays that movie itself; a feat with no image, or whose image the asset tree lacks, shows nothing.
async function loadOriginal(id) {
  const response = await fetch(`/api/quest-feat-catalog?ids=${id}`, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('Feat catalogue unavailable.');
  const { feats } = await response.json();
  const name = feats?.find(item => item.id === id)?.effectImage;
  if (!/^cutin[0-9a-z_]+\.swf$/.test(name ?? '')) return null;
  let movie;
  try {
    movie = await loadSwfClip(new URL(`./feat-clip/${name}`, import.meta.url), { signal: AbortSignal.timeout(15000) });
  } catch (error) {
    if (error?.status === 404) return null;
    throw error;
  }
  return { movie, source: name, frameCount: movie.movie.frames.length, framesPerSecond: movie.movie.frameRate };
}

function loadClip(id, kind) {
  const key = `${kind}:${id}`;
  if (!loaded.has(key)) loaded.set(key, loadCatalog().then(async source => {
    const clip = source[kind]?.[id];
    if (kind === 'feats' && !clip?.frames?.some(Boolean)) return loadOriginal(id);
    if (!clip?.frames?.some(Boolean) || !(clip.framesPerSecond > 0)) return null;
    const files = [...new Set(clip.frames.filter(Boolean).map(frame => frame.file))];
    const drawings = await Promise.all(files.map(async file => {
      if (!decodedFrames.has(file)) {
        const image = new Image();
        image.src = new URL(file, art);
        decodedFrames.set(file, image.decode().then(() => image).catch(error => {
          decodedFrames.delete(file);
          throw error;
        }));
      }
      return [file, await decodedFrames.get(file)];
    }));
    return { ...clip, mirror: source.otherMirrorX ?? 760, images: new Map(drawings) };
  }).catch(() => {
    loaded.delete(key);
    return null;
  }));
  return loaded.get(key);
}

// The battle views run the stage at 24 × Unlight.SPEED fps, and a loaded movie plays one of its frames per stage
// frame; FeatScene drops the stage to 24 fps for 2.5 s per use (stage-clock.js).
export function stageFrameMs(time, drops) {
  return 1000 / stageFpsAt(time, drops);
}

export { stageFrameTimes };

// FeatClip's ShowThread puts the clip on 7 stage frames after Duel.featUseEvent ran (the voice line): run, init,
// FeatImage's run and close, its finalize, waiting, close, one libspark step per stage frame. QuestView#eventWait
// takes one command per pass through a SerialExecutor; the ShowThread's and the executor's finalize take 2 more
// frames before the next command, so two uses in a row show their clips 9 frames apart.
export const FEAT_SHOW_FRAMES = 7;
export const FEAT_SHOW_GAP_FRAMES = 9;

/** Play only scene-confirmed feat receipts. The queue waits for insertion, as FeatScene does. */
export function createQuestFeatPlayback(battle, { signal, isCurrent, onSound, onFeat, wait }) {
  const active = new Map();
  const observed = new Map();
  let insertion = Promise.resolve();
  let lastMount = null;
  let preloadedThrough = 0;
  const fpsDrops = new Map();
  const noteDrops = events => {
    for (const event of events ?? []) {
      if (Number.isFinite(event?.receivedAt) && !fpsDrops.has(event.sequence)) {
        fpsDrops.set(event.sequence, event.receivedAt);
        noteFeatFpsDrop(event.receivedAt);
      }
    }
  };
  const live = () => !signal.aborted && isCurrent();
  signal.addEventListener('abort', () => {
    for (const node of active.values()) node.remove();
    active.clear();
  }, { once: true });

  function prepare(id, kind) {
    let stopWaiting;
    return Promise.race([
      loadClip(id, kind),
      new Promise(resolve => {
        const finish = () => resolve(null);
        const timer = setTimeout(finish, 5000);
        signal.addEventListener('abort', finish, { once: true });
        stopWaiting = () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', finish);
        };
      }),
    ]).finally(stopWaiting);
  }

  function mount(event, clip, kind = 'feats') {
    if (!clip || !live()) return;
    const passive = kind === 'passives';
    const key = `${kind}:${event.featId}`;
    const node = document.createElement('div');
    node.className = 'quest-battle-layer quest-battle-feat';
    node.style.zIndex = passive ? '26' : '33';
    node.dataset[passive ? 'activatedPassiveId' : 'activatedSkillId'] = String(event.featId);
    node.dataset.featSequence = String(event.sequence);
    node.dataset.side = event.player ? 'player' : 'opponent';
    node.setAttribute('aria-hidden', 'true');
    if (clip.movie) node.dataset.featSource = clip.source;
    const picture = clip.movie ? document.createElement('canvas') : new Image();
    if (!clip.movie) picture.alt = '';
    node.append(picture);
    active.get(key)?.remove();
    active.set(key, node);
    battle.append(node);
    const playMovie = async () => {
      // The opponent's movie is FeatImage at x = 760 with scaleX = -1; anything past the stage edge is cut off.
      const scale = Math.min(2, Math.max(1, globalThis.devicePixelRatio || 1));
      picture.width = Math.round(STAGE.width * scale);
      picture.height = Math.round(STAGE.height * scale);
      Object.assign(picture.style, {
        left: '0', top: '0', width: `${STAGE.width}px`, height: `${STAGE.height}px`, transform: event.player ? '' : 'scaleX(-1)',
      });
      const context = picture.getContext('2d');
      const instance = createSwfClipInstance(clip.movie);
      const show = () => {
        node.dataset.frame = String(instance.frame);
        instance.draw(context, picture.width / STAGE.width);
      };
      const times = stageFrameTimes(performance.now(), clip.frameCount + 1, [...fpsDrops.values()]);
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        for (let frame = 1; frame < Math.ceil(clip.frameCount / 2); frame += 1) instance.step();
        show();
        await wait(times.at(-1) - performance.now(), signal);
        return;
      }
      show();
      for (let shown = 1; shown < clip.frameCount;) {
        await wait(times[shown] - performance.now(), signal);
        if (!live() || active.get(key) !== node) return;
        // A slow frame is caught up by stepping the timelines without painting the frames in between.
        const now = performance.now();
        let due = shown + 1;
        while (due < clip.frameCount && times[due] <= now) due += 1;
        for (; shown < due; shown += 1) instance.step();
        show();
      }
      await wait(times.at(-1) - performance.now(), signal);
    };
    const setFrame = (frame, index) => {
      node.dataset.frame = String(index + 1);
      picture.hidden = !frame;
      if (!frame) return;
      picture.src = clip.images.get(frame.file).src;
      Object.assign(picture.style, {
        left: `${event.player ? frame.x : clip.mirror - frame.x - frame.width}px`,
        top: `${frame.y}px`,
        width: `${frame.width}px`,
        height: `${frame.height}px`,
        transform: event.player ? '' : 'scaleX(-1)',
      });
    };
    const play = async () => {
      if (clip.movie) return playMovie();
      const { frames } = clip;
      const times = stageFrameTimes(performance.now(), frames.length + 1, [...fpsDrops.values()]);
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const middle = Math.floor(frames.length / 2);
        const index = frames[middle] ? middle : frames.findIndex(Boolean);
        setFrame(frames[index], index);
        await wait(times.at(-1) - performance.now(), signal);
        return;
      }
      for (let index = 0; index < frames.length; index += 1) {
        if (!live() || active.get(key) !== node) return;
        setFrame(frames[index], index);
        await wait(times[index + 1] - performance.now(), signal);
      }
    };
    void play().finally(() => {
      if (active.get(key) === node) active.delete(key);
      node.remove();
    });
    onSound?.('feat');
  }

  function preload(events) {
    if (!live()) return;
    noteDrops(events);
    for (const { featId, sequence } of events ?? []) {
      if (sequence <= preloadedThrough) continue;
      preloadedThrough = sequence;
      void loadClip(featId, 'feats');
    }
  }

  function play(events, turn, exchangeKey) {
    if (!live()) return Promise.resolve();
    noteDrops(events);
    const pending = (events ?? []).filter(event => event.turn === turn && event.exchangeKey === exchangeKey)
      .sort((left, right) => left.sequence - right.sequence);
    for (const event of pending) {
      if (observed.has(event.sequence)) continue;
      const prepared = prepare(event.featId, 'feats');
      insertion = insertion.then(async () => {
        const clip = await prepared;
        if (clip && lastMount !== null) {
          await waitStageFrames(FEAT_SHOW_GAP_FRAMES - FEAT_SHOW_FRAMES, signal, lastMount);
        }
        if (live()) onFeat?.(event);
        if (clip) await waitStageFrames(FEAT_SHOW_FRAMES, signal);
        mount(event, clip);
        if (clip && live()) lastMount = performance.now();
      }).catch(() => undefined);
      observed.set(event.sequence, insertion);
    }
    return Promise.all(pending.map(event => observed.get(event.sequence)));
  }
  async function playPassive(event) {
    const clip = await prepare(event.passiveId, 'passives');
    if (!clip || !live()) return false;
    // PassiveSkillClip's ShowThread takes the same seven steps as FeatClip's.
    await waitStageFrames(FEAT_SHOW_FRAMES, signal);
    if (!live()) return false;
    mount({ featId: event.passiveId, sequence: event.presentationOrder, player: event.player }, clip, 'passives');
    return true;
  }
  return { preload, play, playPassive, warmup(featId) { if (live()) void loadClip(featId, 'feats'); } };
}
