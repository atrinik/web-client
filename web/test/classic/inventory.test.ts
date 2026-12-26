import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signal } from '@preact/signals';
import type { Dressing } from '../../src/classic/play/dressing.ts';
import { Equipment, PLACES } from '../../src/classic/play/equipment.ts';
import { Inventory } from '../../src/classic/play/inventory.ts';
import type { Items } from '../../src/classic/play/items.ts';
import { Flag, GROUND, Type, type Item } from '../../src/play/items.ts';
import { Stat } from '../../src/play/stats.ts';
import { wornBy } from '../../src/play/worn.ts';

const BLANK: Omit<Item, 'id'> = { place: 77, flags: 0, weight: 500, face: 0, name: 'thing', count: 1, type: 0, subtype: 0, level: 0, cost: 0, path: 0, aims: 0, experience: 0, text: '' };
const item = (id: number, rest: Partial<Item> = {}): Item => ({ ...BLANK, id, ...rest });

function start(own: readonly Item[], { ground = [], open, inside = [], more = {} }: { ground?: readonly Item[]; open?: Item; inside?: readonly Item[]; more?: object } = {}) {
  const did: string[] = [];
  const note = (what: string) => (one?: Item | boolean, ...rest: unknown[]) => void did.push([what, typeof one === 'object' ? one.id : one, ...rest].join(' '));
  const all = [...own, ...ground, ...inside];
  const items = {
    own, open, marked: signal(undefined), now: signal({ next: false, previous: false, ...more }), get: (id: number) => all.find((one) => one.id === id), in: (place: number) => (place === GROUND ? ground : inside),
    use: note('use'), take: note('take'), move: note('move'), lock: note('lock'), mark: note('mark'), examine: note('examine'), page: note('page'),
  } as unknown as Items;
  const dressing = { equipment: new Equipment(own, new Map([[PLACES.find(({ name }) => name === 'Helm')!.stat, 1]])), change: signal(undefined), landed: signal(undefined), putOn: note('put on'), takeOff: note('take off') };
  const inventory = new Inventory(items, dressing as unknown as Dressing, () => new Map([[Stat.WEIGHT_LIMIT, 9000]]), () => did.push('take all'));
  return { inventory, did };
}
const labels = (thing: { deeds(): readonly { label: string }[] }) => thing.deeds().map(({ label }) => label);

test('Classic keeps its one list with its own tabs', () => {
  const { inventory, did } = start([item(1, { flags: Flag.WORN, type: 34 }), item(2, { count: 3 }), item(3, { flags: Flag.CURSED | Flag.LOCKED })]);
  const [shelf, ...others] = inventory.shelves('all', false);
  assert.deepEqual([shelf!.name, others.length, inventory.tabs.map(({ name }) => name), inventory.sorts], ['', 0, ['All', 'Worn', 'Food', 'Magic'], true]);
  assert.deepEqual(shelf!.things.map(({ id, isUsed, isBad, curse }) => [id, isUsed, isBad, curse]), [[1, true, false, ''], [2, false, false, ''], [3, false, true, 'cursed']]);
  assert.deepEqual(labels(shelf!.things[2]!).slice(1), ['Examine', 'Unlock', 'Mark', 'Drop']);
  shelf!.things[1]!.deeds().at(-1)!.run(2);
  assert.deepEqual(did, [`move 2 ${GROUND} 2`]);
  assert.deepEqual([inventory.load.isTooMuch, inventory.load.text], [false, 'Carrying 2.5 kg of 9 kg']);
});

test('a spell has no weight to tell of', () => {
  const { inventory: { outfit } } = start([item(1, { type: Type.SPELL, level: 5, flags: Flag.WORN }), item(2, { type: 34 })]);
  assert.deepEqual([outfit.get(1)!.facts, outfit.get(2)!.facts.length > 0], [[], true]);
});

test('what lies on the ground and what is open show with all that can be done', () => {
  const chest = item(9, { type: Type.CONTAINER, name: 'chest', place: GROUND });
  const { inventory, did } = start([item(1)], { ground: [chest, item(5, { place: GROUND })], open: chest, inside: [item(6, { place: 9 }), item(7, { place: 9 })], more: { next: true } });
  const [open, ground] = inventory.near();
  assert.deepEqual([open!.title, open!.deeds.map(({ label }) => label), open!.isGround], ['chest', ['Take all'], false]);
  assert.deepEqual([ground!.title, ground!.deeds.map(({ label }) => label), ground!.isGround], ['On the ground', ['Take all', 'More'], true]);
  assert.deepEqual([labels(ground!.things[0]!), labels(open!.things[0]!)], [['Take', 'Close', 'Examine'], ['Take', 'Examine']]);
  open!.deeds[0]!.run(0);
  open!.close!();
  ground!.deeds[1]!.run(0);
  assert.deepEqual(did, ['take 6', 'take 7', 'use 9', 'page true']);
});

test('the outfit puts on, takes off and names its places', () => {
  const { inventory: { outfit }, did } = start([item(1, { flags: Flag.WORN, type: 34 }), item(2, { type: 34 })]);
  const helm = outfit.places.find(({ name }) => name === 'Helm')!;
  assert.deepEqual([outfit.in(helm)!.id, outfit.fitting(helm).map(({ id }) => id)], [1, [2]]);
  outfit.deeds(outfit.get(1)!, helm)[0]!.run(0);
  outfit.deeds(outfit.get(2)!, helm)[0]!.run(0);
  assert.equal(did[0], 'take off 1');
  assert.match(did[1]!, /^put on/);
  outfit.landed.value = helm;
  assert.deepEqual(outfit.landed.value, helm);
});

test('what others can see of the outfit is told by its places, first a cloak and then armour', () => {
  const names = ['Amulet', 'Helm', 'Cloak', 'Weapon', 'Armour', 'Shield', 'Bracers', 'Belt', 'Gauntlets', 'Right ring', 'Trousers', 'Left ring', 'Ranged', 'Boots', 'Ammunition', 'Light', 'Skill item'];
  const own = names.map((name, at) => item(at + 1, { name, face: at + 100, flags: Flag.WORN }));
  // The server may name an item that has just gone.
  const stats = new Map(names.map((name, at) => [PLACES.find((place) => place.name === name)!.stat, name === 'Shield' ? 999 : at + 1]));
  const dressing = { equipment: new Equipment(own, stats), change: signal(undefined), landed: signal(undefined) };
  const inventory = new Inventory({ own, get: () => undefined } as unknown as Items, dressing as unknown as Dressing, () => stats, () => {});
  assert.deepEqual(wornBy(inventory).value.map(({ slot, face }) => [slot, names[face - 100]]), [
    ['cloak', 'Cloak'], ['body', 'Armour'], ['legs', 'Trousers'], ['feet', 'Boots'], ['neck', 'Amulet'], ['head', 'Helm'], ['hands', 'Gauntlets'], ['weapon', 'Weapon'], ['ranged', 'Ranged'],
  ]);
});
