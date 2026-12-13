// RaidHelpView / RaidHelpPanel for the full-screen client: a call for help (GlobalChat sc_send_help) drops in from the
// top of the window over whatever screen is open, waits, and slides away; tapping it accepts the call and opens the
// vortex. The rules are those of source-login/raid-help.js: one call at a time in arrival order, a call met while
// the view is switched off (battles, draws, open dialogs) is dropped, switching off cuts the wait short.
import { h } from './dom.js';
import { sound } from './audio.js';

const MOVE_MS = 1000; // TextMoveThread: 1.0 s in, 1.0 s out, EASE_OUT_SINE.
const WAIT_MS = 150 * 1000 / 24; // TextMoveThread._WAIT_CNT, 150 frames at the lobby's 24 fps.
const EASE = 'cubic-bezier(.39, .575, .565, 1)';

export function mountRaidHelp({ session, signal, onAccept }) {
  const text = h('span.rh-text');
  const banner = h('button.rh-banner', { type: 'button', hidden: true, 'aria-live': 'polite' },
    h('span.rh-mark.display', { 'aria-hidden': 'true' }, 'SOS'),
    text,
    h('span.rh-go', null, '前往', h('span.rh-arrow', { 'aria-hidden': 'true' }, '›')));
  document.body.append(banner);
  const queue = [];
  let update = true;
  let shown = null;
  let animation;
  let endWait;

  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  async function slide(from, to) {
    if (reduced()) { banner.style.translate = `-50% ${to}`; return; }
    animation = banner.animate([{ translate: `-50% ${from}` }, { translate: `-50% ${to}` }], { duration: MOVE_MS, easing: EASE, fill: 'forwards' });
    await animation.finished.catch(() => {});
  }

  async function play(help) {
    shown = { help, wait: true };
    text.textContent = `收到${help.name}傳來的求救信號`;
    banner.setAttribute('aria-label', `收到${help.name}傳來的求救信號，前往襲擊`);
    banner.hidden = false;
    await slide('-160%', '0%');
    if (signal.aborted) return;
    if (shown.wait) {
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, WAIT_MS);
        endWait = () => { clearTimeout(timer); resolve(); };
      });
      endWait = undefined;
      if (signal.aborted) return;
    }
    shown.hiding = true;
    await slide('0%', '-160%');
    if (signal.aborted) return;
    animation?.cancel();
    animation = undefined;
    banner.hidden = true;
    shown = null;
    next();
  }

  // RaidHelpView.waiting: an idle panel takes the oldest call; one met while the view is off is dropped.
  function next() {
    while (!shown && queue.length) {
      const help = queue.shift();
      if (update) void play(help);
    }
  }

  // RaidHelpPanel.setInterrupt.
  function interrupt() {
    if (!shown || shown.interrupted || shown.hiding) return;
    shown.interrupted = true;
    shown.wait = false;
    endWait?.();
  }

  banner.addEventListener('click', () => {
    if (!shown || !update) return;
    const { help } = shown;
    sound('click');
    interrupt();
    onAccept?.(help);
  });

  session.subscribeRaidHelp((help) => {
    queue.push({ ...help, name: String(help.name ?? '').replace('_rename', '') });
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
    // RaidHelpView.isUpdate: switched off, the banner hides and a shown call stops waiting.
    setUpdate(flag) {
      flag = Boolean(flag);
      if (flag === update) return;
      update = flag;
      banner.dataset.update = String(update);
      if (!update) interrupt();
      else next();
    },
    /** Test hook: show a call as if the server had sent it. */
    inject(help) { queue.push(help); next(); },
  };
}
