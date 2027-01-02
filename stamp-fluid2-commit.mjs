import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

import { buildAssets } from './build-fluid2-assets.mjs';

const root = new URL('./', import.meta.url);
const commit = process.env.CF_PAGES_COMMIT_SHA ?? execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: root, encoding: 'utf8',
}).trim();
if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error('Expected the full Git commit SHA');

const index = new URL('fluid2/index.html', root);
const html = readFileSync(index, 'utf8');
const marker = /(<p id="title-version" lang="en" data-commit=")[0-9a-f]*("><\/p>)/;
if (!marker.test(html)) throw new Error('Missing title version marker in fluid2/index.html');
const assets = /(<meta name="unlight-core-files" content=")[a-f0-9]*(")/;
if (!assets.test(html)) throw new Error('Missing fluid2 core asset marker');
const version = buildAssets();
writeFileSync(index, html.replace(marker, (_, before, after) => before + commit + after)
  .replace(assets, (_, before, after) => before + version + after));
