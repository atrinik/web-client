import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { framesOf, parseAnimations } from '../src/assets/animations.ts';
import { Art, NO_ART, parseFaces, type ArtIndex, type ArtSource } from '../src/assets/art.ts';
import { AssetClient } from '../src/classic/assets.ts';
import { assetCrc } from '../src/assets/crc.ts';
import type { StreamHandlers, Transport } from '../src/classic/transport.ts';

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

/** A server's side of asset streams. */
function server(answer: (path: string) => Uint8Array[] | number) {
  let open = 0;
  let most = 0;
  const requests: Uint8Array[] = [];
  const times: number[] = [];
  let lose = (_reason: string) => {};
  const transport: Transport = {
    closed: new Promise((done) => (lose = done)),
    close: () => {},
    open(_kind, handlers: StreamHandlers) {
      most = Math.max(most, (open += 1));
      let request = new Uint8Array();
      let given = false;
      times.push(performance.now());
      return {
        send: (data) => (request = data as Uint8Array<ArrayBuffer>),
        // As the gateway does, it stops counting a stream only once it has ended it.
        reset: () => {
          given = true;
          setTimeout(() => { open -= 1; handlers.end?.(0); }, 10);
        },
        finish() {
          requests.push(request);
          setTimeout(() => {
            const chunks = answer(Buffer.from(request.subarray(0, request.indexOf(0))).toString());
            if (typeof chunks === 'number') { open -= 1; return handlers.end?.(chunks); }
            for (const chunk of chunks) handlers.data(chunk);
            if (given) return;
            open -= 1;
            handlers.end?.();
          }, 1);
        },
      };
    },
  };
  return { client: new AssetClient(transport), requests, times, most: () => most, lose: () => lose('gone') };
}
function file(body: Uint8Array, { status = 0, size = body.length, digest = createHash('sha256').update(body).digest() } = {}) {
  const head = Buffer.alloc(5);
  head[0] = status;
  head.writeUInt32BE(size, 1);
  return Buffer.concat([head, digest, body]);
}

test('fetches a file however it is cut up, three at once', async () => {
  const { client, requests, most } = server((path) => {
    const all = file(Buffer.from(path));
    return [all.subarray(0, 3), all.subarray(3, 40), all.subarray(40)];
  });
  const got = await Promise.all([1, 2, 3, 4, 5, 6, 7].map((face) => client.face(face)));
  assert.deepEqual(got.map((body) => Buffer.from(body).toString()), [1, 2, 3, 4, 5, 6, 7].map((face) => `faces/${face}.png`));
  assert.equal(most(), 3);
  assert.equal(requests[0]!.length, 'faces/1.png'.length + 1 + 4 + 32 + 1);
});

test('unpacks the server\'s text files', async () => {
  const { client } = server(() => [file(deflateSync('hello'))]);
  assert.equal(await client.text('bmaps'), 'hello');
});

test('refuses bad answers and goes on with the next request', async () => {
  const body = Buffer.from('abc');
  const answers: [Uint8Array[] | number, RegExp][] = [
    [5, /ended early/], [[file(body).subarray(0, 39)], /ended early/], [[file(body).subarray(0, 10)], /ended early/],
    [[file(body, { status: 1, size: 0 })], /answered 1/], [[file(body, { size: 60_000 })], /too long/],
    [[file(body, { size: 2 })], /longer than declared/], [[file(body, { digest: Buffer.alloc(32) })], /wrong checksum/],
  ];
  let at = 0;
  const { client } = server(() => answers[at]?.[0] ?? [file(body)]);
  for (const [, reason] of answers) {
    await assert.rejects(client.face(1), reason);
    at += 1;
  }
  assert.equal(Buffer.from(await client.face(1)).toString(), 'abc');
});

test('holds the place of a refused file until the gateway has ended its stream', async () => {
  const { client, most } = server(() => [file(Buffer.from('abc'), { size: 60_000 })]);
  const all = await Promise.allSettled([1, 2, 3, 4, 5, 6, 7, 8].map((face) => client.face(face)));
  assert.ok(all.every(({ status }) => status === 'rejected'));
  assert.equal(most(), 3);
});

test('asks no faster than the server allows', async () => {
  const { client, times } = server((path) => [file(Buffer.from(path))]);
  await Promise.all(Array.from({ length: 120 }, (_, face) => client.face(face)));
  // 200 a second, and a few ahead of that.
  const [first, last] = [times[0]!, times.at(-1)!];
  assert.ok(last - first >= 480, `${last - first} ms`);
});

test('a lost connection ends every request', async () => {
  const { client, lose } = server(() => []);
  const all = [1, 2, 3, 4, 5].map((face) => client.face(face));
  lose();
  for (const each of await Promise.allSettled(all)) assert.equal(each.status, 'rejected');
  await assert.rejects(client.face(6), /disconnected/);
});
