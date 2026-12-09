import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { applyBuffEvent, buffEventDue, createStagedEvents, tableBuffOrder } from '../../source-login/quest-battle-buff.js';
import { QUEST_BUFF_REPLIES, readQuestBuffReply } from '../../web-client/quest-data.js';
import { readReply } from '../../web-client/wire.js';

/** A Game frame as the Quest reader sees it: QuestServer numbers the same reply 30 higher. */
function questReply(gameHex) {
  const body = Buffer.from(gameHex, 'hex');
  body.writeUInt16BE(body.readUInt16BE() + 30);
  return readReply(body);
}

test('status replies read the original field order of on, off, update and cured', () => {
  assert.deepEqual(QUEST_BUFF_REPLIES, [80, 103, 104, 105]);
  // Original Ruby GameServer frames (fixtures/match-buff-duel.json): SC73 buff_on, SC75 buff_update with turn -1.
  assert.deepEqual(readQuestBuffReply(questReply('00490100000000000000030000000200000003')),
    { op: 'on', player: true, index: 0, id: 3, value: 2, turns: 3 });
  assert.deepEqual(readQuestBuffReply(questReply('004b01000000030000000200000000ffffffff')),
    { op: 'update', player: true, index: 0, id: 3, value: 2, turns: -1 });
  // Built from the gamecommand.rb definition sc_buff_off_event(player, index, buff_id, value); no captured duel sent it.
  assert.deepEqual(readQuestBuffReply(questReply('004a00000000020000000100000005')),
    { op: 'off', player: false, index: 2, id: 1, value: 5, turns: 0 });
  // sc_entrant_cured_event(player): SC50 for the guest's feat 646 (fixtures/match-poison-duel.json) and its mirror.
  assert.deepEqual(readQuestBuffReply(questReply('003200')), { op: 'clear', player: false });
  assert.deepEqual(readQuestBuffReply(questReply('003201')), { op: 'clear', player: true });
  assert.throws(() => readQuestBuffReply(questReply('00490100000003000000030000000200000003')));
  assert.throws(() => readQuestBuffReply(questReply('00490100000000000000000000000200000003')));
  assert.throws(() => readQuestBuffReply(questReply('0049010000000000000003000000020000000300')));
});

const shown = list => list.map(({ id, value, turn, valueFrame, turnFrame }) => [id, value, turn, valueFrame, turnFrame]);

test('a status list follows CharaCardClip: one clip per ID, removal by ID and value, countdown capped at nine', () => {
  const list = [];
  applyBuffEvent(list, { op: 'on', id: 3, value: 2, turns: 3 });
  applyBuffEvent(list, { op: 'on', id: 1, value: 1, turns: 5 });
  assert.deepEqual(shown(list), [[3, 2, 3, 2, 3], [1, 1, 5, 1, 5]]);
  // The same ID again keeps its place and takes the new turn count and value.
  applyBuffEvent(list, { op: 'on', id: 3, value: 4, turns: 2 });
  assert.deepEqual(shown(list), [[3, 4, 2, 4, 2], [1, 1, 5, 1, 5]]);
  // A removal or countdown for another value leaves the clip alone.
  assert.equal(applyBuffEvent(list, { op: 'off', id: 3, value: 2 }), false);
  assert.equal(applyBuffEvent(list, { op: 'update', id: 3, value: 2, turns: -1 }), false);
  assert.equal(applyBuffEvent(list, { op: 'update', id: 3, value: 4, turns: -1 }), true);
  assert.deepEqual(shown(list), [[3, 4, 1, 4, 1], [1, 1, 5, 1, 5]]);
  applyBuffEvent(list, { op: 'update', id: 1, value: 1, turns: 7 });
  assert.deepEqual(shown(list)[1], [1, 1, 9, 1, 9]);
  // The count reaching zero removes the clip.
  applyBuffEvent(list, { op: 'update', id: 3, value: 4, turns: -1 });
  assert.deepEqual(shown(list), [[1, 1, 9, 1, 9]]);
  assert.equal(applyBuffEvent(list, { op: 'off', id: 1, value: 1 }), true);
  assert.deepEqual(list, []);
});

test('BuffImage keeps its first frames while the status value is zero', () => {
  const list = [];
  applyBuffEvent(list, { op: 'on', id: 2, value: 0, turns: 3 });
  assert.deepEqual(shown(list), [[2, 0, 3, 1, 1]]);
  applyBuffEvent(list, { op: 'update', id: 2, value: 0, turns: -1 });
  assert.deepEqual(shown(list), [[2, 0, 2, 1, 1]]);
});

test('a cure removes every status except the control status', () => {
  const list = [];
  for (const id of [1, 25, 3]) applyBuffEvent(list, { op: 'on', id, value: 1, turns: 3 });
  assert.equal(applyBuffEvent(list, { op: 'clear' }), true);
  assert.deepEqual(list.map(({ id }) => id), [25]);
  assert.equal(applyBuffEvent(list, { op: 'clear' }), false);
});

test('the table orders statuses by remaining turns and then by ID', () => {
  const list = [{ id: 5, turn: 3 }, { id: 3, turn: 3 }, { id: 9, turn: 1 }, { id: 1, turn: 9 }];
  assert.deepEqual(tableBuffOrder(list).map(({ id }) => id), [9, 3, 5, 1]);
  assert.deepEqual(list.map(({ id }) => id), [5, 3, 9, 1]);
});

test('a status change shows once the scene has presented the point where it arrived', () => {
  const draw = { turn: 4, stage: 0 };
  const exchange = { turn: 4, stage: 3, exchangeKey: '4:1' };
  // Outside an exchange: due from its own stage on.
  assert.equal(buffEventDue(draw, { turn: 4, stage: 0 }), true);
  assert.equal(buffEventDue({ turn: 4, stage: 2 }, { turn: 4, stage: 1 }), false);
  // Inside an exchange: the exchange's own queue presents it; the list only catches up once the scene is past it.
  assert.equal(buffEventDue(exchange, { turn: 4, stage: 3 }), false);
  assert.equal(buffEventDue(exchange, { turn: 4, stage: 4 }), true);
  assert.equal(buffEventDue(exchange, { turn: 5, stage: 0 }), true);
  assert.equal(buffEventDue(exchange, { turn: 3, stage: 9 }), false);
  // A spectator's restated statuses carry turn 0 and are due at once.
  assert.equal(buffEventDue({ turn: 0, stage: 0 }, { turn: 0, stage: 9 }), true);
});

test('the exported status atlas covers every server buff ID with its value frames and the turn counter', () => {
  const manifest = JSON.parse(readFileSync(new URL('../../source-login/quest-buff-art/index.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.cell, [44, 24]);
  assert.equal(manifest.turn.length, 100);
  assert.deepEqual(Object.keys(manifest.buffs).map(Number), Array.from({ length: 28 }, (_, index) => index + 1));
  assert.deepEqual(Object.keys(manifest.captions).map(Number), Array.from({ length: 28 }, (_, index) => index + 1));
  // atk_up, atk_down, def_up, def_down, mov_up and mov_down have one frame per value; the staff has two.
  for (const id of [3, 4, 5, 6, 13, 14]) assert.equal(new Set(manifest.buffs[id]).size, 10, `buff ${id}`);
  assert.equal(manifest.buffs[20].length, 2);
  const cells = Math.max(...manifest.turn, ...Object.values(manifest.buffs).flat()) + 1;
  const png = readFileSync(new URL('../../source-login/quest-buff-art/buffs.png', import.meta.url));
  assert.equal(png.readUInt32BE(16), manifest.columns * 44);
  assert.equal(png.readUInt32BE(20), Math.ceil(cells / manifest.columns) * 24);
});

test('staged commands released together still take one command slot each', async () => {
  // QuestView#eventWait takes one command per pass, two stage frames when the command queues nothing.
  let free = 0;
  const pacer = { delay: () => Math.max(0, free - Date.now()), mark: () => { free = Date.now() + 30; } };
  const applied = [];
  const staged = createStagedEvents(event => applied.push([event.sequence, Date.now()]), pacer);
  staged.sync([1, 2, 3].map(sequence => ({ sequence, turn: 1, stage: 2 })));
  assert.deepEqual(applied, []);
  staged.reach(1, 2);
  assert.deepEqual(applied.map(([sequence]) => sequence), [1]);
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.deepEqual(applied.map(([sequence]) => sequence), [1, 2, 3]);
  assert.ok(applied[1][1] - applied[0][1] >= 25 && applied[2][1] - applied[1][1] >= 25, applied);
});

test('views that apply commands separately share one command queue in arrival order', async () => {
  const { createCommandPacer, COMMAND_FRAMES, stageFpsAt } = await import('../../source-login/stage-clock.js');
  const pacer = createCommandPacer();
  const slot = 1000 / stageFpsAt(0);
  // A doll (5) and a status (7) wait in two views; the status cannot pass the doll.
  pacer.register(5, 0);
  pacer.register(7, 0);
  assert.ok(pacer.delay(0, 7) > 0 && pacer.delay(0, 7) < slot * COMMAND_FRAMES);
  assert.equal(pacer.delay(0, 5), 0);
  pacer.mark(0, COMMAND_FRAMES, 5);
  // Command 6 queued nothing here, yet it took its two frames before 7.
  assert.ok(Math.abs(pacer.delay(0, 7) - 4 * slot) < 1e-6, pacer.delay(0, 7));
  assert.ok(Math.abs(pacer.delay(2 * slot, 7) - 2 * slot) < 1e-6);
  // A command without an order keeps the plain two-frame slot.
  assert.ok(Math.abs(pacer.delay(0) - 2 * slot) < 1e-6);
});
