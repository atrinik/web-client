import type { Materials, Pictures } from '../src/assets/materials.ts';
import { Kinds } from '../src/world/kinds.ts';
import { Mason } from '../src/world/walls.ts';

/** A short table in the form of the real one, for the tests. */
const stones = (numbers: readonly (number | string)[], end: string) => numbers.map((number) => `wall_stone${number}${end}`);
const EACH = ['', ...Array.from({ length: 17 }, (_, at) => at + 1)].filter((number) => number !== 2 && number !== 17);

/** Of `wall_stone99` and `roof_slate` there are no pictures, and no client knows what is on `wall_spiked`. */
export const TABLE = {
  version: 1,
  materials: { stone: { cap: 'coping' }, marble: { cap: 'coping' }, planks: { cap: 'own' }, rock: { cap: 'none' }, coping: { cap: 'none' }, clay: { cap: 'none', hip: [8, 0.92] }, thatch: { cap: 'none' }, ice: { cap: 'own', planned: true }, granite: { cap: 'coping' }, slate: { cap: 'none' }, 'field-stone': { cap: 'coping', planned: true } },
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
      family: 'stone-wall', pictures: stones(EACH, '.d'), shape: 'wall', sides: 'usual', thickness: 0.25, height: 24, material: 'stone',
      except: [
        { pictures: stones(EACH, '_w'), opening: 'window', height: 50 }, { pictures: ['wall_stone4_w1', 'wall_stone9_w1'], opening: 'grille', height: 50 },
        { pictures: ['wall_stone9_w2'], opening: 'framed', height: 50 }, { pictures: ['wall_stone10_w2'], opening: 'open', height: 50 }, { pictures: ['wall_broken'], shape: 'picture', why: 'Broken.' },
      ],
    },
    { family: 'field-stone', pictures: ['wall_stone2.d', 'wall_stone17.d'], shape: 'wall', sides: 'usual', thickness: 0.25, height: 24, material: 'field-stone', except: [{ pictures: ['wall_stone17_w'], opening: 'window', height: 50 }] },
    {
      family: 'marble-wall', pictures: ['wall_marble1.d'], shape: 'wall', sides: 'swapped', thickness: 0.25, height: 24, material: 'marble', dye: 'sandstone', colours: { '01': 'sand', '02': 'blue' },
      except: [{ pictures: ['wall_marble1_wb'], opening: 'window', height: 50, sides: 'usual' }],
    },
    { family: 'fortress-wall', pictures: ['wall_high'], shape: 'wall', sides: 'swapped', thickness: 0.25, height: 66, material: 'stone', top: 'battlements', except: [{ pictures: ['wall_high_c'], shape: 'upper-wall', bottom: 48 }] },
    { family: 'spiked-wall', pictures: ['wall_spiked'], shape: 'wall', sides: 'usual', thickness: 0.25, height: 66, material: 'stone', top: 'spikes' },
    { family: 'new-stone', pictures: ['wall_stone99.d'], shape: 'wall', sides: 'usual', thickness: 0.25, height: 24, material: 'granite' },
    { family: 'block', pictures: ['fwall_stone.d'], shape: 'block', height: 24, material: 'stone', except: [{ pictures: ['fwall_stone2.d'], shape: 'cut', sides: 'cut-left' }, { pictures: ['wall_round'], shape: 'round', sides: 'rounded' }] },
    { family: 'ice', pictures: ['fwall_ice'], shape: 'block', height: 24, material: 'ice' },
    { family: 'rock', pictures: ['fwall_rock1.d'], shape: 'rock', height: 24, material: 'rock' },
    { family: 'cave', pictures: ['wall_cave1'], shape: 'slope', sides: 'cave', height: 24, material: 'rock', except: [{ pictures: ['wall_cave1b'], sides: 'cave-inner' }] },
    { family: 'tiles', pictures: ['roof_brick', 'roof_brick_brown', 'roof_brick_gray'], shape: 'roof', sides: 'roof', height: 24, eave: 3, material: 'clay' },
    { family: 'slates', pictures: ['roof_slate'], shape: 'roof', sides: 'roof', height: 24, eave: 3, material: 'slate' },
    { family: 'boards', pictures: ['roof_wood'], shape: 'roof', sides: 'roof', height: 32, eave: 3, material: 'planks' },
    { family: 'thatch', pictures: ['roof_thatch'], shape: 'roof', sides: 'flat-roof', height: 10, eave: 5, material: 'thatch' },
    { family: 'slabs', pictures: ['roof_sandstone'], shape: 'roof', sides: 'flat-roof', height: 8, eave: 8, material: 'coping', dye: 'sandstone' },
    { family: 'chimney', pictures: ['chimney'], shape: 'picture', why: 'It is hollow.' },
  ],
};
/** Files for what has pictures. */
export const PICTURES: Pictures = Object.fromEntries(['stone', 'marble', 'planks', 'coping', 'clay', 'thatch'].map((name, at) => [name, [`${at}${'0'.repeat(15)}.png`, `${at}${'1'.repeat(15)}.png`]]));
export const KINDS = new Kinds(TABLE, PICTURES);

/** Pictures that are there at once: plain, but for a line across. */
const plain = (width: number, height: number) => ({ size: 0, pixels: { width, height, rgba: Uint8ClampedArray.from({ length: width * height * 4 }, (_, at) => (at % 4 === 3 ? 255 : at < width * 4 ? 60 : 140)) } });
const [WALL, FLAT] = [plain(384, 200), plain(192, 224)];
export const MATERIALS = {
  version: 0, lost: 0, pending: 0, forget() {}, has: (name: string) => Object.hasOwn(PICTURES, name), get: (name: string) => (/coping|clay|thatch/.test(name) ? FLAT : WALL),
} as unknown as Materials;
/** Makes walls and roofs with all of that. */
export const mason = (materials = MATERIALS) => new Mason((id) => ({ id }) as never, KINDS, materials);

/**
 * Something drawn, where a wall that is made of faces is told as the shape that it looks like, with its slab and shade as its faces.
 * It leaves out the art, light and ends of its sides: `blocks.test.ts` looks at those.
 */
export function asShape(each: Record<string, any>): Record<string, any> {
  const sides = (each['faces'] ?? []).filter(({ corners, normal }: any) => normal?.[2] === 0 && Math.max(...corners.flatMap(([x, y]: number[]) => [x, y])) === 1);
  // The feet of walls and blocks go on below the ground, and only those. A block has its top right on its sides, and a wall has a slab there.
  const high = Math.max(...sides.map(({ corners }: any) => corners[0][2]));
  if (!sides.some(({ corners }: any) => corners[2][2] === -1) || each['faces'].some(({ corners, wallTop }: any) => wallTop && corners[0][2] === high)) return each;
  const side = (axis: 0 | 1) => sides.filter(({ normal }: any) => normal[axis] === 1);
  const what = (faces: any[], along: 0 | 1) => (faces.length === 0 ? 'joined' : Math.min(...faces[0].corners.map((corner: number[]) => corner[along])) === 0 ? 'solid' : 'open');
  const [foot] = sides.filter(({ corners }: any) => corners[2][2] === -1);
  return {
    ...each, faces: each['faces'].filter((face: unknown) => !sides.includes(face)),
    shapes: [{ kind: 'wall', south: what(side(1), 0), east: what(side(0), 1), height: high, base: Math.round((1 - foot.uvs[2][1]) * 100) % 100, soften: 1 - foot.shade[2], material: foot.texture }],
  };
}
