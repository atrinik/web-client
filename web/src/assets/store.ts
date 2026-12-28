import type { TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Pixels } from './art.ts';

/** How long after a refusal pictures are tried again, and at most how many times as long while there still is no room. */
const [ROOM_MS, TIMES] = [10_000, 6] as const;
/** Pictures of so many bytes find room at all times. */
const LITTLE = 16 * 1024;
/** The side of the empty picture whose room they take. */
const KEPT = 256;
/** The numbers of its texture and of the clear one. Walls have those below, items those from 600,000, and figures those around 1,000,000. */
const [RESERVE, CLEAR] = [500_000, 500_001] as const;
const empty = (): Pixels => ({ width: KEPT, height: KEPT, rgba: new Uint8ClampedArray(KEPT * KEPT * 4) });

/** The renderer has no room for a picture now. */
export class NoRoom extends Error {}

export interface Shelter {
  upload(id: number, pixels: Pixels): TextureHandle;
  remove(texture: TextureHandle): void;
}

/** Gives the renderer pictures. It holds 256 MiB of them, and one that finds no room must not end the game. */
export class Store {
  readonly #renderer: Shelter;
  readonly #again: () => void;
  readonly #wait: number;
  readonly #clear: TextureHandle;
  #reserve: TextureHandle | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** How many times as long it takes until the next try. */
  #times = 1;
  #triedAt = -Infinity;

  /** `again` is called some time after a refusal: those who had one may ask once more. */
  constructor(renderer: Shelter, again: () => void, wait: number = ROOM_MS) {
    [this.#renderer, this.#again, this.#wait] = [renderer, again, wait];
    this.#clear = renderer.upload(CLEAR, empty());
    this.#keep();
  }

  /** Uploads a picture, or throws `NoRoom`. */
  upload(id: number, pixels: Pixels): TextureHandle {
    const isLittle = pixels.rgba.length <= LITTLE;
    try {
      const texture = this.#renderer.upload(id, pixels);
      if (!isLittle) this.#keep();
      return texture;
    } catch (error) {
      if ((error as { code?: unknown }).code !== 'limit-exceeded') throw error;
      if (!this.#timer) {
        this.#times = Date.now() - this.#triedAt < 2 * this.#wait ? Math.min(TIMES, this.#times * 2) : 1;
        this.#timer = setTimeout(() => {
          [this.#timer, this.#triedAt] = [undefined, Date.now()];
          this.#again();
        }, this.#wait * this.#times);
      }
      if (isLittle && this.#reserve) {
        this.#renderer.remove(this.#reserve);
        this.#reserve = undefined;
        return this.upload(id, pixels);
      }
      throw new NoRoom('the renderer has no room for a picture', { cause: error });
    }
  }

  /** The texture for a picture that is wholly clear, such as that of somebody whose figure is on its way. All share one, so there is room at all times. */
  clear(id: number, pixels: Pixels): TextureHandle { return pixels.width <= KEPT && pixels.height <= KEPT ? this.#clear : this.upload(id, pixels); }

  stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  #keep(): void {
    if (!this.#reserve) try {
      this.#reserve = this.#renderer.upload(RESERVE, empty());
    } catch { /* It is full. */ }
  }
}
