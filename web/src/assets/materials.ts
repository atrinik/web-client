import type { FaceInput } from '@seraphinastudios/tilewright-render';
import type { Pixels } from './art.ts';

export type Three = readonly [number, number, number];
/** What something is made of: a material, and what its colour is multiplied with. */
export interface Stuff { readonly material: string; readonly dye?: Three }
/** The files of a material: in full size, and in half of it for the smallest zoom. */
export type Pictures = Readonly<Record<string, readonly [full: string, half: string]>>;

/** The width and height that pictures may have in full: those that repeat along a wall, and those that lie on a roof or a wall. */
const SIZES = [[384, 200], [192, 224]] as const;
/** The brightest a picture gets. Lamps add to it. */
const WHITEST = 250;

/** The picture of a material, and which of its two sizes that is. */
export interface Found { readonly pixels: Pixels; readonly size: 0 | 1 }

/** Loads the pictures of materials when they are first needed. */
export class Materials {
  readonly #files: Pictures;
  readonly #load: (file: string) => Promise<Pixels>;
  readonly #ready: () => void;
  readonly #found = new Map<string, Pixels | 'loading' | 'missing'>();
  #size: 0 | 1 = 0;
  /** The materials that something on the map is made of, or was since the last `forget`. */
  readonly #needed = new Set<string>();
  /** Changes when something that is shown would now look finer or coarser. */
  version = 0;
  /** How many materials turned out to have no picture. */
  lost = 0;

  /** `ready` is called when a picture asked for before has arrived. */
  constructor(files: Pictures, load: (file: string) => Promise<Pixels>, ready: () => void) {
    this.#files = files;
    this.#load = load;
    this.#ready = ready;
  }

  /** How many are on their way that something on the map is made of. Nobody waits for the others. */
  get pending(): number { return [...this.#needed].reduce((sum, name) => sum + [0, 1].filter((size) => this.#found.get(`${name} ${size}`) === 'loading').length, 0); }

  /** Whether the full size is wanted; the other one is shown until it is there. */
  get fine(): boolean { return this.#size === 0; }
  set fine(fine: boolean) {
    const size = fine ? 0 : 1;
    if (size === this.#size) return;
    this.#size = size;
    this.version += 1;
  }

  /** Whether there is such a material, as far as is known. */
  has(name: string): boolean {
    return Object.hasOwn(this.#files, name) && [0, 1].some((size) => this.#found.get(`${name} ${size}`) !== 'missing');
  }

  /** The picture of a material; undefined while it is on its way or if there is none. */
  get(name: string): Found | undefined {
    this.#needed.add(name);
    return this.#get(name);
  }

  #get(name: string): Found | undefined {
    if (!this.has(name)) return undefined;
    const other = this.#size === 0 ? 1 : 0;
    const wanted = this.#ask(name, this.#size);
    if (typeof wanted === 'object') return { pixels: wanted, size: this.#size };
    const instead = wanted === 'missing' ? this.#ask(name, other) : this.#found.get(`${name} ${other}`);
    return typeof instead === 'object' ? { pixels: instead, size: other } : undefined;
  }

  /** Another place comes, which says anew what it needs. */
  forget(): void { this.#needed.clear(); }

  /** Asks for all that nobody needed yet, so that nothing changes its look later. */
  rest(): void {
    for (const name of Object.keys(this.#files)) this.#get(name);
  }

  #ask(name: string, size: 0 | 1): Pixels | 'loading' | 'missing' {
    const key = `${name} ${size}`;
    const known = this.#found.get(key);
    if (known !== undefined) return known;
    this.#found.set(key, 'loading');
    this.#load(this.#files[name]![size]).then((pixels) => {
      if (!SIZES.some(([width, height]) => pixels.width * (size + 1) === width && pixels.height * (size + 1) === height)) throw new Error('it has another size');
      this.#found.set(key, pixels);
      if (typeof this.#found.get(`${name} ${1 - size}`) === 'object') this.version += 1;
    }).catch((error: unknown) => {
      this.#found.set(key, 'missing');
      if (!this.has(name)) this.lost += 1;
      console.warn(`no picture of ${name}:`, error);
    }).finally(() => this.#ready());
    return 'loading';
  }
}

/** The brightest value of a picture, but for a few single points. */
const highs = new WeakMap<Pixels, number>();
function highest(pixels: Pixels): number {
  let found = highs.get(pixels);
  if (found === undefined) {
    const counts = new Uint32Array(256);
    for (let at = 0; at < pixels.rgba.length; at += 1) if (at % 4 !== 3) counts[pixels.rgba[at]!]! += 1;
    let left = pixels.width * pixels.height * 3 * 0.005;
    for (found = 255; found > 1 && (left -= counts[found]!) > 0;) found -= 1;
    highs.set(pixels, found);
  }
  return found;
}

/** A picture in a dye and `by` times as bright, as far as that does not make it white. */
export function dyed(pixels: Pixels, dye: Three = [1, 1, 1], by = 1): Pixels {
  const { width, height, rgba } = pixels;
  const light = Math.min(by, WHITEST / (highest(pixels) * Math.max(...dye)));
  const out = new Uint8ClampedArray(rgba.length);
  for (let at = 0; at < out.length; at += 1) out[at] = at % 4 === 3 ? 255 : rgba[at]! * dye[at % 4]! * light;
  return { width, height, rgba: out };
}

/** A picture with as much of itself around it, for faces that reach past its edge. */
export function framed({ width, height, rgba }: Pixels, [left, top, right, bottom]: readonly [number, number, number, number]): Pixels {
  const [w, h] = [width + left + right, height + top + bottom];
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const from = (((y - top + height) % height) * width + ((x - left + width) % width)) * 4;
    out.set(rgba.subarray(from, from + 4), (y * w + x) * 4);
  }
  return { width: w, height: h, rgba: out };
}

/** The left half of a picture, and its rows as columns if it is `turned`. */
export function halved({ width, height, rgba }: Pixels, turned: boolean): Pixels {
  const wide = width / 2;
  const [w, h] = turned ? [height, wide] : [wide, height];
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const from = (turned ? x * width + y : y * width + x) * 4;
    out.set(rgba.subarray(from, from + 4), (y * w + x) * 4);
  }
  return { width: w, height: h, rgba: out };
}

/** Pictures in one, each below the last, and where they are in it. */
export function stacked(pictures: readonly Pixels[]): { readonly pixels: Pixels; readonly frames: readonly NonNullable<FaceInput['frame']>[] } {
  const [width, height] = [Math.max(...pictures.map((each) => each.width)), pictures.reduce((sum, each) => sum + each.height, 0)];
  const rgba = new Uint8ClampedArray(width * height * 4);
  let y = 0;
  const frames = pictures.map((each) => {
    const frame = { x: 0, y, width: each.width, height: each.height };
    for (let row = 0; row < each.height; row += 1) rgba.set(each.rgba.subarray(row * each.width * 4, (row + 1) * each.width * 4), (y + row) * width * 4);
    y += each.height;
    return frame;
  });
  return { pixels: { width, height, rgba }, frames };
}

/** Black that ends in nothing towards the bottom. */
export function shadeDown(strongest: number): Pixels {
  const [width, height] = [4, 16];
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let at = 0; at < width * height; at += 1) rgba[at * 4 + 3] = 255 * strongest * (1 - (Math.floor(at / width) + 0.5) / height) ** 1.4;
  return { width, height, rgba };
}

/** The mean colour of a picture, in a dye. */
export function meanOf({ rgba }: Pixels, dye: Three = [1, 1, 1]): Three {
  const sum = [0, 0, 0];
  for (let at = 0; at < rgba.length; at += 4) for (let c = 0; c < 3; c += 1) sum[c]! += rgba[at + c]!;
  return sum.map((each, c) => (each / (rgba.length / 4)) * dye[c]!) as unknown as Three;
}
