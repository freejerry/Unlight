#!/usr/bin/env node
// Unit checks for source-login/stage-clock.js: view rates, feat drops and the animations that follow them.
import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window ??= globalThis;
const clock = await import('../../source-login/stage-clock.js');
const { BASE_FPS, BATTLE_FPS, followStageRate, noteFeatFpsDrop, resetStageClock, setStageRate, stageFpsAt,
  stageFramesBetween, stageMsBetween, waitStageFrames } = clock;
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} ≠ ${expected}`);

test('the stage starts at 24 fps and a view sets 24 × SPEED from its time on', () => {
  resetStageClock();
  assert.equal(stageFpsAt(0), BASE_FPS);
  setStageRate(BATTLE_FPS, 1000);
  assert.equal(stageFpsAt(999), BASE_FPS);
  assert.equal(stageFpsAt(1000), BATTLE_FPS);
  close(stageFramesBetween(0, 2000), 24 + 40.8);
  setStageRate(BASE_FPS, 3000);
  close(stageFramesBetween(500, 3500), 12 + 81.6 + 12);
});

test('a feat use drops a battle to 24 fps for 2.5 s', () => {
  resetStageClock();
  setStageRate(BATTLE_FPS, -1e9);
  noteFeatFpsDrop(10000);
  assert.equal(stageFpsAt(10000), BASE_FPS);
  assert.equal(stageFpsAt(12499), BASE_FPS);
  assert.equal(stageFpsAt(12500), BATTLE_FPS);
  close(stageFramesBetween(9000, 13500), 40.8 + 60 + 40.8);
  // A movie made for 40.8 fps sees the drop as time running at 24 / 40.8.
  close(stageMsBetween(10000, 12500), 2500 * 24 / 40.8);
  // Overlapping uses: the first restore ends the drop, as each use sets its own timer.
  noteFeatFpsDrop(11000);
  assert.equal(stageFpsAt(12600), BATTLE_FPS);
  assert.equal(stageFpsAt(13499), BATTLE_FPS);
});

test('a following animation runs at the stage rate over its nominal rate', async () => {
  resetStageClock();
  setStageRate(BATTLE_FPS);
  const listeners = {};
  const animation = { playState: 'running', playbackRate: 1,
    updatePlaybackRate(rate) { this.playbackRate = rate; }, addEventListener(name, listener) { listeners[name] = listener; } };
  followStageRate(animation, BATTLE_FPS);
  assert.equal(animation.playbackRate, 1);
  noteFeatFpsDrop(performance.now());
  close(animation.playbackRate, 24 / 40.8);
  const nominal24 = { ...animation, playbackRate: 1 };
  followStageRate(nominal24, BASE_FPS);
  close(nominal24.playbackRate, 1);
  resetStageClock();
});

test('waiting for stage frames counts at the current rate', async () => {
  resetStageClock();
  setStageRate(BATTLE_FPS);
  const start = performance.now();
  await waitStageFrames(8);
  const elapsed = performance.now() - start;
  assert.ok(elapsed >= 8 * 1000 / 40.8 - 2 && elapsed < 8 * 1000 / 24, elapsed);
  resetStageClock();
});
