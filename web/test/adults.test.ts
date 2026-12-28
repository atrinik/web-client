import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readAdults } from '../src/assets/adults.ts';
import { readChoices } from '../src/assets/choices.ts';
import { ADULTS_FILE, BUILDS, CHOICES_FILE, COLOURS, FILES, PEOPLE_FILE } from './fake-figures.ts';

const CHOICES = readChoices(CHOICES_FILE, ['man', 'woman']);
const read = (file: unknown, looks = FILES.looks, choices: typeof CHOICES | undefined = CHOICES) => readAdults(file, ['man', 'woman'], BUILDS, looks, choices);
const dye = (name: keyof typeof COLOURS) => 0x0100_0000 + COLOURS[name];

test('the list of grown people says what a player would have chosen and what they would wear', () => {
  const adults = read(ADULTS_FILE);
  assert.deepEqual([...adults.keys()], ['guard', 'constructor']);
  assert.deepEqual(adults.get('guard'), {
    image: 'man.1', shows: { body: 'man', gear: {
      conditions: [], chosen: { people: 0, pairs: [2, 1, 3, 2, 4, 2] },
      parts: [
        { slot: 'worn', name: 'plate', colours: [dye('steel')], magic: 0 }, { slot: 'worn', name: 'trousers', colours: [dye('blue')], magic: 0 },
        { slot: 'weapon', name: 'spear', colours: [dye('bronze')], magic: 0 }, { slot: 'ranged', name: 'bow', colours: [dye('gold')], magic: 0 },
      ],
    } },
  });
  assert.deepEqual(adults.get('constructor')!.shows!.gear.chosen!.pairs, [2, 2, 3, 1, 4, 0, 8, 0], 'none is chosen, too');
  assert.equal(read(PEOPLE_FILE).size, 0, 'older lists have none');
});

test('without the lists of choices or things they keep their old pictures', () => {
  for (const adults of [readAdults(ADULTS_FILE, ['man', 'woman'], BUILDS, undefined, CHOICES), readAdults(ADULTS_FILE, ['man', 'woman'], BUILDS, FILES.looks)]) assert.deepEqual([...adults], [['guard', { image: 'man.1' }], ['constructor', {}]]);
});

test('a list of grown people that is not as known is refused', () => {
  const changed = (change: (person: any) => void) => { const file = structuredClone(ADULTS_FILE); change(file.adults.guard); return () => read(file); };
  assert.throws(() => read({ ...ADULTS_FILE, version: 2 }), /version 2/);
  assert.throws(() => read({ ...ADULTS_FILE, adults: [] }), /adults is no object/);
  assert.throws(changed((person) => (person.figure = 'ogre')), /guard cannot be a ogre/);
  assert.throws(changed((person) => delete person.chosen), /what is chosen for guard/);
  for (const name of ['skin', 'hair_style', 'hair_colour']) assert.throws(changed((person) => delete person.chosen[name]), new RegExp(`guard has no ${name}`));
  assert.throws(changed((person) => (person.chosen.body = 'man')), /cannot choose body/);
  assert.throws(changed((person) => (person.chosen.wings = 'big')), /cannot choose wings/);
  assert.throws(changed((person) => (person.chosen.skin = 'green')), /the skin of guard is unknown: green/);
  assert.throws(changed((person) => (person.chosen.skin = 'none')), /the skin of guard is unknown/, 'nobody is without a colour');
  assert.throws(changed((person) => (person.wears = 'plate_mail')), /what guard wears is no list/);
  assert.throws(changed((person) => (person.wears = ['constructor'])), /unknown thing: constructor/);
  assert.throws(changed((person) => (person.wears = [['shirt', 'pink']])), /a colour of guard is unknown: pink/);
  assert.throws(changed((person) => (person.weapon = 3)), /a thing of guard is no line/);
  assert.throws(changed((person) => (person.image = '')), /the image of guard/);
});
