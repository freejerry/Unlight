import assert from 'node:assert/strict';
import test from 'node:test';

import { parseSwfClip } from '../../source-login/swf-clip.js';

// A two-frame movie written by hand: one filled rectangle placed on frame 1 and moved on frame 2.
class Bits {
  constructor() { this.bytes = []; this.pending = 0; this.count = 0; }
  write(value, size) {
    for (let bit = size - 1; bit >= 0; bit -= 1) {
      this.pending = (this.pending << 1) | ((value >> bit) & 1);
      if (++this.count === 8) { this.bytes.push(this.pending); this.pending = 0; this.count = 0; }
    }
    return this;
  }
  signed(value, size) { return this.write(value < 0 ? value + 2 ** size : value, size); }
  done() {
    if (this.count) this.bytes.push(this.pending << (8 - this.count));
    return this.bytes;
  }
}
const u16 = value => [value & 255, value >> 8];
const u32 = value => [...u16(value & 0xffff), ...u16(value >>> 16)];
const rect = (xMax, yMax) => new Bits().write(15, 5).signed(0, 15).signed(xMax, 15).signed(0, 15).signed(yMax, 15).done();
const tag = (code, body = []) => (body.length < 63 ? [...u16((code << 6) | body.length), ...body]
  : [...u16((code << 6) | 63), ...u32(body.length), ...body]);
const translate = (x, y) => new Bits().write(0, 1).write(0, 1).write(15, 5).signed(x, 15).signed(y, 15).done();

function movie() {
  const edge = (dx, dy) => shape.write(1, 1).write(1, 1).write(11, 4).write(1, 1).signed(dx, 13).signed(dy, 13);
  const shape = new Bits().write(1, 4).write(0, 4) // one fill bit, no line bits
    .write(0, 1).write(0b00101, 5).write(1, 5).signed(0, 1).signed(0, 1).write(1, 1); // move to 0,0 with fill 1
  edge(2000, 0); edge(0, 1000); edge(-2000, 0); edge(0, -1000);
  shape.write(0, 6);
  const tags = [
    ...tag(2, [...u16(1), ...rect(2000, 1000), 1, 0x00, 0xff, 0x33, 0x66, 0, ...shape.done()]),
    ...tag(26, [0x06, ...u16(1), ...u16(1), ...translate(200, 400)]),
    ...tag(1),
    ...tag(26, [0x05, ...u16(1), ...translate(600, 400)]),
    ...tag(1),
    ...tag(0),
  ];
  const body = [...rect(15200, 13600), 0, 24, ...u16(2), ...tags];
  return new Uint8Array([0x46, 0x57, 0x53, 9, ...u32(body.length + 8), ...body]);
}

test('a SWF timeline parses into frames of display-list changes and shapes with their fills', async () => {
  const clip = await parseSwfClip(movie());
  assert.deepEqual([clip.width, clip.height, clip.frameRate, clip.frames.length], [760, 680, 24, 2]);
  const shape = clip.dictionary.get(1);
  assert.equal(shape.type, 'shape');
  assert.equal(shape.layers.length, 1);
  const [fill] = shape.layers[0].fills;
  assert.deepEqual(fill.style, { type: 'solid', color: [255, 51, 102, 255] });
  assert.equal(fill.edges.length, 4);
  const [placed] = clip.frames[0];
  assert.deepEqual([placed.depth, placed.id, placed.matrix.slice(4)], [1, 1, [10, 20]]);
  const [moved] = clip.frames[1];
  assert.deepEqual([moved.depth, moved.move, moved.id, moved.matrix.slice(4)], [1, true, undefined, [30, 20]]);
});

test('a file that is not a SWF is refused', async () => {
  await assert.rejects(parseSwfClip(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])), /Not a SWF/);
});
