import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Flag, Type, type Item } from '../../src/play/items.ts';
import { Crafts, Shooting, Slots, type Hands } from '../../src/classic/play/quick.ts';
import { Play } from '../../src/classic/play/play.ts';
import { blank } from '../../src/classic/play/items.ts';
import type { Session } from '../../src/classic/session.ts';

/** The hands of somebody who has nothing but these. */
function hands(own: readonly Item[], slots: readonly (number | undefined)[] = []) {
  const did: unknown[] = [];
  const waiting = { value: undefined as number | undefined };
  const play = new Play({ phase: 'playing' } as Session, 'Zed');
  const find = (id: number | undefined) => own.find((one) => one.id === id);
  const fake = {
    items: { own, row: play.items.row, inSlot: (slot: number) => find(slots[slot]), use: ({ id }: Item) => did.push(['use', id]), put: (...all: unknown[]) => did.push(['put', ...all]), assign: (...all: unknown[]) => did.push(['assign', ...all]) },
    firing: { waiting, press: (id: number) => did.push(['press', id]), cancel: () => { waiting.value = undefined; } },
    stats: () => new Map(), rules: undefined, quick: ({ id }: Item) => did.push(['quick', id]), fires: ({ type }: Item) => type === Type.SPELL, ranged: () => 5,
  } as unknown as Hands;
  return { fake, did, waiting };
}
const SPELL: Item = { ...blank(5, 77), type: Type.SPELL, name: 'firebolt', count: 1 };
const SWORD: Item = { ...blank(6, 77), type: 15, name: 'sword', count: 1, flags: Flag.WORN | Flag.CURSED };

test('a quick slot of Classic shows its item, and does what a press of it did', () => {
  const { fake, did, waiting } = hands([SPELL, SWORD], [5, undefined, 6]);
  const slots = new Slots(fake);
  waiting.value = 5;
  assert.deepEqual([slots.in(0)!.what, slots.in(0)!.isAction, slots.in(0)!.waits], [{ kind: 'item', id: 5 }, true, true]);
  assert.equal(slots.in(1), undefined);
  assert.deepEqual([slots.in(2)!.isUsed, slots.in(2)!.isBad, slots.in(2)!.isAction, slots.in(2)!.waits], [true, true, false, false]);
  slots.press(0);
  slots.press(1);
  slots.put(3, { kind: 'item', id: 6 }, 2);
  slots.empty(2);
  assert.deepEqual(did, [['quick', 5], ['put', 3, 6, 2], ['assign', 2]]);
});

test('the spells of Classic are cast from their window, and a press that waits can be taken back', () => {
  const { fake, did, waiting } = hands([SWORD, SPELL]);
  const [list] = new Crafts(fake).lists('spells');
  assert.deepEqual(list!.crafts.map(({ name, what }) => [name, what]), [['Firebolt', { kind: 'item', id: 5 }]]);
  assert.deepEqual(new Crafts(fake).lists('skills').map(({ title, crafts }) => [title, crafts.length]), [['To use', 0], ['At work by themselves', 0]]);
  list!.crafts[0]!.use();
  const shooting = new Shooting(fake);
  shooting.shoot();
  assert.deepEqual([did, shooting.isReady, shooting.waits], [[['use', 5], ['press', 5]], true, false]);
  waiting.value = 5;
  assert.deepEqual([shooting.waits, shooting.cancel(), shooting.cancel()], [true, true, false]);
});
