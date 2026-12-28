import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Art, NO_ART } from '../src/assets/art.ts';
import type { Pixels } from '../src/assets/art.ts';
import { assetCrc } from '../src/assets/crc.ts';
import { ROCK } from '../src/assets/rock.ts';
import { NoRoom, Store } from '../src/assets/store.ts';
import { until } from './until.ts';

const picture = (width: number, height = width): Pixels => ({ width, height, rgba: new Uint8ClampedArray(width * height * 4) });

/** A renderer with room for so many bytes. */
function small(room: number) {
  const held = new Map<number, number>();
  const it = {
    room, held, used: () => [...held.values()].reduce((all, each) => all + each, 0),
    upload: (id: number, { rgba }: Pixels) => {
      if (it.used() + rgba.length > it.room) throw Object.assign(new Error('the texture or the texture store exceeds its bound'), { code: 'limit-exceeded' });
      held.set(id, rgba.length);
      return { id } as never;
    },
  };
  return it;
}

/** What the grey and the clear picture take. */
const BOTH = 2 * 256 * 256 * 4;

test('a full store refuses pictures and tells when to try again, but has the grey and the clear one at all times', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  const { mock: said } = t.mock.method(console, 'warn', () => {});
  const renderer = small(BOTH + 50_000);
  const again: number[] = [];
  const ask = () => assert.throws(() => store.upload(2, picture(100)), NoRoom);
  const store = new Store(renderer, () => { again.push((Date.now() - 1e12) / 1000); ask(); ask(); });
  store.upload(1, picture(100));
  ask();
  ask();
  for (let second = 0; second < 200; second += 1) t.mock.timers.tick(1000);
  assert.deepEqual(again, [10, 30, 70, 130, 190], 'once for all of them, and less often each time');
  assert.equal(said.callCount(), 1);
  renderer.room = 0;
  for (let id = 10; id < 1000; id += 1) assert.ok(store.clear(id, picture(8, 90)), 'one more kind of creature always has its clear picture');
  store.stop();
  t.mock.timers.tick(1e6);
  assert.equal(again.length, 5, 'not after the end');
});

test('what stands for walls and rock hides all that is behind it, and is as large as the part of rock that shows', () => {
  let grey: Pixels | undefined;
  const store = new Store({ upload: (id, pixels) => { if (id === 500_000) grey = pixels; return { id } as never; } }, () => {});
  assert.equal(store.grey.id, 500_000);
  assert.ok(grey!.rgba.every((value, at) => value === (at % 4 === 3 ? 255 : 110)));
  assert.ok(grey!.width >= ROCK.across && grey!.height >= ROCK.down);
});

test('what stands for somebody on the way shows nothing, and never cuts a larger picture', () => {
  const seen = new Map<number, Pixels>();
  const store = new Store({ upload: (id, pixels) => { seen.set(id, pixels); return { id } as never; } }, () => {});
  const shared = store.clear(1, picture(8, 90));
  assert.ok(seen.get(shared.id)!.rgba.every((value) => value === 0));
  assert.equal(store.clear(2, picture(256)), shared);
  assert.equal(store.clear(3, picture(8, 257)).id, 3);
});

test('after a while with room the first wait is short again', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1e12 });
  t.mock.method(console, 'warn', () => {});
  const renderer = small(BOTH);
  let tries = 0;
  const store = new Store(renderer, () => { tries += 1; try { store.upload(1, picture(100)); } catch { /* It is asked for again. */ } });
  t.after(() => store.stop());
  assert.throws(() => store.upload(1, picture(100)), NoRoom);
  for (let second = 0; second < 80; second += 1) t.mock.timers.tick(1000);
  renderer.room = BOTH + 40_000;
  for (let second = 0; second < 200; second += 1) t.mock.timers.tick(1000);
  const before = tries;
  assert.throws(() => store.upload(2, picture(100)), NoRoom);
  t.mock.timers.tick(10_000);
  assert.equal(tries, before + 1);
});

test('other mistakes stay what they are', () => {
  const store = new Store({ ...small(1e9), upload: (id) => { if (id < 9) throw new Error('other'); return {} as never; } }, () => {});
  assert.throws(() => store.upload(1, picture(4)), (error: Error) => !(error instanceof NoRoom) && error.message === 'other');
});

test('a face of an atlas without room comes by itself if there is room for that', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const store = new Store(small(BOTH + 8000), () => {}, 1e6);
  t.after(() => store.stop());
  const index = { ...NO_ART, atlases: [{ file: 'x.png', width: 64, height: 64 }], faces: { 'b.101': [7, 0, 1, 2, 48, 23] as const } };
  const art = new Art([{ name: 'b.101', size: 3, crc: 7 }], index as never, { atlas: async () => picture(64), face: async () => { throw new Error('nobody asks the server'); }, decode: async () => picture(1), upload: (id, pixels) => store.upload(id, pixels) }, () => {});
  art.get(0);
  await until(() => art.pending === 0, 'the face');
  assert.deepEqual([art.get(0)?.frame.width, art.get(0)?.frame.x], [48, 0]);
});

test('a face without room is there later, and until then nothing takes it for lost', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const renderer = small(BOTH);
  const store = new Store(renderer, () => {}, 1e6);
  t.after(() => store.stop());
  const png = Buffer.from('png');
  let [asked, atlases] = [0, 0];
  const index = { ...NO_ART, atlases: [{ file: 'x.png', width: 64, height: 64 }], faces: { 'b.101': [assetCrc(png), 0, 1, 2, 48, 23] as const } };
  const art = new Art([{ name: 'a.101', size: 3, crc: assetCrc(png) }, { name: 'b.101', size: 3, crc: assetCrc(png) }], index as never, {
    atlas: async () => { atlases += 1; return picture(64); }, face: async () => { asked += 1; return png; }, decode: async () => picture(48, 23), upload: (id, pixels) => store.upload(id, pixels),
  }, () => {});
  for (const face of [0, 1]) art.get(face);
  assert.equal(art.outline(0), undefined);
  const pieces = () => art.pieces(0, [1, 1], [24, 23], [{ first: [0, 0], size: [1, 1] }]);
  pieces();
  await until(() => art.pending === 0, 'the faces');
  assert.deepEqual([art.get(0), art.get(1), art.loading(0), art.loading(1)], [undefined, undefined, true, true]);
  const before = asked;
  art.get(0);
  assert.equal(pieces(), undefined);
  assert.equal(asked, before, 'it is not asked for with every picture of the world');
  renderer.room = 1e6;
  art.retry();
  for (const face of [0, 1]) art.get(face);
  await until(() => art.pending === 0, 'the faces');
  assert.ok(art.get(0));
  assert.equal(art.get(1)?.frame.x, 1, 'from the atlas');
  assert.equal(pieces(), 'loading');
  assert.equal(atlases, 1, 'its pixels were kept');
  art.outline(0);
  await until(() => art.outline(0) !== undefined, 'the outline');
});

test('an item without room for its new picture has the older one, and is asked for again', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const renderer = small(BOTH + 64 * 64 * 4);
  const store = new Store(renderer, () => {}, 1e6);
  t.after(() => store.stop());
  const file = (side: number) => ({ file: `${side}`, width: side, height: side, foot: [side / 2, side] as const });
  const index = { ...NO_ART, atlases: [{ file: 'x.png', width: 64, height: 64 }], faces: { 'a.101': [7, 0, 0, 0, 20, 20], 'sword.101': [7, 0, 20, 0, 20, 20] } };
  const art = new Art([{ name: 'a.101', size: 3, crc: 7 }, { name: 'sword.101', size: 3, crc: 7, item: { full: file(100), half: file(50) } }] as never, index as never, {
    atlas: async () => picture(64), item: async (name) => picture(Number(name.slice(name.lastIndexOf('/') + 1))), face: async () => { throw new Error('nobody asks the server'); }, decode: async () => picture(1), upload: (id, pixels) => store.upload(id, pixels),
  }, () => {});
  const get = async (face: number) => {
    art.get(face);
    await until(() => art.pending === 0, 'the picture');
    return art.get(face)?.frame.width;
  };
  await get(0);
  assert.equal(await get(1), 20);
  art.retry();
  assert.equal(await get(1), 20, 'there still is no room');
  renderer.room = 1e6;
  art.retry();
  assert.equal(await get(1), 100);
});
