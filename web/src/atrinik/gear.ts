import { Slot, type Condition, type Figure } from '@atrinik/play-protocol';
import type { Chosen } from '../assets/choices.ts';
import type { Gear, GearPart } from '../assets/looks.ts';

/** What the page calls the places where something is worn. */
export const PLACES: { readonly [One in Slot]?: string } = {
  [Slot.NECK]: 'neck', [Slot.HEAD]: 'head', [Slot.CLOAK]: 'cloak', [Slot.WEAPON]: 'weapon', [Slot.BODY]: 'body', [Slot.SHIELD]: 'shield', [Slot.BRACERS]: 'bracers',
  [Slot.BELT]: 'belt', [Slot.HANDS]: 'hands', [Slot.RIGHT_RING]: 'right_ring', [Slot.LEGS]: 'legs', [Slot.LEFT_RING]: 'left_ring', [Slot.RANGED]: 'ranged', [Slot.FEET]: 'feet',
  [Slot.AMMUNITION]: 'ammunition', [Slot.LIGHT]: 'light', [Slot.TOOL]: 'tool', [Slot.TALISMAN]: 'talisman',
  [Slot.UNDERCLOTHES]: 'underclothes', [Slot.SOCKS]: 'socks', [Slot.HAIR]: 'hair', [Slot.HAT_ORNAMENT]: 'hat_ornament', [Slot.EARS]: 'ears', [Slot.BROW]: 'brow', [Slot.NOSE]: 'nose',
  [Slot.LIP]: 'lip', [Slot.BELLY]: 'belly', [Slot.WRISTS]: 'wrists', [Slot.ANKLES]: 'ankles',
};

/** The parts of somebody's figure, without those worn at places that the page does not know. */
const partsOf = ({ parts }: Pick<Figure, 'parts'>): readonly GearPart[] => parts.flatMap(({ slot, name, colours, magic }) => {
  const place = PLACES[slot];
  return place === undefined ? [] : [{ slot: place, name, colours: [...colours], magic }];
});
const isSameList = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((each, at) => each === b[at]);
const isSamePart = (a: GearPart, b: GearPart | undefined): boolean => a.slot === b?.slot && a.name === b.name && a.magic === b.magic && isSameList(a.colours, b.colours);
const isSameChosen = (a: Chosen | undefined, b: Chosen | undefined): boolean => a?.people === b?.people && isSameList(a?.pairs ?? [], b?.pairs ?? []);
const isSame = (a: Gear, b: Gear): boolean => isSameChosen(a.chosen, b.chosen) && a.parts.length === b.parts.length && a.parts.every((part, at) => isSamePart(part, b.parts[at])) && isSameList(a.conditions, b.conditions);

const BARE = { parts: [], people: 0, choices: [] };

/** What the server says of somebody's looks; without one of the two, nothing about that has changed. */
export interface News { readonly figure?: (Pick<Figure, 'parts'> & Partial<Pick<Figure, 'people' | 'choices'>>) | undefined; readonly conditions?: readonly Condition[] | undefined }

/** What somebody wears and their state after such news, the same object if nothing is different. */
export function gearAfter(before: Gear | undefined, { figure, conditions }: News): Gear {
  const chosen = figure ? figure.people ? { people: figure.people, pairs: [...figure.choices ?? []] } : undefined : before?.chosen;
  const gear: Gear = { parts: figure ? partsOf(figure) : before?.parts ?? [], conditions: conditions ? [...conditions] : before?.conditions ?? [], ...(chosen && { chosen }) };
  return before && isSame(before, gear) ? before : gear;
}

/** The same for somebody of whom the server tells all. Nothing if it has neither, as of most creatures: then their animation says what they look like. */
export const gearOf = (before: Gear | undefined, { figure, conditions = [] }: News): Gear | undefined =>
  (figure || conditions.length > 0 ? gearAfter(before, { figure: figure ?? BARE, conditions }) : undefined);
