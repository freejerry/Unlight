import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
const stands = JSON.parse(await readFile(new URL('source-login/battle-card-art/index.json', root), 'utf8'));
const quest = JSON.parse(await readFile(new URL('source-login/quest-art/sources.json', root), 'utf8'));
const csv = await readFile(new URL('app/server/data/csv/ja/CharaCards.csv', root), 'utf8');

// The original asset tree has no SWF for these stand images, so Flash shows no stand for them either.
const missingInSource = new Set(['standmon057_00', 'standmon058_00', 'standmon062_00', 'standmon063_00', 'standmon071_00']);

function standImages() {
  const [header, ...rows] = csv.split(/\r?\n/).filter(Boolean);
  const column = header.split(',').indexOf('"stand_image"');
  assert.ok(column > 0);
  // The stand image is a plain identifier, and the quoted columns before it hold no commas except the name.
  return new Set(rows.map(row => /"(stand(?:chara|mon)[0-9a-z_]+)"/.exec(row)?.[1]).filter(Boolean));
}

test('every stand image a master character card names has its stand and move cut-in', () => {
  const bySource = new Map();
  for (const [id, pose] of Object.entries(stands.stands)) {
    const source = stands.provenance[pose.stand.file]?.source;
    if (source && !bySource.has(source)) bySource.set(source, id);
  }
  const cutIns = quest.battle.hud.movePresentation.cutIns;
  const images = standImages();
  assert.ok(images.size > 300);
  const lacking = [];
  for (const image of images) {
    if (missingInSource.has(image)) continue;
    const key = bySource.get(`public/image/standchara/${image}.swf`);
    if (!key || !stands.stands[key].opening || !cutIns[key]) lacking.push(image);
  }
  assert.deepEqual(lacking, []);
});

test('every event face an ActionCards.csv row names is in the battle card art', async () => {
  const actions = await readFile(new URL('app/server/data/csv/ja/ActionCards.csv', root), 'utf8');
  const images = new Set(actions.match(/card_ev_[0-9]+\.swf/g));
  assert.ok(images.size >= 31);
  const lacking = [...images].filter(image => !stands.eventValues[image]?.frameCount);
  assert.deepEqual(lacking, []);
});
