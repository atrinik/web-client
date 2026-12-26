import { Condition, FigurePart_Magic, UNITS_PER_TILE } from '@atrinik/play-protocol';
import type { Gear } from '../assets/looks.ts';
import type { Look } from '../world/magic/looks.ts';
import type { At, Lasting, Magic, Moment } from '../world/magic/magic.ts';
import { bleeds, FLIGHT, spellNamed, type Spell } from '../world/magic/names.ts';
import { SUB_LAYERS, tileX, tileY, type MapObject, type MapUpdate } from '../world/map.ts';
import type { Spot } from './walk.ts';

/** How long a tick of the server takes. */
const TICK_MS = 50;
/** A hit is told a moment after its shot has arrived, and still belongs to it. */
const LANDED_MS = 400;
/** So near to its end is whoever it hit, in tiles: they may have gone on. */
const NEAR = 1.5;
/** What happened while nobody was looking, as in a background tab, is over. */
const STALE_MS = 500;
/** A glow that stays on its tile is seen again after so long. */
const AGAIN_MS = 1000;
/** Those in sight and how near they are is looked up again after so long, or when the server says something of them. */
const LOOK_MS = 250;
/** The most at once. Of a crowd, the nearest show what they are like, so that spells have room, too. */
const [MOST, MOST_CONDITIONS, MOST_GEAR] = [200, 100, 40];

/** What everybody sees of somebody's state. */
const CONDITIONS: Readonly<Record<number, Look>> = {
  [Condition.WEAKNESS]: 'weak', [Condition.POISON]: 'poisoned', [Condition.DISEASE]: 'poisoned', [Condition.SLEEP]: 'asleep', [Condition.CONFUSION]: 'dazed',
  [Condition.PARALYSIS]: 'paralysed', [Condition.SLOWNESS]: 'slowed', [Condition.FEAR]: 'scared', [Condition.BLINDNESS]: 'blind',
};
/** What magic looks like on a weapon and on anything else. Unknown magic is a gleam. */
const GLEAM = ['blade-gleam', 'worn-gleam'] as const;
const GEAR: Readonly<Record<number, readonly [blade: Look, worn: Look]>> = {
  [FigurePart_Magic.GLEAM]: GLEAM, [FigurePart_Magic.FLAMES]: ['blade-fire', 'worn-fire'], [FigurePart_Magic.FROST]: ['blade-frost', 'worn-frost'], [FigurePart_Magic.SPARKS]: ['blade-sparks', 'worn-sparks'],
};
/** What a hit by these kinds of damage looks like. All others are blows. */
const HITS: ReadonlyMap<string, Look> = new Map([['fire', 'fire-hit'], ['cold', 'frost-hit'], ['electricity', 'shock-hit'], ['magic', 'magic-hit'], ['weapon_magic', 'magic-hit'], ['divine_power', 'holy-hit'], ['drain', 'dark-hit'], ['life_steal', 'dark-hit']]);

/** Somebody in sight. */
export interface Seen { readonly who: string; readonly at: Spot; readonly gear?: Gear | undefined }
/** What the world knows of who is there. */
export interface Company {
  /** Where the player is, from where others are near or far. */
  readonly spot: Spot;
  /** The picture is still of where the player was before. */
  readonly isAway: boolean;
  everybody(): Iterable<Seen>;
}

interface Flight { readonly key: string; readonly spell: Extract<Spell, { kind: 'flies' }>; readonly from: Spot; readonly to: Spot; readonly since: number; readonly lasts: number }
/** What the pieces have on a tile. */
interface Lying { readonly spell: Spell; readonly level: number; readonly key: number; readonly layer: number; readonly height: number }
/** What shows of somebody's gear: at the hand, and around them. */
interface Shine { readonly hand?: Look; readonly bow?: Look; readonly around?: Look }

const placeOf = ({ level, x, y }: Spot, more: { readonly height?: number } = {}): At => ({ level, x: x / UNITS_PER_TILE - 0.5, y: y / UNITS_PER_TILE - 0.5, ...more });
const apart = (a: Spot, b: Spot): number => (a.level === b.level ? Math.hypot(a.x - b.x, a.y - b.y) / UNITS_PER_TILE : Infinity);

/** Of several magical things around somebody the most striking one shows, as they would only hide each other. */
const STRIKING = [FigurePart_Magic.FLAMES, FigurePart_Magic.FROST, FigurePart_Magic.SPARKS] as const;
function shineOf({ parts }: Gear): Shine {
  const magicOf = (all: Gear['parts']): number => STRIKING.find((each) => all.some(({ magic }) => magic === each)) ?? all.find(({ magic }) => magic !== 0)?.magic ?? 0;
  const [hand, bow, around] = [
    magicOf(parts.filter(({ slot }) => slot === 'weapon')), magicOf(parts.filter(({ slot }) => slot === 'ranged')), magicOf(parts.filter(({ slot }) => slot !== 'weapon' && slot !== 'ranged' && slot !== 'ammunition')),
  ];
  const of = (magic: number) => GEAR[magic] ?? GLEAM;
  return { ...(hand !== 0 && { hand: of(hand)[0] }), ...(bow !== 0 && { bow: of(bow)[0] }), ...(around !== 0 && { around: of(around)[1] }) };
}

/** What this server tells of magic: what flies, who does what, and what can be seen of everybody's state and gear. */
export class AtrinikMagic implements Magic {
  readonly #company: Company;
  #flights: Flight[] = [];
  /** Those that have just arrived, for the hits that follow. */
  #landed: Flight[] = [];
  #waiting: { readonly due: number; readonly moment: Moment }[] = [];
  /** What lies on the tiles, by level. */
  readonly #tiles = new Map<number, Map<number, readonly Lying[]>>();
  /** When the glows among it are due again. */
  #glows = 0;
  /** Those whose state or gear shows, and when that was looked up. */
  #marks: readonly Lasting[] = [];
  #looked = -Infinity;
  readonly #shines = new WeakMap<Gear, Shine>();
  #next = 1;

  constructor(company: Company) { this.#company = company; }

  /** The player is somewhere else. */
  clear(): void {
    [this.#flights, this.#landed, this.#waiting] = [[], [], []];
    this.saw();
  }

  /** Those in sight are others now, or look different. */
  saw(): void { this.#looked = -Infinity; }

  /** Something flies. `name` is that of the picture that it would have. */
  flies({ from, to, ticks }: { readonly from?: Spot | undefined; readonly to?: Spot | undefined; readonly ticks: number }, name: string, now: number): void {
    const spell = spellNamed(name);
    this.#land(now);
    if (!from || !to || spell?.kind !== 'flies' || this.#flights.length >= MOST) return;
    this.#flights.push({ key: `flight ${this.#next++}`, spell, from, to, since: now, lasts: Math.max(1, ticks) * TICK_MS });
  }

  /** Lets go of what has arrived. */
  #land(now: number): void {
    const isOver = ({ since, lasts }: Flight, more = 0) => now >= since + lasts + more;
    for (const flight of this.#flights) if (isOver(flight)) {
      this.#landed.push(flight);
      if (flight.spell.ends) this.#happens(flight.spell.ends, placeOf(flight.to, { height: FLIGHT }), flight.since + flight.lasts);
    }
    this.#flights = this.#flights.filter((flight) => !isOver(flight));
    this.#landed = this.#landed.filter((flight) => !isOver(flight, LANDED_MS));
  }

  /** Somebody casts something. The server does not say what. */
  casts(who: string, now: number): void { this.#happens('cast', { who }, now); }

  /** Somebody was hurt. `damage` is the kind of it, if the server says one, and `looks` the name of their picture. */
  hurts(at: Spot, damage: string, looks: string, now: number): void {
    this.#land(now);
    // The server's ticks are not those of the page, so it may still be on the last bit of its way.
    const near = [...this.#landed, ...this.#flights.filter(({ since, lasts }) => since + lasts - now < 2 * TICK_MS)].filter(({ to }) => apart(to, at) <= NEAR).sort((a, b) => apart(a.to, at) - apart(b.to, at))[0];
    const magic = HITS.get(damage) ?? near?.spell.hit;
    // Poison works from within, and shows on whoever has it.
    if (damage === 'poison' && !near) return;
    this.#happens(magic ?? 'hit-sparks', placeOf(at), now);
    if (!magic && bleeds(looks)) this.#happens('blood', placeOf(at), now);
  }

  heals(who: string, now: number): void { this.#happens('heal', { who }, now); }
  dies(at: Spot, now: number): void { this.#happens('fall', placeOf(at), now); }
  /** The player has reached a new level. */
  rises(now: number): void { this.#happens('level-up', { who: 'self' }, now); }

  #happens(look: Look, at: At, due: number): void {
    if (this.#waiting.length < MOST) this.#waiting.push({ due, moment: { look, at } });
  }

  /** Here the server tells of spells apart from the map. But the pieces may have some as well, such as a fire that burns in a cave. */
  told({ state, reset, changed }: MapUpdate, spellOf: (object: MapObject) => Spell | undefined, _: unknown, now: number): void {
    if (reset) this.#tiles.clear();
    for (const level of this.#tiles.keys()) if (!state.levels.has(level)) this.#tiles.delete(level);
    for (const [level, tiles] of state.levels) for (const key of reset ? tiles.keys() : changed.get(level) ?? []) {
      const tile = tiles.get(key);
      const lying = !tile || tile.fog ? [] : [...tile.objects.values()].flatMap((object): Lying[] => {
        const spell = spellOf(object);
        return spell ? [{ spell, level, key, layer: object.layer, height: object.height ?? 0 }] : [];
      });
      const known = this.#tiles.get(level);
      // What happens only once does so when it comes into view, and not for all that is there from the start.
      if (!reset) for (const each of lying) if (each.spell.kind === 'once' && !each.spell.again && !known?.get(key)?.some(({ spell, layer }) => spell === each.spell && layer === each.layer)) this.#happens(each.spell.look, this.#on(each), now);
      if (lying.length > 0) {
        if (known) known.set(key, lying);
        else this.#tiles.set(level, new Map([[key, lying]]));
      } else known?.delete(key);
    }
  }

  *#lying(): Generator<Lying> { for (const tiles of this.#tiles.values()) for (const lying of tiles.values()) yield* lying; }

  #on({ level, key, layer, height }: Lying): At { return { level, x: tileX(key), y: tileY(key), subLayer: Math.floor(layer / SUB_LAYERS), height }; }

  *lasting(now: number): Generator<Lasting> {
    this.#land(now);
    if (!this.#company.isAway) for (const { key, spell, from, to, since, lasts } of this.#flights) {
      const part = Math.max(0, (now - since) / lasts);
      yield { key, look: spell.look, at: placeOf({ level: from.level, x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part }, { height: FLIGHT }) };
    }
    let left = MOST;
    for (const each of this.#lying()) if (each.spell.kind !== 'once' && (left -= 1) >= 0) yield { key: `${each.level} ${each.key} ${each.layer}`, look: each.spell.look, at: this.#on(each) };
    if (Math.abs(now - this.#looked) >= LOOK_MS) [this.#marks, this.#looked] = [this.#look(), now];
    yield* this.#marks;
  }

  /** Whose state and gear shows, the nearest first. */
  #look(): readonly Lasting[] {
    const { spot } = this.#company;
    const [states, shines]: [Lasting[], Lasting[]] = [[], []];
    const all = [...this.#company.everybody()].filter(({ gear }) => gear && (gear.conditions.length > 0 || gear.parts.some(({ magic }) => magic !== 0)));
    for (const { who, gear } of all.map((each) => ({ ...each, far: each.who === 'self' ? -1 : apart(spot, each.at) })).sort((a, b) => a.far - b.far)) {
      const mark = (look: Look, on?: 'weapon' | 'bow'): Lasting => ({ key: `${who} ${on ?? ''} ${look}`, look, at: { who, ...(on && { on }) } });
      for (const look of new Set(gear!.conditions.flatMap((each) => CONDITIONS[each] ?? []))) if (states.length < MOST_CONDITIONS) states.push(mark(look));
      let shine = this.#shines.get(gear!);
      if (!shine) this.#shines.set(gear!, (shine = shineOf(gear!)));
      const { hand, bow, around } = shine;
      if (shines.length < MOST_GEAR) shines.push(...(hand ? [mark(hand, 'weapon')] : []), ...(bow ? [mark(bow, 'bow')] : []), ...(around ? [mark(around)] : []));
    }
    return [...states, ...shines];
  }

  happened(now: number): readonly Moment[] {
    this.#land(now);
    if (now >= this.#glows) {
      this.#glows = now + AGAIN_MS;
      for (const each of this.#lying()) if (each.spell.kind === 'once' && each.spell.again) this.#happens(each.spell.look, this.#on(each), now);
    }
    const due = this.#waiting.filter((each) => each.due <= now);
    if (due.length > 0) this.#waiting = this.#waiting.filter((each) => each.due > now);
    return due.flatMap(({ due: at, moment }) => (now - at < STALE_MS && !this.#company.isAway ? [moment] : []));
  }
}
