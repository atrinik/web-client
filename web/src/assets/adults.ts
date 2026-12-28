import type { Build } from './builds.ts';
import { withValues, type Choices } from './choices.ts';
import type { Body } from './figures.ts';
import type { Gear, GearPart, Looks } from './looks.ts';

/** A grown person of the world who looks like a player would with these choices and things, whatever they are called. */
export interface Adult {
  /** The old picture, for an animation that the art does not have. */
  readonly image?: string;
  /** Their body and what goes on it. Nothing if the page cannot tell what was chosen or is worn: then they keep the old picture. */
  readonly shows?: { readonly body: Body; readonly gear: Gear };
}

/** Nothing may follow from the name of the person, so these are always said. */
const ALWAYS = ['skin', 'hair_style', 'hair_colour'];
/** What a shape is called that somebody does without, such as the hair of a bald head. */
const NONE = 'none';

type Fields = Readonly<Record<string, unknown>>;
const wrong = (what: string): never => { throw new Error(`people.json: ${what}`); };
const fields = (value: unknown, what: string): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : wrong(`${what} is no object`));
const text = (value: unknown, what: string): string => (typeof value === 'string' && value !== '' ? value : wrong(`${what} is no text`));

/** Reads the grown people of the list, by their animations; none if it is older than them. Fails if it is not as known. `bodies` are those that players can have. */
export function readAdults(file: unknown, bodies: Iterable<Body>, builds: ReadonlyMap<Body, Build>, looks?: Looks, choices?: Choices): ReadonlyMap<string, Adult> {
  const { version, adults = {} } = fields(file, 'the file');
  if (version !== 1) wrong(`version ${String(version)}`);
  const grown = new Set([...bodies].filter((body) => builds.get(body)?.sits !== undefined));
  return new Map(Object.entries(fields(adults, 'adults')).map(([animation, value]): [string, Adult] => {
    const person = fields(value, animation);
    const image = person['image'] === undefined ? {} : { image: text(person['image'], `the image of ${animation}`) };
    if (!looks || !choices) return [animation, image];
    const body = text(person['figure'], `the figure of ${animation}`);
    if (!grown.has(body)) wrong(`${animation} cannot be a ${body}`);

    const said = fields(person['chosen'], `what is chosen for ${animation}`);
    for (const name of ALWAYS) if (!Object.hasOwn(said, name)) wrong(`${animation} has no ${name}`);
    const values = new Map(Object.entries(said).map(([name, value]): [number, number] => {
      const option = [...choices.options.values()].find((each) => each.name === name);
      if (!option || option.kind === 'body') return wrong(`${animation} cannot choose ${name}`);
      const known = [...option.values.values()].find((each) => each.name === value);
      if (!known && !(option.kind === 'shape' && value === NONE)) return wrong(`the ${name} of ${animation} is unknown: ${String(value)}`);
      return [option.number, known?.number ?? 0];
    }));

    /** The name of an item, or a line as in the list of items: a name, and then its colours. */
    const parts = (thing: unknown, slot: string): readonly GearPart[] => {
      if (typeof thing === 'string') return (looks.items.get(thing) ?? wrong(`${animation} has an unknown thing: ${thing}`)).map((part) => ({ ...part, slot, magic: 0 }));
      const [name, ...colours] = Array.isArray(thing) ? thing as readonly unknown[] : wrong(`a thing of ${animation} is no line`);
      return [{ slot, name: text(name, `a thing of ${animation}`), colours: colours.map((each) => looks.colours.get(each as string) ?? wrong(`a colour of ${animation} is unknown: ${String(each)}`)), magic: 0 }];
    };
    const wears = Array.isArray(person['wears']) ? person['wears'] as readonly unknown[] : wrong(`what ${animation} wears is no list`);
    const held = ['weapon', 'ranged'].flatMap((hand) => (person[hand] === undefined ? [] : parts(person[hand], hand)));
    // No people is said: the body tells what it has by itself.
    const chosen = { people: 0, pairs: withValues([], values) };
    return [animation, { ...image, shows: { body, gear: { parts: [...wears.flatMap((thing) => parts(thing, 'worn')), ...held], conditions: [], chosen } } }];
  }));
}
