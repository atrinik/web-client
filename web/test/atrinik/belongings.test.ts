import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  decodeServer, encodeClient, encodeServer, Item_Curse, ItemGroup, ItemUse, Refused_Reason as Reason, Slot, Thing_Kind,
  type Contents, type Inventory as Told, type ItemDetails, type Reading,
} from '@atrinik/play-protocol';
import { PLACES as SHOWN } from '../../src/atrinik/gear.ts';
import { Belongings, type Asked } from '../../src/atrinik/belongings.ts';
import { coins } from '../../src/atrinik/facts.ts';
import type { Found } from '../../src/atrinik/found.ts';
import type { Pile, Shelf, Thing } from '../../src/play/inventory.ts';
import { wornBy } from '../../src/play/worn.ts';

type Message = NonNullable<Parameters<typeof encodeServer>[0]['message']>;
/** As it comes from the server, which also shows that it may say so. */
const message = <T>(content: Message): T => decodeServer(encodeServer({ message: content })).message.value as T;
type Inits = Extract<Message, { case: 'inventory' }>['value'];
type Items = NonNullable<Inits['items']>;
const item = (id: number, name: string, group: ItemGroup, more: object = {}): Items[number] => ({ id, name, group, count: 1, grams: 1000, image: name, identified: true, ...more });
const SWORD = item(1, 'sword', ItemGroup.WEAPONS, { fits: Slot.WEAPON, qualityPercent: 80, conditionPercent: 70 });
const ARROWS = item(2, 'arrow', ItemGroup.WEAPONS, { plural: 'arrows', count: 50, fits: Slot.AMMUNITION, grams: 75 });
const RING = item(3, 'ring', ItemGroup.JEWELLERY, { fits: Slot.RIGHT_RING, worn: Slot.RIGHT_RING, curse: Item_Curse.CURSED });
const SACK = item(4, 'sack', ItemGroup.MATERIALS, { bag: { weightPercent: 95 } });
const QUIVER = item(5, 'quiver', ItemGroup.MATERIALS, { bag: { weightPercent: 80, onlyFor: ItemGroup.WEAPONS } });
const LAMP = item(6, 'lamp', ItemGroup.TOOLS, { fits: Slot.LIGHT, use: ItemUse.LIGHT });
const OIL = item(7, 'oil', ItemGroup.TOOLS, { use: ItemUse.OTHER });
const BREAD = item(8, 'bread', ItemGroup.FOOD, { use: ItemUse.EAT, count: 3, plural: 'breads' });
const LETTER = item(9, 'letter', ItemGroup.BOOKS, { use: ItemUse.READ, cannotBeDropped: true });
const GROUPS = [{ group: ItemGroup.WEAPONS, bagSlots: 1, grams: 4750, gramsWithBags: 4750 }, { group: ItemGroup.MATERIALS, bagSlots: 1, grams: 2000, gramsWithBags: 2000 }];

function start(items: Items = [SWORD, ARROWS, RING, SACK, QUIVER, LAMP, OIL, BREAD, LETTER]) {
  const [asked, notes]: [Asked[], string[]] = [[], []];
  const own = new Belongings({
    ask: (what) => {
      encodeClient({ message: { case: what.case, value: { ...what.value, request: asked.length + 1 } } as never });
      return asked.push(what);
    },
    face: ({ image }) => image.length, note: (text) => notes.push(text),
  });
  const tell = (value: Inits) => own.inventory(message<Told>({ case: 'inventory', value }));
  const open = (thing: number, held: Items, more: object = { isStart: true }) => own.contents(message<Contents>({ case: 'contents', value: { thing, items: held, ...more } }));
  if (items.length > 0) tell({ isStart: true, items, groups: GROUPS, money: { copper: 12_345n, grams: 100 }, load: { grams: 20_000, limitGrams: 50_000 } });
  const shelf = (name: string): Shelf | undefined => own.shelves().find((one) => one.name === name);
  const all = (): readonly Thing[] => [...own.shelves().flatMap(({ things, bags = [] }) => [...things, ...bags.flatMap((bag) => bag ?? [])]), ...own.outfit.places.flatMap((place) => own.outfit.in(place) ?? []), ...own.near(true).flatMap(({ things }) => things)];
  const does = (name: string) => all().find((thing) => thing.name === name)!.deeds().map(({ label }) => label);
  /** Does something with a thing, and returns what the server is asked. */
  const act = (name: string, label: string, count = 0) => {
    all().find((thing) => thing.name === name)!.deeds().find((deed) => deed.label === label)!.run(count);
    return asked.at(-1);
  };
  /** The answer to the last request, or to another. */
  const done = (request = asked.length) => assert.ok(own.answered(request));
  const refuse = (reason: Reason, request = asked.length) => {
    assert.ok(own.denied(request, reason));
    return notes.at(-1);
  };
  return { own, asked, notes, tell, open, shelf, does, act, done, refuse };
}
const names = (shelf: { readonly things: readonly Thing[] } | undefined) => shelf?.things.map(({ called }) => called);
const lies = (id: number, more: Partial<Found> = {}): Found => ({ facing: 0, id, kind: Thing_Kind.ITEM, name: `thing ${id}`, count: 1, others: 0, opens: true, image: '', animation: '', at: { level: 0, x: 512, y: 512 }, tile: { x: 0, y: id }, object: undefined, ...more });

test('things show in their groups, and what is worn on the body only', () => {
  const { own, shelf } = start();
  assert.deepEqual(own.shelves().map(({ name }) => name), ['Weapons', 'Food', 'Books', 'Tools', 'Materials and other things']);
  assert.deepEqual([names(shelf('Weapons')), shelf('Weapons')!.note, shelf('Weapons')!.bags], [['50 arrows', 'sword'], '4.75 kg', [undefined]]);
  assert.deepEqual(own.outfit.places.flatMap((place) => own.outfit.in(place)?.called ?? []), ['ring']);
  assert.deepEqual([own.money!.text, own.load], ['1 gold, 23 silver, 45 copper', { text: 'Carrying 20 kg of 50 kg', isTooMuch: false }]);
});

test('parts of the inventory show together, and changes keep the rest', () => {
  const { own, tell, shelf } = start([]);
  tell({ isStart: true, hasMore: true, items: [SWORD], load: { grams: 1, limitGrams: 5 } });
  assert.deepEqual([own.shelves(), own.load.text], [[], 'Carrying 0 kg of 0 kg']);
  tell({ items: [BREAD], groups: GROUPS });
  assert.deepEqual([names(shelf('Weapons')), names(shelf('Food'))], [['sword'], ['3 breads']]);
  tell({ items: [{ ...BREAD, count: 1 }], gone: [1], load: { grams: 9000, limitGrams: 5000 } });
  assert.deepEqual([shelf('Weapons'), names(shelf('Food')), own.load.isTooMuch], [undefined, ['bread'], true]);
  tell({ isStart: true, items: [SWORD] });
  assert.deepEqual([names(shelf('Weapons')), shelf('Food'), shelf('Weapons')!.bags], [['sword'], undefined, []], 'a new start forgets everything');
});

test('a thing of a group that the page does not know counts as materials', () => {
  assert.deepEqual(names(start([item(1, 'orb', 77 as ItemGroup)]).shelf('Materials and other things')), ['orb']);
});

test('each thing offers what can be done with it', () => {
  const { does, act, tell } = start();
  assert.deepEqual([does('sword'), does('arrows'), does('ring'), does('lamp'), does('breads'), does('letter'), does('quiver'), does('sack')],
    [['Ready', 'Drop'], ['Ready', 'Drop'], ['Take off', 'Drop'], ['Light', 'Drop'], ['Eat', 'Drop'], ['Read'], ['Use for weapons', 'Drop'], ['Drop']]);
  assert.deepEqual(act('arrows', 'Drop', 7), { case: 'drop', value: { item: 2, count: 7 } });
  assert.deepEqual(act('breads', 'Eat'), { case: 'useItem', value: { item: 8 } });
  assert.deepEqual(act('quiver', 'Use for weapons'), { case: 'useBag', value: { item: 5, group: ItemGroup.WEAPONS } });
  tell({ items: [{ ...SWORD, isUnusable: true }] });
  assert.deepEqual(does('sword'), ['Drop']);
});

test('nothing is dropped by a second click', () => {
  const { own } = start();
  const first = ['Weapons', 'Materials and other things'].map((name) => own.shelves().find((shelf) => shelf.name === name)!.things.at(-1)!.deeds()[0]!);
  assert.deepEqual(first.map(({ label, isRash }) => [label, isRash]), [['Ready', undefined], ['Drop', true]]);
});

test('what is being taken is not asked for again', () => {
  const { own, asked, done } = start();
  own.lying.value = [lies(20)];
  own.takeAll();
  own.takeAll();
  own.meet(lies(20));
  assert.equal(asked.length, 1);
  done();
  own.takeAll();
  assert.equal(asked.length, 2);
});

test('a bag goes to a group, lies in its place there and comes out again', () => {
  const { own, act, asked, done, tell, shelf } = start();
  const spare = () => shelf('Weapons')!.spare!();
  assert.deepEqual(spare().map(({ name }) => name), ['quiver', 'sack']);
  assert.deepEqual(shelf('Food')!.spare!().map(({ name }) => name), ['sack'], 'a quiver is for weapons only');
  spare()[1]!.deeds()[0]!.run(0);
  assert.deepEqual(asked.at(-1), { case: 'useBag', value: { item: 4, group: ItemGroup.WEAPONS } });
  tell({ items: [item(4, 'sack', ItemGroup.MATERIALS, { bag: { weightPercent: 95, usedFor: ItemGroup.WEAPONS } })], groups: [{ group: ItemGroup.WEAPONS, bagSlots: 1, grams: 4750, gramsWithBags: 4512 }] });
  done();
  assert.deepEqual([shelf('Weapons')!.bags!.map((bag) => bag?.name), shelf('Weapons')!.note, names(shelf('Materials and other things'))], [['sack'], '4.51 kg instead of 4.75 kg', ['quiver']]);
  assert.deepEqual(act('sack', 'Take out'), { case: 'takeOff', value: { item: 4 } });
  const { choice } = start().shelf('Materials and other things')!.things.find(({ name }) => name === 'sack')!;
  assert.equal(choice!.options.length, 11);
  assert.equal(own.refused.value, undefined);
});

test('oil goes into a lamp', () => {
  const { asked, shelf } = start();
  const { choice } = shelf('Tools')!.things.find(({ name }) => name === 'oil')!;
  assert.deepEqual(choice!.options, ['lamp']);
  choice!.pick(0);
  assert.deepEqual(asked.at(-1), { case: 'useItem', value: { item: 7, on: { case: 'onItem', value: 6 } } });
});

test('putting on follows the thing to its place, one at a time', () => {
  const { own, act, asked, done, tell, refuse } = start();
  const left = own.outfit.places.find(({ id }) => id === Slot.LEFT_RING)!;
  tell({ items: [{ ...RING, id: 10, worn: Slot.UNSPECIFIED }] });
  assert.deepEqual(own.outfit.fitting(left).map(({ id }) => id), [10], 'a ring fits both hands');
  own.outfit.deeds(own.outfit.get(10)!, left)[0]!.run(0);
  assert.deepEqual([asked.at(-1), own.outfit.change.value], [{ case: 'wear', value: { item: 10, slot: Slot.LEFT_RING } }, 10]);
  act('sword', 'Ready');
  assert.equal(asked.length, 1);
  tell({ items: [{ ...RING, id: 10, worn: Slot.LEFT_RING }] });
  done();
  assert.deepEqual([own.outfit.change.value, own.outfit.landed.value], [undefined, left]);
  act('sword', 'Ready');
  assert.equal(refuse(Reason.LEVEL_TOO_LOW), 'Your level is too low for the sword.');
  assert.deepEqual([own.outfit.change.value, own.refused.value!.text], [undefined, 'Your level is too low for the sword.']);
});

test('what is worn in a place that the page does not know can still be taken off', () => {
  const { own } = start([item(1, 'wings', ItemGroup.CLOTHING, { fits: 40, worn: 40 })]);
  assert.deepEqual(own.outfit.others.map((thing) => [thing.name, thing.deeds()[0]!.label]), [['wings', 'Take off']]);
});

test('a chest opens, gives, takes and closes, in the order of the server', () => {
  const { own, act, asked, open, does, done } = start();
  const chest = lies(70, { kind: Thing_Kind.CHEST, name: 'chest' });
  own.lying.value = [chest];
  assert.deepEqual([own.near(false), own.near(true).map(({ title }) => title)], [[], ['Within reach']], 'furniture shows with the inventory only');
  own.meet(chest);
  assert.deepEqual(asked, [{ case: 'open', value: { thing: 70 } }]);
  open(70, [item(1, 'gem', ItemGroup.VALUABLES, { count: 5, plural: 'gems' })], { isStart: true, hasMore: true });
  assert.deepEqual(own.near(false), []);
  open(70, [item(2, 'letter', ItemGroup.BOOKS)], {});
  done();
  const [pile] = own.near(true) as [Pile];
  assert.deepEqual([own.near(true).length, pile.title, names(pile), pile.deeds.length], [1, 'Chest', ['5 gems', 'letter'], 1]);
  assert.match(pile.note!, /Nothing you put in is safe/);
  assert.deepEqual(act('gems', 'Take', 2), { case: 'take', value: { what: { case: 'item', value: 1 }, count: 2 } });
  assert.deepEqual([does('sword'), act('sword', 'Put into chest')], [['Ready', 'Put into chest', 'Drop'], { case: 'put', value: { item: 1, count: 0, thing: 70 } }]);
  own.contents(message<Contents>({ case: 'contents', value: { thing: 70, gone: [1] } }));
  assert.deepEqual(names(own.near(false)[0]), ['letter']);
  // The window goes at once, but what the server says counts until its answer.
  pile.close!();
  assert.deepEqual(own.near(false), []);
  own.contents(message<Contents>({ case: 'contents', value: { thing: 70, gone: [2] } }));
  assert.deepEqual(own.near(false), []);
  own.meet(chest);
  done(asked.length - 1);
  open(70, []);
  done();
  assert.deepEqual(names(own.near(false)[0]), [], 'closed and opened again at once');
  own.closed(70);
  assert.deepEqual(own.near(false), []);
});

test('an arrival closes what was open, and forgets a list that was not complete', () => {
  const { own, open } = start();
  open(70, [SWORD]);
  own.arrived();
  assert.deepEqual(own.near(true), []);
  open(71, [SWORD], { isStart: true, hasMore: true });
  own.arrived();
  open(71, [BREAD], {});
  assert.deepEqual(own.near(true), []);
});

test('a heap shows once, and all of what lies around is taken without showing it', () => {
  const { own, asked, open, done } = start();
  const heap = lies(20, { others: 2 });
  own.lying.value = [heap, lies(21)];
  own.meet(lies(21));
  assert.deepEqual(asked.at(-1), { case: 'take', value: { what: { case: 'thing', value: 21 }, count: 0 } });
  done();
  own.meet(heap);
  open(20, [SWORD, BREAD, LAMP]);
  assert.deepEqual(own.near(false).map(({ title, things }) => [title, things.length]), [['On the ground here', 3], ['Within reach', 1]]);
  // Its top has another number once something is taken.
  own.lying.value = [lies(33, { others: 1, tile: heap.tile }), lies(21)];
  assert.deepEqual(own.near(false)[1]!.things.map(({ id }) => id), [21]);
  own.takeAll();
  assert.deepEqual(asked.at(-1), { case: 'takeAll', value: { thing: 20 } });
  own.closed(20);
  const before = asked.length;
  own.takeAll();
  assert.deepEqual(asked.slice(before).map(({ case: what }) => what), ['open', 'takeAll', 'close', 'take']);
  open(33, [SWORD]);
  assert.equal(own.near(false).length, 1, 'opened only to empty it');
});

test('what the world says about taking something shows over the window, and no other reason is made up', () => {
  const { own, notes, open, done } = start();
  own.meet(lies(30));
  own.told('Leave it.');
  assert.deepEqual(own.refused.value, { text: 'Leave it.' });
  done();
  own.meet(lies(20, { others: 2 }));
  open(20, [SWORD]);
  done();
  const before = notes.length;
  own.takeAll();
  own.told('You have enough of them.');
  done();
  assert.deepEqual([own.refused.value, notes.length], [{ text: 'You have enough of them.' }, before]);
});

test('what the world says about one heap is no reason for the next one', () => {
  const { own, notes, open, done } = start();
  own.lying.value = [lies(20, { others: 1 }), lies(21, { others: 1 })];
  own.takeAll();
  open(20, [SWORD]);
  done(1);
  own.told('You have enough of them.');
  done(2);
  done(3);
  assert.equal(notes.length, 0);
  open(21, [LAMP]);
  done(4);
  done(5);
  assert.match(notes.at(-1)!, /too heavy/);
});

test('what is left after taking all is told about', () => {
  const { own, notes, open, done } = start();
  own.meet(lies(20, { others: 2 }));
  open(20, [SWORD]);
  done();
  own.takeAll();
  done();
  assert.match(notes.at(-1)!, /too heavy/);
});

test('a corpse of others says so, and opens once the server lets it', () => {
  const { own, asked, notes } = start();
  const corpse = lies(30, { kind: Thing_Kind.CORPSE, name: 'corpse of a rat', opens: false });
  const does = () => own.near(true).flatMap(({ things }) => things).find(({ id }) => id === 30)!;
  own.lying.value = [corpse];
  own.meet(corpse);
  assert.deepEqual([asked.length, notes, does().deeds().length, does().facts], [0, ['Somebody else may take the corpse of a rat first. Wait a little.'], 0, ['Those who fought may open it first.']]);
  const now = { ...corpse, opens: true };
  own.lying.value = [now];
  own.meet(now);
  assert.deepEqual([asked.at(-1)!.case, does().deeds().map(({ label }) => label)], ['open', ['Open']]);
});

test('no more requests wait than the server allows', () => {
  const { own, act, asked, notes, done } = start();
  for (let i = 0; i < 20; i += 1) act('breads', 'Eat');
  // Some are left for a target, sitting down, talking, trading, shots and quick slots.
  assert.deepEqual([asked.length, notes.length], [9, 11]);
  done(1);
  act('breads', 'Eat');
  assert.equal(asked.length, 10);
  for (let request = 2; request <= 10; request += 1) done(request);
  own.lying.value = Array.from({ length: 30 }, (_, at) => lies(100 + at));
  own.takeAll();
  assert.ok(asked.length - 10 <= 9);
  assert.deepEqual([notes.length, notes.at(-1)], [12, 'That is a lot at once. Take all again for the rest.']);
});

test('details are asked for once, and again when the thing has changed', () => {
  const { own, asked, tell, shelf } = start();
  const sword = () => shelf('Weapons')!.things.find(({ name }) => name === 'sword')!;
  assert.equal(sword().isComing, true, 'the buttons wait for that');
  sword().study!();
  sword().study!();
  assert.deepEqual(asked, [{ case: 'examine', value: { item: 1 } }]);
  const details = message<ItemDetails>({
    case: 'itemDetails', value: {
      request: 1, item: 1, description: 'It hums.\n', copper: 250n,
      facts: [
        { name: 'weapon.damage', value: { case: 'number', value: 12_500 } }, { name: 'requires.skill', value: { case: 'text', value: 'skill_slash_weapons' } }, { name: 'bonus.strength', value: { case: 'number', value: -1000 } },
        { name: 'protection.fire', value: { case: 'number', value: 10_000 } }, { name: 'toString', value: { case: 'number', value: 1000 } }, { name: 'what.is_this', value: { case: 'number', value: 1000 } },
      ] as never,
    },
  });
  own.answered(1, details);
  assert.deepEqual([sword().text, sword().facts], ['It hums.', ['1 kg', 'quality 80', 'condition 70', 'damage 12.5', 'needs the skill slash weapons', 'strength -1', 'protects from fire 10 %', 'worth 2 silver, 50 copper']]);
  tell({ items: [{ ...SWORD, conditionPercent: 60 }] });
  assert.deepEqual([sword().text, sword().facts[2], sword().isComing], ['It hums.', 'condition 60', false], 'what was told stays until the new comes, so that nothing moves');
  sword().study!();
  assert.equal(asked.length, 2);
  own.answered(2, message<ItemDetails>({ case: 'itemDetails', value: { request: 2, item: 1, description: 'It is silent.' } }));
  assert.equal(sword().text, 'It is silent.');
  own.arrived();
  tell({ isStart: true, items: [SWORD] });
  assert.deepEqual([sword().text, sword().isComing], ['', true]);
});

test('a text to read comes in parts and shows when it is complete', () => {
  const { own, act, done } = start();
  act('letter', 'Read');
  for (const text of ['Dear ', 'friend']) own.reading(message<Reading>({ case: 'reading', value: { request: 1, title: 'A letter', text } }));
  assert.equal(own.page.value, undefined);
  done();
  assert.deepEqual(own.page.value, { title: 'A letter', text: 'Dear friend' });
});

test('refusals say what is wrong in plain words', () => {
  const { act, refuse, own } = start();
  const why = (reason: Reason, name = 'sword', label = 'Drop') => {
    act(name, label);
    return refuse(reason)!;
  };
  for (const reason of Object.values(Reason)) if (typeof reason === 'number') assert.match(why(reason), /^[A-Z].+[.!]$/);
  assert.match(why(Reason.CURSED, 'ring', 'Take off'), /curse/);
  assert.match(why(Reason.NO_BAG_SLOT, 'quiver', 'Use for weapons'), /with your weapons/);
  own.meet(lies(5, { kind: Thing_Kind.CHEST, name: 'chest' }));
  assert.match(refuse(Reason.TRAPPED)!, /trap on the chest.*open it now/);
  own.money!.drop(5);
  assert.equal(refuse(Reason.GONE), 'You do not have that much money.');
  assert.equal(own.denied(999, Reason.GONE), false, 'not one of these');
});

test('whoever may not call the weather is told why, and for how long', () => {
  const { act, own, notes } = start();
  const why = (reason: Reason, seconds?: number) => {
    act('letter', 'Read');
    assert.ok(own.denied(notes.length + 1, reason, seconds));
    assert.equal(own.refused.value!.text, notes.at(-1), 'also beside the inventory');
    return notes.at(-1);
  };
  const waits = [3600, 2520, 2461, 61, 60, 1, 0].map((seconds) => /^The sky needs rest\. Try again in (.+)\.$/.exec(why(Reason.WEATHER_CALLED, seconds)!)?.[1]);
  assert.deepEqual(waits, ['60 minutes', '42 minutes', '42 minutes', '2 minutes', 'a minute', 'a minute', 'a minute']);
  assert.equal(why(Reason.NO_WEATHER_HERE), 'Nothing happens. It only works under the open sky, outside of towns.');
});

test('money shows as the fewest coins', () => {
  assert.deepEqual([0n, 1n, 100n, 10_203n, 1_000_000n, 1_230_000_000n].map(coins), ['none', '1 copper', '1 silver', '1 gold, 2 silver, 3 copper', '1 jade', '12 amber, 3 mithril']);
});

test('what others can see is told by its places, and changes with the inventory', () => {
  // Pictures have the length of their name for a number here.
  const on = (id: number, slot: Slot) => item(id, 'x'.repeat(id), ItemGroup.CLOTHING, { fits: slot, worn: slot });
  const slots = [Slot.RANGED, Slot.WEAPON, Slot.SHIELD, Slot.HANDS, Slot.HEAD, Slot.NECK, Slot.FEET, Slot.LEGS, Slot.BODY, Slot.CLOAK, Slot.RIGHT_RING, Slot.BELT, Slot.LIGHT, Slot.TALISMAN];
  const { own, tell } = start(slots.map((slot, at) => on(at + 1, slot)));
  const worn = wornBy(own);
  const told = () => worn.value.map(({ slot, face }) => `${slot} ${face}`).join();
  assert.equal(told(), 'cloak 10,body 9,legs 8,feet 7,neck 6,head 5,hands 4,shield 3,weapon 2,ranged 1');
  tell({ gone: [2, 3, 4, 5, 6, 7, 8, 9], items: [{ ...on(10, Slot.CLOAK), worn: Slot.UNSPECIFIED }] });
  assert.equal(told(), 'ranged 1');
});

test('what may be of use on something nearby can be tried, and nothing else', () => {
  const SAW = item(20, 'saw', ItemGroup.KEYS);
  const { own, notes, does, act, done, refuse, open } = start([SAW, item(21, 'barrel', ItemGroup.MATERIALS), item(22, 'shovel', ItemGroup.TOOLS, { isUnusable: true }), SACK, SWORD, OIL, item(23, 'gem', ItemGroup.VALUABLES), item(24, 'pot', ItemGroup.MATERIALS, { dye: { name: 'dark_red', colour: 0x01801010 } })]);
  assert.deepEqual(['saw', 'barrel', 'shovel', 'sack', 'sword', 'gem', 'pot'].map((name) => does(name).includes('Use')), [true, true, false, false, false, false, false]);
  assert.equal(does('oil').filter((label) => label === 'Use').length, 1);
  assert.equal(does('saw')[0], 'Use', 'a second click does that');
  assert.deepEqual(act('saw', 'Use'), { case: 'useItem', value: { item: 20 } });
  assert.equal(refuse(Reason.CANNOT_USE), 'Nothing comes of using the saw now.');
  assert.deepEqual(notes.length, 1);
  own.refused.value = undefined;
  act('saw', 'Use');
  own.told('You cut ten branches.');
  assert.deepEqual([own.refused.value, notes.length], [{ text: 'You cut ten branches.' }, 1], 'what comes of it shows over the window, and is a message already');
  done();
  own.refused.value = undefined;
  own.told('It gets dark.');
  assert.equal(own.refused.value, undefined, 'and nothing else that is told');
  open(50, []);
  assert.match(does('saw')[0]!, /^Put into/, 'unless something is open');
});

test('a load above the limit slows by 5 % for each tenth of it, up to half', () => {
  const { own, tell } = start([]);
  const slow = (grams: number) => { tell({ load: { grams, limitGrams: 5000 } }); return own.slowness; };
  assert.deepEqual([0, 5000, 5001, 5499, 5500, 7000, 9499, 9500, 50_000].map(slow), [0, 0, 5, 5, 10, 25, 45, 50, 50]);
});

test('every place has a square of its own beside the figure or under it', () => {
  const { own } = start([]);
  const all = Object.values(Slot).flatMap((slot) => (typeof slot === 'number' && slot !== Slot.UNSPECIFIED ? [slot as Slot] : []));
  assert.deepEqual(own.outfit.places.map(({ id }) => id).sort((a, b) => a - b), all);
  assert.deepEqual(all.filter((slot) => SHOWN[slot] === undefined), [], 'gear can be drawn there');
  assert.equal(new Set(all.map((slot) => SHOWN[slot])).size, all.length);
  const count = (page: string, side: string) => own.outfit.places.filter(({ at }) => at?.page === page && at.side === side).length;
  assert.deepEqual(['clothes', 'jewellery'].map((page) => ['left', 'right', 'under'].map((side) => count(page, side))), [[4, 4, 9], [4, 4, 4]]);
});

test('jewellery for a place without a hole stays in the bag, and the player hears why', () => {
  const { own, act, refuse } = start([item(1, 'nose ring', ItemGroup.JEWELLERY, { fits: Slot.NOSE })]);
  assert.deepEqual(own.outfit.fitting(own.outfit.places.find(({ id }) => id === Slot.NOSE)!).map(({ id }) => id), [1]);
  act('nose ring', 'Wear');
  assert.equal(refuse(Reason.NOT_PIERCED), 'The nose ring needs a hole there first. A jeweller can make one.');
});
