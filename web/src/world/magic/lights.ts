import type { World } from '@seraphinastudios/tilewright-render';
import { clamp, LOOK } from '../look.ts';
import type { Look } from './looks.ts';

/** What an effect gives in light: colours at its middle, 1 for each being about as bright as a torch, and how far it reaches in tiles. */
export interface Shine { readonly color: readonly [number, number, number]; readonly radius: number; /** So long does a moment take to fade, in milliseconds. */ readonly fades?: number }

/**
 * What gives light. What only marks somebody, dark magic, and what everybody wears do not: the many would take the few lights from
 * what matters, and lights that go with somebody cost the most.
 */
export const SHINES: Readonly<Partial<Record<Look, Shine>>> = {
  'fire-bolt': { color: [1.1, 0.62, 0.25], radius: 3.5 },
  'fire-rock': { color: [1.2, 0.62, 0.22], radius: 4 },
  'fire-hit': { color: [0.9, 0.48, 0.18], radius: 3, fades: 450 },
  blast: { color: [1.6, 0.9, 0.36], radius: 5, fades: 800 },
  'ground-fire': { color: [1.05, 0.55, 0.2], radius: 4 },
  'small-fire': { color: [0.6, 0.32, 0.12], radius: 2.5 },
  'frost-bolt': { color: [0.4, 0.66, 1], radius: 3 },
  'ice-rock': { color: [0.45, 0.7, 1.05], radius: 3.5 },
  'frost-hit': { color: [0.35, 0.58, 0.9], radius: 2.5, fades: 450 },
  'ice-blast': { color: [0.65, 0.95, 1.4], radius: 5, fades: 800 },
  frost: { color: [0.32, 0.52, 0.8], radius: 3.5 },
  lightning: { color: [0.85, 0.95, 1.35], radius: 4 },
  'shock-hit': { color: [0.8, 0.9, 1.3], radius: 3.5, fades: 350 },
  'magic-bolt': { color: [0.66, 0.5, 1.05], radius: 3 },
  'magic-hit': { color: [0.55, 0.42, 0.9], radius: 2.5, fades: 400 },
  mana: { color: [0.55, 0.42, 1], radius: 3.5 },
  'holy-light': { color: [1.1, 1, 0.68], radius: 4.5 },
  'holy-hit': { color: [0.95, 0.86, 0.58], radius: 3, fades: 450 },
  heal: { color: [0.75, 0.72, 0.42], radius: 3, fades: 900 },
  'level-up': { color: [1, 0.86, 0.45], radius: 4, fades: 1200 },
};

/** What flies. */
const MOVERS: ReadonlySet<Look> = new Set<Look>(['fire-bolt', 'fire-rock', 'frost-bolt', 'ice-rock', 'lightning', 'magic-bolt']);

/** Something that gives light in this frame. */
export interface Glow {
  /** What lasts has the same one in each frame. Without one it is a moment, told once, and fades by itself. */
  readonly key?: string;
  readonly look: Look;
  readonly level: number;
  /** (3, 4) is the middle of tile (3, 4). */
  readonly x: number;
  readonly y: number;
}

/** The renderer works out the shadows of each light once, and those of one that moves at every step. */
const [MOST, MOVING] = [8, 2];
/** Parts of a tile in which a light moves. */
const STEPS = 2;
/** What burns on tiles beside each other gives one light together, for so many tiles along each side. */
const PATCH = 3;
/** The lights of lamps have numbers far below. */
const FIRST = 1 << 20;
const [RISE_MS, FALL_MS] = [150, 350];
/** Above the ground, in art pixels. */
const HEIGHT = 24;
/** One takes the place of another only if it is nearer by so many tiles, or lights would change back and forth. */
const NEARER = 4;
/** A colour changes in so many parts, or each frame would send all of them. */
const PARTS = 24;

type LightWorld = Pick<World, 'setLight'>;
interface Lit { readonly id: number; readonly shine: Shine; level: number; x: number; y: number; readonly moves: boolean; readonly since: number; /** Since when it goes out. */ until: number | undefined; sent: string }

/** The light of spells: a few real lights at what already shows as an effect, so they tell nothing that is not to be seen anyway. */
export class SpellLights {
  readonly #world: LightWorld;
  readonly #lit = new Map<string, Lit>();
  #next = FIRST;

  constructor(world: LightWorld) { this.#world = world; }

  get count(): number { return this.#lit.size; }

  /** Takes all that shines in this frame. `strength` is 1 in the dark and less by day, and `own` is where the player is: what is near comes first. */
  frame(now: number, glows: readonly Glow[], strength: number, own: readonly [number, number]): void {
    const on = new Set<string>();
    const far = ({ x, y }: Pick<Glow, 'x' | 'y'>) => Math.hypot(x - own[0], y - own[1]);
    let moving = [...this.#lit.values()].filter(({ moves }) => moves).length;
    for (const { key, look, level, x, y } of glows.filter(({ look }) => SHINES[look]).sort((a, b) => far(a) - far(b))) {
      const moves = key !== undefined && MOVERS.has(look);
      const name = moves ? key : `${look} ${level} ${Math.floor(x / PATCH)} ${Math.floor(y / PATCH)}`;
      const known = this.#lit.get(name);
      if (known) {
        on.add(name);
        // A second hit is as bright as the first.
        known.until = key === undefined ? now : undefined;
        if (moves) [known.level, known.x, known.y] = [level, x, y];
      } else if (!(moves && moving >= MOVING) && this.#hasRoom(far({ x, y }), far)) {
        on.add(name);
        if (moves) moving += 1;
        this.#lit.set(name, { id: this.#next++, shine: SHINES[look]!, level, x, y, moves, since: now, until: key === undefined ? now : undefined, sent: '' });
      }
    }
    for (const [name, lit] of this.#lit) {
      if (!on.has(name)) lit.until ??= now;
      const { fades = FALL_MS } = lit.shine;
      const rise = lit.shine.fades === undefined ? clamp((now - lit.since) / RISE_MS) : 1;
      const part = rise * (lit.until === undefined ? 1 : 1 - clamp((now - lit.until) / fades));
      if (part === 0 && lit.until !== undefined) this.#take(name, lit);
      else this.#send(lit, (Math.max(1, Math.round(part * PARTS)) / PARTS) * strength);
    }
  }

  /** Whether there can be another light so far away. The farthest one makes room for what is much nearer. */
  #hasRoom(distance: number, far: (lit: Lit) => number): boolean {
    if (this.#lit.size < MOST) return true;
    const [last] = [...this.#lit].sort(([, a], [, b]) => far(b) - far(a));
    if (!last || far(last[1]) < distance + NEARER) return false;
    this.#take(...last);
    return true;
  }

  /** Takes away at once what is on levels that are gone. */
  drop(isGone: (level: number) => boolean): void {
    for (const [name, lit] of this.#lit) if (isGone(lit.level)) this.#take(name, lit);
  }

  clear(): void { this.drop(() => true); }

  #take(name: string, { id }: Lit): void {
    this.#world.setLight(id, null);
    this.#lit.delete(name);
  }

  #send(lit: Lit, by: number): void {
    const { id, level, shine: { color, radius } } = lit;
    const at = (place: number) => Math.round((place + 0.5) * STEPS) / STEPS;
    const position: [number, number] = lit.moves ? [at(lit.x), at(lit.y)] : [lit.x + 0.5, lit.y + 0.5];
    const sent = `${level} ${position} ${by}`;
    if (sent === lit.sent) return;
    lit.sent = sent;
    this.#world.setLight(id, { position, level, height: HEIGHT, radius, softness: LOOK.softness, color: [color[0] * by, color[1] * by, color[2] * by] });
  }
}
