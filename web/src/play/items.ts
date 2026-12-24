import type { ReadonlySignal, Signal } from '@preact/signals';
import { Stat, type Stats } from './stats.ts';

export const GROUND = 0;
/** Quick slots in a row, and rows; one row shows. */
export const QUICK_SLOTS = 8;
export const QUICK_ROWS = 4;
export const Flag = { WORN: 1, UNPAID: 2, MAGICAL: 4, CURSED: 8, DAMNED: 16, LOCKED: 64, TRAPPED: 128, TWO_HANDED: 256 } as const;
export const Type = { REGION_MAP: 7, SPELL: 29, SKILL: 43, SKILL_ITEM: 52, POISON: 105, FORCE: 114, CONTAINER: 122 } as const;

export interface Item {
  readonly id: number;
  /** The ground, the player or a container. */
  readonly place: number;
  readonly flags: number;
  /** Grams, of one if there are several. */
  readonly weight: number;
  readonly face: number;
  readonly name: string;
  readonly count: number;
  /** The server tells this and the rest only of things that are not on the ground. */
  readonly type: number;
  readonly subtype: number;
  /** Percent; undefined if the item is not identified. */
  readonly quality?: number;
  readonly condition?: number;
  /** The level needed to use it, or the level of a skill. */
  readonly level: number;
  /** Mana a spell costs, before the caster's paths count. */
  readonly cost: number;
  /** The path of a spell: one bit. */
  readonly path: number;
  /** Whom a spell can be cast on: bits of `Aim`. */
  readonly aims: number;
  /** All the experience in a skill. */
  readonly experience: number;
  /** What a spell or skill does. */
  readonly text: string;
}

/** What can be seen of items at one moment. */
export interface Belongings {
  readonly items: ReadonlyMap<number, Item>;
  /** What lies in each place, in order. A container is here only while it is open. */
  readonly lists: ReadonlyMap<number, readonly number[]>;
  /** Whether the list of the ground goes on, or began earlier. */
  readonly next: boolean;
  readonly previous: boolean;
}

/** A name without what more than one of it changes: "potions of healing" and "potion of healing". */
export const single = (name: string): string => name.split(' ').map((word) => {
  for (const [end, stem] of ENDS) if (end.test(word)) return word.replace(end, stem);
  return word;
}).join(' ');
/** Endings of one and of more, and what they have in common: berry and berries, cookies, staves, glasses, axes. */
const ENDS = [[/(ies|ie|ys|y)$/, 'y'], [/(ves|ve|ffs?|fes?|f)$/, 'f'], [/ss(es)?$/, 'ss'], [/(es|s|e)$/, '']] as const;

const FOOD = [6, 54];
const MAGIC = [3, 5, 39, 70, 85, 109, 111];
const WEARABLE = [16, 33, 34, 35, 39, 45, 70, 87, 99, 100, 104, 113];

export type Shelf = 'all' | 'food' | 'magic';
/** Whether an item belongs to a part of the inventory. */
export function onShelf(shelf: Shelf, { type, flags }: Item): boolean {
  // Effects are shown elsewhere.
  if (([Type.SPELL, Type.SKILL, Type.POISON, Type.FORCE] as number[]).includes(type)) return false;
  if (shelf === 'food') return FOOD.includes(type);
  return shelf === 'all' || MAGIC.includes(type) || (flags & Flag.MAGICAL) !== 0;
}

/** Types in the order in which they are sorted, a line for each kind. */
const KINDS = [
  15, 14, 13, // weapons, bows and what they shoot
  33, 16, 34, 87, 104, 100, 113, 35, 99, // what is worn, from shields to boots
  39, 70, 45, // jewellery
  74, Type.SKILL_ITEM, // lights and tools
  6, 54,
  5, 111, 109, 3, // potions, scrolls, wands and rods
  85, 8, Type.REGION_MAP,
  21, Type.CONTAINER,
  60, 36, // gems and money
];

/** Items sorted by kind and then by name. What is of no known kind comes last; the rest stays in the server's order. */
export function sorted(items: readonly Item[]): Item[] {
  const rank = ({ type }: Item) => (KINDS.includes(type) ? KINDS.indexOf(type) : KINDS.length + type);
  // One more of a pile changes its name, but not its place.
  const names = new Map(items.map((item) => [item, single(item.name.toLowerCase())]));
  return [...items].sort((a, b) => rank(a) - rank(b) || names.get(a)!.localeCompare(names.get(b)!, 'en'));
}

/** Whether using an item has to wait until the player can act again. */
export const waits = ({ type }: Item): boolean => type === Type.SPELL || type === Type.SKILL;

/** Whom or what a spell is cast at. */
const Aim = { DIRECTION: 2, SELF: 4, FRIEND: 8, ENEMY: 16 } as const;
/** Skills that work when they are used; the others work by themselves. */
const USABLE = ['find traps', 'remove traps', 'construction'];
export const isUsable = ({ type, name }: Item): boolean => type === Type.SPELL || (type === Type.SKILL && USABLE.includes(name));

/** The mana a spell takes from this caster. */
export function price({ cost, path }: Item, stats: Stats): number {
  const has = (id: number) => ((stats.get(id) ?? 0) & path) !== 0;
  return Math.floor(cost * (has(Stat.ATTUNED) ? 0.8 : 1) * (has(Stat.REPELLED) ? 1.25 : 1) + 1e-9);
}

/** Why a spell cannot be cast now, or nothing. */
export function hindered(item: Item, stats: Stats): string {
  if (item.type !== Type.SPELL) return '';
  if ((stats.get(Stat.DENIED) ?? 0) & item.path) return 'its path is closed to you';
  return price(item, stats) > (stats.get(Stat.MANA) ?? 0) ? 'not enough mana' : '';
}

/** Whom a spell is cast at, in words. */
export function aim({ aims }: Item): string {
  if (aims & Aim.ENEMY) return 'at an enemy you have targeted';
  if (aims & Aim.FRIEND) return 'on a friend you have targeted, or yourself';
  if (aims & Aim.SELF) return 'on yourself';
  // With the first bit too, most need no aim.
  return aims === Aim.DIRECTION ? 'at your target, or ahead' : '';
}

/** The pen for writing is the one skill item that is used and not made ready. */
export const isPen = ({ type, subtype }: Item): boolean => type === Type.SKILL_ITEM && subtype === 0;

/** What using an item is called. Whether a container is open is known by its contents: its flag lags behind. */
export function verb(item: Item, open = false): string {
  const { type, flags } = item;
  if (type === Type.SPELL) return 'Cast';
  if (type === Type.CONTAINER) return open ? 'Close' : flags & Flag.WORN ? 'Open' : 'Ready';
  if (type === 6) return 'Eat';
  if (type === 5 || type === 54) return 'Drink';
  if ([8, 85, 111].includes(type)) return 'Read';
  if (WEARABLE.includes(type)) return flags & Flag.WORN ? 'Take off' : 'Wear';
  if (type === 74) return flags & Flag.WORN ? 'Put out' : 'Light';
  if (isPen(item)) return 'Use';
  if (([3, 13, 14, 15, Type.SKILL_ITEM, 109] as number[]).includes(type)) return flags & Flag.WORN ? 'Put away' : 'Ready';
  return 'Use';
}

/** An item's name as the player reads it. */
export const called = ({ name, count }: Item): string => (count > 1 ? `${count} ${name}` : name);

export const kilograms = (grams: number): string => `${(grams / 1000).toLocaleString('en', { maximumFractionDigits: grams < 10_000 ? 2 : 0 })} kg`;

/** The grams of a pile of items. */
export const weigh = (items: readonly Item[]): number => items.reduce((sum, { weight, count }) => sum + weight * count, 0);

/** Everything worth telling about an item besides its name. */
export function facts(item: Item): string[] {
  const { flags, type, quality, condition, level, weight, count } = item;
  if (type === Type.SKILL) return level > 0 ? [`level ${level}`] : [];
  const told = [[Flag.UNPAID, 'not paid for'], [Flag.CURSED, 'cursed'], [Flag.DAMNED, 'damned'], [Flag.MAGICAL, 'magical'], [Flag.TRAPPED, 'trapped'], [Flag.TWO_HANDED, 'two-handed'], [Flag.LOCKED, 'locked']] as const;
  return [
    kilograms(weight * count),
    ...(quality === undefined || condition === undefined || quality === 0 ? [] : [`quality ${quality}`, `condition ${condition}`]),
    ...(level > 0 ? [`needs level ${level}`] : []),
    ...told.filter(([flag]) => flags & flag).map(([, word]) => word),
  ];
}

/** What the player carries and may take, and what can be done with it. */
export interface Items {
  readonly now: ReadonlySignal<Belongings>;
  /** What is in the quick slots. */
  readonly quick: ReadonlySignal<ReadonlyMap<number, number>>;
  /** The row of quick slots that shows. */
  readonly row: Signal<number>;
  /** The item that the player marked. */
  readonly marked: ReadonlySignal<number | undefined>;
  /** What the player carries. */
  readonly own: Item[];
  /** The open container. */
  readonly open: Item | undefined;
  get(id: number): Item | undefined;
  in(place: number | undefined): Item[];
  inSlot(slot: number): Item | undefined;
  /** Does what is done most with it. */
  use(item: Item): void;
  examine(item: Item): void;
  lock(item: Item): void;
  mark(item: Item): void;
  /** Moves so many of a pile, or all of it. */
  move(item: Item, place: number, count?: number): void;
  take(item: Item, count?: number): void;
  /** Shows more of what lies there, or what came before. */
  page(next: boolean): void;
  assign(slot: number, id?: number): void;
  /** Puts something into a quick slot, maybe from another one. */
  put(slot: number, id: number, from?: number): void;
}
