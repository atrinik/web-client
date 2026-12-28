import { STEP_MS } from './walk.ts';

/** How long whoever lets go of an arrow, throws something or casts a spell stands from then on, as the server has it. */
const LETS_GO_MS = 6 * STEP_MS;
/** How long the character waits for the word of the server that it began. */
const ANSWER_MS = 500;

/**
 * Whoever draws a bow, shoots, throws or casts stands still. The character stops when the player asks for it, so it is never ahead of the server, and goes on by
 * itself when it is over, if the player still wants to go somewhere.
 */
export class Standstill {
  #asked = { from: Infinity, until: -Infinity };
  #until = -Infinity;

  /** The player wants to shoot or cast. That begins now, or when the character has recovered. */
  asks(from: number): void { this.#asked = { from, until: from + ANSWER_MS }; }

  /** Nothing comes of what was asked for. */
  refused(): void { this.#asked = { from: Infinity, until: -Infinity }; }

  /** It draws a bow until then at the latest. */
  draws(until: number): void { this.#begins(until); }
  /** Something flies, or a spell is cast. */
  letsGo(now: number): void { this.#begins(now + LETS_GO_MS); }

  #begins(until: number): void {
    this.refused();
    this.#until = until;
  }

  holds(now: number): boolean { return now < this.#until || (now >= this.#asked.from && now < this.#asked.until); }

  ends(): void {
    this.refused();
    this.#until = -Infinity;
  }
}
