import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { World } from '@seraphinastudios/tilewright-render';
import type { AnimationEntry } from '../src/assets/animations.ts';
import type { Outline, Sprite } from '../src/assets/art.ts';
import { EDGE, outline, points } from '../src/assets/outline.ts';
import { Cover } from '../src/world/cover.ts';
import { AT_ONCE, Finds, type Drawn, type Screen } from '../src/world/finds.ts';
import { HIDDEN } from '../src/world/look.ts';
import { tileKey, type MapObject, type MapState, type Tile } from '../src/world/map.ts';
import { Scene, type Placed } from '../src/world/scene.ts';
import { Mason } from '../src/world/walls.ts';
import { FakeWorld } from './fake-world.ts';

const [FLOOR, ITEM, WALL, LIVING] = [0, 2, 4, 5];
const object = (layer: number, more: Partial<MapObject> = {}): MapObject => ({ layer, face: 1, flags: 0, ...more });

/** A picture from rows of text, where a # is a pixel. */
const picture = (...rows: string[]) => {
  const rgba = new Uint8ClampedArray(rows.length * rows[0]!.length * 4);
  [...rows.join('')].forEach((each, at) => { if (each === '#') rgba.set([9, 9, 9, 255], at * 4); });
  return { width: rows[0]!.length, height: rows.length, rgba };
};

test('an outline runs right around a picture, light within dark, and leaves the picture itself out', () => {
  const { width, height, rgba } = outline(picture('#'));
  const rows = Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => {
    const at = (y * width + x) * 4;
    return rgba[at + 3] === 0 ? '.' : rgba[at]! > 128 ? 'o' : 'x';
  }).join(''));
  assert.deepEqual(rows, ['..x..', '.xox.', 'xo.ox', '.xox.', '..x..']);
});

test('points of a picture are on what can be seen of it, and few', () => {
  assert.deepEqual(points(picture('..', '.#')), [[1, 1]]);
  assert.deepEqual(points(picture('..')), []);
  const many = points(picture(...Array.from({ length: 40 }, () => '#'.repeat(40))));
  assert.equal(many.length, 24);
  assert.ok(many.some(([, y]) => y < 5) && many.some(([, y]) => y > 35));
});

/** Things of 10 by 10 pixels on a screen where a tile is 100 pixels. What `front` gives is in front there. */
function look(things: Placed[], front: (x: number, y: number) => Placed | undefined, fixed: (placed: Placed) => boolean | undefined = () => false) {
  const shown = new Map<number, boolean>();
  let doors: number[] = [];
  const art: Outline = { sprite: { frame: { x: 0, y: 0, width: 10 + 2 * EDGE, height: 10 + 2 * EDGE } } as Sprite, points: points(picture(...Array.from({ length: 10 }, () => '#'.repeat(10)))) };
  const all = [...things];
  const world: Drawn = {
    lying: () => all.filter(({ object: { layer } }) => layer !== LIVING), living: () => all.filter(({ object: { layer } }) => layer === LIVING),
    stand: (id) => {
      const thing = all.find((each) => each.id === id);
      return thing && { foot: { x: thing.x + 0.5, y: thing.y + 0.5, height: 0 }, offset: [0, 0], width: 10, height: 10 };
    },
    outline: () => art,
    reveal: (id, how) => { if (how) shown.set(id, how.outline !== undefined); else shown.delete(id); },
    solid: (ids) => (doors = [...ids]),
  };
  const finds = new Finds(world, fixed);
  const screen: Screen = { width: 1000, height: 1000, zoom: 1, place: ({ x, y }) => [x * 100, y * 100], pick: (x, y) => front(x, y) };
  finds.look(screen);
  return { shown, doors: () => doors, finds, screen, all };
}
const at = (id: number, x: number, y: number, what = object(ITEM), level = 0): Placed => ({ id, level, x, y, object: what });
const sword = at(1, 2, 2);

test('a thing behind a wall is shown, one in the open is not', () => {
  const wall = at(9, 3, 3, object(WALL));
  assert.deepEqual([...look([sword], () => wall).shown], [[1, true]]);
  assert.equal(look([sword], () => sword).shown.size, 0);
  assert.equal(look([sword], () => undefined).shown.size, 0);
});

test('only what is in front hides, and not other things or creatures', () => {
  const shown = (front: Placed) => look([sword], () => front).shown.size;
  assert.equal(shown(at(9, 1, 2, object(WALL))), 0, 'a wall behind it');
  assert.equal(shown(at(9, 2, 2, object(FLOOR))), 0, 'the ground under it');
  assert.equal(shown(at(9, 2, 2, object(WALL))), 1, 'a wall on its own tile');
  assert.equal(shown(at(9, 3, 3, object(ITEM))), 0, 'another thing');
  assert.equal(shown(at(9, 3, 3, object(LIVING))), 0, 'a creature');
  assert.equal(shown(at(9, 0, 0, object(FLOOR), 1)), 1, 'the floor above');
  assert.equal(shown(at(9, 3, 3, object(WALL), -1)), 0, 'something below');
});

test('what belongs to the place is never pointed out, and what may gets no outline', () => {
  const wall = at(9, 3, 3, object(WALL));
  assert.equal(look([sword], () => wall, () => true).shown.size, 0);
  assert.deepEqual([...look([sword], () => wall, () => undefined).shown], [[1, false]]);
});

test('more than half must be hidden, and what is half hidden stays as it was', () => {
  const wall = at(9, 3, 3, object(WALL));
  let edge = 244;
  const { shown, finds, screen } = look([sword], (x) => (x < edge ? wall : sword));
  assert.equal(shown.size, 0, 'nothing hidden');
  for (const [next, size] of [[247, 0], [250, 0], [253, 1], [250, 1], [247, 0]] as const) {
    edge = next;
    finds.look(screen);
    assert.equal(shown.size, size, `hidden up to ${next}`);
  }
});

test('a hidden thing can be pointed at, until it is gone', () => {
  const wall = at(9, 3, 3, object(WALL));
  const { shown, finds, screen, all } = look([sword], () => wall);
  assert.equal(finds.at(250, 245, wall, screen), 1);
  assert.equal(finds.at(300, 245, wall, screen), undefined, 'beside it');
  assert.equal(finds.at(250, 245, at(9, 3, 3, object(WALL, { door: true })), screen), 1, 'through a door');
  assert.equal(finds.at(250, 245, at(9, 0, 0, object(FLOOR), 1), screen), 1, 'through the floor above');
  assert.equal(finds.at(250, 245, at(9, 1, 1, object(WALL, { door: true })), screen), undefined, 'a door behind it');
  for (const other of [object(FLOOR), object(ITEM), object(LIVING), object(WALL, { exit: true })]) assert.equal(finds.at(250, 245, at(9, 3, 3, other), screen), undefined);
  all.pop();
  finds.look(screen);
  assert.equal(finds.at(250, 245, wall, screen), undefined);
  assert.equal(shown.size, 0);
});

test('somebody who shows through a wall can be pointed at there, but not through a door or beside a wall', () => {
  const rat = at(7, 2, 2, object(LIVING));
  const { finds, screen } = look([rat], () => undefined);
  const under = (front: Placed, x = 250, y = 245) => finds.at(x, y, front, screen);
  const wall = at(9, 3, 3, object(WALL));
  assert.equal(under(wall), 7);
  assert.equal(under(wall, 270), undefined, 'beside them');
  assert.equal(under(at(9, 1, 1, object(WALL))), undefined, 'the wall is behind them');
  assert.equal(under(at(9, 3, 3, object(FLOOR))), undefined);
  assert.equal(under(at(9, 3, 3, object(WALL, { door: true }))), undefined);
});

test('a door in front does not show through walls while something behind it does', () => {
  const { doors, finds, screen, all } = look([sword], () => at(9, 3, 3, object(WALL, { door: true })));
  assert.deepEqual(doors(), [9]);
  all.pop();
  finds.look(screen);
  assert.deepEqual(doors(), []);
});

test('many things are looked at a few at a time', () => {
  const things = Array.from({ length: 2 * AT_ONCE + 1 }, (_, i) => at(i + 1, 2, 2));
  const { shown, finds, screen } = look(things, () => at(99, 3, 3, object(WALL)));
  assert.equal(shown.size, AT_ONCE);
  assert.equal(finds.look(screen), false);
  assert.equal(finds.look(screen), true);
  assert.equal(shown.size, things.length);
  assert.equal(finds.look(screen), false, 'a new round');
});

/** A scene with these objects on the tile 1,1. `size` is how large the picture of a face is. */
function scene(objects: MapObject[], more: Partial<Tile> = {}, level = 0, size: (face: number) => [number, number] = () => [20, 20], animations: AnimationEntry[] = []) {
  const world = new FakeWorld();
  const sprite = (width: number, height = width) => ({ texture: { id: width } as never, frame: { x: 0, y: 0, width, height } });
  const line: Outline = { sprite: sprite(24), points: [] };
  const it = new Scene(world as unknown as World, { get: (face) => sprite(...size(face)), loading: () => false, outline: () => line, pieces: () => undefined, name: () => 'x' }, animations, new Cover(), new Mason((id) => ({ id }) as never));
  let first = true;
  const show = (objects: MapObject[], more: Partial<Tile> = {}) => {
    const tile: Tile = { height: 0, fog: false, light: [0, 0, 0, 0, 0, 0, 0], local: [0], occluder: { bits: 0, sides: 0, down: 0 }, objects: new Map(objects.map((each) => [each.layer, each])), ...more };
    const state = {
      generation: 1, info: { name: '', music: '', weather: '', region: '', regionId: '', path: '' }, width: 17, height: 17,
      player: { x: 0, y: 0, level: 0, subLayer: 0 }, position: [0, 0], levels: new Map([[0, new Map()], [level, new Map([[tileKey(1, 1), tile]])]]),
    } as unknown as MapState;
    it.apply({ state, reset: first, changed: new Map([[level, new Set([tileKey(1, 1)])]]), hits: [] }, new Set(), 0);
    first = false;
  };
  show(objects, more);
  return { it, world, show, line };
}

test('only things in sight on the player\'s level can be found', () => {
  const lying = (...args: Parameters<typeof scene>) => [...scene(...args).it.lying()].length;
  assert.equal(lying([object(FLOOR), object(ITEM), object(ITEM + 1), object(WALL), object(LIVING)]), 2);
  assert.equal(lying([object(ITEM)], { fog: true }), 0, 'remembered');
  assert.equal(lying([object(ITEM)], {}, 1), 0, 'on the floor above');
  assert.equal(lying([object(ITEM, { exit: true })]), 0, 'an exit shows by itself');
});

test('an outline is laid around a thing, comes and goes with it and cannot be pointed at', () => {
  const { it, world, show, line } = scene([object(ITEM)]);
  const [{ id }] = [...it.lying()] as [Placed];
  assert.deepEqual(it.stand(id), { foot: { x: 1.5, y: 1.5, height: 0 }, offset: [10 - 24, 0], width: 20, height: 20 });
  it.reveal(id, { outline: undefined });
  assert.deepEqual([world.objects.size, world.get(id)!['showThrough']], [1, HIDDEN.thing], 'no outline yet');
  it.reveal(id, { outline: line });
  it.reveal(id, { outline: line });
  assert.equal(world.objects.size, 2);
  const around = [...world.objects.values()].find((each) => each['id'] !== id)!;
  assert.deepEqual([around['z'], around['showThrough'], around['pickable'], around['tile']], [0, 1, false, [1, 1]]);
  assert.deepEqual([world.get(id)!['pivot'], around['pivot']], [[24, 20], [24 + EDGE, 20 + EDGE]], 'the same point of both is in the same place');
  it.reveal(id, undefined);
  assert.deepEqual([world.objects.size, world.get(id)!['showThrough']], [1, 0]);
  it.reveal(id, { outline: line });
  show([]);
  assert.ok([...world.objects.values()].every((each) => each['frame'].width === 20), 'no outline of what is gone');
  assert.equal([...it.lying()].length, 0);
});

test('an outline fits things that are drawn larger or beside their tile', () => {
  const { it, world, line } = scene([object(ITEM, { align: 18, zoom: [200, 200] })]);
  const [{ id }] = [...it.lying()] as [Placed];
  assert.deepEqual(it.stand(id), { foot: { x: 1.5, y: 1.5, height: 0 }, offset: [20 - 24 + 18, 0], width: 40, height: 40 });
  it.reveal(id, { outline: line });
  const around = [...world.objects.values()].find((each) => each['id'] !== id)!;
  assert.deepEqual([around['z'], around['scale'], around['offset'], around['pivot']], [0, [2, 2], [18, 0], [12 + EDGE, 20 + EDGE]]);
});

test('an outline fits things that are turned, larger than a tile or animated', () => {
  const around = (...args: Parameters<typeof scene>) => {
    const { it, world, line } = scene(...args);
    const [{ id }] = [...it.lying()] as [Placed];
    const stand = it.stand(id)!;
    it.reveal(id, { outline: line });
    return { stand, thing: world.get(id)!, line: [...world.objects.values()].find((each) => each['id'] !== id)! };
  };
  // 60 wide and 20 high on the screen, so on the middle of the tile.
  const turned = around([object(ITEM, { rotate: 90 })], {}, 0, () => [20, 60]);
  assert.deepEqual([turned.thing['pivot'], turned.line['pivot'], turned.thing['rotation'], turned.line['rotation']], [[10, 40], [10 + EDGE, 40 + EDGE], -90, -90]);
  assert.deepEqual(turned.stand.offset, [0, 20]);
  // Two tiles wide.
  const large = around([object(ITEM, { part: 0x20 })]);
  assert.deepEqual([large.line['footprint'], large.line['pivot']], [[2, 1], [48 + EDGE, 20 + EDGE]]);
  // The first frame counts, not the wider one after it.
  const frames: AnimationEntry = { name: 'a', facings: 1, faces: [33, 60] };
  const moving = around([object(ITEM, { animated: { speed: 1, direction: 0, flags: 0, state: 0 } })], {}, 0, (face) => [face, 20], [frames, frames]);
  assert.deepEqual([moving.stand.offset, moving.line['pivot']], [[-7.5, 0], [24 + EDGE, 20 + EDGE]]);
});

test('both halves of a door change, and a flat one never', () => {
  const { it, world } = scene([object(WALL, { door: true, double: true }), object(FLOOR, { door: true })]);
  const flat = [...world.objects.values()].find((each) => each['anchor'] === 'ground')!;
  const standing = () => [...world.objects.values()].filter((each) => each['anchor'] === 'standing');
  assert.equal(standing().length, 2);
  const all = new Set([...world.objects.keys()].filter((id) => it.find(id)));
  it.solid(all);
  assert.deepEqual(standing().map((each) => each['showThrough']), [0, 0]);
  it.solid(new Set());
  assert.deepEqual(standing().map((each) => each['showThrough']), [HIDDEN.door, HIDDEN.door]);
  assert.equal(world.get(flat['id'])!['showThrough'], undefined);
});

test('doors show through walls again once nothing is behind them', () => {
  const { it, world, show } = scene([object(WALL, { door: true })]);
  const [id] = [...world.objects.keys()] as [number];
  it.solid(new Set([id]));
  assert.equal(world.get(id)!['showThrough'], 0);
  it.solid(new Set());
  assert.equal(world.get(id)!['showThrough'], HIDDEN.door);
  it.solid(new Set([id]));
  show([]);
  it.solid(new Set());
});
