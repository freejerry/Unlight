// Flash keeps running while its window is hidden or covered; a browser stops animation frames there and slows
// timers, so a battle would wait for the player to come back. This module, loaded before every other one, keeps
// the three clocks the client uses moving: frame callbacks, timers set while hidden, and Web Animations.
const nativeFrame = window.requestAnimationFrame.bind(window);
const nativeSetTimeout = window.setTimeout.bind(window);
const nativeSetInterval = window.setInterval.bind(window);
const nativeClearTimeout = window.clearTimeout.bind(window);
const nativeClearInterval = window.clearInterval.bind(window);
const tickMs = 50;
const starvedMs = 200;
const workerSource = `
  const timers = new Map();
  setInterval(() => postMessage(0), ${tickMs});
  onmessage = ({ data: [id, delay, repeat] }) => {
    clearTimeout(timers.get(id));
    clearInterval(timers.get(id));
    timers.delete(id);
    if (delay === undefined) return;
    timers.set(id, (repeat ? setInterval : setTimeout)(() => {
      if (!repeat) timers.delete(id);
      postMessage(id);
    }, delay));
  };
`;

let worker = null;
try {
  // A worker's timers are not slowed for hidden pages.
  worker = new Worker(URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' })));
} catch {
  nativeSetInterval(() => tick(), tickMs);
}

const report = error => { nativeSetTimeout(() => { throw error; }); };

// Frame callbacks: one native request serves the queue; the worker tick serves it when no frame came.
let frames = new Map();
let frameSequence = 0;
let framePending = false;
let oldestFrameRequest = 0;
let lastNativeFrame = performance.now();
const flushFrames = time => {
  const batch = frames;
  frames = new Map();
  for (const callback of batch.values()) {
    try { callback(time); } catch (error) { report(error); }
  }
};
window.requestAnimationFrame = callback => {
  if (!frames.size) oldestFrameRequest = performance.now();
  frames.set(++frameSequence, callback);
  if (!framePending) {
    framePending = true;
    nativeFrame(time => {
      framePending = false;
      lastNativeFrame = performance.now();
      flushFrames(time);
    });
  }
  return frameSequence;
};
window.cancelAnimationFrame = id => { frames.delete(id); };
const heartbeat = () => {
  lastNativeFrame = performance.now();
  nativeFrame(heartbeat);
};
nativeFrame(heartbeat);

// Timers set while the page is hidden run on the worker. Their ids sit above the browser's own.
const workerTimers = new Map();
let timerSequence = 2 ** 30;
const setWorkerTimer = (repeat, handler, delay, parameters) => {
  if (typeof handler !== 'function') return (repeat ? nativeSetInterval : nativeSetTimeout)(handler, delay, ...parameters);
  const id = ++timerSequence;
  workerTimers.set(id, { repeat, run: () => handler(...parameters) });
  worker.postMessage([id, Math.max(0, Number(delay) || 0), repeat]);
  return id;
};
const clearTimer = (id, native) => {
  if (workerTimers.delete(id)) worker.postMessage([id]);
  else native(id);
};
if (worker) {
  window.setTimeout = (handler, delay, ...parameters) => (document.hidden
    ? setWorkerTimer(false, handler, delay, parameters) : nativeSetTimeout(handler, delay, ...parameters));
  window.setInterval = (handler, delay, ...parameters) => (document.hidden
    ? setWorkerTimer(true, handler, delay, parameters) : nativeSetInterval(handler, delay, ...parameters));
  window.clearTimeout = id => clearTimer(id, nativeClearTimeout);
  window.clearInterval = id => clearTimer(id, nativeClearInterval);
  worker.onmessage = ({ data: id }) => {
    if (id === 0) return tick();
    const timer = workerTimers.get(id);
    if (!timer) return;
    if (!timer.repeat) workerTimers.delete(id);
    try { timer.run(); } catch (error) { report(error); }
  };
}

// Web Animations follow the document timeline, which stands still without frames. While starved, running finite
// animations are moved by wall time and finished at their end, so code waiting on `finished` goes on.
let moved = new WeakMap();
function advanceAnimations(now) {
  for (const animation of document.getAnimations()) {
    const end = animation.effect?.getComputedTiming().endTime;
    const rate = animation.playbackRate;
    if (animation.playState !== 'running' || typeof end !== 'number' || !Number.isFinite(end) || !(rate > 0)) continue;
    let start = moved.get(animation);
    if (!start) moved.set(animation, start = { wall: now, at: Number(animation.currentTime) || 0 });
    const time = start.at + (now - start.wall) * rate;
    try {
      if (time >= end) animation.finish();
      else animation.currentTime = time;
    } catch (error) { report(error); }
  }
}

function tick() {
  const now = performance.now();
  if (!document.hidden && now - lastNativeFrame < starvedMs) {
    moved = new WeakMap();
    return;
  }
  advanceAnimations(now);
  if (frames.size && now - oldestFrameRequest >= 16) flushFrames(now);
}
