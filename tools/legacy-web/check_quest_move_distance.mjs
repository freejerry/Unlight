import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { readQuestDuelStartReply, readQuestEncounterReply, readQuestPublicMoveDistanceReply } from '../../web-client/quest-data.js';
import { readReply } from '../../web-client/wire.js';

const reply = hex => readReply(Buffer.from(hex, 'hex'));
const sessionSource = new URL('../../web-client/session.js', import.meta.url);
const source = (await readFile(sessionSource, 'utf8')).replace(/from '(\.\/[^']+\.js)'/g,
  (_, path) => `from '${new URL(path, sessionSource)}'`);
const { observeQuestBattle } = await import(`data:text/javascript;base64,${Buffer.from(source + '\nexport { observeQuestBattle };').toString('base64')}`);

// Isolated original Ruby Q20380, turn 1 changed distance 2 to 3.
const encounterBody = '0025ffffffff0000000343505500000004312c32310000000131000000000000000001000000000000';
const duelBody = '0028320c060201';
const moveResultBody = '0030000300000000000000000000000532322c33300000000a66616c73652c7472756500030000';
const readyFrames = ['002b01', '002c0000000d342c34372c34382c32382c32390000001f05', '002d000000033235390000000101', '002e'];

test('public distance is one signed SC70 byte, with zero for a hidden distance', () => {
  for (const [body, distance] of [['004600', 0], ['004601', 1], ['004602', 2], ['004603', 3]]) {
    assert.equal(readQuestPublicMoveDistanceReply(reply(body)), distance);
  }
  for (const body of ['004604', '0046ff', '0046', '00460300', '004703']) {
    assert.throws(() => readQuestPublicMoveDistanceReply(reply(body)));
  }
});

function createBattle(t) {
  let commands, receive, published = 0;
  const sent = [];
  const socket = {
    observe(codes, callback) { commands = new Set(codes); receive = callback; return () => {}; },
    send(command) { sent.push(command); },
  };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ cards: [] }));
  const encounter = { ...readQuestEncounterReply(reply(encounterBody)), duel: readQuestDuelStartReply(reply(duelBody)) };
  const battle = observeQuestBattle(socket, { inventoryId: 1, questId: 20380, deckIndex: 1 }, 1, encounter,
    { positions: new Map([[1, { mapId: 211 }]]) }, () => {}, () => { published += 1; }, {});
  t.after(() => battle.stop('closed'));
  const feed = (...frames) => frames.forEach(hex => {
    const packet = reply(hex);
    if (commands.has(packet.command)) receive(packet);
  });
  return { battle, commands, feed, sent, snapshot: () => battle.sceneSnapshot(), published: () => published };
}

test('the retained Quest observer receives public distance before the genuine Move result', async t => {
  const { battle, commands, feed, published, sent, snapshot } = createBattle(t);
  assert(commands.has(70));
  assert(commands.has(71)); // sc_entrant_hide_move_action: the fog's true distance, apart from the public one.
  const ready = battle.ready();
  feed(...readyFrames, '004603');
  await ready;
  assert.equal(snapshot().startDistance, 2);
  assert.equal(snapshot().publicMoveDistance, null);
  const settling = battle.commit();
  feed('002f', '004703', '004600', '004604', '00460300');
  assert.equal(snapshot().phase, 'settling');
  assert.equal(snapshot().publicMoveDistance, null);
  const before = published();
  feed('004603');
  assert.equal(snapshot().phase, 'settling');
  assert.equal(snapshot().publicMoveDistance, 3);
  assert.equal(snapshot().result, null);
  assert.equal(published(), before + 1);
  feed('004603');
  assert.equal(published(), before + 1);
  feed(moveResultBody);
  const result = await settling;
  assert.equal(result.distance, 3);
  assert.deepEqual(result.opponentCards.map(card => card.id), [22, 30]);
  feed('004601');
  assert.equal(snapshot().publicMoveDistance, 3);
  assert.deepEqual(sent, [22, 26]);
});

test('SC70 alone cannot settle movement or extend the existing timeout', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { battle, feed, snapshot } = createBattle(t);
  const ready = battle.ready();
  feed(...readyFrames);
  await ready;
  const settling = battle.commit();
  feed('002f');
  t.mock.timers.tick(7000);
  feed('004603');
  assert.equal(snapshot().phase, 'settling');
  assert.equal(snapshot().publicMoveDistance, 3);
  const rejection = assert.rejects(settling, { kind: 'quest-battle-uncertain' });
  t.mock.timers.tick(1000);
  await rejection;
  assert.equal(snapshot().phase, 'uncertain');
  feed(moveResultBody);
  assert.equal(snapshot().result, null);
});

const entry = await readFile(new URL('../../source-login/quest-battle-entry.js', import.meta.url), 'utf8');
const presentation = entry.slice(entry.indexOf('  async function settleMoveTable() {'), entry.indexOf('\n  function showTable(state)'));
const build = Function(`{ battle, events, startShift, placement, signal, bonusTail = Promise.resolve(), logFeat = false, logStage = false }`, `
  const visibleTurn = 1, main = {querySelector() {}}, status = {}, standees = {querySelectorAll: () => []}, controls = {},
    latest = {phase: 'settling'}, hud = {}, distanceArt = {}, rangeNames = [], isCurrent = () => true,
    covered = {settled() {}}, move = {placementsSettled: () => placement, discardsSettled() {}},
    hands = {playerTable: {}, opponentTable: {}}, sprite = () => undefined, output = () => ({dataset: {}}),
    presentMoveHeals = () => Promise.resolve(), featPlayback = {play() { if (logFeat && !events.includes('feat')) events.push('feat'); }},
    moveStands = (_standees, distance) => startShift(distance),
    revealMoveCards = () => events.push('reveal'), showMoveArrows = () => events.push('arrows'),
    sweepQuestTableCards = () => events.push('sweep'), animate = () => {}, wait = () => {},
    waitStageFrames = () => {}, STEP_FRAMES = 2, MOVE_SWEEP_WIND_FRAMES = 4,
    closeMoveCutIns = () => {}, showTable = () => {}, advance = () => {}, audience = false,
    reachStage = (_turn, stage) => { if (logStage) events.push('stage:' + stage); },
    releaseMoveLines = () => events.push('lines');
  let presentedMove = false, phaseHpTail = null, range, queuedMoveDistance, moveDistanceStart = Promise.resolve(), moveDistanceAnimation;
  ${presentation}
  return {queueMoveDistance, presentMove};`);

function visualMove(bonusTail, logFeat, logStage) {
  const events = [];
  const battle = { dataset: { distance: '2' } };
  const placement = Promise.withResolvers();
  const shift = Promise.withResolvers();
  const { signal } = new AbortController();
  const view = build({ battle, events, signal, bonusTail, logFeat, logStage, placement: placement.promise, startShift(distance) {
    events.push(`slide:${distance}`);
    return shift.promise;
  } });
  const result = { distance: 3, opponentCards: [], playerCards: [] };
  return { events, battle, placement, shift, result, ...view };
}

test('SC70 starts the slide after pending plays and before the SC48 reveal, whose result does not replay it', async () => {
  const view = visualMove();
  view.queueMoveDistance(3);
  await tick();
  assert.deepEqual(view.events, []);
  view.placement.resolve();
  await tick();
  assert.deepEqual(view.events, ['slide:3']);
  assert.equal(view.battle.dataset.distance, '3');
  view.queueMoveDistance(3);
  const result = view.presentMove(view.result);
  await tick();
  assert.deepEqual(view.events, ['slide:3', 'reveal', 'arrows', 'sweep']);
  assert.equal(view.battle.dataset.moveResult, 'sweeping');
  view.shift.resolve();
  await result;
  assert.equal(view.battle.dataset.moveResult, 'settled');
});

test('unchanged early distance is silent and an SC48-only result keeps the fallback', async () => {
  const view = visualMove();
  view.queueMoveDistance(2);
  view.placement.resolve();
  view.shift.resolve();
  await tick();
  assert.deepEqual(view.events, []);
  await view.presentMove(view.result);
  // The held distance line is written once the result has settled.
  assert.deepEqual(view.events, ['reveal', 'arrows', 'sweep', 'slide:3', 'lines']);
});

test('coalesced result frames still start the public slide before showing the cards', async () => {
  const view = visualMove();
  view.queueMoveDistance(3);
  const result = view.presentMove(view.result);
  view.placement.resolve();
  view.shift.resolve();
  await result;
  assert.deepEqual(view.events, ['slide:3', 'reveal', 'arrows', 'sweep', 'lines']);
});

test('the Move settlement bonus notice finishes before the feat clip, the SC70 slide and the SC48 reveal', async () => {
  const bonus = Promise.withResolvers();
  const view = visualMove(bonus.promise, true);
  view.queueMoveDistance(3);
  const result = view.presentMove(view.result);
  view.placement.resolve();
  view.shift.resolve();
  await tick();
  assert.deepEqual(view.events, []);
  bonus.resolve();
  await result;
  assert.deepEqual(view.events, ['feat', 'slide:3', 'reveal', 'arrows', 'sweep', 'lines']);
});

test('an HP change after SC47 waits for the feat clip and the SC70 slide, and plays before the SC48 reveal', async () => {
  const bonus = Promise.withResolvers();
  const view = visualMove(bonus.promise, true, true);
  view.queueMoveDistance(3);
  const result = view.presentMove(view.result);
  view.placement.resolve();
  view.shift.resolve();
  bonus.resolve();
  await result;
  assert.deepEqual(view.events, ['feat', 'slide:3', 'stage:1.5', 'reveal', 'arrows', 'sweep', 'lines', 'stage:2']);
});
