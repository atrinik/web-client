import { tileX, tileY, type Level, type MapState } from './map.ts';

export const TILE_WIDTH = 48;
export const TILE_HEIGHT = 24;
/** Art pixels from one level to the next. */
export const STOREY = 50;
/** Holds all remembered tiles, wherever the player is within the jumps. */
const SIDE = 80;
const SNAP = 8;
/** No remembered tile is further from the player than this. */
export const KEPT = SIDE / 2;
/** Tiles around a level's own in its part of the grid: a large object reaches 3 further, its ground spreads by 1, and the renderer looks 1 beyond. */
const MARGIN = 5;

export interface Place { readonly origin: readonly [number, number]; readonly width: number; readonly height: number }

/** Remembers what was sent, so that nothing is sent twice: every change of walls or heights casts shadows again. */
export class Sent {
  readonly #last = new Map<string, readonly ArrayLike<number | null>[]>();

  /** Whether these values differ from the last ones under this name. */
  changed(name: string, ...values: readonly ArrayLike<number | null>[]): boolean {
    const last = this.#last.get(name);
    const same = last !== undefined && last.every((before, i) => {
      const now = values[i]!;
      if (before.length !== now.length) return false;
      for (let at = 0; at < now.length; at += 1) if (before[at] !== now[at]) return false;
      return true;
    });
    if (!same) this.#last.set(name, values);
    return !same;
  }

  forget(name?: string): void {
    if (name === undefined) this.#last.clear();
    else this.#last.delete(name);
  }
}

/**
 * The square of tiles whose heights, fog and light are sent. It follows the
 * player in jumps, so that a step rarely moves it.
 */
export class Grid {
  readonly size = SIDE * SIDE;
  #left = NaN;
  #top = NaN;

  /** Moves with the player; tells whether it did. */
  follow({ player }: MapState): boolean {
    const near = (from: number, at: number) => Math.abs(at - (from + SIDE / 2)) <= SNAP;
    if (near(this.#left, player.x) && near(this.#top, player.y)) return false;
    const snap = (at: number) => Math.round((at - SIDE / 2) / SNAP) * SNAP;
    this.#left = snap(player.x);
    this.#top = snap(player.y);
    return true;
  }

  get place(): Place {
    return { origin: [this.#left, this.#top], width: SIDE, height: SIDE };
  }

  /** The place of a tile in row order, or -1 outside. */
  at(key: number): number {
    return this.index(tileX(key), tileY(key));
  }

  index(x: number, y: number): number {
    const [column, row] = [x - this.#left, y - this.#top];
    return column >= 0 && row >= 0 && column < SIDE && row < SIDE ? row * SIDE + column : -1;
  }

  /** The part of the grid around a level's tiles. Upper levels often have few, and whatever is sent is checked number by number. */
  part(tiles: Level): Place {
    let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const key of tiles.keys()) {
      const [x, y] = [tileX(key), tileY(key)];
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
    [left, right] = [left - MARGIN, right + MARGIN + 1].map((x) => Math.max(this.#left, Math.min(this.#left + SIDE, x))) as [number, number];
    [top, bottom] = [top - MARGIN, bottom + MARGIN + 1].map((y) => Math.max(this.#top, Math.min(this.#top + SIDE, y))) as [number, number];
    return { origin: [left, top], width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  }

  /** The values of a part. */
  cut(values: Uint8Array, { origin, width, height }: Place, channels = 1): Uint8Array {
    const out = new Uint8Array(width * height * channels);
    for (let y = 0; y < height; y += 1) {
      const row = ((origin[1] - this.#top + y) * SIDE + origin[0] - this.#left) * channels;
      out.set(values.subarray(row, row + width * channels), y * width * channels);
    }
    return out;
  }

  /**
   * The values of a part, where empty tiles have the most of their neighbours, or of those
   * marked in `from`, so that art reaching over an edge does not fade into nothing.
   */
  spread(values: Uint8Array, { origin, width, height }: Place, channels = 1, from?: Uint8Array): Uint8Array {
    const out = this.cut(values, { origin, width, height }, channels);
    const [left, top] = [origin[0] - this.#left, origin[1] - this.#top];
    // From the tiles that have something to their empty neighbours, as most of a part is one or the other.
    for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
      const at = y * SIDE + x;
      if (values[at * channels] === 0 || (from && from[at] === 0)) continue;
      for (let ny = Math.max(0, y - 1, top); ny <= Math.min(SIDE - 1, y + 1, top + height - 1); ny += 1) {
        for (let nx = Math.max(0, x - 1, left); nx <= Math.min(SIDE - 1, x + 1, left + width - 1); nx += 1) {
          if (values[(ny * SIDE + nx) * channels] !== 0) continue;
          const to = ((ny - top) * width + nx - left) * channels;
          for (let c = 0; c < channels; c += 1) if (values[at * channels + c]! > out[to + c]!) out[to + c] = values[at * channels + c]!;
        }
      }
    }
    return out;
  }
}
