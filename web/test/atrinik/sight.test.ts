import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clear, remembered, SIGHT, type Spot } from '../../src/atrinik/sight.ts';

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

test('looking around asks once about each tile and sees the same', () => {
  // A pattern without any order in it, but the same each time.
  const some = (share: number) => (level: number, x: number, y: number) => Math.abs(Math.sin(level * 78.2 + x * 12.9 + y * 37.7) * 43758.5) % 1 < share;
  const plain = { opaque: some(0.12), ground: some(0.4) };
  const asked = new Map<string, number>();
  const count = (name: string, ask: (...at: Spot) => boolean) => (...at: Spot) => {
    asked.set(`${name} ${at}`, (asked.get(`${name} ${at}`) ?? 0) + 1);
    return ask(...at);
  };
  const known = remembered({ opaque: count('opaque', plain.opaque), ground: count('ground', plain.ground) }, 40, -7);
  let seen = 0;
  for (let level = -1; level <= 1; level += 1) for (let dy = -SIGHT; dy <= SIGHT; dy += 1) for (let dx = -SIGHT; dx <= SIGHT; dx += 1) {
    const to: Spot = [level, 40 + dx, dy - 7];
    const free = clear(plain, [0, 40, -7], to);
    assert.equal(clear(known, [0, 40, -7], to), free, `${to}`);
    if (free) seen += 1;
  }
  assert.ok(seen > 100 && seen < 3 * (2 * SIGHT + 1) ** 2 - 100);
  assert.equal(Math.max(...asked.values()), 1);
});

/** The rule on one level in its plainest form: every edge that the line crosses, in order. */
function plainly(opaque: (level: number, x: number, y: number) => boolean, dx: number, dy: number): boolean {
  const [across, down] = [Math.abs(dx), Math.abs(dy)];
  const crossings = [
    ...Array.from({ length: across }, (_, i) => ({ at: (2 * i + 1) * (down || 1), x: Math.sign(dx), y: 0 })),
    ...Array.from({ length: down }, (_, i) => ({ at: (2 * i + 1) * (across || 1), x: 0, y: Math.sign(dy) })),
  ].sort((a, b) => a.at - b.at);
  let [x, y] = [0, 0];
  for (let i = 0; i < crossings.length; i += 1) {
    const [one, two] = [crossings[i]!, crossings[i + 1]];
    if (two?.at === one.at) {
      if (opaque(0, x + one.x, y + one.y) && opaque(0, x + two.x, y + two.y)) return false;
      [x, y, i] = [x + two.x, y + two.y, i + 1];
    }
    [x, y] = [x + one.x, y + one.y];
    if ((x !== dx || y !== dy) && opaque(0, x, y)) return false;
  }
  return true;
}

test('on one level sight goes by the same rule as between levels', () => {
  const opaque = (_: number, x: number, y: number) => Math.abs(Math.sin(x * 12.9 + y * 78.2) * 43758.5) % 1 < 0.15;
  let seen = 0;
  for (let y = -SIGHT; y <= SIGHT; y += 1) for (let x = -SIGHT; x <= SIGHT; x += 1) {
    const free = plainly(opaque, x, y);
    assert.equal(clear({ opaque, ground: () => false }, [0, 0, 0], [0, x, y]), free, `${x} ${y}`);
    if (free) seen += 1;
  }
  assert.ok(seen > 50 && seen < 1000);
});
