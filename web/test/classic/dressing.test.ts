import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PLACES } from '../../src/classic/play/equipment.ts';
import { Flag, type Item } from '../../src/play/items.ts';
import { Stat } from '../../src/play/stats.ts';
import { Dressing } from '../../src/classic/play/dressing.ts';
import { blank, type Items } from '../../src/classic/play/items.ts';

const place = (name: string) => PLACES.find((one) => one.name === name)!;
const item = (id: number, type: number, rest: Partial<Item> = {}): Item => ({ ...blank(id, 77), type, ...rest });
const worn = (id: number, type: number, flags = 0): Item => item(id, type, { flags: flags | Flag.WORN });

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
