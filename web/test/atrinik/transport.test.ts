import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { framed, Messages, offered, TransportSocket, type Transport } from '../../src/atrinik/transport.ts';

const settle = async () => { for (let i = 0; i < 10; i += 1) await setImmediate(); };
const bytes = (length: number, value = 7) => new Uint8Array(length).fill(value);

test('messages come out of a stream however it is cut', () => {
  const messages = [bytes(1), bytes(127, 1), bytes(128, 2), bytes(16_384, 3), bytes(65_536, 4)];
  const all = new Uint8Array(messages.flatMap((message) => [...framed(message)]));
  assert.deepEqual([...framed(bytes(300)).subarray(0, 2)], [0xac, 0x02]);
  for (const size of [1, 2, 3, 129, 1000, all.length]) {
    const [stream, found] = [new Messages(), [] as Uint8Array[]];
    for (let at = 0; at < all.length; at += size) found.push(...stream.take(all.subarray(at, at + size)));
    assert.deepEqual(found, messages);
  }
});

test('a length that no message has is refused before anything is kept', () => {
  for (const wrong of [[0], [0x81, 0x00], [0x81, 0x80, 0x04], [0xff, 0xff, 0xff], [0x80, 0x80, 0x80]]) assert.throws(() => new Messages().take(Uint8Array.from(wrong)), `${wrong}`);
});

test('what the server says about WebTransport is taken only as it should be', () => {
  const hash = 'ab'.repeat(32);
  assert.deepEqual(offered({ webtransport: { certificate_sha256: [hash, hash] } }), [hash, hash]);
  assert.deepEqual(offered({ webtransport: {} }), [], 'every browser knows the certificate');
  for (const info of [undefined, null, 5, {}, { webtransport: null }, { webtransport: { certificate_sha256: 'x' } }, { webtransport: { certificate_sha256: [hash, 'ab'] } }]) assert.equal(offered(info), undefined);
});

/** The other end of a line, as a browser shows it. */
function start({ old = true } = {}) {
  const [down, up, incoming] = [new TransformStream<Uint8Array>(), new TransformStream<Uint8Array>(undefined, undefined, { highWaterMark: 100 }), new TransformStream<Uint8Array>()];
  const streams = { opened: 0 };
  const datagrams: Uint8Array[] = [];
  const held: (() => void)[] = [];
  const outgoing = new WritableStream<Uint8Array>({ write: (data) => new Promise((done) => {
    datagrams.push(data);
    held.push(done);
  }) });
  let ready!: () => void, refuse!: (error: Error) => void;
  const did: string[] = [];
  const line: Transport = {
    ready: new Promise<void>((done, failed) => ([ready, refuse] = [done, failed])), closed: new Promise(() => {}),
    datagrams: { readable: incoming.readable, ...(old ? { writable: outgoing } : { createWritable: () => outgoing }), incomingHighWaterMark: 1 },
    createBidirectionalStream: async () => {
      streams.opened += 1;
      return { readable: down.readable, writable: up.writable };
    },
    close: () => did.push('closed the line'),
  };
  const socket = new TransportSocket(line);
  socket.onopen = () => did.push('open');
  socket.onclose = () => did.push('cut');
  const heard: (number[] | undefined)[] = [];
  socket.onmessage = ({ data }) => heard.push(data === undefined ? undefined : [...new Uint8Array(data as ArrayBuffer)]);
  return { socket, line, did, heard, datagrams, held, streams, ready, refuse, server: down.writable.getWriter(), late: incoming.writable.getWriter(), received: up.readable.getReader() };
}

test('one stream carries what must arrive, and datagrams the rest', async () => {
  for (const old of [true, false]) {
    const { socket, line, did, heard, datagrams, held, streams, ready, server, late, received } = start({ old });
    socket.send(bytes(3));
    ready();
    await settle();
    assert.deepEqual([did, streams.opened, line.datagrams.incomingHighWaterMark], [['open'], 1, 64]);
    socket.send(bytes(2));
    assert.deepEqual([...(await received.read()).value!], [2, 7, 7]);
    void server.write(Uint8Array.from([2, 1, 2, 1]));
    void late.write(Uint8Array.from([9, 9]));
    await settle();
    void server.write(Uint8Array.from([3]));
    await settle();
    assert.deepEqual(heard.toSorted(), [[1, 2], [3], [9, 9]]);
    // While one waits, others are left out: the next holds their steps as well.
    for (const value of [1, 2, 3]) socket.send(bytes(1, value), true);
    await settle();
    held.shift()!();
    await settle();
    socket.send(bytes(1, 4), true);
    await settle();
    assert.deepEqual(datagrams.map(([value]) => value), [1, 4]);
  }
});

test('the end of the stream, or none at all, is the end of the connection', async () => {
  const one = start();
  one.ready();
  await settle();
  void one.server.close();
  await settle();
  assert.deepEqual(one.did, ['open', 'closed the line', 'cut']);
  const two = start();
  two.refuse(new Error('nothing there'));
  await settle();
  assert.deepEqual([two.did, two.streams.opened], [['closed the line', 'cut'], 0]);
});

test('one that was closed says nothing any more', async () => {
  const { socket, did, ready, streams } = start();
  socket.close();
  ready();
  await settle();
  assert.deepEqual([did[0], did.includes('open'), did.includes('cut')], ['closed the line', false, false]);
  assert.ok(streams.opened <= 1);
});

test('a stream that cannot be read is told in place of a message', async () => {
  const { ready, server, heard } = start();
  ready();
  await settle();
  void server.write(Uint8Array.from([1, 5]));
  void server.write(Uint8Array.from([0]));
  await settle();
  assert.deepEqual(heard, [[5], undefined]);
});
