import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import type { World } from '@seraphinastudios/tilewright-render';
import type { AnimationEntry } from '../src/assets/animations.ts';
import type { Pixels } from '../src/assets/art.ts';
import { Materials } from '../src/assets/materials.ts';
import { NoRoom } from '../src/assets/store.ts';
import { Buildings } from '../src/world/buildings.ts';
import { Cover } from '../src/world/cover.ts';
import { tileKey, type MapObject, type MapState, type Tile } from '../src/world/map.ts';
import { Scene, type Sprites } from '../src/world/scene.ts';
import { Mason } from '../src/world/walls.ts';
import { FakeWorld } from './fake-world.ts';
import { asShape, KINDS, mason, MATERIALS, PICTURES } from './kinds-table.ts';

const FACES = ['', 'wall_stone4.d.111', 'wall_stone4.d.131', 'wall_stone4.d.141', 'wall_stone4.d.181', 'wall_stone4_w.111', 'wall_marble1.d.111-01', 'fwall_stone.d.101', 'fwall_stone2.d.101', 'wall_round.104', 'door_wood1.111', 'roof_brick.111', 'roof_brick.181', 'roof_thatch.111', 'floor.101', 'trans.101'];
const WALL = 4;
const thing = (face: string, more: Partial<MapObject> = {}): MapObject => ({ layer: WALL, face: FACES.indexOf(face), flags: 0, double: true, ...more });
const roof = (face: string): MapObject => ({ layer: WALL, face: FACES.indexOf(face), flags: 0, roof: true });
const tileOf = (...objects: MapObject[]): Tile => ({ height: 0, fog: false, light: [0], local: [0], occluder: { bits: 0, sides: 0, down: 0 }, objects: new Map(objects.map((each) => [each.layer, each])) });
type Levels = ReadonlyMap<number, ReadonlyMap<number, Tile>>;
const stateOf = (levels: Levels): MapState => ({
  generation: 1, info: { name: '', music: '', weather: '', region: '', regionId: '', path: '' }, width: 17, height: 17,
  player: { x: 4, y: 4, level: 0, subLayer: 0 }, position: [4, 4], levels: new Map([...levels].map(([level, tiles]) => [level, new Map(tiles)])),
});
/** Pictures of the numbers in `loading` are still on their way. The map lies `high` above its plain. */
function start(walls: Mason = mason(), faces: readonly string[] = FACES, loading: ReadonlySet<number> = new Set(), high = 0) {
  const world = new FakeWorld();
  const art: Sprites = {
    get: (face) => (loading.has(face) ? undefined : { texture: { id: face } as never, frame: { x: 0, y: 0, width: 48, height: 60 } }), loading: (face) => loading.has(face), outline: () => undefined, pieces: () => undefined, name: (face) => faces[face] ?? '',
  };
  const scene = new Scene(world as unknown as World, art, [] as AnimationEntry[], new Cover({ whole: true, version: 1, stops: () => 0, height: () => high }), walls);
  let now = 0;
  const show = (levels: Levels, changed: Levels, reset = false) => {
    scene.apply({ state: stateOf(levels), reset, changed: new Map([...changed].map(([level, tiles]) => [level, new Set(tiles.keys())])), hits: [] }, new Set(), (now += 10_000));
    scene.frame((now += 10_000));
  };
  /** All that is drawn, but for numbers, which go by the order. */
  const drawn = () => [...world.objects.values()].map(({ id: _, ...rest }) => JSON.stringify(rest)).sort();
  return { world, scene, show, drawn };
}
/** The same numbers each time. */
const random = (seed: number) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

test('tiles may come in any order, and what is there in the end looks the same', () => {
  const next = random(7);
  let rims = 0;
  for (let round = 0; round < 25; round += 1) {
    const all: [number, number, Tile][] = [];
    for (const level of [0, 1]) for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) {
      if (next() < 0.35) continue;
      const face = FACES[1 + Math.floor(next() * (FACES.length - 3))]!;
      all.push([level, tileKey(x, y), tileOf(face.startsWith('roof') ? roof(face) : thing(face, { double: next() < 0.8, ...(face.startsWith('door') && { door: true }) }))]);
      // Not over the player, who would see nothing of that level.
      if (level === 1 && !(x === 4 && y === 4) && next() < 0.7) all[all.length - 1]![2] = tileOf({ layer: 0, face: FACES.indexOf(next() < 0.8 ? 'floor.101' : 'trans.101'), flags: 0 }, ...(next() < 0.2 ? all[all.length - 1]![2].objects.values() : []));
    }
    const whole = new Map([0, 1].map((level) => [level, new Map(all.filter(([on]) => on === level).map(([, key, tile]) => [key, tile] as const))]));
    const walls = mason();
    const once = start(walls);
    once.show(whole, whole, true);
    const bit = start(walls);
    const now = new Map([[0, new Map<number, Tile>()], [1, new Map<number, Tile>()]]);
    bit.show(now, now, true);
    for (const left = [...all]; left.length > 0;) {
      const come = new Map([[0, new Map<number, Tile>()], [1, new Map<number, Tile>()]]);
      for (let at = 1 + Math.floor(next() * 9); at > 0 && left.length > 0; at -= 1) {
        const [level, key, tile] = left.splice(Math.floor(next() * left.length), 1)[0]!;
        now.get(level)!.set(key, tile);
        come.get(level)!.set(key, tile);
      }
      bit.show(now, come);
    }
    assert.deepEqual(bit.drawn(), once.drawn(), `round ${round}`);
    // Upper floors go and come alone, as when a door below is opened, and leave nothing behind.
    const some = new Map([[1, new Map([...whole.get(1)!].filter(() => next() < 0.5))]]);
    const less = new Map([[0, whole.get(0)!], [1, new Map([...whole.get(1)!].filter(([key]) => !some.get(1)!.has(key)))]]);
    bit.show(less, some);
    const fresh = start(walls);
    fresh.show(less, less, true);
    assert.deepEqual(bit.drawn(), fresh.drawn(), `round ${round}, less`);
    bit.show(whole, some);
    assert.deepEqual(bit.drawn(), once.drawn(), `round ${round}, again`);
    rims += once.drawn().filter((each) => each.includes('"rank":0') && each.includes('"faces"')).length;
    assert.ok(once.drawn().length >= all.length * 0.8, 'both levels are drawn');
  }
  assert.ok(rims > 50, 'walls have rims on the floors above');
});

/** A scene whose pictures arrive when the test says so. */
function late() {
  const asked = new Map<string, { done(pixels: Pixels): void; fail(error: Error): void }>();
  const materials = new Materials(PICTURES, (file) => new Promise((done, fail) => asked.set(file, { done, fail })), () => {});
  const it = start(new Mason((id) => ({ id }) as never, KINDS, materials));
  const file = (name: string, size = 0) => PICTURES[name]![size]!;
  const come = async (name: string, size = 0) => {
    const [width, height] = name === 'stone' ? [384, 200] : [192, 224];
    asked.get(file(name, size))!.done({ width: width / (size + 1), height: height / (size + 1), rgba: new Uint8ClampedArray((width * height * 4) / (size + 1) ** 2).fill(120) });
    await new Promise((done) => setTimeout(done));
    it.scene.refresh(1e6);
  };
  const fail = async (name: string, size = 0) => {
    asked.get(file(name, size))!.fail(new Error('gone'));
    await new Promise((done) => setTimeout(done));
    it.scene.refresh(1e6);
  };
  const shapes = () => [...it.world.objects.values()].filter(({ shapes, faces }) => shapes ?? faces).length;
  return { ...it, materials, asked, come, fail, shapes };
}
const HOUSE: Levels = new Map([
  [0, new Map([[tileKey(3, 3), tileOf(thing('wall_stone4.d.111'))], [tileKey(4, 3), tileOf(thing('fwall_stone.d.101'))]])],
  [1, new Map([[tileKey(3, 3), tileOf(roof('roof_brick.111'))]])],
]);

test('walls and roofs are the old pictures until the new ones have arrived', async () => {
  const it = late();
  it.show(HOUSE, HOUSE, true);
  assert.equal(it.shapes(), 0);
  assert.equal([...it.world.objects.values()].filter(({ texture }) => texture).length >= 3, true);
  assert.deepEqual([...it.asked.keys()].sort(), ['stone', 'coping', 'clay'].map((name) => PICTURES[name]![0]).sort(), 'all at once');
  await it.come('stone');
  assert.equal(it.shapes(), 0, 'a wall waits for its cap too');
  await it.come('coping');
  assert.equal(it.shapes(), 2);
  await it.come('clay');
  assert.equal(it.shapes(), 3);
  const { drawn } = it;
  const other = start(new Mason((id) => ({ id }) as never, KINDS, it.materials));
  other.show(HOUSE, HOUSE, true);
  const plain = (all: string[]) => all.map((each) => each.replaceAll(/"texture":\{"id":\d+\}/g, '')).sort();
  assert.deepEqual(plain(drawn()), plain(other.drawn()), 'nothing is left of the old ones');
});

test('a picture that fails leaves the old ones for good', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const it = late();
  it.show(HOUSE, HOUSE, true);
  await it.come('stone');
  await it.fail('coping');
  await it.fail('coping', 1);
  await it.come('clay');
  assert.equal(it.shapes(), 1, 'only the roof');
  assert.equal(it.materials.pending, 0);
});

test('another zoom puts the finer pictures on all walls and roofs', async () => {
  const it = late();
  it.materials.fine = false;
  it.show(HOUSE, HOUSE, true);
  for (const name of ['stone', 'coping', 'clay']) await it.come(name, 1);
  const textures = () => new Set([...it.world.objects.values()].flatMap(({ shapes, faces }) => JSON.stringify([shapes, faces]).match(/"id":\d+/g) ?? []));
  const coarse = textures();
  it.materials.fine = true;
  it.scene.refresh(1e6);
  assert.deepEqual(textures(), coarse, 'until those are there');
  for (const name of ['stone', 'coping', 'clay']) await it.come(name);
  const fine = textures();
  assert.ok([...coarse].filter((each) => fine.has(each)).length <= 2, 'only the soft shades are the same');
  assert.equal(it.shapes(), 3);
});

test('the blocks on top of a tower are blocks too, and count as its roof', () => {
  const it = start();
  const top = new Map([[1, new Map([[tileKey(3, 3), tileOf(roof('fwall_stone.d.101'))], [tileKey(4, 3), tileOf(roof('wall_round.104'))], [tileKey(5, 3), tileOf(roof('wall_stone4.d.111'))]])]]);
  it.show(top, top, true);
  const all = [...it.world.objects.values()].filter(({ tile: [, y] }) => y === 3);
  assert.deepEqual(all.map(({ tile: [x], faces, shapes, overhead }) => [x, (faces ?? shapes) !== undefined, overhead === true]).sort(), [[3, true, true], [4, true, false], [5, false, true]]);
});

test('tops show the light from where the sky is open', () => {
  const it = start();
  const open: Tile = tileOf();
  const covered: Tile = { ...open, occluder: { bits: 2, sides: 0, down: 15 } };
  const levels = new Map([
    // A wall with a room before it, and one with rooms on both sides.
    [0, new Map([[tileKey(3, 3), tileOf(thing('wall_stone4.d.111'))], [tileKey(9, 3), tileOf(thing('wall_stone4.d.111'))],
      ...[10, 11, 12].flatMap((y) => [3, 4, 5].map((x) => [tileKey(x, y), tileOf(thing('fwall_stone.d.101'))] as const))])],
    [1, new Map([[tileKey(3, 4), covered], [tileKey(9, 3), covered], [tileKey(9, 4), covered]])],
  ]);
  it.show(levels, levels, true);
  const light = (x: number, y: number) => {
    const all = [...it.world.objects.values()].filter(({ tile }) => tile[0] === x && tile[1] === y).flatMap(({ faces }) => faces ?? []);
    return [...new Set(all.filter(({ wallTop }) => wallTop).map(({ lightTile }) => lightTile!.join()))];
  };
  assert.deepEqual([light(3, 3), light(9, 3)], [['0,0'], ['0,1']]);
  assert.deepEqual([light(5, 12), light(4, 12), light(3, 10), light(4, 10), light(4, 11)], [['0,0'], ['0,0'], ['0,-1'], ['0,-1'], ['0,0']]);
});

test('light reaches all of the top of a tower', () => {
  const mine = mason();
  const buildings = new Buildings(new FakeWorld() as never, mine, { name: (face: number) => FACES[face] } as never);
  assert.deepEqual(buildings.pieces(tileOf(roof('fwall_stone.d.101'))), []);
  assert.equal(buildings.pieces(tileOf(thing('fwall_stone.d.101'))), undefined);
  assert.equal(buildings.pieces(tileOf(thing('wall_stone4.d.111')))?.length, 1);
});

const at = (level: number, tiles: Record<string, Tile>) => [level, new Map(Object.entries(tiles).map(([spot, tile]) => [tileKey(...spot.split(',').map(Number) as [number, number]), tile] as const))] as const;
const look = (faces: string[], tiles: Record<string, Tile>, upstairs: Record<string, Tile> = {}) => {
  const it = start(mason(), faces);
  const all = new Map([at(0, tiles), at(1, upstairs)]);
  it.show(all, all, true);
  return { ...it, on: (x: number, y: number, level = 0) => [...it.world.objects.values()].map(asShape).filter((each) => each['tile'][0] === x && each['tile'][1] === y && each['level'] === level) };
};
const SOUTH = 'wall_stone4.d.111';
const SETS = ['', 'wall_stone4.d.111', 'wall_stone4.d.131', 'door_wood1.111', 'door_wood1.112', 'wall_high.111', 'wall_high.131', 'fwall_stone.d.101', 'wall_high_c.131', 'wall_stone4.d.181', 'floor.101', 'trans.101', 'fence.111', 'roof_brick.111', 'wall_stone4.d.141'];
const one = (face: string, more: Partial<MapObject> = {}): MapObject => ({ layer: WALL, face: SETS.indexOf(face), flags: 0, ...more });
const south = () => tileOf(one(SOUTH, { double: true }));


test('stone is darker at its foot only where it stands on the ground', () => {
  const { on } = look(SETS, { '0,0': south(), '3,3': tileOf(one('fwall_stone.d.101', { double: true })) }, { '0,0': south(), '1,0': south(), '3,3': tileOf(one('fwall_stone.d.101', { double: true })) });
  const soft = (x: number, y: number, level: number) => on(x, y, level)[0]!['shapes'][0].soften > 0;
  assert.deepEqual([soft(0, 0, 0), soft(0, 0, 1), soft(1, 0, 1)], [true, false, true]);
  const shade = (level: number) => on(3, 3, level)[0]!['faces'].find((face: { shade?: number[] }) => face.shade)!.shade;
  assert.deepEqual([shade(0)[2] < 1, shade(1)], [true, [1, 1, 1, 1]]);
});

test('battlements rise at both ends of a side, unless something is on the wall', () => {
  const { on } = look(SETS, { '0,0': tileOf(one('wall_high.131')) });
  const [wall] = on(0, 0);
  assert.equal(wall!['shapes'][0].height, 63);
  const tops = wall!['faces'].filter((face: { wallTop?: true }) => face.wallTop).map(({ corners }: { corners: number[][] }) => [corners[0]![0], corners[1]![0], corners[0]![2]]);
  assert.deepEqual(tops, [[0, 0.3, 71], [0.3, 0.7, 63], [0.7, 1, 71]]);
});

test('a wall that is moved on its tile is drawn there, and goes on only into others that are', () => {
  const moved = () => tileOf(one('wall_stone4.d.111', { align: 18, height: 9 }));
  const { on } = look(SETS, { '0,0': moved(), '1,0': moved(), '2,0': tileOf(one('wall_stone4.d.111')) });
  assert.deepEqual(on(0, 0).map(({ offset, z }) => [offset, z]), [[[18, 0], 9]]);
  assert.deepEqual([0, 1].map((x) => on(x, 0)[0]!['shapes'][0].east), ['joined', 'open']);
});

test('a wall that rises through a road over its tile is drawn once more from there, and goes as one', () => {
  const at0 = { layer: 0, face: 1, flags: 0 }, road = { layer: 7, face: 1, flags: 0, height: 48 };
  const it = look(SETS, { '0,0': tileOf(at0, road, one('wall_high.131')), '3,3': tileOf(at0, one('wall_high.131')) });
  const walls = (x: number, y: number) => it.on(x, y).filter((each) => each['shapes']);
  assert.deepEqual(walls(0, 0).map(({ z, shapes }) => [z, shapes[0].height, shapes[0].base]), [[0, 63, 0], [48, 15, 48]]);
  assert.equal(walls(3, 3).length, 1);
  const none = new Map([at(0, {})]);
  it.show(none, new Map([at(0, { '0,0': tileOf() })]));
  assert.equal(walls(0, 0).length, 0);
});

test('walls and blocks that a map calls items are shapes as well, but nothing with a name', () => {
  const ITEM = 3;
  const { on } = look(SETS, {
    '0,0': tileOf(one(SOUTH, { layer: ITEM, double: true })), '2,0': tileOf(one('fwall_stone.d.101', { layer: ITEM })), '4,0': tileOf(one(SOUTH, { layer: ITEM, name: 'A model of a wall' })), '6,0': tileOf(one(SOUTH, { layer: 6 })),
  });
  assert.deepEqual([0, 2, 4, 6].map((x) => on(x, 0).some((each) => each['shapes'] || each['faces'])), [true, true, false, false]);
});

test('the upper end of a wall begins above its foot, and stands on a road there before the walls below that', () => {
  const at0 = { layer: 0, face: 1, flags: 0 }, road = { layer: 7, face: 1, flags: 0, height: 50 };
  const upper = (more: Partial<MapObject> = {}) => one('wall_high_c.131', more);
  const below = one(SOUTH, { layer: 11, height: -26 });
  const { on } = look(SETS, { '0,0': tileOf(upper()), '2,0': tileOf(at0, road, upper()), '4,0': tileOf(at0, road, below, upper({ layer: 25, height: 2 })), '6,0': tileOf(upper({ double: true })) });
  const walls = (x: number) => on(x, 0).filter((each) => each['shapes']).map(({ surface, z, shapes }) => [surface, z, shapes[0].height, shapes[0].base]);
  assert.deepEqual([0, 2, 4, 6].map(walls), [[[0, 48, 15, 48]], [[1, -2, 15, 48]], [[1, -26, 24, 24], [1, 0, 15, 50]], []], 'a doubled one stays a picture');
});

const floor = (face = 'floor.101', more: Partial<MapObject> = {}): MapObject => ({ layer: 0, face: SETS.indexOf(face), flags: 0, ...more });
/** The rims on a tile upstairs: how far each reaches, as `x0,y0,x1,y1`. */
const rims = (it: ReturnType<typeof look>, x: number, y: number) => it.on(x, y, 1).filter((each) => each['faces'] && each['rank'] === 0)
  .flatMap((each) => each['faces'].map(({ corners }: { corners: number[][] }) => [...corners[0]!.slice(0, 2), ...corners[2]!.slice(0, 2)].map((value) => Math.round(value * 100) / 100).join()));

test('the slab of a wall lies on a floor that ends with it', () => {
  const EAST = 'wall_stone4.d.131';
  const both = { '0,0': south(), '1,0': south(), '4,0': tileOf(one(EAST, { double: true })) };
  const it = look(SETS, both, { '0,0': tileOf(floor()), '1,0': tileOf(floor()), '4,0': tileOf(floor()) });
  assert.deepEqual([0, 1, 4].map((x) => rims(it, x, 0)), [['-0.04,0.71,1,1.04'], ['0,0.71,1.04,1.04'], ['0.71,-0.04,1.04,1.04']]);
  const [rim] = it.on(0, 0, 1).filter((each) => each['faces']);
  assert.deepEqual([rim!['pickable'], rim!['z'], rim!['faces'][0].lightTile, rim!['faces'][0].corners[0][2]], [false, 0, [0, 0], 0], 'flush with the floor, in its light, and nothing to click');
});

test('it does so only where the floor ends, at the height of the wall, and nothing goes on from there', () => {
  const none = (what: string, tiles: Record<string, Tile>, upstairs: Record<string, Tile>) => assert.deepEqual(rims(look(SETS, tiles, upstairs), 0, 0), [], what);
  const here = { '0,0': south() };
  assert.equal(rims(look(SETS, here, { '0,0': tileOf(floor()) }), 0, 0).length, 1);
  assert.equal(rims(look(SETS, here, { '0,0': tileOf(floor()), '0,1': tileOf(floor('trans.101')) }), 0, 0).length, 1, 'nobody sees the floor before it');
  none('the floor goes on', here, { '0,0': tileOf(floor()), '0,1': tileOf(floor()) });
  none('no floor', here, {});
  none('one that nobody sees', here, { '0,0': tileOf(floor('trans.101')) });
  none('a higher one', here, { '0,0': tileOf(floor('floor.101', { height: 5 })) });
  none('a low wall', { '0,0': tileOf(one(SOUTH)) }, { '0,0': tileOf(floor()) });
  none('a wall on it', here, { '0,0': tileOf(floor(), one(SOUTH)) });
  none('a fence on it', here, { '0,0': tileOf(floor(), one('fence.111')) });
  none('a roof', here, { '0,0': tileOf({ ...floor('roof_brick.111'), layer: WALL, roof: true }) });
});

test('each side of a wall has a rim where the floor ends there, and only there', () => {
  const on = (face: string, ...others: string[]) => rims(look(SETS, { '0,0': tileOf(one(face, { double: true })) }, Object.fromEntries(['0,0', ...others].map((spot) => [spot, tileOf(floor())]))), 0, 0);
  const [EAST, BOTH, POST] = ['wall_stone4.d.131', 'wall_stone4.d.141', 'wall_stone4.d.181'];
  const [front, side] = ['-0.04,0.71,1.04,1.04', '0.71,-0.04,1.04,1.04'];
  assert.deepEqual([on(SOUTH, '1,0'), on(SOUTH, '0,1')], [[front], []]);
  assert.deepEqual([on(EAST, '0,1'), on(EAST, '1,0')], [[side], []]);
  assert.deepEqual([on(BOTH).length, on(BOTH, '1,0'), on(BOTH, '0,1'), on(BOTH, '1,0', '0,1')], [2, [front], [side], []]);
  assert.deepEqual([on(POST, '1,0', '0,1').length, on(POST, '1,0', '0,1', '1,1').length], [1, 0], 'a post goes by the tile across the corner');
});

test('a rim follows its floor, also one whose picture is still on its way', () => {
  for (const loading of [[], [SETS.indexOf('floor.101')]]) {
    const it = start(mason(), SETS, new Set(loading));
    const house = (...upstairs: MapObject[]): Levels => new Map([at(0, { '0,0': south() }), at(1, { '0,0': tileOf(...upstairs) })]);
    const seen = (levels: Levels, reset = false) => {
      it.show(levels, reset ? levels : new Map([[1, levels.get(1)!]]), reset);
      return [...it.world.objects.values()].filter(({ level, faces }) => level === 1 && faces).length;
    };
    const roofed = new Map([[0, house().get(0)!], at(1, { '0,0': tileOf(floor()), '4,4': tileOf(floor()) })]);
    assert.deepEqual([seen(house(floor()), true), seen(house(floor('trans.101'))), seen(house(floor())), seen(house()), seen(house(floor())), seen(roofed)], [1, 0, 1, 0, 1, 0], 'at last the player is under that storey');
  }
});

test('a house on a hill has rims too', () => {
  const it = start(mason(), SETS, undefined, 50);
  const house: Levels = new Map([at(0, { '0,0': tileOf(floor('floor.101', { height: 50 }), one(SOUTH, { double: true })) }), at(1, { '0,0': tileOf(floor()) })]);
  it.show(house, house, true);
  assert.equal([...it.world.objects.values()].filter(({ level, rank, faces }) => level === 1 && rank === 0 && faces).length, 1);
});

test('a post fills the corner of two rims, and the wall over a door has one too', () => {
  const it = look(SETS, { '0,0': tileOf(one('wall_stone4.d.181', { double: true })) }, { '0,0': tileOf(floor()), '1,0': tileOf(floor()), '0,1': tileOf(floor()) });
  assert.deepEqual(rims(it, 0, 0), ['0.71,0.71,1.04,1.04']);
  it.show(new Map([...HALL].map(([level, tiles]) => [level, new Map(tiles)])), HALL, true);
  assert.deepEqual([0, 1, 2].map((x) => rims(it, x, 0)), [['-0.04,0.71,1,1.04'], ['0,0.71,1,1.04'], ['0,0.71,1.04,1.04']]);
  const shut = new Map([at(0, { '1,0': tileOf() })]);
  it.show(new Map([[0, new Map([...HALL.get(0)!, ...shut.get(0)!])], [1, HALL.get(1)!]]), shut);
  assert.equal(rims(it, 1, 0).length, 0, 'it goes with the door');
});
const HALL: Levels = new Map([
  at(0, { '0,0': south(), '1,0': tileOf(one('door_wood1.111', { door: true })), '2,0': south() }), at(1, { '0,0': tileOf(floor()), '1,0': tileOf(floor()), '2,0': tileOf(floor()) }),
]);

test('rims go with an upper storey that opens over the player, and take the finer pictures with the walls', async () => {
  const it = start(mason(), SETS);
  const up = HALL.get(1)!;
  const closed: Levels = new Map([[0, HALL.get(0)!], [1, new Map([...up, [tileKey(4, 4), tileOf(floor())]])]]);
  const over: Levels = new Map([[1, new Map([[tileKey(4, 4), tileOf()]])]]);
  const count = () => [...it.world.objects.values()].filter(({ level, rank, faces }) => level === 1 && rank === 0 && faces).length;
  it.show(HALL, HALL, true);
  const before = it.drawn();
  assert.equal(count(), 3);
  it.show(closed, over);
  assert.equal(count(), 0, 'the player is under it, so it is not drawn');
  it.show(HALL, over);
  assert.deepEqual(it.drawn(), before);

  const far = late();
  far.materials.fine = false;
  const house: Levels = new Map([at(0, { '3,3': tileOf(thing(SOUTH)) }), at(1, { '3,3': tileOf({ layer: 0, face: FACES.indexOf('floor.101'), flags: 0 }) })]);
  const slab = () => [...far.world.objects.values()].find(({ level, faces }) => level === 1 && faces)?.faces![0]!.texture;
  far.show(house, house, true);
  assert.equal(slab(), undefined, 'none before the wall is there');
  for (const name of ['stone', 'coping']) await far.come(name, 1);
  const coarse = slab();
  far.materials.fine = true;
  far.scene.refresh(1e6);
  for (const name of ['stone', 'coping']) await far.come(name);
  assert.ok(coarse && slab());
  assert.notDeepEqual(slab(), coarse);
});

const DOORS = [...SETS, 'door_lock1.111', 'fwall_stone2.d.101', 'wall_round.104'];
const piece = (face: string, more: Partial<MapObject> = {}): MapObject => ({ ...one(''), face: DOORS.indexOf(face), ...more });
const long = (more: Partial<MapObject> = {}) => piece(SOUTH, { double: true, ...more });
const door = (face = 'door_wood1.111', more: Partial<MapObject> = {}) => piece(face, { door: true, ...more });
const ground = (height = 0, sub = 0) => ({ layer: sub * 7, face: 1, flags: 0, ...(height && { height }) });

test('the wall behind a shut door stands on the floor of the door, and is found as the wall beside it', () => {
  for (const face of ['door_wood1.111', 'door_lock1.111']) {
    const beside = tileOf(ground(), ground(50, 1), long({ layer: 11 }));
    const it = look(DOORS, { '0,0': beside, '1,0': tileOf(ground(50), ground(50, 1), door(face)), '2,0': beside });
    const [behind, picture] = [it.on(1, 0).find((each) => each['shapes'])!, it.on(1, 0).find((each) => !each['shapes'] && each['faces'])!];
    assert.deepEqual([behind['surface'], behind['z'], picture['surface']], [0, 0, 0], face);
    assert.equal(behind['shapes'][0].height, 47.5, 'it is a whole wall');
    assert.deepEqual([it.scene.find(behind['id'])?.object.face, it.scene.find(picture['id'])?.object.door], [DOORS.indexOf(SOUTH), true]);
    const again = new Map([at(0, { '0,0': tileOf(...[...beside.objects.values()].map((each) => ({ ...each }))) })]);
    it.show(new Map([at(0, { '0,0': [...again.get(0)!.values()][0]!, '1,0': tileOf(ground(50), ground(50, 1), door(face)) })]), again);
    const now = it.on(1, 0).find((each) => each['shapes'])!;
    assert.equal(it.scene.find(now['id'])?.object.face, DOORS.indexOf(SOUTH), 'also when the server sent that anew');
  }
});

test('the light on top of walls and before blocks follows floors above, also those that are not drawn', () => {
  const covered = (...objects: MapObject[]): Tile => ({ ...tileOf(...objects), occluder: { bits: 2, sides: 0, down: 15 } });
  const below = { '0,0': tileOf(long()), '5,5': tileOf(piece('wall_round.104', { double: true })) };
  const up = at(1, { '0,1': covered(), '6,6': covered(piece('trans.101', { layer: 0 })) });
  const [all, bare] = [new Map([at(0, below), up]), new Map([at(0, below)])];
  const lights = (levels: Levels, steps: readonly Levels[] = [], changed: Levels = new Map()) => {
    const it = start(mason(), DOORS);
    [...steps, levels].forEach((now, step) => it.show(now, step === 0 ? now : changed, step === 0));
    const of = (x: number, y: number, wanted: (face: Record<string, unknown>) => unknown) => [...new Set([...it.world.objects.values()].filter(({ tile, level }) => level === 0 && tile[0] === x && tile[1] === y).flatMap(({ faces }) => faces.filter(wanted).map((face: { lightTile: number[] }) => face.lightTile.join())))];
    return [of(0, 0, ({ wallTop }) => wallTop), of(5, 5, ({ normals }) => normals)];
  };
  assert.deepEqual(lights(all), [['0,0'], ['0,0']], 'the light of their own open tiles');
  assert.deepEqual(lights(bare), [['0,1'], ['1,1']]);
  assert.deepEqual(lights(all, [bare]), lights(all), 'the level above comes');
  assert.deepEqual(lights(bare, [all]), lights(bare), 'and goes');
  const none = new Map([at(0, below), at(1, { '9,9': tileOf() })]);
  assert.deepEqual(lights(all, [none], new Map([up])), lights(all), 'only its floors come');
});

test('light stops at the sides of walls only where nothing else on the tile stops it', () => {
  const buildings = new Buildings(new FakeWorld() as never, mason(), { name: (face: number) => DOORS[face] } as never);
  const count = (...objects: MapObject[]) => buildings.pieces(tileOf(...objects))?.length;
  assert.equal(count(long()), 1);
  assert.equal(count(long(), piece('fwall_stone.d.101', { layer: 3, double: true })), undefined, 'a block that a map calls an item');
  assert.equal(count(long(), piece(SOUTH, { layer: 11, align: 18 })), undefined, 'a wall that is moved');
  assert.equal(count(long(), piece('wall_high_c.131', { layer: 11 })), undefined, 'the upper end of a wall');
  assert.equal(count(long(), piece('', { layer: 3 })), 1, 'things do not');
});

test('without its picture, a wall stops light as the server says again', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const it = late();
  const solid = { ...tileOf(thing('wall_stone4.d.111')), occluder: { bits: 1, sides: 0xffff, down: 0 } };
  const walls = new Map([at(0, { '4,4': solid })]);
  it.show(walls, walls, true);
  const body = () => { const { bodies, origin, width } = it.world.set['setWalls']!.get(0); return bodies[(4 - origin[1]) * width + 4 - origin[0]]; };
  assert.equal(body(), 0);
  await it.fail('stone');
  await it.fail('stone', 1);
  assert.equal(body(), 255);
});

test('a new place waits only for the pictures that it needs itself', async () => {
  const it = late();
  it.show(HOUSE, HOUSE, true);
  assert.equal(it.materials.pending, 3);
  const other = new Map([at(0, { '3,3': tileOf(thing('fwall_stone.d.101')) })]);
  it.show(other, other, true);
  assert.equal(it.materials.pending, 2, 'nothing there has tiles');
  await it.come('stone');
  await it.come('coping');
  assert.deepEqual([it.materials.pending, it.shapes()], [0, 1]);
  it.show(HOUSE, HOUSE, true);
  assert.deepEqual([it.materials.pending, it.asked.size], [1, 3], 'and it is not asked for twice');
});

test('another zoom changes the wall over a door too', async () => {
  const it = late();
  it.materials.fine = false;
  const levels = new Map([at(0, { '0,0': tileOf(thing('wall_stone4.d.111')), '1,0': tileOf({ ...thing('door_wood1.111', { door: true }), double: false }) })]);
  it.show(levels, levels, true);
  for (const name of ['stone', 'coping']) await it.come(name, 1);
  const textures = () => JSON.stringify([...it.world.objects.values()].map(asShape).filter(({ tile, shapes }) => tile[0] === 1 && shapes).map(({ shapes }) => shapes[0].material));
  const coarse = textures();
  assert.ok(coarse.length > 2);
  it.materials.fine = true;
  it.scene.refresh(1e6);
  for (const name of ['stone', 'coping']) await it.come(name);
  assert.notEqual(textures(), coarse);
});

test('the slab of a wall ends at a block, and is closed where nobody but its cut corner is beside it', () => {
  const end = (wall: string, spot: string, block: string) => {
    const [{ faces }] = look(FACES, { '0,0': tileOf(thing(wall)), [spot]: tileOf(thing(block)) }).on(0, 0) as [Record<string, any>];
    const axis = spot === '1,0' ? 0 : 1;
    const closed = faces.some(({ normal, corners }: any) => normal?.[axis] === 1 && corners.every((each: number[]) => each[axis] === 1.04) && corners[0][2] === 50);
    return [Math.max(...faces.filter(({ wallTop }: any) => wallTop).flatMap(({ corners }: any) => corners.map((each: number[]) => each[axis]))), closed];
  };
  assert.deepEqual(['fwall_stone.d.101', 'wall_round.104', 'fwall_stone2.d.101'].map((block) => end('wall_stone4.d.111', '1,0', block)), [[1, false], [1, false], [1.04, true]]);
  assert.deepEqual(['fwall_stone.d.101', 'wall_round.104', 'wall_round.102'].map((block) => end('wall_stone4.d.131', '0,1', block)), [[1, false], [1, false], [1.04, true]]);
});

test('both parts of a wall that rises through a road are found', () => {
  const it = look(SETS, { '0,0': tileOf(ground(), ground(48, 1), one('wall_high.131')) });
  const walls = it.on(0, 0).filter((each) => each['shapes']);
  assert.deepEqual(walls.map(({ id }) => it.scene.find(id)?.object.face), [SETS.indexOf('wall_high.131'), SETS.indexOf('wall_high.131')]);
});

test('a wall goes on under a door of the next storey, and has a bare top over a door under a roof', () => {
  const caps = (upstairs: Record<string, Tile>, x = 0) => look(DOORS, { '0,0': tileOf(long()), '1,0': tileOf(door()) }, upstairs).on(x, 0).find((each) => each['shapes'])!['faces'];
  assert.equal(caps({ '0,0': tileOf(door()) }).length, 0, 'no cap is below a door');
  assert.ok(caps({}).length > 1);
  const roofed = caps({ '1,0': tileOf(piece('roof_brick.111', { roof: true })) }, 1);
  assert.deepEqual(roofed.filter(({ wallTop }: { wallTop?: true }) => wallTop).map(({ corners, lightTile }: { corners: number[][]; lightTile: number[] }) => [corners[0]![2], lightTile]), [[50, [0, -1]]]);
});

test('the caps of walls that meet at a corner end there', () => {
  const EAST = 'wall_stone4.d.131';
  const reach = (tiles: Record<string, Tile>, x: number, y: number) => {
    const all = look(DOORS, tiles).on(x, y).find((each) => each['shapes'])!['faces'].filter(({ wallTop }: { wallTop?: true }) => wallTop).flatMap(({ corners }: { corners: number[][] }) => corners);
    return [0, 1].map((axis) => [Math.min(...all.map((each: number[]) => each[axis]!)), Math.max(...all.map((each: number[]) => each[axis]!))]);
  };
  const east = () => tileOf(piece(EAST, { double: true }));
  const [out, back] = [0.04, 1 - 0.25 - 0.04];
  assert.deepEqual(reach({ '1,1': tileOf(long()) }, 1, 1), [[-out, 1 + out], [back, 1 + out]], 'alone');
  assert.deepEqual(reach({ '1,1': tileOf(long()), '0,2': east() }, 1, 1), [[0, 1 + out], [back, 1 + out]], 'round a corner behind its start');
  assert.deepEqual(reach({ '1,1': east(), '2,0': tileOf(long()) }, 1, 1), [[back, 1 + out], [0, 1 + out]], 'round one behind its far end');
  assert.deepEqual(reach({ '1,1': tileOf(long()), '1,2': east() }, 1, 1), [[-out, 1 + out], [back, 1 + out]], 'it turns at its end');
  assert.deepEqual(reach({ '1,1': tileOf(long()), '2,1': tileOf(long()) }, 1, 1), [[-out, 1], [back, 1 + out]], 'straight on');
});

test('a block hides the sides of the one behind it', () => {
  const full = (more: Partial<MapObject> = {}) => tileOf(piece('fwall_stone.d.101', { double: true, ...more }));
  const sides = (tiles: Record<string, Tile>) => look(DOORS, { '0,0': full(), ...tiles }).on(0, 0)[0]!['faces'].filter(({ wallTop }: { wallTop?: true }) => !wallTop).map(({ lightTile }: { lightTile: number[] }) => lightTile.join());
  assert.deepEqual([sides({}), sides({ '0,1': full() }), sides({ '1,0': full() }), sides({ '1,0': full({ height: 5 }) })], [['0,1', '1,0'], ['1,0'], ['0,1'], ['0,1', '1,0']]);
});

test('a block at the top of a tower is stone, also a doubled one, and a doubled roof stays a picture', () => {
  const top = (more: Partial<MapObject> = {}, face = 'fwall_stone.d.101') => look(DOORS, {}, { '0,0': tileOf(piece(face, { roof: true, ...more })) }).on(0, 0, 1);
  const high = (more: Partial<MapObject> = {}) => top(more).map((each) => each['faces'] && Math.max(...each['faces'].flatMap(({ corners }: { corners: number[][] }) => corners.map(([, , up]) => up))));
  assert.deepEqual([high(), high({ double: true })], [[24], [50]]);
  assert.equal(top({ double: true })[0]!['overhead'], true, 'it goes with the roof');
  assert.deepEqual(top({ double: true }, 'roof_brick.111').map(({ faces }) => faces), [undefined, undefined]);
  assert.deepEqual(high({ double: true, alpha: 100 }), [undefined, undefined], 'whatever else it is still shows');
});

test('walls, windows, roofs and rock are grey without room, and look as ever once there is some', () => {
  const faces = [...FACES, 'wall_cave1.111'];
  const place: Levels = new Map([[0, new Map([
    ...['wall_stone4.d.111', 'wall_stone4_w.111', 'fwall_stone.d.101'].map((face, at) => [tileKey(at, 3), tileOf(thing(face))] as const),
    [tileKey(1, 6), tileOf(roof('roof_brick.111'))], [tileKey(6, 1), tileOf({ layer: WALL, face: FACES.length, flags: 0 })],
  ])]]);
  let [isFull, tried] = [true, 0];
  const materials = Object.create(MATERIALS, { version: { value: 0, writable: true } });
  const upload = (_: number, { width, height, rgba }: Pixels) => {
    tried += 1;
    if (isFull) throw new NoRoom('full');
    return { width, height, digest: createHash('sha256').update(rgba).digest('hex') } as never;
  };
  const it = start(new Mason(upload, KINDS, materials, 'grey' as never), faces);
  it.show(place, place, true);
  const textures = () => new Set(it.drawn().flatMap((each) => [...each.matchAll(/"texture":("grey"|\{)/g)].map(([, what]) => what)));
  assert.deepEqual([...textures()], ['"grey"']);
  assert.equal(it.drawn().length, 5);
  const before = tried;
  it.show(place, place, true);
  assert.equal(tried, before, 'none is tried twice before the next version');
  isFull = false;
  materials.version = 1;
  it.scene.refresh(1e6);
  assert.deepEqual([...textures()], ['{']);
  const other = start(new Mason(upload, KINDS, materials), faces);
  other.show(place, place, true);
  assert.ok(it.drawn().join() === other.drawn().join());
});
