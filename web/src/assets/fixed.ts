import type { Build } from './builds.ts';
import type { Body, Look, Outfits } from './figures.ts';

/** Somebody who always looks the same, such as a child of the world, whatever they are called. */
export interface Fixed {
  readonly look: Look;
  /** The old picture, for an animation that the art does not have. */
  readonly image?: string;
}

type Fields = Readonly<Record<string, unknown>>;
const wrong = (what: string): never => { throw new Error(`people.json: ${what}`); };
const fields = (value: unknown, what: string): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : wrong(`${what} is no object`));
const text = (value: unknown, what: string): string => (typeof value === 'string' && value !== '' ? value : wrong(`${what} is no text`));

/** Reads the list of them, by their animations. Fails if it is not as known, or names a colour that is not in the lists. */
export function readFixed(file: unknown, { dyes, hair, skins }: Outfits, builds: ReadonlyMap<Body, Build>): ReadonlyMap<string, Fixed> {
  const { version, people } = fields(file, 'the file');
  if (version !== 1) wrong(`version ${String(version)}`);
  const tones = Object.fromEntries(skins.map(({ name = '', colour }) => [name, colour]));
  return new Map(Object.entries(fields(people, 'people')).map(([animation, value]) => {
    const person = fields(value, animation);
    const colour = (colours: Readonly<Record<string, string>>, name: unknown, what: string): number => {
      const key = text(name, `${what} of ${animation}`);
      return Object.hasOwn(colours, key) ? parseInt(colours[key]!.slice(1), 16) : wrong(`${what} of ${animation} is unknown: ${key}`);
    };
    const figure = text(person['figure'], `the figure of ${animation}`);
    if (!builds.has(figure)) wrong(`bodies.json says nothing about ${figure}`);
    const clothes = Array.isArray(person['clothes']) ? person['clothes'] as readonly unknown[] : wrong(`the clothes of ${animation} are no list`);
    return [animation, {
      look: {
        body: figure, variant: text(person['body'], `the body of ${animation}`),
        dyes: [colour(tones, person['skin'], 'the skin'), ...clothes.map((name) => colour(dyes, name, 'a colour'))],
        parts: [{ shape: text(person['hair'], `the hair of ${animation}`), dyes: [colour(hair, person['hair_colour'], 'the hair colour')] }],
      },
      ...(person['image'] !== undefined && { image: text(person['image'], `the image of ${animation}`) }),
    }];
  }));
}
