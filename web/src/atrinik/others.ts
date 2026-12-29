import { UNITS_PER_TILE } from '@seraphinastudios/tilewright-pack/walk';
import { Thing_Kind, type Health, type Moved, type Thing } from '@atrinik/play-protocol';
import type { Gear } from '../assets/looks.ts';
import { drawing, looses, lowered, REST, type Drawing } from './bow.ts';
import { gearAfter, gearOf, type News } from './gear.ts';
import type { Sitting } from './rest.ts';
import { spotOf, STEP_MS, type Spot } from './walk.ts';

/** Others are drawn this many ticks late, so that one message that is lost or late does not show. */
const LATE = 2;
/** The clock goes by the quickest message of the last one to two of these. */
const WINDOW_MS = 1000;
/** So much faster or slower the clock runs to get to where it should be, unless it is far off. */
const [SLEW, FAR_OFF_MS] = [0.1, 500];
/** How long somebody glides to where a late message has them. */
const GLIDE_MS = 150;
/** After so long without a picture, such as in the background, nobody saw where they were. */
const UNSEEN_MS = 250;
/** Whoever is put further away than so many tiles was taken there. */
const JUMP = 2;
/** Longer than so many ticks nobody walks without a word of the server: they stood. */
const SILENT = 20;
/** They still walk for so many ticks, as a step may be missing. */
const LINGER = 1.5;
/** The speed until the server says one, in tiles a tick. */
export const SPEED = 0.34;
/** Creatures that stand are pushed apart slower than this, in tiles a tick, and some walk as slowly. Those face where they go: at least so much of their way leads there. */
const [PUSHED, AHEAD] = [0.05, 0.5];

/** The server's ticks, as the page hears of them. */
class Clock {
  /** By how much the page's time is ahead of tick 0, at least, in this window and the one before. */
  #least = Infinity;
  #before = Infinity;
  #since = -Infinity;
  #ahead: number | undefined;
  #asked = 0;

  heard(tick: number, now: number): void {
    if (now - this.#since > WINDOW_MS) [this.#before, this.#least, this.#since] = [this.#least, Infinity, now];
    this.#least = Math.min(this.#least, now - tick * STEP_MS);
  }

  /** The tick, with its fraction, that is to be drawn now. */
  at(now: number): number {
    const right = Math.min(this.#least, this.#before);
    if (right === Infinity) return -Infinity;
    const [away, most] = [right - (this.#ahead ?? right), Math.max(0, now - this.#asked) * SLEW];
    this.#ahead = this.#ahead === undefined || Math.abs(away) > FAR_OFF_MS ? right : this.#ahead + Math.max(-most, Math.min(most, away));
    this.#asked = now;
    return (now - this.#ahead) / STEP_MS - LATE;
  }
}

interface Sample extends Spot {
  readonly tick: number;
  readonly facing: number;
  /** Another one means that they were taken here and did not walk. */
  readonly key: number;
}
/** What somebody looks like, with the names of their pictures, and what they wear if the server tells. */
export interface Look { readonly name: string; readonly image: string; readonly animation: string; readonly isCreature: boolean; readonly gear?: Gear | undefined }
/** What a fight needs to know of somebody, by the last word of the server. */
export interface Being {
  readonly id: number;
  readonly name: string;
  readonly at: Spot;
  readonly isCreature: boolean;
  readonly canBeAttacked: boolean;
  readonly canTalk: boolean;
  readonly danger: number;
  /** In percent, or 0 if nothing is said. */
  readonly health: number;
}
interface Person {
  look: Look;
  being: Omit<Being, 'id' | 'at'>;
  /** How far a creature walked in the last two ticks that it was seen to walk in, in tiles. The last step before it stands may be short. */
  paces: readonly [number, number];
  /** Where they were, oldest first: one place not later than what is drawn, and what follows. */
  samples: Sample[];
  /** How far from there they are drawn, since when. */
  glide: { readonly x: number; readonly y: number; readonly since: number };
  /** When they were last drawn, and the tick of their last movement then. */
  drawn: number;
  walked: number;
  /** When they last struck, whether that was a spell, and when they last shot. */
  struck: number;
  casts: boolean;
  shot: number;
  /** When they last began to draw a bow, and until when the arrow has to fly, or nothing comes of it. */
  draws: Drawing;
  /** When they were last hit. */
  hit: number;
  /** Missing for whoever stands. */
  sitting: Sitting | undefined;
}

/** Somebody as they are to be drawn now. */
export interface Shown extends Spot {
  readonly id: number;
  /** The same one for as long as the server says nothing else. */
  readonly look: Look;
  /** Stays the same for as long as they are in sight and walk. */
  readonly key: number;
  readonly facing: number;
  readonly moving: boolean;
  /** When they last struck, whether that was a spell, and when they last shot. */
  readonly struck: number;
  readonly casts: boolean;
  readonly shot: number;
  readonly draws: Drawing;
  /** When they were last hit. */
  readonly hit: number;
}

export const isSameLook = (a: Look, b: Look): boolean => a.name === b.name && a.image === b.image && a.animation === b.animation && a.isCreature === b.isCreature && a.gear === b.gear;
const STILL = { x: 0, y: 0, since: -Infinity };
const apart = (a: Spot, b: Spot): number => Math.hypot(a.x - b.x, a.y - b.y) / UNITS_PER_TILE;
/** Whether a creature goes from one place to the other by itself, and is not pushed there. */
function isWalk(from: Sample, to: Sample): boolean {
  const [away, facing] = [apart(from, to), (to.facing / 128) * Math.PI];
  const ahead = ((to.x - from.x) * Math.sin(facing) - (to.y - from.y) * Math.cos(facing)) / UNITS_PER_TILE;
  return away > 0 && (away > PUSHED * (to.tick - from.tick) || ahead >= AHEAD * away);
}

/**
 * Everybody else in sight. They are drawn a little late and glide from one
 * position of the server to the next. Whoever is out of sight is forgotten at once.
 */
export class Others {
  readonly #clock = new Clock();
  readonly #people = new Map<number, Person>();
  #keys = 0;
  /** How far one walks in a tick, in tiles. */
  speed = SPEED;

  get size(): number { return this.#people.size; }
  /** How many positions are kept. */
  get kept(): number { return [...this.#people.values()].reduce((sum, { samples }) => sum + samples.length, 0); }

  /** The server says something about this tick. */
  heard(tick: number, now: number): void { this.#clock.heard(tick, now); }

  /** A key for somebody that the server does not count among these. */
  key(): number { return this.#keys += 1; }

  /** Nobody is known any more. */
  clear(): void { this.#people.clear(); }

  /** Somebody comes into sight, or looks different now. */
  see(tick: number, { id, kind, name, image, animation, position, facing, healthPercent = 0, danger = 0, canBeAttacked = false, canTalk = false, figure, conditions, sitting }: Pick<Thing, 'id' | 'kind' | 'name' | 'image' | 'animation' | 'position' | 'facing'> & Partial<Thing>, now: number): void {
    const known = this.#people.get(id);
    const gear = gearOf(known?.look.gear, { figure, conditions });
    const look: Look = { name, image, animation, isCreature: kind === Thing_Kind.CREATURE, ...(gear && { gear }) };
    const being = { name, isCreature: look.isCreature, canBeAttacked, canTalk, danger, health: healthPercent };
    if (known) [known.look, known.being, known.sitting] = [isSameLook(known.look, look) ? known.look : look, being, sitting];
    else this.#people.set(id, { look, being, paces: [0, 0], samples: [], glide: STILL, drawn: -Infinity, walked: -Infinity, struck: -Infinity, casts: false, shot: -Infinity, draws: REST, hit: -Infinity, sitting });
    this.move(tick, { id, position, facing }, now, true);
  }

  /** Somebody in sight is somewhere else. They were `put` there if a `Sight` says so: it tells of stops and of whatever is no walk. */
  move(tick: number, { id, position, facing }: Pick<Moved, 'id' | 'position' | 'facing'>, now: number, put = false): void {
    const person = this.#people.get(id);
    if (!person || !position) return;
    const [at, last] = [this.#clock.at(now), person.samples.at(-1)];
    if (last && tick < last.tick) return;
    const spot = spotOf(position);
    const before = last && this.#between(person, at);
    const key = last && !this.#isTaken(last, spot, tick, put) ? last.key : this.#keys += 1;
    const sample = { ...spot, tick, facing, key };
    if (person.look.isCreature && last?.tick === tick - 1 && last.key === key && isWalk(last, sample)) person.paces = [person.paces[1], apart(last, spot)];
    if (last?.tick === tick && person.samples.length > 1) person.samples.pop();
    person.samples.push(sample);
    // The next frame may be of a moment before this one. Pages in the background draw nothing for hours, and still must not pile this up.
    while (person.samples[1] && person.samples[1].tick <= at - 1) person.samples.shift();
    if (!before) return;
    const after = this.#between(person, at);
    if (after.key !== before.key || now - person.drawn > UNSEEN_MS) person.glide = STILL;
    else if (after.x !== before.x || after.y !== before.y) {
      const left = this.#left(person, now);
      person.glide = { x: before.x + person.glide.x * left - after.x, y: before.y + person.glide.y * left - after.y, since: now };
    }
  }

  /** Nothing but their health has changed. */
  hurt({ id, percent }: Pick<Health, 'id' | 'percent'>): void {
    const person = this.#people.get(id);
    if (person) person.being = { ...person.being, health: percent };
  }

  /** They wear something else now, or are in another state. */
  changes(id: number, news: News): void {
    const person = this.#people.get(id);
    if (!person) return;
    const gear = gearAfter(person.look.gear, news);
    if (gear !== person.look.gear) person.look = { ...person.look, gear };
  }

  /** Somebody has begun to sit down, or has stood up. */
  sits(id: number, sitting: Sitting | undefined): void {
    const person = this.#people.get(id);
    if (!person) return;
    person.sitting = sitting;
    if (sitting) this.lowers(id);
  }

  /** Those who sit. */
  *sitting(): Generator<readonly [id: number, sitting: Sitting]> {
    for (const [id, { sitting }] of this.#people) if (sitting) yield [id, sitting];
  }

  /** The tick that is to be drawn now, with its fraction. It goes on without a word of the server. */
  tick(now: number): number { return this.#clock.at(now); }

  shoots(id: number, now: number): void {
    const person = this.#people.get(id);
    if (person) [person.shot, person.draws] = [now, looses(person.draws, now)];
  }

  draws(id: number, ticks: number, now: number): void {
    const person = this.#people.get(id);
    if (person) [person.shot, person.draws] = [now, drawing(ticks, now)];
  }

  /** Nothing comes of drawing a bow. */
  lowers(id: number): void {
    const person = this.#people.get(id);
    if (person) person.draws = lowered(person.draws);
  }

  isHit(id: number, now: number): void {
    const person = this.#people.get(id);
    if (person) person.hit = now;
  }

  strikes(id: number, now: number, casts = false): void {
    const person = this.#people.get(id);
    if (person) [person.struck, person.casts] = [now, casts];
  }

  get(id: number): Being | undefined {
    const person = this.#people.get(id);
    const at = person?.samples.at(-1);
    return at && { id, at, ...person!.being };
  }

  look(id: number): Look | undefined { return this.#people.get(id)?.look; }

  *all(): Generator<Being> { for (const id of this.#people.keys()) yield this.get(id)!; }

  /** Somebody is out of sight. */
  forget(id: number): void { this.#people.delete(id); }

  #isTaken(from: Sample, to: Spot, tick: number, put: boolean): boolean {
    const away = apart(from, to);
    // Of somebody who walks, positions may be lost. Those who were put somewhere did not walk there.
    return from.level !== to.level || (away > JUMP && (put || away > 1.5 * this.speed * Math.min(SILENT, tick - from.tick)));
  }

  #left({ glide }: Person, now: number): number { return Math.max(0, Math.min(1, 1 - (now - glide.since) / GLIDE_MS)); }

  #between({ samples, look: { isCreature }, paces }: Person, at: number): Sample & { readonly moving: boolean } {
    const next = samples.findIndex(({ tick }) => tick > at);
    const [from, to] = [samples[next < 0 ? samples.length - 1 : Math.max(0, next - 1)]!, samples[next]];
    if (!to || to === from || to.key !== from.key) return { ...from, moving: false };
    // Whoever stood for a while has only just set out.
    const took = Math.min(to.tick - from.tick, Math.max(1, Math.ceil(apart(from, to) / (Math.max(...paces) || this.speed) - 0.01)));
    const part = 1 - (to.tick - at) / took;
    if (part <= 0) return { ...from, moving: false };
    return { ...to, x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part, moving: isCreature ? isWalk(from, to) : to.x !== from.x || to.y !== from.y };
  }

  /** Everybody as they are to be drawn now. */
  shown(now: number): Shown[] { return [...this.#people.keys()].map((id) => this.show(id, now)!); }

  /** Somebody as they are to be drawn now. */
  show(id: number, now: number): Shown | undefined {
    const person = this.#people.get(id);
    if (!person) return undefined;
    const at = this.#clock.at(now);
    const { level, x, y, facing, key, moving } = this.#between(person, at);
    const left = this.#left(person, now);
    person.drawn = now;
    if (moving) person.walked = at;
    return { id, key, level, x: x + person.glide.x * left, y: y + person.glide.y * left, facing, look: person.look, struck: person.struck, casts: person.casts, shot: person.shot, draws: person.draws, hit: person.hit, moving: moving || (left > 0 && !person.look.isCreature) || at - person.walked < LINGER };
  }
}
