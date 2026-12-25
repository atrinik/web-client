import { LayerKind, SUB_LAYERS } from '../world/map.ts';
import { STOREY, TILE_HEIGHT, TILE_WIDTH } from '../world/grid.ts';
import type { Moving, Target } from '../controls.ts';
import { tileOf, towards, type Direction, type Spot, type TileXY } from './walk.ts';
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
}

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
  /** What a thing can be clicked for, if anything. */
  goal(placed: Placed): Goal | undefined;
  /** Whether a door there will not open. */
  isLocked(at: TileXY): boolean;
  /** The player went to something, but cannot get onto its tile. */
  stopped(at: TileXY): void;
}

/** Where the player wants to go: by keys, towards the pointer or a finger, or to a place that was clicked. */
export class Steering implements Moving {
  readonly #wheel: Wheel;
  #pushed: Direction = [0, 0];
  #aimed: Direction | undefined;
  #way: Way | undefined;
  /** What was clicked, to be used at the end of the way. */
  #thing: TileXY | undefined;
  /** Or to be taken or opened as soon as it can be reached. */
  #goal: Goal | undefined;

  constructor(wheel: Wheel) { this.#wheel = wheel; }

  /** Whether the player wants to go anywhere. */
  get active(): boolean { return this.#aimed !== undefined || this.#way !== undefined || this.#pushed.some((part) => part !== 0); }

  /** On the screen, up is north-west and right is north-east. */
  push(right: number, down: number): void {
    const [x, y] = [right + down, down - right];
    if (x === this.#pushed[0] && y === this.#pushed[1]) return;
    this.#pushed = [x, y];
    if (x !== 0 || y !== 0) this.#way = undefined;
    this.#wheel.changed();
  }

  /** Any direction, by pixels on the screen. */
  aim(right: number, down: number): void {
    const [across, along] = [right / TILE_WIDTH, down / TILE_HEIGHT];
    this.#aimed = right === 0 && down === 0 ? undefined : towards({ x: 0, y: 0 }, { x: across + along, y: along - across });
    this.#way = undefined;
    this.#wheel.changed();
  }

  click({ placed, tile }: Target): void {
    const { spot, walkable } = this.#wheel;
    if (!walkable) return;
    const { x, y } = tileOf(spot);
    this.#goal = placed && this.#wheel.goal(placed);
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
  forget(): void { this.#way = undefined; }

  /** The player looks away, so nothing held counts as held. */
  rest(): void {
    [this.#pushed, this.#aimed, this.#way] = [[0, 0], undefined, undefined];
    this.#wheel.changed();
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

  /** Where the next step goes. */
  want(at: Spot): Direction | undefined {
    const led = this.#aimed ?? (this.#pushed[0] !== 0 || this.#pushed[1] !== 0 ? this.#pushed : undefined);
    if (led) {
      // What was clicked meanwhile is behind the player when the key is let go.
      this.#way = undefined;
      return led;
    }
    const { walkable } = this.#wheel;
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
