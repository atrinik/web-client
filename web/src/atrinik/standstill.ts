import { STEP_MS } from './walk.ts';

/** How long whoever lets go of an arrow, throws something or casts a spell stands from then on, as the server has it. */
const LETS_GO_MS = 6 * STEP_MS;
/** The character stops so much sooner than it has to, and waits so much longer than usual for the word of the server that it began. */
const [SPARE_MS, ANSWER_MS] = [2 * STEP_MS, 500];

/**
 * Whoever draws a bow, shoots, throws or casts stands still. Steps that are under way when it begins count for nothing, so the character stops before it hears of
 * it. It goes on by itself when it is over, if the player still wants to go somewhere.
 */
export class Standstill {
  /** When it should hear that it began, and until when it waits for that. */
  #asked: { readonly at: number; readonly until: number } | undefined;
  /** It has stopped for that. */
  #waits = false;
  #until = -Infinity;
  /** How long it drew for the last shot; nothing for what is not drawn. */
  #drawMs = 0;
  #isDrawn = false;

  /** The player wants to shoot, or else to cast. The server begins as soon as the character has recovered, and with drawing a bow so much before. */
  asks(now: number, recovered: number, shoots: boolean): void {
    const at = Math.max(now, recovered - (shoots ? this.#drawMs : 0));
    [this.#asked, this.#waits] = [{ at, until: at + ANSWER_MS }, at === now];
  }

  /** Nothing comes of what was asked for. */
  refused(): void { [this.#asked, this.#waits] = [undefined, false]; }

  /** It draws a bow for an arrow that flies after so many ticks, and stands until then at the latest. */
  draws(ticks: number, until: number): void {
    [this.#drawMs, this.#isDrawn] = [ticks * STEP_MS, true];
    this.#begins(until);
  }

  shoots(now: number): void {
    // Something that is not drawn is in the hand now.
    if (!this.#isDrawn) this.#drawMs = 0;
    this.#isDrawn = false;
    this.casts(now);
  }

  casts(now: number): void { this.#begins(now + LETS_GO_MS); }

  #begins(until: number): void {
    this.refused();
    this.#until = until;
  }

  /** Whether it stands now, with so many steps under way that the server has not answered. */
  holds(now: number, steps: number): boolean {
    if (this.#asked && now >= this.#asked.at - steps * STEP_MS - SPARE_MS) this.#waits = true;
    if (this.#asked && now >= this.#asked.until) this.refused();
    return this.#waits || now < this.#until;
  }

  ends(): void {
    this.refused();
    this.#until = -Infinity;
    this.#isDrawn = false;
  }
}
