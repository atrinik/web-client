import assert from 'node:assert/strict';
import { test } from 'node:test';
import { framesOf, parseAnimations } from '../src/assets/animations.ts';
import { Art, NO_ART, parseFaces, type ArtIndex, type ArtSource } from '../src/assets/art.ts';
import { assetCrc } from '../src/assets/crc.ts';

test('checksums start at one, unlike an ordinary CRC-32', () => {
  assert.equal(assetCrc(Buffer.from('')), 1);
  assert.notEqual(assetCrc(Buffer.from('123456789')), 0xcbf43926);
});

test('reads the face list and refuses a broken one', () => {
  assert.deepEqual(parseFaces('1f ab bug.101\n20 1 grass.101\n')[1], { size: 32, crc: 1, name: 'grass.101' });
  assert.throws(() => parseFaces('1f ab\n'), /line 1/);
});

test('reads animations and picks a facing', () => {
  const twentyFive = Array.from({ length: 50 }, (_, i) => String(100 + i)).join('\n');
  const all = parseAnimations(`anim one\n5\n6\nmina\nanim turn\nfacings 9\n${'7\n'.repeat(4)}8\n${'7\n'.repeat(4)}mina\nanim walk\nfacings 25\n${twentyFive}\nmina\n`);
  assert.deepEqual(framesOf(all[1], 3, 0), [5, 6]);
  assert.deepEqual(framesOf(all[2], 5, 0), [8]);
  assert.deepEqual(framesOf(all[3], 2, 0), [102, 103]);
  assert.deepEqual(framesOf(all[3], 2, 1), [118, 119]);
  assert.deepEqual(framesOf(all[3], 2, 3), [134, 135]);
  assert.deepEqual(framesOf(all[3], 1, 0), framesOf(all[3], 5, 0), 'no direction faces the viewer');
  assert.deepEqual(framesOf(all[0], 1, 0), []);
  for (const bad of ['5\n', 'anim a\nmina\n', 'anim a\nfacings 9\n1\nmina\n', 'anim a\n1\n', 'anim a\nx\nmina\n']) {
    assert.throws(() => parseAnimations(bad), Error, bad);
  }
});

const settle = () => new Promise((done) => setTimeout(done, 5));

function art(index: ArtIndex, png = Buffer.from('png')) {
  const log: string[] = [];
  const pixels = { width: 48, height: 23, rgba: new Uint8Array(48 * 23 * 4) };
  const source: ArtSource = {
    atlas: async (file) => (log.push(file), pixels),
    face: async (number) => (log.push(`face ${number}`), png),
    decode: async () => pixels,
    upload: (id, { width, height }) => ({ id, revision: 1, width, height, digest: '' }) as never,
  };
  const faces = [{ name: 'bug.101', size: 3, crc: assetCrc(png) }, { name: 'a.101', size: 3, crc: assetCrc(png) }, { name: 'b.101', size: 3, crc: assetCrc(png) }];
  let ready = 0;
  return { log, find: new Art(faces, index, source, () => (ready += 1)), ready: () => ready };
}
const packed = (crc: number): ArtIndex => ({
  ...NO_ART, atlases: [{ file: 'x.png', width: 64, height: 64 }], faces: { 'a.101': [crc, 0, 1, 2, 48, 23], 'b.101': [crc, 0, 9, 9, 48, 23] },
});

test('takes faces from the packed art, the second one at once', async () => {
  const { find, log, ready } = art(packed(assetCrc(Buffer.from('png'))));
  assert.equal(find.get(1), undefined);
  assert.equal(find.loading(1), true);
  await settle();
  assert.equal(ready(), 1);
  assert.deepEqual(find.get(1)?.frame, { x: 1, y: 2, width: 48, height: 23 });
  assert.deepEqual(find.get(2)?.frame, { x: 9, y: 9, width: 48, height: 23 });
  assert.deepEqual(log, ['x.png']);
});

test('asks the server for faces that are missing or another file', async () => {
  for (const index of [NO_ART, packed(5)]) {
    const { find, log } = art(index);
    find.get(1);
    await settle();
    assert.deepEqual(log, ['face 1']);
    assert.equal(find.get(1)?.texture.id, 1001);
  }
  const { find } = art(NO_ART);
  assert.equal(find.get(99), undefined);
  assert.equal(find.loading(99), false);
});

test('outlines come from the server\'s own file, once, also for packed faces', async () => {
  const { find, log } = art(packed(assetCrc(Buffer.from('png'))));
  assert.equal(find.outline(1), undefined);
  assert.equal(find.outline(1), undefined, 'on its way');
  await settle();
  assert.deepEqual(log, ['face 1']);
  assert.deepEqual(find.outline(1)?.sprite.frame, { x: 0, y: 0, width: 52, height: 27 });
  assert.equal(find.outline(99), undefined);
});

test('refuses a face that is not the listed file', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { find } = art(NO_ART);
  const other = new Art([{ name: 'a', size: 9, crc: 9 }], NO_ART, {
    atlas: () => Promise.reject(), face: async () => Buffer.from('png'), decode: () => Promise.reject(new Error('decoded')), upload: () => assert.fail(),
  }, () => {});
  other.get(0);
  await settle();
  assert.equal(other.get(0), undefined);
  assert.equal(find.loading(0), false);
});
