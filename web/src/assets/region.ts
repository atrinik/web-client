import { isSeen, type Seen } from '../classic/play/exploration.ts';
import { plain } from '../play/markup.ts';

/** Where something is on the picture of a region, in its pixels. North is up. */
export interface Spot { readonly x: number; readonly y: number }
export interface Label extends Spot { readonly text: string }
/** A building or another place, which tells its name when pointed at. */
export interface Place extends Label { readonly width: number; readonly height: number }

/** What the server's `.def` file tells of a region's picture. */
export interface Region {
  /** Pixels per tile, each way. */
  readonly pixel: number;
  /** The corner of every map, upper floors included. */
  readonly maps: ReadonlyMap<string, Spot>;
  /** The maps that the picture shows; upper floors lie on the same pixels, but are not in it. */
  readonly ground: ReadonlySet<string>;
  readonly labels: readonly Label[];
  readonly places: readonly Place[];
}

/** The level at the end of a map's name, as in `world_4_84_-1`. */
const levelOf = (path: string): string => /_-?\d+_-?\d+_(-?\d+)$/.exec(path)?.[1] ?? '';
/** Positions and sizes are hexadecimal; sizes may be negative, as 32 bits. */
const number = (word: string | undefined): number => {
  if (word === undefined || !/^-?[0-9a-f]{1,8}$/i.test(word)) throw new Error('invalid region map');
  return parseInt(word, 16) | 0;
};
const words = (text: string[]): string => plain(text.join(' ').replaceAll('\\n', '\n')).replace(/ {2,}/g, ' ').trim();

export function parseRegion(text: string): Region {
  let pixel = 0;
  const maps = new Map<string, Spot>();
  const labels = new Map<string, Label>();
  const places: Place[] = [];
  for (const line of text.split('\n')) {
    const [kind, ...rest] = line.split(' ');
    if (kind === 'pixel_size') pixel = Number(rest[0]);
    else if (kind === 'map') {
      const [x, y, path] = rest;
      if (!path) throw new Error('invalid region map');
      maps.set(path, { x: number(x), y: number(y) });
    } else if (kind === 'label') labels.set(line, { x: number(rest[0]), y: number(rest[1]), text: words(rest.slice(3)) });
    else if (kind === 'tooltip') {
      const [x, y, width, height] = rest.slice(0, 4).map(number) as [number, number, number, number];
      if (width > 0 && height > 0) places.push({ x, y, width, height, text: words(rest.slice(5)) });
    }
  }
  if (!Number.isInteger(pixel) || pixel < 1 || pixel > 64) throw new Error('invalid region map');
  const [first = ''] = maps.keys();
  return { pixel, maps, ground: new Set([...maps.keys()].filter((path) => levelOf(path) === levelOf(first))), labels: [...labels.values()], places };
}

/** A label belongs to what is this near, in tiles; some stand beside their island. */
const NEAR = 12;

/** The part of a picture that the player may see, a cell per tile. */
export class Uncovered {
  readonly columns: number;
  readonly rows: number;
  /** 255 where it is uncovered. */
  readonly cells: Uint8Array;
  /** What is uncovered lies within these pixels; undefined without any. */
  readonly box: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number } | undefined;
  readonly labels: readonly Label[];
  readonly places: readonly Place[];

  /** `seen` tells what was seen of a map; without it, all is uncovered. */
  constructor(region: Region, width: number, height: number, seen?: (path: string) => Seen | undefined) {
    const { pixel } = region;
    this.columns = Math.ceil(width / pixel);
    this.rows = Math.ceil(height / pixel);
    this.cells = new Uint8Array(this.columns * this.rows);
    let [left, top, right, bottom] = [Infinity, Infinity, -1, -1];
    if (!seen) {
      this.cells.fill(255);
      [left, top, right, bottom] = [0, 0, this.columns - 1, this.rows - 1];
    } else for (const path of region.ground) {
      const map = seen(path);
      if (!map) continue;
      const corner = region.maps.get(path)!;
      const [across, down] = [Math.round(corner.x / pixel), Math.round(corner.y / pixel)];
      for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
        const [column, row] = [across + x, down + y];
        if (column < 0 || row < 0 || column >= this.columns || row >= this.rows || !isSeen(map, x, y)) continue;
        this.cells[row * this.columns + column] = 255;
        left = Math.min(left, column);
        top = Math.min(top, row);
        right = Math.max(right, column);
        bottom = Math.max(bottom, row);
      }
    }
    this.box = right < 0 ? undefined : { left: left * pixel, top: top * pixel, right: (right + 1) * pixel, bottom: (bottom + 1) * pixel };
    const margin = NEAR * pixel;
    this.labels = region.labels.filter(({ x, y }) => !seen || this.#any(pixel, x - margin, y - margin, 2 * margin, 2 * margin));
    this.places = region.places.filter(({ x, y, width: wide, height: high }) => this.#any(pixel, x, y, wide, high));
  }

  /** Whether anything within a rectangle of pixels is uncovered. */
  #any(pixel: number, x: number, y: number, width: number, height: number): boolean {
    const last = (end: number, count: number) => Math.min(count - 1, Math.ceil(end / pixel) - 1);
    for (let row = Math.max(0, Math.floor(y / pixel)); row <= last(y + height, this.rows); row += 1) {
      for (let column = Math.max(0, Math.floor(x / pixel)); column <= last(x + width, this.columns); column += 1) {
        if (this.cells[row * this.columns + column]) return true;
      }
    }
    return false;
  }
}
