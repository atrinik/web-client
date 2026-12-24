import type { Item } from './items.ts';

/** What someone, or something, says and what can be answered. */
export interface Dialogue {
  readonly title: string;
  readonly text: string;
  /** Complete links, in order. */
  readonly answers: readonly string[];
  /** A picture by its name, or an animation. */
  readonly icon?: string;
  readonly animation?: { readonly number: number; readonly facing: number };
  readonly input?: { readonly text: string; readonly prefix: string; readonly raw: boolean; readonly empty: boolean };
  /** Items that the text shows, by their numbers. */
  readonly objects: ReadonlyMap<number, Item>;
}

/** Text to read: a book, the list of quests or a help page. */
export interface Page {
  readonly title: string;
  readonly text: string;
  /** Who signed it and when, without markup; what the writer wrote must not touch it. */
  readonly signed?: string;
}

export interface Notice { readonly text: string; readonly action: string; readonly milliseconds: number }
