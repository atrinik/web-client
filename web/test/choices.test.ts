import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyFor, chosenLook, ownPieces, readChoices, valueOf, withValues } from '../src/assets/choices.ts';
import { lookOf } from '../src/assets/figures.ts';
import { CHOICES_FILE, DWARVES, LAYERS_FILE, OUTFITS, THELRA_FILE } from './fake-figures.ts';

const CHOICES = readChoices(CHOICES_FILE, ['man', 'woman']);
const PLAIN = lookOf(OUTFITS, 'man', 'Mira');
const look = (pairs: number[], { people = 1, has = () => true, plain = PLAIN }: { people?: number; has?: (shape: string) => boolean; plain?: typeof PLAIN } = {}) => chosenLook(CHOICES, plain, { people, pairs }, has);
const hair = ({ parts }: ReturnType<typeof look>) => parts!.find(({ shape }) => shape.startsWith('hair'));

test('a people can have a description, and without a proper one the list is as good', () => {
  const told = (description: unknown) => readChoices({ ...CHOICES_FILE, peoples: CHOICES_FILE.peoples.map((people) => ({ ...people, description })) }, ['man', 'woman']).peoples.get(1)!.description;
  assert.deepEqual([told('They live here.'), told(''), told(5), told(undefined), CHOICES.peoples.get(1)!.description], ['They live here.', undefined, undefined, undefined, undefined]);
});

test('who has chosen nothing looks exactly as before', () => {
  for (const pairs of [[], [90, 5], [2, 999], [3, 0], [4, 77]]) assert.equal(look(pairs), PLAIN, pairs.join());
});

test('a chosen colour takes the place of that of the name, and all else stays', () => {
  const [skin, both] = [look([2, 1]), look([2, 2, 3, 1])];
  assert.deepEqual(skin, { ...PLAIN, dyes: [0xf8dfd0] });
  assert.deepEqual([both.dyes, hair(both)], [[0x4a3029], { shape: 'hair', dyes: [0x1c1f2b] }]);
  assert.deepEqual(both.parts!.slice(1), PLAIN.parts!.slice(1), 'the clothes are those of the name');
  assert.deepEqual(hair(look([3, 0x0100_0000])), { shape: 'hair', dyes: [0] }, 'a free colour, here black');
});

test('a style has the colour of the hair, chosen or not, and 0 is none', () => {
  const byName = hair(PLAIN)!.dyes;
  assert.deepEqual(hair(look([4, 1])), { shape: 'hair_long', dyes: byName });
  assert.deepEqual(hair(look([3, 2, 4, 1])), { shape: 'hair_long', dyes: [0xc4203a] });
  assert.equal(hair(look([4, 0])), undefined);
  assert.equal(look([4, 1], { has: (shape) => shape !== 'hair_long' }), PLAIN, 'without its picture it counts as not chosen');
});

test('a beard has the colour of the hair, also of hair that is not there, until it has one of its own', () => {
  const beard = (...pairs: number[]) => look([...pairs]).parts!.find(({ shape }) => shape === 'beard_full')?.dyes;
  const byName = hair(PLAIN)!.dyes;
  assert.deepEqual([beard(8, 1), beard(4, 0, 8, 1), beard(8, 1, 9, 0)], [byName, byName, byName]);
  assert.deepEqual([beard(3, 2, 8, 1), beard(3, 2, 4, 0, 8, 1, 9, 0), beard(3, 0x0100_0000, 8, 1)], [[0xc4203a], [0xc4203a], [0]]);
  assert.deepEqual([beard(3, 2, 8, 1, 9, 1), hair(look([3, 2, 8, 1, 9, 1]))!.dyes], [[0x1c1f2b], [0xc4203a]]);
  assert.deepEqual(beard(3, 2, 8, 1, 9, 99), [0xc4203a], 'a colour that is not known counts as not chosen');
  assert.equal(beard(8, 0), undefined);
});

test('a body has its own ears, hair and beard, in the colours of the name', () => {
  const choices = readChoices(DWARVES.choices, ['man', 'woman', 'dwarf_man']);
  const plain = lookOf(DWARVES.outfits, 'dwarf_man', 'Mira', choices);
  const [skin, byName] = [PLAIN.dyes, hair(PLAIN)!.dyes];
  assert.deepEqual(plain, { body: 'dwarf_man', dyes: skin, parts: [{ shape: 'hair_long', dyes: byName }, { shape: 'beard_full', dyes: byName }, { shape: 'ears_round', dyes: skin }, ...PLAIN.parts!.slice(1)] }, 'with the clothes that a man of this name has');
  const dwarf = (...pairs: number[]) => chosenLook(choices, plain, { people: 3, pairs }, () => true);
  assert.equal(dwarf(), plain);
  assert.deepEqual(dwarf(2, 1, 3, 2).parts!.slice(0, 3), [{ shape: 'hair_long', dyes: [0xc4203a] }, { shape: 'beard_full', dyes: [0xc4203a] }, { shape: 'ears_round', dyes: [0xf8dfd0] }]);
  assert.deepEqual(dwarf(4, 0, 8, 0, 10, 2).parts!.slice(0, 2), [{ shape: 'ears_leaf', dyes: skin }, PLAIN.parts![1]], 'ears keep the colour of the skin, whatever else is gone');
  assert.deepEqual(dwarf(4, 0, 8, 0).parts!.length, PLAIN.parts!.length);
  assert.deepEqual([ownPieces(choices, 'man'), ownPieces(undefined, 'man'), ownPieces(choices, 'ogre_man')], [[{ shape: 'hair', colours: ['hair'] }], [{ shape: 'hair', colours: ['hair'] }], []]);
  assert.equal(JSON.stringify(lookOf(DWARVES.outfits, 'man', 'Mira', choices)), JSON.stringify(PLAIN), 'a man looks as he did');
});

test('ears have fur in the colour of the hair, and horns and the tip of a tail have a colour of their own', () => {
  const choices = readChoices(THELRA_FILE, ['man', 'woman']);
  const plain = lookOf(OUTFITS, 'man', 'Mira', choices);
  const [skin, byName] = [PLAIN.dyes![0]!, hair(PLAIN)!.dyes![0]!];
  assert.deepEqual(plain.parts!.slice(0, 2), [{ shape: 'hair', dyes: [byName] }, { shape: 'ears_upright', dyes: [skin, byName] }], 'also for whoever has chosen nothing');
  const thelra = (...pairs: number[]) => Object.fromEntries(chosenLook(choices, plain, { people: 4, pairs }, () => true).parts!.map(({ shape, dyes }) => [shape, dyes]));
  assert.equal(chosenLook(choices, plain, { people: 4, pairs: [11, 0, 13, 0, 12, 2, 15, 2] }, () => true), plain, 'colours of what is not there');
  assert.deepEqual(thelra(2, 1, 3, 2)['ears_upright'], [0xf8dfd0, 0xc4203a]);
  assert.deepEqual(thelra(4, 0, 3, 2)['ears_upright'], [skin, 0xc4203a], 'also on a bald head');
  assert.deepEqual(thelra(10, 2, 3, 2)['ears_broad'], [skin], 'these have no fur');
  assert.deepEqual([thelra(11, 1)['horn_small'], thelra(11, 1, 3, 2, 12, 2)['horn_small'], thelra(11, 1, 12, 99)['horn_small']], [[0xc9b590], [0x4a4038], [0xc9b590]]);
  assert.deepEqual([thelra(13, 1)['tail'], thelra(13, 1, 3, 2)['tail'], thelra(13, 1, 3, 2, 14, 1, 15, 1)['tail']], [[byName, 0xe4e1da], [0xc4203a, 0xe4e1da], [0x1c1f2b, 0x1c1f2b]]);
  assert.deepEqual(thelra(13, 1, 14, 0, 15, 0x0100_0000)['tail'], [byName, 0]);

  const file = structuredClone(THELRA_FILE);
  for (const body of file.peoples[0]!.bodies) body.own = [{ option: 10, shape: 'ears_upright' }, { option: 13, shape: 'tail' }];
  const bald = readChoices(file, ['man', 'woman']);
  const own = lookOf(OUTFITS, 'man', 'Mira', bald);
  assert.deepEqual(own.parts!.slice(0, 2), [{ shape: 'ears_upright', dyes: [skin, byName] }, { shape: 'tail', dyes: [byName, 0xe4e1da] }], 'a tail of its own');
  assert.deepEqual(chosenLook(bald, own, { people: 4, pairs: [4, 1] }, () => true).parts![0], { shape: 'hair_long', dyes: [byName] }, 'the fur tells the colour of the hair');
});

test('a second colour and a usual one are refused where they make no sense', () => {
  const changed = (number: number, change: (option: any) => void) => { const file = structuredClone(THELRA_FILE) as any; change(file.options.find((option: any) => option.number === number)); return () => readChoices(file, []); };
  assert.throws(changed(10, (ears) => (ears.also_coloured_by = 3)), /no list/);
  assert.throws(changed(10, (ears) => (ears.also_coloured_by = ['hair'])), /no number/);
  assert.throws(changed(10, (ears) => delete ears.coloured_by), /no first/);
  assert.throws(changed(10, (ears) => (ears.values[1].areas = 0)), /the areas of broad/);
  assert.throws(changed(12, (horns) => (horns.usual = 9)), /usual/);
  assert.throws(changed(14, (tail) => (tail.usual = 1)), /usual/, 'it follows the hair');
  assert.throws(changed(11, (horns) => (horns.usual = 1)), /usual/, 'no colour');
});

test('two peoples can have the same body with other ears', () => {
  const file = structuredClone(DWARVES.choices) as any;
  file.peoples.push({ number: 7, name: 'elf', bodies: [{ body: 1, figure: 'dwarf_man', own: [{ option: 4, shape: 'hair_long' }, { option: 10, shape: 'ears_leaf' }] }], animations: [{ animation: 'elf_male', body: 1 }] });
  const choices = readChoices(file, ['man', 'woman', 'dwarf_man']);
  const plain = lookOf(DWARVES.outfits, 'dwarf_man', 'Mira', choices);
  const { parts } = chosenLook(choices, plain, { people: 7, pairs: [] }, () => true);
  assert.deepEqual(parts!.slice(0, 2), [{ shape: 'hair_long', dyes: hair(PLAIN)!.dyes }, { shape: 'ears_leaf', dyes: PLAIN.dyes }]);
  assert.equal(parts!.length, PLAIN.parts!.length + 1, 'and nothing of what the others have');
  assert.equal(ownPieces(choices, 'dwarf_man').at(-1)!.shape, 'ears_round', 'whose people is not known has what the first one has');
});

test('with a people that the page does not know the values still count', () => {
  assert.deepEqual(look([2, 1, 3, 1], { people: 77 }), look([2, 1, 3, 1]));
});

test('the chosen body shows, or that of the animation', () => {
  const body = (animation: string, people: number, pairs: number[]) => bodyFor(CHOICES, animation, { people, pairs })?.body;
  assert.equal(bodyFor(CHOICES, 'human_male')?.body, 'man');
  assert.deepEqual([body('human_male', 1, [1, 2]), body('human_female', 1, [1, 1]), body('human_male', 1, [])], ['woman', 'man', 'man']);
  assert.equal(body('human_male', 77, [1, 2]), 'man', 'not of a people that is not known');
  assert.equal(body('human_male', 1, [1, 9]), 'man', 'nor one that is not known');
  assert.equal(body('ogre_male', 5, []), undefined, 'a body without pictures here');
  assert.equal(body('ogre_male', 1, [1, 2]), 'woman');
  assert.equal(body('rat', 1, [1, 2]), undefined, 'whoever is no person stays what they are');
  assert.equal(bodyFor(CHOICES, 'constructor'), undefined);
});

test('an option of a kind that the page does not know is left out', () => {
  assert.deepEqual([...CHOICES.options.keys()], [1, 2, 3, 4, 8, 9]);
});

test('layers that are not as known are refused', () => {
  for (const layers of ['x', [{}], [{ ending: '_tips' }], [{ ending: '', coloured_by: 6 }], [{ ending: '_tips', coloured_by: 'tips' }]]) {
    assert.throws(() => readChoices({ ...LAYERS_FILE, options: LAYERS_FILE.options.map((option) => ('layers' in option ? { ...option, layers } : option)) }, ['man']), /choices\.json/, JSON.stringify(layers));
  }
});

test('a list that is not as known is refused', () => {
  const changed = (change: (file: any) => void) => { const file = structuredClone(CHOICES_FILE); change(file); return () => readChoices(file, []); };
  assert.throws(changed((file) => (file.version = 2)), /version 2/);
  assert.throws(changed((file) => (file.options[1].values[0].colour = 'red')), /the colour ivory/);
  assert.throws(changed((file) => delete file.options[3].values[0].shape), /shape of long/);
  assert.throws(changed((file) => (file.options[1].number = 1)), /twice/);
  assert.throws(changed((file) => (file.peoples[0].bodies = {})), /no list/);
  assert.throws(changed((file) => (file.options[2].values[0].number = 0)), /no number/);
  assert.throws(() => readChoices(null, []), /no object/);
});

test('choices are put together in the order of their options', () => {
  assert.deepEqual(withValues([1, 2, 90, 7], new Map([[3, 4], [1, 1]])), [1, 1, 3, 4, 90, 7]);
  assert.deepEqual([valueOf({ pairs: [1, 2, 4, 0] }, 4), valueOf({ pairs: [1, 2] }, 2)], [0, undefined]);
});

test('streaks, tips and shadows lie right over a chosen style, each only if it has a picture and a colour', () => {
  const choices = readChoices(LAYERS_FILE, ['man', 'woman']);
  const all = ['hair', 'hair_long', 'hair_long_shade', 'hair_long_streaks', 'hair_long_tips', 'hair_shaved', 'hair_shaved_shade', 'hair_shaved_streaks', 'beard_full'];
  const over = (pairs: number[], shapes = all) => chosenLook(choices, PLAIN, { people: 1, pairs }, (shape) => shapes.includes(shape)).parts!.filter(({ shape }) => /hair|beard/.test(shape)).map(({ shape, dyes }) => [shape, dyes![0]]);
  const [raven, crimson, ash] = [0x1c1f2b, 0xc4203a, 0x777777];
  assert.deepEqual(over([3, 1, 4, 1, 5, 2, 6, 3, 7, 1]), [['hair_long', raven], ['hair_long_shade', raven], ['hair_long_streaks', crimson], ['hair_long_tips', ash]]);
  // An unknown name would be looked up without its last word, and dye all the hair.
  assert.deepEqual(over([3, 1, 4, 2, 6, 2]), [['hair_shaved', raven]], 'shaved hair with a colour for the tips');
  assert.deepEqual(over([3, 1, 4, 1, 5, 2], all.filter((shape) => shape !== 'hair_long_streaks')), [['hair_long', raven]], 'the picture is lost for now');
  assert.deepEqual(over([3, 1, 4, 1, 5, 0, 6, 99]), [['hair_long', raven]], 'none, and one that is not known');
  assert.deepEqual(over([3, 1, 5, 2, 7, 2]), [['hair', raven]], 'no style was chosen');
  assert.deepEqual(over([3, 1, 4, 0, 5, 2, 8, 1]), [['beard_full', raven]], 'a bald head');
});
