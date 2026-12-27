import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Cover, type Structure, type Structured } from '../src/world/cover.ts';
import { Grid } from '../src/world/grid.ts';
import type { MapState } from '../src/world/map.ts';

/** Whole maps that tell something of some places, and count how often they are asked. */
function maps(isFinal: boolean) {
  const told = new Map<string, number>();
  const it = { whole: true, version: 0, isFinal, asked: 0, told, height: () => undefined, stops: (level: number, x: number, y: number) => { it.asked += 1; return told.get(`${level} ${x >> 3} ${y >> 3}`); } };
  return it satisfies Structured & Record<string, unknown>;
}
const at = (x: number, y: number, level = 0) => ({ generation: 1, width: 17, height: 17, player: { x, y, level, subLayer: 0 } }) as MapState;
const shown = (stops: (x: number, y: number) => number): Structure => ({
  skies: new Map(), levels: [{ depth: 0, cells: Array.from({ length: 17 * 17 }, (_, at) => ({ x: at % 17, y: Math.floor(at / 17), stops: stops(at % 17, Math.floor(at / 17)) })) }],
});

test('roofs are the same as if whole maps were asked anew each time, while pieces arrive and the player walks', () => {
  let seed = 7;
  const chance = (below: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 2 ** 32) * below); };
  for (const isFinal of [true, false]) {
    const [given, grid] = [maps(isFinal), new Grid()];
    const kept = new Cover(given);
    const before: [Structure, MapState][] = [];
    let [x, y] = [0, 0];
    for (let step = 0; step < 150; step += 1) {
      [x, y] = [x + chance(5) - 2, y + chance(5) - 2];
      const spot = `${chance(2)} ${(x >> 3) + chance(9) - 4} ${(y >> 3) + chance(9) - 4}`;
      // Something else on known ground is always another version; what was not known yet may come without one, unless the maps say that it does not.
      if (chance(3) === 0 && (chance(2) === 0 || (!isFinal && !given.told.has(spot)))) {
        const isNew = !given.told.has(spot);
        given.told.set(spot, chance(2) * 255);
        if (isFinal || !isNew) given.version += 1;
      }
      const state = at(x, y);
      const roofs = chance(256);
      const structure = shown((column, row) => (((column + x) * (row + y)) & 3 ? 0 : roofs));
      before.push([structure, state]);
      const asked = new Cover({ ...given, isFinal: false, version: -1 });
      for (const [one, there] of before) asked.apply(one, there);
      kept.apply(structure, state);
      grid.follow(state);
      const walls = new Set([chance(grid.size), chance(grid.size)]);
      for (const level of [0, 1]) assert.ok(Buffer.from(kept.spread(level, grid, 0, walls)).equals(Buffer.from(asked.spread(level, grid, 0, walls))), `step ${step}, level ${level}`);
    }
  }
});

test('whole maps that stay as they are are asked once for each place of the grid', () => {
  for (const [isFinal, times] of [[true, 1], [false, 3]] as const) {
    const [given, grid] = [maps(isFinal), new Grid()];
    given.told.set('0 0 0', 0);
    const cover = new Cover(given);
    grid.follow(at(0, 0));
    for (let i = 0; i < 3; i += 1) cover.spread(0, grid, 0);
    assert.equal(given.asked, times * grid.size);
    given.version += 1;
    cover.spread(0, grid, 0);
    assert.equal(given.asked, (times + 1) * grid.size);
  }
});

test('whole maps count before the server, and nothing of what they told stays changed', () => {
  const [given, grid] = [maps(true), new Grid()];
  given.told.set('0 0 0', 255);
  const cover = new Cover(given);
  const all = (depth: number, stops: number): Structure => ({ skies: new Map(), levels: [{ ...shown(() => stops).levels[0]!, depth }] });
  const told = (level: number, player: number, x = 0) => cover.spread(level, grid, player)[grid.index(x, 0)];
  grid.follow(at(0, 0));
  cover.apply(all(0, 0), at(0, 0));
  assert.deepEqual([told(0, 0), told(0, 0, -1)], [255, 0], 'the server counts only where no map tells');
  assert.deepEqual([told(1, 0), told(1, 1), told(1, 0)], [0, 255, 0], 'unknown is open above the player, and covered on the own level');
  cover.apply(all(1, 255), at(0, 0));
  assert.equal(told(1, 0), 255);
  cover.apply(undefined, { ...at(0, 0), generation: 2 });
  assert.equal(told(1, 0), 0, 'what the server told is forgotten with the map');
});
