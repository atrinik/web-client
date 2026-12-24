import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { Receive } from '../../src/classic/protocol/commands.ts';
import { decompress, Framer } from '../../src/classic/protocol/framer.ts';
import { PacketReader, PacketWriter, ProtocolError } from '../../src/classic/protocol/packet.ts';

const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

test('writer frames a command with its length', () => {
  assert.deepEqual([...new PacketWriter(3).u32(1085).frame()], [0, 5, 3, 0, 0, 4, 61]);
  assert.deepEqual([...new PacketWriter(7).u8(1).string('é').frame()], [0, 5, 7, 1, 0xc3, 0xa9, 0]);
  assert.throws(() => new PacketWriter(7).string('a\0b'), ProtocolError);
  const long = new PacketWriter(1).string('x'.repeat(0xffff));
  assert.throws(() => long.frame(), ProtocolError);
});

test('reader refuses truncated and trailing data', () => {
  assert.throws(() => new PacketReader(Uint8Array.of(1, 2, 3)).u32(), ProtocolError);
  assert.throws(() => new PacketReader(Uint8Array.of(65)).string(), ProtocolError);
  assert.throws(() => new PacketReader(Uint8Array.of(0)).end(), ProtocolError);
});

test('framer gives the same packets for every chunk size', () => {
  const body = Uint8Array.from({ length: 0x8000 }, (_, i) => i);
  const input = Uint8Array.from([0, 2, 9, 1, 0x80, 0x80, 0x01, 5, ...body, 0, 1, 27]);
  for (const size of [1, 2, 3, 1000, input.length]) {
    const framer = new Framer();
    const packets = [];
    for (let at = 0; at < input.length; at += size) packets.push(...framer.push(input.subarray(at, at + size)));
    assert.deepEqual(packets.map((p) => [p.command, p.body.length]), [[9, 1], [5, 0x8000], [27, 0]]);
    assert.deepEqual(packets[1]!.body, body);
  }
  assert.throws(() => new Framer().push(Uint8Array.of(0, 0)), ProtocolError);
});

test('compressed packets are unwrapped and checked', async () => {
  const text = Uint8Array.from({ length: 5000 }, (_, i) => i % 7);
  const wrap = (command: number, size: number, data: Uint8Array) => ({
    command: Receive.COMPRESSED, body: Uint8Array.from([command, ...u32(size), ...data]),
  });
  const good = await decompress(wrap(Receive.MAP, 5000, deflateSync(text)));
  assert.equal(good.command, Receive.MAP);
  assert.deepEqual(good.body, text);
  await assert.rejects(decompress(wrap(0, 4999, deflateSync(text))), ProtocolError);
  await assert.rejects(decompress(wrap(0, 5001, deflateSync(text))), ProtocolError);
  await assert.rejects(decompress(wrap(0, 0xffffffff, deflateSync(text))), ProtocolError);
  await assert.rejects(decompress(wrap(Receive.COMPRESSED, 5000, deflateSync(text))), ProtocolError);
  await assert.rejects(decompress(wrap(0, 5000, Uint8Array.of(1, 2, 3))));
});
