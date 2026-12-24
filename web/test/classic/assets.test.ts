import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { AssetClient } from '../../src/classic/assets.ts';
import type { StreamHandlers, Transport } from '../../src/classic/transport.ts';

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
