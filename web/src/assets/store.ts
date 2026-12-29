import type { TextureHandle } from '@seraphinastudios/tilewright-render';
import type { Pixels } from './art.ts';

/** How long after a refusal pictures are tried again, and at most how many times as long while there still is no room. */
const [ROOM_MS, TIMES] = [10_000, 6] as const;
/** The numbers of the textures of the grey and the clear picture. Walls have those below, items those from 600,000, and figures those around 1,000,000. */
const [GREY, CLEAR] = [500_000, 500_001] as const;
/** The side of both. No part of a texture that anybody shows may be larger, such as that of rock. */
const SIDE = 256;
const filled = (color: number): Pixels => ({ width: SIDE, height: SIDE, rgba: new Uint8Array(new Uint32Array(SIDE * SIDE).fill(color).buffer) });

const isFull = (error: unknown): boolean => (error as { code?: unknown }).code === 'limit-exceeded';

/** The renderer has no room for a picture now. */
export class NoRoom extends Error {}

export interface Shelter {
  upload(id: number, pixels: Pixels): TextureHandle;
}

/** Gives the renderer pictures. It holds 256 MiB of them, and one that finds no room must not end the game. */
export class Store {
  readonly #renderer: Shelter;
  /** Gives back so many bytes of pictures that nobody needs now, and tells how many it gave back. */
  relief: ((bytes: number) => number) | undefined;
  readonly #again: () => void;
  readonly #wait: number;
  readonly #clear: TextureHandle;
  /** What shows where a wall, a roof or rock has no texture: nothing behind them may show. */
  readonly grey: TextureHandle;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** How many times as long it takes until the next try. */
  #times = 1;
  #triedAt = -Infinity;

  /** `again` is called some time after a refusal: those who had one may ask once more. */
  constructor(renderer: Shelter, again: () => void, wait: number = ROOM_MS) {
    [this.#renderer, this.#again, this.#wait] = [renderer, again, wait];
    // Both are there from the start, so nobody needs room for them later.
    this.#clear = renderer.upload(CLEAR, filled(0));
    this.grey = renderer.upload(GREY, filled(0xff6e6e6e));
  }

  /** Uploads a picture, or throws `NoRoom`. */
  upload(id: number, pixels: Pixels): TextureHandle {
    try {
      return this.#renderer.upload(id, pixels);
    } catch (first) {
      let error = first;
      if (isFull(error) && this.relief?.(pixels.rgba.length)) try {
        return this.#renderer.upload(id, pixels);
      } catch (second) { error = second; }
      if (!isFull(error)) throw error;
      if (!this.#timer) {
        this.#times = Date.now() - this.#triedAt < 2 * this.#wait ? Math.min(TIMES, this.#times * 2) : 1;
        // Once, and not for each picture at each try.
        if (this.#times === 1) console.warn('no room for more pictures:', error);
        this.#timer = setTimeout(() => {
          [this.#timer, this.#triedAt] = [undefined, Date.now()];
          this.#again();
        }, this.#wait * this.#times);
      }
      throw new NoRoom('the renderer has no room for a picture', { cause: error });
    }
  }

  /** The texture for a picture that is wholly clear, such as that of somebody whose figure is on its way. All share one, so there is room at all times. */
  clear(id: number, pixels: Pixels): TextureHandle { return pixels.width <= SIDE && pixels.height <= SIDE ? this.#clear : this.upload(id, pixels); }

  stop(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
  }
}
