import { EDGE } from '../assets/outline.ts';
import type { Outline } from '../assets/art.ts';
import type { Spot } from './overlay.ts';
import type { Placed } from './scene.ts';

/** Where something stands on the screen: the front corner of its tiles, how far the middle of its picture's lower edge is off that, and its size, in art pixels. */
export interface Stand { readonly foot: Spot; readonly offset: readonly [number, number]; readonly width: number; readonly height: number }

/** What finding needs of the drawn world. */
export interface Drawn {
  /** What lies in sight on the player's level. */
  lying(): Iterable<Placed>;
  /** Those who are drawn apart from the tiles and can be attacked. They show through walls anyway. */
  living?(): Iterable<Placed>;
  stand(id: number): Stand | undefined;
  /** The outline of its art, once there is one. */
  outline(id: number): Outline | undefined;
  /** Shows something through what covers it, or no longer. */
  reveal(id: number, shown: { readonly outline: Outline | undefined } | undefined): void;
  /** Keeps these doors from showing through walls, for then nothing would show through them. */
  solid(doors: ReadonlySet<number>): void;
}

export interface Screen {
  readonly width: number;
  readonly height: number;
  /** Screen pixels per art pixel. */
  readonly zoom: number;
  place(spot: Spot): readonly [number, number];
  /** What shows at a point. */
  pick(x: number, y: number): Placed | undefined;
}

/** Where to look first, as parts of a thing's width and height. */
const PARTS = [0.1, 0.3, 0.5, 0.7, 0.9];
/** Things looked at in one frame. Each takes up to 49 picks. */
export const AT_ONCE = 8;

/**
 * Finds what lies behind walls, trees and the like, such as the loot of an
 * enemy. It knows only what the server shows this player: it is the picture
 * that hides these things, not the game.
 */
export class Finds {
  readonly #world: Drawn;
  /** Whether a thing belongs to the place, or undefined where nobody knows. */
  readonly #fixed: (placed: Placed) => boolean | undefined;
  /** What is hidden, with the doors that hide it. */
  readonly #hidden = new Map<number, { readonly placed: Placed; readonly doors: readonly number[] }>();
  /** What has been looked at in this round. */
  readonly #done = new Set<number>();

  constructor(world: Drawn, fixed: (placed: Placed) => boolean | undefined) {
    this.#world = world;
    this.#fixed = fixed;
  }

  /** Looks at some of what the last frame showed, a few things at a time. Tells whether that was all of it. */
  look(screen: Screen): boolean {
    const there = new Set<number>();
    let left = AT_ONCE;
    let all = true;
    for (const placed of this.#world.lying()) {
      const { id } = placed;
      there.add(id);
      if (this.#done.has(id)) continue;
      if (left === 0) {
        all = false;
        continue;
      }
      this.#done.add(id);
      const fixed = this.#fixed(placed);
      if (fixed !== true) left -= 1;
      const doors = fixed === true ? undefined : this.#covered(placed, screen);
      if (doors) this.#hidden.set(id, { placed, doors });
      else this.#hidden.delete(id);
      // Where furniture cannot be told from loot, an outline around all of it would be too much.
      this.#world.reveal(id, doors && { outline: fixed === false ? this.#world.outline(id) : undefined });
    }
    for (const id of this.#hidden.keys()) if (!there.has(id)) {
      this.#hidden.delete(id);
      this.#world.reveal(id, undefined);
    }
    this.#world.solid(new Set([...this.#hidden.values()].flatMap(({ doors }) => doors)));
    if (all) this.#done.clear();
    return all;
  }

  /** What was found behind something that shows at a point of the screen. */
  at(x: number, y: number, front: Placed, screen: Screen): number | undefined {
    // An exit is there to be clicked itself.
    if (front.object.exit) return undefined;
    const inside = (id: number) => {
      const box = this.#box(id, screen);
      return box !== undefined && x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height;
    };
    // They are drawn on their own level only, and a door is clicked for itself.
    if (!front.object.door && front.object.layer % 7 >= 2) for (const one of this.#world.living?.() ?? []) if (one.level === front.level && this.#before(front, one) && inside(one.id)) return one.id;
    for (const [id, { placed }] of this.#hidden) {
      // Something beside or behind a thing may show within its box, as may the ground around it.
      if (!this.#before(front, placed) || (front.level === placed.level && front.object.layer % 7 < 2)) continue;
      if (inside(id)) return id;
    }
    return undefined;
  }

  #box(id: number, { zoom, place }: Screen) {
    const stand = this.#world.stand(id);
    if (!stand) return undefined;
    const [x, y] = place(stand.foot);
    const [width, height] = [stand.width * zoom, stand.height * zoom];
    return { left: x - width / 2 + stand.offset[0] * zoom, top: y - height + stand.offset[1] * zoom, width, height };
  }

  /** Whether something stands before a thing, and not behind it or under it. */
  #before(one: Placed, thing: Placed): boolean {
    const kind = one.object.layer % 7;
    if ([2, 3, 5].includes(kind) || one.level < thing.level) return false;
    if (one.level > thing.level) return true;
    const [its, at] = [this.#front(one), this.#front(thing)];
    return its > at || (its === at && kind > 3);
  }

  /** The row of tiles, counted down the screen, on which something stands. */
  #front({ id, x, y }: Placed): number {
    const foot = this.#world.stand(id)?.foot;
    return foot ? foot.x + foot.y - 1 : x + y;
  }

  /** The doors that cover a thing if more than half of it is covered, by whatever; else nothing. */
  #covered(placed: Placed, screen: Screen): readonly number[] | undefined {
    const { id } = placed;
    const box = this.#box(id, screen);
    // Off the screen nothing is known, so it stays as it was.
    if (!box || box.left + box.width < 0 || box.top + box.height < 0 || box.left > screen.width || box.top > screen.height) return this.#hidden.get(id)?.doors;
    const cover = (across: number, down: number) => {
      const found = screen.pick(box.left + across * screen.zoom, box.top + down * screen.zoom);
      return found && found.id !== id && this.#before(found, placed) ? found : undefined;
    };
    const { width, height } = this.#world.stand(id)!;
    // Most things lie in the open, and need no closer look.
    if (!PARTS.some((down) => PARTS.some((across) => cover(across * width, down * height)))) return undefined;
    const outline = this.#world.outline(id);
    if (!outline) return this.#hidden.get(id)?.doors;
    const [wide, high] = [width / (outline.sprite.frame.width - 2 * EDGE), height / (outline.sprite.frame.height - 2 * EDGE)];
    const covers = outline.points.flatMap(([x, y]) => cover((x + 0.5) * wide, (y + 0.5) * high) ?? []);
    // What is half hidden stays as it is, lest it flickers.
    const [twice, all] = [2 * covers.length, outline.points.length];
    if (twice < all || (twice === all && !this.#hidden.has(id))) return undefined;
    return covers.filter(({ object }) => object.door).map((one) => one.id);
  }
}
