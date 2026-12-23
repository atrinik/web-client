import { Flag, onShelf, Type, type Item } from './items.ts';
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
  place(14, 'Light', 74), place(16, 'Skill item', 52),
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
    return this.#own.filter((item) => types.includes(item.type) && !(item.flags & Flag.WORN) && (item.type !== Type.CONTAINER || item.subtype === QUIVER));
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

  /** What to use, in order, to put an item into a place. With two rings on, the server would always replace the right one. */
  steps(at: Place, item: Item): Item[] {
    const [left, right] = [this.in(LEFT_RING), this.in(RIGHT_RING)];
    if (at !== LEFT_RING || !left || !right) return [item];
    // One that cannot be taken off stays; then the server says so, and the right ring must stay too.
    return left.flags & (Flag.CURSED | Flag.DAMNED) ? [left] : [left, item];
  }
}
