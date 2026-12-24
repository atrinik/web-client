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

/** Who ended the connection: this page, the server, or neither (it broke). */
export type End = 'left' | 'server' | 'lost' | 'broken';
