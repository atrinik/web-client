import { EDGE } from '../assets/outline.ts';
import type { Outline } from '../assets/art.ts';
import type { Spot } from './overlay.ts';
import type { Placed } from './scene.ts';

/** Where something stands on the screen: the middle of its lower edge, and its size in art pixels. */
export interface Stand { readonly foot: Spot; readonly width: number; readonly height: number }

/** What finding needs of the drawn world. */
export interface Drawn {
  /** What lies in sight on the player's level. */
  lying(): Iterable<Placed>;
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

/** Whether what is hidden behind something can be pointed at through it: not through creatures, other things and exits. */
export const isScenery = ({ object }: Placed): boolean => !object.exit && ![2, 3, 5].includes(object.layer % 7);

/**
 * Finds what lies behind walls, trees and the like, such as the loot of an
 * enemy. It knows only what the server shows this player: it is the picture
 * that hides these things, not the game.
 */
export class Finds {
  readonly #world: Drawn;
  /** Whether a thing belongs to the place, or undefined where nobody knows. */
  readonly #fixed: (placed: Placed) => boolean | undefined;
  readonly #hidden = new Set<number>();

  constructor(world: Drawn, fixed: (placed: Placed) => boolean | undefined) {
    this.#world = world;
    this.#fixed = fixed;
  }

  /** Looks at what the last frame showed. */
  look(screen: Screen): void {
    const there = new Set<number>();
    const doors = new Set<number>();
    for (const placed of this.#world.lying()) {
      const { id } = placed;
      there.add(id);
      const fixed = this.#fixed(placed);
      const hidden = fixed !== true && this.#covered(placed, screen, doors);
      if (hidden) this.#hidden.add(id);
      else this.#hidden.delete(id);
      // Where furniture cannot be told from loot, an outline around all of it would be too much.
      this.#world.reveal(id, hidden ? { outline: fixed === false ? this.#world.outline(id) : undefined } : undefined);
    }
    for (const id of this.#hidden) if (!there.has(id)) {
      this.#hidden.delete(id);
      this.#world.reveal(id, undefined);
    }
    this.#world.solid(doors);
  }

  /** What was found behind the scenery at a point of the screen. */
  at(x: number, y: number, screen: Screen): number | undefined {
    for (const id of this.#hidden) {
      const box = this.#box(id, screen);
      if (box && x >= box.left && x < box.left + box.width && y >= box.top && y < box.top + box.height) return id;
    }
    return undefined;
  }

  #box(id: number, { zoom, place }: Screen) {
    const stand = this.#world.stand(id);
    if (!stand) return undefined;
    const [x, y] = place(stand.foot);
    const [width, height] = [stand.width * zoom, stand.height * zoom];
    return { left: x - width / 2, top: y - height, width, height };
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

  /** Whether more than half of a thing is covered. If so, it notes the doors that do. */
  #covered(placed: Placed, screen: Screen, doors: Set<number>): boolean {
    const { id } = placed;
    const box = this.#box(id, screen);
    // Off the screen nothing is known, so it stays as it was.
    if (!box || box.left + box.width < 0 || box.top + box.height < 0 || box.left > screen.width || box.top > screen.height) return this.#hidden.has(id);
    const cover = (across: number, down: number) => {
      const found = screen.pick(box.left + across * screen.zoom, box.top + down * screen.zoom);
      return found && found.id !== id && this.#before(found, placed) ? found : undefined;
    };
    const { width, height } = this.#world.stand(id)!;
    // Most things lie in the open, and need no closer look.
    if (!PARTS.some((down) => PARTS.some((across) => cover(across * width, down * height)))) return false;
    const outline = this.#world.outline(id);
    if (!outline) return this.#hidden.has(id);
    const [wide, high] = [width / (outline.sprite.frame.width - 2 * EDGE), height / (outline.sprite.frame.height - 2 * EDGE)];
    const covers = outline.points.flatMap(([x, y]) => cover((x + 0.5) * wide, (y + 0.5) * high) ?? []);
    // What is half hidden stays as it is, lest it flickers.
    const [twice, all] = [2 * covers.length, outline.points.length];
    if (twice < all || (twice === all && !this.#hidden.has(id))) return false;
    for (const one of covers) if (one.object.door) doors.add(one.id);
    return true;
  }
}
