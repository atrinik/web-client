import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Equipment, PLACES } from '../src/play/equipment.ts';
import { blank, Flag, type Item } from '../src/play/items.ts';
import { EQUIPMENT_SLOTS, Stat } from '../src/play/stats.ts';

const place = (name: string) => PLACES.find((one) => one.name === name)!;
const item = (id: number, type: number, rest: Partial<Item> = {}): Item => ({ ...blank(id, 77), type, ...rest });
const worn = (id: number, type: number, flags = 0): Item => item(id, type, { flags: flags | Flag.WORN });
const ids = (items: readonly Item[]) => items.map(({ id }) => id);

test('there is one place for each number the server sends', () => {
  assert.deepEqual(PLACES.map(({ stat }) => stat).sort(), Array.from({ length: EQUIPMENT_SLOTS }, (_, at) => Stat.EQUIPMENT + at));
});

test('places show what the server names, and what could go there', () => {
  const own = [worn(1, 34), item(2, 34), item(3, 70), item(4, 122), item(5, 122, { subtype: 3 }), item(6, 13), item(7, 14), worn(8, 45), worn(9, 114), worn(10, 122), item(11, 29)];
  const equipment = new Equipment(own, new Map([[106, 1], [101, 0], [107, 999]]));
  assert.deepEqual(['Helm', 'Amulet', 'Armour', 'Cloak'].map((name) => equipment.in(place(name))?.id), [1, undefined, undefined, undefined]);
  assert.deepEqual(['Helm', 'Left ring', 'Right ring', 'Ammunition', 'Ranged', 'Cloak'].map((name) => ids(equipment.fitting(place(name)))), [[2], [3], [3], [5, 6], [6, 7], []]);
  assert.deepEqual(ids(equipment.others), [8, 10], 'a talisman and a bag, but no effect');
});

test('something for both hands makes the shield useless', () => {
  const own = [worn(1, 33), worn(2, 15), worn(3, 14, Flag.TWO_HANDED)];
  assert.equal(new Equipment(own, new Map([[103, 1], [102, 2]])).hinders(place('Shield')), undefined);
  const both = new Equipment(own, new Map([[103, 1], [102, 2], [113, 3]]));
  assert.deepEqual([both.hinders(place('Shield'))?.id, both.hinders(place('Weapon'))], [3, undefined]);
  assert.equal(new Equipment(own, new Map([[113, 3]])).hinders(place('Shield')), undefined, 'no shield');
});

test('the left ring goes off first when it is to be replaced', () => {
  const next = item(3, 70);
  const steps = (left: Item, stats: [number, number][], name = 'Left ring') => ids(new Equipment([left, worn(2, 70), next], new Map(stats)).steps(place(name), next));
  assert.deepEqual(steps(worn(1, 70), [[115, 1], [105, 2]]), [1, 3]);
  assert.deepEqual(steps(worn(1, 70), [[115, 1], [105, 2]], 'Right ring'), [3]);
  assert.deepEqual(steps(worn(1, 70), [[115, 1], [105, 0]]), [3], 'there is room');
  assert.deepEqual(steps(worn(1, 70, Flag.CURSED), [[115, 1], [105, 2]]), [1], 'the right ring stays');
});
