import type { ReadonlySignal, Signal } from '@preact/signals';
import type { Choosing } from './choosing.ts';
import type { Dyeing, Model } from './dyeing.ts';
import type { Thing } from './inventory.ts';

/** What would happen now, for the price that shows. */
export interface Deal {
  /** What the button says, with the sum. */
  readonly label: string;
  /** The player's money after it, in words. */
  readonly after: string;
  /** What else the player gives, in words. */
  readonly gives: string;
  /** What comes of it, in a sentence, where the button and the name do not say it. */
  readonly comes?: string;
  /** Why it will not work; empty if nothing is known. */
  readonly problem: string;
  /** Missing if there is no sense in trying. */
  run?(): void;
}

/** What an offer would look like on the player, before anything is paid. */
export interface Trial {
  /** What stands under the second figure. */
  readonly caption: string;
  /** What the player should know about it; empty if nothing. */
  readonly note: string;
  /** The player now, without what would cover it, and with it. */
  readonly now: Model | undefined;
  readonly then: Model | undefined;
  /** For a dye: the player's things to see it on, and the parts of the chosen one. */
  readonly dyes?: Pick<Dyeing, 'items' | 'item' | 'useItem' | 'areas' | 'area' | 'useArea' | 'lit'>;
  /** Finds out what it needs. Call it whenever something has changed while it shows. */
  study(): void;
}

/** Something to buy, to sell or to have done. */
export interface Ware extends Pick<Thing, 'face' | 'name' | 'facts' | 'text' | 'study' | 'spots'> {
  /** The same as long as the window is open. */
  readonly id: string;
  /** For one. */
  readonly price: string;
  /** A few words beside the price, such as how many are left. */
  readonly note: string;
  /** How many there can be at once. */
  readonly most: number;
  /** Offers a button for all of them. */
  readonly hasAll: boolean;
  /** It is done to one of these things, which the player has to choose. */
  readonly things?: readonly Thing[];
  /** Missing if there is nothing to see on the player. */
  readonly trial?: Trial;
  /** For another look: what the player chooses. */
  readonly looks?: Choosing;
  /** `thing` is the number of one of `things`; `undefined` means that none is chosen. */
  deal(count: number, thing?: number): Deal;
}

export interface Counter {
  readonly id: string;
  readonly name: string;
  readonly wares: readonly Ware[];
  /** What to say if there are none. */
  readonly empty: string;
}

/** Whom the player trades with, and what there is. */
export interface Stall {
  /** Another one for each window that opens. */
  readonly key: number;
  readonly title: string;
  readonly counters: readonly Counter[];
  /** The counter to begin with. */
  readonly first: string;
  /** What the player has, in words. */
  readonly money: string;
}

/** Buying, selling and services. */
export interface Trade {
  readonly stall: ReadonlySignal<Stall | undefined>;
  /** Something is on its way, so nothing else can be asked for. */
  readonly waits: ReadonlySignal<boolean>;
  /** What came of the last thing. The page may put it away. */
  readonly news: Signal<{ readonly text: string; readonly isBad: boolean } | undefined>;
  close(): void;
}
