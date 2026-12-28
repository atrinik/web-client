import type { Pixels } from './art.ts';
import { moment, shore, waterName, type Shore } from './shore.ts';

/** What the page sends: pictures for a size, which stay here, tiles to paint out of them, and how many moments of the waves it wants. */
export interface Order {
  readonly paints?: readonly (readonly [detail: 1 | 2, name: string, pixels: Pixels])[];
  readonly tiles?: readonly { readonly job: number; readonly tile: Shore }[];
  readonly detail?: 1 | 2;
  readonly moments?: number;
}
export interface Painted { readonly job: number; readonly water: Pixels; readonly land?: Pixels }
export type Answer = { readonly tiles: readonly Painted[] } | { readonly moment: number; readonly pixels: Pixels };

const held = { 1: new Map<string, Pixels>(), 2: new Map<string, Pixels>() };
const scope = globalThis as unknown as { onmessage: (event: MessageEvent<Order>) => void; postMessage(message: Answer, transfer: Transferable[]): void };
const bufferOf = ({ rgba }: Pixels) => rgba.buffer as ArrayBuffer;
/** So many come at once, so that the first ones show soon. */
const PART = 24;
scope.onmessage = ({ data: { paints = [], tiles = [], detail = 1, moments = 0 } }) => {
  for (const [size, name, pixels] of paints) held[size].set(name, pixels);
  for (let at = 0; at < tiles.length; at += PART) {
    const all = tiles.slice(at, at + PART).map(({ job, tile }): Painted => ({ job, ...shore(tile, detail, held[detail]) }));
    scope.postMessage({ tiles: all }, all.flatMap(({ water, land }) => [bufferOf(water), ...(land ? [bufferOf(land)] : [])]));
  }
  for (let at = 0; at < moments; at += 1) {
    const pixels = moment([1, 2, 3].map((depth) => held[2].get(waterName('lively', depth))!), held[2].get('waves')!, at);
    scope.postMessage({ moment: at, pixels }, [bufferOf(pixels)]);
  }
};
