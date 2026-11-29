import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { readQuestDuelStartReply, readQuestEncounterReply } from '../../web-client/quest-data.js';
import { encodeCommand, readReply } from '../../web-client/wire.js';

const source = new URL('../../web-client/session.js', import.meta.url);
const scratch = await mkdtemp(join(tmpdir(), 'unlight-quest-weapon-powers-'));
const { observeQuestBattle } = await (async () => {
  try {
    const code = (await readFile(source, 'utf8')).replace(/from '(\.\/[^']+\.js)'/g, (_, path) => `from '${new URL(path, source)}'`);
    const session = join(scratch, 'session.mjs');
    await writeFile(session, code + '\nexport { observeQuestBattle };\n');
    return await import(pathToFileURL(session));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
})();

const reply = hex => readReply(Buffer.from(hex, 'hex'));
// Original Q20380: physical #9005 equipped on player slot zero, followed by an actual character change.
const encounterData = '0025ffffffff0000000343505500000004312c32310000000131000000000000000001000000000000';
const duelData = '0028320c060201';
const deckWeapons = '005c010000002b312c302c302c302c302c302c2d312c302c2c302c302c302c302c302c302c302c302c2c2c2c2c2c2c2c2c2c00000034302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c30';
const ready = ['002b01', '002c0000000d342c34372c34382c32382c32390000001f05', '002d000000033235390000000101', '002e'];
const move = ['004301', '003d000000000000', '003d000000000000', '004300', '002f',
  '0030000300000000000000000000000532322c33300000000a66616c73652c7472756500030000', '00310001'];
const switchPlayer = '004801010000001500000010302c302c302c302c302c302c302c302c';
const keepOpponent = '004800000000000100000010302c302c302c302c302c302c302c302c';
const attack = ['005201000000000000000000000005', '005200000000000000000300000000', '005201000000000000000000000005', '003300'];

function battleSession(t, opponentCardIds) {
  let receive;
  let observed;
  const commands = [];
  const socket = {
    observe(codes, callback) { observed = new Set(codes); receive = callback; return () => { receive = undefined; }; },
    send(command, fields) { commands.push(Buffer.from(encodeCommand(command, fields).subarray(2, -1)).toString('hex')); },
  };
  t.mock.method(globalThis, 'fetch', async url => Response.json({
    cards: url.startsWith('/api/quest-character-cards?') ? [{ id: 1, hp: 8 }, { id: 21, hp: 7 }] : [],
  }));
  const encounter = { ...readQuestEncounterReply(reply(encounterData)), duel: readQuestDuelStartReply(reply(duelData)) };
  if (opponentCardIds) encounter.opponentCardIds = opponentCardIds;
  const battle = observeQuestBattle(socket, { inventoryId: 1, questId: 20380, deckIndex: 1 }, 1, encounter,
    { positions: new Map([[1, { mapId: 300 }]]) }, () => {}, () => {}, {});
  t.after(() => battle.stop('closed'));
  return { battle, commands, snapshot: () => battle.sceneSnapshot(), feed(...frames) {
    for (const raw of frames) {
      const data = reply(raw);
      assert(observed.has(data.command), `No observer for SC${data.command}`);
      receive(data);
    }
  } };
}

const powers = (index, cardId, nearAttack, farDefence) => ({ index, cardId, nearAttack, farAttack: 0, nearDefence: 0, farDefence });

test('original Quest signed weapon powers are visible after SC92 and the SC72 switch uses SC50 authority', async t => {
  const { battle, commands, snapshot, feed } = battleSession(t);
  assert.deepEqual(snapshot().weaponPowers, { player: [null, null], opponent: [null] });
  await tick();
  const begin = battle.ready();
  feed(deckWeapons, ...ready);
  await begin;
  const baseline = snapshot();
  assert.deepEqual(baseline.weaponPowers, { player: [powers(0, 1, 1, -1), powers(1, 21, 0, 0)], opponent: [powers(0, 1, 0, 0)] });
  assert.deepEqual(baseline.weaponBonuses.player[0].modifiers, [1, 0, 0, 0, 0, 0, -1, 0]);
  assert(Object.isFrozen(baseline.weaponPowers.player) && Object.isFrozen(baseline.weaponPowers.player[0]));
  const direction = battle.choose(3);
  feed('003c0103');
  await direction;
  const moving = battle.commit();
  feed(...move);
  await moving;
  const switching = battle.chooseCharacter(1);
  feed(switchPlayer, keepOpponent);
  assert.equal(snapshot().characterChange.applied, null);
  assert.equal(snapshot().weaponPowers.player[1], baseline.weaponPowers.player[1]);
  feed('0032');
  assert.deepEqual(snapshot().characterChange.applied.player, { index: 1, cardId: 21 });
  assert.notEqual(snapshot().weaponPowers.player[1], baseline.weaponPowers.player[1]);
  assert.deepEqual(snapshot().weaponPowers.player[1], powers(1, 21, 0, 0));
  assert.equal(snapshot().weaponPowers.opponent[0], baseline.weaponPowers.opponent[0]);
  feed(...attack);
  await switching;
  assert.equal(snapshot().roster.player.activeIndex, 1);
  assert.equal(snapshot().weaponPowers.player[0], baseline.weaponPowers.player[0]);
  assert.deepEqual(commands, ['0016', '001703', '001a00000000', '002301']);
});

test('SC92 projects only the active foe and leaves established data intact on ignored input', t => {
  const { snapshot, feed } = battleSession(t, [1, 21]);
  feed(deckWeapons);
  assert.deepEqual(snapshot().weaponPowers.opponent, [powers(0, 1, 0, 0), null]);
  const before = snapshot().weaponPowers.player[0];
  feed(`005c00${deckWeapons.slice(6)}`, '005c01000000013200000000'); // Wrong sender flag, then malformed vectors.
  assert.equal(snapshot().weaponPowers.player[0], before);
  assert.deepEqual(snapshot().weaponPowers.opponent, [powers(0, 1, 0, 0), null]);
});
