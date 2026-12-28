// The title's vector movies (logo, butterfly, loading rose), baked by tools/legacy-web/bake_swf_art.mjs as one SVG per
// frame in stage pixels with the frame's unscaled extent. `rasterize` paints a frame at any scale, as the original
// vectors were drawn: the browser rasterizes the SVG at the requested size.

async function decode(svg) {
  const image = new Image();
  image.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    await image.decode();
  } finally {
    URL.revokeObjectURL(image.src);
  }
  return image;
}

async function fetchJson(url, fetchBytes) {
  if (fetchBytes) return JSON.parse(new TextDecoder().decode(await fetchBytes(url)));
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Unable to load ${url} (${response.status})`);
  return response.json();
}

/** `fetchBytes(url)` may stand in for fetch, e.g. to count the download on the loading meter. */
export async function loadVectorArt(url, { fetchBytes, prepareFrame } = {}) {
  const { frameRate, frameCount, frames: source } = await fetchJson(url, fetchBytes);
  if (!(frameRate > 0) || !Number.isInteger(frameCount) || source?.length !== frameCount) {
    throw new Error("Invalid vector art");
  }
  const frames = prepareFrame ? source.map(prepareFrame) : source;
  const images = await Promise.all(frames.map(({ svg }) => decode(svg)));
  const rasterize = (index, { scale = 1, x = 0, y = 0 } = {}) => {
    if (!Number.isInteger(index) || index < 0 || index >= frameCount) throw new Error("Invalid vector frame index");
    if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error("Invalid vector raster transform");
    }
    const [left, top, right, bottom] = frames[index].extent;
    const bounds = {
      x: Math.floor(left * scale + x),
      y: Math.floor(top * scale + y),
    };
    bounds.width = Math.ceil(right * scale + x) - bounds.x;
    bounds.height = Math.ceil(bottom * scale + y) - bounds.y;
    if (bounds.width < 1 || bounds.height < 1 || bounds.width > 2048 || bounds.height > 2048) {
      throw new Error("Vector canvas exceeds bounds");
    }
    const image = document.createElement("canvas");
    image.width = bounds.width;
    image.height = bounds.height;
    const context = image.getContext("2d");
    if (!context) throw new Error("Canvas 2D is unavailable");
    // The SVG's view box is its frame's whole-pixel box at scale 1.
    const [viewX, viewY, viewWidth, viewHeight] = viewBox(frames[index].svg);
    context.drawImage(images[index], viewX * scale + x - bounds.x, viewY * scale + y - bounds.y,
      viewWidth * scale, viewHeight * scale);
    return { image, ...bounds };
  };
  return { frameRate, frameCount, rasterize };
}

function viewBox(svg) {
  const match = /viewBox="([^"]+)"/.exec(svg);
  return match[1].split(" ").map(Number);
}

/** Rasterize every frame at the requested density and retain its logical placement. */
export async function loadVectorFrames(url, { scale = 1, ...options } = {}) {
  const { frameRate, frameCount, rasterize } = await loadVectorArt(url, options);
  return { frameRate, frames: Array.from({ length: frameCount }, (_, index) => {
    const { image, x, y, width, height } = rasterize(index, { scale });
    return { image, x: x / scale, y: y / scale, width: width / scale, height: height / scale };
  }) };
}
