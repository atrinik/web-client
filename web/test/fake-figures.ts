import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { TilewrightError, type TilewrightRenderer } from '@seraphinastudios/tilewright-render';
import { Figures, type FigureFiles, type Outfits } from '../src/assets/figures.ts';
import type { Any } from './fake-world.ts';
import { Bodies, type BodyFile } from '../src/assets/bodies.ts';
import { readAdults } from '../src/assets/adults.ts';
import { readBuilds, type Person } from '../src/assets/builds.ts';
import { readChoices } from '../src/assets/choices.ts';
import { readCreatures } from '../src/assets/creatures.ts';
import { readFixed } from '../src/assets/fixed.ts';
import { readLooks } from '../src/assets/looks.ts';

const SHAPES = ['hair', 'shirt', 'sleeves', 'trousers', 'boots', 'gloves', 'sword'];
/** What is only worn: where, and what goes for it. */
const WORN = {
  plate: { place: 'chest' }, greaves: { place: 'legs', takes: ['trousers', 'boots'] }, robe: { place: 'robe', takes: ['shirt', 'legs', 'back'], hides: ['chest'] }, cloak: { place: 'back' },
  helmet: { place: 'head', takes: ['hair'] }, axe: { place: 'weapon' }, spear: { place: 'weapon' }, bow: { place: 'bow', takes: ['weapon'], hides: ['shield'] }, shield: { place: 'shield' },
};
/** The actions with the number of their pictures, and the sheet they are on. */
const ACTIONS = { idle: [4, 'move'], walk: [8, 'move'], run: [12, 'run'], strike: [8, 'fight'] } as const;
/** Those that only some files have here: how many pictures it takes to be hit, and to fall. */
export const [HURTS, FALLS, CASTS] = [3, 5, 6];
/** The same of those who sit: all on one sheet. */
const SITTING_ACTIONS = {
  man: { sit_1: 8, sit_1_3: 3, sit_2: 8, turn_1_3: 4, turn_3_2: 6, rest_1: 4, rest_2: 4, rest_3: 4, sit: 8, rest: 4 },
  woman: { sit_2: 8, turn_2_4: 4, turn_2_5: 4, turn_4_6: 4, rest_2: 4, rest_4: 4, rest_5: 4, rest_6: 4, sit: 8, rest: 4 },
} as const;
const sittingOf = (body: string): Readonly<Record<string, number>> => SITTING_ACTIONS[body as 'man' | 'woman'];
export const WOMAN_SITS: Readonly<Record<string, number>> = SITTING_ACTIONS.woman;
/** The feet of the made-up figures in their box, and how wide a picture is with its line and a clear pixel on both sides. */
export const [FEET_AT, WIDTH] = [40, 14];

/** A figure file with a small box for each piece. Like the real ones, it has one sheet for what everybody needs, one for fights and, in the newer ones, one to run; and the same for each thing that is only worn. */
function file(body: string, pixels: number, runs: boolean, sits?: Readonly<Record<string, number>>, fights = true, falls = false, casts = false) {
  const deeds: typeof ACTIONS | Readonly<Record<string, readonly [number, string]>> = casts ? { ...ACTIONS, cast: [CASTS, 'spell'] } : falls ? { ...ACTIONS, hurt: [HURTS, 'fight'], fall: [FALLS, 'fight'] } : ACTIONS;
  const actions: (readonly [string, readonly [count: number, sheet: string]])[] = sits ? Object.entries(sits).map(([action, count]) => [action, [count, 'sit']]) : Object.entries(deeds).filter(([action]) => (runs || action !== 'run') && (fights || action !== 'strike'));
  const sheets = sits ? ['sit'] : ['move', 'fight', ...(runs ? ['run'] : []), ...(casts ? ['spell'] : [])];
  const all = ['', ...Object.keys(WORN).map((name) => `${name}.`)].flatMap((owner) => sheets.map((name) => owner + name));
  /** Where the axe and the bow are, to the right of the feet and up, in half pixels of the world. Behind the body when somebody looks away; nowhere in the last picture of a blow. */
  const held = ([x, y]: readonly [number, number]) => Object.fromEntries(actions.map(([action, [count]]) => [action, Array.from({ length: 8 }, (_, facing) =>
    Array.from({ length: count }, (_, at) => (action === 'strike' && at === count - 1 ? null : [20 + x * pixels / 2, FEET_AT - (y - at) * pixels / 2, facing === 4 ? 0 : 1])))]));
  const art = (at: number, owner = '') => ({
    ...((owner === 'axe.' || owner === 'bow.') && { points: { grip: held([4, 20]), tip: held([14, 40]) } }),
    frames: Object.fromEntries(actions.map(([action, [count, sheet]]) => [action, Array.from({ length: 8 }, () =>
      Array.from({ length: count }, () => [all.indexOf(owner + sheet), 0, 0, 10, 4, 15, 4 + at * 5]))])),
  });
  return {
    format: 'tilewright.figure/1', pixels, frame: [40, 50], feet: [20, FEET_AT],
    sheets: all.map((name) => ({ size: [10, 4], color: `${body}.${pixels}.${name}.png` })),
    actions: Object.fromEntries(actions.map(([action, [count]]) => [action, { millis: Array.from({ length: count }, () => 100), mode: ['strike', 'hurt', 'fall', 'cast'].includes(action) ? 'once' : 'loop' }])),
    rest: sits ? 'rest' : 'idle', places: [...SHAPES.map((name) => ({ name, plain: name })), ...[...new Set(Object.values(WORN).map(({ place }) => place))].map((name) => ({ name }))],
    bodies: { [body]: { build: 'person', areas: ['leather'], art: art(0) } },
    shapes: Object.fromEntries([
      ...SHAPES.map((name, at) => [name, { place: name, areas: ['cloth', 'cloth'], art: { person: art(at) } }]),
      ...Object.entries(WORN).map(([name, shape], at) => [name, { ...shape, areas: ['metal'], art: { person: art(at % 8, `${name}.`) } }]),
    ]),
  };
}

type Frame = [sheet: number, ...number[]];
type Drawn = { readonly frames: Readonly<Record<string, readonly (readonly (Frame | null)[])[]>> };
type Whole = Readonly<Record<string, unknown>> & { readonly bodies: Readonly<Record<string, { readonly art: Drawn }>>; readonly sheets: readonly object[]; readonly shapes: Readonly<Record<string, { readonly place: string; readonly art: { readonly person: Drawn } }>> };
/** The files with some of the pieces, by their names. */
const PARTS = new Map<string, object>();
/** The same file with each thing that is only worn in a file of its own, as the content splits the real ones. */
export function split(whole: object): object {
  // Pieces may share an object here, which a file cannot.
  const { sheets, shapes, ...rest } = JSON.parse(JSON.stringify(whole)) as Whole;
  /** Some of the pieces with the sheets that they are on. */
  const only = (names: readonly string[], bodies: readonly { readonly art: Drawn }[] = []) => {
    const frames = [...bodies.map(({ art }) => art), ...names.map((name) => shapes[name]!.art.person)].flatMap(({ frames }) => Object.values(frames).flat(2)).filter((frame) => frame !== null);
    // The body is on the first sheets, which belong to the plain things as well.
    const used = [...new Set(frames.map(([sheet]) => sheet))].sort((a, b) => a - b);
    for (const frame of frames) frame[0] = used.indexOf(frame[0]);
    return { sheets: used.map((sheet) => sheets[sheet]!), shapes: Object.fromEntries(names.map((name) => [name, shapes[name]!])) };
  };
  const isPlain = (name: string) => SHAPES.includes(name);
  const { pixels, frame, feet } = rest;
  const parts = Object.keys(shapes).filter((name) => !isPlain(name) && !name.endsWith('_low')).map((name) => {
    const names = [name, `${name}_low`].filter((each) => shapes[each]);
    const file = `part.${PARTS.size}.${name}.json`;
    PARTS.set(file, { format: 'tilewright.figure-part/1', pixels, frame, feet, ...only(names) });
    return [name, { file, shapes: Object.fromEntries(names.map((each) => [each, shapes[each]!.place])) }];
  });
  return { ...rest, ...only(Object.keys(shapes).filter(isPlain), Object.values(rest.bodies)), parts: Object.fromEntries(parts) };
}
export const splitBoth = ({ fine, half }: BodyFile): BodyFile => ({ fine: split(fine as object), half: split(half as object) }) as BodyFile;

/** Lists as long as the real ones. A colour says where it is in them: skins are 1 to 6, hair 11 to 65 and clothes 256 and up. */
const color = (number: number) => `#${number.toString(16).padStart(6, '0')}`;
export const OUTFITS: Outfits = {
  version: 1,
  dyes: Object.fromEntries(Array.from({ length: 16 }, (_, at) => [`dye${at}`, color(256 + at)])),
  hair: Object.fromEntries(Array.from({ length: 6 }, (_, skin) => Array.from({ length: 5 }, (_, at) => [`hair${skin}${at}`, color(skin * 10 + 11 + at)])).flat()),
  skins: Array.from({ length: 6 }, (_, skin) => ({ colour: color(skin + 1), hair: Array.from({ length: 5 }, (_, at) => `hair${skin}${at}`) })),
  outfits: {
    man: Array.from({ length: 16 }, (_, at) => ({ shirt: [`dye${at}`], trousers: [`dye${at}`] })),
    woman: Array.from({ length: 16 }, (_, at) => ({ shirt: [`dye${at}`], gloves: [`dye${at}`] })),
  },
};
/** Like the real list, with a kind of option that nobody knows yet, and a people without pictures. */
export const CHOICES_FILE = {
  version: 1,
  options: [
    { number: 1, name: 'body', kind: 'body', coloured_by: 2, values: [{ number: 1, name: 'man' }, { number: 2, name: 'woman' }] },
    { number: 2, name: 'skin', kind: 'colour', free_colours: false, values: [{ number: 1, name: 'ivory', colour: '#f8dfd0' }, { number: 2, name: 'dark_brown', colour: '#4a3029' }] },
    { number: 3, name: 'hair_colour', kind: 'colour', free_colours: false, values: [{ number: 1, name: 'raven', colour: '#1c1f2b' }, { number: 2, name: 'crimson', colour: '#c4203a' }] },
    { number: 4, name: 'hair_style', kind: 'shape', coloured_by: 3, values: [{ number: 1, name: 'long', shape: 'hair_long' }, { number: 2, name: 'gloves', shape: 'gloves' }] },
    { number: 8, name: 'beard', kind: 'shape', coloured_by: 9, values: [{ number: 1, name: 'full', shape: 'beard_full' }] },
    { number: 9, name: 'beard_colour', kind: 'colour', free_colours: false, follows: 3, values: [{ number: 1, name: 'raven', colour: '#1c1f2b' }, { number: 2, name: 'crimson', colour: '#c4203a' }] },
    { number: 90, name: 'size', kind: 'size', values: 'whatever this is' },
  ],
  peoples: [
    { number: 1, name: 'human', race: 'human', bodies: [{ body: 1, figure: 'man', own: [{ option: 4, shape: 'hair' }] }, { body: 2, figure: 'woman', own: [{ option: 4, shape: 'hair' }] }], animations: [{ animation: 'human_male', body: 1 }, { animation: 'human_female', body: 2 }], offers: [] },
    { number: 3, name: 'dwarf', race: 'dwarf', bodies: [], animations: [], offers: [] },
    { number: 5, name: 'ogre', race: 'ogre', bodies: [{ body: 1, figure: 'ogre_man', own: [] }], animations: [{ animation: 'ogre_male', body: 1 }], offers: [] },
  ],
};
/** The lists with dwarves, of whom only the men have pictures: with ears and a beard of their own, and the clothes of the man. */
export const DWARVES = {
  outfits: { ...OUTFITS, bodies: { dwarf_man: { outfits: 'man' } } } satisfies Outfits,
  choices: {
    ...CHOICES_FILE,
    options: [...CHOICES_FILE.options, { number: 10, name: 'ears', kind: 'shape', coloured_by: 2, values: [{ number: 1, name: 'round', shape: 'ears_round' }, { number: 2, name: 'pointed', shape: 'ears_leaf' }] }],
    peoples: CHOICES_FILE.peoples.map((people) => (people.name !== 'dwarf' ? people : {
      ...people, bodies: [{ body: 1, figure: 'dwarf_man', own: [{ option: 10, shape: 'ears_round' }, { option: 4, shape: 'hair_long' }, { option: 8, shape: 'beard_full' }] }], animations: [{ animation: 'dwarf_male', body: 1 }],
    })),
  },
};
/** The lists with a people whose ears have fur, and who can have horns and a tail. They have the bodies of the others here. */
export const THELRA_FILE = {
  ...CHOICES_FILE,
  options: [
    ...CHOICES_FILE.options.map((option) => (option.number === 3 ? { ...option, values: [...option.values, { number: 3, name: 'white', colour: '#e4e1da' }] } : option)),
    { number: 10, name: 'ears', kind: 'shape', coloured_by: 2, also_coloured_by: [3], values: [{ number: 1, name: 'upright', shape: 'ears_upright' }, { number: 2, name: 'broad', shape: 'ears_broad', areas: 1 }] },
    { number: 11, name: 'horns', kind: 'shape', coloured_by: 12, values: [{ number: 1, name: 'small', shape: 'horn_small' }] },
    { number: 12, name: 'horn_colour', kind: 'colour', free_colours: false, usual: 1, values: [{ number: 1, name: 'bone', colour: '#c9b590' }, { number: 2, name: 'dark', colour: '#4a4038' }] },
    { number: 13, name: 'tail', kind: 'shape', coloured_by: 14, also_coloured_by: [15], values: [{ number: 1, name: 'long', shape: 'tail' }] },
    { number: 14, name: 'tail_colour', kind: 'colour', free_colours: false, follows: 3, values: [{ number: 1, name: 'raven', colour: '#1c1f2b' }, { number: 2, name: 'crimson', colour: '#c4203a' }, { number: 3, name: 'white', colour: '#e4e1da' }] },
    { number: 15, name: 'tail_tip', kind: 'colour', free_colours: false, usual: 3, values: [{ number: 1, name: 'raven', colour: '#1c1f2b' }, { number: 2, name: 'crimson', colour: '#c4203a' }, { number: 3, name: 'white', colour: '#e4e1da' }] },
  ],
  peoples: [{
    number: 4, name: 'thelra', race: 'thelra', animations: [{ animation: 'thelra_male', body: 1 }, { animation: 'thelra_female', body: 2 }], offers: [],
    bodies: ['man', 'woman'].map((figure, at) => ({ body: at + 1, figure, own: [{ option: 4, shape: 'hair' }, { option: 10, shape: 'ears_upright' }] })),
  }],
};
/** The same with two styles, and the colours that lie over them. */
export const LAYERS_FILE = {
  ...CHOICES_FILE,
  options: [
    ...CHOICES_FILE.options.filter(({ number }) => number !== 4),
    { number: 4, name: 'hair_style', kind: 'shape', coloured_by: 3, layers: [{ ending: '_shade', coloured_by: 7 }, { ending: '_streaks', coloured_by: 5 }, { ending: '_tips', coloured_by: 6 }], values: [{ number: 1, name: 'long', shape: 'hair_long' }, { number: 2, name: 'shaved', shape: 'hair_shaved' }] },
    ...[[5, 'streaks'], [6, 'tips'], [7, 'shadows']].map(([number, name]) => ({ number, name, kind: 'colour', free_colours: false, values: [{ number: 1, name: 'raven', colour: '#1c1f2b' }, { number: 2, name: 'crimson', colour: '#c4203a' }, { number: 3, name: 'ash', colour: '#777777' }] })),
  ],
};
/** A few items, each in a colour of its own: 0x2000 and up. */
export const LOOKS_FILE = {
  version: 1,
  colours: { metals: Object.fromEntries(['steel', 'iron', 'wood', 'silver', 'blue', 'gold', 'bronze', 'brown', 'white', 'linen'].map((name, at) => [name, `#${(0x2000 + at).toString(16).padStart(6, '0')}`])) },
  bodies: { man: { shirt: [['shirt', 0, 1], ['sleeves', 0]] }, woman: { shirt: [['shirt', 1, 0], ['sleeves', 1]] } },
  items: {
    plate_mail: [['plate', 'steel']], chausses: [['greaves', 'iron']], leggings_plate: [['greaves', 'bronze']], dress: [['robe', 'blue', 'gold', 'white', 'brown']], robe_midnight: [['robe', 'silver']], cape: [['cloak', 'gold']],
    helm: [['helmet', 'iron']], axe: [['axe', 'wood']], spear: [['spear', 'bronze']], bow: [['bow', 'brown']], buckler: [['shield', 'white']], coat: [['shirt', 'linen', 'brown']], high_boots: [['boots', 'brown']],
    whip: [], crossbow: [], ring_gold: [],
  },
};
export const COLOURS = { steel: 0x2000, iron: 0x2001, wood: 0x2002, silver: 0x2003, blue: 0x2004, gold: 0x2005, bronze: 0x2006, brown: 0x2007, white: 0x2008, linen: 0x2009 } as const;
/** The same as in the content, which other clients read as well. */
export const BODIES_FILE = {
  version: 1,
  bodies: {
    man: { head: 33, sits: { lower: 11, first: [1, 2, 3], next: { 1: [3], 2: [3], 3: [1, 2] }, ways: { 1: [['sit_1', 0, 8]], 2: [['sit_2', 0, 8]], 3: [['sit_1', 0, 5], ['sit_1_3', 0, 3]] } } },
    woman: { head: 32, sits: { lower: 10, first: [2, 4, 5, 6], next: { 2: [4, 5], 4: [2, 6], 5: [2], 6: [4] }, ways: { 2: [['sit_2', 0, 8]], 4: [['sit_2', 0, 7], ['turn_2_4', 1, 4]], 5: [['sit_2', 0, 7], ['turn_2_5', 1, 4]], 6: [['sit_2', 0, 7], ['turn_2_4', 1, 3], ['turn_4_6', 0, 4]] } } },
  },
};
export const BUILDS = readBuilds(BODIES_FILE);
/** Bodies that are built like the man. */
export const likeMen = (...names: readonly string[]): ReadonlyMap<string, Person> => new Map([...BUILDS, ...names.map((name) => [name, BUILDS.get('man')!] as const)]);
/** The files of bodies that are all there already. */
export const bodiesOf = (files: Readonly<Record<string, BodyFile>>) => new Bodies(Object.keys(files), () => Promise.reject(new Error('not in this test')), Object.entries(files));
const both = (body: string, runs: boolean): BodyFile => ({ fine: file(body, 2, runs), half: file(body, 1, runs) });
export const BODY_FILES = { man: both('man', true), woman: both('woman', true) };
const release = (runs: boolean): FigureFiles => ({
  bodies: bodiesOf(runs ? BODY_FILES : { man: both('man', false), woman: both('woman', false) }), builds: BUILDS, outfits: OUTFITS, looks: readLooks(LOOKS_FILE), base: 'http://test/figures/',
});
/** `OLDER` is a release without pictures to run. */
export const [FILES, OLDER] = [release(true), release(false)];
/** With files for those who sit. */
export const SITTING: FigureFiles = { ...FILES, sitting: async (size, body) => file(body, size === 'fine' ? 2 : 1, true, sittingOf(body)) };
/** What somebody with a bow does, with other numbers of pictures each. */
export const BOW_ACTIONS = { idle: 4, walk: 8, draw: 5, shoot: 3, lower: 2 } as const;
/** With files for those with a bow, which have no robe. */
export const SHOOTING: FigureFiles = { ...FILES, shooting: async (size, body) => {
  const { shapes: { robe: _, ...shapes }, actions, ...rest } = file(body, size === 'fine' ? 2 : 1, true, BOW_ACTIONS) as Any;
  return { ...rest, rest: 'idle', shapes, actions: Object.fromEntries(Object.entries(actions).map(([name, action]) => [name, { ...action as object, mode: name === 'idle' || name === 'walk' ? 'loop' : 'once' }])) };
} };
/** The man also has pictures to cast a spell. */
export const CASTING: FigureFiles = { ...FILES, bodies: bodiesOf({ ...BODY_FILES, man: { fine: file('man', 2, true, undefined, true, false, true), half: file('man', 1, true, undefined, true, false, true) } }) };
/** With each worn thing in a file of its own. */
export const SPLIT: FigureFiles = { ...FILES, bodies: bodiesOf({ man: splitBoth(BODY_FILES.man), woman: splitBoth(BODY_FILES.woman) }), sitting: async (size, body) => split(file(body, size === 'fine' ? 2 : 1, true, sittingOf(body))) };
/** The same, but the small ones know only one pose. */
export const OLD_AND_NEW: FigureFiles = { ...FILES, sitting: async (size, body) => file(body, size === 'fine' ? 2 : 1, true, size === 'fine' ? sittingOf(body) : { sit: 8, rest: 4 }) };

/** Two children and a teen who always look the same. As in the real files, several bodies share them, and all hair is in files of its own. */
export const PEOPLE_FILE = {
  version: 1,
  people: {
    childm2: { figure: 'child', body: 'child_shirt', skin: 'fair', hair: 'hair_coils', hair_colour: 'hair10', clothes: ['dye1', 'dye2', 'dye3'] },
    childf1: { figure: 'child', body: 'child_dress', skin: 'dark', hair: 'hair_braid', hair_colour: 'hair50', clothes: ['dye4', 'dye5', 'dye6'] },
    teen_helena: { figure: 'teen', body: 'teen_dress', skin: 'dark', hair: 'hair_braid', hair_colour: 'hair51', clothes: ['dye7', 'dye8', 'dye9'], image: 'man.1' },
  },
};
const ONE_WAY = { lower: 8, first: [2], next: { 2: [] }, ways: { 2: [['sit_2', 0, 8]] } };
export const YOUNG_BODIES_FILE = { version: 1, bodies: { ...BODIES_FILE.bodies, child: { head: 24, step: 0.5, sits: ONE_WAY }, teen: { head: 29, step: 0.88, sits: ONE_WAY } } };
export const NAMED_OUTFITS: Outfits = { ...OUTFITS, skins: OUTFITS.skins.map((skin, at) => ({ ...skin, name: ['pale', 'fair', 'tan', 'olive', 'brown', 'dark'][at]! })) };
function youngFile(name: string, pixels: number, sits?: Readonly<Record<string, number>>): object {
  const { bodies, shapes, places, ...rest } = file(name, pixels, true, sits, false);
  const body = { ...bodies[name]!, areas: ['leather', 'cloth', 'cloth', 'cloth'] };
  const hair = shapes['hair'] as { readonly art: object };
  return split({
    ...rest, places: places.filter((place) => place.name === 'hair').map(({ name }) => ({ name })),
    bodies: { [`${name}_shirt`]: body, [`${name}_dress`]: body },
    shapes: { hair_coils: { ...hair, place: 'hair' }, hair_braid: { ...hair, place: 'hair' } },
  });
}
const youngBoth = (name: string): BodyFile => ({ fine: youngFile(name, 2), half: youngFile(name, 1) });
export const YOUNG: FigureFiles = (() => {
  const builds = readBuilds(YOUNG_BODIES_FILE);
  return {
    ...FILES, builds, outfits: NAMED_OUTFITS, fixed: readFixed(PEOPLE_FILE, NAMED_OUTFITS, builds), bodies: bodiesOf({ ...BODY_FILES, child: youngBoth('child'), teen: youngBoth('teen') }),
    sitting: async (size, body) => (body === 'child' || body === 'teen' ? youngFile(body, size === 'fine' ? 2 : 1, { sit_2: 8, rest_2: 4, sit: 8, rest: 4 }) : file(body, size === 'fine' ? 2 : 1, true, sittingOf(body))),
  };
})();

/** A rat with one body and no pieces. As in the real files, each of its deeds has its own times. */
export const CREATURES_FILE = { version: 1, figures: { rat: { head: 19, walk: 0.4 } }, creatures: { rat_b: { figure: 'rat', colours: [[169, 107, 24], [36, 36, 36]] } } };
export const RAT_ACTIONS = { idle: [600, 600], walk: [167, 167, 167, 167], strike: [190, 95, 95], hurt: [200, 100], fall: [270, 180, 90] } as const;
export const RATS: FigureFiles = (() => {
  const { builds, looks } = readCreatures(CREATURES_FILE);
  const rat = (pixels: number, actions: Partial<typeof RAT_ACTIONS>) => ({
    format: 'tilewright.figure/1', pixels, frame: [40, 50], feet: [20, FEET_AT], sheets: [{ size: [10, 4], color: `rat.${pixels}.png` }],
    actions: Object.fromEntries(Object.entries(actions).map(([action, millis]) => [action, { millis, mode: action === 'idle' || action === 'walk' ? 'loop' : 'once' }])),
    rest: 'idle', places: [], shapes: {},
    bodies: { rat: { build: 'rat', areas: ['cloth', 'leather'], art: { frames: Object.fromEntries(Object.entries(actions).map(([action, millis]) => [action, Array.from({ length: 8 }, () => millis.map(() => [0, 0, 0, 10, 4, 15, 4]))])) } } },
  });
  return { ...SITTING, builds: new Map([...builds, ...BUILDS]), fixed: looks, bodies: bodiesOf({ ...BODY_FILES, rat: { fine: rat(2, RAT_ACTIONS), half: rat(1, RAT_ACTIONS) } }) };
})();

/** A guard and a hermit, who are dressed like players. */
export const ADULTS_FILE = {
  version: 1, people: {},
  adults: {
    guard: { image: 'man.1', figure: 'man', chosen: { skin: 'ivory', hair_style: 'gloves', hair_colour: 'crimson' }, wears: ['plate_mail', ['trousers', 'blue']], weapon: 'spear', ranged: ['bow', 'gold'] },
    constructor: { figure: 'woman', chosen: { skin: 'dark_brown', hair_style: 'none', hair_colour: 'raven', beard: 'none' }, wears: [['shirt', 'linen', 'brown']] },
  },
};
export const ADULTS: FigureFiles = (() => {
  const fighter = (body: string): BodyFile => ({ fine: file(body, 2, true, undefined, true, true), half: file(body, 1, true, undefined, true, true) });
  const choices = readChoices(CHOICES_FILE, ['man', 'woman']);
  return { ...SITTING, choices, adults: readAdults(ADULTS_FILE, ['man', 'woman'], BUILDS, FILES.looks, choices), bodies: bodiesOf({ man: fighter('man'), woman: fighter('woman') }) };
})();

const png = new PNG({ width: 10, height: 4 });
png.data.fill(255);
export const SHEET = new Blob([new Uint8Array(PNG.sync.write(png))]);

/** The library of the renderer over a store that keeps no more than which textures there are. `fails` names the sheets that cannot be loaded, `waits` those on their way. If it `breaks`, it refuses everything. `unpacks` is how many milliseconds longer a sheet takes to unpack. `coming` are those on their way. */
export function fakeFigures(bytes?: number, files = FILES, patience?: number) {
  const textures = new Set<number>();
  const composed: { readonly id: number; readonly layers: readonly { readonly dyes?: readonly ({ readonly color: number } | null)[]; readonly parts: readonly unknown[] }[] }[] = [];
  const store = ({ id }: { readonly id: number }) => {
    assert.ok(!textures.has(id), `texture ${id} is taken`);
    textures.add(id);
    return { id } as never;
  };
  const renderer = {
    maximumTextureSide: 8192,
    uploadTexture: (input: { readonly id: number; readonly width: number }) => {
      // The library has a clear texture of its own as well.
      if (input.width === png.width) unpacking -= 1;
      return store(input);
    },
    composeTexture: (input: (typeof composed)[number]) => { composed.push(input); return store(input); },
    removeTexture: ({ id }: { readonly id: number }) => {
      if (rules.breaks) throw new TilewrightError('internal', 'broken down');
      assert.ok(textures.delete(id), `texture ${id} is gone already`);
    },
  } as unknown as TilewrightRenderer;
  /** How many sheets have arrived and are being unpacked. Other threads do that, so it can take longer than any number of timers. */
  let unpacking = 0;
  const rules = { fails: (_: string): boolean => false, waits: (_: string): boolean => false, breaks: false, unpacks: 0 };
  const asked: string[] = [];
  const coming = new Set<string>();
  const figures = new Figures(renderer, (id) => store({ id }), files, {
    ...(bytes !== undefined && { bytes }),
    ...(patience !== undefined && { patience }),
    again: 5,
    async fetchSheet(address, signal, { kind }) {
      const name = address.slice(FILES.base.length);
      asked.push(name);
      coming.add(name);
      try {
        while (rules.waits(name)) {
          await new Promise((done) => setTimeout(done, 1).unref());
          signal.throwIfAborted();
        }
        if (rules.fails(name)) throw new Error('not in this test');
        signal.throwIfAborted();
        if (kind === 'part') return new Blob([JSON.stringify(PARTS.get(name))]);
        unpacking += 1;
        const { unpacks } = rules;
        if (unpacks === 0) return SHEET;
        return { arrayBuffer: () => new Promise((done) => setTimeout(done, unpacks)).then(() => SHEET.arrayBuffer()) } as Blob;
      } finally {
        coming.delete(name);
      }
    },
  });
  /** Whether something has arrived that cannot be seen yet. */
  const isUnpacking = () => unpacking > 0;
  /** Stops everything; what has not been unpacked by then never is. */
  const destroy = figures.destroy.bind(figures);
  figures.destroy = () => {
    destroy();
    unpacking = 0;
  };
  return { figures, textures, composed, rules, asked, coming, isUnpacking };
}
