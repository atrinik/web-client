import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { World } from '@seraphinastudios/tilewright-render';
import type { Pixels } from '../src/assets/art.ts';
import { AROUND, paintsOf, shore, waterName, WATERS, type Beside, type Kind, type Shore } from '../src/assets/shore.ts';
import { Waters } from '../src/assets/waters.ts';
import { NoRoom } from '../src/assets/store.ts';
import { shadeOf } from '../src/assets/soils.ts';
import type { Land } from '../src/world/land.ts';
import { LayerKind, tileKey, type MapObject, type Tile } from '../src/world/map.ts';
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
async function map(rows: readonly string[], { fine = true, missing = (_: string): boolean => false, broken = false, late = false, isFull = (_: Pixels): boolean => false } = {}) {
  const names: Record<string, string> = { '~': 'water_lt.101', c: 'water_lt_calm.101', d: 'water_lt_dark.101', s: 'sand.1', g: 'grass.1', t: 'sand.1', b: 'bridge.1' };
  const NAMES = [...new Set(Object.values(names))];
  const tiles = new Map<number, Tile>();
  const tileOf = (each: string): Tile => ({
    height: 0, fog: false, light: [], local: [0], occluder: { bits: each === 't' ? 1 : 0, sides: 0, down: 0 }, objects: new Map([[LayerKind.FLOOR, { layer: LayerKind.FLOOR, face: NAMES.indexOf(names[each]!) + 1, flags: 0 }]]),
  });
  rows.forEach((row, y) => [...row].forEach((each, x) => tiles.set(tileKey(x, y), tileOf(each))));
  const [world, shown, gone, unset] = [new FakeWorld(), new Map<number, any>(), [] as number[], [] as number[]];
  const textures = new Set<number>();
  let bring = () => {};
  const wait = new Promise<void>((done) => { bring = done; });
  let most = 0;
  const kinds = Object.fromEntries(WATERS.map((kind) => [kind, [1, 2, 3].map((depth) => ({ files: [`${waterName(kind, depth)} 2`, `${waterName(kind, depth)} 1`], color: [1, 2, 3] }))]));
  const worker = {
    onmessage: undefined as any, onerror: undefined as any, isGone: false, held: new Map<string, Pixels>(), asked: 0, tiles: [] as Shore[],
    postMessage({ paints: got = [], tiles: all = [], detail = 1 }: any) {
      // Two errors may be on their way at once.
      if (broken) return [1, 2].forEach(() => queueMicrotask(() => this.onerror({ message: 'gone' })));
      for (const [size, name, pixels] of got) this.held.set(`${size} ${name}`, pixels);
      this.asked += all.length;
      this.tiles.push(...all.map(({ tile }: any) => tile));
      const painted = all.map(({ job, tile }: any) => ({ job, ...shore(tile, detail, new Map([...paintsOf(tile)].map((name) => [name, this.held.get(`${detail} ${name}`)!]))) }));
      if (painted.length > 0) queueMicrotask(() => this.onmessage({ data: { tiles: painted } }));
    },
    terminate() { this.isGone = true; },
  };
  const waters = new Waters({ kinds, waves: 'waves', rings: 'rings' } as never, {
    file: async (name: string) => {
      if (missing(name)) throw new Error('gone');
      if (late) await wait;
      return name as never;
    }, decode: async (name: any) => (/^waves|^rings/.test(name) ? colour(8, 8, [0, 0, 0, 0]) : colour(name.endsWith('2') ? 768 : 384, name.endsWith('2') ? 384 : 192, [0, 0, 99, 255])),
    upload: (id: number, pixels: Pixels) => {
      if (isFull(pixels)) throw new NoRoom('full');
      assert.ok(!textures.has(id), 'the number of a texture that is there');
      textures.add(id);
      most = Math.max(most, id);
      return { id } as never;
    }, set: (number: number, picture: any) => shown.set(number, picture), remove: (texture: any) => {
      textures.delete(texture.id);
      gone.push(texture.id);
    }, unset: (number: number) => { unset.push(number); shown.delete(number); },
    soil: (_: string, detail: 1 | 2) => colour(384 * detail, 192 * detail, [200, 180, 90, 255]),
  } as never, () => worker as never);
  waters.fine = fine;
  let id = 1000;
  const land = { floor: (name: string) => (/^sand|^grass/.test(name) ? { soil: name.slice(0, -2), turned: false } : undefined) } as Land;
  const it = new Tides(world as unknown as World, waters, land, { next: () => (id += 1), name: ({ face }: MapObject) => NAMES[face - 1]!, isEmpty: () => false, id: (_, key, layer) => { const id = key + 1 + (layer === LayerKind.FLOOR ? 0 : 1e8); return world.objects.has(id) ? id : undefined; } });
  /** Every picture that the world shows is there when it is drawn. */
  const isWhole = () => { for (const each of world.objects.values()) assert.ok(shown.has(each['picture']), `no picture ${each['picture']}`); };
  const pass = async (shows: (level: number, key: number) => boolean = () => true, view = 'a', levels: readonly number[] = [0]) => {
    for (let at = 0; at < 4; at += 1) {
      it.frame(0, levels, view, shows);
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
  await pass();
  const at = (x: number, y: number) => world.objects.get(tileKey(x, y) + 1)!;
  const extra = () => [...world.objects.values()].filter((each) => each['id'] > 1000 && each['level'] === 0);
  return { it, world, waters, worker, shown, gone, unset, at, extra, pass, change, draw, tiles, bring, faceOf: (each: string) => NAMES.indexOf(names[each]!) + 1, most: () => most };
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
    const { it, world, tiles, draw, pass, waters, faceOf } = await map(SEA.map((row) => `s${row}`));
    const key = tileKey(1, 2);
    const put = async (layers: readonly number[]) => {
      tiles.set(key, { ...tiles.get(key)!, local: [0, 0], objects: new Map(layers.map((layer) => [layer, { layer, face: faceOf('~'), flags: 0 }])) });
      draw([key]);
      it.mark(0, tiles, [key]);
      await pass();
    };
    const plain = [1, 2, 3].map((depth) => waters.open('lively', depth as 1 | 2 | 3));
    await put(first);
    await put(then);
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
