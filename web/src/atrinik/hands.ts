import { batch, signal } from '@preact/signals';
import { MAXIMUM_QUICK_SLOTS, Refused_Reason as Reason, Slot, Spell_Aim, type ClientMessage, type Item, type Own as Told, type QuickSlot, type Spell } from '@atrinik/play-protocol';
import type { Pointed } from '../controls.ts';
import type { Growth } from '../play/condition.ts';
import type { Deed, Thing } from '../play/inventory.ts';
import { plain } from '../play/markup.ts';
import { isEarly, type Cooldown } from '../play/play.ts';
import { isSame, type Craft, type Crafts, type Filled, type Quick, type QuickSlots, type Shooting } from '../play/quick.ts';
import { spellFacts } from './facts.ts';
import type { Being } from './others.ts';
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
  /** Who and which direction the player points at. */
  means(at: Pointed): { readonly someone: Being | undefined; readonly facing: number | undefined };
  /** Makes somebody the target, if the character fights nobody. */
  choose(id: number): void;
  /** The character turns there to shoot or cast. */
  turn(at: { readonly facing: number } | { readonly id: number }): void;
  /** No arrow comes after all. */
  lowers(): void;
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

/** Of the server, in a second. */
const TICKS = 20;
/** A bow is drawn in the end of the time until the character can act again, if the player presses then. The server knows what is a bow, and refuses the rest. */
const DRAWN_MS = 400;
/** The places among the requests that wait for an answer: a shot or a spell, and a change of the quick slots. */
export const HAND_REQUESTS = 2;

const NOBODY: Aim = { case: undefined };
/** What a slot does with something. It never puts it away: that is for those who look at it. */
const deedOf = (thing: Thing): Deed | undefined => thing.deeds().find(({ id, isRash }) => id !== 'put' && !isRash);
interface Change { readonly slot: number; readonly what: Quick | undefined }

/** Shots, spells and quick slots. The server decides about all of it, `spec/play.md` says how under "Fighting". */
export class Hands implements Shooting, QuickSlots, Crafts {
  readonly tabs = [{ id: 'spells', name: 'Spells', none: 'You know no spells yet.' }, { id: 'skills', name: 'Skills', none: 'You have no skills yet.' }];
  readonly row = signal(0);
  /** All actions share it, strikes too. */
  readonly cooldown = signal<Cooldown | undefined>(undefined);
  readonly #spells = signal<ReadonlyMap<number, Spell>>(new Map());
  /** By their number, from 1. */
  readonly #slots = signal<ReadonlyMap<number, QuickSlot>>(new Map());
  readonly #reach: Reach;
  /** The shot or spell without an answer. */
  #asked: { readonly request: number; readonly action: Action; readonly since: number } | undefined;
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
    if (this.#asked?.request !== request) return false;
    this.#asked = undefined;
    return true;
  }

  denied(request: number, reason: Reason): boolean {
    const action = this.#asked?.request === request ? this.#asked.action : undefined;
    const text = action ? shotRefusal(reason, action.case === 'cast' ? this.#spells.value.get(action.spell)?.name ?? 'this spell' : undefined)
      : this.#changing?.request === request ? 'That could not be put into the quick slot.' : '';
    if (!this.answered(request)) return false;
    if (action?.case === 'shoot') this.#reach.lowers();
    if (text !== '') this.#reach.refuse(text);
    return true;
  }

  // Shots and spells.

  get isReady(): boolean { return this.#reach.worn(Slot.RANGED) !== undefined; }
  shoot(at?: Pointed): void { this.#act({ case: 'shoot' }, at); }

  get knowsSpells(): boolean { return this.#spells.value.size > 0; }
  /** Since when the player wants to shoot or cast, if the server has not answered. A spell without the mana for it will be refused, and is only asked for to hear why; but the last point may have come back by then. */
  get wanted(): number | undefined {
    const { action, since } = this.#asked ?? {};
    const spell = action?.case === 'cast' ? this.#spells.value.get(action.spell) : undefined;
    return spell && spell.mana > this.#reach.mana + 1 ? undefined : since;
  }

  /**
   * At what the player points at; or at the enemy that they have chosen, or else ahead. Whom a spell helps is settled by the server unless the player points at
   * another one: the target if it is a player, and else the caster.
   */
  #aim(action: Action, at: Pointed | undefined): Aim {
    const { someone, facing: pointed } = at ? this.#reach.means(at) : { someone: undefined, facing: undefined };
    if (action.case === 'cast' && this.#spells.value.get(action.spell)?.aim !== Spell_Aim.LINE) return someone && !someone.isCreature ? { case: 'thing', value: someone.id } : NOBODY;
    const isEnemy = someone?.canBeAttacked === true;
    if (isEnemy) this.#reach.choose(someone.id);
    else if (pointed !== undefined) return { case: 'direction', value: pointed };
    const { enemy, facing } = this.#reach;
    if (isEnemy && enemy?.id !== someone.id) return { case: 'thing', value: someone.id };
    if (!enemy) return { case: 'direction', value: facing };
    // What a wand does is not known here. One that heals helps the caster if nobody is named, and would be refused for an enemy.
    return action.case === 'shoot' && enemy.isTold ? NOBODY : { case: 'thing', value: enemy.id };
  }

  /** Nothing waits: what comes too early does nothing. All share the time until the character can act again, so there is one at a time. */
  #act(action: Action, pointed?: Pointed): void {
    if (this.#asked || isEarly(this.cooldown.value, this.#reach.now(), action.case === 'shoot' ? DRAWN_MS : 0)) return;
    const at = this.#aim(action, pointed);
    const { enemy } = this.#reach;
    if (at.case === 'direction') this.#reach.turn({ facing: at.value });
    else if (at.case === 'thing') this.#reach.turn({ id: at.value });
    else if (action.case === 'shoot' && enemy) this.#reach.turn(enemy);
    this.#asked = { request: this.#reach.ask(action.case === 'cast' ? { case: 'cast', value: { spell: action.spell, at } } : { case: 'shoot', value: { at } }), action, since: this.#reach.now() };
  }

  // Quick slots, which the page counts from 0.

  in(slot: number): Filled | undefined {
    const told = this.#slots.value.get(slot + 1);
    if (!told) return undefined;
    const { what, name, image } = told;
    if (what.case === 'spell') {
      const spell = this.#spells.value.get(what.value);
      if (!spell) return undefined;
      return { what: { kind: 'spell', id: spell.id }, face: this.#reach.face(spell.image), called: spell.name, count: 1, isUsed: false, isBad: false, verb: 'Cast', problem: this.#problem(spell), isAction: true };
    }
    const carried = what.case === 'item' ? this.#reach.carried(what.value) : undefined;
    // The item may be in a part of the list that is still to come.
    if (!carried) return name === '' ? undefined : { what: undefined, face: this.#reach.face(image), called: name, count: 0, isUsed: false, isBad: false, verb: '', problem: 'none left', isAction: false };
    const { item: { worn }, thing } = carried;
    const [shoots, first] = [worn === Slot.RANGED, deedOf(thing)];
    const { id, face, called, count, isUsed, isBad } = thing;
    return {
      what: { kind: 'item', id }, face, called, count, isUsed, isBad, isAction: shoots,
      verb: shoots ? 'Shoot' : first?.label ?? '', problem: !shoots && !first ? 'nothing to use' : '',
    };
  }

  press(slot: number, at?: Pointed): void {
    const { what } = this.#slots.value.get(slot + 1) ?? {};
    if (what?.case === 'spell') return this.#act({ case: 'cast', spell: what.value }, at);
    const carried = what?.case === 'item' ? this.#reach.carried(what.value) : undefined;
    if (carried?.item.worn === Slot.RANGED) return this.shoot(at);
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
      return { what: undefined, id, name: shown, called: shown, face: image === '' ? undefined : this.#reach.face(image), note: `level ${level}`, about: '', growth: growth.needed > 0 ? growth : undefined, facts: [`level ${level}`], text: '', verb: '', problem: '', use: () => {} };
    }) }];
  }

  #spell(spell: Spell): Craft {
    const { id, name, description, image, mana } = spell;
    const [about = ''] = spellFacts({ ...spell, mana: 0 });
    return {
      what: { kind: 'spell', id }, id, name: name.charAt(0).toUpperCase() + name.slice(1), called: name, face: this.#reach.face(image), note: `${mana} mana`, about, facts: spellFacts(spell), text: plain(description),
      verb: 'Cast', problem: this.#problem(spell), use: () => this.#act({ case: 'cast', spell: id }),
    };
  }

  #problem({ mana }: Spell): string { return mana > this.#reach.mana ? 'not enough mana' : ''; }
}
