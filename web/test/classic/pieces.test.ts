import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { IDBFactory } from 'fake-indexeddb';
import type { MapState } from '../../src/world/map.ts';
import { Send } from '../../src/classic/protocol/commands.ts';
import { PacketReader, ProtocolError, type PacketWriter } from '../../src/classic/protocol/packet.ts';
import { Area } from '../../src/classic/world/area.ts';
import { readArea, readPiece } from '../../src/classic/world/piece.ts';
import { until } from '../until.ts';
import { BrowserStore, NOTHING, type Store } from '../../src/classic/world/store.ts';

const u16 = (value: number) => [(value >> 8) & 255, value & 255];
const u32 = (value: number) => [...u16(value >>> 16), ...u16(value & 0xffff)];
const OPEN = [...u32(0x8000), 0, 0, 0, 0, 0];
const cell = (entries: [number, number][] = [], structure = OPEN, light = 0, height = 0) =>
  [entries.length, ...structure, ...u16(light), ...u16(height), ...entries.flatMap(([layer, object]) => [layer, ...u16(object)])];

interface Raw { width?: number; height?: number; objects?: number[][]; lights?: number[][]; cells?: number[][]; tiles?: number[] }
const piece = ({ width = 2, height = 1, objects = [[0, 0, 0, 7]], lights = [], cells = [cell(), cell([[0, 0]])], tiles = [1, 0] }: Raw = {}) =>
  Uint8Array.from([1, width, height, ...u16(objects.length), ...u16(lights.length), ...u16(cells.length), ...objects.flat(), ...lights.flat(), ...cells.flat(), ...tiles]);

const digest = (data: Uint8Array) => createHash('sha256').update(data).digest();
interface Map_ { id: number; x?: number; y?: number; level?: number; data: Uint8Array; size?: number; seams?: number; sky?: number }
const list = (...maps: Map_[]) => Uint8Array.from([64, ...u16(maps.length), ...maps.flatMap(({ id, x = 0, y = 0, level = 0, data, size = data.length, seams = 0, sky = 1 }) =>
  [...u32(id), ...u16(x), ...u16(y), level & 255, sky, ...u32(seams), 255, ...u32(size), ...digest(data)])]);
const answer = (id: number, data?: Uint8Array) => Uint8Array.from(data ? [...u32(id), 0, ...deflateSync(data)] : [...u32(id), 1]);
const state = (x = 10, y = 10, generation = 1, position = [10, 10], level = 0) => ({ generation, player: { x, y, level }, position } as unknown as MapState);

/** Runs what waits, such as answers of the store. */
const settle = () => new Promise((done) => setTimeout(done, 20));

function area(store: Store = NOTHING) {
  const sent: number[][] = [];
  const told = { ready: 0 };
  const it = new Area({
    store, ready: () => (told.ready += 1),
    send(packet: PacketWriter) {
      const frame = packet.frame();
      assert.equal(frame[2], Send.MAP_AREA);
      const reader = new PacketReader(frame.subarray(3));
      const [action, count] = [reader.u8(), reader.u8()];
      sent.push(action === 0 ? [-count] : Array.from({ length: count }, () => reader.u32()));
      reader.end();
    },
  });
  return { it, sent, told };
}

test('a piece says what its author placed', () => {
  const lamp = [0x01 | 0x02 | 0x04 | 0x08 | 0x10 | 0x20 | 0x40 | 0x80, 31, ...u16(300), 2, 3, 6, ...u16(-20), ...u16(4), 0x33, 128, ...u16(-90), ...u16(-150), ...u16(80), 5, 1, 255, 128, 0, 3];
  const found = readPiece(piece({
    objects: [[0, 0, ...u16(7)], lamp], lights: [[1, 0, -3, 0, 0, 0, 0].map((value) => value & 255)],
    cells: [cell(), cell([[0, 0], [5, 1]], [...u32(0x2ffff), ...u16(9), ...u16(0x1234), 6], -40, 30)],
  }));
  assert.deepEqual([found.width, found.height, [...found.tiles]], [2, 1, [1, 0]]);
  const { things, ...rest } = found.cells[1]!;
  assert.deepEqual(rest, { structure: 0x2ffff, occluder: { bits: 9, sides: 0x1234, down: 6 }, light: -40, height: 30 });
  assert.deepEqual(things.get(0), { object: { layer: 0, face: 7, flags: 0 } });
  assert.deepEqual(things.get(5), {
    side: 3, exit: true,
    object: {
      layer: 5, face: 300, flags: 0, animated: { speed: 2, direction: 3, flags: 6, state: 0 }, height: -20, align: 4, part: 0x33, alpha: 128,
      rotate: -90, zoom: [-150, 80], emitter: { radius: 5, flicker: true, color: [255, 128, 0] }, door: true, roof: true, double: true,
    },
  });
  assert.deepEqual(found.lights, [{ x: 1, y: 0, emitter: { radius: -3, flicker: false, color: [0, 0, 0] } }]);
});

test('a damaged piece is refused', () => {
  const good = piece();
  for (let end = 0; end < good.length; end += 1) assert.throws(() => readPiece(good.subarray(0, end)), ProtocolError, `cut at ${end}`);
  const bad: Record<string, Uint8Array> = {
    'more than it needs': Uint8Array.from([...good, 0]),
    format: Uint8Array.from([2, ...good.subarray(1)]),
    'no width': piece({ width: 0, tiles: [] }),
    'no cells': piece({ cells: [], tiles: [] }),
    'unknown kind': piece({ objects: [[0, 32, 0, 7]] }),
    'moves by itself': piece({ objects: [[1, 0, 0, 7, 0, 0, 1]] }),
    'part of no shape': piece({ objects: [[8, 0, 0, 7, 0x71]] }),
    'part past its shape': piece({ objects: [[8, 0, 0, 7, 0x12]] }),
    'light without radius': piece({ objects: [[0x80, 0, 0, 7, 0, 0, 1, 1, 1]] }),
    'room light outside': piece({ lights: [[2, 0, 3, 0, 1, 1, 1]] }),
    'layer twice': piece({ cells: [cell(), cell([[1, 0], [1, 0]])] }),
    'layer unknown': piece({ cells: [cell(), cell([[49, 0]])] }),
    'object unknown': piece({ cells: [cell(), cell([[0, 1]])] }),
    'structure without its mark': piece({ cells: [cell(), cell([], [...u32(1), 0, 0, 0, 0, 0])] }),
    'structure too large': piece({ cells: [cell(), cell([], [...u32(0x48000), 0, 0, 0, 0, 0])] }),
    'tile unknown': piece({ tiles: [1, 2] }),
  };
  for (const [name, data] of Object.entries(bad)) assert.throws(() => readPiece(data), ProtocolError, name);
});

test('a piece with many cells counts them in two bytes', () => {
  const cells = Array.from({ length: 257 }, (_, light) => cell([], OPEN, light));
  const tiles = Array.from({ length: 257 }, (_, i) => u16(256 - i)).flat();
  const found = readPiece(piece({ width: 1, height: 1, cells, tiles: u16(256) }));
  assert.equal(found.cells[found.tiles[0]!]!.light, 256);
  assert.throws(() => readPiece(piece({ width: 1, height: 1, cells, tiles })), ProtocolError);
});

test('a damaged list of the area is refused', () => {
  const map = { id: 1, data: piece() };
  const found = readArea(list({ ...map, x: -24, y: 24, level: -2, seams: 0b10_01_00_10 }));
  assert.deepEqual({ ...found.maps[0], digest: '' }, {
    id: 1, x: -24, y: 24, level: -2, sky: 1, seams: [2, 0, 1, 2, 0, 0, 0, 0, 0, 0], slot: 255, size: map.data.length, digest: '',
  });
  const good = list(map);
  for (let end = 0; end < good.length; end += 1) assert.throws(() => readArea(good.subarray(0, end)), ProtocolError);
  for (const wrong of [{ level: 7 }, { sky: 0 }, { sky: 4 }, { seams: 3 }, { seams: 1 << 20 }, { size: 0 }, { size: 262_145 }]) {
    assert.throws(() => readArea(list({ ...map, ...wrong })), ProtocolError, JSON.stringify(wrong));
  }
  assert.throws(() => readArea(list(map, map)), ProtocolError, 'an id twice');
});

test('asks for the area once, and for what is missing, the nearest first', async () => {
  const { it, sent, told } = area();
  it.reach(40.2);
  it.reach(30);
  it.reach(500);
  assert.deepEqual(sent.splice(0), [[-41], [-64]]);
  const [here, there] = [piece(), piece({ tiles: [0, 0] })];
  it.receiveList(list({ id: 5, x: 48, data: there }, { id: 6, x: 24, data: here }, { id: 7, data: here }), state(100, 100, 1, [4, 6]));
  await settle();
  assert.deepEqual(sent.splice(0), [[7, 5]], 'maps that are alike share a piece');
  assert.deepEqual(it.maps(state()).map(({ x, y, piece: found }) => [x, y, found]), [[144, 94, undefined], [120, 94, undefined], [96, 94, undefined]]);
  await it.receivePiece(answer(7, here));
  assert.deepEqual(it.maps(state()).map(({ piece: found }) => found !== undefined), [false, true, true]);
  assert.equal(told.ready, 2);
  assert.deepEqual(it.maps(state(10, 10, 2)), [], 'another world');
  // Walking on keeps what is here, and what is asked for already.
  it.receiveList(list({ id: 7, data: here }, { id: 5, x: 24, data: there }), state(120, 100));
  await settle();
  assert.deepEqual(sent, []);
  await it.receivePiece(answer(5, there));
  assert.ok(it.maps(state()).every(({ piece: found }) => found));
});

test('never leaves more than 256 without an answer', async () => {
  const { it, sent } = area();
  const all = Array.from({ length: 300 }, (_, id) => ({ id, x: id, data: piece({ cells: [cell([], OPEN, id), cell()] }) }));
  it.receiveList(list(...all.slice(0, 200)), state());
  await settle();
  it.receiveList(list(...all.slice(100)), state());
  await settle();
  assert.deepEqual([sent.flat().length, Math.max(...sent.map(({ length }) => length))], [256, 32]);
  const first = sent.flat()[0]!;
  const taking = it.receivePiece(answer(first, all[first]!.data));
  assert.equal(sent.flat().length, 256, 'not before the answer is read');
  await taking;
  assert.equal(sent.flat().length, 257);
  assert.equal(new Set(sent.flat()).size, 257);
});

test('a list does not ask again for a piece that is being unpacked', async () => {
  const { it, sent } = area();
  const map = { id: 1, data: piece() };
  it.receiveList(list(map), state());
  await settle();
  const taking = it.receivePiece(answer(1, map.data));
  it.receiveList(list(map), state());
  await taking;
  await settle();
  assert.deepEqual(sent, [[1]]);
  assert.equal(it.maps(state(10, 10, 1, [10, 10], 6)).length, 1);
  assert.equal(it.maps(state(10, 10, 1, [10, 10], 7)).length, 0, 'too many levels away');
});

test('stops asking when the server gives no more, until the next list', async () => {
  const { it, sent } = area();
  const data = piece();
  it.receiveList(list({ id: 1, data }), state());
  await settle();
  await it.receivePiece(answer(1));
  assert.deepEqual(sent.splice(0), [[1]]);
  it.receiveList(list({ id: 1, data }), state());
  await settle();
  assert.deepEqual(sent.splice(0), [[1]]);
  // It has left the area, but a map like it has not.
  it.receiveList(list({ id: 2, data }), state());
  await settle();
  assert.deepEqual(sent, []);
  await it.receivePiece(answer(1));
  assert.deepEqual(sent, [[2]]);
  it.receiveList(list(), state());
  assert.deepEqual(it.maps(state()), []);
});

test('what is not what was offered is neither used nor kept nor asked for again', async () => {
  const kept: string[] = [];
  const { it, sent } = area({ ...NOTHING, put: (key) => void kept.push(key) });
  const wrong = [piece({ tiles: [0, 0] }), Uint8Array.from([9]), piece({ tiles: [1, 9] })];
  const maps = [{ id: 1, data: piece() }, { id: 2, data: piece({ tiles: [1, 1] }) }, { id: 3, data: wrong[2]! }];
  it.receiveList(list(...maps), state());
  await settle();
  sent.length = 0;
  for (const [i, { id }] of maps.entries()) await it.receivePiece(answer(id, wrong[i]));
  await it.receivePiece(Uint8Array.from([...u32(4), 0, 1, 2, 3])); // Nobody asked.
  it.receiveList(list(...maps), state());
  await settle();
  assert.deepEqual([sent, kept, it.maps(state()).filter(({ piece: found }) => found)], [[], [], []]);
});

test('what is stored is checked and not asked for', async () => {
  const [data, other] = [piece(), piece({ tiles: [0, 0] })];
  const key = (of: Uint8Array) => digest(of).toString('hex');
  const store = { ...NOTHING, get: () => Promise.resolve(new Map([[key(data), data], [key(other), data]])) };
  const { it, sent } = area(store);
  it.receiveList(list({ id: 1, data }, { id: 2, data: other }), state());
  // The checksums are made on another thread.
  await until(() => sent.length > 0, 'the question for what is missing');
  assert.deepEqual(sent, [[2]]);
  assert.deepEqual(it.maps(state()).map(({ piece: found }) => found !== undefined), [true, false]);
});

test('the browser keeps pieces between visits, up to a limit', async () => {
  const factory = new IDBFactory();
  let day = 0;
  const open = () => new BrowserStore(() => factory, 100, () => day * 86_400_000);
  const first = open();
  const large = new Uint8Array(100).fill(7);
  first.put('a', large.subarray(10, 40));
  first.put('b', new Uint8Array(30).fill(2));
  await first.idle();
  day = 1;
  const second = open();
  const found = (await second.get(['a', 'x'])).get('a')!;
  assert.deepEqual([found.length, found.buffer.byteLength, found[0]], [30, 30, 7]);
  await second.idle();
  day = 2;
  second.put('c', new Uint8Array(45)); // `b` was used longest ago.
  await second.idle();
  assert.deepEqual([...(await open().get(['a', 'b', 'c'])).keys()], ['a', 'c']);
});

test('a piece that is dropped after it was read leaves no trace', async () => {
  const factory = new IDBFactory();
  let day = 0;
  const open = () => new BrowserStore(() => factory, 100, () => day * 86_400_000);
  const [one, two] = [open(), open()];
  one.put('a', new Uint8Array(60));
  await one.idle();
  await two.get(['a']);
  await two.idle();
  day = 1;
  one.put('b', new Uint8Array(60)); // Too much for both.
  await one.idle();
  one.put('c', new Uint8Array(30));
  await one.idle();
  await Promise.all([one.get(['a', 'b', 'c']), two.get(['a', 'b', 'c'])]);
  await Promise.all([one.idle(), two.idle()]);
  const database = await new Promise<IDBDatabase>((resolve) => { const request = factory.open('atrinik.map-pieces', 1); request.onsuccess = () => resolve(request.result); });
  const keys = (name: string) => new Promise((resolve) => { const request = database.transaction(name).objectStore(name).getAllKeys(); request.onsuccess = () => resolve(request.result); });
  assert.deepEqual(await keys('uses'), await keys('pieces'));
});

test('without storage there is nothing, and nothing fails', async () => {
  const refused = () => { throw new DOMException('denied', 'SecurityError'); };
  const silent = () => ({ open: () => ({}) }) as unknown as IDBFactory;
  const full = () => {
    const factory = new IDBFactory();
    return { open: (name: string, version: number) => {
      const request = factory.open(name, version);
      request.addEventListener('success', () => {
        const { result } = request;
        const begin = result.transaction.bind(result);
        // As a browser does it: the change begins, and then all of it is taken back.
        result.transaction = (...values: Parameters<typeof begin>) => {
          const change = begin(...values);
          if (values[1] === 'readwrite') queueMicrotask(() => change.abort());
          return change;
        };
      });
      return request;
    } } as unknown as IDBFactory;
  };
  for (const factory of [refused, silent, full]) {
    const store = new BrowserStore(factory, 100, Date.now, 30);
    store.put('a', new Uint8Array(3));
    assert.equal((await store.get(['a'])).size, 0, factory.name);
    await store.idle();
  }
});
