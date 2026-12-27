import { FigureLibrary, type Figure, type FigureLibraryState, type LookInput, type TextureHandle, type TilewrightRenderer } from '@seraphinastudios/tilewright-render';
import type { Pixels, Sprite } from './art.ts';
import { TILE_HEIGHT } from '../world/grid.ts';
import { bodyFor, chosenLook, readChoices, type Choices, type Chosen } from './choices.ts';
import { piecesOf, readLooks, type Gear, type Looks } from './looks.ts';

const FIGURES = 'figures/';
export type Body = 'man' | 'woman';
/** People at double detail, or the same at half the size for the farthest zoom, which would skip every second pixel of the others. */
export type Size = 'fine' | 'half';
const [BODIES, SIZES] = [['man', 'woman'], ['fine', 'half']] as const;

/** Who is drawn as one of these, by the name of the animation, for a page without the list of choices. */
const PEOPLE: Readonly<Record<string, Body>> = { human_male: 'man', half_elf_male: 'man', human_female: 'woman', half_elf_female: 'woman' };
/** The body that shows somebody: the one that they have chosen, or that of their animation. */
export const bodyOf = (animation: string, chosen?: Chosen, choices?: Choices): Body | undefined =>
  (choices ? bodyFor(choices, animation, chosen)?.body : Object.hasOwn(PEOPLE, animation) ? PEOPLE[animation] : undefined);

/** How high the head is above the feet, in art pixels, whatever is on it. */
const HEADS = { man: 33, woman: 32 } as const;
/** The feet are in the middle of the tile, so far above its near corner. */
export const FEET = TILE_HEIGHT / 2;

/** The first texture of each library; it counts up from there. All else has lower numbers. */
const FIRST = 1_000_000;
/** What the pictures of one body may take in the size that shows, and in the other one. */
const [MOST_BYTES, LEFT_BYTES] = [32 * 1024 * 1024, 4 * 1024 * 1024];
/** Those of people who sit take no more than this besides. */
const SEAT_BYTES = 16 * 1024 * 1024;
/** How long one library may work in a frame. It takes so long only while many wait: a picture takes about half a millisecond on a PC. */
const [WORK_MS, SEAT_WORK_MS] = [4, 2];
/** How long to wait before the files of people who sit are asked for again. */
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
export interface Look extends LookInput { readonly body: Body }

type Outfit = Readonly<Record<string, readonly string[]>>;
/** The lists from which a name picks, as `docs/FIGURES.md` of `atrinik/content` tells. */
export interface Outfits {
  readonly version: number;
  readonly dyes: Readonly<Record<string, string>>;
  readonly hair: Readonly<Record<string, string>>;
  readonly skins: readonly { readonly colour: string; readonly hair: readonly string[] }[];
  readonly outfits: Readonly<Record<Body, readonly Outfit[]>>;
}
export interface FigureFiles {
  readonly files: Readonly<Record<Size, Readonly<Record<Body, unknown>>>>;
  readonly outfits: Outfits;
  /** What worn items look like; missing if the page cannot tell, and then nobody shows any. */
  readonly looks?: Looks;
  /** What people can choose for their looks; missing if the page cannot tell, and then everybody looks as their name says. */
  readonly choices?: Choices;
  /** Loads the file for a body that sits. Nobody asks before somebody does. */
  readonly sitting?: (size: Size, body: Body) => Promise<unknown>;
  /** Where the pictures are. */
  readonly base: string;
}

/** Loads the files that tell of the pictures of people; nothing if there are none, and people look as they always did. */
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
  const choosing = load('choices').then(readChoices).catch((error: unknown) => void console.warn('nobody shows a chosen look:', error));
  try {
    const [man, woman, smallMan, smallWoman, outfits] = await Promise.all([load('man'), load('woman'), load('man.half'), load('woman.half'), load('outfits') as Promise<Outfits>]);
    if (outfits.version !== 1) throw new Error(`outfits of version ${outfits.version}`);
    const [looks, choices] = [await wearing, await choosing];
    return { files: { fine: { man, woman }, half: { man: smallMan, woman: smallWoman } }, outfits, base, ...(looks && { looks }), ...(choices && { choices }), sitting: (size, body) => load(`${body}.sit${size === 'half' ? '.half' : ''}`, AbortSignal.timeout(limit)) };
  } catch (error) {
    console.warn('no new pictures of people:', error);
    return undefined;
  }
}

const color = (text: string): number => parseInt(text.slice(1), 16);

/** The skin, hair and clothes that go with a name. Everybody works out the same. */
export function lookOf({ dyes, hair, skins, outfits }: Outfits, body: Body, name: string): Look {
  let number = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(name.toLowerCase())) number = Math.imul(number ^ byte, 0x01000193) >>> 0;
  const pick = <T>(list: readonly T[]): T => {
    const at = number % list.length;
    number = Math.floor(number / list.length);
    return list[at]!;
  };
  const skin = pick(skins);
  const hairs = color(hair[pick(skin.hair)]!);
  const outfit = pick(outfits[body]);
  return {
    body, dyes: [color(skin.colour)],
    parts: [{ shape: 'hair', dyes: [hairs] }, ...Object.entries(outfit).map(([shape, names]) => ({ shape, dyes: names.map((each) => color(dyes[each]!)) }))],
  };
}

/** The pictures of one body in one size, from one file. */
interface Stock {
  readonly library: FigureLibrary;
  /** What there are pictures of, and where on the body each belongs. */
  readonly places: ReadonlyMap<string, string>;
  /** The addresses of the pictures of each. */
  readonly sheets: ReadonlyMap<string, readonly string[]>;
}
interface Wardrobe extends Stock {
  /** There are pictures to run. Older releases have none. */
  readonly runs: boolean;
  /** Nobody in the world: it asks for pictures so that their sheets are there before somebody needs them. */
  readonly first: Figure;
  /** The pictures to stand and walk are there. */
  stands: boolean;
  /** Those to run are there. */
  ran: boolean;
  /** They cannot be loaded for now. */
  failed: boolean;
  /** Those to run and to strike are there, too. */
  complete: boolean;
}
/** A look of somebody who sits, and how many pictures each action has. */
export interface Seated { readonly figure: Figure; readonly pictures: ReadonlyMap<string, number>; readonly look: Look; readonly size: Size }
/** What there is for a body that sits: nothing yet, and since when it is missing, if it is. */
interface Chair { stock?: Stock & { readonly pictures: ReadonlyMap<string, number> }; isComing: boolean; missing: number | undefined }
/** A look with the pictures that it is made of. */
export interface Worn { readonly figure: Figure; readonly wardrobe: Wardrobe; readonly look: Look; readonly size: Size }

/** What the files say of a piece, as far as it is needed here. */
interface Shape { readonly place: string; readonly instead?: string; readonly art: Readonly<Record<string, { readonly frames: Readonly<Record<string, readonly (readonly (readonly number[] | null)[] | null)[]>> }>> }
interface FileParts {
  readonly shapes: Readonly<Record<string, Shape>>;
  readonly sheets: readonly { readonly color: string; readonly guide?: string }[];
  readonly actions: Readonly<Record<string, { readonly millis: readonly number[] }>>;
  readonly bodies: Readonly<Record<string, { readonly wears?: readonly string[] }>>;
}

/** The addresses of all pictures of each piece, with those of the piece that stands in for it. */
function sheetsOf({ shapes, sheets }: FileParts, base: string): ReadonlyMap<string, readonly string[]> {
  const of = ({ art }: Shape) => Object.values(art).flatMap(({ frames }) => Object.values(frames).flat(2)).flatMap((frame) => (frame ? [frame[0]!] : []));
  return new Map(Object.entries(shapes).map(([name, shape]) => [name, [...new Set([shape, shape.instead === undefined ? undefined : shapes[shape.instead]].flatMap((each) => (each ? of(each) : [])))]
    .flatMap((at) => [sheets[at]!.color, sheets[at]!.guide]).flatMap((file) => (file === undefined ? [] : [new URL(file, base).href]))]));
}

async function fetchPicture(address: string, signal: AbortSignal): Promise<Blob> {
  const response = await fetch(address, { signal });
  // A site may answer with a page instead of a picture.
  if (!response.ok || response.headers.get('content-type')?.includes('html')) throw new Error(`no picture, but ${response.status}`);
  return response.blob();
}

/** What people do that has pictures of its own; those to walk come with those to stand. */
const DEEDS = ['idle', 'run', 'strike'] as const;
export interface Trying { readonly action: string; readonly figure: Figure }

export interface FigureOptions {
  readonly bytes?: number;
  readonly fetchSheet?: (address: string, signal: AbortSignal) => Promise<Blob>;
  /** How long to wait before a picture of something worn is asked for again, at first. */
  readonly again?: number;
  /** How long such a picture may be on its way. */
  readonly patience?: number;
}

/** The pictures of people for one renderer. */
export class Figures {
  readonly #outfits: Outfits;
  readonly #bytes: number;
  readonly #again: number;
  readonly #patience: number;
  readonly #wardrobes: Readonly<Record<Size, Readonly<Record<Body, Wardrobe>>>>;
  readonly #stills: Readonly<Record<Body, Sprite>>;
  readonly #chairs: Readonly<Record<Size, Readonly<Record<Body, Chair>>>>;
  readonly #open: (body: Body, file: FileParts, more: { readonly firstId: number; readonly maximumBytes: number; readonly onError: (error: unknown) => void }) => Stock;
  readonly #sitting: FigureFiles['sitting'];
  /** Nothing more is to be opened. */
  #ended = false;
  readonly #names = new Map<string, Look>();
  readonly #choices: Choices | undefined;
  /** The body of each animation, and what was found for each choice, so that nothing is looked up twice. */
  readonly #bodies = new Map<string, Body | undefined>();
  readonly #found = new WeakMap<Chosen, { readonly animation: string; readonly body: Body | undefined }>();
  readonly #made = new WeakMap<Chosen, { readonly plain: Look; readonly version: number; readonly look: Look }>();
  /** The looks with something worn or chosen, so that equal ones are the same object. */
  readonly #dressed = new Map<string, Look>();
  readonly #looks: Looks | undefined;
  /** The pictures of worn things that could not be loaded so far. */
  readonly #lost = new Set<string>();
  /** How many of them are on their way. */
  #coming = 0;
  /** Another number means that other things can be shown than before. */
  version = 0;
  /** The pictures to stand and walk were there for both bodies, or could not be loaded. The game waits for that before it begins, and sets this if that takes too long. */
  opened = false;

  /** Fails if the files do not fit this device or version. */
  constructor(renderer: TilewrightRenderer, upload: (id: number, pixels: Pixels) => TextureHandle, { files, outfits, base, looks, choices, sitting }: FigureFiles, options: FigureOptions = {}) {
    this.#outfits = outfits;
    this.#looks = looks;
    this.#choices = choices;
    this.#again = options.again ?? AGAIN_MS;
    this.#patience = options.patience ?? SHEET_MS;
    const fetchSheet = options.fetchSheet ?? fetchPicture;
    this.#bytes = options.bytes ?? MOST_BYTES;
    const each = <K extends string, T>(keys: readonly K[], make: (key: K, at: number) => T) => Object.fromEntries(keys.map((key, at) => [key, make(key, at)])) as Record<K, T>;
    this.#sitting = sitting;
    this.#open = (body, file, more) => {
      const sheets = sheetsOf(file, base);
      // What nobody goes without. The rest is only worn.
      const plain = new Set(['hair', ...outfits.outfits[body].flatMap((outfit) => Object.keys(outfit)), ...file.bodies[body]?.wears ?? []].flatMap((name) => sheets.get(name) ?? []));
      const worn = new Set([...sheets.values()].flat().filter((address) => !plain.has(address)));
      const library = new FigureLibrary(renderer, file, {
        ...more, base, outline: OUTLINE,
        fetchSheet: (address, signal) => (worn.has(address) ? this.#insist(fetchSheet, address, signal) : fetchSheet(address, signal)),
      });
      return { library, places: new Map(Object.entries(file.shapes).map(([name, { place }]) => [name, place])), sheets };
    };
    this.#wardrobes = each(SIZES, (size, row) => each(BODIES, (body, column) => {
      const stock = this.#open(body, files[size][body] as FileParts, {
        firstId: FIRST * (1 + row * 2 + column), maximumBytes: this.#bytes,
        onError: (error) => {
          wardrobe.failed = !wardrobe.stands;
          console.warn(`pictures of a ${body}:`, error);
        },
      });
      const first = stock.library.figure(this.look(body, ''));
      if (!first) throw new Error(`no body of a ${body}`);
      const wardrobe: Wardrobe = { ...stock, runs: stock.library.actions.includes('run'), first, stands: false, ran: false, failed: false, complete: false };
      return wardrobe;
    }));
    this.#chairs = each(SIZES, () => each(BODIES, () => ({ isComing: false, missing: undefined })));
    this.#stills = each(BODIES, (body, at) => {
      const [width, height] = [8, HEADS[body] + FEET];
      return { texture: upload(FIRST - 1 - at, { width, height, rgba: new Uint8Array(width * height * 4) }), frame: { x: 0, y: 0, width, height } };
    });
  }

  /** Whether it is known what worn things look like. */
  get wears(): boolean { return this.#looks !== undefined; }

  /** The body that shows somebody; nothing for whoever is none of the new people. */
  body(animation: string, chosen?: Chosen): Body | undefined {
    if (!chosen) {
      if (!this.#bodies.has(animation)) this.#bodies.set(animation, bodyOf(animation, undefined, this.#choices));
      return this.#bodies.get(animation);
    }
    const known = this.#found.get(chosen);
    if (known?.animation === animation) return known.body;
    const body = bodyOf(animation, chosen, this.#choices);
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
    if (!plain) this.#names.set(key, (plain = lookOf(this.#outfits, body, name)));
    if (!chosen || !this.#choices) return plain;
    const made = this.#made.get(chosen);
    if (made?.plain === plain && made.version === this.version) return made.look;
    // By its exact name: the library would take something else for one that it does not know.
    const has = (shape: string) => SIZES.every((size) => this.#wardrobes[size][body].places.has(shape) && !this.#isLost(size, body, shape));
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

  /** Whether a picture of a piece cannot be loaded for now. Those of people who sit count as well, or the wearer would never be seen to. */
  #isLost(size: Size, body: Body, shape: string): boolean {
    return this.#lost.size > 0 && [this.#wardrobes[size][body].sheets, this.#chairs[size][body].stock?.sheets].some((each) => each?.get(shape)?.some((address) => this.#lost.has(address)));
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
   * The same with what somebody wears, always the same object for the same things. The plain clothes stay where nothing else is worn. A thing
   * whose pictures cannot be loaded for now counts as not worn.
   */
  dressed(size: Size, plain: Look, gear: Gear, shoots: boolean): Look {
    if (!this.#looks) return plain;
    const { places } = this.#wardrobes[size][plain.body];
    const pieces = piecesOf(this.#looks, plain.body, gear, (shape) => (this.#isLost(size, plain.body, shape) ? undefined : places.get(shape)), shoots);
    if (pieces.length === 0) return plain;
    const taken = new Set(pieces.map(({ shape }) => places.get(shape)));
    return this.#same({ ...plain, parts: [...plain.parts!.filter(({ shape }) => !taken.has(places.get(shape))), ...pieces] });
  }

  /** Loads a picture of something worn, however often it takes. The library would leave the thing out meanwhile, and what was under it is gone. */
  async #insist(fetchSheet: NonNullable<FigureOptions['fetchSheet']>, address: string, signal: AbortSignal): Promise<Blob> {
    for (let wait = this.#again; ; wait = Math.min(MOST_AGAIN_MS, wait * 2)) {
      // First what everybody needs, and then a few at a time.
      while (!signal.aborted && (!this.opened || this.#coming >= MOST_SHEETS)) await new Promise((done) => setTimeout(done, TURN_MS));
      signal.throwIfAborted();
      this.#coming += 1;
      try {
        const blob = await fetchSheet(address, AbortSignal.any([signal, AbortSignal.timeout(this.#patience)]));
        if (this.#lost.delete(address)) this.version += 1;
        return blob;
      } catch (error) {
        // The game is over.
        signal.throwIfAborted();
        if (!this.#lost.has(address)) {
          this.#lost.add(address);
          this.version += 1;
          console.warn('a picture of something worn:', error);
        }
      } finally {
        this.#coming -= 1;
      }
      await new Promise((done) => setTimeout(done, wait));
    }
  }

  /** A clear picture, as high as people of this body are above the near corner of their tile. */
  still(body: Body): Sprite { return this.#stills[body]; }

  /** Puts a look together. `last` is what the same person wore, which shows until the new pictures are there, if they are of the same kind. */
  wear(size: Size, look: Look, last?: Worn): Worn {
    const wardrobe = this.#wardrobes[size][look.body];
    // The library would show something else for what it does not know, such as a sword for a whip.
    const parts = look.parts?.filter(({ shape }) => wardrobe.places.has(shape)) ?? [];
    return { figure: wardrobe.library.figure({ ...look, parts }, last?.wardrobe === wardrobe ? last.figure : undefined)!, wardrobe, look, size };
  }

  /**
   * The same look for somebody who sits; nothing while the files for that are not there. Asking loads them, so ask only for somebody who does. The pictures
   * belong to another library, so `last` is what they sat in before, and not what they stood in.
   */
  seat(size: Size, look: Look, last?: Seated): Seated | undefined {
    const { stock } = this.#chairs[size][look.body];
    if (!stock) {
      void this.#bring(size, look.body);
      return undefined;
    }
    const parts = look.parts?.filter(({ shape }) => stock.places.has(shape)) ?? [];
    return { figure: stock.library.figure({ ...look, parts }, last?.size === size && last.look.body === look.body ? last.figure : undefined)!, pictures: stock.pictures, look, size };
  }

  /** Whether there may be pictures of somebody who sits, now or soon. */
  seats(size: Size, { body }: Look): boolean { return this.#sitting !== undefined && this.#chairs[size][body].missing === undefined; }

  async #bring(size: Size, body: Body): Promise<void> {
    const chair = this.#chairs[size][body];
    if (!this.#sitting || chair.isComing || (chair.missing !== undefined && performance.now() - chair.missing < SEAT_AGAIN_MS)) return;
    chair.isComing = true;
    try {
      const file = await this.#sitting(size, body) as FileParts;
      if (this.#ended) return;
      const firstId = FIRST * (1 + 4 + SIZES.indexOf(size) * 2 + BODIES.indexOf(body));
      const stock = this.#open(body, file, { firstId, maximumBytes: Math.min(this.#bytes, SEAT_BYTES), onError: (error) => console.warn(`pictures of a ${body} who sits:`, error) });
      if (!stock.library.figure(this.look(body, ''))) {
        stock.library.destroy();
        throw new Error(`no body of a ${body}`);
      }
      Object.assign(chair, { stock: { ...stock, pictures: new Map(Object.entries(file.actions).map(([name, { millis }]) => [name, millis.length])) }, missing: undefined });
    } catch (error) {
      chair.missing = performance.now();
      console.warn('whoever rests stands:', error);
    } finally {
      chair.isComing = false;
    }
  }

  /** For each thing that people do, somebody who nobody sees with this look. Once each has shown it, all of its pictures have arrived. */
  tries({ wardrobe, look, size }: Worn): Trying[] {
    return DEEDS.filter((action) => wardrobe.library.actions.includes(action)).map((action) => ({ action, figure: this.wear(size, look).figure }));
  }

  /** Whether some have no picture because there is no room for more. */
  isFull({ wardrobe }: Worn): boolean { return wardrobe.library.state().waitingForRoom > 0; }

  /** Makes pictures that are waited for. Call it for each frame, before asking for those of anybody. While the own character is `dressing`, only what somebody shows is loaded besides. */
  work(size: Size, dressing = false): void {
    for (const each of SIZES) for (const { library } of Object.values(this.#wardrobes[each])) {
      // Pictures of the other size stay only while somebody still shows them.
      library.maximumBytes = each === size ? this.#bytes : Math.min(this.#bytes, LEFT_BYTES);
      library.work(each === size ? WORK_MS : 0);
    }
    for (const each of SIZES) for (const { stock } of Object.values(this.#chairs[each])) {
      if (!stock) continue;
      stock.library.maximumBytes = Math.min(this.#bytes, each === size ? SEAT_BYTES : LEFT_BYTES);
      stock.library.work(each === size ? SEAT_WORK_MS : 0);
    }
    const both = Object.values(this.#wardrobes[size]);
    for (const wardrobe of both) {
      if (wardrobe.complete || (dressing && this.opened && wardrobe.stands)) continue;
      // First what everybody needs, and then what the first run and the first strike would have to wait for.
      const strip = wardrobe.first.strip(!this.opened || !wardrobe.stands ? 'idle' : wardrobe.runs && !wardrobe.ran ? 'run' : 'strike', 4);
      if (strip) [wardrobe.stands, wardrobe.failed] = [true, false];
      wardrobe.ran ||= strip?.action === 'run';
      wardrobe.complete = strip?.action === 'strike';
    }
    this.opened ||= both.every(({ stands, failed }) => stands || failed);
  }

  state(): Record<Size, Record<Body, FigureLibraryState>> {
    const of = (size: Size) => ({ man: this.#wardrobes[size].man.library.state(), woman: this.#wardrobes[size].woman.library.state() });
    return { fine: of('fine'), half: of('half') };
  }

  /** Stops loading, whatever became of the renderer. That is gone already, with all of the pictures. */
  destroy(): void {
    this.#ended = true;
    for (const size of SIZES) for (const library of [...Object.values(this.#wardrobes[size]).map((each) => each.library), ...Object.values(this.#chairs[size]).map(({ stock }) => stock?.library)]) {
      try {
        library?.destroy();
      } catch {
        // After a breakdown the renderer refuses everything. The library has stopped loading before it asks.
      }
    }
  }
}
