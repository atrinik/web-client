import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { World } from '@seraphinastudios/tilewright-render';
import type { AnimationEntry } from '../src/assets/animations.ts';
import type { Pixels } from '../src/assets/art.ts';
import { Materials } from '../src/assets/materials.ts';
import { Buildings } from '../src/world/buildings.ts';
import { Cover } from '../src/world/cover.ts';
import { tileKey, type MapObject, type MapState, type Tile } from '../src/world/map.ts';
import { Scene, type Sprites } from '../src/world/scene.ts';
import { Mason } from '../src/world/walls.ts';
import { FakeWorld } from './fake-world.ts';
import { KINDS, mason, PICTURES } from './kinds-table.ts';

const FACES = ['', 'wall_stone4.d.111', 'wall_stone4.d.131', 'wall_stone4.d.141', 'wall_stone4.d.181', 'wall_stone4_w.111', 'wall_marble1.d.111-01', 'fwall_stone.d.101', 'fwall_stone2.d.101', 'wall_round.104', 'door_wood1.111', 'roof_brick.111', 'roof_brick.181', 'roof_thatch.111'];
const WALL = 4;
const thing = (face: string, more: Partial<MapObject> = {}): MapObject => ({ layer: WALL, face: FACES.indexOf(face), flags: 0, double: true, ...more });
const roof = (face: string): MapObject => ({ layer: WALL, face: FACES.indexOf(face), flags: 0, roof: true });
const tileOf = (...objects: MapObject[]): Tile => ({ height: 0, fog: false, light: [0], local: [0], occluder: { bits: 0, sides: 0, down: 0 }, objects: new Map(objects.map((each) => [each.layer, each])) });
type Levels = ReadonlyMap<number, ReadonlyMap<number, Tile>>;
const stateOf = (levels: Levels): MapState => ({
  generation: 1, info: { name: '', music: '', weather: '', region: '', regionId: '', path: '' }, width: 17, height: 17,
  player: { x: 4, y: 4, level: 0, subLayer: 0 }, position: [4, 4], levels: new Map([...levels].map(([level, tiles]) => [level, new Map(tiles)])),
});
function start(walls: Mason = mason()) {
  const world = new FakeWorld();
  const art: Sprites = {
    get: (face) => ({ texture: { id: face } as never, frame: { x: 0, y: 0, width: 48, height: 60 } }), loading: () => false, outline: () => undefined, pieces: () => undefined, name: (face) => FACES[face] ?? '',
  };
  const scene = new Scene(world as unknown as World, art, [] as AnimationEntry[], new Cover({ whole: true, version: 1, stops: () => 0, height: () => 0 }), walls);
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
  for (let round = 0; round < 25; round += 1) {
    const all: [number, number, Tile][] = [];
    for (const level of [0, 1]) for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) {
      if (next() < 0.35) continue;
      const face = FACES[1 + Math.floor(next() * (FACES.length - 1))]!;
      all.push([level, tileKey(x, y), tileOf(face.startsWith('roof') ? roof(face) : thing(face, { double: next() < 0.8, ...(face.startsWith('door') && { door: true }) }))]);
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
    assert.ok(once.drawn().length >= all.length, 'both levels are drawn');
  }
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
