import { UNITS_PER_TILE, Walker, tileOf, type Ground, type TileXY } from '@seraphinastudios/tilewright-pack/walk';
import type { Position, Self, Walking } from '@atrinik/play-protocol';

/** One step takes so long; the server's clock has the same. */
export const STEP_MS = 50;
/** How many steps go out in each message, so that a lost one does no harm. A message holds no more than the second. */
const [REPEATED, MOST_SENT] = [5, 8];
/** After a longer pause, such as a frame that took ages, the steps in between are left out: the server would not make them either. */
const MOST_LATE = 5;
/** So many steps without an answer mean that the line hangs, and walking on would only lead to a long way back. */
const MOST_WAITING = 20;
/** How long the character glides to where the server has it. */
const GLIDE_MS = 150;
/** One that is further away than so many tiles was taken there, and does not glide. */
const JUMP = 2;

/** A direction as steps have it, x to the east and y to the south, both whole and from -127 to 127. */
export type Direction = readonly [x: number, y: number];
const STAND: Direction = [0, 0];
const stands = ([x, y]: Direction): boolean => x === 0 && y === 0;

/** Where a character is, in units on a level. */
export interface Spot { readonly level: number; readonly x: number; readonly y: number }
export const spotOf = ({ level, x, y }: Position): Spot => ({ level, x, y });

/** What the world says about walking. */
export interface Floor {
  /** What stops the player on a level, by the rules of the protocol. */
  ground(level: number): Ground;
  /** Whether the pieces around a place are still on their way. */
  waits(at: Spot): boolean;
  /** A closed door that opens when it is touched, one that does not, or no door that the server told of. */
  door(level: number, tile: TileXY): 'opens' | 'locked' | undefined;
  /** The doors that steps have opened and the server has not confirmed; they count as open. */
  open(doors: ReadonlyMap<string, { readonly level: number; readonly tile: TileXY }>): void;
}

interface Step { readonly number: number; readonly direction: Direction; after: Spot }
interface Told { readonly tick: number; readonly sights: number; readonly self: Self }

/** What a walk needs from around it. */
export interface Around {
  readonly floor: Floor;
  /** Where the player wants to go from here; nothing to stand still. */
  want(at: Spot): Direction | undefined;
  send(last: number, steps: readonly Direction[]): void;
  /** The character touched a door that stays closed. */
  locked(level: number, tile: TileXY): void;
  /** The character was taken to another place. */
  jumped(): void;
}

/**
 * Walks the player's character at once, by the same rule as the server, and
 * goes on from what the server answers, as `spec/play.md` says under "Walking".
 */
export class Walk {
  readonly #around: Around;
  #walker: Walker | undefined;
  /** Where the server last had the character, and where it is with the steps since. */
  #base: Spot = { level: 0, x: 0, y: 0 };
  #spot: Spot = this.#base;
  /** Where it was before the last step. */
  #before: Spot = this.#base;
  #waiting: Step[] = [];
  #last = 0;
  #confirmed = 0;
  /** The last step went somewhere, so the server must hear of the stop. */
  #going = false;
  #opened = new Map<string, { readonly level: number; readonly tile: TileXY }>();
  #arrival = 0;
  #sights = 0;
  /** The tick of the newest position. */
  #tick = 0;
  /** A position that comes before what was in sight then. */
  #aside: Told | undefined;
  /** A position from a `Sight`, which does not say which steps it includes. */
  #remembered: { readonly tick: number; readonly spot: Spot } | undefined;
  /** The place was not known when the last position came, so nothing could be foreseen. */
  #blind = true;
  /** When the last step was made, and the next may be. */
  #stepped = -Infinity;
  /** How far the character is drawn from where it is, since when. */
  #glide = { x: 0, y: 0, since: -Infinity };
  /** Which way it goes, and whether it gets anywhere. */
  direction: Direction = STAND;
  moving = false;
  /** Counts the times that it was taken to another place. */
  jumps = 0;
  /** How often the server had it elsewhere than foreseen, and how far away at most, in tiles. */
  corrections = 0;
  furthest = 0;

  constructor(around: Around) { this.#around = around; }

  get spot(): Spot { return this.#spot; }
  get arrival(): number { return this.#arrival; }
  get steps(): number { return this.#last; }
  get walker(): Walker | undefined { return this.#walker; }
  /** Nothing is to be sent. */
  get idle(): boolean { return this.#waiting.length === 0 && !this.#going; }

  /** The character is on a plane, perhaps another one. */
  arrived(tick: number, arrival: number, walking: Walking | undefined, self: Self): void {
    this.#walker = walking && new Walker(walking);
    [this.#arrival, this.#sights, this.#tick] = [arrival, 0, tick];
    [this.#aside, this.#remembered] = [undefined, undefined];
    this.#blind = true;
    this.#confirm(self.lastStep);
    this.#jump(spotOf(self.position!));
    this.#replay();
  }

  /** What is in sight has changed; `own` is where the character is, if that was said. */
  saw(tick: number, own: Position | undefined, now: number): void {
    this.#sights += 1;
    if (own && tick >= this.#tick) this.#remembered = { tick, spot: spotOf(own) };
    this.#remember(now);
    if (this.#aside && this.#aside.sights <= this.#sights) {
      const told = this.#aside;
      this.#aside = undefined;
      this.#take(told, now);
    }
  }

  /** The server's answer to steps. */
  told(tick: number, arrival: number, sights: number, self: Self | undefined, now: number): void {
    if (!self || arrival !== this.#arrival) return;
    if (sights <= this.#sights) this.#take({ tick, sights, self }, now);
    else if (!this.#aside || tick >= this.#aside.tick) this.#aside = { tick, sights, self };
  }

  #take({ tick, self }: Told, now: number): void {
    if (tick < this.#tick || self.lastStep < this.#confirmed) return;
    this.#tick = tick;
    const foreseen = this.#confirm(self.lastStep);
    // It is older than another position, but tells which steps that one holds.
    if (this.#remembered && tick < this.#remembered.tick) return this.#remember(now);
    this.#remembered = undefined;
    this.#correct(spotOf(self.position!), foreseen, now);
  }

  /** The position without a step counts once no step is waiting. */
  #remember(now: number): void {
    if (!this.#remembered || this.#waiting.length > 0) return;
    const { tick, spot } = this.#remembered;
    this.#remembered = undefined;
    this.#tick = tick;
    this.#correct(spot, this.#base, now);
  }

  /** Forgets the steps up to this one; returns where it was to end. */
  #confirm(last: number): Spot {
    this.#confirmed = Math.max(this.#confirmed, last);
    let foreseen = this.#base;
    while (this.#waiting[0] && this.#waiting[0].number <= last) foreseen = this.#waiting.shift()!.after;
    if (this.#waiting.every(({ direction }) => stands(direction))) this.#waiting = [];
    return foreseen;
  }

  #correct(base: Spot, foreseen: Spot, now: number): void {
    const away = Math.hypot(base.x - foreseen.x, base.y - foreseen.y) / UNITS_PER_TILE;
    if (base.level !== foreseen.level || away > JUMP) {
      this.#jump(base);
      return this.#replay();
    }
    if (away > 0 && !this.#blind) {
      this.corrections += 1;
      this.furthest = Math.max(this.furthest, away);
    }
    const shown = this.shown(now);
    this.#base = base;
    this.#replay();
    // It is drawn where it was, and gets from there to where it is.
    const right = this.shown(now);
    if (shown.x === right.x && shown.y === right.y) return;
    this.#glide = { x: 0, y: 0, since: -Infinity };
    const { x, y } = this.shown(now);
    this.#glide = { x: shown.x - x, y: shown.y - y, since: now };
  }

  #jump(to: Spot): void {
    this.#base = this.#spot = this.#before = to;
    this.#glide = { x: 0, y: 0, since: -Infinity };
    this.jumps += 1;
    this.#around.jumped();
  }

  /** Makes the steps that wait once more, from where the server had the character. */
  #replay(): void {
    const [spot, before] = [this.#spot, this.#before];
    this.#spot = this.#before = this.#base;
    // They touch their doors again. A door is solid for the step that touches it.
    this.#opened.clear();
    this.#around.floor.open(this.#opened);
    this.#blind = this.#around.floor.waits(this.#base);
    if (!this.#blind) for (const step of this.#waiting) this.#foresee(step, false);
    // Nothing is new, so the last step goes on as it is drawn.
    if (this.#spot.level === spot.level && this.#spot.x === spot.x && this.#spot.y === spot.y) this.#before = before;
    this.#around.floor.open(this.#opened);
  }

  #foresee(step: Step, isNew: boolean): void {
    const { floor } = this.#around;
    const { level } = this.#spot;
    const { x, y, touched } = this.#walker!.step(floor.ground(level), this.#spot, ...step.direction);
    this.#before = this.#spot;
    this.#spot = step.after = { level, x, y };
    let opened = false;
    for (const tile of touched) {
      const door = floor.door(level, tile);
      if (door === 'locked' && isNew) this.#around.locked(level, tile);
      if (door !== 'opens') continue;
      this.#opened.set(`${level} ${tile.x} ${tile.y}`, { level, tile });
      opened = true;
    }
    if (opened) floor.open(this.#opened);
  }

  /** Makes the steps that are due. It may be asked at any time, and as often as one likes. */
  advance(now: number): void {
    if (!this.#walker) return;
    if (now - this.#stepped > (MOST_LATE + 1) * STEP_MS) this.#stepped = now - STEP_MS;
    let made = 0;
    while (this.#stepped + STEP_MS <= now) {
      const waits = this.#blind || this.#around.floor.waits(this.#spot);
      const direction = (waits ? undefined : this.#around.want(this.#spot)) ?? STAND;
      if ((stands(direction) && this.idle) || this.#waiting.length >= MOST_WAITING) {
        // The time until the next step is no time to make up for.
        this.#stepped = now - STEP_MS;
        break;
      }
      this.#stepped += STEP_MS;
      const step: Step = { number: this.#last += 1, direction, after: this.#spot };
      this.#going = !stands(direction);
      if (!this.#blind) this.#foresee(step, true);
      this.#waiting.push(step);
      made += 1;
      if (this.#going) this.direction = direction;
      this.moving = this.#going && (this.#spot.x !== this.#before.x || this.#spot.y !== this.#before.y);
    }
    if (made === 0) {
      if (this.idle || this.#waiting.length >= MOST_WAITING) this.moving = false;
      return;
    }
    this.#around.send(this.#last, this.#waiting.slice(-Math.min(MOST_SENT, Math.max(REPEATED, made))).map(({ direction }) => direction));
  }

  /** The place that the character waits for may be here now. */
  look(): void { if (this.#blind && this.#walker) this.#replay(); }

  /** Where to draw the character: between its last two steps, or gliding back. */
  shown(now: number): Spot {
    const part = Math.max(0, Math.min(1, (now - this.#stepped) / STEP_MS));
    const left = Math.max(0, 1 - (now - this.#glide.since) / GLIDE_MS);
    const { level, x, y } = this.#spot;
    return {
      level,
      x: this.#before.x + (x - this.#before.x) * part + this.#glide.x * left,
      y: this.#before.y + (y - this.#before.y) * part + this.#glide.y * left,
    };
  }
}

/** The step that leads most nearly from one spot towards another. */
export function towards(from: { readonly x: number; readonly y: number }, to: { readonly x: number; readonly y: number }): Direction {
  const [x, y] = [to.x - from.x, to.y - from.y];
  const longest = Math.max(Math.abs(x), Math.abs(y));
  return longest === 0 ? STAND : [Math.round((x / longest) * 127) + 0, Math.round((y / longest) * 127) + 0];
}

export { tileOf, UNITS_PER_TILE, type Ground, type TileXY };
