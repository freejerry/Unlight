// Player.getInviteIDToPID as RegistView reads it: the codes the friend invite panel shows decode to the player id.
import assert from 'node:assert/strict';
import test from 'node:test';

import { decodeRegistrationInviteCode, encodeFriendInviteCode } from '../../source-login/friend-invite-code.js';

test('a friend invite code decodes back to the inviting player', () => {
  for (const id of [1, 2, 17, 123, 4567, 99999, 1234567]) {
    assert.deepEqual(decodeRegistrationInviteCode(encodeFriendInviteCode(id), 5), { playerId: id, alert: false, thrown: false });
  }
});

test('no code is -1, a broken code alerts and an unknown first letter throws', () => {
  assert.deepEqual(decodeRegistrationInviteCode('', 5), { playerId: -1, alert: false, thrown: false });
  // The player's own code is refused like a broken one.
  assert.deepEqual(decodeRegistrationInviteCode(encodeFriendInviteCode(5), 5), { playerId: -1, alert: true, thrown: false });
  const code = encodeFriendInviteCode(4567);
  assert.equal(decodeRegistrationInviteCode(code.slice(0, -1), 5).alert, true);
  assert.deepEqual(decodeRegistrationInviteCode('0ABC', 5), { playerId: null, alert: false, thrown: true });
});
