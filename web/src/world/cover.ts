import { tileKey, tileX, tileY, type MapState } from './map.ts';
import type { Grid } from './grid.ts';

/** What stops the light of the sky above each cell of a level, 0 to 255. */
export interface CoverLevel { readonly depth: number; readonly cells: readonly { readonly x: number; readonly y: number; readonly stops: number }[] }

export interface Structure {
  readonly levels: readonly CoverLevel[];
  /** Which sky is above the cells of the player's level, by their place in the view. */
  readonly skies: ReadonlyMap<number, number>;
}

/** What whole maps tell of the roofs, and of the ground that storeys stand on. */
export interface Structured {
  /** Whether there are any. */
  readonly whole: boolean;
  /** Another one whenever any roof may have changed. */
  readonly version: number;
  /** Whether what no map tells of also stays unknown until then. */
  readonly isFinal?: boolean;
  /** What stops the sky right above a tile, or undefined where no map is known. */
  stops(level: number, x: number, y: number): number | undefined;
  /** How high the ground of a tile is, also where it does not show; undefined where no map tells. */
  height(level: number, x: number, y: number): number | undefined;
}

/** Neither list is ever changed. */
interface Told { readonly name: string; readonly stops: Uint8Array; readonly known: Uint8Array; readonly isAll: boolean }

/** The roofs seen so far, in the coordinates of the map, and those of whole maps, which count first. */
export class Cover {
  readonly #levels = new Map<number, Map<number, number>>();
  #generation = -1;
  /** Whether the last structure told something else of a roof that was known before. */
  isTurned = false;
  readonly #maps: Structured | undefined;
  /** What whole maps told last of the cells of the grid, for as long as they tell the same. */
  readonly #told = new Map<number, Told>();

  constructor(maps?: Structured) { this.#maps = maps; }

  /** Applies a structure to the map update it was sent for. Returns the levels that changed. */
  apply(structure: Structure | undefined, state: MapState): Set<number> {
    const changed = new Set<number>();
    this.isTurned = false;
    if (state.generation !== this.#generation) {
      for (const level of this.#levels.keys()) changed.add(level);
      this.#levels.clear();
      this.#generation = state.generation;
    }
    const [left, top] = [state.player.x - (state.width >> 1), state.player.y - (state.height >> 1)];
    for (const { depth, cells } of structure?.levels ?? []) {
      const level = state.player.level + depth;
      let known = this.#levels.get(level);
      if (known === undefined) this.#levels.set(level, (known = new Map()));
      for (const { x, y, stops } of cells) {
        const key = tileKey(left + x, top + y);
        if (known.get(key) === stops) continue;
        if (known.has(key)) this.isTurned = true;
        known.set(key, stops);
        changed.add(level);
      }
    }
    // Levels the server leaves out for now, such as storeys over a player who is indoors, are remembered too.
    for (const [level, known] of this.#levels) {
      for (const key of known.keys()) {
        const far = Math.max(Math.abs(tileX(key) - state.player.x) / state.width, Math.abs(tileY(key) - state.player.y) / state.height);
        if (far > 3) known.delete(key);
      }
      if (known.size === 0) this.#levels.delete(level);
    }
    return changed;
  }

  /** Whether any cell of a level is under the open sky. */
  open(level: number): boolean {
    for (const stops of this.#levels.get(level)?.values() ?? []) if (stops < 200) return true;
    return false;
  }

  /**
   * Whether a roof or the ground is over a cell, glass and gratings too. A single hole
   * in a ceiling does not count as open: passing under it shows nothing of what is above.
   */
  over(level: number, key: number): boolean {
    // Without a structure the map has no sky at all.
    if (this.get(level, key) !== 0) return true;
    const [x, y] = [tileX(key), tileY(key)];
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
      if ((dx !== 0 || dy !== 0) && this.get(level, tileKey(x + dx, y + dy)) === 0) return false;
    }
    return true;
  }

  /**
   * What stops the sky above every cell of the grid. On the player's level and
   * below, places not seen yet are like the nearest known one, or covered: so a
   * step through a door changes nothing around the house. `walls` count last, since
   * a roof ends with the wall below it. Of the levels above the
   * server tells all there is, so whatever is not known there is open air.
   */
  spread(level: number, grid: Grid, player: number, walls: ReadonlySet<number> = new Set()): Uint8Array {
    const { width, height } = grid.place;
    const told = this.#maps?.whole ? this.#tell(this.#maps, level, grid, level > player ? 0 : 255) : undefined;
    if (told?.isAll) return told.stops;
    const stops = told ? told.stops.slice() : new Uint8Array(grid.size).fill(level > player ? 0 : 255);
    const known = told ? told.known.slice() : new Uint8Array(grid.size);
    for (const [key, value] of this.#levels.get(level) ?? []) {
      const at = grid.at(key);
      if (at < 0 || told?.known[at]) continue;
      stops[at] = value;
      known[at] = 1;
    }
    if (level > player) return stops;
    // In row order, so that ties do not depend on the way the player came.
    const queue = new Uint16Array(grid.size);
    const late: number[] = [];
    let end = 0;
    for (let at = 0; at < known.length; at += 1) if (known[at]) {
      if (walls.has(at)) late.push(at);
      else queue[end++] = at;
    }
    const reach = (near: number, from: number) => {
      if (known[near]) return;
      known[near] = 1;
      stops[near] = stops[from]!;
      queue[end++] = near;
    };
    for (let next = 0; next < end || late.length > 0; next += 1) {
      if (next === end) for (const at of late.splice(0)) queue[end++] = at;
      const at = queue[next]!;
      const [x, y] = [at % width, Math.floor(at / width)];
      if (y > 0) reach(at - width, at);
      if (x > 0) reach(at - 1, at);
      if (x < width - 1) reach(at + 1, at);
      if (y < height - 1) reach(at + width, at);
    }
    return stops;
  }

  /** What whole maps tell of the cells of the grid; `other` stands where they tell nothing. */
  #tell(maps: Structured, level: number, { place: { origin: [left, top], width, height }, size }: Grid, other: number): Told {
    const name = `${left} ${top} ${maps.version} ${other}`;
    const last = this.#told.get(level);
    if (last?.name === name) return last;
    const [stops, known] = [new Uint8Array(size).fill(other), new Uint8Array(size)];
    let isAll = true;
    for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 1) {
      const value = maps.stops(level, left + x, top + y);
      if (value === undefined) isAll = false;
      else {
        stops[at] = value;
        known[at] = 1;
      }
    }
    const told = { name, stops, known, isAll };
    if (isAll || maps.isFinal) this.#told.set(level, told);
    return told;
  }

  /** Another one whenever whole maps may tell something else. */
  get version(): number { return this.#maps?.version ?? 0; }

  /** How high the ground of a tile is by the whole maps, if they know it. */
  height(level: number, key: number): number | undefined {
    return this.#maps?.whole ? this.#maps.height(level, tileX(key), tileY(key)) : undefined;
  }

  /** What stops the sky above a cell, or undefined if nothing is known of it. */
  get(level: number, key: number): number | undefined {
    return (this.#maps?.whole ? this.#maps.stops(level, tileX(key), tileY(key)) : undefined) ?? this.#levels.get(level)?.get(key);
  }
}
