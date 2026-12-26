import type { ItemLook } from '@atrinik/play-protocol';
import { bodyOf } from '../assets/figures.ts';
import type { Gear, GearPart } from '../assets/looks.ts';
import type { Model } from '../play/dyeing.ts';
import { PLACES } from './gear.ts';

/** What hides what is worn below it. */
const COVERS: { readonly [One in string]?: readonly string[] } = { cloak: [], body: ['cloak'], neck: ['cloak', 'body'], legs: ['cloak', 'body'], feet: ['cloak', 'body'], hands: ['cloak'], bracers: ['cloak'], belt: ['cloak'], shield: ['cloak'], weapon: ['cloak'], ranged: ['cloak'], head: ['cloak'] };

/** What the character looks like and wears. */
export interface Wearer { readonly name: string; readonly animation: string; readonly gear?: Gear | undefined }

/** The parts of a thing that can be seen on somebody, one area of them in another colour. */
const partsOf = ({ parts }: ItemLook, area: number | undefined, colour: number): readonly GearPart[] => parts.flatMap(({ slot, name, colours, numbers }): GearPart[] => {
  const place = PLACES[slot];
  return place === undefined ? [] : [{ slot: place, name, colours: colours.map((each, at) => (area !== undefined && numbers[at] === area ? colour : each)), magic: 0 }];
});

/** Somebody without what would cover a thing; `tried` takes the place of whatever is worn there. Nothing if there are no pictures of that. */
function dress({ name, animation, gear }: Wearer, look: ItemLook | undefined, tried: (parts: readonly GearPart[]) => readonly GearPart[]): Model | undefined {
  const body = bodyOf(animation);
  const parts = look ? partsOf(look, undefined, 0) : [];
  const place = parts[0]?.slot;
  if (!body || place === undefined) return undefined;
  const on = tried(parts);
  const others = gear?.parts.filter(({ slot }) => !(on.length > 0 && slot === place) && !COVERS[place]?.includes(slot)) ?? [];
  const all = [...on, ...others];
  return { body, name, gear: { parts: all, conditions: [] }, shoots: place === 'ranged' && all.some(({ slot }) => slot === 'ranged') };
}

/** The character with a thing on, one area of it in another colour. */
export const wearing = (who: Wearer, look: ItemLook | undefined, area?: number, colour = 0): Model | undefined => dress(who, look, () => partsOf(look!, area, colour));
/** The character as it is, without what would cover that thing. */
export const uncovered = (who: Wearer, look: ItemLook | undefined): Model | undefined => dress(who, look, () => []);
