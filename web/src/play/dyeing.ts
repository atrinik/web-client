import type { ReadonlySignal, Signal } from '@preact/signals';
import type { Body } from '../assets/figures.ts';
import type { Gear } from '../assets/looks.ts';
import type { Thing } from './inventory.ts';

/** Somebody to draw in a window. Compared as an object, so keep it while nothing changes. */
export interface Model {
  readonly body: Body;
  /** It gives the skin, the hair and the plain clothes. */
  readonly name: string;
  readonly gear: Gear;
  /** What they shoot with is in the hand, and not the weapon. */
  readonly shoots: boolean;
}

/** Somebody to draw in a window as the world shows them, whoever that is. Keep it while nothing changes, as a model. */
export interface Somebody { readonly name: string; readonly animation: string; readonly gear?: Gear | undefined }

/** A colour with its name, since not everybody can tell colours apart. */
export interface Tint { readonly name: string; /** For a style sheet; missing if nobody knows it. */ readonly color?: string | undefined }

export interface Pot { readonly thing: Thing; readonly tint: Tint }

/** Something that could be worn, and why it cannot be dyed; empty if it can. */
export interface Dyeable { readonly thing: Thing; readonly why: string }

/** A part of a thing that has one colour. */
export interface Area {
  /** Counts from 1. */
  readonly number: number;
  /** The colour that it has now. */
  readonly tint: Tint;
  /** Why the chosen pot, or any, is not for it; empty if it is. */
  readonly why: string;
}

/** Dyeing things with pots of dye that the player carries. */
export interface Dyeing {
  /** Another number for each window that opens; nothing while there is none. */
  readonly open: ReadonlySignal<number | undefined>;
  close(): void;
  readonly pots: readonly Pot[];
  readonly items: readonly Dyeable[];
  readonly pot: Pot | undefined;
  readonly item: Dyeable | undefined;
  /** Those of the chosen thing; nothing while they are not known. */
  readonly areas: readonly Area[] | undefined;
  readonly area: Area | undefined;
  usePot(id: number): void;
  useItem(id: number): void;
  useArea(number: number): void;
  /** What the player looks like with the thing on: `now`, and with the chosen dye. Nothing where there is no picture of that. */
  readonly now: Model | undefined;
  readonly then: Model | undefined;
  /** The same as now, but with one area in a colour that stands out. */
  lit(area: number): Model | undefined;
  /** What the button would do, and what the player should know before. `run` is missing if it cannot be done. */
  readonly deal: { readonly label: string; readonly note: string; run?(): void };
  readonly waits: ReadonlySignal<boolean>;
  /** What came of the last time. */
  readonly news: Signal<{ readonly text: string; readonly isBad: boolean } | undefined>;
  /** Finds out more about what is there. Call it whenever something has changed. */
  study(): void;
}
