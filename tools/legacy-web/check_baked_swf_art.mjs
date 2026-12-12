#!/usr/bin/env node
// Checks the baked movies of bake_swf_art.mjs against the original SWFs played by the reference player
// (swf-render/), through the client's own players (source-login/stacked-video.js, vector-art.js):
// every frame of a cut-in or a story run, laid over the battle's flat colour, may differ by more than 32 levels in at
// most --tolerance of its pixels; the frame counts and the stops must agree; the title's vector frames must match
// swf-vector.js at scale 1 and at the logo's 0.7 × 2.
//
//   node tools/legacy-web/check_baked_swf_art.mjs --assets <Unlight-Images checkout> [--all] [--names a.swf,b.swf]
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
  // 4:2:0 chroma blurs a saturated edge by a pixel (yellow against white): up to 2% of a frame's pixels.
  tolerance: { type: 'string', default: '0.025' },
  chromium: { type: 'string', default: '/opt/pw-browsers/chromium' },
} });
if (!args.assets) throw new Error('--assets is required');
const assets = resolve(args.assets);
const tolerance = Number(args.tolerance);
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ?? join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'playwright/index.mjs'));
const browser = await chromium.launch({ executablePath: existsSync(args.chromium) ? args.chromium : undefined });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', error => errors.push(String(error)));
const TYPES = { '.js': 'text/javascript', '.json': 'application/json', '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg' };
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
  // Plays `url` with the reference player along `path` ('step' or 'next' per frame after the first) and checks each
  // frame against `runs`: [{ file, frames }] of the baked video placed at box.
  window.checkMovie = async ({ url, hidden, runs, box, frameRate, base }) => {
    const { createSwfClipInstance, loadSwfClip } = await import('/tools/legacy-web/swf-render/swf-clip-player.js');
    const { createStackedVideo, loadStackedVideo } = await import('/source-login/stacked-video.js');
    const instance = createSwfClipInstance(await loadSwfClip(url));
    const reference = window.surface();
    const baked = window.surface();
    let worst = 0, worstFrame = 0, frames = 0;
    for (const [runIndex, run] of runs.entries()) {
      if (runIndex) instance.nextFrame();
      const player = createStackedVideo(await loadStackedVideo(base + run.file), { width: box[2], height: box[3], frameRate });
      await player.ready;
      const duration = player.video.duration * frameRate;
      if (Math.abs(duration - run.frames) > 0.5) return { error: `${run.file} holds ${duration} frames, not ${run.frames}` };
      for (let index = 0; index < run.frames; index += 1) {
        if (index) instance.step();
        for (const name of hidden) { const child = instance.child(name); if (child) child.visible = false; }
        reference.clearRect(0, 0, 760, 680);
        instance.draw(reference, 1);
        window.flat(reference);
        await player.seek(index);
        baked.clearRect(0, 0, 760, 680);
        baked.drawImage(player.canvas, box[0], box[1]);
        window.flat(baked);
        const share = window.compare(reference, baked);
        frames += 1;
        if (share > worst) { worst = share; worstFrame = frames; }
      }
      player.dispose();
    }
    return { worst, worstFrame, frames, lastFrame: instance.frame, frameCount: instance.frameCount };
  };
});

const failures = [];
const report = (name, result, expect = {}) => {
  const line = `${name}: ${result.error ?? `${result.frames} frames, worst frame ${result.worstFrame} differs in ${(result.worst * 100).toFixed(2)}% of pixels`}`;
  if (result.error || result.worst > tolerance || Object.entries(expect).some(([key, value]) => result[key] !== value)) failures.push(`${line} ${JSON.stringify(expect)}`);
  return line;
};

// Feat cut-ins.
const featIndex = join(ROOT, 'source-login/feat-movie/index.json');
const feats = existsSync(featIndex) ? JSON.parse(readFileSync(featIndex, 'utf8')) : { clips: {} };
const picked = args.names ? new Set(args.names.split(',')) : null;
const only = new Set(args.only.split(','));
const names = !only.has('feats') ? [] : Object.keys(feats.clips)
  .filter((name, index) => (picked ? picked.has(name) : args.all || index % Number(args.every) === 0));
for (const name of names) {
  const entry = feats.clips[name];
  if (!entry.file) { console.log(`${name}: paints nothing in ${entry.frameCount} frames`); continue; }
  const result = await page.evaluate(window_args => window.checkMovie(window_args), {
    url: `/a/${entry.source}`, hidden: [], runs: [{ file: entry.file, frames: entry.frameCount }],
    box: [entry.x, entry.y, entry.width, entry.height], frameRate: entry.frameRate, base: '/source-login/feat-movie/',
  });
  console.log(report(name, result, { frames: entry.frameCount }));
}

// Story captions, runs up to each stop; the talk and opening balloons.
const stories = JSON.parse(readFileSync(join(ROOT, 'source-login/story-movie/index.json'), 'utf8'));
if (!picked && only.has('stories')) {
  for (const [movie, entry] of Object.entries(stories.captions)) {
    const result = await page.evaluate(window_args => window.checkMovie(window_args), {
      url: `/a/${entry.source}`, hidden: ['btn_next', 'btn_skip', 'clic'],
      runs: entry.segments.map(segment => ({ file: segment.file, frames: segment.last - segment.first + 1 })),
      box: [entry.x, entry.y, entry.width, entry.height], frameRate: entry.frameRate, base: '/source-login/story-movie/',
    });
    console.log(report(movie, result, { frames: entry.frameCount, lastFrame: entry.frameCount }));
  }
  const pop = stories.openingPop;
  for (const [variant, entry] of Object.entries(pop.variants)) {
    const hidden = { p: ['hukidasi_e'], e: ['hukidasi_p'], pe: [] }[variant];
    const result = await page.evaluate(window_args => window.checkMovie(window_args), {
      url: `/a/${pop.source}`, hidden, runs: [{ file: entry.file, frames: entry.frameCount }],
      box: [entry.x, entry.y, entry.width, entry.height], frameRate: pop.frameRate, base: '/source-login/story-movie/',
    });
    console.log(report(`op_hukidashi ${variant}`, result, { frames: 59 }));
  }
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
