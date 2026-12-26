import type { Pixels } from './art.ts';
import { random } from './masonry.ts';
import type { Three } from './materials.ts';

/** A strip along one length of a roof: its edge, or with `rounded` the caps along its hips. */
export function strip(color: Three, seed: number, rounded: boolean): Pixels {
  const next = random(seed);
  const [width, height] = [24, 8];
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const cap = x % 6;
    const bright = (rounded ? [0.92, 1.02, 1.1, 1.14, 1.1, 1.02, 0.92, 0.84][y]! * (cap === 5 ? 0.86 : cap === 0 ? 1.06 : 1) : 1.1 - y * 0.05) + (next() - 0.5) * 0.12;
    rgba.set([color[0] * bright, color[1] * bright, color[2] * bright, 255], (y * width + x) * 4);
  }
  return { width, height, rgba };
}
