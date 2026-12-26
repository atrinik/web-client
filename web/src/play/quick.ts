import type { Signal } from '@preact/signals';

/** Quick slots of a row, and rows. */
export const QUICK_SLOTS = 8;
export const QUICK_ROWS = 4;

/** What a quick slot can hold: something that the player carries, or a spell. Where spells are carried like things, they are items too. */
export interface Quick { readonly kind: 'item' | 'spell'; readonly id: number }
export const isSame = (one: Quick | undefined, other: Quick | undefined): boolean => one?.kind === other?.kind && one?.id === other?.id;

/** What is in a quick slot, as it shows. */
export interface Filled {
  /** Missing if there is none left of it; it comes back with the next one. */
  readonly what: Quick | undefined;
  readonly face: number | undefined;
  readonly called: string;
  readonly count: number;
  readonly isUsed: boolean;
  readonly isBad: boolean;
  /** What a press does, in a word. */
  readonly verb: string;
  /** Why that is not possible now, or nothing. */
  readonly problem: string;
  /** Whether it has to wait until the player can act again. */
  readonly isAction: boolean;
  /** A press waits for that now. */
  readonly waits: boolean;
}

/** Slots for what the player needs at hand, counted from 0 through all rows. */
export interface QuickSlots {
  /** The row that shows, from 0. */
  readonly row: Signal<number>;
  in(slot: number): Filled | undefined;
  /** Uses what is there. */
  press(slot: number): void;
  /** Puts something there. What was there goes to the slot that it came `from`. */
  put(slot: number, what: Quick, from?: number): void;
  empty(slot: number): void;
}

/** A spell or skill, as the windows show it. */
export interface Craft {
  /** Missing for what works by itself. */
  readonly what: Quick | undefined;
  readonly id: number;
  readonly face: number | undefined;
  readonly name: string;
  /** What it takes, or how good the player is at it. */
  readonly note: string;
  /** More in a few words, or how far it is within its level. */
  readonly about: string;
  readonly growth?: { readonly gained: number; readonly needed: number } | undefined;
  readonly called: string;
  readonly facts: readonly string[];
  readonly text: string;
  readonly verb: string;
  /** Why it is not possible now, or nothing. */
  readonly problem: string;
  /** A press waits until the player can act again. */
  readonly waits: boolean;
  use(): void;
}

/** What the player can do: spells, and on some servers skills. */
export interface Crafts {
  readonly tabs: readonly { readonly id: string; readonly name: string; /** Said when it is empty. */ readonly none: string }[];
  /** Lists with their names; `title` is missing where there is only one. */
  lists(tab: string): readonly { readonly title?: string; readonly label: string; readonly crafts: readonly Craft[] }[];
}

/** Shooting, throwing and whatever else is done with the weapon for that. */
export interface Shooting {
  /** Something is ready for it. */
  readonly isReady: boolean;
  /** A press waits until the player can act again. */
  readonly waits: boolean;
  /** Shoots at the target, or ahead without one. */
  shoot(): void;
  /** Takes back whatever waits, on servers where that is possible. Returns whether there was anything. */
  cancel?(): boolean;
}
