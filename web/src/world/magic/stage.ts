import type { Effect, EffectInput, World } from '@seraphinastudios/tilewright-render';
import type { Glow } from './lights.ts';
import { LOOKS, type Look } from './looks.ts';
import type { At, Magic } from './magic.ts';
import type { Spell } from './names.ts';

/** How much of the effects shows: all, fewer particles, no motion, or the old pictures instead. */
export type Amount = 'all' | 'few' | 'still' | 'off';
export const FEW = 0.4;
/** The renderer refuses what is higher, and a server can say any height. */
const HIGHEST = 4096;
/** The most at once, those that are burning out included. The renderer refuses a world with more than 1024. */
const MOST = 400;
/** What goes further than this from one frame to the next was put there. */
const JUMP = 3;
/** The rank and the sub-layer of people in the middle of their tile, and of what is before everything there. */
const [PEOPLE, FRONT] = [5, 6];

/** A place in the drawn world. */
export interface Ground {
  readonly level: number;
  readonly surface: number;
  /** (3, 4) is the middle of tile (3, 4). */
  readonly x: number;
  readonly y: number;
  /** Art pixels above the drawn ground there. */
  readonly up: number;
  /** Where somebody stands among others on the tile. */
  readonly subLayer?: number;
  /** How high the head is above the feet, if it is somebody. */
  readonly tall?: number;
  /** The player sees the ground there now. Otherwise light would tell them what goes on. */
  readonly inSight?: boolean;
  /** The other end, if it is as long as a blade. Its height counts from the same ground as `up`. */
  readonly to?: { readonly x: number; readonly y: number; readonly up: number };
}

/** What effects need of the world. */
export type EffectWorld = Pick<World, 'setEffect' | 'moveEffect' | 'endEffect' | 'setEffectStyle'>;

/** `isLong` once it had another end: the renderer keeps the last one, so from then on it is told in every move. */
interface Burning { readonly id: number; readonly look: Look; at: Ground; isLong: boolean }

/** Shows magic as particle effects in a Tilewright world. The renderer moves the particles; this says what is where. */
export class Stage {
  readonly magic: Magic;
  readonly #world: EffectWorld;
  readonly #effects = new Map<Look, Effect>();
  readonly #burning = new Map<string, Burning>();
  /** What ends by itself, and when the renderer has forgotten it. */
  #ending: { readonly id: number; readonly over: number }[] = [];
  #amount: Amount = 'off';
  #isStill = false;
  #next = 1;
  /** What gives light in the frame that was put last. */
  glows: Glow[] = [];

  constructor(world: EffectWorld, make: (file: EffectInput) => Effect, magic: Magic) {
    [this.#world, this.magic] = [world, magic];
    for (const [look, { file }] of Object.entries(LOOKS)) {
      // A spell without its effect keeps its picture.
      try { this.#effects.set(look as Look, make(file as EffectInput)); } catch (error) { console.warn(`no effect ${look}:`, error); }
    }
  }

  /** Whether there is weather, and light from spells: with all of the effects only. */
  get isFull(): boolean { return this.#amount === 'all'; }

  /** Whether effects show instead of the pictures of spells. */
  get isOn(): boolean { return this.#amount !== 'off'; }

  /** Sets how much shows. Returns whether pictures have to be drawn or taken away for it. */
  show(amount: Amount): boolean {
    if (amount === this.#amount) return false;
    const wasOn = this.isOn;
    this.#amount = amount;
    this.#isStill = amount === 'still';
    if (this.isOn) this.#world.setEffectStyle({ amount: amount === 'few' ? FEW : 1, still: this.#isStill });
    else {
      this.clear();
      // There may still be weather.
      this.#world.setEffectStyle({ amount: 1, still: false });
    }
    return wasOn !== this.isOn;
  }

  /** The same spell, if there is an effect for it. */
  known(spell: Spell | undefined): Spell | undefined { return spell && this.#effects.has(spell.look) ? spell : undefined; }

  /** Puts everything where it is in this frame. `clock` is that of the next submit, and `place` finds what is drawn, or nothing. */
  frame(clock: number, now: number, place: (at: At) => Ground | undefined): void {
    this.#ending = this.#ending.filter(({ over }) => over > clock);
    // What happened while effects are off is forgotten.
    const happened = this.magic.happened(now);
    this.glows = [];
    const shines = (look: Look, { level, x, y, inSight }: Ground, key?: string) => {
      if (this.isFull && inSight) this.glows.push({ look, level, x, y, ...(key !== undefined && { key }) });
    };
    if (!this.isOn) return;
    const out = new Set(this.#burning.keys());
    for (const { key, look, at } of this.magic.lasting(now)) {
      const [ground, known] = [place(at), this.#burning.get(key)];
      if (!ground || (known && known.look !== look)) continue;
      if (known) {
        out.delete(key);
        this.#move(known, ground);
      } else {
        const id = this.#start(look, ground, clock);
        if (id === undefined) continue;
        this.#burning.set(key, { id, look, at: ground, isLong: ground.to !== undefined });
      }
      shines(look, ground, key);
    }
    for (const key of out) this.#end(key, clock);
    for (const { look, at } of happened) {
      const [ground, effect] = [place(at), this.#effects.get(look)];
      if (!ground || !effect || (this.#isStill && LOOKS[look].isFlash)) continue;
      const id = this.#start(look, ground, clock);
      if (id === undefined) continue;
      shines(look, ground);
      // Its length has its last particle in it. After an end the world forgets it by itself, and with its level or surface if they go first.
      const { lengthMillis, longestLifeMillis } = effect;
      this.#world.endEffect(id, clock + (lengthMillis ?? 0));
      this.#ending.push({ id, over: clock + (lengthMillis ?? longestLifeMillis) });
    }
  }

  /** Takes away at once what is on levels that are not drawn any more: the renderer refuses effects on a level that is gone. It takes those that are ending away itself. */
  drop(isGone: (level: number) => boolean): void {
    for (const [key, { id, at }] of this.#burning) if (isGone(at.level)) {
      this.#world.setEffect(id, null);
      this.#burning.delete(key);
    }
  }

  /** Takes everything away at once. */
  clear(): void {
    this.drop(() => true);
    for (const { id } of this.#ending) this.#world.setEffect(id, null);
    this.#ending = [];
  }

  #height({ up, tall = 0 }: Ground, look: Look): number { return Math.max(0, Math.min(HIGHEST, up + (LOOKS[look].from === 'head' ? tall : 0))); }

  /** The other end, for the renderer. Once told it stays, so without one it is where the effect is. */
  #tip({ x, y, to }: Ground, height: number): { readonly position: readonly [number, number]; readonly height: number } {
    return to ? { position: [to.x + 0.5, to.y + 0.5], height: Math.max(0, Math.min(HIGHEST, to.up)) } : { position: [x + 0.5, y + 0.5], height };
  }

  #start(look: Look, ground: Ground, clock: number): number | undefined {
    const effect = this.#effects.get(look);
    if (!effect || this.#burning.size + this.#ending.length >= MOST) return undefined;
    const id = this.#next++;
    const { x, y, level, surface } = ground;
    const height = this.#height(ground, look);
    this.#world.setEffect(id, {
      effect, position: [x + 0.5, y + 0.5], height, level, surface, startMillis: clock, importance: 1, ...(ground.to && { to: this.#tip(ground, height) }),
      ...(LOOKS[look].order === 'around' ? { rank: PEOPLE, subLayer: ground.subLayer ?? 0 } : { rank: FRONT }),
    });
    return id;
  }

  #move(burning: Burning, to: Ground): void {
    const { id, look, at } = burning;
    const [before, height] = [this.#height(at, look), this.#height(to, look)];
    if (at.x === to.x && at.y === to.y && at.level === to.level && at.surface === to.surface && before === height && at.subLayer === to.subLayer && at.to?.x === to.to?.x && at.to?.y === to.to?.y && at.to?.up === to.to?.up) return;
    burning.at = to;
    burning.isLong ||= to.to !== undefined;
    this.#world.moveEffect(id, {
      position: [to.x + 0.5, to.y + 0.5], height, level: to.level, surface: to.surface, ...(burning.isLong && { to: this.#tip(to, height) }),
      ...(LOOKS[look].order === 'around' && { subLayer: to.subLayer ?? 0 }),
      ...(Math.max(Math.abs(at.x - to.x), Math.abs(at.y - to.y)) > JUMP && { jump: true }),
    });
  }

  #end(key: string, clock: number): void {
    const { id, look } = this.#burning.get(key)!;
    this.#burning.delete(key);
    this.#world.endEffect(id, clock);
    this.#ending.push({ id, over: clock + this.#effects.get(look)!.longestLifeMillis });
  }

  /** For tests, and for measuring. */
  get count(): number { return this.#burning.size + this.#ending.length; }
}
