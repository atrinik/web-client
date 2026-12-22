import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { connectGateway, type SocketLike } from '../src/net/transport.ts';
import { Receive } from '../src/protocol/commands.ts';
import { PacketWriter } from '../src/protocol/packet.ts';
import { Session } from '../src/session.ts';

class FakeSocket implements SocketLike {
  binaryType = '';
  onmessage: SocketLike['onmessage'] = null;
  onclose: SocketLike['onclose'] = null;
  readonly sent: number[][] = [];
  send(data: Uint8Array): void { this.sent.push([...data]); }
  close(_code?: number, reason = ''): void { this.onclose?.({ reason } as CloseEvent); }
  receive(...bytes: number[]): void {
    this.onmessage?.({ data: Uint8Array.from(bytes).buffer } as MessageEvent);
  }
  server(packet: PacketWriter): void { this.receive(2, 0, 1, ...packet.frame()); }
}

async function start() {
  const socket = new FakeSocket();
  const pending = connectGateway('ws://test', () => socket);
  socket.receive(0, 0, 0, 1);
  const events: unknown[][] = [];
  const record = (name: string) => (...args: unknown[]) => void events.push([name, ...args]);
  const session = new Session(await pending, {
    phase: record('phase'), characters: record('characters'), loginFailed: record('failed'),
    playing: record('playing'), message: record('message'), packet: record('packet'), closed: record('closed'),
  });
  const settle = () => new Promise((done) => setTimeout(done, 20));
  return { socket, session, events, settle };
}

const version = () => new PacketWriter(Receive.VERSION).u32(1085);
const policy = (required: number) => new PacketWriter(Receive.ACCESS_POLICY).u8(1).u8(required);
const setup = () => new PacketWriter(Receive.SETUP).u8(0).u8(0).u8(1).u8(17).u8(17).u8(2).string('');
const characters = () => {
  const packet = new PacketWriter(Receive.CHARACTERS).string('zed').string('a').string('').u32(0).u32(0);
  return packet.string('half_elf_male').string('Zed').string('Brynknot').u16(7).u8(3);
};

test('logs in and enters the game, in order across a compressed packet', async () => {
  const { socket, session, events, settle } = await start();
  assert.deepEqual(socket.sent, [[1, 0, 1, 1], [2, 0, 1, 0, 5, 3, 0, 0, 4, 61]]);
  socket.server(version());
  socket.server(policy(0));
  socket.server(setup());
  await settle();
  session.login('zed', 'pw');
  assert.deepEqual(socket.sent.at(-1)!.slice(3), [0, 9, 7, 1, 122, 101, 100, 0, 112, 119, 0]);
  socket.server(characters());
  await settle();
  assert.deepEqual(events.at(-1), ['characters', 'zed', [
    { archetype: 'half_elf_male', name: 'Zed', region: 'Brynknot', animation: 7, level: 3 }]]);
  session.play('Zed');
  const player = new PacketWriter(Receive.PLAYER).u32(1).u32(2).u32(3).string('Zed').frame().subarray(3);
  const wrapped = new PacketWriter(Receive.COMPRESSED).u8(Receive.PLAYER).u32(player.length);
  for (const byte of deflateSync(player)) wrapped.u8(byte);
  socket.server(wrapped);
  socket.server(new PacketWriter(Receive.DRAWINFO).u8(1).string('ffffff').string('Welcome'));
  await settle();
  assert.deepEqual(events.slice(-2), [['playing', 'Zed'], ['message', 'Welcome']]);
  session.close();
  await settle();
  assert.equal(session.phase, 'closed');
});

test('a refused login keeps the session usable', async () => {
  const { socket, session, events, settle } = await start();
  for (const packet of [version(), policy(0), setup()]) socket.server(packet);
  await settle();
  session.login('zed', 'bad');
  socket.server(new PacketWriter(Receive.CHARACTERS));
  await settle();
  assert.deepEqual(events.at(-1), ['failed']);
  session.login('zed', 'good');
});

test('out-of-order and malformed packets end the session with a reason', async () => {
  for (const [packets, reason] of [
    [[setup()], /unexpected packet/],
    [[new PacketWriter(Receive.VERSION).u32(1)], /incompatible/],
    [[version(), policy(2)], /access policy/],
    [[version(), new PacketWriter(Receive.ACCESS_POLICY).u8(1)], /ends early/],
    [[version(), policy(0), new PacketWriter(Receive.SETUP).u8(9)], /setup field/],
  ] as const) {
    const { socket, events, settle } = await start();
    for (const packet of packets) socket.server(packet);
    await settle();
    assert.equal(events.at(-1)![0], 'closed');
    assert.match(String(events.at(-1)![1]), reason);
  }
});

test('an access-protected server waits for the code', async () => {
  const { socket, session, events, settle } = await start();
  socket.server(version());
  socket.server(policy(1));
  await settle();
  assert.deepEqual(events.at(-1), ['phase', 'access']);
  session.sendAccessCode('abcd-efgh-jklm-npqr');
  assert.equal(socket.sent.at(-1)!.length, 3 + 2 + 1 + 1 + 16);
  socket.server(new PacketWriter(Receive.ACCESS_RESULT).u8(1).u8(0));
  await settle();
  assert.equal(session.phase, 'setup');
});

test('a gateway that refuses or breaks the contract is reported', async () => {
  const refused = new FakeSocket();
  const first = connectGateway('ws://test', () => refused);
  refused.close();
  await assert.rejects(first, /could not reach/);
  const wrong = new FakeSocket();
  const second = connectGateway('ws://test', () => wrong);
  wrong.receive(0, 0, 0, 2);
  await assert.rejects(second, /unsupported gateway/);
});

test('the server ending the game stream shows its last message, then the reason', async () => {
  const { socket, events, settle } = await start();
  socket.server(new PacketWriter(Receive.DRAWINFO).u8(1).string('ff0000').string('Incompatible versions'));
  socket.receive(3, 0, 1);
  await settle();
  assert.deepEqual(events, [['message', 'Incompatible versions'], ['closed', 'the server ended the connection']]);
});
