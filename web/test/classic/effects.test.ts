import assert from 'node:assert/strict';
import { test } from 'node:test';
import { brief, lasting, left } from '../../src/play/effects.ts';
import { onShelf, waits, type Item } from '../../src/play/items.ts';
import { Effects } from '../../src/classic/play/effects.ts';
import { Play } from '../../src/classic/play/play.ts';
import { Receive, Send } from '../../src/classic/protocol/commands.ts';
import { PacketWriter } from '../../src/classic/protocol/packet.ts';
import type { Session } from '../../src/classic/session.ts';

const body = (packet: PacketWriter) => packet.frame().subarray(3);
const change = (kind: number) => new PacketWriter(Receive.PLAYER_STATUS).u8(kind);
const entry = (packet: PacketWriter, key: string, seconds: number, text = '') => packet.string(key).u16(7).string(`the ${key}`).string(text).u32(seconds);

test('effects come whole or one at a time, and keep their places', () => {
  const effects = new Effects();
  const keys = () => effects.now.value.map(({ key }) => key);
  effects.receive(body(entry(entry(change(0).u16(2), 'poison:1', 40), 'food:a', -1, 'Str [b]+2[/b]')), 1000);
  assert.deepEqual(effects.now.value[1], { key: 'food:a', face: 7, name: 'the food:a', text: 'Str +2', ends: undefined, isHarmful: false });
  effects.receive(body(entry(change(1), 'effect:3', 10)), 1000);
  effects.receive(body(entry(change(1), 'poison:1', 60)), 2000);
  assert.deepEqual([keys(), effects.now.value[0]!.ends], [['poison:1', 'food:a', 'effect:3'], 62_000]);
  effects.receive(body(change(2).string('food:a')), 0);
  effects.receive(body(change(2).string('never seen')), 0);
  effects.receive(body(entry(entry(change(0).u16(2), 'new', 5), 'effect:3', 9)), 0);
  assert.deepEqual(keys(), ['effect:3', 'new']);
  effects.receive(body(change(0).u16(0)), 0);
  assert.deepEqual(keys(), []);
});

test('a broken packet changes no effect', () => {
  const effects = new Effects();
  const good = body(entry(entry(change(0).u16(2), 'a', 5), 'b', 5));
  effects.receive(good, 0);
  const before = effects.now.value;
  const broken = [change(3), change(0).u16(49), entry(change(1), '', 5), entry(change(1), 'c', -2), entry(change(1), 'c', 5).u8(0), entry(change(1), 'c'.repeat(65), 5), entry(change(1), 'c', 5, 'x'.repeat(1025)), change(2).string('a'.repeat(65)),
    change(1).string('c').u16(7).string('n'.repeat(129)).string('').u32(5)].map(body);
  for (const packet of [...broken, ...Array.from(good, (_, size) => good.subarray(0, size))]) assert.throws(() => effects.receive(packet, 0));
  assert.equal(effects.now.value, before);
});

test('the time left is counted, and waits at 0', () => {
  const effect = { key: 'poison:1', face: 1, name: '', text: '', ends: 5000, isHarmful: true };
  assert.deepEqual([0, 1, 1000, 4999, 9000].map((now) => left(effect, now)), [5, 5, 4, 1, 0]);
  assert.equal(left({ ...effect, ends: undefined }, 0), undefined);
  assert.deepEqual([0, 99, 100, 125, 7200].map(brief), ['0', '99', '2m', '3m', '2h']);
  assert.deepEqual([undefined, 0, 42, 120, 125].map(lasting), ['until it is cured or ends', 'about to end', '42 s left', '2 min left', '2 min 5 s left']);
  const effects = new Effects();
  for (const key of ['poison:1', 'disease:flu', 'condition:jail', 'effect:1', 'my poison:']) effects.receive(body(entry(change(1), key, 9)), 0);
  assert.deepEqual(effects.now.value.map(({ isHarmful }) => isHarmful), [true, true, true, false, false]);
  assert.deepEqual([15, 105, 114].map((type) => onShelf('all', { type, flags: 0 } as Item)), [true, false, false]);
});

test('spells and skills are used at the target and wait, other things are applied', () => {
  const sent: number[] = [];
  const { items } = new Play({ phase: 'playing', command: (packet: PacketWriter) => sent.push(packet.frame()[2]!) } as unknown as Session, 'Zed');
  const all = [29, 43, 5, 111].map((type) => ({ type, id: type }) as Item);
  for (const item of all) items.use(item);
  assert.deepEqual(sent, [Send.FIRE, Send.FIRE, Send.ITEM_APPLY, Send.ITEM_APPLY]);
  assert.deepEqual(all.map(waits), [true, true, false, false]);
});

test('each start of the cooldown counts, also of the same length', async () => {
  const play = new Play({ phase: 'playing' } as Session, 'Zed');
  const stats = (packet: PacketWriter) => play.receive({ command: Receive.STATS, body: body(packet) });
  const start = () => stats(new PacketWriter(Receive.STATS).u8(36).u32(0x3f90_0000));
  const cooldown = () => play.cooldown.value;
  stats(new PacketWriter(Receive.STATS).u8(12).u8(3));
  assert.equal(cooldown(), undefined);
  start();
  const first = cooldown()!;
  assert.equal(first.seconds, 1.125);
  stats(new PacketWriter(Receive.STATS).u8(12).u8(4));
  assert.equal(cooldown(), first, 'another number does not start it again');
  await new Promise((done) => setTimeout(done, 3));
  start();
  assert.ok(cooldown()!.since > first.since);
  stats(new PacketWriter(Receive.STATS).u8(36).u32(0));
  assert.equal(cooldown(), undefined);
  play.receive({ command: Receive.PLAYER_STATUS, body: body(entry(change(1), 'poison:1', 40)) });
  assert.equal(play.effects.now.value.length, 1);
});
