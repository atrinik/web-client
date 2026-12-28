import type { Build } from './builds.ts';
import type { Body } from './figures.ts';
import type { Fixed } from './fixed.ts';

/** How many tiles adults go in one round of walking. */
const ADULT = 0.8;

/** The creatures that are drawn as figures: how each of these bodies is built, and what each creature looks like, by its animation. */
export interface Creatures { readonly builds: ReadonlyMap<Body, Build>; readonly looks: ReadonlyMap<string, Fixed> }

type Fields = Readonly<Record<string, unknown>>;
const wrong = (what: string): never => { throw new Error(`creatures.json: ${what}`); };
const fields = (value: unknown, what: string): Fields => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Fields : wrong(`${what} is no object`));
const isPart = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 255;

/** Reads the list of them. A creature that is not in it keeps its old pictures. */
export function readCreatures(file: unknown): Creatures {
  const { version, figures, creatures } = fields(file, 'the file');
  if (version !== 1) wrong(`version ${String(version)}`);
  const builds = new Map(Object.entries(fields(figures, 'figures')).map(([body, value]): [Body, Build] => {
    const { head, walk } = fields(value, body);
    if (!Number.isSafeInteger(head) || (head as number) < 0) wrong(`head of ${body} is no height`);
    if (typeof walk !== 'number' || !(walk > 0 && walk < 10)) wrong(`walk of ${body} is no way`);
    return [body, { head: head as number, step: (walk as number) / ADULT }];
  }));
  const looks = new Map(Object.entries(fields(creatures, 'creatures')).map(([animation, value]): [string, Fixed] => {
    const { figure, colours } = fields(value, animation);
    if (typeof figure !== 'string' || !builds.has(figure)) return wrong(`nothing about the figure of ${animation}`);
    // None, if there is nothing on it that can have another colour.
    if (!Array.isArray(colours)) return wrong(`the colours of ${animation} are no list`);
    const dyes = (colours as readonly unknown[]).map((colour) => {
      if (!Array.isArray(colour) || colour.length !== 3 || !colour.every(isPart)) return wrong(`a colour of ${animation} is none`);
      const [red, green, blue] = colour as [number, number, number];
      return (red << 16) | (green << 8) | blue;
    });
    return [animation, { look: { body: figure, dyes, parts: [] } }];
  }));
  return { builds, looks };
}
