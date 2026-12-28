import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FaceInput, OpeningInput } from '@seraphinastudios/tilewright-render';
import type { Pixels } from '../src/assets/art.ts';
import type { Materials } from '../src/assets/materials.ts';
import { block, hides, type Form } from '../src/world/blocks.ts';
import { LayerKind } from '../src/world/map.ts';
import { heightOf, Mason, pieceOf, solidOf, type Ends, type Piece } from '../src/world/walls.ts';
import { roofOf } from '../src/world/roofs.ts';
import { KINDS, mason, MATERIALS } from './kinds-table.ts';
import { NoRoom } from '../src/assets/store.ts';

const SIDES = { south: { texture: 'south' }, east: { texture: 'east' }, tiles: 8, rise: 100, bright: { south: 1.3, east: 1.75 }, soften: 0.14 } as never;
const TOP = { art: { texture: 'top' }, uv: (x: number, y: number) => [x, y] } as never;
const NONE = { south: 0, east: 0 };
const faces = (form: Form, { height = 50, base = 0, hidden = NONE, at = [0, 0] as readonly [number, number] } = {}) => block(form, height, base, hidden, SIDES, TOP, at);
const of = (all: ReturnType<typeof faces>, texture: string) => all.filter((face) => face.texture as unknown === texture);
/** The area of what lies flat, in tiles. */
const area = (all: ReturnType<typeof faces>) => of(all, 'top').reduce((sum, { corners }) => sum + Math.abs(corners.reduce((twice, [x, y], at) => {
  const [nx, ny] = corners[(at + 1) % 4]!;
  return twice + x * ny - nx * y;
}, 0)) / 2, 0);

test('a block has a top and two sides, and leaves out what others hide', () => {
  const all = faces({});
  assert.deepEqual(all.map(({ texture }) => texture as unknown), ['top', 'south', 'east']);
  assert.ok(of(all, 'top').every(({ wallTop }) => wallTop));
  assert.deepEqual(faces({}, { hidden: { south: 50, east: 50 } }).length, 1);
  const low = of(faces({}, { hidden: { south: 24, east: 0 } }), 'south')[0]!;
  assert.deepEqual(low.corners.map(([, , up]) => up), [50, 50, 24, 24]);
});

test('a block without a corner fills half of its tile, or a quarter of a circle', () => {
  for (const without of ['back', 'right', 'front', 'left'] as const) {
    assert.ok(Math.abs(area(faces({ without })) - 0.5) < 1e-9);
    const round = area(faces({ without, round: true }));
    assert.ok(round > 0.74 && round < Math.PI / 4, `${round}`);
  }
  const count = (form: Form) => [of(faces(form), 'south').length, of(faces(form), 'east').length];
  // A cut from the back to the front is seen from its edge.
  assert.deepEqual([count({ without: 'back' }), count({ without: 'left' }), count({ without: 'right' }), count({ without: 'front' })], [[1, 1], [0, 1], [1, 0], [1, 0]]);
  assert.deepEqual([count({ without: 'back', round: true }), count({ without: 'left', round: true }), count({ without: 'right', round: true }), count({ without: 'front', round: true })], [[1, 1], [2, 1], [3, 0], [4, 0]]);
  assert.deepEqual((['back', 'right', 'front', 'left'] as const).map((without) => [hides({ without }, 'south'), hides({ without }, 'east')]), [[false, false], [false, true], [true, true], [true, false]]);
});

test('every side goes from the viewer\'s left to the right, and no point is lost', () => {
  for (const without of [undefined, 'back', 'right', 'front', 'left'] as const) for (const round of [false, true]) for (const base of [0, 5, 60, 99]) for (const at of [[-9, 13], [7, 7]] as const) {
    for (const { texture, corners, uvs, shade } of faces({ ...(without && { without }), round }, { base, at })) {
      for (const value of [...corners.flat(), ...uvs.flat(), ...(shade ?? [])]) assert.ok(Number.isFinite(value));
      if (texture as unknown === 'top') continue;
      assert.ok(corners[0][0] - corners[0][1] < corners[1][0] - corners[1][1]);
      for (const value of uvs.flat()) assert.ok(value >= 0 && value <= 1, `${value}`);
      assert.ok(shade!.every((value) => value > 0 && value <= 2));
    }
  }
  // The stones go on from storey to storey: the art starts anew within this one.
  assert.deepEqual(of(faces({}, { base: 60 }), 'south').map(({ corners }) => [corners[3][2], corners[0][2]]), [[-1, 40], [40, 50]]);
});

test('every side that starts at the foot of a block covers the edge of the floor there, which else shows as dots', () => {
  const lowest = (form: Form, hidden = NONE) => faces(form, { hidden }).filter(({ wallTop }) => !wallTop).map(({ corners }) => Math.min(...corners.map(([, , up]) => up)));
  for (const without of [undefined, 'back', 'right', 'front', 'left'] as const) for (const round of [false, true]) {
    const all = lowest({ ...(without && { without }), round });
    assert.deepEqual(all, Array(all.length).fill(-1), `${without} ${round}`);
  }
  assert.deepEqual(lowest({}, { south: 24, east: 0 }), [24, -1], 'but not one that starts over another block');
});

test('blocks and walls are told apart, and both can be of a storey', () => {
  const [block, cut, wall] = [KINDS.of('fwall_stone.d.101'), KINDS.of('fwall_stone2.d.101'), KINDS.of('wall_stone4.d.111')];
  assert.deepEqual([solidOf(block)?.without, solidOf(cut)?.without, solidOf(cut)?.round, solidOf(wall), pieceOf(block)], [undefined, 'left', false, undefined, undefined]);
  assert.equal(solidOf(KINDS.of('wall_round.104'))?.round, true);
  const object = { layer: LayerKind.WALL, face: 1, flags: 0 };
  assert.deepEqual([heightOf(solidOf(block)!, object), heightOf(solidOf(block)!, { ...object, double: true })], [24, 50]);
  assert.equal(pieceOf(KINDS.of('wall_high.111'))?.battlements, true);
  assert.equal(pieceOf(KINDS.of('wall_spiked.111')), undefined, 'what has something unknown on top stays a picture');
});

test('what has no picture yet stays as it was, but for the stone that the page draws itself', () => {
  const walls = mason();
  const makes = (face: string) => walls.makes((pieceOf(KINDS.of(face)) ?? solidOf(KINDS.of(face)))!.make);
  assert.deepEqual(['wall_stone4.d.111', 'wall_marble1.d.111-01', 'wall_stone2.d.111', 'wall_stone17_w.111', 'fwall_ice.101', 'wall_stone99.d.111'].map(makes), [true, true, true, true, false, false]);
  const roofs = ['roof_brick.111', 'roof_slate.111'].map((face) => walls.makes({ ...roofOf(KINDS.of(face))!, cap: 'none' }));
  assert.deepEqual(roofs, [true, false], 'content may name a material before this client has its pictures');
  const without = new Mason((id) => ({ id }) as never, KINDS);
  assert.equal(without.makes(pieceOf(KINDS.of('wall_stone4.d.111'))!.make), false);
});

const ALONE = { west: false, right: false, far: false, near: false };
const build = (face: string, above: 'wall' | 'roof' | 'nothing', ends: Ends = ALONE) => mason().wall(pieceOf(KINDS.of(face))!, 50, 0, { south: false, east: false }, above, ends, [3, 4]);

test('a wall ends at its height, with a cap if nothing is on it', () => {
  const top = ({ shapes, faces }: ReturnType<typeof build>) => Math.max(shapes?.[0].height ?? 0, ...faces.flatMap(({ corners }) => corners.map(([, , up]) => up)));
  for (const side of [1, 3, 4, 8]) for (const above of ['wall', 'roof', 'nothing'] as const) assert.equal(top(build(`wall_stone4.d.1${side}1`, above)), 50);
  assert.equal(build('wall_stone4.d.111', 'wall').faces.length, 0);
  assert.equal(build('wall_stone4.d.111', 'roof').faces.length, 1, 'only the shade of the roof');
  const { shapes, faces } = build('wall_stone4.d.141', 'nothing');
  assert.equal(shapes, undefined, 'the top of a shape would be drawn, though the slab hides it');
  assert.equal(faces.length, 2 + 2 + 4, 'two sides, their shade and the slab');
  assert.ok(build('wall_stone4_w.111', 'nothing').shapes, 'only shapes have openings');
});

test('caps stick out where a wall ends, and meet the next where it goes on', () => {
  const reach = (ends: typeof ALONE) => {
    const all = build('wall_stone4.d.111', 'nothing', ends).faces.filter(({ normal }) => normal?.[2] === 1).flatMap(({ corners }) => corners.map(([x]) => x));
    return [Math.min(...all), Math.max(...all)];
  };
  assert.deepEqual(reach(ALONE), [-0.04, 1.04]);
  const GOES_ON = { west: true, right: true, far: true, near: true };
  assert.deepEqual(reach(GOES_ON), [0, 1]);
  // Their edge is over the corner of the tile everywhere: a block or a higher wall behind it has none, and one would see through there.
  const edge = (face: string, ends: Ends) => Math.max(...build(face, 'nothing', ends).faces.filter(({ corners }) => corners.every(([x, y]) => (face.endsWith('111') ? y : x) === 1.04))
    .flatMap(({ corners }) => corners.map(([x, y]) => (face.endsWith('111') ? x : y))));
  const TURNS = { ...GOES_ON, turns: true };
  assert.deepEqual(['wall_stone4.d.111', 'wall_stone4.d.131'].flatMap((face) => [ALONE, GOES_ON, TURNS].map((ends) => edge(face, ends))), Array(6).fill(1.04));
});

test('a wall without room for its texture is plain, and has it when the walls are made anew', () => {
  let [isFull, tried, read] = [true, 0, 0];
  const get = (name: string) => {
    const found = MATERIALS.get(name)!;
    return { size: found.size, get pixels() { read += 1; return found.pixels; } };
  };
  const materials = Object.create(MATERIALS, { version: { value: 0, writable: true }, get: { value: get } });
  const grey = { id: 1 } as never;
  const walls = new Mason((id) => {
    tried += 1;
    if (isFull) throw new NoRoom('full');
    return { id } as never;
  }, KINDS, materials, grey);
  const wall = () => walls.wall(pieceOf(KINDS.of('wall_stone4.d.111'))! as Piece, 50, 0, { south: false, east: false }, 'nothing', ALONE, [0, 0]).faces[0]!;
  const plain = wall();
  assert.ok(plain.texture === grey && !plain.frame);
  assert.ok(tried === 1 && read > 0);
  const before = read;
  wall();
  assert.deepEqual([tried, read], [1, before], 'neither tried nor made for every face');
  isFull = false;
  materials.version = 1;
  assert.ok(wall().frame && wall().texture !== plain.texture);
});

test('textures are made once, for each dye and size', () => {
  let made = 0;
  const seen = new Set<number>();
  const walls = new Mason((id) => { made += 1; assert.ok(!seen.has(id)); seen.add(id); return { id } as never; }, KINDS, MATERIALS);
  const wall = (face: string) => walls.wall(pieceOf(KINDS.of(face))! as Piece, 50, 0, { south: false, east: false }, 'nothing', ALONE, [0, 0]);
  wall('wall_stone4.d.111');
  const once = made;
  for (const face of ['wall_stone4.d.131', 'wall_stone5.d.141', 'wall_stone16.d.181']) wall(face);
  assert.equal(made, once);
  wall('wall_marble1.d.111-01');
  wall('wall_marble1.d.111-02');
  assert.deepEqual([once, made], [1, 3], 'one for each dye, with all that a wall needs');
});

test('a round side has one light from the tile of its missing corner, and faces round evenly', () => {
  const art = { texture: { id: 1 } as never };
  const sides = { south: art, east: art, tiles: 8, rise: 200, bright: { south: 1, east: 0.7 }, soften: 0.1 };
  for (const [without, tile] of [['front', [1, 1]], ['right', [1, -1]], ['left', [-1, 1]]] as const) {
    const rim = block({ without, round: true }, 50, 0, { south: 50, east: 50 }, sides, { art, lightTile: [0, 0], uv: (x, y) => [x, y] }, [0, 0]).filter(({ normals }) => normals);
    assert.ok(rim.length >= 2, without);
    for (const { lightTile, normals, shade } of rim) {
      assert.deepEqual(lightTile, tile);
      for (const normal of normals!) assert.ok(Math.abs(Math.hypot(...normal) - 1) < 1e-9);
      assert.ok(shade!.every((each) => each > 0.5 && each <= 1), `${without} ${shade}`);
    }
  }
});

test('a wall without openings looks as a shape of Tilewright: its art goes on from tile to tile, and its foot into the ground', () => {
  const wall = (face: string, at: readonly [number, number], foot: number) => mason().wall(pieceOf(KINDS.of(face))!, 50, foot, { south: true, east: true }, 'nothing', ALONE, at).faces;
  const [first, next] = [wall('wall_stone4.d.111', [6, 0], 50)[0]!, wall('wall_stone4.d.111', [7, 0], 50)[0]!];
  assert.deepEqual([first.uvs![1][0], next.uvs![0][0], next.uvs![1][0]], [7 / 8, 7 / 8, 1]);
  assert.deepEqual([first.corners[0], first.corners[2]], [[0, 1, 47.5], [1, 1, -1]]);
  // Tiles further back are further to the right.
  const [near, far] = [wall('wall_stone4.d.131', [0, 5], 0)[0]!, wall('wall_stone4.d.131', [0, 4], 0)[0]!];
  assert.deepEqual([near.uvs![1][0], far.uvs![0][0]], [3 / 8, 3 / 8]);
  assert.deepEqual(near.corners.slice(0, 2), [[1, 1, 47.5], [1, 0, 47.5]]);
});

test('the sides of a wall have the light before them and the art for their way, and its ends are as wide as it is thick', () => {
  const sheets = new Map<unknown, Pixels>();
  const walls = new Mason((id, pixels) => { sheets.set(id, pixels); return { id } as never; }, KINDS, MATERIALS);
  const round = (value: number) => Math.round(value * 1e6) / 1e6;
  for (const thickness of [0.25, 0.45]) for (const [face, ...lengths] of [['wall_stone4.d.111', 1, thickness], ['wall_stone4.d.131', thickness, 1]] as const) {
    const [south, east] = walls.wall({ ...pieceOf(KINDS.of(face))!, thickness }, 50, 0, { south: false, east: false }, 'nothing', ALONE, [3, 5]).faces;
    const seen = [south!, east!].map(({ corners, uvs, normal, lightTile, shade, texture, frame }) => {
      const { width, rgba } = sheets.get((texture as unknown as { id: number }).id)!;
      return { corners: [corners[0], corners[2]].map((each) => each!.map(round)), along: [uvs![0][0], uvs![1][0]].map((each) => round(each * 8)), normal, lightTile, foot: round(shade![2]), bright: rgba[((frame!.y + 9) * width + frame!.x) * 4] };
    });
    assert.deepEqual(seen, [
      { corners: [[round(1 - lengths[0]), 1, 47.5], [1, 1, -1]], along: [round(4 - lengths[0]), 4], normal: [0, 1, 0], lightTile: [0, 1], foot: 0.86, bright: 182 },
      { corners: [[1, 1, 47.5], [1, round(1 - lengths[1]), -1]], along: [2, round(2 + lengths[1])], normal: [1, 0, 0], lightTile: [1, 0], foot: 0.86, bright: 245 },
    ], `${face} ${thickness}`);
  }
});

test('each part of a wall finds its own picture among those of the wall', () => {
  const sheets = new Map<unknown, Pixels>();
  const walls = new Mason((id, pixels) => { sheets.set(id, pixels); return { id } as never; }, KINDS, MATERIALS);
  const wall = (face: string, above: 'roof' | 'nothing', more: Partial<Piece> = {}) => walls.wall({ ...pieceOf(KINDS.of(face))!, ...more }, 50, 0, { south: true, east: true }, above, ALONE, [0, 0]).faces;
  const slabs = (all: readonly FaceInput[]) => all.filter(({ wallTop }) => wallTop).map(({ frame }) => [frame!.width, frame!.height]);
  // Art goes on around the slab, by a quarter of a tile on each side.
  assert.deepEqual(slabs(wall('wall_stone4.d.111', 'nothing')), [[192 + 24, 224 + 28]]);
  const planks = { make: { material: 'planks', cap: 'own' } };
  assert.deepEqual([111, 131].map((side) => slabs(wall(`wall_stone4.d.${side}`, 'nothing', planks))), [[[192 + 24, 200 + 26]], [[200 + 26, 192 + 24]]], 'along the wall');
  const first = ({ texture, frame }: FaceInput, channel: number, row = 0) => {
    const { width, rgba } = sheets.get((texture as unknown as { id: number }).id)!;
    return rgba[((frame!.y + row) * width + frame!.x) * 4 + channel]!;
  };
  const shade = (above: 'roof' | 'nothing') => first(wall('wall_stone4.d.111', above).find(({ normal }) => normal === undefined)!, 3);
  assert.ok(shade('nothing') > 0 && shade('roof') > shade('nothing'), 'a roof throws more shade');
  assert.equal(first(walls.lid(pieceOf(KINDS.of('wall_stone4.d.111'))!, 50), 0, 9), 154, 'a bare top is of its stone, and not of the slab');
});

test('a finer picture of the wall or of its cap is taken when it comes, by the frames of windows too', () => {
  const size: Record<string, 0 | 1> = { stone: 1, coping: 1 };
  const materials = { ...MATERIALS, get: (name: string) => ({ ...MATERIALS.get(name), size: size[name] ?? 0 }) } as unknown as Materials;
  const walls = new Mason((id) => ({ id }) as never, KINDS, materials);
  const textures = () => {
    const [{ material, south }] = walls.wall(pieceOf(KINDS.of('wall_stone9_w2.111'))!, 50, 0, { south: false, east: false }, 'nothing', ALONE, [0, 0]).shapes!;
    return [material.texture, (south as OpeningInput).frame!.material.texture].map((each) => (each as unknown as { id: number }).id);
  };
  const seen = [textures()];
  for (const name of ['stone', 'coping']) { size[name] = 0; seen.push(textures()); }
  for (const [wall, frame] of seen) assert.equal(frame, wall, 'one texture for all of it');
  assert.equal(new Set(seen.map(([wall]) => wall)).size, 3);
});
