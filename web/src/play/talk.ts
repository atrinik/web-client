import type { ReadonlySignal, Signal } from '@preact/signals';
import type { Somebody } from './dyeing.ts';
import type { Item } from './items.ts';
import type { Link } from './markup.ts';

/** Something to see beside what is said, such as an item that the player has just received. */
export interface Shown {
  readonly face: number | undefined;
  /** Its name, or what the player has learned. */
  readonly name: string;
  /** What has happened with it; empty if it is only shown. */
  readonly note: string;
}

/** A piece of what is said, with the game's markup. */
export interface Part {
  readonly text: string;
  /** As in `[c=…]` or a name; without it, the usual one. */
  readonly color?: string;
  readonly shown?: Shown;
}

export interface Answer {
  readonly text: string;
  /** Gives this answer. Without it the text is a complete link. */
  give?(): void;
}

/** What someone, or something, says and what can be answered. */
export interface Dialogue {
  readonly title: string;
  readonly parts: readonly Part[];
  readonly answers: readonly Answer[];
  /** A picture by its name or its number, or an animation. */
  readonly icon?: string;
  readonly face?: number;
  readonly animation?: { readonly number: number; readonly facing?: number };
  /** Who speaks, by the server's number for them. Where there is a figure of them, it shows over that picture. */
  readonly who?: Somebody & { readonly id: number };
  readonly input?: { readonly text: string; readonly prefix: string; readonly raw: boolean; readonly empty: boolean };
  /** Items that the text shows, by their numbers. */
  readonly objects?: ReadonlyMap<number, Item>;
}

/** Conversations. */
export interface Talk {
  readonly dialogue: ReadonlySignal<Dialogue | undefined>;
  /** An answer is on its way, so no other can be given. */
  readonly waits?: ReadonlySignal<boolean>;
  /** Why the last answer did not work. The conversation goes on. */
  readonly refused?: ReadonlySignal<string>;
  /** Ends the conversation. */
  close(): void;
  /** Answers what was asked for in the box; returns whether it could be sent. */
  type?(typed: string): boolean;
}

/** Text to read: a book, a list or a help page. */
export interface Page {
  readonly title: string;
  readonly text: string;
  /** Who signed it and when, without markup; what the writer wrote must not touch it. */
  readonly signed?: string;
}

/** A hint for a while. `action` is what `Reading.answer` does for more. */
export interface Notice { readonly text: string; readonly action: string; readonly milliseconds: number }

/** What the server itself has to read, and what its links do. */
export interface Reading {
  readonly page: ReadonlySignal<Page | undefined>;
  /** Says something to whom the player talks with, or does what a link asks for. */
  answer(text: string): void;
  /** Follows a link; returns a command for the player to complete, if it is one. */
  follow(link: Link): string | undefined;
  /** Opens the list of quests. */
  quests(): void;
  /** Opens the server's own help. */
  help(): Promise<void>;
  closePage(): void;
}
export type NoticeSignal = Signal<Notice | undefined>;
