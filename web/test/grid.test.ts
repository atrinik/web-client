import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Grid, Sent } from '../src/world/grid.ts';
import { tileKey, type Level, type MapState, type Tile } from '../src/world/map.ts';

const grid = new Grid();
grid.follow({ player: { x: 100, y: 200 } } as MapState);
const tiles = (...spots: readonly (readonly [number, number])[]): Level => new Map(spots.map(([x, y]) => [tileKey(x, y), {} as Tile]));

test('a level is sent with the tiles around it, and nothing beyond the grid', () => {
  assert.deepEqual(grid.part(tiles([100, 200], [103, 201])), { origin: [95, 195], width: 14, height: 12 });
  const { origin: [left, top], width, height } = grid.place;
  assert.deepEqual(grid.part(tiles([left, top], [left + width - 1, top + height - 1])), grid.place);
  const none = grid.part(tiles());
  assert.equal(none.width * none.height, 0);
});

test('empty tiles take the most of their neighbours, for each colour, and not further', () => {
  const values = new Uint8Array(grid.size * 3);
  const put = (x: number, y: number, ...color: number[]) => values.set(color, grid.index(x, y) * 3);
  put(100, 200, 10, 60, 5);
  put(102, 200, 40, 20, 5);
  const part = grid.part(tiles([100, 200], [102, 200]));
  const out = grid.spread(values, part, 3);
  const at = (x: number, y: number) => [...out.slice(((y - part.origin[1]) * part.width + x - part.origin[0]) * 3).slice(0, 3)];
  assert.deepEqual([at(100, 200), at(101, 200), at(99, 199), at(98, 200)], [[10, 60, 5], [40, 60, 5], [10, 60, 5], [0, 0, 0]]);
});

test('only marked tiles spread, and what is there stays', () => {
  const [values, from] = [new Uint8Array(grid.size), new Uint8Array(grid.size)];
  values[grid.index(100, 200)] = 9;
  values[grid.index(101, 200)] = 3;
  from[grid.index(101, 200)] = 1;
  const part = grid.part(tiles([100, 200], [101, 200]));
  const out = grid.spread(values, part, 1, from);
  const at = (x: number, y: number) => out[(y - part.origin[1]) * part.width + x - part.origin[0]];
  assert.deepEqual([at(99, 200), at(100, 200), at(101, 200), at(102, 200)], [0, 9, 3, 3]);
});

test('a single number that is another now is a change, wherever it is', () => {
  const sent = new Sent();
  for (const size of [1, 4, 7, 64]) {
    const values = new Uint8Array(size);
    assert.deepEqual([sent.changed(`${size}`, [1, null], values), sent.changed(`${size}`, [1, null], values.slice())], [true, false]);
    for (let at = 0; at < size; at += 1) {
      const next = values.slice();
      next[at] = 1;
      assert.deepEqual([sent.changed(`${size}`, [1, null], next), sent.changed(`${size}`, [1, null], values)], [true, true], `${at} of ${size}`);
    }
    assert.equal(sent.changed(`${size}`, [1, 0], values), true);
    assert.equal(sent.changed(`${size}`, [1, 0], new Uint8Array(size + 4)), true);
    // A part of something larger, which may begin anywhere.
    for (const from of [0, 1, 4]) assert.equal(sent.changed(`${size}`, [1, 0], new Uint8Array(size + 9).subarray(from, from + size + 4)), false);
    assert.equal(sent.changed(`${size}`, [1, 0], values), true, 'the same, but shorter');
  }
});
