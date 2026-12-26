import { focusForKeyboard } from './input-focus.js';

const onboardingArtPath = '/source-login/onboarding-tutorial-art/';
const lobbyArtPath = '/source-login/lobby-tutorial-art/';

function place(node, [x, y, width, height]) {
  Object.assign(node.style, {
    left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px`,
  });
}

async function readImage(document, artPath, layer) {
  if (!layer || !/^[a-z\d][a-z\d._-]*\.(?:png|webp)$/i.test(layer.file)) return null;
  const image = document.createElement('img');
  image.alt = '';
  image.draggable = false;
  place(image, [layer.x, layer.y, layer.width, layer.height]);
  image.src = artPath + layer.file;
  await image.decode();
  return image;
}

export function mountOnboardingTutorial(host, {
  chapter = 0, topicManifest, signal, onEnter, prepareStepArt, sceneArt, renderChoiceArt,
  onStep, onTimeline, onNext, onUnavailable,
}) {
  const document = host.ownerDocument;
  const artPath = topicManifest === undefined ? onboardingArtPath : lobbyArtPath;
  const read = layer => readImage(document, artPath, layer);
  const view = document.createElement('section');
  view.id = 'onboarding-tutorial';
  view.dataset.chapter = String(chapter);
  view.dataset.state = 'loading';
  view.setAttribute('aria-labelledby', 'onboarding-tutorial-title');
  view.innerHTML = `
    <h1 id="onboarding-tutorial-title" class="sr-only" tabindex="-1">遊戲教學</h1>
    <div class="onboarding-tutorial-movie" aria-hidden="true"></div>
    <div class="onboarding-tutorial-ambience" aria-hidden="true"></div>
    <button id="onboarding-tutorial-continue" type="button" aria-label="下一步" hidden></button>
    <div class="onboarding-tutorial-choices"></div>
    <button id="onboarding-tutorial-outer-next" class="onboarding-tutorial-button" type="button" hidden></button>
    <div class="onboarding-tutorial-button-art onboarding-tutorial-outer-art" aria-hidden="true" hidden></div>
    <p class="onboarding-tutorial-status" role="status">教學載入中…</p>`;
  host.append(view);

  const heading = view.querySelector('h1');
  const movie = view.querySelector('.onboarding-tutorial-movie');
  const ambientHolder = view.querySelector('.onboarding-tutorial-ambience');
  const advance = view.querySelector('#onboarding-tutorial-continue');
  const choiceHolder = view.querySelector('.onboarding-tutorial-choices');
  const outer = view.querySelector('#onboarding-tutorial-outer-next');
  const outerArt = outer.nextElementSibling;
  const status = view.querySelector('.onboarding-tutorial-status');
  if (onStep) advance.tabIndex = -1;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const choices = new Map();
  let prepared = new Map();
  let frameTimers = [];
  let holdAnimations = [];
  let persistentHolds = [];
  const activePersistentHolds = new Map();
  let ambientRequest = 0;
  let ambientImage;
  let ambience;
  let segments;
  let frameRate;
  let outerPositions;
  let outerPosition;
  let stage;
  let movieWidth;
  let prefetchChoices;
  let cue;
  let carriedCue;
  let index = 0;
  let ending = false;

  signal.addEventListener('abort', () => {
    frameTimers.forEach(timer => window.clearTimeout(timer));
    cancelHold();
    showPersistentHolds();
    for (const { pulseAnimation } of choices.values()) pulseAnimation?.cancel();
    view.remove();
  }, { once: true });

  async function prepare(segment) {
    const moving = !reducedMotion.matches;
    const foreground = sceneArt?.(segment.stopFrame, moving);
    const readScene = (layer, phase) => foreground
      ? readImage(document, foreground.path, foreground[phase])
      : read(layer);
    const layers = foreground?.holdLayers ?? segment.holdLayers;
    const readHoldLayer = foreground?.holdLayers
      ? layer => readImage(document, foreground.path, layer) : read;
    const holdLayers = moving && layers?.length
      ? Promise.all(layers.map(async layer => ({ layer, image: await readHoldLayer(layer) }))).catch(() => []) : null;
    const [still, motion, hold, stepArt] = await Promise.all([
      readScene(segment.still, 'still'),
      moving ? readScene(segment.motion, 'motion').catch(() => null) : null,
      moving ? read(segment.hold).catch(() => null) : null,
      prepareStepArt?.(segment.stopFrame),
    ]).catch(() => []);
    return still && { still, motion, hold, holdLayers, stepArt };
  }

  function cancelHold() {
    holdAnimations.forEach(animation => animation.cancel());
    holdAnimations = [];
    choiceHolder.toggleAttribute('data-layered', false);
  }

  function holdLayer(image, layer) {
    if (!layer.sheet) {
      image.style.zIndex = layer.depth ?? '';
      return { node: image };
    }
    const { columns, frames, phase = 0 } = layer.sheet;
    const clip = document.createElement('span');
    clip.className = 'onboarding-tutorial-hold-tile';
    clip.style.zIndex = layer.depth ?? '';
    place(clip, [layer.x, layer.y, layer.width, layer.height]);
    place(image, [0, 0, image.naturalWidth, image.naturalHeight]);
    clip.append(image);
    const cells = Array.from({ length: frames + 1 }, (_, step) => {
      const cell = (phase + step) % frames;
      const x = (cell % columns) * -layer.width;
      const y = Math.floor(cell / columns) * -layer.height;
      return { transform: `translate(${x}px, ${y}px)`, easing: 'steps(1, end)' };
    });
    const animation = image.animate(cells, { duration: frames * 1000 / frameRate, iterations: Infinity });
    return { node: clip, animation };
  }

  async function preparePersistentHolds(tracks = []) {
    if (reducedMotion.matches) return [];
    const decoded = await Promise.all(tracks.map(async track => {
      if (track.path) {
        // A moving loop: one atlas per facing on the clock started at fromFrame, moved to each frame's cell position.
        const parts = track.atlases.map(({ columns, ...layer }) => ({
          layer: { ...layer, x: 0, y: 0, depth: track.depth, sheet: { columns, frames: track.frames, phase: track.phase } },
        }));
        const images = await Promise.all(parts.map(part => read(part.layer).catch(() => null)));
        if (images.some(image => !image)) throw new Error('Tutorial artwork unavailable');
        parts.forEach((part, at) => { part.image = images[at]; });
        return { ...track, layer: parts[0].layer, parts };
      }
      if (track.entries) {
        // A landing actor changes size before it settles: one rendering per size, all on the clock started at
        // fromFrame. Battle motion omits it, so every rendering is required.
        const parts = track.entries.map(({ throughFrame, columns, ...layer }) => ({
          throughFrame,
          layer: { ...layer, depth: track.depth, sheet: { columns, frames: track.frames, phase: track.phase } },
        }));
        const images = await Promise.all(parts.map(part => read(part.layer).catch(() => null)));
        if (images.some(image => !image)) throw new Error('Tutorial artwork unavailable');
        parts.forEach((part, at) => { part.image = images[at]; });
        return { ...track, layer: parts[0].layer, parts };
      }
      // A track names its own atlas when the stop it starts from has no layered hold.
      const layer = track.layer ?? segments.find(segment => segment.stopFrame === track.fromFrame)?.holdLayers
        ?.find(layer => layer.sheet && layer.file === track.holdFiles?.[0]
          && (track.depth === undefined || layer.depth === track.depth));
      const image = await read(layer).catch(() => null);
      // Battle motion omits these actors, so their atlas is required to play it.
      if (!image && track.transparent) throw new Error('Tutorial artwork unavailable');
      // Artwork that crosses a punched box, rendered on its own so the carried loop stays under it.
      const overlayImage = image && track.overlay && await read(track.overlay).catch(() => null);
      if (track.overlay && image && !overlayImage) return null;
      // Frames whose baked art changed under the loop: the whole box rendered at every loop cell.
      const rowsImage = image && track.rows && await read(track.rows).catch(() => null);
      if (track.rows && image && !rowsImage) return null;
      return image && { ...track, layer, image, overlayImage, rowsImage };
    }));
    return decoded.filter(Boolean);
  }

  function showPersistentHolds(frame, withFallback = false) {
    for (const track of persistentHolds) {
      let active = activePersistentHolds.get(track);
      const withinTrack = !reducedMotion.matches && track.fromFrame <= frame && frame <= track.throughFrame;
      if (!withinTrack) {
        if (active) {
          (active.animations ?? [active.animation]).forEach(animation => animation.cancel());
          active.node.remove();
          active.overlay?.node.remove();
          active.rows?.animation.cancel();
          active.rows?.node.remove();
          activePersistentHolds.delete(track);
        }
        continue;
      }
      if (!active && track.parts) {
        const node = document.createElement('span');
        node.className = 'onboarding-tutorial-hold-parts';
        const parts = track.parts.map(part => holdLayer(part.image, part.layer));
        node.append(...parts.map(part => part.node));
        active = { node, parts, animations: parts.map(part => part.animation) };
        node.dataset.persistentHold = String(track.fromFrame);
        node.dataset.persistentDepth = String(track.depth);
        node.setAttribute('aria-hidden', 'true');
        view.append(node);
        activePersistentHolds.set(track, active);
      }
      if (track.path) {
        const [, current, x, y] = track.path.findLast(([from]) => from <= frame);
        const { layer } = track.parts[current];
        active.punch = layer.punch ? [x, y, layer.width, layer.height] : null;
        active.parts.forEach((part, at) => {
          part.node.hidden = at !== current;
          if (at === current) part.node.style.transform = `translate(${x}px, ${y}px)`;
        });
      } else if (track.parts) {
        const current = track.parts.findIndex(part => frame <= part.throughFrame);
        active.parts.forEach((part, at) => { part.node.hidden = at !== current; });
      }
      if (!active) {
        active = holdLayer(track.image, track.layer);
        if (track.overlayImage) active.overlay = overlayLayer(track);
        if (track.rowsImage) active.rows = rowsLayer(track);
        active.node.dataset.persistentHold = String(track.fromFrame);
        active.node.dataset.persistentDepth = String(track.layer.depth ?? '');
        active.node.style.pointerEvents = 'none';
        active.node.setAttribute('aria-hidden', 'true');
        // Rows and overlays go after the loop, at the same or a higher depth.
        view.append(active.node, ...[active.rows, active.overlay].filter(Boolean).map(part => part.node));
        activePersistentHolds.set(track, active);
      }
      if (active.rows) {
        const row = track.rows.frames.findLast(([from]) => from <= frame)?.[1] ?? null;
        active.rows.node.hidden = row === null;
        if (row !== null) active.rows.image.style.marginTop = `${-row * track.rows.height}px`;
      }
      if (active.overlay) {
        const { node, image } = active.overlay;
        const cell = track.overlay.frames.findLast(([from]) => from <= frame)?.[1] ?? null;
        node.hidden = cell === null;
        if (cell !== null) {
          const { width, height, columns } = track.overlay;
          image.style.transform = `translate(${-(cell % columns) * width}px, ${-Math.floor(cell / columns) * height}px)`;
        }
      }
      // The baked still already includes the translucent sprite. Keep its clock
      // running while the painted copy waits for its own depth layers.
      if (track.transparent) active.node.style.visibility = withFallback ? 'hidden' : '';
    }
    punchMovie();
  }

  function overlayLayer(track) {
    const { overlay, punch: [x, y] } = track;
    const node = document.createElement('span');
    node.className = 'onboarding-tutorial-hold-tile';
    node.style.zIndex = overlay.depth;
    node.style.pointerEvents = 'none';
    node.setAttribute('aria-hidden', 'true');
    node.dataset.persistentOverlay = String(track.fromFrame);
    place(node, [x, y, overlay.width, overlay.height]);
    const image = track.overlayImage;
    place(image, [0, 0, image.naturalWidth, image.naturalHeight]);
    node.append(image);
    node.hidden = true;
    return { node, image };
  }

  // Loop cells k of each row sit at x = -k × width, stepped on the same clock as the track's own loop.
  function rowsLayer(track) {
    const { rows, layer, punch: [x, y] } = track;
    const node = document.createElement('span');
    node.className = 'onboarding-tutorial-hold-tile';
    node.style.zIndex = layer.depth;
    node.style.pointerEvents = 'none';
    node.setAttribute('aria-hidden', 'true');
    node.dataset.persistentRows = String(track.fromFrame);
    place(node, [x, y, rows.width, rows.height]);
    const image = track.rowsImage;
    place(image, [0, 0, image.naturalWidth, image.naturalHeight]);
    node.append(image);
    node.hidden = true;
    const { frames, phase = 0 } = layer.sheet;
    const cells = Array.from({ length: frames + 1 }, (_, step) => ({
      transform: `translateX(${-((phase + step) % frames) * rows.width}px)`, easing: 'steps(1, end)',
    }));
    const animation = image.animate(cells, { duration: frames * 1000 / frameRate, iterations: Infinity });
    return { node, image, animation };
  }

  // A carried status loop is baked into the flat motion and still at its uncarried phase. Cut its box out of the
  // movie so only the painted copy, on its own clock, shows there; nothing else is drawn in that box meanwhile.
  function punchMovie() {
    const boxes = [...activePersistentHolds].map(([track, active]) => active.punch ?? track.punch).filter(Boolean);
    if (!boxes.length) {
      if (movie.style.mask) movie.style.mask = movie.style.maskComposite = '';
      return;
    }
    const layers = [
      ...boxes.map(([x, y, width, height]) => `linear-gradient(#000 0 0) ${x}px ${y}px / ${width}px ${height}px no-repeat`),
      'linear-gradient(#000 0 0) 0 0 / 100% 100% no-repeat'];
    movie.style.mask = layers.join(', ');
    // Each box is excluded from the full-size layer below it.
    movie.style.maskComposite = [...boxes.map(() => 'exclude'), 'add'].join(', ');
  }

  function timePersistentHolds(start, stop) {
    showPersistentHolds(start);
    const removals = new Set([...activePersistentHolds.keys()].flatMap(track => [track.throughFrame + 1,
      ...(track.path ? track.path.map(([from]) => from) : (track.parts ?? []).map(part => part.throughFrame + 1)),
      ...(track.overlay?.frames ?? []).map(([from]) => from),
      ...(track.rows?.frames ?? []).map(([from]) => from)]));
    for (const frame of removals) {
      if (start < frame && frame < stop) atFrame(start, frame, () => showPersistentHolds(frame));
    }
  }

  async function prepareButton(button, art, definition, name) {
    if (!definition.hoverOnly) button.setAttribute('aria-label', definition.label);
    button.dataset.shape = definition.shape ?? 'rect';
    if (definition.handCursor) button.style.cursor = 'pointer';
    if (name && renderChoiceArt?.(name, art, button)) return;
    if (definition.clipPath) button.style.clipPath = definition.clipPath;
    place(button, definition.hit);
    place(art, definition.hit);
    if (!definition.up) return;
    const readStates = ({ up, over = up, down = over }) =>
      Promise.all([up, over, down].map(read));
    const [images, flattened] = await Promise.all([
      readStates(definition), definition.flattened ? readStates(definition.flattened).catch(() => []) : [],
    ]);
    let pulseAnimation;
    if (definition.pulse) {
      const { atlas, motion, still } = definition.pulse;
      const sprite = !reducedMotion.matches && atlas?.sheet ? await read(atlas).catch(() => null) : null;
      let pulse;
      if (sprite) {
        ({ node: pulse, animation: pulseAnimation } = holdLayer(sprite, atlas));
        pulse.className = 'onboarding-tutorial-pulse-tile';
        pulseAnimation.cancel();
      } else {
        pulse = await read(reducedMotion.matches ? null : motion).catch(() => null) ?? await read(still);
      }
      images.splice(1, 0, pulse);
    }
    if (images.some(image => !image)) throw new Error('Tutorial controls unavailable');
    const states = definition.pulse ? ['up', 'pulse', 'over', 'down'] : ['up', 'over', 'down'];
    images.forEach((image, index) => { image.dataset.buttonState = states[index]; });
    if (flattened.length && flattened.every(Boolean)) {
      images.forEach(image => { image.dataset.buttonVariant = 'layered'; });
      flattened.forEach((image, index) => {
        image.dataset.buttonState = ['up', 'over', 'down'][index];
        image.dataset.buttonVariant = 'flat';
      });
      images.push(...flattened);
    }
    art.append(...images);
    return pulseAnimation;
  }

  function atFrame(start, frame, action) {
    frameTimers.push(window.setTimeout(action, (frame - start) * 1000 / frameRate));
  }

  function showAmbience(layer) {
    const request = ++ambientRequest;
    if (!layer) {
      ambientHolder.replaceChildren();
      ambientImage = undefined;
    } else if (ambientImage?.dataset.file === layer.file) {
      place(ambientImage, [layer.x, layer.y, layer.width, layer.height]);
    } else {
      void read(layer).then(image => {
        if (!image || signal.aborted || request !== ambientRequest) return;
        image.dataset.file = layer.file;
        ambientHolder.replaceChildren(image);
        ambientImage = image;
      }).catch(() => {});
    }
  }

  function timeAmbience(start, stop) {
    if (reducedMotion.matches) return;
    const before = ambience.findLast(({ frame }) => frame <= start);
    showAmbience(before?.layer);
    for (const { frame, layer } of ambience) {
      if (frame <= start || frame > stop) continue;
      atFrame(start, frame, () => showAmbience(layer));
    }
  }

  function isOnStage([x, y, width, height]) {
    return x < stage[0] && x + width > 0 && y < stage[1] && y + height > 0;
  }

  function placeOuter(position, animate) {
    outer.disabled = ending || !isOnStage(position.hit);
    if (outerPosition === position) return;
    outerPosition = position;
    place(outer, position.hit);
    place(outerArt, position.hit);
    outerArt.style.opacity = position.opacity ?? '';
    outer.toggleAttribute('data-entering', Boolean(animate && position.enter));
  }

  function outerAt(frame) {
    return outerPositions.findLast(position => position.frame <= frame);
  }

  function timeOuter(segment, start, stop, animate) {
    if (segment.outerHit) {
      placeOuter({ hit: segment.outerHit, enter: true }, animate);
      return;
    }
    placeOuter(outerAt(start), animate);
    for (const position of outerPositions) {
      if (position.frame > start && position.frame <= stop) {
        atFrame(start, position.frame, () => placeOuter(position, animate));
      }
    }
  }

  function showChoices(segment, frame, stopped = false) {
    const entries = segment?.choices ?? [];
    const stop = segment?.stopFrame;
    const coveringDepth = stopped ? segment.control?.depth : undefined;
    for (const [name, state] of choices) {
      const { button, art, definition, pulseAnimation } = state;
      const choice = entries.findLast(entry => entry.button === name && (!entry.stoppedOnly || stopped)
        && (entry.fromFrame ?? stop) <= frame && frame <= (entry.toFrame ?? stop));
      const artHit = choice?.hit ?? definition.hit;
      const hit = choice?.hitArea ?? artHit;
      const depth = choice?.depth ?? definition.depth;
      const visible = Boolean(choice);
      const relocated = button.parentElement !== choiceHolder;
      // The source gutter is outside the lobby movie. Keep relocated choices offscreen there, too.
      const onStage = isOnStage(hit) && (!relocated || hit[0] < movieWidth);
      // Some source Returns receive clicks above the full-movie target while their art stays lower.
      const hitDepth = choice?.aboveContinue && coveringDepth !== undefined && depth < coveringDepth
        ? coveringDepth + 1 : depth;
      // A clipped Continue leaves the exposed parts of lower choices hittable.
      const covered = coveringDepth !== undefined && !segment.control?.clipPath && hitDepth < coveringDepth;
      const hittable = !ending && visible && onStage && !covered && choice.enabled !== false;
      const enabled = hittable && (choice.enabledFromFrame ?? 0) <= frame && frame <= (choice.enabledToFrame ?? stop);
      // Deck's SimpleButtons take pointer states before the root frame registers their click handlers.
      const pointerOnly = hittable && choice.pointerBeforeEnabled && frame < choice.enabledFromFrame;
      state.target = enabled && !definition.hoverOnly ? choice.targetFrame : null;
      const wasVisible = !button.hidden;
      if (visible !== wasVisible) {
        if (visible) pulseAnimation?.play();
        else pulseAnimation?.cancel();
      }
      button.hidden = !visible || (relocated && !onStage);
      if (definition.hoverOnly) button.style.pointerEvents = enabled ? '' : 'none';
      else {
        button.disabled = !enabled && !pointerOnly;
        button.tabIndex = pointerOnly ? -1 : 0;
        button.style.cursor = choice?.pointerBeforeEnabled || choice?.handCursor || definition.handCursor ? 'pointer' : '';
        if (pointerOnly) button.setAttribute('aria-disabled', 'true');
        else button.removeAttribute('aria-disabled');
      }
      art.hidden = !visible;
      if (!visible) continue;
      if (!relocated) {
        place(button, hit);
        button.style.zIndex = hitDepth ?? '';
        button.style.clipPath = choice.clipPath ?? definition.clipPath ?? '';
      }
      place(art, artHit);
      art.style.zIndex = depth ?? '';
      art.style.opacity = choice.opacity ?? '';
    }
  }

  function timeChoices(segment, start, stop) {
    showChoices(segment, start);
    const changes = (segment.choices ?? []).flatMap(choice => [choice.fromFrame ?? segment.stopFrame,
      choice.enabledFromFrame, choice.toFrame + 1, choice.enabledToFrame + 1]);
    for (const frame of new Set(changes)) {
      if (frame > start && frame < stop) atFrame(start, frame, () => showChoices(segment, frame));
    }
  }

  function segmentAt(frame) {
    return segments.findIndex(segment => segment.startFrame === frame);
  }

  function continueIndex(segment) {
    return segment.control?.targetFrame ? segmentAt(segment.control.targetFrame) : index + 1;
  }

  function advanceTo(nextIndex, event) {
    const segment = segments[nextIndex];
    if (signal.aborted || ending || !segment) return;
    const active = document.activeElement;
    const refocus = Boolean(active?.closest('#onboarding-tutorial button')
      || [...choices.values()].some(({ button }) => button === active))
      && !(segment.refocusOnPointer === false && event?.detail > 0);
    advance.hidden = true;
    outer.disabled ||= !isOnStage(segment.outerHit ?? outerAt(segment.startFrame).hit);
    showChoices(null, 0);
    frameTimers.forEach(timer => window.clearTimeout(timer));
    frameTimers = [];
    index = nextIndex;
    view.dataset.state = 'loading';
    if (!prepared.has(index)) status.hidden = false;
    void play(refocus);
  }

  function clearCarriedCue() {
    carriedCue?.node.remove();
    carriedCue = undefined;
  }

  function reportStep(segment, stepArt, ready = false) {
    if (!onStep) return;
    const targets = (segment.choices ?? [])
      .filter(choice => choice.enabled !== false && Number.isInteger(choice.targetFrame))
      .map(choice => choice.hitArea ?? choice.hit ?? choices.get(choice.button)?.definition.hit)
      .filter(hit => hit && isOnStage(hit));
    const canAdvance = ready && !advance.hidden;
    const finish = ready && !outer.disabled && outerPosition.hit[0] < movieWidth - 1
      && Number(outerArt.style.opacity || 1) > 0 ? {
        hit: outerPosition.hit,
        label: outer.getAttribute('aria-label'),
        art: outerArt,
      } : null;
    const advanceHit = segment.control?.hit;
    const advanceOnStage = canAdvance && advanceHit?.[0] === 0 && advanceHit[1] === 0
      && advanceHit[2] >= movieWidth && advanceHit[3] >= stage[1];
    const nextArt = cue?.image?.src;
    onStep({ frame: segment.stopFrame, ready, targets, canAdvance, advanceOnStage,
      advanceLabel: segment.control?.label, finish, nextArt, stepArt });
  }

  function waitAt(segment, { still, hold, holdLayers, stepArt }, refocus) {
    if (signal.aborted) return;
    clearCarriedCue();
    const base = hold ?? still;
    cancelHold();
    movie.replaceChildren(base);
    showPersistentHolds(segment.stopFrame, true);
    view.dataset.frame = String(segment.stopFrame);
    showChoices(segment, segment.stopFrame, true);
    const canAdvance = segment.control?.type === 'continue' && segments[continueIndex(segment)];
    view.dataset.state = ending ? 'ending' : canAdvance ? 'waiting' : 'checkpoint';
    if (canAdvance && segment.cue !== false) {
      // The root timeline stops while the nested page indicator keeps playing.
      const cueWindow = document.createElement('span');
      cueWindow.className = 'onboarding-tutorial-cue';
      cueWindow.style.zIndex = segment.cueDepth ?? '';
      if (segment.cuePhase) {
        cueWindow.style.setProperty('--onboarding-cue-delay', `${-segment.cuePhase * 1000 / frameRate}ms`);
      }
      const [x, y, width, height] = segment.cuePosition ?? [cue.x, cue.y, cue.width, cue.height];
      place(cueWindow, [x, y, cue.width, cue.height]);
      if (width !== cue.width || height !== cue.height) {
        cueWindow.style.transform = `scale(${width / cue.width}, ${height / cue.height})`;
      }
      cueWindow.append(cue.image);
      if (segment.cueThroughFrame > segment.stopFrame) {
        // Keep this same CSS animation while playback replaces the movie layers.
        cueWindow.setAttribute('aria-hidden', 'true');
        view.append(cueWindow);
        carriedCue = { node: cueWindow, throughFrame: segment.cueThroughFrame };
      } else {
        movie.append(cueWindow);
      }
    }
    advance.style.clipPath = segment.control?.clipPath ?? '';
    if (canAdvance) {
      place(advance, segment.control.hit);
      advance.style.zIndex = segment.control.depth ?? '';
      advance.style.cursor = segment.control.handCursor ? 'pointer' : '';
      advance.setAttribute('aria-label', segment.control.label ?? '下一步');
      advance.dataset.targetFrame = String(segments[continueIndex(segment)].startFrame);
      advance.hidden = ending;
    }
    onTimeline?.(segment.stopFrame, segment.stopFrame);
    reportStep(segment, stepArt, true);
    if (refocus && !ending) {
      const firstChoice = [...choices.values()].find(({ target }) => Number.isInteger(target))?.button;
      if (!canAdvance || !onStep) focusForKeyboard(canAdvance ? advance : firstChoice ?? (outer.disabled ? heading : outer));
    }
    if (holdLayers) void holdLayers.then(parts => {
      if (signal.aborted || movie.firstElementChild !== base || view.dataset.state === 'loading'
        || !parts.length || parts.some(({ image }) => !image)) return;
      const layers = [];
      const active = [...activePersistentHolds.keys()];
      for (const { layer, image } of parts) {
        if (active.some(track => (track.punch || track.layer.depth === layer.depth) && track.holdFiles.includes(layer.file))) {
          continue;
        }
        const { node, animation } = holdLayer(image, layer);
        layers.push(node);
        if (animation) holdAnimations.push(animation);
      }
      base.replaceWith(...layers);
      showPersistentHolds(segment.stopFrame);
      choiceHolder.toggleAttribute('data-layered', true);
    });
  }

  async function play(refocus, initialResult) {
    const result = initialResult ?? await (prepared.get(index) ?? prepare(segments[index]));
    if (signal.aborted || ending) return;
    if (!result) return onUnavailable();
    const segment = segments[index];
    const queued = new Set((segment.choices ?? [])
      .filter(({ targetFrame, preload }) => Number.isInteger(targetFrame) && (prefetchChoices || preload))
      .map(({ targetFrame }) => segmentAt(targetFrame)));
    if (segment.control?.type === 'continue') queued.add(continueIndex(segment));
    prepared = new Map([...queued].filter(next => segments[next]).map(next => [next, prepare(segments[next])]));
    status.hidden = true;
    outer.hidden = false;
    outerArt.hidden = false;
    if (!result.motion || segment.startFrame === segment.stopFrame) {
      const frame = segment.stopFrame;
      timeAmbience(frame, frame);
      timeOuter(segment, frame, frame, false);
      waitAt(segment, result, refocus);
      return;
    }
    const { startFrame, stopFrame } = segment;
    view.dataset.state = 'playing';
    view.dataset.frame = String(startFrame);
    cancelHold();
    movie.replaceChildren(result.motion);
    reportStep(segment, result.stepArt);
    onTimeline?.(startFrame, stopFrame, (frame, action) => atFrame(startFrame, frame, action));
    if (carriedCue) {
      if (startFrame > carriedCue.throughFrame) clearCarriedCue();
      else if (stopFrame > carriedCue.throughFrame) atFrame(startFrame, carriedCue.throughFrame + 1, clearCarriedCue);
    }
    timePersistentHolds(startFrame, stopFrame);
    timeAmbience(startFrame, stopFrame);
    timeOuter(segment, startFrame, stopFrame, true);
    timeChoices(segment, startFrame, stopFrame);
    atFrame(startFrame, stopFrame, () => waitAt(segment, result, refocus));
  }

  advance.addEventListener('click', event => {
    if (signal.aborted || advance.hidden || view.dataset.state !== 'waiting') return;
    advanceTo(continueIndex(segments[index]), event);
  });
  outer.addEventListener('click', () => {
    if (signal.aborted || outer.hidden || outer.disabled) return;
    ending = true;
    view.dataset.state = 'ending';
    advance.hidden = true;
    showChoices(null, 0);
    outer.disabled = true;
    onNext();
  });

  void (async () => {
    try {
      const file = topicManifest ?? (chapter === 0 ? 'index.json' : `chapter-${chapter + 1}.json`);
      if (!/^[a-z\d][a-z\d._-]*\.json$/i.test(file)) throw new Error('Tutorial artwork unavailable');
      const response = await fetch(artPath + file, {
        redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      });
      if (!response.ok) throw new Error('Tutorial artwork unavailable');
      const manifest = await response.json();
      ({ frameRate, segments, cue, ambience = [], stage = [780, 680], prefetchChoices = chapter < 2 } = manifest);
      movieWidth = manifest.movieStage?.[0] ?? stage[0];
      if (signal.aborted) return;
      if (!Number.isFinite(frameRate) || frameRate <= 0 || !Array.isArray(segments) || !segments.length) {
        throw new Error('Tutorial timeline unavailable');
      }
      const { nextButton, buttons = {} } = manifest;
      outerPositions = [{ frame: 1, hit: nextButton.hit }, ...(manifest.outerPositions ?? [])];
      outer.style.zIndex = nextButton.depth ?? '';
      outerArt.style.zIndex = nextButton.depth ?? '';
      const branchArtwork = Object.entries(buttons).map(async ([name, definition]) => {
        const button = document.createElement(definition.hoverOnly ? 'span' : 'button');
        button.id = `onboarding-tutorial-${name}`;
        button.className = 'onboarding-tutorial-button';
        button.hidden = true;
        const art = document.createElement('div');
        art.className = 'onboarding-tutorial-button-art';
        art.setAttribute('aria-hidden', 'true');
        art.hidden = true;
        const state = { button, art, definition, target: null };
        if (definition.hoverOnly) {
          button.dataset.hoverOnly = '';
          button.setAttribute('aria-hidden', 'true');
          button.addEventListener('mousedown', event => event.preventDefault());
        } else {
          button.type = 'button';
          button.addEventListener('click', event => {
            if (button.hidden || button.disabled || state.target === null) return;
            advanceTo(segmentAt(state.target), event);
          });
        }
        choiceHolder.append(button, art);
        choices.set(name, state);
        state.pulseAnimation = await prepareButton(button, art, definition, name);
      });
      const needsCue = segments.some(segment => segment.control?.type === 'continue' && segment.cue !== false);
      const [initial, cueImage, decodedHolds] = await Promise.all([
        prepare(segments[0]), needsCue ? read(cue?.strip) : null, preparePersistentHolds(manifest.persistentHolds),
        prepareButton(outer, outerArt, { label: '任務的進行方式', shape: 'diamond', ...nextButton }),
        ...branchArtwork,
      ]);
      if (signal.aborted) return;
      if (!initial || needsCue && !cueImage) {
        throw new Error('Tutorial artwork unavailable');
      }
      persistentHolds = decodedHolds;
      if (cueImage) cue.image = cueImage;
      try {
        onEnter?.();
      } catch {
        if (!signal.aborted) onUnavailable('progress');
        return;
      }
      await play(false, initial);
    } catch {
      if (!signal.aborted) onUnavailable();
    }
  })();
  heading.focus({ preventScroll: true });
  return { advance: () => advance.click(), finish: () => outer.click() };
}
