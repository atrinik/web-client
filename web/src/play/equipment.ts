import { signal } from '@preact/signals';
import { Flag, isPen, onShelf, Type, type Item, type Items } from '../classic/play/items.ts';
import { Stat, type Stats } from './stats.ts';

/** A place on the body, by the STATS number that names the item in it. */
export interface Place {
  readonly stat: number;
  readonly name: string;
  readonly types: readonly number[];
}

/** The kind of container that holds ammunition. */
const QUIVER = 3;

const place = (at: number, name: string, ...types: number[]): Place => ({ stat: Stat.EQUIPMENT + at, name, types });
const RIGHT_RING = place(5, 'Right ring', 70);
const LEFT_RING = place(15, 'Left ring', 70);
const WEAPON = place(2, 'Weapon', 15);
const SHIELD = place(3, 'Shield', 33);
const AMMUNITION = place(0, 'Ammunition', 13, Type.CONTAINER);
/** Things to throw go here; only the server knows them from arrows. A spell or skill made ready is here too. */
const RANGED = place(13, 'Ranged', 3, 13, 14, 109);

/** In three columns, roughly as on a body that faces the player. */
export const PLACES: readonly Place[] = [
  place(1, 'Amulet', 39), place(6, 'Helm', 34), place(11, 'Cloak', 87),
  WEAPON, place(7, 'Armour', 16), SHIELD,
  place(12, 'Bracers', 104), place(8, 'Belt', 113), place(4, 'Gauntlets', 100),
  RIGHT_RING, place(9, 'Trousers', 35), LEFT_RING,
  RANGED, place(10, 'Boots', 99), AMMUNITION,
  place(14, 'Light', 74), place(16, 'Skill item', Type.SKILL_ITEM),
];

export class Equipment {
  readonly #own: readonly Item[];
  readonly #stats: Stats;

  constructor(own: readonly Item[], stats: Stats) {
    this.#own = own;
    this.#stats = stats;
  }

  /** The item in a place. The server may name one that has just gone. */
  in({ stat }: Place): Item | undefined {
    const id = this.#stats.get(stat) ?? 0;
    return id === 0 ? undefined : this.#own.find((item) => item.id === id);
  }

  /** What the player carries and could put there. */
  fitting({ types }: Place): Item[] {
    return this.#own.filter((item) => types.includes(item.type) && !(item.flags & Flag.WORN) && (item.type !== Type.CONTAINER || item.subtype === QUIVER) && !isPen(item));
  }

  /** Things in use that have no place, such as talismans and bags. */
  get others(): Item[] {
    const placed = new Set(PLACES.map(({ stat }) => this.#stats.get(stat)));
    return this.#own.filter((item) => item.flags & Flag.WORN && onShelf('all', item) && !placed.has(item.id));
  }

  /** The two-handed item because of which the shield gives nothing. The server does not tell the player. */
  hinders(at: Place): Item | undefined {
    if (at !== SHIELD || !this.in(SHIELD)) return undefined;
    return [WEAPON, RANGED].map((one) => this.in(one)).find((item) => item && item.flags & Flag.TWO_HANDED);
  }

  /** What has to come off first: with two rings on, the server would always replace the right one. */
  before(at: Place, item: Item): Item | undefined {
    if (at !== LEFT_RING || !this.in(RIGHT_RING)) return undefined;
    // Refused for sure. Asking for the item alone changes nothing, and the server says why. What is refused for the level
    // of a skill, or before it is identified, cannot be told beforehand: then the left ring is off, or the right one replaced.
    if (item.flags & Flag.UNPAID || item.level > (this.#stats.get(Stat.LEVEL) ?? Infinity)) return undefined;
    return this.in(LEFT_RING);
  }
}

interface Change {
  readonly item: Item;
  readonly on: boolean;
  /** Has to be off before the item is asked for. */
  readonly after: Item | undefined;
  readonly since: number;
}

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
