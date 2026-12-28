import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GroundPictureInput, World } from '@seraphinastudios/tilewright-render';
import { FakeWorld } from './fake-world.ts';
import { mason, MATERIALS } from './kinds-table.ts';
import type { AnimationEntry } from '../src/assets/animations.ts';
import type { Pixels } from '../src/assets/art.ts';
import { aboveOf, groundOf } from '../src/assets/lying.ts';
import { Sheets } from '../src/assets/sheets.ts';
import { Cover } from '../src/world/cover.ts';
import { tileKey, type MapObject, type MapState } from '../src/world/map.ts';
import { hashOf, isOnTable, Objects, OBJECTS, objects, pick, whereOf } from '../src/world/objects.ts';
import { Scene } from '../src/world/scene.ts';

const FILE = (id: number) => `${String(id).repeat(16)}.png`;
/** A picture of 40 by 60 pixels, 20 by 30 in the smaller size, whose foot is in the middle near its lower edge. */
const at = (x: number) => [[x, 0, 40, 60, 20, 56], [x / 2, 0, 20, 30, 10, 28]];
const kind = (x: number, more: object = {}) => ({ sheet: 0, lies: false, variants: [at(x)], ...more });
const LIST = {
  schema: OBJECTS, sheets: [[FILE(1), FILE(2)], [FILE(3), FILE(4)]],
  kinds: {
    chair: kind(0), table: kind(40), candle: kind(80), 'candle-low': kind(120), planks: kind(160, { lies: true }), hole: { sheet: 0, lies: true, variants: [[[440, 20, 40, 24, 20, 12], [220, 10, 20, 12, 10, 6]]] }, fern: { sheet: 0, lies: false, variants: [at(200), at(240), at(280)] },
    'torch-1': kind(320), 'torch-2': { sheet: 0, lies: false, variants: [[[360, 0, 40, 60, 24, 56], [180, 0, 20, 30, 12, 28]]] }, door: kind(400), bow: kind(0, { sheet: 1 }),
  },
  pictures: {
    'chair.101': { kind: 'chair' }, 'table.101': { kind: 'table', lowers: 8 }, 'candle.101': { kind: 'candle', raised: 'candle-low' }, 'bridge.101': { kind: 'planks' }, 'hole.101': { kind: 'hole' }, 'fern.101': { kind: 'fern' },
    'torch_wall.111': { kind: 'torch-1' }, 'torch_wall.112': { kind: 'torch-2' }, 'door_wood1.111': { kind: 'door' }, 'bow.101': { kind: 'bow' },
  },
  nothing: ['bow.102'],
};
const NAMES = ['', 'floor.101', 'hole.101', 'chair.101', 'table.101', 'candle.101', 'bridge.101', 'fern.101', 'torch_wall.111', 'torch_wall.112', 'torch_wall.113', 'door_wood1.111', 'bow.101', 'bow.102', 'apple.101', 'picture1.151', 'wall_stone4.d.111'];
const face = (name: string): number => {
  assert.ok(NAMES.includes(name), name);
  return NAMES.indexOf(name);
};
const [FLOOR, ITEM, WALL, LIVING, EFFECT] = [0, 2, 4, 5, 6];
/** Until all sheets that were asked for are there. */
const settle = async (sheets: Sheets) => { do await new Promise((done) => { setTimeout(done); }); while (sheets.pending > 0); };

type Put = readonly [layer: number, name: string, more?: Partial<MapObject>];
/** A scene of 5 by 5 tiles with the things given, and the player at its middle. */
function start({ missing = (_: string): boolean => false, animations = [] as AnimationEntry[], fine = false } = {}) {
  const [world, uploads] = [new FakeWorld(), new Map<number, Pixels>()];
  const art = {
    get: (number: number) => ({ texture: { id: number }, frame: { x: 0, y: 0, width: 48, height: number === 1 ? 23 : 60 } }),
    loading: () => false, outline: () => undefined, pieces: () => undefined, name: (number: number) => NAMES[number]!,
  };
  let near = fine;
  const pictures = new Map<number, GroundPictureInput>();
  const walls = mason(Object.create(MATERIALS, { fine: { get: () => near } }));
  const scene = new Scene(world as unknown as World, art as never, animations, new Cover(undefined), walls);
  const asked: string[] = [];
  const sheets = new Sheets(new Objects(LIST), {
    load: async (file) => {
      asked.push(file);
      if (missing(file)) throw new Error('gone');
      return { width: 480, height: 60, rgba: new Uint8ClampedArray(480 * 60 * 4).fill(255) };
    },
    upload: (id, pixels) => {
      uploads.set(id, pixels);
      return { id } as never;
    },
    set: (number, picture) => { pictures.set(number, picture); },
  }, () => {});
  scene.sheets = sheets;
  /** The same thing stays the same object, as in the game. */
  const made = new Map<Put, MapObject>();
  const objectOf = (put: Put): MapObject => {
    const [layer, name, rest] = put;
    if (!made.has(put)) made.set(put, { layer, face: name === 'flame' ? 0 : face(name), flags: 0, ...rest });
    return made.get(put)!;
  };
  const show = (things: Record<string, readonly Put[]>, more: Partial<MapState> = {}, heights: Record<string, number> = {}, reset = true, gone: Record<string, unknown> = {}) => {
    const tiles = new Map<number, any>();
    for (let x = 0; x < 5; x += 1) for (let y = 0; y < 5; y += 1) {
      if (`${x},${y}` in gone) continue;
      const all: readonly Put[] = [[FLOOR, 'floor.101', { height: heights[`${x},${y}`] ?? 0 }], ...things[`${x},${y}`] ?? []];
      tiles.set(tileKey(x, y), {
        height: 0, fog: false, light: [0, 0, 0, 0, 0, 0, 0], local: [0], occluder: { bits: 0, sides: 0, down: 0 },
        objects: new Map(all.map((put) => [put[0], objectOf(put)])),
      });
    }
    const state = {
      generation: 1, info: { name: '', music: '', weather: '', region: '', regionId: '', path: '' }, width: 5, height: 5, player: { x: 2, y: 2, level: 0, subLayer: 0 }, position: [2, 2],
      levels: new Map([[0, tiles]]), ...more,
    } as MapState;
    scene.apply({ state, reset, changed: new Map([[0, new Set([...tiles.keys(), ...Object.keys(gone).map((each) => tileKey(...each.split(',').map(Number) as [number, number]))])]]), hits: [] }, new Set(), 0);
    world.submit();
  };
  /** Shows things once their pictures are there. */
  const settled = async (...given: Parameters<typeof show>) => {
    show(...given);
    await settle(sheets);
    scene.refresh(0);
    scene.frame(0);
    world.submit();
  };
  /** What is drawn of an old picture or of a new one, by where that begins in its sheet. */
  const old = (name: string): any[] => [...world.objects.values()].filter((each) => each['texture']?.id === face(name));
  const drawn = (x: number, texture = fine ? 750_000 : 750_001): any[] => [...world.objects.values()]
    .filter((each) => { const { texture: its, frame } = each['faces']?.[0] ?? each['animation']?.frames[0] ?? each; return its?.id === texture && frame?.x === x; });
  return { pictures, zoom: (to: boolean) => { near = to; }, world, scene, sheets, show, settled, old, drawn, asked, uploads };
}

test('a list of things is checked as a whole', () => {
  const list = new Objects(LIST, 'x/');
  assert.deepEqual([list.get('table.101')?.kind.name, list.get('table.101')?.lowers, list.get('apple.101'), list.isNothing('bow.102'), list.sheets[0]![0]], ['table', 8, undefined, true, `x/${FILE(1)}`]);
  for (const wrong of [
    undefined, { ...LIST, schema: 'other' }, { ...LIST, sheets: undefined }, { ...LIST, sheets: [['../up.png', FILE(2)]] }, { ...LIST, kinds: { chair: kind(0, { sheet: 7 }) } }, { ...LIST, kinds: { chair: kind(0, { variants: [] }) } },
    { ...LIST, kinds: { chair: kind(0, { variants: [[at(0)[0]]] }) } }, { ...LIST, pictures: { 'chair.101': { kind: 'stool' } } }, { ...LIST, pictures: { 'table.101': { kind: 'table', lowers: -8 } } }, { ...LIST, pictures: { 'table.101': { kind: 'table', lowers: 2.5 } } }, { ...LIST, nothing: undefined },
  ]) assert.throws(() => new Objects(wrong), /the list/);
});

test('without a list that can be read, the game starts with the old pictures', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const answers = [new Response('{}', { headers: { 'content-type': 'application/json' } }), new Response('<html>', { headers: { 'content-type': 'text/html' } }), new Response('', { status: 404 }), new Response(JSON.stringify(LIST), { headers: { 'content-type': 'application/json' } })];
  t.mock.method(globalThis, 'fetch', async () => answers.shift()!);
  assert.deepEqual([await objects(), await objects(), await objects()], [undefined, undefined, undefined]);
  assert.ok(await objects() instanceof Objects);
});

test('a place always has the same look, that of the world format of Tilewright', () => {
  const places: [number, number, number, string, number][] = [
    [0, 0, 0, 'ea754efa14d2e45f', 1], [0, 1, 0, '9b8af5ddc9f45b15', 1], [0, 0, 1, 'f0b7acdf31b1484f', 1], [0, -1, -1, '52c4423977fa6175', 2],
    [0, 24, 0, '92150ccf7c6f8f7d', 0], [0, 1000, 2000, 'f7abee67f4fd10e2', 2], [1, 48, 1656, 'd44165107c591eb4', 0], [-1, 48, 1656, 'c562e5394dcc901a', 0],
  ];
  for (const [level, x, y, hash, look] of places) assert.deepEqual([hashOf(7, [level, x, y]).toString(16), pick(7, [34, 33, 33], [level, x, y])], [hash, look], `${level} ${x} ${y}`);
});

test('a tile has its place in the world, and that in its map if this has none', () => {
  const state = { player: { x: 100, y: 200, level: 3, subLayer: 0 }, position: [5, 6] as const, ground: 2 };
  const of = (path: string) => whereOf({ ...state, info: { path } } as never, 3, 101, 199);
  assert.deepEqual([of('/strakewood_island/world_2_69'), of('/x/world_-1_2'), of('/x/world_2_69_1'), of('/houses/world_map'), of('/inn')], [[1, 54, 1661], [1, -18, 53], [1, 54, 1661], [1, 6, 5], [1, 6, 5]]);
});

test('a new picture stands with its foot on the middle of its tile, in the size of the zoom', async () => {
  for (const fine of [false, true]) {
    const { settled, drawn, old, scene } = start({ fine });
    await settled({ '2,1': [[ITEM, 'chair.101']] });
    const [chair] = drawn(0);
    assert.deepEqual([chair.pivot, chair.scale ?? [1, 1], chair.anchor], fine ? [[20, 80], [0.5, 0.5], 'standing'] : [[10, 40], [1, 1], 'standing']);
    assert.equal(old('chair.101').length, 0);
    assert.equal(scene.find(chair.id)?.object.face, face('chair.101'), 'a click finds it');
    assert.equal(scene.outline(chair.id)?.sprite.frame.width, 24);
  }
});

test('a thing waits for its sheet, and keeps the old picture if that is not there', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { settled, show, drawn, old, sheets } = start({ missing: (file) => file === FILE(3) });
  const things = { '1,1': [[ITEM, 'chair.101']], '3,1': [[ITEM, 'bow.101']], '3,2': [[ITEM, 'bow.102']] } as const;
  show(things);
  assert.deepEqual([old('chair.101').length, drawn(0).length, sheets.pending], [0, 0, 2]);
  await settled(things);
  assert.deepEqual([old('chair.101').length, drawn(0).length, sheets.pending], [0, 1, 0]);
  assert.deepEqual([old('bow.101').length, old('bow.102').length], [1, 1], 'the old bow is whole');
});

test('something keeps its old picture on the ground too if only that for a table is missing', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const list = new Objects({ ...LIST, pictures: { 'candle.101': { kind: 'candle', raised: 'bow' } } });
  const sheets = new Sheets(list, { load: async (file) => { if (file === FILE(3)) throw new Error('gone'); return { width: 480, height: 60, rgba: new Uint8ClampedArray(480 * 60 * 4) }; }, upload: (id) => ({ id }) as never, set: () => {} }, () => {});
  assert.ok(sheets.instead('candle.101'));
  sheets.rest();
  await settle(sheets);
  assert.equal(sheets.instead('candle.101'), undefined);
});

test('what the new bow of a ship shows already has no picture of its own', async () => {
  const { settled, drawn, old } = start();
  await settled({ '3,1': [[ITEM, 'bow.101']], '3,2': [[ITEM, 'bow.102']] });
  assert.deepEqual([drawn(0, 750_003).length, old('bow.101').length, old('bow.102').length], [1, 0, 0]);
});

test('plants of a kind look different from place to place, and the same for everybody', async () => {
  const things = Object.fromEntries([0, 1, 2, 3, 4].flatMap((x) => [0, 1, 3].map((y) => [`${x},${y}`, [[ITEM, 'fern.101']] as Put[]])));
  const looks = async (position: [number, number]) => {
    const { settled, drawn } = start();
    await settled(things, { position });
    return [100, 120, 140].map((x) => drawn(x).map((each) => each.tile.join()).sort());
  };
  const here = await looks([2, 2]);
  assert.ok(here.every((each) => each.length > 0), JSON.stringify(here));
  assert.deepEqual(await looks([2, 2]), here);
  assert.notDeepEqual(await looks([3, 2]), here);
});

test('what stands on a new table comes down with its top, and what hangs on the wall does not', async () => {
  const { settled, old, drawn } = start();
  const table = [ITEM, 'table.101'] as const;
  await settled({
    '1,1': [table, [ITEM + 7, 'apple.101', { height: 25 }], [EFFECT, 'picture1.151', { height: 30 }]], '3,1': [table, [ITEM + 7, 'candle.101', { height: 25 }]], '1,3': [table, [ITEM + 7, 'apple.101', { height: 5 }]], '3,3': [[ITEM, 'candle.101'], [ITEM + 7, 'apple.101', { height: 25 }]],
  });
  const heights = Object.fromEntries(old('apple.101').map((each) => [each.tile.join(), each.z ?? 0]));
  assert.deepEqual(heights, { '1,1': 17, '1,3': 0, '3,3': 25 });
  assert.deepEqual(old('picture1.151').map((each) => each.z), [30], 'the painting over the table in world_2_69');
  assert.deepEqual([drawn(60).map((each) => [each.tile.join(), each.z]), drawn(40).map((each) => each.tile.join())], [[['3,1', 17]], ['3,3']], 'a candle on a table is a short one');
  assert.deepEqual(['picture1.151', 'wall_shelf.101', 'torch_wall.111', 'flag_red.101', 'lantern2_magic.101', 'lantern1.101', 'candle.101', 'torch_lit1.101'].map(isOnTable), [false, false, false, false, false, true, true, true]);
});

/** A sheet with one picture of 60 by 50 pixels whose foot is at 30, 30: planks all over it, and so more than a tile. */
const PLANKS = { width: 60, height: 50, rgba: new Uint8ClampedArray(60 * 50 * 4).map((_, at) => [Math.floor(at / 4) % 60, Math.floor(at / 240), 7, 255][at % 4]!) };

test('what lies is cut into its tile, for even and for odd tiles, and what reaches over it', () => {
  const cutting = [0, 0, 60, 50, 30, 30] as const;
  const [even, odd, above] = [groundOf(PLANKS, cutting, 1, false), groundOf(PLANKS, cutting, 1, true), aboveOf(PLANKS, cutting, 1)!];
  const pixel = ({ width, rgba }: Pixels, x: number, y: number) => [...rgba.slice((y * width + x) * 4, (y * width + x) * 4 + 2)];
  assert.deepEqual([even.width, even.height], [48, 24]);
  // The middles: at the sides of the picture for tiles that begin at its corner, at its top and bottom for the others.
  assert.deepEqual([pixel(even, 0, 12), pixel(even, 47, 11), pixel(odd, 24, 0), pixel(odd, 23, 23)], [[30, 30], [29, 29], [30, 30], [29, 29]]);
  assert.deepEqual([pixel(even, 0, 0), pixel(odd, 22, 12)], [[30, 18], [28, 19]], 'the corners of the tile');
  // A pixel of the tile beside it has what is at the edge, not what is at the other end of the tile. All others are empty.
  assert.deepEqual([pixel(even, 1, 0), pixel(even, 2, 0), pixel(even, 24, 4)], [[31, 19], [32, 19], [0, 0]]);
  for (const [picture, isOdd] of [[even, false], [odd, true]] as const) {
    const own = (x: number, y: number) => { const [right, down] = isOdd ? [x % 48 - 23.5, (y + 12) % 24 - 11.5] : [(x + 24) % 48 - 23.5, y % 24 - 11.5]; return Math.abs(right) / 24 + Math.abs(down) / 12 < 1; };
    for (let y = 0; y < 24; y += 1) for (let x = 0; x < 48; x += 1) {
      const [is, near] = [picture.rgba[(y * 48 + x) * 4 + 3] === 255, own(x, y) || own(x + 47, y) || own(x + 1, y) || own(x, y + 23) || own(x, y + 1)];
      assert.equal(is, near, `${isOdd} ${x} ${y}`);
    }
  }
  const opaque = (x: number, y: number) => above.rgba[(y * 60 + x) * 4 + 3] === 255;
  assert.deepEqual([opaque(30, 30), opaque(40, 33), opaque(30, 5), opaque(5, 27), opaque(30, 42), opaque(30, 47)], [false, false, true, true, false, true], 'without the front of the planks');
  // No pixel is lost between the two.
  for (let y = 18; y < 29; y += 1) for (let x = 6; x < 54; x += 1) if (Math.abs(x + 0.5 - 30) / 24 + Math.abs(y + 0.5 - 30) / 12 > 1) assert.ok(opaque(x, y), `${x} ${y}`);
  const small = { ...PLANKS, rgba: PLANKS.rgba.slice() };
  for (let at = 0; at < 3000; at += 1) if (Math.abs((at % 60) + 0.5 - 30) / 24 + Math.abs(Math.floor(at / 60) + 0.5 - 30) / 12 > 1) small.rgba[at * 4 + 3] = 0;
  assert.equal(aboveOf(small, cutting, 1), undefined, 'a hole has nothing beyond its tile');
});

test('planks are ground of their own tile, and only their rail stands', async () => {
  for (const fine of [false, true]) {
    const { settled, show, world, scene, pictures } = start({ fine });
    await settled({ '2,3': [[ITEM, 'bridge.101']] }, {}, { '1,3': 30, '2,3': 12 });
    const parts = [...world.objects.values()].filter((each) => each['tile'].join() === '2,3' && scene.find(each['id'])?.object.face === face('bridge.101')) as any[];
    const [ground, rail] = [parts.find(({ anchor }) => anchor === 'ground'), parts.find(({ anchor }) => anchor === 'standing')];
    assert.equal(parts.length, 2);
    assert.deepEqual([ground.rank, pictures.get(ground.picture)?.tile, ground.frame, ground.texture], [1, fine ? [96, 48] : [48, 24], undefined, undefined]);
    assert.deepEqual([rail.rank, rail.z, rail.scale, rail.pivot], [ITEM, 0, fine ? [0.5, 0.5] : [1, 1], fine ? [20, 80] : [10, 40]]);
    show({}, {}, { '1,3': 30, '2,3': 12 }, false);
    assert.ok(![...world.objects.keys()].some((id) => id === ground.id || id === rail.id), 'both go together');
  }
});

test('a hole goes at once with the floor that it lies in, and is there at once with its rail', async () => {
  const { settled, show, scene, world } = start();
  const hole = [ITEM, 'hole.101'] as const;
  const [bare, holes] = [{ '4,4': 'gone' }, () => [...world.objects.values()].filter(({ id }) => scene.find(id as number)?.object.face === face('hole.101'))];
  await settled({ '4,4': [hole] });
  assert.deepEqual(holes().map((each) => [each['anchor'], each['alpha']]), [['ground', undefined]]);
  const [{ id }] = holes() as any;
  show({}, {}, {}, false, bare);
  assert.ok(!world.objects.has(id), 'ground without a floor');
  const planks = [ITEM, 'bridge.101'] as const;
  show({ '1,1': [planks] }, {}, {}, false);
  const parts = [...world.objects.values()].filter((each) => scene.find(each['id'] as number)?.object.face === face('bridge.101'));
  assert.deepEqual(parts.map(({ alpha }) => alpha), [undefined, undefined]);
});

test('a tile takes the picture for its place', async () => {
  const { settled, world, pictures } = start();
  await settled(Object.fromEntries(['1,1', '2,0', '1,2', '2,1'].map((at) => [at, [[ITEM, 'hole.101']]])));
  const at = (x: number, y: number) => ([...world.objects.values()] as any[]).find(({ rank, tile }) => rank === 1 && tile[0] === x && tile[1] === y).picture;
  assert.deepEqual([at(2, 0), at(2, 1), at(1, 2)], [at(1, 1), at(1, 1) + 1, at(1, 1) + 1]);
  assert.notDeepEqual(pictures.get(at(1, 1))!.frame, pictures.get(at(1, 2))!.frame);
});

test('planks that come down to their floor are not there twice', async () => {
  const { settled, show, scene, world } = start();
  const parts = () => [...world.objects.values()].filter((each) => scene.find(each['id'] as number)?.object.face === face('bridge.101'));
  await settled({ '1,1': [[ITEM, 'bridge.101', { height: 20 }]] });
  const whole = parts();
  assert.deepEqual(whole.map((each) => each['anchor']), ['standing']);
  show({ '1,1': [[ITEM, 'bridge.101']] }, {}, {}, false);
  assert.equal(parts().length, 2);
  assert.ok(!world.objects.has(whole[0]!['id'] as number));
});

test('what cannot be clicked cannot be clicked in either part', async () => {
  const { settled, world, scene } = start();
  await settled({ '1,1': [[EFFECT, 'bridge.101']] });
  const parts = [...world.objects.values()].filter((each) => scene.find(each['id'] as number)?.object.face === face('bridge.101'));
  assert.deepEqual(parts.map(({ pickable }) => pickable), [false, false]);
});

test('planks above their floor or beside their place stand', async () => {
  const { settled, drawn } = start();
  await settled({ '2,3': [[ITEM, 'bridge.101', { height: 20 }]], '1,1': [[ITEM, 'bridge.101', { align: 5 }]] });
  assert.deepEqual(drawn(80).map((each) => [each.tile.join(), each.anchor, each.z]).sort(), [['1,1', 'standing', 0], ['2,3', 'standing', 20]]);
});

test('things take the other size when the view comes nearer', async () => {
  const { settled, drawn, zoom, scene, world } = start();
  await settled({ '1,1': [[ITEM, 'chair.101']] });
  zoom(true);
  scene.refresh(1);
  world.submit();
  assert.deepEqual([drawn(0).length, drawn(0, 750_000).length], [0, 1]);
});

test('what is on a table follows when a new table comes or goes, and one table on another does not', async () => {
  const { settled, old, show, drawn } = start();
  const apple = [ITEM + 7, 'apple.101', { height: 25 }] as const;
  await settled({ '1,1': [apple], '3,1': [[ITEM, 'table.101'], [ITEM + 7, 'table.101', { height: 25 }]] });
  assert.deepEqual([old('apple.101')[0]!.z, Math.max(...drawn(20).map((each) => each.z))], [25, 25]);
  show({ '1,1': [[ITEM, 'table.101'], apple] }, {}, {}, false);
  assert.equal(old('apple.101')[0]!.z, 17);
  show({ '1,1': [apple] }, {}, {}, false);
  assert.equal(old('apple.101')[0]!.z, 25);
});

test('what is sunk is cut off at its floor in both sizes', async () => {
  for (const fine of [false, true]) {
    const { settled, drawn } = start({ fine });
    await settled({ '1,1': [[ITEM, 'chair.101', { height: -20 }]] });
    const [{ z, frame, pivot }] = drawn(0) as any;
    assert.deepEqual([z, frame.height, pivot[1]], fine ? [0, 40, 40] : [0, 20, 20]);
  }
});

test('a torch burns with new pictures if there is one for each of the old', async () => {
  const burn = (...frames: string[]): AnimationEntry => ({ name: 'burn', facings: 1, faces: frames.map(face) });
  const flame = (which: number): Put => [EFFECT, 'flame', { face: which, animated: { speed: 2, direction: 0, flags: 0, state: 0 } }];
  const { settled, drawn, world } = start({ animations: [burn(), burn('torch_wall.111', 'torch_wall.112'), burn('torch_wall.111', 'torch_wall.113')] });
  await settled({ '1,1': [flame(1)], '3,1': [flame(2)] });
  const [torch] = drawn(160);
  assert.deepEqual([torch.tile, torch.animation.frames.map((each: any) => [each.texture.id, each.frame.x, each.pivot[0]])], [[1, 1], [[750_001, 160, 10], [750_001, 180, 12]]]);
  const other: any = [...world.objects.values()].find((each) => each['tile'][0] === 3 && each['animation']);
  assert.deepEqual(other.animation.frames.map((each: any) => each.texture.id), [face('torch_wall.111'), face('torch_wall.113')]);
});

test('people never get a picture of a thing', async () => {
  const { settled, old, drawn } = start();
  await settled({ '1,1': [[LIVING, 'chair.101']] });
  assert.deepEqual([old('chair.101').length, drawn(0).length], [1, 0]);
});

test('a new door hangs in its wall in both sizes', async () => {
  for (const fine of [false, true]) {
    const { settled, drawn } = start({ fine });
    const wall: Put = [WALL, 'wall_stone4.d.111', { double: true }];
    await settled({ '0,1': [wall], '1,1': [[WALL, 'door_wood1.111', { door: true }]], '2,1': [wall] });
    const [{ faces }] = drawn(fine ? 400 : 200) as any;
    assert.deepEqual(faces.map(({ lightTile }: any) => lightTile), [[0, 1]]);
    const heights = faces[0].corners.map(([, , z]: number[]) => z);
    assert.equal(Math.max(...heights) - Math.min(...heights) > 25 && Math.max(...heights) < 60, true, `${fine}: ${heights}`);
  }
});
