import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aim, facts, Flag, GROUND, hindered, type Item, onShelf, price, sorted, Type, verb, weigh } from '../../src/play/items.ts';
import { Stat } from '../../src/play/stats.ts';
import { onSecond } from '../../src/ui/twice.ts';
import { blank, Items } from '../../src/classic/play/items.ts';
import { Play } from '../../src/classic/play/play.ts';
import { Receive, Send } from '../../src/classic/protocol/commands.ts';
import { PacketWriter } from '../../src/classic/protocol/packet.ts';
import type { Session } from '../../src/classic/session.ts';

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
  const items = new Items(session, () => ME, (text) => notes.push(text), ({ id }) => session.command(new PacketWriter(Send.FIRE).u8(0).u32(id).u32(0)));
  return { session, items, notes, take: () => sent.splice(0), ids: (place: number) => items.in(place).map(({ id }) => id) };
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
  const whole = list(ME, [[8], [9]]);
  for (let size = 1; size < whole.length; size += 1) {
    try { items.receive(whole.subarray(0, size)); } catch { continue; }
    assert.ok([5, 10, 10 + (whole.length - 10) / 2].includes(size), `${size} bytes are no packet`);
    items.receive(list(ME, [[3], [1], [2]]));
  }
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

test('a chest stays open while the player looks at another page of the ground', () => {
  const { items, ids } = belongings();
  items.receive(list(GROUND, [[10], [0, { flags: 2 }]]));
  items.receive(list(10, [[20]]));
  items.receive(list(GROUND, [[0, { flags: 3 }], [11]]));
  assert.deepEqual([items.open?.id, ids(10), ids(GROUND)], [10, [20], [11]]);
  items.receive(body(new PacketWriter(Receive.ITEM).u8(1).u32(10)));
  assert.equal(items.open, undefined);
  assert.equal(items.get(10), undefined, 'and is forgotten with it');
});

test('spells and skills are used by name, and the quick slots only with what is carried', () => {
  const { items, take, session } = belongings();
  const play = new Play(session, 'Zed');
  play.self.value = { id: ME, weight: 0, name: 'Zed' };
  play.receive({ command: Receive.ITEM, body: list(ME, [[1, { type: Type.SPELL, name: 'fire storm' }], [2, { type: Type.SPELL, name: 'Fire' }]]) });
  for (const typed of ['/cast fire', '/cast FIRE  st', '/cast ice', '/use_skill fire']) play.say(typed);
  assert.deepEqual(take().map((sent) => [sent[0], sent[5]]), [[Send.FIRE, 2], [Send.FIRE, 1]]);
  assert.equal(play.lines.value.length, 2);
  items.receive(list(ME, [[1]]));
  items.receiveQuick(body(new PacketWriter(Receive.QUICKSLOT).u8(0).u32(1)));
  assert.equal(items.inSlot(0)?.id, 1);
  items.receive(list(GROUND, [[1]]));
  assert.equal(items.inSlot(0), undefined);
  play.items.mark(play.items.get(1)!);
  const said = (kind: number) => play.message({ kind, color: 'ffffff', text: 'Marked item thing 1.' } as Parameters<Play['message']>[0]);
  said(3);
  assert.equal(play.items.marked.value, undefined, 'only the game itself says so');
  said(2);
  assert.equal(play.items.marked.value, 1);
});

test('the second click counts where the first was, whatever lies there', () => {
  const page = new EventTarget();
  let runs = 0;
  const click = (timeStamp: number, clientX = 5, detail = 1) => ({ clientX, clientY: 5, detail, timeStamp }) as MouseEvent;
  const again = (time: number, x = 5) => {
    const event = new Event('click', { cancelable: true });
    Object.defineProperties(event, { timeStamp: { value: time }, clientX: { value: x }, clientY: { value: 5 } });
    page.dispatchEvent(event);
    return event.defaultPrevented;
  };
  onSecond(click(0), () => (runs += 1), page);
  assert.deepEqual([again(300), again(400), runs], [true, false, 1]);
  onSecond(click(1000), () => (runs += 1), page);
  assert.deepEqual([again(1600), again(1700), runs], [false, false, 1], 'too late');
  onSecond(click(2000), () => (runs += 1), page);
  assert.deepEqual([again(2100, 30), runs], [false, 1], 'elsewhere');
  onSecond(click(3000, 5, 0), () => (runs += 1), page);
  assert.deepEqual([again(3100), runs], [false, 1], 'by the keyboard');
  onSecond({ ...click(4000), pointerType: 'touch' } as PointerEvent, () => (runs += 1), page);
  assert.deepEqual([again(4100, 25), runs], [true, 2], 'a finger is less exact');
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
  items.receive(list(GROUND, [[500]]));
  items.move(items.get(1)!, 500);
  assert.deepEqual([take(), notes.length], [[], 2], 'nor put into a chest on the ground');
  items.receive(list(GROUND, []));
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
  assert.equal(items.marked.value, undefined, 'not yet told');
  items.told('Marked item thing 1.');
  assert.equal(items.marked.value, 1);
  items.mark(items.get(1)!);
  items.told('Unmarked item thing 1.');
  assert.equal(items.marked.value, undefined);
  items.mark(items.get(1)!);
  items.told('Marked item thing 1.');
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

test('a slot empties with its item, and takes the same again', () => {
  const { items, take } = belongings();
  const potion = { type: 5, name: 'potion' };
  const ELSEWHERE = 999;
  items.receive(list(ME, [[1, potion], [2, { type: 6, name: 'apple' }]]));
  items.receiveQuick(body(new PacketWriter(Receive.QUICKSLOT).u8(3).u32(1).u8(9).u32(2)));
  items.delete(body(new PacketWriter(Receive.ITEM_DELETE).u32(1)));
  assert.deepEqual([...items.quick.value], [[9, 2]]);
  items.receive(list(ME, [[5, { type: 5, name: 'other potion' }]], ELSEWHERE));
  assert.deepEqual([[...items.quick.value], take()], [[[9, 2]], []]);
  items.receive(list(ME, [[6, potion]], ELSEWHERE));
  assert.deepEqual([[...items.quick.value], take()], [[[9, 2], [3, 6]], [[Send.QUICKSLOT, 4, 0, 0, 0, 6]]]);
  items.delete(body(new PacketWriter(Receive.ITEM_DELETE).u32(6)));
  items.assign(3);
  take();
  items.receive(list(ME, [[7, potion]], ELSEWHERE));
  assert.deepEqual([[...items.quick.value], take()], [[[9, 2]], []], 'a slot that the player emptied stays empty');
});

test('a slot knows the same thing in another number, and what is taken out stays out', () => {
  const { items } = belongings();
  const pile = (id: number, count: number, name: string) => items.receive(list(ME, [[id, { type: 5, name, count }]], 999));
  const gone = (id: number) => items.delete(body(new PacketWriter(Receive.ITEM_DELETE).u32(id)));
  pile(1, 1, 'potion of healing');
  items.assign(2, 1);
  gone(1);
  pile(2, 3, 'potions of healing');
  assert.deepEqual([...items.quick.value], [[2, 2]]);
  gone(2);
  pile(3, 1, 'potion of healing');
  assert.deepEqual([...items.quick.value], [[2, 3]]);
  // The same in two slots: one runs out, and the player empties the other.
  gone(3);
  items.quick.value = new Map();
  items.assign(6, 0);
  pile(4, 1, 'potion of cure');
  pile(5, 1, 'potion of cure');
  items.assign(4, 4);
  items.assign(5, 5);
  gone(4);
  items.assign(5);
  pile(6, 1, 'potion of cure');
  assert.deepEqual([...items.quick.value], []);
  items.assign(1, 5);
  items.put(1, 4);
  assert.deepEqual([...items.quick.value], [[1, 5]], 'what is gone since the drag began takes no place');
});

test('a slot finds the plural of its item', () => {
  for (const [one, more] of [['cookie', 'cookies'], ['berry', 'berries'], ['key', 'keys'], ['olive', 'olives'], ['staff of fire', 'staves of fire'], ['knife', 'knives'], ['axe', 'axes'], ['torch', 'torches'], ['glass of water', 'glasses of water']] as const) {
    const { items } = belongings();
    items.receive(list(ME, [[1, { name: one }]]));
    items.assign(0, 1);
    items.receive(list(ME, [[2, { name: more, count: 3 }]]));
    assert.equal(items.inSlot(0)?.id, 2, more);
  }
});

test('what is dragged onto a full slot changes places with it', () => {
  const { items } = belongings();
  items.receive(list(ME, [[1], [2], [3]]));
  items.assign(0, 1);
  items.assign(8, 2);
  items.put(8, 1, 0);
  assert.deepEqual(new Map(items.quick.value), new Map([[8, 1], [0, 2]]));
  items.put(8, 3);
  assert.deepEqual(new Map(items.quick.value), new Map([[8, 3], [0, 2]]));
});

test('a spell costs what its path makes of it', () => {
  const item = { ...blank(1, ME), type: Type.SPELL, cost: 9, path: 4, aims: 16 };
  const stats = (...more: [number, number][]) => new Map<number, number>([[Stat.MANA, 9], ...more]);
  assert.deepEqual([price(item, stats()), price(item, stats([Stat.ATTUNED, 6])), price(item, stats([Stat.REPELLED, 4])), price(item, stats([Stat.ATTUNED, 4], [Stat.REPELLED, 4]))], [9, 7, 11, 9]);
  assert.deepEqual([hindered(item, stats()), hindered(item, stats([Stat.REPELLED, 4])), hindered(item, stats([Stat.DENIED, 4]))], ['', 'not enough mana', 'its path is closed to you']);
  assert.deepEqual([2, 3, 4, 5, 13, 16].map((aims) => aim({ ...item, aims })), ['at your target, or ahead', '', 'on yourself', 'on yourself', 'on a friend you have targeted, or yourself', 'at an enemy you have targeted']);
});

test('sorting keeps what is of a kind together, by name, whatever the count', () => {
  const pack = ([[5, 'potion of healing'], [6, 'waybread'], [200, 'odd thing'], [16, 'plate mail'], [36, 'gold coins'], [6, 'Apple'], [15, 'sword'], [6, 'apple pie'], [99, 'boots'], [15, 'axe'], [0, 'relic']] as const)
    .map(([type, name], id) => ({ ...blank(id, ME), type, name }));
  assert.deepEqual(sorted(pack).map(({ name }) => name), ['axe', 'sword', 'plate mail', 'boots', 'Apple', 'apple pie', 'waybread', 'potion of healing', 'gold coins', 'relic', 'odd thing']);
  assert.equal(pack[0]!.name, 'potion of healing', 'the list itself stays');
  const order = (...names: string[]) => sorted(names.map((name, id) => ({ ...blank(id, ME), type: 6, name }))).map(({ id }) => id);
  assert.deepEqual([order('loaf', 'loam'), order('loaves', 'loam')].map(([first]) => first), [0, 0]);
  assert.deepEqual(order('potion of light', 'potion of life'), [1, 0], 'by the letters of the name');
  assert.deepEqual(order('same', 'same', 'same'), [0, 1, 2], 'the same things keep the order of the server');
});

test('items are sorted and described', () => {
  const item = (rest: Partial<Item>): Item => ({ id: 1, place: ME, flags: 0, weight: 250, face: 0, name: 'x', count: 2, type: 15, subtype: 0, level: 0, cost: 0, path: 0, aims: 0, experience: 0, text: '', ...rest });
  assert.deepEqual((['all', 'food', 'magic'] as const).map((shelf) => onShelf(shelf, item({ type: 6 }))), [true, true, false]);
  assert.equal(onShelf('all', item({ type: Type.FORCE })), false);
  assert.equal(verb(item({ type: 16, flags: Flag.WORN })), 'Take off');
  assert.deepEqual([verb(item({ type: Type.CONTAINER })), verb(item({ type: Type.CONTAINER, flags: Flag.WORN })), verb(item({ type: Type.CONTAINER }), true)], ['Ready', 'Open', 'Close']);
  assert.deepEqual(facts(item({ quality: 90, condition: 80, level: 4, flags: Flag.CURSED })), ['0.5 kg', 'quality 90', 'condition 80', 'needs level 4', 'cursed']);
  assert.equal(weigh([item({}), item({ count: 1, weight: 1 })]), 501);
});
