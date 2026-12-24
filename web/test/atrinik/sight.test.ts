import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clear, type Spot } from '../../src/atrinik/sight.ts';

/** Walls and ground by level, x and y. */
const grid = (walls: readonly Spot[], ground: readonly Spot[] = []) => {
  const has = (list: readonly Spot[]) => (...at: Spot) => list.some((spot) => spot.join() === at.join());
  return { opaque: has(walls), ground: has(ground) };
};

test('a wall hides what is behind it, but not itself or the player', () => {
  const wall = grid([[0, 2, 0]]);
  assert.ok(clear(wall, [0, 0, 0], [0, 2, 0]));
  assert.ok(clear(wall, [0, 2, 0], [0, 5, 0]), 'from a doorway');
  assert.ok(!clear(wall, [0, 0, 0], [0, 3, 0]));
  assert.ok(!clear(wall, [0, 3, 0], [0, 0, 0]));
});

test('a line passes one corner, and not between two', () => {
  assert.ok(clear(grid([[0, 1, 0]]), [0, 0, 0], [0, 1, 1]));
  assert.ok(!clear(grid([[0, 1, 0], [0, 0, 1]]), [0, 0, 0], [0, 1, 1]));
});

test('ground hides the level below it, unless a line leads past it', () => {
  assert.ok(clear(grid([]), [0, 0, 0], [1, 4, 0]));
  assert.ok(!clear(grid([], [[1, 2, 0]]), [0, 0, 0], [1, 4, 0]));
  assert.ok(!clear(grid([], [[1, 0, 0]]), [0, 0, 0], [1, 0, 0]));
  assert.ok(clear(grid([], [[0, 0, 0]]), [0, 0, 0], [1, 0, 0]), 'its own ground does not');
});

test('at a corner between levels the steps may come in any order', () => {
  // One way leads aside, up and aside again. These are among the lines on which a simpler rule went wrong.
  const walls: Spot[] = [[0, 0, 1], [1, 1, 0]];
  assert.ok(clear(grid(walls, [[1, 1, 0], [1, 0, 1]]), [0, 0, 0], [1, 1, 1]), 'along the ground first');
  assert.ok(!clear(grid(walls, [[1, 0, 0], [1, 1, 0], [1, 1, 1]]), [0, 0, 0], [1, 1, 1]), 'but the higher level must be open somewhere');
});
