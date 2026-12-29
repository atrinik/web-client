import { STEP_MS } from './walk.ts';

/** The word of the server that the arrow flies may be so much late, and for how long somebody is then said to let go. */
const [LATE_MS, LOOSE_MS] = [250, 250];

/** Somebody with a bow: until when they draw it, and when the arrow flew. The server does not say if nothing comes of it. */
export interface Drawing { readonly until: number; readonly loosed: number }
export const REST: Drawing = { until: -Infinity, loosed: -Infinity };

/** They begin to draw, for an arrow that flies after so many ticks. */
export const drawing = (ticks: number, now: number): Drawing => ({ until: now + ticks * STEP_MS + LATE_MS, loosed: -Infinity });

/** Something flies. It is an arrow only if a bow was drawn for it. */
export const looses = (drawing: Drawing, now: number): Drawing => (now < drawing.until ? { until: -Infinity, loosed: now } : drawing);

/** Nothing comes of drawing it. */
export const lowered = (drawing: Drawing): Drawing => (drawing.until > drawing.loosed ? REST : drawing);

/**
 * What they do with the bow now. `struck` is when they last struck, as long as that shows: for whoever has no pictures with a bow a shot is a blow, and nobody
 * else may take it for one.
 */
export const aimOf = ({ until, loosed }: Drawing, now: number, struck?: number): 'draw' | 'shoot' | undefined => (now < until ? 'draw' : now - loosed < LOOSE_MS || struck === loosed ? 'shoot' : undefined);
