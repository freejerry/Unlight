// BaseHand.getHandX/getHandY/handCardsScale (PlayerHand 560×95 at 202,512 spacing 60; FoeHand 460×55 at 730,-6
// spacing 20, align -1) transcribed line by line, against questHandCardPosition for every count up to 80.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The module touches the DOM on import: lift the pure geometry function and its constant out of the source.
const moveSource = await readFile(new URL('../../source-login/quest-battle-move.js', import.meta.url), 'utf8');
const lifted = ['const handMinScale', 'export function questHandCardPosition'].map(head => {
  const start = moveSource.indexOf(head);
  const end = head.startsWith('const') ? moveSource.indexOf(';', start) + 1 : moveSource.indexOf('\n}\n', start) + 3;
  return moveSource.slice(start, end);
}).join('\n');
const { questHandCardPosition } = await import(`data:text/javascript;base64,${Buffer.from(lifted).toString('base64')}`);

const SCALE_MIN = 0.68;
const SCALE_MAX = 1.0;
const int = value => Math.trunc(value);
const getCardsRaw = (bWidth, cWidth, num, min) => int(Math.ceil(cWidth / bWidth * min * num + 0.0001));
const getCardsCollumn = (bWidth, cWidth, num, min) => num % Math.ceil(bWidth / cWidth / min);
function getScale(bWidth, cWidth, num, min, max) {
  let scale = bWidth / num / cWidth;
  if (scale > max) scale = max;
  else if (scale < min) scale = min;
  return scale;
}

function flash(index, count, foe) {
  const [x0, y0, handWidth, handHeight, spacing, align] = foe ? [730, -6, 460, 55, 20, -1] : [202, 512, 560, 95, 60, 1];
  const scale = getScale(handWidth, spacing, count, SCALE_MIN, SCALE_MAX);
  const x = int(getCardsCollumn(handWidth, spacing, index, SCALE_MIN) * spacing * scale * align);
  const startY = int((getCardsRaw(handWidth, spacing, count, SCALE_MIN) - 1) * handHeight / 2 * SCALE_MIN * -1);
  const y = int(startY + (getCardsRaw(handWidth, spacing, index, SCALE_MIN) - 1) * handHeight * SCALE_MIN);
  return { x: x0 + x, y: y0 + y, scale };
}

for (const foe of [false, true]) {
  test(`${foe ? 'FoeHand' : 'PlayerHand'} positions match BaseHand for 1 to 80 cards`, () => {
    for (let count = 1; count <= 80; count++) {
      for (let index = 0; index < count; index++) {
        assert.deepEqual(questHandCardPosition(index, count, foe), flash(index, count, foe), `${index}/${count}`);
      }
    }
  });
}
