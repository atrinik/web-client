import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Pixels } from '../src/assets/art.ts';
import { dyed, framed, halved, Materials, meanOf, shadeDown, stacked, type Pictures } from '../src/assets/materials.ts';

const FILES: Pictures = { stone: ['full', 'half'], roof: ['roof full', 'roof half'] };
const picture = (width: number, height: number): Pixels => ({ width, height, rgba: new Uint8ClampedArray(width * height * 4).fill(100) });
/** A store whose files arrive when the test says so. */
function store() {
  const asked = new Map<string, { done(pixels: Pixels): void; fail(): void }>();
  let ready = 0;
  const materials = new Materials(FILES, (file) => new Promise((done, fail) => asked.set(file, { done, fail: () => fail(new Error('gone')) })), () => (ready += 1));
  const settle = () => new Promise((done) => setTimeout(done));
  return { materials, asked, settle, get ready() { return ready; } };
}

test('a picture is asked for once, and is there after that', async () => {
  const it = store();
  assert.equal(it.materials.get('stone'), undefined);
  assert.equal(it.materials.get('stone'), undefined);
  assert.deepEqual([...it.asked.keys()], ['full']);
  assert.equal(it.materials.pending, 1);
  const pixels = picture(384, 200);
  it.asked.get('full')!.done(pixels);
  await it.settle();
  assert.deepEqual([it.materials.get('stone')?.pixels, it.materials.get('stone')?.size, it.materials.pending, it.ready], [pixels, 0, 0, 1]);
  assert.equal(it.materials.version, 0, 'nothing that is shown looks different now');
});

test('nobody waits for a picture that nothing on the map needs', async () => {
  const it = store();
  it.materials.rest();
  assert.deepEqual([[...it.asked.keys()], it.materials.pending], [['full', 'roof full'], 0]);
  it.materials.get('stone');
  assert.deepEqual([it.asked.size, it.materials.pending], [2, 1], 'it is on its way already');
  it.materials.forget();
  assert.equal(it.materials.pending, 0, 'another place may not need it');
  it.materials.get('stone');
  assert.deepEqual([it.asked.size, it.materials.pending], [2, 1], 'this one does');
  it.asked.get('full')!.done(picture(384, 200));
  await it.settle();
  assert.equal(it.materials.pending, 0);
});

test('another size shows until the wanted one is there', async () => {
  const it = store();
  it.materials.fine = false;
  it.materials.get('stone');
  it.asked.get('half')!.done(picture(192, 100));
  await it.settle();
  assert.equal(it.materials.get('stone')?.size, 1);
  const before = it.materials.version;
  it.materials.fine = true;
  assert.equal(it.materials.version, before + 1);
  assert.equal(it.materials.get('stone')?.size, 1);
  it.asked.get('full')!.done(picture(384, 200));
  await it.settle();
  assert.deepEqual([it.materials.get('stone')?.size, it.materials.version], [0, before + 2]);
});

test('one size does for both if the other fails, and without either there is no such material', async (context) => {
  context.mock.method(console, 'warn', () => {});
  const it = store();
  it.materials.get('stone');
  it.asked.get('full')!.fail();
  await it.settle();
  assert.deepEqual([it.materials.has('stone'), it.materials.lost, it.materials.get('stone')], [true, 0, undefined]);
  it.asked.get('half')!.done(picture(192, 100));
  await it.settle();
  assert.equal(it.materials.get('stone')?.size, 1);
  it.materials.get('roof');
  it.asked.get('roof full')!.done(picture(10, 10));
  await it.settle();
  it.materials.get('roof');
  it.asked.get('roof half')!.fail();
  await it.settle();
  assert.deepEqual([it.materials.has('roof'), it.materials.lost, it.materials.get('roof'), it.materials.pending], [false, 1, undefined, 0]);
  for (const name of ['cheese', 'constructor']) assert.deepEqual([it.materials.has(name), it.materials.get(name)], [false, undefined]);
});

test('a dye multiplies, and brighter art does not turn white', () => {
  const pixels: Pixels = { width: 2, height: 1, rgba: new Uint8ClampedArray([200, 100, 50, 0, 100, 100, 100, 255]) };
  assert.deepEqual([...dyed(pixels, [1, 0.5, 0]).rgba], [200, 50, 0, 255, 100, 50, 0, 255]);
  const bright = dyed(pixels, [1, 1, 1], 2).rgba;
  assert.ok(Math.max(bright[0]!, bright[4]!) <= 250);
  assert.ok(Math.abs(bright[0]! / bright[1]! - 2) < 0.05, 'and keeps its colour');
  assert.deepEqual(meanOf(pixels, [1, 1, 0]), [150, 100, 0]);
});

test('art goes on around its edge, and turns', () => {
  const pixels: Pixels = { width: 4, height: 2, rgba: Uint8ClampedArray.from({ length: 32 }, (_, at) => (at % 4 === 3 ? 255 : Math.floor(at / 4))) };
  const rows = ({ width, rgba }: Pixels) => Array.from({ length: rgba.length / 4 / width }, (_, y) => Array.from({ length: width }, (_, x) => rgba[(y * width + x) * 4]!));
  assert.deepEqual(rows(framed(pixels, [1, 1, 1, 0])), [[7, 4, 5, 6, 7, 4], [3, 0, 1, 2, 3, 0], [7, 4, 5, 6, 7, 4]]);
  assert.deepEqual(rows(halved(pixels, false)), [[0, 1], [4, 5]]);
  assert.deepEqual(rows(halved(pixels, true)), [[0, 4], [1, 5]]);
  const shade = shadeDown(0.5).rgba;
  assert.ok(shade[3]! > shade[shade.length - 1]! && shade[shade.length - 1]! < 4);
});

test('pictures of any size fit in one, and each is found again', () => {
  const plain = (width: number, height: number, value: number): Pixels => ({ width, height, rgba: new Uint8ClampedArray(width * height * 4).fill(value) });
  const { pixels, frames } = stacked([plain(2, 1, 10), plain(3, 2, 20)]);
  assert.deepEqual([pixels.width, pixels.height, frames], [3, 3, [{ x: 0, y: 0, width: 2, height: 1 }, { x: 0, y: 1, width: 3, height: 2 }]]);
  const at = (x: number, y: number) => pixels.rgba[(y * 3 + x) * 4];
  assert.deepEqual([at(1, 0), at(2, 0), at(0, 1), at(2, 2)], [10, 0, 20, 20]);
});
