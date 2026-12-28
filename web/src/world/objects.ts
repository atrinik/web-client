// Which new pictures stand for old ones of things, such as furniture, doors, trees and bridges, by the tables that come with the art
// (`docs/OBJECT_PICTURES.md` of `atrinik/content`). `npm run fetch-materials` makes one list of them.
import { MATERIALS } from './kinds.ts';
import { cuttingOf, fieldsOf, filesOf, numbersOf, type Cutting, type Sizes } from './land.ts';
import type { MapState } from './map.ts';

export const OBJECTS = 'atrinik-web-objects-v1';
/** How long the list may take. The game starts after it, or without it. */
const LIST_MS = 15_000;

/** A new picture, in several versions for different places. */
export interface Kind {
  readonly name: string;
  /** The number of the sheet that it is in. */
  readonly sheet: number;
  /** People walk on it. */
  readonly lies: boolean;
  readonly variants: readonly (readonly [full: Cutting, half: Cutting])[];
}
/** What stands for an old picture. */
export interface Instead {
  readonly kind: Kind;
  /** Another one for a thing that stands higher than the ground, such as a candle on a table. */
  readonly raised?: Kind;
  /** How much lower its top is than that of the old one, in art pixels. What stands on it comes down with it. */
  readonly lowers: number;
}

/** The list, checked as a whole. */
export class Objects {
  readonly sheets: readonly Sizes[];
  readonly #pictures = new Map<string, Instead>();
  readonly #nothing: ReadonlySet<string>;
  readonly #lying: readonly Kind[];

  constructor(list: unknown, folder = '') {
    const wrong = (what: string): never => { throw new Error(`the list of objects is wrong: ${what}`); };
    const { schema, sheets, kinds, pictures, nothing } = fieldsOf(list, 'no list');
    if (schema !== OBJECTS) wrong(`it is ${String(schema)}`);
    this.sheets = Array.isArray(sheets) ? sheets.map((each: unknown) => filesOf(each, folder, 'a sheet')) : wrong('the sheets');
    const known = new Map<string, Kind>();
    for (const [name, value] of Object.entries(fieldsOf(kinds, 'kinds'))) {
      const { sheet, lies, variants } = fieldsOf(value, name);
      if (typeof sheet !== 'number' || !this.sheets[sheet] || !Array.isArray(variants) || variants.length === 0) wrong(name);
      known.set(name, {
        name, sheet: sheet as number, lies: lies === true,
        variants: (variants as unknown[]).map((each) => (Array.isArray(each) && each.length === 2 ? each.map((cutting) => cuttingOf(cutting, name)) as unknown as readonly [Cutting, Cutting] : wrong(name))),
      });
    }
    for (const [name, value] of Object.entries(fieldsOf(pictures, 'pictures'))) {
      const { kind, raised, lowers = 0 } = fieldsOf(value, name);
      const of = (each: unknown) => known.get(String(each)) ?? wrong(`${name} is ${String(each)}`);
      this.#pictures.set(name, { kind: of(kind), ...(raised !== undefined && { raised: of(raised) }), lowers: Number.isInteger(lowers) ? numbersOf([lowers], 1, 0, 64, name)[0]! : wrong(name) });
    }
    this.#lying = [...known.values()].filter(({ lies }) => lies);
    this.#nothing = new Set(Array.isArray(nothing) ? nothing.map(String) : wrong('nothing'));
  }

  /** What stands for an old picture, or nothing if that stays. */
  get(name: string): Instead | undefined { return this.#pictures.get(name); }
  /** All versions of what lies in a sheet. */
  lying(sheet: number): (readonly [Kind, variant: number])[] { return this.#lying.filter((kind) => kind.sheet === sheet).flatMap((kind) => kind.variants.map((_, variant) => [kind, variant] as const)); }
  /** Whether an old picture is part of something whose new one is complete without it. */
  isNothing(name: string): boolean { return this.#nothing.has(name); }
}

/** Loads the list; nothing if there is none that this can read, and then things keep their old pictures. */
export async function objects(folder = MATERIALS, limit = LIST_MS): Promise<Objects | undefined> {
  try {
    const response = await fetch(`${folder}objects.json`, { signal: AbortSignal.timeout(limit) });
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw new Error('there is no objects.json');
    return new Objects(await response.json(), folder);
  } catch (error) {
    console.warn('things keep their old pictures:', error);
    return undefined;
  }
}

/** What hangs on a wall, even if there is a table before it. */
const HANGS = /wall|^(?:picture|painting|clock|mirror_big|magic_mirror|sign_|lantern2?_magic|flag)/;
/** Whether something above the ground may stand on a table of its tile. */
export const isOnTable = (name: string): boolean => !HANGS.test(name);

const u64 = (value: bigint) => BigInt.asUintN(64, value);
const mix = (value: bigint): bigint => {
  value = u64((value ^ (value >> 30n)) * 0xbf58476d1ce4e5b9n);
  value = u64((value ^ (value >> 27n)) * 0x94d049bb133111ebn);
  return value ^ (value >> 31n);
};
/** Where something is in the world: its level, 0 for the open ground, and its tile. */
export type Where = readonly [level: number, x: number, y: number];
/** A number for a place, which is the same for everybody and at all times: that of Tilewright's world format, so that things look the same there. */
export const hashOf = (seed: number, [level, x, y]: Where): bigint => [level, x, y].reduce((value, part) => mix(value ^ u64(BigInt(part))), mix(BigInt(seed)));
/** Which of several looks something has at a place, by their weights. */
export function pick(seed: number, weights: readonly number[], where: Where): number {
  let left = Number(hashOf(seed, where) % BigInt(weights.reduce((sum, each) => sum + each, 0)));
  return weights.findIndex((weight) => (left -= weight) < 0);
}

/** The maps of the open world have their column and row in their name, and so many tiles each way. */
const [WORLD, SIDE] = [/(?:^|\/)world_(-?\d+)_(-?\d+)(?:_-?\d+)?$/, 24] as const;
/** The place of a tile in the world, or in its map if that has none there. The numbers of tiles in the page differ between players. */
export function whereOf({ player, position, info, ground = 0 }: Pick<MapState, 'player' | 'position' | 'info' | 'ground'>, level: number, x: number, y: number): Where {
  const [, column = 0, row = 0] = WORLD.exec(info.path)?.map(Number) ?? [];
  return [level - ground, column * SIDE + position[0] + x - player.x, row * SIDE + position[1] + y - player.y];
}
