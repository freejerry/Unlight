// Flash's stage frame rate. A loaded movie, a timeline and a Thread advance one step per stage frame, so they run
// at whatever rate the stage has; BetweenAS3 tweens and Timers run on the clock and do not.
// - The stage starts at 24 fps.
// - QuestView#show, GameView#loading and RaidView#loading set 24 × Unlight.SPEED. Only the views' finalize sets 24
//   again, so the match room list after a duel and the Raid map after a Raid battle keep the faster rate.
// - FeatScene's FEAT_FPS_DOWN drops a battle to 24 fps when a feat use arrives, and its FEAT_FPS_UP restores
//   24 × SPEED 2.5 s later (one timer per use, so the first restore ends an overlapping drop).
export const SPEED = 1.7; // Unlight.SPEED in Main.as
export const BASE_FPS = 24;
export const BATTLE_FPS = 24 * SPEED;
export const FEAT_FPS_WINDOW_MS = 2500;

const now = () => performance.now();
const rates = [[-Infinity, BASE_FPS]];
const drops = [];
const followers = new Set();
const rateListeners = new Set();
let refreshTimers = [];

function baseAt(time) {
  let fps = BASE_FPS;
  for (const [from, rate] of rates) if (from <= time) fps = rate;
  return fps;
}

/** The feat drop's state at `time` from these use arrival times (the last FPS event at or before it wins). */
function droppedAt(time, list) {
  let last = -Infinity;
  let dropped = false;
  for (const drop of list) {
    if (drop <= time && drop >= last) [last, dropped] = [drop, true];
    const restore = drop + FEAT_FPS_WINDOW_MS;
    if (restore <= time && restore > last) [last, dropped] = [restore, false];
  }
  return dropped;
}

/** The stage rate at `time`. `list` replaces the recorded feat uses (inside a battle the base is 24 × SPEED). */
export function stageFpsAt(time = now(), list) {
  if (list) return droppedAt(time, list) ? BASE_FPS : BATTLE_FPS;
  return droppedAt(time, drops) ? BASE_FPS : baseAt(time);
}

/** How many stage frames pass between two times. */
export function stageFramesBetween(start, end) {
  if (!(end > start)) return 0;
  const marks = [start, end];
  for (const [from] of rates) if (from > start && from < end) marks.push(from);
  for (const drop of drops) {
    for (const mark of [drop, drop + FEAT_FPS_WINDOW_MS]) if (mark > start && mark < end) marks.push(mark);
  }
  marks.sort((left, right) => left - right);
  let frames = 0;
  for (let index = 1; index < marks.length; index += 1) {
    frames += (marks[index] - marks[index - 1]) * stageFpsAt(marks[index - 1]) / 1000;
  }
  return frames;
}

function refresh() {
  const time = now();
  for (const follower of followers) {
    const { animation, fps } = follower;
    if (animation.playState === 'finished' || animation.playState === 'idle') {
      followers.delete(follower);
      continue;
    }
    const rate = stageFpsAt(time) / fps;
    if (animation.playbackRate !== rate) animation.updatePlaybackRate(rate);
  }
}

function scheduleRefresh(at) {
  const delay = at - now();
  if (delay <= 0) { refresh(); return; }
  const timer = window.setTimeout(() => {
    refreshTimers = refreshTimers.filter(item => item !== timer);
    refresh();
  }, delay);
  refreshTimers.push(timer);
}

/** A view sets the stage rate (24 or 24 × SPEED) from now on. */
export function setStageRate(fps, time = now()) {
  if (baseAt(time) === fps) return;
  rates.push([time, fps]);
  for (const listener of rateListeners) listener(fps);
  // Old changes no longer matter once a later one covers them.
  while (rates.length > 2 && rates[1][0] < time - 60 * 60 * 1000) rates.splice(1, 1);
  scheduleRefresh(time);
}

/** Call `listener(fps)` when a view changes the stage rate, until the signal aborts. */
export function onStageRateChange(listener, signal) {
  rateListeners.add(listener);
  signal?.addEventListener('abort', () => rateListeners.delete(listener), { once: true });
}

/** A feat use arrived at `time`: FeatScene drops the stage to 24 fps until 2.5 s later. */
export function noteFeatFpsDrop(time) {
  if (!Number.isFinite(time) || drops.includes(time)) return;
  drops.push(time);
  drops.sort((left, right) => left - right);
  scheduleRefresh(time);
  scheduleRefresh(time + FEAT_FPS_WINDOW_MS);
}

/**
 * Keep a Web Animation whose duration counts frames at `fps` on the stage clock: its playback rate follows the
 * stage rate until it finishes or is cancelled.
 */
export function followStageRate(animation, fps) {
  if (!animation) return animation;
  const follower = { animation, fps };
  followers.add(follower);
  const forget = () => followers.delete(follower);
  animation.addEventListener('finish', forget, { once: true });
  animation.addEventListener('cancel', forget, { once: true });
  const rate = stageFpsAt() / fps;
  if (rate !== 1) animation.updatePlaybackRate(rate);
  return animation;
}

/** The times stage frames 1…count show when frame 1 shows at `start`. */
export function stageFrameTimes(start, count, list) {
  const times = [start];
  while (times.length < count) times.push(times.at(-1) + 1000 / stageFpsAt(times.at(-1), list));
  return times;
}

// Server.commandShift hands QuestView/GameView/RaidView#eventWait one command per pass. A command whose handler
// queues nothing still costs two stage frames (the empty SerialExecutor runs, then finalizes), so changes that
// several commands make directly (statuses, traps, bonuses) never land on the same frame.
export const COMMAND_FRAMES = 2;
// addNoWaitViewSequence queues a ClousureThread that starts the effect: the executor starts it on the next frame,
// it runs and then finalizes, and the executor finalizes, so the next command comes four frames later.
export const NO_WAIT_COMMAND_FRAMES = 4;

// A command another view still holds (a status waiting for its exchange) keeps later ones back at most this long.
const ORDER_HOLD_MS = 8000;
const ORDER_POLL_MS = 1000 / BATTLE_FPS;

/**
 * One battle's command slots: `delay()` is how long until the next directly applied command may show.
 * With the command's arrival order (`order`), views that apply commands separately still take Flash's single
 * queue: an earlier registered command goes first, and every command between two shown ones costs its two frames.
 */
export function createCommandPacer() {
  let last = -Infinity;
  let slot = COMMAND_FRAMES;
  let lastOrder = null;
  let lastOrderAt = -Infinity;
  let lastOrderSlot = COMMAND_FRAMES;
  const waiting = new Map();
  return {
    /** A view holds the command of this order and will show it later. */
    register(order, time = now()) {
      if (Number.isSafeInteger(order) && !waiting.has(order) && !(lastOrder !== null && order <= lastOrder)) {
        waiting.set(order, time);
      }
    },
    delay(time = now(), order) {
      let remaining = slot - stageFramesBetween(last, time);
      if (Number.isSafeInteger(order)) {
        for (const [other, since] of waiting) {
          if (time - since >= ORDER_HOLD_MS) waiting.delete(other);
          else if (other < order) return ORDER_POLL_MS;
        }
        if (lastOrder !== null && order > lastOrder) {
          const frames = lastOrderSlot + (order - lastOrder - 1) * COMMAND_FRAMES;
          remaining = Math.max(remaining, frames - stageFramesBetween(lastOrderAt, time));
        }
      }
      return remaining <= 1e-6 ? 0 : remaining * 1000 / stageFpsAt(time);
    },
    /** A command was applied now and holds the queue for `frames` stage frames. */
    mark(time = now(), frames = COMMAND_FRAMES, order) {
      last = time;
      slot = frames;
      if (Number.isSafeInteger(order)) {
        waiting.delete(order);
        if (lastOrder === null || order > lastOrder) [lastOrder, lastOrderAt, lastOrderSlot] = [order, time, frames];
      }
    },
  };
}

/** Resolve `frames` stage frames (a Thread's count) after `start`, or when the signal aborts. */
export function waitStageFrames(frames, signal, start = now()) {
  return new Promise(resolve => {
    let timer;
    const done = () => {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const check = () => {
      if (signal?.aborted) { done(); return; }
      const remaining = frames - stageFramesBetween(start, now());
      if (remaining <= 1e-6) { done(); return; }
      // Re-check at least every 250 ms so a rate change in between moves the end.
      timer = window.setTimeout(check, Math.min(250, remaining * 1000 / stageFpsAt()));
    };
    signal?.addEventListener('abort', done, { once: true });
    check();
  });
}

/** Test hook: forget every rate change and feat use. */
export function resetStageClock() {
  rates.splice(1);
  drops.splice(0);
  for (const timer of refreshTimers) window.clearTimeout(timer);
  refreshTimers = [];
  followers.clear();
}

/** The time between two instants as a movie made for `fps` (24 × SPEED by default) sees it on the stage clock. */
export function stageMsBetween(start, end, fps = BATTLE_FPS) {
  return stageFramesBetween(start, end) * 1000 / fps;
}

// A thread queued after another in a SerialExecutor starts two stage frames after that one ends: the finished
// thread finalizes on the next frame, its parent resumes there and the new child first runs a frame later.
export const STEP_FRAMES = 2;

/** A SleepThread between two other threads of a view sequence: the steps around it plus its own time. */
export async function sequenceSleep(ms, signal) {
  await waitStageFrames(STEP_FRAMES, signal);
  if (signal?.aborted) return;
  await new Promise(resolve => {
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
  if (!signal?.aborted) await waitStageFrames(STEP_FRAMES, signal);
}
