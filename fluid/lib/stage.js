// One scene on the stage at a time, changed the way the classic client changes them (source-login/login.js):
// the scene on stage stops taking input and fades out, it is taken off the stage whole, the next scene loads its
// art, and then fades in. The loading rose of Main.loadingStart covers a load that lasts (asset-preload.js).
import {
  createLoadProgress, mountLoadingMeter, preloadGroup, preloadUrls, registerLoadingRose, showLoadingRose, standFiles, withinTime,
} from '/source-login/asset-preload.js';
import { loadVectorArt } from '/source-login/vector-art.js';
import { h } from './dom.js';

// LobbyView's exit and the fade of the scenes opened from it: 0.8 s at the client's speed.
export const LOBBY_FADE_MS = 800 / 1.7;
// lobbyScenes in source-login/login.js: how each scene comes in and leaves. A scene whose classic view comes in with
// its own animation (enterMs 0 there: Lot, Library, Tutorial) fades in here, where that animation is not drawn.
const SCENES = {
  darkroom: { leave: LOBBY_FADE_MS + 500 / 1.7 },
  library: { leave: LOBBY_FADE_MS * 2, fadeOut: LOBBY_FADE_MS },
  shop: { enter: 200 / 1.7 },
  tutorial: { leave: 1500 / 1.7, fadeOut: 1000 / 1.7 },
};
// preload-manifest.json groups: the Lobby's art before the Lobby (Main.loadingStart … loadingEnd), the map's before
// the Quest map (QuestView#show). A slow file never holds a scene for good.
const PRELOAD = { lobby: ['lobby', 30_000], quest: ['questMap', 20_000] };
const DUEL_PRELOAD_LIMIT_MS = 20_000;
const SINE_OUT = 'cubic-bezier(.39, .575, .565, 1)';
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const ROSE_IN_MS = 1000;
const ROSE_OUT_MS = 300;
let roseMovie = null;
const loadRose = () => (roseMovie ??= loadVectorArt('/source-login/title-art/loading.json').catch(() => { roseMovie = null; return null; }));
// The embedded movie's frame-100 script jumps to authored frame 23 (source-login/stage.js roseFrame).
function roseFrame(elapsed) {
  const tick = Math.floor(Math.max(0, elapsed) * 24 / 1000);
  return tick < 99 ? tick : 22 + (tick - 99) % 77;
}

// The rose with "Now Loading..." in the middle of a dark matte, and the meter of the files it waits for under it.
registerLoadingRose((parent, progress) => {
  const picture = h('canvas');
  const overlay = h('div.app-loading', { 'aria-hidden': 'true' }, h('div.app-loading-rose', null, picture));
  const status = h('p.sr-only', { role: 'status' }, 'Now Loading…');
  parent.append(overlay, status);
  const meter = progress ? mountLoadingMeter(overlay.firstElementChild, progress) : null;
  const context = picture.getContext('2d');
  const start = performance.now();
  let movie = null;
  let previous = -1;
  let exit = null;
  let request = 0;
  void loadRose().then((value) => { movie = value; });
  function remove() {
    cancelAnimationFrame(request);
    overlay.remove();
    status.remove();
  }
  function draw(timestamp) {
    if (!overlay.isConnected) return remove();
    const elapsed = Math.max(0, timestamp - start);
    if (exit !== null && timestamp - exit >= ROSE_OUT_MS) return remove();
    const opacity = reduced() ? 1 : Math.sin(Math.min(elapsed / ROSE_IN_MS, 1) * Math.PI / 2);
    const fade = exit === null ? 1 : Math.cos(Math.min((timestamp - exit) / ROSE_OUT_MS, 1) * Math.PI / 2);
    overlay.style.opacity = String(opacity * fade);
    if (movie) {
      const index = reduced() ? 0 : roseFrame(elapsed);
      if (index !== previous) {
        previous = index;
        try {
          const frame = movie.rasterize(index, { scale: Math.min(2, devicePixelRatio || 1) });
          if (picture.width !== frame.width || picture.height !== frame.height) {
            picture.width = frame.width;
            picture.height = frame.height;
          }
          context.clearRect(0, 0, picture.width, picture.height);
          context.drawImage(frame.image, 0, 0);
        } catch { /* the meter still reports the load */ }
      }
    }
    meter?.update(1);
    request = requestAnimationFrame(draw);
  }
  request = requestAnimationFrame(draw);
  return { stop() { if (exit === null) exit = performance.now(); } };
});

function fade(node, from, to, duration) {
  if (reduced() || !(duration > 0) || !node.isConnected) {
    node.style.opacity = String(to);
    return Promise.resolve();
  }
  const animation = node.animate([{ opacity: from }, { opacity: to }], { duration, easing: SINE_OUT, fill: 'both' });
  return animation.finished.then(() => { node.style.opacity = String(to); animation.cancel(); }, () => {});
}

/**
 * createStage(app, screens, { onChange, onError }) → { go(name, params), current }
 * screens[name](host, signal, params) mounts a scene into its own host element and resolves once it can be shown.
 */
export function createStage(app, screens, { onChange = () => {}, onError = () => {} } = {}) {
  let shown = null; // { name, host, controller, leaving }
  let turn = 0;

  function leave(scene) {
    if (scene.leaving) return scene.leaving;
    scene.host.inert = true;
    const config = SCENES[scene.name] ?? {};
    const out = config.fadeOut ?? config.leave ?? LOBBY_FADE_MS;
    const hold = Math.max(0, (config.leave ?? out) - out);
    // LotView and LibraryView join their remaining hide threads after fading to black.
    scene.leaving = fade(scene.host, Number(getComputedStyle(scene.host).opacity), 0, out)
      .then(() => (hold && !reduced() ? new Promise((resolve) => setTimeout(resolve, hold)) : null));
    return scene.leaving;
  }

  async function go(name, params) {
    const mine = ++turn;
    onChange(name, 'leaving');
    if (shown) await leave(shown);
    if (mine !== turn) return;
    // The old scene goes whole: its signal ends what it runs, its host takes every node it made with it.
    shown?.controller.abort();
    shown?.host.remove();
    const controller = new AbortController();
    const { signal } = controller;
    const host = h('div.app-scene', { dataset: { scene: name } });
    host.style.opacity = '0';
    host.inert = true;
    const scene = { name, host, controller, leaving: null };
    shown = scene;
    app.dataset.screen = name;
    app.append(host);
    onChange(name, 'loading');
    const progress = createLoadProgress();
    const rose = showLoadingRose(app, { signal, progress });
    const [group, limit] = PRELOAD[name] ?? [];
    try {
      await Promise.all([
        group ? withinTime(preloadGroup(group, { progress }), limit, signal) : null,
        screens[name](host, signal, params),
      ]);
    } catch (error) {
      if (!signal.aborted) onError(error);
    }
    rose.stop();
    if (mine !== turn || signal.aborted) return;
    host.inert = false;
    onChange(name, 'entering');
    await fade(host, 0, 1, SCENES[name]?.enter ?? LOBBY_FADE_MS);
    if (mine === turn) onChange(name, 'shown');
  }

  return { go, get current() { return shown?.name ?? null; }, get signal() { return shown?.controller.signal ?? null; } };
}

/**
 * GameView#loading: a duel's shared art, sounds and the files of its own characters are loaded before the duel is
 * put on the stage; the rose covers the wait only when it lasts (source-login/quest-battle-entry.js preloadDuelArt).
 */
export async function preloadDuel(parent, { stands = {}, cardIds = [], raid = false, signal } = {}) {
  const files = cardIds.flatMap((id) => standFiles(stands?.[id]).map((file) => `/source-login/battle-card-art/${file}`));
  const progress = createLoadProgress();
  const rose = showLoadingRose(parent, { signal, progress });
  try {
    await withinTime(Promise.all([
      preloadGroup('battle', { progress }), preloadGroup('battleSounds', { progress }), raid && preloadGroup('raid', { progress }),
      preloadUrls(files, { progress }),
    ]), DUEL_PRELOAD_LIMIT_MS, signal);
  } finally {
    rose.stop();
  }
}
