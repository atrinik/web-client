export interface Target {
  readonly id: number;
  readonly kind: 'enemy' | 'neutral' | 'friend';
  /** How dangerous it is, as a colour. */
  readonly color: string;
  readonly name: string;
  readonly level: number;
}

/** The last start of the time that every action shares, in the time of `performance.now()`. */
export interface Cooldown { readonly since: number; readonly seconds: number }
