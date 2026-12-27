import type { Offer } from '../play/choosing.ts';

/** What a server says about accounts and characters, and the names of what it has. */
export interface Race {
  readonly name: string;
  readonly description: string;
  readonly forms: readonly { readonly gender: string; readonly archetype: string; readonly face: string; /** Which picture it has in the world, by name. */ readonly animation?: string }[];
  /** The number of the people, where the server lets some choose their look. */
  readonly people?: number;
}

/** The characters a name or password may have, and how many. */
export interface Limits { readonly allowed: string; readonly minimum: number; readonly maximum: number }

/** What a new character can be. */
export interface Making {
  readonly races: readonly Race[];
  /** What its name may be; missing if the connection judges that. */
  readonly character?: Limits;
  /** The same in words. */
  readonly hint?: string;
  /** How many characters an account can have. */
  readonly most?: number;
  /** What each people can choose for the look; missing if the server knows no choosing. */
  readonly offers?: readonly Offer[];
}

export interface Rules extends Making {
  readonly account: Limits;
  readonly character: Limits;
  readonly password: Limits;
  /** The names of the 20 kinds of protection, in the order of `Stat.PROTECTION`. */
  readonly protections: readonly string[];
  /** The names of the paths of spells, in the order of their bits. */
  readonly paths: readonly string[];
  /** The experience each level starts at. */
  readonly levels: readonly number[];
}

/** Why a text breaks the rules, or nothing. The server is silent about some of these. */
export function complaint(what: string, value: string, { allowed, minimum, maximum }: Limits): string {
  if (value.length < minimum || value.length > maximum) return `${what} must have ${minimum} to ${maximum} characters.`;
  const bad = [...value].find((character) => !allowed.includes(character));
  return bad === undefined ? '' : `${what} cannot contain “${bad}”.`;
}
