import type { World, WorldObjectInput } from '@seraphinastudios/tilewright-render';

/** How long something takes to appear or to go. */
export const FADE_MS = 250;
/** Steps in which a shadow fades: the renderer works out the ground around it for each. */
const SHADOW_STEPS = 4;
const TINY = 1e-6;

interface Fade {
  readonly key: string;
  /** How it looks when all of it shows. */
  look: Pick<WorldObjectInput, 'alpha' | 'shadow'>;
  /** The part of it that shows, and when that was. */
  part: number;
  at: number;
  readonly going: boolean;
  step: number;
}

/** Objects of a world that are appearing or going. What goes is nothing but a picture: it cannot be picked. */
export class Fades {
  readonly #world: World;
  readonly #all = new Map<number, Fade>();
  /** What is going, by what it was. */
  readonly #ghosts = new Map<string, number>();

  constructor(world: World) { this.#world = world; }

  /** Puts an object that shows from `part` on, or as far as it had already come. */
  put(key: string, object: WorldObjectInput, part: number, now: number): void {
    const fade = this.#all.get(object.id) ?? (part < 1 ? { key, look: object, part, at: now, going: false, step: -1 } : undefined);
    this.#world.put(object);
    if (!fade) return;
    fade.look = object;
    fade.step = -1;
    this.#all.set(object.id, fade);
    this.#show(object.id, fade);
  }

  /** Keeps something that is appearing from it, as long as its picture is on the way. */
  hold(id: number): void {
    const fade = this.#all.get(id);
    if (!fade || fade.going) return;
    fade.part = 0;
    this.#show(id, fade);
  }

  /** Lets an object go. `key` tells what it was, should it come back meanwhile. */
  leave(key: string, id: number, now: number): void {
    const object = this.#world.get(id);
    if (!object) return;
    this.recall(key);
    const before = this.#all.get(id);
    this.#world.update(id, { pickable: false });
    this.#all.set(id, { key, look: before?.look ?? object, part: before?.part ?? 1, at: now, going: true, step: before?.step ?? SHADOW_STEPS });
    this.#ghosts.set(key, id);
  }

  /** Takes the picture of something that is going away at once, and tells how much of it still showed. */
  recall(key: string): number {
    const id = this.#ghosts.get(key);
    if (id === undefined) return 0;
    const { part } = this.#all.get(id)!;
    this.#world.remove(id);
    this.forget(id);
    return part;
  }

  /** The part of an object that shows. */
  part(id: number): number { return this.#all.get(id)?.part ?? 1; }

  /** The object is gone from the world, or somebody else's. */
  forget(id: number): void {
    const fade = this.#all.get(id);
    if (fade?.going) this.#ghosts.delete(fade.key);
    this.#all.delete(id);
  }

  /** Takes away at once what is going on levels that are not there any more. */
  drop(gone: (level: number) => boolean): void {
    for (const id of [...this.#ghosts.values()]) if (gone(this.#world.get(id)?.level ?? 0)) {
      this.#world.remove(id);
      this.forget(id);
    }
  }

  /** Goes on to a time. What is appearing waits as long as `isHeld` says. */
  frame(now: number, isHeld: (id: number) => boolean): void {
    for (const [id, fade] of this.#all) {
      const change = !fade.going && isHeld(id) ? 0 : Math.max(0, now - fade.at) / FADE_MS;
      fade.at = Math.max(now, fade.at);
      const part = fade.part + (fade.going ? -change : change);
      // Many small steps do not add up to one exactly.
      fade.part = part < TINY ? 0 : part > 1 - TINY ? 1 : part;
      if (fade.part === 0 && fade.going) this.#world.remove(id);
      else this.#show(id, fade);
      if (fade.part === (fade.going ? 0 : 1)) this.forget(id);
    }
  }

  clear(): void {
    this.#all.clear();
    this.#ghosts.clear();
  }

  #show(id: number, fade: Fade): void {
    const { alpha = 1, shadow } = fade.look;
    const step = Math.ceil(fade.part * SHADOW_STEPS);
    this.#world.update(id, {
      alpha: alpha * fade.part,
      ...(shadow && step !== fade.step && { shadow: { ...shadow, strength: ((shadow.strength ?? 1) * step) / SHADOW_STEPS } }),
    });
    fade.step = step;
  }
}
