import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signal } from '@preact/signals';
import { COLOURS, LOOKS_FILE } from './fake-figures.ts';
import { partsOf, piecesOf, readLooks, type Gear, type GearPart } from '../src/assets/looks.ts';
import type { Outfit, Place, Thing } from '../src/play/inventory.ts';
import { wornBy } from '../src/play/worn.ts';

const LOOKS = readLooks(LOOKS_FILE);
/** Where the pieces go, as in the real files. */
const PLACES: Readonly<Record<string, string>> = {
  shirt: 'shirt', sleeves: 'sleeves', boots: 'boots', plate: 'chest', greaves: 'legs', robe: 'robe', cloak: 'back', helmet: 'head', axe: 'weapon', spear: 'weapon', bow: 'bow', shield: 'shield', drawers: 'under_low', socks: 'legs_low',
};
const gear = (...parts: Partial<GearPart>[]): Gear => ({ parts: parts.map((part) => ({ slot: 'body', name: '', colours: [], magic: 0, ...part })), conditions: [] });
const worn = (...items: (readonly [slot: string, picture: string])[]): Gear => ({ parts: items.flatMap(([slot, picture]) => partsOf(LOOKS, slot, picture)), conditions: [] });
const pieces = (what: Gear, shoots = false, body: 'man' | 'woman' = 'man') => piecesOf(LOOKS, body, what, (shape) => (Object.hasOwn(PLACES, shape) ? PLACES[shape] : undefined), shoots);
const shapes = (...given: Parameters<typeof pieces>) => pieces(...given).map(({ shape }) => shape);

test('an item shows what the list says of its picture, whatever the number of that', () => {
  const steel = [{ slot: 'body', name: 'plate', colours: [0x01000000 + COLOURS.steel], magic: 0 }];
  for (const picture of ['plate_mail.101', 'plate_mail.999', 'plate_mail']) assert.deepEqual(partsOf(LOOKS, 'body', picture), steel, picture);
  for (const picture of ['ring_gold.101', 'whip.101', 'arrow.101', '', 'constructor', '__proto__.1', 'plate']) assert.deepEqual(partsOf(LOOKS, 'body', picture), [], picture || 'none');
});

test('a role becomes the pieces of each body, each area with its own colour', () => {
  const { linen, brown } = COLOURS;
  assert.deepEqual(pieces(worn(['body', 'coat.1'])), [{ shape: 'shirt', dyes: [linen, brown] }, { shape: 'sleeves', dyes: [linen] }]);
  assert.deepEqual(pieces(worn(['body', 'coat.1']), false, 'woman'), [{ shape: 'shirt', dyes: [brown, linen] }, { shape: 'sleeves', dyes: [brown] }]);
});

test('an item can have four colours', () => {
  assert.deepEqual(pieces(worn(['body', 'dress.1'])), [{ shape: 'robe', dyes: [COLOURS.blue, COLOURS.gold, COLOURS.white, COLOURS.brown] }]);
});

test('of two things at one place the first one shows', () => {
  assert.deepEqual(pieces(worn(['cloak', 'robe_midnight.1'], ['body', 'dress.1'])), [{ shape: 'robe', dyes: [COLOURS.silver] }]);
  assert.deepEqual(pieces(worn(['legs', 'chausses.1'], ['feet', 'leggings_plate.1'])), [{ shape: 'greaves', dyes: [COLOURS.iron] }]);
  assert.deepEqual(shapes(worn(['cloak', 'cape.1'], ['body', 'plate_mail.1'], ['legs', 'chausses.1'], ['feet', 'high_boots.1'])), ['cloak', 'plate', 'greaves', 'boots'], 'and all of what is at different ones');
});

test('of weapon and bow only one shows: the weapon, and the bow after a shot', () => {
  const both = worn(['shield', 'buckler.1'], ['weapon', 'axe.1'], ['ranged', 'bow.1']);
  assert.deepEqual([shapes(both), shapes(both, true)], [['shield', 'axe'], ['shield', 'bow']]);
  assert.deepEqual([shapes(worn(['ranged', 'bow.1'])), shapes(worn(['weapon', 'axe.1']), true)], [['bow'], ['axe']], 'or whichever there is');
  assert.deepEqual(shapes(worn(['weapon', 'axe.1'], ['ranged', 'crossbow.1']), true), ['axe'], 'a crossbow has no picture');
  assert.deepEqual(shapes(worn(['ranged', 'bow.1'], ['weapon', 'axe.1'])), ['axe'], 'in whatever order they come');
  assert.deepEqual(shapes(gear({ slot: 'ranged', name: 'blowpipe' }, { slot: 'weapon', name: 'axe' }), true), ['axe'], 'nor does one that the page does not know take its place');
});

test('underclothes show only while nothing is worn over them, even without a picture', () => {
  const [drawers, socks] = [{ slot: 'underclothes', name: 'drawers' }, { slot: 'socks', name: 'socks' }];
  assert.deepEqual(shapes(gear(drawers)), ['drawers']);
  assert.deepEqual(shapes(gear({ slot: 'legs', name: 'greaves' }, drawers)), ['greaves'], 'trousers');
  assert.deepEqual(shapes(gear({ slot: 'body', name: 'shirt' }, socks, drawers)), ['shirt', 'sleeves', 'socks'], 'a shirt, and socks have nothing to do with it');
  assert.deepEqual(shapes(gear(drawers, { slot: 'body', name: 'whatever' })), [], 'something that the page does not know, in any order');
  assert.deepEqual(shapes(gear({ slot: 'cloak', name: 'cloak' }, { slot: 'feet', name: 'boots' }, drawers)), ['cloak', 'boots', 'drawers']);
  assert.deepEqual(shapes(gear({ slot: 'worn', name: 'drawers' }, { slot: 'worn', name: 'greaves' })), ['greaves'], 'nor for the people of the world, who have no slots');
});

test('what a server says of others goes the same way', () => {
  assert.deepEqual(pieces(gear({ name: 'plate', colours: [0x01000000] }, { slot: 'cloak', name: 'cloak', colours: [0] }, { slot: 'head', name: 'helmet' })), [
    { shape: 'plate', dyes: [0] }, { shape: 'cloak', dyes: [null] }, { shape: 'helmet', dyes: [] },
  ], 'black is a colour, and 0 or none is as it is drawn');
  assert.deepEqual(shapes(gear({ name: '', magic: 2 }, { name: 'wings' }, { name: '__proto__' }, { name: 'constructor' }, { name: 'plate', magic: 1 })), ['plate'], 'nothing for what has no picture, and none that the page does not know');
  const many = Array.from({ length: 32 }, () => ({ name: '' }));
  assert.deepEqual([shapes(gear(...many.slice(1), { name: 'plate' })), shapes(gear(...many, { name: 'plate' }))], [['plate'], []], '32 parts at most');
});

test('a list that is not as known is refused as a whole', () => {
  const { items, bodies } = LOOKS_FILE;
  for (const [what, file] of Object.entries({
    'no object': null, 'a page': '<!doctype html>', 'a list': [], 'a newer one': { ...LOOKS_FILE, version: 2 }, 'no version': { items }, 'no items': { ...LOOKS_FILE, items: undefined },
    'no such colour': { ...LOOKS_FILE, items: { axe: [['axe', 'pink']] } }, 'a colour that is none': { ...LOOKS_FILE, colours: { metals: { steel: 'red' } } }, 'an item without a list': { ...LOOKS_FILE, items: { axe: 'axe' } },
    'a part without a name': { ...LOOKS_FILE, items: { axe: [[]] } }, 'no bodies': { ...LOOKS_FILE, bodies: undefined }, 'an area that is none': { ...LOOKS_FILE, bodies: { ...bodies, man: { shirt: [['shirt', -1]] } } },
    'too many colours': { ...LOOKS_FILE, items: { axe: [['axe', 'wood', 'wood', 'wood', 'wood', 'wood']] } },
  })) assert.throws(() => readLooks(file), /looks\.json/, what);
});

test('the outfit tells what can be seen, first what goes first, and the same list while that stays the same', () => {
  const place = (id: number, slot?: Place['slot']): Place => ({ id, name: `${id}`, slot });
  const on = signal<Readonly<Record<number, number>>>({ 1: 71, 2: 72, 3: 73, 4: 74, 6: 76, 7: 77 });
  const other = signal(0);
  const outfit = {
    places: [place(1), place(2, 'body'), place(3, 'cloak'), place(4, 'ranged'), place(5, 'weapon'), place(6, 'feet'), place(7, 'legs')],
    in: ({ id }: Place) => { void other.value; return on.value[id] === undefined ? undefined : { face: on.value[id] } as Thing; },
  } as unknown as Outfit;
  const all = wornBy({ outfit });
  const before = all.value;
  assert.deepEqual(before, [{ slot: 'cloak', face: 73 }, { slot: 'body', face: 72 }, { slot: 'legs', face: 77 }, { slot: 'feet', face: 76 }, { slot: 'ranged', face: 74 }]);
  other.value = 1;
  on.value = { ...on.value, 1: 99 };
  assert.equal(all.value, before, 'another ring is nothing to see');
  on.value = { ...on.value, 2: 78 };
  assert.deepEqual(all.value, before.map((each) => (each.slot === 'body' ? { slot: 'body', face: 78 } : each)), 'another armour is');
  on.value = { 5: 75 };
  assert.deepEqual(all.value, [{ slot: 'weapon', face: 75 }]);
  on.value = { 4: 75 };
  assert.deepEqual(all.value, [{ slot: 'ranged', face: 75 }], 'the same thing in another place');
});
