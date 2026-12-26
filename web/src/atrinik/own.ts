import { batch, computed, signal, type ReadonlySignal } from '@preact/signals';
import { Effect_Kind, type Effect as ToldEffect, type Own as Told, type Progress, type Skill, type Vitals } from '@atrinik/play-protocol';
import type { Amount, Condition, Growth, Row, Section } from '../play/condition.ts';
import type { Effect } from '../play/effects.ts';
import type { Reach } from './hands.ts';

/** What this needs from around it. */
export interface Holder {
  now(): number;
  /** The number of a picture, once there are any. */
  face(image: string): number | undefined;
  note(text: string): void;
  /** Tells of a new level, in large words. */
  announce(text: string): void;
}

const ABILITIES = [['strength', 'Strength'], ['dexterity', 'Dexterity'], ['constitution', 'Constitution'], ['intelligence', 'Intelligence'], ['power', 'Power']] as const;
const percent = (value: number): string => `${value} %`;
const FIGHTING: readonly (readonly [fact: string, name: string, words?: (value: number) => string])[] = [
  ['damage', 'Damage'], ['hit_bonus', 'To hit'], ['armor_class', 'Armour class'], ['block', 'Block'], ['absorb_percent', 'Absorbs', percent], ['attack_delay_seconds', 'Time per strike', (value) => `${value} s`],
];
const NOTHING: Amount = { now: 0, most: 0 };
const title = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1).replaceAll('_', ' ');

/** Numbers of experience are far below what a number of the page can count exactly. */
const growthOf = ({ experience, levelFrom, nextLevel }: Progress): Growth =>
  (nextLevel > levelFrom ? { gained: Number(experience > levelFrom ? experience - levelFrom : 0n), needed: Number(nextLevel - levelFrom) } : { gained: 0, needed: 0 });

/** The state of the player's own character, as `spec/play.md` has it under "The own state". */
export class Own implements Condition {
  /** What works on the character, in the order in which it came. */
  readonly now: ReadonlySignal<readonly Effect[]> = computed(() => [...this.#effects.value.values()].map(({ image, ...effect }) => ({ ...effect, face: image === '' ? undefined : this.#holder.face(image) })));
  readonly #effects = signal<ReadonlyMap<string, Omit<Effect, 'face'> & { readonly image: string }>>(new Map());
  readonly #vitals = signal<Vitals | undefined>(undefined);
  readonly #progress = signal<Progress | undefined>(undefined);
  readonly #skills = signal<ReadonlyMap<number, Skill>>(new Map());
  /** In thousandths. */
  readonly #facts = signal<ReadonlyMap<string, number>>(new Map());
  readonly #holder: Holder;

  constructor(holder: Holder) { this.#holder = holder; }

  receive({ isStart, vitals, progress, skills, effects, effectsGone, facts }: Told): void {
    const before = isStart ? undefined : this.#progress.value;
    const known = isStart ? new Map<number, Skill>() : new Map(this.#skills.value);
    const grown = isStart ? [] : skills.filter(({ id, progress }) => (known.get(id)?.progress?.level ?? Infinity) < progress!.level);
    for (const skill of skills) known.set(skill.id, skill);
    batch(() => {
      if (vitals) this.#vitals.value = vitals;
      if (progress) this.#progress.value = progress;
      if (isStart || skills.length > 0) this.#skills.value = known;
      if (isStart || facts.length > 0) {
        this.#facts.value = new Map([...(isStart ? [] : this.#facts.value), ...facts.flatMap(({ name, value }) => (value.case === 'number' ? [[name, value.value] as const] : []))]);
      }
      if (isStart || effects.length + effectsGone.length > 0) this.#affect(isStart, effects, effectsGone);
      if (progress && before) this.#tell(before, progress);
      for (const { name, progress } of grown) this.#holder.note(`Your skill ${name} is level ${progress!.level} now.`);
    });
  }

  #affect(isStart: boolean, news: readonly ToldEffect[], gone: readonly number[]): void {
    const all = new Map(isStart ? [] : this.#effects.value);
    for (const id of gone) all.delete(`${id}`);
    for (const { id, kind, name, description, image, seconds, isHarmful } of news) all.set(`${id}`, {
      key: `${id}`, image, name: title(name), text: description,
      ends: seconds === 0 ? undefined : this.#holder.now() + seconds * 1000, isHarmful: isHarmful || kind === Effect_Kind.WEAKNESS || kind === Effect_Kind.POISON,
    });
    this.#effects.value = all;
  }

  #tell(before: Progress, { level, experience }: Progress): void {
    const gained = experience - before.experience;
    if (gained > 0n) this.#holder.note(`You learn from this: ${gained.toLocaleString('en')} experience.`);
    if (level <= before.level) return;
    this.#holder.note(`You have reached level ${level}.`);
    this.#holder.announce(`Level ${level}`);
  }

  get level(): number { return this.#progress.value?.level ?? 0; }
  get health(): Amount { return this.#vitals.value ? { now: this.#vitals.value.health, most: this.#vitals.value.maxHealth } : NOTHING; }
  /** The health as it shows above the head; nothing before the server has told it. */
  get percent(): number | undefined { return this.#vitals.value && Math.ceil((100 * this.#vitals.value.health) / Math.max(1, this.#vitals.value.maxHealth)); }
  get mana(): Amount { return this.#vitals.value ? { now: this.#vitals.value.mana, most: this.#vitals.value.maxMana } : NOTHING; }
  /** What the character is trained in. */
  get skills(): Reach['skills'] { return [...this.#skills.value.values()].map(({ id, name, image, progress }) => ({ id, name, image, level: progress!.level, growth: growthOf(progress!) })); }
  get growth(): Growth { return this.#progress.value ? growthOf(this.#progress.value) : { gained: 0, needed: 0 }; }

  sections(): readonly Section[] {
    const facts = this.#facts.value;
    const value = (name: string): number => (facts.get(name) ?? 0) / 1000;
    const shown = (number: number): string => number.toLocaleString('en', { maximumFractionDigits: 2 });
    /** Those of a kind that are anything. */
    const all = (kind: string): Row[] => [...facts].flatMap(([name, number]) => (name.startsWith(`${kind}.`) && number !== 0 ? [{ name: title(name.slice(kind.length + 1)), value: percent(number / 1000) }] : []));
    const protections = all('protection');
    return [
      { title: '', rows: ABILITIES.map(([fact, name]) => ({ name, value: shown(value(fact)) })) },
      { title: 'Fighting', rows: FIGHTING.map(([fact, name, words = shown]) => ({ name, value: words(value(fact)) })) },
      { title: 'What your strikes are', rows: all('attack') },
      { title: 'Protections', rows: protections.length > 0 ? protections : [{ name: 'None', value: '' }] },
      {
        title: 'Skills', isWide: true, rows: [...this.#skills.value.values()].sort((a, b) => Number(b.progress!.experience - a.progress!.experience) || a.name.localeCompare(b.name, 'en'))
          .map(({ name, progress }) => ({ name: title(name), value: `level ${progress!.level}`, growth: growthOf(progress!) })),
      },
      { title: 'Experience', rows: [{ name: 'In all', value: (this.#progress.value?.experience ?? 0n).toLocaleString('en') }] },
    ].filter(({ rows }) => rows.length > 0);
  }
}
