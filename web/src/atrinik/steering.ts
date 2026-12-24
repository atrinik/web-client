import { LayerKind, SUB_LAYERS } from '../world/map.ts';
import { STOREY, TILE_HEIGHT, TILE_WIDTH } from '../world/grid.ts';
import type { Moving, Target } from '../controls.ts';
import { tileOf, towards, type Direction, type Spot, type TileXY } from './walk.ts';
import { Way, type Walkable } from './way.ts';

/** What steering takes from the game. */
export interface Wheel {
  readonly spot: Spot;
  readonly walkable: Walkable | undefined;
  /** The player wants something else than before. */
  changed(): void;
  /** Uses the stairs or whatever else is on the player's tile. */
  use(): void;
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
    const isThing = placed !== undefined && placed.level === spot.level && placed.object.layer % SUB_LAYERS !== LayerKind.FLOOR && placed.object.layer % SUB_LAYERS !== LayerKind.FLOOR_MASK;
    let goal: TileXY | undefined;
    if (isThing) goal = placed;
    else if (tile) {
      // What is on another level is taken for the place behind it on the screen, on the player's own.
      const up = Math.round(((tile[2] - spot.level) * STOREY) / TILE_HEIGHT);
      goal = { x: tile[0] - up, y: tile[1] - up };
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

  /** The way that was being walked leads nowhere now. */
  forget(): void { this.#way = undefined; }

  /** The player looks away, so nothing held counts as held. */
  rest(): void {
    [this.#pushed, this.#aimed, this.#way] = [[0, 0], undefined, undefined];
    this.#wheel.changed();
  }

  /** Where the next step goes. */
  want(at: Spot): Direction | undefined {
    if (this.#aimed) return this.#aimed;
    if (this.#pushed[0] !== 0 || this.#pushed[1] !== 0) return this.#pushed;
    const { walkable } = this.#wheel;
    if (!this.#way || !walkable) return undefined;
    const next = this.#way.next(at, walkable);
    if (next) return next;
    const [{ arrived }, thing] = [this.#way, this.#thing];
    this.#way = undefined;
    if (thing) arrived ? this.#wheel.use() : this.#wheel.stopped(thing);
    return undefined;
  }
}
