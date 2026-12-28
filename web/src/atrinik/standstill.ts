import { STEP_MS } from './walk.ts';

/** How long whoever lets go of an arrow or throws something stands from then on, and whoever casts a spell, as the server has it. */
const [LETS_GO_MS, CASTS_MS] = [6 * STEP_MS, 12 * STEP_MS];
/** The character stops so much sooner than it has to, and waits so much longer than usual for the word of the server that it began. */
const [SPARE_MS, ANSWER_MS] = [2 * STEP_MS, 500];

/** A shot or a spell: since when the player wants it, and when the character has recovered from what it did last. */
export interface Wanted { readonly since: number; readonly recovered: number; readonly shoots: boolean }

/**
 * Whoever draws a bow, shoots, throws or casts stands still. Steps that are under way when it begins count for nothing, so the character stops before it hears of
 * it. It goes on by itself when it is over, if the player still wants to go somewhere.
 */
export class Standstill {
  /** What the player wants to shoot or cast, as long as the server has not answered. */
  wanted: () => readonly Wanted[] = () => [];
  /** It has stopped for something wanted, which was to begin then. */
  #stopped: { readonly since: number; readonly at: number } | undefined;
  #until = -Infinity;
  /** It stands for a spell until then, whatever it does meanwhile. */
  #spell = -Infinity;
  /** How long it drew for the last shot; nothing for what is not drawn. */
  #drawMs = 0;
  #isDrawn = false;

  /** It draws a bow for an arrow that flies after so many ticks, and stands until then at the latest. */
  draws(ticks: number, until: number): void {
    [this.#drawMs, this.#isDrawn] = [ticks * STEP_MS, true];
    this.#until = until;
  }

  shoots(now: number): void {
    // Something that is not drawn is in the hand now.
    if (!this.#isDrawn) this.#drawMs = 0;
    this.#isDrawn = false;
    this.#until = now + LETS_GO_MS;
  }

  casts(now: number): void { this.#spell = now + CASTS_MS; }

  /** Whether it draws, shoots or casts now. */
  acts(now: number): boolean { return now < Math.max(this.#until, this.#spell); }

  /** Whether it stands now, with so many steps under way that the server has not answered. */
  holds(now: number, steps: number): boolean {
    // The last one takes the place of one that waits, but the server may have begun with that before it heard of it.
    return this.wanted().some((wanted) => this.#waits(wanted, now, steps)) || this.acts(now);
  }

  /**
   * The server begins with what is wanted as soon as the character has recovered, and with drawing a bow so much before. That may turn out to be later than it seemed:
   * what is wanted just before the last arrow flies has to wait for the next turn.
   */
  #waits({ since, recovered, shoots }: Wanted, now: number, steps: number): boolean {
    const at = Math.max(since, recovered - (shoots ? this.#drawMs : 0));
    if (now >= at + ANSWER_MS) return false;
    // The steps are answered meanwhile, and it does not go on because of that.
    if (this.#stopped?.since === since && this.#stopped.at === at) return true;
    if (now < at - steps * STEP_MS - SPARE_MS) return false;
    this.#stopped = { since, at };
    return true;
  }

  ends(): void {
    this.#until = this.#spell = -Infinity;
    this.#isDrawn = false;
  }
}
