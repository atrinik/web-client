import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rock, ROCK } from '../src/assets/rock.ts';
import { Quarry, rockOf, type Rock } from '../src/world/rocks.ts';

const NAMES: Record<string, string> = {
  0: '.101', 1: '.111', 2: '.121', 3: '.131', 4: '.141', 5: '.151', 6: '.161', 7: '.171', 8: '.181', a: 'b.121', b: 'b.141', c: 'b.161',
};
/** A cave with a corner in it, as the maps lay its walls: `.` is floor, or rock that cannot be seen. */
const CAVE = [
  '8111a',
  '7...3',
  '7.0b.',
  'c23..',
  '.c...',
];
const at = (x: number, y: number): Rock | undefined => rockOf(`wall_cave1${NAMES[CAVE[y]?.[x] ?? '.']}`);
const quarry = () => new Quarry((name) => ({ id: name }) as never);
const drawn = (x: number, y: number, near = (dx: number, dy: number) => at(x + dx, y + dy)) => quarry().rock(at(x, y)!, x, y, near);
/** The heights along one side of a tile, without those beyond its corners. */
const along = (heights: readonly number[], side: 'west' | 'east' | 'north' | 'south') =>
  [1, 2, 3].map((i) => heights[side === 'west' ? i * 5 + 1 : side === 'east' ? i * 5 + 3 : side === 'north' ? 5 + i : 15 + i]!);

test('the names of the pieces say which corners are high', () => {
  assert.deepEqual(rockOf('wall_cave1.111'), [1, 1, 0, 0]);
  assert.deepEqual(rockOf('wall_cave1b.121'), [1, 1, 1, 0]);
  for (const name of ['', 'wall_cave1.191', 'wall_cave1b.111', 'wall_cave2_n1.101', 'wall_cave1.1111', 'xwall_cave1.111', 'wall_cave1.constructor']) assert.equal(rockOf(name), undefined, name);
});

test('pieces of rock meet without a gap, and look like one surface', () => {
  let count = 0;
  for (let y = 0; y < CAVE.length; y += 1) for (let x = 0; x < CAVE[0]!.length; x += 1) {
    if (!at(x, y)) continue;
    const own = drawn(x, y).shapes[0]!.heights;
    for (const [dx, dy, side, other] of [[1, 0, 'east', 'west'], [0, 1, 'south', 'north']] as const) {
      if (!at(x + dx, y + dy)) continue;
      const next = drawn(x + dx, y + dy).shapes[0]!.heights;
      assert.deepEqual(along(own, side), along(next, other), `${x},${y} ${side}`);
      // What is beyond the edge is what the neighbour has there.
      if (side === 'east') assert.deepEqual([1, 2, 3].map((j) => own[j * 5 + 4]), [1, 2, 3].map((j) => next[j * 5 + 2]));
      count += 1;
    }
  }
  assert.ok(count >= 12);
});

test('rock is flat at its foot, and never below it', () => {
  const { shapes: [mound] } = drawn(1, 0);
  assert.deepEqual(along(mound!.heights, 'south'), [0, 0, 0]);
  assert.ok(along(mound!.heights, 'north').every((up) => up >= 24 && up <= 30));
  for (const end of Object.values(NAMES)) for (const up of quarry().rock(rockOf(`wall_cave1${end}`)!, 5, -9, () => undefined).shapes[0]!.heights) assert.ok(up >= 0 && up <= 30);
});

test('rock that ends high towards the viewer has a side there', () => {
  const sides = (faces: readonly { normal?: readonly number[] }[]) => new Set(faces.map(({ normal }) => (normal![0] === 1 ? 'east' : 'south')));
  // Rock on the east of a room is high on the side away from it, where nothing more is seen.
  assert.deepEqual(sides(drawn(4, 1).faces), new Set(['east', 'south']));
  assert.deepEqual(drawn(4, 1, (dx, dy) => (dx === 0 && dy === 0 ? at(4, 1) : dx === 0 && dy === 1 ? [0, 1, 1, 0] : undefined)).faces.length, 2, 'the next piece hides one of them');
  assert.deepEqual(drawn(1, 0).faces, [], 'and slopes towards the viewer have none');
  for (const face of drawn(4, 1).faces) for (const [, , up] of face.corners) assert.ok(up >= 0);
});

test('no ground shows at the top of rock, or below its sides', () => {
  let crests = 0;
  for (let x = -20; x < 20; x += 1) for (const up of along(quarry().rock([1, 1, 0, 0], x, 3, () => undefined).shapes[0]!.heights, 'north')) {
    assert.ok(up >= 24, 'ground that is a step higher starts behind it');
    if (up > 25) crests += 1;
  }
  assert.ok(crests > 20, 'and it is still uneven');
  // Both sides of an outer corner stand out from the tile, and meet.
  const feet = quarry().rock([0, 1, 1, 1], 5, 5, () => undefined).faces.map(({ corners, normal }) => ({ east: normal![0] === 1, low: corners.filter(([, , up]) => up === 0) }));
  for (const { east, low } of feet) for (const [u, v] of low) assert.ok((east ? u : v) > 1);
  const [south, east] = [false, true].map((way) => feet.filter((each) => each.east === way).flatMap(({ low }) => low).filter(([u, v]) => u > 1 && v > 1));
  assert.ok(south!.length > 0);
  assert.deepEqual(south![0], east![0]);
  // Alone, a side does not stand out past its end.
  for (const { corners } of quarry().rock([0, 0, 1, 1], 5, 5, (dx, dy) => (dx === 1 && dy === 0 ? [0, 0, 1, 1] : undefined)).faces) for (const [u] of corners) assert.ok(u <= 1);
});

test('the art of the sides stays within the rock', () => {
  for (const end of Object.values(NAMES)) for (const [x, y] of [[0, 0], [23, 23], [-40, 7], [7, -40], [500, 3]] as const) {
    for (const { uvs } of quarry().rock(rockOf(`wall_cave1${end}`)!, x, y, () => undefined).faces) assert.ok(uvs.flat().every((value) => value >= 0 && value <= 1), `${end} at ${x},${y}`);
  }
});

test('rock looks the same in every browser, and repeats', () => {
  const art = rock(8);
  assert.deepEqual(art, rock(8));
  assert.deepEqual([art.width, art.height], [ROCK.across + ROCK.margin[0], ROCK.down + ROCK.margin[1]]);
  const point = (x: number, y: number) => [...art.rgba.subarray((y * art.width + x) * 4, (y * art.width + x) * 4 + 4)];
  assert.deepEqual(point(5, 7), point(5 + ROCK.across, 7 + ROCK.down));
  let sum = 0;
  for (let each = 0; each < art.rgba.length; each += 4) {
    if (art.rgba[each + 3] !== 255) assert.fail('a hole in the rock');
    sum += art.rgba[each + 1]!;
  }
  assert.ok(Math.abs(sum / (art.rgba.length / 4) - 102) < 3);
});
