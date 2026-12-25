import type { Pixels, Sprite } from './art.ts';

type Pair = readonly [number, number];
/** Half a tile on the screen, in pixels of the art. */
const [WIDE, HIGH] = [24, 12];
/** What is as good as nothing does not count. */
const SEEN = 1;

/** Some of the tiles that a larger picture lies on: the first one, and how many along x and y. */
export interface Part { readonly first: Pair; readonly size: Pair }
/** A piece of a picture, and where the front corner of its tiles is in it. */
export interface Piece { readonly frame: Sprite['frame']; readonly pivot: Pair }

/** How far the front corner of a part is from the one of all tiles, in pixels to the right and down. */
export const cornerOf = ([across, deep]: Pair, { first, size }: Part): Pair => {
  const [x, y] = [first[0] + size[0] - across, first[1] + size[1] - deep];
  return [(x - y) * WIDE, (x + y) * HIGH];
};

/**
 * Cuts a picture over several tiles into one piece for each part of them. Every pixel goes to the part whose ground it is
 * drawn over, or to the nearest one. `pivot` is where the front corner of all tiles is in the picture. A part over which
 * nothing is drawn has no piece.
 */
export function cut({ width, height, rgba }: Pixels, tiles: Pair, [right, down]: Pair, parts: readonly Part[]): { readonly pixels: Pixels; readonly pieces: readonly (Piece | undefined)[] } {
  const out = new Uint8ClampedArray(width * parts.length * height * 4);
  const boxes = parts.map(() => ({ left: width, top: height, right: 0, bottom: 0 }));
  const within = (value: number, most: number) => Math.max(0, Math.min(most - 1, Math.floor(value)));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const from = (y * width + x) * 4;
    if (rgba[from + 3]! < SEEN) continue;
    const [aside, up] = [(x + 0.5 - right) / WIDE, (down - y - 0.5) / HIGH];
    const [column, row] = [within(tiles[0] + (aside - up) / 2, tiles[0]), within(tiles[1] - (aside + up) / 2, tiles[1])];
    const at = parts.findIndex(({ first, size }) => column >= first[0] && column < first[0] + size[0] && row >= first[1] && row < first[1] + size[1]);
    const box = boxes[at];
    if (!box) continue;
    [box.left, box.top, box.right, box.bottom] = [Math.min(box.left, x), Math.min(box.top, y), Math.max(box.right, x + 1), Math.max(box.bottom, y + 1)];
    out.set(rgba.subarray(from, from + 4), ((y * parts.length + at) * width + x) * 4);
  }
  return {
    pixels: { width: width * parts.length, height, rgba: out },
    pieces: boxes.map(({ left, top, right: far, bottom }, at) => {
      if (far === 0) return undefined;
      const [aside, below] = cornerOf(tiles, parts[at]!);
      return { frame: { x: at * width + left, y: top, width: far - left, height: bottom - top }, pivot: [right + aside - left, down + below - top] };
    }),
  };
}
