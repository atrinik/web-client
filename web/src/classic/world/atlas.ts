import type { Neighbour } from './area.ts';
import { CEILING, OPEN_COVER, SKY_EXIT } from './cover.ts';
import type { Cell } from './piece.ts';

/** The numbers of the links up and down, from 0. */
const [UP, DOWN] = [8, 9];
const CROSSES = 2;
/** Of an occluder: something that nobody sees through. */
const BLOCKS = 1;
/** Stops the light of the sky as good as wholly. */
const COVERED = 200;

interface Sheet extends Neighbour { readonly piece: NonNullable<Neighbour['piece']>; readonly right: number; readonly bottom: number }
const isInside = (sheet: Sheet, x: number, y: number): boolean => x >= sheet.x && y >= sheet.y && x < sheet.right && y < sheet.bottom;

/** The pieces of the area laid side by side and on top of each other, to look up any tile of them. */
export class Atlas {
  readonly #sheets = new Map<number, Sheet[]>();
  /** The map found last on each level; neighbouring tiles are mostly on the same. */
  readonly #last = new Map<number, Sheet>();
  readonly #open = new Map<Sheet, Uint8Array>();
  readonly sheets: readonly Sheet[];

  constructor(maps: readonly Neighbour[]) {
    this.sheets = maps.flatMap((map) => (map.piece ? [{ ...map, piece: map.piece, right: map.x + map.piece.width, bottom: map.y + map.piece.height }] : []));
    for (const sheet of this.sheets) this.#sheets.set(sheet.level, [...(this.#sheets.get(sheet.level) ?? []), sheet]);
  }

  get levels(): Iterable<number> { return this.#sheets.keys(); }

  #sheet(level: number, x: number, y: number): Sheet | undefined {
    const last = this.#last.get(level);
    if (last && isInside(last, x, y)) return last;
    for (const sheet of this.#sheets.get(level) ?? []) if (isInside(sheet, x, y)) {
      this.#last.set(level, sheet);
      return sheet;
    }
    return undefined;
  }

  at(level: number, x: number, y: number): Cell | undefined {
    const sheet = this.#sheet(level, x, y);
    return sheet && sheet.piece.cells[sheet.piece.tiles[(y - sheet.y) * sheet.piece.width + x - sheet.x]!];
  }

  /** What stops the light of the sky right above a tile, 0 to 255; undefined where nothing is known. */
  stops(level: number, x: number, y: number): number | undefined {
    const sheet = this.#sheet(level, x, y);
    if (!sheet) return undefined;
    const { structure } = this.at(level, x, y)!;
    if (structure & SKY_EXIT) return 0;
    if (!(structure & OPEN_COVER)) return 255;
    const above = this.#sheet(level + 1, x, y);
    if (!above) return sheet.sky === 1 ? 0 : 255;
    if (sheet.seams[UP] !== CROSSES || above.seams[DOWN] !== CROSSES || sheet.slot !== above.slot) return 255;
    return CEILING[this.at(level + 1, x, y)!.structure & 3]!;
  }

  /** Whether the open sky is over a tile, however many levels up. */
  open(level: number, x: number, y: number): boolean {
    const sheet = this.#sheet(level, x, y);
    if (!sheet) return false;
    let known = this.#open.get(sheet);
    if (!known) this.#open.set(sheet, (known = new Uint8Array(sheet.piece.tiles.length)));
    const at = (y - sheet.y) * sheet.piece.width + x - sheet.x;
    if (known[at] === 0) {
      const open = this.stops(level, x, y)! < COVERED && (!this.#sheet(level + 1, x, y) || this.open(level + 1, x, y));
      known[at] = open ? 2 : 1;
    }
    return known[at] === 2;
  }

  /** Whether one sees a tile from outdoors: it is under the open sky, or a wall beside such a tile. */
  exposed(level: number, x: number, y: number): boolean {
    if (this.open(level, x, y)) return true;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) if (this.open(level, x + dx, y + dy)) return true;
    return false;
  }

  /** Whether nothing is between a tile and a higher level. */
  clear(level: number, x: number, y: number, upTo: number): boolean {
    for (let above = level + 1; above <= upTo; above += 1) if ((this.at(above, x, y)?.things.size ?? 0) > 0) return false;
    return true;
  }

  /**
   * Whether one sees a tile from a higher level: nothing is between, or it lies at the far edge of an opening,
   * under a wall. One looks from the south-east, so without that edge the room below would end in nothing.
   */
  through(level: number, x: number, y: number, upTo: number): boolean {
    if (this.clear(level, x, y, upTo)) return true;
    for (let above = level + 1; above <= upTo; above += 1) {
      const cell = this.at(above, x, y);
      if (cell && cell.things.size > 0 && !(cell.occluder.bits & BLOCKS)) return false;
    }
    return [[1, 0], [0, 1], [1, 1]].some(([dx, dy]) => this.clear(level, x + dx!, y + dy!, upTo));
  }
}
