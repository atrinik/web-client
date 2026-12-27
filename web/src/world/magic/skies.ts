import type { Effect, EffectInput, World } from '@seraphinastudios/tilewright-render';
import { STOREY, TILE_HEIGHT, TILE_WIDTH } from '../grid.ts';
import type { MapState } from '../map.ts';
import { tileKey } from '../map.ts';
import fog from './skies/fog.json' with { type: 'json' };
import bolt from './skies/bolt.json' with { type: 'json' };
import rain from './skies/rain.json' with { type: 'json' };
import snow from './skies/snow.json' with { type: 'json' };
import type { EffectWorld } from './stage.ts';
import { seedOf, SIDES, squaresOf, widened, type Square } from './weather.ts';

/** What is in the air of a place, each from 0 to 100. */
export interface Air {
  readonly rain: number;
  readonly snow: number;
  readonly fog: number;
  /** How strong the wind is, and where it blows, in 256 parts of a turn from north and clockwise. */
  readonly wind: number;
  readonly direction: number;
}

/** The weather over the world, where the server tells it for each area. */
export interface Climes {
  /** That of a tile, also under a roof; nothing where there is none or nothing is known. The same object for a whole area at one moment. */
  air(level: number, x: number, y: number): Air | undefined;
  /** Whether something keeps it off a tile. */
  isDry(level: number, x: number, y: number): boolean;
}

/** How much of the weather shows: all of it, less and without flashes, or none. */
export type Share = 'all' | 'calm' | 'off';
const CALM = 0.45;

type Kind = 'rain' | 'snow' | 'fog';
/** From these strengths on there is more of it. */
const FROM = [3, 20, 40, 60, 75] as const;
/** The strength that each of these steps looks like. */
const LIKE = [12, 30, 50, 68, 90] as const;
/** So far a square may differ from the others in when it changes, so that not all do so at once. */
const APART = 6;
/** The strength from which it is a storm. */
const STORM = 75;
/** And that from which wind bends what falls, a little and more. */
const [BREEZE, GALE] = [30, 65] as const;

/** So many tiles around the player have weather, a little more than the round fog leaves clear. */
const REACH = 24;
/** Where two areas meet, the weather goes from one to the other over twice as many tiles. */
const FADE = 12;
/** The areas are looked up on every fourth tile only. */
const COARSE = 4;
/** The most at once, those that are ending included. The renderer refuses a world with more than 1024, and magic has up to 400. */
const MOST = 600;
/** The effects of magic have numbers far below, and so has the weather of Classic's servers. */
const FIRST = 1 << 21;
/** Banks of fog are wide, so there are none on the smallest squares. Splashes there, right beside roofs, would take many effects for few rings. */
const LEAST_LYING = 2;
/** Strengths change slowly. */
const LOOK_MS = 500;
/** What falls begins so high, in art pixels, a drop's own length included. */
const FALL = 200;
/** Around the screen there is weather for so many tiles more, which the wind and the player's next steps need. */
const BESIDE = 3;
/** How high lightning comes from, in art pixels, and in how many straight parts. */
const [HIGH, JOINTS] = [420, 8] as const;
/** There is always room for so many effects of lightning. */
const BOLTS = 3 * JOINTS;
/** They are never taken away for anything else. */
const BOLT = 1e6;

/**
 * What comes down is drawn in front of everything, also of a roof or a wall that would hide it, since that takes the renderer less time.
 * Only what falls on storeys below the player is between things, or it would show on the floor of a room upstairs.
 * What lies on the ground or in the air, such as splashes and banks of fog, always is.
 */
type Part = 'falling' | 'lying';
interface Form { readonly kind: Kind; readonly part: Part; readonly step: number; readonly side: number; readonly wind: 0 | 1 | 2; /** One of eight. */ readonly toward: number; readonly density: number; /** Heavy rain and snow blur what is far. */ readonly isHazy: boolean }

/** How far the wind takes something in a second, in tiles. */
const DRIFT = { rain: [0, 1.1, 2.4], snow: [0, 0.12, 0.3], fog: [0, 0, 0] } as const satisfies Record<Kind, readonly number[]>;
const FILES: Readonly<Record<Kind, object>> = { rain, snow, fog };

/** How large the flakes of each step are. */
const FLAKES = [1, 1.2, 1.4, 1.55, 1.7] as const;
/** Up to this step the air stays clear, and then each one adds so much of a bank of fog. */
const CLEAR = 2;
const HAZE: Readonly<Record<Kind, number>> = { rain: 0.16, snow: 0.24, fog: 0 };

interface Emitter {
  births: { per_second: number }; life: [number, number]; rise?: [number, number]; out?: [number, number]; aim?: object;
  flat?: boolean; shine?: [number, number][]; color: [number, string][]; size: [number, number][];
}

const alpha = (color: string, by: number): string => `${color.slice(0, 7)}${Math.round(Math.min(255, parseInt(color.slice(7), 16) * by)).toString(16).padStart(2, '0')}`;
/** The step along x and y in one of the eight directions. */
const along = (toward: number): readonly [number, number] => [Math.sin((toward / 4) * Math.PI), -Math.cos((toward / 4) * Math.PI)];

/** The file for one form of what falls or lies in the air. */
export function formed({ kind, part, step, side, wind, toward, density, isHazy }: Form): EffectInput {
  const file = widened(FILES[kind], side) as unknown as { emitters: Emitter[] };
  const like = LIKE[step - 1]!;
  const drift = DRIFT[kind][wind];
  for (const each of file.emitters) {
    // As much as the files have is a middling strength.
    const much = kind === 'rain' ? 0.1 + like / 40 : kind === 'snow' ? 0.4 + like / 25 : 0.6 + like / 130;
    each.births.per_second = Math.max(0.001, Math.round(each.births.per_second * much * density * 1000) / 1000);
    if (kind === 'fog') each.color = each.color.map(([at, color]) => [at, alpha(color, 0.45 + like / 120)]);
    if (kind === 'snow') {
      each.size = each.size.map(([at, size]) => [at, size * FLAKES[step - 1]!]);
      // Those that come down past a dark roof would be black spots before a bright place.
      each.shine = [[0, 0.65]];
    }
    // A storm drives the flakes down.
    if (kind === 'snow' && like >= STORM) {
      each.life = [each.life[0] / 1.6, each.life[1] / 1.6];
      each.rise = [each.rise![0] * 1.6, each.rise![1] * 1.6];
    }
    if (drift > 0 && !each.flat) {
      each.out = [drift * 0.85, drift * 1.15];
      each.aim = { toward: along(toward), spread: 0.02 };
    }
  }
  const isLying = part === 'lying';
  file.emitters = file.emitters.filter(({ flat }) => (kind === 'fog' || flat === true) === isLying);
  if (isLying && isHazy) {
    const haze = (widened(fog, side) as unknown as { emitters: Emitter[] }).emitters[0]!;
    haze.births.per_second *= density;
    haze.color = haze.color.map(([at, color]) => [at, alpha(color, HAZE[kind] * (step - CLEAR))]);
    file.emitters.push({ ...haze, name: 'haze' } as Emitter);
  }
  return file as unknown as EffectInput;
}

/** How long something falls, in seconds, by which the wind takes it aside. */
const falls = (kind: Kind, step: number): number => (kind === 'rain' ? 0.43 : LIKE[step - 1]! >= STORM ? 3.7 : 5.9);

/** What the screen shows: the point of the map in its middle, at height 0, and its size in art pixels. */
export interface View { readonly center: readonly [number, number]; readonly width: number; readonly height: number }

/** Whether anything that falls on a square may be on the screen. The heights are those of its lowest and highest tile, in art pixels. */
export function isInView({ center, width, height }: View, { x, y }: { readonly x: number; readonly y: number }, side: number, low: number, high: number): boolean {
  const [dx, dy, wide] = [x + side / 2 - center[0], y + side / 2 - center[1], side + BESIDE];
  const [right, down] = [((dx - dy) * TILE_WIDTH) / 2, ((dx + dy) * TILE_HEIGHT) / 2];
  return Math.abs(right) <= width / 2 + (wide * TILE_WIDTH) / 2
    && down - high - FALL <= height / 2 + (wide * TILE_HEIGHT) / 2
    && down - low >= -height / 2 - (wide * TILE_HEIGHT) / 2;
}

/** The squares around the player that weather can fall on, or only those in a view. */
function squaresIn(state: MapState, levels: readonly number[], climes: Climes, view: View | undefined): Square[] {
  const { x, y } = state.player;
  return levels.flatMap((level) => {
    const tiles = state.levels.get(level)!;
    // Storeys stand on the open ground below them, which is not always known. So it counts as high as the highest around.
    let rest = 0;
    if (view && level > (state.ground ?? 0)) for (const { height } of state.levels.get(state.ground ?? 0)?.values() ?? []) rest = Math.max(rest, height);
    const squares = squaresOf({ level, x, y, reach: REACH, has: (x, y) => (tiles.get(tileKey(x, y))?.objects.size ?? 0) > 0, isCovered: (x, y) => climes.isDry(level, x, y) });
    return !view ? squares : squares.filter((square) => {
      const side = SIDES[square.size]!;
      let [low, high] = [Infinity, -Infinity];
      for (let dy = 0; dy < side; dy += 1) for (let dx = 0; dx < side; dx += 1) {
        const up = tiles.get(tileKey(square.x + dx, square.y + dy))?.height;
        if (up !== undefined) [low, high] = [Math.min(low, up), Math.max(high, up)];
      }
      return isInView(view, square, side, low + level * STOREY, high + rest + level * STOREY);
    });
  });
}

/** Whether there is enough of anything in the air that a square around the player may show it. It looks at every fourth tile, like `surroundings`. An area that has none of these, a few tiles wide at most, only counts if others around have weather too. */
function isFalling(climes: Climes, level: number, { x, y }: { readonly x: number; readonly y: number }): boolean {
  const reach = REACH + SIDES[0]! + FADE;
  const first = (at: number) => Math.ceil((at - reach) / COARSE) * COARSE;
  let last: Air | undefined;
  for (let ty = first(y); ty <= y + reach; ty += COARSE) for (let tx = first(x); tx <= x + reach; tx += COARSE) {
    const air = climes.air(level, tx, ty);
    if (air && air !== last && KINDS.some((kind) => air[kind] >= FROM[0])) return true;
    last = air;
  }
  return false;
}

interface Patch { readonly id: number; readonly level: number; readonly look: string; readonly square: string; /** The first to go if there is no room for all have the lowest. */ need: number; put: Parameters<World['setEffect']>[1] & object }

/**
 * Rain, snow and fog of the areas around the player. Like Classic's `Weather` it is on fixed squares of the map, so it stays where it
 * is while the player walks. Each square has what its surroundings have on average, in a few steps of strength: another step is another effect,
 * while what fell before still lives out.
 */
export class Skies {
  readonly #world: EffectWorld;
  readonly #make: (file: EffectInput) => Effect;
  readonly #effects = new Map<string, Effect | undefined>();
  readonly #patches = new Map<string, Patch>();
  #ending: { readonly id: number; readonly level: number; readonly over: number; readonly need: number; readonly isInFront: boolean }[] = [];
  #next = FIRST;
  /** The squares that were looked at last. Without weather nobody needs them, so they are found only once some begins. */
  #squares: () => ReadonlySet<string> = () => new Set();
  #state: MapState | undefined;
  /** The levels that were drawn last. */
  #levels = '';
  #looked = -Infinity;
  #manner = '';
  /** With a new place its weather has always been there. */
  #isNew = true;

  constructor(world: EffectWorld, make: (file: EffectInput) => Effect) { [this.#world, this.#make] = [world, make]; }

  get count(): number { return this.#patches.size + this.#ending.length; }

  /**
   * Puts the weather where it is in this frame, after the scene has its levels. `clock` is that of the next submit, `shows` tells whether a level is
   * drawn, and `thinned` is the part of their particles that the world leaves all effects. Without a `view` it is everywhere around.
   */
  frame(state: MapState, shows: (level: number) => boolean, climes: Climes | undefined, clock: number, share: Share, thinned = 1, view?: View): void {
    if (state.generation !== this.#state?.generation) this.clear();
    const shown = [...state.levels.keys()].filter(shows);
    const levels = shown.join();
    // A roof opens without another state, and the renderer refuses effects on levels that it does not have.
    if (levels !== this.#levels) this.#drop((level) => !state.levels.has(level) || !shows(level));
    const isMoved = state !== this.#state || levels !== this.#levels;
    this.#levels = levels;
    // What there is goes on while the next place is on its way.
    if (!climes) return;
    const manner = `${share} ${thinned} ${view?.width} ${view?.height}`;
    if (!isMoved && manner === this.#manner && clock - this.#looked < LOOK_MS && clock >= this.#looked) return;
    [this.#state, this.#looked, this.#manner] = [state, clock, manner];
    this.#ending = this.#ending.filter(({ over }) => over > clock);
    // Banks of fog would take a while to go, and where nothing moves they would stay.
    if (share === 'off') return this.#empty();
    const before = this.#squares;
    const isDry = !shown.some((level) => isFalling(climes, level, state.player));
    const squares = isDry ? [] : squaresIn(state, shown, climes, view);
    let names: ReadonlySet<string> | undefined;
    this.#squares = () => (names ??= new Set((isDry ? squaresIn(state, shown, climes, view) : squares).map(({ key }) => key)));
    const wanted = this.#wanted(state, squares, climes, (share === 'calm' ? CALM : 1) / thinned);
    const keys = new Set(wanted.map(({ key }) => key));
    // What is not looked at any more, because the player has gone or a roof was found, goes at once.
    for (const [key, patch] of this.#patches) if (!keys.has(key)) this.#end(key, patch, clock, !this.#squares().has(patch.square));
    for (const { key, form, square } of wanted) {
      const { level, x, y } = square;
      const [known, look] = [this.#patches.get(key), lookOf(form)];
      const isInFront = form.part === 'falling' && level >= state.player.level;
      if (known?.look === look) {
        known.need = needOf(form, square);
        // On the stairs every drop stays where it is.
        if (known.put.over !== isInFront) this.#world.setEffect(known.id, (known.put = { ...known.put, over: isInFront }));
        continue;
      }
      const effect = this.#effect(look, () => formed(form));
      if (known) this.#end(key, known, clock);
      if (!effect) continue;
      const id = this.#next++;
      const [right, down] = along(form.toward);
      // It starts so far against the wind that it comes down around its square.
      const aside = (DRIFT[form.kind][form.wind] * falls(form.kind, form.step)) / 2;
      const put = {
        effect, position: [x + form.side / 2 - right * aside, y + form.side / 2 - down * aside] as const, level, rank: 6, importance: 0, over: isInFront,
        // With the same seed banks of haze and of fog would lie on each other.
        seed: seedOf(x, y) + (form.part === 'lying' && form.kind !== 'fog' ? 1 : 0),
        // What comes into view has been there all the time. What was in view without it begins now.
        startMillis: this.#isNew || !before().has(square.key) ? 0 : clock,
      };
      this.#patches.set(key, { id, level, look, square: square.key, need: needOf(form, square), put });
      this.#world.setEffect(id, put);
    }
    // What ends in front of a room that the player is in now cannot go behind it any more.
    this.#ending = this.#ending.filter(({ id, level, isInFront }) => {
      const isWrong = isInFront && level < state.player.level;
      if (isWrong) this.#world.setEffect(id, null);
      return !isWrong;
    });
    const many = this.#patches.size + this.#ending.filter(({ need }) => need < BOLT).length - (MOST - BOLTS);
    if (many > 0) {
      this.#ending.sort((a, b) => a.need - b.need);
      for (const { id } of this.#ending.splice(0, many)) this.#world.setEffect(id, null);
    }
    this.#isNew = false;
  }

  #wanted(state: MapState, squares: readonly Square[], climes: Climes, density: number): { readonly key: string; readonly form: Form; readonly square: Square }[] {
    const found: { key: string; form: Form; square: Square }[] = [];
    const levels = new Map<number, ReturnType<typeof surroundings>>();
    for (const square of squares) {
      const { level } = square;
      let around = levels.get(level);
      if (!around) levels.set(level, (around = surroundings(climes, level)));
      const side = SIDES[square.size]!;
      const air = around(square.x + side / 2, square.y + side / 2);
      if (!air) continue;
      // Its own part of the 256 that a seed ends in.
      const apart = ((seedOf(square.x, square.y) >>> 8) % 256) / 128 - 1;
      for (const kind of KINDS) {
        // Banks lie on the ground: on roofs one would see where they end.
        const isLow = level <= state.player.level && side >= LEAST_LYING;
        if (kind === 'fog' && !isLow) continue;
        const strength = air[kind];
        const step = strength < FROM[0] ? 0 : Math.max(1, FROM.filter((from) => strength + apart * APART >= from).length);
        if (step === 0) continue;
        const wind = kind === 'fog' || air.wind < BREEZE ? 0 : air.wind < GALE ? 1 : 2;
        const isHazy = kind !== 'fog' && step > CLEAR && isLow;
        const form = { kind, step, side, wind, toward: wind === 0 ? 0 : Math.round(air.direction / 32) % 8, density } as const;
        if (kind !== 'fog') found.push({ key: `${kind} ${square.key}`, square, form: { ...form, part: 'falling', isHazy: false } });
        // Flakes make no splashes.
        if (side >= LEAST_LYING && (kind !== 'snow' || isHazy)) found.push({ key: `${kind} lying ${square.key}`, square, form: { ...form, part: 'lying', isHazy } });
      }
    }
    return found.sort((a, b) => needOf(b.form, b.square) - needOf(a.form, a.square)).slice(0, MOST - BOLTS);
  }

  /** Shows lightning that strikes the middle of a tile, along a crooked way from high above. */
  strike({ level, x, y }: { readonly level: number; readonly x: number; readonly y: number }, clock: number): void {
    const effect = this.#effect('bolt', () => bolt as unknown as EffectInput);
    if (!effect || !this.#state?.levels.has(level)) return;
    // It leans one way, but turns at each joint.
    const luck = seedOf(x + clock, y);
    const joint = (at: number) => {
      const [aside, across] = at === 0 ? [0, 0] : [((luck >>> at) % 16) / 16 - 0.5, at * 0.06 * (luck % 2 === 0 ? 1 : -1)];
      return { position: [x + 0.5 + aside + across, y + 0.5 - aside - across] as const, height: (at / JOINTS) * HIGH };
    };
    for (let at = 0; at < JOINTS; at += 1) {
      if (this.count >= MOST) return;
      const id = this.#next++;
      this.#world.setEffect(id, { effect, ...joint(at), to: joint(at + 1), level, rank: 6, startMillis: clock, seed: luck + at, importance: 1 });
      this.#world.endEffect(id, clock + (effect.lengthMillis ?? 0));
      this.#ending.push({ id, level, need: BOLT, isInFront: false, over: clock + (effect.lengthMillis ?? 0) });
    }
  }

  #effect(look: string, make: () => EffectInput): Effect | undefined {
    if (!this.#effects.has(look)) {
      let effect: Effect | undefined;
      try { effect = this.#make(make()); } catch (error) { console.warn(`no weather ${look}:`, error); }
      this.#effects.set(look, effect);
    }
    return this.#effects.get(look);
  }

  /** Lets one stop, softly or at once. */
  #end(key: string, { id, level, look, need, put }: Omit<Patch, 'square'>, clock: number, atOnce = false): void {
    this.#patches.delete(key);
    if (atOnce) return void this.#world.setEffect(id, null);
    this.#world.endEffect(id, clock);
    this.#ending.push({ id, level, need, isInFront: put.over === true, over: clock + (this.#effects.get(look)?.longestLifeMillis ?? 0) });
  }

  /** Takes away at once what is on levels that are gone: the renderer refuses effects there. */
  #drop(isGone: (level: number) => boolean): void {
    for (const [key, { id, level }] of this.#patches) if (isGone(level)) {
      this.#world.setEffect(id, null);
      this.#patches.delete(key);
    }
    this.#ending = this.#ending.filter(({ id, level }) => {
      if (isGone(level)) this.#world.setEffect(id, null);
      return !isGone(level);
    });
  }

  /** Forgets a place. */
  clear(): void {
    this.#empty();
    [this.#state, this.#levels] = [undefined, ''];
  }

  /** Takes all of it away at once. When it comes back, it has always been there. */
  #empty(): void {
    this.#drop(() => true);
    [this.#isNew, this.#squares] = [true, () => new Set()];
  }
}

const KINDS = ['rain', 'snow', 'fog'] as const satisfies readonly Kind[];
/** The higher, the longer it stays when there is no room for all: what falls, then fog, then splashes and haze, and the near ones of each. */
const needOf = ({ kind, part }: Form, { far }: Square): number => (part === 'falling' ? 2000 : kind === 'fog' ? 1000 : 0) - far;
const lookOf = ({ kind, part, step, side, wind, toward, density, isHazy }: Form): string => `${kind} ${part} ${step} ${side} ${wind} ${toward} ${density} ${isHazy}`;

/** What the air is like around a point of a level: the mean of the areas there. */
export function surroundings(climes: Climes, level: number): (x: number, y: number) => Air | undefined {
  const known = new Map<number, Air | undefined>();
  const look = (x: number, y: number): Air | undefined => {
    const key = tileKey(x, y);
    if (!known.has(key)) known.set(key, climes.air(level, x, y));
    return known.get(key);
  };
  return (x, y) => {
    const counts = new Map<Air, number>();
    let all = 0;
    const first = (at: number) => Math.ceil((at - FADE) / COARSE) * COARSE;
    for (let ty = first(y); ty <= y + FADE; ty += COARSE) for (let tx = first(x); tx <= x + FADE; tx += COARSE) {
      const air = look(tx, ty);
      if (!air) continue;
      counts.set(air, (counts.get(air) ?? 0) + 1);
      all += 1;
    }
    const here = look(Math.floor(x), Math.floor(y));
    if (all === 0 || (counts.size === 1 && counts.has(here!))) return here;
    const mean = (of: (air: Air) => number) => [...counts].reduce((sum, [air, count]) => sum + of(air) * count, 0) / all;
    const [most] = [...counts].sort(([, a], [, b]) => b - a)[0]!;
    return { rain: mean(({ rain: its }) => its), snow: mean(({ snow: its }) => its), fog: mean(({ fog: its }) => its), wind: mean(({ wind: its }) => its), direction: most.direction };
  };
}
