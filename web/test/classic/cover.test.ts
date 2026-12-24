import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tileKey } from '../../src/world/map.ts';
import { PacketWriter } from '../../src/classic/protocol/packet.ts';
import { readCover } from '../../src/classic/world/cover.ts';

const KNOWN = 0x8000, OPEN = 0x10000, OUTSIDE = 0x8000000;
/** A structure of one fragment of a single row. */
const structure = (cells: readonly (readonly [number, number])[], { depth = 0, left = 0, top = 8, width = cells.reduce((sum, [run]) => sum + run, 0), sky = 0 } = {}) => {
  const packet = new PacketWriter(0).u32(1).u16(1).u8(depth).u8(left).u8(top).u8(width).u8(1).u8(sky);
  for (const [run, value] of cells) packet.u8(run).u32(value);
  return packet.frame().subarray(3);
};

test('reads which cells have a roof', () => {
  const { levels: [found] } = readCover(structure([[2, KNOWN], [1, 0], [1, KNOWN | OPEN | (3 << 24)], [1, KNOWN | OPEN | (1 << 24)], [1, KNOWN | OUTSIDE]]));
  assert.deepEqual(found!.cells.map(({ x, stops }) => [x, stops]), [[0, 255], [1, 255], [3, 0], [4, 70], [5, 0]]);
});

test('knows which sky is above the player, and maps without one', () => {
  assert.deepEqual([...readCover(structure([[1, KNOWN | OPEN], [1, 0]], { sky: 3 })).skies], [[tileKey(0, 8), 3]]);
  assert.equal(readCover(structure([[1, KNOWN]], { sky: 3, depth: 1 })).skies.size, 0);
  assert.equal(readCover(structure([[1, KNOWN | OUTSIDE]], { sky: 255 })).levels[0]!.cells[0]!.stops, 255);
});

test('refuses malformed structures', () => {
  const good = structure([[3, KNOWN]]);
  for (let size = 0; size < good.length; size += 1) assert.throws(() => readCover(good.subarray(0, size)), { name: 'ProtocolError' });
  for (const bad of [
    Uint8Array.from([...good, 0]), structure([[0, KNOWN]], { width: 1 }), structure([[3, KNOWN]], { width: 2 }), structure([[1, 1]]),
    structure([[1, KNOWN | 0x10000000]]), structure([[1, KNOWN]], { depth: 7 }), structure([[2, KNOWN]], { left: 31 }),
    structure([[1, KNOWN | OPEN | OUTSIDE]]),
  ]) assert.throws(() => readCover(bad), { name: 'ProtocolError' });
});
