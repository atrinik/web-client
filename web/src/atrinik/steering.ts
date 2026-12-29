import { LayerKind, SUB_LAYERS } from '../world/map.ts';
import { STOREY, TILE_HEIGHT, TILE_WIDTH } from '../world/grid.ts';
import type { Moving, Pointed, Target } from '../controls.ts';
import { tileOf, towards, UNITS_PER_TILE, type Direction, type Spot, type TileXY } from './walk.ts';
import type { Placed } from '../world/scene.ts';
import { Way, type Walkable } from './way.ts';

/** What a click on something is for, such as taking it. */
export interface Goal {
  readonly tile: TileXY;
  readonly level: number;
  /** Whether it is close enough from there. */
  near(at: Spot): boolean;
  /** Does it. */
  meet(): void;
  /** There is no way to it. */
  fail(): void;
  /** It may walk away. Then the player goes after it, until it is met or over or they want something else. */
  readonly follows?: true;
  /** It is never met: the player stays with it. */
  readonly stays?: true;
  isOver?(): boolean;
  /** Nobody goes after it any more. */
  ended?(): void;
}
/** So many times in a row, looking for a way may lead no nearer to somebody who is followed. */
const TRIES = 3;

/** What steering takes from the game. */
export interface Wheel {
  readonly spot: Spot;
  readonly walkable: Walkable | undefined;
  /** The server has answered every step, so the player is where the page has them. */
  readonly settled: boolean;
  /** The player wants something else than before. */
  changed(): void;
  /** Uses the stairs or whatever else is on the player's tile. */
  use(): void;
  /** The player clicks something, whatever it is, and no longer means what they clicked before. */
  clicked?(): void;
  /** What a thing can be clicked for, if anything. */
  goal(placed: Placed): Goal | undefined;
  /** What the sign above somebody can be clicked for. */
  meant(who: number): Goal | undefined;
  /** Who is there, if anybody can be the target, and making them that. */
  someone(target: Target): number | undefined;
  choose(who: number): void;
  /** Whether a door there will not open. */
  isLocked(at: TileXY): boolean;
  /** The player went to something, but cannot get onto its tile. */
  stopped(at: TileXY): void;
}

const along = (right: number, down: number): { readonly x: number; readonly y: number } => {
  const [across, along] = [right / TILE_WIDTH, down / TILE_HEIGHT];
  return { x: across + along, y: along - across };
};
/** Where the player points, along the ground, unless it is right beside the character. */
export const pointedTo = ({ towards: to }: Pointed): { readonly x: number; readonly y: number } | undefined => to && along(...to);

/** Where the player wants to go: by keys, towards the pointer or a finger, or to a place that was clicked. */
export class Steering implements Moving {
  readonly #wheel: Wheel;
  #pushed: Direction = [0, 0];
  #aimed: Direction | undefined;
  /** The character has sat down while something was held to walk. Until that is let go of, it does not count: how far the keys pushed, and whether the pointer or a finger did. */
  #muted: { keys: number; aims: boolean } = { keys: 0, aims: false };
  #way: Way | undefined;
  /** What was clicked, to be used at the end of the way. */
  #thing: TileXY | undefined;
  /** Or to be taken or opened as soon as it can be reached. */
  #goal: Goal | undefined;
  /** Where somebody who is followed was when the way was last looked for, and how often it has ended without leading the player away from `from`. */
  #sought: { readonly tile: TileXY; readonly from: Spot; readonly tries: number } | undefined;

  constructor(wheel: Wheel) { this.#wheel = wheel; }

  /** Whether the player wants to go anywhere. */
  get active(): boolean { return this.#aimed !== undefined || this.#way !== undefined || this.#goal?.follows === true || this.#pushed.some((part) => part !== 0); }

  /** On the screen, up is north-west and right is north-east. */
  push(right: number, down: number): void {
    const [x, y, far] = [right + down, down - right, Math.abs(right) + Math.abs(down)];
    // Less than before means that one of the keys was let go of, and more that another one was pressed. Only for two
    // keys that point against each other that is not so.
    const isMuted = far > 0 && far < this.#muted.keys;
    this.#muted.keys = isMuted ? far : 0;
    if (isMuted) return;
    if (x === this.#pushed[0] && y === this.#pushed[1]) return;
    this.#pushed = [x, y];
    if (x !== 0 || y !== 0) this.#drop();
    this.#wheel.changed();
  }

  /** Any direction, by pixels on the screen. */
  aim(right: number, down: number): void {
    const stops = right === 0 && down === 0;
    if (this.#muted.aims && !stops) return;
    this.#muted.aims = false;
    this.#aimed = stops ? undefined : towards({ x: 0, y: 0 }, along(right, down));
    this.#drop();
    this.#wheel.changed();
  }

  /** Whatever the player was on the way to does not count any more. */
  #drop(): void {
    this.#way = this.#sought = undefined;
    const goal = this.#goal;
    if (!goal?.follows) return;
    this.#goal = undefined;
    goal.ended?.();
  }

  /** Goes after somebody, or no more. */
  follow(goal: Goal | undefined): void {
    if (!goal && !this.#goal?.follows) return;
    if (this.#goal !== goal) this.#drop();
    [this.#goal, this.#thing] = [goal, undefined];
    this.#wheel.changed();
  }

  isSomeone(target: Target): boolean { return this.#wheel.someone(target) !== undefined; }

  choose(target: Target): void {
    const who = this.#wheel.someone(target);
    if (who !== undefined) this.#wheel.choose(who);
  }

  click({ who, placed, tile }: Target): void {
    const { spot, walkable } = this.#wheel;
    if (!walkable) return;
    const { x, y } = tileOf(spot);
    this.#drop();
    this.#wheel.clicked?.();
    this.#goal = (who === undefined ? undefined : this.#wheel.meant(who)) ?? (placed && this.#wheel.goal(placed));
    if (this.#goal?.follows) return this.follow(this.#goal);
    if (this.#goal?.level === spot.level) {
      [this.#thing, this.#way] = [undefined, new Way(spot, this.#goal.tile, walkable)];
      this.#meet(spot);
      return this.#wheel.changed();
    }
    this.#goal = undefined;
    const isThing = placed !== undefined && placed.level === spot.level && this.#means(placed, walkable);
    let goal: TileXY | undefined;
    if (isThing) goal = placed;
    else if (tile ?? placed) {
      const [column, row, level] = tile ?? [placed!.x, placed!.y, placed!.level];
      // What is on another level is taken for the place behind it on the screen, on the player's own.
      const up = Math.round(((level - spot.level) * STOREY) / TILE_HEIGHT);
      goal = { x: column - up, y: row - up };
    }
    if (!goal) return;
    this.#way = undefined;
    if (isThing && goal.x === x && goal.y === y) this.#wheel.use();
    else {
      this.#way = new Way(spot, { x: goal.x, y: goal.y }, walkable);
      this.#thing = isThing ? goal : undefined;
    }
    this.#wheel.changed();
  }

  /** Whether a click means the thing itself, and not the ground behind it: what lies around, doors, and what one can stand on, such as stairs. */
  #means({ object, x, y }: Placed, { ground }: Walkable): boolean {
    const kind = object.layer % SUB_LAYERS;
    if (kind === LayerKind.ITEM || kind === LayerKind.ITEM2) return true;
    if (kind !== LayerKind.WALL) return false;
    const { solid, radius } = ground(x, y);
    return (!solid && radius === 0) || this.#wheel.isLocked({ x, y });
  }

  /** The way that was being walked leads nowhere now. */
  forget(): void { this.#drop(); }

  /** The player looks away, so nothing held counts as held. */
  rest(): void {
    [this.#pushed, this.#aimed] = [[0, 0], undefined];
    this.#drop();
    this.#wheel.changed();
  }

  /** The character sits down. What is still held to walk does not make it stand up again; what is pressed from now on does. */
  sit(): void {
    const [x, y] = this.#pushed;
    // Back to the way it was pushed on the screen.
    if (x !== 0 || y !== 0) this.#muted.keys = Math.abs(x - y) / 2 + Math.abs(x + y) / 2;
    if (this.#aimed) this.#muted.aims = true;
    this.rest();
  }

  /** Whether what the player came for is close enough by now. It is done once the server knows that, too: a request may overtake steps. */
  #meet(at: Spot): boolean {
    const goal = this.#goal;
    if (!goal?.near(at)) return false;
    if (!this.#wheel.settled) return true;
    [this.#goal, this.#way] = [undefined, undefined];
    goal.meet();
    return true;
  }

  /** The next step after somebody who may walk, too. */
  #after(goal: Goal, at: Spot, walkable: Walkable): Direction | undefined {
    if (goal.isOver?.() || goal.level !== at.level) return void this.#drop();
    if (goal.near(at)) {
      this.#way = this.#sought = undefined;
      if (goal.stays || !this.#wheel.settled) return undefined;
      this.#goal = undefined;
      return void goal.meet();
    }
    const { tile } = goal;
    if (!this.#way || this.#sought?.tile.x !== tile.x || this.#sought.tile.y !== tile.y) {
      this.#way = new Way(at, tile, walkable);
      this.#sought = { tile, from: this.#sought?.from ?? at, tries: this.#sought?.tries ?? 0 };
    }
    const next = this.#way.next(at, walkable);
    if (next) return next;
    this.#way = undefined;
    const { from, tries } = this.#sought;
    const hasMoved = from.level !== at.level || Math.hypot(at.x - from.x, at.y - from.y) > UNITS_PER_TILE / 2;
    this.#sought = { tile, ...(hasMoved ? { from: at, tries: 1 } : { from, tries: tries + 1 }) };
    if (this.#sought.tries < TRIES) return undefined;
    this.#drop();
    return void goal.fail();
  }

  /** Where the next step goes. */
  want(at: Spot): Direction | undefined {
    const led = this.#aimed ?? (this.#pushed[0] !== 0 || this.#pushed[1] !== 0 ? this.#pushed : undefined);
    if (led) {
      // What was clicked meanwhile is behind the player when the key is let go.
      this.#drop();
      return led;
    }
    const { walkable } = this.#wheel;
    if (this.#goal?.follows) return walkable && this.#after(this.#goal, at, walkable);
    if (!this.#way || !walkable || this.#meet(at)) return undefined;
    const next = this.#way.next(at, walkable);
    if (next) return next;
    const [{ arrived }, thing, goal] = [this.#way, this.#thing, this.#goal];
    [this.#way, this.#goal] = [undefined, undefined];
    if (goal) return void goal.fail();
    if (thing) arrived ? this.#wheel.use() : this.#wheel.stopped(thing);
    return undefined;
  }
}
