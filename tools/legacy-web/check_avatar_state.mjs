import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.matchMedia ??= () => ({ matches: true });
const { avatarStates } = await import('../../source-login/avatar-state.js');

test('no bonus shows no icon', () => {
  assert.deepEqual(avatarStates({ expPow: 100, gemsPow: 100, energyRecoveryInterval: 1800, questMax: 4, questFindPow: 100 }), []);
  assert.deepEqual(avatarStates({ expPow: null, gemsPow: null, energyRecoveryInterval: null, questMax: null, questFindPow: null }), []);
});

test('each bonus shows in the order of AvatarStateScene with the number of its caption', () => {
  assert.deepEqual(avatarStates({ expPow: 150, gemsPow: 120, energyRecoveryInterval: 1200, questMax: 6, questFindPow: 80 }), [
    { type: 0, pow: 50 }, { type: 1, pow: 20 }, { type: 2, pow: 10 }, { type: 3, pow: 2 }, { type: 4, pow: 20 },
  ]);
});

test('the shortened minutes are truncated as setPow(int) does', () => {
  assert.deepEqual(avatarStates({ energyRecoveryInterval: 1710 }), [{ type: 2, pow: 1 }]);
  assert.deepEqual(avatarStates({ energyRecoveryInterval: 1790 }), [{ type: 2, pow: 0 }]);
});
