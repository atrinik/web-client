import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Act_Kind, Condition, decodeServer, FigurePart_Magic, Hit_Result, type Fight, encodeServer, Slot, Thing_Body, Thing_Kind, Tile_Door, type Arrived, type Pieces as List, type Positions, type Sight, WeatherLine_Kind, type Calendar, type Lightning, type Weather } from '@atrinik/play-protocol';
import { floorOf } from '../../src/world/ground.ts';
import { canReach, Finds } from '../../src/atrinik/found.ts';
import { Pack } from '../../src/atrinik/pack.ts';
import type { Piece } from '@seraphinastudios/tilewright-pack/piece';
import { Atlas, showsFrom } from '../../src/atrinik/atlas.ts';
import { World, type Stock } from '../../src/atrinik/world.ts';
import { LayerKind, tileKey, tileX, tileY, type MapObject, type MapState, type Tile } from '../../src/world/map.ts';
import type { World as Tilewright } from '@seraphinastudios/tilewright-render';
import { Cover } from '../../src/world/cover.ts';
import { Scene } from '../../src/world/scene.ts';
import { OWN_SIGN } from '../../src/world/signs.ts';
import { Mason } from '../../src/world/walls.ts';
import { FILES, RATS, ADULTS } from '../fake-figures.ts';
import { FakeWorld, type Any } from '../fake-world.ts';
import { GRASS, pack, piece, ROOF, ROOFS, SIZE, STREET, WALL, type Spot } from './town.ts';

const settled = () => true;
function atlasOf(pieces: Readonly<Record<string, Piece>>, chunks: readonly (readonly [level: number, x: number, y: number, ...names: string[]])[]): Atlas {
  const atlas = new Atlas(SIZE);
  atlas.pack = pack();
  for (const [level, x, y, ...names] of chunks) atlas.list({ level, x, y, names });
  atlas.take((name) => pieces[name], settled);
  return atlas;
}
const one = (spot: Spot) => atlasOf({ a: piece((x, y) => (x === 1 && y === 2 ? spot : undefined)) }, [[0, 0, 0, 'a']]).cell(0, 1, 2)!;

test('a tile of a piece becomes the shared description', () => {
  const cell = one({
    height: 4, ground: GRASS, zone: 2,
    things: [{ ...WALL, z: 3, fields: { image: 'wall', scale: 0.8, offset_x: 5, rotation_degrees: 20, 'light.strength': 5, 'light.color': 'ffd080' } }, { layer: 'sys', tag: 'light', fields: { 'light.strength': 2 } }],
  });
  const [floor, wall] = cell.shown.map(({ object }) => object);
  assert.deepEqual([cell.height, cell.light, cell.sky, cell.opaque, cell.covers], [4, 64, false, true, true]);
  assert.equal(floor!.layer, LayerKind.FLOOR);
  assert.deepEqual([wall!.layer, wall!.height, wall!.align, wall!.rotate, wall!.zoom], [LayerKind.WALL, 3, 5, 20, [80, 80]]);
  assert.deepEqual(wall!.emitter, { radius: 5, flicker: false, color: [255, 208, 128] });
  assert.deepEqual(cell.lights, [{ radius: 2, flicker: false, color: [255, 255, 255] }], 'a light without a picture belongs to the tile');
  assert.equal(cell.shown.length, 2);
});

test('things count from the floor of their own sub-layer, or from 0 without one', () => {
  // A road at 48 over water, with a parapet and a pillar that begin at the water, and a lamp on the road.
  const cell = one({
    height: 48, ground: { ...GRASS, subLayer: 1 },
    things: [{ ...WALL, z: -48 }, { ...WALL, subLayer: 2, z: -48 }, { layer: 'item', subLayer: 1, z: 2, fields: { image: 'table' } }, { layer: 'item', subLayer: 3, z: 0, fields: { image: 'table' } }, { layer: 'floor', z: -48, fields: { image: 'grass' } }],
  });
  const stands = Object.fromEntries(cell.shown.map(({ object }) => [object.layer, object.height ?? 0]));
  assert.deepEqual(stands, { [LayerKind.FLOOR + 7]: 48, [LayerKind.FLOOR]: 0, [LayerKind.WALL]: 0, [LayerKind.WALL + 14]: 0, [LayerKind.ITEM + 7]: 2, [LayerKind.ITEM + 21]: 48 });
});

test('a thing may be larger along one side, or mirrored', () => {
  const zoom = (fields: Record<string, number>) => one({ things: [{ layer: 'item', fields: { image: 'table', ...fields } }] }).shown[0]!.object.zoom;
  assert.deepEqual([zoom({}), zoom({ scale: 1 }), zoom({ scale: 0.8 }), zoom({ scale_x: -1 }), zoom({ scale: 0.5, scale_y: 2 }), zoom({ scale: -1 })], [undefined, undefined, [80, 80], [-100, 100], [50, 200], [-100, -100]]);
});

test('a thing of a piece stands where the same one of a Classic server does', () => {
  const [ours] = one({ things: [{ layer: 'wall', fields: { image: 'wall', offset_x: 5, 'part.shape': 1 } }] }).shown;
  const drawn = (object: MapObject) => {
    const world = new FakeWorld();
    const art = { get: () => ({ texture: { id: 1 } as never, frame: { x: 0, y: 0, width: 80, height: 50 } }), loading: () => false, outline: () => undefined, pieces: () => undefined, name: () => 'x' };
    const scene = new Scene(world as unknown as Tilewright, art, [], new Cover(), new Mason((id) => ({ id }) as never));
    const tile: Tile = { height: 0, fog: false, light: [0, 0, 0, 0, 0, 0, 0], local: [0], occluder: { bits: 0, sides: 0, down: 0 }, objects: new Map([[object.layer, object]]) };
    const state: MapState = {
      generation: 1, info: { name: '', music: '', weather: '', region: '', regionId: '', path: '' }, width: 17, height: 17,
      player: { x: 0, y: 0, level: 0, subLayer: 0 }, position: [0, 0], levels: new Map([[0, new Map([[tileKey(1, 1), tile]])]]),
    };
    scene.apply({ state, reset: true, changed: new Map(), hits: [] }, new Set(), 0);
    const [{ tile: at, footprint, pivot, offset, rotation }] = [...world.objects.values()] as [Any];
    return { at, footprint, pivot, offset, ...(rotation && { rotation }) };
  };
  // Classic names each part, of which the last one has the picture.
  const theirs: MapObject = { layer: LayerKind.WALL, face: ours!.object.face, flags: 0, align: 5, part: 0x10 };
  assert.deepEqual(drawn(ours!.object), { at: [1, 1], footprint: [1, 2], pivot: [24 + 4, 50], offset: [5, 0] });
  assert.deepEqual(drawn(ours!.object), drawn(theirs));
  // Both count degrees anticlockwise, and Tilewright clockwise.
  const [turned] = one({ things: [{ layer: 'wall', fields: { image: 'wall', rotation_degrees: 20 } }] }).shown;
  assert.equal(drawn(turned!.object).rotation, -20);
});

test('several things of a kind get layers above each other', () => {
  const item = { layer: 'item', fields: { image: 'table' } };
  assert.deepEqual(one({ things: [item, item, item] }).shown.map(({ object }) => object.layer), [2, 9, 16]);
});

test('a direction chooses the picture of what stands still', () => {
  const art = pack();
  const [roof] = one({ things: [ROOF] }).shown;
  assert.equal(art.library.faces[roof!.object.face]!.name, 'roof.3');
  assert.deepEqual([roof!.object.animated, roof!.object.roof], [undefined, true]);
  const [moving] = one({ things: [{ layer: 'item', fields: { animation: 'roof', animation_step_seconds: 0.5, image: 'roof.1' } }] }).shown;
  assert.deepEqual(moving!.object.animated, { speed: 4, direction: 1, flags: 0, state: 0 });
});

test('doors and gates show whether they are open', () => {
  const art = pack();
  const shows = (kind: string, body: 'none' | 'square') => art.library.faces[one({ things: [{ layer: 'wall', tag: 'door', body, fields: { animation: 'door', kind } }] }).shown[0]!.object.face]!.name;
  assert.deepEqual([shows('door', 'square'), shows('door', 'none'), shows('gate', 'square'), shows('gate', 'none')], ['door.1', 'door.2', 'door.2', 'door.1']);
});

test('a missing picture is a plain block and is counted once', () => {
  const art = pack();
  const [block, slab] = [art.face('gone', false), art.face('lost', true)];
  assert.notEqual(block, slab);
  assert.equal(art.face('gone', false), block);
  assert.equal(art.face('', false), block);
  assert.deepEqual([...art.missing], ['gone', 'lost', '']);
  assert.notEqual(art.face('wall', false), block);
});

test('the pictures of people go with the pack', () => {
  const { library } = new Pack({ schema: '', atlases: [], faces: {} }, { schema: '', release: 'v1.0.0', animations: {} }, undefined, undefined, FILES);
  assert.ok(library.figures === FILES);
});

test('the placeholders are pictures that the renderer can load', async () => {
  const { library } = pack();
  for (const number of [1, 2]) {
    const data = await library.client.face(number);
    assert.deepEqual([...data.slice(1, 4)], [...'PNG'].map((letter) => letter.charCodeAt(0)));
    assert.equal(library.faces[number]!.size, data.length);
  }
  await assert.rejects(library.client.face(9));
});

test('only the first tile of a large thing has its picture', () => {
  const part = (number: number) => one({ things: [{ layer: 'item', fields: { image: 'table', 'part.shape': 4, 'part.number': number } }] }).shown[0]!.object;
  assert.deepEqual([part(0).part, part(1).part, part(1).face], [64, 65, 0]);
  assert.notEqual(part(0).face, 0);
});

test('the last piece of a chunk that holds a tile counts', () => {
  const room = piece((x, y) => (x === 1 && y === 1 ? { ground: { fields: { image: 'table' } }, zone: 2 } : undefined));
  const atlas = atlasOf({ a: STREET, b: room }, [[0, -1, 0, 'a', 'b']]);
  assert.deepEqual([atlas.cell(0, 1 - SIZE, 1)!.sky, atlas.cell(0, 2 - SIZE, 1)!.sky], [false, true]);
});

test('from outdoors one sees the street and the walls, and no rooms', () => {
  const atlas = atlasOf({ a: STREET, b: ROOFS }, [[0, 0, 0, 'a'], [1, 0, 0, 'b']]);
  assert.deepEqual([[5, 5], [20, 23], [23, 23]].map(([x, y]) => atlas.exposed(0, x!, y!)), [true, true, false]);
  assert.ok(atlas.exposed(1, 23, 23), 'the roof itself shows');
  assert.deepEqual([atlas.stops(0, 5, 5), atlas.stops(0, 23, 23)], [0, 255]);
});

test('a roof that is still on its way does not let the sky in', () => {
  const atlas = new Atlas(SIZE);
  atlas.pack = pack();
  atlas.list({ level: 0, x: 0, y: 0, names: ['a'] });
  atlas.list({ level: 1, x: 0, y: 0, names: ['b'] });
  atlas.take((name) => (name === 'a' ? STREET : undefined), (name) => name === 'a');
  assert.deepEqual([atlas.stops(0, 5, 5), atlas.exposed(0, 5, 5)], [undefined, false]);
});

test('where a roof could not be had, no room shows and no light comes in', () => {
  const atlas = new Atlas(SIZE);
  atlas.pack = pack();
  // Rooms in the real world are often joined with the sky above.
  const linked = piece(() => ({ ground: GRASS, zone: 1 }));
  atlas.list({ level: 0, x: 0, y: 0, names: ['a'] });
  atlas.list({ level: 1, x: 0, y: 0, names: ['b'] });
  atlas.take((name) => (name === 'a' ? linked : undefined), settled);
  assert.deepEqual([atlas.exposed(0, 5, 5), atlas.stops(0, 5, 5), atlas.opaque(1, 5, 5), atlas.ground(1, 5, 5)], [false, 255, true, true]);
});

test('a chunk that is listed anew keeps what it had until the new is there', () => {
  const atlas = atlasOf({ a: STREET, b: ROOFS }, [[0, 0, 0, 'a'], [1, 0, 0, 'b']]);
  const { version } = atlas;
  atlas.list({ level: 1, x: 0, y: 0, names: ['b'] });
  assert.equal(atlas.version, version, 'the same again changes nothing');
  const known: Record<string, Piece> = { a: STREET, b: ROOFS };
  const take = () => atlas.take((name) => known[name], (name) => name in known);
  atlas.list({ level: 1, x: 0, y: 0, names: ['b', 'c'] });
  take();
  const old = () => [atlas.stops(0, 5, 5), atlas.stops(0, 23, 23), atlas.exposed(0, 5, 5)];
  assert.deepEqual(old(), [0, 255, true]);
  atlas.take((name) => known[name], settled);
  assert.deepEqual(old(), [0, 255, true], 'also if the new one fails at first');
  known['c'] = piece((x, y) => (x === 5 && y === 5 ? { things: [ROOF] } : undefined));
  take();
  assert.deepEqual([atlas.stops(0, 5, 5), atlas.stops(0, 23, 23)], [255, 255]);
});

test('a chunk that is listed anew before it was there shows what arrives', () => {
  const atlas = new Atlas(SIZE);
  atlas.pack = pack();
  atlas.list({ level: 0, x: 0, y: 0, names: ['a'] });
  atlas.take(() => undefined, () => false);
  atlas.list({ level: 0, x: 0, y: 0, names: ['a', 'b'] });
  atlas.take((name) => (name === 'a' ? STREET : undefined), settled);
  assert.ok(atlas.cell(0, 5, 5));
});

test('what hangs on a wall shows from its side only', () => {
  assert.ok(showsFrom(0, -1, -1) && showsFrom(3, 0, 0));
  assert.deepEqual([showsFrom(1, 2, -2), showsFrom(1, -2, 2), showsFrom(3, -2, 2), showsFrom(3, 2, 2)], [true, false, true, false]);
});

// The world, told by messages as the server encodes them.
const message = <T>(content: Parameters<typeof encodeServer>[0]['message']): T => decodeServer(encodeServer({ message: content! })).message.value as T;
const name = (digit: number) => new Uint8Array(16).fill(digit);
const hex = (digit: number) => digit.toString(16).padStart(2, '0').repeat(16);
const position = (level: number, x: number, y: number) => ({ level, x: x * 1024, y: y * 1024, aboveGround: 0 });
const arrived = (level: number, x: number, y: number, plane = 'town') =>
  message<Arrived>({ case: 'arrived', value: { tick: 1, arrival: 1, plane, chunkTiles: SIZE, ownId: 7, self: { lastStep: 0, position: position(level, x, y) }, walking: { speed: 4, radius: 0.25 } } });
const moved = (x: number, y: number, facing = 0) => message<Sight>({ case: 'sight', value: { tick: 2, things: [{ id: 7, position: position(0, x, y), facing }] } });
const LIST = message<List>({ case: 'pieces', value: { chunks: [{ level: 0, x: 0, y: 0, names: [name(1)] }, { level: 1, x: 0, y: 0, names: [name(2)] }] } });

function start(level = 0, x = 10.5, y = 10.5, around?: { now: number }) {
  const known = new Map<string, Piece>();
  let wanted: readonly string[] = [];
  const stock: Stock = { want: (names) => (wanted = names), get: (key) => known.get(key), settled: (key) => known.has(key), all: () => known, adopt: (before) => { for (const [key, value] of before.all()) known.set(key, value); }, stop() {} };
  const world = new World(stock, { walks: true, now: () => around?.now ?? performance.now(), send() {} });
  world.arrived(arrived(level, x, y));
  const deliver = (digit: number, value: Piece) => {
    known.set(hex(digit), value);
    world.touch();
  };
  const all = () => {
    world.list(LIST);
    world.use(pack());
    deliver(1, STREET);
    deliver(2, ROOFS);
    return world.fill()!;
  };
  return { world, wanted: () => wanted, deliver, all };
}
const tile = (world: World, level: number, x: number, y: number) => world.state!.levels.get(level)?.get(tileKey(x, y));

test('nothing shows until all that is near has arrived, so that nothing pops up', async () => {
  const { world, wanted, deliver } = start();
  let ready = false;
  void world.ready.then(() => (ready = true));
  world.list(LIST);
  assert.deepEqual(wanted(), [hex(1), hex(2)], 'the player’s own level first');
  world.use(pack());
  deliver(1, STREET);
  await Promise.resolve();
  assert.deepEqual([world.fill(), ready], [undefined, false]);
  deliver(2, ROOFS);
  await Promise.resolve();
  assert.ok(ready);
  const update = world.fill()!;
  assert.ok(update.reset);
  assert.deepEqual([update.state.player, update.state.info.path], [{ x: 10, y: 10, level: 0, subLayer: 0 }, 'town']);
  assert.equal(world.fill(), undefined, 'and nothing is told twice');
});

test('rooms never entered stay dark, and what is out of sight is dimmed', () => {
  const { world, all } = start();
  all();
  assert.equal(tile(world, 0, 23, 23), undefined);
  assert.ok(tile(world, 0, 20, 23), 'the wall shows');
  assert.ok(tile(world, 1, 23, 23), 'and the roof');
  assert.deepEqual([tile(world, 0, 12, 12)!.fog, tile(world, 0, 30, 30)!.fog], [false, true]);
});

/** An opening from 4,4 to 6,6 with walls to the north and west of it, but a railing at 5,3, and floors around. */
const RAILING = { ...WALL, opaque: false };
const GALLERY = piece((x, y) => (x >= 4 && y >= 4 && x <= 6 && y <= 6 ? undefined : { ground: GRASS, zone: 2, ...((x === 3 || y === 3) && { things: [x === 5 ? RAILING : WALL] }) }));

test('from upstairs, a hall below shows with its walls at the far edges of the opening', () => {
  // One more level up there is a floor over 3,4 and a wall over 3,5.
  const attic = piece((x, y) => (x === 3 && (y === 4 || y === 5) ? { ground: GRASS, things: y === 5 ? [WALL] : [] } : undefined));
  const atlas = atlasOf({ hall: piece(() => ({ ground: GRASS, things: [WALL] })), upstairs: GALLERY, attic }, [[0, 0, 0, 'hall'], [1, 0, 0, 'upstairs'], [2, 0, 0, 'attic']]);
  const from = (level: number) => Array.from({ length: 5 }, (_, y) => Array.from({ length: 8 }, (_, x) => (atlas.through(0, x, y + 3, level) ? '#' : '.')).join(''));
  assert.deepEqual(from(1), ['...##.#.', '...####.', '...####.', '...####.', '........']);
  assert.deepEqual(from(2), ['...##.#.', '....###.', '...####.', '...####.', '........']);
});

test('whoever goes upstairs still sees the walls of the hall that they were in', () => {
  const { world, deliver } = start(0, 5.5, 5.5);
  world.list(LIST);
  world.use(pack());
  deliver(1, piece((x, y) => ({ ground: GRASS, zone: 2, things: x === 3 || y === 3 ? [WALL] : [] })));
  deliver(2, GALLERY);
  world.fill();
  assert.ok(tile(world, 0, 8, 8), 'seen from below');
  world.see(message<Sight>({ case: 'sight', value: { tick: 2, things: [{ id: 7, position: position(1, 8.5, 8.5), facing: 0 }] } }));
  world.own(performance.now() + 1000);
  world.fill();
  assert.equal(world.state!.player.level, 1);
  assert.deepEqual([[5, 5], [3, 5], [6, 3], [5, 3], [8, 8]].map(([x, y]) => tile(world, 0, x!, y!) !== undefined), [true, true, true, false, false]);
});

test('the ground below a house is known for what stands on it, also while it does not show', () => {
  const { world, deliver } = start();
  world.list(LIST);
  world.use(pack());
  deliver(1, piece(() => ({ ground: GRASS, height: 50 })));
  deliver(2, ROOFS);
  world.fill();
  assert.equal(tile(world, 0, 23, 23), undefined);
  assert.deepEqual([[23, 23], [10, 10], [99, 99]].map(([x, y]) => world.cover.height(0, tileKey(x!, y!))), [50, 50, undefined]);
});

test('a room that was seen stays known, but its roof hides it from above', () => {
  const inside = start(0, 23.5, 23.5);
  inside.all();
  assert.ok(tile(inside.world, 0, 22, 22));
  inside.world.see(moved(10.5, 10.5));
  inside.world.fill();
  assert.equal(tile(inside.world, 0, 22, 22)!.fog, true);
  const back = start(0, 10.5, 10.5);
  back.world.resume(inside.world);
  back.all();
  assert.ok(tile(back.world, 0, 22, 22), 'also after a lost connection');
});

test('the player stands on their tile, turned as the server says', () => {
  const { world, all } = start();
  all();
  world.see(moved(11.25, 10.5, 64));
  const later = performance.now() + 1000;
  assert.deepEqual([world.own(later)!.x, world.own(later)!.y], [10.75, 10], 'after a short glide');
  const update = world.fill()!;
  assert.deepEqual(update.state.player, { x: 11, y: 10, level: 0, subLayer: 0 });
  const own = tile(world, 0, 11, 10)!.objects.get(LayerKind.LIVING)!;
  assert.equal(own.animated!.direction, 4, 'a quarter of a turn from north is east, the fourth');
  assert.equal(tile(world, 0, 10, 10)!.objects.has(LayerKind.LIVING), false);
  assert.ok([...update.changed.get(0)!].length < 200, 'only what differs is told');
});

test('the far edge of the view follows a frame or two after the player, and nothing near does', () => {
  const { world, all } = start(0, 3.5, 3.5);
  world.view(200, 200);
  all();
  let now = performance.now();
  /** There the glide has ended. */
  const go = (x: number, y: number) => { world.see(moved(x, y)); world.own(now += 1000); };
  const corners = () => { const at = [...world.state!.levels.get(0)!.keys()].map((key) => [tileX(key), tileY(key)] as const); return [Math.max(...at.map(([x]) => x)), Math.max(...at.map(([, y]) => y))]; };
  const [right, bottom] = corners();
  go(4.5, 4.5);
  const first = world.fill()!;
  assert.deepEqual([first.state.player.x, world.rest], [4, true]);
  assert.deepEqual(corners(), [right, bottom]);
  const next = world.fill()!;
  assert.deepEqual(corners(), [right! + 1, bottom]);
  const last = world.fill()!;
  assert.deepEqual([corners(), world.rest, world.fill()], [[right! + 1, bottom! + 1], false, undefined]);
  for (const { changed } of [next, last]) for (const key of changed.get(0)!) assert.ok(Math.abs(tileX(key) - 4) + Math.abs(tileY(key) - 4) > 15);
  // Whoever goes on before that stays at most one tile ahead of it.
  go(5.5, 5.5);
  world.fill();
  go(6.5, 6.5);
  world.fill();
  assert.deepEqual(corners(), [right! + 2, bottom! + 2]);
  // A step while some is left waits for its time, and nothing of it shows before.
  assert.ok(world.rest);
  go(7.5, 6.5);
  assert.equal(world.fill(false), undefined);
  assert.equal(world.fill()!.state.player.x, 7);
  // Taken far away, the player is not waited for.
  go(20.5, 5.5);
  world.fill();
  assert.equal(world.rest, false);
});

test('where the far edge could be seen it is never late', () => {
  for (const [width, height, late] of [[640, 360, true], [1920, 1080, false]] as const) {
    const { world, all } = start(0, 3.5, 3.5);
    world.view(width, height);
    all();
    world.see(moved(4.5, 4.5));
    world.own(performance.now() + 1000);
    world.fill();
    assert.equal(world.rest, late, `${width}`);
  }
});

test('a level that is left behind goes with the next step', () => {
  const tower = piece((x, y) => (x === 28 && y === 3 ? { things: [ROOF] } : undefined));
  const { world, deliver } = start(0, 4.5, 3.5);
  world.view(200, 200);
  world.list(LIST);
  world.use(pack());
  deliver(1, STREET);
  deliver(2, tower);
  world.fill();
  assert.equal(world.state!.levels.get(1)?.size, 1);
  let now = performance.now();
  const go = (x: number) => { world.see(moved(x, 3.5)); world.own(now += 1000); return world.fill(); };
  go(3.5);
  assert.equal(world.state!.levels.get(1)?.size, 1);
  const { changed } = world.fill()!;
  assert.deepEqual([changed.get(1)?.size, world.state!.levels.get(1)?.size], [1, 0]);
  go(2.5);
  assert.equal(world.state!.levels.has(1), false);
});

test('another place starts anew', () => {
  const { world, all } = start();
  all();
  world.arrived(arrived(0, 10.5, 10.5, 'cave'));
  assert.equal(world.fill(), undefined, 'the old picture stays until the new one is complete');
  world.list(LIST);
  const update = world.fill()!;
  assert.ok(update.reset);
  assert.equal(update.state.generation, 2);
});

test('what moves and is no player is not drawn yet', () => {
  const { world, all } = start();
  all();
  world.see(message<Sight>({ case: 'sight', value: { things: [{ id: 9, position: position(0, 12, 12), facing: 0 }] } }));
  assert.equal(world.fill(), undefined);
  assert.deepEqual(world.others(performance.now()), []);
});

// Walking in the world.
const DOOR = { layer: 'wall', tag: 'door', body: 'square' as const, opaque: true, fields: { animation: 'door' } };
/** A wall along y = 12 with a door at x = 10, and a bush and a step. */
const YARD = piece((x, y) => (y === 12 ? { ground: GRASS, things: [x === 10 ? DOOR : WALL] } : x === 5 && y === 5 ? { ground: GRASS, things: [{ layer: 'item', body: 'round', fields: { image: 'table' } }] } : { ground: GRASS, height: x === 6 ? 20 : 0 }));
const doors = (door: Tile_Door, blocked = false, tick = 2) => message<Sight>({ case: 'sight', value: { tick, tiles: [{ level: 0, x: 10, y: 12, door, blocked }] } });

function yard(direction: readonly [number, number], walks = true) {
  const around = { now: 0, sent: [] as number[], locked: 0 };
  const stock: Stock = { want() {}, get: () => YARD, settled: () => true, all: () => new Map(), adopt() {}, stop() {} };
  const world = new World(stock, { walks, now: () => around.now, send: (last) => around.sent.push(last) });
  world.player = { want: () => direction, locked: () => (around.locked += 1), jumped() {}, reaches() {} };
  world.arrived(arrived(0, 10.5, 10.5));
  world.list(message<List>({ case: 'pieces', value: { chunks: [{ level: 0, x: 0, y: 0, names: [name(1)] }] } }));
  world.use(pack());
  world.fill();
  const walk = (milliseconds: number) => { for (const end = around.now + milliseconds; around.now < end; world.own(around.now)) around.now += 10; };
  return { world, around, walk };
}
const doorFace = (world: World) => pack().library.faces[tile(world, 0, 10, 12)!.objects.get(LayerKind.WALL)!.face]!.name;

test('what is said of exits reaches the search for a way, also beside a door', () => {
  const { world } = yard([0, 0]);
  const tell = (x: number, y: number, more: object) => world.see(message<Sight>({ case: 'sight', value: { tick: 2, tiles: [{ level: 0, x, y, ...more }] } }));
  const knows = (x: number, y: number) => world.walkable!.takesAlong(x, y);
  const { exits } = world.walkable!;
  tell(3, 3, { takesAlong: true });
  assert.deepEqual([knows(3, 3), knows(4, 3), world.walkable!.exits], [true, false, exits + 1]);
  tell(3, 3, { takesAlong: true });
  assert.equal(world.walkable!.exits, exits + 1, 'nothing new');
  tell(10, 12, { takesAlong: true, door: Tile_Door.CLOSED });
  assert.deepEqual([world.walkable!.ground(10, 12).solid, world.walkable!.groundNow(10, 12).solid], [false, true], 'a way may lead through, but the door is still shut');
  tell(10, 12, { takesAlong: true, door: Tile_Door.OPEN });
  assert.deepEqual([knows(10, 12), world.walkable!.exits], [true, exits + 2]);
  tell(3, 3, {});
  assert.deepEqual([knows(3, 3), world.walkable!.exits], [false, exits + 3]);
  assert.equal(world.walkable!.ground(3, 3).solid, false, 'it is no wall');
});

test('a door opens at the first touch, in the picture as well as to sight', () => {
  const { world, walk } = yard([0, 1]);
  world.see(doors(Tile_Door.CLOSED));
  world.fill();
  assert.deepEqual([doorFace(world), tile(world, 0, 10, 16)!.fog], ['door.1', true]);
  walk(300);
  world.fill();
  assert.deepEqual([doorFace(world), tile(world, 0, 10, 16)!.fog], ['door.2', false]);
  assert.equal(tile(world, 0, 10, 12)!.occluder.bits & (1 << LayerKind.WALL), 0, 'and light falls through');
  world.see(doors(Tile_Door.OPEN));
  assert.equal(world.fill(), undefined, 'the server says the same, so nothing changes');
  // It closes behind the player, who has not gone through after all.
  world.see(doors(Tile_Door.CLOSED, false, 3));
  world.player!.want = () => undefined;
  walk(100);
  world.positions(message<Positions>({ case: 'positions', value: { tick: 4, arrival: 1, sights: 3, self: { lastStep: world.walk.steps, position: position(0, 10.5, 10.5) } } }));
  world.fill();
  assert.equal(doorFace(world), 'door.1');
});

test('without the rule for walking on both sides the page sends no steps and shows where the server has the player', () => {
  const { world, around, walk } = yard([0, 1], false);
  walk(500);
  assert.deepEqual([around.sent, world.walkable], [[], undefined]);
  world.see(moved(13.5, 10.5));
  walk(200);
  world.fill();
  assert.equal(world.state!.player.x, 13);
});

test('nobody walks while the view is dark, and a held key goes on afterwards', () => {
  const { world, around } = yard([1, 0]);
  const wait = (dark: boolean) => { for (let i = 0; i < 40; i += 1) world.own(around.now += 10, dark); };
  wait(true);
  assert.equal(world.walk.steps, 0);
  wait(false);
  assert.ok(world.walk.steps > 5);
});

test('when the connection is gone nobody walks on', () => {
  const { world, around, walk } = yard([1, 0]);
  walk(300);
  const { x } = world.walk.spot;
  world.stop();
  const { length } = around.sent;
  walk(2000);
  world.fill();
  assert.deepEqual([world.walk.spot.x, around.sent.length], [x, length]);
  assert.equal([...world.state!.levels.get(0)!.values()].map(({ objects }) => objects.get(LayerKind.LIVING)).find(Boolean)!.animated!.flags, 0);
});

test('a direction that the art does not tell apart makes no other picture', () => {
  const { world, walk } = yard([127, 1]);
  world.see(message<Sight>({ case: 'sight', value: { tick: 2, things: [{ id: 9, position: position(0, 11.5, 10.5), facing: 0, body: Thing_Body.SQUARE }] } }));
  walk(300);
  world.fill();
  world.player!.want = () => [127, 2];
  walk(100);
  assert.equal(world.fill(), undefined);
});

test('after being taken far away, the pieces there are fetched first', () => {
  const orders: (readonly string[])[] = [];
  const known = new Map([[hex(1), STREET]]);
  const world = new World({ want: (names) => orders.push(names), get: (key) => known.get(key), settled: (key) => known.has(key), all: () => known, adopt() {}, stop() {} });
  world.arrived(arrived(0, 10.5, 10.5));
  world.use(pack());
  world.list(message<List>({ case: 'pieces', value: { chunks: [{ level: 0, x: 0, y: 0, names: [name(1)] }] } }));
  world.fill();
  world.list(message<List>({ case: 'pieces', value: { chunks: [8, 9, 10].map((x) => ({ level: 0, x, y: 0, names: [name(x)] })) } }));
  world.see(moved(10 * SIZE + 5, 10));
  assert.deepEqual([orders.at(-1)![0], world.hidden], [hex(10), true]);
});

test('a door that stays closed says so and stops the player', () => {
  const { world, around, walk } = yard([0, 1]);
  world.see(doors(Tile_Door.CLOSED, true));
  walk(1000);
  world.fill();
  assert.ok(around.locked > 0 && world.isLocked(0, 10, 12));
  assert.deepEqual([world.state!.player.y, doorFace(world)], [11, 'door.1']);
});

test('a door that the server said nothing about stays closed', () => {
  const { world, around, walk } = yard([0, 1]);
  walk(1000);
  world.fill();
  assert.deepEqual([around.locked, world.state!.player.y], [0, 11]);
});

test('ledges stop who goes up, and bushes make them go round', () => {
  const { world, walk } = yard([-1, 0]);
  walk(1000);
  world.fill();
  assert.equal(world.state!.player.x, 7);
});

test('the character turns to where it goes and moves its feet', () => {
  const { world, walk } = yard([1, 0]);
  const own = () => [...world.state!.levels.get(0)!.values()].map(({ objects }) => objects.get(LayerKind.LIVING)).find(Boolean)!.animated!;
  walk(200);
  world.fill();
  assert.deepEqual([own().direction, own().flags], [4, 1]);
  world.player!.want = () => undefined;
  walk(200);
  world.fill();
  assert.deepEqual([own().direction, own().flags], [4, 0]);
});

test('other bodies stop the player, and no more once they are gone', () => {
  const { world, walk } = yard([1, 0]);
  world.see(message<Sight>({ case: 'sight', value: { tick: 2, things: [{ id: 9, position: position(0, 13.5, 10.5), facing: 0, body: Thing_Body.SQUARE }] } }));
  walk(500);
  world.fill();
  assert.equal(world.state!.player.x, 12);
  world.see(message<Sight>({ case: 'sight', value: { tick: 3, gone: [9] } }));
  walk(500);
  world.fill();
  assert.ok(world.state!.player.x > 13);
});

test('taken to a place without pieces, the player stays in the old picture until the new one is there', () => {
  const { world, all } = start();
  all();
  const before = world.own(0)!;
  world.arrived(arrived(0, 23.5, 23.5, 'cave'));
  assert.deepEqual([world.hidden, world.own(10)!.x], [true, before.x]);
  world.list(LIST);
  assert.equal(world.hidden, false);
  world.fill();
  const after = world.own(20)!;
  assert.deepEqual([after.x, after.jump === before.jump], [23, false]);
});

// Others.
const comes = (tick: number, id: number, x: number, y: number, more: { readonly name?: string; readonly facing?: number } = {}) =>
  message<Sight>({ case: 'sight', value: { tick, things: [{ id, kind: Thing_Kind.PLAYER, position: position(0, x, y), facing: 64, ...more }] } });
const goes = (tick: number, ...gone: number[]) => message<Sight>({ case: 'sight', value: { tick, gone } });
const walks = (tick: number, id: number, x: number, y: number, arrival = 1) =>
  message<Positions>({ case: 'positions', value: { tick, arrival, sights: 1, moved: [{ id, position: position(0, x, y), facing: 64 }] } });

test('others are drawn apart from the tiles, turned and walking as they are, and never the player', () => {
  const { world, around } = yard([0, 0]);
  world.see(comes(2, 7, 10.5, 10.5));
  world.see(comes(2, 9, 8.5, 9.5, { name: 'Somebody' }));
  world.fill();
  const [one, ...more] = world.others(around.now);
  assert.equal(more.length, 0, 'the player is not among them');
  assert.deepEqual([one!.level, one!.x, one!.y, one!.object.name, one!.object.animated!.direction, one!.object.animated!.flags], [0, 8, 9, 'Somebody', 4, 0]);
  assert.equal(world.others(around.now += 10)[0]!.object, one!.object, 'the same picture is no other object');
  around.now = 50;
  world.positions(walks(3, 9, 8.75, 9.5));
  const [walking] = world.others(around.now += 75);
  assert.deepEqual([walking!.key, walking!.object.animated!.flags], [one!.key, 1]);
  assert.equal(world.fill(), undefined, 'and no tile changes with them');
});

test('players have the pictures and names of their characters, and creatures no name above the head', () => {
  const { world, around } = yard([0, 0]);
  const animals = pack();
  const player = (id: number, more: { readonly name?: string; readonly image?: string; readonly animation?: string }) => ({ id, kind: Thing_Kind.PLAYER, position: position(0, 9.5 + (id - 7) / 8, 10.5), facing: 64, ...more });
  world.see(message<Sight>({ case: 'sight', value: { tick: 2, things: [
    player(7, { name: 'Mira', animation: 'rat' }), player(8, { name: 'Tom Tailor', image: 'rat.1', animation: 'rat' }), player(9, {}), { ...player(10, { name: 'big rat', animation: 'rat' }), kind: Thing_Kind.CREATURE },
  ] } }));
  world.fill();
  const others = world.others(around.now);
  assert.deepEqual(others.map(({ label }) => label), ['Tom Tailor', undefined, undefined]);
  const [rat, person] = [animals.animation('rat'), animals.animation('human_male')];
  assert.deepEqual(others.map(({ object }) => object.face), [rat, person ?? others[1]!.object.face, rat]);
  assert.notEqual(others[1]!.object.face, rat, 'whoever has no picture looks like anybody');
  assert.equal(others[0]!.object.animated!.speed, 1, 'and players move their feet faster than creatures');
  const own = () => tile(world, 0, world.state!.player.x, world.state!.player.y)!.objects.get(LayerKind.LIVING)!.face;
  assert.equal(own(), rat);
  assert.equal(world.own(around.now)!.label, 'Mira', 'as others see the player');
  // A new look shows with the next picture.
  world.see(message<Sight>({ case: 'sight', value: { tick: 3, things: [player(7, { name: 'Mira', image: 'slime.1' })] } }));
  world.fill();
  assert.equal(own(), animals.face('slime.1', false));
});

test('creatures have the pictures of their own, and are in nobody\'s way', () => {
  const { world, around, walk } = yard([1, 0]);
  const animals = pack();
  const creature = (id: number, x: number, more: { readonly name?: string; readonly image?: string; readonly animation?: string }) =>
    ({ id, kind: Thing_Kind.CREATURE, position: position(0, x, 10.5), facing: 128, ...more });
  world.see(message<Sight>({ case: 'sight', value: { tick: 2, things: [
    creature(20, 11.5, { name: 'big rat', image: 'rat.1', animation: 'rat' }), creature(21, 12.5, { image: 'slime.1' }), creature(22, 13.5, { image: 'slime.1', animation: 'unknown' }), creature(23, 14.5, {}),
  ] } }));
  const objects = world.others(around.now).map(({ object }) => object);
  const [rat, slime, other, nothing] = objects;
  assert.deepEqual([rat!.name, rat!.face, rat!.animated], ['big rat', animals.animation('rat'), { speed: 4, direction: 6, flags: 0, state: 0 }]);
  for (const one of [slime, other]) assert.deepEqual([one!.face, one!.animated, one!.name], [animals.face('slime.1', false), undefined, undefined]);
  assert.equal(nothing!.face, animals.face('', false), 'a plain block');
  walk(1500);
  world.fill();
  assert.ok(world.state!.player.x > 14, 'the player walks through them');
});

// What people wear.
const plate = { slot: Slot.BODY, name: 'plate', colours: [0x0112_3456, 0], magic: FigurePart_Magic.FROST };
const axe = { slot: Slot.WEAPON, name: 'axe' };
const drawn = [{ slot: 'body', name: 'plate', colours: [0x0112_3456, 0], magic: FigurePart_Magic.FROST }];
const sight = (value: object) => message<Sight>({ case: 'sight', value: { tick: 2, ...value } });
const wearer = (id: number, more: object = {}, x = 12) => ({ id, kind: Thing_Kind.PLAYER, name: `p${id}`, animation: 'human_male', position: position(0, x, 10.5), facing: 64, ...more });

test('what people wear and their state come with them, and change without them', () => {
  const { world, around } = yard([0, 0]);
  const see = (value: object) => { world.see(sight(value)); return world.others(around.now).map(({ object }) => object); };
  const [first] = see({ things: [wearer(8, { figure: { parts: [plate] }, conditions: [Condition.POISON] })] });
  assert.deepEqual(first!.gear, { parts: drawn, conditions: [Condition.POISON] });
  assert.equal(see({ figures: [{ id: 8, figure: { parts: [plate] } }], conditions: [{ id: 8, conditions: [Condition.POISON] }] })[0], first, 'the same again is nothing new');
  assert.equal(see({ things: [wearer(8, { figure: { parts: [plate] }, conditions: [Condition.POISON] })] })[0], first, 'also with all of them');
  const [second] = see({ figures: [{ id: 8, figure: { parts: [axe, plate] } }, { id: 99, figure: { parts: [axe] } }], conditions: [{ id: 98, conditions: [Condition.POISON] }] });
  assert.deepEqual([second!.gear!.parts.map(({ slot }) => slot), second!.gear!.conditions], [['weapon', 'body'], [Condition.POISON]], 'somebody unknown does not matter');
  assert.deepEqual(see({ conditions: [{ id: 8, conditions: [] }], figures: [{ id: 8, figure: {} }] })[0]!.gear, { parts: [], conditions: [] });
  see({ gone: [8] });
  assert.equal(see({ things: [wearer(8)] })[0]!.gear, undefined, 'a server without the feature says nothing');
});

test('what people have chosen comes with their figure', () => {
  const { world, around } = yard([0, 0]);
  const see = (value: object) => { world.see(sight(value)); return world.others(around.now)[0]!.object; };
  const first = see({ things: [wearer(8, { figure: { parts: [plate], people: 1, choices: [2, 3, 4, 0] } })] });
  assert.deepEqual(first.gear, { parts: drawn, conditions: [], chosen: { people: 1, pairs: [2, 3, 4, 0] } });
  assert.equal(see({ figures: [{ id: 8, figure: { parts: [plate], people: 1, choices: [2, 3, 4, 0] } }] }), first, 'the same again is nothing new');
  assert.equal(see({ conditions: [{ id: 8, conditions: [Condition.POISON] }] }).gear!.chosen, first.gear!.chosen, 'a state changes nothing about it');
  assert.deepEqual(see({ figures: [{ id: 8, figure: { parts: [plate], people: 1, choices: [2, 4, 4, 0] } }] }).gear!.chosen!.pairs, [2, 4, 4, 0]);
  assert.equal(see({ figures: [{ id: 8, figure: { parts: [plate] } }] }).gear!.chosen, undefined);
});

test('parts at unknown places are left out, and everything else goes on as the server says it', () => {
  const { world, around } = yard([0, 0]);
  world.see(sight({ things: [
    wearer(8, { figure: { parts: [{ slot: 77, name: 'plate' }, { slot: Slot.RIGHT_RING, magic: 9 }, { slot: Slot.HEAD, name: 'constructor' }] }, conditions: [88 as Condition] }),
    { ...wearer(9), kind: Thing_Kind.CREATURE }, { ...wearer(10, { conditions: [Condition.POISON] }), kind: Thing_Kind.CREATURE },
  ] }));
  const [person, guard, ill] = world.others(around.now).map(({ object }) => object.gear);
  assert.deepEqual(person, { parts: [{ slot: 'right_ring', name: '', colours: [], magic: 9 }, { slot: 'head', name: 'constructor', colours: [], magic: 0 }], conditions: [88] });
  assert.deepEqual([guard, ill], [undefined, { parts: [], conditions: [Condition.POISON] }], 'creatures wear nothing that is told');
});

test('the own character wears what the server says, and keeps it on over a lost connection', () => {
  const { world } = yard([0, 0]);
  const own = (of = world) => { of.fill(); return tile(of, 0, of.state!.player.x, of.state!.player.y)!.objects.get(LayerKind.LIVING)!; };
  assert.equal(own().gear, undefined);
  world.see(sight({ things: [{ ...wearer(7, { figure: { parts: [plate] } }), position: position(0, 10.5, 10.5) }] }));
  const before = own();
  assert.deepEqual(before.gear, { parts: drawn, conditions: [] });
  world.see(sight({ figures: [{ id: 7, figure: { parts: [plate] } }] }));
  assert.equal(world.fill(), undefined, 'nothing new');
  world.see(sight({ figures: [{ id: 7, figure: { parts: [axe] } }], conditions: [{ id: 7, conditions: [Condition.WEAKNESS] }] }));
  const { gear } = own();
  assert.deepEqual([gear!.parts.map(({ name }) => name), gear!.conditions], [['axe'], [Condition.WEAKNESS]]);
  const back = yard([0, 0]).world;
  back.resume(world);
  assert.equal(own(back).gear, gear);
});

test('others hold the bow for three seconds after a shot', () => {
  const { world, around } = yard([0, 0]);
  around.now = 1000;
  world.see(sight({ things: [wearer(8, { figure: { parts: [axe] } })] }));
  const shoots = () => world.others(around.now)[0]!.object.shoots === true;
  assert.equal(shoots(), false);
  world.fight(message<Fight>({ case: 'fight', value: { tick: 3, acts: [{ thing: 8, kind: Act_Kind.SHOOT }, { thing: 99, kind: Act_Kind.SHOOT }] } }));
  const seen = [shoots()];
  for (const passed of [2900, 200]) { around.now += passed; seen.push(shoots()); }
  assert.deepEqual(seen, [true, true, false]);
  world.fight(strikes(8));
  assert.equal(shoots(), false, 'a blow is none');
});

test('a bow is drawn until the arrow flies, or a little longer if none does', () => {
  const { world, around } = yard([0, 0]);
  around.now = 1000;
  world.see(sight({ things: [wearer(8, { animation: 'guard' }), { ...wearer(world.id, { animation: 'guard' }), position: position(0, 10.5, 10.5) }] }));
  const acts = (kind: Act_Kind, ticks = 0) => world.fight(message<Fight>({ case: 'fight', value: { tick: 3, acts: [8, 99, world.id].map((thing) => ({ thing, kind, ticks })) } }));
  /** What each of the two does after so many milliseconds: with the bow, and whether that is in the hand or they strike. */
  const after = (passed: number) => {
    around.now += passed;
    world.own(around.now);
    world.fill();
    const own = [...world.state!.levels.get(0)!.values()].map(({ objects }) => objects.get(LayerKind.LIVING)).find(Boolean);
    return [world.others(around.now)[0]!.object, own].map((object) => [object?.aims, object?.animated!.flags]);
  };
  const both = (aims?: string, flags = 0) => [[aims, flags], [aims, flags]];
  assert.deepEqual(after(0), both());
  acts(Act_Kind.DRAW, 8);
  assert.equal(world.others(around.now)[0]!.object.shoots, true);
  assert.equal(world.shot, around.now, 'it is in the hand at once');
  assert.deepEqual([after(0), after(400)], [both('draw'), both('draw')]);
  acts(Act_Kind.SHOOT);
  assert.deepEqual([after(0), after(800)], [both('shoot', 2), both()], 'whoever has no pictures of that strikes');
  acts(Act_Kind.DRAW, 8);
  assert.deepEqual([after(600), after(100)], [both('draw'), both()], 'nothing came of it');
  acts(Act_Kind.SHOOT);
  assert.deepEqual(after(0), both(undefined, 2), 'something else was thrown');
  after(1000);
  for (const kind of [Act_Kind.STRIKE, Act_Kind.CAST]) {
    acts(Act_Kind.DRAW, 8);
    after(100);
    acts(kind);
    assert.deepEqual(after(0), both(undefined, 2), 'they do something else');
    after(1000);
  }
  acts(Act_Kind.DRAW, 8);
  world.see(sight({ tick: 10, sitting: [8, world.id].map((id) => ({ id, sitting: { from: 10, seated: 40 } })) }));
  assert.deepEqual(after(0), both(), 'they sit down');
  const own = (end: () => void) => {
    acts(Act_Kind.DRAW, 8);
    end();
    return [after(0)[1], world.still.holds(around.now)];
  };
  assert.deepEqual(own(() => {}), [['draw', 0], true]);
  assert.deepEqual(own(() => world.died()), [[undefined, 0], false], 'whoever dies wakes up without it');
  assert.deepEqual(own(() => world.lowers()), [[undefined, 0], false], 'the shot was refused');
  acts(Act_Kind.SHOOT);
  world.lowers();
  assert.equal(world.still.holds(around.now), true, 'an arrow that has flown has');
  world.arrived(message<Arrived>({ case: 'arrived', value: { tick: 11, arrival: 2, plane: 'overworld', chunkTiles: SIZE, ownId: 7, walking: { radius: 0.3, speed: 0.34, maxClimb: 12, thingRadius: 358 }, self: { lastStep: 0, position: position(0, 10.5, 10.5) } } }));
  assert.equal(world.still.holds(around.now), false, 'another place');
});

test('the player looks where they aimed when shooting or casting, also on the way and from afar', () => {
  /** From so many tiles beside the player to so many below. */
  const shot = [0, -6] as const;
  /** Where the player looks after an act that comes so long after setting out to the east, with an enemy far in the north. */
  const looks = (kind: Act_Kind, after: number, { shots = [shot] as readonly (readonly [number, number])[], at = { id: 8 } as Parameters<World['aims']>[0], foe = undefined as number | undefined, near = [] as number[] } = {}) => {
    const { world, around, walk } = yard([1, 0]);
    world.player = { ...world.player!, foe };
    walk(after);
    world.see(sight({ things: [{ ...wearer(8, { animation: 'guard' }), position: position(0, world.walk.spot.x / 1024, 4.5) }] }));
    if (foe !== undefined) world.see(sight({ things: [{ ...wearer(foe, { animation: 'guard' }), position: position(0, world.walk.spot.x / 1024 + (near.length > 0 ? 0.25 : 1), 10.5) }] }));
    assert.equal(world.facing, 64);
    world.aims(at);
    assert.equal(world.facing, 64, 'not while walking');
    world.fight(message<Fight>({ case: 'fight', value: { tick: 3, acts: [{ thing: world.id, kind, ticks: 8 }, ...near.map((thing) => ({ thing, kind: Act_Kind.SHOOT, ticks: 0 }))], shots: shots.map(([aside, below]) => ({ from: position(0, world.walk.spot.x / 1024 + aside + near.length * 0.25, 10.5), to: position(0, world.walk.spot.x / 1024 + aside + near.length * 0.25, 10.5 + below), ticks: 5 })) } }));
    const seen = new Set<number>();
    for (let passed = 0; passed < 200; passed += 10) { walk(10); world.own(around.now); seen.add(world.facing); }
    return [...seen];
  };
  for (const after of [160, 170, 180, 190, 200]) for (const kind of [Act_Kind.DRAW, Act_Kind.SHOOT, Act_Kind.CAST]) {
    const facings = looks(kind, after);
    assert.ok(facings.length === 1 && facings[0] === 0, `act ${kind} after ${after}: ${facings.join()}`);
  }
  assert.deepEqual(looks(Act_Kind.CAST, 170, { shots: [] }), [64], 'a spell that does not fly');
  const [south, away] = [[0, 6], [4, -6]] as const;
  for (const kind of [Act_Kind.SHOOT, Act_Kind.CAST]) {
    assert.deepEqual(looks(kind, 170, { shots: [away, south] }), [128], 'where it flies, wherever they aimed before, such as with a scroll');
    assert.deepEqual(looks(kind, 170, { shots: [away] }), [64], 'what somebody else shot');
    assert.deepEqual(looks(kind, 170, { shots: [south], foe: 9, near: [9] }), [64], 'also from beside them');
  }
  assert.deepEqual(looks(Act_Kind.DRAW, 170, { at: { facing: 160 } }), [160]);
  assert.deepEqual(looks(Act_Kind.DRAW, 170, { at: { facing: 160 }, foe: 9 }), [160], 'whomever they strike else');
  assert.deepEqual(looks(Act_Kind.DRAW, 170, { at: { id: 77 } }), [64], 'whoever is out of sight');
});

test('whoever draws, shoots or casts stands, and then walks on', () => {
  const { world, around, walk } = yard([1, 0]);
  const act = (kind: Act_Kind, ticks = 0, thing = world.id) => world.fight(message<Fight>({ case: 'fight', value: { tick: 3, acts: [{ thing, kind, ticks }] } }));
  const agrees = () => world.positions(message<Positions>({ case: 'positions', value: { tick: 4, arrival: 1, sights: 0, self: { lastStep: world.walk.steps, position: position(0, 10.5, 10.5) } } }));
  /** Whether it makes steps during so many milliseconds, but for one that has begun. */
  const walks = (milliseconds: number) => {
    walk(60);
    agrees();
    const { steps } = world.walk;
    for (let passed = 60; passed < milliseconds; passed += 10) {
      walk(10);
      agrees();
    }
    return world.walk.steps > steps;
  };
  walk(200);
  assert.equal(walks(150), true);
  let wanted: number | undefined;
  world.still.wanted = () => wanted;
  const asks = () => { wanted = around.now; };
  const answered = () => { wanted = undefined; };
  asks();
  assert.equal(walks(200), false, 'from the moment the player wants it');
  act(Act_Kind.DRAW, 8);
  assert.equal(walks(400), false);
  act(Act_Kind.SHOOT);
  answered();
  assert.deepEqual([walks(290), walks(200)], [false, true], 'the key is still held');
  act(Act_Kind.CAST);
  assert.deepEqual([walks(590), walks(200)], [false, true], 'a spell takes longer');
  act(Act_Kind.STRIKE);
  assert.equal(walks(200), true, 'blows do not stop anybody');
  act(Act_Kind.CAST, 0, 99);
  assert.equal(walks(200), true, 'nor what others do');
  asks();
  assert.deepEqual([walks(490), walks(200)], [false, true], 'no answer came');
});

test('a sign shows who sits, also for whoever came later, and the clock of the page goes on by itself', () => {
  const { world, around } = yard([0, 0]);
  const signs = () => { world.others(around.now); return [...world.signs(around.now)].map(([who, { rests }]) => [who, rests]); };
  world.see(sight({ tick: 10, things: [wearer(8), wearer(9, { sitting: { from: 1, seated: 5 } }), { ...wearer(7), position: position(0, 10.5, 10.5) }] }));
  assert.deepEqual([signs(), world.sits], [[[9, true]], false], 'who sat before is down at once');
  world.see(sight({ tick: 10, sitting: [{ id: 8, sitting: { from: 10, seated: 40 } }, { id: 7, sitting: { from: 10, seated: 40 } }, { id: 99, sitting: { from: 1, seated: 2 } }] }));
  assert.deepEqual([signs(), world.sits], [[[8, false], [9, true], [OWN_SIGN, false]], true], 'somebody unknown does not matter');
  // Without a word of the server.
  around.now += 1700;
  assert.deepEqual(signs(), [[8, true], [9, true], [OWN_SIGN, true]]);
  world.says(9, 'Hello');
  assert.equal(world.signs(around.now).get(9)!.says, 'Hello', 'words come first');
  world.see(sight({ tick: 45, sitting: [{ id: 8 }, { id: 7 }], gone: [9] }));
  assert.deepEqual([signs().filter(([who]) => who !== 9), world.sits], [[], false]);
  world.see(sight({ tick: 46, things: [wearer(8, { sitting: { from: 46, seated: 76 } })] }));
  world.see(sight({ tick: 47, things: [wearer(8)] }));
  assert.deepEqual(signs().filter(([who]) => who !== 9), [], 'whoever is told anew without it stands');
});

test('townspeople who sit have no sign for resting, and keep the one that they can be talked to', () => {
  const { world, around } = yard([0, 0]);
  const town = { kind: Thing_Kind.CREATURE, sitting: { from: 1, seated: 1 } };
  world.see(sight({ tick: 10, things: [wearer(8, { ...town, canTalk: true }), wearer(9, town)] }));
  world.others(around.now);
  assert.deepEqual([...world.signs(around.now)], [[8, {}]]);
  assert.deepEqual([...world.seats(around.now).keys()], [8, 9], 'and both sit');
});

test('the player hears that a hit made them stand up, in whichever order that comes, and of nothing else', () => {
  const { world } = yard([0, 0]);
  let knocked = 0;
  world.player = { want: () => undefined, locked() {}, jumped() {}, reaches() {}, knocked: () => { knocked += 1; } };
  const sits = (tick: number, sitting?: object) => world.see(sight({ tick, sitting: [{ id: 7, ...(sitting && { sitting }) }] }));
  const hit = (tick: number, on = 7, result: Hit_Result = Hit_Result.HIT) => world.fight(message<Fight>({ case: 'fight', value: { tick, hits: [{ on, result, amount: 3 }] } }));
  const after = (run: () => void) => { knocked = 0; run(); return knocked; };
  assert.equal(after(() => { sits(10, { from: 10, seated: 40 }); sits(20); hit(20); }), 1);
  assert.equal(after(() => { sits(30, { from: 30, seated: 60 }); hit(35); sits(35); }), 1, 'the blow first');
  assert.equal(after(() => { sits(40, { from: 40, seated: 70 }); hit(41, 7, Hit_Result.MISSED); hit(41, 8); sits(41); }), 0, 'a miss, or a hit on somebody else');
  assert.equal(after(() => { sits(50, { from: 50, seated: 80 }); sits(55); hit(56); hit(57); }), 0, 'whoever stood up before');
  assert.equal(after(() => { sits(60, { from: 60, seated: 90 }); hit(65); world.died(); sits(65); }), 0, 'whoever died of it');
});

// Fights.
const strikes = (...all: number[]) => message<Fight>({ case: 'fight', value: { tick: 3, acts: all.map((thing) => ({ thing, kind: Act_Kind.STRIKE })) } });
const comesTo = (id: number, x: number, y: number, animation = 'rat') =>
  message<Sight>({ case: 'sight', value: { tick: 2, things: [{ id, kind: Thing_Kind.CREATURE, name: 'rat', animation, position: position(0, x, y), facing: 64, canBeAttacked: true, healthPercent: 80 }] } });

test('whoever strikes shows it, with pictures of it or with a jump', () => {
  const { world, around } = yard([0, 0]);
  around.now = 1000;
  world.see(comesTo(9, 8.5, 9.5));
  world.see(comesTo(10, 8.5, 11.5, 'guard'));
  world.see(comesTo(11, 8.5, 13.5, 'bat'));
  const look = () => world.others(around.now).map(({ x, y, object }) => [x, y, object.animated!.flags]);
  assert.deepEqual(look(), [[8, 9, 0], [8, 11, 0], [8, 13, 0]]);
  world.fight(strikes(9, 10, 11, 99));
  around.now += 125;
  const [[x, y, flags], guard, bat] = look() as [[number, number, number], number[], number[]];
  assert.ok(x > 8.25 && Math.abs(y - 9) < 0.01 && flags === 0, 'a rat has no pictures of a strike, and jumps to where it looks');
  assert.deepEqual(guard, [8, 11, 2]);
  assert.ok(bat![0]! > 8.25 && bat![2] === 0, 'nor has a bat, whose pictures of one are those of standing');
  around.now += 700;
  assert.deepEqual(look(), [[8, 9, 0], [8, 11, 0], [8, 13, 0]]);
});

test('numbers show where somebody was hit, and those on the player as their own', () => {
  const { world } = yard([0, 0]);
  world.see(comesTo(9, 8.5, 9.25));
  const shown: object[] = [];
  world.shows = ({ hits }) => void shown.push(...hits);
  world.fight(message<Fight>({ case: 'fight', value: { tick: 3, hits: [
    { by: 7, on: 9, result: Hit_Result.HIT, amount: 3 }, { by: 9, on: 7, result: Hit_Result.MISSED }, { by: 0, on: 7, result: Hit_Result.HIT, amount: 1, damage: 'poison' }, { by: 7, on: 99, result: Hit_Result.HIT, amount: 3 },
  ] } }));
  const at = { level: 0 };
  assert.deepEqual(shown, [
    { ...at, x: 8, y: 8.75, kind: 'damage', value: 3, isOwn: false }, { ...at, x: 10, y: 10, kind: 'miss', value: 0, isOwn: true }, { ...at, x: 10, y: 10, kind: 'damage', value: 1, isOwn: true },
  ]);
});

test('a fight gives its effects to whoever is in it, and a death only shows if it came with a blow', () => {
  const { world, around } = yard([0, 0]);
  const looks = () => world.magic.happened(around.now).map(({ look }) => look).sort();
  for (const id of [9, 10, 11]) world.see(comesTo(id, 8.5, id));
  looks();
  world.fight(message<Fight>({ case: 'fight', value: { tick: 5, hits: [{ by: 7, on: 9, result: Hit_Result.HIT, amount: 3 }, { by: 7, on: 10, result: Hit_Result.HIT, amount: 3 }, { by: 9, on: 7, result: Hit_Result.MISSED }, { by: 7, on: 7, result: Hit_Result.HEALED, amount: 4 }] } }));
  assert.deepEqual(looks(), ['blood', 'blood', 'heal', 'hit-sparks', 'hit-sparks']);
  see(world, { tick: 5, gone: [9, 11] });
  assert.deepEqual(looks(), ['fall'], 'the other one only went away');
  see(world, { tick: 6, gone: [10] });
  assert.deepEqual(looks(), []);
  world.fight(message<Fight>({ case: 'fight', value: { tick: 7, acts: [{ thing: 7, kind: Act_Kind.CAST }, { thing: 99, kind: Act_Kind.CAST }], shots: [{ from: position(0, 4.5, 6.5), to: position(0, 12.5, 6.5), ticks: 10, image: 'bullet.101', animation: 'bullet' }] } }));
  assert.deepEqual(world.magic.happened(around.now).map(({ look, at }) => [look, at]), [['cast', { who: 'self' }]], 'nobody out of sight casts');
  assert.deepEqual([...world.magic.lasting(around.now)].map(({ look }) => look), ['magic-bolt']);
  world.arrived(arrived(0, 10.5, 10.5));
  assert.deepEqual([...world.magic.lasting(around.now)], []);
});

test('a creature that is hit says so for a moment, and one that dies without a corpse stays for a moment as nobody', () => {
  const { world, around } = yard([0, 0]);
  world.use(pack(undefined, RATS));
  world.fill();
  around.now = 1000;
  world.see(comesTo(9, 8.5, 9.5, 'rat_b'));
  world.see(comesTo(10, 8.5, 11.5, 'rat_b'));
  const seen = () => world.others(around.now).map(({ key, who, x, y, health, object }) => ({ key, who, x, y, health, hurts: object.hurts, falls: object.falls }));
  const [first, second] = seen();
  assert.equal(first!.hurts, undefined);
  const hit = (tick: number) => world.fight(message<Fight>({ case: 'fight', value: { tick, hits: [{ by: 7, on: 9, result: Hit_Result.HIT, amount: 3 }, { by: 7, on: 10, result: Hit_Result.MISSED }] } }));
  hit(3);
  assert.deepEqual(seen(), [{ ...first, hurts: true }, second], 'a miss hurts nobody');
  around.now += 300;
  assert.deepEqual(seen(), [first, second]);
  hit(9);
  see(world, { tick: 9, gone: [9, 10] });
  const dead = { ...first, who: undefined, health: undefined, falls: true };
  assert.deepEqual(seen(), [dead], 'the other one only went away');
  around.now += 3400;
  assert.deepEqual(seen(), [dead], 'people fall for 2.7 seconds');
  around.now += 200;
  assert.deepEqual(seen(), []);
  // Without a figure they go at once, as the picture of standing would stay.
  world.see(comesTo(9, 8.5, 9.5));
  seen();
  hit(30);
  see(world, { tick: 30, gone: [9] });
  assert.deepEqual(seen(), []);
  world.see(comesTo(9, 8.5, 9.5, 'rat_b'));
  seen();
  hit(60);
  see(world, { tick: 60, gone: [9] });
  assert.equal(seen().length, 1);
  world.arrived(arrived(0, 10.5, 10.5));
  assert.deepEqual(seen(), [], 'nobody lies in another place');
});

test('a corpse that names a creature with a figure is that creature, for as long as it is there', () => {
  const { world, around } = yard([0, 0]);
  world.use(pack(undefined, RATS));
  world.fill();
  around.now = 1000;
  world.see(comesTo(9, 8.5, 9.5, 'rat_b'));
  const [alive] = world.others(around.now);
  const corpse = (id: number, animation: string, x = 8.5) => ({ id, kind: Thing_Kind.CORPSE, name: 'corpse of a rat', image: 'rat.2', animation, position: position(0, x, 9.5), facing: 64, opens: true });
  world.fight(message<Fight>({ case: 'fight', value: { tick: 3, hits: [{ by: 7, on: 9, result: Hit_Result.HIT, amount: 3 }] } }));
  see(world, { tick: 3, gone: [9], things: [corpse(30, 'rat_b'), corpse(31, 'rat_b', 9.5), corpse(32, 'rat', 11.5)] });
  const lies = () => world.others(around.now).map(({ key, who, x, object }) => [key === alive!.key, who, x, object.falls, world.finds.of(object)?.id]);
  assert.deepEqual(lies(), [[true, undefined, 8, true, 30], [false, undefined, 9, true, 31]], 'whoever died just now goes on as before, and a click means the corpse');
  world.fill();
  // One whose last step got lost lies a little further on, and an old corpse on its tile is not it.
  world.see(comesTo(12, 12.5, 9.5, 'rat_b'));
  see(world, { tick: 40, things: [corpse(33, 'rat_b', 12.5)] });
  const third = world.others(around.now).find(({ who }) => who === 12)!.key;
  world.fight(message<Fight>({ case: 'fight', value: { tick: 50, hits: [{ by: 7, on: 12, result: Hit_Result.HIT, amount: 3 }] } }));
  see(world, { tick: 50, gone: [12], things: [corpse(34, 'rat_b', 12.75)] });
  const lying = world.others(around.now).filter(({ object }) => object.falls);
  assert.deepEqual(lying.filter(({ key }) => key === third).map(({ object }) => world.finds.of(object)?.id), [34]);
  assert.equal(lying.length, 4, 'nobody falls twice');
  see(world, { tick: 51, gone: [33, 34] });
  const drawn = (x: number) => [...tile(world, 0, x, 9)!.objects.values()].map((object) => world.finds.of(object)?.id).filter((id) => id !== undefined);
  assert.deepEqual([drawn(8), drawn(9), drawn(11)], [[], [], [32]], 'only the others have the old picture');
  const key = world.others(around.now)[1]!.key;
  around.now += 60_000;
  see(world, { tick: 1200, things: [{ ...corpse(31, 'rat_b', 9.5), opens: false }] });
  assert.equal(world.others(around.now).find(({ object }) => world.finds.of(object)?.id === 31)?.key, key, 'it is still the same one when it is told of again');
  see(world, { tick: 1201, gone: [30, 31] });
  assert.deepEqual(lies(), []);
});

test('the player looks at whom they strike, also while walking, but only from near', () => {
  const { world, walk, around } = yard([1, 0]);
  const own = () => tile(world, 0, world.state!.player.x, world.state!.player.y)!.objects.get(LayerKind.LIVING)!.animated!.direction;
  Object.assign(world.player!, { foe: 9 });
  walk(100);
  const { x, y } = world.walk.spot;
  world.see(comesTo(9, x / 1024 + 1, y / 1024 - 1));
  world.own(around.now);
  world.fill();
  assert.equal(own(), 3, 'north-east, though they walk east');
  walk(1500);
  world.fill();
  assert.equal(own(), 4, 'far away they look where they go');
});

test('whoever stands still looks where the last enemy was, and not where they walked before', () => {
  const { world, around, walk } = yard([0, 0]);
  world.walk.direction = [127, 0];
  Object.assign(world.player!, { foe: 9 });
  const { x, y } = world.walk.spot;
  world.see(comesTo(9, x / 1024 - 1, y / 1024));
  const own = () => { world.own(around.now); world.fill(); return tile(world, 0, world.state!.player.x, world.state!.player.y)!.objects.get(LayerKind.LIVING)!.animated!.direction; };
  const west = own();
  Object.assign(world.player!, { foe: undefined });
  walk(200);
  assert.deepEqual([west, own()], [8, 8]);
});

test('whoever stands turns to where they shoot, unless they strike somebody', () => {
  const { world, around } = yard([0, 0]);
  const own = () => { world.own(around.now); world.fill(); return tile(world, 0, world.state!.player.x, world.state!.player.y)!.objects.get(LayerKind.LIVING)!.animated!.direction; };
  const { x, y } = world.walk.spot;
  world.see(comesTo(9, x / 1024 + 6, y / 1024));
  const looks = [];
  for (const at of [{ facing: 0 }, { id: 9 }, { id: 5 }]) { world.aims(at); looks.push(own()); }
  assert.deepEqual(looks, [2, 4, 4], 'north, then east to somebody far away, and nowhere for nobody');
  Object.assign(world.player!, { foe: 9 });
  world.see(comesTo(9, x / 1024 + 1, y / 1024));
  world.aims({ facing: 0 });
  assert.equal(own(), 4);
});

test('health and names of those in sight are known, and a picture tells whose it is', () => {
  const { world, around } = yard([0, 0]);
  let told = 0;
  Object.assign(world.player!, { saw: () => (told += 1) });
  world.see(comesTo(9, 8.5, 9.5));
  const { object } = world.others(around.now)[0]!;
  assert.deepEqual([world.who(object), world.being(9)!.health, world.being(9)!.canBeAttacked, [...world.beings()].length], [9, 80, true, 1]);
  world.see(message<Sight>({ case: 'sight', value: { tick: 3, health: [{ id: 9, percent: 5 }] } }));
  assert.deepEqual([world.being(9)!.health, told], [5, 2]);
  assert.equal(world.others(around.now)[0]!.object, object, 'health alone changes no picture');
});

test('whoever is gone is neither drawn nor known any more', () => {
  const { world, around } = yard([0, 0]);
  world.see(comes(2, 9, 8.5, 9.5));
  assert.equal(world.others(around.now).length, 1);
  world.see(goes(3, 9));
  assert.deepEqual(world.others(around.now += 10), []);
  world.positions(walks(4, 9, 8.75, 9.5));
  assert.deepEqual(world.others(around.now += 200), []);
});

test('whoever is put elsewhere, however near, is drawn as somebody new', () => {
  const { world, around } = yard([0, 0]);
  world.see(comes(2, 9, 8.5, 9.5));
  const key = world.others(around.now)[0]!.key;
  around.now = 10_050;
  world.see(message<Sight>({ case: 'sight', value: { tick: 203, moved: [{ id: 9, position: position(0, 11.5, 9.5), facing: 0 }] } }));
  const [there] = world.others(around.now += 100);
  assert.deepEqual([there!.x, there!.key === key], [11, false]);
});

test('positions of an earlier arrival are ignored, and an arrival forgets everybody', () => {
  const { world, around } = yard([0, 0]);
  world.see(comes(2, 9, 8.5, 9.5));
  world.positions(walks(3, 9, 20.5, 9.5, 5));
  assert.equal(world.others(around.now += 300)[0]!.x, 8);
  world.arrived(message<Arrived>({ case: 'arrived', value: { tick: 9, arrival: 2, plane: 'town', chunkTiles: SIZE, ownId: 12, walking: { radius: 0.3, speed: 0.34, maxClimb: 12, thingRadius: 358 }, self: { lastStep: 0, position: position(0, 10.5, 10.5) } } }));
  assert.deepEqual(world.others(around.now += 10), []);
});

test('nobody from the new place shows in the old picture', () => {
  const { world, around } = yard([0, 0]);
  world.see(comes(2, 9, 8.5, 9.5));
  world.own(around.now);
  assert.equal(world.others(around.now).length, 1);
  world.see(moved(28.5, 28.5));
  world.see(comes(3, 10, 27.5, 28.5));
  world.own(around.now += 10);
  assert.deepEqual(world.others(around.now).map(({ x }) => x), [8]);
  world.fill();
  world.own(around.now += 10);
  assert.deepEqual(world.others(around.now).map(({ x }) => x), [8, 27]);
});

test('the ground under somebody in sight is seen as well', () => {
  const { world, all } = start();
  all();
  assert.equal(tile(world, 0, 22, 22), undefined, 'a room never entered');
  world.see(comes(3, 9, 22.5, 22.5));
  world.others(performance.now());
  world.fill();
  assert.ok(tile(world, 0, 22, 22));
  assert.equal(tile(world, 0, 23, 22), undefined);
});

const loose = (id: number, x: number, y: number, more: object = {}) => ({ id, kind: Thing_Kind.ITEM, name: 'gem', image: 'table', position: position(0, x, y), ...more });
const see = (world: World, value: Extract<Parameters<typeof message>[0], { case: 'sight' }>['value']) => world.see(message<Sight>({ case: 'sight', value }));

test('things that lie around are drawn where they lie, above the furniture, and can be found again', () => {
  const { world, all } = start(0, 21.5, 21.5);
  all();
  see(world, { tick: 2, things: [loose(30, 22.75, 22.5, { count: 4, others: 2 }), loose(31, 22.5, 23.5, { kind: Thing_Kind.CHEST, name: 'chest' })] });
  world.fill();
  const on = tile(world, 0, 22, 22)!;
  const drawn = [...on.objects.values()].filter(({ layer }) => [LayerKind.ITEM, LayerKind.ITEM2].some((kind) => kind === layer % 7));
  assert.deepEqual(drawn.map(({ name, off }) => [name, off]), [[undefined, undefined], ['gem (4)', [0.25, 0]]]);
  assert.ok(drawn[0]!.layer < drawn[1]!.layer);
  assert.deepEqual([world.finds.of(drawn[1]!)!.id, world.finds.of(drawn[0]!)], [30, undefined]);
  const [chest] = [...tile(world, 0, 22, 23)!.objects.values()].filter(({ name: what }) => what === 'chest');
  assert.deepEqual([world.fixed(0, 22, 22, drawn[1]!), world.fixed(0, 22, 22, drawn[0]!), world.fixed(0, 22, 23, chest!)], [false, true, true], 'only what can be taken shows behind walls');
  see(world, { tick: 3, tiles: [{ level: 0, x: 3, y: 3, takesAlong: true }] });
  world.fill();
  assert.equal(tile(world, 0, 22, 22), on, 'the same tile again while nothing changes');
  see(world, { tick: 4, gone: [30] });
  world.fill();
  assert.equal(tile(world, 0, 22, 22)!.objects.size, on.objects.size - 1);
  assert.equal(world.finds.get(30), undefined);
});

test('the page hears what is within reach, on the same level', () => {
  const { world, walk } = yard([0, 0]);
  const heard: number[][] = [];
  world.player!.reaches = (found) => heard.push(found.map(({ id }) => id));
  see(world, { tick: 2, things: [loose(30, 11.875, 10.5), loose(31, 10.5, 10.625), loose(32, 13.5, 10.5), loose(33, 10.5, 10.5, { position: position(1, 10.5, 10.5) })] });
  walk(50);
  assert.deepEqual([heard, world.within.map(({ id }) => id)], [[[31, 30]], [31, 30]], 'the nearest first');
  walk(50);
  assert.equal(heard.length, 1, 'nothing is new');
  see(world, { tick: 3, moved: [{ id: 30, position: position(0, 10.5, 13.5) }] });
  walk(50);
  assert.deepEqual([heard.at(-1), world.finds.get(30)!.tile], [[31], { x: 10, y: 13 }], 'it was put elsewhere');
  world.player!.want = () => [127, 0];
  walk(1500);
  assert.deepEqual(heard.at(-1), []);
  assert.ok(heard.some((ids) => ids.includes(32)));
  world.arrived(arrived(0, 10.5, 10.5, 'cave'));
  assert.equal(world.finds.get(32), undefined, 'things do not follow to another plane');
});

test('what is within reach changes with a door, also for somebody who stands', () => {
  const { world, walk } = yard([0, 0]);
  const near = () => { walk(50); return world.within.map(({ id }) => id); };
  see(world, { tick: 2, things: [loose(33, 10.5, 12)], tiles: [{ level: 0, x: 10, y: 11, door: Tile_Door.OPEN }] });
  assert.deepEqual(near(), [33]);
  see(world, { tick: 3, tiles: [{ level: 0, x: 10, y: 11, door: Tile_Door.CLOSED, blocked: true }] });
  assert.deepEqual(near(), []);
  see(world, { tick: 4, tiles: [{ level: 0, x: 10, y: 11, door: Tile_Door.OPEN }] });
  assert.deepEqual(near(), [33]);
});

test('things lie on the ground that one walks on, also above much furniture and on a deck', () => {
  const { world } = yard([0, 0]);
  see(world, { tick: 2, things: [loose(40, 6.5, 6.5)] });
  const under = (floors: Record<number, number>, taken: readonly number[]) => ({
    ...tile(world, 0, 7, 6)!, height: 20,
    objects: new Map([...Object.entries(floors).map(([sub, height]) => [Number(sub) * 7 + LayerKind.FLOOR, height] as const), ...taken.map((layer) => [layer, 0] as const)].map(([layer, height]) => [layer, { layer, height, flags: 0, face: 1 }])),
  });
  const height = (floors: Record<number, number>, taken: readonly number[] = []) => {
    const on = under(floors, taken);
    const gem = [...world.finds.on(on, 0, 6, 6).objects.values()].find(({ name: what }) => what === 'gem')!;
    return [Math.floor(gem.layer / 7), floorOf(on, Math.floor(gem.layer / 7)) + (gem.height ?? 0)];
  };
  assert.deepEqual(height({ 0: 20 }), [0, 20]);
  assert.deepEqual(height({ 0: 20 }, [LayerKind.ITEM, LayerKind.ITEM2]), [1, 20]);
  assert.deepEqual(height({ 0: 20, 1: 60 }), [1, 60], 'on the floor where people walk');
});

test('what lies on a bridge is as high as whoever stands there, on its slopes as well', () => {
  const ROAD = [0, 8, 16, 24, 32, 40, 48, 48, 48, 40, 32, 24, 16, 8, 0];
  const finds = new Finds();
  finds.pack = { still: () => 5, face: () => 5 } as never;
  const tiles = new Map(ROAD.map((height, y) => {
    const objects: MapObject[] = [{ layer: LayerKind.FLOOR, face: 1, flags: 0 }, { layer: LayerKind.FLOOR + 7, face: 3, flags: 0, height }];
    const under: Tile = { height, fog: false, light: [0, 0, 0, 0, 0, 0, 0], local: [0], occluder: { bits: 0, sides: 0, down: 0 }, objects: new Map(objects.map((each) => [each.layer, each])) };
    finds.see({ ...loose(y + 1, 3.5, y + 0.5), count: 1 } as never);
    return [tileKey(3, y), finds.on(under, 0, 3, y)] as const;
  }));
  const world = new FakeWorld();
  const art = { get: (face: number) => ({ texture: { id: face } as never, frame: { x: 0, y: 0, width: 48, height: 23 } }), loading: () => false, outline: () => undefined, pieces: () => undefined, name: () => 'x' };
  const scene = new Scene(world as unknown as Tilewright, art, [], new Cover(), new Mason((id) => ({ id }) as never));
  const state: MapState = {
    generation: 1, info: { name: '', music: '', weather: '', region: '', regionId: '', path: '' }, width: 17, height: 17,
    player: { x: 3, y: 0, level: 0, subLayer: 0 }, position: [3, 0], levels: new Map([[0, tiles]]),
  };
  scene.apply({ state, reset: true, changed: new Map(), hits: [] }, new Set(), 0);
  world.submit();
  const gems = [...world.objects.values()].filter((each) => each['texture'].id === 5);
  assert.equal(gems.length, ROAD.length);
  for (const { id, surface, tile: [, y] } of gems) assert.deepEqual([surface, scene.stand(id)!.foot.height], [1, scene.spot(3, y, 0).height], `in row ${y}`);
});

test('nothing can be reached past something solid', () => {
  const at = (x: number, y: number) => ({ level: 0, x: x * 1024, y: y * 1024 });
  const wall = (x: number) => ({ solid: x === 5, height: 0, radius: 0 });
  const reach = (from: number, to: number, y = 0.5) => canReach(at(from, 0.5), { at: at(to, y), tile: { x: Math.floor(to), y: 0 } }, wall);
  assert.deepEqual([reach(3.5, 4.5), reach(4.8, 6.2), reach(4.5, 5.5), reach(5.5, 6.5), reach(3, 4.6)], [true, false, true, true, false]);
});

test('a slower character is told by the server and foreseen by the page', () => {
  const { world } = yard([1, 0]);
  assert.equal(world.walkable!.speed, 4);
  see(world, { tick: 2, speed: { fromStep: 1, speed: 2 } });
  assert.equal(world.walkable!.speed, 2);
});

// What flies.
test('an arrow flies from one to the other and is gone, turned along its way', () => {
  const { world, around } = yard([0, 0]);
  const flying = () => world.others(around.now).filter(({ flies }) => flies !== undefined);
  world.fight(message<Fight>({ case: 'fight', value: { tick: 3, shots: [
    { from: position(0, 4.5, 6.5), to: position(0, 12.5, 6.5), ticks: 10, animation: 'rat' }, { from: position(0, 4.5, 6.5), to: position(0, 4.5, 2.5), ticks: 5, image: 'slime.1' },
  ] } }));
  assert.deepEqual(flying().map(({ level, x, y, who, object }) => [level, x, y, who, object.animated?.direction]), [[0, 4, 6, undefined, 4], [0, 4, 6, undefined, undefined]]);
  const keys = flying().map(({ key }) => key);
  assert.equal(new Set(keys).size, 2);
  assert.ok(keys.every((key) => key >= 2 ** 40), 'none has the key of a person');
  around.now += 125;
  assert.deepEqual(flying().map(({ x, y }) => [x, y]), [[6, 6], [4, 4]]);
  around.now += 125;
  assert.deepEqual(flying().map(({ x, y, key }) => [x, y, key]), [[8, 6, keys[0]]], 'the shorter one has arrived');
  around.now += 250;
  assert.deepEqual(flying(), []);
});

test('nobody jumps forward to shoot or cast, and nothing flies on in a new place', () => {
  const { world, around } = yard([0, 0]);
  around.now = 1000;
  world.see(comesTo(9, 8.5, 9.5));
  world.see(comesTo(10, 8.5, 11.5, 'guard'));
  const people = () => world.others(around.now).filter(({ flies }) => flies === undefined).map(({ x, y, object }) => [x, y, object.animated!.flags]);
  people();
  world.fight(message<Fight>({ case: 'fight', value: { tick: 3, acts: [{ thing: 9, kind: Act_Kind.SHOOT }, { thing: 10, kind: Act_Kind.CAST }], shots: [{ from: position(0, 4.5, 6.5), to: position(0, 12.5, 6.5), ticks: 200, animation: 'rat' }] } }));
  around.now += 125;
  assert.deepEqual(people(), [[8, 9, 0], [8, 11, 2]], 'only one with pictures of a strike shows them');
  assert.equal(world.shot, -Infinity, 'the player did not shoot');
  world.fight(message<Fight>({ case: 'fight', value: { tick: 3, acts: [{ thing: world.id, kind: Act_Kind.SHOOT }] } }));
  assert.equal(world.shot, around.now);
  world.arrived(arrived(0, 10.5, 10.5));
  world.fill();
  assert.deepEqual(world.others(around.now), []);
});

/** A calendar at noon, and rain on the made-up town from the first tick on. */
function rains(world: World, rain = 60): void {
  const months = Array.from({ length: 12 }, (_, at) => ({ name: `Month ${at + 1}`, season: 'Some season', temperature: 5 }));
  world.climate.calendar(message<Calendar>({ case: 'calendar', value: { dayTicks: 90_000, midnight: -45_000, day: 3, month: 2, year: 4, months } }));
  world.climate.weather(message<Weather>({ case: 'weather', value: { areas: [{ area: 'town', start: { ground: { tick: 0 } }, lines: [{ kind: WeatherLine_Kind.RAIN, points: [{ tick: 0, strength: rain }] }] }] } }));
}

test('rain falls on streets and roofs, not in houses, and sounds duller there', () => {
  const { world, all } = start();
  rains(world);
  assert.equal(world.skies(performance.now()), undefined, 'nothing is known of a place on its way');
  assert.equal(world.time.clouds, 0);
  all();
  const climes = world.skies(performance.now())!;
  assert.equal(climes.air(0, 10, 10)!.rain, 60);
  assert.deepEqual([climes.isDry(0, 10, 10), climes.isDry(0, 23, 23), climes.isDry(1, 23, 23)], [false, true, false]);
  assert.deepEqual([world.heard()!.air.rain, world.heard()!.isInside], [60, false]);
  assert.deepEqual(world.today() && [world.today()!.day, world.today()!.month, world.today()!.year], [3, 'Month 2', 4]);
  assert.equal(world.time.clouds, 1);
  const inside = start(0, 23.5, 23.5);
  rains(inside.world);
  inside.all();
  assert.equal(inside.world.heard()!.isInside, true);
});

test('the sky does not begin clear while the weather is on its way', () => {
  const { world, all } = start();
  const months = Array.from({ length: 12 }, () => ({ name: 'Month', season: 'Season', temperature: 5 }));
  world.climate.calendar(message<Calendar>({ case: 'calendar', value: { dayTicks: 90_000, midnight: -45_000, day: 3, month: 2, year: 4, months } }));
  all();
  assert.equal(world.time.clouds, 0);
  rains(world);
  assert.equal(world.time.clouds, 1);
});

test('open land without an area stays dry, also beside one with rain', () => {
  const { world, deliver } = start();
  rains(world);
  world.list(LIST);
  world.use(pack());
  deliver(1, piece((x) => ({ ground: GRASS, zone: x < 12 ? 1 : 3 })));
  deliver(2, piece(() => undefined));
  world.fill();
  const climes = world.skies(performance.now())!;
  assert.deepEqual([climes.isDry(0, 11, 10), climes.isDry(0, 12, 10)], [false, true]);
});

test('fog in a cave says nothing of what the player has not seen', () => {
  const dry = (hasRoom: boolean) => {
    const { world, deliver } = start();
    world.climate.calendar(message<Calendar>({ case: 'calendar', value: { dayTicks: 90_000, midnight: 0, day: 1, month: 1, year: 1, months: [{ name: 'Month', season: 'Season', temperature: 5 }] } }));
    world.climate.weather(message<Weather>({ case: 'weather', value: { areas: [{ area: 'town', start: { isInsideToo: true, ground: { tick: 0 } }, lines: [{ kind: WeatherLine_Kind.FOG, points: [{ tick: 0, strength: 60 }] }] }] } }));
    world.list(LIST);
    world.use(pack());
    // Behind a wall there is another room, or rock.
    const cave = piece((x) => (x > 14 && !hasRoom ? undefined : { ground: GRASS, zone: 2, things: x === 14 ? [WALL] : [] }));
    deliver(1, { ...cave, zones: cave.zones.map(() => cave.zones[1]!) });
    deliver(2, piece(() => undefined));
    const known = world.fill()!.state.levels.get(0)!;
    const climes = world.skies(performance.now())!;
    assert.equal(known.has(tileKey(20, 10)), false);
    return Array.from({ length: 32 * 32 }, (_, at) => climes.isDry(0, at % 32, at >> 5));
  };
  assert.deepEqual(dry(true), dry(false));
  assert.equal(dry(true)[10 * 32 + 20], false, 'or the squares of fog would change with each step');
  assert.equal(dry(true)[10 * 32 + 10], false, 'there is fog where the player is, under a roof too');
});

test('a roof on the level of its floor keeps the floor dry', () => {
  const atlas = atlasOf({ a: piece((x) => (x === 1 ? { ground: GRASS, things: [ROOF] } : x === 2 ? { things: [ROOF] } : { ground: GRASS })) }, [[0, 0, 0, 'a']]);
  assert.deepEqual([0, 1, 2].map((x) => atlas.isUnderSky(0, x, 0)), [true, false, true]);
});

/** Fog over the made-up town, and snow so deep, which do something there. */
function winter(world: World, fog: number, snow = 0, more = {}): void {
  const months = Array.from({ length: 12 }, () => ({ name: 'Month', season: 'Season', temperature: -20 }));
  world.climate.calendar(message<Calendar>({ case: 'calendar', value: { dayTicks: 90_000, midnight: -45_000, day: 3, month: 2, year: 4, months } }));
  world.climate.weather(message<Weather>({ case: 'weather', value: { areas: [{ area: 'town', start: { ground: { tick: 0, snow }, snowSlows: true, limitsSight: true, ...more }, lines: [{ kind: WeatherLine_Kind.FOG, points: [{ tick: 0, strength: fog }] }] }] } }));
}

test('thick fog hides what is further away, and lets it be seen again', () => {
  const around = { now: 0 };
  const { world, all } = start(0, 10.5, 10.5, around);
  winter(world, 100);
  all();
  const lit = (x: number) => world.state!.levels.get(0)!.get(tileKey(x, 10))?.fog === false;
  assert.deepEqual([lit(19), lit(20)], [true, false], 'nine tiles, by the rule of the server, in the first picture already');
  world.own(around.now);
  assert.deepEqual(world.sight(around.now), { tiles: 9, thick: 1 });
  // It lifts, although nobody moves and nothing is said about any tile.
  winter(world, 40);
  around.now += 300;
  world.own(around.now);
  assert.ok(world.fill());
  assert.equal(lit(20), true);
  assert.equal(world.sight(around.now), undefined);
});

test('from a house one sees all of the room, but not far into the fog', () => {
  const around = { now: 0 };
  const { world, all } = start(0, 23.5, 23.5, around);
  winter(world, 100, 90_000);
  all();
  assert.deepEqual(world.strain, { isOutside: false, isHarsh: false, snow: 0, sight: 18 });
  assert.deepEqual(world.sight(around.now), { tiles: 9, thick: 0.5 });
});

test('fog hides whoever is outside in it from a house too', () => {
  const { world, deliver } = start(0, 10.5, 10.5);
  winter(world, 100);
  world.list(LIST);
  world.use(pack());
  // The player stands under a roof, and there is nothing in between.
  deliver(1, piece((x) => ({ ground: GRASS, ...((x <= 10 || x === 22) && { things: [ROOF] }) })));
  deliver(2, piece(() => undefined));
  world.fill();
  const lit = (x: number) => tile(world, 0, x, 10)?.fog === false;
  assert.deepEqual([world.strain.isOutside, lit(1), lit(19), lit(20), lit(22)], [false, true, true, false, true], 'but nobody under another roof');
});

test('the weather is felt while the world is drawn, a few times a second', () => {
  const around = { now: 0 };
  const { world, all } = start(0, 10.5, 10.5, around);
  let felt = 0;
  world.player = { want: () => undefined, locked() {}, jumped() {}, reaches() {}, feels: () => { felt += 1; } };
  all();
  for (; around.now < 1000; around.now += 10) world.own(around.now);
  assert.equal(felt, 4);
});

test('one is told how much slower the snow makes on the ground under the feet', () => {
  const on = (kind: string) => {
    const { world, deliver } = start();
    winter(world, 0, 90_000);
    world.list(LIST);
    world.use(pack());
    deliver(1, piece(() => ({ ground: { fields: { image: 'grass', weather_ground: 'soil' } }, things: kind === '' ? [] : [{ layer: 'floor', tag: 'ground', subLayer: 1, fields: { image: 'grass', weather_ground: kind } }] })));
    deliver(2, piece(() => undefined));
    world.fill();
    return world.strain;
  };
  assert.deepEqual(on(''), { isOutside: true, isHarsh: true, snow: 25, sight: 18 });
  assert.equal(on('hard').snow, 10, 'what lies on top counts');
  assert.equal(on('path').snow, 0);
});

test('a server without a calendar has noon, no date and no weather', () => {
  const { world, all } = start();
  all();
  assert.deepEqual([world.time.hour, world.time.clouds, world.today(), world.heard()], [12, undefined, undefined, undefined]);
  assert.equal(world.skies(performance.now())!.air(0, 10, 10)!.rain, 0);
  assert.deepEqual(world.flashes(performance.now()), []);
});

test('lightning shows where the player sees the tile, and lights the sky otherwise', () => {
  const { world, all } = start();
  rains(world);
  all();
  world.see(moved(10.5, 10.5));
  const strike = (x: number, y: number) => {
    world.climate.lightning(message<Lightning>({ case: 'lightning', value: { tick: 1, area: 'town', tile: { arrival: 1, level: 0, x, y } } }));
    return world.flashes(performance.now() + 1000);
  };
  const [near] = strike(12, 12);
  assert.deepEqual([near!.light, near!.at && [near!.at.x, near!.at.y]], [1, [12, 12]]);
  const [hidden] = strike(23, 23);
  assert.equal(hidden!.at, undefined, 'nothing gives away what is not known');
  assert.deepEqual(world.flashes(performance.now() + 1000), [], 'each once');
});

test('a grown person of the world who is dressed like a player falls where they stood, and their corpse is themselves', () => {
  const { world, around } = yard([0, 0]);
  world.use(pack(undefined, ADULTS));
  world.fill();
  around.now = 1000;
  world.see(comesTo(9, 8.5, 9.5, 'guard'));
  const seen = () => world.others(around.now).map(({ object }) => object.falls ?? false);
  assert.deepEqual(seen(), [false]);
  world.fight(message<Fight>({ case: 'fight', value: { tick: 9, hits: [{ by: 7, on: 9, result: Hit_Result.HIT, amount: 3 }] } }));
  const [alive] = world.others(around.now);
  const corpse = { id: 30, kind: Thing_Kind.CORPSE, name: 'corpse of a guard', image: 'corpse.1', animation: 'guard', position: position(0, 8.5, 9.5), facing: 64, opens: true };
  see(world, { tick: 9, gone: [9], things: [corpse] });
  const [dead, ...more] = world.others(around.now);
  assert.deepEqual([dead!.key, dead!.x, dead!.y, dead!.object.falls, world.finds.of(dead!.object)?.id, more.length], [alive!.key, alive!.x, alive!.y, true, 30, 0]);
  around.now += 60_000;
  assert.deepEqual(seen(), [true], 'for as long as the corpse is there');
  see(world, { tick: 1300, gone: [30] });
  assert.deepEqual(seen(), []);
});

test('a spell is told from a blow, for everybody, and each from the last', () => {
  const { world, around } = yard([0, 0]);
  around.now = 1000;
  world.see(sight({ things: [wearer(8, { animation: 'guard' }), { ...wearer(world.id, { animation: 'guard' }), position: position(0, 10.5, 10.5) }] }));
  const act = (kind: Act_Kind) => world.fight(message<Fight>({ case: 'fight', value: { tick: 3, acts: [8, world.id].map((thing) => ({ thing, kind })) } }));
  const casts = () => {
    world.own(around.now);
    world.fill();
    const own = [...world.state!.levels.get(0)!.values()].map(({ objects }) => objects.get(LayerKind.LIVING)).find(Boolean);
    return [world.others(around.now)[0]!.object.casts, own?.casts];
  };
  assert.deepEqual(casts(), [undefined, undefined]);
  world.knowsSpells = () => true;
  act(Act_Kind.CAST);
  assert.deepEqual(casts(), [1000, 1000]);
  around.now += 100;
  act(Act_Kind.CAST);
  assert.deepEqual(casts(), [1100, 1100]);
  around.now += 100;
  act(Act_Kind.STRIKE);
  assert.deepEqual(casts(), [undefined, 0], 'it knows spells');
});
