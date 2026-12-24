import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Chart, leads } from '../src/world/chart.ts';
import { tileKey, type MapObject, type MapState, type Tile } from '../src/classic/world/map.ts';
import { tileColor } from '../src/world/minimap.ts';

const object = (layer: number, more: Partial<MapObject> = {}): MapObject => ({ layer, face: 1, flags: 0, ...more });
const tile = (objects: MapObject[], fog = false): Tile =>
  ({ height: 0, fog, light: [0], local: [0], occluder: { bits: 0, sides: 0, down: 0 }, objects: new Map(objects.map((each) => [each.layer, each])) });
const floor = tile([object(0)]);

/** The player on a map whose corner is at `corner`, with tiles at world coordinates. */
function at(path: string, [x, y]: [number, number], tiles: [number, number, Tile][], { generation = 1, corner = [0, 0], level = 0, on = level }: { generation?: number; corner?: [number, number]; level?: number; on?: number } = {}): MapState {
  return {
    generation, info: { path }, width: 5, height: 5, position: [x - corner[0], y - corner[1]], player: { x, y, level, subLayer: 0 },
    levels: new Map([[on, new Map(tiles.map(([x, y, each]) => [tileKey(x, y), each]))]]),
  } as unknown as MapState;
}
const known = (chart: Chart, state: MapState) => [...chart.tiles(state)].map(([x, y]) => `${x},${y}`).sort();

test('only what is in sight on the own level is charted, and it stays', () => {
  const chart = new Chart();
  chart.note(at('/a', [0, 0], [[0, 0, floor], [1, 0, tile([object(0)], true)], [2, 0, tile([])], [9, 0, floor]]));
  chart.note(at('/a', [0, 0], [[0, 1, floor]], { on: 1 }));
  const here = at('/a', [1, 0], []);
  chart.note(here);
  assert.deepEqual(known(chart, here), ['0,0'], 'not what is remembered, empty, beyond the view or on another level');
  const { version } = chart;
  chart.note(at('/a', [0, 0], [[0, 0, floor]]));
  assert.equal(chart.version, version, 'nothing new');
});

test('walking onto the next map goes on, and levels are apart', () => {
  const chart = new Chart();
  chart.note(at('/a', [0, 0], [[0, 0, floor]]));
  const next = at('/b', [-3, 0], [[-3, 0, floor]], { corner: [-24, 0] });
  chart.note(next);
  assert.deepEqual(known(chart, next), ['-3,0', '0,0']);
  const above = at('/a_1', [-3, 0], [[-3, 1, floor]], { level: 1 });
  chart.note(above);
  assert.deepEqual(known(chart, above), ['-3,1']);
});

test('a place is found again by its map, wherever its coordinates begin now', () => {
  const chart = new Chart();
  chart.note(at('/cave', [2, 2], [[2, 2, floor]]));
  const town = at('/town', [0, 0], [[0, 0, floor]], { generation: 2 });
  chart.note(town);
  assert.deepEqual(known(chart, town), ['0,0']);
  const back = at('/cave', [13, 13], [[13, 13, floor]], { generation: 3, corner: [10, 10], level: 4 });
  chart.note(back);
  assert.deepEqual(known(chart, back), ['12,12', '13,13']);
  // A new connection counts anew.
  chart.restart();
  const again = at('/town', [1, 0], [[1, 0, floor]], { generation: 3 });
  chart.note(again);
  assert.deepEqual(known(chart, again), ['0,0', '1,0']);
});

test('two places that turn out to be joined become one', () => {
  const chart = new Chart();
  chart.note(at('/a', [0, 0], [[0, 0, floor]]));
  chart.note(at('/b', [5, 5], [[5, 5, floor], [6, 5, floor]], { generation: 2 }));
  // From b on foot to a, whose corner is 24 tiles to the left.
  const now = at('/a', [-1, 5], [[-1, 5, floor]], { generation: 2, corner: [-24, 0] });
  chart.note(now);
  assert.deepEqual(known(chart, now), ['-1,5', '-24,0', '5,5', '6,5']);
  const back = at('/b', [100, 0], [], { generation: 3, corner: [100, 0] });
  chart.note(back);
  assert.deepEqual(known(chart, back), ['105,5', '106,5', '76,0', '99,5'], 'both maps know the way');
});

test('places without a name are not taken for each other', () => {
  const chart = new Chart();
  chart.note(at('', [0, 0], [[0, 0, floor]]));
  const other = at('', [1, 0], [[1, 0, floor]], { generation: 2 });
  chart.note(other);
  assert.deepEqual(known(chart, other), ['1,0']);
});

test('too much is forgotten, old places first and then what is far', () => {
  const chart = new Chart();
  chart.note(at('/old', [0, 0], [[0, 0, floor]]));
  const many = (from: number) => Array.from({ length: 151 * 201 }, (_, i): [number, number, Tile] => [from + (i % 151), Math.floor(i / 151) - 100, floor]);
  const wide = (x: number) => ({ ...at('/new', [x, 0], many(x - 75), { generation: 2 }), width: 151, height: 201 });
  chart.note(wide(0));
  chart.note(wide(151));
  assert.equal(known(chart, wide(151)).length, 101 * 201 + 75 * 201);
  const far = at('/new', [0, 0], [], { generation: 2 });
  chart.note(far);
  assert.ok(known(chart, far).every((each) => Number(each.split(',')[0]) >= 51), 'what was far is gone');
  const old = at('/old', [0, 0], [], { generation: 3 });
  chart.note(old);
  assert.deepEqual(known(chart, old), []);
});

test('the place visited last stays longest, and only what is near shows', () => {
  const chart = new Chart();
  const lots = (path: string, generation: number) => ({ ...at(path, [0, 0], Array.from({ length: 25_000 }, (_, i): [number, number, Tile] => [(i % 250) - 125, Math.floor(i / 250) - 50, floor]), { generation }), width: 251, height: 101 });
  chart.note(lots('/town', 1));
  chart.note(lots('/one', 2));
  chart.note(at('/town', [0, 0], [], { generation: 3 }));
  chart.note(lots('/two', 4));
  assert.equal(known(chart, lots('/two', 4)).length, 201 * 100);
  const town = at('/town', [0, 0], [], { generation: 5 });
  chart.note(town);
  assert.equal(known(chart, town).length, 201 * 100);
  const one = at('/one', [0, 0], [], { generation: 6 });
  chart.note(one);
  assert.deepEqual(known(chart, one), []);
});

test('other levels go when there is too much', () => {
  const chart = new Chart();
  const lots = (level: number) => ({ ...at('/tower', [0, 0], Array.from({ length: 25_000 }, (_, i): [number, number, Tile] => [(i % 250) - 125, Math.floor(i / 250) - 50, floor]), { level }), width: 251, height: 101 });
  for (const level of [0, 1, 2]) chart.note(lots(level));
  assert.equal(known(chart, lots(2)).length, 201 * 100);
  assert.equal(known(chart, at('/tower', [0, 0], [])).length, 0);
});

test('dungeons that the server makes anew are not kept over a new connection', () => {
  const chart = new Chart();
  chart.note(at('/random/0', [0, 0], [[0, 0, floor]]));
  chart.restart();
  const anew = at('/random/0', [1, 0], [[1, 0, floor]]);
  chart.note(anew);
  assert.deepEqual(known(chart, anew), ['1,0']);
});

test('ways out are told, and tiles with nothing to see have no colour', () => {
  assert.ok(leads(tile([object(0), object(4, { exit: true })])));
  assert.ok(!leads(tile([object(0), object(4, { door: true })])));
  assert.equal(tileColor(tile([object(5)]), () => undefined), undefined);
  assert.equal(tileColor(floor, () => ({ red: 1, green: 2, blue: 3, cover: 1 }))?.join(), '1,2,3');
});
