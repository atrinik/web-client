import { batch, signal } from '@preact/signals';
import { MAXIMUM_QUICK_SLOTS, Refused_Reason as Reason, Slot, Spell_Aim, type ClientMessage, type Item, type Own as Told, type QuickSlot, type Spell } from '@atrinik/play-protocol';
import type { Growth } from '../play/condition.ts';
import type { Deed, Thing } from '../play/inventory.ts';
import { plain } from '../play/markup.ts';
import type { Cooldown } from '../play/play.ts';
import { isSame, type Craft, type Crafts, type Filled, type Quick, type QuickSlots, type Shooting } from '../play/quick.ts';
import { spellFacts } from './facts.ts';
import type { Wanted } from './standstill.ts';
import { shotRefusal } from './words.ts';

type Sent = Extract<ClientMessage['message'], { case: 'shoot' | 'cast' | 'setQuickSlot' }>;
/** A request of these, without the number. */
export type Handled = { [One in Sent['case']]: { case: One; value: Omit<Extract<Sent, { case: One }>['value'], '$typeName' | '$unknown' | 'request'> } }[Sent['case']];
type Aim = Extract<Handled, { case: 'shoot' }>['value']['at'];

/** What this needs from around it. */
export interface Reach {
  now(): number;
  /** Sends a request with the next number, which it returns. */
  ask(message: Handled): number;
  /** The enemy that the player has chosen, if it is in sight, and whether the server has been told of it. */
  readonly enemy: { readonly id: number; readonly isTold: boolean } | undefined;
  /** Where the character looks, as the server counts it. */
  readonly facing: number;
  readonly mana: number;
  readonly skills: readonly { readonly id: number; readonly name: string; readonly image: string; readonly level: number; readonly growth: Growth }[];
  /** Something that the player carries. */
  carried(id: number): { readonly item: Item; readonly thing: Thing } | undefined;
  /** What is worn there. */
  worn(slot: Slot): Item | undefined;
  /** The number of a picture, once there are any. */
  face(image: string): number | undefined;
  /** Tells why something did not work. */
  refuse(text: string): void;
}

/** What the player does once: a shot, or a spell by its number. */
type Action = { readonly case: 'shoot' } | { readonly case: 'cast'; readonly spell: number };
interface Asked { readonly action: Action; readonly at: Aim; readonly enemy: number | undefined; readonly since: number }

/** Of the server, in a second. */
const TICKS = 20;
/** So many shots and spells are under way to the server at most: one can wait there for its turn, and one takes its place. */
const MOST = 2;
/** The places among the requests that wait for an answer: these, and one for the quick slots. */
export const HAND_REQUESTS = MOST + 1;

const NOBODY: Aim = { case: undefined };
/** What a slot does with something. It never puts it away: that is for those who look at it. */
const deedOf = (thing: Thing): Deed | undefined => thing.deeds().find(({ id, isRash }) => id !== 'put' && !isRash);
interface Change { readonly slot: number; readonly what: Quick | undefined }
const isAlike = (one: Asked, { action, at, enemy }: Asked): boolean =>
  one.action.case === action.case && (action.case === 'shoot' || (one.action as typeof action).spell === action.spell) && one.enemy === enemy && one.at.case === at.case && one.at.value === at.value;

/** Shots, spells and quick slots. The server decides about all of it, `spec/play.md` says how under "Fighting". */
export class Hands implements Shooting, QuickSlots, Crafts {
  readonly tabs = [{ id: 'spells', name: 'Spells', none: 'You know no spells yet.' }, { id: 'skills', name: 'Skills', none: 'You have no skills yet.' }];
  readonly row = signal(0);
  /** All actions share it, strikes too. */
  readonly cooldown = signal<Cooldown | undefined>(undefined);
  readonly #spells = signal<ReadonlyMap<number, Spell>>(new Map());
  /** By their number, from 1. */
  readonly #slots = signal<ReadonlyMap<number, QuickSlot>>(new Map());
  /** The action that waits for its turn. */
  readonly #waiting = signal<Asked | undefined>(undefined);
  readonly #reach: Reach;
  /** Shots and spells without an answer. That can come after those to later requests. */
  readonly #asked = new Map<number, Asked>();
  /** What the player wanted since; only the last counts. */
  #next: Action | undefined;
  /** What goes into which slot, one after the other. */
  readonly #changes: Change[] = [];
  #changing: (Change & { readonly request: number }) | undefined;

  constructor(reach: Reach) { this.#reach = reach; }

  // What the server says.

  receive({ isStart, busyTicks, spells, spellsGone, quickSlots }: Pick<Told, 'isStart' | 'busyTicks' | 'spells' | 'spellsGone' | 'quickSlots'>): void {
    batch(() => {
      if (isStart || busyTicks > 0) this.cooldown.value = busyTicks > 0 ? { since: this.#reach.now(), seconds: busyTicks / TICKS } : undefined;
      if (isStart || spells.length + spellsGone.length > 0) {
        const known = new Map(isStart ? [] : this.#spells.value);
        for (const id of spellsGone) known.delete(id);
        for (const spell of spells) known.set(spell.id, spell);
        this.#spells.value = known;
      }
      if (isStart || quickSlots.length > 0) {
        const all = new Map(isStart ? [] : this.#slots.value);
        for (const one of quickSlots) {
          if (one.what.case === undefined && one.name === '' && one.image === '') all.delete(one.slot);
          else all.set(one.slot, one);
        }
        this.#slots.value = all;
      }
    });
  }

  /** The answer to a request. Returns whether it was one of these. */
  answered(request: number): boolean {
    if (this.#changing?.request === request) {
      this.#changing = undefined;
      this.#change();
      return true;
    }
    const asked = this.#asked.get(request);
    if (!asked) return false;
    this.#asked.delete(request);
    if (this.#waiting.value === asked) this.#waiting.value = undefined;
    const next = this.#next;
    this.#next = undefined;
    if (next) this.#act(next);
    return true;
  }

  denied(request: number, reason: Reason): boolean {
    const asked = this.#asked.get(request);
    const { action } = asked ?? {};
    const text = action ? shotRefusal(reason, action.case === 'cast' ? this.#spells.value.get(action.spell)?.name ?? 'this spell' : undefined)
      : this.#changing?.request === request ? 'That could not be put into the quick slot.' : '';
    if (!this.answered(request)) return false;
    if (text !== '') this.#reach.refuse(text);
    return true;
  }

  // Shots and spells.

  get isReady(): boolean { return this.#reach.worn(Slot.RANGED) !== undefined; }
  get waits(): boolean { return this.#waiting.value?.action.case === 'shoot'; }
  shoot(): void { this.#act({ case: 'shoot' }); }

  /** The character sits down. What waits to be sent would make it stand up again. */
  rest(): void { this.#next = undefined; }

  /** When the character has recovered from what it did last. */
  get #recovered(): number {
    const { since, seconds } = this.cooldown.value ?? { since: 0, seconds: 0 };
    return since + seconds * 1000;
  }
  get #isBusy(): boolean { return this.#reach.now() < this.#recovered; }

  get knowsSpells(): boolean { return this.#spells.value.size > 0; }
  /** The shots and spells that the server has not answered, the oldest first. */
  get wanted(): readonly Wanted[] {
    return [...this.#asked.values()].map(({ since, action }) => ({ since, recovered: this.#recovered, shoots: action.case === 'shoot' }));
  }

  /** At the enemy that the player has chosen, or else ahead. Whom a spell helps is settled by the server: the target if it is a player, and else the caster. */
  #aim(action: Action): Aim {
    if (action.case === 'cast' && this.#spells.value.get(action.spell)?.aim !== Spell_Aim.LINE) return NOBODY;
    const { enemy, facing } = this.#reach;
    if (!enemy) return { case: 'direction', value: facing };
    // What a wand does is not known here. One that heals helps the caster if nobody is named, and would be refused for an enemy.
    return action.case === 'shoot' && enemy.isTold ? NOBODY : { case: 'thing', value: enemy.id };
  }

  #act(action: Action): void {
    const at = this.#aim(action);
    const asked: Asked = { action, at, enemy: this.#reach.enemy?.id, since: this.#reach.now() };
    this.#next = undefined;
    // The same again would only take the place of what waits already.
    if (this.#waiting.value && isAlike(this.#waiting.value, asked)) return;
    if (this.#asked.size >= MOST) {
      this.#next = action;
      return;
    }
    this.#asked.set(this.#reach.ask(action.case === 'cast' ? { case: 'cast', value: { spell: action.spell, at } } : { case: 'shoot', value: { at } }), asked);
    if (this.#isBusy) this.#waiting.value = asked;
  }

  // Quick slots, which the page counts from 0.

  in(slot: number): Filled | undefined {
    const told = this.#slots.value.get(slot + 1);
    if (!told) return undefined;
    const { what, name, image } = told;
    if (what.case === 'spell') {
      const spell = this.#spells.value.get(what.value);
      if (!spell) return undefined;
      return { what: { kind: 'spell', id: spell.id }, face: this.#reach.face(spell.image), called: spell.name, count: 1, isUsed: false, isBad: false, verb: 'Cast', problem: this.#problem(spell), isAction: true, waits: this.#isWaiting(spell.id) };
    }
    const carried = what.case === 'item' ? this.#reach.carried(what.value) : undefined;
    // The item may be in a part of the list that is still to come.
    if (!carried) return name === '' ? undefined : { what: undefined, face: this.#reach.face(image), called: name, count: 0, isUsed: false, isBad: false, verb: '', problem: 'none left', isAction: false, waits: false };
    const { item: { worn }, thing } = carried;
    const [shoots, first] = [worn === Slot.RANGED, deedOf(thing)];
    const { id, face, called, count, isUsed, isBad } = thing;
    return {
      what: { kind: 'item', id }, face, called, count, isUsed, isBad, isAction: shoots, waits: shoots && this.waits,
      verb: shoots ? 'Shoot' : first?.label ?? '', problem: !shoots && !first ? 'nothing to use' : '',
    };
  }

  press(slot: number): void {
    const { what } = this.#slots.value.get(slot + 1) ?? {};
    if (what?.case === 'spell') return this.#act({ case: 'cast', spell: what.value });
    const carried = what?.case === 'item' ? this.#reach.carried(what.value) : undefined;
    if (carried?.item.worn === Slot.RANGED) return this.shoot();
    if (carried) deedOf(carried.thing)?.run(0);
  }

  put(slot: number, what: Quick, from?: number): void {
    if (slot === from) return;
    const other = this.#wanted(slot);
    if (isSame(other, what)) return;
    this.#set(slot, what);
    // What it came from is empty by then.
    if (from !== undefined && other) this.#set(from, other);
  }

  /** What will be in a slot once the server has answered. */
  #wanted(at: number): Quick | undefined {
    let what = this.in(at)?.what;
    for (const change of [...(this.#changing ? [this.#changing] : []), ...this.#changes]) {
      if (change.slot === at + 1) what = change.what;
      // Nothing is in two slots.
      else if (what && isSame(change.what, what)) what = undefined;
    }
    return what;
  }

  empty(slot: number): void { this.#set(slot, undefined); }

  #set(at: number, what: Quick | undefined): void {
    const slot = at + 1;
    if (slot < 1 || slot > MAXIMUM_QUICK_SLOTS) return;
    const waiting = this.#changes.findIndex((change) => change.slot === slot);
    if (waiting >= 0) this.#changes.splice(waiting, 1);
    this.#changes.push({ slot, what });
    this.#change();
  }

  #change(): void {
    if (this.#changing !== undefined) return;
    const next = this.#changes.shift();
    if (next) this.#changing = { ...next, request: this.#reach.ask({ case: 'setQuickSlot', value: { slot: next.slot, what: next.what ? { case: next.what.kind, value: next.what.id } : { case: undefined } } }) };
  }

  // The window.

  lists(tab: string): ReturnType<Crafts['lists']> {
    const byName = (a: { readonly name: string }, b: { readonly name: string }) => a.name.localeCompare(b.name, 'en');
    if (tab === 'spells') return [{ label: 'Spells', crafts: [...this.#spells.value.values()].sort(byName).map((spell) => this.#spell(spell)) }];
    return [{ label: 'Skills', crafts: [...this.#reach.skills].sort(byName).map(({ id, name, image, level, growth }): Craft => {
      const shown = name.charAt(0).toUpperCase() + name.slice(1);
      return { what: undefined, id, name: shown, called: shown, face: image === '' ? undefined : this.#reach.face(image), note: `level ${level}`, about: '', growth: growth.needed > 0 ? growth : undefined, facts: [`level ${level}`], text: '', verb: '', problem: '', waits: false, use: () => {} };
    }) }];
  }

  #spell(spell: Spell): Craft {
    const { id, name, description, image, mana } = spell;
    const [about = ''] = spellFacts({ ...spell, mana: 0 });
    return {
      what: { kind: 'spell', id }, id, name: name.charAt(0).toUpperCase() + name.slice(1), called: name, face: this.#reach.face(image), note: `${mana} mana`, about, facts: spellFacts(spell), text: plain(description),
      verb: 'Cast', problem: this.#problem(spell), waits: this.#isWaiting(id), use: () => this.#act({ case: 'cast', spell: id }),
    };
  }

  #problem({ mana }: Spell): string { return mana > this.#reach.mana ? 'not enough mana' : ''; }

  #isWaiting(spell: number): boolean {
    const action = this.#waiting.value?.action;
    return action?.case === 'cast' && action.spell === spell;
  }
}
