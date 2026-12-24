import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mock, test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { Pieces } from '../../src/atrinik/pieces.ts';

/** Two of the samples of tilewright-world, by their names. */
const [EMPTY, ODD] = ['3b9fb881058745cdd7702205050b4429', 'afeeff4085e2ebd4fa9ba9b9253772ea'];
const DATA = new Map([
  [EMPTY, 'VFdQQwEBAAAAAAAAAA=='],
  [ODD, 'VFdQQwEBAAQEaGlnaANsb3cEdGlueQR2YXN0AQQAAv////////8PAQP/////////DwIEAQAAAAAAAAADBP///////+//AQAA/v8DCAD/////DwECAAD+////DwAA/////w8='],
].map(([name, data]) => [name!, Uint8Array.from(atob(data!), (letter) => letter.charCodeAt(0))]));

// A checksum is made on another thread, which takes as long as it takes. Here it is made at once.
mock.method(crypto.subtle, 'digest', (_: string, data: Uint8Array) => Promise.resolve(Uint8Array.from(createHash('sha256').update(data).digest()).buffer));

function start(answer: (name: string, options: RequestInit, asked: number) => Response | Promise<Response>) {
  const asked: string[] = [];
  const later: { run(): void; milliseconds: number }[] = [];
  let changes = 0;
  const pieces = new Pieces('http://test/v1/pieces/', {
    get: async (url, options) => {
      const name = url.slice('http://test/v1/pieces/'.length);
      asked.push(name);
      return answer(name, options, asked.filter((other) => other === name).length);
    },
    later(run, milliseconds) {
      const entry = { run, milliseconds };
      later.push(entry);
      return () => void later.splice(later.indexOf(entry) >>> 0, 1);
    },
  }, () => (changes += 1));
  const settle = async () => { for (let i = 0; i < 20; i += 1) await setImmediate(); };
  return { pieces, asked, later, settle, changes: () => changes };
}
const good = (name: string) => new Response(DATA.get(name));

test('pieces are fetched in the order wanted, a few at a time, and each once', async (t) => {
  const names = Array.from({ length: 9 }, (_, at) => String(at).repeat(32));
  const waiting: (() => void)[] = [];
  const { pieces, asked, settle } = start(() => new Promise((done) => waiting.push(() => done(new Response('', { status: 404 })))));
  t.after(() => pieces.stop());
  t.mock.method(console, 'warn', () => {});
  pieces.want([...names, names[0]!]);
  await settle();
  assert.deepEqual(asked, names.slice(0, 6));
  waiting[0]!();
  await settle();
  assert.equal(asked.length, 7);
  assert.ok(pieces.settled(names[0]!) && pieces.get(names[0]!) === undefined, 'one that the server does not have is not waited for');
});

test('what arrives is checked against its name, and a damaged copy fetched again', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const caches: unknown[] = [];
  const { pieces, settle, changes } = start((name, { cache }, asked) => {
    caches.push(cache);
    return name === EMPTY && asked === 1 ? good(ODD) : good(EMPTY);
  });
  pieces.want([EMPTY]);
  await settle();
  assert.deepEqual(caches, ['default', 'reload']);
  assert.ok(pieces.get(EMPTY));
  assert.equal(changes(), 1);
  pieces.want([ODD]);
  await settle();
  assert.equal(pieces.get(ODD), undefined, 'something else never counts');
  assert.ok(pieces.settled(ODD));
  assert.equal(pieces.get(EMPTY), undefined, 'and what is not wanted any more is forgotten');
});

test('a busy server is left alone for as long as it says', async () => {
  let busy = true;
  const { pieces, asked, later, settle } = start((name) => (busy ? new Response('', { status: 429, headers: { 'Retry-After': '3' } }) : good(name)));
  pieces.want([EMPTY]);
  await settle();
  pieces.want([EMPTY, ODD]);
  await settle();
  assert.deepEqual([asked.length, later.map(({ milliseconds }) => milliseconds), pieces.settled(EMPTY)], [1, [3000], false]);
  busy = false;
  later.shift()!.run();
  await settle();
  assert.ok(pieces.get(EMPTY) && pieces.get(ODD));
});

test('a failure is tried again with growing pauses, and the world goes on without the piece meanwhile', async (t) => {
  t.mock.method(console, 'warn', () => {});
  let broken = true;
  const { pieces, later, settle } = start((name) => (broken ? Promise.reject(new TypeError('offline')) : good(name)));
  pieces.want([EMPTY]);
  await settle();
  assert.deepEqual([later[0]!.milliseconds, pieces.settled(EMPTY)], [500, false]);
  later.shift()!.run();
  await settle();
  assert.deepEqual([later[0]!.milliseconds, pieces.settled(EMPTY)], [2000, true]);
  broken = false;
  later.shift()!.run();
  await settle();
  assert.ok(pieces.get(EMPTY));
});

test('a new connection has the pieces of the one before', async () => {
  const first = start(good);
  first.pieces.want([EMPTY]);
  await first.settle();
  const second = start(good);
  second.pieces.adopt(first.pieces);
  second.pieces.want([EMPTY]);
  await second.settle();
  assert.deepEqual([second.asked, second.pieces.get(EMPTY) !== undefined], [[], true]);
});

test('nothing is fetched after the end', async () => {
  const { pieces, asked, later, settle } = start(() => new Response('', { status: 429 }));
  pieces.want([EMPTY]);
  await settle();
  pieces.stop();
  pieces.want([ODD]);
  await settle();
  assert.deepEqual([asked.length, later.length], [1, 0]);
});
