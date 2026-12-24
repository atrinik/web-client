import { PacketReader, ProtocolError } from '../classic/protocol/packet.ts';
import { MAXIMUM_DEPTH, tileKey, tileX, tileY, type MapState } from '../classic/world/map.ts';
import type { Grid } from './grid.ts';
import { NO_SKY } from './sky.ts';

const MAXIMUM_FRAGMENTS = 256;
const KNOWN = 1 << 15;
export const OPEN_COVER = 1 << 16;
export const SKY_EXIT = 1 << 17;
const OUTSIDE = 1 << 27;
const RESERVED = 0xf0000000;
/** What each class of ceiling stops: opaque, glass, grate and open. */
export const CEILING = [255, 70, 90, 0] as const;

/** What stops the light of the sky above each cell of a level, 0 to 255. */
export interface CoverLevel { readonly depth: number; readonly cells: readonly { readonly x: number; readonly y: number; readonly stops: number }[] }

export interface Structure {
  readonly levels: readonly CoverLevel[];
  /** Which sky is above the cells of the player's level, by their place in the view. */
  readonly skies: ReadonlyMap<number, number>;
}

/**
 * Reads the roofs from CELESTIAL_STRUCTURE (CLIENT_CELESTIAL.md). The view does
 * not show the ceiling of the room the player is in, so only this packet tells
 * a room from a yard.
 */
export function readCover(body: Uint8Array): Structure {
  const reader = new PacketReader(body);
  reader.u32(); // the generation, shared with CELESTIAL
  const count = reader.u16();
  if (count > MAXIMUM_FRAGMENTS) throw new ProtocolError('too many structure fragments');
  const levels = new Map<number, Map<number, { x: number; y: number; stops: number }>>();
  const skies = new Map<number, number>();
  for (let i = 0; i < count; i += 1) {
    const depth = reader.i8();
    const [left, top, width, height] = [reader.u8(), reader.u8(), reader.u8(), reader.u8()];
    const sky = reader.u8();
    if (Math.abs(depth) > MAXIMUM_DEPTH || width === 0 || height === 0 || left + width > 32 || top + height > 32) {
      throw new ProtocolError('invalid structure fragment');
    }
    let cells = levels.get(depth);
    if (cells === undefined) levels.set(depth, (cells = new Map()));
    for (let at = 0; at < width * height; ) {
      const run = reader.u8();
      const value = reader.u32();
      if (run === 0 || at + run > width * height) throw new ProtocolError('invalid structure run');
      if ((value !== 0 && !(value & KNOWN)) || value & RESERVED || (value & OUTSIDE && value !== ((KNOWN | OUTSIDE) >>> 0))) {
        throw new ProtocolError('invalid structure cell');
      }
      if (value !== 0) for (let cell = at; cell < at + run; cell += 1) {
        const [x, y] = [left + (cell % width), top + Math.floor(cell / width)];
        const key = tileKey(x, y);
        if (cells.has(key)) throw new ProtocolError('structure fragments overlap');
        const open = value & (OUTSIDE | SKY_EXIT);
        cells.set(key, { x, y, stops: sky === NO_SKY ? 255 : open ? 0 : value & OPEN_COVER ? CEILING[(value >>> 24) & 3]! : 255 });
        if (depth === 0) skies.set(key, sky);
      }
      at += run;
    }
  }
  reader.end();
  return { levels: [...levels].map(([depth, cells]) => ({ depth, cells: [...cells.values()] })), skies };
}

/** What whole maps tell of the roofs. */
export interface Structured {
  /** Whether there are any. */
  readonly whole: boolean;
  /** Another one whenever any roof may have changed. */
  readonly version: number;
  /** What stops the sky right above a tile, or undefined where no map is known. */
  stops(level: number, x: number, y: number): number | undefined;
}

/** The roofs seen so far, in the coordinates of the map, and those of whole maps, which count first. */
export class Cover {
  readonly #levels = new Map<number, Map<number, number>>();
  #generation = -1;
  readonly #maps: Structured | undefined;
  /** The last answers of `spread` where whole maps told everything. */
  readonly #spread = new Map<number, { readonly name: string; readonly stops: Uint8Array }>();

  constructor(maps?: Structured) { this.#maps = maps; }

  /** Applies a structure to the map update it was sent for. Returns the levels that changed. */
  apply(structure: Structure | undefined, state: MapState): Set<number> {
    const changed = new Set<number>();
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
    const { origin: [left, top], width, height } = grid.place;
    const maps = this.#maps?.whole ? this.#maps : undefined;
    const name = `${left} ${top} ${maps?.version} ${level > player}`;
    const last = this.#spread.get(level);
    if (maps && last?.name === name) return last.stops;
    const stops = new Uint8Array(grid.size).fill(level > player ? 0 : 255);
    const known = new Uint8Array(grid.size);
    for (const [key, value] of this.#levels.get(level) ?? []) {
      const at = grid.at(key);
      if (at < 0) continue;
      stops[at] = value;
      known[at] = 1;
    }
    if (maps) {
      let all = true;
      for (let at = 0; at < grid.size; at += 1) {
        const value = maps.stops(level, left + (at % width), top + Math.floor(at / width));
        if (value === undefined) all = false;
        else [stops[at], known[at]] = [value, 1];
      }
      if (all) this.#spread.set(level, { name, stops });
      if (all) return stops;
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

  /** What stops the sky above a cell, or undefined if nothing is known of it. */
  get(level: number, key: number): number | undefined {
    return (this.#maps?.whole ? this.#maps.stops(level, tileX(key), tileY(key)) : undefined) ?? this.#levels.get(level)?.get(key);
  }
}
