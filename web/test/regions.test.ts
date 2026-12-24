import assert from 'node:assert/strict';
import { test } from 'node:test';
import { average, Colors, type Color } from '../src/assets/colors.ts';
import { parseRegion, Uncovered } from '../src/assets/region.ts';
import { tileKey, type MapObject, type MapState, type Tile } from '../src/world/map.ts';
import { paint, RADIUS, SIDE } from '../src/world/minimap.ts';

const DEF = `pixel_size 3
map_size_x 24
map_size_y 24
map 48 0 /w/world_2_1_-1 cave,world
map 0 0 /w/world_1_1_-1
map 0 0 /w/world_1_1_-2
map 0 0 /w/world_1_1_-1
label 4b 6 town [font=serif 14]Two\\nTowns[/font]
label 4b 6 town [font=serif 14]Two\\nTowns[/font]
tooltip 0 0 6 6 smith The smith.
tooltip 6c 6 6 6 inn The inn.
t_outline #ff0000 2
tooltip 0 0 6 ffffffee broken Nothing.
`;

test('the description of a region is read', () => {
  const region = parseRegion(DEF);
  assert.equal(region.pixel, 3);
  assert.deepEqual([...region.maps], [['/w/world_2_1_-1', { x: 72, y: 0 }], ['/w/world_1_1_-1', { x: 0, y: 0 }], ['/w/world_1_1_-2', { x: 0, y: 0 }]]);
  assert.deepEqual([...region.ground], ['/w/world_2_1_-1', '/w/world_1_1_-1']);
  assert.deepEqual(region.labels, [{ x: 75, y: 6, text: 'Two\nTowns' }]);
  assert.deepEqual(region.places.map(({ text, x, width }) => [text, x, width]), [['The smith.', 0, 6], ['The inn.', 108, 6]]);
  assert.throws(() => parseRegion('map 0 0 /a'), /invalid/);
  assert.throws(() => parseRegion('pixel_size 3\nmap 0 zz /a'), /invalid/);
});

test('only what was seen is uncovered, names included', () => {
  const region = parseRegion(DEF);
  const seen = (paths: Record<string, number>) => new Uncovered(region, 144, 72, (path) => {
    const at = paths[path];
    if (at === undefined) return undefined;
    const bits = new Uint8Array(72);
    bits[at >> 3] = 1 << (at & 7);
    return { width: 24, height: 24, bits };
  });
  const none = seen({ '/w/world_1_1_-2': 0 });
  assert.deepEqual([none.box, none.labels, none.places, none.cells.some((cell) => cell !== 0)], [undefined, [], [], false], 'another floor shows nothing');
  const smith = seen({ '/w/world_1_1_-1': 25 });
  assert.deepEqual(smith.box, { left: 3, top: 3, right: 6, bottom: 6 });
  assert.deepEqual([smith.columns, smith.rows, smith.cells.indexOf(255), smith.cells.filter((cell) => cell !== 0).length], [48, 24, 49, 1]);
  assert.deepEqual([smith.labels, smith.places.map(({ text }) => text)], [[], ['The smith.']]);
  const town = seen({ '/w/world_2_1_-1': 24 + 2 });
  assert.deepEqual([town.labels.length, town.places], [1, []]);
  const whole = new Uncovered(region, 144, 72);
  assert.deepEqual([whole.box, whole.labels.length, whole.places.length], [{ left: 0, top: 0, right: 144, bottom: 72 }, 1, 2]);
});

test('colours are those of the opaque pixels', () => {
  const rgba = new Uint8Array(8 * 4 * 4);
  for (let y = 0; y < 4; y += 1) for (let x = 4; x < 8; x += 1) rgba.set([200, 100, 50, x < 6 ? 255 : 0], (y * 8 + x) * 4);
  const pixels = { width: 8, height: 4, rgba };
  assert.deepEqual(average(pixels, 4, 0, 4, 4), { red: 200, green: 100, blue: 50, cover: 8 / 576 });
  assert.deepEqual(average(pixels, 0, 0, 4, 4), { red: 0, green: 0, blue: 0, cover: 0 });
  const colors = new Colors([{ name: 'a', size: 1, crc: 5 }, { name: 'b', size: 1, crc: 6 }], {
    schema: '', atlases: [{ file: 'one', width: 8, height: 4 }], faces: { a: [5, 0, 4, 0, 4, 4], b: [7, 0, 4, 0, 4, 4] },
  });
  colors.atlas('one', pixels);
  assert.deepEqual([colors.get(0)?.red, colors.get(1), colors.changed.value], [200, undefined, 1], 'another file of the same name is no source');
});

test('the small map shows the ground, walls and ways out around the player', () => {
  const object = (layer: number, face: number, more: Partial<MapObject> = {}): [number, MapObject] => [layer, { layer, face, flags: 0, ...more }];
  const tile = (objects: [number, MapObject][], fog = false) => ({ fog, objects: new Map(objects) }) as unknown as Tile;
  const level = new Map([
    [tileKey(100, 50), tile([object(0, 1)])],
    [tileKey(101, 50), tile([object(0, 1)], true)],
    [tileKey(100, 51), tile([object(0, 1), object(4, 2)])],
    [tileKey(99, 50), tile([object(0, 1), object(4, 2, { door: true })])],
    [tileKey(100, 49), tile([object(0, 1, { exit: true })])],
    [tileKey(98, 50), tile([object(7, 2, { roof: true })])],
    [tileKey(100 + RADIUS + 1, 50), tile([object(0, 1)])],
  ]);
  const state = { player: { x: 100, y: 50, level: 2 }, levels: new Map([[2, level]]) } as unknown as MapState;
  const colors: Record<number, Color> = { 1: { red: 100, green: 80, blue: 60, cover: 1 }, 2: { red: 0, green: 0, blue: 0, cover: 0.1 } };
  const pixels = paint(state, ({ face }) => colors[face]);
  const at = (dx: number, dy: number) => [...pixels.subarray(((dy + RADIUS) * SIDE + dx + RADIUS) * 4).subarray(0, 4)];
  assert.deepEqual(at(0, 0), [100, 80, 60, 255]);
  assert.deepEqual(at(1, 0), [55, 44, 33, 255], 'darker when remembered');
  assert.deepEqual(at(0, 1), [76, 76, 76, 255], 'a wall hides the ground and is lighter than its art');
  assert.deepEqual([at(-1, 0), at(0, -1)], [[214, 150, 84, 255], [255, 214, 90, 255]]);
  const known = new WeakMap();
  for (let time = 0; time < 2; time += 1) assert.deepEqual(paint(state, ({ face }) => (time === 0 ? colors[face] : assert.fail('asked again')), known), pixels);
  assert.deepEqual([at(-2, 0)[3], at(5, 5)[3], pixels.filter((value, i) => i % 4 === 3 && value > 0).length], [0, 0, 5]);
});
