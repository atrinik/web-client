import type { Library } from './assets/library.ts';
import type { Rules } from './assets/rules.ts';
import type { Play } from './play/play.ts';

export interface Character {
  readonly archetype: string;
  readonly name: string;
  readonly region: string;
  readonly animation: number;
  readonly level: number;
}

/** The player's own object. Its weight, in grams, includes what it carries. */
export interface Self { readonly id: number; readonly weight: number; readonly name: string }

/** A line of text from the server. */
export interface Message {
  /** 2 game, 3 public chat, 4 say, 5 private, 6 guild, 7 party, 8 operators. */
  readonly kind: number;
  /** Six hexadecimal digits. */
  readonly color: string;
  /** May carry the game's markup. */
  readonly text: string;
}

/**
 * Who ended the connection: this page, the server, or neither (it broke).
 * After `cut` the character still waits in the game for a while, so the page comes back at once.
 */
export type End = 'left' | 'server' | 'lost' | 'cut' | 'broken';

export interface Login {
  readonly account: string;
  readonly password: string;
  /** The access code, if the server asks for one. */
  readonly code: string;
  /** Whether to create the account first. */
  readonly register: boolean;
}

/** What a connection tells, from the first try until it is closed. */
export interface Events {
  /** What the player waits for now. */
  busy(text: string): void;
  rules(rules: Rules): void;
  /** The art and lists of the server are on their way. */
  library(library: Promise<Library>): void;
  /** The login worked, or there is a new character. */
  characters(account: string, characters: readonly Character[]): void;
  /** What was asked for last is not possible, and the connection goes on. */
  complaint(text: string): void;
  /** The login or the way into the game did not work. `final`: trying again changes nothing. `code`: an access code is needed. */
  refused(reason: string, how: { readonly final: boolean; readonly code: boolean }): void;
  /** The character is in the game. */
  entered(): void;
  /** Nothing comes after this. */
  closed(reason: string, end: End): void;
}

/** One connection to a server, for one account. */
export interface Connection {
  /** Whether a character can enter or be created now. */
  readonly ready: boolean;
  create(name: string, archetype: string): void;
  /** Takes a character into the game. The world may show before the character has entered. */
  enter(name: string): Play;
  /** Ends it; no event comes after this. */
  close(): void;
  /** Sends a command as it stands, for tests of a development page. */
  command?(text: string): void;
}

/** What the connection needs from the page. */
export interface Page {
  /** The address of this page. */
  readonly address: string;
  /** Runs something later; returns how to prevent it. */
  later(run: () => void, milliseconds: number): () => void;
}

/** Everything that is different for one kind of server. `servers.ts` knows them all. */
export interface Part {
  /** The player has left, so nothing of the login may be kept for coming back. */
  forget?(): void;
  /** Connects to such a server and logs in. The events come later, never during the call. */
  connect(address: string, login: Login, page: Page, events: Events): Connection;
}
