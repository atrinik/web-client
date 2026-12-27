export const DAY = 24;

/** Where sun and moon stand at one moment. */
export interface SkyTime {
  /** The hour of the sun, 0 to 24; it rises at 6 and sets at 18. */
  readonly hour: number;
  /** How high the sun gets, as a share of midsummer's height. */
  readonly height: number;
  /** The hour of the moon, which rises and sets like the sun. */
  readonly moon: number;
  /** How much of the moon is lit, 0 to 1. */
  readonly lit: number;
  /** How much clouds cover the sky, 0 to 1; none if it is missing. */
  readonly clouds?: number;
  /** The part of their light that lamps outdoors have at night; all of it if it is missing. */
  readonly lamps?: number;
}

/** A fixed time with a full moon at night. */
export const fixed = (hour: number): SkyTime => ({ hour, height: 1, moon: (hour + DAY / 2) % DAY, lit: 1 });
