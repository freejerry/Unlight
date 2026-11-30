import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { observeMatchDuelPlay } from '../../web-client/match-duel-play.js';
import { encodeCommand, readReply } from '../../web-client/wire.js';

// Exact original Flash/Ruby Game bodies archived in
// flash-parity/multiplayer-source/original-room-join/proof.json, actors.*.wire.
const originalDraw = Object.freeze({
  host: ['000d01', '000e0000000c35312c31392c34392c352c390000001f05', '000f0000000236320000000101', '0010'],
  guest: ['000d01', '000e0000000e34372c31342c31322c32312c34340000001f05', '000f000000033236320000000101', '0010'],
});
// Stock Flash/Ruby two-account first Move. Only authenticated Game play bodies
// are copied from the capture, in each peer's receive/send order.
const originalMove = Object.freeze({
  host: Object.freeze([
    'CS 0007',
    'SC 000d01',
    'SC 000e0000000c352c31352c342c33362c35330000001f05',
    'SC 000f000000033236310000000101',
    'SC 0010',
    'CS 0008ff',
    'SC 001e01ff',
    'CS 0009000000050001',
    'SC 00340100000001350000000000000000',
    'SC 001f010000000005',
    'CS 000a0000000500',
    'SC 0020010000000005',
    'CS 0009000000050501',
    'SC 001f010500000005',
    'SC 001f000000000000',
    'SC 0020000000000000',
    'SC 001f000500000000',
    'CS 000b00000000',
    'SC 002501',
    'SC 002500',
    'SC 0011',
    'SC 002802',
    'SC 0012010200000001350000000474727565000000023230000000047472756500000000',
  ]),
  guest: Object.freeze([
    'CS 0007',
    'SC 000d01',
    'SC 000e0000000c32302c322c32312c34382c390000001f05',
    'SC 000f0000000236310000000101',
    'SC 0010',
    'SC 001f000000000000',
    'SC 0020000000000000',
    'SC 001f000500000000',
    'CS 0008ff',
    'SC 001e01ff',
    'CS 0009000000140001',
    'SC 0034010000000232300000000000000000',
    'SC 001f010000000014',
    'CS 000a0000001400',
    'SC 0020010000000014',
    'CS 0009000000140501',
    'SC 001f010500000014',
    'SC 002500',
    'CS 000b00000000',
    'SC 002501',
    'SC 0011',
    'SC 002802',
    'SC 0012000200000002323000000004747275650000000135000000047472756500000000',
  ]),
});
// Authenticated bodies from the original two-client first-combat capture.
// Host attacks with #37 and guest defends with #46. This roll dealt no damage.
const originalCombat = Object.freeze({
  host: Object.freeze([
    'CS 0007',
    'SC 000d01',
    'SC 000e0000000d34322c34382c322c33372c32330000001f05',
    'SC 000f0000000236310000000101',
    'SC 0010',
    'CS 0008ff',
    'SC 001e01ff',
    'CS 000b00000000',
    'SC 002501',
    'SC 002500',
    'SC 0011',
    'SC 002802',
    'SC 001201020000000000000000000000000000000000000000',
    'SC 003401000000000000000000000000',
    'SC 003400000000000000000000000005',
    'SC 003401000000000000000000000000',
    'SC 001501',
    'CS 000d000000250301',
    'SC 0034010000000233370000000100000006',
    'SC 0023010000000025',
    'CS 000e0000002500',
    'SC 003401000000000000000000000000',
    'SC 0024010000000025',
    'CS 000d000000250501',
    'SC 0034010000000233370000000100000006',
    'SC 0023010000000025',
    'CS 001200000000',
    'SC 002601',
    'SC 003400000000000000000000000005',
    'SC 0034010000000233370000000100000006',
    'SC 0016000000023337000000047472756500000000000000000000',
    'SC 003400000000000000000000000005',
    'SC 0034010000000233370000000100000006',
    'SC 001700',
    'SC 0023000000000000',
    'SC 0024000000000000',
    'SC 0023000000000000',
    'SC 002700',
    'SC 0034000000000234360000000000000005',
    'SC 0034010000000233370000000100000006',
    'SC 0018000000023337000000047472756500000002343600000004747275650000',
    'SC 0019000000023337000000047472756500000002343600000004747275650000',
    'SC 001a010000000b322c342c322c312c312c3000000009342c352c332c352c34',
    'SC 003401000000000000000000000005',
    'SC 003400000000000000000000000000',
    'SC 003401000000000000000100000005',
    'SC 001500',
  ]),
  guest: Object.freeze([
    'CS 0007',
    'SC 000d01',
    'SC 000e0000000d34362c31392c35362c33342c380000001f05',
    'SC 000f0000000236330000000101',
    'SC 0010',
    'SC 002500',
    'CS 0008ff',
    'SC 001e01ff',
    'CS 000b00000000',
    'SC 002501',
    'SC 0011',
    'SC 002802',
    'SC 001200020000000000000000000000000000000000000000',
    'SC 003401000000000000000000000005',
    'SC 003400000000000000000000000000',
    'SC 003401000000000000000000000005',
    'SC 001500',
    'SC 0023000000000000',
    'SC 0024000000000000',
    'SC 0023000000000000',
    'SC 002600',
    'SC 0034000000000233370000000100000006',
    'SC 003401000000000000000000000005',
    'SC 0016000000000000000000000002333700000004747275650000',
    'SC 0034000000000233370000000100000006',
    'SC 003401000000000000000000000005',
    'SC 001701',
    'CS 000f0000002e0001',
    'SC 002301000000002e',
    'CS 00100000002e00',
    'SC 002401000000002e',
    'CS 000f0000002e0001',
    'SC 002301000000002e',
    'CS 001300000000',
    'SC 002701',
    'SC 0034000000000233370000000100000006',
    'SC 0034010000000234360000000000000005',
    'SC 0018000000023436000000047472756500000002333700000004747275650000',
    'SC 0019000000023436000000047472756500000002333700000004747275650000',
    'SC 001a000000000b322c342c322c312c312c3000000009342c352c332c352c34',
    'SC 003401000000000000000000000000',
    'SC 003400000000000000000000000005',
    'SC 003401000000000000000000000000',
    'SC 001501',
  ]),
});
// Original two-client Game traffic through both turn-one exchanges, draw, and
// the first turn-two direction. Each trace has one ready and no turn-two Done.
const originalTurnTwo = Object.freeze({
  host: Object.freeze([
    'CS 0007',
    'SC 000d01',
    'SC 000e0000000e31382c33362c33382c35322c32350000001f05',
    'SC 000f000000033235390000000101',
    'SC 0010',
    'CS 000800',
    'SC 001e0100',
    'CS 0009000000120001',
    'SC 0034010000000231380000000000000000',
    'SC 001f010000000012',
    'SC 001f000000000000',
    'CS 000b00000000',
    'SC 002501',
    'SC 002500',
    'SC 0011',
    'SC 002f0100',
    'SC 002802',
    'SC 002f0000',
    'SC 001200020000000231380000000474727565000000023430000000047472756500000000',
    'SC 003401000000000000000000000005',
    'SC 003400000000000000000000000000',
    'SC 003401000000000000000000000005',
    'SC 001500',
    'SC 002600',
    'SC 003400000000000000000000000000',
    'SC 003401000000000000000000000005',
    'SC 0016000000000000000000000000000000000000',
    'SC 003400000000000000000000000000',
    'SC 003401000000000000000000000005',
    'SC 001701',
    'CS 000f000000240001',
    'SC 0023010000000024',
    'CS 001300000000',
    'SC 002701',
    'SC 003400000000000000000000000000',
    'SC 0034010000000233360000000000000005',
    'SC 0018000000023336000000047472756500000000000000000000',
    'SC 0019000000023336000000047472756500000000000000000000',
    'SC 001a000000000000000009322c322c302c342c35',
    'SC 003401000000000000000000000000',
    'SC 003400000000000000000000000005',
    'SC 003401000000000000000000000000',
    'SC 001501',
    'CS 001200000000',
    'SC 002601',
    'SC 003400000000000000000000000005',
    'SC 003401000000000000000000000000',
    'SC 0016000000000000000000000000000000000000',
    'SC 003400000000000000000000000005',
    'SC 003401000000000000000000000000',
    'SC 001700',
    'SC 0023000000000000',
    'SC 002700',
    'SC 0034000000000233350000000000000005',
    'SC 003401000000000000000000000000',
    'SC 0018000000000000000000000002333500000004747275650000',
    'SC 0019000000000000000000000002333500000004747275650000',
    'SC 001a010000000000000009312c302c302c322c30',
    'SC 001e0102',
    'SC 000d02',
    'SC 000e0000000234350000000101',
    'SC 000f0000000236310000000101',
    'SC 0010',
    'CS 0008ff',
    'SC 001e01ff',
  ]),
  guest: Object.freeze([
    'CS 0007',
    'SC 000d01',
    'SC 000e0000000d34302c33352c352c35332c31300000001f05',
    'SC 000f0000000236340000000101',
    'SC 0010',
    'SC 001f000000000000',
    'CS 000800',
    'SC 001e0100',
    'CS 0009000000280001',
    'SC 0034010000000234300000000000000000',
    'SC 001f010000000028',
    'SC 002500',
    'CS 000b00000000',
    'SC 002501',
    'SC 0011',
    'SC 002f0000',
    'SC 002f0100',
    'SC 002802',
    'SC 001201020000000234300000000474727565000000023138000000047472756500000000',
    'SC 003400000000000000000000000005',
    'SC 003401000000000000000000000000',
    'SC 001501',
    'CS 001200000000',
    'SC 002601',
    'SC 003400000000000000000000000005',
    'SC 003401000000000000000000000000',
    'SC 0016000000000000000000000000000000000000',
    'SC 003400000000000000000000000005',
    'SC 003401000000000000000000000000',
    'SC 001700',
    'SC 0023000000000000',
    'SC 002700',
    'SC 0034000000000233360000000000000005',
    'SC 003401000000000000000000000000',
    'SC 0018000000000000000000000002333600000004747275650000',
    'SC 0019000000000000000000000002333600000004747275650000',
    'SC 001a010000000000000009322c322c302c342c35',
    'SC 003401000000000000000000000005',
    'SC 003400000000000000000000000000',
    'SC 003401000000000000000000000005',
    'SC 001500',
    'SC 002600',
    'SC 003400000000000000000000000000',
    'SC 003401000000000000000000000005',
    'SC 0016000000000000000000000000000000000000',
    'SC 003400000000000000000000000000',
    'SC 003401000000000000000000000005',
    'SC 001701',
    'CS 000f000000230001',
    'SC 0023010000000023',
    'CS 001300000000',
    'SC 002701',
    'SC 003400000000000000000000000000',
    'SC 0034010000000233350000000000000005',
    'SC 0018000000023335000000047472756500000000000000000000',
    'SC 0019000000023335000000047472756500000000000000000000',
    'SC 001a000000000000000009312c302c302c322c30',
    'SC 001e0102',
    'SC 000d02',
    'SC 000e0000000233390000000101',
    'SC 000f0000000236330000000101',
    'SC 0010',
    'CS 0008ff',
    'SC 001e01ff',
  ]),
});
const opening = Object.freeze({ roomId: 'a1b2c3d4e50', rule: 0, multi: false, distance: 2,
  deckSize: 50, playerEventDeckSize: 5, opponentEventDeckSize: 5, playerCardIds: [21], opponentCardIds: [21] });

// Original Ruby 015d92e two-account 3vs3 Game capture (tools/legacy-web/capture_match_3v3.py).
// The host [21,1,31] chooses the change direction and swaps to Evarist #1; the guest [21,3,41] stays.
// Each peer only sees its foe's reserve after the change phase discloses that seat.
const original3v3Change = Object.freeze({
  host: Object.freeze([
    'CS 0007',
    'SC 004e00000019',
    'SC 003e0100000032302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c00000034302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c30',
    'SC 000d01',
    'SC 000e0000000d392c34372c31382c34392c35350000001f05',
    'SC 000f000000033236310000000101',
    'SC 0010',
    'CS 000803',
    'SC 001e0103',
    'CS 000b00000000',
    'SC 002501',
    'SC 002500',
    'SC 0011',
    'SC 002802',
    'SC 000600000008343ae79bb8e6898b',
    'SC 001200020000000000000000000000000000000000000000',
    'SC 000600000003353a32',
    'SC 00130001',
    'CS 001401',
    'SC 002a01010000000100000010302c302c302c302c302c302c302c302c',
    'SC 002a00000000001500000010302c302c302c302c302c302c302c302c',
    'SC 000600000002363a',
    'SC 0014',
    'SC 003401000000000000000000000005',
    'SC 003400000000000000000000000000',
    'SC 003401000000000000000000000005',
    'SC 001500',
  ]),
  guest: Object.freeze([
    'CS 0007',
    'SC 004e00000019',
    'SC 003e0100000032302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c00000034302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c30',
    'SC 000d01',
    'SC 000e0000000c31352c332c32372c34322c380000001f05',
    'SC 000f0000000237340000000101',
    'SC 0010',
    'SC 002500',
    'CS 000b00000000',
    'SC 002501',
    'SC 0011',
    'SC 002802',
    'SC 00060000000b343ae38182e381aae3819f',
    'SC 001201020000000000000000000000000000000000000000',
    'SC 000600000003353a32',
    'SC 00130100',
    'SC 002a00010000000100000010302c302c302c302c302c302c302c302c',
    'SC 000600000002363a',
    'SC 0014',
    'SC 003401000000000000000000000000',
    'SC 003400000000000000000000000005',
    'SC 003401000000000000000000000000',
    'SC 001501',
  ]),
});
// Original Ruby 015d92e two-account 3vs3 capture through a knockout. Both step forward; the guest
// [421,3,41] attacks with every action card and defeats the host's Bridget #423 in the first exchange.
// The host replaces it with Evarist #1 in the defeated-change phase, and turn two starts.
const original3v3Defeat = Object.freeze({
  host: Object.freeze([
    'CS 0007',
    'SC 004e000002e1',
    'SC 004e000002e3',
    'SC 004e000002e6',
    'SC 003e0100000032302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c00000034302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c30',
    'SC 000d01',
    'SC 000e0000000e31352c34312c32382c35342c35310000001f05',
    'SC 000f000000033435370000000101',
    'SC 0010',
    'CS 0008ff',
    'SC 001e01ff',
    'CS 000b00000000',
    'SC 002501',
    'SC 002500',
    'SC 0011',
    'SC 002802',
    'SC 000600000008343ae79bb8e6898b',
    'SC 001200020000000000000000000000000000000000000000',
    'SC 000600000003353a32',
    'SC 003401000000000000000000000004',
    'SC 003400000000000000000000000000',
    'SC 003401000000000000000000000004',
    'SC 001500',
    'SC 0023000000000000',
    'SC 0023000000000000',
    'SC 0023000000000000',
    'SC 0023000000000000',
    'SC 0023000000000000',
    'SC 002600',
    'SC 0034000000000e31332c34352c32372c34372c3430000000140000000f',
    'SC 003401000000000000000000000004',
    'SC 001600000000000000000000000e31332c34352c32372c34372c343000000018747275652c747275652c747275652c747275652c747275650000',
    'SC 0034000000000e31332c34352c32372c34372c3430000000140000000f',
    'SC 003401000000000000000000000004',
    'SC 001701',
    'CS 001300000000',
    'SC 002701',
    'SC 0034000000000e31332c34352c32372c34372c3430000000140000000f',
    'SC 003401000000000000000000000004',
    'SC 001800000000000000000000000e31332c34352c32372c34372c343000000018747275652c747275652c747275652c747275652c747275650000',
    'SC 000600000004373a3135',
    'SC 001900000000000000000000000e31332c34352c32372c34372c343000000018747275652c747275652c747275652c747275652c747275650000',
    'SC 001a000000001d322c302c322c312c302c322c332c352c352c352c352c332c352c332c3400000007302c332c332c35',
    'SC 003f0106',
    'SC 002b010000000500',
    'SC 001b00010000000000000000',
    'CS 001401',
    'SC 002a01010000000100000010302c302c302c302c302c302c302c302c',
    'SC 002a0000000001a500000010302c302c302c302c302c302c302c302c',
    'SC 000600000002363a',
    'SC 001c',
    'SC 0046',
    'SC 0046',
    'SC 001e0102',
    'SC 004e00000001',
    'SC 000d02',
    'SC 000e000000000000000004',
    'SC 000f0000000236340000000101',
    'SC 0010',
  ]),
  guest: Object.freeze([
    'CS 0007',
    'SC 004e000002e0',
    'SC 003e0100000032302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c00000034302c302c302c302c302c302c302c302c2c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c302c30',
    'SC 000d01',
    'SC 000e0000000e31332c34352c32372c34372c34300000001f05',
    'SC 000f0000000238300000000101',
    'SC 0010',
    'SC 002500',
    'CS 0008ff',
    'SC 001e01ff',
    'CS 000b00000000',
    'SC 002501',
    'SC 0011',
    'SC 002802',
    'SC 00060000000b343ae38182e381aae3819f',
    'SC 001201020000000000000000000000000000000000000000',
    'SC 000600000003353a32',
    'SC 003401000000000000000000000000',
    'SC 003400000000000000000000000004',
    'SC 003401000000000000000000000000',
    'SC 001501',
    'CS 000d0000000d0001',
    'SC 002301000000000d',
    'CS 000d0000002d0001',
    'SC 002301000000002d',
    'CS 000d0000001b0001',
    'SC 0034010000000831332c34352c3237000000040000000c',
    'SC 002301000000001b',
    'CS 000d0000002f0001',
    'SC 002301000000002f',
    'CS 000d000000280001',
    'SC 0034010000000e31332c34352c32372c34372c3430000000140000000f',
    'SC 0023010000000028',
    'CS 001200000000',
    'SC 002601',
    'SC 003400000000000000000000000004',
    'SC 0034010000000e31332c34352c32372c34372c3430000000140000000f',
    'SC 00160000000e31332c34352c32372c34372c343000000018747275652c747275652c747275652c747275652c7472756500000000000000000000',
    'SC 003400000000000000000000000004',
    'SC 0034010000000e31332c34352c32372c34372c3430000000140000000f',
    'SC 001700',
    'SC 002700',
    'SC 003400000000000000000000000004',
    'SC 0034010000000e31332c34352c32372c34372c3430000000140000000f',
    'SC 00180000000e31332c34352c32372c34372c343000000018747275652c747275652c747275652c747275652c7472756500000000000000000000',
    'SC 000600000004373a3135',
    'SC 00190000000e31332c34352c32372c34372c343000000018747275652c747275652c747275652c747275652c7472756500000000000000000000',
    'SC 001a010000001d322c302c322c312c302c322c332c352c352c352c352c332c352c332c3400000007302c332c332c35',
    'SC 002b000000000500',
    'SC 00430101',
    'SC 00430202',
    'SC 001b01000000000000000000',
    'SC 002a00010000000100000010302c302c302c302c302c302c302c302c',
    'SC 000600000002363a',
    'SC 001c',
    'SC 0046',
    'SC 0046',
    'SC 001e0102',
    'SC 004e000002e0',
    'SC 000d02',
    'SC 000e0000000a31392c35322c362c31320000000f00',
    'SC 000f0000000237340000000101',
    'SC 0010',
  ]),
});
const opening3v3 = Object.freeze({ roomId: 'a1b2c3d4e50', rule: 1, multi: true, distance: 2,
  deckSize: 57, playerEventDeckSize: 18, opponentEventDeckSize: 18 });

function int(value, width = 4) {
  const buffer = Buffer.alloc(width);
  buffer.writeIntBE(value, 0, width);
  return buffer;
}

function string(value) {
  const bytes = Buffer.from(value);
  return Buffer.concat([int(bytes.length), bytes]);
}

function packet(command, ...fields) {
  return Buffer.concat([int(command, 2), ...fields]).toString('hex');
}

// Movement bodies here follow GameCommand.as and DuelController. The archived
// two-account original run ends at SC16, before actual card or Done commands.
function moveResult({ local = '', localFace = '', foe = '', foeFace = '', playerInitiative = true, distance = 2 } = {}) {
  return packet(18, Buffer.from([Number(playerInitiative), distance]), string(local), string(localFace),
    string(foe), string(foeFace), Buffer.from([0, 0, 0, 0]));
}

function combatCards(command, player, opponent) {
  const fields = [player, opponent].flatMap(cards => [string(cards.map(card => card.id).join(',')),
    string(cards.map(card => card.up).join(','))]);
  return packet(command, ...fields, Buffer.from([0, 0]));
}

function points(player, ids, mask, value) {
  return packet(52, int(Number(player), 1), string(ids), int(mask), int(value));
}

function gamePeer(t, { verifiedOpening = opening, beforeSend = () => {}, assertOpen = () => {}, now = () => 750,
  onFinish } = {}) {
  const observers = new Set();
  let close;
  const lifetime = new AbortController();
  const writes = [];
  const closed = new Promise(resolve => { close = resolve; });
  const socket = {
    closed,
    assertOpen,
    observe(commands, receive) {
      const observer = { commands, receive };
      observers.add(observer);
      return () => observers.delete(observer);
    },
    send(command, fields) {
      const body = Buffer.from(encodeCommand(command, fields).slice(2, -1)).toString('hex');
      writes.push(body);
      beforeSend(body);
    },
  };
  const duel = observeMatchDuelPlay(socket, verifiedOpening, { now, onFinish, signal: lifetime.signal });
  t.after(() => lifetime.abort());
  return { duel, socket, writes, close, closed, receive(...bodies) {
    for (const hex of bodies) {
      const body = Buffer.from(hex, 'hex');
      const command = body.readUInt16BE();
      for (const observer of [...observers]) {
        if (observers.has(observer) && observer.commands.includes(command)) observer.receive(readReply(body));
      }
    }
  } };
}

test('per-peer ready emits only CS7 and authentic first draw keeps the other hand anonymous', async t => {
  const host = gamePeer(t);
  const guest = gamePeer(t);
  const snapshots = [];
  host.duel.subscribe(value => snapshots.push(value));
  const readyHost = host.duel.ready({ encounterKey: opening.roomId });
  await assert.rejects(host.duel.ready(), { kind: 'match-duel-play-unavailable' });
  await assert.rejects(host.duel.chooseMove(0), { kind: 'match-duel-play-unavailable' });
  assert.deepEqual(host.writes, ['0007']);
  assert.equal(host.duel.snapshot.phase, 'preparing');
  assert.deepEqual(host.duel.snapshot.hand, []);
  assert.equal(guest.duel.snapshot.phase, 'opening');
  assert.deepEqual(guest.writes, []);
  const readyGuest = guest.duel.ready();
  assert.deepEqual(guest.writes, ['0007']);
  host.receive(...originalDraw.host);
  guest.receive(...originalDraw.guest);
  const [a, b] = await Promise.all([readyHost, readyGuest]);
  assert.deepEqual(a.hand.map(row => row.id), [51, 19, 49, 5, 9, 62]);
  assert.deepEqual(b.hand.map(row => row.id), [47, 14, 12, 21, 44, 262]);
  assert.deepEqual(a.hand.at(-1), { id: 62, event: true, up: true, playable: false });
  assert.deepEqual(a.ready.action, { command: 14, cards: a.hand.slice(0, 5).map(({ id, up }) => ({ id, up })), opponentDrawCount: 5 });
  assert.equal(a.moveStartedAt, 750);
  assert.deepEqual([a.deckSize, a.playerEventDeckSize, a.opponentEventDeckSize, a.opponentHandCount, a.opponentMoveCount], [40, 4, 4, 6, 0]);
  assert.deepEqual([b.deckSize, b.playerEventDeckSize, b.opponentEventDeckSize, b.opponentHandCount], [40, 4, 4, 6]);
  assert.equal(a.result, null);
  assert.deepEqual(snapshots.filter(s => s.phase === 'preparing' && s.draw).map(s => s.draw.steps.map(step => step.command)), [[], [14], [14, 15]]);
  assert.ok(Object.isFrozen(a) && Object.isFrozen(a.hand[0]) && Object.isFrozen(a.draw.steps));
});

test('replays the original live Move on both peers with exact writes and mirrored reveals', async t => {
  for (const [role, trace] of Object.entries(originalMove)) {
    const { duel, writes, receive } = gamePeer(t);
    const requests = {
      7: () => duel.ready(),
      8: body => duel.chooseMove(body.readInt8(2)),
      9: body => duel.addMoveCard(body.readInt32BE(2)),
      10: body => duel.removeMoveCard(body.readInt32BE(2)),
      11: () => duel.commitMove(),
    };
    const actions = [];
    for (const line of trace) {
      const [direction, hex] = line.split(' ');
      const body = Buffer.from(hex, 'hex');
      const code = body.readUInt16BE();
      if (direction === 'CS') {
        const action = requests[code](body);
        actions.push(action);
        void action.catch(() => {});
        assert.equal(writes.at(-1), hex);
      } else {
        receive(hex);
        assert.notEqual(duel.snapshot.phase, 'uncertain');
        if (code !== 18) assert.equal(duel.snapshot.result, null);
        if (code === 40) assert.equal(duel.snapshot.publicMoveDistance, 2);
      }
    }
    await Promise.all(actions);
    const host = role === 'host';
    const { hand, moveSubmitted, opponentMoveSubmitted, opponentHandCount, result } = duel.snapshot;
    assert.deepEqual(hand.map(row => row.id), host ? [15, 4, 36, 53, 261] : [2, 21, 48, 9, 61]);
    assert.equal(opponentHandCount, 5);
    assert.ok(moveSubmitted && opponentMoveSubmitted);
    assert.equal(result.playerInitiative, host);
    assert.equal(result.distance, 2);
    assert.deepEqual(result.playerCards, [{ id: host ? 5 : 20, up: true }]);
    assert.deepEqual(result.opponentCards, [{ id: host ? 20 : 5, up: true }]);
  }
});

test('exact move command and acknowledgements reveal foe IDs only after SC17 and SC18', async t => {
  const { duel, writes, receive } = gamePeer(t);
  const ready = duel.ready();
  receive(...originalDraw.host);
  await ready;

  const move = duel.chooseMove(-1, { moveTurn: 1, encounterKey: opening.roomId });
  assert.equal(duel.snapshot.direction, null);
  receive('001e01ff');
  assert.equal((await move).direction, -1);

  const add = duel.addMoveCard(19, { up: false });
  assert.equal(writes.at(-1), '0009000000130100');
  assert.equal(duel.snapshot.hand.length, 6);
  receive(packet(52, int(0, 1), string('14'), int(1), int(3)));
  assert.equal(duel.snapshot.movePoints, null);
  receive('001f000100000000');
  assert.equal(duel.snapshot.opponentMoveCount, 1);
  assert.equal(duel.snapshot.opponentHandCount, 5);
  assert.equal(duel.snapshot.result, null);
  receive('001f010100000013');
  assert.deepEqual((await add).moveTable, [{ id: 19, up: false, event: false, playable: true }]);
  receive(packet(52, int(1, 1), string('19'), int(1), int(2)));
  assert.equal(duel.snapshot.movePoints, 2);
  const remove = duel.removeMoveCard(19);
  assert.equal(writes.at(-1), '000a0000001300');
  receive('0020010000000013', '0020000000000000');
  assert.equal((await remove).hand.at(-1).id, 19);
  assert.equal(duel.snapshot.opponentHandCount, 6);
  assert.equal(duel.snapshot.opponentMoveCount, 0);

  const addAgain = duel.addMoveCard(19);
  assert.equal(writes.at(-1), '0009000000130500');
  receive('001f010500000013', '001f000100000000');
  await addAgain;
  const done = duel.commitMove();
  assert.equal(writes.at(-1), '000b00000000');
  receive('002501');
  assert.equal(duel.snapshot.moveSubmitted, true);
  assert.equal(duel.snapshot.opponentMoveSubmitted, false);
  assert.equal(duel.snapshot.result, null);
  await assert.rejects(duel.commitMove(), { kind: 'match-duel-play-unavailable' });
  receive('002500', '0011');
  assert.equal(duel.snapshot.opponentMoveSubmitted, true);
  assert.equal(duel.snapshot.phase, 'settling');
  assert.equal(duel.snapshot.result, null);
  receive('002f0000', '002f0100', '002903', '002800');
  assert.equal(duel.snapshot.publicMoveDistance, null);
  assert.deepEqual(duel.snapshot.moveHeals, []);
  receive('002801');
  assert.equal(duel.snapshot.publicMoveDistance, 1);
  assert.equal(duel.snapshot.result, null);
  receive(moveResult({ local: '19', localFace: 'false', foe: '14', foeFace: 'true', distance: 1 }));
  const result = await done;
  assert.deepEqual(result.result.opponentCards, [{ id: 14, up: true }]);
  assert.deepEqual(result.result.playerCards, [{ id: 19, up: false }]);
  assert.equal(result.phase, 'moved');
  assert.equal(result.result.distance, 1);
  assert.equal(result.opponentHandCount, 5);
  assert.equal(result.opponentMoveCount, null);
  assert.deepEqual(writes, ['0007', '0008ff', '0009000000130100', '000a0000001300', '0009000000130500', '000b00000000']);
});

test('hand and table rotate only on exact source SC33 and never disclose the opponent face', async t => {
  const { duel, writes, receive } = gamePeer(t);
  const ready = duel.ready();
  receive(...originalDraw.host);
  await ready;

  const inHand = duel.rotateMoveCard(19, { moveTurn: 1 });
  assert.deepEqual(writes, ['0007', '001100000013000100']);
  assert.equal(duel.snapshot.hand[1].up, true);
  receive('00210000010000000000');
  assert.equal(duel.snapshot.hand[1].up, true);
  assert.equal(duel.snapshot.result, null);
  receive('00210100010000001300');
  assert.equal((await inHand).hand[1].up, false);

  const add = duel.addMoveCard(19);
  receive('001f010100000013');
  assert.equal((await add).moveTable[0].up, false);
  const onTable = duel.rotateMoveCard(19);
  assert.equal(writes.at(-1), '001100000013010001');
  receive('00210101000000001301');
  assert.equal((await onTable).moveTable[0].up, true);
  await assert.rejects(duel.rotateMoveCard(62), { kind: 'match-duel-card-unavailable' });
  const mismatch = duel.rotateMoveCard(19);
  receive('00210101000000001301');
  await assert.rejects(mismatch, { kind: 'match-duel-play-uncertain' });
  assert.equal(duel.snapshot.moveTable[0].up, true);
});

test('a source timed closure may settle without either Done receipt', async t => {
  const { duel, receive, writes } = gamePeer(t);
  const started = duel.ready();
  receive(...originalDraw.host);
  await started;
  receive('0011', moveResult({ playerInitiative: false }));
  assert.equal(duel.snapshot.phase, 'moved');
  assert.equal(duel.snapshot.moveSubmitted, false);
  assert.equal(duel.snapshot.opponentMoveSubmitted, false);
  assert.equal(duel.snapshot.result.playerInitiative, false);
  assert.deepEqual(writes, ['0007']);
});

test('replays both original Game combat peers through the mirrored dice and role swap', async t => {
  for (const [actor, trace] of Object.entries(originalCombat)) {
    const host = actor === 'host';
    const { duel, receive, writes } = gamePeer(t);
    const scope = { encounterKey: opening.roomId, exchangeKey: '1:1' };
    const requests = {
      7: () => duel.ready(),
      8: body => duel.chooseMove(body.readInt8(2)),
      11: () => duel.commitMove(),
      13: body => duel.addBattleCard(body.readInt32BE(2), scope),
      14: body => duel.removeBattleCard(body.readInt32BE(2), scope),
      15: body => duel.addBattleCard(body.readInt32BE(2), scope),
      16: body => duel.removeBattleCard(body.readInt32BE(2), scope),
      18: () => duel.commitBattle(scope),
      19: () => duel.commitBattle(scope),
    };
    const tasks = [];
    let attackClosed = false;
    let defenseClosed = false;
    for (const row of trace) {
      const [direction, hex] = row.split(' ');
      const body = Buffer.from(hex, 'hex');
      const code = body.readUInt16BE();
      if (direction === 'CS') {
        const task = requests[code](body);
        tasks.push(task);
        void task.catch(() => {});
        assert.equal(writes.at(-1), hex);
      } else {
        receive(hex);
        assert.notEqual(duel.snapshot.phase, 'uncertain');
        const { exchange } = duel.snapshot;
        if (code === 22) {
          attackClosed = true;
          assert.deepEqual(exchange.attackCards.opponentCards, host ? [] : [{ id: 37, up: true }]);
        } else if (!attackClosed) assert.equal(exchange?.attackCards ?? null, null);
        if (code === 24) {
          defenseClosed = true;
          assert.deepEqual(exchange.defenceCards.opponentCards, [{ id: host ? 46 : 37, up: true }]);
        } else if (!defenseClosed) assert.equal(exchange?.defenceCards ?? null, null);
      }
    }
    await Promise.all(tasks);
    const { exchange, exchangeHistory, opponentHandCount } = duel.snapshot;
    const [first] = exchangeHistory;
    assert.deepEqual(first.dice.attackDice, [2, 4, 2, 1, 1, 0]);
    assert.deepEqual(first.dice.defenceDice, [4, 5, 3, 5, 4]);
    assert.deepEqual(first.damage, []);
    assert.equal(first.playerAttacks, host);
    assert.equal(first.boundary, 'next-attack');
    assert.equal(exchange.playerAttacks, !host);
    assert.equal(exchange.inputAvailable, true);
    assert.equal(opponentHandCount, 5);
  }
});

test('Game combat authorizes only the active role and reveals SC22 and SC24 separately', async t => {
  const host = gamePeer(t);
  const guest = gamePeer(t);
  const scope = { encounterKey: opening.roomId, exchangeKey: '1:1' };
  for (const [peer, role] of [[host, 'host'], [guest, 'guest']]) {
    const ready = peer.duel.ready();
    const attacker = role === 'host';
    peer.receive(...originalDraw[role], '0011', moveResult({ playerInitiative: attacker }),
      points(false, '', 0, attacker ? 0 : 3), points(true, '', 0, attacker ? 3 : 0), packet(21, int(Number(attacker), 1)));
    await ready;
  }
  assert.equal(host.duel.snapshot.exchange.phase, 'attack');
  assert.equal(guest.duel.snapshot.exchange.phase, 'awaiting-defense');
  await assert.rejects(guest.duel.commitBattle(scope), { kind: 'match-duel-play-unavailable' });
  await assert.rejects(host.duel.addBattleCard(19, { ...scope, exchangeKey: '1:2' }), { kind: 'match-duel-play-unavailable' });
  const placeAttack = host.duel.addBattleCard(19, scope);
  assert.equal(host.writes.at(-1), '000d000000130101');
  host.receive(points(true, '19', 1, 5), '0023010000000013');
  assert.deepEqual((await placeAttack).exchange.activePlayerCardIds, [19]);
  guest.receive('0023000000000000', points(false, '19', 1, 5));
  assert.equal(guest.duel.snapshot.exchange.opponentTableCount, 1);
  assert.equal(guest.duel.snapshot.exchange.attackCards, null);
  assert.equal(guest.duel.snapshot.exchange.activePlayerCardIds?.includes(19) ?? false, false);

  const doneAttack = host.duel.commitBattle(scope);
  assert.equal(host.writes.at(-1), '001200000000');
  host.receive('002601');
  guest.receive('002600');
  assert.equal(host.duel.snapshot.exchange.submitted, true);
  assert.equal(guest.duel.snapshot.exchange.opponentSubmitted, true);
  assert.equal(guest.duel.snapshot.exchange.attackCards, null);
  const attackCards = [{ id: 19, up: true }];
  host.receive(combatCards(22, attackCards, []));
  guest.receive(combatCards(22, [], attackCards));
  await doneAttack;
  assert.deepEqual(guest.duel.snapshot.exchange.attackCards.opponentCards, attackCards);
  assert.equal(guest.duel.snapshot.exchange.defenceCards, null);
  host.receive('001700');
  guest.receive('001701');
  assert.equal(guest.duel.snapshot.exchange.opponentTableCount, 1);
  assert.equal(guest.duel.snapshot.exchange.opponentSubmitted, false);
  assert.equal(guest.duel.snapshot.exchange.phase, 'defense');
  await assert.rejects(host.duel.commitBattle(scope), { kind: 'match-duel-play-unavailable' });

  const placeDefense = guest.duel.addBattleCard(44, scope);
  assert.equal(guest.writes.at(-1), '000f0000002c0001'); // Defense add requests use the default index.
  guest.receive('002301000000002c');
  host.receive('0023000000000000');
  await placeDefense;
  const turnDefense = guest.duel.rotateBattleCard(44, scope);
  assert.equal(guest.writes.at(-1), '00110000002c020000');
  guest.receive('00210102000000002c00');
  host.receive('00210002000000000000');
  await turnDefense;
  const doneDefense = guest.duel.commitBattle(scope);
  assert.equal(guest.writes.at(-1), '001300000000');
  guest.receive('002701');
  host.receive('002700');
  assert.equal(host.duel.snapshot.exchange.defenceCards, null);
  const defenceCards = [{ id: 44, up: false }];
  host.receive(combatCards(24, attackCards, defenceCards));
  guest.receive(combatCards(24, defenceCards, attackCards));
  await doneDefense;
  assert.deepEqual(host.duel.snapshot.exchange.defenceCards.opponentCards, defenceCards);
  assert.equal(host.duel.snapshot.exchange.cards, null);
  host.receive(combatCards(25, attackCards, defenceCards));
  guest.receive(combatCards(25, defenceCards, attackCards));
  assert.equal(host.duel.snapshot.exchange.opponentTableCount, null);

  host.receive(packet(26, int(1, 1), string('4,5,2'), string('4')));
  guest.receive(packet(26, int(0, 1), string('4,5,2'), string('4')));
  assert.deepEqual(host.duel.snapshot.exchange.damage, []);
  assert.deepEqual(guest.duel.snapshot.exchange.healthEvents, []);
  host.receive('002b000000000100', '00430101');
  guest.receive('002b010000000100', '00310100000009');
  const hostExchange = host.duel.snapshot.exchange;
  assert.deepEqual(hostExchange.bonus, { type: 1, value: 1, presentationOrder: 3 });
  assert.ok(hostExchange.dice.presentationOrder < hostExchange.healthEvents[0].presentationOrder);
  assert.ok(hostExchange.healthEvents[0].presentationOrder < hostExchange.bonus.presentationOrder);
  assert.equal(guest.duel.snapshot.exchange.bonus, null);
  assert.deepEqual(guest.duel.snapshot.exchange.hitPoints, { player: 9, opponent: null });
  assert.equal(guest.duel.snapshot.exchange.damage[0].damage, 1);
  for (const [peer, attacker] of [[host, false], [guest, true]]) {
    peer.receive(points(false, '', 0, 5), points(true, '', 0, 0), packet(21, int(Number(attacker), 1)));
    const { exchange, exchangeHistory } = peer.duel.snapshot;
    assert.equal(exchangeHistory[0].boundary, 'next-attack');
    assert.equal(exchangeHistory[0].phase, 'complete');
    assert.equal(exchange.playerAttacks, attacker);
    assert.equal(exchange.key, '1:2');
    assert.equal(exchange.inputAvailable, true);
    assert.equal(exchange.cards, null);
    await assert.rejects(peer.duel.commitBattle(scope), { kind: 'match-duel-play-unavailable' });
  }
});

test('out-of-order dice or a premature opponent reveal cannot create a Game exchange result', async t => {
  for (const invalid of [packet(26, int(1, 1), string('4'), string('5')),
    combatCards(22, [], [{ id: 47, up: true }])]) {
    const peer = gamePeer(t);
    const ready = peer.duel.ready();
    peer.receive(...originalDraw.host, '0011', moveResult(), '001501');
    await ready;
    peer.receive(invalid);
    const { phase, exchange } = peer.duel.snapshot;
    assert.equal(phase, 'uncertain');
    assert.equal(exchange.attackCards, null);
    assert.equal(exchange.cards, null);
    assert.equal(exchange.dice, null);
    assert.deepEqual(exchange.healthEvents, []);
  }
});

test('Game Precision Shot uses private ready/points and the public matching exchange receipt', async t => {
  const guest = gamePeer(t, { verifiedOpening: { ...opening, playerCardIds: [1], opponentCardIds: [21] } });
  const host = gamePeer(t, { verifiedOpening: { ...opening, playerCardIds: [21], opponentCardIds: [1] } });
  const scope = { encounterKey: opening.roomId, exchangeKey: '1:1' };
  const originalHands = [
    [guest, '000e0000000c392c33302c362c31342c32300000001f05', '000f0000000236320000000101'],
    [host, '000e0000000e31372c33322c35372c33392c34370000001f05', '000f0000000236310000000101'],
  ];
  for (const [peer, actions, events] of originalHands) {
    const ready = peer.duel.ready();
    peer.receive('000d01', actions, events, '0010');
    await ready;
  }
  const move = guest.duel.addMoveCard(30);
  assert.equal(guest.writes.at(-1), '00090000001e0101');
  guest.receive('001f01010000001e');
  host.receive('001f000100000000');
  await move;
  guest.receive('0011', '001201020000000233300000000474727565000000000000000000000000',
    points(false, '', 0, 5), points(true, '', 0, 0), '001501');
  host.receive('0011', '001200020000000000000000000000023330000000047472756500000000',
    points(false, '', 1, 0), points(true, '', 0, 5), '001500');

  let action = guest.duel.addBattleCard(6, scope);
  assert.equal(guest.writes.at(-1), '000d000000060101');
  guest.receive('00340100000001360000000100000005', '0023010000000006');
  host.receive('0023000000000000');
  assert.deepEqual((await action).feats.readyIds, []);
  assert.equal(guest.duel.snapshot.exchange.points.player, 5);
  action = guest.duel.removeBattleCard(6, scope);
  guest.receive(points(true, '', 0, 0), '0024010000000006');
  host.receive('0024000000000000');
  await action;

  action = guest.duel.addBattleCard(9, scope);
  assert.equal(guest.writes.at(-1), '000d000000090001');
  guest.receive('00340100000001390000000100000006', '0023010000000009');
  assert.deepEqual((await action).feats.readyIds, []);
  guest.receive('004d00000001', '0034010000000139000000010000000b');
  const readyShot = guest.duel.snapshot;
  assert.deepEqual(readyShot.feats.readyIds, [1]);
  assert.deepEqual(readyShot.exchange.activePlayerCardIds, [9]);
  assert.equal(readyShot.exchange.points.player, 11);
  host.receive('0023000000000000', points(false, '9', 1, 11));
  assert.deepEqual(host.duel.snapshot.feats, { readyIds: [], used: [] });
  assert.equal(host.duel.snapshot.exchange.opponentTableCount, 1);
  assert.equal(host.duel.snapshot.exchange.points.opponent, 0);
  assert.equal(host.duel.snapshot.exchange.attackCards, null);
  assert.equal(host.duel.snapshot.exchange.activePlayerCardIds?.includes(9) ?? false, false);

  // Exercise source CS17 acknowledgments in addition to the captured withdraw/re-add.
  action = guest.duel.rotateBattleCard(9, scope);
  assert.equal(guest.writes.at(-1), '001100000009020000');
  guest.receive('004e00000001', points(true, '9', 0, 0), '00210102000000000900');
  host.receive('00210002000000000000');
  assert.deepEqual((await action).feats.readyIds, []);
  assert.deepEqual(guest.duel.snapshot.exchange.activePlayerCardIds, []);
  assert.equal(guest.duel.snapshot.exchange.points.player, 0);
  assert.equal(guest.duel.snapshot.exchange.battleTable[0].up, false);

  action = guest.duel.rotateBattleCard(9, scope);
  guest.receive('004d00000001', points(true, '9', 1, 11), '00210102000000000901');
  host.receive('00210002000000000001');
  assert.deepEqual((await action).feats.readyIds, [1]);
  assert.equal(guest.duel.snapshot.exchange.battleTable[0].up, true);

  action = guest.duel.removeBattleCard(9, scope);
  assert.equal(guest.writes.at(-1), '000e0000000900');
  guest.receive('003401000000000000000100000005'); // Original transient score with a stale mask.
  assert.equal(guest.duel.snapshot.exchange.points.player, 5);
  assert.equal(guest.duel.snapshot.exchange.activePlayerCardIds, null);
  guest.receive('004e00000001', points(true, '', 0, 0), '0024010000000009');
  host.receive('0024000000000000');
  assert.deepEqual((await action).feats.readyIds, []);
  assert.equal(host.duel.snapshot.exchange.opponentTableCount, 0);

  action = guest.duel.addBattleCard(9, scope);
  assert.equal(guest.writes.at(-1), '000d000000090401');
  guest.receive('00340100000001390000000100000006', '0023010000000009');
  host.receive('0023000000000000');
  await action;
  guest.receive('004d00000001', '0034010000000139000000010000000b');
  guest.receive('003300');
  assert.deepEqual(guest.duel.snapshot.feats.readyIds, [1]);
  guest.receive('003301');
  assert.deepEqual(guest.duel.snapshot.feats.readyIds, []);
  guest.receive('004d00000001');
  assert.deepEqual(readyShot.feats.readyIds, [1]);
  assert.ok(Object.isFrozen(readyShot.feats.readyIds));

  const attackCards = [{ id: 9, up: true }];
  action = guest.duel.commitBattle(scope);
  guest.receive('002601', combatCards(22, attackCards, []), '001700');
  host.receive('002600', points(false, '9', 1, 11), combatCards(22, [], attackCards), '001701');
  await action;
  assert.deepEqual(host.duel.snapshot.exchange.attackCards.opponentCards, attackCards);
  assert.equal(host.duel.snapshot.exchange.points.opponent, 11);
  action = host.duel.addBattleCard(57, scope);
  assert.equal(host.writes.at(-1), '000f000000390001');
  host.receive('003401000000023537000000010000000a', '0023010000000039');
  guest.receive('0023000000000000');
  await action;
  const defenceCards = [{ id: 57, up: true }];
  action = host.duel.commitBattle(scope);
  host.receive('002701', combatCards(24, defenceCards, attackCards));
  guest.receive('002700', '003400000000023537000000010000000a');
  assert.equal(guest.duel.snapshot.exchange.points.opponent, 5);
  guest.receive(combatCards(24, attackCards, defenceCards));
  assert.equal(guest.duel.snapshot.exchange.points.opponent, 10);
  await action;

  guest.receive('00430401', '00500100000001');
  host.receive('00500000000001');
  assert.deepEqual(guest.duel.snapshot.feats.readyIds, []);
  assert.deepEqual(guest.duel.snapshot.feats.used, []);
  assert.deepEqual(host.duel.snapshot.feats.used, []);
  assert.equal(guest.duel.snapshot.exchange.featBonus, null);
  for (const [peer, player] of [[guest, true], [host, false]]) {
    peer.receive(player ? combatCards(25, attackCards, defenceCards) : combatCards(25, defenceCards, attackCards));
    const order = player ? 2 : 1;
    assert.deepEqual(peer.duel.snapshot.feats.used, [{ featId: 1, player, turn: 1, exchangeKey: '1:1',
      sequence: order, presentationOrder: order }]);
    assert.deepEqual(peer.duel.snapshot.exchange.featBonus, player ? { type: 4, value: 1, presentationOrder: 1 } : null);
    assert.equal(peer.duel.snapshot.exchange.dice, null);
    peer.receive(`${player ? '001a01' : '001a00'}00000015332c352c352c332c312c302c302c302c322c322c3200000013312c352c332c322c352c332c332c312c332c30`);
    assert.deepEqual(peer.duel.snapshot.exchange.dice.attackDice, [3, 5, 5, 3, 1, 0, 0, 0, 2, 2, 2]);
    assert.deepEqual(peer.duel.snapshot.exchange.dice.defenceDice, [1, 5, 3, 2, 5, 3, 3, 1, 3, 0]);
    assert.ok(peer.duel.snapshot.exchange.dice.presentationOrder > order);
    assert.equal(peer.duel.snapshot.exchange.bonus, null);
    peer.receive('004e00000001', packet(21, int(Number(!player), 1)));
    assert.equal(peer.duel.snapshot.exchange.key, '1:2');
    assert.equal(peer.duel.snapshot.feats.used.length, 1);
    assert.deepEqual(peer.duel.snapshot.feats.readyIds, []);
  }
});

test('Game rejects malformed or unverified Precision Shot uses without publishing skill results', async t => {
  const cases = [
    { packets: ['004dffffffff'] },
    { packets: ['004e000000'] },
    { packets: ['004d00000001'], distance: 1 },
    { packets: ['00500100000001'] },
    { packets: ['00500000000001'], afterDefence: true },
    { packets: ['00500100000001'], afterDefence: true, cardId: 21 },
    { packets: ['00500100000001', '00500100000001'], afterDefence: true },
    { packets: ['00430401', combatCards(25, [], [])], afterDefence: true },
  ];
  for (const { packets, cardId = 1, distance = 2, afterDefence } of cases) {
    const { duel, receive } = gamePeer(t, { verifiedOpening: { ...opening, playerCardIds: [cardId], opponentCardIds: [1] } });
    const ready = duel.ready();
    receive(...originalDraw.host, '0011', moveResult({ distance }), '001501');
    await ready;
    if (cardId !== 1) {
      receive('004d00000001');
      assert.equal(duel.snapshot.phase, 'moved');
      assert.deepEqual(duel.snapshot.feats.readyIds, []);
    }
    if (afterDefence) receive(combatCards(22, [], []), '001700', combatCards(24, [], []));
    receive(...packets);
    assert.equal(duel.snapshot.phase, 'uncertain');
    assert.deepEqual(duel.snapshot.feats, { readyIds: [], used: [] });
    assert.equal(duel.snapshot.exchange.featBonus, null);
    assert.equal(duel.snapshot.exchange.cards, null);
    assert.equal(duel.snapshot.exchange.dice, null);
  }
});

function finishDuel(result, { exp = 10, bonus = true } = {}) {
  return packet(11, int(result, 1), ...[12, exp, 4, 100, 100, 12, 14].map(value => int(value)), int(Number(bonus), 1));
}

test('Game authoritative knockout finishes each peer once and retains same-buffer reward traffic', async t => {
  // Original two-client forest duel, Evarist #1 wins with Sword4 against Grunwald #21.
  const winner = {
    actions: '000e0000000d342c33302c32382c32362c33320000001f05', events: '000f000000033435390000000101',
    finish: '000b000000000c000000050000002800000064000000640000000c0000002d01',
    offer: '005c00000006322c31312c3100000005332c312c3100000006322c31312c3100000005342c312c3100000016',
    baseDice: '005d00000003332c33',
    payout: { result: 0, gems: 12, exp: 5, expBonus: 40, gemsPow: 100, expPow: 100, totalGems: 12, totalExp: 45, bonus: true },
  };
  const loser = {
    actions: '000e0000000d322c34342c31372c34322c32310000001f05', events: '000f000000033435370000000101',
    finish: '000b010000000200000002000000000000006400000064000000020000000201',
    offer: '005c00000005322c352c3100000007312c302c31323000000007302c302c31333000000005322c352c3100000002',
    baseDice: '005d00000003352c34',
    payout: { result: 1, gems: 2, exp: 2, expBonus: 0, gemsPow: 100, expPow: 100, totalGems: 2, totalExp: 2, bonus: true },
  };
  for (const playerAttacks of [true, false]) {
    const source = playerAttacks ? winner : loser;
    const receipts = [];
    const rewardCommands = [];
    const scope = { encounterKey: opening.roomId, exchangeKey: '1:1' };
    const { duel, socket, receive, writes } = gamePeer(t, { onFinish(value) {
      receipts.push(value);
      assert.equal(duel.snapshot.outcome.duel, value);
      socket.observe([92, 93], reply => rewardCommands.push(reply.command));
      if (!playerAttacks) throw new Error('Companion reward view failed.');
    } });
    const started = duel.ready();
    receive('000d01', source.actions, source.events, '0010');
    await started;
    if (playerAttacks) {
      const movement = duel.addMoveCard(30);
      assert.equal(writes.at(-1), '00090000001e0101');
      receive('001f01010000001e');
      await movement;
    } else receive('001f000100000000');
    receive('0011', moveResult(playerAttacks
      ? { local: '30', localFace: 'true', distance: 1 }
      : { foe: '30', foeFace: 'true', distance: 1, playerInitiative: false }), packet(21, int(Number(playerAttacks), 1)));
    const attacks = [{ id: 26, up: true }];
    if (playerAttacks) {
      const action = duel.addBattleCard(26, scope);
      assert.equal(writes.at(-1), '000d0000001a0201');
      receive('002301000000001a');
      await action;
    } else receive('0023000000000000');
    const [own, foe] = playerAttacks ? [attacks, []] : [[], attacks];
    receive(combatCards(22, own, foe), packet(23, int(Number(!playerAttacks), 1)),
      combatCards(24, own, foe), combatCards(25, own, foe),
      `${playerAttacks ? '001a01' : '001a00'}0000000f352c352c352c352c342c342c322c3500000009332c312c332c312c31`);
    assert.equal(duel.snapshot.outcome, null);
    receive(playerAttacks ? '002b000000000700' : '002b010000000700');
    if (playerAttacks) receive('00430101', '00430203');
    assert.equal(duel.snapshot.outcome, null);
    assert.deepEqual(receipts, []);

    receive(source.finish, source.offer, source.baseDice, source.finish, packet(21, int(Number(!playerAttacks), 1)));
    assert.equal(duel.snapshot.phase, 'terminal');
    assert.equal(duel.snapshot.outcome.state, 'bonus-pending');
    assert.equal(duel.snapshot.outcome.canReturn, false);
    assert.deepEqual(duel.snapshot.outcome.duel, source.payout);
    assert.deepEqual(receipts, [duel.snapshot.outcome.duel]);
    assert.ok(Object.isFrozen(receipts[0]));
    assert.deepEqual(rewardCommands, [92, 93]);
    const { exchange, exchangeHistory } = duel.snapshot;
    assert.equal(exchange.duelFinish, receipts[0]);
    assert.deepEqual(exchangeHistory, [exchange]);
    assert.equal(exchange.phase, 'terminal');
    assert.equal(exchange.boundary, 'terminal');
    assert.equal(exchange.inputAvailable, false);
    assert.equal(exchange.damage[0].damage, 7);
    assert.equal(exchange.damage[0].player, !playerAttacks);
    assert.deepEqual(exchange.bonus, playerAttacks ? { type: 1, value: 1, presentationOrder: 3 } : null);
    assert.deepEqual(exchange.knockoutBonus, playerAttacks ? { type: 2, value: 3, presentationOrder: 4 } : null);
    assert.equal(exchange.dice.attackDice.length, 8);
    await assert.rejects(duel.commitBattle(scope), { kind: 'match-duel-play-unavailable' });
    await assert.rejects(duel.chooseMove(-1, { moveTurn: 1 }), { kind: 'match-duel-play-unavailable' });
    assert.equal(writes.length, playerAttacks ? 3 : 1);
  }
});

test('Game duel finish before a matching normal damage and valid result never transfers ownership', async t => {
  const cases = [
    { stage: 'opening', finish: finishDuel(0) },
    { stage: 'dice', finish: finishDuel(0) },
    { stage: 'wound', finish: finishDuel(1) },
    { stage: 'wound', finish: finishDuel(2) },
    { stage: 'wound', finish: finishDuel(0, { exp: -1 }) },
    { stage: 'wound', finish: finishDuel(0, { bonus: false }) },
    { stage: 'wound', finish: `${finishDuel(0)}00` },
    { stage: 'wound', finish: finishDuel(0), bonus: '00430202' },
  ];
  for (const { stage, finish, bonus } of cases) {
    const receipts = [];
    const { duel, receive } = gamePeer(t, { onFinish: value => receipts.push(value) });
    if (stage !== 'opening') {
      const started = duel.ready();
      receive(...originalDraw.host, '0011', moveResult(), '001501');
      await started;
      receive(combatCards(22, [], []), '001700', combatCards(24, [], []), combatCards(25, [], []),
        packet(26, int(1, 1), string('5'), string('0')));
      if (stage === 'wound') receive('002b000000000700');
      if (bonus) receive(bonus);
    }
    receive(finish);
    assert.equal(duel.snapshot.phase, 'uncertain');
    assert.equal(duel.snapshot.outcome, null);
    assert.deepEqual(duel.snapshot.exchangeHistory, []);
    assert.deepEqual(receipts, []);
  }
});

test('replays both original peers through the second exchange and turn-two Forward', async t => {
  for (const [role, trace] of Object.entries(originalTurnTwo)) {
    const { duel, receive, writes } = gamePeer(t);
    const survivors = role === 'host' ? [38, 52, 25, 259] : [5, 53, 10, 64];
    const incoming = role === 'host' ? [45, 61] : [39, 63];
    const tasks = [];
    for (const row of trace) {
      const [direction, hex] = row.split(' ');
      const body = Buffer.from(hex, 'hex');
      const code = body.readUInt16BE();
      const { turn, exchange } = duel.snapshot;
      const moveScope = { encounterKey: opening.roomId, moveTurn: turn };
      const attackScope = { encounterKey: opening.roomId, exchangeKey: exchange?.key };
      if (direction === 'CS') {
        const requests = {
          7: () => duel.ready(),
          8: () => duel.chooseMove(body.readInt8(2), moveScope),
          9: () => duel.addMoveCard(body.readInt32BE(2), moveScope),
          11: () => duel.commitMove(moveScope),
          15: () => duel.addBattleCard(body.readInt32BE(2), attackScope),
          18: () => duel.commitBattle(attackScope),
          19: () => duel.commitBattle(attackScope),
        };
        const task = requests[code]();
        tasks.push(task);
        void task.catch(() => {});
        assert.equal(writes.at(-1), hex);
        continue;
      }

      receive(hex);
      const next = duel.snapshot;
      assert.notEqual(next.phase, 'uncertain');
      if (hex === '001e0102') {
        assert.equal(next.turn, 1);
        assert.equal(next.exchangeHistory.length, 1);
      }
      if (hex === '000d02') {
        assert.deepEqual(next.exchangeHistory.map(({ boundary }) => boundary), ['next-attack', 'next-turn']);
        assert.equal(next.exchange, null);
        assert.equal(next.result, null);
        assert.equal(next.moveStartedAt, null);
        assert.equal(next.draw.opponentCountBefore, 4);
        assert.deepEqual(next.draw.handBefore.map(card => card.id), survivors);
        await assert.rejects(duel.ready(), { kind: 'match-duel-play-unavailable' });
      }
      if (next.turn === 2 && [13, 14, 15].includes(code)) {
        assert.equal(next.ready, null);
        assert.equal(next.phase, 'preparing');
        assert.deepEqual(next.hand.map(card => card.id), survivors);
        assert.equal(next.opponentHandCount, 4);
        await assert.rejects(duel.chooseMove(-1, { ...moveScope, moveTurn: 2 }), { kind: 'match-duel-play-unavailable' });
      }
      if (turn === 2 && code === 16) {
        assert.equal(next.phase, 'move');
        assert.equal(next.ready.turn, 2);
        assert.equal(next.draw.status, 'complete');
        assert.equal(next.moveSubmitted, false);
        assert.equal(next.opponentMoveSubmitted, false);
        assert.equal(next.opponentMoveCount, 0);
        await assert.rejects(duel.chooseMove(-1, { ...moveScope, moveTurn: 1 }), { kind: 'match-duel-play-unavailable' });
      }
    }
    await Promise.all(tasks);
    const { turn, hand, direction, startDistance, opponentHandCount, exchangeHistory, draw } = duel.snapshot;
    assert.equal(turn, 2);
    assert.equal(direction, -1);
    assert.equal(startDistance, 2);
    assert.equal(opponentHandCount, 6);
    assert.deepEqual(hand.map(card => card.id), [...survivors, ...incoming]);
    assert.deepEqual(draw.steps.map(step => [step.command, step.opponentDrawCount]), [[14, 1], [15, 1]]);
    assert.deepEqual(exchangeHistory.map(({ playerAttacks }) => playerAttacks), role === 'host' ? [false, true] : [true, false]);
    assert.deepEqual([duel.snapshot.deckSize, duel.snapshot.playerEventDeckSize, duel.snapshot.opponentEventDeckSize], [38, 3, 3]);
    assert.equal(writes.filter(hex => hex === '0007').length, 1);
    assert.equal(writes.filter(hex => hex === '000b00000000').length, 1);
  }
});

test('ordinary turn-two reset accepts two bodyless lock clears and rejects invalid resets', async t => {
  const resetCases = [
    { packets: ['0046', '0046', '001e0102'], accepted: true },
    { packets: ['004600', '001e0102'], accepted: false },
    { packets: ['001e0102', '0046'], accepted: false },
    { packets: ['001e0002'], accepted: false },
  ];
  for (const { packets, accepted } of resetCases) {
    const { duel, receive, writes } = gamePeer(t);
    const ready = duel.ready();
    receive(...originalDraw.host, '0011', moveResult());
    await ready;
    for (const attack of [true, false]) {
      receive(packet(21, int(Number(attack), 1)), combatCards(22, [], []), packet(23, int(Number(!attack), 1)),
        combatCards(24, [], []), combatCards(25, [], []), packet(26, int(Number(attack), 1), string(''), string('4')));
    }
    receive(...packets, '003301', '003300');
    assert.equal(duel.snapshot.turn, 1);
    assert.equal(duel.snapshot.exchangeHistory.length, 1);
    receive('000d02');
    if (!accepted) {
      assert.equal(duel.snapshot.phase, 'uncertain');
      assert.equal(duel.snapshot.turn, 1);
      assert.equal(duel.snapshot.exchangeHistory.length, 1);
      continue;
    }
    receive('000e000000000000000000', packet(15, string('63'), int(1), int(1, 1)), '0010');
    assert.equal(duel.snapshot.phase, 'move');
    assert.deepEqual(duel.snapshot.ready.action, { command: 14, cards: [], opponentDrawCount: 0 });
    assert.deepEqual(duel.snapshot.hand.map(card => card.id), [51, 19, 49, 5, 9, 62, 63]);
    assert.equal(duel.snapshot.deckSize, 40);
    assert.equal(duel.snapshot.opponentHandCount, 7);
    assert.deepEqual(writes, ['0007']);
  }
});

test('source refusals are recoverable while ambiguous late replies cannot change hand', async t => {
  const { duel, receive, writes } = gamePeer(t);
  const started = duel.ready();
  receive(...originalDraw.host);
  await started;
  await assert.rejects(duel.addMoveCard(62), { kind: 'match-duel-card-unavailable' });
  await assert.rejects(duel.chooseMove(3), { kind: 'match-duel-play-unavailable' });
  await assert.rejects(duel.chooseMove(0, { moveTurn: 2 }), { kind: 'match-duel-play-unavailable' });
  assert.deepEqual(writes, ['0007']);

  const direction = duel.chooseMove(0);
  receive('001e0102');
  await assert.rejects(direction, { kind: 'match-duel-direction-rejected' });
  const rejected = duel.addMoveCard(19);
  receive('001f01ff00000000');
  await assert.rejects(rejected, { kind: 'match-duel-card-rejected' });
  assert.equal(duel.snapshot.phase, 'move');

  const action = duel.addMoveCard(19);
  receive('001f010100000005');
  await assert.rejects(action, { kind: 'match-duel-play-uncertain' });
  receive('001f010100000013');
  assert.equal(duel.snapshot.phase, 'uncertain');
  assert.equal(duel.snapshot.hand.length, 6);
  assert.deepEqual(duel.snapshot.moveTable, []);
  await assert.rejects(duel.addMoveCard(19), { kind: 'match-duel-play-unavailable' });
  assert.equal(writes.length, 4);
});

test('view abort stops waiting but leaves the exact transport receipt owned by the duel', async t => {
  const { duel, receive, close, closed } = gamePeer(t);
  const started = duel.ready();
  receive(...originalDraw.host);
  await started;
  const view = new AbortController();
  const transfer = duel.addMoveCard(19, { signal: view.signal });
  view.abort();
  await assert.rejects(transfer, { kind: 'cancelled' });
  await assert.rejects(duel.addMoveCard(19), { kind: 'match-duel-play-unavailable' });
  receive('001f010100000013');
  assert.equal(duel.snapshot.moveTable[0].id, 19);
  const done = duel.commitMove();
  close();
  await closed;
  await assert.rejects(done, { kind: 'match-duel-play-uncertain' });
  assert.equal(duel.snapshot.result, null);
});

test('wrong ordering, false Game shapes, and unsupported physical effects fail closed', async t => {
  const cases = [originalDraw.host.slice(1), ['000d02'], ['0033'], ['000d01', '000e00000000000000007f'],
    [...originalDraw.host, '0046'],
    [...originalDraw.host, moveResult()], [...originalDraw.host, '001f000100000013'],
    [...originalDraw.host, '0036000000003e']];
  for (const wrong of cases) {
    const { duel, receive } = gamePeer(t);
    const started = duel.ready();
    receive(...wrong);
    await started.catch(() => {});
    assert.equal(duel.snapshot.phase, 'uncertain');
    assert.equal(duel.snapshot.result, null);
    assert.equal(duel.snapshot.opponentHandCount, null);
    assert.ok(duel.snapshot.deckSize >= 0);
  }
});

test('a missing receipt or the original input deadline cannot dispatch another move', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let time = 2_000;
  const missing = gamePeer(t, { now: () => time });
  const expired = gamePeer(t, { now: () => time });
  const starting = [missing.duel.ready(), expired.duel.ready()];
  missing.receive(...originalDraw.host);
  expired.receive(...originalDraw.host);
  await Promise.all(starting);

  const pending = missing.duel.chooseMove(0);
  const error = assert.rejects(pending, { kind: 'match-duel-play-uncertain' });
  t.mock.timers.tick(7_000);
  await error;
  missing.receive('001e0100');
  assert.equal(missing.duel.snapshot.direction, null);
  await assert.rejects(missing.duel.chooseMove(0), { kind: 'match-duel-play-unavailable' });
  assert.deepEqual(missing.writes, ['0007', '000800']);

  time += 120_000;
  await assert.rejects(expired.duel.commitMove(), { kind: 'match-duel-play-unavailable' });
  expired.receive('0011', moveResult());
  assert.equal(expired.duel.snapshot.phase, 'moved');
  assert.deepEqual(expired.writes, ['0007']);
});

test('a failed socket preflight sends nothing and an ambiguous send cannot be retried', async t => {
  let available = false;
  const { duel, writes } = gamePeer(t, { assertOpen() {
    if (!available) throw new Error('Socket has not opened.');
  }, beforeSend() { throw new Error('Transport did not return normally.'); } });
  await assert.rejects(duel.ready(), { kind: 'match-duel-play-unavailable' });
  assert.equal(duel.snapshot.phase, 'opening');
  assert.equal(duel.snapshot.operation, null);
  assert.deepEqual(writes, []);
  available = true;
  await assert.rejects(duel.ready(), { kind: 'match-duel-play-uncertain' });
  assert.equal(duel.snapshot.phase, 'uncertain');
  await assert.rejects(duel.ready(), { kind: 'match-duel-play-unavailable' });
  assert.deepEqual(writes, ['0007']);
});

test('3vs3 replays the original voluntary change with masked foe reserves on both peers', async t => {
  const rosters = { host: [21, 1, 31], guest: [21, 3, 41] };
  for (const [role, trace] of Object.entries(original3v3Change)) {
    const host = role === 'host';
    const { duel, writes, receive } = gamePeer(t, {
      verifiedOpening: { ...opening3v3, playerCardIds: rosters[role], opponentCardIds: [21, 0, 0] },
    });
    assert.deepEqual(duel.snapshot.roster.opponent.cards.map(({ cardId }) => cardId), [21, 0, 0]);
    const requests = {
      7: () => duel.ready(),
      8: body => duel.chooseMove(body.readInt8(2)),
      11: () => duel.commitMove(),
      20: body => duel.chooseCharacter(body.readInt8(2)),
    };
    const actions = [];
    for (const line of trace) {
      const [direction, hex] = line.split(' ');
      const body = Buffer.from(hex, 'hex');
      const code = body.readUInt16BE();
      if (direction === 'CS') {
        if (code === 8) assert.equal(duel.snapshot.canRequestCharacterChange, true);
        if (code === 20) {
          const { characterChange } = duel.snapshot;
          assert.equal(characterChange.kind, 'movement');
          assert.equal(characterChange.canSelect, true);
          assert.deepEqual(characterChange.choices.map(({ index }) => index), [0, 1, 2]);
        }
        const action = requests[code](body);
        actions.push(action);
        void action.catch(() => {});
        assert.equal(writes.at(-1), hex);
      } else {
        receive(hex);
        assert.notEqual(duel.snapshot.phase, 'uncertain');
        if (code === 19) {
          assert.equal(duel.snapshot.phase, 'character-change');
          assert.equal(duel.snapshot.characterChange.playerDone, !host);
          assert.equal(duel.snapshot.characterChange.opponentDone, host);
          if (!host) assert.equal(duel.snapshot.characterChange.canSelect, false);
        }
        // Before SC20 an applied foe change must not leak into the roster.
        if (code === 42) assert.deepEqual(duel.snapshot.roster.opponent.cards.map(({ cardId }) => cardId), [21, 0, 0]);
      }
    }
    await Promise.all(actions);
    const { roster, lastCharacterChange, characterChange, exchange, phase } = duel.snapshot;
    assert.equal(phase, 'moved');
    assert.equal(characterChange, null);
    assert.equal(roster.player.activeIndex, host ? 1 : 0);
    assert.equal(roster.opponent.activeIndex, host ? 0 : 1);
    assert.deepEqual(roster.opponent.cards.map(({ cardId }) => cardId), host ? [21, 0, 0] : [21, 1, 0]);
    assert.deepEqual(lastCharacterChange, { kind: 'movement', turn: 1,
      player: host ? { index: 1, cardId: 1 } : null,
      opponent: host ? { index: 0, cardId: 21 } : { index: 1, cardId: 1 } });
    assert.equal(exchange.playerAttacks, !host);
    assert.ok(Object.isFrozen(roster.opponent.cards[1]));
  }
});

test('3vs3 rejects a change request outside the chooser and a foe disclosure that rewrites a known seat', async t => {
  const { duel, receive } = gamePeer(t, {
    verifiedOpening: { ...opening3v3, playerCardIds: [21, 1, 31], opponentCardIds: [21, 0, 0] },
  });
  await assert.rejects(duel.chooseCharacter(1), { kind: 'match-duel-play-unavailable' });
  await assert.rejects(duel.chooseMove(3), { kind: 'match-duel-play-unavailable' });
  const trace = original3v3Change.host;
  const ready = duel.ready();
  receive(...trace.slice(1, 7).map(line => line.split(' ')[1]));
  await ready;
  void duel.chooseMove(3);
  receive('001e0103');
  void duel.commitMove().catch(() => {});
  receive(...trace.slice(10, 18).map(line => line.split(' ')[1]));
  assert.equal(duel.snapshot.phase, 'character-change');
  void duel.chooseCharacter(1).catch(() => {});
  receive(trace[19].split(' ')[1]);
  // The foe's slot zero was confirmed as #21 by the opening.
  receive('002a00000000000200000010302c302c302c302c302c302c302c302c');
  assert.equal(duel.snapshot.phase, 'uncertain');
});

test('3vs3 replays an original knockout, the defeated change and the next draw on both peers', async t => {
  const rosters = { host: [423, 1, 31], guest: [421, 3, 41] };
  for (const [role, trace] of Object.entries(original3v3Defeat)) {
    const host = role === 'host';
    const { duel, writes, receive } = gamePeer(t, {
      verifiedOpening: { ...opening3v3, playerCardIds: rosters[role], opponentCardIds: [host ? 421 : 423, 0, 0] },
    });
    const scope = () => ({ exchangeKey: duel.snapshot.exchange?.key });
    const requests = {
      7: () => duel.ready(),
      8: body => duel.chooseMove(body.readInt8(2)),
      11: () => duel.commitMove(),
      13: body => duel.addBattleCard(body.readInt32BE(2), scope()),
      18: () => duel.commitBattle(scope()),
      19: () => duel.commitBattle(scope()),
      20: body => duel.chooseCharacter(body.readInt8(2)),
    };
    const actions = [];
    let sawDefeat = false;
    for (const line of trace) {
      const [direction, hex] = line.split(' ');
      const body = Buffer.from(hex, 'hex');
      const code = body.readUInt16BE();
      if (direction === 'CS') {
        if (code === 20) {
          const { characterChange } = duel.snapshot;
          assert.equal(characterChange.kind, 'defeated');
          assert.deepEqual(characterChange.choices.map(({ index }) => index), [1, 2]);
        }
        const action = requests[code](body);
        actions.push(action);
        void action.catch(() => {});
        assert.equal(writes.at(-1), hex);
      } else {
        receive(hex);
        assert.notEqual(duel.snapshot.phase, 'uncertain', `${role} ${line}`);
        if (code === 27) {
          sawDefeat = true;
          const { characterChange, roster, exchange } = duel.snapshot;
          assert.equal(characterChange.playerDone, !host);
          assert.equal(characterChange.opponentDone, host);
          assert.equal(exchange.boundary, 'character-change');
          assert.equal(roster[host ? 'player' : 'opponent'].cards[0].alive, false);
          assert.equal(characterChange.canSelect, host);
        }
      }
    }
    await Promise.all(actions);
    assert.ok(sawDefeat);
    const { roster, lastCharacterChange, phase, turn, exchangeHistory } = duel.snapshot;
    assert.equal(phase, 'move');
    assert.equal(turn, 2);
    const fallen = roster[host ? 'player' : 'opponent'];
    assert.equal(fallen.activeIndex, 1);
    assert.equal(fallen.cards[1].cardId, 1);
    assert.deepEqual(fallen.cards[0], { index: 0, cardId: 423, seedDamage: 5, hp: 0, alive: false });
    assert.equal(lastCharacterChange.kind, 'defeated');
    assert.deepEqual(exchangeHistory.map(({ key, boundary }) => [key, boundary]), [['1:1', 'character-change']]);
    if (!host) assert.deepEqual(roster.opponent.cards.map(({ cardId }) => cardId), [423, 1, 0]);
    else assert.equal(duel.snapshot.hand.length, 7);
  }
});

test('3vs3 replays an original 18-turn Match with a turn-two knockout through the total-HP draw on both peers', async t => {
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/match-3v3-time-up.json', import.meta.url), 'utf8'));
  for (const role of ['host', 'guest']) {
    const { roster, trace } = fixture[role];
    const other = fixture[role === 'host' ? 'guest' : 'host'].roster;
    const finished = [];
    const { duel, writes, receive } = gamePeer(t, {
      verifiedOpening: { ...opening3v3, playerCardIds: roster, opponentCardIds: [other[0], 0, 0] },
      onFinish: value => finished.push(value),
    });
    const scope = extra => ({ ...extra, exchangeKey: duel.snapshot.exchange?.key });
    const requests = {
      7: () => duel.ready(),
      8: body => duel.chooseMove(body.readInt8(2)),
      9: body => duel.addMoveCard(body.readInt32BE(2), { up: body.readInt8(7) === 1 }),
      10: body => duel.removeMoveCard(body.readInt32BE(2)),
      11: () => duel.commitMove(),
      13: body => duel.addBattleCard(body.readInt32BE(2), scope({ up: body.readInt8(7) === 1 })),
      15: body => duel.addBattleCard(body.readInt32BE(2), scope({ up: body.readInt8(7) === 1 })),
      18: () => duel.commitBattle(scope()),
      19: () => duel.commitBattle(scope()),
      20: body => duel.chooseCharacter(body.readInt8(2)),
    };
    const actions = [];
    for (const line of trace) {
      const [direction, hex] = line.split(' ');
      const body = Buffer.from(hex, 'hex');
      if (direction === 'CS') {
        const action = requests[body.readUInt16BE()](body);
        actions.push(action);
        void action.catch(() => {});
        assert.equal(writes.at(-1), hex, `${role} ${line}`);
      } else {
        receive(hex);
        assert.notEqual(duel.snapshot.phase, 'uncertain', `${role} ${line}`);
      }
    }
    await Promise.allSettled(actions);
    const { phase, turn, outcome, exchangeHistory } = duel.snapshot;
    assert.equal(phase, 'terminal');
    assert.equal(turn, 18);
    assert.equal(finished.length, 1);
    assert.equal(outcome.duel.result, role === 'host' || fixture.hostResult === 2 ? fixture.hostResult : 1 - fixture.hostResult);
    const last = exchangeHistory.at(-1);
    assert.deepEqual([last.key, last.boundary, last.finishReason], ['18:2', 'terminal', 'time-up']);
    assert.deepEqual(exchangeHistory.filter(({ boundary }) => boundary === 'character-change').map(({ key }) => key), ['2:1']);
    // The knockout skips the second exchange of turn two.
    assert.equal(exchangeHistory.length, 35);
  }
});
