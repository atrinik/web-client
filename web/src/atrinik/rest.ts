import { signal } from '@preact/signals';
import type { Sitting as Told } from '@atrinik/play-protocol';
import type { Resting } from '../play/play.ts';

/** Since when somebody sits, and when they are down, in ticks of the server. */
export type Sitting = Pick<Told, 'from' | 'seated'>;

/**
 * How far down somebody is at a tick, from 0 to 1. There are no pictures of it yet, only a sign above the head. Once there
 * are, this says which to play: those of sitting down until it is 1, and then those of somebody who sits.
 */
export const poseOf = ({ from, seated }: Sitting, tick: number): number => (seated <= from ? 1 : Math.max(0, Math.min(1, (tick - from) / (seated - from))));

/** So long a wish counts without a word about it. The server lets one wait for a second at most. */
const WISH_MS = 1500;

/** What resting needs from around it. */
export interface Seat {
  now(): number;
  /** Asks to sit down or to stand up. Returns the number of the request. */
  ask(down: boolean): number;
  /** Ends whatever would make the character stand up again at once, such as walking. */
  settle(): void;
}

/** Sitting down to recover, and standing up. Only what the server says of the character tells whether it sits. */
export class Rest implements Resting {
  readonly sits = signal(false);
  readonly #seat: Seat;
  /** What the player wants, for as long as it may still come. */
  #wish: { readonly down: boolean; readonly until: number } | undefined;
  /** The request without an answer, and what the player has wanted since. */
  #asked: number | undefined;
  #next: boolean | undefined;

  constructor(seat: Seat) { this.#seat = seat; }

  // What the server says.

  saw(sits: boolean): void {
    if (sits === this.sits.peek()) return;
    this.sits.value = sits;
    // What comes late, from before the last wish, leaves that as it is.
    if (this.#wish?.down === sits) this.#wish = undefined;
  }

  /** The character is somewhere else, where it stands. */
  arrived(): void {
    this.sits.value = false;
    this.#wish = this.#next = undefined;
  }

  /** The answer to a request, which says nothing about sitting. Returns whether it was this one. */
  answered(request: number): boolean {
    if (this.#asked !== request) return false;
    this.#asked = undefined;
    const next = this.#next;
    this.#next = undefined;
    if (next !== undefined) this.#ask(next);
    return true;
  }

  denied(request: number): boolean {
    if (this.#asked !== request) return false;
    this.#wish = undefined;
    return this.answered(request);
  }

  // What the player wants.

  toggle(): void {
    const now = this.#seat.now();
    const down = !(this.#wish && now < this.#wish.until ? this.#wish.down : this.sits.peek());
    if (down) this.#seat.settle();
    this.#wish = { down, until: now + WISH_MS };
    // One request after the other; of what the player wants meanwhile, only the last counts.
    if (this.#asked === undefined) this.#ask(down);
    else this.#next = down;
  }

  /** The character makes a step, which ends it without a request. */
  walks(): void {
    this.acts();
    this.#wish = { down: false, until: this.#seat.now() + WISH_MS };
  }

  /** The player strikes, shoots or casts. That ends it as well, unless the server refuses it. */
  acts(): void {
    if (this.#next) this.#next = undefined;
    if (this.#wish?.down) this.#wish = undefined;
  }

  #ask(down: boolean): void { this.#asked = this.#seat.ask(down); }
}
