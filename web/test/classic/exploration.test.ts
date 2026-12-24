import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSeen } from '../../src/play/exploration.ts';
import { Exploration } from '../../src/classic/play/exploration.ts';
import { Receive } from '../../src/classic/protocol/commands.ts';
import { PacketWriter } from '../../src/classic/protocol/packet.ts';
import type { Session } from '../../src/classic/session.ts';

const Op = { RESET: 0, BITMAP: 1, PATCH: 2, EMPTY: 3 };
const record = (operation: number, name: string) => new PacketWriter(Receive.REGION_EXPLORATION).u8(operation).string(name);
const body = (packet: PacketWriter) => packet.frame().subarray(3);

function explorer() {
  const sent: string[] = [];
  const session = {
    phase: 'playing',
    command: (packet: PacketWriter) => {
      const frame = Buffer.from(packet.frame());
      assert.deepEqual([frame[2], frame[3], ...frame.subarray(-3)], [25, 0, 0, 0, 0]);
      sent.push(frame.subarray(4, -3).toString());
    },
  };
  return { exploration: new Exploration(session as unknown as Session), take: () => sent.splice(0) };
}

test('what was seen adds up, bit by bit', () => {
  const { exploration } = explorer();
  exploration.receive(body(record(Op.BITMAP, '/a').u16(3).u16(3).u8(0b10).u8(1)));
  exploration.receive(body(record(Op.PATCH, '/a').u16(3).u16(3).u16(1).u16(0).u8(0b1000)));
  const seen = exploration.get('/a')!;
  const all = Array.from({ length: 9 }, (_, at) => isSeen(seen, at % 3, Math.floor(at / 3)));
  assert.deepEqual(all, [false, true, false, true, false, false, false, false, true]);
  assert.equal(isSeen(seen, 3, 0), false);
  exploration.receive(body(record(Op.RESET, 'somebody')));
  assert.equal(exploration.get('/a'), undefined);
});

test('a map of another size starts afresh, and there is an end to maps', () => {
  const { exploration } = explorer();
  exploration.receive(body(record(Op.BITMAP, '/0').u16(2).u16(1).u8(0b10)));
  exploration.receive(body(record(Op.PATCH, '/0').u16(20).u16(1).u16(1).u16(2).u8(1)));
  assert.deepEqual([exploration.get('/0')!.width, ...exploration.get('/0')!.bits], [20, 0, 0, 1]);
  for (let i = 1; i < 10_000; i += 1) exploration.receive(body(record(Op.BITMAP, `/${i}`).u16(1).u16(1).u8(1)));
  assert.throws(() => exploration.receive(body(record(Op.BITMAP, '/more').u16(1).u16(1).u8(1))), /too many/);
});

test('exploration that cannot be is refused', () => {
  const { exploration } = explorer();
  assert.throws(() => exploration.receive(body(record(9, '/a'))), /unknown/);
  assert.throws(() => exploration.receive(body(record(Op.BITMAP, '/a').u16(0).u16(3))), /size/);
  assert.throws(() => exploration.receive(body(record(Op.BITMAP, '/a').u16(257).u16(3))), /size/);
  assert.throws(() => exploration.receive(body(record(Op.BITMAP, '/a').u16(3).u16(3).u8(1))), /ends early/);
  assert.throws(() => exploration.receive(body(record(Op.PATCH, '/a').u16(3).u16(3).u16(1).u16(2).u8(1))), /outside/);
});

test('history is asked for a few maps at a time, and again if no answer comes', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  const tick = () => { now += 125; t.mock.timers.tick(125); };
  const { exploration, take } = explorer();
  exploration.want(['/1', '/2', '/3', '/4', '/5']);
  assert.deepEqual(take(), ['/1', '/2', '/3', '/4']);
  tick();
  assert.deepEqual([take(), exploration.asking.value], [['/5'], true]);
  for (const path of ['/1', '/3', '/4', '/5']) exploration.receive(body(record(Op.EMPTY, path)));
  tick();
  assert.deepEqual(take(), []);
  for (let i = 0; i < 40; i += 1) tick();
  assert.deepEqual(take(), ['/2']);
  exploration.receive(body(record(Op.BITMAP, '/2').u16(1).u16(1).u8(1)));
  // Known by now, but one that only came by itself is still asked for.
  exploration.receive(body(record(Op.BITMAP, '/6').u16(2).u16(1).u8(1)));
  exploration.want(['/2', '/6']);
  assert.deepEqual(take(), ['/6']);
  exploration.receive(body(record(Op.EMPTY, '/6')));
  tick();
  assert.equal(exploration.asking.value, false);
  exploration.want(['/7']);
  assert.deepEqual(take(), ['/7']);
  exploration.stop();
  for (let i = 0; i < 50; i += 1) tick();
  assert.deepEqual(take(), []);
});
