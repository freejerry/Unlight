import assert from 'node:assert/strict';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { createRankingData, readRank, readRankingList, RANK_TYPE_TV } from '../../web-client/lobby-ranking.js';
import { readFields } from '../../web-client/wire.js';

function data(overrides = {}) {
  const calls = [];
  let clock = 0;
  const model = createRankingData({
    kind: 1,
    requestList: (offset, count) => { calls.push(['list', offset, count]); return true; },
    requestMine: () => { calls.push(['mine']); return true; },
    now: () => clock,
    ...overrides,
  });
  return { model, calls, tick: (ms) => { clock += ms; } };
}

test('a page is requested once and again after fifteen minutes', () => {
  const { model, calls, tick } = data();
  assert.deepEqual(model.getRanking(0, 10).names, Array(10).fill('------'));
  model.getRanking(0, 10);
  model.getRanking(10, 10);
  assert.deepEqual(calls, [['list', 0, 10], ['list', 10, 10]]);
  tick(15 * 60 * 1000 + 1);
  model.getRanking(0, 10);
  assert.deepEqual(calls.slice(2), [['list', 0, 10], ['mine'], ['mine']]);
});

test('a request that could not be sent leaves the page unloaded', () => {
  let ready = false;
  const calls = [];
  const { model } = data({ requestList: (offset) => { calls.push(offset); return ready; } });
  model.getRanking(0, 10);
  ready = true;
  model.getRanking(0, 10);
  model.getRanking(0, 10);
  assert.deepEqual(calls, [0, 0]);
});

test('rows land at their rank, blocked names are masked and _rename is dropped', () => {
  const { model } = data({ blockedNames: () => new Set(['bad']) });
  model.updateData(2, [['amy_rename', '3', '1520'], ['bad', '1', '1510'], ['', '0', '0']]);
  const page = model.getRanking(0, 10);
  assert.deepEqual(page.names.slice(2, 5), ['amy', '******', '------']);
  assert.deepEqual(page.arrows.slice(2, 4), [3, 1]);
  assert.deepEqual(page.points.slice(2, 4), [1520, 1510]);
});

test('my rank is asked for once; a new rank inside the hundred reloads the pages', () => {
  const { model, calls } = data();
  assert.equal(model.myRank, 0);
  assert.equal(model.myRank, 0);
  assert.deepEqual(calls, [['mine']]);
  model.getRanking(0, 10);
  model.updateMyRank(7, 1533);
  assert.equal(model.myRank, 7);
  assert.equal(model.myPoint, 1533);
  model.getRanking(0, 10);
  assert.deepEqual(calls, [['mine'], ['list', 0, 10], ['list', 0, 10]]);
});

test('the character vote list never shows my rank', () => {
  const { model } = data({ kind: RANK_TYPE_TV });
  model.updateMyRank(3, 20);
  assert.equal(model.myRank, 0);
  assert.equal(model.myPoint, 0);
});

test('a half list leaves the names past sixty empty', () => {
  const { model } = data({ half: true });
  assert.equal(model.getRanking(50, 10).names[9], '------');
  assert.equal(model.getRanking(60, 10).names[0], null);
});

test('sc_update_rank and a zlib ranking list decode', async () => {
  const rank = readRank(readFields(Uint8Array.from([1, 0, 0, 0, 9, 0, 0, 5, 220])));
  assert.deepEqual(rank, { kind: 1, rank: 9, point: 1500 });
  const text = new TextEncoder().encode('甲,3,12,乙,1,9');
  const body = new Uint8Array(1 + 4 + text.length);
  body[0] = 10;
  new DataView(body.buffer).setUint32(1, text.length);
  body.set(text, 5);
  const list = await readRankingList(readFields(new Uint8Array(deflateSync(body))));
  assert.deepEqual(list, { start: 10, rows: [['甲', '3', '12'], ['乙', '1', '9']] });
});
