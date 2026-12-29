import { FigureLibrary, TilewrightError, type Figure, type FigureFetchInfo, type FigureLibraryState, type LookInput, type TextureHandle, type TilewrightRenderer } from '@seraphinastudios/tilewright-render';
import type { Pixels, Sprite } from './art.ts';
import { gone } from '../net/version.ts';
import { TILE_HEIGHT } from '../world/grid.ts';
import { Bodies } from './bodies.ts';
import { readBuilds, type Build, type Sits } from './builds.ts';
import { bodyFor, chosenLook, ownPieces, readChoices, type Choices, type Chosen } from './choices.ts';
import { readCreatures, type Creatures } from './creatures.ts';
import { readAdults, type Adult } from './adults.ts';
import { readFixed, type Fixed } from './fixed.ts';
import { piecesOf, readLooks, type Gear, type Looks } from './looks.ts';

const FIGURES = 'figures/';
/** The name of a body, as in the lists of the content. */
export type Body = string;
/** People at double detail, or the same at half the size for the farthest zoom, which would skip every second pixel of the others. */
export type Size = 'fine' | 'half';
const SIZES = ['fine', 'half'] as const;
/** A name that can be part of an address. */
const NAME = /^[a-z][a-z0-9_]*$/;

/** Who is drawn as one of these, by the name of the animation, for a page without the list of choices. */
const PEOPLE: Readonly<Record<string, Body>> = { human_male: 'man', half_elf_male: 'man', human_female: 'woman', half_elf_female: 'woman' };
/** The body that shows somebody: the one that they have chosen, or that of their animation. */
export const bodyOf = (animation: string, chosen?: Chosen, choices?: Choices): Body | undefined =>
  (choices ? bodyFor(choices, animation, chosen)?.body : Object.hasOwn(PEOPLE, animation) ? PEOPLE[animation] : undefined);

/** The feet are in the middle of the tile, so far above its near corner. */
export const FEET = TILE_HEIGHT / 2;

/** The place on the body for all that is worn on the feet but socks. */
const SHOES = 'boots';
/** That for a bow, and those for what nobody holds together with one. */
const [BOW, PUT_AWAY]: readonly [string, ReadonlySet<string>] = ['bow', new Set(['weapon', 'shield'])];
/** The places of what is put away to cast a spell. */
const ARMS: ReadonlySet<string> = new Set(['weapon', BOW]);
/** The first texture of each library; it counts up from there. All else has lower numbers. */
const FIRST = 1_000_000;
/** What the finished pictures of everybody may take, and the sheets that they are made from. The renderer keeps 256 MiB of pictures at most, and the world needs the rest. */
const [MOST_BYTES, SHEET_BYTES] = [32 * 1024 * 1024, 64 * 1024 * 1024];
/** How long one library may work in a frame, and all of a size together. It takes so long only while many wait: a picture takes about half a millisecond on a PC. */
const [WORK_MS, ALL_WORK_MS, SEAT_WORK_MS, ALL_SEATS_WORK_MS] = [4, 8, 2, 4];
/** How long to wait before the files of people who sit, or have a bow, are asked for again. */
const SEAT_AGAIN_MS = 60_000;
/** How long the files that tell of the pictures may take. Nobody is to wait for them before a game. */
const FILES_MS = 15_000;
/** How long a picture of something worn may be on its way, and how long to wait before asking again: at first, and at most. */
const [SHEET_MS, AGAIN_MS, MOST_AGAIN_MS] = [15_000, 5000, 60_000];
/** How many of these may be on their way at once, so that each has enough of a slow line, and how often to look whether another one may go. */
const [MOST_SHEETS, TURN_MS] = [6, 10];
/** How many looks with something worn are remembered. In a crowd each has its own, and all may change at any time. */
const MOST_LOOKS = 1000;
/** The line around people: a share of 256 of their own colour. */
const OUTLINE = { shade: 165 } as const;

/** What somebody looks like, whoever says so: the body with its dye, and what is on it. Compared as an object, so keep it while nothing changes. */
export interface Look extends LookInput {
  readonly body: Body;
  /** Which of the bodies in the files it is, if they have several: such a look is always the same, whatever somebody is called, wears or has chosen. */
  readonly variant?: string;
}

type Outfit = Readonly<Record<string, readonly string[]>>;
/** The lists from which a name picks, as `docs/FIGURES.md` of `atrinik/content` tells. */
export interface Outfits {
  readonly version: number;
  readonly dyes: Readonly<Record<string, string>>;
  readonly hair: Readonly<Record<string, string>>;
  readonly skins: readonly { readonly name?: string; readonly colour: string; readonly hair: readonly string[] }[];
  readonly outfits: Readonly<Record<Body, readonly Outfit[]>>;
  /** More bodies: with a list of their own, or with the name of a body whose list fits. Older pages would draw them wrongly if they were among those above. */
  readonly bodies?: Readonly<Record<Body, { readonly outfits: string | readonly Outfit[] }>>;
}
/** The plain clothes for a body; none if the lists do not know it. */
export function clothesFor({ outfits, bodies = {} }: Outfits, body: Body): readonly Outfit[] {
  const of = (name: Body) => (Object.hasOwn(outfits, name) ? outfits[name] : Object.hasOwn(bodies, name) ? bodies[name]!.outfits : undefined);
  const its = of(body);
  const list = typeof its === 'string' ? of(its) : its;
  return Array.isArray(list) ? list : [];
}
type Load = (size: Size, body: Body) => Promise<unknown>;
export interface FigureFiles {
  readonly bodies: Bodies;
  /** How high each body is, and how it sits. */
  readonly builds: ReadonlyMap<Body, Build>;
  readonly outfits: Outfits;
  /** What worn items look like; missing if the page cannot tell, and then nobody shows any. */
  readonly looks?: Looks;
  /** What people can choose for their looks; missing if the page cannot tell, and then everybody looks as their name says. */
  readonly choices?: Choices;
  /** Those who always look the same, by their animations. */
  readonly fixed?: ReadonlyMap<string, Fixed>;
  /** Grown people of the world, who are dressed like players, by their animations. */
  readonly adults?: ReadonlyMap<string, Adult>;
  /** Loads the file for a body that sits. Nobody asks before somebody does. */
  readonly sitting?: Load;
  /** The same for one with a bow. It has only what fits together with that, and not every body has one. */
  readonly shooting?: Load;
  /** Where the pictures are. */
  readonly base: string;
}

/** Loads the lists that tell what people look like; nothing if there are none, and people look as they always did. The files of each body come when somebody has it. */
export async function figureFiles(page: string, limit = FILES_MS): Promise<FigureFiles | undefined> {
  const base = new URL(FIGURES, page).href;
  const early = AbortSignal.timeout(limit);
  const load = async (name: string, signal = early) => {
    const response = await fetch(`${base}${name}.json`, { signal });
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) throw new Error(`no ${name}`);
    return response.json() as Promise<unknown>;
  };
  // Without this list people only wear their plain clothes.
  const wearing = load('looks').then(readLooks).catch((error: unknown) => void console.warn('nobody shows what they wear:', error));
  const listed = load('choices').catch((error: unknown) => void console.warn('nobody shows a chosen look:', error));
  const wild = load('creatures').catch((error: unknown) => void console.warn('no creatures in new pictures:', error));
  const told = load('people').catch((error: unknown) => void console.warn('no children in new pictures:', error));
  try {
    const [outfits, people] = await Promise.all([load('outfits') as Promise<Outfits>, load('bodies').then(readBuilds)]);
    if (outfits.version !== 1) throw new Error(`outfits of version ${outfits.version}`);
    // Nobody can have a body without clothes for it, or one of an unknown height.
    const names = [...new Set([...Object.keys(outfits.outfits), ...Object.keys(outfits.bodies ?? {})])].filter((body) => NAME.test(body) && people.has(body) && clothesFor(outfits, body).length > 0);
    const creatures = creaturesIn(await wild);
    const builds = new Map([...creatures.builds, ...people]);
    const fixed = new Map([...creatures.looks, ...fixedIn(await told, outfits, people)]);
    const bodies = new Bodies([...new Set([...names, ...[...fixed.values()].map(({ look }) => look.body)])], async (body) => {
      const signal = AbortSignal.timeout(limit);
      const [fine, half] = await Promise.all([load(body, signal), load(`${body}.half`, signal)]);
      return { fine, half };
    });
    const [looks, list] = [await wearing, await listed];
    const choices = list === undefined ? undefined : choicesIn(list, names);
    const adults = adultsIn(await told, names, people, looks, choices);
    const more = (what: string): Load => (size, body) => load(`${body}.${what}${size === 'half' ? '.half' : ''}`, AbortSignal.timeout(limit));
    return { bodies, builds, outfits, fixed, adults, base, ...(looks && { looks }), ...(choices && { choices }), sitting: more('sit'), shooting: more('shoot') };
  } catch (error) {
    console.warn('no new pictures of people:', error);
    return undefined;
  }
}

function choicesIn(list: unknown, names: readonly Body[]): Choices | undefined {
  try {
    return readChoices(list, names);
  } catch (error) {
    console.warn('nobody shows a chosen look:', error);
    return undefined;
  }
}

function fixedIn(list: unknown, outfits: Outfits, builds: ReadonlyMap<Body, Build>): ReadonlyMap<string, Fixed> {
  try {
    return list === undefined ? new Map() : new Map([...readFixed(list, outfits, builds)].filter(([, { look }]) => NAME.test(look.body)));
  } catch (error) {
    console.warn('no children in new pictures:', error);
    return new Map();
  }
}

function adultsIn(list: unknown, names: readonly Body[], builds: ReadonlyMap<Body, Build>, looks?: Looks, choices?: Choices): ReadonlyMap<string, Adult> {
  try {
    return list === undefined ? new Map() : readAdults(list, names, builds, looks, choices);
  } catch (error) {
    console.warn('no grown people of the world in new pictures:', error);
    return new Map();
  }
}

function creaturesIn(list: unknown): Creatures {
  const none: Creatures = { builds: new Map(), looks: new Map() };
  try {
    if (list === undefined) return none;
    const { builds, looks } = readCreatures(list);
    return { builds, looks: new Map([...looks].filter(([, { look }]) => NAME.test(look.body))) };
  } catch (error) {
    console.warn('no creatures in new pictures:', error);
    return none;
  }
}

const color = (text: string): number => parseInt(text.slice(1), 16);

/** The skin, hair and clothes that go with a name, and what the body has by itself, as the list of choices says. Everybody works out the same. */
export function lookOf(outfits: Outfits, body: Body, name: string, choices?: Choices): Look {
  const { dyes, hair, skins } = outfits;
  let number = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(name.toLowerCase())) number = Math.imul(number ^ byte, 0x01000193) >>> 0;
  const pick = <T>(list: readonly T[]): T => {
    const at = number % list.length;
    number = Math.floor(number / list.length);
    return list[at]!;
  };
  const skin = pick(skins);
  const colours = { skin: color(skin.colour), hair: color(hair[pick(skin.hair)]!) };
  const outfit = pick(clothesFor(outfits, body));
  return {
    body, dyes: [colours.skin],
    parts: [...ownPieces(choices, body).map(({ shape, colours: its }) => ({ shape, dyes: its.map((each) => (typeof each === 'number' ? each : colours[each])) })), ...Object.entries(outfit).map(([shape, names]) => ({ shape, dyes: names.map((each) => color(dyes[each]!)) }))],
  };
}

/** The pictures of one body in one size, from one file. */
interface Stock {
  readonly library: FigureLibrary;
  /** What there are pictures of, and where on the body each belongs. */
  readonly places: ReadonlyMap<string, string>;
}
/** What the files of a body say of its pieces, for one size. */
type Known = Omit<Stock, 'library'>;
interface Wardrobe {
  /** Nothing as long as its files are not there. This one is then replaced by another. */
  readonly library: FigureLibrary | undefined;
  readonly places: Stock['places'];
  /** There are pictures to run. Older releases have none. */
  readonly runs: boolean;
  /** There are pictures to strike. Children have none. */
  readonly fights: boolean;
  /** There are pictures to cast a spell. Few have them. */
  readonly casts: boolean;
  /** There are pictures of somebody who is hit, and of somebody who dies. */
  readonly hurts: boolean;
  readonly falls: boolean;
  /** Nobody in the world: it asks for pictures so that their sheets are there before somebody needs them. */
  readonly first: Figure | undefined;
  /** The pictures to stand and walk are there. */
  stands: boolean;
  /** Those to run are there. */
  ran: boolean;
  /** They cannot be loaded for now. */
  failed: boolean;
  /** What else there are pictures of that are not there yet, in the order in which they are asked for. */
  readonly ahead: string[];
  /** All of them are there. */
  complete: boolean;
}
/** A look of somebody who sits, or has a bow, and how many pictures each action has. */
export interface Seated { readonly figure: Figure; readonly pictures: ReadonlyMap<string, number>; readonly look: Look; readonly size: Size }
/** What people do that has files of its own, and what happens without them. */
const KINDS = { sit: 'whoever rests stands:', shoot: 'nobody of this body draws a bow:' } as const;
type Kind = keyof typeof KINDS;
/** What there is for a body in one of them: nothing yet, and since when it is missing, if it is. */
interface More { stock?: Stock & { readonly pictures: ReadonlyMap<string, number> }; isComing: boolean; missing: number | undefined }
/** A look with the pictures that it is made of. */
export interface Worn { readonly figure: Pick<Figure, 'strip'>; readonly wardrobe: Wardrobe; readonly look: Look; readonly size: Size }

type Frames = Readonly<Record<string, readonly (readonly (readonly number[] | null)[] | null)[]>>;
/** The pictures of a piece on one build: its own, or those of another piece with other sheets. */
type Art = { readonly frames: Frames; readonly like?: undefined } | { readonly like: string; readonly sheets: Readonly<Record<string, number>> };
/** What the files say of a piece, as far as it is needed here. */
interface Shape { readonly place: string; readonly instead?: string; readonly art: Readonly<Record<string, Art>> }
interface FileParts {
  readonly shapes: Readonly<Record<string, Shape>>;
  /** The files with further pieces, each with its place. The library loads them when somebody wears one. */
  readonly parts?: Readonly<Record<string, { readonly shapes: Readonly<Record<string, string>> }>>;
  readonly actions: Readonly<Record<string, { readonly millis: readonly number[] }>>;
  readonly bodies: Readonly<Record<string, { readonly wears?: readonly string[] }>>;
}

const PLACES = new WeakMap<object, ReadonlyMap<string, string>>();
/** All pieces that a file knows and where on the body each belongs, those in other files, too. */
export function placesOf(file: unknown): ReadonlyMap<string, string> {
  const { shapes = {}, parts = {} } = file as Partial<FileParts>;
  let places = PLACES.get(file as object);
  if (!places) {
    const own = Object.entries(shapes).map(([name, { place }]) => [name, place] as const);
    PLACES.set(file as object, (places = new Map([...own, ...Object.values(parts).flatMap((part) => Object.entries(part.shapes))])));
  }
  return places;
}

/** What tells the pictures of a piece from others, also under a hat; only its name if they are in a part, so equal ones have to be in the first file. */
export function picturesOf(file: unknown, name: string): string {
  const { shapes = {} } = file as Partial<FileParts>;
  const of = (name: string | undefined) => {
    const shape = name === undefined ? undefined : shapes[name];
    return shape && { ...shape, instead: undefined, art: Object.entries(shape.art).map(([build, art]) => {
      if (art.like === undefined) return [build, art];
      const [{ like, sheets, ...rest }, other] = [art, shapes[art.like]!.art[build]!];
      return [build, { ...other, ...rest, frames: Object.fromEntries(Object.entries((other as { frames: Frames }).frames).map(([action, facings]) => [action, facings.map((frames) => frames?.map((frame) => frame && [sheets[frame[0]!]!, ...frame.slice(1)]) ?? null)])) }];
    }) };
  };
  return Object.hasOwn(shapes, name) ? JSON.stringify([of(name), of(shapes[name]!.instead)]) : name;
}

/** How every picture begins. */
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
/** How long nobody asks again for a file that the site does not have. */
const GONE_MS = 60_000;
const missing = new Map<string, number>();
/** Failures of what a body has by itself, such as ears. It can be drawn without that meanwhile, so nobody has to show the old picture for it. */
const spared = new WeakSet<object>();
const isSpared = (error: unknown): boolean => error instanceof Error && (spared.has(error) || isSpared(error.cause));
/** Loads a picture, or a file with further pieces. */
async function fetchFile(address: string, signal: AbortSignal, { kind }: Pick<FigureFetchInfo, 'kind'>): Promise<Blob> {
  if (performance.now() < (missing.get(address) ?? -Infinity)) throw new Error('the site does not have it');
  const response = await fetch(address, { signal });
  if (response.status === 404 || response.status === 410) {
    // It was there when the lists were made, so the site has others by now.
    missing.set(address, performance.now() + GONE_MS);
    gone.value = true;
  }
  // A site may answer with a page instead of a picture.
  if (!response.ok || response.headers.get('content-type')?.includes('html')) throw new Error(`no ${kind}, but ${response.status}`);
  const blob = await response.blob();
  if (kind === 'part') {
    // The library would refuse it, and leave out what it has. What was under that is gone.
    const { format } = JSON.parse(await blob.text()) as { readonly format?: unknown };
    if (typeof format !== 'string' || !format.startsWith('tilewright.figure-part/')) throw new Error('no part, but something else');
    return blob;
  }
  // The library would leave out what is none, and not tell.
  const start = new Uint8Array(await blob.slice(0, PNG.length).arrayBuffer());
  if (PNG.some((byte, at) => start[at] !== byte)) throw new Error('no picture, but something else');
  return blob;
}

/** A look by the names in the files. */
const inFile = ({ variant, ...look }: Look): LookInput => (variant === undefined ? look : { ...look, body: variant });

/** What people do that has pictures of its own; those to walk come with those to stand. */
const DEEDS = ['idle', 'run', 'strike'] as const;
export interface Trying { readonly action: string; readonly figure: Worn['figure'] }
const NOBODY: Worn['figure'] = { strip: () => undefined };

export interface FigureOptions {
  readonly bytes?: number;
  readonly fetchSheet?: (address: string, signal: AbortSignal, info: FigureFetchInfo) => Promise<Blob>;
  /** How long to wait before a picture of something worn is asked for again, at first. */
  readonly again?: number;
  /** How long such a picture may be on its way. */
  readonly patience?: number;
}

/** The pictures of people for one renderer. */
export class Figures {
  readonly #outfits: Outfits;
  readonly #builds: ReadonlyMap<Body, Build>;
  readonly #bytes: number;
  readonly #again: number;
  readonly #patience: number;
  readonly #files: Bodies;
  /** What is known of the bodies that somebody has; nothing for those whose files are not there yet. */
  readonly #known = new Map<Body, Readonly<Record<Size, Known>> | undefined>();
  /** Those whose file says something else than it should. */
  readonly #broken = new Set<Wardrobe>();
  /** Those of the bodies that somebody has shown. */
  readonly #wardrobes: Readonly<Record<Size, Map<Body, Wardrobe>>> = { fine: new Map(), half: new Map() };
  readonly #stills = new Map<Body, Sprite>();
  readonly #more: Readonly<Record<Kind, Readonly<Record<Size, Map<Body, More>>>>> = { sit: { fine: new Map(), half: new Map() }, shoot: { fine: new Map(), half: new Map() } };
  readonly #upload: (id: number, pixels: Pixels) => TextureHandle;
  readonly #open: (size: Size, body: Body, file: FileParts, more: { readonly firstId: number; readonly maximumBytes: number; readonly onError: (error: unknown) => void }) => FigureLibrary;
  readonly #loads: Readonly<Record<Kind, Load | undefined>>;
  /** Counts the frames. */
  #turn = 0;
  /** Nothing more is to be opened. */
  #ended = false;
  readonly #names = new Map<string, Look>();
  readonly #choices: Choices | undefined;
  readonly #fixed: ReadonlyMap<string, Fixed>;
  readonly #adults: ReadonlyMap<string, Adult>;
  /** The body of each animation, and what was found for each choice, so that nothing is looked up twice. */
  readonly #bodies = new Map<string, Body | undefined>();
  readonly #found = new WeakMap<Chosen, { readonly animation: string; readonly body: Body | undefined }>();
  /** What was under the things that somebody wears, by the look with them. Those of the same look are all decent in any of it. */
  readonly #under = new WeakMap<Look, Look>();
  readonly #made = new WeakMap<Chosen, { readonly plain: Look; readonly version: number; readonly look: Look }>();
  /** The looks with something worn or chosen, so that equal ones are the same object. */
  readonly #dressed = new Map<string, Look>();
  readonly #looks: Looks | undefined;
  /** The files of worn and chosen things that could not be loaded so far, for each thing with its size and body. */
  readonly #lost = new Map<string, Set<string>>();
  /** What can be chosen, with all that lies over it. */
  readonly #choosable: ReadonlySet<string>;
  /** How many of them are on their way. */
  #coming = 0;
  /** Another number means that other things can be shown than before. */
  version = 0;
  /** The pictures to stand and walk were there for the body of everybody in sight, or could not be loaded. The game waits for that before it begins, and sets this if that takes too long. */
  opened = false;

  constructor(renderer: TilewrightRenderer, upload: (id: number, pixels: Pixels) => TextureHandle, { bodies, builds, outfits, base, looks, choices, fixed = new Map(), adults = new Map(), sitting, shooting }: FigureFiles, options: FigureOptions = {}) {
    [this.#files, this.#upload] = [bodies, upload];
    this.#builds = builds;
    this.#outfits = outfits;
    this.#looks = looks;
    this.#choices = choices;
    this.#fixed = fixed;
    this.#adults = adults;
    this.#again = options.again ?? AGAIN_MS;
    this.#patience = options.patience ?? SHEET_MS;
    const fetchSheet = options.fetchSheet ?? fetchFile;
    this.#bytes = options.bytes ?? MOST_BYTES;
    this.#loads = { sit: sitting, shoot: shooting };
    this.#choosable = new Set([...choices?.options.values() ?? []].flatMap(({ values, layers }) => [...values.values()].flatMap(({ shape }) => (shape === undefined ? [] : [shape, ...layers.map(({ ending }) => shape + ending)]))));
    this.#open = (size, body, file, more) => {
      // What nobody goes without. The rest is only worn.
      const always = [...fixed.values()].filter(({ look }) => look.body === body).flatMap(({ look }) => look.parts!.map(({ shape }) => shape));
      const own = new Set(always.length > 0 ? always : ownPieces(choices, body).map(({ shape }) => shape));
      const plain = new Set([...own, ...clothesFor(outfits, body).flatMap((outfit) => Object.keys(outfit)), ...file.bodies[body]?.wears ?? []]);
      const isWorn = ({ shapes }: FigureFetchInfo) => shapes.length > 0 && !shapes.some((shape) => plain.has(shape));
      const load: typeof fetchSheet = async (address, signal, info) => {
        try {
          return await fetchSheet(address, signal, info);
        } catch (error) {
          // The file also has what shows under a hat, or a style with the same pictures. What else nobody goes without does not count.
          if (error instanceof Error && info.shapes.some((shape) => own.has(shape)) && !info.shapes.some((shape) => plain.has(shape) && !own.has(shape))) spared.add(error);
          throw error;
        }
      };
      return new FigureLibrary(renderer, file, {
        ...more, base, outline: OUTLINE, maximumSheetBytes: SHEET_BYTES,
        fetchSheet: (address, signal, info) => (isWorn(info) ? this.#insist(() => fetchSheet(address, AbortSignal.any([signal, AbortSignal.timeout(this.#patience)]), info), signal, `${more.firstId} ${address}`, info.shapes.map((shape) => `${size} ${body} ${shape}`)) : load(address, signal, info)),
      });
    };
  }

  /** Somebody with this body is about to come into sight. */
  expect(size: Size, body: Body): void { this.#wardrobe(size, body); }

  /** Something is to be there before the game begins. */
  get isOpening(): boolean { return !this.opened && SIZES.some((size) => this.#wardrobes[size].size > 0); }

  /** What the files say of a body that somebody has; nothing while they are not there. */
  #of(body: Body): Readonly<Record<Size, Known>> | undefined {
    const known = this.#known.get(body);
    if (known || this.#ended) return known;
    const files = this.#files.get(body);
    if (files) {
      try {
        const of = (size: Size): Known => {
          return { places: placesOf(files[size]) };
        };
        const both = { fine: of('fine'), half: of('half') };
        // Whoever has asked before has been told that there is nothing.
        if (this.#known.has(body)) this.version += 1;
        this.#known.set(body, both);
        return both;
      } catch (error) {
        console.warn(`no new pictures of a ${body}:`, error);
        this.#files.spoil(body);
      }
    }
    this.#known.set(body, undefined);
    return undefined;
  }

  /** The pictures of a body in a size. Before the game begins they are opened at once, and then one in a frame, since that takes several milliseconds. */
  #wardrobe(size: Size, body: Body): Wardrobe {
    let wardrobe = this.#wardrobes[size].get(body);
    if (!wardrobe) {
      wardrobe = { library: undefined, places: new Map(), runs: false, fights: false, casts: false, hurts: false, falls: false, first: undefined, stands: false, ran: false, failed: false, ahead: [], complete: false };
      this.#wardrobes[size].set(body, wardrobe);
      if (!this.opened) wardrobe = this.#fill(size, body, wardrobe);
    }
    return wardrobe;
  }

  /** Opens the pictures of a body if its files are there. */
  #fill(size: Size, body: Body, empty: Wardrobe): Wardrobe {
    const known = this.#of(body);
    if (!known || this.#ended) {
      empty.failed = this.#files.isMissing(body);
      return empty;
    }
    let library: FigureLibrary | undefined;
    try {
      library = this.#open(size, body, this.#files.get(body)![size] as FileParts, {
        firstId: this.#first(SIZES.indexOf(size), body), maximumBytes: this.#bytes,
        onError: (error) => {
          if (!isSpared(error)) wardrobe.failed = !wardrobe.stands;
          console.warn(`pictures of a ${body}:`, error);
        },
      });
      const first = library.figure(inFile(this.#anyOf(body, this.#files.get(body)![size] as FileParts)));
      if (!first) throw new Error(`no body of a ${body}`);
      const { actions } = library;
      const [hurts, falls] = ['hurt', 'fall'].map((action) => actions.includes(action)) as [boolean, boolean];
      // People have the pictures of that with those of a strike, and few of them are ever seen to fall.
      const ahead = this.isCreature(body) ? ['run', 'strike', 'hurt', 'fall'] : ['run', 'strike'];
      const wardrobe: Wardrobe = {
        library, places: known[size].places, runs: actions.includes('run'), fights: actions.includes('strike'), casts: actions.includes('cast'), hurts, falls, first, stands: false, ran: false, failed: false,
        ahead: ahead.filter((action) => actions.includes(action)), complete: false,
      };
      this.#wardrobes[size].set(body, wardrobe);
      this.version += 1;
      return wardrobe;
    } catch (error) {
      library?.destroy();
      console.warn(`no new pictures of a ${body}:`, error);
      empty.failed = true;
      this.#broken.add(empty);
      // Another renderer may have no trouble with a good file. The other size may be good, too, and somebody may be wearing something in it.
      const isFile = !(error instanceof TilewrightError) || error.code === 'invalid-figure';
      if (isFile && !SIZES.some((each) => this.#wardrobes[each].get(body)?.library)) {
        this.#files.spoil(body);
        this.#known.set(body, undefined);
      }
      return empty;
    }
  }

  /** The first texture of a library: those of all bodies near and far, then sitting near and far, and with a bow near and far. */
  #first(kind: number, body: Body): number { return FIRST * (1 + kind * this.#files.names.length + this.#files.names.indexOf(body)); }

  /** Whether there are other pictures for this by now, so that it has to be put together again. */
  isStale({ wardrobe, look, size }: Worn): boolean { return this.#wardrobes[size].get(look.body) !== wardrobe; }

  /** Whether it is known what worn things look like. */
  get wears(): boolean { return this.#looks !== undefined; }

  #bodyOf(animation: string, chosen?: Chosen): Body | undefined {
    const body = this.fixed(animation)?.body ?? this.dressing(animation)?.body ?? bodyOf(animation, chosen, this.#choices);
    return body !== undefined && this.#files.names.includes(body) ? body : undefined;
  }

  /** The look of whoever always has the same one. */
  fixed(animation: string): Look | undefined { return this.#fixed.get(animation)?.look; }

  /** The body and the things of a grown person of the world, whose look follows from them as that of a player does, and not from their name. */
  dressing(animation: string): Adult['shows'] { return this.#adults.get(animation)?.shows; }

  /** Somebody with this body; if the files have several, one of those that they have. */
  #anyOf(body: Body, { bodies }: FileParts): Look {
    const all = [...this.#fixed.values()].filter(({ look }) => look.body === body);
    return (all.find(({ look }) => Object.hasOwn(bodies, look.variant ?? body)) ?? all[0])?.look ?? this.look(body, '');
  }

  /** The body that shows somebody; nothing for whoever is none of the new people. */
  body(animation: string, chosen?: Chosen): Body | undefined {
    if (!chosen) {
      if (!this.#bodies.has(animation)) {
        this.#bodies.set(animation, this.#bodyOf(animation));
      }
      return this.#bodies.get(animation);
    }
    const known = this.#found.get(chosen);
    if (known?.animation === animation) return known.body;
    const body = this.#bodyOf(animation, chosen);
    this.#found.set(chosen, { animation, body });
    return body;
  }

  /**
   * The look that goes with a name, and with what was chosen: always the same object for the same things. What has no picture, or none that can be
   * loaded for now, counts as not chosen.
   */
  look(body: Body, name: string, chosen?: Chosen): Look {
    const key = `${body} ${name}`;
    let plain = this.#names.get(key);
    if (!plain) this.#names.set(key, (plain = lookOf(this.#outfits, body, name, this.#choices)));
    if (!chosen || !this.#choices) return plain;
    const known = this.#of(body);
    const made = this.#made.get(chosen);
    if (made?.plain === plain && made.version === this.version) return made.look;
    // By its exact name: the library would take something else for one that it does not know.
    const has = (shape: string) => known !== undefined && SIZES.every((size) => known[size].places.has(shape) && !this.#isLost(size, body, shape));
    const own = chosenLook(this.#choices, plain, chosen, has);
    const look = own === plain ? plain : this.#same(own);
    this.#made.set(chosen, { plain, version: this.version, look });
    return look;
  }

  /** The same without the pieces that were chosen, which may still have to be loaded; their colours are there. */
  bare(body: Body, name: string, chosen?: Chosen): Look {
    const plain = this.look(body, name);
    if (!chosen || !this.#choices) return plain;
    const own = chosenLook(this.#choices, plain, chosen, () => false);
    return own === plain ? plain : this.#same(own);
  }

  /**
   * Loads all that there is of the chosen things of a look, whatever somebody does in them, and tells which of them cannot be drawn, or not always.
   * Nothing if the pictures are given up meanwhile.
   */
  async lacking(size: Size, { body, parts = [] }: Look): Promise<ReadonlySet<string> | undefined> {
    const library = this.#wardrobes[size].get(body)?.library;
    const all = await Promise.all(parts.filter(({ shape }) => this.#choosable.has(shape)).map(async ({ shape }) => [shape, await library?.load(shape)] as const));
    return this.#ended ? undefined : new Set(all.flatMap(([shape, isThere]) => (isThere ? [] : [shape])));
  }

  /** Whether a picture of a piece cannot be loaded for now. Those of people who sit count as well, or the wearer would never be seen to. */
  #isLost(size: Size, body: Body, shape: string): boolean {
    return this.#lost.size > 0 && this.#lost.has(`${size} ${body} ${shape}`);
  }

  /** The object that stands for all looks like this one. Those that nobody asked for in a long time are forgotten. */
  #same(look: Look): Look {
    const key = JSON.stringify(look);
    const same = this.#dressed.get(key) ?? look;
    // Those that were asked for last stay longest.
    this.#dressed.delete(key);
    this.#dressed.set(key, same);
    if (this.#dressed.size > MOST_LOOKS) this.#dressed.delete(this.#dressed.keys().next().value!);
    return same;
  }

  /**
   * The same with what somebody wears, always the same object for the same things. The plain clothes stay where nothing else is worn, unless a
   * thing covers enough by itself. A thing whose pictures cannot be loaded for now counts as not worn.
   */
  dressed(size: Size, plain: Look, gear: Gear, shoots: boolean): Look {
    const places = this.#looks && this.#of(plain.body)?.[size].places;
    if (!this.#looks || !places) return plain;
    const pieces = piecesOf(this.#looks, plain.body, gear, (shape) => (this.#isLost(size, plain.body, shape) ? undefined : places.get(shape)), shoots);
    if (pieces.length === 0) return plain;
    const taken = new Set(pieces.map(({ shape }) => places.get(shape)));
    const { whole } = this.#builds.get(plain.body)!;
    const clothes = pieces.some(({ shape }) => whole?.has(shape)) ? new Set(clothesFor(this.#outfits, plain.body).flatMap((outfit) => Object.keys(outfit))) : undefined;
    const look = this.#same({ ...plain, parts: [...plain.parts!.filter(({ shape }) => !taken.has(places.get(shape)) && !clothes?.has(shape)), ...pieces] });
    this.#under.set(look, plain);
    return look;
  }

  /** Loads a file for something worn, however often it takes. The library would leave the thing out meanwhile, and what was under it is gone. */
  async #insist(load: () => Promise<Blob>, signal: AbortSignal, file: string, things: readonly string[]): Promise<Blob> {
    for (let wait = this.#again; ; wait = Math.min(MOST_AGAIN_MS, wait * 2)) {
      // First what everybody needs, and then a few at a time.
      while (!signal.aborted && (!this.opened || this.#coming >= MOST_SHEETS)) await new Promise((done) => setTimeout(done, TURN_MS));
      signal.throwIfAborted();
      this.#coming += 1;
      try {
        const blob = await load();
        for (const thing of things) {
          const files = this.#lost.get(thing);
          if (!files?.delete(file) || files.size > 0) continue;
          this.#lost.delete(thing);
          this.version += 1;
        }
        return blob;
      } catch (error) {
        // The game is over.
        signal.throwIfAborted();
        for (const thing of things) {
          const files = this.#lost.get(thing);
          files?.add(file);
          if (files) continue;
          this.#lost.set(thing, new Set([file]));
          this.version += 1;
          if (thing === things[0]) console.warn('a file for something worn:', error);
        }
      } finally {
        this.#coming -= 1;
      }
      await new Promise((done) => setTimeout(done, wait));
    }
  }

  /** How far the steps of a body go, as a share of those of an adult. */
  step(body: Body): number { return this.#builds.get(body)!.step; }

  /** Whether it is the body of a creature. */
  isCreature(body: Body): boolean { return this.#builds.get(body)?.sits === undefined; }

  /** How a body sits that somebody has who does. */
  sits(body: Body): Sits { return this.#builds.get(body)!.sits!; }

  /** How much lower than drawn a picture of somebody who sits belongs, in pixels of the large files: shoes make a difference, and socks do not. */
  sinks(size: Size, { body, parts = [] }: Look, action: string, at: number): number {
    const by = this.sits(body).barefoot.get(action)?.[at] ?? 0;
    const places = by === 0 ? undefined : this.#of(body)?.[size].places;
    return places && !parts.some(({ shape }) => places.get(shape) === SHOES) ? by : 0;
  }

  /** A clear picture, as high as people of this body are above the near corner of their tile. */
  still(body: Body): Sprite {
    let still = this.#stills.get(body);
    if (!still) {
      const [width, height] = [8, this.#builds.get(body)!.head + FEET];
      still = { texture: this.#upload(FIRST - 1 - this.#stills.size, { width, height, rgba: new Uint8Array(width * height * 4) }), frame: { x: 0, y: 0, width, height } };
      this.#stills.set(body, still);
    }
    return still;
  }

  /** Puts a look together. `last` is what the same person wore, which shows until the new pictures are there, if they are of the same kind. */
  wear(size: Size, look: Look, last?: Worn): Worn {
    const wardrobe = this.#wardrobe(size, look.body);
    if (!wardrobe.library) return { figure: NOBODY, wardrobe, look, size };
    // The library would show something else for what it does not know, such as a sword for a whip.
    const parts = look.parts?.filter(({ shape }) => wardrobe.places.has(shape)) ?? [];
    // The list of children may be of another release than the files, and name a body that they do not have. Whoever comes into sight with that shows the old picture.
    const figure = wardrobe.library.figure(inFile({ ...look, parts }), last?.wardrobe === wardrobe ? last.figure as Figure : undefined);
    return { figure: figure ?? NOBODY, wardrobe, look, size };
  }

  /**
   * The same look for somebody who sits; nothing while the files for that are not there. Asking loads them, so ask only for somebody who does. The pictures
   * belong to another library, so `last` is what they sat in before, and not what they stood in. If something worn has no picture there, the plain clothes under it show.
   */
  seat(size: Size, look: Look, last?: Seated): Seated | undefined {
    if (this.isCreature(look.body)) return undefined;
    const stock = this.#stock('sit', size, look.body);
    // As long as the other files are not there, nobody knows what is worn.
    if (!stock || !this.#of(look.body)) return undefined;
    const parts = look.parts?.filter(({ shape }) => stock.places.has(shape)) ?? [];
    const [plain, { whole }] = [this.#under.get(look), this.#builds.get(look.body)!];
    if (plain?.parts && parts.length < look.parts!.length && !parts.some(({ shape }) => whole?.has(shape))) {
      const taken = new Set(parts.map(({ shape }) => stock.places.get(shape)));
      parts.unshift(...plain.parts.filter(({ shape }) => stock.places.has(shape) && !taken.has(stock.places.get(shape))));
    }
    return this.#in(stock, size, look, parts, last);
  }

  /**
   * The same for somebody with a bow in the hand, who has it ready and can draw it. Nothing for whoever has none, or wears something without a picture for
   * that: all of somebody comes from the same files, or the arms would be elsewhere than the sleeves.
   */
  archer(size: Size, look: Look, last?: Seated): Seated | undefined {
    const places = this.#of(look.body)?.[size].places;
    if (!places || this.isCreature(look.body) || !look.parts?.some(({ shape }) => places.get(shape) === BOW)) return undefined;
    const stock = this.#stock('shoot', size, look.body);
    const parts = look.parts.filter(({ shape }) => places.has(shape) && !PUT_AWAY.has(places.get(shape)!));
    return stock && parts.every(({ shape }) => stock.places.has(shape)) ? this.#in(stock, size, look, parts, last) : undefined;
  }

  /** The same look without anything to fight with; that itself if there is nothing. */
  unarmed(size: Size, look: Look): Look {
    const places = this.#of(look.body)?.[size].places;
    const parts = look.parts?.filter(({ shape }) => !ARMS.has(places?.get(shape) ?? ''));
    return !parts || parts.length === look.parts!.length ? look : this.#same({ ...look, parts });
  }

  /** What there is of a body for that. Asking loads it. */
  #stock(kind: Kind, size: Size, body: Body): More['stock'] {
    const { stock } = this.#moreOf(kind, size, body);
    if (!stock) void this.#bring(kind, size, body);
    return stock;
  }

  #in(stock: NonNullable<More['stock']>, size: Size, look: Look, parts: NonNullable<Look['parts']>, last?: Seated): Seated | undefined {
    const figure = stock.library.figure(inFile({ ...look, parts }), last?.size === size && last.look.body === look.body ? last.figure : undefined);
    return figure && { figure, pictures: stock.pictures, look, size };
  }

  #moreOf(kind: Kind, size: Size, body: Body): More {
    const all = this.#more[kind][size];
    let more = all.get(body);
    if (!more) all.set(body, (more = { isComing: false, missing: undefined }));
    return more;
  }

  /** Whether there may be pictures of somebody who sits, now or soon. */
  seats(size: Size, { body }: Look): boolean { return this.#loads.sit !== undefined && !this.isCreature(body) && this.#moreOf('sit', size, body).missing === undefined; }

  async #bring(kind: Kind, size: Size, body: Body): Promise<void> {
    const [more, load] = [this.#moreOf(kind, size, body), this.#loads[kind]];
    if (!load || more.isComing || (more.missing !== undefined && performance.now() - more.missing < SEAT_AGAIN_MS)) return;
    more.isComing = true;
    try {
      const file = await load(size, body) as FileParts;
      if (this.#ended) return;
      const library = this.#open(size, body, file, { firstId: this.#first(SIZES.length * (kind === 'sit' ? 1 : 2) + SIZES.indexOf(size), body), maximumBytes: this.#bytes, onError: (error) => console.warn(`pictures of a ${body} (${kind}):`, error) });
      if (!library.figure(inFile(this.#anyOf(body, file)))) {
        library.destroy();
        throw new Error(`no body of a ${body}`);
      }
      Object.assign(more, { stock: { library, places: placesOf(file), pictures: new Map(Object.entries(file.actions).map(([name, { millis }]) => [name, millis.length])) }, missing: undefined });
    } catch (error) {
      more.missing = performance.now();
      console.warn(KINDS[kind], error);
    } finally {
      more.isComing = false;
    }
  }

  /** For each thing that people do, somebody who nobody sees with this look. Once each has shown it, all of its pictures have arrived. */
  tries({ wardrobe, look, size }: Worn): Trying[] {
    return DEEDS.filter((action) => wardrobe.library?.actions.includes(action)).map((action) => ({ action, figure: this.wear(size, look).figure }));
  }

  /** Whether some have no picture because there is no room for more. */
  isFull({ wardrobe }: Worn): boolean { return (wardrobe.library?.state().waitingForRoom ?? 0) > 0; }

  /** Makes pictures that are waited for. Call it for each frame, before asking for those of anybody. While the own character is `dressing`, only what somebody shows is loaded besides. */
  work(size: Size, dressing = false): void {
    // What has just arrived, and what could not be opened in the frame that asked for it.
    for (const [body, known] of this.#known) if (!known) this.#of(body);
    for (const each of SIZES) for (const [body, wardrobe] of this.#wardrobes[each]) {
      if (wardrobe.library || this.#broken.has(wardrobe)) continue;
      if (this.#fill(each, body, wardrobe).library && this.opened) break;
    }
    // Another one begins in each frame, so that all have their turn when the time is short.
    this.#turn += 1;
    const inTurn = <T>(all: ReadonlyMap<Body, T>): readonly T[] => {
      const [each, first] = [[...all.values()], this.#turn % Math.max(1, all.size)];
      return [...each.slice(first), ...each.slice(0, first)];
    };
    const clock = (most: number, together: number) => {
      const end = performance.now() + together;
      return () => Math.max(0, Math.min(most, end - performance.now()));
    };
    const forLooks = clock(WORK_MS, ALL_WORK_MS);
    for (const each of SIZES) for (const { library } of inTurn(this.#wardrobes[each])) {
      if (!library) continue;
      library.work(each === size ? forLooks() : 0);
    }
    const forSeats = clock(SEAT_WORK_MS, ALL_SEATS_WORK_MS);
    for (const all of Object.values(this.#more)) for (const each of SIZES) for (const { stock } of inTurn(all[each])) {
      if (!stock) continue;
      stock.library.work(each === size ? forSeats() : 0);
    }
    const all = [...this.#wardrobes[size].values()];
    for (const wardrobe of all) {
      if (!wardrobe.first || wardrobe.complete || (dressing && this.opened && wardrobe.stands)) continue;
      // First what everybody needs, and then what the first run and the first strike would have to wait for.
      const { ahead } = wardrobe;
      const strip = wardrobe.first.strip((this.opened && wardrobe.stands && ahead[0]) || 'idle', 4);
      if (strip) [wardrobe.stands, wardrobe.failed] = [true, false];
      wardrobe.ran ||= strip?.action === 'run';
      if (strip?.action === ahead[0]) ahead.shift();
      wardrobe.complete = wardrobe.stands && ahead.length === 0;
    }
    this.opened ||= all.length > 0 && all.every(({ stands, failed }) => stands || failed);
  }

  /** What there is of each body that somebody has. */
  state(): Record<Size, Record<Body, FigureLibraryState>> {
    const of = (size: Size) => Object.fromEntries([...this.#wardrobes[size]].flatMap(([body, { library }]) => (library ? [[body, library.state()]] : [])));
    return { fine: of('fine'), half: of('half') };
  }

  /** Stops loading, whatever became of the renderer. That is gone already, with all of the pictures. */
  destroy(): void {
    this.#ended = true;
    for (const size of SIZES) for (const library of [...[...this.#wardrobes[size].values()].map((each) => each.library), ...Object.values(this.#more).flatMap((all) => [...all[size].values()].map(({ stock }) => stock?.library))]) {
      try {
        library?.destroy();
      } catch {
        // After a breakdown the renderer refuses everything. The library has stopped loading before it asks.
      }
    }
  }
}
