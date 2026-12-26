import { signal } from '@preact/signals';

/** What is given up when drawing is slow or fails, one after the other in this order: smooth edges, then most of the particles. */
export const STEPS = ['smooth', 'effects'] as const;
export type Step = (typeof STEPS)[number];

/**
 * A frame is slow above this many milliseconds. Not above 1/30 s: phones and laptops that save power show 30 frames
 * a second however little there is to draw, and some televisions 24.
 */
const SLOW_MS = 45;
/** The part of a slow frame that the page's own work may take, if drawing is to be blamed for it. */
const OWN_PART = 0.5;
/** So long have frames to be slow. Quick ones take their time off again, so a jerk now and then does not count. */
const PATIENCE_MS = 3000;
/** The most that one frame counts, or a few jerks would be enough. */
const MOST_MS = 250;
/** Frames that nobody judges after the start, another place, a break or a step: the browser prepares how to draw then. */
const SETTLE_MS = 3000;
/** Nothing was drawn for so long: the page was in the background, or the computer slept. */
const BREAK_MS = 2000;

export interface Frame {
  /** When it began, in milliseconds. */
  readonly now: number;
  /** How much of the time since the one before the page worked itself. */
  readonly own: number;
  /** The place is not to be seen: nothing was drawn yet, the view is dark, or the page is in the background. */
  readonly away: boolean;
  /** Pictures are on their way, which takes time that has nothing to do with drawing. */
  readonly loading: boolean;
}

/**
 * Notices that the graphics card, or what stands in for it, cannot keep up, and gives something up for this visit.
 * Nothing comes back by itself: frames would be quick again, and the world would change back and forth.
 *
 * Browsers do not say how long drawing took. But the page waits while the card draws, so in a slow frame it is idle.
 * Where the page itself is what takes long, such as working out the world on a slow processor, drawing less would make
 * the world uglier and not quicker. Such frames speak against the card, as quick ones do.
 */
export class Slow {
  /** What was given up. */
  readonly given = signal<ReadonlySet<Step>>(new Set());
  #last = -Infinity;
  /** Since when the place shows without a break. */
  #since = 0;
  /** Milliseconds of slow frames, less those of others. */
  #slow = 0;

  frame({ now, own, away, loading }: Frame): void {
    const passed = now - this.#last;
    this.#last = now;
    if (away || passed > BREAK_MS) return this.#settle(now);
    if (loading || now - this.#since < SETTLE_MS) return;
    const isSlow = passed > SLOW_MS && own < passed * OWN_PART;
    this.#slow = isSlow ? this.#slow + Math.min(passed, MOST_MS) : Math.max(0, this.#slow - passed);
    if (this.#slow >= PATIENCE_MS) this.giveUp();
  }

  /** Gives up what comes next: drawing is too slow, or it failed, for which a lack of graphics memory may be the reason. */
  giveUp(): void {
    const step = STEPS.find((each) => !this.given.value.has(each));
    if (step) this.given.value = new Set([...this.given.value, step]);
    this.#settle(this.#last);
  }

  /** The player chose this by hand: it is not given up any more, and what was seen before does not count. */
  chosen(step: Step): void {
    this.given.value = new Set([...this.given.value].filter((each) => each !== step));
    this.#settle(this.#last);
  }

  #settle(now: number): void { [this.#since, this.#slow] = [now, 0]; }
}

/** For as long as the page is open. */
export const slow = new Slow();
