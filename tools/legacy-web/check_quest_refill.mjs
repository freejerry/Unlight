import assert from 'node:assert/strict';
import test from 'node:test';
import { readQuestRefillReply } from '../../web-client/quest-data.js';
import { readReply } from '../../web-client/wire.js';

// SC44 sc_entrant_action_card_refill(list, dir, size): a comma list, the pack('N') orientation word, the foe's count.
function refill(ids, orientation, foe = 0) {
  const list = Buffer.from(ids.join(','));
  const body = Buffer.alloc(2 + 4 + list.length + 4 + 1);
  body.writeUInt16BE(44, 0);
  body.writeUInt32BE(list.length, 2);
  list.copy(body, 6);
  body.writeUInt32BE(orientation >>> 0, 6 + list.length);
  body.writeUInt8(foe, 10 + list.length);
  return readReply(body);
}

test('a refill under 32 cards rejects orientation bits past its last card', () => {
  assert.deepEqual(readQuestRefillReply(refill([4, 47], 0b01, 5)).cards, [{ id: 4, up: true }, { id: 47, up: false }]);
  assert.throws(() => readQuestRefillReply(refill([4, 47], 0b100)), /Invalid quest refill reply/);
});

test('a refill past 32 cards reads the orientation word again, as Flash int2BooleanArray does', () => {
  // Original Ruby `--duel-events '2:max=40;3:steal=1/99'` drew 33 cards in one SC44 on turn 3.
  const ids = Array.from({ length: 33 }, (_, index) => index + 1);
  const { cards } = readQuestRefillReply(refill(ids, 0x80000001));
  assert.equal(cards.length, 33);
  assert.equal(cards[0].up, true);
  assert.equal(cards[1].up, false);
  assert.equal(cards[31].up, true);
  assert.equal(cards[32].up, true); // `v >> 32` is `v >> 0` in ActionScript.
});
