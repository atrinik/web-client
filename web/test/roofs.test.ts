import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pixels } from '../src/assets/art.ts';
import { strip } from '../src/assets/roofing.ts';
import { isRoof, Roofer, roofOf as roofOfKind, type Fall, type Roof } from '../src/world/roofs.ts';
import { KINDS, MATERIALS } from './kinds-table.ts';

const roofOf = (face: string) => roofOfKind(KINDS.of(face));
/** A piece of such a roof that falls as it is told to. */
const roof = (kind: string, fall: Fall): Roof => ({ ...roofOf(`${kind}.111`)!, fall });

const FALLS: Record<string, Fall> = { 1: 'south', 2: 'east-end', 3: 'west-strip', 4: 'valley', 5: 'north-strip', 6: 'south-end', 7: 'east', 8: 'hip', p: 'picture' };
/** An angled house, as the maps lay its roof. */
const HOUSE = [
  ' 5555555',
  '31118777',
  '31111877',
  '31111187',
  '31141118',
  '3117    ',
  '3118    ',
];
const roofer = () => new Roofer((name) => ({ id: name }) as never, (material) => MATERIALS.get(material));
function drawn(rows: readonly string[], kind = 'roof_brick') {
  const at = (x: number, y: number) => FALLS[rows[y]?.[x] ?? ' '];
  const found = new Map<string, ReturnType<Roofer['faces']>>();
  rows.forEach((row, y) => [...row].forEach((_, x) => {
    const fall = at(x, y);
    if (fall && fall !== 'picture') found.set(`${x},${y}`, roofer().faces(roof(kind, fall), x, y, (dx, dy) => at(x + dx, y + dy)));
  }));
  return found;
}
type Faces = ReturnType<Roofer['faces']>;
const covers = (faces: Faces) => faces.filter(({ texture, normal }) => normal![2] === 1 && /^roof (?!edge|cap)/.test((texture as unknown as { id: string }).id));
const heights = (faces: Faces) => covers(faces).flatMap(({ corners }) => corners.map(([, , up]) => up));

test('the names of the pieces say which way they fall', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((at) => roofOf(`roof_brick.1${at}1`)?.fall), ['south', 'east-end', 'west-strip', 'valley', 'north-strip', 'south-end', 'east', 'hip']);
  assert.equal(roofOf('roof_thatch.141')?.fall, 'corner-strip');
  assert.deepEqual(roofOf('roof_brick.111'), { material: 'clay', fall: 'south', low: 3, high: 24, hip: [8, 0.92] });
  for (const name of ['', 'roof_brick.101', 'roof_brick.191', 'chimney.101', 'xroof_brick.111', 'roof_brick.111x', 'roof_constructor.111']) assert.equal(roofOf(name), undefined, name);
});

test('only what is nothing but a roof is drawn as a shape', () => {
  const roof = { face: 1, layer: 4, flags: 0, roof: true } as const;
  assert.equal(isRoof(roof), true);
  assert.equal(isRoof({ ...roof, height: 6 }), true);
  for (const more of [{ roof: false }, { flags: 32 }, { name: 'x' }, { alpha: 100 }, { animated: { direction: 0, flags: 0 } }, { part: 1 }, { rotate: 5 }, { zoom: [50, 50] }, { target: {} }, { glow: 'ff0000' }, { emitter: {} }, { layer: 5 }, { double: true }, { align: 3 }, { door: true }, { exit: true }]) {
    assert.equal(isRoof({ ...roof, ...more } as never), false, JSON.stringify(more));
  }
});

test('only the outermost row of a roof slopes', () => {
  const house = drawn(HOUSE);
  assert.deepEqual(new Set(heights(house.get('3,2')!)), new Set([24]));
  assert.deepEqual(new Set(heights(house.get('7,2')!)), new Set([24, 3]));
  assert.deepEqual(new Set(heights(house.get('3,4')!)), new Set([24, 3]), 'a valley runs down to the edge');
  // The strip behind a house and the tile beside it end at the same height.
  assert.deepEqual(new Set(heights(house.get('0,6')!)), new Set([24, 3]));
  assert.deepEqual(new Set(heights(house.get('0,3')!)), new Set([24]));
});

test('there is no gap between the pieces of a roof', () => {
  const house = drawn(HOUSE);
  const edge = (faces: Faces, near: (x: number, y: number) => boolean, dx: number, dy: number) =>
    [...new Set(covers(faces).flatMap(({ corners }) => corners.filter(([x, y]) => near(x, y)).map(([x, y, up]) => [x + dx, y + dy, up].map((v) => v.toFixed(3)).join())))].sort();
  let count = 0;
  for (const [key, faces] of house) {
    const [x, y] = key.split(',').map(Number) as [number, number];
    if (/[35]/.test(HOUSE[y]![x]!)) continue;
    const [south, east] = [house.get(`${x},${y + 1}`), house.get(`${x + 1},${y}`)];
    if (south) {
      assert.deepEqual(edge(faces, (_, py) => py >= 1, 0, 0), edge(south, (px, py) => py <= 0.2 && px >= 0, 0, 1), `${key} to the south`);
      count += 1;
    }
    if (east) {
      assert.deepEqual(edge(faces, (px) => px >= 1, 0, 0), edge(east, (px, py) => px <= 0.2 && py >= 0, 1, 0), `${key} to the east`);
      count += 1;
    }
  }
  assert.ok(count > 25);
});

/** Tiles after which the pictures repeat, along the eaves and down the slope, and by how much they go on. */
const PERIODS = [4, 224 / 72] as const;
const MARGIN = 2;

test('the pattern runs on from piece to piece, and never past the art', () => {
  const seen = new Map<string, readonly number[]>();
  let same = 0;
  for (const [key, faces] of drawn(HOUSE)) {
    const [x, y] = key.split(',').map(Number) as [number, number];
    for (const { corners, uvs, normal } of covers(faces)) {
      // Art that ended too early would be squeezed at its end.
      if (new Set(corners.map(([, , up]) => up)).size === 1 && corners[2] !== corners[3]) {
        for (const i of [0, 1] as const) assert.ok(Math.abs(uvs[0]![i] + uvs[2]![i] - uvs[1]![i] - uvs[3]![i]) < 1e-9, key);
      }
      corners.forEach(([px, py, up], at) => {
        const uv = uvs[at]!.map((value, i) => value * (PERIODS[i]! + MARGIN));
        assert.ok(uv.every((value, i) => value >= 0 && value <= PERIODS[i]! + MARGIN));
        const place = `${normal} ${(x + px).toFixed(3)} ${(y + py).toFixed(3)} ${up}`;
        const known = seen.get(place);
        seen.set(place, uv);
        if (!known) return;
        same += 1;
        for (const i of [0, 1]) {
          const apart: number = Math.abs(known[i]! - uv[i]!) % PERIODS[i]!;
          assert.ok(Math.min(apart, PERIODS[i]! - apart) < 1e-6, place);
        }
      });
    }
  }
  assert.ok(same > 40);
});

test('no point is below the foot of a roof, for the ground before it would be drawn over it', () => {
  for (const kind of ['roof_brick', 'roof_wood', 'roof_thatch', 'roof_sandstone']) for (const faces of drawn(HOUSE, kind).values()) {
    for (const { corners } of faces) for (const [, , up] of corners) assert.ok(up >= 0);
  }
});

test('a roof goes on around a chimney', () => {
  const house = drawn(['5555', '1877', '11p7', '1118']);
  for (const key of ['1,2', '2,1']) assert.deepEqual(new Set(heights(house.get(key)!)), new Set([24]), key);
});

test('every piece can stand alone, for the rest may not be in sight', () => {
  for (const at of '12345678') for (const kind of ['roof_brick', 'roof_thatch', 'roof_sandstone', 'roof_wood', 'roof_brick_gray', 'roof_brick_brown']) {
    const piece = roofOf(`${kind}.1${at}1`);
    // The table has no such piece of flat roofs, for nobody drew one.
    if (!piece && /thatch|sandstone/.test(kind) && /[26]/.test(at)) continue;
    const faces = roofer().faces(piece!, -7, 3, (dx, dy) => (dx === 0 && dy === 0 ? piece!.fall : undefined));
    assert.ok(faces.length > 0);
    for (const { corners, uvs } of faces) assert.ok([...corners, ...uvs].flat().every(Number.isFinite));
  }
});

test('the edges of a roof look the same in every browser', () => {
  const art: Pixels = strip([120, 100, 80], 3, true);
  assert.deepEqual(art, strip([120, 100, 80], 3, true));
  for (let each = 3; each < art.rgba.length; each += 4) if (art.rgba[each] !== 255) assert.fail('a hole in the edge');
});

/** One piece, by its fall and those of the pieces around it, row by row; `.` is none. */
const piece = (around: string, kind = 'roof_brick', at: readonly [number, number] = [0, 0], above?: (dx: number, dy: number) => number) => {
  const near = (dx: number, dy: number) => FALLS[around[(dy + 1) * 4 + dx + 1]!];
  return roofer().faces(roof(kind, near(0, 0)!), ...at, near, above);
};
/** The heights of a piece at its corner towards higher x and y. */
const front = (around: string) => new Set(covers(piece(around)).flatMap(({ corners }) => corners.filter(([x, y]) => x >= 1 && y >= 1).map(([, , up]) => up)));

test('the front corner is up only where the pieces beside it have it up', () => {
  for (const [around, up] of [
    ['... .77 .77', 24], ['... .77 ...', 24], ['... .1. .1.', 24], ['... .77 .7.', 3], ['... .11 .1.', 3], ['... .11 .11', 24],
    ['... .87 .1.', 24], ['... .18 .1.', 3], ['... .77 .2.', 3], ['... .16 .1.', 3], ['... .87 .8.', 3], ['... .81 .1.', 3], ['... .87 .11', 24],
    ['... .47 .1.', 3], ['... .47 .1p', 24], ['... .6. .1.', 24], ['... .2. ...', 24],
  ] as const) assert.deepEqual(front(around), new Set([up]), around);
});

test('the pattern fits the art wherever a house stands', () => {
  for (let x = -13; x < 14; x += 1) for (let y = -13; y < 14; y += 1) for (const { uvs } of covers(piece('111 111 111', 'roof_brick', [x, y]))) {
    assert.ok(uvs.flat().every((value) => value > -1e-9 && value < 1 + 1e-9));
    // Across a tile it is always as large.
    assert.ok(Math.abs(Math.abs(uvs[1]![0] - uvs[0]![0]) * (PERIODS[0] + MARGIN) - 1) < 1e-6);
    assert.ok(Math.abs(Math.abs(uvs[3]![1] - uvs[0]![1]) * (PERIODS[1] + MARGIN) - 0.5) < 1e-6);
  }
});

test('lower edges reach over the wall and have a side, and strips cover no more than the wall behind', () => {
  const sides = (faces: Faces) => faces.filter(({ normal }) => normal![2] === 0).map(({ normal }) => normal!.join());
  const reach = (faces: Faces) => [0, 1].map((i) => Math.max(...faces.flatMap(({ corners }) => corners.map((point) => point[i]!))));
  assert.deepEqual(sides(piece('.11 .11 ...')), ['0,1,0']);
  assert.deepEqual(sides(piece('77. 77. 77.')), ['1,0,0']);
  assert.deepEqual(sides(piece('... .8. ...')), ['0,1,0', '1,0,0']);
  assert.deepEqual(sides(piece('111 111 111')), []);
  assert.deepEqual(reach(piece('.11 .11 ...')), [1, 1.15]);
  assert.deepEqual(reach(covers(piece('... .8. ...'))), [1.15, 1.15]);
  for (const [around, i] of [['.31 .31 .31', 0], ['... 555 777', 1]] as const) {
    assert.ok(Math.abs(Math.min(...piece(around).flatMap(({ corners }) => corners.map((point) => point[i]!))) - 0.68) < 1e-9);
  }
});

test('strips follow the roof beside them, and are level without one', () => {
  const ups = (around: string) => new Set(heights(piece(around)));
  assert.deepEqual(ups('.31 .31 .31'), new Set([24]));
  assert.deepEqual(ups('.31 .31 ...'), new Set([24, 3]));
  assert.deepEqual(ups('... 555 777'), new Set([24]));
  assert.deepEqual(ups('... 55. 77.'), new Set([24, 3]));
  assert.deepEqual(ups('.3. .3. .3.'), new Set([24]));
  assert.deepEqual(ups('... 555 ...'), new Set([24]));
});

test('pieces meet although the ground below them is uneven', () => {
  // The tile to the east stands 5 higher, and each is asked how much higher the others are.
  const own = piece('111 111 111', 'roof_wood', [0, 0], (dx) => (dx === 1 ? 5 : 0));
  const next = piece('111 111 111', 'roof_wood', [1, 0], (dx) => (dx === 0 ? 0 : -5));
  const edge = (faces: Faces, x: number, foot: number) => covers(faces).flatMap(({ corners }) => corners.filter((point) => point[0] === x).map(([, y, up]) => [y, up + foot]));
  assert.deepEqual(edge(own, 1, 0), [[0, 37], [1, 37]]);
  assert.deepEqual(edge(next, 0, 5).sort(), [[0, 37], [1, 37]]);
  assert.deepEqual(edge(own, 0, 0).sort(), [[0, 32], [1, 32]]);
  const sides = piece('... .8. ...', 'roof_wood', [0, 0], () => 5).filter(({ normal }) => normal![2] === 0);
  assert.deepEqual(sides.map(({ corners }) => corners.map(([, , up]) => up)), [[8, 8, 0, 0], [8, 8, 0, 0]], 'and sides still reach the wall');
});

test('a picture as large as those of walls is odd on a roof, but can be drawn', () => {
  for (const size of [0, 1] as const) {
    const [width, height] = [384 / (size + 1), 200 / (size + 1)];
    const made = new Roofer((_, make) => {
      const pixels = make();
      assert.equal(pixels.rgba.length, pixels.width * pixels.height * 4);
      return {} as never;
    }, () => ({ size, pixels: { width, height, rgba: new Uint8ClampedArray(width * height * 4).fill(120) } }));
    assert.ok(made.faces(roofOf('roof_brick.181')!, 0, 0, () => undefined).length > 0);
  }
});
