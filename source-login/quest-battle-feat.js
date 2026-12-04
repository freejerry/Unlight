import { createSwfClipInstance, loadSwfClip } from './swf-clip-player.js';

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

/** Play only scene-confirmed feat receipts. The queue waits for insertion, as FeatScene does. */
export function createQuestFeatPlayback(battle, { signal, isCurrent, onSound, onFeat, wait }) {
  const active = new Map();
  const observed = new Map();
  let insertion = Promise.resolve();
  let preloadedThrough = 0;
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
      const frameMs = 1000 / clip.framesPerSecond;
      const show = () => {
        node.dataset.frame = String(instance.frame);
        instance.draw(context, picture.width / STAGE.width);
      };
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        for (let frame = 1; frame < Math.ceil(clip.frameCount / 2); frame += 1) instance.step();
        show();
        await wait(frameMs * clip.frameCount, signal);
        return;
      }
      const startedAt = performance.now();
      show();
      for (let shown = 1; shown < clip.frameCount;) {
        await wait(frameMs * shown - (performance.now() - startedAt), signal);
        if (!live() || active.get(key) !== node) return;
        // A slow frame is caught up by stepping the timelines without painting the frames in between.
        const due = Math.min(clip.frameCount, Math.max(shown + 1, Math.floor((performance.now() - startedAt) / frameMs) + 1));
        for (; shown < due; shown += 1) instance.step();
        show();
      }
      await wait(frameMs * clip.frameCount - (performance.now() - startedAt), signal);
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
      const { frames, framesPerSecond } = clip;
      const frameMs = 1000 / framesPerSecond;
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const middle = Math.floor(frames.length / 2);
        const index = frames[middle] ? middle : frames.findIndex(Boolean);
        setFrame(frames[index], index);
        await wait(frameMs * frames.length, signal);
        return;
      }
      const startedAt = performance.now();
      for (let index = 0; index < frames.length; index += 1) {
        if (!live() || active.get(key) !== node) return;
        setFrame(frames[index], index);
        await wait(frameMs * (index + 1) - (performance.now() - startedAt), signal);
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
    for (const { featId, sequence } of events ?? []) {
      if (sequence <= preloadedThrough) continue;
      preloadedThrough = sequence;
      void loadClip(featId, 'feats');
    }
  }

  function play(events, turn, exchangeKey) {
    if (!live()) return Promise.resolve();
    const pending = (events ?? []).filter(event => event.turn === turn && event.exchangeKey === exchangeKey)
      .sort((left, right) => left.sequence - right.sequence);
    for (const event of pending) {
      if (observed.has(event.sequence)) continue;
      const prepared = prepare(event.featId, 'feats');
      insertion = insertion.then(async () => {
        const clip = await prepared;
        if (live()) onFeat?.(event);
        mount(event, clip);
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
