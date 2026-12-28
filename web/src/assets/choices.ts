import type { Body, Look } from './figures.ts';

/** What somebody has chosen for their look, as the server says it: option, value, option, value and so on. */
export interface Chosen { readonly people: number; readonly pairs: readonly number[] }

export interface Value { readonly number: number; readonly name: string; readonly colour?: number; readonly shape?: string; /** How many areas the shape has that can be dyed; all that the option knows if the list does not say. */ readonly areas?: number }
/** Pictures that lie over a shape and only colour it, such as streaks in hair. */
export interface Layer { /** What follows the name of the shape in that of the pictures. */ readonly ending: string; readonly colouredBy: number }
/** Something to choose. Those of a kind that the page does not know are left out. */
export interface Option {
  readonly number: number;
  readonly name: string;
  readonly kind: 'body' | 'colour' | 'shape';
  /** The option that has the colour of this one. */
  readonly colouredBy: number | undefined;
  /** The options with the colours of its other areas, such as the fur in ears or the tip of a tail. A shape with fewer areas has none of the last ones. */
  readonly alsoColouredBy: readonly number[];
  /** The option whose colour this one has as long as it has none of its own, such as that of the hair for a beard. */
  readonly follows: number | undefined;
  /** The value that a colour has as long as nothing was chosen, instead of what the name gives. */
  readonly usual: number | undefined;
  /** What can lie over a chosen shape, in the order of drawing. */
  readonly layers: readonly Layer[];
  readonly values: ReadonlyMap<number, Value>;
}
/** A body of a people, and the shapes that it has where nothing was chosen, by their option. */
export interface OwnBody { readonly figure: string; readonly own: ReadonlyMap<number, string> }
export interface People {
  readonly number: number;
  readonly name: string;
  /** A few sentences for whoever makes a character. */
  readonly description?: string;
  readonly bodies: ReadonlyMap<number, OwnBody>;
  /** The body that belongs to an animation. */
  readonly animations: ReadonlyMap<string, number>;
}
/** What `choices.json` says, as decision 0011 of `atrinik/server` tells. What is offered comes from the server. */
export interface Choices {
  readonly options: ReadonlyMap<number, Option>;
  readonly peoples: ReadonlyMap<number, People>;
  /** The bodies that there are pictures of. */
  readonly bodies: ReadonlySet<Body>;
}

/** Marks a colour that is no entry of the list, so that black differs from none. */
export const FREE_COLOUR = 0x0100_0000;
const KINDS: readonly string[] = ['body', 'colour', 'shape'];

type Fields = Readonly<Record<string, unknown>>;
const wrong = (what: string): never => { throw new Error(`choices.json: ${what}`); };
const fields = (value: unknown, what: string): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : wrong(`${what} is no object`));
const list = (value: unknown, what: string): Fields[] => (Array.isArray(value) ? value.map((each) => fields(each, `one of ${what}`)) : wrong(`${what} is no list`));
const text = (value: unknown, what: string): string => (typeof value === 'string' && value !== '' ? value : wrong(`${what} is no text`));
const count = (value: unknown, what: string): number => (Number.isInteger(value) && (value as number) > 0 && (value as number) < FREE_COLOUR ? value as number : wrong(`${what} is no number`));
function numbered<T extends { readonly number: number }>(all: readonly T[], what: string): ReadonlyMap<number, T> {
  const known = new Map(all.map((each) => [each.number, each]));
  return known.size === all.length ? known : wrong(`a number of ${what} comes twice`);
}

/** Reads the list; fails if anything of a known kind is not as known. `bodies` are those that there are pictures of. */
export function readChoices(file: unknown, bodies: Iterable<Body>): Choices {
  const { version, options, peoples } = fields(file, 'the file');
  if (version !== 1) wrong(`version ${String(version)}`);
  const known = numbered(list(options, 'options').filter(({ kind }) => KINDS.includes(text(kind, 'a kind'))).map((option): Option => {
    const [name, kind] = [text(option['name'], 'the name of an option'), option['kind'] as Option['kind']];
    const read: Option = {
      number: count(option['number'], name), name, kind, colouredBy: option['coloured_by'] === undefined ? undefined : count(option['coloured_by'], `what colours ${name}`),
      alsoColouredBy: option['also_coloured_by'] === undefined ? [] : Array.isArray(option['also_coloured_by']) ? option['also_coloured_by'].map((each) => count(each, `what also colours ${name}`)) : wrong(`what also colours ${name} is no list`),
      usual: option['usual'] === undefined ? undefined : count(option['usual'], `the usual ${name}`),
      follows: option['follows'] === undefined ? undefined : count(option['follows'], `what ${name} follows`),
      layers: option['layers'] === undefined ? [] : list(option['layers'], `layers of ${name}`).map((layer) => ({ ending: text(layer['ending'], `an ending of ${name}`), colouredBy: count(layer['coloured_by'], `what colours a layer of ${name}`) })),
      values: numbered(list(option['values'], name).map((value): Value => {
        const its = text(value['name'], `a name of ${name}`);
        const { colour, shape, areas } = value;
        return {
          number: count(value['number'], its), name: its,
          ...(kind === 'colour' && { colour: typeof colour === 'string' && /^#[0-9a-f]{6}$/i.test(colour) ? parseInt(colour.slice(1), 16) : wrong(`the colour ${its}`) }),
          ...(kind === 'shape' && { shape: text(shape, `the shape of ${its}`), ...(areas !== undefined && { areas: count(areas, `the areas of ${its}`) }) }),
        };
      }), name),
    };
    if (read.usual !== undefined && (kind !== 'colour' || read.follows !== undefined || !read.values.has(read.usual))) wrong(`${name} cannot have a usual value like this`);
    if (read.alsoColouredBy.length > 0 && read.colouredBy === undefined) wrong(`${name} has a second colour, but no first`);
    return read;
  }), 'options');
  return {
    bodies: new Set(bodies),
    options: known,
    peoples: numbered(list(peoples, 'peoples').map((people): People => {
      const name = text(people['name'], 'the name of a people');
      const bodies = new Map(list(people['bodies'], `bodies of ${name}`).map((body) => [count(body['body'], `a body of ${name}`), {
        figure: text(body['figure'], `a figure of ${name}`),
        own: new Map(list(body['own'], `what a ${name} has`).map((own) => [count(own['option'], `an option of ${name}`), text(own['shape'], `a shape of ${name}`)])),
      }]));
      return {
        number: count(people['number'], name), name, bodies,
        // Only words to read, so a mistake in them spoils nothing else.
        ...(typeof people['description'] === 'string' && people['description'] !== '' && { description: people['description'] }),
        animations: new Map(list(people['animations'], `animations of ${name}`).map((each) => [text(each['animation'], `an animation of ${name}`), count(each['body'], `its body of ${name}`)])),
      };
    }), 'peoples'),
  };
}

/** The value that was chosen for an option; nothing if none was. */
export function valueOf({ pairs }: Pick<Chosen, 'pairs'>, option: number): number | undefined {
  for (let at = 0; at + 1 < pairs.length; at += 2) if (pairs[at] === option) return pairs[at + 1];
  return undefined;
}
/** The same choices with other values over them, as pairs whose options rise. */
export function withValues(pairs: readonly number[], values: ReadonlyMap<number, number>): readonly number[] {
  const all = new Map(values);
  for (let at = 0; at + 1 < pairs.length; at += 2) if (!all.has(pairs[at]!)) all.set(pairs[at]!, pairs[at + 1]!);
  return [...all].sort(([one], [other]) => one - other).flat();
}

/** The option that says a colour: the one itself, or the one that it follows as long as nothing was chosen for it, or nothing that is known. */
export function deciding(options: Choices['options'], number: number, chosen: Pick<Chosen, 'pairs'>): Option | undefined {
  const [option, value] = [options.get(number), valueOf(chosen, number)];
  if (option?.follows === undefined || (value !== undefined && (value >= FREE_COLOUR || option.values.has(value)))) return option;
  return options.get(option.follows);
}

/** All shapes that can be chosen, in the order of the list, and then those that bodies have by themselves. */
export function shapesOf({ options, peoples }: Choices): readonly string[] {
  const chosen = [...options.values()].flatMap(({ kind, values }) => (kind === 'shape' ? [...values.values()].map(({ shape }) => shape!) : []));
  return [...new Set([...chosen, ...[...peoples.values()].flatMap(({ bodies }) => [...bodies.values()].flatMap(({ own }) => [...own.values()]))])];
}

/**
 * The layers over what was chosen for an option, with the option of each. `has` tells whether there is a picture of a shape: ask for no other, since the
 * library would take a longer name for the shape itself, and dye all of it. Whoever has not chosen a shape has none, whatever they have by themselves.
 */
export function layersOf({ options }: Choices, option: Option, { pairs }: Pick<Chosen, 'pairs'>, has: (shape: string) => boolean): readonly { readonly shape: string; readonly option: Option }[] {
  const shape = option.values.get(valueOf({ pairs }, option.number) ?? 0)?.shape;
  return shape === undefined || !has(shape) ? [] : option.layers.flatMap(({ ending, colouredBy }) => {
    const its = options.get(colouredBy);
    return its?.kind === 'colour' && has(shape + ending) ? [{ shape: shape + ending, option: its }] : [];
  });
}

/** Whether a value is a colour that can be drawn, and not none or one of a newer list. */
export const isColour = ({ kind, values }: Option, value: number | undefined): boolean => kind === 'colour' && value !== undefined && (value >= FREE_COLOUR || values.has(value));

export const optionOf = ({ options }: Choices, kind: Option['kind']): Option | undefined => [...options.values()].find((option) => option.kind === kind);

/** The option that says the colour of something as long as nothing was chosen, such as that of the hair for a beard. */
const rootOf = (options: Choices['options'], option: number | undefined): number | undefined => (option === undefined ? undefined : options.get(option)?.follows ?? option);

/** The options with the colours of a shape, area by area. */
export function coloursOf({ colouredBy, alsoColouredBy, values }: Option, shape: string): readonly number[] {
  const areas = [...values.values()].find((value) => value.shape === shape)?.areas;
  return colouredBy === undefined ? [] : [colouredBy, ...alsoColouredBy].slice(0, areas);
}

/** The colour that an area has as long as nothing was chosen: that of the skin or the hair, which the name gives, or always the same one. */
export type Source = 'skin' | 'hair' | number;
export function sourceOf(choices: Choices, option: number): Source {
  const { options } = choices;
  const root = rootOf(options, option)!;
  const its = options.get(root);
  if (its?.usual !== undefined) return its.values.get(its.usual)!.colour!;
  return root === rootOf(options, optionOf(choices, 'body')?.colouredBy) ? 'skin' : 'hair';
}

/** Something that a body has by itself, with the colours of its areas. */
export interface OwnPiece { readonly shape: string; readonly colours: readonly Source[] }
const HAIR: readonly OwnPiece[] = [{ shape: 'hair', colours: ['hair'] }];
/** What those with a body have who have chosen nothing, in the order of the options. Several peoples can have the same body: this is what the first of them has. */
export function ownPieces(choices: Choices | undefined, body: Body): readonly OwnPiece[] {
  const own = [...choices?.peoples.values() ?? []].flatMap(({ bodies }) => [...bodies.values()]).find(({ figure }) => figure === body)?.own;
  if (!choices || !own) return HAIR;
  return [...choices.options.values()].flatMap((option) => {
    const shape = option.kind === 'shape' ? own.get(option.number) : undefined;
    return shape === undefined ? [] : [{ shape, colours: option.colouredBy === undefined ? ['hair' as const] : coloursOf(option, shape).map((each) => sourceOf(choices, each)) }];
  });
}
/** The colour of the hair that a name gives, from a look without anything chosen. */
export function hairOf(choices: Choices | undefined, { body, parts = [] }: Look): number | null {
  for (const { shape, colours } of ownPieces(choices, body)) {
    const dye = colours.includes('hair') ? parts.find((part) => part.shape === shape)?.dyes?.[colours.indexOf('hair')] : undefined;
    if (typeof dye === 'number') return dye;
  }
  return null;
}

/** A body with its number, if the page has pictures of it. */
interface Found { readonly number: number; readonly body: Body; readonly own: OwnBody['own'] }
const found = (drawn: Choices['bodies'], people: People | undefined, number: number | undefined): Found | undefined => {
  const known = number === undefined ? undefined : people?.bodies.get(number);
  return known && drawn.has(known.figure) ? { number: number!, body: known.figure, own: known.own } : undefined;
};
/** Which body shows somebody: the chosen one, or else that of their animation. Nothing for whoever is none of the new people, whatever was chosen. */
export function bodyFor(choices: Choices, animation: string, chosen?: Chosen): Found | undefined {
  const its = [...choices.peoples.values()].find(({ animations }) => animations.has(animation));
  if (!its) return undefined;
  const people = chosen && choices.peoples.get(chosen.people);
  const option = optionOf(choices, 'body');
  return (people && option && found(choices.bodies, people, valueOf(chosen, option.number))) ?? found(choices.bodies, its, its.animations.get(animation));
}

/**
 * The look that a name gives, with what was chosen over it: the same object if that changes nothing. `has` tells whether there is a picture of a shape.
 * Whatever is not known, or has no picture, counts as not chosen.
 */
export function chosenLook(choices: Choices, plain: Look, chosen: Chosen, has: (shape: string) => boolean): Look {
  const { options, peoples } = choices;
  const of = (people: People | undefined) => [...people?.bodies.values() ?? []].find(({ figure }) => figure === plain.body)?.own;
  // Whose people is not known has what others with this body have.
  const own = of(peoples.get(chosen.people)) ?? [...peoples.values()].map(of).find((each) => each) ?? new Map<number, string>();
  const parts = plain.parts ?? [];
  /** The colour that was chosen for an option, if any. */
  const picked = (number: number): number | undefined => {
    const option = deciding(options, number, chosen);
    const value = option && valueOf(chosen, option.number);
    if (value === undefined || option?.kind !== 'colour') return undefined;
    return value >= FREE_COLOUR ? value - FREE_COLOUR : option.values.get(value)?.colour;
  };
  const owned = ownPieces(choices, plain.body);
  const skin = typeof plain.dyes?.[0] === 'number' ? plain.dyes[0] : null;
  const hair = hairOf(choices, plain);
  /** That, or else what everything with the same colour has: ears that of the skin, and a beard that of the hair. */
  const colour = (number: number): number | null => {
    const source = picked(number) ?? sourceOf(choices, number);
    return source === 'skin' ? skin : source === 'hair' ? hair : source;
  };
  const shapes = [...options.values()].flatMap((option) => {
    const { number, kind, values } = option;
    if (kind !== 'shape') return [];
    const value = valueOf(chosen, number);
    const wanted = value === undefined ? undefined : values.get(value)?.shape;
    const shape = value === 0 ? undefined : wanted !== undefined && has(wanted) ? wanted : own.get(number);
    if (shape === undefined) return [];
    const over = layersOf(choices, option, chosen, has).flatMap((layer) => {
      const dye = picked(layer.option.number);
      return dye === undefined ? [] : [{ shape: layer.shape, dyes: [dye] }];
    });
    return [{ shape, dyes: option.colouredBy === undefined ? [hair] : coloursOf(option, shape).map(colour) }, ...over];
  });
  const body = optionOf(choices, 'body')?.colouredBy;
  const look: Look = { ...plain, dyes: [body === undefined ? skin : colour(body)], parts: [...shapes, ...parts.filter(({ shape }) => !owned.some((piece) => piece.shape === shape))] };
  return JSON.stringify(look) === JSON.stringify(plain) ? plain : look;
}
