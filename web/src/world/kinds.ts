/** What the pictures of walls, rocks and roofs are of, by the table that comes with the art (`docs/WALL_KINDS.md` of `atrinik/content`). */

/** Where the client's own page has the table. */
export const MATERIALS = 'materials/';
/** How long the table may take. The game starts after it, or without it. */
const TABLE_MS = 15_000;
/** The form of the table that this reads. */
const VERSION = 1;

type Three = readonly [number, number, number];
type Corner = 'back' | 'right' | 'front' | 'left';
export type Opening = 'window' | 'framed' | 'grille' | 'open';
/** Which way a piece of roof falls. A strip covers the wall behind a roof. */
export type Falls = 'south' | 'east' | 'hip' | 'valley' | 'south-end' | 'east-end' | 'west-strip' | 'north-strip' | 'corner-strip';

interface Made {
  /** The picture, without what tells its side. */
  readonly name: string;
  readonly material: string;
  /** What the colour of the material is multiplied with. */
  readonly dye?: Three;
  /** There are no pictures of this material yet. */
  readonly planned: boolean;
  /** Art pixels, unless the server sends it as doubled: then it is as high as a storey. */
  readonly height: number;
}
export type Kind = Made & (
  | { readonly shape: 'wall'; readonly south: boolean; readonly east: boolean; /** Tiles. */ readonly thickness: number; readonly opening?: Opening; /** What stands on it. */ readonly top?: string }
  | { readonly shape: 'block' }
  | { readonly shape: 'cut' | 'round'; readonly without: Corner }
  | { readonly shape: 'slope'; readonly high: ReadonlySet<Corner> }
  | { readonly shape: 'roof'; readonly fall: Falls; /** How high its outer edge is. */ readonly eave: number }
);

const SHAPES = ['wall', 'block', 'cut', 'round', 'slope', 'roof'] as const;
const CORNERS = ['back', 'right', 'front', 'left'] as const;
const OPENINGS = ['window', 'framed', 'grille', 'open'] as const;
const FALLS = ['south', 'east', 'hip', 'valley', 'south-end', 'east-end', 'west-strip', 'north-strip', 'corner-strip'] as const;
/** No piece is higher than this, in art pixels. */
const HIGHEST = 200;

type Fields = Readonly<Record<string, unknown>>;

const wrong = (what: string): never => { throw new Error(`the table of walls is wrong: ${what}`); };
const fieldsOf = (value: unknown, what: string): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : wrong(what));
const listOf = (value: unknown, what: string): readonly unknown[] => (Array.isArray(value) ? value : wrong(what));
const textOf = (value: unknown, what: string): string => (typeof value === 'string' ? value : wrong(what));
const numberOf = (value: unknown, least: number, most: number, what: string): number => (typeof value === 'number' && value >= least && value <= most ? value : wrong(what));
/** One of these words, or nothing if it is newer than this client: then its picture stays one, as with an unknown shape. */
const oneOf = <T extends string>(value: unknown, all: readonly T[], what: string): T | undefined => all.find((each) => each === textOf(value, what));
/** The value under a name, but nothing that every object has. */
const under = (fields: Fields, name: string): unknown => (Object.hasOwn(fields, name) ? fields[name] : undefined);

/** A family with one of its exceptions: what it says of these pictures. */
interface Entry { readonly fields: Fields; readonly name: string }

/** The table, checked as a whole, so that a broken one shows at once and not in some far place. */
export class Kinds {
  readonly #entries = new Map<string, Entry>();
  readonly #materials = new Map<string, { readonly planned: boolean }>();
  readonly #dyes = new Map<string, Three>();
  readonly #sides: Fields;
  readonly #found = new Map<string, Kind | undefined>();

  constructor(table: unknown) {
    const { version, materials, dyes, sides, families } = fieldsOf(table, 'no table');
    if (version !== VERSION) wrong(`version ${String(version)}`);
    for (const [name, value] of Object.entries(fieldsOf(materials, 'materials'))) this.#materials.set(name, { planned: fieldsOf(value, name)['planned'] === true });
    for (const [name, value] of Object.entries(fieldsOf(dyes, 'dyes'))) {
      const parts = listOf(value, name).map((part) => numberOf(part, 0, 1, name));
      if (parts.length !== 3) wrong(name);
      this.#dyes.set(name, parts as unknown as Three);
    }
    this.#sides = fieldsOf(sides, 'sides');
    const add = (names: unknown, fields: Fields, what: string) => {
      for (const each of listOf(names, what)) {
        const name = textOf(each, what);
        if (this.#entries.has(name)) wrong(`${name} is there twice`);
        this.#entries.set(name, { fields, name });
      }
    };
    for (const each of listOf(families, 'families')) {
      const { pictures, except = [], ...family } = fieldsOf(each, 'a family');
      const what = String(family['family']);
      add(pictures, family, what);
      for (const other of listOf(except, what)) {
        const { pictures: names, ...fields } = fieldsOf(other, what);
        add(names, { ...family, ...fields }, what);
      }
    }
    // Every piece once, with all of its sides and colours.
    for (const { fields, name } of this.#entries.values()) {
      const table = under(this.#sides, String(fields['sides']));
      if (fields['sides'] !== undefined && table === undefined) wrong(`${name} has no sides`);
      const colours = fields['colours'] === undefined ? [] : Object.keys(fieldsOf(fields['colours'], name));
      for (const side of table === undefined ? ['101'] : Object.keys(fieldsOf(table, name))) for (const dye of ['', ...colours.map((colour) => `-${colour}`)]) this.#read(name, side, dye.slice(1));
    }
  }

  /** What a face shows, or nothing if that stays a picture. */
  of(face: string): Kind | undefined {
    if (this.#found.has(face)) return this.#found.get(face);
    // Further digits are of colours that are not the wall's, such as those of a stripe on it.
    const match = /^(.+)\.(\d{3})(?:-c)?(?:-(\d{2}))?(?:-\d{2})*$/.exec(face);
    const found = match ? this.#read(match[1]!, match[2]!, match[3] ?? '') : undefined;
    this.#found.set(face, found);
    return found;
  }

  #read(picture: string, number: string, colour: string): Kind | undefined {
    const fields = this.#entries.get(picture)?.fields;
    const shape = SHAPES.find((each) => each === fields?.['shape']);
    if (!fields || !shape) return undefined;
    const sides = fields['sides'] === undefined ? {} : under(fieldsOf(under(this.#sides, String(fields['sides'])), picture), number);
    if (sides === undefined) return undefined;
    const material = textOf(fields['material'], picture);
    const known = this.#materials.get(material) ?? wrong(`${picture} is of ${material}`);
    let dye = fields['dye'];
    if (colour === '00') dye = undefined;
    else if (colour !== '') {
      dye = fields['colours'] === undefined ? undefined : under(fieldsOf(fields['colours'], picture), colour);
      if (dye === undefined) return undefined;
    }
    const tone = dye === undefined ? undefined : this.#dyes.get(textOf(dye, picture)) ?? wrong(`${picture} has the dye ${String(dye)}`);
    const made: Made = { name: picture, material, planned: known.planned, height: numberOf(fields['height'], 1, HIGHEST, picture), ...(tone && { dye: tone }) };
    const side = fieldsOf(sides, picture);
    switch (shape) {
      case 'block': return { ...made, shape };
      case 'cut': case 'round': {
        const without = oneOf(side['without'], CORNERS, picture);
        return without && { ...made, shape, without };
      }
      case 'slope': {
        const high = listOf(side['high'], picture).map((corner) => oneOf(corner, CORNERS, picture));
        return high.every((corner) => corner !== undefined) ? { ...made, shape, high: new Set(high) } : undefined;
      }
      case 'roof': {
        const [fall, eave] = [oneOf(side['fall'], FALLS, picture), numberOf(fields['eave'], 0, made.height, picture)];
        return fall && { ...made, shape, fall, eave };
      }
      case 'wall': {
        const edges = listOf(side['edges'], picture).map((edge) => oneOf(edge, ['south', 'east'], picture));
        const opening = fields['opening'] === undefined ? undefined : oneOf(fields['opening'], OPENINGS, picture);
        const thickness = numberOf(fields['thickness'], 0.01, 1, picture);
        if (edges.includes(undefined) || (fields['opening'] !== undefined && !opening)) return undefined;
        return {
          ...made, shape, south: edges.includes('south'), east: edges.includes('east'), thickness,
          ...(opening && { opening }), ...(fields['top'] !== undefined && { top: textOf(fields['top'], picture) }),
        };
      }
    }
  }
}

/**
 * Loads the table from the address of the folder `materials/` of a content release. Nothing if it has none that this can read, or if there
 * is no such folder, and nothing is asked for then: walls and roofs stay the pictures they always were.
 */
export async function wallKinds(folder: string | undefined, limit = TABLE_MS): Promise<Kinds | undefined> {
  if (folder === undefined) return undefined;
  try {
    const response = await fetch(`${folder.replace(/\/?$/, '/')}kinds.json`, { signal: AbortSignal.timeout(limit) });
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw new Error('there is no table');
    return new Kinds(await response.json());
  } catch (error) {
    console.warn('walls and roofs stay pictures:', error);
    return undefined;
  }
}
