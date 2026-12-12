#!/usr/bin/env node
// Checks what bake_swf_art.mjs converted against the original SWFs played by the reference player (swf-render/),
// through the client's own players: the movie packages with source-login/flash-movie.js (WebGL 2, and with --canvas
// also its Canvas 2D fallback), the title's vector frames with vector-art.js. Every frame of a cut-in, and of a story
// movie run through its stops, laid over the battle's flat colour, may differ by more than 32 levels in at most
// --tolerance of its pixels, and the frame counts and stops must agree; the title's vector frames must match
// swf-vector.js at scale 1 and at the logo's 0.7 × 2.
//
//   node tools/legacy-web/check_baked_swf_art.mjs --assets <Unlight-Images checkout> [--all | --every N] [--names a.swf,b.swf]
//     [--only feats,stories,title] [--canvas] [--scale 2]
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const { values: args } = parseArgs({ options: {
  assets: { type: 'string' },
  all: { type: 'boolean', default: false },
  names: { type: 'string' },
  only: { type: 'string', default: 'feats,stories,title' },
  every: { type: 'string', default: '25' },
  canvas: { type: 'boolean', default: false },
  // The GPU blur reduces a wide blur by halves and shapes are drawn into textures at a quarter-octave scale step:
  // edges and blurred streaks move by a pixel, up to about 3% of a frame.
  tolerance: { type: 'string', default: '0.03' },
  chromium: { type: 'string', default: '/opt/pw-browsers/chromium' },
} });
if (!args.assets) throw new Error('--assets is required');
const assets = resolve(args.assets);
const tolerance = Number(args.tolerance);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ?? join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'playwright/index.mjs'));
const browser = await chromium.launch({ executablePath: existsSync(args.chromium) ? args.chromium : undefined,
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', error => errors.push(String(error)));
const TYPES = { '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };
await page.route('http://check.test/**', route => {
  const path = decodeURIComponent(new URL(route.request().url()).pathname);
  if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>baked art</title>' });
  const [base, rest] = path.startsWith('/a/') ? [assets, path.slice(3)] : [ROOT, path.slice(1)];
  const file = resolve(base, rest);
  if (!file.startsWith(`${base}/`) || !existsSync(file)) return route.fulfill({ status: 404, body: '' });
  return route.fulfill({ contentType: TYPES[extname(file)] ?? 'application/octet-stream', body: readFileSync(file) });
});
await page.goto('http://check.test/');

// In the page: draw the reference frame and the baked frame over the same colour and count the pixels apart.
await page.evaluate(() => {
  window.compare = (reference, baked) => {
    const ours = baked.getImageData(0, 0, 760, 680).data;
    const theirs = reference.getImageData(0, 0, 760, 680).data;
    let apart = 0;
    for (let offset = 0; offset < ours.length; offset += 4) {
      if (Math.abs(ours[offset] - theirs[offset]) > 32 || Math.abs(ours[offset + 1] - theirs[offset + 1]) > 32
        || Math.abs(ours[offset + 2] - theirs[offset + 2]) > 32) apart += 1;
    }
    return apart / (760 * 680);
  };
  window.surface = () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 760, height: 680 });
    return canvas.getContext('2d', { willReadFrequently: true });
  };
  window.flat = context => {
    context.globalCompositeOperation = 'destination-over';
    context.fillStyle = '#5a6e5a';
    context.fillRect(0, 0, 760, 680);
    context.globalCompositeOperation = 'source-over';
  };
  // Plays the original at `url` with the reference player and the package at `packageUrl` with flash-movie.js side by
  // side, frame by frame; at a stop both go on with nextFrame, as the story's next button does.
  window.checkMovie = async ({ url, packageUrl, hidden, renderer }) => {
    const { createSwfClipInstance, loadSwfClip } = await import('/tools/legacy-web/swf-render/swf-clip-player.js');
    const { createFlashMovieInstance, loadFlashMovie, useRenderer } = await import('/source-login/flash-movie.js');
    useRenderer(renderer);
    const original = createSwfClipInstance(await loadSwfClip(url));
    const converted = createFlashMovieInstance(await loadFlashMovie(packageUrl));
    const reference = window.surface();
    const ours = window.surface();
    let worst = 0, worstFrame = 0, frames = 0, stops = 0;
    for (let frame = 1; frame <= 2000; frame += 1) {
      if (frame > 1) {
        if (original.playing !== converted.playing || original.frame !== converted.frame) {
          return { error: `frame ${frame}: the package is at ${converted.frame} (${converted.playing}), the original at ${original.frame} (${original.playing})` };
        }
        if (original.playing) { original.step(); converted.step(); }
        else if (original.frame < original.frameCount) { original.nextFrame(); converted.nextFrame(); stops += 1; }
        else break;
      }
      for (const instance of [original, converted]) for (const name of hidden) { const child = instance.child(name); if (child) child.visible = false; }
      reference.clearRect(0, 0, 760, 680);
      original.draw(reference, 1);
      window.flat(reference);
      converted.draw(ours, 1);
      window.flat(ours);
      const share = window.compare(reference, ours);
      frames += 1;
      if (share > worst) { worst = share; worstFrame = frames; }
      if (frame >= original.frameCount && original.playing === false && original.frame === original.frameCount) break;
      if (frame > original.frameCount && original.frame === original.frameCount) break;
    }
    return { worst, worstFrame, frames, stops, lastFrame: converted.frame, frameCount: converted.frameCount, renderer: converted.renderer };
  };
});

const failures = [];
const report = (name, result, expect = {}) => {
  const line = `${name}: ${result.error ?? `${result.frames} frames, worst frame ${result.worstFrame} differs in ${(result.worst * 100).toFixed(2)}% of pixels`}`;
  if (result.error || result.worst > tolerance || Object.entries(expect).some(([key, value]) => result[key] !== value)) failures.push(`${line} ${JSON.stringify(expect)}`);
  return line;
};

const picked = args.names ? new Set(args.names.split(',')) : null;
const only = new Set(args.only.split(','));
const renderers = args.canvas ? ['webgl2', 'canvas'] : ['webgl2'];
async function checkGroup(folder, pick, hiddenOf = () => [[]]) {
  const index = JSON.parse(readFileSync(join(ROOT, `source-login/${folder}/index.json`), 'utf8'));
  const names = Object.keys(index.clips).filter((name, position) => pick(name, position));
  for (const name of names) {
    const entry = index.clips[name];
    for (const renderer of renderers) {
      for (const hidden of hiddenOf(name)) {
        const result = await page.evaluate(window_args => window.checkMovie(window_args), {
          url: `/a/${entry.source}`, packageUrl: `/source-login/${folder}/${entry.file}`, hidden, renderer,
        });
        if (!result.error && result.renderer !== renderer) result.error = `drawn by ${result.renderer}, not ${renderer}`;
        console.log(report(`${name} ${renderer}${hidden.length ? ` without ${hidden}` : ''}`, result, { frames: result.frames }));
      }
    }
  }
}

// Feat cut-ins; story captions through every stop (with their buttons, then without), the talk and opening balloons.
if (only.has('feats')) {
  await checkGroup('feat-anim', (name, position) => (picked ? picked.has(name) : args.all || position % Number(args.every) === 0));
}
if (only.has('stories')) {
  await checkGroup('story-anim', name => !picked || picked.has(name),
    name => (name === 'op_hukidashi.swf' ? [['hukidasi_e'], ['hukidasi_p'], []] : [[]]));
}
if (!picked && only.has('title')) {
  // Title: SVG frames against the vector reader, at one stage pixel and as the logo is drawn on a 2× screen.
  const title = await page.evaluate(async () => {
    const { parseVectorMovie } = await import('/tools/legacy-web/swf-render/swf-vector.js');
    const { loadVectorArt } = await import('/source-login/vector-art.js');
    const sources = await (await fetch('/source-login/title-art/sources.json')).json();
    const results = [];
    for (const name of ['logo', 'ageha', 'loading']) {
      const bytes = new Uint8Array(await (await fetch(`/a/${sources.sources[`${name}.swf`].source}`)).arrayBuffer());
      const body = new Uint8Array(await new Response(new Blob([bytes.subarray(8)]).stream()
        .pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
      const fws = new Uint8Array(8 + body.length);
      fws.set(bytes.subarray(0, 8));
      fws[0] = 0x46;
      fws.set(body, 8);
      const original = parseVectorMovie(fws);
      const baked = await loadVectorArt(`/source-login/title-art/${name}.json`);
      let worst = 0;
      const mismatch = [];
      for (let index = 0; index < original.frameCount; index += 1) {
        for (const transform of [{}, { scale: 1.4, x: 546.3, y: 518 }]) {
          const a = original.rasterize(index, transform);
          const b = baked.rasterize(index, transform);
          if (a.x !== b.x || a.y !== b.y || a.width !== b.width || a.height !== b.height) { mismatch.push(index); continue; }
          const pa = a.image.getContext('2d').getImageData(0, 0, a.width, a.height).data;
          const pb = b.image.getContext('2d').getImageData(0, 0, b.width, b.height).data;
          let apart = 0;
          for (let offset = 0; offset < pa.length; offset += 4) {
            if (Math.abs(pa[offset + 3] - pb[offset + 3]) > 32 || Math.abs(pa[offset] - pb[offset]) > 32) apart += 1;
          }
          worst = Math.max(worst, apart / (a.width * a.height));
        }
      }
      results.push({ name, frames: original.frameCount, bakedFrames: baked.frameCount, worst, mismatch });
    }
    const jpeg = await createImageBitmap(await (await fetch('/source-login/title-art/event_title.jpg')).blob());
    results.push({ name: 'event_title', width: jpeg.width, height: jpeg.height });
    return results;
  });
  for (const item of title) {
    console.log(`title ${JSON.stringify(item)}`);
    if (item.mismatch?.length || item.worst > tolerance || item.frames !== item.bakedFrames
      || (item.name === 'event_title' && (item.width !== 760 || item.height !== 680))) failures.push(`title ${JSON.stringify(item)}`);
  }
}

failures.push(...errors);
await browser.close();
if (failures.length) {
  console.error(['Baked SWF art check failed:', ...failures].join('\n'));
  process.exit(1);
}
console.log('baked SWF art matches the original movies');
