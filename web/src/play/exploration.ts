import type { ReadonlySignal } from '@preact/signals';

/** Which tiles of one map the account has seen: a bit each, row by row, the lowest first. */
export interface Seen { readonly width: number; readonly height: number; readonly bits: Uint8Array }

export const isSeen = ({ width, height, bits }: Seen, x: number, y: number): boolean => {
  const at = y * width + x;
  return x < width && y < height && ((bits[at >> 3]! >> (at & 7)) & 1) !== 0;
};

/** What the account has seen of maps, in earlier games too. */
export interface Exploration {
  /** Counts the news. */
  readonly changed: ReadonlySignal<number>;
  /** Whether answers are still to come. */
  readonly asking: ReadonlySignal<boolean>;
  get(path: string): Seen | undefined;
  /** Asks for these maps, the first ones first. */
  want(paths: readonly string[]): void;
  /** No more of them. */
  stop(): void;
}
