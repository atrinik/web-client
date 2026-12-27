import type { Effect, EffectInput } from '@seraphinastudios/tilewright-render';
import fog from './skies/fog.json' with { type: 'json' };
import snow from './skies/snow.json' with { type: 'json' };
import { tileKey } from '../map.ts';
import type { EffectWorld } from './stage.ts';

/** What the names of a server look like. It has more of them, but no place that players come to has those. */
const KINDS: ReadonlyMap<string, { readonly file: object; /** It comes from the sky, so there is none under a roof. */ readonly falls: boolean }> = new Map([['snow_light', { file: snow, falls: true }], ['fog', { file: fog, falls: false }]]);
/** The sides of the squares of open land, in tiles: one effect for each, and small ones only beside roofs. */
export const SIDES = [8, 4, 2, 1] as const;
/** As wide as a square of side 1, a circle has this radius. */
export const ROUND = 0.564;
/** The most at once, those that are ending included. The renderer refuses a world with more than 1024, and magic has up to 400. */
const MOST = 400;
/** The effects of magic have numbers far below. */
const FIRST = 1 << 20;

/** A tile on which weather can fall, or not. */
export interface Land {
  readonly level: number;
  /** Tiles around which to look: the nearest get theirs first. */
  readonly x: number;
  readonly y: number;
  /** How far from there. */
  readonly reach: number;
  /** Whether any of it is known. What is only remembered shows as well, so it has weather too. */
  has(x: number, y: number): boolean;
  /** Whether something is known to be over it, which only matters for what falls. */
  isCovered(x: number, y: number): boolean;
}

/** The file for a square of so many tiles: as dense as for one. */
export function widened(file: object, side: number): EffectInput {
  const { emitters, ...rest } = structuredClone(file) as { emitters: { births: { per_second: number }; from?: object }[] };
  for (const each of emitters) {
    each.births.per_second = Math.round(each.births.per_second * side * side * 1000) / 1000;
    each.from = { disc: side * ROUND };
  }
  return { ...rest, emitters } as unknown as EffectInput;
}

interface Patch { readonly id: number; readonly level: number }

/**
 * Snow and fog. It falls on fixed squares of the map, each with a seed of its own, so it stays where it is while the player walks,
 * and is the same again when they come back.
 */
export class Weather {
  readonly #world: EffectWorld;
  readonly #effects = new Map<string, readonly Effect[]>();
  readonly #patches = new Map<string, Patch>();
  /** What was told to end, the oldest first, and when the renderer has forgotten it. */
  #ending: { readonly id: number; readonly level: number; readonly over: number }[] = [];
  #kind = '';
  /** The clock at which it began: with a new place it has always been there. */
  #since = 0;
  #isNew = true;
  #next = FIRST;

  constructor(world: EffectWorld, make: (file: EffectInput) => Effect) {
    this.#world = world;
    for (const [name, { file }] of KINDS) {
      try { this.#effects.set(name, SIDES.map((side) => make(widened(file, side)))); } catch (error) { console.warn(`no effect ${name}:`, error); }
    }
  }

  get count(): number { return this.#patches.size + this.#ending.length; }

  /** Whether a name shows at all, and then whether it falls from the sky. */
  falls(name: string): boolean | undefined { return this.#effects.has(name) ? KINDS.get(name)!.falls : undefined; }

  /** Shows the weather with this name over the land of each level, or none. */
  show(name: string, lands: Iterable<Land>, clock: number): void {
    const kind = this.#effects.has(name) ? name : '';
    this.#ending = this.#ending.filter(({ over }) => over > clock);
    if (kind !== this.#kind) {
      const life = this.#effects.get(this.#kind)?.[0]?.longestLifeMillis ?? 0;
      // The far ones first, since the first go when there is no room.
      for (const { id, level } of [...this.#patches.values()].reverse()) {
        this.#world.endEffect(id, clock);
        this.#ending.push({ id, level, over: clock + life });
      }
      this.#patches.clear();
      [this.#kind, this.#since] = [kind, this.#isNew ? 0 : clock];
    }
    this.#isNew = false;
    const effects = this.#effects.get(kind);
    if (!effects) return;
    const squares = [...lands].flatMap((land) => squaresOf(land)).sort((a, b) => a.far - b.far).slice(0, MOST);
    const wanted = new Set(squares.map(({ key }) => key));
    for (const key of [...this.#patches.keys()]) if (!wanted.has(key)) this.#take(key);
    for (const { id } of this.#ending.splice(0, Math.max(0, this.#ending.length + squares.length - MOST))) this.#world.setEffect(id, null);
    for (const { key, level, x, y, size } of squares) {
      if (this.#patches.has(key)) continue;
      const [id, side] = [this.#next++, SIDES[size]!];
      this.#patches.set(key, { id, level });
      this.#world.setEffect(id, { effect: effects[size]!, position: [x + side / 2, y + side / 2], level, rank: 6, startMillis: this.#since, seed: seedOf(x, y), importance: 0 });
    }
  }

  /** Takes away at once what is on levels that are gone. */
  drop(isGone: (level: number) => boolean): void {
    for (const [key, { level }] of this.#patches) if (isGone(level)) this.#take(key);
    this.#ending = this.#ending.filter(({ id, level }) => {
      if (isGone(level)) this.#world.setEffect(id, null);
      return !isGone(level);
    });
  }

  /** Forgets a place. */
  clear(): void {
    this.drop(() => true);
    [this.#kind, this.#isNew] = ['', true];
  }

  #take(key: string): void {
    this.#world.setEffect(this.#patches.get(key)!.id, null);
    this.#patches.delete(key);
  }
}

export interface Square { readonly key: string; readonly level: number; readonly x: number; readonly y: number; readonly size: number; readonly far: number }

export function squaresOf(land: Land): Square[] {
  const { level, reach } = land;
  const found: Square[] = [];
  // Each smaller square asks again for what is on its tiles.
  const asked = new Map<number, boolean>();
  const isCovered = (x: number, y: number): boolean => {
    const key = tileKey(x, y);
    let is = asked.get(key);
    if (is === undefined) asked.set(key, (is = land.isCovered(x, y)));
    return is;
  };
  const split = (x: number, y: number, size: number): void => {
    const side = SIDES[size]!;
    let [covered, known] = [0, false];
    for (let dy = 0; dy < side; dy += 1) for (let dx = 0; dx < side; dx += 1) {
      if (isCovered(x + dx, y + dy)) covered += 1;
      else known ||= land.has(x + dx, y + dy);
    }
    if (!known) return;
    if (covered === 0) found.push({ key: `${level} ${x} ${y} ${side}`, level, x, y, size, far: Math.hypot(x + side / 2 - land.x, y + side / 2 - land.y) });
    else for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) split(x + (dx * side) / 2, y + (dy * side) / 2, size + 1);
  };
  const [side] = SIDES;
  const first = (at: number) => Math.floor((at - reach) / side) * side;
  for (let y = first(land.y); y <= land.y + reach; y += side) for (let x = first(land.x); x <= land.x + reach; x += side) split(x, y, 0);
  return found;
}

export const seedOf = (x: number, y: number): number => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663)) >>> 0;
