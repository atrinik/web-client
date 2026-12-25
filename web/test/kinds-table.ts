import { Kinds } from '../src/world/kinds.ts';

/** A short table in the form of the real one, for the tests. */
const stones = (numbers: readonly (number | string)[], end: string) => numbers.map((number) => `wall_stone${number}${end}`);
const EACH = ['', ...Array.from({ length: 17 }, (_, at) => at + 1)];

/** Of `wall_stone99` and `roof_slate` this client does not know the look. */
export const TABLE = {
  version: 1,
  materials: { stone: { cap: 'coping' }, marble: { cap: 'coping' }, planks: { cap: 'own' }, rock: { cap: 'none' }, coping: { cap: 'none' }, clay: { cap: 'none', hip: [8, 0.92] }, thatch: { cap: 'none' }, ice: { cap: 'own', planned: true } },
  dyes: { sand: [1, 0.85, 0.6], blue: [0.68, 0.89, 1], sandstone: [1, 0.86, 0.76] },
  sides: {
    usual: { 111: { edges: ['south'] }, 131: { edges: ['east'] }, 141: { edges: ['south', 'east'] }, 181: { edges: [] } },
    swapped: { 111: { edges: ['east'] }, 131: { edges: ['south'] }, 141: { edges: ['south', 'east'] }, 181: { edges: [] } },
    cave: {
      101: { high: ['front'] }, 111: { high: ['back', 'right'] }, 121: { high: ['left'] }, 131: { high: ['right', 'front'] }, 141: { high: ['back'] },
      151: { high: ['front', 'left'] }, 161: { high: ['right'] }, 171: { high: ['back', 'left'] }, 181: { high: ['back', 'right', 'left'] },
    },
    'cave-inner': { 121: { high: ['back', 'right', 'front'] }, 141: { high: ['right', 'front', 'left'] }, 161: { high: ['back', 'front', 'left'] } },
    'cut-left': { 101: { without: 'left' } },
    rounded: { 102: { without: 'right' }, 104: { without: 'front' } },
    roof: { 111: { fall: 'south' }, 121: { fall: 'east-end' }, 131: { fall: 'west-strip' }, 141: { fall: 'valley' }, 151: { fall: 'north-strip' }, 161: { fall: 'south-end' }, 171: { fall: 'east' }, 181: { fall: 'hip' } },
    'flat-roof': { 111: { fall: 'south' }, 131: { fall: 'west-strip' }, 141: { fall: 'corner-strip' }, 151: { fall: 'north-strip' }, 171: { fall: 'east' }, 181: { fall: 'hip' } },
  },
  families: [
    {
      family: 'stone-wall', pictures: stones([...EACH, 99], '.d'), shape: 'wall', sides: 'usual', thickness: 0.25, height: 24, material: 'stone',
      except: [
        { pictures: stones(EACH, '_w'), opening: 'window', height: 50 }, { pictures: ['wall_stone4_w1', 'wall_stone9_w1'], opening: 'grille', height: 50 },
        { pictures: ['wall_stone9_w2'], opening: 'framed', height: 50 }, { pictures: ['wall_stone10_w2'], opening: 'open', height: 50 }, { pictures: ['wall_broken'], shape: 'picture', why: 'Broken.' },
      ],
    },
    {
      family: 'marble-wall', pictures: ['wall_marble1.d'], shape: 'wall', sides: 'swapped', thickness: 0.25, height: 24, material: 'marble', dye: 'sandstone', colours: { '01': 'sand', '02': 'blue' },
      except: [{ pictures: ['wall_marble1_wb'], opening: 'window', height: 50, sides: 'usual' }],
    },
    { family: 'fortress-wall', pictures: ['wall_high'], shape: 'wall', sides: 'swapped', thickness: 0.25, height: 66, material: 'stone', top: 'battlements' },
    { family: 'block', pictures: ['fwall_stone.d'], shape: 'block', height: 24, material: 'stone', except: [{ pictures: ['fwall_stone2.d'], shape: 'cut', sides: 'cut-left' }, { pictures: ['wall_round'], shape: 'round', sides: 'rounded' }] },
    { family: 'ice', pictures: ['fwall_ice'], shape: 'block', height: 24, material: 'ice' },
    { family: 'rock', pictures: ['fwall_rock1.d'], shape: 'rock', height: 24, material: 'rock' },
    { family: 'cave', pictures: ['wall_cave1'], shape: 'slope', sides: 'cave', height: 24, material: 'rock', except: [{ pictures: ['wall_cave1b'], sides: 'cave-inner' }] },
    { family: 'tiles', pictures: ['roof_brick', 'roof_brick_brown', 'roof_brick_gray', 'roof_slate'], shape: 'roof', sides: 'roof', height: 24, eave: 3, material: 'clay' },
    { family: 'boards', pictures: ['roof_wood'], shape: 'roof', sides: 'roof', height: 32, eave: 3, material: 'planks' },
    { family: 'thatch', pictures: ['roof_thatch'], shape: 'roof', sides: 'flat-roof', height: 10, eave: 5, material: 'thatch' },
    { family: 'slabs', pictures: ['roof_sandstone'], shape: 'roof', sides: 'flat-roof', height: 8, eave: 8, material: 'coping', dye: 'sandstone' },
    { family: 'chimney', pictures: ['chimney'], shape: 'picture', why: 'It is hollow.' },
  ],
};
export const KINDS = new Kinds(TABLE);
