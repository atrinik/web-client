import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Grid } from '../../src/world/grid.ts';
import { tileKey, tileX, tileY, type MapUpdate, type Tile } from '../../src/world/map.ts';
import { VIEW_SIZE } from '../../src/classic/session.ts';
import { MapDecoder } from '../../src/classic/world/map.ts';

/** Builds packet bytes; unlike PacketWriter it has no frame and no size limit. */
class Bytes {
  readonly out: number[] = [];
  u8(...values: number[]): this { for (const value of values) this.out.push(value & 255); return this; }
  u16(...values: number[]): this { for (const value of values) this.u8(value >> 8, value); return this; }
  u32(value: number): this { return this.u16(value >>> 16, value); }
  text(value: string): this { return this.u8(...Buffer.from(value), 0); }
  add(other: Bytes): this { for (const value of other.out) this.out.push(value); return this; }
  done(): Uint8Array { return Uint8Array.from(this.out); }
}
const bytes = () => new Bytes();
type Levels = Record<number, Bytes>;

const levels = (all: Levels) => {
  const out = bytes().u8(Object.keys(all).length);
  for (const [depth, body] of Object.entries(all)) out.u8(Number(depth)).u32(body.out.length).add(body);
  return out;
};
const meta = (path = '/town') => bytes().text('Town').text('song').text('').u8(0, 0).text('r').text('Region').text(path);
const fresh = (all: Levels, { at = [10, 10], parts = 0, side = 24, path = '/town' } = {}) =>
  bytes().u8(1).add(meta(path)).u8(side, side, at[0]!, at[1]!, 0).u16(parts).add(levels(all)).done();
const same = (x: number, y: number, all: Levels, parts = 0) => bytes().u8(0, x, y, 0).u16(parts).add(levels(all)).done();
const connected = (side: number, shift: number[], x: number, y: number, all: Levels, path = '/town') =>
  bytes().u8(2).add(meta(path)).u8(side, ...shift, x, y, 0).u16(0).add(levels(all)).done();
const part = (sequence: number, x: number, y: number, all: Levels) => bytes().u8(3, x, y, 0).u16(sequence).add(levels(all)).done();

const word = (x: number, y: number, mask = 0) => (x << 11) | (y << 6) | mask;
/** A tile holding only faces, by layer. */
const tile = (x: number, y: number, faces: Record<number, number> = { 0: 7 }) => {
  const out = bytes().u16(word(x, y)).u8(Object.keys(faces).length);
  for (const [layer, face] of Object.entries(faces)) out.u8(Number(layer)).u16(face).u8(0, 0);
  return out.u8(0);
};
const clear = (x: number, y: number, hard = false) => bytes().u16(word(x, y, hard ? 18 : 2));

const start = (all: Levels = { 0: tile(8, 8) }, options = {}) => {
  const map = new MapDecoder(17, 17);
  return { map, first: map.read(fresh(all, options)) };
};
/** The key of a tile by its place in the keyOf view, whose corner is tile (2, 2) of the map. */
const keyOf = (x: number, y: number) => tileKey(x + 2, y + 2);
const at = (update: MapUpdate | undefined, x: number, y: number, level = 0): Tile | undefined =>
  update?.state.levels.get(level)?.get(keyOf(x, y));
const faces = (found: Tile | undefined) => Object.fromEntries([...(found?.objects ?? [])].map(([layer, object]) => [layer, object.face]));

test('tile keys go both ways', () => {
  for (const [x, y] of [[0, 0], [-5, 9], [900, -900], [-1, -1]] as const) assert.deepEqual([tileX(tileKey(x, y)), tileY(tileKey(x, y))], [x, y]);
});

test('reads a new map', () => {
  const { first } = start({ 0: tile(8, 8, { 0: 7, 5: 9 }), 1: tile(3, 4) });
  assert.equal(first!.reset, true);
  assert.deepEqual(first!.state.info, { name: 'Town', music: 'song', weather: '', region: 'Region', regionId: 'r', path: '/town' });
  assert.deepEqual(first!.state.player, { x: 10, y: 10, level: 0, subLayer: 0 });
  assert.deepEqual(first!.state.position, [10, 10]);
  assert.deepEqual(faces(at(first, 8, 8)), { 0: 7, 5: 9 });
  assert.deepEqual(faces(at(first, 3, 4, 1)), { 0: 7 });
  assert.deepEqual([...first!.changed].map(([level, keys]) => [level, [...keys]]), [[0, [keyOf(8, 8)]], [1, [keyOf(3, 4)]]]);
});

test('knows the level of the open ground by the name of the map', () => {
  // A game may begin upstairs, and its levels count from there.
  const { map, first } = start({ 0: tile(8, 8) }, { path: '/isles/world_6_44_1' });
  assert.deepEqual([first!.state.player.level, first!.state.ground], [0, -1]);
  const ways = [[10, -1, '/isles/world_6_44', -1], [10, -1, '/isles/world_6_44_-1', -1], [9, 1, '/isles/world_6_44', -1], [3, 0, '/isles/world_7_44', -1]] as const;
  for (const [side, up, path, ground] of ways) assert.equal(map.read(connected(side, [0, 0, up], 10, 10, { 0: tile(8, 8) }, path))!.state.ground, ground, path);
  for (const path of ['/town', '/isles/world_6_44', '/isles/rooms_12', '']) assert.equal(start({ 0: tile(8, 8) }, { path }).first!.state.ground, 0, path);
});

test('reads every field of a tile and an object', () => {
  const body = bytes().u16(word(2, 3, 0x2d)).u16(-40).u8(0).u16(2048).u16(-1, 0, 0, 0, 0, 5).u8(2)
    .u8(5).u16(300).u8(6, 0xff).u8(2).text('Orc').text('ff0000').u8(4, 3, 1, 6).u16(-4).u16(8)
    .u32(0xfff).u8(128).u16(-90).u16(-150, 80).u32(77).u8(1).u8(60).text('00ff00').u8(2).u8(-3, 0, 0, 0, 0)
    .u8(11).u16(12).u8(0, 0x80).u32(0x800).u8(6, 1, 255, 128, 0)
    .u8(0x1b).u8(0b101).u16(1, 1, 1, 2, 2, 2).u8(2, 0, 1).u16(12).u8(6, 2).u16(0).u8(2, 0x1f, 0xa3).u16(0x3f0f, 0x4321).u8(9);
  const { first } = start({ 0: body });
  const found = at(first, 2, 3)!;
  assert.equal(found.height, -40);
  assert.deepEqual(found.light, [2048, -1, 0, 0, 0, 0, 5]);
  assert.deepEqual(found.local, [0x1f, 0xa3]);
  assert.deepEqual(found.occluder, { bits: 0x3f0f, sides: 0x4321, down: 9 });
  assert.deepEqual(found.objects.get(5), {
    layer: 5, face: 300, flags: 6, part: 2, name: 'Orc', nameColor: 'ff0000',
    animated: { speed: 4, direction: 3, flags: 1, state: 6 }, height: -4, infravision: true, align: 8, double: true,
    alpha: 128, rotate: -90, zoom: [-150, 80], target: { id: 77, friend: true }, health: 60, priority: true, secondPass: true,
    glow: { color: '00ff00', speed: 2 }, roof: true, door: true, exit: true, emitter: { radius: -3, flicker: false, color: [0, 0, 0] },
  });
  assert.deepEqual(found.objects.get(11)?.emitter, { radius: 6, flicker: true, color: [255, 128, 0] });
  assert.deepEqual(first!.hits, [{ x: 4, y: 5, level: 0, subLayer: 0, kind: 'damage', value: 12 }, { x: 4, y: 5, level: 0, subLayer: 6, kind: 'kill', value: 0 }]);
});

test('a delta changes only what it names, and never an earlier state', () => {
  const { map, first } = start({ 0: tile(8, 8, { 0: 7, 4: 8 }) });
  const next = map.read(same(10, 10, { 0: bytes().u16(word(8, 8, 4)).u16(99).u8(2).u8(255, 4).u8(5).u16(20).u8(0, 0).u8(0) }));
  assert.deepEqual(faces(at(next, 8, 8)), { 0: 7, 5: 20 });
  assert.equal(at(next, 8, 8)!.light[0], 99);
  assert.deepEqual(faces(at(first, 8, 8)), { 0: 7, 4: 8 });
  assert.equal(next!.reset, false);
});

test('walking keeps coordinates and remembers what leaves the view', () => {
  const { map } = start({ 0: tile(0, 8, { 0: 7, 4: 8, 5: 9 }).add(tile(8, 8)) });
  const next = map.read(same(11, 10, { 0: tile(16, 8, { 0: 70 }) }));
  assert.equal(next!.state.player.x, 11);
  assert.deepEqual(faces(at(next, 17, 8)), { 0: 70 });
  assert.deepEqual(faces(at(next, 0, 8)), { 0: 7, 4: 8 }, 'a creature is not remembered');
  assert.equal(at(next, 0, 8)!.fog, true);
  const back = map.read(same(10, 10, { 0: tile(0, 8, { 0: 71 }) }));
  assert.deepEqual(faces(at(back, 0, 8)), { 0: 71 }, 'a tile that returns is sent whole');
  assert.equal(at(back, 0, 8)!.fog, false);
  const far = map.read(same(80, 10, { 0: bytes() }));
  assert.equal(at(far, 0, 8), undefined);
  assert.ok(far!.changed.get(0)!.has(keyOf(0, 8)));
});

test('a lamp on a wall is remembered with it, one on a creature is not', () => {
  const lamp = (layer: number) => bytes().u8(layer).u16(9).u8(0, 0x80).u32(0x800).u8(5, 0, 255, 128, 0);
  const { map } = start({ 0: bytes().u16(word(3, 3)).u8(2).add(lamp(4)).add(lamp(5)).u8(0) });
  const next = map.read(same(10, 10, { 0: clear(3, 3) }));
  const lamps = (update: MapUpdate | undefined) => [...at(update, 3, 3)!.objects.values()].map(({ layer, emitter }) => [layer, emitter?.radius]);
  assert.deepEqual(lamps(next), [[4, 5]]);
  // Out of sight the same wall comes without its lamp; another wall has none.
  const covered = (face: number) => bytes().u16(word(3, 3, 32)).u8(1).u8(1).u8(4).u16(face).u8(0, 0).u8(0);
  assert.deepEqual(lamps(map.read(same(10, 10, { 0: covered(9) }))), [[4, 5]]);
  assert.deepEqual(lamps(map.read(same(10, 10, { 0: covered(10) }))), [[4, undefined]]);
  // It went out meanwhile: the server, which sent no lamp, only says that the wall is in sight again.
  const relit = start({ 0: bytes().u16(word(3, 3)).u8(1).add(lamp(4)).u8(0) }).map;
  assert.deepEqual(lamps(relit.read(same(10, 10, { 0: covered(9) }))), [[4, 5]]);
  assert.deepEqual(lamps(relit.read(same(10, 10, { 0: bytes().u16(word(3, 3, 32)).u8(0).u8(0).u8(0) }))), [[4, undefined]]);
});

test('a neighbouring map and another level keep the coordinates running', () => {
  const { map } = start({ 0: tile(8, 8), 1: tile(8, 8, { 0: 5 }) });
  const east = map.read(connected(2, [1, 0, 0], 0, 10, { 0: tile(8, 8, { 0: 50 }), 1: bytes() }));
  assert.deepEqual([east!.reset, east!.state.player.x], [false, 11]);
  assert.deepEqual(faces(at(east, 9, 8)), { 0: 50 });
  assert.deepEqual(faces(at(east, 8, 8)), { 0: 7 });
  const walked = map.read(same(1, 10, { 0: bytes(), 1: bytes() }));
  assert.equal(walked!.state.player.x, 12, 'positions count on the new map');
  const up = map.read(connected(9, [0, 0, 1], 1, 10, { 0: bytes(), [-1]: bytes() }));
  assert.equal(up!.state.player.level, 1);
  assert.deepEqual(faces(at(up, 8, 8, 1)), { 0: 5 });
  assert.deepEqual(faces(at(up, 9, 8, 0)), { 0: 50 });
  const gone = map.read(same(1, 10, { 0: bytes() }));
  assert.deepEqual([...gone!.state.levels.keys()], [1]);
  assert.ok(gone!.changed.has(0));
});

test('the world counts from the first tile of the map where it begins, wherever somebody logs in', () => {
  const place = ({ state: { player, position } }: MapUpdate) => [player.x - position[0], player.y - position[1]];
  for (const at of [[10, 10], [0, 23], [5, 0]]) {
    const { map, first } = start({ 0: tile(8, 8) }, { at });
    assert.deepEqual(place(first!), [0, 0], `${at}`);
    assert.deepEqual(place(map.read(same(at[0]! + 1, at[1]!, { 0: bytes() }))!), [0, 0], 'nor does it shift with a step');
  }
  const { map } = start({ 0: tile(8, 8) }, { at: [23, 10] });
  assert.deepEqual(place(map.read(connected(2, [1, 0, 0], 0, 10, { 0: bytes() }))!), [24, 0], 'the next map goes on');
  assert.deepEqual(place(map.read(fresh({ 0: tile(8, 8) }, { at: [3, 4] }))!), [0, 0], 'another map begins again');
});

test('clears', () => {
  const { map } = start({ 0: tile(1, 1, { 0: 7, 1: 6, 2: 5, 4: 4, 6: 3, 12: 9 }).add(tile(2, 2)) });
  const next = map.read(same(10, 10, { 0: clear(1, 1).add(clear(2, 2, true)).add(clear(3, 3)) }));
  assert.deepEqual(faces(at(next, 1, 1)), { 0: 7, 1: 6, 4: 4 });
  assert.equal(at(next, 1, 1)!.fog, true);
  assert.equal(at(next, 2, 2), undefined);
  assert.equal(at(next, 3, 3), undefined);
  const seen = map.read(same(10, 10, { 0: bytes().u16(word(1, 1, 32)).u8(0).u8(0, 0) }));
  assert.equal(at(seen, 1, 1)!.fog, false);
});

test('an update in parts shows with its last part', () => {
  const { map, first } = start({ 0: tile(8, 8), 1: bytes() }, { parts: 2 });
  assert.equal(first, undefined);
  assert.equal(map.state, undefined);
  assert.equal(map.read(part(1, 10, 10, { 1: tile(1, 1) })), undefined);
  const whole = map.read(part(2, 10, 10, { 0: tile(2, 2), 1: tile(3, 3) }));
  assert.deepEqual([...whole!.state.levels].map(([, tiles]) => tiles.size), [2, 2]);
  assert.equal(whole!.reset, true);
});

test('refuses parts out of turn', () => {
  const wrong: [string, Uint8Array][] = [
    ['sequence', part(2, 10, 10, { 0: tile(1, 1) })], ['player', part(1, 11, 10, { 0: tile(1, 1) })],
    ['level', part(1, 10, 10, { 2: tile(1, 1) })], ['empty', part(1, 10, 10, { 0: bytes() })],
  ];
  for (const [name, packet] of wrong) {
    const { map } = start({ 0: tile(8, 8) }, { parts: 2 });
    assert.throws(() => map.read(packet), { name: 'ProtocolError' }, name);
    assert.throws(() => map.read(part(1, 10, 10, { 0: tile(1, 1) })), /unexpected/, `${name}: the update is over`);
  }
  assert.throws(() => start().map.read(part(1, 10, 10, { 0: tile(1, 1) })), /unexpected/);
});

test('refuses malformed packets and keeps the state', () => {
  const object = (more: (out: Bytes) => Bytes, flags = 0x80) => more(bytes().u16(word(1, 1)).u8(1).u8(5).u16(1).u8(0, flags)).u8(0);
  const extra = (flag: number, ...rest: number[]) => bytes().u16(word(1, 1)).u8(0).u8(flag, ...rest);
  const emitter = (...values: number[]) => object((out) => out.u32(0x800).u8(...values));
  const bad: Record<string, Bytes> = {
    'outside the view': tile(17, 1), 'clear with content': bytes().u16(word(1, 1, 3)), 'hard clear alone': bytes().u16(word(1, 1, 16)),
    fog: bytes().u16(word(1, 1, 32)).u8(2).u8(0, 0), layers: bytes().u16(word(1, 1)).u8(50), 'layer 49': tile(1, 1, { 49: 1 }),
    'layer twice': bytes().u16(word(1, 1)).u8(2).u8(0).u16(1).u8(0, 0).u8(255, 0).u8(0), 'animation flags': object((out) => out.u8(1, 1, 16), 4),
    'unknown object flags': object((out) => out.u32(0x1000)), friend: object((out) => out.u32(8).u32(1).u8(2)), health: object((out) => out.u32(16).u8(101)),
    'no radius': emitter(0, 0, 1, 1, 1), 'coloured darkness': emitter(-1, 0, 1, 0, 0), 'flickering darkness': emitter(-1, 1, 0, 0, 0), 'emitter flags': emitter(1, 2, 0, 0, 0),
    'tile flags 4': extra(4), 'tile flags 32': extra(32), 'light bitmap': extra(2, 128), 'no local light': extra(8, 0), '8 local lights': extra(8, 8, 0, 0, 0, 0, 0, 0, 0, 0),
    'local light -16': extra(8, 1, 16), 'local light bit 6': extra(8, 1, 64), 'occluder bits': extra(16, 0x40, 0, 0, 0, 0), 'occluder down': extra(16, 0, 0, 0, 0, 16),
    'hit kind': extra(1, 1, 0, 3, 0, 0), 'hit twice': extra(1, 2, 0, 1, 0, 0, 0, 1, 0, 0),
  };
  const { map, first } = start();
  for (const [name, body] of Object.entries(bad)) assert.throws(() => map.read(same(11, 11, { 0: body })), { name: 'ProtocolError' }, name);
  const headers: Record<string, Uint8Array> = {
    update: bytes().u8(4).done(), 'sub-layer': bytes().u8(0, 1, 1, 7).u16(0).add(levels({ 0: bytes() })).done(), 'no level 0': same(10, 10, { 1: bytes() }),
    'level 7': same(10, 10, { 0: bytes(), 7: bytes() }), 'old light marker': same(10, 10, { 0: bytes() }, 0x8001), trailing: Uint8Array.of(...same(10, 10, { 0: bytes() }), 0),
    'level twice': bytes().u8(0, 1, 1, 0).u16(0).u8(2).u8(0).u32(0).u8(0).u32(0).done(), 'level too long': bytes().u8(0, 1, 1, 0).u16(0).u8(1).u8(0).u32(9).done(),
    'up without rising': connected(9, [0, 0, 0], 1, 1, { 0: bytes() }), 'side 11': connected(11, [0, 0, 0], 1, 1, { 0: bytes() }), 'rising sideways': connected(1, [0, 0, 1], 1, 1, { 0: bytes() }),
    'player outside': fresh({ 0: bytes() }, { at: [24, 0] }),
  };
  for (const [name, packet] of Object.entries(headers)) assert.throws(() => map.read(packet), { name: 'ProtocolError' }, name);
  assert.equal(map.state, first!.state);
  assert.throws(() => new MapDecoder(17, 17).read(same(1, 1, { 0: bytes() })), /before any map/);
});

test('refuses a packet cut short anywhere', () => {
  const packet = fresh({ 0: tile(8, 8, { 0: 7, 5: 9 }), 1: tile(1, 1) });
  for (let length = 0; length < packet.length; length += 1) {
    const map = new MapDecoder(17, 17);
    assert.throws(() => map.read(packet.subarray(0, length)), { name: 'ProtocolError' }, `${length} bytes`);
    assert.equal(map.state, undefined);
  }
});

test('height or light alone leave a remembered tile as it was, until it is sent whole', () => {
  const { map } = start({ 0: tile(8, 8).add(tile(0, 8, { 0: 3 })) });
  map.read(same(11, 10, { 0: bytes() })); // one step: the tile at the edge leaves the view
  const back = map.read(same(10, 10, { 0: bytes().u16(word(0, 8, 1), 25).u8(0, 0) }));
  const kept = at(back, 0, 8);
  assert.deepEqual([faces(kept), kept!.height, kept!.fog], [{ 0: 3 }, 25, true]);
  const whole = map.read(same(10, 10, { 0: bytes().u16(word(0, 8, 32)).u8(0, 1, 1).u16(9).u8(0, 0, 0) }));
  assert.deepEqual([faces(at(whole, 0, 8)), at(whole, 0, 8)!.fog], [{ 1: 9 }, false]);
});

test('refuses endless hits', () => {
  const { map } = start();
  const body = bytes();
  for (let i = 0; i < 10_001; i += 1) body.u16(word(8, 8)).u8(0, 1, 1, 0, 1).u16(5);
  assert.throws(() => map.read(same(10, 10, { 0: body })), { name: 'ProtocolError' });
});

test('everything remembered fits the grid of heights and light, however the player walks', () => {
  const map = new MapDecoder(VIEW_SIZE, VIEW_SIZE);
  const grid = new Grid();
  const rows = Array.from({ length: VIEW_SIZE }, (_, i) => i);
  const all = rows.flatMap((y) => rows.map((x) => tile(x, y))).reduce((sum, one) => sum.add(one), bytes());
  let [x, y, most] = [100, 100, 0];
  map.read(fresh({ 0: all }, { at: [x, y], side: 255 }));
  for (const [dx, dy, steps] of [[1, 0, 45], [-1, 1, 12], [0, 1, 40], [1, -1, 9], [-1, 0, 50], [1, -1, 45], [-1, -1, 30], [1, 1, 21]] as const) {
    for (let step = 0; step < steps; step += 1) {
      const { state } = map.read(same(x += dx, y += dy, { 0: all }))!;
      grid.follow(state);
      for (const key of state.levels.get(0)!.keys()) {
        assert.notEqual(grid.at(key), -1, `${tileX(key) - state.player.x}, ${tileY(key) - state.player.y} from the player`);
        most = Math.max(most, Math.abs(tileX(key) - state.player.x));
      }
    }
  }
  assert.equal(most, (VIEW_SIZE >> 1) + 17, 'tiles are remembered as far as they should be');
});
