import { GROUND_STEP_TICKS, WeatherLine_Kind, type AreaWeather, type Calendar, type Lightning, type Weather, type WeatherPoint } from '@atrinik/play-protocol';
import type { Air } from '../world/magic/skies.ts';
import { fixed, type SkyTime } from '../world/sky.ts';
import { SIGHT } from './sight.ts';
import { groundAfter, momentAt, sightIn, skyAt, snowSlows, strengthAt, temperatureAt, type Floor, type Ground, type Moment } from './weather.ts';

const NOON = fixed(12);
/** So long before the first drops the sky begins to cover: two minutes, as long before as the server tells of a change. */
const COMES_TICKS = 2400;
/** With so much rain or snow the sky is as dark as it gets. */
const COVERED = 60;

/** Where nights come and go, a square full of lamps is not to look as by day. */
const NIGHT_LAMPS = 0.58;

const { RAIN, SNOW, FOG, WIND } = WeatherLine_Kind;

interface Area {
  warmer: number;
  /** The weather is also under roofs. */
  isInsideToo: boolean;
  /** Deep snow makes slower here, and fog hides what is far away. */
  readonly snowSlows: boolean;
  readonly limitsSight: boolean;
  ground: Ground;
  /** The tick of the last step of the ground. */
  stepped: number;
  readonly lines: Map<WeatherLine_Kind, WeatherPoint[]>;
  /** The player has arrived anew since, and the server has not told of it again. It shows until then, so that nothing blinks. */
  isStale: boolean;
}

const STILL: Air = { rain: 0, snow: 0, fog: 0, wind: 0, direction: 0 };

/** A flash of lightning, at a tile if the player knows the place. */
export interface Flash { readonly tick: number; readonly area: string; readonly tile?: { readonly level: number; readonly x: number; readonly y: number } }

/** What the server has told of the calendar and the weather. It goes on by itself between two messages. */
export class Climate {
  #calendar: Calendar | undefined;
  /** The calendar is from before the last arrival. */
  #isOld = false;
  readonly #areas = new Map<string, Area>();
  /** The last answers of `at`, for one tick. */
  #now: { tick: number; readonly airs: Map<string, Air> } = { tick: NaN, airs: new Map() };
  #arrival = -1;
  #flashes: Flash[] = [];

  /** Whether the world has a calendar. */
  get known(): boolean { return this.#calendar !== undefined; }

  /** The player is somewhere, and the server tells everything anew. */
  arrived(arrival: number): void {
    this.#arrival = arrival;
    this.#isOld = true;
    this.#flashes = [];
    for (const area of this.#areas.values()) area.isStale = true;
  }

  calendar(calendar: Calendar): void {
    [this.#calendar, this.#isOld] = [calendar, false];
    this.#forget();
  }

  /** The place has been told of. If no calendar came before that, there is none. */
  placed(): void {
    if (!this.#isOld) return;
    [this.#calendar, this.#isOld] = [undefined, false];
    this.#areas.clear();
    this.#forget();
  }

  weather({ areas, areasGone }: Weather): void {
    for (const name of areasGone) this.#areas.delete(name);
    for (const area of areas) this.#hear(area);
    this.#forget();
  }

  #hear({ area: name, start, lines }: AreaWeather): void {
    let area = this.#areas.get(name);
    if (start?.ground) {
      const { warmer, isInsideToo, snowSlows, limitsSight, ground: { tick, snow, wet } } = start;
      this.#areas.set(name, (area = { warmer, isInsideToo, snowSlows, limitsSight, ground: { snow, wet }, stepped: tick, lines: new Map(), isStale: false }));
    }
    if (!area || area.isStale) return;
    for (const { kind, points } of lines) {
      const known = area.lines.get(kind) ?? [];
      const last = known.at(-1)?.tick ?? -Infinity;
      area.lines.set(kind, [...known, ...points.filter(({ tick }) => tick > last)]);
    }
  }

  /** Something flashes. Of an area that is not known nothing shows. */
  lightning({ tick, area, tile }: Lightning): void {
    if (!this.knows(area)) return;
    this.#flashes.push({ tick, area, ...(tile && tile.arrival === this.#arrival && { tile: { level: tile.level, x: tile.x, y: tile.y } }) });
  }

  /** The flashes whose time has come, each once. */
  flashes(tick: number): readonly Flash[] {
    if (this.#flashes.length === 0) return NONE;
    const due = this.#flashes.filter((flash) => flash.tick <= tick);
    if (due.length > 0) this.#flashes = this.#flashes.filter((flash) => flash.tick > tick);
    return due;
  }

  #forget(): void { this.#now = { tick: NaN, airs: new Map() }; }

  /** What falls and blows in an area; nothing in one that is not known. The same object for as long as the tick is the same. */
  at(name: string, tick: number): Air {
    tick = Math.floor(tick);
    if (tick !== this.#now.tick) {
      this.#now = { tick, airs: new Map() };
      // Also what nobody asks for, or its lines would grow for as long as the player stays.
      for (const area of this.#areas.values()) this.#step(area, tick);
    }
    let air = this.#now.airs.get(name);
    if (!air) {
      const lines = this.#areas.get(name)?.lines;
      const of = (kind: WeatherLine_Kind) => strengthAt(lines?.get(kind), tick)[0];
      this.#now.airs.set(name, (air = lines ? { rain: of(RAIN), snow: of(SNOW), fog: of(FOG), wind: of(WIND), direction: strengthAt(lines.get(WIND), tick)[1] } : STILL));
    }
    return air;
  }

  /** Whether the weather of an area has been told since the player arrived. */
  knows(name: string): boolean { return this.#areas.get(name)?.isStale === false; }

  /** Whether the weather of an area is also under roofs. */
  isInsideToo(name: string): boolean { return this.#areas.get(name)?.isInsideToo ?? false; }

  /** How far one sees under the open sky of an area, in tiles. */
  sight(name: string, tick: number): number { return this.#areas.get(name)?.limitsSight ? sightIn(this.at(name, tick)) : SIGHT; }

  /** Whether the weather of an area does anything that the page is told of. */
  isHarsh(name: string): boolean { const area = this.#areas.get(name); return area !== undefined && (area.snowSlows || area.limitsSight); }

  /** The areas where fog or a storm hides something, and how far one sees there; empty if there are none. */
  hiding(tick: number): string { return [...this.#areas.keys()].flatMap((name) => (this.sight(name, tick) < SIGHT ? `${name} ${this.sight(name, tick)}` : [])).join(); }

  /** How many percent slower the snow of an area makes somebody on a ground. */
  slows(name: string, floor: Floor, tick: number): number { return this.#areas.get(name)?.snowSlows ? snowSlows(floor, this.ground(name, tick)?.snow ?? 0) : 0; }

  /** How much clouds cover the sky of an area, 0 to 1. They come before the rain, as far ahead as the server says. */
  clouds(name: string, tick: number): number {
    const lines = this.#areas.get(name)?.lines;
    const cover = (points: readonly WeatherPoint[] = []) => Math.max(strengthAt(points, tick)[0],
      ...points.map((point) => (point.tick > tick ? point.strength * Math.max(0, 1 - (point.tick - tick) / COMES_TICKS) : 0)));
    return Math.min(1, Math.max(cover(lines?.get(RAIN)), cover(lines?.get(SNOW))) / COVERED);
  }

  /** Snow and water on the ground of an area, if it is known. */
  ground(name: string, tick: number): Ground | undefined {
    const area = this.#areas.get(name);
    if (!area || !this.#calendar) return undefined;
    this.#step(area, tick);
    return area.ground;
  }

  /** Works out the ground up to a tick, and forgets what was told of the time before. */
  #step(area: Area, tick: number): void {
    const calendar = this.#calendar;
    if (!calendar || !(area.stepped + GROUND_STEP_TICKS <= tick)) return;
    while (area.stepped + GROUND_STEP_TICKS <= tick) {
      area.stepped += GROUND_STEP_TICKS;
      const of = (kind: WeatherLine_Kind) => strengthAt(area.lines.get(kind), area.stepped)[0];
      area.ground = groundAfter(area.ground, of(RAIN), of(SNOW), temperatureAt(calendar, area.stepped) + area.warmer);
    }
    // Nobody asks for what was before the last step, or for little more: the clock can go back a moment.
    for (const [kind, points] of area.lines) {
      const next = points.findIndex((point) => point.tick > area.stepped - GROUND_STEP_TICKS);
      const old = (next < 0 ? points.length : next) - 1;
      if (old > 0) area.lines.set(kind, points.slice(old));
    }
  }

  /** The areas that are known. */
  get areas(): Iterable<string> { return this.#areas.keys(); }

  /** How warm it is in an area, in whole degrees. */
  temperature(name: string, tick: number): number | undefined {
    const area = this.#areas.get(name);
    return area && this.#calendar && temperatureAt(this.#calendar, tick) + area.warmer;
  }

  /** Where sun and moon stand: at noon in a world without a calendar. */
  time(tick: number): SkyTime { return this.#calendar && Number.isFinite(tick) ? { ...skyAt(this.#calendar, tick), lamps: NIGHT_LAMPS } : NOON; }

  /** The date, with the names that the world has for month and season. */
  date(tick: number): (Moment & { readonly name: string; readonly season: string }) | undefined {
    if (!this.#calendar || !Number.isFinite(tick)) return undefined;
    const moment = momentAt(this.#calendar, tick);
    return { ...moment, name: this.#calendar.months[moment.month - 1]!.name, season: this.#calendar.months[moment.seasonOf - 1]!.season };
  }
}
const NONE: readonly Flash[] = [];
