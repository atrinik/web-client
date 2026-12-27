import type { Calendar, WeatherPoint } from '@atrinik/play-protocol';
import { DAYS_PER_MONTH, HOURS_PER_DAY, MAXIMUM_GROUND } from '@atrinik/play-protocol';
import { DAY, type SkyTime } from '../world/sky.ts';
import { SIGHT } from './sight.ts';

/**
 * The rules of `spec/play.md` in `atrinik/protocol`, section "Calendar and weather". Everybody gets the same from them, and
 * so does the server: all of them work with whole numbers, and divisions round down, also below 0.
 */

/** What each hour adds to the temperature. */
const HOUR_DEGREES = [-4, -4, -3, -3, -2, -1, 0, 1, 2, 3, 3, 4, 4, 4, 3, 3, 2, 1, 0, -1, -2, -3, -3, -4] as const;
/** How high the sun gets in each month of a year of twelve, as a share of midsummer's height; see `docs/wire/sky.md`. */
const HEIGHTS = [0.75, 0.78125, 0.84375, 0.9140625, 0.96875, 1, 1, 0.96875, 0.9140625, 0.84375, 0.78125, 0.75] as const;
/** The day in the middle of a month, counted from 0. */
const MIDDLE = DAYS_PER_MONTH / 2;
/** Snow that is deeper than this settles. */
const THIN = 12_000;

const remainder = (number: number, by: number): number => ((number % by) + by) % by;

export interface Moment {
  readonly year: number;
  /** These two count from 1. */
  readonly month: number;
  readonly day: number;
  /** The month whose light and temperature it is. */
  readonly seasonOf: number;
  /** 0 to 24, with its part. */
  readonly hour: number;
}

/** The date and the hour at a tick. */
export function momentAt({ dayTicks, midnight, day, month, year, months, fixedHour, fixedMonth }: Calendar, tick: number): Moment {
  const since = tick - midnight;
  const date = (month - 1) * DAYS_PER_MONTH + day - 1 + Math.floor(since / dayTicks);
  const all = Math.floor(date / DAYS_PER_MONTH);
  const now = remainder(all, months.length) + 1;
  return {
    year: year + Math.floor(all / months.length), month: now, day: remainder(date, DAYS_PER_MONTH) + 1, seasonOf: fixedMonth ?? now,
    hour: fixedHour ?? (remainder(since, dayTicks) * HOURS_PER_DAY) / dayTicks,
  };
}

/** The temperature of the calendar in whole degrees; an area is so much warmer. */
export function temperatureAt(calendar: Calendar, tick: number): number {
  const { day, seasonOf, hour } = momentAt(calendar, Math.floor(tick));
  const d = calendar.fixedMonth === undefined ? day - 1 : MIDDLE;
  const of = (month: number): number => calendar.months[remainder(month - 1, calendar.months.length)]!.temperature;
  const sum = d < MIDDLE ? of(seasonOf - 1) * (MIDDLE - d) + of(seasonOf) * (MIDDLE + d) : of(seasonOf) * (3 * MIDDLE - d) + of(seasonOf + 1) * (d - MIDDLE);
  return Math.floor(sum / DAYS_PER_MONTH) + HOUR_DEGREES[Math.floor(hour)]!;
}

/** Where sun and moon stand. The moon is new on the first day of a month and full on the fifteenth. */
export function skyAt(calendar: Calendar, tick: number): SkyTime {
  const { day, seasonOf, hour } = momentAt(calendar, tick);
  const age = (day - 1 + hour / DAY) / DAYS_PER_MONTH;
  return {
    hour, height: HEIGHTS[Math.floor(((seasonOf - 1) * HEIGHTS.length) / calendar.months.length)]!,
    moon: remainder(hour - age * DAY, DAY), lit: 1 - Math.abs(2 * age - 1),
  };
}

/** How strong a line is at a tick, and which way it blows, in 256 parts of a turn. */
export function strengthAt(points: readonly WeatherPoint[] | undefined, tick: number): readonly [strength: number, direction: number] {
  const first = points?.[0];
  if (!first) return [0, 0];
  const next = points.findIndex((point) => point.tick > tick);
  if (next === 0) return [first.strength, first.direction];
  const before = points.at(next < 0 ? -1 : next - 1)!;
  if (next < 0) return [before.strength, before.direction];
  const after = points[next]!;
  const part = (whole: number): number => Math.floor((whole * (tick - before.tick)) / (after.tick - before.tick));
  const turn = remainder(after.direction - before.direction, 256);
  return [before.strength + part(after.strength - before.strength), remainder(before.direction + part(turn > 128 ? turn - 256 : turn), 256)];
}

/** How deep the snow is and how wet the ground, each 0 to 100,000. */
export interface Ground { readonly snow: number; readonly wet: number }

/** One step of the rule, with the strengths of rain and snow and the temperature at its tick. */
export function groundAfter({ snow, wet }: Ground, rain: number, snowing: number, degrees: number): Ground {
  snow = Math.max(snow + 4 * snowing - 4 * rain, 0);
  wet += 8 * rain;
  if (rain === 0 && snowing === 0 && (degrees <= 0 || snow === 0)) wet -= degrees > 15 ? 500 : degrees > 0 ? 250 : 50;
  if (snowing === 0 && degrees > 0) {
    const melted = Math.min(40 * degrees, snow);
    snow -= melted;
    wet += Math.floor(melted / 2);
  }
  if (snow > THIN) snow -= 1 + Math.floor((snow - THIN) / 1000);
  const limit = (number: number): number => Math.min(Math.max(number, 0), MAXIMUM_GROUND);
  return { snow: limit(snow), wet: limit(wet) };
}

/** Up to this strength fog hides nothing, and a storm is rain or snow from the other one on. */
const [THIN_FOG, STORM] = [40, 75];

/** How far one sees in fog and storms, in tiles, and from how far one is seen there. The server goes by the same rule. */
export function sightIn({ rain, snow, fog }: { readonly rain: number; readonly snow: number; readonly fog: number }): number {
  const falls = Math.max(rain, snow);
  return SIGHT - Math.floor((Math.max(falls >= STORM ? falls - 20 : 0, fog, THIN_FOG) - THIN_FOG) * 3 / 20);
}

/** What snow does on a ground, by the field `weather_ground`; on every other one it does nothing. */
export type Floor = 'soil' | 'hard' | 'snow' | '';
export const floorOf = (kind: string): Floor => (kind === 'soil' || kind === 'hard' || kind === 'snow' ? kind : '');

/** How many percent slower one walks where snow lies so deep. */
export function snowSlows(floor: Floor, deep: number): number {
  if (floor === '') return 0;
  // On roads it is trodden, and where the author has laid snow there is always some.
  const depth = floor === 'hard' ? deep / 2 : floor === 'snow' ? Math.max(deep, 30_000) : deep;
  return depth >= 85_000 ? 25 : depth >= 60_000 ? 15 : depth >= 30_000 ? 10 : 0;
}
