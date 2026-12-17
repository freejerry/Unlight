// RaidHelpView and RaidHelpPanel: the banner of a call for help, shown over every view of the stage.
import { waitStageFrames } from './stage-clock.js';

const MOVE_MS = 1000; // TextMoveThread: y -100 to 0 and back, 1.0 s each, EASE_OUT_SINE.
const WAIT_FRAMES = 150; // TextMoveThread._WAIT_CNT stage frames (24 fps in the lobby, 24 × SPEED in QuestView).
const START_Y = -100;
const sineOut = CSS.supports('animation-timing-function', 'linear(0, .7071, 1)')
  ? 'linear(0, .1951, .3827, .5556, .7071, .8315, .9239, .9808, 1)'
  : 'cubic-bezier(.39, .575, .565, 1)';

export function mountRaidHelp(host, { session, signal, onAccept }) {
  const document = host.ownerDocument;
  const banner = document.createElement('button');
  banner.type = 'button';
  banner.id = 'raid-help-banner';
  banner.className = 'raid-help-banner';
  banner.hidden = true;
  // A TextArea starts its text at the top: the first line sits under the 1 px border and the 2 px gutter.
  const label = banner.appendChild(document.createElement('span'));
  const queue = [];
  let update = true;
  let shown = null;
  let animation;
  let endWait;

  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  async function slide(from, to) {
    if (reduced()) {
      banner.style.translate = `0 ${to}px`;
      return;
    }
    animation = banner.animate([{ translate: `0 ${from}px` }, { translate: `0 ${to}px` }],
      { duration: MOVE_MS, easing: sineOut, fill: 'forwards' });
    await animation.finished.catch(() => {});
  }

  // RaidHelpPanel.initPanel to finishMove.
  async function play(help) {
    shown = { help, waitFrames: WAIT_FRAMES };
    label.textContent = `收到${help.name}傳來的求救信號`;
    banner.hidden = false;
    host.append(banner);
    await slide(START_Y, 0);
    if (signal.aborted) return;
    // TextMoveThread.cntReset: an interrupt during the first move ends the wait as soon as that move is over.
    if (shown.waitFrames > 0) {
      const waitScope = new AbortController();
      endWait = () => waitScope.abort();
      await waitStageFrames(shown.waitFrames, AbortSignal.any([signal, waitScope.signal]));
      endWait = undefined;
      if (signal.aborted) return;
    }
    shown.hiding = true;
    await slide(0, START_Y);
    if (signal.aborted) return;
    animation?.cancel();
    animation = undefined;
    banner.hidden = true;
    banner.remove();
    shown = null;
    next();
  }

  // RaidHelpView.waiting: an idle panel takes the oldest call; a call met while the view is switched off is dropped.
  function next() {
    while (!shown && queue.length) {
      const help = queue.shift();
      if (update) void play(help);
    }
  }

  // RaidHelpPanel.setInterrupt: the wait count goes to zero while the panel is still shown.
  function interrupt() {
    if (!shown || shown.interrupted || shown.hiding) return;
    shown.interrupted = true;
    shown.waitFrames = 0;
    endWait?.();
  }

  banner.addEventListener('click', () => {
    // RaidHelpPanel.clickHandler and RaidHelpView.panelClick.
    if (!shown || !update) return;
    const { help } = shown;
    interrupt();
    onAccept?.(help);
  });

  session.subscribeRaidHelp((help) => {
    queue.push({ ...help, name: help.name.replace('_rename', '') });
    next();
  }, { signal });

  signal.addEventListener('abort', () => {
    endWait?.();
    animation?.cancel();
    banner.remove();
    queue.length = 0;
    shown = null;
  }, { once: true });

  return {
    // RaidHelpView.isUpdate: the panel's container is hidden and a moving panel is interrupted when switched off.
    setUpdate(flag) {
      update = Boolean(flag);
      banner.dataset.update = String(update);
      if (!update) interrupt();
      else next();
    },
  };
}
