// fluid2 (user 2026-12-22): every sound plays through one Web Audio context and never through an <audio> element, so
// the browser and the system do not take the game for a media player (iOS listed a media element on the lock screen
// with its Now Playing controls, even paused). The context is suspended while the page is hidden: iOS also shows the
// controls for a running context.
const cachedBuffers = new Map();
let context;
let master;
let masterLevel;
let suspendTimer;
let suspending;
let pageHidden = false;
let pointerBlurred = false;
let muted = false;
let background = false;
let lifecycle = 0;

const FADE_OUT_S = .024;
const FADE_IN_S = .08;
const SOURCE_RAMP_S = .012;

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

export function audioContext() {
  context ??= new AudioContext();
  return context;
}

export function audioIsForeground() {
  return !pageHidden && !pointerBlurred && (typeof document === "undefined" || !document.hidden);
}

/** Limit the complete mix, including overlapping music tracks and voices. */
export function audioOutput() {
  const shared = audioContext();
  if (!master) {
    master = shared.createGain();
    masterLevel = gainFader(master, muted || !audioIsForeground() ? 0 : 1);
    const limiter = shared.createDynamicsCompressor();
    limiter.threshold.value = -3;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = .001;
    limiter.release.value = .07;
    master.connect(limiter);
    limiter.connect(shared.destination);
  }
  return master;
}

function gainFader(node, initial) {
  const { context, gain } = node;
  let from = initial;
  let to = initial;
  let start = context.currentTime;
  let end = start;
  gain.setValueAtTime(initial, start);
  return (value, seconds) => {
    if (value === to) return;
    const now = context.currentTime;
    const progress = end <= now ? 1 : Math.max(0, (now - start) / (end - start));
    from += (to - from) * progress;
    to = value;
    start = now;
    end = now + seconds;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(seconds ? from : to, now);
    if (seconds) gain.linearRampToValueAtTime(to, end);
  };
}

function quiet() {
  if (!context || background) return;
  background = true;
  muted = true;
  const request = ++lifecycle;
  audioOutput();
  if (context.state !== "running") {
    masterLevel(0, 0);
    return;
  }
  // Start the fade on the audio clock at blur. Repeated hide events must
  // not postpone it, and cleanup must not depend on a background JS timer.
  masterLevel(0, FADE_OUT_S);
  suspendTimer = setTimeout(() => {
    if (request !== lifecycle || audioIsForeground()) return;
    suspending = context.suspend().catch(() => {}).finally(() => { suspending = null; });
  }, FADE_OUT_S * 1000 + 25);
}

function wake() {
  if (!context || !audioIsForeground()) return;
  background = false;
  if (!muted && context.state === "running") return;
  clearTimeout(suspendTimer);
  const request = ++lifecycle;
  const resumeIfNeeded = () => context.state === "running" ? Promise.resolve() : context.resume();
  const resumed = suspending ? suspending.then(resumeIfNeeded) : resumeIfNeeded();
  void resumed.then(() => {
    if (request !== lifecycle || !audioIsForeground()) return;
    if (muted) masterLevel(1, FADE_IN_S);
    muted = false;
  }, () => {});
}

/** The source and its gain stay connected until the audio thread finishes the release. */
export function playBufferedSource(buffer, { output, volume = 1, loop = false, offset = 0, onEnded }) {
  const shared = output.context;
  const envelope = shared.createGain();
  const gain = shared.createGain();
  const release = shared.createGain();
  const setLevel = gainFader(gain, volume);
  const source = shared.createBufferSource();
  const now = shared.currentTime;
  const duration = loop ? Infinity : Math.max(0, buffer.duration - offset);
  const edge = Math.min(SOURCE_RAMP_S, duration / 2);
  source.buffer = buffer;
  source.loop = loop;
  source.connect(envelope);
  envelope.connect(gain);
  gain.connect(release);
  release.connect(output);
  envelope.gain.setValueAtTime(0, now);
  envelope.gain.linearRampToValueAtTime(1, now + edge);
  if (!loop && duration > edge) {
    envelope.gain.setValueAtTime(1, now + duration - edge);
    envelope.gain.linearRampToValueAtTime(0, now + duration);
  }
  let stopped = false;
  source.onended = () => {
    source.disconnect();
    envelope.disconnect();
    gain.disconnect();
    release.disconnect();
    if (!stopped) onEnded?.();
  };
  source.start(now, offset);
  return {
    setVolume(value) {
      if (!stopped) setLevel(value, SOURCE_RAMP_S);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      const time = shared.currentTime;
      // Release independently of the current volume and its scheduled
      // envelope. Retiring a cue never rewrites the gain at the cut.
      release.gain.setValueAtTime(1, time);
      release.gain.linearRampToValueAtTime(0, time + SOURCE_RAMP_S);
      source.stop(time + SOURCE_RAMP_S);
    },
  };
}

/** Inside a gesture: a browser starts an AudioContext only from one. */
export function armAudio() {
  const shared = audioContext();
  if (shared.state !== "running") wake();
  return shared;
}

function fetchBuffer(url) {
  return fetch(url, { redirect: "error" })
    .then(response => {
      if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
      return response.arrayBuffer();
    })
    .then(bytes => audioContext().decodeAudioData(bytes));
}

/** A short sound's decoded samples, kept for the page's life. */
export function loadBuffer(url) {
  if (!cachedBuffers.has(url)) {
    const loading = fetchBuffer(url);
    loading.catch(() => cachedBuffers.delete(url));
    cachedBuffers.set(url, loading);
  }
  return cachedBuffers.get(url);
}

/**
 * The part of HTMLMediaElement the game uses (play, pause, currentTime, volume, loop, src, paused, readyState, error;
 * events playing, seeked, ended, error), played from a decoded buffer. A long track (`cache: false`) keeps its samples
 * only while it is in use.
 */
export class BufferSound extends EventTarget {
  HAVE_FUTURE_DATA = 3;
  dataset = {};
  hidden = true;
  seeking = false;
  paused = true;
  readyState = 0;
  error = null;
  loop = false;
  #url;
  #cache;
  #volume;
  #buffer = null;
  #loading = null;
  #source = null;
  #offset = 0;
  #startedAt = 0;
  #request = 0;

  constructor(url, volume = 1, { cache = false } = {}) {
    super();
    this.#url = url;
    this.#cache = cache;
    this.#volume = volume;
  }

  get src() { return this.#url; }

  set src(url) {
    if (url === this.#url) return;
    this.pause();
    this.#url = url;
    this.#release();
  }

  getAttribute(name) { return name === "src" ? this.#url : null; }

  get volume() { return this.#volume; }

  set volume(value) {
    this.#volume = value;
    this.#source?.setVolume(value);
  }

  get currentTime() {
    if (!this.#source) return this.#offset;
    const elapsed = this.#offset + audioContext().currentTime - this.#startedAt;
    const duration = this.#buffer?.duration || 0;
    return this.loop && duration ? elapsed % duration : Math.min(elapsed, duration);
  }

  set currentTime(value) {
    this.#offset = value;
    if (!this.#source) return;
    this.#stopSource();
    this.#start();
    this.dispatchEvent(new Event("seeked"));
  }

  play() {
    if (this.#source) return Promise.resolve();
    this.paused = false;
    const request = ++this.#request;
    return (async () => {
      const shared = audioContext();
      if (shared.state !== "running" && audioIsForeground()) {
        await Promise.race([shared.resume().catch(() => {}), wait(300)]);
      }
      if (shared.state !== "running" || !audioIsForeground()) {
        if (request === this.#request) this.paused = true;
        throw new DOMException("The audio context has not been started by a gesture", "NotAllowedError");
      }
      await this.#load();
      if (request !== this.#request || this.paused || !audioIsForeground()) {
        if (request === this.#request) this.paused = true;
        throw new DOMException("The play request was interrupted", "AbortError");
      }
      this.#start();
      this.dispatchEvent(new Event("playing"));
    })();
  }

  pause() {
    this.#request += 1;
    if (this.#source) {
      this.#offset = this.currentTime;
      this.#stopSource();
    }
    this.paused = true;
  }

  cloneNode() {
    return new BufferSound(this.#url, this.#volume, { cache: this.#cache });
  }

  remove() {
    this.pause();
    this.#release();
  }

  #release() {
    this.#buffer = null;
    this.#loading = null;
    this.#offset = 0;
    this.readyState = 0;
    this.error = null;
  }

  #load() {
    if (this.#buffer) return Promise.resolve(this.#buffer);
    const url = this.#url;
    if (this.#loading) return this.#loading;
    const loading = (this.#cache ? loadBuffer(url) : fetchBuffer(url)).then(buffer => {
      if (this.#loading !== loading) return buffer;
      this.#buffer = buffer;
      this.readyState = 4;
      return buffer;
    }, error => {
      if (this.#loading === loading) {
        this.error = error;
        this.#loading = null;
        this.paused = true;
        this.dispatchEvent(new Event("error"));
      }
      throw error;
    });
    this.#loading = loading;
    return loading;
  }

  #start() {
    const shared = audioContext();
    const duration = this.#buffer.duration;
    const offset = this.loop && duration ? this.#offset % duration : Math.min(this.#offset, duration);
    this.#offset = offset;
    this.#startedAt = shared.currentTime;
    const playback = playBufferedSource(this.#buffer, {
      output: audioOutput(), volume: this.#volume, loop: this.loop, offset,
      onEnded: () => {
        if (this.#source !== playback) return;
        this.#source = null;
        this.#offset = 0;
        this.paused = true;
        this.dispatchEvent(new Event("ended"));
      },
    });
    this.#source = playback;
  }

  #stopSource() {
    const source = this.#source;
    this.#source = null;
    source.stop();
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) quiet();
    else {
      pointerBlurred = false;
      wake();
    }
  });
  window.addEventListener("pagehide", () => { pageHidden = true; quiet(); });
  window.addEventListener("pageshow", () => {
    pageHidden = false;
    pointerBlurred = false;
    wake();
  });
  if (matchMedia("(pointer: coarse)").matches) {
    window.addEventListener("blur", () => { pointerBlurred = true; quiet(); });
    window.addEventListener("focus", () => { pointerBlurred = false; wake(); });
  }
}
