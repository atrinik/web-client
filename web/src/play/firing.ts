import { signal } from '@preact/signals';
import { Stat, type Stats } from './stats.ts';

/** The last start of the time that every action shares, in the time of `performance.now()`. */
export interface Cooldown { readonly since: number; readonly seconds: number }

/** What this needs to know and do. */
export interface Field {
  fire(id: number): void;
  readonly cooldown: () => Cooldown | undefined;
  readonly stats: () => Stats;
  readonly fighting: () => boolean;
  readonly target: () => number | undefined;
  /** Milliseconds to the server and back. */
  readonly delay: () => number;
  readonly now: () => number;
  readonly later: (run: () => void, ms: number) => () => void;
}

/** The server's step, and half of it. */
const TICK_MS = 125;
const MIDDLE_MS = 60;
/** How often one press is sent while the character strikes by itself: the server heeds it only in the step before the next swing. */
const TRIES = 3;
const AGAIN_MS = 100;
/** Swings that may come first, and answers that it was too early, before the press is forgotten. */
const SWINGS = 5;
const EARLY = 6;
/** How long to wait for a sign that it worked. */
const ANSWER_MS = 500;
/** A second press sooner than this is haste, and does not take back the first. */
const HASTE_MS = 400;

const ticks = (seconds: number): number => Math.floor(seconds * 8 + 0.001);

/** Casting, shooting and using skills. A press that comes too early waits until the character can act again. */
export class Firing {
  /** What waits: the item, or 0 for a shot of the readied weapon. */
  readonly waiting = signal<number | undefined>(undefined);
  readonly #field: Field;
  #once = false;
  #pressed = -Infinity;
  #target: number | undefined;
  #sent = 0;
  #swings = 0;
  #early = 0;
  /** Until when the server may still answer tries that were sent beyond the one that worked. */
  #quiet = -Infinity;
  #last: { readonly id: number; readonly once: boolean; readonly at: number } | undefined;
  #timers: (() => void)[] = [];

  constructor(field: Field) {
    this.#field = field;
  }

  /** Uses something, now or as soon as it can be. `once` is for what starts no cooldown, so that nothing tells whether it worked. */
  press(id: number, once = false): void {
    const now = this.#field.now();
    if (this.waiting.value === id) {
      if (now - this.#pressed > HASTE_MS) this.cancel();
      return;
    }
    this.cancel();
    this.#pressed = now;
    if (now >= this.#ready()) {
      this.#last = { id, once, at: now };
      return this.#field.fire(id);
    }
    this.#wait(id, once);
  }

  cancel(): void {
    if (this.#sent > 0) this.#quiet = this.#field.now() + this.#field.delay() + ANSWER_MS;
    this.#sent = 0;
    this.waiting.value = undefined;
    this.#stop();
  }

  /** Another target, or none, is not the one that was meant. */
  aimed(): void {
    if (this.waiting.value !== undefined && this.#field.target() !== this.#target) this.cancel();
  }

  /** The server told of a new cooldown; `paid` if mana went with it. */
  started(seconds: number, paid: boolean): void {
    this.#last = undefined;
    if (this.waiting.value === undefined) return;
    if (this.#sent === 0) return this.#plan();
    const stats = this.#field.stats();
    const swing = ticks(stats.get(Stat.WEAPON_SPEED) ?? 0);
    const shot = this.waiting.value === 0 && ticks(stats.get(Stat.RANGED_SPEED) ?? 0) === swing;
    if (!this.#field.fighting() || paid || shot || ticks(seconds) !== swing || ++this.#swings > SWINGS) return this.cancel();
    this.#plan();
  }

  /** The server says that it was too early. Returns whether that needs no telling. */
  early(): boolean {
    if (this.waiting.value === undefined) {
      const last = this.#last;
      this.#last = undefined;
      if (!last) return this.#field.now() < this.#quiet;
      if (this.#field.now() - last.at > 1000) return false;
      this.#wait(last.id, last.once);
      return true;
    }
    if (this.#field.fighting() && !this.#once) return true; // The next try is on its way.
    if (++this.#early > EARLY) {
      this.cancel();
      return false;
    }
    this.#plan();
    return true;
  }

  #ready(): number {
    const { since, seconds } = this.#field.cooldown() ?? { since: -Infinity, seconds: 0 };
    return since + seconds * 1000;
  }

  #wait(id: number, once: boolean): void {
    [this.#once, this.#target, this.#swings, this.#early] = [once, this.#field.target(), 0, 0];
    this.waiting.value = id;
    this.#plan();
  }

  #plan(): void {
    this.#stop();
    this.#sent = 0;
    const now = this.#field.now();
    const left = this.#ready() - now;
    const swings = this.#field.fighting();
    // While striking, the press must be there before the swing that comes the moment the time is over.
    const first = left <= 0 ? TICK_MS : swings ? Math.max(0, left - this.#field.delay() - MIDDLE_MS) : left;
    const tries = swings && !this.#once ? TRIES : 1;
    for (let at = 0; at < tries; at += 1) this.#timers.push(this.#field.later(() => this.#send(), first + at * AGAIN_MS));
    // No answer: the server said in words why not, or there is nothing to say.
    this.#timers.push(this.#field.later(() => this.cancel(), first + tries * AGAIN_MS + this.#field.delay() + ANSWER_MS));
  }

  #send(): void {
    const id = this.waiting.value;
    if (id === undefined) return;
    this.#sent += 1;
    this.#field.fire(id);
  }

  #stop(): void {
    for (const stop of this.#timers.splice(0)) stop();
  }
}
