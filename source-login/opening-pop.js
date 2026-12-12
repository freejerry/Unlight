import { burnDialogue, createDialogueText, DIALOGUE_FRAME_MS, SPEED } from './dialogue-text.js';
import { createStackedVideo, loadStackedVideo } from './stacked-video.js';

const movies = new URL('./story-movie/', import.meta.url);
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
  const texts = {
    player: player.length ? createDialogueText(pop, 'opening-pop-player') : null,
    foe: foe.length ? createDialogueText(pop, 'opening-pop-foe') : null,
  };
  // swfinit stops the root at its start and hides both balloons; getAnimeThread shows the ones with a line. The
  // baked movie has one picture per pair of shown balloons (bake_swf_art.mjs).
  const loading = fetch(new URL('index.json', movies), { redirect: 'error', signal }).then(async response => {
    if (!response.ok) throw new Error('Story movies unavailable.');
    const { openingPop } = await response.json();
    const movie = openingPop.variants[`${texts.player ? 'p' : ''}${texts.foe ? 'e' : ''}`];
    const player = createStackedVideo(await loadStackedVideo(new URL(movie.file, movies), { signal }),
      { width: movie.width, height: movie.height, frameRate: openingPop.frameRate });
    Object.assign(player.canvas.style, { left: `${movie.x}px`, top: `${movie.y}px`, width: `${movie.width}px`,
      height: `${movie.height}px` });
    pop.prepend(player.canvas);
    signal.addEventListener('abort', () => player.dispose(), { once: true });
    await player.ready;
    return { player, rate: 1000 / openingPop.frameRate / DIALOGUE_FRAME_MS };
  }).catch(() => null);

  async function play() {
    const movie = await loading;
    if (signal.aborted) return;
    // GoToPlayThread: the root plays from frame 1 and stops one frame before its last, without being waited for.
    void movie?.player.play(movie.rate);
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
