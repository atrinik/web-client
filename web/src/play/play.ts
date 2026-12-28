import type { Look } from '../assets/figures.ts';
import type { ReadonlySignal, Signal } from '@preact/signals';
import type { Moving, Pointed } from '../controls.ts';
import type { Message, Self } from '../server.ts';
import type { Chart } from '../world/chart.ts';
import type { Share } from '../world/magic/skies.ts';
import type { Amount } from '../world/magic/stage.ts';
import type { MapState } from '../world/map.ts';
import type { WorldSource } from '../world/source.ts';
import type { Condition } from './condition.ts';
import type { Dyeing, Model, Somebody } from './dyeing.ts';
import type { Effect } from './effects.ts';
import type { Exploration } from './exploration.ts';
import type { Inventory } from './inventory.ts';
import type { Items } from './items.ts';
import type { Journal } from './journal.ts';
import type { Outside } from './outside.ts';
import type { Party } from './party.ts';
import type { Crafts, QuickSlots, Shooting } from './quick.ts';
import type { NoticeSignal, Reading, Talk } from './talk.ts';
import type { Trade } from './trade.ts';

/** What the world view tells and is told. `Game` is the real one; tests have their own. */
export interface WorldView {
  /** What to put on the page. */
  readonly view: HTMLElement;
  zoom: number;
  /** Whether shapes are to have smooth edges. */
  smooth: boolean;
  /** How much of the effects of magic and fights shows. */
  effects: Amount;
  /** How much of the weather shows, and the part of their particles that all effects have. */
  weather: { readonly share: Share; readonly thinned: number };
  /** Draws somebody on another canvas, once their pictures are there, facing 1 to 8, and tells what they really look like, which may lack a picture. Returns what gives it up. Missing if there are no such pictures. */
  readonly pose?: ((canvas: HTMLCanvasElement, model: Model | Somebody, facing: number, drawn?: (look: Look) => void) => () => void) | undefined;
  /** Whether there is a figure of somebody. */
  readonly knows?: ((who: Somebody) => boolean) | undefined;
  /** What the pointer is on, unless it is somewhere else on the page or there is none. */
  pointed?(): Pointed | undefined;
  stop(): void;
}

export interface Line extends Message { readonly id: number }

export interface Target {
  readonly id: number;
  readonly kind: 'enemy' | 'neutral' | 'friend';
  /** How dangerous it is, as a colour. */
  readonly color: string;
  readonly name: string;
  /** More about them in a few words. */
  readonly about: string;
  /** Whether the player can talk to them; missing where only trying it tells. */
  readonly canTalk?: boolean;
}

/** Whom the player fights, or means. */
export interface Combat {
  readonly target: ReadonlySignal<Target | undefined>;
  /** The target's, in percent. */
  readonly health: number;
  /** Whether the player strikes enemies beside them. */
  readonly fighting: ReadonlySignal<boolean>;
  /** Whether the player follows somebody. */
  readonly chasing: boolean;
  fight(on: boolean): void;
  /** Targets the nearest enemy or friend; again, the next one. */
  next(friend: boolean): void;
  attackTarget(): void;
  /** Gives up the target. */
  clear(): void;
}

/** Sitting down, so that health and mana come back faster. */
export interface Resting {
  /** Whether the character sits, or is sitting down. */
  readonly sits: ReadonlySignal<boolean>;
  /** Sits down, or stands up. */
  toggle(): void;
}

/** The last start of the time that every action shares, in the time of `performance.now()`. */
export interface Cooldown { readonly since: number; readonly seconds: number }
/** A press so much too early goes to the server all the same, since it takes a while to get there. The server knows whether it still is too early. */
const EARLY_MS = 300;
/** Whether a press is too early to do anything, where the server takes some already a while before the end. */
export const isEarly = (cooldown: Cooldown | undefined, now: number, ahead = 0): boolean => cooldown !== undefined && now < cooldown.since + cooldown.seconds * 1000 - ahead - EARLY_MS;

/** What the line for typing accepts. */
export interface Typing {
  /** Shown while the line is empty. */
  readonly hint: string;
  /** What a line for the party begins with. */
  readonly party: string;
  /** And one for a single player. */
  to(name: string): string;
  /** Sends typed text or a command; returns whether it was accepted. */
  say(text: string): boolean;
}

/** One character in the game, on whichever server. */
interface Always {
  readonly character: string;
  readonly self: ReadonlySignal<Self | undefined>;
  readonly place: ReadonlySignal<string>;
  readonly hover: Signal<string>;
  /** Why the world cannot be seen yet. */
  readonly loading: Signal<string>;
  readonly lines: ReadonlySignal<readonly Line[]>;
  /** Large words for a moment, such as the name of a place. With `dark`, which says more in small ones, nothing else shows meanwhile. */
  readonly announcement: Signal<{ readonly text: string; readonly color: string; readonly dark?: string } | undefined>;
  /** The file name of the music that belongs here, or nothing. */
  readonly music: ReadonlySignal<string>;
  /** The world as it was last told. */
  readonly map: Signal<MapState | undefined>;
  /** What was seen of the places around since the page was opened. */
  readonly chart: Chart;
  /** Whether the connection is gone. */
  readonly closed: boolean;
  /** What there is to draw. */
  readonly world: WorldSource;
  /** What draws it, from the moment that the character enters. */
  view: WorldView | undefined;
  readonly moving: Moving;
  /** A line of this client's own. */
  note(text: string): void;
  /** Goes on from the game before the connection was lost, which was on the same server. */
  resume(before: Play): void;
  stop(): void;
}

/** What some servers can do and others cannot. The page shows only what is there. */
interface Abilities {
  /** How the character is, as the windows show it. */
  readonly condition: Condition;
  readonly effects: { readonly now: ReadonlySignal<readonly Effect[]> };
  readonly combat: Combat;
  readonly resting: Resting;
  /** The last one, which may be over. All actions share it. */
  readonly cooldown: ReadonlySignal<Cooldown | undefined>;
  readonly shooting: Shooting;
  readonly slots: QuickSlots;
  readonly crafts: Crafts;
  /** What the player carries, wears and can reach, as the windows show it. */
  readonly inventory: Inventory;
  /** The same as Classic tells it, for links to things and for maps that the player has. */
  readonly items: Items;
  readonly exploration: Exploration;
  readonly outside: Outside;
  readonly party: Party;
  readonly talk: Talk;
  readonly trade: Trade;
  readonly dyeing: Dyeing;
  readonly reading: Reading;
  readonly journal: Journal;
  /** A hint that the server shows for a while. */
  readonly notice: NoticeSignal;
  /** Greets the present target, or whoever is near. */
  greet(): void;
  readonly typing: Typing;
  /** Uses what the player stands on. */
  use(): void;
  /** Takes everything that lies there. */
  takeAll(): void;
}
export type Ability = keyof Abilities;

export type Play = Always & Partial<Abilities>;
/** A game in which these are possible. */
export type Having<Some extends Ability> = Always & Partial<Abilities> & Pick<Abilities, Some>;

export const has = <Some extends Ability>(play: Play, ...all: readonly Some[]): play is Having<Some> => all.every((one) => play[one] !== undefined);
