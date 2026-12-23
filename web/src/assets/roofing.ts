import type { Pixels } from './art.ts';
import { clouds, random } from './masonry.ts';

type Three = readonly [number, number, number];

/** What covers a roof, and its colour, 0 to 255. */
export interface Roofing {
  readonly kind: 'tiles' | 'thatch' | 'boards' | 'slabs';
  readonly color: Three;
}

/** Art pixels of one tile's length, along the eaves and down the slope. */
export const ACROSS = 24;
export const DOWN = 36;
/** Lengths after which the art repeats. */
export const PERIOD = 6;
/** Lengths by which it runs on past its repeat, so that no piece of roof has to be cut there. */
export const MARGIN = 2;

const [WIDTH, HEIGHT] = [PERIOD * ACROSS, PERIOD * DOWN];

type Light = (x: number, y: number) => number;

/** Rows of rounded tiles, each row half a tile further than the last. */
function tiles(next: () => number): Light {
  const [wide, high] = [6, 6];
  const [columns, rows] = [WIDTH / wide, HEIGHT / high];
  const tones = Float32Array.from({ length: columns * rows }, () => 1 + (next() + next() - 1) * 0.24 + (next() < 0.06 ? (next() < 0.5 ? -0.2 : 0.16) : 0));
  const wear = clouds(WIDTH, HEIGHT, 6, 6, 3, next);
  return (x, y) => {
    const [row, down] = [Math.floor(y / high), y % high];
    const along = (x + (row % 2) * (wide / 2)) % WIDTH;
    const [column, across] = [Math.floor(along / wide), along % wide];
    const edge = across === 0 || across === wide - 1;
    if (down === high - 1 && edge) return 0.36;
    const round = across === 0 ? 0.86 : across === wide - 1 ? 0.78 : across === 2 ? 1.08 : 1;
    return tones[row * columns + column]! * (0.8 + 0.4 * wear[y * WIDTH + x]!) * [1.2, 1.1, 1.02, 0.94, 0.84, 0.64][down]! * round;
  };
}

/** Straw in layers with ragged ends. */
function thatch(next: () => number): Light {
  const layer = 18;
  const straws = Float32Array.from({ length: WIDTH }, () => next());
  const ends = Array.from({ length: HEIGHT / layer }, () => Float32Array.from({ length: WIDTH }, () => Math.floor(next() * 5)));
  const drift = clouds(WIDTH, HEIGHT, 24, 6, 3, next);
  const patches = clouds(WIDTH, HEIGHT, 5, 5, 3, next);
  return (x, y) => {
    // Every layer lies over the next one down, and its straws end where they like.
    let row = Math.floor(y / layer);
    let down = y - row * layer;
    if (down < ends[row]![x]!) {
      row = (row + ends.length - 1) % ends.length;
      down += layer;
    }
    const over = down - (layer + ends[(row + 1) % ends.length]![x]!);
    const straw = straws[(x + row * 53 + Math.floor(drift[y * WIDTH + x]! * 5)) % WIDTH]!;
    return (0.7 + 0.5 * straw) * (0.78 + 0.44 * patches[y * WIDTH + x]!) * (over >= -2 ? 0.72 : down < 3 + ends[row]![x]! ? 1.18 : 1);
  };
}

/** Boards that run down the slope, held by a beam across each length. */
function boards(next: () => number): Light {
  const wide = 6;
  const tones = Float32Array.from({ length: (WIDTH / wide) * PERIOD }, () => 0.86 + next() * 0.28);
  const lines = Float32Array.from({ length: WIDTH }, () => 0.9 + next() * 0.2);
  const grain = clouds(WIDTH, HEIGHT, 24, 6, 3, next);
  return (x, y) => {
    const [row, down] = [Math.floor(y / DOWN), y % DOWN];
    const rough = 0.8 + 0.4 * grain[y * WIDTH + x]!;
    if (down < 5) return rough * [1.35, 1.2, 1.1, 0.95, 0.7][down]!;
    if (down === 5) return 0.5;
    const across = x % wide;
    if (across === wide - 1) return 0.52;
    return tones[row * (WIDTH / wide) + Math.floor(x / wide)]! * lines[x]! * rough * (across === 0 ? 1.1 : 1);
  };
}

/** Square slabs of stone, two to a length. */
function slabs(next: () => number): Light {
  const [wide, high] = [ACROSS / 2, DOWN / 2];
  const tones = Float32Array.from({ length: (WIDTH / wide) * (HEIGHT / high) }, () => 0.94 + next() * 0.12);
  const stains = clouds(WIDTH, HEIGHT, 12, 12, 4, next);
  return (x, y) => {
    const [across, down] = [x % wide, y % high];
    if (across === wide - 1 || down === high - 1) return 0.78;
    return tones[Math.floor(y / high) * (WIDTH / wide) + Math.floor(x / wide)]! * (0.85 + 0.3 * stains[y * WIDTH + x]!) * (across === 0 || down === 0 ? 1.07 : 1);
  };
}

/** Draws what covers a roof. It repeats without a seam, and runs on for a while after. */
export function roofing({ kind, color }: Roofing, seed: number): Pixels {
  const next = random(seed);
  const light = { tiles, thatch, boards, slabs }[kind](next);
  const drawn = Float32Array.from({ length: WIDTH * HEIGHT }, (_, at) => light(at % WIDTH, Math.floor(at / WIDTH)) + (next() - 0.5) * 0.06);
  const [width, height] = [WIDTH + MARGIN * ACROSS, HEIGHT + MARGIN * DOWN];
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const bright = drawn[(y % HEIGHT) * WIDTH + (x % WIDTH)]!;
    rgba.set([color[0] * bright, color[1] * bright, color[2] * bright, 255], (y * width + x) * 4);
  }
  return { width, height, rgba };
}

/** A strip along one length: the edge of a roof, or with `rounded` the caps along its hips. */
export function strip(color: Three, seed: number, rounded: boolean): Pixels {
  const next = random(seed);
  const [width, height] = [ACROSS, 8];
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const cap = x % 6;
    const bright = (rounded ? [0.66, 0.9, 1.08, 1.2, 1.14, 1, 0.82, 0.62][y]! * (cap === 5 ? 0.6 : cap === 0 ? 1.12 : 1) : 1.1 - y * 0.05) + (next() - 0.5) * 0.12;
    rgba.set([color[0] * bright, color[1] * bright, color[2] * bright, 255], (y * width + x) * 4);
  }
  return { width, height, rgba };
}
