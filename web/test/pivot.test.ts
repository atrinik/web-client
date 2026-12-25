import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pivotOf } from '../src/world/pivot.ts';

/** How far a picture reaches to the left and right of the front corner of its tiles, and above and below it. */
function reach(width: number, height: number, tiles: readonly [number, number] = [1, 1], scale: readonly [number, number] = [1, 1], degrees = 0) {
  const [x, y] = pivotOf({ width, height }, tiles, scale, degrees);
  // Tilewright turns a picture about its own middle, after it has put it in its place.
  const [middle, up] = [(width / 2 - x) * scale[0], (y - height / 2) * scale[1]];
  const [sin, cos] = [Math.sin, Math.cos].map((of) => Math.abs(of(degrees * Math.PI / 180))) as [number, number];
  const [across, high] = [width * scale[0] * cos + height * scale[1] * sin, width * scale[0] * sin + height * scale[1] * cos];
  return [middle - across / 2, middle + across / 2, up + high / 2, up - high / 2].map((each) => Math.round(each * 1e6) / 1e6 + 0);
}

test('pictures up to the width of a tile begin at its left edge', () => {
  assert.deepEqual(pivotOf({ width: 32, height: 40 }), [24, 40]);
  for (const width of [1, 23, 24, 29, 33, 47, 48]) assert.deepEqual(reach(width, 60), [-24, width - 24, 60, 0]);
});

test('wider ones are on the middle of the tile, and always by whole pixels', () => {
  assert.deepEqual(reach(60, 50), [-30, 30, 50, 0]);
  assert.deepEqual(reach(63, 50), [-31, 32, 50, 0]);
  assert.deepEqual(reach(49, 50), [-24, 25, 50, 0]);
});

test('of a larger thing all tiles count, along both sides', () => {
  // The box around 2 by 1 tiles goes from 24 to the left of their front corner to 48 to the right if they lie along y, and the other way round.
  assert.deepEqual(reach(60, 50, [1, 2]), [-24, 36, 50, 0]);
  assert.deepEqual(reach(72, 50, [2, 1]), [-48, 24, 50, 0]);
  assert.deepEqual(reach(80, 50, [2, 1]), [-52, 28, 50, 0]);
  assert.deepEqual(reach(90, 99, [2, 2]), [-48, 42, 99, 0]);
  assert.deepEqual(reach(148, 120, [3, 3]), [-74, 74, 120, 0]);
});

test('it is the size on the screen that counts', () => {
  assert.deepEqual(reach(40, 40, [1, 1], [0.5, 0.5]), [-24, -4, 20, 0]);
  assert.deepEqual(reach(40, 40, [1, 1], [2, 1]), [-40, 40, 40, 0]);
  assert.deepEqual(reach(33, 40, [1, 1], [1.5, 1]), [-25, 24.5, 40, 0], '49.5 wide counts as 50');
  assert.deepEqual(reach(30, 60, [1, 1], [1, 1], 180), [-24, 6, 60, 0]);
  assert.deepEqual(reach(20, 60, [1, 1], [1, 1], 90), [-30, 30, 20, 0]);
  assert.deepEqual(reach(20, 40, [1, 1], [1, 1], -90), [-24, 16, 20, 0]);
});
