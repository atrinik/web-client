import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeServer, encodeServer, type Arrived, type Pieces as List, type Sight } from '@atrinik/play-protocol';
import type { Piece } from '@seraphinastudios/tilewright-pack/piece';
import { Atlas, showsFrom } from '../../src/atrinik/atlas.ts';
import { World, type Stock } from '../../src/atrinik/world.ts';
import { LayerKind, tileKey } from '../../src/world/map.ts';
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
const moved = (x: number, y: number, facing = 0) => message<Sight>({ case: 'sight', value: { things: [{ id: 7, position: position(0, x, y), facing }] } });
const LIST = message<List>({ case: 'pieces', value: { chunks: [{ level: 0, x: 0, y: 0, names: [name(1)] }, { level: 1, x: 0, y: 0, names: [name(2)] }] } });

function start(level = 0, x = 10.5, y = 10.5) {
  const known = new Map<string, Piece>();
  let wanted: readonly string[] = [];
  const stock: Stock = { want: (names) => (wanted = names), get: (key) => known.get(key), settled: (key) => known.has(key), all: () => known, adopt: (before) => { for (const [key, value] of before.all()) known.set(key, value); }, stop() {} };
  const world = new World(stock);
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
  const update = world.fill()!;
  assert.deepEqual(update.state.player, { x: 11, y: 10, level: 0, subLayer: 0, off: [-0.25, 0] });
  const own = tile(world, 0, 11, 10)!.objects.get(LayerKind.LIVING)!;
  assert.deepEqual([own.animated!.direction, own.off], [4, [-0.25, 0]], 'a quarter of a turn from north is east, the fourth');
  assert.equal(tile(world, 0, 10, 10)!.objects.has(LayerKind.LIVING), false);
  assert.ok([...update.changed.get(0)!].length < 200, 'only what differs is told');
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

test('other players and what moves is not drawn yet', () => {
  const { world, all } = start();
  all();
  world.see(message<Sight>({ case: 'sight', value: { things: [{ id: 9, position: position(0, 12, 12), facing: 0 }] } }));
  assert.equal(world.fill(), undefined);
});
