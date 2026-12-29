import { isBroken, isLoss, Losses } from './losses.ts';

/** How long to wait before asking for another device: the browser may need a moment, and longer each time that there is none. About a quarter of a minute in all. */
const WAITS_MS: readonly number[] = [500, 1000, 2000, 4000, 8000];

/** What draws, and what it takes to make it anew. */
export interface Drawing {
  /** Not any more once the game was left. */
  readonly running: boolean;
  /** There was a device, so that whatever fails now is not the lack of one. */
  readonly hasDevice: boolean;
  /** Makes everything, and is done when it draws. */
  build(): Promise<void>;
  /** Lets go of everything that was made. */
  clear(error: unknown): void;
  /** The way to draw is not to be used again, if there is another. */
  broke(): void;
  /** Waits, and longer while nobody looks: a page in the background may get no device. It also ends when the game is left. */
  wait(milliseconds: number): Promise<void>;
}

/** Keeps something drawn, also when the browser takes the graphics device away. */
export class Lasting {
  readonly #drawing: Drawing;
  readonly #losses = new Losses();

  constructor(drawing: Drawing) { this.#drawing = drawing; }

  /** Makes everything, and again if the device is lost meanwhile. Whoever left the game is not told of what failed after that. */
  async start(): Promise<void> {
    const drawing = this.#drawing;
    for (let without = 0; drawing.running;) {
      try {
        return await drawing.build();
      } catch (error) {
        if (!drawing.running) return;
        if (drawing.hasDevice) {
          if (!this.lost(error)) throw error;
          without = 0;
        } else {
          // That there is none at the moment says nothing against a way to draw.
          if (without + 1 >= WAITS_MS.length || !(without > 0 || isLoss(error) || this.#losses.any) || isBroken(error)) throw error;
          without += 1;
          drawing.clear(error);
        }
      }
      await drawing.wait(WAITS_MS[without]!);
    }
  }

  /** Draws on after a loss. */
  async renew(): Promise<void> {
    await this.#drawing.wait(WAITS_MS[0]!);
    await this.start();
  }

  /** Something failed that needs the device. Tells whether to `renew`; then everything made with it is gone. */
  lost(error: unknown): boolean {
    if (!isLoss(error)) return false;
    const answer = this.#losses.lost(performance.now());
    if (answer !== 'same') this.#drawing.broke();
    if (answer !== 'none') this.#drawing.clear(error);
    return answer !== 'none';
  }
}
