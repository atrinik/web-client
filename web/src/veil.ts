/** How long the view takes to go dark before another place shows, and to come back. */
const [DARKEN_MS, LIGHTEN_MS] = [150, 250];
/** The longest that pictures of the new place are waited for. */
const PICTURES_MS = 5000;

/**
 * Darkens the view while the player is taken to a place that cannot be shown yet.
 * Once it goes dark it does so all the way, or the other place would jump in, and
 * it stays dark until that place and its pictures are there.
 */
export class Veil {
  /** From 0 to 1. */
  dark = 0;
  #closes = false;
  #last = 0;
  /** Since when the new place is there. */
  #since: number | undefined;

  /** Whether a new place may be put in: not while the old one still shows. */
  get fills(): boolean { return !this.#closes || this.dark === 1; }

  /** What there is of the place was put in. */
  filled(now: number): void { this.#since ??= now; }

  /** Works out how dark it is; `hidden` while the place is on its way, `pending` pictures are, too. */
  frame(now: number, hidden: boolean, pending: number): void {
    const passed = now - this.#last;
    this.#last = now;
    if (hidden) [this.#closes, this.#since] = [true, undefined];
    else if (this.dark === 1 && this.#since !== undefined && (pending === 0 || now - this.#since > PICTURES_MS)) this.#closes = false;
    if (!this.#closes) this.#since = undefined;
    this.dark = Math.max(0, Math.min(1, this.dark + (this.#closes ? passed / DARKEN_MS : -passed / LIGHTEN_MS)));
  }
}
