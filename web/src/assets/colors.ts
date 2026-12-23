import { signal } from '@preact/signals';
import type { ArtIndex, FaceEntry, Pixels } from './art.ts';
import { packedPlace } from './art.ts';

/** The average of a face, 0 to 255, and how much of a tile's floor it would cover, 0 to 1. */
export interface Color { readonly red: number; readonly green: number; readonly blue: number; readonly cover: number }

/** Opaque pixels of a floor that fills its tile. */
const FLOOR = (48 * 24) / 2;
/** Every so many pixels, each way, are enough for an average. */
const STRIDE = 2;

export function average({ width, rgba }: Pixels, x: number, y: number, wide: number, high: number): Color {
  let [red, green, blue, count] = [0, 0, 0, 0];
  for (let row = y; row < y + high; row += STRIDE) for (let column = x; column < x + wide; column += STRIDE) {
    const at = (row * width + column) * 4;
    if (rgba[at + 3]! < 128) continue;
    red += rgba[at]!;
    green += rgba[at + 1]!;
    blue += rgba[at + 2]!;
    count += 1;
  }
  const of = Math.max(1, count);
  return { red: red / of, green: green / of, blue: blue / of, cover: Math.min(1, (count * STRIDE * STRIDE) / FLOOR) };
}

/** The colours of the faces whose art the world has loaded, for drawing a small map. */
export class Colors {
  /** Changes when more are known. */
  readonly changed = signal(0);
  readonly #faces: readonly FaceEntry[];
  readonly #index: ArtIndex;
  readonly #known = new Map<number, Color>();

  constructor(faces: readonly FaceEntry[], index: ArtIndex) {
    this.#faces = faces;
    this.#index = index;
  }

  get(face: number): Color | undefined { return this.#known.get(face); }

  /** Takes the colours of all faces in an atlas. */
  atlas(file: string, pixels: Pixels): void {
    this.#faces.forEach((entry, face) => {
      const place = packedPlace(this.#index, entry);
      if (place && this.#index.atlases[place[1]]?.file === file) this.#known.set(face, average(pixels, place[2], place[3], place[4], place[5]));
    });
    this.changed.value += 1;
  }

  face(face: number, pixels: Pixels): void {
    this.#known.set(face, average(pixels, 0, 0, pixels.width, pixels.height));
    this.changed.value += 1;
  }
}
