import type { GroundPictureInput, TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Pixels, Sprite } from './art.ts';
import { Shelf } from './shelf.ts';
import { TILE_HEIGHT, TILE_WIDTH } from '../world/grid.ts';
import type { Cutting } from '../world/land.ts';

/** How wide the texture with the parts is. */
const WIDTH = 1024;
/** How thick planks are, in art pixels. Their front would show between each and the next, so it is left out. */
const THICK = 3;

/**
 * What people walk on, in two parts. The one on its tile is ground, so that it bends with that and nobody's feet end at it.
 * What reaches over the edges, such as a rail, stands.
 */
export interface Laid { readonly ground: GroundPictureInput; readonly above?: Sprite }

/** How far a point is from the middle of its tile: 1 on the edges. */
const from = (right: number, down: number, detail: number) => (Math.abs(right) / TILE_WIDTH + Math.abs(down) / TILE_HEIGHT) * 2 / detail;

/** The part on the tile, twice: in a picture that is as large as one tile and goes on at its edges, every tile begins at a corner or in the middle. */
export function groundOf({ width, rgba }: Pixels, [left, top, wide, high, footX, footY]: Cutting, detail: 1 | 2): Pixels {
  const all = { width: TILE_WIDTH * detail, height: TILE_HEIGHT * detail, rgba: new Uint8ClampedArray(TILE_WIDTH * TILE_HEIGHT * detail * detail * 4) };
  const [half, low] = [all.width / 2, all.height / 2];
  for (let y = 0; y < all.height; y += 1) for (let x = 0; x < all.width; x += 1) {
    // From the middle of the tile that it is on. There is one at each side, and one above and below.
    let [right, down] = [x < half ? x : x - all.width, y - low];
    if (from(right + 0.5, down + 0.5, detail) > 1) {
      right = x - half;
      down = y < low ? y : y - all.height;
    }
    const [column, row] = [footX + right, footY + down];
    if (column < 0 || row < 0 || column >= wide || row >= high) continue;
    const at = ((top + row) * width + left + column) * 4;
    const to = (y * all.width + x) * 4;
    for (let part = 0; part < 4; part += 1) all.rgba[to + part] = rgba[at + part]!;
  }
  return all;
}

/** What is not wholly on the tile, without the front of planks; nothing if that is no more than a part of a pixel along its edges. */
export function aboveOf({ width, rgba }: Pixels, [left, top, wide, high, footX, footY]: Cutting, detail: 1 | 2): Pixels | undefined {
  const all = { width: wide, height: high, rgba: new Uint8ClampedArray(wide * high * 4) };
  let isMore = false;
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) {
    const at = ((top + y) * width + left + x) * 4;
    if (rgba[at + 3] === 0) continue;
    const [right, down] = [x - footX, y - footY];
    // Its corner that is farthest from the middle.
    if (from(right < 0 ? right : right + 1, down < 0 ? down : down + 1, detail) <= 1) continue;
    if (down >= -detail && from(right + 0.5, down + 0.5, detail) <= 1 + (2 * THICK) / TILE_HEIGHT) continue;
    const to = (y * wide + x) * 4;
    for (let part = 0; part < 4; part += 1) all.rgba[to + part] = rgba[at + part]!;
    isMore ||= from(right + 0.5, down + 0.5, detail) > 1;
  }
  return isMore ? all : undefined;
}

/** Makes the parts of all pictures of a sheet, in one texture. */
export function lay(sheet: Pixels, cuttings: readonly Cutting[], detail: 1 | 2, upload: (pixels: Pixels) => TextureHandle): readonly Laid[] {
  if (cuttings.length === 0) return [];
  const shelf = new Shelf(WIDTH, upload, Infinity);
  const places = cuttings.map((cutting) => {
    const above = aboveOf(sheet, cutting, detail);
    return { ground: shelf.add(groundOf(sheet, cutting, detail)), above: above && shelf.add(above), foot: [cutting[4], cutting[5]] as const };
  });
  shelf.renew();
  const { texture } = shelf;
  const frame = ({ x, y, width, height }: { x: number; y: number; width: number; height: number }) => ({ x, y, width, height });
  return places.map(({ ground, above, foot }) => ({
    ground: { texture, frame: frame(ground), tile: [TILE_WIDTH * detail, TILE_HEIGHT * detail] },
    ...(above && { above: { texture, frame: frame(above), fine: { detail, foot } } }),
  }));
}
