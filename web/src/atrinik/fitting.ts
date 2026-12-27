import { computed, signal } from '@preact/signals';
import { Slot, type Item, type ItemDetails } from '@atrinik/play-protocol';
import { bodyOf } from '../assets/figures.ts';
import type { Thing } from '../play/inventory.ts';
import type { Trial } from '../play/trade.ts';
import { Dyes, takesDye, type Own } from './dyes.ts';
import { dyeName } from './facts.ts';
import { uncovered, wearing, type Wearer } from './models.ts';

/** What shows most on somebody, from the front. A dye begins there. */
const LARGE: readonly Slot[] = [Slot.BODY, Slot.CLOAK, Slot.LEGS, Slot.FEET, Slot.SHIELD];

/** What trying on needs from around it. */
export interface Mirror {
  carried(): readonly Own[];
  /** What the server has said about an item as it is now. */
  details(item: Item): ItemDetails | undefined;
  readonly look: Wearer;
}

/** Shows what somebody offers on the player's own figure, before anything is paid. It asks for nothing but what a look at an item tells. */
export class Fitting {
  readonly #mirror: Mirror;
  /** The offered dye that is looked at. What it is tried on stays the same when the player goes on to another. */
  readonly #pot = signal<Own | undefined>(undefined);
  readonly #dyes: Dyes;
  /** The thing that the player has chosen, and not the page. */
  #picked: number | undefined;
  /** What the window gets to choose from. */
  readonly #choice: NonNullable<Trial['dyes']>;
  /** One for each item, so that what it shows is the same object while nothing changes. */
  readonly #trials = new WeakMap<Item, Trial>();

  constructor(mirror: Mirror) {
    this.#mirror = mirror;
    this.#dyes = new Dyes({
      now: () => 0, details: (item) => mirror.details(item), get look() { return mirror.look; }, note: () => undefined,
      carried: () => [...mirror.carried(), ...(this.#pot.value ? [this.#pot.value] : [])],
      // It is only a look: nothing here can use up anything.
      dye: () => false,
    });
    const dyes = this.#dyes;
    this.#choice = {
      get items() { return dyes.items; }, get item() { return dyes.item; }, get areas() { return dyes.areas; }, get area() { return dyes.area; },
      useItem: (id) => {
        this.#picked = id;
        dyes.useItem(id);
      },
      useArea: (number) => {
        // Whoever chooses a part means the thing, too.
        this.#picked = dyes.item?.thing.id;
        dyes.useArea(number);
      },
      lit: (area) => dyes.lit(area),
    };
  }

  /** Nothing if this cannot be seen on the character, or nobody knows yet. */
  of(item: Item, thing: Thing): Trial | undefined {
    const { look: who } = this.#mirror;
    if (!bodyOf(who.animation, who.gear?.chosen, who.choices)) return undefined;
    if (!item.dye && !uncovered(who, this.#mirror.details(item)?.look)) return undefined;
    let trial = this.#trials.get(item);
    if (!trial) this.#trials.set(item, (trial = item.dye ? this.#dye({ item, thing }) : this.#clothes(item)));
    return trial;
  }

  #clothes(item: Item): Trial {
    const mirror = this.#mirror;
    const look = () => mirror.details(item)?.look;
    const [now, then] = [computed(() => uncovered(mirror.look, look())), computed(() => wearing(mirror.look, look()))];
    return {
      caption: 'With it', note: !item.identified ? 'It is not identified, and may look different once it is.' : item.isMagical ? 'It is magical. How that looks shows only once you wear it.' : '',
      get now() { return now.value; }, get then() { return then.value; }, study: () => undefined,
    };
  }

  #dye(pot: Own): Trial {
    const dyes = this.#dyes;
    return {
      caption: `With ${dyeName(pot.item.dye!.name)}`, note: '', dyes: this.#choice, get now() { return dyes.now; },
      // Never the colour of the dye that was looked at before.
      get then() { return dyes.pot?.thing.id === pot.item.id ? dyes.then : undefined; },
      study: () => {
        if (this.#pot.peek() !== pot) this.#pot.value = pot;
        if (dyes.pot?.thing.id !== pot.item.id) dyes.usePot(pot.item.id);
        // What shows is looked up first, and then those that it may begin on.
        dyes.item?.thing.study?.();
        const things = this.#ranked();
        for (const { thing } of things) thing.study?.();
        this.#choose(things);
      },
    };
  }

  /** What the player could wear, beginning with what is worn and shows most. */
  #ranked(): readonly Own[] {
    const rank = ({ item: { worn, fits } }: Own) => {
      const size = LARGE.indexOf(fits);
      return (worn ? 0 : 100) + (size < 0 ? LARGE.length : size);
    };
    const wearable = new Set(this.#dyes.items.map(({ thing }) => thing.id));
    return this.#mirror.carried().filter(({ item }) => wearable.has(item.id)).sort((one, other) => rank(one) - rank(other));
  }

  /** Until the player chooses, the dye is on the first thing that is known to take it, and on its first part that does. */
  #choose(things: readonly Own[]): void {
    const dyes = this.#dyes;
    const able = new Set(dyes.items.filter(({ why }) => why === '').map(({ thing }) => thing.id));
    const shown = dyes.item?.thing.id;
    // What shows stays while it is asked about again, unless something before it is known to take the dye.
    const wanted = this.#picked !== undefined && able.has(this.#picked) ? this.#picked
      : things.find(({ item }) => able.has(item.id) && (item.id === shown || takesDye(this.#mirror.details(item))))?.item.id;
    if (wanted !== undefined) dyes.useItem(wanted);
    const first = !dyes.area && dyes.item?.why === '' ? dyes.areas?.find(({ why }) => why === '') : undefined;
    if (first) dyes.useArea(first.number);
  }
}
