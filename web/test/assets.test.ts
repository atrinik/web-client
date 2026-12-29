import assert from 'node:assert/strict';
import { test } from 'node:test';
import { framesOf, parseAnimations } from '../src/assets/animations.ts';
import { Art, NO_ART, parseFaces, type ArtIndex, type ArtSource } from '../src/assets/art.ts';
import { Library } from '../src/assets/library.ts';
import { cut } from '../src/assets/pieces.ts';
import { until } from './until.ts';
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
  const [log, uploaded]: [string[], number[]] = [[], []];
  const pixels = { width: 48, height: 23, rgba: new Uint8Array(48 * 23 * 4) };
  const source: ArtSource = {
    atlas: async (file) => (log.push(file), () => pixels),
    face: async (number) => (log.push(`face ${number}`), png),
    decode: async () => pixels,
    upload: (id, { width, height }) => (uploaded.push(id), { id, revision: 1, width, height, digest: '' }) as never,
  };
  const faces = [{ name: 'bug.101', size: 3, crc: assetCrc(png) }, { name: 'a.101', size: 3, crc: assetCrc(png) }, { name: 'b.101', size: 3, crc: assetCrc(png) }];
  let ready = 0;
  return { log, uploaded, find: new Art(faces, index, source, () => (ready += 1), 10), ready: () => ready };
}
const packed = (crc: number): ArtIndex => ({
  ...NO_ART, atlases: [{ file: 'x.png', width: 64, height: 64 }], faces: { 'a.101': [crc, 0, 1, 2, 48, 23], 'b.101': [crc, 0, 9, 9, 48, 23] },
});

test('cuts faces out of the packed art, each into a texture of its own', async () => {
  const { find, log, ready, uploaded } = art(packed(assetCrc(Buffer.from('png'))));
  assert.equal(find.get(1), undefined);
  assert.equal(find.loading(1), true);
  await until(() => find.pending === 0, 'the face');
  assert.equal(ready(), 1);
  find.get(2);
  await until(() => find.pending === 0, 'the face');
  for (const face of [1, 2]) assert.deepEqual(find.get(face)?.frame, { x: 0, y: 0, width: 48, height: 23 });
  assert.deepEqual([log, uploaded], [['x.png'], [1001, 1002]]);
});

test('a face has the pixels of its place in the atlas', async () => {
  const [width, height] = [8, 4];
  const rgba = Uint8Array.from({ length: width * height * 4 }, (_, at) => Math.floor(at / 4));
  const seen: Uint8ClampedArray[] = [];
  const find = new Art([{ name: 'a', size: 1, crc: 7 }], { ...NO_ART, atlases: [{ file: 'x.png', width, height }], faces: { a: [7, 0, 5, 1, 2, 3] } }, {
    atlas: async () => () => ({ width, height, rgba }), face: () => Promise.reject(), decode: () => Promise.reject(), upload: (id, pixels) => (seen.push(pixels.rgba as Uint8ClampedArray), { id }) as never,
  }, () => {}, 10);
  find.get(0);
  await until(() => find.pending === 0, 'the face');
  assert.deepEqual([...seen[0]!].filter((_, at) => at % 4 === 0), [13, 14, 21, 22, 29, 30]);
});

test('many faces at once leave the world time in between, and one that fails does not stop the others', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const names = Array.from({ length: 120 }, (_, at) => `f.${at}`);
  let [turns, uploads] = [0, 0];
  const world = new AbortController();
  const find = new Art(names.map((name) => ({ name, size: 1, crc: 7 })), { ...NO_ART, atlases: [{ file: 'x.png', width: 8, height: 8 }], faces: Object.fromEntries(names.map((name) => [name, [7, 0, 0, 0, 1, 1]])) }, {
    atlas: async () => () => ({ width: 8, height: 8, rgba: new Uint8Array(256) }), face: () => Promise.reject(), decode: () => Promise.reject(),
    upload: (id) => {
      uploads += 1;
      for (const since = performance.now(); performance.now() - since < 1;);
      if (id === 1003) throw new Error('other');
      return { id } as never;
    },
    signal: world.signal,
  }, () => {}, 10);
  names.slice(0, 60).forEach((_, face) => find.get(face));
  let last = 0;
  let most = 0;
  const watch = setInterval(() => { turns += 1; most = Math.max(most, uploads - last); last = uploads; }, 0);
  await until(() => find.pending === 0, 'the faces');
  clearInterval(watch);
  assert.ok(turns >= 5 && most < 30, `${turns} turns, at most ${most} faces in one`);
  assert.deepEqual(names.slice(0, 60).filter((_, face) => !find.get(face)), ['f.3']);
  for (let face = 60; face < 120; face += 1) find.get(face);
  await until(() => uploads > 60, 'some more');
  world.abort();
  const before = uploads;
  await new Promise((done) => { setTimeout(done, 30); });
  assert.ok(before < 119);
  assert.equal(uploads, before, 'no more when the world is left');
});

test('of many atlases only one or two are read before the world goes on', async () => {
  const names = Array.from({ length: 12 }, (_, at) => `f.${at}`);
  let [reads, last, most] = [0, 0, 0];
  const find = new Art(names.map((name) => ({ name, size: 1, crc: 7 })), { ...NO_ART, atlases: names.map((file) => ({ file, width: 8, height: 8 })), faces: Object.fromEntries(names.map((name, at) => [name, [7, at, 0, 0, 1, 1]])) }, {
    atlas: async () => () => {
      reads += 1;
      for (const since = performance.now(); performance.now() - since < 3;);
      return { width: 8, height: 8, rgba: new Uint8Array(256) };
    }, face: () => Promise.reject(), decode: () => Promise.reject(), upload: (id) => ({ id }) as never,
  }, () => {}, 10);
  names.forEach((_, face) => find.get(face));
  const watch = setInterval(() => { [most, last] = [Math.max(most, reads - last), reads]; }, 0);
  await until(() => find.pending === 0, 'the faces');
  clearInterval(watch);
  assert.ok(reads === 12 && most <= 4, `${most} at once`);
});

test('an atlas leaves the memory when nobody needs it, and comes back for another face', async () => {
  let [loads, colors] = [0, 0];
  const names = ['a', 'b', 'c'];
  const find = new Art(names.map((name) => ({ name, size: 1, crc: 7 })), { ...NO_ART, atlases: [{ file: 'x.png', width: 8, height: 8 }], faces: Object.fromEntries(names.map((name) => [name, [7, 0, 0, 0, 1, 1]])) }, {
    atlas: async () => { loads += 1; return () => ({ width: 8, height: 8, rgba: new Uint8Array(256) }); }, face: () => Promise.reject(), decode: () => Promise.reject(),
    upload: (id) => ({ id }) as never, colors: { atlas: () => { colors += 1; } } as never,
  }, () => {}, 40);
  find.get(0);
  await until(() => find.pending === 0, 'the first');
  find.get(1);
  await until(() => find.pending === 0, 'the second');
  assert.equal(loads, 1);
  await new Promise((done) => { setTimeout(done, 200); });
  find.get(0);
  assert.equal(loads, 1, 'nobody needs it for a face that is there');
  find.get(2);
  await until(() => find.pending === 0, 'the third');
  assert.deepEqual([loads, colors], [2, 1], 'its colours stay known');
});

test('an atlas that was there is asked for again after one failure, and one that never came is not', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const names = ['a', 'b', 'c', 'd', 'e', 'f'];
  const loads = [0, 0];
  let isOffline = false;
  const find = new Art(names.map((name) => ({ name, size: 1, crc: 7 })), { ...NO_ART, atlases: [{ file: '0', width: 8, height: 8 }, { file: '1', width: 8, height: 8 }], faces: Object.fromEntries(names.map((name, at) => [name, [7, at < 4 ? 0 : 1, 0, 0, 1, 1]])) }, {
    atlas: async (file) => {
      loads[Number(file)]! += 1;
      if (isOffline || file === '1') throw new Error('gone');
      return () => ({ width: 8, height: 8, rgba: new Uint8Array(256) });
    }, face: () => Promise.reject(new Error('nobody answers')), decode: () => Promise.reject(), upload: (id) => ({ id }) as never,
  }, () => {}, 10);
  const get = async (face: number) => {
    find.get(face);
    await until(() => find.pending === 0, 'an answer');
    await new Promise((done) => { setTimeout(done, 60); });
  };
  await get(0);
  isOffline = true;
  await get(1);
  isOffline = false;
  for (const face of [2, 3, 4, 5]) await get(face);
  assert.deepEqual(names.map((_, face) => find.get(face) !== undefined), [true, false, true, true, false, false]);
  assert.deepEqual(loads, [4, 1]);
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

test('a larger picture is cut into pieces once, each with the front corner of its own tiles', async () => {
  const { find, log } = art(packed(assetCrc(Buffer.from('png'))));
  const parts = [{ first: [0, 0], size: [1, 1] }] as const;
  assert.equal(find.pieces(1, [1, 1], [24, 23], parts), 'loading');
  assert.equal(find.pending, 1);
  await settle();
  assert.deepEqual([find.pieces(1, [1, 1], [24, 23], parts), log, find.pending], [[undefined], ['face 1'], 0], 'the picture is empty');
  assert.equal(find.pieces(99, [1, 1], [24, 23], parts), undefined);
});

test('the outline and the pieces of a face are textures of their own', async () => {
  const { find, uploaded } = art(NO_ART);
  find.get(1);
  find.outline(1);
  find.pieces(1, [1, 1], [24, 23], [{ first: [0, 0], size: [1, 1] }]);
  await settle();
  assert.deepEqual([uploaded.length, new Set(uploaded).size], [3, 3]);
});

test('every pixel of a picture is in the piece whose ground it is over', () => {
  const [width, height] = [96, 48];
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  const parts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => ({ first: [x!, y!] as const, size: [1, 1] as const }));
  const { pixels, pieces } = cut({ width, height, rgba }, [2, 2], [48, 48], parts);
  let seen = 0;
  for (let at = 3; at < pixels.rgba.length; at += 4) if (pixels.rgba[at]) seen += 1;
  assert.equal(seen, width * height, 'none is lost or doubled');
  const at = (part: number, x: number, y: number) => pixels.rgba[(y * pixels.width + part * width + x) * 4 + 3];
  assert.deepEqual([[48, 12], [72, 24], [24, 24], [48, 36]].map(([x, y]) => [0, 1, 2, 3].filter((part) => at(part, x!, y!))), [[0], [1], [2], [3]]);
  const corners = pieces.map((piece, part) => [piece!.frame.x - part * width + piece!.pivot[0], piece!.frame.y + piece!.pivot[1]]);
  assert.deepEqual(corners, [[48, 24], [72, 36], [24, 36], [48, 48]]);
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

test('the new pictures of items come in two sizes, for the world and for windows', async () => {
  const file = (name: string, width: number) => ({ file: `${name}.png`, width, height: width, foot: [width / 2, width - 1] as const });
  const item = { full: file('full', 40), half: file('half', 20) };
  const faces = [{ name: 'dye_pot_woad', size: 0, crc: 0, item }];
  const uploaded: number[] = [];
  const find = new Art(faces, NO_ART, {
    atlas: () => Promise.reject(), face: () => Promise.reject(), decode: () => Promise.reject(),
    item: async (name) => ({ width: name === 'items/full.png' ? 40 : 20, height: 20, rgba: new Uint8Array() }),
    upload: (id) => { uploaded.push(id); return { id } as never; },
  }, () => {});
  assert.equal(find.get(0), undefined);
  await settle();
  const sprite = find.get(0)!;
  assert.deepEqual([sprite.fine, sprite.half?.fine, sprite.frame.width, sprite.half?.frame.width], [{ detail: 2, foot: [20, 39] }, { detail: 1, foot: [10, 19] }, 40, 20]);
  assert.equal(new Set(uploaded).size, 2);
  const library = new Library({} as never, faces, [], NO_ART, async (url) => `blob:${url}`);
  library.picture(0);
  await settle();
  assert.deepEqual(library.picture(0), { url: 'blob:items/full.png', x: 0, y: 0, width: 40, height: 40, isNew: true });
  library.picture(0, true);
  await settle();
  assert.equal(library.picture(0, true)?.url, 'blob:items/half.png');
});

test('the older picture of an item stays if the file of the new one does not come', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const file = (name: string) => ({ file: `${name}.png`, width: 64, height: 64, foot: [32, 32] as const });
  const faces = [{ name: 'axe.101', size: 0, crc: 7, item: { full: file('full'), half: file('half') } }, { name: 'club.101', size: 0, crc: 8 }];
  const index = { ...NO_ART, atlases: [{ file: 'a.png', width: 64, height: 64 }], faces: { 'axe.101': [7, 0, 1, 2, 20, 21], 'club.101': [8, 0, 30, 2, 20, 21] } } as const;
  const find = new Art(faces, index, {
    atlas: async () => () => ({ width: 64, height: 64, rgba: new Uint8Array() }), face: () => Promise.reject(), decode: () => Promise.reject(),
    item: () => Promise.reject(new Error('gone')), upload: (id) => ({ id }) as never,
  }, () => {});
  find.get(1);
  await settle();
  assert.equal(find.get(0), undefined, 'the older one does not show while the new one may come');
  await settle();
  assert.deepEqual([find.get(0)?.frame, find.get(0)?.fine], [{ x: 0, y: 0, width: 20, height: 21 }, undefined]);
  const library = new Library({} as never, faces, [], index, async (url) => { if (url.startsWith('items/')) throw new Error('gone'); return `blob:${url}`; });
  for (const small of [false, true]) {
    for (let k = 0; k < 2; k += 1) { library.picture(0, small); await settle(); }
    assert.deepEqual(library.picture(0, small), { url: 'blob:art/a.png', x: 1, y: 2, width: 20, height: 21 });
  }
});
