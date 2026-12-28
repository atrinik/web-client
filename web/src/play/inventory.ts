import type { ReadonlySignal, Signal } from '@preact/signals';
import type { Somebody } from './dyeing.ts';
import type { Page } from './talk.ts';
import type { Slot } from './worn.ts';

/** Something that can be done with a thing, or in a window. */
export interface Deed {
  readonly label: string;
  /** The same while the label changes, as from on to off. */
  readonly id?: string;
  /** Why one would, or how else it can be done. */
  readonly title?: string;
  /** For what is on or off: whether it is on. */
  readonly pressed?: boolean;
  /** The player can say for how many; `run` gets 0 for all. */
  readonly counts?: boolean;
  /** Nothing that a second click should do. */
  readonly isRash?: boolean;
  run(count: number): void;
}

/** Something to choose for a thing, such as what a bag is for. */
export interface Choice {
  readonly label: string;
  readonly options: readonly string[];
  pick(option: number): void;
}

/** A thing, or several of the same, as the windows show it. */
export interface Thing {
  readonly id: number;
  /** The number of its picture. */
  readonly face: number | undefined;
  readonly name: string;
  /** The same with how many there are. */
  readonly called: string;
  readonly count: number;
  /** Worn, lit or ready. */
  readonly isUsed: boolean;
  /** The player should beware of it. */
  readonly isBad: boolean;
  readonly curse: '' | 'cursed' | 'damned';
  /** What is worth telling besides, in a few words each. */
  readonly facts: readonly string[];
  readonly text: string;
  /** Colours that it was dyed in, to tell it from others with the same picture. The facts have their names. */
  readonly spots?: readonly string[] | undefined;
  /** What can be done with it; the first is what a second click does, unless it is rash. */
  deeds(): readonly Deed[];
  readonly choice?: Choice | undefined;
  /** More about it is still looked up. */
  readonly isComing?: boolean;
  /** Finds out more about it, which `facts` and `text` have later. */
  study?(): void;
}

/** Things that belong together. */
export interface Shelf {
  readonly id: string;
  /** Empty if it is the only one. */
  readonly name: string;
  readonly things: readonly Thing[];
  /** What they weigh. */
  readonly note?: string;
  /** Places for bags, with the bags in them. */
  readonly bags?: readonly (Thing | undefined)[];
  /** What the player carries that could go there. */
  spare?(): readonly Thing[];
}

/** A place on the body. */
export interface Place {
  readonly id: number;
  readonly name: string;
  /** For what others can see. */
  readonly slot?: Slot | undefined;
  /** Where it is in a window with the figure: on a page, beside the figure or under it. */
  readonly at?: { readonly page: string; readonly side: 'left' | 'right' | 'under' } | undefined;
}

/** What the player wears, and what they could. */
export interface Outfit {
  /** Without a figure in three columns, roughly as on a body that faces the player. */
  readonly places: readonly Place[];
  /** The figure, and the pages of places around it; missing where there is none. */
  readonly figure?: { readonly pages: readonly { readonly id: string; readonly name: string }[]; /** The same object while nothing changes. */ readonly who: Somebody; /** The old picture, for whoever has no figure. */ readonly animation?: number | undefined } | undefined;
  in(place: Place): Thing | undefined;
  /** What the player carries and could put there. */
  fitting(place: Place): readonly Thing[];
  /** Things in use that have no place. */
  readonly others: readonly Thing[];
  get(id: number): Thing | undefined;
  /** What can be done with something here; the first puts it on or takes it off. */
  deeds(thing: Thing, place: Place | undefined): readonly Deed[];
  /** Because of what else the thing in a place gives nothing. */
  hinders(place: Place): Thing | undefined;
  /** The thing that is being put on or taken off. */
  readonly change: ReadonlySignal<number | undefined>;
  /** Where the last one went. */
  readonly landed: Signal<Place | undefined>;
}

/** Things near the player: on the ground, or in something open. */
export interface Pile {
  readonly id: string;
  readonly title: string;
  readonly things: readonly Thing[];
  readonly isGround: boolean;
  /** What to say about it. */
  readonly note?: string;
  /** What can be done with all of it. */
  readonly deeds: readonly Deed[];
  close?(): void;
}

/** What the player carries, wears and can reach, on whichever server. */
export interface Inventory {
  /** The parts of the window. `worn` is the outfit. */
  readonly tabs: readonly { readonly id: string; readonly name: string }[];
  /** Whether the player can choose the order. */
  readonly sorts: boolean;
  shelves(tab: string, byKind: boolean): readonly Shelf[];
  readonly outfit: Outfit;
  readonly money?: { readonly text: string; readonly copper: number; drop(copper: number): void } | undefined;
  /** How much the player carries. */
  readonly load: { readonly text: string; readonly isTooMuch: boolean };
  /** What is near, with whatever is open first; `all` also tells of what one would not take in passing. */
  near(all: boolean): readonly Pile[];
  /** Why the last thing did not work. */
  readonly refused?: Signal<{ readonly text: string } | undefined>;
  /** What the player reads, on servers where that needs no talk. */
  readonly page?: Signal<Page | undefined>;
}
