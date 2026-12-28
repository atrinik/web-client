import { Flag, framesOf, type AnimationEntry } from '../assets/animations.ts';
import type { ArtIndex, FaceEntry } from '../assets/art.ts';
import { assetCrc } from '../assets/crc.ts';
import { figureFiles, type FigureFiles } from '../assets/figures.ts';
import { Missing, type Files } from '../assets/files.ts';
import { itemPictures, NO_ITEMS, type Items } from '../assets/items.ts';
import { ART, artIndex, Library } from '../assets/library.ts';
import { MATERIALS, wallKinds, type Kinds } from '../world/kinds.ts';
import { land, type Land } from '../world/land.ts';
import { BLOCK, SLAB } from './blocks.ts';

/** The names of the art's animations, which only this part needs, and which release the art is from. `npm run pack-art` writes it. */
export interface Animations {
  readonly schema: string;
  readonly release: string;
  /** How many facings each has, and the names of its frames. */
  readonly animations: Readonly<Record<string, readonly [number, ...string[]]>>;
}
const NONE: Animations = { schema: 'atrinik-web-animations-v1', release: '', animations: {} };

/** Face 0 is for what has no picture of its own. */
const FACES = [new Uint8Array(), BLOCK, SLAB];
const [PLAIN, FLAT] = [1, 2] as const;

/**
 * A name without its last word, such as `water_lt.101` for `water_lt_calm.101`; nothing if it has one word only. New content may tell
 * things apart that the page still shows alike.
 */
export function shorter(name: string): string | undefined {
  const [, start, end] = /^(.+)_[^_.]+(\.[^.]*)?$/.exec(name) ?? [];
  return start && start + (end ?? '');
}

const WATER = /^(?:water_(?:lt|md|dk)\d*|lake|water_still)(?=\.|$)/;
/**
 * Adds a name for each kind of water and each shade of grass to pictures and animations that come without. They show the same picture, but the
 * page has to know that it is another place.
 */
export function placed(index: ArtIndex, animations: Animations['animations'], floors?: Land): readonly [ArtIndex, Animations['animations']] {
  const more = <T>(all: Readonly<Record<string, T>>, wordsOf: (name: string) => readonly string[], of: (value: T, word: string) => T = (value) => value): Record<string, T> => {
    const out = { ...all };
    for (const [name, value] of Object.entries(all)) for (const word of wordsOf(name)) {
      const [, start, end] = /^([^.]+)(.*)$/.exec(name) ?? [];
      const other = `${start}_${word}${end}`;
      if (!Object.hasOwn(all, other)) out[other] = of(value, word);
    }
    return out;
  };
  const wordsOf = (name: string) => (WATER.test(name) ? ['calm', 'dark'] : floors?.floor(name)?.soil === 'grass' && !/_(?:mid|dull)\./.test(name) ? ['mid', 'dull'] : []);
  const frame = (name: string, word: string) => (WATER.test(name) ? name.replace(/(?=\.)/, `_${word}`) : name);
  return [{ ...index, faces: more(index.faces, wordsOf) }, more(animations, (name) => (WATER.test(name) ? ['calm', 'dark'] : []),
    ([facings, ...frames], word) => [facings, ...frames.map((each) => frame(each, word))])];
}

/** The pictures that came with the page. The server only names them. */
export class Pack {
  readonly library: Library;
  /** The content release that they are from; empty if they do not say. */
  readonly release: string;
  /** What was asked for and is not there. It is drawn as a plain block. */
  readonly missing = new Set<string>();
  readonly #animations = new Map<string, number>();
  readonly #bags: Items['bags'];
  readonly #strikes = new Map<string, number>();
  /** Whoever is drawn as a figure and can be fought: creatures, and grown people of the world. */
  readonly #fighters: ReadonlySet<string>;

  constructor(art: ArtIndex, { release, animations: moving }: Animations, load?: ConstructorParameters<typeof Library>[4], kinds?: Kinds, figures?: FigureFiles, items: Items = NO_ITEMS, floors?: Land) {
    this.release = release;
    this.#bags = items.bags;
    const [index, animations] = placed(art, moving, floors);
    const faces: FaceEntry[] = [
      { name: '', size: 0, crc: 0 }, ...[BLOCK, SLAB].map((png) => ({ name: 'missing', size: png.length, crc: assetCrc(png) })),
      ...Object.entries(index.faces).map(([name, [crc]]) => ({ name, size: 0, crc })),
      // These take the place of older ones with the same name, which are there if a file does not come.
      ...Object.entries(items.pictures).map(([name, item]) => ({ name, size: 0, crc: (Object.hasOwn(index.faces, name) && index.faces[name]?.[0]) || 0, item })),
    ];
    const numbers = new Map(faces.map(({ name }, number) => [name, number]));
    const entries: AnimationEntry[] = [{ name: '', facings: 1, faces: [] }];
    for (const [name, [facings, ...frames]] of Object.entries(animations)) {
      this.#animations.set(name, entries.length);
      entries.push({ name, facings, faces: frames.map((frame) => numbers.get(frame) ?? PLAIN) });
    }
    // The world has some who are newer than the art. As long as their figure is not there, they show the picture that the world names.
    for (const [name, { image }] of [...figures?.fixed ?? [], ...figures?.adults ?? []]) if (image !== undefined && !this.#animations.has(name)) {
      this.#animations.set(name, entries.length);
      entries.push({ name, facings: 1, faces: [numbers.get(image) ?? PLAIN] });
    }
    this.#fighters = new Set([
      ...[...figures?.fixed ?? []].flatMap(([name, { look }]) => (figures!.builds.get(look.body)?.sits === undefined ? [name] : [])),
      ...[...figures?.adults ?? []].flatMap(([name, { shows }]) => (shows ? [name] : [])),
    ]);
    // These have pictures of a strike, whatever the art has. The figure itself shows it to its end.
    for (const name of this.#fighters) this.#strikes.set(name, 1);
    this.library = new Library(FILES, faces, entries, index, load, kinds, figures, floors);
  }

  /** The number of a picture, of the one with a word less in its name, or of a plain block; `flat` for what lies on the ground. */
  face(name: string, flat: boolean): number {
    const less = shorter(name);
    const known = name === '' ? undefined : this.library.number(name) ?? (less === undefined ? undefined : this.library.number(less));
    if (known !== undefined) return known;
    this.missing.add(name);
    return flat ? FLAT : PLAIN;
  }

  /** What stands for a picture in a bag, such as a bunch for a plant that grows. */
  inBag(face: number): number {
    const { name = '', item } = this.library.faces[face] ?? {};
    const other = item?.inBag ?? (Object.hasOwn(this.#bags, name) ? this.#bags[name] : undefined);
    return (other === undefined ? undefined : this.library.number(other)) ?? face;
  }

  /** The number of what a window shows for a picture. */
  icon(name: string): number { return this.inBag(this.face(name, false)); }

  /** The number of an animation; nothing if there is none, as for the name of a picture. */
  animation(name: string): number | undefined {
    const known = this.#animations.get(name);
    if (known !== undefined || this.library.number(name) !== undefined) return known;
    const less = shorter(name);
    return less === undefined ? undefined : this.#animations.get(less);
  }

  /** How many pictures of a strike an animation has for each direction; none if they are those of standing, as for many creatures. */
  strikes(name: string): number {
    let count = this.#strikes.get(name);
    if (count === undefined) {
      const entry = this.library.animations[this.animation(name) ?? 0];
      // Only animations with 25 facings tell a strike from standing and walking.
      const differs = entry?.facings === 25 && [1, 2, 3, 4, 5, 6, 7, 8].some((direction) => {
        const still = framesOf(entry, direction + 1, 0);
        return framesOf(entry, direction + 1, Flag.ATTACKING).some((face, at) => face !== still[at]);
      });
      this.#strikes.set(name, count = differs ? entry.faces.length / entry.facings : 0);
    }
    return count;
  }

  /** Whether it is a creature or a person of the world that is drawn as a figure, which has pictures of its death. */
  falls(name: string): boolean { return this.#fighters.has(name); }

  /** The first picture of an animation for a direction, 1 to 9 as `framesOf` counts them, or the last one. */
  still(name: string, direction: number, last = false): number | undefined {
    const animation = this.animation(name);
    return animation === undefined ? undefined : framesOf(this.library.animations[animation], direction, 0).at(last ? -1 : 0);
  }
}

/** There is no server to ask for more. */
const FILES: Files = {
  face: async (number) => FACES[number] ?? none(`picture ${number}`),
  text: async (name) => none(name),
  get: async (path) => none(path),
};
const none = (what: string): never => { throw new Missing(`no ${what}`); };

export async function loadPack(): Promise<Pack> {
  const [index, animations, kinds, figures, items, floors] = await Promise.all([artIndex(), animationsOf(), wallKinds(MATERIALS, true), figureFiles(location.href), itemPictures(), land()]);
  return new Pack(index, animations, undefined, kinds, figures, items, floors);
}

async function animationsOf(): Promise<Animations> {
  const response = await fetch(`${ART}animations.json`).catch(() => undefined);
  if (!response?.ok || !response.headers.get('content-type')?.includes('json')) return NONE;
  const list = await response.json() as Animations;
  return list.schema === NONE.schema ? list : NONE;
}
