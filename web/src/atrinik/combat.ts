import { signal } from '@preact/signals';
import { Refused_Reason as Reason, Thing_Danger as Danger, UNITS_PER_TILE, type Targeted } from '@atrinik/play-protocol';
import { Offers } from '../play/offers.ts';
import type { Combat as AnyCombat, Target } from '../play/play.ts';
import { canReach } from './found.ts';
import type { Being } from './others.ts';
import type { Goal } from './steering.ts';
import { tileOf, type Ground, type Spot } from './walk.ts';
import { targetRefusal } from './words.ts';

/** How near the player walks to an enemy, in tiles. That is less than one can strike, as the enemy may move on. */
const CLOSE = 1.2;

/** What fighting needs from around it. */
export interface Arena {
  now(): number;
  /** Asks for a target, and whether to attack it. Returns the number of the request. */
  ask(thing: number, attack: boolean): number;
  /** Where the player is. */
  readonly spot: Spot;
  readonly ground: Ground | undefined;
  /** The player's own number. */
  readonly own: number;
  /** Somebody in sight. */
  get(id: number): Being | undefined;
  all(): Iterable<Being>;
  /** Walks after somebody, or no more. */
  follow(goal: Goal | undefined): void;
  note(text: string): void;
}

/** How dangerous somebody is, as a colour and in words. */
const DANGERS: Readonly<Record<number, readonly [color: string, words: string]>> = {
  [Danger.UNSPECIFIED]: ['a9b0b8', 'harmless, nothing to learn'], [Danger.GREEN]: ['6fcf6f', 'easy for you'], [Danger.BLUE]: ['7fb2ff', 'weaker than you'],
  [Danger.YELLOW]: ['ffe066', 'a match for you'], [Danger.ORANGE]: ['ffad42', 'stronger than you'], [Danger.RED]: ['ff6b5e', 'dangerous for you'], [Danger.PURPLE]: ['d58cff', 'deadly for you'],
};

interface Aim { readonly thing: number; readonly attacks: boolean }
const NOBODY: Aim = { thing: 0, attacks: false };

/** Choosing whom to fight, and fighting. The server strikes by itself; the page only says at whom, and walks there. */
export class Combat implements AnyCombat {
  readonly target = signal<Target | undefined>(undefined);
  readonly fighting = signal(false);
  readonly #health = signal(100);
  readonly #arena: Arena;
  readonly #offers = new Offers();
  /** What the server said last. Only that counts. */
  #told = NOBODY;
  /** The request that waits for its answer, and what the player has wanted since. */
  #asked: { readonly request: number; readonly aim: Aim } | undefined;
  #next: Aim | undefined;
  /** The character has sat down, which ends the attack before the server says so. */
  #rests = false;
  /** Whom the player walks after. */
  #chased: number | undefined;

  constructor(arena: Arena) { this.#arena = arena; }

  get health(): number { return this.#health.value; }
  get chasing(): boolean { return this.#chased !== undefined; }
  /** Whom the character strikes. */
  get foe(): number | undefined { return this.#told.attacks && this.#told.thing !== 0 ? this.#told.thing : undefined; }

  /** Whether the player attacks somebody, answered or not. */
  get attacks(): boolean { return this.#aim.attacks && this.#aim.thing !== 0; }

  /** The enemy that the player has chosen, and whether the server has been told of it, with or without an answer. */
  get enemy(): { readonly id: number; readonly isTold: boolean } | undefined {
    const being = this.#arena.get(this.#aim.thing);
    return being?.canBeAttacked ? { id: being.id, isTold: !this.#next } : undefined;
  }

  // What the server says.

  targeted({ thing, attacks }: Pick<Targeted, 'thing' | 'attacks'>): void {
    this.#told = { thing, attacks };
    // One that comes late still names the attack from before.
    if (!attacks) this.#rests = false;
    this.saw();
  }

  /** The player is on another plane, or anew in the world. */
  arrived(): void {
    this.#chased = undefined;
    this.targeted(NOBODY);
  }

  /** Those in sight are others now, or look different. */
  saw(): void {
    const { thing, attacks } = this.#told;
    this.fighting.value = attacks;
    const being = this.#arena.get(thing);
    const last = this.target.peek();
    if (!being) {
      if (last) this.target.value = undefined;
      return;
    }
    const [color, words] = !being.isCreature ? ['ffffff', 'another player'] : being.canTalk && !being.canBeAttacked ? ['a8d5a2', 'somebody to talk to'] : DANGERS[being.danger] ?? DANGERS[Danger.UNSPECIFIED]!;
    const next: Target = { id: thing, canTalk: being.canTalk, kind: being.canBeAttacked ? 'enemy' : being.isCreature && !being.canTalk ? 'neutral' : 'friend', color, name: being.name, about: words };
    if (!last || last.id !== next.id || last.color !== color || last.name !== next.name || last.kind !== next.kind) this.target.value = next;
    // Nothing is said of somebody who cannot be hurt.
    this.#health.value = being.health || 100;
  }

  /** The answer to a request. Returns whether it was one of these. */
  answered(request: number): boolean {
    if (this.#asked?.request !== request) return false;
    this.#asked = undefined;
    const next = this.#next;
    this.#next = undefined;
    if (next) this.#ask(next);
    return true;
  }

  denied(request: number, reason: Reason): boolean {
    if (this.#asked?.request !== request) return false;
    const { aim } = this.#asked;
    if (this.#chased === aim.thing) this.#chased = undefined;
    // Whoever is gone has died or went away, which shows.
    if (!this.#next && reason !== Reason.GONE) this.#arena.note(targetRefusal(reason));
    return this.answered(request);
  }

  // What the player wants.

  /** One request after the other; of what the player wants meanwhile, only the last counts. */
  #ask(aim: Aim): void {
    this.#rests = false;
    if (this.#asked) this.#next = aim;
    else this.#asked = { request: this.#arena.ask(aim.thing, aim.attacks), aim };
  }

  /** What there will be once the server has answered everything. */
  get #aim(): Aim {
    const aim = this.#next ?? this.#asked?.aim ?? this.#told;
    return this.#rests ? { ...aim, attacks: false } : aim;
  }

  fight(on: boolean): void {
    if (!on) this.stop();
    this.#ask({ thing: this.#aim.thing, attacks: on });
  }

  /** Makes somebody the target, and walks after nobody. A fight goes on against them. */
  choose(id: number): void {
    const being = this.#arena.get(id);
    const { thing, attacks } = this.#aim;
    if (!being || thing === id) return;
    this.stop();
    this.#ask({ thing: id, attacks: attacks && being.canBeAttacked });
  }

  next(friend: boolean): void {
    const { spot, own } = this.#arena;
    const far = ({ at }: Being) => Math.hypot(at.x - spot.x, at.y - spot.y);
    const all = [...this.#arena.all()].filter((one) => one.id !== own && one.at.level === spot.level && (friend ? !one.isCreature || one.canTalk : one.canBeAttacked)).sort((a, b) => far(a) - far(b) || a.id - b.id);
    const { thing, attacks } = this.#aim;
    const found = this.#offers.next(all, friend, thing, this.#arena.now());
    if (!found) return;
    this.stop();
    this.#ask({ thing: found.id, attacks: attacks && !friend });
  }

  attackTarget(): void {
    const being = this.#arena.get(this.#aim.thing);
    if (being?.canBeAttacked) this.attack(being.id);
  }

  /** Attacks somebody and walks after them. */
  attack(id: number): void {
    // What was followed before ends first, also if it is the same one.
    this.stop();
    const goal = this.goal(id);
    if (goal) this.#arena.follow(goal);
  }

  /** Walking after somebody to strike them. It begins with this. Nothing if they cannot be attacked. */
  goal(id: number): Goal | undefined {
    const being = this.#arena.get(id);
    if (!being?.canBeAttacked) return undefined;
    const { thing, attacks } = this.#aim;
    if (thing !== id || !attacks) this.#ask({ thing: id, attacks: true });
    this.#chased = id;
    let last = being;
    let stands = false;
    const now = () => (last = this.#arena.get(id) ?? last);
    return {
      follows: true, stays: true,
      get tile() { return tileOf(now().at); },
      get level() { return now().at.level; },
      isOver: () => this.#chased !== id || !this.#arena.get(id) || this.#aim.thing !== id,
      near: (at) => {
        const { at: to } = now();
        // They may take a step without the player running after them at once.
        const [tile, own] = [tileOf(to), tileOf(at)];
        const isNear = stands || Math.hypot(to.x - at.x, to.y - at.y) <= CLOSE * UNITS_PER_TILE || (tile.x === own.x && tile.y === own.y);
        return (stands = isNear && canReach(at, { at: to, tile }, this.#arena.ground));
      },
      meet() {},
      fail: () => this.#arena.note(`You cannot get to the ${last.name || 'enemy'} from here.`),
      ended: () => { if (this.#chased === id) this.#chased = undefined; },
    };
  }

  clear(): void {
    this.stop();
    this.#offers.clear();
    this.#ask(NOBODY);
  }

  /** The character sits down, which ends the attack. One that waits to be sent would make it stand up again. */
  rest(): void {
    this.stop();
    this.#rests ||= this.#aim.attacks;
    if (this.#next) this.#next = { ...this.#next, attacks: false };
  }

  /** Walks after nobody any more. */
  stop(): void {
    if (this.#chased === undefined) return;
    this.#chased = undefined;
    this.#arena.follow(undefined);
  }
}
