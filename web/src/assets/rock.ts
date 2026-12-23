import type { Pixels } from './art.ts';
import { clouds, random } from './masonry.ts';

/** Art pixels on screen, across and down, after which the rock repeats, and by which it runs on past that. */
export const ROCK = { across: 192, down: 240, margin: [48, 96] } as const;
/** The mean brightness, 0 to 255. */
const BRIGHT = 104;

/** Broken stone: at each point, how bright its facet is there and how far off the crack beside it is. */
function facets(columns: number, rows: number, next: () => number): (x: number, y: number) => readonly [light: number, crack: number] {
  const [wide, high] = [ROCK.across / columns, ROCK.down / rows];
  // One more cell all around, so that the art repeats without a search past its end.
  const drawn = Array.from({ length: columns * rows }, () => [next(), next(), next() * 2 - 1, next() * 2 - 1, next() * 2 - 1] as const);
  const line = columns + 2;
  const cells = new Float64Array(line * (rows + 2) * 5);
  for (let j = 0; j < rows + 2; j += 1) for (let i = 0; i < line; i += 1) {
    const [px, py, tiltX, tiltY, tone] = drawn[((j - 1 + rows) % rows) * columns + ((i - 1 + columns) % columns)]!;
    cells.set([(i - 1 + px) * wide, (j - 1 + py) * high, tiltX * 0.9 / wide, tiltY * 0.9 / high, tone * 0.6], (j * line + i) * 5);
  }
  return (x, y) => {
    const first = (Math.floor(y / high) * line + Math.floor(x / wide)) * 5;
    let [nearest, second, best] = [Infinity, Infinity, 0];
    for (let j = 0; j < 3; j += 1) for (let at = first + j * line * 5, end = at + 15; at < end; at += 5) {
      const [dx, dy] = [(x - cells[at]!) * 1.5, y - cells[at + 1]!];
      const far = dx * dx + dy * dy;
      if (far < nearest) {
        second = nearest;
        nearest = far;
        best = at;
      } else if (far < second) second = far;
    }
    const light = cells[best + 4]! + (x - cells[best]!) * cells[best + 2]! + (y - cells[best + 1]!) * cells[best + 3]!;
    return [light, Math.sqrt(second) - Math.sqrt(nearest)];
  };
}

/** Draws rock: large angular blocks with cracks between, broken into smaller ones. */
export function rock(seed: number): Pixels {
  const next = random(seed);
  const { across, down, margin } = ROCK;
  const [bendX, bendY] = [clouds(across, down, 12, 15, 3, next), clouds(across, down, 12, 15, 3, next)];
  const [stains, streaks] = [clouds(across, down, 4, 5, 3, next), clouds(across, down, 48, 15, 2, next)];
  const [blocks, chips] = [facets(9, 7, next), facets(22, 16, next)];
  const wrap = (value: number, end: number) => ((value % end) + end) % end;
  const light = new Float32Array(across * down);
  let sum = 0;
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) {
    const at = y * across + x;
    const [u, v] = [wrap(x + (bendX[at]! - 0.5) * 7, across), wrap(y + (bendY[at]! - 0.5) * 7, down)];
    const [[block, crack], [chip, split]] = [blocks(u, v), chips(u, v)];
    const bright = 1 + block * 0.3 + chip * 0.2 + (stains[at]! - 0.5) * 0.24 + (streaks[at]! - 0.5) * 0.3 + (next() + next() - 1) * 0.1;
    // Cracks are dark, and the edges of the brighter blocks beside them catch the light.
    light[at] = bright * (crack < 0.9 ? 0.74 : crack < 2.2 && block > 0.1 ? 1.12 : 1) * (split < 0.8 ? 0.9 : 1);
    sum += light[at]!;
  }
  const even = BRIGHT / (sum / light.length);
  const [width, height] = [across + margin[0], down + margin[1]];
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const at = (y % down) * across + (x % across);
    const [value, warm] = [light[at]! * even, stains[((y + 90) % down) * across + ((x + 60) % across)]! - 0.5];
    rgba.set([value * (1.01 + 0.06 * warm), value * 0.985, value * (0.955 - 0.07 * warm), 255], (y * width + x) * 4);
  }
  return { width, height, rgba };
}
