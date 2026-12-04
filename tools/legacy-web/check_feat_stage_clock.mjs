// FeatScene's stage frame rate: a loaded cut-in movie plays one frame per stage frame, 24 fps for 2.5 s after a feat
// use arrives (FEAT_FPS_DOWN / FEAT_FPS_UP) and 24 × Unlight.SPEED otherwise.
import assert from 'node:assert/strict';
import test from 'node:test';

import { stageFrameMs, stageFrameTimes } from '../../source-login/quest-battle-feat.js';

test('the stage runs at 40.8 fps without a feat', () => {
  assert.equal(stageFrameMs(0, []), 1000 / 40.8);
});

test('a feat use drops the stage to 24 fps for 2.5 s', () => {
  assert.equal(stageFrameMs(100, [0]), 1000 / 24);
  assert.equal(stageFrameMs(2499, [0]), 1000 / 24);
  assert.equal(stageFrameMs(2500, [0]), 1000 / 40.8);
});

test('the first restore ends an overlapping drop, as each use sets its own timer', () => {
  assert.equal(stageFrameMs(2600, [0, 1000]), 1000 / 40.8);
  assert.equal(stageFrameMs(3600, [0, 1000]), 1000 / 40.8);
  assert.equal(stageFrameMs(1200, [0, 1000]), 1000 / 24);
});

test('a cut-in that starts late in the drop speeds up after the restore', () => {
  const whole = stageFrameTimes(0, 57, [0]);
  assert.ok(Math.abs(whole.at(-1) - 56 * 1000 / 24) < 1e-6);
  const late = stageFrameTimes(1000, 57, [0]);
  const slow = late.filter(time => time < 2500).length;
  assert.ok(Math.abs(late[slow] - late[slow - 1] - 1000 / 24) < 1e-6);
  assert.ok(Math.abs(late.at(-1) - late.at(-2) - 1000 / 40.8) < 1e-6);
  assert.ok(late.at(-1) - 1000 < whole.at(-1));
});
