#!/usr/bin/env node
// Bakes the original SWF movies the new client used to parse in the browser into web formats, so the client never
// reads a SWF:
//   feat cut-ins (cutin*.swf)            -> source-login/feat-movie/<name>.mp4 + index.json
//   quest story captions and balloons    -> source-login/story-movie/*.mp4, *.png + index.json
//   title background, logo, butterfly,   -> source-login/title-art/event_title.jpg, logo.json, ageha.json,
//   loading rose                            loading.json (SVG frames)
//
// Frames come from the reference player in swf-render/ (the renderer the client used, checked against FFDec by
// check_feat_clips.py), drawn in Chromium at 1 stage pixel, as the client drew them. A movie with transparency is an
// H.264 MP4 holding the premultiplied colour on top and the alpha below ("stacked alpha"), cropped to the box its
// frames cover; source-login/stacked-video.js composites it in WebGL. H.264 plays in every browser; WebM/VP9 alpha
// does not play in Safari.
//
//   node tools/legacy-web/bake_swf_art.mjs --assets <Unlight-Images checkout at ASSET_REVISION> [--only feats,stories,title]
//     [--names cutinchara01_skl01.swf,...] [--jobs 3] [--crf 20]
import { spawn, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { dirname, join, resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const SOURCE_LOGIN = join(ROOT, 'source-login');
const RENDER = join(HERE, 'swf-render');
const ASSET_REVISION = '0ec2d2ffb0e294e46cd0edfb84c9778e3dd4ed0e';
const SOURCES = JSON.parse(readFileSync(join(SOURCE_LOGIN, 'story-and-feat-clip-sources.json'), 'utf8'));
const TITLE_SOURCES = {
  'event_title.swf': ['data/image/title/event_title.swf', '1beaf454eb37ed427c17efe8c631c95336a6f94c2a577fae9b96a1a755102fe8'],
  'logo.swf': ['data/image/title/logo.swf', '0d71262469a6c6bb3f27667b97a96bc2d73d108b985e0d5ee5441f4b18178b9d'],
  'loading.swf': ['data/image/title/loading.swf', '759d3d3472b6af37946400ee31e997be92706f80e14f11bcb92f7d4aefbe3d37'],
  'ageha.swf': ['data/image/ageha.swf', '6057434e0237674ba226dd7b98ee1c9be65eb684ae9a5bf0186a0e28469e0320'],
};
// QuestStoryBGImage's caption movies: the buttons are baked apart from the movie because the client switches their
// states and tests their hit areas. quest_story_talk is QuestStoryDialogueImage, op_hukidashi OpeningPop.
const CAPTION_BUTTONS = ['btn_next', 'btn_skip', 'clic'];
const TALK_LAYERS = ['hukidasi_ava', 'hukidasi_chara', 'btn_next'];

const { values: args } = parseArgs({ options: {
  assets: { type: 'string' },
  only: { type: 'string', default: 'feats,stories,title' },
  names: { type: 'string' },
  jobs: { type: 'string', default: '3' },
  crf: { type: 'string', default: '20' },
  chromium: { type: 'string', default: '/opt/pw-browsers/chromium' },
} });
if (!args.assets) throw new Error('--assets <Unlight-Images checkout> is required');
const assets = resolve(args.assets);
const revision = execFileSync('git', ['-C', assets, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
if (revision !== ASSET_REVISION) throw new Error(`Use the original asset checkout at ${ASSET_REVISION}`);
const only = new Set(args.only.split(','));
const picked = args.names ? new Set(args.names.split(',')) : null;

function source(relative, digest) {
  const path = join(assets, relative);
  const bytes = readFileSync(path);
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== digest) throw new Error(`${relative} is not the pinned original (${actual})`);
  return relative;
}

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ?? join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'playwright/index.mjs'));
const browser = await chromium.launch({ executablePath: existsSync(args.chromium) ? args.chromium : undefined });

async function newPage() {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.route('http://bake.test/**', route => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname);
    if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="module" src="/r/bake-page.js"></script>' });
    const [, folder, ...rest] = path.split('/');
    const base = folder === 'r' ? RENDER : folder === 'a' ? assets : null;
    const file = base && resolve(base, rest.join('/'));
    if (!file || !file.startsWith(base + '/') || !existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ contentType: extname(file) === '.js' ? 'text/javascript' : 'application/octet-stream', body: readFileSync(file) });
  });
  await page.goto('http://bake.test/');
  await page.waitForFunction(() => window.bakeReady);
  return { page, errors };
}

const even = (value, down) => (down ? value - (value % 2) : value + (value % 2));

/** The union of frame boxes, widened to even edges inside the stage. */
function cropOf(boxes, width, height) {
  let left = width, top = height, right = 0, bottom = 0;
  for (const box of boxes) {
    if (!box) continue;
    left = Math.min(left, box[0]); top = Math.min(top, box[1]);
    right = Math.max(right, box[0] + box[2]); bottom = Math.max(bottom, box[1] + box[3]);
  }
  if (right <= left) return null;
  left = even(left, true); top = even(top, true);
  right = Math.min(even(right, false), even(width, true)); bottom = Math.min(even(bottom, false), even(height, true));
  return [left, top, right - left, bottom - top];
}

/** Encodes PNG frames (base64) as a stacked-alpha H.264 MP4 cropped to `crop`. */
function encode(frames, crop, frameRate, output) {
  const [x, y, w, h] = crop;
  const filter = `[0:v]crop=${w}:${h}:${x}:${y},format=rgba,split[c][a];[c]premultiply=inplace=1[p];[a]alphaextract[m];`
    + '[p][m]vstack,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p';
  return new Promise((done, fail) => {
    const ffmpeg = spawn('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'image2pipe', '-c:v', 'png', '-framerate', String(frameRate),
      '-i', '-', '-filter_complex', filter, '-fps_mode', 'passthrough', '-c:v', 'libx264', '-preset', 'slow', '-tune', 'animation',
      '-crf', args.crf, '-profile:v', 'high', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-color_range', 'tv', '-movflags', '+faststart', '-an', output], { stdio: ['pipe', 'inherit', 'inherit'] });
    ffmpeg.on('error', fail);
    ffmpeg.on('close', code => (code ? fail(new Error(`ffmpeg exited ${code} for ${output}`)) : done()));
    (async () => {
      for (const frame of frames) {
        if (!ffmpeg.stdin.write(Buffer.from(frame, 'base64'))) await new Promise(next => ffmpeg.stdin.once('drain', next));
      }
      ffmpeg.stdin.end();
    })();
  });
}

function writePng(frame, path) { writeFileSync(path, Buffer.from(frame.png, 'base64')); }

/** A still layer cropped to its box: [x, y, width, height] and the file written. */
async function still(page, options, path) {
  const frame = await page.evaluate(o => window.bake.capture(o), options);
  if (!frame?.box) return null;
  const [x, y, w, h] = frame.box;
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', '-', '-vf', `crop=${w}:${h}:${x}:${y}`, path],
    { input: Buffer.from(frame.png, 'base64') });
  return { file: path.split('/').pop(), x, y, width: w, height: h };
}

async function pool(items, work) {
  let next = 0;
  const failures = [];
  await Promise.all(Array.from({ length: Math.max(1, Number(args.jobs)) }, async () => {
    const worker = await newPage();
    while (next < items.length) {
      const item = items[next++];
      try { await work(worker.page, item); } catch (error) { failures.push(`${item}: ${error.message}`); }
      if (worker.errors.length) failures.push(`${item}: ${worker.errors.splice(0).join('; ')}`);
    }
    await worker.page.close();
  }));
  return failures;
}

// --- feat cut-ins ----------------------------------------------------------------------------------------------------

async function bakeFeats() {
  const out = join(SOURCE_LOGIN, 'feat-movie');
  mkdirSync(out, { recursive: true });
  const indexPath = join(out, 'index.json');
  const index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : { clips: {} };
  const clips = SOURCES['feat-clip'].clips;
  const names = Object.keys(clips).filter(name => !picked || picked.has(name)).sort();
  let done = 0;
  const failures = await pool(names, async (page, name) => {
    const relative = source(clips[name].source, clips[name].sha256);
    // FeatImage's movie is drawn on the 760 × 680 stage from (0, 0); the wider 944 × 704 cut-ins are cut there.
    const meta = await page.evaluate(url => window.bake.open(url), `/a/${relative}`);
    if (meta.missing) throw new Error(`${meta.missing} bitmaps did not decode`);
    const frames = [];
    for (let frame = 1; frame <= meta.frameCount; frame += 1) {
      if (frame > 1) await page.evaluate(() => window.bake.step());
      frames.push(await page.evaluate(() => window.bake.capture()));
    }
    const crop = cropOf(frames.map(frame => frame.box), 760, 680);
    const stem = name.replace(/\.swf$/, '');
    const entry = { source: relative, sha256: clips[name].sha256, frameCount: meta.frameCount, frameRate: meta.frameRate };
    if (crop) {
      await encode(frames.map(frame => frame.png), crop, meta.frameRate, join(out, `${stem}.mp4`));
      Object.assign(entry, { file: `${stem}.mp4`, x: crop[0], y: crop[1], width: crop[2], height: crop[3] });
    } else rmSync(join(out, `${stem}.mp4`), { force: true });
    index.clips[name] = entry;
    if (++done % 50 === 0) console.log(`feats: ${done}/${names.length}`);
  });
  index.clips = Object.fromEntries(Object.entries(index.clips).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(indexPath, `${JSON.stringify({
    assetRepository: SOURCES.assetRepository, assetRevision: ASSET_REVISION, assetLicense: SOURCES.assetLicense,
    format: 'H.264 MP4, premultiplied colour over alpha (stacked), cropped to x/y/width/height of the 760 × 680 stage',
    stage: [760, 680], otherMirrorX: 760, missing: SOURCES['feat-clip'].missing, clips: index.clips,
  }, null, 1)}\n`);
  return failures;
}

// --- story movies ----------------------------------------------------------------------------------------------------

async function bakeCaption(page, name, relative, out) {
  const stem = name.replace(/\.swf$/, '');
  const meta = await page.evaluate(([url, hidden]) => window.bake.open(url, { hidden }), [`/a/${relative}`, CAPTION_BUTTONS]);
  if (meta.missing) throw new Error(`${meta.missing} bitmaps did not decode`);
  // QuestStoryBGImage plays until a frame stops on btn_next; a click moves one frame on (nextFrame) and it plays
  // again. The captions end on the last frame. Each run up to a stop is one video that ends on the stop's frame.
  const segments = [];
  const skip = [];
  const buttons = {};
  let frames = [];
  let first = 1;
  for (let guard = 0; guard < 10000; guard += 1) {
    const state = await page.evaluate(() => window.bake.state());
    frames.push(await page.evaluate(() => window.bake.capture()));
    if (state.named.btn_skip) {
      const box = state.named.btn_skip.hitBox;
      const last = skip.at(-1);
      if (last && last.to === state.frame - 1 && JSON.stringify(last.hitBox) === JSON.stringify(box)) last.to = state.frame;
      else skip.push({ from: state.frame, to: state.frame, hitBox: box });
      if (!buttons.btn_skip) {
        buttons.btn_skip = {};
        for (const button of [1, 2, 4]) {
          buttons.btn_skip[button] = await still(page, { only: 'btn_skip', buttonState: button }, join(out, `${stem}-skip-${button}.png`));
        }
      }
    }
    const end = state.frame >= meta.frameCount;
    if (!state.playing || end) {
      const stop = { first, last: state.frame, frames };
      if (!end || state.named.btn_next) {
        stop.next = state.named.btn_next?.hitBox ?? null;
        stop.clic = state.named.clic?.hitBox ?? null;
      }
      if (state.named.btn_next && !buttons.btn_next) {
        buttons.btn_next = {};
        for (const button of [1, 2]) {
          buttons.btn_next[button] = await still(page, { only: 'btn_next', buttonState: button }, join(out, `${stem}-next-${button}.png`));
        }
      }
      segments.push(stop);
      if (end) break;
      await page.evaluate(() => window.bake.nextFrame());
      frames = [];
      first = state.frame + 1;
      continue;
    }
    await page.evaluate(() => window.bake.step());
  }
  const crop = cropOf(segments.flatMap(segment => segment.frames.map(frame => frame.box)), 760, 680);
  const entry = { source: relative, frameCount: meta.frameCount, frameRate: meta.frameRate, x: crop[0], y: crop[1],
    width: crop[2], height: crop[3], buttons, skip, segments: [] };
  for (const [number, segment] of segments.entries()) {
    const file = `${stem}-${number + 1}.mp4`;
    await encode(segment.frames.map(frame => frame.png), crop, meta.frameRate, join(out, file));
    const { frames: _, ...rest } = segment;
    entry.segments.push({ file, ...rest });
  }
  return entry;
}

async function bakeTalk(page, relative, out) {
  const meta = await page.evaluate(([url, hidden]) => window.bake.open(url, { hidden }), [`/a/${relative}`, TALK_LAYERS]);
  if (meta.missing || meta.frameCount !== 1) throw new Error(`Unexpected talk movie ${JSON.stringify(meta)}`);
  const state = await page.evaluate(() => window.bake.state());
  const layers = { base: await still(page, {}, join(out, 'talk-base.png')) };
  for (const name of TALK_LAYERS) {
    const states = name === 'btn_next' ? [1, 2] : [null];
    layers[name] = {};
    for (const button of states) {
      layers[name][button ?? 1] = await still(page, { only: name, buttonState: button }, join(out, `talk-${name}-${button ?? 1}.png`));
    }
  }
  // The balloons and the button are still pictures: stepping the movie must not change them.
  for (let tick = 0; tick < 48; tick += 1) await page.evaluate(() => window.bake.step());
  const later = await page.evaluate(() => window.bake.capture());
  const now = await page.evaluate(() => { window.bake.nextFrame(); return window.bake.capture(); });
  if (later.png !== now.png) throw new Error('quest_story_talk animates');
  return { source: relative, layers, hitBoxes: Object.fromEntries(Object.entries(state.named).map(([key, value]) => [key, value.hitBox])) };
}

async function bakeOpeningPop(page, relative, out) {
  // OpeningPop shows the balloon of each side that has a line: three pictures of the same 59 frames (it plays the
  // root from frame 1 and stops one frame before its last).
  const variants = { p: ['hukidasi_e'], e: ['hukidasi_p'], pe: [] };
  const entry = { source: relative, variants: {} };
  for (const [variant, hidden] of Object.entries(variants)) {
    const meta = await page.evaluate(([url, h]) => window.bake.open(url, { hidden: h }), [`/a/${relative}`, hidden]);
    const frames = [];
    for (let frame = 1; frame < meta.frameCount; frame += 1) {
      if (frame > 1) await page.evaluate(() => window.bake.step());
      frames.push(await page.evaluate(() => window.bake.capture()));
    }
    const crop = cropOf(frames.map(frame => frame.box), 760, 680);
    const file = `op_hukidashi-${variant}.mp4`;
    await encode(frames.map(frame => frame.png), crop, meta.frameRate, join(out, file));
    entry.frameRate = meta.frameRate;
    entry.variants[variant] = { file, frameCount: frames.length, x: crop[0], y: crop[1], width: crop[2], height: crop[3] };
  }
  return entry;
}

async function bakeStories() {
  const out = join(SOURCE_LOGIN, 'story-movie');
  mkdirSync(out, { recursive: true });
  const clips = SOURCES['story-clip'].clips;
  const index = { assetRepository: SOURCES.assetRepository, assetRevision: ASSET_REVISION, assetLicense: SOURCES.assetLicense,
    format: 'H.264 MP4, premultiplied colour over alpha (stacked), cropped to x/y/width/height of the 760 × 680 stage; PNG stills',
    missing: SOURCES['story-clip'].missing, captions: {} };
  const names = Object.keys(clips).filter(name => !picked || picked.has(name)).sort();
  const failures = await pool(names, async (page, name) => {
    const relative = source(clips[name].source, clips[name].sha256);
    if (name === 'quest_story_talk.swf') index.talk = await bakeTalk(page, relative, out);
    else if (name === 'op_hukidashi.swf') index.openingPop = await bakeOpeningPop(page, relative, out);
    else index.captions[name.replace(/\.swf$/, '')] = await bakeCaption(page, name, relative, out);
  });
  index.captions = Object.fromEntries(Object.entries(index.captions).sort(([a], [b]) => a.localeCompare(b)));
  writeFileSync(join(out, 'index.json'), `${JSON.stringify(index, null, 1)}\n`);
  return failures;
}

// --- title -----------------------------------------------------------------------------------------------------------

async function bakeTitle() {
  const out = join(SOURCE_LOGIN, 'title-art');
  mkdirSync(out, { recursive: true });
  const { page } = await newPage();
  const sources = {};
  for (const [name, [relative, digest]] of Object.entries(TITLE_SOURCES)) {
    source(relative, digest);
    sources[name] = { source: relative, sha256: digest };
    if (name === 'event_title.swf') {
      writeFileSync(join(out, 'event_title.jpg'), Buffer.from(await page.evaluate(url => window.bake.jpeg(url), `/a/${relative}`), 'base64'));
    } else {
      const movie = await page.evaluate(url => window.bake.vector(url), `/a/${relative}`);
      writeFileSync(join(out, name.replace(/\.swf$/, '.json')), `${JSON.stringify(movie)}\n`);
    }
  }
  writeFileSync(join(out, 'sources.json'), `${JSON.stringify({ assetRepository: SOURCES.assetRepository, assetRevision: ASSET_REVISION,
    assetLicense: SOURCES.assetLicense, format: 'event_title: the embedded JPEG; others: one SVG per frame in stage pixels',
    sources }, null, 1)}\n`);
  await page.close();
  return [];
}

const failures = [];
if (only.has('title')) failures.push(...await bakeTitle());
if (only.has('stories')) failures.push(...await bakeStories());
if (only.has('feats')) failures.push(...await bakeFeats());
await browser.close();
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('baked');
