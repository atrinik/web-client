import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { World } from '@seraphinastudios/tilewright-render';
import { FakeWorld } from './fake-world.ts';
import type { AnimationEntry } from '../src/assets/animations.ts';
import { Cover, type Structure, type Structured } from '../src/world/cover.ts';
import { lamp, LIGHTING, serverLight } from '../src/world/look.ts';
import { tileKey, type MapObject, type MapState, type MapUpdate, type Tile } from '../src/world/map.ts';
import { Scene, type Sprites } from '../src/world/scene.ts';
import type { Outline, Pieces, Sprite } from '../src/assets/art.ts';
import { asShape, mason, MATERIALS } from './kinds-table.ts';
import { FADE_MS } from '../src/world/fades.ts';
import { LINES } from '../src/world/hidden.ts';
import { ZOOMS } from '../src/settings.ts';
import { Grid } from '../src/world/grid.ts';
import { fixed } from '../src/world/sky.ts';
import { Stage } from '../src/world/magic/stage.ts';
import type { At, Lasting, Magic } from '../src/world/magic/magic.ts';
import { Weather } from '../src/world/magic/weather.ts';
import { WATERS } from '../src/assets/shore.ts';
import { Soils } from '../src/assets/soils.ts';
import { Waters } from '../src/assets/waters.ts';
import { LAND, Land } from '../src/world/land.ts';

const object = (layer: number, face: number, more: Partial<MapObject> = {}): MapObject => ({ layer, face, flags: 0, ...more });
const tile = (objects: MapObject[], more: Partial<Tile> = {}): Tile => ({
  height: 0, fog: false, light: [0, 0, 0, 0, 0, 0, 0], local: [0], occluder: { bits: 0, sides: 0, down: 0 },
  objects: new Map(objects.map((each) => [each.layer, each])), ...more,
});
type Tiles = Record<string, Tile>;
const level = (tiles: Tiles) => new Map(Object.entries(tiles).map(([at, each]) => [tileKey(...at.split(',').map(Number) as [number, number]), each]));
const state = (x: number, y: number, levels: Record<number, Tiles>, at = 0): MapState => ({
  generation: 1, info: { name: '', music: '', weather: '', region: '', regionId: '', path: '' }, width: 17, height: 17,
  player: { x, y, level: at, subLayer: 0 }, position: [x, y], levels: new Map(Object.entries(levels).map(([depth, tiles]) => [Number(depth), level(tiles)])),
});

function start(missing = new Set<number>(), names: Record<number, string> = {}, maps?: Structured, widths: Record<number, number> = {}, animations: AnimationEntry[] = [], materials = MATERIALS) {
  const world = new FakeWorld();
  const cover = new Cover(maps);
  const art: Sprites & { pending?: number } = {
    get: (face) => missing.has(face) ? undefined : { texture: { id: face } as never, frame: { x: 0, y: 0, width: widths[face] ?? 48, height: face === 1 ? 23 : 60 } },
    loading: (face) => missing.has(face), outline: () => undefined,
    pieces: (face, _, pivot, parts): Pieces | 'loading' => missing.has(face + 1000) ? 'loading' : parts.map((_, at) => ({ texture: { id: face + 1000 } as never, frame: { x: at * 100, y: 0, width: 96, height: 60 }, pivot })),
    name: (face) => names[face] ?? 'x',
  };
  const scene = new Scene(world as unknown as World, art, animations, cover, mason(materials));
  scene.screen = [480, 270];
  let last: MapState | undefined;
  const show = (next: MapState, now = 0, reset = last === undefined) => {
    if (reset) last = undefined;
    const changed = new Map<number, Set<number>>();
    for (const [depth, tiles] of next.levels) {
      const before = last?.levels.get(depth);
      changed.set(depth, new Set([...tiles.keys(), ...(before?.keys() ?? [])].filter((key) => before?.get(key) !== tiles.get(key))));
    }
    const update: MapUpdate = { state: next, reset, changed, hits: [] };
    last = next;
    scene.apply(update, new Set(), now);
    world.submit();
  };
  const drawn = (face: number) => [...world.objects.values()].filter((each) => each['texture']?.id === face);
  return { world, scene, show, drawn, missing, cover, art };
}
/** The sky over the 17 by 17 cells of the view, or a ceiling with holes in it. */
const over = (stops: number, holes: readonly (readonly [number, number])[] = []): Structure => ({
  skies: new Map(), levels: [{ depth: 0, cells: Array.from({ length: 17 * 17 }, (_, at) => [at % 17, Math.floor(at / 17)] as const)
    .map(([x, y]) => ({ x, y, stops: holes.some(([left, top]) => left === x && top === y) ? 0 : stops })) }],
});
/** So many frames until storeys with so many objects are back, if nothing else happens. The first of them is that of the light. */
const framesFor = (objects: number) => 1 + Math.ceil(objects / 80);
const wait = (scene: Scene, now: number, frames: number) => { for (let i = 0; i < frames; i += 1) scene.frame(now); };
const FLOOR = 0, ITEM = 2, ITEM2 = 3, WALL = 4, LIVING = 5, EFFECT = 6;
const me = object(LIVING, 9);

test('floors lie on the ground, and what is on a raised floor stands on it', () => {
  const { world, show, drawn } = start();
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1, { height: 30 }), object(WALL, 2, { height: 5 })]) } }));
  assert.equal(drawn(1)[0]!['anchor'], 'ground');
  assert.equal(drawn(2)[0]!['anchor'], 'standing');
  // Tilewright adds the floor's 30 itself.
  assert.equal(drawn(2)[0]!['z'], 5 + 30 - 30);
  const heights = world.set['setHeights']!.get('');
  assert.deepEqual(heights.values.filter((value: number | null) => value !== null), [30]);
});

test('a picture narrower than its tile begins at the left edge of it, on the ground and on a wall as well', () => {
  const { show, drawn } = start(new Set(), {}, undefined, { 1: 30, 2: 32, 3: 60, 4: 20, 6: 90 });
  const things = [object(1, 1), object(ITEM, 2), object(LIVING, 3), object(WALL, 4, { double: true, align: 5 }), object(ITEM + 1, 7, { zoom: [50, 50] })];
  show(state(0, 0, { 0: { '3,3': tile([object(FLOOR, 5), ...things]), '1,2': tile([object(WALL, 6, { part: 0x11 })]) } }));
  const pivots = (face: number) => drawn(face).map(({ pivot }) => pivot);
  assert.deepEqual([1, 2, 3, 5, 7].map(pivots), [[[24, 23]], [[24, 60]], [[30, 60]], [[24, 60]], [[48, 60]]]);
  assert.equal(drawn(1)[0]!['anchor'], 'ground');
  assert.deepEqual([pivots(4), drawn(4).map(({ offset }) => offset)], [[[24, 60], [24, 60]], [[5, 0], [5, 0]]], 'both halves, moved from there as the map says');
  assert.deepEqual([drawn(6)[0]!['footprint'], pivots(6)], [[1, 2], [[24 + 9, 60]]], 'the box around two tiles is 72 wide');
});

test('the frames of an animation hold still, however wide they are', () => {
  const walk = { name: 'walk', facings: 1, faces: [2, 3, 4, 5] };
  const { show, world } = start(new Set(), {}, undefined, { 2: 33, 3: 29, 4: 36, 5: 60 }, [walk, walk]);
  show(state(0, 0, { 0: { '3,3': tile([object(LIVING, 1, { animated: { speed: 1, direction: 0, flags: 0, state: 0 } })]) } }));
  const [{ animation, pivot, shadow, contact, offset }] = [...world.objects.values()] as [Record<string, any>];
  assert.deepEqual(animation.frames.map((frame: any) => frame.pivot), [[24, 60], [24, 60], [24, 60], [30, 60]]);
  // Tilewright moves shadows with the offset, but not with a pivot: they stay on the middle of the tile, where the feet are.
  assert.deepEqual([pivot, offset, shadow !== undefined, contact !== undefined], [undefined, [0, 0], true, true]);
});

/** Draws everybody where they are at a time, with their outlines. */
const outline = (scene: Scene, now: number, others?: Parameters<Scene['frame']>[2], zoom = 1) => { scene.frame(now, undefined, others, zoom); scene.dress(now, zoom); };

test('creatures show as an outline behind what hides them, but doors do not', () => {
  const { scene, show, drawn } = start();
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1), object(WALL, 2), object(WALL + 7, 3, { door: true }), object(LIVING, 4)]) } }));
  outline(scene, 0);
  assert.deepEqual([1, 2, 3, 4].map((face) => drawn(face)[0]!['hiddenLine']), [undefined, undefined, undefined, LINES.own]);
});

test('the outline tells who is an enemy, also when somebody becomes one', () => {
  const { scene, show, drawn } = start();
  const lines = () => [4, 5, 6, 7].map((face) => drawn(face)[0]?.['hiddenLine']);
  const place = (friend: boolean) => state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1), me]), '1,0': tile([object(LIVING, 4, { target: { id: 7, friend } })]), '2,0': tile([object(LIVING, 5, { target: { id: 8, friend: true } })]), '3,0': tile([object(LIVING, 6)]) } });
  show(place(true));
  outline(scene, 0);
  assert.deepEqual([...lines(), drawn(9)[0]!['hiddenLine']], [LINES.other, LINES.other, LINES.other, undefined, LINES.own]);
  show(place(false), 10);
  outline(scene, 10);
  assert.deepEqual(lines(), [LINES.enemy, LINES.other, LINES.other, undefined]);
  // On the new server they are told of apart from the tiles, and nothing else about them has to change.
  const wolf = { key: 1, who: 9, level: 0, x: 1, y: 0, object: object(LIVING, 7) };
  for (const [canBeAttacked, line] of [[false, LINES.other], [true, LINES.enemy], [false, LINES.other]] as const) {
    outline(scene, 20, [{ ...wolf, ...(canBeAttacked && { canBeAttacked }) }]);
    assert.equal(lines()[3], line);
  }
});

test('only who is drawn has an outline: nobody out of sight, in a storey that is not shown or in remembered land', () => {
  const { world, scene, show, drawn } = start();
  const outlined = () => [...world.objects.values()].filter((each) => each['hiddenLine'] && each['alpha'] !== 0).map((each) => each['texture'].id).sort();
  const rat = (face: number, id: number) => object(LIVING, face, { target: { id, friend: false } });
  const house = (more: Tiles, upper: MapObject[] = [rat(5, 2)]) => state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1), me]), ...more }, 1: { '0,0': tile([object(FLOOR, 1), ...upper]) } });
  show(house({ '2,0': tile([object(FLOOR, 1), rat(4, 1)]) }));
  outline(scene, 0);
  const shown = [...scene.shows(1) ? [5] : [], 4, 9].sort();
  assert.deepEqual(outlined(), shown);
  assert.equal(drawn(5).length, scene.shows(1) ? 1 : 0);
  // What is remembered is walls and floors: the rat goes, and its outline fades with it.
  show(house({ '2,0': tile([object(FLOOR, 1), object(WALL, 2)], { fog: true }) }), 1000);
  outline(scene, 1000 + FADE_MS / 2);
  assert.deepEqual(drawn(4).map((each) => [each['alpha'], each['hiddenLine']]), [[0.5, LINES.enemy]], 'as it does itself');
  outline(scene, 1000 + FADE_MS);
  assert.deepEqual([drawn(4).length, outlined()], [0, shown.filter((face) => face !== 4)]);
  // The same for those who are told of apart from the tiles, who are nowhere where nothing is known.
  const wolf = { key: 1, who: 9, level: 0, x: 2, y: 0, object: object(LIVING, 7) };
  outline(scene, 2000, [wolf, { ...wolf, key: 2, x: 9, object: object(LIVING, 8) }, { ...wolf, key: 3, level: 3, object: object(LIVING, 8) }]);
  assert.deepEqual([drawn(7).length, drawn(8).length], [1, 0]);
  outline(scene, 2300, [wolf]);
  outline(scene, 2400, []);
  outline(scene, 2400 + FADE_MS / 2, []);
  assert.ok(drawn(7).every((each) => each['alpha'] < 1));
  outline(scene, 2400 + FADE_MS, []);
  assert.equal(drawn(7).length, 0);
});

test('lamps, plants and what lies about hide nobody, and walls and trees do', () => {
  const { show, drawn } = start(new Set(), { 2: 'fence_3.101', 3: 'lantern_black.101', 4: 'tree5.101', 5: 'plant3.101', 6: 'sword2.101', 7: 'picture1.u.101', 8: 'sail_reffed_e.101', 10: 'shelf3a.101' });
  show(state(0, 0, { 0: Object.fromEntries([[WALL, 2], [WALL, 3], [WALL, 4], [ITEM2, 5], [ITEM, 6], [EFFECT, 7], [EFFECT, 8], [ITEM2, 10], [LIVING, 9]].map(([layer, face], at) => [`${at},0`, tile([object(FLOOR, 1), object(layer!, face!)])])) }));
  assert.deepEqual([2, 4, 8, 10, 9].map((face) => drawn(face)[0]!['hides'] ?? true), [true, true, true, true, true]);
  assert.deepEqual([3, 5, 6, 7].map((face) => drawn(face)[0]!['hides'] ?? true), [false, false, false, false]);
});

test('the picture of an animation says whether it hides somebody, and not its number', () => {
  const flicker = { name: 'a', facings: 1, faces: [3, 4] };
  const { world, show } = start(new Set(), { 1: 'wall.101', 3: 'torch.101', 4: 'torch.102' }, undefined, {}, [flicker, flicker]);
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1), object(WALL, 1, { animated: { speed: 1, direction: 0, flags: 0, state: 0 } })]) } }));
  assert.deepEqual([...world.objects.values()].filter((each) => each['animation']).map((each) => each['hides']), [false]);
});

test('of a crowd too large for Tilewright at this zoom, those near the player have an outline', () => {
  const { scene, show, drawn } = start(new Set(), {}, undefined, { 4: 700 });
  const places = Array.from({ length: 13 }, (_, x) => x);
  show(state(12, 0, { 0: Object.fromEntries(places.map((x) => [`${x},0`, tile([object(FLOOR, 1)])])) }));
  const crowd = places.map((x) => ({ key: x + 1, who: x + 1, level: 0, x, y: 0, object: object(LIVING, 4) }));
  const outlined = (zoom: number) => {
    outline(scene, 0, crowd, zoom);
    return drawn(4).filter((each) => each['hiddenLine']).map((each) => each['tile'][0]).sort((a, b) => a - b);
  };
  assert.deepEqual(outlined(1), places);
  assert.deepEqual(outlined(Math.max(...ZOOMS)), [6, 7, 8, 9, 10, 11, 12]);
});

test('small things on other tiles count as covers for as long as anything shows through them', () => {
  const { scene, show, drawn } = start(new Set(), { 5: 'plant3.101' });
  show(state(0, 0, { 0: { '1,1': tile([object(FLOOR, 1), object(ITEM, 3)]), '2,1': tile([object(FLOOR, 1), object(ITEM, 4)]), '6,5': tile([object(FLOOR, 1), object(WALL, 5, { double: true })]) } }));
  const [first, second] = [3, 4].map((face) => drawn(face)[0]!['id'] as number) as [number, number];
  const hide = () => drawn(5).map((each) => each['hides'] ?? true);
  assert.deepEqual(hide(), [false, false]);
  for (const [id, shown, both] of [[first, true, true], [first, true, true], [second, true, true], [first, false, true], [second, true, true], [second, false, false]] as const) {
    scene.reveal(id, shown ? { outline: undefined } : undefined);
    assert.deepEqual(hide(), [both, both]);
  }
});

test('things on a bridge stand on the bridge', () => {
  const { show, drawn } = start();
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1), object(FLOOR + 7, 3, { height: 40 }), object(WALL, 2), object(WALL + 7, 4)]) } }));
  assert.deepEqual([3, 2, 4].map((face) => [drawn(face)[0]!['surface'], drawn(face)[0]!['z'] ?? 0]), [[1, 0], [0, 0], [1, 0]]);
});

/** A bridge from north to south at x 3, over water that is 0 high, with the road of Asteria's. */
const ROAD = [0, 8, 16, 24, 32, 40, 48, 48, 48, 40, 32, 24, 16, 8, 0];
const bridge = (more: Record<string, MapObject[]> = {}): Tiles => {
  const tiles: Tiles = {};
  for (let y = 0; y < ROAD.length; y += 1) for (let x = 0; x < 7; x += 1) {
    const road = x === 3 ? [object(FLOOR + 7, 3, { height: ROAD[y]! })] : [];
    tiles[`${x},${y}`] = tile([object(FLOOR, 1), ...road, ...more[`${x},${y}`] ?? []], { height: x === 3 ? ROAD[y]! : 0 });
  }
  return tiles;
};

test('the road of a bridge is ground over the water, with heights of its own', () => {
  const { world, show, drawn } = start(new Set(), {}, undefined, {});
  show(state(0, 0, { 0: bridge({ '3,1': [object(FLOOR + 8, 1)] }) }));
  const water = world.set['setHeights']!.get('').values;
  assert.deepEqual([...new Set(water)].sort(), [0, null], 'the water stays flat');
  const { origin, width, height, values } = world.set['setSurface']!.get('0 1');
  assert.deepEqual([origin, width, height, values], [[3, 0], 1, ROAD.length, ROAD]);
  assert.deepEqual([...new Set(drawn(1).map(({ anchor }) => anchor))], ['ground']);
  const [mask] = drawn(1).filter(({ rank }) => rank === 1);
  assert.deepEqual([mask!['surface'], mask!['z'] ?? 0], [1, 0], 'a mask on the road bends with it');
});

test('floors with grass, reeds or railings in them are ground too, and rock is not', () => {
  const world = new FakeWorld();
  const heights: Record<number, number> = { 1: 23, 2: 27, 3: 37, 4: 47 };
  const art: Sprites = { get: (face) => ({ texture: { id: face } as never, frame: { x: 0, y: 0, width: 48, height: heights[face]! } }), loading: () => false, outline: () => undefined, pieces: () => undefined, name: () => 'x' };
  const scene = new Scene(world as unknown as World, art, [], new Cover(), mason());
  const tiles = { '0,0': tile([object(FLOOR, 2), object(1, 3)]), '1,0': tile([object(FLOOR, 1), object(1, 4), object(8, 1, { height: 9 })]), '2,0': tile([object(1, 1)]) };
  scene.apply({ state: state(0, 0, { 0: tiles }), reset: true, changed: new Map(), hits: [] }, new Set(), 0);
  world.submit();
  const of = (x: number) => [...world.objects.values()].filter((each) => each['tile'][0] === x).map((each) => each['anchor']);
  assert.deepEqual([of(0), of(1), of(2)], [['ground', 'ground'], ['ground', 'standing', 'standing'], ['standing']], 'and nothing lies where there is no ground');
});

test('people on a bridge and below it are each on their own ground, with their shadows', () => {
  const [above, below] = [object(LIVING + 7, 7, { target: { id: 1, friend: false } }), object(LIVING, 8, { target: { id: 2, friend: false } })];
  const { scene, show, drawn } = start();
  show(state(0, 0, { 0: bridge({ '3,7': [above, below] }) }));
  const [on, under] = [drawn(7)[0]!, drawn(8)[0]!];
  assert.deepEqual([on, under].map(({ surface, z }) => [surface, z]), [[1, 0], [0, 0]]);
  // What the light throws would fall on the water as well, which nobody on a bridge does.
  assert.deepEqual([on, under].map(({ shadow, contact }) => [shadow !== undefined, contact !== undefined]), [[false, true], [true, true]]);
  assert.deepEqual([scene.actor(1)!.height, scene.actor(2)!.height], [48, 0]);
  assert.deepEqual([undefined, 0, 1].map((subLayer) => scene.spot(3, 7, 0, subLayer).height), [48, 0, 48]);
});

test('things on a ramp are as high as it is drawn at their feet', () => {
  const { scene, show, drawn } = start();
  // Up to the south the front corner is as high as the next row; down to the south as high as the tile.
  show(state(0, 0, { 0: bridge({ '3,2': [object(ITEM + 7, 4, { height: 5 })], '3,10': [object(ITEM + 7, 5)] }) }));
  assert.deepEqual([4, 5].map((face) => [drawn(face)[0]!['z'], scene.stand(drawn(face)[0]!['id'])!.foot.height]), [[5, 24 + 5], [0, 32]]);
  assert.deepEqual([2, 10].map((y) => scene.spot(3, y, 0).height), [24, 32]);
});

test('whoever walks over a bridge goes up and down with it, evenly, and the shadow at the feet too', () => {
  const { scene, show, drawn } = start();
  show(state(3, 0, { 0: bridge({ '3,0': [me] }) }));
  const rat = object(LIVING, 7);
  let before = 0;
  for (let step = 0; step <= 1400; step += 1) {
    const y = step / 100;
    const figure = { key: 1, level: 0, x: 3, y, object: rat, label: 'Rat' };
    scene.frame(step * 4, { level: 0, x: 3, y, jump: 1, label: 'Mira' }, [figure]);
    // The front corner of each row, which is on the same line as those of the rows beside it.
    const front = (row: number) => Math.max(ROAD[row]!, ROAD[row + 1] ?? 0);
    const [row, part] = [Math.floor(y), y % 1];
    const height = front(row) + (part > 0 ? part * (front(row + 1) - front(row)) : 0);
    for (const face of [9, 7]) {
      const { surface, z, tile: [, at], offset, shadow } = drawn(face)[0]!;
      assert.deepEqual([surface, z, shadow], [1, 0, undefined], `at ${y}`);
      // Tilewright moves the shadow at the feet by the offset, so it goes up with them.
      assert.ok(Math.abs(front(at) - (offset[1] - (y - at) * 12) - height) < 1e-6, `${face} at ${y}: ${offset[1]}`);
    }
    for (const { spot } of scene.labels()) assert.ok(Math.abs(spot.height - height - 60 + 12) < 1e-6);
    assert.ok(Math.abs(height - before) < 0.1 || step === 0);
    before = height;
  }
});

test('health, targets and numbers are where people are drawn on a bridge, also between two rows of it', () => {
  const { scene, show } = start();
  show(state(3, 7, { 0: bridge({ '3,7': [me], '3,2': [object(LIVING, 8, { target: { id: 5, friend: false } })] }) }));
  const rat = { key: 1, who: 9, canBeAttacked: true, level: 0, x: 3, object: object(LIVING, 7), health: 40 };
  for (const [y, height] of [[2, 24], [2.25, 26], [2.75, 30], [7, 48]] as const) {
    scene.frame(1000 + y * 1000, { level: 0, x: 3, y, jump: y, health: 90 }, [{ ...rat, y }]);
    assert.deepEqual([...scene.labels()].map(({ health, spot }) => [health, spot.height]), [[40, height + 60 - 12], [90, height + 60 - 12]]);
    assert.deepEqual([scene.actor(9)!.height, scene.spot(3, y, 0).height], [height, height], `the target and its numbers at ${y}`);
  }
  assert.deepEqual([scene.actor(5)!.height, scene.spot(3, 2, 0, 0).height, scene.spot(3, 2, 0, 1).height], [0, 0, 24], 'whoever is under the bridge has them there');
});

test('the sign of whoever can be talked to goes up and down with a bridge', () => {
  const { scene, show } = start();
  show(state(3, 7, { 0: bridge() }));
  const heights = [2, 2.25, 2.75].map((y) => {
    scene.frame(1000 + y * 1000, undefined, [{ key: 1, who: 9, canTalk: true, level: 0, x: 3, y, object: object(LIVING, 7) }]);
    return [...scene.labels()].map(({ who, spot }) => [who, spot.height]);
  });
  assert.deepEqual(heights, [24, 26, 30].map((height) => [[9, height + 60 - 12]]));
});

test('whoever stands still goes over to the road when it becomes known, also where it is no higher', () => {
  const { scene, show, drawn } = start();
  // The front corner of the last row is at 0 on the road as well, so nothing else tells that they went over.
  const at = (now: number) => scene.frame(now, undefined, [{ key: 1, level: 0, x: 3, y: 14, object: wolf }]);
  const water = Object.fromEntries(Object.entries(bridge()).map(([at, { objects }]) => [at, tile([objects.get(FLOOR)!])]));
  show(state(0, 0, { 0: water }));
  at(0);
  assert.equal(drawn(7)[0]!['surface'], 0);
  show(state(0, 0, { 0: bridge() }), 10);
  at(16);
  assert.deepEqual([drawn(7)[0]!['surface'], drawn(7)[0]!['shadow']], [1, undefined]);
});

test('one who glides over a bridge from tile to tile is on it all the way, and casts a shadow again beside it', () => {
  const { scene, show, drawn } = start();
  const wolf = object(LIVING + 7, 7, { target: { id: 42, friend: false } });
  let now = 1000;
  const heights: number[] = [];
  for (const y of [2, 3, 4, 3, 2]) {
    show(state(0, 0, { 0: bridge({ [`3,${y}`]: [{ ...wolf }] }) }), now);
    for (let i = 0; i <= 10; i += 1) {
      scene.frame(now += 100);
      const { surface, z, shadow } = drawn(7)[0]!;
      assert.deepEqual([surface, z, shadow], [1, 0, undefined]);
      heights.push(scene.stand(drawn(7)[0]!['id'])!.foot.height);
    }
  }
  assert.deepEqual([Math.min(...heights), Math.max(...heights)], [24, 40]);
  show(state(0, 0, { 0: bridge({ '4,2': [object(LIVING, 7, { target: { id: 42, friend: false } })] }) }), now);
  scene.frame(now + 1000);
  assert.deepEqual([drawn(7)[0]!['surface'], drawn(7)[0]!['z'], drawn(7)[0]!['shadow'] !== undefined], [0, 0, true]);
});

test('whoever keeps walking is drawn from the nearest tile and stays on the bridge, also those of several tiles', (t) => {
  // A target is asked for whenever the page draws it, not only with a frame.
  let clock = 0;
  t.mock.method(performance, 'now', () => clock);
  /** How high the ground is drawn at the front corner of a tile. */
  const front = (row: number) => Math.max(ROAD[row] ?? 0, ROAD[row + 1] ?? 0);
  const wide = (y: number, walker: MapObject): Tiles => {
    const tiles = bridge({ [`3,${y}`]: [walker] });
    // Three tiles wide, as the largest of them need it.
    for (const [row, height] of ROAD.entries()) for (const x of [4, 5]) tiles[`${x},${row}`] = tile([object(FLOOR, 1), object(FLOOR + 7, 3, { height })], { height });
    return tiles;
  };
  for (const size of [1, 2, 3]) for (const pace of [125, 200, 250]) for (const way of [1, -1]) {
    const { scene, show, drawn } = start();
    const which = `${size} by ${size}, ${pace} ms, ${way}`;
    let last: number | undefined;
    for (let step = 0; step < 12; step += 1) {
      const [y, begun] = [way > 0 ? step : 11 - step, 1000 + step * pace];
      show(state(0, 0, { 0: wide(y, object(LIVING + 7, 7, { target: { id: 42, friend: false }, ...(size > 1 && { part: size > 2 ? 0x60 : 0x30 }) })) }), begun);
      for (let at = 0; at < pace; at += 5) {
        scene.frame(clock = begun + at);
        const { tile: [, row], offset: [right, down], z, surface } = drawn(7)[0]!;
        const beyond = -right / 24;
        assert.ok(Math.abs(beyond) <= 0.5 + 1e-9, `${which}: ${beyond} from row ${row}`);
        assert.equal(surface, 1);
        const height = front(row + size - 1) + z - (down - beyond * 12);
        const mark = scene.actor(42)!.height;
        assert.ok(Math.abs(height - mark) < 1.01, `${which}: drawn at ${height}, and the target is at ${mark}`);
        assert.ok(last === undefined || Math.abs(height - last) < 1.01, `${which}: from ${last} to ${height}`);
        last = height;
      }
    }
  }
});

test('whoever stands still on a slope is lifted, with target and view, when the rows before them become known', () => {
  const [wolf, self] = [object(LIVING + 14, 7, { height: 16, target: { id: 42, friend: false } }), object(LIVING + 7, 9)];
  const { scene, show, drawn } = start();
  const all = bridge({ '3,2': [wolf, self] });
  const known = Object.fromEntries(Object.entries(all).filter(([at]) => Number(at.split(',')[1]) < 3));
  const at = (tiles: Tiles) => {
    const next = state(3, 2, { 0: tiles });
    return { ...next, player: { ...next.player, subLayer: 1 } };
  };
  show(at(known), 1000);
  scene.frame(1010);
  assert.equal(scene.actor(42)!.height, 16);
  show(at(all), 2000);
  const camera = scene.frame(2010)[0];
  assert.deepEqual([scene.actor(42)!.height, scene.stand(drawn(7)[0]!['id'])!.foot.height, scene.spot(3, 2, 0).height], [24, 24, 24]);
  assert.equal(camera, 3.5 - 24 / 24);
});

test('whoever steps off a bridge casts a shadow from the moment they are beside it', () => {
  const { scene, show, drawn } = start();
  const wolf = (layer: number) => object(layer, 7, { target: { id: 42, friend: false } });
  show(state(0, 0, { 0: bridge({ '3,7': [wolf(LIVING + 7)] }) }), 0);
  show(state(0, 0, { 0: bridge({ '4,7': [wolf(LIVING)] }) }), 5000);
  const seen = new Set<string>();
  for (let now = 5000; now <= 5600; now += 10) {
    scene.frame(now);
    const { surface, shadow } = drawn(7)[0]!;
    seen.add(`${surface} ${shadow !== undefined}`);
  }
  assert.deepEqual([...seen], ['1 false', '0 true']);
});

test('walls on a bridge stand on the bridge', () => {
  const { world, show } = start(new Set(), { 2: 'wall_stone1.d.111' });
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1), object(FLOOR + 7, 3, { height: 48 }), object(WALL + 7, 2)], { height: 48 }) } }));
  const [shape] = [...world.objects.values()].map(asShape).filter((each) => each['shapes']);
  assert.deepEqual([shape!['surface'], shape!['z']], [1, 0]);
});

test('boulders stand, although they are no taller than the ground', () => {
  const { show, drawn } = start(new Set(), { 1: 'rock2.101' });
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1, { height: 0 }), object(1, 1)]) } }));
  assert.deepEqual(drawn(1).map(({ anchor }) => anchor), ['standing', 'standing']);
});

test('what is sunk in the ground shows only what is above it, and gives its light all the same', () => {
  const burn = { name: 'fire', facings: 1, faces: [4, 5] };
  const { world, scene, show, drawn } = start(new Set(), {}, undefined, {}, [burn, burn]);
  const emitter = { radius: 5, flicker: false, color: [255, 200, 100] as const };
  const fire = (z: number, more: Partial<MapObject> = {}) => object(ITEM, 2, { height: z, emitter, ...more });
  const lake = (thing: MapObject, before = 0): Tiles => Object.fromEntries([0, 1, 2].flatMap((x) => [0, 1, 2].map((y) => [`${x},${y}`, tile([object(FLOOR, 1, { height: x + y === 2 ? before : 0 }), ...(x + y === 0 ? [thing] : [])])])));
  const lights = () => [...world.set['setLight']?.values() ?? []].length;
  const look = () => drawn(2).map(({ z, frame, pivot }) => [z, frame.height, pivot]);
  show(state(0, 0, { 0: lake(fire(-36)) }));
  assert.deepEqual(look(), [[0, 24, [24, 24]]], 'what is above the water stays where it was');
  const lit = lights();
  assert.ok(lit > 0);
  show(state(0, 0, { 0: lake(fire(-58, { glow: { color: 'ff8000', speed: 0 } })) }), 0, true);
  assert.deepEqual([look(), drawn(2)[0]!['glow'].radius], [[[0, 2, [24, 2]]], 2], 'its glow is no wider than what is left of it');
  show(state(0, 0, { 0: lake(fire(-60)) }), 0, true);
  assert.deepEqual([look(), lights()], [[], lit]);
  // Where the ground before it is lower, as at the foot of a platform, or not known, it is seen whole.
  show(state(0, 0, { 0: lake(fire(-36), -20) }), 0, true);
  assert.deepEqual(look(), [[-36, 60, [24, 60]]]);
  for (const z of [-36, -60]) {
    const tiles = lake(fire(z));
    show(state(0, 0, { 0: { '0,0': tiles['0,0']! } }), 0, true);
    assert.deepEqual(look(), [[z, 60, [24, 60]]]);
    show(state(0, 0, { 0: tiles }));
    scene.frame(1000);
    assert.deepEqual(look(), z === -36 ? [[0, 24, [24, 24]]] : [], 'and is cut when that becomes known');
    show(state(0, 0, { 0: { ...tiles, '1,1': tile([object(FLOOR, 1, { height: -8 })]) } }));
    assert.deepEqual(look(), [[z, 60, [24, 60]]], 'and whole again when it goes down');
  }
  show(state(0, 0, { 0: lake(object(LIVING, 2, { height: -36 })) }), 0, true);
  assert.deepEqual(look(), [[-36, 60, [24, 60]]], 'whoever wades is left alone');
  show(state(0, 0, { 0: lake(object(ITEM, 1, { height: -36, animated: { speed: 1, direction: 0, flags: 0, state: 0 } })) }), 0, true);
  const [moving] = [...world.objects.values()].filter((each) => each['animation']);
  assert.deepEqual([moving!['z'], moving!['animation'].frames.map(({ frame, pivot }: any) => [frame.height, pivot])], [0, [[24, [24, 24]], [24, [24, 24]]]]);
});

test('the view of a live character climbs evenly over a slope, also with updates on the way', () => {
  const { scene, show } = start();
  let last: number | undefined, now = 0;
  const slope = (at: number): Tiles => Object.fromEntries(Array.from({ length: 12 }, (_, y) => [`3,${y}`, tile([object(FLOOR, 1, { height: 8 * y }), ...(y === at ? [object(LIVING, 9)] : [])], { height: 8 * y })]));
  for (let y = 1; y < 9; y += 0.04, now += 16) {
    if (now % 192 === 0) show(state(3, Math.round(y), { 0: slope(Math.round(y)) }), now);
    const [view] = scene.frame(now, { level: 0, x: 3, y, jump: 0 });
    assert.ok(last === undefined || Math.abs(view - last) < 0.03, `${y}: from ${last} to ${view}`);
    last = view;
  }
});

test('larger, doubled, scaled and turned things stay whole when they are sunk, and so does what has lower ground on one side', () => {
  const lake = (thing: MapObject, low = ''): Tiles => Object.fromEntries([0, 1, 2].flatMap((x) => [0, 1, 2].map((y) => [`${x},${y}`, tile([object(FLOOR, 1, { height: `${x},${y}` === low ? -20 : 0 }), ...(x + y === 0 ? [thing] : [])])])));
  const look = (thing: MapObject, low?: string) => {
    const { show, drawn } = start();
    show(state(0, 0, { 0: lake(thing, low) }));
    return drawn(2).map(({ z, frame }) => [z, frame.height]);
  };
  assert.deepEqual(look(object(ITEM, 2, { height: -36 })), [[0, 24]]);
  for (const more of [{ zoom: [50, 50] as const }, { rotate: 90 }, { part: 0x10 }]) assert.deepEqual(look(object(ITEM, 2, { height: -36, ...more } as Partial<MapObject>)), [[-36, 60]], JSON.stringify(more));
  assert.equal(look(object(WALL, 2, { height: -36, double: true }))[0]![1], 60);
  for (const side of ['1,0', '0,1', '1,1']) assert.deepEqual(look(object(ITEM, 2, { height: -36 }), side), [[-36, 60]], side);
});

test('a bridge goes with its tiles and with its level, also while something on it still fades', () => {
  const { world, scene, show } = start();
  const fields = () => [...world.set['setSurface']!].map(([name, { values }]) => [name, values.filter((value: number | null) => value !== null).length]);
  show(state(0, 0, { 0: bridge({ '3,7': [object(ITEM + 7, 4)] }), 1: { '9,9': tile([object(FLOOR + 14, 1)]) } }));
  assert.deepEqual(fields(), [['0 1', ROAD.length], ['1 2', 1]]);
  const water = Object.fromEntries(Object.entries(bridge()).map(([at, { objects }]) => [at, tile([objects.get(FLOOR)!])]));
  show(state(0, 0, { 0: water }), 100);
  scene.frame(110);
  world.submit();
  assert.deepEqual(fields(), [['0 1', 0]]);
  show(state(0, 0, { 0: water }), 1000, true);
  assert.deepEqual(fields(), []);
});

test('what is in a sub-layer without a floor stands at height 0, whatever is below', () => {
  const [ROOF, ROCK, STONE] = [31, 32, 33];
  const { world, show, drawn } = start(new Set(), { [ROOF]: 'roof_brick.111', [ROCK]: 'wall_cave1.111', [STONE]: 'wall_stone1.d.111' });
  const emitter = { radius: 5, flicker: false, color: [255, 200, 100] as const };
  const deck = [object(FLOOR, 1), object(FLOOR + 7, 3, { height: 48 })];
  show(state(0, 0, { 0: {
    // The road over the water is in sub-layer 1; the pillar, the lamp and the rest are in sub-layer 2.
    '0,0': tile([...deck, object(WALL + 7, 5), object(WALL + 14, 2), object(ITEM + 14, 4, { height: 50, emitter }), object(1 + 14, 6), object(6 + 14, 7, { height: 3 })], { height: 48 }),
    '3,0': tile([...deck, object(WALL + 14, ROOF, { roof: true })], { height: 48 }), '6,0': tile([...deck, object(WALL + 14, ROCK)], { height: 48 }), '9,0': tile([...deck, object(WALL + 14, STONE)], { height: 48 }),
  } }));
  // On whatever is right below: the road, or the water under it.
  assert.deepEqual([5, 2, 4, 6, 7].map((face) => [drawn(face)[0]!['surface'], drawn(face)[0]!['z'] ?? 0]), [[1, 0], [0, 0], [1, 2], [0, 0], [0, 3]]);
  for (const x of [3, 6, 9]) {
    const [shape] = [...world.objects.values()].filter((each) => each['tile'][0] === x && !each['texture']);
    assert.deepEqual([shape!['surface'], shape!['z']], [0, 0], `the shape at ${x}`);
  }
  const [lamp] = [...world.set['setLight']!.values()].filter(({ radius, position }) => position[0] === 0.5 && radius > 2);
  assert.equal(lamp.height, 20 + 2, 'its light starts above the road, not a storey higher');
});

test('what stands on a floor goes up and down with it', () => {
  const { scene, show, drawn } = start();
  const [wall, water] = [object(WALL + 7, 2), object(FLOOR, 1)];
  for (const height of [48, 40, undefined]) {
    show(state(0, 0, { 0: { '0,0': tile([water, wall, ...(height ? [object(FLOOR + 7, 3, { height })] : [])]) } }));
    assert.equal(scene.stand(drawn(2)[0]!['id'])!.foot.height, height ?? 0);
  }
});

test('levels above the player rest on the ground below them', () => {
  const { world, show } = start();
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1, { height: 20 })], { height: 20 }) }, 1: { '0,0': tile([object(FLOOR, 1)]) } }));
  const above = world.set['setLevel']!.get(1);
  assert.equal(above.elevation, 50);
  assert.deepEqual(above.heights.values.filter((value: number | null) => value !== null), [20]);
});

test('a roof over rooms nobody has looked into is as high as the rest of it', () => {
  const { scene, show, drawn, cover } = start();
  const ground = (height: number) => tile([object(FLOOR, 1, { height })], { height });
  const roof = Object.fromEntries(['5,5', '6,5', '7,5', '8,5', '9,5', '6,8', '12,12'].map((at) => [at, tile([object(WALL, 2)])]));
  const heights = (below: Tiles) => {
    const at = state(0, 0, { 0: { '0,0': ground(0), ...below }, 1: roof });
    cover.apply(over(0), at);
    show(at);
    return Object.fromEntries(drawn(2).map(({ id, tile: at }) => [`${at}`, scene.stand(id)!.foot.height - 50]));
  };
  // The server shows the walls, and sends the rooms empty or not at all. Another roof tells nothing, and without any known ground it is at 0.
  assert.deepEqual(heights({ '5,5': ground(50), '6,5': tile([]), '9,5': ground(20), '6,8': ground(30) }), { '5,5': 50, '6,5': 50, '7,5': 50, '8,5': 20, '9,5': 20, '6,8': 30, '12,12': 0 });
  // One look into a room puts right what had to be guessed around it.
  assert.deepEqual(heights({ '5,5': ground(50), '7,5': ground(40), '9,5': ground(20), '6,8': ground(30) }), { '5,5': 50, '6,5': 50, '7,5': 40, '8,5': 40, '9,5': 20, '6,8': 30, '12,12': 0 });
});

test('a house keeps its shape wherever in it the player is, also where level 0 is not the ground', () => {
  for (const shift of [0, -1]) {
    const { world, scene, show } = start();
    const [CELLAR, HALL, ROOMS, LOFT] = [11, 12, 13, 14];
    const at = (its: number, height = 0) => ({ '0,0': tile([object(FLOOR, 1, { height }), object(ITEM, its)], { height }) });
    // The town and its cellars lie at 50, and the storeys above say 0, as all do that stand on other ground.
    const levels = { [shift - 1]: at(CELLAR, 50), [shift]: at(HALL, 50), [shift + 1]: at(ROOMS), [shift + 2]: at(LOFT) };
    const heights = (level: number, reset = false) => {
      show({ ...state(0, 0, levels, level), ...(shift !== 0 && { ground: shift }) }, 0, reset);
      const camera = scene.frame(1000)[0];
      assert.equal(camera, 0.5 - scene.spot(0, 0, level).height / 24, 'the view is on the player');
      return Object.fromEntries([...world.objects.values()].flatMap(({ id }) => {
        const [height, face] = [scene.stand(id)?.foot.height, scene.find(id)?.object.face];
        return face! > 10 ? [[face, height! - shift * 50]] : [];
      }));
    };
    const all = { [CELLAR]: 0, [HALL]: 50, [ROOMS]: 100, [LOFT]: 150 };
    const upTo = (top: number) => Object.fromEntries(Object.entries(all).filter(([face]) => Number(face) <= top));
    // Whoever is under a floor sees nothing of what is above.
    for (const reset of [true, false]) for (const [level, top] of [[0, HALL], [1, ROOMS], [2, LOFT], [1, ROOMS], [0, HALL], [-1, CELLAR]] as const) assert.deepEqual(heights(shift + level, reset), upTo(top), `from level ${level}`);
  }
});

test('the storeys of a house beside the player do not move when they go upstairs', () => {
  const { scene, show, drawn, cover } = start();
  const [ground, floor] = [tile([object(FLOOR, 1, { height: 50 })], { height: 50 }), tile([object(FLOOR, 1), object(WALL, 2)])];
  const heightOf = () => scene.stand(drawn(2)[0]!['id'])!.foot.height;
  for (const level of [0, 1, 0]) {
    cover.apply(over(0), state(0, 0, {}, level));
    show(state(0, 0, { 0: { '0,0': ground, '5,5': ground }, 1: { '5,5': floor } }, level));
    assert.equal(heightOf(), 100, `from level ${level}`);
  }
});

/** Where everything is drawn, and how high. */
const placesOf = ({ world, scene }: ReturnType<typeof start>) => [...world.objects.values()]
  .map(({ id, level: at, tile: place }) => `${at} ${place} ${scene.find(id)!.object.face}: ${scene.stand(id)!.foot.height}`).sort();

test('upstairs, nothing moves while the ground below comes and goes', () => {
  const it = start();
  const { scene, show, cover } = it;
  const ground = tile([object(FLOOR, 1, { height: 50 })], { height: 50 });
  const all = ['0,0', '1,0', '2,0', '3,0'];
  const hall = (...at: string[]) => Object.fromEntries(at.map((each) => [each, ground]));
  // The wall at 3,0 has no floor of its own.
  const upstairs = Object.fromEntries(all.map((at, x) => [at, tile([...(x < 3 ? [object(FLOOR, 1)] : []), object(WALL, 2 + x)])]));
  cover.apply(over(0), state(0, 0, {}, 1));
  show(state(0, 0, { 0: hall(...all), 1: upstairs }, 1));
  const before = placesOf(it).filter((each) => each.startsWith('1 '));
  assert.ok(before.includes('1 3,0 5: 100'));
  const steps: Record<number, Tiles>[] = [{ 0: hall('0,0', '1,0') }, { 0: {} }, { 0: hall('2,0', '3,0') }, {}, { 0: hall('1,0') }, {}];
  steps.forEach((below, step) => {
    const x = step % 3;
    show(state(x, 0, { ...below, 1: upstairs }, 1), step);
    assert.deepEqual(placesOf(it).filter((each) => each.startsWith('1 ')), before, `step ${step}`);
    assert.equal(scene.frame(step)[0], x + 0.5 - 100 / 24, `the view at step ${step}`);
  });
});

test('ground that is another now lifts what is above it, also a wall without a floor', () => {
  const { scene, show, drawn, cover } = start();
  cover.apply(over(0), state(9, 9, {}));
  const upstairs = { '0,0': tile([object(WALL, 2)]), '5,0': tile([object(FLOOR, 1), object(WALL, 3)]) };
  for (const height of [50, 20, 0, 30]) {
    const ground = tile([object(FLOOR, 1, { height })], { height });
    show(state(9, 9, { 0: { '0,0': ground, '5,0': ground }, 1: upstairs }));
    assert.deepEqual([2, 3].map((face) => scene.stand(drawn(face)[0]!['id'])!.foot.height), [50 + height, 50 + height]);
  }
});

test('the ground is forgotten far away and on a new map', () => {
  const { scene, show, cover } = start();
  const [hall, upstairs] = [{ '0,0': tile([object(FLOOR, 1, { height: 50 })], { height: 50 }) }, { '0,0': tile([object(FLOOR, 1)]) }];
  const height = (x: number, levels: Record<number, Tiles>, reset = false) => {
    cover.apply(over(0), state(x, 0, {}, 1));
    show(state(x, 0, levels, 1), 0, reset);
    return scene.spot(0, 0, 1).height;
  };
  assert.deepEqual([height(0, { 0: hall, 1: upstairs }), height(40, { 1: upstairs }), height(41, { 1: upstairs }), height(0, { 1: upstairs })], [100, 100, 50, 50]);
  assert.deepEqual([height(0, { 0: hall, 1: upstairs }), height(0, { 1: upstairs }, true)], [100, 50]);
});

test('what a whole map says of the ground counts before what was seen', () => {
  const { scene, show, cover } = start(undefined, undefined, { whole: true, version: 0, stops: () => undefined, height: (_, x) => (x === 0 ? 50 : undefined) });
  const ground = tile([object(FLOOR, 1, { height: 20 })], { height: 20 });
  const at = state(0, 0, { 0: { '0,0': ground, '1,0': ground }, 1: { '0,0': tile([object(FLOOR, 1)]), '1,0': tile([object(FLOOR, 1)]) } }, 1);
  cover.apply(over(0), at);
  show(at);
  assert.deepEqual([scene.spot(0, 0, 1).height, scene.spot(1, 0, 1).height], [100, 70]);
});

test('however levels come and go, all is as high as for one who has seen the same ground at once', () => {
  let seed = 11;
  const chance = (below: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 2 ** 32) * below); };
  const DECK = 30;
  let recalled = 0;
  for (let run = 0; run < 30; run += 1) {
    const kept = start();
    let [seen, levels, ground, px, py]: [Tiles, Record<number, Tiles>, number, number, number] = [{}, {}, 0, 0, 0];
    const within = (tiles: Tiles, reach: number) => Object.fromEntries(Object.entries(tiles).filter(([at]) => {
      const [x, y] = at.split(',').map(Number);
      return Math.max(Math.abs(x! - px), Math.abs(y! - py)) <= reach;
    }));
    /** The ground does not move, but that of another level is another. */
    const base = (x: number) => [0, 20, 50][((x >> 2) + ground + 3) % 3]!;
    const isDeck = (x: number, y: number) => (x + y) % 5 === 0;
    for (let step = 0; step < 20; step += 1) {
      // Now and then far along one of the axes and back, where all but the memory has forgotten the place.
      if (chance(4) === 0) px = px === 0 ? 45 : 0;
      if (chance(4) === 0) py = py === 0 ? 45 : 0;
      if (chance(8) === 0) [ground, seen, levels] = [-1 - ground, {}, {}];
      const own = ground + chance(2);
      levels = Object.fromEntries([-1, 0, 1, 2].filter((depth) => depth === own || chance(4) > 0).map((depth) => {
        const tiles = within(levels[depth] ?? {}, 29);
        for (let i = 0; i < 12; i += 1) {
          const [x, y] = [px + 2 + chance(8), py + 2 + chance(5)];
          const height = depth === ground ? base(x) : 0;
          if (chance(3) === 0) delete tiles[`${x},${y}`];
          else if (depth === ground) tiles[`${x},${y}`] = tile([object(FLOOR, 1, { height }), ...(isDeck(x, y) ? [object(FLOOR + 7, 6, { height: height + DECK })] : [])], { height: height + (isDeck(x, y) ? DECK : 0) });
          else tiles[`${x},${y}`] = tile([...(chance(2) ? [object(FLOOR, 1)] : []), ...(chance(3) ? [] : [object(FLOOR + 7, 6, { height: 6 })]), object(WALL, 2 + chance(3))]);
        }
        return [depth, tiles];
      }));
      seen = { ...within(seen, 40), ...levels[ground] };
      const next = { ...state(px, py, levels, own), ground };
      const fresh = start();
      for (const { cover } of [kept, fresh]) cover.apply(over(0), next);
      kept.show(next, step);
      fresh.show({ ...state(px, py, { [own]: {}, [ground]: seen }, own), ground }, step);
      fresh.show(next, step);
      const where = `run ${run}, step ${step}`;
      const count = Object.values(levels).flatMap((tiles) => Object.values(tiles)).reduce((sum, { objects }) => sum + objects.size, 0);
      wait(fresh.scene, step, framesFor(count));
      // Storeys above may come some frames later, but what is there is right, and the rest is there at once.
      const [all, atOnce] = [placesOf(fresh), placesOf(kept)];
      const isBelow = (place: string) => parseInt(place) <= own;
      assert.deepEqual(atOnce.filter(isBelow), all.filter(isBelow), where);
      assert.deepEqual(atOnce.filter((place) => !all.includes(place)), [], where);
      for (const [depth, tiles] of Object.entries(levels)) for (const [at, { objects }] of Object.entries(tiles)) {
        const [level, x, y] = [Number(depth), ...at.split(',').map(Number)] as [number, number, number];
        if (level > ground && !seen[at]) continue;
        if (level > ground && !levels[ground]?.[at]) recalled += 1;
        const below = level * 50 + (level > ground ? base(x) + (isDeck(x, y) ? DECK : 0) : 0);
        const floors = [0, 1, 2].map((subLayer) => objects.get(FLOOR + 7 * subLayer)?.height ?? 0);
        assert.deepEqual([undefined, 0, 1, 2].map((subLayer) => kept.scene.spot(x, y, level, subLayer).height), [Math.max(...floors), ...floors].map((floor) => below + floor), `${where}, ${depth} ${at}`);
      }
      wait(kept.scene, step, framesFor(count));
      assert.deepEqual(placesOf(kept), all, where);
    }
  }
  assert.ok(recalled > 500, `only ${recalled} tiles stood on ground out of sight`);
});

test('a picture with a zoom below 0 has its size', () => {
  const { show, drawn } = start();
  const scale = (zoom: readonly [number, number]) => {
    show(state(0, 0, { 0: { '3,0': tile([object(ITEM, 2, { zoom })]) } }));
    return drawn(2)[0]!['scale'];
  };
  assert.deepEqual([scale([-100, 0]), scale([-50, -200]), scale([150, -3000])], [[1, 1], [0.5, 2], [1.5, 16]]);
});

test('the game turns things anticlockwise, and Tilewright clockwise', () => {
  const look = (rotate: number) => {
    const { show, drawn } = start();
    show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1), object(ITEM, 2, { rotate })]) } }));
    const [{ rotation, pivot }] = drawn(2) as [Record<string, unknown>];
    return { rotation, pivot };
  };
  const [left, right] = [look(50), look(-50)];
  assert.deepEqual([left.rotation, right.rotation], [-50, 50]);
  assert.deepEqual(left.pivot, right.pivot, 'the box around it is the same');
});

test('a half wall gets its upper half, and loses it with the wall', () => {
  const { show, drawn, world, scene } = start();
  show(state(0, 0, { 0: { '0,0': tile([object(WALL, 2, { double: true })]) } }));
  assert.deepEqual(drawn(2).map((each) => each['z']), [0, 24]);
  for (const each of drawn(2)) assert.equal(scene.find(each['id'])?.object.face, 2);
  show(state(0, 0, { 0: { '0,0': tile([]) } }));
  assert.equal(world.objects.size, 0);
});

test('a larger object is drawn once, over all of its tiles', () => {
  const { show, drawn, world } = start();
  // Part 3 of a two by two shape carries the picture.
  show(state(0, 0, { 0: { '4,4': tile([object(WALL, 0, { part: 0x30 })]), '5,5': tile([object(WALL, 2, { part: 0x33 })]) } }));
  assert.equal(world.objects.size, 1);
  assert.deepEqual(drawn(2)[0]!['tile'], [4, 4]);
  assert.deepEqual(drawn(2)[0]!['footprint'], [2, 2]);
});

test('a floor with an empty picture is not drawn, or what stands below would end at it, but things stand on it', () => {
  const { show, drawn, cover } = start(new Set(), { 2: 'trans.101', 3: 'transporter.101' });
  cover.apply(over(0), state(0, 0, { 0: {} }));
  show(state(4, 4, { 0: { '0,0': tile([object(FLOOR, 1), object(WALL, 4)]), '1,0': tile([object(FLOOR, 3)]) }, 1: { '0,0': tile([object(FLOOR, 2, { height: 10 }), object(WALL, 5)], { height: 10 }) } }));
  assert.deepEqual([1, 2, 3, 4, 5].map((face) => drawn(face).length), [1, 0, 1, 1, 1]);
  assert.equal(drawn(5)[0]!['z'], 0, 'on the floor at 10');
});

test('the flat front of a roof made of walls lets the wall below it go on behind it', () => {
  const { show, drawn, cover } = start(new Set(), { 2: 'fwall_fstone2d.d.101', 3: 'fwall_fstone2.d.101' });
  cover.apply(over(0), state(0, 0, { 0: {} }));
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1)]) }, 1: { '5,0': tile([object(WALL, 2, { roof: true })]), '7,0': tile([object(WALL, 3, { roof: true })]) } }));
  assert.deepEqual([drawn(2)[0]!['overhead'], drawn(3)[0]!['overhead']], [undefined, true]);
});

test('a wall that reaches above the road over it goes on from there, and drawn where it was', () => {
  const { show, drawn, scene } = start();
  for (const [height, up] of [[0, 48], [5, 43]] as const) {
    const { show: before, drawn: alone } = start();
    show(state(0, 0, { 0: bridge({ '3,7': [object(WALL, 2, { height })] }) }));
    before(state(0, 0, { 0: { '3,7': tile([object(FLOOR, 1), object(WALL, 2, { height })]) } }));
    const same = ({ id, ...rest }: Record<string, any>) => rest;
    const [whole, parapet] = drawn(2).map(same);
    assert.deepEqual(whole, same(alone(2)[0]!), 'the wall itself is as without the road');
    const { frame, pivot, z } = whole!;
    assert.deepEqual(parapet, { ...whole, z: z + up, pivot: [pivot[0], pivot[1] - up], frame: { ...frame, height: frame.height - up } }, 'still behind what is on the road');
    assert.deepEqual(drawn(2).map(({ id }) => scene.find(id)?.object.face), [2, 2]);
  }
  show(state(0, 0, { 0: bridge({}) }));
  assert.equal(drawn(2).length, 0, 'both go together');
  const { show: two, drawn: under } = start();
  const roads = [object(FLOOR + 7, 3, { height: 20 }), object(FLOOR + 14, 3, { height: 40 })];
  two(state(0, 0, { 0: { '3,7': tile([object(FLOOR, 1), ...roads, object(WALL, 2)]) } }));
  assert.deepEqual(under(2).map(({ z }) => z), [0, 20], 'from the lower of two roads on');
  // Things below the road end there, and so would a wall that a map scales so that the road cuts through a row. There are none.
  for (const other of [object(ITEM, 2), object(WALL, 2, { zoom: [100, 66] }), object(WALL, 2, { zoom: [100, 90] })]) {
    const { show: lay, drawn: laid } = start();
    lay(state(0, 0, { 0: bridge({ '3,7': [other] }) }));
    assert.equal(laid(2).length, 1);
  }
});

test('one of the new pictures of a wall goes on above the road over it too, in both sizes', () => {
  const file = (id: number, detail: number) => ({ texture: { id } as never, frame: { x: 0, y: 0, width: 52 * detail, height: 85 * detail }, fine: { detail, foot: [26 * detail, 73 * detail] as const } });
  const sprite: Sprite = { ...file(90, 2), half: file(91, 1) };
  const old = { texture: { id: 1 } as never, frame: { x: 0, y: 0, width: 48, height: 23 } };
  const art: Sprites = { get: (face) => (face === 5 ? sprite : old), loading: () => false, outline: () => undefined, pieces: () => undefined, name: () => 'x' };
  for (const [fine, detail] of [[true, 2], [false, 1]] as const) {
    const world = new FakeWorld();
    const scene = new Scene(world as unknown as World, art, [], new Cover(), mason({ ...MATERIALS, fine } as never));
    scene.apply({ state: state(0, 0, { 0: bridge({ '3,7': [object(WALL, 5)] }) }), reset: true, changed: new Map(), hits: [] }, new Set(), 0);
    const parts = [...world.objects.values()].filter(({ texture }) => texture.id >= 90).map(({ frame, pivot, scale, z }) => [z, frame.height, pivot, scale]);
    const size = [1 / detail, 1 / detail];
    assert.deepEqual(parts, [[0, 85 * detail, [26 * detail, 85 * detail], size], [48, 37 * detail, [26 * detail, 37 * detail], size]]);
  }
});

test('a mask over several tiles is ground on each of them that has a floor', () => {
  const { show, drawn, world, missing, scene } = start(new Set([1002]));
  const mask = tile([object(FLOOR, 5), object(FLOOR + 1, 2, { part: 0x30 })]);
  const floor = tile([object(FLOOR, 5)]);
  show(state(0, 0, { 0: { '4,4': mask, '5,4': floor, '4,5': floor } }));
  assert.equal(drawn(2).length + drawn(1002).length, 0, 'waits for its pieces');
  missing.clear();
  scene.refresh(0);
  world.submit();
  assert.deepEqual(drawn(1002).map(({ anchor, tile: at, footprint }) => [anchor, at, footprint]), [['ground', [4, 4], undefined], ['ground', [5, 4], undefined], ['ground', [4, 5], undefined]]);
  for (const { id } of drawn(1002)) assert.equal(scene.find(id)?.object.face, 2);
  show(state(0, 0, { 0: { '4,4': floor, '5,4': floor, '4,5': floor } }));
  assert.equal(drawn(1002).length, 0);
});

test('a wide bed is two narrow ones under whoever is on them, and goes as one', () => {
  const { show, drawn, scene } = start(new Set(), { 2: 'bed_double.171', 3: 'table.101' });
  const ground = tile([object(FLOOR, 5)]);
  show(state(0, 0, { 0: { '4,4': tile([object(FLOOR, 5), object(ITEM + 1, 2, { part: 0x30 })]), '5,5': ground, '8,8': tile([object(FLOOR, 5), object(ITEM + 1, 3, { part: 0x30 })]) } }));
  assert.deepEqual(drawn(1002).map(({ anchor, tile: at, footprint, underfoot }) => [anchor, at, footprint, underfoot]), [['standing', [4, 4], [1, 2], true], ['standing', [5, 4], [1, 2], true]]);
  assert.deepEqual(drawn(1002).map(({ rank, subLayer }) => rank === WALL && subLayer > 0), [true, true], 'after the walls beside it and before people');
  assert.deepEqual(drawn(1002).map(({ hides }) => hides), [false, false], 'and hides nobody');
  assert.deepEqual([drawn(2).length, drawn(3).length, drawn(3)[0]!['footprint'], drawn(3)[0]!['underfoot']], [0, 1, [2, 2], undefined], 'nobody walks on a table');
  for (const { id } of drawn(1002)) assert.equal(scene.find(id)?.object.face, 2);
  show(state(0, 0, { 0: { '4,4': ground, '5,5': ground } }), 1000);
  assert.equal(drawn(1002).length, 0);
});

test('both halves of a bed stand on the floor and at the height of the whole, also where a tile before it is not known', () => {
  const floor = tile([object(FLOOR, 5, { height: 50 })], { height: 50 });
  const bed = object(ITEM + 1, 2, { part: 0x30, height: 4, align: -8, alpha: 128 });
  for (const front of [{ '5,5': floor }, {}]) {
    const { show, drawn } = start(new Set(), { 2: 'bed_double.171' });
    show(state(0, 0, { 0: { '4,4': tile([object(FLOOR, 5, { height: 50 }), bed], { height: 50 }), '5,4': floor, '4,5': floor, ...front } }));
    // Tilewright adds the floor of the front tile of each half, and 0 where it knows none.
    assert.deepEqual(drawn(1002).map(({ z }) => z), [4, '5,5' in front ? 4 : 54]);
    assert.deepEqual(drawn(1002).map(({ offset, alpha }) => [offset, alpha]), [[[-8, 0], 128 / 255], [[-8, 0], 128 / 255]]);
  }
});

test('open ground fades out where the known ends, but the floors of upper storeys do not', () => {
  const fogAt = (at: number, ground?: number) => {
    const { world, show } = start();
    show({ ...state(4, 4, { [at]: { '4,4': tile([object(FLOOR, 1)]) } }, at), ...(ground !== undefined && { ground }) });
    const { tiles, origin, width } = world.set['setFog']!.get(at);
    return tiles[(4 - origin[1]) * width + 5 - origin[0]];
  };
  assert.deepEqual([fogAt(0), fogAt(1), fogAt(1, 1), fogAt(-1)].map((fog) => fog > 0), [false, true, false, false]);
});

test('a tree stands on the tiles of its trunk, where its picture was before', () => {
  const { show, drawn } = start(new Set(), { 2: 'lo_tree6.101', 3: 'lo_tree7.101', 4: 'house.101' }, undefined, { 2: 96, 3: 192, 4: 96 });
  show(state(0, 0, { 0: { '2,2': tile([object(WALL, 2, { part: 0x30 })]), '6,6': tile([object(WALL, 3, { part: 0xf0 })]), '2,8': tile([object(WALL, 4, { part: 0x30 })]) } }));
  const of = (face: number) => { const { tile: at, footprint, pivot } = drawn(face)[0]!; return [at, footprint, pivot]; };
  assert.deepEqual([of(2), of(4)], [[[3, 3], undefined, [48, 60]], [[2, 8], [2, 2], [48, 60]]]);
  // The front corner of the middle four of sixteen tiles is one tile up from that of all.
  assert.deepEqual(of(3), [[7, 7], [2, 2], [96, 36]]);
});

test('creatures glide from tile to tile and keep their identity', () => {
  const { show, drawn, scene } = start();
  const wolf = object(LIVING, 7, { target: { id: 42, friend: false } });
  show(state(0, 0, { 0: { '3,3': tile([wolf]), '0,0': tile([me]) } }), 1000);
  const { id } = drawn(7)[0]!;
  show(state(0, 0, { 0: { '4,3': tile([{ ...wolf }]), '0,0': tile([me]) } }), 5000);
  assert.equal(drawn(7).length, 1);
  assert.equal(drawn(7)[0]!['id'], id);
  assert.deepEqual([drawn(7)[0]!['tile'], drawn(7)[0]!['offset']], [[3, 3], [0, 0]], 'still where it was');
  scene.frame(6000);
  assert.deepEqual(drawn(7)[0]!['tile'], [4, 3]);
  assert.deepEqual(drawn(7)[0]!['offset'].map(Math.abs), [0, 0]);
  show(state(0, 0, { 0: { '0,0': tile([me]) } }), 7000);
  scene.frame(7300);
  assert.equal(drawn(7).length, 0);
});

test('the faint light around the player moves in eighths of a tile, and what they carry in sixteenths', () => {
  const light = (more: Partial<MapObject>) => {
    const { show, scene, world } = start();
    const at = state(0, 0, { 0: { '0,0': tile([object(LIVING, 9, { off: [0.2, 0], ...more })]) } });
    show({ ...at, player: { ...at.player, off: [0.2, 0] } });
    scene.frame(5000);
    return world.set['setLight']!.get(1).position;
  };
  assert.deepEqual([light({}), light({ emitter: { radius: 5, flicker: false, color: [255, 200, 100] } })], [[0.75, 0.5], [0.6875, 0.5]]);
});

test('what is between two tiles is drawn there, and walks from there', () => {
  const { show, drawn, scene, world } = start();
  const light = { radius: 5, flicker: false, color: [255, 200, 100] as const };
  const wolf = object(LIVING, 7, { target: { id: 42, friend: false }, off: [0.25, -0.5] });
  const here = (its: MapObject, at = '3,3') => state(0, 0, { 0: { [at]: tile([its]), '5,5': tile([object(ITEM, 8, { off: [-0.5, 0.25], align: 3, emitter: light })]), '0,0': tile([me]) } });
  show(here(wolf), 1000);
  assert.deepEqual([drawn(7)[0]!['tile'], drawn(7)[0]!['offset']], [[3, 3], [18, -3]]);
  assert.deepEqual([drawn(8)[0]!['tile'], drawn(8)[0]!['offset']], [[5, 5], [-15, -3]]);
  assert.ok([...world.set['setLight']!.values()].some(({ position }) => position[0] === 5 && position[1] === 5.75), 'its light is with it');
  assert.deepEqual(scene.actor(42), { x: 3.25, y: 2.5, height: 0 });
  // To another place on the same tile, and over its edge.
  show(here({ ...wolf, off: [0.25, 0.25] }), 5000);
  assert.deepEqual(drawn(7)[0]!['offset'], [18, -3], 'still where it was');
  scene.frame(6000);
  assert.deepEqual([drawn(7)[0]!['tile'], drawn(7)[0]!['offset']], [[3, 3], [0, 6]]);
  show(here({ ...wolf, off: [-0.5, 0.25] }, '4,3'), 9000);
  assert.deepEqual([drawn(7)[0]!['tile'], drawn(7)[0]!['offset']], [[3, 3], [0, 6]], 'still on the tile that it comes from');
  scene.frame(10_000);
  assert.deepEqual([drawn(7)[0]!['tile'], drawn(7)[0]!['offset']], [[4, 3], [-18, -3]]);
});

test('lamps between tiles keep to their own places, and off the wall', () => {
  const { world, show } = start(new Set(), { 2: 'wall_stone4.d.111' });
  const emitter = { radius: 5, flicker: false, color: [255, 200, 100] as const };
  const torch = (layer: number, off?: readonly [number, number]) => object(layer, 8, { emitter, ...(off && { off }) });
  const lamps = (...objects: MapObject[]) => {
    show(state(0, 0, { 0: { '3,3': tile([object(WALL, 2), ...objects]), '0,0': tile([me]) } }), 0, true);
    return [...world.set['setLight']!].filter(([id]) => id !== 1).map(([, { position }]) => position);
  };
  assert.deepEqual(lamps(torch(6)), [[3.5, 3.5 + 0.62]]);
  assert.deepEqual(lamps(torch(6, [-0.5, -0.5]), torch(13, [0.25, 0])), [[3, 3], [3.75, 3.5]]);
});

test('the view is on the player, also between two tiles', () => {
  const { show, scene } = start();
  const at = (off: readonly [number, number], ...self: MapObject[]): MapState => {
    const now = state(2, 2, { 0: { '2,2': tile([object(FLOOR, 1), ...self]) } });
    return { ...now, player: { ...now.player, off } };
  };
  show(at([0.25, -0.25]), 0);
  assert.deepEqual(scene.frame(0), [2.75, 2.25], 'before their own picture is there');
  show(at([0.25, -0.25], { ...me, off: [0.25, -0.25] }), 1000);
  assert.deepEqual(scene.frame(1000), [2.75, 2.25]);
  show(at([-0.25, -0.25], { ...me, off: [-0.25, -0.25] }), 2000);
  assert.deepEqual(scene.frame(9000), [2.25, 2.25]);
});

/** Some heights and zooms leave the player between two pixels where they stand, so what stands still is tested too. */
test('the view goes by whole pixels, and the player with it, walking and standing still', () => {
  const near = (a: number, b: number, why: string) => assert.ok(Math.abs(a - b) < 1e-6, `${why}: ${a}, not ${b}`);
  for (const zoom of [1, 1.5, 2, 3]) for (const way of ['live', 'from tile to tile']) {
    const { show, scene, drawn, world } = start();
    world.whole = true;
    const at = (x: number) => state(x, 2, { 0: Object.fromEntries([2, 3, 4].map((each) => [`${each},2`, tile([object(FLOOR, 1, { height: 5 }), ...(each === x ? [me] : [])], { height: 5 })])) });
    let [turned, moved] = [0, 0], last: number | undefined;
    for (let now = 0; now <= 3000; now += 10) {
      if (now % 300 === 0 && now <= 600) show(at(2 + now / 300), now);
      const live = { level: 0, x: 2 + Math.min(2, now / 703), y: 2, jump: 1, label: 'Ingo' };
      const [u, v] = scene.frame(now, way === 'live' ? live : undefined, undefined, zoom);
      const why = `${way}, zoom ${zoom}, ${now} ms`;
      const view = [(u - v) * 24, (u + v) * 12] as const;
      for (const each of view) near(each * zoom, Math.round(each * zoom), `a whole pixel, ${why}`);
      assert.deepEqual(world.set['setRoundFog']!.get('').center, [u, v], `the fog, ${why}`);
      const { tile: [x, y], offset: [right, down], z = 0 } = drawn(9)[0]! as { tile: [number, number]; offset: [number, number]; z?: number };
      near((x - y) * 24 + right, view[0], `across, ${why}`);
      near((x + y + 1) * 12 + down - z - 5, view[1], `down, ${why}`);
      const [name] = [...scene.labels()].filter(({ text }) => text === 'Ingo');
      assert.equal(name !== undefined, way === 'live', why);
      if (name) near((name.spot.x - name.spot.y) * 24, view[0], `the name, ${why}`);
      if (last !== undefined && last !== u) [turned, moved] = [turned + 1, now];
      last = u;
    }
    assert.ok(turned > 40 && moved < 2500, `${way}, zoom ${zoom}: ${turned} moves, the last at ${moved} ms`);
  }
});

test('whoever keeps pace with the player keeps still in the view, and whoever stands does so on the ground', () => {
  const near = (a: readonly number[], b: readonly number[], why: string) => assert.ok(a.every((each, at) => Math.abs(each - b[at]!) < 1e-6), `${why}: ${a}, not ${b}`);
  const onScreen = (x: number, y: number) => [(x - y) * 24, (x + y) * 12] as const;
  const [mate, idler] = [object(LIVING, 7, { target: { id: 42, friend: true } }), object(LIVING, 8, { target: { id: 43, friend: true } })];
  for (const zoom of [1, 1.5, 2, 3]) for (const isLive of [true, false]) {
    const { show, scene, drawn, world } = start();
    world.whole = true;
    // At this height the view is beside its place also where everybody has stopped.
    const at = (x: number) => state(x, 2, { 0: Object.fromEntries([2, 3, 4].flatMap((i) => [2, 3, 4].map((j) => {
      const people = [...(i === x && j === 2 ? [me] : []), ...(!isLive && i === x && j === 3 ? [mate] : []), ...(!isLive && i === 3 && j === 4 ? [idler] : [])];
      return [`${i},${j}`, tile([object(FLOOR, 1, { height: 5 }), ...people], { height: 5 })];
    }))) });
    const place = (face: number) => {
      const { tile: [x, y], offset: [right, down], z = 0 } = drawn(face)[0]! as { tile: [number, number]; offset: [number, number]; z?: number };
      const [across, along] = onScreen(x, y);
      return [across + right, along + down - z] as const;
    };
    for (let now = 0; now <= 3000; now += 10) {
      if (now % 300 === 0 && now <= 600) show(at(2 + now / 300), now);
      const x = 2 + Math.min(1.93, now / 703);
      const others = [{ key: 1, who: 42, level: 0, x: x + 0.31, y: 2.52, object: mate, label: 'Berta' }, { key: 2, who: 43, level: 0, x: 3.3, y: 4.2, object: idler, label: 'Kim' }];
      if (isLive) scene.frame(now, { level: 0, x, y: 2, jump: 1, label: 'Ingo' }, others, zoom);
      else scene.frame(now, undefined, undefined, zoom);
      const why = `${isLive ? 'live' : 'from tile to tile'}, zoom ${zoom}, ${now} ms`;
      const [here, own, still] = [place(7), place(9), place(8)];
      near(still, isLive ? onScreen(3.3, 4.2) : onScreen(3, 4), `on the ground, ${why}`);
      if (isLive ? now > 0 && now < 1350 : now >= 300 && now < 900) near([here[0] - own[0], here[1] - own[1]], isLive ? onScreen(0.31, 0.52) : onScreen(0, 1), `in step, ${why}`);
      if (now > 1400) near(here, isLive ? onScreen(4.24, 2.52) : onScreen(4, 3), `on the ground again, ${why}`);
      if (!isLive) continue;
      const across = [scene.actor(42)!, ...['Berta', 'Kim'].map((name) => [...scene.labels()].find(({ text }) => text === name)!.spot)].map((spot) => onScreen(spot.x, spot.y)[0]);
      near(across, [here[0], here[0], still[0]], `the mark and the names, ${why}`);
    }
  }
});

test('creatures and items fade in and out, and what is going cannot be picked or marked', () => {
  const { show, drawn, scene, world } = start();
  const wolf = object(LIVING, 7, { target: { id: 42, friend: false } });
  const key = object(ITEM, 8, { alpha: 51 });
  const nothing = state(0, 0, { 0: { '0,0': tile([me]) } });
  const both = (...objects: MapObject[]) => state(0, 0, { 0: { '0,0': tile([me]), '3,3': tile(objects) } });
  const alphas = () => [7, 8, 9].map((face) => drawn(face).map((each) => Math.round((each['alpha'] ?? 1) * 1000) / 1000).join());
  show(nothing, 0);
  show(both(wolf, key), 1000);
  assert.deepEqual(alphas(), ['0', '0', '1']);
  scene.frame(1125);
  assert.deepEqual(alphas(), ['0.5', '0.1', '1']);
  assert.equal(drawn(7)[0]!['shadow'].strength, 0.5);
  // Sent again, they go on appearing.
  show(both({ ...wolf }, { ...key }), 1125);
  assert.deepEqual(alphas(), ['0.5', '0.1', '1']);
  scene.frame(1250);
  assert.deepEqual(alphas(), ['1', '0.2', '1']);
  show(both({ ...wolf }, { ...key }), 1300);
  assert.deepEqual(alphas(), ['1', '0.2', '1'], 'nothing blinks');

  show(nothing, 2000);
  assert.deepEqual(alphas(), ['1', '0.2', '1']);
  for (const [face, id] of [[7, drawn(7)[0]!['id']], [8, drawn(8)[0]!['id']]] as const) {
    assert.equal(drawn(face)[0]!['pickable'], false);
    assert.equal(scene.find(id), undefined);
  }
  assert.equal(scene.actor(42), undefined);
  scene.frame(2125);
  assert.deepEqual(alphas(), ['0.5', '0.1', '1']);
  // Back again before they were gone: one of each, from where it was.
  show(both(wolf, key), 2125);
  assert.deepEqual(alphas(), ['0.5', '0.1', '1']);
  assert.ok([7, 8].every((face) => drawn(face)[0]!['pickable'] !== false));
  scene.frame(2300);
  show(nothing, 3000);
  scene.frame(3249);
  assert.equal(drawn(7).length, 1);
  scene.frame(3250);
  assert.deepEqual([drawn(7).length, drawn(8).length, world.objects.size], [0, 0, 1]);
});

test('an item that makes room for another on its tile does not blink', () => {
  const { show, drawn } = start();
  const on = (...objects: MapObject[]) => state(0, 0, { 0: { '0,0': tile([me]), '3,3': tile(objects) } });
  show(on(object(ITEM, 8)), 0);
  show(on(object(ITEM, 7), object(ITEM + 7, 8)), 1000);
  assert.deepEqual([7, 8].map((face) => drawn(face).map((each) => each['alpha'])), [[0], [undefined]]);
});

test('without frames, as in a background tab, what went is gone with the next update', () => {
  const { show, world } = start();
  for (let id = 1; id < 20; id += 1) {
    show(state(0, 0, { 0: { '0,0': tile([me]), '3,3': tile([object(LIVING, 7, { target: { id, friend: false } })]) } }), id * 1000);
    assert.ok(world.objects.size <= 3);
  }
});

test('nothing fades on a new map, and nothing of the last one or of a level that is gone stays', () => {
  const { show, drawn, world, cover } = start();
  cover.apply(over(0), state(0, 0, { 0: {} }));
  const wolf = object(LIVING, 7, { target: { id: 42, friend: false } });
  show(state(0, 0, { 0: { '0,0': tile([me]) }, 1: { '3,3': tile([wolf, object(ITEM, 8)]) } }), 0);
  assert.deepEqual([7, 8].map((face) => drawn(face)[0]!['alpha']), [undefined, undefined]);
  show(state(0, 0, { 0: { '0,0': tile([me]) } }), 1000);
  assert.equal(world.objects.size, 1);
  show(state(0, 0, { 0: { '0,0': tile([me]), '3,3': tile([wolf]) } }), 2000);
  show(state(0, 0, { 0: { '0,0': tile([me]) } }), 3000);
  assert.equal(world.objects.size, 2, 'on its way out');
  show(state(0, 0, { 0: { '0,0': tile([me]) } }), 3010, true);
  assert.equal(world.objects.size, 1);
});

test('a large item whose picture comes with another of its parts does not blink', () => {
  const { show, drawn, scene } = start();
  const part = (face: number, number: number) => tile([object(ITEM, face, { part: 0x30 | number })]);
  show(state(0, 0, { 0: { '0,0': tile([me]) } }), 0);
  show(state(0, 0, { 0: { '0,0': tile([me]), '4,4': part(8, 0), '5,4': part(0, 1) } }), 1000);
  scene.frame(2000);
  show(state(0, 0, { 0: { '0,0': tile([me]), '4,4': part(0, 0), '5,4': part(8, 1) } }), 3000);
  assert.deepEqual(drawn(8).map(({ alpha = 1, tile: at }) => [alpha, at]), [[1, [4, 4]]]);
});

const bare = (): Tiles => Object.fromEntries([3, 4].map((x) => [`${x},3`, tile([object(FLOOR, 1)])]));

test('whoever walks is drawn from the tile that they are nearer to, toward the viewer and away', () => {
  for (const [from, to] of [[3, 4], [4, 3]] as const) {
    const { show, drawn, scene } = start();
    const wolf = object(LIVING, 7, { target: { id: 42, friend: false } });
    const at = (x: number) => state(0, 0, { 0: { ...bare(), [`${x},3`]: tile([object(FLOOR, 1), { ...wolf }]) } });
    show(at(from), 1000);
    show(at(to), 5000);
    assert.deepEqual([drawn(7)[0]!['tile'], drawn(7)[0]!['offset']], [[from, 3], [0, 0]], 'nothing has moved yet, so nothing changes places');
    const places: [number, number][] = [];
    for (let now = 5000; now <= 9000; now += 10) {
      scene.frame(now);
      const { tile: [x], offset: [right] } = drawn(7)[0]!;
      places.push([x, x + right / 24]);
    }
    for (const [x, place] of places) assert.ok(Math.abs(place - x) <= 0.5 + 1e-9, `${place} from ${x}`);
    assert.deepEqual(places.at(-1), [to, to]);
  }
});

test('the camera follows the player\'s own figure, which has no target', () => {
  const { show, scene } = start();
  show(state(0, 0, { 0: { '0,0': tile([me]) } }), 1000);
  assert.deepEqual(scene.frame(1000), [0.5, 0.5]);
  show(state(1, 0, { 0: { '1,0': tile([{ ...me }]) } }), 5000);
  const [x] = scene.frame(5100);
  assert.ok(x > 0.5 && x < 1.5, `${x}`);
  assert.deepEqual(scene.frame(9000), [1.5, 0.5]);
});

test('art that arrives late is drawn then; an actor keeps its old picture until it does', () => {
  const { show, drawn, scene, missing } = start(new Set([2, 8]));
  const wolf = object(LIVING, 7, { target: { id: 42, friend: false } });
  show(state(0, 0, { 0: { '0,0': tile([object(WALL, 2)]), '3,3': tile([wolf]) } }), 0);
  assert.equal(drawn(2).length, 0);
  show(state(0, 0, { 0: { '0,0': tile([object(WALL, 2)]), '4,3': tile([{ ...wolf, face: 8 }]) } }), 5000);
  assert.deepEqual([drawn(7).length, drawn(8).length], [1, 0]);
  missing.clear();
  scene.refresh(5100);
  assert.deepEqual([drawn(2).length, drawn(7).length, drawn(8).length], [1, 0, 1]);
});

test('where many tiles waited for art and somebody sees them, each frame draws some, the nearest first, and none is ever half drawn', () => {
  const { show, drawn, scene, missing, world, art } = start(new Set([2, 3]));
  const tiles = Object.fromEntries(Array.from({ length: 256 }, (_, key) => [`${key % 16},${key >> 4}`, tile([object(FLOOR, 1), object(WALL, 2), object(ITEM, 3)])]));
  show(state(7, 7, { 0: tiles }));
  scene.frame(0);
  const count = (face: number) => { world.submit(); return drawn(face).length; };
  assert.deepEqual([count(1), count(2), scene.pending], [256, 0, 0]);
  missing.delete(2);
  art.pending = 256;
  scene.refresh(50, true);
  scene.frame(50);
  assert.deepEqual([count(2), scene.pending], [0, 0], 'a tile waits for all that is on it');
  missing.clear();
  art.pending = 0;
  scene.refresh(100, true);
  const counts: number[] = [];
  while (scene.pending > 0) {
    if (counts.length === 3) scene.refresh(100, true);
    scene.frame(100);
    counts.push(count(2));
    assert.deepEqual([count(1), count(3)], [256, counts.at(-1)]);
    const far = drawn(2).map(({ tile: [x, y] }) => Math.max(Math.abs(x - 7), Math.abs(y - 7)));
    const [inner] = [Math.max(...far)];
    assert.ok(far.length >= (2 * inner - 1) ** 2, 'from the player outwards');
  }
  assert.deepEqual([counts.slice(0, 3), counts.at(-1)], [[27, 54, 81], 256]);
  assert.ok(counts.length <= 11);
});

test('a tile that changes while it is due is drawn at once, as it is now, and only once', () => {
  const { show, drawn, scene, missing, world } = start(new Set([2]));
  const near = Object.fromEntries(Array.from({ length: 200 }, (_, key) => [`${key % 20},${Math.floor(key / 20)}`, tile([object(FLOOR, 1), object(WALL, 2)])]));
  const door = object(WALL, 2, { door: true });
  show(state(0, 0, { 0: { ...near, '30,30': tile([object(FLOOR, 1), door]) } }));
  scene.frame(0);
  missing.clear();
  scene.refresh(100, true);
  const wolf = object(LIVING, 7, { target: { id: 42, friend: false } });
  show(state(0, 0, { 0: { ...near, '30,30': tile([object(FLOOR, 1), { ...door, face: 4 }, wolf]) } }), 100);
  const there = () => { world.submit(); return [4, 7, 2].map((face) => drawn(face).filter(({ tile: [x] }) => x === 30).length); };
  assert.deepEqual(there(), [1, 1, 0]);
  const before = drawn(4)[0]!['id'];
  while (scene.pending > 0) scene.frame(100);
  assert.deepEqual([there(), drawn(4)[0]!['id'], drawn(2).length], [[1, 1, 0], before, 200]);
});

test('people do not wait for the walls beside them', () => {
  const { show, drawn, scene, missing, world, art } = start(new Set([2, 7]));
  show(state(0, 0, { 0: { '3,3': tile([object(FLOOR, 1), object(WALL, 2), object(LIVING, 7, { target: { id: 42, friend: false } })]) } }));
  missing.delete(7);
  art.pending = 1;
  scene.refresh(100, true);
  scene.frame(100);
  world.submit();
  assert.deepEqual([drawn(7).length, drawn(2).length], [1, 0]);
});

test('a roof does not wait for what is under it, and is there before the rooms below', () => {
  const { show, drawn, scene, missing, world, art, cover } = start(new Set([2, 3, 4]));
  const square = (from: number, to: number, make: (x: number, y: number) => Tile): Tiles => Object.fromEntries(Array.from({ length: (to - from) ** 2 }, (_, key) => [from + (key % (to - from)), from + Math.floor(key / (to - from))] as const).map(([x, y]) => [`${x},${y}`, make(x, y)]));
  const town = state(0, 0, {
    0: square(0, 16, (x, y) => tile(Math.min(x, y) > 3 ? [object(FLOOR, 1), object(WALL, 2)] : [object(FLOOR, 1)])),
    1: square(4, 18, () => tile([object(ITEM, 3), object(WALL + 7, 4, { roof: true })], { occluder: { bits: 4, sides: 0, down: 15 } })),
  });
  cover.apply(over(0), town);
  show(town);
  scene.frame(0);
  art.pending = 1;
  for (const face of [2, 4]) missing.delete(face);
  scene.refresh(100, true);
  let frames = 0;
  while (scene.pending > 0) {
    scene.frame(100 + 16 * (frames += 1));
    world.submit();
    assert.ok(drawn(2).length === 0 || drawn(4).length === 14 ** 2, `${drawn(4).length} roofs`);
  }
  assert.deepEqual([drawn(2).length, drawn(3).length, drawn(4).length], [12 ** 2, 0, 14 ** 2]);
  assert.ok(frames > 5, 'in portions');
});

test('a tile of a storey that is there before its turn has the material that came meanwhile', () => {
  for (let when = 1; when < 16; when += 1) {
    let isThere = false;
    const materials = { ...MATERIALS, get: (name: string) => (isThere ? MATERIALS.get(name) : undefined) } as typeof MATERIALS;
    const { show, drawn, scene, cover } = start(new Set(), { 20: 'wall_stone4.d.111' }, undefined, { 61: 96 }, [], materials);
    const square = (size: number, make: () => Tile): Tiles => Object.fromEntries(Array.from({ length: size ** 2 }, (_, key) => [`${key % size},${Math.floor(key / size)}`, make()]));
    const low = square(25, () => tile([object(FLOOR, 1)]));
    // The larger object there is drawn anew with the tiles around it.
    const high = { ...square(20, () => tile([object(FLOOR, 1), object(ITEM, 5), object(WALL, 5)])), '10,10': tile([object(FLOOR, 1), object(ITEM, 61, { part: 0x30 }), object(WALL + 7, 20)]) };
    let now = 0;
    const go = (stops: number, ground: Tiles) => {
      const next = state(22, 11, { 0: ground, 1: high });
      cover.apply(over(stops), next);
      show(next, now += 16);
      scene.frame(now += 16);
    };
    for (const stops of [0, 255, 0]) go(stops, low);
    for (let frame = 0; frame < 40; frame += 1) {
      if (frame === when) {
        isThere = true;
        go(0, { ...low, '24,24': tile([object(FLOOR, 1, { height: 40 })], { height: 40 }) });
        scene.refresh(now, true);
      }
      scene.frame(now += 16);
    }
    assert.equal(drawn(20).length, 0, `after ${when} frames`);
  }
});

test('what has no room keeps nobody else waiting, and nobody waits for a place that is left', () => {
  const { show, drawn, scene, missing, world, art } = start(new Set([2, 3]));
  const row = (face: number) => Object.fromEntries(Array.from({ length: 100 }, (_, key) => [`${key % 10},${Math.floor(key / 10)}`, tile([object(FLOOR, 1), object(WALL, 2), object(ITEM, face)])]));
  show(state(0, 0, { 0: row(3) }));
  scene.frame(0);
  // Face 3 has no room: it is loading for ever, and each arrival is one more reason to look.
  missing.delete(2);
  art.pending = 0;
  let frames = 0;
  for (; frames < 20 && drawn(2).length < 100; frames += 1) { scene.refresh(100, true); scene.frame(100); world.submit(); }
  assert.ok(frames <= 5, `${frames}`);
  scene.refresh(200, true);
  assert.ok(scene.pending > 0);
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1)]) } }), 300, true);
  assert.equal(scene.pending, 0);
  scene.frame(300);
  world.submit();
  assert.deepEqual([drawn(1).length, drawn(2).length], [1, 0]);
});

test('nothing of a map is left on the next one, not even its top roof', () => {
  const { world, show } = start();
  const roofed = tile([object(WALL, 2)], { occluder: { bits: 4, sides: 0, down: 15 } });
  show(state(0, 0, { 0: { '0,0': roofed }, 1: { '0,0': roofed }, 2: { '0,0': roofed } }));
  assert.equal(world.set['setLevel']!.has(3), true);
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1)]) } }), 0, true);
  assert.deepEqual([...world.set['setLevel']!.keys()], [1]);
  for (const kind of ['setWalls', 'setAmbient', 'setFog']) assert.ok([...world.set[kind]!.keys()].every((level) => Number(level) <= 1), kind);
});

test('the shadow at the feet is as large as what stands there', () => {
  const { show, drawn } = start();
  // One tile, two by two, one by two and three by three.
  for (const [part, contact, cast] of [[undefined, 0.3, 0.22], [0x33, 0.6, 0.44], [0x11, 0.5, 0.44], [0x68, 0.9, 0.66]] as const) {
    show(state(0, 0, { 0: { '5,5': tile([object(LIVING, 7, { ...(part && { part }), target: { id: part ?? 1, friend: false } })]), '0,0': tile([me]) } }), 0, true);
    const { contact: under, shadow } = drawn(7)[0]!;
    assert.deepEqual([under.radius, shadow.radius].map((radius) => Math.round(radius * 100) / 100), [contact, cast], `part ${part}`);
  }
});

test('a larger object settles when its front tile appears later', () => {
  const { show, drawn } = start();
  const big = tile([object(FLOOR, 1, { height: 50 }), object(WALL, 2, { part: 0x30 })], { height: 50 });
  show(state(0, 0, { 0: { '4,4': big } }));
  assert.equal(drawn(2)[0]!['z'], 50);
  show(state(0, 0, { 0: { '4,4': big, '5,5': tile([object(FLOOR, 1, { height: 50 })], { height: 50 }) } }));
  assert.deepEqual([drawn(2).length, drawn(2)[0]!['z']], [1, 0]);
});

test('an upper wall stands on the ground below, with or without a floor of its own', () => {
  const { show, drawn, cover } = start();
  cover.apply(over(0), state(0, 0, { 0: {} }));
  const ground = tile([object(FLOOR, 1, { height: 50 })], { height: 50 });
  const above = (own: boolean) => tile([...(own ? [object(FLOOR, 1)] : []), object(WALL, own ? 2 : 3)]);
  show(state(4, 4, { 0: { '0,0': ground, '1,0': ground }, 1: { '0,0': above(true), '1,0': above(false) } }));
  // Tilewright adds the 50 where there is a floor.
  assert.deepEqual([drawn(2)[0]!['z'], drawn(3)[0]!['z']], [0, 50]);
  show(state(4, 4, { 0: { '0,0': ground, '1,0': ground }, 1: { '0,0': above(true), '1,0': tile([object(FLOOR, 1), object(WALL, 3)]) } }));
  assert.equal(drawn(3)[0]!['z'], 0);
});

test('a level that gives way to an empty one is gone', () => {
  const { show, drawn, cover } = start();
  cover.apply(over(0), state(0, 0, { 0: {} }));
  const ground = tile([object(FLOOR, 1)]);
  show(state(0, 0, { 0: { '0,0': ground }, 1: { '0,0': tile([object(WALL, 2)]) } }));
  assert.equal(drawn(2).length, 1);
  const next = state(0, 0, { 0: { '0,0': ground }, 2: {} });
  show(next);
  assert.equal(drawn(2).length, 0);
});

test('nothing of the levels above shows from underground, and all of it again outdoors', () => {
  const { world, scene, show, drawn, cover } = start();
  const lamp = { radius: 5, flicker: false, color: [255, 200, 100] as const };
  // A house beside the way down, with its roof; one part is only remembered, one the server still sends.
  const town = {
    0: { '0,0': tile([object(FLOOR, 1)]), '4,4': tile([object(WALL, 2)], { fog: true, stale: true }), '5,4': tile([object(WALL, 2, { emitter: lamp })]) },
    1: { '4,4': tile([object(WALL, 3)], { fog: true, stale: true }), '5,4': tile([object(WALL, 3)]) },
  };
  const cave = { [-1]: { '0,0': tile([object(FLOOR, 5)]), '1,0': tile([object(WALL, 6)]) } };
  const [outside, below] = [state(0, 0, { ...town, ...cave }), state(0, 0, { ...town, ...cave }, -1)];
  const go = (to: MapState, sky: Structure) => {
    cover.apply(sky, to);
    show(to);
  };
  const houses = () => [drawn(2).length, drawn(3).length];
  const lamps = () => world.set['setLight']!.size;
  go(outside, over(0));
  assert.deepEqual([houses(), lamps()], [[2, 2], 1]);
  go(below, over(255));
  assert.deepEqual([houses(), lamps()], [[0, 0], 0]);
  assert.deepEqual([drawn(5).length, drawn(6).length], [1, 1], 'the cave itself shows');
  assert.deepEqual([-1, 0, 1].map((level) => scene.shows(level)), [true, false, false]);
  // Walking under one hole, such as a shaft, does not bring the town back.
  go(state(0, 0, { ...town, ...cave }, -1), over(255, [[8, 8]]));
  assert.deepEqual(houses(), [0, 0]);
  go(outside, over(0));
  assert.deepEqual([houses(), lamps()], [[2, 2], 1]);
});

test('nothing above goes on fading, or stays remembered, once a roof or the ground is over the player', () => {
  const { show, drawn, scene, cover, world } = start();
  const go = (stops: number, next: MapState, now: number) => { cover.apply(over(stops), next); show(next, now); };
  const wolf = object(LIVING, 7, { target: { id: 42, friend: false } });
  const lamp = { radius: 5, flicker: false, color: [255, 200, 100] as const };
  const wall = tile([object(WALL, 2, { emitter: lamp })], { fog: true });
  const above = (going: MapObject[], coming: MapObject[] = []) => ({ 0: { '0,0': tile([me]) }, 1: { '2,2': wall, '3,3': tile(going), '4,4': tile(coming) } });
  go(0, state(0, 0, above([])), 0);
  go(0, state(0, 0, above([wolf, object(ITEM, 8)])), 1000);
  scene.frame(2000);
  const lit = world.set['setLight']!.size;
  go(0, state(0, 0, above([], [object(ITEM, 6)])), 3000);
  scene.frame(3100);
  assert.deepEqual([7, 8, 6, 2].map((face) => drawn(face).length), [1, 1, 1, 1], 'two on their way out, one on its way in, and a remembered wall');
  for (const [now, next] of [[3110, state(0, 0, above([], [object(ITEM, 6)]))], [3120, state(0, 0, { 0: { '0,0': tile([me]) }, 1: { '2,2': wall } })]] as const) {
    go(255, next, now);
    scene.frame(now + 5);
    assert.deepEqual([...world.objects.values()].map((each) => each['texture'].id), [9]);
    assert.ok(world.set['setLight']!.size < lit, 'nor does its lamp shine');
  }
});

test('the lamps above stay out when the time of day moves on underground', () => {
  const { show, scene, cover, world } = start();
  const town = state(0, 0, { 0: { '0,0': tile([me]) }, 1: { '2,2': tile([object(WALL, 2, { emitter: { radius: 5, flicker: false, color: [255, 200, 100] } })]) } });
  const lights = () => world.set['setLight']?.size ?? 0;
  cover.apply(over(0), town);
  show(town);
  const outside = lights();
  cover.apply(over(255), town);
  show(town);
  const under = lights();
  assert.ok(under < outside);
  for (const hour of [6, 12, 18]) {
    scene.time = fixed(hour);
    assert.equal(lights(), under);
  }
});

test('the ground two levels up still hides the town on it', () => {
  // The level right above is empty here, so the structure calls the player's cell open.
  const hall = { 0: { '0,0': tile([object(FLOOR, 1)]) }, 1: {} };
  const house = { 3: { '4,4': tile([object(WALL, 3)]) } };
  const houses = (levels: Record<number, Tiles>) => {
    const { show, drawn, cover } = start();
    const to = state(0, 0, levels);
    cover.apply(over(0), to);
    show(to);
    return drawn(3).length;
  };
  assert.equal(houses({ ...hall, ...house }), 0, 'the ground was cut away, and with it its level');
  assert.equal(houses({ ...hall, 2: { '0,0': tile([object(FLOOR, 1)]) }, ...house }), 0, 'the ground is still known');
  assert.equal(houses({ ...hall, 2: { '0,0': tile([object(WALL, 2)], { occluder: { bits: 4, sides: 0, down: 0 } }) }, ...house }), 0, 'so is a roof');
  const { show, drawn, cover } = start();
  const under = state(0, 0, { 0: hall[0], 1: { '4,4': tile([object(WALL, 3)]) } });
  cover.apply({ ...over(0), levels: [...over(0).levels, { depth: 1, cells: [{ x: 8, y: 8, stops: 255 }] }] }, under);
  show(under);
  assert.equal(drawn(3).length, 0, 'the structure of the level above tells it');
  assert.equal(houses({ ...hall, 2: { '4,4': tile([object(FLOOR, 1)]) }, ...house }), 1, 'a tower beside the player');
});

test('knows when a roof or the ground is over the player', () => {
  const at = state(0, 0, { 0: {} });
  const covered = (structure: Structure | undefined) => {
    const cover = new Cover();
    cover.apply(structure, at);
    return cover.over(0, tileKey(0, 0));
  };
  assert.deepEqual([undefined, over(255), over(70), over(90), over(0)].map(covered), [true, true, true, true, false]);
  assert.equal(covered(over(255, [[8, 8]])), true, 'a single hole');
  assert.equal(covered(over(255, [[8, 8], [9, 8]])), false, 'an opening');
  assert.equal(covered(over(255, [[7, 8], [9, 8]])), true, 'a ceiling between two holes');
});

test('keeps what the server sends within the renderer\'s limits', () => {
  const { world, show, drawn } = start();
  show(state(0, 0, { 0: { '3,0': tile([object(WALL, 2, { zoom: [32767, 50], height: 32767, emitter: { radius: 5, flicker: false, color: [255, 0, 0] } })]) } }));
  assert.deepEqual(drawn(2)[0]!['scale'], [16, 0.5]);
  assert.ok([...world.set['setLight']!.values()].every(({ height }) => height <= 4096));
});

test('what is remembered looks the same as what is in sight, in and outside the view', () => {
  const { world, show } = start();
  const past = tile([object(FLOOR, 1)], { fog: true });
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1)]), '1,0': past, '8,0': past, '9,0': past } }));
  const { tiles, origin, width } = world.set['setFog']!.get(0);
  const at = (x: number, y: number) => tiles[(y - origin[1]) * width + x - origin[0]];
  assert.deepEqual([at(0, 0), at(1, 0), at(8, 0), at(9, 0), at(3, 0)], [2, 2, 2, 2, 0], 'only what was never seen is dark');
  const { tiles: shares } = world.set['setAmbient']!.get(0);
  const share = (x: number) => shares[((0 - origin[1]) * width + x - origin[0]) * 3];
  assert.deepEqual([share(1), share(9)], [share(0), share(0)]);
});

test('the fog is a circle that follows the player on every frame and covers the edge of the view', () => {
  const { world, scene, show } = start();
  const fog = () => world.set['setRoundFog']!.get('');
  show(state(0, 0, { 0: { '0,0': tile([me]) } }), 0);
  assert.deepEqual(scene.frame(0), fog().center);
  assert.deepEqual([fog().clear, fog().reach], [5, 9]);
  const from = fog().center;
  show(state(1, 0, { 0: { '1,0': tile([me]) } }), 1000);
  const sent = world.set['setFog']!.get(0);
  scene.frame(1050);
  const between = fog().center;
  assert.ok(between[0] > from[0] && between[0] < from[0] + 1, 'not by whole tiles');
  assert.equal(world.set['setFog']!.get(0), sent, 'and no light is worked out again');
  scene.frame(9000);
  assert.equal(fog().center[0], from[0] + 1);
});

test('a step into a house changes neither its shadow nor the light around it', () => {
  const { world, show, cover } = start();
  const wall = { occluder: { bits: 1, sides: 0xffff, down: 0 } };
  const [ground, upper] = [tile([object(FLOOR, 1)]), tile([object(WALL, 2)], wall)];
  const storey = { '3,3': upper };
  const street = { 0: { '0,0': ground, '1,0': ground }, 1: storey, 2: storey };
  // The house is right of the player. The server says nothing of the cells further away.
  const cells = Array.from({ length: 5 * 5 }, (_, at) => ({ x: 6 + (at % 5), y: 6 + Math.floor(at / 5), stops: at % 5 > 2 ? 255 : 0 }));
  const outside = state(0, 0, street);
  cover.apply({ skies: new Map(), levels: [{ depth: 0, cells }] }, outside);
  show(outside);
  const look = () => {
    const at = (name: string, level: number) => world.set[name]!.get(level);
    return structuredClone([at('setAmbient', 0), at('setWalls', 1), at('setWalls', 2), at('setFog', 0)]);
  };
  const before = look();
  // Under its roof the server takes the storeys above away, or sends what is left of them without what it stops.
  for (const rest of [{}, { 1: {} }, { 1: { '3,3': tile([object(WALL, 2)], { fog: true }) } }]) {
    show(state(1, 0, { 0: street[0], ...rest }));
    assert.deepEqual(look(), before);
  }
  // Out in the street again, a storey that is gone is gone.
  show(state(0, 0, { 0: street[0], 1: {} }));
  assert.ok(look()[1].bodies.every((value: number) => value === 0));
  assert.equal(look()[2].bodies?.some((value: number) => value !== 0) ?? false, false);
});

test('places nobody has seen have the roof of the nearest one that is known', () => {
  const cover = new Cover();
  const at = state(0, 0, { 0: {} });
  const grid = new Grid();
  grid.follow(at);
  cover.apply({ skies: new Map(), levels: [{ depth: 0, cells: [{ x: 4, y: 8, stops: 0 }, { x: 12, y: 8, stops: 255 }] }] }, at);
  const stops = cover.spread(0, grid, 0);
  const of = (x: number, y: number) => stops[grid.index(x, y)];
  assert.deepEqual([of(-4, 0), of(4, 0), of(-1, 0), of(1, 0), of(-30, 20), of(30, -20)], [0, 255, 0, 255, 0, 255]);
  assert.ok(cover.spread(-1, grid, 0).every((value) => value === 255), 'a level nothing is known of');
  // Seen from below, that same level has a roof at one cell and open air all around it.
  assert.equal(cover.spread(0, grid, -1).filter((value) => value !== 0).length, 1);
});

test('light: walls, lamps and darkness come from the server', () => {
  const { world, show } = start();
  const flame = { radius: 5, flicker: false, color: [255, 96, 48] as const };
  show(state(0, 0, { 0: {
    '0,0': tile([object(FLOOR, 1)], { light: [2048, 0, 0, 0, 0, 0, 0] }),
    '1,0': tile([object(WALL, 2)], { occluder: { bits: 1, sides: 0xffff, down: 15 } }),
    '2,0': tile([object(WALL, 3)], { occluder: { bits: 0, sides: 0x0f00, down: 0 } }),
    '3,0': tile([object(WALL, 4, { emitter: flame })]),
    '4,0': tile([object(WALL, 4, { emitter: flame })], { fog: true }),
    '5,0': tile([object(FLOOR, 1)], { light: [-500, 0, 0, 0, 0, 0, 0] }),
  } }));
  const walls = world.set['setWalls']!.get(0);
  const index = (x: number) => -walls.origin[1] * walls.width + x - walls.origin[0];
  assert.deepEqual([walls.bodies[index(0)], walls.bodies[index(1)], walls.bodies[index(2)]], [0, 255, 0]);
  assert.deepEqual([...walls.sides.slice(index(2) * 4, index(2) * 4 + 4)], [0, 0, 255, 0]);
  assert.equal(walls.floors[index(1)], 255);
  const lights = [...world.set['setLight']!.values()].filter((each) => each.position[0] > 1);
  assert.deepEqual(lights.map(({ position }) => position), [[3.5, 0.5], [4.5, 0.5]], 'also the one seen before');
  assert.ok(lights[0].color[0] > lights[0].color[1] && lights[0].color[1] > lights[0].color[2]);
  const { tiles, origin, width } = world.set['setAmbient']!.get(0);
  const share = (x: number) => tiles[(-origin[1] * width + x - origin[0]) * 3];
  assert.equal(share(0), 204, 'daylight is one, of 1.25 at most');
  assert.equal(share(5), 1, 'darkness stays dark beside light');
  assert.equal(world.set['setSky']!.get(''), null, 'no sky without a structure');
});

test('the light of what came far away is worked out with the next frame, however quickly the steps come', () => {
  const { world, scene, show } = start();
  const wall = () => tile([object(WALL, 2)], { occluder: { bits: 1, sides: 0xffff, down: 15 } });
  const [here, near, far] = [tile([object(FLOOR, 1)]), wall(), wall()];
  const has = (x: number) => { const { bodies, origin, width } = world.set['setWalls']!.get(0); return bodies[-origin[1] * width + x - origin[0]] === 255; };
  const come = (tiles: Tiles, x: number, more: Partial<MapUpdate>) =>
    scene.apply({ state: state(x, 0, { 0: tiles }), reset: false, changed: new Map([[0, new Set([tileKey(3, 0), tileKey(25, 0), tileKey(26, 0)])]]), hits: [], ...more }, new Set(), 0);
  show(state(0, 0, { 0: { '0,0': here, '3,0': near } }));
  come({ '0,0': here, '3,0': near, '25,0': far }, 0, {});
  assert.deepEqual([has(3), has(25)], [true, false]);
  // The frame in which it came is still drawn.
  scene.frame(0, undefined);
  assert.equal(has(25), false);
  scene.frame(16, undefined);
  assert.equal(has(25), true);
  come({ '0,0': here, '3,0': near, '25,0': far, '26,0': far }, 0, {});
  come({ '0,0': here, '3,0': near, '25,0': far, '26,0': far }, 1, {});
  come({ '0,0': here, '3,0': near, '25,0': far, '26,0': far }, 2, {});
  assert.equal(has(26), false, 'three in one frame are worked out once');
  scene.frame(32, undefined);
  scene.frame(48, undefined);
  assert.equal(has(26), true);
  // Something new in each frame does not put the light off for ever.
  let late = 0;
  for (let at = 27; at < 47; at += 1) {
    const tiles = { '0,0': here, '3,0': near, [`${at},0`]: far };
    scene.apply({ state: state(at - 25, 0, { 0: tiles }), reset: false, changed: new Map([[0, new Set([tileKey(at - 1, 0), tileKey(at, 0)])]]), hits: [] }, new Set(), 0);
    scene.frame(at * 16, undefined);
    late = has(at) ? 0 : late + 1;
    assert.ok(late < 3, `not later than the third frame, at ${at}`);
  }
  // On a larger screen all that is before the player's eyes, and has its light at once.
  scene.screen = [1920, 1080];
  come({ '0,0': here, '3,0': near, '25,0': far }, 22, {});
  assert.equal(has(25), true);
});

/** Ground around the player that is 9 by 9 tiles. */
const GROUND: Tiles = Object.fromEntries(Array.from({ length: 81 }, (_, at) => [`${(at % 9) - 4},${Math.floor(at / 9) - 4}`, tile([object(FLOOR, 1)])]));

test('doors, walls and lamps near the player, and a roof over them, change together with their light', () => {
  const { world, scene, show, cover } = start();
  const stone = (more: Partial<MapObject> = {}) => tile([object(FLOOR, 1), object(WALL, 2, more)], { occluder: { bits: 9, sides: 0xffff, down: 0 } });
  const lamp = object(LIVING, 3, { emitter: { radius: 3, flicker: false, color: [255, 200, 100] } });
  const has = (x: number, y: number) => { const { bodies, origin, width } = world.set['setWalls']!.get(0); return bodies[(y - origin[1]) * width + x - origin[0]] === 255; };
  const lamps = () => [...world.set['setLight']!.values()].filter(({ height }) => height !== undefined).map(({ position }) => position);
  const lit = () => Math.max(...world.set['setAmbient']!.get(0).tiles);
  scene.time = fixed(12);
  cover.apply(above(0), state(0, 0, { 0: GROUND }));
  show(state(0, 0, { 0: { ...GROUND, '2,0': stone({ door: true }), '0,2': stone() } }));
  assert.deepEqual([has(2, 0), has(0, 2)], [true, true]);
  show(state(1, 0, { 0: { ...GROUND, '2,0': tile([object(FLOOR, 1), object(WALL, 4, { door: true })]), '0,2': stone() } }));
  assert.deepEqual([has(2, 0), has(0, 2)], [false, true], 'the door opened');
  show(state(1, 0, { 0: GROUND }));
  assert.equal(has(0, 2), false, 'the wall went');
  show(state(1, 0, { 0: { ...GROUND, '13,0': stone() } }));
  assert.equal(has(13, 0), true, 'a wall came right beyond the edge of the screen, which may throw its shadow there');
  show(state(1, 0, { 0: { ...GROUND, '3,1': tile([object(FLOOR, 1), lamp]) } }));
  const before = lamps();
  show(state(1, 0, { 0: { ...GROUND, '3,2': tile([object(FLOOR, 1), lamp]) } }));
  assert.notDeepEqual(lamps(), before, 'somebody carried a lamp past');
  const here = state(1, 0, { 0: { ...GROUND, '3,2': tile([object(FLOOR, 1), lamp]) } });
  const bright = lit();
  const covered = cover.apply(over(255), here);
  scene.apply({ state: here, reset: false, changed: new Map(), hits: [] }, covered, 0);
  assert.ok(lit() < bright, 'a roof closed');
});

test('somebody who only walks about has nothing worked out again', () => {
  const { world, scene, show, cover } = start();
  const names = ['setWalls', 'setAmbient', 'setFog', 'setHeights', 'setSky'];
  show(state(0, 0, { 0: { ...GROUND, '0,0': tile([object(FLOOR, 1), me]), '2,0': tile([object(FLOOR, 1), object(LIVING, 8)]) } }));
  const calls: string[] = [];
  const spread = cover.spread.bind(cover);
  cover.spread = (...all) => { calls.push('roofs'); return spread(...all); };
  for (const name of names) (world as any)[name] = () => { calls.push(name); return world; };
  show(state(1, 0, { 0: { ...GROUND, '1,0': tile([object(FLOOR, 1), me]), '2,1': tile([object(FLOOR, 1), object(LIVING, 8)]) } }));
  scene.frame(0, undefined);
  scene.frame(16, undefined);
  assert.deepEqual(calls, []);
});

test('a lamp that the player lights counts at once', () => {
  const { world, scene, show, cover } = start();
  scene.time = fixed(12);
  const carrying = (lamp?: MapObject['emitter']) => tile([object(FLOOR, 1), object(LIVING, 9, lamp ? { emitter: lamp } : {})]);
  cover.apply(over(0), state(0, 0, { 0: GROUND }));
  show(state(0, 0, { 0: { ...GROUND, '0,0': carrying() } }));
  scene.frame(0, undefined);
  const own = () => world.set['setLight']!.get(1);
  const faint = own().radius;
  show(state(0, 0, { 0: { ...GROUND, '0,0': carrying({ radius: 5, flicker: false, color: [255, 200, 100] }) } }));
  scene.frame(16, undefined);
  assert.notEqual(own().radius, faint);
});

test('the player\'s own light moves a frame after new light, and otherwise at once', () => {
  const { world, scene, show } = start();
  const at = (x: number) => { show(state(x, 0, { 0: { ...GROUND, [`${x},0`]: tile([object(FLOOR, 1), me]), ...(x > 1 && { '3,3': tile([object(FLOOR, 1), object(WALL, 2)], { occluder: { bits: 1, sides: 0xffff, down: 0 } }) }) } })); };
  const own = () => world.set['setLight']!.get(1).position[0];
  let now = 0;
  const frame = () => { scene.frame(now += 10_000, undefined); };
  at(0);
  frame();
  const first = own();
  at(1);
  frame();
  assert.equal(own(), first + 1);
  at(2);
  frame();
  assert.equal(own(), first + 1, 'a wall came with this step');
  frame();
  assert.equal(own(), first + 2);
});

test('what stood outside as the player went in keeps its shadow, however short before it came', () => {
  const { world, scene, show, cover } = start();
  const wall = tile([object(FLOOR, 1), object(WALL, 2)], { occluder: { bits: 1, sides: 0xffff, down: 15 } });
  const outside = state(0, 0, { 0: GROUND, 1: { '30,0': wall } });
  cover.apply(over(0), outside);
  show(outside);
  show(state(0, 0, { 0: GROUND, 1: { '30,0': wall, '31,0': wall } }));
  const inside = state(0, 0, { 0: GROUND });
  cover.apply(over(255), inside);
  show(inside);
  scene.frame(0, undefined);
  scene.frame(16, undefined);
  const { bodies, origin, width } = world.set['setWalls']!.get(1);
  assert.equal(bodies[-origin[1] * width + 31 - origin[0]], 255);
});

test('of too many lamps the nearest show, also after a step that changes nothing else', () => {
  const lamps: Tiles = Object.fromEntries(Array.from({ length: 1200 }, (_, at) => [`${(at % 60) - 30},${Math.floor(at / 60) - 10}`, tile([object(FLOOR, 1), object(ITEM, 6, { emitter: { radius: 1, flicker: false, color: [255, 200, 100] } })])]));
  const lit = ({ world }: ReturnType<typeof start>) => [...world.set['setLight']!].filter(([id]) => id !== 1).map(([, { position }]) => `${position}`).sort();
  const [one, other] = [start(), start()];
  one.show(state(0, 0, { 0: lamps }));
  one.show(state(6, 0, { 0: lamps }));
  one.scene.frame(0, undefined);
  one.scene.frame(16, undefined);
  other.show(state(6, 0, { 0: lamps }));
  assert.ok(lit(one).length < 1200);
  assert.deepEqual(lit(one), lit(other));
});

test('a new sky waits for a frame without new land or light, but not for long', () => {
  const { world, scene, show, cover } = start();
  const sky = () => world.set['setSky']!.get('').lights[0].color[0];
  let slopes = 0;
  const real = world as any;
  const slope = real.setSlopeLight.bind(world);
  real.setSlopeLight = (value: unknown) => { slopes += 1; return slope(value); };
  const at = (x: number) => state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1)]), [`${20 + x},0`]: tile([object(FLOOR, 1)]) } });
  scene.time = fixed(12);
  cover.apply(above(0), at(0));
  show(at(0));
  scene.frame(0, undefined);
  scene.frame(16, undefined);
  const noon = sky();
  slopes = 0;
  scene.time = fixed(13);
  scene.time = fixed(12);
  assert.equal(slopes, 0, 'the light on slopes is the same all day');
  show(at(1));
  for (const what of ['its land', 'its light']) {
    scene.time = fixed(0);
    assert.equal(sky(), noon, `not with ${what}`);
    scene.frame(32, undefined);
  }
  scene.time = fixed(0);
  assert.equal(sky(), 0);
  // The light of what changes near the player comes with it.
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1), object(WALL, 2)]) } }));
  scene.time = fixed(12);
  assert.equal(sky(), 0);
  scene.frame(40, undefined);
  scene.time = fixed(12);
  assert.equal(sky(), noon);
  scene.time = fixed(0);
  assert.ok(slopes > 0);
  for (let x = 2; x < 40 && sky() === 0; x += 1) {
    assert.ok(x < 20, 'at some time it comes all the same');
    show(at(x));
    scene.time = fixed(12);
    scene.frame(48, undefined);
  }
});

test('whatever the light, fog or height goes by, a change of it alone ends as if it had always been so', () => {
  /** Three frames later nothing waits any more. */
  const settle = ({ world, scene }: ReturnType<typeof start>) => {
    for (let at = 1; at < 4; at += 1) scene.frame(at * 10_000, undefined);
    // The cutaway, the grade and the like go by other things.
    return ['setWalls', 'setAmbient', 'setFog', 'setHeights', 'setLevel', 'setLight'].map((name) => `${name} ${JSON.stringify([...world.set[name] ?? []].sort(([a], [b]) => Number(a) - Number(b)))}`);
  };
  const ground = object(FLOOR, 1);
  // Nobody knows the corner before the player.
  const cut = Object.fromEntries(Object.entries(GROUND).filter(([at]) => { const [x, y] = at.split(',').map(Number); return x! < 2 || y! < 2; }));
  const beyond = (more: Partial<Tile> = {}) => ({ ...GROUND, '12,12': tile([ground], more) });
  const upper = { 1: { '3,3': tile([ground]) } };
  const cases: Record<string, readonly [Record<number, Tiles>, Record<number, Tiles>, x?: number]> = {
    light: [{ 0: GROUND }, { 0: { ...GROUND, '2,2': tile([ground], { light: [2048, 0, 0, 0, 0, 0, 0] }) } }],
    darkness: [{ 0: GROUND }, { 0: { ...GROUND, '2,2': tile([ground], { local: [32] }) } }],
    'light of a room beyond the edge of the screen': [{ 0: beyond() }, { 0: beyond({ lights: [{ radius: 3, flicker: false, color: [255, 200, 100] }] }) }],
    'ground below a storey': [{ 0: GROUND, ...upper }, { 0: { ...GROUND, '3,3': tile([object(FLOOR, 1, { height: 30 })], { height: 30 }) }, ...upper }],
    'somebody larger at the edge of what is known': [{ 0: { ...cut, '1,1': tile([ground, object(LIVING, 8)]) } }, { 0: { ...cut, '1,1': tile([ground, object(LIVING, 8, { part: 0x60 })]) } }],
    'somebody there': [{ 0: cut }, { 0: { ...cut, '1,1': tile([ground, object(LIVING, 8)]) } }],
    'a step after which the grid is another': [{ 0: GROUND }, { 0: GROUND }, 20],
  };
  for (const [name, [before, after, x = 0]] of Object.entries(cases)) {
    const [one, other] = [start(), start()];
    one.show(state(0, 0, before));
    const old = settle(one);
    one.show(state(x, 0, after));
    other.show(state(x, 0, after));
    const [ours, theirs] = [settle(one), settle(other)];
    assert.ok(ours.some((text, at) => text !== old[at]), `${name} changes something`);
    for (const [at, text] of theirs.entries()) assert.ok(ours[at] === text, `${name}: ${text.split(' ')[0]}`);
  }
});

test('whole maps and roofs that come change heights and light although no tile does', () => {
  const maps = { whole: true, version: 1, ground: 0, roof: 255, stops: (_: number, x: number) => (x === 2 ? maps.roof : 0), height: () => maps.ground };
  const { world, scene, show } = start(undefined, undefined, maps);
  const here = { ...state(0, 0, { 0: GROUND, 1: { '3,3': tile([object(FLOOR, 1)]) } }), whole: true };
  const lit = ({ set }: FakeWorld, x: number) => { const { tiles, origin, width } = set['setAmbient']!.get(0); return tiles[(-origin[1] * width + x - origin[0]) * 3]; };
  scene.time = fixed(12);
  show(here);
  scene.frame(0, undefined);
  const [height, dark] = [scene.spot(3, 3, 1).height, lit(world, 2)];
  [maps.version, maps.ground, maps.roof] = [2, 20, 0];
  show(here);
  assert.equal(scene.spot(3, 3, 1).height, height + 20);
  assert.ok(lit(world, 2) > dark, 'a whole map');

  const seen = start();
  const there = state(0, 0, { 0: GROUND });
  seen.scene.time = fixed(12);
  seen.cover.apply(above(0), there);
  seen.show(there);
  seen.scene.frame(0, undefined);
  const open = lit(seen.world, 2);
  const covered = seen.cover.apply({ levels: [{ depth: 0, cells: [{ x: 10, y: 8, stops: 255 }] }], skies: new Map() }, there);
  seen.scene.apply({ state: there, reset: false, changed: new Map(), hits: [] }, covered, 0);
  for (let at = 1; at < 4; at += 1) seen.scene.frame(at * 16, undefined);
  assert.ok(lit(seen.world, 2) < open, 'a roof that nobody has seen before');
});

test('a carried lamp stays one lamp, also when the time goes on after a turn', () => {
  const { world, scene, show } = start();
  // The server tells of it anew with each update.
  const carrying = (face: number) => tile([object(FLOOR, 1), object(LIVING, face, { emitter: { radius: 4, flicker: false, color: [255, 200, 100] } })]);
  scene.time = fixed(22);
  show(state(0, 0, { 0: { ...GROUND, '0,0': carrying(8) } }));
  scene.frame(0, undefined);
  show(state(0, 0, { 0: { ...GROUND, '0,0': carrying(9) } }));
  scene.frame(16, undefined);
  scene.time = fixed(23);
  assert.deepEqual([...world.set['setLight']!.keys()], [1]);
});

test('the player\'s own light never waits after a jump, nor falls behind where each frame has new light', () => {
  const { world, scene, show } = start();
  const at = (x: number) => { show(state(x, 0, { 0: { [`${x},0`]: tile([object(FLOOR, 1), object(WALL, 2), me]) } })); };
  const own = () => world.set['setLight']!.get(1).position[0] - 0.5;
  at(0);
  scene.frame(0, undefined);
  at(30);
  scene.frame(16, undefined);
  assert.equal(own(), 30);
  for (let x = 31; x < 41; x += 1) {
    at(x);
    scene.frame(x * 10_000, undefined);
    assert.ok(x - own() <= 1, `${x - own()} tiles behind`);
  }
});

test('after steps without frames, as in a background tab, the first frame has the light of all that is on the screen', () => {
  const { world, scene, show } = start();
  const field = (left: number): Tiles => Object.fromEntries(Array.from({ length: 41 * 41 }, (_, at) => [`${left + (at % 41) - 20},${Math.floor(at / 41) - 20}`, tile([object(FLOOR, 1)])]));
  show(state(0, 0, { 0: field(0) }));
  scene.frame(0, undefined);
  for (let x = 1; x <= 30; x += 1) show(state(x, 0, { 0: field(x) }));
  scene.frame(16, undefined);
  const { tiles, origin, width } = world.set['setAmbient']!.get(0);
  for (let x = 25; x <= 35; x += 1) assert.ok(tiles[((-origin[1]) * width + x - origin[0]) * 3] > 0, `no light at ${x}`);
});

test('a new place never shows in the light of another time, also right after a step', () => {
  const { world, scene, show, cover } = start();
  const sky = () => world.set['setSky']!.get('').lights[0].color[0];
  const here = state(0, 0, { 0: GROUND });
  scene.time = fixed(12);
  cover.apply(over(0), here);
  show(here);
  scene.frame(0, undefined);
  show(state(0, 0, { 0: { ...GROUND, '2,0': tile([object(FLOOR, 1), object(WALL, 2)]) } }));
  scene.arrive(fixed(0));
  show(here, 0, true);
  scene.time = fixed(0);
  scene.frame(16, undefined);
  assert.equal(sky(), 0);
});

test('lamps get stronger and reach further with the server\'s radius', () => {
  let last = { radius: 0, strength: 0 };
  for (const radius of [1, 2, 3, 4, 5, 10, 13]) {
    const next = lamp(radius);
    assert.ok(next.radius > last.radius && next.strength >= last.strength);
    last = next;
  }
  assert.deepEqual([serverLight(5, 0), serverLight(5, 1), serverLight(1, 1), serverLight(13, 4)], [320, 180, 20, 0]);
});

/** A structure of one cell above the player at 0, 0. */
const above = (stops: number): Structure => ({ levels: [{ depth: 0, cells: [{ x: 8, y: 8, stops }] }], skies: new Map() });

test('the time of day changes the light while nobody moves', () => {
  const { world, scene, show, cover } = start();
  const sky = () => world.set['setSky']!.get('');
  const share = () => Math.max(...world.set['setAmbient']!.get(0).tiles);
  scene.time = fixed(12);
  const here = state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1)]) } });
  cover.apply(above(0), here);
  show(here);
  const [noon, bright] = [sky(), share()];
  assert.ok(noon.lights[0].color[0] > 0.8 && noon.lights[1].color[2] === 0, 'the sun and no moon');
  scene.time = fixed(12);
  assert.equal(sky(), noon, 'the same moment changes nothing');
  scene.time = fixed(0);
  assert.ok(sky().lights[0].color[0] === 0 && sky().lights[1].color[2] > 0, 'the moon and no sun');
  assert.ok(share() < bright);
});

test('the light follows the sun, and the moon only where it leaves its place beside it', () => {
  const { world, scene, show, cover } = start();
  const here = state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1)]) } });
  scene.time = fixed(0);
  const night = world.set['setGrade']!.get('');
  assert.ok(night.tint[2] > night.tint[0], 'who enters at night sees no trace of the day');
  cover.apply(above(0), here);
  show(here);
  let sent = 0;
  let last: unknown;
  // An hour in 11,250 frames, in which the moon falls behind a little.
  for (let i = 0; i < 11_250; i += 1) {
    const part = i / 11_250;
    scene.time = { hour: 1 + part, height: 1, moon: 13.02 + part * 0.964, lit: 0.9 };
    const sky = world.set['setSky']!.get('');
    if (sky !== last) sent += 1;
    last = sky;
  }
  assert.ok(sent >= 250 && sent <= 260, `${sent}`);
  scene.time = { hour: 1.9999, height: 1, moon: 1.9999, lit: 0 };
  assert.notEqual(world.set['setSky']!.get(''), last, 'another phase counts at once');
});

test('no sky appears in a place without one, whatever the time', () => {
  const { world, scene, show } = start();
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1)]) } }));
  scene.time = fixed(6);
  assert.equal(world.set['setSky']!.get(''), null);
});

test('roofs stay in place while the player walks', () => {
  const cover = new Cover();
  const cells = above(255);
  assert.deepEqual([...cover.apply(cells, state(0, 0, { 0: {} }))], [0]);
  assert.equal(cover.get(0, tileKey(0, 0)), 255);
  assert.deepEqual([...cover.apply(undefined, state(1, 0, { 0: {} }))], []);
  assert.equal(cover.get(0, tileKey(0, 0)), 255);
  assert.equal(cover.open(0), false);
  cover.apply(undefined, { ...state(1, 0, { 0: {} }), generation: 2 });
  assert.equal(cover.get(0, tileKey(0, 0)), undefined);
});

const [SOUTH, EAST, CORNER, PANE, DOOR, FLAP] = [20, 21, 22, 23, 24, 25];
const STONE = {
  [SOUTH]: 'wall_stone4.d.111', [EAST]: 'wall_stone4.d.131', [CORNER]: 'wall_stone4.d.141', [PANE]: 'wall_stone4_w.111',
  [DOOR]: 'door_wood1.111', [FLAP]: 'door_bar1.111',
};
const masonry = (widths?: Record<number, number>) => {
  const started = start(new Set(), STONE, undefined, widths);
  const all = () => [...started.world.objects.values()].map(asShape);
  const on = (x: number, y: number) => all().filter((each) => each['tile'][0] === x && each['tile'][1] === y);
  return { ...started, on, shapes: (x: number, y: number) => on(x, y).flatMap((each) => each['shapes'] ?? []) };
};
const wall = (face: number, more: Partial<MapObject> = {}) => object(WALL, face, { double: true, ...more });

test('stone walls are shapes that run on into their neighbours, and can be found', () => {
  const { show, on, shapes, scene } = masonry();
  const corner = { '1,0': tile([wall(EAST)]), '1,1': tile([wall(CORNER)]) };
  show(state(0, 0, { 0: { '0,1': tile([wall(SOUTH)]), ...corner } }));
  assert.deepEqual([shapes(0, 1)[0].south, shapes(0, 1)[0].east], ['solid', 'joined']);
  assert.deepEqual([shapes(1, 0)[0].south, shapes(1, 0)[0].east], ['joined', 'solid']);
  assert.deepEqual([shapes(1, 1)[0].south, shapes(1, 1)[0].east], ['solid', 'solid']);
  assert.equal(shapes(0, 1)[0].height, 47.5, 'the rest of a storey is its cap');
  assert.equal(scene.find(on(0, 1)[0]!['id'])?.object.face, SOUTH);
  show(state(0, 0, { 0: { '0,1': tile([wall(SOUTH)]) } }));
  assert.equal(shapes(0, 1)[0].east, 'open', 'its end shows once the neighbour is gone');
  assert.equal(on(1, 1).length, 0);
});

test('a wall that the server lowers is low, and does not hide the end of a high one', () => {
  const { show, shapes } = masonry();
  show(state(0, 0, { 0: { '0,0': tile([wall(SOUTH)]), '1,0': tile([object(WALL, SOUTH)]), '2,0': tile([wall(SOUTH)]) } }));
  assert.deepEqual([shapes(0, 0)[0].height, shapes(1, 0)[0].height], [47.5, 21.5]);
  assert.deepEqual([shapes(0, 0)[0].east, shapes(1, 0)[0].east], ['open', 'joined']);
});

test('windows are holes in the wall', () => {
  const { show, shapes } = masonry();
  show(state(0, 0, { 0: { '0,0': tile([object(WALL, PANE)]) } }));
  assert.equal(shapes(0, 0)[0].height, 47.5);
  assert.equal(shapes(0, 0)[0].south.panes.length, 2);
});

test('walls that are or do anything else stay the pictures that the server sent', () => {
  const others: Partial<MapObject>[] = [
    { name: 'Sign' }, { door: true }, { exit: true }, { alpha: 100 }, { flags: 1 }, { rotate: 10 }, { emitter: { radius: 3, flicker: false, color: [255, 255, 255] } },
  ];
  for (const more of others) {
    const { show, drawn, shapes } = masonry();
    show(state(0, 0, { 0: { '0,0': tile([wall(SOUTH, more)]) } }));
    assert.equal(shapes(0, 0).length, 0, JSON.stringify(more));
    assert.ok(drawn(SOUTH).length > 0, JSON.stringify(more));
  }
});

test('the wall goes on behind a shut door, which stays its own picture', () => {
  const { show, on, scene } = masonry();
  const beside = { '0,0': tile([wall(SOUTH)]), '2,0': tile([wall(SOUTH)]) };
  const door = object(WALL, DOOR, { door: true });
  show(state(0, 0, { 0: { ...beside, '1,0': tile([door]) } }));
  const [picture, behind] = [on(1, 0).find((each) => !each['shapes'])!, on(1, 0).find((each) => each['shapes'])!];
  assert.equal(picture['showThrough'], undefined);
  assert.equal(scene.find(picture['id'])?.object.face, DOOR);
  assert.deepEqual([behind['z'], behind['shapes'][0].height, behind['shapes'][0].south], [0, 47.5, 'solid']);
  assert.equal(scene.find(behind['id'])?.object.face, SOUTH, 'a click on it finds the wall that goes on there');
  assert.ok(behind['rank'] < picture['rank'], 'a shut door is before all of it');
  assert.deepEqual(picture['faces'].map((face: { lightTile: unknown }) => face.lightTile), [[0, 1]], 'it is in the same light as the wall');
  show(state(0, 0, { 0: { ...beside } }));
  assert.equal(on(1, 0).length, 0, 'the lintel goes with the door');
  show(state(0, 0, { 0: { ...beside, '1,0': tile([object(WALL, FLAP, { door: true })]) } }));
  assert.equal(on(1, 0).some((each) => each['shapes']), false, 'the flap of a bar has none');
  show(state(0, 0, { 0: { '1,0': tile([door]) } }));
  assert.equal(on(1, 0).some((each) => each['shapes']), false, 'nor has a door without a wall');
});

test('stone walls above, what hangs on them and the wall over their doors go under a roof, and come back', () => {
  const { show, world, cover, scene } = masonry();
  const above = { '0,0': tile([wall(SOUTH), object(6, 5)]), '1,0': tile([object(WALL, DOOR, { door: true })]), '2,0': tile([wall(SOUTH)]) };
  const next = (more = {}) => state(0, 5, { 0: { '0,5': tile([me]), ...more }, 1: above });
  const shown = () => [...world.objects.values()].map(({ texture, faces, tile: at, z, shapes }) => ({ texture, faces, at, z, shapes }));
  const go = (stops: number, to: MapState, now: number) => { cover.apply(over(stops), to); show(to, now); };
  go(0, next(), 0);
  const outside = shown();
  assert.ok(outside.length >= 6, 'the player, two walls, a door, the wall over it and what hangs there');
  go(255, next(), 1000);
  assert.equal(shown().length, 1);
  go(255, next({ '3,3': tile([object(FLOOR, 1)]) }), 2000);
  assert.equal(shown().length, 2, 'nor do they come back with the next step');
  go(0, next(), 3000);
  assert.equal(shown().length, 1);
  wait(scene, 3000, framesFor(6));
  assert.deepEqual(new Set(shown().map((each) => JSON.stringify(each))), new Set(outside.map((each) => JSON.stringify(each))));
});

test('what hangs on a wall follows it, also when only a wall without a picture comes to its tile', () => {
  const { show, world } = masonry();
  const [stone, sign] = [wall(SOUTH), object(6, 5)];
  const hung = () => [...world.objects.values()].map(asShape).some(({ faces, shapes }) => faces && !shapes);
  const now = (...more: MapObject[]) => show(state(0, 0, { 0: { '3,3': tile([stone, sign, ...more]) } }));
  now();
  assert.equal(hung(), true);
  now(object(WALL + 7, 0));
  assert.equal(hung(), false);
  now();
  assert.equal(hung(), true);
});

test('the wall over a door comes and goes with the wall beside it', () => {
  const { show, on } = masonry();
  const door = tile([object(WALL, DOOR, { door: true })]);
  const lintel = () => on(1, 0).some((each) => each['shapes']);
  show(state(0, 0, { 0: { '1,0': door } }));
  show(state(0, 0, { 0: { '1,0': door, '0,0': tile([wall(SOUTH)]), '2,0': tile([wall(SOUTH)]) } }));
  assert.equal(lintel(), true);
  show(state(0, 0, { 0: { '1,0': door } }));
  assert.equal(lintel(), false);
});

test('light reaches the front of a stone wall, and a lamp on it hangs before it', () => {
  const { world, show } = masonry();
  const flame = { radius: 5, flicker: false, color: [255, 96, 48] as const };
  const solid = { occluder: { bits: 1, sides: 0xffff, down: 15 } };
  show(state(0, 0, { 0: {
    '1,0': tile([wall(CORNER)], solid), '2,0': tile([object(WALL, PANE)], solid),
    '3,0': tile([wall(SOUTH), object(6, 5, { emitter: flame })], solid), '4,0': tile([wall(SOUTH), object(WALL + 7, 2)], solid),
  } }));
  const walls = world.set['setWalls']!.get(0);
  const at = (x: number) => -walls.origin[1] * walls.width + x - walls.origin[0];
  assert.deepEqual([1, 2, 3, 4].map((x) => walls.bodies[at(x)]), [0, 0, 0, 255], 'another picture there stops light as before');
  assert.deepEqual([...walls.sides.slice(at(1) * 4, at(1) * 4 + 4)], [0, 255, 255, 0]);
  const pane = walls.sides[at(2) * 4 + 2];
  assert.ok(pane > 0 && pane < 255, 'a window lets some light through');
  const lights = [...world.set['setLight']!.values()].filter((each) => each.position[0] > 1);
  assert.deepEqual(lights.map((each) => each.position), [[3.5, 1.12]]);
});

test('a wall follows its neighbours on every side, and a map forgets its walls', () => {
  const { world, show, shapes } = masonry();
  const alone = { '1,1': tile([wall(CORNER)]) };
  show(state(0, 0, { 0: { ...alone, '0,1': tile([wall(SOUTH)]), '1,0': tile([wall(EAST)]) } }));
  const beside = () => [shapes(0, 1)[0].east, shapes(1, 0)[0].south];
  assert.deepEqual(beside(), ['joined', 'joined']);
  // Only the corner changes.
  const [left, back] = [tile([wall(SOUTH)]), tile([wall(EAST)])];
  show(state(0, 0, { 0: { '0,1': left, '1,0': back } }));
  assert.deepEqual(beside(), ['open', 'open']);
  show(state(0, 0, { 0: { ...alone, '0,1': left, '1,0': back } }));
  assert.deepEqual(beside(), ['joined', 'joined']);
  show(state(0, 0, { 0: { '0,1': tile([wall(SOUTH)]) } }), 0, true);
  assert.deepEqual([shapes(0, 1)[0].east, world.objects.size], ['open', 1]);
});

test('walls on different ground join only where one hides the other\'s end, and stand on it', () => {
  const { show, on, shapes } = masonry();
  show(state(0, 0, { 0: { '0,0': tile([wall(SOUTH)]), '1,0': tile([object(FLOOR, 1, { height: 20 }), wall(SOUTH, { height: 5 })]) } }));
  assert.equal(shapes(0, 0)[0].east, 'open');
  const raised = on(1, 0).find((each) => each['shapes'])!;
  assert.deepEqual([raised['z'], raised['shapes'][0].base], [5, 25], 'Tilewright adds the floor itself');
});

test('no wall goes over a door beside low walls or in a corner', () => {
  const door = tile([object(WALL, DOOR, { door: true })]);
  for (const beside of [{ '0,1': tile([object(WALL, SOUTH)]) }, { '0,1': tile([wall(SOUTH)]), '1,0': tile([wall(EAST)]) }]) {
    const { show, shapes } = masonry();
    show(state(0, 0, { 0: { ...beside, '1,1': door } }));
    assert.equal(shapes(1, 1).length, 0);
  }
  const { show, shapes } = masonry();
  show(state(0, 0, { 0: { '1,0': tile([wall(EAST)]), '1,1': door } }));
  assert.deepEqual([shapes(1, 1)[0].south, shapes(1, 1)[0].east], ['open', 'solid'], 'its other end shows');
  // Only the wall changes, before or behind the door.
  show(state(0, 0, { 0: { '1,1': door } }));
  assert.equal(shapes(1, 1).length, 0);
  show(state(0, 0, { 0: { '1,1': door, '1,2': tile([wall(EAST)]) } }));
  assert.equal(shapes(1, 1)[0].south, 'joined');
});

test('what hangs on a stone wall is in the light before it, and looks the same', () => {
  const { show, on } = masonry();
  const picture = () => object(6, 5);
  const plain = tile([picture()]);
  const hung = (x: number, y = 0) => on(x, y).find((each) => !each['shapes'])!;
  show(state(0, 0, { 0: {
    '1,0': tile([wall(SOUTH), picture()]), '3,0': tile([wall(EAST), picture()]), '5,0': tile([wall(CORNER), picture()]),
    '7,0': plain, '9,0': tile([wall(SOUTH), object(WALL + 7, 2), picture()]),
  } }));
  assert.deepEqual([1, 3, 5, 7, 9].map((x) => hung(x)['faces']?.map((face: any) => face.lightTile)), [[[0, 1]], [[1, 0]], [[0, 1], [1, 0]], undefined, undefined]);
  assert.equal(hung(1)['texture'], undefined);
  assert.equal(hung(1)['pickable'], false);
  assert.equal(hung(1)['pivot'], undefined);
  // On the screen, from the front corner of the tile.
  const seen = ([x, y, up]: [number, number, number]) => [(x - y) * 24, (x + y - 2) * 12 - up];
  for (const x of [1, 3]) assert.deepEqual(hung(x)['faces'][0].corners.map(seen), [[-24, -60], [24, -60], [24, 0], [-24, 0]]);
  for (const x of [1, 3, 5]) for (const face of hung(x)['faces']) assert.ok(face.corners.every(([, , up]: number[]) => up! >= 0), 'below its foot it would change what is drawn first');
  const same = picture();
  show(state(0, 0, { 0: { '1,0': tile([wall(SOUTH), same]) } }));
  show(state(0, 0, { 0: { '1,0': tile([same]) } }));
  assert.deepEqual([hung(1)['faces'], hung(1)['texture'].id], [undefined, 5], 'without the wall it is a plain picture again');
});

test('two walls on a tile stop light together', () => {
  const { world, show } = masonry();
  show(state(0, 0, { 0: { '1,0': tile([wall(CORNER), object(WALL + 7, SOUTH, { double: true })]) } }));
  const walls = world.set['setWalls']!.get(0);
  const at = (-walls.origin[1] * walls.width + 1 - walls.origin[0]) * 4;
  assert.deepEqual([...walls.sides.slice(at, at + 4)], [0, 255, 255, 0]);
});

test('a wall whose picture is still on its way stops light already', () => {
  const { world, show, missing } = masonry();
  missing.add(2);
  show(state(0, 0, { 0: { '1,0': tile([wall(SOUTH), object(WALL + 7, 2)], { occluder: { bits: 1, sides: 0xffff, down: 15 } }) } }));
  const walls = world.set['setWalls']!.get(0);
  assert.equal(walls.bodies[-walls.origin[1] * walls.width + 1 - walls.origin[0]], 255);
});

test('the ambient light is counted from a lamp\'s own tile, though it hangs before it', () => {
  const flame = { radius: 5, flicker: false, color: [255, 96, 48] as const };
  // Coarse light, as the server sends it beside a lamp.
  const lit = { local: [8] };
  const ambient = (face: number) => {
    const { world, show } = masonry();
    show(state(0, 0, { 0: { '3,0': tile([wall(face), object(6, 5, { emitter: flame })], lit), '3,1': tile([object(FLOOR, 1)], lit), '3,-1': tile([object(FLOOR, 1)], lit), '4,0': tile([object(FLOOR, 1)], lit), '2,0': tile([object(FLOOR, 1)], lit) } }));
    return [...world.set['setAmbient']!.get(0).tiles];
  };
  for (const face of [SOUTH, EAST]) assert.deepEqual(ambient(face), ambient(2), 'the same as with a picture of a wall');
});

test('light may come from one side of a wall only', () => assert.equal(LIGHTING.facing, true));

test('ground never seen before a wall is as open as the place beside it, not as the wall below its roof', () => {
  const { world, cover, show } = masonry();
  // A house with its east wall at x = 2, seen from the south; nobody was east of it.
  const now = state(0, 1, { 0: {
    '1,0': tile([wall(SOUTH)]), '2,0': tile([wall(CORNER)]), '2,-1': tile([wall(EAST)]), '2,-2': tile([wall(EAST)]), '1,-1': tile([object(FLOOR, 1)]),
    '1,1': tile([object(FLOOR, 1)]), '2,1': tile([object(FLOOR, 1)]),
  } });
  const cells = (stops: number, ...at: [number, number][]) => at.map(([x, y]) => ({ x: x + 8, y: y + 7, stops }));
  cover.apply({ skies: new Map(), levels: [{ depth: 0, cells: [...cells(0, [0, 1], [1, 1], [2, 1]), ...cells(255, [1, 0], [2, 0], [1, -1], [2, -1], [2, -2])] }] }, now);
  show(now);
  const { tiles, origin, width } = world.set['setAmbient']!.get(0);
  const at = (x: number, y: number) => tiles[((y - origin[1]) * width + x - origin[0]) * 3];
  assert.ok(at(1, -1) < at(2, 1), 'darker in the house than before it');
  assert.deepEqual([at(3, -1), at(3, -2)], [at(2, 1), at(2, 1)]);
});

test('unseen ground before a wall is never darker than the wall, and not only to the east', () => {
  const lit = { light: [1024, 0, 0, 0, 0, 0, 0] };
  const before = (face: number, dx: number, dy: number, open: boolean) => {
    const { world, cover, show } = masonry();
    const now = state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1)]), '1,0': tile([wall(face)], open ? {} : lit) } });
    if (open) cover.apply({ skies: new Map(), levels: [{ depth: 0, cells: [{ x: 8, y: 8, stops: 0 }, { x: 9, y: 8, stops: 255 }] }] }, now);
    show(now);
    const { tiles, origin, width } = world.set['setAmbient']!.get(0);
    const at = (x: number, y: number) => tiles[((y - origin[1]) * width + x - origin[0]) * 3];
    return { front: at(1 + dx, dy), wall: at(1, 0), street: at(0, 0) };
  };
  for (const [face, dx, dy] of [[SOUTH, 0, 1], [EAST, 1, 0]] as const) {
    const cellar = before(face, dx, dy, false);
    assert.ok(cellar.wall > 100);
    assert.equal(cellar.front, cellar.wall, 'without a sky it is like its neighbour');
    const street = before(face, dx, dy, true);
    assert.ok(street.wall < street.street);
    assert.equal(street.front, street.street);
  }
});

const [SLOPE, FALLING, CHIMNEY, HIP, THATCH] = [30, 31, 32, 33, 34];
const roofed = () => {
  const started = start(new Set(), { [SLOPE]: 'roof_brick.111', [FALLING]: 'roof_brick.171', [CHIMNEY]: 'chimney.101', [HIP]: 'roof_brick.181', [THATCH]: 'roof_thatch.111' });
  const on = (x: number, y: number, level = 1) => [...started.world.objects.values()].filter((each) => each['level'] === level && each['tile'][0] === x && each['tile'][1] === y);
  const top = (x: number, y: number) => Math.min(...on(x, y)[0]!['faces'].filter(({ normal }: { normal: number[] }) => normal[2] === 1).flatMap(({ corners }: { corners: number[][] }) => corners.map(([, , up]) => up)));
  return { ...started, on, top };
};
const roof = (face: number, more: Partial<MapObject> = {}) => object(WALL, face, { roof: true, ...more });

test('roofs are shapes that a cutaway opens, and go on into their neighbours', () => {
  const { show, on, top, scene, cover } = roofed();
  cover.apply(over(0), state(0, 0, { 0: {} }));
  const row = { '3,3': tile([roof(SLOPE)]) };
  const street = { '0,0': tile([object(FLOOR, 1)]) };
  show(state(0, 0, { 0: street, 1: { ...row, '3,4': tile([roof(SLOPE)]) } }));
  assert.equal(on(3, 3)[0]!['overhead'], true);
  assert.equal(scene.find(on(3, 3)[0]!['id'])?.object.face, SLOPE);
  assert.deepEqual([top(3, 3), top(3, 4)], [24, 3]);
  show(state(0, 0, { 0: street, 1: row }));
  assert.equal(top(3, 3), 3, 'now it is the edge');
  show(state(0, 0, { 0: street, 1: { ...row, '3,4': tile([roof(SLOPE, { height: 30 })]) } }));
  assert.equal(top(3, 3), 3, 'another roof higher up is not its neighbour');
  show(state(0, 0, { 0: street, 1: { ...row, '3,4': tile([roof(CHIMNEY)]) } }));
  assert.equal(top(3, 3), 24, 'but a chimney is part of it');
  assert.equal(on(3, 4)[0]!['faces'], undefined);
});

test('pieces of roof belong together on uneven ground, but not at other heights or of other kinds', () => {
  const { show, top, cover } = roofed();
  cover.apply(over(0), state(0, 0, { 0: {} }));
  const beside = (next: MapObject) => {
    show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1)]) }, 1: { '3,3': tile([roof(SLOPE)]), '3,4': tile([next]) } }));
    return top(3, 3);
  };
  assert.equal(beside(roof(SLOPE, { height: 5 })), 24);
  assert.equal(beside(roof(SLOPE, { height: 9 })), 3);
  assert.equal(beside(roof(THATCH)), 3);
});

test('however roofs come and go, they look as if they had always been so', () => {
  let seed = 7;
  const chance = (below: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 2 ** 32) * below); };
  const pieces = [undefined, SLOPE, SLOPE, FALLING, FALLING, HIP, CHIMNEY];
  const looks = (scene: ReturnType<typeof roofed>) => JSON.stringify([...scene.world.objects.values()].filter((each) => each['level'] === 1)
    .map(({ tile: place, faces }) => [place, faces?.map((face: { corners: unknown; uvs: unknown }) => [face.corners, face.uvs])]).sort());
  const before = roofed();
  before.cover.apply(over(0), state(0, 0, { 0: {} }));
  let tiles: Tiles = {};
  for (let step = 0; step < 120; step += 1) {
    tiles = { ...tiles };
    for (let i = 0; i <= chance(3); i += 1) {
      const [at, face] = [`${2 + chance(4)},${2 + chance(4)}`, pieces[chance(pieces.length)]];
      if (face === undefined) delete tiles[at];
      else tiles[at] = tile([roof(face, chance(4) === 0 ? { height: 6 } : {})]);
    }
    const next = state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1)]) }, 1: tiles });
    before.show(next, step, step % 40 === 39);
    const fresh = roofed();
    fresh.cover.apply(over(0), state(0, 0, { 0: {} }));
    fresh.show(next);
    assert.equal(looks(before), looks(fresh), `step ${step}`);
  }
});

test('a roof with anything of its own stays a picture', () => {
  const { show, on, cover } = roofed();
  cover.apply(over(0), state(0, 0, { 0: {} }));
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1)]) }, 1: { '3,3': tile([roof(SLOPE, { name: 'x' })]), '3,5': tile([object(WALL, SLOPE)]) } }));
  assert.deepEqual([on(3, 3)[0]!['faces'], on(3, 5)[0]!['faces']], [undefined, undefined]);
});

test('roofs are gone the moment one is over the player, and come back whole', () => {
  const { show, on, top, cover, scene } = roofed();
  const floor = tile([object(FLOOR, 1)]);
  const ground = { '0,0': floor, '3,3': floor };
  const above = { '3,3': tile([roof(SLOPE)]), '3,4': tile([roof(SLOPE)]) };
  const outside = state(0, 0, { 0: ground, 1: above });
  cover.apply(over(0), outside);
  show(outside, 0);
  assert.equal(on(3, 3).length, 1);
  // The server goes on sending them, or the client remembers them; nothing of them may fade out.
  const past = Object.fromEntries(Object.entries(above).map(([at, each]) => [at, { ...each, fog: true }]));
  const inside = state(3, 3, { 0: ground, 1: past });
  cover.apply(over(255), inside);
  show(inside, 1000);
  assert.deepEqual([on(3, 3), on(3, 4)], [[], []]);
  cover.apply(over(0), outside);
  show(state(0, 0, { 0: ground, 1: above }), 2000);
  wait(scene, 2000, framesFor(2));
  assert.deepEqual([top(3, 3), top(3, 4)], [24, 3]);
  // Underground.
  show(state(0, 0, { [-1]: ground, 0: ground, 1: above }, -1), 3000);
  assert.deepEqual([on(3, 3), on(3, 4)], [[], []]);
});

/** A town of two storeys around the player, with somebody or something on some of its tiles, and the way under a roof and out again. */
function town() {
  const it = start();
  const { world, scene, show, cover } = it;
  const guest = (x: number, y: number) => object(LIVING, 40, { target: { id: 1000 + x * 100 + y, friend: true } });
  const isHouse = (x: number, y: number) => Math.max(Math.abs(x), Math.abs(y)) > 1;
  const ground = tile([object(FLOOR, 1, { height: 8 })], { height: 8 });
  const [below, first, second]: Tiles[] = [{}, {}, {}];
  for (let y = -9; y <= 9; y += 1) for (let x = -9; x <= 9; x += 1) {
    below![`${x},${y}`] = x === 0 && y === 0 ? tile([object(FLOOR, 1, { height: 8 }), me], { height: 8 }) : ground;
    if (!isHouse(x, y)) continue;
    const occluder = { bits: 6, sides: 0, down: 15 };
    first![`${x},${y}`] = tile([object(FLOOR, 1), ...(x % 4 === 2 && y % 3 === 0 ? [guest(x, y)] : x % 5 === 0 ? [object(ITEM, 41)] : [])], { occluder });
    second![`${x},${y}`] = tile([object(FLOOR, 1), object(WALL, 2)], { occluder });
  }
  const count = [first!, second!].flatMap((tiles) => Object.values(tiles)).reduce((sum, { objects }) => sum + objects.size, 0);
  const levels: Record<number, Tiles> = { 0: below!, 1: first!, 2: second! };
  /** An update between two frames. */
  const go = (stops: number, to: MapState, now: number, reset = false) => {
    if (!reset) scene.frame(now, undefined, []);
    cover.apply(over(stops), to);
    show(to, now, reset);
  };
  /** All that is drawn, whatever its number, and also if it faded in. */
  const all = () => [...world.objects.values()].map(({ id: _, alpha = 1, shadow, ...rest }) => JSON.stringify({ ...rest, alpha, shadow: shadow && { strength: 1, ...shadow } })).sort();
  const upstairs = () => [...world.objects.values()].filter((each) => each['level'] > 0);
  const tiles = () => new Set(upstairs().map(({ level: at, tile: place }) => `${at} ${place}`));
  /** What a scene shows that has seen nothing before. */
  const fresh = (to: MapState, now: number) => {
    const other = town();
    other.go(0, to, now, true);
    wait(other.scene, now, 1);
    return other;
  };
  return { ...it, scene, levels, count, go, all, upstairs, tiles, fresh };
}
const lettersOf = (world: FakeWorld) => JSON.stringify(['setWalls', 'setHeights', 'setFog', 'setAmbient', 'setLevel', 'setLight'].map((name) => [name, [...world.set[name] ?? []]]),
  (_, value) => (ArrayBuffer.isView(value) ? [...value as Uint8Array] : value));

test('storeys come back over some frames: walls, heights, fog and light at once, then the nearest first and what a roof hides last', () => {
  const { world, scene, levels, count, go, all, upstairs, tiles, fresh } = town();
  const outside = state(0, 0, levels);
  go(0, outside, 0);
  assert.equal(tiles().size, 2 * (19 * 19 - 9), 'all of a new map is there at once');
  go(255, outside, 1000);
  wait(scene, 1000, 3);
  assert.equal(upstairs().length, 0);
  go(0, outside, 2000);
  const other = fresh(outside, 2000);
  assert.equal(lettersOf(world), lettersOf(other.world));
  assert.equal(upstairs().length, 0);
  /** What comes first has the lower number. */
  const rank = (at: string) => {
    const [level, x, y] = at.split(/[ ,]/).map(Number) as [number, number, number];
    const isLate = [...levels[level]![`${x},${y}`]!.objects.values()].some(({ layer }) => layer === LIVING || layer === ITEM);
    return Number(isLate) * 1000 + Math.max(Math.abs(x), Math.abs(y)) * 10 - level;
  };
  const whole = other.tiles();
  let [frames, seen] = [0, tiles()];
  while (seen.size < whole.size) {
    const before = upstairs().length;
    scene.frame(2000);
    frames += 1;
    const [now, had] = [tiles(), seen];
    const [come, left] = [[...now].filter((at) => !had.has(at)), [...whole].filter((at) => !now.has(at))];
    assert.ok(upstairs().length - before < 80 + 3, `${upstairs().length - before} objects in frame ${frames}`);
    assert.ok([...had].every((at) => now.has(at)) && [...now].every((at) => whole.has(at)), 'only what belongs there, and it stays');
    if (frames === 1) assert.equal(come.length, 0, 'this frame is long enough with the light');
    else assert.ok(Math.max(...come.map(rank)) <= Math.min(...left.map(rank)), `frame ${frames}`);
    seen = now;
    assert.ok(frames <= framesFor(count), `still not whole after ${frames} frames`);
  }
  assert.ok(frames > 4, 'not all at once');
  scene.frame(2000 + FADE_MS);
  other.scene.frame(2000 + FADE_MS);
  assert.deepEqual(all(), other.all());
});

test('whoever turns back while storeys come sees nothing of them, and all of them the next time', () => {
  const { scene, levels, count, go, all, upstairs, fresh } = town();
  const outside = state(0, 0, levels);
  go(0, outside, 0);
  go(255, outside, 1000);
  go(0, outside, 2000);
  wait(scene, 2000, 3);
  const part = upstairs().length;
  assert.ok(part > 0 && part < count, `${part} of ${count}`);
  go(255, outside, 3000);
  for (let i = 0; i < framesFor(count); i += 1) {
    assert.equal(upstairs().length, 0);
    scene.frame(3000);
  }
  go(0, outside, 4000);
  wait(scene, 4000, framesFor(count));
  const other = fresh(outside, 4000);
  for (const each of [scene, other.scene]) each.frame(4000 + FADE_MS);
  assert.deepEqual(all(), other.all());
});

test('a step while storeys come keeps what is there, and brings the rest as it is by then', () => {
  const { world, scene, levels, count, go, all, upstairs, tiles, fresh } = town();
  const outside = state(0, 0, levels);
  go(0, outside, 0);
  go(255, outside, 1000);
  go(0, outside, 2000);
  wait(scene, 2000, 3);
  const [had, ids] = [tiles(), upstairs().map(({ id }) => id)];
  // One of the tiles is another now, one is gone and one is new. None of them was there yet.
  const [other, gone, more] = ['9,9', '-9,9', '10,0'];
  assert.ok([other, gone, more].every((at) => !had.has(`2 ${at}`)));
  const { [gone]: _, ...second } = levels[2]!;
  const below = { ...levels[0]!, '0,0': levels[0]!['0,1']!, '1,0': levels[0]!['0,0']! };
  const next = state(1, 0, { ...levels, 0: below, 2: { ...second, [other]: tile([object(WALL, 3)]), [more]: tile([object(WALL, 3)]) } });
  go(0, next, 2010);
  assert.ok(ids.every((id) => world.objects.has(id)), 'nothing goes');
  assert.ok(!tiles().has(`2 ${other}`), 'nor does it bring what waits');
  wait(scene, 2010, 3 + framesFor(count));
  const now = fresh(next, 2010);
  for (const each of [scene, now.scene]) each.frame(4000);
  assert.deepEqual(new Set(tiles()), new Set(now.tiles()));
  assert.deepEqual(all(), now.all());
});

test('a storey that goes away while its things still wait never comes, unless it is there again', () => {
  const { scene, levels, count, go, all, upstairs, fresh } = town();
  const outside = state(0, 0, levels);
  go(0, outside, 0);
  go(255, outside, 1000);
  go(0, outside, 2000);
  wait(scene, 2000, 3);
  assert.ok(upstairs().some((each) => each['level'] === 2));
  const { 2: _, ...rest } = levels;
  go(0, state(0, 0, rest), 3000);
  for (let i = 0; i < framesFor(count); i += 1) {
    assert.ok(upstairs().every((each) => each['level'] === 1));
    scene.frame(3000);
  }
  assert.equal(new Set(upstairs().map(({ tile: at }) => `${at}`)).size, 19 * 19 - 9);
  go(0, outside, 4000);
  assert.ok(upstairs().every((each) => each['level'] === 1), 'a new storey does not come all at once either');
  wait(scene, 4000, framesFor(count));
  const other = fresh(outside, 4000);
  for (const each of [scene, other.scene]) each.frame(4000 + FADE_MS);
  assert.deepEqual(all(), other.all());
});

test('nobody who appears while storeys come shows before the houses in front of them are there, however many appear', () => {
  const places = Array.from({ length: 19 * 19 }, (_, at) => [at % 19 - 9, Math.floor(at / 19) - 9] as const).filter(([x, y]) => (x + y * 2) % 3 === 0 && (x !== 0 || y !== 0));
  for (const isApart of [false, true]) {
    const { scene, levels, count, go, drawn, tiles } = town();
    const thief = object(LIVING, 50, { target: { id: 7, friend: false } });
    const outside = state(0, 0, levels);
    go(0, outside, 0);
    go(255, outside, 1000);
    const there = Object.fromEntries(places.map(([x, y], at) => [`${x},${y}`, tile([object(FLOOR, 1, { height: 8 }), object(LIVING, 50, { target: { id: 7 + at, friend: false } })], { height: 8 })]));
    go(0, isApart ? outside : state(0, 0, { ...levels, 0: { ...levels[0]!, ...there } }), 1010);
    // Roofs straight above and in front of somebody, as the view shows it. In the middle there is no house.
    const hiding = (x: number, y: number) => [[1, 1, 1], [1, 2, 2], [1, 2, 1], [1, 4, 4], [2, 2, 2], [2, 3, 3], [2, 4, 3], [2, 5, 5]].map(([level, right, down]) => `${level} ${x + right!},${y + down!}`).filter((at) => Object.hasOwn(levels[Number(at[0])]!, at.slice(2)));
    let isWaited = false;
    for (let now = 1026; now <= 1010 + 16 * framesFor(count) + FADE_MS + 16; now += 16) {
      scene.frame(now, undefined, isApart ? places.map(([x, y], key) => ({ key, who: 7 + key, level: 0, x, y, object: thief })) : []);
      const come = tiles();
      for (const { alpha, tile: [x, y] } of drawn(50) as unknown as { alpha: number; tile: [number, number] }[]) {
        const missing = hiding(x, y).filter((at) => !come.has(at));
        if (alpha === 0) isWaited = true;
        else assert.deepEqual(missing, [], `${isApart ? 'apart' : 'on a tile'}, ${x},${y} at ${now}`);
      }
    }
    assert.ok(isWaited);
    assert.deepEqual(drawn(50).map((each) => each['alpha']), places.map(() => 1), 'in the end all show');
  }
});

test('storeys come although every frame has new land, and at few frames a second too', () => {
  for (const [millis, most] of [[16, 2000], [125, 2000]] as const) {
    const { scene, levels, count, go, show, upstairs, fresh } = town();
    const outside = state(0, 0, levels);
    go(0, outside, 0);
    go(255, outside, 1000);
    go(0, outside, 1010);
    let now = 1010;
    for (let step = 0; upstairs().length < count; step += 1) {
      now += millis;
      scene.frame(now, undefined, []);
      if (now < 1100) assert.equal(upstairs().length, 0, 'at first they wait for a frame without');
      assert.ok(now - 1010 <= most, `${upstairs().length} of ${count} after ${now - 1010} ms`);
      show(state(0, 0, { ...levels, 0: { ...levels[0]!, '5,5': tile([object(WALL, 20 + step % 2)]) } }), now);
    }
    assert.equal(upstairs().length, fresh(outside, now).upstairs().length);
  }
});

test('after a time without frames storeys are back at once, as nobody has seen them missing', () => {
  const { scene, levels, count, go, upstairs, drawn, cover, show } = town();
  const outside = state(0, 0, levels);
  go(0, outside, 0);
  go(255, outside, 1000);
  scene.frame(1016, undefined, []);
  cover.apply(over(0), outside);
  show(outside, 5000);
  scene.frame(5000, undefined, [{ key: 1, who: 7, level: 0, x: -9, y: -9, object: object(LIVING, 50) }]);
  assert.deepEqual([drawn(50).length, upstairs().length], [1, count]);
});

test('whoever goes up while storeys come is there at once, with all around them', () => {
  const { scene, levels, go, all, drawn, upstairs, fresh } = town();
  const outside = state(0, 0, levels);
  go(0, outside, 0);
  go(255, outside, 1000);
  go(0, outside, 1010);
  scene.frame(1026);
  scene.frame(1042);
  assert.ok(upstairs().length > 0);
  const { '8,3': _, ...second } = levels[2]!;
  const up = state(8, 3, { 0: { ...levels[0]!, '0,0': levels[0]!['0,1']! }, 1: { ...levels[1]!, '8,3': tile([object(FLOOR, 1), me]) }, 2: second }, 1);
  go(0, up, 1050);
  assert.equal(drawn(9).length, 1);
  const other = fresh(up, 1050);
  for (const each of [scene, other.scene]) each.frame(4000);
  assert.deepEqual(all(), other.all());
});

test('a new map while storeys come is there at once, and so is all with another ground', () => {
  for (const [ground, isReset] of [[0, true], [1, false]] as const) {
    const { scene, levels, count, go, upstairs } = town();
    const outside = state(0, 0, levels);
    go(0, { ...outside, ground: 0 }, 0);
    go(255, { ...outside, ground: 0 }, 1000);
    if (isReset) go(0, { ...outside, ground: 0 }, 1010);
    go(0, { ...outside, ground }, 1020, isReset);
    assert.equal(upstairs().length, count);
    scene.frame(1020);
    assert.equal(upstairs().length, count);
  }
});

test('storeys wait for the light of a step too', () => {
  const { scene, levels, go, upstairs } = town();
  const outside = state(0, 0, levels);
  go(0, outside, 0);
  go(255, outside, 1000);
  go(0, outside, 1010);
  scene.frame(1026);
  scene.frame(1042);
  // New land outside the screen, so that its light comes a frame later.
  const next = state(1, 0, { ...levels, 0: { ...levels[0]!, '0,0': levels[0]!['0,1']!, '1,0': levels[0]!['0,0']!, '10,9': levels[0]!['0,1']! } });
  go(0, next, 1058);
  const counts = [upstairs().length];
  for (const now of [1074, 1090, 1106]) {
    scene.frame(now);
    counts.push(upstairs().length);
  }
  assert.deepEqual(counts.map((each) => each > counts[0]!), [false, false, false, true]);
});

test('pictures that arrive while storeys come bring none of them before its turn', () => {
  const { scene, levels, go, missing, upstairs, tiles } = town();
  const outside = state(0, 0, levels);
  missing.add(2);
  go(0, outside, 0);
  go(255, outside, 1000);
  go(0, outside, 1010);
  // The walls of the first tiles wait for their picture too.
  scene.frame(1026);
  scene.frame(1042);
  const [had, count] = [tiles(), upstairs().length];
  assert.ok(count > 0);
  missing.clear();
  scene.refresh(1050);
  assert.ok(upstairs().length > count);
  assert.deepEqual(tiles(), had);
});

test('an effect upstairs starts with the tile it is on', () => {
  const { world, scene, levels, count, go, tiles } = town();
  const magic: Magic = { told() {}, lasting: () => [{ key: 'a', look: 'asleep', at: { level: 1, x: 6, y: 7 } }], happened: () => [] };
  scene.stage = new Stage(world as unknown as World, (file) => ({ file, lengthMillis: 100, longestLifeMillis: 100 }) as never, magic);
  scene.enchant('all');
  const outside = state(0, 0, levels);
  go(0, outside, 0);
  go(255, outside, 1000);
  go(0, outside, 1010);
  const seen = new Set<boolean>();
  for (let i = 1; i <= framesFor(count); i += 1) {
    scene.frame(1010 + i * 16);
    scene.cast(1010 + i * 16, 1010 + i * 16);
    const isThere = tiles().has('1 6,7');
    assert.equal([...world.effects.values()].filter(({ end }) => end === undefined).length, Number(isThere), `frame ${i}`);
    seen.add(isThere);
  }
  assert.equal(seen.size, 2);
});

test('ground that changes together with the roof over somebody upstairs lifts what stands there', () => {
  const { show, drawn, cover } = start();
  const upstairs = { '0,0': tile([object(FLOOR, 1), me]), '2,0': tile([object(WALL, 2)]) };
  const next = (height: number) => { const ground = tile([object(FLOOR, 1, { height })], { height }); return state(0, 0, { 0: { '0,0': ground, '2,0': ground }, 1: upstairs }, 1); };
  cover.apply(over(255), next(0));
  show(next(0));
  assert.equal(drawn(2)[0]!['z'], 0);
  cover.apply(over(0), next(16));
  show(next(16), 1000);
  assert.equal(drawn(2)[0]!['z'], 16);
});

test('cave rock is shapes that meet, and can be found', () => {
  const [NORTH, WEST, INNER] = [40, 41, 42];
  const { world, show, scene } = start(new Set(), { [NORTH]: 'wall_cave1.111', [WEST]: 'wall_cave1.171', [INNER]: 'wall_cave1.181' });
  const on = (x: number, y: number) => [...world.objects.values()].find((each) => each['tile'][0] === x && each['tile'][1] === y);
  const edge = (x: number, y: number, column: number) => [1, 2, 3].map((row) => on(x, y)!['shapes'][0].heights[row * 5 + column]);
  const rock = (face: number, more: Partial<MapObject> = {}) => tile([object(WALL, face, more)]);
  show(state(0, 0, { 0: { '1,1': rock(INNER), '2,1': rock(NORTH), '1,2': rock(WEST) } }));
  assert.deepEqual(edge(1, 1, 3), edge(2, 1, 1));
  assert.equal(on(1, 1)!['shapes'][0].kind, 'mound');
  assert.equal(on(1, 1)!['faces'].length, 0);
  assert.equal(scene.find(on(2, 1)!['id'])?.object.face, NORTH);
  // On ground that is a little uneven they still meet; further apart they do not try.
  show(state(0, 0, { 0: { '1,1': rock(INNER), '2,1': rock(NORTH, { height: 4 }), '1,2': rock(WEST) } }));
  assert.deepEqual(edge(1, 1, 3)[0], edge(2, 1, 1)[0] + 4);
  const joined = edge(1, 1, 3);
  show(state(0, 0, { 0: { '1,1': rock(INNER), '2,1': rock(NORTH, { height: 40 }), '1,2': rock(WEST) } }));
  assert.notDeepEqual(edge(1, 1, 3), joined);
  assert.ok(on(1, 1)!['faces'].length > 0, 'and it has a side again');
  show(state(0, 0, { 0: { '1,1': rock(INNER), '1,2': tile([object(WALL, WEST, { name: 'x' })]) } }));
  assert.deepEqual([on(2, 1), on(1, 2)!['shapes']], [undefined, undefined], 'rock with a name of its own stays a picture');
});

test('cave rock that stays is drawn again as its neighbours come, change and go', () => {
  const [NORTH, WEST, INNER] = [40, 41, 42];
  const { world, show, scene } = start(new Set(), { [NORTH]: 'wall_cave1.111', [WEST]: 'wall_cave1.171', [INNER]: 'wall_cave1.181' });
  const at = () => [...world.objects.values()].find((each) => each['tile'][0] === 1 && each['tile'][1] === 1)!;
  const seen = () => ({ id: at()['id'], heights: at()['shapes'][0].heights, sides: at()['faces'].length });
  const [stays, south] = [tile([object(WALL, INNER)]), tile([object(WALL, WEST)])];
  const east = (height: number) => tile([object(WALL, NORTH, { height })]);
  show(state(0, 0, { 0: { '1,1': stays } }));
  const alone = seen();
  assert.ok(alone.sides > 0);
  show(state(0, 0, { 0: { '1,1': stays, '2,1': east(0), '1,2': south } }));
  const joined = seen();
  assert.deepEqual([joined.id, joined.sides], [alone.id, 0], 'it is the same piece, without its sides');
  show(state(0, 0, { 0: { '1,1': stays, '2,1': east(6), '1,2': south } }));
  assert.notDeepEqual(seen().heights, joined.heights);
  // Of two pieces on a tile, the one whose foot is nearer goes on from it.
  for (const [lower, upper] of [[7, 0], [0, 7]] as const) {
    const two = tile([object(WALL, NORTH, { height: lower }), object(WALL + 7, NORTH, { height: upper })]);
    show(state(0, 0, { 0: { '1,1': stays, '2,1': two, '1,2': south } }));
    assert.deepEqual(seen().heights, joined.heights);
  }
  show(state(0, 0, { 0: { '1,1': stays } }));
  assert.deepEqual(seen(), alone);
  assert.equal(scene.find(alone.id)?.object.face, INNER);
});

test('light: more lamps than the renderer can shade lose the farthest', () => {
  for (const [radius, low, high, every] of [[14, 0, 0, 2], [14, 0, 1, 2], [5, 0, 1, 2], [14, 0, 2, 2], [14, -6, 6, 3], [3, -2, 2, 2], [5, -1, 4, 2]] as const) {
    const { world, show } = start();
    const beacon = { radius, flicker: false, color: [255, 200, 100] as const };
    const tiles: Tiles = { '0,0': tile([object(FLOOR, 1)]) };
    for (let y = -20; y <= 20; y += every) for (let x = -20; x <= 20; x += every) if (x || y) tiles[`${x},${y}`] = tile([object(WALL, 2, { emitter: beacon })]);
    const levels: Record<number, Tiles> = {};
    for (let at = low; at <= high; at += 1) levels[at] = at === 0 ? tiles : { '0,0': tile([]) };
    show(state(0, 0, levels));
    const lights = [...world.set['setLight']!.values()];
    // As the renderer counts: the square around each, twice for every level it reaches but one.
    const [unit, elevations] = [29, [...new Set([0, ...world.set['setLevel']!.keys()])].map((at) => Number(at) * 50).sort((a, b) => a - b)];
    const samples = lights.reduce((sum, { radius: reach, height, level: own, position }) => {
      const near = elevations.filter((elevation, at) => {
        const [floor, room] = [(elevation - own * 50) / unit, at + 1 < elevations.length ? 50 / unit : Infinity];
        return floor + 0.1 - reach < height / unit && height / unit < floor + Math.min(96 / unit, room - 0.1) + reach;
      }).length;
      const [wide, deep] = position.map((value: number) => Math.floor(value + reach) - Math.floor(value - reach) + 1);
      return sum + wide * deep * (2 * near - 1) * 16;
    }, 0);
    assert.ok(samples <= 1 << 21, `${samples} samples, radius ${radius}, levels ${low} to ${high}`);
    assert.ok(samples > 1 << 19, `${samples} samples are too careful`);
    const far = Math.max(...lights.map(({ position: [x, y] }) => Math.hypot(x, y)));
    assert.ok(lights.length === 201 || far < 28, `${lights.length} lights, the farthest ${far} away`);
  }
});

// Somebody who is drawn apart from the tiles.
const field = (height = 0) => Object.fromEntries(Array.from({ length: 9 }, (_, x) => [`${x},0`, tile([object(FLOOR, 1, x >= 4 ? { height } : {})], x >= 4 ? { height } : {})]));
const wolf = object(LIVING, 7);

test('figures move with every frame, and stand on the ground there', () => {
  const { scene, show, drawn, world } = start();
  show(state(0, 0, { 0: field(20) }));
  scene.frame(0, undefined, [{ key: 1, level: 0, x: 3, y: 0, object: wolf }]);
  const [{ id, alpha = 1 }] = drawn(7) as [{ id: number; alpha?: number }];
  assert.equal(alpha, 1, 'who is there from the beginning shows at once');
  assert.deepEqual([scene.find(id)!.x, scene.find(id)!.object], [3, wolf]);
  scene.frame(16, undefined, [{ key: 1, level: 0, x: 3.25, y: 0, object: wolf }]);
  assert.deepEqual([drawn(7).length, drawn(7)[0]!['id'], drawn(7)[0]!['tile'], drawn(7)[0]!['offset']], [1, id, [3, 0], [6, 3]]);
  scene.frame(32, undefined, [{ key: 1, level: 0, x: 4, y: 0, object: wolf }]);
  assert.ok(drawn(7)[0]!['z'] < 0, 'nobody jumps up a step');
  scene.frame(1000, undefined, [{ key: 1, level: 0, x: 4, y: 0, object: wolf }]);
  assert.equal(drawn(7)[0]!['z'], 0);
  const before = world.objects.get(id);
  scene.frame(1016, undefined, [{ key: 1, level: 0, x: 4, y: 0, object: wolf }]);
  assert.equal(world.objects.get(id), before, 'nothing is told of who stands still');
});

test('what hangs on a stone wall begins at the left edge of its tile too', () => {
  const { show, on } = masonry({ 5: 20, 6: 60, 7: 40 });
  show(state(0, 0, { 0: {
    '1,0': tile([wall(SOUTH), object(6, 5)]), '3,0': tile([wall(CORNER), object(6, 5)]), '5,0': tile([wall(CORNER), object(6, 6)]), '7,0': tile([wall(CORNER), object(6, 7)]),
  } }));
  const spans = (x: number) => on(x, 0).find((each) => !each['shapes'])!['faces']
    .map(({ corners, uvs, lightTile }: any) => [...[0, 1].map((at) => (corners[at][0] - corners[at][1]) * 24), uvs[0][0], uvs[1][0], lightTile[0]].map((each) => Math.round(each * 1e6) / 1e6 + 0));
  assert.deepEqual(spans(1), [[-24, -4, 0, 1, 0]]);
  assert.deepEqual(spans(3), [[-24, -4, 0, 1, 0]], 'all of it is on the left side of an outside corner');
  assert.deepEqual(spans(5), [[-30, 0, 0, 0.5, 0], [0, 30, 0.5, 1, 1]]);
  assert.deepEqual(spans(7), [[-24, 0, 0, 0.6, 0], [0, 16, 0.6, 1, 1]], 'it is parted at the corner');
});

test('whoever goes up or down a step is drawn at whole heights, but rises smoothly together with the name', () => {
  for (const [from, to] of [[3, 5], [5, 3]] as const) {
    const { scene, show, drawn } = start();
    const HERO = 9;
    const tiles = { ...field(20), [`${from},0`]: tile([object(FLOOR, 1, { height: from >= 4 ? 20 : 0 }), object(LIVING, HERO)], { height: from >= 4 ? 20 : 0 }) };
    show(state(from, 0, { 0: tiles }));
    const shown: number[][] = [];
    for (let now = 0; now <= 1000; now += 4) {
      const x = from + (to - from) * Math.min(1, now / 500);
      scene.frame(now, { level: 0, x, y: 0, jump: 1, label: 'Mira' }, [{ key: 1, level: 0, x, y: 0, object: wolf, label: 'Rat' }]);
      const names = [...scene.labels()];
      shown.push([HERO, 7].map((face, index) => {
        const [{ tile: [column], z, offset }] = drawn(face) as [{ tile: number[]; z: number; offset: number[] }];
        assert.ok(Number.isInteger(z) && Math.abs(offset[1]! - (x - column!) * 12) <= 0.5 + 1e-9, 'the offset has only what is left');
        const height = (column! >= 4 ? 20 : 0) + z - (offset[1]! - (x - column!) * 12);
        const name = names.find(({ text }) => text === ['Mira', 'Rat'][index])!;
        assert.ok(Math.abs(name.spot.height - height - 60 + 12) < 1e-9, `the name is at ${name.spot.height}, the feet at ${height}`);
        return height;
      }));
    }
    const way = Math.sign(to - from);
    shown.slice(1).forEach((heights, index) => heights.forEach((height, who) => {
      const change = (height - shown[index]![who]!) * way;
      assert.ok(change >= -1e-9 && change < 1.5, `a jump of ${change}`);
    }));
    assert.deepEqual([shown[0], shown.at(-1)], way > 0 ? [[0, 0], [20, 20]] : [[20, 20], [0, 0]]);
  }
});

test('whoever is on a deck stands on it and not on the water, and the view goes along', () => {
  const { scene, show, drawn, world } = start();
  const deck = tile([object(FLOOR, 1), object(FLOOR + 7, 3, { height: 48 })], { height: 48 });
  const own = tile([...deck.objects.values(), object(LIVING, 9)], { height: 48 });
  show(state(0, 0, { 0: { ...field(), '0,0': own, '1,0': deck, '2,0': deck } }));
  const center = scene.frame(0, { level: 0, x: 0, y: 0, jump: 1, label: 'Mira' }, [{ key: 1, level: 0, x: 1, y: 0, object: wolf, label: 'Rat' }, { key: 2, level: 0, x: 3, y: 0, object: { ...wolf, face: 8 } }]);
  assert.deepEqual([9, 7, 8].map((face) => [drawn(face)[0]!['surface'], drawn(face)[0]!['z']]), [[1, 0], [1, 0], [0, 0]]);
  assert.equal(world.set['setHeights']!.get('').values.find((value: number | null) => value), undefined, 'the ground is still the water');
  assert.deepEqual(center, [0.5 - 2, 0.5 - 2]);
  assert.deepEqual([...scene.labels()].map(({ text, spot }) => [text, spot.height]).sort(), [['Mira', 48 + 60 - 12], ['Rat', 48 + 60 - 12]]);
  assert.deepEqual([scene.spot(1, 0, 0).height, scene.spot(3, 0, 0).height], [48, 0], 'so do marks');
  assert.deepEqual([0, 1, 2].map((subLayer) => scene.spot(1, 0, 0, subLayer).height), [0, 48, 0], 'the numbers of somebody below it stay there');
});

test('names go with the heads of those who have one', () => {
  const { scene, show } = start();
  show(state(0, 0, { 0: field(20) }));
  const at = (x: number) => {
    scene.frame(x * 1000, undefined, [{ key: 1, level: 0, x, y: 0, object: wolf, label: 'Mira' }, { key: 2, level: 0, x: 2, y: 0, object: wolf }]);
    return [...scene.labels()];
  };
  const [low, ...more] = at(1);
  assert.deepEqual([low!.key, low!.text, more], [1, 'Mira', []]);
  assert.deepEqual([low!.spot.x, low!.spot.y], [1, 0], 'over the middle of the tile, where people stand');
  const high = at(5)[0]!;
  assert.deepEqual([high.spot.x - low!.spot.x, high.spot.y - low!.spot.y, high.spot.height - low!.spot.height], [4, 0, 20], 'also up a step');
  scene.frame(6000, undefined, []);
  assert.deepEqual([...scene.labels()], []);
});

test('whoever can be talked to has a place for a sign, but is not found through what is before them', () => {
  const { scene, show } = start();
  show(state(1, 0, { 0: field(20) }));
  scene.frame(1000, undefined, [{ key: 1, who: 9, canTalk: true, level: 0, x: 3, y: 0, object: wolf }, { key: 2, who: 10, level: 0, x: 5, y: 0, object: wolf }]);
  assert.deepEqual([...scene.labels()].map(({ key, who, text, health }) => [key, who, text, health]), [[1, 9, undefined, undefined]]);
  assert.equal([...scene.living()].length, 0);
});

test('health shows above heads, also without a name, and a figure is found by the number of its target', () => {
  const { scene, show } = start();
  show(state(1, 0, { 0: { ...field(20), '1,0': tile([object(FLOOR, 1), wolf]) } }));
  scene.frame(1000, { level: 0, x: 1, y: 0, jump: 1, health: 90 }, [{ key: 1, who: 9, canBeAttacked: true, level: 0, x: 3.5, y: 0, object: wolf, health: 35 }, { key: 2, who: 10, level: 0, x: 5, y: 0, object: wolf }]);
  assert.deepEqual([...scene.labels()].map(({ key, text, health }) => [key, text, health]), [[1, undefined, 35], [0, undefined, 90]]);
  const rat = { key: 1, who: 9, level: 0, x: 3.5, y: 0, object: wolf };
  scene.frame(1016, undefined, [{ ...rat, health: 20 }]);
  assert.deepEqual([[...scene.labels()].map(({ health }) => health), [...scene.living()].length], [[20, 90], 0], 'also while they stand still');
  scene.frame(1032, { level: 0, x: 1, y: 0, jump: 1, health: 90 }, [{ ...rat, canBeAttacked: true, health: 20 }, { key: 2, who: 10, level: 0, x: 5, y: 0, object: wolf }]);
  assert.deepEqual([...scene.living()].map(({ object }) => object === wolf), [true], 'only one of them can be attacked');
  assert.deepEqual([scene.actor(9), scene.actor(10)?.x, scene.actor(11)], [{ x: 3.5, y: 0, height: 20 }, 5, undefined]);
});

test('the player has a name above the head if the source gives one, and it goes with every frame', () => {
  const { scene, show } = start();
  const tiles = { ...field(20), '1,0': tile([object(FLOOR, 1), { ...wolf, name: 'Mira' }]) };
  show(state(1, 0, { 0: tiles }));
  const at = (x: number, label?: string) => {
    scene.frame(x * 1000, { level: 0, x, y: 0, jump: 1, ...(label && { label }) });
    return [...scene.labels()];
  };
  assert.deepEqual(at(1), []);
  const [one, two] = [at(1.1, 'Mira'), at(1.3, 'Mira')];
  assert.deepEqual([one.length, one[0]!.text, two[0]!.key], [1, 'Mira', one[0]!.key]);
  assert.ok(Math.abs(two[0]!.spot.x - one[0]!.spot.x - 0.2) < 1e-9);
  assert.deepEqual([one[0]!.spot.x, one[0]!.spot.y], [1.1, 0]);
});

test('a name is as high as the new look once its picture is there', () => {
  const missing = new Set([8]);
  const { scene, show } = start(missing);
  show(state(0, 0, { 0: field() }));
  const at = (now: number, face: number) => {
    scene.frame(now, undefined, [{ key: 1, level: 0, x: 1, y: 0, object: object(LIVING, face), label: 'Mira' }]);
    return [...scene.labels()][0]!.spot.height;
  };
  const before = at(0, 1);
  assert.equal(at(16, 8), before, 'the old picture still shows');
  missing.clear();
  assert.equal(at(32, 8), before + 60 - 23);
});

test('figures that come later fade in, and fade out where they were', () => {
  const { scene, show, drawn, world } = start();
  show(state(0, 0, { 0: field() }));
  const count = world.objects.size;
  scene.frame(0, undefined, []);
  scene.frame(100, undefined, [{ key: 1, level: 0, x: 3, y: 0, object: wolf }]);
  assert.equal(drawn(7)[0]!['alpha'], 0);
  scene.frame(1000, undefined, [{ key: 1, level: 0, x: 3, y: 0, object: wolf }]);
  assert.equal(drawn(7)[0]!['alpha'], 1);
  const { id } = drawn(7)[0]!;
  // Taken to another place, they are somebody else.
  scene.frame(1010, undefined, [{ key: 2, level: 0, x: 8, y: 0, object: wolf }]);
  assert.equal(scene.find(id), undefined);
  assert.deepEqual(drawn(7).map((each) => [each['tile'][0], each['pickable']]), [[3, false], [8, undefined]]);
  scene.frame(2000, undefined, []);
  scene.frame(3000, undefined, []);
  assert.equal(world.objects.size, count);
});

test('what flies is there and gone at once, above the ground, and nobody can click it', () => {
  const { scene, show, drawn, world } = start();
  show(state(0, 0, { 0: field() }));
  const count = world.objects.size;
  const arrow = object(EFFECT, 7);
  const at = (now: number, x: number) => scene.frame(now, undefined, [{ key: 1, level: 0, x, y: 0, object: arrow, flies: 24 }, { key: 2, level: 0, x: 1, y: 0, object: wolf }]);
  scene.frame(0, undefined, []);
  at(100, 3);
  scene.dress(100, 1);
  const [shot, other] = [3, 1].map((x) => drawn(7).find((each) => each['tile'][0] === x)!);
  assert.deepEqual([shot!['alpha'] ?? 1, shot!['z'], shot!['pickable'], shot!['shadow']], [1, 24, false, undefined]);
  assert.deepEqual([other!['alpha'], other!['z']], [0, 0], 'others fade in, on the ground');
  assert.deepEqual([shot!['hiddenLine'], other!['hiddenLine']], [undefined, LINES.other], 'nor does it show behind things');
  at(1000, 4);
  scene.frame(1010, undefined, []);
  assert.deepEqual(drawn(7).map((each) => each['tile'][0]), [1], 'only the other one is still going');
  scene.frame(2000, undefined, []);
  scene.frame(3000, undefined, []);
  assert.equal(world.objects.size, count);
});

test('what flies over a tile that is not known stays at its height', () => {
  const { scene, show, drawn } = start();
  show(state(0, 0, { 0: Object.fromEntries([0, 1, 2, 3].map((x) => [`${x},0`, tile([object(FLOOR, 1, { height: 40 })], { height: 40 })])) }));
  const at = (now: number, x: number) => {
    scene.frame(now, undefined, [{ key: 1, level: 0, x, y: 0, object: object(EFFECT, 7), flies: 24 }]);
    return drawn(7)[0]!['z'];
  };
  assert.equal(at(0, 3), 24);
  // The renderer knows no ground there.
  assert.deepEqual([4, 4.25, 5, 6].map((x, frame) => at(16 * (frame + 1), x)), [64, 64, 64, 64]);
});

test('figures of a kind do not move their feet in step', () => {
  const animations = [{ name: '', facings: 1, faces: [] }, { name: 'walk', facings: 1, faces: [7, 8] }];
  const world = new FakeWorld();
  const art: Sprites = { get: (face) => ({ texture: { id: face } as never, frame: { x: 0, y: 0, width: 48, height: face === 1 ? 23 : 60 } }), loading: () => false, outline: () => undefined, pieces: () => undefined, name: () => 'x' };
  const scene = new Scene(world as unknown as World, art, animations, new Cover(), mason());
  scene.apply({ state: state(0, 0, { 0: field() }), reset: true, changed: new Map(), hits: [] }, new Set(), 0);
  const walking = object(LIVING, 1, { animated: { speed: 4, direction: 1, flags: 1, state: 0 } });
  const phases = (now: number, x: number) => {
    scene.frame(now, undefined, [1, 2].map((key) => ({ key, level: 0, x: x + key, y: 0, object: walking })));
    return [...world.objects.values()].flatMap(({ animation }) => animation?.phaseMillis ?? []);
  };
  const [one, two] = phases(0, 1);
  for (const round of [1000, 1500, 2000]) {
    const away = Math.abs(one! - two!) % round;
    assert.ok(Math.min(away, round - away) > round / 4, `${round}`);
  }
  assert.deepEqual(phases(16, 1.5), [one, two], 'and each goes on where it was');
});

test('figures go with their level and with the world, and nobody stands where nothing is known', () => {
  const { scene, show, drawn, cover } = start();
  cover.apply(over(0), state(0, 0, { 0: {} }));
  show(state(0, 0, { 0: field(), 1: { '8,0': tile([object(FLOOR, 1)]) } }));
  const all = [{ key: 1, level: 1, x: 8, y: 0, object: wolf }, { key: 2, level: 0, x: 30, y: 0, object: wolf }];
  scene.frame(0, undefined, all);
  assert.deepEqual(drawn(7).map((each) => each['level']), [1]);
  show(state(0, 0, { 0: field() }));
  assert.equal(drawn(7).length, 0);
  scene.frame(10, undefined, all);
  assert.equal(drawn(7).length, 0);
  scene.frame(20, undefined, [{ key: 3, level: 0, x: 2, y: 0, object: wolf }]);
  show(state(0, 0, { 0: field() }), 30, true);
  assert.equal(drawn(7).length, 0);
  scene.frame(40, undefined, [{ key: 4, level: 0, x: 2, y: 0, object: wolf }]);
  assert.equal(drawn(7)[0]!['alpha'] ?? 1, 1, 'nobody has just come to a world that is new itself');
});

test('whoever stands still stays on the ground when it becomes known', () => {
  const { scene, show, drawn } = start();
  const known = (to: number) => Object.fromEntries(Array.from({ length: to }, (_, x) => [`${x},0`, tile([object(FLOOR, 1, { height: 40 })], { height: 40 })]));
  show(state(0, 0, { 0: known(4) }));
  const at = (x: number, now: number) => scene.frame(now, undefined, [{ key: 1, level: 0, x, y: 0, object: wolf }]);
  at(3, 0);
  at(4, 100);
  assert.equal(drawn(7)[0]!['z'], 40, 'the renderer knows no ground there');
  show(state(0, 0, { 0: known(5) }), 200);
  at(4, 200);
  assert.equal(drawn(7)[0]!['z'], 0);
});

test('after a pause without frames whoever came or left meanwhile does so at once', () => {
  const { scene, show, drawn } = start();
  show(state(0, 0, { 0: field() }));
  scene.frame(0, undefined, [{ key: 1, level: 0, x: 1, y: 0, object: wolf }]);
  scene.frame(9000, undefined, [{ key: 2, level: 0, x: 2, y: 0, object: wolf }]);
  assert.deepEqual(drawn(7).map((each) => [each['tile'][0], each['alpha'] ?? 1]), [[2, 1]]);
});

test('a figure walks on with its old picture until the new one is there', () => {
  const missing = new Set([8]);
  const { scene, show, drawn } = start(missing);
  show(state(0, 0, { 0: field() }));
  const other = object(LIVING, 8);
  scene.frame(0, undefined, [{ key: 1, level: 0, x: 1, y: 0, object: other }]);
  assert.equal(drawn(8).length, 0);
  scene.frame(10, undefined, [{ key: 2, level: 0, x: 1, y: 0, object: wolf }]);
  scene.frame(20, undefined, [{ key: 2, level: 0, x: 2, y: 0, object: other }]);
  assert.deepEqual(drawn(7)[0]!['tile'], [2, 0]);
  missing.clear();
  scene.frame(30, undefined, [{ key: 2, level: 0, x: 2, y: 0, object: other }]);
  assert.deepEqual([drawn(7).length, drawn(8).length], [0, 1]);
});

test('of two people on a tile the nearer one stands in front', () => {
  const { scene, show, drawn } = start();
  show(state(0, 0, { 0: field() }));
  scene.frame(0, undefined, [{ key: 1, level: 0, x: 3.3, y: 0.3, object: wolf }, { key: 2, level: 0, x: 2.7, y: -0.3, object: object(LIVING, 6) }]);
  assert.ok(drawn(7)[0]!['subLayer'] > drawn(6)[0]!['subLayer']);
});

/** A scene with effects, whose magic is where the test says. */
function enchanted() {
  const all = start(new Set(), { 30: 'firebolt.131', 31: 'level_up', 32: 'smoke' });
  let at: At[] = [];
  const magic: Magic = { told() {}, lasting: () => at.map((each, key) => ({ key: `${key}`, look: 'asleep', at: each })), happened: () => [] };
  all.scene.stage = new Stage(all.world as unknown as World, (file) => ({ file, lengthMillis: 100, longestLifeMillis: 100 }) as never, magic);
  const cast = (now: number, ...where: At[]) => {
    at = where;
    all.scene.frame(now);
    all.scene.cast(now, now);
    return [...all.world.effects.values()].filter(({ end }) => end === undefined);
  };
  return { ...all, cast };
}

test('effects take the place of the pictures of spells, with motion and without', () => {
  const { scene, show, drawn } = enchanted();
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1), me]), '1,0': tile([object(FLOOR, 1), object(EFFECT, 30)]), '2,0': tile([object(FLOOR, 1), object(EFFECT, 32)]) } }));
  for (const amount of ['all', 'few', 'still'] as const) {
    scene.enchant(amount);
    assert.deepEqual([drawn(30).length, drawn(32).length], [0, 1], `${amount}: what has no effect keeps its picture`);
  }
});

test('a spell that flies between tiles is an effect too, and an arrow or a thing to pick up keeps its picture', () => {
  const { scene, show, drawn } = enchanted();
  show(state(0, 0, { 0: { ...field(), '3,3': tile([object(FLOOR, 1), object(ITEM2, 30, { name: 'a cannon ball' })]), '4,4': tile([object(FLOOR, 1), object(ITEM2, 30)]) } }));
  const flying = (face: number, key: number) => ({ key, level: 0, x: 1.3 + key, y: 0.2, object: object(EFFECT, face), flies: 20 });
  let now = 0;
  /** After whatever fades is gone. */
  const seen = () => { for (const passed of [0, 900]) scene.frame(now += passed, undefined, [flying(30, 1), flying(33, 2)]); return [drawn(30).length, drawn(33).length]; };
  assert.deepEqual(seen(), [1, 1], 'only what lies there is left');
});

test('an effect is where its tile or its creature is drawn, and nowhere if that is not', () => {
  const { scene, show, cast } = enchanted();
  scene.enchant('all');
  const rat = object(LIVING, 40, { target: { id: 7, friend: false } });
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1), me]), '2,0': tile([object(FLOOR, 1, { height: 30 }), rat]) } }));
  const [onTile, onRat, ...rest] = cast(2000, { level: 0, x: 2, y: 0, height: 5 }, { who: '7' }, { who: '8' }, { level: 0, x: 9, y: 9 }, { level: 3, x: 2, y: 0 });
  assert.equal(rest.length, 0);
  assert.deepEqual([onTile!['position'], onRat!['position']], [[2.5, 0.5], [2.5, 0.5]]);
  assert.ok(onRat!['height'] > onTile!['height'], 'over the head');
});

test('another place takes all effects along', () => {
  const { world, scene, show, cast } = enchanted();
  scene.enchant('all');
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1), me]) } }));
  assert.equal(cast(100, { level: 0, x: 0, y: 0 }).length, 1);
  show({ ...state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1), me]) } }), generation: 2 }, 200, true);
  assert.equal(world.effects.size, 0);
});

test('effects on whoever walks go with the view, and others stay at their exact place', () => {
  const { world, scene, show, cast } = enchanted();
  scene.enchant('all');
  world.whole = true;
  const at = (x: number) => state(x, 2, { 0: Object.fromEntries([2, 3, 4].map((each) => [`${each},2`, tile([object(FLOOR, 1, { height: 5 }), ...(each === x ? [me] : [])], { height: 5 })])) });
  let beside = 0;
  for (let now = 0; now <= 600; now += 10) {
    if (now % 300 === 0) show(at(2 + now / 300), now);
    const flight = 2 + now / 703;
    const [onMe, flies] = cast(now, { who: 'self' }, { level: 0, x: flight, y: 2 });
    const [u, v] = scene.frame(now);
    const [x, y] = onMe!['position'];
    // Both are as high above the ground, so the player is in the middle of the view but for the height.
    assert.ok(Math.abs((x - y) - (u - v)) < 1e-6, `${now} ms: ${x - y}, not ${u - v}`);
    assert.deepEqual(flies!['position'], [flight + 0.5, 2.5]);
    beside = Math.max(beside, Math.abs(y - 2.5));
  }
  assert.ok(beside > 0.001, 'the view was never beside its place');
});

test('only what lies on the layers of spells loses its picture, and a trap or a thing keeps it', () => {
  const { scene, show, drawn, cast } = enchanted();
  scene.enchant('all');
  for (const kind of [ITEM, WALL, EFFECT]) {
    show({ ...state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1), me]), '1,0': tile([object(FLOOR, 1), object(kind, 30, kind === EFFECT ? { height: 5000 } : {})]) } }), generation: kind + 2 }, 0, true);
    assert.equal(drawn(30).length, kind === EFFECT ? 0 : 1, `layer ${kind}`);
  }
  assert.equal(cast(100, { level: 0, x: 1, y: 0, height: 5000 })[0]!['height'], 4096, 'as high as the renderer takes');
});

test('a new picture of an item stands on its foot, in the size for the zoom and with an outline as wide as others', () => {
  const file = (id: number, detail: number, foot: readonly [number, number]) => ({ texture: { id } as never, frame: { x: 0, y: 0, width: 20 * detail, height: 25 * detail }, fine: { detail, foot } });
  const sprite: Sprite = { ...file(90, 2, [18, 40]), half: file(91, 1, [9, 20]) };
  const old = { texture: { id: 1 } as never, frame: { x: 0, y: 0, width: 48, height: 23 } };
  const line: Outline = { sprite: { texture: { id: 92 } as never, frame: { x: 0, y: 0, width: 24, height: 29 } }, points: [] };
  const art: Sprites = { get: (face) => (face === 5 ? sprite : old), loading: () => false, outline: () => line, pieces: () => undefined, name: () => 'x' };
  const world = new FakeWorld();
  const materials = { ...MATERIALS, fine: false } as { fine: boolean };
  const scene = new Scene(world as unknown as World, art, [], new Cover(), mason(materials as never));
  scene.apply({ state: state(0, 0, { 0: { '3,4': tile([object(FLOOR, 1), object(ITEM, 5)]), '4,4': tile([object(FLOOR, 1), object(ITEM, 5, { zoom: [200, 200] })]) } }), reset: true, changed: new Map(), hits: [] }, new Set(), 0);
  const looks = (x: number) => [...world.objects.values()].filter(({ texture, tile: at }) => texture.id >= 90 && at[0] === x).map(({ texture, pivot, scale }) => [texture.id, pivot, scale]);
  // The foot is on the middle of the tile, half a tile above its front corner.
  assert.deepEqual([looks(3), looks(4)], [[[91, [9, 32], [1, 1]]], [[91, [9, 26], [2, 2]]]]);
  materials.fine = true;
  scene.refresh(20);
  world.submit();
  assert.deepEqual([looks(3), looks(4)], [[[90, [18, 64], [0.5, 0.5]]], [[90, [18, 52], [1, 1]]]], 'at once, with everything loaded');
  for (const { id } of [...scene.lying()]) scene.reveal(id, { outline: scene.outline(id) });
  assert.deepEqual([looks(3)[1], looks(4)[1]], [[92, [11, 34], [1, 1]], [92, [11, 28], [2, 2]]]);
  materials.fine = false;
  scene.refresh(40);
  world.submit();
  assert.deepEqual([looks(3), looks(4)], [[[91, [9, 32], [1, 1]]], [[91, [9, 26], [2, 2]]]], 'and without the old outlines');
});

test('a new picture of an item shrinks to where the map expects it, and an animated one follows the zoom with its outline', () => {
  const file = (id: number, detail: number) => ({ texture: { id } as never, frame: { x: 0, y: 0, width: 20 * detail, height: 20 * detail }, fine: { detail, foot: [10 * detail, 10 * detail] as const } });
  const sprite: Sprite = { ...file(90, 2), half: file(91, 1) };
  const old = { texture: { id: 1 } as never, frame: { x: 0, y: 0, width: 48, height: 23 } };
  const line: Outline = { sprite: { texture: { id: 92 } as never, frame: { x: 0, y: 0, width: 24, height: 24 } }, points: [] };
  const art: Sprites = { get: (face) => (face === 5 ? sprite : old), loading: () => false, outline: () => line, pieces: () => undefined, name: () => 'x' };
  const world = new FakeWorld();
  const materials = { ...MATERIALS, fine: false } as { fine: boolean };
  const lamp: AnimationEntry = { name: 'lamp', facings: 1, faces: [5, 5] };
  const scene = new Scene(world as unknown as World, art, [lamp, lamp], new Cover(), mason(materials as never));
  const lit = object(ITEM, 1, { animated: { speed: 1, direction: 0, flags: 0, state: 0 } });
  scene.apply({ state: state(0, 0, { 0: { '3,4': tile([object(FLOOR, 1), lit]), '4,4': tile([object(FLOOR, 1), object(ITEM, 5, { zoom: [50, 50] })]) } }), reset: true, changed: new Map(), hits: [] }, new Set(), 0);
  const looks = (x: number) => [...world.objects.values()].filter(({ texture, tile: at }) => texture?.id >= 90 && at[0] === x).map(({ texture, pivot, scale }) => [texture.id, pivot, scale]);
  // At half the size its middle is a quarter of a tile to the left and an eighth further down, as with an old picture.
  assert.deepEqual([looks(3), looks(4)], [[[91, [10, 22], [1, 1]]], [[91, [34, 22], [0.5, 0.5]]]]);
  materials.fine = true;
  scene.refresh(20);
  world.submit();
  assert.deepEqual([looks(3), looks(4)], [[[90, [20, 44], [0.5, 0.5]]], [[90, [68, 44], [0.25, 0.25]]]]);
  for (const { id } of [...scene.lying()]) scene.reveal(id, { outline: line });
  assert.deepEqual([looks(3)[1], looks(4)[1]], [[92, [12, 24], [1, 1]], [92, [36, 24], [0.5, 0.5]]]);
});

/** A scene with effects: a fire at tile 3,0 and whatever weather. */
function outside(tiles: Tiles, roof: Structure) {
  const it = start();
  const fire: Lasting = { key: 'fire', look: 'ground-fire', at: { level: 0, x: 3, y: 0 } };
  const magic: Magic = { told() {}, lasting: () => [fire], happened: () => [] };
  const make = (file: unknown) => ({ file, lengthMillis: 100, longestLifeMillis: 100 }) as never;
  it.scene.stage = new Stage(it.world as unknown as World, make, magic);
  it.scene.weather = new Weather(it.world as unknown as World, make);
  it.scene.enchant('all');
  const at = state(0, 0, { 0: tiles });
  it.cover.apply(roof, at);
  it.show(at);
  const frame = (clock: number, weather = '') => { it.scene.cast(clock, clock); it.scene.blow(weather, clock); };
  const lights = () => [...it.world.set['setLight']?.entries() ?? []].filter(([id, light]) => (id as number) >= 1 << 20 && light).length;
  const snow = () => [...it.world.effects.entries()].filter(([id]) => id >= 1 << 20).length;
  return { ...it, frame, lights, snow };
}
const meadow = (more: Tiles = {}): Tiles => ({ ...Object.fromEntries(Array.from({ length: 49 }, (_, i) => [`${(i % 7) - 3},${Math.floor(i / 7) - 3}`, tile([object(FLOOR, 1)])])), ...more });

test('a spell gives light where the player sees the ground, and in the fog it does not tell of itself', () => {
  const seen = outside(meadow(), over(0));
  seen.frame(0);
  assert.equal(seen.lights(), 1);
  for (const there of [tile([object(FLOOR, 1)], { fog: true }), tile([])]) {
    const dark = outside(meadow({ '3,0': there }), over(0));
    dark.frame(0);
    assert.equal(dark.lights(), 0);
  }
  for (const amount of ['few', 'still'] as const) {
    const less = outside(meadow(), over(0));
    less.scene.enchant(amount);
    less.frame(0, 'snow_light');
    assert.deepEqual([less.lights(), less.snow()], [0, 0], amount);
  }
});

test('snow falls under the open sky, fog lies where the server says, and both go with the setting', () => {
  const open = outside(meadow(), over(0));
  open.frame(0, 'snow_light');
  assert.ok(open.snow() > 0);
  open.scene.enchant('few');
  open.frame(20, 'snow_light');
  assert.ok([...open.world.effects.values()].filter(({ rank }) => rank === 6).every(({ end }) => end === 20), 'it stops softly');
  const past = outside(Object.fromEntries(Object.keys(meadow()).map((key) => [key, tile([object(FLOOR, 1)], { fog: true })])), over(0));
  past.frame(0, 'snow_light');
  assert.equal(past.snow(), open.snow(), 'what is only remembered shows as well, such as the land outside from within a house');
  const hall = outside(meadow(), over(255));
  hall.frame(0, 'snow_light');
  assert.equal(hall.snow(), 0);
  hall.frame(20, 'fog');
  assert.ok(hall.snow() > 0);
});

test('floors with new ground are drawn as that, and nothing where nobody can go', () => {
  const { world, scene, show, drawn } = start(new Set(), { 1: 'lawn.1', 2: 'water.1', 3: 'blocked.111', 4: 'grassd_m1.101' });
  const file = (number: number) => `${String(number).padStart(16, '0')}.png`;
  const land = new Land({ schema: LAND, soils: { grass: { files: [file(1), file(2)], color: [1, 2, 3] } }, sheet: [file(3), file(4)], floors: { 'lawn.1': { kind: 'grass' } }, crops: {}, things: {} });
  scene.ground(new Soils(land, { file: () => new Promise(() => {}), decode: () => new Promise(() => {}), upload: (id) => ({ id }) as never, set: () => {}, remove: () => {} }));
  show(state(0, 0, { 0: { '0,0': tile([object(FLOOR, 1)]), '1,0': tile([object(FLOOR, 2), object(1, 4)]), '0,1': tile([object(FLOOR, 3)]) } }));
  scene.frame(0);
  const at = (x: number, y: number) => [...world.objects.values()].filter((each) => each['tile'][0] === x && each['tile'][1] === y);
  assert.deepEqual(at(0, 0).map((each) => [each['anchor'], typeof each['picture'], each['texture'], each['pivot']]), [['ground', 'number', undefined, undefined]]);
  assert.equal(drawn(2).length, 1, 'the source has no picture of it that fills the tile');
  assert.equal(drawn(4).length, 0);
  assert.deepEqual(at(1, 0).map((each) => each['rank']).sort(), [0, 0, 1], 'an old floor on new ground, and an edge over both');
  assert.deepEqual(at(0, 1), []);
  const old = start(new Set(), { 3: 'blocked.111' });
  old.show(state(0, 0, { 0: { '0,1': tile([object(FLOOR, 3)]) } }));
  assert.equal(old.drawn(3).length, 1, 'without the list all floors stay');
  world.clear();
});

test('water of a level that went while it was hidden is forgotten, and what comes back smaller can be drawn', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { world, scene, show } = start(new Set(), { 1: 'lawn.1', 2: 'water_lt.101', 3: 'slab.1' });
  scene.screen = [960, 540];
  const file = (number: number) => `${String(number).padStart(16, '0')}.png`;
  // By its number each is of the large size or the small one.
  const sizes = (number: number) => ({ files: [file(number), file(number + 1)], color: [1, 2, 3] });
  const land = new Land({
    schema: LAND, soils: { grass: sizes(1) }, sheet: [file(3), file(4)], floors: { 'lawn.1': { kind: 'grass' } }, crops: {}, things: {},
    water: { kinds: Object.fromEntries(WATERS.map((kind) => [kind, [5, 5, 5].map(sizes)])), waves: file(7), rings: file(9) },
  });
  const source = {
    file: async (name: string) => name as never, upload: (id: number) => ({ id }) as never, set: () => {}, unset: () => {}, remove: () => {},
    decode: async (name: unknown) => { const detail = Number((name as string).slice(0, 16)) % 2 + 1; return { width: 384 * detail, height: 192 * detail, rgba: new Uint8ClampedArray(384 * 192 * 4 * detail * detail) }; },
  };
  const soils = new Soils(land, source);
  const waters = new Waters(land.water!, { ...source, soil: (name, detail) => soils.pixels(name, detail) }, () => { throw new Error('none'); });
  scene.ground(soils, waters);
  const draw = async () => {
    for (let at = 0; at < 60; at += 1) {
      scene.frame(at * 20);
      world.submit();
      scene.drawn();
      await new Promise((done) => setTimeout(done));
    }
  };
  const area = (wide: number, floor: (y: number) => number): Tiles => Object.fromEntries(Array.from({ length: (2 * wide + 1) * 11 }, (_, at) => [at % (2 * wide + 1) - wide, Math.floor(at / (2 * wide + 1)) - 5] as const).map(([x, y]) => [`${x},${y}`, tile([object(FLOOR, floor(y))], { occluder: { bits: 2, sides: 0, down: 0 } })]));
  const river = (wide: number) => area(wide, (y) => (y > 0 && y < 4 ? 2 : 1));
  const shores = () => [...world.objects.values()].filter((each) => each['level'] === 0 && each['subLayer'] === 1).length;
  show(state(0, 0, { 0: river(9) }));
  await draw();
  assert.ok(shores() >= 19 * 2);
  const cellar = area(5, () => 3);
  show(state(0, 0, { [-1]: cellar, 0: river(9) }, -1));
  await draw();
  assert.equal(shores(), 0, 'it is hidden');
  show(state(0, 0, { [-1]: cellar }, -1));
  await draw();
  show(state(0, 0, { 0: river(5) }));
  await draw();
  assert.ok(shores() >= 11 * 2 && shores() < 19 * 2, `${shores()}`);
});
