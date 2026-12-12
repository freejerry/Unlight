import { createStackedVideo, loadStackedVideo } from './stacked-video.js';
import { noteFeatFpsDrop, stageFpsAt, stageFrameTimes, waitStageFrames } from './stage-clock.js';

const art = new URL('./quest-feat-art/', import.meta.url);
const movies = new URL('./feat-movie/', import.meta.url);
let catalog;
let movieIndex;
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

function loadMovieIndex() {
  movieIndex ??= fetch(new URL('index.json', movies), { redirect: 'error', signal: AbortSignal.timeout(5000) })
    .then(response => {
      if (!response.ok) throw new Error('Feat movies unavailable.');
      return response.json();
    }).catch(error => {
      movieIndex = undefined;
      throw error;
    });
  return movieIndex;
}

// FeatImage loads feats.effect_image as a movie and plays it from its first frame. A feat with no baked frames
// plays that movie, baked to video by bake_swf_art.mjs; a feat with no image, or whose image the asset tree lacks,
// shows nothing.
async function loadOriginal(id) {
  const [response, index] = await Promise.all([
    fetch(`/api/quest-feat-catalog?ids=${id}`, { redirect: 'error', signal: AbortSignal.timeout(5000) }),
    loadMovieIndex(),
  ]);
  if (!response.ok) throw new Error('Feat catalogue unavailable.');
  const { feats } = await response.json();
  const name = feats?.find(item => item.id === id)?.effectImage;
  const entry = /^cutin[0-9a-z_]+\.swf$/.test(name ?? '') ? index.clips?.[name] : null;
  if (!entry) return null;
  // A movie that never paints a pixel still takes its time on the stage.
  const video = entry.file ? await loadStackedVideo(new URL(entry.file, movies), { signal: AbortSignal.timeout(15000) }) : null;
  return { movie: entry, video, source: name, frameCount: entry.frameCount, framesPerSecond: entry.frameRate,
    mirror: index.otherMirrorX ?? 760 };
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
function nextAnimationFrame(signal) {
  return new Promise(resolve => {
    const done = () => { cancelAnimationFrame(frame); signal.removeEventListener('abort', done); resolve(); };
    const frame = requestAnimationFrame(done);
    signal.addEventListener('abort', done, { once: true });
  });
}

export function stageFrameMs(time, drops) {
  return 1000 / stageFpsAt(time, drops);
}

export { stageFrameTimes };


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
      const { movie } = clip;
      picture.hidden = true;
      let player = null;
      if (clip.video) {
        player = createStackedVideo(clip.video, {
          width: movie.width, height: movie.height, frameRate: movie.frameRate,
          onFrame: frame => { node.dataset.frame = String(Math.min(clip.frameCount, frame + 1)); },
        });
        Object.assign(player.canvas.style, {
          position: 'absolute', top: `${movie.y}px`, width: `${movie.width}px`, height: `${movie.height}px`,
          left: `${event.player ? movie.x : clip.mirror - movie.x - movie.width}px`, transform: event.player ? '' : 'scaleX(-1)',
        });
        picture.replaceWith(player.canvas);
        signal.addEventListener('abort', () => player.dispose(), { once: true });
      }
      try {
        node.dataset.frame = '1';
        await player?.ready.catch(() => undefined);
        if (!live() || active.get(key) !== node) return;
        // The movie plays one frame per stage frame (stage-clock.js), so its speed follows the stage's.
        const times = stageFrameTimes(performance.now(), clip.frameCount + 1, [...fpsDrops.values()]);
        if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
          await player?.seek(Math.ceil(clip.frameCount / 2) - 1);
        } else {
          const natural = clip.frameCount * 1000 / clip.framesPerSecond;
          await player?.play(natural / (times.at(-1) - times[0]));
        }
        await wait(times.at(-1) - performance.now(), signal);
      } finally {
        player?.dispose();
      }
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
        // FeatScene shows one command's clip per pass of the command queue: the next use never shares its frame.
        if (clip && lastMount !== null) await nextAnimationFrame(signal);
        if (live()) onFeat?.(event);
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
    mount({ featId: event.passiveId, sequence: event.presentationOrder, player: event.player }, clip, 'passives');
    return true;
  }
  return { preload, play, playPassive, warmup(featId) { if (live()) void loadClip(featId, 'feats'); } };
}
