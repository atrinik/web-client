import { signal } from '@preact/signals';
import { Equipment, PLACES, type Change, type Place } from '../../play/equipment.ts';
import { Flag, type Item } from '../../play/items.ts';
import type { Stats } from '../../play/stats.ts';
import type { Items } from './items.ts';

/** How long the server may take; it does not say in a way to rely on that it refuses something. */
const PATIENCE_MS = 3000;
/** A second click within this time belongs to the first. */
const LEAST_MS = 500;

/** Puts one thing on or takes one off at a time, and waits for the server to do it. */
export class Dressing {
  /** What is being done. */
  readonly change = signal<Change | undefined>(undefined);
  /** The place where the last thing went, which the server decides: daggers to throw are no ammunition, and rings change sides. */
  readonly landed = signal<Place | undefined>(undefined);
  readonly #items: Items;
  readonly #stats: () => Stats;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(items: Items, stats: () => Stats) {
    this.#items = items;
    this.#stats = stats;
  }

  get equipment(): Equipment { return new Equipment(this.#items.own, this.#stats()); }

  putOn(at: Place, item: Item): void {
    const after = this.equipment.before(at, item);
    this.#start({ item, on: true, after, since: performance.now() }, after ?? item);
  }

  takeOff(item: Item): void { this.#start({ item, on: false, after: undefined, since: performance.now() }, item); }

  #start(change: Change, first: Item): void {
    if (this.change.value) return;
    this.landed.value = undefined;
    this.change.value = change;
    this.#end(PATIENCE_MS);
    this.#items.apply(first);
  }

  #end(ms: number): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => (this.change.value = undefined), ms);
  }

  /** Items or places have changed. */
  moved(): void {
    const change = this.change.value;
    if (!change || this.landed.value) return;
    const { item, on, after, since } = change;
    const worn = (one: Item) => ((this.#items.get(one.id)?.flags ?? 0) & Flag.WORN) !== 0;
    if (after) {
      if (worn(after)) return;
      this.change.value = { ...change, after: undefined };
      this.#items.apply(item);
      return;
    }
    // One of a pile gets a number of its own when it is put on.
    if (on && (this.#items.get(item.id)?.count ?? 0) < item.count) return this.#over(since);
    const { equipment } = this;
    const place = PLACES.find((one) => equipment.in(one)?.id === item.id);
    if (on ? !place : place || worn(item)) return;
    this.landed.value = place;
    this.#over(since);
  }

  #over(since: number): void { this.#end(Math.max(0, since + LEAST_MS - performance.now())); }

  stop(): void { clearTimeout(this.#timer); }
}
