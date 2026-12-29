/** Losses within this time count together. */
const SOON_MS = 60_000;

/** What to do about a loss: draw anew in the same way, draw anew in another way, or give up. */
export type Answer = 'same' | 'other' | 'none';

/** Whether an error says that the browser has taken the graphics device away, as after a fault of its driver, and that a new one may work. */
export const isLoss = (error: unknown): boolean => ['device-lost', 'surface-lost'].includes(String((error as { code?: unknown } | undefined)?.code));

/** Whether nothing can draw in this page any more: after a breakdown in its code only loading the page again helps. */
export const isBroken = (error: unknown): boolean => (error as { code?: unknown } | undefined)?.code === 'internal';

/** Counts how often the graphics device was lost. Once can happen to anybody; one that is lost again and again will not last. */
export class Losses {
  #times: readonly number[] = [];

  get any(): boolean { return this.#times.length > 0; }

  lost(now: number): Answer {
    this.#times = [...this.#times.filter((time) => now - time < SOON_MS), now];
    return (['same', 'other'] as const)[this.#times.length - 1] ?? 'none';
  }
}
