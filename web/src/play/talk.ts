import type { ReadonlySignal, Signal } from '@preact/signals';
import type { Item } from './items.ts';
import type { Link } from './markup.ts';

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

/** Conversations, and what there is to read. */
export interface Talk {
  readonly dialogue: ReadonlySignal<Dialogue | undefined>;
  readonly page: ReadonlySignal<Page | undefined>;
  readonly notice: Signal<Notice | undefined>;
  /** Ends the conversation. */
  close(): void;
  /** Says something to whom the player talks with. */
  answer(text: string): void;
  /** Answers what was asked for in the box; returns whether it could be sent. */
  type(typed: string): boolean;
  /** Follows a link; returns a command for the player to complete, if it is one. */
  follow(link: Link): string | undefined;
  quests(): void;
  /** Opens the server's own help. */
  help(): Promise<void>;
  closePage(): void;
}
