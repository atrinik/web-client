import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { World } from '@seraphinastudios/tilewright-render';
import type { Pixels } from '../src/assets/art.ts';
import { EDGES, edgeFrame, edges } from '../src/assets/edges.ts';
import { repeated, whole } from '../src/assets/pieces.ts';
import { Shelf } from '../src/assets/shelf.ts';
import { bunch, overgrown } from '../src/assets/grown.ts';
import { edgeAs, Soils } from '../src/assets/soils.ts';
import { NoRoom, Store } from '../src/assets/store.ts';
import { LAND, Land } from '../src/world/land.ts';
import { LayerKind, tileKey, type MapObject, type MapState, type Tile } from '../src/world/map.ts';
import { grow, placeOf, WAYS, wayOf } from '../src/world/plants.ts';
import { Turf, type Site } from '../src/world/turf.ts';
import { FakeWorld } from './fake-world.ts';

const file = (number: number) => `${String(number).padStart(16, '0')}.png`;
const soil = (number: number) => ({ files: [file(number), file(number + 1)], color: [10, 20, 30] });
const thing = (lies: boolean) => ({ lies, variants: [[[0, 0, 8, 8, 4, 6], [0, 0, 4, 4, 2, 3]], [[8, 0, 8, 8, 4, 6], [4, 0, 4, 4, 2, 3]]] });
const LIST = {
  schema: LAND, soils: { grass: soil(1), paving: soil(3), field: soil(5), sand: soil(7), sandstone: soil(9), gravel: soil(11) }, sheet: [file(90), file(91)],
  floors: {
    'lawn.1': { kind: 'grass' }, 'slab.1': { kind: 'sandstone' }, 'desert.1': { kind: 'sand' }, 'meadow.1': { kind: 'grass', set: 'high' }, 'some.1': { kind: 'grass', set: 'some' }, 'dry.1': { kind: 'grass', tint: [1.2, 1, 1] },
    'street.1': { kind: 'paving', turn: 'x' }, 'across.1': { kind: 'paving', turn: 'y' }, 'crop.1': { kind: 'field', set: 'crop' }, 'stony.1': { kind: 'grass', set: 'stony' }, 'grass_thick1.101': { kind: 'grass', set: 'high' }, 'path.1': { kind: 'gravel' },
  },
  crops: {
    high: { way: 'spread', count: 6, mix: { tuft: 1 } }, some: { way: 'chance', share: 0.25, mix: { tuft: 3, stone: 1 } },
    crop: { way: 'rows', count: 6, mix: { tuft: 1 } }, stony: { way: 'spread', count: 2, mix: { stone: 1 } },
  },
  things: { tuft: thing(false), stone: thing(true) },
};
const FLOORS = Object.keys(LIST.floors);
const colour = (width: number, height: number, [r, g, b, a]: readonly number[]): Pixels => ({ width, height, rgba: Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) => [r, g, b, a][at % 4]!) });
const pixelsOf = (name: string): Pixels => {
  const number = Number(name.slice(0, 16));
  return number >= 90 ? colour(16, 8, [0, 255, 0, 255]) : colour(number % 2 ? 768 : 384, number % 2 ? 384 : 192, [100, 100, 100, 255]);
};
const settle = () => new Promise((done) => setTimeout(done));

/** A store of ground whose files arrive when the test says so. */
function store(missing: readonly string[] = [], isFull = (_: Pixels): boolean => false) {
  const shown = new Map<number, any>();
  const uploads: Pixels[] = [];
  const asked: string[] = [];
  const gone: number[] = [];
  const textures = new Map<number, Pixels>();
  const soils = new Soils(new Land(LIST), {
    file: async (name) => { asked.push(name); return missing.includes(name) ? Promise.reject(new Error('gone')) : name as never; },
    decode: async (png) => pixelsOf(png as never),
    upload: (id, pixels) => { if (isFull(pixels)) throw new NoRoom('full'); uploads.push(pixels); textures.set(id, pixels); return { id } as never; },
    set: (number, picture) => shown.set(number, picture), remove: (texture) => { gone.push(texture.id); },
  });
  return { soils, shown, uploads, asked, gone, textures };
}

test('a list of ground is checked as a whole', () => {
  const land = new Land(LIST, 'materials/');
  assert.deepEqual(land.floor('across.1'), { soil: 'paving', turned: true });
  assert.deepEqual(land.floor('dry.1'), { soil: 'grass', turned: false, tint: [1.2, 1, 1] });
  assert.equal(land.floor('water.1'), undefined);
  assert.equal(land.water, undefined, 'without pictures of water the page shows the old ones');
  assert.equal(land.floor('constructor'), undefined);
  assert.equal(land.soils.get('grass')!.files[0], `materials/${file(1)}`);
  for (const wrong of [
    undefined, [], { ...LIST, schema: 'other' }, { ...LIST, sheet: ['a.png', 'b.png'] }, { ...LIST, soils: { ...LIST.soils, grass: { files: ['../x.png', file(1)], color: [1, 2, 3] } } },
    { ...LIST, soils: { ...LIST.soils, grass: { ...soil(1), color: [1, 2, 300] } } }, { ...LIST, floors: { x: { kind: 'moss' } } }, { ...LIST, floors: { x: { kind: 'grass', set: 'moss' } } },
    { ...LIST, floors: { x: { kind: 'grass', tint: [1, 2, 3] } } }, { ...LIST, crops: { ...LIST.crops, high: { way: 'spread', count: 1000, mix: { tuft: 1 } } } },
    { ...LIST, crops: { ...LIST.crops, high: { way: 'up', count: 1, mix: { tuft: 1 } } } }, { ...LIST, crops: { ...LIST.crops, high: { way: 'spread', count: 1, mix: { oak: 1 } } } },
    { ...LIST, things: { ...LIST.things, tuft: { lies: false, variants: [] } } }, { ...LIST, things: { ...LIST.things, tuft: { lies: false, variants: [[[0, 0], [0, 0]]] } } },
    ...[[0, 0, 0, 8, 4, 6], [0.5, 0, 8, 8, 4, 6]].map((cutting) => ({ ...LIST, things: { ...LIST.things, tuft: { lies: false, variants: [[cutting, cutting]] } } })),
  ]) assert.throws(() => new Land(wrong), /the list of ground is wrong/, JSON.stringify(wrong)?.slice(0, 80));
});

test('the same grows at a place for everybody, wherever they stand and whatever number the tile has', () => {
  const at = (x: number, y: number, left: number, top: number) => ({ player: { x, y }, position: [left, top] as const });
  assert.deepEqual(placeOf(at(5, 5, 3, 4), 6, 7), [4, 6]);
  assert.deepEqual(placeOf(at(105, 205, 3, 4), 106, 207), [4, 6]);
  assert.deepEqual(placeOf(at(5, 5, 0, 0), 4, 4), [23, 23], 'the next map begins there');
});

test('a tile has as many plants as its kind says, all of them on it', () => {
  const land = new Land(LIST);
  for (const [name, count] of [['high', 6], ['crop', 6], ['stony', 2]] as const) for (let way = 0; way < WAYS; way += 1) for (const turned of [false, true]) {
    const plants = grow(land, land.crops.get(name)!, [way, 0], turned);
    assert.equal(plants.length, count);
    for (const { x, y } of plants) assert.ok(x >= 0 && x <= 1 && y >= 0 && y <= 1, `${name} ${x} ${y}`);
  }
  const some = land.crops.get('some')!;
  const found = Array.from({ length: 24 * 24 }, (_, at) => grow(land, some, [at % 24, Math.floor(at / 24)], false).length);
  assert.ok(Math.max(...found) === 1);
  const share = found.filter((each) => each > 0).length / found.length;
  assert.ok(share > 0.19 && share < 0.31, `${share}`);
});

test('plants in a field stand in its rows', () => {
  const land = new Land(LIST);
  const rows = (turned: boolean) => new Set(grow(land, land.crops.get('crop')!, [0, 0], turned).map(({ x, y }) => Math.round((turned ? x : y) * 3)));
  assert.deepEqual([...rows(false)].sort(), [0, 1, 2]);
  assert.deepEqual([...rows(true)].sort(), [0, 1, 2]);
});

test('edges of ground meet at the sides of their tiles', () => {
  const ways = new Map([1, 2, 15].map((way) => [way, edges(colour(384, 192, [90, 120, 60, 255]), 1, true, way)]));
  const alpha = (way: number, x: number, y: number, column: number, row: number) => {
    const [drawn, frame] = [ways.get(way)!, edgeFrame(x, y, 1)];
    // The picture begins with the middle of tile 0, 0 at its left side.
    const [left, top] = [(((column + (x - y) * 24) % 48) + 48) % 48, (((row + (x + y) * 12) % 24) + 24) % 24];
    return drawn.rgba[((frame.y + top) * drawn.width + frame.x + left) * 4 + 3]!;
  };
  for (let x = 0; x < 4; x += 1) for (let y = 0; y < 4; y += 1) {
    for (let row = 2; row < 22; row += 1) assert.equal(alpha(15, x, y, 0, row), 255, 'covered from corner to corner');
    assert.equal(alpha(1, x, y, 0, 22), 0, 'nothing at the front corner if only the rear one is covered');
    // The right corner of a tile and the front one are the rear and the left one of the next along x.
    let differ = 0;
    for (let step = 2; step < 22; step += 1) {
      const [column, row] = [24 - step, 12 + step / 2];
      const [own, next] = [alpha(2, x, y, column - 1, Math.floor(row) - 1), alpha(1, x + 1, y, column - 24, Math.floor(row) - 12)];
      if (Math.abs(own - next) > 128) differ += 1;
    }
    assert.ok(differ <= 3, `${differ} of 20 pixels end at the side`);
  }
});

test('every old edge is told by its corners', () => {
  for (const { soils, pieces } of EDGES) for (const [name, corners] of Object.entries(pieces)) {
    assert.match(corners, /^\d{5}$/, name);
    assert.equal(edgeAs(name)!.soils, soils);
  }
  assert.equal(edgeAs('reed_small_m.101'), undefined);
});

test('an old floor is made to fill its tile without gaps', () => {
  // The tile as such pictures have it: 23 rows of 4 to 48 pixels in steps.
  const old = { width: 48, height: 23, rgba: new Uint8ClampedArray(48 * 23 * 4) };
  for (let y = 0; y < 23; y += 1) for (let x = 0; x < 48; x += 1) if (Math.abs(x - 23.5) < 2 * (12 - Math.abs(y - 11))) old.rgba.set([x, y, 0, 255], (y * 48 + x) * 4);
  const made = whole(old);
  assert.deepEqual([made.width, made.height], [48, 24]);
  for (let at = 3; at < made.rgba.length; at += 4) assert.equal(made.rgba[at], 255, `${(at >> 2) % 48}, ${Math.floor((at >> 2) / 48)}`);
});

test('a picture laid beside itself is the same everywhere', () => {
  const one = { width: 3, height: 2, rgba: Uint8ClampedArray.from({ length: 24 }, (_, at) => at) };
  const { width, height, rgba } = repeated(one, 4);
  assert.deepEqual([width, height, rgba.length], [12, 8, 384]);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) assert.equal(rgba[(y * width + x) * 4], ((y % 2) * 3 + (x % 3)) * 4, `${x}, ${y}`);
});

test('an old floor is drawn from a picture of several tiles', () => {
  const { soils, shown } = store();
  const number = soils.old(7, colour(48, 24, [0, 0, 255, 255]));
  soils.frame();
  assert.deepEqual([shown.get(number).tile, shown.get(number).frame.width, shown.get(number).frame.height], [[48, 24], 192, 96]);
});

test('many old floors never upload more than a small texture at once', () => {
  const { soils, shown, uploads } = store();
  const numbers = Array.from({ length: 45 }, (_, at) => {
    const number = soils.old(at, colour(48, 24, [at, 0, 255, 255]));
    soils.frame();
    return number;
  });
  assert.ok(Math.max(...uploads.map(({ rgba }) => rgba.length)) <= 2 * 1024 * 1024);
  assert.equal(new Set(numbers.map((number) => shown.get(number).texture.id)).size, 2);
});

test('a shelf puts pictures beside and below each other, and has another texture after that', () => {
  const uploads: Pixels[] = [];
  const shelf = new Shelf(100, (pixels) => { uploads.push(pixels); return { id: uploads.length } as never; });
  const places = [colour(60, 10, [1, 0, 0, 255]), colour(40, 20, [2, 0, 0, 255]), colour(50, 5, [3, 0, 0, 255])].map((each) => shelf.add(each));
  assert.deepEqual(places.map(({ x, y }) => [x, y]), [[0, 0], [60, 0], [0, 20]]);
  assert.equal(shelf.shows(places[0]!), false);
  assert.equal(shelf.renew(), undefined);
  assert.deepEqual([shelf.texture.id, shelf.shows(places[2]!)], [1, true]);
  assert.deepEqual([uploads[0]!.width, uploads[0]!.height], [100, 25]);
  assert.deepEqual(places.map(({ x, y }) => uploads[0]!.rgba[(y * 100 + x) * 4]), [1, 2, 3]);
  const last = shelf.add(colour(10, 5, [4, 0, 0, 255]));
  assert.deepEqual([shelf.texture.id, shelf.shows(last)], [1, false]);
  assert.equal(shelf.renew()!.id, 1, 'the first texture is not needed any more');
  assert.equal(shelf.texture.id, 2);
  assert.deepEqual([shelf.fits({ width: 101, height: 1 }), shelf.fits({ width: 100, height: 20_960 }), shelf.fits({ width: 40, height: 20_930 })], [false, false, true]);
});

test('a floor has its plain colour until its picture is there, under the same number', async () => {
  const { soils, shown, asked } = store();
  const number = soils.floor(soils.land.floor('street.1')!);
  assert.equal(soils.floor(soils.land.floor('street.1')!), number);
  assert.notEqual(soils.floor(soils.land.floor('across.1')!), number, 'its lines run the other way');
  soils.frame();
  assert.deepEqual([shown.get(number).tile, shown.get(number).frame.width, soils.pending], [[48, 24], 48, 1]);
  assert.deepEqual(asked, [file(3)]);
  await settle();
  soils.frame();
  assert.deepEqual([shown.get(number).tile, shown.get(number).frame.width, shown.get(number).mirrored, soils.pending], [[96, 48], 768, undefined, 0]);
  assert.equal(shown.get(number + 1).mirrored, true);
});

test('the other size shows until the wanted one is there, and where that is missing', async () => {
  const { soils, shown } = store([file(4)]);
  soils.fine = false;
  const [lawn, street] = ['lawn.1', 'street.1'].map((name) => soils.floor(soils.land.floor(name)!)) as [number, number];
  await settle();
  await settle();
  soils.frame();
  assert.deepEqual([shown.get(lawn).tile, shown.get(street).tile], [[48, 24], [96, 48]]);
  soils.fine = true;
  soils.frame();
  assert.deepEqual(shown.get(lawn).tile, [48, 24]);
  await settle();
  soils.frame();
  assert.deepEqual(shown.get(lawn).tile, [96, 48]);
});

test('after a change of the zoom, what is painted shows until the other size is', async () => {
  const { soils, shown } = store();
  const [meadow, edge] = [soils.floor(soils.land.floor('meadow.1')!), soils.edge(soils.land.floor('lawn.1')!, 3, 0, 0)];
  const paint = async () => {
    for (let at = 0; at < 4 || soils.pending > 0; at += 1) {
      await settle();
      soils.frame();
    }
  };
  await paint();
  const before = [shown.get(meadow), shown.get(edge)];
  assert.deepEqual(before.map(({ tile, frame }) => [tile[0], frame.width]), [[96, 768], [96, 96]]);
  soils.fine = false;
  soils.frame(-1);
  await settle();
  assert.deepEqual([shown.get(meadow).frame, shown.get(edge).frame], before.map(({ frame }) => frame));
  await paint();
  assert.deepEqual([shown.get(meadow), shown.get(edge)].map(({ tile, frame }) => [tile[0], frame.width]), [[48, 384], [48, 48]]);
});

test('files of what is near are brought before it is in sight, and asked for again if that failed', async () => {
  const gone = [file(5)];
  const { soils, asked } = store(gone);
  const [field, street, other] = ['crop.1', 'street.1', Object.keys(LIST.floors).find((name) => !['crop.1', 'street.1'].map((each) => soils.land.floor(each)!.soil).includes(soils.land.floor(name)!.soil))!].map((name) => soils.land.floor(name)!.soil) as [string, string, string];
  soils.near(field);
  assert.deepEqual(asked, [], 'what is in sight comes first');
  soils.rest();
  for (const soil of [street, street, field]) soils.near(soil);
  assert.deepEqual([asked, soils.pending], [[file(5), soils.land.soils.get(street)!.files[0]], 0], 'each once, and nothing else');
  soils.near(other);
  assert.equal(asked.length, 3);
  await settle();
  gone.length = 0;
  soils.floor(soils.land.floor('street.1')!);
  soils.floor(soils.land.floor('crop.1')!);
  assert.deepEqual(asked.slice(3), [file(90), file(5)], 'the picture of the street is there, and the field needs what grows on it');
});

test('textures of all ground stay small, and those that nothing shows any more are taken away', async () => {
  const kinds = Array.from({ length: 24 }, (_, at) => `kind${at}`);
  const list = {
    ...LIST, soils: Object.fromEntries(kinds.map((kind, at) => [kind, soil(at * 2 + 1)])),
    floors: Object.fromEntries(kinds.flatMap((kind) => [[`${kind}.1`, { kind }], [`${kind}.2`, { kind, set: 'crop' }]])),
  };
  const [live, shown] = [new Map<number, number>(), new Map<number, any>()];
  let largest = 0;
  const soils = new Soils(new Land(list), {
    file: async (name) => name as never, decode: async (png) => pixelsOf(png as never),
    upload: (id, { width, height }) => {
      live.set(id, width * height * 4);
      largest = Math.max(largest, width * height * 4);
      return { id } as never;
    },
    set: (number, picture) => shown.set(number, picture), remove: ({ id }) => assert.ok(live.delete(id), 'it was there'),
  });
  for (const fine of [true, false]) {
    soils.fine = fine;
    for (const name of Object.keys(list.floors)) {
      soils.floor(soils.land.floor(name)!);
      await settle();
      soils.frame();
      for (const { texture } of shown.values()) assert.ok(live.has(texture.id), 'what shows is there');
      soils.drawn();
      for (const { texture } of shown.values()) assert.ok(live.has(texture.id), 'what shows stays');
    }
    while (soils.pending > 0) soils.frame();
    soils.drawn();
  }
  assert.ok(largest <= 8 * 1024 * 1024, `${largest}`);
  const all = [...live.values()].reduce((sum, each) => sum + each, 0);
  assert.ok(all < 90 * 1024 * 1024, `${all}`);
});

test('large pictures of ground that is nowhere in the world are given back, the longest unneeded first, and come again', async () => {
  const kinds = Array.from({ length: 40 }, (_, at) => `kind${at}`);
  const list = { ...LIST, soils: Object.fromEntries(kinds.map((kind, at) => [kind, soil(at * 2 + 1)])), floors: Object.fromEntries(kinds.map((kind) => [`${kind}.1`, { kind }])) };
  const [live, shown] = [new Map<number, number>(), new Map<number, any>()];
  const soils = new Soils(new Land(list), {
    file: async (name) => name as never, decode: async (png) => pixelsOf(png as never),
    upload: (id, { width, height }) => { live.set(id, width * height * 4); return { id } as never; },
    set: (number, picture) => shown.set(number, picture), remove: ({ id }) => assert.ok(live.delete(id), 'it was there'),
  });
  const bytes = () => [...live.values()].reduce((sum, each) => sum + each, 0);
  const isLarge = (number: number) => shown.get(number).tile[0] === 96;
  const show = async (at: number) => {
    const number = soils.floor(soils.land.floor(`kind${at}.1`)!);
    await settle();
    soils.frame();
    soils.drawn();
    return number;
  };
  const numbers: number[] = [];
  for (let at = 0; at < kinds.length; at += 1) numbers.push(await show(at));
  assert.ok(numbers.every(isLarge) && bytes() > 40 * 1024 * 1024);
  const now = performance.now() + 10_000;
  assert.ok(soils.isCrowded(now));
  // All were needed a moment ago.
  soils.keep(numbers, now);
  soils.keep([], now + 1000);
  assert.ok(numbers.every(isLarge));
  soils.keep(numbers.slice(0, 5), now + 8000);
  soils.frame();
  assert.ok(numbers.slice(0, 5).every(isLarge), 'the world has these');
  assert.ok(numbers.some((number) => !isLarge(number)));
  for (const { texture } of shown.values()) assert.ok(live.has(texture.id), 'what shows is there');
  soils.drawn();
  for (const { texture } of shown.values()) assert.ok(live.has(texture.id), 'what shows stays');
  assert.ok(bytes() <= 24.5 * 1024 * 1024, `${bytes()}`);
  const gone = numbers.findIndex((number) => !isLarge(number));
  assert.equal(await show(gone), numbers[gone]);
  assert.ok(isLarge(numbers[gone]!), 'it is there again');
  soils.fine = false;
  soils.frame();
  soils.fine = true;
  soils.frame();
  for (const { texture } of shown.values()) assert.ok(live.has(texture.id), 'nothing given back is asked for');
});

test('a sheet that is smaller than what the list says is not used', async () => {
  const list = { ...LIST, things: { ...LIST.things, tuft: { lies: false, variants: [[[10, 0, 8, 8, 4, 6], [0, 0, 4, 4, 2, 3]]] } } };
  const soils = new Soils(new Land(list), { file: async (name) => name as never, decode: async (png) => pixelsOf(png as never), upload: (id) => ({ id }) as never, set: () => {}, remove: () => {} });
  soils.floor(soils.land.floor('meadow.1')!);
  await settle();
  await settle();
  assert.equal(soils.detail, 1);
});

test('a bunch shows the plants that the ground shows at its tile', () => {
  const land = new Land({ ...LIST, things: { ...LIST.things, tuft: { lies: false, variants: [[[0, 0, 4, 4, 2, 4], [0, 0, 2, 2, 1, 2]]] } } });
  const crop = { ...land.crops.get('high')!, count: 3 };
  const [bare, sheet] = [colour(768, 384, [100, 100, 100, 255]), colour(16, 8, [0, 255, 0, 255])];
  const ground = overgrown(land, crop, { soil: 'grass', turned: false }, bare, sheet, 2);
  const { pixels, bunches } = bunch(land, crop, false, sheet, 2);
  const isGreen = ({ rgba, width }: Pixels, x: number, y: number) => rgba[(y * width + x) * 4 + 1]! > 200;
  for (const [x, y] of [[4, 2], [5, 5], [3, 1]] as const) {
    let [both, all] = [0, 0];
    for (const cutting of bunches[wayOf(x, y)]!) if (cutting) for (let row = 0; row < cutting[3]; row += 1) for (let column = 0; column < cutting[2]; column += 1) {
      if (pixels.rgba[((cutting[1] + row) * pixels.width + cutting[0] + column) * 4 + 3]! < 200) continue;
      // The front corner of the tile is where the next one begins.
      const [across, down] = [(x - y) * 48 + column - cutting[4], (x + y + 2) * 24 + row - cutting[5]];
      all += 1;
      if (isGreen(ground, ((across % 768) + 768) % 768, ((down % 384) + 384) % 384)) both += 1;
    }
    assert.ok(all > 20 && both / all > 0.9, `${both} of ${all}`);
  }
});

const object = (layer: number, face: number, more: Partial<MapObject> = {}): MapObject => ({ layer, face, flags: 0, ...more });
const { FLOOR, FLOOR_MASK, ITEM, WALL } = LayerKind;
const NAMES = ['', ...FLOORS, 'water.1', 'grassd_m1.101', 'grassd_m3.101', 'sand_dm1.101', 'sand_dm9.101', 'grassd_m8.101', 'grassd_m12.101', 'sand_dm13.101', 'sand_dm17.101', 'grass_leafm5.101', 'grass_thick_m1.101', 'grass_thick_m2.101', 'grass_thick_m8.101', 'bridge.1', 'rail.1', 'stony_dull.1', 'reed.1'];
const face = (name: string) => NAMES.indexOf(name);
const tile = (...objects: MapObject[]): Tile => ({
  height: 0, fog: false, light: [], local: [0], occluder: { bits: 0, sides: 0, down: 0 }, objects: new Map(objects.map((each) => [each.layer, each])),
});

/** The new ground over a map; `draw` shows other tiles in the place of some. */
async function turf(tiles: Record<string, Tile>, fine = true, up = 0, isFull?: (pixels: Pixels) => boolean) {
  const { soils, shown, uploads } = store([], isFull);
  soils.fine = fine;
  const world = new FakeWorld();
  const filled = new Set(['water.1', 'bridge.1']);
  let id = 0;
  let state: MapState;
  const site: Site = {
    get state() { return state; }, screen: [480, 270], up, next: () => (id += 1), id: () => undefined, name: (each) => NAMES[each]!, shows: () => true, isEmpty: () => false,
    whole: (each) => (filled.has(NAMES[each]!) ? colour(48, 24, [0, 0, 255, 255]) : undefined),
    floor: (level, surface, key) => state.levels.get(level)?.get(key)?.objects.get(surface * 7)?.height ?? (state.levels.get(level)?.get(key)?.objects.has(surface * 7) ? 0 : undefined),
  };
  const it = new Turf(world as unknown as World, soils, site);
  const all: Record<string, Tile> = {};
  const draw = (changed: Record<string, Tile>, player: readonly [number, number] = [0, 0]) => {
    Object.assign(all, changed);
    const level = new Map(Object.entries(all).map(([at, each]) => [tileKey(...at.split(',').map(Number) as [number, number]), each]));
    state = { generation: 1, player: { x: player[0], y: player[1], level: 0, subLayer: 0 }, position: player, levels: new Map([[0, level]]) } as unknown as MapState;
    it.mark(0, Object.keys(changed).map((at) => tileKey(...at.split(',').map(Number) as [number, number])));
    it.frame();
  };
  draw(tiles);
  await settle();
  it.frame();
  const on = (x: number, y: number) => [...world.objects.values()].filter((each) => each['tile'][0] === x && each['tile'][1] === y);
  return { it, world, draw, on, shown, uploads, soils, filled };
}

test('all ground that the world has is among what is kept', async () => {
  const { it, world, soils, shown } = await turf({
    '0,0': tile(object(FLOOR, face('meadow.1'))), '1,0': tile(object(FLOOR, face('across.1'))), '2,0': tile(object(FLOOR, face('bridge.1'))),
    '1,1': tile(object(FLOOR, face('across.1')), object(FLOOR_MASK, face('grassd_m1.101'))), '4,4': tile(object(FLOOR, face('dry.1'))), '5,4': tile(object(FLOOR, face('crop.1'))), '7,7': tile(object(FLOOR, face('desert.1'))),
  });
  const has = ['meadow.1', 'across.1', 'bridge.1', 'dry.1', 'crop.1'].map((name) => it.picture(object(FLOOR, face(name)), 0, tileKey(0, 0))!);
  it.frame();
  let kept: Iterable<number> = [];
  soils.isCrowded = () => true;
  soils.keep = (numbers) => { kept = numbers; };
  const before = shown.size;
  it.frame();
  assert.equal(shown.size, before, 'nobody asked for the last one, so it is not made');
  const textures = new Set([...kept].map((number) => shown.get(number).texture.id));
  const drawn = [...world.objects.values()].flatMap((each) => each['picture'] ?? []);
  assert.ok(drawn.length > 0, 'edges and what is below a bridge');
  for (const number of [...has, ...drawn]) assert.ok(textures.has(shown.get(number).texture.id), `${number}`);
});

test('ground and plants without room for their pictures cost only these, and come once there is room', async (t) => {
  const warned = t.mock.method(console, 'warn', () => {});
  let [full, now] = [true, 1000];
  t.mock.method(performance, 'now', () => now);
  const { it, on, shown } = await turf({ '0,0': tile(object(FLOOR, face('lawn.1'))), '1,0': tile(object(FLOOR, face('grass_thick1.101')), object(FLOOR_MASK, face('grass_thick_m1.101'))) }, true, 0, ({ width, height }) => full && width * height > 48 * 24);
  const lawn = it.picture(object(FLOOR, face('lawn.1')), 0, tileKey(0, 0))!;
  it.frame();
  await settle();
  it.frame();
  assert.deepEqual([shown.get(lawn).tile, shown.get(lawn).texture.id > 0], [[48, 24], true], 'a small plain one');
  assert.ok([...shown.values()].every(({ texture }) => texture), 'each number that ground may name has a texture');
  const before = warned.mock.callCount();
  it.frame();
  assert.equal(warned.mock.callCount(), before, 'it is not tried again at once');
  const some = on(1, 0).length;
  [full, now] = [false, 20_000];
  it.frame();
  assert.equal(shown.get(lawn).frame.width, 768);
  assert.ok(on(1, 0).length >= some && on(1, 0).every((each) => each['picture'] || each['texture']));
});

test('what has no room keeps the picture that it had, and never covers what is below it', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let [full, now] = [false, 1000];
  t.mock.method(performance, 'now', () => now);
  const { soils, shown, textures, gone } = store([], () => full);
  const floor = (name: string) => soils.land.floor(name)!;
  const frames = async () => { for (let at = 0; at < 6; at += 1) { await settle(); now += 300; soils.frame(); soils.drawn(); } };
  /** How much of a picture covers what is below, from 0 to 1. */
  const cover = (number: number) => {
    const { texture, frame } = shown.get(number);
    const { rgba, width } = textures.get(texture.id)!;
    let sum = 0;
    for (let y = 0; y < frame.height; y += 1) for (let x = 0; x < frame.width; x += 1) sum += rgba[((frame.y + y) * width + frame.x + x) * 4 + 3]! / 255;
    return sum / frame.width / frame.height;
  };
  const lawn = soils.floor(floor('lawn.1'));
  await frames();
  full = true;
  const [edge, meadow] = [soils.edge(floor('desert.1'), 1, 0, 0), soils.floor(floor('meadow.1'))];
  soils.frame(-1);
  assert.equal(cover(edge), 0, 'before it is painted');
  await frames();
  assert.equal(cover(edge), 0, 'without room');
  soils.fine = false;
  await frames();
  assert.deepEqual([lawn, meadow].map((number) => shown.get(number).tile), [[96, 48], [96, 48]], 'they keep the large picture');
  assert.ok([...shown.values()].every(({ texture }) => !gone.includes(texture.id)));
  [full, now] = [false, now + 10_000];
  await frames();
  assert.deepEqual([lawn, meadow].map((number) => shown.get(number).tile), [[48, 24], [48, 24]]);
  assert.ok(cover(edge) > 0 && cover(edge) < 1);
  assert.ok([...shown.values()].every(({ texture }) => !gone.includes(texture.id)));
});

test('whatever finds room or not, what shows is there, and the world keeps what it has', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let now = 1000;
  t.mock.method(performance, 'now', () => now);
  let seed = 5;
  const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
  const kinds = Array.from({ length: 16 }, (_, at) => `kind${at}`);
  const list = { ...LIST, soils: Object.fromEntries(kinds.map((kind, at) => [kind, soil(at * 2 + 1)])), floors: Object.fromEntries(kinds.map((kind, at) => [`${kind}.1`, { kind, ...(at % 2 && { set: 'high' }) }])) };
  const [live, shown] = [new Set<number>(), new Map<number, any>()];
  const soils = new Soils(new Land(list), {
    file: async (name) => name as never, decode: async (png) => pixelsOf(png as never),
    upload: (id) => { if (live.size > 1 && random() < 0.4) throw new NoRoom('full'); live.add(id); return { id } as never; },
    set: (number, picture) => shown.set(number, picture), remove: ({ id }) => assert.ok(live.delete(id), 'it was there'),
  });
  const isThere = () => { for (const { texture } of shown.values()) assert.ok(live.has(texture.id)); };
  const spare = [...live];
  const isOwn = (number: number) => !spare.includes(shown.get(number).texture.id);
  let world: number[] = [];
  for (let round = 0; round < 70; round += 1) {
    now += random() < 0.2 ? 6000 : 300;
    if (random() < 0.15) soils.fine = !soils.fine;
    if (random() < 0.4) {
      const names = kinds.filter(() => random() < 0.2);
      world = names.flatMap((name, at) => [soils.floor(soils.land.floor(`${name}.1`)!), soils.edge(soils.land.floor(`${name}.1`)!, 1 + (at % 15), 0, 0)]);
      await settle();
    }
    const had = world.filter((number) => shown.has(number) && isOwn(number));
    soils.keep(world, now);
    if (random() < 0.3) soils.relieve(random() * 2 ** 24);
    soils.frame();
    isThere();
    soils.drawn();
    isThere();
    assert.ok(had.every(isOwn), 'it keeps its picture');
  }
});

/** Ten kinds of ground in a store with room for so many bytes; `uploads` counts what found some. */
function crowded(t: TestContext, room: number, missing?: string) {
  t.mock.method(console, 'warn', () => {});
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = { now: 1000 };
  t.mock.method(performance, 'now', () => clock.now);
  const kinds = Array.from({ length: 10 }, (_, at) => `kind${at}`);
  const list = { ...LIST, soils: Object.fromEntries(kinds.map((kind, at) => [kind, soil(at * 2 + 1)])), floors: Object.fromEntries(kinds.map((kind) => [`${kind}.1`, { kind }])) };
  const [live, shown, count] = [new Map<number, number>(), new Map<number, any>(), { uploads: 0 }];
  const used = () => [...live.values()].reduce((sum, each) => sum + each, 0);
  const store = new Store({
    upload: (id, { rgba }) => {
      if (used() + rgba.length > room) throw Object.assign(new Error('full'), { code: 'limit-exceeded' });
      live.set(id, rgba.length);
      count.uploads += 1;
      return { id } as never;
    },
  }, () => {});
  const soils = new Soils(new Land(list), {
    file: async (name) => (name === missing ? Promise.reject(new Error('gone')) : name as never), decode: async (png) => pixelsOf(png as never), upload: (id, pixels) => store.upload(id, pixels),
    set: (number, picture) => shown.set(number, picture), remove: ({ id }) => assert.ok(live.delete(id), 'it was there'),
  });
  store.relief = (bytes) => soils.relieve(bytes);
  /** Lets so much time pass. */
  const pass = async (ms: number) => {
    for (let left = ms; left > 0; left -= 100) {
      clock.now += 100;
      soils.frame();
      for (const { texture } of shown.values()) assert.ok(live.has(texture.id), 'what shows is there');
      soils.drawn();
      if (soils.pending > 0) await Promise.resolve();
    }
  };
  const floors = (from: number, to: number) => kinds.slice(from, to).map((kind) => soils.floor(soils.land.floor(`${kind}.1`)!));
  return { soils, shown, live, used, count, pass, floors };
}
/** The bytes of one of them in the full size. In the other one all share textures, and take a quarter. */
const LARGE = 768 * 384 * 4;

test('ground of the size before a change of the zoom goes when something finds no room, and no other', async (t) => {
  const { soils, shown, live, count, pass, floors } = crowded(t, 2 ** 20 + 7.4 * LARGE);
  const first = floors(0, 4);
  await pass(1000);
  soils.fine = false;
  await pass(1000);
  const before = [...live.keys()];
  assert.ok(first.every((number) => shown.get(number).tile[0] === 48));
  assert.equal(soils.relieve(1), 0, 'who changes the zoom may change it back');
  await pass(3000);
  assert.deepEqual([...live.keys()], before, 'nothing goes while there is room');
  soils.fine = true;
  await pass(1000);
  const uploads = count.uploads;
  const second = floors(4, 7);
  await pass(4000);
  assert.ok([...first, ...second].every((number) => shown.get(number).tile[0] === 96), 'all have the size of the zoom');
  assert.ok(count.uploads - uploads <= 6);
});

test('ground that had no room before the zoom changed back takes none from others', async (t) => {
  const { soils, live, shown, pass, floors } = crowded(t, 2 ** 20 + 4 * LARGE);
  soils.fine = false;
  const world = floors(0, 6);
  await pass(4000);
  soils.fine = true;
  await pass(1500);
  soils.fine = false;
  await pass(1500);
  const before = [...live.keys()];
  await pass(30_000);
  assert.ok(world.every((number) => shown.get(number).tile[0] === 48));
  assert.deepEqual([...live.keys()], before, 'nothing more came');
  soils.relieve(Infinity);
  const shows = new Set([...shown.values()].map(({ texture }) => texture.id));
  assert.deepEqual([...live.keys()].filter((id) => id >= 800_002 && !shows.has(id)), [], 'all that nobody sees can go');
});

test('ground never gives back a texture that it is about to show', async (t) => {
  const { soils, live, shown, pass, floors } = crowded(t, 2 ** 20 + 8 * LARGE);
  const world = floors(0, 3);
  await pass(4000);
  soils.fine = false;
  await pass(4000);
  const [small] = [shown.get(world[0]!).texture.id];
  const large = [...live.keys()].filter((id) => id >= 800_002 && live.get(id) === LARGE && id !== small);
  assert.equal(large.length, 3);
  soils.fine = true;
  soils.relieve(Infinity);
  assert.ok(large.every((id) => live.has(id)));
  soils.fine = false;
  assert.equal(soils.relieve(1), LARGE, 'no more than is needed');
});

test('plants keep a texture that no ground shows any more', async (t) => {
  for (const plant of ['bunches', 'things']) {
    const { soils, live, pass, floors } = crowded(t, 2 ** 26, file(90));
    soils.fine = false;
    floors(0, 2);
    assert.equal(soils.detail, undefined);
    await pass(1000);
    assert.equal(soils.detail, 1);
    const { shelf } = plant === 'things' ? soils.things(1) : soils.bunches('high', false, 1).place;
    await pass(1000);
    soils.fine = true;
    await pass(4000);
    assert.equal(soils.detail, 1, 'the sheet of the other size is missing');
    soils.relieve(2 ** 26);
    assert.ok(live.has(shelf.texture.id), plant);
    t.mock.restoreAll();
    t.mock.timers.reset();
  }
});

test('ground of the other size goes also while other ground comes into sight', async (t) => {
  const { soils, live, pass, floors } = crowded(t, 2 ** 26);
  floors(0, 3);
  await pass(1000);
  const large = [...live].flatMap(([id, bytes]) => (bytes === LARGE ? [id] : []));
  soils.fine = false;
  for (let at = 3; at < 8; at += 1) {
    floors(at, at + 1);
    await pass(600);
  }
  assert.equal(soils.relieve(LARGE), LARGE, 'no more than is needed');
  assert.deepEqual([large.length, large.filter((id) => live.has(id)).length], [3, 2]);
});

test('a zoom that changes every second in a full store does not load the same again and again', async (t) => {
  for (const room of [2, 3, 4.5, 6]) {
    const { soils, count, pass, floors } = crowded(t, 2 ** 20 + room * LARGE);
    floors(0, 4);
    await pass(4000);
    let after = 0;
    for (let second = 0; second < 60; second += 1) {
      soils.fine = !soils.fine;
      await pass(1000);
      if (second === 5) after = count.uploads;
    }
    assert.equal(count.uploads, after, `${room}`);
    t.mock.restoreAll();
    t.mock.timers.reset();
  }
});

test('more ground without room does not put off the next try', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let [full, now] = [true, 1000];
  t.mock.method(performance, 'now', () => now);
  const { soils, shown } = store([], ({ width, height }) => full && width * height > 48 * 24);
  const street = soils.floor(soils.land.floor('street.1')!);
  await settle();
  soils.frame();
  now += 8000;
  soils.floor(soils.land.floor('desert.1')!);
  await settle();
  soils.frame();
  [full, now] = [false, now + 2100];
  soils.frame();
  assert.equal(shown.get(street).frame.width, 768);
});

test('as long as there is no room, ground is tried again every ten seconds and not in every frame', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let [full, now, refused] = [true, 1000, 0];
  t.mock.method(performance, 'now', () => now);
  const { soils, shown } = store([], ({ width, height }) => {
    if (!full || width * height <= 48 * 24) return false;
    refused += 1;
    return true;
  });
  const street = soils.floor(soils.land.floor('street.1')!);
  await settle();
  const tries: number[] = [];
  for (const since = now; now < since + 45_000; now += 100) {
    const before = refused;
    soils.frame();
    if (refused > before) tries.push(refused - before);
  }
  assert.deepEqual(tries, [1, 1, 1, 1, 1]);
  full = false;
  for (const since = now; now < since + 10_000; now += 100) soils.frame();
  assert.equal(shown.get(street).frame.width, 768);
});

test('after a change of the zoom, only ground that comes near is brought in the new size', async () => {
  const { soils, asked } = store();
  soils.near('grass');
  soils.rest();
  soils.fine = false;
  soils.near('paving');
  assert.deepEqual(asked.map((name) => name.split('/').at(-1)), [file(1), file(4)]);
  soils.near('grass');
  assert.equal(asked.length, 3);
});

test('the ground itself shows what covers it, near and far', async () => {
  for (const fine of [true, false]) {
    const { on, it, shown } = await turf({ '0,0': tile(object(FLOOR, face('meadow.1'))) }, fine);
    assert.deepEqual(on(0, 0), []);
    const [meadow, lawn] = ['meadow.1', 'lawn.1'].map((name) => it.picture(object(FLOOR, face(name)), 0, tileKey(0, 0))!) as [number, number];
    await settle();
    it.frame();
    assert.deepEqual([shown.get(meadow).frame.width, shown.get(lawn).frame.width], fine ? [768, 768] : [384, 384]);
    assert.notDeepEqual([shown.get(meadow).texture, shown.get(meadow).frame], [shown.get(lawn).texture, shown.get(lawn).frame]);
  }
});

test('the ways of tiles come again where the picture of the ground does', () => {
  for (const [x, y] of [[0, 0], [3, 5], [-7, 2]] as const) for (const [dx, dy] of [[8, 8], [8, -8], [16, 0]] as const) assert.equal(wayOf(x + dx, y + dy), wayOf(x, y));
  assert.equal(new Set(Array.from({ length: 64 }, (_, at) => wayOf(at % 8, Math.floor(at / 8)))).size, WAYS);
});

test('where somebody stands and beside other ground, plants are there once more: behind people and before them', async () => {
  const meadow = object(FLOOR, face('meadow.1'));
  const all: Record<string, Tile> = {};
  for (let x = 0; x < 7; x += 1) for (let y = 0; y < 5; y += 1) all[`${x},${y}`] = tile(meadow);
  const { on, draw } = await turf({ ...all, '6,2': tile(object(FLOOR, face('lawn.1'))) });
  assert.deepEqual(on(2, 2), []);
  assert.ok(on(5, 2).length >= 1 && on(5, 2).length <= 2);
  for (const each of on(5, 2)) assert.deepEqual([each['anchor'], each['pickable'], each['hides'], each['scale']], ['standing', false, false, [0.5, 0.5]]);
  draw({ '2,2': tile(meadow, object(LayerKind.LIVING, 99)) });
  assert.ok(on(2, 2).length > 0);
  assert.ok(on(3, 3).length > 0, 'they walk to there');
  draw({ '2,2': tile(meadow) });
  assert.deepEqual([on(2, 2), on(3, 3)], [[], []]);
});

test('no plant stands before what lies around or a way to go', async () => {
  const meadow = object(FLOOR, face('meadow.1'));
  const some = object(FLOOR, face('some.1'));
  const person = object(LayerKind.LIVING, 98);
  const { on, draw } = await turf({ '0,0': tile(meadow, person), '1,0': tile(meadow), '1,1': tile(meadow) });
  const before = on(1, 0).length;
  assert.ok(on(0, 0).length > 0 && before > 0);
  draw({ '0,0': tile(meadow, person, object(ITEM, 99)) });
  assert.deepEqual([on(0, 0), on(1, 0)], [[], []]);
  draw({ '0,0': tile(meadow, person) });
  assert.equal(on(1, 0).length, before);
  draw({ '0,0': tile(meadow, person, object(WALL, 99, { door: true })) });
  assert.deepEqual(on(0, 0), [], 'nothing grows in a door');
  const field: Record<string, Tile> = {};
  for (let x = 0; x < 9; x += 1) for (let y = 0; y < 9; y += 1) field[`${x},${y}`] = tile(some);
  const other = await turf(field);
  const ids = [...other.world.objects.values()].filter((each) => each['rank'] !== FLOOR_MASK || each['subLayer'] !== 0);
  assert.ok(ids.length > 0, 'tufts stand here and there');
  other.draw(Object.fromEntries(Object.keys(field).map((at) => [at, tile(some, object(ITEM, 99))])));
  for (const each of other.world.objects.values()) if (each['subLayer'] !== 0 || each['rank'] !== FLOOR_MASK) {
    const [right, down] = [each['offset'][0] / 24, each['offset'][1] / 12 + 2 - 1];
    assert.ok(down < 0 || down >= 1 || Math.abs(right) >= 0.55, `${right} ${down}`);
  }
});

test('tall grass reaches over short grass where its old edge did, and over nothing else', async () => {
  // At the corners and in the middle: rear 9, right 2, left 9, front 1, middle 3.
  const [tall, short] = [object(FLOOR_MASK, face('grass_thick_m8.101')), object(FLOOR_MASK, face('grassd_m1.101'))];
  const field = (of: Tile) => Object.fromEntries(Array.from({ length: 64 }, (_, at) => [`${at % 8 - 4},${Math.floor(at / 8) - 4}`, of]));
  const tufts = async (...objects: MapObject[]) => [...(await turf(field(tile(...objects)))).world.objects.values()].filter((each) => each['anchor'] === 'standing');
  const lawn = object(FLOOR, face('lawn.1'));
  const all = await tufts(lawn, tall);
  assert.ok(all.length > 32, `${all.length} tufts`);
  let [right, rear] = [0, 0];
  for (const { offset } of all) {
    const [across, along] = [offset[0] / 24, offset[1] / 12 + 2];
    const [x, y] = [(along + across) / 2, (along - across) / 2];
    assert.ok(Math.min(x, 1 - y) < 0.75, `nothing stands in the right corner, ${x} ${y}`);
    if (x > y) right += 1;
    if (x + y < 1) rear += 1;
  }
  assert.ok(right < all.length / 2, `${right} of ${all.length} are on the right`);
  assert.ok(rear > all.length / 2, `${rear} of ${all.length} are at the rear`);
  assert.equal((await tufts(lawn, short)).length, 0);
  assert.equal((await tufts(object(FLOOR, face('street.1')), tall)).length, 0, 'the edge itself shows there');
  assert.equal((await tufts(lawn, tall, object(WALL, 99, { door: true }))).length, 0, 'nothing grows in a door');
  assert.equal((await tufts(lawn, tall, object(7 + FLOOR, face('lawn.1')))).length, 0, 'another floor is above it');
  const meadow = object(FLOOR, face('meadow.1'));
  assert.equal((await tufts(meadow, tall)).length, (await tufts(meadow, short)).length, 'it is tall already');
});

test('tall grass makes room for what is dropped there, and comes back', async () => {
  const [lawn, tall] = [object(FLOOR, face('lawn.1')), object(FLOOR_MASK, face('grass_thick_m2.101'))];
  const item = tile(lawn, tall, object(ITEM, 99));
  const places = (on: readonly Record<string, any>[]) => on.map((each) => String(each['offset'])).sort();
  let changes = 0;
  for (let x = -3; x <= 3; x += 1) {
    const { on, draw } = await turf({ [`${x},0`]: tile(lawn, tall) });
    const before = places(on(x, 0));
    draw({ [`${x},0`]: item });
    const now = places(on(x, 0));
    assert.deepEqual(now, places((await turf({ [`${x},0`]: item })).on(x, 0)));
    if (now.length < before.length) changes += 1;
    draw({ [`${x},0`]: tile(lawn, tall) });
    assert.deepEqual(places(on(x, 0)), before);
  }
  assert.ok(changes > 0);
});

test('sand lies on sandstone as far as there is sand beside it', async () => {
  const [stone, sand, edge] = [object(FLOOR, face('slab.1')), object(FLOOR, face('desert.1')), object(FLOOR_MASK, face('sand_dm1.101'))];
  const { on } = await turf({ '0,0': tile(stone, edge), '0,-1': tile(sand), '5,5': tile(stone, edge), '5,4': tile(stone) });
  assert.equal(on(0, 0).filter((each) => each['rank'] === FLOOR_MASK).length, 1);
  assert.equal(on(5, 5).filter((each) => each['rank'] === FLOOR_MASK).length, 0, 'no sand is near');
});

test('the old edges of sand go round a path of gravel, in its own picture', async () => {
  const [lawn, edge] = [object(FLOOR, face('lawn.1')), object(FLOOR_MASK, face('sand_dm1.101'))];
  const [path, desert] = [tile(object(FLOOR, face('path.1'))), tile(object(FLOOR, face('desert.1')))];
  // The three places are so far apart that the same picture shows at each of them.
  const { on } = await turf({ '0,0': tile(lawn, edge), '0,-1': path, '8,0': tile(lawn, edge), '8,-1': path, '-8,0': tile(lawn, edge), '-8,-1': desert });
  const [near, far, sandy] = [0, 8, -8].map((x) => on(x, 0).filter((each) => each['rank'] === FLOOR_MASK).map((each) => each['picture']));
  assert.equal(near!.length, 1);
  assert.deepEqual(far, near);
  assert.equal(sandy!.length, 1);
  assert.notDeepEqual(sandy, near);
});

test('a path of one tile keeps its middle between edges of both sides', async () => {
  // As the maps have it: gravel lies over the grass on the left, and grass over the gravel on the right.
  const [lawn, path] = [object(FLOOR, face('lawn.1')), object(FLOOR, face('path.1'))];
  const [sand, grass] = [object(FLOOR_MASK, face('sand_dm9.101')), object(FLOOR_MASK, face('grassd_m8.101'))];
  const rows = [-2, -1, 0, 1, 2];
  const lane = (at: number, mixed: boolean) => Object.fromEntries(rows.flatMap((y) => [
    [`${at - 1},${y}`, mixed ? tile(lawn, sand) : tile(lawn)], [`${at},${y}`, tile(path, grass)], [`${at + 1},${y}`, tile(lawn)], [`${at - 2},${y}`, tile(lawn)],
  ]));
  const { on } = await turf({ ...lane(0, true), ...lane(8, false) });
  // Eight tiles farther an edge has the same picture, if it covers the same corners.
  const edge = (x: number) => on(x, 0).find((each) => each['rank'] === FLOOR_MASK)!['picture'];
  assert.notEqual(edge(0), edge(8), 'only one side is covered, not all of the path');
  assert.equal(on(-1, 0).filter((each) => each['rank'] === FLOOR_MASK).length, 1, 'and gravel reaches out on the other');
});

test('an edge takes its soil from farther away if that is not beside it, also when that comes later', async () => {
  const [lawn, sand] = [object(FLOOR, face('lawn.1')), object(FLOOR_MASK, face('sand_dm9.101'))];
  const edge = (on: readonly any[]) => on.find((each) => each['rank'] === FLOOR_MASK)?.['picture'];
  const alone = { '0,-1': tile(lawn, sand), '0,0': tile(lawn, sand), '0,1': tile(lawn, sand) };
  const { on, draw } = await turf(alone);
  const guess = edge(on(0, 0));
  assert.equal(typeof guess, 'number');
  draw({ '3,0': tile(object(FLOOR, face('path.1'))) });
  const gravel = edge(on(0, 0));
  assert.notEqual(gravel, guess);
  draw({ '3,0': tile(lawn) });
  assert.equal(edge(on(0, 0)), guess);
});

/** The edges that are asked for when all of a map is drawn again: of which soil, and at which corners of their tiles. */
async function edgesOf(tiles: Record<string, Tile>) {
  const { soils, draw } = await turf(tiles);
  const asked = new Map<string, { soil: string; way: number }>();
  const edge = soils.edge.bind(soils);
  soils.edge = (floor, way, x, y) => {
    asked.set(`${x},${y}`, { soil: floor.soil, way });
    return edge(floor, way, x, y);
  };
  draw(tiles);
  return asked;
}

test('an edge never takes the soil of its own tile from farther away', async () => {
  const [slab, sand] = [object(FLOOR, face('slab.1')), object(FLOOR_MASK, face('sand_dm9.101'))];
  const strip = (beyond: string) => ({ '0,0': tile(slab, sand), '0,1': tile(slab, sand), '0,2': tile(slab), '2,0': tile(slab), '3,0': tile(object(FLOOR, face(beyond))) });
  assert.equal((await edgesOf(strip('path.1'))).get('0,0')?.soil, 'gravel');
  assert.equal((await edgesOf(strip('slab.1'))).get('0,0')?.soil, 'sand');
});

test('two tiles never both take a corner, whatever other edges are there', async () => {
  const lawn = object(FLOOR, face('lawn.1'));
  const paths = ['path.1', 'slab.1', 'desert.1'].map((name) => object(FLOOR, face(name)));
  const mask = (name: string) => object(FLOOR_MASK, face(name));
  const [overLawn, overPath] = [['sand_dm1.101', 'sand_dm9.101', 'sand_dm13.101', 'grass_thick_m1.101'], ['grassd_m1.101', 'grassd_m8.101', 'grassd_m12.101']];
  let seed = 7;
  const chance = (of: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % of;
  };
  const tiles: Record<string, Tile> = {};
  for (let y = -7; y < 7; y += 1) for (let x = -7; x < 7; x += 1) {
    const isLawn = chance(2) === 0;
    const names = isLawn ? overLawn : overPath;
    tiles[`${x},${y}`] = tile(isLawn ? lawn : paths[chance(3)]!, ...(chance(5) > 0 ? [mask(names[chance(names.length)]!)] : []));
  }
  const asked = await edgesOf(tiles);
  let [met, both] = [0, 0];
  for (let y = -6; y < 7; y += 1) for (let x = -6; x < 7; x += 1) {
    // The tiles around the rear corner of this one, each with the number that the corner has on it.
    const there = ([[-1, -1, 3], [0, -1, 2], [-1, 0, 1], [0, 0, 0]] as const).map(([dx, dy, corner]) => [tiles[`${x + dx},${y + dy}`]!, asked.get(`${x + dx},${y + dy}`), corner] as const);
    const edged = (isLawn: boolean) => there.filter(([each, edge]) => (each.objects.get(FLOOR) === lawn) === isLawn && edge && (edge.soil === 'grass') !== isLawn);
    const isTaken = (isLawn: boolean) => edged(isLawn).some(([, edge, corner]) => (edge!.way >> corner) % 2 === 1);
    if (edged(true).length === 0 || edged(false).length === 0) continue;
    met += 1;
    if (isTaken(true) && isTaken(false)) both += 1;
  }
  assert.ok(met > 30, `${met}`);
  assert.equal(both, 0);
});

test('an edge that got no corner leaves no patch in the middle of its tile', async () => {
  const [lawn, path] = [object(FLOOR, face('lawn.1')), object(FLOOR, face('path.1'))];
  // Its old picture is full in the middle, but those around it have more at every corner.
  const tiles: Record<string, Tile> = { '0,0': tile(path, object(FLOOR_MASK, face('grass_leafm5.101'))) };
  for (const at of ['-1,-1', '0,-1', '1,-1', '-1,0', '1,0', '-1,1', '0,1', '1,1']) tiles[at] = tile(lawn, object(FLOOR_MASK, face('sand_dm17.101')));
  assert.equal((await edgesOf(tiles)).get('0,0'), undefined);
});

test('an edge over its own soil hides nothing', async () => {
  const edge = object(FLOOR_MASK, face('grassd_m3.101'));
  const { on } = await turf({ '0,0': tile(object(FLOOR, face('meadow.1')), edge), '1,0': tile(object(FLOOR, face('dry.1'))) });
  assert.equal(on(0, 0).filter((each) => each['anchor'] === 'ground').length, 0);
});

test('an edge goes round the ground beside it, and is not drawn by the scene', async () => {
  const edge = object(FLOOR_MASK, face('grassd_m1.101'));
  const beside = tile(object(FLOOR, face('street.1')), edge);
  const { on, it, draw } = await turf({ '0,0': tile(object(FLOOR, face('lawn.1'))), '1,0': beside, '5,5': beside });
  assert.equal(it.takes(beside, edge), true);
  assert.equal(it.takes(beside, { ...edge, rotate: 90 }), false);
  assert.equal(it.takes(tile(edge), edge), false, 'there is no floor for it');
  const first = on(1, 0)[0]!;
  assert.deepEqual([first['anchor'], first['rank'], typeof first['picture']], ['ground', FLOOR_MASK, 'number']);
  draw({ '1,-1': tile(object(FLOOR, face('lawn.1'))) });
  assert.equal(on(1, 0).length, 1);
  assert.notEqual(on(1, 0)[0]!['picture'], first['picture'], 'there is more of it around');
});

test('from a hill, what is on lower ground behind it is drawn too', async () => {
  const street = tile(object(FLOOR, face('street.1')), object(FLOOR_MASK, face('grassd_m1.101')));
  const lawn = tile(object(FLOOR, face('lawn.1')));
  const seen = async (up: number) => {
    const { on } = await turf({ '-10,-10': street, '-10,-11': lawn, '4,4': street, '4,3': lawn }, true, up);
    return [on(-10, -10).length, on(4, 4).length];
  };
  assert.deepEqual(await seen(0), [0, 1]);
  assert.deepEqual(await seen(120), [1, 0]);
});

test('a tile that is no longer on the screen after its floor has gone keeps nothing', async () => {
  const lawn = tile(object(FLOOR, face('lawn.1'), { height: 120 }));
  const { on, draw } = await turf({ '5,5': tile(object(FLOOR, face('street.1'), { height: 120 }), object(FLOOR_MASK, face('grassd_m1.101'))), '5,4': lawn }, true, 120);
  assert.equal(on(5, 5).length, 1);
  draw({ '5,5': tile() });
  assert.deepEqual(on(5, 5), []);
});

test('the ground below an old floor goes once its picture fills the tile', async () => {
  const [lawn, rail] = [tile(object(FLOOR, face('lawn.1'))), tile(object(FLOOR, face('rail.1')))];
  const { on, it, filled } = await turf({ '0,0': lawn, '1,0': rail });
  assert.equal(on(1, 0).length, 1);
  filled.add('rail.1');
  it.mark(0, [tileKey(1, 0)]);
  it.frame();
  assert.deepEqual(on(1, 0), []);
});

test('floors that keep their pictures fill their tiles, and those with more to see have ground below them', async () => {
  const { on, it } = await turf({ '0,0': tile(object(FLOOR, face('lawn.1'))), '1,0': tile(object(FLOOR, face('rail.1'))), '0,1': tile(object(FLOOR, face('water.1'))) });
  assert.equal(typeof it.picture(object(FLOOR, face('water.1')), 0, tileKey(0, 0)), 'number');
  assert.equal(it.picture(object(FLOOR, face('rail.1')), 0, tileKey(0, 0)), undefined);
  assert.deepEqual(on(0, 1), []);
  assert.deepEqual(on(1, 0).map((each) => [each['picture'], each['subLayer']]), [[it.picture(object(FLOOR, face('lawn.1')), 0, tileKey(0, 0)), -1]]);
});

test('stones on dull grass keep their colours, also below something that lies there', async () => {
  const { on } = await turf({ '0,0': tile(object(FLOOR, face('stony_dull.1'))), '3,0': tile(object(FLOOR, face('stony_dull.1')), object(FLOOR_MASK, face('reed.1'))) });
  const [open, below] = [on(0, 0), on(3, 0)].map((all) => all.map((each) => each['picture']));
  assert.equal(open!.length, 1);
  assert.deepEqual(below, open);
  const fresh = await turf({ '0,0': tile(object(FLOOR, face('stony.1')), object(FLOOR_MASK, face('reed.1'))) });
  assert.deepEqual(fresh.on(0, 0), []);
});

test('what grows far from the screen is not there, and comes when somebody walks to it', async () => {
  const { on, draw } = await turf({ '0,0': tile(object(FLOOR, face('meadow.1')), object(LayerKind.LIVING, 98)), '40,40': tile(object(FLOOR, face('meadow.1')), object(LayerKind.LIVING, 98)) });
  assert.deepEqual([on(0, 0).length > 0, on(40, 40).length > 0], [true, false]);
  draw({}, [40, 40]);
  assert.deepEqual([on(0, 0).length > 0, on(40, 40).length > 0], [false, true]);
});

test('plants on a slope stand on it', async () => {
  const field = (height: number) => {
    const all: Record<string, Tile> = {};
    for (let x = 0; x < 9; x += 1) for (let y = 0; y < 9; y += 1) all[`${x},${y}`] = tile(object(FLOOR, face('some.1'), { height: x * height }));
    return all;
  };
  const offsets = async (height: number) => [...(await turf(field(height))).world.objects.values()].map((each) => each['offset'][1]);
  const [level, slope] = [await offsets(0), await offsets(8)];
  assert.equal(level.length, slope.length);
  assert.notDeepEqual(level, slope);
});

test('all ground of the loaded maps is told to be near, also what is out of sight', async (t) => {
  const near = t.mock.method(Soils.prototype, 'near');
  const { draw } = await turf({ '0,0': tile(object(FLOOR, face('crop.1'))), '90,90': tile(object(FLOOR, face('street.1'))) });
  const soils = () => new Set(near.mock.calls.map(({ arguments: [soil] }) => soil));
  assert.equal(soils().size, 2);
  near.mock.resetCalls();
  draw({ '1,0': tile(object(FLOOR, face('crop.1'))) });
  assert.equal(near.mock.callCount(), 1, 'each tile is looked at once');
});
