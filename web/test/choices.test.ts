import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bodyFor, chosenLook, readChoices, valueOf, withValues } from '../src/assets/choices.ts';
import { lookOf } from '../src/assets/figures.ts';
import { CHOICES_FILE, LAYERS_FILE, OUTFITS } from './fake-figures.ts';

const CHOICES = readChoices(CHOICES_FILE, ['man', 'woman']);
const PLAIN = lookOf(OUTFITS, 'man', 'Mira');
const look = (pairs: number[], { people = 1, has = () => true, plain = PLAIN }: { people?: number; has?: (shape: string) => boolean; plain?: typeof PLAIN } = {}) => chosenLook(CHOICES, plain, { people, pairs }, has);
const hair = ({ parts }: ReturnType<typeof look>) => parts!.find(({ shape }) => shape.startsWith('hair'));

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
