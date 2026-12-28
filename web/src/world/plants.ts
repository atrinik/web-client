import { chance } from '../assets/edges.ts';
export { chance };
import type { Crop, Land } from './land.ts';

/** Something that grows or lies on a tile: which picture of which thing, and where, from 0 at the tile's far corner to 1. */
export interface Plant { readonly thing: string; readonly variant: number; readonly x: number; readonly y: number }

/** Tiles after which the same things grow again: a map of the world is so long, and the numbers of its tiles differ between players. */
const AFTER = 24;
/** The place of a tile by which its things are chosen, the same one for everybody. */
export function placeOf({ player, position }: { readonly player: { readonly x: number; readonly y: number }; readonly position: readonly [number, number] }, x: number, y: number): readonly [number, number] {
  const wrap = (value: number) => ((value % AFTER) + AFTER) % AFTER;
  return [wrap(x - player.x + position[0]), wrap(y - player.y + position[1])];
}

/** What the numbers of `chance` are for. */
const For = { PLACE: 1, ROW: 3, WAY: 499, SHARE: 500, WHICH: 700, VARIANT: 900 } as const;

/** So many different ways there are for what covers a tile. */
export const WAYS = 8;
/** Rows and columns of tiles on the screen after which the ways come again, as the pictures of ground do. */
const ROUND = 16;
/** The way of what covers a tile. It goes by where the tile is in the picture of the ground, which shows the same things. */
export const wayOf = (x: number, y: number): number => Math.floor(chance((((x + y) % ROUND) + ROUND) % ROUND, (((x - y) % ROUND) + ROUND) % ROUND, For.WAY) * WAYS);
/** Whether something hides who stands on the middle of the tile. What lies there is under everybody's feet. */
export const isBefore = (land: Land, { thing, x, y }: Plant): boolean => !land.things.get(thing)!.lies && x + y >= 1;

/** The ridges of a field, on each tile. */
const RIDGES = 3;

/** What grows on the tile at a place. What covers it all goes by its way instead, with 0 beside it. */
export function grow(land: Land, { way, count, share, mix }: Crop, [x, y]: readonly [number, number], turned: boolean): Plant[] {
  if (way === 'chance' && chance(x, y, For.SHARE) >= share) return [];
  const all = mix.reduce((sum, [, weight]) => sum + weight, 0);
  const [a, b] = [chance(x, y, For.PLACE), chance(x, y, For.PLACE + 1)];
  return Array.from({ length: way === 'chance' ? 1 : count }, (_, at) => {
    let left = chance(x, y, For.WHICH + at) * all;
    const [thing] = mix.find(([, weight]) => (left -= weight) < 0) ?? mix.at(-1)!;
    const variant = Math.floor(chance(x, y, For.VARIANT + at) * land.things.get(thing)!.variants.length);
    if (way !== 'rows') return { thing, variant, x: 0.05 + 0.9 * ((a + at * 0.7548777) % 1), y: 0.05 + 0.9 * ((b + at * 0.5698403) % 1) };
    // As many on each ridge, or one on some of them.
    const [ridge, each] = [at % RIDGES, Math.max(1, Math.ceil(count / RIDGES))];
    const along = (Math.floor(at / RIDGES) + (count < RIDGES ? 0.25 + 0.5 * (at % 2) : 0.5)) / (count < RIDGES ? 1 : each) + (chance(x, y, For.ROW + at) - 0.5) * 0.16;
    const across = ridge / RIDGES + (chance(x, y, For.ROW + 37 + at) - 0.5) * 0.05;
    return { thing, variant, x: turned ? Math.max(0, across) : along, y: turned ? along : Math.max(0, across) };
  });
}
