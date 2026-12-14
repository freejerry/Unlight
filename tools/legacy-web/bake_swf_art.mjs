#!/usr/bin/env node
// Converts the original SWF movies the new client used to parse in the browser, so the client never reads a SWF:
//   feat cut-ins (cutin*.swf)              -> source-login/feat-anim/<name>.flm + index.json
//   quest story captions, story balloons,  -> source-login/story-anim/<name>.flm + index.json
//   opening balloons
//   title background, logo, butterfly,     -> source-login/title-art/event_title.jpg, logo.json, ageha.json,
//   loading rose                              loading.json (SVG frames)
//
// A .flm package (swf-render/flm-export.mjs) holds the movie's timeline and vector shapes as data and its bitmaps as
// JPEG (original bytes), PNG and WebP; source-login/flash-movie.js plays it and redraws every frame with WebGL 2
// (flash-gl.js), as the original player did. The title pieces are drawn in Chromium by the reference player.
//
//   node tools/legacy-web/bake_swf_art.mjs --assets <Unlight-Images checkout at ASSET_REVISION> [--only feats,stories,title]
//     [--names cutinchara01_skl01.swf,...]
//   node tools/legacy-web/bake_swf_art.mjs --assets <checkout> --lang ja|en   (the _jp / _en story movies -> i18n/<lang>/story-anim)
import { execFileSync } from 'node:child_process';
import { exportMovie } from './swf-render/flm-export.mjs';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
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
const { values: args } = parseArgs({ options: {
  assets: { type: 'string' },
  only: { type: 'string', default: 'feats,stories,title' },
  names: { type: 'string' },
  chromium: { type: 'string', default: '/opt/pw-browsers/chromium' },
  lang: { type: 'string' },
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

let browser;
async function launch() {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
    ?? join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), 'playwright/index.mjs'));
  browser ??= await chromium.launch({ executablePath: existsSync(args.chromium) ? args.chromium : undefined });
  return browser;
}

async function newPage() {
  const page = await (await launch()).newPage();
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

// --- feat cut-ins and story movies ---------------------------------------------------------------------------------

/** Exports the movies of one SOURCES group into `folder` as .flm packages with an index. */
function bakeMovies(group, folder, note) {
  const out = join(SOURCE_LOGIN, folder);
  mkdirSync(out, { recursive: true });
  const indexPath = join(out, 'index.json');
  const index = existsSync(indexPath) ? JSON.parse(readFileSync(indexPath, 'utf8')) : { clips: {} };
  const clips = SOURCES[group].clips;
  const names = Object.keys(clips).filter(name => !picked || picked.has(name)).sort();
  const failures = [];
  let done = 0;
  return (async () => {
    for (const name of names) {
      try {
        const relative = source(clips[name].source, clips[name].sha256);
        const { bytes, stats } = await exportMovie(readFileSync(join(assets, relative)));
        const file = name.replace(/\.swf$/, '.flm');
        writeFileSync(join(out, file), bytes);
        index.clips[name] = { source: relative, sha256: clips[name].sha256, file, bytes: bytes.length, bitmaps: stats };
      } catch (error) { failures.push(`${name}: ${error.message}`); }
      if (++done % 100 === 0) console.log(`${folder}: ${done}/${names.length}`);
    }
    writeFileSync(indexPath, `${JSON.stringify({
      assetRepository: SOURCES.assetRepository, assetRevision: ASSET_REVISION, assetLicense: SOURCES.assetLicense,
      format: `movie packages (swf-render/flm-export.mjs) played by source-login/flash-movie.js; ${note}`,
      missing: SOURCES[group].missing,
      clips: Object.fromEntries(Object.entries(index.clips).sort(([a], [b]) => a.localeCompare(b))),
    }, null, 1)}\n`);
    return failures;
  })();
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

// --- Japanese and English story movies ------------------------------------------------------------------------------

/** The `_jp` / `_en` builds of the story movies (English falls back to Japanese) -> source-login/i18n/<lang>/story-anim. */
async function bakeLocalizedStories(lang) {
  const order = lang === 'ja' ? ['_jp'] : ['_en', '_jp'];
  const out = join(SOURCE_LOGIN, 'i18n', lang, 'story-anim');
  mkdirSync(out, { recursive: true });
  const failures = [];
  let baked = 0;
  for (const [name, clip] of Object.entries(SOURCES['story-clip'].clips).sort()) {
    if (picked && !picked.has(name) || !clip.source.endsWith('_ch.swf')) continue;
    const relative = order.map(suffix => clip.source.replace(/_ch\.swf$/, `${suffix}.swf`)).find(path => existsSync(join(assets, path)));
    if (!relative) continue;
    try {
      const { bytes } = await exportMovie(readFileSync(join(assets, relative)));
      writeFileSync(join(out, name.replace(/\.swf$/, '.flm')), bytes);
      baked += 1;
    } catch (error) { failures.push(`${lang} ${name}: ${error.message}`); }
  }
  console.log(`${lang} story-anim: ${baked} movies`);
  return failures;
}

const failures = [];
if (args.lang) {
  if (!['ja', 'en'].includes(args.lang)) throw new Error('--lang is ja or en');
  failures.push(...await bakeLocalizedStories(args.lang));
  only.clear();
}
if (only.has('title')) failures.push(...await bakeTitle());
if (only.has('stories')) failures.push(...await bakeMovies('story-clip', 'story-anim', 'quest story captions, balloons, opening balloons'));
if (only.has('feats')) failures.push(...await bakeMovies('feat-clip', 'feat-anim', 'FeatImage draws them on the 760 × 680 stage from (0, 0); the foe\'s mirrored at x 760'));
await browser?.close();
if (failures.length) {
  console.error(failures.join('\n'));
  process.exit(1);
}
console.log('baked');
