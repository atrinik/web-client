import type { Air } from '../world/magic/skies.ts';

/** The weather as one hears it. */
export interface Heard { readonly air: Air; readonly isInside: boolean }
export interface Today {
  readonly year: number;
  readonly month: string;
  readonly day: number;
  readonly season: string;
  /** 0 to 24, with its part. */
  readonly hour: number;
}

/** The calendar and the weather of the world. */
export interface Outside {
  /** Nothing in a world without a calendar. */
  today(): Today | undefined;
  /** Nothing where there is no weather, such as in caves. */
  heard(): Heard | undefined;
}

/** The time in steps of ten minutes: one of them is half a minute for the player. */
export function clockOf({ hour }: Pick<Today, 'hour'>): string {
  const tens = Math.floor(hour * 6 + 1e-6) % 144;
  return `${Math.floor(tens / 6)}:${tens % 6}0`;
}
