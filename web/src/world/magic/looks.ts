import type { EffectInput } from '@seraphinastudios/tilewright-render';
import asleep from './effects/asleep.json' with { type: 'json' };
import bladeFire from './effects/blade-fire.json' with { type: 'json' };
import bladeFrost from './effects/blade-frost.json' with { type: 'json' };
import bladeGleam from './effects/blade-gleam.json' with { type: 'json' };
import bladeSparks from './effects/blade-sparks.json' with { type: 'json' };
import blast from './effects/blast.json' with { type: 'json' };
import blind from './effects/blind.json' with { type: 'json' };
import blood from './effects/blood.json' with { type: 'json' };
import cast from './effects/cast.json' with { type: 'json' };
import darkBolt from './effects/dark-bolt.json' with { type: 'json' };
import darkHit from './effects/dark-hit.json' with { type: 'json' };
import dazed from './effects/dazed.json' with { type: 'json' };
import darkTrail from './effects/dark-trail.json' with { type: 'json' };
import fall from './effects/fall.json' with { type: 'json' };
import fireBolt from './effects/fire-bolt.json' with { type: 'json' };
import fireHit from './effects/fire-hit.json' with { type: 'json' };
import fireRock from './effects/fire-rock.json' with { type: 'json' };
import fireTrail from './effects/fire-trail.json' with { type: 'json' };
import frost from './effects/frost.json' with { type: 'json' };
import frostBolt from './effects/frost-bolt.json' with { type: 'json' };
import frostHit from './effects/frost-hit.json' with { type: 'json' };
import frostTrail from './effects/frost-trail.json' with { type: 'json' };
import glow from './effects/glow.json' with { type: 'json' };
import groundFire from './effects/ground-fire.json' with { type: 'json' };
import hitSparks from './effects/hit-sparks.json' with { type: 'json' };
import heal from './effects/heal.json' with { type: 'json' };
import holyHit from './effects/holy-hit.json' with { type: 'json' };
import holyLight from './effects/holy-light.json' with { type: 'json' };
import iceBlast from './effects/ice-blast.json' with { type: 'json' };
import iceRock from './effects/ice-rock.json' with { type: 'json' };
import levelUp from './effects/level-up.json' with { type: 'json' };
import lightning from './effects/lightning.json' with { type: 'json' };
import lightningTrail from './effects/lightning-trail.json' with { type: 'json' };
import magicBolt from './effects/magic-bolt.json' with { type: 'json' };
import magicHit from './effects/magic-hit.json' with { type: 'json' };
import mana from './effects/mana.json' with { type: 'json' };
import paralysed from './effects/paralysed.json' with { type: 'json' };
import poisoned from './effects/poisoned.json' with { type: 'json' };
import probe from './effects/probe.json' with { type: 'json' };
import scared from './effects/scared.json' with { type: 'json' };
import shockHit from './effects/shock-hit.json' with { type: 'json' };
import slowed from './effects/slowed.json' with { type: 'json' };
import smallFire from './effects/small-fire.json' with { type: 'json' };
import weak from './effects/weak.json' with { type: 'json' };
import wornFire from './effects/worn-fire.json' with { type: 'json' };
import wornFrost from './effects/worn-frost.json' with { type: 'json' };
import wornGleam from './effects/worn-gleam.json' with { type: 'json' };
import wornSparks from './effects/worn-sparks.json' with { type: 'json' };
import woundBolt from './effects/wound-bolt.json' with { type: 'json' };
import woundHit from './effects/wound-hit.json' with { type: 'json' };

/** An effect file as it is read: the renderer checks it when it makes the effect. */
type File = Omit<EffectInput, 'format' | 'emitters'> & { readonly format: string; readonly emitters: readonly object[] };

/** Among what stands on the tile: before all of it, or on both sides of whoever is in the middle. */
export type Order = 'before' | 'around';
const [BEFORE, AROUND] = ['before', 'around'] as const;

export interface Shown {
  readonly file: File;
  readonly order: Order;
  /** Heights in the file count from the top of the head, not from the feet. */
  readonly from?: 'head';
  /** Bright and large for a moment. Whoever asks for less motion does not get it. */
  readonly isFlash?: boolean;
}

/** The same effect with its white parts in another colour. */
export function tinted(file: File, color: string): File {
  return JSON.parse(JSON.stringify(file).replaceAll('#ffffff', color)) as File;
}

/** Everything that magic, hits and conditions can look like. The files are the renderer's (docs/EFFECTS.md there). */
const ALL = {
  asleep: { file: asleep, order: BEFORE, from: 'head' },
  'blade-fire': { file: bladeFire, order: AROUND },
  'blade-frost': { file: bladeFrost, order: AROUND },
  'blade-gleam': { file: bladeGleam, order: AROUND },
  'blade-sparks': { file: bladeSparks, order: AROUND },
  blast: { file: blast, order: BEFORE, isFlash: true },
  blind: { file: blind, order: BEFORE, from: 'head' },
  blood: { file: blood, order: BEFORE },
  cast: { file: cast, order: AROUND },
  'dark-bolt': { file: darkBolt, order: BEFORE },
  'dark-trail': { file: darkTrail, order: BEFORE },
  'dark-hit': { file: darkHit, order: BEFORE },
  dazed: { file: dazed, order: BEFORE, from: 'head' },
  fall: { file: fall, order: BEFORE },
  'fire-bolt': { file: fireBolt, order: BEFORE },
  'fire-trail': { file: fireTrail, order: BEFORE },
  'fire-hit': { file: fireHit, order: BEFORE },
  'fire-rock': { file: fireRock, order: BEFORE },
  frost: { file: frost, order: AROUND },
  'frost-bolt': { file: frostBolt, order: BEFORE },
  'frost-trail': { file: frostTrail, order: BEFORE },
  'frost-hit': { file: frostHit, order: BEFORE },
  'ground-fire': { file: groundFire, order: AROUND },
  'hit-sparks': { file: hitSparks, order: BEFORE },
  heal: { file: heal, order: AROUND },
  'holy-hit': { file: holyHit, order: BEFORE },
  'holy-light': { file: holyLight, order: AROUND },
  'ice-blast': { file: iceBlast, order: BEFORE, isFlash: true },
  'ice-rock': { file: iceRock, order: BEFORE },
  'level-up': { file: levelUp, order: AROUND },
  lightning: { file: lightning, order: BEFORE },
  'lightning-trail': { file: lightningTrail, order: BEFORE },
  'magic-bolt': { file: magicBolt, order: BEFORE },
  'magic-hit': { file: magicHit, order: BEFORE },
  mana: { file: mana, order: AROUND },
  paralysed: { file: paralysed, order: BEFORE, from: 'head' },
  poisoned: { file: poisoned, order: AROUND },
  probe: { file: probe, order: BEFORE },
  scared: { file: scared, order: BEFORE, from: 'head' },
  'shock-hit': { file: shockHit, order: BEFORE, isFlash: true },
  slowed: { file: slowed, order: AROUND },
  'small-fire': { file: smallFire, order: AROUND },
  weak: { file: weak, order: AROUND },
  'worn-fire': { file: wornFire, order: AROUND },
  'worn-frost': { file: wornFrost, order: AROUND },
  'worn-gleam': { file: wornGleam, order: AROUND },
  'worn-sparks': { file: wornSparks, order: AROUND },
  'wound-bolt': { file: woundBolt, order: BEFORE },
  'wound-hit': { file: woundHit, order: BEFORE },
  'glow-blue': { file: tinted(glow, '#4a6eff'), order: AROUND },
  'glow-green': { file: tinted(glow, '#50e664'), order: AROUND },
  'glow-pink': { file: tinted(glow, '#ff78c8'), order: AROUND },
  'glow-purple': { file: tinted(glow, '#aa5aff'), order: AROUND },
  'glow-yellow': { file: tinted(glow, '#ffdc50'), order: AROUND },
} satisfies Record<string, Shown>;

export type Look = keyof typeof ALL;
export const LOOKS: Readonly<Record<Look, Shown>> = ALL;
