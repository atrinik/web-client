import type { GradeInput, LightingInput, SkyInput, SkyLightInput } from '@seraphinastudios/tilewright-render';
import type { SkyTime } from './sky.ts';

type Three = readonly [number, number, number];

/** The Moody look: very dark away from the lamps, soft shadows, heavy fog. */
export const LOOK = {
  night: 0.12, softness: 0.4, strength: 0.95, fade: 0.6, slope: 0.75, fog: 0.35, grey: 0.7, far: 0.62, farGrey: 0.35, flicker: 0.24, steps: 4,
} as const;
/** Art pixels as high as a tile is wide. */
export const LIGHT_TILE = 29;
/** Above this many art pixels lamps are weakest. */
export const FADE_HEIGHT = 96;
/** Ambient light where a tile's share is full; shares carry the rest. */
export const AMBIENT = 1.25;
export const BLOOM = { threshold: 0.5, strength: 0.8, radius: 20 } as const;
/**
 * The fog around the player, for a view of so many tiles. It reaches the nearest edge of the
 * view, so that nothing changes its look when it leaves the view, and begins a few tiles before.
 * Where whole maps show the world beyond, it is lighter.
 */
export const fogAround = (center: readonly [number, number], view: number, whole = false) => {
  const reach = (view + 1) / 2;
  const [fog, grey] = whole ? [LOOK.far, LOOK.farGrey] : [LOOK.fog, LOOK.grey];
  return { center, clear: reach - 4, reach, tint: [fog, fog, fog * 1.08] as const, grayscale: grey };
};
/** How strongly something to take shows through what hides it. */
export const FOUND = 0.6;
export const WATER = { size: 1.2, speed: 1, flow: [0.05, 0.12], ripple: 0.6, glint: 0.6 } as const;
export const LIGHTING: LightingInput = {
  ambient: [AMBIENT, AMBIENT, AMBIENT], steps: LOOK.steps, fade: LOOK.fade, fadeHeight: FADE_HEIGHT, tileHeight: LIGHT_TILE, facing: true,
};
/** What players see around themselves without a lamp; brighter than the server counts it, so that caves stay playable. */
export const OWN_LIGHT = { radius: 7, color: [0.62, 0.59, 0.55] } as const;
/** How much of the sky's own ambient light comes in under a roof. */
export const INDOORS = 0.43;

export const clamp = (value: number, low = 0, high = 1): number => Math.max(low, Math.min(high, value));
const mix = (a: Three, b: Three, part: number): [number, number, number] =>
  [a[0] + (b[0] - a[0]) * part, a[1] + (b[1] - a[1]) * part, a[2] + (b[2] - a[2]) * part];
const scale = (a: Three, by: number): [number, number, number] => [a[0] * by, a[1] * by, a[2] * by];

/** Where the sun or the moon stands at its hour: along tile x, tile y and up. */
function rise(hour: number, height = 1): [number, number, number] {
  const angle = ((hour - 6) / 12) * Math.PI;
  return [Math.cos(angle), 0.45 - 0.75 * Math.cos(angle), Math.max(-1, Math.sin(angle) * 1.3 * height)];
}

/** Hours from one place of the sun to the next. Its shadows fade from one to the other. */
const STEP = 0.25;
/** The share of a step in which the shadows rest, so that the next ones can be worked out ahead. */
const REST = 0.2;

function light(hour: number, height: number, color: Three, softness: number): SkyLightInput {
  const step = Math.floor(hour / STEP);
  return {
    toward: rise(step * STEP, height), next: rise((step + 1) * STEP, height), blend: clamp((hour / STEP - step - REST) / (1 - REST)), color, softness,
  };
}

export interface Daylight {
  /** Light that reaches open ground whatever the shadows. */
  readonly ambient: Three;
  readonly sky: SkyInput;
  readonly slope: number;
  /** What lamps still add under the open sky. */
  readonly lamps: number;
  readonly grade: Mood;
}

/** Tint, contrast and saturation. */
export type Mood = readonly [number, number, number, number, number];
const MOODS = {
  day: [1, 1, 1, 1.04, 1.08], low: [1.1, 0.98, 0.84, 1.06, 1.15], night: [0.86, 0.95, 1.12, 1.04, 0.72],
} as const satisfies Record<string, Mood>;
export const CAVE: Mood = [0.95, 0.97, 1.05, 1.1, 0.7];

export const blend = (a: Mood, b: Mood, part: number): Mood => {
  const at = (i: 0 | 1 | 2 | 3 | 4) => a[i] + (b[i] - a[i]) * part;
  return [at(0), at(1), at(2), at(3), at(4)];
};
export const gradeOf = ([red, green, blue, contrast, saturation]: Mood): GradeInput => ({ tint: [red, green, blue], contrast, saturation });

/** The light of a time of day. By a new moon only the stars are left at night. */
export function daylight({ hour, height: season, moon: moonHour, lit, clouds = 0, lamps = 1 }: SkyTime): Daylight {
  const n = LOOK.night;
  const height = rise(hour, season)[2];
  const [day, high] = [clamp(height / 0.35), clamp(height / 0.8)];
  // Clouds take the sun and its shadows, and less of the light from everywhere.
  const sun = scale(mix([0.95, 0.5, 0.25], [0.86, 0.83, 0.76], high), clamp(height / 0.15) * (1 - 0.8 * clouds));
  // As bright as it looks and not as it measures: half a moon seems much more than half as bright.
  const moon = scale([0.75, 0.95, 1.5], (0.12 + n * 0.9) * clamp(-height / 0.15) * clamp(rise(moonHour)[2] / 0.15) * Math.sqrt(lit) * (1 - 0.7 * clouds));
  const mood = height < 0.15 ? blend(MOODS.night, MOODS.low, clamp((height + 0.25) / 0.4)) : blend(MOODS.low, MOODS.day, clamp((height - 0.15) / 0.45));
  const open = mix([n * 0.75, n * 0.8, n * 1.15], [0.44, 0.48, 0.56], day);
  return {
    ambient: mix([n * 0.35, n * 0.4, n * 0.6], [0.24, 0.24, 0.26], day),
    sky: {
      open: clouds === 0 ? open : scale(open, 1 - 0.35 * clouds),
      wallHeight: 56,
      lights: [light(hour, season, sun, 0.06), light(moonHour, 1, moon, 0.08)],
    },
    slope: LOOK.slope * (0.6 + 0.4 * clamp((height - 0.1) / 0.2)) * (1 - 0.5 * clouds),
    lamps: 1 - 0.45 * day - (1 - lamps) * (1 - day),
    grade: clouds === 0 ? mood : blend(mood, [mood[0] * 0.96, mood[1], mood[2] * 1.05, mood[3], mood[4] * 0.66], clouds),
  };
}

/**
 * Lamps by the server's light radius. The server lights at most four tiles
 * around; the look spreads the same lamps further and softer.
 */
export function lamp(radius: number): { radius: number; strength: number } {
  const [reach, strength] = radius >= 13 ? [10, 1.5] : radius >= 10 ? [8, 1.3] : radius >= 5 ? [6.2, 1.05]
    : radius === 4 ? [4.8, 0.85] : radius === 3 ? [4, 0.8] : radius === 2 ? [3.2, 0.62] : [2.2, 0.45];
  return { radius: reach, strength: strength * LOOK.strength };
}

/** The raw light the server counts at a distance from a lamp; 1280 is daylight. */
export function serverLight(radius: number, distance: number): number {
  const [peak, reach] = radius >= 13 ? [1280, 4] : radius >= 10 ? [640, 4] : radius >= 5 ? [320, 4]
    : radius === 4 ? [160, 4] : radius === 3 ? [160, 3] : radius === 2 ? [80, 3] : [40, 2];
  const left = clamp(1 - distance / reach);
  return peak * (radius === 1 ? left : left * left);
}
