import type { TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Pixels } from './art.ts';

/** No texture is larger, on any side. */
const LARGEST = 4096;

/** Where a picture is in the texture of a shelf. */
export interface Place { readonly shelf: Shelf; readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Pictures that share a texture, as changing that from tile to tile is slow. The texture is another one after a picture was added. */
export class Shelf {
  readonly #upload: (pixels: Pixels) => TextureHandle;
  readonly #width: number;
  readonly #held: { readonly pixels: Pixels; readonly place: Place }[] = [];
  /** Where the next one goes: to the right of the last one, or below the row. */
  #x = 0;
  #y = 0;
  #below = 0;
  #texture: TextureHandle | undefined;

  constructor(width: number, upload: (pixels: Pixels) => TextureHandle) { [this.#width, this.#upload] = [width, upload]; }

  /** Whether a picture has room. */
  fits({ width, height }: { readonly width: number; readonly height: number }): boolean {
    return width <= this.#width && (this.#x + width > this.#width ? this.#below : this.#y) + height <= LARGEST;
  }

  add(pixels: Pixels): Place {
    if (this.#x + pixels.width > this.#width) [this.#x, this.#y] = [0, this.#below];
    const place = { shelf: this, x: this.#x, y: this.#y, width: pixels.width, height: pixels.height };
    this.#held.push({ pixels, place });
    this.#x += pixels.width;
    this.#below = Math.max(this.#below, this.#y + pixels.height);
    this.#texture = undefined;
    return place;
  }

  get isNew(): boolean { return this.#texture === undefined && this.#held.length > 0; }

  get texture(): TextureHandle {
    if (this.#texture) return this.#texture;
    const width = Math.max(...this.#held.map(({ place }) => place.x + place.width));
    const rgba = new Uint8ClampedArray(width * this.#below * 4);
    for (const { pixels, place } of this.#held) for (let row = 0; row < place.height; row += 1) {
      rgba.set(pixels.rgba.subarray(row * place.width * 4, (row + 1) * place.width * 4), ((place.y + row) * width + place.x) * 4);
    }
    return this.#texture = this.#upload({ width, height: this.#below, rgba });
  }
}
