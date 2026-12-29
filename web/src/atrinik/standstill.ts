import { STEP_MS } from './walk.ts';

/** How long whoever lets go of an arrow or throws something stands from then on, and whoever casts a spell, as the server has it. */
const [LETS_GO_MS, CASTS_MS] = [6 * STEP_MS, 12 * STEP_MS];
/** The character waits no longer than this for the word of the server that it began. */
const ANSWER_MS = 500;

/**
 * Whoever draws a bow, shoots, throws or casts stands still. The server begins as soon as it hears of it. Steps made before count, and those after it lead nowhere,
 * so the character stops when the player wants it. It goes on by itself when it is over, if the player still wants to go somewhere.
 */
export class Standstill {
  /** Since when the player wants to shoot or cast, as long as the server has not answered. */
  wanted: () => number | undefined = () => undefined;
  /** It draws a bow until then at the latest, and then lets go of an arrow, or throws something, until then. */
  #drawn = -Infinity;
  #until = -Infinity;
  /** It stands for a spell until then, whatever it does meanwhile. */
  #spell = -Infinity;

  draws(until: number): void { this.#drawn = until; }
  /** Nothing comes of drawing. */
  lowers(): void { this.#drawn = -Infinity; }
  shoots(now: number): void { [this.#drawn, this.#until] = [-Infinity, now + LETS_GO_MS]; }
  casts(now: number): void { this.#spell = now + CASTS_MS; }

  /** Whether it draws, shoots or casts now. */
  acts(now: number): boolean { return now < Math.max(this.#drawn, this.#until, this.#spell); }

  /** Whether it stands now. */
  holds(now: number): boolean {
    const wanted = this.wanted();
    return (wanted !== undefined && now < wanted + ANSWER_MS) || this.acts(now);
  }

  ends(): void { this.#drawn = this.#until = this.#spell = -Infinity; }
}
