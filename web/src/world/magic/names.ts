import type { Look } from './looks.ts';

/**
 * How a picture of the game is shown by an effect. The game names it by its animation, or by its picture if it has none.
 * What is not in the list keeps its picture, so a new spell needs a line here and no code.
 */
export type Spell =
  /** It flies from tile to tile. `hit` is what it does to somebody, `ends` how it bursts, and `trail` what stays for a while on the tiles behind it. */
  | { readonly kind: 'flies'; readonly look: Look; readonly hit: Look; readonly ends?: Look; readonly trail?: Look }
  /** It stays on its tile for a while. */
  | { readonly kind: 'lies'; readonly look: Look; readonly hit?: Look }
  /** It happens when it appears, and with `again` every second that it stays, as for a glow that marks a place. */
  | { readonly kind: 'once'; readonly look: Look; readonly again?: boolean };

/** How high spells fly, in art pixels: about as high as a chest. */
export const FLIGHT = 18;

const SPELLS: ReadonlyMap<string, Spell> = new Map(Object.entries({
  firebolt: { kind: 'flies', look: 'fire-bolt', hit: 'fire-hit', trail: 'fire-trail' },
  frostbolt: { kind: 'flies', look: 'frost-bolt', hit: 'frost-hit', trail: 'frost-trail' },
  lightning: { kind: 'flies', look: 'lightning', hit: 'shock-hit', trail: 'lightning-trail' },
  negabolt: { kind: 'flies', look: 'dark-bolt', hit: 'dark-hit', trail: 'dark-trail' },
  bullet: { kind: 'flies', look: 'magic-bolt', hit: 'magic-hit' },
  magic_missile: { kind: 'flies', look: 'magic-bolt', hit: 'magic-hit' },
  probebullet: { kind: 'flies', look: 'probe', hit: 'magic-hit' },
  cause_wounds: { kind: 'flies', look: 'wound-bolt', hit: 'wound-hit' },
  meteor: { kind: 'flies', look: 'fire-rock', hit: 'fire-hit', ends: 'blast' },
  asteroid: { kind: 'flies', look: 'ice-rock', hit: 'frost-hit', ends: 'ice-blast' },
  firebreath: { kind: 'lies', look: 'ground-fire', hit: 'fire-hit' },
  icestorm: { kind: 'lies', look: 'frost', hit: 'frost-hit' },
  raw_mana: { kind: 'lies', look: 'mana', hit: 'magic-hit' },
  holyword: { kind: 'lies', look: 'holy-light', hit: 'holy-hit' },
  burnout: { kind: 'lies', look: 'small-fire' },
  fire_trail: { kind: 'lies', look: 'small-fire' },
  effect_explosion: { kind: 'once', look: 'blast' },
  level_up: { kind: 'once', look: 'level-up' },
  meffect_blue: { kind: 'once', look: 'glow-blue', again: true },
  meffect_green: { kind: 'once', look: 'glow-green', again: true },
  meffect_pink: { kind: 'once', look: 'glow-pink', again: true },
  meffect_purple: { kind: 'once', look: 'glow-purple', again: true },
  meffect_yellow: { kind: 'once', look: 'glow-yellow', again: true },
} satisfies Record<string, Spell>));

/** The spell of an animation, or of a picture such as `meteor.101`. */
export const spellNamed = (name: string): Spell | undefined => SPELLS.get(name) ?? SPELLS.get(name.replace(/\.\w+$/, ''));

/** Whoever has no blood: the dead, slimes, plants, and what is made of stone, fire or ice. By the names of their animations. */
const BLOODLESS = /^(skel|demilich|dragon_skeletal|ghoul|lich|lost_soul|ghost|wraith|zombie|vampire|necromancer|blob_|cube_gel|gray_ooze|jelly_|pudding_|slime|elemental_|fairy|mud_hand|golem|icegolem|lavagolem|mandragora|wose_|quickwood|treant|snowman|bone_devil|demon_armour|demon_fire)/;
export const bleeds = (name: string): boolean => name !== '' && !BLOODLESS.test(name);
