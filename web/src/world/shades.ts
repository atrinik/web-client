import { LayerKind, SUB_LAYERS, tileKey, tileX, tileY, type Level, type MapObject, type Tile } from './map.ts';

/** How dull grass is, by the last word of its picture's name; without one it is fresh. */
const WORDS: Readonly<Record<string, number>> = { mid: 0.5, dull: 1 };
/** From fresh to dull in so many steps: from tile to tile, nobody sees one. */
export const STEPS = 16;
/** The grass of a tile is as dull as that so near to it, in tiles, and changes over twice as many. */
const NEAR = 3.7;
const SIDE = Math.ceil(NEAR) * 2 + 1;
const RING = Array.from({ length: SIDE * SIDE }, (_, at) => [at % SIDE - (SIDE >> 1), Math.floor(at / SIDE) - (SIDE >> 1)] as const).filter(([dx, dy]) => Math.hypot(dx, dy) <= NEAR);

interface Field { readonly cells: Map<number, number>; /** Those that were asked for. */ readonly steps: Map<number, number>; readonly kinds: Set<number> }

/** Tells how dull the grass of each tile is, with a soft change between places. */
export class Shades {
  readonly #name: (object: MapObject) => string | undefined;
  readonly #levels = new Map<number, Field>();

  /** `name` gives the name of a floor's picture if that is of grass. */
  constructor(name: (object: MapObject) => string | undefined) { this.#name = name; }

  /** From 0, fresh, to `STEPS`, dull. */
  at(level: number, key: number): number {
    const its = this.#at(level);
    let step = its.steps.get(key);
    if (step === undefined) its.steps.set(key, (step = mean(its, key)));
    return step;
  }

  /** These tiles were drawn anew. Tells which others look different now. */
  mark(level: number, tiles: Level | undefined, keys: Iterable<number>): ReadonlySet<number> {
    const its = this.#at(level);
    const [fresh, known]: [number[], number] = [[], its.kinds.size];
    for (const key of keys) {
      const tile = tiles?.get(key);
      const dull = tile && this.#dullOf(tile);
      if (!tile) its.steps.delete(key);
      if (dull === its.cells.get(key)) continue;
      if (dull === undefined) its.cells.delete(key);
      else {
        its.cells.set(key, dull);
        its.kinds.add(dull);
      }
      fresh.push(key);
    }
    const changed = new Set<number>();
    // A floor may have been asked for before its map was here. With the first tiles of a shade all are looked at again.
    const looked = new Set<number>(its.kinds.size > known ? its.steps.keys() : []);
    // Where all grass is alike, more of it changes nothing else.
    if (its.kinds.size > 1) for (const key of fresh) for (const [dx, dy] of RING) looked.add(tileKey(tileX(key) + dx, tileY(key) + dy));
    for (const key of looked) {
      const before = its.steps.get(key);
      if (before === undefined) continue;
      const step = mean(its, key);
      if (step === before) continue;
      its.steps.set(key, step);
      changed.add(key);
    }
    return changed;
  }

  clear(): void { this.#levels.clear(); }

  #at(level: number): Field {
    let its = this.#levels.get(level);
    if (!its) this.#levels.set(level, (its = { cells: new Map(), steps: new Map(), kinds: new Set() }));
    return its;
  }

  #dullOf(tile: Tile): number | undefined {
    for (let surface = SUB_LAYERS - 1; surface >= 0; surface -= 1) {
      const floor = tile.objects.get(surface * SUB_LAYERS + LayerKind.FLOOR);
      const name = floor && this.#name(floor);
      if (name) return WORDS[/_([a-z]+)\.[^.]*$/.exec(name)?.[1] ?? ''] ?? 0;
    }
    return undefined;
  }
}

function mean({ cells, kinds }: Field, key: number): number {
  if (kinds.size < 2) return (kinds.values().next().value ?? 0) * STEPS;
  const [x, y] = [tileX(key), tileY(key)];
  let [sum, count] = [0, 0];
  for (const [dx, dy] of RING) {
    const dull = cells.get(tileKey(x + dx, y + dy));
    if (dull === undefined) continue;
    sum += dull;
    count += 1;
  }
  return count === 0 ? 0 : Math.round(sum / count * STEPS);
}
