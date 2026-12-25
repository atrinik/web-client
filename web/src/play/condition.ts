/** How much there is of something, and how much there can be. */
export interface Amount { readonly now: number; readonly most: number }
/** How far somebody is within a level: what was gained and what it takes. At the highest level both are 0. */
export interface Growth { readonly gained: number; readonly needed: number }

/** A line of the window about the character. */
export interface Row { readonly name: string; readonly value: string; readonly growth?: Growth }
/** `isWide`: each line needs the whole width. */
export interface Section { readonly title: string; readonly rows: readonly Row[]; readonly isWide?: boolean }

/** How the player's character is, on whichever server. */
export interface Condition {
  /** 0 until the server says so. */
  readonly level: number;
  readonly health: Amount;
  readonly mana: Amount;
  readonly growth: Growth;
  /** Everything that the window tells. The first section needs no title. */
  sections(): readonly Section[];
}

/** How far within a level, in words. */
export const partOf = ({ gained, needed }: Growth): string => (needed ? `${Math.floor((gained / needed) * 100)} %` : 'Highest level');
