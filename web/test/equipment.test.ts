import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Dressing, Equipment, PLACES } from '../src/play/equipment.ts';
import { blank, Flag, verb, type Item, type Items } from '../src/classic/play/items.ts';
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

/** A character with two rings on and more to put on, and what is sent to the server. */
function dresser(rest: Partial<Item> = {}, level = 5) {
  const sent: number[] = [];
  const all = new Map([worn(1, 70), worn(2, 70), item(3, 70, rest), item(4, 34)].map((one) => [one.id, one]));
  const stats = new Map([[Stat.LEVEL, level], [115, 1], [105, 2]]);
  const items = { get own() { return [...all.values()]; }, get: (id: number) => all.get(id), apply: ({ id }: Item) => sent.push(id) };
  const dressing = new Dressing(items as unknown as Items, () => stats);
  const flag = (id: number, flags: number) => { all.set(id, { ...all.get(id)!, flags }); dressing.moved(); };
  const put = (stat: number, id: number) => { stats.set(stat, id); dressing.moved(); };
  return { sent, dressing, flag, put, get: (id: number) => all.get(id)! };
}

test('the left ring is off before another is put on, so that the right one stays', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { sent, dressing, flag, put, get } = dresser();
  const landed = () => dressing.landed.value;
  dressing.putOn(place('Left ring'), get(3));
  dressing.moved();
  assert.deepEqual(sent, [1], 'not before the server took it off');
  flag(1, 0);
  assert.deepEqual(sent, [1, 3]);
  put(115, 2);
  put(105, 0);
  flag(3, Flag.WORN);
  assert.equal(landed(), undefined);
  put(115, 3);
  assert.equal(landed()?.name, 'Left ring');
  dressing.takeOff(get(3));
  assert.deepEqual(sent, [1, 3], 'a quick second click does nothing');
  t.mock.timers.tick(500);
  dressing.takeOff(get(3));
  assert.deepEqual(sent, [1, 3, 3]);
});

test('a ring that stays on keeps the other from being replaced', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { sent, dressing, flag, get } = dresser();
  dressing.putOn(place('Left ring'), get(3));
  t.mock.timers.tick(3000);
  assert.equal(dressing.change.value, undefined);
  flag(1, 0);
  assert.deepEqual(sent, [1]);
});

test('what the server would refuse takes nothing off', () => {
  for (const rest of [{ flags: Flag.UNPAID }, { level: 6 }]) {
    const { sent, dressing, get } = dresser(rest);
    dressing.putOn(place('Left ring'), get(3));
    assert.deepEqual(sent, [3]);
    dressing.stop();
  }
  const { sent, dressing, get } = dresser();
  dressing.putOn(place('Right ring'), get(3));
  assert.deepEqual(sent, [3], 'the server replaces the right one by itself');
  dressing.stop();
});

test('one of a pile is on as soon as the pile is smaller', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dressing, get, flag } = dresser({ count: 3 });
  dressing.putOn(place('Right ring'), { ...get(3) });
  Object.assign(get(3), { count: 2 });
  Object.assign(get(3), { count: 2 });
  flag(4, 0);
  t.mock.timers.tick(500);
  assert.equal(dressing.change.value, undefined);
});

test('the pen is used and has no place', () => {
  const [pen, tool] = [item(1, 52), item(2, 52, { subtype: 1 })];
  assert.deepEqual([verb(pen), verb(tool)], ['Use', 'Ready']);
  assert.deepEqual(ids(new Equipment([pen, tool], new Map()).fitting(place('Skill item'))), [2]);
});
