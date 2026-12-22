// fluid2 (user 2026-12-22): every sound plays through one Web Audio context and never through an <audio> element, so
// the browser and the system do not take the game for a media player (iOS listed a media element on the lock screen
// with its Now Playing controls, even paused). The context is suspended while the page is hidden: iOS also shows the
// controls for a running context.
const cachedBuffers = new Map();
let context;

const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

export function audioContext() {
  context ??= new AudioContext();
  return context;
}

/** Inside a gesture: a browser starts an AudioContext only from one. */
export function armAudio() {
  const shared = audioContext();
  if (shared.state !== "running" && document.visibilityState === "visible") void shared.resume().catch(() => {});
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
  #gain = null;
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
    if (this.#gain) this.#gain.gain.value = value;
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
      if (shared.state !== "running" && document.visibilityState === "visible") {
        await Promise.race([shared.resume().catch(() => {}), wait(300)]);
      }
      if (shared.state !== "running") {
        if (request === this.#request) this.paused = true;
        throw new DOMException("The audio context has not been started by a gesture", "NotAllowedError");
      }
      await this.#load();
      if (request !== this.#request || this.paused) throw new DOMException("The play request was interrupted", "AbortError");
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
    this.#gain?.disconnect();
    this.#gain = null;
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
    this.#loading ??= (this.#cache ? loadBuffer(url) : fetchBuffer(url)).then(buffer => {
      if (url !== this.#url) return buffer;
      this.#buffer = buffer;
      this.readyState = 4;
      return buffer;
    }, error => {
      if (url === this.#url) {
        this.error = error;
        this.#loading = null;
        this.paused = true;
        this.dispatchEvent(new Event("error"));
      }
      throw error;
    });
    return this.#loading;
  }

  #start() {
    const shared = audioContext();
    if (!this.#gain) {
      this.#gain = shared.createGain();
      this.#gain.connect(shared.destination);
    }
    this.#gain.gain.value = this.#volume;
    const source = shared.createBufferSource();
    source.buffer = this.#buffer;
    source.loop = this.loop;
    source.connect(this.#gain);
    const duration = this.#buffer.duration;
    const offset = this.loop && duration ? this.#offset % duration : Math.min(this.#offset, duration);
    this.#offset = offset;
    this.#startedAt = shared.currentTime;
    source.onended = () => {
      if (this.#source !== source) return;
      this.#source = null;
      this.#offset = 0;
      this.paused = true;
      this.dispatchEvent(new Event("ended"));
    };
    source.start(0, offset);
    this.#source = source;
  }

  #stopSource() {
    const source = this.#source;
    this.#source = null;
    source.onended = null;
    try { source.stop(); } catch { /* already ended */ }
    source.disconnect();
  }
}

if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (!context) return;
    if (document.visibilityState === "hidden") void context.suspend().catch(() => {});
    else void context.resume().catch(() => {});
  });
}
