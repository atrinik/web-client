import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { World } from '@seraphinastudios/tilewright-render';
import type { Pixels } from '../src/assets/art.ts';
import { AROUND, paintsOf, shore, waterName, WATERS, type Beside, type Kind, type Shore } from '../src/assets/shore.ts';
import { Waters } from '../src/assets/waters.ts';
import { NoRoom } from '../src/assets/store.ts';
import { shadeOf } from '../src/assets/soils.ts';
import type { Land } from '../src/world/land.ts';
import { LayerKind, tileKey, tileX, type MapObject, type Tile } from '../src/world/map.ts';
import { STEPS } from '../src/world/shades.ts';
import { isOldShore, MOVES, Tides, waterOf } from '../src/world/water.ts';
import { FakeWorld } from './fake-world.ts';

const colour = (width: number, height: number, [r, g, b, a]: readonly number[]): Pixels => ({ width, height, rgba: Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) => [r, g, b, a][at % 4]!) });
const settle = () => new Promise((done) => setTimeout(done));
const kindAt = (kind: Kind) => WATERS.indexOf(kind) * 60 + 20;
const OPEN: Beside = { is: 'water', depth: 1 };
const paints = (shoreOf: Shore) => new Map([...paintsOf(shoreOf)].map((name) => {
  const [, kind, depth] = /^water-(\w+)-(\d)$/.exec(name) ?? [];
  return [name, kind ? colour(384, 192, [0, 0, kindAt(kind as Kind) + Number(depth) * 10, 255]) : colour(384, 192, [200, 0, 0, 255])];
}));

test('names tell which water it is', () => {
  const kinds = { 'water_lt.101': 'lively', 'water_dk3.101': 'lively', 'water_md_calm.101': 'calm', 'water_lt4_dark.101': 'dark', 'lake.101': 'lively', 'lake_calm.101': 'calm', 'water_lt_icy.101': 'lively', 'swamp1.101': undefined, 'water_lt_m.121': undefined };
  for (const [name, kind] of Object.entries(kinds)) assert.equal(waterOf(name), kind, name);
  assert.deepEqual(['water_lt_m.121', 'water_lt_m_calm.121', 'water_lt.101'].map(isOldShore), [true, true, false]);
});

test('a painted tile is full of water, and ground reaches in from its side', () => {
  const tile: Shore = { x: 3, y: 5, kind: 'lively', depth: 1, around: AROUND.map(([dx]) => (dx === -1 ? { is: 'ground', soil: 'sand' } : OPEN)) };
  for (const detail of [1, 2] as const) {
    const { water, land } = shore(tile, detail, paints(tile));
    assert.deepEqual([water.width, water.height, land!.width], [48 * detail, 24 * detail, 48 * detail]);
    const alpha = (pixels: Pixels, u: number, v: number) => {
      const wrap = (value: number, end: number) => ((Math.floor(value) % end) + end) % end;
      const [x, y] = [wrap((tile.x + u - tile.y - v) * 24 * detail, pixels.width), wrap((tile.x + u + tile.y + v) * 12 * detail, pixels.height)];
      return pixels.rgba[(y * pixels.width + x) * 4 + 3]!;
    };
    for (const v of [0.2, 0.5, 0.8]) {
      assert.equal(alpha(water, 0.5, v), 255);
      assert.ok(alpha(land!, 0.03, v) > 200, 'ground at its side');
      assert.equal(alpha(land!, 0.7, v), 0, 'none far from it');
    }
  }
});

test('a wall lays no ground into the water', () => {
  const tile: Shore = { x: 0, y: 0, kind: 'dark', depth: 1, around: AROUND.map(() => ({ is: 'wall' })) };
  assert.equal(shore(tile, 1, paints(tile)).land, undefined);
});

test('two kinds of water mix by the corners of the tile', () => {
  const mean = (corners: readonly [number, number, number, number]) => {
    const tile: Shore = { x: 0, y: 0, kind: 'calm', depth: 1, around: AROUND.map(() => OPEN), other: { kind: 'dark', corners } };
    const { rgba } = shore(tile, 1, paints(tile)).water;
    let [sum, count] = [0, 0];
    for (let at = 0; at < rgba.length; at += 4) if (rgba[at + 3] === 255) [sum, count] = [sum + rgba[at + 2]!, count + 1];
    return sum / count;
  };
  const [calm, dark] = [kindAt('calm') + 10, kindAt('dark') + 10];
  assert.ok(Math.abs(mean([0, 0, 0, 0]) - calm) < 1 && Math.abs(mean([1, 1, 1, 1]) - dark) < 1);
  const half = mean([0, 1, 0, 1]);
  assert.ok(half > calm + 30 && half < dark - 30, `${half}`);
});

/** A map of water. The worker answers at once. */
async function map(rows: readonly string[], { fine = true, missing = (_: string): boolean => false, broken = false, late = false, isFull = (_: Pixels): boolean => false, shows = (_: number, __: number): boolean => true } = {}) {
  const names: Record<string, string> = { '~': 'water_lt.101', c: 'water_lt_calm.101', d: 'water_lt_dark.101', s: 'sand.1', g: 'grass.1', t: 'sand.1', b: 'bridge.1' };
  const NAMES = [...new Set(Object.values(names))];
  const tiles = new Map<number, Tile>();
  const tileOf = (each: string): Tile => ({
    height: 0, fog: false, light: [], local: [0], occluder: { bits: each === 't' ? 1 : 0, sides: 0, down: 0 }, objects: new Map([[LayerKind.FLOOR, { layer: LayerKind.FLOOR, face: NAMES.indexOf(names[each]!) + 1, flags: 0 }]]),
  });
  rows.forEach((row, y) => [...row].forEach((each, x) => tiles.set(tileKey(x, y), tileOf(each))));
  const [world, shown, gone, unset] = [new FakeWorld(), new Map<number, any>(), [] as number[], [] as number[]];
  const textures = new Set<number>();
  const tries: Pixels[] = [];
  let bring = () => {};
  const wait = new Promise<void>((done) => { bring = done; });
  let most = 0;
  const kinds = Object.fromEntries(WATERS.map((kind) => [kind, [1, 2, 3].map((depth) => ({ files: [`${waterName(kind, depth)} 2`, `${waterName(kind, depth)} 1`], color: [1, 2, 3] }))]));
  const worker = {
    onmessage: undefined as any, onerror: undefined as any, isGone: false, held: new Map<string, Pixels>(), asked: 0, tiles: [] as Shore[],
    postMessage({ paints: got = [], tiles: all = [], detail = 1, moments = 0 }: any) {
      // Two errors may be on their way at once.
      if (broken) return [1, 2].forEach(() => queueMicrotask(() => this.onerror({ message: 'gone' })));
      for (const [size, name, pixels] of got) this.held.set(`${size} ${name}`, pixels);
      this.asked += all.length;
      this.tiles.push(...all.map(({ tile }: any) => tile));
      const painted = all.map(({ job, tile }: any) => ({ job, ...shore(tile, detail, new Map([...paintsOf(tile)].map((name) => [name, this.held.get(`${detail} ${name}`)!]))) }));
      if (painted.length > 0) queueMicrotask(() => this.onmessage({ data: { tiles: painted } }));
      for (let at = 0; at < moments; at += 1) queueMicrotask(() => this.onmessage({ data: { moment: at, pixels: colour(768, 1152, [at, 0, 0, 255]) } }));
    },
    terminate() { this.isGone = true; },
  };
  const waters = new Waters({ kinds, waves: 'waves', rings: 'rings' } as never, {
    file: async (name: string) => {
      if (missing(name)) throw new Error('gone');
      if (late) await wait;
      return name as never;
    }, decode: async (name: any) => (name === 'waves' ? colour(8, 8, [0, 0, 0, 0]) : name === 'rings' ? colour(384, 1536, [0, 0, 0, 0]) : colour(name.endsWith('2') ? 768 : 384, name.endsWith('2') ? 384 : 192, [0, 0, 99, 255])),
    upload: (id: number, pixels: Pixels) => {
      tries.push(pixels);
      if (isFull(pixels)) throw new NoRoom('full');
      assert.ok(!textures.has(id), 'the number of a texture that is there');
      textures.add(id);
      most = Math.max(most, id);
      return { id } as never;
    }, set: (number: number, picture: any) => {
      assert.ok(textures.has(picture.texture.id), 'a picture with a texture that is gone');
      shown.set(number, picture);
    }, remove: (texture: any) => {
      assert.ok(textures.delete(texture.id), 'removed twice');
      gone.push(texture.id);
    }, unset: (number: number) => { unset.push(number); shown.delete(number); },
    soil: (_: string, detail: 1 | 2) => colour(384 * detail, 192 * detail, [200, 180, 90, 255]),
  } as never, () => worker as never);
  waters.fine = fine;
  let id = 1000;
  const land = { floor: (name: string) => (/^sand|^grass/.test(name) ? { soil: name.slice(0, -2), turned: false } : undefined) } as Land;
  const it = new Tides(world as unknown as World, waters, land, { next: () => (id += 1), name: ({ face }: MapObject) => NAMES[face - 1]!, isEmpty: () => false, id: (_, key, layer) => { const id = key + 1 + (layer === LayerKind.FLOOR ? 0 : 1e8); return world.objects.has(id) ? id : undefined; } });
  /** Every picture that the world shows is there when it is drawn. */
  const isWhole = () => {
    for (const each of world.objects.values()) assert.ok(shown.has(each['picture']), `no picture ${each['picture']}`);
    for (const [number, { texture }] of shown) assert.ok(textures.has(texture.id), `picture ${number} has a texture that is gone`);
  };
  const pass = async (shows: (level: number, key: number) => boolean = () => true, view = 'a', levels: readonly number[] = [0], clock = 0) => {
    for (let at = 0; at < 4; at += 1) {
      it.frame(clock, levels, view, shows);
      isWhole();
      it.drawn();
      isWhole();
      await settle();
    }
  };
  /** Draws tiles as the scene does. */
  const draw = (keys: Iterable<number>) => {
    for (const key of keys) {
      for (const layer of [LayerKind.FLOOR, LayerKind.FLOOR + 7]) {
        const [object, id] = [tiles.get(key)!.objects.get(layer), key + 1 + (layer === LayerKind.FLOOR ? 0 : 1e8)];
        const floor = object && it.floor(0, key, object);
        if (floor) world.put({ id, tile: [0, 0], anchor: 'ground', ...floor });
        else world.remove(id);
      }
    }
  };
  /** Puts other tiles on the map. */
  const change = (x: number, y: number, each: string) => {
    tiles.set(tileKey(x, y), tileOf(each));
    draw([tileKey(x, y)]);
    it.mark(0, tiles, [tileKey(x, y)]);
  };
  it.mark(0, tiles, tiles.keys());
  draw(tiles.keys());
  await pass(shows);
  const at = (x: number, y: number) => world.objects.get(tileKey(x, y) + 1)!;
  const extra = () => [...world.objects.values()].filter((each) => each['id'] > 1000 && each['level'] === 0);
  return { it, world, waters, worker, shown, tries, textures, gone, unset, at, extra, pass, change, draw, tiles, bring, faceOf: (each: string) => NAMES.indexOf(names[each]!) + 1, most: () => most };
}
const SEA = ['~~~~~~~~~~~', '~~~~~~~~~~~', '~~~~~~~~~~~', '~~~~~~~~~~~', '~~~~~~~~~~~', '~~~~~~~~~~~'];

test('open water of a depth is one picture, and moves as its kind does', async () => {
  const { at, extra, worker } = await map(SEA);
  assert.equal(at(2, 2).picture, at(7, 4).picture);
  assert.equal(at(2, 2)['water'], MOVES.lively);
  assert.deepEqual([extra().length, worker.asked], [0, 0]);
});

test('maps without a word for another water have the lively one everywhere', async () => {
  for (const name of ['water_lt.101', 'water_md2.101', 'water_dk3.101', 'water_still.101', 'lake.101', 'water_lt_odd.101']) assert.equal(waterOf(name), 'lively', name);
  const { world, waters } = await map(SEA.map((row) => `sg${row}`));
  const floors = [...world.objects.values()].filter((each) => each['water']);
  assert.ok(floors.length >= 66);
  assert.ok(floors.every((each) => each['water'] === MOVES.lively));
  assert.equal(waters.pending, 0);
});

test('water is deeper farther from land, and a pier is no land', async () => {
  const sand = await map(SEA.map((row) => `s${row}`));
  const [near, far] = [sand.at(2, 3).picture, sand.at(9, 3).picture];
  assert.notEqual(near, far);
  assert.ok(sand.extra().length > 0, 'the sand reaches in');
  const pier = await map(SEA.map((row) => `b${row}`));
  assert.equal(pier.at(6, 3).picture, pier.at(3, 3).picture);
  assert.equal(pier.extra().length, 0);
});

test('the shore goes on below a tree', async () => {
  const count = async (side: string) => (await map(SEA.map((row, y) => `${y === 3 ? side : 's'}${row}`))).extra().length;
  assert.equal(await count('t'), await count('s'));
});

test('the bank is as dull as the grass beside it, also when that changes', async () => {
  const { it, pass, worker } = await map(SEA.map((row, y) => `${y < 3 ? 'g' : 's'}${row}`));
  const tints = () => worker.tiles.splice(0).flatMap(({ around }) => around).flatMap((each) => (each.is === 'ground' ? [[each.soil, each.tint?.[1]]] : []));
  assert.ok(tints().every(([, tint]) => tint === undefined));
  it.dullness = () => STEPS;
  it.renew(0, tileKey(0, 1));
  it.renew(0, tileKey(0, 4));
  await pass();
  const after = tints();
  assert.ok(after.some(([soil]) => soil === 'grass') && after.some(([soil]) => soil === 'sand'));
  for (const [soil, tint] of after) assert.equal(tint, soil === 'grass' ? shadeOf(STEPS)[1] : undefined);
});

test('two waters look the same from both sides of the line where they meet', () => {
  const around = AROUND.map((_, at): Beside => (at < 2 ? { is: 'ground', soil: 'grass' } : at === 3 ? { is: 'wall' } : { is: 'water', depth: at > 5 ? 3 : 1 }));
  const side = (kind: Kind, other: Kind, corners: readonly [number, number, number, number]) => {
    const tile: Shore = { x: 3, y: 5, kind, depth: 1, around, other: { kind: other, corners } };
    return shore(tile, 1, paints(tile));
  };
  const [one, two] = [side('calm', 'lively', [0.2, 0.7, 0.5, 0.9]), side('lively', 'calm', [0.8, 0.3, 0.5, 0.1])];
  for (const part of ['water', 'land'] as const) {
    const apart = Math.max(...one[part]!.rgba.map((value, at) => Math.abs(value - two[part]!.rgba[at]!)));
    assert.ok(apart <= 1, `${part} differs by ${apart}`);
  }
});

test('where kinds meet they change over some tiles, and each keeps its own beyond', async () => {
  const { at, worker } = await map(SEA.map((row) => `cccccccc${row}`));
  assert.equal(at(1, 3)['water'], MOVES.calm);
  assert.equal(at(16, 3)['water'], MOVES.lively);
  const ripples = Array.from({ length: 11 }, (_, x) => at(x + 3, 3)['water'].ripple as number);
  assert.equal(ripples.filter((ripple) => ripple < 0.06).length, 2, `ripples are flat on both sides of the line only: ${ripples}`);
  assert.ok(worker.asked >= 6 * 2 && worker.asked <= 6 * 5, `${worker.asked} painted tiles`);
});

test('what leaves the screen gives its pictures back', async () => {
  const { extra, pass, gone, unset, waters, shown } = await map(SEA.map((row) => `s${row}`));
  const before = shown.size;
  await pass(() => false, 'b');
  assert.deepEqual([extra().length, waters.pending], [0, 0]);
  assert.ok(gone.length > 0 && unset.length > 0 && shown.size < before);
});

test('rain makes rings on open water near by, and none from far away or without rain', async () => {
  const { it, extra, pass, waters } = await map(SEA);
  it.rains = () => true;
  await pass();
  assert.equal(extra().length, 66);
  assert.ok(extra().every((each) => each['picture'] === waters.rings));
  waters.fine = false;
  await pass();
  assert.equal(extra().length, 0);
  waters.fine = true;
  await pass();
  assert.equal(extra().length, 66);
  it.rains = undefined;
  await pass();
  assert.equal(extra().length, 0);
});

test('water on a level that was hidden never names pictures that are gone', async () => {
  const { world, at, pass, draw, tiles, waters, extra } = await map(SEA.map((row) => `s${row}`));
  const before = at(1, 2)['picture'];
  assert.notEqual(before, waters.open('lively', 1));
  // The scene takes away what it does not show, and draws it anew afterwards.
  for (const key of tiles.keys()) world.remove(key + 1);
  await pass(() => true, 'b', []);
  assert.equal(extra().length, 0);
  draw(tiles.keys());
  await pass(() => true, 'c');
  assert.equal(extra().length, 6);
  assert.notEqual(at(1, 2)['picture'], waters.open('lively', 1));
});

test('only the lowest water of a tile has a shore', async () => {
  const { it, tiles, waters } = await map(SEA.map((row) => `s${row}`));
  const floor = tiles.get(tileKey(1, 2))!.objects.get(LayerKind.FLOOR)!;
  assert.equal(it.floor(0, tileKey(1, 2), { ...floor, layer: LayerKind.FLOOR + 7 })?.picture, waters.open('lively', 3));
});

test('a shore that changes keeps its painting until the new one is there', async () => {
  const { it, at, change, pass, waters, unset } = await map(SEA.map((row) => `s${row}`));
  const before = at(1, 2)['picture'];
  change(0, 3, 'g');
  it.frame(0, [0], 'a', () => true);
  assert.equal(at(1, 2)['picture'], before);
  await pass();
  assert.ok(at(1, 2)['picture'] !== before && at(1, 2)['picture'] !== waters.open('lively', 1));
  assert.ok(unset.includes(before));
});

test('without its worker, shores are painted here, a few at a time', async () => {
  const { extra, pass, waters } = await map(SEA.map((row) => `s${row}`), { broken: true });
  for (let at = 0; at < 6; at += 1) await pass();
  assert.deepEqual([extra().length, waters.pending], [6, 0]);
});

test('without a picture, the shores that need it stay plain, and nobody waits for them', async () => {
  const { extra, waters, at } = await map(SEA.map((row) => `s${row}`), { missing: (name) => name.startsWith(waterName('lively', 1)) });
  assert.deepEqual([extra().length, waters.pending], [0, 0]);
  assert.equal(at(1, 2)['picture'], waters.open('lively', 1));
});

test('the numbers of textures do not grow with every step', async () => {
  const { change, pass, most } = await map(SEA.map((row) => `s${row}`));
  for (let at = 0; at < 4; at += 1) {
    change(0, 3, at % 2 ? 's' : 'g');
    await pass();
  }
  const before = most();
  for (let at = 0; at < 20; at += 1) {
    change(0, 3, at % 2 ? 's' : 'g');
    await pass();
  }
  assert.ok(most() <= before + 2, `${before} ${most()}`);
});

test('water is deep where land was, and what is around it as well', async () => {
  const { at, change, pass, waters } = await map(SEA.map((row, y) => (y === 3 ? '~~~~~s~~~~~' : row)));
  assert.notEqual(at(7, 3)['picture'], waters.open('lively', 3));
  change(5, 3, '~');
  await pass();
  for (const x of [5, 6, 7]) assert.equal(at(x, 3)['picture'], waters.open('lively', 3), `${x}`);
});

test('a new tile with two waters shows each as its own kind', async () => {
  const { it, tiles, faceOf } = await map(SEA);
  const floor = tiles.get(tileKey(1, 2))!.objects.get(LayerKind.FLOOR)!;
  assert.equal(it.floor(0, tileKey(50, 2), floor)?.water, MOVES.lively);
  assert.equal(it.floor(0, tileKey(50, 2), { ...floor, face: faceOf('c'), layer: LayerKind.FLOOR + 7 })?.water, MOVES.calm);
});

test('water without room for its pictures is plain, and has them once there is room', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let [full, now] = [true, 1000];
  t.mock.method(performance, 'now', () => now);
  // The pictures that the world names are there at all times: `pass` looks at that.
  const { waters, pass, at, shown, change } = await map(SEA.map((row) => `s${row}`), { isFull: ({ width }) => full && width > 48 });
  const deep = waters.open('lively', 3);
  assert.equal(shown.get(deep).frame.width, 48);
  const plain = at(1, 2)['picture'];
  change(9, 3, 's');
  await pass();
  [full, now] = [false, 20_000];
  await pass();
  assert.equal(shown.get(deep).frame.width, 768);
  assert.notEqual(at(1, 2)['picture'], plain, 'the shore is painted');
  [full, now] = [true, 40_000];
  change(5, 3, 's');
  await pass();
  assert.notEqual(at(1, 2)['picture'], plain, 'what was painted stays');
});

test('a shore whose picture is on its way counts as pending until it shows', async () => {
  const { waters } = await map(SEA.map((row) => `s${row}`), { missing: (name) => name.startsWith(waterName('lively', 1)) });
  assert.equal(waters.pending, 0);
  const late = await map(SEA.map((row) => `s${row}`), { late: true });
  assert.ok(late.waters.pending > 0);
  late.bring();
  await settle();
  assert.ok(late.waters.pending > 0, 'its picture is there, but the shore does not show');
  await late.pass();
  assert.equal(late.waters.pending, 0);
});

for (const [what, first, then] of [['the lowest goes', [0, 7], [7]], ['another comes below', [7], [0, 7]]] as const) {
  test(`the shore is painted on the lowest water of a tile, also when ${what}`, async () => {
    const { it, world, tiles, draw, pass, waters, faceOf, extra: all } = await map(SEA.map((row) => `s${row}`));
    const key = tileKey(1, 2);
    const extra = () => all().filter(({ tile: [x, y] }) => x === 1 && y === 2);
    const put = async (layers: readonly number[]) => {
      tiles.set(key, { ...tiles.get(key)!, local: [0, 0], objects: new Map(layers.map((layer) => [layer, { layer, face: faceOf('~'), flags: 0 }])) });
      draw([key]);
      it.mark(0, tiles, [key]);
      await pass();
    };
    const plain = [1, 2, 3].map((depth) => waters.open('lively', depth as 1 | 2 | 3));
    it.rains = () => true;
    await put(first);
    await put(then);
    assert.ok(extra().length > 0);
    for (const { surface } of extra()) assert.equal(surface, then[0]! / 7, 'rain and land lie on the lowest water');
    const picture = world.objects.get(key + 1 + (then[0] === 0 ? 0 : 1e8))!['picture'];
    assert.ok(!plain.includes(picture), 'plain water beside land');
  });
}

test('a tile that is no longer water keeps the floor that the scene has given it', async () => {
  const { it, world, tiles } = await map(SEA.map((row) => `s${row}`));
  const [key, sand] = [tileKey(1, 2), tiles.get(tileKey(0, 2))!];
  tiles.set(key, sand);
  world.put({ id: key + 1, tile: [1, 2], anchor: 'ground', picture: 77 });
  it.mark(0, tiles, [key]);
  assert.equal(world.objects.get(key + 1)!['picture'], 77);
});

test('water above a new floor is of its own kind, whatever was there before', async () => {
  const { it, world, tiles, draw, pass, faceOf } = await map(SEA);
  const key = tileKey(1, 2);
  const put = async (floors: Record<number, string>) => {
    tiles.set(key, { ...tiles.get(key)!, local: [0, 0], objects: new Map(Object.entries(floors).map(([layer, each]) => [Number(layer), { layer: Number(layer), face: faceOf(each), flags: 0 }])) });
    draw([key]);
    it.mark(0, tiles, [key]);
    await pass();
  };
  await put({ 7: 'd' });
  await put({ 0: 's', 7: '~' });
  assert.equal(world.objects.get(key + 1 + 1e8)!['water'], MOVES.lively);
});

/** What a picture shows: a painted shore, or water that is everywhere the same. */
const isPainted = (picture: any): boolean => picture.frame.width < 384 && picture.frame.width > 48;

test('rain falls on water that is on another floor of its tile now', async () => {
  const { it, tiles, draw, pass, extra, faceOf } = await map(SEA);
  it.rains = () => true;
  const key = tileKey(4, 2);
  const ring = () => extra().filter(({ tile: [x, y] }) => x === 4 && y === 2).map(({ surface }) => surface);
  for (const [layer, surface] of [[7, 1], [0, 0], [7, 1]] as const) {
    tiles.set(key, { ...tiles.get(key)!, local: [0, 0], objects: new Map([[layer, { layer, face: faceOf('~'), flags: 0 }]]) });
    draw([key]);
    it.mark(0, tiles, [key]);
    await pass();
    assert.deepEqual(ring(), [surface]);
  }
});

/** Land and water in no order, so that nearly every shore is another one: those that are alike share their painting. */
const wild = (width: number, height: number) => Array.from({ length: height }, (_, y) => Array.from({ length: width }, (_, x) => ((x * x * 31 + y * y * 17 + x * y * 7) % 23 < 8 ? 's' : '~')).join(''));
const between = (from: number, to: number) => (_: number, key: number) => tileX(key) >= from && tileX(key) < to;

test('the places of shores that are gone are used again', async () => {
  const { pass, shown } = await map(wild(100, 8), { shows: between(0, 24) });
  const sheets = () => new Set([...shown.values()].filter(isPainted).map(({ texture }) => texture.id)).size;
  const first = sheets();
  for (let from = 1; from < 76; from += 1) await pass(between(from, from + 24), `${from}`);
  assert.ok(first > 3 && sheets() <= first + 1, `${sheets()} sheets after ${first}`);
  // What is gone does not count for the most that there may be.
  for (let time = 0; time < 8; time += 1) {
    await pass(() => false, 'away');
    await pass(between(0, 24), 'back');
  }
  assert.equal(sheets(), first);
});

test('shores beyond the most that there may be come once others are gone', async () => {
  const rows = wild(50, 40);
  const plain = ({ at, shown }: Awaited<ReturnType<typeof map>>) => rows.flatMap((row, y) => [...row].filter((each, x) => x >= 25 && each === '~' && !isPainted(shown.get(at(x, y).picture)))).length;
  const all = await map(rows);
  const { pass, waters, worker } = all;
  const open = plain(all);
  const { asked } = worker;
  await pass();
  assert.deepEqual([worker.asked, waters.pending], [asked, 0], 'nobody asks as long as there is no place');
  await pass(between(25, 50), 'b');
  await pass(between(25, 50), 'b');
  const alone = plain(await map(rows, { shows: between(25, 50) }));
  assert.ok(open > alone, `${open} ${alone}`);
  assert.equal(plain(all), alone);
});

test('waves that find no room come later, and only all together', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let [room, now] = [4, 1000];
  t.mock.method(performance, 'now', () => now);
  const { pass, at, shown, tries } = await map(SEA, { isFull: ({ height }) => height === 1152 && (room -= 1) < 0 });
  const seen = async () => { const all = new Set<number>(); for (let moment = 0; moment < 8; moment += 1) { await pass(undefined, 'a', [0], moment * 170); all.add(shown.get(at(5, 2).picture).texture.id); } return all.size; };
  assert.equal(await seen(), 1, 'the still picture');
  const { length } = tries;
  await seen();
  assert.equal(tries.length, length, 'nothing is tried in every frame');
  [room, now] = [100, 20_000];
  await seen();
  assert.equal(await seen(), 8);
});

test('a picture that is too large does not keep smaller ones from coming, and is tried now and then only', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  const { it, pass, at, shown, tries, change, extra } = await map(SEA.map((row) => `s${row}`), { isFull: ({ rgba }) => rgba.length > 2_000_000 });
  assert.ok(isPainted(shown.get(at(1, 2).picture)));
  change(6, 3, 's');
  it.rains = () => true;
  await pass();
  assert.ok(isPainted(shown.get(at(7, 3).picture)));
  assert.ok(extra().every(({ picture }) => isPainted(shown.get(picture))), 'land, and no rings without room');
  const large = () => tries.filter(({ rgba }) => rgba.length > 2_000_000).length;
  const before = large();
  for (let i = 0; i < 5; i += 1) await pass();
  assert.equal(large(), before);
  now += 10_001;
  await pass();
  assert.equal(large(), before + 1);
});

test('an error that is not about room is not hidden', async () => {
  await assert.rejects(map(SEA, { isFull: ({ width }) => { if (width > 48) throw new Error('lost'); return false; } }), /lost/);
});

test('a shore that changes twice before its painting comes, and a zoom to and fro, leave nothing behind', async () => {
  const { it, at, change, pass, shown, waters, textures, extra, worker } = await map(SEA.map((row) => `s${row}`));
  const before = at(1, 2)['picture'];
  change(0, 3, 'g');
  it.frame(0, [0], 'a', () => true);
  change(0, 3, 'b');
  it.frame(0, [0], 'a', () => true);
  assert.equal(at(1, 2)['picture'], before);
  await pass();
  assert.notEqual(at(1, 2)['picture'], before);
  const width = () => shown.get(at(1, 2)['picture']).frame.width;
  waters.fine = false;
  it.frame(0, [0], 'b', () => true);
  waters.fine = true;
  await pass(undefined, 'c');
  assert.equal(width(), 96);
  waters.fine = false;
  await pass(undefined, 'd');
  assert.equal(width(), 48);
  assert.equal(extra().length, 6);
  await pass(() => false, 'e');
  assert.ok([...shown.values()].every((picture) => !isPainted(picture)) && shown.size <= 3, `${shown.size}`);
  assert.ok(textures.size <= 1 + 2 + 8, `${textures.size} textures are left`);
  waters.stop();
  assert.ok(worker.isGone);
});

test('rings go with the level that they are on', async () => {
  const { it, pass, extra } = await map(SEA);
  it.rains = () => true;
  await pass();
  assert.equal(extra().length, 66);
  await pass(undefined, 'b', []);
  assert.equal(extra().length, 0);
});
