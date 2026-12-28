import assert from 'node:assert/strict';
import { test } from 'node:test';
import { effect, signal } from '@preact/signals';
import { readChoices } from '../src/assets/choices.ts';
import { Bodies, type BodyFile } from '../src/assets/bodies.ts';
import { lookOf, type FigureFiles, type Look } from '../src/assets/figures.ts';
import type { Gear } from '../src/assets/looks.ts';
import { Choosing, grouped, type Choice, type Offer, type Sitter } from '../src/play/choosing.ts';
import { bodiesOf, BODY_FILES, CHOICES_FILE, DWARVES, FILES, LAYERS_FILE, THELRA_FILE } from './fake-figures.ts';

/** The made-up pictures, with those of long hair for these bodies. */
function files(...long: readonly ('man' | 'woman')[]): FigureFiles {
  const of = (size: 'fine' | 'half', body: 'man' | 'woman') => {
    const file = BODY_FILES[body][size] as { shapes: Record<string, unknown> };
    const other = { ...file.shapes['hair'] as object, areas: ['fur'] };
    return long.includes(body) ? { ...file, shapes: { ...file.shapes, hair_long: other, beard_full: { ...other, areas: ['skin'] } } } : file;
  };
  return { ...FILES, bodies: bodiesOf({ man: { fine: of('fine', 'man'), half: of('half', 'man') }, woman: { fine: of('fine', 'woman'), half: of('half', 'woman') } }), choices: readChoices(CHOICES_FILE, ['man', 'woman']) };
}
const OFFER: Offer = { people: 1, options: [{ option: 1, values: [2, 1] }, { option: 2, values: [1, 2, 55] }, { option: 4, values: [1, 0] }, { option: 3, values: [2, 1] }, { option: 90, values: [0, 7] }] };
const HELM: Gear['parts'][number] = { slot: 'head', name: 'helmet', colours: [0x0100_2001], magic: 0 };
const SWORD: Gear['parts'][number] = { slot: 'weapon', name: 'sword', colours: [], magic: 0 };

function choosing({ sitter = {}, pictures = files('man', 'woman'), ...more }: { offer?: Offer | undefined; sitter?: Partial<Sitter>; pictures?: FigureFiles } = {}) {
  const offer = 'offer' in more ? more.offer : OFFER;
  const [who, what] = [signal<Sitter>({ name: 'Mira', animation: 'human_male', ...sitter }), signal(offer)];
  const looks = new Choosing(() => pictures, () => what.value, () => who.value);
  return { looks, who, what, names: () => looks.choices.map(({ name }) => name), one: (name: string) => looks.choices.find((choice) => choice.name === name)! };
}

test('it shows what is offered as far as the page can draw it, in the order of the server and with names', () => {
  const { looks, names, one } = choosing();
  assert.deepEqual(names(), ['Body', 'Skin', 'Hair style', 'Hair colour'], 'a size is nothing that this page knows');
  assert.deepEqual(one('Skin').values, [{ number: 1, name: 'Ivory', color: '#f8dfd0' }, { number: 2, name: 'Dark brown', color: '#4a3029' }]);
  assert.deepEqual(one('Hair style').values.map(({ name }) => name), ['Long', 'Bald']);
  assert.deepEqual([one('Body').now?.name, one('Body').isChosen, looks.hasPicked, looks.pairs], ['Man', false, false, []]);
});

test('a style needs its picture for both bodies', () => {
  const { looks, names, one } = choosing({ pictures: files('man') });
  assert.deepEqual(one('Hair style').values.map(({ name }) => name), ['Bald']);
  looks.pick(4, 1);
  assert.equal(names().includes('Hair colour'), true);
});

test('nothing is offered to a people that has nothing, or without pictures', () => {
  for (const off of [{ offer: undefined }, { offer: { people: 3, options: OFFER.options } }, { offer: { people: 5, options: OFFER.options }, sitter: { animation: 'ogre_male' } }, { offer: { people: 99, options: OFFER.options } }]) {
    assert.deepEqual(choosing(off).names(), []);
  }
  const { looks } = choosing();
  const without = new Choosing(() => undefined, () => OFFER, () => ({ name: 'Mira', animation: 'human_male' }));
  assert.deepEqual([without.choices, without.then, looks.then?.body], [[], undefined, 'man']);
});

test('a dwarf without a choice has ears and a beard, and shows the colour of the hair that is his', () => {
  const list = structuredClone(DWARVES.choices) as any;
  const dwarf = list.peoples.find(({ name }: { name: string }) => name === 'dwarf');
  dwarf.bodies[0].figure = 'man';
  list.peoples = [dwarf];
  const pictures = { ...files('man', 'woman'), choices: readChoices(list, ['man', 'woman']) };
  const { looks, one, who } = choosing({ pictures, sitter: { name: 'Borin', animation: 'dwarf_male' }, offer: { people: 3, options: [{ option: 3, values: [1, 2] }, { option: 4, values: [1, 0] }, { option: 8, values: [1, 0] }, { option: 9, values: [0, 1] }] } });
  assert.deepEqual([one('Hair style').now?.name, one('Beard').now?.name], ['Long', 'Full'], 'they are his own');
  const byName = one('Beard colour').values[0]!.color;
  assert.match(byName!, /^#/);
  who.value = { name: 'Ingrid', animation: 'dwarf_male' };
  assert.notEqual(one('Beard colour').values[0]!.color, byName);
  looks.pick(4, 0);
  assert.equal(one('Beard').now?.name, 'Full');
});

test('the figure follows the name and the gender where nothing was chosen', () => {
  const { looks, who } = choosing();
  looks.pick(2, 1);
  who.value = { name: 'Theo', animation: 'human_female' };
  assert.deepEqual([looks.then!.body, looks.then!.name, looks.then!.gear.chosen, looks.pairs], ['woman', 'Theo', { people: 1, pairs: [2, 1] }, [2, 1]]);
  looks.pick(1, 1);
  assert.deepEqual([looks.now!.body, looks.then!.body, looks.pairs], ['woman', 'man', [1, 1, 2, 1]]);
  looks.reset();
  assert.deepEqual([looks.then!.body, looks.pairs, looks.isDifferent], ['woman', [], false]);
});

test('what was picked for one people is not sent for another', () => {
  const { looks, what } = choosing();
  looks.pick(2, 1);
  what.value = { people: 1, options: [{ option: 2, values: [2] }] };
  assert.deepEqual([looks.pairs, looks.hasPicked], [[], false]);
  what.value = undefined;
  assert.deepEqual(looks.pairs, []);
});

test('only what can be seen counts as different', () => {
  const chosen = { people: 1, pairs: [2, 2, 4, 0, 90, 5] };
  const { looks, names, one } = choosing({ sitter: { gear: { parts: [], conditions: [], chosen } } });
  assert.deepEqual([names(), one('Skin').now?.name, one('Skin').isChosen, one('Hair style').now?.name], [['Body', 'Skin', 'Hair style'], 'Dark brown', true, 'Bald']);
  looks.pick(2, 2);
  looks.pick(1, 1);
  assert.deepEqual([looks.pairs, looks.isDifferent], [[1, 1], false], 'the body that the character has anyway');
  looks.pick(3, 1);
  assert.equal(looks.isDifferent, false, 'a colour for no hair');
  looks.pick(4, 1);
  assert.deepEqual([looks.isDifferent, looks.pairs, looks.then!.gear.chosen!.pairs], [true, [1, 1, 3, 1, 4, 1], [1, 1, 2, 2, 3, 1, 4, 1, 90, 5]], 'what the page does not know stays');
});

test('the hat is that of the character, or some hat', () => {
  const on = ({ then }: Choosing) => then!.gear.parts.map(({ name }) => name);
  const { looks } = choosing({ sitter: { gear: { parts: [HELM, SWORD], conditions: [3] } } });
  assert.deepEqual([on(looks), looks.then!.gear.conditions], [['sword'], []]);
  looks.hat.value = true;
  assert.deepEqual(on(looks), ['helmet', 'sword']);
  const bare = choosing().looks;
  bare.hat.value = true;
  assert.deepEqual([on(bare), bare.isDifferent], [['hat'], false]);
});

test('what has the same colours shares a list, where the first of it is', () => {
  const colour = (option: number, colours: readonly string[], mayBeNone = false): Choice => ({
    option, name: `${option}`, kind: 'colour', now: undefined, isChosen: false,
    values: [...(mayBeNone ? [{ number: 0, name: 'None' }] : []), ...colours.map((color, at) => ({ number: at + 1, name: color, color }))],
  });
  const style = (option: number): Choice => ({ ...colour(option, []), kind: 'shape', values: [{ number: 1, name: 'long' }] });
  const [skin, hair] = [['#111111', '#222222'], ['#333333', '#444444']];
  const options = (all: readonly Choice[]) => grouped(all).map((group) => group.map(({ option }) => option));
  assert.deepEqual(options([colour(2, skin), colour(3, hair), style(4), style(5)]), [[2], [3], [4], [5]]);
  assert.deepEqual(options([colour(2, skin), colour(3, hair), style(4), colour(6, hair, true), colour(7, [...hair].reverse(), true)]), [[2], [3, 6, 7], [4]]);
  assert.deepEqual(options(choosing().looks.choices), [[1], [2], [4], [3]]);
});

test('there is something to choose once the files of all bodies of a people are there', async (context) => {
  context.mock.method(console, 'warn', () => {});
  for (const fails of [false, true]) {
    const answers = new Map<string, (file: BodyFile | Promise<BodyFile>) => void>();
    const bodies = new Bodies(['man', 'woman', 'dwarf_man'], (body) => new Promise((done) => answers.set(body, done)));
    const { looks } = choosing({ pictures: { ...FILES, bodies, choices: readChoices(CHOICES_FILE, bodies.names) } });
    const seen: unknown[] = [];
    const end = effect(() => { seen.push([looks.isComing, looks.choices.length > 0, looks.isDifferent]); });
    assert.deepEqual([seen, [...answers.keys()].sort()], [[[true, false, false]], ['man', 'woman']], 'nobody asks for those of others');
    answers.get('man')!(BODY_FILES.man);
    await new Promise((done) => setTimeout(done));
    assert.deepEqual(seen.at(-1), [true, false, false]);
    answers.get('woman')!(fails ? Promise.reject(new Error('gone')) : BODY_FILES.woman);
    await new Promise((done) => setTimeout(done));
    assert.deepEqual(seen.at(-1), [false, !fails, false]);
    end();
  }
});

test('a beard has a choice to be like the hair, which stands for having chosen nothing', () => {
  const options = [...OFFER.options, { option: 8, values: [1, 0] }, { option: 9, values: [0, 1, 2] }];
  const { looks, names, one } = choosing({ offer: { people: 1, options } });
  assert.deepEqual([names().includes('Beard colour'), one('Beard').now?.name], [false, 'Clean-shaven']);
  looks.pick(8, 1);
  looks.pick(3, 2);
  assert.deepEqual([one('Beard colour').values.map(({ name }) => name), one('Beard colour').now], [['Like the hair', 'Raven', 'Crimson'], { number: 0, name: 'Like the hair', color: '#c4203a' }]);
  looks.pick(4, 0);
  assert.deepEqual([one('Hair colour').now?.name, one('Beard colour').now?.color], ['Crimson', '#c4203a'], 'the colour of the hair still counts, for the beard');
  looks.pick(9, 1);
  assert.deepEqual([one('Beard colour').now?.name, names().includes('Hair colour')], ['Raven', false]);
  const newer = choosing({ offer: { people: 1, options }, sitter: { gear: { parts: [], conditions: [], chosen: { people: 1, pairs: [3, 2, 8, 1, 9, 99] } } } });
  assert.equal(newer.one('Beard colour').now?.name, 'Like the hair', 'a colour that is not known');
  const same = choosing({ offer: { people: 1, options }, sitter: { gear: { parts: [], conditions: [], chosen: { people: 1, pairs: [8, 1] } } } }).looks;
  same.pick(9, 0);
  assert.deepEqual([same.pairs, same.isDifferent], [[9, 0], false], 'nobody pays for what looks the same');
});

test('hair stands in the way of paying until the figure has shown it', () => {
  const { looks } = choosing();
  const shows = (...shapes: string[]) => looks.seen(looks.then!, { body: looks.then!.body, parts: shapes.map((shape) => ({ shape })) } as Look);
  const why = () => looks.hindrance?.why;
  looks.pick(2, 1);
  assert.equal(why(), undefined, 'a colour needs no picture');
  looks.pick(4, 1);
  assert.deepEqual(looks.hindrance, { why: 'coming', what: 'Long' });
  looks.hat.value = true;
  shows('hair_long');
  assert.equal(why(), 'hidden', 'the hat may hide what is missing');
  looks.hat.value = false;
  shows('hair');
  assert.equal(why(), 'lost');
  looks.hat.value = true;
  shows('hair_long');
  assert.equal(why(), 'hidden', 'its picture has come, under the hat');
  looks.hat.value = false;
  shows('hair');
  shows('hair_long');
  assert.equal(why(), undefined, 'it can come later');
  looks.pick(1, 2);
  assert.equal(why(), 'coming', 'the other body has a picture of its own');
  looks.pick(4, 0);
  assert.equal(why(), undefined, 'and no hair has none');
});

test('hair from before does not keep anybody from another colour of the skin', () => {
  const { looks } = choosing({ sitter: { gear: { parts: [], conditions: [], chosen: { people: 1, pairs: [4, 1] } } } });
  looks.pick(2, 1);
  assert.deepEqual([looks.hindrance, looks.isDifferent], [undefined, true]);
  looks.pick(1, 2);
  assert.equal((looks.hindrance as { why: string } | undefined)?.why, 'coming');
});

test('nobody pays for a style that is the hair they have, by another name', () => {
  const same = (body: 'man' | 'woman', isSame: boolean, isLike: boolean): BodyFile => {
    const of = (size: 'fine' | 'half') => {
      const file = BODY_FILES[body][size] as { sheets: object[]; shapes: Record<string, object> };
      const hair = file.shapes['hair'] as { art: { person: { frames: Record<string, ([number] | null)[][]> } } };
      const sheets = [...new Set(Object.values(hair.art.person.frames).flat(2).flatMap((frame) => (frame ? [frame[0]] : [])))];
      // A file can say so without the numbers. With other sheets it is something else.
      if (isLike) return { ...file, shapes: { ...file.shapes, hair_long: { ...hair, art: { person: { like: 'hair', sheets: Object.fromEntries(sheets.map((sheet, at) => [sheet, isSame ? sheet : sheets[(at + 1) % sheets.length]])) } } } } };
      // Under a hat both have a picture of their own name.
      return { ...file, shapes: { ...file.shapes, hair: { ...hair, instead: 'hair_low' }, hair_low: hair, hair_long_low: hair, hair_long: { ...hair, instead: 'hair_long_low', ...(!isSame && { areas: ['fur'] }) } } };
    };
    return { fine: of('fine'), half: of('half') };
  };
  for (const isLike of [false, true]) {
    const pictures: FigureFiles = { ...FILES, bodies: bodiesOf({ man: same('man', true, isLike), woman: same('woman', false, isLike) }), choices: readChoices(CHOICES_FILE, ['man', 'woman']) };
    const { looks, one, who } = choosing({ pictures });
    assert.deepEqual([one('Hair style').now?.name, one('Hair style').isChosen], ['Long', false], 'the window says so');
    looks.pick(4, 1);
    assert.deepEqual([looks.pairs, looks.isDifferent], [[4, 1], false]);
    looks.pick(4, 0);
    assert.equal(looks.isDifferent, true);
    looks.pick(4, 1);
    who.value = { name: 'Mira', animation: 'human_female' };
    assert.equal(looks.isDifferent, true, 'the other body has other hair');
  }
});

/** Long hair with everything over it, and shaved hair without tips. A man's own hair is the long one. */
function layered(): FigureFiles {
  const of = (body: 'man' | 'woman') => (size: 'fine' | 'half') => {
    const file = BODY_FILES[body][size] as { shapes: Record<string, object> };
    const hair = file.shapes['hair']!;
    const [long, shaved] = [body === 'man' ? hair : { ...hair, areas: ['fur'] }, { ...hair, areas: ['skin'] }];
    return { ...file, shapes: { ...file.shapes, hair_long: long, hair_shaved: shaved, beard_full: { ...hair, areas: ['beard'] }, ...Object.fromEntries(['long_shade', 'long_streaks', 'long_tips', 'shaved_shade', 'shaved_streaks'].map((name) => [`hair_${name}`, hair])) } };
  };
  const both = (body: 'man' | 'woman') => ({ fine: of(body)('fine'), half: of(body)('half') });
  return { ...FILES, bodies: bodiesOf({ man: both('man'), woman: both('woman') }), choices: readChoices(LAYERS_FILE, ['man', 'woman']) };
}
const COLOURED: Offer = { people: 1, options: [{ option: 1, values: [1, 2] }, { option: 3, values: [1, 2] }, { option: 4, values: [1, 2, 0] }, ...[5, 6, 7].map((option) => ({ option, values: [1, 2, 3, 0] }))] };
const woman = (...pairs: readonly number[]) => choosing({ offer: COLOURED, pictures: layered(), sitter: { animation: 'human_female', gear: { parts: [], conditions: [], chosen: { people: 1, pairs } } } });

test('streaks, tips and shadows can be chosen for a style that has them, and share the colours of the hair', () => {
  const { looks, names, one } = woman(3, 1);
  assert.deepEqual([names(), looks.lacking], [['Body', 'Hair colour', 'Hair style'], { style: 4, why: 'no style', what: ['streaks', 'tips', 'shadows'] }], 'the hair of a woman is no style');
  looks.pick(4, 1);
  assert.deepEqual([names(), looks.lacking], [['Body', 'Hair colour', 'Hair style', 'Streaks', 'Tips', 'Shadows'], undefined]);
  assert.deepEqual([one('Streaks').now?.name, one('Streaks').values.at(-1)?.name, one('Streaks').isChosen], ['None', 'None', true]);
  looks.pick(6, 2);
  assert.equal(one('Tips').now?.name, 'Crimson');
  looks.pick(4, 2);
  assert.deepEqual([names().includes('Tips'), looks.lacking], [false, { style: 4, why: 'not here', what: ['tips'] }]);
  looks.pick(4, 0);
  assert.deepEqual([names(), looks.lacking], [['Body', 'Hair style'], undefined], 'nobody misses them on a bald head');
});

test('shadows that are darker than the hair come first, whatever colour it gets', () => {
  const { looks, one } = woman(3, 2, 4, 1);
  const order = () => one('Shadows').values.map(({ name }) => name);
  // Ash is lighter than crimson, and everything is lighter than raven.
  assert.deepEqual(order(), ['Raven', 'Crimson', 'Ash', 'None']);
  looks.pick(3, 1);
  assert.deepEqual(order(), ['Raven', 'Crimson', 'Ash', 'None']);
  assert.deepEqual(one('Streaks').values.map(({ name }) => name), ['Raven', 'Crimson', 'Ash', 'None']);
  const reversed = choosing({ offer: { people: 1, options: [{ option: 3, values: [1, 2] }, { option: 4, values: [1] }, { option: 7, values: [0, 3, 2, 1] }] }, pictures: layered(), sitter: { animation: 'human_female', gear: { parts: [], conditions: [], chosen: { people: 1, pairs: [3, 2, 4, 1] } } } });
  assert.deepEqual(reversed.one('Shadows').values.map(({ name }) => name), ['Raven', 'None', 'Ash', 'Crimson']);
});

test('streaks in hair that is like a style by itself choose that style as well', () => {
  const { looks, names, one } = choosing({ offer: COLOURED, pictures: layered() });
  assert.deepEqual([names().includes('Streaks'), one('Hair style').now?.name], [true, 'Long']);
  looks.pick(5, 0);
  assert.deepEqual([looks.pairs, looks.isDifferent], [[5, 0], false], 'none of them needs no style');
  looks.pick(5, 2);
  assert.deepEqual([looks.pairs, looks.isDifferent], [[4, 1, 5, 2], true]);
  looks.pick(4, 2);
  looks.pick(6, 2);
  assert.deepEqual(looks.pairs, [4, 2, 5, 2, 6, 2], 'a style that was chosen stays');
});

test('nobody pays for streaks that the figure has not shown, or that this style cannot have', () => {
  const { looks } = woman(3, 1, 4, 1);
  const shows = (...shapes: string[]) => looks.seen(looks.then!, { body: looks.then!.body, parts: shapes.map((shape) => ({ shape })) } as Look);
  looks.pick(5, 2);
  shows('hair_long');
  assert.deepEqual(looks.hindrance, { why: 'lost', what: 'Streaks' });
  shows('hair_long', 'hair_long_streaks');
  assert.deepEqual([looks.hindrance, looks.isDifferent], [undefined, true]);
  looks.pick(5, 0);
  assert.deepEqual([looks.hindrance, looks.isDifferent], [undefined, false]);
  const bare = woman(3, 1, 4, 2).looks;
  bare.pick(6, 2);
  assert.deepEqual([bare.isDifferent, bare.hindrance], [false, undefined], 'shaved hair has no tips');
});

test('a colour or a style of a newer list keeps nobody from anything', () => {
  const shows = (looks: Choosing, ...shapes: string[]) => looks.seen(looks.then!, { body: looks.then!.body, parts: shapes.map((shape) => ({ shape })) } as Look);
  const { looks, one } = woman(3, 1, 4, 1, 5, 99);
  assert.equal(one('Streaks').now?.name, 'None');
  looks.pick(4, 2);
  shows(looks, 'hair_shaved');
  assert.deepEqual([looks.hindrance, looks.isDifferent, looks.pairs], [undefined, true, [4, 2]]);
  const man = (...pairs: readonly number[]) => choosing({ offer: COLOURED, pictures: layered(), sitter: { gear: { parts: [], conditions: [], chosen: { people: 1, pairs } } } });
  const newer = man(4, 77);
  assert.deepEqual([newer.one('Hair style').now?.name, newer.looks.lacking, newer.names().includes('Streaks')], ['Long', undefined, true]);
  assert.deepEqual(woman(4, 77).looks.lacking?.why, 'no style');
});

test('hair that is only like a style has no streaks until that style is chosen', () => {
  const sitter = { gear: { parts: [], conditions: [], chosen: { people: 1, pairs: [3, 1, 5, 2] } } };
  const { looks, one } = choosing({ offer: COLOURED, pictures: layered(), sitter });
  assert.equal(one('Streaks').now?.name, 'None', 'as the figure shows');
  looks.pick(5, 2);
  assert.deepEqual([one('Streaks').now?.name, looks.pairs, looks.isDifferent], ['Crimson', [4, 1], true]);
  const without = choosing({ offer: { people: 1, options: COLOURED.options.map((each) => (each.option === 4 ? { option: 4, values: [2, 0] } : each)) }, pictures: layered(), sitter });
  assert.deepEqual([without.names().includes('Streaks'), without.looks.lacking?.why], [false, 'no style'], 'that style is not on offer');
});

test('nobody pays for streaks or tips in the colour of the hair, but shadows show', () => {
  for (const [option, isDifferent] of [[5, false], [6, false], [7, true]] as const) {
    const { looks } = woman(3, 2, 4, 1);
    looks.pick(option, 2);
    assert.equal(looks.isDifferent, isDifferent, `${option}`);
    looks.pick(option, 1);
    assert.equal(looks.isDifferent, true);
  }
  const { looks } = woman(3, 2, 4, 1, 5, 2);
  looks.pick(5, 0);
  assert.equal(looks.isDifferent, false, 'nor for taking them out');
  looks.pick(3, 1);
  looks.pick(5, 2);
  assert.equal(looks.isDifferent, true, 'with another colour of the hair they show');
  for (const [under, over] of [[[5, 1], 6], [[7, 1], 5], [[7, 1], 6]] as const) {
    const tips = woman(3, 2, 4, 1, ...under).looks;
    tips.pick(over, 2);
    assert.equal(tips.isDifferent, true, `${over} hides ${under[0]}`);
  }
  const under = woman(3, 2, 4, 1, 6, 1).looks;
  under.pick(5, 2);
  assert.equal(under.isDifferent, false, 'what lies over them does not make them show');
});

/** A Thelra with a list that may be changed, whose files have everything in it. */
function thelra(change: (options: any[]) => void = () => {}) {
  const file = structuredClone(THELRA_FILE);
  change(file.options);
  const of = (body: 'man' | 'woman') => (size: 'fine' | 'half') => {
    const file = BODY_FILES[body][size] as { shapes: Record<string, object> };
    return { ...file, shapes: { ...file.shapes, ...Object.fromEntries(['ears_upright', 'ears_broad', 'horn_small', 'tail'].map((name) => [name, { ...file.shapes['hair']!, areas: [name] }])) } };
  };
  const both = (body: 'man' | 'woman') => ({ fine: of(body)('fine'), half: of(body)('half') });
  const pictures: FigureFiles = { ...FILES, bodies: bodiesOf({ man: both('man'), woman: both('woman') }), choices: readChoices(file, ['man', 'woman']) };
  const offer: Offer = { people: 4, options: [{ option: 2, values: [1, 2] }, { option: 3, values: [1, 2, 3] }, { option: 4, values: [1, 0] }, { option: 10, values: [1, 2] }, { option: 11, values: [0, 1] }, { option: 12, values: [1, 2] }, { option: 13, values: [0, 1] }, { option: 14, values: [0, 1, 2, 3] }, { option: 15, values: [3, 1, 2] }] };
  return choosing({ pictures, offer, sitter: { animation: 'thelra_male' } });
}
const groups = (looks: Choosing) => grouped(looks.choices).map((group) => group.map(({ name }) => name));

test('fur, horns and tails offer their colours only while they show', () => {
  const { looks, names, one } = thelra();
  assert.deepEqual(names(), ['Skin', 'Hair colour', 'Hair style', 'Ears', 'Horns', 'Tail']);
  assert.deepEqual([one('Ears').now?.name, one('Horns').now?.name, one('Tail').now?.name], ['Upright', 'None', 'None']);
  looks.pick(4, 0);
  looks.pick(3, 2);
  assert.deepEqual([one('Hair colour').now?.name, looks.isDifferent], ['Crimson', true], 'the fur has it');
  looks.pick(10, 2);
  assert.equal(names().includes('Hair colour'), false, 'without hair and fur nothing has it');
  looks.pick(13, 1);
  assert.deepEqual([one('Tail colour').now, one('Tail tip').now?.name, one('Tail tip').isChosen], [{ number: 0, name: 'Like the hair', color: '#c4203a' }, 'White', true]);
  assert.equal(one('Hair colour').now?.name, 'Crimson', 'the tail follows it');
  assert.deepEqual(groups(looks).slice(-2), [['Tail'], ['Tail colour', 'Tail tip']], 'its colours are beside it, and not with those of the hair');
  looks.pick(14, 1);
  assert.deepEqual([one('Tail colour').now?.name, names().includes('Hair colour')], ['Raven', false]);
  looks.pick(11, 1);
  assert.deepEqual([one('Horn colour').now?.name, one('Horn colour').isChosen], ['Bone', true]);
  looks.pick(12, 2);
  assert.equal(one('Horn colour').now?.name, 'Dark');
});

test('the colours of a piece that shares one of them stay with those of the hair', () => {
  const { looks } = thelra((options) => (options.find(({ number }) => number === 13).coloured_by = 3));
  looks.pick(13, 1);
  assert.deepEqual(groups(looks).filter((group) => group.includes('Tail tip')), [['Hair colour', 'Tail tip']]);
});

test('a colour that follows another one shows what the figure has: the usual one, or that of the skin', () => {
  for (const [follows, name, color] of [[15, 'Like the tail tip', '#e4e1da'], [2, 'Like the skin', undefined]] as const) {
    const { looks, one } = thelra((options) => (options.find(({ number }) => number === 14).follows = follows));
    looks.pick(13, 1);
    assert.deepEqual(one('Tail colour').now, { number: 0, name, color: color ?? `#${(lookOf(FILES.outfits, 'man', 'Mira').dyes![0] as number).toString(16).padStart(6, '0')}` });
  }
});

test('nobody pays for the usual colour, or for one that an ear without fur cannot show', () => {
  const horned = (...pairs: readonly number[]) => {
    const of = (body: 'man' | 'woman') => (size: 'fine' | 'half') => {
      const file = BODY_FILES[body][size] as { shapes: Record<string, object> };
      return { ...file, shapes: { ...file.shapes, ears_broad: { ...file.shapes['hair']!, areas: ['skin'] }, ears_upright: file.shapes['hair']!, horn_small: { ...file.shapes['hair']!, areas: ['horn'] } } };
    };
    const both = (body: 'man' | 'woman') => ({ fine: of(body)('fine'), half: of(body)('half') });
    const pictures: FigureFiles = { ...FILES, bodies: bodiesOf({ man: both('man'), woman: both('woman') }), choices: readChoices(THELRA_FILE, ['man', 'woman']) };
    return choosing({ pictures, offer: { people: 4, options: [{ option: 3, values: [1, 2] }, { option: 11, values: [0, 1] }, { option: 12, values: [1, 2] }] }, sitter: { animation: 'thelra_male', gear: { parts: [], conditions: [], chosen: { people: 4, pairs } } } }).looks;
  };
  for (const [option, value, isDifferent, ...pairs] of [[12, 1, false, 11, 1], [12, 2, true, 11, 1], [3, 2, false, 4, 0, 10, 2], [3, 2, true, 4, 0]] as const) {
    const looks = horned(...pairs);
    looks.pick(option, value);
    assert.equal(looks.isDifferent, isDifferent, `${option} ${value} with ${pairs.join()}`);
  }
});

test('a body whose files say nothing of shapes has no hair to choose but none, and that is all', () => {
  const pictures: FigureFiles = { ...FILES, bodies: bodiesOf({ man: { fine: {}, half: {} }, woman: { fine: {}, half: {} } }), choices: readChoices(CHOICES_FILE, ['man', 'woman']) };
  const { looks } = choosing({ pictures });
  assert.equal(looks.choices.some(({ values }) => values.some(({ name }) => name === 'Long')), false);
});
