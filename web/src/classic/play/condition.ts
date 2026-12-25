import type { Rules } from '../../assets/rules.ts';
import type { Amount, Condition as AnyCondition, Growth, Section } from '../../play/condition.ts';
import { progress, PROTECTIONS, Stat, type Stats } from '../../play/stats.ts';

const ABILITIES = [['Strength', Stat.STRENGTH], ['Dexterity', Stat.DEXTERITY], ['Constitution', Stat.CONSTITUTION], ['Intelligence', Stat.INTELLIGENCE], ['Power', Stat.POWER]] as const;
const FIGHTING = [['Weapon class', Stat.WEAPON_CLASS], ['Damage', Stat.DAMAGE], ['Armour class', Stat.ARMOUR_CLASS], ['Ranged class', Stat.RANGED_CLASS], ['Ranged damage', Stat.RANGED_DAMAGE]] as const;

/** How the character is, by the values that Classic sends. */
export class Condition implements AnyCondition {
  readonly #stats: () => Stats;
  readonly #rules: Rules | undefined;

  constructor(stats: () => Stats, rules: Rules | undefined) { [this.#stats, this.#rules] = [stats, rules]; }

  #stat(id: number): number { return this.#stats().get(id) ?? 0; }

  get level(): number { return this.#stat(Stat.LEVEL); }
  get health(): Amount { return { now: this.#stat(Stat.HEALTH), most: this.#stat(Stat.MAX_HEALTH) }; }
  get mana(): Amount { return { now: this.#stat(Stat.MANA), most: this.#stat(Stat.MAX_MANA) }; }
  get growth(): Growth { return progress(this.level, this.#stat(Stat.EXPERIENCE), this.#rules?.levels ?? []); }

  sections(): readonly Section[] {
    const stats = this.#stats();
    const rows = (all: readonly (readonly [string, number])[]) => all.map(([name, id]) => ({ name, value: `${stats.get(id) ?? '–'}` }));
    const speed = stats.get(Stat.WEAPON_SPEED);
    return [
      { title: '', rows: rows(ABILITIES) },
      { title: 'Fighting', rows: [...rows(FIGHTING), ...(speed === undefined ? [] : [{ name: 'Time per swing', value: `${speed.toFixed(2)} s` }])] },
      { title: 'Protections', rows: Array.from({ length: PROTECTIONS }, (_, at) => ({ name: this.#rules?.protections[at] ?? `${at}`, value: `${this.#stat(Stat.PROTECTION + at)} %` })) },
      { title: 'Experience', rows: [{ name: 'In all', value: this.#stat(Stat.EXPERIENCE).toLocaleString() }] },
    ];
  }
}
