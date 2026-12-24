import type { Pixels } from './art.ts';

/** How far an outline reaches beyond the art, on each side. */
export const EDGE = 2;
const OPAQUE = 128;
/** A light line right around the art and a dark one around that, to stand out from any wall. */
const LINES = [[255, 214, 90, 255], [20, 14, 4, 200]] as const;

/** The outline of a picture, without the picture. */
export function outline({ width, height, rgba }: Pixels): Pixels {
  const [across, down] = [width + 2 * EDGE, height + 2 * EDGE];
  /** For each pixel 0 in the art, else the line it belongs to, or nothing yet. */
  const line = new Uint8Array(across * down).fill(255);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (rgba[(y * width + x) * 4 + 3]! >= OPAQUE) line[(y + EDGE) * across + x + EDGE] = 0;
  }
  const out = new Uint8ClampedArray(across * down * 4);
  LINES.forEach((color, at) => {
    for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) {
      const here = y * across + x;
      if (line[here] !== 255) continue;
      const beside = (x > 0 && line[here - 1] === at) || (x < across - 1 && line[here + 1] === at) || (y > 0 && line[here - across] === at) || (y < down - 1 && line[here + across] === at);
      if (!beside) continue;
      line[here] = at + 1;
      out.set(color, here * 4);
    }
  });
  return { width: across, height: down, rgba: out };
}

/** The most points to look at on a picture. */
const POINTS = 24;

/** Points spread over what can be seen of a picture, as pixels of it. */
export function points({ width, height, rgba }: Pixels): readonly (readonly [number, number])[] {
  const seen: [number, number][] = [];
  for (let at = 0; at < width * height; at += 1) if (rgba[at * 4 + 3]! >= OPAQUE) seen.push([at % width, Math.floor(at / width)]);
  const count = Math.min(POINTS, seen.length);
  return Array.from({ length: count }, (_, i) => seen[Math.floor(((i + 0.5) / count) * seen.length)]!);
}
