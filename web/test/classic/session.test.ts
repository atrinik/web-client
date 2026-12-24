import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { deflateSync } from 'node:zlib';
import { Receive } from '../../src/classic/protocol/commands.ts';
import { PacketWriter } from '../../src/classic/protocol/packet.ts';
import { Session, VIEW_SIZE } from '../../src/classic/session.ts';
import { connectGateway, gatewayUrl, type SocketLike } from '../../src/classic/transport.ts';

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

async function start(t: TestContext) {
  const socket = new FakeSocket();
  const pending = connectGateway('ws://test', () => socket);
  socket.receive(0, 0, 0, 1);
  const events: unknown[][] = [];
  const record = (name: string) => (...args: unknown[]) => void events.push([name, ...args]);
  const session = new Session(await pending, {
    phase: record('phase'), characters: record('characters'), loginFailed: record('failed'),
    playing: record('playing'), message: record('message'), packet: record('packet'), closed: record('closed'),
  });
  t.after(() => session.close()); // a live keepalive timer would keep Node running
  /** Waits until this many events have arrived. */
  const settle = async (count: number) => {
    for (let i = 0; events.length < count && i < 500; i++) await new Promise((done) => setTimeout(done, 10));
    assert.equal(events.length, count, JSON.stringify(events));
  };
  return { socket, session, events, settle };
}

const version = () => new PacketWriter(Receive.VERSION).u32(1085);
const policy = (required: number) => new PacketWriter(Receive.ACCESS_POLICY).u8(1).u8(required);
const setup = () => new PacketWriter(Receive.SETUP).u8(0).u8(0).u8(1).u8(VIEW_SIZE).u8(VIEW_SIZE).u8(2).string('');
const characters = () => {
  const packet = new PacketWriter(Receive.CHARACTERS).string('zed').string('a').string('').u32(0).u32(0);
  return packet.string('half_elf_male').string('Zed').string('Brynknot').u16(7).u8(3);
};

test('logs in and enters the game, in order across a compressed packet', async (t) => {
  const { socket, session, events, settle } = await start(t);
  assert.deepEqual(socket.sent, [[1, 0, 1, 1], [2, 0, 1, 0, 5, 3, 0, 0, 4, 61]]);
  socket.server(version());
  socket.server(policy(0));
  socket.server(setup());
  await settle(3);
  session.login('zed', 'pw');
  assert.deepEqual(socket.sent.at(-1)!.slice(3), [0, 9, 7, 1, 122, 101, 100, 0, 112, 119, 0]);
  socket.server(characters());
  await settle(5);
  assert.deepEqual(events.at(-1), ['characters', 'zed', [
    { archetype: 'half_elf_male', name: 'Zed', region: 'Brynknot', animation: 7, level: 3 }]]);
  session.play('Zed');
  const player = new PacketWriter(Receive.PLAYER).u32(1).u32(2).u32(3).string('Zed').frame().subarray(3);
  const wrapped = new PacketWriter(Receive.COMPRESSED).u8(Receive.PLAYER).u32(player.length);
  for (const byte of deflateSync(player)) wrapped.u8(byte);
  socket.server(wrapped);
  socket.server(new PacketWriter(Receive.DRAWINFO).u8(1).string('ffffff').string('Welcome'));
  await settle(9);
  assert.deepEqual(events.slice(-2), [['playing', { id: 1, weight: 2, name: 'Zed' }], ['message', { kind: 1, color: 'ffffff', text: 'Welcome' }]]);
  session.close();
  await settle(10);
  assert.equal(session.phase, 'closed');
});

test('a refused login keeps the session usable', async (t) => {
  const { socket, session, events, settle } = await start(t);
  for (const packet of [version(), policy(0), setup()]) socket.server(packet);
  await settle(3);
  session.login('zed', 'bad');
  socket.server(new PacketWriter(Receive.CHARACTERS));
  await settle(4);
  assert.deepEqual(events.at(-1), ['failed']);
  session.login('zed', 'good');
});

test('out-of-order and malformed packets end the session with a reason', async (t) => {
  for (const [packets, reason, count] of [
    [[setup()], /unexpected packet/, 1],
    [[new PacketWriter(Receive.VERSION).u32(1)], /incompatible/, 1],
    [[version(), policy(2)], /access policy/, 2],
    [[version(), new PacketWriter(Receive.ACCESS_POLICY).u8(1)], /ends early/, 2],
    [[version(), policy(0), new PacketWriter(Receive.SETUP).u8(9)], /setup field/, 3],
  ] as const) {
    const { socket, events, settle } = await start(t);
    for (const packet of packets) socket.server(packet);
    await settle(count);
    assert.equal(events.at(-1)![0], 'closed');
    assert.match(String(events.at(-1)![1]), reason);
  }
});

test('an access-protected server waits for the code', async (t) => {
  const { socket, session, events, settle } = await start(t);
  socket.server(version());
  socket.server(policy(1));
  await settle(2);
  assert.deepEqual(events.at(-1), ['phase', 'access']);
  assert.throws(() => session.sendAccessCode('abcd-efgh-ijkl-mnop'), /invalid access code/);
  session.sendAccessCode('abcd-efgh-jkmn-pqrs');
  assert.equal(socket.sent.at(-1)!.length, 3 + 2 + 1 + 1 + 16);
  socket.server(new PacketWriter(Receive.ACCESS_RESULT).u8(1).u8(0));
  await settle(3);
  assert.equal(session.phase, 'setup');
});

test('a gateway that never answers is given up', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const silent = connectGateway('ws://test', () => Object.assign(new FakeSocket(), { close() {} }));
  t.mock.timers.tick(15_000);
  await assert.rejects(silent, /did not answer/);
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

test('the server ending the game stream shows its last message, then the reason', async (t) => {
  const { socket, events, settle } = await start(t);
  socket.server(new PacketWriter(Receive.DRAWINFO).u8(1).string('ff0000').string('Incompatible versions'));
  socket.receive(3, 0, 1);
  await settle(2);
  assert.deepEqual(events, [['message', { kind: 1, color: 'ff0000', text: 'Incompatible versions' }], ['closed', 'the server ended the connection', 'server']]);
});

test('knows whether the server gives whole maps', async (t) => {
  for (const [bits, offered] of [[undefined, false], [3, false], [7, true]] as const) {
    const { socket, session, settle } = await start(t);
    const answer = setup();
    if (bits !== undefined) answer.u8(4).u8(bits);
    for (const packet of [version(), policy(0), answer]) socket.server(packet);
    await settle(3);
    assert.deepEqual([session.phase, session.mapPieces], ['account', offered]);
  }
});

test('gateway addresses follow the page', () => {
  assert.equal(gatewayUrl('/v1/connect', 'https://play.example/x?y'), 'wss://play.example/v1/connect');
  assert.equal(gatewayUrl('/v1/connect', 'http://127.0.0.1:5173/'), 'ws://127.0.0.1:5173/v1/connect');
  assert.equal(gatewayUrl('wss://other.example/v1/connect', 'https://play.example/'), 'wss://other.example/v1/connect');
  assert.throws(() => gatewayUrl('javascript:1', 'https://play.example/'), /invalid/);
});
