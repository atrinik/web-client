import { computed } from '@preact/signals';
import { called, facts, Flag, GROUND, kilograms, onShelf, sorted, Type, verb, waits, weigh, type Item, type Shelf as Kind } from '../../play/items.ts';
import type { Deed, Inventory as Shown, Outfit, Pile, Place, Shelf, Thing } from '../../play/inventory.ts';
import { Stat, type Stats } from '../../play/stats.ts';
import type { Dressing } from './dressing.ts';
import { PLACES, type Place as Slot } from './equipment.ts';
import type { Items } from './items.ts';

const TABS = [{ id: 'all', name: 'All' }, { id: 'worn', name: 'Worn' }, { id: 'food', name: 'Food' }, { id: 'magic', name: 'Magic' }];
const placeOf = (slot: Slot): Place => ({ id: slot.stat, name: slot.name, slot: slot.slot });
const SHOWN = PLACES.map(placeOf);
const slotOf = (place: Place): Slot => PLACES.find(({ stat }) => stat === place.id)!;

/** Classic's items as the windows show them. */
export class Inventory implements Shown {
  readonly tabs = TABS;
  readonly sorts = true;
  readonly outfit: Outfit;
  readonly #items: Items;
  readonly #stats: () => Stats;
  readonly #takeAll: () => void;

  constructor(items: Items, dressing: Dressing, stats: () => Stats, takeAll: () => void) {
    [this.#items, this.#stats, this.#takeAll] = [items, stats, takeAll];
    const thing = (item: Item | undefined) => item && this.#thing(item, () => this.#carried(item));
    const landed = { get value() { return dressing.landed.value && placeOf(dressing.landed.value); }, set value(place) { dressing.landed.value = place && slotOf(place); } };
    this.outfit = {
      places: SHOWN,
      in: (place) => thing(dressing.equipment.in(slotOf(place))),
      fitting: (place) => dressing.equipment.fitting(slotOf(place)).map((item) => thing(item)!),
      get others() { return dressing.equipment.others.map((item) => thing(item)!); },
      get: (id) => thing(items.get(id)),
      hinders: (place) => thing(dressing.equipment.hinders(slotOf(place))),
      deeds: ({ id }, place) => {
        const item = items.get(id);
        if (!item) return [];
        const fits = place && dressing.equipment.fitting(slotOf(place)).some((one) => one.id === id);
        const run = () => {
          if (fits) dressing.putOn(slotOf(place), item);
          else if (item.flags & Flag.WORN && item.type !== Type.CONTAINER) dressing.takeOff(item);
          else items.use(item);
        };
        return [{ label: waits(item) ? 'Put away' : verb(item, items.open?.id === id), run }, ...(waits(item) ? [] : [this.#examine(item)])];
      },
      change: computed(() => dressing.change.value?.item.id),
      landed: landed as Outfit['landed'],
    };
  }

  shelves(tab: string, byKind: boolean): readonly Shelf[] {
    const some = this.#items.own.filter((item) => onShelf(tab as Kind, item));
    return [{ id: tab, name: '', things: (byKind ? sorted(some) : some).map((item) => this.#thing(item, () => this.#carried(item))) }];
  }

  get load(): Shown['load'] {
    const [grams, limit] = [weigh(this.#items.own), this.#stats().get(Stat.WEIGHT_LIMIT)];
    return { text: `Carrying ${kilograms(grams)}${limit ? ` of ${kilograms(limit)}` : ''}`, isTooMuch: false };
  }

  near(): readonly Pile[] {
    const items = this.#items;
    const [open, ground, { next, previous }] = [items.open, items.in(GROUND), items.now.value];
    const things = (some: readonly Item[]) => some.map((item) => this.#thing(item, () => this.#lying(item)));
    const inside = open ? items.in(open.id) : [];
    return [
      ...(open ? [{
        id: `${open.id}`, title: open.name, things: things(inside), isGround: false, close: () => items.use(open),
        deeds: inside.length > 1 ? [{ label: 'Take all', run: () => inside.forEach((item) => items.take(item)) }] : [],
      }] : []),
      ...(ground.length > 0 ? [{
        id: 'ground', title: 'On the ground', things: things(ground), isGround: true,
        deeds: [
          ...(ground.length > 1 ? [{ label: 'Take all', title: 'Take everything here (G)', run: this.#takeAll }] : []),
          ...(previous ? [{ label: 'Earlier', run: () => items.page(false) }] : []),
          ...(next ? [{ label: 'More', run: () => items.page(true) }] : []),
        ],
      }] : []),
    ];
  }

  #thing(item: Item, deeds: () => readonly Deed[]): Thing {
    const { id, face, name, count, flags, text } = item;
    return {
      id, face, name, count, text, deeds, called: called(item), facts: item.type === Type.SPELL ? [] : facts(item),
      isUsed: (flags & Flag.WORN) !== 0, isBad: (flags & (Flag.CURSED | Flag.DAMNED | Flag.UNPAID)) !== 0,
      curse: flags & Flag.DAMNED ? 'damned' : flags & Flag.CURSED ? 'cursed' : '',
    };
  }

  #examine(item: Item): Deed { return { label: 'Examine', run: () => this.#items.examine(item) }; }

  /** Everything to do with something the player carries. */
  #carried(item: Item): readonly Deed[] {
    const items = this.#items;
    const [open, isLocked, isMarked] = [items.open, (item.flags & Flag.LOCKED) !== 0, items.marked.value === item.id];
    return [
      { id: 'use', label: verb(item, open?.id === item.id), run: () => items.use(item) },
      this.#examine(item),
      { id: 'lock', label: isLocked ? 'Unlock' : 'Lock', title: 'A locked item cannot be dropped by mistake', pressed: isLocked, run: () => items.lock(item) },
      { id: 'mark', label: isMarked ? 'Unmark' : 'Mark', title: 'Some scrolls and tools work on the marked item', pressed: isMarked, run: () => items.mark(item) },
      { label: 'Drop', counts: true, run: (count) => items.move(item, GROUND, count) },
      ...(open && open.id !== item.id ? [{ label: `Put into ${open.name}`, counts: true, run: (count: number) => items.move(item, open.id, count) }] : []),
    ];
  }

  #lying(item: Item): readonly Deed[] {
    const items = this.#items;
    return [
      { label: 'Take', counts: true, run: (count) => items.take(item, count) },
      ...(item.place === GROUND ? [{ id: 'use', label: items.open?.id === item.id ? 'Close' : 'Use', run: () => items.use(item) }] : []),
      this.#examine(item),
    ];
  }
}
