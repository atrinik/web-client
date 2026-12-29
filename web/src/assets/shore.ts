import type { Pixels } from './art.ts';
import { chance } from './edges.ts';

// Paints the tiles of water at a shore, and where its depth or its kind changes. It runs in a worker and knows nothing of the page.

export type Kind = 'calm' | 'lively' | 'dark';
export const WATERS: readonly Kind[] = ['calm', 'lively', 'dark'];
/** What is on a tile, as far as the water beside it goes by that. */
export type Beside =
  | { readonly is: 'water'; readonly depth: number }
  /** Ground that goes down into the water, with the name of its picture and its tint. */
  | { readonly is: 'ground'; readonly soil: string; readonly tint?: readonly [number, number, number] }
  /** What stands in the water with a straight side. A deck has more shade below it. */
  | { readonly is: 'wall' | 'deck' };
/** A tile to paint. Its place counts modulo 16, as all pictures come again after that. */
export interface Shore {
  readonly x: number;
  readonly y: number;
  readonly kind: Kind;
  readonly depth: number;
  /** The eight tiles around it, as `AROUND` has them. */
  readonly around: readonly Beside[];
  /** Another kind of water that comes in, and how much of it there is at the rear, right, left and front corner. */
  readonly other?: { readonly kind: Kind; readonly corners: readonly [number, number, number, number] };
}
/** The pictures of one size that a tile needs, by the name of their ground. */
export type Paints = ReadonlyMap<string, Pixels>;

export const AROUND = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;
export const waterName = (kind: Kind, depth: number): string => `water-${kind}-${depth}`;
/** The names of the pictures for a tile. */
export function paintsOf({ kind, depth, around, other }: Shore): Set<string> {
  const names = new Set([waterName(kind, depth)]);
  if (other) names.add(waterName(other.kind, depth));
  for (const each of around) {
    if (each.is === 'ground') names.add(each.soil);
    else if (each.is === 'water') for (let deeper = depth + 1; deeper <= each.depth; deeper += 1) for (const its of other ? [kind, other.kind] : [kind]) names.add(waterName(its, deeper));
  }
  return names;
}

/** How the shore of each kind looks: foam along it and a second line of that, how much of the ground shows through, its colour, and how dark and uneven all is. */
const LOOKS = {
  calm: { rim: 0.42, wide: 0.035, second: 0, shallow: 0.62, tint: [168, 160, 122], bank: 1, wet: 0.3, edge: 0.13, ragged: 0.1, shade: 0.5 },
  lively: { rim: 0.85, wide: 0.055, second: 0.5, shallow: 0.5, tint: [128, 190, 180], bank: 1, wet: 0.36, edge: 0.13, ragged: 0.12, shade: 0.5 },
  dark: { rim: 0, wide: 0, second: 0, shallow: 0.35, tint: [96, 104, 84], bank: 0.8, wet: 0.24, edge: 0.13, ragged: 0.1, shade: 0.55 },
} as const;
type Look = { readonly [name in Exclude<keyof typeof LOOKS['calm'], 'tint'>]: number } & { readonly tint: readonly number[] };
/** Between two looks, so that a shore goes on where one water becomes another. */
function mix(a: Look, b: Look, part: number): Look {
  if (part <= 0) return a;
  if (part >= 1) return b;
  const at = (one: number, two: number) => one + (two - one) * part;
  return { rim: at(a.rim, b.rim), wide: at(a.wide, b.wide), second: at(a.second, b.second), shallow: at(a.shallow, b.shallow), bank: at(a.bank, b.bank), wet: at(a.wet, b.wet), edge: at(a.edge, b.edge), ragged: at(a.ragged, b.ragged), shade: at(a.shade, b.shade), tint: a.tint.map((c, i) => at(c, b.tint[i]!)) };
}

/** A tile in pictures of the full size, and that of what repeats. */
const [WIDE, HIGH] = [96, 48] as const;
const [ACROSS, DOWN] = [768, 384] as const;
/** The bank shows so high above the water, in pixels of the full size. */
const BANK = 5;

const wrap = (value: number, end: number) => ((value % end) + end) % end;
const soft = (part: number) => (part <= 0 ? 0 : part >= 1 ? 1 : part * part * (3 - 2 * part));

/** Uneven values from -1 to 1 for each pixel of a picture that repeats. */
function pattern(seed: number): Float32Array {
  const out = new Float32Array(ACROSS * DOWN);
  let sum = 0;
  for (const [w, h, much] of [[48, 24, 1], [16, 8, 0.6], [6, 3, 0.3]] as const) {
    sum += much;
    const at = (i: number, j: number) => chance(i % (ACROSS / w), j % (DOWN / h), seed * 100 + w);
    for (let y = 0; y < DOWN; y += 1) for (let x = 0; x < ACROSS; x += 1) {
      const [i, j] = [Math.floor(x / w), Math.floor(y / h)];
      const [a, b] = [soft(x / w - i), soft(y / h - j)];
      out[y * ACROSS + x]! += much * ((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b);
    }
  }
  return out.map((value) => Math.max(-1, Math.min(1, ((value / sum) * 2 - 1) * 1.35)));
}
let patterns: readonly [Float32Array, Float32Array] | undefined;
const patternAt = (x: number, y: number) => wrap(y, DOWN) * ACROSS + wrap(x, ACROSS);

type Tiles = readonly (readonly [number, number])[];
const gap = (i: number, j: number, u: number, v: number) => Math.hypot(Math.max(i - u, 0, u - i - 1), Math.max(j - v, 0, v - j - 1));
/** How far the nearest of some tiles is, with round corners between them. */
function near(all: Tiles, u: number, v: number, round: number): number {
  let least = 9;
  for (const [i, j] of all) {
    const far = gap(i, j, u, v);
    const both = Math.max(round - Math.abs(least - far), 0) / round;
    least = Math.min(least, far) - both * both * round * 0.25;
  }
  return least;
}

/** A colour with its share, to put others over it. */
type Paint = [number, number, number, number];
function over(out: Paint, r: number, g: number, b: number, alpha: number): void {
  if (alpha <= 0) return;
  const under = out[3] * (1 - alpha);
  const all = alpha + under;
  out[0] = (r * alpha + out[0] * under) / all;
  out[1] = (g * alpha + out[1] * under) / all;
  out[2] = (b * alpha + out[2] * under) / all;
  out[3] = all;
}

/** Paints the water of a tile, and the ground that reaches into it, if any does. `detail` is how many pixels there are for one of the world. */
export function shore(tile: Shore, detail: 1 | 2, paints: Paints): { readonly water: Pixels; readonly land?: Pixels } {
  const [first, second] = patterns ??= [pattern(1), pattern(2)];
  const { kind, depth, around, other } = tile;
  const pick = (is: (each: Beside) => boolean): Tiles => AROUND.filter((_, at) => is(around[at]!));
  const ground = pick(({ is }) => is === 'ground');
  const soils = around.flatMap((each, at) => (each.is === 'ground' ? [{ at: AROUND[at]!, ...each }] : []));
  const hard = pick(({ is }) => is === 'wall' || is === 'deck');
  const deeper = [2, 3].map((than) => ({ than, tiles: depth < than ? pick((each) => each.is === 'water' && each.depth >= than) : [] })).filter(({ tiles }) => tiles.length > 0);
  const isSandy = soils.length > 0 && soils.every(({ soil }) => soil.startsWith('sand'));
  const dull = isSandy ? [1, 1, 1] as const : [0.62, 0.78, 0.8] as const;
  const below = around.some(({ is }) => is === 'deck') ? 1.25 : 1;

  const [wide, high, scale] = [WIDE / 2 * detail, HIGH / 2 * detail, 2 / detail];
  const water: Pixels = { width: wide, height: high, rgba: new Uint8ClampedArray(wide * high * 4) };
  const land: Pixels | undefined = ground.length > 0 ? { width: wide, height: high, rgba: new Uint8ClampedArray(wide * high * 4) } : undefined;
  /** The rear corner of the tile, in pixels of this size. */
  const [left, top] = [(tile.x - tile.y) * wide / 2, (tile.x + tile.y) * high / 2];
  const take = (out: Paint, name: string, x: number, y: number, alpha: number) => {
    const { rgba, width, height } = paints.get(name)!;
    const from = (wrap(y, height) * width + wrap(x, width)) * 4;
    over(out, rgba[from]!, rgba[from + 1]!, rgba[from + 2]!, alpha);
  };
  const edge = (look: Look, u: number, v: number, at: number) => {
    const far = near(ground, u, v, 0.5);
    return far > 1.2 ? 9 : far - look.edge - look.ragged * first[at]!;
  };
  const up = BANK / HIGH;
  for (let row = 0; row < high; row += 1) for (let column = 0; column < wide; column += 1) {
    // The picture repeats after one tile, so its pixels are the nearest ones to the tile. Half of them are beyond it, but for the border.
    const [right, down] = [wrap(column + 0.5 - left + wide / 2, wide) - wide / 2, wrap(row + 0.5 - top, high)];
    const isIn = Math.abs(right) / (wide / 2) + Math.abs(down - high / 2) / (high / 2) <= 1.1;
    if (!isIn) continue;
    const [u, v] = [down / high + right / wide, down / high - right / wide];
    const [px, py] = [left + right - 0.5, top + down - 0.5];
    const at = patternAt(Math.floor(px * scale), Math.floor(py * scale));
    const above = patternAt(Math.floor(px * scale), Math.floor(py * scale) - BANK);
    const uneven = second[at]!;
    const to = (row * wide + column) * 4;
    const out: Paint = [0, 0, 0, 0];
    let share = 0;
    if (other) {
      const [a, b] = [u, v].map((part) => Math.max(0, Math.min(1, part))) as [number, number];
      const { corners } = other;
      const much = (corners[0] * (1 - a) + corners[1] * a) * (1 - b) + (corners[2] * (1 - a) + corners[3] * a) * b;
      // Seen from the other kind it is the same line.
      share = soft(much + 0.6 * much * (1 - much) * uneven * (kind < other.kind ? 1 : -1));
    }
    const look = other ? mix(LOOKS[kind], LOOKS[other.kind], share) : LOOKS[kind];
    const lay = (its: number, alpha: number) => {
      // Both get their exact parts of it, so that the tile of the other kind has the same here.
      if (share < 1) take(out, waterName(kind, its), px, py, alpha * (1 - share) / (1 - alpha * share));
      if (other && share > 0) take(out, waterName(other.kind, its), px, py, alpha * share);
    };
    lay(depth, 1);
    for (const { than, tiles } of deeper) {
      const far = Math.max(0, Math.min(1, near(tiles, u, v, 0.4)));
      const alpha = 1 - soft(far + 0.9 * far * (1 - far) * uneven);
      if (alpha > 0) lay(than, alpha);
    }
    const line = land ? edge(look, u, v, at) : 9;
    const back = land ? edge(look, u - up, v - up, above) : 9;
    if (land) {
      const from = Math.min(line, back);
      over(out, look.tint[0]! * dull[0], look.tint[1]! * dull[1], look.tint[2]! * dull[2], (isSandy ? 1 : 0.7) * look.shallow * (1 - soft(from / 0.62)));
      if (look.rim > 0) {
        over(out, 226, 238, 230, look.rim * soft(1 - Math.abs(from - look.wide / 2) / (look.wide * (0.75 + 0.5 * uneven))) * (0.75 + 0.35 * uneven));
        if (look.second > 0) over(out, 214, 234, 230, look.second * soft(1 - Math.abs(from - 0.2 - 0.05 * uneven) / 0.035) * soft((uneven + 0.25) * 2));
      }
    }
    if (hard.length > 0) {
      const far = near(hard, u, v, 0.01);
      over(out, 10, 26, 34, Math.min(1, look.shade * below) * (1 - soft(far / 0.34)));
      if (look.rim > 0) over(out, 214, 230, 224, look.rim * 0.7 * soft(1 - Math.abs(far - 0.045 - 0.012 * uneven) / 0.026) * soft(0.6 + uneven));
    }
    water.rgba.set([out[0], out[1], out[2], 255], to);
    if (!land) continue;
    // The nearest ground reaches in, over its bank.
    let [nearest, least] = [soils[0]!, 9];
    for (const each of soils) {
      const far = gap(each.at[0], each.at[1], u, v) + (each.soil === soils[0]!.soil ? 0 : 0.06 * uneven);
      if (far < least) [nearest, least] = [each, far];
    }
    const own: Paint = [0, 0, 0, 0];
    if (line > 0 && back < 0.01) {
      const [dark, isLight] = [1 - 0.45 * Math.min(1, line / 0.1), nearest.soil.startsWith('sand')];
      const [r, g, b] = isLight ? [128, 104, 76] : [70, 52, 34];
      over(own, r! * dark, g! * dark, b! * dark, look.bank * (isLight ? 0.45 : 1) * soft((0.01 - back) * 40));
    }
    const { rgba, width, height } = paints.get(nearest.soil)!;
    const from = (wrap(py, height) * width + wrap(px, width)) * 4;
    // It is dry where the tile of the ground begins, which has nothing of this.
    const dry = near(ground, u, v, 0.5);
    const lit = 1 - look.wet * soft(dry / Math.max(0.02, dry - line)) * (nearest.soil === 'grass' ? 0.5 : 1);
    const [r, g, b] = [0, 1, 2].map((c) => Math.min(255, rgba[from + c]! * lit * (nearest.tint?.[c] ?? 1)));
    over(own, r!, g!, b!, soft(0.5 - line * 34));
    land.rgba.set([own[0], own[1], own[2], own[3] * 255], to);
  }
  return { water, ...(land && { land }) };
}

/** Water with a moment of the waves over it: all depths of a kind, one below the other. */
export function moment(depths: readonly Pixels[], waves: Pixels, at: number): Pixels {
  const { width, height } = depths[0]!;
  const size = width * height * 4;
  const rgba = new Uint8ClampedArray(size * depths.length);
  depths.forEach((pixels, depth) => rgba.set(pixels.rgba, depth * size));
  // The moments are in two columns.
  const [left, top] = [at % 2 * width, Math.floor(at / 2) * height];
  for (let to = 0; to < rgba.length; to += 4) {
    const pixel = to % size / 4;
    const from = ((top + Math.floor(pixel / width)) * width * 2 + left + pixel % width) * 4;
    const alpha = waves.rgba[from + 3]! / 255;
    if (alpha > 0) for (let c = 0; c < 3; c += 1) rgba[to + c] = rgba[to + c]! * (1 - alpha) + waves.rgba[from + c]! * alpha;
  }
  return { width, height: height * depths.length, rgba };
}
