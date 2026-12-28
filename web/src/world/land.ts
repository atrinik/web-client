// What the floors of the maps are of and what grows on them, by the tables that come with the art (`docs/GROUND_MATERIALS.md` and
// `docs/GROUND_THINGS.md` of `atrinik/content`). `npm run fetch-materials` makes one list of them.
import { WATERS, type Kind } from '../assets/shore.ts';
import { MATERIALS } from './kinds.ts';

export const LAND = 'atrinik-web-ground-v1';
/** How long the list may take. The game starts after it, or without it. */
const LIST_MS = 15_000;

export type Three = readonly [number, number, number];
/** A file for each size: in full, with two of its pixels for one of the world, and in half. */
export type Sizes = readonly [full: string, half: string];
/** What a floor is of. Lines in it run from west to east, or from north to south if it is `turned`. */
export interface Floor { readonly soil: string; readonly tint?: Three; readonly turned: boolean; readonly grows?: string }
export interface Soil { readonly files: Sizes; /** Its mean colour, which shows until the picture is there. */ readonly color: Three }
/** A place in the sheet of things: x, y, width and height, and the point of it that stands on the ground. */
export type Cutting = readonly [x: number, y: number, width: number, height: number, footX: number, footY: number];
export interface Thing { readonly lies: boolean; readonly variants: readonly (readonly [full: Cutting, half: Cutting])[] }
/** How things are spread over a tile: anywhere on it, in the rows of a field, or one on a `share` of all tiles. */
export interface Crop { readonly way: 'spread' | 'rows' | 'chance'; readonly count: number; readonly share: number; readonly mix: readonly (readonly [thing: string, weight: number])[] }

/** The pictures of water: of each kind for its three depths, and eight moments of waves in two columns, and eight of the rings of rain, one below the other. */
export interface WaterList { readonly kinds: Readonly<Record<Kind, readonly Soil[]>>; readonly waves: string; readonly rings: string }

type Fields = Readonly<Record<string, unknown>>;
const wrong = (what: string): never => { throw new Error(`the list of ground is wrong: ${what}`); };
const fieldsOf = (value: unknown, what: string): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : wrong(what));
const textOf = (value: unknown, what: string): string => (typeof value === 'string' ? value : wrong(what));
const numbersOf = (value: unknown, count: number, least: number, most: number, what: string): readonly number[] =>
  (Array.isArray(value) && value.length === count && value.every((each) => typeof each === 'number' && each >= least && each <= most) ? value : wrong(what));
const filesOf = (value: unknown, folder: string, what: string): Sizes =>
  (Array.isArray(value) && value.length === 2 && value.every((file) => typeof file === 'string' && /^[0-9a-f]{16}\.png$/.test(file)) ? value.map((file: string) => folder + file) as unknown as Sizes : wrong(what));
const WAYS = ['spread', 'rows', 'chance'] as const;
/** A place in a sheet, in whole pixels. */
const cuttingOf = (value: unknown, what: string): Cutting => {
  const cutting = numbersOf(value, 6, 0, 4096, what);
  return cutting.every(Number.isInteger) && cutting[2]! > 0 && cutting[3]! > 0 ? cutting as unknown as Cutting : wrong(what);
};
/** The most things on a tile. */
const MOST = 12;

/** The list, checked as a whole. */
export class Land {
  readonly soils = new Map<string, Soil>();
  readonly crops = new Map<string, Crop>();
  readonly things = new Map<string, Thing>();
  /** The sheet with all the things. */
  readonly sheet: Sizes;
  /** Without it, water is what it always was. */
  readonly water: WaterList | undefined;
  readonly #floors = new Map<string, Floor>();

  constructor(list: unknown, folder = '') {
    const { schema, soils, floors, crops, things, sheet, water } = fieldsOf(list, 'no list');
    if (schema !== LAND) wrong(`it is ${String(schema)}`);
    this.sheet = filesOf(sheet, folder, 'the sheet');
    const soilOf = (value: unknown, name: string): Soil => {
      const { files, color } = fieldsOf(value, name);
      return { files: filesOf(files, folder, name), color: numbersOf(color, 3, 0, 255, name) as Three };
    };
    for (const [name, value] of Object.entries(fieldsOf(soils, 'soils'))) this.soils.set(name, soilOf(value, name));
    if (water !== undefined) {
      const { kinds, waves, rings } = fieldsOf(water, 'water');
      const depths = (kind: Kind) => {
        const all = fieldsOf(kinds, 'water')[kind];
        return Array.isArray(all) && all.length === 3 ? all.map((each) => soilOf(each, `water ${kind}`)) : wrong(`water ${kind}`);
      };
      this.water = { kinds: Object.fromEntries(WATERS.map((kind) => [kind, depths(kind)])) as unknown as WaterList['kinds'], waves: filesOf([waves, waves], folder, 'waves')[0], rings: filesOf([rings, rings], folder, 'rings')[0] };
    }
    for (const [name, value] of Object.entries(fieldsOf(things, 'things'))) {
      const { lies, variants } = fieldsOf(value, name);
      if (!Array.isArray(variants) || variants.length === 0) wrong(name);
      this.things.set(name, {
        lies: lies === true,
        variants: (variants as unknown[]).map((each) => (Array.isArray(each) && each.length === 2 ? each.map((cutting) => cuttingOf(cutting, name)) as unknown as readonly [Cutting, Cutting] : wrong(name))),
      });
    }
    for (const [name, value] of Object.entries(fieldsOf(crops, 'crops'))) {
      const { way, count = 1, share = 1, mix } = fieldsOf(value, name);
      const parts = Object.entries(fieldsOf(mix, name)).map(([thing, weight]) => [this.things.has(thing) ? thing : wrong(`${name} has ${thing}`), numbersOf([weight], 1, 0, 1e6, name)[0]!] as const);
      if (parts.length === 0) wrong(name);
      this.crops.set(name, {
        way: WAYS.find((each) => each === way) ?? wrong(name), count: numbersOf([count], 1, 1, MOST, name)[0]!, share: numbersOf([share], 1, 0, 1, name)[0]!, mix: parts,
      });
    }
    for (const [name, value] of Object.entries(fieldsOf(floors, 'floors'))) {
      const { kind, tint, turn, set } = fieldsOf(value, name);
      const soil = textOf(kind, name);
      if (!this.soils.has(soil)) wrong(`${name} is of ${soil}`);
      if (set !== undefined && !this.crops.has(textOf(set, name))) wrong(`${name} has ${String(set)}`);
      this.#floors.set(name, { soil, turned: turn === 'y', ...(tint !== undefined && { tint: numbersOf(tint, 3, 0, 2, name) as Three }), ...(set !== undefined && { grows: set as string }) });
    }
  }

  /** What a floor is of by the name of its picture, or nothing if it keeps that. A last word may tell its shade, which is not in the list. */
  floor(name: string): Floor | undefined { return this.#floors.get(name) ?? this.#floors.get(name.replace(/_(?:mid|dull)(?=\.[^.]*$)/, '')); }
}

/** Loads the list; nothing if there is none that this can read, and then floors stay the pictures they always were. */
export async function land(folder = MATERIALS, limit = LIST_MS): Promise<Land | undefined> {
  try {
    const response = await fetch(`${folder}ground.json`, { signal: AbortSignal.timeout(limit) });
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw new Error('there is no ground.json');
    return new Land(await response.json(), folder);
  } catch (error) {
    console.warn('floors stay pictures:', error);
    return undefined;
  }
}
