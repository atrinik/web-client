import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LayerKind, tileKey, type MapObject, type Tile } from '../src/world/map.ts';
import { Shades, STEPS } from '../src/world/shades.ts';

const NAMES = ['grass.101', 'grass_mid.101', 'grass_dull.101', 'street.101', 'grass_odd.101'];
const tile = (name: string): Tile => ({
  height: 0, fog: false, light: [], local: [0], occluder: { bits: 0, sides: 0, down: 0 }, objects: new Map([[LayerKind.FLOOR, { layer: LayerKind.FLOOR, face: NAMES.indexOf(name), flags: 0 }]]),
});
const shades = () => new Shades(({ face }: MapObject) => (NAMES[face]!.startsWith('grass') ? NAMES[face] : undefined));
/** A strip of land along x, as the names say. */
const strip = (from: number, to: number, nameOf: (x: number) => string) => {
  const tiles = new Map<number, Tile>();
  for (let x = from; x < to; x += 1) for (let y = -8; y <= 8; y += 1) tiles.set(tileKey(x, y), tile(nameOf(x)));
  return tiles;
};
const along = (it: Shades, from: number, to: number) => Array.from({ length: to - from }, (_, at) => it.at(0, tileKey(from + at, 0)));

test('grass has the shade that its name says, and the fresh one without a word', () => {
  for (const [name, shade] of [['grass.101', 0], ['grass_odd.101', 0], ['grass_mid.101', STEPS / 2], ['grass_dull.101', STEPS]] as const) {
    const [it, tiles] = [shades(), strip(-6, 6, () => name)];
    it.mark(0, tiles, tiles.keys());
    assert.equal(it.at(0, tileKey(0, 0)), shade, name);
  }
});

test('a floor that was asked for before its map came gets its shade with that', () => {
  const [it, tiles] = [shades(), strip(-6, 6, () => 'grass_dull.101')];
  assert.equal(it.at(0, tileKey(0, 0)), 0);
  assert.deepEqual([...it.mark(0, tiles, tiles.keys())], [tileKey(0, 0)]);
  assert.equal(it.at(0, tileKey(0, 0)), STEPS);
});

test('one shade goes over into another one in small steps, over six to eight tiles', () => {
  const [it, tiles] = [shades(), strip(-12, 12, (x) => (x < 0 ? 'grass.101' : 'grass_mid.101'))];
  it.mark(0, tiles, tiles.keys());
  const all = along(it, -12, 12);
  for (let at = 1; at < all.length; at += 1) assert.ok(all[at]! >= all[at - 1]! && all[at]! - all[at - 1]! <= 2, all.join(' '));
  const changing = all.filter((each) => each > 0 && each < STEPS / 2).length;
  assert.ok(changing >= 5 && changing <= 8, all.join(' '));
  assert.deepEqual([all[0], all.at(-1)], [0, STEPS / 2]);
});

test('other ground between two shades does not count', () => {
  const [it, tiles] = [shades(), strip(-9, 9, (x) => (x === 0 ? 'street.101' : x < 0 ? 'grass.101' : 'grass_mid.101'))];
  it.mark(0, tiles, tiles.keys());
  assert.equal(it.at(0, tileKey(0, 0)), STEPS / 4);
});

test('a map that comes later changes the grass near to it, and tells where', () => {
  const nameOf = (x: number) => (x < 0 ? 'grass.101' : 'grass_mid.101');
  const [it, west] = [shades(), strip(-12, 0, nameOf)];
  assert.deepEqual([...it.mark(0, west, west.keys())], []);
  assert.deepEqual(along(it, -12, 0), Array(12).fill(0));
  const [all, east] = [strip(-12, 12, nameOf), strip(0, 12, nameOf)];
  const changed = it.mark(0, all, east.keys());
  assert.ok(changed.has(tileKey(-1, 0)) && !changed.has(tileKey(-8, 0)));
  const once = shades();
  once.mark(0, all, all.keys());
  assert.deepEqual(along(it, -12, 12), along(once, -12, 12), 'the same as if both had come at once');
});
