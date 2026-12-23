import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pixels } from '../src/assets/art.ts';
import { ACROSS, DOWN, MARGIN, PERIOD, roofing } from '../src/assets/roofing.ts';
import { isRoof, Roofer, roofOf, type Fall, type Roof } from '../src/world/roofs.ts';

const FALLS: Record<string, Fall> = { 1: 'south', 3: 'west strip', 4: 'valley', 5: 'north strip', 6: 'south end', 7: 'east', 8: 'hip', p: 'picture' };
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
const roofer = () => new Roofer((name) => ({ id: name }) as never);
function drawn(rows: readonly string[], kind = 'roof_brick') {
  const at = (x: number, y: number) => FALLS[rows[y]?.[x] ?? ' '];
  const found = new Map<string, ReturnType<Roofer['faces']>>();
  rows.forEach((row, y) => [...row].forEach((_, x) => {
    const fall = at(x, y);
    if (fall && fall !== 'picture') found.set(`${x},${y}`, roofer().faces({ kind, fall }, x, y, (dx, dy) => at(x + dx, y + dy)));
  }));
  return found;
}
type Faces = ReturnType<Roofer['faces']>;
const covers = (faces: Faces) => faces.filter(({ texture, normal }) => normal![2] === 1 && /^roof roof/.test((texture as unknown as { id: string }).id));
const heights = (faces: Faces) => covers(faces).flatMap(({ corners }) => corners.map(([, , up]) => up));

test('the names of the pieces say which way they fall', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8].map((at) => roofOf(`roof_brick.1${at}1`)?.fall), ['south', 'east end', 'west strip', 'valley', 'north strip', 'south end', 'east', 'hip']);
  assert.equal(roofOf('roof_thatch.141')?.fall, 'corner strip');
  assert.equal(roofOf('roof_brick_gray.111')?.kind, 'roof_brick_gray');
  for (const name of ['', 'roof_brick.101', 'roof_slate.111', 'roof_brick.191', 'chimney.101', 'xroof_brick.111', 'roof_brick.111x', 'roof_constructor.111']) assert.equal(roofOf(name), undefined, name);
});

test('only what is nothing but a roof is drawn as a shape', () => {
  const roof = { face: 1, layer: 4, flags: 0, roof: true } as const;
  assert.equal(isRoof(roof), true);
  assert.equal(isRoof({ ...roof, height: 6 }), true);
  for (const more of [{ roof: false }, { flags: 32 }, { name: 'x' }, { alpha: 100 }, { layer: 5 }, { double: true }, { align: 3 }, { door: true }, { exit: true }]) {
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

test('the pattern runs on from piece to piece, and never past the art', () => {
  const seen = new Map<string, readonly number[]>();
  let same = 0;
  for (const [key, faces] of drawn(HOUSE)) {
    const [x, y] = key.split(',').map(Number) as [number, number];
    for (const { corners, uvs, normal } of covers(faces)) {
      corners.forEach(([px, py, up], at) => {
        const uv = uvs[at]!.map((value) => value * (PERIOD + MARGIN));
        assert.ok(uv.every((value) => value >= 0 && value <= PERIOD + MARGIN));
        const place = `${normal} ${(x + px).toFixed(3)} ${(y + py).toFixed(3)} ${up}`;
        const known = seen.get(place);
        seen.set(place, uv);
        if (!known) return;
        same += 1;
        for (const i of [0, 1]) {
          const apart: number = Math.abs(known[i]! - uv[i]!) % PERIOD;
          assert.ok(Math.min(apart, PERIOD - apart) < 1e-6, place);
        }
      });
    }
  }
  assert.ok(same > 40);
});

test('rows of tiles meet on a hip', () => {
  const [south, east] = covers(drawn(HOUSE).get('5,2')!);
  const down = (face: Faces[number], at: number) => (face.uvs[at]![1] * (PERIOD + MARGIN) * DOWN) / 6;
  const apart = Math.abs(down(south!, 0) - down(east!, 0));
  assert.ok(Math.abs(apart - Math.round(apart)) < 1e-6);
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
    const roof = roofOf(`${kind}.1${at}1`) as Roof;
    const faces = roofer().faces(roof, -7, 3, (dx, dy) => (dx === 0 && dy === 0 ? roof.fall : undefined));
    assert.ok(faces.length > 0);
    for (const { corners, uvs } of faces) assert.ok([...corners, ...uvs].flat().every(Number.isFinite));
  }
});

test('what covers a roof looks the same in every browser, and repeats', () => {
  for (const kind of ['tiles', 'thatch', 'boards', 'slabs'] as const) {
    const art: Pixels = roofing({ kind, color: [120, 100, 80] }, 3);
    assert.deepEqual(art, roofing({ kind, color: [120, 100, 80] }, 3));
    assert.deepEqual([art.width, art.height], [(PERIOD + MARGIN) * ACROSS, (PERIOD + MARGIN) * DOWN]);
    const at = (x: number, y: number) => [...art.rgba.subarray((y * art.width + x) * 4, (y * art.width + x) * 4 + 4)];
    assert.deepEqual(at(5, 7), at(5 + PERIOD * ACROSS, 7 + PERIOD * DOWN));
    for (let each = 3; each < art.rgba.length; each += 4) if (art.rgba[each] !== 255) assert.fail('a hole in the roof');
  }
});
