import type { ReadonlySignal, Signal } from '@preact/signals';

/** Health and mana in percent, at least 1. */
export interface Member { readonly name: string; readonly health: number; readonly mana: number }
export interface Listed { readonly name: string; readonly leader: string }

/** Who may take from what the party killed, by its name and in words. */
export const LOOT = {
  normal: 'Anyone may take it', leader: 'Only the leader may take it', owner: 'Only who earned the kill may take it',
  random: 'Everything goes to someone by chance', split: 'Shared out in turn, money evenly',
} as const;
export type Loot = keyof typeof LOOT;

/** The party of the player, or the way into one. */
export interface Party {
  readonly name: ReadonlySignal<string | undefined>;
  readonly members: ReadonlySignal<readonly Member[]>;
  readonly leader: ReadonlySignal<string>;
  readonly loot: ReadonlySignal<Loot | undefined>;
  /** Those that can be joined, once known. */
  readonly all: ReadonlySignal<readonly Listed[] | undefined>;
  /** The party that wants a password. */
  readonly locked: Signal<string | undefined>;
  /** Whether the password was wrong. */
  readonly refused: ReadonlySignal<boolean>;
  /** Counts how often a typed command asked for this window. */
  readonly called: ReadonlySignal<number>;
  /** Whether the player asked for the party that wants a password. */
  readonly asked: boolean;
  /** Whether the player leads it. */
  readonly leads: boolean;
  /** The members besides the player. */
  readonly others: readonly Member[];
  /** Asks which there are. */
  look(): void;
  form(name: string): void;
  join(name: string, password?: string): void;
  leave(): void;
  remove(name: string): void;
  promote(name: string): void;
  share(loot: Loot): void;
  /** Sets the password; an empty one takes it away. */
  lock(password: string): void;
}
