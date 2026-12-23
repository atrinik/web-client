import type { Pixels } from './art.ts';

type Three = readonly [number, number, number];

/** How a kind of masonry looks. Colours are 0 to 255, lengths art pixels. */
export interface Masonry {
  readonly stone: Three;
  readonly joint: Three;
  /** Heights of the rows of stones, from the top; they fill a storey. */
  readonly rows: readonly number[];
  /** Lengths of the stones to choose from. */
  readonly lengths: readonly number[];
  /** How far single stones differ in brightness. */
  readonly vary?: number;
  /** How strong stains and veins are, and how rough the surface is. */
  readonly veins?: number;
  readonly grain?: number;
  /** A share of the stones has another colour. */
  readonly some?: { readonly stone: Three; readonly share: number };
  /** Grows in patches. */
  readonly moss?: Three;
  /** A square cut into each stone, this far inside its edge. */
  readonly carved?: number;
}

/** Tiles a texture covers along a wall before it repeats, and art pixels up the wall. */
export const REPEAT = { tiles: 8, rise: 100 } as const;
/** Art pixels of a wall along one tile. */
export const ALONG = 24;
const STOREY = REPEAT.rise / 2;

/** Numbers from 0 to 1 that are the same in every browser. */
export function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** Clouds from 0 to 1 that run on over the edges. */
export function clouds(width: number, height: number, columns: number, rows: number, octaves: number, next: () => number): Float32Array {
  const out = new Float32Array(width * height);
  let [total, weight] = [0, 1];
  for (let octave = 0; octave < octaves; octave += 1) {
    const [wide, high] = [columns << octave, rows << octave];
    const grid = Float32Array.from({ length: wide * high }, next);
    const ease = (t: number) => t * t * (3 - 2 * t);
    const lefts = Uint16Array.from({ length: width }, (_, x) => Math.floor((x / width) * wide));
    const eased = Float64Array.from({ length: width }, (_, x) => ease((x / width) * wide - lefts[x]!));
    for (let y = 0; y < height; y += 1) {
      const gy = (y / height) * high;
      const top = Math.floor(gy);
      const down = ease(gy - top);
      const [above, below] = [top * wide, ((top + 1) % high) * wide];
      for (let x = 0; x < width; x += 1) {
        const [left, across] = [lefts[x]!, eased[x]!];
        const right = left + 1 === wide ? 0 : left + 1;
        const upper = grid[above + left]! * (1 - across) + grid[above + right]! * across;
        const lower = grid[below + left]! * (1 - across) + grid[below + right]! * across;
        out[y * width + x]! += (upper * (1 - down) + lower * down) * weight;
      }
    }
    total += weight;
    weight /= 2;
  }
  return out.map((value) => value / total);
}

/** Where the stones of a row end; no two of them are much shorter than asked for. */
function cut(width: number, lengths: readonly number[], next: () => number): number[] {
  const ends: number[] = [];
  const least = Math.min(...lengths);
  for (let at = 0; at < width; ) {
    const length = lengths[Math.floor(next() * lengths.length)]!;
    at = width - at - length < least ? width : at + length;
    ends.push(at);
  }
  return ends;
}

/** Draws a wall of stones, two storeys high, that repeats without a seam. */
export function masonry({ stone, joint, rows, lengths, vary = 0.07, veins = 0.3, grain = 0.03, some, moss, carved }: Masonry, seed: number): Pixels {
  const [width, height] = [REPEAT.tiles * ALONG, REPEAT.rise];
  if (rows.reduce((sum, row) => sum + row, 0) !== STOREY) throw new Error('the rows must fill a storey');
  const next = random(seed);
  const stains = clouds(width, height, 12, 6, 4, next);
  const patches = clouds(width, height, 6, 4, 3, next);
  const rgba = new Uint8ClampedArray(width * height * 4);
  let top = 0;
  for (const row of [...rows, ...rows]) {
    const shift = Math.floor(next() * width);
    let left = 0;
    for (const end of cut(width, lengths, next)) {
      const long = end - left;
      const bright = 1 + (next() + next() - 1) * vary * 2;
      const [warm, tilt] = [(next() - 0.5) * 0.04, (next() - 0.5) * 0.08];
      const color = some && next() < some.share ? some.stone : stone;
      for (let y = 0; y < row; y += 1) for (let x = 0; x < long; x += 1) {
        const at = (top + y) * width + ((left + x + shift) % width);
        const stain = stains[at]! - 0.5;
        const [fromRight, fromBottom] = [long - 1 - x, row - 1 - y];
        let light = bright + stain * veins * 2 + tilt * (x / long - 0.5) + (next() - 0.5) * 2 * grain;
        if (Math.abs(stain - 0.02) < 0.012) light -= veins * 0.4;
        // Light from above: the upper and left edges catch it.
        if (y === 0) light += 0.1;
        else if (x === 0) light += 0.06;
        else if (fromBottom === 1) light -= 0.09;
        else if (fromRight === 1) light -= 0.05;
        if (carved !== undefined) {
          const inside = Math.min(x, y, fromRight - 1, fromBottom - 1) - carved;
          if (inside === 0) light -= x - carved === 0 || y - carved === 0 ? 0.2 : -0.12;
        }
        const between = fromBottom === 0 || fromRight === 0;
        const base = between ? joint : color;
        if (between) light = 1 + stain * 0.4;
        const grown = moss ? Math.max(0, Math.min(0.75, (patches[at]! + stain * 0.7 - (between ? 0.5 : 0.6)) * 5)) : 0;
        for (let c = 0; c < 3; c += 1) {
          const plain = base[c]! * (light + warm * (1 - c));
          rgba[at * 4 + c] = plain + ((moss?.[c] ?? 0) * light - plain) * grown;
        }
        rgba[at * 4 + 3] = 255;
      }
      left = end;
    }
    top += row;
  }
  return { width, height, rgba };
}

/** The same art in stronger light, for sides that the renderer shades. */
export function brighter({ width, height, rgba }: Pixels, by: number): Pixels {
  const out = new Uint8ClampedArray(rgba);
  for (let at = 0; at < out.length; at += 1) if (at % 4 !== 3) out[at] = rgba[at]! * by;
  return { width, height, rgba: out };
}

/** A square texture drawn point by point; alpha is 0 to 1. */
function square(side: number, seed: number, paint: (x: number, y: number, next: () => number) => readonly [number, number, number, number]): Pixels {
  const next = random(seed);
  const rgba = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) {
    const [red, green, blue, alpha] = paint(x, y, next);
    rgba.set([red, green, blue, alpha * 255], (y * side + x) * 4);
  }
  return { width: side, height: side, rgba };
}

/** What windows are made of; all of these repeat every tile. */
export const FITTINGS = {
  oak: () => square(ALONG, 6, (x, y, next) => {
    const light = 1 + 0.2 * Math.sin(x * 1.9 + Math.sin(y * 0.5) * 0.7) + (next() - 0.5) * 0.2;
    return [82 * light, 58 * light, 33 * light, 1];
  }),
  glass: () => square(ALONG, 7, (x, y, next) => {
    const light = 1 + ([0, 1, 2, 5].includes((x + y) % 17) ? 0.35 : 0) + (next() - 0.5) * 0.06;
    return [62 * light, 126 * light, 132 * light, 1];
  }),
  /** Upright bars with two rails; open between them. */
  iron: () => square(ALONG, 8, (x, y) => {
    const [bar, rail] = [x % 4, y % 12];
    const light = bar === 0 || rail === 0 ? 1.3 : 0.8;
    return [52 * light, 52 * light, 56 * light, bar < 2 || rail < 2 ? 1 : 0];
  }),
  /** The light of the room behind. */
  glow: () => square(4, 9, () => [255, 206, 128, 1]),
} as const satisfies Record<string, () => Pixels>;
export type Fitting = keyof typeof FITTINGS;
