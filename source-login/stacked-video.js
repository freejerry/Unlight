// Plays the baked movies of tools/legacy-web/bake_swf_art.mjs: an H.264 MP4 whose upper half is the premultiplied
// colour and whose lower half is the alpha. A WebGL canvas the size of the colour half joins the two.

const sources = new Map();

/** Fetches a baked movie once; every player of it shares the bytes. */
export function loadStackedVideo(url, { signal } = {}) {
  const key = String(url);
  if (!sources.has(key)) {
    sources.set(key, fetch(url, { redirect: 'error', signal }).then(async response => {
      if (!response.ok) throw Object.assign(new Error('Baked movie unavailable.'), { status: response.status });
      return URL.createObjectURL(await response.blob());
    }).catch(error => {
      sources.delete(key);
      throw error;
    }));
  }
  return sources.get(key);
}

const VERTEX = `attribute vec2 p; varying vec2 v;
void main() { v = vec2(p.x, 1.0 - p.y) ; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
const FRAGMENT = `precision mediump float; uniform sampler2D t; varying vec2 v;
void main() {
  vec3 color = texture2D(t, vec2(v.x, v.y * 0.5)).rgb;
  float alpha = texture2D(t, vec2(v.x, 0.5 + v.y * 0.5)).r;
  gl_FragColor = vec4(min(color, vec3(alpha)), alpha);
}`;

function webgl(canvas) {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false,
    preserveDrawingBuffer: true });
  if (!gl) return null;
  const shader = (type, text) => {
    const made = gl.createShader(type);
    gl.shaderSource(made, text);
    gl.compileShader(made);
    return made;
  };
  const program = gl.createProgram();
  gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  // One texel per stage pixel: nearest sampling keeps the halves from bleeding into each other.
  for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, name, value);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  return {
    draw(video) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() { gl.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}

// Without WebGL the halves are joined on the CPU.
function canvas2d(canvas) {
  const context = canvas.getContext('2d');
  const scratch = document.createElement('canvas');
  scratch.width = canvas.width;
  scratch.height = canvas.height * 2;
  const reader = scratch.getContext('2d', { willReadFrequently: true });
  return {
    draw(video) {
      const { width, height } = canvas;
      reader.drawImage(video, 0, 0, width, height * 2);
      const color = reader.getImageData(0, 0, width, height);
      const { data: mask } = reader.getImageData(0, height, width, height);
      const { data } = color;
      for (let offset = 0; offset < data.length; offset += 4) {
        const alpha = mask[offset];
        data[offset + 3] = alpha;
        if (alpha && alpha < 255) for (let channel = 0; channel < 3; channel += 1) {
          data[offset + channel] = Math.min(255, Math.round(data[offset + channel] * 255 / alpha));
        }
      }
      context.putImageData(color, 0, 0);
    },
    dispose() {},
  };
}

/**
 * A player for one baked movie on a `width` × `height` canvas. `onFrame(index)` reports the shown frame (from 0).
 * `ready` resolves once the first frame is painted.
 */
export function createStackedVideo(objectUrl, { width, height, frameRate = 24, onFrame } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.disablePictureInPicture = true;
  video.src = objectUrl;
  const painter = webgl(canvas) ?? canvas2d(canvas);
  let disposed = false;
  let lastFrame = -1;
  const paint = mediaTime => {
    if (disposed || video.readyState < 2) return;
    painter.draw(video);
    const frame = Math.max(0, Math.round((mediaTime ?? video.currentTime) * frameRate));
    if (frame !== lastFrame) { lastFrame = frame; onFrame?.(frame); }
  };
  const watch = () => {
    if (disposed) return;
    if (video.requestVideoFrameCallback) {
      video.requestVideoFrameCallback((_, metadata) => { paint(metadata.mediaTime); if (!video.paused && !video.ended) watch(); });
    } else {
      requestAnimationFrame(() => { paint(); if (!video.paused && !video.ended) watch(); });
    }
  };
  const ready = new Promise((resolve, reject) => {
    if (video.readyState >= 2) return resolve();
    video.addEventListener('loadeddata', () => resolve(), { once: true });
    video.addEventListener('error', () => reject(new Error('Baked movie could not be decoded.')), { once: true });
  }).then(() => paint(0));
  const ended = new Promise(resolve => video.addEventListener('ended', () => { paint(); resolve(); }, { once: true }));
  return {
    canvas,
    video,
    ready,
    ended,
    get frame() { return lastFrame; },
    /** Plays from the shown frame at `rate` times the movie's own speed. */
    async play(rate = 1) {
      await ready;
      if (disposed) return;
      video.playbackRate = Math.min(16, Math.max(1 / 16, rate));
      watch();
      try { await video.play(); } catch { /* A refused autoplay leaves the first frame showing. */ }
      watch();
    },
    /** Shows frame `index` (from 0) without playing. */
    async seek(index) {
      await ready;
      if (disposed) return;
      video.pause();
      const target = (index + 0.5) / frameRate;
      if (Math.abs(video.currentTime - target) > 0.25 / frameRate) {
        // The sought frame is shown once it is presented, which can come a moment after "seeked".
        const presented = video.requestVideoFrameCallback
          ? new Promise(resolve => { video.requestVideoFrameCallback(() => resolve()); setTimeout(resolve, 250); })
          : null;
        await new Promise(resolve => {
          video.addEventListener('seeked', resolve, { once: true });
          video.currentTime = target;
        });
        await presented;
      }
      paint();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      video.pause();
      video.removeAttribute('src');
      video.load();
      painter.dispose();
    },
  };
}
