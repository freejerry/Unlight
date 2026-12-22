import { burnDialogue, createDialogueText, DIALOGUE_FRAME_MS, SPEED } from './dialogue-text.js';
import { createFlashMovieInstance, loadFlashMovie } from './flash-movie.js';
import { artRasterScale } from './art-raster.js';

const clip = new URL('./story-anim/op_hukidashi.flm', import.meta.url);
// OpeningPop._DIALOGUE_WAIT and _DIALOGUE_DELAY, both slept through SleepThread.
const DIALOGUE_WAIT = 300 / SPEED;
const DIALOGUE_DELAY = 500 / SPEED;
const easeOutSine = 'cubic-bezier(.39, .575, .565, 1)';

const wait = (ms, signal) => new Promise(resolve => {
  if (signal.aborted) return resolve();
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
});

/**
 * OpeningPop: the duel opening's two speech balloons. Opening#getBringOnThread runs its anime thread once the stands
 * have slid in. `play` resolves when every line has burnt in; `bringOff` is getBringOffThread's half-second rise.
 * An empty line leaves its balloon hidden, and with both empty nothing shows.
 */
export function createOpeningPop(parent, { player = '', foe = '', onPlayerLine, signal }) {
  if (!player.length && !foe.length) return { play: async () => {}, bringOff: async () => {} };
  const document = parent.ownerDocument;
  const pop = document.createElement('div');
  pop.className = 'opening-pop';
  pop.hidden = true;
  parent.append(pop);
  const canvas = document.createElement('canvas');
  const scale = artRasterScale(canvas);
  canvas.width = 760 * scale;
  canvas.height = 680 * scale;
  pop.append(canvas);
  const texts = {
    player: player.length ? createDialogueText(pop, 'opening-pop-player') : null,
    foe: foe.length ? createDialogueText(pop, 'opening-pop-foe') : null,
  };
  const loading = loadFlashMovie(clip, { signal }).then(loaded => {
    const instance = createFlashMovieInstance(loaded);
    // swfinit stops the root at its start and hides both balloons; getAnimeThread shows the ones with a line.
    instance.child('hukidasi_p').visible = Boolean(texts.player);
    instance.child('hukidasi_e').visible = Boolean(texts.foe);
    return instance;
  }, () => null);

  async function play() {
    const instance = await loading;
    if (signal.aborted) return;
    const context = canvas.getContext('2d');
    // GoToPlayThread: the root plays from frame 1 and stops one frame before its last, without being waited for.
    let frame;
    let last = performance.now();
    const view = document.defaultView;
    const tick = now => {
      if (signal.aborted || !instance) return;
      while (now - last >= DIALOGUE_FRAME_MS && instance.frame < instance.frameCount - 1) {
        last += DIALOGUE_FRAME_MS;
        instance.step();
      }
      instance.draw(context, scale);
      if (instance.frame < instance.frameCount - 1) frame = view.requestAnimationFrame(tick);
    };
    if (instance) {
      instance.draw(context, scale);
      frame = view.requestAnimationFrame(tick);
      signal.addEventListener('abort', () => view.cancelAnimationFrame(frame), { once: true });
    }
    pop.hidden = false;
    const lines = [];
    if (texts.player) {
      await wait(DIALOGUE_WAIT, signal);
      lines.push(burnDialogue(texts.player, player, signal));
      // The pExec that burns the line also runs Voice.playDialogueVoice for a line with a Dialogue ID.
      if (!signal.aborted) onPlayerLine?.();
    }
    if (texts.foe) {
      lines.push(wait(DIALOGUE_DELAY, signal).then(() => burnDialogue(texts.foe, foe, signal)));
    }
    await Promise.all(lines);
  }

  async function bringOff() {
    if (signal.aborted || pop.hidden) return;
    const animation = pop.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(-150px)', opacity: 0 }],
      { duration: 500, easing: easeOutSine, fill: 'forwards' });
    signal.addEventListener('abort', () => animation.cancel(), { once: true });
    await animation.finished.then(() => {}, () => {});
  }

  return { play, bringOff };
}
