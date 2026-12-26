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
  }

  /** Nothing if this cannot be seen on the character, or nobody knows yet. */
  of(item: Item, thing: Thing): Trial | undefined {
    const { look: who } = this.#mirror;
    if (!bodyOf(who.animation)) return undefined;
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
      caption: 'With it', note: item.identified ? '' : 'It is not identified, and may look different once it is.',
      get now() { return now.value; }, get then() { return then.value; }, study: () => undefined,
    };
  }

  #dye(pot: Own): Trial {
    const dyes = this.#dyes;
    return {
      caption: `With ${dyeName(pot.item.dye!.name)}`, note: '', dyes, get now() { return dyes.now; },
      // Never the colour of the dye that was looked at before.
      get then() { return dyes.pot?.thing.id === pot.item.id ? dyes.then : undefined; },
      study: () => {
        if (this.#pot.peek() !== pot) this.#pot.value = pot;
        if (dyes.pot?.thing.id !== pot.item.id) dyes.usePot(pot.item.id);
        dyes.study();
        this.#choose();
      },
    };
  }

  /** Begins with something that is worn, and with its first part that takes the dye. */
  #choose(): void {
    const dyes = this.#dyes;
    if (!dyes.item || dyes.item.why !== '') {
      const known = new Map(this.#mirror.carried().map(({ item }) => [item.id, item]));
      const rank = (id: number) => {
        const { worn, fits } = known.get(id)!;
        const size = LARGE.indexOf(fits);
        return (worn ? 0 : 100) + (size < 0 ? LARGE.length : size);
      };
      for (const { thing: { id }, why } of dyes.items.filter((one) => one.why === '').sort((one, other) => rank(one.thing.id) - rank(other.thing.id))) {
        const details = this.#mirror.details(known.get(id)!);
        // One after the other: what is worn counts first, also if the server tells of it later.
        if (!details) return;
        if (why === '' && takesDye(details)) {
          dyes.useItem(id);
          break;
        }
      }
    }
    const first = !dyes.area && dyes.item?.why === '' ? dyes.areas?.find(({ why }) => why === '') : undefined;
    if (first) dyes.useArea(first.number);
  }
}
