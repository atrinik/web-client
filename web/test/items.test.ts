import assert from 'node:assert/strict';
import { test } from 'node:test';
import { facts, Flag, GROUND, Items, onShelf, Type, verb, weigh, type Item } from '../src/play/items.ts';
import { Receive, Send } from '../src/protocol/commands.ts';
import { PacketWriter } from '../src/protocol/packet.ts';
import type { Session } from '../src/session.ts';

const ME = 77;
const body = (packet: PacketWriter) => packet.frame().subarray(3);
interface Shape { name?: string; flags?: number; weight?: number; count?: number; type?: number; quality?: number }

function write(packet: PacketWriter, id: number, place: number, { name = `thing ${id}`, flags = 0, weight = 1000, count = 0, type = 15, quality = 100 }: Shape = {}): void {
  packet.u32(id);
  if (id === 0) packet.u8(flags);
  packet.u32(flags).u32(weight).u16(9).u8(0);
  if (place !== GROUND) {
    packet.u8(type).u8(0).u8(quality);
    if (quality !== 255) packet.u8(90).u8(3).u32(0);
  }
  packet.string(name).u16(0).u8(0).u32(count);
  if (type === Type.SPELL) packet.u16(12).u32(1).u32(2).string('Burns [b]things[/b].');
  packet.string('').u8(0);
}

/** An ITEM packet that replaces the list of `emptied`, or adds to one. */
function list(place: number, items: readonly (readonly [number, Shape?])[], emptied: number | undefined = place, append = true): Uint8Array {
  const packet = new PacketWriter(Receive.ITEM);
  if (emptied === undefined) packet.u8(0);
  else packet.u8(1).u32(emptied);
  packet.u32(place).u8(append ? 1 : 0);
  for (const [id, shape] of items) write(packet, id, place, shape);
  return body(packet);
}

function belongings() {
  const [sent, notes]: [number[][], string[]] = [[], []];
  const session = { phase: 'playing', command: (packet: PacketWriter) => sent.push([...packet.frame().subarray(2)]) } as unknown as Session;
  const items = new Items(session, () => ME, (text) => notes.push(text));
  return { items, notes, take: () => sent.splice(0), ids: (place: number) => items.in(place).map(({ id }) => id) };
}

test('lists come whole or one item at a time, and an item is in one place only', () => {
  const { items, ids } = belongings();
  items.receive(list(ME, [[1], [2, { count: 5, quality: 255 }]]));
  items.receive(list(GROUND, [[3], [4]]));
  assert.deepEqual([ids(ME), ids(GROUND)], [[1, 2], [3, 4]]);
  assert.deepEqual([items.get(1)!.quality, items.get(2)!.quality, items.get(2)!.count, items.get(1)!.count], [100, undefined, 5, 1]);
  items.receive(body((() => { const packet = new PacketWriter(Receive.ITEM).u8(0).u32(ME).u8(0); write(packet, 3, ME); return packet; })()));
  assert.deepEqual([ids(ME), ids(GROUND)], [[3, 1, 2], [4]]);
  items.receive(list(GROUND, []));
  assert.deepEqual([ids(GROUND), items.get(4)], [[], undefined]);
  assert.throws(() => items.receive(Uint8Array.of(1, 0, 0)), /ends early/);
  assert.deepEqual(ids(ME), [3, 1, 2], 'a broken packet changes nothing');
});

test('an open chest on the ground keeps its contents when the ground is listed again', () => {
  const { items, ids } = belongings();
  items.receive(list(GROUND, [[10], [11]]));
  items.receive(list(10, [[20], [21]]));
  items.receive(list(GROUND, [[10, { flags: 32 }], [11]]));
  assert.deepEqual([items.open?.id, ids(10)], [10, [20, 21]]);
  items.receive(body(new PacketWriter(Receive.ITEM).u8(1).u32(10)));
  assert.deepEqual([items.open, items.get(20), ids(GROUND)], [undefined, undefined, [10, 11]]);
  items.receive(list(10, []));
  assert.deepEqual([items.open?.id, ids(10)], [10, []], 'open and empty');
  items.receive(list(GROUND, [[11]]));
  assert.equal(items.open, undefined, 'the player walked away');
});

test('the ground has pages, and other rows without a number are left out', () => {
  const { items, take, ids } = belongings();
  items.receive(list(GROUND, [[0, { flags: 1 }], [5], [0, { flags: 2 }]]));
  assert.deepEqual([ids(GROUND), items.now.value.next, items.now.value.previous], [[5], true, false]);
  items.page(true);
  assert.deepEqual(take(), [[Send.ITEM_APPLY, 0, 0, 0, 0, 2]]);
  items.receive(list(GROUND, [[0, { flags: 3 }], [6]]));
  assert.deepEqual([ids(GROUND), items.now.value.next, items.now.value.previous], [[6], false, true]);
});

test('changes reach known items only', () => {
  const { items, ids } = belongings();
  items.receive(list(ME, [[1], [2, { type: Type.SPELL }]]));
  assert.deepEqual([items.get(2)!.cost, items.get(2)!.text], [12, 'Burns things.']);
  items.update(body(new PacketWriter(Receive.ITEM_UPDATE).u16(2 | 4 | 16 | 128).u32(1).u32(Flag.WORN).u32(50).string('swords').u32(3)));
  const { name, count, flags, weight, quality } = items.get(1)!;
  assert.deepEqual([name, count, flags, weight, quality], ['swords', 3, Flag.WORN, 50, 100]);
  items.update(body(new PacketWriter(Receive.ITEM_UPDATE).u16(4).u32(ME).u32(81_000)));
  items.update(body(new PacketWriter(Receive.ITEM_UPDATE).u16(1).u32(1).u32(999)));
  assert.deepEqual([ids(ME), items.get(1)], [[2], undefined], 'moved out of sight');
  items.delete(body(new PacketWriter(Receive.ITEM_DELETE).u32(2).u32(3)));
  assert.deepEqual(ids(ME), []);
});

test('a locked item is not dropped, and moving says how many', () => {
  const { items, take, notes } = belongings();
  items.receive(list(ME, [[1, { flags: Flag.LOCKED, name: 'sword' }], [2, { count: 9 }]]));
  items.move(items.get(1)!, GROUND);
  assert.deepEqual([take(), notes.length], [[], 1]);
  items.move(items.get(1)!, 500);
  items.move(items.get(2)!, GROUND, 4);
  items.take(items.get(2)!);
  assert.deepEqual(take(), [
    [Send.ITEM_MOVE, 0, 0, 1, 244, 0, 0, 0, 1, 0, 0, 0, 0],
    [Send.ITEM_MOVE, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 4],
    [Send.ITEM_MOVE, 0, 0, 0, ME, 0, 0, 0, 2, 0, 0, 0, 0],
  ]);
});

test('spells are cast and other things applied; the mark ends when the item leaves', () => {
  const { items, take } = belongings();
  items.receive(list(ME, [[1], [2, { type: Type.SPELL }]]));
  items.use(items.get(1)!);
  items.use(items.get(2)!);
  assert.deepEqual(take(), [[Send.ITEM_APPLY, 0, 0, 0, 1], [Send.FIRE, 0, 0, 0, 0, 2, 0, 0, 0, 0]]);
  items.mark(items.get(1)!);
  assert.equal(items.marked.value, 1);
  items.delete(body(new PacketWriter(Receive.ITEM_DELETE).u32(1)));
  assert.equal(items.marked.value, undefined);
});

test('quick slots count from 0 when read and from 1 when written', () => {
  const { items, take } = belongings();
  items.receiveQuick(body(new PacketWriter(Receive.QUICKSLOT).u8(0).u32(1).u8(7).u32(2).u8(3).u32(0)));
  assert.deepEqual([...items.quick.value], [[0, 1], [7, 2]]);
  items.assign(2, 1);
  assert.deepEqual([...items.quick.value], [[7, 2], [2, 1]]);
  assert.deepEqual(take(), [[Send.QUICKSLOT, 1, 0, 0, 0, 0], [Send.QUICKSLOT, 3, 0, 0, 0, 1]]);
  items.assign(7);
  assert.deepEqual([...items.quick.value], [[2, 1]]);
  assert.deepEqual(take(), [[Send.QUICKSLOT, 8, 0, 0, 0, 0]]);
});

test('items are sorted and described', () => {
  const item = (rest: Partial<Item>): Item => ({ id: 1, place: ME, flags: 0, weight: 250, face: 0, name: 'x', count: 2, type: 15, level: 0, cost: 0, text: '', ...rest });
  assert.deepEqual(['all', 'worn', 'food', 'magic'].map((shelf) => onShelf(shelf as 'all', item({ type: 6, flags: Flag.WORN }))), [true, true, true, false]);
  assert.equal(onShelf('all', item({ type: Type.FORCE })), false);
  assert.equal(verb(item({ type: 16, flags: Flag.WORN })), 'Take off');
  assert.deepEqual([verb(item({ type: Type.CONTAINER })), verb(item({ type: Type.CONTAINER, flags: Flag.WORN })), verb(item({ type: Type.CONTAINER }), true)], ['Ready', 'Open', 'Close']);
  assert.deepEqual(facts(item({ quality: 90, condition: 80, level: 4, flags: Flag.CURSED })), ['0.5 kg', 'quality 90', 'condition 80', 'needs level 4', 'cursed']);
  assert.equal(weigh([item({}), item({ count: 1, weight: 1 })]), 501);
});
