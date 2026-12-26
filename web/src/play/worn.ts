import { computed, type ReadonlySignal } from '@preact/signals';
import type { Inventory } from './inventory.ts';

/** Something that the player's character wears: where, and the number of its picture. */
export interface Worn { readonly slot: string; readonly face: number }

/**
 * Where something that is worn can show, and what goes first if two things show at the same place: a cloak before armour, and
 * armour for the legs before boots. Nobody can see rings, belts and lights.
 */
const SLOTS = ['cloak', 'body', 'legs', 'feet', 'neck', 'head', 'hands', 'shield', 'weapon', 'ranged'] as const;
export type Slot = (typeof SLOTS)[number];

/** What the player's character wears, the same list for as long as it looks the same. */
export function wornBy({ outfit }: Pick<Inventory, 'outfit'>): ReadonlySignal<readonly Worn[]> {
  let last: readonly Worn[] = [];
  return computed(() => {
    const now = SLOTS.flatMap((slot) => outfit.places.flatMap((place) => {
      const face = place.slot === slot ? outfit.in(place)?.face : undefined;
      return face === undefined ? [] : [{ slot, face }];
    }));
    if (now.length !== last.length || now.some(({ slot, face }, at) => slot !== last[at]!.slot || face !== last[at]!.face)) last = now;
    return last;
  });
}
