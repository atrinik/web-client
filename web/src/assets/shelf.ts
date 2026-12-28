import type { TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Pixels } from './art.ts';

/** The most bytes of a shelf with several pictures. For a new one all of it is uploaded again, which takes some 4 ms for each MiB. */
const MOST = 8 * 1024 * 1024;

/** Where a picture is in the texture of a shelf. */
export interface Place { readonly shelf: Shelf; readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Pictures that share a texture, as changing that from tile to tile is slow. Those that came since the last `renew` are not in it yet. */
export class Shelf {
  readonly #upload: (pixels: Pixels) => TextureHandle;
  readonly #width: number;
  readonly #most: number;
  readonly #held: { readonly pixels: Pixels; readonly place: Place }[] = [];
  /** The pictures in the texture. */
  readonly #shown = new Set<Place>();
  /** Where the next one goes: to the right of the last one, or below the row. */
  #x = 0;
  #y = 0;
  #below = 0;
  #texture: TextureHandle | undefined;
  #bytes = 0;

  /** `most` is how many bytes it takes at most. */
  constructor(width: number, upload: (pixels: Pixels) => TextureHandle, most = MOST) { [this.#width, this.#upload, this.#most] = [width, upload, most]; }

  /** Whether a picture has room. The first one always has. */
  fits({ width, height }: { readonly width: number; readonly height: number }): boolean {
    const top = this.#x + width > this.#width ? this.#below : this.#y;
    return this.#held.length === 0 || (width <= this.#width && Math.max(this.#below, top + height) * this.#width * 4 <= this.#most);
  }

  add(pixels: Pixels): Place {
    if (this.#x > 0 && this.#x + pixels.width > this.#width) [this.#x, this.#y] = [0, this.#below];
    const place = { shelf: this, x: this.#x, y: this.#y, width: pixels.width, height: pixels.height };
    this.#held.push({ pixels, place });
    this.#x += pixels.width;
    this.#below = Math.max(this.#below, this.#y + pixels.height);
    return place;
  }

  shows(place: Place): boolean { return this.#shown.has(place); }

  /** Whether some picture is not in its texture, as nobody renewed it yet or there was no room. */
  get isBehind(): boolean { return this.#held.length > this.#shown.size; }

  get texture(): TextureHandle { return this.#texture!; }

  /** How many bytes its texture has. */
  get bytes(): number { return this.#bytes; }

  /** Makes a texture with all pictures. If there is no room for it, this throws, and the one before stays. Gives the one before, which nothing needs any more once the new one shows. */
  renew(): TextureHandle | undefined {
    const old = this.#texture;
    const width = Math.max(...this.#held.map(({ place }) => place.x + place.width));
    const rgba = new Uint8ClampedArray(width * this.#below * 4);
    for (const { pixels, place } of this.#held) {
      for (let row = 0; row < place.height; row += 1) {
        rgba.set(pixels.rgba.subarray(row * place.width * 4, (row + 1) * place.width * 4), ((place.y + row) * width + place.x) * 4);
      }
    }
    this.#texture = this.#upload({ width, height: this.#below, rgba });
    this.#bytes = rgba.length;
    for (const { place } of this.#held) this.#shown.add(place);
    return old;
  }
}
