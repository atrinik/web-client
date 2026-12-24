import type { Walker } from '@seraphinastudios/tilewright-pack/walk';
import { tileOf, towards, UNITS_PER_TILE, type Direction, type Ground, type Spot, type TileXY } from './walk.ts';

/** The search looks no further than half of this from the player, along x and y. */
const WINDOW = 128;
const HALF = WINDOW / 2;
/** And at no more tiles than this, so that a click never costs a frame. */
const MOST = 5000;
const DIAGONAL = Math.SQRT2;
const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;
/** How far ahead the walker looks for a straight line, in tiles. */
const AHEAD = 12;
/** A tile is reached this near to its middle, in steps. Half of one would be enough, if directions were not rounded: then a step could lead to and fro for ever. */
const NEAR = 0.55;
/** So many steps without getting anywhere end the walk. */
const STUCK = 8;

/** Whether an exit on a tile takes along whoever steps on it. */
export type Exits = (x: number, y: number) => boolean;
/** What the search knows of each tile of its window. */
const Kind = { UNKNOWN: 0, FREE: 1, ROUND: 2, SOLID: 3 } as const;
const [kinds, heights, costs, came, closed] = [new Uint8Array(WINDOW ** 2), new Int32Array(WINDOW ** 2), new Float32Array(WINDOW ** 2), new Int8Array(WINDOW ** 2), new Uint8Array(WINDOW ** 2)];

/** Tiles to look at, the most promising first. */
class Queue {
  readonly #tiles: number[] = [];
  readonly #ranks: number[] = [];
  get size(): number { return this.#tiles.length; }
  push(tile: number, rank: number): void {
    let at = this.#tiles.length;
    while (at > 0) {
      const up = (at - 1) >> 1;
      if (this.#ranks[up]! <= rank) break;
      [this.#tiles[at], this.#ranks[at]] = [this.#tiles[up]!, this.#ranks[up]!];
      at = up;
    }
    [this.#tiles[at], this.#ranks[at]] = [tile, rank];
  }
  pop(): number {
    const first = this.#tiles[0]!;
    const [tile, rank] = [this.#tiles.pop()!, this.#ranks.pop()!];
    const { length } = this.#tiles;
    if (length === 0) return first;
    let at = 0;
    for (;;) {
      let down = 2 * at + 1;
      if (down >= length) break;
      if (down + 1 < length && this.#ranks[down + 1]! < this.#ranks[down]!) down += 1;
      if (this.#ranks[down]! >= rank) break;
      [this.#tiles[at], this.#ranks[at]] = [this.#tiles[down]!, this.#ranks[down]!];
      at = down;
    }
    [this.#tiles[at], this.#ranks[at]] = [tile, rank];
    return first;
  }
}

/**
 * The tiles to walk over to another one, without the first, or to the nearest
 * one that can be reached. `ground` says what stops the body, `climb` how much
 * higher the next tile may be, and `takesAlong` where an exit takes whoever steps
 * on it: no way leads over one, unless it is the goal. Whoever has a better search can put it here.
 */
export function findWay(ground: Ground, from: TileXY, to: TileXY, climb: number, takesAlong: Exits = () => false): readonly TileXY[] {
  const [left, top] = [from.x - HALF, from.y - HALF];
  for (const list of [kinds, closed]) list.fill(0);
  costs.fill(Infinity);
  const look = (at: number): number => {
    if (kinds[at] === Kind.UNKNOWN) {
      const [x, y] = [left + (at % WINDOW), top + Math.floor(at / WINDOW)];
      const { height, solid, radius } = ground(x, y);
      // The body's middle must not even touch its corner.
      kinds[at] = solid || (takesAlong(x, y) && !(x === to.x && y === to.y)) ? Kind.SOLID : radius > 0 ? Kind.ROUND : Kind.FREE;
      heights[at] = height;
    }
    return kinds[at]!;
  };
  const [goalX, goalY] = [to.x - left, to.y - top];
  /** The shortest way there could be. */
  const guess = (at: number): number => {
    const [dx, dy] = [Math.abs((at % WINDOW) - goalX), Math.abs(Math.floor(at / WINDOW) - goalY)];
    return Math.max(dx, dy) + (DIAGONAL - 1) * Math.min(dx, dy);
  };
  const start = HALF * WINDOW + HALF;
  look(start);
  costs[start] = 0;
  const queue = new Queue();
  queue.push(start, guess(start));
  let [best, nearest] = [start, guess(start)];
  for (let count = 0; queue.size > 0 && count < MOST; count += 1) {
    const at = queue.pop();
    if (closed[at]) { count -= 1; continue; }
    closed[at] = 1;
    const left = guess(at);
    if (left < nearest) [best, nearest] = [at, left];
    if (left === 0) break;
    const [x, y, height] = [at % WINDOW, Math.floor(at / WINDOW), heights[at]!];
    for (let side = 0; side < SIDES.length; side += 1) {
      const [dx, dy] = SIDES[side]!;
      if (x + dx < 0 || y + dy < 0 || x + dx >= WINDOW || y + dy >= WINDOW) continue;
      const next = at + dy * WINDOW + dx;
      if (closed[next] || look(next) !== Kind.FREE || heights[next]! - height > climb) continue;
      const isDiagonal = dx !== 0 && dy !== 0;
      if (isDiagonal) {
        // The way leads over the corner of two more. A wall there is in the way, a tree is not.
        const [one, other, low] = [at + dx, at + dy * WINDOW, Math.min(height, heights[next]!)];
        if (look(one) === Kind.SOLID || look(other) === Kind.SOLID || heights[one]! - low > climb || heights[other]! - low > climb) continue;
      }
      const cost = costs[at]! + (isDiagonal ? DIAGONAL : 1);
      if (cost >= costs[next]!) continue;
      costs[next] = cost;
      came[next] = side;
      queue.push(next, cost + guess(next));
    }
  }
  const way: TileXY[] = [];
  for (let at = best; at !== start;) {
    way.push({ x: left + (at % WINDOW), y: top + Math.floor(at / WINDOW) });
    const [dx, dy] = SIDES[came[at]!]!;
    at -= dy * WINDOW + dx;
  }
  return way.reverse();
}

const middle = ({ x, y }: TileXY) => ({ x: (x + 0.5) * UNITS_PER_TILE, y: (y + 0.5) * UNITS_PER_TILE });

/** What walking along a way takes: the rule, and the ground with all doors open that may open. */
export interface Walkable {
  readonly walker: Walker;
  readonly ground: Ground;
  /** The same with the doors as they are. */
  readonly groundNow: Ground;
  readonly speed: number;
  readonly climb: number;
  readonly takesAlong: Exits;
  /** Counts the changes of those exits. */
  readonly exits: number;
}

/** A way that is being walked. It cuts corners where nothing is in the way. */
export class Way {
  readonly level: number;
  readonly #goal: TileXY;
  #left: readonly TileXY[];
  #last: Spot | undefined;
  #still = 0;
  #searched = 1;
  /** The exits that were known at the last search. */
  #exits: number;
  /** The place was reached, and not only one near it. */
  arrived = false;

  constructor(from: Spot, goal: TileXY, walkable: Walkable) {
    [this.level, this.#goal, this.#exits] = [from.level, goal, walkable.exits];
    this.#left = this.#search(from, walkable);
  }

  #search(from: Spot, { ground, climb, takesAlong, exits }: Walkable): readonly TileXY[] {
    this.#exits = exits;
    return findWay(ground, tileOf(from), this.#goal, climb, takesAlong);
  }

  /** The next step; nothing at the end, or where there is no getting on. */
  next(at: Spot, walkable: Walkable): Direction | undefined {
    if (at.level !== this.level) return undefined;
    const planned = this.#next(at, walkable);
    if (!planned || !this.#leadsAlong(at, planned, walkable)) return planned;
    // Whoever slid along a closed door is not where the way goes.
    this.#left = this.#search(at, walkable);
    const other = this.#next(at, walkable);
    return other && this.#leadsAlong(at, other, walkable) ? undefined : other;
  }

  /** Whether a step ends on another tile with an exit that takes people along, and not on the goal. A closed door is still in the way of the step that opens it. */
  #leadsAlong(at: Spot, direction: Direction, { walker, ground, groundNow, takesAlong }: Walkable): boolean {
    const from = tileOf(at);
    return [ground, groundNow].some((ground) => {
      const to = tileOf(walker.step(ground, at, ...direction));
      return (to.x !== from.x || to.y !== from.y) && (to.x !== this.#goal.x || to.y !== this.#goal.y) && takesAlong(to.x, to.y);
    });
  }

  #next(at: Spot, walkable: Walkable): Direction | undefined {
    this.#still = this.#last && this.#last.x === at.x && this.#last.y === at.y ? this.#still + 1 : 0;
    this.#last = at;
    if (this.#still > STUCK) {
      // A door did not open, or something is known now that was not. One more try.
      if (this.#searched > 1) return undefined;
      this.#searched += 1;
      this.#still = 0;
      this.#left = this.#search(at, walkable);
    }
    // The server tells of an exit only once it was in sight, and that may be on the way.
    if (this.#exits !== walkable.exits) this.#left = this.#search(at, walkable);
    if (this.#left.length > 1 && straight(at, this.#left[1]!, this.#goal, walkable)) this.#left = this.#left.slice(1);
    while (this.#left[0]) {
      const aim = middle(this.#left[0]);
      // A step is never shorter than others.
      if (Math.hypot(aim.x - at.x, aim.y - at.y) > NEAR * walkable.speed * UNITS_PER_TILE) return towards(at, aim);
      this.#left = this.#left.slice(1);
    }
    const { x, y } = tileOf(at);
    this.arrived = x === this.#goal.x && y === this.#goal.y;
    return undefined;
  }
}

/** Whether nothing at all is in the way of a straight walk, exits that take people along included. */
function straight(from: Spot, tile: TileXY, goal: TileXY, { walker, ground, speed, takesAlong }: Walkable): boolean {
  const step = speed * UNITS_PER_TILE;
  const to = middle(tile);
  let at: { readonly x: number; readonly y: number } = from;
  for (let left = Math.ceil((AHEAD * UNITS_PER_TILE) / step); left > 0; left -= 1) {
    if (Math.hypot(to.x - at.x, to.y - at.y) <= step / 2) return true;
    const after = walker.step(ground, at, ...towards(at, to));
    const { x, y } = tileOf(after);
    if (after.touched.length > 0 || (takesAlong(x, y) && !(x === goal.x && y === goal.y))) return false;
    at = after;
  }
  return false;
}
