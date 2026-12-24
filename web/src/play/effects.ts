/** Something that works on the player for a while, such as poison or a potion. */
export interface Effect {
  readonly key: string;
  readonly face: number;
  readonly name: string;
  /** What it does; may be empty. */
  readonly text: string;
  /** When it should end, in the time of `performance.now()`. Undefined if the end is not known. */
  readonly ends: number | undefined;
}

/** The server does not tell good from bad. These are never good; many others may be either. */
export const harmful = ({ key }: Effect): boolean => /^(poison|disease|condition):/.test(key);

/** Whole seconds left. */
export const left = ({ ends }: Effect, now: number): number | undefined => (ends === undefined ? undefined : Math.max(0, Math.ceil((ends - now) / 1000)));

/** A time in the space of an icon: seconds, or whole minutes. */
export const brief = (seconds: number): string => (seconds < 100 ? `${seconds}` : seconds < 6000 ? `${Math.ceil(seconds / 60)}m` : `${Math.ceil(seconds / 3600)}h`);

/** A time in words. */
export function lasting(seconds: number | undefined): string {
  if (seconds === undefined) return 'until it is cured or ends';
  if (seconds === 0) return 'about to end';
  const [minutes, rest] = [Math.floor(seconds / 60), seconds % 60];
  return [minutes > 0 ? `${minutes} min` : '', rest > 0 ? `${rest} s` : ''].filter(Boolean).join(' ') + ' left';
}
