/** Which tiles of one map the account has seen: a bit each, row by row, the lowest first. */
export interface Seen { readonly width: number; readonly height: number; readonly bits: Uint8Array }

export const isSeen = ({ width, height, bits }: Seen, x: number, y: number): boolean => {
  const at = y * width + x;
  return x < width && y < height && ((bits[at >> 3]! >> (at & 7)) & 1) !== 0;
};
