import type { Crop, Cutting, Floor, Land } from '../world/land.ts';
import { grow, isBefore, wayOf, WAYS } from '../world/plants.ts';
import type { Pixels } from './art.ts';

/** Pixels of the world that a tile is wide and high, and room around it for what stands on it. */
const [WIDE, HIGH] = [48, 24] as const;
const [BESIDE, ABOVE, BELOW] = [16, 22, 6] as const;
/** Plants keep so far from the sides of a tile, and in the ground itself fade so far beyond them, in tiles: the ground beside it may be another one. */
const [INSET, BEYOND] = [0.06, 0.4] as const;
const inset = (value: number) => INSET + (1 - 2 * INSET) * value;
/** Bunches side by side in their picture. */
const COLUMNS = 4;

/**
 * For each way of a tile what is behind who stands on its middle and what is before: a part of a picture, and in it the front corner of
 * the tile. Nothing where nothing grows.
 */
export type Bunches = readonly (readonly (Cutting | undefined)[])[];

const wrap = (value: number, end: number) => ((value % end) + end) % end;

/** What of a thing is grass, and has the shade of that: all of it, its green parts, or nothing. */
export const grassOf = (thing: string): 'all' | 'part' | 'none' => (thing.startsWith('tuft') ? 'all' : thing.startsWith('flower') ? 'part' : 'none');

/** The sheet of single things without all that is grass. */
export function kept(land: Land, sheet: Pixels, detail: 1 | 2): Pixels {
  const rgba = sheet.rgba.slice();
  for (const [thing, { variants }] of land.things) if (grassOf(thing) !== 'none') for (const sizes of variants) {
    const [left, top, wide, high] = sizes[detail === 2 ? 0 : 1];
    for (let y = top; y < top + high; y += 1) for (let x = left; x < left + wide; x += 1) {
      const at = (y * sheet.width + x) * 4;
      const [r, g, b] = [rgba[at]!, rgba[at + 1]!, rgba[at + 2]!];
      if (grassOf(thing) === 'all' || (g > r * 1.08 && g > b * 1.2)) rgba[at + 3] = 0;
    }
  }
  return { ...sheet, rgba };
}

/** Puts a part of a picture over another one. What reaches over a side of that comes in at the other one. */
function lay({ width, height, rgba }: Pixels, from: Pixels, [left, top, wide, high]: Cutting, x: number, y: number, shows: (x: number, y: number) => number = () => 1): void {
  for (let row = 0; row < high; row += 1) for (let column = 0; column < wide; column += 1) {
    const a = ((top + row) * from.width + left + column) * 4;
    if (from.rgba[a + 3] === 0) continue;
    const b = (wrap(y + row, height) * width + wrap(x + column, width)) * 4;
    const [over, under] = [from.rgba[a + 3]! / 255 * shows(x + column, y + row), rgba[b + 3]! / 255];
    const alpha = over + under * (1 - over);
    if (alpha === 0) continue;
    for (let c = 0; c < 3; c += 1) rgba[b + c] = (from.rgba[a + c]! * over + rgba[b + c]! * under * (1 - over)) / alpha;
    rgba[b + 3] = alpha * 255;
  }
}

/** Draws all that covers a tile as one picture or two, out of the sheet of single things. That has `detail` pixels for one of the world. */
export function bunch(land: Land, crop: Crop, turned: boolean, sheet: Pixels, detail: 1 | 2): { readonly pixels: Pixels; readonly bunches: Bunches } {
  const [wide, high] = [(WIDE + 2 * BESIDE) * detail, (ABOVE + HIGH + BELOW) * detail];
  const [width, height] = [wide * COLUMNS, high * Math.ceil(WAYS * 2 / COLUMNS)];
  const pixels = { width, height, rgba: new Uint8ClampedArray(width * height * 4) };
  const bunches = Array.from({ length: WAYS }, (_, way) => {
    const plants = grow(land, crop, [way, 0], turned).sort((a, b) => a.x + a.y - b.x - b.y);
    return [false, true].map((before) => {
      const at = way * 2 + Number(before);
      const [left, top] = [(at % COLUMNS) * wide, Math.floor(at / COLUMNS) * high];
      const own = plants.filter((plant) => isBefore(land, plant) === before);
      for (const { thing, variant, x, y } of own) {
        const cutting = land.things.get(thing)!.variants[variant]![detail === 2 ? 0 : 1];
        const [across, down] = [BESIDE + (1 + inset(x) - inset(y)) * WIDE / 2, ABOVE + (inset(x) + inset(y)) * HIGH / 2].map((value) => Math.round(value * detail)) as [number, number];
        lay(pixels, sheet, cutting, left + across - cutting[4], top + down - cutting[5]);
      }
      return own.length === 0 ? undefined : [left, top, wide, high, (BESIDE + WIDE / 2) * detail, (ABOVE + HIGH) * detail] as const;
    });
  });
  return { pixels, bunches };
}

/** Draws the ground with all that covers its tiles into one picture: many things by themselves are slow. `isBare` leaves the ground out. */
export function overgrown(land: Land, crop: Crop, { tint = [1, 1, 1], turned }: Floor, soil: Pixels, sheet: Pixels, detail: 1 | 2, isBare = false): Pixels {
  const { width, height } = soil;
  const pixels = { width, height, rgba: new Uint8ClampedArray(width * height * 4) };
  if (!isBare) for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const [from, to] = [(y * width + (turned ? width - 1 - x : x)) * 4, (y * width + x) * 4];
    for (let c = 0; c < 4; c += 1) pixels.rgba[to + c] = soil.rgba[from + c]! * (tint[c] ?? 1);
  }
  const [across, down] = [width / WIDE / detail, height / HIGH / detail];
  // So many tiles are in the picture before it repeats, from the rear ones to the front ones.
  for (let sum = 0; sum < 2 * down; sum += 1) for (let at = 0; at < across; at += 1) {
    // Tiles beside each other on the screen are one further along x and one less along y.
    const aside = 2 * at + (sum % 2);
    for (const { thing, variant, x, y } of grow(land, crop, [wayOf((sum + aside) / 2, (sum - aside) / 2), 0], turned).sort((a, b) => a.x + a.y - b.x - b.y)) {
      const cutting = land.things.get(thing)!.variants[variant]![detail === 2 ? 0 : 1];
      const [u, v] = [inset(x), inset(y)];
      lay(pixels, sheet, cutting, Math.round((aside + u - v) * WIDE / 2 * detail) - cutting[4], Math.round((sum + u + v) * HIGH / 2 * detail) - cutting[5], (left, top) => {
        const [across, down] = [(left + 0.5) / (WIDE / 2 * detail) - aside, (top + 0.5) / (HIGH / 2 * detail) - sum];
        return Math.max(0, Math.min(1, 1 - (Math.abs(across) + Math.abs(down - 1) - 1) / BEYOND));
      });
    }
  }
  return pixels;
}
