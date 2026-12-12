// Screens not yet redrawn for the responsive client open in the classic fixed-stage client, framed and scaled to fit
// the window without distortion. The frame reuses this page's session (see classic/classic-boot.js), and hands the
// player back to the responsive Lobby when they return to the classic Lobby.
import { h } from '../lib/dom.js';
import { playScene } from '../lib/audio.js';

const STAGE_W = 780;
const STAGE_H = 680;

// Every call through the frame is scoped to the frame's lifetime: subscriptions and waits made by the classic views
// end when the frame closes, and the classic client cannot close the shared connection.
function scopedSession(session, frameSignal, onClose) {
  const scope = arg => {
    if (!arg || typeof arg !== 'object' || Array.isArray(arg) || ArrayBuffer.isView(arg)) return arg;
    if (!('signal' in arg)) return arg;
    const signals = arg.signal ? [arg.signal, frameSignal] : [frameSignal];
    let signal;
    try { signal = AbortSignal.any(signals); } catch { signal = arg.signal ?? frameSignal; }
    return { ...arg, signal };
  };
  return new Proxy(session, {
    get(target, prop) {
      if (prop === 'close') return () => { onClose('close'); return Promise.resolve(); };
      const value = Reflect.get(target, prop);
      if (typeof value !== 'function') return value;
      const subscribe = typeof prop === 'string' && /^subscribe/.test(prop);
      return function scoped(...args) {
        let mapped = args.map(scope);
        if (subscribe && !mapped.some(arg => arg && typeof arg === 'object' && 'signal' in arg)) {
          mapped = [...mapped, { signal: frameSignal }];
        }
        return value.apply(target, mapped);
      };
    },
  });
}

export function mountClassic(host, { signal, app, target, returnTo = 'lobby' }) {
  playScene(null);
  const frameScope = new AbortController();
  const frame = h('iframe.classic-frame', { title: 'Unlight', src: '/fluid/classic.html', allow: 'autoplay; fullscreen' });
  frame.width = STAGE_W;
  frame.height = STAGE_H;
  const spinner = h('div.loading.classic-loading', { role: 'progressbar', 'aria-label': '載入中' }, h('i'));
  const backdrop = h('div.classic-backdrop', { 'aria-hidden': 'true' });
  const leave = h('button.btn.classic-leave', { type: 'button', hidden: true, on: { click: () => exit('button') } }, '返回大廳');
  const root = h('section.screen.classic', { dataset: { state: 'loading' } }, backdrop, h('div.classic-stage', null, frame), leave, spinner);
  host.append(root);

  let exited = false;
  const alwaysLeave = false;
  function exit(reason) {
    if (exited || signal.aborted) return;
    exited = true;
    frameScope.abort();
    if (reason === 'title' || reason === 'close') app.logout();
    else app.go(returnTo);
  }
  globalThis.fluidClassicBridge = {
    target,
    session: scopedSession(app.session, frameScope.signal, exit),
    reveal({ lobby = false } = {}) {
      if (signal.aborted) return;
      root.dataset.state = lobby ? 'lobby' : 'ready';
      spinner.remove();
      leave.hidden = !lobby && !alwaysLeave;
      frame.focus();
    },
    exit,
  };

  const fit = () => {
    const width = innerWidth;
    const height = innerHeight;
    // The art is 760 wide; the 20 px gutter at the stage's right may be cropped when width is tight.
    const scale = Math.min(width / (STAGE_W - 20), height / STAGE_H);
    root.style.setProperty('--classic-scale', String(scale));
  };
  fit();
  addEventListener('resize', fit);
  signal.addEventListener('abort', () => {
    removeEventListener('resize', fit);
    frameScope.abort();
    if (globalThis.fluidClassicBridge?.target === target) delete globalThis.fluidClassicBridge;
    root.dataset.leaving = '';
    setTimeout(() => { frame.src = 'about:blank'; root.remove(); }, 350);
  }, { once: true });
  return root;
}
