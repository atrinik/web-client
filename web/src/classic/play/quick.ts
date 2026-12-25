import type { Rules } from '../../assets/rules.ts';
import { aim, called, facts, Flag, hindered, isUsable, price, Type, verb, type Item } from '../../play/items.ts';
import type { Craft, Crafts as AnyCrafts, Filled, Quick, QuickSlots, Shooting as AnyShooting } from '../../play/quick.ts';
import { progress, Stat, type Stats } from '../../play/stats.ts';
import type { Firing } from './firing.ts';
import type { Items } from './items.ts';

/** What the quick slots, the spells and shooting show of a game of Classic. */
export interface Hands {
  readonly items: Items;
  readonly firing: Firing;
  readonly stats: () => Stats;
  readonly rules: Rules | undefined;
  /** Uses an item from a quick slot. */
  quick(item: Item): void;
  /** Whether that casts or shoots. */
  fires(item: Item): boolean;
  /** What is ready to shoot, or 0. */
  ranged(): number;
}

const itself = ({ id }: Item): Quick => ({ kind: 'item', id });

export class Slots implements QuickSlots {
  readonly #hands: Hands;
  constructor(hands: Hands) { this.#hands = hands; }

  get row(): QuickSlots['row'] { return this.#hands.items.row; }

  in(slot: number): Filled | undefined {
    const { items, firing, stats } = this.#hands;
    const item = items.inSlot(slot);
    if (!item) return undefined;
    const isAction = this.#hands.fires(item);
    return {
      what: itself(item), face: item.face, called: called(item), count: item.count,
      isUsed: (item.flags & Flag.WORN) !== 0, isBad: (item.flags & (Flag.CURSED | Flag.DAMNED | Flag.UNPAID)) !== 0,
      verb: isAction && item.type !== Type.SKILL && item.type !== Type.SPELL ? 'Fire' : verb(item), problem: hindered(item, stats()), isAction, waits: firing.waiting.value === item.id,
    };
  }

  press(slot: number): void {
    const item = this.#hands.items.inSlot(slot);
    if (item) this.#hands.quick(item);
  }

  put(slot: number, { id }: Quick, from?: number): void { this.#hands.items.put(slot, id, from); }

  empty(slot: number): void { this.#hands.items.assign(slot); }
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export class Crafts implements AnyCrafts {
  readonly tabs = [{ id: 'spells', name: 'Spells', none: 'You know no spells yet. Spell books teach them.' }, { id: 'skills', name: 'Skills', none: 'You have no skills yet.' }];
  readonly #hands: Hands;
  constructor(hands: Hands) { this.#hands = hands; }

  lists(tab: string): ReturnType<AnyCrafts['lists']> {
    const of = (type: number) => this.#hands.items.own.filter((one) => one.type === type).sort((a, b) => a.name.localeCompare(b.name));
    if (tab === 'spells') return [{ label: 'Spells', crafts: of(Type.SPELL).map((item) => this.#craft(item)) }];
    const skills = of(Type.SKILL);
    if (skills.length === 0) return [];
    return [
      { title: 'To use', label: 'Skills to use', crafts: skills.filter(isUsable).map((item) => this.#craft(item)) },
      { title: 'At work by themselves', label: 'Skills at work by themselves', crafts: skills.filter((item) => !isUsable(item)).map((item) => this.#craft(item)) },
    ];
  }

  #craft(item: Item): Craft {
    const { items, firing, rules } = this.#hands;
    const [stats, isSpell] = [this.#hands.stats(), item.type === Type.SPELL];
    const { gained, needed } = progress(item.level, item.experience, rules?.levels ?? []);
    return {
      what: isUsable(item) ? itself(item) : undefined, id: item.id, face: item.face, name: capital(item.name), called: called(item), text: item.text,
      note: isSpell ? `${price(item, stats)} mana` : item.level > 0 ? `level ${item.level}` : '',
      about: isSpell && item.path !== 0 ? rules?.paths[31 - Math.clz32(item.path)] ?? '' : '',
      // The server keeps some skills at level 0, which cannot grow.
      growth: !isSpell && item.level > 0 && needed > 0 ? { gained, needed } : undefined,
      facts: isSpell ? [aim(item)].filter(Boolean) : facts(item), verb: verb(item), problem: hindered(item, stats), waits: firing.waiting.value === item.id,
      use: () => items.use(item),
    };
  }
}

export class Shooting implements AnyShooting {
  readonly #hands: Hands;
  constructor(hands: Hands) { this.#hands = hands; }

  get isReady(): boolean { return this.#hands.ranged() !== 0 || (this.#hands.stats().get(Stat.AMMUNITION) ?? 0) !== 0; }
  get waits(): boolean { return this.#hands.firing.waiting.value !== undefined && this.#hands.firing.waiting.value === this.#hands.ranged(); }
  shoot(): void { this.#hands.firing.press(this.#hands.ranged()); }
  cancel(): boolean {
    const { firing } = this.#hands;
    const waited = firing.waiting.value !== undefined;
    if (waited) firing.cancel();
    return waited;
  }
}
