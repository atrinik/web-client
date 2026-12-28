import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Art, NO_ART } from '../src/assets/art.ts';
import type { Pixels } from '../src/assets/art.ts';
import { assetCrc } from '../src/assets/crc.ts';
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
    remove: ({ id }: { readonly id: number }) => { assert.ok(held.delete(id)); },
  };
  return it;
}

test('a full store refuses large pictures, has room for little ones, and tells when to try again', async () => {
  const renderer = small(650_000);
  let again = 0;
  const store = new Store(renderer, () => { again += 1; }, 20);
  store.upload(1, picture(100));
  store.upload(2, picture(100));
  assert.throws(() => store.upload(3, picture(150)), NoRoom);
  renderer.room = renderer.used();
  assert.throws(() => store.upload(3, picture(100)), NoRoom);
  assert.ok(store.upload(4, picture(20)), 'a little one takes what was kept for it');
  assert.equal(again, 0);
  await until(() => again > 0, 'another try');
  await new Promise((done) => { setTimeout(done, 50); });
  assert.equal(again, 1, 'once for all of them');
  renderer.room = 1_000_000;
  store.upload(3, picture(100));
  assert.ok(renderer.held.size === 6, 'room is kept again');
  assert.throws(() => store.upload(5, picture(600)), NoRoom);
  renderer.room = 0;
  for (let id = 10; id < 1000; id += 1) assert.ok(store.clear(id, picture(8, 90)), 'one more kind of creature always has its clear picture');
  store.stop();
  await new Promise((done) => { setTimeout(done, 50); });
  assert.equal(again, 1, 'not after the end');
});

test('other mistakes stay what they are', () => {
  const store = new Store({ ...small(1e9), upload: (id) => { if (id < 9) throw new Error('other'); return {} as never; } }, () => {});
  assert.throws(() => store.upload(1, picture(4)), (error: Error) => !(error instanceof NoRoom) && error.message === 'other');
});

test('a face of an atlas without room comes by itself if there is room for that', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const store = new Store(small(256 * 256 * 4 + 8000), () => {}, 1e6);
  const index = { ...NO_ART, atlases: [{ file: 'x.png', width: 64, height: 64 }], faces: { 'b.101': [7, 0, 1, 2, 48, 23] as const } };
  const art = new Art([{ name: 'b.101', size: 3, crc: 7 }], index as never, { atlas: async () => picture(64), face: async () => { throw new Error('nobody asks the server'); }, decode: async () => picture(1), upload: (id, pixels) => store.upload(id, pixels) }, () => {});
  art.get(0);
  await until(() => art.pending === 0, 'the face');
  assert.deepEqual([art.get(0)?.frame.width, art.get(0)?.frame.x], [48, 0]);
  store.stop();
});

test('a face without room is there later, and until then nothing takes it for lost', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const renderer = small(256 * 256 * 4);
  const store = new Store(renderer, () => {}, 1e6);
  const png = Buffer.from('png');
  let [asked, atlases] = [0, 0];
  const index = { ...NO_ART, atlases: [{ file: 'x.png', width: 64, height: 64 }], faces: { 'b.101': [assetCrc(png), 0, 1, 2, 48, 23] as const } };
  const art = new Art([{ name: 'a.101', size: 3, crc: assetCrc(png) }, { name: 'b.101', size: 3, crc: assetCrc(png) }], index as never, {
    atlas: async () => { atlases += 1; return picture(64); }, face: async () => { asked += 1; return png; }, decode: async () => picture(48, 23), upload: (id, pixels) => store.upload(id, pixels),
  }, () => {});
  for (const face of [0, 1]) art.get(face);
  assert.equal(art.outline(0), undefined);
  await until(() => art.pending === 0, 'the faces');
  assert.deepEqual([art.get(0), art.get(1), art.loading(0), art.loading(1)], [undefined, undefined, true, true]);
  const before = asked;
  art.get(0);
  assert.equal(asked, before, 'it is not asked for with every picture of the world');
  renderer.room = 1e6;
  art.retry();
  for (const face of [0, 1]) art.get(face);
  await until(() => art.pending === 0, 'the faces');
  assert.ok(art.get(0) && art.get(1));
  assert.equal(atlases, 1, 'its pixels were kept');
  art.outline(0);
  await until(() => art.outline(0) !== undefined, 'the outline');
  store.stop();
});
