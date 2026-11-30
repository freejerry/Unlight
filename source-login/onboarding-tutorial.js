const artPath = '/source-login/onboarding-tutorial-art/';

function place(node, [x, y, width, height]) {
  Object.assign(node.style, {
    left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px`,
  });
}

async function readImage(document, layer) {
  if (!layer || !/^[a-z\d][a-z\d._-]*\.(?:png|webp)$/i.test(layer.file)) return null;
  const image = document.createElement('img');
  image.alt = '';
  image.draggable = false;
  place(image, [layer.x, layer.y, layer.width, layer.height]);
  image.src = artPath + layer.file;
  await image.decode();
  return image;
}

export function mountOnboardingTutorial(host, { chapter = 0, signal, onEnter, onNext, onUnavailable }) {
  const document = host.ownerDocument;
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
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const choices = new Map();
  let prepared = new Map();
  let frameTimers = [];
  let ambientRequest = 0;
  let ambientImage;
  let ambience;
  let segments;
  let frameRate;
  let outerPositions;
  let outerPosition;
  let cue;
  let index = 0;

  signal.addEventListener('abort', () => {
    frameTimers.forEach(timer => window.clearTimeout(timer));
    view.remove();
  }, { once: true });

  async function prepare(segment) {
    const [still, motion, hold] = await Promise.all([
      readImage(document, segment.still),
      reducedMotion.matches ? null : readImage(document, segment.motion).catch(() => null),
      reducedMotion.matches ? null : readImage(document, segment.hold).catch(() => null),
    ]).catch(() => []);
    return still && { still, motion, hold };
  }

  async function prepareButton(button, art, definition) {
    button.setAttribute('aria-label', definition.label);
    button.dataset.shape = definition.shape ?? 'rect';
    place(button, definition.hit);
    place(art, definition.hit);
    if (!definition.up) return;
    const layers = [definition.up, definition.over ?? definition.up,
      definition.down ?? definition.over ?? definition.up];
    const images = await Promise.all(layers.map(layer => readImage(document, layer)));
    if (definition.pulse) {
      const motion = reducedMotion.matches ? null : definition.pulse.motion;
      const pulse = await readImage(document, motion).catch(() => null)
        ?? await readImage(document, definition.pulse.still);
      images.splice(1, 0, pulse);
    }
    if (images.some(image => !image)) throw new Error('Tutorial controls unavailable');
    const states = definition.pulse ? ['up', 'pulse', 'over', 'down'] : ['up', 'over', 'down'];
    images.forEach((image, index) => { image.dataset.buttonState = states[index]; });
    art.append(...images);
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
      void readImage(document, layer).then(image => {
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

  function placeOuter(position, animate) {
    if (outerPosition === position) return;
    outerPosition = position;
    place(outer, position.hit);
    place(outerArt, position.hit);
    outerArt.style.opacity = position.opacity ?? '';
    outer.toggleAttribute('data-entering', Boolean(animate && position.enter));
  }

  function timeOuter(segment, start, stop, animate) {
    if (segment.outerHit) {
      placeOuter({ hit: segment.outerHit, enter: true }, animate);
      return;
    }
    placeOuter(outerPositions.findLast(position => position.frame <= start), animate);
    for (const position of outerPositions) {
      if (position.frame > start && position.frame <= stop) {
        atFrame(start, position.frame, () => placeOuter(position, animate));
      }
    }
  }

  function showChoices(entries, frame, stop) {
    for (const [name, { button, art }] of choices) {
      const choice = entries.find(entry => entry.button === name && (entry.fromFrame ?? stop) <= frame);
      button.hidden = !choice;
      art.hidden = !choice;
    }
  }

  function timeChoices(segment, start, stop) {
    const entries = segment.choices ?? [];
    showChoices(entries, start, segment.stopFrame);
    for (const fromFrame of new Set(entries.map(entry => entry.fromFrame ?? segment.stopFrame))) {
      if (fromFrame > start && fromFrame <= stop) {
        atFrame(start, fromFrame, () => showChoices(entries, fromFrame, segment.stopFrame));
      }
    }
  }

  function segmentAt(frame) {
    return segments.findIndex(segment => segment.startFrame === frame);
  }

  function continueIndex(segment) {
    return segment.control?.targetFrame ? segmentAt(segment.control.targetFrame) : index + 1;
  }

  function advanceTo(nextIndex) {
    if (signal.aborted || !segments[nextIndex]) return;
    const refocus = Boolean(document.activeElement?.closest('#onboarding-tutorial button'));
    advance.hidden = true;
    showChoices([], 0, 0);
    frameTimers.forEach(timer => window.clearTimeout(timer));
    frameTimers = [];
    index = nextIndex;
    view.dataset.state = 'loading';
    void play(refocus);
  }

  function waitAt(segment, { still, hold }, refocus) {
    if (signal.aborted) return;
    movie.replaceChildren(hold ?? still);
    view.dataset.frame = String(segment.stopFrame);
    const canAdvance = segment.control?.type === 'continue' && segments[continueIndex(segment)];
    view.dataset.state = canAdvance ? 'waiting' : 'checkpoint';
    if (!canAdvance) {
      const firstChoice = (segment.choices ?? []).find(choice => choices.has(choice.button));
      if (refocus) (choices.get(firstChoice?.button)?.button ?? outer).focus({ preventScroll: true });
      return;
    }
    // The root timeline stops while the nested page indicator keeps playing.
    const cueWindow = document.createElement('span');
    cueWindow.className = 'onboarding-tutorial-cue';
    const [x, y, width, height] = segment.cuePosition ?? [cue.x, cue.y, cue.width, cue.height];
    place(cueWindow, [x, y, cue.width, cue.height]);
    if (width !== cue.width || height !== cue.height) {
      cueWindow.style.transform = `scale(${width / cue.width}, ${height / cue.height})`;
    }
    cueWindow.append(cue.image);
    movie.append(cueWindow);
    place(advance, segment.control.hit);
    advance.setAttribute('aria-label', segment.control.label ?? '下一步');
    advance.dataset.targetFrame = String(segments[continueIndex(segment)].startFrame);
    advance.hidden = false;
    if (refocus) advance.focus({ preventScroll: true });
  }

  async function play(refocus, initialResult) {
    const result = initialResult ?? await (prepared.get(index) ?? prepare(segments[index]));
    if (signal.aborted) return;
    if (!result) return onUnavailable();
    const segment = segments[index];
    const queued = segment.control?.type === 'continue' ? [continueIndex(segment)]
      : (segment.choices ?? []).map(choice => segmentAt(choice.targetFrame));
    prepared = new Map(queued.filter(next => segments[next]).map(next => [next, prepare(segments[next])]));
    status.hidden = true;
    outer.hidden = false;
    outerArt.hidden = false;
    if (!result.motion || segment.startFrame === segment.stopFrame) {
      const frame = segment.stopFrame;
      timeAmbience(frame, frame);
      timeOuter(segment, frame, frame, false);
      timeChoices(segment, frame, frame);
      waitAt(segment, result, refocus);
      return;
    }
    const { startFrame, stopFrame } = segment;
    view.dataset.state = 'playing';
    view.dataset.frame = String(startFrame);
    movie.replaceChildren(result.motion);
    timeAmbience(startFrame, stopFrame);
    timeOuter(segment, startFrame, stopFrame, true);
    timeChoices(segment, startFrame, stopFrame);
    atFrame(startFrame, stopFrame, () => waitAt(segment, result, refocus));
  }

  advance.addEventListener('click', () => {
    if (signal.aborted || advance.hidden || view.dataset.state !== 'waiting') return;
    advanceTo(continueIndex(segments[index]));
  });
  outer.addEventListener('click', () => {
    if (signal.aborted || outer.hidden) return;
    outer.hidden = true;
    onNext();
  });

  void (async () => {
    try {
      const file = chapter === 0 ? 'index.json' : `chapter-${chapter + 1}.json`;
      const response = await fetch(artPath + file, {
        redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      });
      if (!response.ok) throw new Error('Tutorial artwork unavailable');
      const manifest = await response.json();
      ({ frameRate, segments, cue, ambience = [] } = manifest);
      if (signal.aborted) return;
      if (!Number.isFinite(frameRate) || frameRate <= 0 || !Array.isArray(segments) || !segments.length) {
        throw new Error('Tutorial timeline unavailable');
      }
      const { nextButton, buttons = {} } = manifest;
      outerPositions = [{ frame: 1, hit: nextButton.hit }, ...(manifest.outerPositions ?? [])];
      const branchArtwork = Object.entries(buttons).map(([name, definition]) => {
        const button = document.createElement('button');
        button.id = `onboarding-tutorial-${name}`;
        button.className = 'onboarding-tutorial-button';
        button.type = 'button';
        button.hidden = true;
        const art = document.createElement('div');
        art.className = 'onboarding-tutorial-button-art';
        art.setAttribute('aria-hidden', 'true');
        art.hidden = true;
        choiceHolder.append(button, art);
        choices.set(name, { button, art });
        button.addEventListener('click', () => {
          if (signal.aborted || button.hidden) return;
          const choice = segments[index].choices?.find(entry => entry.button === name);
          if (choice) advanceTo(segmentAt(choice.targetFrame));
        });
        return prepareButton(button, art, definition);
      });
      const [initial, cueImage] = await Promise.all([
        prepare(segments[0]), readImage(document, cue?.strip),
        prepareButton(outer, outerArt, { label: '任務的進行方式', shape: 'diamond', ...nextButton }),
        ...branchArtwork,
      ]);
      if (signal.aborted) return;
      if (!initial || segments.some(segment => segment.control?.type === 'continue') && !cueImage) {
        throw new Error('Tutorial artwork unavailable');
      }
      if (cue) cue.image = cueImage;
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
}
