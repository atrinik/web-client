import type { Chosen } from './choices.ts';
import type { Body } from './figures.ts';

/** A piece of a picture, as the figure files name it, with the colours of its areas; null is as drawn. */
export interface Piece { readonly shape: string; readonly dyes: readonly (number | null)[] }

/** Something that somebody wears, or one of its parts. It does not matter who says so: the list of items for the own character, or a server for others. */
export interface GearPart {
  /** Where it is worn. Only what is in the hands has rules of its own. */
  readonly slot: 'weapon' | 'ranged' | (string & {});
  /** A name of `looks.json`. Empty for what nobody can see but for its magic. */
  readonly name: string;
  /** 0x01RRGGBB, or 0 as it is drawn. */
  readonly colours: readonly number[];
  /** 0 for none. The parts of one item have the same, which counts once for the slot. Not drawn yet. */
  readonly magic: number;
}
/** All that somebody wears. Of parts at the same place the first one shows. */
export interface Gear {
  readonly parts: readonly GearPart[];
  /** What state they are in, such as poisoned. Not drawn yet. */
  readonly conditions: readonly number[];
  /** What they have chosen for the look under it; missing if nothing is known of their people. */
  readonly chosen?: Chosen | undefined;
}

/** What `looks.json` says, as `docs/FIGURES.md` of `atrinik/content` tells. */
export interface Looks {
  /** Every colour that something can be dyed in, by its name, as `GearPart` has it. */
  readonly colours: ReadonlyMap<string, number>;
  /** What the picture of an item shows, by its name without the number. */
  readonly items: ReadonlyMap<string, readonly Pick<GearPart, 'name' | 'colours'>[]>;
  /** The pieces that make up a role, such as a shirt with its sleeves, and which of its colours each area has. */
  readonly roles: ReadonlyMap<Body, ReadonlyMap<string, readonly { readonly shape: string; readonly areas: readonly number[] }[]>>;
}

/** How long people hold what they shoot with after a shot. */
export const BOW_MS = 3000;
/** Nobody is told more. Servers send up to 20 for now. */
const MOST_PARTS = 32;
const MOST_COLOURS = 4;
/** The place on the body for underclothes. */
const UNDERCLOTHES = 'under_low';
/** The places of what is worn over them. The grown people of the world wear things without a slot. */
const OVER: ReadonlySet<string> = new Set(['shirt', 'trousers', 'chest', 'legs', 'robe']);
/** Marks a colour, so that black differs from none. */
const COLOUR = 0x0100_0000;

const wrong = (what: string): never => { throw new Error(`looks.json: ${what}`); };
const entries = (value: unknown, what: string): [string, unknown][] => (typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.entries(value) : wrong(`no ${what}`));
const list = (value: unknown, what: string): unknown[] => (Array.isArray(value) ? value : wrong(`${what} is no list`));
/** A line: a name, and what comes with it. */
const line = (value: unknown, what: string): [string, unknown[]] => {
  const [name, ...rest] = list(value, what);
  return typeof name === 'string' && rest.length <= MOST_COLOURS ? [name, rest] : wrong(`a line of ${what}`);
};

/** Reads the list; fails if anything about it is not as known. */
export function readLooks(file: unknown): Looks {
  const { version, colours, bodies, items } = Object.fromEntries(entries(file, 'object'));
  if (version !== 1) wrong(`version ${String(version)}`);
  const known = new Map(entries(colours, 'colours').flatMap(([group, names]) => entries(names, group)).map(([name, text]) =>
    [name, typeof text === 'string' && /^#[0-9a-f]{6}$/i.test(text) ? COLOUR + parseInt(text.slice(1), 16) : wrong(`the colour ${name}`)]));
  const all = Object.fromEntries(entries(bodies, 'bodies'));
  const roles = (body: Body) => new Map(entries(all[body], body).map(([role, pieces]) => [role, list(pieces, role).map((piece) => {
    const [shape, areas] = line(piece, role);
    return { shape, areas: areas.map((at) => (Number.isInteger(at) && (at as number) >= 0 ? at as number : wrong(`an area of ${role}`))) };
  })]));
  return {
    colours: known,
    items: new Map(entries(items, 'items').map(([item, parts]) => [item, list(parts, item).map((part) => {
      const [name, colours] = line(part, item);
      return { name, colours: colours.map((each) => known.get(each as string) ?? wrong(`a colour of ${item}`)) };
    })])),
    roles: new Map(Object.keys(all).map((body) => [body, roles(body)])),
  };
}

/** The parts that show an item, by the name of its picture: `sword.101` is a sword. None for what the list does not know. */
export const partsOf = ({ items }: Looks, slot: string, picture: string): readonly GearPart[] =>
  (items.get(picture.replace(/\.[^.]*$/, '')) ?? []).map((part) => ({ ...part, slot, magic: 0 }));

/**
 * The pieces to draw for what somebody wears, one for each place at most. `placeOf` says where a piece belongs, and nothing
 * for one that cannot be drawn. Of what is for the hands only one thing shows: the weapon, or the one to shoot with while somebody `shoots`.
 * Underclothes show only while nothing is worn over them, even something without a picture: they would shine through, and the body has plain ones.
 */
export function piecesOf({ roles }: Looks, body: Body, { parts }: Gear, placeOf: (shape: string) => string | undefined, shoots: boolean): readonly Piece[] {
  const worn = parts.slice(0, MOST_PARTS).map(({ slot, name, colours }) => {
    const dyes = colours.map((colour) => (colour >= COLOUR ? colour & 0xffffff : null));
    const role = roles.get(body)?.get(name);
    const pieces = role ? role.map(({ shape, areas }) => ({ shape, dyes: areas.map((at) => dyes[at] ?? null) })) : [{ shape: name, dyes }];
    return { slot, pieces: pieces.filter(({ shape }) => placeOf(shape) !== undefined) };
  });
  const held = (shoots ? ['ranged', 'weapon'] : ['weapon', 'ranged']).find((hand) => worn.some(({ slot, pieces }) => slot === hand && pieces.length > 0));
  const covered = parts.some(({ slot }) => slot === 'body' || slot === 'legs') || worn.some(({ pieces }) => pieces.some(({ shape }) => OVER.has(placeOf(shape)!)));
  const shown = new Map<string, Piece>();
  for (const { slot, pieces } of worn) {
    if ((slot === 'weapon' || slot === 'ranged') && slot !== held) continue;
    for (const piece of pieces) {
      const place = placeOf(piece.shape)!;
      if (!shown.has(place) && !(covered && place === UNDERCLOTHES)) shown.set(place, piece);
    }
  }
  return [...shown.values()];
}
