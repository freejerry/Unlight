import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const battleModule = new URL('../../source-login/battle-card.js', import.meta.url);
const indexUrl = new URL('./battle-card-art/index.json', battleModule);
const index = JSON.parse(await readFile(indexUrl, 'utf8'));

// Original CharaCards.csv and Charactors.csv IDs, including two Reborn cards
// with different authored stand files and an Episode with a distinct parent ID.
const portraitCards = [
  { cardId: 7, sourceCardId: 1, characterId: 1, standImage: 'standchara01' },
  { cardId: 21, sourceCardId: 21, characterId: 3, standImage: 'standchara03' },
  { cardId: 94, sourceCardId: 94, characterId: 10, standImage: 'standchara10' },
  { cardId: 406, sourceCardId: 401, characterId: 41, standImage: 'standchara41' },
  { cardId: 456, sourceCardId: 451, characterId: 46, standImage: 'standchara46' },
  { cardId: 476, sourceCardId: 471, characterId: 48, standImage: 'standchara48' },
];
const definitions = new Map([
  ...portraitCards.map(({ cardId, characterId, standImage }) => [
    cardId, { kind: 0, characterId, parentId: characterId, standImage },
  ]),
  [1004, { kind: 1, characterId: 102, parentId: 102, standImage: 'standmon002_00' }],
  [2001, { kind: 8, characterId: 4001, parentId: 4001, standImage: 'standchara01n' }],
  [2008, { kind: 8, characterId: 4001, parentId: 4001, standImage: 'standchara01' }],
  [5001, { kind: 13, characterId: 5001, parentId: 1, standImage: 'standchara01' }],
]);

async function load(t, scenario, manifest = index) {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, indexUrl.href);
    assert.equal(options.redirect, 'error');
    return Response.json(manifest);
  });
  const url = new URL(battleModule);
  url.search = scenario;
  return (await import(url)).battleStands;
}

function assertNormal(art, cardId, sourceCardId = cardId) {
  assert.deepEqual(art[cardId], { ...index.stands[sourceCardId], sourceCardId });
}

test('owned active portraits resolve live art and player opening while preserving the ordinary foe opening', async t => {
  const battleStands = await load(t, 'result-portraits');
  const ticketStates = Object.fromEntries(portraitCards.map(({ characterId }) => [characterId, 1]));
  const active = await battleStands(undefined, definitions, ticketStates);
  // Quest presents the player opening/result via `opening`. The opponent
  // opening strips the result suffix and therefore uses `baseOpening`.
  for (const { cardId, sourceCardId, standImage } of [
    ...portraitCards, { cardId: 5001, sourceCardId: 1, standImage: 'standchara01' },
  ]) {
    const resultKey = `${standImage}_res0`;
    assert.ok(index.stands[sourceCardId]?.opening, `missing ordinary opening for ${standImage}`);
    assert.deepEqual(active[cardId], {
      ...index.resultStands[resultKey], resultKey, baseOpening: index.stands[sourceCardId].opening, sourceCardId,
    });
    assert.notEqual(active[cardId].opening.file, active[cardId].baseOpening.file);
  }
  const evarist = active[7];
  assert.equal(evarist.opening.settledFrame, 14);
  assert.deepEqual(evarist.opening.origin, [380.1, 0]);
  assert.deepEqual(evarist.opening.frames[13], [0.9998627, 1, -224, 584]);
  const quest = JSON.parse(await readFile(new URL('./quest-art/sources.json', battleModule), 'utf8'));
  const { cutIns } = quest.battle.hud.movePresentation;
  // The Move cut-in falls back to the normal source card when the level or Episode has no direct art.
  for (const cardId of [7, 5001]) {
    assert.equal(cutIns[cardId], undefined);
    assert.equal(cutIns[active[cardId].sourceCardId].image.file, 'quest-battle-move-face-1.png');
  }
  for (const part of [evarist.stand, evarist.shadow, evarist.opening, evarist.baseOpening]) {
    const data = await readFile(new URL(part.file, indexUrl));
    assert.equal(createHash('sha256').update(data).digest('hex'), index.provenance[part.file].sha256);
  }

  assertNormal(active, 1004);
  assertNormal(active, 2001);
  assertNormal(active, 2008, 1);
  assert.deepEqual(active[20020], index.stands[20020]);

  const inactive = await battleStands(undefined, definitions,
    Object.fromEntries(portraitCards.map(({ characterId }) => [characterId, 0])));
  for (const { cardId, sourceCardId } of portraitCards) assertNormal(inactive, cardId, sourceCardId);
  assertNormal(inactive, 5001, 1);
});

test('no active ticket and absent variant retain the ordinary actor resolver and direct lookups', async t => {
  const withoutEvarist = { ...index, resultStands: { ...index.resultStands } };
  delete withoutEvarist.resultStands.standchara01_res0;
  const battleStands = await load(t, 'missing-result-portrait', withoutEvarist);
  const plain = await battleStands();
  assert.deepEqual(plain[1], index.stands[1]);
  assert.deepEqual(plain[21], index.stands[21]);
  assert.deepEqual(plain[1004], index.stands[1004]);
  assert.deepEqual(plain.standchara03_res0, index.resultStands.standchara03_res0);

  const fallback = await battleStands(undefined, definitions, { 1: 1, 3: 0 });
  assertNormal(fallback, 7, 1);
  assertNormal(fallback, 5001, 1);
  assertNormal(fallback, 21);
  assertNormal(fallback, 94);
  assertNormal(fallback, 2001);
  assertNormal(fallback, 2008, 1);
  assert.deepEqual(plain[1], index.stands[1]);
});
