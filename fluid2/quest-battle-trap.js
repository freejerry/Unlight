// StandCharaImage.playTrapUpdateEffect and playTrapActionEffect: the marks of laid traps and the pillar of a sprung one.
import { playQuestBattleEffect } from './bgm.js';
import { stageFramesBetween } from './stage-clock.js';

const hitArt = new URL('./quest-hit-art/', import.meta.url);
const standX = { player: [288, 184, 80], opponent: [472, 576, 680] }; // StandCharaImage.DIS_X_SET
const standY = 416;
let manifest;

function loadTraps() {
  manifest ??= fetch(new URL('index.json', hitArt), { redirect: 'error' })
    .then(response => (response.ok ? response.json() : null))
    .then(index => index?.traps ?? null)
    .catch(() => {
      manifest = undefined;
      return null;
    });
  return manifest;
}

function paint(image, frame, x, y) {
  if (!frame || !/^[a-z0-9-]+\.png$/.test(frame.file)) {
    image.hidden = true;
    return;
  }
  const source = new URL(frame.file, hitArt).href;
  if (image.src !== source) image.src = source;
  image.width = frame.width;
  image.height = frame.height;
  image.style.left = `${x + frame.x}px`;
  image.style.top = `${y + frame.y}px`;
  image.hidden = false;
}

export function createQuestBattleTraps(layer, signal) {
  const document = layer.ownerDocument;
  const marks = new Map();
  let shown = 0;
  let queue = Promise.resolve();
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function sprite(className) {
    const image = document.createElement('img');
    image.className = className;
    image.alt = '';
    image.hidden = true;
    layer.append(image);
    return image;
  }

  // TrapEffect.onAnimeComplete: two turns left shows frame 1, one turn left frame 2, none hides the mark.
  function update(art, { side, kind, distance, turn, visible }) {
    // StandChara.playerTrapUpdateHandler: a trap laid for the player stays unseen unless the server marks it visible.
    if (side === 'player' && !visible) return;
    const track = art.mark?.[kind];
    if (!track) return;
    const key = `${side}:${kind}`;
    const x = standX[side][distance - 1];
    let mark = marks.get(key);
    if (!mark) {
      if (turn === 0) return;
      mark = { image: sprite('quest-battle-trap-mark'), turn: undefined, x: undefined };
      mark.image.dataset.side = side;
      mark.image.dataset.kind = kind;
      marks.set(key, mark);
    } else if (mark.turn === turn && mark.x === x && !mark.image.hidden) return;
    mark.turn = turn;
    mark.x = x;
    mark.image.dataset.turn = String(turn);
    if (turn > 0 && turn < 3) paint(mark.image, track.frames[Math.min(2 - turn, track.frames.length - 1)], x, standY + track.y);
    else if (turn < 1) mark.image.hidden = true;
  }

  // TrapActionEffect: the clip plays its 11 frames at alpha 0.9, and the effect fades and leaves after a second.
  function action(art, { side, kind, distance }) {
    const track = art.action?.[kind];
    if (!track) return;
    playQuestBattleEffect('trap', signal);
    if (reduced()) return;
    const image = sprite('quest-battle-trap-action');
    image.dataset.side = side;
    image.dataset.kind = kind;
    image.style.opacity = '.9';
    const x = standX[side][distance - 1] + track.x;
    const start = performance.now();
    let request;
    const stop = () => {
      cancelAnimationFrame(request);
      signal.removeEventListener('abort', stop);
      image.remove();
    };
    const tick = (now) => {
      const elapsed = now - start;
      if (signal.aborted || elapsed >= 1500) return stop();
      // TrapActionEffect's timeline advances once per stage frame; the delay and the fade are BetweenAS3 time.
      const index = Math.floor(stageFramesBetween(start, now));
      paint(image, track.frames[Math.min(index, track.frames.length - 1)], x, standY + track.y);
      // BetweenAS3.tween alpha 1 to 0 over 0.5 s, EASE_IN_SINE, after the one second delay.
      if (elapsed > 1000) image.style.opacity = String(.9 * Math.cos(Math.PI * (elapsed - 1000) / 1000));
      request = requestAnimationFrame(tick);
    };
    signal.addEventListener('abort', stop, { once: true });
    request = requestAnimationFrame(tick);
  }

  return {
    /** Play the trap events the snapshot gained, in their arrival order. */
    sync(events = []) {
      const fresh = events.filter(({ sequence }) => sequence > shown);
      if (!fresh.length) return;
      shown = fresh.at(-1).sequence;
      queue = queue.then(loadTraps).then(art => {
        if (!art || signal.aborted) return;
        for (const event of fresh) (event.op === 'action' ? action : update)(art, event);
        layer.dataset.marks = String([...marks.values()].filter(({ image }) => !image.hidden).length);
      });
    },
  };
}
