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

export function mountOnboardingTutorial(host, { signal, onNext, onUnavailable }) {
  const document = host.ownerDocument;
  const view = document.createElement('section');
  view.id = 'onboarding-tutorial';
  view.dataset.state = 'loading';
  view.setAttribute('aria-labelledby', 'onboarding-tutorial-title');
  view.innerHTML = `
    <h1 id="onboarding-tutorial-title" class="sr-only" tabindex="-1">遊戲教學</h1>
    <div class="onboarding-tutorial-movie" aria-hidden="true"></div>
    <div class="onboarding-tutorial-ambience" aria-hidden="true"></div>
    <button id="onboarding-tutorial-continue" type="button" aria-label="下一步" hidden></button>
    <button id="onboarding-tutorial-outer-next" type="button" aria-label="任務的進行方式" hidden></button>
    <div class="onboarding-tutorial-outer-art" aria-hidden="true" hidden></div>
    <p class="onboarding-tutorial-status" role="status">教學載入中…</p>`;
  host.append(view);

  const heading = view.querySelector('h1');
  const movie = view.querySelector('.onboarding-tutorial-movie');
  const ambientHolder = view.querySelector('.onboarding-tutorial-ambience');
  const advance = view.querySelector('#onboarding-tutorial-continue');
  const outer = view.querySelector('#onboarding-tutorial-outer-next');
  const outerArt = view.querySelector('.onboarding-tutorial-outer-art');
  const status = view.querySelector('.onboarding-tutorial-status');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let frameTimers = [];
  let ambientRequest = 0;
  let ambientImage;
  let ambience;
  let segments;
  let frameRate;
  let nextButton;
  let cue;
  let index = 0;
  let prepared;

  signal.addEventListener('abort', () => {
    frameTimers.forEach(timer => window.clearTimeout(timer));
    view.remove();
  }, { once: true });

  async function prepare(segment) {
    const [still, motion] = await Promise.all([
      readImage(document, segment.still),
      reducedMotion.matches ? null : readImage(document, segment.motion).catch(() => null),
    ]).catch(() => []);
    return still && { still, motion };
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
      frameTimers.push(window.setTimeout(() => showAmbience(layer), (frame - start) * 1000 / frameRate));
    }
  }

  function placeOuter(hit) {
    place(outer, hit);
    place(outerArt, hit);
  }

  function waitAt(segment, still, refocus) {
    if (signal.aborted) return;
    movie.replaceChildren(still);
    view.dataset.frame = String(segment.stopFrame);
    const canAdvance = segment.control?.type === 'continue' && index + 1 < segments.length;
    view.dataset.state = canAdvance ? 'waiting' : 'checkpoint';
    if (!canAdvance) {
      if (refocus) outer.focus({ preventScroll: true });
      return;
    }
    // The root timeline stops while the nested page indicator keeps playing.
    const cueWindow = document.createElement('span');
    cueWindow.className = 'onboarding-tutorial-cue';
    place(cueWindow, [cue.x, cue.y, cue.width, cue.height]);
    cueWindow.append(cue.image);
    movie.append(cueWindow);
    place(advance, segment.control.hit);
    advance.hidden = false;
    if (refocus) advance.focus({ preventScroll: true });
  }

  async function play(refocus) {
    const result = await prepared;
    if (signal.aborted) return;
    if (!result) return onUnavailable();
    const segment = segments[index];
    const following = segments[index + 1];
    if (following) prepared = prepare(following);
    status.hidden = true;
    outer.hidden = false;
    outerArt.hidden = false;
    if (segment.outerHit) placeOuter(segment.outerHit);
    if (!result.motion || segment.startFrame === segment.stopFrame) {
      timeAmbience(segment.stopFrame, segment.stopFrame);
      waitAt(segment, result.still, refocus);
      return;
    }
    if (segment.outerHit) outer.dataset.entering = 'true';
    view.dataset.state = 'playing';
    view.dataset.frame = String(segment.startFrame);
    movie.replaceChildren(result.motion);
    frameTimers = [];
    timeAmbience(segment.startFrame, segment.stopFrame);
    const duration = (segment.stopFrame - segment.startFrame) * 1000 / frameRate;
    frameTimers.push(window.setTimeout(() => {
      delete outer.dataset.entering;
      waitAt(segment, result.still, refocus);
    }, duration));
  }

  advance.addEventListener('click', () => {
    if (signal.aborted || advance.hidden || view.dataset.state !== 'waiting') return;
    const refocus = document.activeElement === advance;
    advance.hidden = true;
    index += 1;
    view.dataset.state = 'loading';
    void play(refocus);
  });
  outer.addEventListener('click', () => {
    if (signal.aborted || outer.hidden) return;
    outer.hidden = true;
    onNext();
  });

  void (async () => {
    try {
      const response = await fetch(`${artPath}index.json`, {
        redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
      });
      if (!response.ok) throw new Error('Tutorial artwork unavailable');
      ({ frameRate, segments, nextButton, cue, ambience = [] } = await response.json());
      if (signal.aborted) return;
      if (!Number.isFinite(frameRate) || frameRate <= 0 || !Array.isArray(segments) || !segments.length) {
        throw new Error('Tutorial timeline unavailable');
      }
      prepared = prepare(segments[0]);
      const motionPulse = reducedMotion.matches ? null : nextButton.pulse.motion;
      const [up, over, down, cueImage, pulse] = await Promise.all([
        readImage(document, nextButton.up), readImage(document, nextButton.over),
        readImage(document, nextButton.down), readImage(document, cue.strip),
        readImage(document, motionPulse).catch(() => null).then(image => image ?? readImage(document, nextButton.pulse.still)),
      ]);
      if (signal.aborted) return;
      if (!up || !over || !down || !cueImage || !pulse) throw new Error('Tutorial controls unavailable');
      placeOuter(nextButton.hit);
      up.dataset.buttonState = 'up';
      over.dataset.buttonState = 'over';
      down.dataset.buttonState = 'down';
      pulse.dataset.buttonState = 'pulse';
      outerArt.append(up, pulse, over, down);
      cue.image = cueImage;
      await play(false);
    } catch {
      if (!signal.aborted) onUnavailable();
    }
  })();
  heading.focus({ preventScroll: true });
}
